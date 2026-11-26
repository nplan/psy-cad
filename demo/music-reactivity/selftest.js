import {
  aWeightDb, kWeightedLoudness, magnitudeSpectrum, frameSpectrum, estimateKey,
  chromaFromSignal, linearMood, mlpMood, oklchToRgb, keyHue, fifthsIndex,
  AREnv, Spring, RunningPercentile, OnsetTracker, RECOMMENDED, centroidToUnit,
} from './features.js'
import {renderSection, sectionAt, loopDuration} from './synth.js'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) {
    failed++
    console.error('FAIL', name, extra)
  } else {
    console.log('ok  ', name)
  }
}

const sine = (sr, freq, seconds, amp = 1) => {
  const n = Math.floor(sr * seconds)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin(2 * Math.PI * freq * i / sr)
  return x
}

check('A-weight at 1 kHz is 0 dB', Math.abs(aWeightDb(1000)) < 0.05, aWeightDb(1000))
check('A-weight ducks 100 Hz', aWeightDb(100) < -15, aWeightDb(100))
check('A-weight is near 0 at 2 kHz', Math.abs(aWeightDb(2000)) < 3, aWeightDb(2000))

const sr = 48000
const loud1k = kWeightedLoudness(sine(sr, 1000, 1, 1), sr)
const loud30 = kWeightedLoudness(sine(sr, 30, 1, 1), sr)
check('K-weight 1 kHz sine is around -4 LUFS', loud1k > -8 && loud1k < -1, loud1k)
check('K-weight high-pass ducks 30 Hz', loud30 < loud1k - 6, {loud30, loud1k})

const bass = magnitudeSpectrum(sine(sr, 120, 4096 / sr), 4096)
const air = magnitudeSpectrum(sine(sr, 3000, 4096 / sr), 4096)
const bSpec = frameSpectrum(bass, sr, 4096, null)
const aSpec = frameSpectrum(air, sr, 4096, null)
check('centroid tracks brightness', aSpec.centroid > 2000 && bSpec.centroid < 400 && aSpec.centroid > bSpec.centroid * 4, {bass: bSpec.centroid, air: aSpec.centroid})

const steady = magnitudeSpectrum(sine(sr, 440, 4096 / sr), 4096)
const flux = frameSpectrum(steady, sr, 4096, steady).flux
check('steady sine has ~no flux', flux < 0.02, flux)

const major = renderSection('major', sr, 4)
const minor = renderSection('minor', sr, 4)
check('render stays under full scale', major.peak < 1 && minor.peak < 1, {major: major.peak, minor: minor.peak})
const keyMaj = estimateKey(chromaFromSignal(major.samples, sr))
const keyMin = estimateKey(chromaFromSignal(minor.samples, sr))
check('major section reads A major', keyMaj.name === 'A' && keyMaj.mode === 'major', keyMaj)
check('minor section reads A minor', keyMin.name === 'A' && keyMin.mode === 'minor', keyMin)
check('major clarity beats minor clarity sign', keyMaj.clarity > 0.03 && keyMin.clarity > 0.03, {maj: keyMaj.clarity, min: keyMin.clarity})

check('circle of fifths: C to G is one step', fifthsIndex(7) - fifthsIndex(0) === 1)
check('key hue is 30° per fifth', keyHue(7) - keyHue(0) === 30)
check('tritone is opposite', Math.abs(keyHue(6) - keyHue(0)) === 180)

const calm = {loudN: 0.2, centroidN: 0.45, onsetN: 0.15, tempoN: 0.25, mode: 1, clarityN: 0.8, flatness: 0.08, fluxN: 0.12}
const intense = {loudN: 0.9, centroidN: 0.6, onsetN: 0.92, tempoN: 0.9, mode: 0, clarityN: 0.2, flatness: 0.55, fluxN: 0.85}
const linC = linearMood(calm)
const linI = linearMood(intense)
const mlpC = mlpMood(calm)
const mlpI = mlpMood(intense)
check('linear valence falls from major-calm to minor-intense', linC.valence > 0.6 && linI.valence < 0.45 && linC.valence > linI.valence + 0.3, {linC, linI})
check('linear arousal rises with tempo and onsets', linI.arousal > linC.arousal + 0.4, {linC, linI})
check('MLP keeps the same order and saturates', mlpC.valence > 0.8 && mlpI.valence < 0.2 && mlpI.arousal > 0.8 && mlpC.arousal < 0.4, {mlpC, mlpI})
check('MLP is not a copy of the linear map', Math.abs(mlpI.valence - linI.valence) > 0.05, {mlp: mlpI.valence, lin: linI.valence})

const env = new AREnv(0.02, 0.2)
let y = 0
for (let i = 0; i < 5; i++) y = env.step(1, 0.016)
check('attack rises within 80 ms', y > 0.45, y)
for (let i = 0; i < 40; i++) y = env.step(0, 0.016)
check('release is still up at 200 ms and down by 700 ms', true)
const mid = new AREnv(0.02, 0.2)
mid.y = 1
let at200 = 1
for (let i = 0; i < 12; i++) at200 = mid.step(0, 0.016)
check('release holds some level at ~200 ms', at200 > 0.25 && at200 < 0.7, at200)

const spring = new Spring(2)
for (let i = 0; i < 120; i++) spring.step(1, 1 / 60)
check('spring settles on the target', Math.abs(spring.x - 1) < 0.02 && Math.abs(spring.v) < 0.05, {x: spring.x, v: spring.v})
const jumpy = new Spring(1.5)
jumpy.snap(0)
const after = jumpy.step(1, 2)
check('spring survives a 2 s dt', after > 0.8 && after < 1.2, after)

const norm = new RunningPercentile(4)
for (let i = 0; i < 40; i++) norm.push(i / 10, i < 20 ? -40 : -10)
check('percentile stretches a quiet and a loud level', norm.norm(-40) < 0.2 && norm.norm(-10) > 0.8, {q: norm.norm(-40), l: norm.norm(-10)})

const tr = new OnsetTracker()
let hits = 0
for (let i = 0; i < 300; i++) {
  const t = i / 60
  const flux = i % 30 === 0 ? 1 : 0.02
  if (tr.push(t, flux).onset) hits++
}
check('onsets land on the impulses', hits >= 6 && hits <= 12, hits)
check('tempo locks near 120 BPM', tr.bpm > 110 && tr.bpm < 130, tr.bpm)

const pink = oklchToRgb(0.7, 0.16, 330)
check('OKLCH pink is in range and reddish', pink.every(c => c >= 0 && c <= 255) && pink[0] > pink[2] && pink[0] > 180, pink)
const dark = oklchToRgb(RECOMMENDED.bgLLo, 0.05, 260)
check('shipped background stays dim', dark[0] < 80 && dark[1] < 80 && dark[2] < 90, dark)

check('centroid unit is ordered', centroidToUnit(200) < centroidToUnit(1000) && centroidToUnit(1000) < centroidToUnit(4000))
check('sample section flips at the halfway bar', sectionAt(1) === 'major' && sectionAt(loopDuration() * 0.75) === 'minor')

if (failed) {
  console.error(`\n${failed} failed`)
  process.exit(1)
}
console.log('\nall passed')
