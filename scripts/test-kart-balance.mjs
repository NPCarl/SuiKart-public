// Kart balance: every kart must lap Coral City at about the same pace, so a race can
// be won with any kart. Each kart drives solo (hard AI, and a flat-out driver that
// never lifts, as a stand-in for a human holding the gas), averaged over several hazard
// timings because one run is chaotic (a tiny pace change meets clams at a new moment).
// Run: node --experimental-strip-types scripts/test-kart-balance.mjs [--verbose]
import assert from 'node:assert/strict';
import { createRace, stepRace, aiInputsFor } from '../shared/sim/race.ts';
import { CORAL_CITY_TRACK as T } from '../shared/sim/tracks/coralCity.ts';
import { ALL_KART_IDS as KART_IDS, KART_STATS } from '../shared/sim/kartStats.ts';

const LAPS = 4,
  OFFSETS = [0, 577, 1301, 2203];
/** Max allowed gap between the fastest and slowest kart, in seconds per lap (~2%). */
const MAX_SPREAD_S = 1.1;

for (const id of KART_IDS) {
  const s = KART_STATS[id],
    sum = s.acceleration + s.topSpeed + s.steering + s.drift + s.brake;
  assert.equal(sum, 35, id + ': every kart has a 35-point stat budget, got ' + sum);
  assert.equal(s.acceleration + s.topSpeed, 14, id + ': acceleration + top speed must be 14 (pace budget)');
}

function flyingLap(id, mode, offset) {
  const r = createRace({
    seed: 5,
    track: T,
    kartIds: [id],
    drivers: [mode === 'ai' ? 'ai' : 'human'],
    difficulty: 'hard',
    laps: LAPS,
  });
  r.tick = offset; // shifts every hazard's phase
  const k = r.karts[0],
    marks = [];
  let lap = 0;
  for (let t = 0; t < 60 * 400 && !k.finished; t++) {
    let inp = [];
    if (mode === 'flat') {
      const a = aiInputsFor(r, 0);
      inp = [{ steer: a.steer, throttle: true, brake: false, drift: a.drift }];
    }
    stepRace(r, inp);
    const l = Math.floor(Math.max(0, k.total));
    if (l > lap) {
      marks.push(r.tick / 60);
      lap = l;
    }
  }
  assert.equal(marks.length, LAPS, id + ' did not finish');
  return (marks[LAPS - 1] - marks[0]) / (LAPS - 1);
}
const verbose = process.argv.includes('--verbose');
for (const mode of ['ai', 'flat']) {
  const pace = KART_IDS.map((id) => OFFSETS.reduce((a, o) => a + flyingLap(id, mode, o), 0) / OFFSETS.length);
  const best = Math.min(...pace),
    spread = Math.max(...pace) - best;
  if (verbose)
    KART_IDS.forEach((id, i) =>
      console.log(' ', mode, id.padEnd(9), pace[i].toFixed(2), '+' + (pace[i] - best).toFixed(2)),
    );
  assert.ok(
    spread <= MAX_SPREAD_S,
    `${mode} driver: kart lap times spread ${spread.toFixed(2)} s (max ${MAX_SPREAD_S}); ` +
      KART_IDS.map((id, i) => id + ' ' + pace[i].toFixed(2)).join(', '),
  );
  console.log(
    `PASS: kart balance (${mode === 'ai' ? 'hard AI' : 'flat-out'} driver): all ${KART_IDS.length} karts within ${spread.toFixed(2)} s/lap on Coral City`,
  );
}
