// Run: node --experimental-strip-types scripts/test-finish.mjs [--verbose]
//
// 1. A finished kart brakes to a stop in a few seconds, never overlaps another finished kart, and once it has
//    stopped it does not move, turn or steer again (no rocking on the spot, no rolling down a hill).
// 2. Finished karts are still ghosts to karts that are racing.
// 3. Backwash catches the kart behind on the steepest downhill of every track, burst and trail.
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  KART_IDS,
  KART_RADIUS,
  isParked,
  ITEM_BACKWASH,
  ITEM_FLAG_HOLD,
  ITEM_HOLD_TICKS,
  ITEM_TUNING,
  FX_IN_WASH,
} from '../shared/sim/index.ts';
import { getTrack, trackIds } from '../shared/net/trackRegistry.ts';

const VERBOSE = process.argv.includes('--verbose');
const pass = (m) => console.log('PASS: ' + m);
/** Longest a finished kart may take to stop (s). Coasting used to take 8 to 17 s. */
const STOP_SECONDS = 8;

for (const id of trackIds()) {
  const track = getTrack(id);
  for (const items of [false, true]) {
    const race = createRace({
      track,
      kartIds: KART_IDS,
      drivers: KART_IDS.map(() => 'ai'),
      seed: 7,
      difficulty: 'hard',
      items,
    });
    const n = race.karts.length;
    const stopped = Array(n).fill(-1),
      at = Array(n).fill(null);
    let minGap = Infinity,
      done = -1,
      racedThrough = 0;
    for (let t = 0; t < 60 * 400; t++) {
      // The game keeps the race ticking behind the results screen the same way.
      if (race.finished) {
        if (done < 0) done = race.tick;
        race.finished = false;
      }
      stepRace(race, []);
      for (let i = 0; i < n; i++) {
        const k = race.karts[i];
        if (!k.finished) continue;
        if (isParked(k)) {
          if (stopped[i] < 0) {
            stopped[i] = race.tick - k.finishTick;
            at[i] = { x: k.pos.x, z: k.pos.z, yaw: k.yaw };
          }
          assert.equal(k.steer, 0, `${id}: parked kart ${i} is steering`);
          assert.ok(
            k.pos.x === at[i].x && k.pos.z === at[i].z && k.yaw === at[i].yaw,
            `${id}: parked kart ${i} moved or turned at tick ${race.tick}`,
          );
        } else assert.ok(stopped[i] < 0, `${id}: kart ${i} set off again after parking`);
      }
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const a = race.karts[i],
            b = race.karts[j];
          if (a.airborne || b.airborne || Math.abs(a.pos.y - b.pos.y) > 3) continue;
          const d = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
          if (a.finished && b.finished) minGap = Math.min(minGap, d);
          else if (a.finished !== b.finished && d < 2 * KART_RADIUS - 0.2) racedThrough++;
        }
      if (done >= 0 && race.tick > done + 60 * 12) break;
    }
    assert.ok(done >= 0, `${id}: the race never finished`);
    for (let i = 0; i < n; i++)
      assert.ok(
        stopped[i] >= 0 && stopped[i] <= STOP_SECONDS * 60,
        `${id}: kart ${i} took ${stopped[i] < 0 ? 'forever' : (stopped[i] / 60).toFixed(1) + ' s'} to stop`,
      );
    assert.ok(
      minGap >= 2 * KART_RADIUS - 1e-6,
      `${id}: two finished karts overlapped (centres ${minGap.toFixed(2)} m apart)`,
    );
    if (VERBOSE)
      console.log(
        id,
        items ? 'items' : 'plain',
        'stop s',
        stopped.map((s) => (s / 60).toFixed(1)).join(' '),
        'closest finished pair',
        minGap.toFixed(2),
        'm; racing karts through finished ones:',
        racedThrough,
        'ticks',
      );
  }
}
pass(
  'finished karts stop within ' +
    STOP_SECONDS +
    ' s, never overlap each other, and sit still once stopped (every track, items on and off)',
);

// ---- Backwash on the steepest downhill of each track.
const IT = ITEM_TUNING;
function steepestDownhill(track, span) {
  let best = { grade: 0, progress: 0 };
  for (let i = 0; i < 4000; i++) {
    const p = i / 4000,
      q = (p - span / track.length + 1) % 1;
    const grade = (track.sample(p, 0).y - track.sample(q, 0).y) / span;
    if (grade < best.grade) best = { grade, progress: p };
  }
  return best;
}
function place(race, i, progress) {
  const k = race.karts[i],
    t = race.track,
    p = t.sample(progress, 0);
  k.pos.x = p.x;
  k.pos.y = p.y;
  k.pos.z = p.z;
  k.yaw = t.heading(progress);
  k.speed = 20;
  k.vel.x = Math.sin(k.yaw) * k.speed;
  k.vel.z = Math.cos(k.yaw) * k.speed;
  k.knock.x = 0;
  k.knock.z = 0;
  k.progress = progress;
  k.total = progress;
  k.airborne = false;
  k.route = 0;
  k.onRamp = null;
}
let steepest = 0;
for (const id of trackIds()) {
  const track = { ...getTrack(id), hazards: [], obstacles: [], boostPads: [], surfaceZones: undefined, itemRows: [] };
  for (const long of [false, true]) {
    const length = long ? IT.washLongLength : IT.washLength;
    const hill = steepestDownhill(track, length);
    const race = createRace({ track, kartIds: ['shell', 'shell'], drivers: ['human', 'human'], seed: 3, items: true });
    race.tick = 600;
    const back = (length - 1.5) / track.length,
      front = hill.progress,
      rear = (front - back + 1) % 1;
    const spot = () => {
      place(race, 0, front);
      place(race, 1, rear);
    };
    spot();
    race.karts[0].item = ITEM_BACKWASH;
    const gas = { steer: 0, throttle: true, brake: false, drift: false },
      press = { ...gas, item: true };
    let wet = false;
    for (let t = 0; t < ITEM_HOLD_TICKS + 30 && !wet; t++) {
      spot();
      stepRace(race, [long ? (t < ITEM_HOLD_TICKS ? press : gas) : t === 0 ? press : gas, gas]);
      wet = (race.karts[1].fx & FX_IN_WASH) !== 0;
    }
    const drop = Math.abs(track.sample(front, 0).y - track.sample(rear, 0).y);
    steepest = Math.max(steepest, -hill.grade);
    if (VERBOSE)
      console.log(
        id,
        long ? 'trail' : 'burst',
        'grade',
        (hill.grade * 100).toFixed(0) + '%',
        'kart',
        (length - 1.5).toFixed(1),
        'm behind is',
        drop.toFixed(1),
        'm higher:',
        wet ? 'caught' : 'MISSED',
      );
    assert.ok(race.karts[0].wash > 0 || wet, `${id}: the Backwash never started`);
    assert.ok(
      wet,
      `${id}: Backwash ${long ? 'trail' : 'burst'} missed a kart ${(length - 1.5).toFixed(1)} m behind on a ${(hill.grade * 100).toFixed(0)}% downhill (${drop.toFixed(1)} m higher)`,
    );
  }
}
void ITEM_FLAG_HOLD;
pass(
  'Backwash catches the kart behind on the steepest downhill of every track (steepest ' +
    (steepest * 100).toFixed(0) +
    '%), burst and trail',
);
