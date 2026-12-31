#!/usr/bin/env node
// Input normalisation: the same song clean and as a microphone would hear it (tools/mic-sim.mjs),
// through the real engine, lighting desk, bling and flight. No browser.
//   node tools/test-mic.mjs                      checks src/
//   node tools/test-mic.mjs --sections           also lists every change of section
//   node tools/test-mic.mjs --src <dir>          only measures another src folder (e.g. an old version)
// Timeline: 5 s nothing, the song from tools/beat-gen.mjs, then nothing. The audio stays in shots/mic/.
import fs from 'node:fs'
import path from 'node:path'
import {execFile, spawnSync} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {micLike, readWav, writeWav} from './mic-sim.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), DIR = path.join(ROOT, 'shots', 'mic')
const at = process.argv.indexOf('--src'), SRC = at > 0 ? path.resolve(process.argv[at + 1]) : path.join(ROOT, 'src')
const load = f => import(pathToFileURL(path.join(SRC, f)).href)
const [{AudioEngine}, {createInspector}, {DEFAULTS}, {ClubDirector}, {BlingDirector}, {MoodDirector}, {Flight}] =
  await Promise.all(['audio.js', 'inspect.js', 'config.js', 'club.js', 'bling.js', 'features.js', 'flight.js'].map(load))

const LEAD = 5, SONG = 150, TAIL = 20, BPM = 126
// name: [source, simulated microphone or null for the clean song, checks that do not apply]
const CASES = {
  clean: ['file', null, ''],
  mic: ['mic', {}, ''],
  line: ['mic', null, ''],                          // a clean line-in, which also comes in as Mic / input
  // Harder rooms. One stray thump before the drop is enough for a groove instead of a drop.
  far: ['mic', {gainDb: -34, noiseDb: -62}, 'envelope'],
  noisy: ['mic', {gainDb: -24, noiseDb: -48}, 'envelope'],
  // A phone speaker without any low end. The tempo is right, but the wash may sit on the off-beat.
  phone: ['mic', {gainDb: -28, highpass: 280}, 'envelope wash pump'],
}
const song = path.join(DIR, `song-${BPM}-${SONG}.wav`), wav = name => path.join(DIR, name + '.wav')
const one = process.argv.indexOf('--case')   // one case in its own process, see below
if (one < 0) {
  fs.mkdirSync(DIR, {recursive: true})
  // Always the same samples, so files of an earlier run are kept.
  if (!fs.existsSync(wav('phone'))) {
    const gen = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'beat-gen.mjs'), song, String(SONG), String(BPM), 'house'], {encoding: 'utf8'})
    if (gen.status !== 0) { console.error(gen.stderr); process.exit(1) }
    const {pcm, sr} = readWav(song), all = new Float32Array((LEAD + SONG + TAIL) * sr)
    all.set(pcm, LEAD * sr)
    for (const name of ['clean', 'mic', 'far', 'noisy', 'phone']) writeWav(wav(name), CASES[name][1] ? micLike(all, sr, CASES[name][1]) : all, sr)
  }
}
const truth = JSON.parse(fs.readFileSync(song.replace(/\.wav$/, '.json')))
const kicks = truth.kicks.map(t => t + LEAD), bar = 240 / BPM
const END = LEAD + truth.sections.length * bar   // the generator stops at the last whole bar
const spans = truth.sections.map(([t, name]) => [t + LEAD, name])
const playing = t => t < LEAD || t >= END ? 'silence' : spans.findLast(s => s[0] <= t)[1]

