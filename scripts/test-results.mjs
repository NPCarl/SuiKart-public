// Headless tests for the after-race results table (src/results/standings.ts).
// Run: node --experimental-strip-types scripts/test-results.mjs
import assert from 'node:assert/strict';
import { createRace, stepRace, ranking, KART_IDS, OVAL_TRACK } from '../shared/sim/index.ts';
import {
  createFieldLaps,
  trackFieldLaps,
  standings,
  projectFinish,
  raceTimeText,
  gapText,
  ordinal,
} from '../src/results/standings.ts';

const ALL_AI = KART_IDS.map(() => 'ai');

// 1. A full all-CPU race: every kart's laps add up to its finish tick, rows are in finish order.
{
  const race = createRace({ seed: 7, track: OVAL_TRACK, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
  const f = createFieldLaps(race.karts.length);
  let guard = 0;
  while (!race.finished && guard++ < 60 * 600) {
    stepRace(race, []);
    trackFieldLaps(f, race);
  }
  assert.ok(race.finished, 'race finished');
  const s = standings(race, f);
  assert.equal(s.final, true);
  assert.equal(s.racing, 0);
  assert.deepEqual(
    s.rows.map((r) => r.kart),
    ranking(race),
  );
  for (const r of s.rows) {
    const k = race.karts[r.kart];
    assert.equal(r.laps.length, race.laps, `kart ${r.kart} has every lap`);
    // Lap 1 starts on tick 0 (karts on the grid behind the line count from the start), so laps add up to the finish.
    assert.equal(
      r.laps.reduce((a, b) => a + b, 0),
      k.finishTick,
      `kart ${r.kart} laps add up to its finish tick`,
    );
    assert.equal(r.ticks, k.finishTick);
    assert.equal(r.projected, false);
    assert.equal(r.bestLap, Math.min(...r.laps));
  }
  for (let i = 1; i < s.rows.length; i++) assert.ok(s.rows[i].ticks >= s.rows[i - 1].ticks, 'times read top to bottom');
  const all = s.rows.flatMap((r) => r.laps);
  assert.equal(s.fastest.ticks, Math.min(...all));
  assert.equal(s.rows.find((r) => r.kart === s.fastest.kart).laps[s.fastest.lap - 1], s.fastest.ticks);
}

// 2. Closing off mid-race: finished karts keep their times, the rest get projected ones in race order.
{
  const race = createRace({ seed: 11, track: OVAL_TRACK, kartIds: KART_IDS, difficulty: 'easy', drivers: ALL_AI });
  const f = createFieldLaps(race.karts.length);
  let guard = 0;
  while (race.finishCount < 2 && guard++ < 60 * 600) {
    stepRace(race, []);
    trackFieldLaps(f, race);
  }
  assert.equal(race.finishCount, 2);
  const live = standings(race, f);
  assert.equal(live.final, false);
  assert.equal(live.racing, race.karts.length - 2);
  for (const r of live.rows.slice(2)) {
    assert.equal(r.ticks, null);
    assert.ok(r.lap >= 1 && r.lap <= race.laps);
  }
  const closed = standings(race, f, true);
  assert.equal(closed.final, true);
  for (const r of closed.rows.slice(0, 2)) assert.equal(r.projected, false);
  for (const r of closed.rows.slice(2)) {
    assert.equal(r.projected, true);
    assert.ok(r.ticks > race.tick, 'a projected finish is after now');
  }
  for (let i = 1; i < closed.rows.length; i++)
    assert.ok(closed.rows[i].ticks > closed.rows[i - 1].ticks, 'projected times keep the order');
  // The projection is near the real finish (within a quarter).
  const out = closed.rows.slice(2).map((r) => ({ kart: r.kart, est: projectFinish(race, r.kart) }));
  while (!race.finished && guard++ < 60 * 900) {
    stepRace(race, []);
    trackFieldLaps(f, race);
  }
  for (const o of out) {
    const real = race.karts[o.kart].finishTick;
    assert.ok(Math.abs(o.est - real) < real * 0.25, `kart ${o.kart}: estimate ${o.est} vs real ${real}`);
  }
}

// 3. Text helpers.
assert.equal(raceTimeText(60 * 83.456), '1:23.46');
assert.equal(raceTimeText(60 * 5), '0:05.00');
assert.equal(gapText(60 * 2.41), '+2.41');
assert.equal(gapText(60 * 65.5), '+1:05.50');
assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(ordinal), [
  '1st',
  '2nd',
  '3rd',
  '4th',
  '11th',
  '12th',
  '13th',
  '21st',
  '22nd',
  '23rd',
  '101st',
]);

console.log('results: all tests passed');
