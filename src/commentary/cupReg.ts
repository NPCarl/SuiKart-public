// bit of memory. There's 4 races in a row. And he can play off of each race.").
// Plain Single Player races stay without him. This runs the same director as the race server, in the player's own
// browser, with the player as the only human and the cup so far (src/cups/cups.ts) as his memory, and feeds its cues
// to the booth. Loaded only when a cup race starts, so the director and its lines stay out of the main download.
//
// Multiplayer only. What he has said is remembered on this device, so four races in a row don't repeat.
import type { Booth } from './booth.ts';
import type { RaceState, RaceEvent } from '../../shared/sim/race.ts';
import { Director, type Cue } from '../../shared/commentary/director.ts';
import {
  cupMood,
  decideOf,
  endOf,
  histOf,
  lastOf,
  recapOf,
  standOf,
  type CupBack,
  type CupNote,
  type CupSoFar,
} from '../../shared/commentary/cup.ts';
import { isMood } from '../../shared/commentary/mood.ts';
import { voicesOf } from '../../shared/commentary/regNames.ts';
import { CUP_POINTS, cupPlace, cupTable, raceIndex, type CupRun } from '../cups/cups.ts';
import type { CupRecord } from '../profile/record.ts';

/** The player as Reg knows them: their name and the clip of it (from the site), their tag, a Snorkel Explorer. */
export type CupRegPlayer = {
  name?: string;
  tag?: string;
  snorkel?: boolean;
  rookie?: boolean;
  nk?: string;
  nv?: string;
};
export type CupRegInfo = { off: boolean; mood?: string; nk?: string; nv?: string; daily?: readonly string[] };

/** What he has said lately on this device (line ids), most recent last. */
const HEARD_KEY = 'suikart.reg.cup.heard',
  HEARD_MAX = 400;
/** His cup lines said in the run on the go (by the run's start time): none twice in a cup. */
const SAID_KEY = 'suikart.reg.cup.said';
function runSaid(started: number): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SAID_KEY) ?? 'null') as { started?: unknown; ids?: unknown } | null;
    return v && v.started === started && Array.isArray(v.ids)
      ? v.ids.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}
function noteRunSaid(started: number, c: Cue) {
  const ids = [c.c, ...(c.q ?? [])].filter((id) => /^cup[a-z]+-/.test(id));
  if (!ids.length) return;
  try {
    localStorage.setItem(SAID_KEY, JSON.stringify({ started, ids: [...new Set([...runSaid(started), ...ids])] }));
  } catch {
    /* storage blocked: the director still keeps them out within a race */
  }
}
/** A cup carried on after this long (ms) is "back after a break". */
const BREAK_MS = 2 * 3600_000;
/** Lots of wall in a race: this many big hits. */
const WALLS = 3;

function heard(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HEARD_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-HEARD_MAX) : [];
  } catch {
    return [];
  }
}
function noteHeard(c: Cue) {
  const ids = [c.c, c.x, c.b, ...(c.q ?? [])].filter(
    (id): id is string => !!id && !id.startsWith('noise-') && !id.startsWith('@'),
  );
  if (!ids.length) return;
  try {
    const all = heard().filter((x) => !ids.includes(x));
    localStorage.setItem(HEARD_KEY, JSON.stringify([...all, ...ids].slice(-HEARD_MAX)));
  } catch {
    /* storage blocked: he may repeat himself */
  }
}

/** The cup so far, as facts for the race about to start (race `raceIndex(run) + 1`). */
export function cupSoFar(run: CupRun, rec: CupRecord | null, now: number): CupSoFar {
  const race = raceIndex(run) + 1,
    of = run.tracks.length,
    n = run.field.length;
  const points = run.field.map(() => 0),
    wins = run.field.map(() => 0);
  for (const r of cupTable(run)) {
    points[r.slot] = r.points;
    wins[r.slot] = r.wins;
  }
  const so: CupSoFar = { cup: run.cup, race, of, pts: CUP_POINTS, points, wins };
  if (race === 1) return { ...so, hist: histOf(rec) };
  const lastPlaces = run.places[run.places.length - 1],
    note = run.notes?.[run.notes.length - 1] ?? null;
  so.last = lastOf(lastPlaces[0], n, !!note?.quit);
  so.stand = standOf(points, CUP_POINTS);
  if (race >= of) so.decide = decideOf(points, CUP_POINTS);
  // A robot with the player's number: on top of the cup, ahead of them every race, or the winner last time.
  const leader = cupTable(run)[0].slot;
  const always = run.field
    .map((_, s) => s)
    .filter((s) => s > 0 && run.places.length >= 2 && run.places.every((p) => p[s] < p[0]));
  const lastWin = lastPlaces.indexOf(1);
  if (leader > 0 && so.stand !== 'lead' && so.stand !== 'level') so.rival = { kart: leader, fact: 'lead' };
  else if (always.length) so.rival = { kart: always[0], fact: 'all' };
  else if (lastWin > 0) so.rival = { kart: lastWin, fact: 'once' };
  if (note && !note.quit) {
    const back: CupBack[] = [];
    if ((note.walls ?? 0) >= WALLS) back.push('walls');
    if (note.falls) back.push('falls');
    if (note.ledAll) back.push('ledall');
    if (note.close) back.push('close');
    if (note.lap) back.push('lap');
    if (back.length) so.back = back;
  }
  if (run.at && now - run.at >= BREAK_MS) so.away = true;
  return so;
}

