// =====================================================================================
//  MAIN — Psy-CAD v3 infinite 3D fly-through.
//  Camera speed, sway, roll and FOV come only from knobs. The one exception is flight.js:
//  with no music playing the flight eases down to a crawl. Music drives glow,
//  colour and brightness only: the mood engine (features.js) picks colours on the
//  joyful indigo-to-pink arc (258°–342° OKLCH), a continuous loudness envelope sets
//  brightness, three band groups weight the line roles, and beat-locked pulses stay
//  under the pulse cap with one soft, rate-limited beat halo. The optional Club style
//  (club.js) replaces colour and light with kick-locked washes. Rendering is
//  camera-relative (eye at z = 0).
// =====================================================================================
import {AudioEngine, inputIds, sourceError} from './audio.js'
import {Scene, GpuTimer} from './scene.js'
import {QualityGovernor} from './quality.js'
import {mountDevHud} from './devhud.js'
import {Fly3DContext, mat4Perspective, mat4LookAt} from './fly3d.js'
import {PcbFlyWorld} from './worlds/pcb-world.js'
import {MechFlyWorld} from './worlds/mech-world.js'
import {TablesFlyWorld} from './worlds/tables-world.js'
import {DrawingFlyWorld} from './worlds/drawing-world.js'
import {CodeFlyWorld} from './worlds/code-world.js'
import {loadConfig, saveConfig, PALETTES, serializeConfig, hex3, canonicalSampleId, AUDIO_SOURCES} from './config.js'
import {mountDock} from './dock.js'
import {mountPanel} from './panel.js'
import {MoodDirector, moodColors, arcColor} from './features.js'
import {ClubDirector} from './club.js'
import {Flight} from './flight.js'
import {createInspector} from './inspect.js'
import {mountDevRecorder} from './devrec.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
const DEV = Q.get('dev') === '1'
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
  catalog.push(
    {id: 'wren-v', type: 'pcb3d', name: pcbWorld.meta.name, credit: pcbWorld.meta.credit, licence: 'CERN-OHL-W-2.0', is3D: true, world: pcbWorld},
    {id: 'mech-fenrir', type: 'mech', name: fenrir.meta.name, credit: fenrir.meta.credit, licence: 'CERN-OHL-P-2.0', is3D: true, world: fenrir},
    {id: 'tables-sdf', type: 'tables', name: tablesWorld.meta.name, credit: tablesWorld.meta.credit, licence: '', is3D: true, world: tablesWorld},
    {id: 'mech-drawing', type: 'drawing', name: drawingWorld.meta.name, credit: drawingWorld.meta.credit, licence: 'CERN-OHL-P-2.0', is3D: true, world: drawingWorld},
    {id: 'code', type: 'code', name: codeWorld.meta.name, credit: codeWorld.meta.credit, licence: '', is3D: true, world: codeWorld},
  )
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

function waitFor(cond, ms) {
  return new Promise(res => {
    const t0 = performance.now()
    const f = () => (cond() || performance.now() - t0 > ms) ? res() : setTimeout(f, 25)
    f()
  })
}

