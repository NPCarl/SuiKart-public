// Headless checks for Sno-Fi Summit (layout, elevation, slope physics, moving surfaces, the storm,
// the Plunge/Twister fork, hazards and their warnings, jumps, CPU races, pace).
// Run: node --experimental-strip-types scripts/test-snofi.mjs [--verbose]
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
  stormActive,
  hazardPositions,
  wakeClock,
  OVAL_TRACK,
} from '../shared/sim/index.ts';
import { SNOFI_TRACK as T, PLUNGE } from '../shared/sim/tracks/snoFiSummit.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import * as L from '../shared/sim/tracks/snoFiSummitLayout.ts';

const verbose = process.argv.includes('--verbose');
const LEN = L.LENGTH,
  M = L.MARKS;
const P = (u) => (((u / LEN) % 1) + 1) % 1;
const S = SPEED_SCALE;
const GAS = { steer: 0, throttle: true, brake: false, drift: false };
const COAST = { steer: 0, throttle: false, brake: false, drift: false };
const ALL_AI = KART_IDS.map(() => 'ai');
const median = (a) => {
  const b = [...a].sort((x, y) => x - y);
  return b[Math.floor(b.length / 2)];
};
const elev = (u) => L.MAIN_RIBBON.elevationAt(u);

// ------------------------------------------------------------ layout
{
  const a = L.MAIN_RIBBON.at(0),
    b = L.MAIN_RIBBON.at(LEN - 1e-6);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05, 'main loop closes');
  assert.ok(LEN > 3300 && LEN < 3900, 'lap length ' + LEN.toFixed(0) + ' m');
  assert.deepEqual(
    L.layoutClashes(),
    [],
    'no two stretches of road on the same level overlap (12 m headroom where they stack)',
  );
  const order = [
    'plaza',
    'cabana',
    'river',
    'grotto',
    'conveyor',
    'summit',
    'summitExit',
    'twister',
    'flume',
    'lip',
    'pool',
    'beach',
    'fort',
    'drain',
    'canyon',
    'gapRamp',
    'gap',
    'gapLand',
    'parking',
    'lot',
    'finalRun',
  ];
  for (let i = 1; i < order.length; i++) assert.ok(M[order[i]] > M[order[i - 1]], order[i] + ' after ' + order[i - 1]);
  // Heights: the most vertical track in the game.
  assert.equal(elev(10), 0, 'plaza at park level');
  assert.ok(Math.abs(elev(M.river + 150) - L.RIVER_DEPTH) < 1e-9, 'lazy river trench below the park');
  assert.ok(Math.abs(elev(M.summitExit + 10) - L.SUMMIT_TOP) < 1e-9, 'Summit Deck at the top');
  assert.ok(Math.abs(elev(M.pool + 30) - L.POOL_FLOOR) < 1e-9, 'wave pool floor');
  assert.ok(Math.abs(elev(M.canyon + 100) - L.CANYON_FLOOR) < 1e-9, 'canyon wash floor');
  let hi = -Infinity,
    lo = Infinity;
  for (let u = 0; u < LEN; u += 2) {
    hi = Math.max(hi, elev(u));
    lo = Math.min(lo, elev(u));
  }
  assert.ok(hi - lo >= 55, 'about 58 m or more between the highest and lowest point (' + (hi - lo).toFixed(0) + ' m)');
  // The conveyor climbs about 29%; every other climb is gentle except the summit hairpin and the gap's rubble bank.
  const grade = (u) => (elev(u + 1) - elev(u - 1)) / 2;
  assert.ok(
    Math.abs(grade(M.conveyor + 80) - (L.CONVEYOR_TOP - L.RIVER_DEPTH) / L.CONVEYOR_LEN) < 1e-6,
    'conveyor grade constant mid-run',
  );
  let steepClimb = 0;
  for (let u = 2; u < LEN - 2; u += 2) {
    const g = grade(u);
    const allowed = (u >= M.conveyor - 10 && u < M.twister) || (u >= M.gap && u < M.gap + L.GAP_LEN + 6);
    if (!allowed) steepClimb = Math.max(steepClimb, g);
  }
  assert.ok(
    steepClimb < 0.105,
    'climbs outside the conveyor stay gentle (steepest ' + (steepClimb * 100).toFixed(1) + '%)',
  );
  // Widths.
  assert.equal(T.halfWidthAt(P(50)), L.HALF_PLAZA);
  assert.equal(T.halfWidthAt(P(M.river + 150)), L.HALF_RIVER);
  assert.equal(T.halfWidthAt(P(M.conveyor + 80)), L.HALF_CONVEYOR);
  assert.equal(T.halfWidthAt(P(M.twister + 200)), L.HALF_TWISTER);
  assert.equal(T.halfWidthAt(P(M.flume + 250)), L.HALF_FLUME);
  assert.equal(T.halfWidthAt(P(M.pool + 30)), L.HALF_POOL);
  assert.equal(T.halfWidthAt(P(M.drain + 60)), L.HALF_DRAIN);
  assert.equal(T.halfWidthAt(P(M.canyon + 150)), L.HALF_CANYON);
  assert.equal(PLUNGE.halfWidthAt(P(L.PLUNGE_START_U + 100)), L.HALF_PLUNGE);
  // The Plunge: starts above the Summit Deck (a kicker launches you on), lands level and dead straight,
  // then a steep drop (about 25%), and meets the flume's left lane at the merge.
  const pl = L.PLUNGE_RIBBON;
  const top = pl.elevationAt(L.PLUNGE_START_U);
  assert.ok(top - elev(L.PLUNGE_START_U) >= 1, 'Plunge front edge at least 1 m above the Summit Deck');
  const h0 = pl.headingAt(L.PLUNGE_START_U);
  const landingEnd = L.PLUNGE_START_U + L.PLUNGE_LANDING / L.PLUNGE_RATIO;
  for (let u = L.PLUNGE_START_U; u <= landingEnd - 4; u += 2) {
    // (the drop's fillet starts 4 m before it)
    assert.ok(Math.abs(pl.headingAt(u) - h0) < 1e-6, 'Plunge landing zone straight at u ' + u.toFixed(0));
    assert.ok(Math.abs(pl.elevationAt(u) - top) < 0.05, 'Plunge landing zone level at u ' + u.toFixed(0));
  }
  assert.ok(
    L.PLUNGE_GRADE > 0.22 && L.PLUNGE_GRADE < 0.28,
    'Plunge drop about 25% (' + (L.PLUNGE_GRADE * 100).toFixed(1) + '%)',
  );
  const m = pl.at(L.MERGE_U),
    mm = L.MAIN_RIBBON.pointAt(L.MERGE_U, L.PLUNGE_MERGE_LATERAL);
  assert.ok(Math.hypot(m.x - mm.x, m.z - mm.z) < 0.05, 'Plunge meets the flume lane at the merge');
  assert.ok(Math.abs(pl.elevationAt(L.MERGE_END_U) - elev(L.MERGE_END_U)) < 0.05, 'Plunge slides down to the water');
  // The flume current is the same stretch for both routes: it starts at the merge.
  assert.equal(L.FLUME_ZONE.u0, L.MERGE_U);
  // slide where it comes down across the flume's left lane (the funnel rail follows the slide's right edge).
  assert.equal(L.TRENCH_WALL, 0.6, 'funnel wall thickness matches the renderer');
  let under = 0;
  for (let u = L.MERGE_U - 150; u < L.MERGE_END_U; u += 0.5) {
    const r = L.mainRails(u);
    for (let lat = r.min; lat <= r.max; lat += 0.25) {
      const p = L.MAIN_RIBBON.pointAt(u, lat),
        n = pl.nearest(p.x, p.z);
      if (n.u < L.PLUNGE_START_U + 50 || n.u > L.MERGE_END_U) continue;
      if (
        n.distance < L.PLUNGE_EDGE - 0.01 &&
        pl.elevationAt(n.u) - elev(u) > 0.3 &&
        pl.elevationAt(n.u) - elev(u) < 3.5
      )
        under++;
    }
  }
  assert.equal(under, 0, 'flume road under the Plunge at ' + under + ' samples');
  // Where the slide runs inside the flume's walls they hold it: rails on both sides through the merge.
  const pr = L.plungeRails(L.MERGE_U + 10);
  assert.ok(
    pr.min > -L.PLUNGE_EDGE && pr.max < L.PLUNGE_EDGE + 1.5 && pr.max > L.HALF_PLUNGE,
    'Plunge rails inside the flume (' + pr.min.toFixed(2) + ', ' + pr.max.toFixed(2) + ')',
  );
  assert.ok(L.plungeRails(L.PLUNGE_START_U + 100).max > 1e5, 'the Plunge is open (no rails) up on the slide');
  console.log(
    'PASS: layout closes (' +
      LEN.toFixed(0) +
      ' m), ' +
      (hi - lo).toFixed(0) +
      ' m of height, no clashes, conveyor ' +
      (((L.CONVEYOR_TOP - L.RIVER_DEPTH) / L.CONVEYOR_LEN) * 100).toFixed(0) +
      '%, Plunge ' +
      (L.PLUNGE_GRADE * 100).toFixed(0) +
      '% with a level landing',
  );
}

