// Pure, so the game's Worker, the race server, the tests and the triage page
// all score a wallet the same way from the same ledger rows.
//
// - Only races before the close count (`closeAt`).
// - Proof of Play ranks testers for the MVP picks. It is never a token and never distributed.
// - Daily caps limit points only, never racing: a wallet may race as much as it likes; after its tenth counted race of
//   the day (UTC) a race earns no more race points that day. Against the same one or two other people, only the first
//   three races of the day earn race points, so two friends cannot farm each other, nor two friends and a spare wallet
//   (security review 2026-11-27).

/** Genesis Racer: counted races, on at least this many different days. */
export const GENESIS_RACES = 10,
  GENESIS_DAYS = 3;

/** One counted online race of one wallet, as the ledger has it. */
export type CountedRace = {
  raceId: string;
  day: string;
  endedAt: number;
  track: string;
  leverage: string;
  items: boolean;
  /** People (not CPUs) in the race. */
  humans: number;
  /** This wallet opened the game (its host). */
  host: boolean;
  /** 'computer' | 'phone' | 'tablet', from the browser that raced; null if unknown. */
  device: string | null;
  /** A gamepad was connected for the race. */
  pad: boolean;
  /** In a race of two or three people: the others' wallets, sorted and joined with commas (the same group, the same key). */
  opponent: string | null;
};

/** What scoring reads besides races. */
export type Activity = {
  races: readonly CountedRace[];
  votes: number;
  feedback: boolean;
  /** Reports the owner marked: confirmed bugs and their points (bugs, duplicates, ideas). */
  confirmedBugs: number;
  reportPoints: number;
};

/** The four tracks a tester must finish online for the checklist (registry ids). */
export const CHECKLIST_TRACKS: readonly string[] = [
  'sno-fi-summit',
  'coral-city-circuit',
  'area-fifty-fun',
  'downpour-drift',
];
export const CHECKLIST_CLASSES: readonly string[] = ['5x', '20x', '50x'];

export type ChecklistId = 'tracks' | 'classes' | 'items' | 'host-join' | 'devices' | 'big-race' | 'vote' | 'feedback';
export type ChecklistItem = {
  id: ChecklistId;
  label: string;
  done: boolean;
  /** How far along, for items with several parts ("2 of 4"). */
  have: number;
  need: number;
  /** What is still missing, in words. */
  missing: string[];
};

const TRACK_NAMES: Record<string, string> = {
  'sno-fi-summit': 'Sno-Fi Summit',
  'coral-city-circuit': 'Coral City Circuit',
  'area-fifty-fun': 'Area Fifty-Fun',
  'downpour-drift': 'Downpour Drift',
};

/** The Test Checklist: eight things a tester does. All eight earn Testnet Survivor. */
export function checklist(a: Activity): ChecklistItem[] {
  const r = a.races;
  const item = (id: ChecklistId, label: string, parts: readonly [string, boolean][]): ChecklistItem => {
    const have = parts.filter((p) => p[1]).length;
    return {
      id,
      label,
      done: have === parts.length,
      have,
      need: parts.length,
      missing: parts.filter((p) => !p[1]).map((p) => p[0]),
    };
  };
  return [
    item(
      'tracks',
      'Finish an online race on each of the four tracks',
      CHECKLIST_TRACKS.map((t) => [TRACK_NAMES[t] ?? t, r.some((x) => x.track === t)]),
    ),
    item(
      'classes',
      'Finish an online race at 5x, at 20x and at 50x',
      CHECKLIST_CLASSES.map((c) => [c, r.some((x) => x.leverage === c)]),
    ),
    item('items', 'Finish one race with items on and one with items off', [
      ['items on', r.some((x) => x.items)],
      ['items off', r.some((x) => !x.items)],
    ]),
    item('host-join', 'Host a game, and join a game somebody else made', [
      ['host one', r.some((x) => x.host)],
      ['join one', r.some((x) => !x.host)],
    ]),
    item('devices', 'Finish a race on a computer and one on a phone or tablet', [
      ['on a computer', r.some((x) => x.device === 'computer')],
      ['on a phone or tablet', r.some((x) => x.device === 'phone' || x.device === 'tablet')],
    ]),
    item('big-race', 'Finish a race with 4 or more people in it', [
      ['a race with 4+ people', r.some((x) => x.humans >= 4)],
    ]),
    item('vote', 'Cast a vote', [['a vote', a.votes > 0]]),
    item('feedback', 'Send the feedback form', [['the feedback form', a.feedback]]),
  ];
}