async function activateEntry(entry, {fast = false} = {}) {
  if (!entry || loading) return
  loading = true
  try {
    if (!fast && board) {
      S.boardFadeTarget = 0
      await waitFor(() => S.boardFade < 0.05, 900)
    }
    loader(`LOADING ${entry.name.toUpperCase()}`)
    await entry.world.load(m => loader(`${entry.name.toUpperCase()} · ${m}`))
    scene.clearFeedback()
    governor.restart()
    S.flyZ = 0.4
    board = {...entry}
    cfg.cadType = entry.type
    cfg.sampleId = entry.id
    lastByType[entry.type] = entry.id
    saveConfig(cfg)
    S.boardFade = fast ? 1 : 0
    S.boardFadeTarget = 1
    updateCredit()
    if (dock) dock.set('cad', entry.type)
    if (panel) panel.sync()
  } catch (e) {
    console.warn(e)
    toast('Could not load world: ' + (e.message || e), 6000)
  } finally {
    loader(null)
    loading = false
  }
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

function cycleSample(dir) {
  if (!catalog.length) return
  const idx = board ? catalog.findIndex(c => c.id === board.id) : 0
  const next = catalog[((idx + dir) % catalog.length + catalog.length) % catalog.length]
  if (next) activateEntry(next)
}

function updateCredit() {
  const el = $('credit')
  if (!el || !board) return
  el.textContent = board.credit || ''
}

let pal = null
let roles = []   // the theme's six role colours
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
function applyPalette(id) {
  if (id && PALETTES[id]) cfg.palette = id
  if (!PALETTES[cfg.palette]) cfg.palette = 'mood'
  const p = PALETTES[cfg.palette]
  pal = {mood: !!p.mood}
  for (const k in p) if (k !== 'mood') pal[k] = hex3(p[k])
  roles = [pal.topA, pal.topB, pal.botA, pal.botB, pal.inA, pal.via]
  setAccent(p.topB, p.botB)
  if (dock) dock.set('theme', cfg.palette)
}
applyPalette()

const S = {
  t: 0, frames: 0,
  smoothDrive: 0, smoothBass: 0, smoothEnergy: 0,
  // Mood engine output (hue on the joyful arc, chroma, valence/arousal, loudness level,
  // 3 band groups) and the six role colours derived from it.
  mood: null, moodCols: null, colors: null, club: null, bands: [1, 1, 1],
  flyZ: 0.4, flyVel: 0, flight: null, sound: false, present: false, swayPhase: 0, rollPhase: 0, beatTotal: 0,
  hue: 0, glitch: 0, manualGlitch: 0,
  boardFade: 0, boardFadeTarget: 1,
  // Soft beat halo: one rate-limited swell (attack 12 ms, release 220 ms, >= 450 ms apart)
  halo: 0, haloStrength: 0, lastHaloT: -1e9,
  dt: 1 / 60,
}

const TAU = Math.PI * 2
const wrap = (x, p) => x - Math.floor(x / p) * p
// Flight speed per world at the same knob value; the reading worlds pass more slowly.
const WORLD_SPEED = {pcb3d: 1.02, mech: 0.9, tables: 1.12, drawing: 0.76, code: 0.76}
// Club style per world: light left at full wash, and haze. Dense or text-heavy worlds
// need less of both, or the bright state buries their lines.
const CLUB_LIGHT = {pcb3d: [0.85, 4.8], mech: [0.42, 1.9], tables: [0.78, 2.4], drawing: [0.78, 3.1], code: [0.67, 2.5]}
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
const clubOpts = {feat: null, kickAges: null, envPulse: null, live: 0, wash: 1, strobe: 0, reduced: reducedMotion, theme: null}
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

  // Club style: kicks, sections and palette pairs. Colour and light only.
  if (cfg.reactivityStyle === 'club') {
    if (!S.club) clubDirector.reset()
    clubOpts.feat = raw.feat; clubOpts.kickAges = raw.kickAges; clubOpts.envPulse = raw.pulse
    clubOpts.live = gain01 > 0 ? raw.drive : 0
    clubOpts.wash = cfg.clubWash; clubOpts.strobe = cfg.clubStrobe
    clubOpts.theme = pal.mood ? null : roles
    S.club = clubDirector.step(audioDt, clubOpts)
  } else S.club = null
  if (devRec) devRec.frame(raw, S.club)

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

  const worldSpeedBase = (board && WORLD_SPEED[board.type]) || 1.02
  // Only music versus silence reaches the flight, never a beat or a level.
  S.sound = !!(raw.feat && raw.feat.live)
  flightOpts.speed = cfg.flySpeed * worldSpeedBase
  flightOpts.idle = cfg.idleSpeed ?? 0.1; flightOpts.ease = cfg.idleEase ?? 2.5
  flightOpts.sound = S.sound
  S.flight = flightOpts
  S.flyZ += flight.step(dt, flightOpts)
  S.flyVel = flight.vel
  S.present = flight.presence.present
  S.swayPhase += dt * 0.22 * cfg.flySway
  S.rollPhase += dt * 0.16 * cfg.flyRoll

  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 2.2 : 5.0), 0, 1)
  S.dt = dt
  tick.raw = raw; tick.drive = drive; tick.kick = kick; tick.halo = halo
  tick.energy = energy; tick.mood = mood; tick.dt = dt
  return tick
}

const flight = new Flight()
const moodDirector = new MoodDirector()
const clubDirector = new ClubDirector()
let accentTick = 0
const tintA = [0, 0, 0], tintB = [0, 0, 0], tintC = [0, 0, 0]
const eye = [0, 0, 0], look = [0, 0, -4.5], up = [0, 1, 0]
const post = {}, trailU = {}
const frame3d = {view: new Float32Array(16), proj: new Float32Array(16), nearFade0: 0.12, nearFade1: 0.52, bands: S.bands}
const worldCtx = {cfg, frame: frame3d, flyZ: 0, camX: 0, camY: 0, time: 0, dt: 0, kick: 0, drive: 0}
const drawWorld = (w, h) => {
  frame3d.w = w; frame3d.h = h
  board.world.render(worldCtx)
}

