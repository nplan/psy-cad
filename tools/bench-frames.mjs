#!/usr/bin/env node
// Real-time frame pacing benchmark. Opens the built page in a real browser window with its
// normal requestAnimationFrame loop (not ?capture=1), plays synthetic music whose level jumps
// quiet -> loud -> quiet -> loud -> quiet, and reports frame intervals for each section.
//
//   node src/build.mjs                       # it runs the built index.html
//   node tools/bench-frames.mjs              # PCB, Club style, headed, about 35 s
//   node tools/bench-frames.mjs --worlds wren-v,mech-fenrir,mech-drawing
//   node tools/bench-frames.mjs --caps 60,120,off      # compare FPS caps
//   node tools/bench-frames.mjs --force-scale          # change the render scale every 2 s
//   node tools/bench-frames.mjs --page old.html        # another build, for before / after
//
// Options: --worlds a,b  --caps 60,120,off (60)  --section <s> (6)  --size WxH (1512x900)
//          --dev (with HUD and panel)  --force-scale  --headless  --page <file>
//          --param key=value (any knob, repeatable, e.g. bling=0)
//          --variant name[@page.html][:key=value,...]  --rounds <n> (4): compare the GPU cost of
//             settings or builds. They take turns in short rounds at full render scale, with the
//             bling held at its peak, so other load on the computer hits all of them alike, e.g.
//             --variant old@old.html --variant off:bling=0 --variant on
//          --label <name>  --out <dir> (shots/bench-<label or time>)
//
// Reading it:
//   p50 / p95 / max   interval between drawn frames in ms: about 16.7 at a 60 fps cap, 8.3 at 120.
//                     Display ticks the cap skips are not counted. (A build older than the cap
//                     has no such counter, so there every tick counts, as it did draw every tick.)
//   long/min          frames slower than 1.5 usual intervals, per minute of that section
//   gpu               median GPU time of the page's own drawing, from its timer queries ("-" if none)
//   empty page        median interval of a blank page in the same window, before and after the run.
//                     If that is slow too (33.3 = 30 fps), the browser or system limits the frame
//                     rate, and the run says nothing about this app.
//   scale changes     each with the slowest of the 3 frames from the change on (the hitch it cost)
//
// Leave the window in front, plugged in, and nothing else running. The system compositor also
// drops frames, in bursts of seconds that differ from run to run: repeat a run before
// comparing two builds. Headless has no display, so use it only to check that the tool works.
// Runs go one after another on purpose: two at once would disturb each other. Sound is muted.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {styleEvents, renderEvents, wavOf} from './test-synth.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SR = 48000
const LEVELS = ['quiet', 'loud', 'quiet', 'loud', 'quiet']

