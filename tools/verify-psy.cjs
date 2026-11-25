const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..')
const OUT = process.env.OUT || '/tmp/psy-verify'
fs.mkdirSync(OUT, {recursive: true})
const shot = async (page, name) => {
  const client = await page.context().newCDPSession(page)
  const {data} = await client.send('Page.captureScreenshot', {format: 'png'})
  fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'))
  await client.detach()
  console.log('shot', name)
}
;(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--disable-background-timer-throttling'],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(120000)
  const logs = []
  page.on('pageerror', e => logs.push(e.message))
  await page.goto(`file://${ROOT}/index.html?reset=1&board=cynthion&res=2048&theme=currents`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  await page.waitForTimeout(300)
  const box = await page.evaluate(() => {
    document.body.classList.remove('idle')
    const r = document.getElementById('cap').getBoundingClientRect()
    return {w: r.width, h: r.height, x: r.x, y: r.y, idle: document.body.classList.contains('idle')}
  })
  console.log('cap', box)
  await shot(page, 'ui-rest.png')
  await page.evaluate(() => document.getElementById('cap').classList.add('expanded'))
  await page.waitForTimeout(700)
  await shot(page, 'ui-open.png')
  await page.evaluate(() => document.querySelector('.dd[data-key="theme"]').classList.add('open'))
  await page.waitForTimeout(300)
  await shot(page, 'ui-theme-menu.png')
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.body.classList.add('idle'))
  await page.waitForTimeout(200)
  await shot(page, 'ui-hidden.png')
  await page.evaluate(() => { document.body.classList.remove('idle'); window.__viz.setTheme('nightdrive') })
  await page.waitForTimeout(300)
  await shot(page, 'theme-nightdrive.png')
  await page.evaluate(() => window.__viz.setTheme('currents'))
  if (process.env.WAV) {
    await page.setInputFiles('#fAudio', process.env.WAV)
    const rows = []
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(1000)
      const a = await page.evaluate(() => window.__viz.audio())
      rows.push(a)
      console.log(`${i+1}s bpm ${ (a.bpmInternal||0).toFixed(1) } beats ${(a.beats||0).toFixed(2)} punch ${(a.punch||0).toFixed(2)} bass ${(a.bass||0).toFixed(2)} drive ${(a.drive||0).toFixed(2)} fps ${(a.fps||0).toFixed(1)}`)
    }
    const beats = rows.map(r => r.beats)
    const punch = rows.map(r => r.punch)
    const moved = beats[beats.length-1] - beats[0]
    const punchSpan = Math.max(...punch) - Math.min(...punch)
    console.log('deltaBeats', moved.toFixed(2), 'punchSpan', punchSpan.toFixed(2))
    if (moved < 1) { console.log('FAIL beats did not advance'); process.exitCode = 2 }
    if (punchSpan < 0.05 && rows[rows.length-1].drive > 0.4) console.log('WARN punch barely moved')
  }
  console.log('errors', logs)
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
