// node tools/test-pace.mjs — checks the FPS cap (src/pace.js) on made-up display ticks, and
// that the quality scaler budgets for the capped interval. Also run by tools/test-features.mjs.
import {FramePacer} from '../src/pace.js'
import {QualityGovernor} from '../src/quality.js'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, JSON.stringify(extra)) } else console.log('ok  ', name)
}

/** Drawn frame times on a display of `hz` with `jitter` ms of noise and a share of lost ticks. */
function run(hz, cap, {seconds = 30, jitter = 0.3, lost = 0} = {}) {
  const p = new FramePacer(), out = []
  let seed = 5
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 1; i < seconds * hz; i++) {
    if (rnd() < lost) continue
    const t = i * 1000 / hz + (rnd() - 0.5) * 2 * jitter
    if (p.due(t, cap)) out.push(t)
  }
  const late = out.filter(t => t > 1000), d = late.slice(1).map((t, i) => t - late[i])
  return {fps: 1000 * d.length / (late.at(-1) - late[0]), min: Math.min(...d), max: Math.max(...d)}
}
const near = (a, b, tol) => Math.abs(a - b) < tol

for (const hz of [60, 59.94, 60.05, 120, 119.88, 240]) {
  const r = run(hz, 60)
  check(`${hz} Hz display, cap 60: 60 fps, evenly spaced`, near(r.fps, 60, 0.2) && r.min > 15.5 && r.max < 18, r)
}
for (const hz of [75, 90, 144, 165]) {
  const r = run(hz, 60)
  check(`${hz} Hz display, cap 60: 60 fps on average, never two ticks late`, near(r.fps, 60, 0.7) && r.max < 2100 / hz + 1000 / 60 - 8, r)
}
check('120 Hz display, cap 120: every tick', near(run(120, 120).fps, 120, 0.2), run(120, 120))
check('60 Hz display, cap 120: every tick', near(run(60, 120).fps, 60, 0.2))
check('cap off: every tick', near(run(144, 0).fps, 144, 0.3))
{
  const r = run(120, 60, {lost: 0.05})
  check('lost ticks do not cause bursts', r.min > 15 && r.fps > 56, r)
}
{
  const p = new FramePacer()
  let n = 0
  for (let i = 0; i < 600; i++) p.due(i * 1000 / 144, 60)
  for (let i = 0; i < 20; i++) if (p.due(600 * 1000 / 144 + 5000 + i * 1000 / 144, 60)) n++
  check('no burst after a stall', n <= 10, n)
}

// ---- frame budget ----------------------------------------------------------------------
for (const [cap, tick, want] of [[60, 1000 / 60, 1000 / 60], [120, 1000 / 120, 1000 / 120], [0, 1000 / 144, 1000 / 144], [120, 1000 / 60, 1000 / 60]]) {
  const g = new QualityGovernor()
  g.setBudget(FramePacer.budget(cap))
  let now = 0
  for (let i = 0; i < 2000; i++) { now += tick; g.frame(tick, 1); g.step(now) }
  check(`cap ${cap || 'off'}, frames every ${tick.toFixed(1)} ms: budget ${want.toFixed(1)} ms`, near(g.refresh, want, 0.1), g.refresh)
}
{
  const g = new QualityGovernor()
  g.setBudget(0)
  let now = 0
  const feed = (ms, n) => { for (let i = 0; i < n; i++) { now += ms; g.frame(ms, 1); g.step(now) } }
  feed(1000 / 120, 600)
  check('uncapped on 120 Hz: 8.3 ms', near(g.refresh, 8.33, 0.1), g.refresh)
  g.setBudget(FramePacer.budget(60))
  check('switching the cap to 60 raises the budget to 16.7 ms at once', near(g.refresh, 16.67, 0.05), g.refresh)
  for (let i = 0; i < 1200; i++) { now += 1000 / 60; g.frame(1000 / 60, 1); g.gpuSample(11); g.step(now) }
  check('11 ms of GPU time is fine at 60 fps', g.scale === 1, g.scale)
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\npace: all passed')
