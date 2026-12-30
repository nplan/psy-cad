// node tools/test-quality.mjs — checks the render-scale governor (src/quality.js) on made-up
// frame times: a simulated display, a GPU whose cost follows the pixel count, and bursts of
// late frames that come from outside the page. No browser needed, takes under a second.
import {QualityGovernor, LEVELS, TUNING} from '../src/quality.js'

let failed = 0
const check = (name, cond, extra = '') => {
  if (!cond) { failed++; console.error('FAIL', name, JSON.stringify(extra)) }
  else console.log('ok  ', name)
}

/**
 * hz: display; gpu(t): GPU ms at full scale; burst(t): share of frames the system drops;
 * cap(t): shortest interval the browser allows, in ms;
 * timers: GPU timers available; fixed: GPU ms that do not shrink with the scale.
 */
function sim({hz = 120, seconds = 120, gpu, burst = () => 0, cap = () => 0, timers = true, fixed = 0.5, cpu = 0.5}) {
  const g = new QualityGovernor(), R = 1000 / hz, log = []
  let now = 0, i = 0, seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  while (now < seconds * 1000) {
    const cost = fixed + (gpu(now / 1000) - fixed) * g.scale ** 2
    // Like vsync: a frame that needs more than one interval takes two, some of the time.
    let k = Math.max(1, Math.floor(cost / R) + (rnd() < (cost / R) % 1 && cost > R ? 1 : 0))
    if (rnd() < burst(now / 1000)) k++
    k = Math.max(k, Math.round(cap(now / 1000) / R))
    const ms = k * R + (rnd() - 0.5) * 0.4
    now += ms
    g.frame(ms, cpu)
    if (timers && i++ % 8 === 0) g.gpuSample(cost * (0.95 + 0.1 * rnd()))
    if (g.step(now)) log.push({t: +(now / 1000).toFixed(1), scale: g.scale})
  }
  return {g, log, gaps: log.slice(1).map((c, j) => c.t - log[j].t)}
}

{
  const {log, g} = sim({gpu: () => 5.5, burst: t => (t % 10 < 5 ? 0.5 : 0.02)})
  check('system bursts with GPU headroom never change the resolution', log.length === 0, log)
  check('the refresh estimate survives the bursts', Math.abs(g.refresh - 8.33) < 0.4, g.refresh)
}
{
  const {log} = sim({gpu: () => 5.5, burst: () => 1})
  check('...not even when every frame is late', log.length === 0, log)
}
{
  // Seen on a real machine: the browser drops to 30 fps, and the idle GPU clocks down.
  const capped = t => t > 20 && t < 60
  const {log} = sim({gpu: t => (capped(t) ? 10 : 5), cap: t => (capped(t) ? 33.3 : 0)})
  check('a 30 fps cap from outside does not lower the resolution', log.length === 0, log)
}
{
  const {log, g, gaps} = sim({gpu: () => 10.5, seconds: 180})
  check('a GPU that is really too slow steps down', log.length >= 1 && g.scale < 1, log)
  check('...and stays there', log.length <= 3 && log.every((c, i) => !i || c.scale < log[i - 1].scale), log)
  check('changes are at least the cooldown apart', gaps.every(x => x * 1000 >= TUNING.cooldown), gaps)
  check('no reaction in the first seconds', log[0].t > 3.5, log[0])
}
{
  const {log, g} = sim({gpu: t => (t < 40 ? 12 : 4), seconds: 200})
  check('full resolution returns after the load is gone', g.scale === 1, log)
  check('...after a calm stretch, one level at a time', log.filter(c => c.t > 40).every((c, i, l) => c.t - (i ? l[i - 1].t : 40) >= 19), log)
}
{
  const {log} = sim({gpu: t => (t % 60 < 30 ? 10 : 4), seconds: 600})
  check('load that comes and goes does not make it oscillate', log.length <= 14, log)
}
{
  const {log} = sim({timers: false, gpu: () => 5.5, burst: t => (t % 12 < 6 ? 0.8 : 0.02)})
  check('no GPU timers: bursts of 6 s are ignored', log.length === 0, log)
}
{
  const {log} = sim({timers: false, gpu: () => 5.5, burst: () => 0.8, seconds: 110})
  check('no GPU timers: a step that does not help is not repeated', log.length === 1, log)
}
{
  const {log, g} = sim({hz: 60, timers: false, gpu: () => 28, seconds: 100})
  check('no GPU timers: a real overload is still found', g.scale < 1, log)
}
{
  const {log, g} = sim({gpu: () => 100, seconds: 120})
  check('the scale never goes below the last level', g.scale === LEVELS.at(-1), log)
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1) }
console.log('\nquality: all passed')
