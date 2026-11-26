import {
  AREnv, HueSpring, RunningPercentile, RECOMMENDED, clamp01, lerp,
  oklchCss, oklchToRgb, keyHue, centroidToUnit, createEngine, magnitudeSpectrum,
  estimateKey, chromaFromSignal, linearMood, mlpMood, Spring,
} from './features.js'
import { SampleLoop, renderSection } from './synth.js'

const APPROACHES = [
  {id: 'a', name: 'Raw bands', blurb: 'Band energy with no envelope. The lines flicker. Full-frame brightness barely moves, so this stays under a flash threshold while still showing the problem.'},
  {id: 'b', name: 'Envelopes', blurb: 'Attack, release, and a running percentile. Loudness rides a calm glow. This is the brightness control Psy-CAD should ship.'},
  {id: 'c', name: 'Beat pulses', blurb: 'Onsets fire a halo, then release. The rate cap stays under three hits a second. The camera does not punch.'},
  {id: 'd', name: 'Centroid color', blurb: 'Spectral centroid slides the hue from amber to ice. Kick-heavy moments warm up; brighter partials cool off.'},
  {id: 'e', name: 'Key / chroma', blurb: 'The circle of fifths picks the hue. Minor shifts it cooler. Related keys stay related colors.'},
  {id: 'f', name: 'Mood palette', blurb: 'Valence and arousal, estimated from tempo, mode, onsets, and brightness, drift an OKLCH palette over many seconds.'},
  {id: 'g', name: 'Mood network', blurb: 'The same features through a tiny 8→4→2 network, with a joy floor so a low valence never turns the picture brown. Essentia.js is not loaded.'},
]

const KNOBS = {
  a: [
    {key: 'sensitivity', label: 'Sensitivity', min: 0.4, max: 2.4, step: 0.05, value: 1.35},
  ],
  b: [
    {key: 'attack', label: 'Attack', min: 5, max: 90, step: 1, value: 25, unit: 'ms'},
    {key: 'release', label: 'Release', min: 80, max: 700, step: 5, value: 260, unit: 'ms'},
    {key: 'window', label: 'Norm window', min: 1, max: 8, step: 0.1, value: 5, unit: 's'},
    {key: 'sensitivity', label: 'Sensitivity', min: 0.4, max: 2.2, step: 0.05, value: 1.15},
  ],
  c: [
    {key: 'attack', label: 'Attack', min: 5, max: 50, step: 1, value: 12, unit: 'ms'},
    {key: 'release', label: 'Release', min: 80, max: 500, step: 5, value: 200, unit: 'ms'},
    {key: 'rate', label: 'Rate cap', min: 0.5, max: 3, step: 0.1, value: 2.2, unit: 'Hz'},
    {key: 'sensitivity', label: 'Depth', min: 0.3, max: 1.6, step: 0.05, value: 1},
  ],
  d: [
    {key: 'release', label: 'Release', min: 40, max: 800, step: 5, value: 180, unit: 'ms'},
    {key: 'swing', label: 'Hue swing', min: 20, max: 110, step: 1, value: 78, unit: '°'},
  ],
  e: [
    {key: 'omega', label: 'Drift', min: 0.12, max: 1.2, step: 0.02, value: 0.4, unit: 'ω'},
    {key: 'cool', label: 'Minor cool', min: 0, max: 40, step: 1, value: 16, unit: '°'},
  ],
  f: [
    {key: 'omega', label: 'Palette drift', min: 0.1, max: 1, step: 0.02, value: RECOMMENDED.paletteOmega, unit: 'ω'},
    {key: 'release', label: 'Mood release', min: 0.3, max: 3, step: 0.05, value: 1.2, unit: 's'},
  ],
  g: [
    {key: 'omega', label: 'Palette drift', min: 0.1, max: 1, step: 0.02, value: RECOMMENDED.paletteOmega, unit: 'ω'},
    {key: 'release', label: 'Mood release', min: 0.3, max: 3, step: 0.05, value: 1.2, unit: 's'},
    {key: 'joy', label: 'Joy floor', min: 0, max: 0.6, step: 0.02, value: 0.38},
  ],
}

const knobValues = Object.fromEntries(Object.entries(KNOBS).map(([id, defs]) => [
  id, Object.fromEntries(defs.map(d => [d.key, d.value])),
]))

const $ = id => document.getElementById(id)
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

const NEON = {hue: 328, hue2: 196, chroma: 0.155, lineL: 0.75, bgL: 0.17}

function makeState() {
  return {
    env: new AREnv(0.025, 0.26),
    grid: new AREnv(0.04, 0.32),
    cent: new AREnv(0.04, 0.18),
    moodV: new AREnv(0.35, 1.2),
    moodA: new AREnv(0.35, 1.2),
    norm: new RunningPercentile(5),
    hue: new HueSpring(0.4),
    hold: -10,
    lastPulse: -10,
  }
}

