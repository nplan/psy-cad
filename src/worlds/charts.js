// =====================================================================================
//  CHARTS — chart and diagram sheets for the Spreadsheets world. Pure geometry, no GL.
//
//  Every sheet looks like a chart tab of a workbook: title bar, faint cell grid, the chart,
//  sheet tabs. Two of them stand out of the paper as real 3D geometry. The data is synthetic.
//  Colours come from the shared palette roles (see roleColor in fly3d.js), so the mood engine
//  drives them like everything else; series also differ by dash, marker or label.
//
//  Units: 1/100 of a world unit, origin bottom left, sheet 355 × 228. z points at the camera.
// =====================================================================================
export const CHART_W = 355, CHART_H = 228
const TAU = Math.PI * 2
const X0 = 26, X1 = 341, Y0 = 34, Y1 = 190     // default plot area

function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const f1 = v => v.toFixed(1), int = v => String(Math.round(v))
const signed = v => (v >= 0 ? '+' : '') + v.toFixed(1)
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Collects lines, quads and glyphs. `order` is the running number used for the reveal. */
class Chart {
  constructor(seed) { this.rng = prng(seed); this.lines = []; this.quads = []; this.texts = []; this.order = 0 }
  /** Polyline of [x, y] or [x, y, z] points. */
  path(pts, {w = 0.55, a = 0.8, role = 0, dash = 0} = {}) {
    let run = 0
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-6
      const seg = (t0, t1) => { const at = t => [0, 1, 2].map(k => (p[k] || 0) + ((q[k] || 0) - (p[k] || 0)) * t); this.lines.push({p: at(t0), q: at(t1), w, a, role, n: this.order++}) }
      if (!dash) { seg(0, 1); continue }
      for (let d = -(run % (dash * 2)); d < L; d += dash * 2) { const s = Math.max(0, d), e = Math.min(L, d + dash); if (e > s) seg(s / L, e / L) }
      run += L
    }
  }
  line(x0, y0, x1, y1, o) { this.path([[x0, y0], [x1, y1]], o) }
  box(x0, y0, x1, y1, o) { this.path([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], o) }
  arc(x, y, r, a0, a1, o, n = Math.max(8, Math.ceil(Math.abs(a1 - a0) * 14))) { this.path(Array.from({length: n + 1}, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [x + Math.cos(a) * r, y + Math.sin(a) * r] }), o) }
  /** Soft fill (shape 3), or a dot (1) / ring (2). */
  fill(x0, y0, x1, y1, role, a, shape = 3) { this.quads.push({x: (x0 + x1) / 2, y: (y0 + y1) / 2, hx: Math.abs(x1 - x0) / 2, hy: Math.abs(y1 - y0) / 2, role, a, shape, n: this.order++}) }
  dot(x, y, r, role, a = 0.95, shape = 1) { this.fill(x - r, y - r, x + r, y + r, role, a, shape) }
  /** Bar with a clear outline and a light body, so it reads at any depth. */
  bar(x0, y0, x1, y1, role, a = 0.34) { this.fill(x0, y0, x1, y1, role, a); this.box(x0, y0, x1, y1, {role, w: 0.5, a: 0.85}) }
  /** align: 0 left, 1 right, 2 centre. h is the cap height, y the baseline. */
  text(s, x, y, h = 5, align = 0, role = 6, a = 0.92) { this.texts.push({s: String(s), x, y, h, align, role, a, n: this.order}); this.order += 2 }

  sheet(title, formula, tab) {
    this.box(0.5, 0.5, CHART_W - 0.5, CHART_H - 0.5, {w: 0.85, a: 0.85, role: 3})
    this.fill(0, 214, CHART_W, CHART_H, 1, 0.12); this.fill(0, 0, CHART_W, 13, 0, 0.1)
    this.line(0, 214, CHART_W, 214, {w: 0.55, a: 0.7, role: 2}); this.line(0, 13, CHART_W, 13, {w: 0.45, a: 0.6, role: 0})
    for (let x = 29.6; x < CHART_W - 4; x += 29.6) this.line(x, 13, x, 214, {w: 0.2, a: 0.1, role: 5})
    for (let y = 23; y < 212; y += 10.05) this.line(0, y, CHART_W, y, {w: 0.2, a: 0.1, role: 5})
    this.text(title, 5, 218.4, 5.6, 0, 3); this.text(formula, CHART_W - 5, 218.8, 4.4, 1, 4)
    ;['DATA', 'PIVOT', tab, 'NOTES'].forEach((t, i) => { const x = 6 + i * 44; this.text(t, x + 20, 4.4, 4, 2, i === 2 ? 3 : 5, i === 2 ? 1 : 0.6); if (i === 2) this.box(x, 1.8, x + 40, 13, {role: 3, w: 0.5, a: 0.8}); else this.line(x + 41, 2, x + 41, 12, {role: 5, w: 0.25, a: 0.4}) })
  }
  /** Value axis with recessive gridlines. Returns the y scale. */
  yAxis(x0, x1, y0, y1, lo, hi, steps = 4, fmt = int) {
    const Y = v => y0 + (v - lo) / (hi - lo) * (y1 - y0)
    for (let i = 0; i <= steps; i++) { const v = lo + (hi - lo) * i / steps; this.line(x0, Y(v), x1, Y(v), {w: 0.25, a: i ? 0.26 : 0.75, role: 5}); this.text(fmt(v), x0 - 2, Y(v) - 1.8, 3.6, 1, 5, 0.85) }
    return Y
  }
  legend(x, y, items) { for (const [name, role, dash] of items) { this.line(x, y + 1.8, x + 10, y + 1.8, {role, w: 1, a: 0.95, dash}); this.text(name, x + 13, y, 3.9); x += 19 + name.length * 3.6 } }
}

