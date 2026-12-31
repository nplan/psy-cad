// =====================================================================================
//  AUDIO — file / mic / tab / system, low-latency analysis, tempo-locked beat clock.
//
//  Analysis runs on the audio thread (AudioWorklet, 128-sample hop) and is stamped
//  with the AudioContext clock, so it is not tied to requestAnimationFrame.
//  A 256-point FFT (hop 256) adds spectral flux; a 3-band filter bank supplies
//  bass/mid/high with a fast attack and a slower release.
//  Onsets use an adaptive median threshold. Once a tempo locks, beats are predicted
//  on that clock. For file playback the visuals are read at
//  currentTime - (baseLatency + outputLatency), i.e. when the speakers play the
//  sample, instead of when the graph first sees it. Live captures are already
//  late relative to the room, so they are shown as soon as the packet arrives.
//
//  Music features for colour and brightness (src/features.js) come from a 4096-point
//  AnalyserNode spectrum read once per rendered frame: A-weighted loudness, centroid,
//  flatness, flux, 8 log bands and 200–3500 Hz chroma (key / mode). They only steer
//  colour, glow and line brightness. Nothing here can reach the camera.
//
//  Every measurement passes src/normalize.js first: gate and gain per source.
// =====================================================================================
import {FeatureEngine} from './features.js'
import {KickTracker, LEAST} from './club.js'
import {PulseTracker} from './pulse.js'
import {InputNormalizer} from './normalize.js'

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k
const TAU = Math.PI * 2
const HOP = 128
const FFTN = 256
const CAP = 4096
export const ANALYSER_N = 4096
// The worklet measures every 128 samples but posts up to 4 measurements in one message.
// A rise (bandFlux above BATCH_RISE) goes out at once, so onsets and kicks never wait.
const BATCH = 4
const BATCH_RISE = 0.25
const FIELDS = 8                 // t, bass, mid, high, rms, flux, fftFlux, sub
const FLUX_N = 36

