// Headless tests for the shared race simulation (shared/sim).
// Run: node --experimental-strip-types scripts/test-shared-sim.mjs
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  ranking,
  racePosition,
  serializeRace,
  deserializeRace,
  sanitizeInputs,
  currentLap,
  raceTime,
  hazardPositions,
  progressDelta,
  wrap01,
  TAU,
  KART_IDS,
  OVAL_TRACK,
  DT,
} from '../shared/sim/index.ts';
import { ovalPointXZ, ovalTangentAt, TRACK_WIDTH } from '../shared/sim/tracks/oval.ts';

const ALL_AI = KART_IDS.map(() => 'ai');
const MAX_TICKS = 60 * 300;

// Tiny deterministic LCG for scripted "human" inputs (independent of the sim RNG).
function scriptedInputs(seed) {
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  let hold = 0,
    current = { steer: 0, throttle: true, brake: false, drift: false };
  return () => {
    if (hold-- <= 0) {
      hold = Math.floor(next() * 40);
      current = { steer: next() * 2 - 1, throttle: next() < 0.85, brake: next() < 0.08, drift: next() < 0.3 };
    }
    return current;
  };
}

function assertFiniteDeep(value, path = 'state') {
  if (typeof value === 'number') assert.ok(Number.isFinite(value), 'Non-finite number at ' + path + ': ' + value);
  else if (Array.isArray(value)) value.forEach((v, i) => assertFiniteDeep(v, path + '[' + i + ']'));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) assertFiniteDeep(v, path + '.' + k);
}

function assertInsideGuardrails(race) {
  const track = race.track;
  for (const [i, k] of race.karts.entries()) {
    const loc = track.nearest(k.pos.x, k.pos.z, k.progress);
    const rail = track.guardrailAt(loc.progress);
    assert.ok(
      loc.lateral <= rail.max + 1e-6 && loc.lateral >= rail.min - 1e-6,
      `kart ${i} outside guardrails at tick ${race.tick}: lateral ${loc.lateral.toFixed(3)}`,
    );
  }
}

function runAiRace(track, difficulty, seed = 7) {
  const race = createRace({ seed, track, kartIds: KART_IDS, difficulty, drivers: ALL_AI });
  const counts = {};
  while (!race.finished && race.tick < MAX_TICKS) {
    for (const e of stepRace(race)) counts[e.type] = (counts[e.type] || 0) + 1;
    assertFiniteDeep(serializeRace(race));
    assertInsideGuardrails(race);
  }
  assert.ok(race.finished, `${track.id}/${difficulty}: race did not finish within ${MAX_TICKS} ticks`);
  const places = race.karts.map((k) => k.finishPlace).sort((a, b) => a - b);
  assert.deepEqual(places, [1, 2, 3, 4, 5, 6], 'finish places must be unique 1..6');
  const order = ranking(race);
  assert.deepEqual(
    order.map((i) => race.karts[i].finishPlace),
    [1, 2, 3, 4, 5, 6],
  );
  const ticks = order.map((i) => race.karts[i].finishTick);
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i] >= ticks[i - 1], 'finish ticks must follow finish order');
  for (const k of race.karts) assert.ok(k.total >= race.laps, 'finisher completed every lap');
  return { race, counts };
}

