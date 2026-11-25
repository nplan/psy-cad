// =====================================================================================
//  CAD TYPES — registry of drawing kinds.
//  A loader returns a drawing of layered polylines (millimetres):
//    { kind, name, bounds:[minX,minY,maxX,maxY],
//      layers:[{ name, role, polylines:[{ pts:[x,y,x,y,...], width, fill? }] }] }
//  Roles: top-copper, bottom-copper, inner-copper, top-silk, bottom-silk, drill, outline.
//  The PCB loader also attaches a raster (the existing Gerber plot) as drawing.raster.
//  Other kinds register the same way; until they do, the menu shows them as not ready.
// =====================================================================================
import {identify, prepareBoard} from './gerber.js'

export const CAD_TYPES = [
  {id: 'pcb', name: 'PCB board', icon: 'pcb', ready: true},
  {id: 'schematic', name: 'PCB schematic', icon: 'schematic', ready: false},
  {id: 'chip', name: 'Chip layout', icon: 'chip', ready: false},
  {id: 'mech', name: 'Mechanical', icon: 'mech', ready: false},
  {id: 'plan', name: 'Floor plan', icon: 'plan', ready: false},
  {id: 'topo', name: 'Topo map', icon: 'topo', ready: false},
  {id: 'csv', name: 'Data (CSV)', icon: 'csv', ready: false},
]

const loaders = new Map()

export function registerCadLoader(id, load) {
  if (!CAD_TYPES.some(t => t.id === id)) throw new Error('Unknown CAD type ' + id)
  loaders.set(id, load)
  const t = CAD_TYPES.find(x => x.id === id)
  if (t) t.ready = true
}

export function cadType(id) { return CAD_TYPES.find(t => t.id === id) || null }

export async function loadCad(id, input, opts, onProgress) {
  const type = cadType(id)
  if (!type) throw new Error('Unknown drawing type')
  const load = loaders.get(id)
  if (!type.ready || !load) {
    const err = new Error(type.name + ' is not available yet')
    err.code = 'soon'
    throw err
  }
  const drawing = await load(input, opts, onProgress)
  if (!drawing || !Array.isArray(drawing.layers)) throw new Error(type.name + ' loader did not return layers')
  drawing.kind = drawing.kind || id
  return drawing
}

async function loadPcb({files, overrides}, opts, onProgress) {
  const identified = identify(files, overrides || {})
  const raster = await prepareBoard(identified, opts, onProgress)
  const drawing = raster.drawing || {kind: 'pcb', bounds: [0, 0, 1, 1], layers: []}
  drawing.kind = 'pcb'
  drawing.raster = raster
  drawing.identified = identified
  return drawing
}

registerCadLoader('pcb', loadPcb)

// Stroke a polyline drawing into the same layer textures the PCB raster uses,
// so a future loader can light up without knowing about Gerber.
export function rasterizePolylines(drawing, res = 2048) {
  const bb = drawing.bounds || [0, 0, 1, 1]
  const wMm = Math.max(1e-3, bb[2] - bb[0]), hMm = Math.max(1e-3, bb[3] - bb[1])
  const W = wMm >= hMm ? res : Math.max(2, Math.round(res * wMm / hMm))
  const H = wMm >= hMm ? Math.max(2, Math.round(res * hMm / wMm)) : res
  const px = W / wMm
  const mk = () => {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), {width: W, height: H})
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H)
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    ctx.setTransform(px, 0, 0, -px, -bb[0] * px, bb[3] * px)
    return {c, ctx}
  }
  const sheets = [mk(), mk(), mk(), mk(), mk()]
  const CH = ['#ff0000', '#00ff00', '#0000ff']
  const paint = (sheet, ch, lines) => {
    const ctx = sheet.ctx
    ctx.strokeStyle = ctx.fillStyle = CH[ch]
    for (const ln of lines) {
      const pts = ln.pts || []
      if (pts.length < 4) continue
      ctx.beginPath()
      ctx.moveTo(pts[0], pts[1])
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
      if (ln.fill) { ctx.closePath(); ctx.fill() }
      else { ctx.lineWidth = Math.max(ln.width || 0.15, 1.1 / px); ctx.stroke() }
    }
  }
  const of = role => drawing.layers.filter(l => l.role === role).flatMap(l => l.polylines || [])
  paint(sheets[0], 0, of('top-copper'))
  paint(sheets[1], 0, of('bottom-copper'))
  paint(sheets[2], 0, of('inner-copper'))
  paint(sheets[3], 0, of('top-silk'))
  paint(sheets[3], 1, of('bottom-silk'))
  paint(sheets[3], 2, of('drill'))
  paint(sheets[4], 0, of('outline'))
  const fw = Math.max(2, Math.round(W * Math.min(1, 800 / Math.max(W, H))))
  const fh = Math.max(2, Math.round(H * fw / W))
  const F = new Uint8Array(fw * fh * 4), N = new Uint8Array(fw * fh * 4)
  F.fill(128); N.fill(0)
  return {
    W, H, aspect: W / H, canvases: sheets.map(s => s.c),
    fields: {F, N, fw, fh},
    info: {
      copper: of('top-copper').length + of('bottom-copper').length + of('inner-copper').length,
      inner: drawing.layers.filter(l => l.role === 'inner-copper').length,
      nets: 0, widthMm: wMm, heightMm: hMm,
      density: {gw: 8, gh: 8, data: new Float32Array(64).fill(0.5)},
      layers: drawing.layers.map(l => ({name: l.name || l.role, type: l.role, order: 0})),
    },
  }
}
