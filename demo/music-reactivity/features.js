// Music features, smoothing, mood, and OKLCH color for the Psy-CAD reactivity demo.
// Pure functions: the browser demo and node selftest both import this file.
// Numbers marked RECOMMENDED are the ones docs/music-reactivity.md tells Psy-CAD to ship.

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
export const clamp01 = x => clamp(x, 0, 1)
export const lerp = (a, b, t) => a + (b - a) * t

export const RECOMMENDED = {
  // Glow / line intensity. Attack is fast enough to catch a kick, release slow enough not to flicker.
  glowAttack: 0.030,
  glowRelease: 0.280,
  bandAttack: 0.020,
  bandRelease: 0.180,
  // Running percentile window for gain-invariant loudness. Absolute Hz stays absolute.
  normWindow: 5,
  // Critically damped palette spring. ω = 0.28 settles in roughly twelve seconds.
  paletteOmega: 0.28,
  keyOmega: 0.22,
  // Joyful hue arc only: electric indigo → hot pink. Never brown, never grey.
  hueLo: 258,
  hueHi: 342,
  // Small nudges once a key has already chosen the base hue.
  valenceHueNudge: 12,
  centroidHueNudge: 8,
  minorCool: 14,
  chromaLo: 0.11,
  chromaHi: 0.17,
  // Background lightness stays in a dim band so a kick cannot flash the frame.
  bgLLo: 0.15,
  bgLHi: 0.22,
  // Optional beat halo. Under the WCAG 2.3.1 three-flash rule by rate and by size.
  pulseRelease: 0.220,
  pulseMinInterval: 0.450,
  pulseBloom: 0.06,
  lookahead: 0.040,
}

export const BAND_EDGES = [40, 80, 160, 320, 640, 1280, 2560, 5120, 16000]
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// Krumhansl & Kessler 1982 probe-tone profiles, C major / C minor, as used throughout MIR.
export const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
export const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

// Pitch-class → steps along the circle of fifths. Neighbors are a fifth apart.
const FIFTHS_POS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]

export function fifthsIndex(pc) {
  return FIFTHS_POS[((pc % 12) + 12) % 12]
}

export function keyHue(pc) {
  return fifthsIndex(pc) * 30
}

// IEC 61672 A-weighting, normalized so 1 kHz is 0 dB.
export function aWeightDb(freq) {
  const f = Math.max(1, freq)
  const f2 = f * f
  const f4 = f2 * f2
  const c1 = 12194.217 * 12194.217
  const c2 = 20.598997 * 20.598997
  const c3 = 107.65265 * 107.65265
  const c4 = 737.86223 * 737.86223
  const num = c1 * f4
  const den = (f2 + c2) * Math.sqrt((f2 + c3) * (f2 + c4)) * (f2 + c1)
  return 20 * Math.log10(num / den) - A_REF
}

const A_REF = (() => {
  const f = 1000
  const f2 = f * f
  const f4 = f2 * f2
  const c1 = 12194.217 * 12194.217
  const c2 = 20.598997 * 20.598997
  const c3 = 107.65265 * 107.65265
  const c4 = 737.86223 * 737.86223
  const num = c1 * f4
  const den = (f2 + c2) * Math.sqrt((f2 + c3) * (f2 + c4)) * (f2 + c1)
  return 20 * Math.log10(num / den)
})()

export function aWeightPower(freq) {
  return 10 ** (aWeightDb(freq) / 10)
}

// ITU-R BS.1770 K-weighting biquads (high shelf + high-pass). Coefficients follow
// the pyloudnorm / ITU design and are sample-rate independent via the bilinear transform.
export function designKWeight(sr) {
  return {
    shelf: biquadHighShelf(sr, 1681.974450955533, 0.7071752369554196, 3.999843853973347),
    hp: biquadHighPass(sr, 38.13547087602444, 0.5003270373238773),
  }
}

