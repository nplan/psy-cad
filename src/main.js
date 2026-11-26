// =====================================================================================
//  MAIN — Psy-CAD v2 unified visualizer state machine, CAD catalog, dock & dev panel.
// =====================================================================================
import {readDomFiles, identify, prepareBoard, filesFromBase64Zip} from './gerber.js'
import {loadUserFiles, rasterizeDrawing, drawingPanelLayers, loadSampleRecord} from './cad/index.js'
import {AudioEngine} from './audio.js'
import {Scene} from './scene.js'
import {loadConfig, saveConfig, PALETTES, CAD_TYPES, LAYER_KEYS, serializeConfig, hex3} from './config.js'
import {mountDock} from './dock.js'
import {mountPanel} from './panel.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
const $ = id => document.getElementById(id)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }

const errors = []
window.addEventListener('error', e => errors.push(String(e.message)))
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason && e.reason.message || e.reason)))

const cfg = loadConfig()
const audio = new AudioEngine(cfg)

// ---------------------------------------------------------------- toast / loader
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

// ---------------------------------------------------------------- catalog (all 7 CAD types)
const catalog = []
for (const b of (window.PCBVIZ_BOARDS || [])) {
  catalog.push({
    id: b.id,
    type: 'pcb',
    name: b.name,
    credit: b.credit || '',
    licence: b.licence || '',
    zip: b.zip,
    files: null,
    overrides: {},
    isGerber: true,
    user: false,
  })
}
for (const s of (window.PCBVIZ_SAMPLES || [])) {
  if (s.board) continue
  catalog.push({
    id: s.id,
    type: s.type,
    name: s.name,
    credit: s.credit || '',
    licence: s.licence || '',
    sample: s,
    drawing: null,
    isGerber: false,
    user: false,
  })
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
    if (exact) return exact
  }
  const byType = catalog.find(c => c.type === fallbackType)
  return byType || catalog[0] || null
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
      await waitFor(() => S.boardFade < 0.04, 1200)
    }
    loader(`LOADING ${entry.name.toUpperCase()}`)
    const res = Math.min(cfg.textureRes, scene.maxTex, (navigator.deviceMemory && navigator.deviceMemory < 4) ? 2048 : 1e9)
    let bd, layers
    if (entry.isGerber) {
      if (!entry.files) entry.files = filesFromBase64Zip(entry.zip)
      layers = identify(entry.files, entry.overrides || {})
      bd = await prepareBoard(layers, {res}, m => loader(`${entry.name.toUpperCase()} · ${m.toUpperCase()}`))
    } else {
      if (entry.sample && !entry.drawing) entry.drawing = await loadSampleRecord(entry.sample, window.PCBVIZ_BOARDS || [])
      bd = await rasterizeDrawing(entry.drawing, {res}, m => loader(`${entry.name.toUpperCase()} · ${m.toUpperCase()}`))
      layers = drawingPanelLayers(entry.drawing)
    }
    scene.setBoard(bd)
    bd.canvases = null
    bd.fields = null
    board = {...entry, bd, layers}
    cfg.cadType = entry.type
    cfg.sampleId = entry.id
    lastByType[entry.type] = entry.id
    saveConfig(cfg)
    pickFocus(true)
    S.boardFade = fast ? 1 : 0
    S.boardFadeTarget = 1
    updateCredit()
    if (dock) dock.set('cad', entry.type)
    if (panel) { panel.sync(); panel.renderLayerTable() }
  } catch (e) {
    console.warn(e)
    toast('Could not load drawing: ' + (e.message || e), 6000)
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

function guessName(list) {
  const z = list.find(f => /\.zip$/i.test(f.name))
  if (z) return z.name.replace(/\.zip$/i, '')
  const n = list.map(f => f.name.replace(/[-_.][^-_.]*$/, ''))
  return (n[0] || 'Imported drawing').slice(0, 40)
}

function loaderToCadType(loaderId, filename = '') {
  if (loaderId === 'kicad-sch') return 'schematic'
  if (loaderId === 'gds') return 'chip'
  if (loaderId === 'geojson') return 'topo'
  if (loaderId === 'csv') return 'csv'
  if (loaderId === 'dxf') return /floor|plan|house|room|arch|cinema|bldg/i.test(filename) ? 'floorplan' : 'mechanical'
  return 'pcb'
}

async function importFiles(list) {
  if (!list || !list.length) return
  loader('READING FILES')
  try {
    const drawing = await loadUserFiles(list)
    if (drawing) {
      loader(null)
      const type = loaderToCadType(drawing.loader, list[0] && list[0].name)
      const entry = {
        id: 'user-' + Date.now(),
        type,
        name: drawing.name || guessName(list),
        credit: 'Loaded from your files',
        licence: '',
        drawing,
        isGerber: false,
        user: true,
      }
      catalog.push(entry)
      await activateEntry(entry, {fast: true})
      const p = drawing.layers.reduce((s, l) => s + l.polylines.length, 0)
      toast(`Loaded ${entry.name} · ${drawing.layers.length} layers · ${p} paths`, 4500)
      return
    }
  } catch (e) {
    console.warn(e)
    loader(null)
    toast('Could not read drawing: ' + (e.message || e), 6000)
    return
  }
  try {
    const files = await readDomFiles(list)
    loader(null)
    if (!files.length) { toast('No recognised CAD files found'); return }
    const entry = {
      id: 'user-pcb-' + Date.now(),
      type: 'pcb',
      name: guessName(list),
      credit: 'Loaded from your files',
      licence: '',
      files,
      overrides: {},
      isGerber: true,
      user: true,
    }
    catalog.push(entry)
    await activateEntry(entry, {fast: true})
    const L = board && board.layers ? board.layers.filter(l => l.type !== 'ignore').length : 0
    toast(`Loaded ${entry.name} · ${L} Gerber layers`, 4500)
  } catch (e) {
    loader(null)
    toast('Could not read Gerber files: ' + (e.message || e), 6000)
  }
}

function updateCredit() {
  const el = $('credit')
  if (!el || !board) return
  el.textContent = board.credit ? (board.credit + (board.licence ? ' · ' + board.licence : '')) : ''
}

// ---------------------------------------------------------------- palette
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

// Exact analytical critically-damped spring (smoothTime ≈ 1-2s settle, zero overshoot, C1 velocity)
function damp(cur, vel, target, smoothTime, dt) {
  const omega = 2 / Math.max(0.001, smoothTime)
  const x = omega * dt
  const exp = Math.exp(-x)
  const diff = cur - target
  const tmp = (vel + omega * diff) * dt
  return [target + (diff + tmp) * exp, (vel - omega * tmp) * exp]
}

// ---------------------------------------------------------------- unified state machine
const S = {
  t: 0, tv: 0, motionT: 0, hue: 0, frames: 0,
  // Critically-damped motion envelopes (value + velocity)
  driveS: 0, driveV: 0,
  energyS: 0, energyV: 0,
  bassS: 0, bassV: 0,
  midS: 0, midV: 0,
  highS: 0, highV: 0,
  kickS: 0, kickV: 0,
  // Monotonically integrated oscillator phases (never t * varyingRate)
  driftPhase: 0, breathePhase: 0, swayPhase: 0,
  parPhaseX: 0, parPhaseY: 0, tiltPhase: 0,
  pulsePhase: 0, pulseEnv: 0, pulseTrigId: 0, lastPulseT: -10, pulseCount: 0,
  // Critically-damped camera & layer parameters
  focus: [0.75, 0.5], focusVel: [0, 0], focusTarget: [0.75, 0.5], lastFocus: [0.75, 0.5],
  viewScale: 0.6, viewScaleV: 0,
  camYaw: 0, camTilt: 0.14, camTiltV: 0,
  layerSepS: 0.6, layerSepV: 0,
  parAmpS: 0, parAmpV: 0,
  orbitYaw: 0, sweepClock: 0.5, peelClock: 0, peelActive: 0, peelAmt: 0,
  par: [0, 0], glitch: 0, manualGlitch: 0,
  boardFade: 0, boardFadeTarget: 1, beatsSinceFocus: 0,
}

function screenAspect() {
  if (scene && scene.RW > 0 && scene.RH > 0) return scene.RW / scene.RH
  return Math.max(0.25, innerWidth / Math.max(1, innerHeight))
}

function computeViewScale(aspect, sAspect) {
  const cover = Math.min(1.0, aspect / sAspect)
  const contain = Math.max(1.0, aspect / sAspect) * 1.08
  if (cfg.zoom >= 1.0) return cover / cfg.zoom
  const t = clamp((1.0 - cfg.zoom) / 0.45, 0, 1)
  return lerp(cover, contain, t)
}

function focusBounds(aspect, sAspect, scale, yaw, tilt) {
  const halfH = 0.5 * scale
  const halfW = 0.5 * scale * sAspect
  const pad = 1.0 + 0.12 * Math.abs(Math.sin(yaw)) + 0.14 * Math.sin(tilt)
  const mx = Math.min(aspect * 0.5, halfW * pad)
  const my = Math.min(0.5, halfH * pad)
  return {minX: mx, maxX: Math.max(mx, aspect - mx), minY: my, maxY: Math.max(my, 1.0 - my)}
}

function pickFocus(snap) {
  if (!board) return
  const {gw, gh, data} = board.bd.info.density
  const A = board.bd.aspect
  const sA = screenAspect()
  const baseScale = computeViewScale(A, sA)
  const b = focusBounds(A, sA, baseScale, S.camYaw, cfg.stackTilt * 0.9)

  // Weighted random sample biased toward the densest geometry inside the valid viewport bounds
  let tot = 0
  const weights = new Float32Array(data.length)
  for (let k = 0; k < data.length; k++) {
    const gx = k % gw, gy = (k / gw) | 0
    const cx = (gx + 0.5) / gw * A
    const cy = 1 - (gy + 0.5) / gh
    const inside = (cx >= b.minX - 0.08 && cx <= b.maxX + 0.08 && cy >= b.minY - 0.08 && cy <= b.maxY + 0.08) ? 1.0 : 0.15
    const w = (data[k] * data[k] + 0.01) * inside
    weights[k] = w
    tot += w
  }
  let r = Math.random() * tot, pick = 0
  for (; pick < weights.length - 1; pick++) { r -= weights[pick]; if (r <= 0) break }
  const gx = pick % gw, gy = (pick / gw) | 0
  const tx = clamp((gx + 0.5) / gw * A, b.minX, b.maxX)
  const ty = clamp(1 - (gy + 0.5) / gh, b.minY, b.maxY)
  const cx = A * 0.5, cy = 0.5
  S.focusTarget = [lerp(cx, tx, cfg.panRange), lerp(cy, ty, cfg.panRange)]
  if (snap) {
    S.focus = [...S.focusTarget]
    S.focusVel = [0, 0]
    S.lastFocus = [...S.focusTarget]
    S.viewScale = baseScale
    S.viewScaleV = 0
    S.camTilt = cfg.stackTilt * 0.94
    S.camTiltV = 0
    S.layerSepS = cfg.layerSep * 0.76
    S.layerSepV = 0
  }
}

function activeLayerSlots() {
  if (!board) return [0]
  const inner = Math.min(3, board.bd.info.inner || 0)
  const list = [0]
  if (inner >= 1) list.push(1)
  if (inner >= 2) list.push(2)
  if (inner >= 3) list.push(3)
  list.push(4)
  return list
}

let audioRecorder = null
let audioOverride = null

function update(dt, audioDt = dt) {
  dt = clamp(dt, 0, 0.05)
  audioDt = clamp(audioDt, 0, 0.05)
  S.t += dt
  S.frames++
  const raw = audioOverride ? audioOverride : audio.update(audioDt)
  const gain = cfg.audioGain
  const driveRaw = clamp(raw.drive * clamp(gain, 0, 1.5), 0, 1)
  const bassRaw = clamp(raw.bass * gain * cfg.bassReact, 0, 1.6)
  const midRaw = clamp(raw.mid * gain * cfg.midReact, 0, 1.6)
  const highRaw = clamp(raw.high * gain * cfg.highReact, 0, 1.6)
  const kickRaw = clamp(raw.kick * gain * cfg.beatPunch, 0, 1.6)
  const energyRaw = clamp(raw.energy * gain, 0, 1.5)

  // Critically-damped smoothing (~1.3-1.6s on motion drive/energy) prevents any
  // jump or fast-forward across music start, stop, tempo lock, or unlock.
  ;[S.driveS, S.driveV] = damp(S.driveS, S.driveV, driveRaw, 1.45, dt)
  ;[S.energyS, S.energyV] = damp(S.energyS, S.energyV, energyRaw, 1.35, dt)
  ;[S.bassS, S.bassV] = damp(S.bassS, S.bassV, bassRaw, 0.45, dt)
  ;[S.midS, S.midV] = damp(S.midS, S.midV, midRaw, 0.45, dt)
  ;[S.highS, S.highV] = damp(S.highS, S.highV, highRaw, 0.40, dt)
  ;[S.kickS, S.kickV] = damp(S.kickS, S.kickV, kickRaw, 0.28, dt)

  const drive = clamp(S.driveS, 0, 1)
  const energy = clamp(S.energyS, 0, 1.5)
  const bass = clamp(S.bassS, 0, 1.6)
  const mid = clamp(S.midS, 0, 1.6)
  const high = clamp(S.highS, 0, 1.6)
  const kick = clamp(S.kickS, 0, 1.6)

  if (audioRecorder) {
    audioRecorder.push({
      t: audio.ctx ? audio.ctx.currentTime : S.t,
      bass: raw.bass, mid: raw.mid, high: raw.high, energy: raw.energy,
      kick: raw.kick, onset: raw.onset, beat: raw.beat, halfBeat: !!raw.halfBeat,
      tempoLocked: !!raw.tempoLocked,
      beatPhase: raw.beatPhase, beatCount: raw.beatCount, bpm: raw.bpm,
      conf: raw.conf, live: raw.live, drive: raw.drive, glitch: raw.glitch,
    })
  }

  const idleScale = cfg.idleMotion * cfg.idleSpeed
  const motion = Math.max(drive, idleScale * 0.45)
  S.motionT += dt * clamp(0.18 * idleScale + 0.85 * drive, 0, 1.2)
  S.tv += dt * clamp(0.12 * Math.max(0.15, idleScale) + 0.85 * drive, 0, 1.2)

  // Beat-synced, rate-capped trace pulse scheduler (beats or at most half-beats,
  // never high-band chatter; strictly respects pulseRateCap & minimum pulse spacing).
  const rateCap = clamp(cfg.pulseRateCap ?? 1.5, 0.25, 4.0)
  const minSpacing = Math.max(0.22, 1.0 / rateCap)
  const sincePulse = S.t - S.lastPulseT
  let pulseTriggered = false
  if (cfg.pulseStrength > 0.005 || cfg.netFlash > 0.005) {
    if (driveRaw > 0.22 && sincePulse >= minSpacing) {
      const allowHalf = raw.halfBeat && raw.tempoLocked && rateCap >= 2.2
      const unlockedBassHit = !raw.tempoLocked && raw.onset > 0.55 && raw.bass > 0.35
      if (raw.beat || allowHalf || unlockedBassHit) {
        S.lastPulseT = S.t
        S.pulseTrigId++
        S.pulseCount++
        S.pulseEnv = 1.0
        pulseTriggered = true
      }
    } else if (driveRaw < 0.08 && cfg.idleMotion > 0.1 && cfg.pulseStrength > 0.05 && sincePulse >= 3.5) {
      S.lastPulseT = S.t
      S.pulseTrigId++
      S.pulseEnv = 0.26 * cfg.idleMotion
      pulseTriggered = true
    }
  }
  if (!pulseTriggered) {
    S.pulseEnv *= Math.exp(-dt / 0.58)
    if (S.pulseEnv < 0.002) S.pulseEnv = 0
  }
  // Strictly monotonic phase integration for pulses (never uTime * varyingSpeed)
  const pulseRate = clamp(cfg.pulseSpeed * (0.55 + 0.75 * drive) * 2.2, 0, 8.0)
  S.pulsePhase = (S.pulsePhase + dt * pulseRate) % 6283.185

  const gTarget = Math.max(raw.glitch * gain, S.manualGlitch > 0 ? 1 : 0) * cfg.glitch * Math.max(drive, S.manualGlitch > 0 ? 1 : 0)
  S.manualGlitch = Math.max(0, S.manualGlitch - dt)
  S.glitch += (gTarget - S.glitch) * clamp(dt * (gTarget > S.glitch ? 8 : 2.4), 0, 1)

  S.hue += dt * clamp(cfg.hueDrift * (0.04 * idleScale + 0.14 * drive * (0.35 + 0.65 * mid)), 0, 0.8)

  // Touring focus jumps on beats (and very gently on idle timer)
  if (cfg.panSpeed > 0.01 && cfg.panRange > 0.01) {
    if (raw.beat && drive > 0.35 && cfg.beatJump > 0.02) {
      S.beatsSinceFocus++
      const threshold = Math.max(6, Math.round(lerp(28, 8, cfg.beatJump))) + (hash(S.t) * 6 | 0)
      if (S.beatsSinceFocus >= threshold) {
        S.beatsSinceFocus = 0
        pickFocus(false)
      }
    } else if (drive < 0.15 && cfg.idleMotion > 0.05 && S.frames % 360 === 0) {
      pickFocus(false)
    }
  }

  // Critically-damped focus touring (smooth glide, bounded velocity)
  const panSmooth = clamp(1.2 / Math.max(0.08, cfg.panSpeed * (0.12 * idleScale + 0.45 * drive * (0.45 + 0.55 * energy))), 1.1, 8.0)
  ;[S.focus[0], S.focusVel[0]] = damp(S.focus[0], S.focusVel[0], S.focusTarget[0], panSmooth, dt)
  ;[S.focus[1], S.focusVel[1]] = damp(S.focus[1], S.focusVel[1], S.focusTarget[1], panSmooth, dt)
  S.focusVel[0] = clamp(S.focusVel[0], -0.45, 0.45)
  S.focusVel[1] = clamp(S.focusVel[1], -0.45, 0.45)

  // Monotonically integrated oscillator phases (strictly bounded angular speed)
  const breatheRate = clamp(0.24 * (0.35 * cfg.idleSpeed + 0.65 * Math.max(0.25, drive)), 0, 0.6)
  S.breathePhase = (S.breathePhase + dt * breatheRate) % 6283.185

  const swayRate = clamp(0.18 * (0.35 * cfg.idleSpeed + 0.65 * Math.max(0.25, drive)), 0, 0.5)
  S.swayPhase = (S.swayPhase + dt * swayRate) % 6283.185

  const driftRate = clamp(cfg.driftSpeed * (0.18 * cfg.idleSpeed + 0.42 * Math.max(0.15, drive)), 0, 1.5)
  S.driftPhase = (S.driftPhase + dt * driftRate) % 6283.185

  S.parPhaseX = (S.parPhaseX + dt * clamp(0.16 * (0.5 + 0.8 * drive), 0, 0.4)) % 6283.185
  S.parPhaseY = (S.parPhaseY + dt * clamp(0.12 * (0.5 + 0.8 * drive), 0, 0.35)) % 6283.185
  S.tiltPhase = (S.tiltPhase + dt * 0.21) % 6283.185

  // Rigid zoom + breathing + subtle beat zoom (critically damped)
  if (board) {
    const A = board.bd.aspect
    const sA = screenAspect()
    const baseScale = computeViewScale(A, sA)
    const breathe = Math.sin(S.breathePhase)
    const scaleMod = 1.0
      - cfg.zoomBreathe * 0.30 * breathe * (0.35 * cfg.idleMotion + 0.65 * drive)
      - cfg.beatZoom * kick
      - 0.014 * bass * Math.min(1, cfg.zoomBreathe * 2.0 + 0.20)
    const zTarget = baseScale * clamp(scaleMod, 0.60, 1.30)
    ;[S.viewScale, S.viewScaleV] = damp(S.viewScale, S.viewScaleV, zTarget, 0.55, dt)
  }

  // Rigid rotation + gentle sway + 3D stack orbit
  const baseRot = cfg.rotation * Math.PI / 180
  const swayRad = cfg.rotSway * Math.PI / 180
  const sway = swayRad * Math.sin(S.swayPhase) * (0.35 * cfg.idleMotion + 0.65 * drive)
  const orbitRate = clamp(cfg.stackOrbit * smoothstep(0.05, 0.4, cfg.stackTilt) * (0.08 * idleScale + 0.24 * drive * (0.4 + 0.6 * energy)), 0, 0.9)
  S.orbitYaw += dt * orbitRate
  S.camYaw = baseRot + sway + S.orbitYaw

  const tiltTarget = cfg.stackTilt * 0.94 + cfg.stackTilt * 0.04 * Math.sin(S.tiltPhase) * motion
  ;[S.camTilt, S.camTiltV] = damp(S.camTilt, S.camTiltV, tiltTarget, 1.1, dt)

  // Critically-damped layer separation & XY parallax offset (strictly rigid translation per layer)
  const sepTarget = cfg.layerSep * (0.76 + 0.20 * drive + 0.10 * bass + 0.06 * kick)
  ;[S.layerSepS, S.layerSepV] = damp(S.layerSepS, S.layerSepV, sepTarget, 1.0, dt)

  const parAmpTarget = 0.011 * cfg.layerOffset * (0.4 + 0.55 * drive + 0.14 * bass) * S.viewScale
  ;[S.parAmpS, S.parAmpV] = damp(S.parAmpS, S.parAmpV, parAmpTarget, 1.2, dt)
  S.par = [Math.cos(S.parPhaseX) * S.parAmpS, Math.sin(S.parPhaseY) * S.parAmpS]

  // Sweep highlight position (smoothly integrated)
  S.sweepClock += dt * clamp(cfg.sweepSpeed * (0.14 * idleScale + 0.48 * drive * (0.45 + 0.35 * mid)), 0, 1.5)

  // Peel cycle (smoothly integrated)
  const slots = activeLayerSlots()
  S.peelClock += dt * clamp(cfg.peelSpeed * (0.18 * idleScale + 0.40 * drive), 0, 1.2)
  const pPos = S.peelClock % slots.length
  const pIdx = Math.floor(pPos)
  const pFrac = pPos - pIdx
  S.peelActive = slots[pIdx]
  const peelWave = smoothstep(0.18, 0.48, pFrac) * (1 - smoothstep(0.68, 0.96, pFrac))
  S.peelAmt = cfg.peelAmount * (0.28 + 0.72 * peelWave)

  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 1.8 : 4.5), 0, 1)

  return {raw, drive, bass, mid, high, kick, energy}
}

