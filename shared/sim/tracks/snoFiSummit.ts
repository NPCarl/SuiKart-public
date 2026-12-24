// Sno-Fi Summit as a shared-sim TrackDef. Pure data + math: every number comes from
// snoFiSummitLayout.ts, the same module the renderer reads.
import { gridPads } from '../grid.ts';
import type {
  TrackDef,
  TrackPoint,
  BoostPadDef,
  HazardDef,
  GridSlot,
  RouteDef,
  SurfaceZoneDef,
  RampDef,
  SlopeDef,
} from '../track.ts';
import type { Vec3 } from '../vec.ts';
import { wrap01 } from '../vec.ts';
import { makeRacingLine } from '../racingLine.ts';
import { SPEED_SCALE as S, BASE_PACE, statFactor } from '../kartStats.ts';
import { HANDLING } from '../race.ts';
import * as L from './snoFiSummitLayout.ts';

const LEN = L.LENGTH;
const P = (u: number) => wrap01(u / LEN);
const main = L.MAIN_RIBBON,
  plunge = L.PLUNGE_RIBBON;
const M = L.MARKS;

const boostPads: BoostPadDef[] = L.BOOST_PADS.map((b) => ({
  start: P(b.u0),
  end: P(b.u1),
  lateralMin: b.lateralMin,
  lateralMax: b.lateralMax,
  boostSeconds: 1.15,
  cooldownSeconds: 1.2,
}));

const ramps: RampDef[] = [L.kickerGeometry(), L.lipGeometry(), L.gapGeometry(), ...L.ROLLERS.map(L.rollerGeometry)];

const at = (u: number, lateral: number) => {
  const p = main.pointAt(u, lateral);
  return { x: p.x, z: p.z, y: p.y };
};
const hazards: HazardDef[] = [
  // Rolling inner tubes: wobble on the bank, fall off the wall, bounce, then roll across the trench.
  ...L.TUBES.map((t) => ({
    id: t.id,
    kind: 'tube',
    radius: L.TUBE_RADIUS,
    slowFactor: 0.8,
    // The tube's height comes with it: one still high in the air (falling off the wall) passes over karts.
    positionAt(tick: number) {
      const s = L.tubeState(t, tick),
        p = at(t.u, s.lateral);
      return { x: p.x, z: p.z, y: s.y };
    },
  })),
  // Runaway bobsleds down the Corkscrew: solid only on their run (rising out of the top chute and sinking into the
  // bottom one they are under the road).
  ...L.RAFTS.map((r) => ({
    id: r.id,
    kind: 'raft',
    radius: L.RAFT_RADIUS,
    slowFactor: 0.76,
    positionAt(tick: number) {
      const s = L.raftState(tick, r);
      return at(s.u, s.lateral);
    },
    solidAt(tick: number) {
      return L.raftState(tick, r).solid;
    },
  })),
  // Falling icicles in the Snow Fort (the old geysers): one of each arch's icicles drops per period, a different
  // one each time; it is solid only while it stands in the road.
  ...L.GEYSERS.map((g) => ({
    id: g.id,
    kind: 'geyser',
    radius: L.GEYSER_RADIUS,
    slowFactor: 0.8,
    positionAt(tick: number) {
      return at(g.u, L.geyserLateral(g, tick));
    },
    solidAt(tick: number) {
      return L.geyserPhase(g, tick) === 2;
    },
  })),
  // The snow groomer grinding round its loop in Crevasse Gorge (front and back of its body).
  ...([1, -1] as const).map((end) => ({
    id: 'groomer-' + (end > 0 ? 'front' : 'back'),
    kind: 'groomer',
    radius: L.GROOMER.radius,
    slowFactor: 0.7,
    positionAt(tick: number) {
      const s = L.groomerPart(tick, end);
      return at(s.u, s.lateral);
    },
  })),
  // The Yeti's feet where his walk crosses the road: solid while planted, warned 1.5 s ahead, and a kart right
  // under one as it comes down is squashed flat. They run on his own clock (TrackDef.wake), so they are the same
  // for every player and on the server.
  ...L.YETI_ROAD_STEPS.map((st) => ({
    id: 'yeti-foot-' + st.index,
    kind: 'yeti-foot',
    radius: L.YETI.footRadius,
    slowFactor: 0.7,
    aiWarnTicks: L.YETI.warnTicks,
    wakes: true,
    positionAt() {
      return { x: st.x, z: st.z, y: st.road!.y };
    },
    solidAt(woke: number) {
      return L.yetiStepDown(st, woke);
    },
    squashAt(woke: number) {
      return L.yetiStepLanding(st, woke);
    },
    squashSeconds: L.YETI_SQUASH.seconds,
  })),
  // ...and each foot (with the leg above it) while it swings over the road between two prints: solid as it
  // swings across, and squashing whatever it comes down on.
  ...([1, -1] as const).map((side) => ({
    id: 'yeti-swing-' + (side > 0 ? 'left' : 'right'),
    kind: 'yeti-foot',
    radius: L.YETI.footRadius,
    slowFactor: 0.7,
    wakes: true,
    // (only read while it is over the road; otherwise the Gate Spot, on level ground)
    positionAt(woke: number) {
      return L.yetiSwingFoot(side, woke) ?? { ...L.YETI_GATE_SPOT, y: 0 };
    },
    solidAt(woke: number) {
      const f = L.yetiSwingFoot(side, woke);
      return f !== null && !f.down;
    },
    squashAt(woke: number) {
      return L.yetiSwingFoot(side, woke)?.down === true;
    },
    squashSeconds: L.YETI_SQUASH.seconds,
  })),
];

