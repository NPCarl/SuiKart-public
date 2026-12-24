// Checks: the table; lap times scale with pace (the dynamics are time-compressed, so every track stays drivable);
// every kart finishes at every pace on every track; races at different paces stepped in turn (a server stepping
// many rooms) give exactly what each gives alone; snapshots keep the pace. CPUs are Hard only.
//   node --experimental-strip-types scripts/test-leverage.mjs [--verbose]
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  serializeRace,
  deserializeRace,
  KART_IDS,
  BASE_PACE,
  SPEED_SCALE,
  LEVERAGES,
  LEVERAGE_IDS,
  DEFAULT_LEVERAGE,
  leveragePace,
  isLeverageId,
  CORAL_CITY_TRACK,
  OVAL_TRACK,
} from '../shared/sim/index.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import { DOWNPOUR_TRACK } from '../shared/sim/tracks/downpourDrift.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';
import { raceFromSnapshot, packKart } from '../shared/net/protocol.ts';

const verbose = process.argv.includes('--verbose');
const ALL_AI = Array(6).fill('ai');
const TRACKS = [CORAL_CITY_TRACK, FIFTYFUN_TRACK, DOWNPOUR_TRACK, SNOFI_TRACK];

// ------------------------------------------------ the table
assert.deepEqual(LEVERAGE_IDS, ['5x', '20x', '50x', '100x']);
assert.equal(DEFAULT_LEVERAGE, '20x');
assert.equal(leveragePace('20x'), BASE_PACE, '20x is the game as it was');
for (let i = 1; i < LEVERAGES.length; i++)
  assert.ok(LEVERAGES[i].pace > LEVERAGES[i - 1].pace, 'each class is faster than the one before');
assert.ok(LEVERAGES.every((l) => l.tagline && l.name === l.id));
assert.ok(isLeverageId('50x') && !isLeverageId('1000x') && !isLeverageId(50));
assert.equal(
  createRace({ seed: 1, track: OVAL_TRACK, kartIds: KART_IDS }).pace,
  BASE_PACE,
  'a race that names no pace is 20x',
);
assert.throws(() => createRace({ seed: 1, track: OVAL_TRACK, kartIds: KART_IDS, pace: 9 }), /pace out of range/);
console.log('PASS: the Leverage table');

// ------------------------------------------------ every kart finishes at every pace; lap times scale with pace
const winSeconds = {};
for (const track of TRACKS) {
  for (const l of LEVERAGES) {
    const race = createRace({
      seed: 'lev-' + track.id,
      track,
      kartIds: KART_IDS,
      drivers: ALL_AI,
      items: l.id === '50x' || l.id === '5x',
      laps: 1,
      pace: l.pace,
    });
    let falls = 0;
    while (!race.finished && race.tick < 60 * 60 * 6) {
      for (const e of stepRace(race)) if (e.type === 'fall') falls++;
    }
    assert.ok(race.finished, `${track.id} ${l.id}: every kart finished (tick ${race.tick})`);
    assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6]);
    assert.ok(falls <= 3, `${track.id} ${l.id}: CPUs rarely fall (${falls})`);
    const win = Math.min(...race.karts.map((k) => k.finishTick)) / 60;
    (winSeconds[track.id] ??= {})[l.id] = win;
    if (verbose) console.log(`  ${track.id} ${l.id}: winner ${win.toFixed(1)} s, ${falls} falls`);
  }
  const w = winSeconds[track.id];
  for (const l of LEVERAGES) {
    if (l.id === '20x') continue;
    // Time-compressed dynamics: a lap at pace P takes about (1.5/P) of the 20x lap. Hazards run on their own
    // clocks and the launch is a larger share of a faster lap, so allow some slack.
    const expect = (w['20x'] * BASE_PACE) / l.pace,
      ratio = w[l.id] / expect;
    assert.ok(
      ratio > 0.88 && ratio < 1.14,
      `${track.id} ${l.id}: winner ${w[l.id].toFixed(1)} s, expected about ${expect.toFixed(1)} s`,
    );
  }
}
console.log(
  'PASS: every kart finishes at 5x, 20x, 50x and 100x on every track; lap times scale with the pace (' +
    TRACKS.map((t) => t.id + ' ' + LEVERAGES.map((l) => winSeconds[t.id][l.id].toFixed(0)).join('/')).join(', ') +
    ' s)',
);

