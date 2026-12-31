// node tools/test-explode.mjs — checks the Mechanical explode (src/worlds/mech-explode.js) on the
// real FENRIR edges, without a browser: no part is ever cut, everything in a part shares one
// slide, so does everything in a subassembly, units slide straight outward and clear the flight
// corridor before the camera arrives, neighbours do not run into each other, and the whole module
// opens in one even motion with the flight. Then the same with a made-up assembly tree, and without one.
// Also run by tools/test-features.mjs.
import fs from 'node:fs'
import {parseMech, extractParts} from '../src/worlds/mech-parse.js'
import {DIRS, sideOf, moduleOpen, slideLength} from '../src/worlds/mech-explode.js'
import {loadFenrir, unitsOf, measureMotion} from './explode-motion.mjs'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, JSON.stringify(extra)) } else console.log('ok  ', name, extra === '' ? '' : JSON.stringify(extra))
}
const file = loadFenrir(), {raw, buffer} = file
// The assembly tree, read here on its own so the check does not lean on the parser.
const nParts = raw.readUInt32LE(8), segEnd = 40 + nParts * 8 + raw.readUInt32LE(4) * 16
const nodeOf = Array.from({length: nParts}, (_, p) => raw.readUInt16LE(40 + p * 8 + 6) - 1)
const parentOf = raw.toString('latin1', segEnd, segEnd + 4) === 'ASM1'
  ? Array.from({length: raw.readUInt32LE(segEnd + 4)}, (_, i) => { const v = raw.readUInt16LE(segEnd + 8 + i * 2); return v === 65535 ? -1 : v }) : []
const fileIds = [...extractParts(buffer, {smooth: false}).parts.keys()]   // the viewer numbers parts in order of appearance
const axisDist = (ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / Math.max(1e-12, dx * dx + dy * dy)))
  return Math.hypot(ax + dx * t, ay + dy * t)
}
const fixedSeg = (m, i) => !m.slide[i * 3] && !m.slide[i * 3 + 1]
/** Part id -> its slide values. Fails if two segments of one part differ in any of them. */
function rigid(name, m) {
  const by = new Map()
  let mixed = 0
  for (let i = 0; i < m.n; i++) {
    const v = m.slide.subarray(i * 3, i * 3 + 3).join(), id = m.part[i]
    if (!by.has(id)) by.set(id, v); else if (by.get(id) !== v) mixed++
  }
  check(`${name}: all segments of a part share one displacement`, mixed === 0 && by.size > 900, {parts: by.size, mixed})
  return by
}

// ---- pieces ----------------------------------------------------------------------------
check('sides: borders are the diagonals', sideOf(1, 0.5) === 0 && sideOf(-0.2, 1) === 1 && sideOf(-1, 0) === 2 && sideOf(0.1, -1) === 3)
const whole = parseMech(buffer), m = whole.far, {lines, slide, part, n} = m, L = whole.length, R = 0.42 * whole.radiusXY / 1.2
for (const view of [3.4, 8.6, 34]) {   // Fog / depth from thickest to thinnest
  const from = view + L, to = -L, at = Array.from({length: 2001}, (_, i) => moduleOpen(from + (to - from) * i / 2000, L, view)), d = at.slice(1).map((v, i) => v - at[i])
  check(`view ${view}: a module is closed while out of sight, open at 1 when the camera arrives, and never stops in between`,
    moduleOpen(view + L / 2, L, view) === 0 && Math.abs(moduleOpen(L / 2, L, view) - 1) < 1e-9 && d.every((v, i) => v >= 0 && (!at[i] || v > 0)))
  check(`view ${view}: no jump in place or in speed`, Math.max(...d) < 1.3 * (from - to) / 2000 / view && Math.max(...d.slice(1).map((v, i) => Math.abs(v - d[i]))) < Math.max(...d) * 0.02)
}
{
  // The shader has no timing of its own: slideLength() times the opening it is given.
  const body = /vec2 partShift\(\) \{([^}]*)\}/.exec(fs.readFileSync(new URL('../src/fly3d.js', import.meta.url), 'utf8'))[1].replace(/\s+/g, ' ').trim()
  check('the shader slides by the same formula as the CPU', body === 'return aSlide.xy * (uPartClear + aSlide.z) * uPart;', body)
}

