// Synthesise a 110 BPM groove and record each concept with the live audio clock.
//   node tools/render-concepts.cjs
//   ONLY=2 DUR=6 OUT=/tmp/psy-test node tools/render-concepts.cjs
const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const {execFileSync} = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/opt/cursor/artifacts'
const WAV = process.env.WAV || '/tmp/psy-cad-groove.wav'
const DUR = +(process.env.DUR || 18)
const PREROLL = +(process.env.PREROLL || 7)
const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : [1, 2, 3, 4, 5]
const RES = process.env.RES || '3072'
const BOARD = process.env.BOARD || 'cynthion'
const BPM = 110
const NAMES = ['dusk', 'ember', 'strata', 'lamp', 'sodium']

function synth(file) {
  const sr = 48000
  const beat = 60 / BPM
  const seconds = Math.max(40, PREROLL + ONLY.length * (DUR + 2) + 8)
  const n = Math.ceil(seconds * sr)
  const L = new Float32Array(n), R = new Float32Array(n)
  let rng = 123456789
  const rnd = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return ((rng >>> 0) / 4294967296) * 2 - 1 }
  const kickAt = (kt) => {
    if (kt < 0 || kt > 0.42) return 0
    const f1 = 46, f0 = 156, tau = 0.038
    const integ = f1 * kt + (f0 - f1) * tau * (1 - Math.exp(-kt / tau))
    return Math.sin(2 * Math.PI * integ) * Math.exp(-kt * 5.4) + rnd() * Math.exp(-kt * 220) * 0.28
  }
  const notes = [
    [0, 0.92, 55], [1, 0.38, 55], [1.5, 0.42, 82.41], [2, 0.85, 65.41],
    [3, 0.32, 55], [3.5, 0.42, 73.42], [4, 0.9, 55], [5, 0.4, 65.41],
    [5.5, 0.36, 82.41], [6, 0.7, 55], [7, 0.55, 41.2],
  ]
  let hatPrev = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const b = t / beat
    const bar = b % 8
    const kt = (b % 1) * beat
    let s = kickAt(kt) * 0.92
    for (const [st, dur, f] of notes) {
      const nt = (bar - st) * beat
      if (nt < 0 || nt > dur * beat) continue
      const a = 0.01
      const att = nt < a ? nt / a : 1
      const rel = nt > dur * beat - 0.05 ? Math.max(0, (dur * beat - nt) / 0.05) : 1
      const env = att * rel * (0.5 + 0.5 * Math.exp(-nt * 3.4))
      const ph = 2 * Math.PI * f * nt
      s += Math.sin(ph) * 0.42 * env + Math.sin(ph * 2) * 0.06 * env
    }
    const eighth = beat / 2
    const ht = t % eighth
    const accent = (Math.floor(t / eighth) % 2) ? 0.11 : 0.05
    const noise = rnd()
    const hp = noise - hatPrev
    hatPrev = noise
    s += hp * Math.exp(-ht * 48) * accent
    const beatInBar = Math.floor(b) % 4
    if (beatInBar === 1 || beatInBar === 3) {
      const ct = (b % 1) * beat
      if (ct < 0.18) s += rnd() * Math.exp(-ct * 16) * 0.2 * (ct > 0.012 && ct < 0.03 ? 1.4 : 1)
    }
    const pad = 0.035 * (
      Math.sin(2 * Math.PI * 220 * t) +
      Math.sin(2 * Math.PI * 261.63 * t) +
      Math.sin(2 * Math.PI * 329.63 * t)
    ) * Math.min(1, t / 0.6)
    s += pad
    const y = Math.tanh(s * 1.25) * 0.9
    L[i] = y
    R[i] = y * 0.98 + hp * Math.exp(-ht * 48) * accent * 0.15
  }
  const buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    const cl = Math.max(-1, Math.min(1, L[i])), cr = Math.max(-1, Math.min(1, R[i]))
    buf.writeInt16LE((cl * 32767) | 0, 44 + i * 4)
    buf.writeInt16LE((cr * 32767) | 0, 46 + i * 4)
  }
  fs.writeFileSync(file, buf)
  const beatN = Math.round(sr * beat)
  const rows = []
  for (let b = 0; b < 8; b++) {
    let e = 0
    for (let i = 0; i < beatN; i++) e += L[b * beatN + i] ** 2
    rows.push((e / beatN).toFixed(4))
  }
  console.log('groove', seconds.toFixed(1) + 's', BPM, 'bpm; rms/beat', rows.join(' '))
}

function atSample(samples, align) {
  let i = 1
  while (i < samples.length && samples[i].align < align) i++
  const b = samples[Math.min(samples.length - 1, i)]
  const a = samples[Math.max(0, i - 1)]
  const span = b.align - a.align
  const k = span > 1e-4 ? Math.max(0, Math.min(1, (align - a.align) / span)) : 0
  const mix = key => a[key] + (b[key] - a[key]) * k
  return {beats: mix('beats'), bass: mix('bass'), mid: mix('mid'), high: mix('high'), energy: mix('energy')}
}

