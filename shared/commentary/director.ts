// Reg's director: picks what Reg says, and when, in a multiplayer race or a Single Player cup race.
// Plain code, no AI: it runs on the race server next to the simulation, reads the race and its events each tick and
// now and then returns a cue. The server sends each cue to every player; the game plays the matching clip.
//
// - One voice at a time. A cue can cut in only on a lower-priority line (win 4, photo finish and comeback 3, lead
//   change 2 or 3 on the final lap, last lap 2, Yeti stomp 2 or 3 on the leader, item hit 1 or 2 on the leader,
//   fall and big wall hit 1, chat 0). Anything else that happens while he is talking goes by: stale news is worse
//   than none.
// - Quiet for a while: he fills it (the pub, a dig at whoever is last, a racing-days story, a rant, on nerd
//   days the track, once a race a thank-you to the sponsor).
//   which lines its player has heard lately, and he avoids those for the whole lobby (`avoid`).
//   "twice now", uneven gaps, and saying who he means (a name clip, or the kart).
// - A cue carries a clean line and, when there is one, a crude one; each player's Clean setting picks. The hardest
//   lines (level 2) only ever go to a racer wearing a Snorkel Explorer.
// - Mostly the humans: he barely bothers with the CPUs. First-timers are never roasted: they get encouragement.
import { LINES, LINE_BY_ID, type Line, type Category, type Mood, type Voice } from './lines.ts';
import { CHARS_PER_S, cueSeconds, type Noise } from './cue.ts';
import { soundsFeminine, nameQuirk, type NameQuirk } from './names.ts';
import { clipSeconds, cueSpoken, openerOf, phrasesOf, HE } from './timing.ts';
import { moodOfDay } from './mood.ts';
import { holds, voiced, SUBJECT, REACT_ON, NEEDS, type Read } from './context.ts';
import { projectedPlace, rankCup, type CupSoFar, type CupNote, type CupRecap, type CupEnd } from './cup.ts';
/** A line that needs something true (context.ts): it says something about the race, not just filler. */
const NEEDS_ANY = (id: string) => !!(NEEDS[id] ?? NEEDS[id.replace(/-k$/, '')]);
import { TICK_RATE, ranking, currentLap, type RaceState, type RaceEvent } from '../sim/race.ts';
import { ITEM_ID_MASK } from '../sim/items.ts';
import { COUNTDOWN_SECONDS } from '../sim/countdown.ts';

export { cueSeconds };

export type CommentaryKart = {
  human: boolean;
  /** Display name (humans only), for the gentleman quirk, names he can't say, and his mate Dusty Merkin. */
  name?: string;
  /** Wearing a Snorkel Explorer (checked NFT avatar). */
  snorkel?: boolean;
  /** The tag on their nameplate (up to three letters or digits). */
  tag?: string;
  /** Their first online race: never roasted. */
  rookie?: boolean;
  /** Online races won in a row coming into this one. */
  streak?: number;
  /** The kart they drive (humans and CPUs): he can say its name before a line ("The Ice Shark."). */
  kartId?: string;
  /** The voices he has a clip of this racer's name in. */
  nameVoices?: readonly Voice[];
  /** What the release ledger says about this racer (humans only; looked up as the race locks). */
  facts?: KartFacts;
};
/**
 * A racer's record in the release ledger (counted online races before this one). From the server, never from the player.
 * `h2h`: the last race this racer had with each other human in this race (by kart index): did this one finish ahead.
 */
export type KartFacts = {
  races: number;
  wins: number;
  today: number;
  winsToday: number;
  streak: number;
  last?: { place: number; field: number; hoursAgo: number };
  here: { races: number; wins: number };
  h2h?: { kart: number; won: boolean }[];
};
export type DirectorSetup = {
  trackId: string;
  laps: number;
  seed: number;
  mood: Mood;
  karts: CommentaryKart[];
  /** When the race starts (epoch ms): his day and time in Queensland, his storyline, yesterday's mood. Absent: none of that. */
  now?: number;
  /** He is already in the booth (he hosted the lobby, or this is the same lobby's next race): never late. */
  here?: true;
  /**
   * The night's fresh lines that fit this race (the nightly writers' room, shared/progression/regDaily.ts): their clip id, the
   * voice they were made in, and the kart of the racer one is about (said after that racer's name), if any.
   */
  daily?: readonly { id: string; voice: Voice; kart?: number }[];
  /** Lines the players in this race have heard lately: he says something else when he can. */
  avoid?: readonly string[];
  cup?: CupSoFar;
  /** How long before "Go" his hello is said (s): the countdown, or the opening shot and the countdown in a cup race. */
  helloS?: number;
};
export type Cue = {
  c: string;
  x?: string;
  w?: Noise;
  b?: string;
  p: number;
  n?: number;
  q?: string[];
  k?: string;
  nm?: Voice;
  r?: 1;
  tk?: number;
  /** `q` may hold "@<kart>": that racer's name clip in voice `v` (else their kart's). `u`: under his breath (quiet). */
  v?: Voice;
  u?: 1;
  /** Parts of `q` (by index) that start a new sentence: the booth takes a breath before them. */
  bk?: number[];
  ur?: 1;
};

/**
 * A quiet stretch this long (s) gets filled: from the minimum up to minimum + span, mostly at the short end, so it is
 * never a metronome; sooner on a nerd day (he can't help himself).
 */
const IDLE_MIN = 6,
  IDLE_SPAN = 14,
  NERD_IDLE_MIN = 5;
const OPENS = 3,
  HELLO_S = 4.6,
  BREATH_S = 0.25,
  HOLD_S = 3,
  TENSE_S = 3.2,
  NOISE_MAX = 3;
const PLOT_NOISE: ReadonlySet<Noise> = new Set(['door', 'flush', 'earpiece', 'creak']);
const CAT_MAX: Partial<Record<Category, number>> = {
  explorer: 3,
  climb: 3,
  chase: 2,
  away: 2,
  comeback: 2,
  colour: 4,
  hit: 4,
  wall: 3,
  rant: 2,
  story: 2,
  rookie: 3,
  shame: 2,
  lead: 6,
  last: 2,
  react: 3,
  again: 2,
  storm: 1,
};
const CAT_GAP: Partial<Record<Category, number>> = {
  comeback: 30,
  colour: 15,
  nerd: 20,
  rookie: 20,
  rant: 30,
  story: 30,
  hit: 6,
};
const CHAT: ReadonlySet<Category> = new Set([
  'colour',
  'story',
  'rant',
  'nerd',
  'sponsor',
  'cal',
  'arc',
  'tag',
  'tagend',
  'sheepish',
  'wear',
  'producer',
  'dunnyout',
  'after',
  'known',
  'h2h',
  'champ',
  'name',
  'dusty',
  'explorer',
]);
const DRY_HIT = 0.5;
/**
 * Cup races (linesCup.ts): at most this many cup bits early in a race besides the grid's; at most this many calls of
 * the table as it stands, this far apart (s), each on a place in the cup held this long (s), none in the first while.
 */
const CUP_BITS = 2,
  CUP_LIVE_MAX = 2,
  CUP_LIVE_GAP = 25,
  CUP_LIVE_HOLD = 4,
  CUP_LIVE_FROM = 20;
/** Lines to a crowd ("you lot", "legends"): not when there is only one human to hear him (a cup race). */
const CROWD = /\b(you lot|legends)\b/i;
/** A Snorkel Explorer's win and lead: this often they get one of his warm lines (the 'explorer' category). */
const EXPLORER_WIN = 0.7,
  EXPLORER_LEAD = 0.45;
/** The first chat comes this long (s) after the start; any line holds the next chat off for at least this long after it ends (s). */
const FIRST_CHAT = 7,
  AFTER = 1.5;
/** A new leader must hold the lead this long (s) before it is called, and lead calls are this far apart (s). */
const LEAD_HOLD = 1.2,
  LEAD_GAP = 8;
/**
 * Calling the race as it is (linesRace.ts). Gaps in seconds (from the leader's pace). CHASE: second gets within
 * CHASE_NEAR of the leader having been CHASE_FAR back in the last STORY_WINDOW; AWAY: the reverse. CLIMB_HOLD: a human
 * holds a new second or third this long before it is called; CLIMB_KART_GAP between two for the same racer. PICTURE:
 * this share of plain calls says where the front two stand instead, at most every PICTURE_GAP. PLACED_S: a human home
 * after the winner is called if he is free within this long.
 */
/** Callbacks: to a knock he called this long ago (s), at least CALLBACK_MIN ago; this often. Verdict: this often; chaos at this many knocks to humans. */
/** The build-up to the flag: from this far round the final lap. */
const FINALE_FRAC = 0.8;
const HYPE_COOL = 1.6,
  MUTTER_QUIET = 4;
/** Where-they-stand words ("Leads the way.", "Right behind.") can come round again, this far apart (s). */
const REUSE_S = 40;
/** A human not mentioned for this long (s; from the start) gets a word, once a race. */
const CHECKIN_S = 45,
  CHECKIN_GAP = 40;
/** Who got the best start: not before this (s), the first corners sort it out. */
const START_CALL_S = 7;
/** A ledger fact straight after a call about that racer: this often. */
const KNOWN_AFTER = 0.5;
const CALLBACK_S = 90,
  CALLBACK_MIN = 8,
  CALLBACK = 0.65,
  VERDICT = 0.75,
  CHAOS_KNOCKS = 10;
const CHASE_NEAR = 1,
  CHASE_FAR = 2.5,
  STORY_WINDOW = 15,
  STORY_GAP = 25,
  CLIMB_HOLD = 2.5,
  CLIMB_KART_GAP = 20,
  PICTURE = 0.45,
  PICTURE_GAP = 25,
  PLACED_S = 8;
const EARLY_S = 12,
  EARLY_HOLD = 2.5,
  FINAL_LEAD_GAP = 4,
  CONT_S = 10,
  BUSY_S = 4,
  LONG_S = 4.5,
  YARN_QUIET = 6,
  OFF_RACE_GAP = 12,
  BATTLE_S = 20;
/** Lines about a racer that say who first (unless he has just been talking about them). */
const NAMED: ReadonlySet<Category> = new Set([
  'lead',
  'comeback',
  'hit',
  'wall',
  'fall',
  'squash',
  'shame',
  'last',
  'react',
  'again',
  'rivals',
  'runaway',
  'wincome',
  'win',
  'photo',
  'honk',
  'parked',
  'wrongway',
  'rookie',
  'dusty',
  'explorer',
  'tag',
  'startlead',
  'checkin',
]);
/** A line that won't name anyone ("Someone got hit.", "Well done, whoever that was."): no name before it. */
const ANON = /^(someone|somebody)\b|\bwhoever (that|it) was\b/i;
const BEER = /\b(beers?|schooners?|pints?|ales?|lagers?|stubb(y|ies)|cold ones?|drinks?|bar tab)\b/i;
/** A line that opens with a sound of its own ("Oh, he's done him!", "Ooh, that'll sting."). */
const INTERJECTION = /^(oh|ooh|ah|aah|ha|haha|whoa|woah|oof|ouch|aw|hmm|eh|ugh|wow)\b/i;
/** Joined on as a sentence of its own (a breath before it): a callback, the verdict, the sign-off, the sponsor. */
const NEW_SENTENCE: ReadonlySet<Category> = new Set(['callback', 'verdict', 'signoff', 'sponsor', 'known']);
/** Lines after which a racer's name starts a new sentence ("Last lap! ... Carl. Leads the way."). */
const SENTENCE_BEFORE: ReadonlySet<Category> = new Set(['lastlap', 'lapcall', 'finale']);
/** Calls that always say who, even straight after a line about the same racer: the winner, a comeback. */
const ALWAYS_NAME: ReadonlySet<Category> = new Set(['win', 'wincome', 'comeback', 'photo']);
/** The knocks (and what he says about them): marking one called. */
const KNOCKS: ReadonlySet<Category> = new Set(['hit', 'wall', 'fall', 'squash', 'shame', 'again', 'react', 'rookie']);
/** Chat that is off the race (his life, the pub, the sponsor): not two in a row while things are happening. */
const OFF_RACE: ReadonlySet<Category> = new Set([
  'colour',
  'story',
  'rant',
  'nerd',
  'sponsor',
  'producer',
  'cal',
  'arc',
  'sheepish',
  'wear',
  'dunnyout',
  'after',
  'tag',
  'tagend',
  'known',
  'h2h',
  'champ',
  'name',
]);
/** Yarns that only fit a quiet race when they are long. */
/** Off the race and off the racers: his life, the pub, the sponsor. Bits about the racers here are their race too. */
const LIFE: ReadonlySet<Category> = new Set([
  'colour',
  'story',
  'rant',
  'nerd',
  'sponsor',
  'producer',
  'cal',
  'arc',
  'sheepish',
  'wear',
  'dunnyout',
  'after',
]);
const YARN: ReadonlySet<Category> = new Set(['colour', 'story', 'rant', 'nerd', 'arc', 'cal']);
/** No calls for this long after the start (s): the grid shuffles. */
const SETTLE = 3;
/** A wall hit counts as big at this speed fraction (scrape intensity is speed/30 m/s) and the same kart waits this long (s). */
const BIG_WALL = 0.8,
  WALL_KART_GAP = 10;
/** Minimum gap (s) between two calls of the same kind. */
const KIND_GAP: Partial<Record<Category, number>> = {
  hit: 5,
  wall: 12,
  fall: 5,
  squash: 3,
  shame: 20,
  pump: 20,
  rookie: 25,
};
/**
 * Small stuff (priority 1: a hit, a wall, a fall) waits this long (s) after his last line ends, and he lets this
 * share of it go by: busy on a larrikin day, lazy when knackered, distracted by the scenery on a nerd day.
 */
const BREATH: Record<Mood, number> = { larrikin: 3.5, knackered: 5, nerd: 4.5 };
const SKIP_SMALL: Record<Mood, number> = { larrikin: 0.15, knackered: 0.45, nerd: 0.55 };
const CPU_SKIP_SMALL = 0.9,
  CPU_LEAD_CALL = 0.35;
/** Moments that roast a racer: a first-timer gets an encouraging 'rookie' line instead. */
const ROASTS: ReadonlySet<Category> = new Set(['wall', 'fall', 'hit', 'last', 'shame', 'squash']);
/** A runner-up this close (ticks) behind the winner is a photo finish. */
const PHOTO_TICKS = 40;
/** A leader this far ahead (laps) of second place is running away with it. */
const RUNAWAY_LAPS = 0.22;
/** Two humans swapping places this many times inside this window (s) are a rivalry. */
const RIVAL_SWAPS = 3,
  RIVAL_WINDOW = 30;
const PLAIN: Record<Mood, number> = { larrikin: 0.3, knackered: 0.4, nerd: 0.2 };
const STEADY_GAP = 25,
  FILLER_GAP = 30,
  STEADY_S = 12,
  CLOSE_LAPS = 0.012,
  SPREAD_LAPS = 0.45;
const LONG_QUIET = 0.12,
  QUICK = 0.15,
  AFTERTHOUGHT = 0.2,
  REACT = 0.3,
  REACT_GAP = 12,
  AGAIN = 0.45;
/**
 * Who he means. Before a line about a racer he may say their name (a clip made by the name box) or, without one,
 * their kart. How often, by what the line is; the same racer is not named twice within NAME_GAP s.
 */
const SAY_NAME: Partial<Record<Category, number>> = {
  win: 1,
  wincome: 1,
  comeback: 1,
  champ: 0.8,
  runaway: 0.7,
  lead: 0.6,
  shame: 0.6,
  squash: 0.5,
  last: 0.5,
  hit: 0.45,
  wall: 0.45,
  fall: 0.45,
};
const SAY_KART: Partial<Record<Category, number>> = {
  win: 0.5,
  wincome: 0.5,
  comeback: 0.4,
  lead: 0.35,
  runaway: 0.35,
  last: 0.3,
  squash: 0.25,
  shame: 0.25,
  hit: 0.2,
  wall: 0.2,
  fall: 0.2,
};
const NAME_GAP = 8,
  PREFIX_S = 1.1;
