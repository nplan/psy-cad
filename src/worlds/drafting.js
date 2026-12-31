// =====================================================================================
//  DRAFTING — turns real FENRIR parts (extractParts() in mech-parse.js) into engineering
//  drawing sheets: third-angle orthographic views, hatched sections, an isometric view,
//  dimensions, leaders, GD&T frames, border zones and a title block.
//  Pure geometry with no GL and no imports, so node can test it directly.
//
//  Geometry and every size on a sheet are measured from the baked B-rep edges. The
//  tolerances and GD&T values are drafting dressing.
//
//  Sheet units are millimetres on an A4 landscape sheet, origin at the bottom left.
//  A sheet is {strokes: [{phase, pts: [x, y, ...], w, a, role}], texts: [{phase, str, x, y,
//  cap, align, role, a}]}. Phases follow the plotter: 0 border and title block,
//  1 outlines, 2 hatching, 3 dimensions and notes.
// =====================================================================================
import {drain} from '../steps.js'
export const SHEET_W = 297
export const SHEET_H = 210
// The baker normalises the assembly to a 2.15-unit span; the REXUS fuselage is 14 in
// (356 mm). Cross-check: the baker's 3.2 mm hole-radius role split lands at 164–168.
export const MM_PER_UNIT = 356 / 2.15

// Line roles of the shared shader: 0 primary, 1 cool, 2 inner, 3 accent, 4 warm, 5 frame, 6 pale.
const PEN = {
  outline: {w: 0.5, a: 0.95, role: 6},
  fine: {w: 0.2, a: 0.36, role: 6},      // dense assembly views
  ghost: {w: 0.2, a: 0.28, role: 0},     // dense assembly, isometric
  thin: {w: 0.3, a: 0.6, role: 0},
  hatch: {w: 0.28, a: 0.62, role: 4},
  dim: {w: 0.28, a: 0.8, role: 1},
  center: {w: 0.26, a: 0.5, role: 3},
  frame: {w: 0.7, a: 0.85, role: 3},
  grid: {w: 0.32, a: 0.6, role: 5},
  // Schematics and wiring diagrams (schematics.js)
  wire: {w: 0.34, a: 0.85, role: 1},
  bus: {w: 1.0, a: 0.8, role: 0},
  node: {w: 0.8, a: 1, role: 3},
}
const SCALES = [10, 5, 4, 3, 2.5, 2, 1.5, 1, 1 / 1.5, 1 / 2, 1 / 2.5, 1 / 3, 1 / 4, 1 / 5, 1 / 10]
const scaleName = s => (s >= 1 ? `${+s.toFixed(1)}:1` : `1:${+(1 / s).toFixed(1)}`)
const fitScale = (w, h, maxW, maxH) => SCALES.find(s => w * s <= maxW && h * s <= maxH) || Math.min(maxW / w, maxH / h)

/**
 * Parts worth a sheet of their own. A part is found by its place and size in the assembly
 * (model units), because part ids in the baked file change with every bake. `no` is only the
 * drawing number and `n` the viewing axis of the front view.
 */
export const SHEETS = [
  {n: 'z', title: 'EXPERIMENT MODULE', sub: 'GENERAL ARRANGEMENT'},
  {no: 10, at: [-0.145, 0, 0.516], size: [1.226, 1.087, 0.048], n: 'z', title: 'SIDE PANEL, BRACED', face: true},
  {no: 55, at: [0.664, 0, -0.003], size: [0.296, 0.103, 0.35], n: 'y', title: 'SUPPORT BRACKET'},
  {no: 26, at: [0.492, 0, -0.003], size: [0.048, 1.087, 1.087], n: 'x', title: 'END PLATE', face: true},
  {no: 119, at: [-0.512, 0.236, 0.239], size: [0.133, 0.362, 0.048], n: 'z', title: 'OVAL COVER'},
  {no: 108, at: [-0.18, 0.239, -0.003], size: [0.191, 0.06, 0.189], n: 'y', title: 'ISOLATOR MOUNT'},
  {no: 46, at: [-0.18, 0.42, -0.003], size: [0.906, 0.066, 0.906], n: 'y', title: 'INSTRUMENT PLATE', face: true},
  {no: 69, at: [-0.263, 0.598, 0.223], size: [0.239, 0.109, 0.26], n: 'y', title: 'CLAMP BLOCK'},
  {no: 4, at: [0, 0, -0.797], size: [1.881, 1.208, 0.06], n: 'z', title: 'BULKHEAD', face: true},
  {no: 29, at: [-0.723, 0, -0.003], size: [0.181, 0.906, 0.906], n: 'x', title: 'EQUIPMENT FRAME'},
  {no: 36, at: [0.622, 0, -0.51], size: [0.145, 0.785, 0.513], n: 'x', title: 'CARRIER TRAY'},
  {no: 45, at: [-0.18, 0, 0.441], size: [0.906, 0.906, 0.018], n: 'z', title: 'MOUNTING PLATE', face: true},
]

