#!/usr/bin/env node
// Offline pre-baker for CERN WREN-V (KiCad 9 demo vme-wren.kicad_pcb, ~70 MB)
// -> compact per-layer binary format (data/wren-v.bin, ~400-700 KB deflated).
//
// Usage:
//   node tools/bake-wren.mjs [/path/to/vme-wren.kicad_pcb] [data/wren-v.bin]
//
// Separates per layer:
//   - tracks (segments + tessellated arcs) with width & netId
//   - pours/planes (RDP-decimated filled_polygon edges) with netId
//   - pads (transformed footprint pads) with size, angle, shape, THT/SMD, netId
//   - vias (3D column spans layerStart..layerEnd) with size, drill, netId
//   - silk & Edge.Cuts outline

import fs from 'fs'
import path from 'path'
import zlib from 'zlib'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const INPUT = process.argv[2] || '/tmp/psycad-raw/vme-wren.kicad_pcb'
const OUTPUT = process.argv[3] || path.join(ROOT, 'public', 'data', 'wren-v.bin')

// Physical 12-layer copper stackup order + silk/outline
const COPPER_LAYERS = [
  'F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'In5.Cu',
  'In6.Cu', 'In7.Cu', 'In8.Cu', 'In9.Cu', 'In10.Cu', 'B.Cu',
]
const LAYER_IDX = Object.fromEntries(COPPER_LAYERS.map((n, i) => [n, i]))
// Extra layer indices: 12 = F.SilkS, 13 = B.SilkS, 14 = Edge.Cuts
LAYER_IDX['F.SilkS'] = 12
LAYER_IDX['B.SilkS'] = 13
LAYER_IDX['Edge.Cuts'] = 14

// Fast streaming S-expression tokenizer over the 70 MB string (avoids building a 70M-node JS AST!)
function parseSexpBlock(src, startIdx) {
  let i = startIdx
  const n = src.length
  function skipWs() {
    while (i < n && src.charCodeAt(i) <= 32) i++
  }
  function readAtom() {
    skipWs()
    if (i >= n) return null
    const c = src.charCodeAt(i)
    if (c === 34) { // '"'
      i++
      let s = ''
      while (i < n) {
        const ch = src.charCodeAt(i++)
        if (ch === 92 && i < n) { s += src[i++]; continue }
        if (ch === 34) break
        s += String.fromCharCode(ch)
      }
      return s
    }
    const start = i
    while (i < n) {
      const ch = src.charCodeAt(i)
      if (ch <= 32 || ch === 40 || ch === 41) break
      i++
    }
    return src.slice(start, i)
  }
  function readList() {
    skipWs()
    if (src.charCodeAt(i) !== 40) return null
    i++ // '('
    const list = []
    while (i < n) {
      skipWs()
      if (i >= n) break
      const c = src.charCodeAt(i)
      if (c === 41) { i++; break }
      if (c === 40) list.push(readList())
      else list.push(readAtom())
    }
    return list
  }
  return {node: readList(), next: i}
}

function findProp(list, key) {
  for (let i = 1; i < list.length; i++) {
    if (Array.isArray(list[i]) && list[i][0] === key) return list[i]
  }
  return null
}

function findAllProps(list, key) {
  const out = []
  for (let i = 1; i < list.length; i++) {
    if (Array.isArray(list[i]) && list[i][0] === key) out.push(list[i])
  }
  return out
}

