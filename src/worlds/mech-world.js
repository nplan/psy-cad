// =====================================================================================
//  WORLD: MECHANICAL — B-rep edges from an open STEP assembly, shown as a gallery of
//  copies the camera glides past. Copies alternate left/right of the flight lane,
//  turn slowly on a turntable and cycle between assembled and exploded, part by part.
//
//  Everything here is driven by time and flight distance only. Music reaches this
//  world through the shared line shader (glow, per-part glints), never through
//  position, rotation, explode or camera motion.
// =====================================================================================
import {fetchPsyz, wrapPhase} from '../fly3d.js'
import {parseMech} from './mech-parse.js'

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

const TAU = Math.PI * 2
const TURN_RATE = 0.26          // rad/s at Turntable = 1
const CYCLE_SECONDS = 15        // one explode → assemble → explode cycle
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// Display size: copies are shown at most this radius (world units) so a whole copy
// fits beside the lane at a 70° FOV instead of being cut off at the screen edge.
const DISPLAY_RADIUS = 1.15
const LANE_CLEAR = 0.38         // gap between the flight line and the nearest part

/** Column-major T(tx,ty,tz) · Ry(a) · S(k) */
function modelTurn(out, tx, ty, tz, a, k = 1) {
  const c = Math.cos(a) * k, s = Math.sin(a) * k
  out[0] = c;  out[1] = 0; out[2] = -s; out[3] = 0
  out[4] = 0;  out[5] = k; out[6] = 0;  out[7] = 0
  out[8] = s;  out[9] = 0; out[10] = c; out[11] = 0
  out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1
  return out
}

export class MechFlyWorld {
  constructor(fly, kind) {
    this.fly = fly
    this.kind = kind
    this.spec = KINDS[kind]
    this.ready = false
    this.meta = {id: 'mech-' + kind, name: this.spec.name, credit: this.spec.credit}
    this.stats = {}
    this.turnPhase = 0
    this.cyclePhase = 0
    this.model = new Float32Array(16)
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('LOADING ' + this.spec.name.toUpperCase() + ' EDGES')
    const raw = await fetchPsyz(this.spec.file)
    const parsed = parseMech(raw)
    this.vao = this.fly.createLineVAO(parsed.lines, parsed.explode)
    this.length = parsed.length
    this.height = parsed.height
    this.radius = Math.max(0.5, parsed.radiusXZ)
    const st = parsed.stats
    this.stats = {
      segments: parsed.n,
      baked: st.sourceSegs,
      format: st.format,
      edges: st.keptChains,
      parts: st.parts,
      length: +parsed.length.toFixed(2),
      source: this.spec.credit,
    }
    this.ready = true
  }

  render(ctx) {
    if (!this.ready) return
    const {gl} = this.fly
    const {cfg, flyZ, frame} = ctx
    const dt = Math.min(0.1, Math.max(0, ctx.dt || 0))

    const spacing = cfg.mechSpacing ?? 1
    const lane = cfg.mechLane ?? 1
    const density = Math.max(0.2, Math.min(1, cfg.mechDensity ?? 1))
    const E = Math.max(0, cfg.mechExplode ?? 0.55)
    const turn = cfg.mechTurn ?? 0.6

    // Integrated phases: changing a knob changes speed, never jumps the pose.
    this.turnPhase = (this.turnPhase + dt * TURN_RATE * turn) % TAU
    this.cyclePhase = (this.cyclePhase + dt * TAU / CYCLE_SECONDS) % TAU

    const scale = Math.min(1, DISPLAY_RADIUS / this.radius)
    const R = this.radius * scale
    const footprint = Math.max(this.length * scale, 2 * R)
    // Neighbouring copies sit on opposite sides, so they may overlap a little in z.
    const zStep = spacing * (0.62 * footprint + 0.55)
    // Copies are assembled when they pass the camera (explode fades out inside ~3 units),
    // so the lane only has to clear the assembled radius plus a small explode margin.
    const laneX = lane * (R * (1 + 0.12 * E) + LANE_CLEAR)
    const fogEnd = frame.fogEnd
    const reach = R * (1 + 0.12 * E) + 0.3      // behind the camera: assembled copies only
    const ahead = fogEnd + R * 0.6             // past this a copy is fully fogged out
    const kMin = Math.floor((flyZ - reach) / zStep)
    const kMax = Math.ceil((flyZ + ahead) / zStep)
    const n = this.vao.count

    const pLine = this.fly.progLine
    this.fly.bindCommon(pLine, frame)
    gl.uniform1f(pLine.u.uLineWidth, frame.lineWidth * 0.85)
    gl.bindVertexArray(this.vao.vao)
    for (let k = kMin; k <= kMax; k++) {
      const dist = k * zStep - flyZ          // flight distance ahead of the camera
      if (dist < -reach || dist > ahead) continue
      const side = (((k % 2) + 2) % 2) ? 1 : -1
      const far = smooth(1.2, fogEnd * 0.9, dist)
      // Explode/assemble: a slow per-copy cycle with holds at both ends, plus more
      // separation far away so copies arrive as a cloud of parts and settle as they near.
      const w = 0.5 - 0.5 * Math.cos(this.cyclePhase + k * 1.9)
      const cyc = smooth(0.12, 0.88, w)
      const near = smooth(0.8, 3.2, dist)   // 0 beside / behind the camera, 1 from ~3 units out
      const e = E * (0.12 + (0.58 * cyc + 0.45 * far) * near)
      const tx = side * laneX
      const ty = -0.08 + 0.1 * Math.sin(k * 1.3)
      const angle = this.turnPhase * (k % 3 === 0 ? -1 : 1) + k * 2.1
      gl.uniformMatrix4fv(pLine.u.uModel, false, modelTurn(this.model, tx, ty, flyZ - k * zStep, angle, scale))
      gl.uniform1f(pLine.u.uExplode, e)
      gl.uniform1f(pLine.u.uHue, wrapPhase(frame.hue + k * 0.31))
      // LOD: the parser orders whole edges by importance, so a prefix stays clean.
      const lod = 1 - 0.62 * smooth(1.5, fogEnd * 0.9, dist) - 0.3 * smooth(0, -reach, dist)
      const count = Math.max(1, Math.floor(n * density * lod))
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count)
    }
    gl.uniform1f(pLine.u.uExplode, 0)
  }
}
