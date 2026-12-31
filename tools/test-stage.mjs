// node tools/test-stage.mjs — changes between worlds, the All tour and the settings that pick a world
// (src/stage.js, src/config.js).
import assert from 'node:assert/strict'
import {LOOKS, STAGE, TOUR_RIG, Stage, Tour, rigFor, sweepAt} from '../src/stage.js'
import {SCHEMES} from '../src/schemes.js'
import {CAD_TYPES, TOUR_TYPES, CHIP_ENABLED, ALL_KNOBS, CHOICES, CONFIG_VERSION, typeOfWorld, DEFAULTS, sanitizeConfig, serializeConfig, loadConfig, saveConfig} from '../src/config.js'

const check = (name, fn) => { fn(); console.log('ok  stage: ' + name) }
const entry = type => ({id: type, type, world: {ready: true}})
const E = Object.fromEntries(TOUR_TYPES.map(t => [t, entry(t)]))
const tourOf = (length = 16) => { const t = new Tour(TOUR_TYPES.map(m => E[m])); t.length = length; return {id: 'all', type: 'all', world: {tour: t, ready: true}} }
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const show = (w, d) => smooth(w[0], w[1], d) * (1 - smooth(w[2], w[3], d))
/** Brightness of all worlds together at each depth in view. */
const cover = v => { const out = []; for (let d = 0.3; d < 7; d += 0.1) out.push(v.at.slice(0, v.n).reduce((s, p) => s + show(p.win, d), 0)); return out }

check('every world has a look', () => {
  for (const id of TOUR_TYPES) assert.deepEqual(Object.keys(LOOKS[id]).sort(), Object.keys(LOOKS.pcb3d).sort())
})
check('one camera for the whole tour', () => {
  for (const id of TOUR_TYPES) assert.equal(rigFor(id).speed, LOOKS[id].speed)
  assert.equal(rigFor('all'), TOUR_RIG)
})
check('a change sweeps from the distance to the camera, about 1.3 s, without a gap or a jump', () => {
  const s = new Stage()
  s.show(E.pcb3d, true)
  assert.equal(s.parts(5).n, 1)
  s.show(E.code)
  let frames = 0, last = cover(s.parts(5)), share = 0
  while (s.busy) {
    s.step(1 / 60); frames++
    const v = s.parts(5), c = cover(v)
    c.forEach((x, i) => { assert(x > 0.95 && x < 1.05, `brightness ${x}`); assert(Math.abs(x - last[i]) < 0.1) })
    last = c
    const now = v.at.slice(0, v.n).filter(p => p.entry === E.code).reduce((a, p) => a + p.share, 0)
    assert(now >= share - 1e-9 && now - share < 0.08, `share ${share} -> ${now}`)
    share = now
  }
  assert(frames / 60 >= 0.9 && frames / 60 <= 1.4, `${frames} frames`)
  assert(s.parts(5).n === 1 && s.parts(5).at[0].entry === E.code)
})
check('at both ends of a sweep the picture is one world', () => {
  assert(sweepAt(0) - STAGE.soft / 2 > 6 && sweepAt(1) + STAGE.soft / 2 <= 0.12)
})
check('a pick during a change waits for it; the newest one wins', () => {
  const s = new Stage()
  s.show(E.pcb3d, true); s.show(E.tables); s.step(0.3); s.show(E.mech); s.show(E.code)
  assert.equal(s.now, E.tables)
  for (let i = 0; i < 240; i++) s.step(1 / 60)
  assert(s.now === E.code && !s.busy)
})
check('the tour passes every world in order, always covered, far to near', () => {
  const s = new Stage(), all = tourOf(10), seen = []
  s.show(all, true)
  let look = null
  for (let z = 0; z < 130; z += 0.016) {
    const v = s.parts(z)
    if (!(Math.round(z / 0.016) % 20)) for (const x of cover(v)) assert(x > 0.95 && x < 1.05, `z ${z}: ${x}`)
    for (let i = 1; i < v.n; i++) assert(v.at[i - 1].lo > v.at[i].lo)
    const main = v.at.slice(0, v.n).reduce((a, p) => p.share > a.share ? p : a).entry.type
    if (seen[seen.length - 1] !== main) seen.push(main)
    if (look) for (const k in look) assert(Math.abs(v.look[k] - look[k]) < 0.05, `${k} jumps at ${z}`)
    look = {...v.look}
  }
  assert.deepEqual(seen.slice(0, TOUR_TYPES.length + 2), [...TOUR_TYPES, TOUR_TYPES[0], TOUR_TYPES[1]])
  if (!CHIP_ENABLED) assert.deepEqual(seen.slice(0, 2), ['pcb3d', 'mech'])
})
check('the tour opens with the world after the one on screen', () => {
  const all = tourOf()
  all.world.tour.enter(50, 'mech')
  assert.equal(all.world.tour.segments(50, 11)[0].entry.type, 'drawing')
  all.world.tour.enter(50)
  assert.equal(all.world.tour.segments(50, 11)[0].entry.type, 'pcb3d')
})
check('a new world length leaves the borders in view alone', () => {
  const {tour} = tourOf().world
  const before = tour.segments(10, 11).map(s => s.from)
  tour.length = 40
  assert.deepEqual(tour.segments(10, 11).map(s => s.from), before)
})
check('a world still loading: the flight stays where it is, and the next world starts out of sight', () => {
  const list = TOUR_TYPES.map(entry), t = new Tour(list), s = new Stage()
  t.length = 10
  list.slice(1).forEach(e => { e.world.ready = false })
  s.show({id: 'all', type: 'all', world: {tour: t, ready: true}}, true)
  let first = null
  for (let z = 0; z < 80; z += 0.016) {
    if (z > 40) list[1].world.ready = true
    const v = s.parts(z), at = v.at.slice(0, v.n)
    for (const x of cover(v)) assert(x > 0.95 && x < 1.05, `z ${z}: ${x}`)
    for (const p of at) assert(p.entry.world.ready, 'only loaded worlds are drawn')
    const p = at.find(p => p.entry === list[1])
    if (p && first === null) { first = z; assert(z > 40 && p.win[0] > STAGE.view - 0.1, `appears ${p.win[0]} ahead`) }
  }
  assert(first !== null && first < 45, `next world at ${first}`)
})
check('a world that cannot be loaded is left out', () => {
  const list = TOUR_TYPES.map(entry), bad = list[1], t = new Tour(list, e => e === bad)
  bad.world.ready = false
  t.length = 10
  const seen = new Set()
  for (let z = 0; z < 120; z += 0.5) for (const s of t.segments(z, 11)) seen.add(s.entry)
  assert(!seen.has(bad) && seen.size === list.length - 1)
})