function tessellateArc3(x1, y1, xm, ym, x2, y2, segs = 6) {
  // Circle through 3 points (start, mid, end)
  const d = 2 * (x1 * (ym - y2) + xm * (y2 - y1) + x2 * (y1 - ym))
  if (Math.abs(d) < 1e-8) return [[x1, y1, x2, y2]]
  const ux = ((x1 * x1 + y1 * y1) * (ym - y2) + (xm * xm + ym * ym) * (y2 - y1) + (x2 * x2 + y2 * y2) * (y1 - ym)) / d
  const uy = ((x1 * x1 + y1 * y1) * (x2 - xm) + (xm * xm + ym * ym) * (x1 - x2) + (x2 * x2 + y2 * y2) * (xm - x1)) / d
  const r = Math.hypot(x1 - ux, y1 - uy)
  if (!isFinite(r) || r > 5000) return [[x1, y1, x2, y2]]
  let a1 = Math.atan2(y1 - uy, x1 - ux)
  let am = Math.atan2(ym - uy, xm - ux)
  let a2 = Math.atan2(y2 - uy, x2 - ux)
  const norm = a => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const d12 = norm(a2 - a1), d1m = norm(am - a1)
  let sweep = d1m <= d12 ? d12 : -(2 * Math.PI - d12)
  const steps = Math.max(3, Math.min(12, Math.ceil(Math.abs(sweep) / (Math.PI / 8))))
  const out = []
  let px = x1, py = y1
  for (let k = 1; k <= steps; k++) {
    const a = a1 + sweep * (k / steps)
    const nx = ux + Math.cos(a) * r, ny = uy + Math.sin(a) * r
    out.push([px, py, nx, ny])
    px = nx; py = ny
  }
  return out
}

// Ramer-Douglas-Peucker polyline decimation
function rdp(pts, eps) {
  if (pts.length <= 2) return pts
  const eps2 = eps * eps
  const keep = new Uint8Array(pts.length)
  keep[0] = 1
  keep[pts.length - 1] = 1
  const stack = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    const ax = pts[a][0], ay = pts[a][1]
    const bx = pts[b][0], by = pts[b][1]
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    let maxD2 = -1, idx = -1
    for (let k = a + 1; k < b; k++) {
      const px = pts[k][0] - ax, py = pts[k][1] - ay
      let t = len2 > 1e-12 ? (px * dx + py * dy) / len2 : 0
      t = Math.max(0, Math.min(1, t))
      const ex = px - t * dx, ey = py - t * dy
      const d2 = ex * ex + ey * ey
      if (d2 > maxD2) { maxD2 = d2; idx = k }
    }
    if (maxD2 > eps2 && idx > a && idx < b) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  const out = []
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i])
  return out
}

function polyPerimeter(pts) {
  let p = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    p += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return p
}

console.log('Reading', INPUT)
const src = fs.readFileSync(INPUT, 'utf8')
const N = src.length

// Per-layer buckets
const tracksByLayer = Array.from({length: 12}, () => [])   // [x0,y0,x1,y1,w,net]
const poursByLayer  = Array.from({length: 12}, () => [])   // [x0,y0,x1,y1,net]
const padsByLayer   = Array.from({length: 12}, () => [])   // [cx,cy,hx,hy,ang,flags,net]
const vias          = []                                   // [x,y,size,drill,l0,l1,net]
const silkTop       = []                                   // [x0,y0,x1,y1]
const silkBot       = []                                   // [x0,y0,x1,y1]
const edgeCuts      = []                                   // [x0,y0,x1,y1]

// Scan top-level entries inside (kicad_pcb ... )
let pos = src.indexOf('(kicad_pcb')
if (pos < 0) throw new Error('Not a kicad_pcb file')
pos += 10
let depth = 1

let rawPourPts = 0, decPourSegs = 0, zonesParsed = 0, footprintsParsed = 0

function pushSilkOrEdge(layer, x0, y0, x1, y1) {
  if (layer === 'F.SilkS') silkTop.push([x0, y0, x1, y1])
  else if (layer === 'B.SilkS') silkBot.push([x0, y0, x1, y1])
  else if (layer === 'Edge.Cuts') edgeCuts.push([x0, y0, x1, y1])
}

