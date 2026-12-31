#!/usr/bin/env node
// Deterministic visual inspection: steps the real page at a fixed 60 Hz with injected audio,
// and writes an annotated contact sheet (PNG) plus metrics.json. See --help and README.md.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {ALL_KNOBS, CHOICES, CHIP_ENABLED, canonicalSampleId, isChipName} from '../src/config.js'
import {SCHEME_BY_ID} from '../src/schemes.js'
import {checkFlight} from '../src/flight.js'
import {encodePng8} from './png8.mjs'
import {styleEvents, clubEvents, renderEvents} from './test-synth.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SIM_HZ = 60
const SR = 48000
const WORLDS = ['wren-v', ...(CHIP_ENABLED ? ['chip'] : []), 'mech-fenrir', 'mech-drawing', 'code', 'tables-sdf', 'all']
const PARAM_ALIASES = {viaGlow: 'flyVias'}

const HELP = `Psy-CAD visual inspection: deterministic frames + music reactivity, no wall clock.

Usage: node tools/inspect.mjs [options]

  --world <id>            wren-v|pcb (default here), mech-fenrir|mechanical, mech-drawing|drawing, code,
                          tables-sdf|spreadsheets|tables, all (a tour of the others, the app's own
                          default). chip only with CHIP_ENABLED in src/config.js
  --audio <spec>          silence (default)
                          synthetic:bpm=128,key=A,mode=minor,energy=0.75[,structure=steady|club|pause]
                            club = groove -> breakdown -> build -> blackout -> drop, scaled to
                            --seconds (16 s at 128 BPM puts every change on a bar line)
                            pause = music, silence, music in thirds: shows the idle crawl
                          path to an audio file (.wav .mp3 .ogg ...), looped if short
  --source <file|mic>     treat the audio as a direct capture (default) or as microphone input, which has
                          its own gain and noise gate (src/normalize.js). tools/mic-sim.mjs makes a
                          clean WAV sound like one
  --compare <A> <B>       two audio specs on the same world and timeline, side by side
                          (same as --audioA <A> --audioB <B>)
  --seconds <n>           length of the run (default 6)
  --from <s>              skip ahead: simulate up to this time without drawing, then capture --seconds
                          from there. Much faster for a moment deep inside a track
  --variant <name[:k=v,...]>  repeatable: the same frames with different knobs, one row each, and how
                          much each row differs from the first (mean and share of changed pixels)
  --fps <n>               captured frames per second, up to ${SIM_HZ} (default 2)
  --size <WxH>            render size (default 1280x720)
  --crop <WxH+X+Y>        show only this part of each frame at full resolution, to check fine
                          detail such as arcs (metrics still cover the whole frame)
  --param <key=val>       override a tuning knob, repeatable (viaGlow = flyVias; also palette=,
                          fpsCap=60|120|off for --bench). --world all --param tourLength=8 shows
                          the changes of world; the tiles then name the worlds on screen
  --view <x,y,lx,ly>      look from another place: eye x, y and the point 4.5 ahead it looks at,
                          e.g. 2.6,1.2,-0.6,0 to see a Mechanical module open from outside
  --render-scale <q,...>  render scale, as the adaptive scaler would set it; a list switches to the
                          next value at every captured frame (e.g. 1,0.6), to check the change
  --reduced-motion        emulate prefers-reduced-motion: reduce
  --bench                 measure frame rate instead of drawing a sheet: uncapped render cost at a
                          fixed resolution, then the live page at the display rate. Flies at full
                          speed in silence for --seconds (default 20) at --size (default 1920x1080)
  --stills                also write every captured frame as a full-size PNG without labels,
                          in 256 dithered colours so that it is small enough to publish
  --wordmark <text>       draw this text in the top left corner of the stills, for link previews
  --serve <url>=<file>    answer this URL path with another file, repeatable, to compare builds,
                          e.g. /data/mech-fenrir.bin=shots/old.bin
  --series <file>         also write what the page did at every 1/60 s step from t = 0, as JSON rows of
                          t, wash, section, bpm, peak envelope, input gain (dB) and music present
  --out <dir>             output folder (default shots/inspect-<timestamp>)
  --help

Writes contact-sheet.png (compare.png with --compare) and metrics.json.
Exits 1 on WebGL errors, uncaught page errors, or a camera that reacts to music; 2 on bad usage.
Sway, look, bank and field of view must not change with the audio at all. Forward speed may
change between music and silence (the idle crawl), but not with beats or level.
Key detection needs several seconds of music: use --seconds 12 or more to judge key and mode.

Examples:
  node tools/inspect.mjs --world drawing --audio synthetic:bpm=120,key=D,mode=major,energy=0.6
  node tools/inspect.mjs --audio synthetic:bpm=128,key=A,mode=minor,energy=0.9,structure=club --seconds 24 --fps 1
  node tools/inspect.mjs --compare synthetic:bpm=92,key=A,mode=minor,energy=0.2 synthetic:bpm=128,key=C,mode=major,energy=0.9
  node tools/inspect.mjs --world code --audio ~/Music/track.mp3 --param sheetFade=3 --param viaGlow=0.4`

class UsageError extends Error {}
const bad = msg => { throw new UsageError(msg) }