// ------------------------------------------------------------ oval TrackDef
{
  // The TrackDef reproduces the legacy oval geometry exactly.
  for (let i = 0; i <= 720; i++) {
    const p = i / 720,
      t = p * TAU;
    const legacy = ovalPointXZ(t, 1.7),
      s = OVAL_TRACK.sample(p, 1.7);
    assert.ok(Math.abs(s.x - legacy.x) < 1e-9 && Math.abs(s.z - legacy.z) < 1e-9);
    assert.equal(OVAL_TRACK.heading(p), ovalTangentAt(t));
    const n = OVAL_TRACK.nearest(s.x, s.z);
    assert.ok(Math.abs(progressDelta(n.progress, p)) < 1e-6, 'nearest().progress inverts sample()');
    assert.ok(Math.abs(n.lateral - 1.7) < 1e-6, 'nearest().lateral inverts sample()');
    // Lateral axis is (cos h, 0, -sin h).
    const c = OVAL_TRACK.sample(p, 0),
      h = OVAL_TRACK.heading(p);
    const lat = (s.x - c.x) * Math.cos(h) - (s.z - c.z) * Math.sin(h);
    assert.ok(Math.abs(lat - 1.7) < 1e-3, 'lateral sign convention at ' + p);
  }
  // Starting grid identical to the legacy reset().
  const race = createRace({ seed: 1, track: OVAL_TRACK, kartIds: KART_IDS });
  race.karts.forEach((k, i) => {
    const t = -0.09 - (i % 3) * 0.075,
      lane = (Math.floor(i / 3) - 0.5) * 3.6,
      p = ovalPointXZ(t, lane);
    assert.ok(Math.abs(k.pos.x - p.x) < 1e-9 && Math.abs(k.pos.z - p.z) < 1e-9 && k.pos.y === 0.02, 'grid slot ' + i);
    assert.ok(Math.abs(k.yaw - ovalTangentAt(t)) < 1e-6, 'grid heading ' + i);
    assert.equal(k.speed, 0);
  });
  assert.equal(race.karts[0].driver, 'human');
  assert.ok(race.karts.slice(1).every((k) => k.driver === 'ai'));
  assert.equal(TRACK_WIDTH, 13);
  console.log('PASS: oval TrackDef matches legacy geometry, lateral convention and starting grid');
}

// ------------------------------------------------------------ determinism
{
  const TICKS = 4000;
  function run(seed, splitAt) {
    let race = createRace({ seed, track: OVAL_TRACK, kartIds: KART_IDS, difficulty: 'hard' });
    const input = scriptedInputs(99);
    const checkpoints = [];
    for (let t = 0; t < TICKS; t++) {
      if (t === splitAt) {
        // Round-trip through JSON text, exactly as a network snapshot would.
        race = deserializeRace(JSON.parse(JSON.stringify(serializeRace(race))), OVAL_TRACK);
      }
      stepRace(race, [input()]);
      if (t % 500 === 0 || t === TICKS - 1) checkpoints.push(JSON.stringify(serializeRace(race)));
    }
    return checkpoints;
  }
  const a = run(12345, -1),
    b = run(12345, -1),
    c = run(12345, 1800);
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i], b[i], 'same seed + inputs must give identical snapshots (checkpoint ' + i + ')');
    assert.equal(a[i], c[i], 'snapshot restore mid-race must not change the outcome (checkpoint ' + i + ')');
  }
  // Snapshots are plain JSON.
  const race = createRace({ seed: 'race-0xabc', track: OVAL_TRACK, kartIds: KART_IDS });
  for (let i = 0; i < 300; i++) stepRace(race, [{ steer: 0.3, throttle: true, brake: false, drift: i % 90 < 40 }]);
  const snap = serializeRace(race);
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
  assert.throws(() => deserializeRace({ ...snap, trackId: 'other' }, OVAL_TRACK));
  assert.throws(() => deserializeRace({ ...snap, version: 999 }, OVAL_TRACK));
  assert.equal(raceTime(race), 300 / 60);
  console.log(`PASS: determinism over ${TICKS} ticks with scripted inputs, JSON snapshot round-trip mid-race`);
}

// ------------------------------------------------------------ CPU tape (online client replays, 2026-11-28)
{
  // A tick stepped with an empty tape writes the CPUs' inputs into it; stepping the same tick again from the same
  // state with that tape (as the online client replays) must give the same race as working them out again.
  const race = createRace({ seed: 'tape', track: OVAL_TRACK, kartIds: KART_IDS, difficulty: 'hard' });
  const input = scriptedInputs(7);
  for (let t = 0; t < 600; t++) stepRace(race, [input()]);
  const saved = JSON.stringify(serializeRace(race));
  const tapes = [],
    inputs = [];
  for (let t = 0; t < 120; t++) {
    const tape = [];
    inputs.push(input());
    stepRace(race, [inputs[t]], tape);
    tapes.push(tape);
  }
  assert.ok(
    tapes.every((tape) => tape.filter(Boolean).length === KART_IDS.length - 1),
    'every racing CPU is on the tape',
  );
  assert.ok(
    tapes.every((tape) => tape[0] === undefined),
    'the human kart is not on the tape',
  );
  const fresh = JSON.stringify(serializeRace(race));
  const replay = deserializeRace(JSON.parse(saved), OVAL_TRACK);
  for (let t = 0; t < 120; t++) stepRace(replay, [inputs[t]], tapes[t]);
  assert.equal(JSON.stringify(serializeRace(replay)), fresh, 'a replay from the tape lands on the same race');
  console.log('PASS: CPU tape: 120 ticks replayed from the recorded CPU inputs give the same race');
}

