// A guest's Single Player progress: the tracks beaten in each class, kept until the page closes (session storage),
// like everything else a guest has. Signing in later in the same visit carries it into the wallet's profile
// (main.ts, settleProfile). Moved out of main.ts 2026-11-28.
import { canonicalTrackId } from '../../shared/net/legacyTrackIds.ts';
import { RACE_CLASSES, type RaceClass } from '../../shared/sim/leverage.ts';

const GUEST_BEATEN_KEY = 'suikart.guest.beaten';
/** Tracks (sim ids) beaten, per class. */
export type GuestBeaten = Record<RaceClass, Set<string>>;

/** What this visit has beaten so far (nothing, on a new visit or with storage blocked). */
export function loadGuestBeaten(): GuestBeaten {
  const out: GuestBeaten = {
    '5x': new Set<string>(),
    '20x': new Set<string>(),
    '50x': new Set<string>(),
    '100x': new Set<string>(),
    pump: new Set<string>(),
  };
  try {
    const v = JSON.parse(sessionStorage.getItem(GUEST_BEATEN_KEY) ?? '[]') as unknown;
    const ids = (x: unknown) =>
      Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string').map(canonicalTrackId) : [];
    // Saved before Leverage: a plain list, which was 20x.
    if (Array.isArray(v)) for (const id of ids(v)) out['20x'].add(id);
    else if (v && typeof v === 'object')
      for (const l of RACE_CLASSES) for (const id of ids((v as Record<string, unknown>)[l])) out[l].add(id);
  } catch {
    /* nothing saved */
  }
  return out;
}
export function saveGuestBeaten(beaten: GuestBeaten): void {
  try {
    sessionStorage.setItem(
      GUEST_BEATEN_KEY,
      JSON.stringify(Object.fromEntries(RACE_CLASSES.map((l) => [l, [...beaten[l]]]))),
    );
  } catch {
    /* no storage: it lasts until the page reloads */
  }
}
