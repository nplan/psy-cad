// Rasterise a polyline drawing into the layer masks the current renderer expects
// (the same five canvases prepareBoard produces for a Gerber).
import {boundsOf} from './geom.js'

const CH = ['#ff0000', '#00ff00', '#0000ff']

function canvas2d(w, h) {
  let c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : null
  let ctx = c && c.getContext('2d', {willReadFrequently: true})
  if (!ctx && typeof document !== 'undefined') {
    c = Object.assign(document.createElement('canvas'), {width: w, height: h})
    ctx = c.getContext('2d', {willReadFrequently: true})
  }
  if (!ctx) throw new Error('Rasterising a drawing needs a canvas')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalCompositeOperation = 'lighter'
  return {c, ctx}
}

function paint(ctx, pts, {closed, fill, width}) {
  if (!pts || pts.length < 4) return
  ctx.beginPath()
  ctx.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
  if (closed || fill) ctx.closePath()
  if (fill) ctx.fill()
  else ctx.stroke()
}

const tick = () => new Promise(r => setTimeout(r, 0))

function flag(arr, i) { return !!(arr && arr[i]) }

/**
 * @returns the same shape as gerber.prepareBoard
 *   {W,H,aspect,widthMm,heightMm,canvases,fields,info}
 */
export async function rasterizeDrawing(drawing, opts = {}, onProgress = () => {}) {
  const res = opts.res || 3072
  const layers = (drawing.layers || []).filter(l => l.polylines && l.polylines.length)
  if (!layers.length) throw new Error('Nothing to draw')
  const bb0 = drawing.bounds || boundsOf(layers)
  const spanX = bb0.maxX - bb0.minX, spanY = bb0.maxY - bb0.minY
  const m = Math.max(spanX, spanY) * 0.03
  const bb = {minX: bb0.minX - m, minY: bb0.minY - m, maxX: bb0.maxX + m, maxY: bb0.maxY + m}
  const wU = bb.maxX - bb.minX, hU = bb.maxY - bb.minY
  const W = wU >= hU ? res : Math.max(2, Math.round(res * wU / hU))
  const H = wU >= hU ? Math.max(2, Math.round(res * hU / wU)) : res
  const px = W / wU
  const ops = []
  const push = (canvas, ch, pts, o) => { if (pts && pts.length >= 4) ops.push({canvas, ch, pts, ...o}) }

  const gerber = layers.some(l => /copper|silk|drill/.test(l.kind || ''))
  let innerN = 0
  if (gerber) {
    const of = (kind) => layers.filter(l => l.kind === kind)
    const strokeLayer = (list, canvas, mode) => {
      list.forEach(l => l.polylines.forEach((pts, i) => {
        const fill = flag(l.fills, i), closed = flag(l.closed, i) || fill
        const width = l.widths ? l.widths[i] : 0
        if (mode === 'pad' && fill) push(canvas, 1, pts, {fill: true, closed: true, width: 0})
        else if (mode === 'pour' && closed && !fill && !(width > 0)) push(canvas, 2, pts, {closed: true, width: 0})
        else if (mode === 'track' && !fill && (width > 0 || !closed)) push(canvas, 0, pts, {closed, width})
      }))
    }
    strokeLayer(of('top-copper'), 0, 'track'); strokeLayer(of('top-copper'), 0, 'pad'); strokeLayer(of('top-copper'), 0, 'pour')
    strokeLayer(of('bottom-copper'), 1, 'track'); strokeLayer(of('bottom-copper'), 1, 'pad'); strokeLayer(of('bottom-copper'), 1, 'pour')
    const inners = of('inner-copper')
    innerN = Math.min(3, inners.length)
    inners.forEach((l, idx) => {
      const ch = Math.min(2, Math.floor(idx * innerN / Math.max(1, inners.length)))
      l.polylines.forEach((pts, i) => {
        const fill = flag(l.fills, i)
        const width = l.widths ? l.widths[i] : 0
        if (fill) push(2, ch, pts, {fill: true, closed: true})
        else if (!(flag(l.closed, i) && !(width > 0))) push(2, ch, pts, {closed: flag(l.closed, i), width})
      })
    })
    const silk = (kind, ch) => of(kind).forEach(l => l.polylines.forEach((pts, i) => push(3, ch, pts, {closed: flag(l.closed, i), width: l.widths ? l.widths[i] : 0})))
    silk('top-silk', 0); silk('bottom-silk', 1)
    of('drill').forEach(l => l.polylines.forEach((pts, i) => push(3, 2, pts, {fill: true, closed: true})))
    of('outline').forEach(l => l.polylines.forEach((pts, i) => push(4, 0, pts, {closed: true, width: Math.max(l.widths ? l.widths[i] : 0, 2.8 / px)})))
  } else {
    const slots = [{canvas: 0, ch: 0}, {canvas: 1, ch: 0}, {canvas: 2, ch: 0}, {canvas: 2, ch: 1}, {canvas: 2, ch: 2}]
    const usedInner = new Set()
    const special = []
    const main = []
    for (const l of layers) {
      const k = l.kind || ''
      if (k === 'text' || k === 'label' || k === 'grid' || k === 'junction' || k === 'drill' || k === 'via' || k === 'outline' || k === 'frame' || k === 'edge') {
        special.push(l)
      } else {
        main.push(l)
      }
    }
    const prio = l => {
      const n = (l.name || '').toLowerCase()
      const k = (l.kind || '').toLowerCase()
      if (/wall|visible|wire|bus|contour high|series 1|mean/.test(n) || k === 'wire' || k === 'bus') return 3
      if (/furn|door|glaz|thin|symbol|contour|series/.test(n)) return 2
      if (/hatch|patt|dim|center|hidden/.test(n)) return 0
      return 1
    }
    main.sort((a, b) => (prio(b) - prio(a)) || (b.polylines.length - a.polylines.length))
    main.forEach((l, idx) => {
      const dest = slots[idx % slots.length]
      if (dest.canvas === 2) usedInner.add(dest.ch)
      const n = (l.name || '').toLowerCase()
      const heavy = /wall|visible|wire|bus/.test(n) || l.kind === 'contour' || l.kind === 'wire' || l.kind === 'symbol'
      const fine = /hatch|patt|hidden/.test(n)
      const strokeMul = heavy ? 1.45 : fine ? 0.9 : 1.15
      l.polylines.forEach((pts, i) => {
        const fill = flag(l.fills, i)
        const width = l.widths ? l.widths[i] : 0
        push(dest.canvas, dest.ch, pts, {fill, closed: flag(l.closed, i) || fill, width, strokeMul})
      })
    })
    for (const l of special) {
      const k = l.kind || ''
      let dest
      if (k === 'text' || k === 'label') dest = {canvas: 3, ch: 0, strokeMul: 0.9}
      else if (k === 'grid') dest = {canvas: 3, ch: 1, strokeMul: 0.85}
      else if (k === 'junction' || k === 'drill' || k === 'via') dest = {canvas: 3, ch: 2, preferFill: true, strokeMul: 1.2}
      else dest = {canvas: 4, ch: 0, boost: 1.7, strokeMul: 1.4}
      l.polylines.forEach((pts, i) => {
        const fill = flag(l.fills, i)
        const width = (l.widths ? l.widths[i] : 0) * (dest.boost || 1)
        push(dest.canvas, dest.ch, pts, {
          fill: fill || (!!dest.preferFill && flag(l.closed, i)),
          closed: flag(l.closed, i) || fill,
          width,
          strokeMul: dest.strokeMul || 1,
        })
      })
    }
    innerN = usedInner.size ? Math.max(...usedInner) + 1 : 0
  }

  onProgress('rasterising', 0.4)
  await tick()
  const baseStroke = gerber ? 1.7 : 2.35
  const canv = []
  for (let i = 0; i < 5; i++) {
    const {c, ctx} = canvas2d(W, H)
    ctx.setTransform(px, 0, 0, -px, -bb.minX * px, bb.maxY * px)
    for (const op of ops) if (op.canvas === i) {
      ctx.fillStyle = ctx.strokeStyle = CH[op.ch]
      const mul = op.strokeMul || 1
      ctx.lineWidth = op.width > 0 ? Math.max(op.width, 1.15 / px) : (baseStroke * mul / px) * (op.canvas === 4 ? 1.5 : 1)
      paint(ctx, op.pts, op)
    }
    canv.push(c)
  }

  onProgress('tracing', 0.75)
  await tick()
  const fs = Math.min(1, 1100 / Math.max(W, H))
  const fw = Math.max(2, Math.round(W * fs)), fh = Math.max(2, Math.round(H * fs))
  const {c: fc, ctx: fctx} = canvas2d(fw, fh)
  fctx.setTransform(px * fs, 0, 0, -px * fs, -bb.minX * px * fs, bb.maxY * px * fs)
  for (const op of ops) {
    if (op.canvas > 2) continue
    const ch = op.canvas === 2 ? 2 : op.canvas === 1 ? 1 : 0
    fctx.strokeStyle = fctx.fillStyle = CH[ch]
    fctx.lineWidth = Math.max(op.width || 0, 1.6 / (px * fs))
    paint(fctx, op.pts, {...op, fill: false})
  }
  const pix = fctx.getImageData(0, 0, fw, fh).data
  const gw = 24, gh = Math.max(4, Math.round(24 * fh / fw))
  const dens = new Float32Array(gw * gh)
  for (let y = 0; y < fh; y += 2) for (let x = 0; x < fw; x += 2) {
    const i = (y * fw + x) * 4
    if (pix[i] > 40 || pix[i + 1] > 40 || pix[i + 2] > 40) {
      dens[Math.min(gh - 1, y * gh / fh | 0) * gw + Math.min(gw - 1, x * gw / fw | 0)]++
    }
  }
  { let mx = 0; for (const v of dens) if (v > mx) mx = v; if (mx) for (let i = 0; i < dens.length; i++) dens[i] /= mx }

  const periodPx = Math.max(24, Math.round(Math.max(fw, fh) * 0.065))
  const F = new Uint8Array(fw * fh * 4), N = new Uint8Array(fw * fh * 4)
  let nets = 0
  for (let ch = 0; ch < 3; ch++) {
    const {dist, comp, count} = geodesic(pix, ch, fw, fh)
    nets += count
    for (let i = 0; i < fw * fh; i++) {
      const a = dist[i] / periodPx * Math.PI * 2
      if (ch < 2) { F[i * 4 + ch * 2] = (Math.sin(a) * 0.5 + 0.5) * 255; F[i * 4 + ch * 2 + 1] = (Math.cos(a) * 0.5 + 0.5) * 255 }
      else N[i * 4 + 3] = ((dist[i] / periodPx) % 1) * 255
      N[i * 4 + ch] = Math.max(0, Math.min(255, comp[i] * 255))
    }
    await tick()
  }

  let widthMm = wU, heightMm = hU
  const lod = Math.log2(W / Math.max(widthMm, 1e-9) * 1.1)
  if (!isFinite(lod) || lod > 6.3 || lod < 2.1) {
    const long = 120
    if (wU >= hU) { widthMm = long; heightMm = long * hU / wU }
    else { heightMm = long; widthMm = long * wU / hU }
  }
  const copperLayers = layers.filter(l => /copper|layout|wire|symbol|contour|drawing|series|bus/.test(l.kind || ''))
  const info = {
    copper: gerber ? layers.filter(l => /copper/.test(l.kind)).length : Math.max(1, copperLayers.length),
    inner: innerN,
    nets,
    widthMm, heightMm,
    hasPours: gerber,
    density: {gw, gh, data: dens},
    polys: layers.reduce((n, l) => n + l.polylines.length, 0),
    aspect: W / H,
    layers: layers.map(l => ({name: l.name, type: panelType(l.kind), order: 0, manual: false})),
  }
  onProgress('ready', 1)
  return {W, H, aspect: W / H, widthMm, heightMm, canvases: canv, fields: {F, N, fw, fh}, info}
}

