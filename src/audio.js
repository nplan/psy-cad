// =====================================================================================
//  AUDIO — sources (file / mic / tab capture / ambient), band analysis with auto-gain,
//  spectral-flux onset detection, autocorrelation tempo + phase-locked beat clock.
// =====================================================================================
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const lerp = (a, b, k) => a + (b - a) * k
const ENV_LEN = 900             // onset-envelope history (~9-10 s)
const HOP = 512

// Runs on the audio thread: band log-energy differences every 512 samples -> onset strength.
// Sample-accurate regardless of how fast the page renders.
const WORKLET = `
class PcbvizOnset extends AudioWorkletProcessor {
  constructor(){ super(); const sr = sampleRate;
    this.aL = 1 - Math.exp(-2*Math.PI*160/sr); this.aH = 1 - Math.exp(-2*Math.PI*2500/sr);
    this.lp = 0; this.hs = 0; this.eL = 0; this.eM = 0; this.eH = 0; this.n = 0; this.pL = -14; this.pM = -14; this.pH = -14; this.buf = [] }
  process(inputs){
    const inp = inputs[0]; if (!inp || !inp[0]) return true
    const a = inp[0], b = inp[1]
    for (let i = 0; i < a.length; i++) {
      const x = b ? .5*(a[i]+b[i]) : a[i]
      this.lp += this.aL*(x - this.lp); this.hs += this.aH*(x - this.hs); const h = x - this.hs
      this.eL += this.lp*this.lp; this.eM += x*x; this.eH += h*h
      if (++this.n >= ${HOP}) {
        const L = Math.log(1e-7 + this.eL/${HOP}), M = Math.log(1e-7 + this.eM/${HOP}), H = Math.log(1e-7 + this.eH/${HOP})
        const lvl = this.eM/${HOP}
        let o = 1.6*Math.max(0, L - this.pL) + Math.max(0, M - this.pM) + .5*Math.max(0, H - this.pH)
        if (lvl < 1e-6) o = 0
        this.pL = L; this.pM = M; this.pH = H
        this.buf.push(o); this.n = 0; this.eL = this.eM = this.eH = 0
        if (this.buf.length >= 4) { this.port.postMessage(this.buf); this.buf = [] }
      }
    }
    return true
  }
}
registerProcessor('pcbviz-onset', PcbvizOnset)`

