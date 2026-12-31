// =====================================================================================
//  WORLD 3: SPREADSHEETS (id "tables") — a flight through layers of live spreadsheets
//  and chart sheets (charts.js), hung at many depths by layers.js.
//  On the live sheets, column B and CALC recalculate with rolling digits (GPU digit
//  strips fed by a tiny float texture), FX = B + CALC per row, the totals row sums the
//  live columns as they roll, and TREND holds live sparklines. Chart sheets draw
//  themselves as they come closer. Formula links run through the whole stack.
// =====================================================================================
import {mat4Plane, wrapPhase} from '../fly3d.js'
import {eachPaced} from '../steps.js'
import {buildSdfAtlas, pushGlyph as atlasGlyph, FIRST_CHAR, LAST_CHAR, ATLAS_COLS, ASCII_ROWS as ATLAS_ROWS, GLYPH_CAP, GLYPH_BASE} from '../glyph-atlas.js'
import {CHARTS, CHART_W, CHART_H, buildChart} from './charts.js'
import {flightLayers, layerFrame, setFade, doneBy, veilBehind, buildThroughWires, drawThroughWires, LAYER_GAP} from './layers.js'

// Deterministic PRNG for procedural spreadsheet generation
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hashU32 = x => {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
const hash1 = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s) }
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const TAU = Math.PI * 2

