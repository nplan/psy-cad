// =====================================================================================
//  BLING — signals, glitter, streaks, fog and blur that grow with the song.
//
//  BlingDirector turns the music into one slow "peak envelope" (0..1) and a level per effect:
//    - loudness over the last seconds, compared with the loudest this song has been so far;
//    - in Club style also the detected section: small in an intro, growing through a build,
//      1 only on a drop. A song that stays loud without a drop gets close to it (0.92) after a
//      while. Without a section (club: null) the loudness decides alone;
//    - silence takes everything down to 0.
//  Kicks launch signals and hats launch smaller ones: four pulse slots that the line shader
//  (fly3d.js) moves along traces, edges and text rows. Light only: nothing here reaches the
//  camera or the flight. Pure module (no DOM, no WebGL), tested by tools/test-bling.mjs.
// =====================================================================================
import {clamp, clamp01, lerp} from './features.js'

const smooth01 = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t) }

export const BLING = {
  loudTau: 1.5,          // s, loudness averaging
  peakFall: 0.02,        // dB/s: how fast the song's own peak (and its quietest level) is forgotten
  relLo: -9, relHi: -1,  // dB below the peak that count as nothing and as full
  start: 0.18,           // share of the envelope allowed before the song has shown any contrast
  settle: 75,            // s until even an evenly loud song may reach the full envelope
  dropTrust: 4,          // s a drop without a build before it needs to reach the full envelope
  plateau: [12, 30], plateauTop: 0.92,   // s of loud groove without a drop until it counts as the peak, and how high
  forget: 8,             // s of silence after which the next sound is a new song
  speed: 1.9,            // world units per second of a signal
  life: 0.95,            // s, a kick signal
  hatLife: 0.45,         // s, a hat signal
  kickGap: 0.32,         // s; three kick slots, so a signal is always over before its slot is reused
  twinkle: 2.6,          // glitter flashes per second and element
}
const KICK_SLOTS = 3, HAT = 3

/**
 * How much of each effect the knobs allow (0..4), written into `out`. The music comes on top.
 * fxIntensity: the app's Intensity slider as a multiplier, 0..2 (S.fxIntensity in main.js).
 */
export function blingAmounts(cfg, out = {}, fxIntensity = 1) {
  const all = Math.max(0, cfg.bling ?? 1) * clamp(fxIntensity, 0, 2)
  const amount = v => Math.min(4, all * Math.max(0, v ?? 1))
  out.signals = amount(cfg.blingSignals)
  out.glitter = amount(cfg.blingGlitter)
  out.streaks = amount(cfg.blingStreaks)
  out.fog = amount(cfg.blingFog)
  out.blur = amount(cfg.blingBlur)
  return out
}

export class BlingDirector {
  constructor() {
    this.amounts = {}
    this.state = {
      env: 0, target: 0, rel: 0, air: 0, hat: 0, loudDb: null, peakDb: null,
      signals: 0, glitter: 0, streaks: 0, fog: 0, blur: 0, amounts: this.amounts, clock: 0,
      // Pulse slots for the shaders: distance travelled, brightness, share of elements lit, salt.
      head: new Float32Array(4), amp: new Float32Array(4), share: new Float32Array(4), salt: new Float32Array(4),
    }
    this.age = new Float64Array(4).fill(1e9)
    this.force = new Float64Array(4)
    this.next = 0; this.count = 0
    this.lastKick = 1e9; this.lastHat = 1e9
    this.highSlow = 0
    this.reset()
  }

  /** A new song: forget its loudness, keep what is on screen. */
  reset() { this.pow = null; this.peak = this.low = null; this.heard = 0; this.silent = 0; this.introFor = 0; this.built = 0; this.trust = 0; this.loudFor = 0 }

  launch(slot, age, strength, share) {
    this.age[slot] = age
    this.force[slot] = strength
    this.state.share[slot] = share
    this.state.salt[slot] = (this.count++ % 61) + 1
  }

  /** Loudness against the song's own peak so far. Returns how far the song has shown its range. */
  listen(feat, dt) {
    const s = this.state
    const p = 10 ** (clamp((feat.aDb + (feat.rmsDb ?? feat.aDb)) / 2 - (feat.gainDb ?? 0), -80, 0) / 10)
    if (this.pow == null) this.pow = p
    this.pow += (p - this.pow) * (1 - Math.exp(-dt / BLING.loudTau))
    this.heard += dt
    const db = 10 * Math.log10(this.pow)
    this.peak = this.peak == null ? db : Math.max(db, this.peak - BLING.peakFall * dt)
    this.low = this.low == null || this.heard < 1 ? db : Math.min(db, this.low + BLING.peakFall * dt)
    s.loudDb = db; s.peakDb = this.peak
    s.rel = smooth01(BLING.relLo, BLING.relHi, db - this.peak)
    return clamp01(Math.max((this.peak - this.low - 2) / 6, this.heard / BLING.settle))
  }