const states = Object.fromEntries(APPROACHES.map(a => [a.id, makeState()]))
const leftState = makeState()

function mean(arr, i0, i1) {
  let s = 0
  for (let i = i0; i < i1; i++) s += arr[i] || 0
  return s / Math.max(1, i1 - i0)
}

function mapApproach(id, state, f, dt, k) {
  const sens = k.sensitivity ?? 1
  if (id === 'a') {
    const low = mean(f.bandsUnit, 0, 3)
    const high = mean(f.bandsUnit, 5, 8)
    const raw = mean(f.bandsUnit, 0, 8)
    return {
      ...NEON,
      bgL: 0.16 + 0.025 * clamp01(raw * sens),
      line: clamp01(0.08 + low * sens),
      grid: clamp01(0.08 + high * sens),
      glow: clamp01(raw * sens),
      pulse: 0,
      width: 1 + clamp01(raw) * 1.8,
    }
  }
  if (id === 'b') {
    state.env.attack = (k.attack || 25) / 1000
    state.env.release = (k.release || 260) / 1000
    state.grid.attack = state.env.attack * 1.2
    state.grid.release = state.env.release * 1.15
    state.norm.seconds = k.window || 5
    state.norm.push(f.t, f.aDb)
    const n = state.norm.norm(f.aDb)
    const s = state.env.step(n, dt) * sens
    const g = state.grid.step(n, dt) * sens
    return {...NEON, line: clamp01(0.34 + 0.66 * s), grid: clamp01(0.3 + 0.6 * g), glow: clamp01(s), pulse: 0, width: 1.7}
  }
  if (id === 'c') {
    const minGap = 1 / Math.max(0.4, k.rate || 2.2)
    const fired = f.onset && f.live && f.t - state.lastPulse >= minGap
    if (fired) {
      state.lastPulse = f.t
      state.hold = f.t + Math.max(0.03, (k.attack || 12) / 1000)
    }
    state.env.attack = (k.attack || 12) / 1000
    state.env.release = (k.release || 200) / 1000
    const level = state.env.step(f.t < state.hold ? 1 : 0, dt)
    const depth = sens
    return {
      ...NEON,
      line: clamp01(0.4 + 0.55 * level * depth),
      grid: 0.46,
      glow: clamp01(0.18 + 0.2 * level),
      pulse: clamp01(level * depth),
      width: 1.7,
    }
  }
  if (id === 'd') {
    state.cent.attack = 0.05
    state.cent.release = (k.release || 180) / 1000
    const hz = state.cent.step(Math.max(80, f.centroid || 900), dt)
    const tC = centroidToUnit(hz)
    const swing = k.swing || 78
    const hue = 26 + tC * swing
    return {
      hue, hue2: hue + 36, chroma: 0.15, lineL: 0.74, bgL: 0.175,
      line: 0.72, grid: 0.5, glow: 0.34, pulse: 0, width: 1.7,
    }
  }
  if (id === 'e') {
    state.hue.omega = k.omega || 0.4
    const cool = f.key.mode === 'minor' ? (k.cool || 16) : -4
    const hue = state.hue.step(keyHue(f.key.tonic) - cool, dt)
    const major = f.key.mode === 'major'
    return {
      hue, hue2: (hue + 168) % 360,
      chroma: major ? 0.165 : 0.13,
      lineL: major ? 0.76 : 0.7,
      bgL: major ? 0.18 : 0.155,
      line: 0.7, grid: 0.48, glow: 0.32, pulse: 0, width: 1.7,
    }
  }
  const mood = id === 'g' ? f.mlp : f.linear
  const release = k.release || 1.2
  state.moodV.attack = Math.min(0.45, release * 0.45)
  state.moodV.release = release
  state.moodA.attack = state.moodV.attack
  state.moodA.release = release
  const targetV = f.live ? mood.valence : 0.74
  const targetA = f.live ? mood.arousal : 0.32
  let valence = state.moodV.step(targetV, dt)
  const arousal = state.moodA.step(targetA, dt)
  if (id === 'g') {
    const joy = k.joy ?? 0.38
    valence = joy + (1 - joy) * valence
  }
  state.hue.omega = k.omega || RECOMMENDED.paletteOmega
  const hue = state.hue.step(RECOMMENDED.hueLo + clamp01(valence) * (RECOMMENDED.hueHi - RECOMMENDED.hueLo), dt)
  const chroma = lerp(RECOMMENDED.chromaLo, RECOMMENDED.chromaHi, clamp01(arousal))
  return {
    hue, hue2: (hue + 150) % 360, chroma,
    lineL: lerp(0.68, 0.78, clamp01(arousal)),
    bgL: lerp(RECOMMENDED.bgLLo, RECOMMENDED.bgLHi, clamp01(arousal * 0.55)),
    line: 0.66 + 0.18 * clamp01(f.loudN),
    grid: 0.42 + 0.16 * clamp01(f.loudN),
    glow: 0.22 + 0.5 * clamp01(f.loudN),
    pulse: 0,
    width: 1.7,
  }
}

