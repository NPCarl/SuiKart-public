// Two copies of one wallet's profile made into one (2026-11-28). A profile used to be synced whole, last save wins,
// so a phone left open with an older copy wiped the tracks, karts and records earned on a laptop since. Now the
// progress in both copies is kept, and only the settings (name, look, controls, dashboard) come from one of them.
//
// Progress is merged without knowing what the two copies started from, so it takes the further-along value of each:
//  - totals (races, wins, laps ...): the larger. Races run on two devices at the same time are not added together
//    (a total may come out a race or two short of the truth); nothing already counted is ever lost;
//  - best laps: the faster. Badges: both sets, each with its earlier date. Tracks beaten in Single Player: both lists;
//  - the run a player is on (wins in a row): from the copy that has raced more.
// Pure, tested in scripts/test-profile-sync.mjs.
import { parseProfile, needsName, type Profile } from './schema.ts';
import { parseRecord, type Record_ } from './record.ts';
import { RACE_CLASSES } from '../../shared/sim/leverage.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The further-along of two values, key by key. Numbers: the larger, or the smaller under `best` (lap times) and
 * `badges` (the date each was earned).
 */
function further(a: unknown, b: unknown, lowerWins = false): unknown {
  if (a === undefined) return structuredClone(b);
  if (b === undefined) return structuredClone(a);
  if (typeof a === 'number' && typeof b === 'number') return lowerWins ? Math.min(a, b) : Math.max(a, b);
  if (isObj(a) && isObj(b)) {
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      out[k] = further(a[k], b[k], lowerWins || k === 'best' || k === 'badges');
    return out;
  }
  return structuredClone(a);
}

/** Two race records as one (see the top of this file). parseRecord then holds it to its own rules (wins <= races ...). */
export function mergeRecords(a: Record_, b: Record_): Record_ {
  const out = further(a, b) as Record_;
  // The runs a player is on are not totals: they are as of the last race, which the copy that has raced more has.
  const latest = b.races > a.races ? b : a;
  out.streak = latest.streak;
  out.onlineStreak = latest.onlineStreak;
  return parseRecord(out);
}

/**
 * One profile from two copies. Progress (the record, Single Player wins, controller mappings) is merged. Everything
 * else comes from one copy: with `settings: 'newer'` the one changed last (a tie goes to `b`), with `'a'` always `a`
 * (the copy being played right now, so nothing changes under the player's hands). Either way a copy that has a
 * username beats one that still needs to pick: a blank profile made on a new device never replaces a real one.
 */
export function mergeProfiles(a: Profile, b: Profile, settings: 'newer' | 'a' = 'newer'): Profile {
  let from = settings === 'a' || a.meta.updatedAt > b.meta.updatedAt ? a : b,
    other = from === a ? b : a;
  if (needsName(from) && !needsName(other)) [from, other] = [other, from];
  const out = structuredClone(from);
  out.record = mergeRecords(from.record, other.record);
  for (const cls of RACE_CLASSES)
    out.offline.beaten[cls] = [...new Set([...from.offline.beaten[cls], ...other.offline.beaten[cls]])];
  // A controller mapped on the other device is kept, unless this copy maps the same controller.
  out.controls.pads = { ...other.controls.pads, ...from.controls.pads };
  const merged = parseProfile(out, from.address);
  merged.meta = {
    createdAt: Math.min(a.meta.createdAt, b.meta.createdAt),
    updatedAt: Math.max(a.meta.updatedAt, b.meta.updatedAt),
    onboarded: a.meta.onboarded || b.meta.onboarded,
  };
  return merged;
}

/** The same profile, whatever order its tracks and badges were written in? */
export function sameProfile(a: Profile, b: Profile): boolean {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : isObj(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sorted(v[k])]),
          )
        : v;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