function biquadHighShelf(fs, f0, Q, gainDb) {
  const A = 10 ** (gainDb / 40)
  const w0 = 2 * Math.PI * f0 / fs
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * Q)
  const sqrtA = Math.sqrt(A)
  const b0 = A * ((A + 1) + (A - 1) * cos + 2 * sqrtA * alpha)
  const b1 = -2 * A * ((A - 1) + (A + 1) * cos)
  const b2 = A * ((A + 1) + (A - 1) * cos - 2 * sqrtA * alpha)
  const a0 = (A + 1) - (A - 1) * cos + 2 * sqrtA * alpha
  const a1 = 2 * ((A - 1) - (A + 1) * cos)
  const a2 = (A + 1) - (A - 1) * cos - 2 * sqrtA * alpha
  return normBiquad(b0, b1, b2, a0, a1, a2)
}

function biquadHighPass(fs, f0, Q) {
  const w0 = 2 * Math.PI * f0 / fs
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * Q)
  const b0 = (1 + cos) / 2
  const b1 = -(1 + cos)
  const b2 = (1 + cos) / 2
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  return normBiquad(b0, b1, b2, a0, a1, a2)
}

function normBiquad(b0, b1, b2, a0, a1, a2) {
  return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0}
}

function applyBiquad(x, c, s) {
  const y = c.b0 * x + c.b1 * s.x1 + c.b2 * s.x2 - c.a1 * s.y1 - c.a2 * s.y2
  s.x2 = s.x1
  s.x1 = x
  s.y2 = s.y1
  s.y1 = y
  return y
}

function emptyState() {
  return {x1: 0, x2: 0, y1: 0, y2: 0}
}

// Block K-weighted loudness. Skip the filter transient: call this with ≥ 0.4 s of audio.
// Live frames in the demo use A-weighting instead, because a sliding 4096-point window
// is too short for the 38 Hz high-pass to settle. Psy-CAD's AudioWorklet hop is the
// right place to run these biquads as streaming state.
export function kWeightedLoudness(samples, sr) {
  const {shelf, hp} = designKWeight(sr)
  const s1 = emptyState()
  const s2 = emptyState()
  const skip = Math.min(samples.length - 1, Math.floor(sr * 0.2))
  let acc = 0
  let n = 0
  for (let i = 0; i < samples.length; i++) {
    const y = applyBiquad(applyBiquad(samples[i], shelf, s1), hp, s2)
    if (i >= skip) {
      acc += y * y
      n++
    }
  }
  const mean = acc / Math.max(1, n)
  return -0.691 + 10 * Math.log10(mean + 1e-12)
}

export function rmsOf(samples) {
  let acc = 0
  for (let i = 0; i < samples.length; i++) acc += samples[i] * samples[i]
  return Math.sqrt(acc / Math.max(1, samples.length))
}

export function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len
    const wlenRe = Math.cos(ang)
    const wlenIm = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      const half = len >> 1
      for (let k = 0; k < half; k++) {
        const uRe = re[i + k]
        const uIm = im[i + k]
        const vRe = re[i + k + half] * wRe - im[i + k + half] * wIm
        const vIm = re[i + k + half] * wIm + im[i + k + half] * wRe
        re[i + k] = uRe + vRe
        im[i + k] = uIm + vIm
        re[i + k + half] = uRe - vRe
        im[i + k + half] = uIm - vIm
        const nwRe = wRe * wlenRe - wIm * wlenIm
        wIm = wRe * wlenIm + wIm * wlenRe
        wRe = nwRe
      }
    }
  }
}

export function magnitudeSpectrum(time, n = 4096) {
  const re = new Float32Array(n)
  const im = new Float32Array(n)
  const len = Math.min(n, time.length)
  for (let i = 0; i < len; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)))
    re[i] = time[i] * w
  }
  fft(re, im)
  const half = n >> 1
  const mag = new Float32Array(half)
  for (let k = 0; k < half; k++) mag[k] = Math.hypot(re[k], im[k]) / n
  return mag
}

