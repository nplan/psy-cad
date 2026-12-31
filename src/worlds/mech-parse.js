// =====================================================================================
//  MECH PARSE — turns a baked mechanical edge file into draw-ready, LOD-ordered lines.
//  Pure maths (it imports only curves.js and mech-explode.js), so node can test it against public/data/*.bin.
//
//  Formats (inside the PSYZ container, already inflated):
//    MCH3  legacy segment soup: 'MCH3' u32 n, 6f bounds, n × (6×u16 xyz0 xyz1, u8 role)
//          No part ids, no edge order. Parts and continuous edges are rebuilt here
//          from the shared quantized endpoints.
//    MCH4  tools/bake-mech.py v4: 'MCH4' u32 n, u32 nParts, u32 flags, 6f bounds,
//          nParts × (3×u16 centroid, u16 assembly node + 1, 0 = none), n × (6×u16, u8 role,
//          u8 flags [bit0 = first segment of a topological edge], u16 part).
//          Segments arrive already sorted by whole-edge importance.
//          Optional, after the segments: 'ASM1' u32 n, n × u16 parent node (65535 = top), the
//          STEP assembly tree. Files without it work the same, with every part on its own.
//
//  Output: whole edges (polylines) sorted so any prefix is a clean LOD — the
//  silhouette first, then structure, then a capped share of small hole circles.
//  Each segment carries its part's slide (mech-explode.js) and a per-part seed, so
//  glints and the explode move whole parts instead of scattered single edges.
//
//  MCH4 curves are smoothed on load (curves.js), then packed twice with the same edge order:
//  `near` with fine steps, and `far` with only the points a distant module can show.
// =====================================================================================
import {drain} from '../steps.js'
import {smoothPart, simplify} from './curves.js'
import {planExplode} from './mech-explode.js'

// Chord error in model units (the 356 mm fuselage is 2.15 units, so 0.001 is 0.17 mm).
const TOL_NEAR = 0.0003
const TOL_FAR = 0.0014
const TOL_MATCH = 0.0004          // how closely an arc's ends must sit on a known circle

// Edge roles written by the baker: 0 line, 1 large circle, 2 spline/other curve,
// 3 small circle (holes, screw heads; radius < 3.2 mm), 4 medium circle.
const ROLE_WEIGHT = [1.0, 1.1, 0.9, 0.3, 0.75]
const ROLE_W = [0.0024, 0.0028, 0.0022, 0.0030, 0.0030]
// Phase D: brighter so both assemblies read clearly from the first frame.
const ROLE_A = [0.58, 0.55, 0.60, 0.64, 0.62]
const SMALL_CIRCLE_SHARE = 0.12   // at most this share of the budget goes to role-3 edges
const MIN_CHAIN_LEN = 0.004       // world units; shorter edges are invisible at flight distance
// A rebuilt "part" (connected wireframe) larger than this share of all segments is
// usually several parts fused by coincident mate edges. It is split into spatial
// blocks so the explode still has pieces to move.
const FUSED_PART_SHARE = 0.18
const FUSED_BLOCK = 0.42          // world units per block when splitting a fused part
const SMALL_PART_SEGS = 40        // MCH3 fragments below this are grouped spatially…
const PSEUDO_BLOCK = 0.24         // …into blocks of this size (world units)

