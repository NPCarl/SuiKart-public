// The contract between the race simulation and a racecourse.
//
// Conventions
// - `progress` is the normalised distance along the closed centreline, in
//   [0,1). Progress 0 is the start/finish line; it increases in the racing
//   direction. Metres along the centreline = progress * length.
// - `lateral` is the signed offset from the centreline in metres, measured
//   along the horizontal unit vector (cos(heading), 0, -sin(heading)) (+X
//   when heading is 0), i.e. up x forward = the driver's LEFT. On the oval
//   this is the outward direction.
// - Headings are yaws in radians, with forward = (sin(yaw), 0, cos(yaw)).
// - Hazard motion is a pure function of the simulation tick, so the server
//   and every client agree on where a moving hazard is at a given tick.
//   positionAt() must also accept fractional ticks (used for render
//   interpolation) and must never consult wall-clock time or Math.random().
import type { Vec3 } from './vec.ts';

export type TrackPoint = {
  /** Progress of the nearest centreline point, in [0,1). */
  progress: number;
  /** Signed lateral offset of the query point (see conventions above). */
  lateral: number;
  /** Horizontal distance from the query point to that centreline point. */
  distance: number;
};

/** A boost strip covering a progress range (wrapping allowed: start>end). */
export type BoostPadDef = {
  readonly start: number;
  readonly end: number;
  /** Exclusive lateral bounds of the strip. */
  readonly lateralMin: number;
  readonly lateralMax: number;
  /** Defaults to the sim's PAD_BOOST_SECONDS / PAD_COOLDOWN_SECONDS. */
  readonly boostSeconds?: number;
  readonly cooldownSeconds?: number;
  /** Route the strip lies on (see RouteDef). Default 0, the main route. */
  readonly route?: number;
};

/** Static circular collider (barrel, coral urchin, pillar...). */
export type ObstacleDef = {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  /** Speed multiplier applied on first contact. Default 0.78 (foam barrel). */
  readonly slowFactor?: number;
  /** Only karts on this route collide with it (a deck can cross over a road). Default 0. */
  readonly route?: number;
};

/**
 * A straight wedge rising linearly from the start edge (height 0) to the end
 * edge (height `rise`) above the track surface. A kart leaving the end edge
 * while moving along start->end faster than the launch threshold takes off.
 */
export type RampDef = {
  readonly startX: number;
  readonly startZ: number;
  readonly endX: number;
  readonly endZ: number;
  readonly width: number;
  readonly rise: number;
  /** Only karts on this route can drive up it. Default 0. */
  readonly route?: number;
  /**
   * Shape of the surface: height as a fraction of `rise` at evenly spaced points from start (0) to end (1),
   * first 0 and last 1, joined by straight lines. Default: a straight slope. Lets a curved ramp model be driven
   * on its own surface. The launch off the lip is the same either way (rise over run).
   */
  readonly profile?: readonly number[];
  /**
   * A banked side: beyond that edge the surface slopes down to the ground over `width` metres, so a kart that comes
   * at the ramp from the side rides up the bank onto it. Without one a ramp's sides are sheer, and a kart crossing
   * one is lifted to the ramp's height in a single step. `side` is the sign of the lateral rampAt() measures
   * (positive where (x - startX) * (endZ - startZ) - (z - startZ) * (endX - startX) is).
   */
  readonly bank?: { readonly side: 1 | -1; readonly width: number };
};

