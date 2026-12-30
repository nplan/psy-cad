// node tools/test-club.mjs [--trace] — checks the Club style (src/club.js) without a browser:
// palette and wash maths, then the section detector on audio that runs through the real
// worklet, AudioEngine and FeatureEngine. Also run by tools/test-features.mjs.
import {CLUB, CLUB_PAIRS, CLUB_SECTIONS, BREAKDOWN_PAIR, ClubDirector, KickTracker, washColors, washShape, strobeShape} from '../src/club.js'
import {AudioEngine} from '../src/audio.js'
import {createInspector} from '../src/inspect.js'
import {DEFAULTS, sanitizeConfig, serializeConfig} from '../src/config.js'
import {MoodDirector} from '../src/features.js'
import {clubEvents, styleEvents, renderEvents} from './test-synth.mjs'

const TRACE = process.argv.includes('--trace')
let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)) }
  else console.log('ok  ', name)
}
const luma = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length

// ---- config ----------------------------------------------------------------------------
check('Mood is the default style', DEFAULTS.reactivityStyle === 'mood' && sanitizeConfig({version: 9}).reactivityStyle === 'mood')
check('style survives a save and load', sanitizeConfig(JSON.parse(JSON.stringify(serializeConfig({...DEFAULTS, reactivityStyle: 'club'})))).reactivityStyle === 'club')
check('unknown style falls back to Mood', sanitizeConfig({reactivityStyle: 'rave'}).reactivityStyle === 'mood')
check('drop strobe default is restrained', DEFAULTS.clubStrobe >= 0.15 && DEFAULTS.clubStrobe <= 0.25)

// ---- palette and wash maths ------------------------------------------------------------
check('first pair is navy / cyan', CLUB_PAIRS[0].id === 'navy-cyan' && CLUB_PAIRS[0].dark[0][2] > 2 * CLUB_PAIRS[0].dark[0][0]
  && CLUB_PAIRS[0].bright[0][1] > 0.7 && CLUB_PAIRS[0].bright[0][2] > 0.7 && CLUB_PAIRS[0].bright[0][0] < 0.4, CLUB_PAIRS[0])
for (const p of [...CLUB_PAIRS, BREAKDOWN_PAIR]) {
  const d = mean(p.dark.map(luma)), b = mean(p.bright.map(luma))
  check(`${p.id}: dark state is dim but not black, bright state clearly brighter`, p.dark.every(c => Math.max(...c) > 0.2) && b > d * 1.6, {d, b})
}
check('navy dark state has a dim red practical', CLUB_PAIRS[0].dark[5][0] > 2 * CLUB_PAIRS[0].dark[5][2], CLUB_PAIRS[0].dark[5])
const w0 = washColors(CLUB_PAIRS[0].dark, CLUB_PAIRS[0].bright, 0), w1 = washColors(CLUB_PAIRS[0].dark, CLUB_PAIRS[0].bright, 5)
check('wash 0 is the dark state, wash 1 the bright one (clamped)', w0[0][1] === CLUB_PAIRS[0].dark[0][1] && Math.abs(w1[0][1] - CLUB_PAIRS[0].bright[0][1]) < 1e-9)
check('wash shape: lit on the kick, dark before the next', washShape(0, 0.47) === 1 && washShape(0.1, 0.47) === 1 && washShape(0.33, 0.47) < 0.03, washShape(0.33, 0.47))
let peakStrobe = 0
for (let b = 0; b < 4; b += 0.01) peakStrobe = Math.max(peakStrobe, strobeShape(b, 0.2))
check('strobe never exceeds its knob, and 0 is off', peakStrobe <= 0.2 && strobeShape(0, 0) === 0, peakStrobe)

// ---- kick tracker ----------------------------------------------------------------------
{
  const k = new KickTracker()
  for (let i = 0; i < 1500; i++) {
    const t = i * 0.00267, a = t < 0.2 ? 9 : (t - 0.2) % 0.5, b = t < 0.2 ? 9 : (t + 0.05) % 0.5
    k.push(t, (0.4 * Math.exp(-a / 0.05)) ** 2 + (0.12 * Math.exp(-b / 0.08)) ** 2, 0.1)
  }
  check('kick tracker: one hit per kick, off-beat bass ignored', k.hits.length === 8, k.hits)
  check('take() hands out each kick once, on the listener clock', k.take(1.1).length === 2 && k.take(1.1).length === 0 && k.take(1.75).length === 2)
}