// ---- Sheets ----------------------------------------------------------------------------
function columns(C) {
  C.sheet('REVENUE_BY_MONTH.XLSX', '=SUM(PIVOT!B2:B13)', 'CHART')
  const plan = MONTHS.map((_, i) => 42 + i * 3.4 + 9 * Math.sin(i * 0.9)), real = plan.map(v => v * (0.84 + 0.34 * C.rng()))
  const Y = C.yAxis(X0, X1, Y0, 168, 0, 100), W = (X1 - X0) / 12
  real.forEach((v, i) => {
    const x = X0 + (i + 0.5) * W
    C.bar(x - 8, Y(0), x + 8, Y(v), 0)
    C.text(f1(v), x, Y(v) + 2.4, 3.6, 2); C.text(MONTHS[i], x, Y0 - 7, 3.8, 2, 5)
  })
  C.path(plan.map((v, i) => [X0 + (i + 0.5) * W, Y(v)]), {role: 4, w: 0.8, a: 0.95, dash: 5})
  C.legend(X0, 200, [['ACTUAL', 0], ['PLAN', 4, 3]])
  C.text(signed((real.reduce((a, b) => a + b) / plan.reduce((a, b) => a + b) - 1) * 100) + '%', X1, 194, 12, 1, 3); C.text('ACTUAL VS PLAN', X1, 186, 3.8, 1, 5)
}

function trends(C) {
  C.sheet('SENSOR_TRENDS.XLSX', '=AVERAGE(DATA!C:C)', 'TREND')
  const Y = C.yAxis(X0, 316, Y0, Y1, 0, 80), n = 72, X = i => X0 + i / (n - 1) * (316 - X0)
  ;[['TEMP', 0, 52, 0], ['LOAD', 2, 34, 0], ['FLOW', 4, 16, 4]].forEach(([name, role, base, dash], s) => {
    let v = 0
    const p = Array.from({length: n}, (_, i) => { v = v * 0.86 + (C.rng() - 0.5) * 7; return base + v + 7 * Math.sin(i * (0.1 + s * 0.045) + s * 2) })
    if (!s) p.forEach((q, i) => { if (i % 2) C.line(X(i), Y(0), X(i), Y(q), {role, w: 0.3, a: 0.16}) })
    C.path(p.map((q, i) => [X(i), Y(q)]), {role, w: 0.95, a: 0.95, dash})
    C.dot(X(n - 1), Y(p[n - 1]), 2.6, role); C.text(name, X(n - 1) + 5, Y(p[n - 1]) - 2, 4.2, 0)
  })
  for (let i = 0; i < 9; i++) C.text(String(i * 3).padStart(2, '0') + ':00', X0 + i / 8 * (316 - X0), Y0 - 7, 3.6, 2, 5)
  C.legend(X0, 200, [['TEMP', 0], ['LOAD', 2], ['FLOW', 4, 3]])
}

