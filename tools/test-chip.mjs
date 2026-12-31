// node tools/test-chip.mjs — the generated dies of the Chip world (src/worlds/chip-layout.js).
import assert from 'node:assert/strict'
import {drain} from '../src/steps.js'
import {FLOORPLANS, PLANES, PLANE_Z, DIE_W, DIE_H, DIE_PITCH, dieSteps, tsvSites, tsvMesh, bondWires} from '../src/worlds/chip-layout.js'

const M5 = 1, M4 = 2, M3 = 3, M2 = 4, POLY = 6
const dies = FLOORPLANS.map(p => drain(dieSteps(p)))
const each = (a, n, fn) => { for (let i = 0; i < a.length; i += n) fn(a.subarray(i, i + n), i / n) }
const check = (name, fn) => { fn(); console.log('ok  chip: ' + name) }

check('every plane is drawn, rich but bounded', () => {
  for (const d of dies) {
    let lines = 0
    for (const k of ['base', 'nets', 'fine', 'vias']) { assert.equal(d[k].length, PLANES.length); for (const m of d[k]) lines += m.lines.length / 10 }
    assert(lines > 15000 && lines < 60000, `${d.name}: ${lines} lines`)
    for (let l = 0; l < PLANES.length; l++) assert(d.base[l].lines.length > 0, `${d.name}: ${PLANES[l]} is empty`)
    assert(d.fine[POLY].lines.length / 10 > 5000, 'transistors')
  }
})
check('all numbers are finite, seeds in 0..1, nothing outside the die', () => {
  for (const d of dies) for (const k of ['base', 'nets', 'fine', 'vias']) for (const m of d[k]) {
    assert(m.lines.every(Number.isFinite) && m.quads.every(Number.isFinite) && m.path.every(Number.isFinite))
    assert.equal(m.path.length, m.lines.length / 5)
    each(m.lines, 10, s => {
      for (const o of [0, 3]) assert(Math.abs(s[o]) <= DIE_W + 1e-4 && Math.abs(s[o + 1]) <= DIE_H + 1e-4 && s[o + 2] >= 0 && s[o + 2] < DIE_PITCH)
      assert(s[8] >= 0 && s[8] <= 6 && s[9] >= -1 && s[9] <= 2)
    })
  }
})
check('signal wires run in the direction of their layer', () => {
  // The clock tree (pale, role 6) and the blocks have their own rules.
  for (const d of dies) for (const [l, vertical] of [[M5, true], [M4, false], [M2, false]]) each(d.nets[l].lines, 10, s => {
    if (s[8] !== 6) assert(Math.abs(vertical ? s[0] - s[3] : s[1] - s[4]) < 1e-5, `${d.name} ${PLANES[l]}`)
  })
})
check('wires on M5 and M4 never touch', () => {
  for (const d of dies) for (const [l, a, b] of [[M5, 0, 1], [M4, 1, 0]]) {
    const tracks = new Map()
    each(d.nets[l].lines, 10, s => {
      if (s[8] === 6 || (l === M4 && s[6] < 0.007)) return   // clock tree; word lines and slices inside macros
      const key = Math.round(s[a] * 1e4), list = tracks.get(key) || tracks.set(key, []).get(key)
      const lo = Math.min(s[b], s[b + 3]), hi = Math.max(s[b], s[b + 3])
      for (const [p, q] of list) assert(hi <= p || lo >= q, `${d.name} ${PLANES[l]}: overlap at ${s[a]}`)
      list.push([lo, hi])
    })
  }
})
check('every via joins two planes', () => {
  const on = z => PLANE_Z.some(p => Math.abs(p - z) < 1e-4)
  for (const d of dies) for (const m of d.vias) each(m.lines, 10, s => assert(on(s[2]) && on(s[5]) && s[2] !== s[5] && s[0] === s[3] && s[1] === s[4]))
})
check('through-silicon vias line up from die to die, also when mirrored', () => {
  const sites = tsvSites(), key = (x, y) => `${x.toFixed(4)},${y.toFixed(4)}`, all = new Set(sites.map(s => key(s[0], s[1])))
  for (const [x, y] of sites) assert(all.has(key(-x, y)) && all.has(key(x, -y)))
  each(tsvMesh().lines, 10, s => assert(s[2] === 0 && Math.abs(s[5] - DIE_PITCH) < 1e-5))
})
check('one bond wire per pad, and the same die every time', () => {
  assert(bondWires(dies[0].pads).quads.length / 10 === dies[0].pads.length)
  assert.deepEqual(drain(dieSteps(FLOORPLANS[0])).nets[M3].lines, dies[0].nets[M3].lines)
})
console.log('chip: all passed\n')
