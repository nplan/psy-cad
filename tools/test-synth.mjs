// Original procedural test loop (from the music-reactivity research branch, no third-party
// audio): 108 BPM, eight bars of A major then eight bars of A minor, kick + hat + melody.
// Used by tools/test-features.mjs and the local browser checks.
export const BPM = 108
export const LOOP_BARS = 16
const MAJOR_MELODY = [69, 69, 73, 76, 69, 69, 73, 76]
const MINOR_MELODY = [69, 69, 72, 76, 69, 69, 72, 76]

export const beatSec = () => 60 / BPM
export const loopDuration = () => LOOP_BARS * 4 * beatSec()
export const midiHz = midi => 440 * 2 ** ((midi - 69) / 12)

export function eventsBetween(t0, t1) {
  const out = []
  const beat = beatSec(), eighth = beat / 2, bar = beat * 4, loop = loopDuration()
  const sectionOf = t => ((((t % loop) + loop) % loop) < loop / 2 ? 'major' : 'minor')
  for (let k = Math.ceil(t0 / beat - 1e-9); k * beat < t1 - 1e-9; k++) out.push({t: k * beat, dur: 0.14, kind: 'kick', gain: 0.42})
  for (let h = Math.ceil(t0 / eighth - 1e-9); h * eighth < t1 - 1e-9; h++) {
    const t = h * eighth
    out.push({t, dur: 0.03, kind: 'hat', gain: 0.028})
    const local = ((t % loop) + loop) % loop
    const melody = sectionOf(t) === 'major' ? MAJOR_MELODY : MINOR_MELODY
    out.push({t, dur: eighth * 0.92, kind: 'tone', midi: melody[Math.floor(local / eighth + 1e-6) % melody.length], gain: 0.14, harmonics: 5})
  }
  for (let d = Math.ceil(t0 / 0.5 - 1e-9) * 0.5; d < t1 - 1e-9; d += 0.5) out.push({t: d, dur: 0.52, kind: 'tone', midi: 45, gain: 0.09, harmonics: 2})
  for (let b = Math.ceil(t0 / bar - 1e-9); b * bar < t1 - 1e-9; b++) {
    const t = b * bar
    const barIn = Math.floor((((t % loop) + loop) % loop) / bar + 1e-6) % 8
    const chord = sectionOf(t) === 'major'
      ? (barIn < 4 ? [57, 61, 64] : barIn < 6 ? [50, 54, 57] : [52, 56, 59])
      : (barIn < 4 ? [57, 60, 64] : barIn < 6 ? [53, 57, 60] : [55, 59, 62])
    for (const midi of chord) out.push({t, dur: bar * 0.96, kind: 'tone', midi, gain: 0.04, harmonics: 3})
  }
  return out
}

export function renderEvents(events, sr, seconds) {
  const n = Math.floor(sr * seconds)
  const out = new Float32Array(n)
  for (const e of events) {
    if (e.t >= seconds || e.t + e.dur <= 0) continue
    const i0 = Math.floor(e.t * sr), len = Math.max(1, Math.floor(e.dur * sr))
    if (e.kind === 'riser') {
      // Noise sweep that opens up and swells towards its end (club build-ups).
      let seed = 22222, lp = 0
      for (let i = 0; i < len && i0 + i < n; i++) {
        const u = i / len
        seed = (1664525 * seed + 1013904223) >>> 0
        lp += (0.03 + 0.8 * u * u) * ((seed / 4294967296) * 2 - 1 - lp)
        out[i0 + i] += lp * e.gain * u * u
      }
    } else if (e.kind === 'hat') {
      let seed = (Math.floor(e.t * 1000) * 1103515245 + 12345) >>> 0
      for (let i = 0; i < len && i0 + i < n; i++) {
        seed = (1664525 * seed + 1013904223) >>> 0
        out[i0 + i] += ((seed / 4294967296) * 2 - 1) * e.gain * (1 - i / len) ** 2
      }
    } else if (e.kind === 'kick') {
      let ph = 0
      for (let i = 0; i < len && i0 + i < n; i++) {
        const u = i / len
        ph += 2 * Math.PI * 150 * (48 / 150) ** u / sr
        out[i0 + i] += Math.sin(ph) * e.gain * Math.exp(-u * 5.5)
      }
    } else {
      const f0 = midiHz(e.midi), att = Math.floor(0.012 * sr), rel = Math.max(1, Math.floor(Math.min(0.08, e.dur * 0.45) * sr))
      for (let h = 1; h <= (e.harmonics || 1); h++) {
        for (let i = 0; i < len && i0 + i < n; i++) {
          const env = i < att ? i / att : i > len - rel ? Math.max(0, (len - i) / rel) : 1
          out[i0 + i] += Math.sin(2 * Math.PI * f0 * h * ((i0 + i) / sr)) * (e.gain / h) * env
        }
      }
    }
  }
  let peak = 0
  for (let i = 0; i < n; i++) { out[i] *= 0.62; peak = Math.max(peak, Math.abs(out[i])) }
  return {samples: out, peak}
}

