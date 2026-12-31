// =====================================================================================
//  NORMALIZE — one loudness for every input, so a microphone drives the picture like a capture.
//
//  Works on the measurements (worklet packets, analyser spectrum), never on the sound itself.
//    gate   the noise floor of the room is learned; what stays near it counts as silence
//    gain   brings the LOUD parts of the song to TARGET. It follows the loudest level so far,
//           which fades by only 0.05 dB/s, so a breakdown stays quiet instead of being pumped up
//  No tone correction. A microphone hears weaker kicks; LEAST in club.js allows for that.
//  gainDb is passed on with the features: whatever compares the song with itself (sections in
//  club.js, the peak envelope in bling.js) takes it off again and never sees the gain move.
//  Pure module (no DOM), tested by tools/test-mic.mjs.
// =====================================================================================
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const power = db => 10 ** (db / 10)
const dB = p => 10 * Math.log10(p + 1e-14)

const FALL = 0.05                // dB/s: how fast the loudest level is forgotten...
const FALL_LATE = 0.6            // ...and once everything has stayed 6 dB below it for LATE seconds
const LATE = 40
const HEADROOM = 5, SETTLE = 30  // dB kept free at first, and s until it is gone: songs start quieter than they get
const FORGET = 8                 // s of silence that end a song, as in bling.js and pulse.js
const OVER = 4                   // dB above the floor that count as music. Room noise moves by about 1 dB, a loud mix by 6
const STEADY_MAX = -36           // dB: an even sound above this is never taken for noise
const HOLD = 0.6                 // s the gate stays open after the last sound above the floor

// All in dB. target: mean level of a loud passage. floor: highest level that is taken for room
// noise at once. A direct capture has no room noise, so its floor is fixed. It is already at a
// good level unless the song or the player is turned down, so it is only lifted when far too
// quiet; more would turn the soft bass notes of an intro into kicks.
const LIVE = {target: -12, min: -6, max: 40, floor: -50}
const DIRECT = {target: -20, min: 0, max: 12, floor: null}
const PROFILES = {mic: LIVE}

export class InputNormalizer {
  constructor() { this.reset('file') }

  /** A new source: 'mic', or anything else for a direct capture or a file. */
  reset(kind = this.kind) {
    this.kind = kind
    this.set = PROFILES[kind] || DIRECT
    this.fast = 0                // mean power of the last 0.1 s, bass counted less
    this.near = 0                // the same with loud packets capped, so a knock does not ring on
    this.heardFor = 0            // s since the source started
    this.floor = null            // dB, room noise
    this.quiet = Infinity        // s since the level was last clearly above the floor
    this.steadyFor = 0; this.steadyDb = null
    this.open = false            // music is playing (false = treat everything as silence)
    this.openFor = 0
    this.live = false            // ...for longer than a click or a cough takes (always true for a direct capture)
    this.forget()
  }

  /** A new song: measure again. The room stays the same. */
  forget() {
    this.sound = 0               // s of music so far
    this.mean = 0; this.ref = 0  // power over the last second, and the loudest of it so far
    this.below = 0               // s spent far below that
    this.gainDb = 0; this.gain = 1
  }

  gate(p, dt) {
    const set = this.set
    this.quiet = (set.floor == null ? p.rms >= 0.0015 : this.above(p, dt)) ? 0 : this.quiet + dt
    this.open = this.quiet < HOLD
    this.openFor = this.open ? this.openFor + dt : 0
    this.live = set.floor == null || this.openFor > HOLD + 0.4
    if (this.quiet > FORGET && this.sound) this.forget()
  }

  /** Is this louder than the room? Learns the room's noise on the way. */
  above(p, dt) {
    const zero = p.rms < 1e-5        // muted, or still starting: says nothing about the room
    if (!zero) this.heardFor += dt
    const x = 0.25 * p.bass + p.mid + p.high, k = 1 - Math.exp(-dt / Math.min(0.1, this.heardFor + 1e-3))
    this.fast += (x - this.fast) * k
    this.near += (Math.min(x, power((this.floor ?? 0) + 12)) - this.near) * k
    const level = dB(this.fast)
    const over = () => dB(this.near) > this.floor + (this.open ? OVER - 1 : OVER)
    if (zero) return this.floor != null && over()
    if (this.floor == null || this.heardFor < 0.3) this.floor = Math.min(level, this.set.floor)
    // A fan or a street louder than expected: noise does not move, music does.
    if (this.steadyDb == null || Math.abs(level - this.steadyDb) > 1.5) { this.steadyDb = level; this.steadyFor = 0 }
    this.steadyFor += dt
    if (level < this.floor) this.floor += (level - this.floor) * (1 - Math.exp(-dt / 0.3))
    else if (this.steadyFor > 20 && level < STEADY_MAX) this.floor = Math.min(level, this.floor + 3 * dt)
    else if (!this.open) this.floor = Math.min(level, this.floor + 0.5 * dt)
    return over()
  }

  /** One analysis packet, changed in place. */
  packet(p, dt) {
    this.gate(p, dt)
    if (this.open) this.follow(p.rms * p.rms, dt)
    const g = this.open ? this.gain : 0, g2 = g * g
    p.rms *= g; p.fftFlux *= g
    p.bass *= g2; p.mid *= g2; p.high *= g2
    if (p.sub != null) p.sub *= g2
    if (!this.open) p.flux = 0   // the worklet's flux is a ratio, so noise would look like music
  }

  follow(pow, dt) {
    const {target, min, max, floor} = this.set
    this.sound += dt
    this.mean += (pow - this.mean) * (1 - Math.exp(-dt / Math.min(1, this.sound)))   // faster at first
    // Loudest level so far. One packet far above it counts at once: the fast limiter.
    const late = this.below > LATE ? FALL_LATE : FALL, fall = power(-late * dt)
    this.ref = Math.max(this.mean, pow / 20, this.ref * fall)
    this.below = this.mean < this.ref / 4 ? this.below + dt : 0
    const spare = floor == null ? 0 : HEADROOM * Math.max(0, 1 - this.sound / SETTLE)
    const want = clamp(target - spare - dB(this.ref), min, max)
    const tau = want < this.gainDb ? 0.1 : this.sound < 3 ? 0.15 : 4
    this.gainDb += (want - this.gainDb) * (1 - Math.exp(-dt / tau))
    this.gain = 10 ** (this.gainDb / 20)
  }
}
