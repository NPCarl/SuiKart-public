// Single Player stats. A Single Player race runs only in the player's browser, so the server cannot
// check it: these rows never count toward the badges, Proof of Play or the leaderboard. They show the owner who is
// playing and testing between online races, and how first-time players get on (can they win Sno-Fi Summit at 5x?).
//
// One row per race: finished, quit from the pause menu, restarted, or left (the tab closed mid-race).
import { CHECKLIST_TRACKS } from './awards.ts';

export const SOLO_OUTCOMES = ['finished', 'quit', 'restart', 'left'] as const;
export type SoloOutcome = (typeof SOLO_OUTCOMES)[number];
export const SOLO_CLASSES: readonly string[] = ['5x', '20x', '50x', '100x', 'pump'];
export const SOLO_QUALITIES: readonly string[] = ['low', 'medium', 'high'];
/** Races a player can record each day. Far above real play; a brake on a script, not a rule players meet. */
export const SOLO_PER_DAY = 300;
/** A race abandoned before this many seconds of racing is not recorded (menus and quick restarts are not testing). */
export const SOLO_MIN_SECS = 10;
const MAX_SECS = 3600;

/** What the game sends when a Single Player race ends. */
export type SoloReport = {
  id: string;
  track: string;
  cls: string;
  kart: string;
  items: boolean;
  outcome: SoloOutcome;
  place: number;
  field: number;
  laps: number;
  lapsTotal: number;
  secs: number;
  bestLap: number | null;
  falls: number;
  stuck: number;
  hits: number;
  quality: string;
  dropped: boolean;
  pad: boolean;
  touch: boolean;
  build: string;
};

const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Checks and normalizes a report from the game. Anything off is refused outright rather than repaired. */
export function checkSolo(b: unknown): { ok: true; row: SoloReport } | { ok: false; reason: string } {
  if (!b || typeof b !== 'object') return { ok: false, reason: 'malformed' };
  const x = b as Record<string, unknown>;
  if (typeof x.id !== 'string' || !/^[A-Za-z0-9-]{8,40}$/.test(x.id)) return { ok: false, reason: 'id' };
  if (typeof x.track !== 'string' || !CHECKLIST_TRACKS.includes(x.track)) return { ok: false, reason: 'track' };
  if (typeof x.cls !== 'string' || !SOLO_CLASSES.includes(x.cls)) return { ok: false, reason: 'class' };
  if (typeof x.kart !== 'string' || !/^[a-z0-9-]{1,32}$/.test(x.kart)) return { ok: false, reason: 'kart' };
  if (typeof x.outcome !== 'string' || !(SOLO_OUTCOMES as readonly string[]).includes(x.outcome))
    return { ok: false, reason: 'outcome' };
  if (!int(x.field, 1, 12) || !int(x.place, 1, x.field as number)) return { ok: false, reason: 'place' };
  if (!int(x.lapsTotal, 1, 10) || !int(x.laps, 0, x.lapsTotal as number)) return { ok: false, reason: 'laps' };
  if (typeof x.secs !== 'number' || !(x.secs >= 0 && x.secs <= MAX_SECS)) return { ok: false, reason: 'secs' };
  if (x.bestLap !== null && !int(x.bestLap, 1, MAX_SECS * 60)) return { ok: false, reason: 'best_lap' };
  for (const k of ['falls', 'stuck', 'hits']) if (!int(x[k], 0, 9999)) return { ok: false, reason: k };
  if (typeof x.quality !== 'string' || !SOLO_QUALITIES.includes(x.quality)) return { ok: false, reason: 'quality' };
  const outcome = x.outcome as SoloOutcome,
    secs = Math.round(x.secs * 10) / 10;
  if (outcome === 'finished' && x.laps !== x.lapsTotal) return { ok: false, reason: 'laps' };
  if (outcome !== 'finished' && secs < SOLO_MIN_SECS) return { ok: false, reason: 'too_short' };
  return {
    ok: true,
    row: {
      id: x.id,
      track: x.track,
      cls: x.cls,
      kart: x.kart,
      items: x.items === true,
      outcome,
      place: x.place as number,
      field: x.field as number,
      laps: x.laps as number,
      lapsTotal: x.lapsTotal as number,
      secs,
      bestLap: x.bestLap as number | null,
      falls: x.falls as number,
      stuck: x.stuck as number,
      hits: x.hits as number,
      quality: x.quality,
      dropped: x.dropped === true,
      pad: x.pad === true,
      touch: x.touch === true,
      build: typeof x.build === 'string' ? x.build.slice(0, 20) : '',
    },
  };
}

/** One player's Single Player play, for the triage page's close-out table. */
export type SoloSummary = {
  races: number;
  finished: number;
  wins: number;
  minutes: number;
  tracks: number;
  classes: number;
  falls: number;
  stuck: number;
  days: number;
};
/** One track and class, across everyone: how hard it plays and where it goes wrong. */
export type SoloTrackRow = {
  track: string;
  cls: string;
  races: number;
  finished: number;
  wins: number;
  quits: number;
  players: number;
  avgPlace: number | null;
  falls: number;
  stuck: number;
  dropped: number;
};
/** One player (a tester, or a guest link) in the triage page's Single Player section. */
export type SoloPlayerRow = {
  address: string | null;
  guest: string | null;
  who: string | null;
  races: number;
  finished: number;
  wins: number;
  minutes: number;
  tracks: number;
  classes: number;
  falls: number;
  stuck: number;
  days: number;
  last: number;
};
