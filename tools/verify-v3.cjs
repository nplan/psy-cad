// End-to-end verification + artifact generation for Psy-CAD v3.
// Serves repo over local HTTP (mirrors Cloudflare Pages static hosting + lazy data fetch).
// Usage:
//   node tools/verify-v3.cjs               # full verification + stills + 3 world clips
//   node tools/verify-v3.cjs --stills-only # fast verification + stills only (for visual tuning)
const {chromium} = require('playwright-core')
const http = require('http')
const fs = require('fs')
const path = require('path')
const {execFileSync} = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/opt/cursor/artifacts'
const STILLS_ONLY = process.argv.includes('--stills-only')
const WAV = '/tmp/psycad-v3-groove.wav'
const CLIP_WAV = '/tmp/psycad-v3-clip.wav'
const FRAMES_DIR = '/tmp/psycad-v3-frames'
const CLIP_DUR = 8
const FPS = 30

// Tiny static file server for ROOT (index.html + data/*.bin)
function startServer() {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.bin': 'application/octet-stream',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
  }
  const fetched = []
  const srv = http.createServer((req, res) => {
    const clean = (req.url || '/').split('?')[0]
    const rel = clean === '/' ? '/index.html' : clean
    let abs = path.join(ROOT, rel)
    if (!fs.existsSync(abs) && rel.startsWith('/data/')) abs = path.join(ROOT, 'public', rel)
    if (!abs.startsWith(ROOT) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404); res.end('Not found'); return
    }
    if (rel.startsWith('/data/')) fetched.push(rel)
    res.writeHead(200, {'Content-Type': mime[path.extname(abs)] || 'application/octet-stream'})
    fs.createReadStream(abs).pipe(res)
  })
  return new Promise(resolve => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({srv, port: srv.address().port, fetched})
    })
  })
}

// Synthesize a punchy 120 BPM synthwave groove (48 kHz stereo PCM WAV)
function synthGroove(file) {
  const sr = 48000, bpm = 120, beat = 60 / bpm, seconds = 32
  const n = Math.ceil(seconds * sr)
  const L = new Float32Array(n), R = new Float32Array(n)
  let rng = 2463534242
  const rnd = () => {
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5
    return ((rng >>> 0) / 4294967296) * 2 - 1
  }
  const kickAt = kt => {
    if (kt < 0 || kt > 0.36) return 0
    const f1 = 46, f0 = 175, tau = 0.032
    const integ = f1 * kt + (f0 - f1) * tau * (1 - Math.exp(-kt / tau))
    return Math.sin(2 * Math.PI * integ) * Math.exp(-kt * 6.2) + rnd() * Math.exp(-kt * 240) * 0.22
  }
  const snareAt = (st, noise) => {
    if (st < 0 || st > 0.22) return 0
    return Math.sin(2 * Math.PI * (185 * st - 30 * st * st)) * Math.exp(-st * 22) * 0.45
      + noise * Math.exp(-st * 18) * 0.42
  }
  const bassSeq = [55, 55, 55, 65.41, 43.65, 43.65, 43.65, 49, 65.41, 65.41, 65.41, 73.42, 49, 49, 55, 61.74]
  const arpChords = [
    [220, 261.63, 329.63, 440],
    [174.61, 220, 261.63, 349.23],
    [261.63, 329.63, 392, 523.25],
    [196, 246.94, 293.66, 392],
  ]
  let prevN = 0, lpB = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const b = t / beat
    const kt = (b % 1) * beat
    const barBeat = b % 4
    const noise = rnd()
    const hp = noise - prevN; prevN = noise

    let sL = kickAt(kt) * 0.85
    let sR = sL
    if (barBeat >= 1 && barBeat < 2) {
      const sn = snareAt((barBeat - 1) * beat, hp)
      sL += sn * 0.72; sR += sn * 0.72
    } else if (barBeat >= 3) {
      const sn = snareAt((barBeat - 3) * beat, hp)
      sL += sn * 0.72; sR += sn * 0.72
    }
    const step16 = beat / 4
    const ht = t % step16
    const hIdx = Math.floor(t / step16)
    const hatAmp = (hIdx % 4 === 2) ? 0.16 : (hIdx % 2 === 1) ? 0.08 : 0.04
    const hat = hp * Math.exp(-ht * 58) * hatAmp
    sL += hat * 0.9; sR += hat * 1.1

    const step8 = beat / 2
    const bt = t % step8
    const bIdx = Math.floor(t / step8) % bassSeq.length
    const bf = bassSeq[bIdx]
    const bEnv = Math.min(1, bt / 0.008) * Math.exp(-bt * 5.2)
    const saw = 2 * ((bf * t) % 1) - 1
    lpB += 0.14 * (saw - lpB)
    const bassSig = (Math.sin(2 * Math.PI * bf * t) * 0.34 + lpB * 0.26) * bEnv
    sL += bassSig; sR += bassSig

    const barIdx = Math.floor(b / 4) % arpChords.length
    const chord = arpChords[barIdx]
    const arpIdx = hIdx % 4
    const af = chord[arpIdx] * (hIdx % 8 >= 4 ? 2 : 1)
    const aEnv = Math.min(1, ht / 0.006) * Math.exp(-ht * 11)
    const arp = (Math.sin(2 * Math.PI * af * t) + 0.35 * Math.sin(2 * Math.PI * af * 2 * t)) * 0.11 * aEnv
    const pan = (arpIdx % 2 === 0) ? 0.35 : 0.65
    sL += arp * (1 - pan) * 1.4
    sR += arp * pan * 1.4

    const padFade = Math.min(1, t / 0.4)
    const pad = (Math.sin(2 * Math.PI * chord[0] * t) + Math.sin(2 * Math.PI * chord[1] * t) + Math.sin(2 * Math.PI * chord[2] * t)) * 0.032 * padFade
    sL += pad; sR += pad

    L[i] = Math.tanh(sL * 1.15) * 0.88
    R[i] = Math.tanh(sR * 1.15) * 0.88
  }
  const buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE((Math.max(-1, Math.min(1, L[i])) * 32767) | 0, 44 + i * 4)
    buf.writeInt16LE((Math.max(-1, Math.min(1, R[i])) * 32767) | 0, 46 + i * 4)
  }
  fs.writeFileSync(file, buf)
}

