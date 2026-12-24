// A wallet's race record: totals, best laps per track (with items and without), badges and the titles they unlock.
// Pure logic, tested in scripts/test-profile.mjs. Only finished races count; a restart or quit counts for
// nothing. Saved with the profile (online for the server's wallet), but written by the game, so it is the
// player's own record, not a leaderboard: nothing here is trusted by anyone else.
import { PERK_LIST } from '../../shared/progression/perks.ts';
import { canonicalTrackId } from '../../shared/net/legacyTrackIds.ts';
import { RACE_CLASSES, isRaceClass, type RaceClass } from '../../shared/sim/leverage.ts';
import { weightOf, type WeightClass } from '../../shared/sim/kartStats.ts';
import { CUP_IDS, type CupId } from '../cups/cups.ts';

/** Was it an items race? (Until 2026-11-22 items races were 'party' or 'pro'; those best laps now count as 'on'.) */
export type Rules = 'on' | 'off';
export const RULES: readonly Rules[] = ['on', 'off'];
export type TrackRecord = {
  races: number;
  wins: number;
  podiums: number;
  /** Offline wins (against Hard CPUs: CPUs are always Hard since 2026-11-23). */
  hard: number;
  /** Online races and online wins on this track. */
  online: number;
  onlineWins: number;
  /** Wins in each class (Leverage or Pump). Wins saved before Leverage are 20x. */
  classWins: Partial<Record<RaceClass, number>>;
  /** Best lap in sim ticks (60 a second) per class, with items on and off. Best laps saved before Leverage are 20x. */
  best: Partial<Record<RaceClass, Partial<Record<Rules, number>>>>;
};
export type KartRecord = {
  races: number;
  wins: number;
  /** Wins in each class (Leverage or Pump). */
  classWins: Partial<Record<RaceClass, number>>;
};
/** Races, wins, online wins and last places in one class. */
export type ClassRecord = { races: number; wins: number; onlineWins: number; last: number };
export type Record_ = {
  races: number;
  wins: number;
  podiums: number;
  online: number;
  /** Online wins and online podiums. */
  onlineWins: number;
  onlinePodiums: number;
  /** Wins in a row as of the last finished race, and the longest run ever. */
  streak: number;
  bestStreak: number;
  /** Online wins in a row: as of the last online race, and the longest run ever. */
  onlineStreak: number;
  bestOnlineStreak: number;
  /** Races finished without falling off or getting stuck. */
  clean: number;
  /** Drift boosts, every finished race added up. */
  drifts: number;
  /** Wins with items off. */
  pure: number;
  /** Laps, race time (sim ticks) and distance (metres) of every finished race added up. */
  laps: number;
  ticks: number;
  metres: number;
  /** Different days raced on, and the last of them (days since 1970, UTC). */
  days: number;
  lastDay: number;
  /** Items used, and items races finished without being hit once. */
  items: number;
  untouched: number;
  /** Places gained between the grid and the flag, every finished race added up. */
  gained: number;
  tracks: Record<string, TrackRecord>;
  karts: Record<string, KartRecord>;
  /** Per class (Leverage or Pump). Races saved before Leverage are not counted here (their wins are 20x on each track). */
  classes: Partial<Record<RaceClass, ClassRecord>>;
  /** Karts shoved aside in a Large Cap, every finished race added up (Leverage weight classes). */
  shoves: number;
  /**
   * Races finished holding a Snorkel Explorer, and wins on each track while holding one (the Snorkel badges, owner
   * 2026-11-27). Only counted from that day on.
   */
  snork: { races: number; trackWins: Record<string, number> };
  /**
   * Cups run to the end (src/cups/cups.ts; owner, 2026-11-28), per cup: runs finished, cup wins, top-three finishes,
   * the best place (lower is better), and runs with every race won.
   */
  cups: Partial<Record<CupId, CupRecord>>;
  /** Badge id -> date earned (ms). */
  badges: Record<string, number>;
};
export type CupRecord = { runs: number; wins: number; podiums: number; best: number; perfect: number };
export type RaceResult = {
  track: string;
  online: boolean;
  rules: Rules;
  difficulty: 'hard' | 'online';
  kart: string;
  /** The race's class. Absent: 20x. */
  leverage?: RaceClass;
  place: number;
  field: number;
  finishTick: number;
  /** Ticks for each completed lap, in order. */
  laps: number[];
  /** Ticks between this kart and second place, when this kart won (null otherwise). */
  winMargin: number | null;
  falls: number;
  stuck: number;
  driftBoosts: number;
  /** Place when the first lap was completed. */
  placeAfterLap1: number;
  /** Place on the starting grid (absent: unknown). */
  grid?: number;
  /** Items used and item hits taken (items races). */
  itemsUsed?: number;
  itemHits?: number;
  /** Fastest the kart went (m/s). */
  topSpeed?: number;
  /** Length of one lap (m). */
  lapLength?: number;
  /** People in the race, this player included (1 offline). */
  humans?: number;
  /** Led at the end of every lap (Pump badges). */
  ledEveryLap?: boolean;
  /** Karts this player shoved aside in collisions, and times this player was bumped (weight-class badges). */
  shoves?: number;
  bumps?: number;
  /** Kart ids of the karts that finished behind this player. */
  behind?: readonly string[];
  /** The wallet held a Snorkel Explorer (the Snorkel badges). */
  snorkel?: boolean;
  /** Every track a player can race, for the badges that need all of them. */
  allTracks: readonly string[];
  /** The karts the "every kart" badges count: the six everyone starts with. */
  allKarts: readonly string[];
};
/** What the "every track" and "every kart" badges count against. */
export type BadgeCtx = { tracks: readonly string[]; karts: readonly string[] };

export type BadgeGroup =
  | 'career'
  | 'winning'
  | 'leverage'
  | 'cups'
  | 'weight'
  | 'driving'
  | 'items'
  | 'tracks'
  | 'karts'
  | 'online'
  | 'snorkel';
export const BADGE_GROUPS: readonly { id: BadgeGroup; label: string }[] = [
  { id: 'career', label: 'Career' },
  { id: 'winning', label: 'Winning' },
  { id: 'leverage', label: 'Leverage' },
  { id: 'cups', label: 'Cups' },
  { id: 'weight', label: 'Weight' },
  { id: 'driving', label: 'Driving' },
  { id: 'items', label: 'Items' },
  { id: 'tracks', label: 'Tracks' },
  { id: 'karts', label: 'Karts' },
  { id: 'online', label: 'Online' },
  { id: 'snorkel', label: 'Snorkel Explorers' },
];
/**
 * One achievement. Each badge unlocks exactly one title (`titleId`, shown as `title`).
 * `progress` is [have, need] for a badge the record alone decides: it is earned when have reaches need.
 * A badge with `race` instead is earned by something that happens in one race.
 * A badge with neither is given by the game when the server says so (grantBadge: the Reef Record).
 */
export type Badge = {
  id: string;
  label: string;
  how: string;
  icon: string;
  group: BadgeGroup;
  titleId: string;
  title: string;
  progress?: (r: Record_, c: BadgeCtx) => readonly [number, number];
  race?: (x: RaceFacts) => boolean;
};
/** One finished race, worked out once for the single-race badges. */
export type RaceFacts = {
  r: RaceResult;
  win: boolean;
  podium: boolean;
  clean: boolean;
  /** The race's class (20x when the result names none) and the player's weight class. */
  cls: RaceClass;
  weight: WeightClass;
  /** Completed laps of ten seconds or more. */
  laps: number[];
};

export const PHOTO_FINISH_TICKS = 15;
/** Runaway: five seconds clear of second place. Landslide: ten. */
export const RUNAWAY_TICKS = 300,
  LANDSLIDE_TICKS = 600;
export const DRIFT_ROYALTY_BOOSTS = 15,
  SIDEWAYS_BOOSTS = 30;
/** Top speeds (km/h). Hard CPUs touch about 240 on the boost strips. */
export const SPEED_DEMON_KMH = 220,
  WARP_SPEED_KMH = 245;