// ------------------------------------------------------------ AI races on the oval
for (const difficulty of ['easy', 'hard']) {
  const { race, counts } = runAiRace(OVAL_TRACK, difficulty);
  assert.ok(counts.padBoost > 0 && counts.landing > 0 && counts.drift > 0, 'race exercised pads, jumps and drifts');
  console.log(
    `PASS: 6-AI oval race (${difficulty}) finished in ${raceTime(race).toFixed(1)} s, ` +
      `order ${ranking(race)
        .map((i) => race.karts[i].kartId)
        .join(' > ')}, no NaN, all inside guardrails`,
  );
}

// ------------------------------------------------------------ input sanitisation
{
  const neutral = { steer: 0, throttle: false, brake: false, drift: false };
  assert.deepEqual(sanitizeInputs(undefined), neutral);
  assert.deepEqual(sanitizeInputs(null), neutral);
  assert.deepEqual(sanitizeInputs('steer'), neutral);
  assert.deepEqual(sanitizeInputs({ steer: NaN }), neutral);
  assert.deepEqual(sanitizeInputs({ steer: Infinity }), neutral);
  assert.deepEqual(sanitizeInputs({ steer: -Infinity }), neutral);
  assert.deepEqual(sanitizeInputs({ steer: '1' }), neutral);
  assert.deepEqual(sanitizeInputs({ steer: -0 }), neutral);
  assert.equal(sanitizeInputs({ steer: 7 }).steer, 1);
  assert.equal(sanitizeInputs({ steer: -1e300 }).steer, -1);
  assert.equal(sanitizeInputs({ steer: 0.25 }).steer, 0.25);
  assert.deepEqual(sanitizeInputs({ throttle: 'yes', brake: {}, drift: [1] }), neutral);
  assert.deepEqual(sanitizeInputs({ throttle: 1, brake: 0.4, drift: NaN }), {
    steer: 0,
    throttle: true,
    brake: false,
    drift: false,
  });
  assert.equal(sanitizeInputs({ throttle: true }).throttle, true);
  // Hostile inputs fed straight into the sim behave exactly like their sanitised form.
  const hostile = [
    { steer: NaN, throttle: '1' },
    { steer: 1e9, throttle: true, drift: 1 },
    { steer: -Infinity, brake: true },
    null,
    { steer: Number.MAX_VALUE, throttle: true },
    { steer: 0.5, throttle: true, drift: true, __proto__: { steer: -1 } },
  ];
  const a = createRace({ seed: 5, track: OVAL_TRACK, kartIds: KART_IDS });
  const b = createRace({ seed: 5, track: OVAL_TRACK, kartIds: KART_IDS });
  for (let t = 0; t < 1200; t++) {
    const raw = hostile[Math.floor(t / 50) % hostile.length];
    stepRace(a, [raw]);
    stepRace(b, [sanitizeInputs(raw)]);
    assertFiniteDeep(serializeRace(a));
  }
  assert.equal(JSON.stringify(serializeRace(a)), JSON.stringify(serializeRace(b)));
  for (const k of a.karts) assert.ok(Math.abs(k.steer) <= 1);
  // A missing input record means neutral.
  const c = createRace({ seed: 5, track: OVAL_TRACK, kartIds: KART_IDS });
  for (let t = 0; t < 120; t++) stepRace(c);
  assert.equal(c.karts[0].speed, 0, 'no input = no throttle');
  console.log('PASS: input sanitisation (NaN/Infinity/strings/objects/out-of-range) and hostile inputs in the sim');
}

