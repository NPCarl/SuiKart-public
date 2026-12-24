// Area Fifty-Fun: pure layout data (no three.js, no DOM, no Math.random).
//
// A desert roadside attraction at dusk hiding an underground alien base. The
// browser renderer and the shared sim both read this module, so the road you
// see is exactly the road the sim drives.
//
// Coordinates: metres, +Y up. Headings are yaws, forward = (sin h, 0, cos h);
// a positive heading change is a LEFT turn and +lateral is the driver's left
// (see track.ts). Stations `u` are metres along the main centreline from the
// start/finish line, so progress = u / LENGTH.
//
// One lap (above ground about a quarter of it):
//   Roadside Straight -> Motel Row S-bend -> little Gift Shop -> Stockroom (the
//   Shelf Wall stands open) -> The Descent (spiral tunnel down to the base) ->
//   S-4 Corridor (aliens, specimen window, security tug) -> Hangar Bay A (two saucer hairpins)
//   -> containment-door passage -> The Fork in Hangar Bay B (Hangar Floor
//   hairpin, or the Catwalk over it) -> Test Bay (hover saucer, gravity zone)
//   -> Decon Straight (toxic spill) -> Hatch Climb -> Desert Sprint.
//
// The main route is the Hangar Floor. The Catwalk is a RouteDef (route 1)
// built from its own ribbon, mapped onto the main route's stations between
// the fork and the merge so laps and ranking are unchanged.
import * as Exact from '../exactMath.ts';
import { buildPath, makeRibbon, type PathPoint } from '../ribbon.ts';
import { PathBuilder } from '../pathBuilder.ts';
import { TAU, smoothstep } from '../vec.ts';

export const FIFTYFUN_ID = 'area-fifty-fun';

// ---------------------------------------------------------------------------
// Widths and heights
// ---------------------------------------------------------------------------
/** Desert highway, Motel Row, Desert Sprint (20 m road). */
export const HALF_HWY = 10;
/** The little gift shop and its stockroom (12 m road). */
export const HALF_SHOP = 6;
export const HALF_SHOP_DOOR = 4.65;
export const SHOP_FRAME_HALF_NATIVE = 2.38,
  SHOP_DEPTH_NATIVE = 10.23;
export const SHOP_SCALE = (HALF_SHOP_DOOR + 1.25 + 0.06) / SHOP_FRAME_HALF_NATIVE;
export const SHOP_FACADE_DEPTH = SHOP_SCALE * SHOP_DEPTH_NATIVE;
/** Descent tunnel, S-4 Corridor, door passage, Decon Straight, Hatch Climb (16 m road). */
export const HALF_TUNNEL = 8;
/** Hangar bay floors (18 m road). */
export const HALF_BAY = 9;
/** Test Bay, where the two routes rejoin (20 m road). */
export const HALF_TEST = 10;
export const HALF_DECK = 4;
/** Guardrail faces sit this far beyond the road edge. */
export const RAIL_OFFSET = 1.25;
/** Floor level of the underground base, relative to the desert. */
export const BASE_DEPTH = -24;

// ---------------------------------------------------------------------------
// Path authoring: line/arc commands with named marks (shared/sim/pathBuilder.ts)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Main route (start/finish line at the origin, heading +Z)
// ---------------------------------------------------------------------------
/** Saucer hairpins: centreline radius. The 18 m bay road leaves an 8 m-radius island for the saucer. */
export const HAIRPIN_RADIUS = 17;
/** Loading ramp onto the Catwalk: 16 m long, rising 4 m, on the left of the Bay B approach. */
export const RAMP_LENGTH = 16;
export const RAMP_RISE = 4;
export const RAMP_WIDTH = 7;
/** Main-road lateral of the ramp (and of the Catwalk's first stretch). */
export const RAMP_LATERAL = 4.5;
/** Catwalk surface height above the hangar floor: the ramp's lip height, so a jump lands on it. */
export const DECK_HEIGHT = RAMP_RISE;
/** Catwalk front edge, metres past the ramp lip. */
const DECK_FRONT_GAP = 8;
/** Dead-straight landing zone on the Catwalk (Downpour Drift learning: >= 50 m after the front edge plus ~25 m). */
const LANDING_STRAIGHT = 78;
/** Slide from the Catwalk back down to the floor at the merge. */
const SLIDE_LENGTH = 30;
/** Hangar Floor finger in Bay B: straight legs either side of saucer 3 (tunes the fork balance). */
export const FINGER_LEG = 8;
/** Catwalk weave over the floor legs, degrees (tunes the fork balance; 45 -> 38 on 2026-10-29 after the slower launch made the Catwalk 0.43 s slower than the Floor). */
export const CATWALK_WEAVE = 38;
/** Radius of the Catwalk weave's bends. */
export const CATWALK_RADIUS = 20;

