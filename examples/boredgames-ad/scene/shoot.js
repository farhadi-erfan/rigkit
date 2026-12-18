// node scene/shoot.js <page relative to scene/ with query> <out.png> [w h]
const { chromium } = require('playwright-core');
const path = require('path');
(async () => {
  const [page, out, w = 1920, h = 1080] = process.argv.slice(2);
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  p.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
  await p.goto('file://' + path.join(__dirname, page));
  await p.waitForFunction('window.ready === true', null, { timeout: 20000 });
  await p.waitForTimeout(100);
  await p.locator('#stage').screenshot({ path: out });
  await b.close();
})();