function handleGraphic(node, xf) {
  const tag = node[0]
  const layerP = findProp(node, 'layer')
  const layer = layerP ? layerP[1] : ''
  if (layer !== 'F.SilkS' && layer !== 'B.SilkS' && layer !== 'Edge.Cuts') return
  const tx = (x, y) => xf ? xf(x, y) : [x, y]
  if (tag === 'gr_line' || tag === 'fp_line') {
    const s = findProp(node, 'start'), e = findProp(node, 'end')
    if (!s || !e) return
    const [x0, y0] = tx(+s[1], +s[2])
    const [x1, y1] = tx(+e[1], +e[2])
    pushSilkOrEdge(layer, x0, y0, x1, y1)
  } else if (tag === 'gr_arc' || tag === 'fp_arc') {
    const s = findProp(node, 'start'), m = findProp(node, 'mid'), e = findProp(node, 'end')
    if (!s || !m || !e) return
    const [x0, y0] = tx(+s[1], +s[2])
    const [xm, ym] = tx(+m[1], +m[2])
    const [x1, y1] = tx(+e[1], +e[2])
    for (const seg of tessellateArc3(x0, y0, xm, ym, x1, y1, 5)) {
      pushSilkOrEdge(layer, seg[0], seg[1], seg[2], seg[3])
    }
  } else if (tag === 'gr_circle' || tag === 'fp_circle') {
    const c = findProp(node, 'center'), e = findProp(node, 'end')
    if (!c || !e) return
    const [cx, cy] = tx(+c[1], +c[2])
    const [ex, ey] = tx(+e[1], +e[2])
    const r = Math.hypot(ex - cx, ey - cy)
    if (r < 0.05) return
    const steps = r > 2 ? 12 : 8
    for (let k = 0; k < steps; k++) {
      const a0 = (k / steps) * Math.PI * 2, a1 = ((k + 1) / steps) * Math.PI * 2
      pushSilkOrEdge(layer, cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r)
    }
  } else if (tag === 'gr_rect' || tag === 'fp_rect') {
    const s = findProp(node, 'start'), e = findProp(node, 'end')
    if (!s || !e) return
    const x0 = +s[1], y0 = +s[2], x1 = +e[1], y1 = +e[2]
    const pts = [tx(x0, y0), tx(x1, y0), tx(x1, y1), tx(x0, y1)]
    for (let k = 0; k < 4; k++) {
      const a = pts[k], b = pts[(k + 1) % 4]
      pushSilkOrEdge(layer, a[0], a[1], b[0], b[1])
    }
  }
}

