// KiCad 6+ schematic (.kicad_sch) reader. Wires, symbol bodies, pins, labels
// and the graphics stored in lib_symbols become polylines.
import {arc3, circle, cubic, bucketAdd, finishDrawing} from './geom.js'
import {textPolylines} from './font.js'

export function parseSexp(s) {
  let i = 0
  const n = s.length
  const skip = () => { while (i < n && /\s/.test(s[i])) i++ }
  function read() {
    skip()
    if (i >= n) return ''
    if (s[i] === '(') {
      i++
      const a = []
      while (true) {
        skip()
        if (i >= n || s[i] === ')') { i++; break }
        a.push(read())
      }
      return a
    }
    if (s[i] === '"') {
      i++
      let o = ''
      while (i < n && s[i] !== '"') {
        if (s[i] === '\\') { i++; o += s[i] || '' ; i++ }
        else o += s[i++]
      }
      if (s[i] === '"') i++
      return o
    }
    let o = ''
    while (i < n && s[i] !== '(' && s[i] !== ')' && !/\s/.test(s[i])) o += s[i++]
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(o)) return Number(o)
    return o
  }
  skip()
  return read()
}

const isList = v => Array.isArray(v)
function find(node, key) {
  if (!isList(node)) return null
  for (const c of node) if (isList(c) && c[0] === key) return c
  return null
}
function atOf(node) {
  const a = find(node, 'at')
  if (!a) return null
  return {x: +a[1] || 0, y: +a[2] || 0, ang: a.length > 3 ? +a[3] || 0 : 0}
}
function hidden(node) {
  if (!isList(node)) return false
  for (const c of node) {
    if (c === 'hide') return true
    if (isList(c) && hidden(c)) return true
  }
  return false
}
function unitOf(name) {
  const m = String(name).match(/_(\d+)_(\d+)$/)
  return m ? {unit: +m[1], style: +m[2]} : null
}

function transformOf(inst) {
  const at = atOf(inst) || {x: 0, y: 0, ang: 0}
  const mir = find(inst, 'mirror')
  const axis = mir ? String(mir[1]) : ''
  const rad = at.ang * Math.PI / 180
  const c = Math.cos(rad), s = Math.sin(rad)
  return (x, y) => {
    if (axis === 'y') x = -x
    else if (axis === 'x') y = -y
    return [at.x + x * c - y * s, at.y + x * s + y * c]
  }
}

function addText(buckets, str, x, y, size, ang, align) {
  for (const pl of textPolylines(str, x, y, size || 1.27, ang || 0, align || 'center')) {
    bucketAdd(buckets, 'text', 'Labels', pl)
  }
}

function graphics(node, tf, buckets, kind, lname) {
  if (!isList(node)) return
  for (const n of node) {
    if (!isList(n)) continue
    const k = n[0]
    if (k === 'polyline') {
      const pts = find(n, 'pts')
      const p = []
      if (pts) for (const xy of pts) if (isList(xy) && xy[0] === 'xy') {
        const w = tf(+xy[1], +xy[2]); p.push(w[0], w[1])
      }
      bucketAdd(buckets, kind, lname, p)
    } else if (k === 'rectangle') {
      const st = find(n, 'start'), en = find(n, 'end')
      if (!st || !en) continue
      const a = tf(+st[1], +st[2]), b = tf(+en[1], +st[2]), c = tf(+en[1], +en[2]), d = tf(+st[1], +en[2])
      bucketAdd(buckets, kind, lname, [a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]], {closed: true})
    } else if (k === 'circle') {
      const ce = find(n, 'center'), r = find(n, 'radius')
      if (!ce || !r) continue
      const raw = circle(+ce[1], +ce[2], +r[1], 40)
      const p = []
      for (let i = 0; i < raw.length; i += 2) { const w = tf(raw[i], raw[i + 1]); p.push(w[0], w[1]) }
      bucketAdd(buckets, kind, lname, p, {closed: true})
    } else if (k === 'arc') {
      const st = find(n, 'start'), mid = find(n, 'mid'), en = find(n, 'end')
      if (!st || !mid || !en) continue
      const raw = arc3(+st[1], +st[2], +mid[1], +mid[2], +en[1], +en[2])
      const p = []
      for (let i = 0; i < raw.length; i += 2) { const w = tf(raw[i], raw[i + 1]); p.push(w[0], w[1]) }
      bucketAdd(buckets, kind, lname, p)
    } else if (k === 'bezier' || k === 'bezier_curve') {
      const pts = find(n, 'pts')
      const raw = []
      if (pts) for (const xy of pts) if (isList(xy) && xy[0] === 'xy') raw.push(+xy[1], +xy[2])
      const curve = raw.length >= 8 ? cubic(raw) : raw
      const p = []
      for (let i = 0; i < curve.length; i += 2) { const w = tf(curve[i], curve[i + 1]); p.push(w[0], w[1]) }
      bucketAdd(buckets, kind, lname, p)
    } else if (k === 'pin') {
      if (n.includes('hide')) continue
      const at = atOf(n), len = find(n, 'length')
      if (!at || !len) continue
      const L = +len[1] || 0
      const rad = at.ang * Math.PI / 180
      const a = tf(at.x, at.y)
      const b = tf(at.x + Math.cos(rad) * L, at.y + Math.sin(rad) * L)
      bucketAdd(buckets, kind, lname, [a[0], a[1], b[0], b[1]])
    } else if (k === 'symbol') graphics(n, tf, buckets, kind, lname)
  }
}