export const WORKLET = `
const TAU = Math.PI * 2
class PcbvizAnalyse extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.batch = options && options.processorOptions && options.processorOptions.batch || 1
    this.out = new Float64Array(1 + this.batch * ${FIELDS})   // count, then the packets; copied by postMessage
    const sr = sampleRate
    this.hop = ${HOP}
    this.fftN = ${FFTN}
    this.aL = 1 - Math.exp(-2 * Math.PI * 140 / sr)
    this.aH = 1 - Math.exp(-2 * Math.PI * 3200 / sr)
    this.lp = 0; this.hp = 0
    this.aS = 1 - Math.exp(-2 * Math.PI * 150 / sr)
    this.s1 = 0; this.s2 = 0; this.eS = 0
    this.eL = 0; this.eM = 0; this.eH = 0; this.eR = 0
    this.n = 0; this.pL = -12; this.pM = -12; this.pH = -12
    this.ring = new Float32Array(this.fftN)
    this.ri = 0; this.filled = 0
    this.re = new Float32Array(this.fftN)
    this.im = new Float32Array(this.fftN)
    this.win = new Float32Array(this.fftN)
    this.prev = new Float32Array(this.fftN >> 1)
    this.hasPrev = 0
    this.sinceFft = 0
    for (let i = 0; i < this.fftN; i++) this.win[i] = 0.5 * (1 - Math.cos(TAU * i / (this.fftN - 1)))
  }
  fft(re, im) {
    const n = re.length
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1
      for (; j & bit; bit >>= 1) j ^= bit
      j ^= bit
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t
        t = im[i]; im[i] = im[j]; im[j] = t
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -TAU / len
      const wlenRe = Math.cos(ang), wlenIm = Math.sin(ang)
      for (let i = 0; i < n; i += len) {
        let wRe = 1, wIm = 0
        const half = len >> 1
        for (let k = 0; k < half; k++) {
          const uRe = re[i + k], uIm = im[i + k]
          const vRe = re[i + k + half] * wRe - im[i + k + half] * wIm
          const vIm = re[i + k + half] * wIm + im[i + k + half] * wRe
          re[i + k] = uRe + vRe; im[i + k] = uIm + vIm
          re[i + k + half] = uRe - vRe; im[i + k + half] = uIm - vIm
          const nwRe = wRe * wlenRe - wIm * wlenIm
          wIm = wRe * wlenIm + wIm * wlenRe
          wRe = nwRe
        }
      }
    }
  }
  fftFlux() {
    const n = this.fftN, re = this.re, im = this.im
    for (let i = 0; i < n; i++) {
      re[i] = this.ring[(this.ri + i) % n] * this.win[i]
      im[i] = 0
    }
    this.fft(re, im)
    let flux = 0
    const half = n >> 1
    for (let k = 1; k < half; k++) {
      const mag = Math.hypot(re[k], im[k]) / n
      const d = mag - this.prev[k]
      if (d > 0) flux += d * (k < 4 ? 2.4 : k < 16 ? 1.15 : 0.55)
      this.prev[k] = mag
    }
    if (!this.hasPrev) { this.hasPrev = 1; return 0 }
    return flux / half
  }
  process(inputs) {
    const inp = inputs[0]
    if (!inp || !inp[0]) {
      if (this.out[0]) { this.port.postMessage(this.out); this.out[0] = 0 }   // source gone: send the rest
      return true
    }
    const a = inp[0], b = inp[1]
    for (let i = 0; i < a.length; i++) {
      const x = b ? 0.5 * (a[i] + b[i]) : a[i]
      this.lp += this.aL * (x - this.lp)
      this.hp += this.aH * (x - this.hp)
      const high = x - this.hp
      const mid = x - this.lp - high
      this.eL += this.lp * this.lp
      this.eM += mid * mid
      this.eH += high * high
      this.eR += x * x
      // Two-pole low band for the Club style's kick tracker.
      this.s1 += this.aS * (x - this.s1)
      this.s2 += this.aS * (this.s1 - this.s2)
      this.eS += this.s2 * this.s2
      this.ring[this.ri] = x
      this.ri = (this.ri + 1) % this.fftN
      if (this.filled < this.fftN) this.filled++
      this.n++
      this.sinceFft++
      if (this.n >= this.hop) {
        const inv = 1 / this.hop
        const L = Math.log(1e-10 + this.eL * inv)
        const M = Math.log(1e-10 + this.eM * inv)
        const H = Math.log(1e-10 + this.eH * inv)
        const bandFlux = 1.8 * Math.max(0, L - this.pL) + Math.max(0, M - this.pM) + 0.45 * Math.max(0, H - this.pH)
        this.pL = L; this.pM = M; this.pH = H
        let fftFlux = 0
        if (this.filled >= this.fftN && this.sinceFft >= this.fftN) {
          fftFlux = this.fftFlux()
          this.sinceFft = 0
        }
        const tEnd = currentTime + (i + 1) / sampleRate
        const o = this.out, at = 1 + o[0] * ${FIELDS}
        o[at] = tEnd - (this.hop * 0.5) / sampleRate
        o[at + 1] = this.eL * inv; o[at + 2] = this.eM * inv; o[at + 3] = this.eH * inv
        o[at + 4] = Math.sqrt(Math.max(0, this.eR * inv))
        o[at + 5] = bandFlux; o[at + 6] = fftFlux; o[at + 7] = this.eS * inv
        if (++o[0] >= this.batch || bandFlux > ${BATCH_RISE}) { this.port.postMessage(o); o[0] = 0 }
        this.n = 0
        this.eL = this.eM = this.eH = this.eR = this.eS = 0
      }
    }
    return true
  }
}
registerProcessor('pcbviz-analyse', PcbvizAnalyse)`


// Music, not a call: every voice filter off.
const RAW_AUDIO = {echoCancellation: false, noiseSuppression: false, autoGainControl: false}