function medianOf(src) {
  const a = Array.from(src).sort((x, y) => x - y)
  const n = a.length
  if (!n) return 0
  return n % 2 ? a[n >> 1] : 0.5 * (a[n / 2 - 1] + a[n / 2])
}

export function pearson(a, b) {
  const n = a.length
  let sa = 0
  let sb = 0
  for (let i = 0; i < n; i++) {
    sa += a[i]
    sb += b[i]
  }
  const ma = sa / n
  const mb = sb / n
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma
    const xb = b[i] - mb
    num += xa * xb
    da += xa * xa
    db += xb * xb
  }
  return num / Math.sqrt(da * db + 1e-12)
}

// Fixed dB window. This is the naive mapping: it flickers, and it depends on gain.
export function dbToUnit(power) {
  const db = 10 * Math.log10(power + 1e-12)
  return clamp01((db + 58) / 46)
}

export function frameSpectrum(mag, sr, nfft, prevMag) {
  const bins = mag.length
  const hz = sr / nfft
  let aPow = 0
  let uPow = 0
  let magSum = 0
  let centroidNum = 0
  let flatLog = 0
  let flatN = 0
  let flatLin = 0
  const bands = new Float64Array(BAND_EDGES.length - 1)
  const chroma = new Float64Array(12)
  let flux = 0
  let fluxDen = 0
  for (let k = 1; k < bins; k++) {
    const freq = k * hz
    const m = mag[k]
    const p = m * m
    const aw = aWeightPower(freq)
    aPow += p * aw
    uPow += p
    magSum += m
    centroidNum += freq * m
    if (p > 1e-16) {
      flatLog += Math.log(p)
      flatLin += p
      flatN++
    }
    if (prevMag) {
      const d = m - prevMag[k]
      if (d > 0) flux += d
      fluxDen += m
    }
    for (let b = 0; b < bands.length; b++) {
      if (freq >= BAND_EDGES[b] && freq < BAND_EDGES[b + 1]) bands[b] += p
    }
    // Skip the kick register. A bass sweep through every pitch class will
    // flatten chroma and pull the key estimate off the melody.
    if (freq >= 200 && freq <= 3500 && m > 0) {
      const midi = 69 + 12 * Math.log2(freq / 440)
      const pc = ((midi % 12) + 12) % 12
      const i0 = Math.floor(pc) % 12
      const frac = pc - Math.floor(pc)
      const w = m
      chroma[i0] += w * (1 - frac)
      chroma[(i0 + 1) % 12] += w * frac
    }
  }
  const centroid = magSum > 1e-12 ? centroidNum / magSum : 0
  const flatness = flatN > 8 ? Math.exp(flatLog / flatN) / (flatLin / flatN + 1e-12) : 0
  const bandsUnit = Array.from(bands, dbToUnit)
  return {
    aPow,
    uPow,
    centroid,
    flatness: clamp01(flatness),
    flux: flux / (fluxDen + 1e-8),
    bands,
    bandsUnit,
    chroma,
  }
}

export function estimateKey(chroma) {
  let best = {corr: -Infinity, tonic: 0, mode: 'major', name: 'C'}
  let second = -Infinity
  for (const mode of ['major', 'minor']) {
    const profile = mode === 'major' ? KK_MAJOR : KK_MINOR
    for (let tonic = 0; tonic < 12; tonic++) {
      const rotated = profile.map((_, i) => profile[(i - tonic + 12) % 12])
      const corr = pearson(chroma, rotated)
      if (corr > best.corr) {
        second = best.corr
        best = {corr, tonic, mode, name: NOTE_NAMES[tonic]}
      } else if (corr > second) {
        second = corr
      }
    }
  }
  best.clarity = best.corr - (Number.isFinite(second) ? second : 0)
  return best
}

export function chromaFromSignal(samples, sr, n = 4096) {
  const acc = new Float64Array(12)
  if (samples.length < n) return acc
  const hop = n >> 1
  let frames = 0
  for (let i = 0; i + n <= samples.length; i += hop) {
    const mag = magnitudeSpectrum(samples.subarray(i, i + n), n)
    const frame = frameSpectrum(mag, sr, n, null)
    for (let k = 0; k < 12; k++) acc[k] += frame.chroma[k]
    frames++
  }
  if (frames > 1) for (let k = 0; k < 12; k++) acc[k] /= frames
  return acc
}

