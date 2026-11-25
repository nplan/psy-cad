// =====================================================================================
//  MAIN — state machine (modes, boards, camera), UI + settings panel, input wiring.
// =====================================================================================
import {expandFiles, readDomFiles, identify, prepareBoard, filesFromBase64Zip, isAudioFile, LAYER_TYPES} from './gerber.js'
import {loadUserFiles, rasterizeDrawing, drawingPanelLayers, loadSampleRecord} from './cad/index.js'
import {AudioEngine} from './audio.js'
import {Scene} from './scene.js'
import {loadConfig, saveConfig, clearSavedConfig, PALETTES, MODES, LAYER_KEYS, hex3} from './config.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
const $ = id => document.getElementById(id)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k
const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
const errors = []
window.addEventListener('error', e => errors.push(String(e.message)))

const cfg = loadConfig()
const audio = new AudioEngine(cfg)
const MP = [ // feedback decay, chroma, exposure. Zoom/rotation stay at 0 so trails do not smear the CAD.
  {decay: .36, zoom: 0, rot: 0, chroma: .28, exp: 1.32, speed: .28},
  {decay: .30, zoom: 0, rot: 0, chroma: .32, exp: 1.38, speed: .18},
  {decay: .26, zoom: 0, rot: 0, chroma: .22, exp: 1.28, speed: .16},
  {decay: .32, zoom: 0, rot: 0, chroma: .26, exp: 1.36, speed: .14},
  {decay: .28, zoom: 0, rot: 0, chroma: .24, exp: 1.3, speed: .2},
]

// ---------------------------------------------------------------- toast / UI helpers
let toastT = 0
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms) }
function loader(msg) { const l = $('loader'); if (msg) { l.textContent = msg; l.classList.add('show') } else l.classList.remove('show') }

// ---------------------------------------------------------------- boards
const boards = (window.PCBVIZ_BOARDS || []).map(b => ({...b, files: null, overrides: {}, user: false}))
let boardIdx = typeof cfg.board === 'string' ? Math.max(0, boards.findIndex(b => b.id === cfg.board)) : clamp(cfg.board | 0, 0, Math.max(0, boards.length - 1))
let board = null, loading = false

async function activateBoard(i, {fast = false} = {}) {
  if (!boards.length || loading) return
  loading = true
  i = ((i % boards.length) + boards.length) % boards.length
  const b = boards[i]
  try {
    if (!fast && board) { S.boardFadeTarget = 0; await waitFor(() => S.boardFade < .03, 1500) }
    loader(`LOADING ${b.name.toUpperCase()}`)
    if (b.sample && !b.drawing) b.drawing = await loadSampleRecord(b.sample, window.PCBVIZ_BOARDS || [])
    if (b.drawing) {
      const res = Math.min(cfg.textureRes, scene.maxTex, (navigator.deviceMemory && navigator.deviceMemory < 4) ? 2048 : 1e9)
      const bd = await rasterizeDrawing(b.drawing, {res}, (m) => loader(`${b.name.toUpperCase()} · ${m.toUpperCase()}`))
      scene.setBoard(bd)
      bd.canvases = null; bd.fields = null
      board = {...b, bd, layers: drawingPanelLayers(b.drawing)}
      boardIdx = i; S.boardT = 0
      pickFocus(true)
      S.boardFade = fast ? 1 : 0; S.boardFadeTarget = 1
      updateBoardUI()
      renderLayerTable()
      return
    }
    if (!b.files) b.files = filesFromBase64Zip(b.zip)
    const layers = identify(b.files, b.overrides)
    const res = Math.min(cfg.textureRes, scene.maxTex, (navigator.deviceMemory && navigator.deviceMemory < 4) ? 2048 : 1e9)
    const bd = await prepareBoard(layers, {res}, (m) => loader(`${b.name.toUpperCase()} · ${m.toUpperCase()}`))
    scene.setBoard(bd)
    bd.canvases = null; bd.fields = null          // GPU has them now; free the CPU copies
    board = {...b, bd, layers}
    boardIdx = i; S.boardT = 0
    pickFocus(true)
    S.boardFade = fast ? 1 : 0; S.boardFadeTarget = 1
    updateBoardUI()
    renderLayerTable()
  } catch (e) {
    console.warn(e); toast('Could not load board: ' + (e.message || e), 6000)
  } finally { loader(null); loading = false }
}
function waitFor(cond, ms) { return new Promise(res => { const t0 = performance.now(); const f = () => (cond() || performance.now() - t0 > ms) ? res() : setTimeout(f, 30); f() }) }