// ---- command line ----------------------------------------------------------------------
function parseArgs(argv) {
  const o = {world: 'wren-v', audio: null, a: null, b: null, seconds: null, fps: 2, size: null, crop: null, out: null, params: [], serve: [], scales: null, source: 'file', from: 0, variants: [], series: null}
  for (let i = 0; i < argv.length; i++) {
    const eq = argv[i].startsWith('--') ? argv[i].indexOf('=') : -1
    const flag = eq > 0 ? argv[i].slice(0, eq) : argv[i]
    let inline = eq > 0 ? argv[i].slice(eq + 1) : null
    const next = () => {
      if (inline !== null) { const v = inline; inline = null; return v }
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) bad(`${flag} needs a value`)
      return v
    }
    if (flag === '--help' || flag === '-h') o.help = true
    else if (flag === '--world') o.world = next()
    else if (flag === '--audio') o.audio = next()
    else if (flag === '--audioA') o.a = next()
    else if (flag === '--audioB') o.b = next()
    else if (flag === '--compare') { o.a = next(); o.b = next() }
    else if (flag === '--source') o.source = next()
    else if (flag === '--seconds') o.seconds = Number(next())
    else if (flag === '--from') o.from = Number(next())
    else if (flag === '--variant') o.variants.push(next())
    else if (flag === '--fps') o.fps = Number(next())
    else if (flag === '--size') o.size = next()
    else if (flag === '--crop') o.crop = next()
    else if (flag === '--out') o.out = next()
    else if (flag === '--series') o.series = next()
    else if (flag === '--bench') o.bench = true
    else if (flag === '--stills') o.stills = true
    else if (flag === '--wordmark') o.wordmark = next()
    else if (flag === '--serve') o.serve.push(next())
    else if (flag === '--render-scale') o.scales = next().split(',').map(Number)
    else if (flag === '--reduced-motion') o.reducedMotion = true
    else if (flag === '--view') o.view = next()
    else if (flag === '--param') o.params.push(next())
    else bad(`Unknown option: ${argv[i]}`)
  }
  if (o.help) return o
  o.seconds ??= o.bench ? 20 : 6
  o.size ??= o.bench ? '1920x1080' : '1280x720'
  if (o.bench && (o.a || o.b || o.audio)) bad('--bench always runs in silence')
  if (o.wordmark && !o.stills) bad('--wordmark needs --stills')
  if (o.stills && (o.a || o.bench || o.variants.length)) bad('--stills works with --audio only')
  const overrides = {}
  for (const p of o.serve) {
    const at = p.indexOf('='), file = path.resolve(p.slice(at + 1))
    if (at < 2 || p[0] !== '/' || !fs.existsSync(file)) bad(`--serve needs /url/path=existing-file, got "${p}"`)
    overrides[p.slice(0, at)] = file
  }
  if (!CHIP_ENABLED && isChipName(o.world)) bad('The Chip world is off. Set CHIP_ENABLED in src/config.js and build to see it')
  const world = canonicalSampleId(o.world)
  if (!WORLDS.includes(world)) bad(`Unknown world "${o.world}". Use one of: ${WORLDS.join(', ')}`)
  if (!['file', 'mic'].includes(o.source)) bad('--source must be file or mic')
  if (!(o.seconds > 0)) bad('--seconds must be a positive number')
  if (!(o.fps > 0 && o.fps <= SIM_HZ)) bad(`--fps must be above 0 and at most ${SIM_HZ}`)
  const m = /^(\d+)x(\d+)$/i.exec(o.size)
  if (!m || +m[1] < 64 || +m[2] < 64) bad('--size must look like 1280x720')
  let crop = null
  if (o.crop) {
    const c = /^(\d+)x(\d+)\+(\d+)\+(\d+)$/.exec(o.crop)
    if (!c) bad('--crop must look like 640x360+320+180')
    crop = {w: +c[1], h: +c[2], x: +c[3], y: +c[4]}
    if (crop.w < 64 || crop.h < 36 || crop.x + crop.w > +m[1] || crop.y + crop.h > +m[2]) bad('--crop must lie inside --size (at least 64x36)')
  }
  if (o.scales && !o.scales.every(q => q >= 0.3 && q <= 1)) bad('--render-scale values must be between 0.3 and 1')
  if (o.scales && o.bench) bad('--render-scale does not apply to --bench')
  if (o.view && !/^(-?[\d.]+,){3}-?[\d.]+$/.test(o.view)) bad('--view must look like 2.5,1,0,0 (eye x, y, look x, y)')
  if (!!o.a !== !!o.b) bad('Comparing needs two specs: --compare <A> <B>, or both --audioA and --audioB')
  if (o.a && o.audio) bad('Use either --audio or --compare, not both')
  const frames = Math.floor(o.seconds * o.fps + 1e-6)
  if (frames < 1) bad('--seconds x --fps gives no frames')
  if (!o.bench && frames > 400) bad(`${frames} frames is too many for one sheet (limit 400)`)
  // Knobs go in as URL parameters, so they apply before the world is built.
  const knobs = list => {
  const params = {}
  for (const p of list) {
    const at = p.indexOf('=')
    if (at < 1) bad(`--param needs key=value, got "${p}"`)
    const name = p.slice(0, at), key = PARAM_ALIASES[name] || name, val = p.slice(at + 1)
    if (key === 'palette') {
      if (!SCHEME_BY_ID[val]) bad(`Unknown palette "${val}". Use one of: ${Object.keys(SCHEME_BY_ID).join(', ')}`)
      params.palette = val
      continue
    }
    const choice = CHOICES.find(c => c.key === key || c.alias === key)
    if (choice) {
      const ids = choice.options.map(x => x.id)
      if (!ids.includes(val)) bad(`--param ${name} must be one of: ${ids.join(', ')}`)
      params[choice.key] = val
      continue
    }
    const knob = ALL_KNOBS.find(k => k.key === key)
    if (!knob) bad(`Unknown parameter "${name}". Available: ${[...CHOICES, ...ALL_KNOBS].map(k => k.key).join(', ')}, palette`)
    if (val.trim() === '' || !Number.isFinite(Number(val))) bad(`--param ${name} needs a number`)
    if (+val < knob.min || +val > knob.max) bad(`--param ${name} must be between ${knob.min} and ${knob.max}`)
    params[key] = Number(val)
  }
  return params
  }
  const params = knobs(o.params)
  if (!(o.from >= 0)) bad('--from must be 0 or more seconds')
  if (o.variants.length && (o.a || o.bench)) bad('--variant works with --audio only')
  if (o.series && (o.a || o.bench || o.variants.length)) bad('--series works with a single --audio run')
  const variants = o.variants.map(v => { const at = v.indexOf(':'); return at < 0 ? {name: v, params: {}} : {name: v.slice(0, at), params: knobs(v.slice(at + 1).split(',').filter(Boolean))} })
  if (o.view) params.view = o.view
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  return {
    world, params, variants, source: o.source, from: o.from, bench: !!o.bench, series: o.series && path.resolve(o.series), stills: !!o.stills, wordmark: o.wordmark || '', overrides, scales: o.scales, reducedMotion: !!o.reducedMotion, seconds: o.seconds, fps: o.fps, width: +m[1], height: +m[2], crop,
    out: path.resolve(o.out || path.join(ROOT, 'shots', `inspect-${stamp}`)),
    captureSteps: Array.from({length: frames}, (_, i) => Math.round(o.from * SIM_HZ) + Math.round((i + 1) * SIM_HZ / o.fps)),
    specs: (o.a ? [o.a, o.b] : [o.audio || 'silence']).map(s => parseAudio(s, o.from + o.seconds)),
  }
}

