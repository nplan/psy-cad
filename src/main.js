// =====================================================================================
//  MAIN — one psychedelic crop of the real drawing, and the bottom capsule.
//
//  The earlier exploration froze because the camera and the travelling glow only
//  advanced after a tempo lock (S.beats stayed 0 until bpm and confidence cleared
//  a gate). Music that had not locked, and silence, both looked like a still.
//  Here the clock always runs: a slow drift with no music, the tempo prior as soon
//  as sound is present, and the detected beat grid once it locks. Beats swell a
//  glow; they do not flash the frame.
// =====================================================================================
import {readDomFiles, isAudioFile, LAYER_TYPES, filesFromBase64Zip} from './gerber.js'
import {loadCad, cadType, rasterizePolylines} from './cad.js'
import {AudioEngine} from './audio.js'
import {Scene} from './scene.js'
import {loadConfig, saveConfig, clearSavedConfig, THEMES, LAYER_KEYS, hex3} from './config.js'
import {mountCapsule} from './capsule.js'

const Q = new URLSearchParams(location.search)
const CAPTURE = Q.get('capture') === '1'
const $ = id => document.getElementById(id)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k
const errors = []
window.addEventListener('error', e => errors.push(String(e.message)))

const cfg = loadConfig()
const audio = new AudioEngine(cfg)

let toastT = 0
function toast(msg, ms = 2800) {
  const t = $('toast'); if (!t) return
  t.textContent = msg; t.classList.add('show'); clearTimeout(toastT)
  toastT = setTimeout(() => t.classList.remove('show'), ms)
}
function loader(msg) {
  const l = $('loader'); if (!l) return
  if (msg) { l.textContent = msg; l.classList.add('show') } else l.classList.remove('show')
}

const boards = (window.PCBVIZ_BOARDS || []).map(b => ({...b, files: null, overrides: {}, user: false}))
let boardIdx = typeof cfg.board === 'string' ? Math.max(0, boards.findIndex(b => b.id === cfg.board)) : clamp(cfg.board | 0, 0, Math.max(0, boards.length - 1))
let board = null, loading = false

async function activateBoard(i, {fast = false} = {}) {
  if (!boards.length || loading) return
  loading = true
  i = ((i % boards.length) + boards.length) % boards.length
  const b = boards[i]
  try {
    if (!fast && board) { S.boardFadeTarget = 0; await waitFor(() => S.boardFade < .04, 900) }
    loader('LOADING ' + b.name.toUpperCase())
    if (!b.files) b.files = filesFromBase64Zip(b.zip)
    const res = Math.min(cfg.textureRes, scene.maxTex)
    const drawing = await loadCad('pcb', {files: b.files, overrides: b.overrides}, {res}, (m) => loader(b.name.toUpperCase() + ' · ' + m.toUpperCase()))
    const raster = drawing.raster || rasterizePolylines(drawing, res)
    scene.setBoard(raster)
    raster.canvases = null
    board = {...b, bd: raster, layers: drawing.identified || [], drawing}
    boardIdx = i
    S.boardT = 0
    S.focus0 = peakFocus(raster)
    S.boardFade = fast ? 1 : 0
    S.boardFadeTarget = 1
    updateBoardUI()
    renderLayerTable()
  } catch (e) {
    console.warn(e); toast('Could not load board: ' + (e.message || e), 5000)
  } finally { loader(null); loading = false }
}
function waitFor(cond, ms) {
  return new Promise(res => { const t0 = performance.now(); const f = () => (cond() || performance.now() - t0 > ms) ? res() : setTimeout(f, 30); f() })
}
function peakFocus(bd) {
  const d = bd.info && bd.info.density
  if (!d) return [bd.aspect * .5, .5]
  let best = -1, bi = 0
  for (let i = 0; i < d.data.length; i++) if (d.data[i] > best) { best = d.data[i]; bi = i }
  const x = bi % d.gw, y = (bi / d.gw) | 0
  return [(x + .5) / d.gw * bd.aspect, 1 - (y + .5) / d.gh]
}

async function addUserBoard(files, name) {
  if (!files.length) { toast('No Gerber or drill files in that drop'); return }
  boards.push({id: 'user-' + Date.now(), name: name || 'Custom board', credit: 'Loaded from your files', licence: '', files, overrides: {}, user: true})
  cfg.boardCycle = false
  await activateBoard(boards.length - 1)
  toast('Loaded ' + files.length + ' files')
}
function guessName(list) {
  const z = list.find(f => /\.zip$/i.test(f.name))
  return (z ? z.name.replace(/\.zip$/i, '') : (list[0] && list[0].name) || 'Custom board').slice(0, 42)
}