// ---- one motion with the flight -----------------------------------------------------------
{
  const units = unitsOf(file, whole)
  for (const explode of [0.2, 0.55]) {
    const r = measureMotion(units, {explode})
    check(`Explode ${explode}: every unit in sight moves in every frame`, r.units > 20 && r.stillUnitFrames === 0 && r.stillModuleFrames === 0, {units: r.units, frames: r.framesModuleVisible})
    check(`Explode ${explode}: even speed, no bursts`, r.peakToMedian < 1.5 && r.maxStepChange < r.medianStep * 0.02, {peakToMedian: +r.peakToMedian.toFixed(3), changePerFrame: +(r.maxStepChange / r.medianStep).toFixed(4)})
  }
}

// ---- the real module -------------------------------------------------------------------
for (const [name, mesh] of [['near mesh', whole.near], ['far mesh', m]]) {
  const by = rigid(name, mesh), moves = parentOf.map(() => new Set()), size = parentOf.map(() => 0)
  for (const [id, v] of by) for (let a = nodeOf[fileIds[id]]; a >= 0; a = parentOf[a]) { moves[a].add(v); size[a]++ }
  // Only the module, the FFU and the RMU are opened: they are collections of assemblies.
  const split = moves.flatMap((s, a) => (s.size > 1 ? [a] : [])), kids = a => parentOf.filter(p => p === a).length
  check(`${name}: every subassembly shares one displacement, only the 3 containers open`, parentOf.length === 56 && split.length === 3 && split.every(a => kids(a) >= 3 && (parentOf[a] < 0 || parentOf[parentOf[a]] < 0)),
    {assemblies: parentOf.length, rigid: moves.filter(s => s.size === 1).length, notDrawn: moves.filter(s => !s.size).length, opened: split.map(a => `#${a}: ${kids(a)} assemblies, ${size[a]} parts`)})
}
{
  // Every drawn edge is one unbroken run, exactly as long as in the file, open or closed.
  let gaps = 0, w = 0
  for (const end of m.ends) for (let first = w; w < end; w++) if (w > first) for (let k = 0; k < 3; k++) if (lines[w * 10 + k] !== lines[w * 10 - 7 + k]) { gaps++; break }
  check('no edge is cut: every one is a single connected line', gaps === 0, gaps)
}
let inward = 0, off = 0, closest = Infinity
const boxes = new Map(), stay = new Set()
for (let i = 0; i < n; i++) {
  const a = lines.subarray(i * 10, i * 10 + 3), e = lines.subarray(i * 10 + 3, i * 10 + 6), dir = [slide[i * 3], slide[i * 3 + 1]], id = part[i]
  if (fixedSeg(m, i)) { stay.add(id); continue }
  const s = {id, dir}, len = slideLength(R, slide[i * 3 + 2]), [dx, dy] = dir
  if (!DIRS.some(p => p[0] === dx && p[1] === dy)) off++
  const mx = (a[0] + e[0]) / 2, my = (a[1] + e[1]) / 2
  if (Math.hypot(mx + dx * len, my + dy * len) < Math.hypot(mx, my)) inward++
  closest = Math.min(closest, axisDist(a[0] + dx * len, a[1] + dy * len, e[0] + dx * len, e[1] + dy * len))
  let q = boxes.get(id)
  if (!q) boxes.set(id, q = {lo: [9, 9, 9], hi: [-9, -9, -9], ...s, len})
  for (const p of [a, e]) for (let k = 0; k < 3; k++) { q.lo[k] = Math.min(q.lo[k], p[k]); q.hi[k] = Math.max(q.hi[k], p[k]) }
}
check('every slide is purely radial (no axial part)', off === 0, off)
check('no part moves inward', inward === 0, inward)
check('the frame stays put in whole assemblies: shell, container box, rail frame; the rest moves', stay.has(0) && whole.stats.frameUnits === 3 && boxes.size > stay.size, {fixed: stay.size, moving: boxes.size, units: whole.stats.units})
check('at Explode 0.55 the moving parts have cleared the corridor when the camera reaches the module', closest >= R, {closest: +(closest / R).toFixed(3)})

