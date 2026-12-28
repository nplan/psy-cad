// node tools/test-features.mjs — checks the music feature, mood and joyful-arc colour maths
// in src/features.js without a browser.
import {
  aWeightDb, kWeightedLoudness, magnitudeSpectrum, FeatureEngine, estimateKey, linearMood,
  keyArcHue, moodTargetHue, MoodDirector, moodColors, arcColor, rgbHue, AREnv, Spring,
  RunningPercentile, ARC_LO, ARC_HI, oklchToRgbF,
} from '../src/features.js'
import {renderSection} from './test-synth.mjs'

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

// Joyful arc: keys, targets, director, colours
const keyHues = Array.from({length: 12}, (_, pc) => keyArcHue(pc))
check('every key maps inside the arc', keyHues.every(h => h >= ARC_LO && h <= ARC_HI), keyHues)
check('a fifth apart is a small step (<= 20°)', [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5].every((pc, i, a) => Math.abs(keyArcHue(pc) - keyArcHue(a[(i + 1) % 12])) <= 20))
let extremeOk = true
for (let pc = 0; pc < 12; pc++) for (const mode of ['major', 'minor']) for (const v of [0, 1]) for (const c of [0, 1]) {
  const h = moodTargetHue({tonic: pc, mode}, v, c)
  if (h < ARC_LO || h > ARC_HI) extremeOk = false
}
check('mood targets stay in the arc at every extreme', extremeOk)

function fuzzDirector(seed) {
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
    const st = md.step(feat, dt, {drive: silent ? 0 : 1, amount: 1, speed: 1 + rnd() * 2, drift: 2})
    minH = Math.min(minH, st.hue); maxH = Math.max(maxH, st.hue)
    if (prev != null && dt < 0.1) maxStep = Math.max(maxStep, Math.abs(st.hue - prev))
    prev = st.hue
    if (i % 25 === 0) {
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
check('director hue moves smoothly (< 0.5° per 60 Hz frame)', fz.maxStep < 0.5, fz)
check('all six role colours stay on the arc (OKLCH hue ±3°)', fz.colOk, fz)
const tint = rgbHue(arcColor(300, 0.25, 0.18)), fA = rgbHue(arcColor(258, -0.6, 0.2)), fB = rgbHue(arcColor(342, 0.6, 0.2))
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