// ------------------------------------------------------------ lap integrity
{
  // Steering helper: pure pursuit toward a point `ahead` metres along the track.
  function pursue(race, i, ahead, throttle = true) {
    const k = race.karts[i],
      track = race.track;
    const loc = track.nearest(k.pos.x, k.pos.z, k.progress);
    const target = track.sample(loc.progress + ahead / track.length, 0);
    const heading = Math.atan2(target.x - k.pos.x, target.z - k.pos.z);
    const error = Math.atan2(Math.sin(heading - k.yaw), Math.cos(heading - k.yaw));
    return { steer: Math.max(-1, Math.min(1, -error / 0.55)), throttle, brake: false, drift: false };
  }
  // 1. Driving backwards (turned around) for a long time never gains laps.
  {
    const race = createRace({ seed: 3, track: OVAL_TRACK, kartIds: KART_IDS, drivers: ['human'] });
    const k = race.karts[0],
      start = k.total;
    k.yaw += Math.PI;
    let minTotal = start;
    for (let t = 0; t < 60 * 90; t++) {
      stepRace(race, [pursue(race, 0, -14)]);
      assert.ok(k.total <= start + 0.01, 'driving backwards must not add progress');
      minTotal = Math.min(minTotal, k.total);
    }
    assert.ok(!k.finished);
    assert.ok(minTotal < -1.5, 'kart really did drive backwards more than a lap (' + minTotal.toFixed(2) + ')');
    assert.equal(currentLap(race, k), 1);
    // Turning around again: every backwards metre must be driven back first.
    k.yaw += Math.PI;
    k.speed = 0;
    k.vel = { x: 0, y: 0, z: 0 };
    for (let t = 0; t < 60 * 60 && k.total < start + 0.5; t++) stepRace(race, [pursue(race, 0, 14)]);
    assert.ok(!k.finished, 'cannot finish after erasing a backwards deficit in 60 s');
  }
  // 2. Crossing the start line back and forth (jiggling) gains nothing.
  {
    const race = createRace({ seed: 4, track: OVAL_TRACK, kartIds: KART_IDS, drivers: ['human'] });
    const k = race.karts[0],
      track = race.track;
    const lineA = track.sample(wrap01(-3 / track.length), 0),
      lineB = track.sample(3 / track.length, 0);
    for (let t = 0; t < 6000; t++) {
      const p = t % 2 ? lineA : lineB;
      k.pos.x = p.x;
      k.pos.z = p.z;
      k.speed = 0;
      k.vel = { x: 0, y: 0, z: 0 };
      stepRace(race, []);
      assert.ok(k.total < 0.02, 'line jiggling must not accumulate laps (total ' + k.total + ')');
    }
    assert.ok(!k.finished);
  }
  // 3. Teleporting far ahead (cheating client / desync) is not counted.
  {
    const race = createRace({ seed: 4, track: OVAL_TRACK, kartIds: KART_IDS, drivers: ['human'] });
    const k = race.karts[0],
      before = k.total;
    const far = race.track.sample(0.45, 0);
    k.pos.x = far.x;
    k.pos.z = far.z;
    stepRace(race, []);
    assert.ok(Math.abs(k.total - before) < 0.01, 'a large jump in progress must be ignored');
  }
  // 4. An honest driver does complete the race, finishing ON the line.
  {
    const race = createRace({ seed: 8, track: OVAL_TRACK, kartIds: KART_IDS, drivers: ['human'] });
    const k = race.karts[0];
    let lapsSeen = new Set();
    for (let t = 0; t < MAX_TICKS && !k.finished; t++) {
      stepRace(race, [pursue(race, 0, 20)]);
      lapsSeen.add(currentLap(race, k));
    }
    assert.ok(k.finished, 'honest driver finishes');
    assert.deepEqual([...lapsSeen].sort(), [1, 2, 3]);
    assert.ok(
      Math.abs(progressDelta(k.progress, 0)) * race.track.length < 1.5,
      'finish registered at the start/finish line',
    );
    // Kart 0 raced five AI rivals; its position is its finish order.
    assert.ok(k.finishPlace >= 1);
    assert.equal(racePosition(race, 0), k.finishPlace);
  }
  console.log('PASS: lap integrity (reverse driving, line jiggling, teleport, honest finish on the line)');
}

