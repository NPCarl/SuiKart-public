// Default CPU racing line for any road geometry: stay on the centreline and
// take each corner at a speed its curvature allows, braking early enough for it.
// Used for routes (a deck with open edges needs real corner speeds) and handy for
// any new twisty track before a hand-tuned line exists. Pure maths; deterministic.
import * as Exact from './exactMath.ts';
import type { RacingLinePoint, TrackGeometry } from './track.ts';
// Lines are built once at BASE_PACE; the AI scales their speeds to the race's pace (racingLineScale()).
import { BASE_PACE as S } from './kartStats.ts';
import { wrap01 } from './vec.ts';

export type RacingLineOptions = {
  /** First and last progress to cover (defaults 0..1). The line is clamped outside it. */
  start?: number;
  end?: number;
  /** Sampling step in metres (default 3). */
  step?: number;
  /** Lateral acceleration the corners are taken at, m/s^2 (default 30*S, safe for the arcade handling). */
  lateralAccel?: number;
  /** Straight-line speed ceiling, m/s (default 40*S). */
  topSpeed?: number;
  /** Comfortable braking, m/s^2 (default 26*S). */
  braking?: number;
  /**
   * Corner speed (m/s) for a curvature (1/m), replacing sqrt(lateralAccel/kappa).
   * Lets a track match the handling model exactly where it matters (open edges).
   */
  cornerSpeed?: (kappa: number) => number;
};

/**
 * Build `racingLine(progress)` for a geometry. Speeds come from a curvature
 * profile smoothed by a backward braking pass and a forward acceleration pass.
 */
export function makeRacingLine(
  geo: Pick<TrackGeometry, 'length' | 'heading'>,
  options: RacingLineOptions = {},
): (progress: number) => RacingLinePoint {
  const start = options.start ?? 0,
    end = options.end ?? 1;
  const step = options.step ?? 3;
  const aLat = options.lateralAccel ?? 30 * S;
  const top = options.topSpeed ?? 40 * S;
  const brake = options.braking ?? 26 * S;
  const accel = brake * 0.7;
  const n = Math.max(2, Math.ceil(((end - start) * geo.length) / step) + 1);
  const ds = ((end - start) * geo.length) / (n - 1);
  const progressAt = (i: number) => start + ((end - start) * i) / (n - 1);
  // Curvature from the change of heading across +-1 sample.
  const speed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = geo.heading(wrap01(progressAt(Math.max(0, i - 1)))),
      b = geo.heading(wrap01(progressAt(Math.min(n - 1, i + 1))));
    const dh = Math.abs(Exact.atan2(Exact.sin(b - a), Exact.cos(b - a)));
    const span = ds * (Math.min(n - 1, i + 1) - Math.max(0, i - 1));
    const kappa = span > 0 ? dh / span : 0;
    speed[i] =
      kappa > 1e-4 ? Math.min(top, options.cornerSpeed ? options.cornerSpeed(kappa) : Math.sqrt(aLat / kappa)) : top;
  }
  for (let i = n - 2; i >= 0; i--)
    speed[i] = Math.min(speed[i], Math.sqrt(speed[i + 1] * speed[i + 1] + 2 * brake * ds));
  for (let i = 1; i < n; i++) speed[i] = Math.min(speed[i], Math.sqrt(speed[i - 1] * speed[i - 1] + 2 * accel * ds));
  return (progress) => {
    const f = Math.min(n - 1, Math.max(0, ((progress - start) / (end - start)) * (n - 1)));
    const i = Math.floor(f),
      j = Math.min(n - 1, i + 1),
      t = f - i;
    return { lateral: 0, speed: speed[i] + (speed[j] - speed[i]) * t };
  };
}
