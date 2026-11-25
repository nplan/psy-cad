// ASCII DXF reader: LINE, LWPOLYLINE, POLYLINE+VERTEX, ARC, CIRCLE, SPLINE,
// ELLIPSE, INSERT/blocks, TEXT/MTEXT, SOLID. Layers are preserved.
import {ID, apply, mul, bulgeArc, arcPoints, circle, ellipse, bspline, bucketAdd, finishDrawing} from './geom.js'
import {textPolylines} from './font.js'

function pairsOf(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  const out = []
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10)
    if (code !== code) continue
    out.push([code, lines[i + 1].replace(/\s+$/, '')])
  }
  return out
}

function firstNum(fields, code, d = 0) {
  for (const [c, v] of fields) if (c === code) { const n = +v; return n === n ? n : d }
  return d
}
function firstStr(fields, code, d = '') {
  for (const [c, v] of fields) if (c === code) return v
  return d
}

function cleanText(s) {
  return String(s)
    .replace(/\\P/gi, '\n').replace(/\\~/g, ' ')
    .replace(/%%[dD]/g, ' ').replace(/%%[cC]/g, 'D ').replace(/%%[pP]/g, '+/-')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '')
    .replace(/\s+/g, ' ').trim()
}

function kindFor(layer, type) {
  if (type === 'TEXT' || type === 'MTEXT' || type === 'ATTRIB') return 'text'
  const n = (layer || '').toLowerCase()
  if (/text|anno|note|title|label|dimen|name/.test(n)) return 'text'
  if (/border|frame|titleblock|sheet/.test(n)) return 'outline'
  return 'drawing'
}

function lwpoly(fields) {
  const verts = []
  let cur = null
  for (const [c, v] of fields) {
    if (c === 10) { cur = {x: +v, y: 0, b: 0}; verts.push(cur) }
    else if (c === 20 && cur) cur.y = +v
    else if (c === 42 && cur) cur.b = +v
  }
  if (verts.length < 2) return []
  const closed = (firstNum(fields, 70) & 1) !== 0
  const pts = []
  const last = closed ? verts.length : verts.length - 1
  for (let i = 0; i < last; i++) {
    const a = verts[i], b = verts[(i + 1) % verts.length]
    const seg = bulgeArc(a.x, a.y, b.x, b.y, a.b)
    if (!pts.length) pts.push(...seg)
    else pts.push(...seg.slice(2))
  }
  return [{pts, closed}]
}