const PITCH = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11}

/** spec → {spec, kind, sections, pcm (Float32Array) | file} */
function parseAudio(spec, seconds) {
  if (spec === 'silence') return {spec, kind: 'silence', sections: []}
  if (spec === 'synthetic' || spec.startsWith('synthetic:')) {
    const o = {bpm: 120, key: 'A', mode: 'minor', energy: 0.5, structure: 'steady'}
    for (const part of spec.slice('synthetic:'.length).split(',').filter(Boolean)) {
      const [k, v, extra] = part.split('=').map(s => s.trim())
      if (!(k in o) || !v || extra !== undefined) bad(`Bad synthetic audio setting "${part}". Use ${Object.keys(o).join(', ')}`)
      o[k] = typeof o[k] === 'number' ? Number(v) : v
    }
    const m = /^([A-Ga-g])([#b]?)$/.exec(o.key)
    if (!m) bad(`Bad key "${o.key}". Use a note such as A, F# or Bb`)
    if (!(o.bpm >= 40 && o.bpm <= 220)) bad('bpm must be 40 to 220')
    if (!(o.energy >= 0 && o.energy <= 1)) bad('energy must be 0 to 1')
    if (!['major', 'minor'].includes(o.mode)) bad('mode must be major or minor')
    if (!['steady', 'club', 'pause'].includes(o.structure)) bad('structure must be steady, club or pause')
    const tonic = (PITCH[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12
    const style = {tonic, mode: o.mode, bpm: o.bpm, energy: o.energy, seconds}
    const {events, sections} = o.structure === 'club' ? clubEvents(style) : {events: styleEvents(style), sections: []}
    const {samples} = renderEvents(events, SR, seconds)
    if (o.structure === 'pause') {
      const a = seconds / 3, b = 2 * seconds / 3
      samples.fill(0, Math.round(a * SR), Math.round(b * SR))
      sections.push({name: 'music', t0: 0, t1: a}, {name: 'silence', t0: a, t1: b}, {name: 'music', t0: b, t1: seconds})
    }
    return {spec, kind: 'synthetic', settings: o, sections, pcm: samples.map(x => Math.max(-1, Math.min(1, x)))}
  }
  const file = path.resolve(spec.replace(/^~(?=\/)/, process.env.HOME || '~'))
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) bad(`Audio must be silence, synthetic:..., or an existing file. Not found: ${spec}`)
  return {spec, kind: 'file', sections: [], file}
}

// ---- local server ----------------------------------------------------------------------
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml'}

/** Serves the repo on loopback, public/ also at the root (like production), and the audio. */
async function serve(specs, overrides) {
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'text/plain') => { res.writeHead(code, {'content-type': type, 'cache-control': 'no-store'}); res.end(body) }
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      const audio = /^\/__audio\/(\d)$/.exec(p)
      if (audio) {
        const s = specs[+audio[1]]
        return send(200, s.pcm ? Buffer.from(s.pcm.buffer, s.pcm.byteOffset, s.pcm.byteLength) : fs.readFileSync(s.file), 'application/octet-stream')
      }
      if (p === '/__blank') return send(200, '<!doctype html><title>sheet</title>', MIME['.html'])
      if (p === '/') p = '/index.html'
      if (overrides[p]) return send(200, fs.readFileSync(overrides[p]), MIME[path.extname(overrides[p])] || 'application/octet-stream')
      if (fs.existsSync(path.join(ROOT, 'public', p))) p = '/public' + p
      const file = path.join(ROOT, p)
      if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(404, 'Not found')
      send(200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream')
    } catch (e) { send(500, String(e.message)) }
  })
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(ok => { server.close(ok); server.closeAllConnections() }),
  }
}

async function launch() {
  const {chromium} = createRequire(path.join(ROOT, 'tools', 'package.json'))('playwright-core')
  const args = ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])]
  try { return await chromium.launch({channel: 'chrome', headless: true, args}) } catch (first) {
    try { return await chromium.launch({headless: true, args}) } catch {
      throw new Error(`Could not start Chrome or Playwright Chromium: ${first.message}`)
    }
  }
}

