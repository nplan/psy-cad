// Gerber / Excellon → the shared polyline drawing. The existing raster pipeline
// in gerber.js still draws bundled boards; this wrapper is the same geometry
// in the loader interface (traces keep their width, pads are filled outlines).
import {createParser} from '@tracespace/parser'
import {plot} from '@tracespace/plotter'
import {expandFiles, identify} from '../gerber.js'
import {arcPoints, circle, bucketAdd, finishDrawing} from './geom.js'

function segs(segments, k) {
  const pts = []
  for (const s of segments) {
    const sx = s.start[0] * k, sy = s.start[1] * k
    if (!pts.length || Math.hypot(sx - pts[pts.length - 2], sy - pts[pts.length - 1]) > 1e-5) pts.push(sx, sy)
    if (s.type === 'line') pts.push(s.end[0] * k, s.end[1] * k)
    else {
      const a0 = s.start[2], a1 = s.end[2]
      const arc = arcPoints(s.center[0] * k, s.center[1] * k, s.radius * k, a0, a1, Math.PI / 12)
      pts.push(...arc.slice(2))
    }
  }
  return pts
}

function shapeTo(sh, k, out) {
  if (!sh) return
  if (sh.type === 'layeredShape') { for (const s of sh.shapes) shapeTo(s, k, out); return }
  if (sh.type === 'circle') out.push({pts: circle(sh.cx * k, sh.cy * k, sh.r * k, Math.max(14, Math.ceil(Math.abs(sh.r * k) * 4))), closed: true, fill: !sh.erase})
  else if (sh.type === 'rectangle') {
    const x = sh.x * k, y = sh.y * k, w = sh.xSize * k, h = sh.ySize * k
    if (sh.r && sh.r > 1e-6) {
      const r = Math.min(sh.r * k, Math.abs(w) / 2, Math.abs(h) / 2)
      const pts = []
      const corners = [[x + w - r, y, 0], [x + w, y + r, Math.PI / 2], [x + w, y + h - r, Math.PI], [x + r, y + h, Math.PI * 1.5]]
      // four corner arcs, clockwise-ish in y-up: just a rounded rect via arcs
      const arc = (cx, cy, a0, a1) => arcPoints(cx, cy, r, a0, a1, Math.PI / 8)
      const parts = [
        arc(x + w - r, y + r, -Math.PI / 2, 0),
        arc(x + w - r, y + h - r, 0, Math.PI / 2),
        arc(x + r, y + h - r, Math.PI / 2, Math.PI),
        arc(x + r, y + r, Math.PI, Math.PI * 1.5),
      ]
      for (const part of parts) {
        if (!pts.length) pts.push(...part)
        else pts.push(...part.slice(2))
      }
      out.push({pts, closed: true, fill: !sh.erase})
    } else out.push({pts: [x, y, x + w, y, x + w, y + h, x, y + h], closed: true, fill: !sh.erase})
  } else if (sh.type === 'polygon') {
    const pts = []
    for (const [x, y] of sh.points || []) pts.push(x * k, y * k)
    out.push({pts, closed: true, fill: !sh.erase})
  } else if (sh.type === 'outline') out.push({pts: segs(sh.segments || [], k), closed: true, fill: !sh.erase})
}

const KEEP = new Set(['top-copper', 'bottom-copper', 'inner-copper', 'top-silk', 'bottom-silk', 'drill', 'outline'])

export function filesToDrawing(files, name = 'board') {
  const id = identify(files)
  const buckets = new Map()
  for (const f of id) {
    if (!KEEP.has(f.type)) continue
    let img, k
    try {
      const tree = createParser().feed(f.text).result()
      img = plot(tree)
      k = img.units === 'in' ? 25.4 : 1
    } catch (e) { console.warn('gerber', f.name, e); continue }
    const polys = []
    for (const n of img.children || []) {
      if (n.type === 'imagePath') polys.push({pts: segs(n.segments, k), closed: false, fill: false, width: (n.width || 0) * k})
      else if (n.type === 'imageRegion') polys.push({pts: segs(n.segments, k), closed: true, fill: false, width: 0})
      else if (n.type === 'imageShape') shapeTo(n.shape, k, polys)
    }
    const lname = f.name
    for (const p of polys) bucketAdd(buckets, f.type, lname, p.pts, {closed: p.closed, fill: p.fill, width: p.width || 0})
  }
  const drawing = finishDrawing(name, 'mm', buckets)
  drawing.meta = {gerber: true}
  return drawing
}

export async function loadGerber(input, name) {
  let list
  if (typeof input === 'string') list = [{name: name || 'layer.gbr', bytes: new TextEncoder().encode(input)}]
  else if (input instanceof ArrayBuffer) list = [{name: name || 'board.zip', bytes: new Uint8Array(input)}]
  else if (ArrayBuffer.isView(input)) list = [{name: name || 'board.zip', bytes: new Uint8Array(input.buffer, input.byteOffset, input.byteLength)}]
  else if (Array.isArray(input)) list = input
  else if (input && ArrayBuffer.isView(input.bytes)) list = [input]
  else throw new Error('Unsupported Gerber input')
  const files = expandFiles(list.map(it => ArrayBuffer.isView(it.bytes) ? it : {name: it.name, bytes: new TextEncoder().encode(it.text || '')}))
  if (!files.length) throw new Error('No Gerber or drill files found')
  const drawing = filesToDrawing(files, (name || files[0].name || 'board').replace(/\.[^.]+$/, ''))
  delete drawing.meta
  return drawing
}