function entityPolys(ent) {
  const f = ent.fields
  const t = ent.type
  if (t === 'LINE') {
    return [{pts: [firstNum(f, 10), firstNum(f, 20), firstNum(f, 11), firstNum(f, 21)], closed: false}]
  }
  if (t === 'LWPOLYLINE') return lwpoly(f)
  if (t === 'POLYLINE') {
    const verts = (ent.verts || []).map(v => ({
      x: firstNum(v.fields, 10), y: firstNum(v.fields, 20), b: firstNum(v.fields, 42),
    }))
    if ((firstNum(f, 70) & 16) || (firstNum(f, 70) & 64)) return []
    return lwpolyFromVerts(verts, (firstNum(f, 70) & 1) !== 0)
  }
  if (t === 'CIRCLE') {
    const r = firstNum(f, 40)
    if (r <= 0) return []
    return [{pts: circle(firstNum(f, 10), firstNum(f, 20), r, 56), closed: true}]
  }
  if (t === 'ARC') {
    const cx = firstNum(f, 10), cy = firstNum(f, 20), r = firstNum(f, 40)
    let a0 = firstNum(f, 50) * Math.PI / 180, a1 = firstNum(f, 51) * Math.PI / 180
    if (a1 <= a0) a1 += Math.PI * 2
    return [{pts: arcPoints(cx, cy, r, a0, a1), closed: false}]
  }
  if (t === 'ELLIPSE') {
    const cx = firstNum(f, 10), cy = firstNum(f, 20)
    const mx = firstNum(f, 11), my = firstNum(f, 21)
    const ratio = firstNum(f, 40, 1) || 1
    const t0 = firstNum(f, 41, 0), t1 = firstNum(f, 42, Math.PI * 2)
    const pts = ellipse(cx, cy, mx, my, ratio, t0, t1)
    const full = Math.abs(((t1 - t0) % (Math.PI * 2)) || Math.PI * 2) > Math.PI * 2 - 1e-3
    return [{pts, closed: full || Math.abs(t1 - t0) >= Math.PI * 2 - 1e-3}]
  }
  if (t === 'SPLINE') {
    const degree = firstNum(f, 71, 3) | 0
    const knots = [], ctrl = [], fit = []
    let cx = null, fx = null
    for (const [c, v] of f) {
      if (c === 40) knots.push(+v)
      else if (c === 10) cx = +v
      else if (c === 20 && cx != null) { ctrl.push([cx, +v]); cx = null }
      else if (c === 11) fx = +v
      else if (c === 21 && fx != null) { fit.push([fx, +v]); fx = null }
    }
    let pts
    if (ctrl.length >= 2 && knots.length >= ctrl.length + degree + 1) pts = bspline(ctrl, degree, knots)
    else if (fit.length >= 2) pts = fit.flat()
    else if (ctrl.length >= 2) pts = ctrl.flat()
    else return []
    const closed = (firstNum(f, 70) & 1) !== 0
    return [{pts, closed}]
  }
  if (t === 'SOLID' || t === 'TRACE') {
    const xs = [], ys = []
    let x = null
    const codes = t === 'SOLID' ? [[10, 20], [11, 21], [12, 22], [13, 23]] : [[10, 20], [11, 21], [12, 22], [13, 23]]
    for (const [a, b] of codes) {
      let xv = null, yv = null, seen = false
      for (const [c, v] of f) {
        if (c === a) { xv = +v; seen = true }
        if (c === b && seen && yv == null) yv = +v
      }
      if (xv != null && yv != null) { xs.push(xv); ys.push(yv) }
    }
    if (xs.length < 3) return []
    const pts = []
    for (let i = 0; i < xs.length; i++) pts.push(xs[i], ys[i])
    return [{pts, closed: true}]
  }
  if (t === 'POINT') {
    const x = firstNum(f, 10), y = firstNum(f, 20)
    return [{pts: [x - 0.2, y, x + 0.2, y], closed: false}, {pts: [x, y - 0.2, x, y + 0.2], closed: false}]
  }
  if (t === 'TEXT' || t === 'ATTRIB' || t === 'MTEXT') {
    let str = ''
    if (t === 'MTEXT') {
      const chunks = []
      for (const [c, v] of f) if (c === 3 || c === 1) chunks.push(v)
      str = cleanText(chunks.join(''))
    } else str = cleanText(firstStr(f, 1))
    if (!str) return []
    const hAlign = firstNum(f, 72), vAlign = firstNum(f, 73)
    const hasAlign = hAlign !== 0 || vAlign !== 0
    let x = firstNum(f, 10), y = firstNum(f, 20)
    if (hasAlign) {
      const x2 = f.find(([c]) => c === 11)
      const y2 = f.find(([c]) => c === 21)
      if (x2) x = +x2[1]
      if (y2) y = +y2[1]
    }
    const h = firstNum(f, 40, 2.5) || 2.5
    const rot = firstNum(f, 50, 0)
    let align = 'left'
    if (hAlign === 1 || hAlign === 4) align = 'center'
    else if (hAlign === 2) align = 'right'
    if (t === 'MTEXT') {
      const att = firstNum(f, 71, 1)
      align = (att === 2 || att === 5 || att === 8) ? 'center' : (att === 3 || att === 6 || att === 9) ? 'right' : 'left'
    }
    const lines = str.split('\n').slice(0, 3)
    const out = []
    lines.forEach((line, i) => {
      for (const pl of textPolylines(line, x, y - i * h * 1.35, h * 0.85, rot, align)) out.push({pts: pl, closed: false, kind: 'text'})
    })
    return out
  }
  return []
}

function lwpolyFromVerts(verts, closed) {
  if (verts.length < 2) return []
  const pts = []
  const last = closed ? verts.length : verts.length - 1
  for (let i = 0; i < last; i++) {
    const a = verts[i], b = verts[(i + 1) % verts.length]
    const seg = bulgeArc(a.x, a.y, b.x, b.y, a.b || 0)
    if (!pts.length) pts.push(...seg)
    else pts.push(...seg.slice(2))
  }
  return [{pts, closed}]
}

function groupPolylines(ents) {
  const out = []
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i]
    if (e.type === 'POLYLINE') {
      const verts = []
      let j = i + 1
      while (j < ents.length && ents[j].type !== 'SEQEND') {
        if (ents[j].type === 'VERTEX') verts.push(ents[j])
        j++
      }
      out.push({...e, verts})
      i = j
    } else if (e.type !== 'VERTEX' && e.type !== 'SEQEND') out.push(e)
  }
  return out
}

function insertMatrix(ent, block) {
  const f = ent.fields
  const sx = firstNum(f, 41, 1) || 1
  const syRaw = f.some(([c]) => c === 42) ? firstNum(f, 42, sx) : sx
  const sy = syRaw || sx
  const rad = firstNum(f, 50, 0) * Math.PI / 180
  const c = Math.cos(rad), s = Math.sin(rad)
  const a = c * sx, b = -s * sy, cc = s * sx, d = c * sy
  const bx = block.bx || 0, by = block.by || 0
  const ix = firstNum(f, 10), iy = firstNum(f, 20)
  return {a, b, c: cc, d, e: ix - a * bx - b * by, f: iy - cc * bx - d * by}
}

