// Player inputs. The authoritative server feeds UNTRUSTED client data into
// the simulation, so every input is sanitised inside the sim before use.
export type Inputs = {
  /** -1 = full left, +1 = full right. */
  steer: number;
  throttle: boolean;
  brake: boolean;
  drift: boolean;
  /** The one item button. Optional: absent means not pressed. The sim acts on the press, not on holding. */
  item?: boolean;
};

export const NEUTRAL_INPUTS: Readonly<Inputs> = Object.freeze({
  steer: 0,
  throttle: false,
  brake: false,
  drift: false,
});

function sanitizeButton(value: unknown): boolean {
  if (value === true) return true;
  // Accept analog values (e.g. gamepad triggers) as a half-press threshold.
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.5;
}

/**
 * Coerce arbitrary data into valid Inputs: non-finite or non-numeric steer
 * becomes 0, steer is clamped to [-1,1], buttons are strict booleans
 * (true, or a finite number >= 0.5). Never throws.
 */
export function sanitizeInputs(raw: unknown): Inputs {
  if (raw === null || typeof raw !== 'object') return { ...NEUTRAL_INPUTS };
  const r = raw as Record<string, unknown>;
  const s = r.steer;
  const steer = typeof s === 'number' && Number.isFinite(s) ? Math.max(-1, Math.min(1, s)) : 0;
  return {
    // Normalise -0 so serialised state is canonical.
    steer: steer === 0 ? 0 : steer,
    throttle: sanitizeButton(r.throttle),
    brake: sanitizeButton(r.brake),
    drift: sanitizeButton(r.drift),
    // Only present while pressed, so neutral inputs keep their canonical four-key form.
    ...(sanitizeButton(r.item) ? { item: true } : {}),
  };
}
