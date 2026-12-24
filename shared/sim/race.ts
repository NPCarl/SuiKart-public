// Headless, deterministic, fixed-timestep race simulation.
//
// One call to stepRace() advances exactly one 1/60 s tick. Everything here is
// plain data + pure TypeScript (no three.js, DOM, timers or Math.random) so
// the browser and the authoritative Node server run identical code. Any
// gameplay randomness must come from raceRandom(), whose state is part of the
// snapshot. Visual-only effects are reported as per-tick events instead.
//
// Tuning constants are carried over verbatim from the original browser loop.
import * as Exact from './exactMath.ts';
import type { TrackDef, RampDef, HazardDef, RouteDef, TrackGeometry } from './track.ts';
import {
  rampAt,
  padContainsProgress,
  DEFAULT_CHECKPOINTS,
  geometryFor,
  routeById,
  routeSpans,
  routeUnder,
  surfaceZoneAt,
  assertTrackValid,
  ROUTE_LAND_TOLERANCE,
  type SurfaceZoneDef,
} from './track.ts';
import { sanitizeInputs, type Inputs } from './inputs.ts';
import { aiInputs, highRouteChance, sharpRouteChance, type Difficulty, type AiObstacle, type AiView } from './ai.ts';
import { advanceFlight, jumpGravity } from './flight.ts';
import {
  KART_STATS,
  statFactor,
  SPEED_SCALE as S,
  BASE_PACE,
  setPace,
  weightOf,
  type KartStats,
  type WeightClass,
} from './kartStats.ts';
import { seedToState, rngNext } from './rng.ts';
import { clamp, progressDelta, wrap01, type Vec3 } from './vec.ts';
import {
  ITEM_NONE,
  ITEM_TOW_HOOK,
  ITEM_BACKWASH,
  ITEM_JAMMER,
  ITEM_PHASE_SHIFT,
  ITEM_BUBBLE_TRAP,
  ITEM_BUBBLE_SHIELD,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
  ITEM_FLAG_GOLD,
  ITEM_FLAG_HOLD,
  ITEM_HOLD_TICKS,
  ITEM_TUNING,
  goldFromPosition,
  FX_TOWED,
  FX_IN_WASH,
  FX_JAMMED,
  FX_WHIRL,
  VR_TOW_LONG,
  VR_WASH_LONG,
  VR_JAM_WIDE,
  VR_SHIELD_DOUBLE,
  GOLD_SCALE,
  MAX_DROPS,
  PICKUP_FLY_HEIGHT,
  PICKUP_RESPAWN_SECONDS,
  pickupLaterals,
  pickupSlotFor,
  pickupItemAt,
  dropRadius,
  type DropState,
} from './items.ts';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_VERSION = 1;

export const KART_RADIUS = 1.75;
/** Contact speed multiplier when scraping a guardrail. */
const WALL_SLOW = 0.89;
/** How long one wall contact keeps the edge-strip speed cap on (s); re-armed every tick the kart touches the wall. */
const WALL_TOUCH_HOLD = 0.15;
/** Minimum gap between 'scrape' events for sound and sparks (s). */
const WALL_SCRAPE_EVENT = 0.12;
/** Default contact speed multiplier for obstacles and hazards (foam barrel). */
const OBSTACLE_SLOW = 0.78;
export const HIT_EXTRA_SLOW = 0.9;
/**
 * Sticky hazards (sea urchins): a kart touching one gets it stuck on its body
 * for HazardDef.stickSeconds and its top speed drops to this fraction.
 */
export const STUCK_SPEED_FACTOR = 0.5;
/** Riding the red/white curb at the road edge: top speed drops to this fraction (15% slower). */
export const CURB_SPEED_FACTOR = 0.85;
/** The kart is on the curb once its centre is within this far of the road edge. */
export const CURB_ZONE = 1.0;
/** Overspeed bleed (m/s^2) while stuck, so the slow-down bites immediately. */
/** Speed bled off a stuck kart (m/s^2). */
const stuckBleed = () => 30 * S * S;
export const PAD_BOOST_SECONDS = 1.15;
export const PAD_COOLDOWN_SECONDS = 1.5;
/** A drift charge above this releases a drift boost. */
export const DRIFT_BOOST_THRESHOLD = 0.55;
/** A drift boost adds this fraction of a full boost's extra speed (halved 2026-10-24). */
export const DRIFT_BOOST_POWER = 0.5;
/** Double-tap the accelerator: second press must land within this many seconds of the first. */
export const DOUBLE_TAP_WINDOW = 0.35;
/** Seconds of boost a manual (double-tap) boost gives. */
export const MANUAL_BOOST_SECONDS = 2.5;
/** Seconds before the manual boost can be used again. */
export const MANUAL_BOOST_RECHARGE = 20;
/** Cup CPUs this sharp (RaceConfig.cpuSkill) use the double-tap boost too. */
export const CPU_NITRO_SKILL = 0.5;
export const CPU_SPEED_EDGE = 0.1;
/** ...and up to this much more again while it trails the leader: none within CPU_CATCH_FROM m, all by CPU_CATCH_FULL m. */
export const CPU_CATCH_UP = 0.08;
export const CPU_CATCH_FROM = 40;
export const CPU_CATCH_FULL = 200;
/** A racing kart's speed factor from its cup sharpness (1 for humans, plain Hard CPUs, and every other race). */
export function cpuSpeedEdge(race: RaceState, index: number): number {
  const k = race.karts[index],
    skill = race.cpuSkill?.[index] ?? 0;
  if (skill <= 0 || k.driver !== 'ai' || k.finished) return 1;
  const behind = (leaderTotal(race) - k.total) * race.track.length;
  const catchUp = clamp((behind - CPU_CATCH_FROM) / (CPU_CATCH_FULL - CPU_CATCH_FROM), 0, 1);
  return 1 + (CPU_SPEED_EDGE + CPU_CATCH_UP * catchUp) * skill;
}
/**
 * A sharp CPU fires its boost on a straight of the main road, flat out, with nothing else boosting it. Never on or
 * lined up for a shortcut: boosting onto Sno-Fi's narrow alternate road threw CPUs off it (measured 2026-11-29).
 */
function cpuNitroNow(k: KartState, c: Inputs): boolean {
  return (
    k.route === 0 &&
    k.plan <= 0 &&
    k.nitro <= 0 &&
    k.boost <= 0 &&
    !k.airborne &&
    !k.finished &&
    !(k.fx & FX_JAMMED) &&
    c.throttle &&
    !c.brake &&
    !c.drift &&
    Math.abs(c.steer) < 0.15 &&
    k.speed > 0.75 * 34 * S * statFactor('topSpeed', statsFor(k.kartId).topSpeed)
  );
}
/**
 * Throttle ramp-up is stretched in time by 1/this (2026-10-29): 0 to top speed takes at least 3.5 s
 * (Shopping Cart 3.75 s, Shell/Paper 4.7 s, UFO/Cloud 5.4 s; was 0.75-1.1 s). Only engine-driven
 * acceleration is slowed; braking, coasting drag, pads and double-tap boosts are unchanged.
 */
export const ACCEL_STRETCH = 0.2;
/** A kart pinned against an obstacle this long is nudged free (see unpin). */
export const UNPIN_SECONDS = 1.5;

// ------------------------------------------------------------------ handling
// Steering feel. All of it runs in the shared sim, so the server, AI and every
// client steer identically. Speeds/rates are pre-scaled by SPEED_SCALE below.
export const HANDLING = {
  /** Steering wheel wind-up toward the input (per second): 0 -> full lock in ~0.17 s. */
  steerRise: 6,
  /** Steering return toward centre / when reversing (per second): faster, so the kart settles. */
  steerReturn: 10,
  /** Lateral grip limit (m/s^2 before SPEED_SCALE^2): caps yaw rate at speed, ~7.7 g at top speed. */
  lateralGrip: 34,
  /** Drifting may turn this much tighter than grip allows. */
  driftGripBonus: 1.8,
  /** How much the road-following assist backs off while you steer (0 = never, 1 = fully). */
  assistYield: 0.75,
  /** Tyre scrub: speed lost per second per m/s of sideways slip (grip driving only). */
  scrub: 0.15,
} as const;
/**
 * Largest per-tick progress change (metres) that counts toward lap progress.
 * Equal to the original 0.28 rad on the 391.9 m oval. Larger jumps (e.g. a
 * respawn or a nearest-point flip) are ignored so laps cannot be gained.
 */
const MAX_PROGRESS_STEP_M = (0.28 * (2 * 108 + 2 * Math.PI * 28)) / (2 * Math.PI);
/** Lap progress only counts while within this far beyond the road edge. */
const PROGRESS_EDGE_MARGIN = 4;
/** Unsupported height above the surface that turns into a fall. */
const RAMP_FALL_HEIGHT = 0.18;
const DROP_FALL_HEIGHT = 0.6;
/** After a fall off an elevated route a kart is held at its respawn point this long (s). */
export const RESPAWN_SECONDS = 1.5;
/** Karts on different routes only collide when their heights differ by less than this (m). */
const ROUTE_COLLIDE_HEIGHT = 1.5;
/** A hazard with a height only touches karts at that level (stacked roads cross in plan view). */
const HAZARD_LEVEL_GAP = 3;
function sameLevel(h: { y?: number }, kartY: number) {
  return h.y === undefined || Math.abs(kartY - h.y) <= HAZARD_LEVEL_GAP;
}
/** A slippery surface only raises a visual 'slick' event above this speed. */
const slickEventSpeed = () => 8 * S;
/** Slope physics: grades read over +-this many metres of road, and the cap multiplier's bounds. */
const SLOPE_SPAN_M = 2;
const SLOPE_CAP_MIN = 0.5,
  SLOPE_CAP_MAX = 1.6;

export type DriverKind = 'human' | 'ai';

export type KartState = {
  kartId: string;
  driver: DriverKind;
  pos: Vec3;
  /** Horizontal velocity (y is always 0). */
  vel: Vec3;
  /** Decaying bump impulse velocity (y is always 0). */
  knock: Vec3;
  yaw: number;
  speed: number;
  /** Last sanitised steer input applied (for wheel/body visuals). */
  steer: number;
  /** Remaining boost seconds. */
  boost: number;
  /** Drift charge (seconds of qualifying drift, scaled by drift stat). */
  charge: number;
  /** Nearest track progress at the end of the kart's last step, in [0,1). */
  progress: number;
  /** Accumulated laps (1.0 = one lap). Starts as the grid offset from the line. */
  total: number;
  /**
   * Checkpoints passed in order since the start (lap * N + index). Laps only
   * complete when this reaches laps * N, so a cut or a desync cannot finish.
   */
  checkpoint: number;
  finished: boolean;
  /** 1-based finish order, 0 while racing. */
  finishPlace: number;
  /** Tick on which the kart finished, 0 while racing. */
  finishTick: number;
  contactCooldown: number;
  /** Seconds left of wall contact; while > 0 the kart is capped like riding the edge strip (scrape). */
  wallTouch: number;
  padCooldown: number;
  /** Seconds left that a sticky hazard (urchin) is stuck to the kart; 0 = free. */
  stuck: number;
  /** Strength of the current boost's extra speed: 1 = full (pad, manual), DRIFT_BOOST_POWER = drift boost. */
  boostPower: number;
  /** Seconds until the double-tap boost is ready again; 0 = ready. */
  nitro: number;
  /** Seconds left in which a second accelerator press counts as a double tap; 0 = none pending. */
  tapWindow: number;
  /** Throttle input on the previous tick (to detect presses). */
  prevThrottle: boolean;
  /** Seconds the kart has been pinned against an obstacle (engine pushing, barely moving). */
  pinned: number;
  airborne: boolean;
  /** Index into track.ramps of the ramp currently under the kart. */
  onRamp: number | null;
  verticalSpeed: number;
  bouncedOnce: boolean;
  /** Alternate route the kart is standing on (RouteDef.id); 0 = the main route. */
  route: number;
  /** Seconds left held at a respawn point after falling off an elevated route; 0 = driving. */
  respawn: number;
  /** Seconds left squashed flat under a hazard that came down on the kart (the Yeti's foot); 0 = driving. */
  squashed: number;
  /** True while falling off an elevated route; touching down then respawns the kart. */
  fell: boolean;
  /** CPU only: route chosen for the next fork (a route id; 0 = stay on main; -1 = not decided yet). */
  plan: number;
  // ---- Items (see items.ts). All of these stay at their neutral values in a race with items off.
  /** Item held (an ITEM_* id); 0 = none. */
  item: number;
  /** 1 = the item held is the gold (catch-up) version. */
  gold: number;
  /** Item button on the previous tick (to detect presses). */
  prevItem: boolean;
  /** Ticks the item button has been held since a fresh press with an item in hand; 0 = not holding. */
  hold: number;
  /** Tow Hook: seconds left on the line, and the kart index it is hooked to (-1 = none). */
  tow: number;
  towTarget: number;
  /** Backwash: seconds left throwing water behind. */
  wash: number;
  /** Jammer: seconds left jamming karts nearby. */
  jam: number;
  /** Phase Shift: seconds left as a ghost. */
  phase: number;
  /** Bubble Shield: seconds left; it pops the next thing that hits the kart. */
  shield: number;
  /** Seconds left in which nothing can hit the kart (just after its shield popped). */
  guard: number;
  /** Squid Ink: seconds left with ink on the driver's view. */
  inked: number;
  /** Bubble Trap: seconds left floating in a bubble (no gas, brakes or steering). */
  bubbled: number;
  /** VR_* bits: which form of its running effects the kart started. */
  vr: number;
  /** FX_* bits: what other karts' items are doing to this kart this tick. */
  fx: number;
};

/** Yaw rate (rad/s) at full lock for a kart at `speed` with this steering stat, capped by lateral grip so steering
 * softens at speed. The physics turns by k.steer times this; CPU drivers read it to know how much lock a bend needs. */
export function fullLockYawRate(speed: number, steering: number, drift: boolean): number {
  const steerStat = statFactor('steering', steering);
  const yawRate = (drift ? 1.85 : 1.0) * S * (0.6 + speed / (60 * S)) * Math.min(1, speed / (8 * S)) * steerStat;
  const gripLimit =
    (HANDLING.lateralGrip * S * S * steerStat * (drift ? HANDLING.driftGripBonus : 1)) / Math.max(speed, 1);
  return Math.min(yawRate, gripLimit);
}

