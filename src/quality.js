// =====================================================================================
//  QUALITY — decides the render scale from what a frame costs, not from late frames alone.
//
//  A late frame has many causes: the system compositor, a volume overlay, another app. Only
//  a GPU that needs (nearly) the whole refresh interval is helped by fewer pixels. So:
//    step down  frames are late AND the measured GPU time fills the refresh interval,
//               for several seconds in a row. A browser or system frame rate cap also makes
//               every frame late, but then the GPU is idle for most of each interval;
//    step up    after a long calm stretch, and only if the GPU time predicted for the next
//               level still leaves clear headroom. A step up that fails doubles the wait.
//  Without GPU timers it asks for much longer evidence, and stops when a step did not help.
//  Pure module (no DOM, no WebGL), tested by tools/test-quality.mjs. Times are milliseconds.
// =====================================================================================
export const LEVELS = [1, 0.88, 0.77, 0.68, 0.6]

export const TUNING = {
  window: 1000,         // evidence is judged once per window
  long: 1.5,            // a frame is late when it takes this many refresh intervals
  busy: 0.85,           // GPU share of the refresh interval that counts as full...
  calm: 0.7,            // ...and what the next level up may use at most
  fills: 0.5,           // GPU share of the interval really seen; less means something else is waiting
  late: 0.2,            // share of late frames that hurts, with GPU timers
  lateBlind: 0.6,       // the same without GPU timers
  downAfter: 4, downAfterBlind: 10,   // windows in a row
  upAfter: 20, upAfterBlind: 30, upMax: 300,
  cooldown: 8000,       // never two changes closer than this
  relapse: 60000,       // a step down this soon after a step up means the step up failed
  blindHold: 120000,    // pause after a step that did not help
}

const GPU_N = 32

export class QualityGovernor {
  constructor() {
    this.ring = new Float32Array(120)     // recent frame intervals, for the refresh estimate
    this.gpu = new Float32Array(GPU_N)
    this.sortA = new Float32Array(120)
    this.sortB = new Float32Array(GPU_N)
    this.ringN = 0
    this.level = 0
    this.changes = 0
    this.refresh = 16.67                  // frame budget: the display's refresh interval, or the FPS cap's if longer
    this.floor = 0                        // interval of the FPS cap, 0 = none
    this.slower = 0
    this.gpuMs = 0                        // median GPU time of recent frames, 0 = unknown
    this.changedAt = -Infinity; this.upAt = -Infinity; this.holdUntil = -Infinity
    this.backoff = 1
    this.lateAtDown = 0
    this.start = null
    this.restart()
  }

  get scale() { return LEVELS[this.level] }

  /** Set the FPS cap's interval (0 = no cap). The budget is never shorter than that. */
  setBudget(ms) {
    if (ms === this.floor) return
    this.floor = ms
    this.refresh = Math.max(ms, 16.67)    // measured again within a second or two
    this.ringN = 0; this.slower = 0
    this.restart()
  }

  /** Forget the evidence, after a change of resolution, window or world. */
  restart() {
    this.n = 0; this.late = 0; this.cpu = 0; this.sum = 0
    this.gpuN = 0; this.gpuNew = 0
    this.bad = 0; this.good = 0
  }

  /** One frame: interval since the last one, and main-thread time spent in it. */
  frame(ms, cpuMs) {
    this.ring[this.ringN++ % this.ring.length] = ms
    this.n++
    this.sum += ms
    this.cpu += cpuMs
    if (ms > this.refresh * TUNING.long) this.late++
  }

  /** GPU time of one sampled frame. */
  gpuSample(ms) { this.gpu[this.gpuN++ % GPU_N] = ms; this.gpuNew++ }

  /** Mean of the on-time intervals: those near the 10th percentile. Falls at once, rises only after 10 s: a burst of late frames is not a slower display. */
  estimateRefresh() {
    const n = Math.min(this.ringN, this.ring.length)
    if (n < 30) return
    this.sortA.fill(Infinity)
    for (let i = 0; i < n; i++) this.sortA[i] = this.ring[i]
    this.sortA.sort()
    const low = this.sortA[Math.floor(n * 0.1)]
    let sum = 0, k = 0
    for (let i = 0; i < n && this.sortA[i] < low * 1.35; i++) { sum += this.sortA[i]; k++ }
    // Real displays run at >= 60 Hz, so a GPU stuck at 30 fps cannot pass as a 30 Hz display.
    const ms = Math.max(4, this.floor, Math.min(16.9, sum / k))
    this.slower = ms > this.refresh * 1.1 ? this.slower + 1 : 0
    if (this.slower === 0 || this.slower >= 10) { this.refresh = ms; this.slower = 0 }
  }

  gpuMedian() {
    const n = Math.min(this.gpuN, GPU_N)
    this.sortB.fill(Infinity)
    for (let i = 0; i < n; i++) this.sortB[i] = this.gpu[i]
    this.sortB.sort()
    return n ? this.sortB[n >> 1] : 0
  }

  /** Once per frame. True when `scale` has changed. */
  step(now) {
    if (this.start == null) this.start = now
    if (now - this.start < TUNING.window) return false
    this.start = now
    const n = this.n, late = n ? this.late / n : 0, cpu = n ? this.cpu / n : 0, mean = n ? this.sum / n : 0, T = TUNING
    const timed = this.gpuNew >= 2
    this.n = this.late = this.cpu = this.sum = this.gpuNew = 0
    if (n < 10) return false              // hidden tab or a long stall: no evidence either way
    this.estimateRefresh()
    if (timed) this.gpuMs = this.gpuMedian()
    else if (!this.gpuN) this.gpuMs = 0

    const R = this.refresh, up = this.level > 0 ? (LEVELS[this.level - 1] / this.scale) ** 2 : 1
    const bad = timed ? late > T.late && this.gpuMs > T.busy * R && this.gpuMs > T.fills * mean : late > T.lateBlind && cpu < 0.5 * R
    const good = timed ? this.gpuMs * up < T.calm * R : late < 0.02
    this.bad = bad ? this.bad + 1 : 0
    this.good = good ? this.good + 1 : 0
    if (now - this.changedAt < T.cooldown) return false

    if (this.bad >= (timed ? T.downAfter : T.downAfterBlind) && this.level < LEVELS.length - 1 && now > this.holdUntil) {
      // Without a timer the only proof is whether the last step down helped.
      if (!timed && this.level > 0 && late > this.lateAtDown - 0.15) { this.holdUntil = now + T.blindHold; return false }
      if (now - this.upAt < T.relapse) this.backoff = Math.min(T.upMax / T.upAfter, this.backoff * 2)
      this.lateAtDown = late
      return this.go(this.level + 1, now)
    }
    if (this.level > 0 && this.good >= Math.min(T.upMax, (timed ? T.upAfter : T.upAfterBlind) * this.backoff)) {
      this.upAt = now
      return this.go(this.level - 1, now)
    }
    return false
  }

  go(level, now) {
    this.level = level
    this.changedAt = now
    this.changes++
    this.restart()
    return true
  }
}