/** The part whose bounding box matches a sheet spec, or null. */
export function findPart(source, {at, size}, tol = 0.03) {
  let best = null, bd = tol
  for (const p of source.parts.values()) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const e of p.edges) for (const q of e.pts) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], q[a]); hi[a] = Math.max(hi[a], q[a]) }
    let d = 0
    for (let a = 0; a < 3; a++) d = Math.max(d, Math.abs((lo[a] + hi[a]) / 2 - at[a]), Math.abs(hi[a] - lo[a] - size[a]))
    if (d < bd) { bd = d; best = p }
  }
  return best
}

// ---- Geometry -----------------------------------------------------------------------
/** Edges as polylines in millimetres in the front-view frame (u right, v up, w to viewer). */
function toView(edges, n) {
  const m = MM_PER_UNIT
  const f = n === 'z' ? p => [p[0] * m, p[1] * m, p[2] * m]
    : n === 'x' ? p => [p[1] * m, p[2] * m, p[0] * m]
      : p => [p[0] * m, p[2] * m, -p[1] * m]
  const out = edges.map(e => ({role: e.role, pts: e.pts.map(f)}))
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const e of out) for (const p of e.pts) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]) }
  const c = lo.map((l, a) => (l + hi[a]) / 2)
  for (const e of out) for (const p of e.pts) for (let a = 0; a < 3; a++) p[a] -= c[a]
  return {edges: out, size: lo.map((l, a) => hi[a] - l)}
}

/**
 * Exact section of the prismatic / turned faces of a part. The plane is `cos·u + sin·v = c`;
 * positions along it are t = -sin·u + cos·v. A wall shows up as crossings at the same t on
 * two w levels, and between two levels the walls alternate air / material (even-odd).
 * Returns [{w0, w1, spans: [[t0, t1], ...]}] or null when the crossings do not pair up
 * (sloped walls, or edges the baker dropped). A view without a clean cut simply gets no section.
 */
export function cutSlabs(edges, cos, sin, c, tol = 0.05) {
  const hits = []
  for (const e of edges) {
    for (let i = 1; i < e.pts.length; i++) {
      const p = e.pts[i - 1], q = e.pts[i]
      const a = p[0] * cos + p[1] * sin - c, b = q[0] * cos + q[1] * sin - c
      if ((a < 0) === (b < 0)) continue
      const k = a / (a - b)
      hits.push([-(p[0] + (q[0] - p[0]) * k) * sin + (p[1] + (q[1] - p[1]) * k) * cos, p[2] + (q[2] - p[2]) * k])
    }
  }
  if (hits.length < 4) return null
  hits.sort((x, y) => x[0] - y[0] || x[1] - y[1])
  const walls = []
  let strays = 0
  for (let i = 0; i < hits.length;) {
    let j = i + 1
    while (j < hits.length && hits[j][0] - hits[i][0] < tol) j++
    const ws = hits.slice(i, j).map(h => h[1]).sort((x, y) => x - y).filter((w, k, arr) => !k || w - arr[k - 1] > tol)
    if (ws.length % 2) strays++
    else for (let k = 0; k < ws.length; k += 2) walls.push([hits[i][0], ws[k], ws[k + 1]])
    i = j
  }
  if (!walls.length || strays > walls.length * 0.5) return null
  const levels = [...new Set(walls.flatMap(w => [w[1], w[2]]).map(w => Math.round(w / tol) * tol))].sort((a, b) => a - b)
  const slabs = []
  for (let i = 1; i < levels.length; i++) {
    const mid = (levels[i] + levels[i - 1]) / 2
    const ts = walls.filter(w => w[1] < mid && w[2] > mid).map(w => w[0])
    if (ts.length % 2) return null
    const spans = []
    for (let k = 0; k < ts.length; k += 2) spans.push([ts[k], ts[k + 1]])
    if (spans.length) slabs.push({w0: levels[i - 1], w1: levels[i], spans})
  }
  return slabs.length ? slabs : null
}

/** The most informative clean cut parallel to the v axis (or u axis) near the middle. */
function bestCut(view) {
  let best = null
  for (const vertical of [true, false]) {
    const L = view.size[vertical ? 0 : 1]
    for (let i = 0; i <= 60; i++) {
      const c = (i / 60 - 0.5) * L * 0.86 + 0.0137
      const slabs = vertical ? cutSlabs(view.edges, 1, 0, c) : cutSlabs(view.edges, 0, 1, c)
      if (!slabs) continue
      const full = view.size[vertical ? 1 : 0]
      const lo = Math.min(...slabs.map(s => s.spans[0][0])), hi = Math.max(...slabs.map(s => s.spans.at(-1)[1]))
      const depth = slabs.at(-1).w1 - slabs[0].w0
      const pieces = slabs.reduce((a, s) => a + s.spans.length, 0)
      const score = 3 * (hi - lo) / full + 2 * depth / view.size[2] + Math.min(1.5, pieces * 0.12) - Math.abs(c) / L
      if (!best || score > best.score) best = {score, vertical, c, slabs}
    }
  }
  return best
}