const KMH = 3.6;

const once = (n: number) => [Math.min(1, n), 1] as const;
const count = <T>(list: readonly T[], fn: (x: T) => boolean) => list.filter(fn).length;
const most = (vals: number[]) => vals.reduce((m, v) => Math.max(m, v), 0);
const hardWins = (r: Record_) => Object.values(r.tracks).reduce((n, t) => n + t.hard, 0);
const B = (
  group: BadgeGroup,
  id: string,
  icon: string,
  label: string,
  how: string,
  title: string,
  rule: Badge['progress'] | { race: NonNullable<Badge['race']> } | null,
  titleId = id,
): Badge => ({
  id,
  label,
  how,
  icon,
  group,
  titleId,
  title,
  ...(typeof rule === 'function' ? { progress: rule } : (rule ?? {})),
});
const total = (pick: (r: Record_) => number, need: number) => (r: Record_) => [pick(r), need] as const;
const inRace = (race: NonNullable<Badge['race']>) => ({ race });
const trackStat = (id: string, pick: (t: TrackRecord) => number, need: number) => (r: Record_) =>
  [r.tracks[id] ? pick(r.tracks[id]) : 0, need] as const;
const kartWin = (id: string) => (r: Record_) => once(r.karts[id]?.wins ?? 0);
const cupWin = (id: CupId) => (r: Record_) => once(r.cups[id]?.wins ?? 0);
/** Wins in a class: the class totals, and, for 20x, wins saved on tracks before Leverage. */
const classWins = (c: RaceClass) => (r: Record_) =>
  Math.max(
    r.classes[c]?.wins ?? 0,
    Object.values(r.tracks).reduce((n, t) => n + (t.classWins[c] ?? 0), 0),
  );
/** Tracks won on in a class, against every track. */
const everyTrackIn = (c: RaceClass) => (r: Record_, x: BadgeCtx) =>
  [count(x.tracks, (id) => (r.tracks[id]?.classWins[c] ?? 0) > 0), x.tracks.length] as const;
const trackClassWin = (id: string, c: RaceClass) => (r: Record_) => once(r.tracks[id]?.classWins[c] ?? 0);
const weightWins = (w: WeightClass) => (r: Record_) =>
  Object.entries(r.karts).reduce((n, [id, k]) => n + (weightOf(id) === w ? k.wins : 0), 0);
const TIERS: readonly RaceClass[] = ['5x', '20x', '50x', '100x'];
const M = 1000,
  HOUR = 60 * 60 * 60;

