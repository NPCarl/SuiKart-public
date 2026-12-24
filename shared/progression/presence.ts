//
// A wallet counts while it is signed in and its game page is on screen: the game sends a small "still here" to the
// site's Worker every PRESENCE_BEAT_MS (POST /api/presence) and gets the count back. A wallet that goes quiet
// (tab closed, phone put away, connection gone) stops counting after PRESENCE_WINDOW_MS; the game also says so the
// moment its page is hidden, so most players drop off the count at once.
//
// Guest links have no wallet and cannot race online, so they are not counted and do not see the counter.

/** How often the game says "still here". */
export const PRESENCE_BEAT_MS = 30_000;
/** A wallet not heard from for this long is no longer online (two beats and some slack: one may be lost). */
export const PRESENCE_WINDOW_MS = 75_000;
/** The Worker counts again at most this often (per isolate); in between it answers with the last count. */
export const PRESENCE_COUNT_MEMO_MS = 10_000;
/** Beats one wallet may send each minute. Real play sends 2 or 3; this only stops a script hammering the database. */
export const PRESENCE_BEATS_PER_MINUTE = 12;

/** The counter's words. The player reading it is one of the count, so 1 means nobody else is on. */
export function onlineLabel(n: number): string {
  return n <= 1 ? 'JUST YOU ONLINE' : n + ' PLAYERS ONLINE';
}
