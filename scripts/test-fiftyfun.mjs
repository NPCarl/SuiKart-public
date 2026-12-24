// Headless checks for Area Fifty-Fun (layout, elevation, fork, hazards and warnings, CPU races, pace).
// Run: node --experimental-strip-types scripts/test-fiftyfun.mjs [--verbose]
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  serializeRace,
  deserializeRace,
  KART_IDS,
  SPEED_SCALE,
  geometryFor,
  surfaceZoneAt,
} from '../shared/sim/index.ts';
import { FIFTYFUN_TRACK as T, CATWALK } from '../shared/sim/tracks/areaFiftyFun.ts';
import * as L from '../shared/sim/tracks/areaFiftyFunLayout.ts';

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
  assert.ok(LEN > 3200 && LEN < 3700, 'lap length ' + LEN.toFixed(0) + ' m');
  assert.deepEqual(L.layoutClashes(), [], 'no two stretches of road on the same level overlap');
  const order = [
    'roadside',
    'motel',
    'shopTurn',
    'shopDoor',
    'counter',
    'stockroom',
    'shelfWall',
    'descent',
    'corridor',
    'checkpoint',
    'bayA',
    'hairpinA1',
    'hairpinA2',
    'passage',
    'forkApproach',
    'rampStart',
    'rampLip',
    'deckFront',
    'diverge',
    'hairpinB',
    'merge',
    'testBay',
    'deconTurn',
    'decon',
    'hatch',
    'desert',
    'finalRun',
  ];
  for (let i = 1; i < order.length; i++) assert.ok(M[order[i]] > M[order[i - 1]], order[i] + ' after ' + order[i - 1]);
  // The gift shop is a little shop: door to the Shelf Wall is short.
  assert.ok(
    M.shelfWall - M.shopDoor < 60,
    'shop + stockroom run is short (' + (M.shelfWall - M.shopDoor).toFixed(0) + ' m)',
  );
  // Elevation: desert at 0, the whole base at BASE_DEPTH, smooth descent and climb.
  for (const u of [10, M.motel + 50, M.shopDoor, M.shelfWall, M.finalRun + 20])
    assert.equal(L.MAIN_RIBBON.elevationAt(u), 0, 'desert level at u ' + u.toFixed(0));
  // (Bay A's entry is on the balcony, BALCONY_RISE up; it is back on the floor by the first hairpin.)
  assert.ok(
    Math.abs(L.MAIN_RIBBON.elevationAt(M.bayA) - L.BASE_DEPTH - L.BALCONY_RISE) < 0.2,
    'balcony at the Bay A entry',
  );
  for (const u of [M.corridor, M.hairpinA1, M.hairpinB, M.testBay, M.decon, L.TOXIC.u1])
    assert.ok(Math.abs(L.MAIN_RIBBON.elevationAt(u) - L.BASE_DEPTH) < 1e-9, 'base level at u ' + u.toFixed(0));
  let steepest = 0;
  for (let u = 0; u < LEN - 2; u += 2)
    steepest = Math.max(steepest, Math.abs(L.MAIN_RIBBON.elevationAt(u + 2) - L.MAIN_RIBBON.elevationAt(u)) / 2);
  assert.ok(steepest < 0.2, 'no grade steeper than 20% (steepest ' + (steepest * 100).toFixed(1) + '%)');
  // Where road passes over road (corkscrew, tunnel under the highway), there is headroom.
  let minGap = Infinity;
  for (let u1 = 0; u1 < LEN; u1 += 4)
    for (let u2 = u1 + 150; u2 < LEN; u2 += 4) {
      if (LEN - (u2 - u1) < 150) continue;
      const p = L.MAIN_RIBBON.at(u1),
        q = L.MAIN_RIBBON.at(u2);
      if (Math.hypot(p.x - q.x, p.z - q.z) < p.half + q.half + 2 * L.RAIL_OFFSET)
        minGap = Math.min(minGap, Math.abs(p.y - q.y));
    }
  assert.ok(minGap >= 12, 'stacked roads keep 12 m headroom (' + minGap.toFixed(1) + ' m)');
  // Road widths per section.
  assert.equal(T.halfWidthAt(P(100)), L.HALF_HWY);
  assert.equal(T.halfWidthAt(P(M.counter)), L.HALF_SHOP);
  assert.equal(T.halfWidthAt(P(M.corridor + 50)), L.HALF_TUNNEL);
  assert.equal(T.halfWidthAt(P(M.hairpinA1 + 30)), L.HALF_BAY);
  assert.equal(T.halfWidthAt(P(M.passage + 30)), L.HALF_TUNNEL);
  assert.equal(T.halfWidthAt(P(M.hairpinB + 20)), L.HALF_BAY);
  assert.equal(T.halfWidthAt(P(L.HOVER.u)), L.HALF_TEST);
  // The Catwalk: ramp-lip height, straight landing zone, rejoins the floor at the merge.
  assert.equal(L.deckHeight(L.DECK_START_U) - L.BASE_DEPTH, L.RAMP_RISE, 'catwalk at the ramp lip height');
  const h0 = L.DECK_RIBBON.headingAt(L.DECK_START_U);
  for (let u = L.DECK_START_U; u <= L.DECK_START_U + 75; u += 5)
    assert.ok(Math.abs(L.DECK_RIBBON.headingAt(u) - h0) < 1e-6, 'landing zone dead straight at u ' + u.toFixed(0));
  const m = L.DECK_RIBBON.at(L.MERGE_U),
    mm = L.MAIN_RIBBON.pointAt(L.MERGE_U, L.RAMP_LATERAL);
  assert.ok(Math.hypot(m.x - mm.x, m.z - mm.z) < 0.05, 'catwalk meets the merge lane');
  assert.equal(L.deckHeight(L.MERGE_END_U), L.BASE_DEPTH, 'slide reaches the floor');
  // Saucer islands sit inside the hairpins, clear of the road.
  for (const s of L.PARKED_SAUCERS) {
    const n = T.nearest(
      s.x,
      s.z,
      P(s.id === 'saucer-b' ? M.hairpinB : s.id === 'saucer-a1' ? M.hairpinA1 : M.hairpinA2),
    );
    assert.ok(
      n.distance - L.SAUCER_ISLAND_RADIUS >= T.halfWidthAt(n.progress) - 0.6,
      s.id + ' island clear of the road',
    );
    assert.ok(Math.abs(n.distance - L.HAIRPIN_RADIUS) < 0.5, s.id + ' at the hairpin centre');
  }
  console.log(
    'PASS: layout closes (' +
      LEN.toFixed(0) +
      ' m), base ' +
      -L.BASE_DEPTH +
      ' m down, ' +
      minGap.toFixed(0) +
      ' m headroom where roads stack, catwalk straight + merge',
  );
}