/** A nightly line (shared/progression/regDaily.ts). */
const DAILY_ID = /^d-\d{8}-\d{1,3}(-k)?$/;

/**
 * Reg for a cup's races. One of these serves the whole cup; `start` is called for each race. `saidDaily`: told the
 * nightly lines he said about the player, so the site marks them heard (Multiplayer won't say them again).
 */
export function cupReg(booth: Booth, saidDaily: (ids: string[]) => void = () => {}) {
  let d: Director | null = null;
  let lastNote: CupNote | null = null;
  let started = 0;
  /** Bumped by every start and stop: a word after the flag that comes due once the player has moved on is dropped. */
  let gen = 0;
  /** The nightly lines still to say this cup (one said is gone for good). */
  let daily: string[] = [];
  const say = (c: Cue | null) => {
    if (!c) return;
    noteHeard(c);
    noteRunSaid(started, c);
    const fresh = [c.c, ...(c.q ?? [])].filter((id) => DAILY_ID.test(id));
    if (fresh.length) {
      daily = daily.filter((id) => !fresh.includes(id));
      saidDaily(fresh);
    }
    booth.cue({ t: 'cm', ...c });
  };
  return {
    /**
     * The opening shot starts: a new race of the cup. `helloS`: seconds until "Go" (the opening shot and the
     * countdown), for his hello. `seed`: the cup's, so each race of a run gets its own mood.
     */
    start(race: RaceState, me: CupRegPlayer, run: CupRun, rec: CupRecord | null, info: CupRegInfo, helloS: number) {
      gen++;
      if (run.started !== started) daily = [...(info.daily ?? [])];
      started = run.started;
      const cup = { ...cupSoFar(run, rec, Date.now()), said: runSaid(run.started) };
      const mood = isMood(info.mood) && info.mood !== 'knackered' ? info.mood : cupMood(run.started, cup.race);
      d = new Director({
        trackId: race.track.id,
        laps: race.laps,
        seed: (run.started ^ Math.imul(cup.race, 0x9e3779b1)) >>> 0,
        mood,
        now: Date.now(),
        here: true,
        avoid: heard(),
        ...(daily.length ? { daily: daily.map((id) => ({ id, voice: 'calm' as const, kart: 0 })) } : {}),
        cup,
        helloS,
        karts: race.karts.map((k, i) =>
          i === 0
            ? {
                human: true,
                kartId: k.kartId,
                ...(me.name ? { name: me.name } : {}),
                ...(me.tag ? { tag: me.tag } : {}),
                ...(me.snorkel ? { snorkel: true } : {}),
                ...(me.rookie ? { rookie: true } : {}),
                ...(me.nv ? { nameVoices: voicesOf(me.nv) } : {}),
              }
            : { human: false, kartId: k.kartId },
        ),
      });
      lastNote = null;
      booth.begin(
        me.nk && me.nv ? [{ kart: 0, nk: me.nk, nv: me.nv }] : [],
        race.karts.map((k) => k.kartId),
      );
      say(d.grid());
    },
    step(race: RaceState, events: readonly RaceEvent[]) {
      if (d) say(d.step(race, events));
    },
    /**
     * The player is over the line. Once he has finished his sentence: the cup's table with this race counted, or the
     * cup's end. `table` gives the race's places by slot (projected for karts still out) at that moment.
     */
    finish(race: RaceState, run: CupRun, bestBefore: number | null, table: () => number[]) {
      const dir = d;
      d = null;
      if (!dir) return;
      lastNote = dir.cupNote();
      const places = table();
      const rows = cupTable(run, places),
        after = rows.find((r) => r.slot === 0)!.place;
      const raceNo = raceIndex(run) + 1,
        last = raceNo >= run.tracks.length;
      const f = last
        ? {
            end: endOf(
              after,
              [...run.places, places].every((p) => p[0] === 1),
              bestBefore,
            ),
          }
        : { recap: recapOf(raceNo, raceNo > 1 ? cupPlace(run) : null, after, rows[0].slot), leader: rows[0].slot };
      const e = dir.cupAfter(race.tick, f),
        now = gen;
      if (e)
        setTimeout(
          () => {
            if (gen === now) say(e.cue);
          },
          e.wait * 1000 + 400,
        );
    },
    /** What the director noted about the player in the race just finished (kept with the run). */
    note(): CupNote | null {
      return lastNote;
    },
    stop() {
      gen++;
      d = null;
      booth.end();
    },
  };
}
export type CupReg = ReturnType<typeof cupReg>;