function render(a) {
  if (!board) return
  const L = cfg.layers
  const A = board.bd.aspect
  const sA = screenAspect()
  const {raw, drive, bass, mid, high, kick, energy} = a

  const b = focusBounds(A, sA, S.viewScale, S.camYaw, S.camTilt)
  const driftR = cfg.driftAmount * S.viewScale * (0.45 * cfg.idleMotion + 0.55 * Math.max(0.25, drive))
  const fx0 = lerp(A * 0.5, S.focus[0], cfg.panRange) + Math.cos(S.driftPhase) * driftR
  const fy0 = lerp(0.5, S.focus[1], cfg.panRange) + Math.sin(S.driftPhase * 0.77) * driftR * 0.8
  const fx = cfg.zoom >= 1.0 ? clamp(fx0, b.minX, b.maxX) : lerp(A * 0.5, clamp(fx0, b.minX, b.maxX), 0.35)
  const fy = cfg.zoom >= 1.0 ? clamp(fy0, b.minY, b.maxY) : lerp(0.5, clamp(fy0, b.minY, b.maxY), 0.35)
  S.lastFocus = [fx, fy]

  const FL = 2.4
  const tiltComp = lerp(1.0, Math.cos(S.camTilt * 0.52), 0.65)
  const camDist = S.viewScale * FL * tiltComp

  const tri = S.sweepClock % 2
  const ping = tri < 1 ? tri : 2 - tri
  const sweepSpan = Math.hypot(A, 1) * 0.55
  const sweepPos = lerp(-sweepSpan, sweepSpan, ping)
  const swAng = cfg.sweepAngle * Math.PI / 180
  const sweepDir = [Math.cos(swAng), Math.sin(swAng)]

  const mb = clamp(cfg.musicBrightness ?? 0.35, 0, 1.5)
  const pStr = cfg.pulseStrength <= 0.005 ? 0 : cfg.pulseStrength * (0.55 + 0.45 * drive + 0.15 * mb * mid)

  const U = {
    uTime: S.tv,
    uBeat: raw.beatPhase,
    uBeatN: raw.beatCount,
    uBass: bass,
    uMid: mid,
    uHigh: high,
    uKick: kick,
    uEnergy: energy,
    uGlitch: S.glitch,
    uFillLod: Math.max(1, Math.log2(board.bd.W / Math.max(1, board.bd.info.widthMm) * 1.1)),
    uHollow: board.bd.info.hasPours ? 1.0 : 0.0,
    uDecay: clamp(cfg.trails * 0.90, 0, 0.90),
    uTrailShift: cfg.trailShift,
    uHue: cfg.hueShift + S.hue,
    uIntensity: cfg.intensity * (0.92 + mb * (0.18 * drive + 0.08 * bass)),
    uBoardFade: S.boardFade,
    uDrive: drive,
    uIdleMotion: cfg.idleMotion,
    uInners: Math.min(3, board.bd.info.inner || 0),
    uMusicBright: mb,
    uViewScale: S.viewScale,
    uCamYaw: S.camYaw,
    uCamTilt: S.camTilt,
    uCamDist: camDist,
    uLayerSep: S.layerSepS,
    uPeelAmt: S.peelAmt,
    uPeelActive: S.peelActive,
    uPeelDim: cfg.peelDim,
    uPulseStrength: pStr,
    uPulsePhase: S.pulsePhase,
    uPulseEnv: S.pulseEnv,
    uPulseTrigId: S.pulseTrigId,
    uPulseWidth: cfg.pulseWidth,
    uNetFlash: cfg.netFlash,
    uSparkle: cfg.sparkle,
    uSweepStrength: cfg.sweepStrength,
    uSweepPos: sweepPos,
    uSweepWidth: cfg.sweepWidth,
    uSweepDir: sweepDir,
    uFlicker: cfg.flicker * (0.2 + 0.8 * high),
    uFocus: [fx, fy],
    uPar: S.par,
    uShow0: [+L.top, +L.bottom, +L.inner, +L.silk],
    uShow1: [+L.drill, +L.outline, +L.pours, +L.pads],
    uCTopA: pal.topA, uCTopB: pal.topB,
    uCBotA: pal.botA, uCBotB: pal.botB,
    uCInA: pal.inA, uCInB: pal.inB,
    uCPad: pal.pad, uCVia: pal.via, uCSilk: pal.silk, uCEdge: pal.edge,
  }

  scene.render(U, {
    uChroma: cfg.chroma * 0.5 * (1 + 0.16 * mb * kick + 0.14 * mb * high),
    uExposure: cfg.exposure,
    uExposureClamp: cfg.exposureClamp ?? 0.82,
    uSaturation: cfg.saturation,
    uTime: S.t,
    uGlitch: S.glitch,
    uKick: kick,
    uBloom: cfg.bloom * (0.85 + mb * (0.24 * drive + 0.10 * bass)),
    uBloomThr: cfg.bloomThreshold,
    uMusicBright: mb,
    uGrain: cfg.grain * (1 + 0.25 * (1 - drive)),
    uScanlines: cfg.scanlines,
    uVignette: cfg.vignette,
  })
}

