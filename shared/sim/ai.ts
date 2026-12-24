// CPU driver. Produces the same Inputs a human would, so human and CPU karts
// share every line of physics. Works on any TrackDef: distances are in metres
// along the track, calibrated so the original Oval Jump Test tuning (which was
// expressed in oval angle radians) is reproduced exactly.
import * as Exact from './exactMath.ts';
import type { TrackDef, SurfaceZoneDef } from './track.ts';
import { geometryFor, padContainsProgress, routeById, zoneClock, zoneRange } from './track.ts';
import type { Inputs } from './inputs.ts';
import { TAU, clamp, angleDelta, progressDelta } from './vec.ts';
import { SPEED_SCALE as S, racingLineScale } from './kartStats.ts';

export type Difficulty = 'hard';

/** Centreline length of the oval the AI was originally tuned on (metres). */
// (2 x 108 m straights + 2 x PI x 28 m semicircles; kept here so the AI
// does not depend on any particular track module.)
const TUNING_LENGTH = 2 * 108 + TAU * 28;
const RAD_TO_M = TUNING_LENGTH / TAU;
/** Pure-pursuit look-ahead: 0.16 rad + min(0.09 rad, speed/300 rad). */
const LOOKAHEAD_BASE_M = 0.16 * RAD_TO_M;
const lookaheadSpeedM = () => RAD_TO_M / (300 * S);
const LOOKAHEAD_MAX_EXTRA_M = 0.09 * RAD_TO_M;
/** Obstacles closer than 0.42 rad ahead trigger a lane change. */
const AVOID_AHEAD_M = 0.42 * RAD_TO_M;
const LANE_SPACING = 2.4;
/** Lanes stay this far inside the road edge (3.5 m on the 6.5 m half-width oval). */
const LANE_EDGE_MARGIN = 3;

export type AiView = {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  progress: number;
  /** Route the kart is on (RouteDef.id); 0/undefined = main route. */
  route?: number;
  /** Route the kart has decided to take at the next fork: a route id, 0 = stay on main, <0 = undecided. */
  plan?: number;
  /** Items races: lateral of the pickup the driver wants in the row coming up. Undefined = keep its own line. */
  aim?: number;
  /** Yaw rate (rad/s) full lock gives at the kart's speed (race.ts fullLockYawRate). Lets the driver steer an
   * open-edged deck by how much lock each bend needs. Undefined = the plain chase-the-point steering. */
  steerRate?: number;
};
/** `ahead`: react from this far away (m) instead of the driver's usual hazard distance (items a kart left on the road). */
export type AiObstacle = { x: number; z: number; radius: number; ahead?: number };

/** CPU driving personality. Human handling never reads these. */
const PROFILE = {
  // Hard: commits to the racing line, carries more corner speed, full throttle,
  // reads hazards early and aims for every tidal boost strip. Usually goes for the shortcut.
  hard: {
    lineWeight: 1,
    laneSpread: 0.35,
    cornerScale: 1.14,
    throttleCap: 1,
    useBoosts: true,
    avoidAheadScale: 1.25,
    highRouteChance: 0.7,
    slickSpeed: 0.88,
    avoidSlick: true,
  },
} as const;
const SHARP = {
  cornerScale: 0.06,
  /** Extra m/s (at 20x pace) over the racing line's corner speed. */
  cornerExtra: 1.5,
  avoidAheadScale: 0.3,
  slickSpeed: 0.05,
  /** Share of the gap to always taking the shortcut that a fully sharp driver closes. */
  highRoute: 0.5,
};
/** Open-edged decks: read the bend this far ahead in seconds (the lock takes a moment to wind on), over a span of
 * +-this many metres, and steer back to the lane with this gain (Stanley-style, m/s per metre off the lane). */
const DECK_ANTICIPATE_S = 0.12;
const DECK_CURVE_SPAN_M = 3;
const DECK_LANE_GAIN = 3;
/** How far ahead (m) a CPU driver reacts to a slippery patch. */
const SLICK_LOOKAHEAD_M = 45;
/** A lane this close to a slippery patch's edge still eases off for it (a kart is about 3.5 m wide). */
const KART_LANE_MARGIN = 2;

