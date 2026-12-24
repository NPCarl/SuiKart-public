// Headless in-race screenshots of Downpour Drift from the REAL game, at named moments
// (the wedge jump, the High Road, the underpass, the spill, the squeeze...).
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/shoot-downpour.mjs <outDir> [--only=a,b] [--w=1280]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/downpourDriftLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'downpour-shots';
const arg = (n) => (process.argv.find((a) => a.startsWith('--' + n + '=')) || '').split('=')[1];
const only = (arg('only') || '').split(',').filter(Boolean);
const W = Number(arg('w') || 1280),
  H = Math.round((W * 9) / 16);
const M = L.MARKS,
  LEN = L.LENGTH;
// Each moment: wait (stepping the race) until some kart satisfies `when`, then chase it.
// `when` runs in the page with (k, u, route) for each kart; u = metres along the lap.
const MOMENTS = [
  { name: '01-start-gate', when: `race.tick>=20&&i===0` },
  { name: '19-drum', when: `u>${M.aisleB + 70}&&u<${M.aisleB + 80}&&lap<3` },
  { name: '02-fork-signal', when: `u>${M.forkApproach - 6}&&u<${M.forkApproach + 8}&&lap<3` },
  { name: '03-airborne-ramp', when: `k.airborne&&k.plan===1&&u>${M.rampLip}&&u<${M.rampLip + 30}&&lap<3` },
  { name: '04-high-road', when: `route===1&&u>${L.DECK_START_U + 30}&&u<${L.DECK_START_U + 50}&&lap<3` },
  { name: '05-low-road-underpass', when: `route===0&&u>${M.diverge + 6}&&u<${M.diverge + 24}&&lap<3` },
  { name: '06-slick', when: `route===0&&u>${L.SPILL.u0}&&u<${L.SPILL.u0 + 16}&&lap<3` },
  { name: '07-deep-shaft', when: `route===0&&u>${M.diverge + 32}&&u<${M.diverge + 44}&&lap<3` },
  { name: '09-drone-crossing', when: `u>${M.cereal + 5}&&u<${M.cereal + 40}&&lap<3&&canNear(${L.ROLLING_CANS[0].u})` },
  { name: '10-slide-foot', when: `route===1&&u>${L.MERGE_U + 4}&&u<${L.MERGE_U + 14}&&lap<3` },
  { name: '11-low-merge', when: `route===0&&u>${L.MERGE_U + 8}&&u<${L.MERGE_U + 20}&&lap<3` },
  { name: '12-final-turn', when: `u>${M.finalTurn - 30}&&u<${M.finalTurn - 10}&&lap<3` },
  { name: '13-in-alley', when: `u>${M.squeeze + 40}&&u<${M.squeeze + 52}&&lap<3` },
  { name: '14-sweeper', when: `u>${L.SCRUBBER.u - 22}&&u<${L.SCRUBBER.u - 14}&&lap<3` },
  {
    name: '15-produce-fountains',
    when: `u>${M.produce + (45 * 55 * Math.PI) / 180 - 22}&&u<${M.produce + (45 * 55 * Math.PI) / 180 - 12}&&lap<3`,
  },
  { name: '16-beacon', when: `route===0&&u>${M.spillBend - 27}&&u<${M.spillBend - 21}&&lap<3` },
  { name: '17-gateway', when: `u>${M.squeeze - 26}&&u<${M.squeeze - 16}&&lap<3` },
  { name: '18-containers', when: `u>${M.cereal + 48}&&u<${M.cereal + 56}&&lap<3` },
  { name: '08-alley-vault', when: `u>${M.squeeze - 60}&&u<${M.squeeze - 44}&&lap<3` },
  // the sponsor billboards (src/tracks/downpour/billboards.ts): from the start of each straight and near its end
  { name: '20-ad-radar-far', when: `u>${M.aisleC + 10}&&u<${M.aisleC + 20}&&lap<3` },
  { name: '21-ad-radar-near', when: `u>${M.cerealTurn - 70}&&u<${M.cerealTurn - 60}&&lap<3` },
  { name: '22-ad-tapdrop-far', when: `u>${M.mouseHole + 14}&&u<${M.mouseHole + 24}&&lap<3` },
  { name: '23-ad-tapdrop-near', when: `u>${M.finalTurn - 70}&&u<${M.finalTurn - 60}&&lap<3` },
].filter((m) => !only.length || only.some((o) => m.name.includes(o)));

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
await page.goto('http://localhost:5199/?auto', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
await page.evaluate(() => window.__suikart.setTrack('downpour'));
// CPUs are always Hard (2026-11-23): there is no difficulty button to press.
await page.evaluate(() => {
  document.querySelector('#start').click();
  window.__suikart.pause(true);
  window.__suikart.allAi();
});
await page.addStyleTag({ content: '#touch{display:none!important}' });
await page.waitForTimeout(500);
for (const m of MOMENTS) {
  const found = await page.evaluate(
    ({ when, LEN }) => {
      const H = window.__suikart;
      const test = new Function('race', 'k', 'i', 'u', 'route', 'lap', 'canNear', 'return ' + when);
      for (let n = 0; n < 60 * 240; n++) {
        const race = H.race;
        const canNear = (u0) =>
          race.track.hazards.some(
            (h) =>
              h.kind === 'rolling-can' &&
              (() => {
                const p = h.positionAt(race.tick),
                  q = race.track.nearest(p.x, p.z);
                return Math.abs(q.progress * LEN - u0) < 3 && Math.abs(q.lateral) < 12;
              })(),
          );
        for (let i = 0; i < race.karts.length; i++) {
          const k = race.karts[i];
          if (test(race, k, i, k.progress * LEN, k.route, Math.floor(k.total), canNear)) {
            H.followIndex(i);
            return { i, tick: race.tick };
          }
        }
        H.step(1);
      }
      return null;
    },
    { when: m.when, LEN },
  );
  if (!found) {
    console.log(m.name, 'not found');
    continue;
  }
  await page.evaluate(() => window.__suikart.render());
  const info = await page.evaluate(() => window.__suikart.render());
  const url = await page.evaluate(() => window.__suikart.shot());
  writeFileSync(`${out}/${m.name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(
    m.name,
    'kart',
    found.i,
    't',
    (found.tick / 60).toFixed(1) + 's',
    'calls',
    info.calls,
    'tris',
    info.triangles,
  );
}
await browser.close();
