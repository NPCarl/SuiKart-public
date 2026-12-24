// Tiny, allocation-light vector helpers for the headless simulation.
// Plain {x,y,z} objects keep kart state JSON-serialisable and let
// THREE.Vector3 instances be passed wherever a Vec3 is expected.
import * as Exact from './exactMath.ts';
export type Vec3 = { x: number; y: number; z: number };

export const TAU = Math.PI * 2;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

/** Same semantics as THREE.MathUtils.clamp. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
/** Smoothstep: 0 at or before `a`, 1 at or after `b`, an S-curve between (zero slope at both ends). */
export function smoothstep(a: number, b: number, u: number): number {
  const t = Math.min(1, Math.max(0, (u - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Wrap any progress value into [0,1). */
export function wrap01(p: number): number {
  return ((p % 1) + 1) % 1;
}
/** Shortest signed progress difference a-b, in (-0.5,0.5]. */
export function progressDelta(a: number, b: number): number {
  let d = a - b;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d;
}
/** Shortest signed angle a-b, in [-PI,PI]. */
export function angleDelta(a: number, b: number): number {
  return Exact.atan2(Exact.sin(a - b), Exact.cos(a - b));
}
