// Downpour Drift: pure layout data (no three.js, no DOM, no Math.random).
//
// The layout began as a grocery store (the retired Aisle 9 theme), so its section
// and marker names still come from there; Downpour Drift's renderer draws a neon
// city on it. The browser renderer and the shared sim both read this module, so the greybox you see is exactly the
// road the sim drives.
//
// Coordinates: metres, +Y up. Headings are yaws, forward = (sin h, 0, cos h);
// a positive heading change is a LEFT turn and +lateral is the driver's left
// (see track.ts). Stations `u` are metres along the main centreline from the
// start/finish line, so progress = u / LENGTH.
//
// One lap:
//   Checkout Sprint -> Produce Patch S -> snack-aisle serpentine (two hairpins)
//   -> Cereal Canyon (rolling cans, box slalom) -> The Fork (cheese wedge onto
//   the High Road deck, or the Low Road underneath) -> Freezer Merge ->
//   Baseboard Squeeze (shelf legs, flour dust, mouse hole) -> final hairpin.
//
// The main route is the Low Road. The High Road is a RouteDef (route 1) built
// from its own ribbon, mapped onto the main route's stations between the fork
// and the merge so laps and ranking are unchanged.
import * as Exact from '../exactMath.ts';
import { buildPath, makeRibbon, type PathPoint } from '../ribbon.ts';
import { PathBuilder } from '../pathBuilder.ts';
import { TAU, smoothstep } from '../vec.ts';

export const DOWNPOUR_ID = 'downpour-drift';

// ---------------------------------------------------------------------------
// Widths and heights
// ---------------------------------------------------------------------------
/** Main road half width (16 m road). */
export const HALF_MAIN = 8;
/** Wide sections: the fork corridor, freezer merge (20 m road). */
export const HALF_WIDE = 10;
/** Baseboard Squeeze and the mouse hole (12 m road). */
export const HALF_SQUEEZE = 6;
/** Low Road between the fork and the merge (12 m road). */
export const HALF_LOW = 6;
/** High Road deck (8.60 m: narrowed 5% twice from 11 m, then 3.5%, then 5% more, then ~5% more; owner requests 2026-10-24, 2026-11-23). */
export const HALF_DECK = 4.3;
/** Guardrail faces sit this far beyond the road edge. */
export const RAIL_OFFSET = 1.25;

// ---------------------------------------------------------------------------
// Path authoring: line/arc commands with named marks (shared/sim/pathBuilder.ts)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Main route (start/finish line at the origin, heading +Z)
// ---------------------------------------------------------------------------
/** Ramp: a 16 m kicker rising 4 m, on the left of the fork corridor. */
export const RAMP_LENGTH = 16;
export const RAMP_RISE = 4;
export const RAMP_WIDTH = 6.4;
export const RAMP_PROFILE: readonly number[] = [
  0, 0.1, 0.145, 0.185, 0.219, 0.254, 0.296, 0.353, 0.409, 0.465, 0.538, 0.611, 0.681, 0.774, 0.861, 0.945, 1,
];
/** Main-road lateral of the ramp (and of the deck's first stretch). */
export const RAMP_LATERAL = 5;
/** Deck surface height: the wedge's lip height, so a jump lands on it. */
export const DECK_HEIGHT = RAMP_RISE;
/** Deck front edge, metres past the lip (short karts fall short of it). */
const DECK_FRONT_GAP = 8;
/** Dead-straight landing zone (measured: >= 50 m after the front edge plus ~25 m). */
const LANDING_STRAIGHT = 78;
/** Slide from the deck back down to the floor at the merge. */
const SLIDE_LENGTH = 30;