// ---------------------------------------------------------------- Proof of Play
export const POINTS = { race: 10, day: 15, checklistItem: 20, firstPad: 20, vote: 10, feedback: 40 } as const;
/** Race points per wallet per day (UTC). */
export const RACE_POINTS_PER_DAY = 10;
/** Races against the same one or two other people that earn race points, per day. */
export const SAME_OPPONENT_PER_DAY = 3;

export type Points = {
  total: number;
  races: number;
  days: number;
  checklist: number;
  pad: number;
  votes: number;
  feedback: number;
  reports: number;
  /** Counted races that earned no race points (over a daily cap). */
  capped: number;
};

/** A wallet's Proof of Play. */
export function proofOfPlay(a: Activity): Points {
  const byDay = new Map<string, CountedRace[]>();
  for (const x of a.races) {
    const d = byDay.get(x.day);
    if (d) d.push(x);
    else byDay.set(x.day, [x]);
  }
  let paid = 0,
    capped = 0;
  for (const list of byDay.values()) {
    list.sort((p, q) => p.endedAt - q.endedAt || p.raceId.localeCompare(q.raceId));
    const vs = new Map<string, number>();
    let n = 0;
    for (const x of list) {
      if (n >= RACE_POINTS_PER_DAY) {
        capped++;
        continue;
      }
      if (x.humans <= 3 && x.opponent) {
        const k = (vs.get(x.opponent) ?? 0) + 1;
        vs.set(x.opponent, k);
        if (k > SAME_OPPONENT_PER_DAY) {
          capped++;
          continue;
        }
      }
      n++;
      paid++;
    }
  }
  const p = {
    races: paid * POINTS.race,
    days: byDay.size * POINTS.day,
    checklist: checklist(a).filter((i) => i.done).length * POINTS.checklistItem,
    pad: a.races.some((x) => x.pad) ? POINTS.firstPad : 0,
    votes: a.votes * POINTS.vote,
    feedback: a.feedback ? POINTS.feedback : 0,
    reports: a.reportPoints,
    capped,
  };
  return { ...p, total: p.races + p.days + p.checklist + p.pad + p.votes + p.feedback + p.reports };
}

// ---------------------------------------------------------------- badges
export const BADGE_AWARDS = ['genesis-racer', 'testnet-survivor'] as const;
export type BadgeAward = (typeof BADGE_AWARDS)[number];

export type Standing = {
  races: number;
  days: number;
  confirmedBugs: number;
  checklistDone: number;
  checklistNeed: number;
  genesisRacer: boolean;
  testnetSurvivor: boolean;
  votingPass: boolean;
  points: Points;
  checklist: ChecklistItem[];
};

/**
 * Where a wallet stands: Genesis Racer is 10 counted races on 3 or more days; Testnet Survivor is the whole Test
 * Checklist or one confirmed bug. Either badge earns the voting pass.
 */
export function standing(a: Activity): Standing {
  const days = new Set(a.races.map((r) => r.day)).size,
    list = checklist(a);
  const done = list.filter((i) => i.done).length;
  const genesisRacer = a.races.length >= GENESIS_RACES && days >= GENESIS_DAYS;
  const testnetSurvivor = a.confirmedBugs >= 1 || done === list.length;
  return {
    races: a.races.length,
    days,
    confirmedBugs: a.confirmedBugs,
    checklistDone: done,
    checklistNeed: list.length,
    genesisRacer,
    testnetSurvivor,
    votingPass: genesisRacer || testnetSurvivor,
    points: proofOfPlay(a),
    checklist: list,
  };
}
export function earnedAwards(s: Standing): BadgeAward[] {
  return [
    ...(s.genesisRacer ? ['genesis-racer' as const] : []),
    ...(s.testnetSurvivor ? ['testnet-survivor' as const] : []),
  ];
}

/** The device a browser's User-Agent names (the race server and the game's Worker read it the same way). */
export function deviceOf(ua: string | null | undefined): 'computer' | 'phone' | 'tablet' {
  const s = ua ?? '';
  return /iPhone|Android.+Mobile/i.test(s) ? 'phone' : /iPad|Android|Tablet/i.test(s) ? 'tablet' : 'computer';
}
