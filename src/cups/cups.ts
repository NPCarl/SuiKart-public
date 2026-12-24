// Player races in a set order, one on each track, with points for each place; the most points after the four wins
// the cup, and the top three take a gold, silver or bronze trophy.
//
// One cup per class: HODL (5x), Bull (20x), Moon (50x), Margin Call (100x) and Pump. A cup is one run, played in its
// "win every track sometime" is already the unlock ladder. The run is saved as it goes, so a player who closes the
// page picks it up at the next race; a race left half-driven counts as last, so leaving is no way to retry one.
//
// Pure: main.ts runs the races and keeps the run in storage. Tested in scripts/test-cups.mjs.
import type { RaceClass } from '../../shared/sim/leverage.ts';
import type { CupNote } from '../../shared/commentary/cup.ts';

export type CupId = 'hodl' | 'bull' | 'moon' | 'margin' | 'pump';
export type CupDef = {
  readonly id: CupId;
  readonly cls: RaceClass;
  readonly name: string;
  readonly tagline: string;
};
/** In the order the classes open. */
export const CUPS: readonly CupDef[] = [
  { id: 'hodl', cls: '5x', name: 'HODL Cup', tagline: 'Four tracks at 5x. Hold steady.' },
  { id: 'bull', cls: '20x', name: 'Bull Cup', tagline: 'Four tracks at 20x. Horns down, charge.' },
  { id: 'moon', cls: '50x', name: 'Moon Cup', tagline: 'Four tracks at 50x. Up and to the right.' },
  { id: 'margin', cls: '100x', name: 'Margin Call Cup', tagline: 'Four tracks at 100x. One slip and you are out.' },
  { id: 'pump', cls: 'pump', name: 'Pump Cup', tagline: 'Four tracks, every lap faster: 5x, 20x, 50x.' },
];
export const CUP_IDS: readonly CupId[] = CUPS.map((c) => c.id);
export function isCupId(v: unknown): v is CupId {
  return typeof v === 'string' && (CUP_IDS as readonly string[]).includes(v);
}
export function cupDef(id: CupId): CupDef {
  return CUPS.find((c) => c.id === id)!;
}
/** The cup run in a class (every class has one). */
export function cupOfClass(cls: RaceClass): CupDef {
  return CUPS.find((c) => c.cls === cls)!;
}

/** Points for each place in a field of six: the gaps shrink down the order, and every finisher scores. */
export const CUP_POINTS: readonly number[] = [10, 8, 6, 4, 2, 1];
export const pointsFor = (place: number) => CUP_POINTS[place - 1] ?? 0;

/**
 * The cup's tracks (sim ids), in race order: every Single Player track, each cup starting one track further along,
 * so no two cups open on the same track.
 */
export function cupTracks(cup: CupId, ladder: readonly string[]): string[] {
  if (!ladder.length) return [];
  const shift = CUP_IDS.indexOf(cup) % ladder.length;
  return [...ladder.slice(shift), ...ladder.slice(0, shift)];
}
export const CUP_OPENED_BY: Readonly<Partial<Record<CupId, CupId>>> = { moon: 'bull', margin: 'moon' };
/** Is this cup open? `best`: the player's best place in a cup (null: never finished it). */
export function cupOpen(cup: CupId, best: (id: CupId) => number | null): boolean {
  const before = CUP_OPENED_BY[cup];
  if (!before) return true;
  const place = best(before);
  return place !== null && place <= 3;
}

/** A cup being raced. */
export type CupRun = {
  cup: CupId;
  /** Whose run it is: a wallet address, or 'guest'. Another wallet signing in on this browser starts afresh. */
  who: string;
  /** The field's karts by slot, the player's first. The same field races all four. */
  field: string[];
  tracks: string[];
  /** Each race done: the place of every slot. */
  places: number[][];
  /** A race of the run has started and not been finished: if the page closes now, it counts as last. */
  racing: boolean;
  started: number;
  notes?: (CupNote | null)[];
  /** When the latest race was done (epoch ms): back after a break. */
  at?: number;
};

export function startRun(cup: CupId, who: string, field: readonly string[], ladder: readonly string[], now: number) {
  const run: CupRun = {
    cup,
    who,
    field: [...field],
    tracks: cupTracks(cup, ladder),
    places: [],
    racing: false,
    started: now,
  };
  return run;
}
/** Which race is next (0-based), or the number of tracks once the cup is over. */
export const raceIndex = (run: CupRun) => run.places.length;
export const cupOver = (run: CupRun) => run.places.length >= run.tracks.length;
export const nextTrack = (run: CupRun) => (cupOver(run) ? null : run.tracks[run.places.length]);

// "its too easy for me right now, i win every time by alot": a cup's CPUs get sharper each race (RaceConfig.cpuSkill;
// what sharper means is in shared/sim/ai.ts SHARP and race.ts CPU_NITRO_SKILL). They drive better and, since that
// alone left them far off his pace, are a little faster too (race.ts cpuSpeedEdge: a ramping edge and a light catch-up).
/** Each race's sharpness in a slow cup: race one a touch above plain Hard, the finale fully sharp. */
export const CUP_SKILL_STEPS: readonly number[] = [0.25, 0.5, 0.75, 1];
/**
 * The fast cups ramp less: 100x is already close to too much for a human on Sno-Fi's corkscrew. Raised 2026-11-29
 * after the owner won a Pump Cup finale by over 30 s at 0.6.
 */
const CUP_SKILL_SCALE: Record<CupId, number> = { hodl: 1, bull: 1, moon: 0.9, margin: 0.8, pump: 0.8 };
/** From race two, the CPU at the top of the cup table races one step ahead of the rest: the cup's rival. */
export const CUP_RIVAL_STEP = 0.25;