function render(a) {
  if (!board) return
  const {raw, halo, mood, dt} = a
  // Music brightness: a smooth, continuous push from the loudness envelope (no gate).
  // Exactly 1.0 in silence; quiet passages dip slightly, loud ones lift.
  const bright = clamp(cfg.musicBright ?? 0.7, 0, 1.5)
  const loudPush = bright * 0.4 * (mood.level - 0.4 * mood.live) * Math.min(1, clamp(cfg.audioGain, 0, 1.5))
  const club = S.club
  const clubSet = CLUB_LIGHT[board.type] || CLUB_LIGHT.pcb3d, clubLight = clubSet[0], clubHaze = clubSet[1]
  const intensity = 0.92 * (club ? club.gain * lerp(1, clubLight, club.wash) : 1 + loudPush)
  const moodAmt = clamp(cfg.moodAmount ?? 1, 0, 1)

  let colors, trailTint, fringeA, fringeB
  if (club) {
    colors = club.colors
    trailTint = colors[0]
    fringeA = colors[2]
    fringeB = colors[1]
    if ((++accentTick % 20) === 0) setAccent(cssRgb(clubDirector.bright[1]), cssRgb(clubDirector.bright[2]))
  } else if (pal.mood) {
    // Everything follows the mood position on the chosen range (1 = joyful arc).
    S.moodCols = moodColors(mood.hue, mood.chroma, mood.arousal, S.moodCols, mood.range)
    colors = S.moodCols
    trailTint = arcColor(mood.hue, 0.1, mood.chroma, 0.68, mood.range, tintA)
    fringeA = arcColor(mood.hue, -0.3, mood.chroma, 0.62, mood.range, tintB)
    fringeB = arcColor(mood.hue, 0.3, mood.chroma, 0.74, mood.range, tintC)
    if ((++accentTick % 20) === 0) setAccent(cssRgb(colors[1]), cssRgb(colors[3]))
  } else {
    colors = roles
    trailTint = pal.botB
    fringeA = pal.topA
    fringeB = pal.botB
  }

  S.colors = colors

  post.uHaze = club ? club.haze * clubHaze : 0
  post.uChroma = cfg.chroma * 0.45
  post.uFringeA = fringeA
  post.uFringeB = fringeB
  post.uExposure = cfg.exposure
  post.uSaturation = cfg.saturation
  post.uTime = wrap(S.t, 1000)
  post.uGlitch = S.glitch
  post.uHalo = club ? club.wash : Math.min(1.0, halo)
  post.uBloom = cfg.bloom
  post.uBloomThr = cfg.bloomThreshold
  post.uGrain = cfg.grain
  post.uVignette = cfg.vignette

  const sA = screenAspect()
  const isTables = board.type === 'tables'
  const isMech = board.type === 'mech'
  const isGallery = board.type === 'drawing' || board.type === 'code'
  const swayScale = cfg.flySway * (isTables ? 0.38 : isMech ? 0.32 : isGallery ? 0.28 : 0.4)
  const camX = Math.sin(S.swayPhase) * swayScale
  const camY = Math.cos(S.swayPhase * 0.73) * swayScale * 0.65
  const lookX = Math.sin(S.swayPhase + 0.45) * swayScale * 0.72
  const lookY = Math.cos((S.swayPhase + 0.45) * 0.73) * swayScale * 0.48
  const bank = Math.sin(S.rollPhase) * 0.18 * cfg.flyRoll
  up[0] = Math.sin(bank); up[1] = Math.cos(bank)
  const fovRad = clamp(cfg.flyFov, 32, 98) * Math.PI / 180
  if (CAPTURE) S.cam = {pos: [camX, camY, S.flyZ], look: [lookX, lookY], bank, fov: fovRad}
  // Camera-relative rendering: the eye stays at z = 0 and every world places its
  // geometry at (worldZ - cameraZ), computed in JS doubles. Float32 vertex maths on
  // the GPU then never sees large coordinates, so hours of flight cannot jitter.
  eye[0] = camX; eye[1] = camY
  look[0] = lookX; look[1] = lookY
  const f = frame3d
  mat4LookAt(eye, look, up, f.view)
  mat4Perspective(fovRad, sA, 0.05, 120.0, f.proj)

  // The rocket interior is a long tunnel: deeper fog so the next stages show ahead.
  const baseFogEnd = isMech ? 8.6 : isTables ? 7.4 : 7.8
  const fogEnd = baseFogEnd / Math.max(0.25, cfg.flyFog)
  f.lineWidth = cfg.flyLineWidth
  // Livelier music glows a touch more, calmer music a touch less.
  f.glow = cfg.flyGlow * (1 + 0.25 * mood.live * moodAmt * (mood.arousal - 0.4))
  f.fogStart = fogEnd * (isTables ? 0.12 : 0.18)
  f.fogEnd = fogEnd
  // Colour patterns that follow world z add this back; small float error there is invisible.
  f.zOrigin = -S.flyZ
  f.hue = wrap(cfg.hueShift + S.hue, TAU)
  f.beatPhase = club ? club.kickAge / clubDirector.period : raw.beatPhase
  // Wrapped on an even period so the 2-beat travelling wave and hashes stay continuous
  f.beatTotal = wrap(S.beatTotal, 1024)
  f.beatN = wrap(club ? club.kickN : raw.beatCount || 0, 1024)
  f.drive = S.smoothDrive
  f.kick = club ? club.wash : Math.min(1.0, halo)
  f.beatWave = cfg.musicGlow ?? 0
  f.pulseCap = cfg.pulseCap ?? 0.62
  f.colors = colors
  // Trails decay per second, not per frame: 120 Hz ProMotion matches 60 Hz.
  const frames60 = clamp(dt, 0, 0.1) * 60
  // Small text smears easily, so the reading worlds keep only a hint of the trail.
  const decay60 = clamp(cfg.trails * 0.88, 0, 0.88) * (isGallery ? 0.3 : 1)
  trailU.uDecay = Math.pow(decay60, frames60)
  trailU.uTrailShift = 1 - Math.pow(1 - clamp(cfg.trailShift, 0, 0.99), frames60)
  trailU.uTrailTint = trailTint
  trailU.uIntensity = intensity
  trailU.uBoardFade = S.boardFade

  worldCtx.flyZ = S.flyZ; worldCtx.camX = camX; worldCtx.camY = camY
  worldCtx.time = S.t; worldCtx.dt = dt
  worldCtx.kick = halo; worldCtx.drive = S.smoothDrive
  // The haze blur runs in every Club frame, however faint the haze is, and never in Mood.
  scene.render3D(drawWorld, trailU, post, !!club)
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
    refreshHz: 1000 / governor.refresh,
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
  requestAnimationFrame(frame)
}

