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
    if (rise > 0.004 && rise > 0.55 * this.peak && rise > 0.5 * Math.sqrt(this.mix) && t - this.last > 0.2) {
      this.last = t
      this.hits.push(t)
      if (this.hits.length > 32) this.hits.shift()
    }
  }
  /** Kick times newly reached by the listener's clock. */
  take(heard) {
    const out = this.hits.filter(t => t > this.cursor && t <= heard)
    if (out.length) this.cursor = out[out.length - 1]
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

  /** Tempo from the last kicks. A missed kick (2x or 3x the interval) still counts. */
  retime() {
    const k = this.kicks, gaps = []
    for (let i = Math.max(1, k.length - 8); i < k.length; i++) gaps.push(k[i] - k[i - 1])
    const usable = gaps.filter(g => g > 0.28 && g < 1.05)
    if (usable.length < 3) { this.locked = false; return }
    const m = median(usable)
    const fits = gaps.map(g => { const n = Math.round(g / m); return n >= 1 && n <= 3 && Math.abs(g / n - m) < 0.07 * m ? g / n : null })
    const good = fits.filter(g => g != null)
    this.locked = fits.slice(-4).filter(g => g != null).length >= 3
    if (this.locked) this.period = good.reduce((a, b) => a + b, 0) / good.length
  }

  onKick(at) {
    const gap = this.kicks.length ? at - this.kicks[this.kicks.length - 1] : Infinity
    const breakBeats = this.breakT == null ? 0 : (at - this.breakT) / this.period
    this.kicks.push(at)
    this.kickN++
    if (this.kicks.length > 12) this.kicks.shift()
    const sec = this.section
    const drop = (sec === 'breakdown' && breakBeats >= 6.5) || ((sec === 'build' || sec === 'blackout') && breakBeats >= 3.5)
      || (sec === 'blackout')
    // A long pause says nothing about tempo, so keep the old one across a break.
    if (gap < 1.6) this.retime()

    // Keep the beat counter on the kicks. A few in a row off the grid move the grid.
    const near = Math.round(this.beat), err = Math.abs(this.beat - near)
    if (drop || !this.locked || err < 0.25 || ++this.offGrid >= 3) { this.beat = near; this.offGrid = 0 }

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
      for (const age of kickAges) this.onKick(this.t - age)
      this.detect(feat, dt)
    } else if (live <= 0.02 && this.section !== 'intro') {
      this.enter('intro')
      this.kicks = []; this.locked = false; this.breakT = null; this.clearLevels()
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
      bpm: this.locked ? 60 / P : 0, beat: this.beat, kickN: this.kickN, kickAge: this.t - (this.kicks.at(-1) ?? -1e9), colors,
    }
    return this.state
  }
}
