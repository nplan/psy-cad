#!/usr/bin/env node
// Offline pre-baker for CERN ROOT TGeo detector geometries (atlas.root, cms.root)
// -> compact instanced wireframe binary format (data/cern-atlas.bin, data/cern-cms.bin).
//
// Usage:
//   node tools/bake-cern.mjs <input.root> <output.bin> [atlas|cms]
//
// Produces:
//   - Unique analytic wireframe shapes (clean CAD edges, no diagonal triangle soup)
//   - True instancing batches grouped by shapeId (3D position + quaternion + reflection + subsystem tag)
//   - Budgeted for steady 60 fps WebGL2 rendering along the Z beam axis

import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import {pathToFileURL} from 'url'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const {openFile} = await import(pathToFileURL(path.join(ROOT, 'tools/node_modules/jsroot/modules/main.mjs')).href)
const INPUT = process.argv[2] || '/tmp/psycad-raw/atlas.root'
const OUTPUT = process.argv[3] || path.join(ROOT, 'public', 'data', 'cern-atlas.bin')
const KIND = (process.argv[4] || (INPUT.includes('cms') ? 'cms' : 'atlas')).toLowerCase()

const DEG = Math.PI / 180

// ---- 4x4 affine matrix helpers (row-major 12-float: [r00,r01,r02,tx, r10,r11,r12,ty, r20,r21,r22,tz]) ----
const MAT_ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]

function matFromTGeo(m) {
  if (!m) return MAT_ID
  let R = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  let T = [0, 0, 0]
  if (m.fTranslation) T = [m.fTranslation[0] || 0, m.fTranslation[1] || 0, m.fTranslation[2] || 0]
  if (m.fRotationMatrix) {
    const rm = m.fRotationMatrix
    R = [rm[0], rm[1], rm[2], rm[3], rm[4], rm[5], rm[6], rm[7], rm[8]]
  } else if (m.fRotation && m.fRotation.fRotationMatrix) {
    const rm = m.fRotation.fRotationMatrix
    R = [rm[0], rm[1], rm[2], rm[3], rm[4], rm[5], rm[6], rm[7], rm[8]]
  }
  if (m.fScale) {
    const sx = m.fScale[0] || 1, sy = m.fScale[1] || 1, sz = m.fScale[2] || 1
    R = [R[0]*sx, R[1]*sy, R[2]*sz, R[3]*sx, R[4]*sy, R[5]*sz, R[6]*sx, R[7]*sy, R[8]*sz]
  }
  return [R[0], R[1], R[2], T[0], R[3], R[4], R[5], T[1], R[6], R[7], R[8], T[2]]
}

function matMul(a, b) {
  return [
    a[0]*b[0] + a[1]*b[4] + a[2]*b[8],
    a[0]*b[1] + a[1]*b[5] + a[2]*b[9],
    a[0]*b[2] + a[1]*b[6] + a[2]*b[10],
    a[0]*b[3] + a[1]*b[7] + a[2]*b[11] + a[3],

    a[4]*b[0] + a[5]*b[4] + a[6]*b[8],
    a[4]*b[1] + a[5]*b[5] + a[6]*b[9],
    a[4]*b[2] + a[5]*b[6] + a[6]*b[10],
    a[4]*b[3] + a[5]*b[7] + a[6]*b[11] + a[7],

    a[8]*b[0] + a[9]*b[4] + a[10]*b[8],
    a[8]*b[1] + a[9]*b[5] + a[10]*b[9],
    a[8]*b[2] + a[9]*b[6] + a[10]*b[10],
    a[8]*b[3] + a[9]*b[7] + a[10]*b[11] + a[11],
  ]
}