/** Lengths that place the base south of the start and close the loop. */
const WEST_RUN = 200;
const DECON_LEN = 130;
const HATCH_LEN = 110;
const DESERT_RADIUS = 50;

const main = new PathBuilder({ x: 0, z: 0, h: 0 });
main
  .mark('roadside')
  .line(200)
  .mark('motel')
  .turn(90, 25)
  .turn(90, -50)
  .turn(90, 25)
  .line(20)
  .mark('shopTurn')
  .turn(30, -90)
  .line(20)
  // The little shop: in the front doors, one gentle kink between two short shelf rows, past the counter.
  .mark('shopDoor')
  .turn(70, -12)
  .turn(70, 12)
  .mark('counter')
  .line(8)
  .mark('stockroom')
  .line(14)
  .mark('shelfWall')
  .line(14)
  // The Descent: a corkscrew (one and a half turns) down to the base inside a tunnel; it ends heading back under the highway.
  .mark('descent')
  .line(20)
  .turn(42, -540)
  .line(30)
  // S-4 Corridor: under the highway, then south along the mountain with a lazy S.
  .mark('corridor')
  .line(200)
  .turn(30, 90)
  .line(80)
  // Security checkpoint: a tight chicane round the guard booth.
  .mark('checkpoint')
  .turn(22, -70)
  .turn(22, 140)
  .turn(22, -70)
  .line(100)
  .turn(60, -28)
  .turn(60, 56)
  .turn(60, -28)
  .line(WEST_RUN)
  // Hangar Bay A: two hairpins around two parked saucers.
  .mark('bayA')
  .turn(25, -90)
  .line(20)
  .mark('hairpinA1')
  .turn(HAIRPIN_RADIUS, 180)
  .line(110)
  .mark('hairpinA2')
  .turn(HAIRPIN_RADIUS, -180)
  .line(20)
  .turn(25, 90)
  .line(40)
  .turn(30, 90)
  // Passage into Bay B with the containment doors.
  .mark('passage')
  .line(70)
  // Hangar Bay B: the fork.
  .mark('forkApproach')
  .line(24)
  .mark('rampStart')
  .line(RAMP_LENGTH)
  .mark('rampLip')
  .line(DECK_FRONT_GAP)
  .mark('deckFront')
  .line(LANDING_STRAIGHT)
  // The Hangar Floor dives right into a finger round saucer 3 and comes back under the Catwalk.
  .mark('diverge')
  .turn(22, -90)
  .line(FINGER_LEG)
  .mark('hairpinB')
  .turn(HAIRPIN_RADIUS, 180)
  .line(FINGER_LEG)
  .turn(22, -90)
  .mark('merge')
  .line(SLIDE_LENGTH)
  // Test Bay: the hover saucer and its gravity zone; first stretch past the slide hazard-free.
  .mark('testBay')
  .line(110)
  .mark('deconTurn')
  .turn(32, 90)
  .mark('decon')
  .line(DECON_LEN)
  // Hatch Climb: up a long ramp and out of the hillside.
  .mark('hatch')
  .line(HATCH_LEN)
  // Desert Sprint: out of the hatch, a sweeping left onto the desert, then right onto the highway.
  .mark('desert')
  .turn(DESERT_RADIUS, 90);
main.close({ x: 0, z: -70, h: Math.round(main.pose.h / TAU) * TAU }, DESERT_RADIUS, 'main loop');
main.mark('finalRun').line(70).mark('end');

const mainPoints = buildPath({ x: 0, z: 0, heading: 0 }, main.cmds);
export const LENGTH = mainPoints[mainPoints.length - 1].u;
export const MARKS: Readonly<Record<string, number>> = main.marks;
const M = main.marks;

