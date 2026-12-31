// node tools/test-club.mjs [--trace] — checks the Club style (src/club.js) without a browser:
// palette and wash maths, then the section detector on audio that runs through the real
// worklet, AudioEngine and FeatureEngine. Also run by tools/test-features.mjs.
import {CLUB, CLUB_SECTIONS, ClubDirector, KickTracker, washColors, washShape, strobeShape} from '../src/club.js'
import {SCHEMES, cleanCycle} from '../src/schemes.js'
import {PulseTracker} from '../src/pulse.js'
import {AudioEngine} from '../src/audio.js'
import {createInspector} from '../src/inspect.js'
import {DEFAULTS, sanitizeConfig, serializeConfig} from '../src/config.js'
import {MoodDirector, rgbHue} from '../src/features.js'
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
check('Club is the default style', DEFAULTS.reactivityStyle === 'club' && sanitizeConfig({version: 9}).reactivityStyle === 'club')
check('a saved Mood style, or an unknown one, means Club', ['mood', 'rave'].every(s => sanitizeConfig({version: 11, reactivityStyle: s}).reactivityStyle === 'club'))
check('Intensity and Club wash default to 0.5', DEFAULTS.clubIntensity === 0.5 && DEFAULTS.clubWash === 0.5)
check('an old save moves to the new wash default, unless it was tuned', sanitizeConfig({version: 11, clubWash: 1}).clubWash === 0.5
  && sanitizeConfig({version: 11, clubWash: 0.8}).clubWash === 0.8 && sanitizeConfig({version: 13, clubWash: 1}).clubWash === 1)
check('FPS cap: 60 by default, kept on this machine, not in presets', DEFAULTS.fpsCap === '60'
  && serializeConfig({...DEFAULTS, fpsCap: 'off'}, {local: true}).fpsCap === 'off' && !('fpsCap' in serializeConfig({...DEFAULTS, fpsCap: 'off'})))
check('drop strobe default is restrained', DEFAULTS.clubStrobe >= 0.15 && DEFAULTS.clubStrobe <= 0.25)

// ---- palette and wash maths ------------------------------------------------------------
const lab = c => { const h = rgbHue(c), l = Math.cbrt(luma(c.map(v => v ** 2.2))); return [l, h.chroma * Math.cos(h.hue * Math.PI / 180), h.chroma * Math.sin(h.hue * Math.PI / 180)] }
const apart = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]))
for (const p of SCHEMES) {
  const d = mean(p.dark.map(luma)), b = mean(p.bright.map(luma))
  check(`${p.id}: dark state is dim but not black, bright state clearly brighter`, p.dark.every(c => Math.max(...c) > 0.2) && d < 0.3 && b > d * 1.6, {d, b})
  // Top copper, bottom copper and vias side by side: never one flat colour.
  check(`${p.id}: at least two clearly different tones at once`, apart(p.bright[0], p.bright[2]) > 0.12 && apart(p.bright[0], p.bright[5]) > 0.05, [apart(p.bright[0], p.bright[2]), apart(p.bright[0], p.bright[5])])
}
{
  // Every scheme against every other: the average distance of the two main bright tones and the dark one.
  const near = []
  for (const a of SCHEMES) for (const b of SCHEMES) if (a.id < b.id) near.push([mean([[a.bright[0], b.bright[0]], [a.bright[2], b.bright[2]], [a.dark[1], b.dark[1]]].map(q => apart(...q))), a.id, b.id])
  near.sort((a, b) => a[0] - b[0])
  console.log(`     closest schemes: ${near.slice(0, 3).map(n => `${n[1]} / ${n[2]} ${n[0].toFixed(2)}`).join(', ')}`)
  check('all schemes are clearly different from each other, dark tones included', near[0][0] > 0.12, near[0])
}
check('there are at least 8 schemes; old palettes map to one', SCHEMES.length >= 8 && ['mood', 'club'].every(palette => sanitizeConfig({version: 12, palette}).palette === 'neon')
  && sanitizeConfig({version: 12, palette: 'ice'}).palette === 'ice' && sanitizeConfig({version: 13, palette: 'nope'}).palette === 'neon')
check('cycle settings: off, 16 bars and all schemes by default; saved with presets; never fewer than two', DEFAULTS.schemeCycle === 'off' && DEFAULTS.cycleBars === 16 && DEFAULTS.cycleSet.length === SCHEMES.length
  && serializeConfig(sanitizeConfig({version: 13, schemeCycle: 'on', cycleSet: ['acid', 'ice', 'x']})).cycleSet.join() === 'ice,acid' && cleanCycle(['ice']).length === SCHEMES.length)