// ------------------------------------------------ races at different paces stepped in turn match each alone
{
  const make = (pace, seed) =>
    createRace({ seed, track: CORAL_CITY_TRACK, kartIds: KART_IDS, drivers: ALL_AI, items: true, laps: 1, pace });
  const alone = [];
  for (const [pace, seed] of [
    [1.2, 7],
    [2.1, 8],
  ]) {
    const r = make(pace, seed);
    for (let t = 0; t < 60 * 40; t++) stepRace(r);
    alone.push(JSON.stringify(serializeRace(r)));
  }
  const a = make(1.2, 7),
    b = make(2.1, 8);
  for (let t = 0; t < 60 * 40; t++) {
    stepRace(a);
    stepRace(b);
  }
  assert.equal(JSON.stringify(serializeRace(a)), alone[0], 'a 5x race stepped beside a 100x race is unchanged');
  assert.equal(JSON.stringify(serializeRace(b)), alone[1], 'and so is the 100x race');
  assert.equal(SPEED_SCALE, 2.1, 'the live pace is the last race stepped');
  console.log('PASS: a 5x race and a 100x race stepped in turn give exactly what each gives alone');
}

// ------------------------------------------------ snapshots and the network keep the pace
{
  const race = createRace({ seed: 3, track: SNOFI_TRACK, kartIds: KART_IDS, drivers: ALL_AI, laps: 1, pace: 1.8 });
  for (let t = 0; t < 60 * 20; t++) stepRace(race);
  const snap = JSON.parse(JSON.stringify(serializeRace(race)));
  assert.equal(snap.pace, 1.8);
  const copy = deserializeRace(snap, SNOFI_TRACK);
  assert.equal(copy.pace, 1.8);
  createRace({ seed: 1, track: OVAL_TRACK, kartIds: KART_IDS }); // the live pace moves elsewhere in between
  for (let t = 0; t < 60 * 10; t++) {
    stepRace(race);
    stepRace(copy);
  }
  assert.equal(
    JSON.stringify(serializeRace(copy)),
    JSON.stringify(serializeRace(race)),
    'a 50x race restored from a snapshot runs on at 50x',
  );
  const old = { ...snap };
  delete old.pace;
  assert.equal(deserializeRace(old, SNOFI_TRACK).pace, BASE_PACE, 'a snapshot from before Leverage is 20x');
  const start = {
    t: 'start',
    lobby: 'l',
    raceId: 'r',
    track: SNOFI_TRACK.id,
    seed: 3,
    laps: 1,
    difficulty: 'hard',
    kartIds: KART_IDS,
    drivers: ALL_AI,
    humans: [],
    you: 0,
    countdownTicks: 0,
  };
  const msg = {
    t: 's',
    a: [],
    go: 1,
    k: race.tick,
    r: race.rngState,
    f: race.finishCount,
    fin: 0,
    p: race.karts.map(packKart),
  };
  assert.equal(
    raceFromSnapshot(msg, { ...start, pace: 1.8 }, SNOFI_TRACK).pace,
    1.8,
    'the start message carries the pace',
  );
  assert.equal(raceFromSnapshot(msg, start, SNOFI_TRACK).pace, BASE_PACE, 'and none means 20x');
  console.log('PASS: snapshots and the start message keep the pace');
}

// ------------------------------------------------ weight classes: the lighter kart gives way
{
  const { KART_WEIGHT, weightOf, ALL_KART_IDS } = await import('../shared/sim/kartStats.ts');
  assert.deepEqual(Object.keys(KART_WEIGHT).sort(), [...ALL_KART_IDS].sort(), 'every kart has a weight class');
  for (const w of ['small', 'mid', 'large'])
    assert.equal(KART_IDS.filter((id) => weightOf(id) === w).length, 2, 'two starters in each weight class');
  for (const w of ['small', 'mid', 'large'])
    assert.equal(
      ALL_KART_IDS.filter((id) => weightOf(id) === w).length,
      3,
      'three karts in each weight class, unlocks included',
    );
  // Two karts side by side, overlapping, standing still: how far does each get pushed?
  const push = (left, right) => {
    const race = createRace({ seed: 1, track: OVAL_TRACK, kartIds: [left, right], drivers: ['human', 'human'] });
    const [a, b] = race.karts;
    b.pos.x = a.pos.x + 1.2;
    b.pos.z = a.pos.z;
    b.pos.y = a.pos.y;
    const a0 = { ...a.pos },
      b0 = { ...b.pos };
    const ev = stepRace(race);
    return {
      a: Math.hypot(a.pos.x - a0.x, a.pos.z - a0.z),
      b: Math.hypot(b.pos.x - b0.x, b.pos.z - b0.z),
      bumps: ev.filter((e) => e.type === 'bump'),
    };
  };
  const even = push('shell', 'ufo'),
    david = push('paper', 'steam');
  assert.ok(Math.abs(even.a - even.b) < 1e-9, 'two Mid Caps are pushed apart equally');
  assert.ok(
    david.a > david.b * 1.4,
    `a Small Cap gives way to a Large Cap (${david.a.toFixed(3)} m against ${david.b.toFixed(3)} m)`,
  );
  assert.deepEqual(
    david.bumps.map((e) => [e.kart, e.intensity]),
    [
      [0, 1],
      [1, 0],
    ],
    'a bump event for each kart, naming the other',
  );
  console.log('PASS: weight classes: two karts in each, the lighter kart gives way, a bump event for each kart');
}