// ------------------------------------------------------------ hazards and warnings are pure functions of the tick
{
  for (const h of T.hazards)
    for (const t of [0, 17, 123.5, 9999]) {
      assert.deepEqual(h.positionAt(t), h.positionAt(t), h.id + ' deterministic');
      assert.ok(Number.isFinite(h.positionAt(t).y), h.id + ' carries its road height (stacked roads)');
    }
  // Tubes: wait beyond the trench wall; each roll comes right after a full wobble warning.
  for (const tb of L.TUBES) {
    let rolls = 0,
      prev = L.tubeState(tb, -1);
    for (let t = 0; t < 3 * L.TUBE_PERIOD_TICKS; t++) {
      const s = L.tubeState(tb, t);
      if (!s.rolling)
        assert.ok(
          Math.abs(s.lateral) > L.HALF_RIVER + L.RAIL_OFFSET + L.TUBE_RADIUS - 0.01,
          tb.id + ' waits beyond the wall',
        );
      if (s.rolling && !prev.rolling) {
        rolls++;
        for (let w = 1; w <= L.TUBE_WARN_TICKS; w++)
          assert.ok(L.tubeState(tb, t - w).wobble, tb.id + ' wobbles ' + w + ' ticks before rolling');
      }
      prev = s;
    }
    assert.equal(rolls, 3, tb.id + ' rolls once per period');
    const floor = elev(tb.u);
    let maxStep = 0,
      minY = Infinity,
      maxY = -Infinity,
      bounces = 0,
      down = false;
    for (let t = L.TUBE_WARN_TICKS - tb.phase; t < L.TUBE_WARN_TICKS + L.TUBE_ROLL_TICKS - tb.phase; t++) {
      const a = L.tubeState(tb, t),
        b = L.tubeState(tb, t + 1);
      maxStep = Math.max(maxStep, Math.abs(b.y - a.y), Math.abs(b.lateral - a.lateral));
      minY = Math.min(minY, b.y);
      maxY = Math.max(maxY, b.y);
      if (b.y < a.y - 1e-9) down = true;
      else if (b.y > a.y + 1e-9 && down) {
        bounces++;
        down = false;
      }
    }
    assert.ok(maxStep < 0.6, tb.id + ' moves smoothly (largest step per tick ' + maxStep.toFixed(2) + ' m)');
    assert.ok(
      Math.abs(minY - floor) < 1e-9 && Math.abs(maxY - Math.max(0, floor)) < 1e-9,
      tb.id + ' starts on the bank and lands on the floor',
    );
    assert.equal(bounces, 2, tb.id + ' bounces twice after the fall');
  }
  // to lane, and dives into the bottom chute. Solid only on the road; smooth; inside the walls; two sleds take turns.
  {
    const C = L.RAFT_CYCLE_TICKS,
      raftHz = T.hazards.filter((h) => h.kind === 'raft');
    assert.equal(raftHz.length, 3, 'three bobsleds');
    assert.ok(L.RAFT_SPEED <= 20, "a sled runs at about half a kart's speed, so karts catch it");
    assert.ok(
      raftHz.every((h) => h.solidAt),
      'a bobsled is only solid on its run',
    );
    for (const r of L.RAFTS) {
      let maxLat = 0,
        maxStep = 0,
        maxSide = 0,
        solid = 0,
        sawDirs = new Set(),
        prev = null,
        reachedFoot = false,
        startedTop = false;
      for (let t = 0; t < 4 * C; t++) {
        const s = L.raftState(t, r);
        if (s.solid) {
          solid++;
          maxLat = Math.max(maxLat, Math.abs(s.lateral));
          sawDirs.add(s.dir);
          assert.ok(
            s.depth === 0 && s.u >= L.RAFT_U0 - 1e-9 && s.u <= L.RAFT_U1 + 1e-9,
            'solid only on the road between the chutes',
          );
          if (s.u > L.RAFT_U1 - 2) reachedFoot = true;
          if (s.u < L.RAFT_U0 + 2) startedTop = true;
        } else
          assert.ok(
            !s.shown || (s.depth <= 0 && (s.u <= L.RAFT_U0 + 1e-9 || s.u >= L.RAFT_U1 - 1e-9)),
            'not solid: in a chute (going under the floor) or out of sight',
          );
        if (prev && prev.shown && s.shown && !(prev.u > s.u + 50)) {
          maxStep = Math.max(maxStep, Math.hypot(s.u - prev.u, s.lateral - prev.lateral));
          if (prev.solid && s.solid) maxSide = Math.max(maxSide, Math.abs(s.lateral - prev.lateral));
        }
        prev = s;
      }
      assert.ok(startedTop && reachedFoot, r.id + ' runs the whole Corkscrew, top to foot');
      assert.ok(
        maxLat > 3 && maxLat + L.RAFT_RADIUS <= L.HALF_TWISTER - 0.3,
        r.id + ' weaves from lane to lane inside the walls (to ' + maxLat.toFixed(1) + ' m)',
      );
      assert.ok(maxStep < 1.1, r.id + ' moves smoothly (' + maxStep.toFixed(2) + ' m a tick)');
      assert.ok(maxSide < 0.2, r.id + ' weaves gently (' + (maxSide * 60).toFixed(1) + ' m/s sideways at most)');
      assert.ok(sawDirs.size === 2, r.id + ' weaves off to the other side each run');
      assert.ok(solid / (4 * C) > 0.8, r.id + ' is out on its run most of the time');
      // it comes out of the top chute right of the middle (clear of the wall under the Ski Jump's deck) and goes into
      // the bottom one in the middle, where the chutes are
      assert.equal(L.raftState(r.phase + 1, r).lateral, L.RAFT_TOP_LATERAL);
      assert.equal(
        L.raftState(r.phase + L.RAFT_RISE_TICKS + Math.round(((L.RAFT_U1 - L.RAFT_U0) / L.RAFT_SPEED) * 60) + 3, r)
          .lateral,
        0,
      );
    }
    // a third of a cycle apart: one sets off every RAFT_GAP_TICKS
    for (let i = 1; i < L.RAFTS.length; i++)
      for (let t = 0; t < C; t += 37)
        assert.deepEqual(L.raftState(t, L.RAFTS[i]), L.raftState(t - i * L.RAFT_GAP_TICKS, L.RAFTS[0]));
    // at any moment at least two sleds are out on the spiral
    for (let t = 0; t < C; t += 11)
      assert.ok(
        L.RAFTS.filter((r) => L.raftState(t, r).solid).length >= 2,
        'two or more sleds on the Corkscrew at tick ' + t,
      );
    // the sim's hazard is where the sled is, and solid exactly while it runs
    const h = raftHz[0],
      t = L.RAFT_RISE_TICKS + 300,
      s = L.raftState(t, L.RAFTS[0]),
      p = L.MAIN_RIBBON.pointAt(s.u, s.lateral),
      q = h.positionAt(t);
    assert.ok(Math.hypot(q.x - p.x, q.z - p.z) < 1e-9 && h.solidAt(t) && !h.solidAt(5), 'the hazard follows the sled');
  }
  // Ghost Wave: the beacon is red for WAVE_WARN_TICKS before the wave appears; the wave only moves forward.
  let waves = 0,
    last = null;
  for (let t = 1; t < 3 * L.WAVE_PERIOD_TICKS; t++) {
    const f = L.waveFront(t),
      pf = L.waveFront(t - 1);
    if (f !== null && pf === null) {
      waves++;
      for (let w = 1; w <= L.WAVE_WARN_TICKS; w++)
        assert.equal(L.waveBeacon(t - w), 'red', 'beacon red ' + w + ' ticks before the wave');
    }
    if (f !== null && pf !== null) assert.ok(f > pf, 'wave rolls toward the beach');
    if (f === null && L.waveBeacon(t) === 'green') last = t;
  }
  assert.equal(waves, 3, 'one wave per period');
  assert.ok(last !== null, 'beacon goes green between waves');
  // one icicle per period: it falls for GEYSER_FALL_TICKS, then stands in the road. Which one is picked afresh
  // for every drop, stays the same from the moment it breaks off until it shatters, and is a pure function of
  // the tick.
  assert.ok(L.GEYSER_FALL_TICKS <= 30, 'the fall is the only notice: under half a second');
  const slots = L.GEYSER_SLOTS;
  for (let i = 1; i < slots.length; i++)
    assert.ok(slots[i] - slots[i - 1] >= 2 * L.GEYSER_RADIUS, 'the icicles hang clear of each other');
  assert.ok(Math.max(...slots.map(Math.abs)) + L.GEYSER_RADIUS <= L.HALF_FORT, 'every icicle lands on the road');
  const icicles = T.hazards.filter((h) => h.kind === 'geyser');
  assert.equal(icicles.length, L.GEYSERS.length);
  L.GEYSERS.forEach((g, gi) => {
    const P0 = L.GEYSER_PERIOD_TICKS,
      used = new Set();
    let changes = 0,
      prevSlot = -1,
      drops = 0;
    for (let n = 0; n < 60; n++) {
      const t0 = n * P0 - g.phase,
        slot = L.geyserSlot(g, t0);
      used.add(slot);
      drops++;
      if (prevSlot >= 0 && slot !== prevSlot) changes++;
      prevSlot = slot;
      for (let t = t0; t < t0 + P0; t += 7) {
        assert.equal(L.geyserSlot(g, t), slot, g.id + ' drops one icicle per period');
        assert.equal(
          L.geyserPhase(g, t),
          t - t0 < L.GEYSER_FALL_TICKS ? 1 : t - t0 < L.GEYSER_FALL_TICKS + L.GEYSER_ON_TICKS ? 2 : 0,
        );
      }
      // the sim's hazard is where that icicle stands, and only while it stands
      const at = L.MAIN_RIBBON.pointAt(g.u, slots[slot]),
        hz = icicles[gi].positionAt(t0 + L.GEYSER_FALL_TICKS + 1);
      assert.ok(Math.hypot(hz.x - at.x, hz.z - at.z) < 1e-9, g.id + ' is solid under the icicle that fell');
      assert.ok(
        !icicles[gi].solidAt(t0 + L.GEYSER_FALL_TICKS - 1) && icicles[gi].solidAt(t0 + L.GEYSER_FALL_TICKS),
        g.id + ' is solid from the moment it lands',
      );
    }
    assert.equal(used.size, slots.length, g.id + ' uses every icicle on its arch (' + [...used].sort().join(',') + ')');
    assert.ok(
      changes >= drops * 0.6,
      g.id + ' rarely drops the same icicle twice running (' + changes + ' changes in ' + drops + ')',
    );
  });
  // No two arches follow the same sequence.
  {
    const seq = (g) =>
      Array.from({ length: 24 }, (_, n) => L.geyserSlot(g, n * L.GEYSER_PERIOD_TICKS - g.phase)).join('');
    assert.equal(new Set(L.GEYSERS.map(seq)).size, L.GEYSERS.length, 'every arch has its own sequence');
  }
  // The chutes' doors open as a sled comes through and are shut the rest of the time.
  {
    let shutTop = 0,
      shutBottom = 0;
    const C = L.RAFT_CYCLE_TICKS;
    for (let t = 0; t < C; t++) {
      if (L.raftDoorOpen(t, 'top') === 0) shutTop++;
      if (L.raftDoorOpen(t, 'bottom') === 0) shutBottom++;
    }
    for (const r of L.RAFTS) {
      assert.equal(L.raftDoorOpen(r.phase + 2, 'top'), 1, 'the top doors are open as a sled rises');
      assert.equal(
        L.raftDoorOpen(
          r.phase + L.RAFT_RISE_TICKS + Math.round(((L.RAFT_U1 - L.RAFT_U0) / L.RAFT_SPEED) * 60) + 4,
          'bottom',
        ),
        1,
        'the bottom doors are open as a sled dives',
      );
    }
    assert.ok(shutTop > C * 0.6 && shutBottom > C * 0.6, 'the doors are shut most of the time');
  }
  // the left, inside the walls, never stopping; its body is two circles.
  {
    const hz = T.hazards.filter((h) => h.kind === 'groomer');
    assert.equal(hz.length, 2, 'the groomer is a front and a back');
    let maxStep = 0,
      minU = Infinity,
      maxU = -Infinity,
      maxLat = 0,
      prev = null;
    for (let t = 0; t < 2 * L.GROOMER_PERIOD_TICKS; t++) {
      const s = L.groomerState(t);
      minU = Math.min(minU, s.u);
      maxU = Math.max(maxU, s.u);
      maxLat = Math.max(maxLat, Math.abs(s.lateral));
      if (prev) maxStep = Math.max(maxStep, Math.hypot(s.u - prev.u, s.lateral - prev.lateral));
      prev = s;
    }
    assert.ok(maxStep < 0.2, 'it moves smoothly');
    assert.ok(
      minU >= M.canyon + 50 && maxU <= M.canyonRun,
      'it stays on the S-bends (' + minU.toFixed(0) + ' to ' + maxU.toFixed(0) + ')',
    );
    assert.ok(maxLat + L.GROOMER.width / 2 <= L.HALF_CANYON - 0.5, 'it stays inside the walls');
    for (const row of T.itemRows)
      assert.ok(Math.abs(row.progress * LEN - (minU + maxU) / 2) > (maxU - minU) / 2 + 60, 'clear of the item rows');
    for (const r of L.ROLLERS)
      assert.ok(r.u0 > maxU + 10 || r.u0 + r.length < minU - 10, 'clear of the ' + r.id + ' hop');
    assert.ok(
      L.groomerState(30).lateral < 0 && L.groomerState(L.GROOMER_PERIOD_TICKS * 0.6).lateral > 0,
      'up the right lane, back down the left',
    );
  }
  // over the main road and less than 4 m above it, the main road's left rail keeps a kart's whole body right of
  // the deck's right edge (past the kicker's lip; before it, the kicker itself takes them up).
  {
    let worst = Infinity;
    for (let u = L.KICKER_LIP + 7.5; u < M.twister + 60; u += 0.5) {
      const e = L.forkEdgeOnMain(u);
      if (!isFinite(e)) continue;
      const rail = L.mainRails(u).max,
        y = elev(u),
        deck = L.PLUNGE_RIBBON;
      const p = L.MAIN_RIBBON.pointAt(u, Math.max(e, -20)),
        n = deck.nearest(p.x, p.z);
      if (deck.elevationAt(n.u) - y > 4 || e > L.mainHalfWidth(u) + L.RAIL_OFFSET) continue;
      worst = Math.min(worst, e - (rail - 1.75 + 1.75));
    }
    assert.ok(worst >= -1e-6, 'no kart gets under the Ski Jump at the fork (margin ' + worst.toFixed(2) + ' m)');
    for (let u = L.KICKER_START; u < L.KICKER_LIP; u += 0.5)
      assert.ok(
        L.mainRails(u).max - 1.75 <= L.KICKER_LATERAL + L.KICKER_WIDTH / 2 + 1e-6,
        'left of the kicker leads onto it',
      );
  }
  {
    const d = L.BOOST_PADS.filter((b) => b.id.startsWith('drain'));
    assert.ok(d[1].u0 - d[0].u1 >= 50, 'the tunnel pads are well apart');
    for (const b of L.BOOST_PADS)
      for (const row of T.itemRows)
        assert.ok(b.u1 < row.progress * LEN - 15 || b.u0 > row.progress * LEN + 15, b.id + ' is clear of the item row');
  }
  console.log(
    'PASS: tubes wobble first, the bobsleds rise out of a chute, weave the whole Corkscrew and dive into another, the wave runs after its warning time, icicles drop unannounced from a different slot each time, the chute doors open for each sled, the groomer loops the gorge, no way under the Ski Jump at the fork',
  );
}

