// Headless in-race screenshots of Area Fifty-Fun from the REAL game, at named moments.
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/shoot-fiftyfun.mjs <outDir> [--only=a,b] [--w=1280]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/areaFiftyFunLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'fiftyfun-shots';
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
  { name: '02-tumbleweed-motel', when: `u>${M.motel + 20}&&u<${M.motel + 35}&&lap<3` },
  { name: '03-gift-shop-door', when: `u>${M.shopDoor - 40}&&u<${M.shopDoor - 30}&&lap<3` },
  { name: '04-shop-inside', when: `u>${M.counter - 4}&&u<${M.counter + 2}&&lap<3` },
  { name: '05-shelf-wall', when: `u>${M.stockroom}&&u<${M.stockroom + 6}&&lap<3` },
  { name: '06-descent', when: `u>${M.descent + 120}&&u<${M.descent + 130}&&lap<3` },
  { name: '07-corridor-alien', when: `u>${L.ALIENS[0].u - 30}&&u<${L.ALIENS[0].u - 18}&&lap<3` },
  { name: '08-specimen-window', when: `u>${L.SPECIMEN_WINDOW.u0 - 24}&&u<${L.SPECIMEN_WINDOW.u0 - 14}&&lap<3` },
  { name: '09-bay-a-hairpin', when: `u>${M.hairpinA1 - 10}&&u<${M.hairpinA1}&&lap<3` },
  { name: '10-containment-doors', when: `u>${L.DOORS.u - 30}&&u<${L.DOORS.u - 20}&&lap<3` },
  { name: '11-catwalk', when: `route===1&&u>${L.DECK_START_U + 20}&&u<${L.DECK_START_U + 30}&&lap<3` },
  { name: '12-floor-hairpin', when: `route===0&&u>${M.hairpinB - 8}&&u<${M.hairpinB + 4}&&lap<3` },
  { name: '13-test-hover', when: `u>${L.HOVER.u - 40}&&u<${L.HOVER.u - 30}&&lap<3` },
  { name: '14-toxic-spill', when: `u>${L.TOXIC.u0 - 34}&&u<${L.TOXIC.u0 - 24}&&lap<3` },
  { name: '15-hatch-climb', when: `u>${L.CLIMB_END - 90}&&u<${L.CLIMB_END - 80}&&lap<3` },
  { name: '16-desert-sprint', when: `u>${M.finalRun - 40}&&u<${M.finalRun - 30}&&lap<3` },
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
await page.evaluate(() => window.__suikart.setTrack('fiftyfun'));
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
              h.kind === 'alien' &&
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