const S = {
  t: 0, beats: 0, phase: 0, locked: false, drive: 0,
  bass: 0, mid: 0, high: 0, energy: 0, punch: 0,
  boardFade: 1, boardFadeTarget: 1, boardT: 0,
  focus0: [.5, .5], pose: null, frames: 0, fps: 0,
}

function theme() { return THEMES[cfg.theme] || THEMES.currents }
function applyThemeCss() {
  const t = theme()
  const r = document.documentElement.style
  r.setProperty('--bg', t.bg); r.setProperty('--top', t.top); r.setProperty('--bot', t.bot); r.setProperty('--pad', t.pad)
  r.setProperty('--accent', t.top)
  document.body.classList.toggle('light', !!t.light)
  if (capsule) capsule.set('theme', cfg.theme)
}
function screenAspect() {
  const w = scene && scene.RW ? scene.RW : innerWidth
  const h = scene && scene.RH ? scene.RH : innerHeight
  return w / Math.max(1, h)
}
function zoomFor() {
  const A = board ? board.bd.aspect : 1.4
  const fit = Math.min(0.92, A / screenAspect())
  return clamp(cfg.zoom > 0 ? cfg.zoom : 0.22, 0.12, fit * 0.58)
}
function safeBox(zoom) {
  const A = board.bd.aspect
  const pad = 0.02 + zoom * 0.06 * (cfg.separation || 0)
  const hx = zoom * screenAspect() * 0.5 + pad
  const hy = zoom * 0.5 + pad
  return {x0: hx, x1: Math.max(hx + 0.01, A - hx), y0: hy, y1: Math.max(hy + 0.01, 1 - hy)}
}
function pingpong(t, lo, hi) {
  const span = Math.max(1e-4, hi - lo)
  let p = t % (span * 2)
  if (p < 0) p += span * 2
  return p <= span ? lo + p : lo + (span * 2 - p)
}
function focusNow(zoom) {
  const box = safeBox(zoom)
  const speed = (0.02 * (cfg.pulseSpeed || 1)) * (S.drive > 0.18 ? 1 : 0.32)
  const x = pingpong(S.beats * speed + (S.focus0[0] - box.x0), box.x0, box.x1)
  const yAmp = Math.min(0.035, (box.y1 - box.y0) * 0.45)
  const y = clamp(S.focus0[1] + Math.sin(S.beats * 0.17) * yAmp + Math.sin((S.phase || 0) * Math.PI * 2) * 0.006 * S.drive, box.y0, box.y1)
  return [x, y]
}

// Clock runs even before the tempo detector locks, so the picture is never a still.
function advanceClock(dt, a) {
  const tempo = audio.bpm
  const locked = tempo > 50 && audio.conf > 0.1 && a.drive > 0.16
  if (locked) {
    S.beats = a.beatCount + a.beatPhase
    S.phase = a.beatPhase
    S.locked = true
  } else {
    S.locked = false
    const bpm = a.drive > 0.12 ? (tempo > 50 ? tempo : (cfg.tempoPrior || 110)) : (cfg.ambientBpm || 72) * 0.42
    S.beats += dt * bpm / 60
    S.phase = S.beats - Math.floor(S.beats)
  }
  S.drive = a.drive || 0
  const follow = (key, src, tau) => { S[key] += (src - S[key]) * (1 - Math.exp(-dt / tau)) }
  follow('bass', a.bass || 0, 0.09)
  follow('mid', a.mid || 0, 0.1)
  follow('high', a.high || 0, 0.08)
  follow('energy', a.energy || 0, 0.12)
  const kick = a.kick || 0
  follow('punch', kick, kick > S.punch ? 0.05 : 0.2)
}

function update(dt) {
  S.t += dt
  S.frames = (S.frames || 0) + 1
  const a = audio.update(dt)
  if (S.pose) {
    S.beats = S.pose.beats
    S.phase = S.beats - Math.floor(S.beats)
    S.bass = S.pose.bass; S.mid = S.pose.mid; S.high = S.pose.high
    S.energy = S.pose.energy; S.punch = S.pose.punch
    S.drive = 1
    a.drive = 1; a.beatPhase = S.phase; a.beatCount = Math.floor(S.beats)
  } else advanceClock(dt, a)
  S.boardFade += (S.boardFadeTarget - S.boardFade) * clamp(dt * 2.2, 0, 1)
  S.boardT += dt
  if (cfg.boardCycle && boards.length > 1 && !loading && S.boardT > cfg.boardDuration && !CAPTURE) activateBoard(boardIdx + 1)
  return a
}

