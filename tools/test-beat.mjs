
// Long-track beat lock test. Generates compressed, sidechained house with an intro and
// breakdowns, then checks Club lock time, lock stability, BPM readout and wash alignment.
// node tools/test-beat.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {AudioEngine} from '../src/audio.js'
import {createInspector} from '../src/inspect.js'
import {DEFAULTS} from '../src/config.js'
import {ClubDirector} from '../src/club.js'
import {MoodDirector} from '../src/features.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psy-beat-'))
const wav = path.join(dir, 'house126.wav')
const gen = path.join(dir, 'gen.mjs')
// The generator lives beside this test's fixtures in the repo when present; otherwise inline copy.
const repoGen = new URL('../tools/beat-gen.mjs', import.meta.url)
if (!fs.existsSync(repoGen)) {
  console.error('missing tools/beat-gen.mjs')
  process.exit(1)
}
const g = spawnSync(process.execPath, [repoGen.pathname, wav, '200', '126', 'house'], {encoding: 'utf8'})
if (g.status !== 0) { console.error(g.stderr); process.exit(1) }

function readWav(file) {
  const b = fs.readFileSync(file)
  const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24)
  let off = 12
  while (b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4)
  const frames = b.readUInt32LE(off + 4) / (2 * ch)
  const pcm = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let s = 0
    for (let c = 0; c < ch; c++) s += b.readInt16LE(off + 8 + (i * ch + c) * 2) / 32768
    pcm[i] = s / ch
  }
  return {pcm, sr}
}

const {pcm, sr} = readWav(wav)
const truth = JSON.parse(fs.readFileSync(wav.replace(/\.wav$/, '.json')))
const seconds = 200
const audio = new AudioEngine({...DEFAULTS}), club = new ClubDirector(), mood = new MoodDirector()
const state = {cam: {pos: [0, 0, 0], look: [0, 0], bank: 0, fov: 1}}
const rows = []
const I = createInspector({audio, state, stepFrame(dt) {
  const raw = audio.update(dt)
  const c = club.step(dt, {feat: raw.feat, kickAges: raw.kickAges, envPulse: raw.pulse, live: raw.drive, strobe: 0})
  rows.push({t: (rows.length + 1) / 60, wash: c.wash, bpm: c.bpm, sec: c.section, moodBpm: raw.bpm})
  return {raw, club: c, halo: 0, kick: 0, mood: mood.step(null, dt)}
}})
I.setAudio(pcm, sr)
I.step(Math.round(seconds * 60))

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, extra) }
  else console.log('ok  ', name, extra)
}
const firstLock = rows.find(r => r.bpm > 0)
const lockAfter = firstLock ? firstLock.t - truth.kicks[0] : Infinity
check('locks within 8 s of the first kick', lockAfter <= 8, lockAfter.toFixed(2) + ' s')
const after = rows.filter(r => firstLock && r.t >= firstLock.t)
const held = after.filter(r => r.bpm > 0).length / after.length
const correct = after.filter(r => r.bpm > 0 && Math.abs(r.bpm - truth.bpm) / truth.bpm < 0.03).length / after.length
check('lock never drops after it is acquired', held > 0.995, (held * 100).toFixed(1) + '% shown')
check('shown BPM stays within 3% of 126', correct > 0.98, (correct * 100).toFixed(1) + '%')
const moodAfter = after.filter(r => r.moodBpm > 0).length / after.length
check('Mood BPM readout stays up after lock', moodAfter > 0.95, (moodAfter * 100).toFixed(1) + '%')

const fires = []
for (let i = 1; i < rows.length; i++) if (rows[i].wash > 0.6 && rows[i - 1].wash <= 0.6) fires.push(rows[i].t)
const errs = []
for (const k of truth.kicks) {
  if (!firstLock || k < firstLock.t + 0.5) continue
  const row = rows[Math.min(rows.length - 1, Math.round(k * 60))]
  if (!['groove', 'drop', 'intro'].includes(row.sec)) continue
  let best = Infinity
  for (const f of fires) if (Math.abs(f - k) < Math.abs(best)) best = f - k
  errs.push(Math.abs(best))
}
errs.sort((a, b) => a - b)
const within = errs.filter(e => e <= 0.03).length / errs.length
const median = errs[errs.length >> 1]
check('kick washes land within 30 ms for at least 90% of kicks', within >= 0.9, (within * 100).toFixed(1) + '% median ' + (median * 1000).toFixed(1) + ' ms')

fs.rmSync(dir, {recursive: true, force: true})
if (failed) { console.error(failed + ' failed'); process.exit(1) }
console.log('beat: all passed')