// ---- geometry -----------------------------------------------------------------

function makeIcosa() {
  const phi = (1 + Math.sqrt(5)) / 2
  const raw = [[-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0], [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi], [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]]
  const verts = raw.map(v => {
    const L = Math.hypot(v[0], v[1], v[2])
    return [v[0] / L, v[1] / L, v[2] / L]
  })
  let min = 1e9
  const pairs = []
  for (let i = 0; i < 12; i++) {
    for (let j = i + 1; j < 12; j++) {
      const d = Math.hypot(verts[i][0] - verts[j][0], verts[i][1] - verts[j][1], verts[i][2] - verts[j][2])
      pairs.push([d, i, j])
      if (d < min) min = d
    }
  }
  const edges = pairs.filter(p => p[0] < min * 1.01).map(p => [p[1], p[2]])
  if (edges.length !== 30) console.warn('icosahedron edges', edges.length)
  return {verts, edges}
}

function buildLines() {
  const lines = []
  for (let i = -4; i <= 4; i++) {
    const a = i / 4
    lines.push({a: [-1.2, a, 0], b: [1.2, a, 0], kind: 'grid'})
    lines.push({a: [a, -1.2, 0], b: [a, 1.2, 0], kind: 'grid'})
  }
  const s = 0.8
  const z = 0.14
  const front = [[-s, -s, z], [s, -s, z], [s, s, z], [-s, s, z]]
  const back = front.map(p => [p[0], p[1], -z])
  for (let i = 0; i < 4; i++) {
    lines.push({a: front[i], b: front[(i + 1) % 4], kind: 'slab'})
    lines.push({a: back[i], b: back[(i + 1) % 4], kind: 'slab'})
    lines.push({a: front[i], b: back[i], kind: 'slab'})
  }
  const ico = makeIcosa()
  const sc = 0.48
  const verts = ico.verts.map(v => [v[0] * sc, v[1] * sc, v[2] * sc])
  for (const [i, j] of ico.edges) lines.push({a: verts[i], b: verts[j], kind: 'ico'})
  const pads = []
  for (let y = -3; y <= 3; y += 2) {
    for (let x = -3; x <= 3; x += 2) pads.push([x / 4, y / 4, 0])
  }
  return {lines, pads}
}

const SCENE = buildLines()

function project(p, yaw, pitch) {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const x1 = p[0] * cy + p[2] * sy
  const z1 = -p[0] * sy + p[2] * cy
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const y2 = p[1] * cp - z1 * sp
  const z2 = p[1] * sp + z1 * cp
  const persp = 2.7 / (2.7 + z2)
  return {x: x1 * persp, y: y2 * persp, z: z2}
}

