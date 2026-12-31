// =====================================================================================
//  MAIN — Psy-CAD v3 infinite 3D fly-through.
//  Camera speed, sway, roll and FOV come only from knobs. The one exception is flight.js:
//  with no music playing the flight eases down to a crawl. Music drives glow,
//  colour and brightness only: the lighting desk (club.js) washes the chosen colour scheme
//  (schemes.js) between its dark and bright state on every kick, three band groups weight the
//  line roles, and beat-locked pulses stay under the pulse cap. S.fxIntensity scales all of it
//  together. The mood engine (features.js) adds a small glow lift and the key readout.
//  Rendering is camera-relative (eye at z = 0).
// =====================================================================================
import {AudioEngine, inputIds, sourceError} from './audio.js'
import {Scene, GpuTimer} from './scene.js'
import {QualityGovernor} from './quality.js'
import {FramePacer} from './pace.js'
import {mountDevHud} from './devhud.js'
import {Fly3DContext, mat4Perspective, mat4LookAt, OPEN_WINDOW} from './fly3d.js'
import {PcbFlyWorld} from './worlds/pcb-world.js'
import {MechFlyWorld} from './worlds/mech-world.js'
import {ChipFlyWorld} from './worlds/chip-world.js'
import {AllWorld} from './worlds/all-world.js'
import {TablesFlyWorld} from './worlds/tables-world.js'
import {DrawingFlyWorld} from './worlds/drawing-world.js'
import {CodeFlyWorld} from './worlds/code-world.js'
import {loadConfig, saveConfig, serializeConfig, canonicalSampleId, AUDIO_SOURCES, CAD_TYPES, CHIP_ENABLED} from './config.js'
import {SCHEME_BY_ID, DEFAULT_SCHEME, canonicalScheme, cleanCycle} from './schemes.js'
import {mountDock} from './dock.js'
import {mountPanel} from './panel.js'
import {MoodDirector} from './features.js'
import {ClubDirector} from './club.js'
import {BlingDirector} from './bling.js'
import {Flight} from './flight.js'
import {Stage, rigFor, lookOf} from './stage.js'
import {createInspector} from './inspect.js'
import {mountDevRecorder} from './devrec.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
const DEV = Q.get('dev') === '1'
// Inspection only (tools/inspect.mjs --view): a fixed camera, eye x, y and look x, y 4.5 ahead.
const VIEW = CAPTURE && Q.has('view') ? Q.get('view').split(',').map(Number) : null
const $ = id => document.getElementById(id)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k

const errors = []
window.addEventListener('error', e => errors.push(String(e.message)))
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)))

const cfg = loadConfig()
const audio = new AudioEngine(cfg)

let toastT = 0
function toast(msg, ms = 3200) {
  const t = $('toast')
  if (!t) return
  t.textContent = msg
  t.classList.add('show')
  clearTimeout(toastT)
  toastT = setTimeout(() => t.classList.remove('show'), ms)
}
function loader(msg) {
  const l = $('loader')
  if (!l) return
  if (msg) { l.textContent = msg; l.classList.add('show') }
  else l.classList.remove('show')
}

const catalog = []

function registerWorlds(fly) {
  const pcbWorld = new PcbFlyWorld(fly)
  const fenrir = new MechFlyWorld(fly, 'fenrir')
  const tablesWorld = new TablesFlyWorld(fly)
  const drawingWorld = new DrawingFlyWorld(fly)
  const codeWorld = new CodeFlyWorld(fly)
  const chipWorld = CHIP_ENABLED ? new ChipFlyWorld(fly) : null
  // In flying order: the All world goes through them like this.
  const worlds = [
    {id: 'wren-v', type: 'pcb3d', name: pcbWorld.meta.name, credit: pcbWorld.meta.credit, licence: 'CERN-OHL-W-2.0', is3D: true, world: pcbWorld},
    ...(chipWorld ? [{id: 'chip', type: 'chip', name: chipWorld.meta.name, credit: chipWorld.meta.credit, licence: '', is3D: true, world: chipWorld}] : []),
    {id: 'mech-fenrir', type: 'mech', name: fenrir.meta.name, credit: fenrir.meta.credit, licence: 'CERN-OHL-P-2.0', is3D: true, world: fenrir},
    {id: 'mech-drawing', type: 'drawing', name: drawingWorld.meta.name, credit: drawingWorld.meta.credit, licence: 'CERN-OHL-P-2.0', is3D: true, world: drawingWorld},
    {id: 'code', type: 'code', name: codeWorld.meta.name, credit: codeWorld.meta.credit, licence: '', is3D: true, world: codeWorld},
    {id: 'tables-sdf', type: 'tables', name: tablesWorld.meta.name, credit: tablesWorld.meta.credit, licence: '', is3D: true, world: tablesWorld},
  ]
  const all = new AllWorld(worlds, loadWorld)
  catalog.push({id: 'all', type: 'all', name: all.meta.name, credit: all.meta.credit, licence: '', is3D: true, world: all}, ...worlds)
}

const lastByType = {}
let board = null
let loading = false
let dock = null
let panel = null

function samplesForType(typeId) {
  const list = catalog.filter(c => c.type === typeId)
  return list.length ? list : catalog
}

function findEntry(id, fallbackType) {
  id = canonicalSampleId(id)
  if (id) {
    const exact = catalog.find(c => c.id === id)
    if (exact && (!fallbackType || exact.type === fallbackType)) return exact
  }
  return catalog.find(c => c.type === fallbackType) || catalog.find(c => c.id === id) || catalog[0] || null
}

