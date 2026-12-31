// =====================================================================================
//  FEATURES — music features, mood and the joyful-arc colour engine.
//
//  Ported from the music-reactivity research branch (demo/music-reactivity/features.js,
//  docs/music-reactivity.md) and adapted for v3:
//    - one 4096-point spectrum per frame from the AnalyserNode (A-weighted loudness,
//      centroid, flatness, flux, 8 log bands, 110–4200 Hz chroma with harmonic
//      suppression → key with hysteresis and a graded major/minor score);
//    - onsets and tempo stay in the AudioWorklet, which owns the audio clock;
//    - mood (valence leads, arousal adds energy, the key adds a small signature) sets a
//      position u in [0, 1] across the mood range. Range 1 = the joyful OKLCH arc 258°
//      (electric indigo) → 342° (hot pink); the Mood range knob can widen it to the full
//      wheel. u is sprung and clamped, so a hue never takes the long way round.
//  Pure module: no DOM, no WebGL, so node can test it (tools/test-features.mjs).
// =====================================================================================

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
export const clamp01 = x => clamp(x, 0, 1)
export const lerp = (a, b, t) => a + (b - a) * t
const smooth01 = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t) }

export const ARC_LO = 258
export const ARC_HI = 342
export const ARC_SPAN = ARC_HI - ARC_LO
export const clampArc = h => clamp(h, ARC_LO, ARC_HI)
/** Mirror-fold any arc coordinate into [0, 1] (continuous, never wraps round the wheel). */
export const foldUnit = x => { const m = ((x % 2) + 2) % 2; return m > 1 ? 2 - m : m }
export const arcHue = u => ARC_LO + clamp01(u) * ARC_SPAN
export const arcUnit = h => (clampArc(h) - ARC_LO) / ARC_SPAN

export const RECOMMENDED = {
  glowAttack: 0.030,
  glowRelease: 0.280,
  bandAttack: 0.020,
  bandRelease: 0.180,
  normWindow: 5,
  // Critically damped springs (rad/s). Valence/arousal/chroma, then the hue position
  // follows them: a mood change crosses most of the arc in ~3–4 s, with no overshoot
  // and no flicker. (Was 0.28 / 0.22 chained: ~15–20 s, so colours barely moved.)
  paletteOmega: 1.6,
  hueOmega: 1.3,
  // Neon lines on black need more chroma than the research demo's UI swatches.
  chromaLo: 0.15,
  chromaHi: 0.22,
  pulseMinInterval: 0.450,
  // Silence rests on a sunny palette instead of dropping to grey.
  restValence: 0.74,
  restArousal: 0.32,
  restHue: 302,
}

// Chroma / key tracking (see FeatureEngine.push). Exported so tests can sweep them.
// Tuned on tools/test-synth.mjs styles (7 keys × major/minor × calm/energetic): 100% key,
// ~99% mode once ~12 s of music is heard. Key is a song-level property, so the chroma
// memory is long; the hue still moves within seconds through valence and arousal.
export const KEY_TUNING = {lo: 110, hi: 4200, pow: 1, tau: 12, margin: 0.01, hold: 1.2, sup: 0.9, supHi: 2000, tauFast: 2.5, novLo: 0.5, novHi: 0.85, minPitch: 1e-4}
const HARMONICS = [3, 5, 6]
// Absolute level range for arousal (A-weighted dBFS of the analysed signal).
const LEVEL_LO_DB = -42
const LEVEL_HI_DB = -16

export const BAND_EDGES = [40, 80, 160, 320, 640, 1280, 2560, 5120, 16000]
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
export const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
const FIFTHS_POS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]

export function fifthsIndex(pc) {
  return FIFTHS_POS[((pc % 12) + 12) % 12]
}

/**
 * Key → hue on the joyful arc. The circle of fifths is laid onto the arc with a cosine,
 * so neighbouring keys (a fifth apart) are close, the tritone is the far end, and the
 * mapping is continuous all the way round the circle without wrapping the hue.
 */
const KEY_LO = ARC_LO + 10
const KEY_HI = ARC_HI - 10
export function keyArcHue(pc) {
  const t = 0.5 - 0.5 * Math.cos(2 * Math.PI * fifthsIndex(pc) / 12)
  return lerp(KEY_LO, KEY_HI, t)
}

// ---- loudness weighting ---------------------------------------------------------------
const aRaw = f => {
  const f2 = f * f, f4 = f2 * f2
  const c1 = 12194.217 ** 2, c2 = 20.598997 ** 2, c3 = 107.65265 ** 2, c4 = 737.86223 ** 2
  return 20 * Math.log10((c1 * f4) / ((f2 + c2) * Math.sqrt((f2 + c3) * (f2 + c4)) * (f2 + c1)))
}
const A_REF = aRaw(1000)
/** IEC 61672 A-weighting in dB, 0 dB at 1 kHz. */
export function aWeightDb(freq) {
  return aRaw(Math.max(1, freq)) - A_REF
}