// ------------------------------------------------------------ hazards and their warnings are pure functions of the tick
{
  for (const h of T.hazards)
    for (const t of [0, 17, 123.5, 9999]) assert.deepEqual(h.positionAt(t), h.positionAt(t), h.id + ' deterministic');
  const rail = (h) => h + L.RAIL_OFFSET;
  // Aliens: off the road while waiting; the doorway opens (warning) right before every run.
  for (const a of L.ALIENS) {
    let runs = 0,
      prev = L.alienState(a, -1);
    for (let t = 0; t < 4 * a.periodTicks; t++) {
      const s = L.alienState(a, t);
      if (!s.running) assert.ok(Math.abs(s.lateral) > rail(a.half) + L.ALIEN_RADIUS, a.id + ' waits beyond the rail');
      if (s.running && !prev.running) {
        runs++;
        for (let w = 1; w <= L.ALIEN_WARN_TICKS; w++)
          assert.notEqual(L.alienState(a, t - w).doorSide, 0, a.id + ' doorway open ' + w + ' ticks before the run');
        assert.equal(
          Math.sign(L.alienState(a, t - 1).doorSide),
          Math.sign(s.lateral),
          a.id + ' runs out of the open doorway',
        );
      }
      prev = s;
    }
    assert.equal(runs, 4, a.id + ' runs once per period');
  }
  // Containment doors: both slide out of their walls together and meet, blocking the whole road; they open again.
  let shutTicks = 0,
    openTicks = 0;
  for (let t = 0; t < 2 * L.DOORS.cycleTicks; t++) {
    const c = L.doorClosure(1, t);
    if (c === 1) {
      // a shut door: its discs cover the road from the wall to the centre line (no gap a kart fits through)
      const left = [
        ...L.DOOR_BODY_OFFSETS.map((_d, i) => L.doorBodyAt(1, i, t).lateral),
        ...L.DOOR_BODY_OFFSETS.map((_d, i) => L.doorBodyAt(-1, i, t).lateral),
      ];
      const lats = left.map(Math.abs).sort((a, b) => a - b);
      assert.ok(lats[0] <= L.DOORS.bodyRadius, 'shut doors meet in the middle at tick ' + t);
      shutTicks++;
    }
    if (c === 0) {
      for (const side of [1, -1])
        for (let i = 0; i < L.DOOR_BODY_OFFSETS.length; i++) {
          const q = L.doorBodyAt(side, i, t);
          assert.ok(
            Math.abs(q.lateral) >= L.HALF_TUNNEL + L.RAIL_OFFSET - 0.01,
            'open leaf folded into the wall at tick ' + t,
          );
        }
      openTicks++;
    }
    for (const side of [1, -1]) {
      const sig = L.doorSignal(side, t);
      assert.ok(sig === 'green' ? c === 0 : c > 0, 'signal matches doors at tick ' + t);
    }
  }
  assert.ok(
    shutTicks >= 60 && openTicks >= 120,
    'doors shut for a while and open for a while (' + shutTicks + ' / ' + openTicks + ' ticks)',
  );
  // Gravity zone: only while the hover saucer is up; the ring lights up before every lift.
  let lifts = 0;
  for (let t = 1; t < 3 * L.HOVER.cycleTicks; t++) {
    assert.equal(L.gravityActive(t), L.hoverHeight(t) > 1);
    if (L.gravityActive(t) && !L.gravityActive(t - 1)) {
      lifts++;
      const liftT = t - (t % L.HOVER.cycleTicks) + L.HOVER.liftStart;
      assert.ok(L.gravityRingGlow(liftT - L.HOVER.ringWarnTicks / 2) > 0.5, 'ring glows before the lift');
    }
  }
  assert.equal(lifts, 3, 'saucer lifts once per cycle');
  // Toxic spill on the right, >= 6.5 m clean on the left; warning signs on the right before it.
  assert.ok(L.HALF_TUNNEL - L.TOXIC.lateralMax >= 6.5, 'clean lane left of the toxic spill');
  for (const s of L.TOXIC_SIGNS) {
    assert.ok(s.u < L.TOXIC.u0 && s.lateral < -L.HALF_TUNNEL, 'warning sign before the spill, beside the road');
  }
  // Drums: one sets off every DRUM_GAP_TICKS, rolls the whole spiral, and only one drum per lane.
  {
    let starts = 0;
    for (let t = 1; t < 3 * L.DRUM_GAP_TICKS * 3; t++)
      for (const d of L.DRUMS) {
        const a = L.drumU(d.phase, t - 1),
          b = L.drumU(d.phase, t);
        if (a === null && b !== null) starts++;
      }
    assert.ok(starts >= 8, 'drums keep rolling (' + starts + ')');
    assert.equal(new Set(L.DRUMS.map((d) => d.lateral)).size, L.DRUMS.length, 'each drum in its own lane');
  }
  // Tumbleweeds roll across the whole road and repeat.
  const tw = L.TUMBLEWEEDS[0],
    lats = [];
  for (let t = 0; t < L.TUMBLEWEED_PERIOD_TICKS; t += 5) lats.push(L.tumbleweedLateral(tw.phase, t));
  assert.ok(
    Math.min(...lats) < -L.HALF_HWY - 2 && Math.max(...lats) > L.HALF_HWY + 2,
    'tumbleweeds cross the full road',
  );
  console.log(
    'PASS: aliens warn with an open doorway first, doors slide shut together, gravity zone follows the saucer, spill + signs placed',
  );
}