async function addUserBoard(files, name) {
  if (!files.length) { toast('No Gerber or drill files found in that drop'); return }
  const id = 'user-' + Date.now()
  boards.push({id, name: name || 'Custom board', credit: 'Loaded from your files', licence: '', files, overrides: {}, user: true})
  cfg.boardCycle = false; syncPanel()
  await activateBoard(boards.length - 1)
  const L = board && board.layers ? board.layers.filter(l => l.type !== 'ignore').length : 0
  toast(`Loaded ${files.length} files · ${L} layers recognised · board cycle paused (C to resume)`, 5000)
}
function guessName(list) {
  const z = list.find(f => /\.zip$/i.test(f.name)); if (z) return z.name.replace(/\.zip$/i, '')
  const n = list.map(f => f.name.replace(/[-_.][^-_.]*$/, '')); return (n[0] || 'Custom board').slice(0, 40)
}
async function addDrawing(drawing, meta = {}) {
  boards.push({
    id: meta.id || ('cad-' + Date.now()), name: meta.name || drawing.name || 'Drawing',
    credit: meta.credit || 'Loaded from your files', licence: meta.licence || '',
    files: [], overrides: {}, user: true, drawing,
  })
  cfg.boardCycle = false; syncPanel()
  await activateBoard(boards.length - 1, {fast: true})
  const n = drawing.layers.length
  const p = drawing.layers.reduce((s, l) => s + l.polylines.length, 0)
  toast(`Loaded ${board.name} · ${n} layers · ${p} paths`, 5000)
}
async function importFiles(list) {
  loader('READING FILES')
  try {
    const drawing = await loadUserFiles(list)
    if (drawing) { loader(null); await addDrawing(drawing, {name: drawing.name || guessName(list)}); return }
  } catch (e) {
    console.warn(e); loader(null); toast('Could not read that drawing: ' + (e.message || e), 6000); return
  }
  const files = await readDomFiles(list); loader(null); await addUserBoard(files, guessName(list))
}

// ---------------------------------------------------------------- state
const MODE_N = () => MODES.length
const S = {
  t: 0, tv: 0, travel: 0, hue: 0, modeA: clamp(cfg.mode - 1, 0, MODES.length - 1), modeB: 0, fade: 0, modeT: 0,
  focus: [1, .5], focusTarget: [1, .5], zoomView: .78, viewRot: 0, sep: .4, par: [0, 0], yaw: .4, glitch: 0,
  boardFade: 0, boardFadeTarget: 1, boardT: 0, beatsSinceFocus: 0, peelClock: 0, sweep: 0.5,
  peelActive: 0, peelAmt: 0, reveal: 0,
}
S.modeB = S.modeA

function setMode(m, user) {
  const n = MODE_N()
  m = ((m % n) + n) % n
  if (user && cfg.autoCycle) { cfg.autoCycle = false; syncPanel(); toast('Auto-cycle off (A to resume)', 1800) }
  if (m === S.modeB && S.fade > 0) return
  if (m === S.modeA && S.fade === 0) return
  if (S.fade > 0) S.modeA = S.modeB
  S.modeB = m; S.fade = 1e-4; S.modeT = 0
  updateModeUI()
}
function nextAutoMode() {
  const list = cfg.modes.map(n => n - 1), i = list.indexOf(S.modeA)
  setMode(list[(i + 1) % list.length] ?? 0, false)
}

function pickFocus(snap) {
  if (!board) return
  const {gw, gh, data} = board.bd.info.density, A = board.bd.aspect
  // weighted random cell, biased to dense routing
  let tot = 0; for (const v of data) tot += v * v
  let r = Math.random() * tot, k = 0
  for (; k < data.length - 1; k++) { r -= data[k] * data[k]; if (r <= 0) break }
  const gx = k % gw, gy = (k / gw) | 0
  S.focusTarget = [(gx + .5) / gw * A, 1 - (gy + .5) / gh]
  if (snap) S.focus = [...S.focusTarget]
}

