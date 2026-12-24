// Headless tests for branching routes, surface zones, fall respawn and CPU route
// choice in the shared sim, using the Fork Test fixture track.
// Run: node --experimental-strip-types scripts/test-fork-routes.mjs
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  serializeRace,
  deserializeRace,
  aiInputsFor,
  KART_IDS,
  SPEED_SCALE,
  RESPAWN_SECONDS,
  geometryFor,
  routeUnder,
  assertTrackValid,
  rampAt,
  surfaceZoneAt,
  buildPath,
  makeRibbon,
  makeRacingLine,
  TAU,
  progressDelta,
} from '../shared/sim/index.ts';
import {
  FORK_TRACK as T,
  FORK_LENGTH as L,
  FORK_MAIN_RIBBON as MAIN,
  FORK_DECK_RIBBON as DECK,
  FORK_STRAIGHT,
  RAMP_LIP_U,
  DECK_FRONT_U,
  DECK_HEIGHT,
  MERGE_END_U,
  SPILL_ZONE,
  SPILL_START_U,
  SPILL_END_U,
  BARREL_U,
  CROSSOVER_U,
  SECOND_STRAIGHT_U,
} from '../shared/sim/tracks/forkFixture.ts';
import { packKart, unpackKart, PACKED_KART_FIELDS } from '../shared/net/protocol.ts';

const P = (u) => u / L;
const U = (p) => p * L;
const NONE = { steer: 0, throttle: false, brake: false, drift: false };
const GAS = { steer: 0, throttle: true, brake: false, drift: false };
const ALL_AI = KART_IDS.map(() => 'ai');
const DECK_ROUTE = T.routes[0];

function finite(v, path = 'state') {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), 'non-finite at ' + path);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) finite(x, path + '.' + k);
}

/** Two idle human karts parked well away on the far straight, ready to be placed. */
function lab(track = T, kartCount = 2, drivers) {
  const race = createRace({
    seed: 5,
    track,
    kartIds: KART_IDS.slice(0, kartCount),
    drivers: drivers ?? KART_IDS.slice(0, kartCount).map(() => 'human'),
  });
  race.karts.forEach((k, i) => place(race, k, { u: SECOND_STRAIGHT_U + 40 + i * 30, lat: 0, speed: 0 }));
  return race;
}
/** Put a kart on the main road (route 0) or on the deck (route 1) at station u. */
function place(race, k, { u, lat = 0, speed = 0, route = 0, yawOffset = 0, lap = 0 }) {
  const geo = geometryFor(race.track, route);
  const p = geo.sample(P(u), lat);
  k.pos.x = p.x;
  k.pos.y = p.y;
  k.pos.z = p.z;
  k.yaw = geo.heading(P(u)) + yawOffset;
  k.speed = speed;
  k.vel.x = Math.sin(k.yaw) * speed;
  k.vel.z = Math.cos(k.yaw) * speed;
  k.knock.x = 0;
  k.knock.z = 0;
  k.progress = P(u);
  k.total = lap + P(u);
  k.checkpoint = 0;
  k.route = route;
  k.airborne = false;
  k.onRamp = null;
  k.verticalSpeed = 0;
  k.fell = false;
  k.respawn = 0;
}
function steerToward(race, k, route, lat) {
  const loc = geometryFor(race.track, route).nearest(k.pos.x, k.pos.z, k.progress);
  return Math.max(-1, Math.min(1, (loc.lateral - lat) * 0.25));
}

