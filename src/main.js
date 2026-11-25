// =====================================================================================
//  MAIN — one calm crop of the board. Five concepts, chosen with ?concept= or the
//  dev panel, never from the bar. Motion is a rigid pan; the drawing is not warped.
//  The audio clock (onset, tempo, file latency) is unchanged.
// =====================================================================================
import {expandFiles, readDomFiles, identify, prepareBoard, filesFromBase64Zip, isAudioFile, LAYER_TYPES} from './gerber.js'
import {AudioEngine} from './audio.js'
import {Scene} from './scene.js'
import {loadConfig, saveConfig, clearSavedConfig, CONCEPTS, LAYER_KEYS} from './config.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
const $ = id => document.getElementById(id)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k
const errors = []
window.addEventListener('error', e => errors.push(String(e.message)))

const cfg = loadConfig()
const audio = new AudioEngine(cfg)
const HINTS = [
  'Slow pan locked to the tempo. The copper warms with the bass.',
  'The crop stays put. A soft glow walks one net, then hands off.',
  'The crop stays put. Top, inner and bottom inks breathe over eight beats.',
  'A wide lamp circles the detail once every eight bars.',
  'A vertical scroll locked to the tempo, under a soft standing band.',
]

let toastT = 0
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms) }
function loader(msg) { const l = $('loader'); if (msg) { l.textContent = msg; l.classList.add('show') } else l.classList.remove('show') }

const boards = (window.PCBVIZ_BOARDS || []).map(b => ({...b, files: null, overrides: {}, user: false}))
let boardIdx = typeof cfg.board === 'string' ? Math.max(0, boards.findIndex(b => b.id === cfg.board)) : clamp(cfg.board | 0, 0, Math.max(0, boards.length - 1))
let board = null, loading = false

function studyBoard(bd) {
  const {fw, fh, N} = bd.fields
  const c0 = bd.canvases[0]
  const W = c0.width, H = c0.height
  const img = c0.getContext('2d').getImageData(0, 0, W, H).data
  const gw = 32, gh = 24
  const dens = new Float32Array(gw * gh)
  const counts = new Map()
  const aspect = bd.aspect
  const sample = (px, py) => {
    const cx = Math.min(W - 1, ((px + .5) / fw) * W | 0)
    const cy = Math.min(H - 1, ((py + .5) / fh) * H | 0)
    const o = (cy * W + cx) * 4
    if (img[o] < 48) return 0
    const id = N[(py * fw + px) * 4]
    return id > 4 ? id : 0
  }
  const step = Math.max(1, (fw * fh > 2.2e6) ? 2 : 1)
  for (let py = 0; py < fh; py += step) for (let px = 0; px < fw; px += step) {
    const id = sample(px, py)
    if (!id) continue
    counts.set(id, (counts.get(id) || 0) + 1)
    const bx = (px + .5) / fw
    const by = (py + .5) / fh
    const cx = Math.min(gw - 1, bx * gw | 0)
    const cy = Math.min(gh - 1, by * gh | 0)
    dens[cy * gw + cx]++
  }
  const cells = []
  for (let i = 0; i < dens.length; i++) if (dens[i] > 0) cells.push({i, v: dens[i]})
  cells.sort((a, b) => b.v - a.v)
  const peaks = []
  for (const c of cells) {
    const x = c.i % gw, y = (c.i / gw) | 0
    if (peaks.every(p => Math.hypot(p.cx - x, p.cy - y) >= 6)) {
      peaks.push({cx: x, cy: y, at: [(x + .5) / gw * aspect, 1 - (y + .5) / gh]})
      if (peaks.length >= 4) break
    }
  }
  if (!peaks.length) peaks.push({cx: gw >> 1, cy: gh >> 1, at: [aspect * .5, .5]})
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
  const want = new Set(ranked.map(([id]) => id))
  const best = new Map()
  if (want.size) {
    for (let py = 0; py < fh; py += step) for (let px = 0; px < fw; px += step) {
      const id = sample(px, py)
      if (!want.has(id)) continue
      const cx = Math.min(gw - 1, ((px + .5) / fw) * gw | 0)
      const cy = Math.min(gh - 1, ((py + .5) / fh) * gh | 0)
      const score = dens[cy * gw + cx]
      const prev = best.get(id)
      if (!prev || score > prev.score) best.set(id, {score, at: [((px + .5) / fw) * aspect, 1 - (py + .5) / fh]})
    }
  }
  let sodiumY = .5, bestRow = -1, sodiumX = aspect * .5, bestCol = -1
  for (let y = 0; y < gh; y++) {
    let s = 0
    for (let x = 0; x < gw; x++) s += dens[y * gw + x]
    if (s > bestRow) { bestRow = s; sodiumY = 1 - (y + .5) / gh }
  }
  for (let x = 0; x < gw; x++) {
    let s = 0
    for (let y = 0; y < gh; y++) s += dens[y * gw + x]
    if (s > bestCol) { bestCol = s; sodiumX = (x + .5) / gw * aspect }
  }
  const ember = ranked[0] && best.get(ranked[0][0]) ? best.get(ranked[0][0]).at : peaks[0].at
  return {
    peaks: peaks.map(p => p.at),
    ember,
    nets: ranked.map(([id]) => id / 255),
    sodiumY, sodiumX,
  }
}