const main = new PathBuilder({ x: 0, z: 0, h: 0 }, { wrapAngle: true });
main
  .mark('checkout')
  .line(120)
  .mark('produce')
  .turn(45, 55)
  .turn(45, -110)
  .turn(45, 55)
  .line(20)
  .mark('aisleTurn')
  .turn(22, -90)
  .mark('aisleA')
  .line(165)
  .turn(15, 180)
  .mark('aisleB')
  .line(165)
  .turn(15, -180)
  .mark('aisleC')
  .line(230)
  .mark('cerealTurn')
  .turn(24, -90)
  .mark('cereal')
  .line(130)
  .mark('forkTurn')
  .turn(26, 90)
  .mark('forkApproach')
  .line(36)
  .mark('rampStart')
  .line(RAMP_LENGTH)
  .mark('rampLip')
  .line(DECK_FRONT_GAP)
  .mark('deckFront')
  .line(LANDING_STRAIGHT)
  // The Low Road dives right under the end of the deck's landing straight,
  // runs back underneath its down leg, then the spill bend into the merge.
  .mark('diverge')
  .turn(26, -90)
  .line(14)
  .turn(26, 90)
  .mark('underpass')
  .line(64)
  .mark('spillBend')
  .turn(26, -90)
  .line(40)
  .mark('merge')
  .line(SLIDE_LENGTH)
  .mark('freezer')
  .line(90)
  .turn(20, -90)
  // Bakery Bends: two hairpin fingers up into the store, between bread racks.
  .mark('bakery')
  .line(45)
  .turn(20, -90)
  .line(110)
  .turn(16, 180)
  .line(110)
  .turn(20, -90)
  .line(40)
  .turn(20, -90)
  .line(110)
  .turn(16, 180)
  .line(110)
  .turn(20, -90)
  .mark('squeeze')
  .line(10)
  .turn(18, -50)
  .turn(18, 100)
  .turn(18, -100)
  .turn(18, 50)
  .line(10)
  .mark('mouseHole')
  .line(18)
  .mark('finalRun');
// Close the loop (a clockwise lap turns -360 degrees): line, final turn, line onto the start straight.
main.close({ x: 0, z: -40, h: -TAU }, 16, 'main loop');
main.mark('finalTurn').line(40).mark('end');

const mainPoints = buildPath({ x: 0, z: 0, heading: 0 }, main.cmds);
export const LENGTH = mainPoints[mainPoints.length - 1].u;
export const MARKS: Readonly<Record<string, number>> = main.marks;
const M = main.marks;

// Main half width by station.
/** Blend from `from` to `to` over `ramp` metres starting at `at`. */
const step = (u: number, at: number, ramp: number) => smoothstep(at, at + ramp, u);
export function mainHalfWidth(u: number): number {
  let w = HALF_MAIN;
  // Fork corridor widens to 20 m (deck over the left half).
  w += (HALF_WIDE - HALF_MAIN) * (step(u, M.forkApproach - 10, 10) - step(u, M.diverge - 4, 8));
  // Low Road 12 m from the divergence to the merge, then the 20 m freezer merge.
  w += (HALF_LOW - HALF_MAIN) * (step(u, M.diverge - 4, 8) - step(u, M.spillBend + 20, 10));
  w += (HALF_WIDE - HALF_MAIN) * (step(u, M.merge - 10, 10) - step(u, M.squeeze - 10, 10));
  // Baseboard Squeeze and mouse hole.
  w += (HALF_SQUEEZE - HALF_MAIN) * (step(u, M.squeeze - 10, 10) - step(u, M.finalRun, 8));
  return w;
}

const mainRibbon = makeRibbon(mainPoints.slice(0, -1), { closed: true, closedLength: LENGTH, half: mainHalfWidth });

// ---------------------------------------------------------------------------
// High Road deck (route 1)
// ---------------------------------------------------------------------------
// Stretch 1: straight over the left of the fork corridor (main stations).
// Stretch 2: its own ribbon (two tight turns, crossing over the Low Road),
//            stations mapped linearly onto the main span [diverge, merge].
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
const deck = new PathBuilder(divergePose, { wrapAngle: true });
deck.line(30).turn(32, -90).turn(32, 48).mark('deckCross');
deck.close(mergePose, 18, 'deck merge');
export const DECK_MIDDLE_LENGTH = deck.u;
/** High Road length between the fork and the merge vs the Low Road's. */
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
export function deckHeight(u: number): number {
  return u <= M.merge ? DECK_HEIGHT : DECK_HEIGHT * Math.max(0, (MERGE_END_U - u) / SLIDE_LENGTH);
}
const deckRibbon = makeRibbon(deckPoints, { half: () => HALF_DECK, height: deckHeight });