function drawHalf(ctx, region, look, spin, title, sub) {
  const {x, y, w, h} = region
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  const bg = ctx.createLinearGradient(x, y, x, y + h)
  bg.addColorStop(0, oklchCss(look.bgL + 0.045, look.chroma * 0.55, look.hue2))
  bg.addColorStop(1, oklchCss(Math.max(0.08, look.bgL - 0.05), look.chroma * 0.28, look.hue))
  ctx.fillStyle = bg
  ctx.fillRect(x, y, w, h)

  const cx = x + w * 0.5
  const cy = y + h * 0.46
  const scale = Math.min(w, h) * 0.34
  const glowA = 0.16 + 0.38 * clamp01(look.glow) + 0.28 * clamp01(look.pulse)
  const glow = ctx.createRadialGradient(cx, cy, scale * 0.1, cx, cy, scale * 1.15)
  glow.addColorStop(0, oklchCss(look.lineL, look.chroma, look.hue, glowA))
  glow.addColorStop(1, oklchCss(look.lineL, look.chroma, look.hue, 0))
  ctx.fillStyle = glow
  ctx.fillRect(x, y, w, h)

  const lineCss = oklchCss(look.lineL, look.chroma, look.hue)
  const gridCss = oklchCss(Math.max(0.4, look.lineL - 0.08), look.chroma * 0.85, look.hue2)
  const yaw = spin.yaw
  const pitch = spin.pitch
  const drawn = []
  for (const ln of SCENE.lines) {
    const A = project(ln.a, yaw, pitch)
    const B = project(ln.b, yaw, pitch)
    drawn.push({A, B, kind: ln.kind, z: (A.z + B.z) * 0.5})
  }
  drawn.sort((p, q) => q.z - p.z)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const pass of [0, 1]) {
    for (const ln of drawn) {
      const ico = ln.kind === 'ico'
      const alphaBase = ico ? look.line : ln.kind === 'grid' ? look.grid : look.line * 0.75
      const facing = clamp01((-ln.z + 1.1) / 2.2)
      const alpha = alphaBase * (0.35 + 0.65 * facing) * (pass === 0 ? 0.28 : 1)
      ctx.globalAlpha = clamp01(alpha)
      ctx.strokeStyle = ico || ln.kind === 'slab' ? lineCss : gridCss
      ctx.lineWidth = pass === 0 ? look.width + 2.4 : (ico ? look.width : 1.15)
      ctx.beginPath()
      ctx.moveTo(cx + ln.A.x * scale, cy + ln.A.y * scale)
      ctx.lineTo(cx + ln.B.x * scale, cy + ln.B.y * scale)
      ctx.stroke()
    }
  }
  ctx.fillStyle = gridCss
  for (const p of SCENE.pads) {
    const P = project(p, yaw, pitch)
    ctx.globalAlpha = clamp01(look.grid * 0.85)
    ctx.beginPath()
    ctx.arc(cx + P.x * scale, cy + P.y * scale, 2.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = clamp01(0.1 + 0.62 * look.pulse + 0.18 * look.glow)
  ctx.strokeStyle = lineCss
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(cx, cy, Math.min(w, h) * 0.29, 0, Math.PI * 2)
  ctx.stroke()

  const vig = ctx.createRadialGradient(cx, cy, scale * 0.4, cx, cy, Math.max(w, h) * 0.72)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(0,0,0,0.5)')
  ctx.globalAlpha = 1
  ctx.fillStyle = vig
  ctx.fillRect(x, y, w, h)

  const labelX = x < 1 ? x + w * 0.66 : x + w * 0.34
  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(255,255,255,.92)'
  ctx.font = '600 14px -apple-system, system-ui, sans-serif'
  ctx.fillText(title, labelX, y + 78)
  ctx.font = '12px ui-monospace, Menlo, monospace'
  ctx.fillStyle = 'rgba(255,255,255,.66)'
  ctx.fillText(sub, labelX, y + 96)
  ctx.restore()
}

// ---- meters -------------------------------------------------------------------

const fluxHist = []
const readoutOrder = [
  ['rms', 'RMS'],
  ['loud', 'A-weight'],
  ['cent', 'Centroid'],
  ['flux', 'Flux'],
  ['onset', 'Onsets'],
  ['bpm', 'Tempo'],
  ['key', 'Key'],
  ['flat', 'Flatness'],
  ['harm', 'Harmonic'],
  ['dyn', 'Range'],
  ['lin', 'Linear mood'],
  ['mlp', 'Network mood'],
]

function ensureReadouts() {
  const dl = $('readouts')
  if (dl.childElementCount) return
  for (const [id, label] of readoutOrder) {
    const dt = document.createElement('dt')
    dt.textContent = label
    const dd = document.createElement('dd')
    dd.id = 'r-' + id
    dd.textContent = '—'
    dl.append(dt, dd)
  }
}

function paintMeter(canvas, draw) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  draw(ctx, w, h)
}