// ids are kept for good: saved records and saved titles point at them.
export const BADGES: readonly Badge[] = [
  // ---- Career: showing up, lap after lap.
  B('career', 'first-finish', '🏁', 'First Finish', 'Finish a race', 'Fresh Meat', (r) => once(r.races), 'racer'),
  B(
    'career',
    'warming-up',
    '🔰',
    'Warming Up',
    'Finish 5 races',
    'Tire Kicker',
    total((r) => r.races, 5),
  ),
  B(
    'career',
    'double-digits',
    '🔟',
    'Double Digits',
    'Finish 10 races',
    'Habit Forming',
    total((r) => r.races, 10),
  ),
  B(
    'career',
    'road-warrior',
    '🛣️',
    'Road Warrior',
    'Finish 25 races',
    'Asphalt Gremlin',
    total((r) => r.races, 25),
  ),
  B(
    'career',
    'fifty-up',
    '🧭',
    'Fifty Up',
    'Finish 50 races',
    'Certified Menace',
    total((r) => r.races, 50),
  ),
  B(
    'career',
    'centurion',
    '💯',
    'Centurion',
    'Finish 100 races',
    'Touch Grass Later',
    total((r) => r.races, 100),
    'veteran',
  ),
  B(
    'career',
    'lifer',
    '⏳',
    'Lifer',
    'Finish 250 races',
    'No Life, All Laps',
    total((r) => r.races, 250),
  ),
  B(
    'career',
    'iron-racer',
    '🦾',
    'Iron Racer',
    'Finish 500 races',
    'Built Different',
    total((r) => r.races, 500),
  ),
  B(
    'career',
    'thousand-club',
    '♾️',
    'Thousand Club',
    'Finish 1,000 races',
    'Seek Help',
    total((r) => r.races, 1000),
  ),
  B(
    'career',
    'lap-counter',
    '🔁',
    'Lap Counter',
    'Complete 100 laps',
    'Circle Enjoyer',
    total((r) => r.laps, 100),
  ),
  B(
    'career',
    'lap-machine',
    '⚙️',
    'Lap Machine',
    'Complete 1,000 laps',
    'Hamster Wheel',
    total((r) => r.laps, 1000),
  ),
  B(
    'career',
    'road-trip',
    '🚗',
    'Road Trip',
    'Drive 100 km',
    'Are We There Yet',
    total((r) => Math.floor(r.metres / M), 100),
  ),
  B(
    'career',
    'long-hauler',
    '🚚',
    'Long Hauler',
    'Drive 1,000 km',
    'Odometer Abuser',
    total((r) => Math.floor(r.metres / M), 1000),
  ),
  B(
    'career',
    'globetrotter',
    '🧳',
    'Globetrotter',
    'Drive 5,000 km',
    'Lost But Fast',
    total((r) => Math.floor(r.metres / M), 5000),
  ),
  B(
    'career',
    'seat-time',
    '⏱️',
    'Seat Time',
    'Race for an hour in total',
    'Seat Warmer',
    total((r) => Math.floor(r.ticks / HOUR), 1),
  ),
  B(
    'career',
    'ten-hour-club',
    '🕙',
    'Ten-Hour Club',
    'Race for 10 hours in total',
    'Sleep Is Optional',
    total((r) => Math.floor(r.ticks / HOUR), 10),
  ),
  B('career', 'on-the-box', '🥉', 'On the Box', 'Finish in the top three', 'Podium Tourist', (r) => once(r.podiums)),
  B(
    'career',
    'podium-regular',
    '🎖️',
    'Podium Regular',
    '10 podium finishes',
    'Champagne Sprayer',
    total((r) => r.podiums, 10),
  ),
  B(
    'career',
    'trophy-hunter',
    '🏆',
    'Trophy Hunter',
    '50 podium finishes',
    'Shelf Needs Room',
    total((r) => r.podiums, 50),
  ),
  B(
    'career',
    'trophy-cabinet',
    '🗄️',
    'Trophy Cabinet',
    '100 podium finishes',
    'Trophy Hoarder',
    total((r) => r.podiums, 100),
  ),
  B(
    'career',
    'weekly-racer',
    '📅',
    'Weekly Racer',
    'Race on 7 different days',
    'Weekend Menace',
    total((r) => r.days, 7),
  ),
  B(
    'career',
    'month-of-sundays',
    '🗓️',
    'Month of Sundays',
    'Race on 30 different days',
    'Clinically Hooked',
    total((r) => r.days, 30),
  ),
  // ---- Winning.
  B('winning', 'first-win', '🥇', 'First Win', 'Win a race', 'Beginner’s Luck', (r) => once(r.wins), 'champion'),
  B(
    'winning',
    'high-five',
    '✋',
    'High Five',
    'Win 5 races',
    'Not A Fluke',
    total((r) => r.wins, 5),
  ),
  B(
    'winning',
    'ten-wins',
    '⭐',
    'Ten Up',
    'Win 10 races',
    'Problem Child',
    total((r) => r.wins, 10),
    'ace',
  ),
  B(
    'winning',
    'quarter-century',
    '🎯',
    'Quarter Century',
    'Win 25 races',
    'Lap Bully',
    total((r) => r.wins, 25),
  ),
  B(
    'winning',
    'fifty-wins',
    '👑',
    'Half Century',
    'Win 50 races',
    'Final Boss',
    total((r) => r.wins, 50),
    'legend',
  ),
  B(
    'winning',
    'century-of-wins',
    '🏛️',
    'Century of Wins',
    'Win 100 races',
    'Rage Quit Factory',
    total((r) => r.wins, 100),
  ),
  B(
    'winning',
    'hat-trick',
    '🎩',
    'Hat-Trick',
    'Win 3 races in a row',
    'Three-Peat Pest',
    total((r) => r.bestStreak, 3),
    'hat-trick-hero',
  ),
  B(
    'winning',
    'on-a-roll',
    '🎲',
    'On a Roll',
    'Win 5 races in a row',
    'Walking Nerf Request',
    total((r) => r.bestStreak, 5),
  ),
  B(
    'winning',
    'perfect-ten',
    '♠️',
    'Perfect Ten',
    'Win 10 races in a row',
    'Please Patch Me',
    total((r) => r.bestStreak, 10),
  ),
  B('winning', 'hard-charger', '💪', 'Hard Charger', 'Win a race against the CPUs', 'Bot Bully', (r) =>
    once(hardWins(r)),
  ),
  B(
    'winning',
    'hard-hitter',
    '🥊',
    'Hard Hitter',
    'Win 10 races against the CPUs',
    'CPU Therapist',
    total(hardWins, 10),
  ),
  B(
    'winning',
    'hard-as-nails',
    '🔩',
    'Hard as Nails',
    'Win 50 races against the CPUs',
    'Silicon Slayer',
    total(hardWins, 50),
  ),
  B(
    'winning',
    'photo-finish',
    '📸',
    'Photo Finish',
    'Win by less than a quarter of a second',
    'By A Whisker',
    inRace((x) => x.win && x.r.field > 1 && x.r.winMargin !== null && x.r.winMargin < PHOTO_FINISH_TICKS),
    'photo-finisher',
  ),
  B(
    'winning',
    'runaway',
    '🚀',
    'Runaway',
    'Win by 5 seconds or more',
    'See Ya, Nerds',
    inRace((x) => x.win && x.r.field > 1 && x.r.winMargin !== null && x.r.winMargin >= RUNAWAY_TICKS),
    'front-runner',
  ),
  B(
    'winning',
    'landslide',
    '🚂',
    'Landslide',
    'Win by 10 seconds or more',
    'Different Postcode',
    inRace((x) => x.win && x.r.field > 1 && x.r.winMargin !== null && x.r.winMargin >= LANDSLIDE_TICKS),
  ),
  B(
    'winning',
    'comeback',
    '🔄',
    'Comeback',
    'Last after lap 1, first at the flag',
    'Plot Armor',
    inRace((x) => x.win && x.r.field > 1 && x.r.placeAfterLap1 === x.r.field),
    'comeback-kid',
  ),
  B(
    'winning',
    'last-to-first',
    '🐢',
    'Last to First',
    'Start last on the grid and win',
    'Main Character',
    inRace((x) => x.win && x.r.field > 1 && x.r.grid === x.r.field),
  ),
  B(
    'winning',
    'flawless',
    '💎',
    'Flawless',
    'Win an items race clean, without being hit once',
    'Smug Mode',
    inRace((x) => x.win && x.clean && x.r.field > 1 && x.r.rules === 'on' && x.r.itemHits === 0),
  ),
  B('winning', 'purist', '🧘', 'Purist', 'Win a race with items off', 'No Gimmicks Needed', (r) => once(r.pure)),
  B(
    'winning',
    'old-school',
    '📼',
    'Old School',
    'Win 10 races with items off',
    'Boomer Mode',
    total((r) => r.pure, 10),
  ),
  B('leverage', 'paper-hands', '🧻', 'Paper Hands', 'Win a race on 5x', 'Paper Hands', (r) => once(classWins('5x')(r))),
  B('leverage', 'dca', '🪙', 'Dollar-Cost Averager', 'Win 10 races on 5x', 'Stacking Sats', total(classWins('5x'), 10)),
  B('leverage', 'risk-averse', '🛡', 'Risk Averse', 'Win on every track on 5x', 'Risk Averse', everyTrackIn('5x')),
  B('leverage', 'blue-chip', '💠', 'Blue Chip', 'Win on every track on 20x', 'Blue Chip', everyTrackIn('20x')),
  B('leverage', 'ape-in', '🦍', 'Ape In', 'Win a race on 50x', 'Aped In', (r) => once(classWins('50x')(r))),
  B(
    'leverage',
    'over-leveraged',
    '🎰',
    'Over-Leveraged',
    'Win 10 races on 50x',
    'Over-Leveraged',
    total(classWins('50x'), 10),
  ),
  B('leverage', 'degen', '🃏', 'Degen', 'Win on every track on 50x', 'Certified Degen', everyTrackIn('50x')),
  B('leverage', 'nfa', '📜', 'Not Financial Advice', 'Finish a race on 100x', 'Not Financial Advice', (r) =>
    once(r.classes['100x']?.races ?? 0),
  ),
  B('leverage', 'to-the-moon', '🌕', 'To The Moon', 'Win a race on 100x', 'To The Moon', (r) =>
    once(classWins('100x')(r)),
  ),
  B('leverage', 'wen-lambo', '🏎', 'Wen Lambo', 'Win 10 races on 100x', 'Wen Lambo', total(classWins('100x'), 10)),
  B(
    'leverage',
    'diamond-hands',
    '💎',
    'Diamond Hands',
    'Win on every track on 100x',
    'Diamond Hands',
    everyTrackIn('100x'),
  ),
  B(
    'leverage',
    'liquidated',
    '📉',
    'Liquidated',
    'Finish last on 100x',
    'Liquidated',
    inRace((x) => x.cls === '100x' && x.r.field > 1 && x.r.place === x.r.field),
  ),
  B(
    'leverage',
    'iron-stomach',
    '🫀',
    'Iron Stomach',
    'Finish a 100x race without falling off or getting stuck',
    'Iron Stomach',
    inRace((x) => x.cls === '100x' && x.clean),
  ),
  B(
    'leverage',
    'teflon-whale',
    '🍳',
    'Teflon',
    'Win a 100x items race without being hit',
    'Teflon Whale',
    inRace((x) => x.win && x.cls === '100x' && x.r.field > 1 && x.r.rules === 'on' && x.r.itemHits === 0),
  ),
  B(
    'leverage',
    'moon-reef',
    '🪸',
    'Moon Reef',
    'Win on Coral City Circuit on 100x',
    'Reef Rocket',
    trackClassWin('coral-city-circuit', '100x'),
  ),
  B(
    'leverage',
    'acid-rain',
    '☔',
    'Acid Rain',
    'Win on Downpour Drift on 100x',
    'Acid Rain',
    trackClassWin('downpour-drift', '100x'),
  ),
  B(
    'leverage',
    'abducted',
    '🛸',
    'Abducted at 100x',
    'Win on Area Fifty-Fun on 100x',
    'Warp Drive Tourist',
    trackClassWin('area-fifty-fun', '100x'),
  ),
  B(
    'leverage',
    'avalanche',
    '🏂',
    'Avalanche',
    'Win on Sno-Fi Summit on 100x',
    'Black Diamond',
    trackClassWin('sno-fi-summit', '100x'),
  ),
  B(
    'leverage',
    'diversified',
    '🧺',
    'Diversified',
    'Win on one track on 5x, 20x, 50x and 100x',
    'Diversified',
    (r, x) => [most(x.tracks.map((id) => count(TIERS, (c) => (r.tracks[id]?.classWins[c] ?? 0) > 0))), TIERS.length],
  ),
  B('leverage', 'maxi', '🐋', 'Maxi', 'Win on every track on every Leverage', 'Maxi', (r, x) => [
    x.tracks.reduce((n, id) => n + count(TIERS, (c) => (r.tracks[id]?.classWins[c] ?? 0) > 0), 0),
    x.tracks.length * TIERS.length,
  ]),
  B('leverage', 'fully-allocated', '📊', 'Fully Allocated', 'Win on 50x in every kart', 'Fully Allocated', (r, x) => [
    count(x.karts, (id) => (r.karts[id]?.classWins['50x'] ?? 0) > 0),
    x.karts.length,
  ]),
  B(
    'leverage',
    'speed-limit',
    '🚸',
    'Speed Limit',
    'Reach 180 km/h on 5x',
    'Speed Limit Enjoyer',
    inRace((x) => x.cls === '5x' && (x.r.topSpeed ?? 0) * KMH >= 180),
  ),
  B(
    'leverage',
    'sonic-boom',
    '💥',
    'Sonic Boom',
    'Reach 270 km/h on 50x',
    'Sonic Boomer',
    inRace((x) => x.cls === '50x' && (x.r.topSpeed ?? 0) * KMH >= 270),
  ),
  B(
    'leverage',
    'lightspeed',
    '⚡',
    'Lightspeed',
    'Reach 315 km/h on 100x',
    'Faster Than Gossip',
    inRace((x) => x.cls === '100x' && (x.r.topSpeed ?? 0) * KMH >= 315),
  ),
  B('leverage', 'green-candle', '🕯️', 'Green Candle', 'Win a Pump race', 'Green Candle', (r) =>
    once(classWins('pump')(r)),
  ),
  B(
    'leverage',
    'pump-it',
    '📈',
    'Pump It',
    'Lead at the end of every lap of a Pump race',
    'Pump It',
    inRace((x) => x.cls === 'pump' && x.win && x.r.field > 1 && x.r.ledEveryLap === true),
  ),
  B(
    'leverage',
    'buy-the-dip',
    '🛍️',
    'Buy The Dip',
    'Last after lap 1 of a Pump race, first at the flag',
    'Dip Buyer',
    inRace((x) => x.cls === 'pump' && x.win && x.r.field > 1 && x.r.placeAfterLap1 === x.r.field),
  ),
  B(
    'leverage',
    'rug-pulled',
    '🧶',
    'Rug Pulled',
    'First after lap 1 of a Pump race, last at the flag',
    'Got Rugged',
    inRace((x) => x.cls === 'pump' && x.r.field > 1 && x.r.placeAfterLap1 === 1 && x.r.place === x.r.field),
  ),
  B('cups', 'cup-trophy', '🏆', 'Trophy Bag', 'Finish a cup in the top 3', 'Bag Holder', (r) =>
    once(count(CUP_IDS, (id) => (r.cups[id]?.podiums ?? 0) > 0)),
  ),
  B('cups', 'cup-hodl', '💎', 'HODL Champion', 'Win the HODL Cup', 'HODLer', cupWin('hodl')),
  B('cups', 'cup-bull', '🐂', 'Bull Run', 'Win the Bull Cup', 'Raging Bull', cupWin('bull')),
  B('cups', 'cup-moon', '🚀', 'Moonshot', 'Win the Moon Cup', 'Moonwalker', cupWin('moon')),
  B('cups', 'cup-margin', '📉', 'Margin Called', 'Win the Margin Call Cup', 'Liquidator', cupWin('margin')),
  B('cups', 'cup-pump', '📈', 'Number Go Up', 'Win the Pump Cup', 'Pump Lord', cupWin('pump')),
  B('cups', 'cup-ath', '⛰️', 'All-Time High', 'Win all four races of a cup', 'Up Only', (r) =>
    once(CUP_IDS.reduce((n, id) => n + (r.cups[id]?.perfect ?? 0), 0)),
  ),
  B('cups', 'cup-supercycle', '🌀', 'Supercycle', 'Win every cup', 'Cup Whale', (r) => [
    count(CUP_IDS, (id) => (r.cups[id]?.wins ?? 0) > 0),
    CUP_IDS.length,
  ]),
  B('weight', 'hidden-gem', '💍', 'Hidden Gem', 'Win in a Small Cap kart', 'Hidden Gem', (r) =>
    once(weightWins('small')(r)),
  ),
  B('weight', 'whale', '🐳', 'Whale', 'Win in a Large Cap kart', 'Whale', (r) => once(weightWins('large')(r))),
  B(
    'weight',
    'balanced-portfolio',
    '⚖️',
    'Balanced Portfolio',
    'Win in a Small Cap, a Mid Cap and a Large Cap',
    'Balanced Portfolio',
    (r) => [count(['small', 'mid', 'large'] as WeightClass[], (w) => weightWins(w)(r) > 0), 3],
  ),
  B(
    'weight',
    'market-mover',
    '🦬',
    'Market Mover',
    'Shove 100 karts aside in a Large Cap',
    'Market Mover',
    total((r) => r.shoves, 100),
  ),
  B(
    'weight',
    'low-float',
    '🪶',
    'Low Float',
    'Win in a Small Cap without being bumped once',
    'Low Float',
    inRace((x) => x.win && x.weight === 'small' && x.r.field > 1 && x.r.bumps === 0),
  ),
  B(
    'weight',
    'whale-hunter',
    '🎯',
    'Whale Hunter',
    'Beat both Large Caps in a Small Cap on 50x or faster',
    'Whale Hunter',
    inRace(
      (x) =>
        x.weight === 'small' &&
        (x.cls === '50x' || x.cls === '100x') &&
        (x.r.behind ?? []).filter((k) => weightOf(k) === 'large').length >= 2,
    ),
  ),
  // ---- Driving.
  B(
    'driving',
    'clean-machine',
    '✨',
    'Clean Machine',
    'Finish without falling off or getting stuck',
    'Squeaky Clean',
    (r) => once(r.clean),
  ),
  B(
    'driving',
    'smooth-operator',
    '🧼',
    'Smooth Operator',
    '10 clean finishes',
    'Butter Hands',
    total((r) => r.clean, 10),
  ),
  B(
    'driving',
    'spotless',
    '🫧',
    'Spotless',
    '50 clean finishes',
    'Suspiciously Tidy',
    total((r) => r.clean, 50),
  ),
  B(
    'driving',
    'drift-royalty',
    '🌀',
    'Drift Royalty',
    DRIFT_ROYALTY_BOOSTS + ' drift boosts in one race',
    'Tire Assassin',
    inRace((x) => x.r.driftBoosts >= DRIFT_ROYALTY_BOOSTS),
  ),
  B(
    'driving',
    'sideways',
    '↔️',
    'Sideways',
    SIDEWAYS_BOOSTS + ' drift boosts in one race',
    'Allergic To Straights',
    inRace((x) => x.r.driftBoosts >= SIDEWAYS_BOOSTS),
  ),
  B(
    'driving',
    'drifter',
    '💨',
    'Drifter',
    '100 drift boosts in total',
    'Smoke Machine',
    total((r) => r.drifts, 100),
  ),
  B(
    'driving',
    'drift-legend',
    '🔥',
    'Drift Legend',
    '500 drift boosts in total',
    'Rubber Burner',
    total((r) => r.drifts, 500),
  ),
  B(
    'driving',
    'drift-deity',
    '🌪️',
    'Drift Deity',
    '2,500 drift boosts in total',
    'Physics Optional',
    total((r) => r.drifts, 2500),
  ),
  B(
    'driving',
    'speed-demon',
    '😈',
    'Speed Demon',
    'Reach ' + SPEED_DEMON_KMH + ' km/h',
    'Speed Freak',
    inRace((x) => (x.r.topSpeed ?? 0) * KMH >= SPEED_DEMON_KMH),
  ),
  B(
    'driving',
    'warp-speed',
    '🛰️',
    'Warp Speed',
    'Reach ' + WARP_SPEED_KMH + ' km/h',
    'Ludicrous Speed',
    inRace((x) => (x.r.topSpeed ?? 0) * KMH >= WARP_SPEED_KMH),
  ),
  B(
    'driving',
    'metronome',
    '🎼',
    'Metronome',
    'Every lap of a race within a second of the others',
    'Human Cruise Control',
    inRace(
      (x) => x.laps.length >= 3 && x.laps.length === x.r.laps.length && Math.max(...x.laps) - Math.min(...x.laps) <= 60,
    ),
  ),
  B(
    'driving',
    'faster-every-lap',
    '📈',
    'Faster Every Lap',
    'Each lap of a race quicker than the one before',
    'Late Bloomer',
    inRace(
      (x) =>
        x.laps.length >= 3 && x.laps.length === x.r.laps.length && x.laps.every((l, i) => i === 0 || l < x.laps[i - 1]),
    ),
  ),
  B(
    'driving',
    'overtaker',
    '⏩',
    'Overtaker',
    'Finish 3 places higher than you started',
    'Coming Through',
    inRace((x) => x.r.grid !== undefined && x.r.grid - x.r.place >= 3),
  ),
  B(
    'driving',
    'traffic-cutter',
    '🚦',
    'Traffic Cutter',
    'Gain 100 places between grid and flag, in total',
    'Lane Splitter',
    total((r) => r.gained, 100),
  ),
  B(
    'driving',
    'straight-shooter',
    '📏',
    'Straight Shooter',
    'Win without a single drift boost',
    'Zero Drift Given',
    inRace((x) => x.win && x.r.field > 1 && x.r.driftBoosts === 0),
  ),
  B(
    'driving',
    'never-say-die',
    '🛟',
    'Never Say Die',
    'Fall off 3 times and still finish',
    'Cockroach',
    inRace((x) => x.r.falls >= 3),
  ),
  // ---- Items.
  B(
    'items',
    'tinkerer',
    '🧰',
    'Tinkerer',
    'Use 25 items',
    'Button Masher',
    total((r) => r.items, 25),
  ),
  B(
    'items',
    'trickster',
    '🃏',
    'Trickster',
    'Use 100 items',
    'Chaos Gremlin',
    total((r) => r.items, 100),
  ),
  B(
    'items',
    'quartermaster',
    '🎒',
    'Quartermaster',
    'Use 500 items',
    'Walking Arsenal',
    total((r) => r.items, 500),
  ),
  B(
    'items',
    'mad-scientist',
    '🧪',
    'Mad Scientist',
    'Use 1,000 items',
    'Mad Lad',
    total((r) => r.items, 1000),
  ),
  B(
    'items',
    'loaded',
    '🎁',
    'Loaded',
    'Use 6 items in one race',
    'Trigger Happy',
    inRace((x) => (x.r.itemsUsed ?? 0) >= 6),
  ),
  B('items', 'slippery', '🐟', 'Slippery', 'Finish an items race without being hit', 'Greased Weasel', (r) =>
    once(r.untouched),
  ),
  B(
    'items',
    'elusive',
    '🫥',
    'Elusive',
    '10 items races without being hit',
    'Dodge Lord',
    total((r) => r.untouched, 10),
  ),
  B(
    'items',
    'phantom',
    '👻',
    'Phantom',
    '50 items races without being hit',
    'Ghost Mode',
    total((r) => r.untouched, 50),
  ),
  B(
    'items',
    'thick-skin',
    '🐘',
    'Thick Skin',
    'Take 5 item hits and still finish in the top three',
    'Damage Sponge',
    inRace((x) => x.podium && x.r.field > 3 && (x.r.itemHits ?? 0) >= 5),
  ),
  B(
    'items',
    'no-thanks',
    '🙅',
    'No Thanks',
    'Win an items race without using one',
    'Pacifist Run',
    inRace((x) => x.win && x.r.field > 1 && x.r.rules === 'on' && x.r.itemsUsed === 0),
  ),
  // ---- Tracks.
  B(
    'tracks',
    'grand-tour',
    '🗺️',
    'Grand Tour',
    'Finish a race on every track',
    'Tourist Trap',
    (r, c) => [count(c.tracks, (id) => (r.tracks[id]?.races ?? 0) > 0), c.tracks.length],
    'grand-tourer',
  ),
  B('tracks', 'world-champion', '🌍', 'World Champion', 'Win on every track', 'Map Conqueror', (r, c) => [
    count(c.tracks, (id) => (r.tracks[id]?.wins ?? 0) > 0),
    c.tracks.length,
  ]),
  B('tracks', 'untouchable', '🛡️', 'Untouchable', 'Win on every track against the CPUs', 'Track Tyrant', (r, c) => [
    count(c.tracks, (id) => (r.tracks[id]?.hard ?? 0) > 0),
    c.tracks.length,
  ]),
  B('tracks', 'local-hero', '🏠', 'Local Hero', 'Finish 25 races on one track', 'Lives Here Now', (r) => [
    most(Object.values(r.tracks).map((t) => t.races)),
    25,
  ]),
  B(
    'tracks',
    'reef-runner',
    '🐚',
    'Reef Runner',
    'Win on Coral City Circuit',
    'Fish Flinger',
    trackStat('coral-city-circuit', (t) => t.wins, 1),
  ),
  B(
    'tracks',
    'reef-king',
    '🔱',
    'Reef King',
    'Win 10 times on Coral City Circuit',
    'Coral Overlord',
    trackStat('coral-city-circuit', (t) => t.wins, 10),
  ),
  B(
    'tracks',
    'rainmaker',
    '🌧️',
    'Rainmaker',
    'Win on Downpour Drift',
    'Puddle Jumper',
    trackStat('downpour-drift', (t) => t.wins, 1),
  ),
  B(
    'tracks',
    'storm-lord',
    '⛈️',
    'Storm Lord',
    'Win 10 times on Downpour Drift',
    'Thunder Thief',
    trackStat('downpour-drift', (t) => t.wins, 10),
  ),
  B(
    'tracks',
    'space-cadet',
    '🛸',
    'Space Cadet',
    'Win on Area Fifty-Fun',
    'Probed & Proud',
    trackStat('area-fifty-fun', (t) => t.wins, 1),
  ),
  B(
    'tracks',
    'base-commander',
    '🧑‍🚀',
    'Base Commander',
    'Win 10 times on Area Fifty-Fun',
    'Alien Wrangler',
    trackStat('area-fifty-fun', (t) => t.wins, 10),
  ),
  B(
    'tracks',
    'yeti-tamer',
    '❄️',
    'Yeti Tamer',
    'Win on Sno-Fi Summit',
    'Yeti’s Bestie',
    trackStat('sno-fi-summit', (t) => t.wins, 1),
  ),
  B(
    'tracks',
    'summit-king',
    '🏔️',
    'Summit King',
    'Win 10 times on Sno-Fi Summit',
    'Human Avalanche',
    trackStat('sno-fi-summit', (t) => t.wins, 10),
  ),
  // ---- Karts.
  B('karts', 'test-driver', '🔧', 'Test Driver', 'Finish a race in every kart', 'Crash Test Dummy', (r, c) => [
    count(c.karts, (id) => (r.karts[id]?.races ?? 0) > 0),
    c.karts.length,
  ]),
  B(
    'karts',
    'full-garage',
    '🏎️',
    'Full Garage',
    'Win a race in every kart',
    'Garage Goblin',
    (r, c) => [count(c.karts, (id) => (r.karts[id]?.wins ?? 0) > 0), c.karts.length],
    'garage-boss',
  ),
  B('karts', 'pearl-diver', '🦪', 'Pearl Diver', 'Win in the Pearl Cruiser', 'Clam Slammer', kartWin('shell')),
  B('karts', 'full-steam', '♨️', 'Full Steam', 'Win in the Brass Baron', 'Steampunk Menace', kartWin('steam')),
  B('karts', 'close-encounter', '👽', 'Close Encounter', 'Win in the Saucer Sprint', 'Saucer Hooligan', kartWin('ufo')),
  B('karts', 'box-fresh', '📦', 'Box Fresh', 'Win in the Cardboardillac', 'Recyclable Rocket', kartWin('paper')),
  B('karts', 'trolley-dash', '🛒', 'Trolley Dash', 'Win in the Shop Rod', 'Coupon Clipper', kartWin('shopping')),
  B(
    'karts',
    'head-in-the-clouds',
    '☁️',
    'Head in the Clouds',
    'Win in the Storm Chaser',
    'Cloud Bully',
    kartWin('cloud'),
  ),
  B('karts', 'ice-cold', '🧊', 'Ice Cold', 'Win in the Ice Shark', 'Ice Cold Killer', kartWin('iceshark')),
  B(
    'karts',
    'time-traveller',
    '⏱️',
    'Time Traveller',
    'Win in the Time Machine',
    'Paradox Merchant',
    kartWin('timemachine'),
  ),
  B('karts', 'sui-maxi', '💧', 'Sui Maxi', 'Win in the SuiCart', 'Sui Maxi', kartWin('suicart')),
  // ---- Online.
  B(
    'online',
    'online-debut',
    '🌐',
    'Online Debut',
    'Finish an online race',
    'Wi-Fi Warrior',
    (r) => once(r.online),
    'online-racer',
  ),
  B(
    'online',
    'lobby-regular',
    '📡',
    'Lobby Regular',
    'Finish 10 online races',
    'Lobby Lurker',
    total((r) => r.online, 10),
  ),
  B(
    'online',
    'netizen',
    '💻',
    'Netizen',
    'Finish 50 online races',
    'Chronically Online',
    total((r) => r.online, 50),
  ),
  B(
    'online',
    'mainstay',
    '🖥️',
    'Mainstay',
    'Finish 100 online races',
    'Server Furniture',
    total((r) => r.online, 100),
  ),
  B(
    'online',
    'party-crasher',
    '🎉',
    'Party Crasher',
    'Finish an online race in the top three',
    'Uninvited Guest',
    (r) => once(r.onlinePodiums),
  ),
  B(
    'online',
    'usual-suspect',
    '🕵️',
    'Usual Suspect',
    '25 online podium finishes',
    'Repeat Offender',
    total((r) => r.onlinePodiums, 25),
  ),
  B('online', 'peoples-champ', '🤝', 'People’s Champ', 'Win an online race', 'The Humbler', (r) => once(r.onlineWins)),
  B(
    'online',
    'crowd-favourite',
    '🙌',
    'Crowd Favourite',
    'Win 10 online races',
    'Salt Miner',
    total((r) => r.onlineWins, 10),
  ),
  B(
    'online',
    'world-beater',
    '🌟',
    'World Beater',
    'Win 50 online races',
    'Lag Is No Excuse',
    total((r) => r.onlineWins, 50),
  ),
  B(
    'online',
    'lobby-boss',
    '😎',
    'Lobby Boss',
    'Win 3 online races in a row',
    'Lobby Landlord',
    total((r) => r.bestOnlineStreak, 3),
  ),
  B(
    'online',
    'giant-killer',
    '🗡️',
    'Giant Killer',
    'Win an online race against 3 or more other people',
    'Friendship Ender',
    inRace((x) => x.win && x.r.online && (x.r.humans ?? 0) >= 4),
  ),
  B('online', 'world-tour', '✈️', 'World Tour', 'Finish an online race on every track', 'Ping Collector', (r, c) => [
    count(c.tracks, (id) => (r.tracks[id]?.online ?? 0) > 0),
    c.tracks.length,
  ]),
  B('online', 'online-5x', '🐣', 'Online at 5x', 'Win an online race on 5x', 'Safe Mode', (r) =>
    once(r.classes['5x']?.onlineWins ?? 0),
  ),
  B('online', 'online-50x', '🔥', 'Online at 50x', 'Win an online race on 50x', 'Leverage Lord', (r) =>
    once(r.classes['50x']?.onlineWins ?? 0),
  ),
  B('online', 'online-100x', '☄️', 'Online at 100x', 'Win an online race on 100x', 'Margin Call Survivor', (r) =>
    once(r.classes['100x']?.onlineWins ?? 0),
  ),
  B('online', 'conqueror', '⚔️', 'Conqueror', 'Win an online race on every track', 'Global Menace', (r, c) => [
    count(c.tracks, (id) => (r.tracks[id]?.onlineWins ?? 0) > 0),
    c.tracks.length,
  ]),
  // anyone who has already earned one.
  B(
    'snorkel',
    'snorkel-dip',
    '🤿',
    'First Dip',
    'Finish a race holding a Snorkel Explorer',
    'Aquatic Enigma',
    inRace((x) => !!x.r.snorkel),
  ),
  B(
    'snorkel',
    'snorkel-mask-on',
    '🐠',
    'Mask On',
    'Win a race holding a Snorkel Explorer',
    'Breathes Through a Tube',
    inRace((x) => !!x.r.snorkel && x.win && x.r.field > 1),
  ),
  B(
    'snorkel',
    'snorkel-deep-dive',
    '🫧',
    'Deep Dive',
    'Finish 50 races holding a Snorkel Explorer',
    'Gills Pending',
    total((r) => r.snork.races, 50),
  ),
  B(
    'snorkel',
    'snorkel-home-reef',
    '🪸',
    'Home Reef',
    'Win on Coral City Circuit holding a Snorkel Explorer',
    'Reef Local',
    (r) => once(r.snork.trackWins['coral-city-circuit'] ?? 0),
  ),
  B(
    'snorkel',
    'snorkel-reef-warden',
    '🐡',
    'Reef Warden',
    'Win 10 times on Coral City Circuit holding a Snorkel Explorer',
    'Serpent Slayer',
    (r) => [r.snork.trackWins['coral-city-circuit'] ?? 0, 10],
  ),
  B(
    'snorkel',
    'snorkel-wrong-gear',
    '🏔️',
    'Wrong Gear',
    'Win on Sno-Fi Summit holding a Snorkel Explorer',
    'Snorkel on a Mountain',
    (r) => once(r.snork.trackWins['sno-fi-summit'] ?? 0),
  ),
  B(
    'snorkel',
    'snorkel-dry-land',
    '🏜️',
    'Fish Out of Water',
    'Win on every track holding a Snorkel Explorer',
    'Dry Land Menace',
    (r, c) => [count(c.tracks, (id) => (r.snork.trackWins[id] ?? 0) > 0), c.tracks.length],
  ),
  B(
    'snorkel',
    'snorkel-open-water',
    '🌊',
    'Open Water',
    'Win an online race holding a Snorkel Explorer',
    'Above the Surface',
    inRace((x) => !!x.r.snorkel && x.win && x.r.online && x.r.field > 1),
  ),
  B(
    'snorkel',
    'snorkel-pressure',
    '🌀',
    'Pressure Test',
    'Win on 100x holding a Snorkel Explorer',
    'Bends Proof',
    inRace((x) => !!x.r.snorkel && x.win && x.cls === '100x' && x.r.field > 1),
  ),
  B(
    'snorkel',
    'snorkel-reef-record',
    '🏆',
    'Reef Record',
    'Hold a Reef Record: the fastest Coral City lap online in 20x, 50x or 100x, in a Snorkel Explorer',
    'Reef Record Holder',
    null,
  ),
];
/** Badges the game gives when the server says so (no `progress`, no `race`). */
export const GRANTED_BADGES: ReadonlySet<string> = new Set(['snorkel-reef-record']);
/** Give one of GRANTED_BADGES, if it is not had yet. Changes `rec`; true when it is new. */
export function grantBadge(rec: Record_, id: string, now = Date.now()): boolean {
  if (!GRANTED_BADGES.has(id) || rec.badges[id]) return false;
  rec.badges[id] = now;
  return true;
}
/** No title at all: the nameplate shows only the name (and flag, SuiNS name). */
export const NO_TITLE = '';
/** Rookie is free; every other title belongs to one badge. */
export const TITLES: readonly { id: string; label: string; badge: string | null }[] = [
  { id: 'rookie', label: 'Rookie', badge: null },
  ...BADGES.map((b) => ({ id: b.titleId, label: b.title, badge: b.id })),
];
export const unlockedTitles = (r: Record_) => TITLES.filter((t) => !t.badge || r.badges[t.badge]);
/** A title's words ('' for no title, or one that no longer exists). initial-release titles too (shared/progression/perks.ts). */
export const titleLabel = (id: string) =>
  TITLES.find((t) => t.id === id)?.label ?? PERK_LIST.find((s) => s.title.id === id)?.title.label ?? '';