export function renderSection(section, sr, seconds) {
  const offset = section === 'major' ? 0 : loopDuration() / 2
  return renderEvents(eventsBetween(offset, offset + seconds).map(e => ({...e, t: e.t - offset})), sr, seconds)
}

// ---- Parametric styles: any key, mode, tempo and energy ---------------------------------
// Tonally clear cadences (chords as semitones above the tonic): major I–IV–V–I, minor
// i–iv–V–i with the raised leading tone (harmonic minor), so the key is unambiguous.
const PROG = {
  major: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [0, 4, 7]],
  minor: [[0, 3, 7], [5, 8, 12], [7, 11, 14], [0, 3, 7]],
}
const MELODY = [0, 1, 2, 1, 2, 0, 1, 2]   // indices into the current chord

/**
 * Events for an original loop in `tonic` (pitch class 0–11) and `mode`, at `bpm`, with
 * energy 0..1: calm = soft sustained pads and a slow melody; energetic = loud, kick on
 * every beat, 16th hats, busy bright melody with more harmonics.
 */
export function styleEvents({tonic = 0, mode = 'major', bpm = 120, energy = 0.5, seconds = 8}) {
  const out = [], beat = 60 / bpm, bar = beat * 4
  const root = 48 + tonic                      // chord register C3..B3
  const g = 0.35 + 0.65 * energy               // overall level
  for (let b = 0; b * bar < seconds; b++) {
    const t0 = b * bar, chord = PROG[mode][b % 4]
    for (const k of chord) out.push({t: t0, dur: bar * 0.97, kind: 'tone', midi: root + k, gain: 0.05 * g, harmonics: 3})
    out.push({t: t0, dur: bar * 0.97, kind: 'tone', midi: root - 12 + chord[0], gain: 0.07 * g, harmonics: 2})
    // Melody: chord tones, denser and an octave higher with energy.
    const steps = energy > 0.55 ? 8 : energy > 0.3 ? 4 : 2
    for (let s = 0; s < steps; s++) {
      out.push({t: t0 + s * bar / steps, dur: bar / steps * 0.9, kind: 'tone', midi: root + 12 + (energy > 0.55 ? 12 : 0) + chord[MELODY[s % 8]], gain: 0.12 * g, harmonics: energy > 0.55 ? 6 : 3})
    }
    if (energy > 0.25) for (let q = 0; q < 4; q++) out.push({t: t0 + q * beat, dur: 0.14, kind: 'kick', gain: 0.45 * g * (energy > 0.55 || q % 2 === 0 ? 1 : 0)})
    const hats = energy > 0.55 ? 16 : energy > 0.25 ? 8 : 0
    for (let h = 0; h < hats; h++) out.push({t: t0 + h * bar / hats, dur: 0.03, kind: 'hat', gain: 0.03 * g})
  }
  return out.filter(e => e.t < seconds)
}

/**
 * House arrangement squeezed into `seconds`: groove → breakdown → build → blackout → drop.
 * Every change lands on a bar line, except the blackout: a one-beat gap that ends the
 * build. 16 s at 128 BPM gives 2 + 2 + 2 bars, then the drop at 11.25 s.
 * Returns {events, sections: [{name, t0, t1}]}.
 */
