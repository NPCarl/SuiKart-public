// Downpour Drift as a shared-sim TrackDef. Pure data + math: every number
// comes from downpourDriftLayout.ts, the same module the greybox renderer reads.
import { gridPads } from '../grid.ts';
import type {
  TrackDef,
  TrackPoint,
  BoostPadDef,
  HazardDef,
  GridSlot,
  RouteDef,
  SurfaceZoneDef,
  ObstacleDef,
  RampDef,
} from '../track.ts';
import type { Vec3 } from '../vec.ts';
import { wrap01 } from '../vec.ts';
import { makeRacingLine } from '../racingLine.ts';
// The deck's racing line is built at BASE_PACE (racing lines always are; the AI scales them to the race's pace).
import { BASE_PACE as S, statFactor } from '../kartStats.ts';
import { HANDLING } from '../race.ts';
import * as L from './downpourDriftLayout.ts';

const LEN = L.LENGTH;
const P = (u: number) => wrap01(u / LEN);
const main = L.MAIN_RIBBON,
  deck = L.DECK_RIBBON;
const M = L.MARKS;

const boostPads: BoostPadDef[] = L.CONVEYORS.map((c) => ({
  start: P(c.u0),
  end: P(c.u1),
  lateralMin: c.lateralMin,
  lateralMax: c.lateralMax,
  boostSeconds: 1.1,
  cooldownSeconds: 1.2,
}));

const obstacles: ObstacleDef[] = L.STATIC_OBSTACLES.map((o) => ({
  x: o.x,
  z: o.z,
  radius: o.radius,
  slowFactor: o.slowFactor,
}));

const ramps: RampDef[] = [L.rampGeometry()];

const hazards: HazardDef[] = [
  ...L.ROLLING_CANS.map((c) => ({
    id: c.id,
    kind: 'rolling-can',
    radius: L.CAN_RADIUS,
    slowFactor: 0.7,
    positionAt(tick: number) {
      const p = main.pointAt(c.u, L.canLateral(c.phase, tick));
      return { x: p.x, z: p.z };
    },
  })),
  {
    id: L.SCRUBBER.id,
    kind: 'scrubber',
    radius: L.SCRUBBER.radius,
    slowFactor: 0.7,
    positionAt(tick: number) {
      const p = main.pointAt(L.SCRUBBER.u + L.scrubberAlong(tick), L.scrubberLateral(tick));
      return { x: p.x, z: p.z };
    },
  },
];

const surfaceZones: SurfaceZoneDef[] = [
  {
    id: 'juice-spill',
    kind: 'spill',
    start: P(L.SPILL.u0),
    end: P(L.SPILL.u1),
    lateralMin: L.SPILL.lateralMin,
    lateralMax: L.SPILL.lateralMax,
    gripFactor: L.SPILL.gripFactor,
    speedFactor: L.SPILL.speedFactor,
  },
  {
    id: 'neon-goo',
    kind: 'goo',
    start: P(L.GOO.u0),
    end: P(L.GOO.u1),
    lateralMin: L.GOO.lateralMin,
    lateralMax: L.GOO.lateralMax,
    stickSeconds: L.GOO.stickSeconds,
  },
  {
    id: 'flour-dust',
    kind: 'dust',
    start: P(L.FLOUR.u0),
    end: P(L.FLOUR.u1),
    lateralMin: L.FLOUR.lateralMin,
    lateralMax: L.FLOUR.lateralMax,
    gripFactor: L.FLOUR.gripFactor,
    speedFactor: L.FLOUR.speedFactor,
  },
];

// Narrowest main road over the grid sets the lane width (shared/sim/grid.ts).
const gridHalf = Math.min(...[0, 5, 10, 15, 20, 25].map((d) => main.halfWidthAt(LEN - d)));
const startGrid: GridSlot[] = gridPads(gridHalf).map((g) => ({ progress: P(-g.behind), lateral: g.lateral }));