/**
 * Chance (0..1) that a CPU driver of this difficulty commits to an alternate
 * route (the risky shortcut) when it reaches a fork.
 */
export function highRouteChance(difficulty: Difficulty): number {
  return PROFILE[difficulty].highRouteChance;
}
/**
 * The shortcut chance `chance` for a driver of cup sharpness `skill` (0 to 1). A fork the track keeps CPUs off
 * (chance 0) stays off.
 */
export function sharpRouteChance(chance: number, skill: number): number {
  return chance > 0 ? chance + (1 - chance) * SHARP.highRoute * skill : chance;
}

/** Lateral to steer to so a kart clears a slippery patch on the side with more room. */
function cleanLane(z: SurfaceZoneDef, lane: number, laneLimit: number): number {
  const left = z.lateralMax + 1.7,
    right = z.lateralMin - 1.7;
  const leftOk = left <= laneLimit,
    rightOk = right >= -laneLimit;
  if (leftOk && rightOk) return Math.abs(left - lane) <= Math.abs(right - lane) ? left : right;
  if (leftOk) return left;
  if (rightOk) return right;
  return lane;
}
/** Kart top speed scale (matches race.ts' cap of 34 m/s at stat 7). */
const nominalCap = () => 34 * S;

export function aiInputs(
  track: TrackDef,
  kart: AiView,
  kartIndex: number,
  difficulty: Difficulty,
  obstacles: readonly AiObstacle[],
  /** Sim tick, so time-gated and sweeping patches are read as they are now. Optional for old callers. */
  tick?: number,
  /** The track's wake clock (see TrackDef.wake), for patches marked `wakes`. */
  wake?: number,
  /** Cup sharpness, 0 (plain Hard) to 1 (see SHARP). */
  skill = 0,
): Inputs {
  const prof = PROFILE[difficulty];
  const cornerScale = prof.cornerScale + SHARP.cornerScale * skill,
    slickSpeed = prof.slickSpeed + SHARP.slickSpeed * skill;
  const route = kart.route ?? 0;
  // Route 0 is the track itself, so tracks without routes run exactly the old code path.
  const geo = geometryFor(track, route);
  const loc = geo.nearest(kart.x, kart.z, kart.progress);
  const lookahead = (LOOKAHEAD_BASE_M + Math.min(LOOKAHEAD_MAX_EXTRA_M, kart.speed * lookaheadSpeedM())) / geo.length;
  const half = geo.halfWidthAt(loc.progress);
  const laneLimit = Math.max(0, half - LANE_EDGE_MARGIN);
  const personal = ((kartIndex % 3) - 1) * LANE_SPACING * prof.laneSpread;
  const line = geo.racingLine?.(loc.progress + lookahead);
  let lane = line
    ? clamp(line.lateral * prof.lineWeight + personal, -laneLimit, laneLimit)
    : ((kartIndex % 3) - 1) * LANE_SPACING;
  // Minimum speed a committed route entry needs (0 = none).
  let entrySpeed = 0;
  // At a fork: aim at the ramp onto the other route, or keep clear of it.
  if (route === 0 && track.routes) {
    for (const r of track.routes) {
      const e = r.entry;
      if (!e) continue;
      // A driver committed to the jump stays lined up with the ramp until the route begins (past the lip):
      // letting go a few metres up the ramp turned it back toward its usual line and launched it at an angle,
      // off the side of the narrowed High Road (2026-11-23).
      const end = kart.plan === r.id ? Math.max(e.approachEnd, r.start) : e.approachEnd;
      if (loc.progress < e.approachStart || loc.progress > end) continue;
      if (kart.plan === r.id) {
        lane = clamp(e.lateral, -laneLimit, laneLimit);
        entrySpeed = (e.minSpeed ?? 30 * S) * 1.05;
      } else {
        const clear = e.halfWidth + 3;
        if (Math.abs(lane - e.lateral) < clear) {
          const side = lane === e.lateral ? (e.lateral > 0 ? -1 : 1) : Math.sign(lane - e.lateral);
          lane = clamp(e.lateral + side * clear, -laneLimit, laneLimit);
          if (Math.abs(lane - e.lateral) < clear) lane = clamp(e.lateral - side * clear, -laneLimit, laneLimit);
        }
      }
    }
  }
  // Slippery patches ahead: Hard drivers steer onto a clean strip if there is one; everyone eases off.
  let slickSlow = 1;
  for (const z of track.surfaceZones ?? []) {
    if ((z.route ?? 0) !== route) continue;
    const slick = (z.gripFactor ?? 1) < 1,
      avoid = z.cpuAvoid === true;
    if (!slick && !avoid) continue;
    const zt = zoneClock(z, tick, wake);
    if (avoid && zt !== undefined && z.activeAt && !z.activeAt(zt)) continue;
    const range = zoneRange(z, zt);
    if (!range) continue;
    const ahead = progressDelta(range.start, loc.progress) * geo.length;
    const inside = padContainsProgress(range, loc.progress);
    if (!inside && (ahead < 0 || ahead > SLICK_LOOKAHEAD_M)) continue;
    if (
      (slick ? prof.avoidSlick : avoid && prof.useBoosts) &&
      Math.abs(lane - (z.lateralMin + z.lateralMax) / 2) < (z.lateralMax - z.lateralMin) / 2 + 1.2
    )
      lane = cleanLane(z, lane, laneLimit);
    // Ease off for a patch in the lane it will drive: one spanning the whole road (the Ghost Wave) cannot be dodged,
    // so everyone rides through it slower. A patch the driver's lane misses (a strip of ice on the other side of the
    // road, 2026-11-23) does not slow it.
    if (slick && lane > z.lateralMin - KART_LANE_MARGIN && lane < z.lateralMax + KART_LANE_MARGIN)
      slickSlow = Math.min(slickSlow, slickSpeed);
  }
  // Tidal boost strips: steer into the strip when one is coming up.
  if (prof.useBoosts) {
    for (const pad of track.boostPads) {
      if ((pad.route ?? 0) !== route) continue;
      let ahead = progressDelta(pad.start, loc.progress);
      if (ahead < -0.002) continue;
      ahead = Math.max(0, ahead) * track.length;
      if (ahead < 70) {
        lane = clamp((pad.lateralMin + pad.lateralMax) / 2, -laneLimit, laneLimit);
        break;
      }
    }
  }
  // Items: a row of pickups is coming up and the driver wants a particular one.
  if (kart.aim !== undefined) lane = clamp(kart.aim, -laneLimit, laneLimit);
  // Predict obstacle contact and pick a lane around it, rather than phasing through.
  const avoidAhead = AVOID_AHEAD_M * (prof.avoidAheadScale + SHARP.avoidAheadScale * skill);
  for (const o of obstacles) {
    const op = geo.nearest(o.x, o.z, loc.progress);
    let ahead = progressDelta(op.progress, loc.progress);
    if (ahead < -0.004) continue;
    ahead = Math.max(0, ahead);
    if (ahead * geo.length < (o.ahead ?? avoidAhead) && Math.abs(op.lateral) < geo.halfWidthAt(op.progress) + 1) {
      const clearance = o.radius + 2.3;
      if (Math.abs(lane - op.lateral) >= clearance) continue;
      // Pass on the side with more room; consistent per kart when centred.
      const room = Math.sign(op.lateral) || (kartIndex % 2 ? 1 : -1);
      const side = Math.abs(lane - op.lateral) > 0.4 ? Math.sign(lane - op.lateral) : -room;
      let next = op.lateral + side * clearance;
      if (Math.abs(next) > laneLimit) next = op.lateral - side * clearance;
      lane = clamp(next, -laneLimit, laneLimit);
    }
  }
  const target = geo.sample(loc.progress + lookahead, lane);
  const heading = Exact.atan2(target.x - kart.x, target.z - kart.z);
  const error = angleDelta(heading, kart.yaw);
  // Positive steer rotates yaw negatively in the kart physics.
  const steer = clamp(-error / 0.4, -1, 1);
  const turn = Math.abs(error);
  // Speed target from the racing line (corner speed) and the profile's cap.
  let limit = nominalCap() * prof.throttleCap * 1.3;
  // An elevated route has open edges: corner at the line's speed, brake hard to it, never drift.
  const elevated = route !== 0 && (routeById(track, route)?.elevated ?? false);
  if (line) {
    // Look a little further ahead for braking points.
    const brakeLine = geo.racingLine!(loc.progress + (kart.speed * 0.9) / geo.length);
    const corner = Math.min(line.speed, brakeLine.speed) * racingLineScale();
    limit = Math.min(
      limit,
      elevated ? corner * Math.min(1, cornerScale) : corner * cornerScale + (4 + SHARP.cornerExtra * skill) * S,
    );
  }
  // Open edges (a deck with no rails): hold the lane instead of chasing a point ahead. Chasing a point only
  // produces lock by sliding toward the inside of a long fast bend, which on the narrowed High Road
  // (2026-11-23) put Hard CPUs over the inside edge where its S-bend flips. Feed forward the lock the bend
  // needs at this speed, plus a small correction toward the lane and the road's heading.
  let deckSteer: number | undefined;
  if (elevated && kart.steerRate && kart.speed > 8 * S && routeById(track, route)?.cpuLaneHold) {
    const v = kart.speed,
      ahead = (v * DECK_ANTICIPATE_S) / geo.length,
      dp = DECK_CURVE_SPAN_M / geo.length;
    const pc = loc.progress + ahead;
    const a = geo.sample(pc - dp, 0),
      b = geo.sample(pc + dp, 0),
      dx = b.x - a.x,
      dz = b.z - a.z;
    const ds = Math.sqrt(dx * dx + dz * dz);
    const kappa = ds > 1e-6 ? angleDelta(geo.heading(pc + dp), geo.heading(pc - dp)) / ds : 0; // heading change per metre
    const ff = (-v * kappa) / kart.steerRate; // the physics turns yaw by -steer * steerRate
    // Lateral grows while the kart points left of the road (yaw above the road heading).
    const want = geo.heading(loc.progress) + Exact.atan2(DECK_LANE_GAIN * (lane - loc.lateral), v);
    deckSteer = clamp(ff - angleDelta(want, kart.yaw) / 0.4, -1, 1);
    // Still sliding toward an edge with little room: ease off as well.
    const latRate = v * Exact.sin(angleDelta(kart.yaw, geo.heading(loc.progress)));
    const side = loc.lateral > 0 ? 1 : -1,
      outward = side * latRate,
      room = half - Math.abs(loc.lateral);
    if (outward > 0 && (room / outward < 0.5 || room < 0.8)) limit = Math.min(limit, v * 0.94);
    // A bend sharper than full lock allows at this speed: slow to where it does.
    if (Math.abs(ff) > 0.92) limit = Math.min(limit, v * 0.97);
  }
  if (slickSlow < 1) limit = Math.min(limit, Math.max(18 * S, kart.speed * slickSlow));
  // Committed to a jump: carry enough speed to clear the gap.
  if (entrySpeed > 0) limit = Math.max(limit, entrySpeed);
  const over = kart.speed > limit;
  return {
    steer: deckSteer !== undefined ? (deckSteer === 0 ? 0 : deckSteer) : steer === 0 ? 0 : steer,
    throttle: !over && !(turn > 0.78 && kart.speed > 32 * S),
    brake: (turn > 0.95 && kart.speed > 29 * S) || kart.speed > limit + (elevated ? 1 : 6) * S,
    drift: !elevated && turn > 0.26 && turn < 0.9 && kart.speed > 16 * S,
  };
}