// ---- one run ---------------------------------------------------------------------------
async function run(browser, origin, opt, index, tileW) {
  const spec = opt.specs[index]
  const consoleErrors = [], webglErrors = [], pageErrors = []
  const context = await browser.newContext({viewport: {width: opt.width, height: opt.height}, deviceScaleFactor: 1, reducedMotion: opt.reducedMotion ? 'reduce' : 'no-preference'})
  try {
    // The app has one cosmetic Math.random(); seed it so runs repeat exactly.
    await context.addInitScript(() => {
      let s = 0x2f6e2b1
      Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
    })
    const page = await context.newPage()
    page.on('pageerror', e => pageErrors.push(String(e)))
    page.on('console', m => {
      const text = m.text()
      if (/webgl|GL_INVALID|GL ERROR/i.test(text) && ['error', 'warning'].includes(m.type()) && !/GL_CLOSE_PATH_NV|performance/i.test(text)) webglErrors.push(text)
      else if (m.type() === 'error') consoleErrors.push(text)
    })
    const q = new URLSearchParams({capture: '1', reset: '1', ui: '0', world: opt.world, ...opt.params})
    await page.goto(`${origin}/index.html?${q}`)
    try {
      await page.waitForFunction(() => window.__viz && window.__viz.ready, null, {timeout: 45000})
    } catch {
      const msg = await page.evaluate(() => (document.getElementById('loader') || {}).textContent || '')
      throw new Error(`The page did not become ready. ${msg} ${[...pageErrors, ...consoleErrors, ...webglErrors].join(' | ')}`)
    }
    const info = await page.evaluate(async ({kind, index, sr, source}) => {
      const v = window.__viz, I = v.inspect
      if (!I) return {error: 'index.html has no inspection hook. Run: node src/build.mjs'}
      if (kind === 'silence') I.setSilence()
      else {
        const buf = await (await fetch(`/__audio/${index}`)).arrayBuffer()
        if (kind === 'synthetic') I.setAudio(new Float32Array(buf), sr, source)
        else {
          let a
          try { a = await new OfflineAudioContext(1, 1, sr).decodeAudioData(buf) } catch (e) { return {error: `Could not decode the audio file: ${e.message}`} }
          const L = a.getChannelData(0), R = a.numberOfChannels > 1 ? a.getChannelData(1) : L
          I.setAudio(L.map((x, i) => 0.5 * (x + R[i])), sr, source)
        }
      }
      const c = document.getElementById('c'), dbg = c.getContext('webgl2').getExtension('WEBGL_debug_renderer_info')
      // Same hue maths as the mood engine, so image hue and mood hue share one scale.
      window.__rgbHue = (await import('/src/features.js')).rgbHue
      return {
        board: v.board() && v.board().id, config: v.serialize(), size: [c.width, c.height],
        renderer: dbg ? c.getContext('webgl2').getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
      }
    }, {kind: spec.kind, index, sr: SR, source: opt.source})
    if (info.error) throw new Error(info.error)
    if (info.board !== opt.world) throw new Error(`World ${opt.world} did not load (got ${info.board}). ${consoleErrors.join(' | ')}`)

    if (opt.series) await page.evaluate(recordSeries)
    const frames = [], tiles = [], stills = []
    let done = 0
    // The last second is drawn, for the trails.
    const skip = Math.max(0, opt.captureSteps[0] - SIM_HZ)
    if (opt.from && skip) { await page.evaluate(n => { window.__viz.inspect.step(n, false) }, skip); done = skip }
    for (const [i, step] of opt.captureSteps.entries()) {
      const scale = opt.scales ? opt.scales[i % opt.scales.length] : null
      const r = await page.evaluate(captureFrame, {n: step - done, tileW, crop: opt.crop, scale, still: opt.stills, wordmark: opt.wordmark})
      done = step
      for (const e of r.gl) webglErrors.push(`t=${r.frame.t.toFixed(2)}s ${e}`)
      const section = spec.sections.find(s => r.frame.t <= s.t1 + 1e-6)
      if (section) r.frame.section = section.name
      frames.push(r.frame)
      tiles.push(r.tile)
      if (r.still) stills.push(r.still)
    }
    const end = await page.evaluate(() => ({trace: window.__viz.inspect.trace(), flight: window.__viz.inspect.flight(), errors: window.__viz.errors, series: window.__series}))
    for (const e of end.errors) if (!pageErrors.some(p => p.includes(e))) pageErrors.push(e)
    return {info, frames, tiles, stills, series: end.series, trace: end.trace, flight: checkFlight(end.flight.rows, end.flight.dt, end.flight.settings), consoleErrors, webglErrors, pageErrors}
  } finally { await context.close() }
}

/** Runs in the page: note the state after every single step. Uses only what older builds have too (--serve). */
function recordSeries() {
  const v = window.__viz, I = v.inspect, step = I.step.bind(I), rows = window.__series = []
  I.step = (n = 1, draw = true) => {
    let f = null, haloPeak = 0, kickPeak = 0, washPeak = 0, washMin = 1
    for (let i = 0; i < n; i++) {
      f = step(1, draw)
      const c = f.club || {}
      haloPeak = Math.max(haloPeak, f.audio.haloPeak); kickPeak = Math.max(kickPeak, f.audio.kickPeak)
      washPeak = Math.max(washPeak, c.washPeak ?? 0); washMin = Math.min(washMin, c.washMin ?? 1)
      rows.push({t: f.t, wash: c.wash, sec: c.section, bpm: c.bpm, env: f.bling && f.bling.env, gain: v.engine.norm ? v.engine.norm.gainDb : 0, present: f.flight.music})
    }
    f.audio.haloPeak = haloPeak; f.audio.kickPeak = kickPeak
    if (f.club) { f.club.washPeak = washPeak; f.club.washMin = washMin }
    return f
  }
}