const mainGeo = { length: LEN, heading: (p: number) => main.headingAt(wrap01(p) * LEN) };
const mainLine = makeRacingLine(mainGeo);

// The High Road's stations are stretched onto the Low Road's span, so its
// curvature per main-route metre reads low by DECK_RATIO: correct the corner grip.
const deckGeo = { length: LEN, heading: (p: number) => deck.headingAt(p * LEN) };
// Corner speeds from the handling model itself (race.ts): steering yaw rate
// f*(0.6*S + v/60) and the grip cap lateralGrip*S^2*f, for the least agile kart
// (steering 6, f ~0.96) with a margin. The stations are stretched by DECK_RATIO,
// so the line's curvature reads low by that factor: correct it first.
const DECK_STEER = statFactor('steering', 6) * 0.86; // margin for the deck (8.60 m since 2026-11-23; all karts finish; High Road a little faster)
function deckCornerSpeed(kappaPerMainMetre: number): number {
  const kappa = kappaPerMainMetre / Math.min(1, L.DECK_RATIO);
  const yaw = kappa > DECK_STEER / 60 ? (0.6 * S * DECK_STEER) / (kappa - DECK_STEER / 60) : Infinity;
  const grip = Math.sqrt((HANDLING.lateralGrip * S * S * DECK_STEER) / kappa);
  return Math.min(yaw, grip);
}
const deckLine = makeRacingLine(deckGeo, {
  start: P(L.DECK_START_U - 6),
  end: P(L.MERGE_END_U),
  cornerSpeed: deckCornerSpeed,
});

const NO_RAILS = { min: -1e6, max: 1e6 };
export const HIGH_ROAD: RouteDef = {
  id: 1,
  name: 'High Road',
  start: P(L.DECK_START_U),
  end: P(L.MERGE_END_U),
  elevated: true,
  cpuLaneHold: true,
  respawn: { progress: P(L.DECK_START_U + 6), lateral: 0 },
  entry: {
    approachStart: P(M.forkTurn),
    approachEnd: P(M.rampStart + 4),
    lateral: L.RAMP_LATERAL,
    halfWidth: L.RAMP_WIDTH / 2,
  },
  nearest(x: number, z: number, hint?: number): TrackPoint {
    const n = deck.nearest(x, z, hint === undefined ? undefined : hint * LEN);
    return { progress: n.u / LEN, lateral: n.lateral, distance: n.distance };
  },
  sample: (p: number, l: number): Vec3 => deck.pointAt(p * LEN, l),
  heading: (p: number) => deck.headingAt(p * LEN),
  halfWidthAt: (p: number) => deck.halfWidthAt(p * LEN),
  guardrailAt: () => NO_RAILS,
  surfaceHeightAt: (_x: number, _z: number, p: number) => deck.elevationAt(p * LEN),
  racingLine: deckLine,
};

export const DOWNPOUR_TRACK: TrackDef = {
  id: L.DOWNPOUR_ID,
  length: LEN,
  laps: 3,
  nearest(x: number, z: number, hint?: number): TrackPoint {
    const n = main.nearest(x, z, hint === undefined ? undefined : hint * LEN);
    return { progress: wrap01(n.u / LEN), lateral: n.lateral, distance: n.distance };
  },
  sample: (p: number, l: number): Vec3 => main.pointAt(wrap01(p) * LEN, l),
  heading: (p: number) => main.headingAt(wrap01(p) * LEN),
  halfWidthAt: (p: number) => main.halfWidthAt(wrap01(p) * LEN),
  guardrailAt: (p: number) => L.mainRails(wrap01(p) * LEN),
  surfaceHeightAt: () => 0,
  boostPads,
  obstacles,
  ramps,
  hazards,
  startGrid,
  surfaceZones,
  // Rows of item pickups (items races only; see scripts/item-row-rules.mjs for the placement rules), in metres round the lap.
  itemRows: [{ progress: 900 / LEN }, { progress: 1872 / LEN }, { progress: 2700 / LEN }],
  routes: [HIGH_ROAD],
  racingLine: mainLine,
};