/** A time-driven hazard (shell gate, gliding jellyfish, ...). */
export type HazardDef = {
  readonly id: string;
  readonly kind: string;
  /** Collision radius in metres. */
  readonly radius: number;
  /**
   * Pure, deterministic position as a function of sim tick (60 per second). Optional `y` is the
   * road surface height under the hazard: karts more than a kart-height above or below it (another
   * level of a corkscrew, a road passing overhead) never touch it. Without `y` it hits at any height.
   */
  positionAt(tick: number): { x: number; z: number; y?: number };
  /** Whether the hazard currently blocks karts. Defaults to always solid. */
  solidAt?(tick: number): boolean;
  /** Speed multiplier applied on first contact. Default 0.78. */
  readonly slowFactor?: number;
  /**
   * A hazard that comes down from above (the Yeti's foot): while this returns true, a kart whose centre is under
   * it (within `radius`) is squashed flat for `squashSeconds` instead of being pushed aside, solid or not. Same
   * clock as solidAt.
   */
  squashAt?(tick: number): boolean;
  /** Seconds a kart stays squashed flat (see squashAt). */
  readonly squashSeconds?: number;
  /** Seconds the hazard stays stuck to a kart that touches it (urchins). Default none. */
  readonly stickSeconds?: number;
  /** Only karts on this route collide with it. Default 0. */
  readonly route?: number;
  /**
   * CPU drivers treat the hazard as an obstacle this many ticks before it turns solid (a hazard that warns the
   * player before it lands, like the Yeti's foot). Default 0: CPUs only see it while it is solid.
   */
  readonly aiWarnTicks?: number;
  /**
   * Runs on the track's wake clock (TrackDef.wake): `positionAt` and `solidAt` are given the ticks since the
   * track woke instead of the race tick, and the hazard is never solid while the track still sleeps. Default false.
   */
  readonly wakes?: boolean;
};

/**
 * A patch of road whose surface changes how karts handle: a spill, flour dust,
 * wet tiles. Defined like a boost strip, by progress range and lateral band, so
 * the renderer and the AI read exactly the numbers the sim uses.
 */
export type SurfaceZoneDef = {
  readonly id: string;
  readonly kind: string;
  /** Start/end progress (wrapping allowed: start>end), like BoostPadDef. */
  readonly start: number;
  readonly end: number;
  /** Exclusive lateral bounds of the patch. */
  readonly lateralMin: number;
  readonly lateralMax: number;
  /** Route the patch lies on. Default 0. */
  readonly route?: number;
  /** Multiplier on tyre grip: 1 = normal, 0.35 = slippery. Default 1. */
  readonly gripFactor?: number;
  /** Multiplier on top speed (dust, mud). Default 1. */
  readonly speedFactor?: number;
  /**
   * How hard a kart above the zone's lowered top speed is slowed (m/s^2, before speed scaling). Default the
   * normal overspeed bleed (8). Heavy gravity uses more, so it bites as soon as you are in it.
   */
  readonly overspeedBleed?: number;
  /**
   * Sticky patches (neon goo): touching one sticks it to the kart for this many seconds, with the same
   * slowdown as a sticky hazard (STUCK_SPEED_FACTOR). It re-sticks while you stay in it. Default none.
   */
  readonly stickSeconds?: number;
  /**
   * Time-gated patches (Area Fifty-Fun's gravity zone): the patch only exists while this returns true.
   * Must be a pure function of the sim tick, like HazardDef.positionAt. Default: always active.
   */
  activeAt?(tick: number): boolean;
  /**
   * Moving surfaces (Sno-Fi Summit's Magic Carpet lift and flume current): the surface itself moves along
   * the road at this many m/s, carrying karts with it on top of their own speed (a stopped kart is carried
   * too). Default none.
   */
  readonly flow?: number;
  /** Surface speed while the race's storm has broken (see TrackDef.storm). Default: `flow`. */
  readonly stormFlow?: number;
  /**
   * Sweeping patches (the Ghost Wave): the progress window the patch covers at a tick, replacing
   * start/end, or null while it is gone. Pure function of the tick, like HazardDef.positionAt.
   */
  windowAt?(tick: number): { start: number; end: number } | null;
  /**
   * Patches with a natural outline (Sno-Fi's ice): the lateral band the patch covers at a progress inside it, or
   * null where it has none. lateralMin/lateralMax stay its bounding band (what the AI steers round). Pure. Default:
   * the whole band all along.
   */
  bandAt?(progress: number): { min: number; max: number } | null;
  /** Hard CPU drivers steer round this patch while it is active (sticky mud). Default false. */
  readonly cpuAvoid?: boolean;
  /**
   * Runs on the track's wake clock (TrackDef.wake): `activeAt` and `windowAt` are given the ticks since the
   * track woke (-1 while it still sleeps) instead of the race tick. Default false.
   */
  readonly wakes?: boolean;
};