/** Runs in the page: step the simulation, then measure and shrink the canvas. */
async function captureFrame({n, tileW, crop, scale, still, wordmark}) {
  const src = document.getElementById('c'), gl = src.getContext('webgl2'), W = src.width, H = src.height
  if (scale) window.__viz.setRenderScale(scale)
  const t0 = performance.now()
  const frame = window.__viz.inspect.step(n)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))   // wait for the GPU
  frame.fps = n * 1000 / Math.max(0.01, performance.now() - t0)

  const errs = []
  if (gl.isContextLost()) errs.push('CONTEXT_LOST')
  for (let i = 0, e; i < 8 && (e = gl.getError()); i++) errs.push({1280: 'INVALID_ENUM', 1281: 'INVALID_VALUE', 1282: 'INVALID_OPERATION', 1285: 'OUT_OF_MEMORY', 1286: 'INVALID_FRAMEBUFFER_OPERATION', 37442: 'CONTEXT_LOST'}[e] || `0x${e.toString(16)}`)

  const full = window.__full || (window.__full = new OffscreenCanvas(W, H))
  const g = full.getContext('2d', {willReadFrequently: true})
  g.drawImage(src, 0, 0)
  const px = g.getImageData(0, 0, W, H).data
  let luma = 0
  const fine = new Float64Array(72)
  for (let i = 0; i < px.length; i += 4) {
    const R = px[i], G = px[i + 1], B = px[i + 2]
    luma += 0.2126 * R + 0.7152 * G + 0.0722 * B
    // Every 4th pixel is plenty for hue; near-black and near-grey pixels have no real hue.
    if ((i & 12) === 0 && Math.max(R, G, B) - Math.min(R, G, B) > 20) {
      const c = window.__rgbHue([R / 255, G / 255, B / 255])
      fine[Math.floor(c.hue / 5) % 72] += c.chroma
    }
  }
  const total = fine.reduce((a, b) => a + b, 0)
  if (scale) frame.renderScale = scale
  frame.meanLuma = luma / (px.length / 4) / 255
  frame.hueHistogram = Array.from({length: 12}, (_, b) => total ? fine.slice(b * 6, b * 6 + 6).reduce((a, x) => a + x, 0) / total : 0)
  let best = 0, bestV = -1
  for (let i = 0; i < 72; i++) {
    const v = fine[(i + 71) % 72] + 2 * fine[i] + fine[(i + 1) % 72]
    if (v > bestV) { bestV = v; best = i }
  }
  frame.dominantHue = total ? best * 5 + 2.5 : null

  const tile = document.createElement('canvas')
  const c = crop || {x: 0, y: 0, w: W, h: H}
  tile.width = tileW; tile.height = Math.round(tileW * c.h / c.w)
  const tg = tile.getContext('2d')
  tg.imageSmoothingQuality = 'high'
  tg.drawImage(full, c.x, c.y, c.w, c.h, 0, 0, tile.width, tile.height)
  return {frame, gl: errs, tile: tile.toDataURL('image/png'), still: still ? await drawStill() : null}

  /** The frame's RGBA bytes in base64, which main() writes as a PNG. */
  async function drawStill() {
    const cv = document.createElement('canvas')
    cv.width = W; cv.height = H
    const s = cv.getContext('2d', {alpha: false}), u = H / 630
    s.drawImage(full, 0, 0)
    if (wordmark) {
      // A soft shadow behind the letters keeps them readable on a bright frame.
      const shade = s.createRadialGradient(0, 0, 0, 0, 0, 560 * u)
      shade.addColorStop(0, 'rgba(0,0,0,.72)'); shade.addColorStop(1, 'rgba(0,0,0,0)')
      s.fillStyle = shade; s.fillRect(0, 0, W, H)
      s.font = `600 ${46 * u}px -apple-system, "SF Pro Display", Inter, system-ui, sans-serif`
      s.letterSpacing = `${12 * u}px`
      s.textBaseline = 'top'
      s.fillStyle = 'rgba(255,255,255,.94)'
      s.fillText(wordmark, 52 * u, 48 * u)
    }
    const url = new FileReader(), done = new Promise(ok => { url.onload = ok })
    url.readAsDataURL(new Blob([s.getImageData(0, 0, W, H).data]))
    await done
    return url.result.split(',')[1]
  }
}

// ---- frame rate ------------------------------------------------------------------------
async function bench(browser, origin, opt) {
  const errors = []
  const open = async extra => {
    const page = await browser.newPage({viewport: {width: opt.width, height: opt.height}, deviceScaleFactor: 1})
    page.on('pageerror', e => errors.push(String(e)))
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    await page.goto(`${origin}/index.html?${new URLSearchParams({reset: '1', ui: '0', world: opt.world, idleSpeed: 1, ...opt.params, ...extra})}`)
    await page.waitForFunction(() => window.__viz && window.__viz.ready, null, {timeout: 45000})
    return page
  }
  // Uncapped: fixed resolution and path, one GPU sync per frame so no work is hidden.
  let page = await open({capture: '1'})
  const uncapped = await page.evaluate(frames => {
    const v = window.__viz, c = document.getElementById('c'), gl = c.getContext('webgl2'), px = new Uint8Array(4), ms = []
    let segs = 0
    for (let i = -120; i < frames; i++) {
      const t0 = performance.now()
      v.step(1 / 60)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      if (i < 0) continue   // warm-up
      ms.push(performance.now() - t0)
      const last = v.world().last
      if (last && last.drawn) segs += last.drawn.reduce((a, d) => a + d.count, 0)
    }
    const s = [...ms].sort((a, b) => a - b), at = q => +s[Math.floor((s.length - 1) * q)].toFixed(2)
    return {
      fps: +(1000 * ms.length / ms.reduce((a, b) => a + b, 0)).toFixed(1), medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), maxMs: at(1),
      over16_7ms: ms.filter(x => x > 1000 / 60).length, frames: ms.length, size: [c.width, c.height],
      segmentsPerFrame: Math.round(segs / ms.length), world: v.board().info,
    }
  }, Math.round(opt.seconds * SIM_HZ))
  await page.close()
  // Live: the normal page, paced by the browser, with its adaptive resolution on.
  page = await open({})
  await page.waitForTimeout(3000)
  const live = await page.evaluate(ms => new Promise(done => {
    const t = [], q = []
    let drawn = -1
    const f = () => {
      const n = window.__viz.perf().drawn   // count drawn frames, not display ticks the FPS cap skips
      if (n === drawn) return requestAnimationFrame(f)
      drawn = n
      t.push(performance.now()); q.push(window.__viz.perf().quality)
      if (t.at(-1) - t[0] < ms) return requestAnimationFrame(f)
      const d = t.slice(1).map((x, i) => x - t[i]), p = window.__viz.perf()
      done({fps: +(1000 * d.length / (t.at(-1) - t[0])).toFixed(1), over25ms: d.filter(x => x > 25).length, maxMs: +Math.max(...d).toFixed(1), frames: d.length, minQuality: Math.min(...q), size: [p.w, p.h]})
    }
    requestAnimationFrame(f)
  }), opt.seconds * 1000)
  await page.close()
  return {uncapped, live, errors}
}

// ---- contact sheet ---------------------------------------------------------------------
function layout(opt) {
  const n = opt.captureSteps.length, compare = opt.specs.length === 2
  // Compare mode keeps each A|B pair together; a row holds one or more pairs.
  const groups = compare ? (n <= 4 ? 1 : n <= 16 ? 2 : 3) : Math.min(n, n <= 4 ? 2 : n <= 12 ? 3 : n <= 24 ? 4 : 6)
  const per = compare ? 2 : 1, cols = groups * per, rows = Math.ceil(n / groups)
  const gap = 8, BAR = 46, head = 40 + 26 * opt.specs.length
  const view = opt.crop || {w: opt.width, h: opt.height}
  let tileW = opt.crop ? opt.crop.w : Math.min(opt.width, cols <= 2 ? 800 : cols <= 4 ? 640 : 480)
  // Canvas limits: keep the sheet under 16000 px tall.
  const aspect = view.h / view.w
  tileW = Math.max(160, Math.min(tileW, Math.floor((15500 / rows - BAR - gap) / aspect)))
  return {cols, rows, groups, per, gap, BAR, head, tileW, tileH: Math.round(tileW * aspect)}
}