export function emptyRecord(): Record_ {
  return {
    races: 0,
    wins: 0,
    podiums: 0,
    online: 0,
    onlineWins: 0,
    onlinePodiums: 0,
    streak: 0,
    bestStreak: 0,
    onlineStreak: 0,
    bestOnlineStreak: 0,
    clean: 0,
    drifts: 0,
    pure: 0,
    laps: 0,
    ticks: 0,
    metres: 0,
    days: 0,
    lastDay: 0,
    items: 0,
    untouched: 0,
    gained: 0,
    tracks: {},
    karts: {},
    classes: {},
    shoves: 0,
    snork: { races: 0, trackWins: {} },
    cups: {},
    badges: {},
  };
}
const newTrack = (): TrackRecord => ({
  races: 0,
  wins: 0,
  podiums: 0,
  hard: 0,
  online: 0,
  onlineWins: 0,
  classWins: {},
  best: {},
});

const int = (v: unknown, max = 1e9) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
export function parseRecord(raw: unknown): Record_ {
  const r = obj(raw);
  const out = emptyRecord();
  out.races = int(r.races);
  out.wins = Math.min(out.races, int(r.wins));
  out.podiums = Math.min(out.races, Math.max(out.wins, int(r.podiums)));
  out.online = Math.min(out.races, int(r.online));
  out.onlineWins = Math.min(out.online, out.wins, int(r.onlineWins));
  out.streak = Math.min(out.wins, int(r.streak));
  out.clean = Math.min(out.races, int(r.clean));
  out.drifts = int(r.drifts);
  out.pure = Math.min(out.wins, int(r.pure));
  out.onlinePodiums = Math.min(out.online, out.podiums, Math.max(out.onlineWins, int(r.onlinePodiums)));
  // A record saved before the longest run was kept: the run it is on is the longest it can vouch for.
  out.bestStreak = Math.min(out.wins, Math.max(out.streak, int(r.bestStreak)));
  out.onlineStreak = Math.min(out.onlineWins, int(r.onlineStreak));
  out.bestOnlineStreak = Math.min(out.onlineWins, Math.max(out.onlineStreak, int(r.bestOnlineStreak)));
  out.laps = int(r.laps);
  out.ticks = int(r.ticks, 1e12);
  out.metres = int(r.metres, 1e12);
  out.days = Math.min(out.races, int(r.days));
  out.lastDay = int(r.lastDay, 1e7);
  out.items = int(r.items);
  out.untouched = Math.min(out.races, int(r.untouched));
  out.gained = int(r.gained);
  const tracks = obj(r.tracks);
  for (const id of Object.keys(tracks).slice(0, 40)) {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) continue;
    const t = obj(tracks[id]);
    const best: TrackRecord['best'] = {};
    const b = obj(t.best);
    const laps = (raw: Record<string, unknown>) => {
      const out: Partial<Record<Rules, number>> = {};
      for (const k of RULES) {
        const v = int(raw[k], 60 * 60 * 30);
        if (v > 0) out[k] = v;
      }
      // Records saved before the Party and Pro sets were merged: the faster of the two is the items best lap.
      for (const old of ['party', 'pro']) {
        const v = int(raw[old], 60 * 60 * 30);
        if (v > 0 && !(out.on !== undefined && out.on <= v)) out.on = v;
      }
      return out;
    };
    // Best laps saved before Leverage (keyed by rules, not by class) were all 20x.
    if (Object.keys(b).some((k) => !isRaceClass(k))) {
      const old = laps(b);
      if (Object.keys(old).length) best['20x'] = old;
    }
    for (const c of RACE_CLASSES) {
      if (!isRaceClass(c) || !b[c]) continue;
      const l = laps(obj(b[c]));
      if (Object.keys(l).length) best[c] = l;
    }
    const races = int(t.races);
    const rec: TrackRecord = {
      races,
      wins: Math.min(races, int(t.wins)),
      podiums: Math.min(races, int(t.podiums)),
      hard: 0,
      online: Math.min(races, int(t.online)),
      onlineWins: 0,
      classWins: {},
      best,
    };
    rec.hard = Math.min(rec.wins, int(t.hard));
    rec.onlineWins = Math.min(rec.wins, rec.online, int(t.onlineWins));
    const cw = obj(t.classWins);
    if (t.classWins === undefined) {
      if (rec.wins > 0) rec.classWins['20x'] = rec.wins;
    } // Wins saved before Leverage were 20x.
    else
      for (const c of RACE_CLASSES) {
        const v = Math.min(rec.wins, int(cw[c]));
        if (v > 0) rec.classWins[c] = v;
      }
    // Records saved under a track's old id (before the 2026-11-22 renames) move to its new id, merged with any
    // races already saved there: counts add up and the faster best lap wins.
    const key = canonicalTrackId(id),
      prev = out.tracks[key];
    if (prev) {
      prev.races += rec.races;
      prev.wins += rec.wins;
      prev.podiums += rec.podiums;
      prev.hard += rec.hard;
      prev.online += rec.online;
      prev.onlineWins += rec.onlineWins;
      for (const c of RACE_CLASSES) {
        if (rec.classWins[c]) prev.classWins[c] = (prev.classWins[c] ?? 0) + rec.classWins[c]!;
        for (const k of RULES) {
          const v = rec.best[c]?.[k],
            p = prev.best[c]?.[k];
          if (v !== undefined && !(p !== undefined && p <= v)) (prev.best[c] ??= {})[k] = v;
        }
      }
    } else out.tracks[key] = rec;
  }
  const karts = obj(r.karts);
  for (const id of Object.keys(karts).slice(0, 24)) {
    if (!/^[a-z]{1,16}$/.test(id)) continue;
    const k = obj(karts[id]),
      races = int(k.races);
    const wins = Math.min(races, int(k.wins)),
      cw = obj(k.classWins),
      classWins: KartRecord['classWins'] = {};
    for (const c of RACE_CLASSES) {
      const v = Math.min(wins, int(cw[c]));
      if (v > 0) classWins[c] = v;
    }
    out.karts[id] = { races, wins, classWins };
  }
  const classes = obj(r.classes);
  for (const c of RACE_CLASSES) {
    const x = obj(classes[c]),
      races = int(x.races);
    if (!races) continue;
    const wins = Math.min(races, int(x.wins));
    out.classes[c] = { races, wins, onlineWins: Math.min(wins, int(x.onlineWins)), last: Math.min(races, int(x.last)) };
  }
  out.shoves = int(r.shoves);
  const sn = obj(r.snork),
    tw = obj(sn.trackWins);
  out.snork.races = Math.min(out.races, int(sn.races));
  for (const id of Object.keys(tw).slice(0, 40)) {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) continue;
    const v = Math.min(out.tracks[canonicalTrackId(id)]?.wins ?? 0, int(tw[id]));
    if (v > 0) out.snork.trackWins[canonicalTrackId(id)] = v;
  }
  const cups = obj(r.cups);
  for (const id of CUP_IDS) {
    const c = obj(cups[id]),
      runs = int(c.runs, 1e6);
    if (!runs) continue;
    const wins = Math.min(runs, int(c.wins)),
      podiums = Math.min(runs, Math.max(wins, int(c.podiums)));
    const best = Math.max(1, Math.min(12, int(c.best) || 12));
    out.cups[id] = {
      runs,
      wins,
      podiums,
      best: wins > 0 ? 1 : podiums > 0 ? Math.min(best, 3) : best,
      perfect: Math.min(wins, int(c.perfect)),
    };
  }
  const badges = obj(r.badges);
  for (const b of BADGES) if (int(badges[b.id], 1e15) > 0) out.badges[b.id] = int(badges[b.id], 1e15);
  return out;
}

