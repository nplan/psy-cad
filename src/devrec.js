// =====================================================================================
//  DEV CAPTURE (?dev=1 only) — record what the analyser hears, and what the beat tracker
//  made of it, on one timeline.
//
//  WAV   the live input (tab, mic or file) before any analysis, 16-bit stereo
//  JSON  per rendered frame: time, BPM on the panel, coast, section, wash, lock; plus kicks
//
//  A separate worklet taps the source node, so the analyser and the playback path are the
//  same with and without a recording. Without ?dev=1 none of this is created. Nothing is
//  uploaded: both files are made in the page and saved as downloads.
// =====================================================================================
const MAX_SECONDS = 900          // stops by itself, about 170 MB of samples at 48 kHz
const CHUNK = 4096

const TAP = `
class PsyCadTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.n = 0; this.on = true
    this.buf = new Int16Array(${CHUNK} * 2)
    this.port.onmessage = () => { this.flush(); this.on = false; this.port.postMessage({end: true}) }
  }
  flush() {
    if (!this.n) return
    const part = this.buf.slice(0, this.n * 2)
    this.port.postMessage({part}, [part.buffer])
    this.n = 0
  }
  process(inputs) {
    if (!this.on) return false
    if (!this.told) { this.told = true; this.port.postMessage({t0: currentTime}) }
    // No source right now: write silence, so the timeline has no holes.
    const a = inputs[0] && inputs[0][0], b = inputs[0] && inputs[0][1] || a, q = v => Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
    for (let i = 0; i < 128; i++) {
      this.buf[this.n * 2] = a ? q(a[i]) : 0
      this.buf[this.n * 2 + 1] = a ? q(b[i]) : 0
      if (++this.n === ${CHUNK}) this.flush()
    }
    return true
  }
}
registerProcessor('psycad-tap', PsyCadTap)`

/** 16-bit PCM WAV from interleaved Int16Array parts. */
export function wavBlob(parts, sampleRate, channels = 2) {
  const bytes = parts.reduce((n, p) => n + p.byteLength, 0), h = new DataView(new ArrayBuffer(44))
  const text = (at, s) => { for (let i = 0; i < s.length; i++) h.setUint8(at + i, s.charCodeAt(i)) }
  text(0, 'RIFF'); h.setUint32(4, 36 + bytes, true); text(8, 'WAVEfmt ')
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, channels, true)
  h.setUint32(24, sampleRate, true); h.setUint32(28, sampleRate * channels * 2, true)
  h.setUint16(32, channels * 2, true); h.setUint16(34, 16, true)
  text(36, 'data'); h.setUint32(40, bytes, true)
  return new Blob([h, ...parts], {type: 'audio/wav'})
}

const round = (x, d) => Number.isFinite(x) ? +x.toFixed(d) : null