/** Assembly section: every part that the plane u = c cuts cleanly, each with its own slabs. */
function* assemblyCut(parts) {
  let best = null
  for (let c = -60; c <= 60; c += 5) {
    yield
    const cuts = parts.map(e => cutSlabs(e, 1, 0, c + 0.0137)).filter(Boolean)
    const area = cuts.flat().reduce((a, s) => a + s.spans.reduce((b, t) => b + t[1] - t[0], 0) * (s.w1 - s.w0), 0)
    if (!best || area > best.area) best = {area, vertical: true, c, cuts, slabs: cuts.flat()}
  }
  return best && best.cuts.length ? best : null
}

/** Circle through a polyline's points, or null. */
function fitCircle(pts) {
  if (pts.length < 4) return null
  const a = pts[0], b = pts[Math.floor(pts.length / 3)], c = pts[Math.floor(2 * pts.length / 3)]
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]))
  if (Math.abs(d) < 1e-6) return null
  const s = p => p[0] * p[0] + p[1] * p[1]
  const x = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d
  const y = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d
  const r = Math.hypot(a[0] - x, a[1] - y)
  for (const p of pts) if (Math.abs(Math.hypot(p[0] - x, p[1] - y) - r) > Math.max(0.05, r * 0.02)) return null
  return {x, y, r}
}

function features(view) {
  const circles = [], arcs = [], slants = []
  for (const e of view.edges) {
    const f = e.pts[0], l = e.pts[e.pts.length - 1]
    if (e.pts.some(p => Math.abs(p[2] - f[2]) > 0.05)) continue
    if (e.pts.length === 2) {
      const du = l[0] - f[0], dv = l[1] - f[1], L = Math.hypot(du, dv)
      const ang = Math.atan2(Math.abs(dv), Math.abs(du)) * 180 / Math.PI
      if (L > 4 && ang > 8 && ang < 82) slants.push({f, l, L, ang})
      continue
    }
    const c = fitCircle(e.pts)
    if (!c) continue
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.05) circles.push(c)
    else if (c.r < 60) arcs.push({...c, p: e.pts[e.pts.length >> 1]})
  }
  // One entry per hole position (top and bottom rims coincide in the front view).
  const uniq = []
  for (const c of circles) if (!uniq.some(o => Math.abs(o.x - c.x) + Math.abs(o.y - c.y) < 0.1 && Math.abs(o.r - c.r) < 0.03)) uniq.push(c)
  const groups = new Map()
  for (const c of uniq) { const k = (c.r * 2).toFixed(1); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c) }
  slants.sort((a, b) => b.L - a.L)
  arcs.sort((a, b) => b.r - a.r)
  return {groups: [...groups.entries()].map(([d, list]) => ({d: +d, list})).sort((a, b) => b.list.length - a.list.length || b.d - a.d), arcs, slants}
}

// ---- Sheet builder --------------------------------------------------------------------
export class Sheet {
  constructor() { this.strokes = []; this.texts = [] }
  line(phase, pen, pts) { this.strokes.push({phase, pts, ...PEN[pen]}) }
  rect(phase, pen, x0, y0, x1, y1) { this.line(phase, pen, [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]) }
  circle(phase, pen, x, y, r, n = 28, a0 = 0, a1 = Math.PI * 2) {
    const pts = []
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push(x + Math.cos(a) * r, y + Math.sin(a) * r) }
    this.line(phase, pen, pts)
  }
  /** y is the baseline. align: 0 left, 1 right, 2 centre. */
  text(phase, str, x, y, cap = 3.1, align = 0, role = 6, a = 0.95) { this.texts.push({phase, str, x, y, cap, align, role, a, at: this.strokes.length}) }
  arrow(x, y, dx, dy, s = 2.8) {
    const L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L
    const bx = x - ux * s, by = y - uy * s, k = s * 0.2
    this.line(3, 'dim', [bx - uy * k, by + ux * k, x, y, bx + uy * k, by - ux * k, bx - uy * k, by + ux * k])
  }
  /** Chain line (long dash, gap, dot, gap). */
  chain(phase, x0, y0, x1, y1) {
    const L = Math.hypot(x1 - x0, y1 - y0)
    if (L < 1) return
    const ux = (x1 - x0) / L, uy = (y1 - y0) / L
    for (let t = 0; t < L; t += 11) {
      for (const [a, b] of [[t, t + 7], [t + 8.5, t + 9.5]]) {
        if (a >= L) continue
        const e = Math.min(b, L)
        this.line(phase, 'center', [x0 + ux * a, y0 + uy * a, x0 + ux * e, y0 + uy * e])
      }
    }
  }
}
export const textWidth = (str, cap) => str.length * cap * 0.9