export { mainRibbon as MAIN_RIBBON, deckRibbon as DECK_RIBBON };

/** The slide's side wall: where the Low Road's left rail meets the slide's right edge. */
export const SLIDE_WALL_LATERAL = RAMP_LATERAL - HALF_DECK - 0.4;
/** The wall starts this far before the merge and angles the left rail in, steering karts right of the slide. */
export const SLIDE_WALL_TAPER = 24;
/** Guardrail faces of the main road. From just before the merge the left rail is a solid wall along
 * the slide's right edge, so nothing can drive under the slide; ahead of that it angles in. */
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
// Things on the road. Stations are main-route metres; positions come from the
// ribbons so the renderer draws exactly what the sim collides with.
// ---------------------------------------------------------------------------
export type Placed = { x: number; z: number; u: number; lateral: number; heading: number };
export function placeMain(u: number, lateral: number): Placed {
  const p = mainRibbon.pointAt(u, lateral);
  return { x: p.x, z: p.z, u, lateral, heading: mainRibbon.headingAt(u) };
}

/** The cheese wedge: start edge (height 0) to lip (height RAMP_RISE), curved like the aqueduct ramp model. */
export function rampGeometry() {
  const a = placeMain(M.rampStart, RAMP_LATERAL),
    b = placeMain(M.rampLip, RAMP_LATERAL);
  return { startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, width: RAMP_WIDTH, rise: RAMP_RISE, profile: RAMP_PROFILE };
}

/** Conveyor belts on the Checkout Sprint: boost lanes. */
export const CONVEYORS = [
  { u0: 24, u1: 40, lateralMin: 1.5, lateralMax: 6.5 },
  { u0: 66, u1: 82, lateralMin: -6.5, lateralMax: -1.5 },
] as const;

export type StaticKind = 'fruit-pyramid' | 'cereal-box' | 'wet-floor-sign' | 'shelf-leg' | 'toppled-can';
export type StaticObstacle = Placed & { kind: StaticKind; radius: number; slowFactor: number };
function obstacle(kind: StaticKind, u: number, lateral: number, radius: number, slowFactor: number): StaticObstacle {
  return { ...placeMain(u, lateral), kind, radius, slowFactor };
}
const S_ARC = (45 * 55 * Math.PI) / 180;
/** Static obstacles (all on the main route). */
export const STATIC_OBSTACLES: readonly StaticObstacle[] = [
  // Produce Patch: fruit pyramids in the middle of the S reversals; pass either side.
  obstacle('fruit-pyramid', M.produce + S_ARC, -0.5, 2.6, 0.72),
  obstacle('fruit-pyramid', M.produce + 3 * S_ARC, 0.5, 2.6, 0.72),
  // Cereal Canyon box slalom.
  obstacle('cereal-box', M.cereal + 62, 3, 1.9, 0.74),
  obstacle('cereal-box', M.cereal + 80, -3, 1.9, 0.74),
  // Wet-floor sign warning of the spill (Low Road).
  obstacle('wet-floor-sign', M.spillBend - 16, 2, 0.9, 0.8),
  // Baseboard Squeeze shelf legs: weave between them through the chicane.
  obstacle('shelf-leg', M.squeeze + 22, -2, 1.1, 0.72),
  obstacle('shelf-leg', M.squeeze + 52, 2, 1.1, 0.72),
  obstacle('shelf-leg', M.squeeze + 84, -2, 1.1, 0.72),
  obstacle('shelf-leg', M.squeeze + 114, 2, 1.1, 0.72),
];

/**
 * Cargo drones crossing the canyon. They fly back and forth (2026-11-23: they used to cross right to left
 * and then jump back to the right side): each leg takes CAN_PERIOD_TICKS, so a drone still crosses the
 * road once every 5 s, and it slows, stops and sets off again off the road at either end.
 */
export const CAN_RADIUS = 1.9;
export const CAN_PERIOD_TICKS = 300;
export const CAN_TRAVEL = 34;
/** Fraction of a leg spent speeding up (and again slowing down) at each end, all of it off the road. */
export const CAN_EASE = 0.2;
export const ROLLING_CANS = [
  { id: 'can-a', u: M.cereal + 30, phase: 0 },
  { id: 'can-b', u: M.cereal + 104, phase: 150 },
] as const;
/** Where along one leg (0..1 of CAN_TRAVEL) a drone is, `t` (0..1) of the way through it: constant speed in the
 * middle, eased in and out at the ends. Plain arithmetic, so the same on every runtime. */