export function mountDevRecorder({audio, panel, onToast}) {
  const card = document.createElement('section')
  card.className = 'p-card'
  card.id = 'devRec'
  card.innerHTML = `
    <h3>CAPTURE (DEV)</h3>
    <div class="p-btns">
      <button id="bDevRec" class="accent" title="Record the live input. Stop saves a WAV file.">● Record input</button>
      <button id="bDevJson" title="Beat tracker state over the recorded span" disabled>Export beat JSON</button>
    </div>`
  const meters = panel.querySelector('#pMeters')
  meters ? meters.after(card) : panel.prepend(card)
  const bRec = card.querySelector('#bDevRec'), bJson = card.querySelector('#bDevJson')
  const readyFor = new WeakSet()     // contexts that already have the tap module
  let rec = null                     // the recording: running, or the last finished one
  let busy = false

  const save = (blob, name) => {
    const url = URL.createObjectURL(blob)
    Object.assign(document.createElement('a'), {href: url, download: name}).click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  const label = () => {
    const s = rec && rec.running ? Math.floor(rec.samples / rec.rate) : 0
    const text = rec && rec.running ? `■ Stop and save · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '● Record input'
    if (bRec.textContent !== text) bRec.textContent = text
    bJson.disabled = !(rec && rec.rows.length)
  }

  async function start() {
    if (!audio.ctx || !audio.node) { onToast('Start Tab, Mic or a file first'); return }
    const ctx = audio.ctx
    if (!ctx.audioWorklet) { onToast('Recording needs AudioWorklet support'); return }
    if (!readyFor.has(ctx)) {
      const url = URL.createObjectURL(new Blob([TAP], {type: 'application/javascript'}))
      await ctx.audioWorklet.addModule(url)
      URL.revokeObjectURL(url)
      readyFor.add(ctx)
    }
    const node = new AudioWorkletNode(ctx, 'psycad-tap', {numberOfOutputs: 1, outputChannelCount: [1]})
    const r = rec = {
      running: true, node, from: null, t0: null, rate: ctx.sampleRate, samples: 0, parts: [], rows: [], kicks: [], sources: [],
      name: 'psycad-capture-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'),
    }
    node.port.onmessage = ({data}) => {
      if (data.t0 != null) r.t0 = data.t0
      if (data.part) { r.parts.push(data.part); r.samples += data.part.length / 2 }
      if (data.end) finish(r)
    }
    node.connect(ctx.destination)   // its output is silent; this only keeps it running
    attach(r)
    label()
  }

  /** Follow the current source, also when it is switched during a recording. */
  function attach(r) {
    if (audio.node === r.from) return
    r.from = audio.node
    if (r.from) r.from.connect(r.node)
    r.sources.push({t: r.t0 == null ? 0 : round(audio.ctx.currentTime - r.t0, 3), kind: audio.kind})
  }

  function stop() {
    if (!rec || !rec.running) return
    rec.running = false
    rec.node.port.postMessage('stop')
    label()
  }

  function finish(r) {
    try { r.from && r.from.disconnect(r.node) } catch (e) {}
    r.node.disconnect()
    save(wavBlob(r.parts, r.rate), r.name + '.wav')
    r.seconds = r.samples / r.rate
    r.parts = []                     // saved; only the tracker log is still needed
    onToast(`Saved ${r.name}.wav · ${Math.round(r.seconds)} s`)
  }

  const guard = fn => async () => {
    if (busy) return
    busy = true
    try { await fn() } catch (e) { onToast('Capture failed: ' + (e.message || e), 5000) }
    busy = false
  }
  bRec.addEventListener('click', guard(async () => rec && rec.running ? stop() : start()))
  bJson.addEventListener('click', () => {
    if (!rec) return
    const cols = ['t', 'bpm', 'shown', 'coast', 'section', 'wash', 'locked', 'trackerBpm', 'trackerConf', 'moodBpm']
    save(new Blob([JSON.stringify({
      about: 'Psy-CAD beat tracker log. Times are seconds from the start of the WAV with the same name. '
        + 'shown = BPM on the panel in Club style (null = dash). Club columns are null while the style is Mood.',
      wav: rec.name + '.wav', sampleRate: rec.rate, seconds: round(rec.samples / rec.rate, 3), sources: rec.sources, columns: cols,
      rows: rec.rows, kicks: rec.kicks,
    })], {type: 'application/json'}), rec.name + '.json')
    onToast(`Saved ${rec.name}.json`)
  })

  return {
    /** Once per rendered frame, after the Club director. Read-only. */
    frame(raw, club) {
      const r = rec
      if (!r || !r.running) return
      attach(r)
      label()
      if (r.t0 == null) return
      // The moment the listener hears, which is what this frame shows.
      const t = (audio.lastHeard || audio.ctx.currentTime) - r.t0
      if (t < 0) return
      const p = raw.pulse
      r.rows.push([round(t, 4), club ? round(club.bpm, 2) : null, club && club.bpm ? Math.round(club.bpm) : null, club ? club.coasting : null,
        club ? club.section : null, club ? round(club.wash, 3) : null, club ? club.locked : null,
        p ? round(p.bpm, 2) : null, p ? round(p.conf, 3) : null, round(raw.bpm, 2)])
      for (const k of raw.kickAges) if (t - k.age >= 0) r.kicks.push([round(t - k.age, 4), round(k.s, 3)])
      if (r.samples > MAX_SECONDS * r.rate) stop()
    },
  }
}
