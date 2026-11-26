// =====================================================================================
//  MAIN — Psy-CAD v3 infinite 3D fly-through + classic 2D CAD visualizer,
//  lazy-loaded worlds, smooth phase-integrated motion, calm beat-locked accents.
// =====================================================================================
import {readDomFiles, identify, prepareBoard, filesFromBase64Zip} from './gerber.js'
import {loadUserFiles, rasterizeDrawing, drawingPanelLayers, loadSampleRecord} from './cad/index.js'
import {AudioEngine} from './audio.js'
import {Scene} from './scene.js'
import {Fly3DContext, mat4Perspective, mat4LookAt} from './fly3d.js'
import {PcbFlyWorld} from './worlds/pcb-world.js'
import {CernFlyWorld} from './worlds/cern-world.js'
import {TablesFlyWorld} from './worlds/tables-world.js'
import {loadConfig, saveConfig, PALETTES, is3DType, serializeConfig, hex3} from './config.js'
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

// ---------------------------------------------------------------- catalog (3D v3 worlds + 2D v2 types)
const catalog = []

function register3DWorlds(fly) {
  const pcbWorld = new PcbFlyWorld(fly)
  const atlasWorld = new CernFlyWorld(fly, 'atlas')
  const cmsWorld = new CernFlyWorld(fly, 'cms')
  const chainWorld = new CernFlyWorld(fly, 'chain')
  const tablesWorld = new TablesFlyWorld(fly)

  catalog.push(
    {id: 'wren-v',     type: 'pcb3d',  name: pcbWorld.meta.name,   credit: pcbWorld.meta.credit,   licence: '', is3D: true, world: pcbWorld,   user: false},
    {id: 'cern-atlas', type: 'cern',   name: atlasWorld.meta.name, credit: atlasWorld.meta.credit, licence: '', is3D: true, world: atlasWorld, user: false},
    {id: 'cern-cms',   type: 'cern',   name: cmsWorld.meta.name,   credit: cmsWorld.meta.credit,   licence: '', is3D: true, world: cmsWorld,   user: false},
    {id: 'cern-chain', type: 'cern',   name: chainWorld.meta.name, credit: chainWorld.meta.credit, licence: '', is3D: true, world: chainWorld, user: false},
    {id: 'tables-sdf', type: 'tables', name: tablesWorld.meta.name, credit: tablesWorld.meta.credit, licence: '', is3D: true, world: tablesWorld, user: false},
  )
}

function register2DSamples() {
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
      is3D: false,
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
      is3D: false,
      isGerber: false,
      user: false,
    })
  }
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
  const byType = catalog.find(c => c.type === fallbackType)
  if (byType) return byType
  if (id) {
    const exactAny = catalog.find(c => c.id === id)
    if (exactAny) return exactAny
  }
  return catalog[0] || null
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
    if (entry.is3D) {
      await entry.world.load(m => loader(`${entry.name.toUpperCase()} · ${m}`))
      scene.clearFeedback()
      // Reset camera cleanly inside the chosen 3D world so first frame is immediately rich
      S.flyZ = entry.type === 'cern' ? -6.5 : 0.4
      board = {...entry, bd: null, layers: null}
    } else {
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
      pickFocus(true)
    }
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
        is3D: false,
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
      is3D: false,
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

// ---------------------------------------------------------------- unified state machine
// All motion phases are integrated incrementally (NEVER S.t * drive!) so music start/stop
// eases smoothly with zero fast-forward jumps.
const S = {
  t: 0, tv: 0, motionT: 0, hue: 0, frames: 0,
  smoothDrive: 0, smoothBass: 0, smoothEnergy: 0,
  // 3D fly-through state
  flyZ: 0.4, flyVel: 0, swayPhase: 0, rollPhase: 0, beatTotal: 0,
  // 2D classic integrated phases
  breathePhase: 0, sway2dPhase: 0, driftPhase: 0, parPhaseX: 0, parPhaseY: 0,
  focus: [0.75, 0.5], focusTarget: [0.75, 0.5],
  viewScale: 0.6, camYaw: 0, camTilt: 0.14,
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
  if (!board || board.is3D || !board.bd) return
  const {gw, gh, data} = board.bd.info.density
  const A = board.bd.aspect
  const sA = screenAspect()
  const baseScale = computeViewScale(A, sA)
  const b = focusBounds(A, sA, baseScale, S.camYaw, cfg.stackTilt * 0.9)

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
  if (snap) S.focus = [...S.focusTarget]
}