export type RaceEventType =
  | /* 'stuck': intensity 1 = urchin/hazard, 0 = sticky surface */ 'drift'
  | 'boost'
  | 'padBoost'
  | 'driftBoost'
  | 'manualBoost'
  | 'impact'
  | 'landing'
  | 'stuck'
  | 'slick'
  | 'fall'
  | 'respawn'
  | /* wall contact, sent at most every WALL_SCRAPE_EVENT s */ 'scrape'
  | /* kart -1: race-wide */ 'storm'
  | /* kart -1: the track's sleeper woke (TrackDef.wake) */ 'wake'
    // Items. 'itemPickup' (a kart took a pickup) and 'itemUse': intensity = the ITEM_* id, plus ITEM_FLAG_GOLD and
    // (itemUse) ITEM_FLAG_HOLD. 'towEnd': 1 = slingshot, 0 = the line snapped. 'itemHit': kart = the kart an item
    // just caught, intensity = that item's id. 'shieldPop': a Bubble Shield stopped something, intensity = the
    // item's id (0 = a track hazard). 'dropLand': a lobbed Bubble Trap or Whirlpool landed, intensity = its item id.
  | 'itemPickup'
  | 'itemUse'
  | 'towEnd'
  | 'itemHit'
  | 'shieldPop'
  | 'dropLand'
  // 'bump': two karts collided; one event for each of them, kart = the kart, intensity = the other kart's index.
  // 'pump': a Pump race stepped up its pace (the leader started a lap); intensity = the new step's index.
  // 'squash': a hazard came down on the kart (the Yeti's foot); intensity = seconds it stays flat.
  | 'bump'
  | 'pump'
  | 'squash';
/** One item pickup on the road. The item it shows comes from the race clock: pickupShows(). */
export type PickupState = {
  /** 0 = on the road. Otherwise it has been taken and comes back on this tick. */
  back: number;
};

export type RaceEvent = { type: RaceEventType; kart: number; intensity: number };

export type RaceState = {
  track: TrackDef;
  tick: number;
  laps: number;
  /** CPU driver profile: always 'hard' (Easy was removed 2026-11-23; kept on the state for logs and the wire). */
  difficulty: Difficulty;
  /** The race's pace (SPEED_SCALE while it runs): BASE_PACE for 20x; see leverage.ts. Fixed, except in a Pump race. */
  pace: number;
  paceSteps: number[];
  /** First-race help (RaceConfig.cpuEase): absent in every other race. */
  cpuEase?: number;
  /** Cup CPUs (RaceConfig.cpuSkill): each kart's sharpness, 0 to 1. Absent in every other race. */
  cpuSkill?: number[];
  rngState: number;
  finishCount: number;
  /** True once every kart has finished. */
  finished: boolean;
  /** Tick the storm broke on (TrackDef.storm), -1 while it has not. */
  stormTick: number;
  /** Tick the track's sleeper woke on (TrackDef.wake), -1 while it sleeps (and always on tracks without one). */
  wakeTick: number;
  /**
   * The wake clock: ticks the sleeper has been awake and running, -1 while it sleeps. It is 0 on the wake tick and
   * goes up by one a tick, except while it is held (TrackDef.wake.hold). A track awake at GO starts it at wake.atGo.
   */
  wakeClock: number;
  /** True in an items race (fixed when the race is created). False: no item code runs at all. */
  items: boolean;
  /** Seed that decides the order each row's pickups flip through the items (from the race seed; never advances, unlike rngState). */
  itemSeed: number;
  /** Item pickups, [row][slot] (rows follow track.itemRows; slot 0 = driver's left). Empty in a no-items race. */
  pickups: PickupState[][];
  /** Bubble Traps and Whirlpools on the road, oldest first. */
  drops: DropState[];
  karts: KartState[];
  /** Events produced by the most recent stepRace() call. */
  events: RaceEvent[];
};

export type RaceConfig = {
  seed: number | string;
  track: TrackDef;
  kartIds: readonly string[];
  /** Ignored: CPU drivers are always Hard. Accepted so older callers still compile. */
  difficulty?: Difficulty;
  /** The race's pace (see leverage.ts: 5x 1.2, 20x 1.5, 50x 1.8, 100x 2.1). Defaults to BASE_PACE (20x). */
  pace?: number;
  /** Pump: the pace for each lap the leader is on (the race starts on the first). Overrides `pace`. */
  paceSteps?: readonly number[];
  /** Defaults to track.laps. */
  laps?: number;
  /** Per kart index; defaults to kart 0 = human, everyone else AI. */
  drivers?: readonly DriverKind[];
  /** Items race? Default false (a no-items race runs exactly as before items existed). */
  items?: boolean;
  cpuEase?: number;
  cpuSkill?: readonly number[];
};

function statsFor(kartId: string): KartStats {
  const stats = KART_STATS[kartId];
  if (!stats) throw new Error('Unknown kart id: ' + kartId);
  return stats;
}

export function createRace(config: RaceConfig): RaceState {
  const { track, kartIds } = config;
  assertTrackValid(track);
  if (kartIds.length > track.startGrid.length)
    throw new Error('Track ' + track.id + ' has only ' + track.startGrid.length + ' grid slots');
  const laps = config.laps ?? track.laps;
  if (!Number.isInteger(laps) || laps < 1) throw new Error('laps must be a positive integer');
  const paceSteps = [...(config.paceSteps ?? [])];
  const pace = paceSteps.length ? paceSteps[0] : (config.pace ?? BASE_PACE);
  for (const p of paceSteps) setPace(p); // validates every step
  setPace(pace);
  const karts = kartIds.map((kartId, i): KartState => {
    statsFor(kartId);
    const slot = track.startGrid[i];
    const p = track.sample(slot.progress, slot.lateral);
    return {
      kartId,
      driver: config.drivers?.[i] ?? (i === 0 ? 'human' : 'ai'),
      pos: { x: p.x, y: p.y, z: p.z },
      vel: { x: 0, y: 0, z: 0 },
      knock: { x: 0, y: 0, z: 0 },
      yaw: track.heading(slot.progress),
      speed: 0,
      steer: 0,
      boost: 0,
      charge: 0,
      progress: wrap01(slot.progress),
      // Negative for a grid slot behind the line: every kart finishes ON the line.
      total: progressDelta(slot.progress, 0),
      checkpoint: 0,
      finished: false,
      finishPlace: 0,
      finishTick: 0,
      contactCooldown: 0,
      wallTouch: 0,
      padCooldown: 0,
      stuck: 0,
      boostPower: 1,
      nitro: 0,
      tapWindow: 0,
      prevThrottle: false,
      pinned: 0,
      airborne: false,
      onRamp: null,
      verticalSpeed: 0,
      bouncedOnce: false,
      route: 0,
      respawn: 0,
      squashed: 0,
      fell: false,
      plan: -1,
      ...neutralItemState(),
    };
  });
  const race: RaceState = {
    track,
    tick: 0,
    laps,
    difficulty: 'hard',
    pace,
    paceSteps,
    rngState: seedToState(config.seed),
    finishCount: 0,
    finished: false,
    // A 1-lap race starts stormy.
    stormTick: track.storm && laps === 1 ? 0 : -1,
    // A sleeper awake at GO has its clock running from the first tick (TrackDef.wake.atGo).
    wakeTick: track.wake?.atGo !== undefined ? 0 : -1,
    wakeClock: track.wake?.atGo ?? -1,
    items: config.items === true,
    ...(config.cpuEase && config.cpuEase > 0 ? { cpuEase: Math.min(0.2, config.cpuEase) } : {}),
    ...(config.cpuSkill?.some((v) => v > 0)
      ? { cpuSkill: kartIds.map((_, i) => clamp(config.cpuSkill![i] || 0, 0, 1)) }
      : {}),
    itemSeed: seedToState(config.seed),
    pickups: [],
    drops: [],
    karts,
    events: [],
  };
  if (race.items)
    for (let row = 0; row < (track.itemRows?.length ?? 0); row++)
      race.pickups.push(pickupLaterals(1).map(() => ({ back: 0 })));
  return race;
}

/** Item fields of a kart that holds nothing and has no effect running. */
export function neutralItemState() {
  return {
    item: ITEM_NONE,
    gold: 0,
    prevItem: false,
    hold: 0,
    tow: 0,
    towTarget: -1,
    wash: 0,
    jam: 0,
    phase: 0,
    shield: 0,
    guard: 0,
    inked: 0,
    bubbled: 0,
    vr: 0,
    fx: 0,
  };
}

/** The leading kart's race distance (laps from the start line). */
export function leaderTotal(race: { karts: readonly { total: number }[] }): number {
  let m = -Infinity;
  for (const k of race.karts) if (k.total > m) m = k.total;
  return m;
}

/** True once the race's storm has broken (always false on tracks without one). */
export function stormActive(race: RaceState): boolean {
  return race.stormTick >= 0;
}

/**
 * The track's wake clock at `tick` (default: now; a later tick looks ahead as if the clock kept running): ticks
 * its sleeper has been awake and running (TrackDef.wake), -1 while it still sleeps. Hazards and zones marked
 * `wakes`, and surfaceHeightAt, run on it.
 */
export function wakeClock(race: { tick: number; wakeClock: number }, tick = race.tick): number {
  return race.wakeClock < 0 ? -1 : race.wakeClock + (tick - race.tick);
}

/** Surface speed of a zone right now (0 = not a moving surface). */
export function zoneFlow(race: RaceState, zone: SurfaceZoneDef | null): number {
  if (!zone) return 0;
  return (stormActive(race) ? (zone.stormFlow ?? zone.flow) : zone.flow) ?? 0;
}

/** Deterministic gameplay random number in [0,1). Advances the race RNG. */
export function raceRandom(race: RaceState): number {
  const r = rngNext(race.rngState);
  race.rngState = r.state;
  return r.value;
}

/** Race clock in seconds. */
export function raceTime(race: RaceState): number {
  return race.tick / TICK_RATE;
}

/** Current lap number (1-based, capped at race.laps) for display. */
export function currentLap(race: RaceState, kart: KartState): number {
  return Math.min(race.laps, Math.floor(Math.max(0, kart.total)) + 1);
}

/**
 * Kart indices in race order: finished karts by finish order, then everyone
 * else by accumulated progress (ties broken by kart index, deterministically).
 */
export function ranking(race: RaceState): number[] {
  const order = race.karts.map((_, i) => i);
  order.sort((ia, ib) => {
    const a = race.karts[ia],
      b = race.karts[ib];
    if (a.finishPlace && b.finishPlace) return a.finishPlace - b.finishPlace;
    if (a.finishPlace) return -1;
    if (b.finishPlace) return 1;
    return b.total - a.total || ia - ib;
  });
  return order;
}
/** 1-based race position of a kart. */
export function racePosition(race: RaceState, kartIndex: number): number {
  return ranking(race).indexOf(kartIndex) + 1;
}

/**
 * Positions of hazards that are solid at a tick (fractional ticks allowed). `wake` is the track's wake clock
 * at that tick (see wakeClock): hazards marked `wakes` run on it and are never solid while it is negative.
 */
export function hazardPositions(
  track: TrackDef,
  tick: number,
  wake = -1,
): { hazard: HazardDef; x: number; z: number; y?: number }[] {
  const out: { hazard: HazardDef; x: number; z: number; y?: number }[] = [];
  for (const hazard of track.hazards) {
    const t = hazard.wakes ? wake : tick;
    if (hazard.wakes && wake < 0) continue;
    if (hazard.solidAt && !hazard.solidAt(t)) continue;
    const p = hazard.positionAt(t);
    out.push({ hazard, x: p.x, z: p.z, y: p.y });
  }
  return out;
}

/** Inputs the built-in AI would give kart `index` this tick. */
export function aiInputsFor(race: RaceState, index: number): Inputs {
  setPace(race.pace);
  const k = race.karts[index],
    track = race.track;
  const obstacles: AiObstacle[] = [];
  // A driver only sees obstacles on its own route (a deck crosses over the road below).
  for (const o of track.obstacles) if ((o.route ?? 0) === k.route) obstacles.push({ x: o.x, z: o.z, radius: o.radius });
  const wake = wakeClock(race);
  for (const h of hazardPositions(track, race.tick, wake))
    if ((h.hazard.route ?? 0) === k.route && sameLevel(h, k.pos.y))
      obstacles.push({ x: h.x, z: h.z, radius: h.hazard.radius });
  // Hazards that warn before they land: a driver steers round where one is about to be.
  for (const hz of track.hazards) {
    const warn = hz.aiWarnTicks ?? 0,
      now = hz.wakes ? wake : race.tick;
    if (
      !warn ||
      !hz.solidAt ||
      (hz.wakes && wake < 0) ||
      hz.solidAt(now) ||
      !hz.solidAt(now + warn) ||
      (hz.route ?? 0) !== k.route
    )
      continue;
    const p = hz.positionAt(now + warn);
    if (sameLevel(p, k.pos.y)) obstacles.push({ x: p.x, z: p.z, radius: hz.radius });
  }
  const view: AiView = {
    x: k.pos.x,
    z: k.pos.z,
    yaw: k.yaw,
    speed: k.speed,
    progress: k.progress,
    route: k.route,
    plan: k.plan,
    steerRate: fullLockYawRate(k.speed, statsFor(k.kartId).steering, false),
  };
  if (race.items) {
    // Bubble Traps and Whirlpools on the road are steered round like any obstacle (a ghost drives through).
    if (!(k.phase > 0 || k.guard > 0)) {
      const IT = ITEM_TUNING;
      for (const d of race.drops) {
        if (!dropCanCatch(race, d, index, 30) || Math.abs(d.y - k.pos.y) > ITEM_LEVEL_GAP) continue;
        obstacles.push({
          x: d.x,
          z: d.z,
          radius: d.kind === ITEM_WHIRLPOOL ? dropRadius(d, IT) * 0.45 : dropRadius(d, IT),
          ahead: CPU_DROP_SEEN,
        });
      }
    }
    const aim = cpuPickupAim(race, index);
    if (aim !== undefined) view.aim = aim;
  }
  const inputs = aiInputs(track, view, index, race.difficulty, obstacles, race.tick, wake, race.cpuSkill?.[index] ?? 0);
  // First-race help: a CPU lifts off the gas near its top speed, so it gives up a little on every straight. Boosts
  // (pads, drift boosts) still carry it past the line, so it drives the same, only slower.
  if (
    race.cpuEase &&
    k.driver === 'ai' &&
    !k.finished &&
    k.boost <= 0 &&
    k.speed > (1 - race.cpuEase) * 34 * S * statFactor('topSpeed', statsFor(k.kartId).topSpeed)
  )
    inputs.throttle = false;
  if (race.items && k.driver === 'ai' && !k.finished) {
    // Squid Ink: a CPU cannot see either. It wanders, lifts off now and then, and cannot hold a drift.
    if (k.inked > 0) {
      inputs.steer = clamp(inputs.steer + 0.6 * Exact.sin(race.tick * 0.21 + index * 1.7), -1, 1);
      inputs.drift = false;
      if ((race.tick + index * 7) % 30 < 17) inputs.throttle = false;
    }
    // CPU drivers press the same item button a human does: one tick for a tap, held for the second form.
    const play = cpuItemPlay(race, index);
    if (k.hold > 0 ? play === 2 : play > 0) inputs.item = true;
  }
  return inputs;
}