function symbolBucket(libId) {
  if (libId.startsWith('power:')) return 'Power'
  let h = 0
  for (let i = 0; i < libId.length; i++) h = (h * 33 + libId.charCodeAt(i)) >>> 0
  return 'Symbols ' + (h % 3 + 1)
}

export function kicadSchToDrawing(text, name = 'schematic') {
  const root = parseSexp(text)
  if (!isList(root) || root[0] !== 'kicad_sch') throw new Error('Not a KiCad schematic')
  const libs = new Map()
  const libRoot = find(root, 'lib_symbols')
  if (libRoot) for (const s of libRoot) if (isList(s) && s[0] === 'symbol' && typeof s[1] === 'string') libs.set(s[1], s)
  const buckets = new Map()

  for (const node of root) {
    if (!isList(node)) continue
    const k = node[0]
    if (k === 'wire' || k === 'bus') {
      const pts = find(node, 'pts')
      const p = []
      if (pts) for (const xy of pts) if (isList(xy) && xy[0] === 'xy') p.push(+xy[1], +xy[2])
      bucketAdd(buckets, k === 'bus' ? 'bus' : 'wire', k === 'bus' ? 'Buses' : 'Wires', p)
    } else if (k === 'junction') {
      const at = atOf(node)
      if (!at) continue
      const d = find(node, 'diameter')
      const r = Math.max(0.22, ((d && +d[1]) || 0) / 2 || 0.28)
      bucketAdd(buckets, 'junction', 'Junctions', circle(at.x, at.y, r, 10), {closed: true, fill: true})
    } else if (k === 'polyline' || k === 'rectangle' || k === 'circle' || k === 'arc' || k === 'bezier') {
      graphics([node], (x, y) => [x, y], buckets, 'graphic', 'Sheet')
    } else if (k === 'text' || k === 'label' || k === 'global_label' || k === 'hierarchical_label') {
      const at = atOf(node) || {x: 0, y: 0, ang: 0}
      const effects = find(node, 'effects')
      const font = effects && find(effects, 'font')
      const size = font && find(font, 'size')
      const justify = effects && find(effects, 'justify')
      const align = justify && justify.includes('left') ? 'left' : justify && justify.includes('right') ? 'right' : 'center'
      addText(buckets, node[1], at.x, at.y, size ? +size[1] : 1.27, at.ang, align)
    } else if (k === 'no_connect') {
      const at = atOf(node)
      if (!at) continue
      const s = 0.7
      bucketAdd(buckets, 'graphic', 'No connect', [at.x - s, at.y - s, at.x + s, at.y + s])
      bucketAdd(buckets, 'graphic', 'No connect', [at.x - s, at.y + s, at.x + s, at.y - s])
    } else if (k === 'bus_entry') {
      const at = atOf(node), size = find(node, 'size')
      if (!at || !size) continue
      bucketAdd(buckets, 'bus', 'Buses', [at.x, at.y, at.x + (+size[1] || 0), at.y + (+size[2] || 0)])
    } else if (k === 'sheet') {
      const at = atOf(node), size = find(node, 'size')
      if (at && size) {
        const w = +size[1] || 0, h = +size[2] || 0
        bucketAdd(buckets, 'outline', 'Sheets', [at.x, at.y, at.x + w, at.y, at.x + w, at.y - h, at.x, at.y - h], {closed: true})
      }
      for (const p of node) if (isList(p) && p[0] === 'property') {
        const atp = atOf(p)
        if (!atp) continue
        addText(buckets, p[2], atp.x, atp.y, 1.27, atp.ang, 'left')
      }
    } else if (k === 'symbol' && isList(node[1])) {
      const libId = String((find(node, 'lib_id') || [])[1] || '')
      const unitN = +((find(node, 'unit') || [])[1] ?? 1) || 1
      const styleN = +((find(node, 'body_style') || find(node, 'convert') || [])[1] ?? 1) || 1
      const lib = libs.get(libId)
      const tf = transformOf(node)
      const lname = symbolBucket(libId)
      if (lib) {
        const subs = lib.filter(n => isList(n) && n[0] === 'symbol' && typeof n[1] === 'string')
        if (!subs.length) graphics(lib, tf, buckets, 'symbol', lname)
        else for (const sub of subs) {
          const u = unitOf(sub[1])
          if (!u || (u.style === styleN && (u.unit === 0 || u.unit === unitN))) graphics(sub, tf, buckets, 'symbol', lname)
        }
      }
      for (const p of node) {
        if (!isList(p) || p[0] !== 'property') continue
        if (p[1] !== 'Reference' && p[1] !== 'Value') continue
        const effects = find(p, 'effects')
        if (hidden(effects)) continue
        const at = atOf(p)
        if (!at) continue
        const font = effects && find(effects, 'font')
        const size = font && find(font, 'size')
        const justify = effects && find(effects, 'justify')
        const align = justify && justify.includes('left') ? 'left' : justify && justify.includes('right') ? 'right' : 'center'
        addText(buckets, p[2], at.x, at.y, size ? +size[1] : 1.27, at.ang, align)
      }
    }
  }
  const drawing = finishDrawing(String(name || 'schematic').replace(/\.[^.]+$/, ''), 'mm', buckets)
  // Pin endpoints in symbol-local space, transformed, for tests.
  drawing.meta = {pinPoints: pinPoints(root, libs)}
  return drawing
}