/**
 * Give every badge the record itself has earned (the ones with `progress`). Changes `rec`; returns the new ones.
 * Run after each race, and once when a profile loads, so a record that predates a badge is paid up.
 */
export function settleBadges(rec: Record_, ctx: BadgeCtx, now = Date.now()): Badge[] {
  const earned: Badge[] = [];
  for (const b of BADGES) {
    if (rec.badges[b.id] || !b.progress) continue;
    const [have, need] = b.progress(rec, ctx);
    if (need > 0 && have >= need) {
      rec.badges[b.id] = now;
      earned.push(b);
    }
  }
  return earned;
}

export type Applied = {
  record: Record_;
  newBadges: Badge[];
  bestLap: number | null;
  newBest: boolean;
  previousBest: number | null;
};
/** Fold one finished race into the record. Returns a new record; the old one is not changed. */
export function applyResult(prev: Record_, r: RaceResult, now = Date.now()): Applied {
  const rec = parseRecord(JSON.parse(JSON.stringify(prev)));
  if (!(r.place >= 1 && r.place <= r.field && r.field >= 1))
    return { record: rec, newBadges: [], bestLap: null, newBest: false, previousBest: null };
  const win = r.place === 1,
    podium = r.place <= 3,
    clean = r.falls === 0 && r.stuck === 0;
  rec.races++;
  if (win) rec.wins++;
  if (podium) rec.podiums++;
  rec.streak = win ? rec.streak + 1 : 0;
  rec.bestStreak = Math.max(rec.bestStreak, rec.streak);
  if (r.online) {
    rec.online++;
    if (win) rec.onlineWins++;
    if (podium) rec.onlinePodiums++;
    rec.onlineStreak = win ? rec.onlineStreak + 1 : 0;
    rec.bestOnlineStreak = Math.max(rec.bestOnlineStreak, rec.onlineStreak);
  }
  if (clean) rec.clean++;
  rec.drifts += int(r.driftBoosts, 1000);
  if (win && r.rules === 'off') rec.pure++;
  rec.laps += Math.min(r.laps.length, 99);
  rec.ticks += int(r.finishTick, 60 * 60 * 60);
  rec.metres += Math.round(int(r.lapLength ?? 0, 20000) * Math.min(r.laps.length, 99));
  const day = Math.floor(now / 86400000);
  if (day !== rec.lastDay) {
    rec.days++;
    rec.lastDay = day;
  }
  if (r.rules === 'on') {
    rec.items += int(r.itemsUsed ?? 0, 99);
    if (r.itemHits === 0 && r.field > 1) rec.untouched++;
  }
  if (r.grid !== undefined && r.grid > r.place) rec.gained += Math.min(r.field, r.grid) - r.place;
  const t = (rec.tracks[r.track] ??= newTrack());
  t.races++;
  if (win) t.wins++;
  if (podium) t.podiums++;
  const cls: RaceClass = r.leverage ?? '20x';
  if (win && !r.online) t.hard++;
  if (win) t.classWins[cls] = (t.classWins[cls] ?? 0) + 1;
  if (r.online) {
    t.online++;
    if (win) t.onlineWins++;
  }
  if (/^[a-z]{1,16}$/.test(r.kart)) {
    const k = (rec.karts[r.kart] ??= { races: 0, wins: 0, classWins: {} });
    k.races++;
    if (win) {
      k.wins++;
      k.classWins[cls] = (k.classWins[cls] ?? 0) + 1;
    }
  }
  const cr = (rec.classes[cls] ??= { races: 0, wins: 0, onlineWins: 0, last: 0 });
  cr.races++;
  if (win) {
    cr.wins++;
    if (r.online) cr.onlineWins++;
  }
  if (r.field > 1 && r.place === r.field) cr.last++;
  if (weightOf(r.kart) === 'large') rec.shoves += int(r.shoves ?? 0, 99);
  if (r.snorkel) {
    rec.snork.races++;
    if (win) rec.snork.trackWins[r.track] = (rec.snork.trackWins[r.track] ?? 0) + 1;
  }
  // A lap shorter than ten seconds is a glitch, not a lap.
  const laps = r.laps.filter((l) => Number.isFinite(l) && l >= 600);
  const bestLap = laps.length ? Math.min(...laps) : null;
  const previousBest = t.best[cls]?.[r.rules] ?? null;
  const newBest = bestLap !== null && (previousBest === null || bestLap < previousBest);
  if (newBest) (t.best[cls] ??= {})[r.rules] = bestLap!;
  const got = new Set<string>();
  // Badges for something that happened in this one race.
  const facts: RaceFacts = { r, win, podium, clean, laps, cls, weight: weightOf(r.kart) };
  for (const b of BADGES)
    if (b.race && !rec.badges[b.id] && b.race(facts)) {
      rec.badges[b.id] = now;
      got.add(b.id);
    }
  // And the ones the record itself decides.
  for (const b of settleBadges(rec, { tracks: r.allTracks, karts: r.allKarts }, now)) got.add(b.id);
  return { record: rec, newBadges: BADGES.filter((b) => got.has(b.id)), bestLap, newBest, previousBest };
}

