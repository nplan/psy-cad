// node tools/test-features.mjs — checks the music feature, mood and joyful-arc colour maths
// in src/features.js without a browser, then the Club style (tools/test-club.mjs).
import './test-club.mjs'
import './test-flight.mjs'
import './test-pace.mjs'
import './test-explode.mjs'
import './test-bling.mjs'
import './test-chip.mjs'
import './test-stage.mjs'
import {
  aWeightDb, kWeightedLoudness, magnitudeSpectrum, FeatureEngine, estimateKey, linearMood,
  moodTargetHue, moodTargetUnit, MoodDirector, moodColors, arcColor, rgbHue, AREnv, Spring,
  RunningPercentile, ARC_LO, ARC_HI, oklchToRgbF, rangeHue, modeScore, foldTempo,
} from '../src/features.js'
import {renderSection, renderStyle} from './test-synth.mjs'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)) }
  else console.log('ok  ', name)
}
const sine = (sr, f, s, amp = 1) => Float32Array.from({length: Math.floor(sr * s)}, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr))
const sr = 48000, N = 4096

// Loudness weighting
check('A-weight at 1 kHz is 0 dB', Math.abs(aWeightDb(1000)) < 0.05, aWeightDb(1000))
check('A-weight ducks 100 Hz by ~19 dB', aWeightDb(100) < -15 && aWeightDb(100) > -23, aWeightDb(100))
const l1k = kWeightedLoudness(sine(sr, 1000, 1), sr), l30 = kWeightedLoudness(sine(sr, 30, 1), sr)
check('K-weight: 1 kHz sine near -3 LUFS, 30 Hz ducked', l1k > -8 && l1k < -1 && l30 < l1k - 6, {l1k, l30})

// Live engine on 4096-point frames
function runEngine(samples, opts = {}) {
  const eng = new FeatureEngine(sr, N)
  let out = null, t = 0
  const hop = 800 // ~60 fps
  for (let i = 0; i + N <= samples.length; i += hop) {
    const win = samples.subarray(i, i + N)
    out = eng.push(magnitudeSpectrum(win, N), win, t, hop / sr, opts)
    t += hop / sr
  }
  return out
}
const bass = runEngine(sine(sr, 120, 1)), air = runEngine(sine(sr, 3000, 1))
check('centroid tracks brightness', air.centroid > 2000 && bass.centroid < 400, {bass: bass.centroid, air: air.centroid})
const quiet = runEngine(sine(sr, 1000, 1, 0.05)), loud = runEngine(sine(sr, 1000, 1, 0.5))
check('A-weighted level follows gain (+20 dB)', Math.abs((loud.aDb - quiet.aDb) - 20) < 1.5, {q: quiet.aDb, l: loud.aDb})
const lowTone = runEngine(sine(sr, 80, 1, 0.5))
check('A-weighted level ducks an 80 Hz tone vs 1 kHz', lowTone.aDb < loud.aDb - 15, {low: lowTone.aDb, mid: loud.aDb})

const major = renderSection('major', sr, 6), minor = renderSection('minor', sr, 6)
const fMaj = runEngine(major.samples, {bpm: 108, onsetDensity: 3.6})
const fMin = runEngine(minor.samples, {bpm: 108, onsetDensity: 3.6})
check('major section reads A major', fMaj.key.name === 'A' && fMaj.key.mode === 'major', fMaj.key)
check('minor section reads A minor', fMin.key.name === 'A' && fMin.key.mode === 'minor', fMin.key)
check('valence lower in the minor section', fMin.valence < fMaj.valence - 0.15, {maj: fMaj.valence, min: fMin.valence})
check('8 band levels are normalized', fMaj.bands.length === 8 && Array.from(fMaj.bands).every(v => v >= 0 && v <= 1))

const calm = {loudN: 0.2, centroidN: 0.45, onsetN: 0.15, tempoN: 0.25, mode: 1, clarityN: 0.8, flatness: 0.08, fluxN: 0.12}
const intense = {loudN: 0.9, centroidN: 0.6, onsetN: 0.92, tempoN: 0.9, mode: 0, clarityN: 0.2, flatness: 0.55, fluxN: 0.85}
check('linear mood orders calm-major vs intense-minor', linearMood(calm).valence > linearMood(intense).valence + 0.3 && linearMood(intense).arousal > linearMood(calm).arousal + 0.4)