function scatter(C) {
  C.sheet('REGRESSION.XLSX', '=LINEST(C2:C91,B2:B91)', 'SCATTER')
  const x1 = 232, Y = C.yAxis(X0, x1, Y0, Y1, 0, 100), X = v => X0 + v / 100 * (x1 - X0)
  for (let i = 0; i <= 4; i++) { C.line(X(i * 25), Y0, X(i * 25), Y1, {role: 5, w: 0.25, a: 0.2}); C.text(i * 25, X(i * 25), Y0 - 7, 3.6, 2, 5) }
  const pts = Array.from({length: 90}, () => { const x = 4 + C.rng() * 92; return [x, Math.max(2, Math.min(98, 14 + x * 0.72 + (C.rng() + C.rng() + C.rng() - 1.5) * 26))] })
  for (const [x, y] of pts) C.dot(X(x), Y(y), 1.7, 0, 0.9)
  const m = [0, 1].map(k => pts.reduce((a, p) => a + p[k], 0) / pts.length)
  const sxy = pts.reduce((a, p) => a + (p[0] - m[0]) * (p[1] - m[1]), 0), sxx = pts.reduce((a, p) => a + (p[0] - m[0]) ** 2, 0), syy = pts.reduce((a, p) => a + (p[1] - m[1]) ** 2, 0)
  const b = sxy / sxx, c = m[1] - b * m[0], r2 = sxy * sxy / sxx / syy
  C.line(X(2), Y(c + b * 2), X(98), Y(c + b * 98), {role: 4, w: 1, a: 1})
  for (const d of [-14, 14]) C.line(X(4), Y(Math.max(0, c + b * 4 + d)), X(96), Y(Math.min(100, c + b * 96 + d)), {role: 4, w: 0.4, a: 0.6, dash: 4})
  // Residual histogram, turned on its side next to the fit report
  const bins = new Array(9).fill(0)
  for (const [x, y] of pts) bins[Math.max(0, Math.min(8, Math.floor((y - c - b * x + 36) / 8)))]++
  C.text('RESIDUALS', 254, 183, 4.2, 0, 3)
  bins.forEach((v, i) => { const y = 92 + i * 9.6; C.bar(254, y, 254 + 3 + v * 2.6, y + 7, 2); C.text(v, 261 + v * 2.6, y + 1.8, 3.6, 0, 5) })
  ;[['SLOPE', b.toFixed(4)], ['INTERCEPT', c.toFixed(3)], ['R SQUARED', r2.toFixed(4)], ['N', pts.length]].forEach(([k, v], i) => { const y = 74 - i * 11; C.text(k, 254, y, 3.9, 0, 5); C.text(v, X1, y, 4.6, 1, 6); C.line(254, y - 3, X1, y - 3, {role: 5, w: 0.25, a: 0.35}) })
}

function gauges(C) {
  C.sheet('PLANT_KPI.XLSX', '=INDEX(KPI!A:F,MATCH(NOW(),A:A))', 'GAUGES')
  const items = [['LOAD', '%', 100, 0], ['PRESSURE', 'BAR', 16, 2], ['RPM', 'X100', 80, 0], ['TEMP', 'C', 120, 4], ['YIELD', '%', 100, 2], ['TORQUE', 'NM', 60, 4]]
  items.forEach(([name, unit, max, role], i) => {
    const x = 64 + (i % 3) * 114, y = 146 - Math.floor(i / 3) * 92, r = 38, v = 0.3 + 0.62 * C.rng(), A = t => Math.PI * 1.2 - t * Math.PI * 1.4
    C.arc(x, y, r, A(0), A(1), {role: 5, w: 0.4, a: 0.5})
    for (const q of [r - 6, r - 5, r - 4, r - 3]) C.arc(x, y, q, A(0), A(v), {role, w: 0.8, a: 0.7})
    C.arc(x, y, r + 3, A(0.84), A(1), {role: 3, w: 1.1, a: 0.9})
    for (let k = 0; k <= 20; k++) { const a = A(k / 20), d = k % 5 ? 2.5 : 5; C.line(x + Math.cos(a) * r, y + Math.sin(a) * r, x + Math.cos(a) * (r + d - 5.5), y + Math.sin(a) * (r + d - 5.5), {role: 6, w: 0.35, a: 0.6}) }
    for (let k = 0; k <= 4; k++) { const a = A(k / 4); C.text(int(max * k / 4), x + Math.cos(a) * (r + 8.5), y + Math.sin(a) * (r + 7) - 1.6, 3.4, 2, 5) }
    const a = A(v), nx = -Math.sin(a) * 1.6, ny = Math.cos(a) * 1.6
    C.path([[x + nx, y + ny], [x + Math.cos(a) * (r - 8), y + Math.sin(a) * (r - 8)], [x - nx, y - ny]], {role: 6, w: 0.6, a: 1})
    C.dot(x, y, 3.4, 3, 1, 2)
    C.text(f1(v * max), x, y - 20, 8, 2); C.text(`${name} ${unit}`, x, y - 29, 3.9, 2, 3)
  })
}