function drawMeters(f, look) {
  ensureReadouts()
  paintMeter($('bands'), (ctx, w, h) => {
    const n = 8
    const gap = 8
    const bw = (w - gap * (n + 1)) / n
    for (let i = 0; i < n; i++) {
      const u = clamp01(f.bandsUnit[i] || 0)
      const x = gap + i * (bw + gap)
      const bh = Math.max(2, u * (h - 16))
      ctx.fillStyle = 'rgba(255,255,255,.08)'
      ctx.fillRect(x, 8, bw, h - 16)
      ctx.fillStyle = oklchCss(0.75, 0.14, 210 - i * 22)
      ctx.fillRect(x, 8 + (h - 16) - bh, bw, bh)
    }
  })
  paintMeter($('chroma'), (ctx, w, h) => {
    let max = 1e-9
    for (let i = 0; i < 12; i++) max = Math.max(max, f.chroma[i] || 0)
    const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
    const bw = w / 12
    ctx.font = '16px ui-monospace, Menlo, monospace'
    ctx.textAlign = 'center'
    for (let i = 0; i < 12; i++) {
      const u = (f.chroma[i] || 0) / max
      const active = f.key.tonic === i
      ctx.fillStyle = active ? oklchCss(0.78, 0.16, keyHue(i)) : `rgba(255,255,255,${0.15 + 0.7 * u})`
      ctx.fillRect(i * bw + 2, h - 8 - u * (h - 22), bw - 4, Math.max(2, u * (h - 22)))
      ctx.fillStyle = active ? '#fff' : 'rgba(255,255,255,.45)'
      ctx.fillText(names[i], i * bw + bw / 2, 16)
    }
  })
  paintMeter($('flux'), (ctx, w, h) => {
    ctx.strokeStyle = 'rgba(126,246,255,.85)'
    ctx.lineWidth = 2
    ctx.beginPath()
    const n = fluxHist.length
    for (let i = 0; i < n; i++) {
      const x = (i / Math.max(1, n - 1)) * w
      const y = h - 8 - clamp01(fluxHist[i] / 0.35) * (h - 16)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  })
  paintMeter($('circumplex'), (ctx, w, h) => {
    ctx.strokeStyle = 'rgba(255,255,255,.18)'
    ctx.strokeRect(28, 16, w - 44, h - 36)
    ctx.font = '16px -apple-system, system-ui, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,.45)'
    ctx.textAlign = 'center'
    ctx.fillText('lively', w / 2, 14)
    ctx.fillText('calm', w / 2, h - 6)
    ctx.textAlign = 'left'
    ctx.fillText('tender', 0, h / 2)
    ctx.textAlign = 'right'
    ctx.fillText('sunny', w - 2, h / 2)
    const dot = (m, color, r) => {
      const x = 28 + clamp01(m.valence) * (w - 44)
      const y = 16 + (1 - clamp01(m.arousal)) * (h - 36)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    dot(f.linear, 'rgba(255,43,214,.95)', 7)
    dot(f.mlp, 'rgba(126,246,255,.95)', 5)
  })
  const set = (id, text) => { const el = $('r-' + id); if (el) el.textContent = text }
  set('rms', f.rmsDb.toFixed(1) + ' dB')
  set('loud', f.aDb.toFixed(1) + ' dB')
  set('cent', f.centroid > 1 ? (f.centroid / 1000).toFixed(2) + ' kHz' : '—')
  set('flux', f.flux.toFixed(3))
  set('onset', f.density.toFixed(2) + ' /s')
  set('bpm', f.bpm > 0 ? `${f.bpm.toFixed(0)}  ${Math.round(f.conf * 100)}%` : 'locking')
  set('key', `${f.key.name} ${f.key.mode}  ${f.key.clarity.toFixed(2)}`)
  set('flat', f.flatness.toFixed(2))
  set('harm', f.harmonic.toFixed(2))
  set('dyn', f.dynRange.toFixed(1) + ' dB')
  set('lin', `${f.linear.valence.toFixed(2)}  ${f.linear.arousal.toFixed(2)}`)
  set('mlp', `${f.mlp.valence.toFixed(2)}  ${f.mlp.arousal.toFixed(2)}`)

  const sw = $('swatches')
  sw.innerHTML = ''
  const chips = [
    ['field', look.bgL, look.chroma * 0.4, look.hue2],
    ['line', look.lineL, look.chroma, look.hue],
    ['glow', look.lineL - 0.05, look.chroma * 0.9, look.hue],
    ['grid', look.lineL - 0.08, look.chroma * 0.8, look.hue2],
  ]
  for (const [name, L, C, H] of chips) {
    const d = document.createElement('div')
    d.className = 'swatch'
    d.style.background = oklchCss(L, C, H)
    const s = document.createElement('span')
    s.textContent = name
    d.append(s)
    sw.append(d)
  }
}

// ---- audio --------------------------------------------------------------------

let ctx = null
let analyser = null
let delayNode = null
let master = null
let limiter = null
let mute = null
let engine = null
let bus = null
let sample = null
let sourceNode = null
let stream = null
let hearing = false
let sourceName = 'Silent'
let cycling = false
let cycleTimer = 0
const timeBuf = {arr: null}
const freqBuf = {arr: null}

function toast(msg) {
  const el = $('toast')
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toast._t)
  toast._t = setTimeout(() => el.classList.remove('show'), 3200)
}

async function ensure() {
  if (ctx) return
  const AC = window.AudioContext || window.webkitAudioContext
  ctx = new AC()
  analyser = ctx.createAnalyser()
  analyser.fftSize = 4096
  analyser.smoothingTimeConstant = 0
  delayNode = ctx.createDelay(0.25)
  delayNode.delayTime.value = 0.04
  master = ctx.createGain()
  master.gain.value = 0.8
  limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -8
  limiter.knee.value = 8
  limiter.ratio.value = 3
  limiter.attack.value = 0.004
  limiter.release.value = 0.16
  mute = ctx.createGain()
  mute.gain.value = 0
  limiter.connect(delayNode)
  delayNode.connect(master)
  master.connect(ctx.destination)
  mute.connect(ctx.destination)
  engine = createEngine(ctx.sampleRate)
  bus = ctx.createGain()
  bus.connect(analyser)
}

function monitor(hear) {
  hearing = hear
  analyser.disconnect()
  analyser.connect(hear ? limiter : mute)
  delayNode.delayTime.value = hear ? Number($('lookahead').value) / 1000 : 0
}

function stopSources() {
  sample?.stop()
  sample = null
  if (sourceNode) {
    try { sourceNode.stop() } catch { /* already stopped */ }
    try { sourceNode.disconnect() } catch { /* already disconnected */ }
    sourceNode = null
  }
  if (stream) {
    for (const t of stream.getTracks()) t.stop()
    stream = null
  }
  // Drop the bus so notes already scheduled into the old one go silent.
  if (bus) {
    try { bus.disconnect() } catch { /* already disconnected */ }
    bus = ctx.createGain()
    bus.connect(analyser)
  }
}

function markSource(name, buttonId) {
  sourceName = name
  for (const id of ['btn-sample', 'btn-file', 'btn-mic', 'btn-tab']) {
    $(id).classList.toggle('on', id === buttonId)
  }
}

async function playSample() {
  await ensure()
  await ctx.resume()
  stopSources()
  sample = new SampleLoop(ctx, bus)
  sample.start()
  monitor(true)
  markSource('Sample · original loop, 108 BPM, A major then A minor', 'btn-sample')
}

async function playFile(file) {
  await ensure()
  await ctx.resume()
  stopSources()
  let audio
  try {
    audio = await ctx.decodeAudioData(await file.arrayBuffer())
  } catch {
    toast('Could not decode that file')
    return
  }
  const src = ctx.createBufferSource()
  src.buffer = audio
  src.loop = true
  src.connect(bus)
  src.start()
  sourceNode = src
  monitor(true)
  markSource(file.name, 'btn-file')
}

async function playStream(kind) {
  await ensure()
  await ctx.resume()
  stopSources()
  try {
    stream = kind === 'mic'
      ? await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}, video: false})
      : await navigator.mediaDevices.getDisplayMedia({video: true, audio: true})
  } catch (err) {
    toast(kind === 'mic' ? 'Microphone was blocked' : 'Tab audio was blocked. In Chrome, share a tab and enable audio.')
    console.warn(err)
    return
  }
  if (!stream.getAudioTracks().length) {
    toast('That share had no audio track')
    for (const t of stream.getTracks()) t.stop()
    stream = null
    return
  }
  sourceNode = ctx.createMediaStreamSource(stream)
  sourceNode.connect(bus)
  monitor(false)
  markSource(kind === 'mic' ? 'Microphone' : 'Tab / system audio', kind === 'mic' ? 'btn-mic' : 'btn-tab')
}