// ------------------------------------------------------------ dummy sloped circle track
// A circle with real elevation (a 5 m crest and dip), variable width, a
// static obstacle, a boost strip, and a time-driven lateral-gliding hazard.
// Proves the sim only depends on the TrackDef abstraction.
const R = 70;
const circleHalfWidth = (p) => 8 + 2 * Math.cos(2 * TAU * p);
const circleHeight = (a) => 5 * Math.sin(a) + 1.5 * Math.sin(3 * a);
const SLOPED_CIRCLE = {
  id: 'test-sloped-circle',
  length: TAU * R,
  laps: 2,
  nearest(x, z) {
    const a = Math.atan2(z, x),
      r = Math.hypot(x, z);
    return { progress: wrap01(a / TAU), lateral: r - R, distance: Math.abs(r - R) };
  },
  sample(progress, lateral) {
    const a = progress * TAU,
      r = R + lateral;
    return { x: r * Math.cos(a), y: circleHeight(a), z: r * Math.sin(a) };
  },
  // Counter-clockwise in x/z: forward = (-sin a, cos a) => yaw = -a.
  heading(progress) {
    return Math.atan2(-Math.sin(progress * TAU), Math.cos(progress * TAU));
  },
  halfWidthAt: circleHalfWidth,
  guardrailAt(p) {
    const w = circleHalfWidth(p) + 1;
    return { min: -w, max: w };
  },
  surfaceHeightAt(x, z) {
    return circleHeight(Math.atan2(z, x));
  },
  boostPads: [{ start: 0.3, end: 0.31, lateralMin: -6, lateralMax: 6 }],
  obstacles: [{ x: R * Math.cos(TAU * 0.6), z: R * Math.sin(TAU * 0.6), radius: 1 }],
  ramps: [],
  hazards: [
    {
      id: 'jelly-1',
      kind: 'jellyfish',
      radius: 1.2,
      // Glides across the road: lateral = 5 sin(tick/90).
      positionAt(tick) {
        const a = TAU * 0.8,
          lat = 5 * Math.sin(tick / 90);
        return { x: (R + lat) * Math.cos(a), z: (R + lat) * Math.sin(a) };
      },
    },
  ],
  startGrid: Array.from({ length: 6 }, (_, i) => ({
    progress: wrap01((-4 - (i % 3) * 6) / (TAU * R)),
    lateral: (Math.floor(i / 3) - 0.5) * 4,
  })),
};
{
  // Hazard motion is a pure function of tick.
  assert.deepEqual(hazardPositions(SLOPED_CIRCLE, 1234), hazardPositions(SLOPED_CIRCLE, 1234));
  const race = createRace({ seed: 11, track: SLOPED_CIRCLE, kartIds: KART_IDS, difficulty: 'hard', drivers: ALL_AI });
  assert.equal(race.laps, 2, 'laps default to the track');
  let maxY = -Infinity,
    minY = Infinity;
  const counts = {};
  while (!race.finished && race.tick < MAX_TICKS) {
    for (const e of stepRace(race)) counts[e.type] = (counts[e.type] || 0) + 1;
    assertFiniteDeep(serializeRace(race));
    assertInsideGuardrails(race);
    for (const k of race.karts) {
      if (k.finished) continue;
      const ground = SLOPED_CIRCLE.surfaceHeightAt(k.pos.x, k.pos.z);
      if (!k.airborne) assert.ok(Math.abs(k.pos.y - ground) < 1e-9, 'grounded kart follows the slope');
      else assert.ok(k.pos.y >= ground - 1e-9, 'airborne kart above the surface');
      maxY = Math.max(maxY, k.pos.y);
      minY = Math.min(minY, k.pos.y);
    }
  }
  assert.ok(race.finished, 'AI race on the sloped circle finishes');
  assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6]);
  assert.ok(
    maxY > 4 && minY < -4,
    'karts actually climbed and descended (' + minY.toFixed(1) + '..' + maxY.toFixed(1) + ')',
  );
  assert.ok(counts.padBoost > 0, 'boost strip triggered on the custom track');
  console.log(
    `PASS: 6-AI race on dummy sloped circle finished in ${raceTime(race).toFixed(1)} s ` +
      `(elevation ${minY.toFixed(1)}..${maxY.toFixed(1)} m, ${counts.impact ?? 0} impacts)`,
  );
}
assert.equal(DT, 1 / 60);
