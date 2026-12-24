// Double-tap accelerator boost: activation, 20 s recharge, snapshot + wire round-trip.
// Run: node --experimental-strip-types scripts/test-manual-boost.mjs
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  serializeRace,
  deserializeRace,
  MANUAL_BOOST_RECHARGE,
  MANUAL_BOOST_SECONDS,
  DOUBLE_TAP_WINDOW,
} from '../shared/sim/race.ts';
import { OVAL_TRACK } from '../shared/sim/tracks/oval.ts';
import { packKart, unpackKart } from '../shared/net/protocol.ts';

const GAS = { steer: 0, throttle: true, brake: false, drift: false },
  OFF = { steer: 0, throttle: false, brake: false, drift: false };
const mk = () => createRace({ seed: 7, track: OVAL_TRACK, kartIds: ['shell'], drivers: ['human'] });
const run = (race, input, n) => {
  let ev = [];
  for (let i = 0; i < n; i++) ev = ev.concat(stepRace(race, [input]));
  return ev;
};
const fired = (ev) => ev.filter((e) => e.type === 'manualBoost' && e.kart === 0).length;

// Holding the gas never triggers it.
{
  const r = mk();
  assert.equal(fired(run(r, GAS, 600)), 0, 'holding gas must not boost');
  assert.equal(r.karts[0].nitro, 0);
}

// Slow double tap (gap longer than the window) does not trigger.
{
  const r = mk();
  run(r, GAS, 3);
  run(r, OFF, Math.ceil(DOUBLE_TAP_WINDOW * 60) + 3);
  assert.equal(fired(run(r, GAS, 3)), 0, 'slow taps must not boost');
}

// Quick double tap triggers, starts the 20 s recharge, and cannot re-fire until ready.
{
  const r = mk(),
    k = r.karts[0];
  run(r, GAS, 120);
  run(r, OFF, 6);
  run(r, GAS, 6);
  run(r, OFF, 6);
  const ev = run(r, GAS, 1);
  assert.equal(fired(ev), 1, 'double tap must boost');
  assert.ok(
    Math.abs(k.boost - (MANUAL_BOOST_SECONDS - 1 / 60)) < 1e-9 || k.boost >= MANUAL_BOOST_SECONDS - 1 / 60 - 1e-9,
    'boost seconds set',
  );
  assert.ok(Math.abs(k.nitro - MANUAL_BOOST_RECHARGE) < 1e-9, 'recharge starts at 20 s');
  const before = k.speed;
  run(r, GAS, 60);
  assert.ok(k.speed > before, 'kart speeds up under boost');
  // Spam taps during recharge: nothing.
  let n = 0;
  for (let t = 0; t < ((MANUAL_BOOST_RECHARGE - 2) * 60) / 8; t++) {
    n += fired(run(r, OFF, 4));
    n += fired(run(r, GAS, 4));
  }
  assert.equal(n, 0, 'no boost while recharging');
  assert.ok(k.nitro > 0, 'still recharging');
  // Snapshot + wire round-trip mid-recharge.
  const snap = JSON.parse(JSON.stringify(serializeRace(r)));
  const r2 = deserializeRace(snap, OVAL_TRACK);
  assert.deepEqual(r2.karts[0], JSON.parse(JSON.stringify(k)));
  const u = unpackKart(packKart(k), k.kartId, k.driver);
  assert.ok(
    Math.abs(u.nitro - k.nitro) < 1e-4 &&
      Math.abs(u.tapWindow - k.tapWindow) < 1e-4 &&
      u.prevThrottle === k.prevThrottle,
    'wire keeps boost state',
  );
  // After the full recharge it works again.
  run(r, GAS, Math.ceil(k.nitro * 60) + 2);
  assert.equal(k.nitro, 0, 'recharged');
  run(r, OFF, 5);
  run(r, GAS, 5);
  run(r, OFF, 5);
  assert.equal(fired(run(r, GAS, 1)), 1, 'ready again after 20 s');
}
// Old 23-field frames still decode.
{
  const r = mk();
  const p = packKart(r.karts[0]).slice(0, 23);
  const u = unpackKart(p, 'shell', 'human');
  assert.equal(u.nitro, 0);
}
console.log(
  `PASS: double-tap boost (${MANUAL_BOOST_SECONDS} s boost, ${DOUBLE_TAP_WINDOW} s tap window, ${MANUAL_BOOST_RECHARGE} s recharge, snapshot + wire)`,
);