function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
function peelLayers() {
  if (!board) return [0]
  const types = new Set(board.layers.filter(l => l.type !== 'ignore').map(l => l.type))
  const inner = Math.min(3, board.bd.info.inner || 0)
  const list = []
  if (types.has('top-copper') || types.has('top-silk')) list.push(0)
  if (inner >= 1) list.push(1)
  if (inner >= 2) list.push(2)
  if (inner >= 3) list.push(3)
  if (types.has('bottom-copper') || types.has('bottom-silk')) list.push(4)
  return list.length ? list : [0]
}
function advancePeel(dt, drive) {
  const layers = peelLayers()
  const rate = (0.045 + 0.16 * drive) * ((cfg.ambientBpm || 84) / 84)
  S.peelClock += dt * rate
  const pos = S.peelClock % layers.length
  const li = Math.floor(pos)
  const fr = pos - li
  S.peelActive = layers[li]
  const motion = smoothstep(0.58, 0.78, fr) * (1 - smoothstep(0.9, 1, fr))
  S.peelAmt = motion * (0.12 + 0.88 * drive)
  S.reveal = (0.18 + 0.82 * drive) * (fr < 0.1 ? fr / 0.1 : 1)
}

function update(dt, audioDt = dt) {
  S.t += dt; S.modeT += dt; S.boardT += dt; S.frames = (S.frames || 0) + 1
  const a = audio.update(audioDt)
  const drive = a.drive
  const g = cfg.glitch
  const target = Math.max(a.glitch, S.manualGlitch > 0 ? 1 : 0) * g * drive
  S.manualGlitch = Math.max(0, (S.manualGlitch || 0) - dt)
  S.glitch += (target - S.glitch) * clamp(dt * (target > S.glitch ? 8 : 2), 0, 1)
  S.tv += dt * (0.07 + 0.93 * drive)
  const f = S.fade, mA = MP[S.modeA], mB = MP[S.modeB]
  S.travel += dt * lerp(mA.speed, mB.speed, f) * (0.05 + 0.55 * drive * (0.35 + a.bass))
  S.hue += dt * (0.012 + 0.05 * drive * (0.3 + a.mid))
  const touring = S.modeA === 0 || S.modeA === 4
  if (a.beat && drive > 0.5 && touring) {
    S.beatsSinceFocus++
    if (S.beatsSinceFocus > 16 + (hash(S.t) * 10 | 0)) { S.beatsSinceFocus = 0; pickFocus(false) }
  }
  const fk = clamp(dt * (0.035 + 0.28 * drive * (0.3 + a.energy)), 0, 1)
  S.focus[0] += (S.focusTarget[0] - S.focus[0]) * fk
  S.focus[1] += (S.focusTarget[1] - S.focus[1]) * fk
  const breathe = .5 + .5 * Math.sin(S.t * Math.PI * 2 / 64)
  const quietZ = 1.12
  const musicZ = lerp(0.62, 1.02, breathe * breathe)
  const zTarget = lerp(quietZ, musicZ, drive) * (1 - 0.02 * a.bass)
  S.zoomView += (zTarget - S.zoomView) * (1 - Math.exp(-dt / 0.9))
  S.viewRot = 0.018 * Math.sin(S.t * 0.022) + drive * 0.05 * Math.sin(S.t * 0.045)
  S.sep = cfg.separation * (0.22 + 0.78 * drive * (0.4 + 0.35 * a.energy + 0.2 * a.kick))
  const parAmp = 0.006 * cfg.separation * (0.2 + 0.8 * drive)
  S.par = [Math.cos(S.t * 0.06) * parAmp, Math.sin(S.t * 0.045) * parAmp]
  const drift = (cfg.ambientBpm || 84) / 84
  S.yaw += dt * (0.012 * drift + 0.055 * drive * (0.35 + a.energy))
  S.sweep += dt * (0.01 * drift + 0.045 * drive)
  advancePeel(dt, drive)
  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 1.2 : 4), 0, 1)
  if (S.fade > 0) { S.fade += dt / cfg.transition; if (S.fade >= 1) { S.modeA = S.modeB; S.fade = 0 } }
  if (cfg.autoCycle && S.fade === 0 && S.modeT > cfg.modeDuration) nextAutoMode()
  if (cfg.boardCycle && boards.length > 1 && !loading && S.boardT > cfg.boardDuration && !CAPTURE) activateBoard(boardIdx + 1)
  return a
}