export class AudioEngine {
  constructor(cfg = {}) {
    this.cfg = cfg
    this.kind = 'ambient'; this.label = 'AMBIENT'
    this.ctx = null; this.an = null; this.node = null; this.stream = null; this.el = null
    this.env = new Float32Array(ENV_LEN); this.envPos = 0; this.envAcc = 0; this.rate = 100; this.wk = null; this.pendingOnset = 0
    this.envMean = .5
    this.prevSpec = null; this.fluxHist = []; this.lastOnset = -1
    this.ag = {bass: .1, mid: .1, high: .05, flux: .02}
    this.bpm = 0; this.conf = 0; this.cand = 0; this.candN = 0; this.tempoT = 0
    this.phase = 0; this.beatCount = 0
    this.live = 0; this.silentT = 0; this.t = 0
    this.out = {bass: 0, mid: .3, high: .1, energy: .4, kick: 0, onset: 0, beat: false, beatPhase: 0, beatCount: 0, bpm: 0, conf: 0, live: 0, glitch: 0}
    this.onChange = () => {}
  }
  async ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)()
      this.an = this.ctx.createAnalyser(); this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0.15
      this.freq = new Uint8Array(this.an.frequencyBinCount)
      try {
        const url = URL.createObjectURL(new Blob([WORKLET], {type: 'application/javascript'}))
        await this.ctx.audioWorklet.addModule(url)
        this.wk = new AudioWorkletNode(this.ctx, 'pcbviz-onset', {numberOfOutputs: 1, outputChannelCount: [1]})
        const mute = this.ctx.createGain(); mute.gain.value = 0; this.wk.connect(mute); mute.connect(this.ctx.destination)
        this.wk.port.onmessage = e => { for (const v of e.data) this.onEnv(v) }
        this.rate = this.ctx.sampleRate / HOP
      } catch (e) { console.info('AudioWorklet unavailable, using frame-rate onset detection', e); this.wk = null; this.rate = 100 }
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }
  connectSource(node) { this.node = node; node.connect(this.an); if (this.wk) node.connect(this.wk) }
  // one onset-envelope sample from the worklet (audio-thread accurate)
  onEnv(v) {
    this.env[this.envPos] = v; this.envPos = (this.envPos + 1) % ENV_LEN
    this.envMean = this.envMean * .985 + v * .015
    const h = this.fluxHist; h.push(v); if (h.length > 40) h.shift()
    const avg = h.reduce((s, x) => s + x, 0) / h.length
    if (v > avg * 1.6 + this.envMean * .3 + .05 && this.t - this.lastOnset > .1) { this.lastOnset = this.t; this.pendingOnset = Math.max(this.pendingOnset, Math.min(1, (v - avg) / (avg * 3 + .2))) }
  }
  stop() {
    try { this.node && this.node.disconnect() } catch (e) {}
    try { this.an && this.an.disconnect() } catch (e) {}
    this.fluxHist = []; this.pendingOnset = 0
    this.node = null
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null }
    if (this.el) { this.el.pause(); URL.revokeObjectURL(this.el.src); this.el = null }
    this.prevSpec = null; this.env.fill(0); this.bpm = 0; this.conf = 0; this.live = 0
  }
  set(kind, label) { this.kind = kind; this.label = label; this.onChange(kind, label) }
  useAmbient() { this.stop(); this.set('ambient', 'AMBIENT') }
  async useFile(file) {
    await this.ensure(); this.stop()
    const el = new Audio(); el.src = URL.createObjectURL(file); el.loop = !!this.cfg.loopFile
    this.connectSource(this.ctx.createMediaElementSource(el)); this.an.connect(this.ctx.destination)
    this.el = el; el.play().catch(() => {})
    this.set('file', file.name.replace(/\.[^.]+$/, '').slice(0, 42).toUpperCase() || 'FILE')
  }
  async useStream(kind) {
    await this.ensure()
    const ac = {echoCancellation: false, noiseSuppression: false, autoGainControl: false}
    let s
    if (kind === 'mic') s = await navigator.mediaDevices.getUserMedia({audio: ac})
    else {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) throw new Error('Tab / system audio capture is not supported in this browser — use Mic or a file')
      s = await navigator.mediaDevices.getDisplayMedia({video: true, audio: ac, systemAudio: 'include'})
      s.getVideoTracks().forEach(t => t.enabled = false)
      if (!s.getAudioTracks().length) { s.getTracks().forEach(t => t.stop()); throw new Error('No audio was shared — pick a tab and tick "Share tab audio"') }
    }
    this.stop(); this.stream = s
    this.connectSource(this.ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())))
    s.getAudioTracks()[0].onended = () => this.useAmbient()
    this.set(kind, kind === 'mic' ? 'MIC / LINE-IN' : 'TAB AUDIO')
  }
  togglePlay() { if (this.el) this.el.paused ? this.el.play() : this.el.pause() }

  // ---------------- analysis ----------------
  analyse(dt) {
    const an = this.an, f = this.freq
    an.getByteFrequencyData(f)
    const hz = this.ctx.sampleRate / an.fftSize, n = f.length
    const band = (a, b) => { let s = 0, c = 0; for (let i = Math.max(1, a / hz | 0); i <= Math.min(n - 1, Math.ceil(b / hz)); i++) { s += f[i]; c++ } return c ? s / c / 255 : 0 }
    const bass = band(30, 150), mid = band(300, 2500), high = band(4000, 14000)
    // spectral flux on log-ish magnitudes, bass-weighted
    if (!this.prevSpec) this.prevSpec = new Float32Array(n)
    let flux = 0, fluxLo = 0
    const top = Math.min(n - 1, 9000 / hz | 0), loTop = 200 / hz | 0
    for (let i = 1; i < top; i++) {
      const v = f[i] / 255, d = v - this.prevSpec[i]
      if (d > 0) { const w = i < loTop ? 2.5 : 1; flux += d * w; if (i < loTop) fluxLo += d }
      this.prevSpec[i] = v
    }
    flux /= top
    const level = bass + mid + high
    return {bass, mid, high, flux, fluxLo, level}
  }

  pushEnv(v, dt) {
    this.envAcc += dt * this.rate
    while (this.envAcc >= 1) { this.env[this.envPos] = v; this.envPos = (this.envPos + 1) % ENV_LEN; this.envAcc -= 1 }
  }
  envAt(back) { // back = samples into the past (float)
    const p = this.envPos - 1 - back, i0 = Math.floor(p), fr = p - i0
    const a = this.env[((i0 % ENV_LEN) + ENV_LEN) % ENV_LEN], b = this.env[(((i0 + 1) % ENV_LEN) + ENV_LEN) % ENV_LEN]
    return a + (b - a) * fr
  }
  estimateTempo() {
    const R = this.rate, L = Math.min(ENV_LEN - 10, Math.round(7 * R)), x = new Float32Array(L); let mean = 0
    for (let i = 0; i < L; i++) { x[i] = this.envAt(i); mean += x[i] } mean /= L
    let e0 = 0; for (let i = 0; i < L; i++) { x[i] -= mean; e0 += x[i] * x[i] }
    if (e0 < 1e-6) { this.conf *= .8; return }
    const minLag = Math.floor(60 / 185 * R), maxLag = Math.ceil(60 / 62 * R)
    const r = new Float32Array(maxLag + 2)
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) { let s = 0; for (let i = 0; i < L - lag; i++) s += x[i] * x[i + lag]; r[lag] = s / (L - lag) * L / e0 }
    let best = -1, bestS = -1e9
    for (let lag = minLag; lag <= maxLag; lag++) {
      const bpm = 60 * R / lag
      const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / (this.cfg.tempoPrior || 120)) / 0.85, 2))
      // reward lags whose double is also periodic (comb), helps against off-beat locks
      const s = (r[lag] + 0.5 * (r[Math.min(maxLag + 1, lag * 2)] || 0)) * w
      if (s > bestS && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { bestS = s; best = lag }
    }
    if (best < 0) { this.conf *= .8; return }
    const a = r[best - 1], b = r[best], c = r[best + 1], den = a - 2 * b + c
    const lagF = best + (den ? clamp(0.5 * (a - c) / den, -.5, .5) : 0)
    const bpm = 60 * R / lagF
    const conf = clamp(b, 0, 1)
    this.conf = lerp(this.conf, conf, .35)
    if (!this.bpm || Math.abs(bpm - this.bpm) / this.bpm < 0.04) { this.bpm = this.bpm ? lerp(this.bpm, bpm, .3) : bpm; this.candN = 0 }
    else if (Math.abs(bpm - this.cand) / bpm < 0.04) { if (++this.candN >= 3) { this.bpm = bpm; this.candN = 0 } }
    else { this.cand = bpm; this.candN = 1 }
    // phase: comb over the period, find where the beats sit
    const P = 60 * R / this.bpm, steps = Math.max(8, Math.round(P))
    let bp = 0, bs = -1
    for (let s = 0; s < steps; s++) {
      const off = s * P / steps; let sum = 0
      for (let k = 0; k < 6; k++) sum += this.envAt(off + k * P) * (1 - k * .1)
      if (sum > bs) { bs = sum; bp = off }
    }
    const lag = this.wk ? (this.ctx.baseLatency || 0) * 0 : 0
    const measured = ((bp / P) + lag) % 1        // fraction of a beat elapsed since the last detected beat
    let err = ((measured - this.phase + 1.5) % 1) - .5
    if (this.conf > .12) this.phase = (this.phase + err * .35 + 1) % 1
  }

  update(dt) {
    this.t += dt
    const o = this.out
    let bass, mid, high, energy, kick = 0, onsetV = 0, live = 0
    if (this.kind !== 'ambient' && this.an) {
      const a = this.analyse(dt)
      const ag = this.ag
      ag.bass = Math.max(a.bass, ag.bass * .9975, .04); ag.mid = Math.max(a.mid, ag.mid * .9975, .03); ag.high = Math.max(a.high, ag.high * .9975, .015)
      ag.flux = Math.max(a.flux, ag.flux * .998, .004)
      bass = clamp(a.bass / ag.bass, 0, 1) ** 2; mid = clamp(a.mid / ag.mid, 0, 1); high = clamp(a.high / ag.high, 0, 1) ** 1.6
      if (this.wk) { onsetV = this.pendingOnset ? clamp(this.pendingOnset, .2, 1) : 0; this.pendingOnset = 0 }
      else {
        const fl = a.flux / ag.flux
        this.pushEnv(fl, dt)
        this.fluxHist.push(fl); if (this.fluxHist.length > 30) this.fluxHist.shift()
        const avg = this.fluxHist.reduce((s, v) => s + v, 0) / this.fluxHist.length
        if (fl > avg * 1.45 + .08 && this.t - this.lastOnset > .11) { this.lastOnset = this.t; onsetV = clamp((fl - avg) * 1.6, .2, 1) }
      }
      this.tempoT += dt
      if (this.tempoT > .5) { this.tempoT = 0; this.estimateTempo() }
      live = a.level > .02 ? 1 : 0
      energy = clamp((bass + mid + high) / 1.8, 0, 1)
      kick = onsetV
    }
    this.live = lerp(this.live, live, clamp(dt * (live ? 3 : .6), 0, 1))
    // ---- ambient generator (also used when the live input goes quiet) ----
    const amb = this.ambient(dt)
    const L = this.live
    const tempoOk = L > .5 && this.bpm > 0 && this.conf > .12
    const bpm = tempoOk ? this.bpm : amb.bpm
    const prevPhase = this.phase
    this.phase += dt * bpm / 60
    let beat = false
    if (this.phase >= 1) { this.phase -= 1; this.beatCount++; beat = true }
    void prevPhase
    if (L > .02) {
      o.bass = lerp(amb.bass, bass, L); o.mid = lerp(amb.mid, mid, L); o.high = lerp(amb.high, high, L)
      o.energy = lerp(amb.energy, energy, L)
      const beatKick = tempoOk && beat ? .55 : 0
      o.kick = Math.max(o.kick - dt * 3.5, lerp(amb.kick, Math.max(kick, beatKick * this.conf * 1.5), L))
    } else {
      o.bass = amb.bass; o.mid = amb.mid; o.high = amb.high; o.energy = amb.energy
      o.kick = Math.max(o.kick - dt * 3.5, beat ? amb.accent : 0)
    }
    o.onset = onsetV; o.beat = beat; o.beatPhase = this.phase; o.beatCount = this.beatCount
    o.bpm = tempoOk ? this.bpm : 0; o.conf = this.conf; o.live = L
    // glitch cue: big transient on top of high energy
    o.glitch = Math.max(o.glitch - dt * 2.5, (onsetV > .85 && o.energy > .6 && Math.random() < .35) ? 1 : 0)
    return o
  }

  ambient(dt) {
    // generic slow breathing pulse with drifting swells — not tied to any song
    const t = this.t, bpm = this.cfg.ambientBpm || 84
    const ph = this.phase
    const swell = .5 + .5 * Math.sin(t * Math.PI * 2 / 34) * Math.sin(t * Math.PI * 2 / 21 + 1)
    const breath = Math.exp(-ph * 3.2)
    return {
      bpm,
      bass: (.25 + .45 * swell) * breath,
      mid: clamp(.3 + .25 * swell + .1 * Math.sin(t * .37), 0, 1),
      high: clamp(.08 + .2 * swell * Math.exp(-((ph * 2) % 1) * 6) + .05 * Math.sin(t * 1.3), 0, 1),
      energy: .35 + .35 * swell,
      kick: 0,
      accent: .25 + .45 * swell,
    }
  }
}