async function captureDisplay(kind) {
  const md = navigator.mediaDevices
  if (!md || !md.getDisplayMedia) throw new Error('Tab and system audio capture are not supported in this browser — use Mic / input')
  const opts = {video: true, audio: RAW_AUDIO, systemAudio: 'include'}
  if (kind === 'system') {
    Object.assign(opts, {video: {displaySurface: 'monitor'}, windowAudio: 'system', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude'})
    // If a window is picked, stay on this page instead of jumping to that window.
    try {
      const c = new CaptureController()
      c.setFocusBehavior('focus-capturing-application')
      opts.controller = c
    } catch (e) {}
  }
  const s = await md.getDisplayMedia(opts)
  s.getVideoTracks().forEach(t => { t.enabled = false })
  return s
}

/** Ids of the connected audio inputs. Browsers hide them until audio input is allowed. */
export async function inputIds() {
  const list = await navigator.mediaDevices.enumerateDevices()
  // Chrome's 'default' and 'communications' entries only repeat a real device.
  return list.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map(d => d.deviceId)
}

/** A capture error in plain words. */
export function sourceError(e, kind) {
  const name = e && e.name, display = kind === 'tab' || kind === 'system'
  if (name === 'NotAllowedError') {
    if (/system/i.test(e.message)) return `macOS is blocking the browser. Allow it in System Settings → Privacy & Security → ${display ? 'Screen & System Audio Recording' : 'Microphone'}`
    return display ? 'Nothing was shared' : 'Audio input is not allowed. Allow the microphone for this page, then try again'
  }
  if (name === 'NotFoundError') return 'No audio input found'
  return e && e.message || String(e)
}

export class AudioEngine {
  constructor(cfg = {}) {
    this.cfg = cfg
    this.kind = 'ambient'
    this.label = 'SILENT'
    this.ctx = null
    this.an = null
    this.node = null
    this.stream = null
    this.el = null
    this.wk = null
    this.timer = null
    this.rate = 100
    this.t = 0
    this.cap = CAP
    this.ht = new Float64Array(CAP)
    this.hBass = new Float32Array(CAP)
    this.hMid = new Float32Array(CAP)
    this.hHigh = new Float32Array(CAP)
    this.hRms = new Float32Array(CAP)
    this.hFlux = new Float32Array(CAP)
    this.hWrite = 0
    this.hCount = 0
    this.env = {bass: 0, mid: 0, high: 0}
    this.peak = {bass: 1e-4, mid: 1e-4, high: 1e-4}
    this.rmsPeak = 1e-4
    this.levelHold = 0
    this.drive = 0
    this.fluxWin = new Float64Array(FLUX_N)   // ring of the last fluxes, for their median
    this.fluxSort = new Float64Array(FLUX_N)
    this.fluxN = 0
    this.prevFlux = 0
    this.lastOnsetT = -1
    this.onsets = []
    this.bpm = 0
    this.heldBpm = 0
    this.conf = 0
    this.cand = 0
    this.candN = 0
    this.origin = 0
    this.haveOrigin = false
    this.lastIdx = null
    this.tempoAt = -1
    this.lastPacketT = -1
    this.lastHeard = 0
    this.prevPhase = 0
    this.beatCount = 0
    this.kicks = new KickTracker()
    this.pulse = new PulseTracker()
    this.norm = new InputNormalizer()
    this.glitch = 0
    // Reused every packet or frame, so steady playback leaves little for the garbage collector.
    this.pkt = {t: 0, bass: 0, mid: 0, high: 0, rms: 0, flux: 0, fftFlux: 0, sub: 0}
    this.level = {bass: 0, mid: 0, high: 0, rms: 0}
    this.agePool = []
    this.hint = {bpm: 0, onsetDensity: 0, gainDb: 0, sound: true, calibrated: true}
    this.acX = new Float32Array(0); this.acR = new Float32Array(0)
    this.out = {
      bass: 0, mid: 0, high: 0, energy: 0, kick: 0, onset: 0, beat: false,
      beatPhase: 0, beatCount: 0, bpm: 0, conf: 0, live: 0, drive: 0, glitch: 0, visualDelay: 0,
      feat: null, kickAges: [], pulse: null,
    }
    this.onChange = () => {}
  }

  async ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)()
      this.an = this.ctx.createAnalyser()
      this.an.fftSize = ANALYSER_N
      this.an.smoothingTimeConstant = 0
      this.an.minDecibels = -90
      this.an.maxDecibels = -20
      this.initAnalysis()
      try {
        const url = URL.createObjectURL(new Blob([WORKLET], {type: 'application/javascript'}))
        await this.ctx.audioWorklet.addModule(url)
        URL.revokeObjectURL(url)
        this.wk = new AudioWorkletNode(this.ctx, 'pcbviz-analyse', {numberOfOutputs: 1, outputChannelCount: [1], processorOptions: {batch: BATCH}})
        const mute = this.ctx.createGain()
        mute.gain.value = 0
        this.wk.connect(mute)
        mute.connect(this.ctx.destination)
        this.wk.port.onmessage = e => this.onBatch(e.data)
      } catch (err) {
        console.info('AudioWorklet unavailable, using a short AnalyserNode hop', err)
        this.wk = null
        this.rate = 100
        this.timer = setInterval(() => this.fallbackTick(), 10)
      }
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }

  /** Analysis buffers for the current ctx + analyser. */
  initAnalysis() {
    this.freq = new Uint8Array(this.an.frequencyBinCount)
    this.fDb = new Float32Array(this.an.frequencyBinCount)
    this.fMag = new Float32Array(this.an.frequencyBinCount)
    this.fTime = new Float32Array(this.an.fftSize)
    this.feat = new FeatureEngine(this.ctx.sampleRate, this.an.fftSize)
    this.rate = this.ctx.sampleRate / HOP
  }

  /** Inspection only (src/inspect.js, ?capture=1): a manual clock and analyser. */
  attachManual(clock, analyser, source = 'file') {
    this.stop()
    this.ctx = clock
    this.an = analyser
    this.initAnalysis()
    this.set('inspect', 'INSPECT')
    this.expect(source)
  }

  connectSource(node) {
    this.node = node
    node.connect(this.an)
    if (this.wk) node.connect(this.wk)
  }

  stop() {
    try { this.node && this.node.disconnect() } catch (e) {}
    try { this.an && this.an.disconnect() } catch (e) {}
    this.node = null
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null }
    if (this.el) { this.el.pause(); URL.revokeObjectURL(this.el.src); this.el = null }
    if (this.bufSrc) { try { this.bufSrc.stop() } catch (e) {} this.bufSrc = null }
    this.hCount = 0
    this.hWrite = 0
    this.onsets = []
    this.fluxN = 0
    this.bpm = 0
    this.heldBpm = 0
    this.conf = 0
    this.origin = 0
    this.haveOrigin = false
    this.lastIdx = null
    this.env.bass = this.env.mid = this.env.high = 0
    this.peak.bass = this.peak.mid = this.peak.high = 1e-4
    this.rmsPeak = 1e-4
    this.levelHold = 0
    this.lastPacketT = -1
    this.beatCount = 0
    this.kicks.reset()
    this.pulse.reset()
    // Fresh feature history per source, so a new song does not inherit the old key.
    if (this.ctx && this.an) this.feat = new FeatureEngine(this.ctx.sampleRate, this.an.fftSize)
    this.out.feat = null
  }

  /** One 4096-point spectrum + window per frame → src/features.js. Main thread only. */
  analyseFrame(dt) {
    const an = this.an, f = this.feat
    if (!an || !f) return null
    an.getFloatFrequencyData(this.fDb)
    an.getFloatTimeDomainData(this.fTime)
    const db = this.fDb, mag = this.fMag
    const {open, live, gain, gainDb} = this.norm, g = open ? gain : 0
    for (let k = 0; k < db.length; k++) mag[k] = db[k] > -200 ? g * 10 ** (db[k] / 20) : 0
    for (let i = 0; i < this.fTime.length; i++) this.fTime[i] *= g
    // Onset density over the last 4 s comes from the worklet's onset list.
    const now = this.lastPacketT
    let n = 0
    for (let i = this.onsets.length - 1; i >= 0 && now - this.onsets[i].t < 4; i--) n++
    this.hint.bpm = this.conf > 0.14 ? this.bpm : 0; this.hint.onsetDensity = n / 4
    this.hint.gainDb = gainDb; this.hint.sound = live; this.hint.calibrated = this.norm.kind !== 'mic'
    return f.push(mag, this.fTime, this.ctx.currentTime, dt, this.hint)
  }

  /** Fit the analysis to the kind of input: 'mic', or anything else for a direct capture or a file. */
  expect(kind) { this.norm.reset(kind); this.kicks.least = kind === 'mic' ? LEAST.mic : LEAST.line }

  set(kind, label) { this.kind = kind; this.expect(kind); this.label = label; this.onChange(kind, label) }
  useAmbient() { this.stop(); this.set('ambient', 'OFF') }

  async useAudioBuffer(arrayBuffer, label = 'SYNTH') {
    await this.ensure(); this.stop()
    const buf = await this.ctx.decodeAudioData(arrayBuffer.slice(0))
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    this.connectSource(src)
    this.an.connect(this.ctx.destination)
    this.bufSrc = src
    src.start(0)
    this.set('file', label)
  }

  async useFile(file) {
    await this.ensure(); this.stop()
    const el = new Audio()
    el.src = URL.createObjectURL(file)
    el.loop = !!this.cfg.loopFile
    this.connectSource(this.ctx.createMediaElementSource(el))
    this.an.connect(this.ctx.destination)
    this.el = el
    el.play().catch(() => {})
    this.set('file', file.name.replace(/\.[^.]+$/, '').slice(0, 42).toUpperCase() || 'FILE')
  }

  /**
   * Live capture: 'mic' (any audio input) | 'tab' | 'system'.
   * device is the preferred input id; the browser falls back to its default without it.
   * current() turns false when a newer request replaced this one while a permission prompt
   * was open; the late stream is then closed again. Returns the kind that really started
   * (the browser's picker can return a tab for 'system'), or null if replaced.
   */
  async useStream(kind, {device = '', current = () => true} = {}) {
    await this.ensure()
    const s = kind === 'tab' || kind === 'system' ? await captureDisplay(kind)
      : await navigator.mediaDevices.getUserMedia({
        audio: {...RAW_AUDIO, channelCount: {ideal: 2}, ...(device && {deviceId: {ideal: device}})},
      })
    const close = () => s.getTracks().forEach(t => t.stop())
    if (!current()) { close(); return null }
    const track = s.getAudioTracks()[0], video = s.getVideoTracks()[0]
    if (!track) {
      close()
      throw new Error(kind === 'system'
        ? 'No system audio came through. Pick "Entire Screen" and turn on "Also share system audio"'
        : 'No audio was shared — pick a tab and tick "Share tab audio"')
    }
    const surface = video && video.getSettings().displaySurface
    if (surface) kind = surface === 'browser' ? 'tab' : 'system'
    this.stop(); this.stream = s
    this.connectSource(this.ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())))
    // "Stop sharing", or an unplugged device.
    for (const t of s.getTracks()) t.onended = () => { if (this.stream === s) this.useAmbient() }
    this.set(kind, kind === 'mic' ? this.input().label.slice(0, 42).toUpperCase()
      : {tab: 'TAB AUDIO', system: 'SYSTEM AUDIO'}[kind])
    return kind
  }

  /** The device behind the live mic / input stream. */
  input() {
    const track = this.stream.getAudioTracks()[0]
    return {id: track.getSettings().deviceId || '', label: track.label.replace(/^Default - /, '') || 'Mic / input'}
  }

  togglePlay() { if (this.el) this.el.paused ? this.el.play() : this.el.pause() }

  // File playback is heard baseLatency + outputLatency after the graph. Mic and tab
  // streams are captures of sound that already happened, so they are not delayed again.
  visualDelay() {
    if (!this.ctx || this.kind !== 'file') return 0
    return (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)
  }

  // Without an AudioWorklet: bands and flux from the AnalyserNode. Everything below is in Hz
  // (bin index = Hz / binWidth), so it follows the 4096-point analyser (~11.7 Hz bins at
  // 48 kHz). The window is 85 ms long, so the timestamp is its centre.
  fallbackTick() {
    if (this.wk || !this.ctx || !this.an || !this.node) return
    const f = this.freq
    this.an.getByteFrequencyData(f)
    const hz = this.ctx.sampleRate / this.an.fftSize
    const n = f.length
    const band = (a, b) => {
      let s = 0, c = 0
      for (let i = Math.max(1, a / hz | 0); i <= Math.min(n - 1, Math.ceil(b / hz)); i++) { s += f[i]; c++ }
      return c ? s / c / 255 : 0
    }
    const bass = band(30, 160), mid = band(200, 2500), high = band(3500, 14000)
    let flux = 0
    if (!this._prev) this._prev = new Float32Array(n)
    const top = Math.min(n - 1, 8000 / hz | 0)
    for (let i = 1; i < top; i++) {
      const v = f[i] / 255, d = v - this._prev[i]
      if (d > 0) flux += d * (i < 200 / hz ? 2 : 1)
      this._prev[i] = v
    }
    flux /= Math.max(1, top)
    const half = (this.an.fftSize / 2) / this.ctx.sampleRate
    this.onPacket({
      t: this.ctx.currentTime - half,
      bass: bass * bass, mid: mid * mid, high: high * high,
      rms: Math.sqrt((bass * bass + mid * mid + high * high) / 3),
      flux: flux * 4, fftFlux: 0,
    })
  }

  /** One worklet message: packet count, then the packets. `shift` moves their times. */
  onBatch(a, shift = 0) {
    const p = this.pkt
    for (let i = 0, at = 1; i < a[0]; i++, at += FIELDS) {
      p.t = a[at] + shift
      p.bass = a[at + 1]; p.mid = a[at + 2]; p.high = a[at + 3]; p.rms = a[at + 4]
      p.flux = a[at + 5]; p.fftFlux = a[at + 6]; p.sub = a[at + 7]
      this.onPacket(p)
    }
  }

  /** Band envelope against its own recent peak. */
  follow(key, value, dt) {
    this.peak[key] = Math.max(value, this.peak[key] * Math.exp(-dt / 3.2), 1e-6)
    const raw = clamp(value / this.peak[key], 0, 1)
    const k = 1 - Math.exp(-dt / (raw > this.env[key] ? 0.005 : 0.12))
    this.env[key] += (raw - this.env[key]) * k
    return this.env[key]
  }

  /** Median of the last FLUX_N fluxes (insertion sort into a kept array). */
  fluxMedian(flux) {
    this.fluxWin[this.fluxN++ % FLUX_N] = flux
    const n = Math.min(this.fluxN, FLUX_N), s = this.fluxSort
    for (let i = 0; i < n; i++) {
      const v = this.fluxWin[i]
      let j = i - 1
      for (; j >= 0 && s[j] > v; j--) s[j + 1] = s[j]
      s[j + 1] = v
    }
    return s[n >> 1] || 0
  }

  /** One analysis packet. The object is reused by the caller, so nothing may keep it. */
  onPacket(p) {
    if (!p || !isFinite(p.t)) return
    const dt = this.lastPacketT < 0 ? HOP / (this.ctx ? this.ctx.sampleRate : 48000) : Math.max(1e-4, Math.min(.05, p.t - this.lastPacketT))
    this.lastPacketT = p.t
    this.norm.packet(p, dt)
    this.kicks.push(p.t, p.sub ?? p.bass, p.rms)
    this.pulse.push(p.t, p.sub ?? p.bass, p.mid, p.high)
    const bass = this.follow('bass', p.bass, dt)
    const mid = this.follow('mid', p.mid, dt)
    const high = this.follow('high', p.high, dt)
    const audible = p.rms >= 0.0015
    const norm = audible ? clamp(p.rms / Math.max(this.rmsPeak, 1e-6), 0, 1) : 0
    if (audible) this.rmsPeak = Math.max(p.rms, this.rmsPeak * Math.exp(-dt / 3), 0.0015)
    else this.rmsPeak = Math.max(0.0015, this.rmsPeak * Math.exp(-dt / 2.5))
    this.levelHold = Math.max(norm, this.levelHold * Math.exp(-dt / 0.55))
    const i = this.hWrite
    this.ht[i] = p.t
    this.hBass[i] = bass
    this.hMid[i] = mid
    this.hHigh[i] = high
    this.hRms[i] = p.rms
    this.hFlux[i] = p.flux
    this.hWrite = (this.hWrite + 1) % this.cap
    this.hCount++

    const flux = p.flux + (p.fftFlux > 0 ? p.fftFlux * 0.85 : 0)
    const med = this.fluxMedian(flux)
    const sens = this.cfg && isFinite(this.cfg.onsetSens) ? this.cfg.onsetSens : 1
    const th = med * (0.85 + sens * 0.7) + 0.03 + sens * 0.02
    const rising = flux >= this.prevFlux
    this.prevFlux = flux
    if (p.rms > 8e-5 && rising && flux > th && p.t - this.lastOnsetT > 0.055) {
      this.lastOnsetT = p.t
      const strength = clamp((flux - th) / (th + med + 0.08), 0.4, 1)
      this.onsets.push({t: p.t, s: strength})
      if (this.onsets.length > 64) this.onsets.shift()
      this.nudgePhase(p.t)
    }
    if (this.tempoAt < 0 || p.t - this.tempoAt > 0.5) {
      this.tempoAt = p.t
      this.estimateTempo()
    }
  }

  histAt(back) {
    const n = Math.min(this.hCount, this.cap)
    if (n < 2) return 0
    const newest = (this.hWrite - 1 + this.cap) % this.cap
    const i = (newest - back + this.cap * 8) % this.cap
    return this.hFlux[i]
  }

  estimateTempo() {
    const n = Math.min(this.hCount, this.cap)
    const R = this.rate
    const L = Math.min(n - 2, Math.round(7 * R))
    if (L < R) { this.conf *= 0.8; return }
    if (this.acX.length < L) this.acX = new Float32Array(L)
    const x = this.acX
    let mean = 0
    for (let i = 0; i < L; i++) { x[i] = this.histAt(i); mean += x[i] }
    mean /= L
    let e0 = 0
    for (let i = 0; i < L; i++) { x[i] -= mean; e0 += x[i] * x[i] }
    if (e0 < 1e-8) { this.conf *= 0.8; return }
    const minLag = Math.max(2, Math.floor(60 / 185 * R))
    const maxLag = Math.min(L - 2, Math.ceil(60 / 62 * R))
    if (maxLag <= minLag + 2) return
    if (this.acR.length < maxLag + 2) this.acR = new Float32Array(maxLag + 2)
    const r = this.acR
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
      let s = 0
      for (let i = 0; i < L - lag; i++) s += x[i] * x[i + lag]
      r[lag] = s / (L - lag) * L / e0
    }
    let best = -1, bestS = -1e9
    const prior = this.cfg.tempoPrior || 120
    for (let lag = minLag; lag <= maxLag; lag++) {
      const bpm = 60 * R / lag
      const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / prior) / 0.85, 2))
      const s = (r[lag] + 0.45 * (r[Math.min(maxLag + 1, lag * 2)] || 0)) * w
      if (s > bestS && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { bestS = s; best = lag }
    }
    if (best < 0) { this.conf *= 0.8; return }
    const a = r[best - 1], b = r[best], c = r[best + 1], den = a - 2 * b + c
    const lagF = best + (den ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0)
    const bpm = 60 * R / lagF
    const conf = clamp(b, 0, 1)
    this.conf = lerp(this.conf, conf, 0.4)
    const nowT = this.lastPacketT
    if (!this.bpm || Math.abs(bpm - this.bpm) / this.bpm < 0.045) {
      this.retargetBpm(this.bpm ? lerp(this.bpm, bpm, 0.35) : bpm, nowT)
      this.candN = 0
    } else if (Math.abs(bpm - this.cand) / bpm < 0.045) {
      if (++this.candN >= 3) { this.retargetBpm(bpm, nowT); this.candN = 0 }
    } else { this.cand = bpm; this.candN = 1 }
    this.realignPhase()
  }

  // Keep the beat grid's phase continuous when the tempo estimate moves.
  retargetBpm(bpm, now) {
    if (!(bpm > 0)) return
    if (!this.haveOrigin || !(this.bpm > 0)) {
      this.bpm = bpm
      const last = this.onsets.length ? this.onsets[this.onsets.length - 1].t : now
      this.origin = last
      this.haveOrigin = true
      if (this.lastHeard) this.lastIdx = this.beatIndex(this.lastHeard)
      return
    }
    const phase = this.phaseAt(now)
    const period = 60 / bpm
    let origin = now - phase * period
    const k = Math.round((this.origin - origin) / period)
    origin += k * period
    this.bpm = bpm
    this.origin = origin
    if (this.lastHeard) this.lastIdx = this.beatIndex(this.lastHeard)
  }

  // Where beats sit, as a time-mod-period, from the onset clock. Stateless so a
  // tempo tweak cannot walk the grid off the hits.
  gridResidue() {
    if (!(this.bpm > 0) || !this.onsets.length) return null
    const period = 60 / this.bpm
    const now = this.onsets[this.onsets.length - 1].t
    let sx = 0, sy = 0
    for (const o of this.onsets) {
      if (now - o.t > 8) continue
      const ang = (o.t / period) * TAU
      const w = o.s * Math.exp(-(now - o.t) / 5)
      sx += Math.cos(ang) * w
      sy += Math.sin(ang) * w
    }
    if (sx * sx + sy * sy < 1e-6) return null
    let mean = Math.atan2(sy, sx) / TAU
    if (mean < 0) mean += 1
    return mean * period
  }

  phaseAt(t) {
    const period = this.bpm > 0 ? 60 / this.bpm : 0
    const residue = this.gridResidue()
    if (!period || residue == null) return 0
    let frac = (t - residue) / period
    frac = frac - Math.floor(frac)
    return frac < 0 ? frac + 1 : frac
  }

  beatIndex(t) {
    const period = this.bpm > 0 ? 60 / this.bpm : 0
    const residue = this.gridResidue()
    if (!period || residue == null) return null
    return Math.floor((t - residue) / period + 1e-6)
  }

  shiftOrigin() { /* grid is derived from onset times; nothing to slide */ }

  realignPhase() {
    if (!(this.bpm > 0) || !this.onsets.length || !this.haveOrigin) return
    const period = 60 / this.bpm
    const now = this.onsets[this.onsets.length - 1].t
    let sx = 0, sy = 0
    for (const o of this.onsets) {
      if (now - o.t > 6) continue
      const ang = (o.t / period) * TAU
      const w = o.s * Math.exp(-(now - o.t) / 4)
      sx += Math.cos(ang) * w
      sy += Math.sin(ang) * w
    }
    if (sx * sx + sy * sy < 1e-4) return
    let mean = Math.atan2(sy, sx) / TAU
    if (mean < 0) mean += 1
    let target = mean * period
    const k = Math.round((this.origin - target) / period)
    target += k * period
    this.shiftOrigin((target - this.origin) * 0.45)
  }

  nudgePhase(t) {
    if (!(this.bpm > 0) || !this.haveOrigin || this.conf < 0.1) return
    const ph = this.phaseAt(t)
    const err = ph < 0.5 ? ph : ph - 1
    if (Math.abs(err) < 0.2) this.shiftOrigin(err * 0.6 * (60 / this.bpm))
  }

  /** Mix of history slots a and b, written to this.level. */
  blend(a, b, k) {
    const o = this.level
    o.bass = this.hBass[a] + (this.hBass[b] - this.hBass[a]) * k
    o.mid = this.hMid[a] + (this.hMid[b] - this.hMid[a]) * k
    o.high = this.hHigh[a] + (this.hHigh[b] - this.hHigh[a]) * k
    o.rms = this.hRms[a] + (this.hRms[b] - this.hRms[a]) * k
    return o
  }

  /** Band levels at an audio time. The result is reused by the next call. */
  sample(time) {
    const n = Math.min(this.hCount, this.cap)
    if (n === 0) { const o = this.level; o.bass = o.mid = o.high = o.rms = 0; return o }
    const start = this.hCount >= this.cap ? this.hWrite : 0
    const at = i => this.ht[(start + i) % this.cap]
    if (time <= at(0)) return this.blend(start, start, 0)
    const last = n - 1
    if (time >= at(last)) return this.blend((start + last) % this.cap, (start + last) % this.cap, 0)
    let lo = 0, hi = last
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (at(mid) < time) lo = mid + 1
      else hi = mid
    }
    const i1 = lo, i0 = Math.max(0, lo - 1)
    const t0 = at(i0), t1 = at(i1)
    const k = t1 > t0 ? clamp((time - t0) / (t1 - t0), 0, 1) : 1
    const A = (start + i0) % this.cap, B = (start + i1) % this.cap
    return this.blend(A, B, k)
  }

  /** One frame. Returns this.out, updated in place; its kickAges and pulse are valid until the next call. */
  update(dt) {
    this.t += dt
    dt = Math.max(0, Math.min(0.1, dt))
    const o = this.out
    o.kickAges.length = 0
    o.pulse = null
    let bass = 0, mid = 0, high = 0, kick = 0, beat = false, phase = 0, onsetV = 0
    const silent = this.kind === 'ambient' || !this.ctx || this.lastPacketT < 0
      || (this.ctx.currentTime - this.lastPacketT > 0.3)
    if (!silent) {
      const delay = this.visualDelay()
      const lead = delay > 0.012 ? 0.008 : 0
      const heard = this.ctx.currentTime - delay + lead
      const s = this.sample(heard)
      bass = s.bass; mid = s.mid; high = s.high
      const hits = this.kicks.take(heard)
      for (let i = 0; i < hits.length; i++) {
        const a = this.agePool[i] || (this.agePool[i] = {age: 0, s: 0})
        a.age = heard - hits[i].t; a.s = hits[i].s
        o.kickAges.push(a)
      }
      o.pulse = this.pulse.read(heard)
      const tempoOk = this.bpm > 0 && this.conf > 0.2 && this.levelHold > 0.06 && this.onsets.length >= 4
      if (tempoOk) {
        phase = this.phaseAt(heard)
        const idx = this.beatIndex(heard)
        if (idx != null && this.lastIdx != null && idx === this.lastIdx + 1) {
          beat = true
          this.beatCount++
        }
        if (idx != null) this.lastIdx = idx
      }
      this.lastHeard = heard
      for (let i = this.onsets.length - 1; i >= 0; i--) {
        const od = heard - this.onsets[i].t
        if (od > 0.2) break
        if (od < 0) continue
        const period = this.bpm > 0 ? 60 / this.bpm : 0
        const onGrid = tempoOk && period && Math.min(this.phaseAt(this.onsets[i].t), 1 - this.phaseAt(this.onsets[i].t)) * period < 0.04
        if (!onGrid) kick = Math.max(kick, this.onsets[i].s * Math.exp(-od / 0.05))
        if (od < dt + 0.012) onsetV = Math.max(onsetV, this.onsets[i].s)
      }
      if (beat) kick = Math.max(kick, 0.72 + 0.28 * this.conf)
      o.feat = dt > 0 ? this.analyseFrame(dt) : o.feat
    } else {
      this.levelHold *= Math.exp(-dt / 0.4)
      this.lastHeard = 0
      o.feat = null
    }

    const liveTarget = clamp((this.levelHold - 0.05) / 0.16, 0, 1)
    const tau = liveTarget > this.drive ? 0.4 : 0.9
    this.drive += (liveTarget - this.drive) * (1 - Math.exp(-dt / tau))
    const g = this.drive
    const energy = clamp((bass + mid * 0.85 + high * 0.55) / 1.7, 0, 1)
    o.bass = bass * g
    o.mid = mid * g
    o.high = high * g
    o.energy = energy * g
    o.kick = Math.max(0, kick) * Math.max(g, this.levelHold > 0.12 ? g : 0)
    o.onset = onsetV
    o.beat = beat && g > 0.28
    o.beatPhase = g > 0.2 ? phase : (this.t * 0.015) % 1
    o.beatCount = this.beatCount
    const tempoShown = this.conf > 0.14 && g > 0.35 && this.bpm > 0
    if (tempoShown) this.heldBpm = this.bpm
    // Keep the last tempo while music is still playing, instead of dropping to a dash.
    o.bpm = tempoShown ? this.bpm : (this.heldBpm && g > 0.08 ? this.heldBpm : 0)
    o.bpmCoasting = !tempoShown && o.bpm > 0
    o.conf = this.conf
    o.live = g
    o.drive = g
    o.visualDelay = this.visualDelay()
    const hit = (onsetV > 0.88 && energy > 0.62 && Math.random() < 0.1) ? 0.85 : 0
    this.glitch = Math.max(this.glitch - dt * 1.4, hit)
    o.glitch = this.glitch
    return o
  }
}