// ------------------------------------------------------------ ribbon + path builder
{
  // Arc length and exact closure.
  const pts = buildPath(
    { x: 0, z: 0, heading: 0 },
    [{ line: 100 }, { arc: { radius: 20, angle: Math.PI } }, { line: 100 }, { arc: { radius: 20, angle: Math.PI } }],
    0.5,
  );
  const last = pts[pts.length - 1];
  assert.ok(Math.abs(last.u - (200 + 2 * Math.PI * 20)) < 1e-9, 'path length = lines + arcs');
  assert.ok(Math.hypot(last.x, last.z) < 1e-9, 'a loop authored to close closes exactly');
  assert.ok(
    pts.every((p, i) => i === 0 || p.u > pts[i - 1].u),
    'stations increase',
  );
  // Left turn: positive angle moves toward +x when heading +z.
  const left = buildPath({ x: 0, z: 0, heading: 0 }, [{ arc: { radius: 10, angle: Math.PI / 2 } }]);
  assert.ok(
    left[left.length - 1].x > 9.99 && Math.abs(left[left.length - 1].z - 10) < 1e-9,
    'positive angle turns left (+x)',
  );
  const right = buildPath({ x: 0, z: 0, heading: 0 }, [{ arc: { radius: 10, angle: -Math.PI / 2 } }]);
  assert.ok(right[right.length - 1].x < -9.99, 'negative angle turns right');

  // Round trips on the closed main ribbon, with and without a hint; smooth headings.
  let worst = 0,
    worstHint = 0,
    worstHeading = 0;
  for (let i = 0; i < 3000; i++) {
    const u = (i / 3000) * L,
      lat = (i % 13) - 6;
    const p = MAIN.pointAt(u, lat);
    const g = MAIN.nearest(p.x, p.z),
      h = MAIN.nearest(p.x, p.z, u);
    worst = Math.max(worst, Math.abs(g.lateral - lat));
    worstHint = Math.max(worstHint, Math.abs(h.lateral - lat));
    const hd = Math.atan2(
      Math.sin(MAIN.headingAt(u + 0.5) - MAIN.headingAt(u)),
      Math.cos(MAIN.headingAt(u + 0.5) - MAIN.headingAt(u)),
    );
    worstHeading = Math.max(worstHeading, Math.abs(hd));
  }
  assert.ok(worst < 0.01 && worstHint < 0.01, 'ribbon lateral round trip ' + worst + ' / ' + worstHint);
  assert.ok(worstHeading < 0.03, 'heading changes smoothly (<0.03 rad per 0.5 m), got ' + worstHeading);
  // Hint near the wrap seam still finds the right place.
  const seam = MAIN.pointAt(L - 2, 3),
    n = MAIN.nearest(seam.x, seam.z, 3);
  assert.ok(Math.abs(progressDelta(P(n.u), P(L - 2))) < 1e-4, 'closed ribbon search wraps across the seam');
  // Open ribbon: clamps to its end and the distance keeps growing beyond it.
  const end = DECK.at(DECK.u1),
    beyond = DECK.nearest(end.x, end.z + 20);
  assert.ok(
    Math.abs(beyond.distance - 20) < 0.05 && Math.abs(beyond.u - DECK.u1) < 1e-6,
    'open ribbon clamps and reports distance',
  );
  assert.throws(() => makeRibbon([{ x: 0, z: 0, u: 0 }], { half: () => 1 }), /two points/);
  assert.throws(
    () =>
      makeRibbon(
        [
          { x: 0, z: 0, u: 0 },
          { x: 0, z: 1, u: 0 },
        ],
        { half: () => 1 },
      ),
    /increase/,
  );
  console.log(
    'PASS: ribbon + path builder (exact loop closure, lateral round trip < 1 cm, smooth headings, seam wrap, open ends)',
  );
}

// ------------------------------------------------------------ racing line helper
{
  const line = makeRacingLine(T, {});
  const arcMid = FORK_STRAIGHT + (30 * Math.PI) / 2; // middle of the first U-turn
  const straight = line(P(80)).speed,
    corner = line(P(arcMid)).speed;
  assert.ok(
    corner < straight * 0.8,
    'corner speed is below straight speed (' + corner.toFixed(1) + ' vs ' + straight.toFixed(1) + ')',
  );
  // Braking: speed just before the corner is already lower than far before it.
  assert.ok(line(P(FORK_STRAIGHT - 10)).speed <= line(P(FORK_STRAIGHT - 60)).speed + 1e-9, 'brakes before the corner');
  console.log('PASS: curvature racing line brakes for corners');
}