// ------------------------------------------------------------ the Yeti and the road rework
{
  const Y = L.YETI,
    road = L.YETI_ROAD_STEPS,
    G = L.YETI_GATE_SPOT;
  // least once while karts are there, then dances at the Gate Spot for the rest of the race. All his functions run
  // on his own clock (TrackDef.wake): it reads YETI_GO_CLOCK at GO.
  assert.equal(T.wake.atGo, L.YETI_GO_CLOCK, 'he is awake at GO');
  assert.equal(T.wake.progress, undefined);
  assert.ok(L.YETI_GO_CLOCK >= Y.wakeTicks && L.YETI_GO_CLOCK < Y.wakeTicks + 60, 'up and setting off as the karts do');
  assert.ok(
    L.YETI_GO_CLOCK <= 5 * 60 + Y.wakeTicks - Y.riseTicks + 60,
    '...so most of his getting up plays during the 5 s countdown',
  );
  for (const w of [-1, -500]) {
    const p = L.yetiPose(w);
    assert.ok(!p.walking && p.rise === 0 && p.x === G.x && p.z === G.z && p.at === 'bed', 'asleep at the Gate Spot');
    for (const st of road) {
      assert.ok(!L.yetiStepDown(st, w), 'no foot down while he sleeps');
      assert.equal(L.yetiStepWarning(st, w), null, 'no warning while he sleeps');
    }
    assert.equal(L.yetiDentAt(road[0].x, road[0].z, w), 0, 'no prints while he sleeps');
  }
  assert.ok(
    Y.riseTicks >= 150 && Y.riseTicks < Y.wakeTicks - 30,
    'getting up takes a few seconds, with time left to turn',
  );
  {
    let prev = 0;
    for (let w = 0; w < Y.wakeTicks; w++) {
      const p = L.yetiPose(w);
      assert.ok(!p.walking && Math.abs(p.x) < 1e-9 && p.z === G.z, 'he gets up on the spot (tick ' + w + ')');
      assert.ok(p.rise >= prev && p.rise <= 1, 'he only comes up');
      prev = p.rise;
      if (w < Y.riseTicks)
        assert.ok(Math.abs(Math.cos(p.yaw) + 1) < 1e-9, 'facing the start straight while he gets up');
    }
    assert.equal(L.yetiPose(Y.riseTicks).rise, 1, 'on his feet after riseTicks');
  }
  assert.ok(
    L.yetiPose(Y.wakeTicks).walking,
    'sets off ' + (Y.wakeTicks / 60).toFixed(1) + ' s after he starts to get up',
  );
  {
    const n = L.MAIN_RIBBON.nearest(G.x, G.z);
    assert.ok(
      n.distance - L.mainHalfWidth(n.u) - L.RAIL_OFFSET > 40,
      'he lies well clear of the road (' + n.distance.toFixed(0) + ' m from its middle)',
    );
    for (const [x, z] of [
      [L.YETI_BED.x0, L.YETI_BED.z0],
      [L.YETI_BED.x1, L.YETI_BED.z0],
      [L.YETI_BED.x0, L.YETI_BED.z1],
      [L.YETI_BED.x1, L.YETI_BED.z1],
    ]) {
      const m = L.MAIN_RIBBON.nearest(x, z);
      assert.ok(m.distance - L.mainHalfWidth(m.u) - L.RAIL_OFFSET > 20, 'his bed is clear of the road');
    }
  }
  // His body moves smoothly, through both walks and both stands.
  const END = Y.wakeTicks + L.YETI_WALK_TICKS + 600;
  let big = 0,
    turnBig = 0;
  for (let t = 1; t <= END; t++) {
    const a = L.yetiPose(t - 1),
      b = L.yetiPose(t);
    big = Math.max(big, Math.hypot(a.x - b.x, a.z - b.z));
    if (!a.walking && !b.walking) {
      let d = Math.abs(b.yaw - a.yaw) % (2 * Math.PI);
      d = Math.min(d, 2 * Math.PI - d);
      turnBig = Math.max(turnBig, d);
    }
  }
  assert.ok(big < 0.4, 'walks smoothly (largest move per tick ' + big.toFixed(2) + ' m)');
  assert.ok(turnBig < 0.06, 'turns smoothly where he stands (largest turn per tick ' + turnBig.toFixed(3) + ' rad)');
  // The trip: in across Chalet Row, round the pond, wait beside the bend, out across it, home to the Gate Spot.
  const W = L.YETI_WAIT_SPOT;
  {
    const p = L.yetiPose(Y.wakeTicks + L.YETI_A_END + 20);
    assert.ok(
      !p.walking && p.at === 'wait' && p.x === W.x && p.z === W.z,
      'he stands at the wait spot between his walks',
    );
  }
  {
    const n = L.MAIN_RIBBON.nearest(W.x, W.z);
    const d = n.distance - L.mainHalfWidth(n.u) - L.RAIL_OFFSET;
    assert.ok(d > 30 && d < 60, 'the wait spot is beside Chalet Row, clear of the road (' + d.toFixed(0) + ' m)');
  }
  {
    const p = L.yetiPose(Y.wakeTicks + L.YETI_WALK_TICKS + 5);
    assert.ok(!p.walking && p.at === 'gate' && p.x === G.x && p.z === G.z, 'home at the Gate Spot after his walk');
  }
  {
    const p = L.yetiPose(Y.wakeTicks + L.YETI_WALK_TICKS + L.YETI_TURN_TICKS + 1);
    assert.ok(Math.abs(Math.cos(p.yaw) + 1) < 1e-6, 'facing the start straight');
  }
  {
    const a = L.yetiPose(END),
      b = L.yetiPose(END + 60 * 600);
    assert.ok(a.x === b.x && a.z === b.z && a.yaw === b.yaw && b.at === 'gate', 'and there for good');
  }
  // Footsteps: four land on the road, all on Chalet Row, two each way; every other one is clear of every road.
  assert.equal(road.length, 4, 'four footsteps land on the road in all');
  for (const st of road) {
    assert.ok(
      st.road.u > M.cabana + 30 && st.road.u < M.river - 20,
      'road step ' + st.index + ' is on Chalet Row (u ' + st.road.u.toFixed(0) + ')',
    );
    assert.ok(
      Math.abs(st.road.lateral) + Y.footRadius <= L.HALF_PLAZA + L.RAIL_OFFSET,
      'road step ' + st.index + ' is wholly inside the rails',
    );
    assert.ok(Math.abs(st.road.y) < 0.01, 'on level road');
  }
  const [inA, inB, outA, outB] = road,
    out = outA;
  assert.ok(
    inA.walk === 0 && inB.walk === 0 && outA.walk === 1 && outB.walk === 1,
    'two on the way in, two on the way out',
  );
  for (const [a, b, way] of [
    [inA, inB, 'in'],
    [outA, outB, 'out'],
  ]) {
    assert.ok(
      a.road.lateral * b.road.lateral < 0 &&
        Math.abs(a.road.lateral) > 3 &&
        Math.abs(b.road.lateral) > 3 &&
        b.index === a.index + 1,
      'walking ' + way + ': one foot in each half of the road',
    );
    assert.ok(
      Math.abs(a.road.lateral - b.road.lateral) - 2 * Y.footRadius >= 4,
      '...with a gap a kart fits through between them (4 m or more)',
    );
    assert.ok(Math.abs(a.road.lateral + b.road.lateral) < 1, '...centred on the road');
  }
  assert.ok(
    Y.plantTicks > Y.stepTicks && Y.plantTicks < Y.stepTicks + 12,
    'the two feet are down together only for a moment',
  );
  // He stomps across the road: the steps that land on it and the one either side (on the same walk) take longer
  // and stay down longer; every other step is his ordinary walk. Footsteps land in order, a step's time apart.
  assert.ok(Y.stompTicks > Y.stepTicks * 1.4, 'a stomp is much slower than a step');
  assert.ok(
    Y.stompPlantTicks > Y.stompTicks && Y.stompPlantTicks < Y.stompTicks + 16,
    'stomping too, the two feet are down together only for a moment',
  );
  {
    const S = L.YETI_STEPS,
      want = new Set();
    for (const st of road) for (const d of [-1, 0, 1]) want.add(st.index + d);
    for (const st of S) {
      assert.equal(
        st.stomp,
        want.has(st.index),
        'step ' + st.index + (want.has(st.index) ? ' is' : ' is not') + ' a stomp',
      );
      assert.equal(st.plant, st.stomp ? Y.stompPlantTicks : Y.plantTicks);
      if (st.index > 0) {
        const gap = st.land - S[st.index - 1].land;
        if (st.walk !== S[st.index - 1].walk)
          assert.equal(gap, Y.stepTicks + L.YETI_WAIT.standTicks, 'walk B sets off after the stand');
        else
          assert.equal(
            gap,
            st.stomp ? Y.stompTicks : Y.stepTicks,
            'step ' + st.index + " lands a step's time after the one before",
          );
      }
      assert.ok(Math.abs(L.yetiStepAt(st.land) - st.index) < 1e-9, 'he is on step ' + st.index + ' as it lands');
    }
    assert.equal(S.filter((q) => q.stomp).length, 8, 'eight stomps: four each time he crosses');
    assert.equal(L.YETI_WALK_TICKS, S[S.length - 1].land + Y.stepTicks);
    for (const st of road) {
      const p = L.yetiPose(Y.wakeTicks + st.land);
      assert.equal(p.stomp, 1, 'in full stomp as a foot lands on the road');
    }
    assert.equal(L.yetiPose(Y.wakeTicks + S[20].land).stomp, 0, 'walking normally away from the road');
  }
  let clear = Infinity;
  for (const st of L.YETI_STEPS) {
    if (st.road) continue;
    const m = L.MAIN_RIBBON.nearest(st.x, st.z),
      pl = L.PLUNGE_RIBBON.nearest(st.x, st.z);
    clear = Math.min(
      clear,
      m.distance - L.mainHalfWidth(m.u) - L.RAIL_OFFSET - Y.footRadius,
      pl.distance - L.HALF_PLUNGE - Y.footRadius - 10,
    );
  }
  assert.ok(
    clear > 0,
    'every other footstep misses the road, its rails and the Plunge by a wide margin (closest ' +
      clear.toFixed(1) +
      ' m)',
  );
  // Hazards: solid exactly while the foot is down, warned 1.5 s ahead; each lands once, and never again.
  const feet = T.hazards.filter((h) => h.id.startsWith('yeti-foot-'));
  assert.equal(feet.length, 4);
  assert.ok(
    feet.every((f) => f.wakes),
    'his feet run on his own clock',
  );
  let downs = 0;
  for (let t = 0; t < END + 600; t++) {
    for (let i = 0; i < 4; i++) {
      const d = feet[i].solidAt(t);
      assert.equal(d, L.yetiStepDown(road[i], t));
      if (d && !feet[i].solidAt(t - 1)) {
        downs++;
        assert.ok(t >= L.YETI_GO_CLOCK, 'no foot on the road before GO');
        for (let w = 1; w <= Y.warnTicks; w++)
          assert.equal(
            L.yetiStepWarning(road[i], t - w),
            w,
            'warning ' + w + ' ticks before step ' + road[i].index + ' lands',
          );
        for (let w = 0; w < road[i].plant; w++) assert.ok(feet[i].solidAt(t + w), 'foot stays down');
        assert.ok(!feet[i].solidAt(t + road[i].plant), 'foot lifts');
      }
    }
  }
  assert.equal(downs, 4, 'each road step lands once in the race');
  assert.ok(
    feet.every((f) => f.aiWarnTicks === Y.warnTicks),
    'CPUs see a foot coming as early as the warning',
  );
  // A planted foot stops a kart that drives into it; a kart beside it is untouched.
  const hit = (lateral) => {
    const st = out,
      race = soloRace();
    const k = race.karts[0];
    const p = T.sample(P(st.road.u - 30), lateral);
    k.pos.x = p.x;
    k.pos.z = p.z;
    k.pos.y = p.y;
    k.yaw = T.heading(P(st.road.u - 30));
    k.speed = 30 * S;
    k.progress = P(st.road.u - 30);
    // (his clock set to the race tick here, and the leader past the release so it never holds)
    race.wakeTick = 0;
    k.total = 2;
    while (!L.yetiStepDown(st, race.tick + 20)) race.tick++;
    race.wakeClock = race.tick;
    let impact = false;
    for (let i = 0; i < 70; i++) for (const e of stepRace(race, [GAS])) if (e.type === 'impact') impact = true;
    return impact;
  };
  assert.ok(hit(out.road.lateral), 'driving into a planted foot is a hit');
  assert.ok(!hit(out.road.lateral + (out.road.lateral > 0 ? -6 : 6)), 'the gap beside it is clear');
  // a foot as it comes down is squashed flat: held still for YETI_SQUASH.seconds, then it drives off again. A kart
  // only clipped by its edge is pushed aside as before.
  const stomped = (lateralOff) => {
    const st = out,
      race = soloRace(),
      k = race.karts[0];
    race.wakeTick = 0;
    k.total = 2;
    while (!L.yetiStepDown(st, race.tick + 4)) race.tick++;
    race.wakeClock = race.tick;
    const n = T.nearest(st.x, st.z),
      p = T.sample(n.progress, n.lateral + lateralOff);
    k.pos.x = p.x;
    k.pos.y = p.y;
    k.pos.z = p.z;
    k.yaw = T.heading(n.progress);
    k.progress = n.progress;
    const ev = [];
    for (let i = 0; i < 8; i++) for (const e of stepRace(race, [COAST])) ev.push(e.type);
    const flat = k.squashed;
    let held = 0;
    while (k.squashed > 0 && held < 600) {
      const x = k.pos.x,
        z = k.pos.z;
      stepRace(race, [GAS]);
      assert.ok(k.pos.x === x && k.pos.z === z && k.speed === 0, 'held still while squashed');
      held++;
    }
    let gone = 0;
    for (let i = 0; i < 90; i++) stepRace(race, [GAS]);
    gone = Math.hypot(k.pos.x - p.x, k.pos.z - p.z);
    return { squash: ev.includes('squash'), impact: ev.includes('impact'), flat, held, gone };
  };
  {
    const under = stomped(0);
    assert.ok(under.squash && under.flat > 0, 'a foot coming down right on a kart squashes it');
    assert.ok(
      Math.abs(under.held - (L.YETI_SQUASH.seconds * 60 - (8 - 4))) <= 2,
      'it stays squashed for ' + L.YETI_SQUASH.seconds + ' s (held ' + under.held + ' ticks)',
    );
    assert.ok(under.gone > 3, 'then it drives off (' + under.gone.toFixed(1) + ' m in 1.5 s)');
    const edge = stomped(Y.footRadius + 0.9);
    assert.ok(!edge.squash && edge.impact, 'a kart under the edge of the foot is pushed aside, not squashed');
    assert.ok(L.YETI_SQUASH.seconds > 2, 'squashed costs far more than a bump');
  }
  // while it swings over the road between two prints, and it moves smoothly along its swing.
  {
    const swings = T.hazards.filter((h) => h.id.startsWith('yeti-swing-'));
    assert.equal(swings.length, 2, 'one for each foot');
    let windows = 0;
    const first = [];
    for (const [i, side] of [
      [0, 1],
      [1, -1],
    ]) {
      let last = null;
      for (let t = 0; t < END + 600; t++) {
        const f = L.yetiSwingFoot(side, t);
        // solid while it swings across, squashing (not pushing) as it comes down
        assert.equal(swings[i].solidAt(t), f !== null && !f.down);
        assert.equal(swings[i].squashAt(t), f?.down === true);
        if (f) {
          if (!last) {
            windows++;
            if (!first[i]) first[i] = t;
          } else assert.ok(Math.hypot(f.x - last.x, f.z - last.z) < 1, 'the foot moves smoothly (tick ' + t + ')');
          const n = L.MAIN_RIBBON.nearest(f.x, f.z);
          assert.ok(n.distance < L.mainHalfWidth(n.u) + L.RAIL_OFFSET + Y.footRadius + 1e-9, 'only over the road');
          assert.ok(f.x === swings[i].positionAt(t).x && f.z === swings[i].positionAt(t).z);
        }
        last = f;
      }
    }
    assert.ok(
      windows >= road.length,
      'every foot that lands on the road swings over it first (' + windows + ' swings over the road)',
    );
    // A kart sitting in the swinging foot's way is hit by it in mid-air; one where it is coming down is squashed.
    const sitAt = (pick) => {
      const t0 = first[0],
        race = soloRace(),
        k = race.karts[0];
      race.wakeTick = 0;
      k.total = 2;
      race.tick = t0;
      race.wakeClock = t0;
      const path = [];
      for (let w = t0; L.yetiSwingFoot(1, w); w++) path.push(L.yetiSwingFoot(1, w));
      const at = pick(path),
        n = T.nearest(at.x, at.z),
        p = T.sample(n.progress, n.lateral);
      k.pos.x = p.x;
      k.pos.y = p.y;
      k.pos.z = p.z;
      k.yaw = T.heading(n.progress);
      k.progress = n.progress;
      const ev = new Set();
      for (let i = 0; i < 120; i++) for (const e of stepRace(race, [COAST])) ev.add(e.type);
      return ev;
    };
    const across = sitAt((path) => {
      const a = path.filter((f) => !f.down);
      return a[a.length >> 1];
    });
    assert.ok(across.has('impact'), 'a foot swinging across the road hits a kart in its way');
    const down = sitAt((path) => path[path.length - 1]);
    assert.ok(down.has('squash'), 'a foot coming down on a kart squashes it');
  }
  // and slows karts, for the rest of the race.
  {
    const st = L.YETI_ROAD_STEPS[0],
      c = st.road,
      made = L.yetiPrintTick(st),
      p = T.nearest(st.x, st.z).progress;
    // (`made` is on his clock; the race tick alone never dents the road)
    assert.equal(T.surfaceHeightAt(st.x, st.z, p, 0), c.y, 'no print without his clock');
    assert.equal(T.surfaceHeightAt(st.x, st.z, p, made + 9999, -1), c.y, 'no print while he sleeps');
    assert.equal(T.surfaceHeightAt(st.x, st.z, p, 0, made - 1), c.y, 'no print before the foot lands');
    assert.equal(T.surfaceHeightAt(st.x, st.z, p, 0, L.YETI_GO_CLOCK), c.y, 'no print at GO');
    assert.ok(
      Math.abs(c.y - T.surfaceHeightAt(st.x, st.z, p, 0, made) - L.YETI_PRINT.depth) < 1e-9,
      'the print is a dent once made',
    );
    assert.ok(
      Math.abs(c.y - T.surfaceHeightAt(st.x, st.z, p, 0, made + 60 * 600) - L.YETI_PRINT.depth) < 1e-9,
      'and it stays',
    );
    const zone = (t) => surfaceZoneAt(T, 0, p, c.lateral, 5, t);
    assert.equal(surfaceZoneAt(T, 0, p, c.lateral, made + 9999)?.kind, undefined, 'no bump without his clock');
    assert.equal(zone(made - 1)?.kind, undefined, 'no bump before the print is made');
    assert.equal(zone(made)?.kind, 'yeti-print', 'the dent slows karts once made');
    // A kart driving through the made print dips into it and comes out slower than through the bare road.
    const through = (dent) => {
      const race = soloRace(),
        k = race.karts[0],
        at = T.sample(P(c.u - 30), c.lateral);
      k.pos.x = at.x;
      k.pos.y = at.y;
      k.pos.z = at.z;
      k.yaw = T.heading(P(c.u - 30));
      k.progress = P(c.u - 30);
      k.speed = 28 * S;
      // after the foot has lifted again (a planted foot is a solid hit, tested above); the bare run before he wakes
      const t0 = made + st.plant + 5;
      race.tick = t0;
      race.wakeTick = dent ? 0 : -1;
      race.wakeClock = dent ? t0 : -1;
      let low = Infinity,
        out = null;
      for (let i = 0; i < 70; i++) {
        // hold the print's lateral round Chalet Row's bend
        const lat = T.nearest(k.pos.x, k.pos.z, k.progress).lateral;
        stepRace(race, [{ ...GAS, steer: Math.max(-1, Math.min(1, (lat - c.lateral) * 0.8)) }]);
        low = Math.min(low, k.pos.y - elev(k.progress * LEN));
        if (out === null && k.progress * LEN > L.yetiPrintBounds(st).u1) out = k.speed; // leaving the print
      }
      return { speed: out, low };
    };
    const bare = through(false),
      bump = through(true);
    assert.ok(bump.low < -0.25 && bare.low > -0.01, 'the kart dips into the dent (' + bump.low.toFixed(2) + ' m)');
    assert.ok(
      bump.speed < bare.speed - 3,
      'the dent costs speed (' + bare.speed.toFixed(1) + ' vs ' + bump.speed.toFixed(1) + ')',
    );
  }
  // Road rework: three hops, the ridge and the Schuss.
  assert.equal(L.ROLLERS.length, 3);
  for (const r of L.ROLLERS) assert.ok(r.rise <= 1.2 && r.length >= 8, 'hops are small');
  assert.ok(Math.abs(elev(M.ridge) - L.RIDGE_TOP) < 0.2, 'the ridge crests ' + L.RIDGE_TOP + ' m above the village');
  for (let u = LEN - 78; u < LEN; u += 2)
    assert.equal(elev(u), 0, 'the last 78 m before the line are flat (start grid)');
  // In a race: awake at GO; his clock runs a tick a tick except while he waits for the leader beside the bend, and
  // both crossings meet karts: the pack on lap 1, the leader of lap 2.
  var crossings = [];
  // CPUs are Hard only since 2026-11-23; the second run is a 5x race (a slower pack meets him on his own clock too).
  for (const [difficulty, pace] of [
    ['hard', undefined],
    ['hard 5x', 1.2],
  ]) {
    const race = createRace({ seed: 5, track: T, kartIds: KART_IDS, drivers: ALL_AI, laps: 3, pace });
    assert.equal(race.wakeTick, 0, 'awake from GO');
    assert.equal(wakeClock(race), L.YETI_GO_CLOCK);
    let prev = race.wakeClock,
      heldFrom = -1,
      released = -1,
      wakes = 0;
    const arrive = [race.karts.map(() => -1), race.karts.map(() => -1)],
      down = [[], []];
    while (!race.finished && race.tick < 60 * 60 * 8) {
      for (const e of stepRace(race)) if (e.type === 'wake') wakes++;
      const c = race.wakeClock;
      assert.ok(c === prev + 1 || c === prev, 'his clock runs a tick a tick, or stands still');
      if (c === prev) {
        if (heldFrom < 0) heldFrom = race.tick;
        assert.equal(c, L.YETI_HOLD_CLOCK, 'it only stands still while he waits beside the bend');
        assert.ok(L.yetiPose(c).at === 'wait', '...at the wait spot');
        assert.ok(
          Math.max(...race.karts.map((k) => k.total)) < L.YETI_RELEASE,
          '...until the leader reaches the release line',
        );
      } else if (heldFrom >= 0 && released < 0) released = race.tick;
      prev = c;
      road.forEach((st, i) => {
        if (L.yetiStepDown(st, c) && !L.yetiStepDown(st, c - 1)) down[st.walk].push(race.tick);
      });
      race.karts.forEach((k, i) => {
        const lap = Math.floor(k.total),
          u = (k.total - lap) * LEN;
        for (const w of [0, 1]) {
          const st = road[2 * w];
          if (lap === w && u >= st.road.u && arrive[w][i] < 0) arrive[w][i] = race.tick;
        }
      });
    }
    assert.ok(race.finished, difficulty + ': the race finishes');
    assert.equal(wakes, 0, 'no wake event: he is up from the start');
    assert.ok(
      heldFrom > 0 && released > heldFrom,
      difficulty +
        ': he waits (' +
        (heldFrom / 60).toFixed(0) +
        ' s) and is sent back out (' +
        (released / 60).toFixed(0) +
        ' s)',
    );
    const p = L.yetiPose(race.wakeClock);
    assert.ok(p.at === 'gate', 'he ends the race home at the Gate Spot');
    for (const w of [0, 1]) {
      const [a, b] = down[w],
        plant = Y.stompPlantTicks;
      assert.equal(down[w].length, 2, 'two feet come down each way');
      // the karts that pass while a foot is planted on the road there (or within half a second of its landing)
      const met = arrive[w].filter((t) => t >= a - 30 && t < b + plant).length;
      crossings.push(difficulty + ' ' + (w ? 'out' : 'in') + ' ' + met + '/6');
      assert.ok(
        met >= (w === 0 ? 4 : 1),
        difficulty +
          ': crossing ' +
          (w ? 'out (lap 2)' : 'in (lap 1)') +
          ' meets karts (' +
          met +
          ' of 6 pass while he is on the road)',
      );
    }
  }
  console.log(
    'PASS: the Yeti gets up during the countdown, stomps in across Chalet Row as the pack arrives and back out in front of the lap-2 leader (karts met: ' +
      crossings.join(', ') +
      '), then dances at the Gate Spot; 4 warned footsteps that dent the road, squash a kart right under them and hit while they swing over it; 3 hops, the ridge and the Schuss',
  );
}