const wide = (half: number) => ({ lateralMin: -half - 1.5, lateralMax: half + 1.5 });
const surfaceZones: SurfaceZoneDef[] = [
  // Raft conveyor: full push on the belt's centre, less on the rough rollers at its edges.
  {
    id: 'conveyor',
    kind: 'conveyor',
    start: P(L.MARKS.conveyor),
    end: P(L.MARKS.summit),
    lateralMin: -L.CONVEYOR_CORE,
    lateralMax: L.CONVEYOR_CORE,
    flow: L.CONVEYOR_FLOW,
  },
  {
    id: 'conveyor-edge',
    kind: 'conveyor-edge',
    start: P(L.MARKS.conveyor),
    end: P(L.MARKS.summit),
    ...wide(L.HALF_CONVEYOR),
    flow: L.CONVEYOR_EDGE_FLOW,
  },
  // The Ghost Wave: a sheet of water sweeping the pool floor toward the beach.
  {
    id: 'ghost-wave',
    kind: 'wave',
    start: P(L.WAVE_FROM),
    end: P(L.WAVE_TO),
    ...wide(L.HALF_POOL),
    gripFactor: L.WAVE_GRIP,
    windowAt(tick: number) {
      const f = L.waveFront(tick);
      return f === null ? null : { start: P(f - L.WAVE_THICKNESS / 2), end: P(f + L.WAVE_THICKNESS / 2) };
    },
  },
  // Algae slick in the grotto (avoidable on the left).
  {
    id: 'algae',
    kind: 'algae',
    start: P(L.ALGAE.u0),
    end: P(L.ALGAE.u1),
    lateralMin: L.ALGAE.lateralMin,
    lateralMax: L.ALGAE.lateralMax,
    gripFactor: L.ALGAE.gripFactor,
    // (its rounded, lobed outline, by main-route station)
    bandAt: (p: number) => L.ALGAE.band(p * LEN),
  },
  ...L.ICE_STRIPS.map((z) => ({
    id: z.id,
    kind: 'ice',
    start: P(z.u0),
    end: P(z.u1),
    lateralMin: z.lateralMin,
    lateralMax: z.lateralMax,
    gripFactor: L.ICE_GRIP,
    // (its natural outline, by main-route station)
    bandAt: (p: number) => z.band(p * LEN),
  })),
  // Blown sand drifts at the road edges.
  ...L.SAND_DRIFTS.map((d) => ({
    id: d.id,
    kind: 'sand',
    start: P(d.u0),
    end: P(d.u1),
    lateralMin: d.lateralMin,
    lateralMax: d.lateralMax,
    speedFactor: 0.85,
  })),
  // The still water at the Corkscrew's foot (above the merge): no current and no change of grip; it is a zone so
  // the game can tell a kart is driving through water (its splashing sound).
  { id: 'shallows', kind: 'shallows', start: P(L.WATER_U0), end: P(L.FLUME_ZONE.u0), ...wide(L.HALF_FLUME) },
  // The flume current, from the merge to the lip: the same push whichever route you came down.
  {
    id: 'flume',
    kind: 'flume',
    start: P(L.FLUME_ZONE.u0),
    end: P(L.FLUME_ZONE.u1),
    ...wide(L.HALF_FLUME),
    flow: L.FLUME_FLOW,
    stormFlow: L.FLUME_STORM_FLOW,
  },
  {
    id: 'flume-plunge',
    kind: 'flume',
    route: 1,
    start: P(L.FLUME_ZONE.u0),
    end: P(L.MERGE_END_U + 24),
    ...wide(L.HALF_PLUNGE),
    flow: L.FLUME_FLOW,
    stormFlow: L.FLUME_STORM_FLOW,
  },
  // The Yeti's road footprints, once made: bumping down into the dent and out again costs speed.
  ...L.YETI_ROAD_STEPS.map((st) => {
    const b = L.yetiPrintBounds(st);
    return {
      id: 'yeti-print-' + st.index,
      kind: 'yeti-print',
      start: P(b.u0),
      end: P(b.u1),
      lateralMin: b.latMin,
      lateralMax: b.latMax,
      speedFactor: L.YETI_PRINT_SPEED,
      overspeedBleed: L.YETI_PRINT_BLEED,
      wakes: true,
      activeAt: (woke: number) => woke >= L.yetiPrintTick(st),
    };
  }),
];

