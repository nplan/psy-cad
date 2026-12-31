// =====================================================================================
//  WORLD: DRAWING — a flight through layers of engineering sheets: part drawings of the
//  FENRIR rocket experiment, PCB schematics and electrical diagrams.
//
//  drafting.js projects the baked B-rep edges (public/data/mech-fenrir.bin) into sheets,
//  schematics.js draws the circuits, layers.js hangs all of them at many depths.
//  Here every stroke and character gets a place on one pen path per sheet: border and
//  title block, outlines (nearest stroke first, like a plotter saves travel), hatching,
//  then dimensions. The pen position follows the flight distance to the sheet, so each
//  sheet plots itself as it approaches. Music never reaches the pen or the layout.
// =====================================================================================
import {fetchPsyz, wrapPhase} from '../fly3d.js'
import {buildSdfAtlas, pushGlyph, GLYPH_CAP, GLYPH_BASE} from '../glyph-atlas.js'
import {extractPartsSteps} from './mech-parse.js'
import {paced, pause} from '../steps.js'
import {buildSheetSteps, SHEETS, SHEET_W, SHEET_H} from './drafting.js'
import {CIRCUITS, buildCircuit} from './schematics.js'
import {placeOn} from './gallery.js'
import {flightLayers, layerFrame, setFade, doneBy, veilBehind, buildThroughWires, drawThroughWires, LAYER_GAP} from './layers.js'

const HALF_W = 1.25                          // world half width of a sheet
const K = (HALF_W * 2) / SHEET_W             // sheet mm -> world
const HALF_H = SHEET_H * K / 2
const PEN_START = 0.86                       // the pen touches down at this share of the view depth…
const PEN_END = 2.6                          // …and is done this far ahead at Plotter pace = 1
const PEN_TIP = 0.012                        // share of the sheet that still glows behind the pen
// Share of the pen path per phase: border, outlines, hatching, dimensions
const PHASES = [0, 0.15, 0.6, 0.76, 1]
const PEN_LIFT = 1.2                         // travel cost of a pen lift, in sheet mm

const HEAD = [0.011, 1, 0.03, 0.22]          // pen tip: core radius and light, glow radius and light
const INK = 1.3                              // line and text brightness
const GRID_INK = 0.6                         // blueprint grid
const WIRE_INK = 0.8                         // wires between the layers
const SLOT_STEP = 5                          // sheets of one layer are this far apart in the running order

/** Pre-printed 10 mm blueprint grid: a blank sheet is visible before its pen arrives. */
function paperGrid() {
  const out = [], x0 = 10, x1 = SHEET_W - 10, y0 = 10, y1 = SHEET_H - 10
  const add = (a, b, c, d, major) => out.push(a * K - HALF_W, b * K - HALF_H, -0.002, c * K - HALF_W, d * K - HALF_H, -0.002, 0.2 * K, major ? 0.3 : 0.15, 1, 0.5)
  for (let i = 0, x = x0; x <= x1 + 0.1; x += 10, i++) add(x, y0, x, y1, i % 5 === 0)
  for (let i = 0, y = y0; y <= y1 + 0.1; y += 10, i++) add(x0, y, x1, y, i % 5 === 0)
  return new Float32Array(out)
}

const strokeLen = p => { let L = 0; for (let i = 2; i < p.length; i += 2) L += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); return L }

/** Nearest-neighbour stroke order. Strokes may be drawn from either end. */
function* plotOrder(strokes) {
  const left = strokes.slice(), out = []
  let x = 0, y = SHEET_H
  while (left.length) {
    let bi = 0, bd = Infinity, rev = false
    for (let i = 0; i < left.length; i++) {
      const p = left[i].pts, n = p.length
      const a = (p[0] - x) ** 2 + (p[1] - y) ** 2, b = (p[n - 2] - x) ** 2 + (p[n - 1] - y) ** 2
      if (a < bd) { bd = a; bi = i; rev = false }
      if (b < bd) { bd = b; bi = i; rev = true }
      if (bd < 1e-6) break
    }
    let s = left[bi]
    left[bi] = left[left.length - 1]; left.pop()
    if (rev) {
      const q = []
      for (let i = s.pts.length - 2; i >= 0; i -= 2) q.push(s.pts[i], s.pts[i + 1])
      s = {...s, pts: q}
    }
    x = s.pts[s.pts.length - 2]; y = s.pts[s.pts.length - 1]
    out.push(s)
    if (out.length % 64 === 0) yield
  }
  return out
}

