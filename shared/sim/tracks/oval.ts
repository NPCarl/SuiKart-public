// Oval Jump Test: a stadium oval measured along its centreline
// (counterclockwise): 108 m parallel straights joined by two 28 m-radius
// semicircles. Pure geometry + gameplay layout; rendering lives in src/.
import * as Exact from '../exactMath.ts';
import type { TrackDef, TrackPoint, RampDef, ObstacleDef, BoostPadDef, GridSlot } from '../track.ts';
import { TAU, clamp, wrap01, type Vec3 } from '../vec.ts';

export const TRACK_HALF_STRAIGHT = 54;
export const TRACK_RADIUS = 28;
export const TRACK_WIDTH = 13;
/** Height of the asphalt; karts rest at this y. */
export const OVAL_SURFACE_Y = 0.02;
/** Inner faces of the guardrails sit 1.25 m beyond the road edge. */
export const OVAL_GUARDRAIL_GAP = 1.25;
const QUARTER = Math.PI * TRACK_RADIUS * 0.5;
const HALF_CIRCLE = Math.PI * TRACK_RADIUS;
const STRAIGHT = 2 * TRACK_HALF_STRAIGHT;
const LOWER_START = QUARTER + STRAIGHT + HALF_CIRCLE;
const FINAL_CURVE_START = LOWER_START + STRAIGHT;
export const TRACK_LENGTH = FINAL_CURVE_START + QUARTER;
const wrap = (n: number, m: number) => ((n % m) + m) % m;

/** Centreline point at angle-parameter t (radians, 0..2PI) offset radially outward. */
export function ovalPointXZ(t: number, offset = 0): { x: number; z: number } {
  const d = (wrap(t, TAU) / TAU) * TRACK_LENGTH;
  const r = TRACK_RADIUS + offset;
  const s = TRACK_HALF_STRAIGHT;
  if (d < QUARTER) {
    const a = d / TRACK_RADIUS;
    return { x: s + r * Exact.cos(a), z: r * Exact.sin(a) };
  }
  if (d < QUARTER + STRAIGHT) return { x: s - (d - QUARTER), z: r };
  if (d < LOWER_START) {
    const a = Math.PI / 2 + (d - QUARTER - STRAIGHT) / TRACK_RADIUS;
    return { x: -s + r * Exact.cos(a), z: r * Exact.sin(a) };
  }
  if (d < FINAL_CURVE_START) return { x: -s + (d - LOWER_START), z: -r };
  const a = Math.PI * 1.5 + (d - FINAL_CURVE_START) / TRACK_RADIUS;
  return { x: s + r * Exact.cos(a), z: r * Exact.sin(a) };
}
export function ovalTangentAt(t: number): number {
  const behind = ovalPointXZ(t - 0.0001);
  const ahead = ovalPointXZ(t + 0.0001);
  return Exact.atan2(ahead.x - behind.x, ahead.z - behind.z);
}
/** Legacy location: t in radians, d = distance, lane = signed radial offset. */
export type OvalLocation = { t: number; d: number; lane: number };
export function nearestOvalXZ(px: number, pz: number): OvalLocation {
  const s = TRACK_HALF_STRAIGHT,
    r = TRACK_RADIUS;
  let bestU = 0,
    bestD2 = Infinity,
    bestLane = 0;
  const check = (u: number, x: number, z: number, nx: number, nz: number) => {
    const dx = px - x,
      dz = pz - z,
      d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestU = u;
      bestD2 = d2;
      bestLane = dx * nx + dz * nz;
    }
  };
  const clampedX = clamp(px, -s, s);
  check(QUARTER + (s - clampedX), clampedX, r, 0, 1);
  check(LOWER_START + (clampedX + s), clampedX, -r, 0, -1);
  const rightAngle = Exact.atan2(pz, px - s);
  const right = clamp(rightAngle, -Math.PI / 2, Math.PI / 2);
  const rx = s + r * Exact.cos(right),
    rz = r * Exact.sin(right);
  const rightU = right >= 0 ? right * r : FINAL_CURVE_START + (right + Math.PI / 2) * r;
  check(rightU, rx, rz, Exact.cos(right), Exact.sin(right));
  let leftAngle = Exact.atan2(pz, px + s);
  if (leftAngle < 0) leftAngle += TAU;
  leftAngle = clamp(leftAngle, Math.PI / 2, (3 * Math.PI) / 2);
  check(
    QUARTER + STRAIGHT + (leftAngle - Math.PI / 2) * r,
    -s + r * Exact.cos(leftAngle),
    r * Exact.sin(leftAngle),
    Exact.cos(leftAngle),
    Exact.sin(leftAngle),
  );
  return { t: (wrap(bestU, TRACK_LENGTH) / TRACK_LENGTH) * TAU, d: Math.sqrt(bestD2), lane: bestLane };
}