// Fast top-level scanner: only parses blocks we care about!
while (pos < N) {
  const c = src.charCodeAt(pos)
  if (c === 40 && depth === 1) { // top-level '('
    // Peek keyword
    let kwEnd = pos + 1
    while (kwEnd < N && src.charCodeAt(kwEnd) > 32 && src.charCodeAt(kwEnd) !== 40 && src.charCodeAt(kwEnd) !== 41) kwEnd++
    const kw = src.slice(pos + 1, kwEnd)
    if (
      kw === 'segment' || kw === 'arc' || kw === 'via' ||
      kw === 'footprint' || kw === 'zone' ||
      kw === 'gr_line' || kw === 'gr_arc' || kw === 'gr_circle' || kw === 'gr_rect'
    ) {
      const {node, next} = parseSexpBlock(src, pos)
      pos = next
      if (!node) continue

      if (kw === 'segment') {
        const s = findProp(node, 'start'), e = findProp(node, 'end')
        const w = findProp(node, 'width'), l = findProp(node, 'layer'), net = findProp(node, 'net')
        const li = l ? LAYER_IDX[l[1]] : -1
        if (li >= 0 && li < 12 && s && e) {
          tracksByLayer[li].push([+s[1], +s[2], +e[1], +e[2], w ? +w[1] : 0.15, net ? (+net[1] || 0) : 0])
        }
      } else if (kw === 'arc') {
        const s = findProp(node, 'start'), m = findProp(node, 'mid'), e = findProp(node, 'end')
        const w = findProp(node, 'width'), l = findProp(node, 'layer'), net = findProp(node, 'net')
        const li = l ? LAYER_IDX[l[1]] : -1
        if (li >= 0 && li < 12 && s && m && e) {
          const width = w ? +w[1] : 0.15, netId = net ? (+net[1] || 0) : 0
          for (const seg of tessellateArc3(+s[1], +s[2], +m[1], +m[2], +e[1], +e[2], 6)) {
            tracksByLayer[li].push([seg[0], seg[1], seg[2], seg[3], width, netId])
          }
        }
      } else if (kw === 'via') {
        const at = findProp(node, 'at'), sz = findProp(node, 'size'), dr = findProp(node, 'drill')
        const ls = findProp(node, 'layers'), net = findProp(node, 'net')
        if (at) {
          let l0 = 0, l1 = 11
          if (ls && ls.length >= 3) {
            const a = LAYER_IDX[ls[1]], b = LAYER_IDX[ls[2]]
            if (a != null && a < 12 && b != null && b < 12) { l0 = Math.min(a, b); l1 = Math.max(a, b) }
          }
          vias.push([+at[1], +at[2], sz ? +sz[1] : 0.4, dr ? +dr[1] : 0.2, l0, l1, net ? (+net[1] || 0) : 0])
        }
      } else if (kw === 'footprint') {
        footprintsParsed++
        const at = findProp(node, 'at')
        const fx = at ? +at[1] : 0, fy = at ? +at[2] : 0
        const frotDeg = at && at[3] != null ? +at[3] : 0
        const frad = -frotDeg * Math.PI / 180 // KiCad footprint rotation is CCW in Y-up -> CW in Y-down
        const cf = Math.cos(frad), sf = Math.sin(frad)
        const xf = (x, y) => [fx + x * cf - y * sf, fy + x * sf + y * cf]

        for (let k = 1; k < node.length; k++) {
          const ch = node[k]
          if (!Array.isArray(ch)) continue
          const ctag = ch[0]
          if (ctag === 'fp_line' || ctag === 'fp_arc' || ctag === 'fp_circle' || ctag === 'fp_rect') {
            handleGraphic(ch, xf)
          } else if (ctag === 'pad') {
            const pType = ch[2] // smd, thru_hole, np_thru_hole, connect
            const pShape = ch[3] // rect, circle, oval, roundrect, custom
            const pat = findProp(ch, 'at')
            const psz = findProp(ch, 'size')
            const pls = findProp(ch, 'layers')
            const pnet = findProp(ch, 'net')
            if (!pat || !psz) continue
            const [cx, cy] = xf(+pat[1], +pat[2])
            const pangDeg = pat[3] != null ? +pat[3] : frotDeg
            const hx = +psz[1] * 0.5, hy = +psz[2] * 0.5
            const isRound = (pShape === 'circle' || pShape === 'oval') ? 1 : 0
            const isTht = (pType === 'thru_hole' || pType === 'np_thru_hole') ? 1 : 0
            const netId = pnet ? (+pnet[1] || 0) : 0
            const flags = (isRound) | (isTht << 1)
            const layerNames = pls ? pls.slice(1) : []
            if (isTht || layerNames.includes('*.Cu')) {
              // Place THT pad on top & bottom copper, and if thru-hole add a via-like barrel too
              padsByLayer[0].push([cx, cy, hx, hy, pangDeg, flags, netId])
              padsByLayer[11].push([cx, cy, hx, hy, pangDeg, flags, netId])
              const dr = findProp(ch, 'drill')
              const drill = dr ? (+dr[1] || +dr[2] || 0.6) : 0.6
              if (isTht && drill > 0.1) {
                vias.push([cx, cy, Math.max(hx, hy) * 2, drill, 0, 11, netId])
              }
            } else {
              for (const ln of layerNames) {
                const li = LAYER_IDX[ln]
                if (li != null && li < 12) {
                  padsByLayer[li].push([cx, cy, hx, hy, pangDeg, flags, netId])
                }
              }
            }
          }
        }
      } else if (kw === 'zone') {
        zonesParsed++
        const netP = findProp(node, 'net')
        const netId = netP ? (+netP[1] || 0) : 0
        const fills = findAllProps(node, 'filled_polygon')
        for (const fp of fills) {
          const lP = findProp(fp, 'layer')
          const li = lP ? LAYER_IDX[lP[1]] : -1
          if (li < 0 || li >= 12) continue
          const ptsP = findProp(fp, 'pts')
          if (!ptsP) continue
          const pts = []
          for (let k = 1; k < ptsP.length; k++) {
            const p = ptsP[k]
            if (Array.isArray(p) && p[0] === 'xy') pts.push([+p[1], +p[2]])
          }
          if (pts.length < 3) continue
          rawPourPts += pts.length
          const perim = polyPerimeter(pts)
          if (perim < 2.2) continue // skip tiny copper slivers

          // Strip KiCad polygon keyhole-slit bridge edges (coincident opposite-direction edges
          // that Clipper inserts to connect internal antipad holes to the outer copper boundary)
          const nPts = pts.length
          const isSlit = new Uint8Array(nPts)
          const hBuckets = new Map() // yBucket -> [{idx, x0, x1, dir}]
          const vBuckets = new Map() // xBucket -> [{idx, y0, y1, dir}]
          const revMap = new Map()
          const qk = v => Math.round(v * 200) // 0.005 mm grid
          for (let k = 0; k < nPts; k++) {
            const a = pts[k], b = pts[(k + 1) % nPts]
            const dx = b[0] - a[0], dy = b[1] - a[1]
            // Exact/near-exact reversed edge pair in any orientation
            const fk = `${qk(a[0])},${qk(a[1])}|${qk(b[0])},${qk(b[1])}`
            const rk = `${qk(b[0])},${qk(b[1])}|${qk(a[0])},${qk(a[1])}`
            if (revMap.has(rk)) {
              isSlit[k] = 1
              for (const prev of revMap.get(rk)) isSlit[prev] = 1
            }
            if (!revMap.has(fk)) revMap.set(fk, [k]); else revMap.get(fk).push(k)

            if (Math.abs(dy) < 0.01 && Math.abs(dx) > 0.05) {
              const yb = qk(0.5 * (a[1] + b[1]))
              if (!hBuckets.has(yb)) hBuckets.set(yb, [])
              hBuckets.get(yb).push({idx: k, lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]), dir: dx > 0 ? 1 : -1})
            } else if (Math.abs(dx) < 0.01 && Math.abs(dy) > 0.05) {
              const xb = qk(0.5 * (a[0] + b[0]))
              if (!vBuckets.has(xb)) vBuckets.set(xb, [])
              vBuckets.get(xb).push({idx: k, lo: Math.min(a[1], b[1]), hi: Math.max(a[1], b[1]), dir: dy > 0 ? 1 : -1})
            }
          }
          const markOverlappingSlits = buckets => {
            for (const [b, list] of buckets) {
              const neighbors = [...list, ...(buckets.get(b - 1) || []), ...(buckets.get(b + 1) || [])]
              for (const e of list) {
                for (const o of neighbors) {
                  if (o.dir === e.dir) continue
                  const ov = Math.min(e.hi, o.hi) - Math.max(e.lo, o.lo)
                  if (ov > 0.05) { isSlit[e.idx] = 1; isSlit[o.idx] = 1 }
                }
              }
            }
          }
          markOverlappingSlits(hBuckets)
          markOverlappingSlits(vBuckets)

          // Extract clean non-slit contours and RDP-decimate each contour cleanly
          const eps = pts.length > 400 ? 0.35 : 0.22
          let chain = []
          const flushChain = () => {
            if (chain.length < 2) { chain = []; return }
            let clen = 0
            for (let j = 0; j < chain.length - 1; j++) {
              clen += Math.hypot(chain[j + 1][0] - chain[j][0], chain[j + 1][1] - chain[j][1])
            }
            if (clen >= 1.2) {
              const simp = rdp(chain, eps)
              for (let j = 0; j < simp.length - 1; j++) {
                const a = simp[j], b = simp[j + 1]
                if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.08) continue
                poursByLayer[li].push([a[0], a[1], b[0], b[1], netId])
                decPourSegs++
              }
            }
            chain = []
          }
          for (let k = 0; k < nPts; k++) {
            if (isSlit[k]) {
              flushChain()
            } else {
              if (!chain.length) chain.push(pts[k])
              chain.push(pts[(k + 1) % nPts])
            }
          }
          flushChain()
        }
      } else {
        handleGraphic(node, null)
      }
      continue
    }
  }
  if (c === 40) depth++
  else if (c === 41) depth--
  else if (c === 34) { // skip string literal
    pos++
    while (pos < N) {
      const ch = src.charCodeAt(pos++)
      if (ch === 92) { pos++; continue }
      if (ch === 34) break
    }
    continue
  }
  pos++
}

