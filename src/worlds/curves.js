// =====================================================================================
//  CURVES — makes baked B-rep polylines smooth again. No imports, so node can test it.
//
//  The baker stores points that lie exactly on each edge. Between two neighbours the curve
//  is rebuilt from the circles through the surrounding points (circular-arc blending): on
//  circles and arcs that is exact, on splines and ellipses it is smooth through every
//  baked point. Subdivision depends on radius, so big rings get many short steps and
//  screw holes only a few.
// =====================================================================================
const MAX_STEP = 0.26        // rad: small circles still get 24 sides
const MIN_STEP = 0.03        // rad: the largest rings stop at about 210 sides
const MAX_SPAN = 2.4         // rad: a wider jump between baked points is not a believable arc

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = a => Math.hypot(a[0], a[1], a[2])
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Circle through three points: {c, r, n} with unit normal n, or null when nearly collinear. */
export function circle3(a, b, c) {
  const u = sub(b, a), v = sub(c, a), n = cross(u, v), n2 = dot(n, n)
  const uu = dot(u, u), vv = dot(v, v)
  if (n2 < 1e-7 * uu * vv || n2 === 0) return null
  const p = cross(n, u), q = cross(v, n), k = 1 / (2 * n2)
  const o = [0, 1, 2].map(i => (vv * p[i] + uu * q[i]) * k)
  const l = Math.sqrt(n2)
  return {c: [a[0] + o[0], a[1] + o[1], a[2] + o[2]], r: len(o), n: [n[0] / l, n[1] / l, n[2] / l]}
}

/** Signed angle from p to q about the circle's normal, in (-π, π]. */
function sweep(k, p, q) {
  const a = sub(p, k.c), b = sub(q, k.c)
  return Math.atan2(dot(cross(a, b), k.n), dot(a, b))
}

/** Point at fraction t of the arc from p, sweeping `ang` about the circle. */
function onArc(k, p, ang, t) {
  const a = sub(p, k.c), b = cross(k.n, a), c = Math.cos(ang * t), s = Math.sin(ang * t)
  return [k.c[0] + a[0] * c + b[0] * s, k.c[1] + a[1] * c + b[1] * s, k.c[2] + a[2] * c + b[2] * s]
}

const stepFor = (r, tol) => Math.max(MIN_STEP, Math.min(MAX_STEP, Math.sqrt(8 * tol / Math.max(1e-9, r))))

/**
 * Smooth a baked curved edge. `tol` is the largest chord error in model units.
 * Baked points are kept, so edges still meet at their shared vertices.
 */
export function smoothEdge(pts, tol) {
  const n = pts.length
  if (n < 3) return pts
  const closed = n > 3 && dist(pts[0], pts[n - 1]) < 1e-3 * dist(pts[0], pts[n >> 1])
  const at = i => (closed ? pts[((i % (n - 1)) + n - 1) % (n - 1)] : pts[i])
  const arc = i => (closed || (i > 0 && i < n - 1) ? circle3(at(i - 1), at(i), at(i + 1)) : null)
  const out = [pts[0]]
  for (let i = 0; i < n - 1; i++) {
    const p = pts[i], q = pts[i + 1]
    const fits = [arc(i), arc(i + 1)].map(k => {
      if (!k) return null
      const ang = sweep(k, p, q)
      return Math.abs(ang) < MAX_SPAN ? {k, ang} : null
    })
    const [A, B] = [fits[0] || fits[1], fits[1] || fits[0]]
    const steps = A ? Math.ceil(Math.max(Math.abs(A.ang) / stepFor(A.k.r, tol), Math.abs(B.ang) / stepFor(B.k.r, tol)) - 0.05) : 1
    for (let s = 1; s < steps; s++) {
      const t = s / steps, a = onArc(A.k, p, A.ang, t), b = A === B ? a : onArc(B.k, p, B.ang, t)
      const w = t * t * (3 - 2 * t)
      out.push([a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w])
    }
    out.push(q)
  }
  return out
}

/**
 * Two-point arcs carry no curvature of their own. Look for a circle of the same part that
 * both ends lie on (or a coaxial copy of it: the other rim of the same cylinder).
 */
