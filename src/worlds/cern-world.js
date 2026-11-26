// =====================================================================================
//  WORLD 2: CERN DETECTOR — Infinite beam-axis wireframe fly-through of real CERN
//  ATLAS (and CMS) detector geometry from ROOT TGeo, rendered with GPU instancing.
// =====================================================================================
import {fetchPsyz, mat4Plane} from '../fly3d.js'

const hash1 = x => { const s = Math.sin(x * 91.7 + 173.3) * 43758.5453123; return s - Math.floor(s) }

function parseDetectorBinary(buf, gl) {
  const dv = new DataView(buf)
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
  if (magic !== 'CRN3') throw new Error('Invalid CERN detector binary: ' + magic)
  const numShapes = dv.getUint32(8, true)
  const numInstances = dv.getUint32(12, true)
  const minZ = dv.getFloat32(16, true)
  const maxZ = dv.getFloat32(20, true)
  const maxR = dv.getFloat32(24, true)
  const totalTemplateSegs = dv.getUint32(28, true)

  let off = 48
  const shapeInfo = new Array(numShapes)
  for (let i = 0; i < numShapes; i++) {
    shapeInfo[i] = {
      segCount: dv.getUint32(off, true),
      instCount: dv.getUint32(off + 4, true),
    }
    off += 8
  }

  // Read all template segment coordinates [x0,y0,z0, x1,y1,z1]
  const rawSegs = new Float32Array(totalTemplateSegs * 6)
  for (let i = 0; i < rawSegs.length; i++) {
    rawSegs[i] = dv.getFloat32(off, true)
    off += 4
  }

  // Read all instance records grouped by shape
  const shapeInsts = new Array(numShapes)
  for (let s = 0; s < numShapes; s++) {
    const n = shapeInfo[s].instCount
    const list = new Array(n)
    for (let j = 0; j < n; j++) {
      const x = dv.getFloat32(off, true)
      const y = dv.getFloat32(off + 4, true)
      const z = dv.getFloat32(off + 8, true)
      const qx = dv.getInt16(off + 12, true) / 32767
      const qy = dv.getInt16(off + 14, true) / 32767
      const qz = dv.getInt16(off + 16, true) / 32767
      const qw = dv.getInt16(off + 18, true) / 32767
      const flags = dv.getUint8(off + 20)
      const accent = dv.getUint8(off + 21) / 255
      off += 22
      list[j] = {x, y, z, qx, qy, qz, qw, flags, accent}
    }
    shapeInsts[s] = list
  }

  // Expand template segments into 6-vertex quads for screen-space thick lines:
  // Separate repeated shapes (instCount >= 2, true GPU instancing!) from singletons (merged into 1 static draw!)
  const BATCH_MIN = 8 // merge low-multiplicity shapes into 1 static batch; GPU-instance shapes with >8 copies
  let instVertCount = 0
  let instEntryCount = 0
  let singleSegCount = 0
  for (let s = 0; s < numShapes; s++) {
    const {segCount, instCount} = shapeInfo[s]
    if (instCount === 0 || segCount === 0) continue
    if (instCount <= BATCH_MIN) singleSegCount += segCount * instCount
    else {
      instVertCount += segCount * 6
      instEntryCount += instCount
    }
  }

  // Build shared VBOs for repeated instanced shapes (8 floats per vertex: p0(3), p1(3), corner(2))
  const vData = new Float32Array(instVertCount * 8)
  const iData = new Float32Array(instEntryCount * 9) // pos(3), quat(4), meta(2)
  const batches = []

  // Also merge singletons into one fast static-instance VBO (10 floats/seg for VS_LINE3D or 1 instanced batch!)
  // Wait: baking singletons directly into world-transformed segments for VS_INST_WIRE with 1 identity instance per subsys
  // OR even cleaner: keep a single shared VAO for singletons where each segment has its own color/meta!
  // Let's bake singletons as 10-float line segments for VS_LINE3D -> drawn in ONE single drawArraysInstanced call!
  const singleData = new Float32Array(singleSegCount * 10)
  let sOff = 0

  const qrot = (q, x, y, z) => {
    const tx = 2 * (q.qy * z - q.qz * y)
    const ty = 2 * (q.qz * x - q.qx * z)
    const tz = 2 * (q.qx * y - q.qy * x)
    return [
      x + q.qw * tx + (q.qy * tz - q.qz * ty),
      y + q.qw * ty + (q.qz * tx - q.qx * tz),
      z + q.qw * tz + (q.qx * ty - q.qy * tx),
    ]
  }

  const CORNERS = [
    0, -1,  1, -1,  1,  1,
    0, -1,  1,  1,  0,  1,
  ]

  let segCursor = 0
  let vCursor = 0
  let iCursor = 0

  for (let s = 0; s < numShapes; s++) {
    const {segCount, instCount} = shapeInfo[s]
    const segStart = segCursor
    segCursor += segCount
    if (instCount === 0 || segCount === 0) continue

    if (instCount <= BATCH_MIN) {
      for (const inst of shapeInsts[s]) {
        const flip = (inst.flags & 128) ? -1 : 1
        const subsys = inst.flags & 7
        const role = subsys === 0 ? 3 : subsys === 1 ? 0 : subsys === 2 ? 2 : subsys === 3 ? 1 : subsys === 4 ? 4 : 5
        const alpha = subsys === 0 ? 0.42 : subsys === 1 ? 0.16 : subsys === 2 ? 0.09 : subsys === 3 ? 0.22 : 0.13
        for (let e = 0; e < segCount; e++) {
          const b = (segStart + e) * 6
          const p0 = qrot(inst, rawSegs[b] * flip, rawSegs[b + 1], rawSegs[b + 2])
          const p1 = qrot(inst, rawSegs[b + 3] * flip, rawSegs[b + 4], rawSegs[b + 5])
          singleData[sOff++] = p0[0] + inst.x
          singleData[sOff++] = p0[1] + inst.y
          singleData[sOff++] = p0[2] + inst.z
          singleData[sOff++] = p1[0] + inst.x
          singleData[sOff++] = p1[1] + inst.y
          singleData[sOff++] = p1[2] + inst.z
          singleData[sOff++] = subsys === 0 ? 4.5 : 3.2 // width in cm
          singleData[sOff++] = alpha
          singleData[sOff++] = role
          singleData[sOff++] = inst.accent
        }
      }
      continue
    }

    const firstVert = vCursor
    for (let e = 0; e < segCount; e++) {
      const b = (segStart + e) * 6
      const x0 = rawSegs[b], y0 = rawSegs[b + 1], z0 = rawSegs[b + 2]
      const x1 = rawSegs[b + 3], y1 = rawSegs[b + 4], z1 = rawSegs[b + 5]
      for (let c = 0; c < 6; c++) {
        const k = (vCursor + c) * 8
        vData[k] = x0; vData[k + 1] = y0; vData[k + 2] = z0
        vData[k + 3] = x1; vData[k + 4] = y1; vData[k + 5] = z1
        vData[k + 6] = CORNERS[c * 2]; vData[k + 7] = CORNERS[c * 2 + 1]
      }
      vCursor += 6
    }

    const firstInst = iCursor
    // Track primary subsystem for this batch so priority subsystems stay visible at lower density
    let minSub = 5
    for (const inst of shapeInsts[s]) {
      const k = iCursor * 9
      iData[k] = inst.x; iData[k + 1] = inst.y; iData[k + 2] = inst.z
      iData[k + 3] = inst.qx; iData[k + 4] = inst.qy; iData[k + 5] = inst.qz; iData[k + 6] = inst.qw
      iData[k + 7] = inst.flags; iData[k + 8] = inst.accent
      const sub = inst.flags & 7
      if (sub < minSub) minSub = sub
      iCursor++
    }

    batches.push({
      firstVert,
      vertCount: segCount * 6,
      firstInst,
      instCount,
      subsys: minSub,
    })
  }

  // Upload GPU buffers for repeated instanced batches
  const vboVerts = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vboVerts)
  gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW)

  const vboInsts = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vboInsts)
  gl.bufferData(gl.ARRAY_BUFFER, iData, gl.STATIC_DRAW)

  // One VAO per repeated batch (since WebGL2 drawArraysInstanced doesn't have baseInstance)
  const batchVAOs = batches.map(b => {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)

    gl.bindBuffer(gl.ARRAY_BUFFER, vboVerts)
    const vStride = 8 * 4
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, vStride, 0); gl.vertexAttribDivisor(0, 0)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, vStride, 12); gl.vertexAttribDivisor(1, 0)
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, vStride, 24); gl.vertexAttribDivisor(2, 0)

    gl.bindBuffer(gl.ARRAY_BUFFER, vboInsts)
    const iStride = 9 * 4
    const baseOff = b.firstInst * iStride
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, iStride, baseOff + 0); gl.vertexAttribDivisor(3, 1)
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, iStride, baseOff + 12); gl.vertexAttribDivisor(4, 1)
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 2, gl.FLOAT, false, iStride, baseOff + 28); gl.vertexAttribDivisor(5, 1)

    gl.bindVertexArray(null)
    return {...b, vao}
  })

  return {
    vboVerts, vboInsts, batchVAOs, singleData,
    minZ, maxZ, maxR,
    numShapes, numInstances, totalTemplateSegs,
    repeatedBatches: batchVAOs.length,
    singletonSegs: singleSegCount,
  }
}

