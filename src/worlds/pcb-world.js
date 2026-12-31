// =====================================================================================
//  WORLD 1: PCB — Infinite 3D fly-through of CERN WREN-V (12 copper layers + 4.9k vias)
//  Lazy-loads data/wren-v.bin (477 KB deflated), pre-baked from KiCad 9 vme-wren.kicad_pcb.
// =====================================================================================
import {fetchPsyz, mat4Plane, wrapPhase, inWindow} from '../fly3d.js'

// Below this slider value the tunnels are Off (brightness would be < 0.01% anyway).
const VIA_OFF = 0.01
const VIA_DEFAULT = 0.4

const hash1 = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s) }

// Map the 12 copper layers to rich palette roles (0..5) so every layer in the stack reads distinctly
const LAYER_ROLES = [
  0, // L00 F.Cu     (Top signal)
  2, // L01 In1.Cu   (L2GND plane)
  1, // L02 In2.Cu   (L3 signal)
  5, // L03 In3.Cu   (L4GND plane)
  0, // L04 In4.Cu   (L5 signal)
  4, // L05 In5.Cu   (L6PWR plane)
  2, // L06 In6.Cu   (L7PWR plane)
  1, // L07 In7.Cu   (L8 signal)
  5, // L08 In8.Cu   (L9GND plane)
  0, // L09 In9.Cu   (L10 signal)
  2, // L10 In10.Cu  (L11GND plane)
  1, // L11 B.Cu     (Bottom signal)
]

const planeMat = new Float32Array(16)

/**
 * Distance along the copper from one end of each connected group of tracks, so a signal runs
 * through a whole net, corners and branches included. tracks: [x0, y0, x1, y1, ...], sorted.
 */
function copperPaths(tracks) {
  const nodes = new Map(), ids = [], out = new Float32Array(tracks.length * 2)
  const node = (x, y) => {
    const key = Math.round((x + 8) * 1e5) * 4194304 + Math.round((y + 8) * 1e5)
    let i = nodes.get(key)
    if (i === undefined) { i = ids.length; nodes.set(key, i); ids.push([]) }
    return i
  }
  const ends = tracks.map((t, i) => {
    const a = node(t[0], t[1]), b = node(t[2], t[3])
    ids[a].push(i); ids[b].push(i)
    return [a, b]
  })
  const dist = new Float64Array(ids.length).fill(-1), done = new Uint8Array(tracks.length)
  const walk = start => {
    dist[start] = 0
    const queue = [start]
    for (let q = 0; q < queue.length; q++) for (const i of ids[queue[q]]) {
      if (done[i]) continue
      done[i] = 1
      const from = queue[q], [a, b] = ends[i], to = a === from ? b : a, t = tracks[i]
      const d0 = dist[from], d1 = d0 + Math.hypot(t[2] - t[0], t[3] - t[1])
      out[i * 2] = a === from ? d0 : d1; out[i * 2 + 1] = a === from ? d1 : d0
      if (dist[to] < 0) { dist[to] = d1; queue.push(to) }
    }
  }
  for (let i = 0; i < ids.length; i++) if (ids[i].length === 1 && dist[i] < 0) walk(i)   // from open ends
  for (let i = 0; i < ids.length; i++) if (dist[i] < 0) walk(i)                          // closed loops
  return out
}

export class PcbFlyWorld {
  constructor(fly) {
    this.fly = fly
    this.ready = false
    this.meta = {
      id: 'pcb3d',
      name: 'CERN WREN-V (12-Layer PCB)',
      credit: 'Board: CERN WREN-V (CERN-OHL-W-2.0)',
      dataUrl: 'data/wren-v.bin',
    }
    this.layers = []
    this.viasCols = null
    this.viaRingsTop = null
    this.viaRingsBot = null
    this.silkTop = null
    this.silkBot = null
    this.edge = null
    this.boardW = 160.13
    this.boardH = 233.47
    this.scaleX = 1.46
    this.scaleY = 1.0
    this.stats = {}
  }

  async load(onStatus) {
    if (this.ready) return
    onStatus && onStatus('FETCHING CERN WREN-V')
    const rawBuf = await fetchPsyz(this.meta.dataUrl)
    onStatus && onStatus('BUILDING 12-LAYER STACK')
    this.parseAndUpload(rawBuf)
    this.ready = true
  }

