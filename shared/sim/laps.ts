// Lap times for every kart, measured from the race state after each tick. Shared by the results screen (src/results)
// and the race server, which records each racer's laps for the leaderboard. Reading only: nothing here
// changes the race.
import type { RaceState } from './race.ts';

/** Per kart: the tick its current lap began on, and the ticks of each completed lap. */
export type FieldLaps = { start: number[]; laps: number[][] };

export function createFieldLaps(karts: number): FieldLaps {
  return { start: Array.from({ length: karts }, () => 0), laps: Array.from({ length: karts }, () => []) };
}

/** Call after every tick: notes the tick each kart's laps end on (the last lap ends on its finish tick). */
export function trackFieldLaps(f: FieldLaps, race: RaceState): void {
  for (let i = 0; i < race.karts.length; i++) {
    const k = race.karts[i];
    f.laps[i] ??= [];
    f.start[i] ??= 0;
    const done = Math.min(race.laps, Math.floor(Math.max(0, k.total)));
    while (f.laps[i].length < done) {
      const at = k.finished && f.laps[i].length === race.laps - 1 ? k.finishTick : race.tick;
      f.laps[i].push(at - f.start[i]);
      f.start[i] = at;
    }
  }
}