// ------------------------------------------------------------ track data contract
{
  // Deck merges seamlessly: same place, same height, same width at the merge.
  const a = DECK.at(MERGE_END_U),
    m = MAIN.at(MERGE_END_U);
  assert.ok(
    Math.hypot(a.x - m.x, a.z - m.z) < 0.01 && Math.abs(a.y) < 1e-9 && Math.abs(a.half - m.half) < 1e-9,
    'deck meets the main road at the merge',
  );
  // Crossover: over the Low Road in plan view, DECK_HEIGHT above it.
  const cross = DECK.at(CROSSOVER_U),
    floor = MAIN.at(CROSSOVER_U);
  assert.ok(
    Math.abs(cross.x - floor.x) < 1.5 && Math.abs(cross.y - DECK_HEIGHT) < 1e-9,
    'deck crosses over the Low Road',
  );
  // Route progress matches the main road's: same station = same progress.
  const dn = DECK_ROUTE.nearest(cross.x, cross.z, P(CROSSOVER_U));
  assert.ok(Math.abs(dn.progress - P(CROSSOVER_U)) < 1e-4, 'deck progress is main-road progress');
  // Height decides which surface supports a kart.
  const cp = P(CROSSOVER_U);
  assert.equal(routeUnder(T, cross.x, cross.y, cross.z, cp), 1, 'kart at deck height at the crossover is on the deck');
  assert.equal(routeUnder(T, cross.x, 0, cross.z, cp), 0, 'kart on the floor beneath the deck is not');
  assert.equal(routeUnder(T, cross.x, 1.2, cross.z, cp), 0, 'kart passing under the deck is not');
  assert.equal(routeUnder(T, cross.x + 20, DECK_HEIGHT, cross.z, cp), 0, 'off the deck sideways is not on it');
  // Where the slide has come down to floor level, a kart on the floor is not "on the deck".
  const low = DECK.at(MERGE_END_U - 3);
  assert.equal(
    routeUnder(T, low.x, low.y, low.z, P(MERGE_END_U - 3)),
    0,
    'a Low Road kart at the foot of the slide stays on the main route',
  );
  const edge = DECK_ROUTE.sample(cp, 4.0);
  assert.equal(routeUnder(T, edge.x, DECK_HEIGHT, edge.z, cp), 1, 'inside the deck edge');
  // Ramps and zones are filtered by route.
  const r = T.ramps[0],
    mx = (r.startX + r.endX) / 2,
    mz = (r.startZ + r.endZ) / 2;
  assert.ok(rampAt(T, mx, mz, 0) && !rampAt(T, mx, mz, 1), 'the ramp belongs to route 0');
  const inSpill = P((SPILL_START_U + SPILL_END_U) / 2);
  assert.ok(
    surfaceZoneAt(T, 0, inSpill, 0) === SPILL_ZONE && surfaceZoneAt(T, 1, inSpill, 0) === null,
    'the spill belongs to route 0',
  );
  assert.ok(surfaceZoneAt(T, 0, inSpill, -5) === null, 'clean strip along the right edge');
  // Validation.
  assert.doesNotThrow(() => assertTrackValid(T));
  assert.throws(() => assertTrackValid({ ...T, routes: [{ ...DECK_ROUTE, id: 0 }] }), /id must be/);
  assert.throws(() => assertTrackValid({ ...T, routes: [DECK_ROUTE, DECK_ROUTE] }), /duplicate/);
  assert.throws(() => assertTrackValid({ ...T, routes: [{ ...DECK_ROUTE, start: 0.5, end: 0.4 }] }), /start < end/);
  assert.throws(() => assertTrackValid({ ...T, routes: [{ ...DECK_ROUTE, end: 1 }] }), /end < 1/);
  assert.throws(() => assertTrackValid({ ...T, surfaceZones: [{ ...SPILL_ZONE, gripFactor: 0 }] }), /gripFactor/);
  assert.throws(
    () => createRace({ seed: 1, track: { ...T, routes: [{ ...DECK_ROUTE, id: -1 }] }, kartIds: KART_IDS.slice(0, 1) }),
    /id must be/,
  );
  console.log('PASS: fork data contract (merge seam, crossover, height-based support, route filters, validation)');
}

