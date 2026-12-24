// Sno-Fi Summit: pure layout data (no three.js, no DOM, no Math.random).
//
// An abandoned waterpark at the foot of a red sandstone canyon, golden afternoon, a monsoon storm rolling
// in. The browser renderer and the shared sim both read this module, so the road you see is exactly the
// road the sim drives.
//
// Coordinates: metres, +Y up. Headings are yaws, forward = (sin h, 0, cos h); a positive heading change is
// a LEFT turn and +lateral is the driver's left (see track.ts). Stations `u` are metres along the main
// centreline from the start/finish line, so progress = u / LENGTH.
//
// One lap: Turnstile Plaza -> Cabana Sweep -> Lazy River Trench (dry channel, -6 m) -> Raft Conveyor (a
// moving belt up the Sun Spire) -> Summit Deck (climbing hairpin round the leaking tank, +46 m) -> The Fork:
// the Twister (main route, 2.5 walled spiral turns down the tower) or the Plunge (route 1: a steep open
// speed slide with no rails, then a long run-out loop back) -> The Flume (shallow water, current push)
// -> lip jump into the empty Wave Pool (Ghost Wave) -> beach climb -> Splash Fort (geysers) -> Storm Drain (pipe down to -12 m) -> Canyon Wash -> Gap jump jump -> Parking Lot climb.
import * as Exact from '../exactMath.ts';
import { buildPath, makeRibbon, type PathPoint } from '../ribbon.ts';
import { PathBuilder } from '../pathBuilder.ts';
import { TAU, smoothstep } from '../vec.ts';

export const SNOFI_ID = 'sno-fi-summit';

// ---------------------------------------------------------------------------
// Widths (half widths, metres)
// ---------------------------------------------------------------------------
export const HALF_PLAZA = 10; // plaza, cabana sweep, parking lot (20 m)
export const HALF_RIVER = 7.5; // lazy river trench (15 m)
export const HALF_CONVEYOR = 7; // raft conveyor (14 m)
export const HALF_SUMMIT = 8; // summit deck (16 m)
export const HALF_TWISTER = 7; // Twister tube (14 m, walled)
export const HALF_PLUNGE = 2.75;
export const HALF_FLUME = 9; // the flume (18 m)
export const HALF_POOL = 13; // wave pool (26 m)
export const HALF_FORT = 8; // splash fort (16 m)
export const HALF_DRAIN = 7; // storm drain pipe (14 m)
export const HALF_CANYON = 9; // canyon wash (18 m)
/** Guardrail faces sit this far beyond the road edge. */
export const RAIL_OFFSET = 1.25;

// ---------------------------------------------------------------------------
// Path authoring: line/arc commands with named marks (shared/sim/pathBuilder.ts)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Heights: piecewise-linear knots joined by parabolic fillets (C1), so grades stay exact where it matters
// (the conveyor, the Plunge) and changes of grade are smooth.
// ---------------------------------------------------------------------------
/** [station, height, fillet half-width]. */
export type HeightKnot = readonly [number, number, number];
function profile(knots: readonly HeightKnot[], period?: number): (u: number) => number {
  const n = knots.length;
  const slope = (i: number) => (knots[i + 1][1] - knots[i][1]) / (knots[i + 1][0] - knots[i][0]);
  for (let i = 1; i < n; i++) if (!(knots[i][0] > knots[i - 1][0])) throw new Error('height knots must increase');
  return (uRaw: number) => {
    let u = uRaw;
    if (period !== undefined) u = ((u % period) + period) % period;
    if (u <= knots[0][0]) return knots[0][1];
    if (u >= knots[n - 1][0]) return knots[n - 1][1];
    let i = 0;
    while (i < n - 2 && u >= knots[i + 1][0]) i++;
    // Fillet around the nearest interior knot, if inside its blend zone.
    for (const j of [i, i + 1]) {
      if (j <= 0 || j >= n - 1) continue;
      const [uj, hj, w] = knots[j];
      if (w > 0 && Math.abs(u - uj) < w) {
        const s0 = slope(j - 1),
          s1 = slope(j);
        return hj + s0 * (u - uj) + ((s1 - s0) * (u - uj + w) * (u - uj + w)) / (4 * w);
      }
    }
    return knots[i][1] + slope(i) * (u - knots[i][0]);
  };
}

// ---------------------------------------------------------------------------
// Main route (start/finish line at the origin, heading +Z). The main route takes the Twister.
// ---------------------------------------------------------------------------
/** Summit hairpin (around the leaking water tank) centreline radius. */
export const SUMMIT_RADIUS = 22;
/** Twister spiral: centreline radius and turn (2.5 full turns, walled). */
export const TWISTER_RADIUS = 27;
export const TWISTER_DEG = 900;
/** Raft conveyor run (horizontal metres) and the heights it climbs between. */
export const CONVEYOR_LEN = 160;
export const RIVER_DEPTH = -6;
export const CONVEYOR_TOP = 40;
export const SUMMIT_TOP = 48;
/** The flume's water level: from the Twister foot down to the lip. */
export const FLUME_TOP = 6;
export const FLUME_LIP = 2;
/** Wave pool floor, the storm drain / canyon wash floor. */
export const POOL_FLOOR = -5;
export const CANYON_FLOOR = -12;
/** Summit Deck exit straight (the Plunge kicker sits on its left). */
const SUMMIT_EXIT = 50;
/** Flume: straight past the merge, then a 90-degree right sweep of this radius. */
const FLUME_STRAIGHT = 150;
const FLUME_RADIUS = 95;
/** The Gap jump: length from the ramp lip to the far bank's top, depth of the fallen span, rubble climb. */
export const GAP_LEN = 30;
export const GAP_DEPTH = 5;
const GAP_FLOOR_END = 12;
/** Canyon wash straight after the S-bends (sets where the loop closes). */
const CANYON_RUN = 215;
/** Height of the ridge road above the village (prototype). */
export const RIDGE_TOP = 10;

const main = new PathBuilder({ x: 0, z: 0, h: 0 });
main
  .mark('plaza')
  .line(110)
  .mark('cabana')
  .turn(85, -90)
  .line(20)
  // Lazy river: dips into the dry channel and flows through three linked S-bends (drift-boost chains).
  .mark('river')
  .line(40)
  .turn(42, 38)
  .turn(42, -76)
  .turn(42, 76)
  .turn(42, -38)
  .line(26)
  .mark('grotto')
  .line(30)
  .turn(40, 90)
  .line(20)
  // Raft conveyor: a wide moving belt up the tower.
  .mark('conveyor')
  .line(CONVEYOR_LEN)
  // Summit Deck: climbing hairpin round the leaking tank, then the exit straight (the fork).
  .mark('summit')
  .turn(SUMMIT_RADIUS, 180)
  .mark('summitExit')
  .line(SUMMIT_EXIT)
  // The Twister: 2.5 turns down the outside of the tower.
  .mark('twister')
  .turn(TWISTER_RADIUS, -TWISTER_DEG)
  // The Flume: north past the Plunge's merge, then a long sweeping right; ends at the lip.
  .mark('flume')
  .line(FLUME_STRAIGHT)
  .turn(FLUME_RADIUS, -90)
  .line(20)
  .mark('lip')
  .line(10)
  // Wave Pool: land on the deep-end floor, the Ghost Wave rolls toward you, climb the beach.
  .mark('pool')
  .line(70)
  .mark('beach')
  .line(50)
  // Splash Fort: tight technical weave, turning south.
  .mark('fort')
  .turn(30, -90)
  .turn(26, 60)
  .turn(26, -60)
  .line(10)
  .turn(26, -55)
  .turn(26, 110)
  .turn(26, -55)
  .line(10)
  // Storm Drain: dive down the giant pipe under the park's back wall.
  .mark('drain')
  .line(120)
  // Canyon Wash: a long fast run between sandstone walls with a lazy S, then the washed-out bridge.
  .mark('canyon')
  .line(50)
  .turn(70, 40)
  .turn(70, -80)
  .turn(70, 40)
  .mark('canyonRun')
  .line(CANYON_RUN)
  .mark('gapRamp')
  .line(14)
  .mark('gap')
  .line(GAP_LEN + 6)
  .mark('gapLand')
  .line(80)
  // Parking Lot Sprint: climb out of the wash, swing across the lot and back to the gate.
  .mark('parking')
  .turn(90, -90)
  .line(60)
  // Weave between the abandoned golf carts and the light poles.
  .mark('lot')
  .turn(45, 45)
  .turn(45, -90)
  .turn(45, 45)
  .mark('lotMid')
  .line(40)
  .turn(45, -40)
  .turn(45, 80)
  .turn(45, -40);
// The ridge straight, the last corner, then a downhill S (the Schuss) into the finish straight. The S has the
// same chord as the straight it replaced, so the finish line stays where it was.
const SCHUSS_RADIUS = 75,
  SCHUSS_DEG = 26,
  SCHUSS_LEAD = 4;
const schussChord = 4 * SCHUSS_RADIUS * Exact.sin((SCHUSS_DEG * Math.PI) / 180);
main.mark('ridge');
main.close({ x: 0, z: -120 - SCHUSS_LEAD - schussChord, h: Math.round(main.pose.h / TAU) * TAU }, 70, 'main loop');
main
  .mark('schuss')
  .turn(SCHUSS_RADIUS, SCHUSS_DEG)
  .turn(SCHUSS_RADIUS, -2 * SCHUSS_DEG)
  .turn(SCHUSS_RADIUS, SCHUSS_DEG)
  .line(SCHUSS_LEAD);
main.mark('finalRun').line(120).mark('end');

const mainPoints = buildPath({ x: 0, z: 0, heading: 0 }, main.cmds);
export const LENGTH = mainPoints[mainPoints.length - 1].u;
export const MARKS: Readonly<Record<string, number>> = main.marks;
const M = main.marks;

const step = (u: number, at: number, ramp: number) => smoothstep(at, at + ramp, u);
/** Road half width changes along the lap: [station, new half width, blend metres]. */
const WIDTH_CHANGES: readonly (readonly [number, number, number])[] = [
  [M.river, HALF_RIVER, 12],
  [M.conveyor - 12, HALF_CONVEYOR, 10],
  [M.summit, HALF_SUMMIT, 8],
  [M.twister, HALF_TWISTER, 8],
  [M.flume, HALF_FLUME, 10],
  [M.lip - 2, HALF_POOL, 8],
  [M.fort, HALF_FORT, 10],
  [M.drain, HALF_DRAIN, 10],
  [M.canyon, HALF_CANYON, 10],
  [M.parking, HALF_PLAZA, 20],
];
export function mainHalfWidth(u: number): number {
  let w = HALF_PLAZA,
    prev = HALF_PLAZA;
  for (const [at, half, ramp] of WIDTH_CHANGES) {
    w += (half - prev) * step(u, at, ramp);
    prev = half;
  }
  return w;
}