/**
 * CPU drivers decide once per lap, as they enter a fork's approach window,
 * whether to go for the alternate route. The roll uses the race RNG, so it is
 * part of the snapshot and identical on the server and every client.
 */
function planRoute(race: RaceState, k: KartState, index: number) {
  const routes = race.track.routes;
  if (!routes) return;
  for (const r of routes) {
    const e = r.entry;
    if (!e) continue;
    if (k.progress >= e.approachStart && k.progress <= e.approachEnd) {
      if (k.plan < 0) {
        const chance = e.cpuChance?.[race.difficulty] ?? highRouteChance(race.difficulty);
        const skill = race.cpuSkill?.[index] ?? 0;
        k.plan = raceRandom(race) < (skill > 0 ? sharpRouteChance(chance, skill) : chance) ? r.id : 0;
      }
    } else if (k.progress < e.approachStart || k.progress > r.end) k.plan = -1;
  }
}

// A finished kart brakes on autopilot, pulls up behind any finished kart in its way and then sits still.
// Finished karts stay ghosts to karts that are still racing, but are solid to each other.
/** Braking of a finished kart (m/s^2, on top of drag): it stops in about 5 s, roughly half the time and distance of coasting. */
export const COOLDOWN_BRAKE = 4.5;
/** Below this speed a finished kart parks: it stops dead and nothing moves it again. */
export function parkSpeed(): number {
  return 0.9 * S;
}
/** Centre-to-centre gap a finished kart leaves to the finished kart it stops behind. */
export const QUEUE_GAP = 2 * KART_RADIUS + 0.6;
/** How hard a finished kart can brake to pull up behind another (m/s^2), and how far ahead it looks (m). */
const QUEUE_BRAKE = 22,
  QUEUE_LOOK = 70;
/** Out of play for now (held at a respawn point, or squashed flat): other karts and items pass it by. */
export function sidelined(k: KartState): boolean {
  return k.respawn > 0 || k.squashed > 0;
}
/** A finished kart that has stopped for good. */
export function isParked(k: KartState): boolean {
  return k.finished && k.speed === 0 && !k.airborne && k.respawn <= 0;
}
/**
 * The fastest a finished kart may go this tick so that it can still stop QUEUE_GAP behind the nearest
 * finished kart in its lane. Infinity when the road ahead is clear.
 */
function queueSpeed(race: RaceState, index: number): number {
  const k = race.karts[index];
  let limit = Infinity,
    lat: number | null = null;
  for (let j = 0; j < race.karts.length; j++) {
    const o = race.karts[j];
    if (j === index || !o.finished || o.airborne || o.respawn > 0 || o.route !== k.route) continue;
    const gap = gapAhead(race, k, o);
    if (!(gap > 0 && gap < QUEUE_LOOK)) continue;
    lat ??= lateralOf(race, k);
    if (Math.abs(lateralOf(race, o) - lat) >= 2 * KART_RADIUS + 0.4) continue;
    limit = Math.min(limit, o.speed + Math.sqrt(2 * QUEUE_BRAKE * Math.max(0, gap - QUEUE_GAP)));
  }
  return limit;
}

/**
 * Advance the race by exactly one 1/60 s tick.
 * `inputsByKartIndex[i]` is used for human karts (sanitised; missing = neutral);
 * AI karts ignore it. Returns this tick's events (also on race.events).
 *
 * `cpuTape` (online client prediction only; the server never passes it): a racing CPU kart takes its inputs from
 * `cpuTape[i]` when there is an entry, and otherwise works them out and writes them there. The client records a
 * tape on each tick it predicts and plays it back when it replays that tick on top of a newer snapshot, so a replay
 * skips the CPU drivers' thinking, which is most of the cost of a tick (2026-11-28, online lag pass).
 */
export function stepRace(
  race: RaceState,
  inputsByKartIndex: Readonly<Record<number, unknown>> = [],
  cpuTape?: Inputs[],
): RaceEvent[] {
  // Every pace-dependent number in the sim reads the live SPEED_SCALE: make it this race's.
  setPace(race.pace);
  race.events = [];
  if (race.finished) return race.events;
  race.tick++;
  const karts = race.karts;
  if (race.items) itemPrePass(race);
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i];
    let inputs: Inputs;
    if (k.finished) {
      // Parked: nothing moves it again (no steering, no rolling downhill, no rocking).
      if (isParked(k)) {
        k.steer = 0;
        k.vel.x = 0;
        k.vel.z = 0;
        k.knock.x = 0;
        k.knock.z = 0;
        k.boost = 0;
        k.charge = 0;
        continue;
      }
      // Cool-down: finished karts brake to a stop on autopilot (no throttle, no drift). They clear the line
      // first, and the steering fades out as they slow so a kart never weaves on the spot.
      const ai = aiInputsFor(race, i);
      inputs = {
        steer: ai.steer * clamp((k.speed - 4 * S) / (8 * S), 0, 1),
        throttle: false,
        brake: false,
        drift: false,
      };
    } else {
      if (k.driver === 'ai') planRoute(race, k, i);
      if (k.driver !== 'ai') inputs = sanitizeInputs(inputsByKartIndex[i]);
      else if (!cpuTape) inputs = aiInputsFor(race, i);
      else inputs = cpuTape[i] ??= aiInputsFor(race, i);
    }
    stepKart(race, i, inputs);
  }
  collideKarts(race);
  // Collision pushes move karts horizontally after their height was set;
  // keep grounded karts glued to sloped surfaces. (No-op on flat tracks.)
  for (const k of karts) {
    if (k.airborne || k.onRamp !== null || k.respawn > 0) continue;
    const geo = geometryFor(race.track, k.route);
    k.pos.y = geo.surfaceHeightAt(
      k.pos.x,
      k.pos.z,
      geo.nearest(k.pos.x, k.pos.z, k.progress).progress,
      race.tick,
      wakeClock(race),
    );
  }
  // The storm breaks on the tick the leader starts the final lap (the flume reads it from the next tick on).
  if (race.track.storm && race.stormTick < 0 && race.laps > 1 && karts.some((k) => k.total >= race.laps - 1)) {
    race.stormTick = race.tick;
    emit(race, 'storm', -1, 1);
  }
  // The track's sleeper wakes on the tick the first kart reaches its wake line (hazards read it from the next tick
  // on). From then its clock runs, except on ticks the track holds it (TrackDef.wake.hold).
  const wake = race.track.wake;
  if (wake) {
    if (race.wakeTick < 0) {
      if (wake.progress !== undefined && karts.some((k) => k.total >= wake.progress!)) {
        race.wakeTick = race.tick;
        race.wakeClock = 0;
        emit(race, 'wake', -1, 1);
      }
    } else if (!wake.hold?.(race.wakeClock, leaderTotal(race))) race.wakeClock++;
  }
  // Pump: the field steps up to the next pace on the tick the leader starts a new lap (from the next tick on).
  if (race.paceSteps.length) {
    const step = Math.min(race.paceSteps.length - 1, Math.max(0, Math.floor(leaderTotal(race))));
    const next = race.paceSteps[step];
    if (next !== race.pace) {
      race.pace = next;
      emit(race, 'pump', -1, step);
    }
  }
  if (race.finishCount === karts.length) race.finished = true;
  return race.events;
}

function emit(race: RaceState, type: RaceEventType, kart: number, intensity = 1) {
  race.events.push({ type, kart, intensity });
}

function groundHeight(
  track: TrackDef,
  geo: TrackGeometry,
  route: number,
  x: number,
  z: number,
  hint: number,
  tick?: number,
  wake?: number,
): { base: number; ramp: ReturnType<typeof rampAt> } {
  const progress = geo.nearest(x, z, hint).progress;
  return { base: geo.surfaceHeightAt(x, z, progress, tick, wake), ramp: rampAt(track, x, z, route) };
}

/**
 * Height a flying kart would land on at (x,z): the main route's surface (plus
 * any main-route ramp) or, if the kart is above it, an alternate route's deck.
 * `y` is the kart's current height, so a kart passing under a deck is not
 * caught by it. Pure geometry: identical on the server and every client.
 */
function airGroundHeight(
  track: TrackDef,
  y: number,
  x: number,
  z: number,
  hint: number,
  tick?: number,
  wake?: number,
): number {
  const main = groundHeight(track, track, 0, x, z, hint, tick, wake);
  let best = main.base + (main.ramp?.height ?? 0);
  const routes = track.routes;
  if (routes)
    for (const r of routes) {
      const n = r.nearest(x, z, hint);
      if (!routeSpans(r, n.progress) || n.distance > r.halfWidthAt(n.progress)) continue;
      const h = r.surfaceHeightAt(x, z, n.progress);
      if (h > best && y >= h - ROUTE_LAND_TOLERANCE) best = h;
    }
  return best;
}

/** Start falling (sideways off a raised surface): keep momentum, no vertical speed. */
function beginFall(k: KartState) {
  k.vel.x += k.knock.x;
  k.vel.z += k.knock.z;
  k.knock.x = 0;
  k.knock.z = 0;
  k.speed = Exact.hypot(k.vel.x, k.vel.z);
  k.airborne = true;
  k.verticalSpeed = 0;
  k.bouncedOnce = false;
  k.onRamp = null;
}

/**
 * A kart falling off slide `r` is above the main road where the slide runs low over it (no more than `within`
 * metres): the top of Sno-Fi Summit's Ski Jump, 1.6 m over the Summit Deck. There it lands on the road. (It used to be
 * caught like any other fall, 5 m down: through the road it could see, then set back on the slide.)
 */
function lowOverRoad(track: TrackDef, r: RouteDef, within: number | undefined, k: KartState): boolean {
  if (within === undefined) return false;
  const geo = geometryFor(track, 0),
    loc = geo.nearest(k.pos.x, k.pos.z, k.progress);
  if (loc.distance > geo.halfWidthAt(loc.progress)) return false;
  return r.sample(k.progress, 0).y - track.surfaceHeightAt(k.pos.x, k.pos.z, loc.progress) <= within;
}

/** Margin inside the road edge, and the most lap distance a drop may skip ahead, for a clean drop. */
export const CLEAN_DROP_MARGIN = 1.5;
export const CLEAN_DROP_AHEAD_M = 3;
/** A kart that fell from a deck landed squarely on the road below, without gaining lap distance. */
function cleanDrop(track: TrackDef, k: KartState): boolean {
  const geo = geometryFor(track, 0);
  const loc = geo.nearest(k.pos.x, k.pos.z, k.progress);
  const ahead = progressDelta(loc.progress, k.progress) * track.length;
  return loc.distance <= geo.halfWidthAt(loc.progress) - CLEAN_DROP_MARGIN && ahead <= CLEAN_DROP_AHEAD_M;
}

export const SAFE_DROP_RAIL_SLACK = 0.4;
function settleOnMainRoad(track: TrackDef, k: KartState): boolean {
  const loc = geometryFor(track, 0).nearest(k.pos.x, k.pos.z, k.progress);
  if (Math.abs(k.pos.y - track.surfaceHeightAt(k.pos.x, k.pos.z, loc.progress)) > 1.5) return false;
  const rails = track.guardrailAt(loc.progress);
  if (loc.lateral < rails.min - SAFE_DROP_RAIL_SLACK || loc.lateral > rails.max + SAFE_DROP_RAIL_SLACK) return false;
  if (loc.lateral < rails.min + 0.6 || loc.lateral > rails.max - 0.6) {
    const lat = Math.min(rails.max - 1.2, Math.max(rails.min + 1.2, loc.lateral));
    const p = track.sample(loc.progress, lat);
    k.pos.x = p.x;
    k.pos.y = p.y;
    k.pos.z = p.z;
    k.vel.x *= 0.5;
    k.vel.z *= 0.5;
    k.speed *= 0.5;
  }
  return true;
}

/** Put a kart that fell off `route` back at its respawn point (or `at`), standing still. */
function respawnKart(race: RaceState, index: number, route: RouteDef, at = route.respawn) {
  const k = race.karts[index];
  const p = route.sample(at.progress, at.lateral);
  // Rewind lap progress to the respawn point, never forward (no free distance).
  const lapBase = Math.round(k.total - k.progress);
  k.total = Math.min(k.total, lapBase + at.progress);
  k.progress = at.progress;
  k.pos.x = p.x;
  k.pos.y = p.y;
  k.pos.z = p.z;
  k.yaw = route.heading(at.progress);
  k.vel.x = 0;
  k.vel.z = 0;
  k.knock.x = 0;
  k.knock.z = 0;
  k.speed = 0;
  k.steer = 0;
  k.boost = 0;
  k.boostPower = 1;
  k.charge = 0;
  k.stuck = 0;
  k.airborne = false;
  k.verticalSpeed = 0;
  k.bouncedOnce = false;
  k.onRamp = null;
  k.route = route.id;
  k.fell = false;
  k.squashed = 0;
  k.respawn = route.respawnAtFall?.seconds ?? RESPAWN_SECONDS;
  // A fall ends every item effect the kart had running or was caught in; the item it holds stays.
  k.tow = 0;
  k.towTarget = -1;
  k.wash = 0;
  k.jam = 0;
  k.phase = 0;
  k.shield = 0;
  k.guard = 0;
  k.inked = 0;
  k.bubbled = 0;
  k.vr = 0;
  k.hold = 0;
  emit(race, 'respawn', index, 1);
}

/** Switch routes: onto a deck the kart is standing on, back to main once past a merge. */
function updateRoute(track: TrackDef, k: KartState) {
  if (!track.routes) return;
  if (k.route !== 0) {
    const r = routeById(track, k.route);
    if (!r || k.progress >= r.end) k.route = 0;
  } else {
    const id = routeUnder(track, k.pos.x, k.pos.y, k.pos.z, k.progress);
    if (id !== 0) k.route = id;
  }
}

