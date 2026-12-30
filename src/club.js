// =====================================================================================
//  CLUB — the "Club" reactivity style: a small virtual lighting desk.
//
//  KickTracker     low-band packets from the audio clock → kick times
//  ClubDirector    kicks + features → section, palette pair, wash, gain, haze, strobe
//
//  Research and mapping: docs/music-reactivity.md. Colour and light only: nothing here
//  reaches the camera. Pure module (no DOM, no WebGL), tested by tools/test-club.mjs.
// =====================================================================================
import {clamp, clamp01, lerp, AREnv, oklchToRgbF} from './features.js'
const TAU = Math.PI * 2

export const CLUB_SECTIONS = ['intro', 'groove', 'breakdown', 'build', 'blackout', 'drop']

export const CLUB = {
  phraseBeats: 64,        // palette pair changes every 16 bars, and on every drop
  dropBeats: 64,          // a drop relaxes into a groove after 16 bars
  washGap: 0.334,         // s: whole-scene flips never exceed 3 per second
  hold: 0.30,             // share of a beat the wash stays fully lit
  release: 0.085,         // decay time constant as a share of a beat
  floor: 0.08,            // dark state never decays to zero
  dark: 1.60, bright: 2.05,  // line light at the dark and bright ends
  master: {intro: 0.46, groove: 0.9, breakdown: 0.27, build: 0.32, blackout: 0.08, drop: 1},
}

// ---- palette pairs ---------------------------------------------------------------------
// OKLCH [L, C, h] per shader role: topA, topB (also pads), botA, botB, inner, via/accent.
// Dark states stay readable; their accent roles are the club's dim red practicals.
const pair = (id, name, dark, bright) => {
  const rgb = list => list.map(c => oklchToRgbF(...c))
  return {id, name, dark: rgb(dark), bright: rgb(bright)}
}
const NAVY = [[0.40, 0.17, 266], [0.44, 0.18, 262], [0.36, 0.15, 270], [0.42, 0.17, 258], [0.35, 0.14, 266], [0.31, 0.11, 22]]
export const CLUB_PAIRS = [
  pair('navy-cyan', 'Navy / Cyan', NAVY,
    [[0.79, 0.16, 208], [0.82, 0.16, 204], [0.72, 0.16, 224], [0.80, 0.16, 202], [0.70, 0.16, 228], [0.84, 0.15, 200]]),
  pair('violet-pink', 'Violet / Hot Pink',
    [[0.40, 0.21, 292], [0.44, 0.22, 296], [0.36, 0.20, 286], [0.42, 0.21, 300], [0.35, 0.18, 288], [0.33, 0.13, 10]],
    [[0.70, 0.25, 350], [0.75, 0.21, 345], [0.66, 0.26, 338], [0.72, 0.23, 355], [0.63, 0.26, 330], [0.82, 0.14, 345]]),
  pair('red-amber', 'Deep Red / Amber',
    [[0.38, 0.15, 24], [0.42, 0.16, 26], [0.34, 0.13, 18], [0.40, 0.15, 30], [0.33, 0.12, 20], [0.45, 0.14, 40]],
    [[0.79, 0.17, 68], [0.85, 0.16, 82], [0.72, 0.18, 54], [0.82, 0.17, 75], [0.70, 0.18, 50], [0.90, 0.13, 92]]),
  pair('teal-mint', 'Deep Teal / Electric Mint',
    [[0.39, 0.08, 205], [0.43, 0.09, 200], [0.36, 0.09, 225], [0.41, 0.08, 195], [0.34, 0.09, 232], [0.31, 0.11, 22]],
    [[0.87, 0.19, 160], [0.91, 0.16, 165], [0.80, 0.18, 168], [0.89, 0.18, 155], [0.78, 0.16, 174], [0.94, 0.11, 160]]),
  pair('cobalt-magenta', 'Cobalt / Magenta',
    [[0.42, 0.20, 264], [0.46, 0.20, 260], [0.38, 0.19, 268], [0.44, 0.20, 256], [0.36, 0.17, 266], [0.32, 0.12, 12]],
    [[0.69, 0.28, 328], [0.75, 0.23, 325], [0.64, 0.28, 320], [0.72, 0.26, 332], [0.61, 0.27, 314], [0.82, 0.15, 325]]),
]
/** Breakdowns always fall back to one blue wash, whatever pair is active. */
export const BREAKDOWN_PAIR = pair('blue-wash', 'Blue wash', NAVY,
  [[0.56, 0.19, 262], [0.60, 0.17, 256], [0.50, 0.20, 266], [0.58, 0.18, 254], [0.48, 0.18, 266], [0.36, 0.11, 24]])

