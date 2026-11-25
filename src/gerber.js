// =====================================================================================
//  GERBER LOADER — unzip, identify layer types, parse (RS-274X / Excellon), plot,
//  rasterise each layer into its own mask channel, and build per-net "signal" fields.
// =====================================================================================
import {unzipSync, strFromU8} from 'fflate'
import {identifyLayers} from '@tracespace/identify-layers'
import {createParser} from '@tracespace/parser'
import {plot} from '@tracespace/plotter'

export const LAYER_TYPES = [
  'top-copper', 'inner-copper', 'bottom-copper', 'top-silk', 'bottom-silk',
  'top-mask', 'bottom-mask', 'top-paste', 'bottom-paste', 'drill', 'outline', 'ignore',
]

const SKIP_EXT = /\.(pdf|png|jpe?g|gif|svg|zip|gbrjob|kicad_\w+|pro|sch|brd|lib|step|stp|wrl|csv|xlsx?|md|htm|html|json|rpt|pos|bom|ipc|net|dsn|ses|xml|lst|log|reg)$/i
const AUDIO_EXT = /\.(mp3|wav|flac|ogg|oga|m4a|aac|opus|webm|aif|aiff|mp4)$/i
export const isAudioFile = f => (f.type && f.type.startsWith('audio/')) || AUDIO_EXT.test(f.name)

function looksText(u8) {
  const n = Math.min(u8.length, 2048); let bad = 0
  for (let i = 0; i < n; i++) { const c = u8[i]; if (c === 0) return false; if (c < 9 || (c > 13 && c < 32)) bad++ }
  return bad < n * 0.02
}
const baseName = p => p.split(/[\\/]/).pop()

/** Expand a list of {name, bytes:Uint8Array} (zips are unpacked recursively) into text files. */
export function expandFiles(list) {
  const out = []
  for (const {name, bytes} of list) {
    if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03)) {
      let entries
      try { entries = unzipSync(bytes) } catch (e) { console.warn('bad zip', name, e); continue }
      out.push(...expandFiles(Object.entries(entries)
        .filter(([p, b]) => !p.endsWith('/') && !/__MACOSX|(^|\/)\./.test(p) && b.length)
        .map(([p, b]) => ({name: p, bytes: b}))))
      continue
    }
    const bn = baseName(name)
    if (SKIP_EXT.test(bn) || /readme|license|licence|copying/i.test(bn) || !looksText(bytes)) continue
    out.push({name: bn, text: strFromU8(bytes)})
  }
  return out
}

export async function readDomFiles(fileList) {
  const list = []
  for (const f of fileList) list.push({name: f.webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer())})
  return expandFiles(list)
}

// ---- identification: X2 attributes in the file > Excellon sniffing > filename heuristics (tracespace) ----
function fromX2(text) {
  const m = text.match(/TF\.FileFunction,([^*\r\n]+)/)
  if (!m) return null
  const p = m[1].split(',').map(s => s.trim())
  const k = p[0].toLowerCase(), side = (p[p.length - 1] || '').toLowerCase()
  if (k === 'copper') {
    const L = parseInt((p[1] || '').replace(/^L/i, '')) || 0
    if (/top/.test(side)) return {type: 'top-copper', order: L}
    if (/bot/.test(side)) return {type: 'bottom-copper', order: L}
    return {type: 'inner-copper', order: L}
  }
  const s = /top/.test(p[1] || side) ? 'top' : /bot/.test(p[1] || side) ? 'bottom' : null
  if (k === 'soldermask') return {type: (s || 'top') + '-mask'}
  if (k === 'legend') return {type: (s || 'top') + '-silk'}
  if (k === 'paste') return {type: (s || 'top') + '-paste'}
  if (k === 'profile') return {type: 'outline'}
  if (/plated|nonplated|mixedplating/.test(k)) return {type: 'drill'}
  return {type: 'ignore'}
}
const isExcellon = t => /^\s*M48\b/m.test(t.slice(0, 4000)) || (/^T\d+C[\d.]+/m.test(t) && /^M30/m.test(t))
function innerOrder(name) {
  const m = name.match(/In(\d+)[._-]?Cu/i) || name.match(/[._-]In(\d+)/i) || name.match(/\.g(?:p)?(\d+)$/i) ||
            name.match(/\.(?:gl|l)(\d+)$/i) || name.match(/(?:layer|lyr|_l)(\d+)/i)
  return m ? parseInt(m[1]) : 50
}