// ---- Keys, modes and energy on clearly different synthetic styles ---------------------
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const kname = k => NAMES[k.tonic] + (k.mode === 'minor' ? 'm' : '')
const STYLES = [
  {name: 'calm A minor',      tonic: 9, mode: 'minor', bpm: 72,  energy: 0.15},
  {name: 'energetic C major', tonic: 0, mode: 'major', bpm: 132, energy: 0.9},
  {name: 'bright D major',    tonic: 2, mode: 'major', bpm: 124, energy: 0.8},
  {name: 'dark F# minor',     tonic: 6, mode: 'minor', bpm: 84,  energy: 0.3},
]
const HOP = 800
/** Engine (+ optional shared director) over one style; returns last features + director state. */
function playStyle(st, {eng = new FeatureEngine(sr, N), md = new MoodDirector(), seconds = 20, t0 = 0, range = 1, trace = null} = {}) {
  const {samples} = renderStyle({...st, seconds}, sr)
  let f = null, s = null, t = t0, prevHue = null
  for (let i = 0; i + N <= samples.length; i += HOP) {
    const win = samples.subarray(i, i + N)
    f = eng.push(magnitudeSpectrum(win, N), win, t, HOP / sr, {bpm: st.bpm, onsetDensity: st.energy * 6})
    s = md.step(f, HOP / sr, {drive: 1, amount: 1, speed: 1, drift: 0.22, range})
    if (trace) { if (prevHue != null) trace.maxStep = Math.max(trace.maxStep, Math.abs(s.hue - prevHue)); prevHue = s.hue; trace.hues.push(s.hue) }
    t += HOP / sr
  }
  return {f, s: {...s}, eng, md, t}
}
const res = STYLES.map(st => ({st, ...playStyle(st)}))
for (const r of res) {
  console.log(`     ${r.st.name.padEnd(18)} key ${kname(r.f.key).padEnd(3)} mode ${r.f.moodVec.mode.toFixed(2)} valence ${r.s.valence.toFixed(2)} arousal ${r.s.arousal.toFixed(2)} hue ${r.s.hue.toFixed(1)}°`)
  check(`${r.st.name}: key detected`, r.f.key.tonic === r.st.tonic && r.f.key.mode === r.st.mode, kname(r.f.key))
  check(`${r.st.name}: graded mode on the right side`, (r.f.moodVec.mode > 0.5) === (r.st.mode === 'major'), r.f.moodVec.mode)
}
const H = Object.fromEntries(res.map(r => [r.st.name, r.s.hue]))
const A = Object.fromEntries(res.map(r => [r.st.name, r.s.arousal]))
check('calm / dark minor land on the indigo side (< 285°)', H['calm A minor'] < 285 && H['dark F# minor'] < 285, H)
check('energetic / bright major land on the hot-pink side (> 325°)', H['energetic C major'] > 325 && H['bright D major'] > 325, H)
const hs = Object.values(H)
check('styles use most of the arc (spread >= 55°)', Math.max(...hs) - Math.min(...hs) >= 55, Math.max(...hs) - Math.min(...hs))
check('arousal: energetic > calm by >= 0.3', A['energetic C major'] > A['calm A minor'] + 0.3, A)

// Energy alone (same key) moves arousal and hue
const cCalm = playStyle({tonic: 0, mode: 'major', bpm: 70, energy: 0.12}), cHot = playStyle({tonic: 0, mode: 'major', bpm: 134, energy: 0.95})
check('same key: energetic is livelier and warmer than calm', cHot.s.arousal > cCalm.s.arousal + 0.25 && cHot.s.hue > cCalm.s.hue + 10,
  {calm: [cCalm.s.arousal, cCalm.s.hue], hot: [cHot.s.arousal, cHot.s.hue]})
// Tempo trackers on sparse music often report double time; that must not fake energy.
check('foldTempo: sparse 144 → 72, busy 132 stays', foldTempo(144, 0.8) === 72 && foldTempo(132, 5) === 132, [foldTempo(144, 0.8), foldTempo(132, 5)])
{
  const st = {tonic: 9, mode: 'minor', bpm: 72, energy: 0.15}
  const {samples} = renderStyle({...st, seconds: 20}, sr)
  const eng = new FeatureEngine(sr, N), md = new MoodDirector()
  let s = null
  for (let i = 0, t = 0; i + N <= samples.length; i += HOP, t += HOP / sr) {
    const win = samples.subarray(i, i + N)
    s = md.step(eng.push(magnitudeSpectrum(win, N), win, t, HOP / sr, {bpm: 144, onsetDensity: 0.9}), HOP / sr, {drive: 1, amount: 1})
  }
  check('calm piece with a double-time BPM report still reads calm (arousal < 0.35, hue < 285°)', s.arousal < 0.35 && s.hue < 285, {arousal: s.arousal, hue: s.hue})
}
// Mode alone (same tonic, same energy) moves valence and hue
const aMaj = playStyle({tonic: 9, mode: 'major', bpm: 110, energy: 0.5}), aMin = playStyle({tonic: 9, mode: 'minor', bpm: 110, energy: 0.5})
check('same tonic/energy: major is happier and warmer than minor', aMaj.s.valence > aMin.s.valence + 0.2 && aMaj.s.hue > aMin.s.hue + 15,
  {maj: [aMaj.s.valence, aMaj.s.hue], min: [aMin.s.valence, aMin.s.hue]})