// Narrowest main road over the grid sets the lane width (shared/sim/grid.ts).
const gridHalf = Math.min(...[0, 5, 10, 15, 20, 25].map((d) => main.halfWidthAt(LEN - d)));
const startGrid: GridSlot[] = gridPads(gridHalf).map((g) => ({ progress: P(-g.behind), lateral: g.lateral }));

const mainGeo = { length: LEN, heading: (p: number) => main.headingAt(wrap01(p) * LEN) };
const mainLine = makeRacingLine(mainGeo);

// The Plunge's stations are mapped onto the main route's span, so its curvature per main-route metre
// reads off by PLUNGE_RATIO: correct it, and corner at a speed the least agile kart holds (no rails).
const plungeGeo = { length: LEN, heading: (p: number) => plunge.headingAt(p * LEN) };
const DECK_STEER = statFactor('steering', 6) * 0.86;
/** CPUs take the open slide's corners with a margin: the steering lags the kart's slide at speed. */
const DECK_CORNER_MARGIN = 0.84;
function deckCornerSpeed(kappaPerMainMetre: number): number {
  const kappa = kappaPerMainMetre / L.PLUNGE_RATIO;
  // Built into a racing line, so at BASE_PACE (the AI scales racing lines to the race's pace).
  const yaw = kappa > DECK_STEER / 60 ? (0.6 * BASE_PACE * DECK_STEER) / (kappa - DECK_STEER / 60) : Infinity;
  const grip = Math.sqrt((HANDLING.lateralGrip * BASE_PACE * BASE_PACE * DECK_STEER) / kappa);
  return Math.min(yaw, grip) * DECK_CORNER_MARGIN;
}
const plungeLine = makeRacingLine(plungeGeo, {
  start: P(L.PLUNGE_START_U - 6),
  end: P(L.MERGE_END_U),
  cornerSpeed: deckCornerSpeed,
  topSpeed: 44 * BASE_PACE,
});