function panelType(kind) {
  if (/copper|silk|drill|outline|mask|paste/.test(kind || '')) return kind
  if (kind === 'text' || kind === 'label') return 'top-silk'
  if (kind === 'junction' || kind === 'drill' || kind === 'via') return 'drill'
  if (kind === 'outline' || kind === 'frame') return 'outline'
  if (kind === 'grid') return 'bottom-silk'
  return 'top-copper'
}

export function drawingPanelLayers(drawing) {
  return (drawing.layers || []).map(l => ({name: l.name, type: panelType(l.kind), order: 0, manual: false, text: ''}))
}

function geodesic(pix, ch, W, H) {
  const N = W * H, mask = new Uint8Array(N)
  for (let i = 0; i < N; i++) mask[i] = pix[i * 4 + ch] > 40 ? 1 : 0
  const dist = new Float32Array(N).fill(-1), comp = new Float32Array(N), q = new Int32Array(N)
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], DC = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414]
  let count = 0
  const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = y * W + x
    if (!mask[s] || dist[s] >= 0) continue
    const id = 0.08 + 0.92 * hash(++count * 1.731 + ch * 17.3)
    let h = 0, t = 0
    dist[s] = 0; comp[s] = id; q[t++] = s
    while (h < t) {
      const p = q[h++], py = (p / W) | 0, px = p - py * W
      for (let k = 0; k < 8; k++) {
        const nx = px + DX[k], ny = py + DY[k]
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const n = ny * W + nx
        if (!mask[n] || dist[n] >= 0) continue
        dist[n] = dist[p] + DC[k]; comp[n] = id; q[t++] = n
      }
    }
  }
  // Dilate into background so bilinear filtering and layer offsets stay coherent
  let h = 0, t = 0
  for (let i = 0; i < N; i++) if (dist[i] >= 0) q[t++] = i
  while (h < t) {
    const p = q[h++], py = (p / W) | 0, px = p - py * W
    for (let k = 0; k < 4; k++) {
      const nx = px + DX[k], ny = py + DY[k]
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      const n = ny * W + nx
      if (dist[n] >= 0) continue
      dist[n] = dist[p] + 1; comp[n] = comp[p]; q[t++] = n
    }
  }
  for (let i = 0; i < N; i++) if (dist[i] < 0) dist[i] = 0
  return {dist, comp, count}
}
