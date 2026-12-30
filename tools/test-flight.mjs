// node tools/test-flight.mjs: the idle crawl (src/flight.js) and curve smoothing
// (src/worlds/curves.js), without a browser. Also run by tools/test-features.mjs.
import {Flight, MusicPresence, HOLD, checkFlight} from '../src/flight.js'
import {smoothEdge, smoothPart, simplify, circle3} from '../src/worlds/curves.js'
import {DEFAULTS, KNOB_BY_KEY, CAD_TYPES, canonicalSampleId, sanitizeConfig} from '../src/config.js'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)) } else console.log('ok  ', name)
}
const DT = 1 / 60, SET = {speed: 0.8, idle: DEFAULTS.idleSpeed, ease: DEFAULTS.idleEase}
/** Fly with a sound flag per time; `cheat` adds extra motion, to prove the check sees it. */
function fly(seconds, soundAt, cheat = () => 0) {
  const f = new Flight(), rows = []
  let z = 0.4
  for (let i = 1; i <= seconds * 60; i++) {
    const t = i * DT, sound = soundAt(t)
    z += f.step(DT, {...SET, sound}) + cheat(t)
    rows.push({t, z, sound, present: f.presence.present, vel: f.vel})
  }
  return rows
}
const at = (rows, t) => rows[Math.round(t * 60) - 1]

// ---- settings --------------------------------------------------------------------------
check('Idle speed defaults to about a tenth of Flight speed', DEFAULTS.idleSpeed === 0.1 && KNOB_BY_KEY.idleSpeed.max === 1 && DEFAULTS.idleEase > 0)
check('old saved settings get the new defaults', sanitizeConfig({version: 10, flySpeed: 1}).idleSpeed === 0.1)
check('Tables is called Spreadsheets', CAD_TYPES.find(c => c.id === 'tables').name === 'Spreadsheets' && !CAD_TYPES.some(c => c.name === 'Tables'))
check('tables and spreadsheets aliases open the same world', ['tables', 'spreadsheets', 'sheet', 'tables-sdf'].every(a => canonicalSampleId(a) === 'tables-sdf'))

// ---- crawl -----------------------------------------------------------------------------
{
  const rows = fly(30, t => t > 5 && t < 15)
  const crawl = SET.speed * SET.idle
  check('silence crawls', Math.abs(at(rows, 5).vel - crawl) < 1e-3, at(rows, 5).vel)
  check('music brings back full speed', Math.abs(at(rows, 14).vel - SET.speed) < 0.01, at(rows, 14).vel)
  check(`speed holds for ${HOLD} s after the music stops`, Math.abs(at(rows, 16.9).vel - SET.speed) < 0.01, at(rows, 16.9).vel)
  check('then it crawls again', Math.abs(at(rows, 25).vel - crawl) < 1e-3, at(rows, 25).vel)
  const acc = rows.slice(1).map((r, i) => (r.vel - rows[i].vel) / DT)
  check('the change is smooth (no jump in speed or acceleration)', Math.max(...acc.map(Math.abs)) < 0.8 && Math.max(...acc.slice(1).map((a, i) => Math.abs(a - acc[i]))) < 0.05,
    [Math.max(...acc.map(Math.abs)), Math.max(...acc.slice(1).map((a, i) => Math.abs(a - acc[i])))])
  check('speed never overshoots', rows.every(r => r.vel <= SET.speed + 1e-9 && r.vel >= 0))
  check('the check accepts a silence to music change', checkFlight(rows, DT, SET).ok, checkFlight(rows, DT, SET))
}
{
  // Sparse kicks, 40 BPM, with real gaps between them: the flight must not follow them.
  const rows = fly(20, t => t % 1.5 < 0.2)
  check('sparse beats keep one steady speed', rows.filter((r, i) => i && r.present !== rows[i - 1].present).length === 1)
  const p = new MusicPresence()
  let on = false
  for (let i = 0; i < 600; i++) on = p.step(DT, i % 200 < 3) || on
  check('single clicks do not start the flight', !on)
}
// ---- the camera check still rejects beat-driven motion ---------------------------------
{
  const music = () => true
  check('check rejects a push on every beat', !checkFlight(fly(8, music, t => (t % 0.5 < DT ? 0.002 : 0)), DT, SET).ok)
  check('check rejects speed that follows loudness', !checkFlight(fly(8, music, t => 1e-5 * Math.sin(t)), DT, SET).ok)
  const faked = fly(8, music).map(r => ({...r, sound: r.t % 0.5 < 0.25, present: r.t % 0.5 < 0.25}))
  check('check rejects a presence flag that follows the beat', !checkFlight(faked, DT, SET).ok)
}