// ------------------------------------------------------------ jump onto the deck
{
  const launch = (v0) => {
    const race = lab();
    const k = race.karts[0];
    place(race, k, { u: 40, lat: 3.5, speed: v0 });
    let landed = false,
      lastAir = false,
      events = new Set();
    for (let t = 0; t < 60 * 4 && !landed; t++) {
      for (const e of stepRace(race, {
        0: { steer: steerToward(race, k, 0, 3.5), throttle: false, brake: false, drift: false },
      }))
        if (e.kart === 0) events.add(e.type);
      if (!k.airborne && lastAir) landed = true;
      lastAir = k.airborne;
    }
    assert.ok(landed, 'v0 ' + v0 + ' lands');
    return { race, k, events, u: U(k.progress) };
  };
  // Too slow: lands short on the floor and stays on the Low Road.
  for (const v of [8, 12, 15]) {
    const r = launch(v);
    assert.equal(r.k.route, 0, 'v0 ' + v + ' stays on the Low Road');
    assert.ok(Math.abs(r.k.pos.y) < 1e-9, 'and on the floor');
  }
  // Fast enough: lands on the deck, a few metres past its front edge.
  for (const v of [30, 42, 48]) {
    const r = launch(v);
    assert.equal(r.k.route, 1, 'v0 ' + v + ' lands on the High Road');
    assert.ok(Math.abs(r.k.pos.y - DECK_HEIGHT) < 1e-9, 'at deck height');
    assert.ok(r.u > DECK_FRONT_U && r.u < DECK_FRONT_U + 30, 'inside the deck (u ' + r.u.toFixed(1) + ')');
    if (v >= 42)
      assert.ok(r.events.has('landing'), 'a hard landing emits the landing event (gentle ones do not bounce)');
    assert.ok(!r.events.has('fall'), 'a jump is not a fall');
    assert.equal(r.k.respawn, 0);
  }
  // Lap progress stays continuous across the jump (no teleport credit, nothing lost).
  {
    const race = lab();
    const k = race.karts[0];
    place(race, k, { u: 20, lat: 3.5, speed: 30 });
    k.plan = 1;
    let prev = k.total,
      px = k.pos.x,
      pz = k.pos.z,
      worst = 0,
      prevRoute = k.route,
      switches = 0;
    for (let t = 0; t < 60 * 3; t++) {
      stepRace(race, { 0: aiInputsFor(race, 0) });
      // Lap progress may never move further than the kart physically did (no teleport credit),
      // and never goes backwards by more than a sliver while driving forward. On the one tick the
      // kart changes route, progress is re-read from the other route's centreline, which can differ
      // by a fraction of a metre where the two are not parallel.
      const moved = Math.hypot(k.pos.x - px, k.pos.z - pz),
        gained = (k.total - prev) * L;
      const slack = k.route !== prevRoute ? 1 : 0.05;
      if (k.route !== prevRoute) switches++;
      assert.ok(
        gained <= moved * 1.05 + slack,
        'progress gain ' + gained.toFixed(2) + ' m exceeds movement ' + moved.toFixed(2) + ' m at tick ' + race.tick,
      );
      assert.ok(gained > -0.5, 'progress does not jump backwards at tick ' + race.tick);
      worst = Math.max(worst, gained);
      prev = k.total;
      px = k.pos.x;
      pz = k.pos.z;
      prevRoute = k.route;
      if (U(k.progress) > 100) break;
    }
    assert.equal(switches, 1, 'exactly one route switch (main -> deck)');
    assert.equal(k.route, 1, 'the CPU line took the jump and is on the deck');
    assert.ok(k.total > P(70), 'kart made real progress');
  }
  console.log(
    'PASS: ramp launches onto the deck at >= ~26 m/s, short jumps stay on the floor, progress never ahead of movement',
  );
}

// ------------------------------------------------------------ deck driving and merge
{
  const race = lab(T, 2, ['ai', 'ai']);
  const k = race.karts[0];
  place(race, k, { u: 20, lat: 3.5, speed: 20 });
  k.plan = 1;
  race.difficulty = 'hard';
  let sawDeck = false,
    sawFall = false,
    mergedAt = -1,
    maxPrev = k.total;
  for (let t = 0; t < 60 * 12 && mergedAt < 0; t++) {
    const ev = stepRace(race);
    for (const e of ev) if (e.kart === 0 && e.type === 'fall') sawFall = true;
    if (k.route === 1) sawDeck = true;
    if (sawDeck && k.route === 0 && !k.airborne) mergedAt = race.tick;
    assert.ok(k.total >= maxPrev - 1e-6 || sawFall, 'progress never decreases without a fall');
    maxPrev = Math.max(maxPrev, k.total);
  }
  assert.ok(sawDeck, 'AI with plan=1 reached the deck');
  assert.ok(!sawFall, 'and drove the deck without falling off');
  assert.ok(mergedAt > 0, 'and merged back onto the main road');
  assert.ok(Math.abs(k.pos.y) < 0.05, 'standing on the floor after the merge slide (y ' + k.pos.y.toFixed(2) + ')');
  assert.ok(U(k.progress) > MERGE_END_U - 1, 'past the merge');
  console.log('PASS: AI follows the deck (curvature racing line), no fall, merges back onto the floor');
}