check('Explode: an untouched old default moves to 0.2, a chosen value stays', DEFAULTS.mechExplode === 0.2 && sanitizeConfig({version: 12, mechExplode: 0.55}).mechExplode === 0.2 && sanitizeConfig({version: 12, mechExplode: 0.8}).mechExplode === 0.8)
const w0 = washColors(SCHEMES[0].dark, SCHEMES[0].bright, 0), w1 = washColors(SCHEMES[0].dark, SCHEMES[0].bright, 5)
check('wash 0 is the dark state, wash 1 the bright one (clamped)', w0[0][1] === SCHEMES[0].dark[0][1] && Math.abs(w1[0][1] - SCHEMES[0].bright[0][1]) < 1e-9)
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

// ---- pulse tracker and readout, on made-up packets ---------------------------------------
{
  // Loud-master house: the sub never leaves a gap (bass moves on every 16th), claps on 2 and 4,
  // and the off-beat hat is louder than anything on the beat.
  const parts = [
    {t0: 0, t1: 40, bpm: 138, on: true}, {t0: 40, t1: 62, bpm: 138, on: false}, {t0: 62, t1: 80, bpm: 138, on: true},
    {t0: 80, t1: 83, bpm: 0}, {t0: 83, t1: 95, bpm: 138, on: true}, {t0: 95, t1: 140, bpm: 122, on: true}, {t0: 140, t1: 152, bpm: 0}]
  const k = new KickTracker(), p = new PulseTracker(), d = new ClubDirector(), rows = []
  let seed = 7, i = 0, live = 0
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const hit = (x, P, tau) => { const a = ((x % P) + P) % P; return Math.exp(-a / tau) }
  for (let f = 1; f <= 152 * 60; f++) {
    const now = f / 60
    for (; i * 0.00267 < now; i++) {
      const t = i * 0.00267, s = parts.find(q => t < q.t1) || parts.at(-1), x = t - s.t0, P = 60 / s.bpm, n = () => 0.7 + 0.6 * rnd()
      if (!s.bpm) { k.push(t, 0, 0); p.push(t, 0, 0, 0); continue }
      const sub = s.on ? 0.05 * hit(x, P, 0.12) + 0.04 * (0.4 + 0.6 * hit(x, P / 4, 0.06)) : 0.0006 * n()
      const mid = s.on ? 0.02 * hit(x - P, 2 * P, 0.05) + 0.01 * hit(x, P, 0.02) + 0.004 : 0.004
      const high = s.on ? 0.002 * hit(x - P / 2, P, 0.03) + 0.0008 * hit(x, P, 0.02) + 1e-5 : 1e-5
      k.push(t, sub * n(), 0.3); p.push(t, sub * n(), mid * n(), high * n())
    }
    const s = parts.find(q => now < q.t1) || parts.at(-1)
    live += ((s.bpm ? 1 : 0) - live) * (1 - Math.exp(-1 / 60 / (s.bpm ? 0.4 : 0.9)))
    const c = d.step(1 / 60, {feat: {aDb: -15, highDb: -40, rmsDb: -12}, kickAges: k.take(now).map(h => ({age: now - h.t, s: h.s})), envPulse: p.read(now), live, strobe: 0})
    const b = s.bpm ? (now - s.t0) * s.bpm / 60 : 0
    rows.push({t: now, bpm: c.bpm, coast: c.coasting, wash: c.wash, off: (b - Math.round(b)) * (s.bpm ? 60 / s.bpm : 0)})
  }
  const span = (a, b) => rows.filter(r => r.t > a && r.t <= b), first = rows.find(r => r.bpm > 0)
  const flips = (list, key) => list.slice(1).filter((r, j) => key(r) !== key(list[j])).length
  check('busy bass: locks within 8 s, on the right tempo', first && first.t < 8 && Math.abs(first.bpm - 138) < 1, first)
  check('busy bass: the readout holds one number through groove, break and a 3 s pause', flips(span(8, 95), r => Math.round(r.bpm)) === 0 && span(8, 95).every(r => Math.abs(r.bpm - 138) < 1),
    [...new Set(span(8, 95).map(r => Math.round(r.bpm)))])
  check('coast comes on once in the break and goes off once after it', flips(span(8, 80), r => r.coast) === 2 && !span(8, 40).some(r => r.coast) && span(50, 62).every(r => r.coast) && !span(68, 80).some(r => r.coast), flips(span(8, 80), r => r.coast))
  const fires = span(12, 40).filter((r, j, l) => j && r.wash > 0.6 && l[j - 1].wash <= 0.6)
  check('washes sit on the kick, not on the louder off-beat hat', fires.length > 55 && fires.filter(r => Math.abs(r.off) < 0.03).length > 0.95 * fires.length, {n: fires.length, off: fires.slice(0, 5).map(r => r.off)})
  const moved = rows.find(r => r.t > 95 && Math.abs(r.bpm - 122) < 1)
  check('a new song at another tempo takes over within 20 s, in one step', moved && moved.t < 115 && flips(span(95, 140), r => Math.round(r.bpm)) === 1, moved)
  check('a real stop clears the readout', rows.at(-1).bpm === 0, rows.at(-1))
}

