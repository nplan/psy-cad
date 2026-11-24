const { chromium } = require('playwright-core');
const path = require('path');
const V = '/workspace/pcb-visualizer/v2';
const shots = JSON.parse(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }); page.setDefaultTimeout(600000);
  const errs = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  for (const s of shots) {
    const t0 = Date.now();
    await page.goto(`file://${V}/index.html?capture=1&auto=0&boards=0&reset=1&mode=${s.mode}&board=${s.board}${s.ui ? '' : '&ui=0'}${s.extra || ''}`);
    await page.waitForFunction(() => window.__viz && window.__viz.ready, null, { timeout: 120000 });
    const tl = Date.now() - t0;
    if (s.pre) await page.evaluate(n => { for (let i = 0; i < n; i++) window.__viz.state.t += 0, window.__viz.step(1/30); }, s.pre);
    await page.evaluate(n => { for (let i = 0; i < n; i++) window.__viz.step(1/30); }, s.warm);
    if (s.panel) await page.evaluate(() => { document.body.classList.add('panel'); document.body.classList.remove('idle'); });
    if (s.ui) await page.evaluate(() => { document.body.classList.remove('idle'); });
    await page.screenshot({ timeout: 600000, path: path.join(V, 'shots', s.name + '.png') });
    const info = await page.evaluate(() => window.__viz.board());
    console.log(s.name, 'load ms', tl, JSON.stringify({...info.info, layers: info.info.layers.length, density: undefined}));
  }
  console.log('console errors/warnings:', errs.length ? errs : 'none');
  await browser.close();
})();