export function offlineUnlocked(order: readonly string[], beaten: (track: string) => boolean): boolean[] {
  return order.map((id, i) => i === 0 || beaten(order[i - 1]) || beaten(id));
}
export function leverageOpen(
  order: readonly string[],
  beaten: (cls: RaceClass, track: string) => boolean,
): Record<'5x' | '20x' | '50x' | '100x', boolean> {
  const all = (cls: RaceClass) => order.length > 0 && order.every((id) => beaten(cls, id));
  return { '5x': true, '20x': true, '50x': all('20x'), '100x': order.some((id) => beaten('50x', id)) };
}
export function tracksOpen(
  cls: RaceClass,
  order: readonly string[],
  beaten: (cls: RaceClass, track: string) => boolean,
): boolean[] {
  if (cls === 'pump') return order.map(() => true);
  if (cls === '100x') return order.map((id) => beaten('50x', id) || beaten('100x', id));
  return offlineUnlocked(order, (id) => beaten(cls, id));
}
/** A class that has to be earned in Single Player: 50x, 100x or Pump. */
export type EarnedClass = '50x' | '100x' | 'pump';
/** What opens an earned class, in words, and how far along the player is: `done` of `need`. */
export type ClassGoal = { how: string; done: number; need: number };
export function classGoals(
  order: readonly string[],
  beaten: (cls: RaceClass, track: string) => boolean,
): Record<EarnedClass, ClassGoal> {
  const won = (cls: RaceClass) => order.filter((id) => beaten(cls, id)).length;
  return {
    '50x': { how: 'Beat every track on 20x', done: won('20x'), need: order.length },
    '100x': { how: 'Beat a track on 50x to race it here', done: Math.min(1, won('50x')), need: 1 },
    pump: { how: 'Win a race on 50x', done: Math.min(1, won('50x')), need: 1 },
  };
}

/**
 * Fold a finished cup into the record (src/cups/cups.ts): its place in the cup, and whether every race was won. Returns
 * a new record and the badges it earned; the old one is not changed.
 */
export function applyCup(
  prev: Record_,
  cup: CupId,
  place: number,
  perfect: boolean,
  ctx: BadgeCtx,
  now = Date.now(),
): { record: Record_; newBadges: Badge[] } {
  const rec = parseRecord(JSON.parse(JSON.stringify(prev)));
  if (!(place >= 1 && place <= 12)) return { record: rec, newBadges: [] };
  const c = rec.cups[cup] ?? { runs: 0, wins: 0, podiums: 0, best: 12, perfect: 0 };
  c.runs++;
  if (place === 1) c.wins++;
  if (place <= 3) c.podiums++;
  c.best = Math.min(c.best, place);
  if (perfect && place === 1) c.perfect++;
  rec.cups[cup] = c;
  return { record: rec, newBadges: settleBadges(rec, ctx, now) };
}
