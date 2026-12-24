// the kart dynamics are time-compressed by it (kartStats.ts, SPEED_SCALE), so every turn radius, jump arc and
// ramp stays the same at any class and every track stays drivable. 20x is the game as it was before Leverage.
// The label is a name, like "cc": 100x is not a hundred times faster.
import { BASE_PACE } from './kartStats.ts';

export type LeverageId = '5x' | '20x' | '50x' | '100x';
export type LeverageDef = {
  readonly id: LeverageId;
  readonly pace: number;
  readonly name: string;
  readonly tagline: string;
};

/** Slowest first. Pace numbers are starting points to tune by driving. */
export const LEVERAGES: readonly LeverageDef[] = [
  { id: '5x', pace: 1.2, name: '5x', tagline: 'Responsible. Boring. Alive.' },
  { id: '20x', pace: BASE_PACE, name: '20x', tagline: 'A normal amount of risk.' },
  { id: '50x', pace: 1.8, name: '50x', tagline: 'Your reflexes are the collateral.' },
  { id: '100x', pace: 2.1, name: '100x', tagline: 'Not financial advice.' },
];
export const LEVERAGE_IDS: readonly LeverageId[] = LEVERAGES.map((l) => l.id);
/** The class every race used before Leverage, and the online default. */
export const DEFAULT_LEVERAGE: LeverageId = '20x';

export function isLeverageId(v: unknown): v is LeverageId {
  return typeof v === 'string' && (LEVERAGE_IDS as readonly string[]).includes(v);
}
export function leverageDef(id: LeverageId): LeverageDef {
  return LEVERAGES.find((l) => l.id === id)!;
}
export function leveragePace(id: LeverageId): number {
  return leverageDef(id).pace;
}

/** What a race is recorded under: its Leverage, or Pump (lap 1 at 5x, lap 2 at 20x, lap 3 at 50x). */
export type RaceClass = LeverageId | 'pump';
export const RACE_CLASSES: readonly RaceClass[] = [...LEVERAGE_IDS, 'pump'];
export function isRaceClass(v: unknown): v is RaceClass {
  return typeof v === 'string' && (RACE_CLASSES as readonly string[]).includes(v);
}
export const PUMP_STEPS: readonly number[] = [leveragePace('5x'), leveragePace('20x'), leveragePace('50x')];
/** The createRace settings for a class: a fixed pace, or Pump's steps. */
export function classPace(cls: RaceClass): { pace?: number; paceSteps?: readonly number[] } {
  return cls === 'pump' ? { paceSteps: PUMP_STEPS } : { pace: leveragePace(cls) };
}
