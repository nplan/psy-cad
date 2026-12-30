// =====================================================================================
//  CLUB — the "Club" reactivity style: a small virtual lighting desk.
//
//  KickTracker     low-band packets from the audio clock → kick times
//  PulseTracker    (src/pulse.js) three-band onsets → tempo and beat phase
//  ClubDirector    kicks + pulse + features → section, palette pair, wash, gain, haze, strobe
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
  breakGap: 2.2,          // beats without any low-band hit that make a breakdown
  lead: 0.008,            // s
  forget: 8,              // s of silence after which the tempo is dropped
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

const THEME = {id: 'theme', name: 'Theme colours', dark: BREAKDOWN_PAIR.dark, bright: null}
/** A fixed theme keeps its own colours: they are the bright state, and navy the dark one. Reused result. */
export const themePair = colors => { THEME.bright = colors; return THEME }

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
const RECENT = 64
export class KickTracker {
  constructor() {
    this.recentT = new Float64Array(RECENT); this.recentE = new Float64Array(RECENT)   // last 16 ms, a ring
    this.taken = []
    this.reset()
  }
  reset() {
    this.env = 0; this.peak = 0; this.mix = 0; this.last = -1e9; this.prevT = null
    this.r0 = 0; this.r1 = 0         // the ring holds packets r0 to r1 - 1
    this.hits = []; this.cursor = -Infinity
  }
  /** One analysis packet: audio time, mean low-band power, RMS of the whole mix. */
  push(t, power, rms = 0) {
    const dt = this.prevT == null ? 0.003 : clamp(t - this.prevT, 1e-4, 0.05)
    this.prevT = t
    this.env = Math.max(Math.sqrt(Math.max(0, power)), this.env * Math.exp(-dt / 0.035))
    this.mix += (rms * rms - this.mix) * (1 - Math.exp(-dt / 3))
    this.recentT[this.r1 % RECENT] = t; this.recentE[this.r1++ % RECENT] = this.env
    while (this.r1 - this.r0 > 2 && (this.recentT[this.r0 % RECENT] < t - 0.016 || this.r1 - this.r0 > RECENT)) this.r0++
    let lo = Infinity
    for (let i = this.r0; i < this.r1; i++) lo = Math.min(lo, this.recentE[i % RECENT])
    const rise = this.env - lo
    this.peak = Math.max(rise, this.peak * Math.exp(-dt / 20))
    // Low band only, with a short refractory: busy bass counts too, and shows that the low
    // end is playing. Strength is the rise, used to tell a kick from a soft thump.
    if (rise > 0.09 && rise > 0.40 * this.peak && rise > 0.28 * Math.sqrt(this.mix) && t - this.last > 0.11) {
      this.last = t
      this.hits.push({t, s: rise})
      if (this.hits.length > 64) this.hits.shift()
    }
  }

  /** Kicks newly reached by the listener's clock: [{t, s}]. The array is reused by the next call. */
  take(heard) {
    const out = this.taken, hits = this.hits
    out.length = 0
    for (let i = 0; i < hits.length; i++) if (hits[i].t > this.cursor && hits[i].t <= heard) out.push(hits[i])
    if (out.length) this.cursor = out[out.length - 1].t
    return out
  }
}