/**
 * He knows you (phase 1). Chances of each once-a-race bit when its quiet stretch comes: what the ledger says about up to
 * KNOWN_MAX humans, two racers who met before, the day and time, his storyline, the morning after, being worn out.
 */
const KNOWN = 0.7,
  KNOWN_MAX = 2,
  H2H = 0.6,
  CAL = 0.35,
  ARC = 0.35,
  SHEEPISH = 0.8,
  WEAR = 0.6,
  WEAR_RACES = 6;
/** The night's fresh lines: this share of races gets one, two at most; one about a racer here is preferred. */
const DAILY = 0.75,
  DAILY_MAX = 2;
/** The booth: turning up late (share of races), the dunny (share of races, how long he is away), the producer before the sponsor. */
const LATE = 0.05,
  LATE_AT = 10,
  LATE_SPAN = 8,
  DUNNY = 0.06,
  DUNNY_S = 16,
  PRODUCER = 0.4;
/** Under his breath in a close finish: checked each half second, at most this many, this far apart (s). */
const MUTTER = 0.2,
  MUTTER_MAX = 2,
  MUTTER_GAP = 12;
/** He notices: parked this long (s) after the start, going backwards this far (laps) over a second; a horn answered this often. */
const PARKED_S = 4,
  WRONG_LAPS = 0.012,
  HONK = 0.5,
  HONK_MAX = 2,
  HONK_GAP = 20;
/** Queensland time (UTC+10, no daylight saving): where Reg is. */
const QLD_MS = 10 * 3600_000;
/** A name he won't attempt is spelled out when it has this many letters and digits. */
const SPELL_MIN = 3,
  SPELL_MAX = 9;
const DUSTY = /^\s*dusty[\s_.-]*merkin\s*$/i;
const BRIDGE_CUTIN = 0.7,
  BRIDGE_TORACE = 0.4,
  BRIDGE_RESUME = 0.4,
  BRIDGE_WINDOW = 6;
const HYPE_ALWAYS: ReadonlySet<Category> = new Set([
  'go',
  'win',
  'wincome',
  'photo',
  'comeback',
  'dusty',
  'fastopen',
  'fastsim',
  'finale',
]);
const HYPE_LEAD_GAP = 14,
  AFTER_HOT = 3,
  BRIDGE_RESUME_HOT = 0.7;
type Energy = 'hype' | 'calm';
/** Moments that never get a transition in front of them. */
const NO_BRIDGE: ReadonlySet<Category> = new Set([
  'signon',
  'go',
  'signoff',
  'win',
  'wincome',
  'photo',
  'tagword',
  'tagend',
  'cutin',
  'torace',
  'resume',
  'plain',
  'react',
  'after',
  'again',
  'kart',
  'spell',
  'spellopen',
  'spellend',
  'known',
  'h2h',
  'h2htail',
  'cal',
  'arc',
  'sheepish',
  'late',
  'dunnyout',
  'dunnyback',
  'producer',
  'mutter',
  'wear',
  'honk',
]);

type Moment = { cat: Category; p: number; kart: number; item?: number; walls?: number };
type SayOpts = {
  p: number;
  kart?: number;
  noise?: Noise;
  only?: readonly Line[];
  item?: number;
  walls?: number;
  moment?: Category;
  /** Only lines this short (s, from the real clips): his hello before the start, chat when the race is tight. */
  maxS?: number;
  /** 'plain' lines: what is true right now. */
  when?: ReadonlySet<NonNullable<Line['when']>>;
  /** Excited or measured (ignored on a knackered day, and where the moment has no line in that voice). */
  energy?: Energy;
};

export class Director {
  private readonly s: DirectorSetup;
  private readonly fem: boolean[];
  /** Names he can't say or that are spelled wrong (humans only), and who has had their name or tag remarked on. */
  private readonly quirk: (NameQuirk | undefined)[];
  private readonly named = new Set<number>();
  private readonly tagged = new Set<number>();
  private readonly welcomed = new Set<number>();
  private readonly dusty: number;
  private rng: number;
  private readonly used = new Set<string>();
  /** Tick the line now playing ends on, and its priority. */
  private busyUntil = 0;
  private busyP = -1;
  private nextIdle = FIRST_CHAT * TICK_RATE;
  private leader = -1;
  private leaderSince = 0;
  private lastLeadCall = -1e9;
  private called = -1;
  private lastLapDone = false;
  private winDone = false;
  private winTick = 0;
  private photoDone = false;
  private sponsorDone = false;
  private runawayDone = false;
  private rivalsDone = false;
  private champDone = false;
  private dustyDone = false;
  private explorerDone = false;
  private stormDone = false;
  private wakeDone = false;
  private idleCount = 0;
  private readonly lastKind = new Map<Category, number>();
  private readonly cheers = new Map<number, number>();
  private readonly wallAt: number[];
  private readonly walls: number[];
  /** Worst place each kart has been in since the start settled (1-based), for comebacks. */
  private readonly worst: number[];
  /** Who was ahead in each pair of humans last tick, and when they swapped. */
  private readonly pairAhead = new Map<string, boolean>();
  private readonly swaps = new Map<string, number[]>();
  private tick = 0;
  /** The last line: was it chat (priority 0), when it ends, and whether it had a transition. */
  private lastChat = false;
  private lastEnd = -1e9;
  private lastBridged = false;
  private phase: 'early' | 'mid' | 'late' = 'early';
  /** Was his last line in the excited voice, and when he last shouted about a lead change. */
  private hot = false;
  private lastHypeLead = -1e9;
  /** Lines this lobby has heard lately. */
  private readonly avoid: ReadonlySet<string>;
  /** When an afterthought is due (0: none), whether the next quiet-stretch line comes sooner, his last little reaction. */
  private afterDue = 0;
  private soon = false;
  private lastReact = -1e9;
  /** How often each racer has had each kind of call, and who he last named, when. */
  private readonly calls = new Map<string, number>();
  private lastNamed = -1;
  private lastNamedAt = -1e9;
  private readonly spelled = new Set<number>();
  /** He knows you: who has had a ledger remark, and the once-a-race bits. */
  private readonly known = new Set<number>();
  private h2hDone = false;
  private calDone = false;
  private arcDone = false;
  private sheepDone = false;
  private wearDone = false;
  /** The booth: turning up late (the tick he walks in, 0 not late), away on the dunny until, and whether the lead changed meanwhile. */
  private lateAt = 0;
  private dunnyPlan = false;
  private awayUntil = 0;
  private awayLead = false;
  private mutters = 0;
  private lastMutter = -1e9;
  /** He notices: since when each kart has sat still, its progress a second ago, who has been called parked or wrong way. */
  private readonly stillSince: number[];
  private readonly lastTotal: number[];
  private readonly noticed = new Set<string>();
  private honks = 0;
  private lastHonk = -1e9;
  /** Was his last quiet-stretch line one of the once-a-race personal bits. */
  private onceLast = false;
  private dailySaid = 0;
  /** How often each kind of line has been said this race, and when last (tick). */
  private readonly catCount = new Map<Category, number>();
  private readonly catAt = new Map<Category, number>();
  /** How the last line started (not two in a row the same way), his noises so far this race. */
  private readonly opens: string[] = [];
  private readonly phrases = new Set<string>();
  private readonly catOpens = new Map<Category, Set<string>>();
  private readonly noisesUsed = new Set<Noise>();
  private noiseCount = 0;
  /** A moment that came while he was talking: called when he finishes, if it is still fresh (the tick it happened). */
  private held: (Moment & { at: number }) | null = null;
  /** Sno-Fi's blizzard broke (tick), waiting for him to finish his sentence; -1 none. */
  private stormAt = -1;
  /** The final lap, still racing: chat only if it is short. */
  private tense = false;
  /** What he understands about the race right now (context.ts), refreshed each tick. */
  private read: Read = {
    quietFor: 99,
    incidentAgo: 99,
    missedAgo: Infinity,
    leadChanges: 0,
    leadChangeAgo: 99,
    close: false,
    spread: false,
    steady: false,
    lap: 1,
    laps: 1,
    lapFrac: 0,
    repeat: false,
    lastFor: 0,
    track: '',
    prevCat: null,
    prevAgo: 99,
    interruptedAgo: Infinity,
    hot: false,
  };
  /** Knocks in the last 30 s (a wall, a hit, a fall, the Yeti's foot): who, what, whether a human's, whether he called it. */
  private readonly incidents: { at: number; kart: number; cat: Category; human: boolean; called: boolean }[] = [];
  /** How many of each knock each racer has had this race ("kart:cat"). */
  private readonly knocks = new Map<string, number>();
  /** When the lead changed hands lately (ticks), when each kart went last (-1: not last). */
  private readonly leadChangesAt: number[] = [];
  private readonly lastSince: number[];
  /** Who his last line was about (-1: nobody) and when it ended: the next line about them needs no name. */
  private lastSubj = -1;
  private lastSubjAt = -1e9;
  /** His last line's kind and when it ended; whether it was chat off the race; a race call cutting his chat short. */
  private prevCat: Category | null = null;
  private prevEnd = -1e9;
  private prevChat = false;
  private offRaceLast = false;
  private interruptedAt = -1e9;
  /** When he last told you about a fight at the front (a close call, a lead change, two swapping places). */
  private battleAt = -1e9;
  /** Who has had their comeback called. */
  private readonly comebacks = new Set<number>();
  /** The race each second for the last while: the leader's progress, the gap to second (laps). */
  private readonly samples: { t: number; lead: number; gap: number }[] = [];
  /** Each kart's place (1-based), since when, and the place he last called (or started in) for it. */
  private readonly place: number[];
  private readonly placeSince: number[];
  private readonly placeCalled: number[];
  private readonly climbAt: number[];
  private chaseAt = -1e9;
  private awayAt = -1e9;
  private pictureAt = -1e9;
  private placesSet = false;
  private steadyAt = -1e9;
  private fillerAt = -1e9;
  /** The race as a story: knocks he called on each racer (for a callback), lap two's call, how the race went (the verdict). */
  private readonly calledKnock = new Map<number, { cat: 'wall' | 'hit'; at: number }>();
  private readonly callbacks = new Set<number>();
  private readonly mentioned: number[];
  private readonly checkedIn = new Set<number>();
  private checkinAt = -1e9;
  private finaleDone = false;
  private readonly saidAt = new Map<string, number>();
  private lastSubjSaid = false;
  private beerLast = false;
  private noiseLast = false;
  private rivalPair: [number, number] | null = null;
  private afterFor = '';
  private countdowns = 0;
  private lapStartAt = -1e9;
  private lapSeen = 0;
  private lapCallDone = false;
  private leadChangeCount = 0;
  private knockCount = 0;
  private finishGap = Infinity;
  /** Humans home after the winner whose place he has called. */
  private readonly placedDone = new Set<number>();
  /** One human to hear him: nothing said to a crowd. */
  private readonly solo: boolean;
  /** A cup race: the cup bits said this race (by kind), the table calls, the player's place in the cup as it stands. */
  private readonly cupSaid = new Set<string>();
  private cupBits = 0;
  private cupLiveCount = 0;
  private cupLiveAt = -1e9;
  private cupProj = 0;
  private cupProjSince = 0;
  /** Ticks raced, and ticks the player (kart 0) led, for the cup's notes on the race. */
  private raceTicks = 0;
  private ledTicks = 0;

  constructor(setup: DirectorSetup) {
    // The ledger outranks what a player's game says about them: first-timers and win streaks.
    const karts = setup.karts.map((k) => (k.facts ? { ...k, rookie: k.facts.races === 0, streak: k.facts.streak } : k));
    this.s = { ...setup, karts };
    this.fem = karts.map((k) => k.human && soundsFeminine(k.name));
    // A first-timer's spelling is never teased (names he can't say are on him, so those stay).
    this.quirk = karts.map((k) => {
      const q = k.human && !DUSTY.test(k.name ?? '') ? nameQuirk(k.name) : undefined;
      return q === 'spell' && k.rookie ? undefined : q;
    });
    this.dusty = karts.findIndex((k) => k.human && DUSTY.test(k.name ?? ''));
    this.wallAt = karts.map(() => -1e9);
    this.walls = karts.map(() => 0);
    this.worst = karts.map(() => 0);
    this.stillSince = karts.map(() => -1);
    this.lastTotal = karts.map(() => 0);
    this.lastSince = karts.map(() => -1);
    this.mentioned = karts.map(() => 0);
    this.place = karts.map(() => 0);
    this.placeSince = karts.map(() => 0);
    this.placeCalled = karts.map(() => 99);
    this.climbAt = karts.map(() => -1e9);
    this.rng = (setup.seed ^ 0x2e9c1b7d) >>> 0;
    this.avoid = new Set(setup.avoid ?? []);
    // Some races he turns up late; once in a while he ducks out to the dunny.
    if (this.rand() < LATE && !setup.here) this.lateAt = Math.round((LATE_AT + this.rand() * LATE_SPAN) * TICK_RATE);
    this.dunnyPlan = setup.laps >= 2 && this.rand() < DUNNY;
    this.solo = karts.filter((k) => k.human).length === 1;
  }

  /** As the countdown starts: Reg says hello. */
  grid(): Cue | null {
    if (this.lateAt) return null;
    // His hello ends before "And they're off!": only one that fits the countdown (in a cup race, the opening shot too).
    const helloS = this.s.helloS ?? COUNTDOWN_SECONDS,
      fits = HELLO_S + helloS - COUNTDOWN_SECONDS;
    const noise = this.s.mood === 'knackered' ? this.pick(['yawn', 'righto', 'sigh'] as const) : undefined;
    const room = fits - (noise ? clipSeconds('noise-' + noise) + 0.05 : 0);
    const c = this.s.cup
      ? this.cupGrid(this.s.cup, fits)
      : this.take(this.say('signon', { p: 1, noise, maxS: room }) ?? this.say('signon', { p: 1, maxS: fits }));
    // He says it during the countdown: the race's clock starts at "Go", so his booth is free from then.
    this.busyUntil = Math.max(0, this.busyUntil - helloS * TICK_RATE);
    this.lastEnd = this.busyUntil;
    return c;
  }

  /** After each simulation step. Returns at most one cue. */
  step(race: RaceState, events: readonly RaceEvent[]): Cue | null {
    return this.take(this.step0(race, events));
  }

