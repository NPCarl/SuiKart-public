// Device tiering and adaptive resolution.
// Pure logic, no browser. Part of `npm run build`.
import assert from 'node:assert/strict';
import { handheldTier, ResolutionGovernor } from '../src/quality.ts';

const iosUa =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ipadUa =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const android =
  'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const dev = (gpu, shortSide, longSide, userAgent, memoryGB) => ({ gpu, shortSide, longSide, userAgent, memoryGB });
const cases = [
  ['iPhone 15 (393 px)', dev('apple gpu', 393, 852, iosUa), 'medium'],
  ['iPhone 12 mini (375 px)', dev('apple gpu', 375, 812, iosUa), 'low'],
  ['iPhone SE (375 px)', dev('apple gpu', 375, 667, iosUa), 'low'],
  ['iPad (iPadOS desktop UA)', dev('apple gpu', 820, 1180, ipadUa), 'medium'],
  ['Pixel 8 (Mali-G715)', dev('angle (arm, mali-g715, opengl es 3.2)', 412, 915, android, 8), 'medium'],
  ['Pixel 6a (Mali-G78)', dev('mali-g78', 412, 915, android, 6), 'medium'],
  ['Galaxy S24 (Adreno 750)', dev('angle (qualcomm, adreno (tm) 750, opengl es 3.2)', 384, 832, android, 8), 'medium'],
  [
    'Galaxy S24 Exynos (Xclipse 940)',
    dev('angle (samsung, xclipse 940, opengl es 3.2)', 384, 832, android, 8),
    'medium',
  ],
  ['Budget (Adreno 610)', dev('adreno (tm) 610', 360, 800, android, 4), 'low'],
  ['Budget (Mali-G57)', dev('mali-g57 mc2', 360, 800, android, 4), 'low'],
  ['Old (Mali-G52)', dev('mali-g52', 360, 760, android), 'low'],
  ['Flagship GPU, 3 GB', dev('adreno (tm) 740', 384, 832, android, 3), 'low'],
  ['Unknown GPU', dev('', 412, 915, android), 'low'],
];
for (const [name, d, want] of cases) assert.equal(handheldTier(d), want, name);
console.log(
  `PASS: device tiering, ${cases.length} devices (flagships and recent iPhones/iPads start on Medium, the rest on Low)`,
);

// Adaptive resolution.
// Feed `n` whole measuring windows of frames lasting `ms`; returns the last change (or null).
const run = (g, ms, n) => {
  let last = null;
  const end = g.windows + n;
  while (g.windows < end) {
    const r = g.push(ms / 1000);
    if (r !== null) last = r;
  }
  return last;
};
{
  const g = new ResolutionGovernor();
  assert.equal(run(g, 16.7, 10), null, 'a steady 60 fps changes nothing');
  assert.equal(g.scale, 1);
  run(g, 24, 1);
  assert.equal(g.scale, 0.9, 'under 50 fps: one step down');
  run(g, 40, 1);
  assert.equal(g.scale, 0.7, 'under 33 fps: two steps');
  run(g, 40, 10);
  assert.equal(g.scale, g.floor, 'never under the floor');
  assert.ok(g.atFloor);
  run(g, 16.7, 2);
  assert.equal(g.scale, g.floor, 'climbs only after three good windows');
  run(g, 16.7, 1);
  assert.equal(g.scale, 0.7, 'then one step up');
  run(g, 24, 1);
  assert.equal(g.scale, 0.6, 'that step was too much: back down');
  run(g, 16.7, 5);
  assert.equal(g.scale, 0.6, 'the next climb waits twice as long');
  run(g, 16.7, 1);
  assert.equal(g.scale, 0.7);
  assert.equal(g.push(3), null, 'a pause or tab switch is ignored');
  run(g, 8.3, 100);
  assert.equal(g.scale, 1, '120 Hz headroom: back to full resolution');
}
console.log(
  'PASS: adaptive resolution steps down under 50 fps, holds a floor, climbs back with headroom and backs off after a bounce',
);
{
  const { resolutionFloorFor } = await import('../src/quality.ts');
  assert.ok(Math.abs(resolutionFloorFor('low', 3) - 0.5 / 0.7) < 1e-9, 'Low on a phone: never under 0.5 px per CSS px');
  assert.equal(resolutionFloorFor('medium', 3), 0.6);
  const g = new ResolutionGovernor();
  g.scale = 0.6;
  g.setFloor(0.7);
  assert.equal(g.scale, 0.7, 'a raised floor lifts the scale');
}
console.log('PASS: resolution floor keeps at least 0.5 rendered pixels per CSS pixel');