const SKIP = new Set(['VIEWPORT', 'IMAGE', 'WIPEOUT', 'OLE2FRAME', 'HATCH', 'DIMENSION', 'MLEADER', 'LEADER', 'MULTILEADER', 'TOLERANCE', 'REGION', 'BODY', '3DSOLID', 'ACAD_PROXY_ENTITY', 'ATTDEF', 'SEQEND', 'VERTEX'])

function parseSections(text) {
  const pairs = pairsOf(text)
  let sec = null
  let block = null
  let ent = null
  const blocks = new Map()
  const entities = []
  const pushBlock = () => { if (block && block.name) blocks.set(block.name, block); block = null }
  for (const [code, val] of pairs) {
    if (code === 0 && val === 'SECTION') { sec = '?'; continue }
    if (sec === '?' && code === 2) { sec = val; continue }
    if (code === 0 && val === 'ENDSEC') {
      if (ent && block) block.ents.push(ent)
      if (ent && sec === 'ENTITIES') entities.push(ent)
      ent = null
      if (sec === 'BLOCKS') pushBlock()
      sec = null
      continue
    }
    if (sec === 'BLOCKS') {
      if (code === 0 && val === 'BLOCK') {
        if (ent) block.ents.push(ent)
        ent = null
        pushBlock()
        block = {name: '', bx: 0, by: 0, ents: []}
        continue
      }
      if (code === 0 && val === 'ENDBLK') {
        if (ent && block) block.ents.push(ent)
        ent = null
        continue
      }
      if (block && !block.name && code === 2) { block.name = val; continue }
      if (block && !ent && code === 10) { block.bx = +val; continue }
      if (block && !ent && code === 20) { block.by = +val; continue }
      if (code === 0) {
        if (ent && block) block.ents.push(ent)
        ent = {type: val, fields: []}
        continue
      }
      if (ent) ent.fields.push([code, val])
      continue
    }
    if (sec === 'ENTITIES') {
      if (code === 0) {
        if (ent) entities.push(ent)
        ent = {type: val, fields: []}
        continue
      }
      if (ent) ent.fields.push([code, val])
    }
  }
  if (ent && sec === 'ENTITIES') entities.push(ent)
  return {blocks, entities: groupPolylines(entities)}
}

export function dxfToDrawing(text, name = 'drawing.dxf') {
  if (typeof text !== 'string') text = new TextDecoder('latin1').decode(text)
  if (/^AutoCAD Binary DXF/.test(text)) throw new Error('Binary DXF is not supported; export ASCII DXF')
  const {blocks, entities} = parseSections(text)
  for (const b of blocks.values()) b.ents = groupPolylines(b.ents)
  const buckets = new Map()
  const stack = []
  function emit(ent, mat, depth, parentLayer) {
    if (!ent || SKIP.has(ent.type)) return
    let layer = firstStr(ent.fields, 8, '0') || '0'
    if ((layer === '0' || layer === '0') && parentLayer) layer = parentLayer
    if (ent.type === 'INSERT') {
      const bn = firstStr(ent.fields, 2)
      const blk = blocks.get(bn)
      if (!blk || depth > 12 || stack.includes(bn)) return
      const m = mul(mat, insertMatrix(ent, blk))
      const cols = Math.max(1, firstNum(ent.fields, 70, 1) | 0)
      const rows = Math.max(1, firstNum(ent.fields, 71, 1) | 0)
      const colSp = firstNum(ent.fields, 44, 0), rowSp = firstNum(ent.fields, 45, 0)
      stack.push(bn)
      for (let r = 0; r < rows && r < 40; r++) for (let c = 0; c < cols && c < 40; c++) {
        const shift = c || r ? {a: 1, b: 0, c: 0, d: 1, e: c * colSp, f: r * rowSp} : null
        const mm = shift ? mul(m, shift) : m
        // shift is in insert space; approximate by translating the translation column
        const use = c || r ? {a: m.a, b: m.b, c: m.c, d: m.d, e: m.e + m.a * c * colSp + m.b * r * rowSp, f: m.f + m.c * c * colSp + m.d * r * rowSp} : m
        for (const child of blk.ents) emit(child, use, depth + 1, layer)
      }
      stack.pop()
      return
    }
    for (const poly of entityPolys(ent)) {
      const pts = poly.pts
      const out = new Array(pts.length)
      for (let i = 0; i < pts.length; i += 2) {
        const p = apply(mat, pts[i], pts[i + 1])
        out[i] = p[0]; out[i + 1] = p[1]
      }
      const kind = poly.kind || kindFor(layer, ent.type)
      bucketAdd(buckets, kind, layer || '0', out, {closed: poly.closed})
    }
  }
  for (const ent of entities) emit(ent, ID, 0, '')
  return finishDrawing(name.replace(/\.[^.]+$/, ''), 'dxf', buckets)
}

export async function loadDxf(input, name) {
  const text = typeof input === 'string' ? input : new TextDecoder('latin1').decode(input)
  return dxfToDrawing(text, name || 'drawing.dxf')
}