// Hand-set 8→4→2 network. Inputs are all roughly 0..1:
// loud, centroid, onset density, tempo, mode, key clarity, flatness, flux.
// Hidden units: energy, rhythmic drive, major/clarity, harshness.
// Weights follow the Eerola 2009 grouping (activity vs valence). They are not a DEAM fit.
const MLP_W1 = [
  [2.2, 0.0, 0.4, 0.2, 0.0, 0.0, 0.0, 0.6],
  [0.2, 0.3, 1.8, 1.6, 0.0, 0.0, 0.2, 0.5],
  [0.0, 0.4, -0.2, 0.0, 2.4, 1.2, -0.8, 0.0],
  [0.3, -0.2, 1.0, 0.2, -1.5, -0.6, 1.6, 0.4],
]
const MLP_B1 = [-0.8, -1.0, -1.2, -0.4]
const MLP_W2 = [
  [0.2, -0.3, 1.8, -1.4],
  [1.3, 1.5, -0.2, 0.6],
]
const MLP_B2 = [0.1, -0.2]

function sigmoid(x) {
  if (x > 20) return 1
  if (x < -20) return 0
  return 1 / (1 + Math.exp(-x))
}

export function mlpMood(v) {
  const x = [v.loudN, v.centroidN, v.onsetN, v.tempoN, v.mode, v.clarityN, v.flatness, v.fluxN]
  const h = MLP_W1.map((row, j) => {
    let s = MLP_B1[j]
    for (let i = 0; i < 8; i++) s += row[i] * x[i]
    return Math.tanh(s)
  })
  const out = MLP_W2.map((row, j) => {
    let s = MLP_B2[j]
    for (let i = 0; i < h.length; i++) s += row[i] * h[i]
    return sigmoid(s)
  })
  return {valence: out[0], arousal: out[1], hidden: h}
}

export function linearMood(v) {
  const arousal = clamp01(
    0.28 * v.loudN + 0.22 * v.onsetN + 0.28 * v.tempoN + 0.22 * v.fluxN,
  )
  const valence = clamp01(
    0.42 * v.mode +
    0.22 * v.clarityN +
    0.16 * (1 - v.flatness) +
    0.20 * (0.35 + 0.65 * v.centroidN) -
    0.18 * Math.max(0, v.onsetN - 0.65),
  )
  return {valence, arousal}
}

export function centroidToUnit(hz) {
  if (!(hz > 1)) return 0.35
  const t = (Math.log(hz) - Math.log(180)) / (Math.log(4500) - Math.log(180))
  return clamp01(t)
}

export function tempoToUnit(bpm) {
  if (!(bpm > 0)) return 0.35
  return clamp01((bpm - 70) / 100)
}

// ---- smoothers -----------------------------------------------------------------

export class AREnv {
  constructor(attack = 0.025, release = 0.26) {
    this.attack = attack
    this.release = release
    this.y = 0
  }
  step(x, dt) {
    const tau = Math.max(0.001, x > this.y ? this.attack : this.release)
    const k = 1 - Math.exp(-dt / tau)
    this.y += (x - this.y) * k
    return this.y
  }
}

// Critically damped spring, closed form, stable at any dt. No overshoot.
export class Spring {
  constructor(omega = 0.4) {
    this.omega = omega
    this.x = 0
    this.v = 0
    this.ready = false
  }
  step(target, dt) {
    if (!this.ready || !Number.isFinite(this.x)) {
      this.x = target
      this.v = 0
      this.ready = true
      return this.x
    }
    const w = Math.max(0.01, this.omega)
    const e = Math.exp(-w * dt)
    const a = this.x - target
    const b = this.v + w * a
    this.x = target + (a + b * dt) * e
    this.v = (b - w * (a + b * dt)) * e
    return this.x
  }
  snap(target) {
    this.x = target
    this.v = 0
    this.ready = true
  }
}