// Extract rotation quaternion + reflection flag (det < 0 flips X in shader)
function matToQuatAndFlip(m) {
  let r00 = m[0], r01 = m[1], r02 = m[2]
  let r10 = m[4], r11 = m[5], r12 = m[6]
  let r20 = m[8], r21 = m[9], r22 = m[10]
  // Normalize column lengths (protect against tiny numerical drift)
  const c0 = Math.hypot(r00, r10, r20) || 1
  const c1 = Math.hypot(r01, r11, r21) || 1
  const c2 = Math.hypot(r02, r12, r22) || 1
  r00 /= c0; r10 /= c0; r20 /= c0
  r01 /= c1; r11 /= c1; r21 /= c1
  r02 /= c2; r12 /= c2; r22 /= c2
  const det = r00*(r11*r22 - r12*r21) - r01*(r10*r22 - r12*r20) + r02*(r10*r21 - r11*r20)
  let flip = 0
  if (det < 0) {
    flip = 1
    r00 = -r00; r10 = -r10; r20 = -r20
  }
  const tr = r00 + r11 + r22
  let qw, qx, qy, qz
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2
    qw = 0.25 * s
    qx = (r21 - r12) / s
    qy = (r02 - r20) / s
    qz = (r10 - r01) / s
  } else if (r00 > r11 && r00 > r22) {
    const s = Math.sqrt(1.0 + r00 - r11 - r22) * 2
    qw = (r21 - r12) / s
    qx = 0.25 * s
    qy = (r01 + r10) / s
    qz = (r02 + r20) / s
  } else if (r11 > r22) {
    const s = Math.sqrt(1.0 + r11 - r00 - r22) * 2
    qw = (r02 - r20) / s
    qx = (r01 + r10) / s
    qy = 0.25 * s
    qz = (r12 + r21) / s
  } else {
    const s = Math.sqrt(1.0 + r22 - r00 - r11) * 2
    qw = (r10 - r01) / s
    qx = (r02 + r20) / s
    qy = (r12 + r21) / s
    qz = 0.25 * s
  }
  const ql = Math.hypot(qx, qy, qz, qw) || 1
  return {qx: qx/ql, qy: qy/ql, qz: qz/ql, qw: qw/ql, flip}
}

