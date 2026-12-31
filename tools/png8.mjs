// Small PNGs without a dependency: 256 colours chosen for the image, with error diffusion.
// One byte per pixel before compression, so 1200x630 always stays under 1 MB.
import zlib from 'node:zlib'

/** The 256 colours: weighted median cut on a 32x32x32 histogram, then a few k-means rounds. */
function palette(px) {
  const sum = new Float64Array(32768 * 4)
  for (let i = 0; i < px.length; i += 4) {
    const b = 4 * (px[i] >> 3 << 10 | px[i + 1] >> 3 << 5 | px[i + 2] >> 3)
    sum[b] += px[i]; sum[b + 1] += px[i + 1]; sum[b + 2] += px[i + 2]; sum[b + 3]++
  }
  const bins = []
  for (let b = 0; b < sum.length; b += 4) if (sum[b + 3]) bins.push([sum[b] / sum[b + 3], sum[b + 1] / sum[b + 3], sum[b + 2] / sum[b + 3], sum[b + 3]])
  const box = list => {
    const n = list.reduce((a, c) => a + c[3], 0), mean = [0, 1, 2].map(k => list.reduce((a, c) => a + c[k] * c[3], 0) / n)
    const spread = mean.map((m, k) => list.reduce((a, c) => a + (c[k] - m) ** 2 * c[3], 0)), axis = spread.indexOf(Math.max(...spread))
    return {list, mean, axis, spread: list.length > 1 ? spread[axis] : 0}
  }
  const boxes = [box(bins)]
  while (boxes.length < 256) {
    const at = boxes.reduce((m, b, i) => b.spread > boxes[m].spread ? i : m, 0), {list, mean, axis, spread} = boxes[at]
    if (!spread) break
    const low = list.filter(c => c[axis] <= mean[axis]), high = list.filter(c => c[axis] > mean[axis])
    if (!low.length || !high.length) { boxes[at].spread = 0; continue }
    boxes.splice(at, 1, box(low), box(high))
  }
  const colours = boxes.map(b => b.mean)
  for (let round = 0; round < 6; round++) {
    const acc = colours.map(() => [0, 0, 0, 0])
    for (const c of bins) { const a = acc[nearest(colours, c[0], c[1], c[2])]; for (let k = 0; k < 3; k++) a[k] += c[k] * c[3]; a[3] += c[3] }
    acc.forEach((a, i) => { if (a[3]) colours[i] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]] })
  }
  return colours.map(c => c.map(Math.round))
}

function nearest(colours, r, g, b) {
  let best = 0, bestD = Infinity
  for (let i = 0; i < colours.length; i++) {
    const c = colours[i], d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2
    if (d < bestD) { bestD = d; best = i }
  }
  return best
}

/** RGBA bytes → PNG file as a Buffer. Alpha is ignored. */
export function encodePng8(px, w, h) {
  const colours = palette(px), rows = Buffer.alloc((w + 1) * h)   // each row starts with filter type 0
  let err = new Float32Array(3 * (w + 2)), next = new Float32Array(3 * (w + 2))
  const want = [0, 0, 0]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x), e = 3 * (x + 1)
      for (let k = 0; k < 3; k++) want[k] = Math.max(0, Math.min(255, px[i + k] + err[e + k]))
      const c = nearest(colours, want[0], want[1], want[2])
      rows[y * (w + 1) + 1 + x] = c
      for (let k = 0; k < 3; k++) {
        const d = (want[k] - colours[c][k]) / 16   // Floyd-Steinberg
        err[e + 3 + k] += 7 * d; next[e - 3 + k] += 3 * d; next[e + k] += 5 * d; next[e + 3 + k] += d
      }
    }
    [err, next] = [next, err]
    next.fill(0)
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 3   // 8 bits, palette
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('PLTE', Buffer.from(colours.flat())),
    chunk('IDAT', zlib.deflateSync(rows, {level: 9})), chunk('IEND', Buffer.alloc(0)),
  ])
}