/** A fixed theme keeps its own colours: they are the bright state, and navy the dark one. */
export const themePair = colors => ({id: 'theme', name: 'Theme colours', dark: BREAKDOWN_PAIR.dark, bright: colors})

/** Role colours at a wash level (0 = dark state, 1 = bright state). */
export function washColors(dark, bright, wash, out = dark.map(() => [0, 0, 0])) {
  const w = clamp01(wash)
  for (let i = 0; i < out.length; i++) for (let k = 0; k < 3; k++) out[i][k] = lerp(dark[i][k], bright[i][k], w)
  return out
}

/** Wash envelope `age` seconds after a kick: fully lit for `hold`, then a tight decay. */
export function washShape(age, period) {
  if (!(age >= 0)) return 0
  const over = age - CLUB.hold * period
  return over <= 0 ? 1 : Math.exp(-over / (CLUB.release * period))
}

/** Drop strobe at a position inside a beat: soft-edged pulses, 2 per beat (4 above 0.5). */
export function strobeShape(beat, amount) {
  if (!(amount > 0)) return 0
  const x = beat * (amount > 0.5 ? 4 : 2), ph = x - Math.floor(x)
  return clamp01(amount) * (ph < 0.3 ? 1 : Math.exp(-(ph - 0.3) / 0.09))
}

// ---- kicks -----------------------------------------------------------------------------
/**
 * Sharp rising edges of the low band. A kick must be strong next to the recent kicks and
 * next to the whole mix, so soft bass notes in calm music do not count.
 */
export class KickTracker {
  constructor() { this.reset() }
  reset() {
    this.env = 0; this.peak = 0; this.mix = 0; this.last = -1e9; this.prevT = null
    this.recent = []; this.hits = []; this.cursor = -Infinity
  }
  /** One analysis packet: audio time, mean low-band power, RMS of the whole mix. */
  push(t, power, rms = 0) {
    const dt = this.prevT == null ? 0.003 : clamp(t - this.prevT, 1e-4, 0.05)
    this.prevT = t
    this.env = Math.max(Math.sqrt(Math.max(0, power)), this.env * Math.exp(-dt / 0.035))
    this.mix += (rms * rms - this.mix) * (1 - Math.exp(-dt / 3))
    const r = this.recent
    r.push({t, env: this.env})
    while (r.length > 2 && r[0].t < t - 0.016) r.shift()
    let lo = Infinity
    for (const x of r) lo = Math.min(lo, x.env)
    const rise = this.env - lo
    this.peak = Math.max(rise, this.peak * Math.exp(-dt / 20))
    // Low band only, and a short refractory so off-beat bass can be seen and then
    // rejected by the beat grid. Strength is the rise, used to prefer real kicks.
    if (rise > 0.09 && rise > 0.40 * this.peak && rise > 0.28 * Math.sqrt(this.mix) && t - this.last > 0.11) {
      this.last = t
      this.hits.push({t, s: rise})
      if (this.hits.length > 64) this.hits.shift()
    }
  }
  /** Kicks newly reached by the listener's clock: [{t, s}]. */
  take(heard) {
    const out = this.hits.filter(h => h.t > this.cursor && h.t <= heard)
    if (out.length) this.cursor = out[out.length - 1].t
    return out
  }
}

// ---- the desk --------------------------------------------------------------------------
const median = xs => xs.slice().sort((a, b) => a - b)[xs.length >> 1]

export class ClubDirector {
  constructor() {
    this.cols = CLUB_PAIRS[0].dark.map(() => [0, 0, 0])
    this.reset()
  }

