//  - Ice Shark: win Sno-Fi Summit in every class (5x, 20x, 50x, 100x and Pump).
//  - Time Machine: beat every track on Pump.
//  - SuiCart: beat every track in every class, Pump included.
// "Beat" is the offline ladder's word: finish first against the (always Hard) CPUs. Only Single Player counts;
// online wins never unlock anything. Once unlocked, a kart can be raced online too.
// Wins are read from the profile's offline progress (Profile.offline.beaten, kept per class since Leverage and
// per Pump since 2026-11-23), or a guest's progress for the visit.
import { RACE_CLASSES, type RaceClass } from '../../shared/sim/leverage.ts';
import { SNOFI_ID } from '../../shared/sim/tracks/snoFiSummitLayout.ts';

export type KartUnlock = {
  kart: string;
  /** What unlocks it, for the kart screen's "karts locked" list (ui/lockedKarts.ts). */
  how: string;
  /** [done, needed]: wins counted so far against the wins the unlock asks for. */
  progress: (
    beaten: (cls: RaceClass, track: string) => boolean,
    tracks: readonly string[],
  ) => readonly [number, number];
};
const count = <T>(list: readonly T[], fn: (x: T) => boolean) => list.filter(fn).length;
const CLASS_NAMES = '5x, 20x, 50x, 100x and Pump';

export const KART_UNLOCKS: readonly KartUnlock[] = [
  {
    kart: 'iceshark',
    how: `Win Sno-Fi Summit in every class (${CLASS_NAMES})`,
    progress: (b) => [count(RACE_CLASSES, (c) => b(c, SNOFI_ID)), RACE_CLASSES.length],
  },
  {
    kart: 'timemachine',
    how: 'Beat every track on Pump',
    progress: (b, t) => [count(t, (id) => b('pump', id)), t.length],
  },
  {
    kart: 'suicart',
    how: `Beat every track in every class (${CLASS_NAMES})`,
    progress: (b, t) => [
      t.reduce((n, id) => n + count(RACE_CLASSES, (c) => b(c, id)), 0),
      t.length * RACE_CLASSES.length,
    ],
  },
];
export function unlockFor(kart: string): KartUnlock | undefined {
  return KART_UNLOCKS.find((u) => u.kart === kart);
}
/**
 * May this kart be driven? Every kart without an unlock rule is open from the start. `tracks`: every track that
 * can be raced (an unlock that needs "every track" waits until there is at least one).
 */
export function kartUnlocked(
  kart: string,
  beaten: (cls: RaceClass, track: string) => boolean,
  tracks: readonly string[],
): boolean {
  const u = unlockFor(kart);
  if (!u) return true;
  const [have, need] = u.progress(beaten, tracks);
  return need > 0 && have >= need;
}
/** "3 / 5" style progress text for a locked kart. */
export function unlockProgressText(
  kart: string,
  beaten: (cls: RaceClass, track: string) => boolean,
  tracks: readonly string[],
): string {
  const u = unlockFor(kart);
  if (!u) return '';
  const [have, need] = u.progress(beaten, tracks);
  return `${Math.min(have, need)} / ${need}`;
}