let pal = null
function palette() {
  const p = PALETTES[cfg.palette] || PALETTES.neon
  pal = {}; for (const k in p) pal[k] = hex3(p[k])
}
palette()

function render(a) {
  if (!board) return
  const f = S.fade, mA = MP[S.modeA], mB = MP[S.modeB], mix = k => lerp(mA[k], mB[k], f)
  const L = cfg.layers, A = board.bd.aspect
  const drive = a.drive
  const traceW = (S.modeA === 3 ? 1 - f : 0) + (S.modeB === 3 ? f : 0)
  const tri = S.sweep % 2
  const ping = tri < 1 ? tri : 2 - tri
  const Aspan = board.bd.aspect
  const calm = 1 - drive
  const fx = clamp(S.focus[0], Aspan * 0.2, Aspan * 0.8)
  const fy = clamp(S.focus[1], 0.22, 0.78)
  const driftAmp = 0.004 + 0.01 * drive
  const pit = lerp(0.36, 0.66, drive) + 0.03 * Math.sin(S.t * 0.035) * drive
  const dist = lerp(1.38, 1.18, drive) * Math.max(1, A * 0.9)
  const U = {
    uTime: S.tv, uBeat: a.beatPhase, uBeatN: a.beatCount, uBass: a.bass, uMid: a.mid, uHigh: a.high, uKick: a.kick, uEnergy: a.energy,
    uGlitch: S.glitch, uTravel: S.travel, uFade: f, uModeA: S.modeA, uModeB: S.modeB,
    uDecay: Math.min(.92, mix('decay') * cfg.trails), uZoom: 0, uRot: 0,
    uHue: S.hue, uZoomView: S.zoomView, uViewRot: S.viewRot, uSep: S.sep,
    uIntensity: cfg.intensity * (0.84 + 0.16 * drive), uBoardFade: S.boardFade,
    uNetProb: (traceW > 0.5 ? 0.1 : 0.025) * drive + 0.1 * a.kick,
    uPulse: cfg.pulseSpeed * (0.3 + 0.7 * drive),
    uFlicker: cfg.flicker * drive * (0.15 + 0.85 * a.high),
    uDrive: drive, uTrace: traceW, uPeel: S.peelAmt, uActive: S.peelActive, uReveal: S.reveal, uSweep: ping,
    uInners: Math.min(3, board.bd.info.inner || 0),
    uFocus: [lerp(fx, Aspan * 0.5, calm * 0.92) + Math.cos(S.t * 0.04) * driftAmp, lerp(fy, 0.5, calm * 0.92) + Math.sin(S.t * 0.033) * driftAmp * 0.7],
    uPar: S.par, uFillLod: Math.max(1, Math.log2(board.bd.W / board.bd.info.widthMm * 1.1)),
    uShow0: [+L.top, +L.bottom, +L.inner, +L.silk], uShow1: [+L.drill, +L.outline, +L.pours, +L.pads],
    uCTopA: pal.topA, uCTopB: pal.topB, uCBotA: pal.botA, uCBotB: pal.botB, uCInA: pal.inA, uCInB: pal.inB,
    uCPad: pal.pad, uCVia: pal.via, uCSilk: pal.silk, uCEdge: pal.edge,
    uCam: [S.yaw, pit, dist],
  }
  scene.render(U, {
    uChroma: mix('chroma') * (1 + 0.2 * a.kick),
    uExposure: mix('exp'),
    uTime: S.t, uGlitch: S.glitch, uKick: a.kick,
    uBloom: cfg.bloom * (0.75 + 0.25 * drive),
    uGrain: cfg.grain * (1 + 0.3 * (1 - drive)),
  })
}