/** ITU-R BS.1770 K-weighting biquads (for offline checks; live frames use A-weighting). */
export function designKWeight(sr) {
  const shelf = (() => {
    const A = 10 ** (3.999843853973347 / 40), w0 = 2 * Math.PI * 1681.974450955533 / sr
    const cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * 0.7071752369554196), sA = Math.sqrt(A)
    return norm(A * ((A + 1) + (A - 1) * cos + 2 * sA * alpha), -2 * A * ((A - 1) + (A + 1) * cos),
      A * ((A + 1) + (A - 1) * cos - 2 * sA * alpha), (A + 1) - (A - 1) * cos + 2 * sA * alpha,
      2 * ((A - 1) - (A + 1) * cos), (A + 1) - (A - 1) * cos - 2 * sA * alpha)
  })()
  const hp = (() => {
    const w0 = 2 * Math.PI * 38.13547087602444 / sr, cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * 0.5003270373238773)
    return norm((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha)
  })()
  return {shelf, hp}
  function norm(b0, b1, b2, a0, a1, a2) { return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0} }
}

export function kWeightedLoudness(samples, sr) {
  const {shelf, hp} = designKWeight(sr)
  const s1 = {x1: 0, x2: 0, y1: 0, y2: 0}, s2 = {x1: 0, x2: 0, y1: 0, y2: 0}
  const bq = (x, c, s) => {
    const y = c.b0 * x + c.b1 * s.x1 + c.b2 * s.x2 - c.a1 * s.y1 - c.a2 * s.y2
    s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y
    return y
  }
  const skip = Math.min(samples.length - 1, Math.floor(sr * 0.2))
  let acc = 0, n = 0
  for (let i = 0; i < samples.length; i++) {
    const y = bq(bq(samples[i], shelf, s1), hp, s2)
    if (i >= skip) { acc += y * y; n++ }
  }
  return -0.691 + 10 * Math.log10(acc / Math.max(1, n) + 1e-12)
}

// ---- spectrum helpers (used by tests and offline analysis) ----------------------------
export function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
}

export function magnitudeSpectrum(time, n = 4096) {
  const re = new Float32Array(n), im = new Float32Array(n)
  const len = Math.min(n, time.length)
  for (let i = 0; i < len; i++) re[i] = time[i] * 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)))
  fft(re, im)
  const half = n >> 1, mag = new Float32Array(half)
  for (let k = 0; k < half; k++) mag[k] = Math.hypot(re[k], im[k]) / n
  return mag
}

export function rmsOf(samples) {
  let acc = 0
  for (let i = 0; i < samples.length; i++) acc += samples[i] * samples[i]
  return Math.sqrt(acc / Math.max(1, samples.length))
}

export function pearson(a, b) {
  const n = a.length
  let sa = 0, sb = 0
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i] }
  const ma = sa / n, mb = sb / n
  let num = 0, da = 0, db = 0
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y }
  return num / Math.sqrt(da * db + 1e-12)
}

const ROTATED = (() => {
  const out = []
  for (const mode of ['major', 'minor']) {
    const p = mode === 'major' ? KK_MAJOR : KK_MINOR
    for (let tonic = 0; tonic < 12; tonic++) out.push({mode, tonic, prof: p.map((_, i) => p[(i - tonic + 12) % 12])})
  }
  return out
})()

/** Krumhansl–Kessler key estimate with clarity = best − runner-up correlation. */
export function estimateKey(chroma) {
  let best = {corr: -Infinity, tonic: 0, mode: 'major', name: 'C'}, second = -Infinity
  for (const r of ROTATED) {
    const corr = pearson(chroma, r.prof)
    if (corr > best.corr) { second = best.corr; best = {corr, tonic: r.tonic, mode: r.mode, name: NOTE_NAMES[r.tonic]} }
    else if (corr > second) second = corr
  }
  best.clarity = best.corr - (Number.isFinite(second) ? second : 0)
  return best
}

/**
 * Graded mode in [0, 1]: best major vs best minor correlation. Relative keys (C / Am)
 * share notes, so ambiguous music sits near 0.5 instead of flipping between 0 and 1.
 */
export function modeScore(chroma) {
  let maj = -Infinity, min = -Infinity
  for (const r of ROTATED) {
    const c = pearson(chroma, r.prof)
    if (r.mode === 'major') maj = Math.max(maj, c); else min = Math.max(min, c)
  }
  return clamp01(0.5 + (maj - min) * 6)
}