// ---- end to end ------------------------------------------------------------------------
const SR = 48000
/** Real audio path at 60 Hz. Returns one row per frame. */
function play(events, seconds, opts = {}) {
  const audio = new AudioEngine({...DEFAULTS}), club = new ClubDirector(), mood = new MoodDirector()
  const state = {cam: {pos: [0, 0, 0], look: [0, 0], bank: 0, fov: 1}}, rows = []
  const I = createInspector({audio, state, stepFrame(dt) {
    const raw = audio.update(dt)
    const c = club.step(dt, {feat: raw.feat, kickAges: raw.kickAges, live: raw.drive, ...opts})
    rows.push({t: (rows.length + 1) / 60, ...c, colors: c.colors.map(x => [...x]), kicks: raw.kickAges.length,
      aDb: raw.feat && raw.feat.aDb, cen: raw.feat && raw.feat.centroid})
    return {raw, club: c, halo: 0, kick: 0, mood: mood.step(null, dt)}
  }})
  I.setAudio(renderEvents(events, SR, seconds).samples.map(x => Math.max(-1, Math.min(1, x))), SR)
  I.step(Math.round(seconds * 60))
  return rows
}
const at = (rows, t) => rows[Math.min(rows.length, Math.round(t * 60)) - 1]
const span = (rows, a, b) => rows.filter(r => r.t > a && r.t <= b)
const changes = rows => rows.filter((r, i) => !i || r.section !== rows[i - 1].section).map(r => `${r.section}@${r.t.toFixed(2)}`)

function checkArrangement(label, set, opts) {
  const {events, sections} = clubEvents(set), S = Object.fromEntries(sections.map(s => [s.name, s]))
  const rows = play(events, set.seconds, opts), P = 60 / set.bpm
  const list = changes(rows)
  if (TRACE) {
    console.log(label, JSON.stringify(sections.map(s => [s.name, +s.t0.toFixed(2)])))
    for (const r of rows) if (Math.round(r.t * 60) % 12 === 0) console.log(r.t.toFixed(2), r.section.padEnd(9), 'wash', r.wash.toFixed(2), 'gain', r.gain.toFixed(2), 'aDb', r.aDb.toFixed(1), 'cen', Math.round(r.cen), 'bpm', r.bpm.toFixed(1), r.pair)
  }
  console.log(`     ${label}: ${list.join(' ')}`)
  check(`${label}: sections in order`, list.map(x => x.split('@')[0]).join() === CLUB_SECTIONS.join(), list)
  check(`${label}: breakdown within 1 s`, at(rows, S.breakdown.t0 + 1).section === 'breakdown')
  check(`${label}: no build before the riser`, !span(rows, 0, S.build.t0).some(r => r.section === 'build'))
  check(`${label}: build found before its second half ends`, at(rows, S.build.t0 + 0.8 * (S.build.t1 - S.build.t0)).section === 'build')
  check(`${label}: blackout before the drop`, at(rows, S.blackout.t1 - 0.05).section === 'blackout')
  check(`${label}: drop on beat 1 (within 50 ms)`, at(rows, S.drop.t0 + 0.05).section === 'drop')
  check(`${label}: tempo from kicks within 1%`, Math.abs(rows.at(-1).bpm / set.bpm - 1) < 0.01, rows.at(-1).bpm)
  const drop = span(rows, S.drop.t0, S.drop.t1), fires = drop.filter(r => r.kicks).length
  check(`${label}: every drop kick is seen`, Math.abs(fires - Math.ceil((S.drop.t1 - S.drop.t0) / P - 1e-6)) <= 1, fires)
  return {rows, S, P, drop}
}

