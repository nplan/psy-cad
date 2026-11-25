// Small geometry helpers shared by the CAD loaders. No dependencies.

export const ID = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}

export function f32(pts) {
  return pts instanceof Float32Array ? pts : Float32Array.from(pts)
}

export function apply(m, x, y) {
  return [m.a * x + m.b * y + m.e, m.c * x + m.d * y + m.f]
}

export function mul(p, q) {
  return {
    a: p.a * q.a + p.b * q.c, b: p.a * q.b + p.b * q.d,
    c: p.c * q.a + p.d * q.c, d: p.c * q.b + p.d * q.d,
    e: p.a * q.e + p.b * q.f + p.e, f: p.c * q.e + p.d * q.f + p.f,
  }
}

/** Arc from a0 to a1 (radians). a1 may be a0 + signed sweep. Includes both ends. */
export function arcPoints(cx, cy, r, a0, a1, step = Math.PI / 18) {
  const sweep = a1 - a0
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step))
  const out = new Array((n + 1) * 2)
  for (let i = 0; i <= n; i++) {
    const a = a0 + sweep * (i / n)
    out[i * 2] = cx + r * Math.cos(a)
    out[i * 2 + 1] = cy + r * Math.sin(a)
  }
  return out
}

export function circle(cx, cy, r, n = 48) {
  const step = Math.PI * 2 / Math.max(12, n)
  return arcPoints(cx, cy, Math.abs(r), 0, Math.PI * 2, step)
}

/**
 * DXF bulge arc. Positive bulge is counterclockwise from (x1,y1) to (x2,y2)
 * (Y up): a semicircle with bulge +1 from (0,0) to (2,0) passes through (1,-1).
 */
export function bulgeArc(x1, y1, x2, y2, bulge) {
  if (!bulge || Math.abs(bulge) < 1e-8) return [x1, y1, x2, y2]
  const theta = 4 * Math.atan(bulge)
  const dx = x2 - x1, dy = y2 - y1
  const chord = Math.hypot(dx, dy)
  if (chord < 1e-12) return [x1, y1]
  const factor = (1 / bulge - bulge) / 4
  const cx = (x1 + x2) / 2 - dy * factor
  const cy = (y1 + y2) / 2 + dx * factor
  const r = Math.abs(chord / (2 * Math.sin(theta / 2)))
  const a0 = Math.atan2(y1 - cy, x1 - cx)
  return arcPoints(cx, cy, r, a0, a0 + theta)
}

/** KiCad / DXF three-point arc, tessellated through the midpoint. */
export function arc3(sx, sy, mx, my, ex, ey) {
  const d = 2 * (sx * (my - ey) + mx * (ey - sy) + ex * (sy - my))
  if (Math.abs(d) < 1e-9) return [sx, sy, mx, my, ex, ey]
  const s2 = sx * sx + sy * sy, m2 = mx * mx + my * my, e2 = ex * ex + ey * ey
  const cx = (s2 * (my - ey) + m2 * (ey - sy) + e2 * (sy - my)) / d
  const cy = (s2 * (ex - mx) + m2 * (sx - ex) + e2 * (mx - sx)) / d
  const r = Math.hypot(sx - cx, sy - cy)
  const a0 = Math.atan2(sy - cy, sx - cx)
  const am = Math.atan2(my - cy, mx - cx)
  const a1 = Math.atan2(ey - cy, ex - cx)
  const ccw = (a, b) => {
    let x = b - a
    while (x < 0) x += Math.PI * 2
    while (x >= Math.PI * 2) x -= Math.PI * 2
    return x
  }
  const s1 = ccw(a0, a1), sm = ccw(a0, am)
  const sweep = sm <= s1 + 1e-4 ? s1 : s1 - Math.PI * 2
  return arcPoints(cx, cy, r, a0, a0 + sweep)
}

/** Ellipse. (mx,my) is the major-axis endpoint relative to the center. ratio = minor/major. */
export function ellipse(cx, cy, mx, my, ratio, t0, t1) {
  const nx = -my * ratio, ny = mx * ratio
  let sweep = t1 - t0
  if (sweep < -1e-6) sweep += Math.PI * 2
  if (Math.abs(sweep) < 1e-6) sweep = Math.PI * 2
  const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 24)))
  const out = new Array((n + 1) * 2)
  for (let i = 0; i <= n; i++) {
    const t = t0 + sweep * (i / n), c = Math.cos(t), s = Math.sin(t)
    out[i * 2] = cx + mx * c + nx * s
    out[i * 2 + 1] = cy + my * c + ny * s
  }
  return out
}

