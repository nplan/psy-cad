// Original procedural loop. No third-party recording.
// Eight bars in A major, eight bars in A minor, 108 BPM.
// eventsBetween() is the score. renderEvents() is the offline mixer the selftest uses.
// The browser schedules the same events into Web Audio.

export const BPM = 108
export const LOOP_BARS = 16

// Tonic on the downbeats, third and fifth as passing tones, so the mode is audible.
const MAJOR_MELODY = [69, 69, 73, 76, 69, 69, 73, 76]
const MINOR_MELODY = [69, 69, 72, 76, 69, 69, 72, 76]

export function beatSec() {
  return 60 / BPM
}

export function loopDuration() {
  return LOOP_BARS * 4 * beatSec()
}

export function sectionAt(time) {
  const loop = loopDuration()
  const local = ((time % loop) + loop) % loop
  return local < loop / 2 ? 'major' : 'minor'
}

export function eventsBetween(t0, t1) {
  const out = []
  const beat = beatSec()
  const eighth = beat / 2
  const bar = beat * 4
  const loop = loopDuration()
  const sectionOf = t => {
    const local = ((t % loop) + loop) % loop
    return local < loop / 2 ? 'major' : 'minor'
  }

  for (let k = Math.ceil(t0 / beat - 1e-9); k * beat < t1 - 1e-9; k++) {
    out.push({t: k * beat, dur: 0.14, kind: 'kick', gain: 0.42})
  }
  for (let h = Math.ceil(t0 / eighth - 1e-9); h * eighth < t1 - 1e-9; h++) {
    const t = h * eighth
    out.push({t, dur: 0.03, kind: 'hat', gain: 0.028})
    const local = ((t % loop) + loop) % loop
    const melody = sectionOf(t) === 'major' ? MAJOR_MELODY : MINOR_MELODY
    const idx = Math.floor(local / eighth + 1e-6) % melody.length
    out.push({t, dur: eighth * 0.92, kind: 'tone', midi: melody[idx], gain: 0.14, harmonics: 5})
  }
  for (let d = Math.ceil(t0 / 0.5 - 1e-9) * 0.5; d < t1 - 1e-9; d += 0.5) {
    out.push({t: d, dur: 0.52, kind: 'tone', midi: 45, gain: 0.09, harmonics: 2})
  }
  for (let b = Math.ceil(t0 / bar - 1e-9); b * bar < t1 - 1e-9; b++) {
    const t = b * bar
    const local = ((t % loop) + loop) % loop
    const barIn = Math.floor(local / bar + 1e-6) % 8
    const section = sectionOf(t)
    // Two bars of tonic, then a short cadence. The melody's third is what flips major/minor.
    const chord = section === 'major'
      ? (barIn < 4 ? [57, 61, 64] : barIn < 6 ? [50, 54, 57] : [52, 56, 59])
      : (barIn < 4 ? [57, 60, 64] : barIn < 6 ? [53, 57, 60] : [55, 59, 62])
    for (const midi of chord) {
      out.push({t, dur: bar * 0.96, kind: 'tone', midi, gain: 0.04, harmonics: 3})
    }
  }
  return out
}

export function midiHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12)
}

export function renderEvents(events, sr, seconds) {
  const n = Math.floor(sr * seconds)
  const out = new Float32Array(n)
  for (const e of events) {
    if (e.t >= seconds || e.t + e.dur <= 0) continue
    if (e.kind === 'hat') addNoise(out, sr, e.t, e.dur, e.gain)
    else if (e.kind === 'kick') addKick(out, sr, e.t, e.dur, e.gain)
    else addTone(out, sr, e.t, e.dur, midiHz(e.midi), e.gain, e.harmonics || 1)
  }
  let peak = 0
  for (let i = 0; i < n; i++) {
    out[i] *= 0.62
    const a = Math.abs(out[i])
    if (a > peak) peak = a
  }
  return {samples: out, peak}
}

export function renderSection(section, sr, seconds) {
  const offset = section === 'major' ? 0 : loopDuration() / 2
  const events = eventsBetween(offset, offset + seconds).map(e => ({...e, t: e.t - offset}))
  return renderEvents(events, sr, seconds)
}

function addTone(out, sr, t0, dur, freq, gain, harmonics) {
  const i0 = Math.floor(t0 * sr)
  const n = Math.max(1, Math.floor(dur * sr))
  const attack = Math.max(1, Math.floor(0.012 * sr))
  const release = Math.max(1, Math.floor(Math.min(0.08, dur * 0.45) * sr))
  for (let h = 1; h <= harmonics; h++) {
    const amp = gain / h
    const f = freq * h
    for (let i = 0; i < n; i++) {
      const idx = i0 + i
      if (idx < 0 || idx >= out.length) continue
      let env = 1
      if (i < attack) env = i / attack
      else if (i > n - release) env = Math.max(0, (n - i) / release)
      out[idx] += Math.sin(2 * Math.PI * f * (idx / sr)) * amp * env
    }
  }
}