export function identify(files, overrides = {}) {
  const tsId = identifyLayers(files.map(f => f.name))
  const res = files.map(f => {
    let id = null
    if (overrides[f.name]) id = {type: overrides[f.name], manual: true}
    if (!id) id = fromX2(f.text)
    if (!id && isExcellon(f.text)) id = {type: 'drill'}
    if (!id) {
      const t = tsId[f.name] || {}
      const map = {copper: s => s === 'top' ? 'top-copper' : s === 'bottom' ? 'bottom-copper' : 'inner-copper',
        soldermask: s => (s === 'bottom' ? 'bottom' : 'top') + '-mask', silkscreen: s => (s === 'bottom' ? 'bottom' : 'top') + '-silk',
        solderpaste: s => (s === 'bottom' ? 'bottom' : 'top') + '-paste', drill: () => 'drill', outline: () => 'outline'}
      id = {type: map[t.type] ? map[t.type](t.side) : (/%FS|^G04|^%MO/m.test(f.text) ? 'ignore' : 'ignore')}
    }
    if (id.type === 'inner-copper' && !id.order) id.order = innerOrder(f.name)
    return {name: f.name, text: f.text, type: id.type, order: id.order || 0, manual: !!id.manual}
  })
  return res
}

// ---- parse + plot ----
function plotLayer(text) {
  const tree = createParser().feed(text).result()
  const img = plot(tree)
  const k = img.units === 'in' ? 25.4 : 1
  return {img, k}
}

function boundsOf(p) {
  const s = p.img.size
  if (!s || s.length < 4 || !isFinite(s[0])) return null
  return [s[0] * p.k, s[1] * p.k, s[2] * p.k, s[3] * p.k]
}

// ---- canvas rasteriser for the plotter's image tree ----
function pathSegs(ctx, segs, k) {
  let px = NaN, py = NaN
  for (const s of segs) {
    const sx = s.start[0] * k, sy = s.start[1] * k
    if (Math.abs(sx - px) > 1e-6 || Math.abs(sy - py) > 1e-6) ctx.moveTo(sx, sy)
    if (s.type === 'line') ctx.lineTo(s.end[0] * k, s.end[1] * k)
    else {
      const a0 = s.start[2], a1 = s.end[2]
      const sweep = a1 - a0
      if (Math.abs(Math.abs(sweep) - Math.PI * 2) < 1e-9) ctx.arc(s.center[0] * k, s.center[1] * k, s.radius * k, a0, a0 + sweep, sweep < 0)
      else ctx.arc(s.center[0] * k, s.center[1] * k, s.radius * k, a0, a1, sweep < 0)
    }
    px = s.end[0] * k; py = s.end[1] * k
  }
}
function shapePath(ctx, sh, k) {
  switch (sh.type) {
    case 'circle': ctx.moveTo((sh.cx + sh.r) * k, sh.cy * k); ctx.arc(sh.cx * k, sh.cy * k, sh.r * k, 0, Math.PI * 2); break
    case 'rectangle':
      if (sh.r && ctx.roundRect) ctx.roundRect(sh.x * k, sh.y * k, sh.xSize * k, sh.ySize * k, sh.r * k)
      else ctx.rect(sh.x * k, sh.y * k, sh.xSize * k, sh.ySize * k)
      break
    case 'polygon': sh.points.forEach(([x, y], i) => i ? ctx.lineTo(x * k, y * k) : ctx.moveTo(x * k, y * k)); ctx.closePath(); break
    case 'outline': pathSegs(ctx, sh.segments, k); ctx.closePath(); break
  }
}
function drawShape(ctx, sh, k, style) {
  if (sh.type === 'layeredShape') {
    for (const s of sh.shapes) {
      const prev = ctx.globalCompositeOperation
      if (s.erase) ctx.globalCompositeOperation = 'destination-out'
      ctx.beginPath(); shapePath(ctx, s, k); ctx.fill('evenodd')
      ctx.globalCompositeOperation = prev
    }
    return
  }
  ctx.beginPath(); shapePath(ctx, sh, k)
  if (style === 'ring') { ctx.fill('evenodd') } else ctx.fill('evenodd')
}

