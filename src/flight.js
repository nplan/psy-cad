// =====================================================================================
//  FLIGHT — forward speed. The only thing music can do here is be present or absent: with
//  no music for HOLD seconds the flight eases down to a crawl, and it eases back up when
//  music returns. Beats, loudness, tempo and sections never reach the speed. No imports,
//  so tools/inspect.mjs can replay a run and prove that.
// =====================================================================================
export const HOLD = 2            // s without music before the crawl starts (longer than any beat gap)
const CONFIRM = 0.25             // s of sound that count as music…
const FORGET = 4                 // …and the s in which that count fades, so a lone click never adds up
const KNOB_TAU = 0.35            // s: how quickly a moved speed knob is followed
const SETTLE = 4.74              // a critically damped spring is within 5% after 4.74 / ω seconds

/** Steady yes/no from the raw "there is sound right now" flag. */
export class MusicPresence {
  constructor() { this.present = false; this.quiet = Infinity; this.heard = 0 }
  step(dt, sound) {
    if (sound) {
      this.quiet = 0
      this.heard = Math.min(CONFIRM, this.heard + dt)
      if (this.heard >= CONFIRM - 1e-9) this.present = true
    } else {
      this.quiet += dt
      this.heard = Math.max(0, this.heard - dt * CONFIRM / FORGET)
      if (this.quiet >= HOLD - 1e-9) { this.present = false; this.heard = 0 }
    }
    return this.present
  }
}

export class Flight {
  constructor() {
    this.presence = new MusicPresence()
    this.mix = 0                 // 0 = crawl, 1 = full Flight speed
    this.rate = 0
    this.vel = 0
  }
  /**
   * One frame. speed = Flight speed in world units per second, idle = crawl as a share of
   * it, ease = seconds for the change. Returns the distance flown.
   */
  step(dt, {speed, idle = 0.1, ease = 2.5, sound = false}) {
    const target = this.presence.step(dt, sound) ? 1 : 0
    // Critically damped: starts and ends gently, never overshoots, stable at any dt.
    const w = SETTLE / Math.max(0.1, ease), e = Math.exp(-w * dt)
    const x = this.mix - target, k = this.rate + w * x
    this.mix = target + (x + k * dt) * e
    this.rate = (this.rate - w * k * dt) * e
    const want = speed * (idle + (1 - idle) * Math.max(0, Math.min(1, this.mix)))
    this.vel += (want - this.vel) * (1 - Math.exp(-dt / KNOB_TAU))
    return dt * this.vel
  }
}

/**
 * Check a recorded run: rows of {z, sound, present} at a fixed dt, flown with constant
 * settings. Two independent rules:
 *   1. music presence may only end after HOLD seconds without any sound;
 *   2. replaying the presence through a fresh Flight must reproduce the path.
 * Anything else that moves the camera (a beat, loudness, a section) breaks rule 2, and a
 * presence flag that follows the beat breaks rule 1.
 */
export function checkFlight(rows, dt, settings) {
  const flight = new Flight()
  let quiet = Infinity, was = false, z = null, maxError = 0, changes = 0
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    quiet = r.sound ? 0 : quiet + dt
    if (r.present !== was) {
      changes++
      if (!r.present && quiet < HOLD - 1e-6) return {ok: false, changes, maxError, reason: `flight slowed after only ${quiet.toFixed(2)} s of silence (step ${i + 1})`}
      was = r.present
    }
    const dz = flight.step(dt, {...settings, sound: r.sound})
    if (flight.presence.present !== r.present) return {ok: false, changes, maxError, reason: `music presence does not follow the sound flag (step ${i + 1})`}
    z = z === null ? r.z : z + dz
    maxError = Math.max(maxError, Math.abs(z - r.z))
    if (!(maxError < 1e-7)) return {ok: false, changes, maxError, reason: `the camera moved in a way that music presence does not explain (step ${i + 1}, off by ${maxError.toExponential(1)})`}
  }
  return {ok: true, changes, maxError, reason: ''}
}
