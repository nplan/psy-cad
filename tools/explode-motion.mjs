// How smoothly the Mechanical explode moves: flies past one FENRIR module at 60 Hz with the default
// knobs and measures how far every movable subassembly slides from frame to frame.
//   node tools/explode-motion.mjs [out.json]
// Also used by tools/test-explode.mjs. No browser: it uses the maths the renderer uses.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {parseMech, extractParts} from '../src/worlds/mech-parse.js'
import * as X from '../src/worlds/mech-explode.js'
import {LOOKS} from '../src/stage.js'
import {DEFAULTS} from '../src/config.js'

const SHELL = 1.2, CORRIDOR = 0.42, PART_FULL = 0.55   // as in src/worlds/mech-world.js
const NEAR_ZERO = 2e-5   // world units per frame; the camera itself moves about 0.012

export function loadFenrir() {
  const b = fs.readFileSync(new URL('../public/data/mech-fenrir.bin', import.meta.url)).subarray(12)
  const raw = b[0] === 0x78 ? zlib.inflateSync(b) : zlib.inflateRawSync(b)
  return {raw, buffer: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)}
}

/** Every unit of the module with its slide and its extent along the axis (model units). */
export function unitsOf({raw, buffer}, whole = parseMech(buffer)) {
  const m = whole.far, nFile = raw.readUInt32LE(8), at = 40 + nFile * 8 + raw.readUInt32LE(4) * 16
  const node = p => raw.readUInt16LE(40 + p * 8 + 6) - 1
  const parent = Array.from({length: raw.readUInt32LE(at + 4)}, (_, i) => { const v = raw.readUInt16LE(at + 8 + i * 2); return v === 65535 ? -1 : v })
  const of = [...extractParts(buffer, {smooth: false}).parts.keys()].map(node)
  const P = new Float32Array(m.n * 6), pid = new Int32Array(m.n)
  for (let i = 0; i < m.n; i++) { P.set(m.lines.subarray(i * 10, i * 10 + 6), i * 6); pid[i] = m.part[i] }
  const plan = X.planExplode({n: m.n, P, pid, nParts: of.length, radius: whole.radiusXY, tree: {of, parent}})
  const units = new Map()
  for (let i = 0; i < m.n; i++) {
    const p = plan[pid[i]]
    if (p.fixed) continue
    if (!units.has(p.unit)) units.set(p.unit, {...p, lo: Infinity, hi: -Infinity})
    const u = units.get(p.unit)
    u.lo = Math.min(u.lo, P[i * 6 + 2], P[i * 6 + 5]); u.hi = Math.max(u.hi, P[i * 6 + 2], P[i * 6 + 5])
  }
  return {whole, units: [...units.values()]}
}

const quantile = (sorted, q) => sorted.length ? sorted[Math.floor((sorted.length - 1) * q)] : 0

/** One pass of the camera, from before the module can be seen until it is behind. World units and frames. */
export function measureMotion({whole, units}, {explode = DEFAULTS.mechExplode, hz = 60} = {}) {
  const look = LOOKS.mech, scale = SHELL / whole.radiusXY, fogEnd = look.fog, fogStart = fogEnd * look.fogFrom
  const speed = DEFAULTS.flySpeed * look.speed, lenW = whole.length * scale, R = CORRIDOR / scale
  const fog = d => { const t = Math.max(0, Math.min(1, (d - fogStart) / (fogEnd - fogStart))); return (1 - t) ** 2 * Math.exp(-1.85 * t) }
  const all = [], accel = []
  let frames = 0, still = 0, unitStill = 0
  const from = fogEnd + lenW, last = units.map(u => ({at: null, step: null}))
  for (let i = 0; ; i++) {
    const dist = from - i * speed / hz
    if (dist < -lenW / 2) break
    let seen = false, moves = false
    units.forEach((u, k) => {
      const at = X.slideLength(R, u.extra, explode / PART_FULL) * X.moduleOpen(dist, lenW, fogEnd) * scale, l = last[k]
      const step = l.at === null ? null : Math.abs(at - l.at)
      // In sight: some of it still ahead of the camera, and its near end out of the fog.
      const near = dist - u.hi * scale, far = dist - u.lo * scale
      if (step !== null && far > 0 && fog(Math.max(0, near)) > 0.01) {
        seen = true
        all.push(step)
        if (step > NEAR_ZERO) moves = true; else unitStill++
        if (l.step !== null) accel.push(Math.abs(step - l.step))
      }
      l.at = at; l.step = step
    })
    if (seen) { frames++; if (!moves) still++ }
  }
  all.sort((a, b) => a - b)
  const moving = all.filter(x => x > NEAR_ZERO), max = all.at(-1), median = quantile(all, 0.5), movingMedian = quantile(moving, 0.5)
  return {
    settings: {explode, hz, flightSpeed: +speed.toFixed(4), viewDepth: fogEnd, moduleLength: +lenW.toFixed(3), nearZero: NEAR_ZERO, unit: 'world units per frame'},
    units: units.length, framesModuleVisible: frames, unitFrames: all.length,
    maxStep: max, medianStep: median, medianStepWhileMoving: movingMedian,
    peakToMedian: median > NEAR_ZERO ? max / median : null, peakToMedianWhileMoving: max / movingMedian,
    maxStepChange: Math.max(...accel.length ? [accel.reduce((a, b) => Math.max(a, b), 0)] : [0]),
    stillUnitFrames: unitStill / all.length, stillModuleFrames: still / frames,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = measureMotion(unitsOf(loadFenrir())), out = JSON.stringify(r, null, 2) + '\n'
  if (process.argv[2]) { fs.mkdirSync(path.dirname(path.resolve(process.argv[2])), {recursive: true}); fs.writeFileSync(process.argv[2], out) }
  console.log(out)
}