// Flight is ballistic. Boosted launch speed survives even after boost expires.
// Engine, brakes, assisted steering, and hand steering never act in mid-air.
function stepKart(race: RaceState, index: number, controls: Inputs) {
  const track = race.track,
    k = race.karts[index],
    stats = statsFor(k.kartId);
  const dt = DT,
    pos = k.pos,
    vel = k.vel,
    knock = k.knock;
  const startX = pos.x,
    startZ = pos.z;
  const IT = ITEM_TUNING;
  // Bubble Trap: a kart floating in a bubble has no gas, brakes or steering (the item button is ignored too).
  if (race.items && k.bubbled > 0)
    controls = { steer: 0, throttle: false, brake: false, drift: false, ...(controls.item ? { item: true } : {}) };
  // Steering winds up toward the input and returns faster (k.steer is the applied lock).
  {
    const target = controls.steer,
      toward = Math.abs(target) > Math.abs(k.steer) && Math.sign(target) === Math.sign(k.steer || target);
    const rate = (toward ? HANDLING.steerRise : HANDLING.steerReturn) * dt;
    const d = target - k.steer;
    k.steer = Math.abs(d) <= rate ? target : k.steer + Math.sign(d) * rate;
    if (k.steer === 0) k.steer = 0;
  }
  k.contactCooldown = Math.max(0, k.contactCooldown - dt);
  k.wallTouch = Math.max(0, (k.wallTouch ?? 0) - dt);
  k.padCooldown = Math.max(0, k.padCooldown - dt);
  k.stuck = Math.max(0, k.stuck - dt);
  k.nitro = Math.max(0, k.nitro - dt);
  k.tapWindow = Math.max(0, k.tapWindow - dt);
  if (race.items) tickItemTimers(race, index);
  if (k.respawn > 0) {
    // Held at the respawn point after a fall: no driving, no sliding away.
    k.respawn = Math.max(0, k.respawn - dt);
    k.prevThrottle = controls.throttle;
    k.prevItem = controls.item === true;
    k.hold = 0;
    k.speed = 0;
    k.vel.x = 0;
    k.vel.z = 0;
    k.knock.x = 0;
    k.knock.z = 0;
    k.boost = 0;
    k.boostPower = 1;
    k.charge = 0;
    // Catch-and-respawn slides release the kart already rolling down the road.
    const release = k.respawn <= 0 ? (routeById(track, k.route)?.respawnAtFall?.speed ?? 0) : 0;
    if (release > 0) {
      k.speed = release;
      k.vel.x = Exact.sin(k.yaw) * release;
      k.vel.z = Exact.cos(k.yaw) * release;
    }
    return;
  }
  if (k.squashed > 0) {
    // Squashed flat: held where it was caught, then it pops back up and drives off from a standstill.
    k.squashed = Math.max(0, k.squashed - dt);
    k.prevThrottle = controls.throttle;
    k.prevItem = controls.item === true;
    k.hold = 0;
    k.speed = 0;
    k.vel.x = 0;
    k.vel.z = 0;
    k.knock.x = 0;
    k.knock.z = 0;
    k.boost = 0;
    k.boostPower = 1;
    k.charge = 0;
    return;
  }
  // Double-tap the accelerator for a manual boost (human drivers, ground only, 20 s recharge).
  // The AI pumps the throttle, so it never triggers this by accident.
  if (k.driver === 'human' && controls.throttle && !k.prevThrottle) {
    if (k.tapWindow > 0 && k.nitro <= 0 && !k.airborne && !k.finished && !(k.fx & FX_JAMMED)) {
      k.boost = Math.max(k.boost, MANUAL_BOOST_SECONDS);
      k.boostPower = 1;
      k.nitro = MANUAL_BOOST_RECHARGE;
      k.tapWindow = 0;
      emit(race, 'manualBoost', index);
    } else k.tapWindow = DOUBLE_TAP_WINDOW;
  } else if (k.driver === 'ai' && (race.cpuSkill?.[index] ?? 0) >= CPU_NITRO_SKILL && cpuNitroNow(k, controls)) {
    // A sharp cup CPU has the human's double-tap boost, on the same recharge (the AI pumps the throttle, so it is
    // fired here instead of by a double tap).
    k.boost = Math.max(k.boost, MANUAL_BOOST_SECONDS);
    k.boostPower = 1;
    k.nitro = MANUAL_BOOST_RECHARGE;
    emit(race, 'manualBoost', index);
  }
  k.prevThrottle = controls.throttle;
  // The item button (ground only, like the double-tap boost). A fresh press starts a hold: letting go
  // before ITEM_HOLD_TICKS is a tap, staying on the button that long uses the item's second form.
  if (race.items) {
    const press = controls.item === true;
    if (k.item === ITEM_NONE || k.finished || k.bubbled > 0) k.hold = 0;
    else if (press) {
      if (!k.prevItem) k.hold = 1;
      else if (k.hold > 0) k.hold = Math.min(ITEM_HOLD_TICKS, k.hold + 1);
      if (k.hold >= ITEM_HOLD_TICKS && !k.airborne) {
        k.hold = 0;
        useItem(race, index, true);
      }
    } else {
      const held = k.hold;
      k.hold = 0;
      if (held > 0 && !k.airborne) useItem(race, index, false);
    }
    k.prevItem = press;
  }
  if (k.airborne) {
    // Tall open slides catch a falling kart and put it back where it fell (RouteDef.respawnAtFall).
    if (k.fell && k.route !== 0) {
      const r = routeById(track, k.route),
        c = r?.respawnAtFall;
      // Low over the main road (respawnAtFall.landWithin), the kart just drops onto it, in the flight code below.
      if (r && c && !lowOverRoad(track, r, c.landWithin, k)) {
        // Ballistic until caught: nothing below a tall slide may stop the fall first.
        pos.x += vel.x * dt;
        pos.z += vel.z * dt;
        k.verticalSpeed -= jumpGravity() * dt;
        pos.y += k.verticalSpeed * dt;
        if (pos.y < r.sample(k.progress, 0).y - c.catchDepth)
          respawnKart(race, index, r, {
            progress: Math.max(r.start + 1e-6, k.progress - c.backoff / track.length),
            lateral: 0,
          });
        else k.progress = r.nearest(pos.x, pos.z, k.progress).progress;
        return;
      }
    }
    // advanceFlight calls this before it applies the vertical step, so pos.y is
    // still the height the kart arrived from (above a deck it is about to land on).
    const flight = advanceFlight(
      pos,
      vel,
      k.verticalSpeed,
      dt,
      (x, z) => airGroundHeight(track, pos.y, x, z, k.progress, race.tick, wakeClock(race)),
      k.bouncedOnce,
    );
    k.verticalSpeed = flight.verticalSpeed;
    k.speed = Exact.hypot(vel.x, vel.z);
    if (flight.firstImpactSpeed > 0) {
      k.bouncedOnce = true;
      emit(race, 'landing', index, Math.min(1.15, flight.firstImpactSpeed / (10 * S)));
    }
    if (flight.landed) {
      k.airborne = false;
      const from = k.route;
      k.route = routeUnder(track, pos.x, pos.y, pos.z, k.progress);
      k.onRamp = rampAt(track, pos.x, pos.z, k.route)?.index ?? null;
      if (k.fell) {
        k.fell = false;
        // Fell off a deck and landed on the ground below it. A clean drop onto the
        // road (inside its edges, not ahead of where the kart left the deck) keeps
        // racing; anything else goes back to the deck.
        const origin = routeById(track, from);
        if (origin?.respawnAtFall) {
          // Off the low top of a slide onto the road under it: racing on, if it really came down on that road.
          const landed = origin.respawnAtFall.landWithin !== undefined && k.route === 0 && settleOnMainRoad(track, k);
          if (k.route !== from && !k.finished && !landed)
            respawnKart(race, index, origin, {
              progress: Math.max(origin.start + 1e-6, k.progress - origin.respawnAtFall.backoff / track.length),
              lateral: 0,
            });
        } else if (
          origin &&
          k.route === 0 &&
          !k.finished &&
          !(origin.safeDrop ? settleOnMainRoad(track, k) : cleanDrop(track, k))
        )
          respawnKart(race, index, origin);
      }
    }
  } else {
    const geo = geometryFor(track, k.route);
    const loc = geo.nearest(pos.x, pos.z, k.progress);
    // Riding the curb (red/white strip at the road edge) costs 15% top speed.
    // Touching a wall counts as riding the strip too (2026-11-06), so grinding a wall is never free.
    const onCurb = loc.distance > geo.halfWidthAt(loc.progress) - CURB_ZONE || (k.wallTouch ?? 0) > 0;
    // Spills, dust and the like: a patch of road can change grip and top speed.
    const zone = track.surfaceZones
      ? surfaceZoneAt(track, k.route, loc.progress, loc.lateral, race.tick, wakeClock(race))
      : null;
    const zoneGrip = zone?.gripFactor ?? 1;
    if (zone && zoneGrip < 1 && k.speed > slickEventSpeed()) emit(race, 'slick', index, 1 - zoneGrip);
    if (zone?.stickSeconds && k.stuck <= 0 && !k.finished) {
      k.stuck = zone.stickSeconds;
      emit(race, 'stuck', index, 0);
    } // intensity 0 = sticky surface (no urchin on the kart)
    const drag = 1.3 * S * S + k.speed * k.speed * 0.0013;
    // Slope physics (opt-in): downhill along the kart's heading speeds it up and raises its cap; uphill the reverse.
    let downhill = 0;
    if (track.slope && k.onRamp === null) {
      const dp = SLOPE_SPAN_M / track.length;
      const grade = (geo.sample(loc.progress + dp, 0).y - geo.sample(loc.progress - dp, 0).y) / (2 * SLOPE_SPAN_M);
      downhill = -grade * Exact.cos(k.yaw - geo.heading(loc.progress));
    }
    const slopeCap = track.slope ? clamp(1 + track.slope.capGain * downhill, SLOPE_CAP_MIN, SLOPE_CAP_MAX) : 1;
    // Whirlpool: how deep in the kart is (0 = out or at the rim, 1 = dead centre), and the pull on it this tick.
    let whirl = 0,
      pullX = 0,
      pullZ = 0;
    if (race.items && k.fx & FX_WHIRL)
      for (const d of race.drops) {
        if (d.kind !== ITEM_WHIRLPOOL || !dropCanCatch(race, d, index)) continue;
        const dx = d.x - pos.x,
          dz = d.z - pos.z,
          dist = Exact.hypot(dx, dz),
          radius = dropRadius(d, IT);
        if (dist > radius || Math.abs(d.y - pos.y) > ITEM_LEVEL_GAP) continue;
        whirl = Math.max(whirl, 1 - dist / radius);
        if (dist < 0.05) continue;
        const pull = IT.whirlPull * (1 - (0.5 * dist) / radius) * Math.min(1, dist / 1.5) * dt;
        pullX += (dx / dist) * pull;
        pullZ += (dz / dist) * pull;
      }
    // Items: a Tow Hook line raises the hooker's cap and lowers its target's; Backwash and a Whirlpool lower it.
    const itemCap = race.items
      ? (k.tow > 0 ? IT.towPullCap : 1) *
        (k.fx & FX_TOWED ? IT.towDragCap : 1) *
        (k.fx & FX_IN_WASH ? IT.washCap : 1) *
        (k.fx & FX_WHIRL ? IT.whirlRimCap + (IT.whirlCap - IT.whirlRimCap) * whirl : 1)
      : 1;
    // Cup CPUs: a little more top speed and pull (cpuSpeedEdge). 1 in every other race.
    const edge = race.cpuSkill ? cpuSpeedEdge(race, index) : 1;
    const burr =
      (k.stuck > 0 ? STUCK_SPEED_FACTOR : 1) *
      (onCurb ? CURB_SPEED_FACTOR : 1) *
      (zone?.speedFactor ?? 1) *
      slopeCap *
      itemCap *
      edge;
    const cap = (k.boost > 0 ? 34 + 10 * k.boostPower : 34) * S * statFactor('topSpeed', stats.topSpeed) * burr;
    // No engine thrust above the cap: otherwise thrust (~9 m/s^2 at 42 m/s)
    // out-pulls the 8 m/s^2 overspeed bleed and one boost lasts forever.
    const engine =
      controls.throttle && !controls.brake && k.speed < cap
        ? 46 * S * S * statFactor('acceleration', stats.acceleration) * edge * Math.max(0.28, 1 - k.speed / (48 * S))
        : 0;
    const braking = k.finished ? COOLDOWN_BRAKE : controls.brake ? 38 * S * S * statFactor('brake', stats.brake) : 0;
    k.speed = Math.max(0, k.speed + (engine > 0 ? (engine - drag) * ACCEL_STRETCH - braking : -drag - braking) * dt);
    if (k.speed > cap)
      k.speed = Math.max(
        cap,
        k.speed - (k.stuck > 0 ? stuckBleed() : whirl > 0 ? IT.whirlBleed : (zone?.overspeedBleed ?? 8) * S * S) * dt,
      );
    // Tow Hook: the line pulls the kart toward its raised cap whether or not it is on the gas.
    if (k.tow > 0 && k.speed < cap) k.speed = Math.min(cap, k.speed + IT.towPullAccel * dt);
    if (k.boost > 0 && controls.throttle)
      k.speed = Math.max(
        k.speed,
        Math.min(
          (34 + 6 * k.boostPower) * S * statFactor('topSpeed', stats.topSpeed) * burr,
          k.speed + 29 * S * S * dt,
        ),
      );
    // (A finished kart is braking to a stop: a slope neither speeds it up nor rolls it back.)
    if (downhill !== 0 && track.slope && !k.finished)
      k.speed = Math.max(0, Math.min(Math.max(k.speed, cap), k.speed + track.slope.gravity * downhill * dt));
    if (k.finished) {
      // Pull up behind a finished kart in the way; then park for good.
      k.speed = Math.min(k.speed, queueSpeed(race, index));
      if (k.speed <= parkSpeed()) {
        k.speed = 0;
        k.steer = 0;
        vel.x = 0;
        vel.z = 0;
        knock.x = 0;
        knock.z = 0;
        k.boost = 0;
        k.charge = 0;
        return;
      }
    }
    const desired = geo.heading(loc.progress);
    const error = Exact.atan2(Exact.sin(desired - k.yaw), Exact.cos(desired - k.yaw));
    // Road-following assist: guides a kart whose driver lets go, but yields while steering.
    k.yaw +=
      clamp(error, -0.35, 0.35) *
      dt *
      (controls.drift ? 0.95 : 1.5) *
      S *
      (1 - HANDLING.assistYield * Math.abs(k.steer));
    // Yaw rate from the applied lock, capped by lateral grip so steering softens at speed.
    const yawRate = fullLockYawRate(k.speed, stats.steering, controls.drift);
    k.yaw -= k.steer * dt * yawRate;
    if (controls.drift && Math.abs(controls.steer) > 0.3 && k.speed > 11 * S)
      k.charge = Math.min(k.charge + dt * statFactor('drift', stats.drift), 2.5);
    if (controls.drift && k.speed > 13 * S && Math.abs(controls.steer) > 0.25) emit(race, 'drift', index);
    if (!controls.drift && k.charge > 0) {
      if (k.charge > DRIFT_BOOST_THRESHOLD && !(k.fx & FX_JAMMED)) {
        if (k.boost <= 0) k.boostPower = DRIFT_BOOST_POWER; // a stronger boost already running keeps its power
        k.boost = Math.max(k.boost, Math.min(0.95, k.charge * 0.425)); // half the original 1.9 s cap / .85 rate (2026-10-24)
        emit(race, 'driftBoost', index, k.charge);
      }
      k.charge = 0;
    }
    const fx = Exact.sin(k.yaw) * k.speed,
      fz = Exact.cos(k.yaw) * k.speed;
    const grip = (controls.drift ? 1.65 * statFactor('drift', stats.drift) : 5.3) * S * zoneGrip;
    const blend = 1 - Exact.exp(-grip * dt);
    vel.x += (fx - vel.x) * blend;
    vel.z += (fz - vel.z) * blend;
    vel.y = 0;
    // Tyre scrub: sideways slip while gripping costs a little speed (not while drifting).
    if (!controls.drift) {
      const slip = Math.abs(vel.x * Exact.cos(k.yaw) - vel.z * Exact.sin(k.yaw));
      k.speed = Math.max(0, k.speed - HANDLING.scrub * S * slip * dt);
    }
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    pos.x += knock.x * dt;
    pos.z += knock.z * dt;
    // Whirlpool: the water drags the kart toward its centre.
    pos.x += pullX;
    pos.z += pullZ;
    // Moving surfaces (conveyor, flume current) carry the kart along the road on top of its own speed.
    const flow = zoneFlow(race, zone);
    if (flow !== 0) {
      const h = geo.heading(loc.progress);
      pos.x += Exact.sin(h) * flow * dt;
      pos.z += Exact.cos(h) * flow * dt;
    }
    const decay = Exact.exp(-4.2 * S * WEIGHT_RECOVERY[weightOf(k.kartId)] * dt);
    knock.x *= decay;
    knock.z *= decay;
    const ground = groundHeight(track, geo, k.route, pos.x, pos.z, loc.progress, race.tick, wakeClock(race));
    const surface = ground.ramp;
    const previousRamp: RampDef | null = k.onRamp === null ? null : (track.ramps[k.onRamp] ?? null);
    if (previousRamp !== null && surface === null && shouldLaunch(previousRamp, pos, vel)) {
      // Fold any prior bump impulse into launch velocity just once.
      vel.x += knock.x;
      vel.z += knock.z;
      knock.x = 0;
      knock.z = 0;
      k.speed = Exact.hypot(vel.x, vel.z);
      // (off the lip at the lip's height: never snapped down to whatever lies below it past the lip)
      pos.y = Math.max(pos.y, ground.base + previousRamp.rise);
      const run = Exact.hypot(previousRamp.endX - previousRamp.startX, previousRamp.endZ - previousRamp.startZ);
      k.verticalSpeed = Math.max(4.6 * S, (Exact.hypot(vel.x, vel.z) * previousRamp.rise) / run);
      k.airborne = true;
      k.bouncedOnce = false;
      k.onRamp = null;
    } else if (surface !== null) {
      pos.y = ground.base + surface.height;
      k.onRamp = surface.index;
    } else if (
      (k.onRamp !== null && pos.y > ground.base + RAMP_FALL_HEIGHT) ||
      pos.y > ground.base + DROP_FALL_HEIGHT
    ) {
      // Driving sideways off a raised surface (or over a ledge) is a real fall.
      vel.x += knock.x;
      vel.z += knock.z;
      knock.x = 0;
      knock.z = 0;
      k.speed = Exact.hypot(vel.x, vel.z);
      k.airborne = true;
      k.verticalSpeed = 0;
      k.bouncedOnce = false;
      k.onRamp = null;
    } else {
      pos.y = ground.base;
      k.onRamp = null;
    }
    if (!k.airborne) {
      collideWorld(race, index);
      // Anti-wedge: a kart pinned in a notch (e.g. between two kelp stalks) for
      // UNPIN_SECONDS is nudged to the nearest clear spot and pointed down the road.
      const moved = Exact.hypot(pos.x - startX, pos.z - startZ);
      if (k.speed > 4 * S && moved < 0.25 * k.speed * dt && !k.finished) k.pinned += dt;
      else k.pinned = Math.max(0, k.pinned - 2 * dt);
      if (k.pinned >= UNPIN_SECONDS) unpin(race, index);
    }
    if (!k.airborne && k.route !== 0) {
      // Elevated routes have open edges: drive off the side (or back off the front) and you fall.
      const r = routeById(track, k.route);
      if (r && r.elevated) {
        const edge = r.nearest(pos.x, pos.z, k.progress);
        if (edge.distance > r.halfWidthAt(edge.progress) + (r.edgeMargin ?? 0.6) || edge.progress < r.start - 1e-9) {
          beginFall(k);
          k.fell = true;
          emit(race, 'fall', index, 1);
        }
      }
    }
  }
  k.boost = Math.max(0, k.boost - dt);
  if (k.boost <= 0) k.boostPower = 1;
  if (k.boost > 0 && k.speed > 12 * S) emit(race, 'boost', index);
  const next = geometryFor(track, k.route).nearest(pos.x, pos.z, k.progress);
  if (k.finished) {
    k.progress = next.progress;
    return;
  }
  const delta = progressDelta(next.progress, k.progress);
  // Forward progress only counts near the road, so a cut cannot gain distance.
  // Backward progress always counts on a small jump, so driving back off-road
  // cannot ratchet the total up by re-driving the same stretch.
  if (
    Math.abs(delta) * track.length < MAX_PROGRESS_STEP_M &&
    (delta < 0 || next.distance < track.halfWidthAt(next.progress) + PROGRESS_EDGE_MARGIN)
  )
    k.total += delta;
  // Item pickups: a kart that holds nothing and drives forward across a row takes the pickup it is closest to
  // (pickupSlotFor: no gaps between them). The pickup is then gone for everyone until it comes back. A kart already
  // holding an item drives through and leaves it. A kart in the air only counts while it is low enough to pass
  // through the pickup (a hop, a bounce on landing), not flying over it.
  if (race.items && track.itemRows && k.item === ITEM_NONE && !(k.bubbled > 0)) {
    for (let row = 0; row < track.itemRows.length; row++) {
      const def = track.itemRows[row];
      if ((def.route ?? 0) !== k.route) continue;
      const before = progressDelta(def.progress, k.progress),
        after = progressDelta(next.progress, def.progress);
      if (!(before > 0 && after >= 0 && (before + after) * track.length < MAX_PROGRESS_STEP_M)) continue;
      const geo = geometryFor(track, k.route);
      if (k.airborne && pos.y - geo.sample(next.progress, next.lateral).y > PICKUP_FLY_HEIGHT) continue;
      const lats = pickupLaterals(geo.halfWidthAt(def.progress));
      const best = pickupSlotFor(lats, next.lateral, (slot) => race.pickups[row][slot].back <= 0);
      if (best < 0) continue;
      // It gives the item it is showing right now; a kart in the back half of the field takes it in gold.
      k.item = pickupItemAt(race.itemSeed, row, best, race.tick);
      k.gold = takesGold(race, index) ? 1 : 0;
      race.pickups[row][best].back = race.tick + Math.round(PICKUP_RESPAWN_SECONDS * TICK_RATE);
      emit(race, 'itemPickup', index, k.item | (k.gold ? ITEM_FLAG_GOLD : 0));
      break;
    }
  }
  k.progress = next.progress;
  if (!k.airborne) updateRoute(track, k);
  // Pads work on the road but cannot accelerate a kart already flying.
  if (!k.airborne) {
    for (let pi = 0; pi < track.boostPads.length; pi++) {
      const pad = track.boostPads[pi];
      // Items: a jammed kart gets nothing from a pad.
      if (race.items && (k.fx & FX_JAMMED) !== 0) continue;
      if (
        (pad.route ?? 0) === k.route &&
        k.padCooldown <= 0 &&
        padContainsProgress(pad, next.progress) &&
        next.lateral > pad.lateralMin &&
        next.lateral < pad.lateralMax
      ) {
        k.boost = pad.boostSeconds ?? PAD_BOOST_SECONDS;
        k.boostPower = 1;
        k.padCooldown = pad.cooldownSeconds ?? PAD_COOLDOWN_SECONDS;
        emit(race, 'padBoost', index);
      }
    }
  }
  // Checkpoints: the next gate's accumulated-progress threshold.
  const gates = track.checkpoints ?? DEFAULT_CHECKPOINTS,
    n = gates.length;
  for (;;) {
    const lap = Math.floor(k.checkpoint / n),
      threshold = lap + gates[k.checkpoint % n];
    if (k.total < threshold) break;
    k.checkpoint++;
  }
  // Never credit progress more than one gate beyond the last gate passed.
  {
    const lap = Math.floor(k.checkpoint / n),
      next = lap + gates[k.checkpoint % n];
    if (k.total > next) k.total = next;
  }
  if (!k.finished && k.total >= race.laps && k.checkpoint >= race.laps * n) {
    k.finished = true;
    k.finishTick = race.tick;
    k.finishPlace = ++race.finishCount;
    // Cool-down lap: a finished CPU stays on the main road (no stale fork plan).
    k.plan = 0;
  }
}