/**
 * Draw a plotted layer onto ctx in board millimetres. `what` selects graphics:
 *  tracks (strokes), pads (flashes), pourFill (regions filled), pourEdge (region contours), all.
 */
function drawLayer(ctx, p, what, px) {
  const {img, k} = p
  const hair = 1.2 / px
  for (const n of img.children) {
    if (n.type === 'imagePath') {
      if (what !== 'tracks' && what !== 'all') continue
      ctx.lineWidth = Math.max(n.width * k, hair); ctx.beginPath(); pathSegs(ctx, n.segments, k); ctx.stroke()
    } else if (n.type === 'imageShape') {
      if (what !== 'pads' && what !== 'all') continue
      drawShape(ctx, n.shape, k)
    } else if (n.type === 'imageRegion') {
      if (what === 'pourFill' || what === 'all') { ctx.beginPath(); pathSegs(ctx, n.segments, k); ctx.closePath(); ctx.fill('evenodd') }
      else if (what === 'pourEdge') { ctx.lineWidth = Math.max(0.14, 2.2 / px); ctx.beginPath(); pathSegs(ctx, n.segments, k); ctx.closePath(); ctx.stroke() }
    }
  }
}

function mkCanvas(w, h) {
  let c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : null
  let ctx = c && c.getContext('2d')
  if (!ctx) { c = Object.assign(document.createElement('canvas'), {width: w, height: h}); ctx = c.getContext('2d') }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h)
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.globalCompositeOperation = 'lighter'
  return {c, ctx}
}
const CH = ['#ff0000', '#00ff00', '#0000ff']

const tick = () => new Promise(r => setTimeout(r, 0))

/**
 * Turn identified layers into GPU-ready rasters.
 * Returns {W, H, aspect, widthMm, heightMm, canvases:[C0..C4], fields:{F, N, fw, fh}, info}
 *   C0 rgb = top tracks, top pads, top pour contours
 *   C1 rgb = bottom tracks, bottom pads, bottom pour contours
 *   C2 rgb = inner copper groups (up to 3; extra inner layers are merged)
 *   C3 rgb = top silk, bottom silk, drills
 *   C4 rgb = outline, top pour fill, inner pour fill
 */
