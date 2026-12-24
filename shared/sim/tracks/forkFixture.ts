// Fork Test: a small stadium loop used only by tests (like the Oval). It has every
// mechanic Downpour Drift needs, in a tiny package:
//
//   - a FORK on the first straight: a jump ramp at the left edge launches karts
//     onto a raised deck (the High Road, route 1); karts that stay on the floor
//     take the Low Road (route 0, the track itself);
//   - the deck CROSSES OVER the Low Road in plan view, 3 m above it;
//   - the deck has open edges (fall off = respawn), and slides back down to the
//     floor at the MERGE;
//   - the Low Road has a slippery spill patch, a timed hazard and a barrel.
//
// Numbers are in metres along the main centreline ("u"); progress = u / LENGTH.
//
// Layout lessons (carried into Downpour Drift):
//  - a boosted kart leaves a ramp at 60+ m/s and flies 50 m or more, so the deck
//    must run dead straight for that long after its front edge or fast karts
//    overshoot it. Slower karts (>= ~26 m/s at the lip) land close to the front
//    edge; slower than that they fall short;
//  - a kart cannot brake in the air, so the first deck turn needs another
//    ~25 m of straight after the landing zone or fast landings run off the edge.
import * as Exact from '../exactMath.ts';
import type {
  TrackDef,
  TrackPoint,
  RampDef,
  ObstacleDef,
  BoostPadDef,
  HazardDef,
  GridSlot,
  RouteDef,
  SurfaceZoneDef,
} from '../track.ts';
import { buildPath, makeRibbon } from '../ribbon.ts';
import { makeRacingLine } from '../racingLine.ts';
import { TAU, wrap01, type Vec3, smoothstep } from '../vec.ts';

export const FORK_STRAIGHT = 300;
export const FORK_RADIUS = 30;
export const FORK_HALF_WIDTH = 7;

// Fork layout along the first straight (u, metres).
export const RAMP_START_U = 38;
export const RAMP_LIP_U = 50;
export const RAMP_RISE = 3;
export const RAMP_WIDTH = 6;
/** Main-road lateral of the ramp centre (left side). */
export const RAMP_LATERAL = 3.5;
export const DECK_FRONT_U = 58;
export const DECK_HEIGHT = 3;
export const DECK_HALF_WIDTH = 5;
/** The deck runs straight (over the ramp's lane) until here: the landing zone. */
export const SWEEP_START_U = 125;
export const SWEEP_END_U = 155;
/** Station where the deck passes over the main centreline (above the barrel). */
export const CROSSOVER_U = 140;
/** Chicane on the deck, then the return to the centreline. */
export const WEAVE_START_U = 155;
export const WEAVE_END_U = 185;
export const MERGE_START_U = 195;
export const MERGE_END_U = 215;
/** Where the main loop's second straight begins (after the first U-turn). */
export const SECOND_STRAIGHT_U = FORK_STRAIGHT + FORK_RADIUS * Math.PI;
const ALT_START_U = 40;
/** The deck's centreline continues this far past the merge so progress keeps increasing there. */
const ALT_OVERRUN = 30;

const pts = buildPath({ x: 0, z: 0, heading: 0 }, [
  { line: FORK_STRAIGHT },
  { arc: { radius: FORK_RADIUS, angle: Math.PI } },
  { line: FORK_STRAIGHT },
  { arc: { radius: FORK_RADIUS, angle: Math.PI } },
]);
const closedLength = pts[pts.length - 1].u;
const main = makeRibbon(pts.slice(0, -1), { closed: true, closedLength, half: () => FORK_HALF_WIDTH });
export const FORK_LENGTH = closedLength;
const P = (u: number) => u / FORK_LENGTH;

/** Lateral offset (from the main centreline) of the deck centreline at station u. */
export function deckLateral(u: number): number {
  // Starts over the ramp's lane (left), sweeps across the road to the right (crossing
  // over the Low Road's centre around u=85), then returns to the centreline at the merge.
  const sweep =
    RAMP_LATERAL +
    (-4 - RAMP_LATERAL) * smoothstep(SWEEP_START_U, SWEEP_END_U, u) +
    (0 - -4) * smoothstep(WEAVE_END_U, MERGE_END_U, u);
  // A chicane on the flat part of the deck: two quick weaves, radius roughly 20 m.
  const weave =
    1.3 *
    Exact.sin(((u - WEAVE_START_U) * TAU) / 30) *
    smoothstep(WEAVE_START_U, WEAVE_START_U + 5, u) *
    (1 - smoothstep(WEAVE_END_U - 5, WEAVE_END_U, u));
  return sweep + weave;
}
/** Deck surface height at station u: flat, then a slide down to the floor at the merge. */
export function deckHeight(u: number): number {
  return u <= MERGE_START_U
    ? DECK_HEIGHT
    : DECK_HEIGHT * Math.max(0, (MERGE_END_U - u) / (MERGE_END_U - MERGE_START_U));
}
const deckHalf = (u: number) =>
  DECK_HALF_WIDTH + (FORK_HALF_WIDTH - DECK_HALF_WIDTH) * smoothstep(MERGE_START_U, MERGE_END_U, u);