/** True when a kart has just left a ramp's lip moving fast along the ramp. */
function shouldLaunch(r: RampDef, pos: Vec3, vel: Vec3): boolean {
  const ax = r.endX - r.startX,
    az = r.endZ - r.startZ,
    len = Exact.hypot(ax, az);
  const ux = ax / len,
    uz = az / len;
  const past = (pos.x - r.endX) * ux + (pos.z - r.endZ) * uz;
  const along = vel.x * ux + vel.z * uz;
  const lateral = Math.abs((pos.x - r.startX) * uz - (pos.z - r.startZ) * ux);
  return past > 0 && along > 6 * S && lateral < r.width * 0.5 + 0.2;
}

/**
 * A hazard coming down right on top of kart `index` (HazardDef.squashAt) squashes it flat: it stops dead and is out
 * of play for the hazard's squashSeconds. A Bubble Shield pops instead. True when the kart was squashed.
 */
function squashedBy(race: RaceState, index: number): boolean {
  const track = race.track,
    k = race.karts[index],
    wake = wakeClock(race);
  if (k.finished) return false;
  for (const hz of track.hazards) {
    if (!hz.squashAt || (hz.route ?? 0) !== k.route || (hz.wakes && wake < 0)) continue;
    const t = hz.wakes ? wake : race.tick;
    if (!hz.squashAt(t)) continue;
    const p = hz.positionAt(t);
    if (!sameLevel(p, k.pos.y) || Exact.hypot(k.pos.x - p.x, k.pos.z - p.z) >= hz.radius) continue;
    if (k.shield > 0 || k.guard > 0) {
      defends(race, index, ITEM_NONE);
      return false;
    }
    squash(race, index, hz.squashSeconds ?? RESPAWN_SECONDS);
    return true;
  }
  return false;
}
function squash(race: RaceState, index: number, seconds: number) {
  const k = race.karts[index];
  k.squashed = seconds;
  k.speed = 0;
  k.vel.x = 0;
  k.vel.z = 0;
  k.knock.x = 0;
  k.knock.z = 0;
  k.boost = 0;
  k.boostPower = 1;
  k.charge = 0;
  k.steer = 0;
  emit(race, 'squash', index, seconds);
}

function resolveWorldContact(k: KartState, nx: number, nz: number, slowFactor: number) {
  const inward = k.vel.x * nx + k.vel.z * nz;
  if (inward < 0) {
    k.vel.x -= nx * inward * 1.12;
    k.vel.z -= nz * inward * 1.12;
  }
  const kickInward = k.knock.x * nx + k.knock.z * nz;
  if (kickInward < 0) {
    k.knock.x -= nx * kickInward * 1.12;
    k.knock.z -= nz * kickInward * 1.12;
  }
  if (k.contactCooldown <= 0) {
    k.speed *= slowFactor;
    k.contactCooldown = 0.4;
  }
}

function collideCircle(
  race: RaceState,
  index: number,
  cx: number,
  cz: number,
  radius: number,
  slowFactor: number,
  stickSeconds = 0,
) {
  const k = race.karts[index],
    p = k.pos;
  const dx = p.x - cx,
    dz = p.z - cz,
    d = Exact.hypot(dx, dz),
    min = KART_RADIUS + radius;
  if (d < min) {
    const nx = d > 0.001 ? dx / d : 1,
      nz = d > 0.001 ? dz / d : 0;
    p.x = cx + nx * min;
    p.z = cz + nz * min;
    if (k.contactCooldown <= 0) emit(race, 'impact', index, 0.68);
    if (stickSeconds > 0 && k.stuck <= 0 && !k.finished) {
      k.stuck = stickSeconds;
      emit(race, 'stuck', index, 1);
    }
    resolveWorldContact(k, nx, nz, slowFactor * HIT_EXTRA_SLOW);
  }
}

function collideWall(race: RaceState, index: number) {
  const k = race.karts[index],
    p = k.pos;
  const geo = geometryFor(race.track, k.route);
  const loc = geo.nearest(p.x, p.z, k.progress);
  const c = geo.sample(loc.progress, 0);
  const rail = geo.guardrailAt(loc.progress);
  const dx = p.x - c.x,
    dz = p.z - c.z,
    d = Exact.hypot(dx, dz);
  // Signed lateral (+ = driver's left) so a rail that sits across the centreline (a wall along a
  // slide edge, say) still holds the kart on its own side instead of flinging it across the road.
  const sgn = loc.lateral >= 0 ? 1 : -1,
    lat = sgn * d;
  const hi = rail.max - KART_RADIUS,
    lo = rail.min + KART_RADIUS;
  if (lat > hi || lat < lo) {
    const target = lat > hi ? hi : lo,
      ux = (dx / (d || 1)) * sgn,
      uz = (dz / (d || 1)) * sgn;
    p.x = c.x + ux * target;
    p.z = c.z + uz * target;
    // Outward = left when over the left rail, right when over the right rail.
    const o = lat > hi ? 1 : -1;
    if ((k.wallTouch ?? 0) <= WALL_TOUCH_HOLD - WALL_SCRAPE_EVENT && k.speed > 2)
      emit(race, 'scrape', index, Math.min(1, k.speed / 30));
    k.wallTouch = WALL_TOUCH_HOLD;
    resolveWorldContact(k, -ux * o, -uz * o, WALL_SLOW);
  }
}

