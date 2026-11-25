// GeoJSON LineString / MultiLineString / Polygon rings. Contours that carry an
// elevation property are banded into a handful of layers so they can take colour.
import {bucketAdd, finishDrawing} from './geom.js'

function numProp(props) {
  if (!props) return null
  for (const k of ['elev', 'elevation', 'ELEV', 'height', 'HEIGHT', 'contour', 'level', 'z']) {
    if (props[k] != null && props[k] !== '' && +props[k] === +props[k]) return +props[k]
  }
  return null
}

function addLine(buckets, name, kind, coords, closed) {
  if (!coords || coords.length < 2) return
  const pts = []
  let lx = NaN, ly = NaN
  for (const c of coords) {
    if (!c || c.length < 2) continue
    const x = +c[0], y = +c[1]
    if (x !== x || y !== y) continue
    if (x === lx && y === ly) continue
    pts.push(x, y); lx = x; ly = y
  }
  bucketAdd(buckets, kind, name, pts, {closed})
}

function walk(geom, props, buckets, fallback) {
  if (!geom || !geom.type) return
  const t = geom.type
  if (t === 'FeatureCollection') {
    for (const f of geom.features || []) walk(f, props, buckets, fallback)
    return
  }
  if (t === 'Feature') { walk(geom.geometry, geom.properties || props, buckets, fallback); return }
  if (t === 'GeometryCollection') {
    for (const g of geom.geometries || []) walk(g, props, buckets, fallback)
    return
  }
  const elev = numProp(props)
  const label = props && (props.layer || props.LAYER || props.name)
  if (t === 'LineString') addLine(buckets, fallback(elev, label, props), 'contour', geom.coordinates, false)
  else if (t === 'MultiLineString') for (const line of geom.coordinates || []) addLine(buckets, fallback(elev, label, props), 'contour', line, false)
  else if (t === 'Polygon') for (const ring of geom.coordinates || []) addLine(buckets, fallback(elev, label, props), 'contour', ring, true)
  else if (t === 'MultiPolygon') for (const poly of geom.coordinates || []) for (const ring of poly || []) addLine(buckets, fallback(elev, label, props), 'contour', ring, true)
}

export function geojsonToDrawing(text, name = 'contours.geojson') {
  const data = typeof text === 'string' ? JSON.parse(text) : text
  const elevs = []
  const collect = (geom, props) => {
    if (!geom) return
    if (geom.type === 'FeatureCollection') { for (const f of geom.features || []) collect(f.geometry, f.properties) ; return }
    if (geom.type === 'Feature') { collect(geom.geometry, geom.properties); return }
    const e = numProp(props)
    if (e != null) elevs.push(e)
  }
  collect(data, null)
  let fallback
  if (elevs.length > 8) {
    const lo = Math.min(...elevs), hi = Math.max(...elevs)
    const bands = 6
    const span = (hi - lo) || 1
    fallback = (elev, label) => {
      if (elev == null) return label || 'Lines'
      const i = Math.min(bands - 1, Math.floor((elev - lo) / span * bands))
      const a = Math.round(lo + span * i / bands), b = Math.round(lo + span * (i + 1) / bands)
      return `${a}–${b}`
    }
  } else if (elevs.length) {
    fallback = (elev, label) => elev == null ? (label || 'Lines') : String(elev)
  } else {
    fallback = (_e, label) => label || 'Lines'
  }
  const buckets = new Map()
  walk(data, null, buckets, fallback)
  return finishDrawing(String(name).replace(/\.[^.]+$/, ''), 'geo', buckets)
}

export async function loadGeoJSON(input, name) {
  const text = typeof input === 'string' ? input : new TextDecoder().decode(input)
  return geojsonToDrawing(text, name || 'contours.geojson')
}
