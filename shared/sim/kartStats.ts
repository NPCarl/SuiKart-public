// Gameplay stats for every kart. This is the single source of truth: the
// browser roster (src/karts.ts) reads its stats from here so the client and
// the authoritative server can never disagree on handling.
export type KartStats = { acceleration: number; topSpeed: number; steering: number; drift: number; brake: number };

// Balance rules (scripts/test-kart-balance.mjs checks the result):
//  * every kart has the same 35-point budget, and acceleration + top speed = 14,
//    so extra top speed is always paid for with a weaker launch and recovery;
//  * STAT_EFFECT prices those two stats so a point of either is worth about the
//    same lap time. Stats shape the driving style; no kart is simply faster.
export const KART_STATS: Readonly<Record<string, Readonly<KartStats>>> = {
  shell: { acceleration: 7, topSpeed: 7, steering: 8, drift: 7, brake: 6 },
  steam: { acceleration: 8, topSpeed: 6, steering: 7, drift: 6, brake: 8 },
  ufo: { acceleration: 6, topSpeed: 8, steering: 7, drift: 8, brake: 6 },
  paper: { acceleration: 7, topSpeed: 7, steering: 9, drift: 6, brake: 6 },
  shopping: { acceleration: 9, topSpeed: 5, steering: 6, drift: 7, brake: 8 },
  cloud: { acceleration: 6, topSpeed: 8, steering: 7, drift: 9, brake: 5 },
  iceshark: { acceleration: 7, topSpeed: 7, steering: 6, drift: 8, brake: 7 },
  timemachine: { acceleration: 6, topSpeed: 8, steering: 7, drift: 7, brake: 7 },
  suicart: { acceleration: 7, topSpeed: 7, steering: 9, drift: 7, brake: 5 },
};
export type WeightClass = 'small' | 'mid' | 'large';
export const KART_WEIGHT: Readonly<Record<string, WeightClass>> = {
  paper: 'small',
  cloud: 'small',
  suicart: 'small',
  shell: 'mid',
  ufo: 'mid',
  timemachine: 'mid',
  steam: 'large',
  shopping: 'large',
  iceshark: 'large',
};
export const WEIGHT_LABELS: Readonly<Record<WeightClass, string>> = {
  small: 'Small Cap',
  mid: 'Mid Cap',
  large: 'Large Cap',
};
export function weightOf(kartId: string): WeightClass {
  return KART_WEIGHT[kartId] ?? 'mid';
}
/** The pace every race ran at before Leverage, and still the pace of a 20x race (see leverage.ts). */
export const BASE_PACE = 1.5;
/**
 * Pace multiplier for every kart (1 = original tuning, 1.5 = 50% faster): the pace of the race being run.
 * The kart dynamics are time-compressed by this factor: speeds scale by S, turn rates and grip by S,
 * accelerations and gravity by S^2. That keeps every turn radius, jump arc and pad/ramp geometry identical,
 * so tracks stay drivable at any pace, and the AI racing line scales with it.
 *
 * Each race has its own pace (RaceState.pace, from its Leverage). createRace() and stepRace() set this live
 * value from the race before running any physics, so every `import {SPEED_SCALE as S}` sees the pace of the
 * race being stepped, including on a server stepping many rooms in turn. Never capture it at module load:
 * read it when the value is needed. Racing lines are the one exception: they are built once at BASE_PACE
 * and the AI scales their speeds by S/BASE_PACE (racingLineScale()).
 */
export let SPEED_SCALE = BASE_PACE;
/** Set the live pace (normally only createRace/stepRace do this). */
export function setPace(pace: number): void {
  if (!(pace >= 0.5 && pace <= 3)) throw new Error('pace out of range: ' + pace);
  SPEED_SCALE = pace;
}
/** Racing lines are built at BASE_PACE; their speeds times this give the speeds at the current pace. */
export function racingLineScale(): number {
  return SPEED_SCALE / BASE_PACE;
}
/**
 * The six karts everyone starts with. A race field is six karts, so this is also the default field (tests, CPU
 * picks) and the karts CPUs drive: the unlockables are only ever driven by players who earned them.
 */
export const KART_IDS: readonly string[] = ['shell', 'steam', 'ufo', 'paper', 'shopping', 'cloud'];
export const UNLOCKABLE_KART_IDS: readonly string[] = ['iceshark', 'timemachine', 'suicart'];
/** Every kart a player can drive. */
export const ALL_KART_IDS: readonly string[] = [...KART_IDS, ...UNLOCKABLE_KART_IDS];
export const MAX_KARTS = 16;

/**
 * How much one stat point (away from the neutral 7) changes the matching physics term.
 * Tuned so a point of each stat is worth roughly the same lap time (see
 * scripts/test-kart-balance.mjs): stats shape HOW a kart drives, not how fast it laps.
 */
// Measured on Coral City (4% per point for both, as before, made one top-speed point
// worth ~2 s a lap and one acceleration point ~0.2 s: the top-speed karts always won).
export const STAT_EFFECT: Record<keyof KartStats, number> = {
  acceleration: 0.09,
  topSpeed: 0.0075,
  steering: 0.04,
  drift: 0.04,
  brake: 0.04,
};
/** Multiplier for a stat's physics term: 1 at the neutral value 7. */
export function statFactor(key: keyof KartStats, value: number): number {
  return 1 + (value - 7) * STAT_EFFECT[key];
}
/** Legacy uniform scaling (4% per point); kept for the menu and older callers. */
export function normalizedStat(value: number): number {
  return 1 + (value - 7) * 0.04;
}