/**
 * Light adds up, so threads and other tightly packed lines would burn out to a white patch.
 * Returns the ink share for a segment: 1 for normal line work, less where many lines crowd.
 */
function inkLimiter(strokes, cell = 2, limit = 8) {
  const ink = new Map(), key = (x, y) => Math.floor(x / cell) + 1000 * Math.floor(y / cell)
  const walk = (x0, y0, x1, y1, fn) => {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / (cell / 2)))
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; fn(key(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t), L / n) }
  }
  for (const {pts: p} of strokes) for (let i = 2; i < p.length; i += 2) walk(p[i - 2], p[i - 1], p[i], p[i + 1], (k, l) => ink.set(k, (ink.get(k) || 0) + l))
  return (x0, y0, x1, y1) => {
    let sum = 0, n = 0
    walk(x0, y0, x1, y1, k => { sum += Math.min(1, limit / ink.get(k)); n++ })
    return Math.max(0.08, sum / n)
  }
}

function* compileSheet(fly, atlas, sheet, seed) {
  const lines = [], draw = [], glyphs = [], gDraw = []
  const inkShare = inkLimiter(sheet.strokes)
  const X = x => x * K - HALF_W, Y = y => y * K - HALF_H
  for (let ph = 0; ph < 4; ph++) {
    // Texts keep their place between the strokes they were drafted with.
    const own = sheet.strokes.map((s, i) => ({...s, i})).filter(s => s.phase === ph)
    const items = ph === 1 ? yield* plotOrder(own) : own
    for (const t of sheet.texts.filter(t => t.phase === ph)) {
      const at = ph === 1 ? items.length : items.findIndex(s => s.i >= t.at)
      items.splice(at < 0 ? items.length : at, 0, {...t, i: t.at})
    }
    const cost = it => (it.pts ? strokeLen(it.pts) + PEN_LIFT : it.str.length * it.cap * 1.6)
    const total = items.reduce((a, it) => a + cost(it), 0) || 1
    const p0 = PHASES[ph], span = PHASES[ph + 1] - p0
    let acc = 0, n = 0
    for (const it of items) {
      if (++n % 100 === 0) yield
      const c = cost(it)
      if (it.pts) {
        const p = it.pts
        let L = acc + PEN_LIFT
        for (let i = 2; i < p.length; i += 2) {
          const d = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])
          lines.push(X(p[i - 2]), Y(p[i - 1]), 0, X(p[i]), Y(p[i + 1]), 0, it.w * K, it.a * inkShare(p[i - 2], p[i - 1], p[i], p[i + 1]), it.role, (seed * 0.37 + p[0] * 0.011) % 1)
          draw.push(p0 + span * L / total, p0 + span * (L + d) / total)
          L += d
        }
      } else {
        const h = it.cap / GLYPH_CAP, adv = it.cap * 0.9, w = it.str.length * adv
        let x = it.x - (it.align === 1 ? w : it.align === 2 ? w / 2 : 0)
        ;[...it.str].forEach((ch, i) => {
          if (pushGlyph(glyphs, atlas, ch, X(x + adv / 2 - h / 2), Y(it.y - GLYPH_BASE * h), h * K, it.role, 0.5, (it.x * 0.003) % 1, it.a)) {
            gDraw.push(p0 + span * (acc + c * i / it.str.length) / total)
          }
          x += adv
        })
      }
      acc += c
    }
  }
  return {
    lines: fly.createLineVAO(new Float32Array(lines), null, new Float32Array(draw)),
    glyphs: fly.createGlyphVAO(new Float32Array(glyphs), new Float32Array(gDraw)),
    seg: Float32Array.from({length: draw.length * 2}, (_, i) => lines[(i >> 2) * 10 + [0, 1, 3, 4][i & 3]]),
    draw: Float32Array.from(draw),
    title: sheet.title, dwg: sheet.dwg, info: sheet.info,
  }
}