async function activateBoard(i, {fast = false} = {}) {
  if (!boards.length || loading) return
  loading = true
  i = ((i % boards.length) + boards.length) % boards.length
  const b = boards[i]
  try {
    if (!fast && board) { S.boardFadeTarget = 0; await waitFor(() => S.boardFade < .03, 1500) }
    loader(`LOADING ${b.name.toUpperCase()}`)
    if (!b.files) b.files = filesFromBase64Zip(b.zip)
    const layers = identify(b.files, b.overrides)
    const res = Math.min(cfg.textureRes, scene.maxTex, (navigator.deviceMemory && navigator.deviceMemory < 4) ? 2048 : 1e9)
    const bd = await prepareBoard(layers, {res}, (m) => loader(`${b.name.toUpperCase()} · ${m.toUpperCase()}`))
    let study = {peaks: [[bd.aspect * .5, .5]], ember: [bd.aspect * .5, .5], nets: [], sodiumY: .5, sodiumX: bd.aspect * .5}
    try { study = studyBoard(bd) } catch (err) { console.warn('study', err) }
    scene.setBoard(bd)
    bd.canvases = null
    bd.fields = null
    board = {...b, bd, layers, study}
    boardIdx = i
    S.boardT = 0
    S.boardFade = fast ? 1 : 0
    S.boardFadeTarget = 1
    updateBoardUI()
    renderLayerTable()
  } catch (e) {
    console.warn(e); toast('Could not load board: ' + (e.message || e), 6000)
  } finally { loader(null); loading = false }
}
function waitFor(cond, ms) { return new Promise(res => { const t0 = performance.now(); const f = () => (cond() || performance.now() - t0 > ms) ? res() : setTimeout(f, 30); f() }) }

async function addUserBoard(files, name) {
  if (!files.length) { toast('No Gerber or drill files found in that drop'); return }
  boards.push({id: 'user-' + Date.now(), name: name || 'Custom board', credit: 'Loaded from your files', licence: '', files, overrides: {}, user: true})
  cfg.boardCycle = false; syncPanel()
  await activateBoard(boards.length - 1)
  const L = board && board.layers ? board.layers.filter(l => l.type !== 'ignore').length : 0
  toast(`Loaded ${files.length} files · ${L} layers recognised`, 5000)
}
function guessName(list) {
  const z = list.find(f => /\.zip$/i.test(f.name)); if (z) return z.name.replace(/\.zip$/i, '')
  const n = list.map(f => f.name.replace(/[-_.][^-_.]*$/, '')); return (n[0] || 'Custom board').slice(0, 40)
}

const S = {
  t: 0, beats: 0, bass: 0, mid: 0, high: 0, energy: 0,
  boardFade: 0, boardFadeTarget: 1, boardT: 0, pose: null, frames: 0, fps: 0,
}

