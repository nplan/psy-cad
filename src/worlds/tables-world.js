// =====================================================================================
//  WORLD 3: TABLES — Infinite fly-through of numeric & formula spreadsheet sheets
//  with a runtime exact 2D Euclidean Distance Transform (EDT) SDF glyph atlas.
// =====================================================================================
import {mat4Plane, wrapPhase} from '../fly3d.js'

const FIRST_CHAR = 32
const LAST_CHAR = 126
const CHAR_COUNT = LAST_CHAR - FIRST_CHAR + 1 // 95 printable ASCII glyphs
const ATLAS_COLS = 16
const ATLAS_ROWS = 6
const CELL_PX = 64
const ATLAS_W = ATLAS_COLS * CELL_PX // 1024
const ATLAS_H = ATLAS_ROWS * CELL_PX // 384

// Exact linear-time 1D Felzenszwalb-Huttenlocher squared distance transform
function edt1d(f, n, v, z, out) {
  let k = 0
  v[0] = 0
  z[0] = -1e20
  z[1] = 1e20
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    while (s <= z[k]) {
      k--
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = 1e20
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const d = q - v[k]
    out[q] = d * d + f[v[k]]
  }
}

function edt2d(grid, w, h) {
  const maxDim = Math.max(w, h)
  const f = new Float32Array(maxDim)
  const d = new Float32Array(maxDim)
  const v = new Int32Array(maxDim)
  const z = new Float32Array(maxDim + 1)

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x]
    edt1d(f, h, v, z, d)
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y]
  }
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) f[x] = grid[row + x]
    edt1d(f, w, v, z, d)
    for (let x = 0; x < w; x++) grid[row + x] = Math.sqrt(d[x])
  }
}

/** Generate a crisp 1024x384 R8 SDF texture atlas for ASCII 32..126 in ~12ms */
function buildSdfAtlas(gl) {
  const cv = document.createElement('canvas')
  cv.width = ATLAS_W
  cv.height = ATLAS_H
  const ctx = cv.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, ATLAS_W, ATLAS_H)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '600 42px ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace'

  for (let i = 0; i < CHAR_COUNT; i++) {
    const col = i % ATLAS_COLS
    const row = (i / ATLAS_COLS) | 0
    const cx = col * CELL_PX + CELL_PX * 0.5
    const cy = row * CELL_PX + CELL_PX * 0.52
    ctx.fillText(String.fromCharCode(FIRST_CHAR + i), cx, cy)
  }

  const img = ctx.getImageData(0, 0, ATLAS_W, ATLAS_H).data
  const sdf = new Uint8Array(ATLAS_W * ATLAS_H)
  const INF = 1e12
  const spread = 8.0
  const outer = new Float32Array(CELL_PX * CELL_PX)
  const inner = new Float32Array(CELL_PX * CELL_PX)

  // Compute EDT per 64x64 glyph cell (keeps cells cleanly isolated and fast!)
  for (let i = 0; i < CHAR_COUNT; i++) {
    const col = i % ATLAS_COLS
    const row = (i / ATLAS_COLS) | 0
    const x0 = col * CELL_PX, y0 = row * CELL_PX
    for (let y = 0; y < CELL_PX; y++) {
      for (let x = 0; x < CELL_PX; x++) {
        const a = img[((y0 + y) * ATLAS_W + (x0 + x)) * 4] / 255
        const idx = y * CELL_PX + x
        outer[idx] = a >= 0.5 ? 0 : INF
        inner[idx] = a < 0.5 ? 0 : INF
      }
    }
    edt2d(outer, CELL_PX, CELL_PX)
    edt2d(inner, CELL_PX, CELL_PX)
    for (let y = 0; y < CELL_PX; y++) {
      for (let x = 0; x < CELL_PX; x++) {
        const idx = y * CELL_PX + x
        const sd = inner[idx] - outer[idx]
        const norm = Math.max(0, Math.min(1, 0.5 + sd / (2 * spread)))
        sdf[(y0 + y) * ATLAS_W + (x0 + x)] = Math.round(norm * 255)
      }
    }
  }

  const tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, ATLAS_W, ATLAS_H, 0, gl.RED, gl.UNSIGNED_BYTE, sdf)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return tex
}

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