export const PLUNGE: RouteDef = {
  id: 1,
  name: 'The Plunge',
  start: P(L.PLUNGE_START_U),
  end: P(L.MERGE_END_U),
  elevated: true,
  respawn: { progress: P(L.PLUNGE_START_U + 6), lateral: 0 },
  // Owner: a fall costs about 2.5-3 s. The slide is far too tall to land on a road below, so a falling
  // kart is caught and put back on the slide a little behind where it fell.
  //
  // Owner, 2026-12-02: "making the falls on snofi better and consistent... resets act strange around that area."
  // A phone race had 23 falls in one lap. Put back 30 m behind and rolling at 12, a driver who had come off a
  // bend arrived at it again just as fast and came off again (ten times running in a simulated novice); and off the
  // low top of the slide a kart sank 5 m through the Summit Deck before it was set back. Now a kart is put back 10 m
  // behind where it fell, held a second and let go at half that speed (the fall still costs 2.6 to 2.9 s), and where
  // the slide is within 3 m of the road under it a kart simply lands on that road and races on.
  respawnAtFall: {
    backoff: 10,
    catchDepth: 5,
    seconds: 1,
    landWithin: 3,
    get speed() {
      return 6 * S;
    },
  },
  entry: {
    approachStart: P(M.summit),
    approachEnd: P(L.KICKER_LIP + 1),
    lateral: L.KICKER_LATERAL,
    halfWidth: L.KICKER_WIDTH / 2,
    // Owner: Easy always takes the Twister; Hard picks 50/50.
    cpuChance: { hard: 0.5 },
  },
  nearest(x: number, z: number, hint?: number): TrackPoint {
    const n = plunge.nearest(x, z, hint === undefined ? undefined : hint * LEN);
    return { progress: n.u / LEN, lateral: n.lateral, distance: n.distance };
  },
  sample: (p: number, l: number): Vec3 => plunge.pointAt(p * LEN, l),
  heading: (p: number) => plunge.headingAt(p * LEN),
  halfWidthAt: (p: number) => plunge.halfWidthAt(p * LEN),
  // Open (no rails) except where the slide runs inside the flume's walls: they hold it there (see plungeRails).
  guardrailAt: (p: number) => L.plungeRails(p * LEN),
  surfaceHeightAt: (_x: number, _z: number, p: number) => plunge.elevationAt(p * LEN),
  racingLine: plungeLine,
};

/** Slope physics (Sno-Fi Summit is the game's most vertical track): drops speed you up, climbs slow you. */
export const SNOFI_SLOPE: SlopeDef = {
  get gravity() {
    return 9.8 * S * S;
  },
  capGain: 0.8,
};

export const SNOFI_TRACK: TrackDef = {
  id: L.SNOFI_ID,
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
  // The Yeti's road footprints dent the road once he has made them (see yetiDentAt).
  surfaceHeightAt: (x: number, z: number, p: number, _tick?: number, woke?: number) =>
    main.elevationAt(wrap01(p) * LEN) - (woke === undefined || woke < 0 ? 0 : L.yetiDentAt(x, z, woke)),
  boostPads,
  obstacles: [],
  ramps,
  hazards,
  startGrid,
  surfaceZones,
  // Rows of item pickups (items races only; see scripts/item-row-rules.mjs for the placement rules), in metres round the lap.
  itemRows: [{ progress: 680 / LEN }, { progress: 2060 / LEN }, { progress: 3266 / LEN }],
  routes: [PLUNGE],
  racingLine: mainLine,
  slope: SNOFI_SLOPE,
  storm: true,
  // The Yeti gets up during the countdown (his clock reads YETI_GO_CLOCK at GO), and waits beside Chalet Row
  // until the leader nears the end of lap 1 before he crosses back (see yetiHolds).
  wake: { atGo: L.YETI_GO_CLOCK, hold: L.yetiHolds },
};
