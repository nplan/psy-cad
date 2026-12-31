// =====================================================================================
//  CHIP LAYOUT — an invented but believable VLSI die, drawn as lines and quads.
//
//  A die is a stack of planes, top metal first: M6 with bond pads and power straps, M5 to M2 with
//  Manhattan routing that alternates in direction, M1 with the standard cell rails, the
//  poly / diffusion plane with the transistors, and the backside with its microbumps. The
//  floorplan holds SRAM macros, a datapath, an analog corner (PLL with a spiral inductor), rows
//  of standard cells, an IO ring and a seal ring.
//
//  Every net gets its own free tracks and a via at each change of layer, and one seed and one
//  running length across all its layers, so a signal (src/bling.js) runs along the wire, down the
//  via and on in the next metal. The clock is an H-tree whose length counts from the root, so
//  its pulses spread out from the middle.
//
//  Through-silicon vias stand at the same places in every die and are one die pitch long, which
//  joins a stack of dies without a seam. Pure maths, tested by tools/test-chip.mjs.
// =====================================================================================
export const DIE_W = 2.9, DIE_H = 2.0        // half size of a die, world units
export const CORE_W = 2.28, CORE_H = 1.42    // half size inside the IO ring
export const PLANES = ['M6', 'M5', 'M4', 'M3', 'M2', 'M1', 'poly', 'back']
export const PLANE_Z = [0, 0.44, 0.84, 1.2, 1.52, 1.8, 2.0, 2.5]
export const DIE_PITCH = 3.8                 // depth from one die to the next: the gap shows the whole next die
const M6 = 0, M5 = 1, M4 = 2, M3 = 3, M2 = 4, M1 = 5, POLY = 6, BACK = 7

// Colour roles, see roleColor() in fly3d.js.
const ROLE = [1, 0, 2, 1, 0, 5, 2, 5], VIA = 4, PAD = 3, PALE = 6
// Routing layers: running direction, track pitch, wire width, brightness.
const TRACK = {
  [M5]: {dir: 1, pitch: 0.034, w: 0.0098, a: 0.62},
  [M4]: {dir: 0, pitch: 0.026, w: 0.0078, a: 0.56},
  [M3]: {dir: 1, pitch: 0.019, w: 0.0056, a: 0.5},
  [M2]: {dir: 0, pitch: 0.0155, w: 0.0046, a: 0.46},
}
const ROW = 0.0605, CPP = 0.0152             // standard cell row height and gate pitch

/** The two floorplans. Blocks are [x0, y0, x1, y1]. */
export const FLOORPLANS = [
  {
    name: 'compute', seed: 11, nets: 2100, clock: [0.12, 0.1],
    sram: [[-2.22, 0.34, -1.0, 1.36], [-0.86, 0.66, 0.42, 1.36], [-2.22, -1.36, -1.36, -0.42]],
    datapath: [[0.92, -0.62, 2.2, 0.52]],
    analog: [[1.28, 0.72, 2.22, 1.38]],
  },
  {
    name: 'memory', seed: 47, nets: 1700, clock: [-0.1, -0.06],
    sram: [[-2.22, 0.3, -0.52, 1.36], [0.5, 0.3, 2.22, 1.36], [0.72, -1.36, 2.22, -0.36]],
    datapath: [[-0.95, -1.34, 0.42, -0.46]],
    analog: [[-2.22, -1.36, -1.2, -0.4]],
  },
]

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Lines (10 floats, as in Fly3DContext.createLineVAO), their running length, and quads. */
class Mesh {
  constructor() { this.lines = []; this.path = []; this.quads = [] }
  /** Returns the running length at the end, for the next piece of the same net. */
  line(x0, y0, z0, x1, y1, z1, w, a, role, seed, from = 0) {
    const to = from + Math.hypot(x1 - x0, y1 - y0, z1 - z0)
    this.lines.push(x0, y0, z0, x1, y1, z1, w, a, role, seed)
    this.path.push(from, to)
    return to
  }
  rect(x0, y0, x1, y1, z, w, a, role, seed) {
    let s = this.line(x0, y0, z, x1, y0, z, w, a, role, seed)
    s = this.line(x1, y0, z, x1, y1, z, w, a, role, seed, s)
    s = this.line(x1, y1, z, x0, y1, z, w, a, role, seed, s)
    this.line(x0, y1, z, x0, y0, z, w, a, role, seed, s)
  }
  /** Rectangle with cut corners. */
  ring(hx, hy, cut, z, w, a, role, seed) {
    const p = [[-hx + cut, -hy], [hx - cut, -hy], [hx, -hy + cut], [hx, hy - cut], [hx - cut, hy], [-hx + cut, hy], [-hx, hy - cut], [-hx, -hy + cut]]
    let s = 0
    for (let i = 0; i < 8; i++) { const q = p[(i + 1) % 8]; s = this.line(p[i][0], p[i][1], z, q[0], q[1], z, w, a, role, seed, s) }
  }
  /** shape: 0 rounded square, 1 disc, 2 ring, 3 soft fill. */
  quad(x, y, z, hx, hy, shape, role, seed, a) { this.quads.push(x, y, z, hx, hy, 0, shape, role, seed, a) }
  pack() { return {lines: new Float32Array(this.lines), path: new Float32Array(this.path), quads: new Float32Array(this.quads)} }
}

