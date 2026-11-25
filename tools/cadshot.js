const {chromium} = require('playwright-core')
const path = require('path')
const V = '/agent/repos/psy-cad'
const outDir = '/opt/cursor/artifacts'
const shots = [
  ['pcb', 'cad-pcb', 0.32],
  ['schematic', 'cad-schematic', 0.36],
  ['chip', 'cad-chip', 0.3],
  ['mechanical', 'cad-mechanical', 0.38],
  ['floorplan', 'cad-floorplan', 0.34],
  ['topo', 'cad-topo', 0.4],
  ['csv', 'cad-csv', 0.55],
]
;(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(180000)
  const errs = []
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()) })
  page.on('pageerror', e => errs.push('pageerror: ' + e.message))
  for (const [id, file, zoom] of shots) {
    const t0 = Date.now()
    await page.goto(`file://${V}/index.html?capture=1&cadtest=${id}&ui=0&auto=0&boards=0&reset=1&mode=1&intensity=1.1`)
    await page.waitForFunction(() => window.__viz && window.__viz.ready && window.__viz.board())
    const info = await page.evaluate((zoom) => {
      const b = window.__viz.board()
      const s = window.__viz.state
      const {gw, gh, data} = b.info.density
      const A = b.info.aspect || 1
      let max = 0
      for (const v of data) if (v > max) max = v
      let sx = 0, sy = 0, sw = 0
      for (let i = 0; i < data.length; i++) if (data[i] >= max * 0.65 && data[i] > 0) {
        const w = data[i]
        sx += ((i % gw) + 0.5) / gw * w
        sy += (((i / gw) | 0) + 0.5) / gh * w
        sw += w
      }
      const fx = sw ? sx / sw * A : A / 2
      const fy = sw ? 1 - sy / sw : 0.5
      for (let i = 0; i < 6; i++) window.__viz.step(1 / 30)
      s.focus = [fx, fy]
      s.focusTarget = [fx, fy]
      s.zoomView = zoom
      s.modeA = 0
      s.modeB = 0
      s.fade = 0
      s.boardFade = 1
      document.body.classList.add('hidden')
      const ui = document.getElementById('ui')
      if (ui) ui.style.display = 'none'
      window.__viz.step(0)
      return {name: b.name, copper: b.info.copper, polys: b.info.polys, layers: b.info.layers.length, w: Math.round(b.info.widthMm), h: Math.round(b.info.heightMm), focus: [fx, fy]}
    }, zoom)
    await page.screenshot({path: path.join(outDir, file + '.png'), timeout: 120000})
    console.log(file, Date.now() - t0 + 'ms', JSON.stringify(info))
  }
  console.log('errors:', errs.length ? errs.slice(0, 12) : 'none')
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