  /**
   * Which recording to play when a line has several takes: the same for everyone in the race, different from race to
   * race. (Not from his dice: adding a take never changes what he says.)
   */
  private take(c: Cue | null): Cue | null {
    if (!c) return c;
    c.tk = (((Math.imul(this.s.seed ^ 0x51ed270b, 0x9e3779b1) >>> 0) + Math.imul(this.tick + 1, 0x85ebca6b)) >>> 0) % 6;
    if (c.p >= 4 || c.c.startsWith('go-')) c.ur = 1;
    // another voice is dropped, and a new sentence joined on gets a breath before it.
    if (c.q?.length) {
      const main = LINE_BY_ID.get(c.c)?.voice;
      const keep: string[] = [];
      for (const id of c.q) {
        const l = LINE_BY_ID.get(id);
        if (l && main && l.voice !== main && !['tagword', 'spell'].includes(l.cat)) break;
        keep.push(id);
      }
      // A dangling name or "And..." with nothing after it goes too.
      if (keep.length < c.q.length)
        while (keep.length && (keep[keep.length - 1].startsWith('@') || LINE_BY_ID.get(keep[keep.length - 1])?.trail))
          keep.pop();
      c.q = keep;
      if (!c.q.length) delete c.q;
      const bk = (c.q ?? []).flatMap((id, i) => {
        const prev = i ? c.q![i - 1] : c.c,
          pl = LINE_BY_ID.get(prev),
          l = LINE_BY_ID.get(id);
        return (id.startsWith('@') && pl && SENTENCE_BEFORE.has(pl.cat)) || (l && NEW_SENTENCE.has(l.cat)) ? [i] : [];
      });
      if (bk.length) c.bk = bk;
    }
    // How long it really takes him (the clips' own lengths, not a guess from the words): nothing is said over it, and
    // everything that was timed from the old guess moves with it.
    const end = this.tick + Math.ceil((cueSpoken(c) + BREATH_S) * TICK_RATE),
      d = end - this.busyUntil;
    if (d) {
      if (this.nextIdle >= this.busyUntil) this.nextIdle += d;
      if (this.afterDue >= this.busyUntil) this.afterDue += d;
      if (this.awayUntil >= this.busyUntil) this.awayUntil += d;
      this.busyUntil = end;
      this.lastEnd = end;
    }
    this.opens.push(openerOf(c.c));
    if (this.opens.length > OPENS) this.opens.shift();
    for (const id of [c.c, c.b, ...(c.q ?? [])])
      if (id && !id.startsWith('@')) {
        for (const g of phrasesOf(id)) this.phrases.add(g);
        const k = LINE_BY_ID.get(id)?.cat;
        if (k) {
          let s = this.catOpens.get(k);
          if (!s) this.catOpens.set(k, (s = new Set()));
          s.add(openerOf(id));
        }
      }
    // What he just said, for the next line's context: its kind, who it was about, whether a race call cut his chat short.
    const t = this.tick,
      S = TICK_RATE;
    // An afterthought belongs straight after its own line: anything else said first and it's gone.
    if (c.c !== this.afterFor && LINE_BY_ID.get(c.c)?.cat !== 'after') this.afterDue = 0;
    const spoken = [c.c, ...(c.q ?? [])].filter((id) => !id.startsWith('@') && !id.startsWith('noise-'));
    const cat = LINE_BY_ID.get(c.c)?.cat ?? null,
      lastCat = LINE_BY_ID.get(spoken[spoken.length - 1] ?? '')?.cat ?? cat;
    const chat = c.p === 0 && !!cat && OFF_RACE.has(cat);
    if (c.p >= 1 && this.prevChat && t - this.prevEnd <= 1.5 * S) this.interruptedAt = t;
    if (chat) this.interruptedAt = -1e9;
    this.noiseLast = !!c.w;
    this.beerLast = [c.b, c.c, ...(c.q ?? [])].some((id) => !!id && BEER.test(LINE_BY_ID.get(id)?.say ?? ''));
    this.prevCat = lastCat;
    this.prevEnd = this.busyUntil;
    this.prevChat = chat;
    this.offRaceLast = chat && !!cat && LIFE.has(cat);
    // Excited to calm takes a breath: nothing new starts for a moment after an excited line (a bigger moment still cuts in).
    if (LINE_BY_ID.get(spoken[spoken.length - 1] ?? '')?.voice === 'hype') this.busyUntil += Math.round(HYPE_COOL * S);
    // The last racer named: a name in the middle of a cue ("Carl. Leads the way. Jo. Right behind.") is the latest.
    const named = [...(c.q ?? [])].reverse().find((id) => /^@\d+$/.test(id));
    for (const k of [c.n, ...(c.q ?? []).filter((id) => /^@\d+$/.test(id)).map((id) => Number(id.slice(1)))])
      if (k !== undefined && k >= 0) this.mentioned[k] = t;
    this.lastSubj = named ? Number(named.slice(1)) : (c.n ?? -1);
    this.lastSubjAt = this.busyUntil;
    this.lastSubjSaid = !!(named || c.nm || c.k);
    if (c.n !== undefined && (cat === 'wall' || cat === 'shame' || cat === 'hit'))
      this.calledKnock.set(c.n, { cat: cat === 'hit' ? 'hit' : 'wall', at: t });
    if (c.n !== undefined && cat && KNOCKS.has(cat))
      for (let i = this.incidents.length - 1; i >= 0; i--) {
        const x = this.incidents[i];
        if (x.kart === c.n && !x.called && t - x.at <= 8 * S) {
          x.called = true;
          break;
        }
      }
    return c;
  }

  private step0(race: RaceState, events: readonly RaceEvent[]): Cue | null {
    this.tick = race.tick;
    const t = race.tick,
      S = TICK_RATE,
      n = race.karts.length;
    if (t === 1 && !this.lateAt) return this.say('go', { p: 2 });
    // Turning up late: nothing until he walks in (a door, his chair), and then he catches up.
    if (this.lateAt) {
      if (t < this.lateAt) return null;
      this.lateAt = 0;
      const c = this.say('late', { p: 3, noise: 'door' });
      if (c) return c;
    }
    const order = ranking(race),
      lead = order[0];
    const leadLap = currentLap(race, race.karts[lead]);
    this.phase = leadLap <= 1 && race.laps > 1 ? 'early' : leadLap >= race.laps ? 'late' : 'mid';
    this.see(race, order);
    if (race.finishCount === 0 && t > 0) {
      this.raceTicks++;
      if (lead === 0) this.ledTicks++;
    }
    // (Where they've been since the start shook out: the first few seconds' scramble doesn't make a comeback.)
    if (t > EARLY_S * S)
      order.forEach((k, i) => {
        if (i + 1 > this.worst[k]) this.worst[k] = i + 1;
      });
    // The winner (a comeback from the back, a repeat winner, Dusty).
    if (!this.winDone && race.finishCount > 0) {
      this.winDone = true;
      this.winTick = t;
      const w = race.karts.findIndex((k) => k.finishPlace === 1);
      if (this.isHuman(w) && this.worst[w] >= n - 1 && n > 2) {
        const c = this.say('wincome', { p: 4, kart: w });
        if (c) return c;
      }
      if (w === this.dusty) {
        const c = this.say('dusty', { p: 4, kart: w, moment: 'win' });
        if (c) return c;
      }
      if (this.isHuman(w) && this.s.karts[w].snorkel && this.rand() < EXPLORER_WIN) {
        const c = this.say('explorer', { p: 4, kart: w, moment: 'win' });
        if (c) return c;
      }
      if (this.isHuman(w) && (this.s.karts[w].streak ?? 0) >= 2) {
        const c = this.say('win', { p: 4, kart: w, only: LINES.filter((l) => l.champ) });
        if (c) return c;
      }
      return this.say('win', { p: 4, kart: w });
    }
    if (race.finishCount > 0) {
      // A photo finish: the runner-up right on the winner's bumper.
      if (this.finishGap === Infinity && race.finishCount >= 2) {
        const second = race.karts.find((k) => k.finishPlace === 2);
        if (second) this.finishGap = (second.finishTick - this.winTick) / S;
      }
      if (!this.photoDone && race.finishCount >= 2 && (t >= this.busyUntil || t - this.winTick > HOLD_S * S)) {
        this.photoDone = true;
        const second = race.karts.findIndex((k) => k.finishPlace === 2);
        if (
          second >= 0 &&
          race.karts[second].finishTick - this.winTick <= PHOTO_TICKS &&
          t - this.winTick <= HOLD_S * S
        ) {
          const c = this.say('photo', { p: 3, kart: race.karts.findIndex((k) => k.finishPlace === 1) });
          if (c) return c;
        }
      }
      // A human home after the winner: where they came ("Sarah. Takes second.").
      if (t >= this.busyUntil) {
        const home = race.karts
          .map((k, i) => ({ k, i }))
          .filter(
            ({ k, i }) =>
              k.finished &&
              k.finishPlace >= 2 &&
              this.isHuman(i) &&
              !this.placedDone.has(i) &&
              t - k.finishTick <= PLACED_S * S,
          )
          .sort((a, b) => a.k.finishPlace - b.k.finishPlace);
        for (const { k, i } of home) {
          this.placedDone.add(i);
          const fact = k.finishPlace <= 3 ? String(k.finishPlace) : 'n';
          const c = this.say('placed', {
            p: 1,
            kart: i,
            only: LINES.filter((l) => l.cat === 'placed' && l.fact === fact),
          });
          if (c) return c;
        }
      }
      // After the flag only the stragglers are left: no more race calls, just the odd remark while they come home.
      return this.quiet(race, order);
    }
    const finalLap = leadLap >= race.laps;
    // Away on the dunny: nothing is called, but he notices the lead changed when he gets back (the final lap brings him back early).
    if (this.awayUntil) {
      if (lead !== this.leader) {
        this.leader = lead;
        this.leaderSince = t;
        this.called = lead;
        this.awayLead = true;
      }
      if (t < this.awayUntil && !finalLap) return null;
      this.awayUntil = 0;
      const c =
        this.say('dunnyback', {
          p: 2,
          noise: 'flush',
          ...(this.awayLead ? { only: LINES.filter((l) => l.moment === 'lead') } : {}),
        }) ?? this.say('dunnyback', { p: 2, noise: 'flush' });
      if (c) return c;
    }
    // A new leader, once it has held.
    if (lead !== this.leader) {
      this.leader = lead;
      this.leaderSince = t;
    }
    // Called once he has finished his sentence (he never talks over himself): still the leader then, it gets the call.
    if (
      t > SETTLE * S &&
      t >= this.busyUntil &&
      lead !== this.called &&
      t - this.leaderSince >= (t < EARLY_S * S ? EARLY_HOLD : LEAD_HOLD) * S &&
      t - this.lastLeadCall >= (finalLap ? FINAL_LEAD_GAP : LEAD_GAP) * S
    ) {
      const was = this.called;
      this.called = lead;
      if (was >= 0) {
        this.leadChangesAt.push(t);
        this.leadChangeCount++;
      }
      // Once the start has shaken out: who got away best ("Carl. Gets the best start.").
      else if (t >= START_CALL_S * S) {
        const c = this.say('startlead', { p: 1, kart: lead });
        if (c) {
          this.lastLeadCall = t;
          this.battleAt = t;
          return c;
        }
      } else this.called = was; // too soon to say who got the best start: wait
      if (was >= 0 && (this.isHuman(lead) || finalLap || this.rand() < CPU_LEAD_CALL)) {
        this.lastLeadCall = t;
        const p = finalLap ? 3 : 2;
        let c: Cue | null = null;
        if (this.isHuman(lead) && this.worst[lead] >= n - 1 && n > 2 && leadLap >= 2 && !this.comebacks.has(lead)) {
          c = this.say('comeback', { p: 3, kart: lead });
          if (c) this.comebacks.add(lead);
        }
        if (!c && lead === this.dusty && this.rand() < 0.7) c = this.say('dusty', { p, kart: lead, moment: 'lead' });
        if (
          !c &&
          lead !== this.dusty &&
          this.isHuman(lead) &&
          this.s.karts[lead].snorkel &&
          this.rand() < EXPLORER_LEAD
        )
          c = this.say('explorer', { p, kart: lead, moment: 'lead' });
        // A lead change that matters gets the excited voice; a shuffle gets a measured call.
        const big =
          this.s.mood === 'nerd'
            ? finalLap
            : finalLap || (this.isHuman(lead) && t - this.lastHypeLead >= HYPE_LEAD_GAP * S);
        if (!c && big && !finalLap && this.rand() < 0.25) c = this.combo('fastopen', 'fastsim', { p, kart: lead });
        c ??= this.say('lead', { p, kart: lead, energy: big ? 'hype' : 'calm' });
        if (c) {
          if (this.hot) this.lastHypeLead = t;
          this.battleAt = t;
          return this.callback(c, lead);
        }
      }
    }
    // (No start call by the end of the scramble: whoever leads then is simply the leader.)
    if (this.called < 0 && t > EARLY_S * 2 * S) this.called = lead;
    // Sno-Fi Summit's blizzard breaks as the leader starts the final lap: on that track it is the last-lap call.
    if (!this.stormDone && this.stormAt < 0 && events.some((e) => e.type === 'storm')) {
      this.stormAt = t;
      this.lastLapDone = true;
    }
    if (this.stormAt >= 0 && !this.stormDone && t >= this.busyUntil) {
      this.stormDone = true;
      if (t - this.stormAt <= HOLD_S * 2 * S) {
        const c = this.say('storm', { p: 2, energy: this.energyFor('storm', lead) });
        if (c) return c;
      }
    }
    // The last lap (once he has finished his sentence: the lap lasts a while).
    if (!this.lastLapDone && race.laps > 1 && finalLap && t >= this.busyUntil) {
      this.lastLapDone = true;
      const c = this.say('lastlap', { p: 2, energy: this.energyFor('lastlap', lead) });
      // "Final lap! Carl. Leads the way. Jo. Right behind.": where they stand as it starts, unless he has just said.
      if (c) {
        if (t - this.pictureAt >= 20 * S && LINE_BY_ID.get(c.c)?.voice !== 'hype') {
          const f = this.front(race, order);
          if (f) {
            c.q = [...(c.q ?? []), ...f.q];
            c.v = f.v;
            this.pictureAt = t;
          }
        }
        return c;
      }
    }
    // Lap two of three: the lap, and where the front two stand.
    if (leadLap !== this.lapSeen) {
      this.lapSeen = leadLap;
      this.lapStartAt = t;
    }
    if (
      !this.lapCallDone &&
      race.laps === 3 &&
      leadLap === 2 &&
      t >= this.busyUntil + S / 2 &&
      t - this.lapStartAt <= 8 * S
    ) {
      this.lapCallDone = true;
      const line = this.choose(
        LINES.filter(
          (l) =>
            l.cat === 'lapcall' &&
            !this.used.has(l.id) &&
            this.inVoice(l) &&
            (!l.mood || l.mood === this.s.mood) &&
            voiced(l.id),
        ),
      );
      const f = line && t - this.pictureAt >= 10 * S ? this.front(race, order) : null;
      if (line && f) {
        this.used.add(line.id);
        this.pictureAt = t;
        this.hot = false;
        this.claim(2, 1);
        return { c: line.id, p: 1, n: lead, q: f.q, v: f.v };
      }
    }
    // The last corners with nothing in it at the front (a human in the fight): the build-up to the flag, once.
    if (
      !this.finaleDone &&
      finalLap &&
      this.read.lapFrac >= FINALE_FRAC &&
      t >= this.busyUntil &&
      order[1] !== undefined &&
      race.karts[lead].total - race.karts[order[1]].total <= CLOSE_LAPS &&
      (this.isHuman(lead) || this.isHuman(order[1]))
    ) {
      this.finaleDone = true;
      const c = this.say('finale', { p: 2 });
      if (c) {
        // Who's in it, if he hasn't said lately: "Here it comes! Nothing in it! Carl. Leads the way. Sarah. Right behind."
        if (t - this.battleAt > BATTLE_S * S && LINE_BY_ID.get(c.c)?.voice !== 'hype') {
          const f = this.front(race, order);
          if (f) {
            c.q = [...(c.q ?? []), ...f.q];
            c.v = f.v;
            this.pictureAt = t;
          }
        }
        this.battleAt = t;
        return c;
      }
    }
    // A cup race: where the player would stand in the cup if it finished like this.
    if (this.s.cup) {
      const c = this.cupLive(race, order);
      if (c) return c;
    }
    // The race as it is: someone closing in, someone getting away, a human up into the top three.
    {
      const c = this.raceStory(race, order);
      if (c) return c;
    }
    // What just happened.
    let best: Moment | null = null;
    // He notices: a human still on the grid after the start, or going the wrong way.
    const noticed = this.notice(race);
    // Under his breath when it's close at the front near the end.
    const mutter = this.mutter(race, order);
    if (mutter) return mutter;
    // Humans first: of two things that matter as much, the human's gets the call.
    const consider = (m: Moment) => {
      if (!best || m.p > best.p || (m.p === best.p && this.isHuman(m.kart) && !this.isHuman(best.kart))) best = m;
    };
    for (const e of events) {
      const k = e.kart;
      // Race-wide moments.
      if (k < 0) {
        if (e.type === 'storm')
          continue; // handled above, as the last-lap call
        else if (e.type === 'wake' && !this.wakeDone) {
          this.wakeDone = true;
          consider({ cat: 'wake', p: 2, kart: -1 });
        } else if (e.type === 'pump') consider({ cat: 'pump', p: 1, kart: -1 });
        continue;
      }
      if (k >= race.karts.length || race.karts[k].finished) continue;
      const bigWall = (e.type === 'scrape' && e.intensity >= BIG_WALL) || (e.type === 'impact' && e.intensity >= 0.65);
      if (bigWall && t - this.wallAt[k] >= WALL_KART_GAP * S) {
        this.wallAt[k] = t;
        this.walls[k]++;
      }
      const knock: Category | null =
        e.type === 'squash'
          ? 'squash'
          : e.type === 'itemHit'
            ? 'hit'
            : e.type === 'fall'
              ? 'fall'
              : bigWall && this.wallAt[k] === t
                ? 'wall'
                : null;
      if (knock) this.knock(k, knock, k === lead);
      if (!this.isHuman(k) && k !== lead && this.rand() < CPU_SKIP_SMALL) continue;
      if (e.type === 'squash') consider({ cat: 'squash', p: k === lead ? 3 : 2, kart: k });
      else if (e.type === 'itemHit')
        consider({ cat: 'hit', p: k === lead ? 2 : 1, kart: k, item: e.intensity & ITEM_ID_MASK });
      else if (e.type === 'fall') consider({ cat: 'fall', p: 1, kart: k });
      else if (bigWall && this.wallAt[k] === t) {
        const w = this.walls[k];
        consider(
          this.isHuman(k) && (w === 3 || w === 5)
            ? { cat: 'shame', p: 1, kart: k, walls: w }
            : { cat: 'wall', p: 1, kart: k },
        );
      }
    }
    // Two humans who can't stop swapping places.
    if (!this.rivalsDone && t > EARLY_S * S) {
      const r = this.rivals(order);
      if (r >= 0) consider({ cat: 'rivals', p: 1, kart: r });
    }
    if (noticed) consider(noticed);
    if (t <= SETTLE * S) best = null;
    // Something that matters while he is talking: called when he finishes, if it is still fresh. Small stuff just goes by.
    if (best && t < this.busyUntil && (best as Moment).p >= 2) {
      const b: Moment = best;
      if (!this.held || b.p >= this.held.p) this.held = { ...b, at: t };
      best = null;
    }
    if (!best && this.held && t >= this.busyUntil) {
      const h = this.held;
      this.held = null;
      if (t - h.at <= HOLD_S * S && (h.kart < 0 || !race.karts[h.kart]?.finished))
        best = { cat: h.cat, p: h.p, kart: h.kart, item: h.item, walls: h.walls };
    }
    // Chat that is due beats small stuff (a CPU's knock, a scrape): the personal bits need their turn.
    if (
      best &&
      (best as Moment).p <= 1 &&
      t >= this.nextIdle &&
      t >= this.busyUntil &&
      !['rivals', 'parked', 'wrongway'].includes((best as Moment).cat)
    )
      best = null;
    if (best) {
      const b: Moment = best;
      const m = this.s.mood;
      const small =
        b.p <= 1 &&
        (t < this.busyUntil + BREATH[m] * S || this.rand() < SKIP_SMALL[m]) &&
        b.cat !== 'pump' &&
        b.cat !== 'rivals' &&
        b.cat !== 'parked' &&
        b.cat !== 'wrongway';
      // A first-timer is encouraged, never roasted.
      const rookie =
        b.kart >= 0 &&
        !!this.s.karts[b.kart]?.rookie &&
        (ROASTS.has(b.cat) || b.cat === 'parked' || b.cat === 'wrongway');
      const cat: Category = rookie ? 'rookie' : b.cat;
      // Encouragement twice a race at most; after that a first-timer's knocks just go by.
      const cheered = rookie && (this.cheers.get(b.kart) ?? 0) >= 2;
      // A human's own knocks: the second time it is "twice now", and one he lets go by may still get a word.
      const own =
          !rookie && b.kart >= 0 && this.isHuman(b.kart) && (b.cat === 'wall' || b.cat === 'fall' || b.cat === 'hit'),
        key = b.kart + ':' + b.cat;
      if (!small && !cheered && t - (this.lastKind.get(cat) ?? -1e9) >= (KIND_GAP[cat] ?? 0) * S) {
        let c: Cue | null = null;
        if (own && (this.calls.get(key) ?? 0) >= 1 && this.rand() < AGAIN)
          c = this.say('again', { p: b.p, kart: b.kart, noise: this.reactNoise(cat) });
        if (!c && cat === 'rivals' && this.rivalPair) c = this.rivalsCue(this.rivalPair[0], this.rivalPair[1]);
        c ??= rookie
          ? this.say('rookie', { p: b.p, kart: b.kart, moment: b.cat === 'shame' ? 'wall' : b.cat })
          : this.say(cat, {
              p: b.p,
              kart: b.kart >= 0 ? b.kart : undefined,
              noise: this.reactNoise(cat),
              item: b.item,
              walls: b.walls,
              energy: this.energyFor(cat, b.kart),
            });
        if (c) {
          this.lastKind.set(cat, t);
          this.calls.set(key, (this.calls.get(key) ?? 0) + 1);
          // (Two swapping places is the fight at the front only if they are the front two.)
          if (cat === 'rivals') {
            this.rivalsDone = true;
            const pr = this.rivalPair;
            if (pr && this.place[pr[0]] <= 2 && this.place[pr[1]] <= 2) this.battleAt = t;
          }
          if (rookie) this.cheers.set(b.kart, (this.cheers.get(b.kart) ?? 0) + 1);
          return c;
        }
      } else if (own && t >= this.busyUntil && t - this.lastReact >= REACT_GAP * S && this.rand() < REACT) {
        const c = this.say('react', { p: 1, kart: b.kart, moment: b.cat });
        if (c) {
          this.lastReact = t;
          return c;
        }
      }
    }
    return this.quiet(race, order);
  }