// Column B of every schema is live: it recalculates with rolling digits.
// FX = B + CALC per row, and the totals row sums B, CALC and FX continuously.
const SCHEMAS = [
  {
    title: 'QUANT_LEDGER_Q4.XLSX',
    cols: ['SYM', 'PRICE', 'DELTA', 'CHG%', 'VOL_K', 'SIGMA', 'NET_PNL', 'FORMULA'],
    colW: [0.95, 1.2, 1.0, 0.95, 0.95, 0.9, 1.2, 1.55],
    live: {dec: 2, lo: 40, hi: 960},
    genCell(r, c, rng) {
      const syms = ['NVDA', 'ASML', 'CERN', 'TSMC', 'ARM', 'AVGO', 'AAPL', 'MSFT', 'AMD', 'KLAC', 'LRCX', 'SNPS']
      if (c === 0) return {txt: syms[(r * 3 + ((rng() * 12) | 0)) % syms.length], align: 0, role: 5}
      if (c === 2) { const v = (rng() - 0.46) * 28; return {txt: (v >= 0 ? '+' : '') + v.toFixed(2), align: 1, role: v >= 0 ? 2 : 3} }
      if (c === 3) { const v = (rng() - 0.45) * 18; return {txt: (v >= 0 ? '+' : '') + v.toFixed(1) + '%', align: 1, role: v >= 0 ? 2 : 3} }
      if (c === 4) return {txt: (12 + rng() * 880).toFixed(0), align: 1, role: 1}
      if (c === 5) return {txt: (0.12 + rng() * 0.85).toFixed(3), align: 1, role: 1}
      if (c === 6) { const v = (rng() - 0.38) * 9500; return {txt: (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(0), align: 1, role: v >= 0 ? 0 : 4} }
      const fms = [`=SUM(B${r}:E${r})`, `=IRR(C${r}:G${r})`, `=NPV(0.05,G${r})`, `=B${r}*E${r}/100`, `=AVG(C2:C${r})`, `=STDEV(F2:F${r})`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
  {
    title: 'LHC_BEAM_TELEMETRY.CSV',
    cols: ['RUN', 'E_TEV', 'LUM_FB', 'FLUX', 'CHI2', 'ETA', 'SIGMA', 'CALC'],
    colW: [0.9, 1.2, 1.05, 1.15, 0.95, 0.95, 1.0, 1.5],
    live: {dec: 3, lo: 6.45, hi: 6.85},
    genCell(r, c, rng) {
      if (c === 0) return {txt: 'R' + String(4100 + r * 7), align: 0, role: 5}
      if (c === 2) return {txt: (110 + rng() * 65).toFixed(2), align: 1, role: 2}
      if (c === 3) return {txt: (1 + rng() * 8.9).toFixed(2) + 'e-3', align: 1, role: 1}
      if (c === 4) return {txt: (0.75 + rng() * 1.65).toFixed(3), align: 1, role: 0}
      if (c === 5) { const v = (rng() - 0.5) * 4.8; return {txt: (v >= 0 ? '+' : '') + v.toFixed(2), align: 1, role: 1} }
      if (c === 6) return {txt: (rng() * 5.4).toFixed(2) + 's', align: 1, role: 3}
      const fms = [`=RMS(D${r}:G${r})`, `=LOG10(D${r})`, `=FFT(B2:B${r})`, `=MAX(C2:C${r})`, `=CHI2(E${r},12)`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
  {
    title: 'WREN_V_TIMING_SI.XLSX',
    cols: ['NET', 'Z0_OHM', 'LEN_MM', 'DLY_PS', 'SKEW', 'LOSS', 'MARGIN', 'EXPR'],
    colW: [1.0, 1.2, 1.0, 1.0, 0.95, 0.95, 1.0, 1.5],
    live: {dec: 1, lo: 48.5, hi: 51.5},
    genCell(r, c, rng) {
      const nets = ['DDR_DQ', 'CLK_P', 'MGT_TX', 'VME_D', 'SPI_CK', 'ETH_RX', 'PCIE_0', 'PWR_3V']
      if (c === 0) return {txt: nets[r % nets.length] + (r % 10), align: 0, role: 5}
      if (c === 2) return {txt: (14 + rng() * 145).toFixed(1), align: 1, role: 1}
      if (c === 3) return {txt: (85 + rng() * 780).toFixed(1), align: 1, role: 2}
      if (c === 4) { const v = (rng() - 0.5) * 14; return {txt: (v >= 0 ? '+' : '') + v.toFixed(1), align: 1, role: Math.abs(v) < 4 ? 2 : 3} }
      if (c === 5) return {txt: '-' + (0.4 + rng() * 4.2).toFixed(2) + 'dB', align: 1, role: 1}
      if (c === 6) return {txt: (18 + rng() * 75).toFixed(1) + '%', align: 1, role: 0}
      const fms = [`=C${r}*6.42`, `=ABS(E${r})<5`, `=MIN(G2:G${r})`, `=SUM(D${r}:E${r})`, `=DB(F${r})`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
  {
    title: 'MATRIX_EIGEN_SOLVER.TAB',
    cols: ['IDX', 'LAM_1', 'LAM_2', 'NORM', 'COND', 'RESID', 'RANK', 'OP'],
    colW: [0.8, 1.2, 1.05, 1.05, 1.0, 1.1, 0.85, 1.5],
    live: {dec: 3, lo: -3.6, hi: 8.4, signed: true},
    genCell(r, c, rng) {
      if (c === 0) return {txt: 'M' + String(r).padStart(2, '0'), align: 0, role: 5}
      if (c === 2) return {txt: ((rng() - 0.5) * 8).toFixed(4), align: 1, role: 1}
      if (c === 3) return {txt: (rng() * 42).toFixed(3), align: 1, role: 2}
      if (c === 4) return {txt: (1 + rng() * 99).toFixed(2), align: 1, role: 0}
      if (c === 5) return {txt: (1 + rng() * 8.9).toFixed(1) + 'e-6', align: 1, role: 3}
      if (c === 6) return {txt: String(16 + ((rng() * 48) | 0)), align: 1, role: 1}
      const fms = [`=DET(B${r}:D${r})`, `=SVD(B2:E${r})`, `=DOT(B${r},C${r})`, `=NORM(D${r}:F${r})`, `=TR(B2:E6)`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
]

const CALC = {dec: 2, lo: 8, hi: 420}
const FX_DEC = 2
const VALS_W = 128          // live values per pooled sheet (data texture width)
const ROW_SCALE = 0.66      // static cell text height / row height
const LIVE_SCALE = 0.74     // rolling digits height / row height
const TOTAL_SCALE = 0.64    // totals row digits, relative to a body row
const LIVE_ALPHA = 0.97
const SHEET_W = CHART_W / 100, SHEET_H = CHART_H / 100
const SLOT_STEP = 5         // sheets of one layer are this far apart in the running order
const DRAW_START = 0.86     // a chart starts to draw at this share of the view depth…
const DRAW_END = 2.8        // …and is complete this far ahead
const DRAW_TIP = 0.05       // share of the chart that still glows behind the pen
const WIRE_INK = 0.8        // formula links between the layers
const VEIL_EXTRA = 0.13     // cells are denser than line drawings, so dim the background more

/** Parse a static numeric cell like "+1.2%", "-$420", "4.1e-3", "12.50". */
function parseCell(txt) {
  const m = /^([+-]?)(\$?)(\d+)(?:\.(\d+))?(.*)$/.exec(txt)
  if (!m) return null
  const v = parseFloat(m[3] + '.' + (m[4] || '0')) * (m[1] === '-' ? -1 : 1)
  return {v, dec: m[4] ? m[4].length : 0, suffix: m[5], dollar: !!m[2], plus: m[1] === '+'}
}

/** Totals text for a static column: SUM for plain numbers, mean (~) for unit columns. */
function columnTotal(texts) {
  const ps = texts.map(parseCell)
  if (!ps.length || ps.some(p => !p)) return null
  const suffix = ps[0].suffix
  if (ps.some(p => p.suffix !== suffix)) return null
  const dec = Math.max(...ps.map(p => p.dec))
  const sum = ps.reduce((a, p) => a + p.v, 0)
  const mean = suffix !== ''
  const v = mean ? sum / ps.length : sum
  const sign = v < 0 ? '-' : ps.some(p => p.plus) ? '+' : ''
  return (mean ? '~' : '') + sign + (ps.some(p => p.dollar) ? '$' : '') + Math.abs(v).toFixed(dec) + suffix
}

/** Highest digit place (0 = last decimal) needed for `units`, never below the units place. */
function topPlace(units, dec) {
  let t = 0
  for (let p = 10; p <= units && t < 7; p *= 10) t++
  return Math.max(t, dec)
}

function makeRoll(spec, rng, seed) {
  const scale = 10 ** spec.dec
  const base = Math.round((spec.lo + rng() * (spec.hi - spec.lo)) * scale)
  return {
    base,
    amp: Math.max(2, Math.round((spec.hi - spec.lo) * 0.025 * scale)),
    rate: 0.22 + rng() * 0.5,     // recalcs per unit of recalc phase
    off: rng(),
    seed: seed >>> 0,
  }
}

const rollValue = (c, n) => c.base + (hashU32((Math.imul(n, 0x85ebca6b) ^ c.seed) >>> 0) % (2 * c.amp + 1)) - c.amp

/** Recalc state of one rolling cell: integer units a → b, eased progress s, continuous v. */
function rollState(c, phase, out) {
  const x = phase * c.rate + c.off
  const n = Math.floor(x)
  const s = smooth(0, 0.32, x - n)
  const a = rollValue(c, n - 1)
  const b = rollValue(c, n)
  out.a = a; out.b = b; out.s = s; out.v = a + (b - a) * s
  return out
}

function buildSheetGeometry(fly, seed) {
  const rng = mulberry32(seed)
  const schema = SCHEMAS[seed % SCHEMAS.length]
  const baseCols = schema.cols.length
  const C_CALC = baseCols, C_TREND = baseCols + 1, C_FX = baseCols + 2
  const nCols = baseCols + 3
  // 18–21 rows: about 30% taller text than Phase C, still a dense sheet.
  const nRows = 18 + ((rng() * 4) | 0)
  const colW = schema.colW.concat([1.15, 0.9, 1.75])
  const colName = c => (c < baseCols ? schema.cols[c] : ['CALC', 'TREND', 'FX'][c - baseCols])
  const letter = c => String.fromCharCode(65 + c)
  const L_CALC = letter(C_CALC), L_FX = letter(C_FX)
  const liveB = schema.live
  const signed = !!liveB.signed || liveB.lo < 0

  const sheetW = SHEET_W
  const sheetH = SHEET_H
  const left = -sheetW * 0.5
  const top = sheetH * 0.5

  const gutterW = 0.24
  const totalWeight = colW.reduce((a, b) => a + b, 0)
  const colX = [left, left + gutterW]
  let acc = left + gutterW
  for (let c = 0; c < nCols; c++) {
    acc += ((sheetW - gutterW) * colW[c]) / totalWeight
    colX.push(acc)
  }

  const titleH = 0.13
  const headerH = 0.12
  const footerH = 0.12
  const bodyH = sheetH - titleH - headerH - footerH
  const rowH = bodyH / nRows

  const lines = []   // 10 floats/seg
  const quads = []   // 10 floats/quad
  const glyphs = []  // 12 floats/glyph (static text)
  const digits = []  // 12 floats/slot (rolling digits)

  const addLine = (x0, y0, x1, y1, w, alpha, role, lseed) => {
    lines.push(x0, y0, 0, x1, y1, 0, w, alpha, role, lseed)
  }
  const addQuad = (x0, y0, x1, y1, role, qseed, alpha, shape = 3, inset = 1) => {
    const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5
    const hx = Math.abs(x1 - x0) * 0.5 * inset, hy = Math.abs(y1 - y0) * 0.5 * inset
    quads.push(cx, cy, shape === 4 ? 0.004 : 0, hx, hy, 0, shape, role, qseed, alpha)
  }
  const pushGlyph = (code, x, y, h, role, rowSeed, colSeed, alpha) => {
    if (code <= FIRST_CHAR || code > LAST_CHAR) return
    const adv = h * 0.60, gw = h * 0.92
    const idx = code - FIRST_CHAR
    glyphs.push(
      x - (gw - adv) * 0.5, y, gw, h,
      (idx % ATLAS_COLS) / ATLAS_COLS, ((idx / ATLAS_COLS) | 0) / ATLAS_ROWS, 1 / ATLAS_COLS, 1 / ATLAS_ROWS,
      role, rowSeed, colSeed, alpha
    )
  }
  /** Static text. Long strings shrink (down to 60%) before anything is cut. Returns width used. */
  const addText = (str, x0, x1, yBot, yTop, align, role, rowSeed, colSeed, alpha = 0.92, scale = ROW_SCALE, hOverride = 0) => {
    let h = hOverride || (yTop - yBot) * scale
    const avail = (x1 - x0) - 0.05
    if (str.length * h * 0.6 > avail) h = Math.max(h * 0.6, avail / (str.length * 0.6))
    const adv = h * 0.60
    const maxChars = Math.max(1, Math.floor(avail / adv + 1e-6))
    const s = str.length > maxChars ? str.slice(0, maxChars) : str
    const totalW = s.length * adv
    let x = align === 1 ? (x1 - 0.028 - totalW) : align === 2 ? ((x0 + x1 - totalW) * 0.5) : (x0 + 0.025)
    const y = (yBot + yTop - h) * 0.5
    for (let i = 0; i < s.length; i++) { pushGlyph(s.charCodeAt(i), x, y, h, role, rowSeed, colSeed, alpha); x += adv }
    return totalW
  }
  /**
   * Right-aligned rolling number: one digit slot per place, sign slots, static decimal
   * point. maxAbs is the largest magnitude the cell can show; the text shrinks until
   * every needed place fits, so high digits are never cut off.
   */
  const addNumber = (vi, x0, x1, yBot, yTop, h, dec, withSign, role, rowSeed, colSeed, maxAbs = 0) => {
    const intDigits = Math.max(1, Math.floor(Math.log10(Math.max(1, maxAbs))) + 1)
    const need = Math.min(8, dec + intDigits + (withSign ? 1 : 0))
    const dot = dec > 0 ? 1 : 0
    h = Math.min(h, (x1 - x0 - 0.05) / ((need + dot) * 0.60))
    const adv = h * 0.60, gw = h * 0.92
    const y = (yBot + yTop - h) * 0.5
    const right = x1 - 0.028
    const slotX = j => right - (j + 1 + (dec > 0 && j >= dec ? 1 : 0)) * adv
    if (dec > 0) pushGlyph(46, right - (dec + 1) * adv, y, h, role, rowSeed, colSeed, LIVE_ALPHA)
    let maxPlace = Math.max(dec, need - 1)
    while (maxPlace < 7 && slotX(maxPlace + 1) >= x0 + 0.02) maxPlace++
    for (let j = 0; j <= maxPlace; j++) {
      digits.push(slotX(j) - (gw - adv) * 0.5, y, gw, h, vi, j, 0, dec, role, rowSeed, colSeed, LIVE_ALPHA)
    }
    if (withSign) {
      for (let k = dec + 1; k <= maxPlace; k++) {
        digits.push(slotX(k) - (gw - adv) * 0.5, y, gw, h, vi, k, 1, signed ? 1 : 0, role, rowSeed, colSeed, LIVE_ALPHA)
      }
    }
  }

  const yTitleBot = top - titleH
  const yHeadBot = yTitleBot - headerH
  const yBodyBot = -sheetH * 0.5 + footerH
  const yBot = -sheetH * 0.5
  const right = left + sheetW

  // Outer glowing border
  addLine(left, top, right, top, 0.0085, 0.85, 3, 0.1)
  addLine(right, top, right, yBot, 0.0085, 0.85, 3, 0.2)
  addLine(right, yBot, left, yBot, 0.0085, 0.85, 3, 0.3)
  addLine(left, yBot, left, top, 0.0085, 0.85, 3, 0.4)

  // Title, header, totals and gutter backing strips
  addQuad(left, yTitleBot, right, top, 1, 0.1, 0.11)
  addQuad(left, yHeadBot, right, yTitleBot, 2, 0.2, 0.14)
  addQuad(left, yBot, right, yBodyBot, 0, 0.95, 0.13)
  addQuad(left, yBot, colX[1], yHeadBot, 5, 0.05, 0.07)
  // Live columns get a faint tint so the eye finds the moving numbers
  addQuad(colX[C_CALC + 1], yBodyBot, colX[C_FX + 2], yHeadBot, 2, 0.6, 0.035)

  addText(`${schema.title}   [SHEET #${String((seed % 99) + 1).padStart(2, '0')}]`, left + 0.02, left + sheetW * 0.66, yTitleBot, top, 0, 3, 0, 0, 0.95, 0.66)
  addText(`fx =SUM(${L_FX}2:${L_FX}${nRows + 1})`, left + sheetW * 0.64, right - 0.02, yTitleBot, top, 1, 4, 0, 0.9, 0.9, 0.62)

  addLine(left, yTitleBot, right, yTitleBot, 0.0055, 0.72, 2, 0.25)
  addLine(left, yHeadBot, right, yHeadBot, 0.0065, 0.82, 3, 0.35)
  addLine(left, yBodyBot + 0.008, right, yBodyBot + 0.008, 0.0045, 0.68, 0, 0.85)
  addLine(left, yBodyBot, right, yBodyBot, 0.0045, 0.68, 0, 0.86)

  addText('#', colX[0], colX[1], yHeadBot, yTitleBot, 2, 5, 0.02, 0, 0.82, 0.62)
  for (let c = 0; c < nCols; c++) {
    const x0 = colX[c + 1], x1 = colX[c + 2]
    addLine(x0, yBot, x0, yTitleBot, c === 0 ? 0.0052 : 0.0028, c === 0 ? 0.62 : 0.32, 5, (c + 1) / (nCols + 1))
    addText(`${letter(c)}:${colName(c)}`, x0, x1, yHeadBot, yTitleBot, c === 0 ? 0 : 2, 3, 0.04, (c + 1) / nCols, 0.94, 0.6)
  }

  // Value layout in the data texture row: B rows, CALC rows, FX rows, then 3 totals.
  const iB = r => r, iC = r => nRows + r, iF = r => 2 * nRows + r
  const iTot = 3 * nRows
  const rollB = [], rollC = []
  const staticCols = Array.from({length: baseCols}, () => [])
  const hLive = rowH * LIVE_SCALE
  const maxB = Math.max(Math.abs(liveB.lo), Math.abs(liveB.hi))
  const maxF = maxB + CALC.hi
  const fxFormulaH = rowH * 0.5

  for (let r = 0; r < nRows; r++) {
    const yTop = yHeadBot - r * rowH
    const yLow = yTop - rowH
    const rowSeed = (r + 1) / (nRows + 2)
    const R = r + 2   // spreadsheet row number (row 1 is the header)
    if (r > 0) addLine(left, yTop, right, yTop, 0.0024, (r % 5 === 0) ? 0.42 : 0.22, 5, rowSeed)
    if (r % 4 === 1) addQuad(colX[1], yLow, right, yTop, 2, rowSeed, 0.04)
    addText(String(R), colX[0], colX[1], yLow, yTop, 2, 5, rowSeed, 0, 0.72, ROW_SCALE)

    for (let c = 0; c < baseCols; c++) {
      if (c === 1) continue
      const cell = schema.genCell(R, c, rng)
      staticCols[c].push(cell.txt)
      addText(cell.txt, colX[c + 1], colX[c + 2], yLow, yTop, cell.align, cell.role, rowSeed, (c + 1) / nCols, 0.9, ROW_SCALE)
    }

    rollB.push(makeRoll(liveB, rng, hashU32(seed * 977 + r * 31 + 1)))
    rollC.push(makeRoll(CALC, rng, hashU32(seed * 977 + r * 31 + 2)))
    addNumber(iB(r), colX[2], colX[3], yLow, yTop, hLive, liveB.dec, signed, 0, rowSeed, 2 / nCols, maxB)
    addNumber(iC(r), colX[C_CALC + 1], colX[C_CALC + 2], yLow, yTop, hLive, CALC.dec, false, 2, rowSeed, (C_CALC + 1) / nCols, CALC.hi)

    // Live trend line
    addQuad(colX[C_TREND + 1], yLow, colX[C_TREND + 2], yTop, 1, hash1(seed * 0.37 + r * 1.91), 0.9, 4, 0.86)

    // FX: the formula stays whole on the left, the rolling result sits on the right.
    const fx0 = colX[C_FX + 1], fx1 = colX[C_FX + 2]
    const fw = addText(`=B${R}+${L_CALC}${R}`, fx0, fx1, yLow, yTop, 0, 4, rowSeed, (C_FX + 1) / nCols, 0.82, 0, fxFormulaH)
    addNumber(iF(r), fx0 + fw + 0.03, fx1, yLow, yTop, hLive, FX_DEC, signed, 4, rowSeed, (C_FX + 1) / nCols, maxF)
  }

  // Totals row: static columns are real sums (or ~means) of their cells; live columns
  // are rolling sums of the rows above them, so they cascade whenever a row recalcs.
  const hTot = rowH * TOTAL_SCALE
  addText('TOT', colX[0], colX[1], yBot, yBodyBot, 2, 3, 0.98, 0, 0.95, 0.6)
  for (let c = 0; c < baseCols; c++) {
    if (c === 1) continue
    const colSeed = (c + 1) / nCols
    let txt = columnTotal(staticCols[c])
    if (c === 0) txt = `N=${nRows}`
    else if (!txt) txt = c === baseCols - 1 ? 'TOTALS' : '-'
    addText(txt, colX[c + 1], colX[c + 2], yBot, yBodyBot, c === 0 || c === baseCols - 1 ? 0 : 1, 3, 0.98, colSeed, 0.95, 0, hTot)
  }
  addNumber(iTot, colX[2], colX[3], yBot, yBodyBot, hTot, liveB.dec, signed, 3, 0.98, 2 / nCols, maxB * nRows)
  addNumber(iTot + 1, colX[C_CALC + 1], colX[C_CALC + 2], yBot, yBodyBot, hTot, CALC.dec, false, 3, 0.98, (C_CALC + 1) / nCols, CALC.hi * nRows)
  addQuad(colX[C_TREND + 1], yBot, colX[C_TREND + 2], yBodyBot, 3, hash1(seed * 0.71), 0.95, 4, 0.86)
  const tw = addText('SUM', colX[C_FX + 1], colX[C_FX + 2], yBot, yBodyBot, 0, 4, 0.98, (C_FX + 1) / nCols, 0.82, 0, fxFormulaH)
  addNumber(iTot + 2, colX[C_FX + 1] + tw + 0.03, colX[C_FX + 2], yBot, yBodyBot, hTot, FX_DEC, signed, 3, 0.98, (C_FX + 1) / nCols, maxF * nRows)

  const decB = liveB.dec
  const toFx = decB >= FX_DEC ? (u => Math.round(u / 10 ** (decB - FX_DEC))) : (u => u * 10 ** (FX_DEC - decB))

  return {
    lines: fly.createLineVAO(new Float32Array(lines)),
    quads: fly.createQuadVAO(new Float32Array(quads)),
    glyphs: fly.createGlyphVAO(new Float32Array(glyphs)),
    digits: fly.createGlyphVAO(new Float32Array(digits)),
    glyphCount: glyphs.length / 12,
    digitCount: digits.length / 12,
    lineCount: lines.length / 10,
    nRows, rollB, rollC, decB, toFx, iTot,
  }
}

/** Chart marks → GPU buffers, each mark revealed at its place in the drawing order. */
function compileChart(fly, atlas, chart) {
  const W = v => (v - CHART_W / 2) / 100, H = v => (v - CHART_H / 2) / 100, at = n => n / chart.order
  const lines = [], ld = [], quads = [], qd = [], glyphs = [], gd = []
  chart.lines.forEach((l, i) => {
    lines.push(W(l.p[0]), H(l.p[1]), (l.p[2] || 0) / 100, W(l.q[0]), H(l.q[1]), (l.q[2] || 0) / 100, l.w / 100, l.a, l.role, hash1(i >> 4))
    ld.push(at(l.n), at(l.n + 1))
  })
  chart.quads.forEach((q, i) => {
    // Shapes are drawn 1.15 times larger inside the shader and fade at their rim.
    quads.push(W(q.x), H(q.y), 0, q.hx / 100, q.hy / 100, 0, q.shape, q.role, hash1(i * 0.7), q.a); qd.push(at(q.n))
  })
  for (const t of chart.texts) {
    const h = t.h / GLYPH_CAP, adv = t.h * 0.84, w = t.s.length * adv
    let x = t.x - (t.align === 1 ? w : t.align === 2 ? w / 2 : 0)
    ;[...t.s].forEach((ch, i) => {
      if (atlasGlyph(glyphs, atlas, ch, W(x + adv / 2 - h / 2), H(t.y - GLYPH_BASE * h), h / 100, t.role, hash1(t.y), hash1(t.x), t.a)) gd.push(at(t.n + 2 * i / t.s.length))
      x += adv
    })
  }
  return {
    chart: chart.name,
    lines: fly.createLineVAO(new Float32Array(lines), null, new Float32Array(ld)),
    quads: fly.createQuadVAO(new Float32Array(quads), new Float32Array(qd)),
    glyphs: fly.createGlyphVAO(new Float32Array(glyphs), new Float32Array(gd)),
  }
}

// ---- Live value texels --------------------------------------------------------------
function writeRoll(out, o, st, dec) {
  const aa = Math.abs(st.a), bb = Math.abs(st.b)
  const neg = (st.s < 0.5 ? st.a : st.b) < 0 ? 1 : 0
  out[o] = aa; out[o + 1] = bb; out[o + 2] = st.s
  out[o + 3] = 0 + 2 * neg + 4 * topPlace(Math.max(aa, bb), dec)
}
function writeOdometer(out, o, u, dec) {
  const neg = u < -1e-6 ? 1 : 0
  const x = Math.round(Math.abs(u) * 1e4) / 1e4
  const i = Math.floor(x)
  out[o] = i; out[o + 1] = x - i; out[o + 2] = 0
  out[o + 3] = 1 + 2 * neg + 4 * topPlace(Math.floor(x + 0.5), dec)
}

const stB = {a: 0, b: 0, s: 0, v: 0}
const stC = {a: 0, b: 0, s: 0, v: 0}

/** Fill one pooled sheet's texture row. Totals and FX are exact sums of what is shown. */
function updateSheetValues(sh, phase, out, rowOff) {
  let tB = 0, tC = 0, tF = 0
  const n = sh.nRows
  for (let r = 0; r < n; r++) {
    rollState(sh.rollB[r], phase, stB)
    rollState(sh.rollC[r], phase, stC)
    writeRoll(out, rowOff + r * 4, stB, sh.decB)
    writeRoll(out, rowOff + (n + r) * 4, stC, CALC.dec)
    const fa = sh.toFx(stB.a), fb = sh.toFx(stB.b)
    const fx = fa + (fb - fa) * stB.s + stC.v
    writeOdometer(out, rowOff + (2 * n + r) * 4, fx, FX_DEC)
    tB += stB.v; tC += stC.v; tF += fx
  }
  writeOdometer(out, rowOff + sh.iTot * 4, tB, sh.decB)
  writeOdometer(out, rowOff + (sh.iTot + 1) * 4, tC, CALC.dec)
  writeOdometer(out, rowOff + (sh.iTot + 2) * 4, tF, FX_DEC)
}

function mul4(a, b, o) {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
  }
  return o
}

const POOL_SIZE = 8
const barMat = new Float32Array(16), barModel = new Float32Array(16)

export class TablesFlyWorld {
  constructor(fly) {
    this.fly = fly
    this.ready = false
    this.sheets = []   // running order: live sheets and charts take turns
    this.layout = {n: 0, at: []}   // last frame's layout, see `last`
    this.meta = {
      id: 'tables',
      name: 'Layered Spreadsheets',
      credit: 'Spreadsheets and charts: procedural sample data',
    }
    this.stats = {}
    this.used = new Set()   // live sheets in view, refilled every frame
  }

  async load(onStatus) {
    if (this.ready) return
    const {fly} = this, {gl} = fly
    onStatus && onStatus('GENERATING SDF GLYPH ATLAS')
    this.atlas = buildSdfAtlas(gl)
    onStatus && onStatus('BUILDING SPREADSHEETS AND CHARTS')
    const live = await eachPaced(Array.from({length: POOL_SIZE}), (_, i) => Object.assign(buildSheetGeometry(fly, 1001 + i * 37), {row: i}))
    const charts = await eachPaced(CHARTS, (spec, i) => compileChart(fly, this.atlas, buildChart(spec, 77 + i * 13)))
    this.sheets = []
    for (let i = 0; i < Math.max(live.length, charts.length); i++) this.sheets.push(...[live[i], charts[i]].filter(Boolean))
    const avg = f => Math.round(live.reduce((n, sh) => n + f(sh), 0) / POOL_SIZE)
    this.stats = {
      liveSheets: POOL_SIZE,
      charts: charts.length,
      avgGlyphsPerSheet: avg(sh => sh.glyphCount),
      avgDigitSlotsPerSheet: avg(sh => sh.digitCount),
      avgLinesPerSheet: avg(sh => sh.lineCount),
      atlasSize: `${ATLAS_COLS * 64}x${ATLAS_ROWS * 64}`,
    }
    // Live values: one RGBA32F texel per value, one texture row per live sheet.
    this.vals = new Float32Array(VALS_W * POOL_SIZE * 4)
    this.valsTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.valsTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, VALS_W, POOL_SIZE, 0, gl.RGBA, gl.FLOAT, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)

    this.marker = fly.createQuadVAO(new Float32Array([0, 0, 0.03, 0.5, 0.5, 0, 3, 3, 0.4, 0.42]))
    this.backing = fly.createQuadVAO(new Float32Array([0, 0, -0.004, SHEET_W / 2, SHEET_H / 2, 0, 5, 5, 0, 1]))
    this.wires = buildThroughWires(fly, 8, {roles: [2, 0, 4]})
    // Integrated phases (advanced by dt × speed each frame). Changing a speed knob
    // changes the rate only, so values and progress never jump.
    this.recalcPhase = 0
    this.progressPhase = 0
    this.ready = true
  }

  /** Last frame's layout, for tests (__viz.world().last). Built only when asked for. */
  get last() {
    return {drawn: this.layout.at.slice(0, this.layout.n).map(d => ({
      k: d.k, id: d.id, dist: +d.dist.toFixed(3), width: +d.width.toFixed(2), facing: d.facing, sheet: d.sh.chart || 'live-' + d.sh.row,
    }))}
  }

  draw(prog, vao, model, hue, pen) {
    const {gl} = this.fly
    gl.useProgram(prog.p)
    gl.uniformMatrix4fv(prog.u.uModel, false, model)
    gl.uniform1f(prog.u.uHue, hue)
    if (prog.u.uAlphaMul) gl.uniform1f(prog.u.uAlphaMul, 1)
    if (prog.u.uPen) gl.uniform2f(prog.u.uPen, pen, pen ? DRAW_TIP : 0)
    gl.bindVertexArray(vao.vao)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, vao.count)
  }

  render(ctx) {
    if (!this.ready) return
    const {fly, layout, used} = this, {gl, progLine, progQuad, progGlyph, progDigit} = fly
    const {cfg, flyZ, frame} = ctx
    const dt = Math.max(0, Math.min(0.1, ctx.dt ?? 1 / 60))
    const recalc = cfg.tableRecalc ?? 0.85
    this.recalcPhase += dt * (0.28 + recalc * 0.55)
    this.progressPhase += dt * (0.45 + recalc * 0.35)

    const f = layerFrame(frame), n = this.sheets.length
    const gap = LAYER_GAP * (cfg.tableSpacing ?? 1)
    const layers = flightLayers(flyZ, f.fogEnd, gap, cfg.tableDensity ?? 1, SHEET_W, cfg.sheetFade ?? 2)
    used.clear()
    for (let l = 0; l < layers.n; l++) {
      const layer = layers.at[l]
      for (let i = 0; i < layer.n; i++) {
        const s = layer.sheets[i]
        s.sh = this.sheets[(((layer.k + (s.id - layer.k * 4) * SLOT_STEP) % n) + n) % n]
        if (!s.sh.chart) used.add(s.sh)
      }
    }

    // One small upload per frame holds every live value on screen.
    for (const sh of used) updateSheetValues(sh, this.recalcPhase, this.vals, sh.row * VALS_W * 4)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.valsTex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, VALS_W, POOL_SIZE, gl.RGBA, gl.FLOAT, this.vals)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex)

    // Common uniforms once per program, then only per-sheet values.
    fly.bindCommon(progQuad, f); fly.bindCommon(progLine, f); fly.bindCommon(progGlyph, f); fly.bindCommon(progDigit, f)
    gl.uniform1i(progDigit.u.uAtlas, 0)
    gl.uniform1i(progDigit.u.uVals, 1)
    gl.useProgram(progGlyph.p)
    gl.uniform1i(progGlyph.u.uAtlas, 0)
    gl.useProgram(progQuad.p)
    gl.uniform1f(progQuad.u.uAnim, (this.recalcPhase * 1.3) % (4 * Math.PI))

    const drawStart = Math.max(DRAW_END + 1, f.fogEnd * DRAW_START)
    const inks = [progQuad, progLine, progGlyph, progDigit]
    let shown = 0
    for (let l = 0; l < layers.n; l++) {
      const {k, sheets, n: held} = layers.at[l]
      setFade(gl, inks, f, null)
      gl.useProgram(progLine.p)
      gl.uniform1f(progLine.u.uLineWidth, f.lineWidth)
      drawThroughWires(fly, this.wires, k, flyZ, gap, wrapPhase(frame.hue + 0.8), WIRE_INK)
      for (let i = 0; i < held; i++) {
        const s = sheets[i], {sh} = s, hue = wrapPhase(frame.hue + s.id * 0.37)
        const done = Math.max(0, Math.min(1, (drawStart - s.dist) / (drawStart - doneBy(s, DRAW_END, drawStart))))
        setFade(gl, inks, f, s)
        // 0 switches the pen off (live sheets). Past the end the glow fades instead of freezing.
        const pen = !sh.chart ? 0 : done < 1 ? Math.max(1e-4, done) : 1 + DRAW_TIP * 6
        gl.useProgram(progQuad.p)
        gl.uniform2f(progQuad.u.uPen, 0, 0)
        veilBehind(gl, progQuad, this.backing, s.model, s.veil + VEIL_EXTRA)
        this.draw(progQuad, sh.quads, s.model, hue, pen)
        if (!sh.chart) {
          const p = 0.5 + 0.5 * Math.sin(this.progressPhase + hash1(s.id * 1.31 + 0.5) * TAU)
          this.draw(progQuad, this.marker, mul4(s.model, mat4Plane(-1.7 + p * 1.6, 1.08, 0.02, 0, Math.max(0.08, p * 3.2), 0.035, 1, barMat), barModel), wrapPhase(hue + 0.4), 0)
        }
        gl.useProgram(progLine.p)
        gl.uniform1f(progLine.u.uLineWidth, f.lineWidth * s.scale)   // strokes grow with their sheet
        this.draw(progLine, sh.lines, s.model, hue, pen)
        this.draw(progGlyph, sh.glyphs, s.model, hue, pen)
        if (!sh.chart) {
          gl.useProgram(progDigit.p)
          gl.uniform1i(progDigit.u.uSheetRow, sh.row)
          this.draw(progDigit, sh.digits, s.model, hue, 0)
        }
        const d = layout.at[shown] || (layout.at[shown] = {k: 0, id: 0, dist: 0, width: 0, facing: true, sh: null})
        d.k = k; d.id = s.id; d.dist = s.dist; d.width = s.scale * SHEET_W; d.facing = s.facing; d.sh = sh
        shown++
      }
    }
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, null)
    layout.n = shown
  }
}