export class CernFlyWorld {
  constructor(fly, variant = 'atlas') {
    this.fly = fly
    this.variant = variant // 'atlas' | 'cms' | 'chain'
    this.ready = false
    this.detectors = {}
    this.meta = variant === 'cms'
      ? {id: 'cern-cms', name: 'CERN CMS Detector', credit: 'Geometry: CERN CMS via ROOT (license unspecified)'}
      : variant === 'chain'
        ? {id: 'cern-chain', name: 'CERN ATLAS + CMS Chain', credit: 'Geometry: CERN ATLAS & CMS via ROOT (license unspecified)'}
        : {id: 'cern-atlas', name: 'CERN ATLAS Detector', credit: 'Geometry: CERN ATLAS via ROOT (license unspecified)'}
    this.guideRingVAO = null
    this.stats = {}
  }

  async loadOne(kind, onStatus) {
    if (this.detectors[kind]) return this.detectors[kind]
    const url = kind === 'cms' ? './data/cern-cms.bin' : './data/cern-atlas.bin'
    onStatus && onStatus(`FETCHING CERN ${kind.toUpperCase()}`)
    const raw = await fetchPsyz(url)
    onStatus && onStatus(`BUILDING ${kind.toUpperCase()} WIREFRAME`)
    const det = parseDetectorBinary(raw, this.fly.gl)
    det.singleVAO = det.singleData.length ? this.fly.createLineVAO(det.singleData) : null
    det.singleData = null
    // Scale cm -> world units so detector cavern radius ~ 4.4 world units
    det.cmScale = kind === 'cms' ? (1 / 170) : (1 / 245)
    det.halfLen = Math.max(Math.abs(det.minZ), Math.abs(det.maxZ)) * det.cmScale
    this.detectors[kind] = det
    return det
  }