// Overlap of part boxes, closed against moving, all the way through. Boxes that already touch belong together.
const list = [...boxes.values()]
const shifted = (q, open) => {
  const k = q.len * open
  return {lo: [q.lo[0] + q.dir[0] * k, q.lo[1] + q.dir[1] * k, q.lo[2]], hi: [q.hi[0] + q.dir[0] * k, q.hi[1] + q.dir[1] * k, q.hi[2]]}
}
const EPS = 0.004
const hits = (p, q) => [0, 1, 2].every(k => p.lo[k] < q.hi[k] - EPS && q.lo[k] < p.hi[k] - EPS)
const pairs = at => {
  const s = list.map(q => shifted(q, at)), out = []
  for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) if (hits(s[i], s[j])) out.push(i * 1e4 + j)
  return out
}
const closed = new Set(pairs(0)), way = [0.1, 0.2, 0.364, 0.5, 0.75, 1, 1.3].map(o => { const now = pairs(o); return {open: o, overlaps: now.length, fresh: now.filter(p => !closed.has(p)).length} })
check('moving parts do not run into each other: almost no new box overlaps at any point', way.every(w => w.overlaps <= closed.size && w.fresh < closed.size * 0.05), {closed: closed.size, way: way.map(w => [w.open, w.overlaps, w.fresh])})

// ---- with another tree, and without ---------------------------------------------------------------
{
  // The shipped file again, with a made-up tree: node 0 = the whole module, node 1 = the parts in
  // one corner of it, node 2 = a pair inside node 1.
  const {parts} = extractParts(buffer, {smooth: false}), corner = []
  for (const p of parts.values()) {
    const pts = p.edges.flatMap(e => e.pts)
    if (pts.every(q => q[0] > 0.1 && Math.abs(q[1]) < 0.5 && Math.abs(q[2]) < 0.45)) corner.push(p.id)
  }
  const bare = Buffer.from(raw.subarray(0, segEnd)), out = Buffer.concat([bare, Buffer.from('ASM1'), Buffer.alloc(4 + 3 * 2)])
  for (let p = 0; p < nParts; p++) out.writeUInt16LE(corner.includes(p) ? (corner.indexOf(p) < 2 ? 3 : 2) : 1, 40 + p * 8 + 6)
  let o = segEnd + 4
  o = out.writeUInt32LE(3, o); for (const parent of [0xffff, 0, 1]) o = out.writeUInt16LE(parent, o)
  const t = parseMech(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength)), by = rigid('with a tree', t.far)
  const moves = new Set(corner.filter(id => by.has(id)).map(id => by.get(id)))
  check('a subassembly slides out as one piece, nested ones included', corner.length > 20 && moves.size === 1, {parts: corner.length, moves: moves.size})
  check('the top of the tree is opened up', new Set(by.values()).size > 10 && t.stats.assemblies === 3, t.stats)
  for (let p = 0; p < nParts; p++) bare.writeUInt16LE(0, 40 + p * 8 + 6)
  const none = parseMech(bare.buffer.slice(bare.byteOffset, bare.byteOffset + bare.byteLength))
  rigid('without a tree', none.far)
  check('without a tree every part is on its own', none.stats.assemblies === 0 && none.stats.units > whole.stats.units, none.stats)
  check('a tree changes no geometry', t.far.n === n && t.near.n === whole.near.n)
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nexplode: all passed')