function activeLayerSlots() {
  if (!board || board.is3D || !board.bd) return [0]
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

  // Smooth motion-drive envelope so music start/stop eases cleanly with ZERO fast-forward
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

  const sd = S.smoothDrive
  const idleScale = cfg.idleMotion * cfg.idleSpeed
  const motion = Math.max(sd, idleScale * 0.45)

  S.motionT += dt * (0.22 * idleScale + 0.78 * sd)
  S.tv += dt * (0.16 * Math.max(0.15, idleScale) + 0.84 * sd)

  // Continuous beat-clock phase (smoothly advances at detected BPM when live, calm idle pulse otherwise)
  const bpmHz = (raw.bpm > 55 && sd > 0.2) ? (raw.bpm / 60) : (0.55 * cfg.idleSpeed)
  S.beatTotal += dt * bpmHz

  const gTarget = Math.max(raw.glitch * gain, S.manualGlitch > 0 ? 1 : 0) * cfg.glitch * Math.max(drive, S.manualGlitch > 0 ? 1 : 0)
  S.manualGlitch = Math.max(0, S.manualGlitch - dt)
  S.glitch += (gTarget - S.glitch) * clamp(dt * (gTarget > S.glitch ? 9 : 2.6), 0, 1)

  S.hue += dt * cfg.hueDrift * (0.04 * idleScale + 0.14 * sd * (0.35 + mid))

  // ---- 3D Fly-Through kinematics (smooth velocity integration, world-scaled) ----
  const worldSpeedBase = board && board.type === 'cern' ? 2.6 : board && board.type === 'tables' ? 1.45 : 1.05
  const speedMod = lerp(0.58 + 0.32 * cfg.idleSpeed, 1.08 + 0.24 * S.smoothEnergy, sd)
  const targetVel = cfg.flySpeed * worldSpeedBase * speedMod
  S.flyVel += (targetVel - S.flyVel) * (1 - Math.exp(-dt / 0.55))
  S.flyZ += dt * S.flyVel

  const swayRate = (0.26 * Math.max(0.25, cfg.idleSpeed) + 0.28 * sd)
  S.swayPhase += dt * swayRate
  S.rollPhase += dt * (0.19 * Math.max(0.25, cfg.idleSpeed) + 0.22 * sd)

  // ---- 2D Classic kinematics (all phase-integrated — fixes v2 fast-forward bug!) ----
  if (board && !board.is3D && board.bd) {
    if (cfg.panSpeed > 0.01 && cfg.panRange > 0.01) {
      if (raw.beat && drive > 0.35 && cfg.beatJump > 0.02) {
        S.beatsSinceFocus++
        const threshold = Math.max(4, Math.round(lerp(28, 6, cfg.beatJump))) + (hash(S.t) * 6 | 0)
        if (S.beatsSinceFocus >= threshold) {
          S.beatsSinceFocus = 0
          pickFocus(false)
        }
      } else if (drive < 0.15 && cfg.idleMotion > 0.05 && S.frames % 360 === 0) {
        pickFocus(false)
      }
    }

    const panRate = cfg.panSpeed * (0.06 * idleScale + 0.42 * sd * (0.35 + S.smoothEnergy))
    const fk = clamp(dt * panRate, 0, 1)
    S.focus[0] += (S.focusTarget[0] - S.focus[0]) * fk
    S.focus[1] += (S.focusTarget[1] - S.focus[1]) * fk

    const A = board.bd.aspect
    const sA = screenAspect()
    const baseScale = computeViewScale(A, sA)
    S.breathePhase += dt * 0.24 * (0.35 * cfg.idleSpeed + 0.65 * Math.max(0.25, sd))
    const breathe = Math.sin(S.breathePhase)
    const scaleMod = 1.0
      - cfg.zoomBreathe * 0.32 * breathe * (0.35 * cfg.idleMotion + 0.65 * sd)
      - cfg.beatZoom * kick
      - 0.018 * S.smoothBass * Math.min(1, cfg.zoomBreathe * 2.5 + 0.25)
    const zTarget = baseScale * clamp(scaleMod, 0.55, 1.35)
    S.viewScale += (zTarget - S.viewScale) * (1 - Math.exp(-dt / 0.24))

    const baseRot = cfg.rotation * Math.PI / 180
    const swayRad = cfg.rotSway * Math.PI / 180
    S.sway2dPhase += dt * 0.18 * (0.35 * cfg.idleSpeed + 0.65 * Math.max(0.25, sd))
    const sway = swayRad * Math.sin(S.sway2dPhase) * (0.35 * cfg.idleMotion + 0.65 * sd)
    const orbitRate = cfg.stackOrbit * smoothstep(0.05, 0.4, cfg.stackTilt) * (0.08 * idleScale + 0.26 * sd * (0.4 + S.smoothEnergy))
    S.orbitYaw += dt * orbitRate
    S.camYaw = baseRot + sway + S.orbitYaw

    const tiltTarget = cfg.stackTilt * 0.94 + cfg.stackTilt * 0.04 * Math.sin(S.sway2dPhase * 1.1) * motion
    S.camTilt += (tiltTarget - S.camTilt) * (1 - Math.exp(-dt / 0.2))

    S.parPhaseX += dt * 0.16 * (0.5 + sd)
    S.parPhaseY += dt * 0.12 * (0.5 + sd)
    const parAmp = 0.011 * cfg.layerOffset * (0.4 + 0.6 * sd + 0.18 * S.smoothBass) * S.viewScale
    S.par = [Math.cos(S.parPhaseX) * parAmp, Math.sin(S.parPhaseY) * parAmp]

    S.driftPhase += dt * cfg.driftSpeed * (0.18 * cfg.idleSpeed + 0.45 * Math.max(0.15, sd))
    S.sweepClock += dt * cfg.sweepSpeed * (0.14 * idleScale + 0.50 * sd * (0.45 + 0.35 * mid))

    const slots = activeLayerSlots()
    S.peelClock += dt * cfg.peelSpeed * (0.18 * idleScale + 0.42 * sd)
    const pPos = S.peelClock % slots.length
    const pIdx = Math.floor(pPos)
    const pFrac = pPos - pIdx
    S.peelActive = slots[pIdx]
    const peelWave = smoothstep(0.18, 0.48, pFrac) * (1 - smoothstep(0.68, 0.96, pFrac))
    S.peelAmt = cfg.peelAmount * (0.28 + 0.72 * peelWave)
  }

  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 2.2 : 5.0), 0, 1)

  return {raw, drive, bass, mid, high, kick, energy}
}