// ---------------------------------------------------------------- resolution / loop
const canvas = $('c')
let scene, quality = 1
function resize() {
  const dpr = CAPTURE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
  let w = Math.max(2, Math.round(innerWidth * dpr * quality)), h = Math.max(2, Math.round(innerHeight * dpr * quality))
  const cap = 2.2e6, ar = w * h; if (ar > cap) { const k = Math.sqrt(cap / ar); w = Math.round(w * k); h = Math.round(h * k) }
  scene.resize(w, h)
}
let last = performance.now(), ftAvg = 16, perfT = 0
function frame(now) {
  const raw = Math.max(0, (now - last) / 1000), dt = Math.min(.05, raw); last = now
  const a = update(dt, Math.min(.5, raw)); render(a); hud(a)
  ftAvg = lerp(ftAvg, dt * 1000, .05); perfT += dt
  if (perfT > 2.5) { perfT = 0
    if (ftAvg > 19 && quality > .5) { quality = Math.max(.5, quality * .85); resize() }
    else if (ftAvg < 14 && quality < 1) { quality = Math.min(1, quality / .9); resize() } }
  requestAnimationFrame(frame)
}
let hudT = 0
function hud(a) {
  if ((hudT += 1) % 12) return
  const el = $('src'); if (!el) return
  el.textContent = audio.label + (a.bpm ? ` · ${Math.round(a.bpm)} BPM` : '')
}

// ---------------------------------------------------------------- UI
function updateModeUI() {
  document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', +b.dataset.m === S.modeB))
  const name = $('modeName'); if (name) name.textContent = MODES[S.modeB].toUpperCase()
}
function updateBoardUI() {
  if (!board) return
  const i = board.bd.info
  $('boardName').textContent = board.name.toUpperCase()
  $('boardInfo').textContent = `${i.copper} COPPER · ${Math.round(i.widthMm)}×${Math.round(i.heightMm)} MM · ${i.nets} NETS`
  $('credit').textContent = board.credit + (board.licence ? ' · ' + board.licence : '')
  $('selBoard').innerHTML = boards.map((b, k) => `<option value="${k}" ${k === boardIdx ? 'selected' : ''}>${b.name}</option>`).join('')
}
function setSrcUI(kind) { for (const [id, k] of [['bAudio', 'file'], ['bMic', 'mic'], ['bTab', 'tab']]) { const el = $(id); if (el) el.classList.toggle('on', k === kind) } }
audio.onChange = (kind) => setSrcUI(kind)

async function startStream(kind) { try { await audio.useStream(kind); toast(kind === 'mic' ? 'Listening to the microphone' : 'Capturing tab audio') } catch (e) { toast(e.message || String(e), 5000) } }
function openAudio() { $('fAudio').click() }
function openGerbers() { $('fGerber').click() }