export function clubEvents({tonic = 9, mode = 'minor', bpm = 128, energy = 0.75, seconds = 16}) {
  const beat = 60 / bpm, bar = beat * 4, bars = seconds / bar, events = [], sections = []
  const at = f => Math.min(seconds, Math.max(1, Math.round(f * bars)) * bar)
  const b1 = at(0.235), b2 = Math.max(b1, at(0.47)), b3 = Math.max(b2, at(0.705))
  const cut = b3 - b2 > 2 * beat ? b3 - beat : b3
  const g = 0.5 + 0.5 * energy, root = 48 + tonic
  const add = (t, dur, kind, gain, extra = {}, end = seconds) => {
    if (t < end - 1e-6) events.push({t, dur: Math.min(dur, end - t), kind, gain, ...extra})
  }
  // Four on the floor, claps on 2 and 4, off-beat hats and bass, chord stabs.
  const house = (t0, t1, lvl, full) => {
    for (let n = 0; t0 + n * beat < t1 - 1e-6; n++) {
      const t = t0 + n * beat, chord = PROG[mode][Math.floor(n / 4) % 4]
      add(t, 0.2, 'kick', 0.85 * lvl, {}, t1)
      if (n % 2 === 1) add(t, 0.12, 'hat', 0.16 * lvl, {}, t1)
      add(t + beat / 2, 0.09, 'hat', 0.12 * lvl, {}, t1)
      if (full) for (const q of [0.25, 0.75]) add(t + q * beat, 0.03, 'hat', 0.05 * lvl, {}, t1)
      add(t + beat / 2, beat * 0.42, 'tone', (full ? 0.2 : 0.13) * lvl, {midi: root - 12 + chord[0], harmonics: full ? 6 : 3}, t1)
      for (const q of full ? [0, 0.75] : [0.5]) for (const k of chord) add(t + q * beat, beat * 0.3, 'tone', 0.07 * lvl, {midi: root + 12 + k, harmonics: 5}, t1)
    }
  }
  const pads = (t0, t1, gain) => {
    for (let n = 0; t0 + n * bar < t1 - 1e-6; n++) {
      const chord = PROG[mode][n % 4], t = t0 + n * bar
      for (const k of chord) add(t, bar * 0.98, 'tone', gain(t), {midi: root + k, harmonics: 3}, t1)
      for (let q = 0; q < 4; q++) add(t + q * beat, beat * 0.9, 'tone', gain(t), {midi: root + 12 + chord[MELODY[q]], harmonics: 3}, t1)
    }
  }
  house(0, b1, 0.8 * g, false)
  pads(b1, b2, () => 0.055)
  if (cut > b2) {
    const len = cut - b2
    pads(b2, cut, t => 0.05 + 0.03 * (t - b2) / len)
    add(b2, len, 'riser', 0.55 * g, {}, cut)
    // Snare roll: quarters, then eighths, then sixteenths.
    for (let t = 0; t < len - 1e-6;) {
      const u = t / len
      add(b2 + t, 0.09, 'hat', (0.13 + 0.25 * u) * g, {}, cut)
      t += beat * (u < 0.4 ? 1 : u < 0.75 ? 0.5 : 0.25)
    }
  }
  add(b3, 1.2, 'hat', 0.3 * g)   // crash on beat 1
  house(b3, seconds, g, true)
  for (const [name, t0, t1] of [['groove', 0, b1], ['breakdown', b1, b2], ['build', b2, cut], ['blackout', cut, b3], ['drop', b3, seconds]]) {
    if (t1 - t0 > beat / 2) sections.push({name, t0, t1})
  }
  return {events, sections}
}

export function renderStyle(opts, sr = 48000) {
  const seconds = opts.seconds || 8
  return renderEvents(styleEvents({...opts, seconds}), sr, seconds)
}

/** 16-bit mono PCM WAV of an array of {samples} sections back to back. */
export function wavOf(samples, sr = 48000) {
  const buf = Buffer.alloc(44 + samples.length * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  return buf
}

/** 16-bit mono PCM WAV of the full loop (major then minor), for browser playback tests. */
export function loopWav(sr = 48000, seconds = loopDuration()) {
  const {samples} = renderEvents(eventsBetween(0, seconds), sr, seconds)
  const buf = Buffer.alloc(44 + samples.length * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  return buf
}
