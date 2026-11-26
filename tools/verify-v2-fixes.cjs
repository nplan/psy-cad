// Verification & before/after capture for Psy-CAD v2 bug-fix round:
//   1. Glass pill frame-1 stability (no ~1s background snap after wake from idle)
//   2. Smooth critically-damped motion across music start / stop / tempo lock-unlock
//   3. Calmer default music brightness + exposure clamp + beat-synced rate-capped pulses
//      + Pulse glow = 0 truly turning glow off + new dev-panel knobs
//
// Usage:
//   node tools/verify-v2-fixes.cjs --mode=before
//   node tools/verify-v2-fixes.cjs --mode=after
const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const {execFileSync} = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/opt/cursor/artifacts'
const MODE = (process.argv.find(a => a.startsWith('--mode=')) || '--mode=after').split('=')[1]
const WAV = '/tmp/psycad-fix-groove.wav'
const CLIP_WAV = '/tmp/psycad-fix-clip.wav'
const FPS = 30
// 12s clip: 2.0s silence -> 7.0s 120 BPM groove -> 3.0s silence (shows start, groove, stop)
const CLIP_SIL_START = 2.0
const CLIP_MUSIC_DUR = 7.0
const CLIP_SIL_END = 3.0
const CLIP_DUR = CLIP_SIL_START + CLIP_MUSIC_DUR + CLIP_SIL_END

function synthGroove(file, seconds = 18) {
  const sr = 48000, bpm = 120, beat = 60 / bpm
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

    let sL = kickAt(kt) * 0.85, sR = sL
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

function writeClipAudio(srcWav, outWav) {
  // Build 12s WAV: 2s silence + 7s groove + 3s silence
  execFileSync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-t', String(CLIP_SIL_START), '-i', 'anullsrc=r=48000:cl=stereo',
    '-ss', '0', '-t', String(CLIP_MUSIC_DUR), '-i', srcWav,
    '-f', 'lavfi', '-t', String(CLIP_SIL_END), '-i', 'anullsrc=r=48000:cl=stereo',
    '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1[a]',
    '-map', '[a]', outWav,
  ], {stdio: 'pipe'})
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
    halfBeat: !!b.halfBeat && k > 0.5, tempoLocked: !!b.tempoLocked,
    beatPhase: b.beatPhase, beatCount: b.beatCount, bpm: b.bpm,
    conf: mix('conf'), live: mix('live'), drive: mix('drive'), glitch: mix('glitch'),
  }
}

async function measureFrameLuma(page) {
  return page.evaluate(() => {
    const c = document.getElementById('c')
    const w = 320, h = 180
    const tmp = document.createElement('canvas')
    tmp.width = w; tmp.height = h
    const ctx = tmp.getContext('2d')
    ctx.drawImage(c, 0, 0, w, h)
    const d = ctx.getImageData(0, 0, w, h).data
    let sum = 0, bright85 = 0, bright95 = 0, maxL = 0
    const n = w * h
    for (let i = 0; i < d.length; i += 4) {
      const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
      sum += l
      if (l > 0.85) bright85++
      if (l > 0.95) bright95++
      if (l > maxL) maxL = l
    }
    return {
      meanLuma: +(sum / n).toFixed(4),
      pctOver85: +((bright85 / n) * 100).toFixed(2),
      pctOver95: +((bright95 / n) * 100).toFixed(2),
      maxLuma: +maxL.toFixed(4),
    }
  })
}