// settings panel
function syncPanel() {
  const P = $('panel'); if (!P) return
  $('selPalette').value = cfg.palette
  for (const k of ['intensity', 'trails', 'bloom', 'glitch', 'pulseSpeed', 'separation', 'flicker', 'modeDuration', 'boardDuration']) { const el = $('r_' + k); if (el) { el.value = cfg[k]; $('v_' + k).textContent = (+cfg[k]).toFixed(k.endsWith('Duration') ? 0 : 2) } }
  for (const k of LAYER_KEYS) $('l_' + k).checked = !!cfg.layers[k]
  $('cAuto').checked = cfg.autoCycle; $('cBoards').checked = cfg.boardCycle
  $('selRes').value = String(cfg.textureRes)
  for (let m = 1; m <= MODES.length; m++) $('m_' + m).checked = cfg.modes.includes(m)
  updateModeUI()
}
function buildPanel() {
  $('selPalette').innerHTML = Object.keys(PALETTES).map(p => `<option>${p}</option>`).join('')
  const ranges = {intensity: [0.2, 2, .05], trails: [0, 1.15, .05], bloom: [0, 2, .05], glitch: [0, 2, .05], pulseSpeed: [0.2, 3, .05], separation: [0, 3, .05], flicker: [0, 2, .05], modeDuration: [8, 180, 1], boardDuration: [20, 900, 5]}
  $('ranges').innerHTML = Object.entries(ranges).map(([k, [a, b, s]]) =>
    `<label><span>${k.replace(/([A-Z])/g, ' $1')}</span><input type="range" id="r_${k}" min="${a}" max="${b}" step="${s}"><em id="v_${k}"></em></label>`).join('')
  $('layerChecks').innerHTML = LAYER_KEYS.map(k => `<label class="chk"><input type="checkbox" id="l_${k}">${k}</label>`).join('')
  $('modeChecks').innerHTML = MODES.map((m, i) => `<label class="chk"><input type="checkbox" id="m_${i + 1}">${i + 1} ${m}</label>`).join('')
  const modes = $('modes')
  if (modes) modes.innerHTML = MODES.map((name, i) => `<button data-m="${i}">${i + 1} ${name}</button>`).join('')
  const save = () => { saveConfig(cfg); syncPanel() }
  $('selPalette').onchange = e => { cfg.palette = e.target.value; palette(); save() }
  for (const k in ranges) $('r_' + k).oninput = e => { cfg[k] = +e.target.value; save() }
  for (const k of LAYER_KEYS) $('l_' + k).onchange = e => { cfg.layers[k] = e.target.checked; save() }
  for (let m = 1; m <= MODES.length; m++) $('m_' + m).onchange = () => { cfg.modes = []; for (let n = 1; n <= MODES.length; n++) if ($('m_' + n).checked) cfg.modes.push(n); if (!cfg.modes.length) cfg.modes = [S.modeB + 1]; save() }
  $('cAuto').onchange = e => { cfg.autoCycle = e.target.checked; S.modeT = 0; save() }
  $('cBoards').onchange = e => { cfg.boardCycle = e.target.checked; S.boardT = 0; save() }
  $('selRes').onchange = e => { cfg.textureRes = +e.target.value; save(); activateBoard(boardIdx) }
  $('selBoard').onchange = e => activateBoard(+e.target.value)
  $('bReset').onclick = () => { clearSavedConfig(); location.search = '' }
  $('bCopy').onclick = async () => { const s = JSON.stringify(cfg, null, 2); try { await navigator.clipboard.writeText(s); toast('Config JSON copied — paste it into the #pcbviz-config block in index.html to make it the default') } catch (e) { $('cfgOut').value = s; $('cfgOut').style.display = 'block' } }
  $('bClosePanel').onclick = () => togglePanel(false)
  syncPanel()
}
function renderLayerTable() {
  if (!board) return
  const rows = board.layers.map(l => `<tr><td title="${l.name}">${l.name}</td><td><select data-f="${encodeURIComponent(l.name)}">${LAYER_TYPES.map(t => `<option ${t === l.type ? 'selected' : ''}>${t}</option>`).join('')}</select>${l.manual ? ' ✎' : ''}</td></tr>`).join('')
  $('layerTable').innerHTML = rows
  $('layerTable').querySelectorAll('select').forEach(s => s.onchange = e => {
    const b = boards[boardIdx]; b.overrides[decodeURIComponent(e.target.dataset.f)] = e.target.value
    toast('Layer override applied — re-rendering'); activateBoard(boardIdx, {fast: true})
  })
}
function togglePanel(v) { document.body.classList.toggle('panel', v ?? !document.body.classList.contains('panel')) }

let idleT = 0
function poke() { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if (!document.body.classList.contains('panel')) document.body.classList.add('idle') }, 2600) }
function fullscreen() { const d = document, e = d.documentElement
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d)
  else (e.requestFullscreen || e.webkitRequestFullscreen).call(e) }

