// GDSII stream reader. Boundaries and paths are flattened through SREF/AREF
// with a polygon budget so a full chip stays drawable.
import {bucketAdd, finishDrawing} from './geom.js'

function gdsReal(b, o) {
  if (b[o] === 0 && b[o + 1] === 0 && b[o + 2] === 0 && b[o + 3] === 0 && b[o + 4] === 0 && b[o + 5] === 0 && b[o + 6] === 0 && b[o + 7] === 0) return 0
  const sign = b[o] & 0x80 ? -1 : 1
  const exp = (b[o] & 0x7f) - 64
  let mant = 0
  for (let i = 1; i < 8; i++) mant = mant * 256 + b[o + i]
  return sign * (mant / 2 ** 56) * Math.pow(16, exp)
}

function u16(b, o) { return (b[o] << 8) | b[o + 1] }
function i16(b, o) { const n = u16(b, o); return n & 0x8000 ? n - 0x10000 : n }
function i32(b, o) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3] }

const HEADER = 0x00, BGNLIB = 0x01, UNITS = 0x03, ENDLIB = 0x04, BGNSTR = 0x05, STRNAME = 0x06, ENDSTR = 0x07
const BOUNDARY = 0x08, PATH = 0x09, SREF = 0x0A, AREF = 0x0B, TEXT = 0x0C
const LAYER = 0x0D, DATATYPE = 0x0E, WIDTH = 0x0F, XY = 0x10, ENDEL = 0x11, SNAME = 0x12
const COLROW = 0x13, TEXTTYPE = 0x16, STRING = 0x19, STRANS = 0x1A, MAG = 0x1B, ANGLE = 0x1C, BOX = 0x2D

function cstr(payload) {
  let s = ''
  for (let i = 0; i < payload.length; i++) {
    const c = payload[i]
    if (!c) break
    s += String.fromCharCode(c)
  }
  return s
}

function matOf(el) {
  const m = el.mag || 1
  const ang = (el.ang || 0) * Math.PI / 180
  const cos = Math.cos(ang), sin = Math.sin(ang)
  const ry = el.ref ? -1 : 1
  return {a: cos * m, b: -sin * m * ry, c: sin * m, d: cos * m * ry, e: el.x || 0, f: el.y || 0}
}
function compose(p, q) {
  return {
    a: p.a * q.a + p.b * q.c, b: p.a * q.b + p.b * q.d,
    c: p.c * q.a + p.d * q.c, d: p.c * q.b + p.d * q.d,
    e: p.a * q.e + p.b * q.f + p.e, f: p.c * q.e + p.d * q.f + p.f,
  }
}
const IDENT = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}

export function parseGds(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const structs = []
  let cur = null
  let el = null
  let metersPerDb = 1e-9
  const ensure = () => {
    if (!el) el = {t: '', layer: 0, dt: 0, xy: [], width: 0, name: '', ref: false, mag: 1, ang: 0, cols: 1, rows: 1, str: ''}
    return el
  }
  for (let i = 0; i + 4 <= b.length;) {
    const len = u16(b, i)
    if (len < 4) break
    const rt = b[i + 2], dt = b[i + 3]
    const p = i + 4, n = len - 4
    if (rt === HEADER || rt === BGNLIB || rt === ENDLIB) { /* bookkeeping */ }
    else if (rt === UNITS && n >= 16) metersPerDb = gdsReal(b, p + 8) || metersPerDb
    else if (rt === BGNSTR) { cur = {name: '', els: []}; structs.push(cur); el = null }
    else if (rt === STRNAME && cur) cur.name = cstr(b.subarray(p, p + n))
    else if (rt === ENDSTR) { cur = null; el = null }
    else if (rt === BOUNDARY || rt === PATH || rt === SREF || rt === AREF || rt === TEXT || rt === BOX) {
      el = ensure()
      el.t = rt === BOUNDARY || rt === BOX ? 'b' : rt === PATH ? 'p' : rt === SREF ? 's' : rt === AREF ? 'a' : 't'
      if (cur) cur.els.push(el)
    } else if (rt === LAYER) ensure().layer = i16(b, p)
    else if (rt === DATATYPE || rt === TEXTTYPE) ensure().dt = i16(b, p)
    else if (rt === WIDTH && n >= 4) ensure().width = i32(b, p)
    else if (rt === XY) {
      const e = ensure()
      for (let k = 0; k + 8 <= n; k += 8) e.xy.push(i32(b, p + k), i32(b, p + k + 4))
    } else if (rt === SNAME) ensure().name = cstr(b.subarray(p, p + n))
    else if (rt === COLROW && n >= 4) { const e = ensure(); e.cols = i16(b, p); e.rows = i16(b, p + 2) }
    else if (rt === STRANS && n >= 2) ensure().ref = (u16(b, p) & 0x8000) !== 0
    else if (rt === MAG && n >= 8) ensure().mag = gdsReal(b, p) || 1
    else if (rt === ANGLE && n >= 8) ensure().ang = gdsReal(b, p) || 0
    else if (rt === STRING) ensure().str = cstr(b.subarray(p, p + n))
    else if (rt === ENDEL) el = null
    i += len
  }
  return {structs, metersPerDb}
}

