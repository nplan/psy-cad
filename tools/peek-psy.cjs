const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/tmp/psy-peek2'
fs.mkdirSync(OUT, {recursive: true})
;(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(180000)
  const logs = []
  page.on('pageerror', e => logs.push('PAGE ' + e.message))
  page.on('console', m => { if (m.type() === 'error') logs.push(m.text()) })
  await page.goto(`file://${ROOT}/index.html?reset=1&board=cynthion&res=2048&theme=currents`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  const info = await page.evaluate(() => window.__viz.board())
  console.log('board', info && info.name, 'polylines', info && info.polylines, 'canvas', await page.evaluate(() => [document.querySelector('canvas').width, document.querySelector('canvas').height]))
  const fps = await page.evaluate(() => window.__viz.audio().fps)
  console.log('fps', fps)
  const jpg = await page.evaluate(() => window.__viz.grab())
  fs.writeFileSync(path.join(OUT, 'grab.jpg'), Buffer.from(jpg.split(',')[1], 'base64'))
  console.log('grab', jpg.length)
  await page.screenshot({path: path.join(OUT, 'ui-mini.png'), timeout: 20000, animations: 'disabled'}).catch(e => console.log('shot', e.message))
  await page.hover('#cap')
  await page.waitForTimeout(700)
  await page.screenshot({path: path.join(OUT, 'ui-open.png')})
  await page.click('.dd[data-key="theme"] .dd-btn')
  await page.waitForTimeout(300)
  await page.screenshot({path: path.join(OUT, 'ui-theme.png')})
  await page.keyboard.press('Escape')
  if (process.env.WAV) {
    await page.setInputFiles('#fAudio', process.env.WAV)
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(1000)
      const a = await page.evaluate(() => window.__viz.audio())
      console.log(`${i+1}s`, 'bpm', (a.bpmInternal||0).toFixed(1), 'beats', (a.beats||0).toFixed(2), 'punch', (a.punch||0).toFixed(2), 'bass', (a.bass||0).toFixed(2), 'drive', (a.drive||0).toFixed(2), 'fps', (a.fps||0).toFixed(1), 'locked', a.conf)
    }
    await page.screenshot({path: path.join(OUT, 'with-music.png')})
  }
  console.log('errors', logs.slice(0, 12))
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