// ---- Analytic wireframe generator for TGeoShape ----
// Returns flat array of [x0,y0,z0, x1,y1,z1, ...] in cm
function shapeEdges(sh) {
  if (!sh) return []
  const edges = []
  const add = (a, b) => {
    if (!isFinite(a[0]+a[1]+a[2]+b[0]+b[1]+b[2])) return
    const dx = b[0]-a[0], dy = b[1]-a[1], dz = b[2]-a[2]
    if (dx*dx + dy*dy + dz*dz < 1e-4) return
    edges.push(a[0], a[1], a[2], b[0], b[1], b[2])
  }
  const addPrism8 = v => {
    // v[0..3] bottom face, v[4..7] top face
    for (let i = 0; i < 4; i++) {
      add(v[i], v[(i + 1) & 3])
      add(v[4 + i], v[4 + ((i + 1) & 3)])
      add(v[i], v[4 + i])
    }
  }
  const addRing = (r, z, phi1, phi2, steps, full) => {
    if (r < 0.2) return
    const dphi = (phi2 - phi1) / steps
    for (let i = 0; i < steps; i++) {
      const a0 = phi1 + i * dphi, a1 = phi1 + (i + 1) * dphi
      add([r * Math.cos(a0), r * Math.sin(a0), z], [r * Math.cos(a1), r * Math.sin(a1), z])
    }
  }
  const t = sh._typename

  if (t === 'TGeoBBox') {
    const ox = sh.fOrigin ? sh.fOrigin[0] : 0
    const oy = sh.fOrigin ? sh.fOrigin[1] : 0
    const oz = sh.fOrigin ? sh.fOrigin[2] : 0
    const dx = sh.fDX || 0, dy = sh.fDY || 0, dz = sh.fDZ || 0
    addPrism8([
      [ox-dx, oy-dy, oz-dz], [ox+dx, oy-dy, oz-dz], [ox+dx, oy+dy, oz-dz], [ox-dx, oy+dy, oz-dz],
      [ox-dx, oy-dy, oz+dz], [ox+dx, oy-dy, oz+dz], [ox+dx, oy+dy, oz+dz], [ox-dx, oy+dy, oz+dz],
    ])
  } else if (t === 'TGeoTrd1') {
    const dx1 = sh.fDx1, dx2 = sh.fDx2, dy = sh.fDy, dz = sh.fDz
    addPrism8([
      [-dx1, -dy, -dz], [dx1, -dy, -dz], [dx1, dy, -dz], [-dx1, dy, -dz],
      [-dx2, -dy,  dz], [dx2, -dy,  dz], [dx2, dy,  dz], [-dx2, dy,  dz],
    ])
  } else if (t === 'TGeoTrd2') {
    const dx1 = sh.fDx1, dx2 = sh.fDx2, dy1 = sh.fDy1, dy2 = sh.fDy2, dz = sh.fDz
    addPrism8([
      [-dx1, -dy1, -dz], [dx1, -dy1, -dz], [dx1, dy1, -dz], [-dx1, dy1, -dz],
      [-dx2, -dy2,  dz], [dx2, -dy2,  dz], [dx2, dy2,  dz], [-dx2, dy2,  dz],
    ])
  } else if (t === 'TGeoTrap' || t === 'TGeoGtra') {
    const dz = sh.fDz
    const xy = sh.fXY
    if (xy && xy.length >= 8) {
      const v = []
      for (let i = 0; i < 4; i++) v.push([xy[i][0], xy[i][1], -dz])
      for (let i = 4; i < 8; i++) v.push([xy[i][0], xy[i][1],  dz])
      addPrism8(v)
    } else {
      const dx = sh.fDX || 1, dy = sh.fDY || 1
      addPrism8([
        [-dx,-dy,-dz],[dx,-dy,-dz],[dx,dy,-dz],[-dx,dy,-dz],
        [-dx,-dy, dz],[dx,-dy, dz],[dx,dy, dz],[-dx,dy, dz],
      ])
    }
  } else if (t === 'TGeoPara') {
    const x = sh.fX, y = sh.fY, z = sh.fZ
    const txy = sh.fTxy || 0, txz = sh.fTxz || 0, tyz = sh.fTyz || 0
    const pt = (sx, sy, sz) => [sx*x + sy*y*txy + sz*z*txz, sy*y + sz*z*tyz, sz*z]
    addPrism8([
      pt(-1,-1,-1), pt(1,-1,-1), pt(1,1,-1), pt(-1,1,-1),
      pt(-1,-1, 1), pt(1,-1, 1), pt(1,1, 1), pt(-1,1, 1),
    ])
  } else if (t === 'TGeoTube' || t === 'TGeoTubeSeg' || t === 'TGeoCtub') {
    const rmin = sh.fRmin || 0, rmax = sh.fRmax || 0, dz = sh.fDz || 0
    const isSeg = t !== 'TGeoTube'
    let p1 = isSeg ? (sh.fPhi1 || 0) : 0
    let p2 = isSeg ? (sh.fPhi2 ?? 360) : 360
    if (p2 <= p1) p2 += 360
    const full = (p2 - p1) >= 359.5
    const spanRad = (p2 - p1) * DEG
    const steps = full
      ? (rmax > 300 ? 24 : rmax > 80 ? 16 : 12)
      : Math.max(2, Math.min(12, Math.ceil((p2 - p1) / 18)))
    const zAt = (x, y, side) => {
      if (t !== 'TGeoCtub') return side * dz
      const n = side < 0 ? sh.fNlow : sh.fNhigh
      if (!n || Math.abs(n[2]) < 1e-4) return side * dz
      return side * dz - (x * n[0] + y * n[1]) / n[2]
    }
    const p1r = p1 * DEG, p2r = p2 * DEG
    const drawArc = (r, side) => {
      if (r < 0.2) return
      const dphi = spanRad / steps
      for (let i = 0; i < steps; i++) {
        const a0 = p1r + i * dphi, a1 = p1r + (i + 1) * dphi
        const x0 = r * Math.cos(a0), y0 = r * Math.sin(a0)
        const x1 = r * Math.cos(a1), y1 = r * Math.sin(a1)
        add([x0, y0, zAt(x0, y0, side)], [x1, y1, zAt(x1, y1, side)])
      }
    }
    drawArc(rmax, -1); drawArc(rmax, 1)
    if (rmin > 0.5 && (rmax - rmin) > 1.0) { drawArc(rmin, -1); drawArc(rmin, 1) }
    if (full) {
      const ribs = rmax > 300 ? 8 : 4
      for (let i = 0; i < ribs; i++) {
        const a = (i / ribs) * Math.PI * 2
        const xo = rmax * Math.cos(a), yo = rmax * Math.sin(a)
        add([xo, yo, zAt(xo, yo, -1)], [xo, yo, zAt(xo, yo, 1)])
        if (rmin > 0.5 && (rmax - rmin) > 3.0) {
          const xi = rmin * Math.cos(a), yi = rmin * Math.sin(a)
          add([xi, yi, zAt(xi, yi, -1)], [xi, yi, zAt(xi, yi, 1)])
        }
      }
    } else {
      for (const a of [p1r, p2r]) {
        const xo = rmax * Math.cos(a), yo = rmax * Math.sin(a)
        const xi = rmin * Math.cos(a), yi = rmin * Math.sin(a)
        add([xo, yo, zAt(xo, yo, -1)], [xo, yo, zAt(xo, yo, 1)])
        if (rmin > 0.2) {
          add([xi, yi, zAt(xi, yi, -1)], [xi, yi, zAt(xi, yi, 1)])
          add([xi, yi, zAt(xi, yi, -1)], [xo, yo, zAt(xo, yo, -1)])
          add([xi, yi, zAt(xi, yi,  1)], [xo, yo, zAt(xo, yo,  1)])
        }
      }
    }
  } else if (t === 'TGeoCone' || t === 'TGeoConeSeg') {
    const dz = sh.fDz || 0
    const rmin1 = sh.fRmin1 || 0, rmax1 = sh.fRmax1 || 0
    const rmin2 = sh.fRmin2 || 0, rmax2 = sh.fRmax2 || 0
    const isSeg = t === 'TGeoConeSeg'
    let p1 = isSeg ? (sh.fPhi1 || 0) : 0
    let p2 = isSeg ? (sh.fPhi2 ?? 360) : 360
    if (p2 <= p1) p2 += 360
    const full = (p2 - p1) >= 359.5
    const rBig = Math.max(rmax1, rmax2)
    const steps = full ? (rBig > 200 ? 18 : 12) : Math.max(2, Math.min(8, Math.ceil((p2 - p1) / 20)))
    const p1r = p1 * DEG, p2r = p2 * DEG
    addRing(rmax1, -dz, p1r, p2r, steps, full)
    addRing(rmax2,  dz, p1r, p2r, steps, full)
    if (rmin1 > 0.5) addRing(rmin1, -dz, p1r, p2r, steps, full)
    if (rmin2 > 0.5) addRing(rmin2,  dz, p1r, p2r, steps, full)
    const angles = full ? [0, Math.PI/2, Math.PI, 1.5*Math.PI] : [p1r, p2r]
    for (const a of angles) {
      const c = Math.cos(a), s = Math.sin(a)
      add([rmax1*c, rmax1*s, -dz], [rmax2*c, rmax2*s, dz])
      if (!full) {
        add([rmin1*c, rmin1*s, -dz], [rmin2*c, rmin2*s, dz])
        add([rmin1*c, rmin1*s, -dz], [rmax1*c, rmax1*s, -dz])
        add([rmin2*c, rmin2*s,  dz], [rmax2*c, rmax2*s,  dz])
      }
    }
  } else if (t === 'TGeoPcon' || t === 'TGeoPgon') {
    const nz = sh.fNz || 0
    const Z = sh.fZ || [], Rmin = sh.fRmin || [], Rmax = sh.fRmax || []
    if (nz >= 2) {
      const p1 = (sh.fPhi1 || 0) * DEG
      const dphiDeg = sh.fDphi || 360
      const full = dphiDeg >= 359.5
      const p2 = p1 + dphiDeg * DEG
      const steps = t === 'TGeoPgon'
        ? Math.max(3, Math.min(24, sh.fNedges || 12))
        : (full ? 16 : Math.max(2, Math.min(10, Math.ceil(dphiDeg / 22))))
      for (let i = 0; i < nz; i++) {
        // Skip duplicate z-planes unless radius changed noticeably
        if (i > 0 && i < nz - 1 && Math.abs(Z[i] - Z[i-1]) < 0.5 && Math.abs(Rmax[i] - Rmax[i-1]) < 1.0 && Math.abs(Rmin[i] - Rmin[i-1]) < 1.0) continue
        addRing(Rmax[i], Z[i], p1, p2, steps, full)
        if (Rmin[i] > 0.5 && (Rmax[i] - Rmin[i]) > 2.0) addRing(Rmin[i], Z[i], p1, p2, steps, full)
      }
      const ribCount = t === 'TGeoPgon' ? Math.min(12, steps) : (full ? 8 : 2)
      for (let r = 0; r < ribCount; r++) {
        const a = full ? p1 + (r / ribCount) * (p2 - p1) : (r === 0 ? p1 : p2)
        const c = Math.cos(a), s = Math.sin(a)
        for (let i = 0; i < nz - 1; i++) {
          add([Rmax[i]*c, Rmax[i]*s, Z[i]], [Rmax[i+1]*c, Rmax[i+1]*s, Z[i+1]])
          if (Rmin[i] > 0.5 && Rmin[i+1] > 0.5 && r % 2 === 0) {
            add([Rmin[i]*c, Rmin[i]*s, Z[i]], [Rmin[i+1]*c, Rmin[i+1]*s, Z[i+1]])
          }
        }
        if (!full) {
          add([Rmin[0]*c, Rmin[0]*s, Z[0]], [Rmax[0]*c, Rmax[0]*s, Z[0]])
          add([Rmin[nz-1]*c, Rmin[nz-1]*s, Z[nz-1]], [Rmax[nz-1]*c, Rmax[nz-1]*s, Z[nz-1]])
        }
      }
    }
  }
  return edges
}

