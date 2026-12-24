// Headless checks for Downpour Drift (layout, fork, hazards, CPU races, pace).
// Run: node --experimental-strip-types scripts/test-downpour.mjs [--verbose]
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  serializeRace,
  deserializeRace,
  KART_IDS,
  SPEED_SCALE,
  geometryFor,
  progressDelta,
  rampAt,
} from '../shared/sim/index.ts';
import { DOWNPOUR_TRACK as T, HIGH_ROAD } from '../shared/sim/tracks/downpourDrift.ts';
import * as L from '../shared/sim/tracks/downpourDriftLayout.ts';

const verbose = process.argv.includes('--verbose');
const LEN = L.LENGTH,
  M = L.MARKS;
const P = (u) => (((u / LEN) % 1) + 1) % 1;
const GAS = { steer: 0, throttle: true, brake: false, drift: false };
const ALL_AI = KART_IDS.map(() => 'ai');
const median = (a) => {
  const b = [...a].sort((x, y) => x - y);
  return b[Math.floor(b.length / 2)];
};

// ------------------------------------------------------------ layout
{
  const a = L.MAIN_RIBBON.at(0),
    b = L.MAIN_RIBBON.at(LEN - 1e-6);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05, 'main loop closes');
  assert.ok(LEN > 2600 && LEN < 3200, 'lap length ' + LEN.toFixed(0) + ' m');
  assert.deepEqual(L.layoutClashes(), [], 'no two stretches of road overlap');
  // Section order.
  const order = [
    'checkout',
    'produce',
    'aisleA',
    'aisleB',
    'aisleC',
    'cereal',
    'forkApproach',
    'rampStart',
    'rampLip',
    'deckFront',
    'diverge',
    'underpass',
    'spillBend',
    'merge',
    'freezer',
    'bakery',
    'squeeze',
    'mouseHole',
    'finalRun',
    'finalTurn',
  ];
  for (let i = 1; i < order.length; i++) assert.ok(M[order[i]] > M[order[i - 1]], order[i] + ' after ' + order[i - 1]);
  // The deck: ramp-lip height, straight landing zone, rejoins the floor at the merge.
  assert.equal(L.deckHeight(L.DECK_START_U), L.RAMP_RISE, 'deck at the wedge lip height');
  const h0 = L.DECK_RIBBON.headingAt(L.DECK_START_U);
  for (let u = L.DECK_START_U; u <= L.DECK_START_U + 75; u += 5)
    assert.ok(Math.abs(L.DECK_RIBBON.headingAt(u) - h0) < 1e-6, 'landing zone dead straight at u ' + u);
  const m = L.DECK_RIBBON.at(L.MERGE_U),
    mm = L.MAIN_RIBBON.pointAt(L.MERGE_U, L.RAMP_LATERAL);
  assert.ok(Math.hypot(m.x - mm.x, m.z - mm.z) < 0.05, 'deck meets the merge lane');
  assert.equal(L.deckHeight(L.MERGE_END_U), 0, 'slide reaches the floor');
  assert.ok(
    L.DECK_RATIO > 0.85 && L.DECK_RATIO < 0.97,
    'High Road is the shorter way (' + L.DECK_RATIO.toFixed(3) + ')',
  );
  // The deck crosses over the Low Road (visible crossing) between the fork corridor and the merge.
  let crossings = 0;
  for (let u = M.diverge + 20; u < L.MERGE_U - 10; u += 2) {
    const d = L.DECK_RIBBON.at(u),
      n = T.nearest(d.x, d.z);
    if (n.distance < T.halfWidthAt(n.progress) && n.progress * LEN > M.diverge + 20 && n.progress * LEN < M.merge - 20)
      crossings++;
  }
  assert.ok(crossings > 0, 'deck passes over the Low Road');
  // Road widths per section.
  assert.equal(T.halfWidthAt(P(M.checkout + 50)), L.HALF_MAIN);
  assert.equal(T.halfWidthAt(P(M.rampLip)), L.HALF_WIDE);
  assert.equal(T.halfWidthAt(P(M.underpass + 30)), L.HALF_LOW);
  assert.equal(T.halfWidthAt(P(M.squeeze + 60)), L.HALF_SQUEEZE);
  // Things on the road lie on the road.
  for (const o of L.STATIC_OBSTACLES) {
    const n = T.nearest(o.x, o.z, P(o.u));
    assert.ok(
      n.distance + o.radius < T.halfWidthAt(n.progress) + 0.01,
      o.kind + ' at u ' + o.u.toFixed(0) + ' inside the road',
    );
    const gapL = T.guardrailAt(n.progress).max - (n.lateral + o.radius),
      gapR = n.lateral - o.radius - T.guardrailAt(n.progress).min;
    assert.ok(
      Math.max(gapL, gapR) > 6 && Math.min(gapL, gapR) >= 4,
      o.kind + ' leaves room both sides (no kart traps)',
    );
  }
  console.log(
    'PASS: layout closes (' +
      LEN.toFixed(0) +
      ' m), no overlaps, deck straight + crossover + merge, obstacles leave room',
  );
}