/** The Twister descends evenly through its turns. */
const TWISTER_LEN = (TWISTER_RADIUS * TWISTER_DEG * Math.PI) / 180;
const TWISTER_TURN = TWISTER_RADIUS * 2 * Math.PI;
export const TWISTER_FIRST_DROP = 20;
export const MAIN_KNOTS: readonly HeightKnot[] = [
  [0, 0, 0],
  [M.river, 0, 8],
  [M.river + 90, RIVER_DEPTH, 10], // gentle dip into the trench (under 7%)
  [M.conveyor, RIVER_DEPTH, 8],
  [M.conveyor + CONVEYOR_LEN, CONVEYOR_TOP, 8], // the conveyor climbs 46 m (about 29%)
  [M.summitExit, SUMMIT_TOP, 8], // climbing hairpin round the tank
  [M.twister, SUMMIT_TOP, 14],
  // First turn drops faster (its second pass runs under the Plunge's top), then even down the rest.
  [M.twister + TWISTER_TURN, SUMMIT_TOP - TWISTER_FIRST_DROP, 24],
  [M.twister + TWISTER_LEN, FLUME_TOP, 30], // 2.5 turns down in all
  [M.flume + 60, FLUME_TOP - 1.6, 10], // the flume runs off the tower a little faster, then gently to the lip
  [M.lip, FLUME_LIP, 4],
  // The lip: the flume ends in a wall dropping to the pool floor (a kicker ramp launches karts off it). The floor
  // 2026-11-24: going off a jump dipped you down instead of launching you smoothly).
  [M.lip + 5.2, FLUME_LIP, 0.8],
  [M.lip + 8, POOL_FLOOR, 1.5],
  [M.beach, POOL_FLOOR, 10],
  [M.beach + 50, 0, 8], // the beach slope out of the pool (10%)
  [M.drain, 0, 8],
  [M.drain + 120, CANYON_FLOOR, 10], // down the drain pipe (10%)
  // The washed-out bridge: the middle span fell into the wash. A kart that doesn't clear it drops in and
  // climbs out up the rubble on the far bank.
  // (level right to the log ramp's lip, then over the edge: no sag at the end of the ramp)
  [M.gap + 1.4, CANYON_FLOOR, 0.6],
  [M.gap + 4, CANYON_FLOOR - GAP_DEPTH, 1.8],
  [M.gap + GAP_FLOOR_END, CANYON_FLOOR - GAP_DEPTH, 4],
  [M.gap + GAP_LEN, CANYON_FLOOR, 4],
  [M.parking, CANYON_FLOOR, 10],
  [M.parking + 180, 0, 10], // gentle climb out of the wash (under 7%)
  // The ridge (prototype): the lot's two weaves climb a hillside, dip, crest, then the road drops back
  // to the village down the Schuss in two steps. The last 78 m before the line are flat (the start grid).
  [M.lot + 10, 0, 8],
  [M.lot + 110, RIDGE_TOP - 3, 12],
  [M.lotMid + 20, RIDGE_TOP - 5, 10],
  [M.ridge - 15, RIDGE_TOP, 12],
  [M.ridge + 80, RIDGE_TOP - 0.5, 10],
  [M.schuss, RIDGE_TOP - 2.5, 8],
  [M.schuss + 60, RIDGE_TOP - 3.5, 8],
  [M.schuss + 95, 3, 8],
  [M.finalRun, 2.5, 8],
  [M.finalRun + 34, 0, 8],
  [LENGTH, 0, 0],
];
export const mainElevation = profile(MAIN_KNOTS, LENGTH);

const mainRibbon = makeRibbon(mainPoints.slice(0, -1), {
  closed: true,
  closedLength: LENGTH,
  half: mainHalfWidth,
  height: mainElevation,
});

// ---------------------------------------------------------------------------
// The Plunge (route 1): a kicker on the left of the Summit Deck exit launches you onto a dead-straight
// steep open slide (no rails) down the front of the tower, over the lazy river; at the bottom it swings
// round in a wide run-out loop and slides into the flume's left lane.
// ---------------------------------------------------------------------------
/** Kicker onto the Plunge: on the left of the Summit Deck exit. */
export const KICKER_LENGTH = 12;
export const KICKER_RISE = 1.6;
/** As wide as the Ski Jump it launches you onto. */
export const KICKER_WIDTH = 2 * HALF_PLUNGE;
export const KICKER_LATERAL = 4;
export const KICKER_BANK = 2.5;
export const KICKER_START = M.summitExit + 10;
export const KICKER_LIP = KICKER_START + KICKER_LENGTH;
const PLUNGE_FRONT_GAP = 0;
/**
 * Level landing straight at the top: a kart off the kicker must land on the Plunge while it is still above
 * the Summit Deck (the sim lands you on the highest surface under you), as on Downpour Drift's High Road deck.
 */
export const PLUNGE_LANDING = 40;
/** The steep drop: horizontal metres and grade, with a small kink halfway down. */
export const PLUNGE_DROP_LEN = 152;
export const PLUNGE_VEER_DEG = 10;
export const PLUNGE_KINK_DEG = 10;
/** Run-out straight at the foot (tunes the fork balance). */
export const PLUNGE_RUNOUT = 36;
/** Run-out loop radius (swings east round the Twister's foot). */
export const PLUNGE_LOOP_RADIUS = 47;
/** Height of the run-out loop: 12 m above the park, so it clears every road beneath it. */
export const PLUNGE_FOOT = 12;
/** Main-route lateral of the Plunge where it slides into the flume. */
/** (its outside left edge 0.75 m inside the flume's left wall, as when the slide was 9 m wide) */
export const PLUNGE_MERGE_LATERAL = HALF_FLUME + RAIL_OFFSET - (HALF_PLUNGE + 0.5) - 0.75;
/** Merge onto the flume: station on the main route, and the slide down to the water after it. */
export const MERGE_U = M.flume + 135;
export const MERGE_SLIDE = 30;
export const MERGE_END_U = MERGE_U + MERGE_SLIDE;

const deckStartU = KICKER_LIP + PLUNGE_FRONT_GAP;
const kickPose = (() => {
  const p = mainRibbon.pointAt(deckStartU - 8, KICKER_LATERAL);
  return { x: p.x, z: p.z, h: mainRibbon.headingAt(deckStartU - 8) };
})();
const mergePose = (() => {
  const p = mainRibbon.pointAt(MERGE_U, PLUNGE_MERGE_LATERAL);
  return { x: p.x, z: p.z, h: mainRibbon.headingAt(MERGE_U) };
})();
const plunge = new PathBuilder(kickPose);
// It veers a little left at the top (clear of the Twister's second turn beneath), then a small kink back halfway down.
plunge
  .line(8)
  .mark('front')
  .line(PLUNGE_LANDING)
  .mark('drop')
  .turn(150, PLUNGE_VEER_DEG)
  .line(PLUNGE_DROP_LEN / 2 - (150 * PLUNGE_VEER_DEG * Math.PI) / 180)
  .mark('kink')
  .turn(300, -PLUNGE_KINK_DEG)
  .line(PLUNGE_DROP_LEN / 2 - (300 * PLUNGE_KINK_DEG * Math.PI) / 180)
  .mark('foot')
  .line(PLUNGE_RUNOUT)
  .mark('loop')
  .turn(PLUNGE_LOOP_RADIUS, -180)
  .mark('return');
plunge.shift(mergePose, 90, 'plunge merge');
const PM = plunge.marks;
/** Plunge length between its front edge and the merge, vs the main route's span there. */
export const PLUNGE_LENGTH = plunge.u - PM.front;
export const PLUNGE_RATIO = PLUNGE_LENGTH / (MERGE_U - deckStartU);
/** Station mapping: Plunge path metres -> main-route stations (linear over the fork). */
const plungeToMain = (s: number) => deckStartU + (s - PM.front) / PLUNGE_RATIO;
export const PLUNGE_START_U = deckStartU;

const plungePts = buildPath({ x: kickPose.x, z: kickPose.z, heading: kickPose.h }, plunge.cmds);
const plungePoints: PathPoint[] = [];
for (const p of plungePts)
  plungePoints.push({ x: p.x, z: p.z, u: p.u < PM.front ? deckStartU - (PM.front - p.u) : plungeToMain(p.u) });
plungePoints.pop();
for (let u = MERGE_U; u <= MERGE_END_U + 24 + 1e-9; u += 1) {
  const c = mainRibbon.pointAt(u, PLUNGE_MERGE_LATERAL);
  plungePoints.push({ x: c.x, z: c.z, u });
}

/** Plunge heights (absolute), by main-route station. */
const plungeTop = SUMMIT_TOP + KICKER_RISE;
export const PLUNGE_KNOTS: readonly HeightKnot[] = [
  [deckStartU - 8, plungeTop, 0],
  [plungeToMain(PM.drop), plungeTop, 4],
  [plungeToMain(PM.drop + PLUNGE_DROP_LEN), PLUNGE_FOOT, 26],
  [plungeToMain(PM.return), PLUNGE_FOOT, 10],
  [MERGE_U, mainElevation(MERGE_U) + 1.2, 6], // slides down to just above the water
  [MERGE_END_U, mainElevation(MERGE_END_U), 4],
  [MERGE_END_U + 30, mainElevation(MERGE_END_U + 30), 0],
];
export const plungeHeight = profile(PLUNGE_KNOTS);
const plungeRibbon = makeRibbon(plungePoints, { half: () => HALF_PLUNGE, height: plungeHeight });
export { mainRibbon as MAIN_RIBBON, plungeRibbon as PLUNGE_RIBBON };

/** Grade of the Plunge's drop (fraction). */
export const PLUNGE_GRADE = (plungeTop - PLUNGE_FOOT) / PLUNGE_DROP_LEN;

/** Merge wall between the flume's right lane and the Plunge's slide (like Fifty-Fun's slide wall). */
export const MERGE_WALL_LATERAL = PLUNGE_MERGE_LATERAL - HALF_PLUNGE - 0.4;
/** Where the merge wall stands at full height, and where it ends (the lanes open into one flume). */
export const MERGE_WALL_START = MERGE_U - 2,
  MERGE_WALL_END = MERGE_END_U - 4;