export function arcFromCircles(a, b, circles, eps) {
  for (const k of circles) {
    const u = sub(a, k.c), v = sub(b, k.c), h = dot(u, k.n)
    if (Math.abs(dot(v, k.n) - h) > eps) continue
    const c = [k.c[0] + k.n[0] * h, k.c[1] + k.n[1] * h, k.c[2] + k.n[2] * h]
    if (Math.abs(dist(a, c) - k.r) > eps || Math.abs(dist(b, c) - k.r) > eps) continue
    const own = {c, r: k.r, n: k.n}, ang = sweep(own, a, b)
    if (Math.abs(ang) < 1) return {k: own, ang}
  }
  return null
}

export function sampleArc(a, b, {k, ang}, tol) {
  const steps = Math.ceil(Math.abs(ang) / stepFor(k.r, tol) - 0.05), out = [a]
  for (let s = 1; s < steps; s++) out.push(onArc(k, a, ang, s / steps))
  out.push(b)
  return out
}

/** Best circle for an edge the baker marked as circular (roles 1, 3 and 4), or null. */
export function edgeCircle(pts) {
  const n = pts.length
  if (n < 3) return null
  const closed = dist(pts[0], pts[n - 1]) < 1e-3 * dist(pts[0], pts[n >> 1])
  const m = closed ? n - 1 : n
  return closed ? circle3(pts[0], pts[Math.floor(m / 3)], pts[Math.floor(2 * m / 3)]) : circle3(pts[0], pts[n >> 1], pts[n - 1])
}

/** Ramer-Douglas-Peucker: the fewest points that stay within tol of the polyline. */
export function simplify(pts, tol) {
  const n = pts.length
  if (n < 3) return pts
  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1
  const stack = [[0, n - 1]]
  while (stack.length) {
    const [i0, i1] = stack.pop(), a = pts[i0], d = sub(pts[i1], a), dd = dot(d, d)
    let best = tol, bi = -1
    for (let i = i0 + 1; i < i1; i++) {
      const e = sub(pts[i], a), t = dd > 0 ? Math.max(0, Math.min(1, dot(e, d) / dd)) : 0
      const h = Math.hypot(e[0] - d[0] * t, e[1] - d[1] * t, e[2] - d[2] * t)
      if (h > best) { best = h; bi = i }
    }
    if (bi > 0) { keep[bi] = 1; stack.push([i0, bi], [bi, i1]) }
  }
  return pts.filter((_, i) => keep[i])
}

/**
 * Smooth every edge of one part: edges = [{role, pts}], role 0 is a straight line and
 * 1, 3, 4 are true circles or arcs. Returns new edges in the same order.
 */
export function smoothPart(edges, tol, eps) {
  const circles = []
  for (const e of edges) {
    if (e.role !== 1 && e.role !== 3 && e.role !== 4) continue
    const k = edgeCircle(e.pts)
    if (k && !circles.some(o => Math.abs(o.r - k.r) < eps && dist(o.c, k.c) < eps)) circles.push(k)
  }
  return edges.map(e => {
    if (e.role === 0) return e
    if (e.pts.length > 2) return {...e, pts: smoothEdge(e.pts, tol)}
    if (e.role === 2) return e
    const hit = arcFromCircles(e.pts[0], e.pts[1], circles, eps)
    return hit ? {...e, pts: sampleArc(e.pts[0], e.pts[1], hit, tol)} : e
  })
}

/** Distance along each chain of joined segments (10 floats each): [start, end] per segment. */
export function chainPaths(f) {
  const n = (f.length / 10) | 0, out = new Float32Array(n * 2), E = 1e-5
  for (let i = 0, end = 0; i < n; i++) {
    const k = i * 10
    const joined = i && Math.abs(f[k] - f[k - 7]) < E && Math.abs(f[k + 1] - f[k - 6]) < E && Math.abs(f[k + 2] - f[k - 5]) < E
    const from = joined ? end : 0
    end = from + Math.hypot(f[k + 3] - f[k], f[k + 4] - f[k + 1], f[k + 5] - f[k + 2])
    out[i * 2] = from; out[i * 2 + 1] = end
  }
  return out
}