export class HueSpring {
  constructor(omega = 0.35) {
    this.sin = new Spring(omega)
    this.cos = new Spring(omega)
  }
  set omega(w) {
    this.sin.omega = w
    this.cos.omega = w
  }
  get omega() {
    return this.sin.omega
  }
  step(hueDeg, dt) {
    const r = hueDeg * Math.PI / 180
    const s = this.sin.step(Math.sin(r), dt)
    const c = this.cos.step(Math.cos(r), dt)
    let deg = Math.atan2(s, c) * 180 / Math.PI
    if (deg < 0) deg += 360
    return deg
  }
}

export class RunningPercentile {
  constructor(seconds = 5) {
    this.seconds = seconds
    this.buf = []
  }
  push(t, x) {
    this.buf.push(t, x)
    const cutoff = t - this.seconds
    let drop = 0
    while (drop + 2 <= this.buf.length && this.buf[drop] < cutoff) drop += 2
    if (drop) this.buf.splice(0, drop)
  }
  percentile(p) {
    const n = this.buf.length >> 1
    if (n < 8) return null
    const xs = new Array(n)
    for (let i = 0; i < n; i++) xs[i] = this.buf[i * 2 + 1]
    xs.sort((a, b) => a - b)
    const idx = clamp(Math.floor(p * (n - 1)), 0, n - 1)
    return xs[idx]
  }
  // Map x through the recent p10–p90. If the window is flat (silence), sit near 0.
  norm(x) {
    const lo = this.percentile(0.10)
    const hi = this.percentile(0.90)
    if (lo == null) return clamp01((x + 50) / 40)
    if (hi - lo < 1.2) return x > lo + 0.4 ? 0.35 : 0
    return clamp01((x - lo) / (hi - lo))
  }
}

export class OnsetTracker {
  constructor() {
    this.hop = 1 / 60
    this.buf = new Float32Array(480)
    this.write = 0
    this.filled = 0
    this.nextT = null
    this.fluxHist = []
    this.lastOnset = -10
    this.onsetTimes = []
    this.bpm = 0
    this.conf = 0
    this.lastTempoAt = -10
  }
  push(t, flux) {
    if (this.nextT == null) this.nextT = t
    let guard = 0
    while (t + 1e-4 >= this.nextT && guard++ < 8) {
      this.buf[this.write] = flux
      this.write = (this.write + 1) % this.buf.length
      this.filled++
      this.nextT += this.hop
    }
    this.fluxHist.push(flux)
    if (this.fluxHist.length > 48) this.fluxHist.shift()
    const med = medianOf(this.fluxHist)
    const mean = this.fluxHist.reduce((s, v) => s + v, 0) / this.fluxHist.length
    const thresh = Math.max(0.035, med * 1.55 + 0.35 * mean)
    let onset = false
    if (this.fluxHist.length > 16 && flux > thresh && flux > this.fluxHist[this.fluxHist.length - 2] && t - this.lastOnset > 0.09) {
      onset = true
      this.lastOnset = t
      this.onsetTimes.push(t)
    }
    const cutoff = t - 4
    while (this.onsetTimes.length && this.onsetTimes[0] < cutoff) this.onsetTimes.shift()
    if (t - this.lastTempoAt > 0.45 && this.filled > 160) {
      this.lastTempoAt = t
      this.estimateTempo()
    }
    return {
      onset,
      bpm: this.bpm,
      conf: this.conf,
      density: this.onsetTimes.length / 4,
    }
  }
  estimateTempo() {
    const n = Math.min(this.filled, this.buf.length)
    const x = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const idx = (this.write - n + i + this.buf.length * 4) % this.buf.length
      x[i] = this.buf[idx]
    }
    let mean = 0
    for (let i = 0; i < n; i++) mean += x[i]
    mean /= n
    for (let i = 0; i < n; i++) x[i] -= mean
    const lagMin = Math.round((60 / 180) / this.hop)
    const lagMax = Math.round((60 / 70) / this.hop)
    let bestLag = lagMin
    let best = -Infinity
    let acc = 0
    let count = 0
    for (let lag = lagMin; lag <= lagMax; lag++) {
      let c = 0
      const m = n - lag
      for (let i = 0; i < m; i++) c += x[i] * x[i + lag]
      c /= m
      acc += c
      count++
      const bpm = 60 / (lag * this.hop)
      // Subtract a small penalty. Multiplying would reward negative correlations.
      const score = c - 0.08 * Math.abs(Math.log2(bpm / 108)) * (Math.abs(c) + 1e-4)
      if (score > best) {
        best = score
        bestLag = lag
      }
    }
    const bpm = 60 / (bestLag * this.hop)
    const avg = acc / Math.max(1, count)
    this.bpm = bpm
    this.conf = clamp01((best - avg) / (Math.abs(best) + Math.abs(avg) + 1e-6))
  }
}