function conceptIndex() { return clamp((cfg.concept | 0) - 1, 0, CONCEPTS.length - 1) }
function screenAspect() {
  const w = scene && scene.RW ? scene.RW : innerWidth
  const h = scene && scene.RH ? scene.RH : innerHeight
  return w / Math.max(1, h)
}
function zoomFor() {
  const requested = cfg.zoom > 0 ? cfg.zoom : CONCEPTS[conceptIndex()].zoom
  const A = board ? board.bd.aspect : 1.6
  const fit = Math.min(0.96, A / screenAspect())
  return clamp(requested, 0.1, fit * 0.62)
}
function safeBox(zoom) {
  const A = board.bd.aspect
  const pad = 0.015 + zoom * 0.08 * (cfg.separation || 0)
  const hx = zoom * screenAspect() * 0.5 + pad
  const hy = zoom * 0.5 + pad
  return {
    x0: hx, x1: Math.max(hx, A - hx),
    y0: hy, y1: Math.max(hy, 1 - hy),
  }
}
function clampBox(x, y, box) {
  return [clamp(x, box.x0, box.x1), clamp(y, box.y0, box.y1)]
}
function focusFor(zoom, beats) {
  const study = board.study
  const box = safeBox(zoom)
  const peak = (k) => study.peaks[Math.min(k, study.peaks.length - 1)]
  const motion = cfg.pulseSpeed || 1
  const c = conceptIndex()
  if (c === 0) {
    const travel = 0.012 * motion
    const start = clamp(peak(0)[0] - 0.1, box.x0, Math.max(box.x0, box.x1 - travel * 70))
    const x = start + beats * travel
    const y = peak(0)[1] + Math.sin(beats * 0.07) * 0.022
    return clampBox(x, y, box)
  }
  if (c === 1) return clampBox(study.ember[0], study.ember[1], box)
  if (c === 2) return clampBox(peak(1)[0], peak(1)[1], box)
  if (c === 3) return clampBox(peak(2)[0], peak(2)[1], box)
  const travel = 0.011 * motion
  const y0 = clamp(box.y0, box.y0, box.y1)
  const y = y0 + beats * travel
  return clampBox(study.sodiumX, y, box)
}
function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

function update(dt) {
  S.t += dt
  S.frames = (S.frames || 0) + 1
  const a = audio.update(dt)
  if (S.pose) {
    const b = S.pose.beats
    a.bass = S.pose.bass; a.mid = S.pose.mid; a.high = S.pose.high
    a.energy = S.pose.energy; a.drive = S.pose.drive
    a.beatCount = Math.floor(b); a.beatPhase = b - Math.floor(b)
    a.bpm = 110; a.conf = 1
    S.bass = a.bass; S.mid = a.mid; S.high = a.high; S.energy = a.energy
    S.beats = b
  } else {
    const k = 1 - Math.exp(-dt / 0.28)
    S.bass += (a.bass - S.bass) * k
    S.mid += (a.mid - S.mid) * k
    S.high += (a.high - S.high) * k
    S.energy += (a.energy - S.energy) * k
    const locked = a.bpm > 40 && a.conf > 0.15 && a.drive > 0.22
    if (locked) S.beats = a.beatCount + a.beatPhase
  }
  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * (S.boardFadeTarget > S.boardFade ? 1.2 : 4), 0, 1)
  if (cfg.boardCycle && boards.length > 1 && !loading && S.boardT > cfg.boardDuration && !CAPTURE) activateBoard(boardIdx + 1)
  S.boardT += dt
  return a
}

function render(a) {
  if (!board) return
  const L = cfg.layers
  const zoom = zoomFor()
  const focus = focusFor(zoom, S.beats)
  const beats = S.beats
  const slot = Math.floor(beats / 8)
  const frac = beats / 8 - slot
  const nets = board.study.nets.length ? board.study.nets : [-1]
  const nA = nets[((slot % nets.length) + nets.length) % nets.length]
  const nB = nets[(((slot + 1) % nets.length) + nets.length) % nets.length]
  const U = {
    uTime: S.t, uBeats: beats, uBeat: a.beatPhase || 0,
    uBass: S.bass, uMid: S.mid, uHigh: S.high, uEnergy: S.energy, uDrive: a.drive || 0,
    uZoom: zoom, uSep: cfg.separation, uTravel: beats * (Math.PI * 2 / 1.8) * (cfg.pulseSpeed || 1),
    uNetA: nA, uNetB: nB, uNetMix: smoothstep(0.78, 0.98, frac),
    uIntensity: cfg.intensity, uBoardFade: S.boardFade, uDecay: Math.min(0.2, cfg.trails || 0),
    uConcept: conceptIndex(), uFocus: focus,
    uShow0: [+L.top, +L.bottom, +L.inner, +L.silk],
    uShow1: [+L.drill, +L.outline, +L.pours, +L.pads],
  }
  scene.render(U, {
    uExposure: 1.22,
    uTime: S.t,
    uBloom: cfg.bloom,
    uGrain: cfg.grain,
  })
}