// ---- Sound source. Capture only ever starts from a click or a key, never on load.
const liveSource = () => AUDIO_SOURCES.some(s => s.id === audio.kind) ? audio.kind : 'off'
function syncSound() {
  if (dock) { dock.suggest(cfg.audioSource); dock.set('sound', liveSource()) }
  if (panel) panel.syncAudio()
}
audio.onChange = kind => {
  if (kind === 'ambient') hideHint()
  syncSound()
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
    if (!loading && !document.body.classList.contains('panel') && !openMenu) {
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
    else if (k === '1') selectCadType('pcb3d')
    else if (k === '2') selectCadType('mech')
    else if (k === '3') selectCadType('tables')
    else if (k === '4') selectCadType('drawing')
    else if (k === '5') selectCadType('code')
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
    colors: (S.colors || roles).map(c => [...c]),
  },
  /** Club style snapshot (null in Mood style): section, pair, wash, strobe, gain, haze. */
  club: () => S.club && {...S.club, colors: S.club.colors.map(c => [...c])},
  holdRender(on) { renderHeld = !!on },
  grab(quality = 0.92) { return canvas.toDataURL('image/jpeg', quality) },
  setPalette(id) { applyPalette(id); saveConfig(cfg); panel && panel.sync() },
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
  /** Dev/test access to the active world object (verification scripts only). */
  world: () => (board ? board.world : null),
}

// Deterministic stepping + audio injection for tools/inspect.mjs. Never exists in normal use.
if (CAPTURE) {
  window.__viz.inspect = createInspector({
    audio, state: S,
    stepFrame(dt) { const a = update(dt, dt); render(a); return {...a, club: S.club} },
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
    onSound: handleSound,
    onCad: typeId => selectCadType(typeId),
    onTheme: id => { applyPalette(id); saveConfig(cfg); panel && panel.sync() },
    onFullscreen: fullscreen,
  })
  panel = mountPanel({
    cfg,
    onChange: () => saveConfig(cfg),
    onPalette: id => applyPalette(id),
    onCadType: (typeId, sampleId) => selectCadType(typeId, sampleId),
    onSelectSample: id => selectSampleById(id),
    onToast: toast,
    getSamples: () => samplesForType(cfg.cadType),
    getBoard: () => board,
    onSound: handleSound,
    onNextInput: nextInput,
    getSound: liveSource,
  })
  window.__viz.dock = dock
  window.__viz.panel = panel
  if (DEV) {
    devRec = mountDevRecorder({audio, panel: $('panel'), onToast: toast})
    if (!CAPTURE) hud = mountDevHud({info: perfInfo})
  }
  wire()
  await activateEntry(findEntry(cfg.sampleId, cfg.cadType), {fast: true})
  poke()
  window.__viz.ready = true
  if (!CAPTURE) {
    last = performance.now()
    requestAnimationFrame(frame)
  }
})()
