// Tests for cups (src/cups/cups.ts; owner, 2026-11-28): the points, the table and its tie-breaks, the track order, a
// race left half-driven, what a saved run must hold to be carried on, the cup record and its badges, and the
// first-race help in the shared sim.
// Run: node --experimental-strip-types scripts/test-cups.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CUPS,
  CUP_IDS,
  CUP_POINTS,
  abandonRace,
  addRace,
  CUP_RIVAL_STEP,
  CUP_SKILL_STEPS,
  cupCpuSkill,
  cupOfClass,
  cupOpen,
  cupOver,
  cupPlace,
  cupRival,
  cupTable,
  cupTracks,
  nextTrack,
  parseRun,
  perfectRun,
  pointsFor,
  startRun,
  trophyOf,
} from '../src/cups/cups.ts';
import { applyCup, emptyRecord, parseRecord, BADGES, TITLES } from '../src/profile/record.ts';
import { mergeRecords } from '../src/profile/merge.ts';
import { RACE_CLASSES } from '../shared/sim/leverage.ts';
import { createRace, stepRace, KART_IDS } from '../shared/sim/index.ts';
import { cpuSpeedEdge, CPU_SPEED_EDGE, CPU_CATCH_UP, CPU_CATCH_FROM } from '../shared/sim/race.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  if (process.argv.includes('--verbose')) console.log('ok', name);
};
const LADDER = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'];
const FIELD = ['me', 'b', 'c', 'd', 'e', 'f'];
const CTX = { tracks: LADDER, karts: KART_IDS };