// ---------------------------------------------------------------- resolution / loop
const canvas = $('c')
let scene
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

let last = performance.now(), ftAvg = 16, perfT = 0, meterTick = 0
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) last = performance.now()
})
function frame(now) {
  const rawDt = Math.max(0, (now - last) / 1000), dt = Math.min(0.05, rawDt)
  last = now
  if (!renderHeld) {
    const a = update(dt, dt)
    render(a)
    if ((++meterTick % 4) === 0 && panel) panel.updateMeters(a.raw, audio.label)
    ftAvg = lerp(ftAvg, dt * 1000, 0.05)
    perfT += dt
    if (perfT > 2.5) {
      perfT = 0
      if (ftAvg > 19 && quality > 0.5) { quality = Math.max(0.5, quality * 0.85); resize() }
      else if (ftAvg < 14 && quality < 1) { quality = Math.min(1, quality / 0.9); resize() }
    }
  }
  requestAnimationFrame(frame)
}

// ---------------------------------------------------------------- UI wiring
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
    if (panel) { panel.sync(); panel.renderLayerTable() }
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

function openImport() {
  const inp = $('fImport')
  if (inp) inp.click()
}

async function dropFiles(dt) {
  const items = [...(dt.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean)
  if (!items.length) return [...dt.files]
  const out = []
  const walk = async ent => {
    if (ent.isFile) out.push(await new Promise((res, rej) => ent.file(res, rej)))
    else if (ent.isDirectory) {
      const r = ent.createReader()
      let batch
      do {
        batch = await new Promise((res, rej) => r.readEntries(res, rej))
        for (const c of batch) await walk(c)
      } while (batch.length)
    }
  }
  for (const it of items) await walk(it)
  return out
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
    else if (k === 'o') openImport()
    else if (k === 'm') handleSound('mic')
    else if (k === 't') handleSound('tab')
    else if (k === 'i') handleSound('off')
    else if (k === 'n') cycleSample(1)
    else if (k === 'b' && e.shiftKey) cycleSample(-1)
    else if (k === 'b') cycleSample(1)
    else if (k === 'g') S.manualGlitch = 0.65
    else if (k === 'escape') { togglePanel(false); dock && dock.closeMenus() }
    else return
    poke()
  })

  $('fImport').addEventListener('change', async e => {
    const list = [...e.target.files]
    e.target.value = ''
    if (list.length) await importFiles(list)
  })

  let dragN = 0
  addEventListener('dragenter', e => { e.preventDefault(); dragN++; document.body.classList.add('dragging') })
  addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging') } })
  addEventListener('dragover', e => e.preventDefault())
  addEventListener('drop', async e => {
    e.preventDefault()
    dragN = 0
    document.body.classList.remove('dragging')
    const files = await dropFiles(e.dataTransfer)
    if (files.length) await importFiles(files)
  })

  if (Q.get('ui') === '0') document.body.classList.add('hidden')
  if (Q.get('dev') === '1' || Q.get('panel') === '1') togglePanel(true)
}