/**
 * A row of item pickups (see items.ts) across the road at a progress: PICKUPS_PER_ROW small items side by
 * side. The first kart to drive over one takes the item it shows; it comes back a few seconds later.
 */
export type ItemRowDef = {
  readonly progress: number;
  /** Route the row stands on. Default 0, the main route. */
  readonly route?: number;
};

/**
 * Slope physics (opt-in per track; tracks without it drive exactly as before). Grades are read off the
 * road's own height profile along the kart's heading.
 */
export type SlopeDef = {
  /** Speed gained per second per unit of downhill grade, m/s^2 (negative grade = uphill, speed lost). */
  readonly gravity: number;
  /** Top speed multiplier per unit of downhill grade: cap x (1 + capGain x grade). */
  readonly capGain: number;
};

/** Where on the trunk an alternate route is entered, so the AI can aim at it (or avoid it). */
export type RouteEntry = {
  /** Progress window in which a CPU driver commits to or avoids this route. */
  readonly approachStart: number;
  readonly approachEnd: number;
  /** Main-route lateral of the ramp (or gap) that leads onto the route. */
  readonly lateral: number;
  /** Half width of that ramp, in metres. */
  readonly halfWidth: number;
  /** Speed (m/s) a CPU driver should carry through the entry. Default 30*SPEED_SCALE. */
  readonly minSpeed?: number;
  /**
   * Chance (0..1) that a CPU driver commits to this route, overriding the driver profile's default
   * (see highRouteChance in ai.ts). Lets a track balance its fork. Keyed by difficulty (only Hard now).
   */
  readonly cpuChance?: { readonly hard?: number };
};

/** The geometry a driver or the physics needs from "the road under me". */
export type TrackGeometry = Pick<
  TrackDef,
  'length' | 'nearest' | 'sample' | 'heading' | 'halfWidthAt' | 'guardrailAt' | 'surfaceHeightAt' | 'racingLine'
>;

/**
 * An alternate route (the High Road). The TrackDef's own geometry is the main
 * route for the whole lap, including the main route's share of any fork; a
 * RouteDef describes the other branch between `start` and `end`. `progress`
 * is the same lap progress on both, so lap counting, checkpoints and
 * ranking work unchanged whichever way a kart goes.
 *
 * A kart is on a route when it is supported by that route's surface: it
 * landed on it, or drove onto it. Height decides, so a deck may cross over the
 * main road in plan view without the two being confused.
 *
 * Authoring rule: a route's centreline should extend a little before `start`
 * and past `end` (merge) so `nearest()` keeps returning real progress there
 * instead of clamping. The sim tolerates a clamped end (the span is half-open)
 * but a front edge with no run-up only notices a kart that has left the deck
 * once it is a full road width away.
 */