/** The Plunge's lip and timber side: its outside edge is this far beyond its road edge (the renderer's lip). */
export const PLUNGE_SIDE = 0.5;
/** The Plunge's outside edge, from its centreline. */
export const PLUNGE_EDGE = HALF_PLUNGE + PLUNGE_SIDE;
/** Thickness of the funnel wall (= TRENCH_WALL, the renderer's wall thickness; declared later in this module). */
const FUNNEL_WALL = 0.6;
const FUNNEL_U0 = Math.floor(MERGE_U - 140),
  FUNNEL_BINS = 150;
const funnelEdgeTable = (() => {
  const t = new Array<number>(FUNNEL_BINS).fill(Infinity);
  for (let pu = MERGE_U - 150; pu <= MERGE_U; pu += 0.25) {
    const e = plungeRibbon.pointAt(pu, -PLUNGE_EDGE),
      n = mainRibbon.nearest(e.x, e.z);
    const i = Math.floor(n.u) - FUNNEL_U0;
    if (i >= 0 && i < FUNNEL_BINS && n.lateral < t[i]) t[i] = n.lateral;
  }
  return t;
})();
/** Main-route lateral of the Plunge's outside right edge at main station u (Infinity away from the funnel). */
export function plungeEdgeOnMain(u: number): number {
  const f = u - FUNNEL_U0 - 0.5,
    i = Math.floor(f);
  if (i < 0 || i + 1 >= FUNNEL_BINS) return Infinity;
  const a = funnelEdgeTable[i],
    b = funnelEdgeTable[i + 1];
  if (!isFinite(a) || !isFinite(b)) return Math.min(a, b);
  return a + (b - a) * (f - i);
}
/** First main station of the funnel: where the wall under the Plunge's right edge cuts inside the flume's left wall. */
export const FUNNEL_START = (() => {
  for (let u = FUNNEL_U0; u < MERGE_WALL_START; u += 0.25)
    if (plungeEdgeOnMain(u) - FUNNEL_WALL < mainHalfWidth(u) + RAIL_OFFSET) return u;
  throw new Error('Plunge funnel: the Plunge never crosses the flume');
})();
const FORK_U0 = Math.floor(KICKER_LIP),
  FORK_BINS = 80;
const forkEdgeTable = (() => {
  const t = new Array<number>(FORK_BINS).fill(Infinity);
  for (let pu = deckStartU; pu <= deckStartU + FORK_BINS * 1.4; pu += 0.25) {
    const e = plungeRibbon.pointAt(pu, -PLUNGE_EDGE),
      n = mainRibbon.nearest(e.x, e.z, pu, 40);
    const i = Math.floor(n.u) - FORK_U0;
    if (i >= 0 && i < FORK_BINS && n.lateral < t[i]) t[i] = n.lateral;
  }
  return t;
})();
/** Main-route lateral of the Ski Jump's outside right edge at main station u, past the kicker (Infinity elsewhere). */
export function forkEdgeOnMain(u: number): number {
  const f = u - FORK_U0 - 0.5,
    i = Math.floor(f);
  if (i < 0 || i + 1 >= FORK_BINS) return Infinity;
  const a = forkEdgeTable[i],
    b = forkEdgeTable[i + 1];
  if (!isFinite(a) || !isFinite(b)) return Math.min(a, b);
  return a + (b - a) * (f - i);
}
/** A kart's half width in the sim (race.ts KART_RADIUS): a rail this far left of the kicker's edge keeps karts on it. */
const FORK_KART = 1.75;
/** Left rail beside the kicker: a kart's centre can come no further left than the kicker's left edge. */
/**
 * How far inside the kicker's left edge the rail beside it holds a kart's centre (2026-12-02). It used to hold the
 * centre exactly on that edge: a kart running along the rail was on the ramp one tick and off it the next (dropped
 * to the deck, then lifted back up the sheer side), and reached the lip on the very edge of the Ski Jump, where it
 * fell off the left. A metre inside, the rail delivers it onto the slide.
 */
export const KICKER_RAIL_INSET = 1;
export const KICKER_GUARD = KICKER_LATERAL + KICKER_WIDTH / 2 + FORK_KART - KICKER_RAIL_INSET;
/** How fast (lateral m per m) the wall under the deck closes from KICKER_GUARD to the deck's right edge past the lip. */
const FORK_DIAGONAL = 1.2;
/** The fork's left rail at station u (Infinity where it does not apply). */
function forkRail(u: number): number {
  if (u < KICKER_START - 8 || u >= FORK_U0 + FORK_BINS - 1) return Infinity;
  const w = mainHalfWidth(u) + RAIL_OFFSET;
  if (u < KICKER_LIP) return w - (w - KICKER_GUARD) * smoothstep(KICKER_START - 8, KICKER_START, u);
  return Math.max(forkEdgeOnMain(u) - FUNNEL_WALL, KICKER_GUARD - (u - KICKER_LIP) * FORK_DIAGONAL);
}
/** Last main station where the fork's wall stands inside the road's own left rail. */
export const FORK_END = (() => {
  for (let u = KICKER_LIP + 60; u > KICKER_LIP; u -= 0.25)
    if (forkRail(u) < mainHalfWidth(u) + RAIL_OFFSET) return u + 0.25;
  throw new Error('fork: the skirt never meets the left wall');
})();
/** Guardrail faces of the main road. The Twister and the flume are walled; the merge has a funnel and a wall. */
export function mainRails(u: number): { min: number; max: number } {
  const w = mainHalfWidth(u) + RAIL_OFFSET;
  if (u >= KICKER_START - 8 && u < FORK_END) return { min: -w, max: Math.min(w, forkRail(u)) };
  if (u >= MERGE_WALL_START && u < MERGE_WALL_END) return { min: -w, max: MERGE_WALL_LATERAL };
  if (u >= FUNNEL_START && u < MERGE_WALL_START)
    return { min: -w, max: Math.max(MERGE_WALL_LATERAL, Math.min(w, plungeEdgeOnMain(u) - FUNNEL_WALL)) };
  return { min: -w, max: w };
}
/**
 * Where the Plunge runs inside the flume's walls, the flume's walls are its rails too: on the right the
 * funnel and merge wall (their face on the Plunge's side), on the left the flume's own left wall once the
 * slide is inside it. Elsewhere the Plunge is open (no rails). Lateral is the Plunge's own; a table per
 * half metre of Plunge station.
 */
const PLUNGE_RAIL_U0 = Math.floor(FUNNEL_START - 20),
  PLUNGE_RAIL_U1 = Math.ceil(MERGE_END_U + 24);
const OPEN = 1e6;
const plungeRailTable = (() => {
  const out: { min: number; max: number }[] = [];
  for (let pu = PLUNGE_RAIL_U0; pu <= PLUNGE_RAIL_U1; pu += 0.5) {
    const c = plungeRibbon.pointAt(pu, 0),
      n = mainRibbon.nearest(c.x, c.z);
    const q = plungeRibbon.pointAt(pu, 1),
      s = mainRibbon.nearest(q.x, q.z, n.u, 20).lateral - n.lateral; // d(main lateral)/d(Plunge lateral)
    const toPlunge = (mainLat: number) => (mainLat - n.lateral) / s;
    const w = mainHalfWidth(n.u) + RAIL_OFFSET;
    let min = -OPEN,
      max = OPEN;
    // right: the funnel or merge wall's face on the Plunge's side, measured from the slide's outside right edge
    const E = PLUNGE_EDGE,
      e = plungeRibbon.pointAt(pu, -E),
      ne = mainRibbon.nearest(e.x, e.z, n.u, 30),
      re = mainRails(ne.u);
    if (ne.u < MERGE_WALL_END && re.max < mainHalfWidth(ne.u) + RAIL_OFFSET) {
      const a = -E + (re.max + FUNNEL_WALL - ne.lateral) / s;
      if (s > 0) min = a;
      else max = -a;
    }
    // left: the flume's own left wall, once the slide is inside it (never while the wall's line is under the slide)
    const b = toPlunge(w) * Math.sign(s); // > 0 on the slide's left
    if (n.u >= FUNNEL_START && n.u < MERGE_END_U && b >= PLUNGE_EDGE - 0.05 && b < PLUNGE_EDGE + 3) {
      if (s > 0) max = b;
      else min = -b;
    }
    out.push({ min, max });
  }
  return out;
})();
/** Rails of the Plunge at its station u (open everywhere but inside the flume). */
export function plungeRails(u: number): { min: number; max: number } {
  const i = Math.round((u - PLUNGE_RAIL_U0) / 0.5);
  return i >= 0 && i < plungeRailTable.length ? plungeRailTable[i] : { min: -OPEN, max: OPEN };
}

/** Sections, for lighting and audio. */
export function sectionAt(u: number): string {
  const order = [
    'plaza',
    'cabana',
    'river',
    'conveyor',
    'summit',
    'twister',
    'flume',
    'pool',
    'beach',
    'fort',
    'drain',
    'canyon',
    'parking',
  ];
  let name = 'plaza';
  for (const s of order) if (u >= M[s]) name = s;
  return name;
}

// ---------------------------------------------------------------------------
// Things on and beside the road. Stations are main-route metres.
// ---------------------------------------------------------------------------
export type Placed = { x: number; y: number; z: number; u: number; lateral: number; heading: number };
export function placeMain(u: number, lateral: number): Placed {
  const p = mainRibbon.pointAt(u, lateral);
  return { x: p.x, y: p.y, z: p.z, u, lateral, heading: mainRibbon.headingAt(u) };
}
/** Centre of an arc starting at station `u` turning `deg` (sign = direction) on `radius`. */
function arcCentre(u: number, radius: number, deg: number) {
  const p = mainRibbon.pointAt(u, (deg > 0 ? 1 : -1) * radius);
  return { x: p.x, y: p.y, z: p.z };
}
/** The Sun Spire's axis: the summit tank (centre of the summit hairpin). */
export const TOWER = arcCentre(M.summit, SUMMIT_RADIUS, 180);
/** The Twister's axis. */
export const TWISTER_AXIS = arcCentre(M.twister, TWISTER_RADIUS, -TWISTER_DEG);

