// Headless 6-AI races on Coral City Circuit (shared sim TrackDef).
// Run: node --experimental-strip-types scripts/test-coral-race.mjs [--verbose]
import { SPEED_SCALE } from '../shared/sim/kartStats.ts';
import assert from 'node:assert/strict';
import { createRace, stepRace, serializeRace, deserializeRace, raceTime, KART_IDS } from '../shared/sim/index.ts';
import { CORAL_CITY_TRACK as T } from '../shared/sim/tracks/coralCity.ts';
import * as L from '../shared/sim/tracks/coralCityLayout.ts';

const ALL_AI = KART_IDS.map(() => 'ai');
const verbose = process.argv.includes('--verbose');
function finite(v) {
  if (typeof v === 'number') assert.ok(Number.isFinite(v));
  else if (v && typeof v === 'object') for (const x of Object.values(v)) finite(x);
}
function run(difficulty, seed = 3) {
  const race = createRace({ seed, track: T, kartIds: KART_IDS, difficulty, drivers: ALL_AI });
  const laps = race.karts.map(() => []);
  let lastLap = race.karts.map(() => 0);
  const lapStart = race.karts.map(() => 0);
  const counts = {};
  while (!race.finished && race.tick < 60 * 480) {
    for (const e of stepRace(race)) counts[e.type] = (counts[e.type] || 0) + 1;
    if (race.tick % 30 === 0) finite(serializeRace(race));
    race.karts.forEach((k, i) => {
      if (k.finished) return;
      const loc = T.nearest(k.pos.x, k.pos.z, k.progress);
      const rail = T.guardrailAt(loc.progress);
      assert.ok(loc.lateral <= rail.max + 1e-6 && loc.lateral >= rail.min - 1e-6, 'kart ' + i + ' outside walls');
      assert.ok(!k.airborne, 'kart ' + i + ' fell/airborne at tick ' + race.tick);
      const ground = T.surfaceHeightAt(k.pos.x, k.pos.z, loc.progress);
      assert.ok(Math.abs(k.pos.y - ground) < 0.05, 'kart ' + i + ' off the causeway surface');
      const lap = Math.floor(Math.max(0, k.total));
      if (lap > lastLap[i]) {
        laps[i].push((race.tick - lapStart[i]) / 60);
        lapStart[i] = race.tick;
        lastLap[i] = lap;
      }
    });
    race.karts.forEach((k, i) => {
      if (k.finished && laps[i].length < race.laps) {
        laps[i].push((k.finishTick - lapStart[i]) / 60);
      }
    });
  }
  assert.ok(race.finished, difficulty + ': race did not finish');
  assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6]);
  for (const k of race.karts) assert.equal(k.checkpoint, race.laps * T.checkpoints.length);
  return { race, laps, counts };
}
const results = {};
// CPUs are Hard only since 2026-11-23 (Easy removed; a gentler race is a lower Leverage, see test-leverage.mjs).
for (const d of ['hard']) {
  const t0 = performance.now();
  const { race, laps, counts } = run(d);
  const flying = laps.map((l) => Math.min(...l.slice(1)));
  const best = Math.min(...flying),
    avg = flying.reduce((a, b) => a + b) / flying.length;
  results[d] = { best, avg, winner: race.karts.find((k) => k.finishPlace === 1).finishTick / 60 };
  console.log(
    `PASS: Coral City 6-AI ${d}: race ${raceTime(race).toFixed(1)} s, winner ${results[d].winner.toFixed(1)} s, ` +
      `best flying lap ${best.toFixed(1)} s, mean flying lap ${avg.toFixed(1)} s, pads ${counts.padBoost ?? 0}, impacts ${counts.impact ?? 0} ` +
      `(${((performance.now() - t0) / 1000).toFixed(1)} s CPU)`,
  );
  if (verbose) laps.forEach((l, i) => console.log('  ', race.karts[i].kartId, l.map((x) => x.toFixed(1)).join(' / ')));
}
// 75-86.5 s at the original pace, divided by the global kart speed multiplier. (The top was 85 s until
// obstacle/hazard hits got 10% harsher on 2026-10-24, which costs hard AI ~0.4 s a lap.)
assert.ok(
  results.hard.avg >= 75 / SPEED_SCALE && results.hard.avg <= 92 / SPEED_SCALE,
  `Hard flying laps must sit in the ${(75 / SPEED_SCALE).toFixed(1)}-${(92 / SPEED_SCALE).toFixed(1)} s target (upper end 86.5 -> 92 on 2026-10-29: the slower launch, ACCEL_STRETCH, adds ~3.6 s a lap), got ` +
    results.hard.avg.toFixed(2),
);