function pivot(C) {
  C.sheet('PIVOT_REGION_PRODUCT.XLSX', '=GETPIVOTDATA("NET",$A$3)', 'PIVOT')
  const regions = ['NORTH', 'SOUTH', 'EAST', 'WEST'], prods = ['ALPHA', 'BETA', 'GAMMA'], cols = ['Q1', 'Q2', 'Q3', 'Q4', 'TOTAL']
  const xs = [100, 144, 188, 232, 276], rowH = 10.05, bx = 316
  let y = 193
  C.fill(4, y, X1 + 8, y + rowH, 2, 0.16)
  C.text('REGION / PRODUCT', 8, y + 3, 4.2, 0, 3); cols.forEach((c, i) => C.text(c, xs[i], y + 3, 4.2, 1, 3)); C.text('SHARE', bx, y + 3, 4.2, 2, 3)
  C.line(4, y, X1 + 8, y, {role: 3, w: 0.55, a: 0.8})
  const grand = [0, 0, 0, 0]
  for (const r of regions) {
    const rows = prods.map(() => [0, 1, 2, 3].map(() => 20 + C.rng() * 75)), sum = [0, 1, 2, 3].map(q => rows.reduce((a, v) => a + v[q], 0))
    sum.forEach((v, q) => { grand[q] += v })
    y -= rowH
    C.box(7, y + 3, 11, y + 7, {role: 4, w: 0.35, a: 0.9}); C.line(8, y + 5, 10, y + 5, {role: 4, w: 0.35, a: 0.9})
    C.text(r, 14, y + 3, 4.2, 0, 0); [...sum, sum.reduce((a, b) => a + b)].forEach((v, q) => C.text(f1(v), xs[q], y + 3, 4.2, 1, 0))
    C.line(4, y, X1 + 8, y, {role: 5, w: 0.3, a: 0.45})
    rows.forEach((v, k) => {
      y -= rowH
      const t = v.reduce((a, b) => a + b)
      C.text(prods[k], 24, y + 3, 4, 0, 6, 0.8)
      v.forEach((n, q) => { C.fill(xs[q] - 36, y + 0.6, xs[q] + 3, y + rowH - 0.6, 1, 0.05 + 0.3 * (n - 20) / 75); C.text(f1(n), xs[q], y + 3, 4, 1, 6, 0.85) })
      C.text(f1(t), xs[4], y + 3, 4, 1, 2); C.bar(289, y + 2.4, 289 + 54 * t / 380, y + 7.6, 2, 0.4)
    })
  }
  y -= rowH
  C.line(4, y + rowH, X1 + 8, y + rowH, {role: 3, w: 0.6, a: 0.85}); C.text('GRAND TOTAL', 8, y + 3, 4.3, 0, 3)
  ;[...grand, grand.reduce((a, b) => a + b)].forEach((v, q) => C.text(f1(v), xs[q], y + 3, 4.3, 1, 3))
}

