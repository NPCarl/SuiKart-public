// Looping a stretch of a longer song (pure maths, no Web Audio: tested by scripts/test-pull-music.mjs).

/** Length of the blend at a song's loop seam. Short enough to sit before the first drum hit of the bar. */
export const SEAM_FADE = 0.008;

/** A loop region is usable when it is at least a second long and the file runs a little past its end. */
export function loopFits(length: number, rate: number, start: number, end: number, fade = SEAM_FADE): boolean {
  return start >= 0 && end - start >= 1 && Math.round(end * rate) + Math.ceil(fade * rate) <= length;
}

/**
 * Makes `start`..`end` (seconds) of a song repeat without a click, in place. When the player wraps from `end`
 * back to `start` the music jumps from one bar line to another; the first few milliseconds after `start` are
 * blended with what followed `end` in the file, so the wave carries on from where it was and turns into the
 * start of the loop. Returns false (and changes nothing) when the region does not fit the file.
 */
export function blendSeam(
  channels: Float32Array[],
  rate: number,
  start: number,
  end: number,
  fade = SEAM_FADE,
): boolean {
  const n = channels[0]?.length ?? 0;
  if (!loopFits(n, rate, start, end, fade)) return false;
  const a = Math.round(start * rate),
    z = Math.round(end * rate),
    x = Math.ceil(fade * rate);
  for (const c of channels)
    for (let i = 0; i < x; i++) {
      const w = i / x;
      c[a + i] = c[a + i] * w + c[z + i] * (1 - w);
    }
  return true;
}