// ------------------------------------------------------------ helpers
function soloRace(laps = 3, track = T) {
  return createRace({ seed: 3, track, kartIds: KART_IDS.slice(0, 1), drivers: ['human'], laps });
}
function placeKart(race, k, u, lat, speed, route = 0) {
  const geo = geometryFor(race.track, route),
    p = geo.sample(P(u), lat);
  k.pos.x = p.x;
  k.pos.y = p.y;
  k.pos.z = p.z;
  k.yaw = geo.heading(P(u));
  k.vel.x = Math.sin(k.yaw) * speed;
  k.vel.z = Math.cos(k.yaw) * speed;
  k.speed = speed;
  k.progress = P(u);
  k.total = 1 + P(u);
  k.checkpoint = 4 + Math.floor(P(u) * 4);
  k.route = route;
}
/** Ticks a kart takes to drive from u0 to u1 holding the inputs. */
function timeFrom(u0, u1, { lat = 0, speed = 45, inputs = GAS, route = 0, storm = false, ai = false } = {}) {
  const race = soloRace(),
    k = race.karts[0];
  race.stormTick = storm ? 0 : -1;
  placeKart(race, k, u0, lat, speed, route);
  if (ai) {
    k.driver = 'ai';
    k.plan = route;
    race.difficulty = 'hard';
  }
  for (let t = 0; t < 60 * 30; t++) {
    stepRace(race, { 0: inputs });
    if (k.progress * LEN >= u1 && k.progress * LEN < u1 + 50) return t + 1;
  }
  return Infinity;
}

