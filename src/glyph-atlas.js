// =====================================================================================
//  GLYPH ATLAS — runtime SDF glyphs (exact 2D Euclidean distance transform) shared by the
//  Spreadsheets, Drawing and Code worlds.
// =====================================================================================
export const FIRST_CHAR = 32
export const LAST_CHAR = 126
export const ATLAS_COLS = 16
export const ASCII_ROWS = 6 // 95 printable ASCII glyphs
const CELL_PX = 64
const ATLAS_W = ATLAS_COLS * CELL_PX // 1024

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

/**
 * Generate a crisp R8 SDF texture atlas for ASCII 32..126 (1024x384, ~12 ms). Characters in
 * `extra` (drafting symbols) go on extra rows below. Returns {tex, rows, cell(char)}; cell()
 * is the atlas index of a character, or -1 for a blank or unknown one.
 */
export function buildSdfAtlas(gl, extra = '') {
  const chars = []
  for (let c = FIRST_CHAR; c <= LAST_CHAR; c++) chars.push(String.fromCharCode(c))
  const index = new Map(chars.map((c, i) => [c, i]))
  ;[...extra].forEach((c, i) => { chars[ASCII_ROWS * ATLAS_COLS + i] = c; index.set(c, ASCII_ROWS * ATLAS_COLS + i) })
  const CHAR_COUNT = chars.length
  const ATLAS_ROWS = Math.max(ASCII_ROWS, Math.ceil(CHAR_COUNT / ATLAS_COLS))
  const ATLAS_H = ATLAS_ROWS * CELL_PX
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
    if (chars[i]) ctx.fillText(chars[i], cx, cy)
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
        // Edge pixels carry their antialiased coverage as a sub-pixel distance, which keeps
        // large glyphs free of stair steps.
        const d = 0.5 - a
        outer[idx] = a >= 1 ? 0 : a <= 0 ? INF : Math.max(0, d) ** 2
        inner[idx] = a <= 0 ? 0 : a >= 1 ? INF : Math.max(0, -d) ** 2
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
  return {tex, rows: ATLAS_ROWS, cell: ch => (ch === ' ' ? -1 : index.get(ch) ?? -1)}
}

/** Append one 12-float glyph instance (see VS_GLYPH3D). (x, y) is the bottom left of a square cell of size h. */
export function pushGlyph(out, atlas, ch, x, y, h, role, rowSeed, colSeed, alpha) {
  const i = atlas.cell(ch)
  if (i < 0) return false
  out.push(x, y, h, h, (i % ATLAS_COLS) / ATLAS_COLS, ((i / ATLAS_COLS) | 0) / atlas.rows, 1 / ATLAS_COLS, 1 / atlas.rows, role, rowSeed, colSeed, alpha)
  return true
}
// Metrics of the 600 42px monospace face inside its 64 px cell, as fractions of the cell.
export const GLYPH_ADV = 0.395     // natural advance
export const GLYPH_CAP = 0.47      // cap height
export const GLYPH_BASE = 0.245    // baseline above the cell bottom
