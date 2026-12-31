// =====================================================================================
//  INSPECT — deterministic stepping and audio injection for tools/inspect.mjs.
//
//  Created only when the page is opened with ?capture=1. It replaces the two things that
//  tie the audio path to the wall clock, and nothing else:
//    - AudioContext  → a manual clock that advances with the injected samples;
//    - AnalyserNode  → the same maths (Blackman window, FFT / N, no smoothing, dB).
//  The worklet source, AudioEngine, features.js, the mood engine and the renderer all run
//  unmodified, so what the tool sees is what a listener would see.
// =====================================================================================
import {WORKLET, ANALYSER_N} from './audio.js'
import {fft} from './features.js'

export const INSPECT_DT = 1 / 60
const QUANTUM = 128
const BEAT_FLASH = 0.1   // s: a beat is a one-frame event, so report it for a moment

/** AnalyserNode stand-in (Web Audio spec: Blackman α = 0.16, |FFT| / N, 20·log10). */
class ManualAnalyser {
  constructor(n) {
    this.fftSize = n
    this.frequencyBinCount = n >> 1
    this.ring = new Float32Array(n)
    this.w = 0
    this.re = new Float32Array(n)
    this.im = new Float32Array(n)
    this.win = Float32Array.from({length: n}, (_, i) =>
      0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n))
  }
  write(block) {
    for (let i = 0; i < block.length; i++) {
      this.ring[this.w] = block[i]
      this.w = (this.w + 1) % this.fftSize
    }
  }
  getFloatTimeDomainData(out) {
    for (let i = 0; i < out.length; i++) out[i] = this.ring[(this.w + i) % this.fftSize]
  }
  getFloatFrequencyData(out) {
    const n = this.fftSize
    this.getFloatTimeDomainData(this.re)
    for (let i = 0; i < n; i++) this.re[i] *= this.win[i]
    this.im.fill(0)
    fft(this.re, this.im)
    for (let k = 0; k < out.length; k++) out[k] = 20 * Math.log10(Math.hypot(this.re[k], this.im[k]) / n)
  }
  disconnect() {}
}

/** Run the real AudioWorklet source on the main thread; packets are stamped block-relative. */
function makeProcessor(sampleRate, onPacket) {
  let Processor = null
  class Base { constructor() { this.port = {postMessage: onPacket} } }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentTime', WORKLET)(
    Base, (_, cls) => { Processor = cls }, sampleRate, 0)
  return new Processor()
}

/** stepFrame(dt) must run one update + render and return update()'s result. */
export function createInspector({audio, state, worlds = () => [], stepFrame}) {
  let pcm = null, rate = 48000, block = null, processor = null, analyser = null, clock = null
  let blocks = 0, steps = 0, last = null
  let beats = 0, lastBeatT = -1e9, haloPeak = 0, kickPeak = 0
  let washPeak = 0, washMin = 1, clubKickT = -1e9
  let trace = [], flightRows = []

  const reset = () => { blocks = steps = beats = 0; lastBeatT = clubKickT = -1e9; haloPeak = kickPeak = 0; trace = []; flightRows = []; last = null }

  function feedUntil(t) {
    while ((blocks + 1) * QUANTUM <= t * rate + 1e-6) {
      const at = blocks * QUANTUM
      for (let i = 0; i < QUANTUM; i++) block[i] = pcm[(at + i) % pcm.length]
      analyser.write(block)
      processor.process([[block]])
      blocks++
      clock.currentTime = blocks * QUANTUM / rate
    }
  }

  return {
    dt: INSPECT_DT,

    /** Mono samples to play from t = 0 (looped when shorter than the run). source: 'mic' treats them as microphone input. */
    setAudio(samples, sampleRate, source = 'file') {
      if (!samples.length) throw new Error('inspect: empty audio')
      reset()
      pcm = samples; rate = sampleRate
      block = new Float32Array(QUANTUM)
      clock = {currentTime: 0, sampleRate, state: 'running'}
      analyser = new ManualAnalyser(ANALYSER_N)
      processor = makeProcessor(sampleRate, a => audio.onBatch(a, blocks * QUANTUM / rate))
      audio.attachManual(clock, analyser, source)
    },

    /** No audio: the engine takes its normal ambient path. */
    setSilence() { reset(); pcm = null; audio.useAmbient() },

    /** Advance n frames at exactly 1/60 s, feeding audio up to each frame's time. draw = false skips the picture. */
    step(n = 1, draw = true) {
      haloPeak = kickPeak = washPeak = 0
      washMin = 1
      for (let i = 0; i < n; i++) {
        steps++
        const t = steps * INSPECT_DT
        if (pcm) feedUntil(t)
        last = stepFrame(INSPECT_DT, draw)
        if (last.raw.beat) { beats++; lastBeatT = t }
        haloPeak = Math.max(haloPeak, last.halo)
        kickPeak = Math.max(kickPeak, last.kick)
        if (last.club) {
          washPeak = Math.max(washPeak, last.club.wash)
          washMin = Math.min(washMin, last.club.wash)
          if (last.raw.kickAges.length) clubKickT = t
        }
        const c = state.cam
        trace.push([...c.pos, ...c.look, c.bank, c.fov])
        flightRows.push({z: c.pos[2], sound: state.sound, present: state.present})
      }
      return this.read()
    },

    read() {
      if (!last) return null
      const {raw, mood, halo, kick, club, bling} = last, f = raw.feat, t = steps * INSPECT_DT
      const key = f && mood.key ? mood.key : null
      return {
        t, step: steps,
        camera: [...state.cam.pos],
        worlds: worlds(),   // on screen, far to near, with their share of the picture
        flight: {speed: state.flyVel, music: state.present},
        mood: {
          hue: mood.hue, targetHue: mood.targetHue, valence: mood.valence, arousal: mood.arousal,
          key: key && key.name, mode: key && key.mode, live: mood.live,
        },
        audio: {
          loudness: mood.level, aDb: f ? f.aDb : null, drive: raw.drive, bpm: raw.bpm,
          beat: t - lastBeatT < BEAT_FLASH, beatCount: beats, beatPhase: raw.beatPhase,
          halo, haloPeak, kick, kickPeak, bands: [...mood.bands],
        },
        // How far the song is towards its peak, and what that makes of every effect.
        ...(bling && {bling: {
          env: bling.env, air: bling.air, hat: bling.hat, signals: bling.signals, glitter: bling.glitter,
          streaks: bling.streaks, fog: bling.fog, blur: bling.blur,
        }}),
        // Club style only: what the lighting desk decided.
        ...(club && {club: {
          section: club.section, scheme: club.scheme, schemeName: club.schemeName,
          wash: club.wash, washPeak, washMin, strobe: club.strobe, gain: club.gain, haze: club.haze,
          bpm: club.bpm, kick: t - clubKickT < BEAT_FLASH, color: [...club.colors[0]],
        }}),
      }
    },

    /** Camera state at every step: [x, y, z, lookX, lookY, bank, fov]. */
    trace: () => trace,

    /** Forward flight at every step, for checkFlight() in src/flight.js. */
    flight: () => ({rows: flightRows, dt: INSPECT_DT, settings: state.flight}),
  }
}