/** Move a wedged kart to the nearest lateral spot clear of obstacles and hazards, facing down the road. */
function unpin(race: RaceState, index: number) {
  const track = race.track,
    k = race.karts[index];
  // Works on whichever road the kart is on (the High Road deck included).
  const geo = geometryFor(track, k.route);
  const loc = geo.nearest(k.pos.x, k.pos.z, k.progress);
  const bands: [number, number][] = [];
  const add = (x: number, z: number, r: number) => {
    const n = geo.nearest(x, z, loc.progress);
    if (Math.abs(progressDelta(n.progress, loc.progress)) * geo.length > r + KART_RADIUS + 2) return;
    bands.push([n.lateral - r - KART_RADIUS - 0.3, n.lateral + r + KART_RADIUS + 0.3]);
  };
  for (const o of track.obstacles) if ((o.route ?? 0) === k.route) add(o.x, o.z, o.radius);
  for (const h of hazardPositions(track, race.tick, wakeClock(race)))
    if ((h.hazard.route ?? 0) === k.route && sameLevel(h, k.pos.y)) add(h.x, h.z, h.hazard.radius);
  const lim = Math.max(0, geo.halfWidthAt(loc.progress) - KART_RADIUS - CURB_ZONE);
  const free = (x: number) => Math.abs(x) <= lim && !bands.some((b) => x > b[0] && x < b[1]);
  let best = loc.lateral;
  if (!free(best)) {
    const cands = [...bands.flatMap((b) => [b[0] - 0.01, b[1] + 0.01]), -lim, lim, 0].filter(free);
    cands.sort((a, b) => Math.abs(a - loc.lateral) - Math.abs(b - loc.lateral));
    if (cands.length) best = cands[0];
  }
  const p = geo.sample(loc.progress, best);
  k.pos.x = p.x;
  k.pos.z = p.z;
  k.yaw = geo.heading(loc.progress);
  k.speed *= 0.5;
  k.vel.x = Exact.sin(k.yaw) * k.speed;
  k.vel.z = Exact.cos(k.yaw) * k.speed;
  k.knock.x = 0;
  k.knock.z = 0;
  k.pinned = 0;
}

function collideWorld(race: RaceState, index: number) {
  const track = race.track,
    route = race.karts[index].route;
  for (const o of track.obstacles) {
    if ((o.route ?? 0) !== route) continue;
    collideCircle(race, index, o.x, o.z, o.radius, o.slowFactor ?? OBSTACLE_SLOW);
  }
  // Phase Shift: a ghost kart passes through moving hazards (never through walls or fixed obstacles).
  const kart = race.karts[index];
  if (!(kart.phase > 0) && squashedBy(race, index)) return;
  if (!(kart.phase > 0))
    for (const h of hazardPositions(track, race.tick, wakeClock(race))) {
      if ((h.hazard.route ?? 0) !== route || !sameLevel(h, kart.pos.y)) continue;
      // Bubble Shield: the first moving hazard the kart touches pops it, and the kart drives on through.
      if (kart.shield > 0 || kart.guard > 0) {
        if (Exact.hypot(kart.pos.x - h.x, kart.pos.z - h.z) >= KART_RADIUS + h.hazard.radius) continue;
        defends(race, index, ITEM_NONE);
        continue;
      }
      collideCircle(
        race,
        index,
        h.x,
        h.z,
        h.hazard.radius,
        h.hazard.slowFactor ?? OBSTACLE_SLOW,
        h.hazard.stickSeconds ?? 0,
      );
    }
  collideWall(race, index);
}

function clampLength(v: Vec3, max: number) {
  // Same arithmetic as THREE.Vector3.clampLength(0,max).
  const l = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  const s = Math.max(0, Math.min(max, l)) / (l || 1);
  v.x *= s;
  v.y *= s;
  v.z *= s;
}

/**
 * Two finished karts are solid to each other: the one behind is stopped where they touch, and the one in front
 * is not moved. Two parked karts stay put even a rounding error closer than touching (2026-11-23). Returns true
 * when it moved a kart.
 */
function separateFinished(race: RaceState, i: number, j: number): boolean {
  const a = race.karts[i],
    b = race.karts[j],
    pa = a.pos,
    pb = b.pos;
  const d = Exact.hypot(pa.x - pb.x, pa.z - pb.z),
    min = 2 * KART_RADIUS;
  if (d >= min || (isParked(a) && isParked(b))) return false;
  const aBehind = isParked(b) || (!isParked(a) && gapAhead(race, a, b) >= 0);
  const rear = aBehind ? a : b,
    front = aBehind ? b : a,
    ri = aBehind ? i : j;
  const nx = d > 0.001 ? (rear.pos.x - front.pos.x) / d : -Exact.sin(front.yaw),
    nz = d > 0.001 ? (rear.pos.z - front.pos.z) / d : -Exact.cos(front.yaw);
  rear.pos.x += nx * (min - d);
  rear.pos.z += nz * (min - d);
  const closing = rear.speed - front.speed;
  if (closing > 0) {
    if (closing > 1.5 * S) emit(race, 'impact', ri, Math.min(0.6, closing / (20 * S)));
    rear.speed = front.speed;
    rear.vel.x = front.vel.x;
    rear.vel.z = front.vel.z;
  }
  rear.knock.x = 0;
  rear.knock.z = 0;
  collideWorld(race, ri);
  return true;
}

const WEIGHT_MASS: Readonly<Record<WeightClass, number>> = { small: 0.8, mid: 1, large: 1.3 };
const WEIGHT_RECOVERY: Readonly<Record<WeightClass, number>> = { small: 1.25, mid: 1, large: 0.85 };
function collideKarts(race: RaceState) {
  const karts = race.karts;
  // Every pair is checked equally: CPU vs CPU as well as CPU vs human.
  for (let i = 0; i < karts.length; i++)
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i],
        b = karts[j],
        pa = a.pos,
        pb = b.pos;
      if (a.airborne || b.airborne) continue; // Ground bumper collisions only.
      // Karts held at a respawn point or squashed flat are ghosts, and a kart on a deck cannot bump
      // one on the road beneath it (routes cross in plan view at different heights).
      if (sidelined(a) || sidelined(b)) continue;
      if (a.route !== b.route && Math.abs(pa.y - pb.y) > ROUTE_COLLIDE_HEIGHT) continue;
      // Finished karts are ghosts to karts still racing: a kart past the line must not block (or be shoved by)
      // them. Two finished karts are solid to each other: the one behind is stopped where they touch, and the
      // one in front is not moved.
      if (a.finished && b.finished) {
        separateFinished(race, i, j);
        continue;
      }
      if (a.finished || b.finished) continue;
      // Phase Shift: a ghost kart passes through other karts.
      if (a.phase > 0 || b.phase > 0) continue;
      const dx = pa.x - pb.x,
        dz = pa.z - pb.z,
        d = Exact.hypot(dx, dz),
        min = 2 * KART_RADIUS;
      if (d >= min) continue;
      const nx = d > 0.001 ? dx / d : 1,
        nz = d > 0.001 ? dz / d : 0,
        overlap = min - d;
      // Weight classes: the lighter kart gives way. Equal weights split everything evenly, as before weights.
      const ma = WEIGHT_MASS[weightOf(a.kartId)],
        mb = WEIGHT_MASS[weightOf(b.kartId)],
        sa = mb / (ma + mb),
        sb = ma / (ma + mb);
      pa.x += nx * overlap * sa;
      pa.z += nz * overlap * sa;
      pb.x -= nx * overlap * sb;
      pb.z -= nz * overlap * sb;
      if (a.contactCooldown <= 0 && b.contactCooldown <= 0) {
        const rx = a.vel.x + a.knock.x - b.vel.x - b.knock.x;
        const rz = a.vel.z + a.knock.z - b.vel.z - b.knock.z;
        const closing = Math.max(0, -(rx * nx + rz * nz));
        const impulse = Math.min(17 * S, 5.2 * S + closing * 0.76);
        const ka = impulse * 0.66 * 2 * sa,
          kb = impulse * 0.72 * 2 * sb;
        a.knock.x += nx * ka;
        a.knock.z += nz * ka;
        b.knock.x -= nx * kb;
        b.knock.z -= nz * kb;
        clampLength(a.knock, 17 * S);
        clampLength(b.knock, 17 * S);
        a.speed *= 0.995;
        b.speed *= 0.995;
        a.contactCooldown = 0.26;
        b.contactCooldown = 0.26;
        emit(race, 'impact', i, 0.6);
        emit(race, 'bump', i, j);
        emit(race, 'bump', j, i);
      }
      collideWorld(race, i);
      collideWorld(race, j);
    }
  // A queue of finished karts: separating one pair can push a kart back into the next, so settle them again.
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let i = 0; i < karts.length; i++)
      for (let j = i + 1; j < karts.length; j++) {
        const a = karts[i],
          b = karts[j];
        if (!a.finished || !b.finished || a.airborne || b.airborne || a.respawn > 0 || b.respawn > 0) continue;
        if (a.route !== b.route && Math.abs(a.pos.y - b.pos.y) > ROUTE_COLLIDE_HEIGHT) continue;
        moved = separateFinished(race, i, j) || moved;
      }
    if (!moved) break;
  }
}

// -------------------------------------------------------------------- items
// Rules:; numbers: items.ts. None of this runs with items off.

/** Karts within this height of each other are on the same level (stacked roads, like hazards). */
const ITEM_LEVEL_GAP = HAZARD_LEVEL_GAP;

/** The item a pickup shows on a tick (default: now). */
export function pickupShows(race: RaceState, row: number, slot: number, tick = race.tick): number {
  return pickupItemAt(race.itemSeed, row, slot, tick);
}

/** Catch-up without luck: would kart `index` take a gold item right now? (Back half of the field.) */
export function takesGold(race: RaceState, index: number): boolean {
  if (!race.items) return false;
  return racePosition(race, index) >= goldFromPosition(race.karts.length);
}

/** Give a kart an item boost. A jammed kart gets nothing. A stronger boost already running keeps its power. */
function itemBoost(k: KartState, seconds: number, power: number): boolean {
  if (k.fx & FX_JAMMED) return false;
  k.boostPower = k.boost > 0 ? Math.max(k.boostPower, power) : power;
  k.boost = Math.max(k.boost, seconds);
  return true;
}

/** Metres kart `b` is ahead of kart `a` along the road (negative = behind), shortest way round the lap. */
function gapAhead(race: RaceState, a: KartState, b: KartState): number {
  return progressDelta(b.progress, a.progress) * race.track.length;
}

function lateralOf(race: RaceState, k: KartState): number {
  return geometryFor(race.track, k.route).nearest(k.pos.x, k.pos.z, k.progress).lateral;
}

/**
 * Something is about to hit kart `index`: does the kart shrug it off? A ghost (Phase Shift) and a kart whose
 * shield has just popped are untouched. A Bubble Shield pops ('shieldPop', intensity = the item, 0 = a track
 * hazard) and then nothing can hit the kart for a moment.
 */
function defends(race: RaceState, index: number, item: number): boolean {
  const o = race.karts[index];
  if (o.phase > 0 || o.guard > 0) return true;
  if (!(o.shield > 0)) return false;
  if (o.vr & VR_SHIELD_DOUBLE) o.vr &= ~VR_SHIELD_DOUBLE;
  else o.shield = 0;
  o.guard = ITEM_TUNING.guardSeconds;
  emit(race, 'shieldPop', index, item);
  return true;
}

export function hitBy(k: KartState, fx = k.fx): number {
  if (k.bubbled > 0) return ITEM_BUBBLE_TRAP;
  if (k.inked > 0) return ITEM_SQUID_INK;
  if (fx & FX_TOWED) return ITEM_TOW_HOOK;
  if (fx & FX_IN_WASH) return ITEM_BACKWASH;
  if (fx & FX_JAMMED) return ITEM_JAMMER;
  if (fx & FX_WHIRL) return ITEM_WHIRLPOOL;
  return ITEM_NONE;
}
const freeFor = (k: KartState, item: number) => {
  const h = hitBy(k);
  return h === ITEM_NONE || h === item;
};

/** Steepest road the Backwash still follows (rise over run). */
const WASH_MAX_GRADE = 0.6;
/** True when kart `o` is in the water kart `w` throws behind it (`long`: the trail, else the burst). */
function inWashZone(race: RaceState, w: KartState, o: KartState, long: boolean): boolean {
  if (o === w || o.finished || sidelined(o) || o.airborne) return false;
  if (o.route !== w.route) return false;
  const IT = ITEM_TUNING;
  const behind = gapAhead(race, o, w);
  if (!(behind > 0 && behind <= (long ? IT.washLongLength : IT.washLength))) return false;
  // Same level of road. On a hill the kart behind is higher or lower by the road's grade, so the allowed gap
  // grows with the distance (2026-11-22: a flat 3 m let karts escape the far end of the water on steep slopes).
  if (Math.abs(o.pos.y - w.pos.y) > ITEM_LEVEL_GAP + WASH_MAX_GRADE * behind) return false;
  return Math.abs(lateralOf(race, o) - lateralOf(race, w)) <= (long ? IT.washLongHalfWidth : IT.washHalfWidth);
}
/** True when kart `o` is inside the Backwash kart `w` is running right now. */
function inWash(race: RaceState, w: KartState, o: KartState): boolean {
  return inWashZone(race, w, o, (w.vr & VR_WASH_LONG) !== 0);
}

/**
 * Can drop `d` catch kart `index` on this tick? Not before it has landed (`early` ticks of warning for CPU
 * drivers), not its owner straight after placing it, and never a kart that is flying, finished or respawning.
 */
function dropCanCatch(race: RaceState, d: DropState, index: number, early = 0): boolean {
  const o = race.karts[index];
  if (race.tick + early < d.live || race.tick >= d.until) return false;
  if (d.owner === index && race.tick < d.born + Math.round(ITEM_TUNING.dropOwnerImmune * TICK_RATE)) return false;
  return !o.finished && !sidelined(o) && !o.airborne;
}

/** End a Tow Hook line: with a slingshot when it ran its time or the hooker caught its target, without when it snapped. */
function endTow(race: RaceState, index: number, slingshot: boolean) {
  const k = race.karts[index];
  k.tow = 0;
  k.towTarget = -1;
  k.vr &= ~VR_TOW_LONG;
  if (slingshot) itemBoost(k, ITEM_TUNING.towSlingSeconds, DRIFT_BOOST_POWER);
  emit(race, 'towEnd', index, slingshot ? 1 : 0);
}

/** A Bubble Trap caught kart `index`: it floats (no control), slowed at once, and loses whatever it had running. */
function bubble(race: RaceState, index: number, gold: boolean) {
  const o = race.karts[index],
    IT = ITEM_TUNING;
  o.bubbled = IT.trapFloat * (gold ? IT.trapGoldFloatScale : 1);
  o.speed *= IT.trapSlow;
  o.vel.x *= IT.trapSlow;
  o.vel.z *= IT.trapSlow;
  o.boost = 0;
  o.boostPower = 1;
  o.charge = 0;
  o.hold = 0;
  if (o.tow > 0) endTow(race, index, false);
}

/**
 * Once per tick, before any kart moves: work out what every kart's running item and every drop on the road
 * is doing to the others (KartState.fx) from where everyone stood at the end of the last tick, pop bubbles
 * and snap broken tow lines. Karts are always visited in index order, so the result never depends on timing.
 */
