// Pure game-to-sound rules: no DOM, no Web Audio. Everything here is unit-tested
// in scripts/test-audio.mjs.
import { geometryFor, surfaceZoneAt, type HazardDef, type ObstacleDef, type TrackDef } from '../../shared/sim/track.ts';
import { ITEM_BUBBLE_TRAP, ITEM_BUBBLE_SHIELD } from '../../shared/sim/items.ts';

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export type EngineInput = {
  /** Kart speed divided by a reference top speed (1 = full normal speed, >1 while boosting). */
  speedRatio: number;
  throttle: boolean;
  boosting: boolean;
  airborne: boolean;
  finished: boolean;
};

/**
 * Playback rate (pitch) and loudness for a rival's engine loop. Since 2026-11-24 `engine-loop` is the steady-throttle
 * recording, so rate 1 is full throttle at full speed (it used to be a mid-rev loop pitched up to 1.6).
 */
export function engineParams(i: EngineInput): { rate: number; gain: number } {
  const ratio = clamp(i.speedRatio, 0, 1.25);
  let rate = IDLE_SPEED + 0.5 * Math.pow(ratio, 0.85);
  if (i.boosting) rate *= 1.06;
  if (i.airborne) rate *= 1.06;
  let gain = i.finished ? 0.12 : i.throttle ? 0.9 : 0.5 + 0.2 * clamp(ratio, 0, 1);
  if (i.airborne) gain *= 0.7;
  return { rate, gain };
}

export type EngineRev = { rev: number; blip: number; wasThrottle: boolean };
export const newEngineRev = (): EngineRev => ({ rev: 0, blip: 0, wasThrottle: false });
/** Seconds for the rev to rise toward the throttle (fast) and to fall when the gas is released (a little slower). */
export const REV_UP_TAU = 0.09,
  REV_DOWN_TAU = 0.24;
/** Move the engine speed `s.rev` one frame toward what the throttle and the road ask for. */
export function stepRev(s: EngineRev, i: EngineInput, dt: number): void {
  const speed = clamp(i.speedRatio, 0, 1.25);
  if (i.throttle && !s.wasThrottle && !i.finished) s.blip = 0.16;
  s.wasThrottle = i.throttle;
  s.blip *= Math.exp(-dt / 0.18);
  let target = i.finished ? 0.05 : i.throttle ? clamp(0.3 + 0.75 * speed, 0, 1.12) : 0.62 * speed;
  if (i.boosting) target += 0.1;
  if (i.airborne && i.throttle) target += 0.12; // wheels off the ground: the engine spins free
  const tau = target > s.rev ? REV_UP_TAU : REV_DOWN_TAU;
  s.rev += (target - s.rev) * (1 - Math.exp(-dt / tau));
}
/** One engine loop pitched and filtered by the revs (the Sound Board's demo, and the model the tests pin down). */
export function playerEngine(s: EngineRev, i: EngineInput, dt: number): { rate: number; gain: number; cutoff: number } {
  stepRev(s, i, dt);
  const rev = Math.max(0, s.rev + s.blip);
  const rate = 0.6 + 0.85 * rev;
  const gain = i.finished
    ? 0.12
    : (i.throttle ? 0.62 + 0.28 * Math.min(1, rev) : 0.36 + 0.12 * Math.min(1, rev)) * (i.airborne ? 0.8 : 1);
  // Muffled at idle and coasting, opening up under load.
  const cutoff = i.throttle ? 900 + 3600 * Math.min(1.1, rev) : 650 + 1500 * Math.min(1, rev);
  return { rate, gain, cutoff };
}