const n1 = v => (Math.abs(v - Math.round(v)) < 0.06 ? v.toFixed(1) : v.toFixed(2).replace(/0$/, ''))

function dimH(S, xa, xb, yObj, y, label) {
  const dir = y < yObj ? -1 : 1
  for (const x of [xa, xb]) S.line(3, 'dim', [x, yObj + dir * 1.2, x, y + dir * 1.6])
  const tw = textWidth(label, 3.2), mid = (xa + xb) / 2
  if (xb - xa > tw + 8) {
    S.line(3, 'dim', [mid - tw / 2 - 1.2, y, xa, y]); S.line(3, 'dim', [mid + tw / 2 + 1.2, y, xb, y])
    S.arrow(xa, y, -1, 0); S.arrow(xb, y, 1, 0)
    S.text(3, label, mid, y - 1.6, 3.2, 2)
  } else {
    S.line(3, 'dim', [xa - 6, y, xa, y]); S.line(3, 'dim', [xb, y, xb + 6, y])
    S.arrow(xa, y, 1, 0); S.arrow(xb, y, -1, 0)
    // Outside label: right of the arrows, or left of them next to the title block.
    if (xb + 7.5 + tw > 172) S.text(3, label, xa - 7.5, y - 1.6, 3.2, 1)
    else S.text(3, label, xb + 7.5, y - 1.6, 3.2, 0)
  }
}
function dimV(S, ya, yb, xObj, x, label) {
  const dir = x < xObj ? -1 : 1
  for (const y of [ya, yb]) S.line(3, 'dim', [xObj + dir * 1.2, y, x + dir * 1.6, y])
  const mid = (ya + yb) / 2
  if (yb - ya > 14) {
    S.line(3, 'dim', [x, mid - 3, x, ya]); S.line(3, 'dim', [x, mid + 3, x, yb])
    S.arrow(x, ya, 0, -1); S.arrow(x, yb, 0, 1)
    S.text(3, label, x, mid - 1.6, 3.2, 2)
  } else {
    S.line(3, 'dim', [x, ya - 6, x, ya]); S.line(3, 'dim', [x, yb, x, yb + 6])
    S.arrow(x, ya, 0, 1); S.arrow(x, yb, 0, -1)
    S.text(3, label, x + dir * 2, mid - 1.6, 3.2, dir > 0 ? 0 : 1)
  }
}
/** Leader from a feature to a note. The note sits on a short landing. */
function leader(S, x, y, tx, ty, label, dot = false) {
  const right = tx >= x
  if (dot) S.circle(3, 'dim', x, y, 0.5, 8)
  else S.arrow(x, y, x - tx, y - ty)
  S.line(3, 'dim', [x, y, tx, ty, tx + (right ? 3 : -3), ty])
  S.text(3, label, tx + (right ? 4 : -4), ty - 1.6, 3.2, right ? 0 : 1)
}
/** GD&T feature control frame: symbol, tolerance, datum letters. */
function gdt(S, x, y, sym, tol, datums) {
  const h = 6.2
  const cells = [h, textWidth(tol, 2.9) + 2.6, ...datums.map(() => h * 0.95)]
  let cx = x
  for (const w of cells) { S.rect(3, 'dim', cx, y, cx + w, y + h); cx += w }
  const mx = x + h / 2, my = y + h / 2
  if (sym === 'pos') {
    S.circle(3, 'dim', mx, my, 1.5, 18)
    S.line(3, 'dim', [mx - 2.4, my, mx + 2.4, my]); S.line(3, 'dim', [mx, my - 2.4, mx, my + 2.4])
  } else if (sym === 'flat') S.line(3, 'dim', [mx - 2.3, my - 1.3, mx + 1, my - 1.3, mx + 2.3, my + 1.3, mx - 1, my + 1.3, mx - 2.3, my - 1.3])
  else { S.line(3, 'dim', [mx - 2.1, my - 1.7, mx + 2.1, my - 1.7]); S.line(3, 'dim', [mx, my - 1.7, mx, my + 2]) }
  cx = x + cells[0]
  S.text(3, tol, cx + cells[1] / 2, y + 1.6, 2.9, 2)
  cx += cells[1]
  datums.forEach((d, i) => S.text(3, d, cx + cells[2 + i] * (i + 0.5), y + 1.6, 2.9, 2))
  return cx + datums.length * h * 0.95 - x
}