function render(a) {
  if (!board) return
  const t = theme()
  const L = cfg.layers
  const zoom = zoomFor()
  const focus = focusNow(zoom)
  const light = t.light ? 1 : 0
  const U = {
    uTime: S.t, uBeats: S.beats, uBeat: S.phase || 0,
    uBass: S.bass, uMid: S.mid, uHigh: S.high, uEnergy: S.energy, uPunch: S.punch, uDrive: S.drive || 0,
    uZoom: zoom, uSep: cfg.separation, uTravel: S.beats * (Math.PI * 2 / 1.55) * (cfg.pulseSpeed || 1),
    uHue: S.t * (0.05 + 0.08 * S.energy),
    uIntensity: cfg.intensity, uBoardFade: S.boardFade,
    uDecay: clamp((cfg.trails || 0) * (0.72 + 0.4 * S.energy), 0, 0.74),
    uLight: light,
    uFocus: focus,
    uShow0: [+L.top, +L.bottom, +L.inner, +L.silk],
    uShow1: [+L.drill, +L.outline, +L.pours, +L.pads],
    uBg: hex3(t.bg), uTop: hex3(t.top), uTopB: hex3(t.topB), uBot: hex3(t.bot),
    uIn: hex3(t.inn), uPad: hex3(t.pad), uSilk: hex3(t.silk), uVia: hex3(t.via),
  }
  scene.render(U, {
    uExposure: light ? 1.05 : 1.18,
    uTime: S.t,
    uBloom: cfg.bloom * (0.82 + 0.22 * S.punch),
    uGrain: cfg.grain * (light ? 0.45 : 1),
    uChroma: (cfg.chroma || 0) * (light ? 0.28 : 1) * (0.65 + 0.35 * S.energy),
    uLight: light,
    uThr: light ? 1.2 : 0.46,
  })
}

const canvas = $('c')
let scene, capsule
function resize() {
  scene.resize(Math.max(2, Math.round(innerWidth)), Math.max(2, Math.round(innerHeight)))
}
let last = performance.now(), ftAvg = 16, hold = false
function frame(now) {
  if (hold) { requestAnimationFrame(frame); return }
  const raw = Math.max(0, (now - last) / 1000)
  const dt = Math.min(.05, raw); last = now
  const a = update(dt); render(a)
  ftAvg = lerp(ftAvg, dt * 1000, .05)
  S.fps = 1000 / Math.max(1, ftAvg)
  requestAnimationFrame(frame)
}

function updateBoardUI() {
  if (!board) return
  const i = board.bd.info
  const c = $('credit')
  if (c) c.textContent = (board.credit || board.name) + (board.licence ? ' · ' + board.licence : '') + (i ? ` · ${i.copper} copper` : '')
  const sel = $('selBoard')
  if (sel) sel.innerHTML = boards.map((b, k) => `<option value="${k}" ${k === boardIdx ? 'selected' : ''}>${b.name}</option>`).join('')
}