function wire() {
  addEventListener('mousemove', poke); addEventListener('pointerdown', poke); poke()
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return
    const k = e.key.toLowerCase()
    if (k === 'f') fullscreen()
    else if (k === 'h') document.body.classList.toggle('hidden')
    else if (k >= '1' && k <= String(MODES.length) && k.length === 1) setMode(+k - 1, true)
    else if (k === 'a') { cfg.autoCycle = !cfg.autoCycle; S.modeT = 0; syncPanel(); toast(cfg.autoCycle ? 'Auto-cycle modes on' : 'Auto-cycle modes off', 1500) }
    else if (k === 'c') { cfg.boardCycle = !cfg.boardCycle; S.boardT = 0; syncPanel(); toast(cfg.boardCycle ? 'Board cycle on' : 'Board cycle off', 1500) }
    else if (k === 'n' || (k === 'b' && !e.shiftKey)) activateBoard(boardIdx + 1)
    else if (k === 'v' || (k === 'b' && e.shiftKey)) activateBoard(boardIdx - 1)
    else if (k === 'p') togglePanel()
    else if (k === 'o') openGerbers()
    else if (k === 'u') openAudio()
    else if (k === 'm') startStream('mic')
    else if (k === 't') startStream('tab')
    else if (k === 'i') { audio.useAmbient(); toast('Audio off', 1200) }
    else if (k === 'g') S.manualGlitch = .6
    else if (k === ' ') { e.preventDefault(); audio.togglePlay() }
    else if (k === 'escape') togglePanel(false)
    else return
    poke()
  })
  $('bGerber').onclick = openGerbers; $('bAudio').onclick = openAudio
  $('bMic').onclick = () => startStream('mic'); $('bTab').onclick = () => startStream('tab')
  $('bFs').onclick = fullscreen
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => setMode(+b.dataset.m, true))
  $('fAudio').onchange = e => { const f = e.target.files[0]; if (f) { audio.useFile(f); toast('Playing ' + f.name) } e.target.value = '' }
  $('fGerber').onchange = async e => { const list = [...e.target.files]; e.target.value = ''; if (!list.length) return; await importFiles(list) }
  let dragN = 0
  addEventListener('dragenter', e => { e.preventDefault(); dragN++; document.body.classList.add('dragging') })
  addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging') } })
  addEventListener('dragover', e => e.preventDefault())
  addEventListener('drop', async e => {
    e.preventDefault(); dragN = 0; document.body.classList.remove('dragging')
    const files = await dropFiles(e.dataTransfer)
    if (!files.length) return
    const aud = files.find(isAudioFile)
    if (aud && files.length === 1) { audio.useFile(aud); toast('Playing ' + aud.name); return }
    await importFiles(files.filter(f => !isAudioFile(f)))
  })
  addEventListener('resize', resize)
  if (Q.get('ui') === '0') document.body.classList.add('hidden')
  if (!cfg.showHints && $('keys')) $('keys').style.display = 'none'
  if (Q.get('dev') === '1' || Q.get('panel') === '1') togglePanel(true)
}
async function dropFiles(dt) {
  const items = [...(dt.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean)
  if (!items.length) return [...dt.files]
  const out = []
  const walk = async (ent) => {
    if (ent.isFile) out.push(await new Promise((res, rej) => ent.file(res, rej)))
    else if (ent.isDirectory) { const r = ent.createReader(); let batch
      do { batch = await new Promise((res, rej) => r.readEntries(res, rej)); for (const c of batch) await walk(c) } while (batch.length) }
  }
  for (const it of items) await walk(it)
  return out
}

// ---------------------------------------------------------------- boot
window.__viz = {
  ready: false, errors, state: S, cfg,
  step(dt = 1 / 30) { const a = update(dt); render(a) },
  setMode(m, now) { setMode(m, true); if (now) { S.modeA = S.modeB; S.fade = 0 } },
  async setBoard(i) { await activateBoard(i, {fast: true}) },
  audio: () => ({
    ...audio.out, label: audio.label, kind: audio.kind,
    mediaTime: audio.el ? audio.el.currentTime : null,
    ctxTime: audio.ctx ? audio.ctx.currentTime : null,
    outputLatency: audio.ctx ? (audio.ctx.outputLatency || 0) : null,
    baseLatency: audio.ctx ? (audio.ctx.baseLatency || 0) : null,
    visualDelay: audio.visualDelay(),
  }),
  engine: audio,
  boards: () => boards.map(b => b.name), board: () => board && {name: board.name, id: board.id, info: board.bd.info},
}

;(async function boot() {
  try { scene = new Scene(canvas, {capture: CAPTURE}) }
  catch (e) { console.warn(e); $('loader').textContent = 'This visualizer needs WebGL2 (recent Chrome, Edge, Firefox or Safari 15+).'; $('loader').classList.add('show'); return }
  resize(); buildPanel(); wire(); updateModeUI(); setSrcUI('ambient')
  const cadtest = Q.get('cadtest')
  if (cadtest) {
    const specs = window.PCBVIZ_SAMPLES || []
    const exact = specs.filter(s => s.id === cadtest)
    const want = cadtest === '1' ? specs : (exact.length ? exact : specs.filter(s => s.type === cadtest))
    const use = want.length ? want : specs
    boards.length = 0
    for (const s of use) boards.push({id: s.id, name: s.name, credit: s.credit || '', licence: s.licence || '', sample: s, files: [], overrides: {}, user: true, drawing: null})
    boardIdx = 0
    cfg.boardCycle = false; cfg.autoCycle = false
    await activateBoard(0, {fast: true})
    if (use.length > 1) toast(`CAD test · ${use.length} drawings · N / Shift+B to cycle`, 4200)
  } else await activateBoard(boardIdx, {fast: true})
  window.__viz.ready = true
  if (!CAPTURE) { last = performance.now(); requestAnimationFrame(frame) }
})()