export interface RouteDef extends Omit<TrackGeometry, 'length'> {
  /** Route id, 1 or more. 0 is always the main route. */
  readonly id: number;
  readonly name: string;
  /**
   * Progress span the route's surface exists over. `start` is its first edge
   * (a kart behind it is not supported); a kart past `end` has merged back
   * onto the main route.
   */
  readonly start: number;
  readonly end: number;
  /** Elevated routes have no side walls by default: leave the edge and you fall. */
  readonly elevated: boolean;
  /** A kart further than halfWidth + edgeMargin from the centreline has left an elevated route. Default 0.6. */
  readonly edgeMargin?: number;
  /** Where a kart that fell off this route is put back. */
  readonly respawn: { readonly progress: number; readonly lateral: number };
  /**
   * True when the main road runs right under this route: a kart that falls off and lands
   * anywhere on that road keeps racing (no respawn), whichever way it is pointing.
   */
  readonly safeDrop?: boolean;
  /**
   * Tall open slides (the Plunge): a kart that falls off is caught and put back on the route where it fell,
   * `backoff` metres behind the fall point, once it is `catchDepth` m below the route (or lands), and held
   * for `seconds` (default RESPAWN_SECONDS), then released rolling at `speed` m/s (default 0). The fall is
   * purely ballistic (nothing below catches it first). Replaces the fixed `respawn` point for falls.
   */
  readonly respawnAtFall?: {
    readonly backoff: number;
    readonly catchDepth: number;
    readonly seconds?: number;
    readonly speed?: number;
    /**
     * Where the slide runs no higher than this over the main road, a kart that leaves it above that road is not
     * caught: it drops onto the road and races on, like a kart off a safeDrop deck (and counts as fallen, and is put
     * back, if it comes down outside the road's rails). Without it every fall is caught, however low the slide.
     */
    readonly landWithin?: number;
  };
  readonly entry?: RouteEntry;
  /**
   * CPU drivers hold their lane on this elevated route by steering each bend with the lock it needs (ai.ts),
   * instead of chasing a point ahead, which slides toward the inside of long fast bends. For narrow decks the
   * CPUs must not fall off (Downpour's High Road). Leave it off where occasional CPU falls are wanted (the Plunge).
   */
  readonly cpuLaneHold?: boolean;
}

export type GridSlot = { readonly progress: number; readonly lateral: number };

/** Lateral bounds of the kart-stopping guardrail faces at some progress. */
export type GuardrailBounds = { min: number; max: number };

/** Preferred line at a progress: lateral offset (m) and comfortable speed (m/s). */
export type RacingLinePoint = { lateral: number; speed: number };

export interface TrackDef {
  readonly id: string;
  /** Centreline length in metres. */
  readonly length: number;
  /** Default lap count for races on this track. */
  readonly laps: number;
  /**
   * Nearest centreline point to (x,z). `hintProgress` is the caller's last
   * known progress and lets spline tracks search locally instead of globally;
   * implementations may ignore it.
   */
  nearest(x: number, z: number, hintProgress?: number): TrackPoint;
  /** World position of a point on the driving surface. y is the surface height. */
  sample(progress: number, lateral: number): Vec3;
  /** Yaw of the racing direction at a progress. */
  heading(progress: number): number;
  /** Half of the paved road width at a progress (beyond it - 1 m is off-road). */
  halfWidthAt(progress: number): number;
  /** Lateral positions of the inner faces of the left/right guardrails. */
  guardrailAt(progress: number): GuardrailBounds;
  /**
   * Height of the drivable surface (excluding ramps) under (x,z). `tick` (the sim tick, when the caller has
   * one) lets the surface change during a race. `wake` is the track's wake clock (ticks since TrackDef.wake
   * fired, -1 or absent while it sleeps): Sno-Fi Summit's Yeti footprints dent the road once he has made them.
   */
  surfaceHeightAt(x: number, z: number, progress: number, tick?: number, wake?: number): number;
  readonly boostPads: readonly BoostPadDef[];
  readonly obstacles: readonly ObstacleDef[];
  readonly ramps: readonly RampDef[];
  readonly hazards: readonly HazardDef[];
  /** Grid slots in kart-index order. Must have at least as many as karts. */
  readonly startGrid: readonly GridSlot[];
  /**
   * Ordered checkpoint progresses in (0,1]; the last must be 1 (the finish
   * line). A lap only counts once every checkpoint was passed in order.
   * Defaults to quarter-lap gates.
   */
  readonly checkpoints?: readonly number[];
  /** Optional authored racing line the CPU drivers follow. */
  racingLine?(progress: number): RacingLinePoint;
  /** Grip / top-speed patches (spills, dust). */
  readonly surfaceZones?: readonly SurfaceZoneDef[];
  /** Alternate routes between a fork and a merge. See RouteDef. */
  readonly routes?: readonly RouteDef[];
  /** Slope physics. Default none (grades do not change speed). */
  readonly slope?: SlopeDef;
  /**
   * The track has a storm: it breaks on the tick the leader starts the final lap (at once in a 1-lap race)
   * and stays for the rest of the race. Zones with `stormFlow` read it. Default false.
   */
  readonly storm?: boolean;
  /**
   * The track has a sleeper (Sno-Fi Summit's Yeti) with its own clock, the race's wake clock: hazards and zones
   * marked `wakes`, and `surfaceHeightAt`, read it. Default none. Either it wakes on the tick the first kart's race
   * distance reaches `progress` (in laps from the start line, so the first time the leader passes that point;
   * the clock reads 0 then), or it is already awake at GO with its clock reading `atGo` (what happened before GO
   * plays during the countdown, in the renderer only).
   * `hold` (optional, a pure function): the wake clock stands still on any tick where this is true, given the
   * clock and the leader's race distance (laps); otherwise it goes up by one a tick.
   */
  readonly wake?: { readonly progress?: number; readonly atGo?: number; hold?(clock: number, leader: number): boolean };
  /** Rows of item pickups, used only in races with items on. Default none. */
  readonly itemRows?: readonly ItemRowDef[];
}