// ------------------------------------------------------------ new sim features
{
  // Slope physics: the same coast is faster downhill (the Plunge's drop) than on the flat (the run-out).
  const coast = (u, route) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, u, 0, 40, route);
    for (let t = 0; t < 60; t++) stepRace(race, { 0: COAST });
    return k.speed;
  };
  const dropU = L.PLUNGE_START_U + (L.PLUNGE_LANDING + 30) / L.PLUNGE_RATIO,
    flatU = L.PLUNGE_START_U + (L.PLUNGE_LANDING + L.PLUNGE_DROP_LEN + 20) / L.PLUNGE_RATIO;
  const down = coast(dropU, 1),
    flat = coast(flatU, 1);
  assert.ok(
    down > flat + 5,
    'coasting down the Plunge gains speed (' + down.toFixed(1) + ' vs ' + flat.toFixed(1) + ' m/s)',
  );
  // Other tracks have no slope physics: identical to before.
  assert.equal(FIFTYFUN_TRACK.slope, undefined);
  assert.equal(OVAL_TRACK.slope, undefined);
  // The conveyor carries even a stopped kart up the tower; its rough edges push less than the belt's centre.
  const carried = (lat) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, M.conveyor + 20, lat, 0);
    const y0 = k.pos.y;
    for (let t = 0; t < 120; t++) stepRace(race, { 0: COAST });
    return k.pos.y - y0;
  };
  const centre = carried(0),
    edge = carried(5.8);
  assert.ok(
    centre > 2 && edge > 0 && edge < centre * 0.7,
    'conveyor carries a stopped kart up (' + centre.toFixed(1) + ' m in 2 s, edge ' + edge.toFixed(1) + ' m)',
  );
  // Driving up it under power is quicker still, and the belt never pushes beyond the summit.
  assert.equal(surfaceZoneAt(T, 0, P(M.summit + 5), 0), null, 'no belt on the summit');
  // Storm switch: breaks the tick the leader starts the final lap; a 1-lap race starts stormy; no storm on other tracks.
  {
    const race = createRace({ seed: 4, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty: 'hard', laps: 2 });
    let broke = -1;
    while (!race.finished && race.tick < 60 * 60 * 5) {
      for (const e of stepRace(race)) if (e.type === 'storm') broke = race.tick;
      if (broke < 0)
        assert.ok(
          race.karts.every((k) => k.total < 1),
          'no storm before the final lap',
        );
      if (broke === race.tick)
        assert.ok(
          race.karts.some((k) => k.total >= 1),
          'storm breaks as the leader starts the last lap',
        );
    }
    assert.ok(broke > 0 && race.stormTick === broke, 'storm broke once and stays (' + broke + ')');
    assert.ok(stormActive(createRace({ seed: 1, track: T, kartIds: KART_IDS, laps: 1 })), '1-lap race starts stormy');
    const ff = createRace({ seed: 1, track: FIFTYFUN_TRACK, kartIds: KART_IDS, laps: 1 });
    for (let t = 0; t < 600; t++) stepRace(ff);
    assert.equal(ff.stormTick, -1, 'no storm on tracks without one');
  }
  // The storm speeds up the flume by 0.3-0.5 s per run, the same whichever route you came down.
  const run = (route, storm) =>
    timeFrom(L.MERGE_U - 25, M.lip - 6, {
      lat: route === 1 ? 0 : L.PLUNGE_MERGE_LATERAL,
      route,
      storm,
      speed: 48,
      ai: true,
    });
  const gainMain = (run(0, false) - run(0, true)) / 60,
    gainPlunge = (run(1, false) - run(1, true)) / 60;
  assert.ok(gainMain >= 0.3 && gainMain <= 0.5, 'storm flume gain ' + gainMain.toFixed(2) + ' s');
  assert.ok(
    Math.abs(gainMain - gainPlunge) <= 0.05,
    'same storm gain on both routes (' + gainMain.toFixed(2) + ' / ' + gainPlunge.toFixed(2) + ' s)',
  );
  console.log(
    'PASS: slope physics (' +
      down.toFixed(0) +
      ' vs ' +
      flat.toFixed(0) +
      ' m/s), conveyor carries karts, storm breaks on the last lap, storm flume gain ' +
      gainMain.toFixed(2) +
      ' s on both routes',
  );
}