  buildBeamGuides() {
    if (this.guideRingVAO) return
    // Subtle luminous beamline guide rings + 4 axial rails connecting consecutive detector cavities
    const segs = []
    const add = (x0, y0, z0, x1, y1, z1, w, a, r, seed) => {
      segs.push(x0, y0, z0, x1, y1, z1, w, a, r, seed)
    }
    const ringCount = 6
    for (let r = 0; r < ringCount; r++) {
      const z = (r / (ringCount - 1) - 0.5) * 2.0
      const rad = 0.24 + (r % 2) * 0.08
      const steps = 20
      for (let i = 0; i < steps; i++) {
        const a0 = (i / steps) * Math.PI * 2, a1 = ((i + 1) / steps) * Math.PI * 2
        add(Math.cos(a0) * rad, Math.sin(a0) * rad, z, Math.cos(a1) * rad, Math.sin(a1) * rad, z, 0.008, 0.55, 3, i / steps)
      }
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      const x = Math.cos(a) * 0.26, y = Math.sin(a) * 0.26
      add(x, y, -1.0, x, y, 1.0, 0.006, 0.45, 3, i * 0.25)
    }
    this.guideRingVAO = this.fly.createLineVAO(new Float32Array(segs))
  }

  async load(onStatus) {
    if (this.ready) return
    if (this.variant === 'chain') {
      await this.loadOne('atlas', onStatus)
      await this.loadOne('cms', onStatus)
      const a = this.detectors.atlas, c = this.detectors.cms
      this.stats = {
        shapes: a.numShapes + c.numShapes,
        instances: a.numInstances + c.numInstances,
        batches: a.repeatedBatches + c.repeatedBatches,
      }
    } else {
      const d = await this.loadOne(this.variant === 'cms' ? 'cms' : 'atlas', onStatus)
      this.stats = {
        shapes: d.numShapes,
        instances: d.numInstances,
        batches: d.repeatedBatches,
      }
    }
    this.buildBeamGuides()
    this.ready = true
  }