export function gdsToDrawing(bytes, name = 'chip.gds', {budget = 70000} = {}) {
  const {structs, metersPerDb} = parseGds(bytes)
  const byName = new Map(structs.map(s => [s.name, s]))
  const referenced = new Set()
  for (const s of structs) for (const el of s.els) if ((el.t === 's' || el.t === 'a') && el.name) referenced.add(el.name)
  const roots = structs.filter(s => s.name && !referenced.has(s.name))
  const base = String(name || '').toLowerCase().replace(/\.[^.]+$/, '')
  const named = structs.find(s => s.name && (base.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(base)))
  const top = named || roots[roots.length - 1] || structs[structs.length - 1]
  const scale = (metersPerDb || 1e-9) * 1e6
  const buckets = new Map()
  let left = budget
  const seen = new Map()

  function pushPoly(layer, pts, closed, width) {
    if (left <= 0 || pts.length < 4) return
    const count = seen.get(layer) || 0
    if (count > budget / 3) return
    seen.set(layer, count + 1)
    left--
    const scaled = new Float32Array(pts.length)
    for (let i = 0; i < pts.length; i++) scaled[i] = pts[i] * scale
    bucketAdd(buckets, 'layout', 'L' + layer, scaled, {closed, width: width ? Math.abs(width) * scale : 0})
  }

  function flatten(struct, m, depth) {
    if (!struct || depth > 16 || left <= 0) return
    for (const el of struct.els) {
      if (left <= 0) return
      if (el.t === 'b' || el.t === 'p') {
        const out = new Array(el.xy.length)
        for (let i = 0; i < el.xy.length; i += 2) {
          const x = el.xy[i], y = el.xy[i + 1]
          out[i] = m.a * x + m.b * y + m.e
          out[i + 1] = m.c * x + m.d * y + m.f
        }
        pushPoly(el.layer, out, el.t === 'b', el.t === 'p' ? el.width : 0)
      } else if (el.t === 's' || el.t === 'a') {
        const child = byName.get(el.name)
        if (!child) continue
        const xf = matOf({mag: el.mag, ang: el.ang, ref: el.ref, x: el.xy[0] || 0, y: el.xy[1] || 0})
        if (el.t === 's') flatten(child, compose(m, xf), depth + 1)
        else {
          const cols = Math.max(1, el.cols | 0), rows = Math.max(1, el.rows | 0)
          const x1 = el.xy[0] || 0, y1 = el.xy[1] || 0
          const x2 = el.xy[2] != null ? el.xy[2] : x1, y2 = el.xy[3] != null ? el.xy[3] : y1
          const x3 = el.xy[4] != null ? el.xy[4] : x1, y3 = el.xy[5] != null ? el.xy[5] : y1
          const cdx = (x2 - x1) / cols, cdy = (y2 - y1) / cols
          const rdx = (x3 - x1) / rows, rdy = (y3 - y1) / rows
          const cap = Math.min(cols * rows, 4000)
          let n = 0
          for (let r = 0; r < rows && n < cap && left > 0; r++) {
            for (let c = 0; c < cols && n < cap && left > 0; c++, n++) {
              const xfA = matOf({mag: el.mag, ang: el.ang, ref: el.ref, x: x1 + c * cdx + r * rdx, y: y1 + c * cdy + r * rdy})
              flatten(child, compose(m, xfA), depth + 1)
            }
          }
        }
      }
    }
  }
  if (top) flatten(top, IDENT, 0)
  const drawing = finishDrawing((name || 'chip').replace(/\.[^.]+$/, ''), 'um', buckets)
  drawing.meta = {dbToUm: scale, structures: structs.length}
  return drawing
}

export async function loadGds(input, name) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  return gdsToDrawing(bytes, name || 'chip.gds')
}