/** Project edges to the sheet, dropping collapsed and coincident segments. */
function drawView(S, edges, fx, fy, cx, cy, s, {minLen = 0.45, pen = 'outline'} = {}) {
  const seen = new Set()
  const q = v => Math.round(v * 12)
  for (const e of edges) {
    let run = []
    const flush = () => { if (run.length >= 4) S.line(1, pen, run); run = [] }
    let px = cx + fx(e.pts[0]) * s, py = cy + fy(e.pts[0]) * s
    for (let i = 1; i < e.pts.length; i++) {
      const x = cx + fx(e.pts[i]) * s, y = cy + fy(e.pts[i]) * s
      if (Math.hypot(x - px, y - py) < minLen && i < e.pts.length - 1) continue
      if (Math.hypot(x - px, y - py) < 0.05) continue
      const a = q(px) + ',' + q(py), b = q(x) + ',' + q(y), k = a < b ? a + '|' + b : b + '|' + a
      if (seen.has(k)) flush()
      else {
        seen.add(k)
        if (!run.length) run.push(px, py)
        run.push(x, y)
      }
      px = x; py = y
    }
    flush()
  }
}

/** 45° hatch over a set of [x0, y0, x1, y1] rectangles, on one shared line grid. */
function hatchRects(S, rects, gap) {
  const lines = new Map()
  for (const [x0, y0, x1, y1] of rects) {
    for (let k = Math.ceil((y0 - x1) / gap); k * gap <= y1 - x0; k++) {
      const c = k * gap               // y = x + c
      const a = Math.max(x0, y0 - c), b = Math.min(x1, y1 - c)
      if (b - a < 0.05) continue
      if (!lines.has(k)) lines.set(k, [])
      lines.get(k).push([a, b])
    }
  }
  let flip = false
  for (const k of [...lines.keys()].sort((a, b) => a - b)) {
    const merged = []
    for (const [a, b] of lines.get(k).sort((p, q) => p[0] - q[0])) {
      const l = merged[merged.length - 1]
      if (l && a - l[1] < 0.05) l[1] = Math.max(l[1], b)
      else merged.push([a, b])
    }
    flip = !flip
    for (const [a, b] of flip ? merged : merged.reverse()) S.line(2, 'hatch', flip ? [a, a + k * gap, b, b + k * gap] : [b, b + k * gap, a, a + k * gap])
  }
}

/** Section view: slab outlines plus hatching. t runs along x, w along y. */
function drawSection(S, slabs, cx, cy, s, gap) {
  const rects = []
  for (const sl of slabs) for (const [a, b] of sl.spans) rects.push([cx + a * s, cy + sl.w0 * s, cx + b * s, cy + sl.w1 * s])
  slabs.forEach((sl) => {
    for (const [a, b] of sl.spans) for (const t of [a, b]) S.line(1, 'outline', [cx + t * s, cy + sl.w0 * s, cx + t * s, cy + sl.w1 * s])
  })
  // Horizontal faces: wherever material starts or stops between neighbouring slabs.
  const levels = [...new Set(slabs.flatMap(sl => [sl.w0, sl.w1]))]
  for (const w of levels) {
    const below = slabs.filter(sl => Math.abs(sl.w1 - w) < 1e-6).flatMap(sl => sl.spans)
    const above = slabs.filter(sl => Math.abs(sl.w0 - w) < 1e-6).flatMap(sl => sl.spans)
    const ts = [...new Set([...below, ...above].flat())].sort((a, b) => a - b)
    const inside = (list, t) => list.some(r => r[0] < t && r[1] > t)
    let start = null
    for (let i = 1; i <= ts.length; i++) {
      const on = i < ts.length && inside(below, (ts[i] + ts[i - 1]) / 2) !== inside(above, (ts[i] + ts[i - 1]) / 2)
      if (on && start === null) start = ts[i - 1]
      if (!on && start !== null) { S.line(1, 'outline', [cx + start * s, cy + w * s, cx + ts[i - 1] * s, cy + w * s]); start = null }
    }
  }
  hatchRects(S, rects, gap)
}

