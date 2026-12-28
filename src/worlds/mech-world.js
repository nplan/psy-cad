// =====================================================================================
//  WORLD: MECHANICAL — exact B-rep edges from an open STEP assembly (MCH3),
//  repeated as an infinite assembly line. Motion knobs live in main.js.
// =====================================================================================
import {fetchPsyz, mat4Plane, wrapPhase} from '../fly3d.js'

const KINDS = {
  voron: {
    file: 'data/mech-voron.bin',
    name: 'Voron 2.4r2',
    credit: 'Assembly: Voron 2.4r2 (GPL-3.0)',
  },
  neoracer: {
    file: 'data/mech-neoracer.bin',
    name: 'NeoRacer',
    credit: 'Assembly: NeoRacer full vehicle (CERN-OHL-S-2.0)',
  },
}

const ROLE_W = [0.0024, 0.0028, 0.0022, 0.0034, 0.0032]
const ROLE_A = [0.38, 0.34, 0.42, 0.62, 0.55]

function parseMch3(buffer) {
  const u8 = new Uint8Array(buffer)
  if (u8[0] !== 77 || u8[1] !== 67 || u8[2] !== 72 || u8[3] !== 51) throw new Error('Not an MCH3 assembly')
  const dv = new DataView(buffer)
  const n = dv.getUint32(4, true)
  const bounds = []
  for (let i = 0; i < 6; i++) bounds.push(dv.getFloat32(8 + i * 4, true))
  const span = [Math.max(1e-6, bounds[3] - bounds[0]), Math.max(1e-6, bounds[4] - bounds[1]), Math.max(1e-6, bounds[5] - bounds[2])]
  const lines = new Float32Array(n * 10)
  let o = 32
  for (let i = 0; i < n; i++) {
    const qx0 = dv.getUint16(o, true); const qy0 = dv.getUint16(o + 2, true); const qz0 = dv.getUint16(o + 4, true)
    const qx1 = dv.getUint16(o + 6, true); const qy1 = dv.getUint16(o + 8, true); const qz1 = dv.getUint16(o + 10, true)
    const role = u8[o + 12] & 7
    o += 13
    const x0 = bounds[0] + (qx0 / 65535) * span[0]
    const y0 = bounds[1] + (qy0 / 65535) * span[1]
    const z0 = bounds[2] + (qz0 / 65535) * span[2]
    const x1 = bounds[0] + (qx1 / 65535) * span[0]
    const y1 = bounds[1] + (qy1 / 65535) * span[1]
    const z1 = bounds[2] + (qz1 / 65535) * span[2]
    const k = i * 10
    const w = ROLE_W[role] || 0.0024
    const a = ROLE_A[role] || 0.36
    lines[k] = x0; lines[k + 1] = y0; lines[k + 2] = z0
    lines[k + 3] = x1; lines[k + 4] = y1; lines[k + 5] = z1
    lines[k + 6] = w; lines[k + 7] = a; lines[k + 8] = role; lines[k + 9] = (i % 64) / 64
  }
  // The bake is longest-edge first. Keep that silhouette, then stride the rest
  // so fasteners and fillets survive the draw budget.
  const STRUCT = 7000
  const DETAIL = 11000
  const cap = Math.min(n, STRUCT + DETAIL)
  if (n > cap) {
    const kept = new Float32Array(cap * 10)
    const structN = Math.min(STRUCT, n)
    kept.set(lines.subarray(0, structN * 10), 0)
    const detailN = cap - structN
    const rest = n - structN
    const step = rest / detailN
    for (let i = 0; i < detailN; i++) {
      const src = (structN + Math.min(rest - 1, (i * step) | 0)) * 10
      kept.set(lines.subarray(src, src + 10), (structN + i) * 10)
    }
    return {lines: kept, n: cap, bounds, length: Math.max(0.8, bounds[5] - bounds[2]), sourceSegs: n}
  }
  return {lines, n, bounds, length: Math.max(0.8, bounds[5] - bounds[2]), sourceSegs: n}
}

export class MechFlyWorld {
  constructor(fly, kind) {
    this.fly = fly
    this.kind = kind
    this.spec = KINDS[kind]
    this.ready = false
    this.meta = {id: 'mech-' + kind, name: this.spec.name, credit: this.spec.credit}
    this.stats = {}
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('LOADING ' + this.spec.name.toUpperCase() + ' EDGES')
    const raw = await fetchPsyz(this.spec.file)
    const parsed = parseMch3(raw)
    this.vao = this.fly.createLineVAO(parsed.lines)
    this.length = parsed.length
    this.stats = {segments: parsed.n, baked: parsed.sourceSegs, length: +parsed.length.toFixed(2), source: this.spec.credit}
    this.ready = true
  }

  render(ctx) {
    if (!this.ready) return
    const {gl} = this.fly
    const {cfg, flyZ, frame} = ctx
    const spacing = cfg.mechSpacing ?? 1
    const gap = 0.42 * spacing
    const period = this.length + gap
    const density = Math.max(0.2, Math.min(1, cfg.mechDensity ?? 1))
    const explode = cfg.mechExplode ?? 0
    const yaw = cfg.mechYaw ?? 0
    const count = Math.max(1, Math.floor(this.vao.count * density))
    const fogEnd = frame.fogEnd
    const kMin = Math.floor((flyZ - this.length) / period) - 1
    const kMax = Math.floor((flyZ + fogEnd) / period) + 1
    const pLine = this.fly.progLine
    this.fly.bindCommon(pLine, frame)
    gl.uniform1f(pLine.u.uLineWidth, frame.lineWidth * 0.85)
    gl.bindVertexArray(this.vao.vao)
    for (let k = kMin; k <= kMax; k++) {
      // Camera-relative: the copy at flight distance k·period sits at view z = flyZ - k·period.
      const z0 = flyZ - k * period
      const nearDist = k * period - this.length * 0.5 - flyZ
      const farDist = k * period + this.length * 0.5 - flyZ
      if (farDist < -0.35 || nearDist > fogEnd) continue
      const spin = Math.sin(k * 1.7) * yaw * 0.55
      const sx = 1 + explode * 0.42
      const sy = 1 + explode * 0.18
      const ox = Math.sin(k * 0.9) * explode * 0.55
      const oy = Math.cos(k * 0.6) * explode * 0.28
      const model = mat4Plane(ox, oy, z0, spin, sx, sy, 1)
      gl.uniformMatrix4fv(pLine.u.uModel, false, model)
      gl.uniform1f(pLine.u.uHue, wrapPhase(frame.hue + k * 0.31))
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count)
    }
  }
}