function canLeg(t: number): number {
  const a = CAN_EASE,
    k = 1 / (1 - a);
  if (t < a) return (k * t * t) / (2 * a);
  if (t > 1 - a) {
    const r = 1 - t;
    return 1 - (k * r * r) / (2 * a);
  }
  return k * (t - a / 2);
}
/** Lateral of a drone at a tick (pure): -17 to +17 on one leg, back to -17 on the next. */
export function canLateral(phase: number, tick: number): number {
  const P2 = 2 * CAN_PERIOD_TICKS;
  const c = (((tick + phase) % P2) + P2) % P2;
  const f = c < CAN_PERIOD_TICKS ? canLeg(c / CAN_PERIOD_TICKS) : 1 - canLeg((c - CAN_PERIOD_TICKS) / CAN_PERIOD_TICKS);
  return -CAN_TRAVEL / 2 + CAN_TRAVEL * f;
}

/**
 * Street sweeper on the wide Freezer Merge (after both roads rejoin), driving a figure 8 (2026-11-23; it used to
 * sweep side to side on one spot): across the road and back while running up and down it twice as often, so its
 * two loops sit side by side, each stretched along the road, crossing in the middle of the road.
 */
export const SCRUBBER = {
  id: 'scrubber',
  u: M.freezer + 45,
  radius: 3.3,
  amplitude: 5.2,
  reach: 10,
  periodTicks: 1080,
};
export function scrubberLateral(tick: number): number {
  return SCRUBBER.amplitude * Exact.sin((tick * TAU) / SCRUBBER.periodTicks);
}
/** Metres up (+) or down (-) the road from SCRUBBER.u. */
export function scrubberAlong(tick: number): number {
  return SCRUBBER.reach * Exact.sin((2 * tick * TAU) / SCRUBBER.periodTicks);
}

/** Purple juice spill on the Low Road spill bend; the inside (right) edge stays clean (narrowed 2026-11-23: 9 m, was 10.4 m). */
export const SPILL = {
  u0: M.spillBend - 6,
  u1: M.spillBend + (26 * Math.PI) / 2 + 14,
  lateralMin: -2.4,
  lateralMax: 6.6,
  gripFactor: 0.35,
  speedFactor: 0.7,
};
/**
 * Sticky neon goo spilling from the drum: touching it slows you (STUCK_SPEED_FACTOR) for 2 s. It covers the
 * left of the road; the right ~6.5 m stays clean, so a careful line gets past.
 */
export const GOO = { u0: M.aisleB + 88, u1: M.aisleB + 106, lateralMin: -1.5, lateralMax: 8, stickSeconds: 2 };
/** The knocked-over drum the goo leaks from: a visual prop lying in a smashed gap of the left barrier, right up
 * against the road's edge strip (no collider). GAP is the length of barrier broken away around it. */
export const GOO_DRUM = { u: M.aisleB + 90, lateral: HALF_MAIN + RAIL_OFFSET + 0.25, gap: 6 };
/** Flour dust in the Baseboard Squeeze: slows you a little. */
export const FLOUR = {
  u0: M.squeeze + 40,
  u1: M.squeeze + 100,
  lateralMin: -1.5,
  lateralMax: 7,
  gripFactor: 0.8,
  speedFactor: 0.86,
};

/**
 * Pairs of main-road stations closer than both road halves + rails + `gap`
 * (excluding neighbours along the road). Empty for a valid layout.
 */
export function layoutClashes(gap = 4, stepM = 4): { u1: number; u2: number; clearance: number }[] {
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
      const d = Exact.hypot(pts[i].p.x - pts[j].p.x, pts[i].p.z - pts[j].p.z);
      const need = pts[i].h + pts[j].h + 2 * RAIL_OFFSET + gap;
      if (d < need) out.push({ u1: pts[i].u, u2: pts[j].u, clearance: d - need + gap });
    }
  return out;
}