export async function prepareBoard(layers, opts = {}, onProgress = () => {}) {
  const res = opts.res || 3072
  const used = layers.filter(l => l.type !== 'ignore')
  const plotted = []
  for (const [i, l] of used.entries()) {
    onProgress(`parsing ${l.name}`, i / used.length * .5)
    await tick()
    try { plotted.push({...l, p: plotLayer(l.text)}) } catch (e) { console.warn('Could not parse', l.name, e) }
  }
  const get = t => plotted.filter(l => l.type === t)
  // board bounds: outline if present, else union of copper
  let bb = null
  const uni = (a, b) => a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b
  for (const l of get('outline')) { const b = boundsOf(l.p); if (b) bb = uni(bb, b) }
  if (!bb || (bb[2] - bb[0]) < 2) { bb = null; for (const l of plotted.filter(l => /copper/.test(l.type))) { const b = boundsOf(l.p); if (b) bb = uni(bb, b) } }
  if (!bb) for (const l of plotted) { const b = boundsOf(l.p); if (b) bb = uni(bb, b) }
  if (!bb) throw new Error('No drawable Gerber layers found')
  const m = Math.max(bb[2] - bb[0], bb[3] - bb[1]) * 0.025
  bb = [bb[0] - m, bb[1] - m, bb[2] + m, bb[3] + m]
  const wMm = bb[2] - bb[0], hMm = bb[3] - bb[1]
  const W = wMm >= hMm ? res : Math.round(res * wMm / hMm), H = wMm >= hMm ? Math.round(res * hMm / wMm) : res
  const px = W / wMm
  const setT = (ctx, s) => ctx.setTransform(s, 0, 0, -s, -bb[0] * s, bb[3] * s)

  onProgress('rasterising layers', .55); await tick()
  const inner = get('inner-copper').sort((a, b) => a.order - b.order)
  const groups = [[], [], []]
  inner.forEach((l, i) => groups[Math.min(2, Math.floor(i * Math.min(3, inner.length) / Math.max(1, inner.length)))].push(l))
  const canv = []
  const paint = (ctx, ch, list, what, s = px) => { ctx.fillStyle = ctx.strokeStyle = CH[ch]; for (const l of list) drawLayer(ctx, l.p, what, s) }
  {
    const {c, ctx} = mkCanvas(W, H); setT(ctx, px)
    paint(ctx, 0, get('top-copper'), 'tracks'); paint(ctx, 1, get('top-copper'), 'pads'); paint(ctx, 2, get('top-copper'), 'pourEdge'); canv.push(c)
  }
  {
    const {c, ctx} = mkCanvas(W, H); setT(ctx, px)
    paint(ctx, 0, get('bottom-copper'), 'tracks'); paint(ctx, 1, get('bottom-copper'), 'pads'); paint(ctx, 2, get('bottom-copper'), 'pourEdge'); canv.push(c)
  }
  await tick(); onProgress('rasterising inner layers', .65)
  {
    const {c, ctx} = mkCanvas(W, H); setT(ctx, px)
    groups.forEach((g, i) => { paint(ctx, i, g, 'tracks'); paint(ctx, i, g, 'pads'); paint(ctx, i, g, 'pourEdge') }); canv.push(c)
  }
  {
    const {c, ctx} = mkCanvas(W, H); setT(ctx, px)
    paint(ctx, 0, get('top-silk'), 'all'); paint(ctx, 1, get('bottom-silk'), 'all'); paint(ctx, 2, get('drill'), 'all'); canv.push(c)
  }
  {
    const {c, ctx} = mkCanvas(W, H); setT(ctx, px)
    ctx.fillStyle = ctx.strokeStyle = CH[0]
    for (const l of get('outline')) { const sc = l.p.k; for (const n of l.p.img.children) { ctx.lineWidth = Math.max(0.25, 2.5 / px);
      if (n.segments) { ctx.beginPath(); pathSegs(ctx, n.segments, sc); ctx.stroke() } else if (n.shape) drawShape(ctx, n.shape, sc) } }
    paint(ctx, 1, get('top-copper'), 'pourFill'); paint(ctx, 2, inner, 'pourFill'); canv.push(c)
  }

  // ---- signal fields at reduced resolution: per-layer connected components (≈ nets) + geodesic distance along copper ----
  onProgress('tracing nets', .75); await tick()
  const fs = Math.min(1, 1600 / Math.max(W, H)), fw = Math.max(2, Math.round(W * fs)), fh = Math.max(2, Math.round(H * fs))
  const {c: fc, ctx: fctx} = mkCanvas(fw, fh); setT(fctx, px * fs)
  paint(fctx, 0, get('top-copper'), 'tracks', px * fs); paint(fctx, 0, get('top-copper'), 'pads', px * fs)
  paint(fctx, 1, get('bottom-copper'), 'tracks', px * fs); paint(fctx, 1, get('bottom-copper'), 'pads', px * fs)
  paint(fctx, 2, inner, 'tracks', px * fs); paint(fctx, 2, inner, 'pads', px * fs)
  const pix = fctx.getImageData(0, 0, fw, fh).data
  // coarse copper-density grid: lets the camera seek out the busiest routing
  const gw = 24, gh = Math.max(4, Math.round(24 * fh / fw)), dens = new Float32Array(gw * gh)
  for (let y = 0; y < fh; y += 2) for (let x = 0; x < fw; x += 2) { const i = (y * fw + x) * 4
    if (pix[i] > 110 || pix[i + 1] > 110) dens[Math.min(gh - 1, y * gh / fh | 0) * gw + Math.min(gw - 1, x * gw / fw | 0)]++ }
  { let mx = 0; for (const v of dens) mx = Math.max(mx, v); if (mx) for (let i = 0; i < dens.length; i++) dens[i] /= mx }
  const periodPx = Math.max(12, (opts.pulsePeriodMm || 7) * px * fs)
  const F = new Uint8Array(fw * fh * 4), N = new Uint8Array(fw * fh * 4)
  let nets = 0
  for (let ch = 0; ch < 3; ch++) {
    const {dist, comp, count} = geodesic(pix, ch, fw, fh)
    nets += count
    for (let i = 0; i < fw * fh; i++) {
      const a = dist[i] / periodPx * Math.PI * 2
      if (ch < 2) { F[i * 4 + ch * 2] = (Math.sin(a) * .5 + .5) * 255; F[i * 4 + ch * 2 + 1] = (Math.cos(a) * .5 + .5) * 255 }
      else N[i * 4 + 3] = ((dist[i] / periodPx) % 1) * 255
      N[i * 4 + ch] = comp[i] * 255
    }
    await tick()
  }
  onProgress('ready', 1)
  const info = {
    copper: get('top-copper').length + get('bottom-copper').length + inner.length,
    inner: inner.length, nets, widthMm: wMm, heightMm: hMm, density: {gw, gh, data: dens},
    layers: layers.map(l => ({name: l.name, type: l.type, order: l.order, manual: l.manual})),
  }
  const drawing = {
    kind: 'pcb',
    bounds: bb.slice(),
    layers: plotted.map(l => ({name: l.name, role: l.type, polylines: polylinesOf(l.p)})),
  }
  return {W, H, aspect: W / H, canvases: canv, fields: {F, N, fw, fh}, info, drawing}
}

