// Coral City Circuit as a shared-sim TrackDef. Pure data + math (no three.js):
// the geometry, hazards and boosts all come from coralCityLayout.ts, the same
// module the renderer builds its meshes from, so visuals and collision agree.
import type { TrackDef, TrackPoint, BoostPadDef, HazardDef, GridSlot, RacingLinePoint, RampDef } from '../track.ts';
import type { Vec3 } from '../vec.ts';
import * as L from './coralCityLayout.ts';

/** How long an urchin stays stuck to a kart. */
export const URCHIN_STICK_SECONDS = 3;
const LEN = L.LENGTH;
const sOf = (progress: number) => L.wrapS(progress * LEN);

// Hazard bodies are recomputed at most once per (hazard, tick).
function memoBodies(h: L.HazardDef) {
  let lastTick = NaN,
    last: L.HazardBody[] = [];
  return (tick: number) => {
    if (tick !== lastTick) {
      lastTick = tick;
      last = L.hazardBodies(h, tick / 60);
    }
    return last;
  };
}

const hazards: HazardDef[] = [];
for (const h of L.HAZARDS) {
  const bodies = memoBodies(h);
  const count = L.hazardBodies(h, 0).length;
  for (let k = 0; k < count; k++) {
    hazards.push({
      id: count > 1 ? h.id + '#' + k : h.id,
      kind: h.kind,
      radius: L.hazardBodies(h, 0)[k].radius,
      positionAt(tick: number) {
        const b = bodies(tick)[k];
        return { x: b.x, z: b.z };
      },
      // Urchins sting harder than foam; clams and jellies bounce you off.
      slowFactor: h.kind === 'urchin' ? 0.7 : h.kind === 'clam-gate' ? 0.74 : 0.8,
      // Urchins cling to the kart for a few seconds (see STUCK_SPEED_FACTOR in race.ts).
      ...(h.kind === 'urchin' ? { stickSeconds: URCHIN_STICK_SECONDS } : {}),
    });
  }
}

const boostPads: BoostPadDef[] = L.BOOST_STRIPS.map((b) => ({
  start: L.wrapS(b.s0) / LEN,
  end: L.wrapS(b.s1) / LEN,
  lateralMin: b.lateralMin,
  lateralMax: b.lateralMax,
  boostSeconds: 1.25,
  cooldownSeconds: 1.2,
}));

/** Optional jump ramps; the sim launches karts that leave the lip at speed (see track.ts RampDef). */
const ramps: RampDef[] = L.jumpRampGeometry().map((r) => ({
  startX: r.startX,
  startZ: r.startZ,
  endX: r.endX,
  endZ: r.endZ,
  width: r.width,
  rise: r.rise,
}));

const startGrid: GridSlot[] = L.START_GRID.map((g) => ({ progress: g.s / LEN, lateral: g.lateral }));

/** Ordered checkpoint progresses; the last one is the start/finish line. */
const checkpoints: number[] = [];
for (let i = 1; i <= L.CHECKPOINTS.length; i++) checkpoints.push(i / L.CHECKPOINTS.length);

export const CORAL_CITY_TRACK: TrackDef = {
  id: L.CORAL_CITY_ID,
  length: LEN,
  laps: 3,
  nearest(x: number, z: number, hintProgress?: number): TrackPoint {
    // Progress 0 is the start line (START_S), not the spline origin.
    const n = L.nearestLite(x, z, hintProgress === undefined ? undefined : hintProgress * LEN + L.START_S);
    return { progress: L.wrapS(n.s - L.START_S) / LEN, lateral: n.lateral, distance: n.distance };
  },
  sample(progress: number, lateral: number): Vec3 {
    return L.pointAt(sOf(progress) + L.START_S, lateral);
  },
  heading(progress: number): number {
    return L.headingAt(sOf(progress) + L.START_S);
  },
  halfWidthAt(progress: number): number {
    return L.halfWidthAt(sOf(progress) + L.START_S);
  },
  guardrailAt(progress: number) {
    const w = L.halfWidthAt(sOf(progress) + L.START_S) + L.BARRIER_OFFSET;
    return { min: -w, max: w };
  },
  surfaceHeightAt(_x: number, _z: number, progress: number): number {
    return L.elevationAt(sOf(progress) + L.START_S);
  },
  boostPads: boostPads.map((p) => ({
    ...p,
    start: L.wrapS(p.start * LEN - L.START_S) / LEN,
    end: L.wrapS(p.end * LEN - L.START_S) / LEN,
  })),
  // The Pearl Roundabout island (mermaid statue): solid, drive either side.
  obstacles: [
    { x: L.roundaboutIsland().x, z: L.roundaboutIsland().z, radius: L.ISLAND_RADIUS, slowFactor: 0.6 },
    // Kelp slalom stalks on the Kelp Ramp: solid, weave between the clumps.
    ...L.kelpStalks().map((k) => ({ x: k.x, z: k.z, radius: k.radius, slowFactor: 0.7 })),
  ],
  ramps,
  hazards,
  startGrid: startGrid.map((g) => ({ progress: L.wrapS(g.progress * LEN - L.START_S) / LEN, lateral: g.lateral })),
  checkpoints,
  // Rows of item pickups (items races only; see scripts/item-row-rules.mjs for the placement rules), in metres round the lap.
  // Coral City has no true straight in its first half: row 0 stands on its gentlest stretch (a 12 degree bend over 60 m).
  itemRows: [{ progress: 960 / LEN }, { progress: 2080 / LEN }, { progress: 2650 / LEN }],
  racingLine(progress: number): RacingLinePoint {
    return L.racingLineAt(sOf(progress) + L.START_S);
  },
};
