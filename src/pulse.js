// =====================================================================================
//  PULSE — tempo and beat phase for the Club style.
//
//  Loud club masters often leave no gap in the low band, so counting kicks there gives a
//  wrong tempo. This tracker listens to onsets in three bands (sub, mid, high) instead:
//
//    packets → 10 ms frames → log-energy rise per band, normalised against its own past
//      → tempo: running autocorrelation, summed over the first 8 beats of each tempo
//      → phase: the same onsets folded over one beat; the sub level settles which of two
//               candidates is the kick and which is the off-beat hat
//
//  Once locked it holds. Breakdowns carry little evidence, so tempo and phase then run on
//  unchanged; another tempo must stay clearly stronger for seconds before it takes over.
//  Pure module (no DOM). Times are audio-clock seconds.
// =====================================================================================
const FPS = 100
const RING = 2048                // frames of onset history (20 s)
const MAXLAG = 700               // 8 beats at 70 BPM
const BPM0 = 70, BPM1 = 162      // faster music is read at half time
const BSTEP = 0.25
const NB = Math.round((BPM1 - BPM0) / BSTEP) + 1
const BINS = 48
const LATE = 0.004               // s: log energy reacts at the very start of a rise

export const PULSE = {
  memory: 12,                    // s: time constant of the tempo evidence
  phaseMemory: 4,                // s: time constant of the phase evidence
  tempoWeights: [1, 1, 0.8],     // sub, mid, high
  phaseWeights: [0.6, 1, 0.45],
  first: 0.13,                   // comb score needed for a first lock...
  firstHold: 6,                  // ...by the same tempo, in this many checks (0.25 s each)
  keep: 0.05,                    // below this the evidence is too weak to steer by
  low: 0.7,                      // how much "the sub is loudest right after the beat" counts
  punch: 0.5,                    // ...and "the sub hits hardest on the beat"
  thin: 0.5, full: 0.8,          // sub power next to its loudest: kick out, kick in
  shift: 1.2, shiftLate: 4,      // evidence needed to move the beat: soon after a lock, later
  rival: 1.35, rivalHold: 20,    // another tempo must win by this factor, for this long
  forget: 8,                     // s of silence that end a song
}

/** Tempo prior: club music sits near 125 BPM. Only settles half / double / 2:3 ambiguity. */
const prior = bpm => Math.exp(-0.5 * (Math.log2(bpm / 125) / 0.55) ** 2)
const PRIOR = Float64Array.from({length: NB}, (_, i) => prior(BPM0 + i * BSTEP))
const wrap = (a, i) => a[((i % a.length) + a.length) % a.length]

export class PulseTracker {
  constructor() {
    this.o = new Float64Array(RING)      // onset curve for tempo
    this.p = new Float64Array(RING)      // onset curve for phase
    this.lev = new Float64Array(RING)    // sub level (log)
    this.hit = new Float64Array(RING)    // sub amplitude jumps
    this.ac = new Float64Array(MAXLAG + 2)
    this.score = new Float64Array(NB)
    this.fold = new Float64Array(BINS)
    this.raw = new Float64Array(BINS)
    this.low = new Float64Array(BINS)
    this.lowN = new Float64Array(BINS)
    this.hard = new Float64Array(BINS)
    this.now = {bpm: 0, phase: 0, conf: 0, weak: true}
    this.reset()
  }

  reset() {
    for (const a of [this.o, this.p, this.lev, this.hit, this.ac, this.score]) a.fill(0)
    this.frame = null                    // index of the frame being filled
    this.silent = Infinity               // last time there was sound
    this.count = 0
    this.sum = [0, 0, 0]; this.n = 0
    this.band = [0, 1, 2].map(() => ({ref: 0, l1: null, l2: null, mean: 0, dev: 0.2}))
    this.a1 = this.a2 = 0; this.ampDev = 0   // sub amplitude, two frames back, and its usual rise
    this.e0 = 0
    this.sub = 0; this.subRef = 0        // sub power: last second, and the loudest of the last minute
    this.bpm = 0; this.conf = 0; this.anchor = 0
    this.cand = 0; this.candN = 0
    this.rivalBpm = 0; this.rivalN = 0
    this.shiftN = 0; this.alignN = 0
  }

  /** One analysis packet: time and mean power per band. */
  push(t, sub, mid, high) {
    const f = Math.floor(t * FPS)
    if (this.frame == null) { this.frame = f; this.silent = t }
    if (f < this.frame || f > this.frame + 2 * FPS) {   // the clock jumped: start again
      this.reset()
      this.frame = f; this.silent = t
    }
    while (this.frame < f) { this.close(); this.frame++ }
    // After a real stop the next song starts fresh. -80 dB is silence.
    this.silent = sub + mid + high < 1e-8 ? this.silent : t
    if (this.count && t - this.silent > PULSE.forget) { this.reset(); this.frame = f; this.silent = t }
    this.sum[0] += sub; this.sum[1] += mid; this.sum[2] += high
    this.n++
  }

