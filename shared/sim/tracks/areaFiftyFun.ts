// Area Fifty-Fun as a shared-sim TrackDef. Pure data + math: every number
// comes from areaFiftyFunLayout.ts, the same module the renderer reads.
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
import * as L from './areaFiftyFunLayout.ts';

const LEN = L.LENGTH;
const P = (u: number) => wrap01(u / LEN);
const main = L.MAIN_RIBBON,
  deck = L.DECK_RIBBON;
const M = L.MARKS;

const boostPads: BoostPadDef[] = L.BOOST_PADS.map((b) => ({
  start: P(b.u0),
  end: P(b.u1),
  lateralMin: b.lateralMin,
  lateralMax: b.lateralMax,
  boostSeconds: 1.15,
  cooldownSeconds: 1.2,
}));

/** Saucer islands in the hairpins: solid rings round the parked saucers. */
const obstacles: ObstacleDef[] = L.PARKED_SAUCERS.map((s) => ({
  x: s.x,
  z: s.z,
  radius: L.SAUCER_ISLAND_RADIUS,
  slowFactor: 0.6,
}));

const ramps: RampDef[] = [L.rampGeometry(), L.hatchHopGeometry()];

const at = (u: number, lateral: number) => {
  const p = main.pointAt(u, lateral);
  return { x: p.x, z: p.z, y: p.y };
};
const hazards: HazardDef[] = [
  // Pumplians: cross from side doorways (one runs, one walks).
  ...L.ALIENS.map((a) => ({
    id: a.id,
    kind: 'alien',
    radius: L.ALIEN_RADIUS,
    slowFactor: 0.78,
    positionAt(tick: number) {
      return at(a.u, L.alienState(a, tick).lateral);
    },
  })),
  // Containment doors: a row of discs across each sliding door (both shut together).
  ...([1, -1] as const).flatMap((side) =>
    L.DOOR_BODY_OFFSETS.map((_d, i) => ({
      id: 'door-' + (side > 0 ? 'left' : 'right') + '#' + i,
      kind: 'containment-door',
      radius: L.DOORS.bodyRadius,
      slowFactor: 0.74,
      positionAt(tick: number) {
        const q = L.doorBodyAt(side, i, tick);
        return at(q.u, q.lateral);
      },
    })),
  ),
  // Security tugs crossing the corridor (parked in their wall garages between runs).
  ...L.TUGS.flatMap((g) =>
    L.TUG_BODY_OFFSETS.map((o, i) => ({
      id: (g.id === 'tug-1' ? 'tug' : g.id) + '#' + i,
      kind: 'tug',
      radius: L.TUG.bodyRadius,
      slowFactor: 0.74,
      positionAt(tick: number) {
        const s = L.tugState(tick, g.phase);
        return at(g.u, s.lateral + o * s.dir);
      },
    })),
  ),
  // Drums rolling down the corkscrew (parked inside the top wall between runs).
  ...L.DRUMS.map((d) => ({
    id: d.id,
    kind: 'drum',
    radius: L.DRUM_RADIUS,
    slowFactor: 0.8,
    positionAt(tick: number) {
      const u = L.drumU(d.phase, tick);
      return u === null ? at(L.DRUM_U0 - 6, L.HALF_TUNNEL + L.RAIL_OFFSET + 3) : at(u, d.lateral);
    },
  })),
  // Tumbleweeds bouncing across Motel Row.
  ...L.TUMBLEWEEDS.map((t) => ({
    id: t.id,
    kind: 'tumbleweed',
    radius: L.TUMBLEWEED_RADIUS,
    slowFactor: 0.82,
    positionAt(tick: number) {
      return at(t.u, L.tumbleweedLateral(t.phase, tick));
    },
  })),
];

const surfaceZones: SurfaceZoneDef[] = [
  {
    id: 'toxic-spill',
    kind: 'toxic',
    start: P(L.TOXIC.u0),
    end: P(L.TOXIC.u1),
    lateralMin: L.TOXIC.lateralMin,
    lateralMax: L.TOXIC.lateralMax,
    stickSeconds: L.TOXIC.stickSeconds,
  },
  {
    id: 'gravity-zone',
    kind: 'gravity',
    start: P(L.GRAVITY_ZONE.u0),
    end: P(L.GRAVITY_ZONE.u1),
    lateralMin: L.GRAVITY_ZONE.lateralMin,
    lateralMax: L.GRAVITY_ZONE.lateralMax,
    speedFactor: L.GRAVITY_ZONE.speedFactor,
    overspeedBleed: L.GRAVITY_ZONE.overspeedBleed,
    activeAt: L.gravityActive,
  },
];

// Narrowest main road over the grid sets the lane width (shared/sim/grid.ts).
const gridHalf = Math.min(...[0, 5, 10, 15, 20, 25].map((d) => main.halfWidthAt(LEN - d)));
const startGrid: GridSlot[] = gridPads(gridHalf).map((g) => ({ progress: P(-g.behind), lateral: g.lateral }));

const mainGeo = { length: LEN, heading: (p: number) => main.headingAt(wrap01(p) * LEN) };
const mainLine = makeRacingLine(mainGeo);

// The Catwalk's stations are mapped onto the floor's span, so its curvature per
// main-route metre reads off by DECK_RATIO: correct it, and take corners at a
// speed the least agile kart can hold (no railings).
const deckGeo = { length: LEN, heading: (p: number) => deck.headingAt(p * LEN) };
const DECK_STEER = statFactor('steering', 6) * 0.86;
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
export const CATWALK: RouteDef = {
  id: 1,
  name: 'Catwalk',
  start: P(L.DECK_START_U),
  end: P(L.MERGE_END_U),
  elevated: true,
  respawn: { progress: P(L.DECK_START_U + 6), lateral: 0 },
  // Owner: falling off the Catwalk onto the Hangar Floor keeps you racing.
  safeDrop: true,
  entry: {
    approachStart: P(M.passage),
    approachEnd: P(M.rampLip + 1),
    lateral: L.RAMP_LATERAL,
    halfWidth: L.RAMP_WIDTH / 2,
    // Owner: both routes fair. Hard CPUs split roughly evenly; Easy CPUs stay on the floor.
    cpuChance: { hard: 0.5 },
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

export const FIFTYFUN_TRACK: TrackDef = {
  id: L.FIFTYFUN_ID,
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
  surfaceHeightAt: (_x: number, _z: number, p: number) => main.elevationAt(wrap01(p) * LEN),
  boostPads,
  obstacles,
  ramps,
  hazards,
  startGrid,
  surfaceZones,
  // Rows of item pickups (items races only; see scripts/item-row-rules.mjs for the placement rules), in metres round the lap.
  itemRows: [{ progress: 958 / LEN }, { progress: 1975 / LEN }, { progress: 3200 / LEN }],
  routes: [CATWALK],
  racingLine: mainLine,
};