async function runMode(mode) {
  fs.mkdirSync(OUT, {recursive: true})
  synthGroove(WAV, 18)
  writeClipAudio(WAV, CLIP_WAV)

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
  const page = await browser.newPage({viewport: {width: 1280, height: 720}, deviceScaleFactor: 1})
  page.setDefaultTimeout(300000)
  const pageErrors = []
  page.on('pageerror', e => pageErrors.push('pageerror: ' + e.message))
  page.on('console', m => { if (m.type() === 'error') pageErrors.push('console.error: ' + m.text()) })

  const indexUrl = 'file://' + path.join(ROOT, 'index.html')

  // =========================================================================
  // TEST 1: Glass pill frame-1 consistency on wake from idle
  // =========================================================================
  await page.goto(indexUrl + '?reset=1', {waitUntil: 'domcontentloaded'})
  await page.waitForFunction(() => window.__viz && window.__viz.ready === true)
  const cdp = await page.context().newCDPSession(page)

  // Hold render on a bright rich frame so backdrop glass has a steady colorful canvas behind it
  await page.evaluate(() => {
    window.__viz.holdRender(true)
    const S = window.__viz.state
    S.boardFade = 1; S.boardFadeTarget = 1
    window.__viz.step(1 / 30, {bass: 0.4, mid: 0.3, high: 0.2, energy: 0.35, kick: 0.2, onset: 0, beat: false, beatPhase: 0.2, beatCount: 4, bpm: 120, conf: 0.8, live: 0.5, drive: 0.5, glitch: 0})
  })

  // Force idle and wait for hide transition to finish
  await page.evaluate(() => { window.__viz.setIdle(true) })
  await page.waitForTimeout(450)

  // Wake via mouse move and capture pill strip at t = 40ms, 200ms, 600ms, 1200ms
  await page.mouse.move(640, 360)
  await page.mouse.move(660, 365)
  const pillClip = await page.evaluate(() => {
    const r = document.getElementById('dock').getBoundingClientRect()
    return {x: Math.max(0, Math.floor(r.left - 16)), y: Math.max(0, Math.floor(r.top - 16)), width: Math.ceil(r.width + 32), height: Math.ceil(r.height + 32)}
  })
  const wakeTimes = [40, 220, 650, 1250]
  let elapsed = 0
  const pillShots = []
  for (const t of wakeTimes) {
    await page.waitForTimeout(t - elapsed)
    elapsed = t
    const {data} = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: {...pillClip, scale: 1},
    })
    const fn = `/tmp/psycad-${mode}-pill-${t}ms.png`
    fs.writeFileSync(fn, Buffer.from(data, 'base64'))
    const stats = await page.evaluate(() => {
      const dock = document.getElementById('dock')
      const bg = dock.querySelector('.pill-bg')
      const ds = getComputedStyle(dock)
      const bs = getComputedStyle(bg)
      return {
        idle: document.body.classList.contains('idle'),
        dockOpacity: +parseFloat(ds.opacity).toFixed(3),
        dockFilter: ds.filter,
        bgOpacity: +parseFloat(bs.opacity).toFixed(3),
        bgBackdrop: bs.backdropFilter,
      }
    })
    pillShots.push({t, file: fn, ...stats})
  }
  console.log(`[${mode}] Pill wake snapshots:`, JSON.stringify(pillShots))

  // Compare pill interior pixels between 120ms/350ms and 1250ms using node+canvas inside page
  const pillDiff = await page.evaluate(async shots => {
    const loadImg = b64 => new Promise((res, rej) => {
      const img = new Image()
      img.onload = () => res(img)
      img.onerror = rej
      img.src = 'data:image/png;base64,' + b64
    })
    const imgs = []
    for (const s of shots) imgs.push(await loadImg(s.b64))
    const ref = imgs[imgs.length - 1]
    const w = ref.width, h = ref.height
    const getPix = img => {
      const c = document.createElement('canvas'); c.width = w; c.height = h
      const x = c.getContext('2d'); x.drawImage(img, 0, 0)
      return x.getImageData(0, 0, w, h).data
    }
    const refD = getPix(ref)
    const out = []
    for (let k = 0; k < imgs.length; k++) {
      const d = getPix(imgs[k])
      // Sample center row of the pills (y = h/2)
      let mae = 0, cnt = 0
      const y0 = Math.floor(h * 0.35), y1 = Math.floor(h * 0.65)
      for (let y = y0; y < y1; y++) {
        for (let x = 24; x < w - 24; x++) {
          const i = (y * w + x) * 4
          mae += (Math.abs(d[i] - refD[i]) + Math.abs(d[i + 1] - refD[i + 1]) + Math.abs(d[i + 2] - refD[i + 2])) / 3
          cnt++
        }
      }
      out.push({t: shots[k].t, maeVsFinal: +(mae / cnt).toFixed(2)})
    }
    return out
  }, pillShots.map(s => ({t: s.t, b64: fs.readFileSync(s.file).toString('base64')})))
  console.log(`[${mode}] Pill pixel MAE vs final (1250ms):`, JSON.stringify(pillDiff))

  // Save a composite strip of pill wake frames (40ms, 220ms, 650ms, 1250ms stacked)
  execFileSync('ffmpeg', [
    '-y',
    '-i', pillShots[0].file,
    '-i', pillShots[1].file,
    '-i', pillShots[2].file,
    '-i', pillShots[3].file,
    '-filter_complex',
    '[0:v]drawtext=text=40ms (frame 1):x=6:y=4:fontsize=14:fontcolor=#7df9ff:box=1:boxcolor=black@0.7[a];' +
    '[1:v]drawtext=text=220ms:x=6:y=4:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.7[b];' +
    '[2:v]drawtext=text=650ms:x=6:y=4:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.7[c];' +
    '[3:v]drawtext=text=1250ms (final):x=6:y=4:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.7[d];' +
    '[a][b][c][d]vstack=inputs=4[v]',
    '-map', '[v]',
    path.join(OUT, `${mode}-pills-wake.png`),
  ], {stdio: 'pipe'})

  // =========================================================================
  // TEST 2 & 3: Record real AudioWorklet trajectory (silence -> groove -> silence)
  // Hold heavy SwiftShader WebGL render while sampling AudioWorklet at 30 Hz
  // so the recorded beat/band envelopes match a real 60 fps GPU browser!
  // =========================================================================
  await page.goto(indexUrl + '?reset=1&ui=0', {waitUntil: 'domcontentloaded'})
  await page.waitForFunction(() => window.__viz && window.__viz.ready === true)
  const wavB64 = fs.readFileSync(WAV).toString('base64')

  const normSamples = await page.evaluate(async ({b64, silStart, musDur, silEnd}) => {
    window.__viz.holdRender(true)
    const out = []
    const t0 = performance.now()
    const totalMs = (silStart + musDur + silEnd) * 1000
    let started = false, stopped = false
    let prev = t0
    while (performance.now() - t0 < totalMs) {
      const now = performance.now()
      const el = (now - t0) / 1000
      if (!started && el >= silStart) {
        started = true
        await window.__viz.playAudioBase64(b64, 'GROOVE 120')
      }
      if (!stopped && el >= silStart + musDur) {
        stopped = true
        window.__viz.engine.useAmbient()
      }
      const dt = Math.min(0.05, Math.max(0.005, (now - prev) / 1000))
      prev = now
      const a = window.__viz.engine.update(dt)
      out.push({
        t: el,
        bass: a.bass, mid: a.mid, high: a.high, energy: a.energy,
        kick: a.kick, onset: a.onset, beat: a.beat, halfBeat: !!a.halfBeat,
        tempoLocked: !!a.tempoLocked, beatPhase: a.beatPhase, beatCount: a.beatCount,
        bpm: a.bpm, conf: a.conf, live: a.live, drive: a.drive, glitch: a.glitch,
      })
      await new Promise(r => setTimeout(r, 33))
    }
    return out
  }, {b64: wavB64, silStart: CLIP_SIL_START, musDur: CLIP_MUSIC_DUR, silEnd: CLIP_SIL_END})

  const peakBpm = Math.max(...normSamples.map(s => s.bpm || 0))
  const peakDrive = Math.max(...normSamples.map(s => s.drive || 0))
  const totalBeats = Math.max(...normSamples.map(s => s.beatCount || 0))
  console.log(`[${mode}] Recorded ${normSamples.length} AudioWorklet samples: peakBpm=${peakBpm.toFixed(1)}, peakDrive=${peakDrive.toFixed(2)}, beats=${totalBeats}`)

  // =========================================================================
  // Deterministic capture + telemetry on 12s timeline (starting at S.t = 60s
  // to expose any t * varyingRate fast-forward bugs on music start/stop!)
  // =========================================================================
  await page.goto(indexUrl + '?capture=1&reset=1&ui=0', {waitUntil: 'domcontentloaded'})
  await page.waitForFunction(() => window.__viz && window.__viz.ready === true)

  const framesDir = `/tmp/psycad-${mode}-frames`
  fs.rmSync(framesDir, {recursive: true, force: true})
  fs.mkdirSync(framesDir, {recursive: true})

  // Advance clock to t=60s silently first (simulates watching visualizer for 1 minute before pressing play)
  await page.evaluate(() => {
    const S = window.__viz.state
    S.t = 60
    S.tv = 60
    S.boardFade = 1
    S.boardFadeTarget = 1
    if (typeof S.driftPhase === 'number') S.driftPhase = 6.0
  })

  const totalFrames = Math.round(CLIP_DUR * FPS)
  let prevState = null
  let maxFocusStep = 0, maxYawStep = 0, maxScaleStep = 0, maxParStep = 0
  let sumMusicLuma = 0, sumMusicOver85 = 0, sumMusicOver95 = 0, musicFrames = 0
  let sumSilentLuma = 0, silentFrames = 0
  let peakMusicLuma = 0
  let savedMusicStill = false

  for (let i = 0; i < totalFrames; i++) {
    const t = i / FPS
    const a = sampleAt(normSamples, t)
    const st = await page.evaluate(({dt, a}) => {
      window.__viz.step(dt, a)
      const S = window.__viz.state
      // Capture actual rendered focus/camera quantities
      return {
        focus: S.lastFocus ? [...S.lastFocus] : [...S.focus],
        camYaw: S.camYaw,
        viewScale: S.viewScale,
        par: [...S.par],
        drive: a.drive,
        pulseCount: S.pulseCount || 0,
      }
    }, {dt: 1 / FPS, a})

    if (prevState) {
      const df = Math.hypot(st.focus[0] - prevState.focus[0], st.focus[1] - prevState.focus[1])
      const dy = Math.abs(st.camYaw - prevState.camYaw)
      const ds = Math.abs(st.viewScale - prevState.viewScale)
      const dp = Math.hypot(st.par[0] - prevState.par[0], st.par[1] - prevState.par[1])
      if (df > maxFocusStep) maxFocusStep = df
      if (dy > maxYawStep) maxYawStep = dy
      if (ds > maxScaleStep) maxScaleStep = ds
      if (dp > maxParStep) maxParStep = dp
    }
    prevState = st

    const dataUrl = await page.evaluate(() => window.__viz.grab(0.92))
    const jpg = Buffer.from(dataUrl.split(',')[1], 'base64')
    fs.writeFileSync(path.join(framesDir, `f_${String(i).padStart(4, '0')}.jpg`), jpg)

    // Measure luminance every 3rd frame
    if (i % 3 === 0) {
      const m = await measureFrameLuma(page)
      if (t >= CLIP_SIL_START + 1.5 && t <= CLIP_SIL_START + CLIP_MUSIC_DUR - 0.5) {
        sumMusicLuma += m.meanLuma
        sumMusicOver85 += m.pctOver85
        sumMusicOver95 += m.pctOver95
        if (m.meanLuma > peakMusicLuma) peakMusicLuma = m.meanLuma
        musicFrames++
      } else if (t < CLIP_SIL_START - 0.2) {
        sumSilentLuma += m.meanLuma
        silentFrames++
      }
    }

    // Save hero music still right on a beat in the middle of the groove (t = 5.5s)
    if (!savedMusicStill && t >= 5.5) {
      savedMusicStill = true
      const {data} = await cdp.send('Page.captureScreenshot', {format: 'png'})
      fs.writeFileSync(path.join(OUT, `${mode}-music-pcb.png`), Buffer.from(data, 'base64'))
    }
  }

  // Test Pulse glow = 0 during music!
  await page.evaluate(() => { window.__viz.cfg.pulseStrength = 0 })
  for (let k = 0; k < 20; k++) {
    const a = sampleAt(normSamples, 5.0 + k / FPS)
    await page.evaluate(({dt, a}) => window.__viz.step(dt, a), {dt: 1 / FPS, a})
  }
  const pulse0Luma = await measureFrameLuma(page)
  const {data: p0png} = await cdp.send('Page.captureScreenshot', {format: 'png'})
  fs.writeFileSync(path.join(OUT, `${mode}-pulse0-pcb.png`), Buffer.from(p0png, 'base64'))

  // Check dev panel + preset JSON backward compatibility + transition stress test if mode === 'after'
  if (mode === 'after') {
    // Dedicated transition smoothness + pulse rate cap stress test (at S.t = 300s!)
    const stress = await page.evaluate(() => {
      const S = window.__viz.state
      const cfg = window.__viz.cfg
      cfg.pulseStrength = 0.60
      cfg.pulseRateCap = 1.50
      S.t = 300; S.tv = 300; S.lastPulseT = 290; S.pulseCount = 0
      const dt = 1 / 30
      let prev = null
      let maxFocusVel = 0, maxYawVel = 0, maxScaleVel = 0, maxParVel = 0, maxPulsePhaseVel = 0
      // 180 frames (6s): 1s silence -> abrupt step to 120 BPM full drive (3s) -> abrupt step to silence (2s)
      for (let i = 0; i < 180; i++) {
        const t = i * dt
        const playing = t >= 1.0 && t < 4.0
        const locked = t >= 1.5 && t < 3.5
        const beatNow = playing && ((i % 15) === 0) // 120 BPM = 2 beats/sec = every 15 frames
        const halfNow = playing && ((i % 8) === 0)
        window.__viz.step(dt, {
          bass: playing ? 0.85 : 0, mid: playing ? 0.7 : 0, high: playing ? 0.9 : 0,
          energy: playing ? 0.8 : 0, kick: beatNow ? 0.9 : 0, onset: halfNow ? 0.8 : 0,
          beat: beatNow, halfBeat: halfNow, tempoLocked: locked,
          beatPhase: ((t * 2) % 1), beatCount: Math.floor(t * 2), bpm: locked ? 120 : 0,
          conf: locked ? 0.9 : 0, live: playing ? 1 : 0, drive: playing ? 1 : 0, glitch: 0,
        })
        const cur = {
          fx: S.lastFocus[0], fy: S.lastFocus[1], yaw: S.camYaw,
          scale: S.viewScale, px: S.par[0], py: S.par[1], pp: S.pulsePhase,
        }
        if (prev) {
          maxFocusVel = Math.max(maxFocusVel, Math.hypot(cur.fx - prev.fx, cur.fy - prev.fy) / dt)
          maxYawVel = Math.max(maxYawVel, Math.abs(cur.yaw - prev.yaw) / dt)
          maxScaleVel = Math.max(maxScaleVel, Math.abs(cur.scale - prev.scale) / dt)
          maxParVel = Math.max(maxParVel, Math.hypot(cur.px - prev.px, cur.py - prev.py) / dt)
          maxPulsePhaseVel = Math.max(maxPulsePhaseVel, Math.abs(cur.pp - prev.pp) / dt)
        }
        prev = cur
      }
      return {
        maxFocusVel: +maxFocusVel.toFixed(4),
        maxYawVel: +maxYawVel.toFixed(4),
        maxScaleVel: +maxScaleVel.toFixed(4),
        maxParVel: +maxParVel.toFixed(5),
        maxPulsePhaseVel: +maxPulsePhaseVel.toFixed(4),
        pulsesIn3sMusic: S.pulseCount,
        pulsesPerSec: +(S.pulseCount / 3.0).toFixed(2),
      }
    })
    console.log('[after] Step-transition stress test (S.t=300s):', JSON.stringify(stress))
    if (stress.maxFocusVel > 0.35) throw new Error('Focus jump detected: ' + stress.maxFocusVel)
    if (stress.maxYawVel > 0.35) throw new Error('Yaw jump detected: ' + stress.maxYawVel)
    if (stress.maxScaleVel > 0.35) throw new Error('Scale jump detected: ' + stress.maxScaleVel)
    if (stress.pulsesPerSec > 1.7) throw new Error('Pulse rate exceeded cap: ' + stress.pulsesPerSec)

    await page.goto(indexUrl + '?reset=1&dev=1', {waitUntil: 'domcontentloaded'})
    await page.waitForFunction(() => window.__viz && window.__viz.ready === true)
    await page.waitForTimeout(400)
    const compat = await page.evaluate(() => {
      // Simulate importing an old v2 PR#6 JSON that lacks the new knobs
      const oldJson = JSON.stringify({
        version: 2, palette: 'synthwave', zoom: 1.85, pulseStrength: 0.9,
        bloom: 0.6, exposure: 1.2, layers: {top: true, bottom: true, inner: true, silk: true, drill: true, outline: true, pours: true, pads: true},
      })
      document.getElementById('bJsonToggle').click()
      document.getElementById('pJsonText').value = oldJson
      document.getElementById('bJsonApply').click()
      const s = window.__viz.serialize()
      return {
        palette: s.palette,
        zoom: s.zoom,
        pulseRateCap: s.pulseRateCap,
        musicBrightness: s.musicBrightness,
        exposureClamp: s.exposureClamp,
        onsetThreshold: s.onsetThreshold,
        hasNewSliders: ['r_pulseRateCap', 'r_musicBrightness', 'r_exposureClamp', 'r_onsetThreshold'].every(id => !!document.getElementById(id)),
      }
    })
    console.log('[after] Backward compat & new dev-panel knobs:', JSON.stringify(compat))
    if (!compat.hasNewSliders) throw new Error('Missing new dev-panel sliders!')
    if (compat.palette !== 'synthwave' || Math.abs(compat.zoom - 1.85) > 0.01) throw new Error('Old preset JSON import failed!')

    // Reset to Default and take devpanel screenshot
    await page.evaluate(() => {
      document.getElementById('bPresetReset').click()
      document.getElementById('bJsonToggle').click()
    })
    await page.waitForTimeout(300)
    const {data: dpPng} = await cdp.send('Page.captureScreenshot', {format: 'png'})
    fs.writeFileSync(path.join(OUT, 'after-devpanel.png'), Buffer.from(dpPng, 'base64'))
  }

  const summary = {
    mode,
    silentMeanLuma: +(sumSilentLuma / Math.max(1, silentFrames)).toFixed(4),
    musicMeanLuma: +(sumMusicLuma / Math.max(1, musicFrames)).toFixed(4),
    musicPeakLuma: +peakMusicLuma.toFixed(4),
    musicPctOver85: +(sumMusicOver85 / Math.max(1, musicFrames)).toFixed(2),
    musicPctOver95: +(sumMusicOver95 / Math.max(1, musicFrames)).toFixed(2),
    pulse0Luma,
    maxFocusStep: +maxFocusStep.toFixed(5),
    maxYawStepRad: +maxYawStep.toFixed(5),
    maxScaleStep: +maxScaleStep.toFixed(5),
    maxParStep: +maxParStep.toFixed(5),
    pillDiff,
    errors: pageErrors,
  }
  fs.writeFileSync(`/tmp/psycad-${mode}-summary.json`, JSON.stringify(summary, null, 2))
  console.log(`[${mode}] SUMMARY:`, JSON.stringify(summary, null, 2))
  await browser.close()
  if (pageErrors.length) throw new Error('Page errors: ' + pageErrors.join('; '))
}