function sampleAt(samples, t) {
  let i = 1
  while (i < samples.length && samples[i].t < t) i++
  const b = samples[Math.min(samples.length - 1, i)]
  const a = samples[Math.max(0, i - 1)]
  const span = b.t - a.t
  const k = span > 1e-5 ? Math.max(0, Math.min(1, (t - a.t) / span)) : 0
  const mix = key => a[key] + (b[key] - a[key]) * k
  return {
    bass: mix('bass'), mid: mix('mid'), high: mix('high'), energy: mix('energy'),
    kick: mix('kick'), onset: mix('onset'), beat: b.beat && k > 0.5,
    beatPhase: b.beatPhase, beatCount: b.beatCount, bpm: b.bpm,
    conf: mix('conf'), live: mix('live'), drive: mix('drive'), glitch: mix('glitch'),
  }
}

;(async () => {
  fs.mkdirSync(OUT, {recursive: true})
  const {srv, port, fetched} = await startServer()
  const baseUrl = `http://127.0.0.1:${port}`
  console.log('Local test server:', baseUrl)

  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome',
    headless: true,
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--no-sandbox',
    ],
  })

  const pageErrors = []
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(300000)
  page.on('pageerror', e => pageErrors.push('pageerror: ' + e.message))
  page.on('console', m => {
    if (m.type() === 'error') pageErrors.push('console.error: ' + m.text())
  })

  const shot = async name => {
    const client = await page.context().newCDPSession(page)
    const {data} = await client.send('Page.captureScreenshot', {format: 'png'})
    const file = path.join(OUT, name)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    await client.detach()
    console.log('Saved still:', name, (fs.statSync(file).size / 1e3).toFixed(0), 'kB')
  }

  // ---- 1. Boot into default v3 world (PCB WREN-V) and verify LAZY LOADING ----
  await page.goto(`${baseUrl}/?reset=1&capture=1`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)

  console.log('Lazy-load check on boot -> fetched:', JSON.stringify(fetched))
  if (!fetched.includes('/data/mech-voron.bin') || fetched.includes('/data/wren-v.bin') || fetched.includes('/data/mech-neoracer.bin')) {
    throw new Error('Lazy-loading violation on boot: ' + JSON.stringify(fetched))
  }

  // Step 35 frames forward into the 12-layer copper stack with calm beat drive
  await page.evaluate(() => {
    for (let i = 0; i < 35; i++) {
      window.__viz.step(1 / 30, {
        bass: 0.42, mid: 0.38, high: 0.3, energy: 0.44, kick: (i % 15 === 0) ? 0.7 : 0.1,
        onset: 0, beat: (i % 15 === 0), beatPhase: (i % 15) / 15, beatCount: 4 + ((i / 15) | 0),
        bpm: 120, conf: 0.9, live: 0.8, drive: 0.8, glitch: 0,
      })
    }
  })

  // Verify dock, credits, and no-filter-pop CSS
  const uiCheck = await page.evaluate(() => {
    const pills = [...document.querySelectorAll('#dock .pill[data-key]')].map(p => p.dataset.key)
    const cadOpts = [...document.querySelectorAll('#dock .pill[data-key="cad"] .opt[data-v]')].map(o => o.dataset.v)
    const credit = document.getElementById('credit').textContent
    const board = window.__viz.board()
    return {pills, cadOpts, credit, board}
  })
  console.log('UI & PCB boot check:', JSON.stringify(uiCheck))
  if (uiCheck.pills.join(',') !== 'sound,cad,theme') throw new Error('Expected 3 dock pills')
  if (uiCheck.cadOpts.join(',') !== 'pcb3d,mech,tables') throw new Error('Expected PCB, Mechanical, Tables: ' + uiCheck.cadOpts.join(','))
  if (!uiCheck.credit.includes('Voron 2.4r2')) throw new Error('Missing Voron credit: ' + uiCheck.credit)

  await page.mouse.move(960, 540)
  await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show') })
  await page.waitForTimeout(150)

  // Open Dev Panel and verify new 3D knobs + v2 backward-compatible preset JSON import
  await page.keyboard.press('p')
  await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show') })
  await page.waitForTimeout(200)

  const compatCheck = await page.evaluate(() => {
    // Import a pure v2 JSON (no fly* keys) and verify it merges cleanly with v3 defaults
    const v2Json = JSON.stringify({
      version: 2, palette: 'ice', cadType: 'pcb', zoom: 2.1, bloom: 0.72, trails: 0.45,
      layers: {top: true, bottom: true, inner: true, silk: true, drill: true, outline: true, pours: true, pads: true},
    })
    document.getElementById('pJsonText').value = v2Json
    document.getElementById('bJsonApply').click()
    const afterV2 = {
      palette: window.__viz.cfg.palette,
      bloom: window.__viz.cfg.bloom,
      flySpeed: window.__viz.cfg.flySpeed,
      cadType: window.__viz.cfg.cadType,
    }
    document.getElementById('bPresetReset').click()
    return afterV2
  })
  console.log('v2 preset backward-compat check:', JSON.stringify(compatCheck))
  if (compatCheck.palette !== 'ice' || Math.abs(compatCheck.bloom - 0.72) > 0.01 || !(compatCheck.flySpeed > 0)) {
    throw new Error('v2 preset backward compatibility failed: ' + JSON.stringify(compatCheck))
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)

  // Verify smooth motion across music start/stop (ZERO fast-forward jump!)
  const motionCheck = await page.evaluate(() => {
    const silent = {bass: 0, mid: 0, high: 0, energy: 0, kick: 0, onset: 0, beat: false, beatPhase: 0, beatCount: 0, bpm: 0, conf: 0, live: 0, drive: 0, glitch: 0}
    const loud = {bass: 0.8, mid: 0.7, high: 0.6, energy: 0.85, kick: 0.8, onset: 0, beat: false, beatPhase: 0.2, beatCount: 5, bpm: 120, conf: 0.9, live: 1, drive: 1, glitch: 0}
    // Advance 30s silently so S.t is large (this would explode in v2!)
    window.__viz.state.t = 120.0
    for (let i = 0; i < 30; i++) window.__viz.step(1 / 30, silent)
    const run = audio => {
      let prevZ = window.__viz.state.flyZ
      let prevSw = window.__viz.state.swayPhase
      let maxDz = 0, maxDsw = 0, sum = 0
      const n = 60
      for (let i = 0; i < n; i++) {
        window.__viz.step(1 / 30, audio)
        const dz = window.__viz.state.flyZ - prevZ
        const dsw = window.__viz.state.swayPhase - prevSw
        maxDz = Math.max(maxDz, Math.abs(dz))
        maxDsw = Math.max(maxDsw, Math.abs(dsw))
        sum += dz
        prevZ = window.__viz.state.flyZ
        prevSw = window.__viz.state.swayPhase
      }
      return {maxDz, maxDsw, mean: sum / n}
    }
    const quiet = run(silent)
    const loudRun = run(loud)
    run(silent)
    return {
      maxDz: +Math.max(quiet.maxDz, loudRun.maxDz).toFixed(4),
      maxDsw: +Math.max(quiet.maxDsw, loudRun.maxDsw).toFixed(4),
      silentDz: +quiet.mean.toFixed(5),
      loudDz: +loudRun.mean.toFixed(5),
    }
  })
  console.log('Constant-speed motion check (at t=120s):', JSON.stringify(motionCheck))
  const speedGap = Math.abs(motionCheck.loudDz - motionCheck.silentDz) / Math.max(1e-6, motionCheck.silentDz)
  if (motionCheck.maxDz > 0.08 || motionCheck.maxDsw > 0.04 || speedGap > 0.02) {
    throw new Error('Camera motion reacted to music: ' + JSON.stringify(motionCheck) + ' gap ' + speedGap.toFixed(4))
  }

  // ---- 2. Capture clean full-bleed stills of all 3 worlds (+ CMS variant) ----
  await page.evaluate(() => {
    document.body.classList.add('idle')
    const t = document.getElementById('toast'); if (t) t.classList.remove('show')
  })
  await page.waitForTimeout(300)

  const stepRich = async (steps, palId) => {
    await page.evaluate(({n, p}) => {
      if (p) window.__viz.setPalette(p)
      for (let i = 0; i < n; i++) {
        window.__viz.step(1 / 30, {
          bass: 0.48, mid: 0.42, high: 0.34, energy: 0.48, kick: (i % 15 === 12) ? 0.72 : 0.08,
          onset: 0, beat: (i % 15 === 12), beatPhase: (i % 15) / 15, beatCount: 10 + ((i / 15) | 0),
          bpm: 120, conf: 0.9, live: 0.85, drive: 0.85, glitch: 0,
        })
      }
    }, {n: steps, p: palId})
  }

  const settleWorld = async (sample, z) => {
    await page.evaluate(async ({sample, z}) => {
      document.body.classList.add('idle')
      document.body.classList.remove('panel')
      const t = document.getElementById('toast'); if (t) t.classList.remove('show')
      await window.__viz.setSample(sample)
      window.__viz.state.flyZ = z
    }, {sample, z})
    await page.waitForTimeout(250)
    await stepRich(1, 'neon')
  }

  await settleWorld('mech-voron', 0.2)
  const voronInfo = await page.evaluate(() => ({board: window.__viz.board(), credit: document.getElementById('credit').textContent, fetched: true}))
  console.log('Voron loaded:', JSON.stringify(voronInfo), 'fetched:', JSON.stringify(fetched))
  if (!fetched.includes('/data/mech-voron.bin')) throw new Error('Voron binary was not lazy-loaded')
  await shot('mech-voron.png')

  await settleWorld('mech-neoracer', 0.2)
  const neoInfo = await page.evaluate(() => ({board: window.__viz.board(), credit: document.getElementById('credit').textContent}))
  console.log('NeoRacer loaded:', JSON.stringify(neoInfo))
  if (!fetched.includes('/data/mech-neoracer.bin')) throw new Error('NeoRacer binary was not lazy-loaded')
  await shot('mech-neoracer.png')

  await page.evaluate(async () => {
    await window.__viz.setCadType('tables', {fast: true})
    const board = window.__viz.board()
    if (!board || board.type !== 'tables') throw new Error('Tables world did not load')
  })
  console.log('Tables loaded, fetches:', JSON.stringify(fetched))

  await page.evaluate(async () => {
    await window.__viz.setSample('mech-voron')
    document.body.classList.remove('idle')
    document.body.classList.add('panel')
    const t = document.getElementById('toast'); if (t) t.classList.remove('show')
    if (window.__viz.panel) window.__viz.panel.sync()
  })
  await page.waitForTimeout(300)
  await shot('v3-panel.png')
  await page.keyboard.press('Escape')

  // ---- 3. Measure frame timings & live FPS per world ----
  const perfPage = await browser.newPage({viewport: {width: 1280, height: 720}, deviceScaleFactor: 1})
  perfPage.on('pageerror', e => pageErrors.push('perf pageerror: ' + e.message))
  // Instrument WebGL2 drawCalls & triangle count per frame before page scripts run
  await perfPage.addInitScript(() => {
    window.__glStats = {draws: 0, tris: 0}
    const orig = WebGL2RenderingContext.prototype.drawArraysInstanced
    WebGL2RenderingContext.prototype.drawArraysInstanced = function(mode, first, count, inst) {
      window.__glStats.draws++
      window.__glStats.tris += (count / 3) * inst
      return orig.call(this, mode, first, count, inst)
    }
    const origD = WebGL2RenderingContext.prototype.drawArrays
    WebGL2RenderingContext.prototype.drawArrays = function(mode, first, count) {
      window.__glStats.draws++
      window.__glStats.tris += (count / 3)
      return origD.call(this, mode, first, count)
    }
  })
  await perfPage.goto(`${baseUrl}/?reset=1&ui=0`)
  await perfPage.waitForFunction(() => window.__viz && window.__viz.ready)
  const perfReport = {}
  for (const wId of ['pcb3d', 'mech', 'tables']) {
    await perfPage.evaluate(async id => { await window.__viz.setCadType(id, {fast: true}) }, wId)
    await perfPage.waitForTimeout(200)
    const res = await perfPage.evaluate(() => new Promise(resolve => {
      const times = []
      let draws = 0, tris = 0
      let prev = performance.now()
      const tick = now => {
        times.push(now - prev)
        draws = window.__glStats.draws
        tris = window.__glStats.tris
        window.__glStats.draws = 0
        window.__glStats.tris = 0
        prev = now
        if (times.length < 8) requestAnimationFrame(tick)
        else {
          times.sort((a, b) => a - b)
          const med = times[times.length >> 1]
          const avg = times.reduce((a, b) => a + b, 0) / times.length
          resolve({medMs: +med.toFixed(1), avgMs: +avg.toFixed(1), swiftShaderFps: +(1000 / med).toFixed(1), drawCalls: draws, trisPerFrame: Math.round(tris), stats: window.__viz.board().info})
        }
      }
      window.__glStats.draws = 0
      window.__glStats.tris = 0
      requestAnimationFrame(tick)
    }))
    perfReport[wId] = res
  }
  console.log('Headless SwiftShader (CPU) frame timings @ 1280x720:', JSON.stringify(perfReport))
  await perfPage.close()

  if (!STILLS_ONLY) {
    // ---- 4. Real AudioWorklet beat-clock sampling + 3 music-synced clips ----
    synthGroove(WAV)
    const livePage = await browser.newPage({viewport: {width: 640, height: 360}, deviceScaleFactor: 1})
    livePage.on('pageerror', e => pageErrors.push('live pageerror: ' + e.message))
    await livePage.goto(`${baseUrl}/?reset=1&ui=0`)
    await livePage.waitForFunction(() => window.__viz && window.__viz.ready)
    const wavB64 = fs.readFileSync(WAV).toString('base64')
    await livePage.evaluate(b64 => window.__viz.playAudioBase64(b64, 'GROOVE 120'), wavB64)
    await livePage.waitForFunction(() => {
      const a = window.__viz.audio()
      return a.drive > 0.5 && a.bpm > 95 && a.beatCount >= 3
    }, null, {timeout: 25000})
    const locked = await livePage.evaluate(() => window.__viz.audio())
    console.log('AudioWorklet locked:', JSON.stringify({
      label: locked.label, bpm: +locked.bpm.toFixed(1), conf: +locked.conf.toFixed(2),
      drive: +locked.drive.toFixed(2), beats: locked.beatCount,
    }))
    await livePage.evaluate(() => window.__viz.sampleStart())
    await livePage.waitForTimeout((CLIP_DUR + 0.5) * 1000)
    const samples = await livePage.evaluate(() => window.__viz.sampleStop())
    await livePage.close()
    const tStart = samples[0].t

    // Slice aligned audio clip
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', tStart.toFixed(3), '-t', String(CLIP_DUR), '-i', WAV, CLIP_WAV])

    // Render 1280x720 @ 30fps crisp clip for EACH of the 3 worlds
    await page.setViewportSize({width: 1280, height: 720})
    const clips = [
      {name: 'v3-pcb.mp4',    cad: 'pcb3d',  sample: 'wren-v',     palette: 'neon',  startZ: 0.4,  knobs: {flySpeed: 0.85, flySpacing: 1.0, flyGlow: 0.9}},
      {name: 'v3-cern.mp4',   cad: 'cern',   sample: 'cern-atlas', palette: 'ice',   startZ: -8.0, knobs: {flySpeed: 0.92, flySpacing: 1.0, flyGlow: 0.9}},
      {name: 'v3-tables.mp4', cad: 'tables', sample: 'tables-sdf', palette: 'acid',  startZ: 0.5,  knobs: {flySpeed: 0.88, flySpacing: 1.0, flyGlow: 0.85}},
    ]
    const totalFrames = CLIP_DUR * FPS
    for (const c of clips) {
      fs.rmSync(FRAMES_DIR, {recursive: true, force: true})
      fs.mkdirSync(FRAMES_DIR, {recursive: true})
      await page.evaluate(async clip => {
        window.__viz.setPalette(clip.palette)
        Object.assign(window.__viz.cfg, clip.knobs)
        await window.__viz.setCadType(clip.cad, {fast: true})
        await window.__viz.setSample(clip.sample)
        window.__viz.state.flyZ = clip.startZ
        window.__viz.state.boardFade = 1
        window.__viz.state.boardFadeTarget = 1
      }, c)
      const t0 = Date.now()
      for (let f = 0; f < totalFrames; f++) {
        const sec = f / FPS
        const audioSample = sampleAt(samples, tStart + sec)
        const dataUrl = await page.evaluate(s => {
          window.__viz.step(1 / 30, s)
          return window.__viz.grab(0.90)
        }, audioSample)
        fs.writeFileSync(path.join(FRAMES_DIR, `f${String(f).padStart(4, '0')}.jpg`), Buffer.from(dataUrl.split(',')[1], 'base64'))
      }
      const mp4 = path.join(OUT, c.name)
      execFileSync('ffmpeg', [
        '-y', '-v', 'error',
        '-framerate', String(FPS),
        '-i', path.join(FRAMES_DIR, 'f%04d.jpg'),
        '-i', CLIP_WAV,
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', '-preset', 'medium',
        '-c:a', 'aac', '-b:a', '128k',
        '-shortest', '-movflags', '+faststart',
        mp4,
      ])
      console.log(`Rendered ${c.name}: ${(fs.statSync(mp4).size / 1e6).toFixed(2)} MB in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
    }
    fs.rmSync(FRAMES_DIR, {recursive: true, force: true})
  }

  await browser.close()
  srv.close()

  if (pageErrors.length) {
    console.error('Page errors:', pageErrors)
    process.exit(1)
  }
  console.log('VERIFICATION PASSED WITH ZERO ERRORS!')
})().catch(e => { console.error(e); process.exit(1) })
