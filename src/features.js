// =====================================================================================
//  FEATURES — music features, mood and the joyful-arc colour engine.
//
//  Ported from the music-reactivity research branch (demo/music-reactivity/features.js,
//  docs/music-reactivity.md) and adapted for v3:
//    - one 4096-point spectrum per frame from the AnalyserNode (A-weighted loudness,
//      centroid, flatness, flux, 8 log bands, 200–3500 Hz chroma → key and mode);
//    - onsets and tempo stay in the AudioWorklet, which owns the audio clock;
//    - every hue lives on the joyful OKLCH arc 258° (electric indigo) → 342° (hot pink).
//      Keys are spread along that arc instead of round the full wheel, hue is sprung
//      linearly (the arc never crosses 0°, so nothing can take the long way round),
//      and every target and output is clamped to the arc.
//  Pure module: no DOM, no WebGL, so node can test it (tools/test-features.mjs).
// =====================================================================================

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
export const clamp01 = x => clamp(x, 0, 1)
export const lerp = (a, b, t) => a + (b - a) * t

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
  paletteOmega: 0.28,
  keyOmega: 0.22,
  valenceHueNudge: 12,
  centroidHueNudge: 8,
  minorCool: 14,
  // Neon lines on black need more chroma than the research demo's UI swatches.
  chromaLo: 0.15,
  chromaHi: 0.22,
  pulseMinInterval: 0.450,
  // Silence rests on a sunny palette instead of dropping to grey.
  restValence: 0.74,
  restArousal: 0.32,
  restHue: 302,
}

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

export function linearMood(v) {
  const arousal = clamp01(0.28 * v.loudN + 0.22 * v.onsetN + 0.28 * v.tempoN + 0.22 * v.fluxN)
  const valence = clamp01(
    0.42 * v.mode + 0.22 * v.clarityN + 0.16 * (1 - v.flatness) +
    0.20 * (0.35 + 0.65 * v.centroidN) - 0.18 * Math.max(0, v.onsetN - 0.65),
  )
  return {valence, arousal}
}

