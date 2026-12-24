// What Reg understands about the race, and what each line needs to be true before he says it.
// Owner, 2026-11-26: "he says a line and it doesn't really have context", "doesn't just bring up random stuff. He's got
// to feel like a real live commentator." The director keeps a running read of the race (this file's `Read`) and checks
// a line against it before saying it: "Nothing happening. Lovely." only when nothing is happening, "Last few corners."
// only in the last few corners, "Where was I?" only when something really cut him off.
import { CLIP_S } from './clipTimes.ts';
import type { Category } from './lines.ts';

/** What he can see right now. Seconds unless said otherwise. */
export type Read = {
  /** Since the last incident (a wall, a hit, a fall, the Yeti's foot) that matters or a lead change. */
  quietFor: number;
  /** Since any incident at all (anyone's). */
  incidentAgo: number;
  /** Since a human's incident he let go by without a word (Infinity: none lately). */
  missedAgo: number;
  /** Lead changes in the last 30 s, and since the last one. */
  leadChanges: number;
  leadChangeAgo: number;
  /** First and second close; the humans strung out; the same leader a while. */
  close: boolean;
  spread: boolean;
  steady: boolean;
  /** The leader's lap (1-based), the race's laps, how far round the current lap the leader is (0 to 1). */
  lap: number;
  laps: number;
  lapFrac: number;
  /** The kart this line is about has done this same kind of thing before this race. */
  repeat: boolean;
  /** The kart this line is about has been last this long. */
  lastFor: number;
  /** The track (canonical id). */
  track: string;
  /** What he said just before (the main line's kind), and how long ago that ended. */
  prevCat: Category | null;
  prevAgo: number;
  /** A race call cut his chat short this long ago (Infinity: not lately, or he has chatted since). */
  interruptedAgo: number;
  /** His last line was in his excited voice. */
  hot: boolean;
  /** For a transition: the kind of line it leads into. */
  next?: Category;
};

/** What a line needs. */
export type Need =
  /** Nothing has happened for a while (6 s) / for a good while (15 s). */
  | 'quiet'
  | 'calm'
  /** Something just happened (an incident in the last 5 s). */
  | 'incident'
  /** Something happened that he didn't call (a human's knock in the last 8 s). */
  | 'missed'
  /** First and second close; the field strung out; a few changes at the front. */
  | 'close'
  | 'spread'
  | 'swapped'
  /** Not the final lap; the final lap; well into it (the leader past halfway but not at the end yet; past 70%). */
  | 'notlate'
  | 'final'
  | 'home'
  | 'corners'
  | 'notcorners'
  /** Not in the first half lap ("all race", "since lap one"). */
  | 'notearly'
  /** A three-lap race; the leader on lap two of three. */
  | 'laps3'
  | 'lap2of3'
  /** The racer has done it before this race; has been last a good while (15 s). */
  | 'repeat'
  | 'longlast'
  /** Only where there is water to fall into. */
  | 'water'
  /** Follows one of his jokes / one of his yarns / his scenery chat. */
  | 'afterJoke'
  | 'afterStory'
  | 'afterNerd'
  /** Transitions: a race call cut his chat short; his last line was excited; leads into chat / into a knock. */
  | 'interrupted'
  | 'hot'
  | 'chatNext'
  | 'chaosNext';

const CHAT_NEXT: ReadonlySet<Category> = new Set([
  'colour',
  'story',
  'rant',
  'nerd',
  'sponsor',
  'cal',
  'arc',
  'tag',
  'known',
  'h2h',
  'champ',
  'name',
  'dusty',
  'last',
  'daily' as Category,
]);
const CHAOS: ReadonlySet<Category> = new Set(['hit', 'wall', 'fall', 'squash', 'again', 'shame', 'react']);
const JOKES: ReadonlySet<Category> = new Set(['colour', 'rant', 'last', 'nerd', 'simile', 'fastsim']);
const YARNS: ReadonlySet<Category> = new Set(['story', 'arc']);

/**
 * What each line needs (by id; a knackered day's "-k" copy of a line needs the same). Lines not listed need nothing
 * beyond their own fields (mood, track, phase, when...).
 */