function run(file, source) {
  const {pcm, sr} = readWav(file)
  const audio = new AudioEngine({...DEFAULTS}), club = new ClubDirector(), bling = new BlingDirector(), mood = new MoodDirector(), flight = new Flight()
  const state = {cam: {pos: [0, 0, 0], look: [0, 0], bank: 0, fov: 1}}, rows = []
  const I = createInspector({audio, state, stepFrame(dt) {
    const raw = audio.update(dt)
    const c = club.step(dt, {feat: raw.feat, kickAges: raw.kickAges, envPulse: raw.pulse, live: raw.drive, strobe: 0})
    const b = bling.step(dt, {feat: raw.feat, live: raw.drive, club: c, kickAges: raw.kickAges, high: raw.high, cfg: DEFAULTS})
    flight.step(dt, {speed: 1, sound: !!(raw.feat && raw.feat.live)})
    rows.push({t: (rows.length + 1) / 60, wash: c.wash, bpm: c.bpm, sec: c.section, env: b.env, drive: raw.drive, present: flight.presence.present, vel: flight.vel,
      gain: audio.norm ? audio.norm.gainDb : 0, bass: raw.bass, high: raw.high})
    return {raw, club: c, halo: 0, kick: 0, mood: mood.step(raw.feat, dt, {drive: raw.drive})}
  }})
  I.setAudio(pcm, sr, source)
  I.step(rows.length + (LEAD + SONG + TAIL) * 60)

  const lock = rows.find(r => r.bpm > 0 && Math.abs(r.bpm / BPM - 1) < 0.03), from = lock ? lock.t : Infinity
  const fires = rows.filter((r, i) => i && r.wash > 0.6 && rows[i - 1].wash <= 0.6).map(r => r.t)
  // Every kick after the lock, whatever section the desk thinks it is in: a kick without a wash is a miss.
  const errs = kicks.filter(k => k > Math.max(from, LEAD + 8 * bar) + 0.5).map(k => Math.min(...fires.map(f => Math.abs(f - k))))
  const mean = (key, a, b) => { const v = rows.filter(r => r.t >= a && r.t < b); return v.reduce((s, r) => s + r[key], 0) / v.length }
  const songRows = rows.filter(r => r.t > from && r.t < END)
  const start = b => LEAD + b * bar, stopped = rows.find(r => r.t > END && !r.present)
  return {rows, m: {
    'beat lock after first kick (s)': lock ? lock.t - kicks[0] : NaN,
    'right BPM shown after lock (%)': 100 * songRows.filter(r => Math.abs(r.bpm / BPM - 1) < 0.03).length / songRows.length,
    'kicks with a wash within 30 ms (%)': 100 * errs.filter(e => e <= 0.03).length / kicks.filter(k => k > LEAD + 8 * bar).length,
    'groove read as groove/drop (%)': 100 * songRows.filter(r => playing(r.t) === 'groove' && /groove|drop/.test(r.sec)).length / Math.max(1, songRows.filter(r => playing(r.t) === 'groove').length),
    'peak env, intro': mean('env', start(1), start(8)),
    'peak env, groove 1 (last 8 bars)': mean('env', start(24), start(32)),
    'peak env, breakdown (last 4 bars)': mean('env', start(36), start(40)),
    'peak env, drop (bars 2-10)': mean('env', start(50), start(58)),
    'peak env, silence (last 5 s)': mean('env', LEAD + SONG + TAIL - 5, 1e9),
    'music present before the song (%)': 100 * mean('present', 1, LEAD),
    'idle crawl starts after the song (s)': stopped ? stopped.t - END : NaN,
    'flight speed at the end (1 = full)': rows.at(-1).vel,
    'gain range in breakdown (dB)': (v => Math.max(...v) - Math.min(...v))(rows.filter(r => r.t > start(33) && r.t < start(40)).map(r => r.gain)),
    'gain in groove (dB)': mean('gain', start(24), start(32)),
  }}
}

