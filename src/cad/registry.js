// Registry of drawing loaders. detect() picks one from a filename or the bytes.
// loadUserFiles() is what the existing Gerber drop target calls: a Gerber set
// returns null so the original plotter path keeps running.
import {unzipSync} from 'fflate'
import {loadDxf} from './dxf.js'
import {loadGds} from './gdsii.js'
import {loadKicadSch} from './kicad-sch.js'
import {loadGeoJSON} from './geojson.js'
import {loadCsv} from './csv.js'
import {loadGerber} from './gerber.js'
import {mergeDrawings} from './geom.js'

export const LOADERS = [
  {id: 'gerber', label: 'PCB board (Gerber)', extensions: ['gbr', 'ger', 'gtl', 'gbl', 'gto', 'gbo', 'gts', 'gbs', 'gko', 'gm1', 'drl', 'pho'], load: loadGerber},
  {id: 'kicad-sch', label: 'PCB schematic (KiCad)', extensions: ['kicad_sch'], load: loadKicadSch},
  {id: 'gds', label: 'Chip layout (GDSII)', extensions: ['gds', 'gdsii', 'gds2'], load: loadGds},
  {id: 'dxf', label: 'DXF drawing', extensions: ['dxf'], load: loadDxf},
  {id: 'geojson', label: 'Contour map (GeoJSON)', extensions: ['geojson', 'json'], load: loadGeoJSON},
  {id: 'csv', label: 'Spreadsheet (CSV)', extensions: ['csv', 'tsv'], load: loadCsv},
]

const byId = Object.fromEntries(LOADERS.map(l => [l.id, l]))
export function getLoader(id) { return byId[id] || null }

function textHead(bytes, n = 400) {
  if (!bytes) return ''
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  const m = Math.min(u.length, n)
  for (let i = 0; i < m; i++) {
    const c = u[i]
    if (c === 0) return ''
    s += String.fromCharCode(c)
  }
  return s
}

function isZip(bytes) {
  return bytes && bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
}
function isGds(bytes) {
  return bytes && bytes.length > 6 && bytes[0] === 0x00 && bytes[1] === 0x06 && bytes[2] === 0x00 && bytes[3] === 0x02
}

const GERBER_EXT = /\.(gbr|ger|gtl|gbl|gto|gbo|gts|gbs|gtp|gbp|gko|gm1|gml|g\d|gp\d|drl|drd|xln|exc|cmp|sol|stc|sts|plc|pls|pho|art)$/i

