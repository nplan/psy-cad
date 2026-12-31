// =====================================================================================
//  PACE — the FPS cap: decides at every requestAnimationFrame tick whether to draw.
//
//  When the display runs at a multiple of the cap (60, 120 or 240 Hz with a 60 fps cap) every
//  n-th tick is drawn, so the spacing is perfectly even. Otherwise (75, 144 Hz) the elapsed
//  time is accumulated and a frame is drawn whenever 1 / cap seconds are due: right on average.
//  Skipped ticks do nothing at all. The caller measures dt between drawn frames, so time,
//  flight and beat phase never depend on the cap.
//  Pure module (no DOM), tested by tools/test-pace.mjs. Times are milliseconds.
// =====================================================================================
const N = 60            // ticks in the display estimate
const EVEN = 0.03       // how close to a whole multiple counts as one

export class FramePacer {
  constructor() {
    this.ring = new Float64Array(N); this.sorted = new Float64Array(N)
    this.n = 0
    this.tick = 0          // estimated display interval, 0 = not known yet
    this.prev = null       // last tick
    this.drawn = null      // last drawn tick
    this.owed = 0          // accumulated time not yet turned into a frame
  }

  estimate() {
    const count = Math.min(this.n, N)
    this.sorted.fill(Infinity)
    for (let i = 0; i < count; i++) this.sorted[i] = this.ring[i]
    this.sorted.sort()
    // Mean of the on-time ticks: late ones say nothing about the display.
    const low = this.sorted[count >> 2]
    let sum = 0, k = 0
    for (let i = 0; i < count; i++) if (this.sorted[i] > low * 0.7 && this.sorted[i] < low * 1.35) { sum += this.sorted[i]; k++ }
    this.tick = sum / k
  }

  /** One animation tick. cap: frames per second, 0 = off. True when this tick should be drawn. */
  due(now, cap) {
    const dt = this.prev == null ? 0 : now - this.prev
    this.prev = now
    if (dt > 0 && dt < 250) {
      this.ring[this.n++ % N] = dt
      if (this.n >= 10 && this.n % 15 === 0 || this.n === 10) this.estimate()
    }
    const since = this.drawn == null ? Infinity : now - this.drawn
    let draw = true
    if (cap > 0 && since !== Infinity) {
      const want = 1000 / cap, ratio = this.tick ? want / this.tick : 0, whole = Math.round(ratio)
      if (ratio && ratio < 1 + EVEN) this.owed = 0          // the display is not faster than the cap
      else if (ratio && Math.abs(ratio - whole) < EVEN * whole) { draw = since > (whole - 0.5) * this.tick; this.owed = 0 }
      else {
        this.owed += dt
        // Up to a quarter frame early, for jittery ticks; the debt keeps the average right.
        draw = this.owed >= want - Math.min(1, want / 4)
        // After a stall start afresh instead of catching up with a burst.
        if (draw) this.owed = Math.min(this.owed - want, want)
      }
    }
    if (draw) this.drawn = now
    return draw
  }

  /** Shortest interval the cap allows, for the quality scaler's frame budget. */
  static budget(cap) { return cap > 0 ? 1000 / cap : 0 }
}