  reset() {
    this.t = 0
    this.kicks = []
    this.kickN = 0
    this.period = 0.5
    this.locked = false
    this.beat = 0
    this.hits = []
    this.havePhase = false
    this.coasting = false
    this.lastGridKick = -1e9
    this.nextBeatFire = 0
    this.offGrid = 0
    this.phraseBeat = 0
    this.pairIdx = 0
    this.section = 'intro'
    this.since = 0            // when the section began
    this.breakT = null        // time of the last kick before the current break
    this.clearLevels()
    this.rising = 0; this.falling = 0
    this.fireT = -1e9; this.fireAmp = 0
    this.burst = 0
    this.wash = CLUB.floor
    this.lift = 0
    this.master = new AREnv(0.05, 0.12)
    this.master.y = CLUB.master.intro
    this.dark = CLUB_PAIRS[0].dark.map(c => [...c])
    this.bright = CLUB_PAIRS[0].bright.map(c => [...c])
    this.state = null
  }

  clearLevels() { this.hist = []; this.pow = null; this.high = 0; this.slow = 0; this.fast = 0 }

  enter(name) {
    if (name === this.section) return
    if (name === 'build') this.lift = 0.12   // detected a moment late, so start part-way
    this.section = name
    this.since = this.t
    this.rising = this.falling = 0
    // Risers are judged inside the break, not against the groove before it.
    if (name === 'breakdown') this.clearLevels()
  }

  /**
   * Tempo from intervals between all recent low-band hits, not only neighbours.
   * Off-beat bass adds half-beat gaps; the beat itself still shows up between kicks.
   * A failed estimate never drops an existing lock.
   */
  retime() {
    const k = this.hits
    if (k.length < 4) return
    const now = k[k.length - 1].t
    const recent = k.filter(h => now - h.t < 8)
    if (recent.length < 4) return
    const bins = new Map()
    for (let i = 0; i < recent.length; i++) {
      for (let j = i + 1; j < recent.length; j++) {
        let dt = recent[j].t - recent[i].t
        if (dt > 2.6) break
        if (dt < 0.18) continue
        let p = dt
        while (p > 0.95) p /= 2
        while (p < 0.33) p *= 2
        if (p < 0.33 || p > 0.95) continue
        const key = Math.round(p * 250)
        const w = Math.sqrt(Math.max(1e-6, recent[i].s) * Math.max(1e-6, recent[j].s))
        bins.set(key, (bins.get(key) || 0) + w)
      }
    }
    if (!bins.size) return
    // Smooth neighbouring bins, then pick the strongest period.
    const keys = [...bins.keys()].sort((a, b) => a - b)
    let best = null, bestW = 0, total = 0
    for (const key of keys) {
      let w = 0
      for (let d = -2; d <= 2; d++) w += (bins.get(key + d) || 0) * (d === 0 ? 1 : 0.45)
      total += bins.get(key) || 0
      if (this.locked) {
        const bpm = 60 / (key / 250)
        const cur = 60 / this.period
        if (Math.abs(bpm - cur) / cur < 0.04) w *= 1.35
      }
      if (w > bestW) { bestW = w; best = key }
    }
    if (best == null || bestW < total * 0.18) return
    // A double-length interval is common, but it is not the beat if the beat itself is well supported.
    const half = Math.round(best / 2)
    let halfW = 0
    for (let d = -2; d <= 2; d++) halfW += (bins.get(half + d) || 0) * (d === 0 ? 1 : 0.45)
    if (half / 250 >= 0.33 && halfW > bestW * 0.45) best = half
    let period = best / 250
    // Weighted mean around the winner.
    let sw = 0, sp = 0
    for (const key of keys) if (Math.abs(key - best) <= 3) { const w = bins.get(key); sw += w; sp += w * key / 250 }
    if (sw > 0) period = sp / sw
    if (this.locked && Math.abs(period - this.period) / this.period > 0.06) {
      this.challenger = Math.abs(period - (this.challenger || 0)) / period < 0.04 ? period : period
      this.challengerN = (this.challengerN || 0) + 1
      if (this.challengerN < 6) return
    }
    this.challengerN = 0
    if (this.locked) this.period += (period - this.period) * 0.25
    else this.period = period
    this.locked = true
    this.alignPhase()
  }

