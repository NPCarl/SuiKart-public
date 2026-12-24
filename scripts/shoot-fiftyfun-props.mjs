// S-4 Corridor) and the item pickups, plus draw calls / triangles at race moments.
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/shoot-fiftyfun-props.mjs <outDir> [--w=640] [--only=a,b] [--measure-only]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/areaFiftyFunLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'fiftyfun-props';
const arg = (n) => (process.argv.find((a) => a.startsWith('--' + n + '=')) || '').split('=')[1];
const only = (arg('only') || '').split(',').filter(Boolean);
const measureOnly = process.argv.includes('--measure-only');
const W = Number(arg('w') || 640),
  H = Math.round((W * 9) / 16);
const M = L.MARKS,
  R = L.MAIN_RIBBON,
  E = (u) => R.elevationAt(u);
const rails = (u) => L.mainRails(u);
const P = (u, lat, dy = 0) => {
  const p = R.pointAt(u, lat);
  return [p.x, E(u) + dy, p.z];
};
// Road views: camera and target from road stations. Prop views: from copy `i` of a named InstancedMesh (or a
// placed prop group), `dist` metres in front of it and `side` metres to its right, `up` metres high.
const VIEWS = [
  {
    name: 'p1-motel-row',
    pos: P(M.motel + 8, rails(M.motel + 8).min + 3, 4),
    look: P(M.motel + 60, rails(M.motel + 60).min - 16, 2),
  },
  {
    name: 'p2-diner-gas',
    pos: P(M.motel + 30, rails(M.motel + 30).max - 2, 4),
    look: P(M.motel + 75, rails(M.motel + 75).max + 14, 3),
  },
  { name: 'p3-tower-billboard', pos: P(10, 0, 4), look: P(80, 8, 8) },
  { name: 'p4-billboard-back', pos: P(75, rails(75).min - 30, 3), look: P(48, rails(48).min - 11, 6) },
  { name: 'p5-workbenches', prop: 'workbench-set', i: 0, dist: 12, side: 4, up: 3 },
  { name: 'p6-lockers', prop: 'locker-bank', i: 1, dist: 11, side: -4, up: 2.5 },
  { name: 'p7-consoles', prop: 'control-console', i: 0, dist: 11, side: 4, up: 3 },
  { name: 'p8-wall-pipes', prop: 'wall-pipes', i: 2, dist: 7, side: 9, up: 1.2 },
  { name: 'p9-pickups', pos: P(1242 - 16, 0, 2.2), look: P(1242, 0, 1.4) },
  {
    name: 'p10-motel-sign-doors',
    pos: P(M.motel - 2, rails(M.motel - 2).min + 1, 3.5),
    look: P(M.motel + 24, rails(M.motel + 24).min - 12, 4),
  },
  { name: 'p11-tower-band', pos: P(95, rails(95).max + 12, 12), look: P(95, rails(95).max + 42, 19) },
  {
    name: 'p12-diner-cars',
    pos: P(M.motel + 38, rails(M.motel + 38).max - 1, 2.5),
    look: P(M.motel + 55, rails(M.motel + 55).max + 9, 2),
  },
];
const MOMENTS = [
  ['start-grid', `race.tick>=20&&i===0`],
  ['motel-row', `u>${M.motel + 20}&&u<${M.motel + 30}&&lap<3`],
  ['diner', `u>${M.motel + 60}&&u<${M.motel + 70}&&lap<3`],
  ['corridor', `u>${L.ALIENS[1].u + 60}&&u<${L.ALIENS[1].u + 70}&&lap<3`],
  ['bay-a', `u>${M.bayA + 30}&&u<${M.bayA + 40}&&lap<3`],
  ['hall', `u>${M.testBay - 20}&&u<${M.testBay - 10}&&lap<3`],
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
await page.evaluate(() => window.__suikart.loadKartLods());
await page.waitForTimeout(500);
for (const [name, when] of MOMENTS) {
  const ok = await page.evaluate(
    ({ when, LEN }) => {
      const H = window.__suikart,
        test = new Function('race', 'k', 'i', 'u', 'lap', 'return ' + when);
      for (let n = 0; n < 60 * 300; n++) {
        const race = H.race;
        for (let i = 0; i < race.karts.length; i++) {
          const k = race.karts[i];
          if (test(race, k, i, k.progress * LEN, Math.floor(k.total))) {
            H.followIndex(i);
            return true;
          }
        }
        H.step(1);
      }
      return false;
    },
    { when, LEN: L.LENGTH },
  );
  if (!ok) {
    console.log(name, 'not found');
    continue;
  }
  await page.evaluate(() => window.__suikart.render());
  const r = await page.evaluate(() => {
    const H = window.__suikart,
      g = H.scene.getObjectByName('area-fifty-fun') ?? H.scene.children.find((o) => o.name && o.name.includes('fifty'));
    const all = H.render();
    if (!g) return { calls: all.calls, tris: all.triangles, worldCalls: NaN, worldTris: NaN };
    g.visible = false;
    const rest = H.render();
    g.visible = true;
    return {
      calls: all.calls,
      tris: all.triangles,
      worldCalls: all.calls - rest.calls,
      worldTris: all.triangles - rest.triangles,
    };
  });
  console.log(
    name.padEnd(12),
    'total calls',
    r.calls,
    'tris',
    r.tris,
    '| track calls',
    r.worldCalls,
    'tris',
    r.worldTris,
  );
}
if (!measureOnly)
  for (const v of VIEWS) {
    if (only.length && !only.some((o) => v.name.includes(o))) continue;
    let { pos, look } = v;
    if (v.prop) {
      const pl = await page.evaluate(({ prop, i, dist, side, up }) => {
        const T = window.__suikart.THREE ?? null,
          o = window.__suikart.scene.getObjectByName(prop);
        if (!o || !o.isInstancedMesh) return null;
        const m = new o.matrixWorld.constructor();
        o.getMatrixAt(Math.min(i, o.count - 1), m);
        m.premultiply(o.matrixWorld);
        const e = m.elements,
          px = e[12],
          py = e[13],
          pz = e[14],
          fl = Math.hypot(e[8], e[10]),
          fx = e[8] / fl,
          fz = e[10] / fl; // local +z = the prop's front
        return { pos: [px + fx * dist - fz * side, py + up, pz + fz * dist + fx * side], look: [px, py + 1.2, pz] };
      }, v);
      if (!pl) {
        console.log(v.name, 'prop not found');
        continue;
      }
      ({ pos, look } = pl);
    }
    const url = await page.evaluate(({ pos, look }) => window.__suikart.view(pos, look), { pos, look });
    writeFileSync(`${out}/${v.name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
    console.log('shot', v.name);
  }
await browser.close();