// ------------------------------------------------ Pump: the field steps up when the leader starts a lap
{
  const { PUMP_STEPS, classPace } = await import('../shared/sim/leverage.ts');
  assert.deepEqual([...PUMP_STEPS], [1.2, 1.5, 1.8], 'Pump: 5x, 20x, 50x');
  assert.deepEqual(classPace('pump'), { paceSteps: PUMP_STEPS });
  assert.deepEqual(classPace('50x'), { pace: 1.8 });
  const race = createRace({
    seed: 'pump',
    track: CORAL_CITY_TRACK,
    kartIds: KART_IDS,
    drivers: ALL_AI,
    laps: 3,
    ...classPace('pump'),
  });
  assert.equal(race.pace, 1.2, 'a Pump race starts at 5x');
  const steps = [];
  while (!race.finished && race.tick < 60 * 60 * 8) {
    for (const e of stepRace(race))
      if (e.type === 'pump') {
        const lead = Math.max(...race.karts.map((k) => k.total));
        steps.push({ step: e.intensity, pace: race.pace, lead });
      }
  }
  assert.ok(race.finished, 'every kart finishes a Pump race');
  assert.deepEqual(
    steps.map((s) => [s.step, s.pace]),
    [
      [1, 1.5],
      [2, 1.8],
    ],
    'two steps up, to 20x and to 50x',
  );
  for (const s of steps)
    assert.ok(s.lead >= s.step && s.lead < s.step + 0.01, 'each step comes as the leader starts the lap');
  // A snapshot in the middle of lap 2 keeps the steps and the pace in force.
  const again = createRace({
    seed: 'pump',
    track: CORAL_CITY_TRACK,
    kartIds: KART_IDS,
    drivers: ALL_AI,
    laps: 3,
    ...classPace('pump'),
  });
  while (Math.max(...again.karts.map((k) => k.total)) < 1.3) stepRace(again);
  const copy = deserializeRace(JSON.parse(JSON.stringify(serializeRace(again))), CORAL_CITY_TRACK);
  assert.equal(copy.pace, 1.5);
  assert.deepEqual(copy.paceSteps, [1.2, 1.5, 1.8]);
  for (let t = 0; t < 600; t++) {
    stepRace(again);
    stepRace(copy);
  }
  assert.equal(
    JSON.stringify(serializeRace(copy)),
    JSON.stringify(serializeRace(again)),
    'a Pump race restored from a snapshot runs on the same',
  );
  // The network rebuild works out the pace from how far the leader has got.
  const start = {
    t: 'start',
    lobby: 'l',
    raceId: 'r',
    track: CORAL_CITY_TRACK.id,
    seed: 1,
    laps: 3,
    difficulty: 'hard',
    kartIds: KART_IDS,
    drivers: ALL_AI,
    humans: [],
    you: 0,
    countdownTicks: 0,
    paceSteps: [1.2, 1.5, 1.8],
  };
  const msg = {
    t: 's',
    k: again.tick,
    r: again.rngState,
    f: again.finishCount,
    fin: 0,
    a: [],
    go: 1,
    p: again.karts.map((k) => packKart(k)),
  };
  assert.equal(raceFromSnapshot(msg, start, CORAL_CITY_TRACK).pace, 1.5, 'the snapshot rebuild is on the 20x step');
  console.log(`PASS: Pump steps up to 20x and 50x as the leader starts laps 2 and 3, and survives a snapshot`);
}
console.log('Leverage: all checks passed');
