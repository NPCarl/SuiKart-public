// Perf: drive one AI race lap on Area Fifty-Fun with the normal chase camera and kart LODs, and report draw
// calls / triangles every second. Start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/perf-fiftyfun.mjs out.json
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/areaFiftyFunLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const b = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await b.newPage({ viewport: { width: 960, height: 540 } });
page.setDefaultTimeout(900000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5199/?auto');
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
await page.evaluate(() => window.__suikart.setTrack('fiftyfun'));
await page.evaluate(async () => {
  document.querySelector('#start').click();
  const H = window.__suikart;
  H.pause(true);
  H.allAi();
  H.setQuality('high');
  await H.loadKartLods();
});
await page.waitForTimeout(1500);
const s = await page.evaluate(() => {
  const H = window.__suikart,
    out = [];
  H.step(60 * 5);
  for (let i = 0; i < 88; i++) {
    H.step(60);
    H.shot();
    const t0 = performance.now();
    H.render();
    const ms = performance.now() - t0;
    const r = H.info();
    const k = H.race.karts[0];
    out.push({ i, p: k.total % 1, calls: r.calls, tris: r.triangles, ms: Math.round(ms) });
  }
  return { out, mem: H.memory };
});
const LEN = L.LENGTH;
for (const x of s.out) x.u = Math.round(x.p * LEN);
writeFileSync(process.argv[2], JSON.stringify(s, null, 1));
const o = s.out,
  avg = (k) => Math.round(o.reduce((a, x) => a + x[k], 0) / o.length),
  pct = (k, q) => [...o].sort((a, b) => a[k] - b[k])[Math.floor(o.length * q)][k];
console.log(
  'samples',
  o.length,
  'calls avg',
  avg('calls'),
  'p90',
  pct('calls', 0.9),
  'max',
  Math.max(...o.map((x) => x.calls)),
  '| tris avg',
  avg('tris'),
  'p90',
  pct('tris', 0.9),
  'max',
  Math.max(...o.map((x) => x.tris)),
  '| ms avg',
  avg('ms'),
);
console.log(
  'over 150 calls:',
  o
    .filter((x) => x.calls > 150)
    .map((x) => x.u + ':' + x.calls)
    .join(' '),
);
console.log(
  'over 250k tris:',
  o
    .filter((x) => x.tris > 250000)
    .map((x) => x.u + ':' + Math.round(x.tris / 1000) + 'k')
    .join(' '),
);
console.log('mem', JSON.stringify(s.mem));
await b.close();