const hashU32 = x => {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
const partSeed = id => (hashU32(id + 0x9e37) % 10007) / 10007
const smooth01 = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function readHeader(buffer) {
  const u8 = new Uint8Array(buffer)
  const tag = String.fromCharCode(u8[0], u8[1], u8[2], u8[3])
  if (tag !== 'MCH3' && tag !== 'MCH4') throw new Error('Not a mechanical edge file: ' + tag)
  return tag
}

/** Decode either format into flat arrays. */
function decode(buffer) {
  const tag = readHeader(buffer)
  const dv = new DataView(buffer)
  const u8 = new Uint8Array(buffer)
  const n = dv.getUint32(4, true)
  let o, nParts = 0, partCentroidQ = null, partNode = null, tree = null, boundsOff
  if (tag === 'MCH3') { boundsOff = 8; o = 32 } else { nParts = dv.getUint32(8, true); boundsOff = 16; o = 40 }
  const bounds = []
  for (let i = 0; i < 6; i++) bounds.push(dv.getFloat32(boundsOff + i * 4, true))
  if (tag === 'MCH4') {
    partCentroidQ = new Uint16Array(nParts * 3)
    partNode = new Int32Array(nParts)
    for (let p = 0; p < nParts; p++) {
      partCentroidQ[p * 3] = dv.getUint16(o, true)
      partCentroidQ[p * 3 + 1] = dv.getUint16(o + 2, true)
      partCentroidQ[p * 3 + 2] = dv.getUint16(o + 4, true)
      partNode[p] = dv.getUint16(o + 6, true) - 1
      o += 8
    }
  }
  const q = new Uint16Array(n * 6)
  const role = new Uint8Array(n)
  const part = tag === 'MCH4' ? new Int32Array(n) : null
  const chainStart = tag === 'MCH4' ? new Uint8Array(n) : null
  const rec = tag === 'MCH3' ? 13 : 16
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 6; k++) q[i * 6 + k] = dv.getUint16(o + k * 2, true)
    role[i] = u8[o + 12] & 7
    if (tag === 'MCH4') {
      chainStart[i] = u8[o + 13] & 1
      part[i] = dv.getUint16(o + 14, true)
    }
    o += rec
  }
  if (tag === 'MCH4' && o + 8 <= u8.length && String.fromCharCode(...u8.subarray(o, o + 4)) === 'ASM1') {
    const count = dv.getUint32(o + 4, true)
    if (o + 8 + count * 2 <= u8.length) {
      const parent = Int32Array.from({length: count}, (_, i) => { const v = dv.getUint16(o + 8 + i * 2, true); return v < count ? v : -1 })
      tree = {of: partNode.map(v => (v < count ? v : -1)), parent}
    }
  }
  return {tag, n, bounds, q, role, part, chainStart, nParts, partCentroidQ, tree}
}

/** Union-find with path halving. */
function makeUF(n) {
  const p = new Int32Array(n)
  for (let i = 0; i < n; i++) p[i] = i
  const find = x => { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x] } return x }
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) p[a] = b }
  return {find, union}
}

/**
 * Rebuild continuous edges (chains) and parts from a segment soup by welding
 * identical quantized endpoints. Chains run through degree-2 vertices only, so
 * each one is a topological edge (or a run of tangent edges) drawn unbroken.
 */
// Weld tolerances in quantization steps (1/65535 of the bounding box). The MCH3 bake
// dropped sub-0.22 mm tessellation steps and deduped mate edges, so a solid's edges
// often miss each other by a hair. CHAIN welds those hairline gaps so edges run on;
// PART welds a little wider (two offset grids) so a solid's wireframe reconnects.
const WELD_CHAIN = 24
const WELD_PART = 160