const SCHEMAS = [
  {
    title: 'QUANT_LEDGER_Q4.XLSX',
    cols: ['SYM', 'PRICE', 'DELTA', 'CHG%', 'VOL_K', 'SIGMA', 'NET_PNL', 'FORMULA'],
    colW: [0.95, 1.1, 1.0, 0.95, 1.0, 0.95, 1.2, 1.65],
    genCell(r, c, rng) {
      const syms = ['NVDA', 'ASML', 'CERN', 'TSMC', 'ARM', 'AVGO', 'AAPL', 'MSFT', 'AMD', 'KLAC', 'LRCX', 'SNPS']
      if (c === 0) return {txt: syms[(r * 3 + ((rng() * 12) | 0)) % syms.length], align: 0, role: 5}
      if (c === 1) return {txt: (40 + rng() * 920).toFixed(2), align: 1, role: 0}
      if (c === 2) { const v = (rng() - 0.46) * 28; return {txt: (v >= 0 ? '+' : '') + v.toFixed(2), align: 1, role: v >= 0 ? 2 : 3} }
      if (c === 3) { const v = (rng() - 0.45) * 18; return {txt: (v >= 0 ? '+' : '') + v.toFixed(1) + '%', align: 1, role: v >= 0 ? 2 : 3} }
      if (c === 4) return {txt: (12 + rng() * 880).toFixed(0), align: 1, role: 1}
      if (c === 5) return {txt: (0.12 + rng() * 0.85).toFixed(3), align: 1, role: 1}
      if (c === 6) { const v = (rng() - 0.38) * 9500; return {txt: (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(0), align: 1, role: v >= 0 ? 0 : 4} }
      const fms = [`=SUM(B${r}:E${r})`, `=IRR(C${r}:G${r})`, `=NPV(0.05,G${r})`, `=B${r}*E${r}/100`, `=AVG(C2:C${r + 1})`, `=STDEV(F2:F${r + 1})`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
  {
    title: 'LHC_BEAM_TELEMETRY.CSV',
    cols: ['RUN', 'E_TEV', 'LUM_FB', 'FLUX', 'CHI2', 'ETA', 'SIGMA', 'CALC'],
    colW: [0.9, 0.95, 1.05, 1.15, 0.95, 0.95, 1.05, 1.6],
    genCell(r, c, rng) {
      if (c === 0) return {txt: 'R' + String(4100 + r * 7), align: 0, role: 5}
      if (c === 1) return {txt: (6.45 + rng() * 0.4).toFixed(3), align: 1, role: 0}
      if (c === 2) return {txt: (110 + rng() * 65).toFixed(2), align: 1, role: 2}
      if (c === 3) return {txt: (1 + rng() * 8.9).toFixed(2) + 'e-3', align: 1, role: 1}
      if (c === 4) return {txt: (0.75 + rng() * 1.65).toFixed(3), align: 1, role: 0}
      if (c === 5) { const v = (rng() - 0.5) * 4.8; return {txt: (v >= 0 ? '+' : '') + v.toFixed(2), align: 1, role: 1} }
      if (c === 6) return {txt: (rng() * 5.4).toFixed(2) + 's', align: 1, role: 3}
      const fms = [`=RMS(D${r}:G${r})`, `=LOG10(D${r})`, `=FFT(B2:B${r + 2})`, `=MAX(C2:C${r + 2})`, `=CHI2(E${r},12)`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
  {
    title: 'WREN_V_TIMING_SI.XLSX',
    cols: ['NET', 'Z0_OHM', 'LEN_MM', 'DLY_PS', 'SKEW', 'LOSS', 'MARGIN', 'EXPR'],
    colW: [1.0, 1.0, 1.0, 1.0, 0.95, 0.95, 1.05, 1.65],
    genCell(r, c, rng) {
      const nets = ['DDR_DQ', 'CLK_P', 'MGT_TX', 'VME_D', 'SPI_CK', 'ETH_RX', 'PCIE_0', 'PWR_3V']
      if (c === 0) return {txt: nets[r % nets.length] + (r % 10), align: 0, role: 5}
      if (c === 1) return {txt: (48.5 + rng() * 3.0).toFixed(1), align: 1, role: 0}
      if (c === 2) return {txt: (14 + rng() * 145).toFixed(1), align: 1, role: 1}
      if (c === 3) return {txt: (85 + rng() * 780).toFixed(1), align: 1, role: 2}
      if (c === 4) { const v = (rng() - 0.5) * 14; return {txt: (v >= 0 ? '+' : '') + v.toFixed(1), align: 1, role: Math.abs(v) < 4 ? 2 : 3} }
      if (c === 5) return {txt: '-' + (0.4 + rng() * 4.2).toFixed(2) + 'dB', align: 1, role: 1}
      if (c === 6) return {txt: (18 + rng() * 75).toFixed(1) + '%', align: 1, role: 0}
      const fms = [`=C${r}*6.42`, `=ABS(E${r})<5`, `=MIN(G2:G${r + 1})`, `=SUM(D${r}:E${r})`, `=DB(F${r})`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
  {
    title: 'MATRIX_EIGEN_SOLVER.TAB',
    cols: ['IDX', 'LAM_1', 'LAM_2', 'NORM', 'COND', 'RESID', 'RANK', 'OP'],
    colW: [0.8, 1.05, 1.05, 1.05, 1.0, 1.15, 0.85, 1.6],
    genCell(r, c, rng) {
      if (c === 0) return {txt: 'M' + String(r).padStart(2, '0'), align: 0, role: 5}
      if (c === 1) return {txt: ((rng() - 0.3) * 12).toFixed(4), align: 1, role: 0}
      if (c === 2) return {txt: ((rng() - 0.5) * 8).toFixed(4), align: 1, role: 1}
      if (c === 3) return {txt: (rng() * 42).toFixed(3), align: 1, role: 2}
      if (c === 4) return {txt: (1 + rng() * 99).toFixed(2), align: 1, role: 0}
      if (c === 5) return {txt: (1 + rng() * 8.9).toFixed(1) + 'e-6', align: 1, role: 3}
      if (c === 6) return {txt: String(16 + ((rng() * 48) | 0)), align: 1, role: 1}
      const fms = [`=DET(B${r}:D${r})`, `=SVD(B2:E${r + 2})`, `=DOT(B${r},C${r})`, `=NORM(D${r}:F${r})`, `=TR(B2:E6)`]
      return {txt: fms[r % fms.length], align: 0, role: 4}
    },
  },
]

function buildSheetGeometry(fly, seed) {
  const rng = mulberry32(seed)
  const schema = SCHEMAS[seed % SCHEMAS.length]
  const baseCols = schema.cols.length
  const nCols = baseCols + 4
  const nRows = 32 + ((rng() * 5) | 0)
  const colW = schema.colW.concat([0.82, 0.82, 0.9, 1.2])
  const colName = c => (c < baseCols ? schema.cols[c] : (c === nCols - 1 ? 'FX' : 'CALC' + (c - baseCols + 1)))

  const sheetW = 3.55
  const sheetH = 2.28
  const left = -sheetW * 0.5
  const top = sheetH * 0.5

  // Compute column X boundaries (row-index gutter + data columns)
  const gutterW = 0.24
  const totalWeight = colW.reduce((a, b) => a + b, 0)
  const colX = [left, left + gutterW]
  let acc = left + gutterW
  for (let c = 0; c < nCols; c++) {
    acc += ((sheetW - gutterW) * colW[c]) / totalWeight
    colX.push(acc)
  }

  // Row Y boundaries: title bar + col letters + col headers + data rows + totals row
  const titleH = 0.13
  const headerH = 0.12
  const footerH = 0.12
  const bodyH = sheetH - titleH - headerH - footerH
  const rowH = bodyH / nRows

  const lines = []  // 10 floats/seg
  const quads = []  // 10 floats/quad
  const glyphs = [] // 12 floats/glyph
  const live = []

  const addLine = (x0, y0, x1, y1, w, alpha, role, lseed) => {
    lines.push(x0, y0, 0, x1, y1, 0, w, alpha, role, lseed)
  }
  const addQuad = (x0, y0, x1, y1, role, qseed, alpha) => {
    const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5
    const hx = Math.abs(x1 - x0) * 0.5, hy = Math.abs(y1 - y0) * 0.5
    quads.push(cx, cy, 0, hx, hy, 0, 3.0, role, qseed, alpha)
  }
  const addText = (str, x0, x1, yBot, yTop, align, role, rowSeed, colSeed, alpha = 0.92, scale = 0.74) => {
    const h = (yTop - yBot) * scale
    const adv = h * 0.60
    const gw = h * 0.92
    const maxChars = Math.max(1, Math.floor(((x1 - x0) - 0.04) / adv))
    const s = str.length > maxChars ? str.slice(0, maxChars) : str
    const totalW = s.length * adv
    let x = align === 1 ? (x1 - 0.028 - totalW) : align === 2 ? ((x0 + x1 - totalW) * 0.5) : (x0 + 0.028)
    const y = (yBot + yTop - h) * 0.5
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i)
      if (code > FIRST_CHAR && code <= LAST_CHAR) {
        const idx = code - FIRST_CHAR
        const gx = (idx % ATLAS_COLS) / ATLAS_COLS
        const gy = ((idx / ATLAS_COLS) | 0) / ATLAS_ROWS
        glyphs.push(
          x - (gw - adv) * 0.5, y, gw, h,
          gx, gy, 1 / ATLAS_COLS, 1 / ATLAS_ROWS,
          role, rowSeed, colSeed, alpha
        )
      }
      x += adv
    }
  }

  const yTitleBot = top - titleH
  const yHeadBot = yTitleBot - headerH
  const yBodyBot = -sheetH * 0.5 + footerH
  const yBot = -sheetH * 0.5

  // Outer glowing border
  addLine(left, top, left + sheetW, top, 0.0085, 0.85, 3, 0.1)
  addLine(left + sheetW, top, left + sheetW, yBot, 0.0085, 0.85, 3, 0.2)
  addLine(left + sheetW, yBot, left, yBot, 0.0085, 0.85, 3, 0.3)
  addLine(left, yBot, left, top, 0.0085, 0.85, 3, 0.4)

  // Title & Header backing strips
  addQuad(left, yTitleBot, left + sheetW, top, 1, 0.1, 0.11)
  addQuad(left, yHeadBot, left + sheetW, yTitleBot, 2, 0.2, 0.14)
  addQuad(left, yBot, left + sheetW, yBodyBot, 0, 0.95, 0.13) // totals bar
  addQuad(left, yBot, colX[1], yHeadBot, 5, 0.05, 0.07)       // row index gutter

  // Title text & sheet metadata
  addText(`${schema.title}   [SHEET #${String((seed % 99) + 1).padStart(2, '0')}]`, left + 0.02, left + sheetW * 0.72, yTitleBot, top, 0, 3, 0, 0, 0.95, 0.66)
  addText(`fx =SUM(B2:H${nRows + 1})`, left + sheetW * 0.68, left + sheetW - 0.02, yTitleBot, top, 1, 4, 0, 0.9, 0.88, 0.62)

  // Header divider lines
  addLine(left, yTitleBot, left + sheetW, yTitleBot, 0.0055, 0.72, 2, 0.25)
  addLine(left, yHeadBot, left + sheetW, yHeadBot, 0.0065, 0.82, 3, 0.35)
  // Double totals separator
  addLine(left, yBodyBot + 0.008, left + sheetW, yBodyBot + 0.008, 0.0045, 0.68, 0, 0.85)
  addLine(left, yBodyBot, left + sheetW, yBodyBot, 0.0045, 0.68, 0, 0.86)

  // Vertical column grid lines + column headers
  addText('#', colX[0], colX[1], yHeadBot, yTitleBot, 2, 5, 0.02, 0, 0.82, 0.66)
  for (let c = 0; c < nCols; c++) {
    const x0 = colX[c + 1], x1 = colX[c + 2]
    addLine(x0, yBot, x0, yTitleBot, c === 0 ? 0.0052 : 0.0028, c === 0 ? 0.62 : 0.32, 5, (c + 1) / (nCols + 1))
    const colLetter = String.fromCharCode(65 + c)
    addText(`${colLetter}:${colName(c)}`, x0, x1, yHeadBot, yTitleBot, c === 0 ? 0 : 2, 3, 0.04, (c + 1) / nCols, 0.94, 0.58)
  }

  // Horizontal row lines + cells + real numeric & formula glyphs
  for (let r = 0; r < nRows; r++) {
    const yTop = yHeadBot - r * rowH
    const yLow = yTop - rowH
    const rowSeed = (r + 1) / (nRows + 2)
    if (r > 0) {
      addLine(left, yTop, left + sheetW, yTop, 0.0024, (r % 5 === 0) ? 0.42 : 0.22, 5, rowSeed)
    }
    // Subtle zebra / active cell highlight
    if (r % 4 === 1) {
      addQuad(colX[1], yLow, left + sheetW, yTop, 2, rowSeed, 0.04)
    }
    addText(String(r + 1).padStart(2, '0'), colX[0], colX[1], yLow, yTop, 2, 5, rowSeed, 0, 0.72, 0.68)

    for (let c = 0; c < nCols; c++) {
      let cell
      if (c < baseCols) cell = schema.genCell(r + 1, c, rng)
      else if (c === nCols - 1) cell = {txt: `=B${r + 1}*D${r + 1}`, align: 0, role: 4}
      else { const v = 8 + rng() * 420; cell = {txt: v.toFixed(2), align: 1, role: c % 3, base: v} }
      const colSeed = (c + 1) / nCols
      const rolling = (c === 1 || c === 3 || c === nCols - 2 || c === nCols - 1)
      if (rolling) {
        const base = cell.base != null ? cell.base : (parseFloat(String(cell.txt).replace(/[^0-9.+-]/g, '')) || (12 + r))
        live.push({
          x0: colX[c + 1], x1: colX[c + 2], y0: yLow, y1: yTop,
          align: cell.align, role: cell.role, rowSeed, colSeed,
          base, amp: 0.35 + (c % 5) * 0.22, rate: 0.22 + (c % 4) * 0.07, phase: r * 0.37 + c * 0.9,
          dec: c === nCols - 1 ? 2 : 2,
          formula: c === nCols - 1 ? cell.txt : '',
          signed: c === 2 || c === 3,
        })
      } else {
        addText(cell.txt, colX[c + 1], colX[c + 2], yLow, yTop, cell.align, cell.role, rowSeed, colSeed, 0.90, 0.58)
      }
    }
  }

  // Totals / summary row at bottom
  addText('TOT', colX[0], colX[1], yBot, yBodyBot, 2, 3, 0.98, 0, 0.95, 0.62)
  for (let c = 0; c < nCols; c++) {
    const colSeed = (c + 1) / nCols
    let val
    if (c === 0) val = `N=${nRows}`
    else if (c === nCols - 1) val = `=SUM(B${nRows + 1}:G${nRows + 1})`
    else val = (100 + rng() * 9800).toFixed(c % 2 === 0 ? 1 : 2)
    addText(val, colX[c + 1], colX[c + 2], yBot, yBodyBot, c === 0 || c === nCols - 1 ? 0 : 1, 3, 0.98, colSeed, 0.95, 0.65)
  }

  return {
    lines: fly.createLineVAO(new Float32Array(lines)),
    quads: fly.createQuadVAO(new Float32Array(quads)),
    glyphs: fly.createGlyphVAO(new Float32Array(glyphs)),
    glyphCount: glyphs.length / 12,
    lineCount: lines.length / 10,
    live,
  }
}

const hash1 = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s) }

function mul4(a, b) {
  const o = new Float32Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
  }
  return o
}

const LIVE_SCALE = 0.62
const LIVE_ALPHA = 0.96

/** Characters that fit in a live cell (same metrics as writeGlyphs). */
function liveMaxChars(cell) {
  const adv = (cell.y1 - cell.y0) * LIVE_SCALE * 0.60
  return Math.max(1, Math.floor(((cell.x1 - cell.x0) - 0.03) / Math.max(1e-4, adv)))
}

/**
 * Write one cell's text into a preallocated Float32Array (12 floats per glyph),
 * starting at glyph index n. Returns the new glyph count. No per-frame allocation.
 */
function writeGlyphs(out, n, str, cell) {
  const {x0, x1, y0: yBot, y1: yTop, align, role, rowSeed, colSeed} = cell
  const h = (yTop - yBot) * LIVE_SCALE
  const adv = h * 0.60
  const gw = h * 0.92
  const len = Math.min(str.length, cell.maxChars)
  const totalW = len * adv
  let x = align === 1 ? (x1 - 0.02 - totalW) : (x0 + 0.02)
  const y = (yBot + yTop - h) * 0.5
  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(i)
    if (code > FIRST_CHAR && code <= LAST_CHAR) {
      const idx = code - FIRST_CHAR
      const k = n * 12
      out[k] = x - (gw - adv) * 0.5; out[k + 1] = y; out[k + 2] = gw; out[k + 3] = h
      out[k + 4] = (idx % ATLAS_COLS) / ATLAS_COLS
      out[k + 5] = ((idx / ATLAS_COLS) | 0) / ATLAS_ROWS
      out[k + 6] = 1 / ATLAS_COLS; out[k + 7] = 1 / ATLAS_ROWS
      out[k + 8] = role; out[k + 9] = rowSeed; out[k + 10] = colSeed; out[k + 11] = LIVE_ALPHA
      n++
    }
    x += adv
  }
  return n
}

/** Live value text. `phase` is an integrated recalc phase, so knob changes never jump it. */
function liveText(cell, phase) {
  const v = cell.base + cell.amp * Math.sin(phase * cell.rate + cell.phase)
  if (cell.formula) {
    // Result first so the part that changes is never the part that gets truncated.
    return v.toFixed(cell.dec) + ' ' + cell.formula
  }
  const n = Math.abs(v).toFixed(cell.dec)
  return (cell.signed ? (v >= 0 ? '+' : '-') : '') + n
}

// Deterministic per-sheet-instance offsets so each sheet's cursor and progress bar
// run on their own phase (no synchronized marching, no jumps between stations).
const instanceSeed = (k, s) => hash1(k * 4.17 + s * 1.31 + 0.5)

export class TablesFlyWorld {
  constructor(fly) {
    this.fly = fly
    this.ready = false
    this.atlasTex = null
    this.sheets = []
    this.meta = {
      id: 'tables',
      name: 'Infinite Spreadsheets',
      credit: 'Tables: Procedural SDF Numeric Grids',
    }
    this.stats = {}
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('GENERATING SDF GLYPH ATLAS')
    this.atlasTex = buildSdfAtlas(this.fly.gl)
    onStatus && onStatus('BUILDING SPREADSHEET SHEETS')
    const poolSize = 8
    let totalGlyphs = 0, totalLines = 0
    for (let i = 0; i < poolSize; i++) {
      const sh = buildSheetGeometry(this.fly, 1001 + i * 37)
      this.sheets.push(sh)
      totalGlyphs += sh.glyphCount
      totalLines += sh.lineCount
    }
    this.stats = {
      sheetsInPool: poolSize,
      avgGlyphsPerSheet: Math.round(totalGlyphs / poolSize),
      avgLinesPerSheet: Math.round(totalLines / poolSize),
      atlasSize: `${ATLAS_W}x${ATLAS_H}`,
    }
    // One dynamic live-digit buffer per pooled sheet, sized for its worst case.
    // Every visible sheet instance draws its live cells (no empty-then-full pop-in).
    for (const sh of this.sheets) {
      let cap = 0
      for (const cell of sh.live) { cell.maxChars = liveMaxChars(cell); cap += cell.maxChars }
      sh.liveCpu = new Float32Array(Math.max(1, cap) * 12)
      sh.liveVao = this.fly.createDynamicGlyphVAO(cap)
      sh.liveFrame = -1
    }
    this.marker = this.fly.createQuadVAO(new Float32Array([0, 0, 0.03, 0.5, 0.5, 0, 3, 3, 0.4, 0.42]))
    // Integrated phases (advanced by dt × speed each frame). Changing a speed knob
    // changes the rate only, so values, cursor and progress never jump.
    this.recalcPhase = 0
    this.cursorPhase = 0
    this.progressPhase = 0
    this.frameNo = 0
    this.ready = true
  }

  render(ctx) {
    if (!this.ready) return
    const {gl} = this.fly
    const {cfg, flyZ, frame} = ctx

    const sheetGap = 2.55 * (cfg.tableSpacing ?? 1)
    const fogEnd = frame.fogEnd
    const tFrame = {...frame, fogEnd, nearFade0: 0.18, nearFade1: 0.7}
    const density = Math.max(0.35, Math.min(1.0, cfg.tableDensity ?? 1))
    const spots = density > 0.62
      ? [[-1.05, 0.62], [1.05, 0.62], [-1.05, -0.62], [1.05, -0.62]]
      : [[-0.95, 0], [0.95, 0]]
    const dt = Math.max(0, Math.min(0.1, ctx.dt ?? 1 / 60))
    const recalc = cfg.tableRecalc ?? 0.85
    this.recalcPhase += dt * (0.28 + recalc * 0.55)
    this.cursorPhase += dt * 0.55 * (cfg.tableCursor ?? 0.7)
    this.progressPhase += dt * (0.45 + recalc * 0.35)
    this.frameNo++

    const kMin = Math.floor((flyZ - 0.1) / sheetGap)
    const kMax = Math.floor((flyZ + fogEnd) / sheetGap)

    const visible = []
    for (let k = kMin; k <= kMax; k++) {
      const d = k * sheetGap
      if (d < flyZ + 0.12 || d > flyZ + fogEnd) continue
      const sc = 0.58
      for (let s = 0; s < spots.length; s++) {
        const sh = this.sheets[(((k * 4 + s) % this.sheets.length) + this.sheets.length) % this.sheets.length]
        const offX = spots[s][0] * sc
        const offY = spots[s][1] * sc
        // Camera-relative: a sheet at flight distance d sits at view z = flyZ - d.
        const model = mat4Plane(offX, offY, flyZ - d, 0, sc, sc, 1)
        visible.push({sh, model, hueOff: k * 0.33 + s * 0.08, k, s})
      }
    }

    // Pass 1: Translucent header / totals / active-cell highlight backing quads,
    // then each sheet's own cell cursor and progress strip (quad program still bound).
    const pQuad = this.fly.progQuad
    this.fly.bindCommon(pQuad, tFrame)
    for (const v of visible) {
      gl.uniformMatrix4fv(pQuad.u.uModel, false, v.model)
      gl.uniform1f(pQuad.u.uHue, wrapPhase(frame.hue + v.hueOff))
      gl.bindVertexArray(v.sh.quads.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, v.sh.quads.count)
    }

    if ((cfg.tableCursor ?? 0) > 0.02) {
      gl.bindVertexArray(this.marker.vao)
      for (const v of visible) {
        const cells = v.sh.live
        if (!cells || !cells.length) continue
        const seed = instanceSeed(v.k, v.s)
        const n = cells.length
        const pos = ((this.cursorPhase + seed * n) % n + n) % n
        const i0 = pos | 0
        // Ease between cells so the cursor glides, then rests briefly on each cell.
        const fr = pos - i0
        const f = fr * fr * (3 - 2 * fr)
        const a = cells[i0]
        const b = cells[(i0 + 1) % n]
        const x0 = a.x0 + (b.x0 - a.x0) * f
        const x1 = a.x1 + (b.x1 - a.x1) * f
        const y0 = a.y0 + (b.y0 - a.y0) * f
        const y1 = a.y1 + (b.y1 - a.y1) * f
        const local = mat4Plane((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0.02, 0, Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
        gl.uniformMatrix4fv(pQuad.u.uModel, false, mul4(v.model, local))
        gl.uniform1f(pQuad.u.uHue, wrapPhase(frame.hue + v.hueOff + 0.4))
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1)
        const prog = 0.5 + 0.5 * Math.sin(this.progressPhase + seed * 6.2831853)
        const bar = mat4Plane(-1.7 + prog * 1.6, 1.08, 0.02, 0, Math.max(0.08, prog * 3.2), 0.035, 1)
        gl.uniformMatrix4fv(pQuad.u.uModel, false, mul4(v.model, bar))
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1)
      }
    }

    // Pass 2: Dense spreadsheet gridlines & double totals frame
    const pLine = this.fly.progLine
    this.fly.bindCommon(pLine, tFrame)
    for (const v of visible) {
      gl.uniformMatrix4fv(pLine.u.uModel, false, v.model)
      gl.uniform1f(pLine.u.uHue, wrapPhase(frame.hue + v.hueOff))
      gl.bindVertexArray(v.sh.lines.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, v.sh.lines.count)
    }

    // Pass 3: static glyphs, full set (density chooses how many sheets, never which digits)
    const pGlyph = this.fly.progGlyph
    this.fly.bindCommon(pGlyph, tFrame)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex)
    gl.uniform1i(pGlyph.u.uAtlas, 0)
    for (const v of visible) {
      gl.uniformMatrix4fv(pGlyph.u.uModel, false, v.model)
      gl.uniform1f(pGlyph.u.uHue, wrapPhase(frame.hue + v.hueOff))
      gl.bindVertexArray(v.sh.glyphs.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, v.sh.glyphs.count)
    }

    // Pass 4: rolling digits and formula results on EVERY visible sheet.
    // Each pooled sheet's text is rebuilt at most once per frame into its own
    // preallocated buffer, then drawn for every instance that uses it.
    for (const v of visible) {
      const sh = v.sh
      if (!sh.live.length) continue
      if (sh.liveFrame !== this.frameNo) {
        sh.liveFrame = this.frameNo
        let n = 0
        for (const cell of sh.live) n = writeGlyphs(sh.liveCpu, n, liveText(cell, this.recalcPhase), cell)
        this.fly.writeGlyphs(sh.liveVao, sh.liveCpu, n)
      }
      if (!sh.liveVao.count) continue
      gl.bindVertexArray(sh.liveVao.vao)
      gl.uniformMatrix4fv(pGlyph.u.uModel, false, v.model)
      gl.uniform1f(pGlyph.u.uHue, wrapPhase(frame.hue + v.hueOff))
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, sh.liveVao.count)
    }
  }
}
