// =====================================================================================
//  MAIN — Psy-CAD v3 infinite 3D fly-through.
//  Camera speed, sway, roll and FOV come only from knobs. Music drives glow,
//  colour and brightness, with beat-locked pulses under the pulse cap.
// =====================================================================================
import {AudioEngine} from './audio.js'
import {Scene} from './scene.js'
import {Fly3DContext, mat4Perspective, mat4LookAt} from './fly3d.js'
import {PcbFlyWorld} from './worlds/pcb-world.js'
import {MechFlyWorld} from './worlds/mech-world.js'
import {TablesFlyWorld} from './worlds/tables-world.js'
import {loadConfig, saveConfig, PALETTES, serializeConfig, hex3} from './config.js'
import {mountDock} from './dock.js'
import {mountPanel} from './panel.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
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
  const voron = new MechFlyWorld(fly, 'voron')
  const neo = new MechFlyWorld(fly, 'neoracer')
  const tablesWorld = new TablesFlyWorld(fly)
  catalog.push(
    {id: 'wren-v', type: 'pcb3d', name: pcbWorld.meta.name, credit: pcbWorld.meta.credit, licence: 'CERN-OHL-W-2.0', is3D: true, world: pcbWorld},
    {id: 'mech-voron', type: 'mech', name: voron.meta.name, credit: voron.meta.credit, licence: 'GPL-3.0', is3D: true, world: voron},
    {id: 'mech-neoracer', type: 'mech', name: neo.meta.name, credit: neo.meta.credit, licence: 'CERN-OHL-S-2.0', is3D: true, world: neo},
    {id: 'tables-sdf', type: 'tables', name: tablesWorld.meta.name, credit: tablesWorld.meta.credit, licence: '', is3D: true, world: tablesWorld},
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
    if (panel) { panel.sync(); panel.renderLayerTable() }
  } catch (e) {
    console.warn(e)
    toast('Could not load world: ' + (e.message || e), 6000)
  } finally {
    loader(null)
    loading = false
  }
}

async function selectCadType(typeId, preferredId, opts) {
  const targetId = preferredId || lastByType[typeId]
  let entry = targetId ? catalog.find(c => c.id === targetId && c.type === typeId) : null
  if (!entry) entry = catalog.find(c => c.type === typeId)
  if (!entry) return
  await activateEntry(entry, opts)
}

async function selectSampleById(id, opts) {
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
function applyPalette(id) {
  if (id && PALETTES[id]) cfg.palette = id
  const p = PALETTES[cfg.palette] || PALETTES.neon
  pal = {}
  for (const k in p) pal[k] = hex3(p[k])
  const r = document.documentElement.style
  r.setProperty('--accent', p.topB)
  r.setProperty('--accent2', p.botB)
  if (dock) dock.set('theme', cfg.palette)
}
applyPalette()

const S = {
  t: 0, frames: 0,
  smoothDrive: 0, smoothBass: 0, smoothEnergy: 0,
  flyZ: 0.4, flyVel: 0, swayPhase: 0, rollPhase: 0, beatTotal: 0,
  hue: 0, glitch: 0, manualGlitch: 0,
  boardFade: 0, boardFadeTarget: 1,
}

function screenAspect() {
  if (scene && scene.RW > 0 && scene.RH > 0) return scene.RW / scene.RH
  return Math.max(0.25, innerWidth / Math.max(1, innerHeight))
}

let audioRecorder = null
let audioOverride = null

function update(dt, audioDt = dt) {
  S.t += dt
  S.frames++
  const raw = audioOverride ? audioOverride : audio.update(audioDt)
  const gain = cfg.audioGain
  const drive = clamp(raw.drive * clamp(gain, 0, 1.5), 0, 1)
  const bass = clamp(raw.bass * gain * cfg.bassReact, 0, 1.8)
  const mid = clamp(raw.mid * gain * cfg.midReact, 0, 1.8)
  const high = clamp(raw.high * gain * cfg.highReact, 0, 1.8)
  const kick = clamp(raw.kick * gain * cfg.beatPunch, 0, 1.8)
  const energy = clamp(raw.energy * gain, 0, 1.6)

  const dTau = drive > S.smoothDrive ? 0.65 : 1.15
  S.smoothDrive += (drive - S.smoothDrive) * (1 - Math.exp(-dt / dTau))
  S.smoothBass += (bass - S.smoothBass) * (1 - Math.exp(-dt / 0.25))
  S.smoothEnergy += (energy - S.smoothEnergy) * (1 - Math.exp(-dt / 0.45))

  if (audioRecorder) {
    audioRecorder.push({
      t: audio.ctx ? audio.ctx.currentTime : S.t,
      bass: raw.bass, mid: raw.mid, high: raw.high, energy: raw.energy,
      kick: raw.kick, onset: raw.onset, beat: raw.beat,
      beatPhase: raw.beatPhase, beatCount: raw.beatCount, bpm: raw.bpm,
      conf: raw.conf, live: raw.live, drive: raw.drive, glitch: raw.glitch,
    })
  }

  const bpmHz = raw.bpm > 55 ? (raw.bpm / 60) : (cfg.tempoPrior / 60)
  S.beatTotal += dt * bpmHz

  const gTarget = S.manualGlitch > 0 ? 1 : 0
  S.manualGlitch = Math.max(0, S.manualGlitch - dt)
  S.glitch += (gTarget - S.glitch) * clamp(dt * (gTarget > S.glitch ? 9 : 2.6), 0, 1)

  const bright = cfg.musicBright ?? 0
  S.hue += dt * cfg.hueDrift * (0.06 + 0.1 * mid * bright)

  const worldSpeedBase = board && board.type === 'tables' ? 1.12 : board && board.type === 'mech' ? 0.9 : 1.02
  const targetVel = cfg.flySpeed * worldSpeedBase
  S.flyVel += (targetVel - S.flyVel) * (1 - Math.exp(-dt / 0.35))
  S.flyZ += dt * S.flyVel
  S.swayPhase += dt * 0.22 * cfg.flySway
  S.rollPhase += dt * 0.16 * cfg.flyRoll

  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 2.2 : 5.0), 0, 1)
  return {raw, drive, bass, mid, high, kick, energy}
}