// Key accuracy over 7 tonics × 2 modes × calm/energetic (after 12 s of music)
{
  let ok = 0, tot = 0
  for (const tonic of [0, 2, 4, 6, 7, 9, 10]) for (const mode of ['major', 'minor']) for (const energy of [0.15, 0.85]) {
    const eng = new FeatureEngine(sr, N), {samples} = renderStyle({tonic, mode, energy, bpm: 70 + 60 * energy, seconds: 18}, sr)
    for (let i = 0, t = 0; i + N <= samples.length; i += 1600, t += 1600 / sr) {
      const win = samples.subarray(i, i + N), f = eng.push(magnitudeSpectrum(win, N), win, t, 1600 / sr, {})
      if (t < 12) continue
      tot++; if (f.key.tonic === tonic && f.key.mode === mode) ok++
    }
  }
  check('key accuracy >= 95% over 28 styles (no fifth / relative bias)', ok / tot >= 0.95, (ok / tot).toFixed(3))
}

// Back-to-back styles: the palette swings across the arc and back, smoothly.
{
  const eng = new FeatureEngine(sr, N), md = new MoodDirector(), trace = {hues: [], maxStep: 0}
  let t = 0
  const ends = []
  for (const st of STYLES) { const r = playStyle(st, {eng, md, t0: t, trace}); t = r.t; ends.push(+r.s.hue.toFixed(1)) }
  // calm Am → energetic C → bright D → dark F#m: low, high, high, low
  check('sequence swings: indigo → pink → pink → indigo (>= 40° each way)', ends[1] - ends[0] >= 40 && ends[3] < ends[2] - 40, ends)
  check('hue moves smoothly (< 1° per 60 Hz frame, no flicker)', trace.maxStep < 1.0, trace.maxStep.toFixed(3))
  check('hue never leaves 258–342° at mood range 1', trace.hues.every(h => h >= ARC_LO && h <= ARC_HI), [Math.min(...trace.hues), Math.max(...trace.hues)])
}

// Target map, colours and mood range
let extremeOk = true
for (let pc = 0; pc < 12; pc++) for (const mode of ['major', 'minor']) for (const v of [0, 1]) for (const ar of [0, 1]) {
  const h = moodTargetHue({tonic: pc, mode}, v, ar)
  if (h < ARC_LO || h > ARC_HI) extremeOk = false
}
check('mood targets stay in the arc at every extreme', extremeOk)
check('target map reaches both ends of the arc', moodTargetUnit({tonic: 9, mode: 'minor'}, 0.1, 0.1) === 0 && moodTargetUnit({tonic: 2, mode: 'major'}, 0.95, 0.9) === 1)
const roleHues = u => moodColors(rangeHue(u), 0.2, 0.5).map(c => rgbHue(c).hue)
check('palette follows the mood: calm all indigo-side (< 292°), bright all pink-side (> 310°)',
  roleHues(0.1).every(h => h < 292) && roleHues(0.9).every(h => h > 310), {calm: roleHues(0.1).map(Math.round), bright: roleHues(0.9).map(Math.round)})
const triC = [1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0], triAm = [1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0]
check('graded mode: C major triad > 0.6, A minor triad < 0.4', modeScore(triC) > 0.6 && modeScore(triAm) < 0.4, [modeScore(triC), modeScore(triAm)])