  /**
   * The race is over. The sign-off, and how long (s) to wait before sending it so it does not talk over the line
   * still playing.
   */
  end(tick: number): { cue: Cue; wait: number } | null {
    this.tick = tick;
    const wait = Math.max(0, (this.busyUntil - tick) / TICK_RATE);
    this.busyUntil = 0;
    this.busyP = -1;
    let cue = this.say('signoff', { p: 1 });
    // How the race went, then the sign-off: a photo finish or a whisker in it, the lead changing hands all race, carnage,
    // or never in doubt.
    const fact =
      this.finishGap <= 1.2
        ? 'close'
        : this.leadChangeCount >= 4
          ? 'thriller'
          : this.knockCount >= CHAOS_KNOCKS
            ? 'chaos'
            : this.leadChangeCount <= 1
              ? 'cruise'
              : null;
    const m = this.s.mood;
    const v =
      fact && cue && this.rand() < VERDICT
        ? this.choose(
            LINES.filter(
              (l) =>
                l.cat === 'verdict' &&
                l.fact === fact &&
                !this.used.has(l.id) &&
                (!l.mood || l.mood === m) &&
                this.inVoice(l) &&
                voiced(l.id),
            ),
          )
        : undefined;
    if (v && cue) {
      this.used.add(v.id);
      const { x: _x, ...rest } = cue,
        seq = [cue.c, ...(cue.q ?? [])];
      const last = seq.length - 1;
      const q = [...seq.slice(0, last), v.id, seq[last]];
      return { cue: this.take({ ...rest, c: q[0], q: q.slice(1) })!, wait };
    }
    return cue ? { cue: this.take(cue)!, wait } : null;
  }

  // ---------------------------------------------------------------- cup races (linesCup.ts, cup.ts)
  /**
   * The cup lines of a kind whose fact is true (`facts`; a line with no fact fits any), not said yet in this race or
   * this cup, voiced, in his mood and voice, and no longer than `maxS` (s) when that is given.
   */
  private cupLines(cat: Category, facts: readonly string[], maxS = 0): Line[] {
    const m = this.s.mood;
    return LINES.filter(
      (l) =>
        l.cat === cat &&
        (!l.fact || facts.includes(l.fact)) &&
        !this.used.has(l.id) &&
        !this.s.cup?.said?.includes(l.id) &&
        voiced(l.id) &&
        (!l.mood || l.mood === m) &&
        this.inVoice(l) &&
        (!maxS || clipSeconds(l.id) <= maxS),
    );
  }
  /** The lines made for this very fact first (most of the time), before those that fit any. */
  private cupPool(lines: Line[]): Line[] {
    const exact = lines.filter((l) => l.fact && l.fact !== 'any');
    return exact.length && this.rand() < 0.75 ? exact : lines;
  }
  /** One cup line, claimed as said, for building a cue by hand. */
  private cupPick(cat: Category, facts: readonly string[], maxS = 0, voice?: Voice): Line | undefined {
    const l = this.choose(this.cupPool(this.cupLines(cat, facts, maxS).filter((x) => !voice || x.voice === voice)));
    if (l) this.used.add(l.id);
    return l;
  }
  /** A cup line through say() (the booth, the name or kart said first, the counts). */
  private cupSay(cat: Category, facts: readonly string[], p: number, kart?: number): Cue | null {
    const only = this.cupPool(this.cupLines(cat, facts));
    if (!only.length) return null;
    const c = this.say(cat, { p, only, ...(kart !== undefined ? { kart } : {}) });
    if (c) this.cupSaid.add(cat);
    return c;
  }
  /**
   * The grid in a cup race: the cup opening (race one), the race number, or what the last race comes down to; then, if
   * it fits before "Go" and is in the same voice, his history with the player in this cup or where they stand.
   * Race one with no cup line voiced yet gets his usual hello; later races, nothing (he never left).
   */
  private cupGrid(cup: CupSoFar, room: number): Cue | null {
    const r = cup.race;
    const first =
      r === 1
        ? this.cupPick('cupopen', ['cup:' + cup.cup], room)
        : r >= cup.of && cup.decide
          ? (this.cupPick('cupdecide', [cup.decide], room) ?? this.cupPick('cuprace', ['race:' + r], room))
          : this.cupPick('cuprace', ['race:' + r, 'any'], room);
    if (!first) return r === 1 ? this.take(this.say('signon', { p: 1, maxS: room })) : null;
    this.cupSaid.add(first.cat);
    const c: Cue = { c: first.id, p: 1, v: first.voice };
    const left = room - cueSpoken(c) - BREATH_S - 0.2;
    const next: [Category, string | undefined][] =
      r === 1
        ? [['cuphist', cup.hist]]
        : first.cat === 'cupdecide'
          ? [['cuplast', cup.last]]
          : cup.stand === 'lead' || cup.stand === 'level'
            ? [
                ['cupstand', cup.stand],
                ['cuplast', cup.last],
              ]
            : [
                ['cuplast', cup.last],
                ['cupstand', cup.stand],
              ];
    for (const [cat, fact] of next) {
      if (!fact || left <= 0) continue;
      const l = this.cupPick(cat, [fact], left, first.voice);
      if (!l) continue;
      this.cupSaid.add(cat);
      c.q = [l.id];
      c.bk = [0];
      break;
    }
    this.claim(cueSpoken(c), 1);
    return this.take(c);
  }
  /**
   * Early in a cup race, in a quiet stretch (with the racers' bits): back after a break, a robot who has the player's
   * number, something from the last race, his history with the player in this cup, the last race or the table, when
   * the grid didn't say it.
   */
  private cupBit(): Cue | null {
    const cup = this.s.cup!,
      tries: (() => Cue | null)[] = [];
    const not = (cat: Category) => !this.cupSaid.has(cat);
    if (cup.rival && not('cuprival')) tries.push(() => this.cupSay('cuprival', [cup.rival!.fact], 0, cup.rival!.kart));
    if (cup.back?.length && not('cupback')) tries.push(() => this.cupSay('cupback', cup.back!, 0));
    if (cup.hist && not('cuphist')) tries.push(() => this.cupSay('cuphist', [cup.hist!], 0));
    if (cup.last && not('cuplast')) tries.push(() => this.cupSay('cuplast', [cup.last!], 0));
    // (Not once he has called the table as it stands this race: the table before the race would contradict it.)
    if (cup.stand && not('cupstand') && not('cupdecide') && !this.cupLiveCount)
      tries.push(() => this.cupSay('cupstand', [cup.stand!], 0));
    this.shuffle(tries);
    if (cup.away && not('cupbreak')) tries.unshift(() => this.cupSay('cupbreak', [], 0));
    for (const f of tries) {
      const c = f();
      if (c) {
        this.cupBits++;
        return c;
      }
    }
    this.cupBits = CUP_BITS;
    return null;
  }
  /**
   * Races two to four: where the player would stand in the cup if it finished like this, once that has held a few
   * seconds and changes the picture (top of the table now, or not any more). The last race's final lap: the cup, a
   * trophy, or off the podium, as it stands.
   */
  private cupLive(race: RaceState, order: number[]): Cue | null {
    const cup = this.s.cup!,
      t = this.tick,
      S = TICK_RATE;
    if (cup.race < 2 || race.finishCount > 0 || t < CUP_LIVE_FROM * S) return null;
    const place: number[] = [];
    order.forEach((k, i) => (place[k] = i + 1));
    const proj = projectedPlace(cup, place);
    if (proj !== this.cupProj) {
      this.cupProj = proj;
      this.cupProjSince = t;
      return null;
    }
    if (t - this.cupProjSince < CUP_LIVE_HOLD * S || t < this.busyUntil) return null;
    if (this.cupLiveCount >= CUP_LIVE_MAX || t - this.cupLiveAt < CUP_LIVE_GAP * S) return null;
    const before = rankCup(cup.points, cup.wins, []).indexOf(0) + 1;
    const fact =
      cup.race >= cup.of && this.phase === 'late'
        ? proj === 1
          ? 'clinch'
          : proj <= 3
            ? 'trophy'
            : 'miss'
        : before !== 1 && proj === 1
          ? 'top'
          : before === 1 && proj !== 1
            ? 'drop'
            : null;
    if (!fact || this.cupSaid.has('live:' + fact)) return null;
    const c = this.cupSay('cuplive', [fact], 1);
    if (!c) return null;
    this.cupSaid.add('live:' + fact);
    this.cupLiveCount++;
    this.cupLiveAt = t;
    // Whichever way the table turns next, it is news again.
    this.cupSaid.delete(fact === 'top' ? 'live:drop' : 'live:top');
    return c;
  }
  /**
   * After the player's flag in a cup race, in place of `end`: the table with this race counted (`recap`, `leader` the
   * slot on top), or the cup's end (the trophy, then a new best and his goodbye in the same voice). With no cup line
   * voiced yet: his usual sign-off at the cup's end, nothing between races.
   */
  cupAfter(tick: number, f: { recap: CupRecap; leader: number } | { end: CupEnd }): { cue: Cue; wait: number } | null {
    if ('end' in f && !this.cupLines('cupend', ['gold', 'silver', 'bronze', 'none']).length) return this.end(tick);
    this.tick = tick;
    const wait = Math.max(0, (this.busyUntil - tick) / TICK_RATE);
    this.busyUntil = 0;
    this.busyP = -1;
    let c: Cue | null = null;
    if ('recap' in f) {
      c =
        f.recap === 'robot'
          ? (this.cupSay('cuprecap', ['robot'], 1, f.leader) ?? this.cupSay('cuprecap', ['chase'], 1))
          : this.cupSay('cuprecap', [f.recap], 1);
    } else {
      const e = f.end;
      const top =
        (e.perfect ? this.cupPick('cupend', ['perfect']) : undefined) ??
        (e.firstGold ? this.cupPick('cupend', ['firstgold']) : undefined) ??
        this.cupPick('cupend', [e.trophy]);
      if (top) {
        const q: string[] = [];
        const best = e.best ? this.cupPick('cupend', ['best'], 0, top.voice) : undefined;
        if (best) q.push(best.id);
        const bye = this.cupPick('cupend', ['bye'], 0, top.voice);
        if (bye) q.push(bye.id);
        c = { c: top.id, p: 1, v: top.voice, ...(q.length ? { q, bk: q.map((_, i) => i) } : {}) };
      }
    }
    return c ? { cue: this.take(c)!, wait } : null;
  }
  /** What this race noted about the player (kart 0), for the next race of the cup: big walls, falls, led it all. */
  cupNote(): CupNote {
    const walls = this.walls[0] ?? 0,
      falls = this.knocks.get('0:fall') ?? 0;
    return {
      ...(walls ? { walls } : {}),
      ...(falls ? { falls } : {}),
      ...(this.raceTicks > 0 && this.ledTicks >= this.raceTicks * 0.95 ? { ledAll: true as const } : {}),
    };
  }