// Main half width by station.
/** 0 before `at`, 1 after `at+ramp`, smooth between. */
const step = (u: number, at: number, ramp: number) => smoothstep(at, at + ramp, u);
/** Road half width changes along the lap: [station, new half width, blend metres]. */
const WIDTH_CHANGES: readonly (readonly [number, number, number])[] = [
  [M.shopDoor - SHOP_FACADE_DEPTH - 12, HALF_SHOP_DOOR, 10], // pinch to the shop's door frame before the facade
  [M.shopDoor, HALF_SHOP, 6], // the little gift shop and stockroom
  [M.descent, HALF_TUNNEL, 10], // Descent tunnel and S-4 Corridor
  [M.bayA, HALF_BAY, 10], // Hangar Bay A
  [M.passage - 10, HALF_TUNNEL, 10], // containment-door passage
  [M.forkApproach - 10, HALF_TEST, 10], // Bay B approach: the ramp sits beside the floor lane
  [M.diverge - 4, HALF_BAY, 8], // Hangar Floor finger
  [M.merge - 6, HALF_TEST, 8], // Test Bay
  [M.deconTurn, HALF_TUNNEL, 10], // Decon Straight and Hatch Climb
  [M.desert - 10, HALF_HWY, 10], // Desert Sprint
];
export function mainHalfWidth(u: number): number {
  let w = HALF_HWY,
    prev = HALF_HWY;
  for (const [at, half, ramp] of WIDTH_CHANGES) {
    w += (half - prev) * step(u, at, ramp);
    prev = half;
  }
  return w;
}

/** Surface height of the main road: desert at 0, the base at BASE_DEPTH. */
export const DESCENT_START = M.descent;
export const DESCENT_END = M.corridor - 10;
/** The climb starts just past the toxic spill and surfaces in the Desert Sprint's first curve. */
export const CLIMB_START = M.decon + 105;
export const CLIMB_END = M.desert + 60;
/**
 * The Bay A balcony: the approach tunnel climbs BALCONY_RISE metres, so the road enters Hangar Bay A on a
 * glass-railed ledge above its floor, then ramps down to the first hairpin.
 */
export const BALCONY_RISE = 6;
export const BALCONY_UP0 = M.bayA - 150,
  BALCONY_UP_LEN = 50,
  BALCONY_DOWN0 = M.bayA - 2,
  BALCONY_DOWN_LEN = 52;
export function mainElevation(u: number): number {
  return (
    BASE_DEPTH * (step(u, DESCENT_START, DESCENT_END - DESCENT_START) - step(u, CLIMB_START, CLIMB_END - CLIMB_START)) +
    BALCONY_RISE * (step(u, BALCONY_UP0, BALCONY_UP_LEN) - step(u, BALCONY_DOWN0, BALCONY_DOWN_LEN))
  );
}

const mainRibbon = makeRibbon(mainPoints.slice(0, -1), {
  closed: true,
  closedLength: LENGTH,
  half: mainHalfWidth,
  height: mainElevation,
});

/** True while a station is inside the underground base (for lighting, fog, hiding the desert). */
export function isUnderground(u: number): boolean {
  return u >= M.shelfWall && u < CLIMB_END;
}

// ---------------------------------------------------------------------------
// Catwalk deck (route 1)
// ---------------------------------------------------------------------------
// Stretch 1: straight over the left of the Bay B approach (main stations).
// Stretch 2: its own ribbon (a weave over the Hangar Floor's legs), stations
//            mapped linearly onto the main span [diverge, merge].
// Stretch 3: the slide down to the floor over the left of the merge straight.
export const DECK_START_U = M.rampLip + DECK_FRONT_GAP;
export const MERGE_U = M.merge;
export const MERGE_END_U = M.merge + SLIDE_LENGTH;
const DECK_RUNUP = 6;
const DECK_OVERRUN = 24;

const divergePose = (() => {
  const p = mainRibbon.pointAt(M.diverge, RAMP_LATERAL);
  return { x: p.x, z: p.z, h: mainRibbon.headingAt(M.diverge) };
})();
const mergePose = (() => {
  const p = mainRibbon.pointAt(M.merge, RAMP_LATERAL);
  return { x: p.x, z: p.z, h: mainRibbon.headingAt(M.merge) };
})();
const deck = new PathBuilder(divergePose);
deck
  .turn(CATWALK_RADIUS, -CATWALK_WEAVE)
  .mark('weave')
  .turn(CATWALK_RADIUS, 2 * CATWALK_WEAVE);
deck.close(mergePose, CATWALK_RADIUS, 'catwalk merge');
export const DECK_MIDDLE_LENGTH = deck.u;
/** Catwalk length between the fork and the merge vs the Hangar Floor's. */
export const DECK_RATIO = DECK_MIDDLE_LENGTH / (M.merge - M.diverge);

