// =====================================================================================
//  WORLD: CHIP — a flight down through stacked silicon dies: bond pads and power straps, the
//  metal layers with their vias, standard cells and transistors, then the microbumps and the
//  through-silicon vias that lead into the next die. chip-layout.js draws the dies.
//
//  Two different dies take turns, and each pass is mirrored its own way. The through-silicon vias
//  are mirror-symmetric, so their columns run on from die to die. Small detail (gates, bit cells)
//  fades in only when it is near enough to read. Placement follows the flight distance only.
// =====================================================================================
import {mat4Set, wrapPhase, inWindow, OPEN_WINDOW} from '../fly3d.js'
import {paced, pause} from '../steps.js'
import {veilBehind} from './layers.js'
import {DIE_W, DIE_H, FLOORPLANS, PLANES, PLANE_Z, DIE_PITCH, dieSteps, tsvMesh, bondWires} from './chip-layout.js'

const FINE_FULL = 1.7, FINE_GONE = 3.6     // small detail: distance where it is whole, and gone
// How much each plane dims what lies below it, top metal first. The silicon under the transistors
// hides most of the next die until the flight breaks through it.
const VEIL = [0.2, 0.3, 0.3, 0.3, 0.3, 0.3, 0.86, 0]
const FAR_NETS = 0.55                      // share of the nets still drawn at the far end
const DOOR_GAP = 0.9                       // the first die waits this far behind the start of its segment
const VIA_SIGNALS = 0.7

const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const model = new Float32Array(16)

export class ChipFlyWorld {
  constructor(fly) {
    this.fly = fly
    this.ready = false
    this.dies = []
    this.stats = {}
    this.meta = {id: 'chip', name: 'Stacked Silicon', credit: 'Chip: original procedural layout'}
  }

  async load(onStatus) {
    if (this.ready) return
    const {fly} = this
    let lines = 0, quads = 0
    const upload = async m => {
      const out = {
        lines: m.lines.length ? fly.createLineVAO(m.lines, null, null, m.path) : null,
        quads: m.quads.length ? fly.createQuadVAO(m.quads) : null,
      }
      lines += m.lines.length / 10; quads += m.quads.length / 10
      await pause()
      return out
    }
    const dies = []
    for (const plan of FLOORPLANS) {
      onStatus && onStatus(`PLACE AND ROUTE ${plan.name.toUpperCase()} DIE`)
      const die = await paced(dieSteps(plan)), out = {pads: die.pads}
      for (const k of ['base', 'nets', 'fine', 'vias']) { out[k] = []; for (const m of die[k]) out[k].push(await upload(m)) }
      dies.push(out)
    }
    this.tsv = await upload(tsvMesh())
    this.bonds = await upload(bondWires(dies[0].pads))
    this.veils = PLANES.map((_, l) => fly.createQuadVAO(new Float32Array([0, 0, PLANE_Z[l] + 0.004, DIE_W, DIE_H, 0, 5, 5, 0, 1])))
    this.dies = dies
    this.stats = {dies: dies.length, planes: PLANES.length, segments: lines, quads}
    this.ready = true
  }

  /** ctx.door: where along the flight this world begins (the All world), or null for an endless stack. */
  render(ctx) {
    if (!this.ready) return
    const {fly, dies} = this, {gl, progLine, progQuad} = fly
    const {cfg, flyZ, frame} = ctx
    const spacing = cfg.chipSpacing ?? 1, pitch = DIE_PITCH * spacing, fogEnd = frame.fogEnd
    const density = Math.max(0.2, Math.min(1, cfg.chipDensity ?? 1)), viaInk = Math.max(0, cfg.chipVias ?? 0.7)
    const door = ctx.door ?? null, z0 = door === null ? 0 : door + DOOR_GAP
    const kMin = Math.max(door === null ? -Infinity : 0, Math.floor((flyZ - z0) / pitch) - 1), kMax = Math.floor((flyZ + fogEnd - z0) / pitch)

    fly.bindCommon(progLine, frame); fly.bindCommon(progQuad, frame)
    const hidden = frame.win && frame.win[0] > 0   // another world is in front of this one
    let hue = 0
    const place = (k, sx, sy) => {
      hue = wrapPhase(frame.hue + k * 0.41)
      mat4Set(model, sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, -spacing, 0, 0, 0, flyZ - z0 - k * pitch, 1)
      for (const p of [progLine, progQuad]) { gl.useProgram(p.p); gl.uniformMatrix4fv(p.u.uModel, false, model); gl.uniform1f(p.u.uHue, hue) }
    }
    const one = (p, vao, alpha, share) => {
      if (!vao || alpha < 0.01) return
      gl.useProgram(p.p)
      gl.uniform1f(p.u.uAlphaMul, alpha)
      gl.bindVertexArray(vao.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, Math.max(1, Math.floor(vao.count * share)))
    }
    const draw = (m, alpha, share = 1, signal = 0) => {
      if (m.lines && alpha >= 0.01) { gl.useProgram(progLine.p); fly.signals(progLine, 1, signal) }
      one(progLine, m.lines, alpha, share); one(progQuad, m.quads, alpha, share)
    }
    // Far to near: every plane first dims what lies below it, so the upper metal reads on top.
    for (let k = kMax; k >= kMin; k--) {
      const start = z0 + k * pitch - flyZ, die = dies[((k % 2) + 2) % 2], pass = Math.floor(k / 2)
      if (start + pitch < 0 || !inWindow(frame, start, start + pitch)) continue
      place(k, hash(pass * 3.7 + k * 0.9) < 0.5 ? -1 : 1, hash(pass * 5.3 + 1.7) < 0.5 ? -1 : 1)
      for (let l = PLANES.length - 1; l >= 0; l--) {
        const d = start + PLANE_Z[l] * spacing
        if (d > fogEnd) continue
        const near = d > -0.08 && inWindow(frame, d)
        if (near && VEIL[l]) {
          gl.useProgram(progQuad.p)
          veilBehind(gl, progQuad, this.veils[l], model, VEIL[l] * smooth(0.1, VEIL[l] > 0.5 ? 1.15 : 0.6, d))
        }
        const share = density * (1 - (1 - FAR_NETS) * smooth(3, fogEnd * 0.9, d))
        // Vias also reach up or down from their plane, so ask for the whole metal stack.
        if (start + PLANE_Z[6] * spacing > 0) draw(die.vias[l], viaInk * (1 - 0.75 * smooth(1.6, 4.2, d)), share, VIA_SIGNALS)
        if (!near) continue
        draw(die.base[l], 1)
        draw(die.nets[l], 1, share, 1)
        draw(die.fine[l], 1 - smooth(FINE_FULL, FINE_GONE, d))
      }
      draw(this.tsv, viaInk * 0.8, 1, VIA_SIGNALS)
    }
    // The package: only where the flight enters the chip from another world. It bridges the seam,
    // so it ignores the start of the depth window, but not a change of world on top of that.
    if (door !== null && z0 - flyZ < fogEnd && z0 - flyZ > -0.3 && (!hidden || Math.abs((frame.win[0] + frame.win[1]) / 2 - (door - flyZ)) < 0.01)) {
      place(0, hash(0) < 0.5 ? -1 : 1, 1)
      for (const p of [progLine, progQuad]) { gl.useProgram(p.p); gl.uniform4f(p.u.uWin, OPEN_WINDOW[0], OPEN_WINDOW[1], frame.win[2], frame.win[3]) }
      draw(this.bonds, 1, 1, 1)
    }
  }
}
