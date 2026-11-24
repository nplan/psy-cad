// Deterministic frame capture -> preview.mp4 (silent). Uses the in-page __viz capture API.
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const V = '/workspace/pcb-visualizer/v2', FR = '/tmp/pcbviz-frames', FPS = 24, DUR = +(process.env.DUR || 27);
const TL = [ // seconds -> action
  { t: 0, board: 'glasgow', mode: 0 }, { t: 5.5, mode: 1 }, { t: 10.5, board: 'cynthion', mode: 2 }, { t: 14.5, mode: 3 },
  { t: 18.5, board: 'jetson', mode: 4 }, { t: 22.5, board: 'arduino', mode: 0 }, { t: 24.5, mode: 1 },
];
(async () => {
  fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR);
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }); page.setDefaultTimeout(600000);
  const errs = []; page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); }); page.on('pageerror', e => errs.push(e.message));
  await page.goto(`file://${V}/index.html?capture=1&reset=1&auto=0&boards=0&ui=0&board=glasgow&mode=1&trans=2.2&abpm=100`);
  await page.waitForFunction(() => window.__viz && window.__viz.ready);
  await page.evaluate(() => { for (let i = 0; i < 40; i++) window.__viz.step(1 / 24); });
  const ids = ['glasgow', 'cynthion', 'jetson', 'arduino'];
  let ev = 1, f = 0;
  const N = Math.round(DUR * FPS);
  for (; f < N; f++) {
    const t = f / FPS;
    while (ev < TL.length && TL[ev].t <= t) {
      const e = TL[ev++];
      if (e.board) {
        // fade out over ~0.45 s, swap, fade back in
        for (let k = 0; k < 11 && f < N; k++, f++) {
          await page.evaluate(() => { window.__viz.state.boardFadeTarget = 0; window.__viz.step(1 / 24); });
          await page.screenshot({ path: path.join(FR, `f${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
        }
        await page.evaluate(async ([i, m]) => { await window.__viz.setBoard(i); window.__viz.setMode(m, true); window.__viz.state.boardFade = 0; window.__viz.state.boardFadeTarget = 1; }, [ids.indexOf(e.board), e.mode]);
      } else await page.evaluate(m => window.__viz.setMode(m, false), e.mode);
    }
    if (f >= N) break;
    await page.evaluate(() => window.__viz.step(1 / 24));
    await page.screenshot({ path: path.join(FR, `f${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
    if (f % 48 === 0) console.log('frame', f, '/', N);
  }
  await browser.close();
  execSync(`ffmpeg -y -loglevel error -framerate ${FPS} -i ${FR}/f%04d.jpg -c:v libx264 -pix_fmt yuv420p -crf 30 -preset slow -tune grain -vf "hqdn3d=1.5:1.5:4:4" -movflags +faststart -an ${V}/preview.mp4`);
  console.log('errors:', errs.length ? errs : 'none');
})();