export function cubic(p, n = 16) {
  const out = []
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t
    out.push(
      u * u * u * p[0] + 3 * u * u * t * p[2] + 3 * u * t * t * p[4] + t * t * t * p[6],
      u * u * u * p[1] + 3 * u * u * t * p[3] + 3 * u * t * t * p[5] + t * t * t * p[7],
    )
  }
  return out
}

function spanIndex(t, degree, knots, nCtrl) {
  const n = nCtrl - 1
  if (t >= knots[n + 1]) return n
  if (t <= knots[degree]) return degree
  let lo = degree, hi = n + 1, mid = (lo + hi) >> 1
  while (t < knots[mid] || t >= knots[mid + 1]) {
    if (t < knots[mid]) hi = mid
    else lo = mid
    mid = (lo + hi) >> 1
    if (hi - lo <= 1) return Math.min(n, lo)
  }
  return mid
}

/** Clamped B-spline. ctrl is [[x,y],...], knots length = ctrl + degree + 1. */
export function bspline(ctrl, degree, knots) {
  if (ctrl.length < 2) return ctrl.flat()
  if (degree < 1 || !knots || knots.length < ctrl.length + degree + 1) {
    const o = []
    for (const p of ctrl) o.push(p[0], p[1])
    return o
  }
  const n = ctrl.length
  const t0 = knots[degree]
  const t1 = knots[n]
  const N = Math.min(480, Math.max(12, n * 8))
  const out = []
  for (let i = 0; i <= N; i++) {
    const t = i === N ? t1 : t0 + (t1 - t0) * (i / N)
    const k = spanIndex(Math.min(t, t1), degree, knots, n)
    const d = []
    for (let j = 0; j <= degree; j++) {
      const p = ctrl[Math.max(0, Math.min(n - 1, k - degree + j))]
      d.push([p[0], p[1]])
    }
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const left = knots[j + k - degree]
        const right = knots[j + 1 + k - r]
        const den = right - left
        const alpha = den === 0 ? 0 : (Math.min(t, t1) - left) / den
        d[j] = [(1 - alpha) * d[j - 1][0] + alpha * d[j][0], (1 - alpha) * d[j - 1][1] + alpha * d[j][1]]
      }
    }
    out.push(d[degree][0], d[degree][1])
  }
  return out
}

export function boundsOf(layers) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, n = 0
  for (const l of layers) for (const p of l.polylines || []) {
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1]
      if (x !== x || y !== y) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      n++
    }
  }
  if (!n) return {minX: 0, minY: 0, maxX: 1, maxY: 1}
  if (maxX - minX < 1e-9) { minX -= 1; maxX += 1 }
  if (maxY - minY < 1e-9) { minY -= 1; maxY += 1 }
  return {minX, minY, maxX, maxY}
}

export function finishDrawing(name, units, buckets) {
  const layers = []
  for (const b of buckets.values()) {
    if (!b.polylines.length) continue
    const layer = {name: b.name, kind: b.kind, polylines: b.polylines}
    if (b.closed.some(v => v)) layer.closed = Uint8Array.from(b.closed)
    if (b.fills.some(v => v)) layer.fills = Uint8Array.from(b.fills)
    if (b.widths.some(v => v)) layer.widths = b.widths.slice()
    layers.push(layer)
  }
  if (!layers.length) throw new Error('No drawable geometry in ' + (name || 'drawing'))
  return {name: name || layers[0].name, units: units || '', layers, bounds: boundsOf(layers)}
}

export function bucketAdd(buckets, kind, name, pts, opt = {}) {
  if (!pts || pts.length < 4) return
  const key = kind + '\0' + name
  let b = buckets.get(key)
  if (!b) {
    b = {name, kind, polylines: [], closed: [], fills: [], widths: []}
    buckets.set(key, b)
  }
  b.polylines.push(pts instanceof Float32Array ? pts : Float32Array.from(pts))
  b.closed.push(opt.closed ? 1 : 0)
  b.fills.push(opt.fill ? 1 : 0)
  b.widths.push(opt.width || 0)
}

export function mergeDrawings(drawings, name) {
  const buckets = new Map()
  for (const d of drawings) {
    for (const l of d.layers) {
      l.polylines.forEach((p, i) => bucketAdd(buckets, l.kind || 'drawing', l.name, p, {
        closed: l.closed ? l.closed[i] : 0,
        fill: l.fills ? l.fills[i] : 0,
        width: l.widths ? l.widths[i] : 0,
      }))
    }
  }
  const drawing = finishDrawing(name, drawings[0] && drawings[0].units, buckets)
  return drawing
}
