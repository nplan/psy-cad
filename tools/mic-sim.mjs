#!/usr/bin/env node
// Makes clean audio sound like a laptop microphone hearing small speakers across a room:
// quieter, no deep bass, dull top, short reverb, constant room noise. Deterministic.
//   node tools/mic-sim.mjs in.wav out.wav        (16-bit PCM WAV, written as mono)
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'

export const MIC_SIM = {
  gainDb: -26,        // speaker to microphone
  highpass: 120,      // Hz, 2nd order: small speakers and the microphone have no deep bass
  lowpass: 8000,      // Hz, 2nd order
  reverbDb: -9,       // reverb send next to the direct sound
  rt60: 0.4,          // s
  noiseDb: -60,       // dBFS RMS of the pink room noise, also under silence
}

export function readWav(file) {
  const b = fs.readFileSync(file), ch = b.readUInt16LE(22), sr = b.readUInt32LE(24)
  if (b.readUInt16LE(20) !== 1 || b.readUInt16LE(34) !== 16) throw new Error('Only 16-bit PCM WAV files')
  let off = 12
  while (b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4)
  const frames = Math.floor(b.readUInt32LE(off + 4) / (2 * ch)), pcm = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let s = 0
    for (let c = 0; c < ch; c++) s += b.readInt16LE(off + 8 + (i * ch + c) * 2) / 32768
    pcm[i] = s / ch
  }
  return {pcm, sr}
}

export function writeWav(file, pcm, sr) {
  const h = Buffer.alloc(44 + pcm.length * 2)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length * 2, 4); h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24)
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(pcm.length * 2, 40)
  for (let i = 0; i < pcm.length; i++) h.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 44 + i * 2)
  fs.writeFileSync(file, h)
}

/** Butterworth biquad, in place. */
function biquad(x, sr, hz, high) {
  const w = 2 * Math.PI * hz / sr, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al
  const b1 = (high ? -(1 + c) : 1 - c) / a0, b0 = Math.abs(b1) / 2, a1 = -2 * c / a0, a2 = (1 - al) / a0
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = v; y2 = y1; y1 = y
    x[i] = y
  }
}

export function micLike(pcm, sr, opts = {}) {
  const o = {...MIC_SIM, ...opts}, n = pcm.length, dry = Float32Array.from(pcm), wet = new Float32Array(n)
  biquad(dry, sr, o.highpass, true)
  biquad(dry, sr, o.lowpass, false)
  // Room: four parallel feedback combs. The direct sound is not delayed, so kick times stay true.
  for (const s of [0.0297, 0.0371, 0.0411, 0.0437]) {
    const d = Math.round(s * sr), fb = 10 ** (-3 * s / o.rt60), line = new Float32Array(d)
    for (let i = 0; i < n; i++) { const y = line[i % d]; line[i % d] = dry[i] + fb * y; wet[i] += y / 4 }
  }
  let seed = 4711, b0 = 0, b1 = 0, b2 = 0, pow = 0
  const noise = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const w = seed / 2147483648 - 1
    b0 = 0.99765 * b0 + w * 0.0990460; b1 = 0.96300 * b1 + w * 0.2965164; b2 = 0.57000 * b2 + w * 1.0526913
    noise[i] = b0 + b1 + b2 + w * 0.1848
    pow += noise[i] * noise[i]
  }
  const g = 10 ** (o.gainDb / 20), r = 10 ** (o.reverbDb / 20), k = 10 ** (o.noiseDb / 20) / Math.sqrt(pow / n)
  return dry.map((v, i) => g * (v + r * wet[i]) + k * noise[i])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , from, to] = process.argv
  if (!from || !to || fs.existsSync(to)) { console.error('Usage: node tools/mic-sim.mjs in.wav out.wav   (out.wav must not exist yet)'); process.exit(2) }
  const {pcm, sr} = readWav(from)
  writeWav(to, micLike(pcm, sr), sr)
}
