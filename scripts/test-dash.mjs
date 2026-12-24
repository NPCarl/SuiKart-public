// Headless tests for the race dashboard's numbers (src/hud/dashModel.ts, units.ts, dashSettings.ts) and the
// minimap's picture of each track (src/hud/minimapModel.ts).
// Run: node --experimental-strip-types scripts/test-dash.mjs
import assert from 'node:assert/strict';
import { createRace, stepRace, ranking, KART_IDS, OVAL_TRACK } from '../shared/sim/index.ts';
import { ITEM_TOW_HOOK, ITEM_BACKWASH, ITEM_BUBBLE_SHIELD, FX_IN_WASH, FX_JAMMED } from '../shared/sim/items.ts';
import {
  RaceTimeline,
  LapSplits,
  kartStatus,
  itemBehind,
  neighbours,
  lapFraction,
  gapLabel,
  deltaLabel,
  ordinalSuffix,
  THREAT_SECONDS,
  SPLITS,
} from '../src/hud/dashModel.ts';
import { createFieldLaps, trackFieldLaps } from '../src/results/standings.ts';
import { speedNumber, speedText, unitLabel, localiseSpeeds } from '../src/hud/units.ts';
import { parseDash, defaultDash, GLASS_MIN, GLASS_MAX } from '../src/hud/dashSettings.ts';
import { buildTrackMap, MAP_SIZE } from '../src/hud/minimapModel.ts';
import { CORAL_CITY_TRACK } from '../shared/sim/tracks/coralCity.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import { DOWNPOUR_TRACK } from '../shared/sim/tracks/downpourDrift.ts';

const ALL_AI = KART_IDS.map(() => 'ai');

// 1. Units.
{
  assert.equal(speedNumber(50, 'kmh'), 180);
  assert.equal(speedNumber(50, 'mph'), 112);
  assert.equal(speedNumber(-3, 'kmh'), 0, 'never negative');
  assert.equal(speedText(51.94, 'kmh'), '187 km/h');
  assert.equal(speedText(51.94, 'mph'), '116 mph');
  assert.equal(unitLabel('kmh'), 'KM/H');
  assert.equal(unitLabel('mph'), 'MPH');
  assert.equal(localiseSpeeds('Reach 240 km/h', 'kmh'), 'Reach 240 km/h');
  assert.equal(localiseSpeeds('Reach 240 km/h', 'mph'), 'Reach 149 mph');
  assert.equal(localiseSpeeds('Win 10 races', 'mph'), 'Win 10 races');
}

// 2. Settings survive a save and load; junk loads as defaults.
{
  const d = defaultDash();
  assert.deepEqual(parseDash(JSON.parse(JSON.stringify(d))), d);
  assert.deepEqual(parseDash(null), d);
  assert.deepEqual(parseDash('mph'), d);
  const p = parseDash({ units: 'mph', glass: 999, size: 'xl', gaps: false, line: 0, glow: true });
  assert.equal(p.units, 'mph');
  assert.equal(p.glass, GLASS_MAX);
  assert.equal(p.size, 'm');
  assert.equal(p.gaps, false);
  assert.equal(p.line, true);
  assert.equal(p.glow, true);
  assert.equal(parseDash({ glass: -5 }).glass, GLASS_MIN);
  assert.equal(parseDash({ glass: 33 }).glass, 35, 'snaps to the slider steps');
  assert.equal(parseDash({ units: 'knots' }).units, 'kmh');
  // The minimap is on unless it was switched off (profiles saved before it existed get it).
  assert.equal(d.map, true);
  assert.equal(parseDash({ units: 'mph' }).map, true);
  assert.equal(parseDash({ map: false }).map, false);
  assert.equal(parseDash({ map: 'no' }).map, true);
}

// 3. Labels.
{
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinalSuffix), [
    'ST',
    'ND',
    'RD',
    'TH',
    'TH',
    'TH',
    'TH',
    'ST',
    'ND',
  ]);
  assert.equal(gapLabel(null), '');
  assert.equal(gapLabel(0.84), '0.8s');
  assert.equal(gapLabel(12.4), '12s');
  assert.equal(gapLabel(500), '99s');
  assert.equal(deltaLabel(null), '');
  assert.equal(deltaLabel(-0.42), '−0.42');
  assert.equal(deltaLabel(1.07), '+1.07');
}

