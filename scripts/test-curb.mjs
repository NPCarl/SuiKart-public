// Curb: riding the red/white strip at the road edge caps top speed at 85%.
// Run: node --experimental-strip-types scripts/test-curb.mjs
import assert from 'node:assert/strict';
import { createRace, stepRace, CURB_SPEED_FACTOR, CURB_ZONE } from '../shared/sim/race.ts';
import { CORAL_CITY_TRACK as T } from '../shared/sim/tracks/coralCity.ts';
import { OVAL_TRACK } from '../shared/sim/tracks/oval.ts';

const GAS = { steer: 0, throttle: true, brake: false, drift: false };
// Hold the kart on a fixed lateral line (centre or curb) down the track and measure its settled speed:
// the median over unboosted, grounded ticks after the launch (the oval's boost pads and the slow
// launch, see ACCEL_STRETCH, must not move the result).
function settled(track, lateralFromEdge) {
  const r = createRace({ seed: 1, track, kartIds: ['shell'], drivers: ['human'] });
  const k = r.karts[0];
  const speeds = [];
  for (let t = 0; t < 60 * 40; t++) {
    const hw = track.halfWidthAt(k.progress);
    const lat = lateralFromEdge === null ? 0 : hw - lateralFromEdge;
    const p = track.sample(k.progress, lat);
    k.pos.x = p.x;
    k.pos.z = p.z;
    k.pos.y = p.y;
    k.yaw = track.heading(k.progress);
    k.vel.x = Math.sin(k.yaw) * k.speed;
    k.vel.z = Math.cos(k.yaw) * k.speed;
    stepRace(r, [GAS]);
    if (t > 60 * 8 && k.boost <= 0 && !k.airborne) speeds.push(k.speed);
  }
  speeds.sort((a, b) => a - b);
  return speeds[speeds.length >> 1];
}
for (const track of [OVAL_TRACK]) {
  const centre = settled(track, null),
    curb = settled(track, CURB_ZONE * 0.5);
  const ratio = curb / centre;
  assert.ok(
    Math.abs(ratio - CURB_SPEED_FACTOR) < 0.02,
    `${track.id}: curb/centre speed ${ratio.toFixed(3)} should be ${CURB_SPEED_FACTOR}`,
  );
  console.log(
    `PASS: curb slows ${track.id} karts by ${((1 - ratio) * 100).toFixed(1)}% (centre ${(centre * 3.6).toFixed(0)} km/h, curb ${(curb * 3.6).toFixed(0)} km/h)`,
  );
}