const SET = {tonic: 9, mode: 'minor', bpm: 128, energy: 0.85, seconds: 16}
{
  const {rows, S, P, drop} = checkArrangement('128 BPM house', SET, {strobe: 0})
  const lit = [], dark = []
  for (let n = 1; S.drop.t0 + (n + 1) * P < 16; n++) { lit.push(at(rows, S.drop.t0 + n * P + 0.06).wash); dark.push(at(rows, S.drop.t0 + (n + 0.8) * P).wash) }
  check('drop wash is near-binary (> 0.95 lit, 0.05 to 0.15 dark)', Math.min(...lit) > 0.95 && Math.max(...dark) < 0.15 && Math.min(...dark) >= 0.05, {lit, dark})
  check('wash never falls to zero in any section', rows.every(r => r.wash >= CLUB.floor - 1e-6), Math.min(...rows.map(r => r.wash)))
  const g = x => mean(span(rows, x.t0 + 1, x.t1).map(r => r.gain))
  const ratio = g(S.breakdown) / Math.max(...drop.map(r => r.gain))
  check('breakdown light is 15-25% of the drop peak', ratio > 0.15 && ratio < 0.25, ratio)
  check('build lifts gain and haze', at(rows, S.build.t1 - 0.1).gain > 1.8 * at(rows, S.build.t0).gain && at(rows, S.build.t1 - 0.1).haze > 2 * at(rows, S.build.t0).haze)
  const lift = rows.filter(r => r.section === 'build').map(r => r.gain)
  check('build never gets darker', lift.slice(1).every((g, i) => g >= lift[i] - 1e-3), Math.min(...lift.slice(1).map((g, i) => g - lift[i])))
  check('blackout is the darkest moment but not zero', at(rows, S.blackout.t1 - 0.05).gain < 0.15 && at(rows, S.blackout.t1 - 0.05).gain > 0.02, at(rows, S.blackout.t1 - 0.05).gain)
  check('groove plays navy / cyan, breakdown blue, drop the next pair', at(rows, 3).pair === 'navy-cyan' && at(rows, S.breakdown.t1 - 0.1).pair === 'blue-wash' && at(rows, S.drop.t0 + 1).pair === CLUB_PAIRS[1].id)
  let flips = 0
  for (let i = 1; i < drop.length; i++) if (drop[i].wash > 0.5 && drop[i - 1].wash <= 0.5) flips++
  check('whole-scene flips stay at or below 3 per second', flips / (S.drop.t1 - S.drop.t0) <= 3, flips)
}
checkArrangement('124 BPM major, longer', {tonic: 0, mode: 'major', bpm: 124, energy: 0.6, seconds: 31})
{
  const {events} = clubEvents(SET)
  const strobed = play(events, 16, {strobe: 1}), soft = play(events, 16, {strobe: 1, reduced: true})
  check('strobe only fires in drops', strobed.some(r => r.strobe > 0.5) && strobed.every(r => !r.strobe || r.section === 'drop'))
  check('reduced motion: no strobe', soft.every(r => r.strobe === 0))
  const jump = rows => Math.max(...rows.slice(1).map((r, i) => Math.abs(r.wash - rows[i].wash)))
  check('reduced motion: soft wash (small steps, no full flips)', jump(soft) < 0.08 && jump(strobed) > 0.5, {soft: jump(soft), full: jump(strobed)})
}
{
  const calm = play(styleEvents({tonic: 9, mode: 'minor', bpm: 92, energy: 0.2, seconds: 16}), 16)
  console.log(`     calm minor: ${changes(calm).join(' ')}`)
  check('calm music never drops or builds', calm.every(r => ['intro', 'breakdown', 'groove'].includes(r.section)), changes(calm))
  check('calm music stays dim', Math.max(...calm.map(r => r.gain)) < 1.1, Math.max(...calm.map(r => r.gain)))
}
{
  // A long steady groove: pair changes on the phrase, never in between.
  const d = new ClubDirector(), feat = {aDb: -20, centroid: 1500}, P = 60 / 128, turns = []
  let next = 0, prev = null
  for (let i = 0; i < 60 * 62; i++) {
    const t = (i + 1) / 60, ages = []
    if (t >= next) { ages.push(t - next); next += P }
    const s = d.step(1 / 60, {feat, kickAges: ages, live: 1})
    if (prev && s.pair !== prev) turns.push(t / P)
    prev = s.pair
  }
  check(`palette pair changes every ${CLUB.phraseBeats / 4} bars in a steady groove`, turns.length === 2 && Math.abs(turns[1] - turns[0] - CLUB.phraseBeats) < 0.2, turns)
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nclub: all passed')