export const NEEDS: Readonly<Record<string, readonly Need[]>> = {
  // Plain calls that say something about the race.
  'plain-5': ['calm'],
  'plain-7': ['quiet', 'notlate'],
  'plain-8': ['notlate'],
  'plain-9': ['calm'],
  'plain-10': ['notlate'],
  'plain-28': ['final', 'notcorners'],
  'plain-29': ['home'],
  'plain-30': ['corners'],
  'plain-k4': ['calm'],
  'plain-k13': ['home'],
  'plain-26': ['notlate'],
  'plain-27': ['notlate'],
  // His chat, where it says what the race is like.
  'colour-1': ['laps3'],
  'colour-21': ['lap2of3'],
  'colour-12': ['incident'],
  'colour-45': ['incident'],
  'colour-oops-2': ['missed'],
  'colour-35': ['close'],
  'colour-36': ['calm'],
  'colour-42': ['calm'],
  'colour-27': ['close'],
  'colour-37': ['spread'],
  'colour-11': ['quiet'],
  'colour-34': ['final'],
  'colour-tired-1': ['notlate'],
  'colour-28': ['quiet'],
  'story-7': ['quiet'],
  'story-8': ['quiet'],
  // Last place: having been there a while; miles back.
  'last-19': ['longlast'],
  'last-2': ['spread'],
  'last-7': ['longlast'],
  // Knocks that say "again".
  'wall-2': ['repeat'],
  'wall-8': ['repeat'],
  'wall-26': ['repeat'],
  'wall-24': ['notearly'],
  'colour-14': ['notearly'],
  'hero-fifty-1': ['notearly'],
  'pic-3': ['notearly'],
  'hit-11': ['repeat'],
  'again-9': ['repeat'],
  'fall-1': ['water'],
  // Lead calls: "swapped again", "as I was saying" (only after his scenery chat).
  'lead-easy-7': ['swapped'],
  'lead-15': ['afterNerd'],
  'lead-oops-2': ['notlate'],
  // Afterthoughts: after a joke, after a yarn.
  'after-1': ['afterJoke'],
  'after-3': ['afterJoke'],
  'after-6': ['afterJoke'],
  'after-7': ['afterJoke'],
  'after-8': ['afterJoke'],
  'after-9': ['afterJoke'],
  'after-11': ['afterStory'],
  'after-12': ['afterStory'],
  'after-k1': ['afterJoke'],
  'after-k6': ['afterJoke'],
  // Transitions back to chat. "Where was I?" only when something really did cut him off.
  'resume-1': ['chatNext'],
  'resume-2': ['chatNext', 'interrupted'],
  'resume-4': ['chatNext'],
  'resume-5': ['chatNext', 'interrupted'],
  'resume-6': ['chatNext'],
  'resume-7': ['chatNext'],
  'resume-8': ['chatNext', 'hot'],
  'resume-9': ['chatNext'],
  'resume-10': ['chatNext'],
  'resume-tired-1': ['chatNext', 'interrupted'],
  'resume-tired-2': ['chatNext'],
  'torace-5': ['chaosNext'],
};

/** Tracks with water to fall into. */
const WATER: ReadonlySet<string> = new Set(['coral-city-circuit']);

/** Whether a line can be said now. */
export function holds(id: string, r: Read): boolean {
  const needs = NEEDS[id] ?? NEEDS[id.replace(/-k$/, '')];
  if (!needs) return true;
  for (const n of needs) if (!need(n, r)) return false;
  return true;
}

function need(n: Need, r: Read): boolean {
  const final = r.lap >= r.laps;
  switch (n) {
    case 'quiet':
      return r.quietFor >= 6;
    case 'calm':
      return r.quietFor >= 15 && r.incidentAgo >= 10;
    case 'incident':
      return r.incidentAgo <= 5;
    case 'missed':
      return r.missedAgo <= 8;
    case 'close':
      return r.close;
    case 'spread':
      return r.spread;
    case 'swapped':
      return r.leadChanges >= 2;
    case 'notlate':
      return !final;
    case 'final':
      return final;
    case 'home':
      return final && r.lapFrac >= 0.5 && r.lapFrac < 0.8;
    case 'corners':
      return final && r.lapFrac >= 0.7;
    case 'notearly':
      return r.lap > 1 || r.lapFrac >= 0.4;
    case 'notcorners':
      return !final || r.lapFrac < 0.7;
    case 'laps3':
      return r.laps === 3;
    case 'lap2of3':
      return r.laps === 3 && r.lap === 2;
    case 'repeat':
      return r.repeat;
    case 'longlast':
      return r.lastFor >= 15;
    case 'water':
      return WATER.has(r.track);
    case 'afterJoke':
      return r.prevCat !== null && JOKES.has(r.prevCat) && r.prevAgo <= 4;
    case 'afterStory':
      return r.prevCat !== null && YARNS.has(r.prevCat) && r.prevAgo <= 4;
    case 'afterNerd':
      return r.prevCat === 'nerd' && r.prevAgo <= 15;
    case 'interrupted':
      return r.interruptedAgo <= 15;
    case 'hot':
      return r.hot;
    case 'chatNext':
      return r.next !== undefined && CHAT_NEXT.has(r.next);
    case 'chaosNext':
      return r.next !== undefined && CHAOS.has(r.next);
  }
}

/**
 * Plain calls about one racer: said after their name (or kart) unless he has just been talking about them.
 * "Still out front." is about the leader; "Right on the bumper." about whoever is second.
 */
export const SUBJECT: Readonly<Record<string, 'leader' | 'second'>> = {
  'plain-11': 'leader',
  'plain-12': 'leader',
  'plain-13': 'leader',
  'plain-14': 'leader',
  'plain-15': 'leader',
  'plain-16': 'leader',
  'plain-k7': 'leader',
  'plain-19': 'second',
};

/**
 * Little reactions, by what they suit: a knock from an item ("Unlucky.") is not a driving error ("Easy, tiger.").
 * A reaction not listed suits anything.
 */
export const REACT_ON: Readonly<Record<string, readonly ('wall' | 'hit' | 'fall')[]>> = {
  'react-3': ['wall', 'fall'],
  'react-5': ['wall'],
  'react-6': ['wall', 'fall'],
  'react-7': ['wall'],
  'react-9': ['wall', 'fall'],
  'react-11': ['hit', 'fall'],
  'react-12': ['wall'],
  'react-14': ['wall', 'fall'],
  'react-k6': ['wall', 'fall', 'hit'],
};

/**
 * Has this clip been voiced? A line written but not voiced yet is never picked (the game would play nothing). With no
 * clips at all (a fresh checkout), or REG_ALL_LINES=1 (to hear what new lines will do in a test transcript), every
 * line counts.
 */
const VOICED =
  Object.keys(CLIP_S).length > 0 &&
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.REG_ALL_LINES !== '1';
export function voiced(id: string): boolean {
  return !VOICED || CLIP_S[id] !== undefined;
}