function candles(C) {
  C.sheet('OHLC_DAILY.CSV', '=STOCKHISTORY(A1,B1,C1)', 'OHLC')
  const Y = C.yAxis(X0, X1, 74, 196, 80, 130, 5), n = 44, W = (X1 - X0) / n
  let p = 108
  const close = []
  for (let i = 0; i < n; i++) {
    const o = p, c = Math.max(87, Math.min(124, o + (C.rng() - 0.46) * 11)), hi = Math.max(o, c) + C.rng() * 5, lo = Math.min(o, c) - C.rng() * 5, x = X0 + (i + 0.5) * W, up = c >= o
    C.line(x, Y(lo), x, Y(hi), {role: up ? 2 : 4, w: 0.4, a: 0.85})
    C.box(x - W * 0.3, Y(Math.min(o, c)), x + W * 0.3, Y(Math.max(o, c) + 0.4), {role: up ? 2 : 4, w: 0.5, a: 0.95})
    if (up) C.fill(x - W * 0.3, Y(o), x + W * 0.3, Y(c), 2, 0.5)
    C.bar(x - W * 0.3, 30, x + W * 0.3, 32 + C.rng() * 26 + Math.abs(c - o) * 1.2, 5, 0.18)
    close.push(c); p = c
  }
  const avg = close.map((_, i) => { const s = close.slice(Math.max(0, i - 7), i + 1); return s.reduce((a, b) => a + b) / s.length })
  C.path(avg.map((v, i) => [X0 + (i + 0.5) * W, Y(v)]), {role: 3, w: 0.8, a: 1})
  C.line(X0, 30, X1, 30, {role: 5, w: 0.3, a: 0.7}); C.text('VOL', X0 - 2, 42, 3.6, 1, 5)
  C.line(X0, Y(p), X1, Y(p), {role: 6, w: 0.35, a: 0.8, dash: 4}); C.text('LAST ' + p.toFixed(2), X1, 201, 6, 1, 6)
  for (let i = 0; i < 9; i++) C.text('W' + String(18 + i), X0 + (i + 0.5) * (X1 - X0) / 9, 21, 3.6, 2, 5)
}

function bridge(C) {
  C.sheet('COST_BRIDGE.XLSX', '=SUBTOTAL(109,D2:D9)', 'BRIDGE')
  const x1 = 214, Y = C.yAxis(X0, x1, Y0, Y1, 0, 160), steps = [['START', 84], ['VOLUME', 31], ['PRICE', 18], ['LABOUR', -22], ['ENERGY', -14], ['SCRAP', -8], ['MIX', 26]], W = (x1 - X0) / 8
  let v = 0
  steps.forEach(([name, d], i) => {
    const x = X0 + (i + 0.5) * W, to = v + d
    C.bar(x - 8, Y(Math.min(v, to)), x + 8, Y(Math.max(v, to)), i ? (d > 0 ? 2 : 4) : 0)
    C.text(i ? signed(d) : f1(d), x, Y(Math.max(v, to)) + 2.4, 3.6, 2); C.text(name, x, Y0 - 7, 3, 2, 5)
    C.line(x + 8, Y(to), x + W - 8, Y(to), {role: 5, w: 0.35, a: 0.7}); v = to
  })
  C.bar(X0 + 7.5 * W - 8, Y(0), X0 + 7.5 * W + 8, Y(v), 0); C.text(f1(v), X0 + 7.5 * W, Y(v) + 2.4, 3.6, 2); C.text('END', X0 + 7.5 * W, Y0 - 7, 3, 2, 5)
  // Share ring, largest part first, each part labelled
  const cx = 283, cy = 134, parts = [['STEEL', 0.36], ['LABOUR', 0.27], ['ENERGY', 0.21], ['FREIGHT', 0.16]], R = [0, 2, 4, 1]
  let a = Math.PI / 2
  parts.forEach(([name, s], i) => {
    const b = a - s * TAU, o = {role: R[i], w: 0.7, a: 0.85}
    for (let r = 28; r <= 44; r += 3.2) C.arc(cx, cy, r, a - 0.03, b + 0.03, {...o, a: r === 28 || r > 43 ? 0.95 : 0.42})
    for (const e of [a - 0.03, b + 0.03]) C.line(cx + Math.cos(e) * 28, cy + Math.sin(e) * 28, cx + Math.cos(e) * 44, cy + Math.sin(e) * 44, o)
    const m = (a + b) / 2
    C.text(int(s * 100) + '%', cx + Math.cos(m) * 53, cy + Math.sin(m) * 51 - 2, 4.4, 2)
    const y = 66 - i * 9.5
    C.fill(244, y - 0.5, 249, y + 4.5, R[i], 0.9); C.text(name, 253, y, 4.2); C.text((s * 412).toFixed(1), X1, y, 4.2, 1)
    a = b
  })
  C.text('412K', cx, cy - 3, 8.5, 2, 6)
}

