// =====================================================================================
//  WORLD: MECHANICAL — interior fly-through of the REXUS FENRIR sounding-rocket
//  experiment module (open STEP assembly, CERN-OHL-P-2.0), baked to B-rep edges.
//
//  Copies of the module are stacked nose to tail along the flight axis, centred on it,
//  so the camera flies straight through the circular fuselage: the outer rings and
//  bulkhead rims frame the view as a tunnel and the fog shows the next stages coming.
//
//  Each module opens as the camera flies towards and through it: whole subassemblies slide
//  straight outward in step with the flight (src/worlds/mech-explode.js has the rules). The
//  shell and the frames stay in place, and nothing is ever cut or taken apart. Whatever still crosses the
//  corridor right at the lens fades, which at the default Explode is most of the interior.
//
//  Everything here is driven by time and flight distance only. Music reaches this
//  world through the shared line shader (colour, glow, glints), never through
//  position, rotation, slides, roll or camera motion.
// =====================================================================================
import {fetchPsyz, wrapPhase, inWindow} from '../fly3d.js'
import {parseMechSteps} from './mech-parse.js'
import {paced, pause} from '../steps.js'
import {EXPLODE, moduleOpen} from './mech-explode.js'

const KINDS = {
  fenrir: {
    file: 'data/mech-fenrir.bin',
    name: 'FENRIR Rocket',
    credit: 'Assembly: REXUS FENRIR experiment module V31, Project FENRIR (CERN-OHL-P-2.0)',
  },
}

const TAU = Math.PI * 2
const SHELL_RADIUS = 1.2        // world radius of the fuselage: frames a 62° view as a tunnel
const CORRIDOR = 0.42           // world radius cleared around the flight axis at Corridor = 1
const ROLL_RATE = 0.07          // rad/s of the slow continuous roll at Roll = 1
const ALT_ANGLE = 0.26          // alternating axial offset between neighbouring modules (rad)
const PART_FULL = 0.55          // Explode value that exactly clears the corridor
const ALPHA = 0.85             // base line alpha inside the tunnel (dense, additive)
const NEAR_DIST = 4.2           // modules closer than this draw the finely stepped curves
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Column-major T(tx,ty,tz) · Rz(a) · S(k): the model's long axis is the flight axis. */
function modelRoll(out, tx, ty, tz, a, k = 1) {
  const c = Math.cos(a) * k, s = Math.sin(a) * k
  out[0] = c;  out[1] = s;  out[2] = 0;  out[3] = 0
  out[4] = -s; out[5] = c;  out[6] = 0;  out[7] = 0
  out[8] = 0;  out[9] = 0;  out[10] = k; out[11] = 0
  out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1
  return out
}

/** Segments of `ends` that hold the same whole edges as this share of the near mesh. */
function edgePrefix(nearEnds, ends, share) {
  const want = nearEnds[nearEnds.length - 1] * share
  let lo = 0, hi = nearEnds.length - 1
  while (lo < hi) { const m = (lo + hi) >> 1; if (nearEnds[m] >= want) hi = m; else lo = m + 1 }
  return ends[lo]
}

export class MechFlyWorld {
  constructor(fly, kind = 'fenrir') {
    this.fly = fly
    this.kind = KINDS[kind] ? kind : 'fenrir'
    this.spec = KINDS[this.kind]
    this.ready = false
    this.meta = {id: 'mech-' + this.kind, name: this.spec.name, credit: this.spec.credit}
    this.stats = {}
    this.rollPhase = 0
    this.model = new Float32Array(16)
    this.layout = {n: 0, at: [], scale: 0, zStep: 0, partR: 0, part: 0}   // last frame's layout, see `last`
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('LOADING ' + this.spec.name.toUpperCase() + ' EDGES')
    const raw = await fetchPsyz(this.spec.file)
    const parsed = await paced(parseMechSteps(raw))
    // Same edges in the same order, at two curve resolutions.
    const upload = m => ({...this.fly.createLineVAO(m.lines, m.slide), ends: m.ends})
    this.near = upload(parsed.near)
    await pause()
    this.far = upload(parsed.far)
    this.length = parsed.length                   // model units along the axis
    this.radius = Math.max(0.3, parsed.radiusXY)  // model units about the axis
    const st = parsed.stats
    this.stats = {
      segments: parsed.n,
      farSegments: parsed.far.n,
      baked: st.sourceSegs,
      format: st.format,
      edges: st.keptChains,
      parts: st.parts,
      units: st.units,
      frameUnits: st.frameUnits,
      assemblies: st.assemblies,
      length: +parsed.length.toFixed(2),
      radius: +parsed.radiusXY.toFixed(2),
      source: this.spec.credit,
    }
    this.ready = true
  }

