// =====================================================================================
//  STAGE — which worlds are on screen, and how one hands over to the next.
//
//  Two worlds never cut and never just cross-dissolve: each one owns a stretch of the flight path
//  (a depth window, see uWin in fly3d.js). There are two uses:
//    sweep   a world is picked. The border between the old world and the new one starts in the
//            distance and runs towards the camera within SWEEP seconds;
//    tour    the All world strings the others together. The borders stand still in the world and the
//            camera flies through them.
//  Both can happen at once, so parts() returns every world to draw with its window, far to near.
//  Music decides none of this.
//  Pure module (no DOM, no WebGL), tested by tools/test-stage.mjs.
// =====================================================================================
const clamp01 = x => Math.max(0, Math.min(1, x))
const lerp = (a, b, k) => a + (b - a) * k

/**
 * Everything that differs per world outside its own drawing.
 *   speed, sway   flight speed and camera sway at the same knob value
 *   fog, fogFrom  view depth, and the share of it where the fade begins
 *   light, haze   Club: light left at full wash, and haze. Dense or text-heavy worlds need less
 *   trail         share of the trails; small text smears easily
 *   signals ...   bling. Reading worlds keep fog and blur low so their text stays sharp
 */
export const LOOKS = {
  pcb3d:   {speed: 1.02, sway: 0.4,  fog: 7.8, fogFrom: 0.18, light: 0.85, haze: 4.8, trail: 1,   signals: 1,   glitter: 1,   air: 1,   mist: 1,   blur: 1},
  chip:    {speed: 0.9,  sway: 0.36, fog: 7.8, fogFrom: 0.16, light: 0.72, haze: 3.4, trail: 1,   signals: 1,   glitter: 1,   air: 1,   mist: 1,   blur: 1},
  mech:    {speed: 0.9,  sway: 0.32, fog: 8.6, fogFrom: 0.18, light: 0.55, haze: 1.9, trail: 1,   signals: 1,   glitter: 1,   air: 1,   mist: 0.8, blur: 0.6},
  tables:  {speed: 1.12, sway: 0.38, fog: 7.4, fogFrom: 0.12, light: 0.78, haze: 2.4, trail: 1,   signals: 0.8, glitter: 0.8, air: 0.7, mist: 0.5, blur: 0.3},
  drawing: {speed: 0.76, sway: 0.28, fog: 7.8, fogFrom: 0.18, light: 0.78, haze: 3.1, trail: 0.3, signals: 0.9, glitter: 0.8, air: 0.7, mist: 0.5, blur: 0.3},
  code:    {speed: 0.76, sway: 0.28, fog: 7.8, fogFrom: 0.18, light: 0.67, haze: 2.5, trail: 0.3, signals: 0.8, glitter: 0.8, air: 0.7, mist: 0.5, blur: 0.3},
}
const LOOK_KEYS = Object.keys(LOOKS.pcb3d)
export const lookOf = type => LOOKS[type] || LOOKS.pcb3d

/** One camera for every world of the All tour. */
export const TOUR_RIG = {speed: 0.92, sway: 0.34}
export const rigFor = type => type === 'all' ? TOUR_RIG : lookOf(type)

export const STAGE = {
  sweep: 1.3,        // s, a change of world
  view: 11,          // nothing is drawn further ahead than this
  soft: 2.6,         // depth over which the two worlds of a sweep overlap
  tourSoft: 2.0,     // the same at a border of the tour
}
const FAR = 1e5
/** Border of a sweep at time u (0..1): fast in the distance, slower as it comes close. */
export const sweepAt = u => { const e = 1 - (1 - u) ** 1.7; return lerp(STAGE.view * 0.72, -STAGE.soft * 0.55, e) }

/**
 * The tour: every world for one stretch of the flight, in order, again and again. It can start with
 * one world loaded: a stretch goes on until the next world is ready, and a border is only ever set
 * out of sight. skip(entry): a world that could not be loaded and is left out.
 */