const deckPoints: PathPoint[] = [];
for (let u = DECK_START_U - DECK_RUNUP; u < M.diverge - 1e-9; u += 1) {
  const c = mainRibbon.pointAt(u, RAMP_LATERAL);
  deckPoints.push({ x: c.x, z: c.z, u });
}
{
  const pts = buildPath({ x: divergePose.x, z: divergePose.z, heading: divergePose.h }, deck.cmds);
  for (const p of pts) deckPoints.push({ x: p.x, z: p.z, u: M.diverge + p.u / DECK_RATIO });
  deckPoints.pop(); // merge point is re-added from the main road below
}
for (let u = M.merge; u <= MERGE_END_U + DECK_OVERRUN + 1e-9; u += 1) {
  const c = mainRibbon.pointAt(u, RAMP_LATERAL);
  deckPoints.push({ x: c.x, z: c.z, u });
}
/** Catwalk surface height (absolute): DECK_HEIGHT above the hangar floor, sliding down after the merge. */
export function deckHeight(u: number): number {
  return BASE_DEPTH + (u <= M.merge ? DECK_HEIGHT : DECK_HEIGHT * Math.max(0, (MERGE_END_U - u) / SLIDE_LENGTH));
}
const deckRibbon = makeRibbon(deckPoints, { half: () => HALF_DECK, height: deckHeight });

export { mainRibbon as MAIN_RIBBON, deckRibbon as DECK_RIBBON };

/** The slide's side wall: where the floor's left rail meets the slide's right edge. */
export const SLIDE_WALL_LATERAL = RAMP_LATERAL - HALF_DECK - 0.4;
/** The wall starts this far before the merge and angles the left rail in, steering karts right of the slide. */
export const SLIDE_WALL_TAPER = 12;
/** Guardrail faces of the main road (floor karts can never drive under the slide). */
export function mainRails(u: number): { min: number; max: number } {
  const w = mainHalfWidth(u) + RAIL_OFFSET;
  const wallStart = M.merge - 2,
    taperStart = M.merge - SLIDE_WALL_TAPER;
  if (u >= wallStart && u < MERGE_END_U - 4) return { min: -w, max: SLIDE_WALL_LATERAL };
  if (u >= taperStart && u < wallStart) {
    const from = mainHalfWidth(taperStart) + RAIL_OFFSET,
      t = (u - taperStart) / (wallStart - taperStart);
    return { min: -w, max: from + (SLIDE_WALL_LATERAL - from) * t };
  }
  return { min: -w, max: w };
}

// ---------------------------------------------------------------------------
// Things on and beside the road. Stations are main-route metres; positions
// come from the ribbons so the renderer draws exactly what the sim collides with.
// ---------------------------------------------------------------------------
export type Placed = { x: number; y: number; z: number; u: number; lateral: number; heading: number };
export function placeMain(u: number, lateral: number): Placed {
  const p = mainRibbon.pointAt(u, lateral);
  return { x: p.x, y: p.y, z: p.z, u, lateral, heading: mainRibbon.headingAt(u) };
}
/** Centre of an arc that starts at station `u` turning `deg` (sign = direction) on `radius`. */
function arcCentre(u: number, radius: number, deg: number) {
  const p = mainRibbon.pointAt(u, (deg > 0 ? 1 : -1) * radius);
  return { x: p.x, y: p.y, z: p.z };
}

/** The Catwalk loading ramp: start edge (height 0) to lip (height RAMP_RISE). */
export function rampGeometry() {
  const a = placeMain(M.rampStart, RAMP_LATERAL),
    b = placeMain(M.rampLip, RAMP_LATERAL);
  return { startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, width: RAMP_WIDTH, rise: RAMP_RISE };
}

/** Hatch hop: a small optional jump on the Desert Sprint as you leave the hatch (right lane). */
export const HATCH_HOP = { u0: M.desert + 18, length: 9, rise: 1.4, width: 7, lateral: -4.5 };
export function hatchHopGeometry() {
  const a = placeMain(HATCH_HOP.u0, HATCH_HOP.lateral),
    b = placeMain(HATCH_HOP.u0 + HATCH_HOP.length, HATCH_HOP.lateral);
  return { startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, width: HATCH_HOP.width, rise: HATCH_HOP.rise };
}