export function centroidToUnit(hz) {
  if (!(hz > 1)) return 0.35
  return clamp01((Math.log(hz) - Math.log(180)) / (Math.log(4500) - Math.log(180)))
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
  constructor(seconds = 5) { this.seconds = seconds; this.t = []; this.x = []; this.sorted = null }
  push(t, x) {
    this.t.push(t); this.x.push(x); this.sorted = null
    let drop = 0
    while (drop < this.t.length && this.t[drop] < t - this.seconds) drop++
    if (drop) { this.t.splice(0, drop); this.x.splice(0, drop) }
  }
  percentile(p) {
    const n = this.x.length
    if (n < 8) return null
    if (!this.sorted) this.sorted = this.x.slice().sort((a, b) => a - b)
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
      // Chroma skips the kick register (a sweeping kick flattens every pitch class).
      if (f >= 200 && f <= 3500) {
        const pc = (((69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12
        this.pc0[k] = Math.floor(pc) % 12
        this.pcFrac[k] = pc - Math.floor(pc)
      }
    }
    this.prev = new Float32Array(bins)
    this.hasPrev = false
    this.chroma = new Float64Array(12)
    this.frameChroma = new Float64Array(12)
    this.bandPow = new Float64Array(8)
    this.bandLo = new Float64Array(8).fill(-60)
    this.bandHi = new Float64Array(8).fill(-20)
    this.bandsN = new Float32Array(8)
    this.loudNorm = new RunningPercentile(RECOMMENDED.normWindow)
    this.fluxNorm = new RunningPercentile(RECOMMENDED.normWindow)
    this.heldKey = null
    this.out = null
  }

  push(mag, time, t, dt, {bpm = 0, onsetDensity = 0} = {}) {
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
      const pc = this.pc0[k]
      if (pc >= 0 && m > 0) {
        const fr = this.pcFrac[k]
        this.frameChroma[pc] += m * (1 - fr)
        this.frameChroma[(pc + 1) % 12] += m * fr
      }
    }
    this.hasPrev = true
    const centroid = magSum > 1e-12 ? cNum / magSum : 0
    const flatness = flatN > 8 ? clamp01(Math.exp(flatLog / flatN) / (flatLin / flatN + 1e-12)) : 0
    const fluxV = flux / (fluxDen + 1e-8)
    const rms = time ? rmsOf(time) : 0
    const rmsDb = 20 * Math.log10(rms + 1e-12)
    // A-weighting as a tilt on the waveform RMS (bin power alone is not loudness).
    const tilt = uPow > 1e-18 ? 10 * Math.log10((aPow + 1e-18) / uPow) : 0
    const aDb = time ? rmsDb + tilt : 10 * Math.log10(aPow + 1e-12)

    const decay = Math.exp(-Math.max(0, dt) / 2.2)
    for (let i = 0; i < 12; i++) this.chroma[i] = this.chroma[i] * decay + this.frameChroma[i]
    const keyNow = estimateKey(this.chroma)
    if (!this.heldKey || keyNow.clarity > 0.035) this.heldKey = keyNow

    this.loudNorm.push(t, aDb)
    this.fluxNorm.push(t, fluxV)
    const loudN = this.loudNorm.norm(aDb)
    const fluxN = this.fluxNorm.norm(fluxV)

    // Per-band level: slow floor / ceiling trackers in dB (cheap adaptive normalizer).
    for (let b = 0; b < 8; b++) {
      const db = 10 * Math.log10(this.bandPow[b] + 1e-14)
      this.bandHi[b] = Math.max(db, this.bandHi[b] - dt * 3.0)
      this.bandLo[b] = Math.min(db, this.bandLo[b] + dt * 1.5)
      const span = Math.max(6, this.bandHi[b] - this.bandLo[b])
      this.bandsN[b] = clamp01((db - this.bandLo[b]) / span)
    }

    const key = this.heldKey
    const moodVec = {
      loudN,
      centroidN: centroidToUnit(centroid),
      onsetN: clamp01(onsetDensity / 5),
      tempoN: tempoToUnit(bpm),
      mode: key.mode === 'major' ? 1 : 0,
      clarityN: clamp01(key.clarity / 0.18),
      flatness,
      fluxN,
    }
    const mood = linearMood(moodVec)
    this.out = {
      t, rms, rmsDb, aDb, loudN, fluxN, flux: fluxV, centroid, centroidN: moodVec.centroidN, flatness,
      bands: this.bandsN, key, valence: mood.valence, arousal: mood.arousal, moodVec,
      live: aDb > -55 || rms > 0.004,
    }
    return this.out
  }
}

// ---- mood director: features → smoothed, arc-clamped colour + levels -------------------
/**
 * Target hue on the arc: the key picks the base, minor cools it, valence nudges toward
 * pink (high) or indigo (low), a bright spectrum trims a few degrees cooler. Clamped.
 */
export function moodTargetHue(key, valence, centroidN) {
  let hue = keyArcHue(key.tonic)
  if (key.mode === 'minor') hue -= RECOMMENDED.minorCool
  hue += (valence - 0.5) * 2 * RECOMMENDED.valenceHueNudge
  hue -= (centroidN - 0.45) * RECOMMENDED.centroidHueNudge
  return clampArc(hue)
}

export class MoodDirector {
  constructor() {
    this.keyHue = new Spring(RECOMMENDED.keyOmega)
    this.hue = new Spring(RECOMMENDED.paletteOmega)
    this.chroma = new Spring(RECOMMENDED.paletteOmega)
    this.valence = new Spring(RECOMMENDED.paletteOmega)
    this.arousal = new Spring(RECOMMENDED.paletteOmega)
    this.level = new AREnv(RECOMMENDED.glowAttack, RECOMMENDED.glowRelease)
    this.bandEnv = [0, 1, 2].map(() => new AREnv(RECOMMENDED.bandAttack, RECOMMENDED.bandRelease))
    this.live = 0
    this.idle = 0
    this.key = null
    this.state = {
      hue: RECOMMENDED.restHue, chroma: lerp(RECOMMENDED.chromaLo, RECOMMENDED.chromaHi, RECOMMENDED.restArousal),
      valence: RECOMMENDED.restValence, arousal: RECOMMENDED.restArousal,
      level: 0, bands: [0.5, 0.5, 0.5], live: 0, key: null, targetHue: RECOMMENDED.restHue,
    }
  }

  /**
   * feat: FeatureEngine output or null (silent). opts.drive: 0..1 smoothed liveness from
   * the audio engine; opts.amount: how far music may move the palette (0 = rest palette);
   * opts.speed: palette spring speed; opts.drift: idle wander along the arc.
   */
  step(feat, dt, {drive = 0, amount = 1, speed = 1, drift = 0.22} = {}) {
    dt = clamp(dt, 0, 0.5)
    const sp = clamp(speed, 0.1, 4)
    this.keyHue.omega = RECOMMENDED.keyOmega * sp
    this.hue.omega = this.chroma.omega = this.valence.omega = this.arousal.omega = RECOMMENDED.paletteOmega * sp
    const liveTarget = feat && feat.live ? clamp01(drive) : 0
    this.live += (liveTarget - this.live) * (1 - Math.exp(-dt / (liveTarget > this.live ? 0.6 : 1.4)))
    const w = this.live * clamp01(amount)

    // Idle wander: a slow ping-pong along the arc around the rest hue (never wraps).
    this.idle += dt * 0.05 * (0.25 + clamp(drift, 0, 2))
    const restHue = clampArc(RECOMMENDED.restHue + 24 * Math.sin(this.idle))

    let val = RECOMMENDED.restValence, aro = RECOMMENDED.restArousal, musicHue = restHue
    if (feat) {
      if (feat.key) this.key = feat.key
      const kh = this.keyHue.step(moodTargetHue(this.key || feat.key, 0.5, 0.45), dt)
      const nudge = (feat.valence - 0.5) * 2 * RECOMMENDED.valenceHueNudge - (feat.centroidN - 0.45) * RECOMMENDED.centroidHueNudge
      musicHue = clampArc(kh + nudge)
      val = feat.valence
      aro = feat.arousal
    }
    const targetHue = clampArc(lerp(restHue, musicHue, w))
    const valence = clamp01(this.valence.step(lerp(RECOMMENDED.restValence, val, w), dt))
    const arousal = clamp01(this.arousal.step(lerp(RECOMMENDED.restArousal, aro, w), dt))
    const hue = clampArc(this.hue.step(targetHue, dt))
    const chroma = clamp(this.chroma.step(lerp(RECOMMENDED.chromaLo, RECOMMENDED.chromaHi, arousal), dt), RECOMMENDED.chromaLo * 0.9, RECOMMENDED.chromaHi)

    // Continuous loudness envelope (attack 30 ms, release 280 ms). No gate.
    const level = this.level.step(feat ? feat.loudN * this.live : 0, dt)
    const b = feat ? feat.bands : null
    const groups = b ? [(b[0] + b[1] + b[2]) / 3, (b[3] + b[4] + b[5]) / 3, (b[6] + b[7]) / 2] : [0.5, 0.5, 0.5]
    const bands = groups.map((g, i) => this.bandEnv[i].step(lerp(0.5, g, this.live), dt))

    const s = this.state
    s.hue = hue; s.chroma = chroma; s.valence = valence; s.arousal = arousal
    s.level = level; s.bands = bands; s.live = this.live; s.key = this.key; s.targetHue = targetHue
    return s
  }
}

// ---- OKLCH (Ottosson 2020) ---------------------------------------------------------
export function oklabToLinear(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]
}
const linToSrgb = c => { const x = clamp01(c); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055 }