  /** Where the envelope is heading. */
  goal(shown, club, dt) {
    const {rel} = this.state
    const byLoudness = (0.1 + 0.9 * rel ** 1.5) * lerp(BLING.start, 1, shown)
    if (!club) return byLoudness
    this.introFor = club.section === 'intro' ? this.introFor + dt : 0
    // A drop out of a build opens at once. Without one it may be a stray fill in a break, so it
    // has to last a few seconds, and be loud, before it counts in full.
    this.built = club.section === 'build' || club.section === 'blackout' ? 2 : Math.max(0, this.built - dt)
    this.trust = club.section !== 'drop' ? 0 : this.built > 0 ? 1 : Math.min(1, this.trust + dt / BLING.dropTrust)
    // Plenty of songs never have a drop: their peak is a long loud groove. After a drop it takes longer.
    if (club.section === 'drop') this.loudFor = -30
    else this.loudFor = clamp(this.loudFor + (club.section === 'groove' && rel > 0.7 ? dt : -0.5 * dt), -30, BLING.plateau[1])
    switch (club.section) {
      case 'drop': return lerp(0.45, 1, clamp01(rel * 1.6) * this.trust * this.trust)
      case 'groove': return lerp(0.25 + 0.4 * rel, BLING.plateauTop * rel, smooth01(...BLING.plateau, this.loudFor))
      case 'build': return lerp(0.22, 0.85, club.lift)
      case 'breakdown': return 0.14
      case 'blackout': return 0.06
      // Music without a clear kick never leaves the intro: loudness takes over after a while.
      default: return lerp(0.06 + 0.1 * rel, byLoudness, smooth01(25, 60, this.introFor))
    }
  }

  /**
   * One frame. feat: FeatureEngine output or null; live: 0..1; club: ClubDirector state or null;
   * kickAges: seconds since each new kick; high: 0..1 high-band level; cfg: the knobs;
   * fxIntensity: the shared Intensity multiplier, 0..2, 1 = the slider at 50%.
   * Returns the same object every time, updated in place.
   */
  step(dt, {feat = null, live = 0, club = null, kickAges = null, high = 0, cfg, fxIntensity = 1, reduced = false}) {
    dt = clamp(dt, 0, 0.5)
    const s = this.state, on = !!(feat && feat.live) && live > 0.02
    let target = 0, air = 0
    if (on) {
      if (this.silent > BLING.forget) this.reset()
      this.silent = 0
      const shown = this.listen(feat, dt)
      target = this.goal(shown, club, dt) * clamp01(live)
      // Air: open, quiet stretches between louder ones. This is where the fog gathers.
      air = club ? (club.section === 'breakdown' ? 1 : club.section === 'build' ? 1 - 0.6 * club.lift : 0)
        : clamp01((this.peak - this.low - 4) / 5) * (1 - s.rel)
      air *= clamp01(live)
    } else this.silent += dt
    // A drop opens within a beat, everything else swells and sinks over seconds.
    const sec = club && club.section
    const tau = !on ? 0.9 : target > s.env ? (sec === 'drop' ? 0.3 : 1.4) : sec === 'blackout' ? 0.3 : 2.0
    s.target = target
    s.env += (target - s.env) * (1 - Math.exp(-dt / tau))
    s.air += (air - s.air) * (1 - Math.exp(-dt / (on ? 1.6 : 0.9)))
    if (!on && s.env < 1e-4) s.env = 0
    if (!on && s.air < 1e-4) s.air = 0

    // Hats: the high band against its own slow average.
    const hi = on ? clamp01(high) : 0
    this.highSlow += (hi - this.highSlow) * (1 - Math.exp(-dt / 0.25))
    s.hat += (hi - s.hat) * (1 - Math.exp(-dt / (hi > s.hat ? 0.008 : 0.16)))

    // Signals. A slot keeps the share it was launched with, so nothing blinks on half-way.
    this.lastKick += dt; this.lastHat += dt
    for (let i = 0; i < 4; i++) this.age[i] += dt
    if (on && kickAges) for (let i = 0; i < kickAges.length; i++) {
      const k = kickAges[i], age = clamp(typeof k === 'object' ? k.age : k, 0, 0.1)
      if (this.lastKick - age < BLING.kickGap) continue
      this.lastKick = age
      this.launch(this.next, age, 1, 0.08 + 0.3 * s.env)
      this.next = (this.next + 1) % KICK_SLOTS
    }
    if (on && hi - this.highSlow > 0.16 && this.lastHat > BLING.hatLife) {
      this.lastHat = 0
      this.launch(HAT, 0, 0.55, 0.05 + 0.14 * s.env)
    }

    const a = blingAmounts(cfg, this.amounts, fxIntensity), e = s.env
    s.signals = a.signals * e ** 1.2
    s.glitter = a.glitter * e ** 1.4 * (0.25 + 0.75 * s.hat) * (reduced ? 0.4 : 1)
    s.streaks = a.streaks * smooth01(0.5, 0.95, e)
    s.fog = a.fog * Math.min(1, 0.6 * e + 0.8 * s.air)
    s.blur = a.blur * Math.min(1, e * e + 0.45 * s.air)
    for (let i = 0; i < 4; i++) {
      const u = this.age[i] / (i === HAT ? BLING.hatLife : BLING.life)
      s.head[i] = Math.min(this.age[i], 2) * BLING.speed
      s.amp[i] = u < 1 ? s.signals * this.force[i] * Math.min(1, u * 12) * (1 - u * u) : 0
    }
    s.clock = (s.clock + dt * BLING.twinkle) % 4096
    return s
  }
}