function shapeScale(sh) {
  if (!sh) return 0
  let r = typeof sh.fRmax === 'number' ? sh.fRmax : 0
  if (ArrayBuffer.isView(sh.fRmax)) for (let i = 0; i < sh.fRmax.length; i++) if (sh.fRmax[i] > r) r = sh.fRmax[i]
  return Math.max(sh.fDX || 0, sh.fDY || 0, sh.fDZ || 0, sh.fDz || 0, r)
}

// Map subsystem path to semantic palette role 0..5:
//   0 = Beam pipe / core axis
//   1 = Inner tracker (Pixel, SCT, TRT, TRAK)
//   2 = Calorimeters & Solenoid (LAr, Tile, ECAL, HCAL, COIL, CRYO)
//   3 = Toroids & Magnet Yoke (WSEC, WFSE, FEET, MUON barrel yoke)
//   4 = Muon Spectrometer / Big Wheels (MUCH, MUC1, MUC2, MUON stations)
//   5 = Forward / Shielding / Endcap cones (SH*, VCAL, OQUA, FWDC)
function classifySubsystem(kind, pathNames) {
  const s = pathNames.join('/')
  if (kind === 'atlas') {
    if (s.includes('PIPE')) return 0
    if (s.includes('INNE')) return 1
    if (s.includes('CENT/FWDC')) return 5
    if (s.includes('CENT')) return 2
    if (s.includes('WSEC') || s.includes('WFSE') || s.includes('FEET') || s.includes('FEE1')) return 3
    if (s.includes('MUCH') || s.includes('MUC1') || s.includes('MUC2')) return 4
    return 5
  } else {
    if (s.includes('BEAM')) return 0
    if (s.includes('TRAK')) return 1
    if (s.includes('CALO')) return 2
    if (s.includes('MUON')) return 4
    if (s.includes('VCAL') || s.includes('OQUA')) return 5
    return 3
  }
}