/** Correlation of a chroma vector with one key profile (for key hysteresis). */
export function keyCorrelation(chroma, tonic, mode) {
  return pearson(chroma, ROTATED[(mode === 'minor' ? 12 : 0) + (((tonic % 12) + 12) % 12)].prof)
}

export function linearMood(v) {
  // Absolute level matters: the 5 s normalizer alone makes every song look mid-energy.
  const level = v.levelN ?? v.loudN
  // Real activity (level, onsets, flux) leads; the BPM number only nudges, because
  // trackers lock to double time on sparse music.
  const arousal = clamp01(0.32 * level + 0.06 * v.loudN + 0.30 * v.onsetN + 0.14 * v.tempoN + 0.18 * v.fluxN)
  const valence = clamp01(
    // Mode leads. Clarity only says how sure the key is (a clear minor key is not
    // happier), so it gets a small weight; brightness and tonal (non-noisy) sound add.
    0.50 * v.mode + 0.10 * v.clarityN + 0.16 * (1 - v.flatness) +
    0.24 * (0.35 + 0.65 * v.centroidN) - 0.18 * Math.max(0, v.onsetN - 0.65),
  )
  return {valence, arousal}
}

export function centroidToUnit(hz) {
  if (!(hz > 1)) return 0.35
  return clamp01((Math.log(hz) - Math.log(180)) / (Math.log(4500) - Math.log(180)))
}

/**
 * Tempo trackers often lock to double (or 2.5x) time on sparse music. If the actual
 * onset density is far below the claimed beat rate, fold the tempo down by octaves.
 */
export function foldTempo(bpm, onsetDensity) {
  let b = bpm
  if (!(b > 0)) return 0
  while (b >= 120 && onsetDensity < 0.6 * (b / 60)) b /= 2
  return b
}

export function tempoToUnit(bpm) {
  if (!(bpm > 0)) return 0.35
  return clamp01((bpm - 70) / 100)
}

// ---- smoothers ---------------------------------------------------------------------
export class AREnv {
  constructor(attack = 0.025, release = 0.26) { this.attack = attack; this.release = release; this.y = 0 }
  step(x, dt) {
    const tau = Math.max(0.001, x > this.y ? this.attack : this.release)
    this.y += (x - this.y) * (1 - Math.exp(-dt / tau))
    return this.y
  }
}

/** Critically damped spring, closed form, stable at any dt, no overshoot. */
export class Spring {
  constructor(omega = 0.4) { this.omega = omega; this.x = 0; this.v = 0; this.ready = false }
  step(target, dt) {
    if (!this.ready || !Number.isFinite(this.x)) { this.snap(target); return this.x }
    const w = Math.max(0.01, this.omega), e = Math.exp(-w * dt)
    const a = this.x - target, b = this.v + w * a
    this.x = target + (a + b * dt) * e
    this.v = (b - w * (a + b * dt)) * e
    return this.x
  }
  snap(target) { this.x = target; this.v = 0; this.ready = true }
}

/** p10–p90 normalizer over the last few seconds; flat windows (silence) sit near 0. */
export class RunningPercentile {
  constructor(seconds = 5) {
    this.seconds = seconds
    this.size(1024)
    this.i0 = 0; this.i1 = 0       // the window is [i0, i1) of t and x
    this.fresh = false             // sorted matches the window
  }
  size(cap) { this.t = new Float64Array(cap); this.x = new Float64Array(cap); this.sorted = new Float64Array(cap) }
  push(t, x) {
    if (this.i1 === this.t.length) {
      const {t: ot, x: ox, i0, i1} = this
      if (i1 - i0 > i1 / 2) this.size(i1 * 2)
      this.t.set(ot.subarray(i0, i1)); this.x.set(ox.subarray(i0, i1))
      this.i0 = 0; this.i1 = i1 - i0
    }
    this.t[this.i1] = t; this.x[this.i1++] = x
    this.fresh = false
    while (this.i0 < this.i1 && this.t[this.i0] < t - this.seconds) this.i0++
  }
  percentile(p) {
    const n = this.i1 - this.i0
    if (n < 8) return null
    if (!this.fresh) {
      this.sorted.set(this.x.subarray(this.i0, this.i1))
      this.sorted.subarray(0, n).sort()
      this.fresh = true
    }
    return this.sorted[clamp(Math.floor(p * (n - 1)), 0, n - 1)]
  }
  norm(x) {
    const lo = this.percentile(0.10), hi = this.percentile(0.90)
    if (lo == null) return clamp01((x + 50) / 40)
    if (hi - lo < 1.2) return x > lo + 0.4 ? 0.35 : 0
    return clamp01((x - lo) / (hi - lo))
  }
}