// Two optional jump ramps on the outside lanes: the upper straight has a boost
// pad before its approach; the lower straight has NO preceding boost pad.
export type OvalJumpRamp = RampDef & {
  readonly id: 'boosted' | 'unboosted';
  /** Legacy axis-aligned fields: ramps run along X at a fixed z. */
  readonly z: number;
};
function ramp(id: OvalJumpRamp['id'], startX: number, endX: number, z: number): OvalJumpRamp {
  return { id, startX, endX, startZ: z, endZ: z, z, width: 5, rise: 2.2 };
}
export const TEST_JUMP_RAMPS: readonly OvalJumpRamp[] = [
  ramp('boosted', 23, 10, TRACK_RADIUS + 2.25),
  ramp('unboosted', -20, -7, -TRACK_RADIUS - 2.25),
];

/** Boost pad centres (radians). Last pad is deliberately AFTER the unboosted ramp. */
export const OVAL_BOOST_ANGLES: readonly number[] = [0.72, 2.63, 5.25];
/** Half angular length of a pad's trigger zone. */
const PAD_HALF_ANGLE = 0.045;
/** Foam safety barrels: [t (radians), radial lane]. */
export const OVAL_BARREL_SLOTS: ReadonlyArray<readonly [number, number]> = [
  [1.12, -2.8],
  [2.26, 2.7],
  [3.63, -2.6],
  [5.15, 2.9],
];
export const OVAL_BARREL_RADIUS = 1.1;

const half = TRACK_WIDTH / 2;
const boostPads: BoostPadDef[] = OVAL_BOOST_ANGLES.map((a) => ({
  start: wrap01((a - PAD_HALF_ANGLE) / TAU),
  end: wrap01((a + PAD_HALF_ANGLE) / TAU),
  lateralMin: -half,
  lateralMax: half,
}));
const obstacles: ObstacleDef[] = OVAL_BARREL_SLOTS.map(([t, lane]) => {
  const p = ovalPointXZ(t, lane);
  return { x: p.x, z: p.z, radius: OVAL_BARREL_RADIUS, slowFactor: 0.78 };
});
// Matches the legacy reset(): three rows of two, staggered behind the line.
const startGrid: GridSlot[] = [];
for (let i = 0; i < 12; i++) {
  const t = -0.09 - (i % 3) * 0.075,
    lane = (Math.floor(i / 3) - 0.5) * 3.6;
  startGrid.push({ progress: wrap01(t / TAU), lateral: lane });
}
const railOffset = half + OVAL_GUARDRAIL_GAP;

export const OVAL_TRACK: TrackDef = {
  id: 'oval-jump-test',
  length: TRACK_LENGTH,
  laps: 3,
  nearest(x: number, z: number): TrackPoint {
    const loc = nearestOvalXZ(x, z);
    return { progress: loc.t / TAU, lateral: loc.lane, distance: loc.d };
  },
  sample(progress: number, lateral: number): Vec3 {
    const p = ovalPointXZ(progress * TAU, lateral);
    return { x: p.x, y: OVAL_SURFACE_Y, z: p.z };
  },
  heading(progress: number): number {
    return ovalTangentAt(progress * TAU);
  },
  halfWidthAt(): number {
    return half;
  },
  guardrailAt() {
    return { min: -railOffset, max: railOffset };
  },
  surfaceHeightAt(): number {
    return OVAL_SURFACE_Y;
  },
  boostPads,
  obstacles,
  ramps: TEST_JUMP_RAMPS,
  hazards: [],
  startGrid,
};