function render(a) {
  if (!board) return
  const {raw, drive, bass, mid, high, kick, energy} = a
  const post = {
    uChroma: cfg.chroma * 0.45 * (1 + 0.18 * kick + 0.15 * high),
    uExposure: cfg.exposure,
    uSaturation: cfg.saturation,
    uTime: S.t,
    uGlitch: S.glitch,
    uKick: Math.min(1.0, kick),
    uBloom: cfg.bloom * (0.82 + 0.18 * S.smoothDrive + 0.08 * S.smoothBass),
    uBloomThr: cfg.bloomThreshold,
    uGrain: cfg.grain * (1 + 0.2 * (1 - S.smoothDrive)),
    uScanlines: cfg.scanlines,
    uVignette: cfg.vignette,
  }

  if (board.is3D) {
    const sA = screenAspect()
    const isCern = board.type === 'cern'
    const isTables = board.type === 'tables'
    const swayScale = cfg.flySway * (isCern ? 0.85 : isTables ? 0.42 : 0.40)
    const camX = Math.sin(S.swayPhase) * swayScale
    const camY = Math.cos(S.swayPhase * 0.73) * swayScale * 0.65 + (isCern ? 0.28 : 0)
    // Gentle look-ahead steering so camera glides naturally through the corridor
    const lookX = Math.sin(S.swayPhase + 0.45) * swayScale * 0.72
    const lookY = Math.cos((S.swayPhase + 0.45) * 0.73) * swayScale * 0.48 + (isCern ? 0.14 : 0)
    const bank = Math.sin(S.rollPhase) * 0.18 * cfg.flyRoll
    const up = [Math.sin(bank), Math.cos(bank), 0]

    const fovDeg = clamp(cfg.flyFov - kick * cfg.beatZoom * 38, 32, 98)
    const fovRad = fovDeg * Math.PI / 180
    const view = mat4LookAt([camX, camY, -S.flyZ], [lookX, lookY, -S.flyZ - 4.5], up)
    const proj = mat4Perspective(fovRad, sA, 0.05, 120.0)

    const baseFogEnd = isCern ? 13.0 : isTables ? 11.5 : 5.4
    const fogEnd = baseFogEnd / Math.max(0.25, cfg.flyFog)
    const fogStart = fogEnd * 0.12

    const frame = {
      view, proj, w: scene.RW, h: scene.RH,
      lineWidth: cfg.flyLineWidth,
      glow: cfg.flyGlow,
      fogStart, fogEnd,
      nearFade0: 0.12,
      nearFade1: 0.52,
      hue: cfg.hueShift + S.hue,
      beatPhase: raw.beatPhase,
      beatTotal: S.beatTotal,
      beatN: raw.beatCount,
      drive: S.smoothDrive,
      kick: Math.min(1.0, kick),
      beatWave: cfg.flyBeatWave,
      colors: [pal.topA, pal.topB, pal.botA, pal.botB, pal.inA, pal.via],
    }

    const trailU = {
      uDecay: clamp(cfg.trails * 0.88, 0, 0.88),
      uTrailShift: cfg.trailShift,
      uIntensity: cfg.intensity * (0.92 + 0.14 * S.smoothDrive + 0.06 * S.smoothBass),
      uBoardFade: S.boardFade,
      uBgTint: pal.inA,
    }

    scene.render3D((w, h) => {
      frame.w = w; frame.h = h
      board.world.render({cfg, flyZ: S.flyZ, camX, camY, bass: S.smoothBass, mid, high, kick, drive: S.smoothDrive, frame})
    }, trailU, post)
    return
  }

  // ---- Classic v2 2D rendering path ----
  const L = cfg.layers
  const A = board.bd.aspect
  const sA = screenAspect()
  const b = focusBounds(A, sA, S.viewScale, S.camYaw, S.camTilt)
  const driftR = cfg.driftAmount * S.viewScale * (0.45 * cfg.idleMotion + 0.55 * Math.max(0.25, S.smoothDrive))
  const fx0 = lerp(A * 0.5, S.focus[0], cfg.panRange) + Math.cos(S.driftPhase) * driftR
  const fy0 = lerp(0.5, S.focus[1], cfg.panRange) + Math.sin(S.driftPhase * 0.77) * driftR * 0.8
  const fx = cfg.zoom >= 1.0 ? clamp(fx0, b.minX, b.maxX) : lerp(A * 0.5, clamp(fx0, b.minX, b.maxX), 0.35)
  const fy = cfg.zoom >= 1.0 ? clamp(fy0, b.minY, b.maxY) : lerp(0.5, clamp(fy0, b.minY, b.maxY), 0.35)

  const FL = 2.4
  const tiltComp = lerp(1.0, Math.cos(S.camTilt * 0.52), 0.65)
  const camDist = S.viewScale * FL * tiltComp

  const tri = S.sweepClock % 2
  const ping = tri < 1 ? tri : 2 - tri
  const sweepSpan = Math.hypot(A, 1) * 0.55
  const sweepPos = lerp(-sweepSpan, sweepSpan, ping)
  const swAng = cfg.sweepAngle * Math.PI / 180
  const sweepDir = [Math.cos(swAng), Math.sin(swAng)]

  const U = {
    uTime: S.tv,
    uBeat: raw.beatPhase,
    uBeatN: raw.beatCount,
    uBass: bass,
    uMid: mid,
    uHigh: high,
    uKick: Math.min(1.1, kick),
    uEnergy: energy,
    uGlitch: S.glitch,
    uFillLod: Math.max(1, Math.log2(board.bd.W / Math.max(1, board.bd.info.widthMm) * 1.1)),
    uHollow: board.bd.info.hasPours ? 1.0 : 0.0,
    uDecay: clamp(cfg.trails * 0.90, 0, 0.90),
    uTrailShift: cfg.trailShift,
    uHue: cfg.hueShift + S.hue,
    uIntensity: cfg.intensity * (0.86 + 0.18 * S.smoothDrive + 0.06 * S.smoothBass),
    uBoardFade: S.boardFade,
    uDrive: S.smoothDrive,
    uIdleMotion: cfg.idleMotion,
    uInners: Math.min(3, board.bd.info.inner || 0),
    uViewScale: S.viewScale,
    uCamYaw: S.camYaw,
    uCamTilt: S.camTilt,
    uCamDist: camDist,
    uLayerSep: cfg.layerSep * (0.72 + 0.26 * S.smoothDrive + 0.12 * S.smoothBass + 0.08 * kick),
    uPeelAmt: S.peelAmt,
    uPeelActive: S.peelActive,
    uPeelDim: cfg.peelDim,
    uPulseStrength: cfg.pulseStrength * (0.55 + 0.40 * S.smoothDrive + 0.18 * mid),
    uPulseSpeed: cfg.pulseSpeed * (0.45 + 0.55 * S.smoothDrive),
    uPulseWidth: cfg.pulseWidth,
    uNetFlash: cfg.netFlash,
    uSparkle: cfg.sparkle,
    uSweepStrength: cfg.sweepStrength,
    uSweepPos: sweepPos,
    uSweepWidth: cfg.sweepWidth,
    uSweepDir: sweepDir,
    uFlicker: cfg.flicker * (0.2 + 0.6 * high),
    uFocus: [fx, fy],
    uPar: S.par,
    uShow0: [+L.top, +L.bottom, +L.inner, +L.silk],
    uShow1: [+L.drill, +L.outline, +L.pours, +L.pads],
    uCTopA: pal.topA, uCTopB: pal.topB,
    uCBotA: pal.botA, uCBotB: pal.botB,
    uCInA: pal.inA, uCInB: pal.inB,
    uCPad: pal.pad, uCVia: pal.via, uCSilk: pal.silk, uCEdge: pal.edge,
  }

  scene.render(U, post)
}

// ---------------------------------------------------------------- resolution / loop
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
    else if (k === '1') selectCadType('pcb3d')
    else if (k === '2') selectCadType('cern')
    else if (k === '3') selectCadType('tables')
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
    is3D: !!board.is3D,
    info: board.bd ? board.bd.info : (board.world ? board.world.stats : null),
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

  register3DWorlds(fly3d)
  register2DSamples()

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
    onResChange: () => { if (board && !board.is3D) activateEntry(board, {fast: true}) },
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