async function main() {
  fs.mkdirSync(OUT, {recursive: true})
  if (!fs.existsSync(WAV) || process.env.RESYNTH === '1' || true) synth(WAV)
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
    headless: true,
    args: [
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--no-sandbox', '--disable-dev-shm-usage',
    ],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(600000)
  page.on('pageerror', e => console.log('PAGE', e.message))
  page.on('console', m => { if (m.type() === 'error') console.log('ERR', m.text()) })
  const url = `file://${ROOT}/index.html?reset=1&ui=0&board=${BOARD}&res=${RES}&concept=${ONLY[0]}`
  console.log('load', url)
  await page.goto(url)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  const info = await page.evaluate(() => {
    const b = window.__viz.board()
    return {name: b.name, mm: [Math.round(b.info.widthMm), Math.round(b.info.heightMm)], aspect: b.aspect, nets: b.info.nets}
  })
  console.log('board', info)
  await page.evaluate(() => { window.__viz.cfg.loopFile = true })
  await page.setInputFiles('#fAudio', WAV)
  await page.waitForFunction(() => {
    const a = window.__viz.audio()
    return a.kind === 'file' && a.drive > 0.35 && a.ctxTime > 0.8
  }, {timeout: 30000})
  const t0 = Date.now()
  let locked = null
  while (Date.now() - t0 < PREROLL * 1000 + 8000) {
    await page.waitForTimeout(500)
    const a = await page.evaluate(() => window.__viz.audio())
    if ((Date.now() - t0) % 1000 < 600) console.log('pre', (a.bpm || 0).toFixed(1), 'conf', (a.conf || 0).toFixed(2), 'beats', a.beatCount, 'drive', a.drive.toFixed(2), 'fps', (a.fps || 0).toFixed(1))
    if (a.bpm > 100 && a.bpm < 130 && a.conf > 0.25 && a.beatCount >= 6 && Date.now() - t0 > PREROLL * 1000) { locked = a; break }
  }
  if (!locked) console.log('tempo did not lock; recording anyway')
  else console.log('locked', locked.bpm.toFixed(1), 'bpm, delay', locked.visualDelay)
  const frames = Math.round(DUR * 30)
  for (const n of ONLY) {
    const name = `concept-${n}-${NAMES[n - 1]}`
    await page.evaluate(() => { window.__viz.clearPose(); window.__viz.holdRender(false) })
    await page.evaluate(c => window.__viz.setConcept(c), n)
    await page.waitForTimeout(200)
    await page.evaluate(() => window.__viz.sampleStart())
    const steps = Math.ceil(DUR / 3)
    for (let s = 0; s < steps; s++) {
      await page.waitForTimeout(Math.min(3000, DUR * 1000 - s * 3000))
      const a = await page.evaluate(() => window.__viz.audio())
      console.log(name, `${(s + 1) * 3}s`, 'bpm', (a.bpm || 0).toFixed(1), 'beats', a.beatCount, 'phase', (a.beatPhase || 0).toFixed(2), 'bass', a.bass.toFixed(2), 'fps', (a.fps || 0).toFixed(1))
    }
    const samples = await page.evaluate(() => window.__viz.sampleStop())
    if (!samples.length) throw new Error('no audio samples for ' + name)
    console.log(name, 'samples', samples.length, 'align', samples[0].align.toFixed(2), '→', samples[samples.length - 1].align.toFixed(2), 'bpm', samples[samples.length - 1].bpm.toFixed(1))
    await page.evaluate(() => {
      window.__viz.holdRender(true)
      const el = window.__viz.engine.el
      if (el) el.pause()
    })
    const dir = path.join('/tmp', `${name}-frames`)
    fs.rmSync(dir, {recursive: true, force: true})
    fs.mkdirSync(dir)
    const tRender = Date.now()
    for (let i = 0; i < frames; i++) {
      const align = samples[0].align + i / 30
      const p = atSample(samples, align)
      const url = await page.evaluate(p => { window.__viz.pose(p.beats, p); window.__viz.step(1 / 30); return window.__viz.grab() }, p)
      fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64'))
      if (i % 30 === 0) console.log(name, 'frame', i, '/', frames)
    }
    console.log(name, 'rendered in', ((Date.now() - tRender) / 1000).toFixed(1) + 's')
    await page.evaluate(() => { const el = window.__viz.engine.el; if (el) el.play() })
    const wav = path.join('/tmp', `${name}.wav`)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', samples[0].align.toFixed(3), '-t', String(DUR), '-i', WAV, wav])
    const mp4 = path.join(OUT, `${name}.mp4`)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', '30', '-i', path.join(dir, 'f%04d.jpg'), '-i', wav, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'medium', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', mp4])
    const png = path.join(OUT, `${name}.png`)
    const stillAt = Math.min(8, Math.max(0.4, DUR * 0.45)).toFixed(2)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', stillAt, '-i', mp4, '-frames:v', '1', png])
    fs.rmSync(dir, {recursive: true, force: true})
    fs.rmSync(wav, {force: true})
    const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height,avg_frame_rate', '-of', 'compact', mp4], {encoding: 'utf8'})
    console.log(probe.trim())
  }
  await browser.close()
}

main().catch(e => { console.error(e); process.exit(1) })
