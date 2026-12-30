
// Realistic-ish house/techno test material: compressed, sidechained, hats, claps,
// off-beat bass, pads, a vocal-like lead, intro, breakdowns, builds. Writes a wav and
// a JSON of true kick times. Usage: node shots/beat/gen-real.mjs out.wav seconds bpm kind
import fs from 'node:fs'
const [,, outWav, secsS = '200', bpmS = '126', kind = 'house'] = process.argv
const sr = 48000, seconds = +secsS, bpm = +bpmS
const n = Math.floor(sr * seconds), L = new Float32Array(n), R = new Float32Array(n)
let seed = 12345
const rnd = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1 }
const beat = 60 / bpm, bar = beat * 4
const kicks = []
// arrangement in bars
const bars = Math.floor(seconds / bar)
const sectionOf = b => {
  const m = b % 64
  if (b < 8) return 'intro'
  if (m >= 32 && m < 40) return 'breakdown'
  if (m >= 40 && m < 47) return 'build'
  if (m === 47) return 'build'
  return 'groove'
}
const duck = new Float32Array(n)  // sidechain gain
duck.fill(1)
function addKick(t, gain) {
  const i0 = Math.floor(t * sr), len = Math.floor(0.32 * sr)
  let ph = 0
  for (let i = 0; i < len && i0 + i < n; i++) {
    const u = i / sr
    const f = 46 + 110 * Math.exp(-u / 0.028)
    ph += 2 * Math.PI * f / sr
    const click = i < 60 ? rnd() * 0.25 * (1 - i / 60) : 0
    const v = (Math.sin(ph) * Math.exp(-u / 0.16) + click) * gain
    L[i0 + i] += v; R[i0 + i] += v
  }
  kicks.push(+t.toFixed(4))
  // sidechain envelope: fast duck, release over ~0.3 s
  for (let i = 0; i < Math.floor(beat * sr) && i0 + i < n; i++) {
    const u = i / sr
    const g = u < 0.006 ? 1 - 0.85 * u / 0.006 : 0.15 + 0.85 * (1 - Math.exp(-(u - 0.006) / 0.11))
    duck[i0 + i] = Math.min(duck[i0 + i], g)
  }
}
function hat(t, gain, open) {
  const i0 = Math.floor(t * sr), len = Math.floor((open ? 0.18 : 0.045) * sr)
  let hp = 0, prev = 0
  for (let i = 0; i < len && i0 + i < n; i++) {
    const x = rnd(), h = x - prev + 0.6 * hp; prev = x; hp = h
    const v = h * gain * Math.exp(-i / len * 4)
    L[i0 + i] += v * 0.8; R[i0 + i] += v
  }
}
function clap(t, gain) {
  const i0 = Math.floor(t * sr), len = Math.floor(0.16 * sr)
  let bp = 0, lp = 0
  for (let i = 0; i < len && i0 + i < n; i++) {
    const x = rnd(); lp += 0.35 * (x - lp); bp = x - lp
    const burst = (i % Math.floor(0.011 * sr) < 40 && i < 0.03 * sr) ? 1.6 : 1
    const v = bp * gain * burst * Math.exp(-i / len * 5)
    L[i0 + i] += v; R[i0 + i] += v * 0.9
  }
}
const midi = m => 440 * 2 ** ((m - 69) / 12)
function tone(t, dur, m, gain, harm, sidechain, pan = 0, voice = false) {
  const i0 = Math.floor(t * sr), len = Math.floor(dur * sr), f0 = midi(m)
  const att = Math.floor(0.006 * sr), rel = Math.floor(Math.min(0.08, dur * 0.4) * sr)
  for (let i = 0; i < len && i0 + i < n; i++) {
    const env = i < att ? i / att : i > len - rel ? Math.max(0, (len - i) / rel) : 1
    let v = 0
    for (let h = 1; h <= harm; h++) {
      let a = 1 / h
      if (voice) { const f = f0 * h; a *= Math.exp(-(((f - 700) / 500) ** 2)) + 0.6 * Math.exp(-(((f - 1200) / 400) ** 2)) + 0.3 * Math.exp(-(((f - 2600) / 600) ** 2)) }
      v += Math.sin(2 * Math.PI * f0 * h * (i / sr) + (voice ? 0.3 * Math.sin(2 * Math.PI * 5.5 * i / sr) : 0)) * a
    }
    v *= gain * env * (sidechain ? duck[i0 + i] : 1)
    L[i0 + i] += v * (1 - pan * 0.5); R[i0 + i] += v * (1 + pan * 0.5)
  }
}
const prog = [[0, 3, 7], [5, 8, 12], [7, 10, 14], [3, 7, 10]]
for (let b = 0; b < bars; b++) {
  const sec = sectionOf(b), t0 = b * bar, chord = prog[b % 4], root = 45
  const drums = sec === 'groove' || (sec === 'intro' && b >= 4)
  const kickOn = sec === 'groove' || (sec === 'intro' && b >= 4) || (sec === 'build' && (b % 64) < 46)
  for (let q = 0; q < 4; q++) {
    const t = t0 + q * beat
    if (kickOn && !(sec === 'build' && q === 3 && (b % 64) === 46)) addKick(t, 0.9)
    if (drums && q % 2 === 1) clap(t, 0.32)
    if (sec !== 'breakdown' || b % 2) {
      const sw = kind === 'swing' ? 0.08 * beat : 0
      hat(t + beat / 2 + sw, 0.16, true)
      hat(t + beat / 4, 0.05, false); hat(t + 3 * beat / 4 + sw, 0.06, false)
    }
    if (drums) {
      // off-beat bass, sidechained
      tone(t + beat / 2, beat * 0.42, root - 12 + chord[0], 0.34, 7, true)
      tone(t + beat * 0.75, beat * 0.2, root - 12 + chord[0], 0.2, 7, true)
    }
    // chord stabs
    if (sec === 'groove' && q % 2 === 0) for (const k of chord) tone(t + beat * 0.5, beat * 0.35, root + 12 + k, 0.07, 5, true, (k % 3 - 1) * 0.6)
  }
  // pads everywhere, sidechained when drums play
  for (const k of chord) tone(t0, bar * 0.98, root + k, sec === 'breakdown' ? 0.09 : 0.05, 4, drums, (k % 2) * 0.8 - 0.4)
  // vocal-like lead in grooves
  if (sec === 'groove' || sec === 'breakdown') for (let s = 0; s < 8; s++) {
    if ((s + b) % 3 === 0) continue
    tone(t0 + s * beat / 2, beat * 0.45, root + 24 + chord[(s * 3 + b) % 3] + (s % 4 === 3 ? 12 : 0), 0.06, 12, drums, 0.2, true)
  }
  if (sec === 'build') {
    // riser noise
    const i0 = Math.floor(t0 * sr), len = Math.floor(bar * sr)
    let lp = 0
    const u0 = ((b % 64) - 40) / 8
    for (let i = 0; i < len && i0 + i < n; i++) {
      const u = u0 + i / len / 8
      lp += (0.05 + 0.7 * u) * (rnd() - lp)
      const v = lp * 0.25 * u
      L[i0 + i] += v; R[i0 + i] += v
    }
  }
}
// master bus compression + limiting (like a loud YouTube master)
let envL = 0
const thr = 0.25, ratio = 6
for (let i = 0; i < n; i++) {
  const a = Math.max(Math.abs(L[i]), Math.abs(R[i]))
  const k = a > envL ? 0.002 : 0.00008
  envL += (a - envL) * k
  const g = envL > thr ? (thr + (envL - thr) / ratio) / envL : 1
  L[i] = Math.tanh(L[i] * g * 2.2) * 0.89
  R[i] = Math.tanh(R[i] * g * 2.2) * 0.89
}
const buf = Buffer.alloc(44 + n * 4)
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12)
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sr, 24)
buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
for (let i = 0; i < n; i++) { buf.writeInt16LE(Math.round(L[i] * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * 32767), 46 + i * 4) }
fs.writeFileSync(outWav, buf)
fs.writeFileSync(outWav.replace(/\.wav$/, '.json'), JSON.stringify({bpm, seconds, kicks, sections: Array.from({length: bars}, (_, b) => [+(b * bar).toFixed(3), sectionOf(b)])}))
console.log('wrote', outWav, kicks.length, 'kicks')