function resting(t) {
  return {
    t, rms: 0, rmsDb: -90, aDb: -90, loudN: 0, fluxN: 0,
    centroid: 880, centroidN: 0.42, flatness: 0, flux: 0,
    bandsUnit: [0.12, 0.1, 0.1, 0.08, 0.08, 0.07, 0.06, 0.05],
    harmonic: 0, onset: false, bpm: 0, conf: 0, density: 0,
    chroma: new Float64Array(12),
    key: {name: 'A', tonic: 9, mode: 'major', clarity: 0, corr: 0},
    dynRange: 0, live: false,
    linear: {valence: 0.74, arousal: 0.32},
    mlp: {valence: 0.84, arousal: 0.34},
  }
}

function readFeatures(dt) {
  if (!analyser) return resting(performance.now() / 1000)
  if (!timeBuf.arr || timeBuf.arr.length !== analyser.fftSize) {
    timeBuf.arr = new Float32Array(analyser.fftSize)
    freqBuf.arr = new Float32Array(analyser.frequencyBinCount)
  }
  analyser.getFloatTimeDomainData(timeBuf.arr)
  analyser.getFloatFrequencyData(freqBuf.arr)
  const mag = freqBuf.arr
  // In-place conversion from dB to amplitude. getFloatFrequencyData refills it next frame.
  for (let i = 0; i < mag.length; i++) {
    const db = mag[i]
    mag[i] = db < -120 ? 0 : 10 ** (db / 20)
  }
  return engine.push(timeBuf.arr, mag, ctx.currentTime, dt)
}

// ---- ui -----------------------------------------------------------------------

let current = 'f'

