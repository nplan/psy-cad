// =====================================================================================
//  WORLD: CODE — a flight through layers of floating editor panes that write themselves.
//
//  Each pane holds one document from code-content.js, laid out once as SDF glyphs. Every
//  glyph knows its position on the pane's typing path, so the GPU reveals characters one by
//  one with a soft glow on the fresh ones (no cursor). The text scrolls up inside the pane
//  to keep the line being written in view. Typing runs on time only, never on the music.
// =====================================================================================
import {wrapPhase} from '../fly3d.js'
import {eachPaced} from '../steps.js'
import {buildSdfAtlas, pushGlyph, GLYPH_ADV, GLYPH_CAP, GLYPH_BASE} from '../glyph-atlas.js'
import {DOCS, COLS, colourLine} from './code-content.js'
import {placeOn} from './gallery.js'
import {flightLayers, layerFrame, setFade, veilBehind, buildThroughWires, drawThroughWires, LAYER_GAP} from './layers.js'

const HALF_W = 1.1, HALF_H = 0.92
const CELL = 0.081                 // glyph cell
const ADV = CELL * GLYPH_ADV
const PITCH = 0.0585               // line pitch
const TITLE_H = 0.1, STATUS_H = 0.072
const GUTTER = 0.17
const MAP_W = 0.17                 // minimap column
const BODY_TOP = HALF_H - TITLE_H - 0.02
const BODY_BOT = -HALF_H + STATUS_H + 0.02
const ROWS = Math.floor((BODY_TOP - BODY_BOT) / PITCH)
const TEXT_X = -HALF_W + GUTTER + 0.03

const INK = 1.25                   // code and frame brightness
const RATE = 48                    // characters per second at Typing speed = 1
const TIP = 9                      // characters that still glow
const LINE_COST = 9                // pause at a line end, in characters
const TERM_COST = 34               // terminal and diff lines appear whole at this pace
const HOLD = 260                   // finished document stays this long before it restarts
const FADE = 45
const UNIT = 2.6                   // pane width that counts as scale 1 in layers.js (panes are tall)
const SLOT_STEP = 3                // panes of one layer are this far apart in the document list
const VEIL_EXTRA = 0.13            // text is dense, so dim the background more
const WIRE_INK = 0.8               // links between the layers
const NOMINAL_SPEED = 0.6          // world units per second, for panes first seen up close