function surface(C) {
  C.sheet('RESPONSE_SURFACE.XLSX', '=MMULT(A2:X25,TRANSPOSE(W))', 'SURFACE')
  // Axonometric base, but the height also leaves the paper, so the mesh has real parallax.
  let top = -9, low = 9, sum = 0, calls = 0
  const n = 26, P = (i, j) => {
    const u = i / (n - 1) * 2 - 1, v = j / (n - 1) * 2 - 1, r = Math.hypot(u * 1.2, v)
    const h = 0.62 * Math.cos(r * 5.2) * Math.exp(-r * 1.1) + 0.42 * Math.exp(-((u - 0.5) ** 2 + (v + 0.45) ** 2) * 9)
    top = Math.max(top, h); low = Math.min(low, h); sum += h; calls++
    return [178 + (u - v) * 78, 92 + (u + v) * 33 + h * 62, 6 + h * 46 - (u + v) * 14]
  }
  const Z = (i, j) => { const p = P(i, j); return {role: p[2] > 20 ? 4 : p[2] > 4 ? 0 : 2, w: 0.5, a: 0.75} }
  for (let j = 0; j < n; j++) for (let i = 1; i < n; i++) { C.path([P(i - 1, j), P(i, j)], Z(i, j)); C.path([P(j, i - 1), P(j, i)], Z(j, i)) }
  const F = (u, v) => [178 + (u - v) * 78, 92 + (u + v) * 33, -(u + v) * 14]
  C.path([F(-1, -1), F(1, -1), F(1, 1), F(-1, 1), F(-1, -1)], {role: 5, w: 0.5, a: 0.8})
  for (let k = -0.5; k < 1; k += 0.5) { C.path([F(k, -1), F(k, 1)], {role: 5, w: 0.3, a: 0.35}); C.path([F(-1, k), F(1, k)], {role: 5, w: 0.3, a: 0.35}) }
  C.text('X1', 246, 40, 5, 2, 3); C.text('X2', 110, 40, 5, 2, 3); C.text('Z = F(X1, X2)', 10, 198, 5, 0, 3)
  ;[['MAX', top.toFixed(3)], ['MIN', low.toFixed(3)], ['MEAN', (sum / calls).toFixed(3)]].forEach(([k, v], i) => { C.text(k, 292, 198 - i * 9, 4, 0, 5); C.text(v, X1, 198 - i * 9, 4.4, 1) })
}

function towers(C) {
  C.sheet('DEMAND_MATRIX.XLSX', '=SUMIFS(D:D,A:A,$F2,B:B,G$1)', 'MATRIX')
  // Columns grow straight out of the paper toward the camera.
  const nx = 10, ny = 6, w = 24, h = 23, ox = 44, oy = 38
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = Math.max(0.06, Math.min(1, 0.5 + 0.42 * Math.sin(i * 0.8 + j) * Math.cos(j * 0.9) + (C.rng() - 0.5) * 0.35)), z = 4 + v * 62
    const x0 = ox + i * (w + 5), y0 = oy + j * (h + 4), x1 = x0 + w, y1 = y0 + h, o = {role: v > 0.72 ? 4 : v > 0.4 ? 0 : 2, w: 0.5, a: 0.8}
    C.path([[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], [x0, y0, 0]], {...o, a: 0.35})
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) C.path([[x, y, 0], [x, y, z]], o)
    C.path([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, z]], {...o, w: 0.7, a: 1})
    C.text(int(v * 100), (x0 + x1) / 2, (y0 + y1) / 2 - 2.4, 5, 2, 6, 0.75)
    if (!j) C.text('WK' + (i + 31), (x0 + x1) / 2, oy - 8, 3.8, 2, 5)
    if (!i) C.text('LINE' + (j + 1), ox - 5, (y0 + y1) / 2 - 2, 3.8, 1, 5)
  }
  C.text('UNITS PER WEEK AND LINE', 44, 202, 4.6, 0, 3)
}