function setApproach(id) {
  current = id
  for (const btn of document.querySelectorAll('.approach')) {
    btn.classList.toggle('on', btn.dataset.id === id)
  }
  const meta = APPROACHES.find(a => a.id === id)
  $('knob-title').textContent = meta.name
  $('approach-blurb').textContent = meta.blurb
  const row = $('knob-row')
  row.innerHTML = ''
  for (const def of KNOBS[id]) {
    const label = document.createElement('label')
    label.className = 'slider'
    const name = document.createElement('span')
    name.textContent = def.label
    const val = document.createElement('span')
    const fmt = v => def.unit ? `${Number(v).toFixed(def.step < 1 ? 2 : 0)} ${def.unit}` : Number(v).toFixed(2)
    val.textContent = fmt(knobValues[id][def.key])
    const input = document.createElement('input')
    input.type = 'range'
    input.min = def.min
    input.max = def.max
    input.step = def.step
    input.value = knobValues[id][def.key]
    input.setAttribute('aria-label', def.label)
    input.addEventListener('input', () => {
      knobValues[id][def.key] = Number(input.value)
      val.textContent = fmt(input.value)
    })
    label.append(name, val, input)
    row.append(label)
  }
  const note = $('essentia')
  if (id === 'g') {
    note.hidden = false
    if (!note.dataset.ready) {
      note.dataset.ready = '1'
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'ghost'
      btn.textContent = 'Probe Essentia.js CDN'
      btn.addEventListener('click', probeEssentia)
      note.before(btn)
      note.textContent = 'Running here: 8 inputs → 4 tanh units → valence & arousal. Under 1 KB, under 0.1 ms. Essentia.js + a DEAM head is the usual browser model and is intentionally not executed (AGPL-3.0, CC BY-NC-SA weights, ~5 MB, 3 s of audio per guess).'
    }
  } else {
    note.hidden = true
  }
}

async function probeEssentia() {
  const note = $('essentia')
  const url = 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia-wasm.web.wasm'
  note.hidden = false
  note.textContent = 'Checking the CDN…'
  const t0 = performance.now()
  try {
    const res = await fetch(url, {method: 'HEAD'})
    const len = res.headers.get('content-length')
    const ms = Math.round(performance.now() - t0)
    note.textContent = res.ok
      ? `CDN reachable in ${ms} ms${len ? `, wasm ${len} bytes` : ''}. Not downloaded into the audio graph. License: AGPL-3.0 for the library, CC BY-NC-SA 4.0 for the mood weights. The network on this page is the one driving the right-hand palette.`
      : `CDN answered ${res.status}. The in-page network is still the one running.`
  } catch (err) {
    note.textContent = `Could not reach the CDN (${err.message}). That does not change the recommendation: keep Essentia out of Psy-CAD and use the feature model.`
  }
}

function buildApproachButtons() {
  const host = $('approaches')
  for (const a of APPROACHES) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'approach'
    btn.dataset.id = a.id
    btn.innerHTML = `<span class="tag">${a.id}</span><span>${a.name}</span>`
    btn.addEventListener('click', () => setApproach(a.id))
    host.append(btn)
  }
}

function fmtSource(f) {
  const section = sample?.running ? ` · ${sample.section()} section` : ''
  const spin = reduceMotion ? 'spin slowed' : 'spin 0.18 rad/s, not listening'
  $('source-label').textContent = `${sourceName}${section} · ${spin}`
  if (!hearing && sourceName === 'Silent') $('source-label').textContent = `Silent · space plays the sample · ${spin}`
  return f
}

$('btn-sample').addEventListener('click', () => playSample().catch(err => toast(err.message)))
$('btn-file').addEventListener('click', () => $('file-input').click())
$('file-input').addEventListener('change', () => {
  const file = $('file-input').files[0]
  if (file) playFile(file).catch(err => toast(err.message))
})
$('btn-mic').addEventListener('click', () => playStream('mic'))
$('btn-tab').addEventListener('click', () => playStream('tab'))
$('lookahead').addEventListener('input', () => {
  $('lookahead-v').textContent = $('lookahead').value + ' ms'
  if (delayNode && hearing) delayNode.delayTime.value = Number($('lookahead').value) / 1000
})
$('volume').addEventListener('input', () => {
  $('volume-v').textContent = $('volume').value + '%'
  if (master) master.gain.value = Number($('volume').value) / 100
})
$('btn-cycle').addEventListener('click', () => {
  cycling = !cycling
  $('btn-cycle').classList.toggle('on', cycling)
  cycleTimer = 0
})
$('btn-check').addEventListener('click', runCheck)

window.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea')) return
  const map = {Digit1: 'a', Digit2: 'b', Digit3: 'c', Digit4: 'd', Digit5: 'e', Digit6: 'f', Digit7: 'g'}
  if (map[e.code]) setApproach(map[e.code])
  if (e.code === 'Space') {
    e.preventDefault()
    playSample().catch(err => toast(err.message))
  }
})

window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag') })
window.addEventListener('dragleave', () => document.body.classList.remove('drag'))
window.addEventListener('drop', e => {
  e.preventDefault()
  document.body.classList.remove('drag')
  const file = e.dataTransfer?.files?.[0]
  if (file) playFile(file).catch(err => toast(err.message))
})

