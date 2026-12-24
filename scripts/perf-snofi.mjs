// Perf: the same chase-height views all round Sno-Fi Summit (every 40 m, looking 25 m down the road, the karts
// hidden), so two builds can be compared view for view: draw calls and triangles of the track alone.
// Start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/perf-snofi.mjs [out.json] [chrome path]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/snoFiSummitLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const b = await chromium.launch({
  executablePath: process.argv[3] || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await b.newPage({ viewport: { width: 960, height: 540 } });
page.setDefaultTimeout(900000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5199/?auto');
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
await page.evaluate(() => window.__suikart.setTrack('snofi'));
await page.evaluate(async () => {
  document.querySelector('#start').click();
  const H = window.__suikart;
  H.pause(true);
  H.setQuality('high');
  await H.loadKartLods();
});
await page.waitForTimeout(1500);
const MR = L.MAIN_RIBBON,
  LEN = L.LENGTH,
  w = (u) => ((u % LEN) + LEN) % LEN;
const P = (u, dy) => {
  const p = MR.pointAt(w(u), 0);
  return [p.x, MR.elevationAt(w(u)) + dy, p.z];
};
const views = [];
for (let u = 40; u < LEN; u += 40) views.push({ u, from: P(u - 7, 3.2), to: P(u + 25, 0.8) });
// the track alone: the karts (found by their wheels) are hidden, so the views compare like for like
const out = await page.evaluate((vs) => {
  const H = window.__suikart;
  const hide = new Set();
  H.scene.traverse((o) => {
    if (/^wheel_/.test(o.name)) {
      let q = o;
      while (q.parent && q.parent !== H.scene) q = q.parent;
      hide.add(q);
    }
  });
  for (const q of hide) q.visible = false;
  return vs.map((v) => {
    H.view(v.from, v.to);
    const r = H.info();
    return { u: v.u, calls: r.calls, tris: r.triangles };
  });
}, views);
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
const avg = (k) => Math.round(out.reduce((a, x) => a + x[k], 0) / out.length),
  pct = (k, q) => [...out].sort((a, b) => a[k] - b[k])[Math.floor(out.length * q)][k];
console.log(
  'views',
  out.length,
  'calls avg',
  avg('calls'),
  'p90',
  pct('calls', 0.9),
  'max',
  Math.max(...out.map((x) => x.calls)),
  '| tris avg',
  avg('tris'),
  'p90',
  pct('tris', 0.9),
  'max',
  Math.max(...out.map((x) => x.tris)),
);
console.log(
  'over 250k tris:',
  out
    .filter((x) => x.tris > 250000)
    .map((x) => x.u + ':' + Math.round(x.tris / 1000) + 'k')
    .join(' ') || 'none',
);
await b.close();