// ---- curves ----------------------------------------------------------------------------
const ring = (r, n, sweep = Math.PI * 2) => Array.from({length: n + 1}, (_, i) => [r * Math.cos(sweep * i / n), r * Math.sin(sweep * i / n), 0.3])
const turn = pts => Math.max(...pts.slice(2).map((c, i) => {
  const u = pts[i + 1].map((v, k) => v - pts[i][k]), w = c.map((v, k) => v - pts[i + 1][k])
  return Math.acos(Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / Math.hypot(...u) / Math.hypot(...w)))
})) * 180 / Math.PI
{
  const c = circle3([1, 0, 0], [0, 1, 0], [-1, 0, 0])
  check('circle through three points', Math.abs(c.r - 1) < 1e-9 && Math.hypot(...c.c) < 1e-9)
  for (const [r, n] of [[1, 17], [0.02, 16], [0.3, 5]]) {
    const s = smoothEdge(ring(r, n), 0.0003)
    const err = Math.max(...s.map(p => Math.abs(Math.hypot(p[0], p[1]) - r)))
    check(`ring r=${r}: ${n} to ${s.length - 1} sides, on the true circle`, err < 1e-6 && turn(s) < 15.1 && s.length > n + 1, {err, turn: turn(s)})
  }
  const big = smoothEdge(ring(1, 17), 0.0003)
  check('large rings bend by less than 3.5° per step', turn(big) < 3.5, turn(big))
  check('smoothing keeps the end points', smoothEdge(ring(1, 6, 1), 0.0003).at(-1).every((v, i) => v === ring(1, 6, 1).at(-1)[i]))
  check('straight runs stay as they are', smoothEdge([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], 0.0003).length === 4)
  const ellipse = Array.from({length: 13}, (_, i) => [Math.cos(i * Math.PI / 6), 0.5 * Math.sin(i * Math.PI / 6), 0])
  const miss = pts => Math.max(...pts.map(p => Math.abs(Math.hypot(p[0], 2 * p[1]) - 1)))
  const off = miss(smoothEdge(ellipse, 0.0003)), was = miss(ellipse.slice(1).map((p, i) => p.map((v, k) => (v + ellipse[i][k]) / 2)))
  check('an ellipse is followed much more closely than by its chords', off < was * 0.4, {off, was})
  const part = smoothPart([{role: 1, pts: ring(1, 17)}, {role: 1, pts: [[1, 0, 0.9], [Math.cos(0.3), Math.sin(0.3), 0.9]]}, {role: 0, pts: [[0, 0, 0], [1, 1, 1]]}], 0.0003, 0.0004)
  check('a two-point arc borrows the circle of the other rim', part[1].pts.length > 4 && part[1].pts.every(p => Math.abs(Math.hypot(p[0], p[1]) - 1) < 1e-6 && Math.abs(p[2] - 0.9) < 1e-9))
  check('lines are untouched', part[2].pts.length === 2)
  const far = simplify(big, 0.0014)
  check('distant copy uses far fewer steps', far.length < big.length * 0.6 && far.length > 20, [far.length, big.length])
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nflight and curves: all passed')