// ---- live feature engine (one 4096-point spectrum per frame) ---------------------------
/**
 * Push one magnitude spectrum (linear, mag.length = nfft / 2) and the matching time-domain
 * window. Tables (A-weight per bin, band per bin, pitch class per bin) are built once.
 * Tempo and onset density come from the AudioWorklet so there is one beat clock.
 */
export class FeatureEngine {
  constructor(sr, nfft = 4096) {
    this.sr = sr
    this.nfft = nfft
    const bins = nfft >> 1
    const hz = sr / nfft
    this.aw = new Float32Array(bins)
    this.band = new Int8Array(bins).fill(-1)
    this.pc0 = new Int8Array(bins).fill(-1)
    this.pcFrac = new Float32Array(bins)
    for (let k = 1; k < bins; k++) {
      const f = k * hz
      this.aw[k] = 10 ** (aWeightDb(f) / 10)
      for (let b = 0; b < BAND_EDGES.length - 1; b++) if (f >= BAND_EDGES[b] && f < BAND_EDGES[b + 1]) this.band[k] = b
      // Chroma: C3..~C8 minus the kick register (a sweeping kick flattens every pitch
      // class). Bass roots from ~110 Hz count: they carry most of the tonic evidence.
      if (f >= KEY_TUNING.lo && f <= KEY_TUNING.hi) {
        const pc = (((69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12
        this.pc0[k] = Math.floor(pc) % 12
        this.pcFrac[k] = pc - Math.floor(pc)
      }
    }
    this.prev = new Float32Array(bins)
    this.hasPrev = false
    this.chroma = new Float64Array(12)
    this.frameChroma = new Float64Array(12)
    this.chromaShort = new Float64Array(12)
    this.novelty = 0
    this.bandPow = new Float64Array(8)
    this.bandLo = new Float64Array(8).fill(-60)
    this.bandHi = new Float64Array(8).fill(-20)
    this.bandsN = new Float32Array(8)
    this.loudNorm = new RunningPercentile(RECOMMENDED.normWindow)
    this.fluxNorm = new RunningPercentile(RECOMMENDED.normWindow)
    this.heldKey = null
    this.candKey = null
    this.candTime = 0
    // Own onset detector for arousal (see onsetStep): flux history + onset times.
    this.fluxHist = new Float64Array(90)
    this.fluxSort = new Float64Array(90)
    this.onsetTimes = []
    this.lastOnset = -1e9
    this.prevFluxV = 0
    this.frames = 0
    this.out = null
  }

  /**
   * Chroma with harmonic suppression. Every note's 3rd and 6th harmonics land on the
   * fifth above and its 5th harmonic on the major third, which pulled the key estimate
   * one fifth sharp (C major read as G, D as A). Walk spectral peaks from low to high
   * and subtract their expected odd-pc harmonics (amplitude ~ 1/h) from a working copy
   * before folding it into pitch classes. Octave harmonics (2, 4) share the pitch class
   * and are left alone.
   */
  accumulateChroma(mag, bins, hz) {
    const hm = this.hm || (this.hm = new Float32Array(mag.length))
    hm.set(mag.subarray ? mag.subarray(0, hm.length) : mag)
    const kLo = Math.max(2, Math.floor(55 / hz)), kHi = Math.min(bins - 3, Math.ceil(KEY_TUNING.supHi / hz))
    const c = KEY_TUNING.sup
    if (c > 0) {
      for (let k = kLo; k <= kHi; k++) {
        const m = hm[k]
        if (m < 1e-7 || m < hm[k - 1] || m < hm[k + 1]) continue
        // Parabolic peak position for an accurate harmonic location.
        const den = hm[k - 1] - 2 * m + hm[k + 1]
        const kp = k + (Math.abs(den) > 1e-12 ? 0.5 * (hm[k - 1] - hm[k + 1]) / den : 0)
        for (const h of HARMONICS) {
          const hk = Math.round(h * kp)
          if (hk + 2 >= bins) break
          const sc = c / h
          for (let d = -2; d <= 2; d++) {
            const v = hm[hk + d] - sc * mag[k + d]
            hm[hk + d] = v > 0 ? v : 0
          }
        }
      }
    }
    let sum = 0
    for (let k = 1; k < bins; k++) {
      const pc = this.pc0[k], m = hm[k]
      if (pc < 0 || !(m > 0)) continue
      const fr = this.pcFrac[k], w = m ** KEY_TUNING.pow
      this.frameChroma[pc] += w * (1 - fr)
      this.frameChroma[(pc + 1) % 12] += w * fr
      sum += w
    }
    // One equal vote per tonal frame: loud and quiet songs count the same, so a quiet
    // song after a loud one takes over the key memory as fast as the reverse. Frames
    // with no real pitch content (silence, dither) do not vote at all.
    const f = sum > KEY_TUNING.minPitch ? 1 / sum : 0
    for (let i = 0; i < 12; i++) this.frameChroma[i] *= f
  }

  /**
   * Onsets from the 4096-point spectral flux: rising edge over an adaptive threshold
   * (median of the last ~1.5 s × 1.6 + floor), at least 90 ms apart, and not in
   * silence. Returns onsets per second over the last 4 s.
   */
  onsetStep(fluxV, t, rms) {
    // Median of the last 90 frames; the order inside the ring does not matter for it.
    this.fluxHist[this.frames++ % 90] = fluxV
    const n = Math.min(this.frames, 90), sorted = n < 90 ? this.fluxSort.subarray(0, n) : this.fluxSort
    for (let i = 0; i < n; i++) sorted[i] = this.fluxHist[i]
    const med = sorted.sort()[n >> 1]
    const th = med * 1.6 + 0.04
    if (rms > 0.003 && fluxV > th && this.prevFluxV <= th && t - this.lastOnset > 0.09) {
      this.lastOnset = t
      this.onsetTimes.push(t)
    }
    this.prevFluxV = fluxV
    while (this.onsetTimes.length && this.onsetTimes[0] < t - 4) this.onsetTimes.shift()
    return this.onsetTimes.length / 4
  }

  push(mag, time, t, dt, {bpm = 0, onsetDensity = 0, gainDb = 0, sound = true, calibrated = true} = {}) {
    const bins = Math.min(mag.length, this.aw.length)
    const hz = this.sr / this.nfft
    let aPow = 0, uPow = 0, magSum = 0, cNum = 0, flatLog = 0, flatLin = 0, flatN = 0, flux = 0, fluxDen = 0
    this.bandPow.fill(0)
    this.frameChroma.fill(0)
    for (let k = 1; k < bins; k++) {
      const m = mag[k], p = m * m
      aPow += p * this.aw[k]
      uPow += p
      magSum += m
      cNum += k * hz * m
      if (p > 1e-16) { flatLog += Math.log(p); flatLin += p; flatN++ }
      if (this.hasPrev) { const d = m - this.prev[k]; if (d > 0) flux += d; fluxDen += m }
      this.prev[k] = m
      const b = this.band[k]
      if (b >= 0) this.bandPow[b] += p
    }
    this.hasPrev = true
    this.accumulateChroma(mag, bins, hz)
    const centroid = magSum > 1e-12 ? cNum / magSum : 0
    const flatness = flatN > 8 ? clamp01(Math.exp(flatLog / flatN) / (flatLin / flatN + 1e-12)) : 0
    const fluxV = flux / (fluxDen + 1e-8)
    const rms = time ? rmsOf(time) : 0
    const ownDensity = this.onsetStep(fluxV, t, time ? rms : 1)
    const rmsDb = 20 * Math.log10(rms + 1e-12)
    // A-weighting as a tilt on the waveform RMS (bin power alone is not loudness).
    const tilt = uPow > 1e-18 ? 10 * Math.log10((aPow + 1e-18) / uPow) : 0
    const aDb = time ? rmsDb + tilt : 10 * Math.log10(aPow + 1e-12)

    // Key: chroma integrated over ~5 s (a whole chord progression, not the current
    // chord), then hysteresis: a new key must beat the held key's correlation on the
    // same chroma for KEY_HOLD seconds before it takes over. Stops chord-by-chord flips
    // between relatives (C / Am / G / Em) that made mode and valence jitter.
    // Novelty: when the last ~2.5 s no longer resemble the long memory (a new song or a
    // real modulation), the long memory forgets faster so the key catches up quickly.
    const dShort = Math.exp(-Math.max(0, dt) / 2.5)
    for (let i = 0; i < 12; i++) this.chromaShort[i] = this.chromaShort[i] * dShort + this.frameChroma[i]
    const sim = pearson(this.chromaShort, this.chroma)
    const novelty = Number.isFinite(sim) ? 1 - smooth01(KEY_TUNING.novLo, KEY_TUNING.novHi, sim) : 0
    this.novelty += (novelty - this.novelty) * (1 - Math.exp(-Math.max(0, dt) / 1.0))
    const tau = lerp(KEY_TUNING.tau, KEY_TUNING.tauFast, this.novelty)
    const decay = Math.exp(-Math.max(0, dt) / tau)
    for (let i = 0; i < 12; i++) this.chroma[i] = this.chroma[i] * decay + this.frameChroma[i]
    const keyNow = estimateKey(this.chroma)
    if (!this.heldKey) this.heldKey = keyNow
    else if (keyNow.tonic === this.heldKey.tonic && keyNow.mode === this.heldKey.mode) {
      this.heldKey = keyNow
      this.candKey = null; this.candTime = 0
    } else {
      const heldCorr = keyCorrelation(this.chroma, this.heldKey.tonic, this.heldKey.mode)
      const same = this.candKey && this.candKey.tonic === keyNow.tonic && this.candKey.mode === keyNow.mode
      // During novelty (a new song) the margin shrinks so the new key can take over.
      if (keyNow.corr > heldCorr + KEY_TUNING.margin * (1 - 0.8 * this.novelty)) {
        this.candTime = same ? this.candTime + dt : dt
        this.candKey = keyNow
        if (this.candTime >= KEY_TUNING.hold) { this.heldKey = keyNow; this.candKey = null; this.candTime = 0 }
      } else {
        this.candTime = Math.max(0, this.candTime - dt)
        this.heldKey = {...this.heldKey, corr: heldCorr}
      }
    }

    // The input gain (src/normalize.js) is taken off, so a moving gain is not a change of loudness.
    this.loudNorm.push(t, aDb - gainDb)
    this.fluxNorm.push(t, fluxV)
    const loudN = this.loudNorm.norm(aDb - gainDb)
    const fluxN = this.fluxNorm.norm(fluxV)

    // Per-band level: slow floor / ceiling trackers in dB (cheap adaptive normalizer).
    for (let b = 0; b < 8; b++) {
      const db = 10 * Math.log10(this.bandPow[b] + 1e-14)
      this.bandHi[b] = Math.max(db, this.bandHi[b] - dt * 3.0)
      this.bandLo[b] = Math.min(db, this.bandLo[b] + dt * 1.5)
      const span = Math.max(6, this.bandHi[b] - this.bandLo[b])
      this.bandsN[b] = clamp01((db - this.bandLo[b]) / span)
    }

    // Onset density: this engine's own detector once it has ~2 s of history; the
    // caller's value only before that. (The worklet's 2.7 ms band-flux onsets fire on
    // sustained notes, which made every song look maximally busy.)
    const density = this.frames > 120 ? ownDensity : onsetDensity
    const key = this.heldKey
    // Absolute A-weighted level (not the 5 s normalizer): energetic music is louder.
    // A microphone's own level only says how far away it stands, so there the gain counts.
    const levelN = clamp01((aDb - (calibrated ? gainDb : 0) - LEVEL_LO_DB) / (LEVEL_HI_DB - LEVEL_LO_DB))
    const moodVec = {
      loudN,
      levelN,
      centroidN: centroidToUnit(centroid),
      onsetN: clamp01(density / 5),
      tempoN: tempoToUnit(foldTempo(bpm, density)),
      // Half the stable (hysteresis) key's mode, half the graded major-vs-minor score:
      // clear keys get a clear answer, ambiguous relatives drift toward the middle.
      mode: 0.5 * (key.mode === 'major' ? 1 : 0) + 0.5 * modeScore(this.chroma),
      clarityN: clamp01(key.clarity / 0.18),
      flatness,
      fluxN,
    }
    const mood = linearMood(moodVec)
    this.out = {
      t, rms, rmsDb, aDb, gainDb, loudN, levelN, fluxN, flux: fluxV, centroid, centroidN: moodVec.centroidN, flatness,
      // Energy above 2.5 kHz (hats, noise risers), for the Club section detector.
      highDb: 10 * Math.log10(this.bandPow[6] + this.bandPow[7] + 1e-14),
      bands: this.bandsN, key, onsetDensity: density, valence: mood.valence, arousal: mood.arousal, moodVec,
      live: sound && (aDb > -55 || rms > 0.004),
    }
    return this.out
  }
}

// ---- mood director: features → smoothed hue position, colour + levels -----------------
// Hues are handled as a position u in [0, 1] across the mood range: u = 0 is the cool
// end (deep electric indigo at the default range), u = 1 the warm end (hot pink). Mood
// range 1 = Nejc's joyful arc 258°–342°; larger values widen the span symmetrically
// around 300° up to the full wheel. Everything interpolates in u, never in raw degrees,
// so a hue can never take the long way round the wheel.
export const RANGE_CENTER = (ARC_LO + ARC_HI) / 2
export const RANGE_MAX = 360 / ARC_SPAN
export const rangeSpan = range => ARC_SPAN * clamp(range ?? 1, 0.25, RANGE_MAX)
/** Position u (0..1, clamped) → hue in degrees for a mood range (may exceed 360°). */
export const rangeHue = (u, range = 1) => RANGE_CENTER + (clamp01(u) - 0.5) * rangeSpan(range)
/** Hue in degrees → position u (0..1, clamped) for a mood range. */
export const rangeUnit = (h, range = 1) => clamp01((h - RANGE_CENTER) / rangeSpan(range) + 0.5)

// How far the mood moves along the range. Valence (major/minor, clarity, brightness)
// leads; arousal (level, onsets, tempo, flux) adds energy; the key adds a small
// signature so two songs in the same mood still differ a little; minor cools.
export const MOOD_MAP = {
  valence: 0.62, arousal: 0.38, pivot: 0.5, gain: 1.85, keySpread: 0.07, minorCool: 0.08,
}

/** Target position u on the mood range for a key, valence and arousal. */
export function moodTargetUnit(key, valence, arousal) {
  const m = MOOD_MAP
  let u = 0.5 + m.gain * (m.valence * valence + m.arousal * arousal - m.pivot)
  if (key) {
    u += m.keySpread * Math.sin(2 * Math.PI * fifthsIndex(key.tonic) / 12)
    if (key.mode === 'minor') u -= m.minorCool
  }
  return clamp01(u)
}

/** Target hue (degrees) for the default range; kept for diagnostics and tests. */
export function moodTargetHue(key, valence, arousal = 0.5, range = 1) {
  return rangeHue(moodTargetUnit(key, valence, arousal), range)
}

const REST_U = rangeUnit(RECOMMENDED.restHue)

export class MoodDirector {
  constructor() {
    this.u = new Spring(RECOMMENDED.paletteOmega)
    this.chroma = new Spring(RECOMMENDED.paletteOmega)
    this.valence = new Spring(RECOMMENDED.paletteOmega)
    this.arousal = new Spring(RECOMMENDED.paletteOmega)
    this.level = new AREnv(RECOMMENDED.glowAttack, RECOMMENDED.glowRelease)
    this.bandEnv = [0, 1, 2].map(() => new AREnv(RECOMMENDED.bandAttack, RECOMMENDED.bandRelease))
    this.live = 0
    this.idle = 0
    this.key = null
    this.state = {
      u: REST_U, hue: RECOMMENDED.restHue, range: 1,
      chroma: lerp(RECOMMENDED.chromaLo, RECOMMENDED.chromaHi, RECOMMENDED.restArousal),
      valence: RECOMMENDED.restValence, arousal: RECOMMENDED.restArousal,
      level: 0, bands: [0.5, 0.5, 0.5], live: 0, key: null, targetU: REST_U, targetHue: RECOMMENDED.restHue,
    }
  }

  /**
   * feat: FeatureEngine output or null (silent). opts.drive: 0..1 smoothed liveness from
   * the audio engine; opts.amount: how far music may move the palette (0 = rest palette);
   * opts.speed: palette spring speed; opts.drift: idle wander; opts.range: mood range
   * (1 = joyful arc 258°–342°).
   */
  step(feat, dt, {drive = 0, amount = 1, speed = 1, drift = 0.22, range = 1} = {}) {
    dt = clamp(dt, 0, 0.5)
    const sp = clamp(speed, 0.1, 4)
    this.u.omega = RECOMMENDED.hueOmega * sp
    this.chroma.omega = this.valence.omega = this.arousal.omega = RECOMMENDED.paletteOmega * sp
    const liveTarget = feat && feat.live ? clamp01(drive) : 0
    this.live += (liveTarget - this.live) * (1 - Math.exp(-dt / (liveTarget > this.live ? 0.5 : 1.4)))
    const w = this.live * clamp01(amount)

    // Idle wander: a slow ping-pong around the rest position (never wraps).
    this.idle += dt * 0.05 * (0.25 + clamp(drift, 0, 2))
    const restU = clamp01(REST_U + 0.28 * Math.sin(this.idle))

    let val = RECOMMENDED.restValence, aro = RECOMMENDED.restArousal
    if (feat) {
      if (feat.key) this.key = feat.key
      val = feat.valence
      aro = feat.arousal
    }
    // Valence/arousal are sprung first, so the hue follows the smoothed mood (no
    // frame-to-frame jitter from a single noisy spectrum).
    const valence = clamp01(this.valence.step(lerp(RECOMMENDED.restValence, val, w), dt))
    const arousal = clamp01(this.arousal.step(lerp(RECOMMENDED.restArousal, aro, w), dt))
    const musicU = feat ? moodTargetUnit(this.key, valence, arousal) : restU
    const targetU = clamp01(lerp(restU, musicU, w))
    const u = clamp01(this.u.step(targetU, dt))
    const chroma = clamp(this.chroma.step(lerp(RECOMMENDED.chromaLo, RECOMMENDED.chromaHi, arousal), dt), RECOMMENDED.chromaLo * 0.9, RECOMMENDED.chromaHi)

    // Continuous loudness envelope (attack 30 ms, release 280 ms). No gate.
    const level = this.level.step(feat ? feat.loudN * this.live : 0, dt)
    const b = feat ? feat.bands : null
    const s = this.state
    for (let i = 0; i < 3; i++) {
      const g = !b ? 0.5 : i === 0 ? (b[0] + b[1] + b[2]) / 3 : i === 1 ? (b[3] + b[4] + b[5]) / 3 : (b[6] + b[7]) / 2
      s.bands[i] = this.bandEnv[i].step(lerp(0.5, g, this.live), dt)
    }
    s.u = u; s.range = clamp(range, 0.25, RANGE_MAX); s.hue = rangeHue(u, s.range)
    s.chroma = chroma; s.valence = valence; s.arousal = arousal
    s.level = level; s.live = this.live; s.key = this.key
    s.targetU = targetU; s.targetHue = rangeHue(targetU, s.range)
    return s
  }
}

// ---- OKLCH (Ottosson 2020) ---------------------------------------------------------
export function oklabToLinear(L, a, b, out = [0, 0, 0]) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  return out
}
const linToSrgb = c => { const x = clamp01(c); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055 }

const inGamut = v => v >= -0.002 && v <= 1.002

/** OKLCH → sRGB floats in [0, 1]; chroma is reduced until the colour is in gamut. */
export function oklchToRgbF(L, C, H, out = [0, 0, 0]) {
  let c = Math.max(0, C)
  const h = H * Math.PI / 180
  for (let i = 0; i < 16; i++) {
    oklabToLinear(L, c * Math.cos(h), c * Math.sin(h), out)
    if (inGamut(out[0]) && inGamut(out[1]) && inGamut(out[2])) break
    c *= 0.9
  }
  for (let i = 0; i < 3; i++) out[i] = linToSrgb(out[i])
  return out
}

export function oklchToRgb(L, C, H) {
  return oklchToRgbF(L, C, H).map(v => Math.round(v * 255))
}

/** sRGB [0..1] → OKLCH hue in degrees (for tests and diagnostics). */
export function rgbHue(rgb) {
  const lin = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2])
  const m = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2])
  const s = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2])
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  const hdeg = Math.atan2(b, a) * 180 / Math.PI
  return {hue: hdeg < 0 ? hdeg + 360 : hdeg, chroma: Math.hypot(a, b)}
}