  /** Last frame's layout, for tests (__viz.world().last). Built only when asked for. */
  get last() {
    const {n, at, scale, zStep, partR, part} = this.layout
    return {scale, zStep, partR, part, drawn: at.slice(0, n).map(d => ({k: d.k, dist: +d.dist.toFixed(3), count: d.count, open: d.open}))}
  }

  render(ctx) {
    if (!this.ready) return
    const {gl} = this.fly
    const {cfg, flyZ, frame} = ctx
    const dt = Math.min(0.1, Math.max(0, ctx.dt || 0))

    const spacing = cfg.mechSpacing ?? 1
    const corridor = cfg.mechLane ?? 1
    const density = Math.max(0.2, Math.min(1, cfg.mechDensity ?? 1))
    const E = Math.max(0, cfg.mechExplode ?? PART_FULL)
    const roll = cfg.mechTurn ?? 0.6

    // Integrated phases: changing a knob changes speed, never jumps the pose.
    this.rollPhase = (this.rollPhase + dt * ROLL_RATE * roll) % TAU

    const scale = SHELL_RADIUS / this.radius
    const lenW = this.length * scale
    // Spacing 1 stacks modules nose to tail (a continuous rocket); more opens gaps.
    const zStep = lenW * (0.72 + 0.28 * spacing)
    const fogEnd = frame.fogEnd
    const behind = lenW * 0.6 + 0.4          // the module the camera is inside still draws
    const ahead = fogEnd + lenW * 0.5
    const kMin = Math.floor((flyZ - behind) / zStep)
    const kMax = Math.ceil((flyZ + ahead) / zStep)

    // Slides in model units. Explode 0.55 clears the corridor exactly, more opens it wider.
    const partR = (CORRIDOR * Math.max(0.3, corridor)) / scale
    const part = E / PART_FULL

    const pLine = this.fly.progLine
    const u = pLine.u
    this.fly.bindCommon(pLine, frame)
    gl.uniform1f(u.uLineWidth, frame.lineWidth * 0.9)
    // Inside the fuselage many edges overlap on screen: a lower base alpha keeps the
    // additive blend crisp instead of washing out, and parts passing right at the lens
    // dissolve a little earlier than in the open worlds.
    gl.uniform1f(u.uAlphaMul, ALPHA)
    gl.uniform1f(u.uNearFade0, frame.nearFade0 * 1.5)
    gl.uniform1f(u.uNearFade1, frame.nearFade1 * 1.8)
    gl.uniform1f(u.uPartR, partR)
    gl.uniform1f(u.uPartClear, partR * EXPLODE.clear)
    gl.uniform1f(u.uPartFade, this.length * 0.6)
    gl.uniform1f(u.uSoftJoin, 1)
    this.fly.signals(pLine, scale, 1)
    const layout = this.layout
    layout.n = 0
    for (let k = kMin; k <= kMax; k++) {
      const dist = k * zStep - flyZ          // flight distance from the camera to the module centre
      if (dist < -behind || dist > ahead || !inWindow(frame, dist - lenW * 0.6, dist + lenW * 0.6)) continue
      const odd = ((k % 2) + 2) % 2
      // Gentle alternating axial angle per module plus one slow shared roll.
      const angle = (odd ? ALT_ANGLE : -ALT_ANGLE) + k * 0.05 + this.rollPhase
      gl.uniformMatrix4fv(u.uModel, false, modelRoll(this.model, 0, 0, -dist, angle, scale))
      // This copy opens with the flight distance to it, and nothing else.
      const open = moduleOpen(dist, lenW, fogEnd)
      gl.uniform1f(u.uPart, part * open)
      // Camera position along this copy's own axis (model units) for the lens fade.
      gl.uniform1f(u.uPartZ, dist / scale)
      gl.uniform1f(u.uHue, wrapPhase(frame.hue + k * 0.17))
      // LOD: the parser orders whole edges by importance, so a prefix stays clean.
      const lod = 1 - 0.55 * smooth(lenW * 1.2, fogEnd * 0.95, dist)
      const mesh = dist < NEAR_DIST ? this.near : this.far
      const count = edgePrefix(this.near.ends, mesh.ends, density * lod)
      gl.bindVertexArray(mesh.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count)
      const d = layout.at[layout.n] || (layout.at[layout.n] = {k: 0, dist: 0, count: 0, open: 0})
      d.k = k; d.dist = dist; d.count = count; d.open = open
      layout.n++
    }
    gl.uniform1f(u.uPartR, 0)
    layout.scale = scale; layout.zStep = zStep; layout.partR = partR; layout.part = part
  }
}