/** Load a world once, however many ask for it. Its first picture is drawn unseen (see warm). */
function loadWorld(entry, onStatus) {
  const w = entry.world
  if (w.ready) return Promise.resolve()
  if (!w.loading) {
    w.loading = w.load(m => w.status && w.status(m)).then(() => { if (board && w.render) warm.push(entry) })
    w.loading.catch(() => {}).then(() => { w.loading = null })
  }
  if (onStatus) w.status = onStatus
  return w.loading
}
const warm = []   // loaded, but not on the GPU yet

let picked = 0    // only the newest pick is shown; a world that loads late for an older one is not
/** chosen: someone picked it, so it is remembered as their world and not just as the default. */
async function activateEntry(entry, {fast = false, chosen = true} = {}) {
  if (!entry) return
  const pick = ++picked
  try {
    if (!entry.world.ready) {
      loading = true
      loader(`LOADING ${entry.name.toUpperCase()}`)
      await loadWorld(entry, m => { if (pick === picked) loader(`${entry.name.toUpperCase()} · ${m}`) })
      // Let the unseen first draws pass before the change starts (at most half a second).
      for (let i = 0; i < 25 && board && warm.length; i++) await new Promise(res => setTimeout(res, 20))
    }
    if (pick === picked) {
      if (chosen) cfg.worldChosen = true
      present(entry, {cut: fast || !board})
      saveConfig(cfg)
    }
  } catch (e) {
    console.warn(e)
    toast('Could not load world: ' + (e.message || e), 6000)
  } finally {
    if (pick === picked) { loader(null); loading = false }
  }
}

/** Put a loaded world on screen: at once, or swept in from the distance. */
function present(entry, {cut = false} = {}) {
  if (board && board.id === entry.id && !cut) return
  if (entry.world.tour) { entry.world.tour.length = cfg.tourLength; entry.world.tour.enter(S.flyZ, board ? board.type : '') }
  if (cut) { scene.clearFeedback(); S.boardFade = 1 }
  stage.show(entry, cut)
  governor.restart()
  board = {...entry}
  cfg.cadType = entry.type
  cfg.sampleId = entry.id
  lastByType[entry.type] = entry.id
  if (dock) dock.set('cad', entry.type)
  if (panel && document.body.classList.contains('panel')) panel.sync()
}

async function selectCadType(typeId, preferredId, opts) {
  const targetId = canonicalSampleId(preferredId || lastByType[typeId])
  let entry = targetId ? catalog.find(c => c.id === targetId && c.type === typeId) : null
  if (!entry) entry = catalog.find(c => c.type === typeId)
  if (!entry) return
  await activateEntry(entry, opts)
}

async function selectSampleById(id, opts) {
  id = canonicalSampleId(id)
  const entry = catalog.find(c => c.id === id)
  if (entry) await activateEntry(entry, opts)
}

/** A new World length applies from the next border on. */
const syncTour = () => { for (const c of catalog) if (c.world.tour) c.world.tour.length = cfg.tourLength }

function cycleSample(dir) {
  if (!catalog.length) return
  const idx = board ? catalog.findIndex(c => c.id === board.id) : 0
  const next = catalog[((idx + dir) % catalog.length + catalog.length) % catalog.length]
  if (next) activateEntry(next)
}

