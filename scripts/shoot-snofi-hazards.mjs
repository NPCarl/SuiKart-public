// Review shots for the 2026-11-23 Sno-Fi fixes (bobsled chutes and weave, ice strips, the Yeti's new trip).
// Usage: start `npx vite --port 5199`, then NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/shoot-snofi-hazards.mjs <outDir>
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/snoFiSummitLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'snofi-review';
const W = 800,
  H = 450,
  M = L.MARKS,
  MR = L.MAIN_RIBBON,
  LEN = L.LENGTH;
const P = (u, lat = 0, dy = 0) => {
  const p = MR.pointAt(((u % LEN) + LEN) % LEN, lat);
  return [p.x, MR.elevationAt(((u % LEN) + LEN) % LEN) + dy, p.z];
};
const G = L.YETI_GATE_SPOT,
  WS = L.YETI_WAIT_SPOT;
const sledAt = (t) => L.raftState(t, L.RAFTS[0]);
const runMid = 300,
  sink = L.RAFT_RISE_TICKS + Math.round(((L.RAFT_U1 - L.RAFT_U0) / L.RAFT_SPEED) * 60) + 6;
const S = [
  { name: '01-asleep-grid', tick: 0, preGo: 7, view: [P(LEN - 30, -3, 4), [G.x, 14, G.z]] },
  { name: '02-rising-grid', tick: 0, preGo: 3.2, view: [P(LEN - 30, -3, 4), [G.x, 14, G.z]] },
  { name: '03-up-at-go', tick: 0, preGo: 0, view: [P(LEN - 30, -3, 4), [G.x, 14, G.z]] },
  { name: '04-sled-rising', tick: 15, view: [P(L.RAFT_U0 - 24, -2, 3.5), P(L.RAFT_U0 - 3, 0, 0.5)] },
  {
    name: '05-sled-weave',
    tick: runMid,
    view: (() => {
      const s = sledAt(runMid);
      return [P(s.u - 22, -1, 5), P(s.u + 4, s.lateral, 0)];
    })(),
  },
  { name: '06-cross-in-chase', when: 'lap===0&&u>178' },
  { name: '07-cross-in-free', view: [P(120, -14, 30), P(200, 0, 4)] },
  { name: '08-sled-sinking', tick: sink, view: [P(L.RAFT_U1 - 18, 3, 4), P(L.RAFT_U1 + 4, 0, 0)] },
  ...L.ICE_STRIPS.slice(0, 2).map((z, i) => ({
    name: '09-ice-' + (i + 1),
    view: [P(z.u0 - 22, (z.lateralMin + z.lateralMax) / 4, 3), P(z.u0 + 3, (z.lateralMin + z.lateralMax) / 2, 0)],
  })),
  { name: '10-ice-chase', when: `u>${L.ICE_STRIPS[3].u0 - 14}&&u<${L.ICE_STRIPS[3].u0 - 10}` },
  { name: '11-waiting-chase', when: 'lap===0&&u>3585' },
  { name: '12-waiting-free', view: [P(60, -30, 22), [WS.x, 16, WS.z]] },
  { name: '13-cross-out-chase', when: 'lap===1&&u>128' },
  { name: '14-cross-out-free', view: [P(100, -18, 26), P(165, 0, 4)] },
  { name: '15-dance-chase', when: 'lap===2&&u>3590' },
  { name: '16-plunge', view: [P(L.KICKER_LIP - 30, 3, 6), P(L.KICKER_LIP + 20, 4, 2)] },
];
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
await page.goto('http://127.0.0.1:5199/?auto', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
await page.evaluate(() => window.__suikart.setTrack('snofi'));
// CPUs are always Hard (2026-11-23): there is no difficulty button to press.
await page.evaluate(() => {
  document.querySelector('#start').click();
  window.__suikart.pause(true);
  window.__suikart.allAi();
});
await page.addStyleTag({ content: '#touch{display:none!important}' });
await page.waitForTimeout(800);
for (const m of S) {
  let url;
  if (m.view) {
    if (m.tick !== undefined)
      await page.evaluate((t) => {
        const H = window.__suikart;
        if (H.race.tick < t) H.step(t - H.race.tick);
      }, m.tick);
    url = await page.evaluate(
      ([p, l, g]) => window.__suikart.view(p, l, [0, 1, 0], g),
      [m.view[0], m.view[1], m.preGo ?? 0],
    );
  } else {
    const found = await page.evaluate(
      ({ when, LEN }) => {
        const H = window.__suikart,
          test = new Function('race', 'k', 'i', 'u', 'route', 'lap', 'return ' + when);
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
      { when: m.when, LEN },
    );
    if (!found) {
      console.log(m.name, 'not found');
      continue;
    }
    url = await page.evaluate(() => window.__suikart.shot());
  }
  writeFileSync(`${out}/${m.name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(
    m.name,
    'tick',
    await page.evaluate(() => window.__suikart.race.tick),
    'clock',
    await page.evaluate(() => window.__suikart.race.wakeClock),
  );
}
await browser.close();