function itemPrePass(race: RaceState) {
  const karts = race.karts,
    IT = ITEM_TUNING;
  // Pickups that were taken come back (showing whatever the beat says by then).
  for (const row of race.pickups)
    for (const pickup of row) if (pickup.back > 0 && race.tick >= pickup.back) pickup.back = 0;
  // Drops: gone when their time is up; a lobbed one lands.
  if (race.drops.some((d) => race.tick >= d.until)) race.drops = race.drops.filter((d) => race.tick < d.until);
  for (const d of race.drops) if (d.live > d.born && race.tick === d.live) emit(race, 'dropLand', d.owner, d.kind);
  const before = karts.map((k) => k.fx);
  // One item at a time: what has each kart as the tick starts. A kart a Tow Hook has just taken is held by it
  // already (its line bites in the loop below). The first item to land on a free kart this tick holds it.
  const held = karts.map((k, i) => hitBy(k, before[i]));
  for (const k of karts)
    if (k.tow > 0 && k.towTarget >= 0 && held[k.towTarget] === ITEM_NONE) held[k.towTarget] = ITEM_TOW_HOOK;
  const free = (oi: number, item: number) => held[oi] === ITEM_NONE || held[oi] === item;
  const land = (oi: number, item: number) => {
    if (held[oi] === ITEM_NONE) held[oi] = item;
  };
  for (const k of karts) k.fx = 0;
  // Jammer first, so a jammed kart's slingshot below is refused this very tick.
  for (const j of karts) {
    if (!(j.jam > 0) || sidelined(j) || j.finished) continue;
    const radius = j.vr & VR_JAM_WIDE ? IT.jamWideRadius : IT.jamRadius;
    for (let oi = 0; oi < karts.length; oi++) {
      const o = karts[oi];
      if (o === j || o.finished) continue;
      if (Math.abs(o.pos.y - j.pos.y) > ITEM_LEVEL_GAP) continue;
      if (Exact.hypot(o.pos.x - j.pos.x, o.pos.z - j.pos.z) > radius) continue;
      if (!free(oi, ITEM_JAMMER) || defends(race, oi, ITEM_JAMMER)) continue;
      o.fx |= FX_JAMMED;
      land(oi, ITEM_JAMMER);
      // Boosts already running are cut off.
      o.boost = 0;
      o.boostPower = 1;
    }
  }
  // Backwash.
  for (let wi = 0; wi < karts.length; wi++) {
    const w = karts[wi];
    if (!(w.wash > 0) || w.airborne || sidelined(w) || w.finished) continue;
    for (let oi = 0; oi < karts.length; oi++) {
      const o = karts[oi];
      if (!inWash(race, w, o) || !free(oi, ITEM_BACKWASH) || defends(race, oi, ITEM_BACKWASH)) continue;
      o.fx |= FX_IN_WASH;
      land(oi, ITEM_BACKWASH);
      // A Tow Hook attached to the washing kart snaps as soon as its owner is in the water.
      if (o.tow > 0 && o.towTarget === wi) endTow(race, oi, false);
    }
  }
  // Whirlpools.
  for (const d of race.drops) {
    if (d.kind !== ITEM_WHIRLPOOL) continue;
    const radius = dropRadius(d, IT);
    for (let oi = 0; oi < karts.length; oi++) {
      const o = karts[oi];
      if (!dropCanCatch(race, d, oi) || Math.abs(o.pos.y - d.y) > ITEM_LEVEL_GAP) continue;
      if (
        Exact.hypot(o.pos.x - d.x, o.pos.z - d.z) > radius ||
        !free(oi, ITEM_WHIRLPOOL) ||
        defends(race, oi, ITEM_WHIRLPOOL)
      )
        continue;
      o.fx |= FX_WHIRL;
      land(oi, ITEM_WHIRLPOOL);
    }
  }
  // Bubble Traps: the first kart to touch one is caught and the bubble is gone. A shield pops it; a ghost drives through.
  let popped = false;
  for (const d of race.drops) {
    if (d.kind !== ITEM_BUBBLE_TRAP) continue;
    const reach = KART_RADIUS + dropRadius(d, IT);
    for (let oi = 0; oi < karts.length; oi++) {
      const o = karts[oi];
      if (!dropCanCatch(race, d, oi) || o.bubbled > 0 || Math.abs(o.pos.y - d.y) > ITEM_LEVEL_GAP) continue;
      if (Exact.hypot(o.pos.x - d.x, o.pos.z - d.z) >= reach) continue;
      // Held by another item: it floats through and the bubble stays for the next kart.
      if (!free(oi, ITEM_BUBBLE_TRAP)) continue;
      const shielded = o.shield > 0 && !(o.phase > 0 || o.guard > 0);
      if (defends(race, oi, ITEM_BUBBLE_TRAP)) {
        if (!shielded) continue;
      } else {
        bubble(race, oi, d.gold === 1);
        land(oi, ITEM_BUBBLE_TRAP);
        emit(race, 'itemHit', oi, ITEM_BUBBLE_TRAP);
      }
      d.until = 0;
      popped = true;
      break;
    }
  }
  if (popped) race.drops = race.drops.filter((d) => d.until > 0);
  // Tow Hook lines.
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i];
    if (!(k.tow > 0)) continue;
    const t = karts[k.towTarget];
    if (!t || t.finished || sidelined(t) || k.finished || k.bubbled > 0) {
      endTow(race, i, false);
      continue;
    }
    const gap = gapAhead(race, k, t);
    if (gap > (k.vr & VR_TOW_LONG ? IT.towLongSnap : IT.towSnap) || Math.abs(t.pos.y - k.pos.y) > ITEM_LEVEL_GAP)
      endTow(race, i, false);
    else if (gap <= 0)
      endTow(race, i, true); // caught the target
    else if (!free(k.towTarget, ITEM_TOW_HOOK) || defends(race, k.towTarget, ITEM_TOW_HOOK)) endTow(race, i, false);
    else {
      t.fx |= FX_TOWED;
      land(k.towTarget, ITEM_TOW_HOOK);
    }
  }
  // 'itemHit' on the tick an effect first reaches a kart (for sounds, hit reactions and the race log).
  for (let i = 0; i < karts.length; i++) {
    const fresh = karts[i].fx & ~before[i];
    if (fresh & FX_TOWED) emit(race, 'itemHit', i, ITEM_TOW_HOOK);
    if (fresh & FX_IN_WASH) emit(race, 'itemHit', i, ITEM_BACKWASH);
    if (fresh & FX_JAMMED) emit(race, 'itemHit', i, ITEM_JAMMER);
    if (fresh & FX_WHIRL) emit(race, 'itemHit', i, ITEM_WHIRLPOOL);
  }
}

/** Count down a kart's own item timers (start of its step). */
function tickItemTimers(race: RaceState, index: number) {
  const k = race.karts[index],
    dt = DT;
  k.wash = Math.max(0, k.wash - dt);
  if (k.wash <= 0) k.vr &= ~VR_WASH_LONG;
  k.jam = Math.max(0, k.jam - dt);
  if (k.jam <= 0) k.vr &= ~VR_JAM_WIDE;
  k.phase = Math.max(0, k.phase - dt);
  k.shield = Math.max(0, k.shield - dt);
  if (k.shield <= 0) k.vr &= ~VR_SHIELD_DOUBLE;
  k.guard = Math.max(0, k.guard - dt);
  k.inked = Math.max(0, k.inked - dt);
  k.bubbled = Math.max(0, k.bubbled - dt);
  if (k.tow > 0) {
    k.tow = Math.max(0, k.tow - dt);
    if (k.tow <= 0) endTow(race, index, true);
  }
}

/** The Tow Hook's target: the nearest kart ahead within `range` on the same level, or -1. */
function towTargetFor(race: RaceState, index: number, range: number): number {
  const k = race.karts[index];
  let best = -1,
    bestGap = Infinity;
  for (let j = 0; j < race.karts.length; j++) {
    const o = race.karts[j];
    if (j === index || o.finished || sidelined(o) || o.phase > 0 || !freeFor(o, ITEM_TOW_HOOK)) continue;
    if (Math.abs(o.pos.y - k.pos.y) > ITEM_LEVEL_GAP) continue;
    const gap = gapAhead(race, k, o);
    if (gap > 0 && gap <= range && gap < bestGap) {
      best = j;
      bestGap = gap;
    }
  }
  return best;
}

/** Put a Bubble Trap or a Whirlpool on the road: dropped just behind the kart, or lobbed ahead of it (`lob`). */
function placeDrop(race: RaceState, index: number, kind: number, lob: boolean, gold: boolean) {
  const k = race.karts[index],
    track = race.track,
    IT = ITEM_TUNING;
  const geo = geometryFor(track, k.route),
    here = geo.nearest(k.pos.x, k.pos.z, k.progress);
  let progress = here.progress + (lob ? IT.lobAhead : -IT.dropBehind) / geo.length;
  const route = k.route !== 0 ? routeById(track, k.route) : undefined;
  // On a side route it stays on that route (a lob that would overshoot the merge lands just before it).
  if (route) progress = Math.min(route.end - 1e-6, Math.max(route.start + 1e-6, progress));
  else progress = wrap01(progress);
  const radius = dropRadius({ kind, gold: gold ? 1 : 0 }, IT);
  const room = Math.max(0, geo.halfWidthAt(progress) - Math.min(radius, 3) - 0.5);
  const p = geo.sample(progress, clamp(here.lateral, -room, room));
  const live = race.tick + (lob ? Math.round(IT.lobSeconds * TICK_RATE) : 0);
  const seconds = (kind === ITEM_WHIRLPOOL ? IT.whirlSeconds : IT.trapSeconds) * (gold ? GOLD_SCALE : 1);
  race.drops.push({
    kind,
    x: p.x,
    y: p.y,
    z: p.z,
    ox: lob ? k.pos.x : p.x,
    oy: lob ? k.pos.y : p.y,
    oz: lob ? k.pos.z : p.z,
    owner: index,
    born: race.tick,
    live,
    until: live + Math.round(seconds * TICK_RATE),
    gold: gold ? 1 : 0,
  });
  if (race.drops.length > MAX_DROPS) race.drops.shift();
}

/**
 * Use the item kart `index` holds: `hold` = the button was held (the item's second form). A gold item runs
 * longer or reaches further. Every item does something even when used badly.
 */
function useItem(race: RaceState, index: number, hold: boolean) {
  const k = race.karts[index],
    item = k.item,
    gold = k.gold === 1,
    IT = ITEM_TUNING;
  const G = gold ? GOLD_SCALE : 1;
  k.item = ITEM_NONE;
  k.gold = 0;
  emit(race, 'itemUse', index, item | (gold ? ITEM_FLAG_GOLD : 0) | (hold ? ITEM_FLAG_HOLD : 0));
  switch (item) {
    case ITEM_TOW_HOOK: {
      // Tap: the nearest kart ahead. Hold: the long line reaches further but lasts a shorter time.
      const target = towTargetFor(race, index, (hold ? IT.towLongRange : IT.towRange) * G);
      if (target >= 0 && !defends(race, target, ITEM_TOW_HOOK)) {
        k.tow = hold ? IT.towLongSeconds : IT.towSeconds;
        k.towTarget = target;
        if (hold || gold) k.vr |= VR_TOW_LONG;
        else k.vr &= ~VR_TOW_LONG;
      } else itemBoost(k, IT.towSlingSeconds, DRIFT_BOOST_POWER);
      break;
    }
    case ITEM_BACKWASH:
      // Tap: a short wide burst. Hold: a long narrow trail.
      k.wash = (hold ? IT.washLongSeconds : IT.washSeconds) * G;
      if (hold) k.vr |= VR_WASH_LONG;
      else k.vr &= ~VR_WASH_LONG;
      // Nobody behind: a short kick instead.
      if (!race.karts.some((o) => !(o.phase > 0) && inWash(race, k, o)))
        itemBoost(k, IT.washKickSeconds, DRIFT_BOOST_POWER);
      break;
    case ITEM_JAMMER:
      // Tap: karts close by, for longer. Hold: a wide pulse, for a shorter time.
      k.jam = (hold ? IT.jamWideSeconds : IT.jamSeconds) * G;
      if (hold) k.vr |= VR_JAM_WIDE;
      else k.vr &= ~VR_JAM_WIDE;
      break;
    case ITEM_PHASE_SHIFT:
      // Tap: a ghost. Hold: the dash, a shorter ghost with a boost.
      k.phase = (hold ? IT.phaseDashSeconds : IT.phaseSeconds) * G;
      if (hold) itemBoost(k, IT.phaseDashBoost * G, DRIFT_BOOST_POWER);
      break;
    case ITEM_BUBBLE_TRAP:
    case ITEM_WHIRLPOOL:
      // Tap: dropped behind. Hold: lobbed ahead.
      placeDrop(race, index, item, hold, gold);
      break;
    case ITEM_BUBBLE_SHIELD:
      if (!hold) {
        // Tap: the shield. Gold: it takes two hits.
        k.shield = IT.shieldSeconds * G;
        if (gold) k.vr |= VR_SHIELD_DOUBLE;
        else k.vr &= ~VR_SHIELD_DOUBLE;
        break;
      }
      // Hold: the burst. Karts close by are shoved away and lose a little speed; bubbles close by pop.
      for (let oi = 0; oi < race.karts.length; oi++) {
        const o = race.karts[oi];
        if (oi === index || o.finished || sidelined(o) || o.airborne || Math.abs(o.pos.y - k.pos.y) > ITEM_LEVEL_GAP)
          continue;
        const dx = o.pos.x - k.pos.x,
          dz = o.pos.z - k.pos.z,
          dist = Exact.hypot(dx, dz);
        if (dist > IT.burstRadius * G || defends(race, oi, ITEM_BUBBLE_SHIELD)) continue;
        const nx = dist > 0.001 ? dx / dist : Exact.sin(k.yaw),
          nz = dist > 0.001 ? dz / dist : Exact.cos(k.yaw);
        o.knock.x += nx * IT.burstKnock;
        o.knock.z += nz * IT.burstKnock;
        clampLength(o.knock, 17 * S);
        o.speed *= IT.burstSlow;
        emit(race, 'itemHit', oi, ITEM_BUBBLE_SHIELD);
      }
      race.drops = race.drops.filter(
        (d) =>
          d.kind !== ITEM_BUBBLE_TRAP ||
          Math.abs(d.y - k.pos.y) > ITEM_LEVEL_GAP ||
          Exact.hypot(d.x - k.pos.x, d.z - k.pos.z) > IT.burstRadius * G,
      );
      k.guard = Math.max(k.guard, IT.guardSeconds);
      break;
    case ITEM_SQUID_INK: {
      // Tap: every kart ahead within range. Hold: every kart behind. Nobody there: a short kick.
      let hit = 0;
      for (let oi = 0; oi < race.karts.length; oi++) {
        const o = race.karts[oi];
        if (oi === index || o.finished || sidelined(o)) continue;
        const gap = gapAhead(race, k, o);
        if (hold ? !(gap < 0 && -gap <= IT.inkBackRange * G) : !(gap > 0 && gap <= IT.inkRange * G)) continue;
        hit++;
        if (!freeFor(o, ITEM_SQUID_INK) || defends(race, oi, ITEM_SQUID_INK)) continue;
        o.inked = Math.max(o.inked, IT.inkSeconds * G);
        emit(race, 'itemHit', oi, ITEM_SQUID_INK);
      }
      if (!hit) itemBoost(k, IT.washKickSeconds, DRIFT_BOOST_POWER);
      break;
    }
  }
}