// ------------------------------------------------------------ hazards are pure functions of the tick
{
  for (const h of T.hazards) {
    for (const t of [0, 17, 123.5, 9999]) {
      assert.deepEqual(h.positionAt(t), h.positionAt(t), h.id + ' deterministic');
    }
  }
  // Drones fly across the whole road (and off it) on every leg, then back: never a jump (2026-11-23).
  const can = L.ROLLING_CANS[0];
  const lats = [];
  for (let t = 0; t < L.CAN_PERIOD_TICKS; t += 5) lats.push(L.canLateral(can.phase, t));
  assert.ok(Math.min(...lats) < -L.HALF_MAIN - 2 && Math.max(...lats) > L.HALF_MAIN + 2, 'drones cross the full road');
  assert.equal(
    L.canLateral(can.phase, 0),
    L.canLateral(can.phase, 2 * L.CAN_PERIOD_TICKS),
    'drones repeat every two legs',
  );
  for (const c of L.ROLLING_CANS)
    for (let t = -5; t < 4 * L.CAN_PERIOD_TICKS; t++) {
      const step = Math.abs(L.canLateral(c.phase, t + 1) - L.canLateral(c.phase, t));
      assert.ok(step < 0.2, c.id + ' moves smoothly at tick ' + t + ' (step ' + step.toFixed(3) + ' m)');
    }
  {
    const edge = L.HALF_MAIN + L.CAN_RADIUS,
      ease = (L.CAN_TRAVEL * L.CAN_EASE) / (2 * (1 - L.CAN_EASE));
    assert.ok(L.CAN_TRAVEL / 2 - ease > edge, 'drones slow down and turn back off the road');
  }
  // The sweeper drives a figure 8 on the wide Freezer Merge, past the merge, on the road throughout.
  assert.ok(L.SCRUBBER.u - L.SCRUBBER.reach >= L.MERGE_END_U + 15, 'sweeper is well past the merge');
  const sw = T.hazards.find((h) => h.id === L.SCRUBBER.id);
  for (let t = 0; t < L.SCRUBBER.periodTicks; t += 7) {
    const p = sw.positionAt(t),
      n = T.nearest(p.x, p.z);
    assert.ok(
      Math.abs(n.lateral) + L.SCRUBBER.radius <= T.halfWidthAt(n.progress) - 1,
      'sweeper on the road at tick ' + t,
    );
  }
  {
    const a = sw.positionAt(0),
      b = sw.positionAt(L.SCRUBBER.periodTicks / 2);
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.01, 'figure 8 crosses itself mid-road');
  }
  // Spill on the Low Road only, clean strip on the inside edge.
  const spill = T.surfaceZones.find((z) => z.kind === 'spill');
  assert.ok(
    (spill.route ?? 0) === 0 && spill.lateralMin > -L.HALF_LOW + 2,
    'clean strip on the inside of the spill bend',
  );
  console.log('PASS: drones, sweeper and spill are deterministic and placed on their roads');
}

