// One headless pass: load a board and dump stills of each concept at a posed musical time.
const {chromium} = require('playwright-core')
const path = require('path')
const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/tmp/psy-peek'
require('fs').mkdirSync(OUT, {recursive: true})
const board = process.env.BOARD || 'cynthion'
const res = process.env.RES || '3072'

;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-dev-shm-usage'],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(600000)
  const logs = []
  page.on('console', m => logs.push(m.type() + ': ' + m.text()))
  page.on('pageerror', e => logs.push('PAGE ' + e.message))
  const url = `file://${ROOT}/index.html?capture=1&reset=1&ui=0&board=${board}&res=${res}&concept=1`
  console.log('goto', url)
  await page.goto(url)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  const info = await page.evaluate(() => ({board: window.__viz.board(), study: window.__viz.study(), canvas: [document.querySelector('canvas').width, document.querySelector('canvas').height]}))
  console.log(JSON.stringify(info, null, 2))
  const shots = [
    [1, 4, 'dusk-a'], [1, 28, 'dusk-b'],
    [2, 1.2, 'ember-a'], [2, 3.2, 'ember-b'], [2, 5.4, 'ember-c'],
    [3, 0.2, 'strata-a'], [3, 2.7, 'strata-b'], [3, 5.4, 'strata-c'],
    [4, 0, 'lamp-a'], [4, 8, 'lamp-b'], [4, 16, 'lamp-c'],
    [5, 2, 'sodium-a'], [5, 24, 'sodium-b'],
  ]
  for (const [concept, beats, name] of shots) {
    await page.evaluate(([c, b]) => { window.__viz.setConcept(c); window.__viz.pose(b, {bass: 0.15, mid: 0.2, high: 0.15, energy: 0.35}); window.__viz.step(1 / 30); window.__viz.pose(b, {bass: 0.72, mid: 0.4, high: 0.2, energy: 0.6}); window.__viz.step(1 / 30) }, [concept, beats])
    await page.screenshot({path: path.join(OUT, `${name}.png`), type: 'png'})
    console.log('shot', name)
  }
  console.log('logs', logs.filter(l => /error|warn|PAGE|shader/i.test(l)).slice(0, 40))
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
