const { chromium } = require('playwright-core');
const V = '/workspace/pcb-visualizer/v2';
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: +(process.env.VW||640), height: +(process.env.VH||360) } }); page.setDefaultTimeout(120000);
  const errs = []; page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); }); page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await page.goto(`file://${V}/index.html?reset=1&board=arduino&res=2048`);
  await page.waitForFunction(() => window.__viz && window.__viz.ready);
  await page.setInputFiles('#fAudio', process.argv[2] || '/tmp/test-128bpm.wav');
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(2000);
    const a = await page.evaluate(() => window.__viz.audio());
    console.log(`${(i + 1) * 2}s`, a.label, 'bpm', a.bpm.toFixed(1), 'conf', a.conf.toFixed(2), 'live', a.live.toFixed(2), 'beats', a.beatCount, 'bass', a.bass.toFixed(2), 'frames', await page.evaluate(() => window.__viz.state.frames));
  }
  console.log('errors:', errs.length ? errs : 'none');
  await browser.close();
})();