  /** A quiet stretch gets filled. */
  private quiet(race: RaceState, order: number[]): Cue | null {
    const t = this.tick;
    // An afterthought, a beat after his own line (dropped if the race got in the way).
    if (this.afterDue && t >= this.afterDue) {
      const late = t >= this.afterDue + 3 * TICK_RATE;
      if (late || t >= this.busyUntil) {
        this.afterDue = 0;
        if (!late) {
          const c = this.say('after', { p: 0 });
          if (c) return c;
        }
      }
    }
    if (t < this.nextIdle || t < this.busyUntil || t <= SETTLE * TICK_RATE) return null;
    const c = this.idle(race, order);
    if (!c) this.idleIn();
    return c;
  }

  private idle(race: RaceState, order: number[]): Cue | null {
    this.idleCount++;
    const m = this.s.mood;
    // The final lap: no yarns. Mostly a plain call; otherwise only something short (say() holds chat to TENSE_S).
    this.tense = this.phase === 'late' && race.finishCount === 0;
    // After the flag there is no race to fill: only whoever is still out there.
    if (race.finishCount > 0) return this.afterFlag(race, order);
    if (this.tense && this.rand() < 0.6) {
      const p = this.plain(race, order);
      if (p) return p;
    }
    // The last few corners: eyes on the finish, nothing else.
    if (this.tense && this.read.lapFrac >= 0.7) return this.plain(race, order);
    const humans = this.s.karts.map((_, i) => i).filter((i) => this.isHuman(i));
    // A first-timer gets a hello first of all.
    const fresh = humans.filter((i) => this.s.karts[i].rookie && !this.welcomed.has(i));
    if (fresh.length) {
      const k = this.pick(fresh);
      this.welcomed.add(k);
      const c = this.say('rookie', { p: 0, kart: k, moment: 'signon' });
      if (c) return c;
    }
    // Everyone gets a mention: a human he hasn't talked about in a good while (or at all by now) gets a word.
    {
      const quiet = humans.filter(
        (i) =>
          !race.karts[i].finished && this.tick - this.mentioned[i] >= CHECKIN_S * TICK_RATE && !this.checkedIn.has(i),
      );
      if (quiet.length && this.read.quietFor >= BUSY_S && this.tick - this.checkinAt >= CHECKIN_GAP * TICK_RATE) {
        this.checkinAt = this.tick;
        const k = quiet.reduce((a, b) => (this.mentioned[a] <= this.mentioned[b] ? a : b));
        this.checkedIn.add(k);
        const clean = ![...this.knocks.keys()].some((key) => key.startsWith(k + ':'));
        const c = this.say('checkin', {
          p: 0,
          kart: k,
          only: LINES.filter((l) => l.cat === 'checkin' && (l.fact === 'any' || clean)),
        });
        if (c) return c;
      }
    }
    // Something is going on: he calls the race, or waits for it to settle. He doesn't start on the pub mid-scrap.
    const rd = this.read;
    // (He has usually just called whatever it was; a plain call only if he's been quiet a good while.)
    if (rd.quietFor < BUSY_S) {
      if (this.tick - this.lastEnd >= 12 * TICK_RATE) {
        const p = this.plain(race, order);
        if (p) return p;
      }
      this.soon = true;
      return null;
    }
    // Not two chats off the race in a row while it's lively: the race between them.
    const chatOk = !this.offRaceLast || rd.quietFor >= OFF_RACE_GAP;
    // Whoever he was just talking about comes first ("Carl into the lead!" ... "Carl. Fourth race today. Keen.").
    const focus =
      this.lastSubj >= 0 && this.isHuman(this.lastSubj) && this.tick - this.lastSubjAt <= 15 * TICK_RATE
        ? this.lastSubj
        : -1;
    const pickFor = (list: number[]) => (list.includes(focus) ? focus : this.pick(list));
    // Then, in a random order, the once-a-race bits: his mate Dusty, a repeat winner, the sponsor's thank-you, a name he
    // can't say or that is spelled wrong, the tag on a nameplate, a leader running away with it.
    const lead = order[0],
      second = order[1];
    const champs = humans.filter((i) => (this.s.karts[i].streak ?? 0) >= 2);
    const nameFor = humans.filter((i) => this.quirk[i] && !this.named.has(i));
    const tagFor = humans.filter((i) => this.s.karts[i].tag && !this.tagged.has(i));
    // Bits about the racers here come before bits about his own life (most of the time): it's their race.
    const once: (() => Cue | null)[] = [],
      about: (() => Cue | null)[] = [],
      life: (() => Cue | null)[] = [];
    if (this.dusty >= 0 && !this.dustyDone)
      once.push(() => {
        this.dustyDone = true;
        return this.say('dusty', { p: 0, kart: this.dusty, moment: 'signon' });
      });
    const explorers = humans.filter((i) => this.s.karts[i].snorkel && i !== this.dusty && !this.s.karts[i].rookie);
    if (explorers.length && !this.explorerDone)
      once.push(() => {
        this.explorerDone = true;
        return this.say('explorer', { p: 0, kart: this.pick(explorers), moment: 'signon' });
      });
    if (champs.length && !this.champDone)
      once.push(() => {
        this.champDone = true;
        return this.say('champ', { p: 0, kart: this.pick(champs) });
      });
    if (!this.sponsorDone)
      life.push(() => {
        this.sponsorDone = true;
        return this.sponsorCue();
      });
    // He knows you: what the ledger says about a racer or two, two who met before, the day, his storyline, the morning
    // after, being worn out. Each only some of the time, so no two races go the same way.
    const knowable = humans.filter((i) => !this.known.has(i) && !this.s.karts[i].rookie && this.factKeys(i).length);
    if (knowable.length && this.known.size < KNOWN_MAX && (knowable.includes(focus) || this.rand() < KNOWN)) {
      const k = pickFor(knowable);
      (k === focus ? about : once).push(() => this.knownCue(k));
    }
    // A cup race: what the cup so far says about the player (the last race, the table, a robot rival) is their story.
    if (this.s.cup && this.cupBits < CUP_BITS && !this.tense) about.push(() => this.cupBit());
    // Two who met before is the best story there is about the people in this race: it comes first.
    if (!this.h2hDone && !this.tense && this.rand() < H2H) {
      const pair = this.h2hPair();
      if (pair)
        about.push(() => {
          this.h2hDone = true;
          return this.h2hCue(pair[0], pair[1]);
        });
    }
    const cal = this.calTags();
    if (!this.calDone && cal.length && this.rand() < CAL)
      life.push(() => {
        this.calDone = true;
        return this.say('cal', { p: 0, only: LINES.filter((l) => l.cal && cal.includes(l.cal)) });
      });
    const arc = this.arcDay();
    if (!this.arcDone && arc >= 0 && this.rand() < ARC)
      life.push(() => {
        this.arcDone = true;
        return this.say('arc', { p: 0, only: LINES.filter((l) => l.arc === arc) });
      });
    if (!this.sheepDone && this.yesterdayKnackered() && this.rand() < SHEEPISH)
      life.push(() => {
        this.sheepDone = true;
        return this.say('sheepish', { p: 0 });
      });
    // Last night's fresh lines: one about a racer here is news about them (with the racers' bits); the rest is his chat.
    if (!this.tense && this.dailySaid < DAILY_MAX && this.s.daily?.length && this.rand() < DAILY) {
      const aboutHere = this.s.daily.some((d) => d.kart !== undefined && this.isHuman(d.kart));
      (aboutHere ? once : life).push(() => this.dailyCue());
    }
    if (
      !this.wearDone &&
      humans.some((i) => (this.s.karts[i].facts?.today ?? 0) + 1 >= WEAR_RACES) &&
      this.rand() < WEAR
    )
      life.push(() => {
        this.wearDone = true;
        return this.say('wear', { p: 0, noise: m === 'knackered' ? 'deepsigh' : undefined });
      });
    if (nameFor.length) {
      const k = pickFor(nameFor);
      (k === focus ? about : once).push(() => this.say('name', { p: 0, kart: k }));
    }
    // A name he won't attempt, spelled out instead (not when knackered).
    const spellFor =
      m === 'knackered'
        ? []
        : nameFor.filter((i) => this.quirk[i] === 'hard' && !this.spelled.has(i) && this.letters(i));
    if (spellFor.length && !this.tense) once.push(() => this.spellCue(this.pick(spellFor)));
    if (tagFor.length && !this.tense) {
      const k = pickFor(tagFor);
      (k === focus ? about : once).push(() => this.tagCue(k));
    }
    if (
      !this.runawayDone &&
      this.isHuman(lead) &&
      second !== undefined &&
      race.karts[lead].total - race.karts[second].total >= RUNAWAY_LAPS &&
      race.finishCount === 0
    )
      once.push(() => {
        this.runawayDone = true;
        return this.say('runaway', { p: 0, kart: lead });
      });
    // The sponsor always gets its thank-you by the second quiet stretch.
    if (!this.sponsorDone && this.idleCount >= 2 && chatOk) {
      this.sponsorDone = true;
      const c = this.sponsorCue();
      if (c) return c;
    }
    // The dunny, once in a while, in the middle of a race.
    if (this.dunnyPlan && this.phase === 'mid' && this.idleCount >= 2 && race.finishCount === 0) {
      this.dunnyPlan = false;
      const c = this.say('dunnyout', { p: 0 });
      if (c) {
        this.awayUntil = this.busyUntil + Math.round(DUNNY_S * TICK_RATE);
        this.awayLead = false;
        return c;
      }
    }
    // Not two personal bits in a row: a real caller mixes them in with plain calls and the odd yarn.
    if (
      (once.length || about.length || life.length) &&
      !this.onceLast &&
      (this.idleCount >= 2 || about.length || this.rand() < 0.75)
    ) {
      const racers = this.shuffle(once),
        own = chatOk ? this.shuffle(life) : [];
      for (const f of [...this.shuffle(about), ...(this.rand() < 0.3 ? [...own, ...racers] : [...racers, ...own])]) {
        const c = f();
        if (c) {
          this.onceLast = true;
          return c;
        }
      }
    }
    this.onceLast = false;
    // Just had a chat about his life: the race next.
    if (!chatOk) {
      const p = this.plain(race, order);
      if (p) return p;
    }
    // A plain call, true and with no joke in it: most of what a real caller says.
    if (race.finishCount === 0 && this.rand() < PLAIN[m]) {
      const c = this.plain(race, order);
      if (c) return c;
    }
    // Last place, if a human is in it (the roast is no fun aimed at a CPU, and "last place" had better be true).
    const racing = order.filter((i) => !race.karts[i].finished),
      tail = racing[racing.length - 1];
    const last = racing.length > 1 && this.isHuman(tail) ? tail : -1;
    const r = this.rand();
    let cat: Category;
    if (m === 'nerd') cat = r < 0.55 ? 'nerd' : r < 0.7 ? 'colour' : r < 0.8 ? 'story' : r < 0.9 ? 'rant' : 'last';
    else if (m === 'knackered') cat = r < 0.5 ? 'colour' : r < 0.65 ? 'rant' : r < 0.75 ? 'story' : 'last';
    else cat = r < 0.35 ? 'colour' : r < 0.5 ? 'story' : r < 0.65 ? 'rant' : 'last';
    if (cat === 'last' && last < 0) cat = 'colour';
    if (cat === 'last' && this.s.karts[last].rookie)
      return this.say('rookie', { p: 0, kart: last, moment: 'last' }) ?? this.say('colour', { p: 0 });
    if (cat === 'last' && !this.tense && this.rand() < 0.35) {
      const c = this.combo('simopen', 'simile', { p: 0, kart: last });
      if (c) return c;
    }
    const noise =
      cat === 'nerd'
        ? this.rand() < 0.4
          ? this.pick(['mm', 'whistle'])
          : undefined
        : m === 'knackered'
          ? this.rand() < 0.45
            ? this.pick(['sigh', 'yawn', 'groan', 'deepsigh'])
            : undefined
          : this.rand() < 0.3
            ? this.pick(
                cat === 'last'
                  ? ['pfft', 'tut', 'chuckle']
                  : cat === 'rant'
                    ? ['tut', 'groan', 'pfft']
                    : ['sip', 'burp', 'chuckle', 'sip'],
              )
            : undefined;
    return (
      this.say(cat, { p: 0, kart: cat === 'last' ? last : undefined, noise }) ??
      (cat !== 'colour' ? this.say('colour', { p: 0 }) : null)
    );
  }