console.log(`Opening ${INPUT} (${KIND})...`)
const file = await openFile('file://' + INPUT)
const geom = await file.readObject(file.fKeys[0].fName)
const top = geom.fMasterVolume

// Selective architectural traversal:
// Keep recognizable macro-structure from every subsystem without drowning in 29M micro-wafers.
// Target budget: ~5,000 - 11,000 instances total, ~40k - 140k rendered edge segments at 60 fps!
const shapeMap = new Map() // key -> {id, edges, count}
const instances = [] // {shapeId, x, y, z, qx, qy, qz, qw, flip, subsys, accent}

function shapeKey(vol) {
  const sh = vol.fShape
  if (!sh) return null
  // Deduplicate identical shapes by volume name + shape type + quantized dims
  const parts = [sh._typename]
  for (const k of ['fDX','fDY','fDZ','fRmin','fRmax','fDz','fDx1','fDx2','fDy','fDy1','fDy2','fPhi1','fPhi2','fDphi','fNz','fNedges','fRmin1','fRmax1','fRmin2','fRmax2','fX','fY','fZ']) {
    const v = sh[k]
    if (v == null) continue
    if (ArrayBuffer.isView(v)) parts.push(k + ':' + [...v].map(n => Math.round(n * 10)).join(','))
    else if (typeof v === 'number') parts.push(k + ':' + Math.round(v * 10))
  }
  return parts.join('|')
}

