// How long Reg takes to say something, from the real clips (clipTimes.ts, made by scripts/reg-voice/clip_times.py).
// Owner, 2026-11-26: "the cutoffs are a real problem". The director times every cue with these, so it knows when he
// will finish a sentence: nothing cuts him off but the start and the winner, and his hello ends before the start.
import { CLIP_S } from './clipTimes.ts';
import { LINE_BY_ID } from './lines.ts';
import { CHARS_PER_S, NOISE_S } from './cue.ts';
import type { Cue } from './director.ts';

/** A name clip (made by the name box, not in the table): about this long. */
export const NAME_S = 0.9;
/** The booth's gaps after each part of a cue (src/commentary/booth.ts). */
const GAP = { noise: 0.05, bridge: 0.15, who: 0.12, line: 0.12, q: 0.18 };

/**
 * How long a clip runs (s): its longest take, as the take played is picked later. A clip not voiced yet is estimated
 * from its words.
 */
export function clipSeconds(id: string): number {
  const t = Math.max(CLIP_S[id] ?? 0, CLIP_S[id + '.t2'] ?? 0, CLIP_S[id + '.t3'] ?? 0);
  if (t > 0) return t;
  if (id.startsWith('noise-')) return NOISE_S;
  const l = LINE_BY_ID.get(id);
  return l ? l.say.length / CHARS_PER_S + 0.3 : 0;
}

/** How long a whole cue takes to play, as the booth plays it (s). */
export function cueSpoken(c: Cue): number {
  let s = 0.02;
  if (c.w) s += clipSeconds('noise-' + c.w) + GAP.noise;
  if (c.b) s += clipSeconds(c.b) + GAP.bridge;
  if (c.nm) s += NAME_S + GAP.who;
  else if (c.k) s += clipSeconds(c.k) + GAP.who;
  s += Math.max(clipSeconds(c.c), c.x ? clipSeconds(c.x) : 0) + GAP.line;
  for (const q of c.q ?? []) s += (q.startsWith('@') ? NAME_S : clipSeconds(q)) + GAP.q;
  // A breath before each new sentence (the booth's BREATH_S).
  return s + (c.bk?.length ?? 0) * 0.35;
}

/** The first two words of a line, for "not two lines in a row that start the same way" ("That's the flag!" / "That's the race."). */
export function openerOf(id: string): string {
  const say = LINE_BY_ID.get(id)?.say ?? '';
  return say
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join(' ');
}

/**
 * The four-word runs in a line ("gorgeous bit of track"): a phrase heard once in a race isn't heard again, so a
 * bridge or a joke doesn't give away that his lines are written.
 */
export function phrasesOf(id: string): string[] {
  const w = (LINE_BY_ID.get(id)?.say ?? '')
    .toLowerCase()
    .replace(/[^a-z\s']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + 4 <= w.length; i++) out.push(w.slice(i, i + 4).join(' '));
  return out;
}

/** Words that make a line about a racer say "he": not for a racer Reg takes for a woman (names.ts, soundsFeminine). */
export const HE = /\b(he|him|his|himself|he's|he'll|he'd|bloke|son|lad|fella|boy|sir|gentleman)\b/i;
