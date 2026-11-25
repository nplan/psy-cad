// Turn a numeric table into a technical plate: a framed contour field of the
// matrix, a grid, and a stack of the busiest columns as scope traces.
import {bucketAdd, finishDrawing} from './geom.js'
import {textPolylines} from './font.js'

function parseTable(text) {
  const src = String(text).replace(/^\uFEFF/, '').trim()
  const lines = src.split(/\r\n|\n|\r/).filter(l => l.trim())
  if (lines.length < 2) throw new Error('CSV needs a header and at least one row')
  const sample = lines.slice(0, 8).join('\n')
  const commas = (sample.match(/,/g) || []).length
  const tabs = (sample.match(/\t/g) || []).length
  const semis = (sample.match(/;/g) || []).length
  const delim = tabs > commas && tabs > semis ? '\t' : semis > commas ? ';' : ','
  const rows = lines.map(line => splitRow(line, delim))
  const width = Math.max(...rows.map(r => r.length))
  const headerCells = rows[0]
  const headerNumeric = headerCells.filter(c => c.trim() && !isNaN(+c)).length
  const hasHeader = headerNumeric < headerCells.filter(c => c.trim()).length * 0.6
  const body = hasHeader ? rows.slice(1) : rows
  const headers = hasHeader ? headerCells : body[0].map((_, i) => 'C' + (i + 1))
  const cols = []
  for (let c = 0; c < width; c++) {
    const vals = []
    let numeric = 0, seen = 0
    for (const r of body) {
      const cell = (r[c] || '').trim()
      if (!cell) { vals.push(NaN); continue }
      seen++
      const n = +cell.replace(/[%$,]/g, '')
      if (n === n) { numeric++; vals.push(n) } else vals.push(NaN)
    }
    if (seen && numeric >= seen * 0.7 && numeric >= 2) cols.push({name: headers[c] || 'C' + (c + 1), vals})
  }
  if (cols.length < 1) throw new Error('No numeric columns in that table')
  return {cols, rowCount: body.length}
}

function splitRow(line, delim) {
  const out = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false }
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === delim) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

function isAxis(vals) {
  let inc = 0, n = 0, prev = NaN
  for (const v of vals) {
    if (v !== v) continue
    if (prev === prev) { n++; if (v >= prev) inc++ }
    prev = v
  }
  return n > 8 && inc / n > 0.98
}

function marching(field, w, h, level) {
  const segs = []
  const lerp = (a, b, ax, ay, bx, by) => {
    const den = b - a
    const t = Math.abs(den) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (level - a) / den))
    return [ax + (bx - ax) * t, ay + (by - ay) * t]
  }
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const v = [field[y * w + x], field[y * w + x + 1], field[(y + 1) * w + x + 1], field[(y + 1) * w + x]]
    if (v.some(z => z !== z)) continue
    const ins = v.map(z => z >= level)
    const edges = []
    if (ins[0] !== ins[1]) edges.push(0)
    if (ins[1] !== ins[2]) edges.push(1)
    if (ins[2] !== ins[3]) edges.push(2)
    if (ins[3] !== ins[0]) edges.push(3)
    const pt = e => e === 0 ? lerp(v[0], v[1], x, y, x + 1, y)
      : e === 1 ? lerp(v[1], v[2], x + 1, y, x + 1, y + 1)
      : e === 2 ? lerp(v[3], v[2], x, y + 1, x + 1, y + 1)
      : lerp(v[0], v[3], x, y, x, y + 1)
    let pairs
    if (edges.length === 2) pairs = [[edges[0], edges[1]]]
    else if (edges.length === 4) {
      const avg = (v[0] + v[1] + v[2] + v[3]) / 4
      const diag = ins[0] && ins[2]
      pairs = diag
        ? (avg >= level ? [[0, 1], [3, 2]] : [[0, 3], [1, 2]])
        : (avg >= level ? [[0, 3], [1, 2]] : [[0, 1], [2, 3]])
    } else continue
    for (const [a, b] of pairs) segs.push([pt(a), pt(b)])
  }
  return segs
}