function render(a) {
  if (!board) return
  const {raw, mid, high, kick} = a
  const bright = cfg.musicBright ?? 0
  const post = {
    uChroma: cfg.chroma * 0.45 * (1 + 0.18 * kick + 0.15 * high),
    uExposure: cfg.exposure,
    uSaturation: cfg.saturation,
    uTime: S.t,
    uGlitch: S.glitch,
    uKick: Math.min(1.0, kick),
    uBloom: cfg.bloom,
    uBloomThr: cfg.bloomThreshold,
    uGrain: cfg.grain,
    uScanlines: cfg.scanlines,
    uVignette: cfg.vignette,
  }

  const sA = screenAspect()
  const isTables = board.type === 'tables'
  const isMech = board.type === 'mech'
  const swayScale = cfg.flySway * (isTables ? 0.38 : isMech ? 0.32 : 0.4)
  const camX = Math.sin(S.swayPhase) * swayScale
  const camY = Math.cos(S.swayPhase * 0.73) * swayScale * 0.65
  const lookX = Math.sin(S.swayPhase + 0.45) * swayScale * 0.72
  const lookY = Math.cos((S.swayPhase + 0.45) * 0.73) * swayScale * 0.48
  const bank = Math.sin(S.rollPhase) * 0.18 * cfg.flyRoll
  const up = [Math.sin(bank), Math.cos(bank), 0]
  const fovRad = clamp(cfg.flyFov, 32, 98) * Math.PI / 180
  const view = mat4LookAt([camX, camY, -S.flyZ], [lookX, lookY, -S.flyZ - 4.5], up)
  const proj = mat4Perspective(fovRad, sA, 0.05, 120.0)

  const baseFogEnd = isMech ? 3.8 : isTables ? 7.4 : 5.4
  const fogEnd = baseFogEnd / Math.max(0.25, cfg.flyFog)
  const frame = {
    view, proj, w: scene.RW, h: scene.RH,
    lineWidth: cfg.flyLineWidth,
    glow: cfg.flyGlow,
    fogStart: fogEnd * 0.12,
    fogEnd,
    nearFade0: 0.12,
    nearFade1: 0.52,
    hue: cfg.hueShift + S.hue,
    beatPhase: raw.beatPhase,
    beatTotal: S.beatTotal,
    beatN: raw.beatCount,
    drive: S.smoothDrive,
    kick: Math.min(1.0, kick),
    beatWave: cfg.musicGlow ?? 0,
    pulseCap: cfg.pulseCap ?? 0.62,
    colors: [pal.topA, pal.topB, pal.botA, pal.botB, pal.inA, pal.via],
  }
  const trailU = {
    uDecay: clamp(cfg.trails * 0.88, 0, 0.88),
    uTrailShift: cfg.trailShift,
    uIntensity: cfg.intensity * (1 + bright * S.smoothDrive * 0.22),
    uBoardFade: S.boardFade,
    uBgTint: pal.inA,
  }
  scene.render3D((w, h) => {
    frame.w = w; frame.h = h
    board.world.render({
      cfg, flyZ: S.flyZ, camX, camY, time: S.t,
      bass: S.smoothBass, mid, high, kick, drive: S.smoothDrive, frame,
    })
  }, trailU, post)
}