if (one > 0) {
  const name = process.argv[one + 1], {rows, m} = run(wav(name === 'line' ? 'clean' : name), CASES[name][0])
  const changes = rows.filter((x, i) => !i || x.sec !== rows[i - 1].sec || playing(x.t) !== playing(rows[i - 1].t))
    .map(x => `${x.t.toFixed(2).padStart(7)}  ${playing(x.t).padEnd(10)} ${x.sec.padEnd(10)} ${x.env.toFixed(2)} ${x.gain.toFixed(1)}`)
  process.stdout.write(JSON.stringify({m, changes}))
} else {
  // Every case in its own process, all at once.
  const names = Object.keys(CASES), script = fileURLToPath(import.meta.url)
  const res = await Promise.all(names.map(async name => JSON.parse((await promisify(execFile)(process.execPath, [script, '--case', name, ...(at > 0 ? ['--src', SRC] : [])], {maxBuffer: 1e7})).stdout)))
  const R = Object.fromEntries(names.map((n, i) => [n, res[i].m]))
  const num = v => v == null ? 'never' : v.toFixed(2)
  console.log(`${path.relative(ROOT, SRC)}\n${''.padEnd(38)}${names.map(n => n.padStart(8)).join('')}`)
  for (const k of Object.keys(R.clean)) console.log(k.padEnd(38) + names.map(n => num(R[n][k]).padStart(8)).join(''))
  if (process.argv.includes('--sections')) names.forEach((n, i) => console.log(`\n${n}: time, playing, read as, peak env, gain\n${res[i].changes.join('\n')}`))
  if (at < 0) {
    let failed = 0
    const check = (name, cond, extra) => { if (!cond) failed++; console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : extra) }
    console.log()
    for (const n of names) {
      const m = R[n], skip = CASES[n][2], get = k => m[Object.keys(m).find(x => x.startsWith(k))]
      check(`${n}: locks within 4 s of the first kick and keeps the tempo`, get('beat lock') != null && get('beat lock') < 4 && get('right BPM') > 98, m)
      if (!skip.includes('wash')) check(`${n}: at least 95% of the kicks get a wash within 30 ms`, get('kicks with') >= 95, get('kicks with'))
      if (!skip.includes('envelope')) check(`${n}: the peak envelope opens in the drop and sinks in the breakdown`, get('peak env, drop') > 0.9 && get('peak env, breakdown') < get('peak env, drop') - 0.3, m)
      if (!skip.includes('pump')) check(`${n}: the gain does not pump in the breakdown (< 2 dB)`, get('gain range') < 2, get('gain range'))
      check(`${n}: room noise is silence: idle crawl before and after, no envelope`, get('music present') === 0 && get('idle crawl') < 3.5 && get('flight speed') < 0.12 && get('peak env, silence') < 0.02, m)
    }
    // Kicks without their lowest octave, as in a loud track with a rolling bass: a microphone must keep them all.
    for (const [source, want] of [['mic', 32], ['file', 0]]) {
      const engine = new AudioEngine({...DEFAULTS})
      engine.expect(source)
      for (let i = 0; i < 16 * 375; i++) engine.kicks.push(i / 375, (0.1 + 0.08 * ((i / 375 + 0.2) % 0.5 < 0.1)) ** 2, 0.2)
      check(`${source}: ${want ? 'every weak kick counts' : 'the same soft bass notes are not kicks'}`, engine.kicks.hits.length === want, engine.kicks.hits.length)
    }
    // The gate on its own: short runs that start in the middle of something.
    const share = (pcm, sr, seconds, from) => {
      const audio = new AudioEngine({...DEFAULTS}), state = {cam: {pos: [0, 0, 0], look: [0, 0], bank: 0, fov: 1}}
      let n = 0, live = 0, locked = null
      const I = createInspector({audio, state, stepFrame(dt) {
        const raw = audio.update(dt)
        if (++n > from * 60 && raw.feat && raw.feat.live) live++
        if (locked == null && raw.pulse && Math.abs(raw.pulse.bpm / BPM - 1) < 0.03) locked = n / 60
        return {raw, club: null, halo: 0, kick: 0, mood: {bands: []}}
      }})
      I.setAudio(pcm, sr, 'mic')
      I.step(seconds * 60)
      return {live: live / (seconds * 60 - from * 60), locked}
    }
    const {sr} = readWav(wav('mic')), room = (db, s) => micLike(new Float32Array(s * sr), sr, {noiseDb: db})
    for (const name of ['mic', 'far', 'noisy']) for (const from of [20, 21.3]) {
      const cut = readWav(wav(name)).pcm.slice(Math.round((LEAD + from * bar) * sr), Math.round((LEAD + (from + 8) * bar) * sr))
      const mid = share(cut, sr, 14, 2)
      check(`${name}: switched on in the middle of a song (bar ${from}): heard at once, tempo within 6 s`, mid.live > 0.8 && mid.locked != null && mid.locked < 6, mid)
    }
    const late = room(-60, 12); late.fill(0, 0, sr)
    const starting = share(late, sr, 12, 0)
    check('a microphone that starts with digital zeros: room noise stays silence', starting.live === 0, starting)
    const taps = room(-60, 20)
    for (let i = 5 * sr; i < taps.length; i += 3 * sr) for (let k = 0; k < 0.03 * sr; k++) taps[i + k] += 0.1 * Math.sin(k * 0.13) * Math.exp(-k / 400)
    const knock = share(taps, sr, 20, 0)
    check('single knocks in a quiet room are not music', knock.live === 0, knock)
    const fan = share(room(-42, 40), sr, 40, 30)
    check('a loud steady fan is learned as noise within 30 s', fan.live === 0, fan)
    if (failed) { console.error(`${failed} failed`); process.exit(1) }
    console.log('mic: all passed')
  }
}