/** Runs in a blank page: one row (or tile) per variant, compared pixel by pixel with the first. */
async function drawVariants({title, rows, tileW, tileH}) {
  const gap = 8, bar = 26, head = 40, n = rows[0].tiles.length, cols = n > 1 ? n : Math.ceil(Math.sqrt(rows.length)), cv = document.createElement('canvas')
  const lines = n > 1 ? rows.length : Math.ceil(rows.length / cols)
  cv.width = gap + cols * (tileW + gap); cv.height = head + lines * (tileH + bar + gap)
  const g = cv.getContext('2d')
  g.fillStyle = '#17181d'; g.fillRect(0, 0, cv.width, cv.height)
  g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.font = '700 16px ui-monospace, Menlo, monospace'
  g.fillText(title, gap + 2, 20, cv.width - 2 * gap)
  const pixels = async url => {
    const img = new Image(); img.src = url; await img.decode()
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d', {willReadFrequently: true})
    x.drawImage(img, 0, 0)
    return {img, px: x.getImageData(0, 0, c.width, c.height).data}
  }
  const base = [], diffs = []
  for (const [r, row] of rows.entries()) for (const [i, url] of row.tiles.entries()) {
    const {img, px} = await pixels(url)
    if (!r) base.push(px)
    let sum = 0, changed = 0
    for (let k = 0; k < px.length; k += 4) {
      const d = [0, 1, 2].map(c => Math.abs(px[k + c] - base[i][k + c]))
      sum += d[0] + d[1] + d[2]; if (Math.max(...d) > 16) changed++
    }
    const d = {variant: row.name, t: row.t[i], meanDiff: sum / (px.length * 0.75), changed: changed / (px.length / 4)}
    diffs.push(d)
    const at = n > 1 ? [i, r] : [r % cols, Math.floor(r / cols)], x = gap + at[0] * (tileW + gap), y = head + at[1] * (tileH + bar + gap)
    g.fillStyle = '#23252d'; g.fillRect(x, y, tileW, bar)
    g.drawImage(img, x, y + bar, tileW, tileH)
    g.fillStyle = '#fff'; g.font = '700 13px ui-monospace, Menlo, monospace'
    g.fillText(`${row.name}  t=${row.t[i].toFixed(2)}s${r ? `  vs ${rows[0].name}: ${d.meanDiff.toFixed(1)}/255, ${(100 * d.changed).toFixed(0)}% of pixels` : ''}`, x + 8, y + bar / 2, tileW - 16)
  }
  return {png: cv.toDataURL('image/png'), diffs}
}

/** Runs in a blank page: draw all tiles with their labels on one 2D canvas. */
async function drawSheet({L, title, specs, runs}) {
  const {cols, rows, groups, per, gap, BAR, head, tileW, tileH} = L
  const groupGap = per > 1 ? 14 : 0
  const cv = document.createElement('canvas')
  cv.width = Math.max(720, gap + cols * (tileW + gap) + (groups - 1) * groupGap)
  cv.height = head + rows * (tileH + BAR + gap)
  const g = cv.getContext('2d')
  const TAGS = ['#ffd166', '#5ee6ff']
  const font = (px, w = 500) => { g.font = `${w} ${px}px ui-monospace, Menlo, Consolas, monospace` }
  const text = (s, x, y, max, color) => { g.fillStyle = color; g.fillText(s, x, y, max) }
  g.fillStyle = '#17181d'; g.fillRect(0, 0, cv.width, cv.height)
  g.textBaseline = 'middle'
  font(17, 700); text(title, gap + 2, 20, cv.width - 2 * gap, '#ffffff')
  font(15); specs.forEach((s, i) => text(per > 1 ? `${'AB'[i]}  ${s}` : `audio  ${s}`, gap + 2, 46 + i * 26, cv.width - 2 * gap, per > 1 ? TAGS[i] : '#c9ccd6'))

  const pad = 8, fs = Math.max(9, Math.min(14, tileW / 38))
  for (let r = 0; r < runs.length; r++) for (let i = 0; i < runs[r].frames.length; i++) {
    // Builds from before the All world do not report the worlds on screen (--serve).
    const many = runs[r].frames.some(x => x.worlds && (x.worlds.length > 1 || x.worlds[0].type !== runs[r].frames[0].worlds[0].type))
    const f = runs[r].frames[i], group = i % groups
    const x = gap + (group * per + r) * (tileW + gap) + group * groupGap
    const y = head + Math.floor(i / groups) * (tileH + BAR + gap)
    const img = new Image()
    img.src = runs[r].tiles[i]
    await img.decode()
    g.fillStyle = '#000'; g.fillRect(x, y, tileW, tileH + BAR)
    g.drawImage(img, x, y + BAR)
    g.fillStyle = '#23252d'; g.fillRect(x, y, tileW, BAR)
    // Swatch = the mood hue itself (OKLCH degrees), or the current line colour in Club style.
    const club = f.club
    g.fillStyle = club ? `rgb(${club.color.map(v => Math.round(v * 255)).join(' ')})` : `oklch(0.68 0.19 ${f.mood.hue})`; g.fillRect(x, y, 5, BAR)
    const tag = per > 1 ? `${'AB'[r]} ` : '', lx = x + 5 + pad, inner = tileW - 5 - 2 * pad
    const y1 = y + BAR * 0.28, y2 = y + BAR * 0.74
    font(fs, 700)
    text(`${tag}t=${f.t.toFixed(2)}s${f.renderScale ? ` scale ${f.renderScale}` : ''}${f.section ? ` ${f.section}` : ''}${many ? ` · ${f.worlds.map(w => `${w.type} ${Math.round(w.share * 100)}`).join(' > ')}` : ''}`, lx, y1, inner * 0.5, per > 1 ? TAGS[r] : '#ffffff')
    font(fs)
    g.textAlign = 'right'
    text(club ? `${club.section.toUpperCase()}  ${club.schemeName}` : `${f.mood.key ? `${f.mood.key} ${f.mood.mode}` : 'no key'}  hue ${Math.round(f.mood.hue)}°`, x + tileW - pad, y1, inner * 0.5, '#e6e8ef')
    text(`${f.bling ? `peak ${f.bling.env.toFixed(2)}  ` : ''}speed ${f.flight.speed.toFixed(2)}  luma ${f.meanLuma.toFixed(3)}`, x + tileW - pad, y2, inner * 0.46, '#e6e8ef')
    g.textAlign = 'left'
    const on = club ? club.kick : f.audio.beat
    g.beginPath(); g.arc(lx + fs * 0.4, y2, fs * 0.36, 0, 7)
    g.fillStyle = on ? '#ff5fa8' : '#4a4d59'; g.fill()
    text(club ? `${on ? 'KICK' : 'kick'}  wash ${club.wash.toFixed(2)}${club.strobe > 0.01 ? `  strobe ${club.strobe.toFixed(2)}` : ''}  ${club.bpm ? `${Math.round(club.bpm)} bpm` : 'no lock'}`
      : `${on ? 'BEAT' : 'beat'}  kick ${f.audio.kick.toFixed(2)}  halo ${f.audio.halo.toFixed(2)}`, lx + fs * 1.2, y2, inner * 0.5, on ? '#ff9cc9' : '#b4b8c5')
  }
  return cv.toDataURL('image/png')
}