/** Tractor-beam boost pads (green chevrons under a shaft of light). */
export const BOOST_PADS = [
  // in the left lane once the pack has spread out, and one on the inside of Motel Row's right-hander, between the
  // first two tumbleweeds (take the inside line through the bend and you get a boost out of it).
  { u0: 84, u1: 100, lateralMin: -0.5, lateralMax: 3.5 },
  { u0: M.motel + 60, u1: M.motel + 76, lateralMin: -7.5, lateralMax: -3.5 },
  // The Descent: three small pads on alternating lanes (inside, outside, inside) to chain.
  { u0: M.descent + 60, u1: M.descent + 72, lateralMin: -5, lateralMax: -1 },
  { u0: M.descent + 180, u1: M.descent + 192, lateralMin: 1, lateralMax: 5 },
  { u0: M.descent + 300, u1: M.descent + 312, lateralMin: -5, lateralMax: -1 },
] as const;

/**
 * Islands in the hairpins (Bay A: two, Bay B floor: one). The island ring is solid. They carried the parked
 * sport-model saucers until 2026-11-23; now each is the stage for a dancing Pumplian, and the saucers are parked
 * on the hangar floors (renderer only). The name stays so the sim and the tests are unchanged.
 */
export const SAUCER_RADIUS = 6;
/** Island ring under each saucer: inside the hairpin's inner guardrail (radius 17-9-1.25 = 6.75). */
export const SAUCER_ISLAND_RADIUS = 6.2;
export const PARKED_SAUCERS = [
  { id: 'saucer-a1', ...arcCentre(M.hairpinA1, HAIRPIN_RADIUS, 180) },
  { id: 'saucer-a2', ...arcCentre(M.hairpinA2, HAIRPIN_RADIUS, -180) },
  { id: 'saucer-b', ...arcCentre(M.hairpinB, HAIRPIN_RADIUS, 180) },
] as const;

/**
 * Hangar bay doors (visual only; they never open): one giant angled door on the outer wall
 * of each bay, facing away from the hairpins. `u` is the station the door faces across.
 */
export const BAY_DOORS = [
  { id: 'door-a', u: M.hairpinA1 + (HAIRPIN_RADIUS * Math.PI) / 2, side: -1 },
  { id: 'door-b', u: M.hairpinB + (HAIRPIN_RADIUS * Math.PI) / 2, side: -1 },
] as const;

/** The Shelf Wall: the stockroom's back wall of plush-alien shelves, standing open onto the tunnel. */
export const SHELF_WALL = { u: M.shelfWall, hingeLateral: -HALF_SHOP - RAIL_OFFSET };
/** The specimen window: a lit lab behind a glass wall on the left of the S-4 Corridor (visual only). */
export const SPECIMEN_WINDOW = { u0: M.corridor + 116, u1: M.corridor + 132, side: 1 as const, depth: 6 };
/** The blacked-out bus parked along the corridor wall (right side, off the road). */
export const PARKED_BUS = { ...placeMain(M.corridor + 50, -(HALF_TUNNEL + RAIL_OFFSET + 2.2)) };

// ------------------------------------------------------------- hazards
// Every hazard is a pure function of the sim tick (60 per second). The
// warnings (alien doors, door signals, the gravity ring) come from the same
// functions, so they are always exactly right.

export const ALIEN_RADIUS = 0.85;
/** The runner's crossing and period (the 2026-10-29 pace: 230 -> 329 ticks, owner: 30% slower). */
export const ALIEN_PERIOD_TICKS = 420;
/** The alien's doorway opens and lights up this long before it sets off (the warning). */
export const ALIEN_WARN_TICKS = 60;
export const ALIEN_RUN_TICKS = 329;
/** The walker: about 2.6 m/s across (a 3.4 m alien's natural walk), so ~8.4 s on the road each crossing. */
export const ALIEN_WALK_TICKS = 500,
  ALIEN_WALK_PERIOD_TICKS = 600;
export type AlienGait = 'run' | 'walk';
export const ALIENS = [
  {
    id: 'alien-1',
    u: M.corridor + 90,
    half: HALF_TUNNEL,
    phase: 0,
    gait: 'walk' as AlienGait,
    runTicks: ALIEN_WALK_TICKS,
    periodTicks: ALIEN_WALK_PERIOD_TICKS,
  },
  {
    id: 'alien-2',
    u: M.corridor + 175,
    half: HALF_TUNNEL,
    phase: 300,
    gait: 'walk' as AlienGait,
    runTicks: ALIEN_WALK_TICKS,
    periodTicks: ALIEN_WALK_PERIOD_TICKS,
  },
  {
    id: 'alien-3',
    u: M.bayA - 95,
    half: HALF_TUNNEL,
    phase: 150,
    gait: 'walk' as AlienGait,
    runTicks: ALIEN_WALK_TICKS,
    periodTicks: ALIEN_WALK_PERIOD_TICKS,
  },
] as const;
export type AlienState = {
  /** Lateral of the alien (off the road while it waits in a doorway). */
  lateral: number;
  /** True while it is crossing the road (running or walking). */
  running: boolean;
  /** Which doorway is open (+1 left, -1 right, 0 none) and whether it is the warning before a run. */
  doorSide: -1 | 0 | 1;
};
/** Doorway lateral for an alien on a road of half width `half`: just beyond the rail, inside the recess. */
export function alienDoorLateral(half: number): number {
  return half + RAIL_OFFSET + 1.6;
}
/**
 * Where an alien is at a tick. Each period it waits, its doorway opens (warning),
 * it crosses, then the doorway it arrived at closes behind it. Crossings alternate direction.
 * The runner eases out of one doorway and into the other; the walker keeps an even pace.
 */