// Compute tight board bounding box from Edge.Cuts (fallback to all copper)
let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9
const grow = (x, y) => {
  if (!isFinite(x) || !isFinite(y)) return
  if (x < minX) minX = x; if (x > maxX) maxX = x
  if (y < minY) minY = y; if (y > maxY) maxY = y
}
for (const s of edgeCuts) { grow(s[0], s[1]); grow(s[2], s[3]) }
if (!(maxX > minX)) {
  for (let l = 0; l < 12; l++) for (const s of tracksByLayer[l]) { grow(s[0], s[1]); grow(s[2], s[3]) }
}
const boardW = maxX - minX
const boardH = maxY - minY
console.log(`Board bounds: ${boardW.toFixed(2)} x ${boardH.toFixed(2)} mm (origin ${minX.toFixed(2)}, ${minY.toFixed(2)})`)

// Quantize helpers (0..65535 across board bbox with 1% margin)
const padM = 1.5 // mm margin for slight overhangs
const qMinX = minX - padM, qMinY = minY - padM
const qSpanX = boardW + 2 * padM, qSpanY = boardH + 2 * padM
const qx = x => Math.max(0, Math.min(65535, Math.round(((x - qMinX) / qSpanX) * 65535)))
const qy = y => Math.max(0, Math.min(65535, Math.round(((y - qMinY) / qSpanY) * 65535)))
const qw = w => Math.max(1, Math.min(65535, Math.round(w * 1000))) // microns
const qang = deg => {
  const n = ((deg % 360) + 360) % 360
  return Math.round((n / 360) * 65535) & 65535
}

