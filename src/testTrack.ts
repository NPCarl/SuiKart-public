import * as THREE from 'three';
// Geometry and gameplay layout of the Oval Jump Test live in the shared,
// headless simulation. This module adapts them to THREE types and owns the
// ramp rendering.
import {
  TRACK_HALF_STRAIGHT,
  TRACK_RADIUS,
  TRACK_WIDTH,
  TRACK_LENGTH,
  TEST_JUMP_RAMPS,
  ovalPointXZ,
  ovalTangentAt,
  nearestOvalXZ,
  OVAL_TRACK,
  type OvalJumpRamp,
  type OvalLocation,
} from '../shared/sim/tracks/oval.ts';
import { rampAt } from '../shared/sim/track.ts';

export { TRACK_HALF_STRAIGHT, TRACK_RADIUS, TRACK_WIDTH, TRACK_LENGTH, TEST_JUMP_RAMPS };
export type JumpRamp = OvalJumpRamp;
export type TrackLocation = OvalLocation;
export const TEST_JUMP_RAMP = TEST_JUMP_RAMPS[0];

export function ovalPoint(t: number, offset = 0): THREE.Vector3 {
  const p = ovalPointXZ(t, offset);
  return new THREE.Vector3(p.x, 0, p.z);
}
export function ovalTangent(t: number): number {
  return ovalTangentAt(t);
}
export function nearestOval(p: { x: number; z: number }): TrackLocation {
  return nearestOvalXZ(p.x, p.z);
}

export function getJumpRamp(x: number, z: number): { ramp: JumpRamp; index: number; height: number } | null {
  const hit = rampAt(OVAL_TRACK, x, z);
  return hit ? { ramp: TEST_JUMP_RAMPS[hit.index], index: hit.index, height: hit.height } : null;
}
export function jumpRampHeight(x: number, z: number): number | null {
  return getJumpRamp(x, z)?.height ?? null;
}