const hits = (b, x0, y0, x1, y1, m = 0) => x1 > b[0] - m && x0 < b[2] + m && y1 > b[1] - m && y0 < b[3] + m

/** Free tracks of one routing layer. No two wires of a layer ever touch. */
class Tracks {
  constructor(layer, blocks) { Object.assign(this, TRACK[layer]); this.layer = layer; this.used = new Map(); this.blocks = blocks }
  free(i, a, b) {
    const at = i * this.pitch, gap = this.pitch * 0.9
    for (const k of this.blocks) if (this.dir ? hits(k, at, a, at, b, 0.01) : hits(k, a, at, b, at, 0.01)) return false
    const u = this.used.get(i)
    if (u) for (let j = 0; j < u.length; j += 2) if (b + gap > u[j] && a - gap < u[j + 1]) return false
    return true
  }
  take(i, a, b) { const u = this.used.get(i); if (u) u.push(a, b); else this.used.set(i, [a, b]) }
  /** Nearest free track to `at` for a wire from a to b: its position, or null. */
  claim(at, a, b, reach = 5) {
    if (a > b) [a, b] = [b, a]
    const i0 = Math.round(at / this.pitch)
    for (let k = 0; k <= reach * 2; k++) {
      const i = i0 + (k & 1 ? -1 : 1) * ((k + 1) >> 1)
      if (this.free(i, a, b)) { this.take(i, a, b); return i * this.pitch }
    }
    return null
  }
}

/** Positions of the through-silicon vias: the same in every die and mirror-symmetric. */
export function tsvSites() {
  const out = []
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    for (let i = 0; i < 15; i++) out.push([sx * (0.11 + i * 0.152), sy * 1.52, 0.013])
    for (let i = 0; i < 9; i++) out.push([sx * 2.38, sy * (0.09 + i * 0.158), 0.013])
    // Four arrays around the middle of the die.
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) out.push([sx * (0.62 + i * 0.062), sy * (0.2 + j * 0.062), 0.0105])
  }
  return out
}