  /**
   * The race as it is (linesRace.ts), when he is free: second closing on the leader, the leader getting away, a human
   * up into second or third and holding it. Each after the racer's name.
   */
  private raceStory(race: RaceState, order: number[]): Cue | null {
    const t = this.tick,
      S = TICK_RATE;
    if (t < this.busyUntil + S || t < EARLY_S * S || race.finishCount > 0) return null;
    const lead = order[0],
      second = order[1];
    // Where everyone is once the start has shaken out is where they started from.
    if (!this.placesSet) {
      this.placesSet = true;
      order.forEach((k, i) => (this.placeCalled[k] = i + 1));
      return null;
    }
    if (second === undefined || this.samples.length < STORY_WINDOW) return null;
    // The leader's pace (laps a second), to turn gaps into seconds.
    const old = this.samples[this.samples.length - 11],
      now = this.samples[this.samples.length - 1];
    const rate = old ? Math.max(0.004, (now.lead - old.lead) / ((now.t - old.t) / S)) : 0.015;
    const recent = this.samples.slice(-STORY_WINDOW).map((x) => x.gap / rate),
      gap = (race.karts[lead].total - race.karts[second].total) / rate;
    const humanPair = this.isHuman(lead) || this.isHuman(second);
    if (
      humanPair &&
      this.called === lead &&
      t - this.chaseAt >= STORY_GAP * S &&
      gap <= CHASE_NEAR &&
      Math.max(...recent) >= CHASE_FAR
    ) {
      this.chaseAt = t;
      const c = this.say('chase', { p: 1, kart: second });
      if (c) {
        this.battleAt = t;
        return c;
      }
    }
    if (
      humanPair &&
      this.called === lead &&
      t - this.awayAt >= STORY_GAP * S &&
      gap >= CHASE_FAR &&
      Math.min(...recent) <= CHASE_NEAR
    ) {
      this.awayAt = t;
      const c = this.say('away', { p: 1, kart: lead });
      if (c) return c;
    }
    for (const k of order.slice(1, 3)) {
      const p = this.place[k];
      if (!this.isHuman(k) || t - this.placeSince[k] < CLIMB_HOLD * S) continue;
      if (p >= this.placeCalled[k]) {
        if (p > this.placeCalled[k]) this.placeCalled[k] = p;
        continue;
      }
      this.placeCalled[k] = p;
      if (
        t - this.climbAt[k] < CLIMB_KART_GAP * S ||
        (this.calls.get(k + ':climb') ?? 0) >= 2 ||
        (this.s.karts[k].rookie && p === 3)
      )
        continue;
      this.calls.set(k + ':climb', (this.calls.get(k + ':climb') ?? 0) + 1);
      this.climbAt[k] = t;
      const c = this.say('climb', {
        p: 1,
        kart: k,
        only: LINES.filter((l) => l.cat === 'climb' && l.fact === String(p)),
      });
      if (c) return this.callback(c, k);
    }
    // Someone who drops back gets their place noted too, so climbing back is news again.
    for (const k of order)
      if (this.place[k] > this.placeCalled[k] && t - this.placeSince[k] >= CLIMB_HOLD * S)
        this.placeCalled[k] = this.place[k];
    return null;
  }
  /** Two who keep swapping places, both by name: "Sarah. And... Carl. These two can't leave each other alone." */
  private rivalsCue(a: number, b: number): Cue | null {
    const m = this.s.mood;
    if (!LINES.some((l) => l.cat === 'pairand' && voiced(l.id))) return null;
    const c = this.say('rivals', { p: 1, kart: a });
    if (!c) return null;
    // "And..." in the same voice as the line about the pair (one tone in one breath).
    const voice = LINE_BY_ID.get(c.c)?.voice;
    const and = this.choose(
      LINES.filter(
        (l) =>
          l.cat === 'pairand' && l.voice === voice && !this.used.has(l.id) && (!l.mood || l.mood === m) && voiced(l.id),
      ),
    );
    if (!and) return c;
    const pre = c.nm || c.k ? { nm: c.nm, k: c.k } : this.prefix('rivals', a, and.voice, true);
    if (!pre) return c;
    const { x: _x, nm: _nm, k: _k, ...rest } = c;
    return {
      ...rest,
      c: and.id,
      q: ['@' + b, c.c, ...(c.q ?? [])],
      v: and.voice,
      ...(pre.nm ? { nm: pre.nm } : {}),
      ...(pre.k ? { k: pre.k } : {}),
    };
  }
  /** The front two, as clips in a sequence: the leader's name, a 'picture' line, second's name, a 'pictail' line. */
  private front(race: RaceState, order: number[]): { q: string[]; v: Voice } | null {
    const lead = order[0],
      second = order[1];
    if (second === undefined) return null;
    // These few words are how a caller says where they stand: said again in a race, but not the same words within REUSE_S.
    const m = this.s.mood,
      t = this.tick,
      fits = (l: Line) =>
        t - (this.saidAt.get(l.id) ?? -1e9) >= REUSE_S * TICK_RATE &&
        (!l.mood || l.mood === m) &&
        this.inVoice(l) &&
        voiced(l.id);
    const fact = race.karts[lead].total - race.karts[second].total <= CLOSE_LAPS ? 'close' : 'gap';
    const open = this.choose(LINES.filter((l) => l.cat === 'picture' && fits(l))),
      tail = this.choose(LINES.filter((l) => l.cat === 'pictail' && l.fact === fact && fits(l)));
    if (!open || !tail) return null;
    this.saidAt.set(open.id, t);
    this.saidAt.set(tail.id, t);
    // He's just said where they are: second moving up to second isn't news after that.
    this.placeCalled[lead] = 1;
    this.placeCalled[second] = 2;
    if (fact === 'close') this.battleAt = t;
    return { q: ['@' + lead, open.id, '@' + second, tail.id], v: open.voice };
  }
  /**
   * A callback after a lead or a climb: "Not bad for someone who was in the wall a minute ago." Only to a knock he called
   * on this racer earlier in the race, once a racer.
   */
  private callback(c: Cue, k: number): Cue {
    const was = this.calledKnock.get(k),
      t = this.tick,
      S = TICK_RATE;
    if (
      !was ||
      !this.isHuman(k) ||
      this.callbacks.has(k) ||
      LINE_BY_ID.get(c.c)?.voice === 'hype' ||
      t - was.at > CALLBACK_S * S ||
      t - was.at < CALLBACK_MIN * S ||
      this.rand() >= CALLBACK
    )
      return this.knownAfter(c, k);
    const m = this.s.mood;
    const l = this.choose(
      LINES.filter(
        (l) =>
          l.cat === 'callback' &&
          l.fact === was.cat &&
          !this.used.has(l.id) &&
          (!l.mood || l.mood === m) &&
          this.inVoice(l) &&
          voiced(l.id) &&
          this.fresh(l),
      ),
    );
    if (!l) return c;
    this.used.add(l.id);
    this.callbacks.add(k);
    return { ...c, q: [...(c.q ?? []), l.id] };
  }
  /**
   * What the ledger says about them, straight after a call about them, in the same voice: "Sarah. Up to second. Fourth
   * race today. Keen." News about a racer lands best when they've just done something.
   */
  private knownAfter(c: Cue, k: number): Cue {
    const voice = LINE_BY_ID.get(c.c)?.voice;
    if (
      !voice ||
      voice === 'hype' ||
      !this.isHuman(k) ||
      this.known.has(k) ||
      this.known.size >= KNOWN_MAX ||
      this.rand() >= KNOWN_AFTER
    )
      return c;
    const keys = this.factKeys(k).slice(0, 2);
    if (!keys.length) return c;
    const m = this.s.mood,
      key = this.pick(keys);
    const l = this.choose(
      LINES.filter(
        (l) =>
          l.cat === 'known' &&
          l.fact === key &&
          l.voice === voice &&
          !this.used.has(l.id) &&
          (!l.mood || l.mood === m) &&
          voiced(l.id) &&
          this.fresh(l) &&
          !(this.fem[k] && HE.test(l.say)),
      ),
    );
    if (!l) return c;
    this.used.add(l.id);
    this.known.add(k);
    return { ...c, q: [...(c.q ?? []), l.id] };
  }
  /** "Carl. Leads the way. Jo. Right behind.": where the front two stand. */
  private picture(race: RaceState, order: number[]): Cue | null {
    const t = this.tick,
      lead = order[0],
      second = order[1];
    if (second === undefined || t - this.pictureAt < PICTURE_GAP * TICK_RATE || t < this.busyUntil) return null;
    const f = this.front(race, order);
    if (!f) return null;
    const [, open, , tail] = f.q;
    const pre = this.prefix('picture', lead, f.v, true);
    if (!pre) return null;
    this.pictureAt = t;
    this.hot = false;
    this.claim(clipSeconds(open) + clipSeconds(tail) + 2 * PREFIX_S + 0.4, 0);
    return {
      c: open,
      p: 0,
      n: lead,
      q: ['@' + second, tail],
      v: f.v,
      r: 1,
      ...(pre.nm ? { nm: pre.nm } : {}),
      ...(pre.k ? { k: pre.k } : {}),
    };
  }

  /** After the flag: a word for whoever is still out there (the last human home, a first-timer), or nothing. */
  private afterFlag(race: RaceState, order: number[]): Cue | null {
    const racing = order.filter((i) => !race.karts[i].finished),
      tail = racing[racing.length - 1];
    if (tail === undefined || !this.isHuman(tail) || this.rand() < 0.4) return null;
    return this.s.karts[tail].rookie
      ? this.say('rookie', { p: 0, kart: tail, moment: 'last' })
      : this.say('last', { p: 0, kart: tail });
  }

  // ---------------------------------------------------------------- he knows you
  /** What the ledger lets him say about a racer, most telling first (each a `fact` some 'known' lines are about). */
  private factKeys(k: number): string[] {
    const f = this.s.karts[k]?.facts;
    if (!f) return [];
    const out: string[] = [],
      h = f.last?.hoursAgo ?? 0,
      n = f.today + 1;
    if (f.last && h >= 24 * 14) out.push('back:long');
    else if (f.last && h >= 24 * 7) out.push('back:week');
    if (f.winsToday >= 2) out.push('wins:' + Math.min(5, f.winsToday));
    if (f.streak >= 2) out.push('streak:' + Math.min(6, f.streak));
    if (n >= 3) out.push('today:' + Math.min(10, n));
    if (f.last?.place === 1) out.push('lastwin');
    else if (f.last && f.last.field >= 3 && f.last.place === f.last.field) out.push('lastlast');
    if (f.here.wins >= 2) out.push('herewins');
    else if (f.here.races >= 4 && f.here.wins === 0) out.push('herenever');
    else if (f.here.races === 0 && f.races >= 3) out.push('firsthere');
    if (f.last && h >= 48 && h < 24 * 7) out.push('back:days');
    if (f.races >= 25) out.push('regular');
    return out.filter((key) => LINES.some((l) => l.cat === 'known' && l.fact === key && this.inVoice(l)));
  }
  /** "<name>. Third race today. Keen." One of the two most telling facts, said after their name or kart. */
  private knownCue(k: number): Cue | null {
    this.known.add(k);
    const keys = this.factKeys(k).slice(0, 2);
    if (!keys.length) return null;
    const key = this.pick(keys);
    return this.say('known', { p: 0, kart: k, only: LINES.filter((l) => l.cat === 'known' && l.fact === key) });
  }
  /** Two humans in this race who met before, the first named one not having had his ledger remark yet if possible. */
  private h2hPair(): [number, number, boolean] | null {
    const pairs: [number, number, boolean][] = [];
    this.s.karts.forEach((k, a) => {
      if (!this.isHuman(a)) return;
      for (const h of k.facts?.h2h ?? []) if (this.isHuman(h.kart) && h.kart !== a) pairs.push([a, h.kart, h.won]);
    });
    if (!pairs.length) return null;
    const fresh = pairs.filter((p) => !this.known.has(p[0]));
    return this.pick(fresh.length ? fresh : pairs);
  }
  /** "<first>. Lost last time to... <second>. Revenge is on." */
  private h2hCue(a: number, b: number, won = false): Cue | null {
    const pair = this.s.karts[a].facts?.h2h?.find((h) => h.kart === b);
    won = pair?.won ?? won;
    if (this.tick < this.busyUntil) return null;
    const fact = won ? 'won' : 'lost';
    const fits = (l: Line, cat: Category) =>
      l.cat === cat &&
      l.fact === fact &&
      !this.used.has(l.id) &&
      this.inVoice(l) &&
      (!l.mood || l.mood === this.s.mood);
    const lead = this.choose(LINES.filter((l) => fits(l, 'h2h'))),
      tail = this.choose(LINES.filter((l) => fits(l, 'h2htail')));
    if (!lead || !tail) return null;
    const pre = this.prefix('h2h', a, lead.voice, true);
    if (!pre) return null;
    this.used.add(lead.id);
    this.used.add(tail.id);
    this.known.add(a);
    this.hot = false;
    this.lastNamed = b;
    this.lastNamedAt = this.tick;
    this.claim((lead.say.length + tail.say.length) / CHARS_PER_S + 2 * PREFIX_S + 0.4, 0);
    return {
      c: lead.id,
      p: 0,
      n: a,
      q: ['@' + b, tail.id],
      v: lead.voice,
      r: 1,
      ...(pre.nm ? { nm: pre.nm } : {}),
      ...(pre.k ? { k: pre.k } : {}),
    };
  }
  /** His day and time in Queensland: the 'cal' tags that fit now, most particular first. */
  private calTags(): string[] {
    if (this.s.now === undefined) return [];
    const q = new Date(this.s.now + QLD_MS),
      h = q.getUTCHours(),
      d = q.getUTCDay(),
      mo = q.getUTCMonth(),
      day = q.getUTCDate(),
      out: string[] = [];
    if (mo === 11 && day >= 24 && day <= 26) out.push('xmas');
    if (mo === 11 && day === 31) out.push('nye');
    if (mo === 0 && day === 1) out.push('newyear');
    if (h >= 5 && h < 8) out.push('early');
    if (h >= 22 || h < 3) out.push('late');
    if (d === 5 && h >= 15) out.push('fri');
    if (d === 6) out.push('sat');
    if (d === 0) out.push('sun');
    if (d === 1) out.push('mon');
    if (mo === 11 || mo <= 1) out.push('summer');
    if (mo >= 5 && mo <= 7) out.push('winter');
    return out.slice(0, 2);
  }
  /** The day of his four-week storyline (Queensland date), or -1. */
  private arcDay(): number {
    return this.s.now === undefined ? -1 : Math.floor((this.s.now + QLD_MS) / 86_400_000) % 28;
  }
  /** Was yesterday a hungover day (and today isn't)? */
  private yesterdayKnackered(): boolean {
    return (
      this.s.now !== undefined && this.s.mood !== 'knackered' && moodOfDay(this.s.now - 86_400_000) === 'knackered'
    );
  }
  /** The sponsor's thank-you; sometimes the producer has to remind him first (his earpiece, his grumble). */
  private sponsorCue(): Cue | null {
    const m = this.s.mood;
    const c = this.say('sponsor', { p: 0, noise: m === 'nerd' ? 'mm' : undefined });
    if (!c || this.rand() >= PRODUCER) return c;
    const pr = this.choose(
      LINES.filter((l) => l.cat === 'producer' && !this.used.has(l.id) && this.inVoice(l) && (!l.mood || l.mood === m)),
    );
    if (!pr) return c;
    this.used.add(pr.id);
    this.busyUntil += Math.ceil((pr.say.length / CHARS_PER_S + 1.6) * TICK_RATE);
    this.lastEnd = this.busyUntil;
    // The producer's line first, then the sponsor's (no crude alternative: it would replace the producer's line).
    const { x: _x, ...rest } = c;
    return { ...rest, c: pr.id, w: 'earpiece', q: [c.c, ...(c.q ?? [])] };
  }

  /** A fresh line from last night's writers' room: about a racer here first (after their name), else about the game. */
  private dailyCue(): Cue | null {
    if (this.tick < this.busyUntil) return null;
    const voice: Voice = this.s.mood === 'knackered' ? 'hungover' : 'calm';
    const fits = (this.s.daily ?? []).filter(
      (d) =>
        d.voice === voice &&
        !this.used.has(d.id) &&
        !this.avoid.has(d.id) &&
        (d.kart === undefined || this.isHuman(d.kart)),
    );
    const about = fits.filter((d) => d.kart !== undefined && !this.known.has(d.kart));
    const d = this.choose(about.length && this.rand() < 0.7 ? about : fits);
    if (!d) return null;
    let pre: { nm?: Voice; k?: string } | undefined;
    if (d.kart !== undefined) {
      pre = this.prefix('known', d.kart, voice, true);
      if (!pre) return null;
      this.known.add(d.kart);
    }
    this.used.add(d.id);
    this.dailySaid++;
    this.hot = false;
    // Its length is not known here: a fresh line is up to two sentences (the checker allows 150 characters).
    this.claim(5.5 + (pre ? PREFIX_S : 0), 0);
    return {
      c: d.id,
      p: 0,
      ...(d.kart !== undefined ? { n: d.kart, r: 1 as const } : {}),
      ...(pre?.nm ? { nm: pre.nm } : {}),
      ...(pre?.k ? { k: pre.k } : {}),
    };
  }

  // ---------------------------------------------------------------- what he understands
  /** Refreshes his read of the race (context.ts): what has happened lately, the fight at the front, where the leader is. */
  private see(race: RaceState, order: number[]) {
    const t = this.tick,
      S = TICK_RATE;
    while (this.incidents.length && t - this.incidents[0].at > 30 * S) this.incidents.shift();
    while (this.leadChangesAt.length && t - this.leadChangesAt[0] > 30 * S) this.leadChangesAt.shift();
    const racing = order.filter((i) => !race.karts[i].finished),
      last = racing.length > 1 ? racing[racing.length - 1] : -1;
    for (let i = 0; i < this.lastSince.length; i++)
      if (i === last) {
        if (this.lastSince[i] < 0) this.lastSince[i] = t;
      } else this.lastSince[i] = -1;
    const lead = order[0],
      second = order[1],
      lk = race.karts[lead];
    const big = this.incidents.filter((x) => x.human),
      anyAt = this.incidents.length ? this.incidents[this.incidents.length - 1].at : -1e9;
    const bigAt = big.length ? big[big.length - 1].at : -1e9,
      lcAt = this.leadChangesAt.length ? this.leadChangesAt[this.leadChangesAt.length - 1] : -1e9;
    const missed = this.incidents.filter((x) => x.human && !x.called && t - x.at >= 1.5 * S);
    const humans = order.filter((i) => this.isHuman(i) && !race.karts[i].finished);
    const lap = currentLap(race, lk);
    if (t % S === 0) {
      this.samples.push({ t, lead: lk.total, gap: second === undefined ? 0 : lk.total - race.karts[second].total });
      while (this.samples.length > STORY_WINDOW + 11) this.samples.shift();
    }
    order.forEach((k, i) => {
      if (this.place[k] !== i + 1) {
        this.place[k] = i + 1;
        this.placeSince[k] = t;
      }
    });
    // A swap at the front that hasn't settled yet counts too: no starting on a yarn as the lead changes hands.
    this.read = {
      quietFor: (t - Math.max(bigAt, lcAt, lead !== this.leader ? t : this.leaderSince, 0)) / S,
      incidentAgo: (t - anyAt) / S,
      missedAgo: missed.length ? (t - missed[missed.length - 1].at) / S : Infinity,
      leadChanges: this.leadChangesAt.length,
      leadChangeAgo: (t - lcAt) / S,
      close: second !== undefined && lk.total - race.karts[second].total <= CLOSE_LAPS,
      spread:
        humans.length >= 2 && race.karts[humans[0]].total - race.karts[humans[humans.length - 1]].total >= SPREAD_LAPS,
      steady: this.called >= 0 && t - this.leaderSince >= STEADY_S * S,
      lap,
      laps: race.laps,
      lapFrac: Math.max(0, Math.min(1, lk.total - (lap - 1))),
      repeat: false,
      lastFor: 0,
      track: this.s.trackId,
      prevCat: this.prevCat,
      prevAgo: (t - this.prevEnd) / S,
      interruptedAgo: (t - this.interruptedAt) / S,
      hot: this.hot,
    };
  }
  /** A knock: remembered for a while (what has happened lately, what he let go by) and counted for the race. */
  private knock(kart: number, cat: Category, leader: boolean) {
    this.incidents.push({ at: this.tick, kart, cat, human: this.isHuman(kart) || leader, called: false });
    if (this.isHuman(kart)) this.knockCount++;
    const key = kart + ':' + cat;
    this.knocks.set(key, (this.knocks.get(key) ?? 0) + 1);
  }
  /**
   * Whether a line about this racer can go without their name: his last line was about them, ended moments ago, and said
   * their name. One line without it, then the name again (a chain of "he"s loses people).
   */
  private continues(kart: number | undefined): boolean {
    return (
      kart !== undefined &&
      this.lastSubj === kart &&
      this.lastSubjSaid &&
      this.tick - this.lastSubjAt <= CONT_S * TICK_RATE
    );
  }
  /** His read, for a line about this racer (or about nobody). */
  private readFor(cat: Category, kart: number | undefined): Read {
    const t = this.tick,
      S = TICK_RATE;
    return {
      ...this.read,
      prevCat: this.prevCat,
      prevAgo: (t - this.prevEnd) / S,
      interruptedAgo: (t - this.interruptedAt) / S,
      hot: this.hot,
      repeat: kart !== undefined && (this.knocks.get(kart + ':' + cat) ?? 0) >= 2,
      lastFor: kart !== undefined && this.lastSince[kart] >= 0 ? (t - this.lastSince[kart]) / S : 0,
    };
  }