/** The Plunge kicker: start edge (height 0) to lip (height KICKER_RISE). */
export function kickerGeometry() {
  const a = placeMain(KICKER_START, KICKER_LATERAL),
    b = placeMain(KICKER_LIP, KICKER_LATERAL);
  // The bank is on the road's side (smaller laterals): which sign that is for rampAt() is read off a point there.
  const c = placeMain(KICKER_START, KICKER_LATERAL - 1),
    side: 1 | -1 = (c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x) > 0 ? 1 : -1;
  return {
    startX: a.x,
    startZ: a.z,
    endX: b.x,
    endZ: b.z,
    width: KICKER_WIDTH,
    rise: KICKER_RISE,
    bank: { side, width: KICKER_BANK },
  };
}
/** Flume lip kicker: the whole width of the flume's end, launching karts into the pool. */
export const LIP_KICKER = { u0: M.lip - 6, length: 10, rise: 1.2 };
export function lipGeometry() {
  const a = placeMain(LIP_KICKER.u0, 0),
    b = placeMain(LIP_KICKER.u0 + LIP_KICKER.length, 0);
  return { startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, width: 2 * HALF_FLUME + 2, rise: LIP_KICKER.rise };
}
/** Gap jump jump ramp: the broken bridge deck tilts up at its end. */
export const GAP_RAMP = { u0: M.gapRamp, length: 14, rise: 4 };
export function gapGeometry() {
  const a = placeMain(GAP_RAMP.u0, 0),
    b = placeMain(GAP_RAMP.u0 + GAP_RAMP.length, 0);
  return { startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, width: 2 * HALF_CANYON + 2, rise: GAP_RAMP.rise };
}

/**
 * Whoops (prototype): small full-width rollers you hop off at speed. Two in the gorge before the pickups and
 * the big jump, one on the ridge straight.
 */
export const ROLLERS = [
  { id: 'gorge-1', u0: M.canyonRun + 12, length: 10, rise: 1 },
  { id: 'gorge-2', u0: M.canyonRun + 60, length: 10, rise: 1 },
  { id: 'ridge', u0: M.ridge + 34, length: 10, rise: 1.1 },
] as const;
export function rollerGeometry(r: { u0: number; length: number; rise: number }) {
  const a = placeMain(r.u0, 0),
    b = placeMain(r.u0 + r.length, 0);
  return { startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, width: 2 * mainHalfWidth(r.u0) + 2, rise: r.rise };
}

/** Boost pads. Each one creates a choice (see the plan's "Boosts and surfaces" table). */
export const BOOST_PADS = [
  // Cabana Sweep: two pads on the outside of the long right.
  { id: 'cabana-1', u0: M.cabana + 30, u1: M.cabana + 44, lateralMin: 3, lateralMax: 8 },
  { id: 'cabana-2', u0: M.cabana + 80, u1: M.cabana + 94, lateralMin: 3, lateralMax: 8 },
  // Summit Deck exit, on the Plunge side: commits you to the Plunge at full speed.
  { id: 'summit', u0: M.summitExit - 10, u1: M.summitExit + 2, lateralMin: 1, lateralMax: 7 },
  // Twister: inside line of turn two (right-hand spiral: the inside is the right, negative lateral).
  {
    id: 'twister',
    u0: M.twister + TWISTER_RADIUS * 2 * Math.PI * 1.1,
    u1: M.twister + TWISTER_RADIUS * 2 * Math.PI * 1.1 + 12,
    lateralMin: -6,
    lateralMax: -1.5,
  },
  // Flume lip, left: a longer jump that lands past the Ghost Wave's starting line.
  { id: 'lip', u0: M.lip - 20, u1: M.lip - 8, lateralMin: 2, lateralMax: 8 },
  // Pool beach, outside of the exit climb.
  { id: 'beach', u0: M.beach + 20, u1: M.beach + 32, lateralMin: 4, lateralMax: 10 },
  // too close together": the second used to lie under the item row).
  { id: 'drain-1', u0: M.drain + 24, u1: M.drain + 36, lateralMin: -3, lateralMax: 3 },
  { id: 'drain-2', u0: M.drain + 100, u1: M.drain + 112, lateralMin: -3, lateralMax: 3 },
  // Before the Gap jump: a longer, faster landing.
  { id: 'gap', u0: M.gapRamp - 26, u1: M.gapRamp - 14, lateralMin: -3, lateralMax: 3 },
] as const;

/** Moving surfaces: the raft conveyor belt (centre full push, rough rollers at the edges) and the flume current. */
export const CONVEYOR_FLOW = 9;
export const CONVEYOR_EDGE_FLOW = 4;
export const CONVEYOR_CORE = 4.5;
export const FLUME_FLOW = 7;
export const STORM_FLOW_SCALE = 2;
export const FLUME_STORM_FLOW = FLUME_FLOW * STORM_FLOW_SCALE;
/**
 * The flume current runs from the Plunge's merge to the lip, so both routes get exactly the same push
 * (above the merge the Twister foot is shallow, still water).
 */
export const FLUME_ZONE = { u0: MERGE_U, u1: M.lip - 6 };

// ------------------------------------------------------------- hazards
// Every hazard is a pure function of the sim tick (60 per second), or of the Yeti's own clock (the ticks since
// he woke). What warns of them (the snowball's wobble on its bank, the Yeti's shadow) comes
// from the same functions, so it is always exactly right. Sno-Fi Summit shows no warning lamps: the wave's
// beacon is still computed here (and tested), but nothing draws it, and the icicles have no warning at all.

/** Rolling inner tubes: bounce down the lazy river's side stairs and roll across the channel. */
export const TUBE_RADIUS = 1.5;
export const TUBE_PERIOD_TICKS = 300;
/** The tube wobbles at the top of its stairs this long before it drops (the warning). */
export const TUBE_WARN_TICKS = 60;
export const TUBE_ROLL_TICKS = 180;
export const TUBES = [
  { id: 'tube-1', u: M.river + 70, phase: 0, from: 1 as 1 | -1 },
  { id: 'tube-2', u: M.river + 150, phase: 100, from: -1 as 1 | -1 },
] as const;
/**
 * `y` is the height of the tube's lowest point (absolute): on the bank at park level, falling off the
 * wall, bouncing on the trench floor. The sim uses it so a tube still high in the air never hits a kart.
 */
export type TubeState = { lateral: number; y: number; rolling: boolean; wobble: boolean };
/** Waiting spot on the bank top: beyond the trench wall. */
export const TUBE_PARK = HALF_RIVER + RAIL_OFFSET + 2.5;
/** Trench walls are this thick (the renderer draws them so); a tube drops when its centre passes the bank's edge. */
export const TRENCH_WALL = 0.6;
const TUBE_EDGE = HALF_RIVER + RAIL_OFFSET + TRENCH_WALL;
const TUBE_LEGS: readonly (readonly [number, number, number])[] = [
  [16, TUBE_EDGE, 0], // roll to the edge of the bank
  [36, 5.6, -1], // fall off the wall
  [16, 3.4, 0.9], // first bounce
  [10, 2.2, 0.25], // small second bounce
  [TUBE_ROLL_TICKS - 78, -TUBE_PARK, 0], // roll across and into the far wall's drain
];
export function tubeState(t: { u: number; phase: number; from: 1 | -1 }, tick: number): TubeState {
  const p = TUBE_PERIOD_TICKS,
    tt = (((tick + t.phase) % p) + p) % p;
  const floor = mainElevation(t.u),
    bank = Math.max(0, floor);
  if (tt < TUBE_WARN_TICKS) return { lateral: t.from * TUBE_PARK, y: bank, rolling: false, wobble: true };
  if (tt < TUBE_WARN_TICKS + TUBE_ROLL_TICKS) {
    let s = tt - TUBE_WARN_TICKS,
      from = TUBE_PARK;
    for (const [n, to, hop] of TUBE_LEGS) {
      if (s < n) {
        const g = s / n,
          lat = from + (to - from) * g;
        const y =
          hop < 0
            ? bank - (bank - floor) * g * g
            : hop > 0
              ? floor + 4 * hop * g * (1 - g)
              : from > TUBE_EDGE - 1e-9
                ? bank
                : floor;
        return { lateral: t.from * lat, y, rolling: true, wobble: false };
      }
      s -= n;
      from = to;
    }
  }
  return { lateral: -t.from * TUBE_PARK, y: floor, rolling: false, wobble: false };
}

export const RAFT_RADIUS = 1.9;
/** Sled speed along the spiral (m/s): about half a kart's, so you catch it and have to get by it. */
export const RAFT_SPEED = 18;
/** Where the run starts (the top chute's lip) and ends (the bottom chute's lip). */
export const RAFT_U0 = M.twister + 10,
  RAFT_U1 = M.flume - 6;
/** The chutes: each is this long, the sled rises up the top one and sinks down the bottom one. */
export const RAFT_CHUTE = 9;
/** Ticks the sled takes to ride up out of the top chute and to sink down the bottom one. */
export const RAFT_RISE_TICKS = Math.round((RAFT_CHUTE / RAFT_SPEED) * 60 * 1.6),
  RAFT_SINK_TICKS = Math.round((RAFT_CHUTE / RAFT_SPEED) * 60);
/** How deep under the road the sled is at the far end of a chute (its top just hidden). */
export const RAFT_DEPTH = 1.9;
const RAFT_RUN_TICKS = Math.round(((RAFT_U1 - RAFT_U0) / RAFT_SPEED) * 60);
/** One sled's cycle: rise, run, sink, then wait under the floor. Three sleds run it a third of a cycle apart. */
export const RAFT_CYCLE_TICKS = 1560;
export const RAFT_GAP_TICKS = RAFT_CYCLE_TICKS / 3;
export const RAFTS = [
  { id: 'raft', phase: 0 },
  { id: 'raft-2', phase: RAFT_GAP_TICKS },
  { id: 'raft-3', phase: 2 * RAFT_GAP_TICKS },
] as const;
/** The weave: how far either side of the middle it swings, and the distance (m) of one full swing there and back. */
export const RAFT_WEAVE = 4.2,
  RAFT_WEAVE_LEN = 90;