function fuzzDirector(seed, range = 1) {
  let s = seed >>> 0
  const rnd = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296)
  const md = new MoodDirector()
  let minH = 999, maxH = -999, maxStep = 0, prev = null, colOk = true, worstHue = null
  for (let i = 0; i < 6000; i++) {
    const silent = (i % 1500) > 1200
    const feat = silent ? null : {
      live: true, loudN: rnd(), centroidN: rnd(), valence: rnd(), arousal: rnd(),
      bands: Float32Array.from({length: 8}, rnd), key: {tonic: (rnd() * 12) | 0, mode: rnd() < 0.5 ? 'major' : 'minor'},
    }
    const dt = rnd() < 0.02 ? 0.5 : 1 / 60
    const st = md.step(feat, dt, {drive: silent ? 0 : 1, amount: 1, speed: 1 + rnd() * 2, drift: 2, range})
    minH = Math.min(minH, st.hue); maxH = Math.max(maxH, st.hue)
    if (prev != null && dt < 0.1) maxStep = Math.max(maxStep, Math.abs(st.hue - prev))
    prev = st.hue
    if (range === 1 && i % 25 === 0) {
      for (const rgb of moodColors(st.hue, st.chroma, st.arousal)) {
        const {hue, chroma} = rgbHue(rgb)
        if (chroma > 0.03 && (hue < ARC_LO - 3 || hue > ARC_HI + 3)) { colOk = false; worstHue = hue }
      }
    }
  }
  return {minH, maxH, maxStep, colOk, worstHue}
}
const fz = fuzzDirector(1234)
check('director hue never leaves 258–342° under random music', fz.minH >= ARC_LO && fz.maxH <= ARC_HI, fz)
check('director hue moves smoothly (< 2° per 60 Hz frame, worst-case random jumps)', fz.maxStep < 2, fz)
check('all six role colours stay on the arc (OKLCH hue ±3°)', fz.colOk, fz)
const fzWide = fuzzDirector(99, 4.3)
check('Mood range 4.3 opens (nearly) the full wheel (span > 250°)', fzWide.maxH - fzWide.minH > 250, fzWide)
const tint = rgbHue(arcColor(300, 0.1, 0.18)), fA = rgbHue(arcColor(258, -0.3, 0.2)), fB = rgbHue(arcColor(342, 0.3, 0.2))
check('trail tint and fringe colours stay on the arc', [tint, fA, fB].every(c => c.hue >= ARC_LO - 3 && c.hue <= ARC_HI + 3), [tint, fA, fB])
const ends = [rgbHue(oklchToRgbF(0.62, 0.2, ARC_LO)), rgbHue(oklchToRgbF(0.72, 0.2, ARC_HI))]
check('gamut clipping keeps the arc end hues', Math.abs(ends[0].hue - ARC_LO) < 3 && Math.abs(ends[1].hue - ARC_HI) < 3, ends)

const rest = new MoodDirector()
let st
for (let i = 0; i < 1200; i++) st = rest.step(null, 1 / 60, {drive: 0, drift: 0})
check('silence rests on a sunny palette (valence ~0.74, arousal ~0.32)', Math.abs(st.valence - 0.74) < 0.02 && Math.abs(st.arousal - 0.32) < 0.02 && st.chroma > 0.15, st)
check('silence: level 0, bands neutral', st.level < 0.01 && st.bands.every(b => Math.abs(b - 0.5) < 0.01), st)

const lvl = new MoodDirector()
const feat = (loudN) => ({live: true, loudN, centroidN: 0.5, valence: 0.7, arousal: 0.5, bands: new Float32Array(8).fill(0.5), key: {tonic: 9, mode: 'major'}})
for (let i = 0; i < 240; i++) lvl.step(feat(0.3), 1 / 60, {drive: 1})
const lv3 = lvl.state.level
for (let i = 0; i < 240; i++) lvl.step(feat(0.8), 1 / 60, {drive: 1})
const lv8 = lvl.state.level
check('brightness level is continuous in loudness (0.3 → 0.8)', lv3 > 0.15 && lv3 < 0.32 && lv8 > lv3 + 0.3, {lv3, lv8})

// Smoothers
const env = new AREnv(0.02, 0.2)
let y = 0
for (let i = 0; i < 5; i++) y = env.step(1, 0.016)
check('attack rises within 80 ms', y > 0.45, y)
const sp = new Spring(2)
let over = 0
for (let i = 0; i < 240; i++) over = Math.max(over, sp.step(1, 1 / 60))
check('spring settles without overshoot', Math.abs(sp.x - 1) < 0.01 && over <= 1 + 1e-9, {x: sp.x, over})
const norm = new RunningPercentile(4)
for (let i = 0; i < 40; i++) norm.push(i / 10, i < 20 ? -40 : -10)
check('percentile normalizer stretches quiet vs loud', norm.norm(-40) < 0.2 && norm.norm(-10) > 0.8)
check('estimateKey on a C major triad chroma', estimateKey([1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0]).name === 'C')

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nall passed')