function getOrCreateShape(vol) {
  const key = shapeKey(vol)
  if (!key) return -1
  const existing = shapeMap.get(key)
  if (existing) return existing.id
  const edges = shapeEdges(vol.fShape)
  if (!edges.length) return -1
  const id = shapeMap.size
  shapeMap.set(key, {id, edges, segCount: edges.length / 6})
  return id
}

function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0) & 255
}

// Per-subsystem depth & budget rules tuned for visual clarity down the Z beamline
const subCounts = [0, 0, 0, 0, 0, 0]
const MAX_PER_BUCKET = new Map()

function shouldEmit(vol, depth, pathNames) {
  const nodes = vol.fNodes?.arr || []
  const sz = shapeScale(vol.fShape)
  const p = pathNames.join('/')
  if (depth < 2) return 'descend'
  if (KIND === 'atlas') {
    // Skip giant outer air envelopes that are purely bounding cylinders
    if (depth === 2 && (vol.fName === 'MUCH' || vol.fName === 'MUC1' || vol.fName === 'MUC2' || vol.fName === 'CRYO' || vol.fName === 'TILE' || vol.fName === 'ACCB')) {
      return 'descend'
    }
    if (p.includes('PIPE')) return nodes.length === 0 ? 'emit' : 'descend'
    if (p.includes('INNE')) {
      if (nodes.length === 0 || depth >= 4 || sz < 16) return sz >= 5 ? 'emit' : 'skip'
      return 'descend'
    }
    if (p.includes('CENT/ACCB') || p.includes('CENT/ENDE')) {
      if (depth >= 4) return 'emit'
      return 'descend'
    }
    if (p.includes('CENT')) {
      if (nodes.length === 0 || depth >= 4 || sz < 22) return sz >= 8 ? 'emit' : 'skip'
      return 'descend'
    }
    if (p.includes('OUTE/WSEC') || p.includes('OUTE/WFSE') || p.includes('OUTE/FEET') || p.includes('OUTE/FEE1')) {
      if (nodes.length === 0 || depth >= 4 || sz < 30) return sz >= 12 ? 'emit' : 'skip'
      return 'descend'
    }
    if (p.includes('OUTE/MUC')) {
      if (nodes.length === 0 || depth >= 4 || sz < 28) return sz >= 14 ? 'emit' : 'skip'
      return 'descend'
    }
    // Forward shielding cones etc.
    if (nodes.length === 0 || depth >= 3) return sz >= 10 ? 'emit' : 'skip'
    return 'descend'
  } else {
    // CMS
    if (p.includes('OSWL') || p.includes('OZWL')) return 'skip' // cavern concrete walls
    if (p.includes('BEAM')) return nodes.length === 0 || depth >= 4 ? 'emit' : 'descend'
    if (p.includes('OQUA')) return nodes.length === 0 || depth >= 3 ? 'emit' : 'descend'
    if (p.includes('VCAL')) return nodes.length === 0 || depth >= 3 ? 'emit' : 'descend'
    if (p.includes('TRAK')) {
      if (nodes.length === 0 || depth >= 5 || sz < 14) return sz >= 5 ? 'emit' : 'skip'
      return 'descend'
    }
    if (p.includes('CALO')) {
      if (nodes.length === 0 || depth >= 5 || sz < 20) return sz >= 10 ? 'emit' : 'skip'
      return 'descend'
    }
    if (p.includes('MUON')) {
      if (nodes.length === 0 || depth >= 5 || sz < 24) return sz >= 12 ? 'emit' : 'skip'
      return 'descend'
    }
    return depth >= 4 ? 'emit' : 'descend'
  }
}

