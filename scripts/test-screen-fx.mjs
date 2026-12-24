// Screen effects (src/items/screenFx.ts): the levels follow the player's kart state. Pure logic, no browser.
// Run: node --experimental-strip-types scripts/test-screen-fx.mjs
import assert from 'node:assert/strict';
import { createScreenFx } from '../src/items/screenFx.ts';
import { neutralItemState, FX_IN_WASH, FX_JAMMED, FX_WHIRL } from '../shared/sim/index.ts';

const fx = createScreenFx();
const kart = (over) => ({ ...neutralItemState(), ...over });
let time = 0;
const run = (state, seconds, on = true) => {
  for (let t = 0; t < seconds * 60; t++) {
    time += 1 / 60;
    fx.update(state, on, 1 / 60, time);
  }
  return { ...fx.levels() };
};

assert.ok(!fx.active(), 'nothing shows at the start');
run(kart({}), 1);
assert.ok(!fx.active(), 'a kart nothing has hit shows nothing');
// Water: on almost at once in someone's Backwash, and it takes over a second to run off afterwards.
let l = run(kart({ fx: FX_IN_WASH }), 0.3);
assert.ok(l.soak > 0.99 && fx.active(), 'soaked within a third of a second');
l = run(kart({}), 0.8);
assert.ok(
  l.soak > 0.3 && l.soak < 0.8,
  'still wet most of a second after leaving the water (' + l.soak.toFixed(2) + ')',
);
l = run(kart({}), 1.2);
assert.equal(l.soak, 0, 'dry after two seconds');
// Ink: full while there is plenty of time left on it, shrinking over its last moment, gone when it is over.
l = run(kart({ inked: 3 }), 0.4);
assert.ok(l.ink > 0.99);
l = run(kart({ inked: 0.3 }), 0.5);
assert.ok(l.ink > 0.2 && l.ink < 0.5, 'ink shrinks as it runs out (' + l.ink.toFixed(2) + ')');
l = run(kart({}), 0.7);
assert.equal(l.ink, 0);
// Bubble, short circuit, whirlpool: each follows its own cause, together if need be.
l = run(kart({ bubbled: 1, fx: FX_JAMMED | FX_WHIRL }), 0.4);
assert.ok(l.bubble > 0.99 && l.static > 0.99 && l.swirl > 0.99 && l.soak === 0 && l.ink === 0);
l = run(kart({}), 0.6);
assert.ok(!fx.active(), 'all clear again');
// No items race, or no kart: everything clears.
run(kart({ inked: 3, bubbled: 1, fx: FX_IN_WASH }), 0.5);
assert.ok(fx.active());
run(null, 2.5, false);
assert.ok(!fx.active(), 'cleared when the race has no items');
// A script can hold an effect on, then let it follow the kart again.
fx.force({ ink: 1 });
run(kart({}), 0.1);
assert.equal(fx.levels().ink, 1);
fx.force(null);
run(kart({}), 1);
assert.ok(!fx.active());
console.log('PASS: screen effects follow the kart: water, ink, bubble, short circuit, whirlpool');