function compileDoc(fly, atlas, doc, seed) {
  const src = doc.text.split('\n')
  const glyphs = [], gDraw = [], bands = [], bDraw = [], map = [], mDraw = []
  const chrome = [], frame = [], tint = []
  const text = (out, str, x, y, cell, role, a, align = 0) => {
    const adv = cell * GLYPH_ADV
    let cx = x - (align === 1 ? str.length * adv : 0)
    for (const ch of str) { pushGlyph(out, atlas, ch, cx + adv / 2 - cell / 2, y - GLYPH_BASE * cell, cell, role, 0.5, seed * 0.07 % 1, a); cx += adv }
  }
  const quad = (out, x0, y0, x1, y1, role, a) => out.push((x0 + x1) / 2, (y0 + y1) / 2, -0.001, (x1 - x0) / 2, (y1 - y0) / 2, 0, 3, role, 0.3, a)

  // ---- Document body ----
  const starts = []
  const mapPitch = Math.min(0.021, (BODY_TOP - BODY_BOT) / src.length)
  const mapX = HALF_W - MAP_W + 0.02, mapK = (MAP_W - 0.04) / COLS
  let pen = 0
  src.forEach((line, r) => {
    starts.push(pen)
    const base = BODY_TOP - (r + 0.76) * PITCH
    const typed = doc.kind === 'type'
    const no = String(r + 1)
    let x = -HALF_W + GUTTER - 0.03 - no.length * ADV
    for (const ch of no) { if (pushGlyph(glyphs, atlas, ch, x + ADV / 2 - CELL / 2, base - GLYPH_BASE * CELL, CELL, 5, 0.1, 0, 0.5)) gDraw.push(pen); x += ADV }
    const {tokens, band} = colourLine(line, doc.lang)
    if (band !== null) {
      quad(bands, -HALF_W + GUTTER, base - PITCH * 0.27, HALF_W - MAP_W, base + PITCH * 0.75, band, 0.13)
      bDraw.push(pen)
    }
    let col = 0
    for (const [s, role, a] of tokens) {
      const c0 = col
      for (const ch of s) {
        if (pushGlyph(glyphs, atlas, ch, TEXT_X + (col + 0.5) * ADV - CELL / 2, base - GLYPH_BASE * CELL, CELL, role, (r % 23) / 23, (seed * 0.13) % 1, a)) gDraw.push(typed ? pen + col : pen)
        col++
      }
      if (s.trim()) {
        const lead = s.length - s.trimStart().length
        const y = BODY_TOP - (r + 0.5) * mapPitch
        map.push(mapX + (c0 + lead) * mapK, y, 0, mapX + col * mapK, y, 0, 0.0055, a * 0.6, role, 0.2)
        mDraw.push(typed ? pen + c0 : pen, typed ? pen + col : pen + 1)
      }
    }
    pen += typed ? Math.max(1, line.trim().length) + (line.length - line.trimStart().length) + LINE_COST : TERM_COST
  })
  starts.push(pen)

  // ---- Window chrome ----
  const yT = HALF_H - TITLE_H, yS = -HALF_H + STATUS_H
  const ln = (x0, y0, x1, y1, w, a, role) => frame.push(x0, y0, 0, x1, y1, 0, w, a, role, seed * 0.17 % 1)
  const L = -HALF_W, Rr = HALF_W, T = HALF_H, B = -HALF_H, c = 0.03
  for (const [x0, y0, x1, y1] of [[L + c, T, Rr - c, T], [Rr - c, T, Rr, T - c], [Rr, T - c, Rr, B + c], [Rr, B + c, Rr - c, B],
    [Rr - c, B, L + c, B], [L + c, B, L, B + c], [L, B + c, L, T - c], [L, T - c, L + c, T]]) ln(x0, y0, x1, y1, 0.006, 0.9, 3)
  const tabX0 = L + 0.26, tabX1 = tabX0 + doc.name.length * CELL * 0.96 * GLYPH_ADV + 0.12
  ln(L, yT, tabX0, yT, 0.003, 0.6, 5); ln(tabX1, yT, Rr, yT, 0.003, 0.6, 5)
  ln(tabX0, yT, tabX0, T, 0.003, 0.6, 5); ln(tabX1, yT, tabX1, T, 0.003, 0.6, 5)
  ln(tabX0, T - 0.006, tabX1, T - 0.006, 0.007, 1, 4)
  ln(L, yS, Rr, yS, 0.003, 0.6, 5)
  ln(L + GUTTER, yS, L + GUTTER, yT, 0.002, 0.35, 5)
  ln(Rr - MAP_W, yS, Rr - MAP_W, yT, 0.002, 0.3, 5)
  quad(tint, L, yT, Rr, T, 5, 0.07)
  quad(tint, tabX0, yT, tabX1, T, 3, 0.1)
  quad(tint, L, B, Rr, yS, 3, 0.13)
  for (let i = 0; i < 3; i++) tint.push(L + 0.065 + i * 0.055, (yT + T) / 2, 0, 0.0165, 0.0165, 0, 1, [4, 3, 1][i], 0.4, 0.85)
  text(chrome, doc.name, tabX0 + 0.06, (yT + T) / 2 - CELL * 0.96 * GLYPH_CAP / 2, CELL * 0.96, 6, 1)
  text(chrome, doc.info, L + 0.05, (yS + B) / 2 - 0.066 * GLYPH_CAP / 2, 0.066, 6, 0.85)
  text(chrome, `${src.length} lines  ${{c: 'C', glsl: 'GLSL', js: 'JavaScript', term: 'Terminal', diff: 'Diff'}[doc.lang]}`, Rr - 0.05, (yS + B) / 2 - 0.066 * GLYPH_CAP / 2, 0.066, 3, 0.9, 1)

  const f32 = a => new Float32Array(a)
  return {
    name: doc.name, starts, total: pen, mapPitch,
    body: fly.createGlyphVAO(f32(glyphs), f32(gDraw)),
    bands: bands.length ? fly.createQuadVAO(f32(bands), f32(bDraw)) : null,
    map: fly.createLineVAO(f32(map), null, f32(mDraw)),
    chrome: fly.createGlyphVAO(f32(chrome)),
    frame: fly.createLineVAO(f32(frame)),
    tint: fly.createQuadVAO(f32(tint)),
  }
}