/** OKLCH → sRGB floats in [0, 1]; chroma is reduced until the colour is in gamut. */
export function oklchToRgbF(L, C, H) {
  let c = Math.max(0, C), lin = [0, 0, 0]
  const h = H * Math.PI / 180
  for (let i = 0; i < 16; i++) {
    lin = oklabToLinear(L, c * Math.cos(h), c * Math.sin(h))
    if (lin.every(v => v >= -0.002 && v <= 1.002)) break
    c *= 0.9
  }
  return [linToSrgb(lin[0]), linToSrgb(lin[1]), linToSrgb(lin[2])]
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

// The six shader colour roles, as offsets along the arc from the mood hue. Folding (not
// wrapping) keeps every role on the arc; indigo sits a little darker than pink, as it
// does in nature, so neither end clips.
const ROLE_OFFSETS = [
  {du: -0.26, L: 0.00, c: 1.00},   // topA   primary
  {du: +0.18, L: +0.03, c: 1.05},  // topB   primary, warm side
  {du: -0.50, L: -0.04, c: 1.00},  // botA   deep indigo side
  {du: +0.36, L: +0.02, c: 1.00},  // botB
  {du: -0.10, L: -0.02, c: 0.95},  // inA    inner layers
  {du: +0.52, L: +0.06, c: 1.10},  // via / accent, hot pink side
]

/** Six role colours (sRGB 0..1) on the joyful arc around `hue`. */
export function moodColors(hue, chroma, arousal = 0.32, out = null) {
  const u = arcUnit(hue)
  const res = out || ROLE_OFFSETS.map(() => [0, 0, 0])
  for (let i = 0; i < ROLE_OFFSETS.length; i++) {
    const r = ROLE_OFFSETS[i]
    const ui = foldUnit(u + r.du)
    const L = 0.60 + 0.12 * ui + r.L + 0.04 * arousal
    const rgb = oklchToRgbF(clamp(L, 0.45, 0.86), chroma * r.c, arcHue(ui))
    res[i][0] = rgb[0]; res[i][1] = rgb[1]; res[i][2] = rgb[2]
  }
  return res
}

/** One extra colour at an arc offset (trail tint, fringe ends). */
export function arcColor(hue, du, chroma, L = 0.68) {
  const ui = foldUnit(arcUnit(hue) + du)
  return oklchToRgbF(L, chroma, arcHue(ui))
}