const tip = [0, 0]
/** Pen tip on a sheet at pen position p (binary search over the stroke starts), written to `tip`. */
function penTip(sh, p) {
  let lo = 0, hi = sh.draw.length / 2 - 1
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (sh.draw[m * 2] <= p) lo = m; else hi = m - 1 }
  const a = sh.draw[lo * 2], b = sh.draw[lo * 2 + 1]
  const t = Math.max(0, Math.min(1, (p - a) / Math.max(1e-9, b - a)))
  const s = sh.seg, i = lo * 4
  tip[0] = s[i] + (s[i + 2] - s[i]) * t; tip[1] = s[i + 1] + (s[i + 3] - s[i + 1]) * t
}

export class DrawingFlyWorld {
  constructor(fly) {
    this.fly = fly
    this.ready = false
    this.sheets = []
    this.stats = {}
    this.layout = {n: 0, at: []}   // last frame's layout, see `last`
    this.meta = {
      id: 'mech-drawing',
      name: 'FENRIR Drawings',
      credit: 'Part drawings projected from the REXUS FENRIR experiment module V31, Project FENRIR (CERN-OHL-P-2.0). Schematics and electrical diagrams are illustrative originals.',
    }
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('LOADING FENRIR PARTS')
    const source = await paced(extractPartsSteps(await fetchPsyz('data/mech-fenrir.bin')))
    this.atlas = this.atlas || buildSdfAtlas(this.fly.gl, 'Ø±°')
    // Part drawings and circuits take turns, so neighbouring sheets never look alike.
    const parts = [], circuits = [], total = SHEETS.length + CIRCUITS.length
    const draft = async (list, build, spec, i, n) => {
      onStatus && onStatus(`DRAFTING SHEET ${parts.length + circuits.length + 1} OF ${total}`)
      await pause()   // keep the page responsive
      const sheet = await build(spec, i + 1, n)
      if (sheet) list.push(await paced(compileSheet(this.fly, this.atlas, sheet, parts.length + circuits.length + 1)))
    }
    for (let i = 0; i < SHEETS.length; i++) await draft(parts, (sp, no, n) => paced(buildSheetSteps(source, sp, no, n)), SHEETS[i], i, SHEETS.length)
    for (let i = 0; i < CIRCUITS.length; i++) await draft(circuits, buildCircuit, CIRCUITS[i], i, CIRCUITS.length)
    const sheets = []
    for (let i = 0; i < Math.max(parts.length, circuits.length); i++) sheets.push(...[parts[i], circuits[i]].filter(Boolean))
    this.sheets = sheets
    this.wires = buildThroughWires(this.fly, 3, {roles: [4, 1, 0]})
    this.grid = this.fly.createLineVAO(paperGrid())
    this.backing = this.fly.createQuadVAO(new Float32Array([0, 0, -0.004, HALF_W, HALF_H, 0, 5, 5, 0, 1]))
    this.head = this.fly.createQuadVAO(new Float32Array([0, 0, 0.002, 1, 1, 0, 1, 6, 0, 0.9]))
    this.stats = {
      sheets: sheets.length,
      circuits: circuits.length,
      parts: source.parts.size,
      segments: sheets.reduce((a, s) => a + s.lines.count, 0),
      glyphs: sheets.reduce((a, s) => a + s.glyphs.count, 0),
      source: this.meta.credit,
    }
    this.ready = true
  }

  /** Last frame's layout, for tests (__viz.world().last). Built only when asked for. */
  get last() {
    return {drawn: this.layout.at.slice(0, this.layout.n).map(d => ({
      k: d.k, id: d.id, dist: +d.dist.toFixed(3), width: +d.width.toFixed(2), facing: d.facing, pen: +d.pen.toFixed(4), dwg: d.dwg,
    }))}
  }