function rebuildTopology(d) {
  const {n, q} = d
  const vid = new Map()
  const segA = new Int32Array(n), segB = new Int32Array(n)
  let nv = 0
  const key = (x, y, z) => (x * 65536 + y) * 65536 + z
  const cell = (v, w, off) => Math.floor((v + off) / w)
  const ckey = (i, o, w, off) => key(cell(q[i * 6 + o], w, off), cell(q[i * 6 + o + 1], w, off), cell(q[i * 6 + o + 2], w, off))
  for (let i = 0; i < n; i++) {
    const k0 = ckey(i, 0, WELD_CHAIN, 0)
    const k1 = ckey(i, 3, WELD_CHAIN, 0)
    let a = vid.get(k0); if (a === undefined) { a = nv++; vid.set(k0, a) }
    let b = vid.get(k1); if (b === undefined) { b = nv++; vid.set(k1, b) }
    segA[i] = a; segB[i] = b
  }
  // CSR adjacency vertex -> incident segments
  const deg = new Int32Array(nv)
  for (let i = 0; i < n; i++) { if (segA[i] === segB[i]) continue; deg[segA[i]]++; deg[segB[i]]++ }
  const start = new Int32Array(nv + 1)
  for (let v = 0; v < nv; v++) start[v + 1] = start[v] + deg[v]
  const fill = start.slice(0, nv)
  const adj = new Int32Array(start[nv])
  for (let i = 0; i < n; i++) {
    if (segA[i] === segB[i]) continue
    adj[fill[segA[i]]++] = i
    adj[fill[segB[i]]++] = i
  }
  const uf = makeUF(nv)
  for (let i = 0; i < n; i++) if (segA[i] !== segB[i]) uf.union(segA[i], segB[i])
  // Wider part weld: endpoints sharing a coarse cell (in either of two half-offset
  // grids, so cell borders do not split a joint) belong to the same part.
  for (const off of [0, WELD_PART / 2]) {
    const rep = new Map()
    for (let i = 0; i < n; i++) {
      for (const [o, v] of [[0, segA[i]], [3, segB[i]]]) {
        const k = ckey(i, o, WELD_PART, off)
        const r = rep.get(k)
        if (r === undefined) rep.set(k, v)
        else uf.union(r, v)
      }
    }
  }

  const visited = new Uint8Array(n)
  const chains = []
  const other = (s, v) => (segA[s] === v ? segB[s] : segA[s])
  const nextVia = (v, from) => {
    if (deg[v] !== 2) return -1
    const s0 = adj[start[v]], s1 = adj[start[v] + 1]
    const s = s0 === from ? s1 : s0
    return visited[s] ? -1 : s
  }
  for (let i = 0; i < n; i++) {
    if (visited[i] || segA[i] === segB[i]) continue
    visited[i] = 1
    const fwd = [i]
    let v = segB[i], s = i
    for (;;) { const t = nextVia(v, s); if (t < 0) break; visited[t] = 1; fwd.push(t); v = other(t, v); s = t }
    const back = []
    v = segA[i]; s = i
    for (;;) { const t = nextVia(v, s); if (t < 0) break; visited[t] = 1; back.push(t); v = other(t, v); s = t }
    back.reverse()
    chains.push(back.concat(fwd))
  }
  const comp = new Int32Array(n)
  for (let i = 0; i < n; i++) comp[i] = uf.find(segA[i])
  return {chains, comp}
}

/**
 * Whole parts for the Drawing world: every baked part instance with its ordered edge
 * polylines, centred like parseMech(). MCH4 only (it carries real part ids and edge starts).
 * Returns {parts: Map(id -> {id, edges: [{role, pts: [[x, y, z], ...]}]}), span: [x, y, z]}.
 */
export const extractParts = (buffer, opts) => drain(extractPartsSteps(buffer, opts))
/** The same in small steps, for paced() in src/steps.js. */
export function* extractPartsSteps(buffer, {smooth = true} = {}) {
  const d = decode(buffer)
  if (d.tag !== 'MCH4') throw new Error('Part extraction needs an MCH4 file')
  const {n, bounds, q, role, part, chainStart} = d
  const span = [0, 1, 2].map(a => Math.max(1e-6, bounds[a + 3] - bounds[a]))
  const at = (i, o) => [0, 1, 2].map(a => (q[i * 6 + o + a] / 65535 - 0.5) * span[a])
  const parts = new Map()
  let edge = null
  yield
  for (let i = 0; i < n; i++) {
    if (i % 4096 === 0) yield
    if (chainStart[i] || !edge) {
      let p = parts.get(part[i])
      if (!p) { p = {id: part[i], edges: []}; parts.set(part[i], p) }
      edge = {role: role[i], pts: [at(i, 0)]}
      p.edges.push(edge)
    }
    edge.pts.push(at(i, 3))
  }
  if (smooth) for (const p of parts.values()) { p.edges = smoothPart(p.edges, TOL_NEAR, TOL_MATCH); yield }
  return {parts, span}
}

/** Chains from MCH4 flags (segments of one edge are consecutive). */
function chainsFromFlags(d) {
  const chains = []
  let cur = null
  for (let i = 0; i < d.n; i++) {
    if (d.chainStart[i] || !cur) { cur = []; chains.push(cur) }
    cur.push(i)
  }
  return chains
}

