const {chromium} = require('playwright-core')
const fs = require('fs')
const path = require('path')
const ROOT = path.resolve(__dirname, '..')
const OUT = '/opt/cursor/artifacts'
;(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  })
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1})
  page.setDefaultTimeout(180000)
  const shot = async (name) => {
    await page.evaluate(() => window.__viz.step(1 / 30))
    await page.waitForTimeout(250)
    const client = await page.context().newCDPSession(page)
    const {data} = await client.send('Page.captureScreenshot', {format: 'png'})
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'))
    await client.detach()
    console.log('wrote', name)
  }
  await page.goto(`file://${ROOT}/index.html?reset=1&board=cynthion&res=2048&theme=currents&static=1`)
  await page.waitForFunction(() => window.__viz && window.__viz.ready)
  await page.evaluate(() => {
    document.body.classList.remove('idle', 'hidden')
    const cap = document.getElementById('cap')
    const full = cap.querySelector('.cap-full')
    const mini = cap.querySelector('.cap-mini')
    cap.classList.add('expanded')
    cap.style.transition = 'none'
    cap.style.opacity = '1'
    cap.style.filter = 'none'
    cap.style.transform = 'translateX(-50%)'
    cap.style.width = (full.scrollWidth + 16) + 'px'
    mini.style.transition = 'none'
    full.style.transition = 'none'
    mini.style.opacity = '0'
    full.style.opacity = '1'
    full.style.transform = 'none'
    full.style.filter = 'none'
  })
  await shot('concept-psy-v2-ui-open.png')
  await page.evaluate(() => {
    const cap = document.getElementById('cap')
    cap.style.opacity = '0'
    document.body.classList.add('idle')
  })
  await shot('concept-psy-v2-ui-hidden.png')
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