export const DEFAULT_CHECKPOINTS: readonly number[] = [0.25, 0.5, 0.75, 1];

export type RampContact = { ramp: RampDef; index: number; height: number };

/** Ramp under (x,z) and its height above the base surface, or null. `route` filters ramps by RampDef.route. */
export function rampAt(track: TrackDef, x: number, z: number, route = 0): RampContact | null {
  const ramps = track.ramps;
  for (let index = 0; index < ramps.length; index++) {
    const r = ramps[index];
    if ((r.route ?? 0) !== route) continue;
    const ax = r.endX - r.startX,
      az = r.endZ - r.startZ,
      len2 = ax * ax + az * az;
    const progress = ((x - r.startX) * ax + (z - r.startZ) * az) / len2;
    if (progress < 0 || progress > 1) continue;
    const len = Math.sqrt(len2);
    const lateral = ((x - r.startX) * az - (z - r.startZ) * ax) / len;
    const out = Math.abs(lateral) - r.width * 0.5;
    if (out > 0) {
      // On the banked side, if it has one: the ramp's height at this station, falling to nothing across the bank.
      const b = r.bank;
      if (!b || lateral * b.side < 0 || out >= b.width) continue;
      return { ramp: r, index, height: r.rise * rampFraction(r, progress) * (1 - out / b.width) };
    }
    return { ramp: r, index, height: r.rise * rampFraction(r, progress) };
  }
  return null;
}

/** Height of a ramp's surface as a fraction of its rise, `progress` (0..1) of the way from start to end. */
export function rampFraction(r: RampDef, progress: number): number {
  const p = r.profile;
  if (!p || p.length < 2) return progress;
  const f = Math.min(p.length - 1, Math.max(0, progress * (p.length - 1))),
    i = Math.min(p.length - 2, Math.floor(f));
  return p[i] + (p[i + 1] - p[i]) * (f - i);
}

/** Slope (rise per metre along the ramp) of a ramp's surface under (x,z), for drawing karts nose-up on it. */
export function rampSlopeAt(r: RampDef, x: number, z: number): number {
  const ax = r.endX - r.startX,
    az = r.endZ - r.startZ,
    len2 = ax * ax + az * az,
    len = Math.sqrt(len2);
  const progress = Math.min(1, Math.max(0, ((x - r.startX) * ax + (z - r.startZ) * az) / len2));
  const d = 0.02;
  const a = Math.max(0, Math.min(1 - d, progress - d / 2));
  return (r.rise * (rampFraction(r, a + d) - rampFraction(r, a))) / (d * len);
}