function addKick(out, sr, t0, dur, gain) {
  const i0 = Math.floor(t0 * sr)
  const n = Math.max(1, Math.floor(dur * sr))
  let phase = 0
  for (let i = 0; i < n; i++) {
    const idx = i0 + i
    if (idx < 0 || idx >= out.length) continue
    const u = i / n
    const f = 150 * (48 / 150) ** u
    phase += 2 * Math.PI * f / sr
    const env = Math.exp(-u * 5.5)
    out[idx] += Math.sin(phase) * gain * env
  }
}

function addNoise(out, sr, t0, dur, gain) {
  const i0 = Math.floor(t0 * sr)
  const n = Math.max(1, Math.floor(dur * sr))
  let seed = (Math.floor(t0 * 1000) * 1103515245 + 12345) >>> 0
  for (let i = 0; i < n; i++) {
    const idx = i0 + i
    if (idx < 0 || idx >= out.length) continue
    seed = (1664525 * seed + 1013904223) >>> 0
    const white = (seed / 4294967296) * 2 - 1
    const env = (1 - i / n) ** 2
    out[idx] += white * gain * env
  }
}

export function scheduleEvents(ctx, dest, events) {
  const noises = new Map()
  for (const e of events) {
    if (e.kind === 'hat') scheduleNoise(ctx, dest, e, noises)
    else if (e.kind === 'kick') scheduleKick(ctx, dest, e)
    else scheduleTone(ctx, dest, e)
  }
}

function scheduleTone(ctx, dest, e) {
  const harmonics = e.harmonics || 1
  for (let h = 1; h <= harmonics; h++) {
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = midiHz(e.midi) * h
    const peak = Math.max(0.0008, e.gain / h)
    envelope(g.gain, ctx, e.t, e.dur, peak)
    osc.connect(g)
    g.connect(dest)
    osc.start(e.t)
    osc.stop(e.t + e.dur + 0.02)
  }
}

function scheduleKick(ctx, dest, e) {
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(150, e.t)
  osc.frequency.exponentialRampToValueAtTime(46, e.t + Math.min(0.09, e.dur))
  envelope(g.gain, ctx, e.t, e.dur, Math.max(0.0008, e.gain))
  osc.connect(g)
  g.connect(dest)
  osc.start(e.t)
  osc.stop(e.t + e.dur + 0.02)
}

function scheduleNoise(ctx, dest, e, cache) {
  const key = Math.round(e.dur * 1000)
  let buf = cache.get(key)
  if (!buf) {
    const n = Math.max(1, Math.floor(ctx.sampleRate * e.dur))
    buf = ctx.createBuffer(1, n, ctx.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2
    cache.set(key, buf)
  }
  const src = ctx.createBufferSource()
  const g = ctx.createGain()
  src.buffer = buf
  g.gain.setValueAtTime(Math.max(0.0008, e.gain), e.t)
  src.connect(g)
  g.connect(dest)
  src.start(e.t)
}

function envelope(param, ctx, t, dur, peak) {
  const a = 0.015
  const r = Math.min(0.07, dur * 0.4)
  const hold = Math.max(t + a + 0.001, t + dur - r)
  param.setValueAtTime(0.0001, t)
  param.exponentialRampToValueAtTime(peak, t + a)
  param.setValueAtTime(peak, hold)
  param.exponentialRampToValueAtTime(0.0001, t + dur)
}

export class SampleLoop {
  constructor(ctx, dest) {
    this.ctx = ctx
    this.dest = dest
    this.timer = null
    this.epoch = 0
    this.horizon = 0
    this.running = false
  }
  start() {
    this.stop()
    const epoch = ++this.epoch
    this.running = true
    const ctx = this.ctx
    const t0 = ctx.currentTime + 0.08
    this.origin = t0
    this.horizon = t0
    const pump = () => {
      if (epoch !== this.epoch) return
      const now = ctx.currentTime
      const ahead = now + 0.28
      if (this.horizon < ahead) {
        const events = eventsBetween(this.horizon - this.origin, ahead - this.origin)
          .map(e => ({...e, t: e.t + this.origin}))
        scheduleEvents(ctx, this.dest, events)
        this.horizon = ahead
      }
      this.timer = setTimeout(pump, 90)
    }
    pump()
  }
  section() {
    if (!this.running) return 'silent'
    return sectionAt(Math.max(0, this.ctx.currentTime - this.origin))
  }
  stop() {
    this.epoch++
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