/** It comes out of its chute and goes into the other one in the middle of the road, weaving in between. */
export const RAFT_TOP_LATERAL = -2.6;
export function raftWeave(u: number, dir: 1 | -1): number {
  const env = smoothstep(RAFT_U0, RAFT_U0 + 24, u) * (1 - smoothstep(RAFT_U1 - 30, RAFT_U1, u));
  return (
    RAFT_TOP_LATERAL * (1 - smoothstep(RAFT_U0, RAFT_U0 + 30, u)) +
    dir * RAFT_WEAVE * env * Exact.sin((TAU * (u - RAFT_U0)) / RAFT_WEAVE_LEN)
  );
}
export type RaftState = {
  u: number;
  lateral: number;
  /** Height of the sled's base relative to the road (0 on the road, negative while in a chute). */
  depth: number;
  /** Solid: on the road (not in a chute). */
  solid: boolean;
  /** Which side its weave set off to (+1 left, -1 right). */
  dir: 1 | -1;
  /** In sight: rising, running or sinking (false while it waits under the floor). */
  shown: boolean;
};
/** Where sled `r` is at a tick. */
export function raftState(tick: number, r: { phase: number } = RAFTS[0]): RaftState {
  const c = RAFT_CYCLE_TICKS,
    k = tick - r.phase,
    t = ((k % c) + c) % c,
    run = Math.floor(k / c);
  const dir = (run % 2 === 0 ? 1 : -1) as 1 | -1;
  const R = RAFT_RISE_TICKS,
    N = RAFT_RUN_TICKS,
    D = RAFT_SINK_TICKS;
  if (t < R) {
    const f = t / R,
      e = 1 - (1 - f) * (1 - f);
    return {
      u: RAFT_U0 - RAFT_CHUTE * (1 - f),
      lateral: RAFT_TOP_LATERAL,
      depth: -RAFT_DEPTH * (1 - e),
      solid: false,
      dir,
      shown: true,
    };
  }
  if (t < R + N) {
    const u = RAFT_U0 + ((RAFT_U1 - RAFT_U0) * (t - R)) / N;
    return { u, lateral: raftWeave(u, dir), depth: 0, solid: true, dir, shown: true };
  }
  if (t < R + N + D) {
    const f = (t - R - N) / D;
    return { u: RAFT_U1 + RAFT_CHUTE * f, lateral: 0, depth: -RAFT_DEPTH * f * f, solid: false, dir, shown: true };
  }
  return { u: RAFT_U1 + RAFT_CHUTE, lateral: 0, depth: -RAFT_DEPTH - 1, solid: false, dir, shown: false };
}

export const RAFT_DOOR_TICKS = 14;
export function raftDoorOpen(tick: number, which: 'top' | 'bottom'): number {
  const R = RAFT_RISE_TICKS,
    N = RAFT_RUN_TICKS,
    D = RAFT_SINK_TICKS,
    c = RAFT_CYCLE_TICKS,
    O = RAFT_DOOR_TICKS;
  // the stretch of each sled's cycle during which a chute is in use, and the doors are open
  const [a, b] = which === 'top' ? [0, R + 8] : [R + N - 10, R + N + D];
  let best = 0;
  for (const r of RAFTS) {
    const t = (((tick - r.phase) % c) + c) % c;
    // opening before, closing after (wrapping round the cycle for the top chute's opening)
    for (const s of [t, t - c]) {
      const f = s < a ? 1 - (a - s) / O : s > b ? 1 - (s - b) / O : 1;
      best = Math.max(best, Math.min(1, Math.max(0, f)));
    }
  }
  return best * best * (3 - 2 * best);
}
export const WATER_U0 = RAFT_U1 + RAFT_CHUTE + 10;

export const GROOMER = {
  u0: M.canyon + 68,
  u1: M.canyon + 200,
  lane: 4.4,
  speed: 9,
  length: 7.4,
  width: 3.9,
  radius: 2.05,
} as const;
const GROOMER_TURN = Math.PI * GROOMER.lane,
  GROOMER_RUN = GROOMER.u1 - GROOMER.u0;
/** Distance round one loop (m), and ticks per loop. */
export const GROOMER_LOOP = 2 * GROOMER_RUN + 2 * GROOMER_TURN;
export const GROOMER_PERIOD_TICKS = Math.round((GROOMER_LOOP / GROOMER.speed) * 60);
/** Where along its loop (station, lateral) the groomer's middle is at loop distance `d` (any real number). */
function groomerAt(d: number): { u: number; lateral: number } {
  const s = ((d % GROOMER_LOOP) + GROOMER_LOOP) % GROOMER_LOOP,
    R = GROOMER.lane,
    A = GROOMER_RUN,
    T = GROOMER_TURN;
  if (s < A) return { u: GROOMER.u0 + s, lateral: -R };
  if (s < A + T) {
    const a = (s - A) / R;
    return { u: GROOMER.u1 + R * Exact.sin(a), lateral: -R * Exact.cos(a) };
  }
  if (s < 2 * A + T) return { u: GROOMER.u1 - (s - A - T), lateral: R };
  const a = (s - 2 * A - T) / R;
  return { u: GROOMER.u0 - R * Exact.sin(a), lateral: R * Exact.cos(a) };
}
/** The groomer at a tick: its middle (station, lateral) and which way it faces, as loop distance just ahead. */
export function groomerState(tick: number): { u: number; lateral: number; d: number } {
  const d = (tick * GROOMER.speed) / 60;
  return { ...groomerAt(d), d };
}
/** The middle of one of the groomer's two collision circles (+1 its front, -1 its back) at a tick. */
export function groomerPart(tick: number, end: 1 | -1): { u: number; lateral: number } {
  return groomerAt((tick * GROOMER.speed) / 60 + end * GROOMER.length * 0.27);
}

/**
 * The Ghost Wave: every WAVE_PERIOD_TICKS the wave machine (its wall stands under the flume lip, behind
 * the landing) coughs a thin sheet of water across the pool floor toward the beach, chasing the karts.
 * Touching it makes you slide. The beacon turns red and the gates shudder WAVE_WARN_TICKS first. The lip
 * pad's longer jump lands past the wave's starting line, so you can outrun it.
 */
export const WAVE_PERIOD_TICKS = 480;
export const WAVE_WARN_TICKS = 90;
export const WAVE_SWEEP_TICKS = 150;
export const WAVE_THICKNESS = 7;
export const WAVE_GRIP = 0.4;
/** The wave runs from the machine wall (under the lip) to the beach foot, slower than a kart. */
export const WAVE_FROM = M.lip + 10,
  WAVE_TO = M.beach + 6;
/** Where the wave front is (station) at a tick, or null while the pool is dry. */
export function waveFront(tick: number): number | null {
  const p = WAVE_PERIOD_TICKS,
    t = ((tick % p) + p) % p;
  if (t < WAVE_WARN_TICKS || t >= WAVE_WARN_TICKS + WAVE_SWEEP_TICKS) return null;
  const g = (t - WAVE_WARN_TICKS) / WAVE_SWEEP_TICKS;
  return WAVE_FROM + (WAVE_TO - WAVE_FROM) * g;
}
/** Wave-machine beacon: red while warning and while the wave runs. */
export function waveBeacon(tick: number): 'red' | 'green' {
  const p = WAVE_PERIOD_TICKS,
    t = ((tick % p) + p) % p;
  return t < WAVE_WARN_TICKS + WAVE_SWEEP_TICKS ? 'red' : 'green';
}

export const GEYSER_RADIUS = 1.3;
export const GEYSER_PERIOD_TICKS = 240;
/** The fall: from the arch to the road, 0.4 s. This is all the notice there is. */
export const GEYSER_FALL_TICKS = 24;
export const GEYSER_ON_TICKS = 75;
/** Where an arch's icicles hang across the 16 m road (laterals): any two neighbours leave a kart-wide gap. */
export const GEYSER_SLOTS = [-5.6, -2.8, 0, 2.8, 5.6] as const;
export const GEYSERS = [
  { id: 'geyser-1', u: M.fort + 20, phase: 0 },
  { id: 'geyser-2', u: M.fort + 32, phase: 40 },
  { id: 'geyser-3', u: M.fort + 62, phase: 80 },
  { id: 'geyser-4', u: M.fort + 82, phase: 120 },
  { id: 'geyser-5', u: M.fort + 96, phase: 160 },
  { id: 'geyser-6', u: M.fort + 118, phase: 200 },
] as const;
/** 0 hanging, 1 falling (not solid yet), 2 standing in the road (solid). */
export function geyserPhase(g: { phase: number }, tick: number): 0 | 1 | 2 {
  const p = GEYSER_PERIOD_TICKS,
    t = (((tick + g.phase) % p) + p) % p;
  if (t < GEYSER_FALL_TICKS) return 1;
  if (t < GEYSER_FALL_TICKS + GEYSER_ON_TICKS) return 2;
  return 0;
}
/** Which of the arch's icicles (index into GEYSER_SLOTS) drops in the period that `tick` is in. */
export function geyserSlot(g: { u: number; phase: number }, tick: number): number {
  const drop = Math.floor((tick + g.phase) / GEYSER_PERIOD_TICKS);
  // an integer hash of (arch, drop number): no state, so any tick can be asked in any order
  let h = Math.imul((Math.round(g.u * 8) + g.phase) | 0, 0x9e3779b1) ^ Math.imul((drop + 0x632be5ab) | 0, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) % GEYSER_SLOTS.length;
}
/** Lateral of the icicle that drops in the period that `tick` is in. */
export function geyserLateral(g: { u: number; phase: number }, tick: number): number {
  return GEYSER_SLOTS[geyserSlot(g, tick)];
}

/** Blown sand drifts at the road edges (slow like grass) and the grotto's algae slick. */
export const SAND_DRIFTS = [
  {
    id: 'sand-cabana',
    u0: M.cabana + 50,
    u1: M.cabana + 130,
    lateralMin: -HALF_PLAZA - 1,
    lateralMax: -HALF_PLAZA + 2.2,
  },
  {
    id: 'sand-parking',
    u0: M.parking + 60,
    u1: M.parking + 150,
    lateralMin: HALF_PLAZA - 2.2,
    lateralMax: HALF_PLAZA + 1,
  },
] as const;
const ALGAE_U0 = M.grotto + 5,
  ALGAE_U1 = M.grotto + 23,
  ALGAE_C = -5.1,
  ALGAE_H = 3.1;
