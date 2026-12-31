// =====================================================================================
//  STEPS — long work in small pieces, so a world can load while another one is flying.
//  A generator does the work and yields often. drain() runs it in one go (tests, tools),
//  paced() gives the browser a chance to draw a frame every few milliseconds. No imports.
// =====================================================================================
const SLICE = 6   // ms of work between two chances to draw

/** Run a generator to its end and return its result. */
export function drain(gen) {
  let r = gen.next()
  while (!r.done) r = gen.next()
  return r.value
}

/** Let the browser draw. A message is not slowed down in a background tab the way a timer is. */
export const pause = () => new Promise(done => {
  const {port1, port2} = new MessageChannel()
  port1.onmessage = () => { port1.close(); done() }
  port2.postMessage(0)
})

/** Run a generator in slices. */
export async function paced(gen) {
  for (let t0 = performance.now(), r = gen.next(); ; r = gen.next()) {
    if (r.done) return r.value
    if (performance.now() - t0 > SLICE) { await pause(); t0 = performance.now() }
  }
}

/** list.map(fn) with a pause after every item. */
export async function eachPaced(list, fn) {
  const out = []
  for (let i = 0; i < list.length; i++) { out.push(fn(list[i], i)); await pause() }
  return out
}