/** Smooth the curves of decoded MCH4 data: same edges in the same order, finer segments. */
function* refine(d, P) {
  const edges = [], byPart = new Map()
  let k = 0
  for (const ch of chainsFromFlags(d)) {
    if (k++ % 1024 === 0) yield
    const e = {role: d.role[ch[0]], part: d.part[ch[0]], pts: [[P[ch[0] * 6], P[ch[0] * 6 + 1], P[ch[0] * 6 + 2]]]}
    for (const s of ch) e.pts.push([P[s * 6 + 3], P[s * 6 + 4], P[s * 6 + 5]])
    if (!byPart.has(e.part)) byPart.set(e.part, [])
    byPart.get(e.part).push(edges.length)
    edges.push(e)
  }
  for (const ids of byPart.values()) { smoothPart(ids.map(i => edges[i]), TOL_NEAR, TOL_MATCH).forEach((e, j) => { edges[ids[j]] = e }); yield }
  const n = edges.reduce((a, e) => a + e.pts.length - 1, 0)
  const out = {n, P: new Float32Array(n * 6), role: new Uint8Array(n), part: new Int32Array(n), chainStart: new Uint8Array(n)}
  let w = 0
  for (const e of edges) for (let i = 1; i < e.pts.length; i++, w++) {
    if (w % 8192 === 0) yield
    out.P.set(e.pts[i - 1], w * 6)
    out.P.set(e.pts[i], w * 6 + 3)
    out.role[w] = e.role; out.part[w] = e.part; out.chainStart[w] = i === 1 ? 1 : 0
  }
  return out
}

/**
 * @param {ArrayBuffer} buffer inflated MCH3/MCH4 payload
 * @param {{budget?: number}} opts
 */