// ---- metrics ---------------------------------------------------------------------------
const round = v => typeof v === 'number' ? +v.toFixed(5) : Array.isArray(v) ? v.map(round)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v
const range = xs => { const v = xs.filter(x => x != null); return v.length ? [Math.min(...v), Math.max(...v)] : null }
const hueDelta = (a, b) => a == null || b == null ? null : ((b - a + 540) % 360) - 180

const Z = 2   // forward distance in a trace row
function compareRuns(a, b) {
  // Everything except forward distance must match exactly. Forward distance may differ only
  // through the idle crawl, which checkFlight() has verified for each run on its own.
  let maxDev = a.trace.length === b.trace.length ? 0 : Infinity, zDev = 0
  a.trace.forEach((row, i) => row.forEach((v, k) => {
    const d = Math.abs(v - (b.trace[i] ? b.trace[i][k] : NaN))
    if (k === Z) zDev = Math.max(zDev, d)
    else maxDev = Math.max(maxDev, d)
  }))
  const match = maxDev === 0 && a.flight.ok && b.flight.ok
  const deltas = a.frames.map((f, i) => {
    const h = b.frames[i]
    return {
      t: f.t, meanLuma: h.meanLuma - f.meanLuma, dominantHue: hueDelta(f.dominantHue, h.dominantHue),
      moodHue: h.mood.hue - f.mood.hue, valence: h.mood.valence - f.mood.valence, arousal: h.mood.arousal - f.mood.arousal,
      loudness: h.audio.loudness - f.audio.loudness, halo: h.audio.halo - f.audio.halo, kick: h.audio.kick - f.audio.kick,
      camera: h.camera.map((v, k) => v - f.camera[k]), cameraIdentical: h.camera.every((v, k) => v === f.camera[k]),
    }
  })
  return {match, zDev, maxDev: Number.isNaN(maxDev) ? Infinity : maxDev, steps: a.trace.length, deltas}
}

function describe(r) {
  const luma = range(r.frames.map(f => f.meanLuma)), hue = range(r.frames.map(f => f.dominantHue)), mood = range(r.frames.map(f => f.mood.hue))
  const m = r.frames.at(-1).mood
  return `luma ${luma.map(x => x.toFixed(3)).join('-')} | image hue ${hue ? hue.map(Math.round).join('-') + '°' : 'none'} | mood hue ${mood.map(Math.round).join('-')}° | key ${m.key ? `${m.key} ${m.mode}` : 'none'} (at end)`
}

function warnIfStale() {
  const files = fs.readdirSync(path.join(ROOT, 'src'), {recursive: true}).filter(f => /\.(js|html)$/.test(f))
  const built = fs.statSync(path.join(ROOT, 'index.html')).mtimeMs
  if (files.some(f => fs.statSync(path.join(ROOT, 'src', f)).mtimeMs > built + 1000)) console.warn('Warning: src/ is newer than index.html. Run: node src/build.mjs')
}

/** --variant: the same frames with other knobs. Three pages at a time, so the GPU is not swamped. */
async function compareVariants(browser, origin, opt) {
  const runs = []
  for (let i = 0; i < opt.variants.length; i += 3) runs.push(...await Promise.all(opt.variants.slice(i, i + 3).map(v => run(browser, origin, {...opt, params: {...opt.params, ...v.params}}, 0, opt.crop ? opt.crop.w : opt.width))))
  const page = await browser.newPage(), view = opt.crop || {w: opt.width, h: opt.height}, tileW = Math.min(view.w, 800)
  await page.goto(`${origin}/__blank`)
  const title = `${opt.world}  ${opt.specs[0].spec}  ${Object.entries(opt.params).map(p => p.join('=')).join(' ')}`
  const {png, diffs} = await page.evaluate(drawVariants, {title, tileW, tileH: Math.round(tileW * view.h / view.w), rows: runs.map((r, i) => ({name: opt.variants[i].name, tiles: r.tiles, t: r.frames.map(f => f.t)}))})
  fs.mkdirSync(opt.out, {recursive: true})
  const file = path.join(opt.out, 'variants.png'), errors = runs.flatMap((r, i) => [...r.webglErrors, ...r.pageErrors, ...r.consoleErrors].map(e => `${opt.variants[i].name}: ${e}`))
  fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'))
  fs.writeFileSync(path.join(opt.out, 'metrics.json'), JSON.stringify(round({world: opt.world, audio: opt.specs[0].spec, params: opt.params, diffs, variants: runs.map((r, i) => ({...opt.variants[i], frames: r.frames})), errors}), null, 2) + '\n')
  console.log(title)
  for (const d of diffs) console.log(`  ${d.variant.padEnd(14)} t=${d.t.toFixed(2)}  mean difference ${d.meanDiff.toFixed(2)}/255  changed pixels ${(100 * d.changed).toFixed(1)}%`)
  console.log(`errors: ${errors.length}`); for (const e of errors.slice(0, 10)) console.log('  ' + e)
  console.log(file)
  return errors.length ? 1 : 0
}