// Print detailed stats
let totalTracks = 0, totalPours = 0, totalPads = 0
for (let l = 0; l < 12; l++) {
  totalTracks += tracksByLayer[l].length
  totalPours += poursByLayer[l].length
  totalPads += padsByLayer[l].length
  console.log(`  L${String(l).padStart(2, '0')} ${COPPER_LAYERS[l].padEnd(8)} tracks=${String(tracksByLayer[l].length).padStart(5)}  pours=${String(poursByLayer[l].length).padStart(5)}  pads=${String(padsByLayer[l].length).padStart(4)}`)
}
console.log(`Totals: tracks=${totalTracks}, pours=${totalPours} (decimated from ${rawPourPts} raw pts across ${zonesParsed} zones), pads=${totalPads} (${footprintsParsed} footprints), vias=${vias.length}, silkTop=${silkTop.length}, silkBot=${silkBot.length}, edge=${edgeCuts.length}`)

// Pack binary payload (little-endian):
// Header (64 bytes):
//   0..3   magic 'WRN3'
//   4..7   version (uint32 = 1)
//   8..11  boardW_mm (float32)
//   12..15 boardH_mm (float32)
//   16..19 numLayers (uint32 = 12)
//   20..23 numVias (uint32)
//   24..27 numSilkTop (uint32)
//   28..31 numSilkBot (uint32)
//   32..35 numEdge (uint32)
//   36..63 reserved
// Layer directory (12 * 12 bytes = 144 bytes):
//   For each layer l in 0..11:
//     uint32 numTracks, uint32 numPours, uint32 numPads
// Body:
//   For each layer l in 0..11:
//     tracks: numTracks * 6 * uint16  [x0, y0, x1, y1, width_um, netId]
//     pours:  numPours  * 5 * uint16  [x0, y0, x1, y1, netId]
//     pads:   numPads   * 7 * uint16  [cx, cy, hx_um, hy_um, angle_u16, flags, netId]
//   vias:     numVias    * 6 * uint16  [x, y, size_um, drill_um, (l0 | (l1 << 8)), netId]
//   silkTop:  numSilkTop * 4 * uint16  [x0, y0, x1, y1]
//   silkBot:  numSilkBot * 4 * uint16  [x0, y0, x1, y1]
//   edge:     numEdge    * 4 * uint16  [x0, y0, x1, y1]

