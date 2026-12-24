// Soft particles (src/particles.ts): the bookkeeping behind sparks, smoke and ink. Pure logic, no browser.
// Run: node --experimental-strip-types scripts/test-particles.mjs
import assert from 'node:assert/strict';
import { ParticleField, SHAPE, blank, reset, tint, tintEnd } from '../src/particles.ts';
import * as THREE from 'three';

const field = new ParticleField(8);
const p = blank();
assert.equal(field.count, 0);
assert.ok(!field.mesh.visible, 'nothing in the air: nothing drawn');

// One spark: it flies, falls, bounces off the road and is gone when its time is up.
p.y = 1;
p.vx = 4;
p.vy = 2;
p.gravity = 14;
p.floor = 0;
p.bounce = 0.5;
p.life = 0.5;
p.shape = SHAPE.streak;
field.spawn(p);
field.update(1 / 60);
assert.equal(field.count, 1);
assert.ok(field.mesh.visible && field.mesh.geometry.instanceCount === 1, 'one particle, one instance drawn');
const gpu = field.mesh.geometry.getAttribute('aPos').data.array;
let lowest = Infinity;
for (let i = 0; i < 28; i++) {
  field.update(1 / 60);
  lowest = Math.min(lowest, gpu[1]);
}
assert.ok(lowest >= 0, 'it never goes through the road (' + lowest + ')');
assert.ok(gpu[0] > 0.5, 'it has travelled');
field.update(1 / 60);
field.update(1 / 60);
assert.equal(field.count, 0, 'gone after its life');
assert.ok(!field.mesh.visible && field.mesh.geometry.instanceCount === 0);

// Full: extra particles are dropped, and the ones that die make room without disturbing the rest.
reset(p);
p.life = 1;
for (let i = 0; i < 20; i++) {
  p.x = i;
  p.life = i < 4 ? 0.1 : 1;
  field.spawn(p);
}
assert.equal(field.count, 8, 'never more than its capacity');
for (let i = 0; i < 10; i++) field.update(1 / 60);
assert.equal(field.count, 4, 'the short-lived four are gone');
const xs = [];
for (let i = 0; i < 4; i++) xs.push(gpu[i * field.mesh.geometry.getAttribute('aPos').data.stride]);
assert.deepEqual(
  xs.sort((a, b) => a - b),
  [4, 5, 6, 7],
  'and the survivors are the long-lived four',
);

// A puff swells and fades; its colour runs from its first tint to its last.
field.clear();
assert.equal(field.count, 0);
reset(p);
p.shape = SHAPE.puff;
p.size = 1;
p.grow = 3;
p.life = 1;
p.fadeIn = 0.1;
p.fadeOut = 0.5;
tint(p, new THREE.Color(1, 0, 0));
tintEnd(p, new THREE.Color(0, 0, 1));
field.spawn(p);
const col = field.mesh.geometry.getAttribute('aCol').data.array;
field.update(0.05);
assert.ok(gpu[3] > 1 && gpu[3] < 1.5 && col[11] > 0.4 && col[11] < 0.6, 'half faded in, just starting to swell');
for (let i = 0; i < 9; i++) field.update(0.1);
assert.ok(gpu[3] > 2.9 && col[11] < 0.15, 'nearly three times the size and nearly gone');
assert.ok(col[8] < 0.1 && col[10] > 0.9, 'and it has turned from red to blue');

// reset() really does put every field back.
p.x = 9;
p.stretch = 3;
p.floor = 2;
reset(p);
assert.deepEqual(p, blank());
console.log('particles OK');