export const IDLE_SPEED = 0.55;
/** Engine speed (steady file = 1) for a rev value (0 idle .. about 1.15 flat out, more with a boost). */
export const engineSpeed = (rev: number) => IDLE_SPEED + 0.55 * Math.max(0, rev);
export const revForSpeed = (speed: number) => (speed - IDLE_SPEED) / 0.55;
/** How engine-rev-up was rendered (scripts/engine-sets.mjs): idle until `hold`, up to `peak` by `peakAt`, settled at 1 by `settle`. */
export const REV_UP_FILE = { length: 1.6, hold: 0.08, peak: 1.06, peakAt: 0.8, settle: 1.15 };
/** The throttle-up only fires from low revs, and not again within `minGap` seconds; it hands over across `crossfade`. */
export const REV_UP = { maxRev: 0.3, minGap: 0.9, crossfade: 0.4 };
/** The engine speed the throttle-up recording is at, `t` seconds in. */
export function revUpSpeed(t: number): number {
  const f = REV_UP_FILE;
  if (t <= f.hold) return IDLE_SPEED;
  if (t < f.peakAt) return IDLE_SPEED * Math.pow(f.peak / IDLE_SPEED, (t - f.hold) / (f.peakAt - f.hold));
  if (t < f.settle) return f.peak * Math.pow(1 / f.peak, (t - f.peakAt) / (f.settle - f.peakAt));
  return 1;
}
/** How loud the loops are while a throttle-up plays (`age` seconds in): out of the way, then fading back over the handover. */
export function revUpDuck(age: number | null): number {
  if (age === null) return 1;
  return clamp((age - REV_UP_FILE.settle) / REV_UP.crossfade, 0, 1);
}
export type EngineMix = {
  idleRate: number;
  idleGain: number;
  runRate: number;
  runGain: number;
  cutoff: number;
  /** Loudness for the throttle-up voice relative to its start (1 until the handover, then fading out). */
  revUpGain: number;
};
/**
 * One frame of the three-part engine. `revUpAge`: seconds since the throttle-up started, or null when none is playing.
 * While it plays, the revs are held at least as high as the recording, so the loops come back in at its pitch.
 */
export function playerEngineMix(s: EngineRev, i: EngineInput, dt: number, revUpAge: number | null): EngineMix {
  stepRev(s, i, dt);
  if (revUpAge !== null) s.rev = Math.max(s.rev, revForSpeed(revUpSpeed(revUpAge)));
  const rev = Math.max(0, s.rev + s.blip),
    speed = engineSpeed(rev);
  // Idle below about a third of the rev range, steady throttle above; smooth in between.
  const x = clamp((rev - 0.06) / 0.42, 0, 1),
    run = x * x * (3 - 2 * x);
  const level = i.finished
    ? 0.12
    : (i.throttle ? 0.62 + 0.28 * Math.min(1, rev) : 0.4 + 0.12 * Math.min(1, rev)) * (i.airborne ? 0.8 : 1);
  const duck = revUpDuck(revUpAge);
  return {
    idleRate: speed / IDLE_SPEED,
    idleGain: level * (1 - run) * duck,
    runRate: speed,
    runGain: level * run * (i.throttle ? 1 : 0.8) * duck,
    // Coasting is muffled; the gas opens it up.
    cutoff: i.throttle ? 1600 + 4200 * Math.min(1.1, rev) : 900 + 2200 * Math.min(1, rev),
    revUpGain: revUpAge === null ? 0 : 1 - clamp((revUpAge - REV_UP_FILE.settle) / REV_UP.crossfade, 0, 1),
  };
}
/** Whether a press of the gas should play the throttle-up now. */
export function revUpWanted(
  s: EngineRev,
  throttle: boolean,
  i: { finished: boolean; airborne: boolean },
  sinceLast: number,
): boolean {
  return (
    throttle && !s.wasThrottle && !i.finished && !i.airborne && s.rev < REV_UP.maxRev && sinceLast >= REV_UP.minGap
  );
}

export type Listener = { x: number; z: number; yaw: number };
/** Beyond this many metres a sound is inaudible. */
export const HEARING_RANGE = 70;

/**
 * Loudness and stereo position of a sound at (sx,sz) as heard by the listener.
 * `yaw` follows the game's convention: forward = (sin yaw, cos yaw), so the
 * listener's right-hand side is (-cos yaw, sin yaw).
 */
export function spatial(
  l: Listener,
  sx: number,
  sz: number,
  range = HEARING_RANGE,
): { gain: number; pan: number; dist: number } {
  const dx = sx - l.x,
    dz = sz - l.z,
    dist = Math.hypot(dx, dz);
  const near = 4;
  const fall = dist <= near ? 1 : clamp(1 - (dist - near) / (range - near), 0, 1);
  const gain = fall * fall;
  const pan = dist > 0.5 ? clamp((dx * -Math.cos(l.yaw) + dz * Math.sin(l.yaw)) / dist, -1, 1) * 0.85 : 0;
  return { gain, pan, dist };
}

/** Hazards a kart more than this far above or below never touches (the sim's own level gap). */
const HAZARD_LEVEL_GAP = 3;

/**
 * Name what a kart just collided with (for per-hazard sounds): a hazard's kind, 'obstacle' for one of the
 * track's fixed obstacles, or null for another kart. Only what the sim could have hit counts: a hazard that
 * is not solid at this tick (an icicle still hanging, the Yeti's foot in the air), one on another route or
 * another level, or one that has not woken yet (`wake` = the track's wake clock, -1 while it sleeps) is skipped.
 */
