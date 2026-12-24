// Perf safety: for each second of an AI race lap on Area Fifty-Fun, render normally and with all culling off
// (cull layers forced on, far plane 1700 m) and compare pixels; frames that differ by >1% are saved to scratch/.
//   NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/cull-diff-fiftyfun.mjs out.json
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import * as L from '../shared/sim/tracks/areaFiftyFunLayout.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const b = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.setDefaultTimeout(1800000);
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
const res = await page.evaluate(async () => {
  const H = window.__suikart,
    R = H.renderer,
    gl = R.getContext(),
    out = [];
  const W = R.domElement.width,
    Hh = R.domElement.height,
    a = new Uint8Array(W * Hh * 4),
    bb = new Uint8Array(W * Hh * 4);
  // alien sphere check
  const al = [];
  H.scene.traverse((o) => {
    if (o.isSkinnedMesh) {
      o.updateMatrixWorld(true);
      const s = o.boundingSphere?.clone().applyMatrix4(o.matrixWorld);
      al.push(s ? { r: +s.radius.toFixed(2) } : { r: null });
    }
  });
  H.step(300);
  for (let i = 0; i < 88; i++) {
    H.step(60);
    H.render();
    gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.UNSIGNED_BYTE, a);
    const hid = [];
    H.scene.traverse((o) => {
      if (!o.layers.test(H.camera.layers)) {
        hid.push(o);
        o.layers.set(0);
      }
    });
    const far = H.camera.far;
    H.camera.far = 1700;
    H.camera.updateProjectionMatrix();
    R.render(H.scene, H.camera);
    gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.UNSIGNED_BYTE, bb);
    H.camera.far = far;
    H.camera.updateProjectionMatrix();
    for (const o of hid) o.layers.set(31);
    let n = 0,
      mx = 0;
    for (let k = 0; k < a.length; k += 4) {
      const d = Math.max(Math.abs(a[k] - bb[k]), Math.abs(a[k + 1] - bb[k + 1]), Math.abs(a[k + 2] - bb[k + 2]));
      if (d > mx) mx = d;
      if (d > 8) n++;
    }
    const rec = { i, p: H.race.karts[0].total % 1, hidden: hid.length, bad: n, max: mx };
    if (n > 640 * 360 * 0.01) {
      H.render();
      rec.imgA = R.domElement.toDataURL('image/jpeg', 0.7);
      const hid2 = [];
      H.scene.traverse((o) => {
        if (!o.layers.test(H.camera.layers)) {
          hid2.push(o);
          o.layers.set(0);
        }
      });
      H.camera.far = 1700;
      H.camera.updateProjectionMatrix();
      R.render(H.scene, H.camera);
      rec.imgB = R.domElement.toDataURL('image/jpeg', 0.7);
      H.camera.far = far;
      H.camera.updateProjectionMatrix();
      for (const o of hid2) o.layers.set(31);
      // which hidden objects are on screen in B: name/material of hidden meshes
      rec.cam = [H.camera.position.x, H.camera.position.y, H.camera.position.z].map((v) => +v.toFixed(1));
    }
    out.push(rec);
  }
  return { out, al };
});
const LEN = L.LENGTH;
for (const x of res.out) x.u = Math.round(x.p * LEN);
for (const x of res.out) {
  if (x.imgA) {
    writeFileSync(`scratch/cd-${x.u}-A.jpg`, Buffer.from(x.imgA.split(',')[1], 'base64'));
    writeFileSync(`scratch/cd-${x.u}-B.jpg`, Buffer.from(x.imgB.split(',')[1], 'base64'));
    delete x.imgA;
    delete x.imgB;
  }
}
writeFileSync(process.argv[2], JSON.stringify(res, null, 1));
console.log('alien spheres', JSON.stringify(res.al));
console.log(
  'frames',
  res.out.length,
  'frames with >0.1% pixels changed:',
  res.out
    .filter((x) => x.bad > 640 * 360 * 0.001)
    .map((x) => `u${x.u}:${x.bad}px max${x.max}`)
    .join(' ') || 'none',
);
console.log(
  'worst',
  JSON.stringify(
    [...res.out]
      .sort((a, b) => b.bad - a.bad)
      .slice(0, 5)
      .map((x) => [x.u, x.bad, x.max, x.hidden]),
  ),
);
await b.close();