// ------------------------------------------------------------ surfaces and hazards bite in the sim
{
  // Ghost Wave: slides you only while it is there.
  const z = T.surfaceZones.find((s) => s.kind === 'wave');
  const tWave = L.WAVE_WARN_TICKS + 30,
    front = L.waveFront(tWave);
  assert.equal(surfaceZoneAt(T, 0, P(front), 0, tWave), z, 'wave zone at its front');
  assert.equal(surfaceZoneAt(T, 0, P(front), 0, 5), null, 'no wave while the pool is dry');
  assert.equal(surfaceZoneAt(T, 0, P(front + L.WAVE_THICKNESS), 0, tWave), null, 'wave is a thin sheet');
  // Geysers hit only while erupting.
  const g = L.GEYSERS[0];
  const geyser = (tick) => {
    const race = soloRace(),
      k = race.karts[0];
    race.tick = tick;
    placeKart(race, k, g.u - 14, L.geyserLateral(g, tick), 25);
    let hit = false;
    for (let t = 0; t < 50; t++) for (const e of stepRace(race, { 0: GAS })) if (e.type === 'impact') hit = true;
    return hit;
  };
  const eruptAt =
    (((L.GEYSER_FALL_TICKS - g.phase) % L.GEYSER_PERIOD_TICKS) + L.GEYSER_PERIOD_TICKS) % L.GEYSER_PERIOD_TICKS;
  assert.ok(geyser(eruptAt), 'an erupting geyser hits');
  assert.ok(!geyser(eruptAt + L.GEYSER_ON_TICKS + 5), 'an idle geyser does not');
  // ...and only the icicle that fell: a kart's width to the side of it is clear.
  {
    const lat = L.geyserLateral(g, eruptAt),
      beside = lat + (lat > 0 ? -1 : 1) * (L.GEYSER_RADIUS + 2.3);
    const race = soloRace(),
      k = race.karts[0];
    race.tick = eruptAt;
    placeKart(race, k, g.u - 14, beside, 25);
    // (only as far as this arch: the next one's icicle is its own business)
    let hit = false;
    for (let t = 0; t < 50 && k.progress * LEN < g.u + 4; t++)
      for (const e of stepRace(race, { 0: GAS })) if (e.type === 'impact') hit = true;
    assert.ok(k.progress * LEN >= g.u + 4 && !hit, 'the lane beside a fallen icicle is clear');
  }
  // before the start gate. Each is on one side of the road (the rest is grippy), inside the rails, and clear of the
  // hop and the item row. Turning on one, a kart slides wide.
  {
    assert.ok(L.ICE_STRIPS.length >= 5, 'several strips');
    const zones = T.surfaceZones.filter((z) => z.kind === 'ice');
    assert.equal(zones.length, L.ICE_STRIPS.length);
    for (const z of L.ICE_STRIPS) {
      assert.ok(z.u0 >= M.lot && z.u1 <= M.finalRun, z.id + " is in Snowcat Ridge's weaves or the Schuss");
      assert.ok(z.u1 - z.u0 >= 25, z.id + ' runs with the road (' + (z.u1 - z.u0) + ' m long)');
      assert.ok(
        z.lateralMax - z.lateralMin <= 8.5,
        z.id + ' is a strip on one side of the road (' + (z.lateralMax - z.lateralMin).toFixed(1) + ' m at its widest)',
      );
      // a natural outline: it bulges and pinches, its middle wanders, its ends taper to tips
      {
        const w = [],
          c = [];
        for (let u = z.u0 + 0.5; u < z.u1; u += 0.5) {
          const b = z.band(u);
          w.push(b.max - b.min);
          c.push((b.max + b.min) / 2);
        }
        const mid = w.slice(Math.floor(w.length * 0.3), Math.ceil(w.length * 0.7));
        assert.ok(Math.max(...mid) - Math.min(...mid) > 1, z.id + ' bulges and pinches');
        assert.ok(Math.max(...c) - Math.min(...c) > 0.6, z.id + ' wanders');
        assert.ok(w[0] < Math.max(...w) * 0.4 && w[w.length - 1] < Math.max(...w) * 0.4, z.id + ' tapers to tips');
        assert.equal(z.band(z.u0 - 1), null);
        assert.equal(z.band(z.u1 + 1), null);
        const u = z.u0 + (z.u1 - z.u0) * 0.5,
          b = z.band(u);
        assert.equal(
          surfaceZoneAt(T, 0, P(u), b.max + 0.3)?.kind,
          undefined,
          z.id + ': just outside its outline is grippy snow',
        );
        assert.equal(surfaceZoneAt(T, 0, P(u), b.max - 0.3)?.kind, 'ice', z.id + ': just inside it is ice');
      }
      assert.ok(z.lateralMin * z.lateralMax > 0, z.id + ' keeps to one side of the road');
      assert.ok(
        Math.max(Math.abs(z.lateralMin), Math.abs(z.lateralMax)) <= L.HALF_PLAZA - 0.8 + 1e-9,
        z.id + ' is on the road, clear of the edge strip',
      );
      for (const r of L.ROLLERS)
        assert.ok(z.u1 < r.u0 - 10 || z.u0 > r.u0 + r.length + 10, z.id + ' is clear of the ' + r.id + ' hop');
      for (const row of T.itemRows)
        assert.ok(row.progress * LEN < z.u0 - 15 || row.progress * LEN > z.u1 + 15, z.id + ' is clear of the item row');
      const mid = (z.u0 + z.u1) / 2,
        bm = z.band(mid),
        lat = (bm.min + bm.max) / 2;
      assert.equal(surfaceZoneAt(T, 0, P(mid), lat)?.gripFactor, L.ICE_GRIP, z.id + ' is slippery');
      assert.equal(surfaceZoneAt(T, 0, P(mid), -lat), null, '...and the other side of the road is not');
    }
    // Turning on the ice: a kart on the ribbon at bend speed, steering into the bend, is carried wide (its path lags
    // its nose) well beyond where the same kart ends up on grippy road.
    const run = (onIce) => {
      const z = L.ICE_STRIPS[3],
        u0 = z.u0 + 8,
        lat = z.band(u0).max - 1,
        race = soloRace(),
        k = race.karts[0]; // (on the inside line, the apex)
      if (!onIce) race.track = { ...T, surfaceZones: T.surfaceZones.filter((q) => q.kind !== 'ice') };
      placeKart(race, k, u0, lat, 26 * S);
      let slick = false;
      for (let t = 0; t < 50; t++)
        for (const e of stepRace(race, { 0: { ...GAS, steer: -0.7 } })) if (e.type === 'slick') slick = true;
      return { slick, lat: T.nearest(k.pos.x, k.pos.z, k.progress).lateral };
    };
    const ice = run(true),
      dry = run(false);
    assert.ok(ice.slick && !dry.slick, 'only the ice is slippery');
    assert.ok(
      dry.lat - ice.lat > 1.5,
      'turning on the ice slides you wide (' + (dry.lat - ice.lat).toFixed(1) + ' m wider than on snow in 0.8 s)',
    );
    var iceWide = dry.lat - ice.lat;
  }
  assert.equal(2 * L.HALF_PLUNGE, 5.5, 'the Ski Jump is 5.5 m wide');
  assert.equal(L.KICKER_WIDTH, 2 * L.HALF_PLUNGE, 'its kicker is as wide');
  console.log(
    'PASS: Ghost Wave slides only while it runs, icicles hit only while they stand in the road, ice strips slide you wide (' +
      iceWide.toFixed(1) +
      ' m) on one side of each bend, the Ski Jump is 5.5 m',
  );
}