// 4. A full all-CPU race: gaps are real times, the lap delta matches the lap times, markers stay on the line.
{
  const race = createRace({ seed: 11, track: OVAL_TRACK, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
  const tl = new RaceTimeline(),
    splits = new LapSplits(),
    f = createFieldLaps(race.karts.length);
  tl.reset(race.karts.length, race.laps);
  let guard = 0,
    checkedGaps = 0,
    deltas = 0,
    worstGapError = 0;
  const finishGap = new Map();
  while (!race.finished && guard++ < 60 * 600) {
    stepRace(race, []);
    trackFieldLaps(f, race);
    tl.note(race);
    splits.note(race.karts[0], race.tick, race.laps);
    for (const k of race.karts) {
      const x = lapFraction(k);
      assert.ok(x >= 0 && x <= 1, 'a marker is on the line');
    }
    const order = ranking(race);
    if (race.tick % 30 === 0 && race.tick > 600) {
      for (let i = 1; i < order.length; i++) {
        const g = tl.gap(race, order[i - 1], order[i]);
        assert.ok(g !== null && g >= 0, 'a gap is never negative');
        assert.ok(g < 120, 'and stays a sensible size');
        checkedGaps++;
      }
      const n = neighbours(race, tl, 0),
        at = order.indexOf(0);
      assert.equal(n.ahead?.kart ?? -1, at > 0 ? order[at - 1] : -1);
      assert.equal(n.behind?.kart ?? -1, at < order.length - 1 ? order[at + 1] : -1);
      if (n.ahead) assert.equal(n.ahead.place, at);
      if (n.behind) assert.equal(n.behind.place, at + 2);
    }
    // The gap the timeline gives as a kart crosses a point is the time the kart behind then takes to get there.
    for (let i = 1; i < order.length; i++) {
      const a = order[i - 1],
        b = order[i];
      if (race.karts[a].finished && !race.karts[b].finished && !finishGap.has(b))
        finishGap.set(b, { a, at: race.tick });
      if (race.karts[b].finished && finishGap.has(b) && finishGap.get(b).a !== -1) {
        const rec = finishGap.get(b);
        worstGapError = Math.max(
          worstGapError,
          Math.abs((race.karts[b].finishTick - race.karts[rec.a].finishTick) / 60 - tl.gap(race, rec.a, b)),
        );
        rec.a = -1;
      }
    }
    const d = splits.delta(race.karts[0], race.tick);
    if (d !== null) {
      deltas++;
      assert.ok(Math.abs(d) < 60, 'a sensible delta');
    }
  }
  assert.ok(race.finished, 'race finished');
  assert.ok(checkedGaps > 50, 'gaps were checked through the race');
  assert.ok(deltas > 100, 'the delta shows from lap 2 on');
  // As a kart crosses the line, its gap to the kart that finished ahead of it is the difference of their finish times.
  assert.ok(finishGap.size >= race.karts.length - 2, 'finish gaps were checked');
  assert.ok(
    worstGapError < 0.05,
    `gap at the flag matches the finish times (worst error ${worstGapError.toFixed(3)} s)`,
  );
  assert.equal(f.laps[0].length, race.laps);
}

// 5. Lap delta against a hand-made kart: a lap run at the same pace has a delta of zero, a slower one is positive.
{
  const s = new LapSplits();
  const k = { total: 0, finished: false, finishTick: 0 };
  const run = (lap, ticksPerLap, from) => {
    let tick = from;
    for (let i = 1; i <= 600; i++) {
      tick = from + Math.round((i * ticksPerLap) / 600);
      k.total = lap + i / 600;
      s.note(k, tick, 3);
    }
    return tick;
  };
  let t = run(0, 1200, 0);
  assert.equal(new LapSplits().delta({ ...k, total: 0.5 }, 600), null, 'no delta on the first lap');
  // Half-way round lap 2 at the same pace: level.
  k.total = 1;
  s.note(k, t, 3);
  for (let i = 1; i <= 300; i++) {
    k.total = 1 + i / 600;
    s.note(k, t + i * 2, 3);
  }
  assert.ok(Math.abs(s.delta(k, t + 600)) < 0.1, 'same pace: level with the best lap');
  // Standing still for two seconds puts the kart two seconds down.
  assert.ok(Math.abs(s.delta(k, t + 720) - 2) < 0.1, 'two seconds lost shows as +2');
  assert.equal(s.lapTicks(t + 720), 720);
  s.reset();
  assert.equal(s.delta(k, 5), null, 'a new race starts with no best lap');
}

// 6. What is acting on the kart, worst first; and the warning for the kart behind.
{
  const base = { finished: false, bubbled: 0, inked: 0, stuck: 0, fx: 0, phase: 0, shield: 0 };
  assert.equal(kartStatus(base), null);
  assert.deepEqual(kartStatus({ ...base, inked: 2.1 }), { word: 'INKED', seconds: 2.1, kind: 'hit' });
  assert.equal(kartStatus({ ...base, inked: 2, bubbled: 1 }).word, 'BUBBLED', 'the bubble outranks the ink');
  assert.deepEqual(kartStatus({ ...base, fx: FX_IN_WASH }), { word: 'SOAKED', seconds: null, kind: 'hit' });
  assert.equal(kartStatus({ ...base, fx: FX_IN_WASH | FX_JAMMED }).word, 'SHORT CIRCUIT');
  assert.deepEqual(kartStatus({ ...base, shield: 3 }), { word: 'SHIELD', seconds: 3, kind: 'good' });
  assert.equal(kartStatus({ ...base, shield: 3, inked: 1 }).kind, 'hit', "a hit outranks the player's own shield");
  assert.equal(kartStatus({ ...base, finished: true, inked: 1 }), null);
  const race = { items: true, karts: [{}, { item: ITEM_TOW_HOOK, finished: false }] };
  assert.equal(itemBehind(race, 1, 1), ITEM_TOW_HOOK);
  assert.equal(itemBehind(race, 1, THREAT_SECONDS + 0.1), 0, 'too far back to matter');
  assert.equal(itemBehind(race, 1, null), 0);
  assert.equal(itemBehind({ ...race, items: false }, 1, 1), 0, 'no items, no warning');
  assert.equal(
    itemBehind({ items: true, karts: [{}, { item: ITEM_BACKWASH, finished: false }] }, 1, 1),
    0,
    'water goes backwards',
  );
  assert.equal(
    itemBehind({ items: true, karts: [{}, { item: ITEM_BUBBLE_SHIELD, finished: false }] }, 1, 1),
    0,
    'a shield threatens nobody',
  );
  assert.equal(itemBehind({ items: true, karts: [{}, { item: ITEM_TOW_HOOK, finished: true }] }, 1, 1), 0);
  assert.ok(SPLITS >= 32);
}

// 7. The minimap: every track fits the map, wide not tall, start line in the lower half, the player's arrow points
// the way the road runs, and the passes over the road (Sno-Fi's corkscrew) are found where there are any.
{
  const TRACKS = { coral: CORAL_CITY_TRACK, snofi: SNOFI_TRACK, fiftyfun: FIFTYFUN_TRACK, downpour: DOWNPOUR_TRACK };
  for (const [id, track] of Object.entries(TRACKS)) {
    const m = buildTrackMap(track);
    assert.ok(Math.abs(Math.max(m.w, m.h) - MAP_SIZE) < 1e-6, id + ': longer side is MAP_SIZE');
    assert.ok(m.w >= m.h, id + ': wide, not tall');
    assert.ok(m.roadWidth > 0.5 && m.roadWidth < 10, id + ': road width ' + m.roadWidth);
    assert.ok((m.start[0].y + m.start[1].y) / 2 >= m.h / 2 - 1e-6, id + ': start line in the lower half');
    for (let i = 0; i < 200; i++) {
      const p = i / 200,
        q = track.sample(p, 0),
        r = m.project(q.x, q.z);
      assert.ok(r.x > -0.01 && r.x < m.w + 0.01 && r.y > -0.01 && r.y < m.h + 0.01, `${id}: ${p} on the map`);
      // A little way on along the road is where the arrow points (drawn pointing down, turned clockwise).
      const ahead = track.sample((p + 0.002) % 1, 0),
        a = m.project(ahead.x, ahead.z),
        rad = (m.heading(track.heading(p)) * Math.PI) / 180,
        dir = { x: -Math.sin(rad), y: Math.cos(rad) },
        len = Math.hypot(a.x - r.x, a.y - r.y);
      if (len > 1e-3) assert.ok(((a.x - r.x) * dir.x + (a.y - r.y) * dir.y) / len > 0.9, `${id}: arrow at ${p}`);
    }
    assert.equal(m.roads.length, 1 + (track.routes?.length ?? 0), id + ': the main road and each route');
    for (const r of [...m.roads, ...m.bridges]) assert.match(r.d, /^M[-\d.]+ [-\d.]+(L[-\d.]+ [-\d.]+)+$/);
  }
  assert.equal(buildTrackMap(CORAL_CITY_TRACK).bridges.length, 0, 'Coral City never crosses itself');
  assert.ok(buildTrackMap(SNOFI_TRACK).bridges.length > 0, "Sno-Fi's corkscrew passes over itself");
  // The map is the same however it is built (the page keeps one per track).
  assert.deepEqual(buildTrackMap(SNOFI_TRACK).roads, buildTrackMap(SNOFI_TRACK).roads);
}

console.log('dashboard: ok');
