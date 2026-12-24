// Player stats (solo.ts) keep one row per race; this keeps the visit around the races, a few small events each, so the
// triage page can show where first-time players drop off: on the way into a race, during it, or on the results.
//
// Recorded by the player's own browser, like the Single Player stats, so it never counts toward anything.
import { CHECKLIST_TRACKS } from './awards.ts';

/**
 * What happened, in the order a visit usually goes:
 *  - open: the game page came up past the gate
 *  - load: a track started loading for a race; ready: it finished (`secs`: how long it took; `detail`: where the
 *    time went, see VISIT_READY_DETAIL)
 *  - race: a Single Player race started (`n`: the visit's race count, 1 for its first; `secs`: how long the GET
 *    READY card was up before it, from 2 Dec 2026); finish: it was finished (`n` as for race, `place`)
 *  - controls: the first-race controls card was closed with OK (desktop)
 *  - button: a results-screen button (`detail`: again, next, kart, tracks, cup, cup-end)
 *  - cup: a cup started, went on or ended (`detail`: start, continue, done, quit; `place` when done)
 *  - away: the page was put away or closed (`secs`: time on the page, `n`: races started)
 *  - stall: a track load stopped moving and the loading card offered a way out (`detail`: the step it stopped on,
 *    `n`: how full the bar was, 0 to 100, `secs`: time since the load began). Added 2026-11-30 after a new tester's
 *    phone sat on the loading card for minutes with no error and no way back.
 *  - nogl: the browser cannot draw 3D (WebGL 2 is off or blocked), so the game could not start (src/noWebGL.ts).
 *    Added 2026-11-30 after a tester's Chrome on a Mac stopped halfway through starting.
 *  - signin: a Multiplayer sign-in failed (`detail`: why, one of VISIT_SIGNIN_FAILS). Added 2026-11-30 after a tester
 *    on Slush saw only "Sign-in was refused", with nothing in any log to say why.
 */
export const VISIT_KINDS = [
  'open',
  'load',
  'ready',
  'race',
  'finish',
  'controls',
  'button',
  'cup',
  'away',
  'stall',
  'nogl',
  'signin',
] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];
export const VISIT_BUTTONS: readonly string[] = ['again', 'next', 'kart', 'tracks', 'cup', 'cup-end'];
export const VISIT_CUP_STEPS: readonly string[] = ['start', 'continue', 'done', 'quit'];
/** The steps of a track load, in order (src/main.ts, setTrack and warmScene): where a stalled load stopped. */
export const VISIT_LOAD_STEPS: readonly string[] = [
  'download',
  'build',
  'pictures',
  'shrink',
  'shaders',
  'textures',
  'buffers',
];
export const VISIT_READY_DETAIL =
  /^dl=\d{1,4}\.\d;mb=\d{1,3}\.\d;pre=\d{1,3};kept=\d{1,3};cache=\d{1,3};build=\d{1,4}\.\d;warm=\d{1,4}\.\d(;pics=\d{1,4}\.\d;shrink=\d{1,4}\.\d;shaders=\d{1,4}\.\d;tex=\d{1,4}\.\d;bufs=\d{1,4}\.\d)?$/;
/** Why a Multiplayer sign-in failed (src/net/onlineMenu.ts): the race server's codes, and `dropped` for a lost link. */
export const VISIT_SIGNIN_FAILS: readonly string[] = [
  'cancelled',
  'sign_failed',
  'dropped',
  'unreachable',
  'auth_expired',
  'auth_bad_signature',
  'auth_bad_address',
  'auth_wrong_account',
  'auth_rate_limited',
  'session_closed',
  'banned',
  'other',
];
/** Events a player can record each day. Far above real play; a brake on a script, not a rule players meet. */
export const VISITS_PER_DAY = 2000;
const MAX_SECS = 24 * 3600;

/** One event, as the game sends it. */
export type VisitEvent = {
  /** Made by the game for each page load; `seq` counts the visit's events, so a repeat lands once. */
  visit: string;
  seq: number;
  kind: VisitKind;
  /** First visit from this browser (nothing saved by an earlier one). */
  first: boolean;
  touch: boolean;
  track: string | null;
  cls: string | null;
  n: number | null;
  place: number | null;
  secs: number | null;
  detail: string | null;
  build: string;
};