async function main() {
  const opt = parseArgs(process.argv.slice(2))
  if (opt.help) { console.log(HELP); return 0 }
  warnIfStale()
  const compare = opt.specs.length === 2, L = layout(opt)
  const server = await serve(opt.specs, opt.overrides)
  let browser = null
  try {
    browser = await launch()
    if (opt.bench) {
      const r = await bench(browser, server.origin, opt)
      console.log(JSON.stringify(r, null, 2))
      return r.errors.length ? 1 : 0
    }
    if (opt.variants.length) return await compareVariants(browser, server.origin, opt)
    const runs = await Promise.all(opt.specs.map((_, i) => run(browser, server.origin, opt, i, L.tileW)))
    const page = await browser.newPage()
    await page.goto(`${server.origin}/__blank`)
    const title = `${opt.world}  ${opt.width}x${opt.height}  ${opt.seconds}s at ${opt.fps} fps${opt.source === 'mic' ? '  as mic input' : ''}${opt.crop ? `  crop ${opt.crop.w}x${opt.crop.h}+${opt.crop.x}+${opt.crop.y}` : ''}${Object.keys(opt.params).length ? '  ' + Object.entries(opt.params).map(p => p.join('=')).join(' ') : ''}`
    const sheet = await page.evaluate(drawSheet, {L, title, specs: opt.specs.map(s => s.spec), runs: runs.map(r => ({frames: r.frames, tiles: r.tiles}))})

    const all = k => runs.flatMap((r, i) => r[k].map(e => compare ? `${'AB'[i]}: ${e}` : e))
    const errors = {consoleErrors: all('consoleErrors'), webglErrors: all('webglErrors'), pageErrors: all('pageErrors')}
    const cmp = compare ? compareRuns(...runs) : null
    const runMeta = i => ({audio: opt.specs[i].spec, flight: runs[i].flight, settings: opt.specs[i].settings, sections: opt.specs[i].sections, frames: runs[i].frames})
    const metrics = {
      meta: {
        tool: 'tools/inspect.mjs', world: opt.world, seconds: opt.seconds, captureFps: opt.fps, simulationHz: SIM_HZ, source: opt.source,
        size: runs[0].info.size, params: opt.params, reducedMotion: opt.reducedMotion, config: runs[0].info.config, renderer: runs[0].info.renderer,
        notes: {
          hue: 'All hues are OKLCH degrees. hueHistogram: 12 bins of 30 degrees from 0, chroma-weighted, sums to 1.',
          meanLuma: 'Rec. 709 weights on sRGB values, 0 to 1.',
          fps: 'Offline render throughput on this machine. The only non-deterministic field; not the live frame rate.',
          bling: 'env is the peak envelope (0 to 1, 1 only at the peak of the song). The other values are the level of each effect after the knobs; air is the breakdown share of the fog.',
          club: 'Club style only. club.section is what the page detected; section is what the synth played. washPeak and washMin cover the time since the previous frame.',
          beat: 'True when a beat fired within the last 0.1 s. haloPeak and kickPeak cover the time since the previous frame.',
        },
      },
      ...(compare
        ? {flightMusicIndependent: cmp.match, cameraMaxDeviation: String(cmp.maxDev), idleCrawlDistance: cmp.zDev, cameraStepsCompared: cmp.steps, a: runMeta(0), b: runMeta(1), deltas: cmp.deltas}
        : runMeta(0)),
      ...errors,
    }
    fs.mkdirSync(opt.out, {recursive: true})
    const png = path.join(opt.out, compare ? 'compare.png' : 'contact-sheet.png'), json = path.join(opt.out, 'metrics.json')
    fs.writeFileSync(png, Buffer.from(sheet.split(',')[1], 'base64'))
    if (opt.stills) runs[0].stills.forEach((rgba, i) => fs.writeFileSync(path.join(opt.out, `still-${runs[0].frames[i].t.toFixed(2)}.png`), encodePng8(Buffer.from(rgba, 'base64'), ...runs[0].info.size)))
    // Rounded for reading; the camera check above ran on the exact values.
    fs.writeFileSync(json, JSON.stringify(round(metrics), null, 2) + '\n')

    if (opt.series) { fs.mkdirSync(path.dirname(opt.series), {recursive: true}); fs.writeFileSync(opt.series, JSON.stringify(round(runs[0].series))) }

    console.log(title)
    runs.forEach((r, i) => console.log(`${compare ? 'AB'[i] + ' ' : ''}${opt.specs[i].spec}\n  ${describe(r)}`))
    runs.forEach((r, i) => console.log(`${compare ? 'AB'[i] + ' ' : ''}flight: ${r.flight.ok ? `not beat-driven, ${r.flight.changes} music/silence change(s), speed ${range(r.frames.map(f => f.flight.speed)).map(x => x.toFixed(3)).join('-')}` : `REACTS TO MUSIC: ${r.flight.reason}`}`))
    if (cmp) console.log(`camera: ${cmp.maxDev === 0 ? `sway, look, bank and field of view identical over ${cmp.steps} steps` : `DIFFERS, max deviation ${cmp.maxDev}`}; forward distance ${cmp.zDev === 0 ? 'identical' : `differs by up to ${cmp.zDev.toFixed(3)} through the idle crawl`}`)
    console.log(`errors: ${errors.webglErrors.length} WebGL, ${errors.pageErrors.length} page, ${errors.consoleErrors.length} console`)
    for (const e of [...errors.webglErrors, ...errors.pageErrors, ...errors.consoleErrors].slice(0, 10)) console.log('  ' + e)
    console.log(`${png}\n${json}`)
    return errors.webglErrors.length || errors.pageErrors.length || runs.some(r => !r.flight.ok) || (cmp && !cmp.match) ? 1 : 0
  } finally {
    if (browser) await browser.close()
    await server.close()
  }
}

main().then(code => { process.exitCode = code }, e => {
  console.error(e instanceof UsageError ? `${e.message}\nRun with --help for usage.` : `inspect failed: ${e.message}`)
  process.exitCode = e instanceof UsageError ? 2 : 1
})