export const parseMech = (buffer, opts) => drain(parseMechSteps(buffer, opts))
/** The same in small steps, for paced() in src/steps.js: loading must not stop the flight. */
export function* parseMechSteps(buffer, {budget = 250000} = {}) {
  const d = decode(buffer)
  yield
  const {bounds, q} = d, sourceSegs = d.n
  let {n, role} = d
  const span = [Math.max(1e-6, bounds[3] - bounds[0]), Math.max(1e-6, bounds[4] - bounds[1]), Math.max(1e-6, bounds[5] - bounds[2])]
  const center = [(bounds[0] + bounds[3]) * 0.5, (bounds[1] + bounds[4]) * 0.5, (bounds[2] + bounds[5]) * 0.5]
  // Decoded, centred world positions
  let P = new Float32Array(n * 6)
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 6; k++) {
      const ax = k % 3
      P[i * 6 + k] = bounds[ax] + (q[i * 6 + k] / 65535) * span[ax] - center[ax]
    }
  }
  if (d.tag === 'MCH4') {
    const r = yield* refine(d, P)
    n = d.n = r.n; P = r.P; role = d.role = r.role; d.part = r.part; d.chainStart = r.chainStart
  }
  yield
  const segLen = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const dx = P[i * 6 + 3] - P[i * 6], dy = P[i * 6 + 4] - P[i * 6 + 1], dz = P[i * 6 + 5] - P[i * 6 + 2]
    segLen[i] = Math.hypot(dx, dy, dz)
  }

  // ---- Topology: chains (continuous edges) + parts ----
  let chains, partOf
  if (d.tag === 'MCH4') {
    chains = chainsFromFlags(d)
    partOf = d.part
  } else {
    const t = rebuildTopology(d)
    chains = t.chains
    partOf = t.comp
  }

  // Compact part ids, then split fused giants into spatial blocks.
  const remap = new Map()
  const pid = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    let id = remap.get(partOf[i])
    if (id === undefined) { id = remap.size; remap.set(partOf[i], id) }
    pid[i] = id
  }
  let nParts = remap.size
  const partCount = new Int32Array(nParts)
  for (let i = 0; i < n; i++) partCount[pid[i]]++
  let fusedSplit = 0
  if (d.tag === 'MCH3') {
    const blockIds = new Map()
    for (let i = 0; i < n; i++) {
      if (partCount[pid[i]] <= n * FUSED_PART_SHARE) continue
      // Assign by chain midpoint so an edge never straddles two blocks
      const mx = (P[i * 6] + P[i * 6 + 3]) * 0.5, my = (P[i * 6 + 1] + P[i * 6 + 4]) * 0.5, mz = (P[i * 6 + 2] + P[i * 6 + 5]) * 0.5
      const bk = `${pid[i]}:${Math.floor(mx / FUSED_BLOCK)}:${Math.floor(my / FUSED_BLOCK)}:${Math.floor(mz / FUSED_BLOCK)}`
      let id = blockIds.get(bk)
      if (id === undefined) { id = nParts++; blockIds.set(bk, id); fusedSplit++ }
      pid[i] = id
    }
    // Keep each chain in one part (the part of its first segment)
    for (const ch of chains) { const p0 = pid[ch[0]]; for (const s of ch) pid[s] = p0 }
  }

  // Part centroids (length-weighted midpoints), for the MCH3 grouping below
  const centroids = count => {
    const c = new Float64Array(count * 4)
    for (let i = 0; i < n; i++) {
      const w = segLen[i] + 1e-6, p = pid[i] * 4
      c[p] += (P[i * 6] + P[i * 6 + 3]) * 0.5 * w
      c[p + 1] += (P[i * 6 + 1] + P[i * 6 + 4]) * 0.5 * w
      c[p + 2] += (P[i * 6 + 2] + P[i * 6 + 5]) * 0.5 * w
      c[p + 3] += w
    }
    for (let p = 0; p < count; p++) {
      const w = c[p * 4 + 3] || 1
      c[p * 4] /= w; c[p * 4 + 1] /= w; c[p * 4 + 2] /= w
    }
    return c
  }
  let pseudoParts = 0
  if (d.tag === 'MCH3') {
    const pc = centroids(nParts)
    // Fold tiny fragments (bits of parts the legacy cap disconnected) into spatial
    // pseudo-parts keyed by their centroid, so the explode moves readable chunks
    // and glints light coherent areas. Real, well-connected parts stay whole.
    const cnt = new Int32Array(nParts)
    for (let i = 0; i < n; i++) cnt[pid[i]]++
    const blockOf = new Int32Array(nParts).fill(-1)
    const blocks = new Map()
    for (let p = 0; p < nParts; p++) {
      if (cnt[p] === 0 || cnt[p] >= SMALL_PART_SEGS) continue
      const bk = `${Math.floor(pc[p * 4] / PSEUDO_BLOCK)}:${Math.floor(pc[p * 4 + 1] / PSEUDO_BLOCK)}:${Math.floor(pc[p * 4 + 2] / PSEUDO_BLOCK)}`
      let id = blocks.get(bk)
      if (id === undefined) { id = nParts + blocks.size; blocks.set(bk, id) }
      blockOf[p] = id
    }
    pseudoParts = blocks.size
    if (pseudoParts) {
      for (let i = 0; i < n; i++) { const b = blockOf[pid[i]]; if (b >= 0) pid[i] = b }
      nParts += pseudoParts
    }
  }

  yield
  // ---- Whole-edge selection under the budget ----
  const items = []
  for (const ch of chains) {
    let L = 0
    for (const s of ch) L += segLen[s]
    if (L < MIN_CHAIN_LEN) continue
    const r = role[ch[0]]
    items.push({ch, L, r, score: d.tag === 'MCH4' ? -items.length : L * (ROLE_WEIGHT[r] ?? 0.8)})
  }
  // MCH4 is pre-sorted by the baker; MCH3 is sorted here by importance.
  items.sort((a, b) => b.score - a.score)
  const smallCap = Math.floor(budget * SMALL_CIRCLE_SHARE)
  let used = 0, smallUsed = 0
  const kept = []
  for (const it of items) {
    if (used + it.ch.length > budget) continue
    if (it.r === 3) { if (smallUsed + it.ch.length > smallCap) continue; smallUsed += it.ch.length }
    kept.push(it)
    used += it.ch.length
    if (used >= budget) break
  }

  yield
  // ---- Radial extent of every part about the model z axis (all source segments) ----
  // The minimum radius sets the brightness by depth.
  const axisDist = s => {
    const ax = P[s * 6], ay = P[s * 6 + 1], dx = P[s * 6 + 3] - ax, dy = P[s * 6 + 4] - ay
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / Math.max(1e-12, dx * dx + dy * dy)))
    return Math.hypot(ax + dx * t, ay + dy * t)
  }
  const rMinPart = new Float32Array(nParts).fill(Infinity)
  let radiusXY = 0
  for (let i = 0; i < n; i++) {
    const p = pid[i]
    const r0 = Math.hypot(P[i * 6], P[i * 6 + 1]), r1 = Math.hypot(P[i * 6 + 3], P[i * 6 + 4])
    rMinPart[p] = Math.min(rMinPart[p], axisDist(i))
    radiusXY = Math.max(radiusXY, r0, r1)
  }

  // The tree knows the file's part ids; here they are renumbered in order of appearance.
  let tree = null
  if (d.tree) {
    const of = new Int32Array(nParts).fill(-1)
    for (const [file, id] of remap) of[id] = d.tree.of[file] ?? -1
    tree = {of, parent: d.tree.parent}
  }
  yield
  const plan = planExplode({n, P, pid, nParts, radius: radiusXY, tree})

  // ---- Pack: 10 floats per segment for the line VAO, 3 floats slide (direction x, y,
  //      extra travel), and the part id of each segment ----
  const hero = used * 0.2
  const point = (s, o) => [P[s * 6 + o], P[s * 6 + o + 1], P[s * 6 + o + 2]]
  const pack = function* (polys) {
    const count = polys.reduce((a, p) => a + p.pts.length - 1, 0)
    const lines = new Float32Array(count * 10), slide = new Float32Array(count * 3), part = new Uint16Array(count)
    const ends = new Uint32Array(polys.length)   // segments used up to and including each edge
    let w = 0
    for (let j = 0; j < polys.length; j++) {
      if (j % 512 === 0) yield
      const {r, id, boost, pts} = polys[j]
      const {dir, extra} = plan[id], seed = partSeed(id)
      // Depth cue by radius: the shell and rings that frame the tunnel read strongest,
      // interior parts a little softer so the view stays crisp.
      const shell = smooth01(0.55 * radiusXY, 0.9 * radiusXY, rMinPart[id])
      const alpha = (ROLE_A[r] ?? 0.4) * boost * (0.72 + 0.5 * shell + (r === 1 ? 0.12 : 0))
      for (let i = 1; i < pts.length; i++, w++) {
        const k = w * 10
        lines.set(pts[i - 1], k)
        lines.set(pts[i], k + 3)
        lines[k + 6] = (ROLE_W[r] ?? 0.0024) * boost
        lines[k + 7] = alpha
        lines[k + 8] = r
        lines[k + 9] = seed
        slide[w * 3] = dir[0]; slide[w * 3 + 1] = dir[1]; slide[w * 3 + 2] = extra
        part[w] = id
      }
      ends[j] = w
    }
    return {lines, slide, part, n: count, ends}
  }
  const polys = []
  let w = 0
  for (const it of kept) {
    const boost = w < hero ? 1.25 : 1.0   // the silhouette prefix reads a touch stronger
    // Rebuilt MCH3 chains can run either way, so their segments stay separate.
    if (d.tag === 'MCH4') polys.push({r: it.r, id: pid[it.ch[0]], boost, pts: [point(it.ch[0], 0), ...it.ch.map(s => point(s, 3))]})
    else for (const s of it.ch) polys.push({r: role[s], id: pid[s], boost, pts: [point(s, 0), point(s, 3)]})
    w += it.ch.length
  }
  const near = yield* pack(polys)
  const coarse = []
  if (d.tag === 'MCH4') for (const p of polys) {
    coarse.push(p.r === 0 ? p : {...p, pts: simplify(p.pts, TOL_FAR)})
    if (coarse.length % 512 === 0) yield
  }
  const far = d.tag === 'MCH4' ? yield* pack(coarse) : near
  const keptParts = new Set()
  for (const it of kept) keptParts.add(pid[it.ch[0]])
  return {
    near, far, n: near.n,
    bounds, length: Math.max(0.8, span[2]), height: span[1], radiusXY,
    stats: {
      format: d.tag, sourceSegs, chains: chains.length, keptChains: kept.length,
      parts: keptParts.size, fusedBlocks: fusedSplit, pseudoParts, smallCircleSegs: smallUsed,
      // Units move as one piece. Frame units wrap around the axis and stay where they are.
      units: new Set(plan.filter(Boolean).map(p => p.unit)).size,
      frameUnits: new Set(plan.filter(p => p && p.fixed).map(p => p.unit)).size,
      assemblies: d.tree ? d.tree.parent.length : 0,
    },
  }
}