async function runCheck() {
  const out = $('check-out')
  out.hidden = false
  out.textContent = 'Rendering four seconds of each section…'
  await new Promise(r => setTimeout(r, 40))
  const sr = 48000
  const lines = []
  const pass = (name, cond, extra = '') => lines.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
  const maj = renderSection('major', sr, 6)
  const min = renderSection('minor', sr, 4)
  const km = estimateKey(chromaFromSignal(maj.samples, sr))
  const kn = estimateKey(chromaFromSignal(min.samples, sr))
  pass('A major section', km.name === 'A' && km.mode === 'major', `${km.name} ${km.mode} clarity ${km.clarity.toFixed(3)}`)
  pass('A minor section', kn.name === 'A' && kn.mode === 'minor', `${kn.name} ${kn.mode} clarity ${kn.clarity.toFixed(3)}`)
  pass('peaks under full scale', maj.peak < 1 && min.peak < 1, maj.peak.toFixed(2))
  const calm = {loudN: 0.2, centroidN: 0.45, onsetN: 0.15, tempoN: 0.25, mode: 1, clarityN: 0.8, flatness: 0.08, fluxN: 0.12}
  const hot = {loudN: 0.9, centroidN: 0.6, onsetN: 0.92, tempoN: 0.9, mode: 0, clarityN: 0.2, flatness: 0.55, fluxN: 0.85}
  const a = linearMood(calm)
  const b = linearMood(hot)
  const c = mlpMood(calm)
  const d = mlpMood(hot)
  pass('valence drops when the mode goes minor and busy', a.valence > b.valence + 0.25, `${a.valence.toFixed(2)} → ${b.valence.toFixed(2)}`)
  pass('network arousal saturates on the busy input', d.arousal > 0.75 && c.arousal < 0.45, `${c.arousal.toFixed(2)} → ${d.arousal.toFixed(2)}`)
  const rgb = oklchToRgb(0.7, 0.16, 330)
  pass('OKLCH stays in gamut', rgb.every(v => v >= 0 && v <= 255))
  const spring = new Spring(2)
  for (let i = 0; i < 90; i++) spring.step(1, 1 / 60)
  pass('palette spring settles', Math.abs(spring.x - 1) < 0.05, spring.x.toFixed(3))
  const eng = createEngine(sr)
  const n = 4096
  const hop = 2048
  let lastF = null
  for (let i = 0; i + n <= maj.samples.length; i += hop) {
    const frame = maj.samples.subarray(i, i + n)
    lastF = eng.push(frame, magnitudeSpectrum(frame, n), (i + n) / sr, hop / sr)
  }
  pass('tempo locks on the sample', lastF.bpm > 100 && lastF.bpm < 120, lastF.bpm.toFixed(1) + ' BPM')
  pass('engine key agrees', lastF.key.name === 'A' && lastF.key.mode === 'major', lastF.key.name + ' ' + lastF.key.mode)
  out.textContent = lines.join('\n')
}

// ---- frame --------------------------------------------------------------------

const view = $('view')
let dpr = 1
let spin = 0
let last = performance.now()
const publicState = {features: null, approach: 'f', look: null}

function resize() {
  dpr = Math.min(2, devicePixelRatio || 1)
  view.width = Math.floor(innerWidth * dpr)
  view.height = Math.floor(innerHeight * dpr)
}

window.addEventListener('resize', resize)
resize()

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016)
  last = now
  spin += dt * (reduceMotion ? 0.06 : 0.18)
  if (cycling) {
    cycleTimer += dt
    if (cycleTimer > 4.5) {
      cycleTimer = 0
      const idx = APPROACHES.findIndex(a => a.id === current)
      setApproach(APPROACHES[(idx + 1) % APPROACHES.length].id)
    }
  }
  const f = fmtSource(readFeatures(dt))
  fluxHist.push(f.flux)
  if (fluxHist.length > 180) fluxHist.shift()
  const pose = {yaw: spin, pitch: 0.46 + Math.sin(spin * 0.35) * 0.05}
  const left = mapApproach('a', leftState, f, dt, {sensitivity: 1.35})
  const right = mapApproach(current, states[current], f, dt, knobValues[current])
  const ctx2 = view.getContext('2d')
  ctx2.setTransform(dpr, 0, 0, dpr, 0, 0)
  const w = innerWidth
  const h = innerHeight
  ctx2.fillStyle = '#07060f'
  ctx2.fillRect(0, 0, w, h)
  drawHalf(ctx2, {x: 0, y: 0, w: w / 2, h}, left, pose, 'a · raw bands', 'no envelope')
  const meta = APPROACHES.find(a => a.id === current)
  drawHalf(ctx2, {x: w / 2, y: 0, w: w / 2, h}, right, pose, `${current} · ${meta.name.toLowerCase()}`, 'right side listens')
  ctx2.fillStyle = 'rgba(255,255,255,.35)'
  ctx2.fillRect(w / 2 - 0.5, 0, 1, h)
  drawMeters(f, right)
  publicState.features = f
  publicState.approach = current
  publicState.look = right
  requestAnimationFrame(frame)
}

buildApproachButtons()
setApproach('f')
requestAnimationFrame(frame)
window.__reactivity = publicState