// ------------------------------------------------------------ falling off and respawning
{
  // Over the right edge of the deck, over the Low Road below.
  const race = lab();
  const k = race.karts[0];
  // Near the deck's left edge, heading left (a positive heading change is a left turn), i.e. off the side.
  place(race, k, { u: CROSSOVER_U, lat: 4.4, route: 1, speed: 22, yawOffset: Math.PI / 2 });
  k.total = 0.3;
  k.checkpoint = 1;
  const events = [];
  let fellTick = -1,
    landedTick = -1,
    respawnTick = -1;
  for (let t = 0; t < 60 * 6; t++) {
    for (const e of stepRace(race, { 0: GAS }))
      if (e.kart === 0) {
        events.push(e.type);
        if (e.type === 'fall' && fellTick < 0) fellTick = race.tick;
        if (e.type === 'landing' && landedTick < 0) landedTick = race.tick;
        if (e.type === 'respawn' && respawnTick < 0) respawnTick = race.tick;
      }
    if (respawnTick > 0) break;
  }
  assert.ok(fellTick > 0, 'driving off the edge emits fall');
  assert.ok(respawnTick > fellTick, 'then a respawn once it lands');
  assert.equal(k.route, 1, 'respawned onto the deck');
  assert.ok(Math.abs(k.pos.y - DECK_HEIGHT) < 1e-9, 'at deck height');
  const rp = DECK_ROUTE.sample(DECK_ROUTE.respawn.progress, DECK_ROUTE.respawn.lateral);
  assert.ok(Math.hypot(k.pos.x - rp.x, k.pos.z - rp.z) < 1e-9, 'at the route respawn point');
  assert.ok(Math.abs(k.progress - DECK_ROUTE.respawn.progress) < 1e-9);
  assert.ok(
    k.total < 0.3 && Math.abs(k.total - DECK_ROUTE.respawn.progress) < 1e-9,
    'lap progress is rewound to the respawn point',
  );
  assert.equal(k.checkpoint, 1, 'checkpoints already passed stay passed');
  assert.ok(!k.airborne && !k.fell && k.speed === 0);
  assert.ok(k.respawn > RESPAWN_SECONDS - 0.05 && k.respawn <= RESPAWN_SECONDS);
  // Held in place with the throttle down for the hold time, then free to drive.
  const holdTicks = Math.round(RESPAWN_SECONDS * 60);
  for (let t = 0; t < holdTicks - 3; t++) {
    stepRace(race, { 0: GAS });
    assert.equal(k.speed, 0, 'no movement while held');
  }
  assert.ok(k.respawn > 0);
  for (let t = 0; t < 60; t++) stepRace(race, { 0: GAS });
  assert.equal(k.respawn, 0);
  assert.ok(k.speed > 10, 'drives off again after the hold');
  // Held karts are ghosts: another kart on the same spot is not bumped.
  {
    const r2 = lab();
    const a = r2.karts[0],
      b = r2.karts[1];
    place(r2, a, { u: CROSSOVER_U, lat: 4.4, route: 1, speed: 22, yawOffset: Math.PI / 2 });
    let respawned = false;
    for (let t = 0; t < 60 * 6 && !respawned; t++)
      for (const e of stepRace(r2, { 0: GAS })) if (e.type === 'respawn') respawned = true;
    assert.ok(respawned);
    place(r2, b, { u: DECK_ROUTE.respawn.progress * L, lat: 0, route: 1, speed: 0 });
    const before = { x: b.pos.x, z: b.pos.z };
    let impacts = 0;
    for (let t = 0; t < 20; t++) for (const e of stepRace(r2, {})) if (e.type === 'impact') impacts++;
    assert.equal(impacts, 0, 'no collision with a kart held at its respawn point');
    assert.ok(Math.hypot(b.pos.x - before.x, b.pos.z - before.z) < 1e-9);
  }
  // Dropping off the front of the deck lands cleanly on the road behind it: no respawn, and no gain.
  {
    const r3 = lab();
    const a = r3.karts[0];
    place(r3, a, { u: DECK_FRONT_U + 1, lat: 0, route: 1, speed: 15, yawOffset: Math.PI }); // drives backwards off the front edge
    const total0 = a.total;
    let fell = false,
      respawned = false;
    for (let t = 0; t < 60 * 4; t++)
      for (const e of stepRace(r3, { 0: GAS })) {
        if (e.type === 'fall') fell = true;
        if (e.type === 'respawn') respawned = true;
      }
    assert.ok(fell, 'leaving the deck over its front edge falls');
    assert.ok(!respawned && a.route === 0 && a.respawn === 0, 'a clean drop onto the road keeps racing, no respawn');
    assert.ok(a.total <= total0 + 1e-9, 'a drop never gains lap distance');
  }
  // Sweep: drive off the deck at many stations and angles. Whatever happens (clean drop or
  // respawn), lap progress is never ahead of where the kart left the deck.
  {
    let clean = 0,
      resp = 0;
    for (const side of [1, -1])
      for (let su = DECK_FRONT_U + 10; su <= Math.min(MERGE_END_U - 20, CROSSOVER_U + 30); su += 15)
        for (const sp of [14, 26]) {
          const r = lab();
          const a = r.karts[0];
          place(r, a, { u: su, lat: side * 4.4, route: 1, speed: sp, yawOffset: (side * Math.PI) / 2 });
          let fell = false,
            respawned = false,
            landed = false;
          const total0 = a.total;
          let max = total0;
          for (let t = 0; t < 60 * 5; t++) {
            for (const e of stepRace(r, { 0: GAS })) {
              if (e.type === 'fall') fell = true;
              if (e.type === 'respawn') respawned = true;
            }
            if (fell && !a.airborne && !landed) {
              landed = true;
              max = a.total;
            }
          }
          if (!fell) continue;
          assert.ok(
            max <= total0 + 3 / L,
            'a drop never gains lap distance (max ' + ((max - total0) * L).toFixed(2) + ' m)',
          );
          if (respawned) resp++;
          else clean++;
        }
    assert.ok(clean + resp > 0, 'the sweep produced falls (' + clean + ' clean, ' + resp + ' respawned)');
  }
  console.log(
    'PASS: leaving the deck edge falls, lands below, respawns on the deck (held 1.5 s, progress rewound, never forward)',
  );
}