// ------------------------------------------------------------ the cheese wedge jump
function soloRace() {
  const race = createRace({ seed: 3, track: T, kartIds: KART_IDS.slice(0, 1), drivers: ['human'] });
  return race;
}
function placeKart(race, k, u, lat, speed) {
  const p = T.sample(P(u), lat);
  k.pos.x = p.x;
  k.pos.y = 0;
  k.pos.z = p.z;
  k.yaw = T.heading(P(u));
  k.vel.x = Math.sin(k.yaw) * speed;
  k.vel.z = Math.cos(k.yaw) * speed;
  k.speed = speed;
  k.progress = P(u);
  k.total = P(u);
  k.checkpoint = Math.floor(P(u) * 4);
}
{
  const jump = (speed, lat, inputs = GAS) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, M.rampStart - 12, lat, speed);
    let landedOn = null;
    for (let t = 0; t < 60 * 3; t++) {
      const wasAir = k.airborne;
      stepRace(race, { 0: inputs });
      if (wasAir && !k.airborne && landedOn === null) landedOn = k.route;
    }
    return { landedOn, route: k.route, u: k.progress * LEN };
  };
  const full = jump(34 * SPEED_SCALE, L.RAMP_LATERAL);
  assert.equal(full.landedOn, 1, 'fast kart off the wedge lands on the High Road');
  const slow = jump(12 * SPEED_SCALE, L.RAMP_LATERAL, { steer: 0, throttle: false, brake: false, drift: false });
  assert.equal(slow.route, 0, 'slow kart drops back to the Low Road');
  const miss = jump(34 * SPEED_SCALE, -5);
  assert.equal(miss.landedOn, null, 'kart beside the wedge never leaves the ground');
  assert.equal(miss.route, 0, 'and stays on the Low Road');
  // The ramp's surface follows the aqueduct model's curve: rising all the way, shallow at the foot, steep at the lip.
  {
    const r = T.ramps[0],
      pr = r.profile;
    assert.ok(pr && pr[0] === 0 && pr[pr.length - 1] === 1, 'ramp profile runs from the road to the lip');
    for (let i = 1; i < pr.length; i++) assert.ok(pr[i] > pr[i - 1], 'ramp rises all the way (' + i + ')');
    const at = (f) => rampAt(T, r.startX + (r.endX - r.startX) * f, r.startZ + (r.endZ - r.startZ) * f).height;
    assert.ok(Math.abs(at(0.5) - r.rise * pr[8]) < 1e-9, 'kart height mid-ramp is the model surface');
    assert.ok(at(0.5) < r.rise * 0.5, 'a kicker: below a straight slope halfway up');
    assert.ok(at(0.25) > 0 && Math.abs(at(1 - 1e-9) - r.rise) < 1e-6, 'from the road to the lip');
  }
  console.log(
    "PASS: cheese wedge launches fast karts onto the High Road; slow and wide karts stay low; the ramp follows the model's curve",
  );
}

