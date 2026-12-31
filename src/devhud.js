// =====================================================================================
//  DEV HUD (?dev=1 only) — frame times, top left, away from the panel and its buttons.
//
//  FPS      over the last 5 s, and the estimated display refresh
//  FRAME    interval between frames: median, 95th percentile and worst, last 5 s
//  LONG     frames slower than 1.5 refresh intervals: last 60 s, and the rate per minute
//  GPU/CPU  median GPU time of the page's own rendering, and main-thread time of a frame
//  SCALE    render scale, render size, and how often the scale has changed
//  Strip    one bar per frame, newest right; pink bars are long frames, and the thin line is
//           one refresh interval. Bars are cut off at 4 refresh intervals.
//
//  Per frame it only stores a number. Text and strip are redrawn 4 times a second.
// =====================================================================================
const RING = 2048                  // over 5 s of frames, up to 400 Hz
const SPAN = 5000                  // ms covered by the frame statistics
const W = 300, H = 40              // strip size in CSS pixels, one bar per pixel
const LONG = 1.5
const MINUTE = 60

export function mountDevHud({info}) {
  const root = document.createElement('div')
  root.id = 'devHud'
  const text = document.createElement('pre'), strip = document.createElement('canvas')
  root.append(text, strip)
  document.body.append(root)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  strip.width = W * dpr; strip.height = H * dpr
  const g = strip.getContext('2d')
  g.scale(dpr, dpr)

  const ms = new Float32Array(RING), sorted = new Float32Array(RING)
  let n = 0
  const long = new Uint16Array(MINUTE), stamp = new Int32Array(MINUTE).fill(-1)   // long frames per second
  let seen = 0                     // ms observed since the page opened
  let drawnAt = 0, refresh = 16.67, skip = true

  // The first interval after the tab was hidden is not a dropped frame.
  document.addEventListener('visibilitychange', () => { skip = true })

  function draw() {
    const p = info()
    refresh = 1000 / p.refreshHz
    let count = 0, sum = 0
    while (count < Math.min(n, RING) && sum < SPAN) { const v = ms[(n - 1 - count) % RING]; sorted[count++] = v; sum += v }
    if (!count) return
    const s = sorted.subarray(0, count).sort(), at = q => s[Math.min(count - 1, Math.floor(q * count))].toFixed(1)
    const now = Math.floor(seen / 1000)
    let lost = 0
    for (let i = 0; i < MINUTE; i++) if (stamp[i] > now - MINUTE && stamp[i] >= 0) lost += long[i]
    const rate = lost * MINUTE / Math.max(1, Math.min(MINUTE, seen / 1000))
    text.textContent = `FPS    ${(count * 1000 / sum).toFixed(0)}  of ${p.refreshHz.toFixed(0)} Hz\n`
      + `FRAME  p50 ${at(0.5)}  p95 ${at(0.95)}  max ${s[count - 1].toFixed(1)} ms\n`
      + `LONG   ${lost} in 60 s  ${rate.toFixed(0)}/min\n`
      + `GPU    ${p.gpuMs ? p.gpuMs.toFixed(1) + ' ms' : 'n/a'}  CPU ${p.cpuMs.toFixed(1)} ms\n`
      + `SCALE  ${Math.round(p.quality * 100)}%  ${p.w}x${p.h}  changes ${p.changes}`

    g.clearRect(0, 0, W, H)
    const px = H / (4 * refresh)
    for (let i = 0; i < Math.min(W, n, RING); i++) {
      const v = ms[(n - 1 - i) % RING], h = Math.min(H, v * px)
      g.fillStyle = v > refresh * LONG ? '#ff3b8d' : '#4fd6ff'
      g.fillRect(W - 1 - i, H - h, 1, h)
    }
    g.fillStyle = 'rgba(255,255,255,.4)'
    g.fillRect(0, H - refresh * px, W, 0.5)
  }

  return {
    /** Once per rendered frame: time stamp and interval since the last one, in ms. */
    frame(now, dt) {
      if (skip) { skip = false; return }
      ms[n++ % RING] = dt
      seen += dt
      const sec = Math.floor(seen / 1000), i = sec % MINUTE
      if (stamp[i] !== sec) { stamp[i] = sec; long[i] = 0 }
      if (dt > refresh * LONG) long[i]++
      if (now - drawnAt > 250) { drawnAt = now; draw() }
    },
  }
}