function joinSegs(segs) {
  const key = p => (Math.round(p[0] * 50) + ',' + Math.round(p[1] * 50))
  const adj = new Map()
  segs.forEach((s, i) => {
    for (const end of [0, 1]) {
      const k = key(s[end])
      if (!adj.has(k)) adj.set(k, [])
      adj.get(k).push([i, end])
    }
  })
  const used = new Uint8Array(segs.length)
  const lines = []
  for (let s = 0; s < segs.length; s++) {
    if (used[s]) continue
    used[s] = 1
    const chain = [segs[s][0].slice(), segs[s][1].slice()]
    for (const end of [0, 1]) {
      for (;;) {
        const k = key(end === 0 ? chain[0] : chain[chain.length - 1])
        let nxt = null
        for (const [i, side] of adj.get(k) || []) if (!used[i]) { nxt = [i, side]; break }
        if (!nxt) break
        used[nxt[0]] = 1
        const pt = segs[nxt[0]][1 - nxt[1]]
        if (end === 0) chain.unshift(pt)
        else chain.push(pt)
      }
    }
    if (chain.length >= 3) lines.push(chain)
  }
  return lines
}

export function csvToDrawing(text, name = 'data.csv') {
  const {cols, rowCount} = parseTable(text)
  const measured = cols.map((c, i) => ({...c, index: i, axis: isAxis(c.vals)}))
  const matrixCols = measured.filter(c => !c.axis)
  const useCols = matrixCols.length ? matrixCols : measured
  const H = rowCount, W = useCols.length
  const field = new Float32Array(W * H)
  for (let c = 0; c < W; c++) {
    const vals = useCols[c].vals
    let lo = Infinity, hi = -Infinity
    for (const v of vals) if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v }
    const span = hi - lo || 1
    for (let r = 0; r < H; r++) {
      const v = vals[r]
      field[r * W + c] = v === v ? (v - lo) / span : NaN
    }
  }
  // Upsample so contours read as smooth instrument traces.
  const gw = Math.min(220, Math.max(48, W * 3))
  const gh = Math.min(180, Math.max(36, Math.round(H * Math.min(2, 140 / H))))
  const grid = new Float32Array(gw * gh)
  for (let y = 0; y < gh; y++) {
    const ry = H <= 1 ? 0 : y / (gh - 1) * (H - 1)
    const r0 = Math.floor(ry), r1 = Math.min(H - 1, r0 + 1), ty = ry - r0
    for (let x = 0; x < gw; x++) {
      const cx = W <= 1 ? 0 : x / (gw - 1) * (W - 1)
      const c0 = Math.floor(cx), c1 = Math.min(W - 1, c0 + 1), tx = cx - c0
      const s = (r, c) => field[r * W + c]
      const a = s(r0, c0), b = s(r0, c1), c = s(r1, c0), d = s(r1, c1)
      const vals = [a, b, c, d].filter(v => v === v)
      grid[y * gw + x] = vals.length ? vals.reduce((p, v) => p + v, 0) / vals.length : NaN
      if (a === a && b === b && c === c && d === d) {
        grid[y * gw + x] = a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty
      }
    }
  }

  const buckets = new Map()
  const X0 = 40, Y0 = 70, PW = 640, PH = 460
  const frame = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h]
  bucketAdd(buckets, 'outline', 'Frame', frame(8, 8, 980, 640), {closed: true})
  bucketAdd(buckets, 'outline', 'Frame', frame(16, 16, 964, 624), {closed: true})
  bucketAdd(buckets, 'outline', 'Frame', frame(X0 - 8, Y0 - 8, PW + 16, PH + 16), {closed: true})
  // Title block
  bucketAdd(buckets, 'outline', 'Frame', frame(680, 18, 290, 42), {closed: true})
  const title = (name || 'TABLE').replace(/\.[^.]+$/, '').slice(0, 28).toUpperCase()
  for (const pl of textPolylines(title, 692, 36, 11, 0, 'left')) bucketAdd(buckets, 'text', 'Title', pl)
  for (const pl of textPolylines(W + ' CH  ' + H + ' ROW', 692, 22, 7, 0, 'left')) bucketAdd(buckets, 'text', 'Title', pl)

  // Grid
  for (let i = 0; i <= 8; i++) {
    const x = X0 + PW * i / 8
    bucketAdd(buckets, i % 2 ? 'grid' : 'outline', 'Grid', [x, Y0, x, Y0 + PH])
  }
  for (let i = 0; i <= 6; i++) {
    const y = Y0 + PH * i / 6
    bucketAdd(buckets, i % 2 ? 'grid' : 'outline', 'Grid', [X0, y, X0 + PW, y])
  }

  const levels = [0.18, 0.32, 0.46, 0.58, 0.7, 0.82, 0.92]
  const bandName = ['Contour low', 'Contour', 'Contour mid', 'Contour high']
  levels.forEach((level, li) => {
    const lines = joinSegs(marching(grid, gw, gh, level))
    for (const chain of lines) {
      if (chain.length < 4) continue
      const pts = []
      for (const [px, py] of chain) pts.push(X0 + px / (gw - 1) * PW, Y0 + py / (gh - 1) * PH)
      bucketAdd(buckets, 'contour', bandName[Math.min(bandName.length - 1, li >> 1)], pts)
    }
  })

  // Stacked scope traces of the highest-variance columns.
  const ranked = useCols.map(c => {
    let m = 0, n = 0
    for (const v of c.vals) if (v === v) { m += v; n++ }
    m = n ? m / n : 0
    let varr = 0
    for (const v of c.vals) if (v === v) varr += (v - m) ** 2
    return {c, score: n ? varr / n : 0}
  }).sort((a, b) => b.score - a.score).slice(0, Math.min(6, useCols.length))
  const panelX = 710, panelW = 250, panelTop = 80, panelH = 70
  ranked.forEach((item, i) => {
    const yBase = panelTop + i * (panelH + 12)
    bucketAdd(buckets, 'outline', 'Traces', frame(panelX, yBase, panelW, panelH), {closed: true})
    for (const pl of textPolylines(String(item.c.name).slice(0, 16), panelX + 4, yBase + panelH + 1, 6, 0, 'left')) {
      bucketAdd(buckets, 'text', 'Traces', pl)
    }
    const vals = item.c.vals
    let lo = Infinity, hi = -Infinity
    for (const v of vals) if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v }
    const span = hi - lo || 1
    const pts = []
    for (let r = 0; r < vals.length; r++) {
      const v = vals[r]
      if (v !== v) {
        if (pts.length >= 4) bucketAdd(buckets, 'series', 'Series ' + (i + 1), pts.slice())
        pts.length = 0
        continue
      }
      pts.push(panelX + 6 + (vals.length <= 1 ? 0 : r / (vals.length - 1)) * (panelW - 12), yBase + 6 + (v - lo) / span * (panelH - 12))
    }
    bucketAdd(buckets, 'series', 'Series ' + (i + 1), pts)
  })

  // Mean spectrum along the bottom of the contour plate.
  const mean = []
  for (let c = 0; c < W; c++) {
    let s = 0, n = 0
    for (let r = 0; r < H; r++) { const v = field[r * W + c]; if (v === v) { s += v; n++ } }
    mean.push(n ? s / n : 0)
  }
  const mpts = []
  for (let c = 0; c < W; c++) mpts.push(X0 + (W <= 1 ? 0 : c / (W - 1)) * PW, Y0 - 28 + mean[c] * 22)
  bucketAdd(buckets, 'series', 'Mean', mpts)
  for (const pl of textPolylines('MEAN', X0, Y0 - 34, 6, 0, 'left')) bucketAdd(buckets, 'text', 'Title', pl)

  return finishDrawing(String(name).replace(/\.[^.]+$/, ''), 'sheet', buckets)
}

export async function loadCsv(input, name) {
  const text = typeof input === 'string' ? input : new TextDecoder().decode(input)
  return csvToDrawing(text, name || 'data.csv')
}