// ------------------------------------------------------------ jumps
{
  // The kicker launches fast karts onto the Plunge; slow karts and karts beside it stay on the Summit Deck.
  const kick = (speed, lat, inputs = GAS) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, M.summitExit, lat, speed);
    let landedOn = null;
    for (let t = 0; t < 60 * 3; t++) {
      const air = k.airborne;
      stepRace(race, { 0: inputs });
      if (air && !k.airborne && landedOn === null) landedOn = k.route;
    }
    return { landedOn, route: k.route };
  };
  assert.equal(kick(32 * S, L.KICKER_LATERAL).landedOn, 1, 'fast kart off the kicker lands on the Plunge');
  assert.equal(kick(32 * S, -4).route, 0, 'kart beside the kicker takes the Twister');
  // along the slide instead of dropping back to the deck.
  {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, M.summitExit, L.KICKER_LATERAL, 7 * S);
    let onPlunge = false;
    for (let t = 0; t < 60 * 6 && !onPlunge; t++) {
      stepRace(race, { 0: GAS });
      if (k.route === 1 && k.progress * LEN > L.PLUNGE_START_U + 10) onPlunge = true;
    }
    assert.ok(onPlunge, 'slow kart up the kicker rolls on along the Plunge');
  }
  // Flume lip: lands on the flat pool floor, at normal speed and at storm speed with the lip pad.
  const lip = (storm, lat) => {
    const race = soloRace(),
      k = race.karts[0];
    race.stormTick = storm ? 0 : -1;
    placeKart(race, k, M.lip - 40, lat, 34 * S);
    let land = null;
    for (let t = 0; t < 60 * 3; t++) {
      const air = k.airborne;
      stepRace(race, { 0: GAS });
      if (air && !k.airborne && land === null) land = k.progress * LEN;
    }
    return land;
  };
  const floorFrom = M.lip + 8,
    floorTo = M.beach;
  const plain = lip(false, -4),
    stormPad = lip(true, 5);
  assert.ok(
    plain > floorFrom + 5 && plain < floorTo - 20,
    'lip jump lands on the pool floor (u+' + (plain - M.lip).toFixed(0) + ')',
  );
  assert.ok(
    stormPad > plain && stormPad < floorTo - 10,
    'storm speed + lip pad lands further, still on the floor (u+' + (stormPad - M.lip).toFixed(0) + ')',
  );
  assert.ok(stormPad > L.WAVE_FROM, 'the lip pad jump lands past the Ghost Wave start line');
  // Gap jump: cleared at normal speed with no boost; the pad gives a longer, safe landing.
  const gap = (speed, lat) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, M.gapRamp - 8, lat, speed);
    let land = null;
    for (let t = 0; t < 60 * 3; t++) {
      const air = k.airborne;
      stepRace(race, { 0: GAS });
      if (air && !k.airborne && land === null) land = k.progress * LEN;
    }
    return land;
  };
  const plainGap = gap(30 * S, 0);
  assert.ok(
    plainGap >= M.gap + L.GAP_LEN - 2,
    'Gap jump clears at normal speed with no boost (lands u+' + (plainGap - M.gap).toFixed(0) + ')',
  );
  const padGap = (() => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, M.gapRamp - 40, 0, 34 * S);
    let land = null;
    for (let t = 0; t < 60 * 4; t++) {
      const air = k.airborne;
      stepRace(race, { 0: GAS });
      if (air && !k.airborne && land === null) land = k.progress * LEN;
    }
    return land;
  })();
  assert.ok(
    padGap > plainGap && padGap < M.gapLand + 60,
    'boosted kart lands further, still on the road (u+' + (padGap - M.gap).toFixed(0) + ')',
  );
  console.log(
    'PASS: kicker onto the Plunge, lip jump lands on the pool floor (storm + pad u+' +
      (stormPad - M.lip).toFixed(0) +
      '), Gap jump clears without boost',
  );
}

// ------------------------------------------------------------ a Plunge fall costs about 2.5-3 s
{
  const costs = [];
  for (const du of [80, 250, 330]) {
    const ride = (push) => {
      const race = soloRace(),
        k = race.karts[0];
      k.driver = 'ai';
      k.plan = 1;
      placeKart(race, k, L.PLUNGE_START_U + 20, 0, 45, 1);
      let pushed = false,
        fell = false,
        respawned = false;
      for (let t = 0; t < 60 * 30; t++) {
        if (push && !pushed && k.route === 1 && k.progress * LEN > L.PLUNGE_START_U + du) {
          k.yaw += 1.2;
          k.vel.x = Math.sin(k.yaw) * k.speed;
          k.vel.z = Math.cos(k.yaw) * k.speed;
          pushed = true;
        }
        for (const e of stepRace(race)) {
          if (e.type === 'fall') fell = true;
          if (e.type === 'respawn') {
            respawned = true;
            assert.equal(k.route, 1, 'caught back onto the Plunge');
          }
        }
        if (k.route === 0 && k.progress * LEN > L.MERGE_END_U + 30) return { t: t / 60, fell, respawned };
      }
      return { t: Infinity, fell, respawned };
    };
    const clean = ride(false),
      f = ride(true);
    assert.ok(!clean.fell, 'clean run stays on');
    assert.ok(f.fell && f.respawned, 'pushed kart falls and is caught at ' + du + ' m');
    costs.push(f.t - clean.t);
  }
  for (const c of costs) assert.ok(c > 2.2 && c < 3.3, 'fall costs about 2.5-3 s (' + c.toFixed(2) + ' s)');
  console.log('PASS: a Plunge fall is caught and costs ' + costs.map((c) => c.toFixed(1)).join(' / ') + ' s');
}