  parseAndUpload(buf) {
    const dv = new DataView(buf)
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
    if (magic !== 'WRN3') throw new Error('Invalid WREN-V binary: ' + magic)
    this.boardW = dv.getFloat32(8, true)
    this.boardH = dv.getFloat32(12, true)
    const numLayers = dv.getUint32(16, true)
    const numVias = dv.getUint32(20, true)
    const numSilkTop = dv.getUint32(24, true)
    const numSilkBot = dv.getUint32(28, true)
    const numEdge = dv.getUint32(32, true)

    // Rotate 90° so the 233mm long edge runs horizontally along X and 160mm along Y
    // Generous world scale so traces, BGA fanouts, pads & vias fill the viewport crisply
    const aspect = this.boardH / Math.max(1, this.boardW) // ~1.458
    this.scaleY = 1.60
    this.scaleX = aspect * this.scaleY
    const mmToWorld = (2.0 * this.scaleY) / this.boardW

    const toXY = (qx, qy) => {
      const u = qx / 65535
      const v = qy / 65535
      return [(v - 0.5) * 2.0 * this.scaleX, (0.5 - u) * 2.0 * this.scaleY]
    }

    const dir = []
    let dirOff = 64
    for (let l = 0; l < numLayers; l++) {
      dir.push({
        nTracks: dv.getUint32(dirOff, true),
        nPours: dv.getUint32(dirOff + 4, true),
        nPads: dv.getUint32(dirOff + 8, true),
      })
      dirOff += 12
    }

    let off = 64 + numLayers * 12
    const u16 = () => { const v = dv.getUint16(off, true); off += 2; return v }

    let totTracks = 0, totPours = 0, totPads = 0
    this.layers = []

    for (let l = 0; l < numLayers; l++) {
      const {nTracks, nPours, nPads} = dir[l]
      totTracks += nTracks; totPours += nPours; totPads += nPads
      const role = LAYER_ROLES[l % LAYER_ROLES.length]

      // Read tracks and sort by descending length so density knob keeps major buses first
      const trTmp = new Array(nTracks)
      for (let i = 0; i < nTracks; i++) {
        const [x0, y0] = toXY(u16(), u16())
        const [x1, y1] = toXY(u16(), u16())
        const wMm = u16() / 1000
        const net = u16()
        const len2 = (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)
        trTmp[i] = [x0, y0, x1, y1, Math.max(0.0022, wMm * mmToWorld * 1.15), net, len2]
      }
      trTmp.sort((a, b) => b[6] - a[6])
      const trArr = new Float32Array(nTracks * 10)
      const baseAlpha = (l === 0 || l === numLayers - 1) ? 0.62 : 0.48
      for (let i = 0; i < nTracks; i++) {
        const t = trTmp[i], k = i * 10
        trArr[k] = t[0]; trArr[k + 1] = t[1]; trArr[k + 2] = 0
        trArr[k + 3] = t[2]; trArr[k + 4] = t[3]; trArr[k + 5] = 0
        trArr[k + 6] = t[4] * 0.84; trArr[k + 7] = baseAlpha
        trArr[k + 8] = role; trArr[k + 9] = (t[5] * 0.6180339887) % 1
      }

      // Read decimated pours (copper planes)
      const prTmp = new Array(nPours)
      for (let i = 0; i < nPours; i++) {
        const [x0, y0] = toXY(u16(), u16())
        const [x1, y1] = toXY(u16(), u16())
        const net = u16()
        const len2 = (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)
        prTmp[i] = [x0, y0, x1, y1, net, len2]
      }
      prTmp.sort((a, b) => b[5] - a[5])
      const prArr = new Float32Array(nPours * 10)
      for (let i = 0; i < nPours; i++) {
        const p = prTmp[i], k = i * 10
        prArr[k] = p[0]; prArr[k + 1] = p[1]; prArr[k + 2] = 0
        prArr[k + 3] = p[2]; prArr[k + 4] = p[3]; prArr[k + 5] = 0
        prArr[k + 6] = 0.0022; prArr[k + 7] = 0.22
        prArr[k + 8] = role; prArr[k + 9] = (p[4] * 0.6180339887) % 1
      }

      // Read pads (SMD + THT)
      const pdArr = new Float32Array(nPads * 10)
      for (let i = 0; i < nPads; i++) {
        const [cx, cy] = toXY(u16(), u16())
        const hxMm = u16() / 1000, hyMm = u16() / 1000
        const ang = (u16() / 65535) * Math.PI * 2 + Math.PI * 0.5
        const flags = u16()
        const net = u16()
        const isRound = flags & 1
        const k = i * 10
        pdArr[k] = cx; pdArr[k + 1] = cy; pdArr[k + 2] = 0
        pdArr[k + 3] = Math.max(0.0038, hxMm * mmToWorld)
        pdArr[k + 4] = Math.max(0.0038, hyMm * mmToWorld)
        pdArr[k + 5] = ang
        pdArr[k + 6] = isRound ? 1.0 : 0.0
        pdArr[k + 7] = 3.0 // pad palette role
        pdArr[k + 8] = (net * 0.6180339887) % 1
        pdArr[k + 9] = 0.52
      }

      this.layers.push({
        idx: l,
        tracks: nTracks ? this.fly.createLineVAO(trArr, null, null, copperPaths(trTmp)) : null,
        pours: nPours ? this.fly.createLineVAO(prArr) : null,
        pads: nPads ? this.fly.createQuadVAO(pdArr) : null,
      })
    }

    // Vias -> 3D vertical columns spanning layer l0..l1 (shuffle deterministically so density slices uniformly across the board!)
    const viaRecs = new Array(numVias)
    for (let i = 0; i < numVias; i++) {
      const [vx, vy] = toXY(u16(), u16())
      const szMm = u16() / 1000
      const drMm = u16() / 1000
      const span = u16()
      const l0 = span & 255
      const l1 = Math.max(l0 + 1, (span >> 8) & 255)
      const net = u16()
      viaRecs[i] = [vx, vy, szMm, drMm, l0, l1, net, hash1(i * 1.618 + vx * 13.7)]
    }
    // Larger-drill THT barrels first, then evenly distributed vias across the whole board
    viaRecs.sort((a, b) => (b[3] > 0.5 ? 1 : 0) - (a[3] > 0.5 ? 1 : 0) || a[7] - b[7])

    const viaLineArr = new Float32Array(numVias * 10)
    const viaRingTopArr = new Float32Array(numVias * 10)
    const viaRingBotArr = new Float32Array(numVias * 10)
    for (let i = 0; i < numVias; i++) {
      const [vx, vy, szMm, drMm, l0, l1, net] = viaRecs[i]
      const seed = (net * 0.6180339887 + i * 0.0031) % 1
      const rWorld = Math.max(0.0045, szMm * 0.5 * mmToWorld * 1.15)

      const k = i * 10
      // Every via becomes a continuous column through this board and across the
      // gap into the same via on the next identical repeat (period index 12.15).
      viaLineArr[k] = vx; viaLineArr[k + 1] = vy; viaLineArr[k + 2] = l0
      viaLineArr[k + 3] = vx; viaLineArr[k + 4] = vy; viaLineArr[k + 5] = l0 + 12.15
      viaLineArr[k + 6] = Math.max(0.0022, Math.min(0.0058, drMm * mmToWorld * 0.95))
      viaLineArr[k + 7] = 0.40
      viaLineArr[k + 8] = 4.0 // via role
      viaLineArr[k + 9] = seed

      viaRingTopArr[k] = vx; viaRingTopArr[k + 1] = vy; viaRingTopArr[k + 2] = l0
      viaRingTopArr[k + 3] = rWorld; viaRingTopArr[k + 4] = rWorld; viaRingTopArr[k + 5] = 0
      viaRingTopArr[k + 6] = 2.0; viaRingTopArr[k + 7] = 4.0; viaRingTopArr[k + 8] = seed; viaRingTopArr[k + 9] = 0.50

      viaRingBotArr[k] = vx; viaRingBotArr[k + 1] = vy; viaRingBotArr[k + 2] = l1
      viaRingBotArr[k + 3] = rWorld; viaRingBotArr[k + 4] = rWorld; viaRingBotArr[k + 5] = 0
      viaRingBotArr[k + 6] = 2.0; viaRingBotArr[k + 7] = 4.0; viaRingBotArr[k + 8] = seed; viaRingBotArr[k + 9] = 0.50
    }
    this.viasCols = numVias ? this.fly.createLineVAO(viaLineArr) : null
    this.viaRingsTop = numVias ? this.fly.createQuadVAO(viaRingTopArr) : null
    this.viaRingsBot = numVias ? this.fly.createQuadVAO(viaRingBotArr) : null

    const readSimpleLines = (count, width, alpha, role) => {
      if (!count) return null
      const arr = new Float32Array(count * 10)
      for (let i = 0; i < count; i++) {
        const [x0, y0] = toXY(u16(), u16())
        const [x1, y1] = toXY(u16(), u16())
        const k = i * 10
        arr[k] = x0; arr[k + 1] = y0; arr[k + 2] = 0
        arr[k + 3] = x1; arr[k + 4] = y1; arr[k + 5] = 0
        arr[k + 6] = width; arr[k + 7] = alpha
        arr[k + 8] = role; arr[k + 9] = (i * 0.6180339887) % 1
      }
      return this.fly.createLineVAO(arr)
    }

    this.silkTop = readSimpleLines(numSilkTop, 0.0020, 0.22, 5.0)
    this.silkBot = readSimpleLines(numSilkBot, 0.0020, 0.18, 5.0)
    this.edge = readSimpleLines(numEdge, 0.0065, 0.58, 3.0)

    this.stats = {
      layers: numLayers,
      tracks: totTracks,
      pours: totPours,
      pads: totPads,
      vias: numVias,
      silk: numSilkTop + numSilkBot,
      edge: numEdge,
    }
  }

