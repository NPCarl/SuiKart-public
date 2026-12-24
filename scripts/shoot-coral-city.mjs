// Headless art-review screenshots of the Coral City preview.
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node scripts/shoot-coral-city.mjs <outDir> [--only=a,b]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'shots';
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text().slice(0, 300));
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5199/tools/coral-city-preview.html?auto', { timeout: 120000 });
await page.addStyleTag({
  content:
    '.preview-sidebar,.stage-head,.stage-foot{display:none!important}#coral-preview{grid-template-columns:1fr!important}',
});
await page.waitForFunction(() => window.__coral && window.__coral.ready, null, { timeout: 240000 });
await page.evaluate(() => window.dispatchEvent(new Event('resize')));
page.setDefaultTimeout(300000);
await page.waitForTimeout(2500);
const secs = await page.evaluate(() => window.__coral.sections);
const S = Object.fromEntries(secs.map((x) => [x.id, x]));
const L = await page.evaluate(() => window.__coral.stats.length);
const shots = [
  ['01-start-grid', S['pearl-plaza'].s0 + 20],
  ['02-plaza-gate', S['pearl-plaza'].s0 + 40],
  ['03-rotunda', (S['pearl-rotunda'].s0 + S['pearl-rotunda'].s1) / 2],
  ['04-boulevard', S['sunlit-boulevard'].s0 + 120],
  ['05-reef-portal', S['cathedral-reef'].s0 - 25],
  ['06-reef-nave', S['cathedral-reef'].s0 + 70],
  ['07-market', S['shell-market'].s0 + 60],
  ['08-market-urchins', S['shell-market'].s0 + 170],
  ['09-clam-gates', S['shell-market'].s1 - 80],
  ['10-kelp-ramp', S['kelp-ramp'].s0 + 120],
  ['11-causeway', S['glass-causeway'].s0 + 40],
  ['12-glass-tube', S['glass-tube'].s0 + 60],
  ['13-descent', S['causeway-descent'].s0 + 40],
  ['14-gardens-jelly', S['tidal-gardens'].s0 + 50],
  ['15-final-sweep', S['tidal-gardens'].s0 + 200],
];
const infos = {};
const { writeFileSync } = await import('node:fs');
async function save(name) {
  const url = await page.evaluate(() => window.__coral.shot());
  writeFileSync(`${out}/${name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
}
for (const [name, s] of shots) {
  if (only.length && !only.some((o) => name.includes(o))) continue;
  const info = await page.evaluate(
    ([at]) => {
      window.__coral.drive(at, 12);
      return window.__coral.drive(at, 12);
    },
    [((s % L) + L) % L],
  );
  await page.waitForTimeout(300);
  await save(name);
  infos[name] = info;
  console.log(name, 'calls', info.calls, 'tris', info.triangles);
}
const views = [
  ['20-overview', [-60, 700, 820], [-60, 0, 230]],
  ['21-overview-causeway', [-700, 140, 300], [-400, -10, 220]],
  ['22-overview-plaza', [200, 120, -180], [60, 0, 60]],
];
for (const [name, p, t] of views) {
  if (only.length && !only.some((o) => name.includes(o))) continue;
  const info = await page.evaluate(([p, t]) => window.__coral.view(...p, ...t), [p, t]);
  await page.waitForTimeout(300);
  await save(name);
  console.log(name, 'calls', info.calls, 'tris', info.triangles);
}
await browser.close();