// ------------------------------------------------------------- CPU and items
// humans and other CPUs are treated the same. No randomness: every choice is a pure function of the race.

/** A CPU starts lining up for the pickup it wants this far before a row (m). */
const CPU_PICKUP_LOOKAHEAD = 110;
/** How fast a CPU can move across the road (m/s), and how close to a pickup's centre it must aim to take it (m). */
const CPU_SIDE_SPEED = 2.2,
  CPU_PICKUP_AIM_REACH = 2;
/** A pickup counts as spoken for when a kart ahead is within this far of its line (m). */
const CPU_PICKUP_CLAIM = 1.8;
/** A CPU about to reach the next row uses what it holds first, so its hands are free for a new item. */
const CPU_USE_BEFORE_ROW = 35;
/** A CPU fires the Tow Hook only at a kart at least this far ahead (m). */
const CPU_TOW_MIN_GAP = 8;
/** A CPU reacts to a hazard, a bubble or a whirlpool on its path when it is this close (m). */
const CPU_PATH_RANGE = 28;
/** A CPU drops a Bubble Trap or a Whirlpool for a kart this close behind (m), across no more than this much road. */
const CPU_DROP_BEHIND = 35,
  CPU_DROP_ASIDE = 4.5;
/** A CPU starts steering round a bubble or a whirlpool on the road from this far away (m). */
const CPU_DROP_SEEN = 80;

/** Items a Hard CPU wants, best first: the leader wants to defend, chasers want to catch up (two tastes, by kart index). */
function cpuItemOrder(race: RaceState, index: number): readonly number[] {
  if (racePosition(race, index) === 1)
    return [
      ITEM_BUBBLE_SHIELD,
      ITEM_BUBBLE_TRAP,
      ITEM_WHIRLPOOL,
      ITEM_BACKWASH,
      ITEM_PHASE_SHIFT,
      ITEM_SQUID_INK,
      ITEM_JAMMER,
      ITEM_TOW_HOOK,
    ];
  return index % 2 === 0
    ? [
        ITEM_TOW_HOOK,
        ITEM_SQUID_INK,
        ITEM_BUBBLE_TRAP,
        ITEM_JAMMER,
        ITEM_WHIRLPOOL,
        ITEM_PHASE_SHIFT,
        ITEM_BUBBLE_SHIELD,
        ITEM_BACKWASH,
      ]
    : [
        ITEM_SQUID_INK,
        ITEM_JAMMER,
        ITEM_TOW_HOOK,
        ITEM_WHIRLPOOL,
        ITEM_BUBBLE_TRAP,
        ITEM_PHASE_SHIFT,
        ITEM_BUBBLE_SHIELD,
        ITEM_BACKWASH,
      ];
}

/** The next row of pickups ahead on the kart's route within `within` metres (its index and distance), or null. */
function nextItemRow(race: RaceState, k: KartState, within: number): { row: number; ahead: number } | null {
  const rows = race.track.itemRows;
  if (!rows) return null;
  let best: { row: number; ahead: number } | null = null;
  for (let row = 0; row < rows.length; row++) {
    if ((rows[row].route ?? 0) !== k.route) continue;
    const ahead = progressDelta(rows[row].progress, k.progress) * race.track.length;
    if (ahead > 0 && ahead <= within && (!best || ahead < best.ahead)) best = { row, ahead };
  }
  return best;
}

/**
 * Hard CPUs steer for the pickup that will be showing the item they want most when they get there (they read
 * the beat like a player does). Easy CPUs do not care what it shows: from closer in, they steer for the nearest
 * pickup that is still there (2026-11-22: they used to hold their line, and with every kart on the same line
 * most of them drove past a gap where the one pickup in reach had just been taken).
 */
function cpuPickupAim(race: RaceState, index: number): number | undefined {
  const k = race.karts[index];
  if (k.driver !== 'ai' || k.finished || k.item !== ITEM_NONE) return undefined;
  const next = nextItemRow(race, k, CPU_PICKUP_LOOKAHEAD);
  if (!next) return undefined;
  const row = race.pickups[next.row],
    want = cpuItemOrder(race, index);
  const geo = geometryFor(race.track, k.route);
  const lats = pickupLaterals(geo.halfWidthAt(race.track.itemRows![next.row].progress));
  const arrive = race.tick + Math.round((next.ahead / Math.max(k.speed, 10)) * TICK_RATE);
  const showing = (slot: number) => want.indexOf(pickupItemAt(race.itemSeed, next.row, slot, arrive));
  // A pickup that an empty-handed kart between me and the row is lined up on will be gone when I get there.
  const claimed = (slot: number) =>
    race.karts.some((o) => {
      if (o === k || o.finished || o.respawn > 0 || o.item !== ITEM_NONE || o.route !== k.route) return false;
      const gap = gapAhead(race, k, o);
      return gap > 0 && gap < next.ahead && Math.abs(lateralOf(race, o) - lats[slot]) < CPU_PICKUP_CLAIM;
    });
  // Only pickups it can still get across to count; among those, the item it wants most.
  const lateral = geo.nearest(k.pos.x, k.pos.z, k.progress).lateral;
  const canShift = CPU_PICKUP_AIM_REACH + (CPU_SIDE_SPEED * next.ahead) / Math.max(k.speed, 10);
  let best = -1,
    nearest = -1;
  for (let slot = 0; slot < row.length; slot++) {
    if (row[slot].back > arrive || claimed(slot)) continue;
    const off = Math.abs(lats[slot] - lateral);
    if (nearest < 0 || off < Math.abs(lats[nearest] - lateral)) nearest = slot;
    if (off > canShift) continue;
    if (best < 0 || showing(slot) < showing(best)) best = slot;
  }
  if (best < 0) best = nearest;
  return best < 0 ? undefined : lats[best];
}

/** A moving hazard, or a live bubble or whirlpool, right on the kart's path within CPU_PATH_RANGE. */
function threatOnPath(race: RaceState, index: number): boolean {
  const k = race.karts[index],
    track = race.track,
    IT = ITEM_TUNING;
  const fx = Exact.sin(k.yaw),
    fz = Exact.cos(k.yaw);
  const onPath = (x: number, z: number, radius: number) => {
    const dx = x - k.pos.x,
      dz = z - k.pos.z,
      along = dx * fx + dz * fz;
    return along > 0 && along <= CPU_PATH_RANGE && Math.abs(dx * fz - dz * fx) < radius + KART_RADIUS + 1.5;
  };
  for (const h of hazardPositions(track, race.tick, wakeClock(race)))
    if ((h.hazard.route ?? 0) === k.route && sameLevel(h, k.pos.y) && onPath(h.x, h.z, h.hazard.radius)) return true;
  for (const d of race.drops)
    if (
      dropCanCatch(race, d, index, 20) &&
      Math.abs(d.y - k.pos.y) <= ITEM_LEVEL_GAP &&
      onPath(d.x, d.z, d.kind === ITEM_WHIRLPOOL ? dropRadius(d, IT) * 0.5 : dropRadius(d, IT))
    )
      return true;
  return false;
}

/** What a CPU does with its item this tick: 0 = nothing, 1 = tap, 2 = hold (the item's second form). */
function cpuItemPlay(race: RaceState, index: number): number {
  const k = race.karts[index],
    IT = ITEM_TUNING;
  if (k.item === ITEM_NONE || k.airborne || sidelined(k) || k.bubbled > 0) return 0;
  const G = k.gold === 1 ? GOLD_SCALE : 1;
  const others = race.karts.filter(
    (o) => o !== k && !o.finished && !sidelined(o) && Math.abs(o.pos.y - k.pos.y) <= ITEM_LEVEL_GAP,
  );
  /** Karts whose gap ahead of me (negative = behind) is within [from,to] and within `aside` metres across the road. */
  const inGap = (from: number, to: number, aside = Infinity) =>
    others.filter((o) => {
      const gap = gapAhead(race, k, o);
      return (
        gap >= from && gap <= to && (aside === Infinity || Math.abs(lateralOf(race, o) - lateralOf(race, k)) <= aside)
      );
    }).length;
  const near = (radius: number) =>
    others.filter((o) => !(o.phase > 0) && Exact.hypot(o.pos.x - k.pos.x, o.pos.z - k.pos.z) <= radius);
  let play = 0;
  switch (k.item) {
    case ITEM_TOW_HOOK: {
      const t = towTargetFor(race, index, IT.towRange * G);
      if (t >= 0) play = gapAhead(race, k, race.karts[t]) >= CPU_TOW_MIN_GAP ? 1 : 0;
      else if (towTargetFor(race, index, IT.towLongRange * G) >= 0) play = 2;
      break;
    }
    case ITEM_BACKWASH:
      // Someone is on my tail, or has a line on me: the burst. Someone further back in my lane: the trail.
      if ((k.fx & FX_TOWED) !== 0 || others.some((o) => !(o.phase > 0) && inWashZone(race, k, o, false))) play = 1;
      else if (others.some((o) => !(o.phase > 0) && inWashZone(race, k, o, true))) play = 2;
      break;
    case ITEM_JAMMER: {
      // Two or more karts in range, or one that is boosting right now.
      const close = near(IT.jamRadius),
        wide = near(IT.jamWideRadius);
      if (close.length >= 2 || close.some((o) => o.boost > 0)) play = 1;
      else if (wide.length >= 2 || wide.some((o) => o.boost > 0)) play = 2;
      break;
    }
    case ITEM_PHASE_SHIFT:
      if (threatOnPath(race, index)) play = 1;
      break;
    case ITEM_BUBBLE_TRAP:
      if (inGap(-CPU_DROP_BEHIND, -4, CPU_DROP_ASIDE)) play = 1;
      else if (inGap(IT.lobAhead - 8, IT.lobAhead + 10, 3.5)) play = 2;
      break;
    case ITEM_WHIRLPOOL:
      if (inGap(-CPU_DROP_BEHIND - 10, -6)) play = 1;
      else if (inGap(IT.lobAhead - 6, IT.lobAhead + 14)) play = 2;
      break;
    case ITEM_BUBBLE_SHIELD:
      // Two karts right beside me: the burst. Otherwise the shield, when something is coming or already has me.
      if (near(IT.burstRadius * G).length >= 2) play = 2;
      else if (k.fx !== 0 || threatOnPath(race, index) || inGap(-14, -0.5)) play = 1;
      break;
    case ITEM_SQUID_INK:
      if (inGap(0.5, IT.inkRange * G)) play = 1;
      else if (inGap(-IT.inkBackRange * G, -0.5)) play = 2;
      break;
  }
  if (play) return play;
  // About to reach the next row: use it anyway, so its hands are free (a ghost dashes rather than waste it).
  if (nextItemRow(race, k, CPU_USE_BEFORE_ROW)) return k.item === ITEM_PHASE_SHIFT ? 2 : 1;
  return 0;
}

// ---------------------------------------------------------------- snapshots

export type RaceSnapshot = {
  version: number;
  trackId: string;
  tick: number;
  laps: number;
  difficulty: Difficulty;
  /** Optional for older snapshots (BASE_PACE, 20x). */
  pace?: number;
  paceSteps?: number[];
  rngState: number;
  finishCount: number;
  finished: boolean;
  /** Optional for older snapshots (no storm = -1). */
  stormTick?: number;
  /** Optional for older snapshots (still asleep = -1). */
  wakeTick?: number;
  wakeClock?: number;
  /** Optional for older snapshots (no items). */
  items?: boolean;
  itemSeed?: number;
  pickups?: PickupState[][];
  drops?: DropState[];
  karts: KartState[];
};

/** JSON-safe deep copy of the full simulation state (excluding the track and events). */
export function serializeRace(race: RaceState): RaceSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    trackId: race.track.id,
    tick: race.tick,
    laps: race.laps,
    difficulty: race.difficulty,
    pace: race.pace,
    paceSteps: [...race.paceSteps],
    rngState: race.rngState,
    finishCount: race.finishCount,
    finished: race.finished,
    stormTick: race.stormTick,
    wakeTick: race.wakeTick,
    wakeClock: race.wakeClock,
    items: race.items,
    itemSeed: race.itemSeed,
    pickups: race.pickups.map((row) => row.map((p) => ({ back: p.back }))),
    drops: race.drops.map((d) => ({ ...d })),
    karts: JSON.parse(JSON.stringify(race.karts)) as KartState[],
  };
}

/** Rebuild a race from a snapshot. The caller supplies the matching TrackDef. */
export function deserializeRace(snapshot: RaceSnapshot, track: TrackDef): RaceState {
  if (snapshot.version !== SNAPSHOT_VERSION) throw new Error('Unsupported snapshot version ' + snapshot.version);
  if (snapshot.trackId !== track.id) throw new Error('Snapshot is for track ' + snapshot.trackId + ', not ' + track.id);
  const karts = JSON.parse(JSON.stringify(snapshot.karts)) as KartState[];
  for (const k of karts) {
    statsFor(k.kartId);
    k.checkpoint ??= 0;
    k.stuck ??= 0;
    k.nitro ??= 0;
    k.boostPower ??= 1;
    k.tapWindow ??= 0;
    k.prevThrottle ??= false;
    k.pinned ??= 0;
    k.route ??= 0;
    k.respawn ??= 0;
    k.squashed ??= 0;
    k.fell ??= false;
    k.plan ??= -1;
    const neutral = neutralItemState() as Record<string, unknown>,
      kk = k as unknown as Record<string, unknown>;
    for (const key of Object.keys(neutral)) kk[key] ??= neutral[key];
  }
  return {
    track,
    tick: snapshot.tick,
    laps: snapshot.laps,
    difficulty: 'hard',
    pace: snapshot.pace ?? BASE_PACE,
    paceSteps: [...(snapshot.paceSteps ?? [])],
    rngState: snapshot.rngState >>> 0,
    finishCount: snapshot.finishCount,
    finished: snapshot.finished,
    stormTick: snapshot.stormTick ?? -1,
    wakeTick: snapshot.wakeTick ?? -1,
    wakeClock: snapshot.wakeClock ?? -1,
    items: snapshot.items === true,
    itemSeed: (snapshot.itemSeed ?? 0) >>> 0,
    pickups: (snapshot.pickups ?? []).map((row) => row.map((p) => ({ back: p.back ?? 0 }))),
    drops: (snapshot.drops ?? []).map((d) => ({ ...d })),
    karts,
    events: [],
  };
}