const headerBytes = 64 + 12 * 12
let bodyBytes = 0
for (let l = 0; l < 12; l++) {
  bodyBytes += tracksByLayer[l].length * 12
  bodyBytes += poursByLayer[l].length * 10
  bodyBytes += padsByLayer[l].length * 14
}
bodyBytes += vias.length * 12
bodyBytes += (silkTop.length + silkBot.length + edgeCuts.length) * 8

const rawBuf = Buffer.alloc(headerBytes + bodyBytes)
rawBuf.write('WRN3', 0, 'ascii')
rawBuf.writeUInt32LE(1, 4)
rawBuf.writeFloatLE(boardW, 8)
rawBuf.writeFloatLE(boardH, 12)
rawBuf.writeUInt32LE(12, 16)
rawBuf.writeUInt32LE(vias.length, 20)
rawBuf.writeUInt32LE(silkTop.length, 24)
rawBuf.writeUInt32LE(silkBot.length, 28)
rawBuf.writeUInt32LE(edgeCuts.length, 32)

let dirOff = 64
for (let l = 0; l < 12; l++) {
  rawBuf.writeUInt32LE(tracksByLayer[l].length, dirOff); dirOff += 4
  rawBuf.writeUInt32LE(poursByLayer[l].length, dirOff); dirOff += 4
  rawBuf.writeUInt32LE(padsByLayer[l].length, dirOff); dirOff += 4
}

let off = headerBytes
const w16 = v => { rawBuf.writeUInt16LE(v & 65535, off); off += 2 }

for (let l = 0; l < 12; l++) {
  for (const t of tracksByLayer[l]) {
    w16(qx(t[0])); w16(qy(t[1])); w16(qx(t[2])); w16(qy(t[3])); w16(qw(t[4])); w16(t[5])
  }
  for (const p of poursByLayer[l]) {
    w16(qx(p[0])); w16(qy(p[1])); w16(qx(p[2])); w16(qy(p[3])); w16(p[4])
  }
  for (const pd of padsByLayer[l]) {
    w16(qx(pd[0])); w16(qy(pd[1])); w16(qw(pd[2])); w16(qw(pd[3])); w16(qang(pd[4])); w16(pd[5]); w16(pd[6])
  }
}
for (const v of vias) {
  w16(qx(v[0])); w16(qy(v[1])); w16(qw(v[2])); w16(qw(v[3])); w16((v[4] & 255) | ((v[5] & 255) << 8)); w16(v[6])
}
for (const arr of [silkTop, silkBot, edgeCuts]) {
  for (const s of arr) {
    w16(qx(s[0])); w16(qy(s[1])); w16(qx(s[2])); w16(qy(s[3]))
  }
}

if (off !== rawBuf.length) throw new Error(`Offset mismatch: ${off} != ${rawBuf.length}`)

// Wrap deflate-raw with 12-byte envelope: 'PSYZ' + rawLen(u32) + crc-reserved(u32)
const deflated = zlib.deflateRawSync(rawBuf, {level: 9})
const outBuf = Buffer.alloc(12 + deflated.length)
outBuf.write('PSYZ', 0, 'ascii')
outBuf.writeUInt32LE(rawBuf.length, 4)
outBuf.writeUInt32LE(0, 8)
deflated.copy(outBuf, 12)

fs.mkdirSync(path.dirname(OUTPUT), {recursive: true})
fs.writeFileSync(OUTPUT, outBuf)
console.log(`Wrote ${OUTPUT}: ${(outBuf.length / 1024).toFixed(1)} KB deflated (raw ${(rawBuf.length / 1024).toFixed(1)} KB, ratio ${(rawBuf.length / outBuf.length).toFixed(2)}x)`)
