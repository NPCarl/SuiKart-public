// Free-camera stills of Area Fifty-Fun (debug). Start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/cam-fiftyfun.mjs <outDir> <shots.json|inline JSON>
// Each shot: {name,u,lat?,up?,ahead?,lookLat?,lookUp?,top?:metres, tick?}
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import * as L from '../shared/sim/tracks/areaFiftyFunLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2];
const src = process.argv[3];
const shots = JSON.parse(existsSync(src) ? readFileSync(src, 'utf8') : src);
const R = L.MAIN_RIBBON,
  LEN = L.LENGTH,
  M = L.MARKS;
const ev = (s) => (typeof s === 'string' ? Function('M', 'L', 'return ' + s)(M, L) : s);
const cams = shots.map((s) => {
  const u = ((ev(s.u) % LEN) + LEN) % LEN,
    p = R.pointAt(u, s.lat ?? 0),
    y = R.elevationAt(u);
  if (s.top) {
    return {
      name: s.name,
      tick: s.tick ?? 0,
      noCeil: true,
      pos: [p.x, y + s.top, p.z + 0.01],
      look: [p.x, y, p.z],
      up: [Math.sin(R.headingAt(u)), 0, Math.cos(R.headingAt(u))],
    };
  }
  const ua = (((u + (s.ahead ?? 20)) % LEN) + LEN) % LEN,
    q = R.pointAt(ua, s.lookLat ?? s.lat ?? 0);
  return {
    hide: s.hide,
    only: s.only,
    pick: s.pick,
    name: s.name,
    tick: s.tick ?? 0,
    pos: [p.x, y + (s.up ?? 2.5), p.z],
    look: [q.x, R.elevationAt(ua) + (s.lookUp ?? 1.5), q.z],
    up: [0, 1, 0],
  };
});
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
page.setDefaultTimeout(300000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5199/?auto', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
await page.evaluate(() => window.__suikart.setTrack('fiftyfun'));
await page.evaluate(() => {
  document.querySelector('#start').click();
  window.__suikart.pause(true);
});
await page.addStyleTag({ content: '#touch{display:none!important}' });
await page.waitForTimeout(1500);
for (const c of cams) {
  if (c.tick) await page.evaluate((n) => window.__suikart.step(n), c.tick);
  const url = await page.evaluate((c) => {
    const H = window.__suikart,
      hid = [];
    if (c.hide)
      H.scene.traverse((o) => {
        if (c.hide.includes(o.name)) {
          o.visible = false;
          hid.push(o);
        }
      });
    if (c.only)
      H.scene.traverse((o) => {
        if (!o.isMesh || !o.visible || o.name === 'dusk-sky') return;
        let p = o,
          keep = false;
        while (p) {
          if (p.name === c.only) {
            keep = true;
            break;
          }
          p = p.parent;
        }
        if (!keep) {
          o.visible = false;
          hid.push(o);
        }
      });
    if (c.noCeil)
      H.scene.traverse((o) => {
        const m = o.material;
        if (
          o.visible &&
          m &&
          !Array.isArray(m) &&
          (o.name === 'desert-floor' ||
            o.name === 'mesa' ||
            (m.color && [0x4b4f55, 0xf3e6d0].includes(m.color.getHex())))
        ) {
          o.visible = false;
          hid.push(o);
        }
      });
    const r = H.view(c.pos, c.look, c.up);
    for (const o of hid) o.visible = true;
    return r;
  }, c);
  if (c.pick)
    console.log(
      'pick',
      c.name,
      await page.evaluate(([px, py]) => {
        const H = window.__suikart;
        const THREE = {};
        const cam = H.camera;
        const rc = new H.Raycaster();
        rc.setFromCamera({ x: px, y: py }, cam);
        const hits = rc.intersectObjects(H.scene.children, true).slice(0, 4);
        return hits.map((h) => {
          let n = [],
            o = h.object;
          while (o) {
            n.push(o.name || o.type);
            o = o.parent;
          }
          return (
            n.join('<') +
            ' col=' +
            h.object.material?.color?.getHexString?.() +
            ' vis=' +
            h.object.visible +
            ' side=' +
            h.object.material?.side +
            ' type=' +
            h.object.type +
            ' face=' +
            h.faceIndex +
            ' d=' +
            h.distance.toFixed(1) +
            ' p=' +
            [h.point.x, h.point.y, h.point.z].map((v) => v.toFixed(1))
          );
        });
      }, c.pick),
    );
  writeFileSync(`${out}/${c.name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log('shot', c.name);
}
await browser.close();