  drawInk(prog, vao, model, hue, penU) {
    const {gl} = this.fly
    gl.useProgram(prog.p)
    gl.uniformMatrix4fv(prog.u.uModel, false, model)
    gl.uniform1f(prog.u.uHue, hue)
    gl.uniform1f(prog.u.uAlphaMul, INK)
    gl.uniform2f(prog.u.uPen, penU, PEN_TIP)
    gl.bindVertexArray(vao.vao)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, vao.count)
  }

  render(ctx) {
    if (!this.ready) return
    const {fly, layout} = this, {gl} = fly
    const {cfg, flyZ, frame} = ctx
    const pace = Math.max(0.1, cfg.drawPace ?? 1)
    const f = layerFrame(frame), n = this.sheets.length
    const gap = LAYER_GAP * (cfg.drawSpacing ?? 1)
    const layers = flightLayers(flyZ, f.fogEnd, gap, cfg.drawDensity ?? 1, HALF_W * 2, cfg.sheetFade ?? 2)
    const penStart = Math.max(PEN_END + 1, f.fogEnd * PEN_START)
    const {progLine, progQuad, progGlyph} = fly
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex)
    // Common uniforms once per program, then only per-sheet values.
    fly.bindCommon(progQuad, f); fly.bindCommon(progLine, f); fly.bindCommon(progGlyph, f)
    gl.uniform1i(progGlyph.u.uAtlas, 0)
    const inks = [progQuad, progLine, progGlyph]
    let shown = 0
    for (let l = 0; l < layers.n; l++) {
      const {k, sheets, n: held} = layers.at[l]
      setFade(gl, inks, f, null)
      gl.useProgram(progLine.p)
      gl.uniform1f(progLine.u.uLineWidth, f.lineWidth)
      drawThroughWires(fly, this.wires, k, flyZ, gap, wrapPhase(frame.hue + 0.8), WIRE_INK)
      for (let i = 0; i < held; i++) {
        const s = sheets[i]
        const sh = this.sheets[(((k + (s.id - k * 4) * SLOT_STEP) % n) + n) % n]
        const pen = Math.max(0, Math.min(1, (penStart - s.dist) / (penStart - doneBy(s, PEN_END, penStart)) * pace))
        const hue = wrapPhase(frame.hue + s.id * 0.37)
        setFade(gl, inks, f, s)
        gl.useProgram(progQuad.p)
        gl.uniform2f(progQuad.u.uPen, 0, 0)
        veilBehind(gl, progQuad, this.backing, s.model, s.veil)
        const d = layout.at[shown] || (layout.at[shown] = {k: 0, id: 0, dist: 0, width: 0, facing: true, pen: 0, dwg: ''})
        d.k = k; d.id = s.id; d.dist = s.dist; d.width = s.scale * HALF_W * 2; d.facing = s.facing; d.pen = pen; d.dwg = sh.dwg
        shown++
        gl.useProgram(progLine.p)
        gl.uniformMatrix4fv(progLine.u.uModel, false, s.model)
        gl.uniform1f(progLine.u.uHue, hue)
        gl.uniform1f(progLine.u.uLineWidth, f.lineWidth * s.scale)   // strokes grow with their sheet
        gl.uniform1f(progLine.u.uAlphaMul, GRID_INK)
        gl.uniform2f(progLine.u.uPen, 0, 0)
        gl.bindVertexArray(this.grid.vao)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.grid.count)
        if (pen <= 0) continue
        // Past the end the glow fades out with the pen instead of freezing on the last stroke.
        const penU = pen < 1 ? pen : 1 + PEN_TIP * 6
        if (pen < 1) {
          gl.useProgram(progQuad.p)
          penTip(sh, pen)
          gl.uniform1f(progQuad.u.uHue, hue)
          for (let h = 0; h < HEAD.length; h += 2) {
            gl.uniform1f(progQuad.u.uAlphaMul, HEAD[h + 1])
            gl.uniformMatrix4fv(progQuad.u.uModel, false, placeOn(s.model, tip[0], tip[1], 0, HEAD[h], HEAD[h]))
            gl.bindVertexArray(this.head.vao)
            gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1)
          }
        }
        this.drawInk(progLine, sh.lines, s.model, hue, penU)
        this.drawInk(progGlyph, sh.glyphs, s.model, hue, penU)
      }
    }
    layout.n = shown
    gl.bindTexture(gl.TEXTURE_2D, null)
  }
}