function walk(vol, mat, depth, pathNames) {
  if (!vol) return
  const action = shouldEmit(vol, depth, pathNames)
  if (action === 'skip') return
  if (action === 'emit') {
    const shapeId = getOrCreateShape(vol)
    if (shapeId < 0) return
    const subsys = classifySubsystem(KIND, pathNames)
    const {qx, qy, qz, qw, flip} = matToQuatAndFlip(mat)
    const accent = hashStr(pathNames.slice(0, 4).join('/'))
    instances.push({
      shapeId,
      x: mat[3], y: mat[7], z: mat[11],
      qx, qy, qz, qw, flip,
      subsys, accent,
    })
    subCounts[subsys]++
    return
  }
  const nodes = vol.fNodes?.arr || []
  for (const nd of nodes) {
    const childMat = matMul(mat, matFromTGeo(nd.fMatrix))
    walk(nd.fVolume, childMat, depth + 1, pathNames.concat(nd.fVolume.fName))
  }
}

walk(top, MAT_ID, 0, [top.fName])

// Group instances by shapeId and compute overall bounding box + total instanced edge count
const batches = new Map()
for (const inst of instances) {
  let list = batches.get(inst.shapeId)
  if (!list) { list = []; batches.set(inst.shapeId, list) }
  list.push(inst)
}

const shapesList = [...shapeMap.values()].sort((a, b) => a.id - b.id)
let totalTemplateSegs = 0, totalInstancedSegs = 0
let minZ = 1e9, maxZ = -1e9, maxR = 0
for (const sh of shapesList) {
  const list = batches.get(sh.id) || []
  totalTemplateSegs += sh.segCount
  totalInstancedSegs += sh.segCount * list.length
  for (const inst of list) {
    if (inst.z < minZ) minZ = inst.z
    if (inst.z > maxZ) maxZ = inst.z
    const r = Math.hypot(inst.x, inst.y)
    if (r > maxR) maxR = r
  }
}

console.log(`Baked ${KIND.toUpperCase()}:`)
console.log(`  Unique shapes: ${shapesList.length} (${totalTemplateSegs} template edge segments)`)
console.log(`  Instances:     ${instances.length} (${totalInstancedSegs} total instanced edge segments)`)
console.log(`  By subsystem [Pipe, Inner, Calo, Toroid, Muon, Fwd]:`, subCounts)
console.log(`  Bounds: Z=[${minZ.toFixed(0)}, ${maxZ.toFixed(0)}] cm, maxR=${maxR.toFixed(0)} cm`)

