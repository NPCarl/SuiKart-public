// lines (linesCup.ts) can be checked against. Pure: the game works these out from the cup run (src/cups/cups.ts) and
// hands them to the director (director.ts, `DirectorSetup.cup`); tested in scripts/test-reg-cup.mjs.
//
// Slot 0 is the player, as in a cup run; a slot is a kart index in the race too (the cup's field keeps its order).
import type { Mood } from './lines.ts';

/** How the player did in a race of the cup. */
export type CupLast = 'won' | 'podium' | 'mid' | 'last' | 'quit';
/** Where the player stands in the cup's table. */
export type CupStand = 'lead' | 'level' | 'close' | 'far';
/** The last race of the cup: what it comes down to for the player. */
export type CupDecide = 'safe' | 'lead' | 'level' | 'close' | 'win' | 'gone' | 'none';
/** His history with the player in this cup (the profile's record of it). */
export type CupHist = 'first' | 'nogold' | 'gold' | 'perfect';
/** Something from the last race worth a word: a lot of wall, a fall, led every lap, a whisker, the race's best lap. */
export type CupBack = 'walls' | 'falls' | 'ledall' | 'close' | 'lap';
/** After a race: the table now (`first`: top after the first race), or a robot on top. */
export type CupRecap = 'first' | 'lead' | 'took' | 'lost' | 'chase' | 'robot';
/** The cup is over: the trophy (or none), and what else is true of it. */
export type CupEnd = {
  trophy: 'gold' | 'silver' | 'bronze' | 'none';
  perfect: boolean;
  firstGold: boolean;
  best: boolean;
};

/** What a race of a cup run noted about the player (kept with the run, for the next race's callbacks). */
export type CupNote = { quit?: true; walls?: number; falls?: number; ledAll?: true; close?: true; lap?: true };

/** The cup so far, as the director gets it for one race. */
export type CupSoFar = {
  cup: string;
  /** This race (1-based) of how many. */
  race: number;
  of: number;
  /** Points for each place (10, 8, 6, 4, 2, 1). */
  pts: readonly number[];
  /** Before this race, by slot: points and wins. */
  points: readonly number[];
  wins: readonly number[];
  hist?: CupHist;
  last?: CupLast;
  stand?: CupStand;
  rival?: { kart: number; fact: 'once' | 'all' | 'lead' };
  back?: readonly CupBack[];
  decide?: CupDecide;
  /** The player comes back to the cup after a break. */
  away?: true;
  /** His cup lines said earlier in this run: never again in it (a cup has few lines for each fact). */
  said?: readonly string[];
};

export function cupMood(seed: number, race: number): Mood {
  let h = Math.imul((seed ^ 0x7f4a7c15) >>> 0, 0x9e3779b1) ^ Math.imul(race + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return h % 3 === 2 ? 'nerd' : 'larrikin';
}

/** Slots best first: the most points, then the most wins, then `tie` (lower first: the latest race's place). */
export function rankCup(points: readonly number[], wins: readonly number[], tie: readonly number[]): number[] {
  return points
    .map((_, s) => s)
    .sort((a, b) => points[b] - points[a] || wins[b] - wins[a] || (tie[a] ?? 0) - (tie[b] ?? 0) || a - b);
}

/** How a place in a race reads: 1 won, 2 or 3 podium, the back of the field last, anything else the middle. */
export function lastOf(place: number, field: number, quit = false): CupLast {
  return quit ? 'quit' : place === 1 ? 'won' : place <= 3 ? 'podium' : place >= field ? 'last' : 'mid';
}

/** Where the player (slot 0) stands, before a race: on top alone, level at the top, a race's win away, or further. */
export function standOf(points: readonly number[], pts: readonly number[]): CupStand {
  const me = points[0],
    top = Math.max(...points.slice(1));
  if (me > top) return 'lead';
  if (me === top) return 'level';
  // Close: a win while the leader is second makes it up.
  return top - me < pts[0] - pts[1] + 1 ? 'close' : 'far';
}

/**
 * The last race: what it comes down to for the player. `safe`: nobody can catch them even if they come last and the
 * nearest wins; `lead`, `level`: ahead or level at the top; `close`: finishing first with the leader second wins it;
 * `win`: a win and some help (the leader at the back) could do it; `gone`: the cup is out of reach but a podium isn't;
 * `none`: nothing left to race for.
 */
export function decideOf(points: readonly number[], pts: readonly number[]): CupDecide {
  const best = pts[0],
    worst = pts[points.length - 1] ?? pts[pts.length - 1];
  const me = points[0],
    others = points.slice(1),
    top = Math.max(...others);
  if (others.every((o) => me + worst > o + best)) return 'safe';
  if (me > top) return 'lead';
  if (me === top) return 'level';
  if (me + best > top + pts[1]) return 'close';
  if (me + best > top + worst) return 'win';
  // A podium: fewer than three others are sure to stay ahead, even with the player winning and them at the back.
  const sure = others.filter((o) => o + worst > me + best).length;
  return sure < 3 ? 'gone' : 'none';
}

/** The player's place in the cup if the race in progress finished in this order (`place` by slot, 1-based). */
export function projectedPlace(so: CupSoFar, place: readonly number[]): number {
  const points = so.points.map((p, s) => p + (so.pts[(place[s] ?? so.points.length) - 1] ?? 0));
  const wins = so.wins.map((w, s) => w + (place[s] === 1 ? 1 : 0));
  return rankCup(points, wins, place).indexOf(0) + 1;
}

/**
 * After a race (not the last): the table with it counted. `before`/`after`: the player's place in the cup;
 * `leader`: the slot on top now.
 */
export function recapOf(race: number, before: number | null, after: number, leader: number): CupRecap {
  if (after === 1) return race === 1 ? 'first' : before === 1 ? 'lead' : 'took';
  if (before === 1) return 'lost';
  return leader > 0 ? 'robot' : 'chase';
}

/** The cup is over: the trophy, a perfect run, a first gold in this cup, a better finish than ever before. */
export function endOf(place: number, perfect: boolean, bestBefore: number | null): CupEnd {
  return {
    trophy: place === 1 ? 'gold' : place === 2 ? 'silver' : place === 3 ? 'bronze' : 'none',
    perfect,
    firstGold: place === 1 && bestBefore !== null && bestBefore > 1,
    best: bestBefore !== null && place < bestBefore && place > 1,
  };
}

/** His history with the player in a cup, from its record: runs, best place (1 gold) and perfect runs. */
export function histOf(rec: { runs: number; best: number; perfect: number } | null | undefined): CupHist {
  if (!rec || rec.runs <= 0) return 'first';
  if (rec.perfect > 0) return 'perfect';
  return rec.best === 1 ? 'gold' : 'nogold';
}