// ------------------------------------------------------------ CPU races: everyone finishes, pace, fork balance
// ------------------------------------------------------------ dropping off the High Road
{
  const drop = (u, side, speed, angle = 0.35) => {
    const race = createRace({ seed: 5, track: T, kartIds: KART_IDS.slice(0, 2), drivers: ['human', 'human'] });
    const k = race.karts[0];
    const geo = geometryFor(T, 1),
      p = geo.sample(P(u), side * (L.HALF_DECK - 0.6));
    k.pos.x = p.x;
    k.pos.y = p.y;
    k.pos.z = p.z;
    k.yaw = geo.heading(P(u)) + side * angle;
    k.speed = speed;
    k.vel.x = Math.sin(k.yaw) * speed;
    k.vel.z = Math.cos(k.yaw) * speed;
    k.knock.x = 0;
    k.knock.z = 0;
    k.progress = P(u);
    k.total = P(u);
    k.route = 1;
    k.airborne = false;
    k.onRamp = null;
    k.verticalSpeed = 0;
    const total0 = k.total,
      x0 = k.pos.x,
      z0 = k.pos.z;
    let fell = false,
      respawned = false,
      landedTotal = null,
      flown = 0;
    for (let t = 0; t < 60 * 5; t++) {
      for (const e of stepRace(race, { 0: GAS })) {
        if (e.type === 'fall') fell = true;
        if (e.type === 'respawn') respawned = true;
      }
      if (fell && !k.airborne && landedTotal === null) {
        landedTotal = k.total;
        flown = Math.hypot(k.pos.x - x0, k.pos.z - z0);
      }
    }
    return { fell, respawned, route: k.route, gain: landedTotal === null ? 0 : (landedTotal - total0) * LEN - flown };
  };
  // Drive off the inside (right) edge along the landing straight, where the deck sits over the road: land inside its edges and keep racing.
  let clean = 0,
    all = 0,
    worst = -1e9;
  for (let u = M.deckFront + 8; u <= M.deckFront + 66; u += 10)
    for (const sp of [12, 24]) {
      const r = drop(u, -1, sp);
      if (!r.fell) continue;
      all++;
      worst = Math.max(worst, r.gain);
      if (!r.respawned && r.route === 0) clean++;
    }
  assert.ok(all >= 6, 'drops happened (' + all + ')');
  assert.ok(clean / all >= 0.7, 'most inside-edge drops over the Low Road are clean (' + clean + ' of ' + all + ')');
  assert.ok(
    worst <= 3,
    'a drop never gains more lap distance than the kart actually travelled (worst +' + worst.toFixed(2) + ' m)',
  );
  // Drive off the outside (left) edge, beyond the road: back to the deck.
  const out = drop(M.deckFront + 40, 1, 20, Math.PI / 2);
  assert.ok(out.fell && out.respawned, 'dropping off the far side respawns on the deck');
  console.log(
    'PASS: clean drops from the High Road keep racing (' +
      clean +
      ' of ' +
      all +
      '), outside drops respawn, no drop gains distance',
  );
}

// ------------------------------------------------------------ the slide wall
{
  // Low Road karts holding hard left at speed can never get under the slide.
  let worst = -1e9;
  for (const lat0 of [-6, -2, 2, 6])
    for (const sp of [20, 34]) {
      const race = createRace({ seed: 5, track: T, kartIds: KART_IDS.slice(0, 2), drivers: ['human', 'human'] });
      const k = race.karts[0],
        geo = geometryFor(T, 0),
        u0 = M.merge - 40,
        p = geo.sample(P(u0), lat0);
      k.pos.x = p.x;
      k.pos.y = p.y;
      k.pos.z = p.z;
      k.yaw = geo.heading(P(u0));
      k.speed = sp;
      k.vel.x = Math.sin(k.yaw) * sp;
      k.vel.z = Math.cos(k.yaw) * sp;
      k.progress = P(u0);
      k.total = P(u0);
      k.route = 0;
      for (let t = 0; t < 60 * 6; t++) {
        // Pure pursuit toward a point on the far left of the road, as if the driver is aiming under the slide.
        const here = geo.nearest(k.pos.x, k.pos.z, k.progress),
          aim = geo.sample((here.progress + 14 / LEN) % 1, 9);
        let diff = Math.atan2(aim.x - k.pos.x, aim.z - k.pos.z) - k.yaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        stepRace(race, {
          0: { steer: -Math.max(-1, Math.min(1, diff * 3)), throttle: true, brake: false, drift: false },
        });
        const loc = geo.nearest(k.pos.x, k.pos.z, k.progress),
          u = loc.progress * LEN;
        if (u >= M.merge && u < L.MERGE_END_U - 4) worst = Math.max(worst, loc.lateral);
      }
    }
  assert.ok(
    worst <= L.SLIDE_WALL_LATERAL + 0.2,
    'wall holds: worst lateral under the slide ' + worst.toFixed(2) + ' vs wall ' + L.SLIDE_WALL_LATERAL,
  );
  console.log(
    'PASS: solid slide wall keeps Low Road karts out from under the slide (furthest left ' +
      worst.toFixed(2) +
      ' m, wall at ' +
      L.SLIDE_WALL_LATERAL +
      ' m)',
  );
}

