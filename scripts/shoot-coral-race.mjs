// Headless in-race screenshots of Coral City from the REAL game (index.html):
// the six production kart GLBs, all driven by the shared-sim AI.
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node scripts/shoot-coral-race.mjs <outDir> [--track=coral|downpour] [--leverage=20x] [--at=12,30,...]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'race-shots';
const arg = (n) => (process.argv.find((a) => a.startsWith('--' + n + '=')) || '').split('=')[1];
const leverage = arg('leverage') || '20x';
const at = (arg('at') || '4,14,27,40,52,63,71').split(',').map(Number);
const W = Number(arg('w') || 1280),
  H = Math.round((W * 9) / 16);
const follow = Number(arg('follow') || 3);
const track = arg('track') || 'coral';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[page]', m.text().slice(0, 300));
});
await page.addInitScript((l) => {
  try {
    localStorage.setItem('suikart-leverage', l);
  } catch {}
}, leverage);
await page.goto('http://localhost:5199/?auto', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
const st = await page.evaluate(async (TRACK) => {
  try {
    await window.__suikart.setTrack(TRACK);
    return 'ok ' + window.__suikart.scene.children.map((c) => c.name || c.type).join(',');
  } catch (e) {
    return 'ERR ' + e.stack;
  }
}, track);
console.log('setTrack:', st.slice(0, 400));
await page.evaluate(() => {
  document.querySelector('#start').click();
  window.__suikart.pause(true);
  window.__suikart.allAi();
});
await page.addStyleTag({ content: '#touch{display:none!important}' });
let tick = 0;
for (const sec of at) {
  const target = Math.round(sec * 60);
  await page.evaluate((n) => window.__suikart.step(n), target - tick);
  tick = target;
  await page.evaluate((f) => window.__suikart.follow(f), follow);
  const info = await page.evaluate(() => window.__suikart.render());
  const url = await page.evaluate(() => window.__suikart.shot());
  const name = `race-${String(sec).padStart(3, '0')}s`;
  writeFileSync(`${out}/${name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  const kt = await page.evaluate(() => window.__suikart.tris());
  console.log(name, 'calls', info.calls, 'tris', info.triangles, '(karts', kt.karts + ')');
}
await browser.close();