  // ---------------------------------------------------------------- he notices
  /** A human still on the grid well after the start, or driving the wrong way: once each a race. */
  // (Parked and the wrong way are held while he finishes a line, like any moment that matters: they are noticed once.)
  private notice(race: RaceState): Moment | null {
    const t = this.tick,
      S = TICK_RATE;
    let out: Moment | null = null;
    race.karts.forEach((k, i) => {
      if (!this.isHuman(i) || k.finished) return;
      if (Math.abs(k.speed) < 0.5) {
        if (this.stillSince[i] < 0) this.stillSince[i] = t;
      } else this.stillSince[i] = -1;
      if (
        !out &&
        t > (SETTLE + 1) * S &&
        this.stillSince[i] >= 0 &&
        t - this.stillSince[i] >= PARKED_S * S &&
        k.total < 0.05 &&
        !this.noticed.has('p' + i)
      ) {
        this.noticed.add('p' + i);
        out = { cat: 'parked', p: 2, kart: i };
      }
      if (t % S === 0) {
        const back = this.lastTotal[i] - k.total;
        this.lastTotal[i] = k.total;
        if (!out && t > SETTLE * S && back > WRONG_LAPS && back < 0.5 && !this.noticed.has('w' + i)) {
          this.noticed.add('w' + i);
          out = { cat: 'wrongway', p: 2, kart: i };
        }
      }
    });
    return out;
  }
  /** "Go on. Go on." Under his breath, when it's close at the front on the last lap. */
  private mutter(race: RaceState, order: number[]): Cue | null {
    const t = this.tick;
    if (
      this.phase !== 'late' ||
      this.mutters >= MUTTER_MAX ||
      t % (TICK_RATE / 2) !== 0 ||
      t < this.busyUntil ||
      t - this.lastMutter < MUTTER_GAP * TICK_RATE
    )
      return null;
    const a = order[0],
      b = order[1];
    if (
      b === undefined ||
      race.karts[a].total - race.karts[b].total > CLOSE_LAPS * 2 ||
      !(this.isHuman(a) || this.isHuman(b)) ||
      this.rand() >= MUTTER
    )
      return null;
    // Not on the heels of a knock ("That'll sting." then "Hold it." makes no sense): a moment's quiet first.
    if ((this.prevCat && KNOCKS.has(this.prevCat)) || t - this.prevEnd < MUTTER_QUIET * TICK_RATE) return null;
    // Muttering at a fight nobody knows about is muttering at nothing: tell them first ("Nothing in it at the front.").
    if (t - this.battleAt > BATTLE_S * TICK_RATE) {
      if (race.karts[a].total - race.karts[b].total > CLOSE_LAPS) return null;
      const p = this.plain(race, order, 'close');
      if (p) this.lastMutter = t;
      return p;
    }
    const c = this.say('mutter', { p: 0 });
    if (c) {
      this.mutters++;
      this.lastMutter = t;
      c.u = 1;
    }
    return c;
  }
  /** Somebody honked (horns are heard by everyone online). Now and then he answers; null when he lets it go. */
  honk(kart: number, tick: number): Cue | null {
    this.tick = Math.max(this.tick, tick);
    const t = this.tick;
    if (
      !this.isHuman(kart) ||
      this.lateAt ||
      this.awayUntil ||
      this.winDone ||
      t <= SETTLE * TICK_RATE ||
      t < this.busyUntil ||
      this.honks >= HONK_MAX ||
      t - this.lastHonk < HONK_GAP * TICK_RATE
    )
      return null;
    this.lastHonk = t;
    if (this.rand() >= HONK) return null;
    const c = this.say('honk', { p: 1, kart });
    if (c) this.honks++;
    return this.take(c);
  }

  /** "Still out front.", "Nothing in it at the front.", "Strung out now.": only what is true right now. */
  private plain(race: RaceState, order: number[], only?: NonNullable<Line['when']>): Cue | null {
    const t = this.tick,
      lead = order[0],
      second = order[1],
      when = new Set<NonNullable<Line['when']>>();
    // "Still out front." once in a while, not every time he looks up.
    if (this.called >= 0 && t - this.leaderSince >= STEADY_S * TICK_RATE && t - this.steadyAt >= STEADY_GAP * TICK_RATE)
      when.add('steady');
    if (second !== undefined && race.karts[lead].total - race.karts[second].total <= CLOSE_LAPS) when.add('close');
    const humans = order.filter((i) => this.isHuman(i) && !race.karts[i].finished);
    if (humans.length >= 2 && race.karts[humans[0]].total - race.karts[humans[humans.length - 1]].total >= SPREAD_LAPS)
      when.add('spread');
    if (only && !when.has(only)) return null;
    // Now and then, where the front two stand instead.
    if (!only && this.rand() < PICTURE) {
      const c = this.picture(race, order);
      if (c) return c;
    }
    // The next line comes sooner after a plain one.
    this.soon = true;
    // A "bloke" line is never about a leader he takes for a woman.
    const subjFem = (l: Line) => {
      const s = SUBJECT[l.id] ?? SUBJECT[l.id.replace(/-k$/, '')];
      return !!s && this.fem[s === 'leader' ? lead : second] && HE.test(l.say);
    };
    const c = this.say('plain', {
      p: 0,
      when,
      only: LINES.filter((l) => l.cat === 'plain' && (!only || l.when === only) && !subjFem(l)),
    });
    if (!c) {
      this.soon = false;
      return c;
    }
    // "Still out front." is about the leader: say who, unless he has just been talking about them.
    const subj = SUBJECT[c.c] ?? SUBJECT[c.c.replace(/-k$/, '')],
      k = subj === 'leader' ? lead : subj === 'second' ? second : undefined;
    if (k !== undefined) {
      c.n = k;
      if (!this.continues(k)) {
        const pre = this.prefix('plain', k, LINE_BY_ID.get(c.c)?.voice ?? 'calm', true);
        if (pre) {
          if (pre.nm) c.nm = pre.nm;
          if (pre.k) c.k = pre.k;
        }
      }
    }
    if (LINE_BY_ID.get(c.c)?.when === 'close') this.battleAt = t;
    if (LINE_BY_ID.get(c.c)?.when === 'steady') this.steadyAt = t;
    {
      const l = LINE_BY_ID.get(c.c);
      if (l && !l.when && !l.phase && !NEEDS_ANY(l.id)) this.fillerAt = t;
      if (l?.phase === 'late') this.countdowns++;
    }
    return c;
  }

  /** The letters and digits of a name he will spell out, or '' (too short, too long, a wallet address). */
  private letters(kart: number): string {
    const name = (this.s.karts[kart].name ?? '').trim();
    if (/^0x/i.test(name)) return '';
    const s = name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    return s.length >= SPELL_MIN && s.length <= SPELL_MAX ? s : '';
  }
  /** "I'm not even trying this one. I'll spell it." + a clip a letter + "Good luck to them." */
  private spellCue(kart: number): Cue | null {
    this.spelled.add(kart);
    if (this.tick < this.busyUntil) return null;
    const fits = (l: Line) => !this.used.has(l.id) && this.inVoice(l);
    const open = this.choose(LINES.filter((l) => l.cat === 'spellopen' && fits(l)));
    const parts = [...this.letters(kart)].map((ch) => LINES.find((l) => l.cat === 'spell' && l.tag === ch));
    if (!open || !parts.length || parts.some((x) => !x)) return null;
    const end = this.choose(LINES.filter((l) => l.cat === 'spellend' && fits(l)));
    this.used.add(open.id);
    if (end) this.used.add(end.id);
    this.named.add(kart);
    this.hot = false;
    this.claim(
      open.say.length / CHARS_PER_S + 0.4 + parts.length * 0.55 + (end ? end.say.length / CHARS_PER_S + 0.3 : 0),
      0,
    );
    return { c: open.id, p: 0, n: kart, q: [...parts.map((x) => x!.id), ...(end ? [end.id] : [])] };
  }

  private reactNoise(cat: Category): Noise | undefined {
    const m = this.s.mood;
    if (m === 'knackered') return this.rand() < 0.3 ? this.pick(['sigh', 'groan']) : undefined;
    if (cat === 'wall' || cat === 'fall') return this.rand() < 0.2 ? this.pick(['laugh', 'chuckle']) : undefined;
    return undefined;
  }

  /** Index of a human in a pair that has swapped places RIVAL_SWAPS times in the window, or -1. */
  private rivals(order: number[]): number {
    const pos = new Map(order.map((k, i) => [k, i]));
    const humans = this.s.karts.map((_, i) => i).filter((i) => this.isHuman(i));
    for (let i = 0; i < humans.length; i++)
      for (let j = i + 1; j < humans.length; j++) {
        const a = humans[i],
          b = humans[j],
          key = a + '-' + b,
          ahead = pos.get(a)! < pos.get(b)!;
        const was = this.pairAhead.get(key);
        this.pairAhead.set(key, ahead);
        if (was === undefined || was === ahead) continue;
        const list = (this.swaps.get(key) ?? []).filter((x) => this.tick - x <= RIVAL_WINDOW * TICK_RATE);
        list.push(this.tick);
        this.swaps.set(key, list);
        if (list.length >= RIVAL_SWAPS) {
          this.rivalPair = ahead ? [a, b] : [b, a];
          return ahead ? a : b;
        }
      }
    return -1;
  }