  close() {
    const at = this.frame % RING, k1 = 1 - Math.exp(-1 / (1.5 * FPS)), k2 = 1 - Math.exp(-1 / (6 * FPS))
    const amp = this.n ? Math.sqrt(this.sum[0] / this.n) : this.a1
    let o = 0, p = 0
    for (let b = 0; b < 3; b++) {
      const s = this.band[b]
      let rise = 0
      if (this.n) {
        const pow = this.sum[b] / this.n
        s.ref = Math.max(pow, s.ref * Math.exp(-1 / (15 * FPS)))
        const l = Math.log(pow + 3e-4 * s.ref + 1e-9)
        if (s.l2 != null) rise = Math.min(3, Math.max(0, l - s.l2))
        s.l2 = s.l1; s.l1 = l
      }
      if (b === 0 && this.n) {
        this.sub += (this.sum[0] / this.n - this.sub) / FPS
        this.subRef = Math.max(this.sub, this.subRef * Math.exp(-1 / (60 * FPS)))
      }
      const early = 1 / (this.count + 1)
      s.mean += (rise - s.mean) * Math.max(k1, early)
      const z = rise - s.mean
      s.dev += (z * z - s.dev) * Math.max(k2, Math.min(0.02, early))
      const v = Math.max(-2, Math.min(4, z / Math.sqrt(s.dev + 1e-3)))
      o += PULSE.tempoWeights[b] * v
      p += PULSE.phaseWeights[b] * Math.max(0, v)
      this.sum[b] = 0
    }
    // The capped curves above place the beat; this one keeps how hard the sub really hit.
    const jump = Math.max(0, amp - this.a2)
    this.a2 = this.a1; this.a1 = amp
    this.ampDev += (jump * jump - this.ampDev) * Math.max(k2, 1 / (this.count + 1))
    this.hit[at] = Math.min(8, jump / Math.sqrt(this.ampDev + 1e-9))
    this.n = 0
    this.o[at] = o; this.p[at] = p; this.lev[at] = this.band[0].l1 ?? 0
    const keep = Math.exp(-1 / (PULSE.memory * FPS)), far = Math.min(MAXLAG + 1, this.count)
    this.e0 = this.e0 * keep + o * o
    for (let lag = 0; lag <= far; lag++) this.ac[lag] = this.ac[lag] * keep + o * this.o[(at - lag + RING) % RING]
    this.count++
    if (this.count % 25 === 0) this.check()
  }

  /** Comb score of a tempo: mean autocorrelation at its first 8 beats (fewer early on). */
  comb(bpm) {
    const per = 60 / bpm * FPS, cap = Math.min(MAXLAG, this.count * 0.6), mem = PULSE.memory * FPS
    let s = 0, m = 1
    for (; m <= 8 && per * m <= cap; m++) {
      const x = per * m, i = Math.floor(x)
      // Early on, long lags have seen fewer pairs than lag 0; put them on the same scale.
      const seen = (1 - Math.exp(-(this.count - x) / mem)) / (1 - Math.exp(-this.count / mem))
      s += (this.ac[i] + (x - i) * (this.ac[i + 1] - this.ac[i])) / seen
    }
    return m > 3 ? s / (m - 1) / (this.e0 + 1e-9) : 0
  }

  /** Sharpen a tempo to the top of its comb peak. */
  refine(bpm) {
    let best = bpm, top = -Infinity
    for (let d = -0.6; d <= 0.601; d += 0.05) { const s = this.comb(bpm + d); if (s > top) { top = s; best = bpm + d } }
    return best
  }

  /** Four times a second: find a tempo, or keep the one there is unless it is clearly beaten. */
  check() {
    const sc = this.score
    let bi = 0
    for (let i = 0; i < NB; i++) { sc[i] = this.comb(BPM0 + i * BSTEP); if (sc[i] * PRIOR[i] > sc[bi] * PRIOR[bi]) bi = i }
    const top = BPM0 + bi * BSTEP
    if (!(this.bpm > 0)) {
      this.conf = sc[bi]
      if (sc[bi] < PULSE.first) { this.candN = Math.max(0, this.candN - 1); return }
      this.candN = this.cand && Math.abs(top / this.cand - 1) < 0.015 ? this.candN + 1 : 1
      this.cand = top
      if (this.candN >= PULSE.firstHold) this.lock(top)
      return
    }
    let own = 0
    for (let i = 0; i < NB; i++) if (Math.abs(BPM0 + i * BSTEP - this.bpm) < 0.8) own = Math.max(own, sc[i])
    this.conf = own
    const other = Math.abs(top / this.bpm - 1) > 0.02
    if (other && sc[bi] > PULSE.first && sc[bi] * PRIOR[bi] > PULSE.rival * own * prior(this.bpm)) {
      this.rivalN = Math.abs(top / this.rivalBpm - 1) < 0.015 ? this.rivalN + 1 : 1
      this.rivalBpm = top
      if (this.rivalN >= PULSE.rivalHold) { this.lock(top); return }
    } else this.rivalN = Math.max(0, this.rivalN - 1)
    if (own > PULSE.keep) {
      this.retune(this.bpm + (this.refine(this.bpm) - this.bpm) * 0.08)
      this.align(false)
    }
  }