// Pack binary format ('CRN3' inside 'PSYZ' deflate envelope):
// Header (48 bytes):
//   0..3   'CRN3'
//   4..7   version = 1 (u32)
//   8..11  numShapes (u32)
//   12..15 numInstances (u32)
//   16..19 minZ_cm (f32)
//   20..23 maxZ_cm (f32)
//   24..27 maxR_cm (f32)
//   28..31 totalTemplateSegs (u32)
//   32..47 reserved
// Shape table (numShapes * 8 bytes):
//   uint32 segCount, uint32 instCount
// Shape edge data (totalTemplateSegs * 6 * float32):
//   [x0, y0, z0, x1, y1, z1] in cm
// Instance data grouped by shapeId (numInstances * 22 bytes):
//   float32 x, y, z  (12 bytes)
//   int16 qx, qy, qz, qw (8 bytes, scaled by 32767)
//   uint8 flags (bits 0..2 = subsys 0..5, bit 7 = reflection flip)
//   uint8 accent (0..255)

const headerSize = 48
const tableSize = shapesList.length * 8
const edgeDataSize = totalTemplateSegs * 6 * 4
const instDataSize = instances.length * 22
const rawBuf = Buffer.alloc(headerSize + tableSize + edgeDataSize + instDataSize)

rawBuf.write('CRN3', 0, 'ascii')
rawBuf.writeUInt32LE(1, 4)
rawBuf.writeUInt32LE(shapesList.length, 8)
rawBuf.writeUInt32LE(instances.length, 12)
rawBuf.writeFloatLE(minZ, 16)
rawBuf.writeFloatLE(maxZ, 20)
rawBuf.writeFloatLE(maxR, 24)
rawBuf.writeUInt32LE(totalTemplateSegs, 28)

let off = headerSize
for (const sh of shapesList) {
  const list = batches.get(sh.id) || []
  rawBuf.writeUInt32LE(sh.segCount, off); off += 4
  rawBuf.writeUInt32LE(list.length, off); off += 4
}
for (const sh of shapesList) {
  for (let i = 0; i < sh.edges.length; i++) {
    rawBuf.writeFloatLE(sh.edges[i], off); off += 4
  }
}
const q16 = v => Math.max(-32767, Math.min(32767, Math.round(v * 32767)))
for (const sh of shapesList) {
  const list = batches.get(sh.id) || []
  for (const inst of list) {
    rawBuf.writeFloatLE(inst.x, off); off += 4
    rawBuf.writeFloatLE(inst.y, off); off += 4
    rawBuf.writeFloatLE(inst.z, off); off += 4
    rawBuf.writeInt16LE(q16(inst.qx), off); off += 2
    rawBuf.writeInt16LE(q16(inst.qy), off); off += 2
    rawBuf.writeInt16LE(q16(inst.qz), off); off += 2
    rawBuf.writeInt16LE(q16(inst.qw), off); off += 2
    rawBuf.writeUInt8((inst.subsys & 7) | (inst.flip ? 128 : 0), off); off += 1
    rawBuf.writeUInt8(inst.accent & 255, off); off += 1
  }
}
if (off !== rawBuf.length) throw new Error(`Offset mismatch: ${off} != ${rawBuf.length}`)

const deflated = zlib.deflateRawSync(rawBuf, {level: 9})
const outBuf = Buffer.alloc(12 + deflated.length)
outBuf.write('PSYZ', 0, 'ascii')
outBuf.writeUInt32LE(rawBuf.length, 4)
outBuf.writeUInt32LE(0, 8)
deflated.copy(outBuf, 12)

fs.mkdirSync(path.dirname(OUTPUT), {recursive: true})
fs.writeFileSync(OUTPUT, outBuf)
console.log(`Wrote ${OUTPUT}: ${(outBuf.length / 1024).toFixed(1)} KB deflated (raw ${(rawBuf.length / 1024).toFixed(1)} KB, ratio ${(rawBuf.length / outBuf.length).toFixed(2)}x)`)