const canvas = $('c')
let scene
let fly3d
let quality = 1
let renderHeld = false

function resize() {
  const dpr = CAPTURE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
  let w = Math.max(2, Math.round(innerWidth * dpr * quality))
  let h = Math.max(2, Math.round(innerHeight * dpr * quality))
  const cap = 2.2e6, ar = w * h
  if (ar > cap) { const k = Math.sqrt(cap / ar); w = Math.round(w * k); h = Math.round(h * k) }
  scene.resize(w, h)
}

let last = performance.now(), ftAvg = 16.6, perfT = 0, meterTick = 0
function frame(now) {
  const rawDt = Math.max(0, (now - last) / 1000), dt = Math.min(0.05, rawDt)
  last = now
  if (!renderHeld) {
    const a = update(dt, Math.min(0.5, rawDt))
    render(a)
    if ((++meterTick % 4) === 0 && panel) panel.updateMeters(a.raw, audio.label)
    ftAvg = lerp(ftAvg, rawDt * 1000, 0.08)
    perfT += dt
    if (perfT > 2.5) {
      perfT = 0
      if (ftAvg > 19.5 && quality > 0.6) { quality = Math.max(0.6, quality * 0.88); resize() }
      else if (ftAvg < 14.5 && quality < 1) { quality = Math.min(1, quality / 0.92); resize() }
    }
  }
  requestAnimationFrame(frame)
}

async function handleSound(kind) {
  if (kind === 'off') {
    audio.useAmbient()
    if (dock) dock.set('sound', 'off')
    toast('Sound off', 1400)
    return
  }
  try {
    await audio.useStream(kind)
    if (dock) dock.set('sound', kind)
    toast(kind === 'mic' ? 'Listening to microphone' : 'Capturing tab audio')
  } catch (e) {
    audio.useAmbient()
    if (dock) dock.set('sound', 'off')
    toast(e.message || String(e), 5000)
  }
}

audio.onChange = kind => {
  if (!dock) return
  if (kind === 'mic' || kind === 'tab') dock.set('sound', kind)
  else if (kind === 'ambient') dock.set('sound', 'off')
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
  if (d.fullscreenElement || d.webkitFullscreenElement) {
    const fn = d.exitFullscreen || d.webkitExitFullscreen
    return fn && fn.call(d)
  }
  const fn = e.requestFullscreen || e.webkitRequestFullscreen
  return fn && fn.call(e)
}

function wire() {
  addEventListener('mousemove', poke)
  addEventListener('pointerdown', poke)
  addEventListener('resize', resize)
  poke()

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
    else if (k === 'n' || k === 'b') cycleSample(e.shiftKey ? -1 : 1)
    else if (k === 'g') S.manualGlitch = 0.65
    else if (k === 'escape') { togglePanel(false); dock && dock.closeMenus() }
    else return
    poke()
  })

  if (Q.get('ui') === '0') document.body.classList.add('hidden')
  if (Q.get('dev') === '1' || Q.get('panel') === '1') togglePanel(true)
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
    if (panel) panel.updateMeters(a.raw, audio.label)
  },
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
}

;(async function boot() {
  try {
    scene = new Scene(canvas, {capture: CAPTURE})
    fly3d = new Fly3DContext(scene.gl)
  } catch (e) {
    console.warn(e)
    loader('This visualizer needs WebGL2 (recent Chrome, Edge, Firefox or Safari 15+).')
    return
  }
  resize()
  registerWorlds(fly3d)
  dock = mountDock({
    sound: 'off',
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
  })
  window.__viz.dock = dock
  window.__viz.panel = panel
  wire()
  await activateEntry(findEntry(cfg.sampleId, cfg.cadType), {fast: true})
  poke()
  window.__viz.ready = true
  if (!CAPTURE) {
    last = performance.now()
    requestAnimationFrame(frame)
  }
})()