export function alienState(
  a: { half: number; phase: number; gait?: AlienGait; runTicks?: number; periodTicks?: number },
  tick: number,
): AlienState {
  const period = a.periodTicks ?? ALIEN_PERIOD_TICKS,
    run = a.runTicks ?? ALIEN_RUN_TICKS;
  const t = (((tick + a.phase) % (2 * period)) + 2 * period) % (2 * period);
  const leg = t < period ? 0 : 1,
    tt = t - leg * period;
  const from = leg === 0 ? -1 : 1;
  const door = alienDoorLateral(a.half);
  if (tt < ALIEN_WARN_TICKS) return { lateral: from * door, running: false, doorSide: from as -1 | 1 };
  if (tt < ALIEN_WARN_TICKS + run) {
    const g = (tt - ALIEN_WARN_TICKS) / run,
      e = g * g * (3 - 2 * g),
      f = a.gait === 'walk' ? e * 0.15 + g * 0.85 : e * 0.6 + g * 0.4;
    return { lateral: from * door * (1 - 2 * f), running: true, doorSide: 0 };
  }
  return { lateral: -from * door, running: false, doorSide: 0 };
}

/**
 * Containment doors in the Bay A -> Bay B passage: two sliding doors, one in each wall. Both slide out
 * together and meet in the middle, blocking the whole road for a while, then slide back into their pockets.
 */
export const DOORS = {
  u: M.passage + 38,
  cycleTicks: 360,
  slideTicks: 36,
  holdTicks: 110,
  width: HALF_TUNNEL + RAIL_OFFSET + 0.55,
  bodyRadius: 1.25,
};
/** Door centre lateral when shut (edges meet past the centre line) and open (inside its wall pocket). */
const DOOR_SHUT = DOORS.width / 2 - 0.3,
  DOOR_OPEN = HALF_TUNNEL + RAIL_OFFSET + DOORS.width / 2 + 0.4;
/** Shut amount at a tick, 0 open .. 1 shut (both doors together). */
export function doorClosure(_side: 1 | -1, tick: number): number {
  const c = DOORS.cycleTicks,
    sl = DOORS.slideTicks,
    t = ((tick % c) + c) % c;
  if (t < sl) return t / sl;
  if (t < sl + DOORS.holdTicks) return 1;
  if (t < 2 * sl + DOORS.holdTicks) return 1 - (t - sl - DOORS.holdTicks) / sl;
  return 0;
}
/** Lateral of a door's centre at a tick. */
export function doorLateral(side: 1 | -1, tick: number): number {
  const f = doorClosure(side, tick);
  return side * (DOOR_OPEN + (DOOR_SHUT - DOOR_OPEN) * f);
}
/** Collision discs across each door, offsets from its centre. */
export const DOOR_BODY_OFFSETS = [-3.9, -1.3, 1.3, 3.9] as const;
export function doorBodyAt(side: 1 | -1, i: number, tick: number): { u: number; lateral: number } {
  return { u: DOORS.u, lateral: doorLateral(side, tick) + DOOR_BODY_OFFSETS[i] };
}
/** Signal above each lane: green while fully open, red otherwise (both lanes show the same). */
export function doorSignal(_side: 1 | -1, tick: number): 'red' | 'green' {
  return doorClosure(1, tick) > 0 ? 'red' : 'green';
}