const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Checks and normalizes an event from the game. Anything off is refused outright rather than repaired. */
export function checkVisit(b: unknown): { ok: true; row: VisitEvent } | { ok: false; reason: string } {
  if (!b || typeof b !== 'object') return { ok: false, reason: 'malformed' };
  const x = b as Record<string, unknown>;
  if (typeof x.visit !== 'string' || !/^[A-Za-z0-9-]{8,40}$/.test(x.visit)) return { ok: false, reason: 'visit' };
  if (!int(x.seq, 0, 9999)) return { ok: false, reason: 'seq' };
  if (typeof x.kind !== 'string' || !(VISIT_KINDS as readonly string[]).includes(x.kind))
    return { ok: false, reason: 'kind' };
  const kind = x.kind as VisitKind;
  const track = x.track ?? null,
    cls = x.cls ?? null,
    n = x.n ?? null,
    place = x.place ?? null,
    secs = x.secs ?? null,
    detail = x.detail ?? null;
  if (track !== null && (typeof track !== 'string' || !CHECKLIST_TRACKS.includes(track)))
    return { ok: false, reason: 'track' };
  if (cls !== null && (typeof cls !== 'string' || !/^(5x|20x|50x|100x|pump)$/.test(cls)))
    return { ok: false, reason: 'class' };
  if (n !== null && !int(n, 0, 9999)) return { ok: false, reason: 'n' };
  if (place !== null && !int(place, 1, 12)) return { ok: false, reason: 'place' };
  if (secs !== null && !(typeof secs === 'number' && secs >= 0 && secs <= MAX_SECS))
    return { ok: false, reason: 'secs' };
  if (detail !== null) {
    const allowed =
      kind === 'button'
        ? VISIT_BUTTONS
        : kind === 'cup'
          ? VISIT_CUP_STEPS
          : kind === 'stall'
            ? VISIT_LOAD_STEPS
            : kind === 'signin'
              ? VISIT_SIGNIN_FAILS
              : null;
    const fits = kind === 'ready' ? VISIT_READY_DETAIL.test(String(detail)) : !!allowed?.includes(detail as string);
    if (typeof detail !== 'string' || !fits) return { ok: false, reason: 'detail' };
  }
  if (kind === 'button' && detail === null) return { ok: false, reason: 'detail' };
  if ((kind === 'race' || kind === 'finish') && (n === null || track === null)) return { ok: false, reason: 'race' };
  return {
    ok: true,
    row: {
      visit: x.visit,
      seq: x.seq as number,
      kind,
      first: x.first === true,
      touch: x.touch === true,
      track: track as string | null,
      cls: cls as string | null,
      n: n as number | null,
      place: place as number | null,
      secs: secs === null ? null : Math.round((secs as number) * 10) / 10,
      detail: detail as string | null,
      build: typeof x.build === 'string' ? x.build.slice(0, 20) : '',
    },
  };
}

/**
 * The triage page's Visits section: one row for first visits and one for returning ones, each split into phones and
 * desktops. Every count is of visits that got at least that far.
 */
export type VisitFunnelRow = {
  first: number;
  touch: number;
  visits: number;
  loaded: number;
  ready: number;
  raced: number;
  finished: number;
  second: number;
  fourth: number;
  /** Visits that pressed each results button at least once. */
  again: number;
  next: number;
  kart: number;
  tracks: number;
  cups: number;
  /** Average load time (s) and minutes on the page. */
  loadSecs: number | null;
  minutes: number | null;
};

export type CupWinRow = {
  address: string | null;
  guest: string | null;
  /** The racer's name (their username, the name on their profile, or the guest link's note), if there is one. */
  who: string | null;
  cls: string;
  /** 1, 2 or 3: gold, silver or bronze. */
  place: number;
  at: number;
  touch: number;
  device: string | null;
};
/** The newest cup podiums the triage page lists. */
export const CUP_WINS_LISTED = 300;