function syncPanel() {
  if (!$('panel')) return
  const themeSel = $('selTheme')
  if (themeSel) themeSel.value = cfg.theme
  for (const k of ['zoom', 'intensity', 'trails', 'bloom', 'pulseSpeed', 'separation', 'grain', 'chroma']) {
    const el = $('r_' + k); if (!el) continue
    el.value = cfg[k]
    const lab = $('v_' + k); if (lab) lab.textContent = (+cfg[k]).toFixed(2)
  }
  for (const k of LAYER_KEYS) { const el = $('l_' + k); if (el) el.checked = !!cfg.layers[k] }
  const cyc = $('cBoards'); if (cyc) cyc.checked = !!cfg.boardCycle
  if ($('selRes')) $('selRes').value = String(cfg.textureRes)
}
function buildPanel() {
  $('selTheme').innerHTML = Object.keys(THEMES).map(id => `<option value="${id}">${THEMES[id].name}</option>`).join('')
  const ranges = {zoom: [0.12, 0.46, .01], pulseSpeed: [0.25, 2.2, .05], separation: [0, 2, .05], intensity: [0.4, 1.8, .05], trails: [0, 0.8, .02], bloom: [0, 1.6, .02], chroma: [0, 1.4, .02], grain: [0, 1.4, .05]}
  const labels = {pulseSpeed: 'motion', chroma: 'fringe'}
  $('ranges').innerHTML = Object.entries(ranges).map(([k, [a, b, s]]) =>
    `<label><span>${labels[k] || k}</span><input type="range" id="r_${k}" min="${a}" max="${b}" step="${s}"><em id="v_${k}"></em></label>`).join('')
  $('layerChecks').innerHTML = LAYER_KEYS.map(k => `<label class="chk"><input type="checkbox" id="l_${k}">${k}</label>`).join('')
  const save = () => { saveConfig(cfg); syncPanel() }
  $('selTheme').onchange = e => { cfg.theme = e.target.value; applyThemeCss(); save() }
  for (const k in ranges) $('r_' + k).oninput = e => { cfg[k] = +e.target.value; save() }
  for (const k of LAYER_KEYS) $('l_' + k).onchange = e => { cfg.layers[k] = e.target.checked; save() }
  $('cBoards').onchange = e => { cfg.boardCycle = e.target.checked; S.boardT = 0; save() }
  $('selRes').onchange = e => { cfg.textureRes = +e.target.value; save(); activateBoard(boardIdx, {fast: true}) }
  $('selBoard').onchange = e => activateBoard(+e.target.value, {fast: true})
  $('bReset').onclick = () => { clearSavedConfig(); location.search = '' }
  $('bCopy').onclick = async () => {
    const s = JSON.stringify(cfg, null, 2)
    try { await navigator.clipboard.writeText(s); toast('Config copied') } catch (e) { $('cfgOut').value = s; $('cfgOut').style.display = 'block' }
  }
  $('bClosePanel').onclick = () => togglePanel(false)
  syncPanel()
}
function renderLayerTable() {
  const table = $('layerTable'); if (!table || !board || !board.layers || !board.layers.length) return
  table.innerHTML = board.layers.map(l => `<tr><td title="${l.name}">${l.name}</td><td><select data-f="${encodeURIComponent(l.name)}">${LAYER_TYPES.map(t => `<option ${t === l.type ? 'selected' : ''}>${t}</option>`).join('')}</select></td></tr>`).join('')
  table.querySelectorAll('select').forEach(s => s.onchange = e => {
    boards[boardIdx].overrides[decodeURIComponent(e.target.dataset.f)] = e.target.value
    toast('Layer override applied'); activateBoard(boardIdx, {fast: true})
  })
}
function togglePanel(v) { document.body.classList.toggle('panel', v ?? !document.body.classList.contains('panel')) }

let idleT = 0
function wake() {
  if (Q.has('idle')) return
  document.body.classList.remove('idle')
  clearTimeout(idleT)
  idleT = setTimeout(() => {
    if (document.querySelector('.dd.open') || document.body.classList.contains('panel')) wake()
    else document.body.classList.add('idle')
  }, 2600)
}
function fullscreen() {
  const d = document, e = d.documentElement
  if (d.fullscreenElement) d.exitFullscreen()
  else if (e.requestFullscreen) e.requestFullscreen()
}
async function setSound(id) {
  try {
    if (id === 'off') { audio.useAmbient(); toast('Sound off', 1200); return }
    await audio.useStream(id === 'mic' ? 'mic' : 'tab')
    toast(id === 'mic' ? 'Listening' : 'Tab audio')
  } catch (e) {
    toast(e.message || String(e), 4200)
    if (capsule) capsule.set('sound', 'off')
  }
}
function setCad(id) {
  const t = cadType(id)
  if (!t || !t.ready) { toast((t ? t.name : id) + ' is on the way'); if (capsule) capsule.set('cad', 'pcb'); return }
  cfg.cad = id
  saveConfig(cfg)
}
function setTheme(id) {
  if (!THEMES[id]) return
  cfg.theme = id
  applyThemeCss()
  saveConfig(cfg)
  syncPanel()
}