function parseArgs(argv) {
  const o = {worlds: ['wren-v'], caps: ['60'], section: 6, size: [1512, 900], page: path.join(ROOT, 'index.html'), label: '', out: '', params: [], variants: [], rounds: 4}
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i], next = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${flag} needs a value`); return v }
    if (flag === '--worlds') o.worlds = next().split(',')
    else if (flag === '--caps') o.caps = next().split(',')
    else if (flag === '--section') o.section = Number(next())
    else if (flag === '--size') o.size = next().split('x').map(Number)
    else if (flag === '--page') o.page = path.resolve(next())
    else if (flag === '--param') { const p = next(), at = p.indexOf('='); if (at < 1) throw new Error('--param needs key=value'); o.params.push([p.slice(0, at), p.slice(at + 1)]) }
    else if (flag === '--variant') {
      const [, name, file, params] = /^([^@:]+)(?:@([^:]+))?(?::(.*))?$/.exec(next()) || []
      if (!name) throw new Error('--variant needs name[@page.html][:key=value,...]')
      o.variants.push({name, page: file && path.resolve(file), params: params ? params.split(',').map(p => p.split('=')) : []})
    }
    else if (flag === '--rounds') o.rounds = Number(next())
    else if (flag === '--label') o.label = next()
    else if (flag === '--out') o.out = next()
    else if (flag === '--headless') o.headless = true
    else if (flag === '--force-scale') o.forceScale = true
    else if (flag === '--dev') o.dev = true
    else throw new Error(`Unknown option ${flag}. See the top of tools/bench-frames.mjs`)
  }
  if (!(o.section >= 1)) throw new Error('--section must be at least 1')
  if (o.size.length !== 2 || !o.size.every(x => x >= 64)) throw new Error('--size must look like 1512x900')
  if (o.caps.some(s => !['60', '120', 'off'].includes(s))) throw new Error('--caps takes 60, 120, off')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  o.out = path.resolve(o.out || path.join(ROOT, 'shots', `bench-${o.label || stamp}`))
  return o
}

/** The same bars at two levels: soft pads at a fifth of the gain, then the full mix. */
function music(section) {
  const part = level => renderEvents(styleEvents({tonic: 9, mode: 'minor', bpm: 128, energy: level === 'loud' ? 0.95 : 0.3, seconds: section}), SR, section)
    .samples.map(x => x * (level === 'loud' ? 1 : 0.2))
  const quiet = part('quiet'), loud = part('loud'), all = new Float32Array(quiet.length * LEVELS.length)
  LEVELS.forEach((l, i) => all.set(l === 'loud' ? loud : quiet, i * quiet.length))
  return wavOf(all, SR).toString('base64')
}

function serve(page, variants = []) {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const v = /^\/v(\d+)$/.exec(p), html = p === '/' || !!v
    const file = v ? (variants[v[1]] || {}).page || page : p === '/' ? page : path.join(ROOT, 'public', p)
    if (p === '/blank') { res.writeHead(200, {'content-type': 'text/html'}); res.end('<!doctype html><title>blank</title>'); return }
    const ok = html || (file.startsWith(path.join(ROOT, 'public') + path.sep) && fs.existsSync(file))
    res.writeHead(ok ? 200 : 404, {'content-type': html ? 'text/html; charset=utf-8' : 'application/octet-stream', 'cache-control': 'no-store'})
    res.end(ok ? fs.readFileSync(file) : 'Not found')
  })
  return new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server)) })
}

/** Runs in the page: one row [ms since the audio started, interval, scale, gpu ms or 0] per drawn frame. */
async function record({b64, ms, forceScale}) {
  const v = window.__viz, rows = new Float64Array(4 * 400 * Math.ceil(ms / 1000) + 4000)
  await v.playAudioBase64(b64, 'BENCH')
  // What is heard now left the graph a moment ago. Sections are aligned to the speakers.
  const t0 = performance.now() + v.engine.visualDelay() * 1000
  let n = 0, last = 0, drawn = -1, gpuCount = (v.perf().gpuCount || 0), nextForce = 2000, low = false
  await new Promise(done => {
    const tick = now => {
      const t = now - t0, count = v.perf().drawn
      if (count !== undefined && count === drawn && t < ms) return requestAnimationFrame(tick)
      drawn = count
      if (last && t >= 0 && n + 4 <= rows.length) {
        const p = v.perf()
        rows[n++] = t; rows[n++] = now - last; rows[n++] = p.quality
        rows[n++] = p.gpuCount > gpuCount ? p.gpuLast : 0
        gpuCount = p.gpuCount || 0
      }
      last = now
      if (forceScale && t > nextForce) { nextForce += 2000; low = !low; v.setRenderScale(low ? 0.68 : 1) }
      if (t < ms) requestAnimationFrame(tick); else done()
    }
    requestAnimationFrame(tick)
  })
  const c = document.getElementById('c')
  return {rows: Array.from(rows.subarray(0, n)), canvas: [c.width, c.height], perf: v.perf(), errors: v.errors, dpr: devicePixelRatio, glError: c.getContext('webgl2').getError()}
}

/** Runs in an empty page: median frame interval over 1.5 s with one moving element. */
function blankPage() {
  const d = document.createElement('div'), xs = []
  d.style.cssText = 'width:40px;height:40px;background:#888;will-change:transform'
  document.body.append(d)
  return new Promise(ok => {
    let last = 0, t0 = 0
    requestAnimationFrame(function f(now) {
      if (last) xs.push(now - last); else t0 = now
      last = now
      d.style.transform = `translateX(${now / 5 % 400}px)`
      if (now - t0 < 1500) requestAnimationFrame(f); else ok(xs.sort((a, b) => a - b)[xs.length >> 1])
    })
  })
}

/** Runs in the page: GPU times and frame intervals at full scale, loud music, bling at its peak. */
async function cost({b64, ms}) {
  const v = window.__viz, gpu = [], frames = []
  await v.playAudioBase64(b64, 'BENCH')
  await new Promise(done => {
    let t0 = 0, last = 0, count = 0, held = false
    requestAnimationFrame(function tick(now) {
      t0 = t0 || now
      const b = v.state.bling, p = v.perf()
      if (b && !held) { held = true; Object.defineProperty(b, 'env', {get: () => 1, set() {}}) }
      if (p.quality < 1) v.setRenderScale(1)
      if (now - t0 > 1500) {
        if (p.gpuCount > count && p.gpuLast) gpu.push(p.gpuLast)
        frames.push(now - last)
      }
      count = p.gpuCount || 0; last = now
      if (now - t0 < ms) requestAnimationFrame(tick); else done()
    })
  })
  return {gpu, frames, errors: v.errors}
}

const pct = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : NaN
const sort = xs => [...xs].sort((a, b) => a - b)

function analyse(raw, section) {
  const f = []
  for (let i = 0; i < raw.rows.length; i += 4) f.push({t: raw.rows[i], ms: raw.rows[i + 1], scale: raw.rows[i + 2], gpu: raw.rows[i + 3]})
  // Mean of the on-time frames, as in src/quality.js.
  const low = pct(sort(f.map(x => x.ms)), 0.1), onTime = f.map(x => x.ms).filter(x => x < low * 1.35)
  const refresh = Math.min(16.9, onTime.reduce((a, b) => a + b, 0) / onTime.length), long = x => x.ms > 1.5 * refresh
  const stats = (name, xs) => {
    const s = sort(xs.map(x => x.ms)), g = sort(xs.filter(x => x.gpu > 0).map(x => x.gpu)), sec = xs.reduce((a, x) => a + x.ms, 0) / 1000
    return {name, frames: xs.length, fps: xs.length / sec, p50: pct(s, 0.5), p95: pct(s, 0.95), max: s.at(-1), long: xs.filter(long).length, longPerMin: xs.filter(long).length * 60 / sec, gpu: g.length ? pct(g, 0.5) : null}
  }
  const changes = []
  for (let i = 1; i < f.length; i++) if (f[i].scale !== f[i - 1].scale) changes.push({t: f[i].t / 1000, from: f[i - 1].scale, to: f[i].scale, hitch: Math.max(...f.slice(i, i + 3).map(x => x.ms))})
  return {
    refresh, changes, all: stats('all', f),
    sections: LEVELS.map((name, i) => stats(`${i + 1} ${name}`, f.filter(x => x.t >= i * section * 1000 && x.t < (i + 1) * section * 1000))).filter(s => s.frames),
  }
}

function print(r) {
  const n = (x, d = 1, w = 7) => (x == null || Number.isNaN(x) ? '-' : x.toFixed(d)).padStart(w)
  console.log(`\n${r.world}  cap ${r.cap}  ${r.canvas.join('x')}  dpr ${r.dpr}  usual rate ${(1000 / r.refresh).toFixed(0)} fps  display ${r.displayHz ? r.displayHz.toFixed(0) + ' Hz' : '?'}`)
  console.log('section      fps    p50    p95    max  long  long/min    gpu')
  for (const s of [...r.sections, r.all]) console.log(s.name.padEnd(8), n(s.fps), n(s.p50, 1, 6), n(s.p95, 1, 6), n(s.max, 1, 6), String(s.long).padStart(5), n(s.longPerMin, 0, 9), n(s.gpu, 1, 6))
  console.log(`empty page: ${r.blank.map(x => x.toFixed(1)).join(' ms before, ')} ms after${Math.max(...r.blank) > 20 ? '   <- limited outside the app, repeat this run' : ''}`)
  console.log(`scale changes: ${r.changes.length}${r.changes.map(c => `\n  ${c.t.toFixed(1)} s  ${c.from.toFixed(2)} -> ${c.to.toFixed(2)}  slowest frame ${c.hitch.toFixed(1)} ms`).join('')}`)
  if (r.problems.length) console.log('errors:\n  ' + r.problems.slice(0, 8).join('\n  '))
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const {chromium} = createRequire(path.join(ROOT, 'tools', 'package.json'))('playwright-core')
  const b64 = music(o.section), server = await serve(o.page, o.variants), results = []
  const args = ['--mute-audio', '--autoplay-policy=no-user-gesture-required', `--window-size=${o.size[0]},${o.size[1] + 90}`, '--window-position=0,0',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])]
  const loudWav = o.variants.length ? wavOf(Float32Array.from(renderEvents(styleEvents({tonic: 9, mode: 'minor', bpm: 128, energy: 0.95, seconds: 6}), SR, 6).samples), SR).toString('base64') : ''
  let browser = null
  try {
    browser = await chromium.launch({channel: 'chrome', headless: !!o.headless, args})
    for (const world of o.variants.length ? o.worlds : []) {
      const context = await browser.newContext(o.headless ? {viewport: {width: o.size[0], height: o.size[1]}, deviceScaleFactor: 2} : {viewport: null})
      const page = await context.newPage(), problems = [], runs = o.variants.map(() => [])
      page.on('pageerror', e => problems.push(String(e)))
      for (let i = 0; i < o.rounds * o.variants.length; i++) {
        const round = Math.floor(i / o.variants.length), at = (i + round) % o.variants.length, v = o.variants[at]
        const q = new URLSearchParams({reset: '1', ui: '0', world, ...Object.fromEntries([...o.params, ...v.params])})
        await page.goto(`http://127.0.0.1:${server.address().port}/v${at}?${q}`)
        await page.waitForFunction(() => window.__viz && window.__viz.ready, null, {timeout: 45000})
        const r = await page.evaluate(cost, {b64: loudWav, ms: 4500})
        problems.push(...r.errors)
        runs[at].push({gpu: pct(sort(r.gpu), 0.5), low: pct(sort(r.gpu), 0.1), fps: 1000 * r.frames.length / r.frames.reduce((a, b) => a + b, 0)})
      }
      console.log(`\n${world}  GPU ms per frame at full scale, ${o.rounds} rounds`)
      console.log('variant        median   best      fps   each round')
      runs.forEach((r, i) => console.log(o.variants[i].name.padEnd(12), pct(sort(r.map(x => x.gpu)), 0.5).toFixed(1).padStart(8), Math.min(...r.map(x => x.low)).toFixed(1).padStart(6), pct(sort(r.map(x => x.fps)), 0.5).toFixed(0).padStart(8), '  ', r.map(x => x.gpu.toFixed(1)).join('  ')))
      if (problems.length) console.log('errors:\n  ' + problems.slice(0, 8).join('\n  '))
      results.push({world, variants: o.variants.map((v, i) => ({...v, runs: runs[i]})), problems})
      await context.close()
    }
    for (const world of o.variants.length ? [] : o.worlds) for (const cap of o.caps) {
      // Headed: the window's own size and the display's own pixel ratio, with no emulation.
      const context = await browser.newContext(o.headless ? {viewport: {width: o.size[0], height: o.size[1]}, deviceScaleFactor: 2} : {viewport: null})
      const page = await context.newPage(), problems = []
      page.on('pageerror', e => problems.push(String(e)))
      page.on('console', m => { if (/webgl|GL_INVALID|GL ERROR/i.test(m.text()) && ['error', 'warning'].includes(m.type())) problems.push(m.text()) })
      const q = new URLSearchParams({reset: '1', ui: '0', world, fpsCap: cap, ...Object.fromEntries(o.params)})
      if (o.dev) { q.set('dev', '1'); q.delete('ui') }
      const origin = `http://127.0.0.1:${server.address().port}`
      await page.bringToFront()
      await page.goto(`${origin}/blank`)
      const blank = [await page.evaluate(blankPage)]
      await page.goto(`${origin}/?${q}`)
      await page.waitForFunction(() => window.__viz && window.__viz.ready, null, {timeout: 45000})
      await page.waitForTimeout(2000)      // shader compilation and first uploads are not the subject
      const raw = await page.evaluate(record, {b64, ms: o.section * LEVELS.length * 1000, forceScale: !!o.forceScale})
      if (raw.glError) problems.push(`gl.getError() = ${raw.glError}`)
      if (o.dev) { fs.mkdirSync(o.out, {recursive: true}); await page.screenshot({path: path.join(o.out, `${world}-cap-${cap}.png`)}) }
      await page.goto(`${origin}/blank`)
      blank.push(await page.evaluate(blankPage))
      const r = {world, cap, displayHz: raw.perf.displayHz, blank, canvas: raw.canvas, dpr: raw.dpr, ...analyse(raw, o.section), problems: [...problems, ...raw.errors]}
      print(r)
      results.push({...r, frames: raw.rows.map(x => +x.toFixed(2))})
      await context.close()
    }
  } finally {
    if (browser) await browser.close()
    server.close()
  }
  fs.mkdirSync(o.out, {recursive: true})
  const file = path.join(o.out, 'bench.json')
  fs.writeFileSync(file, JSON.stringify({label: o.label, page: o.page, section: o.section, headless: !!o.headless, frameColumns: ['t ms', 'interval ms', 'scale', 'gpu ms (0 = not sampled)'], results}) + '\n')
  console.log(`\n${file}`)
  return results.some(r => r.problems.length) ? 1 : 0
}

main().then(code => { process.exitCode = code }, e => { console.error(`bench failed: ${e.message}`); process.exitCode = 2 })