  render(ctx) {
    if (!this.ready) return
    const {gl} = this.fly
    const {cfg, flyZ, frame} = ctx

    const primary = this.detectors[this.variant === 'cms' ? 'cms' : 'atlas']
    const zStretch = Math.max(0.45, cfg.flySpacing)
    const period = primary.halfLen * 2.04 * zStretch
    const fogEnd = frame.fogEnd * 1.25
    const detFrame = {...frame, fogStart: frame.fogStart * 1.1, fogEnd, nearFade0: 0.22, nearFade1: 0.85}
    const density = Math.max(0.15, Math.min(1.0, cfg.flyDensity))

    const kMin = Math.floor((flyZ - period * 0.52) / period)
    const kMax = Math.floor((flyZ + fogEnd + period * 0.48) / period)

    const pWire = this.fly.progInstWire
    const pLine = this.fly.progLine

    for (let k = kMin; k <= kMax; k++) {
      const det = this.variant === 'chain'
        ? ((k & 1) === 0 ? this.detectors.atlas : this.detectors.cms)
        : primary
      const zCenter = -k * period
      const detHalf = det.halfLen * zStretch
      const dNear = -zCenter - detHalf
      const dFar = -zCenter + detHalf
      if (dFar < flyZ - 0.1 || dNear > flyZ + fogEnd) continue
      const sXY = det.cmScale
      const sZ = det.cmScale * zStretch * ((k & 1) ? -1 : 1)
      // Rotate each successive detector around the beam axis by 22.5° (8-fold toroid harmonic!)
      const rotZ = k * (Math.PI / 8) + (hash1(k * 4.1) - 0.5) * 0.08
      const model = mat4Plane(0, 0, zCenter, rotZ, sXY, sXY, sZ)
      const hueOff = k * 0.52

      // 1. Draw all repeated volumes using TRUE WebGL2 GPU instancing
      this.fly.bindCommon(pWire, detFrame)
      gl.uniformMatrix4fv(pWire.u.uModule, false, model)
      gl.uniform1f(pWire.u.uHue, frame.hue + hueOff)

      for (let bi = 0; bi < det.batchVAOs.length; bi++) {
        const b = det.batchVAOs[bi]
        const keepFull = b.subsys === 0 || b.subsys === 3
        const instN = keepFull ? b.instCount : Math.max(1, Math.floor(b.instCount * density))
        gl.bindVertexArray(b.vao)
        gl.drawArraysInstanced(gl.TRIANGLES, b.firstVert, b.vertCount, instN)
      }

      // 2. Draw merged singleton volumes + beamline bridge guides
      this.fly.bindCommon(pLine, detFrame)
      if (det.singleVAO && det.singleVAO.count) {
        gl.uniformMatrix4fv(pLine.u.uModel, false, model)
        gl.uniform1f(pLine.u.uHue, frame.hue + hueOff)
        gl.bindVertexArray(det.singleVAO.vao)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, Math.max(1, Math.floor(det.singleVAO.count * density)))
      }
      if (this.guideRingVAO && cfg.flyVias > 0.05) {
        const bridgeD = k * period + period * 0.5
        if (bridgeD > flyZ - 1.5 && bridgeD < flyZ + fogEnd) {
          const bridgeModel = mat4Plane(0, 0, -bridgeD, rotZ * 0.5, 1.0, 1.0, period * 0.08)
          gl.uniformMatrix4fv(pLine.u.uModel, false, bridgeModel)
          gl.uniform1f(pLine.u.uHue, frame.hue + hueOff + 0.3)
          gl.bindVertexArray(this.guideRingVAO.vao)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.guideRingVAO.count)
        }
      }
    }
  }
}