{
  const A = P(M.rampStart),
    B = P(L.MERGE_END_U + 10);
  const results = {};
  // CPUs are Hard only since 2026-11-23.
  for (const difficulty of ['hard']) {
    const laps = [],
      split = { high: [], low: [] };
    let falls = 0,
      highRuns = 0;
    for (const seed of [1, 2, 3, 4]) {
      const race = createRace({ seed, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty });
      const st = race.karts.map(() => ({ lapTick: 0, lap: 0, a: null, high: false, fell: false }));
      while (!race.finished && race.tick < 60 * 60 * 8) {
        for (const e of stepRace(race))
          if (e.type === 'fall') {
            falls++;
            st[e.kart].fell = true;
          }
        race.karts.forEach((k, i) => {
          const s = st[i];
          if (s.done) return;
          if (k.route === 1) s.high = true;
          const lap = Math.floor(k.total),
            frac = k.total - lap;
          if (lap > s.lap) {
            if (s.lap > 0) laps.push((race.tick - s.lapTick) / 60);
            s.lapTick = race.tick;
            s.lap = lap;
          }
          if (s.a === null && frac >= A && frac < B) s.a = { tick: race.tick, lap };
          if (s.a && (lap > s.a.lap || frac >= B)) {
            if (s.high) highRuns++;
            if (!s.fell) (s.high ? split.high : split.low).push((race.tick - s.a.tick) / 60);
            s.a = null;
            s.high = false;
            s.fell = false;
          }
          if (k.finished) s.done = true;
        });
      }
      assert.ok(race.finished, difficulty + ' seed ' + seed + ': every kart finished (tick ' + race.tick + ')');
      assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6]);
    }
    results[difficulty] = {
      lap: median(laps),
      high: split.high.length ? median(split.high) : null,
      low: median(split.low),
      highRuns,
      falls,
    };
    if (verbose) console.log(difficulty, JSON.stringify(results[difficulty]));
  }
  const { hard } = results;
  assert.ok(hard.highRuns >= 20, 'Hard CPUs take the High Road (' + hard.highRuns + ' runs)');
  assert.ok(hard.falls <= hard.highRuns * 0.15, 'Hard CPUs rarely fall (' + hard.falls + ' in ' + hard.highRuns + ')');
  assert.ok(hard.lap > 60 && hard.lap < 76, 'Hard CPU lap ' + hard.lap.toFixed(1) + ' s'); // upper end 72 -> 76 on 2026-10-29: the slower launch (ACCEL_STRETCH) adds ~3 s a lap
  const gain = hard.low - hard.high;
  assert.ok(gain > 0.3 && gain < 2, 'High Road slightly faster (' + gain.toFixed(2) + ' s)');
  console.log(
    `PASS: 8 six-CPU races finish; lap Hard ${hard.lap.toFixed(1)} s; High Road ${gain.toFixed(2)} s faster than Low (${hard.highRuns} runs, ${hard.falls} falls)`,
  );
}

// ------------------------------------------------------------ determinism + snapshot through the fork
{
  const run = (split) => {
    let race = createRace({ seed: 9, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty: 'hard' });
    for (let t = 0; t < 60 * 40; t++) {
      if (t === split) race = deserializeRace(JSON.parse(JSON.stringify(serializeRace(race))), T);
      stepRace(race);
    }
    return JSON.stringify(serializeRace(race));
  };
  const a = run(-1),
    b = run(-1),
    c = run(60 * 22);
  assert.equal(a, b, 'same seed, same race');
  assert.equal(a, c, 'snapshot mid-race restores exactly');
  // At 22 s the field is around the fork: make sure the snapshot really covered route state.
  const race = createRace({ seed: 9, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty: 'hard' });
  let sawHigh = false;
  for (let t = 0; t < 60 * 40; t++) {
    stepRace(race);
    if (race.karts.some((k) => k.route === 1)) sawHigh = true;
  }
  assert.ok(sawHigh, 'a kart was on the High Road during the snapshot window');
  assert.equal(geometryFor(T, 1), geometryFor(T, 1));
  console.log('PASS: determinism and snapshot restore across the fork');
}

console.log(
  'Downpour Drift: all checks passed (' +
    LEN.toFixed(0) +
    ' m, High Road ratio ' +
    L.DECK_RATIO.toFixed(3) +
    ', SPEED_SCALE ' +
    SPEED_SCALE +
    ')',
);
void HIGH_ROAD;