// Horizontal-median harmonic/percussive proxy (Fitzgerald 2010, one axis only).
export class HarmonicProxy {
  constructor(frames = 9) {
    this.frames = frames
    this.hist = []
    this.ratio = 0
  }
  push(bandPower) {
    this.hist.push(bandPower)
    if (this.hist.length > this.frames) this.hist.shift()
    if (this.hist.length < 5) return this.ratio
    const n = bandPower.length
    const m = this.hist.length
    const col = new Float64Array(m)
    let eh = 0
    let ep = 0
    for (let i = 0; i < n; i++) {
      for (let t = 0; t < m; t++) col[t] = this.hist[t][i]
      const med = medianOf(col)
      eh += med
      ep += Math.abs(bandPower[i] - med)
    }
    this.ratio = eh / (eh + ep + 1e-9)
    return this.ratio
  }
}

export function createEngine(sr) {
  const onset = new OnsetTracker()
  const harmonic = new HarmonicProxy()
  const loudNorm = new RunningPercentile(RECOMMENDED.normWindow)
  const fluxNorm = new RunningPercentile(RECOMMENDED.normWindow)
  const chroma = new Float64Array(12)
  const loudHist = []
  let prevMag = null
  let heldKey = null
  return {
    loudNorm,
    push(timeOrNull, mag, t, dt) {
      const spec = frameSpectrum(mag, sr, mag.length * 2, prevMag)
      prevMag = new Float32Array(mag)
      const rms = timeOrNull ? rmsOf(timeOrNull) : 0
      const rmsDb = 20 * Math.log10(rms + 1e-12)
      // A-weight as a tilt on the waveform RMS. Dividing bin power by the FFT
      // length made this number sit 40 dB below the signal and it wasn't loudness.
      const tilt = spec.uPow > 1e-18 ? 10 * Math.log10((spec.aPow + 1e-18) / spec.uPow) : 0
      const aDb = timeOrNull ? rmsDb + tilt : 10 * Math.log10(spec.aPow + 1e-12)
      const decay = Math.exp(-Math.max(0, dt) / 2.2)
      for (let i = 0; i < 12; i++) chroma[i] = chroma[i] * decay + spec.chroma[i]
      const keyNow = estimateKey(chroma)
      if (!heldKey || keyNow.clarity > 0.035) heldKey = keyNow
      const o = onset.push(t, spec.flux)
      harmonic.push(spec.bands)
      loudNorm.seconds = RECOMMENDED.normWindow
      fluxNorm.seconds = RECOMMENDED.normWindow
      loudNorm.push(t, aDb)
      fluxNorm.push(t, spec.flux)
      loudHist.push(t, aDb)
      const cut = t - 8
      let drop = 0
      while (drop + 2 <= loudHist.length && loudHist[drop] < cut) drop += 2
      if (drop) loudHist.splice(0, drop)
      let dyn = 0
      if (loudHist.length >= 16) {
        const xs = []
        for (let i = 1; i < loudHist.length; i += 2) xs.push(loudHist[i])
        xs.sort((a, b) => a - b)
        const p10 = xs[Math.floor(0.10 * (xs.length - 1))]
        const p95 = xs[Math.floor(0.95 * (xs.length - 1))]
        dyn = Math.max(0, p95 - p10)
      }
      const loudN = loudNorm.norm(aDb)
      const fluxN = fluxNorm.norm(spec.flux)
      const moodVec = {
        loudN,
        centroidN: centroidToUnit(spec.centroid),
        onsetN: clamp01(o.density / 5),
        tempoN: tempoToUnit(o.bpm),
        mode: heldKey.mode === 'major' ? 1 : 0,
        clarityN: clamp01(heldKey.clarity / 0.18),
        flatness: spec.flatness,
        fluxN,
      }
      return {
        t,
        rms,
        rmsDb,
        aDb,
        loudN,
        fluxN,
        centroid: spec.centroid,
        centroidN: moodVec.centroidN,
        flatness: spec.flatness,
        flux: spec.flux,
        bandsUnit: spec.bandsUnit,
        harmonic: harmonic.ratio,
        onset: o.onset,
        bpm: o.bpm,
        conf: o.conf,
        density: o.density,
        chroma: Float64Array.from(chroma),
        key: heldKey,
        dynRange: dyn,
        linear: linearMood(moodVec),
        mlp: mlpMood(moodVec),
        moodVec,
        live: aDb > -55 || rms > 0.004,
      }
    },
  }
}