/** Fractional line number at pen position p. */
function lineAt(doc, p) {
  const s = doc.starts
  if (p <= 0) return 0
  if (p >= doc.total) return s.length - 1
  let lo = 0, hi = s.length - 2
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m] <= p) lo = m; else hi = m - 1 }
  return lo + (p - s[lo]) / Math.max(1, s[lo + 1] - s[lo])
}
/** The same, averaged over the last stretch of typing so scrolling glides over short lines. */
function smoothLine(doc, p) {
  let a = 0
  for (let i = 0; i < 12; i++) a += lineAt(doc, p - i * 14)
  return a / 12
}

export class CodeFlyWorld {
  constructor(fly) {
    this.fly = fly
    this.ready = false
    this.docs = []
    this.stats = {}
    this.clock = 0          // typing clock in characters (integrated dt x typing speed)
    this.born = new Map()   // pane id -> clock value at which its document starts
    this.seen = new Set()   // pane ids in view, refilled every frame
    this.layout = {n: 0, at: []}   // last frame's layout, see `last`
    this.meta = {id: 'code', name: 'Editor Panes', credit: 'Code: Psy-CAD source and flight computer firmware'}
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('OPENING EDITOR PANES')
    this.atlas = buildSdfAtlas(this.fly.gl)
    this.docs = await eachPaced(DOCS, (d, i) => compileDoc(this.fly, this.atlas, d, i + 1))
    this.backing = this.fly.createQuadVAO(new Float32Array([0, 0, -0.004, HALF_W, HALF_H, 0, 5, 5, 0, 1]))
    this.bar = this.fly.createQuadVAO(new Float32Array([0, 0, 0, 1, 1, 0, 3, 3, 0.3, 1]))
    this.wires = buildThroughWires(this.fly, 5, {roles: [1, 4, 0]})
    this.stats = {panes: this.docs.length, glyphs: this.docs.reduce((a, d) => a + d.body.count, 0), rows: ROWS, cols: COLS}
    this.ready = true
  }

  /** Last frame's layout, for tests (__viz.world().last). Built only when asked for. */
  get last() {
    return {drawn: this.layout.at.slice(0, this.layout.n).map(d => ({
      k: d.k, id: d.id, dist: +d.dist.toFixed(3), facing: d.facing, name: d.name, pen: +d.pen.toFixed(2), scroll: +d.scroll.toFixed(4),
    }))}
  }