  lock(bpm) {
    this.bpm = this.refine(bpm)
    this.conf = this.comb(this.bpm)
    this.candN = this.rivalN = this.alignN = 0
    this.align(true)
  }

  /** Change tempo around now, so the beat does not jump. */
  retune(bpm) {
    const now = this.frame / FPS
    const ph = (now - this.anchor) * this.bpm / 60
    this.anchor = now - (ph - Math.floor(ph)) * 60 / bpm
    this.bpm = bpm
  }

  /** Fold the recent onsets over one beat and steer the beat onto the strongest place. */
  align(first) {
    const P = 60 / this.bpm, n = Math.min(this.count, 2.5 * PULSE.phaseMemory * FPS, RING - 2)
    const {raw, low, lowN, hard, fold: F} = this
    raw.fill(0); low.fill(0); hard.fill(0); lowN.fill(1e-9)
    const w1 = Math.exp(-1 / (PULSE.phaseMemory * FPS))
    let w = 1
    for (let a = 0; a < n; a++, w *= w1) {
      const f = this.frame - a, at = ((f % RING) + RING) % RING
      // The rise spans two frames, so it is centred one frame back.
      const x = (((f - 0.5) / FPS + LATE - this.anchor) / P % 1 + 1) % 1 * BINS
      const i = Math.floor(x), u = x - i, v = w * this.p[at]
      raw[i % BINS] += v * (1 - u); raw[(i + 1) % BINS] += v * u
      low[i % BINS] += w * this.lev[at]; lowN[i % BINS] += w; hard[i % BINS] += w * this.hit[at]
    }
    let mean = 0, hardMean = 0
    for (let i = 0; i < BINS; i++) {
      hardMean += hard[i] / BINS
      F[i] = 0
      for (let d = -2; d <= 2; d++) F[i] += wrap(raw, i + d) * [0.4, 0.24, 0.06][Math.abs(d)]
      mean += F[i] / BINS
    }
    // Kick or off-beat? The kick hits the sub harder, and the sub is louder under it, than half a beat later.
    const punch = i => { let s = hardMean * 2; for (let d = -2; d <= 3; d++) s += wrap(hard, i + d); return s }
    const sub = (i, a, b) => {
      let s = 0, m = 0
      for (let k = Math.round(a * BINS); k < b * BINS; k++) { s += wrap(low, i + k); m += wrap(lowN, i + k) }
      return s / m
    }
    const worth = i => Math.max(0.01 * mean + 1e-9, F[i] - 0.6 * mean)
      * Math.exp(PULSE.low * Math.max(-1.5, Math.min(1.5, sub(i, 0.04, 0.3) - sub(i, 0.54, 0.8)))
        + PULSE.punch * Math.log(punch(i) / punch(i + BINS / 2)))
    const near = Math.round(BINS * 0.1)
    // The onsets alone say where exactly; the vote above only says which part of the beat.
    const crest = i => { let c = i; for (let d = -near; d <= near; d++) if (wrap(F, i + d) > wrap(F, c)) c = i + d; return c }
    let bi = 0, bw = -1
    for (let i = 0; i < BINS; i++) { const v = worth(i); if (v > bw) { bw = v; bi = i } }
    const ni = crest(0), nw = worth(((ni % BINS) + BINS) % BINS)
    bi = crest(bi)
    const place = i => {   // seconds from the current beat to a peak, between bins
      const l = wrap(F, i - 1), r = wrap(F, i + 1), den = l - 2 * wrap(F, i) + r
      return (i + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den)) : 0)) / BINS * P
    }
    if (first) { this.anchor += place(bi); this.shiftN = 0; return }
    // Move to another part of the beat only on lasting evidence, and more so after a while.
    // With the kick out of the mix, whatever is left says little about where it was.
    this.alignN++
    const kick = Math.max(0, Math.min(1, (this.sub / (this.subRef + 1e-12) - PULSE.thin) / (PULSE.full - PULSE.thin)))
    this.shiftN = bw > 1.15 * nw ? this.shiftN + 0.25 * kick * Math.min(0.8, Math.log(bw / nw)) : Math.max(0, this.shiftN - 0.25)
    if (this.shiftN > (this.alignN < 60 ? PULSE.shift : PULSE.shiftLate)) { this.anchor += place(bi); this.shiftN = 0; return }
    if (wrap(F, ni) > 1.35 * mean) this.anchor += place(ni) * 0.2
  }

  /** State at time t: {bpm, phase 0..1 since the last beat, conf, weak}. The object is reused. */
  read(t) {
    const o = this.now, on = this.bpm > 0
    const ph = on ? (t - this.anchor) * this.bpm / 60 : 0
    o.bpm = on ? this.bpm : 0; o.phase = ph - Math.floor(ph); o.conf = this.conf; o.weak = !on || this.conf <= PULSE.keep
    return o
  }
}
