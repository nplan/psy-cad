const { chromium } = require('playwright-core');
const V = '/workspace/pcb-visualizer/v2';
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }); page.setDefaultTimeout(600000);
  const errs = []; page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); }); page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await page.goto(`file://${V}/index.html?capture=1&reset=1&auto=0&mode=1`);
  await page.waitForFunction(() => window.__viz && window.__viz.ready);
  const cases = [['zip (Altium-style .GTL/.GBL/.TXT)', ['/tmp/test-core.zip'], 'core'], ['zip (KiCad -F_Cu.gbr)', ['/tmp/test-clockblock.zip'], 'clockblock'],
    ['loose files (Eagle .cmp/.sol/.plc)', require('fs').readdirSync('/tmp/ts/packages/fixtures/boards/bus-pirate').filter(f => !/manifest|LICENSE/.test(f)).map(f => '/tmp/ts/packages/fixtures/boards/bus-pirate/' + f), 'buspirate']];
  for (const [label, files, shot] of cases) {
    const before = await page.evaluate(() => window.__viz.boards().length);
    await page.setInputFiles('#fGerber', files);
    await page.waitForFunction(n => window.__viz.boards().length > n && window.__viz.board() && window.__viz.board().name === window.__viz.boards()[n], before);
    await page.evaluate(() => { for (let i = 0; i < 20; i++) window.__viz.step(1/30); });
    const b = await page.evaluate(() => window.__viz.board());
    console.log('\n==', label, '->', b.name, `${b.info.copper} copper, ${b.info.nets} nets, ${Math.round(b.info.widthMm)}x${Math.round(b.info.heightMm)}mm`);
    for (const l of b.info.layers) console.log('   ', l.name.padEnd(34), l.type);
    await page.screenshot({ path: `${V}/shots/load-${shot}.png` });
  }
  console.log('\nconsole errors/warnings:', errs.length ? errs : 'none');
  await browser.close();
})();