function precedents(C) {
  C.sheet('TRACE_PRECEDENTS.XLSX', '=SUM(D2:D3)', 'TRACE')
  // Formula dependency diagram: inputs on the left feed the model, results on the right.
  const cols = [['PRICE', 'VOLUME', 'RATE', 'LIMIT', 'HOURS'], ['GROSS', 'TAX', 'LABOUR', 'CHECK'], ['MARGIN', 'COST', 'FLAG'], ['NET', 'FORECAST']]
  const fx = {GROSS: '=A2*A3', TAX: '=B2*A4', LABOUR: '=A6*38.5', CHECK: '=A3>A5', MARGIN: '=B2-B3', COST: '=B4+B3', FLAG: '=IF(B5,1,0)', NET: '=C2-C3', FORECAST: '=C2*C4'}
  const feeds = [['PRICE', 'GROSS'], ['VOLUME', 'GROSS'], ['GROSS', 'TAX'], ['RATE', 'TAX'], ['HOURS', 'LABOUR'], ['VOLUME', 'CHECK'], ['LIMIT', 'CHECK'], ['GROSS', 'MARGIN'], ['TAX', 'MARGIN'], ['TAX', 'COST'], ['LABOUR', 'COST'], ['CHECK', 'FLAG'], ['MARGIN', 'NET'], ['COST', 'NET'], ['FLAG', 'FORECAST'], ['MARGIN', 'FORECAST']]
  const at = {}, w = 58, h = 23
  cols.forEach((list, c) => list.forEach((name, i) => {
    const x = 14 + c * 90, y = 112 + ((list.length - 1) / 2 - i) * (c ? 42 : 35) - h / 2
    at[name] = {x, y, c}
    C.fill(x, y, x + w, y + h, c ? 1 : 2, 0.16); C.box(x, y, x + w, y + h, {role: c === 3 ? 3 : 0, w: 0.65, a: 0.95}); C.line(x, y + 13, x + w, y + 13, {role: 5, w: 0.3, a: 0.6})
    C.text(name, x + 3, y + 15.6, 4.4, 0, c === 3 ? 3 : 0); C.text(fx[name] || f1(10 + C.rng() * 900), x + w - 3, y + 4, 4.4, 1, c ? 4 : 6)
    C.text('ABCD'[c] + (i + 2), x + w - 2, y + 16, 3.2, 1, 5, 0.7)
  }))
  feeds.forEach(([a, b], i) => {
    const p = at[a], q = at[b], x0 = p.x + (p.c === q.c ? w / 2 : w), y0 = p.y + (p.c === q.c ? 0 : h / 2), x1 = q.x + (p.c === q.c ? w / 2 : 0), y1 = q.y + (p.c === q.c ? h : h / 2)
    const pts = Array.from({length: 17}, (_, k) => { const t = k / 16, s = t * t * (3 - 2 * t); return p.c === q.c ? [x0, y0 + (y1 - y0) * t] : [x0 + (x1 - x0) * t, y0 + (y1 - y0) * s, 9 * Math.sin(t * Math.PI)] })
    C.path(pts, {role: [2, 4, 1][i % 3], w: 0.65, a: 0.9})
    C.dot(x0, y0, 1.6, 6)
    if (p.c === q.c) C.path([[x1 - 2, y1 + 4], [x1, y1], [x1 + 2, y1 + 4]], {role: 6, w: 0.6, a: 0.95}); else C.path([[x1 - 4, y1 + 2], [x1, y1], [x1 - 4, y1 - 2]], {role: 6, w: 0.6, a: 0.95})
  })
}

export const CHARTS = [
  {name: 'columns', build: columns}, {name: 'surface', build: surface}, {name: 'gauges', build: gauges}, {name: 'scatter', build: scatter}, {name: 'towers', build: towers},
  {name: 'pivot', build: pivot}, {name: 'trends', build: trends}, {name: 'precedents', build: precedents}, {name: 'candles', build: candles}, {name: 'bridge', build: bridge},
]

/** {name, lines, quads, texts, order}: every mark has its running number n in [0, order). */
export function buildChart(spec, seed) {
  const C = new Chart(seed)
  spec.build(C)
  return {name: spec.name, lines: C.lines, quads: C.quads, texts: C.texts, order: C.order}
}