// ---- OKLCH (Ottosson 2020) ------------------------------------------------------

export function oklchToOklab(L, C, Hdeg) {
  const h = Hdeg * Math.PI / 180
  return {L, a: C * Math.cos(h), b: C * Math.sin(h)}
}

export function oklabToLinear(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b
  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  }
}

function linToSrgb(c) {
  const x = clamp01(c)
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055
}

export function oklchToRgb(L, C, H) {
  let c = Math.max(0, C)
  let lin = {r: 0, g: 0, b: 0}
  for (let i = 0; i < 14; i++) {
    const lab = oklchToOklab(L, c, H)
    lin = oklabToLinear(lab.L, lab.a, lab.b)
    const ok = lin.r >= -0.015 && lin.r <= 1.015 && lin.g >= -0.015 && lin.g <= 1.015 && lin.b >= -0.015 && lin.b <= 1.015
    if (ok) break
    c *= 0.88
  }
  return [
    Math.round(linToSrgb(lin.r) * 255),
    Math.round(linToSrgb(lin.g) * 255),
    Math.round(linToSrgb(lin.b) * 255),
  ]
}

export function rgbCss(rgb, alpha = 1) {
  if (alpha >= 1) return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}

export function oklchCss(L, C, H, alpha = 1) {
  return rgbCss(oklchToRgb(L, C, H), alpha)
}

// Integrated palette Psy-CAD should ship: key picks the hue, mood only nudges it,
// centroid cools or warms by a few degrees, arousal sets chroma, loudness is not a color.
export function shipPalette(key, linear, centroidN, minorCool = RECOMMENDED.minorCool) {
  let hue = keyHue(key.tonic)
  if (key.mode === 'minor') hue -= minorCool
  const nudge = (linear.valence - 0.5) * 2 * RECOMMENDED.valenceHueNudge
  const cool = (centroidN - 0.45) * RECOMMENDED.centroidHueNudge
  hue = (hue + nudge - cool) % 360
  if (hue < 0) hue += 360
  const chroma = lerp(RECOMMENDED.chromaLo, RECOMMENDED.chromaHi, clamp01(linear.arousal))
  const lineL = lerp(0.68, 0.78, clamp01(linear.arousal))
  const bgL = lerp(RECOMMENDED.bgLLo, RECOMMENDED.bgLHi, clamp01(linear.arousal * 0.5))
  return {hue, hue2: (hue + 150) % 360, chroma, lineL, bgL}
}
