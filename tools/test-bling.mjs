// node tools/test-bling.mjs: the peak envelope and effect levels of src/bling.js, and its knobs.
// No browser, a second or so. Also run by tools/test-features.mjs.
import {BlingDirector, BLING, blingAmounts} from '../src/bling.js'
import {DEFAULTS, ALL_KNOBS, KNOB_GROUPS, sanitizeConfig, serializeConfig} from '../src/config.js'
import {chainPaths} from '../src/worlds/curves.js'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)) }
  else console.log('ok  ', name)
}

/** parts: [{s, db, section, lift, live}]. Returns one row per frame at 60 Hz, with a kick every 0.47 s. */
function play(parts, cfg = DEFAULTS) {
  const d = new BlingDirector(), rows = []
  let t = 0
  for (const p of parts) for (let i = 0, n = Math.round(p.s * 60); i < n; i++) {
    t += 1 / 60
    const live = p.live ?? 1, kick = t % 0.47 < 1 / 60 && live > 0
    const s = d.step(1 / 60, {
      feat: live ? {live: true, aDb: p.db, rmsDb: p.db} : null, live, cfg, kickAges: kick ? [{age: 0.005, s: 1}] : [],
      club: p.section ? {section: p.section, lift: p.section === 'build' ? i / n : 0} : null,
      high: live * (t % 0.235 < 0.04 ? 0.9 : 0.15),
    })
    rows.push({t, part: p, env: s.env, signals: s.signals, glitter: s.glitter, fog: s.fog, blur: s.blur, streaks: s.streaks, amp: Math.max(...s.amp), amps: [...s.amp], salts: [...s.salt]})
  }
  return rows
}
const end = (rows, part) => rows.filter(r => r.part === part).at(-1)

// ---- knobs -----------------------------------------------------------------------------
const group = KNOB_GROUPS.find(g => g.id === 'bling')
check('Bling is a panel group with an overall slider and one per effect', group && ['bling', 'blingSignals', 'blingGlitter', 'blingStreaks', 'blingFog', 'blingBlur'].every(k => group.knobs.some(x => x.key === k)))
check('there is no second intensity setting', !('intensity' in DEFAULTS) && !ALL_KNOBS.some(k => k.key === 'intensity') && !('intensity' in serializeConfig(DEFAULTS)))
check('an old intensity (v5, v11) does not reach the Intensity slider', [5, 11].every(version => sanitizeConfig({version, intensity: 0.95}).clubIntensity === 0.5))
{
  // Version 12 was used by two branches: tell their saves apart.
  const bling = sanitizeConfig({version: 12, intensity: 0.8, clubWash: 1}), club = sanitizeConfig({version: 12, clubIntensity: 0.3, clubWash: 1})
  check('a v12 save of the Bling branch: intensity moves to the slider, the old wash default to the new', bling.clubIntensity === 0.8 && bling.clubWash === 0.5, bling)
  check('a v12 save of the Club branch keeps its Intensity and a wash set to 1', club.clubIntensity === 0.3 && club.clubWash === 1, club)
}
const none = o => Object.values(o).every(v => v === 0)
{
  const levels = (cfg, fxIntensity) => ({...new BlingDirector().step(1 / 60, {cfg, fxIntensity}).amounts})
  const one = levels(DEFAULTS, 1), two = levels(DEFAULTS, 2)
  check('Bling 0 or Intensity 0 switches every effect off', none(blingAmounts({...DEFAULTS, bling: 0})) && none(levels(DEFAULTS, 0)))
  check('the shared fxIntensity scales every effect, 1 = as the knobs say', Object.keys(one).length === 5 && one.fog === DEFAULTS.blingFog && Object.keys(one).every(k => two[k] === 2 * one[k]))
}