// ------------------------------------------------------------ surface zones
{
  // Slip angle between velocity and heading while turning through the spill vs dry road.
  const meanSlip = (track) => {
    const race = lab(track);
    const k = race.karts[0];
    place(race, k, { u: SPILL_START_U - 8, lat: 1, speed: 36 });
    let sum = 0,
      n = 0,
      slick = 0;
    // A sustained gentle turn: tyres that hold show a small slip angle, a slick floor roughly double.
    for (let t = 0; t < 40; t++) {
      for (const e of stepRace(race, { 0: { steer: 0.3, throttle: true, brake: false, drift: false } }))
        if (e.type === 'slick') slick++;
      const u = U(k.progress);
      if (u >= SPILL_START_U + 1 && u <= SPILL_END_U) {
        const fx = Math.sin(k.yaw),
          fz = Math.cos(k.yaw),
          sp = Math.hypot(k.vel.x, k.vel.z) || 1;
        sum += Math.abs(fx * (k.vel.z / sp) - fz * (k.vel.x / sp));
        n++;
      }
    }
    return { slip: sum / Math.max(1, n), n, slick };
  };
  const wet = meanSlip(T),
    dry = meanSlip({ ...T, surfaceZones: [] });
  assert.ok(wet.n > 10 && dry.n > 10, 'kart drove through the patch');
  assert.ok(
    wet.slip > dry.slip * 1.5,
    'spill makes the kart slide (slip ' + wet.slip.toFixed(3) + ' vs ' + dry.slip.toFixed(3) + ')',
  );
  assert.ok(wet.slick > 0 && dry.slick === 0, 'slick events only inside the spill');
  // The clean strip handles normally.
  const strip = (() => {
    const race = lab();
    const k = race.karts[0];
    place(race, k, { u: SPILL_START_U - 8, lat: -5.5, speed: 36 });
    let slick = 0;
    for (let t = 0; t < 45; t++) for (const e of stepRace(race, { 0: GAS })) if (e.type === 'slick') slick++;
    return slick;
  })();
  assert.equal(strip, 0, 'no slip on the clean strip');
  // The deck above the spill is unaffected (zone belongs to route 0).
  {
    const race = lab();
    const k = race.karts[0];
    place(race, k, { u: SPILL_START_U - 2, lat: 0, route: 1, speed: 30 });
    let slick = 0;
    for (let t = 0; t < 30; t++) for (const e of stepRace(race, { 0: GAS })) if (e.type === 'slick') slick++;
    assert.equal(slick, 0, 'deck karts are not on the spill');
  }
  // Top-speed factor (dust): reachable speed drops accordingly.
  const S2 = SECOND_STRAIGHT_U;
  const dust = {
    id: 'dust',
    kind: 'dust',
    start: P(S2 + 15),
    end: P(S2 + 150),
    lateralMin: -9,
    lateralMax: 9,
    speedFactor: 0.55,
  };
  const topSpeed = (track) => {
    const race = lab(track);
    const k = race.karts[0];
    place(race, k, { u: S2 + 5, lat: 0, speed: 20, lap: 0 });
    let top = 0;
    for (let t = 0; t < 60 * 5 && U(k.progress) < S2 + 150; t++) {
      stepRace(race, { 0: GAS });
      if (U(k.progress) > S2 + 60) top = Math.max(top, k.speed);
    }
    return top;
  };
  const free = topSpeed({ ...T, surfaceZones: [] }),
    slow = topSpeed({ ...T, surfaceZones: [dust] });
  assert.ok(slow < free * 0.7, 'speedFactor slows the kart (' + slow.toFixed(1) + ' vs ' + free.toFixed(1) + ')');
  console.log(
    'PASS: spill zone cuts grip on route 0 only (clean strip + deck unaffected), speedFactor zones slow karts',
  );
}