export function classifyImpact(
  track: { hazards: readonly HazardDef[]; obstacles: readonly ObstacleDef[] },
  tick: number,
  x: number,
  z: number,
  kartRadius: number,
  kart: { y?: number; route?: number } = {},
  wake = -1,
): string | null {
  // The sim pushes the kart out so it rests exactly (hazard radius + kart radius) from the centre.
  const tolerance = 1.5,
    route = kart.route ?? 0;
  let best: string | null = null,
    bestErr = tolerance;
  for (const h of track.hazards) {
    if ((h.route ?? 0) !== route) continue;
    const t = h.wakes ? wake : tick;
    if (h.wakes && wake < 0) continue;
    if (h.solidAt && !h.solidAt(t)) continue;
    const p = h.positionAt(t);
    if (kart.y !== undefined && p.y !== undefined && Math.abs(kart.y - p.y) > HAZARD_LEVEL_GAP) continue;
    const err = Math.abs(Math.hypot(x - p.x, z - p.z) - (h.radius + kartRadius));
    if (err < bestErr) {
      bestErr = err;
      best = h.kind;
    }
  }
  for (const o of track.obstacles) {
    if ((o.route ?? 0) !== route) continue;
    const err = Math.abs(Math.hypot(x - o.x, z - o.z) - (o.radius + kartRadius));
    if (err < bestErr) {
      bestErr = err;
      best = 'obstacle';
    }
  }
  return best;
}

/**
 * Tells the first touch of a wall from grinding along it. The sim reports wall contact as a 'scrape' every
 * 0.12 s for as long as a kart is on the wall, so a scrape with none shortly before it is the hit.
 */
export class WallContact {
  private last = new Map<number, number>();
  /** Call for every 'scrape' event; true when it starts a new contact (none in the last `gap` seconds). */
  first(kart: number, now: number, gap = 0.4): boolean {
    const prev = this.last.get(kart);
    this.last.set(kart, now);
    return prev === undefined || now - prev > gap;
  }
  clear(): void {
    this.last.clear();
  }
}
/** Below this 'scrape' intensity (speed / 30 m/s) a first touch is only a brush: it scrapes, nothing breaks. */
export const WALL_HIT_MIN = 0.25;

/**
 * The kind of surface zone under a kart right now ('gravity', 'toxic', ...), or null. Zones that are switched
 * off at this tick do not count, so a looping zone sound follows the zone as the sim sees it.
 */
export function zoneKindUnder(
  track: TrackDef,
  kart: { pos: { x: number; z: number }; progress: number; route: number; airborne: boolean },
  tick: number,
  wake = -1,
): string | null {
  if (!track.surfaceZones || kart.airborne) return null;
  const loc = geometryFor(track, kart.route).nearest(kart.pos.x, kart.pos.z, kart.progress);
  return surfaceZoneAt(track, kart.route, loc.progress, loc.lateral, tick, wake)?.kind ?? null;
}

/**
 * The sound of an item catching a kart, by item id. The bubble items sound like bubbles: a Bubble Trap closing
 * round a kart is the bubble being blown, a Bubble Shield's burst shoving a kart is the pop. The rest splash.
 */
export function itemHitSfx(item: number): string {
  return item === ITEM_BUBBLE_TRAP ? 'item-bubble-trap' : item === ITEM_BUBBLE_SHIELD ? 'item-bubble-pop' : 'item-hit';
}

/**
 * Stop spawning one-shots past this many at once, so a pile-up cannot overload phones. The player's own
 * sounds (their item going off, their own bumps, the countdown) get headroom above that: in a crowd the
 * limit used to fill with rivals' scrapes and bumps, and the player's sound was the one dropped.
 */
export const MAX_ONE_SHOTS = 18,
  OWN_HEADROOM = 8;

/** Stops the same sound from firing again too soon (per key). */
export class Gate {
  private last = new Map<string, number>();
  allow(key: string, now: number, minGap: number): boolean {
    const prev = this.last.get(key);
    if (prev !== undefined && now - prev < minGap) return false;
    this.last.set(key, now);
    return true;
  }
  clear(): void {
    this.last.clear();
  }
}

/** The sim reports drifting once per tick; a kart counts as drifting while those keep arriving. */
export class DriftTracker {
  private last = new Map<number, number>();
  mark(kart: number, now: number): void {
    this.last.set(kart, now);
  }
  active(kart: number, now: number, window = 0.12): boolean {
    const t = this.last.get(kart);
    return t !== undefined && now - t <= window;
  }
  clear(): void {
    this.last.clear();
  }
}

/** Pitch wobble so repeated one-shots do not sound identical. `r` is a 0..1 random number. */
export function varyRate(r: number, amount = 0.05): number {
  return 1 + (r * 2 - 1) * amount;
}