// ---- Club: sections --------------------------------------------------------------------
{
  const intro = {s: 14, db: -21, section: 'intro'}, groove = {s: 14, db: -18, section: 'groove'}, brk = {s: 10, db: -25, section: 'breakdown'}
  const build = {s: 10, db: -20, section: 'build'}, black = {s: 0.5, db: -45, section: 'blackout'}, drop = {s: 14, db: -14, section: 'drop'}, out = {s: 6, db: -80, live: 0}
  const rows = play([intro, groove, brk, build, black, drop, out]), e = p => end(rows, p).env
  console.log('     club envelope:', [intro, groove, brk, build, black, drop, out].map(p => `${p.section || 'silence'} ${e(p).toFixed(2)}`).join('  '))
  check('intro stays small', e(intro) < 0.2, e(intro))
  check('groove is in between, breakdown low again', e(groove) > 0.3 && e(groove) < 0.7 && e(brk) < 0.25, [e(groove), e(brk)])
  check('build grows, but only the drop is full', e(build) > 0.5 && e(build) < 0.9 && e(drop) > 0.97, [e(build), e(drop)])
  check('nothing before the drop passes 0.9', Math.max(...rows.filter(r => r.part !== drop && r.part !== out).map(r => r.env)) < 0.9)
  check('the drop opens within a beat or two', rows.find(r => r.part === drop && r.env > 0.85).t - rows.find(r => r.part === drop).t < 1)
  const step = Math.max(...rows.slice(1).map((r, i) => Math.abs(r.env - rows[i].env)))
  check('no flicker: at most 6% change per frame', step < 0.06, step)
  const last = end(rows, out)
  check('silence takes everything to nothing', last.env < 0.01 && last.fog < 0.01 && last.signals < 0.01 && last.glitter < 0.01 && last.amp < 0.01, last)
  check('fog is thickest in the breakdown', end(rows, brk).fog > end(rows, drop).fog && end(rows, brk).fog > 3 * end(rows, intro).fog, [end(rows, intro).fog, end(rows, brk).fog, end(rows, drop).fog])
  check('streaks belong to the peak', end(rows, drop).streaks > 0.6 && end(rows, groove).streaks < 0.35 * end(rows, drop).streaks)
  // A slot is only reused when its pulse has faded, so signals never jump.
  let cut = 0
  rows.slice(1).forEach((r, i) => r.salts.forEach((v, k) => { if (v !== rows[i].salts[k]) cut = Math.max(cut, rows[i].amps[k]) }))
  check('no signal is cut off by the next one', cut < 0.12, cut)
}

// ---- Club: a drop without a build --------------------------------------------------------
{
  const groove = {s: 10, db: -18, section: 'groove'}, brk = {s: 4, db: -22, section: 'breakdown'}
  const stray = {s: 1.5, db: -15, section: 'drop'}, after = {s: 4, db: -22, section: 'breakdown'}, real = {s: 8, db: -14, section: 'drop'}
  const rows = play([groove, brk, stray, after, real])
  const top = Math.max(...rows.filter(r => r.part === stray).map(r => r.env))
  check('a short fill in a breakdown stays near half', top < 0.6, top)
  check('a lasting drop without a build still becomes full', end(rows, real).env > 0.95, end(rows, real).env)
}

// ---- Club: a song without a drop --------------------------------------------------------
{
  const intro = {s: 6, db: -22, section: 'intro'}, first = {s: 12, db: -14, section: 'groove'}, long = {s: 36, db: -14, section: 'groove'}
  const rows = play([intro, first, long]), a = end(rows, first), b = end(rows, long)
  check('a long loud groove without a drop becomes the peak: every effect shows', a.env < 0.7 && b.env > 0.85 && b.env < 0.95 && b.streaks > 0.6 && b.fog > 0.5 && b.blur > 0.7, [a.env, b.env, b.streaks, b.fog, b.blur])
  const drop = {s: 16, db: -14, section: 'drop'}, tail = {s: 30, db: -14.3, section: 'groove'}
  check('right after a drop the groove stays below it', end(play([intro, first, drop, tail]), tail).env < 0.7)
}

// ---- Mood: loudness only ---------------------------------------------------------------
{
  const quiet = {s: 20, db: -28}, loud = {s: 12, db: -14}, dip = {s: 10, db: -26}, again = {s: 8, db: -14.5}
  const rows = play([quiet, loud, dip, again]), e = p => end(rows, p).env
  console.log('     mood envelope:', [quiet, loud, dip, again].map(p => `${p.db} dB ${e(p).toFixed(2)}`).join('  '))
  check('Mood: a quiet start stays below half, the loud part is full', e(quiet) < 0.5 && e(loud) > 0.95, [e(quiet), e(loud)])
  check('Mood: a quiet passage falls back and the return is full again', e(dip) < 0.3 && e(again) > 0.9, [e(dip), e(again)])
  const soft = play([{s: 20, db: -48}, {s: 12, db: -34}])
  check('the envelope follows the song, not the volume knob', Math.abs(soft.at(-1).env - e(loud)) < 0.02, soft.at(-1).env)
  const flat = play([{s: 5, db: -18}, {s: BLING.settle, db: -18}])
  check('an evenly loud song starts small and gets there in the end', flat[299].env < 0.35 && flat.at(-1).env > 0.95, [flat[299].env, flat.at(-1).env])
  const off = play([quiet, loud], {...DEFAULTS, bling: 0})
  check('Bling 0: all levels are exactly 0', off.every(r => r.signals === 0 && r.glitter === 0 && r.streaks === 0 && r.fog === 0 && r.blur === 0 && r.amp === 0))
}

// ---- paths -----------------------------------------------------------------------------
{
  const seg = (x0, y0, x1, y1) => [x0, y0, 0, x1, y1, 0, 0, 0, 0, 0]
  const p = [...chainPaths(new Float32Array([...seg(0, 0, 3, 0), ...seg(3, 0, 3, 4), ...seg(9, 9, 9, 10)]))]
  check('joined segments share one running distance, a new line starts at 0', p.join() === '0,3,3,7,0,1', p)
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nbling: all passed')