// The six shader colour roles, as offsets (in u) from the mood position. The spread is
// deliberately narrow: the whole palette moves with the mood, so calm passages are
// truly indigo and bright ones truly pink. (A ±0.5 spread put indigo and pink in every
// palette, and additive light mixed them back to purple whatever the music.) Folding
// (not wrapping) keeps every role inside the range; indigo sits a little darker than
// pink, as it does in nature, so neither end clips.
const ROLE_OFFSETS = [
  {du: -0.08, L: 0.00, c: 1.00},   // topA   primary
  {du: +0.07, L: +0.03, c: 1.05},  // topB   primary, warm side
  {du: -0.15, L: -0.04, c: 1.00},  // botA   cool side
  {du: +0.13, L: +0.02, c: 1.00},  // botB
  {du: -0.03, L: -0.02, c: 0.95},  // inA    inner layers
  {du: +0.17, L: +0.06, c: 1.10},  // via / accent, warm side
]

/** Six role colours (sRGB 0..1) around `hue` on the mood range (1 = joyful arc). */
export function moodColors(hue, chroma, arousal = 0.32, out = null, range = 1) {
  const u = rangeUnit(hue, range)
  const res = out || ROLE_OFFSETS.map(() => [0, 0, 0])
  for (let i = 0; i < ROLE_OFFSETS.length; i++) {
    const r = ROLE_OFFSETS[i]
    const ui = foldUnit(u + r.du)
    const L = 0.60 + 0.12 * ui + r.L + 0.04 * arousal
    oklchToRgbF(clamp(L, 0.45, 0.86), chroma * r.c, rangeHue(ui, range), res[i])
  }
  return res
}

/** One extra colour at an offset (in u) from `hue` (trail tint, fringe ends). */
export function arcColor(hue, du, chroma, L = 0.68, range = 1, out = [0, 0, 0]) {
  const ui = foldUnit(rangeUnit(hue, range) + du)
  return oklchToRgbF(L, chroma, rangeHue(ui, range), out)
}