// Determinism + snapshot round-trip on Coral City (hazards are tick-driven).
{
  const go = (split) => {
    let race = createRace({ seed: 9, track: T, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
    for (let t = 0; t < 3000; t++) {
      if (t === split) race = deserializeRace(JSON.parse(JSON.stringify(serializeRace(race))), T);
      stepRace(race);
    }
    return JSON.stringify(serializeRace(race));
  };
  assert.equal(go(-1), go(-1));
  assert.equal(go(-1), go(1400));
  console.log('PASS: Coral City determinism + mid-race snapshot restore');
}
// Checkpoint integrity: a kart teleported past the line without driving the lap is not credited.
{
  const race = createRace({ seed: 1, track: T, kartIds: KART_IDS, drivers: ['human'] });
  const k = race.karts[0];
  // Shortcut: jump 60% of a lap ahead in one tick (as a cut across the city would).
  const far = T.sample(0.6, 0);
  k.pos.x = far.x;
  k.pos.z = far.z;
  stepRace(race, []);
  assert.ok(k.total < 0.1 && k.checkpoint === 0, 'shortcut teleport not credited');
  console.log('PASS: Coral City checkpoint gating');
}
// Urchins stick to a kart for 3 s and slow it; the timer is part of snapshots and the wire format.
{
  const urchin = T.hazards.find((h) => h.kind === 'urchin');
  assert.ok(urchin && urchin.stickSeconds === 3, 'coral urchins carry stickSeconds=3');
  const setup = () => {
    const race = createRace({ seed: 5, track: T, kartIds: KART_IDS, drivers: ['human'] });
    const k = race.karts[0];
    const u = urchin.positionAt(0);
    const near = T.nearest(u.x, u.z);
    // approach the urchin from 12 m behind along the road at speed, dead centre on it
    const back = T.sample(((near.progress * T.length - 12 + T.length) % T.length) / T.length, near.lateral);
    k.pos.x = back.x;
    k.pos.y = back.y;
    k.pos.z = back.z;
    k.yaw = T.heading(near.progress);
    k.speed = 30;
    k.vel.x = Math.sin(k.yaw) * 30;
    k.vel.z = Math.cos(k.yaw) * 30;
    k.progress = near.progress;
    k.total = k.progress;
    k.checkpoint = 0;
    return { race, k };
  };
  const { race, k } = setup();
  const input = [{ steer: 0, throttle: true, brake: false, drift: false }];
  let stuckTick = -1,
    sawEvent = false,
    maxStuck = 0;
  for (let t = 0; t < 60 * 8; t++) {
    const ev = stepRace(race, input);
    if (ev.some((e) => e.type === 'stuck' && e.kart === 0)) sawEvent = true;
    if (k.stuck > 0 && stuckTick < 0) stuckTick = race.tick;
    maxStuck = Math.max(maxStuck, k.stuck);
    if (stuckTick >= 0 && race.tick === stuckTick + 30) {
      // half a second after sticking: top speed is halved (34 * SPEED_SCALE * 0.5 * stat <= 17 * SPEED_SCALE for the fastest kart class, plus slack)
      assert.ok(k.stuck > 2.4 && k.stuck < 3, 'stuck timer counts down from 3 s, got ' + k.stuck);
      assert.ok(k.speed <= 22 * SPEED_SCALE, 'stuck kart must be slowed, speed ' + k.speed.toFixed(1));
    }
    if (stuckTick >= 0 && race.tick === stuckTick + 60 * 3 - 2) assert.ok(k.stuck > 0, 'still stuck just before 3 s');
    if (stuckTick >= 0 && race.tick === stuckTick + 60 * 3 + 2) {
      assert.equal(k.stuck, 0, 'released after 3 s');
    }
    if (stuckTick >= 0 && race.tick === stuckTick + 60 * 3 + 60 * 3) {
      assert.ok(
        k.speed > 22,
        'kart accelerates normally again after the urchin falls off, speed ' + k.speed.toFixed(1),
      );
      break;
    }
  }
  assert.ok(sawEvent && stuckTick > 0, 'urchin contact emits a stuck event');
  assert.ok(
    maxStuck <= 3 + 1e-9 && maxStuck > 2.9,
    'stuck is capped at 3 s (no re-stick while stuck), got ' + maxStuck,
  );
  // snapshot + wire round trips preserve the timer
  const { race: r2, k: k2 } = setup();
  for (let t = 0; t < 60 * 3 && k2.stuck <= 0; t++) stepRace(r2, input);
  for (let t = 0; t < 20; t++) stepRace(r2, input);
  assert.ok(k2.stuck > 0);
  assert.equal(deserializeRace(JSON.parse(JSON.stringify(serializeRace(r2))), T).karts[0].stuck, k2.stuck);
  const { packKart, unpackKart, PACKED_KART_FIELDS } = await import('../shared/net/protocol.ts');
  const packed = packKart(k2);
  assert.equal(packed.length, PACKED_KART_FIELDS);
  assert.ok(Math.abs(unpackKart(packed, k2.kartId, 'human').stuck - k2.stuck) < 1e-4, 'wire format carries stuck');
  assert.equal(unpackKart(packed.slice(0, 22), k2.kartId, 'human').stuck, 0, 'legacy 22-field frames decode');
  console.log('PASS: Coral City urchin cling (3 s, slowed, snapshot + wire)');
}
// Optional jump ramps: a human driving up one takes off, flies, and lands back on the road.
{
  assert.equal(T.ramps.length, L.JUMP_RAMPS.length);
  for (const [ri, def] of L.jumpRampGeometry().entries()) {
    const race = createRace({ seed: 2, track: T, kartIds: KART_IDS, drivers: ['human'] });
    const k = race.karts[0];
    const s0 = def.s - 30;
    const p = L.pointAt(s0, def.lateral);
    k.pos.x = p.x;
    k.pos.y = p.y;
    k.pos.z = p.z;
    const yaw = Math.atan2(def.endX - def.startX, def.endZ - def.startZ);
    k.yaw = yaw;
    k.speed = 30;
    k.vel.x = Math.sin(yaw) * 30;
    k.vel.z = Math.cos(yaw) * 30;
    const n = T.nearest(p.x, p.z);
    k.progress = n.progress;
    k.total = n.progress;
    let took = false,
      landed = false,
      peak = 0,
      sawRamp = false;
    const input = [{ steer: 0, throttle: true, brake: false, drift: false }];
    for (let t = 0; t < 60 * 4; t++) {
      stepRace(race, input);
      if (k.onRamp === ri) sawRamp = true;
      if (k.airborne) {
        took = true;
        peak = Math.max(peak, k.pos.y - L.elevationAt(L.nearestLite(k.pos.x, k.pos.z).s));
      }
      if (took && !k.airborne) {
        landed = true;
        break;
      }
      const loc = T.nearest(k.pos.x, k.pos.z, k.progress);
      const rail = T.guardrailAt(loc.progress);
      assert.ok(loc.lateral <= rail.max + 1e-6 && loc.lateral >= rail.min - 1e-6, def.id + ': kart left the road');
    }
    assert.ok(
      sawRamp && took && landed,
      def.id + ': kart must climb, launch and land (ramp ' + sawRamp + ', air ' + took + ', landed ' + landed + ')',
    );
    assert.ok(peak > 0.6, def.id + ': visible air, peak ' + peak.toFixed(2));
    const ground = T.surfaceHeightAt(k.pos.x, k.pos.z, T.nearest(k.pos.x, k.pos.z, k.progress).progress);
    assert.ok(Math.abs(k.pos.y - ground) < 0.6, def.id + ': lands on the road');
  }
  console.log('PASS: Coral City optional jump ramps launch and land');
}
void L;