/** Build one die in small steps (see src/steps.js). Returns packed meshes per plane and per layer gap. */
export function* dieSteps(plan) {
  const rng = mulberry32(plan.seed), pick = list => list[Math.floor(rng() * list.length)]
  // base = the skeleton, always drawn; nets = signals, thinned out by the density knob;
  // fine = small detail, only near the camera.
  const base = PLANES.map(() => new Mesh()), nets = PLANES.map(() => new Mesh()), fine = PLANES.map(() => new Mesh())
  const vias = PLANES.map(() => new Mesh())   // from plane i to i + 1
  const Z = PLANE_Z
  const macros = [...plan.sram, ...plan.datapath, ...plan.analog]
  const inMacro = (x, y, m = 0) => macros.some(b => hits(b, x, y, x, y, m))
  const low = macros, high = plan.analog
  const T = {[M5]: new Tracks(M5, high), [M4]: new Tracks(M4, high), [M3]: new Tracks(M3, low), [M2]: new Tracks(M2, low)}

  const viaDown = (l, x, y, seed, s, size = 0.0062) => {
    vias[l].quad(x, y, Z[l], size, size, 0, VIA, seed, 0.62)
    return vias[l].line(x, y, Z[l], x, y, Z[l + 1], size * 0.62, 0.5, VIA, seed, s)
  }
  /** One wire on its routing layer from a to b at track position `at`. */
  const wire = (l, at, a, b, seed, s, mesh = nets[l], w = 1) => {
    const t = TRACK[l]
    return t.dir ? mesh.line(at, a, Z[l], at, b, Z[l], t.w * w, t.a, ROLE[l], seed, s) : mesh.line(a, at, Z[l], b, at, Z[l], t.w * w, t.a, ROLE[l], seed, s)
  }

  // ---- Seal ring on every plane, so the die edge frames the flight -------------------------
  for (let l = 0; l < PLANES.length; l++) {
    const top = l === M6
    base[l].ring(DIE_W, DIE_H, 0.16, Z[l], top ? 0.012 : 0.006, top ? 0.8 : 0.34, l === BACK ? 5 : PAD, 0.21 + l * 0.07)
    if (l < POLY) base[l].ring(DIE_W - 0.045, DIE_H - 0.045, 0.14, Z[l], 0.005, 0.32, ROLE[l], 0.27 + l * 0.07)
  }

  // ---- IO ring: bond pads, their cells and the ring buses ----------------------------------
  const ioY = DIE_H - 0.2, ioX = DIE_W - 0.2, pads = []
  for (let i = 0; i < 24; i++) for (const s of [-1, 1]) pads.push([(i - 11.5) * 0.212, s * ioY, 0, -s])
  for (let i = 0; i < 15; i++) for (const s of [-1, 1]) pads.push([s * ioX, (i - 7) * 0.212, -s, 0])
  pads.forEach(([x, y, nx, ny], i) => {
    const seed = (i * 0.618034) % 1, power = i % 6 < 2
    base[M6].quad(x, y, Z[M6], 0.062, 0.062, 0, PAD, seed, 0.62)
    base[M6].rect(x - 0.083, y - 0.083, x + 0.083, y + 0.083, Z[M6], 0.0042, 0.5, ROLE[M6], seed)
    // The IO cell below: a long box from the pad inwards, on several layers.
    const deep = 0.36, hw = 0.086, cx = x + nx * deep / 2, cy = y + ny * deep / 2, hx = nx ? deep / 2 + 0.05 : hw, hy = ny ? deep / 2 + 0.05 : hw
    for (const [l, k] of [[M4, 1], [M2, 0.94], [POLY, 0.9]]) base[l].rect(cx - hx * k, cy - hy * k, cx + hx * k, cy + hy * k, Z[l], 0.0036, 0.3, ROLE[l], seed)
    for (let f = 0; f < 9; f++) {   // ESD transistor fingers
      const o = (f - 4) * 0.0175
      if (nx) fine[POLY].line(cx - 0.11, cy + o, Z[POLY], cx + 0.11, cy + o, Z[POLY], 0.0042, 0.4, 3, seed)
      else fine[POLY].line(cx + o, cy - 0.11, Z[POLY], cx + o, cy + 0.11, Z[POLY], 0.0042, 0.4, 3, seed)
    }
    for (let v = 0; v < 4; v++) viaDown(M6, x + (v & 1 ? 0.034 : -0.034), y + (v & 2 ? 0.034 : -0.034), seed, 0, 0.0085)
    if (power) {   // wide power feed on M6 to the straps
      const len = 0.42
      for (const o of [-0.022, 0.022]) base[M6].line(x + ny * o + nx * 0.083, y + nx * o + ny * 0.083, Z[M6], x + ny * o + nx * len, y + nx * o + ny * len, Z[M6], 0.0055, 0.55, ROLE[M6], seed)
    }
  })
  for (const [l, off] of [[M5, 0.4], [M5, 0.455], [M4, 0.42], [M4, 0.475], [M3, 0.44], [M3, 0.495]]) base[l].ring(DIE_W - off, DIE_H - off, 0.05, Z[l], 0.0105, 0.5, ROLE[l], 0.13 + off)
  yield

  // ---- Power grid: M6 straps across, M5 straps down, via curtains to the cell rails ---------
  const px = [], py = []
  for (let i = 0; i < 11; i++) px.push((i - 5) * 0.43 + 0.09)
  for (let i = 0; i < 8; i++) py.push((i - 3.5) * 0.375)
  const clear = (x, y) => !plan.analog.some(b => hits(b, x, y, x, y, 0.03))
  const strap = (mesh, l, along, at, half, seed) => {
    // A strap is drawn as its two edges, cut where the analog corner keeps it out.
    const end = along ? CORE_H + 0.05 : CORE_W + 0.05, n = 60
    let from = null
    for (let i = 0; i <= n; i++) {
      const p = -end + 2 * end * i / n, ok = i < n && (along ? clear(at, p) : clear(p, at))
      if (ok && from === null) from = p
      if (!ok && from !== null) {
        for (const o of [-half, half]) along ? mesh.line(at + o, from, Z[l], at + o, p, Z[l], 0.0052, 0.56, ROLE[l], seed) : mesh.line(from, at + o, Z[l], p, at + o, Z[l], 0.0052, 0.6, ROLE[l], seed)
        from = null
      }
    }
  }
  py.forEach((y, i) => { strap(base[M6], M6, 0, y, 0.021, i * 0.13 % 1); strap(base[M6], M6, 0, y + 0.075, 0.021, (i * 0.13 + 0.4) % 1) })
  px.forEach((x, i) => { strap(base[M5], M5, 1, x, 0.014, i * 0.17 % 1); strap(base[M5], M5, 1, x + 0.05, 0.014, (i * 0.17 + 0.4) % 1) })
  for (const x of px) for (const o of [0, 0.05]) for (let i = Math.floor((x + o - 0.02) / TRACK[M5].pitch); i <= Math.ceil((x + o + 0.02) / TRACK[M5].pitch); i++) T[M5].take(i, -3, 3)
  for (const x of px) for (const y of py) for (const o of [0, 1]) {
    const cx = x + o * 0.05, cy = y + o * 0.075, seed = rng()
    if (!clear(cx, cy)) continue
    for (let v = 0; v < 4; v++) viaDown(M6, cx + (v & 1 ? 0.007 : -0.007), cy + (v & 2 ? 0.0105 : -0.0105), seed, 0, 0.0052)
  }
  const rows = Math.floor(2 * CORE_H / ROW), rowY = i => -CORE_H + i * ROW
  for (const x of px) for (let i = 1; i < rows; i += 2) {
    const cx = x + (i % 4 === 1 ? 0 : 0.05), y = rowY(i)
    if (!inMacro(cx, y, 0.02)) vias[M5].line(cx, y, Z[M5], cx, y, Z[M1], 0.0032, 0.15, VIA, (i * 0.377 + x) % 1 + (x < 0 ? 1 : 0))
  }
  yield

  // ---- Clock H-tree on M6 (across) and M5 (down) --------------------------------------------
  const tree = (x, y, hx, hy, level, s, seed) => {
    const w = [0.02, 0.016, 0.012, 0.009][level], a = 0.86 - level * 0.09
    for (const sx of [-1, 1]) {
      const x1 = x + sx * hx, s1 = nets[M6].line(x, y, Z[M6], x1, y, Z[M6], w, a, PALE, seed, s)
      const s2 = viaDown(M6, x1, y, seed, s1, w * 0.7)
      for (const sy of [-1, 1]) {
        const y1 = y + sy * hy, s3 = nets[M5].line(x1, y, Z[M5], x1, y1, Z[M5], w * 0.85, a, PALE, seed, s2)
        if (level < 3) { viaDown(M6, x1, y1, seed, s3, w * 0.6); tree(x1, y1, hx / 2, hy / 2, level + 1, s3, seed) }
        else { nets[M5].quad(x1, y1, Z[M5], 0.012, 0.012, 0, PAD, seed, 0.7); viaDown(M5, x1, y1, seed, s3) }
      }
    }
  }
  tree(plan.clock[0], plan.clock[1], 1.06, 0.66, 0, 0, 0.415)
  yield

  // ---- SRAM macros ---------------------------------------------------------------------------
  for (const [x0, y0, x1, y1] of plan.sram) {
    const seed = rng()
    for (const l of [M5, M4, M3, M1, POLY]) base[l].rect(x0, y0, x1, y1, Z[l], l <= M4 ? 0.011 : 0.006, l <= M4 ? 0.85 : 0.5, l <= M4 ? PAD : ROLE[l], seed)
    // Row decoder in the middle, sense amplifiers below, one bit array on either side.
    const mid = (x0 + x1) / 2, dec = 0.05, sense = y0 + 0.13, banks = [[x0 + 0.03, mid - dec], [mid + dec, x1 - 0.03]], top = y1 - 0.03
    for (const l of [M2, POLY]) { base[l].rect(mid - dec + 0.008, sense, mid + dec - 0.008, top, Z[l], 0.0045, 0.5, 3, seed); base[l].rect(x0 + 0.03, y0 + 0.03, x1 - 0.03, sense - 0.02, Z[l], 0.0045, 0.5, 3, seed) }
    for (let y = sense + 0.012; y < top; y += 0.0215) fine[M2].line(mid - dec + 0.012, y, Z[M2], mid + dec - 0.012, y, Z[M2], 0.0036, 0.46, 1, seed)
    const cw = 0.0345, ch = 0.0265
    for (const [bx0, bx1] of banks) {
      base[M2].rect(bx0, sense, bx1, top, Z[M2], 0.0042, 0.44, ROLE[M2], seed)
      const cols = Math.floor((bx1 - bx0) / cw), rowsN = Math.floor((top - sense) / ch)
      for (let c = 0; c < cols; c++) {   // bit line pairs on M3, four of them on one sense amplifier
        const x = bx0 + (c + 0.5) * cw, sd = ((c >> 2) * 0.618 + seed) % 1
        for (const o of [-0.0075, 0.0075]) nets[M3].line(x + o, top, Z[M3], x + o, y0 + 0.05, Z[M3], 0.0036, 0.4, ROLE[M3], sd)
        base[POLY].quad(x, y0 + 0.075, Z[POLY], 0.011, 0.026, 0, 3, sd, 0.42)
      }
      for (let r = 0; r < rowsN; r++) {   // word lines on M4, driven from the decoder
        const y = sense + (r + 0.5) * ch, left = bx0 < mid, sd = ((r >> 1) * 0.381 + seed) % 1
        nets[M4].line(left ? bx1 : bx0, y, Z[M4], left ? bx0 : bx1, y, Z[M4], 0.0036, 0.36, ROLE[M4], sd)
        for (let c = 0; c < cols; c++) {   // six-transistor cell: two gates, two diffusions, a contact
          const x = bx0 + (c + 0.5) * cw, m = (c + r) & 1 ? -1 : 1, z = Z[POLY]
          fine[POLY].line(x - 0.0125, y - 0.0055 * m, z, x + 0.004, y - 0.0055 * m, z, 0.0034, 0.5, 2, sd)
          fine[POLY].line(x - 0.004, y + 0.0055 * m, z, x + 0.0125, y + 0.0055 * m, z, 0.0034, 0.5, 2, sd)
          if ((c + r) % 2 === 0) fine[M1].quad(x, y, Z[M1], 0.0045, 0.0045, 0, VIA, (c * 0.37 + r * 0.71) % 1, 0.5)
        }
      }
      yield
    }
    for (let i = 0; i < 26; i++) {   // data pins at the lower edge
      const x = x0 + 0.05 + (x1 - x0 - 0.1) * i / 25
      viaDown(M4, x, y0 + 0.045, (seed + i * 0.618) % 1, 0, 0.0056)
    }
  }

  // ---- Datapath: 32 bit slices and a prefix adder ---------------------------------------------
  for (const [x0, y0, x1, y1] of plan.datapath) {
    const seed = rng(), bits = 32, p = (y1 - y0 - 0.06) / bits, W = x1 - x0, yOf = b => y0 + 0.03 + (b + 0.5) * p
    for (const l of [M5, M4, M3, M1, POLY]) base[l].rect(x0, y0, x1, y1, Z[l], l <= M4 ? 0.011 : 0.006, l <= M4 ? 0.85 : 0.5, l <= M4 ? PAD : ROLE[l], seed)
    const stages = [[0.02, 0.15], [0.17, 0.27], [0.72, 0.82], [0.84, 0.98]]   // registers, muxes, shifter, registers
    for (const [a, b] of stages) base[POLY].rect(x0 + W * a, y0 + 0.02, x0 + W * b, y1 - 0.02, Z[POLY], 0.0048, 0.5, 3, seed)
    for (let b = 0; b < bits; b++) {
      const y = yOf(b), sd = ((b >> 2) * 0.618 + seed) % 1
      nets[M4].line(x0 + 0.02, y + p * 0.28, Z[M4], x1 - 0.02, y + p * 0.28, Z[M4], 0.0048, 0.5, ROLE[M4], sd)
      fine[M1].line(x0 + 0.02, y - p * 0.5, Z[M1], x1 - 0.02, y - p * 0.5, Z[M1], 0.0036, 0.4, ROLE[M1], sd)
      for (const [a, e] of stages) for (let c = 0, n = Math.round(W * (e - a) / 0.047); c < n; c++) {
        const x = x0 + W * (a + (e - a) * (c + 0.5) / n)
        base[POLY].quad(x, y, Z[POLY], 0.0155, p * 0.3, 0, c % 3 ? 2 : 3, (sd + c * 0.21) % 1, 0.34)
      }
      // Kogge-Stone carry tree: at stage k every bit listens to the bit 2^k below.
      let s = nets[M2].line(x0 + W * 0.29, y, Z[M2], x0 + W * 0.70, y, Z[M2], 0.0042, 0.46, ROLE[M2], sd)
      for (let k = 0; k < 5; k++) {
        const x = x0 + W * (0.32 + k * 0.075) + (b % (1 << k)) * W * 0.0028, from = b - (1 << k)
        base[POLY].quad(x0 + W * (0.32 + k * 0.075) + W * 0.052, y, Z[POLY], 0.009, 0.009, 1, PAD, sd, 0.5)
        if (from < 0) continue
        s = nets[M3].line(x, yOf(from), Z[M3], x, y, Z[M3], 0.0044, 0.5, ROLE[M3], sd, k * 0.1)
        vias[M3].quad(x, yOf(from), Z[M3], 0.0052, 0.0052, 0, VIA, sd, 0.6); vias[M3].quad(x, y, Z[M3], 0.0052, 0.0052, 0, VIA, sd, 0.6)
        if (k < 3) vias[M3].line(x, y, Z[M3], x, y, Z[M2], 0.0032, 0.46, VIA, sd, s)
      }
    }
    yield
  }

  // ---- Analog corner: guard rings, spiral inductor, capacitors, matched devices ---------------
  for (const [x0, y0, x1, y1] of plan.analog) {
    const seed = rng(), w = x1 - x0, h = y1 - y0
    for (const l of [M5, M3, M1, POLY]) for (let i = 0; i < 3; i++) base[l].rect(x0 + i * 0.017, y0 + i * 0.017, x1 - i * 0.017, y1 - i * 0.017, Z[l], 0.0052, 0.52 - i * 0.08, i === 1 ? PAD : ROLE[l], seed)
    const cx = x0 + w * 0.36, cy = y0 + h * 0.5, R = Math.min(w * 0.3, h * 0.42), turns = 5
    for (const [l, k, a] of [[M6, 1, 0.9], [M5, 1, 0.5]]) {   // octagonal spiral, shunted on two metals
      let s = 0, last = null
      for (let i = 0; i <= turns * 8; i++) {
        const r = R * k * (1 - 0.68 * i / (turns * 8)), t = (i + 0.5) * Math.PI / 4, q = [cx + Math.cos(t) * r, cy + Math.sin(t) * r]
        if (last) s = base[l].line(last[0], last[1], Z[l], q[0], q[1], Z[l], 0.0125, a, l === M6 ? PAD : ROLE[l], seed, s)
        last = q
      }
      if (l === M5) base[M4].line(last[0], last[1], Z[M4], cx + R * 1.25, last[1], Z[M4], 0.011, 0.7, PAD, seed, s)
    }
    base[M1].rect(cx - R * 1.12, cy - R * 1.12, cx + R * 1.12, cy + R * 1.12, Z[M1], 0.005, 0.4, 5, seed)
    for (let i = -8; i <= 8; i++) {   // patterned ground shield under the coil
      const o = i * R * 0.12
      fine[M1].line(cx + o, cy + Math.abs(o), Z[M1], cx + o, cy + R, Z[M1], 0.0034, 0.36, 5, seed); fine[M1].line(cx + o, cy - Math.abs(o), Z[M1], cx + o, cy - R, Z[M1], 0.0034, 0.36, 5, seed)
      fine[M1].line(cx + Math.abs(o), cy + o, Z[M1], cx + R, cy + o, Z[M1], 0.0034, 0.36, 5, seed); fine[M1].line(cx - Math.abs(o), cy + o, Z[M1], cx - R, cy + o, Z[M1], 0.0034, 0.36, 5, seed)
    }
    const mx = x0 + w * 0.71, mw = w * 0.24, my = y0 + h * 0.1, mh = h * 0.36
    for (let i = 0; i < 24; i++) {   // finger capacitor: two combs that mesh
      const y = my + mh * i / 23, o = i & 1 ? 0.014 : 0
      nets[M3].line(mx + o, y, Z[M3], mx + mw - 0.014 + o, y, Z[M3], 0.0044, 0.52, i & 1 ? 0 : 1, (seed + (i & 1) * 0.3) % 1)
    }
    for (const x of [mx, mx + mw]) base[M3].line(x, my, Z[M3], x, my + mh, Z[M3], 0.008, 0.6, ROLE[M3], seed)
    for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) {   // matched current sources
      const x = mx + mw * (i + 0.5) / 6, y = y0 + h * (0.56 + 0.07 * j)
      base[POLY].quad(x, y, Z[POLY], mw * 0.06, h * 0.022, 0, (i + j) & 1 ? 2 : 3, (i * 0.31 + j * 0.17) % 1, 0.5)
      if (j < 4) viaDown(M3, x, y, (seed + i * 0.2) % 1, 0, 0.0046)
    }
    yield
  }

  // ---- Standard cells: rails on M1, gates and diffusion below ---------------------------------
  const pins = []
  for (let i = 0; i < rows; i++) {
    const y0 = rowY(i), y1 = y0 + ROW, ym = (y0 + y1) / 2
    let x = -CORE_W
    while (x < CORE_W - 0.05) {
      const block = macros.find(b => hits(b, x, y0, x + 0.04, y1, 0.03))
      if (block) { x = block[2] + 0.035; continue }
      let end = CORE_W
      for (const b of macros) if (b[0] - 0.03 > x && y1 > b[1] - 0.03 && y0 < b[3] + 0.03) end = Math.min(end, b[0] - 0.03)
      base[M1].line(x, y0, Z[M1], end, y0, Z[M1], 0.0074, 0.42, ROLE[M1], (i * 0.29) % 1)
      for (let cx = x; ;) {
        const gates = 3 + Math.floor(rng() * rng() * 14), cw = gates * CPP
        if (cx + cw > end) break
        const seed = rng(), z = Z[POLY]
        if (rng() < 0.93) {
          fine[POLY].line(cx, y0, z, cx, y1, z, 0.0028, 0.32, 5, seed)
          fine[POLY].line(cx + CPP * 0.4, y0 + ROW * 0.27, z, cx + cw - CPP * 0.4, y0 + ROW * 0.27, z, 0.0095, 0.3, 3, seed)
          fine[POLY].line(cx + CPP * 0.4, y1 - ROW * 0.27, z, cx + cw - CPP * 0.4, y1 - ROW * 0.27, z, 0.0095, 0.3, 1, seed)
          for (let g = 0; g < gates; g++) { const gx = cx + (g + 0.5) * CPP; fine[POLY].line(gx, y0 + ROW * 0.1, z, gx, y1 - ROW * 0.1, z, 0.0036, 0.44, 2, seed) }
          for (let p = 0; p < 1 + gates / 3; p++) {   // M1 pins inside the cell
            const gx = cx + (Math.floor(rng() * gates) + 0.5) * CPP, dy = ROW * (0.1 + 0.2 * rng())
            fine[M1].line(gx, ym - dy, Z[M1], gx, ym + dy, Z[M1], 0.0044, 0.5, 0, seed)
            if (rng() < 0.4) fine[M1].quad(gx, ym, Z[M1], 0.0046, 0.0046, 0, VIA, seed, 0.55)
            pins.push([gx, ym])
          }
        }
        cx += cw
      }
      x = end + 0.001
    }
    if (i % 8 === 0) yield
  }

  // ---- Buses: bundles that keep their order around the corner ---------------------------------
  const ports = []
  for (const b of macros) ports.push([(b[0] + b[2]) / 2, b[1] > 0 ? b[1] - 0.05 : b[3] + 0.05], [b[0] > 0 ? b[0] - 0.06 : b[2] + 0.06, (b[1] + b[3]) / 2])
  for (let n = 0; n < 26; n++) {
    const from = pick(ports), to = n % 3 === 0 ? [(rng() - 0.5) * 2 * CORE_W, (rng() - 0.5) * 2 * CORE_H] : pick(ports)
    const bits = pick([8, 16, 16, 24]), seed = rng(), h = TRACK[M4], v = TRACK[M5]
    const x0 = from[0] + (rng() - 0.5) * 0.3, y0 = from[1] + (rng() - 0.5) * 0.3, x1 = to[0], y1 = to[1]
    if (Math.abs(x1 - x0) < 0.5 || Math.abs(y1 - y0) < 0.35) continue
    const flip = (x1 > x0) === (y1 > y0) ? -1 : 1   // nested corners: no two bits cross
    const got = []
    for (let b = 0; b < bits; b++) {
      const yi = Math.round(y0 / h.pitch) + b, xi = Math.round(x1 / v.pitch) + b * flip, y = yi * h.pitch, x = xi * v.pitch
      const a = [Math.min(x0, x), Math.max(x0, x)], c = [Math.min(y, y1), Math.max(y, y1)]
      if (Math.abs(x) > CORE_W || Math.abs(y) > CORE_H || !T[M4].free(yi, ...a) || !T[M5].free(xi, ...c)) continue
      T[M4].take(yi, ...a); T[M5].take(xi, ...c)
      got.push([x, y])
    }
    if (got.length < 5) continue
    for (const [x, y] of got) {
      let s = viaDown(M4, x0, y, seed, 0)
      s = wire(M4, y, x0, x, seed, s, nets[M4], 1.1)
      vias[M5].quad(x, y, Z[M5], 0.0075, 0.0075, 0, VIA, seed, 0.62)
      s = vias[M5].line(x, y, Z[M4], x, y, Z[M5], 0.0045, 0.5, VIA, seed, s)
      s = wire(M5, x, y, y1, seed, s, nets[M5], 1.1)
      viaDown(M5, x, y1, seed, s)
    }
  }
  // Pads to the core: down from the pad, then straight in.
  pads.forEach(([x, y, nx, ny], i) => {
    if (i % 6 < 2) return
    const l = nx ? M4 : M5, a = nx ? x : y, b = a + (nx || ny) * (0.55 + rng() * 0.7), at = T[l].claim(nx ? y : x, a, b, 3), seed = rng()
    if (at === null) return
    const s = wire(l, at, a, b, seed, 0.44, nets[l], 1.25)
    viaDown(l, nx ? b : at, nx ? at : b, seed, s)
  })
  yield

  // ---- Signal nets: pin, M2 across, M3 down, and for long ones M4 across and M5 down ----------
  const core = v => Math.max(-1, Math.min(1, v))
  // The next wire down may land a few tracks beside x1, so keep that much free as well.
  const past = (x0, x1, l) => x1 + Math.sign(x1 - x0) * 5.5 * TRACK[l].pitch
  for (let n = 0; n < plan.nets; n++) {
    if (n % 100 === 0) yield
    const [x0, y0] = pick(pins), seed = rng(), long = rng() < 0.42
    const reach = long ? 0.5 + 1.9 * rng() : 0.07 + 0.42 * rng() * rng() + 0.1 * rng()
    const x1 = core((x0 + (rng() - 0.5) * 2 * reach) / CORE_W) * CORE_W, y1 = core((y0 + (rng() - 0.5) * 2 * reach * 0.75) / CORE_H) * CORE_H
    if (Math.abs(x1 - x0) < 0.045 || Math.abs(y1 - y0) < 0.045) continue
    if (!long) {
      const y = T[M2].claim(y0, x0, past(x0, x1, M3))
      if (y === null) continue
      const x = T[M3].claim(x1, y, y1)
      let s = viaDown(M2, x0, y, seed, 0, 0.0046)
      s = wire(M2, y, x0, x ?? x1, seed, s)
      if (x === null) { viaDown(M2, x1, y, seed, s, 0.0046); continue }
      vias[M3].quad(x, y, Z[M3], 0.0052, 0.0052, 0, VIA, seed, 0.6)
      s = vias[M3].line(x, y, Z[M2], x, y, Z[M3], 0.0034, 0.5, VIA, seed, s)
      s = wire(M3, x, y, y1, seed, s)
      const y2 = T[M2].claim(y1, x, x + 0.12 * (rng() < 0.5 ? -1 : 1), 3)
      if (y2 !== null) viaDown(M3, x, y1, seed, s, 0.0046)
    } else {
      const y = T[M4].claim(y0, x0, past(x0, x1, M5)), x = y === null ? null : T[M5].claim(x1, y, y1)
      if (y === null) continue
      let s = vias[M4].line(x0, y, Z[M1], x0, y, Z[M4], 0.0036, 0.42, VIA, seed)
      vias[M4].quad(x0, y, Z[M4], 0.0066, 0.0066, 0, VIA, seed, 0.62)
      s = wire(M4, y, x0, x ?? x1, seed, s)
      if (x === null) { viaDown(M4, x1, y, seed, s); continue }
      vias[M5].quad(x, y, Z[M5], 0.0068, 0.0068, 0, VIA, seed, 0.62)
      s = vias[M5].line(x, y, Z[M4], x, y, Z[M5], 0.0042, 0.5, VIA, seed, s)
      s = wire(M5, x, y, y1, seed, s)
      viaDown(M5, x, y1, seed, s)
    }
  }

  // ---- Backside: microbumps and their redistribution lines ------------------------------------
  for (let i = -15; i <= 15; i++) for (let j = -9; j <= 9; j++) {
    const x = i * 0.148, y = j * 0.148, seed = ((i * 31 + j * 17) * 0.618 % 1 + 1) % 1
    base[BACK].quad(x, y, Z[BACK], 0.027, 0.027, 2, (i + j) & 1 ? PAD : 5, seed, 0.44)
    if (((i * 7 + j * 3) % 5 + 5) % 5 === 0) {
      const dx = Math.sign(i || 1) * 0.148 * (1 + Math.floor(rng() * 4)), dy = Math.sign(j || 1) * 0.074
      let s = nets[BACK].line(x, y + dy, Z[BACK], x + dx, y + dy, Z[BACK], 0.0068, 0.44, 0, seed, 0.074)
      s = nets[BACK].line(x, y, Z[BACK], x, y + dy, Z[BACK], 0.0068, 0.44, 0, seed, 0)
      nets[BACK].line(x + dx, y + dy, Z[BACK], x + dx, y + 2 * dy, Z[BACK], 0.0068, 0.44, 0, seed, 0.074 + Math.abs(dx))
    }
  }
  yield
  const pack = m => m.map(x => x.pack())
  return {name: plan.name, pads, base: pack(base), nets: pack(nets), fine: pack(fine), vias: pack(vias)}
}