  draw(prog, vao, model, hue, alpha = 1) {
    const {gl} = this.fly
    gl.uniformMatrix4fv(prog.u.uModel, false, model)
    gl.uniform1f(prog.u.uHue, hue)
    gl.uniform1f(prog.u.uAlphaMul, alpha)
    gl.bindVertexArray(vao.vao)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, vao.count)
  }

  render(ctx) {
    if (!this.ready) return
    const {fly, layout} = this, {gl} = fly
    const {cfg, flyZ, frame} = ctx
    const dt = Math.max(0, Math.min(0.1, ctx.dt ?? 1 / 60))
    this.clock += dt * RATE * (cfg.codeSpeed ?? 1)

    const f = layerFrame(frame), gap = LAYER_GAP * (cfg.codeSpacing ?? 1)
    const layers = flightLayers(flyZ, f.fogEnd, gap, 1, UNIT, cfg.sheetFade ?? 2)
    const {seen} = this
    seen.clear()
    for (let l = 0; l < layers.n; l++) for (let i = 0; i < layers.at[l].n; i++) seen.add(layers.at[l].sheets[i].id)
    for (const k of this.born.keys()) if (!seen.has(k)) this.born.delete(k)

    const {progLine, progQuad, progGlyph} = fly
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex)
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
        const doc = this.docs[(((k + (s.id - k * 4) * SLOT_STEP) % this.docs.length) + this.docs.length) % this.docs.length]
        // A pane enters with half a screen already written, and has been typing since.
        if (!this.born.has(s.id)) {
          const head = doc.starts[Math.min(doc.starts.length - 1, Math.round(ROWS * 0.5))]
          this.born.set(s.id, this.clock - head - Math.max(0, f.fogEnd - s.dist) / NOMINAL_SPEED * RATE)
        }
        const cycle = doc.total + HOLD
        const pen = (this.clock - this.born.get(s.id)) % cycle
        // Fade between the end of a document and its restart, for panes that stay in view.
        const fade = Math.min(1, pen / FADE, (cycle - pen) / FADE)
        const line = smoothLine(doc, pen)
        const scroll = Math.max(0, line - (ROWS - 6)) * PITCH
        const hue = wrapPhase(frame.hue + s.id * 0.37)

        setFade(gl, inks, f, s)
        gl.useProgram(progQuad.p)
        veilBehind(gl, progQuad, this.backing, s.model, s.veil + VEIL_EXTRA)
        this.draw(progQuad, doc.tint, s.model, hue)
        // Soft highlight on the line being written, and its place in the minimap.
        const yLine = BODY_TOP - (Math.min(line, doc.starts.length - 1.5) + 0.5) * PITCH + scroll
        const cx = (GUTTER - MAP_W) / 2
        this.draw(progQuad, this.bar, placeOn(s.model, cx, yLine, -0.001, HALF_W - (GUTTER + MAP_W) / 2, PITCH * 0.55), hue, 0.075 * fade)
        const win = Math.min(ROWS, doc.starts.length - 1) * doc.mapPitch
        this.draw(progQuad, this.bar, placeOn(s.model, HALF_W - MAP_W / 2, BODY_TOP - scroll / PITCH * doc.mapPitch - win / 2, -0.001, MAP_W / 2, win / 2), hue, 0.08)
        if (doc.bands) {
          gl.uniform2f(progQuad.u.uPen, pen, TIP)
          gl.uniform4f(progQuad.u.uScroll, scroll, BODY_BOT - PITCH * 0.4, BODY_TOP + PITCH * 0.4, PITCH * 0.9)
          this.draw(progQuad, doc.bands, s.model, hue, fade)
          gl.uniform2f(progQuad.u.uPen, 0, 0)
          gl.uniform4f(progQuad.u.uScroll, 0, 0, 0, 0)
        }

        gl.useProgram(progLine.p)
        gl.uniform1f(progLine.u.uLineWidth, f.lineWidth * s.scale)   // strokes grow with their pane
        gl.uniform2f(progLine.u.uPen, 0, 0)
        this.draw(progLine, doc.frame, s.model, hue, INK)
        gl.uniform2f(progLine.u.uPen, pen, TIP)
        this.draw(progLine, doc.map, s.model, hue, fade)

        gl.useProgram(progGlyph.p)
        gl.uniform2f(progGlyph.u.uPen, 0, 0)
        gl.uniform4f(progGlyph.u.uScroll, 0, 0, 0, 0)
        this.draw(progGlyph, doc.chrome, s.model, hue)
        gl.uniform2f(progGlyph.u.uPen, pen, TIP)
        gl.uniform4f(progGlyph.u.uScroll, scroll, BODY_BOT - PITCH * 0.4, BODY_TOP + PITCH * 0.4, PITCH * 0.9)
        this.draw(progGlyph, doc.body, s.model, hue, fade * INK)
        const d = layout.at[shown] || (layout.at[shown] = {k: 0, id: 0, dist: 0, facing: true, name: '', pen: 0, scroll: 0})
        d.k = k; d.id = s.id; d.dist = s.dist; d.facing = s.facing; d.name = doc.name; d.pen = pen; d.scroll = scroll
        shown++
      }
    }
    layout.n = shown
    gl.bindTexture(gl.TEXTURE_2D, null)
  }
}