// ---------------------------------------------------------------- verification & capture API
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
  setIdle(on) { clearTimeout(idleT); document.body.classList.toggle('idle', !!on) },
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
  catalog: () => catalog.map(c => ({id: c.id, type: c.type, name: c.name})),
  board: () => board && {id: board.id, type: board.type, name: board.name, info: board.bd.info},
}

;(async function boot() {
  try {
    scene = new Scene(canvas, {capture: CAPTURE})
  } catch (e) {
    console.warn(e)
    loader('This visualizer needs WebGL2 (recent Chrome, Edge, Firefox or Safari 15+).')
    return
  }
  resize()

  dock = mountDock({
    sound: 'off',
    cad: cfg.cadType,
    theme: cfg.palette,
    onSound: handleSound,
    onCad: typeId => selectCadType(typeId),
    onTheme: id => { applyPalette(id); saveConfig(cfg); panel && panel.sync() },
    onImport: openImport,
    onFullscreen: fullscreen,
  })

  panel = mountPanel({
    cfg,
    onChange: () => saveConfig(cfg),
    onPalette: id => applyPalette(id),
    onCadType: (typeId, sampleId) => selectCadType(typeId, sampleId),
    onSelectSample: id => selectSampleById(id),
    onImportDrawing: openImport,
    onResChange: () => { if (board) activateEntry(board, {fast: true}) },
    onLayerOverride: (file, type) => {
      if (!board || !board.isGerber) return
      const entry = catalog.find(c => c.id === board.id)
      if (!entry) return
      entry.overrides[file] = type
      toast('Layer override applied — re-rendering')
      activateEntry(entry, {fast: true})
    },
    onToast: toast,
    getSamples: () => samplesForType(cfg.cadType),
    getBoard: () => board,
  })

  window.__viz.dock = dock
  window.__viz.panel = panel
  wire()

  const startEntry = findEntry(cfg.sampleId, cfg.cadType)
  await activateEntry(startEntry, {fast: true})
  poke()
  window.__viz.ready = true
  if (!CAPTURE) {
    last = performance.now()
    requestAnimationFrame(frame)
  }
})()