  /** Phase from the strongest cluster of hit times modulo the beat. */
  alignPhase() {
    const k = this.hits
    if (!this.locked || k.length < 3) return
    const P = this.period, now = k[k.length - 1].t
    const bins = 24, acc = new Float64Array(bins)
    for (const h of k) {
      if (now - h.t > 8) continue
      const ph = ((h.t / P) % 1 + 1) % 1
      acc[Math.min(bins - 1, Math.floor(ph * bins))] += h.s
    }
    let bi = 0
    for (let i = 1; i < bins; i++) if (acc[i] > acc[bi]) bi = i
    let sx = 0, sy = 0
    for (const h of k) {
      if (now - h.t > 8) continue
      const ph = ((h.t / P) % 1 + 1) % 1
      let d = ph - (bi + 0.5) / bins
      d -= Math.round(d)
      if (Math.abs(d) > 1.6 / bins) continue
      const ang = ph * TAU
      sx += Math.cos(ang) * h.s
      sy += Math.sin(ang) * h.s
    }
    if (sx * sx + sy * sy < 1e-8) return
    let mean = Math.atan2(sy, sx) / TAU
    if (mean < 0) mean += 1
    const residue = mean * P
    // Beat phase 0 sits on the residue. Keep the integer beat continuous.
    const frac = (((this.t - residue) / P) % 1 + 1) % 1
    if (!this.havePhase) {
      this.beat = Math.round(this.beat - frac) + frac
      this.havePhase = true
    } else {
      // Move only the fraction, so the beat count used for phrases cannot jump.
      let err = frac - (this.beat - Math.floor(this.beat))
      err -= Math.round(err)
      this.beat += err * 0.25
    }
    this.residue = residue
  }

  onKick(at, strength = 1) {
    this.hits.push({t: at, s: strength})
    if (this.hits.length > 48) this.hits.shift()
    this.retime()
    const err = this.beat - Math.round(this.beat)
    const onGrid = !this.locked || Math.abs(err) < 0.14
    if (this.locked && !onGrid) return   // off-beat bass: not a kick
    const gap = this.kicks.length ? at - this.kicks[this.kicks.length - 1] : Infinity
    const breakBeats = this.breakT == null ? 0 : (at - this.breakT) / this.period
    this.kicks.push(at)
    this.kickN++
    this.lastGridKick = at
    if (this.kicks.length > 12) this.kicks.shift()
    const sec = this.section
    const drop = (sec === 'breakdown' && breakBeats >= 6.5) || ((sec === 'build' || sec === 'blackout') && breakBeats >= 3.5)
      || (sec === 'blackout')

    // Pull the beat onto this kick, gently, so the grid stays on the drums.
    if (this.locked && Math.abs(err) < 0.14) this.beat -= err * 0.45

    if (drop) {
      this.enter('drop')
      this.nextPair()
      this.burst = 1
      this.fireT = -1e9
    } else if (sec === 'breakdown') this.enter('groove')   // a short fill, not a real break
    else if (sec === 'intro' && (this.locked || this.kicks.filter(t => t > at - 4).length >= 6)) {
      this.enter('groove')
      this.phraseBeat = Math.round(this.beat)
    }
    if (this.section !== 'build') this.breakT = null
    if (!drop && Math.round(this.beat) - this.phraseBeat >= CLUB.phraseBeats) this.nextPair()

    if (at - this.fireT >= CLUB.washGap) {
      this.fireT = at
      this.fireAmp = this.section === 'intro' ? 0.45 : 1
    }
  }

  nextPair() {
    this.pairIdx = (this.pairIdx + 1) % CLUB_PAIRS.length
    this.phraseBeat = Math.round(this.beat)
  }

  /** Rise of the level and of the energy above 2.5 kHz (both dB) over the last `span` seconds. */
  rise(span) {
    const h = this.hist
    if (!h.length || h[0].t > this.t - span + 0.1) return {a: 0, h: 0}
    let i = 0
    while (i < h.length - 1 && h[i].t < this.t - span) i++
    return {a: this.a - h[i].a, h: this.h - h[i].h}
  }