/** The Test Hover saucer and its gravity zone in the Test Bay. */
export const HOVER = {
  u: M.testBay + 62,
  lateral: 0,
  radius: 8,
  cycleTicks: 400,
  liftStart: 190,
  liftTicks: 50,
  dropTicks: 50,
  maxHeight: 6,
  ringWarnTicks: 45,
};
/** Hover saucer height above its stand at a tick: rests, lifts, hangs, then settles. */
export function hoverHeight(tick: number): number {
  const c = HOVER.cycleTicks,
    t = ((tick % c) + c) % c;
  if (t < HOVER.liftStart) return 0;
  const s = t - HOVER.liftStart;
  if (s < HOVER.liftTicks) {
    const f = s / HOVER.liftTicks;
    return HOVER.maxHeight * f * f * (3 - 2 * f);
  }
  const dropAt = c - HOVER.liftStart - HOVER.dropTicks;
  if (s < dropAt) return HOVER.maxHeight;
  const f = (s - dropAt) / HOVER.dropTicks;
  return HOVER.maxHeight * (1 - f * f * (3 - 2 * f));
}
/** The heavy-gravity zone is on while the saucer is clearly off its stand. */
export function gravityActive(tick: number): boolean {
  return hoverHeight(tick) > 1;
}
/** Glow of the floor ring, 0..1: dim at rest, lighting up just before and during the lift. */
export function gravityRingGlow(tick: number): number {
  const c = HOVER.cycleTicks,
    t = ((tick % c) + c) % c;
  if (gravityActive(tick)) return 1;
  const before = HOVER.liftStart - t;
  if (before > 0 && before <= HOVER.ringWarnTicks) return 0.25 + 0.75 * (1 - before / HOVER.ringWarnTicks);
  return 0.25;
}
// Owner: the old 0.6 / 10 m-wide zone was not noticeable. Now the whole road under the ring, and much heavier.
// the zone, so it barely bit. Lower cap (.4 -> .28), a 4x faster bleed, and a longer zone (28 -> 36 m).
export const GRAVITY_ZONE = {
  u0: HOVER.u - 18,
  u1: HOVER.u + 18,
  lateralMin: -9.5,
  lateralMax: 9.5,
  speedFactor: 0.28,
  overspeedBleed: 32,
};

/** Toxic waste spill on the Decon Straight: sticky like the neon goo, right side, clean on the left. */
export const TOXIC = {
  u0: M.decon + 70,
  u1: M.decon + 88,
  lateralMin: -HALF_TUNNEL - 1,
  lateralMax: 1.5,
  stickSeconds: 1,
};
/** The tipped forklift and drum the spill pours from (props on the right, no collider). */
export const TOXIC_DRUM = { ...placeMain(M.decon + 72, -(HALF_TUNNEL + RAIL_OFFSET + 0.4)) };
export const TOXIC_FORKLIFT = { ...placeMain(M.decon + 64, -(HALF_TUNNEL + RAIL_OFFSET + 2.2)) };
/** Two radiation warning signs on the right side before the spill (props beside the road, no collider). */
export const TOXIC_SIGNS = [
  placeMain(TOXIC.u0 - 46, -(HALF_TUNNEL + RAIL_OFFSET + 0.8)),
  placeMain(TOXIC.u0 - 24, -(HALF_TUNNEL + RAIL_OFFSET + 0.8)),
] as const;

/**
 * The Descent's rolling drums: a drum rolls down the corkscrew every DRUM_GAP_TICKS, each in its own lane,
 * slower than the karts so you catch them up. An amber lamp at the top lights as each one sets off.
 */
export const DRUM_RADIUS = 1.05;
export const DRUM_U0 = M.descent + 24,
  DRUM_U1 = M.descent + 20 + 42 * 3 * Math.PI - 6;
export const DRUM_SPEED = 23;
export const DRUM_GAP_TICKS = 360;
export const DRUMS = [
  { id: 'drum-1', lateral: 3.5, phase: 0 },
  { id: 'drum-2', lateral: -3.5, phase: DRUM_GAP_TICKS },
  { id: 'drum-3', lateral: 0, phase: 2 * DRUM_GAP_TICKS },
] as const;
const DRUM_CYCLE = 3 * DRUM_GAP_TICKS;
/** Where a drum is: station along the spiral (null while it waits off the road). */
export function drumU(phase: number, tick: number): number | null {
  const t = (((tick - phase) % DRUM_CYCLE) + DRUM_CYCLE) % DRUM_CYCLE,
    u = DRUM_U0 + (DRUM_SPEED * t) / 60;
  return u < DRUM_U1 ? u : null;
}