// ---- settings
check('the menu order and the names used in links', () => {
  const tour = ['pcb3d', ...(CHIP_ENABLED ? ['chip'] : []), 'mech', 'drawing', 'code', 'tables']
  assert.deepEqual(CAD_TYPES.map(c => c.id), ['all', ...tour])
  assert.deepEqual(TOUR_TYPES, tour)
  for (const [name, type] of [['all', 'all'], ['mix', 'all'], ['pcb', 'pcb3d'], ['wren-v', 'pcb3d'], ['spreadsheets', 'tables'], ['fenrir', 'mech'], ['nonsense', '']]) assert.equal(typeOfWorld(name), type, name)
  for (const name of ['chip', 'ic', 'vlsi', 'silicon', 'die', ' Chip ']) assert.equal(typeOfWorld(name), CHIP_ENABLED ? 'chip' : 'all', name)
})
const world = c => [c.cadType, c.sampleId, c.worldChosen], ALL = ['all', 'all', false]
check('All is the default', () => assert.deepEqual(world(DEFAULTS), ALL))
check('older saves: PCB was only the default and becomes All, every other world stays', () => {
  const old = (cadType, sampleId, version = 14) => world(sanitizeConfig({version, cadType, sampleId}))
  for (const v of [13, 14]) assert.deepEqual(old('pcb3d', 'wren-v', v), ALL)
  for (const [type, id] of [['mech', 'mech-fenrir'], ['drawing', 'mech-drawing'], ['code', 'code'], ['tables', 'tables-sdf'], ['all', 'all']]) assert.deepEqual(old(type, id), [type, id, true])
  if (!CHIP_ENABLED) assert.deepEqual(old('chip', 'chip'), ALL)
  assert.deepEqual(world(sanitizeConfig({version: 15, cadType: 'pcb3d', sampleId: 'wren-v'})).slice(0, 2), ['pcb3d', 'wren-v'])
})
check('settings of the removed Cycle modes are ignored', () => {
  const cfg = sanitizeConfig({version: 14, cadType: 'code', sampleId: 'code', modeCycle: 'on', modeBars: 8, modeSet: ['chip', 'code'], flySpeed: 1.2})
  assert.deepEqual([cfg.cadType, cfg.flySpeed, cfg.version], ['code', 1.2, CONFIG_VERSION])
  const saved = serializeConfig(cfg, {local: true})
  for (const k of ['modeCycle', 'modeBars', 'modeSet']) assert(!(k in cfg) && !(k in saved) && ![...ALL_KNOBS, ...CHOICES].some(x => x.key === k), k)
})
check('a picked world is remembered, a default is not; links win', () => {
  const store = new Map()
  globalThis.document = {getElementById: () => null}
  globalThis.localStorage = {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v)}
  const load = (search = '') => { globalThis.location = {search}; return loadConfig() }
  assert.deepEqual(world(load()), ALL)
  saveConfig({...DEFAULTS, cadType: 'pcb3d', sampleId: 'wren-v', worldChosen: true})
  assert.deepEqual(world(load()), ['pcb3d', 'wren-v', true])
  assert.deepEqual(world(load('?world=code')), ['code', 'code', true])
  assert.deepEqual(world(load('?world=code&cad=mech')), ['mech', 'mech-fenrir', true])
  if (!CHIP_ENABLED) for (const q of ['world=chip', 'world=vlsi', 'cad=chip', 'sample=chip']) assert.deepEqual(world(load('?' + q)), ALL, q)
  saveConfig({...DEFAULTS, cadType: 'pcb3d', sampleId: 'wren-v', worldChosen: false})
  assert.deepEqual(world(load()), ALL)
  assert(!('worldChosen' in serializeConfig(DEFAULTS)), 'not in presets or exports')
  assert(!('modeCycle' in load('?modeCycle=on&modeBars=8&modeSet=pcb,code')))
  for (const k of ['document', 'localStorage', 'location']) delete globalThis[k]
})
check('Cycle schemes: on by default, older saves turn on once, then the choice is kept', () => {
  const store = new Map(), KEY = 'psycad.v3.cfg'
  globalThis.document = {getElementById: () => null}
  globalThis.localStorage = {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v)}
  const load = (search = '') => { globalThis.location = {search}; return loadConfig() }
  const old = o => store.set(KEY, JSON.stringify({...serializeConfig({...DEFAULTS, ...o}, {local: true}), version: 15}))
  assert.equal(CONFIG_VERSION, 16)
  assert.equal(load().schemeCycle, 'on')
  // Everything else in a v15 save is kept.
  const mine = {palette: 'acid', cadType: 'code', sampleId: 'code', worldChosen: true, audioSource: 'mic', audioDevice: 'x', fpsCap: '120', cycleBars: 32, flySpeed: 1.2, clubIntensity: 0.8,
    layers: {...DEFAULTS.layers, silk: false}}
  old({...mine, schemeCycle: 'off'})
  assert.deepEqual(load(), {...DEFAULTS, ...mine, schemeCycle: 'on'})
  assert.equal(load('?schemeCycle=off').schemeCycle, 'off', 'a link wins')
  // Switched off after the migration: stays off.
  saveConfig({...load(), schemeCycle: 'off'})
  assert.deepEqual(load(), {...DEFAULTS, ...mine, schemeCycle: 'off'})
  saveConfig(load())
  assert.equal(load().schemeCycle, 'off')
  // Schemes left out: the cycle was used before it was switched off.
  const part = SCHEMES.slice(2).map(s => s.id)
  for (const schemeCycle of ['off', 'on']) {
    old({schemeCycle, cycleSet: part})
    assert.deepEqual([load().schemeCycle, load().cycleSet], [schemeCycle, part])
  }
  for (const k of ['document', 'localStorage', 'location']) delete globalThis[k]
})
console.log('stage: all passed\n')
