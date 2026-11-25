// One clip of the psychedelic crop, plus UI / theme stills.
// node tools/render-psy.cjs
const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const {execFileSync} = require('child_process')
const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/opt/cursor/artifacts'
const WAV = '/tmp/psy-cad-v2.wav'
const DUR = +(process.env.DUR || 22)
const FPS = 30

function synth(file) {
  const sr = 48000, bpm = 110, beat = 60 / bpm
  const seconds = 70
  const n = Math.ceil(seconds * sr)
  const L = new Float32Array(n), R = new Float32Array(n)
  let rng = 123456789
  const rnd = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return ((rng >>> 0) / 4294967296) * 2 - 1 }
  const kickAt = (kt) => {
    if (kt < 0 || kt > 0.4) return 0
    const f1 = 48, f0 = 160, tau = 0.036
    const integ = f1 * kt + (f0 - f1) * tau * (1 - Math.exp(-kt / tau))
    return Math.sin(2 * Math.PI * integ) * Math.exp(-kt * 5.6) + rnd() * Math.exp(-kt * 200) * 0.25
  }
  const notes = [[0, .9, 55], [1, .35, 55], [1.5, .4, 82.41], [2, .8, 65.41], [3, .3, 55], [3.5, .4, 73.42], [4, .85, 55], [5, .4, 65.41], [5.5, .35, 82.41], [6, .7, 55], [7, .5, 41.2]]
  let prev = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr, b = t / beat, bar = b % 8, kt = (b % 1) * beat
    let s = kickAt(kt) * 0.9
    for (const [st, dur, f] of notes) {
      const nt = (bar - st) * beat
      if (nt < 0 || nt > dur * beat) continue
      const att = nt < 0.01 ? nt / 0.01 : 1
      const rel = nt > dur * beat - 0.05 ? Math.max(0, (dur * beat - nt) / 0.05) : 1
      const env = att * rel * (0.5 + 0.5 * Math.exp(-nt * 3.2))
      const ph = 2 * Math.PI * f * nt
      s += Math.sin(ph) * 0.4 * env + Math.sin(ph * 2) * 0.05 * env
    }
    const eighth = beat / 2, ht = t % eighth
    const noise = rnd(), hp = noise - prev; prev = noise
    s += hp * Math.exp(-ht * 46) * ((Math.floor(t / eighth) % 2) ? 0.1 : 0.045)
    s += 0.03 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 261.63 * t) + Math.sin(2 * Math.PI * 329.63 * t)) * Math.min(1, t / 0.5)
    const y = Math.tanh(s * 1.2) * 0.88
    L[i] = y; R[i] = y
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
  console.log('groove', seconds + 's')
}
function atSample(samples, align) {
  let i = 1
  while (i < samples.length && samples[i].align < align) i++
  const b = samples[Math.min(samples.length - 1, i)]
  const a = samples[Math.max(0, i - 1)]
  const span = b.align - a.align
  const k = span > 1e-4 ? Math.max(0, Math.min(1, (align - a.align) / span)) : 0
  const mix = key => a[key] + (b[key] - a[key]) * k
  return {beats: mix('beats'), bass: mix('bass'), mid: mix('mid'), high: mix('high'), energy: mix('energy'), punch: mix('punch')}
}

;(async () => {
  fs.mkdirSync(OUT, {recursive: true})
  synth(WAV)
  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--no-sandbox'],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(300000)
  page.on('pageerror', e => console.log('PAGE', e.message))
  const shot = async (name) => {
    const client = await page.context().newCDPSession(page)
    const {data} = await client.send('Page.captureScreenshot', {format: 'png'})
    const file = path.join(OUT, name)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    await client.detach()
    console.log('still', name, fs.statSync(file).size)
  }
  await page.goto(`file://${ROOT}/index.html?reset=1&board=cynthion&res=3072&theme=currents`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  await page.evaluate(() => document.body.classList.remove('idle'))
  await page.evaluate(() => document.getElementById('cap').classList.add('expanded'))
  await page.waitForTimeout(700)
  await shot('concept-psy-v2-ui-open.png')
  await page.evaluate(() => {
    document.querySelectorAll('.dd.open').forEach(d => d.classList.remove('open'))
    document.getElementById('cap').classList.remove('expanded')
    document.body.classList.add('idle')
  })
  await page.waitForTimeout(900)
  await shot('concept-psy-v2-ui-hidden.png')
  await page.evaluate(() => { document.body.classList.remove('idle'); document.body.classList.add('hidden'); window.__viz.setTheme('currents'); window.__viz.step(1/30) })
  await page.waitForTimeout(200)
  await shot('concept-psy-v2-theme-currents.png')
  await page.evaluate(() => { window.__viz.setTheme('nightdrive'); window.__viz.step(1/30) })
  await page.waitForTimeout(200)
  await shot('concept-psy-v2-theme-nightdrive.png')
  await page.evaluate(() => window.__viz.setTheme('currents'))

  await page.evaluate(() => { window.__viz.cfg.loopFile = true })
  await page.setInputFiles('#fAudio', WAV)
  await page.waitForFunction(() => { const a = window.__viz.audio(); return a.drive > 0.5 && a.bpmInternal > 100 && a.beats > 4 }, {timeout: 20000})
  const locked = await page.evaluate(() => window.__viz.audio())
  console.log('locked', locked.bpmInternal, 'beats', locked.beats)
  await page.evaluate(() => window.__viz.sampleStart())
  await page.waitForTimeout(DUR * 1000)
  const samples = await page.evaluate(() => window.__viz.sampleStop())
  console.log('samples', samples.length, samples[0].align.toFixed(2), '→', samples[samples.length - 1].align.toFixed(2), 'punch', samples.map(s => s.punch.toFixed(2)).filter((_, i) => i % 40 === 0).join(' '))
  await page.evaluate(() => { window.__viz.holdRender(true); const el = window.__viz.engine.el; if (el) el.pause() })
  const frames = Math.round(DUR * FPS)
  const dir = '/tmp/psy-v2-frames'
  fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(dir)
  const t0 = Date.now()
  for (let i = 0; i < frames; i++) {
    const p = atSample(samples, samples[0].align + i / FPS)
    const url = await page.evaluate(p => { window.__viz.pose(p.beats, p); window.__viz.step(1 / 30); return window.__viz.grab() }, p)
    fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64'))
    if (i % 60 === 0) console.log('frame', i, '/', frames)
  }
  console.log('rendered', ((Date.now() - t0) / 1000).toFixed(1) + 's')
  const clipWav = '/tmp/psy-v2-clip.wav'
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', samples[0].align.toFixed(3), '-t', String(DUR), '-i', WAV, clipWav])
  const mp4 = path.join(OUT, 'concept-psy-v2.mp4')
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(dir, 'f%04d.jpg'), '-i', clipWav, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', mp4])
  const size = fs.statSync(mp4).size
  console.log('mp4', size, 'bytes', (size / 1e6).toFixed(2) + 'MB')
  if (size > 15e6) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', mp4, '-c:v', 'libx264', '-crf', '28', '-preset', 'medium', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', mp4 + '.tmp.mp4'])
    fs.renameSync(mp4 + '.tmp.mp4', mp4)
    console.log('recompressed', (fs.statSync(mp4).size / 1e6).toFixed(2) + 'MB')
  }
  console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height,avg_frame_rate', '-of', 'compact', mp4], {encoding: 'utf8'}).trim())
  fs.rmSync(dir, {recursive: true, force: true})
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