function pinPoints(root, libs) {
  const pts = []
  for (const node of root) {
    if (!isList(node) || node[0] !== 'symbol' || !isList(node[1])) continue
    const libId = String((find(node, 'lib_id') || [])[1] || '')
    const lib = libs.get(libId)
    if (!lib) continue
    const unitN = +((find(node, 'unit') || [])[1] ?? 1) || 1
    const styleN = +((find(node, 'body_style') || find(node, 'convert') || [])[1] ?? 1) || 1
    const tf = transformOf(node)
    const subs = lib.filter(n => isList(n) && n[0] === 'symbol')
    const consider = subs.length ? subs : [lib]
    for (const sub of consider) {
      const u = typeof sub[1] === 'string' ? unitOf(sub[1]) : null
      if (u && !(u.style === styleN && (u.unit === 0 || u.unit === unitN))) continue
      for (const n of sub) if (isList(n) && n[0] === 'pin' && !n.includes('hide')) {
        const at = atOf(n)
        if (!at) continue
        const w = tf(at.x, at.y)
        pts.push(w)
      }
    }
  }
  return pts
}

export function wireEndpoints(text) {
  const root = typeof text === 'string' ? parseSexp(text) : text
  const pts = []
  for (const node of root) {
    if (!isList(node) || (node[0] !== 'wire' && node[0] !== 'bus')) continue
    const p = find(node, 'pts')
    if (!p) continue
    const xy = p.filter(n => isList(n) && n[0] === 'xy')
    if (xy[0]) pts.push([+xy[0][1], +xy[0][2]])
    if (xy.length > 1) { const e = xy[xy.length - 1]; pts.push([+e[1], +e[2]]) }
  }
  return pts
}

export async function loadKicadSch(input, name) {
  const text = typeof input === 'string' ? input : new TextDecoder().decode(input)
  const d = kicadSchToDrawing(text, name || 'schematic.kicad_sch')
  delete d.meta
  return d
}