// Flat polylines in millimetres. Arcs are sampled. This is the drawing contract other
// loaders share; the PCB raster above is the fast path for this loader.
function polylinesOf(p) {
  const out = []
  const {img, k} = p
  if (!img || !img.children) return out
  const pushArc = (pts, s) => {
    const a0 = s.start[2], a1 = s.end[2]
    const steps = Math.max(4, Math.min(16, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 8))))
    for (let i = 1; i <= steps; i++) {
      const a = a0 + (a1 - a0) * (i / steps)
      pts.push((s.center[0] + Math.cos(a) * s.radius) * k, (s.center[1] + Math.sin(a) * s.radius) * k)
    }
  }
  for (const n of img.children) {
    if ((n.type === 'imagePath' || n.type === 'imageRegion') && n.segments && n.segments.length) {
      const pts = []
      for (const s of n.segments) {
        if (!pts.length) pts.push(s.start[0] * k, s.start[1] * k)
        if (s.type === 'line') pts.push(s.end[0] * k, s.end[1] * k)
        else pushArc(pts, s)
      }
      if (pts.length >= 4) out.push({pts, width: Math.max(0, (n.width || 0.1) * k), fill: n.type === 'imageRegion'})
    } else if (n.type === 'imageShape' && n.shape && n.shape.type === 'circle') {
      const sh = n.shape
      const pts = []
      const steps = 10
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2
        pts.push((sh.cx + Math.cos(a) * sh.r) * k, (sh.cy + Math.sin(a) * sh.r) * k)
      }
      out.push({pts, width: Math.max(0.05, sh.r * 2 * k), fill: true})
    }
  }
  return out
}

const hashf = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
function geodesic(pix, ch, W, H) {
  const N = W * H, mask = new Uint8Array(N)
  for (let i = 0; i < N; i++) mask[i] = pix[i * 4 + ch] > 110 ? 1 : 0
  const dist = new Float32Array(N).fill(-1), comp = new Float32Array(N), q = new Int32Array(N)
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], DC = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414]
  let count = 0
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    const s = y * W + x; if (!mask[s] || dist[s] >= 0) continue
    const id = 0.08 + 0.92 * hashf(++count * 1.731 + ch * 17.3); let h = 0, t = 0
    dist[s] = 0; comp[s] = id; q[t++] = s
    while (h < t) {
      const p = q[h++], py = (p / W) | 0, px = p - py * W
      for (let k = 0; k < 8; k++) {
        const nx = px + DX[k], ny = py + DY[k]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const n = ny * W + nx; if (!mask[n] || dist[n] >= 0) continue
        dist[n] = dist[p] + DC[k]; comp[n] = id; q[t++] = n
      }
    }
  }
  // dilate into background so displaced lookups near copper stay coherent
  let h = 0, t = 0
  for (let i = 0; i < N; i++) if (dist[i] >= 0) q[t++] = i
  while (h < t) {
    const p = q[h++], py = (p / W) | 0, px = p - py * W
    for (let k = 0; k < 4; k++) {
      const nx = px + DX[k], ny = py + DY[k]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      const n = ny * W + nx; if (dist[n] >= 0) continue
      dist[n] = dist[p] + 1; comp[n] = comp[p]; q[t++] = n
    }
  }
  for (let i = 0; i < N; i++) if (dist[i] < 0) dist[i] = 0
  return {dist, comp, count}
}

/** Base64 zip (bundled boards) -> text files */
export function filesFromBase64Zip(b64) {
  const bin = atob(b64), u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return expandFiles([{name: 'board.zip', bytes: u8}])
}