export const TUG = { u: M.bayA - 185, waitTicks: 40, crossTicks: 300, length: 6.6, bodyRadius: 1.05 };
export const TUGS = [
  { id: 'tug-1', u: M.bayA - 185, phase: 0 },
  { id: 'tug-2', u: M.checkpoint + 165, phase: 170 },
] as const;
/** Lateral of the tug's centre while parked in a garage (left +, right -), clear of the rail. */
export const TUG_PARK = HALF_TUNNEL + RAIL_OFFSET + TUG.length / 2 + 0.6;
/** Garage depth behind each rail. */
export const TUG_GARAGE_DEPTH = TUG.length + 1.6;
export const TUG_CYCLE = 2 * (TUG.waitTicks + TUG.crossTicks);
export type TugState = { lateral: number; moving: boolean; /** +1 driving to the left, -1 to the right */ dir: 1 | -1 };
export function tugState(tick: number, phase = 0): TugState {
  const k = tick + phase,
    t = ((k % TUG_CYCLE) + TUG_CYCLE) % TUG_CYCLE,
    leg = t < TUG_CYCLE / 2 ? 0 : 1,
    tt = t - (leg * TUG_CYCLE) / 2;
  const from = leg === 0 ? -1 : 1,
    dir = -from as 1 | -1;
  if (tt < TUG.waitTicks) return { lateral: from * TUG_PARK, moving: false, dir };
  const g = (tt - TUG.waitTicks) / TUG.crossTicks,
    f = g * g * (3 - 2 * g);
  return { lateral: from * TUG_PARK * (1 - 2 * f), moving: g < 1, dir };
}
/** Collision discs along the tug (offsets along its length, across the road). */
export const TUG_BODY_OFFSETS = [-2.4, -0.8, 0.8, 2.4] as const;

/** Tumbleweeds bouncing across Motel Row. No warning. */
export const TUMBLEWEED_RADIUS = 1.1;
export const TUMBLEWEED_PERIOD_TICKS = 270;
export const TUMBLEWEED_TRAVEL = 34;
export const TUMBLEWEEDS = [
  { id: 'tumbleweed-1', u: M.motel + 40, phase: 0 },
  { id: 'tumbleweed-2', u: M.motel + 95, phase: 120 },
  { id: 'tumbleweed-3', u: M.motel + 150, phase: 200 },
  // A little cluster blowing across together near the end of Motel Row.
  { id: 'tumbleweed-4', u: M.motel + 118, phase: 40 },
  // and three on the final run to the line (clear of the start grid behind it)
  { id: 'tumbleweed-5', u: M.finalRun + 8, phase: 95 },
  { id: 'tumbleweed-6', u: M.finalRun + 22, phase: 160 },
  { id: 'tumbleweed-7', u: M.finalRun + 36, phase: 230 },
] as const;
/** Lateral of a tumbleweed at a tick: it rolls right to left across the road then restarts off-road. */
export function tumbleweedLateral(phase: number, tick: number): number {
  const p = TUMBLEWEED_PERIOD_TICKS,
    t = ((((tick + phase) % p) + p) % p) / p;
  return -TUMBLEWEED_TRAVEL / 2 + TUMBLEWEED_TRAVEL * t;
}
/** Bounce height (visual only): little hops as it rolls. */
export function tumbleweedHop(phase: number, tick: number): number {
  const t = ((((tick + phase) % 40) + 40) % 40) / 40;
  return 1.2 * Exact.sin(Math.PI * t);
}

// ------------------------------------------------------------- checks
/**
 * Pairs of main-road stations closer than both road halves + rails + `gap`
 * (excluding neighbours along the road), on the same level. Roads on different
 * levels (the base under the desert) are allowed to pass over each other only
 * if they are at least `levelGap` metres apart vertically. Empty for a valid layout.
 */
export function layoutClashes(gap = 4, stepM = 4, levelGap = 12): { u1: number; u2: number; clearance: number }[] {
  const out: { u1: number; u2: number; clearance: number }[] = [];
  const n = Math.floor(LENGTH / stepM);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const u = i * stepM;
    pts.push({ u, p: mainRibbon.pointAt(u, 0), h: mainHalfWidth(u) });
  }
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const du = Math.min(pts[j].u - pts[i].u, LENGTH - (pts[j].u - pts[i].u));
      if (du < 120) continue;
      if (Math.abs(pts[i].p.y - pts[j].p.y) >= levelGap) continue;
      const d = Exact.hypot(pts[i].p.x - pts[j].p.x, pts[i].p.z - pts[j].p.z);
      const need = pts[i].h + pts[j].h + 2 * RAIL_OFFSET + gap;
      if (d < need) out.push({ u1: pts[i].u, u2: pts[j].u, clearance: d - need + gap });
    }
  return out;
}