/** The best-placed CPU on the cup table (its slot), or null before any race is done. */
export function cupRival(run: CupRun): number | null {
  if (!run.places.length) return null;
  return cupTable(run).find((r) => r.slot !== 0)?.slot ?? null;
}
/** How sharp each slot's driver is in the next race (slot 0, the player, is always 0). Empty once the cup is over. */
export function cupCpuSkill(run: CupRun): number[] {
  if (cupOver(run)) return [];
  const i = Math.min(raceIndex(run), CUP_SKILL_STEPS.length - 1),
    scale = CUP_SKILL_SCALE[run.cup],
    rival = cupRival(run);
  return run.field.map((_, slot) => {
    if (slot === 0) return 0;
    const step = CUP_SKILL_STEPS[i] + (slot === rival ? CUP_RIVAL_STEP : 0);
    return Math.round(Math.min(1, step) * scale * 100) / 100;
  });
}

/** The run with one more race done. `places`: the place of every slot; `note`: what Reg noted about the player. */
export function addRace(run: CupRun, places: readonly number[], note: CupNote | null = null, now?: number): CupRun {
  if (cupOver(run) || places.length !== run.field.length) return run;
  const notes = [...(run.notes ?? run.places.map(() => null)), note];
  return {
    ...run,
    places: [...run.places, [...places]],
    racing: false,
    notes,
    ...(now !== undefined ? { at: now } : {}),
  };
}
/**
 * A race left half-driven (the page closed, or the player quit from the pause menu): the player is last and everyone
 * else keeps their grid order.
 */
export function abandonRace(run: CupRun, now?: number): CupRun {
  const n = run.field.length;
  return addRace(
    run,
    run.field.map((_, slot) => (slot === 0 ? n : slot)),
    { quit: true },
    now,
  );
}

export type CupRow = {
  slot: number;
  points: number;
  /** Points from the latest race. */
  gained: number;
  wins: number;
  place: number;
};
/**
 * The table so far, best first: the most points, then the most wins, then whoever finished ahead in the latest
 * race. `extra`: a race being shown but not added yet (the results screen's projection), counted in.
 */
export function cupTable(run: CupRun, extra?: readonly number[]): CupRow[] {
  const races = extra ? [...run.places, extra] : run.places;
  const last = races[races.length - 1];
  const rows = run.field.map((_, slot) => {
    let points = 0,
      wins = 0;
    for (const r of races) {
      points += pointsFor(r[slot]);
      if (r[slot] === 1) wins++;
    }
    return { slot, points, gained: last ? pointsFor(last[slot]) : 0, wins, place: 0 };
  });
  rows.sort((a, b) => b.points - a.points || b.wins - a.wins || (last ? last[a.slot] - last[b.slot] : a.slot - b.slot));
  rows.forEach((r, i) => (r.place = i + 1));
  return rows;
}
/** The player's place in the cup (slot 0). */
export const cupPlace = (run: CupRun) => cupTable(run).find((r) => r.slot === 0)!.place;
/** Did the player win every race of the run? */
export const perfectRun = (run: CupRun) => cupOver(run) && run.places.every((p) => p[0] === 1);

/** A run read back from storage; anything that does not hold together is dropped (a new cup is started instead). */
export function parseRun(raw: unknown, ladder: readonly string[]): CupRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isCupId(r.cup) || typeof r.who !== 'string' || r.who.length > 80) return null;
  const field = Array.isArray(r.field) ? r.field : [];
  if (
    field.length < 2 ||
    field.length > 12 ||
    !field.every((k) => typeof k === 'string' && /^[a-z0-9-]{1,32}$/.test(k))
  )
    return null;
  // A cup saved before a track was added or renamed is not continued: its order no longer matches.
  const tracks = cupTracks(r.cup, ladder);
  if (!Array.isArray(r.tracks) || r.tracks.join() !== tracks.join()) return null;
  const places = Array.isArray(r.places) ? r.places : [];
  if (places.length > tracks.length) return null;
  for (const p of places) {
    if (!Array.isArray(p) || p.length !== field.length) return null;
    const seen = [...p].sort((a, b) => a - b);
    if (!seen.every((v, i) => v === i + 1)) return null;
  }
  // Reg's notes on each race: kept only when they line up with the races and hold together.
  const notes =
    Array.isArray(r.notes) && r.notes.length === places.length && r.notes.every((x) => x === null || isNote(x))
      ? (r.notes as (CupNote | null)[])
      : undefined;
  return {
    cup: r.cup,
    who: r.who,
    field: field as string[],
    tracks,
    places: places as number[][],
    racing: r.racing === true,
    started: typeof r.started === 'number' ? r.started : 0,
    ...(notes ? { notes } : {}),
    ...(typeof r.at === 'number' ? { at: r.at } : {}),
  };
}
function isNote(v: unknown): v is CupNote {
  if (!v || typeof v !== 'object') return false;
  const n = v as Record<string, unknown>;
  const count = (x: unknown) => x === undefined || (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < 1000);
  const flag = (x: unknown) => x === undefined || x === true;
  return count(n.walls) && count(n.falls) && flag(n.quit) && flag(n.ledAll) && flag(n.close) && flag(n.lap);
}

/** Gold, silver or bronze for places 1 to 3; nothing after that. */
export const trophyOf = (place: number): 'gold' | 'silver' | 'bronze' | null =>
  place === 1 ? 'gold' : place === 2 ? 'silver' : place === 3 ? 'bronze' : null;