  detect(feat, dt) {
    const lastKick = this.kicks.length ? this.kicks[this.kicks.length - 1] : -1e9
    const quiet = this.t - lastKick, held = this.t - this.since
    // Averages of power, not of dB, so gaps between notes do not look like quiet music.
    // Riser: A-weighted level and highs over 0.5 s. Pre-drop cut: plain RMS, 0.5 s vs 25 ms.
    const pow = 10 ** (clamp(feat.aDb, -90, 0) / 10), high = 10 ** (clamp(feat.highDb ?? -100, -100, 0) / 10)
    const rms = 10 ** (clamp(feat.rmsDb ?? feat.aDb, -90, 0) / 10)
    if (this.pow == null) { this.pow = pow; this.high = high; this.slow = this.fast = rms }
    const k = 1 - Math.exp(-dt / 0.5)
    this.pow += (pow - this.pow) * k
    this.high += (high - this.high) * k
    this.slow += (rms - this.slow) * k
    this.fast += (rms - this.fast) * (1 - Math.exp(-dt / 0.025))
    this.a = 10 * Math.log10(this.pow)
    // Highs far below the mix (one stray harmonic of a pad) count as none.
    this.h = Math.max(10 * Math.log10(this.high), this.a - 25)
    this.hist.push({t: this.t, a: this.a, h: this.h})
    while (this.hist[0].t < this.t - 4.2) this.hist.shift()

    const missing = quiet > (this.locked ? 1.6 * this.period : 2)
    const s = this.section
    if (s === 'groove' || s === 'drop') {
      const r = this.rise(4)
      this.rising = r.a > 2 && r.h > 6 ? this.rising + dt : 0
      if (missing) { this.breakT = lastKick; this.enter('breakdown') }
      else if (s === 'drop' && held > CLUB.dropBeats * this.period) this.enter('groove')
      else if (s === 'groove' && held > 4 && this.rising > 1) this.enter('build')
    } else if (s === 'breakdown' || s === 'intro') {
      const r = this.rise(1.6)
      const up = r.h > 2.5 && r.a > -3
      this.rising = up ? this.rising + dt : Math.max(0, this.rising - dt * 2)
      if (held > 1.2 && this.rising > 0.3 && s === 'breakdown') this.enter('build')
      else if (s === 'breakdown' && held > 90) this.enter('intro')
    } else if (s === 'build') {
      if (missing && this.breakT == null) this.breakT = lastKick
      const r = this.rise(2.5)
      this.falling = r.a < 0.3 && r.h < 0.5 ? this.falling + dt : 0
      if (held > 0.8 && this.fast < this.slow * 0.1) this.enter('blackout')
      else if (this.falling > 2.5) this.enter(missing ? 'breakdown' : 'groove')
    } else if (s === 'blackout' && held > Math.max(1.2, 4 * this.period)) this.enter('breakdown')
  }