  /** Picks a line for a moment and claims the booth, or returns null (busy with something as important, or nothing left). */
  private say(cat: Category, o: SayOpts): Cue | null {
    const t = this.tick;
    if (t < this.busyUntil && !(o.p >= 4 || cat === 'go')) return null;
    // Not too much of one thing in a race, and not two of a kind too close together.
    const cap = cat === 'nerd' ? (this.s.mood === 'nerd' ? 4 : 2) : CAT_MAX[cat];
    if (cap !== undefined && (this.catCount.get(cat) ?? 0) >= cap) return null;
    const gap = CAT_GAP[cat];
    if (gap && t - (this.catAt.get(cat) ?? -1e9) < gap * TICK_RATE) return null;
    const kart = o.kart !== undefined && o.kart >= 0 ? o.kart : undefined;
    const target = kart === undefined ? undefined : this.s.karts[kart];
    const fem = kart !== undefined && this.fem[kart],
      snorkel = !!target?.snorkel,
      rookie = !!target?.rookie;
    const m = this.s.mood;
    // Name lines only for a racer whose name has that quirk, once a race; most of the time it gets one when it can.
    const quirk = kart !== undefined && !this.named.has(kart) ? this.quirk[kart] : undefined;
    // Only what is true right now (context.ts), and only lines that have been voiced.
    const r = this.readFor(cat, kart);
    let base = (o.only ?? LINES).filter(
      (l) =>
        l.cat === cat &&
        !this.used.has(l.id) &&
        voiced(l.id) &&
        holds(l.id, r) &&
        // "Someone got hit." is his hungover shtick, and never for a new leader or the winner: those say who.
        !(kart !== undefined && ANON.test(l.say) && (m !== 'knackered' || cat === 'lead' || cat === 'win')) &&
        // Never beer twice running.
        !(this.beerLast && BEER.test(l.say)) &&
        // Nobody to call "you lot" when he has one listener.
        !(this.solo && CROWD.test(l.say)) &&
        // A long yarn waits for a quiet race.
        !(o.p === 0 && YARN.has(cat) && clipSeconds(l.id) > LONG_S && r.quietFor < YARN_QUIET) &&
        (!l.track || l.track === this.s.trackId) &&
        (!l.mood || l.mood === m) &&
        this.inVoice(l) &&
        (!l.name || l.name === quirk) &&
        (!l.item || (o.item !== undefined && l.item.includes(o.item))) &&
        (!l.walls || l.walls === o.walls) &&
        (!l.phase || l.phase === this.phase) &&
        (!l.moment || l.moment === o.moment) &&
        (!l.champ || !!o.only) &&
        (!l.when || !!o.when?.has(l.when)) &&
        (!(o.maxS ?? (o.p === 0 && this.tense ? TENSE_S : 0)) || clipSeconds(l.id) <= (o.maxS ?? TENSE_S)) &&
        // A racer he takes for a woman (by her name) never gets a "he" line about her.
        (!fem || !!l.gent || !HE.test(l.say)),
    );
    // A little reaction that suits the knock ("Unlucky." for a hit, "Easy, tiger." for a wall).
    if (cat === 'react' && o.moment) {
      const on = o.moment as 'wall' | 'hit' | 'fall';
      base = base.filter((l) => !REACT_ON[l.id] || REACT_ON[l.id].includes(on));
    }
    // An item hit is often just called, short and plain ("Got him."), not a joke every time.
    if (cat === 'hit') {
      const dry = base.filter((l) => l.dry);
      if (dry.length && this.rand() < DRY_HIT) base = dry;
    }
    // Not starting the way one of his last few lines did ("That's the flag!" ... "That's the race."), nor the way an
    // earlier line of the same kind did ("From the clouds!" ... "From the back of the field!"), nor with a phrase he
    // has already used this race. With nothing fresh left: any, except a sign-off that would echo the winner's call.
    {
      const fresh = base.filter((l) => this.fresh(l));
      base = fresh.length ? fresh : cat === 'signoff' ? base.filter((l) => !this.opens.includes(openerOf(l.id))) : base;
    }
    // A plain call says what is going on when there is something to say; a filler ("On they go.") now and then only.
    if (cat === 'plain') {
      // "Not long now.", "Nearly home.", "Last few corners.": two of those a race is plenty.
      if (this.countdowns >= 2) base = base.filter((l) => l.phase !== 'late');
      const now = base.filter((l) => l.when || l.phase || NEEDS_ANY(l.id));
      if (now.length && (this.rand() < 0.6 || t - this.fillerAt < FILLER_GAP * TICK_RATE)) base = now;
    }
    // Excited or measured, when the moment has lines in that voice.
    const energy = o.energy ?? (HYPE_ALWAYS.has(cat) ? 'hype' : undefined);
    if (energy && m !== 'knackered') {
      const v = base.filter((l) => (l.voice === 'hype') === (energy === 'hype'));
      if (v.length) base = v;
    }
    // Lines about this item, this stage of the race or this name come first when there are any.
    if (o.item !== undefined) {
      const it = base.filter((l) => l.item);
      if (it.length && this.rand() < 0.65) base = it;
    }
    if (cat === 'colour') {
      // The track's own set pieces (the whale, the mothership) and, on Downpour Drift, the bush bloke in the big city
      // come up about a third of the time.
      const tr = base.filter((l) => l.track);
      if (tr.length && this.rand() < 0.3) base = tr;
      else {
        const ph = base.filter((l) => l.phase);
        if (ph.length && this.rand() < 0.35) base = ph;
      }
    }
    if (quirk && cat !== 'name') {
      const named = base.filter((l) => l.name);
      base = named.length && this.rand() < 0.7 ? named : base.filter((l) => !l.name);
    }
    // His mood shows in most lines on a knackered or nerd day, never on a larrikin day.
    const moody = base.filter((l) => l.mood);
    const moodShare = m === 'knackered' ? 0.7 : 0.5;
    let pool = moody.length && this.rand() < moodShare ? moody : base.filter((l) => !l.mood);
    if (!pool.length) pool = base;
    // A lady (to Reg) gets the gentleman's lines when there are any; nobody else does (they say "she").
    const gent = pool.filter((l) => l.gent && l.level === undefined);
    const plain = pool.filter((l) => !l.gent);
    const cleanPool = (fem && gent.length && this.rand() < 0.9 ? gent : plain).filter((l) => !l.level);
    const pickFrom = cleanPool.length ? cleanPool : plain.filter((l) => !l.level);
    const c = this.choose(pickFrom);
    if (!c) return null;
    // The crude alternative: hard pub roasts for Snorkel Explorers only, pub language for anyone. The gentleman spares
    // ladies; nobody swears at a first-timer.
    let x: Line | undefined,
      xs: Line[] = [];
    if (!(fem && c.gent) && !rookie) {
      const same = plain.filter((l) => !!l.name === !!c.name);
      const crude = same.filter((l) => l.level === 2 && snorkel);
      const pub = same.filter((l) => l.level === 1);
      const r = this.rand();
      xs = crude.length && r < 0.75 ? crude : pub.length && r < (snorkel ? 0.9 : 0.4) ? pub : [];
      x = this.choose(xs);
    }
    // Who it is about, said first: their name, or their kart. Some lines make no sense without it, and a line about a
    // racer always says who, unless his last line was about the same racer ("Carl's hit the wall. ... Tidy that up.").
    // Not before a line about a name he can't say (it would say it).
    const cont = this.continues(kart) && !ALWAYS_NAME.has(cat);
    const anon = ANON.test(c.say);
    const must =
      !!c.pre ||
      (kart !== undefined &&
        NAMED.has(cat) &&
        !cont &&
        !c.name &&
        !anon &&
        !(cat === 'rookie' && o.moment === 'signon') &&
        !(cat === 'dusty' && o.moment === 'signon'));
    const pre = kart === undefined || ((c.name || anon) && !c.pre) ? undefined : this.prefix(cat, kart, c.voice, must);
    if (c.pre && !pre) return null;
    // One name clip serves both lines, so the crude one must be in the same voice.
    if (pre && x && x.voice !== c.voice) x = undefined;
    this.used.add(c.id);
    if (x) this.used.add(x.id);
    if (kart !== undefined && (c.name || x?.name)) this.named.add(kart);
    if (pre && kart !== undefined) {
      this.lastNamed = kart;
      this.lastNamedAt = t;
    }
    const b = this.bridge(cat, o.p, c.voice === 'hype', BEER.test(c.say));
    this.hot = c.voice === 'hype';
    let noise = o.noise;
    // after a line that had one, and none before a line that starts with its own "Oh" or "Ooh".
    if (
      noise &&
      !PLOT_NOISE.has(noise) &&
      (this.noiseLast || INTERJECTION.test(c.say) || (b && INTERJECTION.test(b.say)))
    )
      noise = undefined;
    // The same "ooh" twice in a race gives the game away: each of his noises once a race, a few at most (the door, the
    // dunny, the phone and the earpiece belong to their story and always play).
    if (noise && !PLOT_NOISE.has(noise)) {
      if (this.noisesUsed.has(noise) || this.noiseCount >= NOISE_MAX) noise = undefined;
      else {
        this.noisesUsed.add(noise);
        this.noiseCount++;
      }
    }
    const longest = Math.max(c.say.length, x?.say.length ?? 0);
    this.claim(cueSeconds('x'.repeat(longest + (b ? b.say.length : 0)), !!noise) + (pre ? PREFIX_S : 0), o.p);
    // Only real chat (a yarn, the scenery, a rant) is a change of subject for "Back to the racing".
    this.lastChat = o.p === 0 && CHAT.has(cat);
    this.catCount.set(cat, (this.catCount.get(cat) ?? 0) + 1);
    this.catAt.set(cat, t);
    // Now and then a second thought follows one of his own chat lines.
    if (
      o.p === 0 &&
      (cat === 'colour' || cat === 'story' || cat === 'rant' || cat === 'last' || cat === 'nerd') &&
      this.rand() < AFTERTHOUGHT
    ) {
      this.afterDue = this.busyUntil + Math.round((1 + this.rand()) * TICK_RATE);
      this.afterFor = c.id;
    }
    return {
      c: c.id,
      ...(x ? { x: x.id } : {}),
      ...(noise ? { w: noise } : {}),
      ...(b ? { b: b.id } : {}),
      p: o.p,
      ...(kart !== undefined ? { n: kart } : {}),
      ...(pre?.nm ? { nm: pre.nm } : {}),
      ...(pre?.k ? { k: pre.k } : {}),
      ...(c.pre ? { r: 1 as const } : {}),
    };
  }

  /**
   * Whether he says who a line is about before it, and how: the racer's name when the name box has made a clip of it
   * in this voice, otherwise (less often) their kart. `must`: the line makes no sense without one.
   */
  private prefix(cat: Category, kart: number, voice: Voice, must: boolean): { nm?: Voice; k?: string } | undefined {
    const who = this.s.karts[kart];
    const named = !!who.nameVoices?.includes(voice);
    const k = who.kartId
      ? LINES.find((l) => l.cat === 'kart' && l.kart === who.kartId && l.voice === voice && voiced(l.id))?.id
      : undefined;
    if (!named && !k) return undefined;
    if (!must) {
      if (this.lastNamed === kart && this.tick - this.lastNamedAt < NAME_GAP * TICK_RATE) return undefined;
      const chance = (named ? SAY_NAME : SAY_KART)[cat];
      if (!chance || this.rand() >= chance) return undefined;
    }
    return { ...(named ? { nm: voice } : {}), ...(k ? { k } : {}) };
  }

  /** A comparison built from two clips: "He's going round like" + "a wheelie bin in a cyclone." */
  private combo(open: Category, part: Category, o: { p: number; kart: number }): Cue | null {
    if (this.tick < this.busyUntil && o.p <= this.busyP) return null;
    const m = this.s.mood;
    const fits = (l: Line) =>
      !this.used.has(l.id) &&
      (!l.mood || l.mood === m) &&
      (!l.track || l.track === this.s.trackId) &&
      this.inVoice(l) &&
      voiced(l.id) &&
      (!this.fem[o.kart] || !HE.test(l.say));
    const opener = this.choose(LINES.filter((l) => l.cat === open && fits(l)));
    const tail = this.choose(LINES.filter((l) => l.cat === part && fits(l)));
    if (!opener || !tail) return null;
    // Who it is about, first, unless he has just been talking about them.
    const pre = this.continues(o.kart) ? undefined : this.prefix(open, o.kart, opener.voice, true);
    this.used.add(opener.id);
    this.used.add(tail.id);
    this.hot = tail.voice === 'hype';
    this.claim((opener.say.length + tail.say.length) / CHARS_PER_S + 0.6 + (pre ? PREFIX_S : 0), o.p);
    this.lastChat = false; // a crack about a racer is still the race
    return {
      c: opener.id,
      p: o.p,
      n: o.kart,
      q: [tail.id],
      ...(pre?.nm ? { nm: pre.nm } : {}),
      ...(pre?.k ? { k: pre.k } : {}),
    };
  }

  /**
   * What he reckons a racer's tag means: its own line for a tag he knows, a line for numbers, otherwise a guess, one
   * word for each letter ("I reckon it stands for... Lager. Footy. Grog. Makes sense to me.").
   */
  private tagCue(kart: number): Cue | null {
    const t = this.tick,
      tag = (this.s.karts[kart].tag ?? '').toUpperCase();
    this.tagged.add(kart);
    if (!/^[A-Z0-9]{1,3}$/.test(tag) || (t < this.busyUntil && this.busyP >= 0)) return null;
    // Knackered, he can't be bothered guessing: one weary remark and no more.
    if (this.s.mood === 'knackered')
      return this.say('tag', { p: 0, kart, only: LINES.filter((l) => l.cat === 'tag' && l.tag === '?') });
    const known = LINES.filter((l) => l.cat === 'tag' && l.tag === tag);
    if (known.length) return this.say('tag', { p: 0, kart, only: known });
    if (/^[0-9]+$/.test(tag)) {
      const c = this.say('tag', { p: 0, kart, only: LINES.filter((l) => l.cat === 'tag' && l.tag === '#') });
      if (c) return c;
    }
    const m = this.s.mood;
    const openers = LINES.filter(
      (l) => l.cat === 'tag' && l.tag === '?' && !this.used.has(l.id) && (!l.mood || l.mood === m) && this.inVoice(l),
    );
    const moody = openers.filter((l) => l.mood),
      plain = openers.filter((l) => !l.mood);
    const opener = this.choose(moody.length && this.rand() < 0.7 ? moody : plain.length ? plain : openers);
    if (!opener) return null;
    const words = [...tag].map((ch) => this.choose(LINES.filter((l) => l.cat === 'tagword' && l.tag === ch)));
    if (words.some((w) => !w)) return null;
    const end = this.choose(LINES.filter((l) => l.cat === 'tagend' && !this.used.has(l.id)));
    const q = [...words.map((w) => w!.id), ...(end ? [end.id] : [])];
    this.used.add(opener.id);
    if (end) this.used.add(end.id);
    const len = opener.say.length + words.reduce((a, w) => a + w!.say.length, 0) + (end?.say.length ?? 0);
    this.hot = false;
    // Whose tag, first.
    const pre = this.continues(kart) ? undefined : this.prefix('tag', kart, opener.voice, true);
    this.claim(len / CHARS_PER_S + 0.4 + q.length * 0.35 + (pre ? PREFIX_S : 0), 0);
    return { c: opener.id, p: 0, n: kart, q, ...(pre?.nm ? { nm: pre.nm } : {}), ...(pre?.k ? { k: pre.k } : {}) };
  }

  private inVoice(l: Line): boolean {
    return this.s.mood === 'knackered' ? l.voice === 'hungover' : l.voice !== 'hungover';
  }
  /** Whether a moment on the track earns the excited voice (see HYPE_ALWAYS). Undefined: either, as the lines fall. */
  private energyFor(cat: Category, kart: number): Energy | undefined {
    const nerd = this.s.mood === 'nerd';
    if (cat === 'lastlap') return nerd ? 'calm' : undefined;
    if (cat === 'squash') return !nerd && (this.isHuman(kart) || kart === this.leader) ? 'hype' : 'calm';
    if (cat === 'storm' || cat === 'wake' || cat === 'pump') return nerd ? 'calm' : undefined;
    return undefined;
  }

  /** Starts differently from his last few lines and from his other lines of its kind, and repeats no phrase of this race. */
  private fresh(l: Line): boolean {
    const o = openerOf(l.id);
    return (
      !this.opens.includes(o) && !this.catOpens.get(l.cat)?.has(o) && !phrasesOf(l.id).some((g) => this.phrases.has(g))
    );
  }
  private shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  private pendingBridge = false;
  /**
   * A transition for a change of subject, or none: something big cutting into his chat ("Oh, hang on!"), the race
   * needing a call just after he chatted ("Meanwhile, out on the track."), back to chat just after a call ("Anyway.").
   */
  private bridge(cat: Category, p: number, hype: boolean, beer = false): Line | undefined {
    if (NO_BRIDGE.has(cat) || this.lastBridged) return undefined;
    const t = this.tick,
      talking = t < this.busyUntil,
      recent = t - this.lastEnd <= BRIDGE_WINDOW * TICK_RATE;
    let kind: Category | null = null,
      chance = 0;
    if (talking && this.lastChat && p >= 2) {
      kind = 'cutin';
      chance = BRIDGE_CUTIN;
    } else if (!talking && recent && this.lastChat && p >= 1) {
      kind = 'torace';
      chance = BRIDGE_TORACE;
    } else if (!talking && recent && !this.lastChat && p === 0) {
      kind = 'resume';
      chance = this.hot ? BRIDGE_RESUME_HOT : BRIDGE_RESUME;
    }
    if (!kind || this.rand() >= chance) return undefined;
    const m = this.s.mood;
    // A cut-in is in the voice of the call it leads into: no shouting "Hang on!" ahead of a measured line.
    const r = { ...this.readFor(cat, undefined), next: cat };
    const pool = LINES.filter(
      (l) =>
        l.cat === kind &&
        !this.used.has(l.id) &&
        (!l.mood || l.mood === m) &&
        this.inVoice(l) &&
        this.fresh(l) &&
        voiced(l.id) &&
        holds(l.id, r) &&
        !((this.beerLast || beer) && BEER.test(l.say)) &&
        (kind !== 'cutin' || m === 'knackered' || (l.voice === 'hype') === hype),
    );
    const moody = pool.filter((l) => l.mood);
    const pick = this.choose(
      moody.length && this.rand() < 0.6
        ? moody
        : pool.filter((l) => !l.mood).length
          ? pool.filter((l) => !l.mood)
          : pool,
    );
    if (pick) {
      this.used.add(pick.id);
      this.pendingBridge = true;
    }
    return pick;
  }
  /**
   * Takes the booth. Chat (priority 0) keeps its own clock: the next quiet-stretch line comes due 9 to 14 s after the
   * last one, however busy the race is; anything else only makes it wait until he has finished and drawn breath.
   */
  private claim(seconds: number, p: number, bridged = false) {
    this.busyUntil = this.tick + Math.ceil(seconds * TICK_RATE);
    this.busyP = p;
    this.lastChat = p === 0;
    this.lastEnd = this.busyUntil;
    this.lastBridged = bridged || this.pendingBridge;
    this.pendingBridge = false;
    if (p === 0) this.idleIn();
    else
      this.nextIdle = Math.max(this.nextIdle, this.busyUntil + Math.round((this.hot ? AFTER_HOT : AFTER) * TICK_RATE));
  }
  private isHuman(k: number): boolean {
    return !!this.s.karts[k]?.human;
  }
  /**
   * When the next quiet-stretch line is due. Not a metronome: mostly 9 to 14 s, now and then a long quiet or a quick
   * second line, and sooner after a plain call.
   */
  private idleIn() {
    const nerd = this.s.mood === 'nerd',
      r = this.rand();
    let s = (nerd ? NERD_IDLE_MIN : IDLE_MIN) + Math.pow(r, 1.7) * IDLE_SPAN;
    if (this.soon) {
      this.soon = false;
      s = 4 + r * 4;
    } else {
      const kind = this.rand();
      if (kind < LONG_QUIET && !nerd) s = 18 + r * 8;
      else if (kind < LONG_QUIET + QUICK) s = 4 + r * 2.5;
    }
    this.nextIdle = Math.max(this.busyUntil, this.tick) + Math.round(s * TICK_RATE);
  }
  /** One of these at random; of lines, one this lobby has not heard lately when there is one. */
  private choose<T>(a: readonly T[]): T | undefined {
    if (this.avoid.size && a.length > 1) {
      const fresh = a.filter((x) => !this.avoid.has((x as { id?: string }).id ?? ''));
      if (fresh.length) a = fresh;
    }
    return a.length ? a[Math.floor(this.rand() * a.length)] : undefined;
  }
  private pick<const T>(a: readonly T[]): T {
    return a[Math.floor(this.rand() * a.length)];
  }
  /** mulberry32 */
  private rand(): number {
    this.rng = (this.rng + 0x6d2b79f5) >>> 0;
    let t = this.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