/** @returns loader id, or null */
export function detect(name = '', bytes) {
  const n = String(name).toLowerCase().split(/[\\/]/).pop()
  if (n.endsWith('.kicad_sch')) return 'kicad-sch'
  if (/\.(gds2?|gdsii)$/.test(n) || isGds(bytes)) return 'gds'
  if (n.endsWith('.dxf')) return 'dxf'
  if (n.endsWith('.geojson')) return 'geojson'
  if (n.endsWith('.csv') || n.endsWith('.tsv')) return 'csv'
  if (GERBER_EXT.test(n)) return 'gerber'
  const head = textHead(bytes, 800)
  if (!head) return isGds(bytes) ? 'gds' : null
  const t = head.trimStart()
  if (t.startsWith('(kicad_sch')) return 'kicad-sch'
  if (t.startsWith('AutoCAD Binary DXF') || /^0\s*\n\s*SECTION/i.test(head) || /^\s*0\r?\nSECTION/i.test(head)) return 'dxf'
  if (/^\s*\{/.test(t) && /"(LineString|MultiLineString|Feature|Polygon)"/.test(head)) return 'geojson'
  if (n.endsWith('.json') && /"(LineString|FeatureCollection|Polygon)"/.test(head)) return 'geojson'
  return null
}

function unzipEntries(bytes) {
  let entries
  try { entries = unzipSync(bytes) } catch (e) { return [] }
  return Object.entries(entries)
    .filter(([p, b]) => b && b.length && !p.endsWith('/') && !/(^|\/)\.|__MACOSX/.test(p))
    .map(([p, b]) => ({name: p.split(/[\\/]/).pop(), bytes: b}))
}

async function asItems(input, name) {
  if (input == null) return []
  if (typeof input === 'string') return [{name: name || 'drawing.txt', text: input}]
  if (input instanceof ArrayBuffer) return [{name: name || 'drawing', bytes: new Uint8Array(input)}]
  if (ArrayBuffer.isView(input)) return [{name: name || 'drawing', bytes: new Uint8Array(input.buffer, input.byteOffset, input.byteLength)}]
  if (typeof input.arrayBuffer === 'function') {
    return [{name: input.name || name || 'drawing', bytes: new Uint8Array(await input.arrayBuffer())}]
  }
  if (Array.isArray(input)) {
    const out = []
    for (const it of input) out.push(...await asItems(it, it && it.name))
    return out
  }
  if (ArrayBuffer.isView(input.bytes) || typeof input.text === 'string') return [input]
  throw new Error('Unsupported drawing input')
}

function explode(items) {
  const out = []
  for (const it of items) {
    if (ArrayBuffer.isView(it.bytes) && (isZip(it.bytes) || /\.zip$/i.test(it.name || ''))) out.push(...unzipEntries(it.bytes))
    else out.push(it)
  }
  return out
}

/**
 * Load whatever the registry recognises. `input` is an ArrayBuffer, Uint8Array,
 * File, string, {name,bytes}, or a list of those. Zip archives are unpacked.
 */
export async function loadAny(input, name) {
  const items = explode(await asItems(input, name))
  if (!items.length) throw new Error('Empty drawing')
  const tagged = items.map(it => ({...it, id: detect(it.name || name || '', it.bytes)}))
  const cad = tagged.filter(it => it.id && it.id !== 'gerber')
  const ger = tagged.filter(it => it.id === 'gerber')
  if (!cad.length && ger.length) return loadGerber(ger.map(g => ({name: g.name, bytes: g.bytes || new TextEncoder().encode(g.text || '')})), name || ger[0].name)
  if (!cad.length) throw new Error('Unrecognised drawing')
  const id = cad[0].id
  const same = cad.filter(c => c.id === id)
  const loader = byId[id]
  const drawings = []
  for (const c of same) {
    const payload = c.text != null ? c.text : c.bytes
    drawings.push(await loader.load(payload, c.name || name))
  }
  const drawing = drawings.length === 1 ? drawings[0] : mergeDrawings(drawings, same[0].name)
  drawing.loader = id
  return drawing
}

/**
 * Drop-target hook. Returns a drawing for schematic / GDS / DXF / GeoJSON / CSV.
 * Returns null for a Gerber set so the existing board pipeline handles it.
 */
export async function loadUserFiles(fileList) {
  const items = []
  for (const f of fileList) {
    const name = f.webkitRelativePath || f.name || 'file'
    if (ArrayBuffer.isView(f.bytes)) items.push({name, bytes: f.bytes})
    else if (typeof f.arrayBuffer === 'function') items.push({name, bytes: new Uint8Array(await f.arrayBuffer())})
    else if (typeof f === 'string') items.push({name, text: f})
  }
  const flat = explode(items)
  const ids = flat.map(it => detect(it.name, it.bytes))
  const cad = ids.filter(id => id && id !== 'gerber')
  const ger = ids.some(id => id === 'gerber') || flat.some(it => GERBER_EXT.test(it.name || ''))
  if (!cad.length) return null
  if (ger && cad.length) return null
  return loadAny(flat, flat[0] && flat[0].name)
}

export function b64ToU8(b64) {
  const bin = atob(b64), u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return u8
}

/** A record from window.PCBVIZ_SAMPLES, plus the bundled board list for Gerber samples. */
export async function loadSampleRecord(rec, boards = []) {
  if (rec.board) {
    const b = boards.find(x => x.id === rec.board)
    if (!b) throw new Error('Bundled board not found: ' + rec.board)
    const drawing = await loadGerber(b64ToU8(b.zip), rec.board + '.zip')
    drawing.name = rec.name || drawing.name
    drawing.loader = 'gerber'
    return drawing
  }
  const files = unzipEntries(b64ToU8(rec.zip))
  if (!files.length) throw new Error('Empty sample ' + rec.id)
  const drawing = await loadAny(files, files[0].name)
  drawing.name = rec.name || drawing.name
  return drawing
}