// ------------------------------------------------------------ the kicker's sides, and falls off the top of the slide
// Owner, 2026-12-02: "making the falls on snofi better and consistent, going up that ramp is hard and resets act
// strange around that area."
{
  // The kicker from the side. The line out of the hairpin meets it from the right, part-way up; on the bank a kart
  // rides up, where the sheer side lifted it a metre in one tick.
  const climb = (u, lat, yawOff, speed) => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, u, lat, speed);
    k.yaw += yawOff;
    k.vel.x = Math.sin(k.yaw) * speed;
    k.vel.z = Math.cos(k.yaw) * speed;
    let step = 0,
      drops = 0,
      y = k.pos.y,
      onSlide = false;
    for (let t = 0; t < 60 * 3; t++) {
      const wasDown = !k.airborne;
      stepRace(race, { 0: GAS });
      if (wasDown && !k.airborne && k.respawn <= 0) step = Math.max(step, k.pos.y - y);
      // dropping off the ramp before its lip: what a kart did along the left rail, on the ramp one tick and off the next
      if (wasDown && k.airborne && k.route === 0 && k.progress * LEN < L.KICKER_LIP - 0.5) drops++;
      y = k.pos.y;
      if (k.route === 1 && !k.airborne) onSlide = true;
    }
    return { step, drops, onSlide };
  };
  // which way is left: the yaw change that carries a kart toward larger laterals
  const left = (() => {
    const race = soloRace(),
      k = race.karts[0];
    placeKart(race, k, L.KICKER_START - 2, 0, 20 * S);
    k.yaw += 0.3;
    k.vel.x = Math.sin(k.yaw) * k.speed;
    k.vel.z = Math.cos(k.yaw) * k.speed;
    for (let t = 0; t < 6; t++) stepRace(race, { 0: COAST });
    return geometryFor(T, 0).nearest(k.pos.x, k.pos.z, k.progress).lateral > 0 ? 1 : -1;
  })();
  const edge = L.KICKER_LATERAL - L.KICKER_WIDTH / 2;
  for (const [speed, deg] of [
    [22, 9],
    [30, 9],
    [34, 14],
  ]) {
    const side = climb(L.KICKER_START - 2, edge - 3, (left * deg * Math.PI) / 180, speed * S);
    assert.ok(
      side.step < 0.3,
      `from the right at ${speed}: rides up the bank (largest rise in a tick ${side.step.toFixed(2)} m)`,
    );
  }
  // Crossing the bank onto the ramp itself (as the CPUs' line does): up it and onto the Ski Jump.
  const across = climb(L.KICKER_START - 2, edge - 1.5, (left * 12 * Math.PI) / 180, 26 * S);
  assert.ok(across.step < 0.3 && across.onSlide, 'across the bank, up the ramp and onto the Ski Jump');
  // Hard against the left rail the whole way up: on the ramp throughout.
  const rail = climb(L.KICKER_START - 6, L.KICKER_LATERAL + 2, (left * 8 * Math.PI) / 180, 24 * S);
  assert.equal(rail.drops, 0, 'along the left rail a kart stays on the kicker');
  assert.ok(
    rail.step < 0.3 && rail.onSlide,
    `and climbs it onto the Ski Jump (largest rise in a tick ${rail.step.toFixed(2)} m, on the slide: ${rail.onSlide})`,
  );

  // Off the top of the slide, where it runs 1.6 m over the Summit Deck.
  const slip = (du, sign) => {
    const race = soloRace(),
      k = race.karts[0],
      main = geometryFor(T, 0);
    placeKart(race, k, L.PLUNGE_START_U + du, 0, 16 * S, 1);
    k.yaw += sign * 0.5;
    k.vel.x = Math.sin(k.yaw) * k.speed;
    k.vel.z = Math.cos(k.yaw) * k.speed;
    const out = {
      fell: false,
      respawned: false,
      sunk: 0,
      route: 1,
      backTo: null,
      held: 0,
      releasedAt: null,
      fellAt: 0,
    };
    for (let t = 0; t < 60 * 5; t++) {
      for (const e of stepRace(race, { 0: COAST })) {
        if (e.type === 'fall') {
          out.fell = true;
          out.fellAt = k.progress * LEN;
        }
        if (e.type === 'respawn') {
          out.respawned = true;
          out.backTo = k.progress * LEN;
        }
      }
      if (out.respawned && k.respawn > 0) out.held++;
      if (out.respawned && k.respawn <= 0 && out.releasedAt === null) out.releasedAt = k.speed;
      if (out.fell && !out.respawned) {
        const loc = main.nearest(k.pos.x, k.pos.z, k.progress);
        if (loc.distance <= main.halfWidthAt(loc.progress))
          out.sunk = Math.max(out.sunk, T.surfaceHeightAt(k.pos.x, k.pos.z, loc.progress) - k.pos.y);
      }
    }
    out.route = k.route;
    return out;
  };
  for (const du of [6, 14, 20]) {
    const right = slip(du, -left);
    assert.ok(right.fell && !right.respawned, `off the right edge ${du} m in: no reset`);
    assert.equal(right.route, 0, 'the kart lands on the road below and races on down the Corkscrew');
    assert.ok(right.sunk < 0.3, `and never sinks into that road (${right.sunk.toFixed(2)} m)`);
  }
  // Off the left edge there is no road: caught, and set back on the slide (never before its start).
  const over = slip(20, left);
  assert.ok(over.fell && over.respawned && over.route === 1, 'off the left edge: set back on the Ski Jump');
  assert.ok(over.backTo >= L.PLUNGE_START_U, 'not before its start');
  // Past the fork the slide has left the road behind: off either edge a kart is set back, and none passes through
  // the road on its way down.
  for (const sign of [left, -left]) {
    const past = slip(34, sign);
    assert.ok(past.fell && past.respawned && past.route === 1, 'past the fork: set back on the Ski Jump');
    assert.ok(past.sunk < 0.3, `without sinking into the road (${past.sunk.toFixed(2)} m)`);
  }

  // Further down, where the slide is tall: put back 10 m behind, held a second, let go slowly.
  const tall = slip(250, left),
    c = PLUNGE.respawnAtFall;
  assert.ok(tall.fell && tall.respawned && tall.route === 1);
  // The backoff counts from where the kart was caught, a few metres on from where it left the edge.
  assert.ok(
    tall.fellAt - tall.backTo > 0 && tall.fellAt - tall.backTo <= c.backoff + 1,
    `put back ${(tall.fellAt - tall.backTo).toFixed(0)} m behind where it left the slide`,
  );
  assert.ok(Math.abs(tall.held / 60 - c.seconds) < 0.05, 'held ' + (tall.held / 60).toFixed(2) + ' s');
  assert.ok(tall.releasedAt <= c.speed + 1 * S, 'let go at ' + (tall.releasedAt / S).toFixed(1));
  console.log(
    'PASS: a kart rides up the bank on the kicker and holds the ramp along its rail; off the low top of the Ski Jump it lands on the road below; further down it is put back ' +
      c.backoff +
      ' m behind, held ' +
      c.seconds +
      ' s',
  );
}

// ------------------------------------------------------------ CPU races: everyone finishes, pace, fork balance
{
  const A = M.summit,
    B = L.MERGE_END_U + 10;
  const results = {};
  // CPUs are Hard only since 2026-11-23.
  for (const difficulty of ['hard']) {
    const laps = [],
      split = { high: [], low: [] };
    let falls = 0,
      highRuns = 0;
    // (Eight races: falls off the Ski Jump are rare, about 1 run in 20, and four races can have none)
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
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
            u = (k.total - lap) * LEN;
          if (lap > s.lap) {
            if (s.lap > 0) laps.push((race.tick - s.lapTick) / 60);
            s.lapTick = race.tick;
            s.lap = lap;
          }
          if (s.a === null && u >= A && u < B && lap >= 0) s.a = { tick: race.tick, lap };
          if (s.a && (lap > s.a.lap || u >= B)) {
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
      assert.ok(race.stormTick > 0, difficulty + ' seed ' + seed + ': the storm broke');
      assert.ok(
        race.wakeTick === 0 && L.yetiPose(race.wakeClock).at === 'gate',
        difficulty + ' seed ' + seed + ': the Yeti is home at the Gate Spot at the end',
      );
    }
    results[difficulty] = {
      lap: median(laps),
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
    hard.highN >= 30 && hard.lowN >= 30,
    'Hard CPUs use both routes (Plunge ' + hard.highN + ', Twister ' + hard.lowN + ')',
  );
  // (Hard CPUs used to fall now and then; on the 5.5 m Ski Jump they hold its middle exactly and seldom do. The risk
  // is for players: a 5.5 m deck with no rails.)
  assert.ok(hard.falls <= hard.highRuns * 0.15, '...but rarely (' + hard.falls + ' in ' + hard.highRuns + ')');
  assert.ok(hard.lap > 76 && hard.lap < 84, 'Hard CPU lap ' + hard.lap.toFixed(1) + ' s');
  const diff = hard.low - hard.high;
  assert.ok(diff >= 0 && diff <= 0.35, 'clean Plunge a little faster than the Twister : ' + diff.toFixed(2) + ' s');
  console.log(
    `PASS: 12 six-CPU races finish; lap Hard ${hard.lap.toFixed(1)} s; clean Plunge ${diff.toFixed(2)} s faster than the Twister (${hard.highRuns} Plunge runs, ${hard.falls} falls)`,
  );
}

// ------------------------------------------------------------ determinism + snapshot through the fork and the storm
{
  const run = (split) => {
    let race = createRace({ seed: 9, track: T, kartIds: KART_IDS, drivers: ALL_AI, difficulty: 'hard', laps: 2 });
    for (let t = 0; t < 60 * 110; t++) {
      if (t === split) race = deserializeRace(JSON.parse(JSON.stringify(serializeRace(race))), T);
      stepRace(race);
    }
    return JSON.stringify(serializeRace(race));
  };
  const a = run(-1),
    b = run(-1),
    c = run(60 * 20),
    d = run(60 * 90);
  assert.equal(a, b, 'same seed, same race');
  assert.equal(a, c, 'snapshot restored on the Plunge window restores exactly');
  assert.equal(a, d, 'snapshot restored after the storm restores exactly');
  assert.ok(JSON.parse(a).stormTick > 0, 'storm in the snapshot');
  assert.ok(
    JSON.parse(a).wakeTick === 0 && JSON.parse(a).wakeClock > L.YETI_HOLD_CLOCK,
    "the Yeti's wake tick and clock in the snapshot",
  );
  // restored while he crosses the road, and while he waits for the leader: his feet and prints still land on the same ticks
  assert.equal(
    a,
    run(L.yetiPrintTick(L.YETI_ROAD_STEPS[0]) - L.YETI_GO_CLOCK + 10),
    'snapshot restored while the Yeti crosses restores exactly',
  );
  assert.equal(a, run(60 * 65), 'snapshot restored while the Yeti waits restores exactly');
  console.log('PASS: determinism and snapshot restore across the fork and the storm');
}

console.log(
  'Sno-Fi Summit: all checks passed (' +
    LEN.toFixed(0) +
    ' m, Plunge ratio ' +
    L.PLUNGE_RATIO.toFixed(3) +
    ', SPEED_SCALE ' +
    SPEED_SCALE +
    ')',
);
