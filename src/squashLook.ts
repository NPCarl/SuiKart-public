// A kart squashed flat under a hazard that came down on it (the Yeti's foot): the sim holds it still while
// KartState.squashed counts down; this is how it looks. It pancakes in a few frames, lies flat and wide while it
// lasts, and when it is let go it pops back up past its height and wobbles back to normal (visual only).

/** How flat (height) and how wide (length and width) a squashed kart is, as scales of its normal size. */
const FLAT_Y = 0.2,
  FLAT_XZ = 1.32;
/** Seconds it takes to go flat. */
const SQUASH_IN = 0.07;
/** The pop back up: how fast its wobble dies away (1/s) and how fast it wobbles (rad/s); it is over after POP_SECONDS. */
const POP_DECAY = 7.5,
  POP_RATE = 15;
export const POP_SECONDS = 0.9;

/**
 * Scale of the kart's art: `flatFor` seconds since it was squashed (-1: not squashed now), `popFor` seconds since it
 * was let go (-1: not popping back up). `out` is reused.
 */
export function squashPose(flatFor: number, popFor: number, out = { y: 1, xz: 1 }): { y: number; xz: number } {
  if (flatFor >= 0) {
    const e = Math.min(1, flatFor / SQUASH_IN),
      k = e * e * (3 - 2 * e);
    out.y = 1 + (FLAT_Y - 1) * k;
    out.xz = 1 + (FLAT_XZ - 1) * k;
    // (a little quiver while it lies there)
    if (e >= 1) {
      const q = 0.015 * Math.sin(flatFor * 38);
      out.y += q;
      out.xz -= q * 0.5;
    }
    return out;
  }
  if (popFor >= 0 && popFor < POP_SECONDS) {
    // from flat, up past its normal height, then a fading wobble
    const w = Math.exp(-POP_DECAY * popFor) * Math.cos(POP_RATE * popFor);
    out.y = 1 + (FLAT_Y - 1) * w;
    out.xz = 1 + (FLAT_XZ - 1) * w * 0.6;
    return out;
  }
  out.y = 1;
  out.xz = 1;
  return out;
}