export function border(S, spec, no, count, scale) {
  const W = SHEET_W, H = SHEET_H
  S.rect(0, 'grid', 3, 3, W - 3, H - 3)
  S.rect(0, 'frame', 10, 10, W - 10, H - 10)
  for (let i = 0; i < 8; i++) {
    const x0 = 10 + (W - 20) * i / 8, xm = 10 + (W - 20) * (i + 0.5) / 8
    if (i) for (const [a, b] of [[3, 10], [H - 10, H - 3]]) S.line(0, 'grid', [x0, a, x0, b])
    for (const y of [4.9, H - 8.1]) S.text(0, String(i + 1), xm, y, 3.1, 2, 3, 0.85)
  }
  for (let i = 0; i < 6; i++) {
    const y0 = 10 + (H - 20) * i / 6, ym = 10 + (H - 20) * (i + 0.5) / 6
    if (i) for (const [a, b] of [[3, 10], [W - 10, W - 3]]) S.line(0, 'grid', [a, y0, b, y0])
    for (const x of [6.5, W - 6.5]) S.text(0, 'ABCDEF'[i], x, ym - 1.5, 3.1, 2, 3, 0.85)
  }
  // Title block
  const x0 = W - 10 - 112, x1 = W - 10, y0 = 10, y1 = 48
  S.line(0, 'frame', [x0, y0, x0, y1, x1, y1])
  for (const y of [20, 34]) S.line(0, 'grid', [x0, y, x1, y])
  S.line(0, 'grid', [x0 + 74, 20, x0 + 74, y1])
  for (const x of [28, 52, 74]) S.line(0, 'grid', [x0 + x, y0, x0 + x, 20])
  const label = (s, x, y) => S.text(0, s, x, y, 1.75, 0, 0, 0.85)
  label('TITLE', x0 + 1.6, 45); S.text(0, spec.title, x0 + 2, 38.2, Math.min(4, 70 / (spec.title.length * 0.9)), 0, 6, 1)
  label('DRAWING NO.', x0 + 1.6, 31); S.text(0, spec.dwg, x0 + 2, 23, 4.2, 0, 3, 1)
  const [k0, v0] = spec.source || ['SOURCE STEP', 'REXUS FENRIR']
  label(k0, x0 + 75.6, 45); S.text(0, v0, x0 + 76, 38.2, 2.8, 0, 6, 0.9)
  label(spec.kind ? 'DISCIPLINE' : 'PROJECTION', x0 + 75.6, 31)
  label('SCALE', x0 + 1.6, 17); S.text(0, scale, x0 + 2.4, 11.8, 3.1, 0, 6)
  label('REV', x0 + 29.6, 17); S.text(0, spec.rev || 'V31', x0 + 34, 11.8, 3.1, 0, 3)
  label('SIZE', x0 + 53.6, 17); S.text(0, 'A4', x0 + 60, 11.8, 3.1, 0, 6)
  label('SHEET', x0 + 75.6, 17); S.text(0, `${no} OF ${count}`, x0 + 84, 11.8, 3.1, 0, 6)
  if (spec.kind) { S.text(0, spec.kind, x0 + 76, 23.4, 2.8, 0, 6, 0.9); return }
  // Third-angle projection symbol: end circles, then the truncated cone.
  const px = x0 + 86, py = 25.2
  S.circle(0, 'thin', px, py, 3.2, 22); S.circle(0, 'thin', px, py, 1.6, 16)
  S.line(0, 'thin', [px + 7, py - 1.6, px + 16, py - 3.2, px + 16, py + 3.2, px + 7, py + 1.6, px + 7, py - 1.6])
  S.line(0, 'center', [px - 4.4, py, px + 18, py]); S.line(0, 'center', [px, py - 4.4, px, py + 4.4])
}

const FU = p => p[0], FV = p => p[1], MW = p => -p[2]
const ISO_U = p => (p[0] + p[2]) * 0.7071, ISO_V = p => p[1] * 0.8165 + (p[0] - p[2]) * 0.4082

