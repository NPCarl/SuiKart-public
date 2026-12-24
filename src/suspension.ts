// Stylized suspension response, evaluated from elapsed time instead of adding
// frame-to-frame shakes. A strong initial squash is followed by several
// diminishing upward spring bounces without driving the wheels into the road.
export const LANDING_SUSPENSION_DURATION = 1.35;
export type SuspensionPose = { lift: number; verticalScale: number };

export function suspensionPose(secondsSinceImpact: number, impactStrength: number): SuspensionPose {
  if (secondsSinceImpact < 0 || secondsSinceImpact >= LANDING_SUSPENSION_DURATION || impactStrength <= 0)
    return { lift: 0, verticalScale: 1 };
  const t = secondsSinceImpact;
  const strength = Math.min(1.3, Math.max(0, impactStrength));
  const phase = t * 18; // first rebound, second smaller rebound, final settling bounce
  // Ease the final 0.22 seconds to zero so there is no end-of-animation snap.
  const taper = Math.min(1, Math.max(0, (LANDING_SUSPENSION_DURATION - t) / 0.22));
  const decay = Math.exp(-2.15 * t) * taper;
  const lift = 0.56 * strength * decay * Math.max(0, Math.sin(phase));
  const contact = Math.max(0, Math.cos(phase));
  const compression = 0.17 * strength * decay * contact * contact;
  return { lift, verticalScale: Math.max(0.79, 1 - compression) };
}
