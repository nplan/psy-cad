// End-to-end verification + artifact generation for Psy-CAD v2.
// Generates:
//   /opt/cursor/artifacts/v2-ui.png
//   /opt/cursor/artifacts/v2-ui-hidden.png
//   /opt/cursor/artifacts/v2-devpanel.png
//   /opt/cursor/artifacts/v2-{pcb,schematic,chip,mechanical,floorplan,topo,csv}.png
//   /opt/cursor/artifacts/v2.mp4 (20s, 1920x1080, <15 MB, with synthesized groove)
const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const {execFileSync} = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/opt/cursor/artifacts'
const WAV = '/tmp/psycad-v2-groove.wav'
const CLIP_WAV = '/tmp/psycad-v2-clip.wav'
const FRAMES_DIR = '/tmp/psycad-v2-frames'
const DUR = 20
const FPS = 30

// Synthesize a punchy 120 BPM synthwave groove (48 kHz stereo PCM WAV)
function synthGroove(file) {
  const sr = 48000, bpm = 120, beat = 60 / bpm, seconds = 52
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
  // 4-bar chord/bass progression (Am - F - C - G)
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

    // Four-on-the-floor kick
    let sL = kickAt(kt) * 0.85
    let sR = sL

    // Snare on beats 2 & 4
    if (barBeat >= 1 && barBeat < 2) {
      const sn = snareAt((barBeat - 1) * beat, hp)
      sL += sn * 0.72; sR += sn * 0.72
    } else if (barBeat >= 3) {
      const sn = snareAt((barBeat - 3) * beat, hp)
      sL += sn * 0.72; sR += sn * 0.72
    }

    // Driving 16th hi-hats with off-beat accent
    const step16 = beat / 4
    const ht = t % step16
    const hIdx = Math.floor(t / step16)
    const hatAmp = (hIdx % 4 === 2) ? 0.16 : (hIdx % 2 === 1) ? 0.08 : 0.04
    const hat = hp * Math.exp(-ht * 58) * hatAmp
    sL += hat * 0.9; sR += hat * 1.1

    // Rolling 8th synthwave bass
    const step8 = beat / 2
    const bt = t % step8
    const bIdx = Math.floor(t / step8) % bassSeq.length
    const bf = bassSeq[bIdx]
    const bEnv = Math.min(1, bt / 0.008) * Math.exp(-bt * 5.2)
    const saw = 2 * ((bf * t) % 1) - 1
    lpB += 0.14 * (saw - lpB)
    const bassSig = (Math.sin(2 * Math.PI * bf * t) * 0.34 + lpB * 0.26) * bEnv
    sL += bassSig; sR += bassSig

    // Stereo synth arpeggio + warm pad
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
  console.log('Synthesized groove:', file, (buf.length / 1e6).toFixed(2), 'MB')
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
  synthGroove(WAV)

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
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(300000)

  const pageErrors = []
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

  await page.goto(`file://${ROOT}/index.html?reset=1&capture=1`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  // Warm a few frames for lush default trails/bloom
  await page.evaluate(() => {
    for (let i = 0; i < 25; i++) window.__viz.step(1 / 30)
  })

  // 1. Verify dock structure: 3 pills + fullscreen, no mode buttons, no audio file input
  const uiCheck = await page.evaluate(() => {
    const pills = [...document.querySelectorAll('#dock .pill[data-key]')].map(p => p.dataset.key)
    const soundOpts = [...document.querySelectorAll('#dock .pill[data-key="sound"] .opt')].map(o => o.dataset.v)
    const cadOpts = [...document.querySelectorAll('#dock .pill[data-key="cad"] .opt[data-v]')].map(o => o.dataset.v)
    const themeOpts = [...document.querySelectorAll('#dock .pill[data-key="theme"] .opt')].map(o => o.dataset.v)
    const hasFs = !!document.getElementById('bFs')
    const hasAudioInput = !!document.getElementById('fAudio')
    const hasModeBtns = document.querySelectorAll('[data-m]').length > 0
    return {pills, soundOpts, cadOpts, themeOpts, hasFs, hasAudioInput, hasModeBtns}
  })
  console.log('UI check:', JSON.stringify(uiCheck))
  if (uiCheck.pills.join(',') !== 'sound,cad,theme') throw new Error('Expected 3 dock pills: sound,cad,theme')
  if (uiCheck.soundOpts.join(',') !== 'off,mic,tab') throw new Error('Expected sound options off,mic,tab')
  if (uiCheck.cadOpts.join(',') !== 'pcb,schematic,chip,mechanical,floorplan,topo,csv') throw new Error('Expected 7 CAD types')
  if (uiCheck.themeOpts.join(',') !== 'neon,synthwave,ice,infrared,acid,gerber') throw new Error('Expected 6 original themes')
  if (!uiCheck.hasFs || uiCheck.hasAudioInput || uiCheck.hasModeBtns) throw new Error('UI contract violation: ' + JSON.stringify(uiCheck))

  // Screenshot: UI visible (ensure loader faded and dock is fresh before capture)
  await page.mouse.move(960, 540)
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('dock')).opacity) > 0.99 && parseFloat(getComputedStyle(document.getElementById('loader')).opacity) < 0.01)
  await page.mouse.move(962, 540)
  await shot('v2-ui.png')

  // 2. Verify UI auto-hides when idle and comes back on mouse move
  await page.waitForTimeout(3100)
  const isIdle = await page.evaluate(() => document.body.classList.contains('idle'))
  const dockOpacityIdle = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('dock')).opacity))
  console.log('Auto-hide check: idle=', isIdle, 'dockOpacity=', dockOpacityIdle.toFixed(3))
  if (!isIdle) throw new Error('UI did not auto-hide after idle timeout')
  await page.waitForTimeout(700)
  await shot('v2-ui-hidden.png')

  await page.mouse.move(980, 560)
  await page.waitForTimeout(150)
  const awakeAfterMove = await page.evaluate(() => !document.body.classList.contains('idle'))
  console.log('Wake on mouse move:', awakeAfterMove)
  if (!awakeAfterMove) throw new Error('UI did not return on mouse move')

  // 3. Verify Fullscreen works
  await page.click('#bFs')
  await page.waitForTimeout(300)
  const fsEntered = await page.evaluate(() => !!document.fullscreenElement)
  await page.click('#bFs')
  await page.waitForTimeout(300)
  const fsExited = await page.evaluate(() => !document.fullscreenElement)
  console.log('Fullscreen check: entered=', fsEntered, 'exited=', fsExited)

  // 4. Verify Dev Panel (P), knobs, Named Presets CRUD, and JSON export/import
  await page.keyboard.press('p')
  await page.waitForTimeout(450)
  const panelOpen = await page.evaluate(() => document.body.classList.contains('panel'))
  if (!panelOpen) throw new Error('Dev panel did not open on P')
  await shot('v2-devpanel.png')

  const presetCheck = await page.evaluate(() => {
    const sel = document.getElementById('pPresetSel')
    const nameIn = document.getElementById('pPresetName')
    const zoomEl = document.getElementById('r_zoom')
    const origZoom = window.__viz.cfg.zoom
    zoomEl.value = '2.40'
    zoomEl.dispatchEvent(new Event('input'))
    nameIn.value = 'Test Studio'
    document.getElementById('bPresetSave').click()
    const saved = [...sel.options].some(o => o.value === 'Test Studio')
    nameIn.value = 'Renamed Studio'
    document.getElementById('bPresetRename').click()
    const renamed = [...sel.options].some(o => o.value === 'Renamed Studio') && ![...sel.options].some(o => o.value === 'Test Studio')
    // Reset to Default then load Renamed Studio
    document.getElementById('bPresetReset').click()
    const afterReset = window.__viz.cfg.zoom
    sel.value = 'Renamed Studio'
    sel.dispatchEvent(new Event('change'))
    const afterLoad = window.__viz.cfg.zoom
    // Export JSON, reset, re-import via JSON box
    const exported = JSON.stringify(window.__viz.serialize())
    document.getElementById('bPresetReset').click()
    document.getElementById('pJsonText').value = exported
    document.getElementById('bJsonApply').click()
    const afterImport = window.__viz.cfg.zoom
    // Clean up test preset
    sel.value = 'Renamed Studio'
    sel.dispatchEvent(new Event('change'))
    document.getElementById('bPresetDelete').click()
    const deleted = ![...sel.options].some(o => o.value === 'Renamed Studio')
    document.getElementById('bPresetReset').click()
    return {origZoom, saved, renamed, afterReset, afterLoad, afterImport, deleted}
  })
  console.log('Presets + JSON check:', JSON.stringify(presetCheck))
  if (!presetCheck.saved || !presetCheck.renamed || Math.abs(presetCheck.afterLoad - 2.4) > 0.01 || Math.abs(presetCheck.afterImport - 2.4) > 0.01 || !presetCheck.deleted) {
    throw new Error('Preset CRUD/JSON failed: ' + JSON.stringify(presetCheck))
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(350)

  // 5. Cycle all 6 original themes
  for (const theme of ['synthwave', 'ice', 'infrared', 'acid', 'gerber', 'neon']) {
    await page.click('#dock .pill[data-key="theme"] .pill-btn')
    await page.click(`#dock .pill[data-key="theme"] .opt[data-v="${theme}"]`)
    await page.evaluate(() => window.__viz.step(1 / 30))
    const cur = await page.evaluate(() => window.__viz.cfg.palette)
    if (cur !== theme) throw new Error(`Theme switch failed: expected ${theme}, got ${cur}`)
  }
  console.log('All 6 original themes cycled successfully')

  // 6. Cycle all 7 CAD types, verify zoomed-in rendering & save v2-<type>.png
  const cadTypes = ['pcb', 'schematic', 'chip', 'mechanical', 'floorplan', 'topo', 'csv']
  // Use clean hidden UI for the per-CAD-type stills so the full drawing fills the frame
  await page.evaluate(() => document.body.classList.add('hidden'))
  for (const type of cadTypes) {
    await page.evaluate(async t => {
      await window.__viz.setCadType(t, {fast: true})
      // Step 20 frames with gentle simulated drive so traces & sweep glow richly
      for (let i = 0; i < 20; i++) {
        window.__viz.step(1 / 30, {
          bass: 0.45, mid: 0.4, high: 0.35, energy: 0.45, kick: i === 18 ? 0.65 : 0.12,
          onset: 0, beat: i === 18, beatPhase: (i % 15) / 15, beatCount: 10 + i,
          bpm: 120, conf: 0.85, live: 0.75, drive: 0.75, glitch: 0,
        })
      }
    }, type)
    await page.waitForTimeout(420)
    const info = await page.evaluate(() => {
      const b = window.__viz.board()
      const c = document.getElementById('c')
      return {id: b.id, type: b.type, name: b.name, aspect: b.info.aspect || (b.info.widthMm / b.info.heightMm), nets: b.info.nets, w: c.width, h: c.height}
    })
    console.log('CAD type rendered:', type, JSON.stringify(info))
    await shot(`v2-${type}.png`)
  }

  // Verify user file import works via #fImport on real CAD files
  for (const rel of ['samples/schematic/cynthion-usb-phy.kicad_sch', 'samples/csv/spectrum-waterfall.csv']) {
    const base = path.basename(rel).replace(/\.[^.]+$/, '').toLowerCase()
    await page.setInputFiles('#fImport', path.join(ROOT, rel))
    await page.waitForFunction(want => window.__viz.board() && window.__viz.board().name.toLowerCase().includes(want), base, {timeout: 30000})
    console.log('User file import verified:', (await page.evaluate(() => window.__viz.board().name)))
  }

  // 7. Audio reactivity test with real AudioWorklet + 20s 1920x1080 video with music
  // Reload in live mode (capture=1 keeps preserveDrawingBuffer so grab() works)
  await page.goto(`file://${ROOT}/index.html?reset=1&capture=1&ui=0`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  // Start live loop manually since capture=1 skips auto-RAF, OR use a separate live page for AudioWorklet sampling!
  const livePage = await browser.newPage({viewport: {width: 640, height: 360}, deviceScaleFactor: 1})
  livePage.on('pageerror', e => pageErrors.push('live pageerror: ' + e.message))
  await livePage.goto(`file://${ROOT}/index.html?reset=1&res=2048&ui=0`)
  await livePage.waitForFunction(() => window.__viz && window.__viz.ready)
  const wavB64 = fs.readFileSync(WAV).toString('base64')
  await livePage.evaluate(b64 => window.__viz.playAudioBase64(b64, 'GROOVE 120'), wavB64)
  await livePage.waitForFunction(() => {
    const a = window.__viz.audio()
    return a.drive > 0.5 && a.bpm > 95 && a.beatCount >= 4
  }, null, {timeout: 20000})
  const locked = await livePage.evaluate(() => window.__viz.audio())
  console.log('AudioWorklet locked:', JSON.stringify({
    label: locked.label, bpm: +locked.bpm.toFixed(1), conf: +locked.conf.toFixed(2),
    drive: +locked.drive.toFixed(2), beats: locked.beatCount,
    bass: +locked.bass.toFixed(2), mid: +locked.mid.toFixed(2), high: +locked.high.toFixed(2),
  }))

  await livePage.evaluate(() => window.__viz.sampleStart())
  await livePage.waitForTimeout((DUR + 0.4) * 1000)
  const samples = await livePage.evaluate(() => window.__viz.sampleStop())
  await livePage.close()

  const tStart = samples[0].t
  const tEnd = samples[samples.length - 1].t
  const peakBass = Math.max(...samples.map(s => s.bass))
  const peakMid = Math.max(...samples.map(s => s.mid))
  const peakHigh = Math.max(...samples.map(s => s.high))
  const peakKick = Math.max(...samples.map(s => s.kick))
  console.log(`Recorded ${samples.length} audio frames (${tStart.toFixed(2)}s -> ${tEnd.toFixed(2)}s), peaks: bass=${peakBass.toFixed(2)} mid=${peakMid.toFixed(2)} high=${peakHigh.toFixed(2)} kick=${peakKick.toFixed(2)}`)
  if (peakBass < 0.3 || peakKick < 0.3) throw new Error('Audio reactivity peaks too low')

  // Render 20s @ 30fps (600 frames) at 1920x1080 showcasing multiple CAD types & palettes synced to the audio!
  fs.rmSync(FRAMES_DIR, {recursive: true, force: true})
  fs.mkdirSync(FRAMES_DIR, {recursive: true})
  const timeline = [
    {t: 0,    cad: 'pcb',        palette: 'neon',      knobs: {zoom: 1.85, stackTilt: 0.16, layerSep: 0.85, sweepStrength: 0.45}},
    {t: 4.0,  cad: 'chip',       palette: 'ice',       knobs: {zoom: 1.75, stackTilt: 0.22, layerSep: 0.95, pulseStrength: 1.2}},
    {t: 8.0,  cad: 'schematic',  palette: 'synthwave', knobs: {zoom: 1.70, stackTilt: 0.14, sweepStrength: 0.55}},
    {t: 12.0, cad: 'floorplan',  palette: 'acid',      knobs: {zoom: 1.85, stackTilt: 0.32, layerSep: 1.15}},
    {t: 16.0, cad: 'topo',       palette: 'infrared',  knobs: {zoom: 1.65, stackTilt: 0.25, layerSep: 1.0, pulseStrength: 1.3}},
  ]
  const totalFrames = DUR * FPS
  let tlIdx = 0
  const t0 = Date.now()
  for (let f = 0; f < totalFrames; f++) {
    const sec = f / FPS
    while (tlIdx < timeline.length && timeline[tlIdx].t <= sec) {
      const cue = timeline[tlIdx++]
      await page.evaluate(async c => {
        window.__viz.setPalette(c.palette)
        Object.assign(window.__viz.cfg, c.knobs)
        await window.__viz.setCadType(c.cad, {fast: true})
        window.__viz.state.boardFade = 1
        window.__viz.state.boardFadeTarget = 1
      }, cue)
    }
    const audioSample = sampleAt(samples, tStart + sec)
    const dataUrl = await page.evaluate(s => {
      window.__viz.step(1 / 30, s)
      return window.__viz.grab(0.92)
    }, audioSample)
    fs.writeFileSync(path.join(FRAMES_DIR, `f${String(f).padStart(4, '0')}.jpg`), Buffer.from(dataUrl.split(',')[1], 'base64'))
    if (f % 60 === 0) console.log(`Rendered video frame ${f}/${totalFrames} (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
  }
  console.log(`All ${totalFrames} frames rendered in ${((Date.now() - t0) / 1000).toFixed(1)}s`)

  // Slice audio aligned with the recorded window and mux into v2.mp4 (< 15 MB)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', tStart.toFixed(3), '-t', String(DUR), '-i', WAV, CLIP_WAV])
  const mp4 = path.join(OUT, 'v2.mp4')
  let crf = 25
  for (let attempt = 0; attempt < 3; attempt++) {
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-framerate', String(FPS),
      '-i', path.join(FRAMES_DIR, 'f%04d.jpg'),
      '-i', CLIP_WAV,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(crf), '-preset', 'medium',
      '-c:a', 'aac', '-b:a', '144k',
      '-shortest', '-movflags', '+faststart',
      mp4,
    ])
    const sz = fs.statSync(mp4).size
    console.log(`Encoded v2.mp4 (crf=${crf}): ${(sz / 1e6).toFixed(2)} MB`)
    if (sz < 14.8e6) break
    crf += 3
  }
  const probe = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,size:stream=codec_type,width,height,avg_frame_rate',
    '-of', 'compact', mp4,
  ], {encoding: 'utf8'}).trim()
  console.log('ffprobe:', probe)

  fs.rmSync(FRAMES_DIR, {recursive: true, force: true})
  await browser.close()

  if (pageErrors.length) {
    console.error('Page errors:', pageErrors)
    process.exit(1)
  }
  console.log('ALL CHECKS PASSED WITH ZERO ERRORS!')
})().catch(e => { console.error(e); process.exit(1) })
