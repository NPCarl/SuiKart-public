// Review shots of Sno-Fi Summit from the REAL game: chase moments and free-camera views of trouble spots.
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/shoot-alpine-review.mjs <outDir> [--only=a,b] [--w=640]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/snoFiSummitLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'alpine-review';
const arg = (n) => (process.argv.find((a) => a.startsWith('--' + n + '=')) || '').split('=')[1];
const only = (arg('only') || '').split(',').filter(Boolean);
const W = Number(arg('w') || 640),
  H = Math.round((W * 9) / 16);
const M = L.MARKS,
  MR = L.MAIN_RIBBON;
const P = (u, lat = 0, dy = 0) => {
  const p = MR.pointAt(u, lat);
  return [p.x, MR.elevationAt(u) + dy, p.z];
};
const RS = L.YETI_ROAD_STEPS[0];
const PR = L.PLUNGE_RIBBON,
  PP = (u, lat = 0, dy = 0) => {
    const p = PR.pointAt(u, lat);
    return [p.x, PR.elevationAt(u) + dy, p.z];
  };
// Free views: [pos, look] (at `tick` if given). Chase moments: a `when` test on (race,k,i,u,route,lap).
// The Yeti's times are on his own clock (ticks since he woke): `woke` views first run the race until he wakes.
const YW = L.YETI.wakeTicks;
const SHOTS = [
  // The Yeti's footprints before he has walked (race start), and once he has crossed Chalet Row.
  { name: 'a-prints-start', tick: 1, view: [P(RS.road.u - 26, -2, 4), P(RS.road.u, RS.road.lateral, 0)] },
  {
    name: 'b-prints-laid',
    woke: YW + RS.land + L.YETI.plantTicks + 120,
    view: [P(RS.road.u - 26, -2, 4), P(RS.road.u, RS.road.lateral, 0)],
  },
  {
    name: 'b2-prints-close',
    woke: L.yetiPrintTick(L.YETI_ROAD_STEPS[1]) + 120,
    view: [P(RS.road.u - 12, RS.road.lateral - 3, 1.6), P(RS.road.u, RS.road.lateral, -0.3)],
  },
  {
    name: 'b4-print-dent',
    woke: L.yetiPrintTick(L.YETI_ROAD_STEPS[1]) + 120,
    view: [P(RS.road.u + 3, RS.road.lateral - 9, 4), P(RS.road.u, RS.road.lateral, -0.5)],
  },
  {
    name: 'b3-prints-chase',
    when: `race.wakeTick>=0&&race.tick-race.wakeTick>${L.yetiPrintTick(L.YETI_ROAD_STEPS[1]) + 60}&&u>${RS.road.u - 16}&&u<${RS.road.u - 10}`,
  },
  {
    name: 'c-prints-high',
    woke: YW + L.YETI_WALK_TICKS - 200,
    view: [
      [-120, 90, -60],
      [-170, 0, 60],
    ],
  },
  // The Ski Jump sliding into the flume, from the flume (the lower road).
  { name: 'd-merge-flume', tick: 600, view: [P(L.MERGE_U - 75, 2, 2.6), P(L.MERGE_U - 10, 5, 1)] },
  { name: 'e-merge-high', view: [P(L.MERGE_U - 40, -34, 16), P(L.MERGE_U - 5, 4, 0)] },
  { name: 'f-merge-end', view: [P(L.MERGE_U + 8, -5, 2.4), P(L.MERGE_END_U + 20, 2, 0)] },
  { name: 'g-merge-chase', when: `route===0&&u>${L.MERGE_U - 30}&&u<${L.MERGE_U - 22}&&lap<3` },
  { name: 'g2-plunge-chase', when: `route===1&&u>${L.MERGE_U - 45}&&u<${L.MERGE_U - 38}&&lap<3` },
  { name: 'g3-plunge-bank', view: [PP(1330, 30, 3), PP(1365, 0, -3)] },
  { name: 'g6-funnel-start', view: [P(L.FUNNEL_START - 30, -6, 3), P(L.FUNNEL_START + 10, 9, 1)] },
  { name: 'g4-merge-nose', view: [P(L.MERGE_WALL_END - 22, -6, 3.2), P(L.MERGE_WALL_END + 6, 4, 0)] },
  { name: 'g5-merge-left', view: [P(L.MERGE_U - 30, 22, 9), P(L.MERGE_U + 5, 6, 2)] },
  // The Ice Tunnel.
  { name: 'h-tunnel-entry', view: [P(M.drain + 10, 0, 2.4), P(M.drain + 70, 0, -1)] },
  { name: 'h2-tunnel-portal', view: [P(M.drain + 28, -2, 2.2), P(M.drain + 60, 0, 1.5)] },
  { name: 'h3-tunnel-inside', view: [P(M.drain + 70, -3, 1.6), P(M.drain + 95, 2, 4)] },
  { name: 'h4-tunnel-exit', view: [P(M.canyon + 40, 4, 6), P(M.canyon - 10, 0, -6)] },
  { name: 'i-tunnel-outside', view: [P(M.drain + 60, -40, 14), P(M.drain + 70, 0, -2)] },
  // The peaks round the resort.
  {
    name: 'j-peaks-north',
    view: [
      [-60, 8, -40],
      [-500, 140, 800],
    ],
  },
  {
    name: 'k-peaks-west',
    view: [
      [-60, 8, -40],
      [-900, 140, -200],
    ],
  },
  {
    name: 'l-horn',
    view: [
      [-300, 30, 250],
      [-497, 90, 415],
    ],
  },
].filter((m) => !only.length || only.some((o) => m.name.startsWith(o)));

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(600000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[page]', m.text().slice(0, 300));
});
await page.goto('http://localhost:5199/?auto', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
await page.evaluate(() => window.__suikart.setTrack('snofi'));
// CPUs are always Hard (2026-11-23): there is no difficulty button to press.
await page.evaluate(() => {
  document.querySelector('#start').click();
  window.__suikart.pause(true);
  window.__suikart.allAi();
});
await page.addStyleTag({ content: '#touch{display:none!important}' });
await page.waitForTimeout(500);
for (const m of SHOTS) {
  let url;
  if (m.view) {
    if (m.tick !== undefined)
      await page.evaluate((t) => {
        const H = window.__suikart;
        if (H.race.tick < t) H.step(t - H.race.tick);
      }, m.tick);
    if (m.woke !== undefined)
      await page.evaluate((w) => {
        const H = window.__suikart;
        while (H.race.wakeTick < 0 && H.race.tick < 3600) H.step(1);
        const t = H.race.wakeTick + w;
        if (H.race.tick < t) H.step(t - H.race.tick);
      }, m.woke);
    url = await page.evaluate(([p, l]) => window.__suikart.view(p, l), m.view);
  } else {
    const found = await page.evaluate(
      ({ when, LEN }) => {
        const H = window.__suikart;
        const test = new Function('race', 'k', 'i', 'u', 'route', 'lap', 'return ' + when);
        for (let n = 0; n < 60 * 300; n++) {
          const race = H.race;
          for (let i = 0; i < race.karts.length; i++) {
            const k = race.karts[i];
            if (test(race, k, i, k.progress * LEN, k.route, Math.floor(k.total))) {
              H.followIndex(i);
              return true;
            }
          }
          H.step(1);
        }
        return false;
      },
      { when: m.when, LEN: L.LENGTH },
    );
    if (!found) {
      console.log(m.name, 'not found');
      continue;
    }
    await page.evaluate(() => window.__suikart.render());
    url = await page.evaluate(() => window.__suikart.shot());
  }
  const info = await page.evaluate(() => window.__suikart.info());
  writeFileSync(`${out}/${m.name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(
    m.name,
    'tick',
    await page.evaluate(() => window.__suikart.race.tick),
    'calls',
    info.calls,
    'tris',
    info.triangles,
  );
}
await browser.close();