const canvas = $('c')
let scene
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1)
  let w = Math.max(2, Math.round(innerWidth * dpr)), h = Math.max(2, Math.round(innerHeight * dpr))
  scene.resize(w, h)
}
let last = performance.now(), ftAvg = 16, hold = false
function frame(now) {
  if (hold) { requestAnimationFrame(frame); return }
  const raw = Math.max(0, (now - last) / 1000), dt = Math.min(.05, raw); last = now
  const a = update(dt); render(a); hud(a)
  ftAvg = lerp(ftAvg, dt * 1000, .05)
  S.fps = 1000 / Math.max(1, ftAvg)
  requestAnimationFrame(frame)
}
let hudT = 0
function hud(a) {
  if ((hudT += 1) % 12) return
  const el = $('src'); if (!el) return
  el.textContent = audio.label + (a.bpm ? ` · ${Math.round(a.bpm)} BPM` : '')
}

function updateConceptUI() {
  const c = CONCEPTS[conceptIndex()]
  const name = $('conceptName'); if (name) name.textContent = c.name.toUpperCase()
  const hint = $('conceptHint'); if (hint) hint.textContent = HINTS[conceptIndex()]
  const sel = $('selConcept'); if (sel && document.activeElement !== sel) sel.value = String(cfg.concept)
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

function setConcept(n) {
  cfg.concept = clamp(n | 0, 1, CONCEPTS.length)
  cfg.zoom = CONCEPTS[cfg.concept - 1].zoom
  saveConfig(cfg); syncPanel(); updateConceptUI()
}

function syncPanel() {
  const P = $('panel'); if (!P) return
  for (const k of ['intensity', 'bloom', 'pulseSpeed', 'separation', 'grain', 'zoom', 'boardDuration']) {
    const el = $('r_' + k); if (el) { el.value = cfg[k]; const lab = $('v_' + k); if (lab) lab.textContent = (+cfg[k]).toFixed(k === 'boardDuration' ? 0 : 2) }
  }
  for (const k of LAYER_KEYS) { const el = $('l_' + k); if (el) el.checked = !!cfg.layers[k] }
  const boardsOn = $('cBoards'); if (boardsOn) boardsOn.checked = cfg.boardCycle
  $('selRes').value = String(cfg.textureRes)
  updateConceptUI()
}
function buildPanel() {
  $('selConcept').innerHTML = CONCEPTS.map((c, i) => `<option value="${i + 1}">${i + 1} ${c.name}</option>`).join('')
  const ranges = {zoom: [0.1, 0.55, .01], pulseSpeed: [0.25, 2.2, .05], separation: [0, 2, .05], intensity: [0.4, 1.8, .05], bloom: [0, 1, .02], grain: [0, 1.5, .05], boardDuration: [20, 900, 5]}
  $('ranges').innerHTML = Object.entries(ranges).map(([k, [a, b, s]]) =>
    `<label><span>${k === 'pulseSpeed' ? 'motion' : k.replace(/([A-Z])/g, ' $1')}</span><input type="range" id="r_${k}" min="${a}" max="${b}" step="${s}"><em id="v_${k}"></em></label>`).join('')
  $('layerChecks').innerHTML = LAYER_KEYS.map(k => `<label class="chk"><input type="checkbox" id="l_${k}">${k}</label>`).join('')
  const save = () => { saveConfig(cfg); syncPanel() }
  $('selConcept').onchange = e => setConcept(+e.target.value)
  for (const k in ranges) $('r_' + k).oninput = e => { cfg[k] = +e.target.value; save() }
  for (const k of LAYER_KEYS) $('l_' + k).onchange = e => { cfg.layers[k] = e.target.checked; save() }
  $('cBoards').onchange = e => { cfg.boardCycle = e.target.checked; S.boardT = 0; save() }
  $('selRes').onchange = e => { cfg.textureRes = +e.target.value; save(); activateBoard(boardIdx) }
  $('selBoard').onchange = e => activateBoard(+e.target.value)
  $('bReset').onclick = () => { clearSavedConfig(); location.search = '' }
  $('bCopy').onclick = async () => { const s = JSON.stringify(cfg, null, 2); try { await navigator.clipboard.writeText(s); toast('Config JSON copied') } catch (e) { $('cfgOut').value = s; $('cfgOut').style.display = 'block' } }
  $('bClosePanel').onclick = () => togglePanel(false)
  if (!(cfg.zoom > 0)) cfg.zoom = CONCEPTS[conceptIndex()].zoom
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
    else if (k >= '1' && k <= '5' && k.length === 1 && document.body.classList.contains('panel')) setConcept(+k)
    else if (k === 'c') { cfg.boardCycle = !cfg.boardCycle; S.boardT = 0; syncPanel(); toast(cfg.boardCycle ? 'Board cycle on' : 'Board cycle off', 1500) }
    else if (k === 'n' || (k === 'b' && !e.shiftKey)) activateBoard(boardIdx + 1)
    else if (k === 'v' || (k === 'b' && e.shiftKey)) activateBoard(boardIdx - 1)
    else if (k === 'p') togglePanel()
    else if (k === 'o') openGerbers()
    else if (k === 'u') openAudio()
    else if (k === 'm') startStream('mic')
    else if (k === 't') startStream('tab')
    else if (k === 'i') { audio.useAmbient(); toast('Audio off', 1200) }
    else if (k === ' ') { e.preventDefault(); audio.togglePlay() }
    else if (k === 'escape') togglePanel(false)
    else return
    poke()
  })
  $('bGerber').onclick = openGerbers; $('bAudio').onclick = openAudio
  $('bMic').onclick = () => startStream('mic'); $('bTab').onclick = () => startStream('tab')
  $('bFs').onclick = fullscreen
  $('fAudio').onchange = e => { const f = e.target.files[0]; if (f) { audio.useFile(f); toast('Playing ' + f.name) } e.target.value = '' }
  $('fGerber').onchange = async e => { const list = [...e.target.files]; e.target.value = ''; if (!list.length) return
    loader('READING FILES'); const files = await readDomFiles(list); loader(null); await addUserBoard(files, guessName(list)) }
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
    loader('READING FILES'); const g = await readDomFiles(files.filter(f => !isAudioFile(f))); loader(null)
    await addUserBoard(g, guessName(files))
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

