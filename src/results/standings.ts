// Pure functions over the shared sim's race state, so they can be tested headless (scripts/test-results.mjs).
//
// The race keeps running after the player crosses the line: the CPUs race on behind the results screen and their
// rows fill in as they finish. Anyone still out when the wait runs out (or the player skips it) gets a projected
// finish time from their own pace, marked as an estimate.
import { ranking, currentLap, type RaceState } from '../../shared/sim/race.ts';

// The lap counter moved to the shared sim (2026-11-23) so the race server records the same laps.
import { type FieldLaps } from '../../shared/sim/laps.ts';
export { createFieldLaps, trackFieldLaps, type FieldLaps } from '../../shared/sim/laps.ts';

export type Standing = {
  kart: number;
  /** 1-based position: final once `finished` or `projected`, else the live race position. */
  place: number;
  finished: boolean;
  /** Still out when the results were closed off: the time is an estimate from the kart's pace. */
  projected: boolean;
  /** Race time in ticks (finish tick or the estimate); null while still racing. */
  ticks: number | null;
  /** Completed laps, in ticks. */
  laps: number[];
  bestLap: number | null;
  /** Lap the kart is on (1-based), for rows still racing. */
  lap: number;
};
export type Standings = {
  rows: Standing[];
  /** Fastest single lap of the race, and who set it. */
  fastest: { kart: number; lap: number; ticks: number } | null;
  /** True when every row has a final place (all finished, or the rest projected). */
  final: boolean;
  racing: number;
};

/** Smallest gap kept between two projected times (ticks), so the projected order always reads top to bottom. */
const MIN_GAP = 6;

/**
 * The results table. With `closeOff` the karts still racing get projected times and final places (in their
 * current race order, which `ranking` already gives).
 */
export function standings(race: RaceState, f: FieldLaps, closeOff = false): Standings {
  const order = ranking(race);
  const rows: Standing[] = [];
  let fastest: Standings['fastest'] = null,
    prev = 0,
    racing = 0;
  order.forEach((i, at) => {
    const k = race.karts[i];
    const laps = f.laps[i]?.slice() ?? [];
    const bestLap = laps.length ? Math.min(...laps) : null;
    laps.forEach((t, n) => {
      if (!fastest || t < fastest.ticks) fastest = { kart: i, lap: n + 1, ticks: t };
    });
    let ticks: number | null = k.finished ? k.finishTick : null,
      projected = false;
    if (!k.finished) {
      if (closeOff) {
        ticks = Math.max(projectFinish(race, i), prev + MIN_GAP);
        projected = true;
      } else racing++;
    }
    if (ticks !== null) prev = ticks;
    rows.push({
      kart: i,
      place: at + 1,
      finished: k.finished,
      projected,
      ticks,
      laps,
      bestLap,
      lap: currentLap(race, k),
    });
  });
  return { rows, fastest, final: racing === 0, racing };
}

/** A kart's finish tick at the pace it has kept so far (its laps so far, or its whole race when it has none). */
export function projectFinish(race: RaceState, index: number): number {
  const k = race.karts[index];
  if (k.finished) return k.finishTick;
  const covered = Math.max(0.05, k.total);
  const pace = race.tick / covered;
  return Math.round(race.tick + Math.max(0, race.laps - k.total) * pace);
}

/** m:ss.ss */
export function raceTimeText(ticks: number): string {
  const t = ticks / 60,
    m = Math.floor(t / 60),
    s = t - m * 60;
  return m + ':' + s.toFixed(2).padStart(5, '0');
}
/** +1.23 or +1:02.50 behind the winner. */
export function gapText(ticks: number): string {
  const t = Math.max(0, ticks) / 60;
  if (t < 60) return '+' + t.toFixed(2);
  const m = Math.floor(t / 60);
  return '+' + m + ':' + (t - m * 60).toFixed(2).padStart(5, '0');
}
/** 1st, 2nd, 3rd, 4th… */
export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return n + (s || 'th');
}