  /** Render infinite stacked WREN-V boards ahead of the flying camera (flying toward -Z) */
  render(ctx) {
    if (!this.ready) return
    const {gl} = this.fly
    const {cfg, flyZ, frame} = ctx
    const L = cfg.layers

    const layerGap = 0.46 * (cfg.pcbSpacing ?? 1)
    const stackSpan = 11 * layerGap
    // 11 copper gaps + 1.15 bridge. Via columns are authored to index 12.15 so
    // they meet the next repeat with no break, mirror, or pop.
    const stackPeriod = 12.15 * layerGap
    const fogEnd = frame.fogEnd
    const density = Math.max(0.15, Math.min(1.0, cfg.pcbDensity ?? 1))
    // Via tunnels: the slider sets brightness on a perceptual (squared) curve, so the
    // low end has fine control and 0 fades smoothly to Off. Width only trims a little.
    const viaLevel = Math.max(0, cfg.flyVias ?? VIA_DEFAULT)
    const viaAlpha = viaLevel * viaLevel
    const viaOn = viaLevel > VIA_OFF
    const viaWidth = 0.72 + 0.28 * Math.min(viaLevel, 1)
    const pourAmt = cfg.pcbPour ?? 1

    const kMin = Math.floor((flyZ - stackSpan - 0.5) / stackPeriod)
    const kMax = Math.floor((flyZ + fogEnd) / stackPeriod)

    const pLine = this.fly.progLine
    const pQuad = this.fly.progQuad

    // Camera-relative placement: a plane at flight distance d sits at view z = flyZ - d.
    // Computed in JS doubles, so the float32 model matrix only ever holds small numbers.
    const zRel = d => flyZ - d
    // Every repeat shares one frame (no flip, rotation, or offset) so via columns stay collinear.
    // One matrix for all planes: each is uploaded before the next is made.
    const plane = (d, zScale = 1) => mat4Plane(0, 0, zRel(d), 0, 1, 1, zScale, planeMat)

    const drawLines = (vaoObj, model, frac = 1.0, hueExtra = 0) => {
      if (!vaoObj || !vaoObj.count) return
      const n = Math.max(1, Math.floor(vaoObj.count * frac))
      gl.uniformMatrix4fv(pLine.u.uModel, false, model)
      gl.uniform1f(pLine.u.uHue, wrapPhase(frame.hue + hueExtra))
      gl.bindVertexArray(vaoObj.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n)
    }

    const drawQuads = (vaoObj, model, frac = 1.0, hueExtra = 0) => {
      if (!vaoObj || !vaoObj.count) return
      const n = Math.max(1, Math.floor(vaoObj.count * frac))
      gl.uniformMatrix4fv(pQuad.u.uModel, false, model)
      gl.uniform1f(pQuad.u.uHue, wrapPhase(frame.hue + hueExtra))
      gl.bindVertexArray(vaoObj.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n)
    }

    // ---- Pass 1: All line geometry (tracks, pours, silk, edge cuts, 3D via tunnels) ----
    this.fly.bindCommon(pLine, frame)
    this.fly.signals(pLine, 1, 0)   // on tracks and vias only

    for (let k = kMin; k <= kMax; k++) {
      const stackD0 = k * stackPeriod // positive distance along flight path
      const hueOff = k * 0.37

      // Continuous via tunnels. Always the full set — width/brightness only, never a subset.
      // Via z is authored in layer-index units, so the model scales z by -layerGap.
      if (L.drill && viaOn && this.viasCols) {
        const dEnd = stackD0 + stackPeriod
        if (dEnd > flyZ - 0.2 && stackD0 < flyZ + fogEnd && inWindow(frame, stackD0 - flyZ, dEnd - flyZ)) {
          gl.uniform1f(pLine.u.uLineWidth, frame.lineWidth * viaWidth)
          gl.uniform1f(pLine.u.uAlphaMul, viaAlpha)
          this.fly.signals(pLine, layerGap, 0.5)   // via columns: signals between the layers
          drawLines(this.viasCols, plane(stackD0, -layerGap), 1, hueOff + 0.25)
          this.fly.signals(pLine, 1, 0)
          gl.uniform1f(pLine.u.uAlphaMul, 1)
          gl.uniform1f(pLine.u.uLineWidth, frame.lineWidth)
        }
      }

      // Silkscreen planes just outside F.Cu and B.Cu
      if (L.silk) {
        const dTopSilk = stackD0 - 0.16 * layerGap
        if (dTopSilk > flyZ - 0.1 && dTopSilk < flyZ + fogEnd && this.silkTop) {
          drawLines(this.silkTop, plane(dTopSilk), density * 0.9, hueOff)
        }
        const dBotSilk = stackD0 + stackSpan + 0.16 * layerGap
        if (dBotSilk > flyZ - 0.1 && dBotSilk < flyZ + fogEnd && this.silkBot) {
          drawLines(this.silkBot, plane(dBotSilk), density * 0.9, hueOff)
        }
      }

      // All 12 copper layers stacked along -Z
      for (let li = 0; li < this.layers.length; li++) {
        const dLayer = stackD0 + li * layerGap
        if (dLayer < flyZ - 0.08 || dLayer > flyZ + fogEnd || !inWindow(frame, dLayer - flyZ)) continue

        const isTop = li === 0, isBot = li === 11
        if (isTop && !L.top) continue
        if (isBot && !L.bottom) continue
        if (!isTop && !isBot && !L.inner) continue

        const layer = this.layers[li]
        const model = plane(dLayer)
        const layerHue = hueOff + li * 0.14

        if (layer.tracks) {
          this.fly.signals(pLine, 1, 1)
          drawLines(layer.tracks, model, density, layerHue)
          this.fly.signals(pLine, 1, 0)
        }
        if (L.pours && layer.pours && pourAmt > 0.02) drawLines(layer.pours, model, Math.min(1, density * pourAmt), layerHue + 0.2)
        if (L.outline && this.edge && (li === 0 || li === 5 || li === 11)) {
          drawLines(this.edge, model, 1.0, layerHue)
        }
      }
    }

    // ---- Pass 2: Pads & Via Annular Rings (SDF quads) ----
    if (L.pads || (L.drill && viaOn)) {
      this.fly.bindCommon(pQuad, frame)
      for (let k = kMin; k <= kMax; k++) {
        const stackD0 = k * stackPeriod
        const hueOff = k * 0.37

        if (L.pads) {
          for (let li = 0; li <= 11; li += 11) {
            if (li === 0 && !L.top) continue
            if (li === 11 && !L.bottom) continue
            const dLayer = stackD0 + li * layerGap
            if (dLayer < flyZ - 0.08 || dLayer > flyZ + fogEnd || !inWindow(frame, dLayer - flyZ)) continue
            const layer = this.layers[li]
            if (layer && layer.pads) {
              drawQuads(layer.pads, plane(dLayer), density, hueOff + li * 0.14)
            }
          }
        }
        if (L.drill && viaOn && this.viaRingsTop) {
          const dEnd = stackD0 + stackSpan
          if (dEnd > flyZ - 0.1 && stackD0 < flyZ + fogEnd) {
            const viaModel = plane(stackD0, -layerGap)
            gl.uniform1f(pQuad.u.uAlphaMul, viaAlpha)
            drawQuads(this.viaRingsTop, viaModel, 1, hueOff + 0.25)
            drawQuads(this.viaRingsBot, viaModel, 1, hueOff + 0.25)
            gl.uniform1f(pQuad.u.uAlphaMul, 1)
          }
        }
      }
    }
  }
}