/** Build one sheet, or null when the part is not in the file. `source` is extractParts() output. */
export const buildSheet = (...args) => drain(buildSheetSteps(...args))
/** The same in small steps (src/steps.js). */
export function* buildSheetSteps(source, spec, no, count) {
  const S = new Sheet()
  const ga = !spec.at, part = ga ? null : findPart(source, spec)
  if (!ga && !part) return null
  const all = ga ? [...source.parts.values()].flatMap(p => p.edges) : part.edges
  const view = toView(all, spec.n)
  yield
  let gaCut = null
  if (ga) {
    let k = 0
    gaCut = yield* assemblyCut([...source.parts.values()].map(p => view.edges.slice(k, k += p.edges.length)))
    // General arrangement: keep the edges that read at 1:5 (longer than 30 mm on the part).
    view.edges = view.edges.filter(e => {
      let L = 0
      for (let i = 1; i < e.pts.length; i++) L += Math.hypot(e.pts[i][0] - e.pts[i - 1][0], e.pts[i][1] - e.pts[i - 1][1], e.pts[i][2] - e.pts[i - 1][2])
      return L > 30
    })
  }
  const [w, h, d] = view.size
  spec = {...spec, dwg: ga ? 'FENRIR-V31-GA' : `FENRIR-V31-${String(spec.no).padStart(3, '0')}`}

  // Left block: front view, side view to its right, top view above (third angle).
  const s = fitScale(w + d, h + d, 128, 128)
  const W = w * s, H = h * s, D = d * s
  const blockW = W + 14 + D, blockH = H + 14 + D
  const fx = 30 + Math.max(0, (128 - blockW) / 2) + W / 2
  const fy = 36 + Math.max(0, (146 - blockH) / 2) + H / 2
  const sx = fx + W / 2 + 14 + D / 2, ty = fy + H / 2 + 14 + D / 2
  border(S, spec, no, count, scaleName(s))
  const pen = {pen: ga ? 'fine' : 'outline'}
  yield
  drawView(S, view.edges, FU, FV, fx, fy, s, pen)
  yield
  drawView(S, view.edges, MW, FV, sx, fy, s, pen)
  yield
  drawView(S, view.edges, FU, MW, fx, ty, s, pen)
  yield
  S.chain(1, fx - W / 2 - 4, fy, fx + W / 2 + 4, fy)
  S.chain(1, fx, fy - H / 2 - 4, fx, fy + H / 2 + 4)
  S.chain(1, fx, ty - D / 2 - 3, fx, ty + D / 2 + 3)

  // Overall dimensions, measured from the projected bounding box.
  const turned = Math.abs(w - h) < w * 0.01 && features(view).groups.some(g => Math.abs(g.d - w) < w * 0.03)
  dimH(S, fx - W / 2, fx + W / 2, fy - H / 2, fy - H / 2 - 13, turned ? `Ø${n1(Math.max(w, h))}` : `${n1(w)} ±0.1`)
  dimV(S, fy - H / 2, fy + H / 2, fx - W / 2, fx - W / 2 - 10, n1(h))
  dimH(S, sx - D / 2, sx + D / 2, fy - H / 2, fy - H / 2 - (D > 20 ? 13 : 7), n1(d))

  // Features: hole callout with GD&T, hole pitch, a radius, an angle.
  const ft = features(view)
  const onSheet = p => [fx + p.x * s, fy + p.y * s]
  const holes = ft.groups.filter(g => g.d < w * 0.45 && g.d * s > 0.9)
  const right = fx + W / 2
  const topNote = fy + H / 2 + 7
  if (holes.length) {
    const g = holes[0]
    const c = g.list.reduce((a, b) => (b.x + b.y > a.x + a.y ? b : a))
    const [hx, hy] = onSheet(c), r = c.r * s
    leader(S, hx + r * 0.7, hy + r * 0.7, Math.min(right + 3, hx + 10), topNote, `${g.list.length > 1 ? g.list.length + 'X ' : ''}Ø${n1(g.d)} ±0.05`)
    for (const o of holes.slice(0, 3)) for (const k of o.list.slice(0, 14)) {
      const [x, y] = onSheet(k), e = k.r * s + 1.3
      S.line(1, 'center', [x - e, y, x + e, y]); S.line(1, 'center', [x, y - e, x, y + e])
    }
    if (g.list.length > 1) {
      const lo = g.list.reduce((a, b) => (b.x < a.x ? b : a)), hi = g.list.reduce((a, b) => (b.x > a.x ? b : a))
      if ((hi.x - lo.x) * s > 26 && hi.x - lo.x < w * 0.985) dimH(S, fx + lo.x * s, fx + hi.x * s, fy - H / 2, fy - H / 2 - 7.5, n1(hi.x - lo.x))
    }
  }
  const arc = !ga && ft.arcs.find(a => a.r * s > 1.2 && a.r < w * 0.4)
  if (arc) {
    const [ax, ay] = [fx + arc.p[0] * s, fy + arc.p[1] * s]
    leader(S, ax, ay, ax + (ax < fx ? 9 : -9), ay + (ay < fy ? 8 : -8), `R${n1(arc.r)}`)
  }
  const sl = !ga && ft.slants[0]
  if (sl && sl.L * s > 9) {
    const [a, b] = sl.f[1] < sl.l[1] ? [sl.f, sl.l] : [sl.l, sl.f]
    const x = fx + a[0] * s, y = fy + a[1] * s, dirR = b[0] > a[0], R = Math.min(13, sl.L * s * 0.6)
    const th = sl.ang * Math.PI / 180
    S.line(3, 'dim', [x, y, x + (dirR ? 1 : -1) * (R + 3), y])
    S.circle(3, 'dim', x, y, R, 12, dirR ? 0 : Math.PI, dirR ? th : Math.PI - th)
    S.text(3, `${n1(sl.ang)}°`, x + (dirR ? 1 : -1) * (R + 1.5), y + 1.6, 3.2, dirR ? 0 : 1)
  }

  // Right column: sections (and the isometric view when there is room).
  const RX = 236, top = 194
  yield
  const cut = gaCut || bestCut(view)
  yield
  let y = top
  const sectionTitle = (name, sc, yy) => {
    S.text(3, `SECTION ${name}`, RX, yy, 3.6, 2, 3, 1)
    S.text(3, `SCALE ${scaleName(sc)}`, RX, yy - 4.6, 2.3, 2, 0, 0.9)
  }
  let faceHatched = 0
  if (spec.face) {
    // Mid-plane section parallel to the face: each hatch line is its own exact cut.
    const fs = fitScale(w, h, 92, 82)
    const cy = y - h * fs / 2
    const q = Math.SQRT1_2, gap = 3 / fs, reach = (w + h) * q / 2
    let k = 0, tried = 0
    const rows = []
    for (let c = -reach + gap * 0.51; c < reach; c += gap, k++) {
      // A line that grazes a corner may not pair up; a hair to either side usually does.
      let slabs = null
      for (const o of [0, 0.12, -0.12, 0.25, -0.25]) if ((slabs = cutSlabs(view.edges, -q, q, c + o * gap))) break
      tried++
      if (!slabs) continue
      const mid = slabs.reduce((a, b) => (b.w1 - b.w0 > a.w1 - a.w0 ? b : a))
      faceHatched++
      const segs = mid.spans.map(([t0, t1]) => [t0, t1].map(t => [RX + (-q * c - q * t) * fs, cy + (q * c - q * t) * fs]))
      rows.push(k % 2 ? segs.reverse().map(g => g.reverse()) : segs)
    }
    if (faceHatched > tried * 0.7) {
      for (const segs of rows) for (const [a, b] of segs) S.line(2, 'hatch', [...a, ...b])
      drawView(S, view.edges.filter(e => e.pts.every(p => Math.abs(p[2] - e.pts[0][2]) < 0.05)), FU, FV, RX, cy, fs)
      y -= h * fs + 7
      sectionTitle('B-B', fs, y)
      // Cutting plane B-B on the side view.
      S.chain(3, sx, fy - H / 2 - 4, sx, fy + H / 2 + 3)
      for (const e of [-1, 1]) {
        const by = fy + e * (H / 2 - 5)
        S.line(3, 'frame', [sx, by, sx + D / 2 + 6, by]); S.arrow(sx + D / 2 + 1, by, -1, 0)
        S.text(3, 'B', sx + D / 2 + 7.5, by - 1.7, 3.4, 0, 3)
      }
      y -= 11
    } else faceHatched = 0
  }
  if (cut) {
    const L = view.size[cut.vertical ? 1 : 0]
    const room = faceHatched ? y - 62 : 62
    const cs = fitScale(L, d, 94, Math.max(8, room))
    const cy = y - d * cs / 2
    // cutSlabs measures t along +v for a u-cut and along -u for a v-cut.
    // In the assembly section neighbouring parts get different hatch spacing.
    if (cut.cuts) for (let i = 0; i < cut.cuts.length; i++) { drawSection(S, cut.cuts[i], RX, cy, cs, 1.1 + (i % 3) * 0.35); yield }
    else drawSection(S, cut.slabs, RX, cy, cs, Math.max(1.3, Math.min(2.6, d * cs * 0.22)))
    if (cut.cuts) S.text(3, 'SHELL NOT SHOWN', RX, y - d * cs - 15, 2.3, 2, 0, 0.9)
    else dimV(S, cy - d * cs / 2, cy + d * cs / 2, RX - L * cs / 2, RX - L * cs / 2 - (d * cs > 14 ? 8 : 4), n1(d))
    y -= d * cs + 7
    sectionTitle('A-A', cs, y)
    y -= 9
    const [ax0, ay0, ax1, ay1] = cut.vertical
      ? [fx + cut.c * s, fy - H / 2 - 1.5, fx + cut.c * s, fy + H / 2 + 3]
      : [fx - W / 2 - 3, fy + cut.c * s, fx + W / 2 + 3, fy + cut.c * s]
    S.chain(3, ax0, ay0, ax1, ay1)
    const [vx, vy] = cut.vertical ? [1, 0] : [0, 1]
    for (const [px, py] of [[ax0, ay0], [ax1, ay1]]) {
      S.line(3, 'frame', [px, py, px + vx * 5, py + vy * 5]); S.arrow(px + vx * 5, py + vy * 5, vx, vy)
      S.text(3, 'A', px + vx * 7.5, py + vy * 6 - (cut.vertical ? 1.6 : 0), 3.4, 2, 3)
    }
  }
  if (y - 54 > 24) {
    const iw = (w + d) * 0.7071, ih = h * 0.8165 + (w + d) * 0.4082
    const is = Math.min(88 / iw, (y - 58) / ih, s * 1.6)
    const cy = 55 + ih * is / 2
    drawView(S, view.edges, ISO_U, ISO_V, RX, cy, is, {pen: ga ? 'ghost' : 'thin'})
  }

  // GD&T, datum and notes under the views.
  let gx = 14
  gx += gdt(S, gx, 14, 'flat', '0.05', []) + 5
  gx += gdt(S, gx, 14, 'perp', '0.1', ['A']) + 5
  if (holes.length) gdt(S, gx, 14, 'pos', 'Ø0.1', ['A', 'B'])
  S.text(3, 'ISO 2768-mK', 110, 15.6, 2.8, 0, 0, 0.9)

  return {
    ...S, title: spec.title, dwg: spec.dwg, scale: s,
    info: {size: view.size.map(v => +v.toFixed(2)), cut: cut && {vertical: cut.vertical, c: cut.c, slabs: cut.slabs.length}, faceHatched, holes: holes.length},
  }
}
