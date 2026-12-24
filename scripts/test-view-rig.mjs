// The chase camera's framing for each window shape (src/viewRig.ts): wide windows are untouched, a phone held
// upright gets a wider angle and a higher camera, and the change between the two is gradual.
//   node --experimental-strip-types scripts/test-view-rig.mjs
import assert from 'node:assert/strict';
import { viewRig, uprightAmount, acrossFov, UPRIGHT_FOV, MAX_FOV, UPRIGHT_FROM, UPRIGHT_FULL } from '../src/viewRig.ts';

const CLASS_FOVS = [62, 64, 68, 72];
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// Wide windows (desktop, a phone or tablet sideways, a square window): exactly the camera they had.
for (const [w, h] of [
  [1920, 1080],
  [852, 393],
  [667, 375],
  [1180, 820],
  [1024, 768],
  [800, 800],
  [1000, 1250],
])
  for (const f of CLASS_FOVS) {
    const r = viewRig(w / h, f);
    assert.deepEqual(
      r,
      { fov: f, upright: 0, distance: 1, height: 1, stretch: 1, lookLift: 0 },
      `${w}x${h} at ${f} is unchanged`,
    );
  }
// A phone held upright, in a browser or a wallet browser with its bars: the full upright rig.
for (const [w, h] of [
  [390, 844],
  [393, 852],
  [430, 932],
  [360, 780],
  [320, 568],
  [390, 690],
  [412, 740],
]) {
  const r = viewRig(w / h, 64);
  assert.equal(r.upright, 1, `${w}x${h} is fully upright`);
  assert.equal(r.fov, UPRIGHT_FOV);
  const across = acrossFov(r.fov, w / h);
  assert.ok(across >= 46 && across <= 64, `${w}x${h}: ${across.toFixed(1)} degrees across is a usable view`);
  assert.ok(across > acrossFov(64, w / h) + 14, `${w}x${h}: much wider than the old keyhole`);
  assert.ok(
    r.height > 1 && r.distance >= 1 && r.stretch < 1 && r.lookLift < 0,
    'higher, no closer, less stretch at speed, looking further down',
  );
}
// The speed classes still differ upright, in the same order, and never past the limit.
{
  const fovs = CLASS_FOVS.map((f) => viewRig(390 / 844, f).fov);
  for (let i = 1; i < fovs.length; i++) assert.ok(fovs[i] > fovs[i - 1], 'a faster class is wider upright too');
  for (const f of [...CLASS_FOVS, 90, 120])
    assert.ok(viewRig(0.4, f).fov <= Math.max(MAX_FOV, f), 'never past the limit');
}
// A tablet held upright barely changes (it raced upright before).
{
  const r = viewRig(768 / 1024, 64);
  assert.ok(
    r.upright > 0 && r.upright < 0.25 && r.fov < 70,
    'a tablet upright is almost as before: ' + JSON.stringify(r),
  );
}
// No jump anywhere between wide and upright: every number moves gradually with the window's shape.
{
  let prev = viewRig(1, 64);
  for (let a = 1; a >= 0.3; a -= 0.002) {
    const r = viewRig(a, 64);
    assert.ok(
      Math.abs(r.fov - prev.fov) < 0.5 &&
        Math.abs(r.height - prev.height) < 0.01 &&
        Math.abs(r.distance - prev.distance) < 0.01 &&
        Math.abs(r.lookLift - prev.lookLift) < 0.02,
      'smooth at aspect ' + a.toFixed(3),
    );
    assert.ok(r.fov >= prev.fov - 1e-9, 'never narrower as the window gets taller');
    prev = r;
  }
  assert.ok(near(uprightAmount(UPRIGHT_FROM), 0) && near(uprightAmount(UPRIGHT_FULL), 1));
}
// Junk shapes fall back to the wide rig instead of breaking the camera.
for (const a of [0, -1, NaN, Infinity]) assert.equal(viewRig(a, 64).upright, 0);
console.log(
  'PASS: view rig (wide windows unchanged, upright phones wider and higher, classes kept, smooth in between)',
);