function wire() {
  addEventListener('mousemove', wake); addEventListener('pointerdown', wake); addEventListener('keydown', wake); wake()
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return
    const k = e.key.toLowerCase()
    if (k === 'f') fullscreen()
    else if (k === 'h') document.body.classList.toggle('hidden')
    else if (k === 'p') togglePanel()
    else if (k === 'o') $('fGerber').click()
    else if (k === 'm') setSound('mic')
    else if (k === 't') setSound('tab')
    else if (k === 'i') setSound('off')
    else if (k === 'n') activateBoard(boardIdx + 1, {fast: true})
    else if (k === 'escape') { togglePanel(false); capsule && capsule.closeMenus() }
  })
  $('fAudio').onchange = e => { const f = e.target.files[0]; if (f) audio.useFile(f); e.target.value = '' }
  $('fGerber').onchange = async e => {
    const list = [...e.target.files]; e.target.value = ''
    if (!list.length) return
    loader('READING'); const files = await readDomFiles(list); loader(null)
    await addUserBoard(files, guessName(list))
  }
  let dragN = 0
  addEventListener('dragenter', ev => { ev.preventDefault(); dragN++; document.body.classList.add('dragging') })
  addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging') } })
  addEventListener('dragover', ev => ev.preventDefault())
  addEventListener('drop', async ev => {
    ev.preventDefault(); dragN = 0; document.body.classList.remove('dragging')
    const files = [...ev.dataTransfer.files]
    if (!files.length) return
    const aud = files.find(isAudioFile)
    if (aud && files.length === 1) { audio.useFile(aud); return }
    loader('READING'); const g = await readDomFiles(files.filter(f => !isAudioFile(f))); loader(null)
    await addUserBoard(g, guessName(files))
  })
  addEventListener('resize', resize)
  if (Q.get('ui') === '0') document.body.classList.add('hidden')
  if (Q.get('dev') === '1' || Q.get('panel') === '1') togglePanel(true)
  if (Q.has('idle')) document.body.classList.add('idle')
}

let sampleTimer = null
function sampleNow() {
  return {
    align: (audio.el ? audio.el.currentTime : 0) - audio.visualDelay(),
    beats: S.beats, phase: S.phase || 0, bass: S.bass, mid: S.mid, high: S.high,
    energy: S.energy, punch: S.punch, drive: S.drive || 0, bpm: audio.bpm || 0,
    count: audio.out.beatCount || 0, conf: audio.conf || 0, fps: S.fps || 0,
  }
}

window.__viz = {
  ready: false, errors, state: S, cfg,
  step(dt = 1 / 30) { const a = update(dt); render(a); return sampleNow() },
  pose(beats, bands = {}) {
    S.pose = {
      beats,
      bass: bands.bass ?? 0.4, mid: bands.mid ?? 0.3, high: bands.high ?? 0.2,
      energy: bands.energy ?? 0.45, punch: bands.punch ?? 0.2,
    }
  },
  clearPose() { S.pose = null },
  holdRender(v) { hold = !!v; if (!hold) last = performance.now() },
  sampleStart() { window.__samples = []; clearInterval(sampleTimer); sampleTimer = setInterval(() => window.__samples.push(sampleNow()), 32) },
  sampleStop() { clearInterval(sampleTimer); const s = window.__samples || []; window.__samples = []; return s },
  grab() { return canvas.toDataURL('image/jpeg', 0.82) },
  audio: () => ({...audio.out, bpmInternal: audio.bpm, conf: audio.conf, fps: S.fps, beats: S.beats, punch: S.punch, mediaTime: audio.el ? audio.el.currentTime : null}),
  engine: audio,
  setTheme, setSound,
  board: () => board && {name: board.name, info: board.bd.info, aspect: board.bd.aspect, polylines: (board.drawing && board.drawing.layers || []).reduce((n, l) => n + (l.polylines ? l.polylines.length : 0), 0)},
}

;(async function boot() {
  try { scene = new Scene(canvas, {capture: CAPTURE}) }
  catch (e) { loader('This visualizer needs WebGL2'); return }
  capsule = mountCapsule({
    theme: cfg.theme, cad: cfg.cad || 'pcb',
    onSound: setSound,
    onCad: setCad,
    onTheme: setTheme,
    onSoon: item => toast(item.name + ' is on the way'),
  })
  applyThemeCss()
  resize(); buildPanel(); wire()
  audio.onChange = () => {
    const kind = audio.kind === 'mic' ? 'mic' : audio.kind === 'tab' ? 'tab' : 'off'
    if (capsule) capsule.set('sound', kind)
  }
  await activateBoard(boardIdx, {fast: true})
  window.__viz.ready = true
  if (!CAPTURE) { last = performance.now(); requestAnimationFrame(frame) }
})()