// ------------------------------------------------------------ collisions respect routes
{
  // A barrel on the Low Road under the crossover stops Low Road karts, not deck karts above it.
  const impacts = (route, u, lat) => {
    const race = lab();
    const k = race.karts[0];
    place(race, k, { u, lat, speed: 30, route });
    let hit = 0,
      minSpeed = k.speed;
    for (let t = 0; t < 40; t++) {
      for (const e of stepRace(race, { 0: GAS })) if (e.kart === 0 && e.type === 'impact') hit++;
      minSpeed = Math.min(minSpeed, k.speed);
    }
    return { hit, minSpeed };
  };
  const low = impacts(0, BARREL_U - 8, 0);
  assert.ok(low.hit > 0, 'Low Road kart hits the barrel');
  const high = impacts(1, BARREL_U - 8, 0); // down the middle of the deck, which passes right over the barrel in plan view
  assert.equal(high.hit, 0, 'deck kart passes over the barrel');
  // Karts on the deck and the road beneath do not bump each other; same-route karts do.
  const bump = (rA, hA, rB, hB) => {
    const race = lab();
    const [a, b] = race.karts;
    const c = DECK.at(72); // on the deck, well clear of the barrel (u 88) and the sweeper (u 105)
    place(race, a, { u: 72, lat: 0, route: 0, speed: 0 });
    place(race, b, { u: 72, lat: 0, route: 0, speed: 0 });
    a.route = rA;
    a.pos.y = hA;
    b.route = rB;
    b.pos.y = hB;
    a.pos.x = c.x;
    a.pos.z = c.z;
    b.pos.x = c.x + 0.3;
    b.pos.z = c.z;
    let n = 0;
    for (let t = 0; t < 10; t++) for (const e of stepRace(race, {})) if (e.type === 'impact') n++;
    return n;
  };
  assert.equal(bump(1, DECK_HEIGHT, 0, 0), 0, 'deck kart and road kart overlap without a bump');
  assert.ok(bump(0, 0, 0, 0) > 0, 'two road karts do bump');
  console.log('PASS: obstacles and kart-vs-kart collisions respect route and height');
}

// ------------------------------------------------------------ CPU drivers at the fork
{
  const run = (difficulty, seed, maxSeconds = 60 * 400) => {
    const race = createRace({ seed, track: T, kartIds: KART_IDS, difficulty, drivers: ALL_AI });
    const stats = { deck: new Set(), falls: 0, respawns: 0, plans: new Set() };
    while (!race.finished && race.tick < maxSeconds) {
      for (const e of stepRace(race)) {
        if (e.type === 'fall') stats.falls++;
        if (e.type === 'respawn') stats.respawns++;
      }
      if (race.tick % 30 === 0) finite(serializeRace(race));
      race.karts.forEach((k, i) => {
        if (k.route === 1) stats.deck.add(i);
        if (k.plan >= 0) stats.plans.add(k.plan);
      });
    }
    assert.ok(race.finished, difficulty + ' seed ' + seed + ': race finished (tick ' + race.tick + ')');
    assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6]);
    for (const k of race.karts) {
      assert.ok(k.total >= race.laps - 1e-9);
      assert.equal(k.checkpoint, race.laps * 4, 'every checkpoint passed in order');
      assert.equal(k.route, 0, 'everyone ends on the main road');
    }
    return { race, stats };
  };
  let hardDeckKarts = 0,
    hardFalls = 0,
    hardRespawns = 0;
  // CPUs are Hard only since 2026-11-23.
  for (const seed of [1, 2, 3]) {
    const h = run('hard', seed);
    hardDeckKarts += h.stats.deck.size;
    hardFalls += h.stats.falls;
    hardRespawns += h.stats.respawns;
    assert.ok(h.stats.plans.has(0) || h.stats.plans.has(1), 'Hard drivers made plans');
  }
  assert.ok(hardDeckKarts >= 6, 'Hard drivers take the High Road across seeds (' + hardDeckKarts + ' kart-races)');
  assert.ok(
    hardRespawns <= hardFalls && hardFalls <= 2,
    'falls are rare for Hard CPU (falls ' + hardFalls + ', respawns ' + hardRespawns + ')',
  );
  console.log(
    `PASS: 6-AI fork races (Hard CPUs go high: ${hardDeckKarts} kart-races on the deck, ${hardFalls} falls), every lap and checkpoint counted`,
  );
}

