import assert from 'node:assert/strict';
import { TRACK_WIDTH } from '../src/testTrack.ts';
import {
  CORAL_CITY_CONTROL_POINTS,
  CORAL_CITY_ROAD_WIDTH,
  CORAL_CITY_LENGTH_METRES,
  CORAL_CITY_TARGET_LAP_SECONDS,
  CORAL_CITY_SECTORS,
  CORAL_CITY_HAZARD_DESIGNS,
  coralCityPoint,
  coralCityHeading,
  nearestCoralCity,
} from '../src/coralCityCircuit.ts';

assert.ok(CORAL_CITY_ROAD_WIDTH > TRACK_WIDTH + 4, 'Coral City must be significantly wider than the oval');
assert.ok(
  CORAL_CITY_LENGTH_METRES >= 1850 && CORAL_CITY_LENGTH_METRES <= 2200,
  'Course length must be in the rough 80s design envelope, not assumed calibrated',
);
assert.equal(CORAL_CITY_TARGET_LAP_SECONDS, 80);
assert.ok(CORAL_CITY_CONTROL_POINTS.length >= 16, 'route needs authored changes of pace');

const start = coralCityPoint(0),
  again = coralCityPoint(1);
assert.ok(start.distanceTo(again) < 1e-7, 'course centreline must close exactly');
for (let i = 0; i < 256; i++) {
  const u = i / 256,
    p = coralCityPoint(u);
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
  assert.ok(Number.isFinite(coralCityHeading(u)));
  const nearest = nearestCoralCity(p);
  assert.ok(nearest.distance < 1, 'nearest-road query must locate on-road points');
  assert.ok(Math.abs(nearest.lane) < 1, 'centreline lane must stay near zero');
}
for (const sector of CORAL_CITY_SECTORS) assert.ok(sector.from >= 0 && sector.to <= 1 && sector.to > sector.from);
for (const hazard of CORAL_CITY_HAZARD_DESIGNS) {
  assert.ok(hazard.progress >= 0 && hazard.progress < 1, 'hazard must be on route');
  assert.ok(
    Math.abs(hazard.lane) <= CORAL_CITY_ROAD_WIDTH / 2 - 3,
    'reserve at least 3 m between hazard marker and road edge',
  );
}
// A basic regression check for unintended crossing of separate centreline arcs.
const samples = Array.from({ length: 320 }, (_, i) => coralCityPoint(i / 320));
function crosses(a, b, c, d) {
  const orient = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const o1 = orient(a, b, c),
    o2 = orient(a, b, d),
    o3 = orient(c, d, a),
    o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}
for (let i = 0; i < samples.length; i++) {
  for (let j = i + 2; j < samples.length; j++) {
    if (i === 0 && j === samples.length - 1) continue;
    if (crosses(samples[i], samples[(i + 1) % samples.length], samples[j], samples[(j + 1) % samples.length]))
      throw Error('Course centreline crosses itself at sampled arcs ' + i + ' and ' + j);
  }
}
console.log(
  'Coral City route contract PASS:',
  Math.round(CORAL_CITY_LENGTH_METRES) + ' m centreline,',
  CORAL_CITY_ROAD_WIDTH + ' m wide,',
  CORAL_CITY_SECTORS.length + ' districts',
);