let accentKey = ''
function setAccent(a, b) {
  const key = a + b
  if (key === accentKey) return
  accentKey = key
  const r = document.documentElement.style
  r.setProperty('--accent', a)
  r.setProperty('--accent2', b)
}
const cssRgb = c => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`
/** Pick a scheme. A cycle goes on from there. */
function pickScheme(id) {
  cfg.palette = canonicalScheme(id) || DEFAULT_SCHEME
  clubDirector.show(SCHEME_BY_ID[cfg.palette])
}
let cycle = null   // schemes to rotate through, or null
/** After any change of settings. Switching the cycle off keeps the scheme that is on screen. */
function syncCycle() {
  const on = cfg.schemeCycle === 'on'
  if (cycle && !on && S.club) { cfg.palette = S.club.scheme; panel && panel.sync() }
  cycle = on ? cleanCycle(cfg.cycleSet).map(k => SCHEME_BY_ID[k]) : null
  if (dock) dock.setCycle(on, cfg.cycleSet, cfg.cycleBars)
}

const S = {
  t: 0, frames: 0,
  smoothDrive: 0, smoothBass: 0, smoothEnergy: 0,
  // Mood engine output (valence/arousal, key, loudness level, 3 band groups) and the six role
  // colours in use.
  mood: null, colors: null, club: null, bling: null, bands: [1, 1, 1],
  flyZ: 0.4, flyVel: 0, flight: null, sound: false, present: false, swayPhase: 0, rollPhase: 0, beatTotal: 0,
  hue: 0, glitch: 0, manualGlitch: 0,
  // The Intensity slider as one multiplier for every music effect: 0 = none, 1 = as the
  // Advanced knobs say (slider at 50%), 2 = full. Worlds read it as ctx.fxIntensity.
  fxIntensity: clamp(cfg.clubIntensity, 0, 1) * 2,
  boardFade: 0, boardFadeTarget: 1,
  // Soft beat halo: one rate-limited swell (attack 12 ms, release 220 ms, >= 450 ms apart)
  halo: 0, haloStrength: 0, lastHaloT: -1e9,
  dt: 1 / 60, sway: null,
}

/** A factor that is `lo` at fxIntensity 0, 1 at 1 and `hi` at 2. */
const fxScale = (lo, hi) => S.fxIntensity < 1 ? lerp(lo, 1, S.fxIntensity) : lerp(1, hi, S.fxIntensity - 1)
/** Intensity makes the drop strobe stronger, but only its own knob can double its rate (above 0.5). */
const strobeAmount = () => clamp(cfg.clubStrobe * S.fxIntensity, 0, cfg.clubStrobe > 0.5 ? 1 : 0.5)
const BEAT_HALO = 0.7   // Beat halo knob value that leaves the Club halo as it is

const TAU = Math.PI * 2
const wrap = (x, p) => x - Math.floor(x / p) * p
const STREAK_SPEED = 3.2   // world units per second towards the camera, time only
const HALO_MIN_GAP = 0.45
const HALO_ATTACK = 0.012
const HALO_RELEASE = 0.22
const HALO_HOLD = 0.03
const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function screenAspect() {
  if (scene && scene.W > 0 && scene.H > 0) return scene.W / scene.H
  return Math.max(0.25, innerWidth / Math.max(1, innerHeight))
}

let audioRecorder = null
let audioOverride = null
let devRec = null   // input recorder, ?dev=1 only

// Per-frame argument and result objects, reused so a frame leaves no garbage behind.
const moodOpts = {drive: 0, amount: 1, speed: 1, drift: 0.22, range: 1}
const clubOpts = {feat: null, kickAges: null, envPulse: null, live: 0, wash: 1, strobe: 0, reduced: reducedMotion, scheme: null, cycle: null, cycleBars: 16}
const blingOpts = {feat: null, live: 0, club: null, kickAges: null, high: 0, cfg, fxIntensity: 1, reduced: reducedMotion}
const flightOpts = {speed: 0, idle: 0.1, ease: 2.5, sound: false}
const tick = {raw: null, drive: 0, kick: 0, halo: 0, energy: 0, mood: null, dt: 0}

function update(dt, audioDt = dt) {
  S.t += dt
  S.frames++
  const raw = audioOverride ? audioOverride : audio.update(audioDt)
  const gain = cfg.audioGain
  const gain01 = clamp(gain, 0, 1.5)
  const drive = clamp(raw.drive * gain01, 0, 1)
  const kick = clamp(raw.kick * gain * cfg.beatPunch, 0, 1.8)
  const energy = clamp(raw.energy * gain, 0, 1.6)
  S.fxIntensity += (clamp(cfg.clubIntensity, 0, 1) * 2 - S.fxIntensity) * (1 - Math.exp(-dt / 0.1))

  const dTau = drive > S.smoothDrive ? 0.65 : 1.15
  S.smoothDrive += (drive - S.smoothDrive) * (1 - Math.exp(-dt / dTau))
  S.smoothBass += (clamp(raw.bass * gain, 0, 1.8) - S.smoothBass) * (1 - Math.exp(-dt / 0.25))
  S.smoothEnergy += (energy - S.smoothEnergy) * (1 - Math.exp(-dt / 0.45))

  // Mood engine: key / valence / arousal -> hue on the joyful arc (springs, clamped,
  // never wraps), continuous loudness level, 3 band groups. Colour and light only.
  moodOpts.drive = gain01 > 0 ? clamp(raw.drive, 0, 1) : 0
  moodOpts.amount = cfg.moodAmount ?? 1
  moodOpts.speed = cfg.moodSpeed ?? 1
  moodOpts.drift = cfg.hueDrift ?? 0.22
  moodOpts.range = cfg.moodRange ?? 1
  const mood = S.mood = moodDirector.step(raw.feat || null, dt, moodOpts)
  // Band react: per-role line weight around 1 (exactly 1 in silence, about ±20% at 1.0).
  const br = clamp(cfg.bandReact ?? 1, 0, 2) * Math.min(1, gain01)
  for (let i = 0; i < 3; i++) S.bands[i] = 1 + br * 0.4 * (mood.bands[i] - 0.5)

  if (audioRecorder) {
    audioRecorder.push({
      t: audio.ctx ? audio.ctx.currentTime : S.t,
      bass: raw.bass, mid: raw.mid, high: raw.high, energy: raw.energy,
      kick: raw.kick, onset: raw.onset, beat: raw.beat,
      beatPhase: raw.beatPhase, beatCount: raw.beatCount, bpm: raw.bpm,
      conf: raw.conf, live: raw.live, drive: raw.drive, glitch: raw.glitch,
    })
  }

  // The lighting desk: kicks, sections and the colour scheme. Colour and light only.
  {
    clubOpts.feat = raw.feat; clubOpts.kickAges = raw.kickAges; clubOpts.envPulse = raw.pulse
    clubOpts.live = gain01 > 0 ? raw.drive : 0
    clubOpts.wash = clamp(cfg.clubWash * S.fxIntensity, 0, 1); clubOpts.strobe = strobeAmount()
    clubOpts.scheme = SCHEME_BY_ID[cfg.palette]; clubOpts.cycle = cycle; clubOpts.cycleBars = cfg.cycleBars
    S.club = clubDirector.step(audioDt, clubOpts)
    if (dock) dock.set('theme', S.club.scheme)
  }
  if (devRec) devRec.frame(raw, S.club)

  // Bling: the song's peak envelope and the level of every effect. Light only.
  blingOpts.feat = raw.feat || null; blingOpts.live = gain01 > 0 ? clamp(raw.drive, 0, 1) : 0
  blingOpts.club = S.club; blingOpts.kickAges = raw.kickAges || null
  blingOpts.high = raw.high; blingOpts.fxIntensity = S.fxIntensity
  S.bling = blingDirector.step(audioDt, blingOpts)

  const bpmHz = raw.bpm > 55 ? (raw.bpm / 60) : (cfg.tempoPrior / 60)
  S.beatTotal += dt * bpmHz

  // Beat halo. Predicted beats when the tempo is locked, strong onsets otherwise,
  // never closer than HALO_MIN_GAP. Off-beat onsets no longer reach the whole frame.
  const tempoLocked = raw.bpm > 55
  const trigger = tempoLocked ? !!raw.beat : (raw.onset >= 0.7 && raw.drive > 0.3)
  if (trigger && !reducedMotion && S.t - S.lastHaloT >= HALO_MIN_GAP) {
    S.lastHaloT = S.t
    S.haloStrength = clamp(cfg.beatPunch, 0, 2) * (tempoLocked ? 1 : clamp(raw.onset, 0, 1))
  }
  const haloTarget = (S.t - S.lastHaloT) < HALO_HOLD ? S.haloStrength : 0
  const haloTau = haloTarget > S.halo ? HALO_ATTACK : HALO_RELEASE
  S.halo += (haloTarget - S.halo) * (1 - Math.exp(-dt / haloTau))
  const halo = S.halo * S.smoothDrive

  const gTarget = S.manualGlitch > 0 ? 1 : 0
  S.manualGlitch = Math.max(0, S.manualGlitch - dt)
  S.glitch += (gTarget - S.glitch) * clamp(dt * (gTarget > S.glitch ? 9 : 2.6), 0, 1)

  // Colour phase walks between the role colour pairs (never off the palette); a
  // livelier mood walks a little faster.
  S.hue += dt * cfg.hueDrift * (0.06 + 0.08 * mood.arousal * mood.live)

  const rig = rigFor(board && board.type)
  S.sway = S.sway === null ? rig.sway : S.sway + (rig.sway - S.sway) * (1 - Math.exp(-dt / 0.8))
  // Only music versus silence reaches the flight, never a beat or a level.
  S.sound = !!(raw.feat && raw.feat.live)
  flightOpts.speed = cfg.flySpeed * rig.speed
  flightOpts.idle = cfg.idleSpeed ?? 0.1; flightOpts.ease = cfg.idleEase ?? 2.5
  flightOpts.sound = S.sound
  S.flight = flightOpts
  S.flyZ += flight.step(dt, flightOpts)
  S.flyVel = flight.vel
  S.present = flight.presence.present
  S.swayPhase += dt * 0.22 * cfg.flySway
  S.rollPhase += dt * 0.16 * cfg.flyRoll

  stage.step(dt)

  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 2.2 : 5.0), 0, 1)
  S.dt = dt
  tick.raw = raw; tick.drive = drive; tick.kick = kick; tick.halo = halo
  tick.energy = energy; tick.mood = mood; tick.dt = dt
  return tick
}

const flight = new Flight()
const stage = new Stage()
const moodDirector = new MoodDirector()
const clubDirector = new ClubDirector()
const blingDirector = new BlingDirector()
let accentTick = 0
const eye = [0, 0, 0], look = [0, 0, -4.5], up = [0, 1, 0]
const post = {}, trailU = {}
// What the shaders need of the bling state, plus its colours. Refilled every frame.
const bling3d = {head: null, amp: new Float32Array(4), share: null, salt: null, color: [0, 0, 0], glitter: 0, clock: 0, fogColor: [0, 0, 0], fogTint: 0}
const blingPost = {blurOn: false, blur: 0, fogOn: false, fog: 0, fogA: [0, 0, 0], fogB: [0, 0, 0], fogZ: 0, centre: [0.5, 0.5]}
const air = {on: false, stars: 0, streaks: 0}
const frame3d = {bling: bling3d, view: new Float32Array(16), proj: new Float32Array(16), nearFade0: 0.12, nearFade1: 0.52, bands: S.bands, win: OPEN_WINDOW, gain: 1}
const worldCtx = {cfg, door: null, frame: frame3d, flyZ: 0, camX: 0, camY: 0, time: 0, dt: 0, kick: 0, drive: 0, fxIntensity: 1}
let shown = null   // what the stage shows this frame: worlds, windows and the blended look
const drawWorld = (w, h) => {
  const f = frame3d, b = S.bling, wash = S.club.wash, base = lerp(1, shown.look.light, wash)
  f.w = w; f.h = h
  // A world that has just loaded is drawn once at zero brightness, first and under everything, so
  // the GPU has its buffers before it is needed. Never during a change.
  if (warm.length && !stage.busy) { const e = warm.shift(); setLook(lookOf(e.type)); f.win = OPEN_WINDOW; f.gain = 0; worldCtx.door = null; worldCtx.dt = 0; e.world.render(worldCtx) }
  for (let i = 0; i < shown.n; i++) {
    const p = shown.at[i], k = lookOf(p.entry.type)
    setLook(k)
    f.win = p.win; f.gain = lerp(1, k.light, wash) / base
    worldCtx.door = p.door
    // The same world twice in one frame (a tour next to one of its stops): its clock runs once.
    worldCtx.dt = S.dt
    for (let j = 0; j < i; j++) if (shown.at[j].entry.world === p.entry.world) worldCtx.dt = 0
    for (let j = 0; j < 4; j++) bling3d.amp[j] = b.amp[j] * k.signals
    bling3d.glitter = b.glitter * k.glitter
    bling3d.fogTint = Math.min(0.75, b.fog * k.mist * 0.6)
    p.entry.world.render(worldCtx)
  }
  if (air.on) {
    setLook(shown.look)
    f.win = OPEN_WINDOW; f.gain = 1
    bling3d.glitter = air.stars
    fly3d.drawAir(f, S.flyZ, air.streaks, S.t * STREAK_SPEED)
  }
}
/** View depth of the world about to be drawn. */
function setLook(k) {
  frame3d.fogEnd = k.fog / Math.max(0.25, cfg.flyFog)
  frame3d.fogStart = frame3d.fogEnd * k.fogFrom
}

/** Bling levels and colours for this frame. */
function applyBling() {
  const b = S.bling, k = shown.look, a = b.amounts
  // Signals stay light when Club has washed the lines dark, so they read as light on the copper.
  const from = clubDirector.bright[1]
  for (let i = 0; i < 3; i++) bling3d.color[i] = lerp(from[i], 1, 0.4)
  bling3d.head = b.head; bling3d.share = b.share; bling3d.salt = b.salt; bling3d.clock = b.clock
  air.on = a.glitter + a.streaks > 0
  fly3d.lineLights(a.signals + a.glitter > 0)
  air.stars = b.glitter * k.air
  air.streaks = b.streaks * k.air * 1.5

  // Fog keeps one calm colour: it does not flip with the wash.
  const {fogA, fogB, centre} = blingPost
  for (let i = 0; i < 3; i++) {
    fogA[i] = clubDirector.dark[0][i]
    fogB[i] = lerp(clubDirector.dark[1][i], clubDirector.bright[2][i], 0.5)
  }
  for (let i = 0; i < 3; i++) bling3d.fogColor[i] = fogB[i] * 0.8
  blingPost.fogOn = a.fog > 0; blingPost.fog = b.fog * k.mist * 1.5 * S.boardFade
  blingPost.fogZ = wrap(S.flyZ * 0.55 + S.t * 0.05, 64)
  blingPost.blurOn = a.blur > 0; blingPost.blur = b.blur * k.blur
  // Where the flight path vanishes on screen: the direction (0, 0, -1) through view and projection.
  const v = frame3d.view, p = frame3d.proj, w = Math.max(0.2, v[10])
  centre[0] = 0.5 - 0.5 * p[0] * v[8] / w; centre[1] = 0.5 - 0.5 * p[5] * v[9] / w
}

function render(a, draw = true) {
  if (!board) return
  const {halo, mood, dt} = a
  const club = S.club
  shown = stage.parts(S.flyZ)
  const {look: mix} = shown
  const intensity = 0.92 * club.gain * lerp(1, mix.light, club.wash)
  const moodAmt = clamp(cfg.moodAmount ?? 1, 0, 1)

  const colors = club.colors, trailTint = colors[0], fringeA = colors[2], fringeB = colors[1]
  if ((++accentTick % 20) === 1) setAccent(cssRgb(clubDirector.bright[1]), cssRgb(clubDirector.bright[2]))
  S.colors = colors

  post.uHaze = club.haze * mix.haze * fxScale(0, 1.4)
  post.uChroma = cfg.chroma * 0.45
  post.uFringeA = fringeA
  post.uFringeB = fringeB
  post.uExposure = cfg.exposure
  post.uSaturation = cfg.saturation
  post.uTime = wrap(S.t, 1000)
  post.uGlitch = S.glitch
  post.uHalo = Math.min(2, club.wash * S.fxIntensity * cfg.beatPunch / BEAT_HALO)
  post.uBloom = cfg.bloom
  post.uBloomThr = cfg.bloomThreshold
  post.uGrain = cfg.grain
  post.uVignette = cfg.vignette

  const sA = screenAspect()
  const swayScale = cfg.flySway * S.sway
  const camX = Math.sin(S.swayPhase) * swayScale
  const camY = Math.cos(S.swayPhase * 0.73) * swayScale * 0.65
  const lookX = Math.sin(S.swayPhase + 0.45) * swayScale * 0.72
  const lookY = Math.cos((S.swayPhase + 0.45) * 0.73) * swayScale * 0.48
  const bank = Math.sin(S.rollPhase) * 0.18 * cfg.flyRoll
  up[0] = Math.sin(bank); up[1] = Math.cos(bank)
  const fovRad = clamp(cfg.flyFov, 32, 98) * Math.PI / 180
  if (CAPTURE) S.cam = {pos: [camX, camY, S.flyZ], look: [lookX, lookY], bank, fov: fovRad}
  if (!draw) return
  // Camera-relative rendering: the eye stays at z = 0 and every world places its
  // geometry at (worldZ - cameraZ), computed in JS doubles. Float32 vertex maths on
  // the GPU then never sees large coordinates, so hours of flight cannot jitter.
  eye[0] = camX; eye[1] = camY
  look[0] = lookX; look[1] = lookY
  if (VIEW) { eye[0] = VIEW[0]; eye[1] = VIEW[1]; look[0] = VIEW[2]; look[1] = VIEW[3] }
  const f = frame3d
  mat4LookAt(eye, look, up, f.view)
  mat4Perspective(fovRad, sA, 0.05, 120.0, f.proj)

  f.lineWidth = cfg.flyLineWidth
  // Livelier music glows a touch more, calmer music a touch less.
  f.glow = cfg.flyGlow * (1 + 0.25 * mood.live * moodAmt * (mood.arousal - 0.4)) * fxScale(0.8, 1.25)
  // Colour patterns that follow world z add this back; small float error there is invisible.
  f.zOrigin = -S.flyZ
  f.hue = wrap(cfg.hueShift + S.hue, TAU)
  f.beatPhase = club.kickAge / clubDirector.period
  // Wrapped on an even period so the 2-beat travelling wave and hashes stay continuous
  f.beatTotal = wrap(S.beatTotal, 1024)
  f.beatN = wrap(club.kickN, 1024)
  f.drive = S.smoothDrive
  f.kick = club.wash
  f.beatWave = (cfg.musicGlow ?? 0) * S.fxIntensity
  f.pulseCap = cfg.pulseCap ?? 0.62
  f.colors = colors
  // Trails decay per second, not per frame: 120 Hz ProMotion matches 60 Hz.
  const frames60 = clamp(dt, 0, 0.1) * 60
  const decay60 = clamp(cfg.trails * 0.88, 0, 0.88) * mix.trail
  trailU.uDecay = Math.pow(decay60, frames60)
  trailU.uTrailShift = 1 - Math.pow(1 - clamp(cfg.trailShift, 0, 0.99), frames60)
  trailU.uTrailTint = trailTint
  trailU.uIntensity = intensity
  trailU.uBoardFade = S.boardFade

  applyBling()
  worldCtx.flyZ = S.flyZ; worldCtx.camX = camX; worldCtx.camY = camY
  worldCtx.time = S.t
  worldCtx.kick = halo; worldCtx.drive = S.smoothDrive; worldCtx.fxIntensity = S.fxIntensity
  scene.render3D(drawWorld, trailU, post, true, blingPost)
}

const canvas = $('c')
let scene
let fly3d
let gpuTimer = null
let hud = null        // frame-time display, ?dev=1 only
let renderHeld = false

// Render resolution: up to DPR 2 (Retina) and ~3.5 MP, then the adaptive scaler.
const MAX_DPR = 2
const MAX_PIXELS = 3.5e6
const governor = new QualityGovernor()
const pacer = new FramePacer()
const fpsCap = () => Number(cfg.fpsCap) || 0   // 0 = off

/** Full-resolution size for the current window. The render scale is separate (scene.setScale). */
function resize() {
  const dpr = CAPTURE ? 1 : Math.min(window.devicePixelRatio || 1, MAX_DPR)
  let w = Math.max(2, Math.round(innerWidth * dpr))
  let h = Math.max(2, Math.round(innerHeight * dpr))
  const ar = w * h
  if (ar > MAX_PIXELS) { const k = Math.sqrt(MAX_PIXELS / ar); w = Math.round(w * k); h = Math.round(h * k) }
  scene.resize(w, h)
  governor.restart()
}
// A window being dragged fires many events; resize at most once per frame.
let resizeDue = false

// Adaptive quality lives in src/quality.js: the scale drops only when the GPU itself is full.
function perfInfo() {
  return {
    fps: 1000 / Math.max(1, ftAvg),
    refreshHz: 1000 / governor.refresh,   // the frame rate to aim for: the display's, or the FPS cap
    displayHz: pacer.tick ? 1000 / pacer.tick : 0,
    drawn: S.frames,
    quality: scene ? scene.scale : 1,
    changes: governor.changes,      // resolution changes since the page opened
    gpuMs: governor.gpuMs,          // median of recent samples, 0 = no GPU timers
    gpuLast, gpuCount, cpuMs,
    w: scene ? scene.RW : 0,
    h: scene ? scene.RH : 0,
  }
}

let last = performance.now(), ftAvg = 16.6, meterAt = 0
let gpuLast = 0, gpuCount = 0, cpuMs = 0
function frame(now) {
  requestAnimationFrame(frame)
  const cap = fpsCap()
  governor.setBudget(FramePacer.budget(cap))
  if (!pacer.due(now, cap)) return   // skipped by the FPS cap; the next dt covers this time too
  const rawDt = Math.max(0, (now - last) / 1000), dt = Math.min(0.05, rawDt)
  last = now
  if (!renderHeld) {
    const t0 = performance.now()
    if (resizeDue) { resizeDue = false; resize() }
    const a = update(dt, Math.min(0.5, rawDt))
    gpuTimer.begin()
    render(a)
    gpuTimer.end()
    const gpu = gpuTimer.poll()
    if (gpu > 0) { gpuLast = gpu; gpuCount++; governor.gpuSample(gpu) }
    if (panel && now - meterAt > 66 && document.body.classList.contains('panel')) {
      meterAt = now
      panel.updateMeters(a.raw, audio.label, perfInfo(), a.mood, S.club)
    }
    cpuMs = performance.now() - t0
    // Ignore long stalls (tab switches) so they do not count as slow frames.
    if (rawDt < 0.25) {
      governor.frame(rawDt * 1000, cpuMs)
      ftAvg = lerp(ftAvg, rawDt * 1000, 0.08)
    }
    if (governor.step(now)) scene.setScale(governor.scale)
    if (hud) hud.frame(now, rawDt * 1000)
  }
}

// ---- Sound source. Capture only ever starts from a click or a key, never on load.
const liveSource = () => AUDIO_SOURCES.some(s => s.id === audio.kind) ? audio.kind : 'off'
function syncSound() {
  if (dock) { dock.suggest(cfg.audioSource); dock.set('sound', liveSource()) }
  if (panel) panel.syncAudio()
}
audio.onChange = kind => {
  if (kind === 'ambient') hideHint()
  else endInvite()
  syncSound()
}

// ---- The invitation: until the first sound plays, the dock stays and its sound button glows. A
// cancelled or failed picker leaves it on. Picking Off ends it, for those who want to watch in silence.
let inviting = !CAPTURE
function invite() { if (dock) dock.setInvite(inviting) }
function endInvite() {
  if (!inviting) return
  inviting = false
  invite()
  poke()   // from now on the dock hides by itself
}

function rememberSource(kind) {
  cfg.audioSource = kind
  saveConfig(cfg)
}

/** Save the input the browser really opened. If the saved one is only unplugged, keep it for next time. */
async function rememberInput(current) {
  const {id} = audio.input()
  if (!id || id === cfg.audioDevice) return
  if (cfg.audioDevice && !(await inputIds()).includes(cfg.audioDevice)) return
  if (!current()) return
  cfg.audioDevice = id
  saveConfig(cfg)
}

/** Move the live mic / input to the next connected device. */
async function nextInput() {
  const ids = await inputIds()
  if (liveSource() !== 'mic' || !ids.length) return
  cfg.audioDevice = ids[(ids.indexOf(audio.input().id) + 1) % ids.length]
  handleSound('mic')
}

let soundReq = 0   // only the newest request may start; an older prompt answered late is dropped
async function handleSound(kind) {
  const req = ++soundReq, current = () => req === soundReq
  hideHint()
  if (kind === 'off') {
    endInvite()
    audio.useAmbient()
    toast('Sound off', 1400)
    return
  }
  try {
    const got = await audio.useStream(kind, {device: cfg.audioDevice, current})
    if (!got) return
    rememberSource(kind)
    syncSound()
    if (kind === 'system' && got === 'tab') toast('That is one tab only. Pick "Entire Screen" to hear everything', 5000)
    else toast(got === 'mic' ? `Listening to ${audio.input().label}` : `Capturing ${got} audio`)
    showSourceHint(got)
    if (got === 'mic') await rememberInput(current)
  } catch (e) {
    if (!current()) return
    audio.useAmbient()
    toast(sourceError(e, kind), 7000)
  }
}

function openAudioPicker() {
  togglePanel(true)
  if (panel) panel.showAudio()
}

// ---- One small self-fading hint at the top, clickable.
let hintT = 0, hintAction = null, tabHintShown = false
function showHint(text, action, ms = 6000) {
  const h = $('hint')
  h.textContent = text
  hintAction = action
  h.classList.add('show')
  clearTimeout(hintT)
  hintT = setTimeout(hideHint, ms)
}
function hideHint() {
  clearTimeout(hintT)
  $('hint').classList.remove('show')
}
const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement)
function showSourceHint(kind) {
  if (kind === 'system' && !isFullscreen()) showHint('Press F or click for fullscreen', fullscreen)
  else if (kind === 'tab' && !tabHintShown) {
    tabHintShown = true
    showHint('System audio avoids the sharing banner', openAudioPicker)
  }
}

function togglePanel(v) {
  const on = v ?? !document.body.classList.contains('panel')
  document.body.classList.toggle('panel', on)
  if (on) {
    document.body.classList.remove('idle')
    if (panel) panel.sync()
  }
}

let idleT = 0
function poke() {
  document.body.classList.remove('idle')
  clearTimeout(idleT)
  idleT = setTimeout(() => {
    const openMenu = dock && dock.hasOpenMenu()
    if (!loading && !inviting && !document.body.classList.contains('panel') && !openMenu) {
      document.body.classList.add('idle')
    }
  }, 2600)
}

function fullscreen() {
  const d = document, e = d.documentElement
  if (isFullscreen()) {
    const fn = d.exitFullscreen || d.webkitExitFullscreen
    return fn && fn.call(d)
  }
  const fn = e.requestFullscreen || e.webkitRequestFullscreen
  return fn && fn.call(e)
}

function wire() {
  addEventListener('mousemove', poke)
  addEventListener('pointerdown', poke)
  addEventListener('resize', CAPTURE ? resize : () => { resizeDue = true })
  poke()
  $('hint').addEventListener('click', () => { hideHint(); hintAction && hintAction() })
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, hideHint)

  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return
    const k = e.key.toLowerCase()
    if (k === 'f') fullscreen()
    else if (k === 'h') document.body.classList.toggle('hidden')
    else if (k === 'p') togglePanel()
    else if (k === 'm') handleSound('mic')
    else if (k === 't') handleSound('tab')
    else if (k === 'i') handleSound('off')
    else if (CAD_TYPES[k - 1]) selectCadType(CAD_TYPES[k - 1].id)   // 1 = the top of the world menu
    else if (k === 'n' || k === 'b') cycleSample(e.shiftKey ? -1 : 1)
    else if (k === 'g') S.manualGlitch = 0.65
    else if (k === 'escape') { togglePanel(false); dock && dock.closeMenus() }
    else return
    poke()
  })

  if (Q.get('ui') === '0') document.body.classList.add('hidden')
  if (DEV || Q.get('panel') === '1') togglePanel(true)
}

window.__viz = {
  ready: false,
  errors,
  state: S,
  cfg,
  serialize: () => serializeConfig(cfg),
  step(dt = 1 / 30, overrideAudio = null) {
    audioOverride = overrideAudio
    const a = update(dt, dt)
    audioOverride = null
    render(a)
    if (panel) panel.updateMeters(a.raw, audio.label, perfInfo(), a.mood, S.club)
  },
  perf: () => perfInfo(),
  /** Bench and tests: force a render scale (0.3 to 1). The governor may still change it later. */
  setRenderScale(q) { scene.setScale(clamp(q, 0.3, 1)) },
  /** Mood engine snapshot: arc hue, chroma, valence/arousal, level, bands, key, colours. */
  mood: () => S.mood && {
    ...S.mood, bands: [...S.mood.bands], key: S.mood.key && {...S.mood.key},
    lineBands: [...S.bands], palette: cfg.palette,
    colors: S.colors.map(c => [...c]),
  },
  /** Lighting desk snapshot: section, scheme, wash, strobe, gain, haze. */
  club: () => S.club && {...S.club, colors: S.club.colors.map(c => [...c])},
  /** Bling snapshot: env = peak envelope 0..1, air = breakdown fog 0..1, then the level of each effect. */
  bling: () => S.bling && {...S.bling, amounts: {...S.bling.amounts}, head: [...S.bling.head], amp: [...S.bling.amp], share: [...S.bling.share], salt: [...S.bling.salt]},
  holdRender(on) { renderHeld = !!on },
  grab(quality = 0.92) { return canvas.toDataURL('image/jpeg', quality) },
  setPalette(id) { pickScheme(id); saveConfig(cfg); panel && panel.sync() },
  async setCadType(typeId, opts) { await selectCadType(typeId, null, opts) },
  async setSample(id) { await selectSampleById(id, {fast: true}) },
  setPanel(on) { togglePanel(on) },
  setIdle(on) { document.body.classList.toggle('idle', !!on) },
  fps: () => +(1000 / Math.max(1, ftAvg)).toFixed(1),
  async playAudioBase64(b64, label = 'SYNTH') {
    const bin = atob(b64), u8 = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
    await audio.useAudioBuffer(u8.buffer, label)
  },
  sampleStart() { audioRecorder = [] },
  sampleStop() { const out = audioRecorder || []; audioRecorder = null; return out },
  audio: () => ({
    ...audio.out,
    label: audio.label,
    kind: audio.kind,
    ctxTime: audio.ctx ? audio.ctx.currentTime : null,
    outputLatency: audio.ctx ? (audio.ctx.outputLatency || 0) : null,
    baseLatency: audio.ctx ? (audio.ctx.baseLatency || 0) : null,
    visualDelay: audio.visualDelay(),
  }),
  engine: audio,
  catalog: () => catalog.map(c => ({id: c.id, type: c.type, name: c.name, is3D: !!c.is3D})),
  board: () => board && {
    id: board.id, type: board.type, name: board.name, credit: board.credit,
    is3D: true,
    info: board.world ? board.world.stats : null,
  },
  /** Worlds on screen, far to near: type, share of the picture, depth window. sweep: 1 = no change under way. */
  stage: () => { const v = stage.parts(S.flyZ); return {sweep: stage.t, preloaded: catalog.filter(c => c.world.ready).map(c => c.type), worlds: v.at.slice(0, v.n).map(p => ({type: p.entry.type, share: p.share, win: [...p.win]}))} },
  /** Dev/test access to the active world object (verification scripts only). */
  world: () => (board ? board.world : null),
}

// Deterministic stepping + audio injection for tools/inspect.mjs. Never exists in normal use.
if (CAPTURE) {
  window.__viz.inspect = createInspector({
    audio, state: S,
    worlds: () => window.__viz.stage().worlds.map(({type, share}) => ({type, share})),
    /** draw = false: only the camera is worked out, to skip ahead quickly. */
    stepFrame(dt, draw = true) { const a = update(dt, dt); render(a, draw); return {...a, club: S.club, bling: S.bling} },
  })
  window.__psyCadInspect = window.__viz.inspect
}

;(async function boot() {
  try {
    scene = new Scene(canvas, {capture: CAPTURE})
    fly3d = new Fly3DContext(scene.gl)
    if (!CAPTURE) gpuTimer = new GpuTimer(scene.gl)
  } catch (e) {
    console.warn(e)
    loader('This visualizer needs WebGL2 (recent Chrome, Edge, Firefox or Safari 15+).')
    return
  }
  resize()
  registerWorlds(fly3d)
  dock = mountDock({
    sound: 'off',
    suggested: cfg.audioSource,
    cad: cfg.cadType,
    theme: cfg.palette,
    intensity: cfg.clubIntensity,
    onIntensity: v => { cfg.clubIntensity = v; saveConfig(cfg); panel && panel.sync() },
    onSound: handleSound,
    onCad: typeId => selectCadType(typeId),
    onTheme: id => { pickScheme(id); saveConfig(cfg); panel && panel.sync() },
    onCycle: (on, set) => { cfg.schemeCycle = on ? 'on' : 'off'; cfg.cycleSet = cleanCycle(set); syncCycle(); saveConfig(cfg); panel && panel.sync() },
    onFullscreen: fullscreen,
  })
  panel = mountPanel({
    cfg,
    onChange: () => { dock.setIntensity(cfg.clubIntensity); syncCycle(); syncTour(); saveConfig(cfg) },
    onPalette: pickScheme,
    onCadType: (typeId, sampleId) => selectCadType(typeId, sampleId),
    onSelectSample: id => selectSampleById(id),
    onToast: toast,
    getSamples: () => samplesForType(cfg.cadType),
    getBoard: () => board,
    onSound: handleSound,
    onNextInput: nextInput,
    getSound: liveSource,
  })
  syncCycle()
  invite()
  window.__viz.dock = dock
  window.__viz.panel = panel
  if (DEV) {
    devRec = mountDevRecorder({audio, panel: $('panel'), onToast: toast})
    if (!CAPTURE) hud = mountDevHud({info: perfInfo})
  }
  wire()
  await activateEntry(findEntry(cfg.sampleId, cfg.cadType), {fast: true, chosen: false})
  // Inspection steps through time without waiting for anything, so there the whole tour loads first.
  if (CAPTURE && board) await board.world.rest
  poke()
  window.__viz.ready = true
  if (!CAPTURE) {
    last = performance.now()
    requestAnimationFrame(frame)
  }
})()