const algaeBand = (u: number): { min: number; max: number } | null => {
  const t = (u - ALGAE_U0) / (ALGAE_U1 - ALGAE_U0);
  if (!(t > 0 && t < 1)) return null;
  const round = Math.sqrt(Exact.sin(Math.PI * t)),
    c = ALGAE_C + 0.6 * Exact.sin(TAU * t * 0.8 + 0.9);
  const up = ALGAE_H * round * (1 + 0.18 * Exact.sin(u * 0.61 + 1.3) + 0.1 * Exact.sin(u * 1.37 + 0.4));
  const dn = ALGAE_H * round * (1 + 0.2 * Exact.sin(u * 0.53 + 4.1) + 0.1 * Exact.sin(u * 1.21 + 2.2));
  return { min: Math.max(-HALF_RIVER - 1, c - dn), max: Math.min(-1.2, c + up) };
};
export const ALGAE = (() => {
  let lo = Infinity,
    hi = -Infinity;
  for (let u = ALGAE_U0; u <= ALGAE_U1; u += 0.25) {
    const q = algaeBand(u);
    if (q) {
      lo = Math.min(lo, q.min);
      hi = Math.max(hi, q.max);
    }
  }
  return { u0: ALGAE_U0, u1: ALGAE_U1, lateralMin: lo, lateralMax: hi, gripFactor: 0.5, band: algaeBand };
})();
export const ICE_GRIP = 0.07;
export const ICE_STRIPS = (
  [
    [M.lot + 30, M.lot + 80, -8.5, -3.5], // into the long right: its inside line
    [M.lot + 100, M.lot + 140, 3, 8], // out of it into the left: inside
    [M.lotMid + 43, M.lotMid + 73, -8.5, -3.5], // the second weave's right: inside
    [M.lotMid + 75, M.lotMid + 125, 3, 8], // its long left: inside
    [M.lotMid + 135, M.lotMid + 163, -8, -3], // its last right: inside
    [M.schuss + 40, M.schuss + 95, -8, -3], // down the Schuss: the right-hand bend's inside
    [M.schuss + 104, M.schuss + 134, 2, 7], // ...and the last left's inside
  ] as const
).map(([u0, u1, a, b], i) => {
  // edges ripple on their own (it bulges and pinches), and its ends taper to rounded tips. Every number is a pure
  // function of the station and the strip's own seed, so the sim and the renderer read the same outline.
  const seed = 1.7 + i * 2.31,
    c0 = (a + b) / 2,
    h0 = (b - a) / 2,
    L = u1 - u0;
  const band = (u: number): { min: number; max: number } | null => {
    const t = (u - u0) / L;
    if (!(t > 0 && t < 1)) return null;
    const taper = Math.sqrt(Exact.sin(Math.PI * t));
    const c = c0 + 0.7 * Exact.sin(TAU * t * 1.15 + seed);
    const up = h0 * taper * (1 + 0.2 * Exact.sin(u * 0.33 + seed * 3) + 0.12 * Exact.sin(u * 0.97 + seed * 5));
    const dn = h0 * taper * (1 + 0.2 * Exact.sin(u * 0.29 + seed * 7) + 0.12 * Exact.sin(u * 1.13 + seed * 2));
    // (never into the edge strip)
    return { min: Math.max(-HALF_PLAZA + 0.8, c - dn), max: Math.min(HALF_PLAZA - 0.8, c + up) };
  };
  // its bounding band, sampled every half metre (what the CPUs steer round)
  let lo = Infinity,
    hi = -Infinity;
  for (let u = u0; u <= u1; u += 0.5) {
    const q = band(u);
    if (q) {
      lo = Math.min(lo, q.min);
      hi = Math.max(hi, q.max);
    }
  }
  return { id: 'ice-' + (i + 1), u0, u1, lateralMin: lo, lateralMax: hi, band };
});

// ------------------------------------------------------------- landmarks (visual only)
export const GIANT_FLAMINGO = placeMain(M.river + 120, HALF_RIVER + 6);
export const WAVE_MACHINE_WALL = { u: M.lip + 8 };
/** Lounge chairs, lifeguard towers and cabanas (dressing beside the road). */
export const LIFEGUARD_TOWERS = [
  placeMain(M.cabana + 60, -HALF_PLAZA - 6),
  placeMain(M.pool + 30, HALF_POOL + 5),
  placeMain(M.pool + 30, -HALF_POOL - 5),
];

// ------------------------------------------------------------- the Yeti (Sno-Fi Summit's giant)
// he lies asleep under a snow drift at the Gate Spot, dead ahead of the start straight, and gets up during the
// countdown, so the grid watches him rise and he sets off as the karts do. He walks ONE trip: in across Chalet
// Row (the bend after the start straight) as the pack arrives there on lap 1, round the north side of the pond,
// back to a spot just inside the bend where he stands and watches the karts come, and when the leader is near
// the end of lap 1 he stomps back out across Chalet Row in front of them. Then he walks to the Gate Spot, turns
// to face the start straight, and dances there for the rest of the race.
//
// Everything below is a pure function of his own clock (TrackDef.wake): it reads YETI_GO_CLOCK at GO and runs
// a tick a tick, except that it stands still at YETI_HOLD_CLOCK (while he waits beside the road) until the
// leader reaches YETI_RELEASE (see yetiHolds). So he is the same for every player and on the server.
export const YETI = {
  height: 38,
  /**
   * Ticks per step, metres per step (each walk is fitted to a whole number of steps close to this). These match
   * the rigged model's walk clip at 38 m tall: it covers 11.6 m a step, and a foot is down 57% of the cycle.
   */
  stepTicks: 50,
  stride: 11.66,
  /** Half the distance between left and right footprints, and the foot's collision radius. */
  stance: 2.6,
  footRadius: 3.4,
  /** A planted foot stays down (and solid, on the road) this long. */
  plantTicks: 57,
  /**
   * The stomp across the road: ticks per step and how long a stomped foot stays down. These match the model's
   * slow stomping walk (a step every 1.37 s; a foot is down for about 1.6 s of it).
   */
  stompTicks: 82,
  stompPlantTicks: 94,
  /** The warning (shadow, falling snow) starts this long before a foot lands on the road. */
  warnTicks: 90,
  /** From the moment he wakes he takes this long to get up and turn before he sets off (5.5 s). */
  wakeTicks: 332,
  /** ...of which this long getting up off the ground (4.7 s: the model's get-up clip at its own speed). */
  riseTicks: 282,
} as const;
/** Standing at the Gate Spot he takes this long to turn to face the start straight. */
export const YETI_TURN_TICKS = 80;
/** Gate Spot: beyond the outside of Chalet Row, on the start straight's axis. */
export const YETI_GATE_SPOT = { x: 0, z: 236 };
/**
 * Asleep he lies on his back with his feet at the Gate Spot and his head away from the start straight (north),
 * as the model's get-up clip has him, so he sits up facing the karts and stands up where he will dance. The
 * ground he covers: nothing else may stand there.
 */
export const YETI_BED = {
  x0: -15,
  x1: 15,
  z0: YETI_GATE_SPOT.z - 0.24 * YETI.height,
  z1: YETI_GATE_SPOT.z + 0.86 * YETI.height,
} as const;
/** Centre of Chalet Row's arc (the first bend: radius 85 m). */
const CHALET_C = { x: -85, z: M.cabana };
const radial = (deg: number, r: number) => ({
  x: CHALET_C.x + r * Exact.cos((deg * Math.PI) / 180),
  z: CHALET_C.z + r * Exact.sin((deg * Math.PI) / 180),
});
/**
 * Tuning (set so each crossing puts exactly two feet on the road, one in each half, with a gap between them):
 * where in the stride each walk's first step falls, how far before the road he waits, and a nudge to the last
 * few steps back to the Gate Spot.
 */
const YETI_PHASE_A = 0.56,
  YETI_PHASE_B = 0.66,
  YETI_WAIT_BACK = 36,
  YETI_TUNE = 12.5;
const WAIT_FROM = { x: -108, z: 34 },
  WAIT_TO = radial(36, 60);
/** Where he waits: inside Chalet Row, on his line back out across it, YETI_WAIT_BACK metres short of the bend's inner side. */
export const YETI_WAIT_SPOT = (() => {
  const dx = WAIT_TO.x - WAIT_FROM.x,
    dz = WAIT_TO.z - WAIT_FROM.z,
    d = Exact.hypot(dx, dz);
  return { x: WAIT_TO.x - (dx / d) * YETI_WAIT_BACK, z: WAIT_TO.z - (dz / d) * YETI_WAIT_BACK };
})();
/** Waypoints: walk A from the Gate Spot in across Chalet Row and round the pond to the wait spot; walk B out and home. */
const WALK_A: readonly { x: number; z: number }[] = [
  YETI_GATE_SPOT,
  radial(64, 108),
  radial(64, 60), // in across Chalet Row
  { x: -112, z: 108 },
  { x: -190, z: 62 },
  { x: -285, z: 40 }, // west along the pond's north side (in front of the Ski Jump)
  { x: -312, z: 6 },
  { x: -268, z: -22 },
  { x: -170, z: -12 },
  WAIT_FROM,
  YETI_WAIT_SPOT,
];
const WALK_B: readonly { x: number; z: number }[] = [
  YETI_WAIT_SPOT,
  radial(36, 60),
  radial(36, 108), // out across Chalet Row
  { x: 3 + YETI_TUNE, z: 204 },
  YETI_GATE_SPOT,
];
/** Dense centreline of a walk (Catmull-Rom through its waypoints), arc lengths from `s0`. */
function spline(P: readonly { x: number; z: number }[], s0: number) {
  const pts: { x: number; z: number; s: number }[] = [];
  const at = (i: number) => P[Math.min(P.length - 1, Math.max(0, i))];
  let s = s0,
    px = P[0].x,
    pz = P[0].z;
  pts.push({ x: px, z: pz, s });
  for (let i = 0; i < P.length - 1; i++) {
    const a = at(i - 1),
      b = at(i),
      c = at(i + 1),
      d = at(i + 2);
    for (let k = 1; k <= 24; k++) {
      const t = k / 24,
        t2 = t * t,
        t3 = t2 * t;
      const x =
        0.5 *
        (2 * b.x + (c.x - a.x) * t + (2 * a.x - 5 * b.x + 4 * c.x - d.x) * t2 + (3 * b.x - a.x - 3 * c.x + d.x) * t3);
      const z =
        0.5 *
        (2 * b.z + (c.z - a.z) * t + (2 * a.z - 5 * b.z + 4 * c.z - d.z) * t2 + (3 * b.z - a.z - 3 * c.z + d.z) * t3);
      s += Exact.hypot(x - px, z - pz);
      px = x;
      pz = z;
      pts.push({ x, z, s });
    }
  }
  return pts;
}
const lineA = spline(WALK_A, 0);
/** Length of walk A (the Gate Spot to the wait spot); walk B follows on from there. */
export const YETI_WALK_A_LENGTH = lineA[lineA.length - 1].s;
const yetiLine = [...lineA, ...spline(WALK_B, YETI_WALK_A_LENGTH).slice(1)];
export const YETI_WALK_LENGTH = yetiLine[yetiLine.length - 1].s;
/** Point and heading (yaw, forward = (sin, cos)) at `s` metres along his walk (A then B). */
export function yetiPathAt(s: number): { x: number; z: number; heading: number } {
  const L = yetiLine,
    c = Math.min(YETI_WALK_LENGTH, Math.max(0, s));
  let lo = 0,
    hi = L.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (L[m].s <= c) lo = m;
    else hi = m;
  }
  if (L[hi].s - L[lo].s < 1e-9) {
    lo = Math.max(0, lo - 1);
    hi = lo + 1;
  }
  const a = L[lo],
    b = L[hi],
    f = b.s > a.s ? Math.min(1, Math.max(0, (c - a.s) / (b.s - a.s))) : 0;
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, heading: Exact.atan2(b.x - a.x, b.z - a.z) };
}
/** Heading leaving the start of walk w (0 A, 1 B) and arriving at its end. */
const walkEnds = (w: 0 | 1) => {
  const s0 = w === 0 ? 0 : YETI_WALK_A_LENGTH,
    s1 = w === 0 ? YETI_WALK_A_LENGTH : YETI_WALK_LENGTH;
  return { leave: yetiPathAt(s0 + 0.5).heading, arrive: yetiPathAt(s1 - 0.5).heading };
};
export type YetiStep = {
  index: number;
  x: number;
  z: number;
  heading: number;
  side: 1 | -1;
  /** Which walk it is on: 0 in (the Gate Spot to the wait spot), 1 out (the wait spot to the Gate Spot). */
  walk: 0 | 1;
  /** Where along the walk the foot lands (path metres), and where his body is as it lands. */
  s: number;
  body: number;
  /** Walk time (ticks after he first sets off; YETI_HOLD_CLOCK does not count) at which this foot lands. */
  land: number;
  /** Whether this step is part of a stomp across the road (it takes YETI.stompTicks, not stepTicks). */
  stomp: boolean;
  /** How long the foot stays down (and solid, on the road). */
  plant: number;
  /** Where it lands on the main road, or null when it lands on open ground. */
  road: { u: number; lateral: number; y: number } | null;
};
/**
 * Standing at the wait spot: he turns to watch the karts coming down the finish straight, stands, and turns back
 * to his way out. His clock is held at `holdAt` ticks into the stand (see yetiHolds). Ticks.
 */