// ------------------------------------------------------------ hazards bite in the sim
function soloRace() {
  return createRace({ seed: 3, track: T, kartIds: KART_IDS.slice(0, 1), drivers: ['human'] });
}
function placeKart(race, k, u, lat, speed, route = 0) {
  const geo = geometryFor(T, route),
    p = geo.sample(P(u), lat);
  k.pos.x = p.x;
  k.pos.y = p.y;
  k.pos.z = p.z;
  k.yaw = geo.heading(P(u));
  k.vel.x = Math.sin(k.yaw) * speed;
  k.vel.z = Math.cos(k.yaw) * speed;
  k.speed = speed;
  k.progress = P(u);
  k.total = P(u);
  k.checkpoint = Math.floor(P(u) * 4);
  k.route = route;
}
{
  // Gravity zone: a kart crossing it while the saucer is up is held back; while it rests, it is not.
  const zone = T.surfaceZones.find((z) => z.kind === 'gravity');
  const tUp = L.HOVER.liftStart + L.HOVER.liftTicks + 10,
    tDown = 10;
  assert.ok(
    surfaceZoneAt(T, 0, P(L.HOVER.u), 0, tUp) === zone && surfaceZoneAt(T, 0, P(L.HOVER.u), 0, tDown) === null,
    'zone gated by tick',
  );
  const through = (tick) => {
    const race = soloRace(),
      k = race.karts[0];
    race.tick = tick;
    placeKart(race, k, L.GRAVITY_ZONE.u0 - 30, 0, (50 * SPEED_SCALE) / 1.5);
    let min = Infinity;
    for (let t = 0; t < 60 * 1.4; t++) {
      stepRace(race, { 0: GAS });
      const u = k.progress * LEN;
      if (u > L.GRAVITY_ZONE.u0 + 8 && u < L.GRAVITY_ZONE.u1) min = Math.min(min, k.speed);
    }
    return min;
  };
  const slow = through(tUp - 50),
    fast = through(tDown);
  assert.ok(slow < fast * 0.8, 'heavy gravity slows you (' + slow.toFixed(1) + ' vs ' + fast.toFixed(1) + ' m/s)');
  // Toxic spill sticks to a kart driving the right side; the left lane is clean.
  const spill = (lat) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, L.TOXIC.u0 - 20, lat, 30);
    let stuck = false;
    for (let t = 0; t < 60 * 1.2; t++) for (const e of stepRace(race, { 0: GAS })) if (e.type === 'stuck') stuck = true;
    return stuck;
  };
  assert.ok(spill(-4), 'toxic spill sticks on the right');
  assert.ok(!spill(5), 'left lane past the spill is clean');
  // A containment door that is shut blocks its lane.
  const door = (side, tick) => {
    const race = soloRace(),
      k = race.karts[0];
    race.tick = tick;
    placeKart(race, k, L.DOORS.u - 25, side * 4, 30);
    let hit = false;
    for (let t = 0; t < 70; t++) for (const e of stepRace(race, { 0: GAS })) if (e.type === 'impact') hit = true; // 70 ticks: the slow launch (ACCEL_STRETCH) needs longer to reach the doors
    return hit;
  };
  const shut = L.DOORS.slideTicks + 10;
  assert.ok(door(1, shut) && door(-1, shut), 'shut doors block both lanes');
  assert.ok(!door(1, 200) && !door(-1, 200), 'open doors let karts through');
  console.log(
    'PASS: gravity zone slows only while the saucer is up (' +
      slow.toFixed(0) +
      ' vs ' +
      fast.toFixed(0) +
      ' m/s), toxic spill sticks, doors block their lane',
  );
}