/** Through-silicon vias of one die pitch, in die depth units, with a ring on the top metal and on the back. */
export function tsvMesh() {
  const m = new Mesh()
  tsvSites().forEach(([x, y, r], i) => {
    const seed = (i * 0.618034 + 0.05) % 1
    m.line(x, y, 0, x, y, DIE_PITCH, r * 0.62, 0.5, VIA, seed)
    for (const l of [M6, POLY, BACK]) m.quad(x, y, PLANE_Z[l], r * 1.7, r * 1.7, 2, VIA, seed, 0.6)
  })
  return m.pack()
}

/**
 * The package around the first die: bond wires that arch from the board's bond fingers to the pads.
 * z = 0 is the top metal; the fingers lie `rise` in front of it, towards the board.
 */
export function bondWires(pads, rise = 0.75) {
  const m = new Mesh()
  pads.forEach(([x, y, nx, ny], i) => {
    const seed = (i * 0.618034) % 1, out = 0.95 + 0.12 * (i % 3)
    const fx = x - nx * out + (ny ? x * 0.42 : 0), fy = y - ny * out + (nx ? y * 0.42 : 0)
    let last = [x, y, 0], s = 0
    for (let k = 1; k <= 10; k++) {
      const t = k / 10, z = -rise * t - 0.42 * Math.sin(Math.PI * Math.pow(t, 0.7))
      const q = [x + (fx - x) * t, y + (fy - y) * t, z]
      s = m.line(...last, ...q, 0.0085, 0.72, 3, seed, s)
      last = q
    }
    // Bond finger and its trace running off into the board.
    const hx = nx ? 0.11 : 0.03, hy = ny ? 0.11 : 0.03
    m.quad(fx, fy, -rise, hx, hy, 0, PAD, seed, 0.6)
    s = m.line(fx, fy, -rise, fx - nx * 0.5 + ny * 0, fy - ny * 0.5, -rise, 0.012, 0.6, 0, seed, s)
    m.line(fx - nx * 0.5, fy - ny * 0.5, -rise, fx - nx * 1.6 + (ny ? x * 0.5 : 0), fy - ny * 1.6 + (nx ? y * 0.5 : 0), -rise, 0.012, 0.6, 0, seed, s)
  })
  return m.pack()
}