export const YETI_WAIT = { turnTicks: 80, holdAt: 100, standTicks: 210 } as const;
/** Where he looks while he waits: down the finish straight at the oncoming karts. */
const WAIT_LOOK = mainRibbon.pointAt(LENGTH - 80, 0);
export const YETI_STEPS: readonly YetiStep[] = (() => {
  const out: YetiStep[] = [];
  for (const [w, s0, len, phase] of [
    [0, 0, YETI_WALK_A_LENGTH, YETI_PHASE_A],
    [1, YETI_WALK_A_LENGTH, YETI_WALK_LENGTH - YETI_WALK_A_LENGTH, YETI_PHASE_B],
  ] as const) {
    const n = Math.round(len / YETI.stride),
      stride = len / n;
    for (let k = 0; k <= n; k++) {
      const i = out.length,
        sf = s0 + Math.min(len, (k + phase) * stride),
        p = yetiPathAt(sf),
        side = (i % 2 ? -1 : 1) as 1 | -1;
      const x = p.x + Exact.cos(p.heading) * YETI.stance * side,
        z = p.z - Exact.sin(p.heading) * YETI.stance * side;
      const nr = mainRibbon.nearest(x, z),
        edge = mainHalfWidth(nr.u) + RAIL_OFFSET + YETI.footRadius;
      const on = Math.abs(nr.lateral) < edge && nr.distance < edge;
      out.push({
        index: i,
        x,
        z,
        heading: p.heading,
        side,
        walk: w,
        s: sf,
        body: s0 + Math.min(len, k * stride),
        land: 0,
        stomp: false,
        plant: YETI.plantTicks,
        road: on ? { u: nr.u, lateral: nr.lateral, y: mainElevation(nr.u) } : null,
      });
    }
  }
  // He stomps across the road: the steps that land on it, and the one before and the one after on the same walk.
  for (const st of out.filter((q) => q.road))
    for (const d of [-1, 0, 1]) {
      const q = out[st.index + d];
      if (q && q.walk === st.walk) {
        q.stomp = true;
        q.plant = YETI.stompPlantTicks;
      }
    }
  // Each step lands a step's time after the one before it (each walk's first as he sets off).
  let t = 0;
  out.forEach((st, k) => {
    if (k > 0)
      t =
        st.walk !== out[k - 1].walk
          ? out[k - 1].land + YETI.stepTicks + YETI_WAIT.standTicks
          : t + (st.stomp ? YETI.stompTicks : YETI.stepTicks);
    st.land = t;
  });
  return out;
})();
const LAST_A = YETI_STEPS.filter((s) => s.walk === 0).length - 1;
/** Walk time at which walk A ends (his feet together at the wait spot) and walk B sets off. */
export const YETI_A_END = YETI_STEPS[LAST_A].land + YETI.stepTicks;
export const YETI_B_START = YETI_A_END + YETI_WAIT.standTicks;
/** The whole trip takes this long: to the last footstep, and one more step's time to bring his feet together. */
export const YETI_WALK_TICKS = YETI_STEPS[YETI_STEPS.length - 1].land + YETI.stepTicks;
/** His clock while he waits beside the road: it stands still here until the leader reaches YETI_RELEASE. */
export const YETI_HOLD_CLOCK = YETI.wakeTicks + YETI_A_END + YETI_WAIT.holdAt;
/**
 * The leader's race distance (laps) that sends him back out: tuned so his first foot on the road comes down as
 * the leader of lap 2 arrives at it, with the karts behind close enough to have to deal with him too.
 */
export const YETI_RELEASE = 1 - 175 / LENGTH;
/**
 * His clock at GO: up, turned and setting off just as the karts do, so his first crossing meets the pack on lap 1.
 * Everything before it plays during the countdown (the race renderer runs his clock back from GO).
 */
export const YETI_GO_CLOCK = YETI.wakeTicks + 12;
/** The step he is on (fractional: k when footstep k lands, k + 0.5 half way to the next) at walk time `t`. */
export function yetiStepAt(t: number): number {
  const S = YETI_STEPS;
  if (t <= 0) return 0;
  let lo = 0,
    hi = S.length - 1;
  if (S[hi].land <= t) lo = hi;
  else
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (S[m].land <= t) lo = m;
      else hi = m;
    }
  const nx = S[lo + 1];
  if (!nx || nx.walk !== S[lo].walk) return lo + Math.min(1, (t - S[lo].land) / YETI.stepTicks);
  return lo + (t - S[lo].land) / (nx.land - S[lo].land);
}
/** Interpolates a step field over a fractional step (never across from one walk to the other). */
function stepLerp(step: number, f: (q: YetiStep) => number): number {
  const S = YETI_STEPS,
    k = Math.min(S.length - 1, Math.max(0, Math.floor(step))),
    g = step - k,
    nx = S[k + 1];
  return !nx || nx.walk !== S[k].walk ? f(S[k]) : f(S[k]) + (f(nx) - f(S[k])) * g;
}
/** Path metres of his body at fractional step `step`. */
export function yetiBodyS(step: number): number {
  return stepLerp(step, (q) => q.body);
}
/** Path metres of the footstep he is reaching for at fractional step `step` (for the renderer's body lead). */
export function yetiFootS(step: number): number {
  return stepLerp(step, (q) => q.s);
}
/** How much of his gait is the stomp (0 walking .. 1 stomping) at fractional step `step`: it comes in over the step into a stomp and goes out over the step after one. */
export function yetiStompAt(step: number): number {
  const S = YETI_STEPS,
    k = Math.min(S.length - 1, Math.max(0, Math.floor(step))),
    f = step - k,
    a = S[k].stomp,
    b = S[Math.min(S.length - 1, k + 1)].stomp;
  const e = Math.min(1, f / 0.6),
    sm = e * e * (3 - 2 * e);
  return a && b ? 1 : b ? sm : a ? 1 - sm : 0;
}
/** The footsteps that land on the road: the hazards (two on the way in, two on the way out). */
export const YETI_ROAD_STEPS: readonly YetiStep[] = YETI_STEPS.filter((s) => s.road !== null);
export const YETI_PRINT = { halfW: 0.065 * YETI.height, halfL: 0.12 * YETI.height, depth: 0.5 } as const;
/** His clock when footstep `step` lands (and its print is made). (The hold stops his clock, so it adds nothing.) */
export function yetiPrintTick(step: { land: number }): number {
  return YETI.wakeTicks + step.land;
}
/** Dent depth (m, >= 0) of footstep `st`'s print at (x,z): a smooth bowl, deepest in the middle. */
export function yetiPrintDepth(st: { x: number; z: number; heading: number }, x: number, z: number): number {
  const dx = x - st.x,
    dz = z - st.z;
  if (dx * dx + dz * dz >= YETI_PRINT.halfL * YETI_PRINT.halfL) return 0;
  const s = Exact.sin(st.heading),
    c = Exact.cos(st.heading),
    along = dx * s + dz * c,
    side = dx * c - dz * s;
  const qa = along / YETI_PRINT.halfL,
    qs = side / YETI_PRINT.halfW,
    q = qa * qa + qs * qs;
  return q < 1 ? YETI_PRINT.depth * (1 - q) * (1 - q) : 0;
}
/** Top speed in a road print (x), and how hard a faster kart is slowed (m/s^2, like SurfaceZoneDef). */
export const YETI_PRINT_SPEED = 0.72,
  YETI_PRINT_BLEED = 26;
/**
 * The patch of road (stations, laterals) a road print's speed zone covers: the dent's deeper part (the
 * middle 80% of the bowl), as a station/lateral box.
 */
