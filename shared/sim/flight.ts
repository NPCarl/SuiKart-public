import type { Vec3 } from './vec.ts';
import { SPEED_SCALE as S } from './kartStats.ts';

// Flight mechanics are independent of input and kart stats. This guarantees
// that boost-derived forward momentum survives takeoff, and that holding gas,
// brake or steering cannot alter a kart's in-air trajectory.
/** Gravity on a kart in the air (m/s^2), at the current pace. */
export function jumpGravity(): number {
  return 23 * S * S;
}
/** Landing faster than this (m/s, downward) bounces once. */
export function landingBounceThreshold(): number {
  return 5.5 * S;
}
export type FlightResult = {
  verticalSpeed: number;
  firstImpactSpeed: number;
  landed: boolean;
};
export function advanceFlight(
  position: Vec3,
  horizontalVelocity: Vec3,
  verticalSpeed: number,
  dt: number,
  groundAt: (x: number, z: number) => number,
  bouncedOnce: boolean,
): FlightResult {
  // Horizontal momentum is immutable throughout flight. There is no engine,
  // steering input, braking, road friction, or artificial aerodynamic drag.
  position.x += horizontalVelocity.x * dt;
  position.y += horizontalVelocity.y * dt;
  position.z += horizontalVelocity.z * dt;
  const landingY = groundAt(position.x, position.z);
  const vy = verticalSpeed - jumpGravity() * dt;
  position.y += vy * dt;
  if (position.y > landingY || vy >= 0) {
    return { verticalSpeed: vy, firstImpactSpeed: 0, landed: false };
  }
  const impact = -vy;
  position.y = landingY;
  if (!bouncedOnce && impact > landingBounceThreshold()) {
    // More responsive tire recoil: one visible hop on first contact, then settle.
    // Retains a strict single-rebound limit rather than a rubber-ball loop.
    return {
      verticalSpeed: Math.min(3.55 * S, impact * 0.23),
      firstImpactSpeed: impact,
      landed: false,
    };
  }
  return { verticalSpeed: 0, firstImpactSpeed: 0, landed: true };
}