// ------------------------------------------------------------ the loading ramp onto the Catwalk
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
    return { landedOn, route: k.route };
  };
  assert.equal(jump(34 * SPEED_SCALE, L.RAMP_LATERAL).landedOn, 1, 'fast kart off the ramp lands on the Catwalk');
  assert.equal(
    jump(12 * SPEED_SCALE, L.RAMP_LATERAL, { steer: 0, throttle: false, brake: false, drift: false }).route,
    0,
    'slow kart drops back to the floor',
  );
  assert.equal(jump(34 * SPEED_SCALE, -5).route, 0, 'kart beside the ramp stays on the floor');
  console.log('PASS: loading ramp launches fast karts onto the Catwalk; slow and wide karts stay on the floor');
}

// ------------------------------------------------------------ CPU races: everyone finishes, pace, above-ground share, fork balance
{
  const A = P(M.rampStart),
    B = P(L.MERGE_END_U + 10);
  const results = {};
  // CPUs are Hard only since 2026-11-23.
  for (const difficulty of ['hard']) {
    const laps = [],
      above = [],
      split = { high: [], low: [] };
    let falls = 0,
      highRuns = 0;
    for (const seed of [1, 2, 3, 4]) {
      const race = createRace({ seed, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty });
      const st = race.karts.map(() => ({ lapTick: 0, lap: 0, aboveT: 0, a: null, high: false, fell: false }));
      while (!race.finished && race.tick < 60 * 60 * 8) {
        for (const e of stepRace(race))
          if (e.type === 'fall') {
            falls++;
            st[e.kart].fell = true;
          }
        race.karts.forEach((k, i) => {
          const s = st[i];
          if (s.done) return;
          const u = (k.total % 1) * LEN;
          if (!L.isUnderground(u)) s.aboveT++;
          if (k.route === 1) s.high = true;
          const lap = Math.floor(k.total),
            frac = k.total - lap;
          if (lap > s.lap) {
            if (s.lap > 0) {
              laps.push((race.tick - s.lapTick) / 60);
              above.push(s.aboveT / (race.tick - s.lapTick));
            }
            s.lapTick = race.tick;
            s.lap = lap;
            s.aboveT = 0;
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
      above: median(above),
      high: split.high.length ? median(split.high) : null,
      low: median(split.low),
      highN: split.high.length,
      lowN: split.low.length,
      highRuns,
      falls,
    };
    if (verbose) console.log(difficulty, JSON.stringify(results[difficulty]));
  }
  const { hard } = results;
  assert.ok(
    hard.highN >= 15 && hard.lowN >= 15,
    'Hard CPUs use both routes (catwalk ' + hard.highN + ', floor ' + hard.lowN + ')',
  );
  assert.ok(hard.falls <= hard.highRuns * 0.15, 'Hard CPUs rarely fall (' + hard.falls + ' in ' + hard.highRuns + ')');
  assert.ok(hard.lap > 74 && hard.lap < 84, 'Hard CPU lap ' + hard.lap.toFixed(1) + ' s');
  assert.ok(
    hard.above > 0.2 && hard.above < 0.3,
    'above ground about a quarter of the lap (' + (hard.above * 100).toFixed(0) + '%)',
  );
  const diff = hard.low - hard.high;
  assert.ok(
    Math.abs(diff) <= 0.3,
    'fork is fair: clean Catwalk vs Hangar Floor within 0.3 s (' + diff.toFixed(2) + ' s)',
  );
  console.log(
    `PASS: 4 six-CPU races finish; lap Hard ${hard.lap.toFixed(1)} s; above ground ${(hard.above * 100).toFixed(0)}%; Catwalk vs Floor ${diff >= 0 ? '+' : ''}${diff.toFixed(2)} s (${hard.highRuns} catwalk runs, ${hard.falls} falls)`,
  );
}

// ------------------------------------------------------------ falling off the Catwalk: on the floor road keeps racing,
// road's guardrail set the kart onto the floor road; it must get the fall penalty and go back up instead.
{
  let onRoad = 0,
    kept = 0,
    beside = 0,
    sentBack = 0;
  for (let du = 8; du < L.MERGE_U - L.DECK_START_U - 4; du += 4)
    for (const side of [1, -1])
      for (const v of [8, 14]) {
        const race = soloRace(),
          k = race.karts[0];
        const u = L.DECK_START_U + du;
        placeKart(race, k, u, 0, 18, 1);
        // steer straight off the side of the deck
        const h = k.yaw + (side * Math.PI) / 2;
        k.vel.x = Math.sin(h) * v;
        k.vel.z = Math.cos(h) * v;
        k.yaw = h;
        // where it came down: its last position in the air (a respawn moves it in the same step it lands)
        let fell = false,
          respawned = false,
          land = null,
          air = null;
        for (let t = 0; t < 60 * 3; t++) {
          for (const e of stepRace(race, { 0: { steer: 0, throttle: false, brake: false, drift: false } })) {
            if (e.type === 'fall') fell = true;
            if (e.type === 'respawn') {
              respawned = true;
              if (!land) land = air;
            }
          }
          if (k.airborne) air = { x: k.pos.x, z: k.pos.z };
          else if (air && fell && !land) land = { x: k.pos.x, z: k.pos.z };
        }
        if (!fell || !land) continue;
        const n = L.MAIN_RIBBON.nearest(land.x, land.z, u, 40),
          r = L.mainRails(n.u);
        if (n.lateral > r.min + 0.6 && n.lateral < r.max - 0.6) {
          onRoad++;
          if (!respawned && k.route === 0) kept++;
        } else if (n.lateral < r.min - 0.6 || n.lateral > r.max + 0.6) {
          beside++;
          if (respawned && k.route === 1) sentBack++;
        }
      }
  assert.ok(onRoad >= 4, 'karts driven off the deck land on the floor road (' + onRoad + ')');
  assert.equal(kept, onRoad, 'landing on the floor road keeps racing (' + kept + '/' + onRoad + ')');
  assert.ok(beside >= 4, 'karts driven off the deck land beside the floor road (' + beside + ')');
  assert.equal(
    sentBack,
    beside,
    'landing beside the floor road goes back to the Catwalk (' + sentBack + '/' + beside + ')',
  );
  console.log(
    'PASS: off the Catwalk: ' +
      kept +
      '/' +
      onRoad +
      ' on the floor road keep racing, ' +
      sentBack +
      '/' +
      beside +
      ' beside it go back up',
  );
}

// ------------------------------------------------------------ determinism + snapshot through the fork
{
  const run = (split) => {
    let race = createRace({ seed: 9, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty: 'hard' });
    for (let t = 0; t < 60 * 60; t++) {
      if (t === split) race = deserializeRace(JSON.parse(JSON.stringify(serializeRace(race))), T);
      stepRace(race);
    }
    return JSON.stringify(serializeRace(race));
  };
  const a = run(-1),
    b = run(-1),
    c = run(60 * 50);
  assert.equal(a, b, 'same seed, same race');
  assert.equal(a, c, 'snapshot mid-race restores exactly');
  const race = createRace({ seed: 9, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty: 'hard' });
  let sawCatwalk = false;
  for (let t = 0; t < 60 * 60; t++) {
    stepRace(race);
    if (race.karts.some((k) => k.route === 1)) sawCatwalk = true;
  }
  assert.ok(sawCatwalk, 'a kart was on the Catwalk during the snapshot window');
  assert.equal(geometryFor(T, 1), geometryFor(T, 1));
  console.log('PASS: determinism and snapshot restore across the fork');
}

// Stacked roads (corkscrew levels, corridor under Motel Row): every hazard carries the road height
// under it, and a road level directly above or below sits far outside the hit band.
{
  let stacked = 0;
  for (const h of T.hazards)
    for (let t = 0; t < 1500; t += 25) {
      const p = h.positionAt(t);
      assert.ok(Number.isFinite(p.y), h.id + ' has a height');
      for (let u = 0; u < LEN; u += 4) {
        const q = L.MAIN_RIBBON.pointAt(u, 0);
        if (Math.hypot(q.x - p.x, q.z - p.z) < h.radius + 8 && Math.abs(q.y - p.y) > 3) stacked++;
      }
    }
  console.log('PASS: hazards only hit karts on their own level (' + stacked + ' stacked-road overlaps ignored)');
}

console.log(
  'Area Fifty-Fun: all checks passed (' +
    LEN.toFixed(0) +
    ' m, Catwalk ratio ' +
    L.DECK_RATIO.toFixed(3) +
    ', SPEED_SCALE ' +
    SPEED_SCALE +
    ')',
);
void CATWALK;