const altPoints: { x: number; z: number; u: number }[] = [];
for (let u = ALT_START_U; u <= MERGE_END_U + ALT_OVERRUN + 1e-9; u += 1) {
  const c = main.pointAt(u, deckLateral(u));
  altPoints.push({ x: c.x, z: c.z, u });
}
const alt = makeRibbon(altPoints, { half: deckHalf, height: deckHeight });

const altGeo = { length: FORK_LENGTH, heading: (p: number) => alt.headingAt(p * FORK_LENGTH) };
const altLine = makeRacingLine(altGeo, { start: P(ALT_START_U), end: P(MERGE_END_U) });

const NO_RAILS = { min: -1e6, max: 1e6 };
const DECK_ROUTE: RouteDef = {
  id: 1,
  name: 'High Road',
  start: P(DECK_FRONT_U),
  end: P(MERGE_END_U),
  elevated: true,
  respawn: { progress: P(DECK_FRONT_U + 4), lateral: 0 },
  entry: { approachStart: P(4), approachEnd: P(RAMP_START_U + 4), lateral: RAMP_LATERAL, halfWidth: RAMP_WIDTH / 2 },
  nearest(x: number, z: number, hint?: number): TrackPoint {
    const n = alt.nearest(x, z, hint === undefined ? undefined : hint * FORK_LENGTH);
    return { progress: n.u / FORK_LENGTH, lateral: n.lateral, distance: n.distance };
  },
  sample: (p: number, l: number): Vec3 => alt.pointAt(p * FORK_LENGTH, l),
  heading: (p: number) => alt.headingAt(p * FORK_LENGTH),
  halfWidthAt: (p: number) => alt.halfWidthAt(p * FORK_LENGTH),
  guardrailAt: () => NO_RAILS,
  surfaceHeightAt: (_x: number, _z: number, p: number) => alt.elevationAt(p * FORK_LENGTH),
  racingLine: altLine,
};

// The ramp sits at the left of the road, pointing down the straight.
const rampStart = main.pointAt(RAMP_START_U, RAMP_LATERAL),
  rampEnd = main.pointAt(RAMP_LIP_U, RAMP_LATERAL);
const ramps: RampDef[] = [
  {
    startX: rampStart.x,
    startZ: rampStart.z,
    endX: rampEnd.x,
    endZ: rampEnd.z,
    width: RAMP_WIDTH,
    rise: RAMP_RISE,
  },
];

const boostPads: BoostPadDef[] = [
  { start: P(10), end: P(16), lateralMin: -FORK_HALF_WIDTH, lateralMax: FORK_HALF_WIDTH },
];

/** A barrel on the Low Road directly under the deck's crossover (route 0 only). */
export const BARREL_U = CROSSOVER_U;
const barrel = main.pointAt(BARREL_U, 0);
const obstacles: ObstacleDef[] = [{ x: barrel.x, z: barrel.z, radius: 1.4, slowFactor: 0.78 }];

/** Sweeper patrolling the Low Road across its width, purely a function of the tick. */
export const SWEEPER_U = 165;
const hazards: HazardDef[] = [
  {
    id: 'sweeper',
    kind: 'scrubber',
    radius: 1.6,
    positionAt(tick: number) {
      const c = main.pointAt(SWEEPER_U, 4.2 * Exact.sin(tick / 80));
      return { x: c.x, z: c.z };
    },
  },
];

/** Spill on the Low Road with a clean strip along the right edge (lateral -7..-4). */
export const SPILL_START_U = 180;
export const SPILL_END_U = 205;
export const SPILL_ZONE: SurfaceZoneDef = {
  id: 'spill',
  kind: 'spill',
  start: P(SPILL_START_U),
  end: P(SPILL_END_U),
  lateralMin: -4,
  lateralMax: 7,
  gripFactor: 0.35,
};

const startGrid: GridSlot[] = [];
for (let i = 0; i < 6; i++)
  startGrid.push({ progress: wrap01((-6 - (i % 3) * 7) / FORK_LENGTH), lateral: (Math.floor(i / 3) - 0.5) * 5 });

export const FORK_TRACK: TrackDef = {
  id: 'fork-test',
  length: FORK_LENGTH,
  laps: 2,
  nearest(x: number, z: number, hint?: number): TrackPoint {
    const n = main.nearest(x, z, hint === undefined ? undefined : hint * FORK_LENGTH);
    return { progress: wrap01(n.u / FORK_LENGTH), lateral: n.lateral, distance: n.distance };
  },
  sample: (p: number, l: number): Vec3 => main.pointAt(wrap01(p) * FORK_LENGTH, l),
  heading: (p: number) => main.headingAt(wrap01(p) * FORK_LENGTH),
  halfWidthAt: () => FORK_HALF_WIDTH,
  guardrailAt: () => ({ min: -FORK_HALF_WIDTH - 1.25, max: FORK_HALF_WIDTH + 1.25 }),
  surfaceHeightAt: () => 0,
  boostPads,
  obstacles,
  ramps,
  hazards,
  startGrid,
  surfaceZones: [SPILL_ZONE],
  routes: [DECK_ROUTE],
};

/** Station of a main-road point, for tests. */
export function forkU(progress: number): number {
  return progress * FORK_LENGTH;
}
export { main as FORK_MAIN_RIBBON, alt as FORK_DECK_RIBBON };