// ------------------------------------------------------------ a fall in the middle of a real race
{
  const race = createRace({ seed: 1, track: T, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
  let victim = -1,
    shoved = false,
    respawns = 0,
    victimRespawned = false,
    lapsBefore = 0;
  while (!race.finished && race.tick < 60 * 400) {
    if (!shoved) {
      const i = race.karts.findIndex((k) => k.route === 1 && !k.airborne && k.progress * L > CROSSOVER_U - 20);
      if (i >= 0) {
        // Shove it over the deck's edge (a knock from another kart would do the same).
        const k = race.karts[i],
          p = DECK_ROUTE.sample(k.progress, DECK_ROUTE.halfWidthAt(k.progress) + 1);
        k.pos.x = p.x;
        k.pos.z = p.z;
        victim = i;
        shoved = true;
        lapsBefore = k.total;
      }
    }
    for (const e of stepRace(race))
      if (e.type === 'respawn') {
        respawns++;
        if (e.kart === victim) victimRespawned = true;
      }
  }
  assert.ok(shoved, 'a kart was on the deck to push off');
  assert.ok(victimRespawned && respawns >= 1, 'the pushed kart fell and respawned');
  assert.ok(race.finished, 'the race still finishes');
  assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6], 'unique places');
  for (const k of race.karts) {
    assert.equal(k.checkpoint, race.laps * 4);
    assert.ok(k.total >= race.laps - 1e-9);
  }
  assert.ok(race.karts[victim].finished && lapsBefore > 0);
  console.log('PASS: a kart pushed off the deck mid-race respawns, rejoins, and the race still scores correctly');
}

// ------------------------------------------------------------ determinism, snapshots, wire
{
  const go = (split, seed = 11) => {
    let race = createRace({ seed, track: T, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
    for (let t = 0; t < 2600; t++) {
      if (t === split) race = deserializeRace(JSON.parse(JSON.stringify(serializeRace(race))), T);
      stepRace(race);
    }
    return JSON.stringify(serializeRace(race));
  };
  assert.equal(go(-1), go(-1), 'same seed gives identical snapshots');
  // Split while karts are on the deck / mid-fork with plans set.
  const probe = createRace({ seed: 11, track: T, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
  let splitAt = -1;
  for (let t = 0; t < 2600 && splitAt < 0; t++) {
    stepRace(probe);
    if (probe.karts.some((k) => k.route === 1) && probe.karts.some((k) => k.plan >= 0)) splitAt = t;
  }
  assert.ok(splitAt > 0, 'a kart was on the deck with plans in flight');
  assert.equal(go(-1), go(splitAt), 'snapshot restore mid-fork does not change the outcome');
  // A different seed changes the CPU plans (and so the race).
  assert.notEqual(go(-1, 11), go(-1, 12));

  // Wire format round trip and legacy frames.
  const race = createRace({ seed: 3, track: T, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
  for (let t = 0; t < 900; t++) stepRace(race);
  const k = race.karts.find((x) => x.route === 1) ?? race.karts[0];
  k.route = 1;
  k.respawn = 0.75;
  k.fell = true;
  k.plan = 1;
  const packed = packKart(k);
  assert.equal(packed.length, PACKED_KART_FIELDS);
  const u = unpackKart(JSON.parse(JSON.stringify(packed)), k.kartId, 'ai');
  assert.equal(u.route, 1);
  assert.ok(Math.abs(u.respawn - 0.75) < 1e-4);
  assert.equal(u.fell, true);
  assert.equal(u.plan, 1);
  for (const len of [26, 25, 23, 22]) {
    const old = unpackKart(packed.slice(0, len), k.kartId, 'ai');
    assert.equal(old.plan, -1, 'plan default for ' + len + '-field frames');
    assert.equal(old.route, 0, 'route default for ' + len + '-field frames');
  }
  assert.throws(() => unpackKart(packed.slice(0, 27), k.kartId, 'ai'), /bad packed kart/);
  console.log(
    'PASS: determinism, mid-fork snapshot restore, and wire format (route/respawn/fell/plan + legacy lengths)',
  );
}

assert.equal(TAU, Math.PI * 2);
console.log(
  'Fork routes: all checks passed (SPEED_SCALE ' +
    SPEED_SCALE +
    ', loop ' +
    L.toFixed(0) +
    ' m, jump lip at u ' +
    RAMP_LIP_U +
    ')',
);