export function yetiPrintBounds(st: YetiStep): { u0: number; u1: number; latMin: number; latMax: number } {
  const s = Exact.sin(st.heading),
    c = Exact.cos(st.heading);
  let u0 = Infinity,
    u1 = -Infinity,
    latMin = Infinity,
    latMax = -Infinity;
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * TAU,
      al = Exact.cos(a) * YETI_PRINT.halfL * 0.8,
      sd = Exact.sin(a) * YETI_PRINT.halfW * 0.8;
    const n = mainRibbon.nearest(st.x + al * s + sd * c, st.z + al * c - sd * s, st.road!.u, 40);
    u0 = Math.min(u0, n.u);
    u1 = Math.max(u1, n.u);
    latMin = Math.min(latMin, n.lateral);
    latMax = Math.max(latMax, n.lateral);
  }
  return { u0, u1, latMin, latMax };
}
/** How far the main road dips at (x,z) when his clock reads `woke`: the deepest road print made by then. */
export function yetiDentAt(x: number, z: number, woke: number): number {
  let d = 0;
  for (const st of YETI_ROAD_STEPS)
    if (woke >= yetiPrintTick(st)) {
      const v = yetiPrintDepth(st, x, z);
      if (v > d) d = v;
    }
  return d;
}
/** Walk time (ticks since he first set off) when his clock reads `woke`; negative before he sets off. */
export function yetiWalkTick(woke: number): number {
  return woke - YETI.wakeTicks;
}
/** Whether road step `step` is down (solid) when his clock reads `woke`. Never while he sleeps. */
export function yetiStepDown(step: { land: number; plant: number }, woke: number): boolean {
  if (woke < 0) return false;
  const t = yetiWalkTick(woke);
  return t >= step.land && t < step.land + step.plant;
}
/**
 * Whether his clock stands still: while he waits beside the road (at YETI_HOLD_CLOCK) and the leader, at race
 * distance `leader` (laps), has not yet reached YETI_RELEASE. The race calls this every tick (TrackDef.wake.hold).
 */
export function yetiHolds(woke: number, leader: number): boolean {
  return woke === YETI_HOLD_CLOCK && leader < YETI_RELEASE;
}
export const YETI_SWING = { from: 0.14, to: 0.98, down: 0.7 } as const;
/** Main-road station under (x,z) and the road's height there when a foot there would be on the road; else null. */
function roadUnderFoot(x: number, z: number, hintU?: number): { u: number; y: number } | null {
  const nr = hintU === undefined ? mainRibbon.nearest(x, z) : mainRibbon.nearest(x, z, hintU, 40);
  const edge = mainHalfWidth(nr.u) + RAIL_OFFSET + YETI.footRadius;
  return Math.abs(nr.lateral) < edge && nr.distance < edge ? { u: nr.u, y: mainElevation(nr.u) } : null;
}
/** Per step: a main-road station the swing onto it passes over (from the same foot's last print), or null. */
const SWING_ROAD_U: readonly (number | null)[] = YETI_STEPS.map((st, i) => {
  const a = YETI_STEPS[i - 2];
  if (!a || a.walk !== st.walk) return null;
  for (let j = 0; j <= 24; j++) {
    const r = roadUnderFoot(a.x + ((st.x - a.x) * j) / 24, a.z + ((st.z - a.z) * j) / 24);
    if (r) return r.u;
  }
  return null;
});
/**
 * Where his `side` foot is while it swings over the road (its centre, the road's height there, whether it is
 * coming down, and the way its toes point: as they will where it lands) when his clock reads `woke`; null while that
 * foot is planted, off the road, or he is not walking.
 */
export function yetiSwingFoot(
  side: 1 | -1,
  woke: number,
): { x: number; z: number; y: number; down: boolean; heading: number } | null {
  if (woke < YETI.wakeTicks) return null;
  const t = yetiWalkTick(woke);
  if (t >= YETI_WALK_TICKS) return null;
  const S = YETI_STEPS,
    step = yetiStepAt(t),
    k = Math.floor(step),
    next = S[k + 1],
    hint = SWING_ROAD_U[k + 1];
  // (standing between his two walks no foot is in the air)
  if (!next || next.side !== side || hint === null || hint === undefined || next.walk !== S[k].walk) return null;
  const last = S[k - 1],
    e = smoothstep(YETI_SWING.from, YETI_SWING.to, step - k);
  if (e <= 0 || e >= 1) return null;
  const x = last.x + (next.x - last.x) * e,
    z = last.z + (next.z - last.z) * e,
    r = roadUnderFoot(x, z, hint);
  return r ? { x, z, y: r.y, down: e >= YETI_SWING.down, heading: next.heading } : null;
}
export const YETI_SQUASH = { ticks: 8, seconds: 2.4 } as const;
/** Whether road step `step` is coming down right now (its first YETI_SQUASH.ticks down) when his clock reads `woke`. */
export function yetiStepLanding(step: { land: number }, woke: number): boolean {
  if (woke < 0) return false;
  const t = yetiWalkTick(woke) - step.land;
  return t >= 0 && t < YETI_SQUASH.ticks;
}
/** Ticks until road step `step` lands, while its warning shows; otherwise null. */
export function yetiStepWarning(step: { land: number }, woke: number): number | null {
  if (woke < 0) return null;
  const d = step.land - yetiWalkTick(woke);
  return d > 0 && d <= YETI.warnTicks ? d : null;
}
/**
 * His body: position, facing, whether he is walking, the step he is on (fractional), how much of his gait is
 * the stomp (0..1), how far up he is (0 lying asleep, 0..1 getting up, 1 on his feet), where he is standing when
 * he is not walking (his bed, the wait spot, the Gate Spot), and how long he has stood there and has left to stand
 * (ticks; 1e9 for no end).
 */
export type YetiPose = {
  x: number;
  z: number;
  yaw: number;
  walking: boolean;
  step: number;
  stomp: number;
  rise: number;
  at: 'bed' | 'walk' | 'wait' | 'gate';
  standIn: number;
  standOut: number;
};
const SOUTH = Math.PI,
  FOREVER = 1e9;
const turn = (a: number, b: number, f: number) => {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  const g = Math.min(1, Math.max(0, f));
  return a + d * g * g * (3 - 2 * g);
};
export function yetiPose(woke: number): YetiPose {
  const G = YETI_GATE_SPOT;
  if (woke < 0)
    return {
      x: G.x,
      z: G.z,
      yaw: SOUTH,
      walking: false,
      step: 0,
      stomp: 0,
      rise: 0,
      at: 'bed',
      standIn: FOREVER,
      standOut: FOREVER,
    };
  if (woke < YETI.wakeTicks) {
    // getting up facing the start straight, then turning to set off
    const rise = Math.min(1, woke / YETI.riseTicks),
      f = (woke - YETI.riseTicks) / (YETI.wakeTicks - YETI.riseTicks);
    return {
      x: G.x,
      z: G.z,
      yaw: f > 0 ? turn(SOUTH, walkEnds(0).leave, f) : SOUTH,
      walking: false,
      step: 0,
      stomp: 0,
      rise,
      at: 'bed',
      standIn: FOREVER,
      standOut: YETI.wakeTicks - woke,
    };
  }
  const t = yetiWalkTick(woke);
  const walking = (lo: number) => {
    const step = yetiStepAt(t),
      p = yetiPathAt(yetiBodyS(Math.max(lo, step)));
    return {
      x: p.x,
      z: p.z,
      yaw: p.heading,
      walking: true,
      step,
      stomp: yetiStompAt(step),
      rise: 1,
      at: 'walk' as const,
      standIn: 0,
      standOut: 0,
    };
  };
  if (t < YETI_A_END) return walking(0);
  if (t < YETI_B_START) {
    // waiting beside the road: turn to watch the karts come down the finish straight, then back to his way out
    const s = t - YETI_A_END,
      W = YETI_WAIT,
      P = YETI_WAIT_SPOT,
      look = Exact.atan2(WAIT_LOOK.x - P.x, WAIT_LOOK.z - P.z);
    const yaw =
      s < W.standTicks / 2
        ? turn(walkEnds(0).arrive, look, s / W.turnTicks)
        : turn(look, walkEnds(1).leave, (s - (W.standTicks - W.turnTicks)) / W.turnTicks);
    return {
      x: P.x,
      z: P.z,
      yaw,
      walking: false,
      step: LAST_A + 1,
      stomp: 0,
      rise: 1,
      at: 'wait',
      standIn: s,
      standOut: W.standTicks - s,
    };
  }
  if (t < YETI_WALK_TICKS) return walking(LAST_A + 1);
  // home at the Gate Spot for good: turn to face down the start straight, then dance
  const s = t - YETI_WALK_TICKS;
  return {
    x: G.x,
    z: G.z,
    yaw: turn(walkEnds(1).arrive, SOUTH, s / YETI_TURN_TICKS),
    walking: false,
    step: YETI_STEPS.length,
    stomp: 0,
    rise: 1,
    at: 'gate',
    standIn: s,
    standOut: FOREVER,
  };
}

// ------------------------------------------------------------- checks
/**
 * Pairs of road samples (main route and the Plunge) closer in plan than both road halves + rails + `gap`,
 * on the same level (vertical gap under `levelGap`). Neighbours along the same road are skipped. Empty for
 * a valid layout.
 */
export function layoutClashes(
  gap = 4,
  stepM = 4,
  levelGap = 12,
): { a: string; b: string; clearance: number; dy: number }[] {
  type S = { name: string; road: number; u: number; x: number; y: number; z: number; h: number };
  const pts: S[] = [];
  for (let u = 0; u < LENGTH; u += stepM) {
    const p = mainRibbon.pointAt(u, 0);
    pts.push({ name: 'main@' + u.toFixed(0), road: 0, u, x: p.x, y: p.y, z: p.z, h: mainHalfWidth(u) });
  }
  for (let u = plungeRibbon.u0; u <= MERGE_U; u += stepM) {
    const p = plungeRibbon.pointAt(u, 0);
    pts.push({ name: 'plunge@' + u.toFixed(0), road: 1, u, x: p.x, y: p.y, z: p.z, h: HALF_PLUNGE });
  }
  const out: { a: string; b: string; clearance: number; dy: number }[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i],
        b = pts[j];
      if (a.road === b.road) {
        const du = Math.min(Math.abs(b.u - a.u), LENGTH - Math.abs(b.u - a.u));
        if (du < 120) continue;
      }
      // The two routes share the fork and the merge.
      else {
        const m = a.road === 0 ? a : b,
          pl = a.road === 0 ? b : a;
        if (Math.abs(m.u - pl.u) < 1) continue;
        if (m.u >= M.summitExit - 20 && m.u < M.twister + 40 && pl.u < deckStartU + 60) continue;
        if (pl.u >= MERGE_U - 60 && m.u >= MERGE_U - 90 && m.u <= MERGE_END_U + 30) continue;
      }
      const dy = Math.abs(a.y - b.y);
      if (dy >= levelGap) continue;
      const d = Exact.hypot(a.x - b.x, a.z - b.z);
      const need = a.h + b.h + 2 * RAIL_OFFSET + gap;
      if (d < need) out.push({ a: a.name, b: b.name, clearance: d - need + gap, dy });
    }
  return out;
}