// ---- end to end ------------------------------------------------------------------------
const SR = 48000
/** Real audio path at 60 Hz. Returns one row per frame. */
function play(events, seconds, opts = {}) {
  const audio = new AudioEngine({...DEFAULTS}), club = new ClubDirector(), mood = new MoodDirector()
  const state = {cam: {pos: [0, 0, 0], look: [0, 0], bank: 0, fov: 1}}, rows = []
  const I = createInspector({audio, state, stepFrame(dt) {
    const raw = audio.update(dt)
    const c = club.step(dt, {feat: raw.feat, kickAges: raw.kickAges, envPulse: raw.pulse, live: raw.drive, ...opts})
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
    for (const r of rows) if (Math.round(r.t * 60) % 12 === 0) console.log(r.t.toFixed(2), r.section.padEnd(9), 'wash', r.wash.toFixed(2), 'gain', r.gain.toFixed(2), 'aDb', r.aDb.toFixed(1), 'cen', Math.round(r.cen), 'bpm', r.bpm.toFixed(1), r.scheme)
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
  const {rows, S, P, drop} = checkArrangement('128 BPM house', SET, {strobe: 0, cycle: SCHEMES})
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
  check('cycle: groove, breakdown and build keep the scheme, the drop brings the next', at(rows, 3).scheme === 'neon' && at(rows, S.blackout.t1 - 0.05).scheme === 'neon' && at(rows, S.drop.t0 + 0.05).scheme === SCHEMES[1].id)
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
  // The first 2 s still hold some of the resting light from before the music.
  const settled = calm.slice(Math.ceil(calm.length / 8)).map(r => r.gain)
  check('calm music stays dim', Math.max(...settled) < 1.1, Math.max(...settled))
}
{
  const d = new ClubDirector(), feat = {aDb: -45, centroid: 800}
  const run = (s, live) => { let o; const g = []; for (let i = 0; i < s * 60; i++) { o = d.step(1 / 60, {live, feat}); g.push(o.gain) } return g }
  const open = run(3, 0), quiet = run(4, 0.3), gap = run(1.8, 0), rest = run(8, 0)
  check('no sound: a steady resting light, from the first second', Math.max(...open.slice(60)) - Math.min(...open.slice(60)) < 0.02 && open.at(-1) > 1.2, [open[60], open.at(-1)])
  check('a short silent gap does not light up, a long one does, slowly', Math.max(...gap) < quiet.at(-1) + 0.02 && rest.at(-1) > 1.2
    && Math.max(...rest.map((g, i) => i ? g - rest[i - 1] : 0)) < 0.03, {quiet: quiet.at(-1), gap: Math.max(...gap), rest: rest.at(-1)})
}
{
  // A long steady groove at 128 BPM, with a pick by hand on the way.
  const run = (opts, pickAt, seconds = 62) => {
    const d = new ClubDirector(), feat = {aDb: -20, centroid: 1500}, P = 60 / 128, turns = []
    let next = 0, prev = null, was = null, jump = 0
    for (let i = 0; i < 60 * seconds; i++) {
      const t = (i + 1) / 60, ages = []
      if (t >= next) { ages.push(t - next); next += P }
      if (pickAt && Math.abs(t - pickAt) < 1 / 120) d.show(SCHEMES[5])
      const s = d.step(1 / 60, {feat, kickAges: ages, live: 1, scheme: SCHEMES[2], ...opts})
      if (prev && s.scheme !== prev) turns.push([t / P, s.scheme])
      if (was) jump = Math.max(jump, ...d.bright.flatMap((c, r) => c.map((v, k) => Math.abs(v - was[r][k]))))
      was = d.bright.map(c => [...c]); prev = s.scheme
    }
    return {turns, jump, d}
  }
  const list = [SCHEMES[2], SCHEMES[4], SCHEMES[7]]
  check('without the cycle a scheme stays', run({}).turns.length === 0)
  const c = run({cycle: list, cycleBars: 16}), b = c.turns.map(x => x[0])
  check('cycle: the next scheme of the list every 16 bars', c.turns.length === 2 && c.turns[0][1] === 'acid' && c.turns[1][1] === 'ultraviolet' && Math.abs(b[1] - b[0] - 64) < 1.1, c.turns)
  check('cycle: the number of bars is a knob', run({cycle: list, cycleBars: 8}).turns.length === 4)
  check('cycle: a smooth crossfade, no colour jumps', c.jump < 0.03, c.jump)
  const hand = run({cycle: list, cycleBars: 16}, 10)
  check('a scheme picked by hand fades in, stays its 16 bars, then the cycle goes on', hand.turns[0][1] === 'gerber' && hand.turns[1][1] === 'ice' && Math.abs(hand.turns[1][0] - hand.turns[0][0] - 64) < 2 && hand.jump < 0.05, hand.turns)
  check('the scheme on screen ends up exactly as designed', hand.d.scheme.bright.every((x, r) => x.every((v, k) => Math.abs(v - hand.d.bright[r][k]) < 1e-9)))
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nclub: all passed')
