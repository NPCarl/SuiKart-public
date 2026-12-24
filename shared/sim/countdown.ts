// Pre-race countdown, the same for every track and every race mode.
// single-player play holds the (frozen) sim for this long before the first tick; the race
// server's countdown phase (server/src/config.ts) uses the same length.
export const COUNTDOWN_SECONDS = 5;
/** Digit to show for `remaining` seconds left (5..1), or 0 when the countdown is over. */
export function countdownDigit(remaining: number): number {
  return remaining > 0 ? Math.min(COUNTDOWN_SECONDS, Math.ceil(remaining)) : 0;
}