/** True when `progress` lies strictly within the pad's progress range. */
export function padContainsProgress(pad: { readonly start: number; readonly end: number }, progress: number): boolean {
  const span = (((pad.end - pad.start) % 1) + 1) % 1;
  const offset = (((progress - pad.start) % 1) + 1) % 1;
  return offset > 0 && offset < span;
}

/** Slack (progress) at a route's front edge, for float noise. */
const ROUTE_SPAN_SLACK = 1e-9;
/** A kart whose height is within this of a route's surface counts as standing on it. */
export const ROUTE_LAND_TOLERANCE = 0.6;
/**
 * A route can only be entered where its surface is at least this far (m) above or
 * below the main route's, so a kart on the floor is never mistaken for one on a
 * deck that has slid down to floor level at a merge. It must exceed
 * ROUTE_LAND_TOLERANCE, which guarantees a kart standing on the main surface can
 * never also match the route. (Karts already on a route stay on it until its end.)
 */
export const ROUTE_MIN_SEPARATION = 1;

export function routeById(track: TrackDef, id: number): RouteDef | null {
  const routes = track.routes;
  if (!routes) return null;
  for (const r of routes) if (r.id === id) return r;
  return null;
}

/**
 * True when `progress` lies within the route's surface span. The span is
 * half-open, [start, end): a kart at or past `end` has merged back onto the
 * main route, even if the route's centreline clamps its progress at the end.
 */
export function routeSpans(route: RouteDef, progress: number): boolean {
  return progress >= route.start - ROUTE_SPAN_SLACK && progress < route.end;
}

const ADAPTERS = new WeakMap<RouteDef, TrackGeometry>();
/**
 * The driving geometry of route `id`: the track itself for route 0 (or an
 * unknown id), otherwise a view of the alternate route with the same lap length.
 */
export function geometryFor(track: TrackDef, id: number): TrackGeometry {
  if (id === 0) return track;
  const route = routeById(track, id);
  if (!route) return track;
  let g = ADAPTERS.get(route);
  if (!g) {
    g = {
      length: track.length,
      nearest: (x, z, hint) => route.nearest(x, z, hint),
      sample: (p, l) => route.sample(p, l),
      heading: (p) => route.heading(p),
      halfWidthAt: (p) => route.halfWidthAt(p),
      guardrailAt: (p) => route.guardrailAt(p),
      surfaceHeightAt: (x, z, p, t, w) => route.surfaceHeightAt(x, z, p, t, w),
      racingLine: route.racingLine ? (p) => route.racingLine!(p) : undefined,
    };
    ADAPTERS.set(route, g);
  }
  return g;
}

/**
 * The alternate route whose surface supports a kart at (x,y,z), or 0. The kart
 * must be inside the route's span and width, at the surface's height, and that
 * surface must be clearly separate from the main route's there (see
 * ROUTE_MIN_SEPARATION). So a kart passing under a deck is not on the deck.
 */
export function routeUnder(track: TrackDef, x: number, y: number, z: number, hint: number): number {
  const routes = track.routes;
  if (!routes) return 0;
  let best = 0,
    bestDy = Infinity;
  for (const r of routes) {
    const n = r.nearest(x, z, hint);
    if (!routeSpans(r, n.progress) || n.distance > r.halfWidthAt(n.progress)) continue;
    const h = r.surfaceHeightAt(x, z, n.progress);
    const dy = Math.abs(y - h);
    if (dy > ROUTE_LAND_TOLERANCE || dy >= bestDy) continue;
    const main = track.surfaceHeightAt(x, z, track.nearest(x, z, hint).progress);
    if (Math.abs(h - main) < ROUTE_MIN_SEPARATION) continue;
    best = r.id;
    bestDy = dy;
  }
  return best;
}