let sampleTimer = null
function sampleNow() {
  return {
    align: (audio.el ? audio.el.currentTime : 0) - audio.visualDelay(),
    beats: S.beats, bass: S.bass, mid: S.mid, high: S.high, energy: S.energy,
    bpm: audio.out.bpm || 0, count: audio.out.beatCount || 0, fps: S.fps || 0,
  }
}
function sampleStart() {
  window.__samples = []
  clearInterval(sampleTimer)
  sampleTimer = setInterval(() => window.__samples.push(sampleNow()), 32)
}
function sampleStop() {
  clearInterval(sampleTimer)
  sampleTimer = null
  const s = window.__samples || []
  window.__samples = []
  return s
}
function holdRender(v) { hold = !!v; if (!hold) last = performance.now() }
function clearPose() { S.pose = null }
function grab() { return canvas.toDataURL('image/jpeg', 0.86) }

window.__viz = {
  ready: false, errors, state: S, cfg,
  step(dt = 1 / 30) { const a = update(dt); render(a) },
  pose(beats, bands = {}) {
    S.pose = {beats, bass: bands.bass ?? 0.45, mid: bands.mid ?? 0.3, high: bands.high ?? 0.2, energy: bands.energy ?? 0.5, drive: 1}
  },
  setConcept,
  async setBoard(i) { await activateBoard(i, {fast: true}) },
  sampleStart, sampleStop, holdRender, clearPose, grab,
  audio: () => ({
    ...audio.out, label: audio.label, kind: audio.kind,
    mediaTime: audio.el ? audio.el.currentTime : null,
    ctxTime: audio.ctx ? audio.ctx.currentTime : null,
    outputLatency: audio.ctx ? (audio.ctx.outputLatency || 0) : null,
    baseLatency: audio.ctx ? (audio.ctx.baseLatency || 0) : null,
    visualDelay: audio.visualDelay(),
    fps: S.fps, beats: S.beats,
  }),
  engine: audio,
  study: () => board && board.study,
  boards: () => boards.map(b => b.name),
  board: () => board && {name: board.name, info: board.bd.info, aspect: board.bd.aspect},
}

;(async function boot() {
  try { scene = new Scene(canvas, {capture: CAPTURE}) }
  catch (e) { console.warn(e); $('loader').textContent = 'This visualizer needs WebGL2 (recent Chrome, Edge, Firefox or Safari 15+).'; $('loader').classList.add('show'); return }
  resize(); buildPanel(); wire(); updateConceptUI(); setSrcUI('ambient')
  await activateBoard(boardIdx, {fast: true})
  window.__viz.ready = true
  if (!CAPTURE) { last = performance.now(); requestAnimationFrame(frame) }
})()