  /**
   * One frame. feat: FeatureEngine output or null; kickAges: seconds since each new kick;
   * live: 0..1; wash: Club wash depth knob; strobe: Drop strobe knob; reduced:
   * prefers-reduced-motion; theme: six fixed role colours, or null for the Club pairs.
   */
  step(dt, {feat = null, kickAges = [], live = 0, wash = 1, strobe = 0.2, reduced = false, theme = null} = {}) {
    dt = clamp(dt, 0, 0.5)
    this.t += dt
    this.beat += dt / this.period
    if (feat && live > 0.02) {
      for (const age of kickAges) {
        if (age && typeof age === 'object') this.onKick(this.t - age.age, age.s)
        else this.onKick(this.t - age)
      }
      this.detect(feat, dt)
    } else if (live <= 0.02 && this.section !== 'intro') {
      this.enter('intro')
      this.kicks = []; this.locked = false; this.havePhase = false; this.breakT = null; this.clearLevels()
    }
    // Coast: if a locked groove misses a kick, flash on the remembered beat instead.
    this.coasting = this.locked && this.t - this.lastGridKick > 1.7 * this.period
    if (this.locked && this.havePhase && (this.section === 'groove' || this.section === 'drop')) {
      const nearest = Math.round(this.beat)
      if (nearest > this.nextBeatFire && Math.abs(this.beat - nearest) < 0.08 && this.t - this.fireT > 0.6 * this.period) {
        this.nextBeatFire = nearest
        if (this.t - this.lastGridKick > 1.45 * this.period) {
          this.fireT = this.t
          this.fireAmp = 1
        }
      }
    }

    const s = this.section, held = this.t - this.since, P = this.period
    // A build lifts over about 8 bars, or faster when the music itself rises faster.
    if (s === 'build') {
      const r = this.rise(1.6)
      this.lift = Math.min(1, this.lift + dt * Math.max(1 / (32 * P), clamp(Math.max(r.a / 12, r.h / 16), 0, 0.5)))
    }
    this.burst *= Math.exp(-dt / 0.55)

    // Whole-scene wash: kicks in grooves and drops, a steady level elsewhere.
    const base = s === 'intro' ? 0.12 : s === 'breakdown' ? 0.35 : s === 'build' ? 0.36 + 0.54 * this.lift : CLUB.floor
    const pulse = s === 'blackout' || s === 'breakdown' ? 0 : this.fireAmp * washShape(this.t - this.fireT, P)
    const depth = clamp01(wash) * (reduced ? 0.4 : 1)
    // Less depth means a steadier light, not a darker one.
    const steady = 0.45
    const pulsing = s === 'groove' || s === 'drop'
    const level = lerp(CLUB.floor, 1, clamp01(pulse))
    const target = Math.max(CLUB.floor, pulsing ? lerp(steady, level, depth) : Math.max(base, pulse * depth))
    const tau = target > this.wash ? (reduced ? 0.16 : 0.008) : (reduced ? 0.3 : 0.018)
    this.wash = Math.max(CLUB.floor, this.wash + (target - this.wash) * (1 - Math.exp(-dt / tau)))

    // Strobe: the first bar of a drop, then the last beat of every fourth bar.
    let flash = 0
    if (s === 'drop' && !reduced && strobe > 0) {
      const b = held / P, inFour = b % 16
      if (b < 4 || inFour >= 15) flash = strobeShape(this.beat, strobe)
    }

    const M = CLUB.master
    const goal = s === 'build' ? lerp(M.build, 0.95, this.lift) : s === 'blackout' && reduced ? 0.18 : M[s]
    this.master.attack = reduced ? 0.4 : 0.04
    this.master.release = reduced ? 0.5 : s === 'blackout' ? 0.05 : 0.14
    const master = this.master.step(goal, dt)

    // Colours: a new pair lands within a frame or two; a breakdown sinks into blue.
    const calm = s === 'breakdown' || (s === 'build' && !theme)
    const p = theme ? themePair(theme) : CLUB_PAIRS[this.pairIdx]
    const goalPair = calm ? BREAKDOWN_PAIR : p
    const ck = 1 - Math.exp(-dt / (calm || reduced ? 0.25 : 0.015))
    for (let i = 0; i < 6; i++) for (let k = 0; k < 3; k++) {
      this.dark[i][k] += (goalPair.dark[i][k] - this.dark[i][k]) * ck
      this.bright[i][k] += (goalPair.bright[i][k] - this.bright[i][k]) * ck
    }
    const lit = clamp01(this.wash + flash)
    const colors = washColors(this.dark, this.bright, lit, this.cols)
    const burst = reduced ? 0 : this.burst * lit
    const glow = clamp01((lit - CLUB.floor) / (1 - CLUB.floor))
    this.state = {
      section: s, pair: goalPair.id, pairName: goalPair.name, wash: lit, strobe: flash,
      gain: master * (lerp(CLUB.dark, CLUB.bright, glow) + 0.3 * burst),
      haze: master * (0.16 + 0.64 * glow + 0.2 * burst) * (s === 'build' ? 0.8 + 0.6 * this.lift : 1),
      lift: s === 'build' ? this.lift : 0,
      bpm: this.locked ? 60 / P : 0, coasting: this.coasting, beat: this.beat, kickN: this.kickN, kickAge: this.t - (this.kicks.at(-1) ?? -1e9), colors,
    }
    return this.state
  }
}