export class Tour {
  constructor(entries, skip = () => false) {
    this.entries = entries
    this.skip = skip
    this.length = 16
    this.enter(0)
  }
  /** Index of the world that follows index i. */
  following(i) {
    const n = this.entries.length
    for (let k = 1; k <= n; k++) if (!this.skip(this.entries[(i + k) % n])) return (i + k) % n
    return Math.max(0, i)
  }
  /** Begin at flight distance z. `after` = the type on screen, so the tour opens with the next one that is loaded. */
  enter(z, after = '') {
    let index = this.following(this.entries.findIndex(e => e.type === after))
    for (let k = 0; k < this.entries.length && !this.entries[index].world.ready; k++) index = this.following(index)
    // The first stretch began long ago, so there is no seam at the start.
    this.stretches = [{index, from: z - 100, first: true}]
    this.end = z + this.length   // where the last stretch ends
  }
  /** Stretches in view: [{entry, from, to, first}], near to far. A changed length counts from the next border on. */
  segments(z, view) {
    const {stretches: list} = this, edge = z + view + STAGE.tourSoft
    while (this.end < edge) {
      const index = this.following(list[list.length - 1].index)
      if (!this.entries[index].world.ready) { this.end = edge; break }
      list.push({index, from: this.end, first: false})
      this.end += this.length
    }
    while (list.length > 1 && list[1].from < z - STAGE.tourSoft) list.shift()
    return list.map((s, i) => ({entry: this.entries[s.index], from: s.from, to: i + 1 < list.length ? list[i + 1].from : this.end, first: s.first}))
  }
}

export class Stage {
  constructor() {
    this.now = null; this.old = null; this.next = null
    this.t = 1
    this.pool = []
    this.view = {n: 0, at: [], look: {...LOOKS.pcb3d}}
  }
  get busy() { return this.t < 1 }

  /** Bring a world on. cut: at once, for the first one. During a sweep the newest request waits its turn. */
  show(entry, cut = false) {
    if (cut || !this.now) { this.now = entry; this.old = this.next = null; this.t = 1; return }
    if (this.busy) { this.next = entry; return }
    if (entry.id === this.now.id) return
    this.old = this.now; this.now = entry; this.t = 0
  }
  step(dt) {
    if (!this.busy) return
    this.t = Math.min(1, this.t + dt / STAGE.sweep)
    if (this.t < 1) return
    this.old = null
    const n = this.next
    this.next = null
    if (n) this.show(n)
  }

  add(entry, lo, loSoft, hi, hiSoft, from) {
    const {view} = this, p = view.at[view.n] || (view.at[view.n] = {entry: null, win: [0, 0, 0, 0], share: 0, lo: 0, door: null})
    p.entry = entry; p.lo = lo; p.door = from
    p.win[0] = lo > -FAR ? lo - loSoft / 2 : -2; p.win[1] = lo > -FAR ? lo + loSoft / 2 : -1
    p.win[2] = hi < FAR ? hi - hiSoft / 2 : FAR; p.win[3] = hi < FAR ? hi + hiSoft / 2 : 2 * FAR
    if (p.win[3] <= 0 || p.win[0] >= STAGE.view || p.win[3] <= p.win[0]) return
    // How much of the picture it fills: near things count more. It grows from nothing as the world comes into view.
    p.share = Math.max(0.001, (Math.exp(-Math.max(0, lo) / 3) - Math.exp(-Math.max(0, hi) / 3)) * clamp01((STAGE.view - p.win[0]) / 2))
    view.n++
  }
  split(entry, z, lo, loSoft, hi, hiSoft) {
    if (!entry.world.tour) return this.add(entry, lo, loSoft, hi, hiSoft, null)
    const S = STAGE.tourSoft
    for (const s of entry.world.tour.segments(z, STAGE.view)) {
      const a = s.from - z, b = s.to - z, near = a > lo, far = b < hi
      // The first stretch of a tour has no start.
      this.add(s.entry, near ? a : lo, near ? S : loSoft, far ? b : hi, far ? S : hiSoft, s.first ? null : s.from)
    }
  }

  /** Worlds to draw at flight distance z, far to near: {n, at: [{entry, win, share, door}], look}. Reused result. */
  parts(z) {
    const {view} = this
    view.n = 0
    if (!this.now) return view
    if (this.busy) {
      const b = sweepAt(this.t), s = STAGE.soft
      this.split(this.now, z, b, s, FAR, 0)
      this.split(this.old, z, -FAR, 0, b, s)
    } else this.split(this.now, z, -FAR, 0, FAR, 0)
    // Few parts, so a simple sort in place.
    const {at, n} = view
    for (let i = 1; i < n; i++) for (let j = i; j > 0 && at[j].lo > at[j - 1].lo; j--) { const t = at[j]; at[j] = at[j - 1]; at[j - 1] = t }
    let sum = 0
    for (let i = 0; i < n; i++) sum += at[i].share
    for (const k of LOOK_KEYS) view.look[k] = 0
    for (let i = 0; i < n; i++) {
      at[i].share /= sum
      const l = lookOf(at[i].entry.type)
      for (const k of LOOK_KEYS) view.look[k] += l[k] * at[i].share
    }
    return view
  }
}