t('one cup per class, crypto names ', () => {
  assert.deepEqual(
    CUPS.map((c) => c.cls),
    [...RACE_CLASSES],
    'a cup for every class, in the order they open',
  );
  assert.equal(cupOfClass('20x').name, 'Bull Cup');
  assert.equal(cupOfClass('pump').name, 'Pump Cup');
  assert.equal(new Set(CUPS.map((c) => c.name)).size, CUPS.length);
});
t('points for every place, shrinking down the order', () => {
  assert.deepEqual(CUP_POINTS, [10, 8, 6, 4, 2, 1]);
  assert.equal(pointsFor(1), 10);
  assert.equal(pointsFor(6), 1);
  assert.equal(pointsFor(7), 0);
  for (let i = 1; i < CUP_POINTS.length; i++) assert.ok(CUP_POINTS[i] < CUP_POINTS[i - 1]);
});
t('every cup runs every track once, and no two cups open on the same track', () => {
  const firsts = new Set();
  for (const id of CUP_IDS) {
    const order = cupTracks(id, LADDER);
    assert.deepEqual([...order].sort(), [...LADDER].sort(), id);
    firsts.add(order[0]);
  }
  assert.equal(firsts.size, LADDER.length, 'four tracks, so the fifth cup shares a first track with the first');
  assert.deepEqual(cupTracks('hodl', LADDER), LADDER, 'the HODL Cup runs the ladder order');
  assert.deepEqual(cupTracks('bull', []), []);
});
t('HODL, Bull and Pump are open from the start; a Bull trophy opens Moon, a Moon trophy opens Margin Call', () => {
  const best = {};
  const get = (id) => best[id] ?? null;
  for (const id of ['hodl', 'bull', 'pump']) assert.equal(cupOpen(id, get), true, id);
  assert.equal(cupOpen('moon', get), false);
  best.bull = 4;
  assert.equal(cupOpen('moon', get), false, 'fourth takes no trophy');
  best.bull = 3;
  assert.equal(cupOpen('moon', get), true);
  assert.equal(cupOpen('margin', get), false);
  best.moon = 1;
  assert.equal(cupOpen('margin', get), true);
});
t('a cup goes on to the end whatever the place, and points decide the trophy', () => {
  let run = startRun('bull', 'guest', FIELD, LADDER, 1);
  assert.equal(nextTrack(run), cupTracks('bull', LADDER)[0]);
  // The player is 2nd, 2nd, 1st, 3rd: 8 + 8 + 10 + 6 = 32. Kart b wins three: 10 + 10 + 8 + 10 = 38.
  run = addRace(run, [2, 1, 3, 4, 5, 6]);
  run = addRace(run, [2, 1, 4, 3, 6, 5]);
  run = addRace(run, [1, 2, 3, 4, 5, 6]);
  assert.equal(cupOver(run), false);
  run = addRace(run, [3, 1, 2, 4, 5, 6]);
  assert.equal(cupOver(run), true);
  assert.equal(nextTrack(run), null);
  const table = cupTable(run);
  assert.deepEqual(
    table.slice(0, 2).map((r) => [r.slot, r.points, r.wins]),
    [
      [1, 38, 3],
      [0, 32, 1],
    ],
  );
  assert.equal(cupPlace(run), 2);
  assert.equal(trophyOf(cupPlace(run)), 'silver', 'second in the cup takes silver');
  assert.equal(perfectRun(run), false);
  assert.equal(addRace(run, [1, 2, 3, 4, 5, 6]), run, 'nothing is added after the fourth race');
});
t('ties: the most wins, then whoever finished ahead in the latest race', () => {
  let run = startRun('hodl', 'guest', ['me', 'b'], LADDER, 1);
  run = addRace(run, [1, 2]);
  run = addRace(run, [2, 1]);
  let table = cupTable(run);
  assert.equal(table[0].points, table[1].points);
  assert.equal(table[0].slot, 1, 'level on points and wins: the latest race decides');
  // Three karts: a has two wins, b has none, both on 20 points.
  run = startRun('hodl', 'guest', ['me', 'a', 'b'], LADDER, 1);
  run = addRace(run, [3, 1, 2]);
  run = addRace(run, [3, 1, 2]);
  run = addRace(run, [1, 3, 2]);
  run = addRace(run, [1, 3, 2]);
  table = cupTable(run);
  assert.equal(table[0].slot, 0);
  assert.deepEqual(
    table.map((r) => r.place),
    [1, 2, 3],
  );
});
t('the results screen counts a race in before it is added', () => {
  let run = startRun('bull', 'guest', FIELD, LADDER, 1);
  run = addRace(run, [1, 2, 3, 4, 5, 6]);
  const shown = cupTable(run, [6, 1, 2, 3, 4, 5]);
  assert.equal(shown.find((r) => r.slot === 0).points, 11);
  assert.equal(shown.find((r) => r.slot === 0).gained, 1);
  assert.equal(cupTable(run).find((r) => r.slot === 0).points, 10, 'the run itself is unchanged');
});
t('a race left half-driven counts as last; everyone else keeps their grid order', () => {
  let run = startRun('moon', 'guest', FIELD, LADDER, 1);
  run = abandonRace({ ...run, racing: true });
  assert.deepEqual(run.places[0], [6, 1, 2, 3, 4, 5]);
  assert.equal(run.racing, false);
});
t('a perfect cup: every race won', () => {
  let run = startRun('pump', 'guest', FIELD, LADDER, 1);
  for (let i = 0; i < 4; i++) run = addRace(run, [1, 2, 3, 4, 5, 6]);
  assert.equal(perfectRun(run), true);
  assert.equal(cupPlace(run), 1);
  assert.equal(trophyOf(1), 'gold');
  assert.equal(trophyOf(4), null);
});
t('a saved run is carried on only if it holds together', () => {
  let run = startRun('bull', '0xabc', FIELD, LADDER, 1);
  run = addRace(run, [2, 1, 3, 4, 5, 6]);
  const saved = JSON.parse(JSON.stringify(run));
  assert.deepEqual(parseRun(saved, LADDER), run);
  assert.equal(parseRun(saved, LADDER.slice(0, 3)), null, 'tracks changed since: not carried on');
  assert.equal(parseRun({ ...saved, cup: 'bear' }, LADDER), null);
  assert.equal(parseRun({ ...saved, places: [[1, 1, 3, 4, 5, 6]] }, LADDER), null, 'two karts in one place');
  assert.equal(parseRun({ ...saved, places: [[1, 2, 3]] }, LADDER), null, 'a race for another field');
  assert.equal(parseRun({ ...saved, field: ['<b>', 'x'] }, LADDER), null);
  assert.equal(parseRun({ ...saved, places: [0, 1, 2, 3, 4].map(() => [1, 2, 3, 4, 5, 6]) }, LADDER), null);
  assert.equal(parseRun(null, LADDER), null);
});
t('the cup record, its badges and titles', () => {
  const ids = ['cup-trophy', 'cup-hodl', 'cup-bull', 'cup-moon', 'cup-margin', 'cup-pump', 'cup-ath', 'cup-supercycle'];
  for (const id of ids) {
    const b = BADGES.find((x) => x.id === id);
    assert.ok(b && b.group === 'cups', id);
    assert.ok(
      TITLES.some((x) => x.badge === id),
      id + ' unlocks a title',
    );
  }
  assert.equal(new Set(TITLES.map((x) => x.label)).size, TITLES.length, 'no title is used twice');
  let a = applyCup(emptyRecord(), 'bull', 2, false, CTX, 5);
  assert.deepEqual(a.record.cups.bull, { runs: 1, wins: 0, podiums: 1, best: 2, perfect: 0 });
  assert.deepEqual(
    a.newBadges.map((b) => b.id),
    ['cup-trophy'],
    'silver earns the trophy badge, not the cup',
  );
  a = applyCup(a.record, 'bull', 1, true, CTX, 6);
  assert.deepEqual(a.record.cups.bull, { runs: 2, wins: 1, podiums: 2, best: 1, perfect: 1 });
  assert.deepEqual(a.newBadges.map((b) => b.id).sort(), ['cup-ath', 'cup-bull']);
  a = applyCup(a.record, 'bull', 5, false, CTX, 7);
  assert.equal(a.record.cups.bull.best, 1, 'a worse run keeps the best');
  assert.deepEqual(a.newBadges, []);
  let r = a.record;
  for (const id of ['hodl', 'moon', 'margin']) r = applyCup(r, id, 1, false, CTX).record;
  const last = applyCup(r, 'pump', 1, false, CTX);
  assert.ok(
    last.newBadges.some((b) => b.id === 'cup-supercycle'),
    'every cup won',
  );
  assert.equal(applyCup(emptyRecord(), 'bull', 0, false, CTX).record.cups.bull, undefined, 'a nonsense place');
});
t('the cup record survives storage and merging', () => {
  const r = applyCup(emptyRecord(), 'moon', 3, false, CTX).record;
  assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(r))).cups, r.cups);
  assert.deepEqual(parseRecord({ cups: { moon: { runs: 1, wins: 5, best: 9 } } }).cups.moon, {
    runs: 1,
    wins: 1,
    podiums: 1,
    best: 1,
    perfect: 0,
  });
  assert.deepEqual(parseRecord({ cups: { bear: { runs: 3 } } }).cups, {}, 'an unknown cup is dropped');
  const other = applyCup(applyCup(emptyRecord(), 'moon', 1, false, CTX).record, 'moon', 1, false, CTX).record;
  const merged = mergeRecords(r, other);
  assert.deepEqual(merged.cups.moon, { runs: 2, wins: 2, podiums: 2, best: 1, perfect: 0 }, 'the further-along copy');
});
t('first-race help: off by default, and slower CPUs when on', () => {
  const run = (ease) => {
    const race = createRace({
      seed: 7,
      track: SNOFI_TRACK,
      kartIds: KART_IDS,
      drivers: KART_IDS.map(() => 'ai'),
      laps: 1,
      ...(ease === undefined ? {} : { cpuEase: ease }),
    });
    for (let i = 0; i < 60 * 200 && !race.karts.every((k) => k.finished); i++) stepRace(race);
    return race;
  };
  const off = run(undefined),
    zero = run(0),
    on = run(0.1);
  assert.equal('cpuEase' in off, false, 'a race without it carries nothing new on its state');
  assert.equal('cpuEase' in zero, false);
  assert.deepEqual(
    off.karts.map((k) => k.finishTick),
    zero.karts.map((k) => k.finishTick),
    'cpuEase 0 races exactly as before',
  );
  const best = (r) => Math.min(...r.karts.map((k) => k.finishTick));
  assert.ok(best(on) > best(off) + 60, `the eased winner is over a second slower (${best(off)} -> ${best(on)} ticks)`);
  assert.equal(createRace({ seed: 1, track: SNOFI_TRACK, kartIds: KART_IDS, cpuEase: 5 }).cpuEase, 0.2, 'capped');
});
t('the CPUs sharpen race by race, the cup leader a step ahead, less in the fast cups', () => {
  const field = ['a', 'b', 'c', 'd', 'e', 'f'];
  let run = startRun('hodl', 'guest', field, ['t1', 't2', 't3', 't4'], 0);
  assert.deepEqual(cupCpuSkill(run), [0, 0.25, 0.25, 0.25, 0.25, 0.25], 'race one: a touch above plain Hard');
  assert.equal(cupRival(run), null, 'no rival before a race is done');
  run = addRace(run, [1, 3, 2, 4, 5, 6]);
  assert.equal(cupRival(run), 2, 'the best-placed CPU');
  assert.deepEqual(cupCpuSkill(run), [0, 0.5, 0.75, 0.5, 0.5, 0.5]);
  run = addRace(addRace(run, [1, 2, 3, 4, 5, 6]), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(cupCpuSkill(run), [0, 1, 1, 1, 1, 1], 'the finale: fully sharp');
  assert.deepEqual(cupCpuSkill(addRace(run, [1, 2, 3, 4, 5, 6])), [], 'nothing once the cup is over');
  const margin = addRace(startRun('margin', 'guest', field, ['t1', 't2', 't3', 't4'], 0), [1, 3, 2, 4, 5, 6]);
  assert.deepEqual(cupCpuSkill(margin), [0, 0.4, 0.6, 0.4, 0.4, 0.4], '100x ramps less');
  assert.equal(CUP_SKILL_STEPS.length, 4);
  assert.ok(CUP_RIVAL_STEP > 0);
});
t('sharp CPUs: off by default, faster in the same karts, and the boost only from half sharp', () => {
  const run = (skill) => {
    const race = createRace({
      seed: 7,
      track: SNOFI_TRACK,
      kartIds: KART_IDS,
      drivers: KART_IDS.map(() => 'ai'),
      laps: 1,
      ...(skill === undefined ? {} : { cpuSkill: KART_IDS.map(() => skill) }),
    });
    let boosts = 0;
    for (let i = 0; i < 60 * 200 && !race.karts.every((k) => k.finished); i++)
      for (const e of stepRace(race)) if (e.type === 'manualBoost') boosts++;
    return { race, boosts };
  };
  const off = run(undefined),
    zero = run(0),
    some = run(0.25),
    sharp = run(1);
  assert.equal('cpuSkill' in off.race, false, 'a race without it carries nothing new on its state');
  assert.equal('cpuSkill' in zero.race, false);
  assert.deepEqual(
    off.race.karts.map((k) => k.finishTick),
    zero.race.karts.map((k) => k.finishTick),
    'cpuSkill 0 races exactly as before',
  );
  assert.equal(some.boosts, 0, 'below half sharp, no double-tap boost');
  assert.ok(sharp.boosts > 0, 'fully sharp CPUs use the double-tap boost');
  const best = (r) => Math.min(...r.race.karts.map((k) => k.finishTick));
  assert.ok(
    best(sharp) < best(off) - 60,
    `the sharp winner is over a second faster (${best(off)} -> ${best(sharp)} ticks)`,
  );
  assert.deepEqual(
    createRace({ seed: 1, track: SNOFI_TRACK, kartIds: KART_IDS, cpuSkill: [0, 5, -1] }).cpuSkill,
    [0, 1, 0, 0, 0, 0],
    'clamped, one per kart',
  );
});
t('sharp CPUs are a little faster, and more so when well behind the leader', () => {
  const race = createRace({ seed: 3, track: SNOFI_TRACK, kartIds: KART_IDS, cpuSkill: [0, 1, 0.5, 0, 1, 1] });
  assert.equal(cpuSpeedEdge(race, 0), 1, 'never the player');
  assert.equal(cpuSpeedEdge(race, 3), 1, 'a plain Hard CPU');
  assert.equal(cpuSpeedEdge(race, 1), 1 + CPU_SPEED_EDGE, 'on the grid: the edge, no catch-up');
  assert.equal(cpuSpeedEdge(race, 2), 1 + CPU_SPEED_EDGE * 0.5, 'scaled by sharpness');
  race.karts[0].total = race.karts[1].total + (CPU_CATCH_FROM + 1000) / race.track.length;
  assert.equal(cpuSpeedEdge(race, 1), 1 + (CPU_SPEED_EDGE + CPU_CATCH_UP), 'far behind: the full catch-up');
  race.karts[4].finished = true;
  assert.equal(cpuSpeedEdge(race, 4), 1, 'a finished CPU cools down as usual');
  const plain = createRace({ seed: 3, track: SNOFI_TRACK, kartIds: KART_IDS });
  plain.karts[0].total = 2;
  assert.equal(cpuSpeedEdge(plain, 1), 1, 'no edge outside a cup');
});
t('every cup has its trophy in gold, silver and bronze: transparent WebP, light enough for phones', () => {
  for (const cup of CUP_IDS)
    for (const tint of ['', '-silver', '-bronze']) {
      const name = `${cup}-cup${tint}.webp`,
        bytes = readFileSync(new URL('../public/ui/cups/' + name, import.meta.url));
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', name + ' is not WebP');
      assert.equal(bytes.toString('ascii', 12, 16), 'VP8X', name + ' lacks extended WebP format');
      assert.ok((bytes[20] & 0x10) !== 0, name + ' lost its transparency');
      assert.ok(bytes.length < 150_000, name + ' is over the 150 KB art budget');
    }
});
console.log(`test-cups: ${n} passed`);
