import type { Booth } from './booth.ts';
import type { RaceState, RaceEvent } from '../../shared/sim/race.ts';
import { Director } from '../../shared/commentary/director.ts';
import { isMood, moodOfDay } from '../../shared/commentary/mood.ts';

export type DevRegPlayer = { name?: string; tag?: string; races?: number; streak?: number; snorkel?: boolean };

export function devReg(booth: Booth, param: string) {
  let d: Director | null = null;
  const mood = isMood(param) ? param : moodOfDay(Date.now());
  let pending: ReturnType<typeof setTimeout> | undefined;
  return {
    /** The countdown starts: a new race. */
    start(race: RaceState, me: DevRegPlayer) {
      clearTimeout(pending);
      const seed = Date.now() >>> 0;
      d = new Director({
        trackId: race.track.id,
        laps: race.laps,
        seed,
        mood,
        karts: race.karts.map((k, i) =>
          i === 0
            ? { human: true, kartId: k.kartId, ...me, rookie: me.races === 0 }
            : { human: false, kartId: k.kartId },
        ),
      });
      booth.begin();
      const c = d.grid();
      if (c) booth.cue({ t: 'cm', ...c });
    },
    step(race: RaceState, events: readonly RaceEvent[]) {
      if (!d) return;
      const c = d.step(race, events);
      if (c) booth.cue({ t: 'cm', ...c });
    },
    finish(race: RaceState) {
      const e = d?.end(race.tick);
      d = null;
      if (e) pending = setTimeout(() => booth.cue({ t: 'cm', ...e.cue }), e.wait * 1000 + 400);
    },
    stop() {
      clearTimeout(pending);
      d = null;
      booth.end();
    },
  };
}