/**
 * The surface zone at a progress/lateral on a route, or null. First match wins.
 * With `tick`, time-gated zones that are switched off are skipped; without it they count as active.
 * `wake` is the track's wake clock (see TrackDef.wake) for zones marked `wakes`: -1 or absent = still asleep.
 */
export function surfaceZoneAt(
  track: TrackDef,
  route: number,
  progress: number,
  lateral: number,
  tick?: number,
  wake?: number,
): SurfaceZoneDef | null {
  const zones = track.surfaceZones;
  if (!zones) return null;
  for (const z of zones) {
    if ((z.route ?? 0) !== route) continue;
    const t = zoneClock(z, tick, wake);
    if (t !== undefined && z.activeAt && !z.activeAt(t)) continue;
    if (!(lateral > z.lateralMin && lateral < z.lateralMax)) continue;
    const range = zoneRange(z, t);
    if (!range || !padContainsProgress(range, progress)) continue;
    if (z.bandAt) {
      const b = z.bandAt(progress);
      if (!b || !(lateral > b.min && lateral < b.max)) continue;
    }
    return z;
  }
  return null;
}

/** The time a zone's `activeAt`/`windowAt` run on: the race tick, or the wake clock for a zone marked `wakes`. */
export function zoneClock(z: SurfaceZoneDef, tick?: number, wake?: number): number | undefined {
  return tick === undefined ? undefined : z.wakes ? (wake ?? -1) : tick;
}

/**
 * The progress window a zone covers at a tick (a sweeping zone moves; others are fixed), or null while a
 * sweeping zone is gone. Without a tick a sweeping zone counts as gone.
 */
export function zoneRange(z: SurfaceZoneDef, tick?: number): { start: number; end: number } | null {
  if (!z.windowAt) return z;
  return tick === undefined ? null : z.windowAt(tick);
}

/** Sanity-check authored route data; throws a descriptive error. Called by createRace(). */
export function assertTrackValid(track: TrackDef): void {
  const seen = new Set<number>();
  for (const r of track.routes ?? []) {
    if (!Number.isInteger(r.id) || r.id < 1) throw new Error(track.id + ': route id must be an integer >= 1');
    if (seen.has(r.id)) throw new Error(track.id + ': duplicate route id ' + r.id);
    seen.add(r.id);
    if (!(r.start >= 0 && r.end < 1 && r.start < r.end))
      throw new Error(track.id + ': route ' + r.id + ' needs 0 <= start < end < 1');
  }
  for (const z of track.surfaceZones ?? []) {
    if (z.gripFactor !== undefined && !(z.gripFactor > 0 && z.gripFactor <= 2))
      throw new Error(track.id + ': zone ' + z.id + ' gripFactor must be in (0,2]');
    if (z.speedFactor !== undefined && !(z.speedFactor > 0 && z.speedFactor <= 2))
      throw new Error(track.id + ': zone ' + z.id + ' speedFactor must be in (0,2]');
    if (z.overspeedBleed !== undefined && !(z.overspeedBleed > 0 && z.overspeedBleed <= 80))
      throw new Error(track.id + ': zone ' + z.id + ' overspeedBleed must be in (0,80]');
    for (const f of [z.flow, z.stormFlow])
      if (f !== undefined && !(Number.isFinite(f) && Math.abs(f) <= 30))
        throw new Error(track.id + ': zone ' + z.id + ' flow must be within +-30 m/s');
  }
  for (const row of track.itemRows ?? []) {
    if (!(row.progress > 0 && row.progress < 1)) throw new Error(track.id + ': item row progress must be in (0,1)');
    if ((row.route ?? 0) !== 0 && !track.routes?.some((r) => r.id === row.route))
      throw new Error(track.id + ': item row on unknown route ' + row.route);
  }
  if (track.slope && !(track.slope.gravity >= 0 && track.slope.capGain >= 0 && track.slope.capGain < 3))
    throw new Error(track.id + ': bad slope settings');
}