function buildComparisonVideo() {
  const beforeFrames = '/tmp/psycad-before-frames/f_%04d.jpg'
  const afterFrames = '/tmp/psycad-after-frames/f_%04d.jpg'
  const outMp4 = path.join(OUT, 'before-after.mp4')
  // Side-by-side 1920x1080 (each half 960x540 cropped/scaled cleanly or stacked side-by-side 1920x540 -> padded 1920x720)
  // Using 1920x720 (two 960x540 panels with clean top header bar + live phase indicator: SILENCE / MUSIC START / GROOVE / MUSIC STOP)
  execFileSync('ffmpeg', [
    '-y',
    '-framerate', String(FPS), '-i', beforeFrames,
    '-framerate', String(FPS), '-i', afterFrames,
    '-i', CLIP_WAV,
    '-filter_complex',
    '[0:v]scale=960:540,drawtext=text=BEFORE (main):x=20:y=16:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=8[l];' +
    '[1:v]scale=960:540,drawtext=text=AFTER (v2 polish):x=20:y=16:fontsize=26:fontcolor=#7df9ff:box=1:boxcolor=black@0.65:boxborderw=8[r];' +
    '[l][r]hstack=inputs=2,' +
    'drawtext=text=SILENCE:enable=\'lt(t,2.0)\':x=(w-text_w)/2:y=h-46:fontsize=24:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=8,' +
    'drawtext=text=MUSIC START + GROOVE (120 BPM):enable=\'between(t,2.0,9.0)\':x=(w-text_w)/2:y=h-46:fontsize=24:fontcolor=#6bff95:box=1:boxcolor=black@0.7:boxborderw=8,' +
    'drawtext=text=MUSIC STOP:enable=\'gt(t,9.0)\':x=(w-text_w)/2:y=h-46:fontsize=24:fontcolor=#ffb3b3:box=1:boxcolor=black@0.7:boxborderw=8[v]',
    '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart',
    outMp4,
  ], {stdio: 'pipe'})
  const st = fs.statSync(outMp4)
  console.log('Saved comparison clip:', outMp4, (st.size / 1e6).toFixed(2), 'MB')

  // Also create a side-by-side before/after music still
  execFileSync('ffmpeg', [
    '-y',
    '-i', path.join(OUT, 'before-music-pcb.png'),
    '-i', path.join(OUT, 'after-music-pcb.png'),
    '-filter_complex',
    '[0:v]scale=960:540,drawtext=text=BEFORE (main):x=20:y=16:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=8[l];' +
    '[1:v]scale=960:540,drawtext=text=AFTER (calmer default):x=20:y=16:fontsize=26:fontcolor=#7df9ff:box=1:boxcolor=black@0.65:boxborderw=8[r];' +
    '[l][r]hstack=inputs=2[v]',
    '-map', '[v]', path.join(OUT, 'before-after-music.png'),
  ], {stdio: 'pipe'})
  console.log('Saved side-by-side music still:', path.join(OUT, 'before-after-music.png'))
}

;(async () => {
  if (MODE === 'combine') {
    buildComparisonVideo()
  } else {
    await runMode(MODE)
    if (MODE === 'after' && fs.existsSync('/tmp/psycad-before-frames/f_0000.jpg')) {
      buildComparisonVideo()
    }
  }
})().catch(e => { console.error(e); process.exit(1) })
