import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  ovalPoint,
  ovalTangent,
  nearestOval,
  TRACK_LENGTH,
  TRACK_HALF_STRAIGHT,
  TRACK_RADIUS,
  TEST_JUMP_RAMP,
  TEST_JUMP_RAMPS,
  getJumpRamp,
  jumpRampHeight,
} from '../src/testTrack.ts';
import { advanceFlight } from '../src/airPhysics.ts';
import { suspensionPose, LANDING_SUSPENSION_DURATION } from '../src/suspension.ts';

const near = (a, b, tol = 0.001) => Math.abs(a - b) < tol;
const angleDifference = (a, b) => {
  let diff = (a - b) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return Math.abs(diff);
};

// Track centerline and nearest-point calculation must be inverse even across
// the curved/straight junctions and the wrapped start/finish seam.
for (let i = 0; i <= 1440; i++) {
  const t = (i / 1440) * Math.PI * 2;
  const p = ovalPoint(t);
  const projection = nearestOval(p);
  assert.ok(projection.d < 0.003, 'Centreline mismatch at ' + t + ': ' + projection.d);
  assert.ok(angleDifference(projection.t, t) < 0.002, 'Track projection phase discontinuity at ' + t);
  const heading = ovalTangent(t);
  const ahead = ovalPoint(t + 0.00004),
    behind = ovalPoint(t - 0.00004);
  const dx = ahead.x - behind.x,
    dz = ahead.z - behind.z;
  assert.ok(dx * Math.sin(heading) + dz * Math.cos(heading) > 0, 'Heading reversed at ' + t);
}

// The two straightaways really are straight, unlike the old ellipse.
const x = 12,
  r = TEST_JUMP_RAMP;
const tUpper = (((Math.PI * TRACK_RADIUS) / 2 + (TRACK_HALF_STRAIGHT - x)) / TRACK_LENGTH) * 2 * Math.PI;
const upper = ovalPoint(tUpper);
assert.ok(near(upper.x, x) && near(upper.z, TRACK_RADIUS));
assert.ok(near(jumpRampHeight(r.startX, r.z), 0));
assert.ok(near(jumpRampHeight(r.endX, r.z), r.rise));
assert.equal(jumpRampHeight(r.endX - 0.01, r.z), null);
assert.equal(jumpRampHeight((r.startX + r.endX) / 2, r.z + r.width), null);
assert.equal(jumpRampHeight((r.startX + r.endX) / 2, -TRACK_RADIUS), null);
// The second ramp launches in the opposite (+X) direction on the lower straight.
// It has no boost pad before its entry.
const noBoost = TEST_JUMP_RAMPS[1];
assert.equal(noBoost.id, 'unboosted');
assert.ok(noBoost.endX > noBoost.startX, 'Second ramp faces direction of lower straight');
assert.ok(near(jumpRampHeight(noBoost.startX, noBoost.z), 0));
assert.ok(near(jumpRampHeight(noBoost.endX, noBoost.z), noBoost.rise));
assert.ok(near(getJumpRamp((noBoost.startX + noBoost.endX) / 2, noBoost.z)?.height, noBoost.rise / 2));
assert.equal(jumpRampHeight(noBoost.endX + 0.01, noBoost.z), null);
assert.equal(jumpRampHeight(noBoost.startX - 0.01, noBoost.z), null);
assert.equal(jumpRampHeight((noBoost.startX + noBoost.endX) / 2, noBoost.z - noBoost.width), null);
const lastPadT = 5.25;
const lastPad = ovalPoint(lastPadT);
assert.ok(
  lastPad.x > noBoost.endX + 20 && lastPad.z < 0,
  'Last boost pad must appear AFTER the no-boost ramp, never ahead of it',
);

// Simulate a fast and a boosted launch from the same ramp lip, with repeated
// "gas", "brake" and "steer" requests intentionally ABSENT from flight physics.
function simulate(speed) {
  const position = new THREE.Vector3(r.endX, 0.02 + r.rise, r.z);
  const velocity = new THREE.Vector3(-speed, 0, 0);
  let vy = (speed * r.rise) / (r.startX - r.endX);
  let bounced = false,
    landed = false,
    impactCount = 0;
  let previousX = position.x;
  let frames = 0;
  while (!landed && frames++ < 400) {
    const flight = advanceFlight(position, velocity, vy, 1 / 120, () => 0.02, bounced);
    assert.ok(near(position.x - previousX, -speed / 120, 1e-7), 'Horizontal velocity changed in air');
    previousX = position.x;
    vy = flight.verticalSpeed;
    if (flight.firstImpactSpeed) {
      assert.equal(bounced, false, 'Repeat bounce');
      bounced = true;
      impactCount++;
    }
    landed = flight.landed;
  }
  assert.ok(landed, 'Kart did not land');
  assert.equal(impactCount, 1, 'Should compress and rebound once');
  assert.ok(position.y >= 0.02 - 1e-8, 'Ground penetration');
  return { travel: r.endX - position.x, frames };
}
const ordinary = simulate(26),
  boosted = simulate(36);
assert.ok(boosted.travel > ordinary.travel * 1.25, 'Boosted velocity must carry further while airborne');
console.log(
  'PASS: stadium curve/straight geometry, ramp, locked airborne speed and heading, boosted jump carry, single landing rebound',
);
// Suspension starts with clear tire/body compression, rebounds upwards,
// produces a visible (but smaller) second bounce, and never clips the road.
const impact = suspensionPose(0, 1);
const firstRebound = suspensionPose(0.087, 1);
const secondRebound = suspensionPose(0.437, 1);
const lateRebound = suspensionPose(0.785, 1);
assert.ok(impact.verticalScale < 0.85 && near(impact.lift, 0), 'Impact should squash first');
assert.ok(firstRebound.lift > 0.4, 'First suspension rebound should be clearly visible');
assert.ok(
  secondRebound.lift > 0.19 && secondRebound.lift < firstRebound.lift,
  'Second rebound should be distinct and smaller',
);
assert.ok(lateRebound.lift < secondRebound.lift, 'Suspension must settle progressively');
for (let i = 0; i <= 140; i++) {
  const p = suspensionPose(i / 100, 1);
  assert.ok(p.lift >= 0, 'Suspension must not sink wheels below the road');
  assert.ok(p.verticalScale > 0.78 && p.verticalScale <= 1, 'Safe squash range');
}
const rest = suspensionPose(LANDING_SUSPENSION_DURATION, 1);
assert.deepEqual(rest, { lift: 0, verticalScale: 1 }, 'Suspension returns to true rest');
console.log('PASS: strong landing squash, visible diminishing rebound, no wheel penetration, smooth settling');
console.log('Flight distance (26 → 36 units/s):', ordinary.travel.toFixed(1), '→', boosted.travel.toFixed(1));