// ---- the desk --------------------------------------------------------------------------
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
    this.locked = false       // a tempo is known
    this.pulseLocked = false  // ...and it comes from the pulse tracker, not from bare kicks
    this.shownBpm = 0; this.shownOff = 0
    this.beat = 0
    this.firedBeat = null     // last beat that flashed
    this.lastHit = -1e9       // last low-band hit, on the beat or not
    this.hitLevel = 0         // usual strength of a hit while the groove plays
    this.hitsSince = 0        // when the current run of hits began
    this.coasting = false
    this.silentFor = 0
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
    this.state = {}   // rewritten by every step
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

  unlock() {
    this.locked = this.pulseLocked = this.coasting = false
    this.shownBpm = this.shownOff = 0
    this.kicks = []; this.hitLevel = 0
  }

  /** Tempo and beat phase from the pulse tracker. It holds through breakdowns, so this does too. */
  followPulse(pulse) {
    if (!pulse) return
    if (!(pulse.bpm > 0)) { if (this.pulseLocked) this.unlock(); return }   // new source or long silence
    this.locked = this.pulseLocked = true
    this.period = 60 / pulse.bpm
    // Slide only the fraction, so the beat count used for phrases cannot jump.
    let err = pulse.phase - (this.beat - Math.floor(this.beat))
    err -= Math.round(err)
    this.beat += err * 0.25
  }

  /** Before the pulse locks: evenly spaced kicks are a tempo by themselves. Busy bass is not. */
  followKicks(at) {
    const k = this.kicks, n = k.length
    if (n < 5) return
    const gaps = [1, 2, 3, 4].map(i => k[n - i] - k[n - i - 1]), P = (k[n - 1] - k[n - 5]) / 4
    if (P < 0.37 || P > 0.86 || gaps.some(g => Math.abs(g - P) > 0.05 * P)) return
    if (!this.locked) { this.locked = true; this.beat = Math.round(this.beat) + (this.t - at) / P }
    this.period = P
    const b = this.beat - (this.t - at) / P
    this.beat -= (b - Math.round(b)) * 0.45
  }

  /**
   * A steady kick: four hits in the last bar without a hole, or, where the mix hides some of
   * them, half the beats of the last three bars. A few stray thumps are not a groove.
   */
  running(at) {
    const bar = 4 * (this.locked ? this.period : 0.6)
    const hits = bars => this.kicks.filter(t => t > at - (bars + 0.05) * bar).length
    return (at - this.hitsSince > 0.85 * bar && hits(1) >= 4) || (this.locked && hits(3) >= 6 && hits(1) >= 2)
  }

  /** The readout: steady digits. Moves only when the tempo has really moved. */
  readout(dt) {
    if (!this.locked) { this.shownBpm = this.shownOff = 0; return 0 }
    const bpm = 60 / this.period
    this.shownOff = Math.abs(bpm - this.shownBpm) > 0.6 ? this.shownOff + dt : 0
    if (!this.shownBpm || this.shownOff > 1) { this.shownBpm = bpm; this.shownOff = 0 }
    return this.shownBpm
  }

  onKick(at, strength = 1) {
    const sec = this.section, playing = sec === 'groove' || sec === 'drop'
    // In a break, a soft thump is not the kick coming back.
    if (!playing && sec !== 'intro' && strength < 0.5 * this.hitLevel) return
    if (at - this.lastHit > CLUB.breakGap * this.period) this.hitsSince = at
    this.lastHit = at
    if (playing) this.hitLevel += (strength - this.hitLevel) * (this.hitLevel ? 0.05 : 1)
    const breakBeats = this.breakT == null ? 0 : (at - this.breakT) / this.period
    this.kicks.push(at)
    this.kickN++
    if (this.kicks.length > 30) this.kicks.shift()
    if (!this.pulseLocked) this.followKicks(at)
    const drop = (sec === 'breakdown' && breakBeats >= 6.5) || (sec === 'build' && breakBeats >= 3.5) || sec === 'blackout'

    if (drop) {
      this.enter('drop')
      this.nextPair()
      this.burst = 1
      this.fireT = -1e9
    } else if (sec === 'breakdown') this.enter('groove')   // a short fill, not a real break
    else if (sec === 'intro' && this.running(at)) {
      this.enter('groove')
      this.phraseBeat = Math.round(this.beat)
    }
    if (this.section !== 'build') this.breakT = null
    if (!drop && Math.round(this.beat) - this.phraseBeat >= CLUB.phraseBeats) this.nextPair()

    // No beat grid yet: flash on the kick itself.
    if (!this.pulseLocked && at - this.fireT >= CLUB.washGap) {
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
    const lastKick = this.lastHit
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

    // Any low-band hit counts, on the beat or not: busy bass is not a breakdown.
    const missing = quiet > (this.locked ? CLUB.breakGap * this.period : 2)
    const s = this.section
    if (s === 'groove' || s === 'drop') {
      const r = this.rise(4)
      this.rising = held > 4 && r.a > 2 && r.h > 6 ? this.rising + dt : 0   // compare groove with groove
      if (missing) { this.breakT = lastKick; this.enter('breakdown') }
      else if (s === 'drop' && held > CLUB.dropBeats * this.period) this.enter('groove')
      else if (s === 'groove' && this.rising > 1) this.enter('build')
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
      else if (this.falling > 2.5 || (!missing && held > 40 * this.period)) this.enter(missing ? 'breakdown' : 'groove')
    } else if (s === 'blackout' && held > Math.max(1.2, 4 * this.period)) this.enter('breakdown')
  }

  /**
   * One frame. feat: FeatureEngine output or null; kickAges: seconds since each new kick;
   * live: 0..1; wash: Club wash depth knob; strobe: Drop strobe knob; reduced:
   * prefers-reduced-motion; theme: six fixed role colours, or null for the Club pairs.
   * Returns the same object every time, updated in place.
   */
  step(dt, {feat = null, kickAges = [], envPulse = null, live = 0, wash = 1, strobe = 0.2, reduced = false, theme = null} = {}) {
    dt = clamp(dt, 0, 0.5)
    this.t += dt
    this.beat += dt / this.period
    // The memory of how hard kicks hit fades in a break, so a quieter song is not ignored.
    if (this.section !== 'groove' && this.section !== 'drop') this.hitLevel *= Math.exp(-dt / 20)
    if (feat && live > 0.02) {
      this.silentFor = 0
      this.followPulse(envPulse)
      for (const age of kickAges) {
        if (age && typeof age === 'object') this.onKick(this.t - age.age, age.s)
        else this.onKick(this.t - age)
      }
      this.detect(feat, dt)
    } else if (live <= 0.02) {
      if (this.section !== 'intro') { this.enter('intro'); this.kicks = []; this.breakT = null; this.clearLevels() }
      // A gap between songs or a short pause keeps the tempo; a real stop clears it.
      this.silentFor += dt
      if (this.silentFor > CLUB.forget && this.locked) this.unlock()
    }
    // Coast: the tempo is remembered, not heard. On after 4 bars without a hit, off once
    // hits have run for 2 bars, so a fill or a single thump does not toggle it.
    const gap = (this.t - this.lastHit) / this.period
    if (!this.locked) this.coasting = false
    else if (gap > 16) this.coasting = true
    else if (gap < CLUB.breakGap && this.lastHit - this.hitsSince > 8 * this.period) this.coasting = false
    // On a grid the wash fires with the beat, half a frame early so it lands centred on it.
    const sec = this.section, kicking = gap < CLUB.breakGap
    if (this.pulseLocked && live > 0.02 && (sec === 'groove' || sec === 'drop' || (kicking && (sec === 'intro' || sec === 'build')))) {
      const b = this.beat + CLUB.lead / this.period, n = Math.floor(b)
      if (n !== this.firedBeat && b - n < 0.12 && this.t - this.fireT > Math.max(CLUB.washGap, 0.6 * this.period)) {
        this.firedBeat = n
        this.fireT = this.t
        this.fireAmp = sec === 'intro' ? 0.45 : 1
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
    const o = this.state
    o.section = s; o.pair = goalPair.id; o.pairName = goalPair.name; o.wash = lit; o.strobe = flash
    o.gain = master * (lerp(CLUB.dark, CLUB.bright, glow) + 0.3 * burst)
    o.haze = master * (0.16 + 0.64 * glow + 0.2 * burst) * (s === 'build' ? 0.8 + 0.6 * this.lift : 1)
    o.lift = s === 'build' ? this.lift : 0
    o.bpm = this.readout(dt); o.locked = this.locked; o.coasting = this.coasting
    o.beat = this.beat; o.kickN = this.kickN; o.kickAge = this.t - this.lastHit; o.colors = colors
    return o
  }
}
