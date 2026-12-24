// Half the days he is his normal larrikin self, a quarter he is knackered (just doing his job), a quarter he is a
// track nerd (fixated on the track's details, doing the minimum to call the race).
// day is his everyday voice with the excited one for the moments that earn it (director.ts, HYPE_ALWAYS).
import type { Mood } from './lines.ts';

export const MOODS: readonly Mood[] = ['larrikin', 'knackered', 'nerd'];
export function isMood(s: unknown): s is Mood {
  return typeof s === 'string' && (MOODS as readonly string[]).includes(s);
}

/** The mood for the UTC day that `ms` (epoch milliseconds) falls on. */
export function moodOfDay(ms: number): Mood {
  const day = Math.floor(ms / 86_400_000);
  let h = (day * 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  const r = (h >>> 0) % 4;
  return r < 2 ? 'larrikin' : r === 2 ? 'knackered' : 'nerd';
}
