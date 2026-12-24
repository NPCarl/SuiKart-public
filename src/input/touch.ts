// Touch controls: pure logic (no DOM). touchUi.ts turns pointer events into calls here and reads the result
// once a sim tick. Tested in scripts/test-touch.mjs. See (fairness) and
//
// Fairness:
//  - Slider and tilt steering are clamped to full lock (-1..1), like a stick. Nothing gives more.
//  - One tap on BOOST sends the sim one double-tap of the accelerator (BOOST_PULSE). Nothing else ever
//    starts a pulse, and a pulse cannot start while one is running, so one tap gives at most one boost.
//  - Auto-gas (the one written exception to "no toggles") holds the throttle on, as holding a key would.
//    BRAKE overrides it while held. After a release it never makes a second throttle press inside the sim's
//    double-tap window, so tapping BRAKE twice cannot fire a turbo by accident.
import type { TouchState } from './bindings.ts';

// ------------------------------------------------------------ settings (device settings, everyone)
export type SteerStyle = 'slider' | 'arrows' | 'tilt';
export type SizePreset = 's' | 'm' | 'l';
export type TouchSettings = {
  steer: SteerStyle;
  autoGas: boolean;
  leftHanded: boolean;
  size: SizePreset;
  haptics: boolean;
};
export const STEER_STYLES: readonly SteerStyle[] = ['slider', 'arrows', 'tilt'];
export const SIZE_PRESETS: readonly SizePreset[] = ['s', 'm', 'l'];
export const TOUCH_SETTINGS_KEY = 'suikart.touch.v1';
export function defaultTouchSettings(): TouchSettings {
  return { steer: 'slider', autoGas: true, leftHanded: false, size: 'm', haptics: true };
}
/** Never trust storage: anything odd falls back to the default. */
export function parseTouchSettings(raw: unknown): TouchSettings {
  const d = defaultTouchSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  return {
    steer: STEER_STYLES.includes(r.steer as SteerStyle) ? (r.steer as SteerStyle) : d.steer,
    autoGas: typeof r.autoGas === 'boolean' ? r.autoGas : d.autoGas,
    leftHanded: typeof r.leftHanded === 'boolean' ? r.leftHanded : d.leftHanded,
    size: SIZE_PRESETS.includes(r.size as SizePreset) ? (r.size as SizePreset) : d.size,
    haptics: typeof r.haptics === 'boolean' ? r.haptics : d.haptics,
  };
}

// ------------------------------------------------------------ the thumb slider
/** Fraction of the full-lock distance ignored around the centre. */
export const SLIDER_DEADZONE = 0.1;
/**
 * Sideways thumb travel (CSS px) that gives full lock: about a centimetre and a half on a phone, a little
 * more on a tablet. CSS pixels are roughly the same physical size on every phone, so this is mostly fixed.
 */
export function sliderFullLock(w: number, h: number): number {
  const short = Math.min(w, h);
  return Math.round(Math.min(96, Math.max(52, short * 0.16)));
}
/** Steer from sideways travel: deadzone, then linear to full lock. Always within -1..1. */
export function sliderSteer(dx: number, fullLock: number): number {
  if (!Number.isFinite(dx) || !(fullLock > 0)) return 0;
  const a = Math.abs(dx) / fullLock;
  if (a <= SLIDER_DEADZONE) return 0;
  const v = Math.min(1, (a - SLIDER_DEADZONE) / (1 - SLIDER_DEADZONE));
  return dx < 0 ? -v : v;
}
/** Where the centre goes when the thumb runs past full lock: it is dragged along, so reversing is instant. */
export function reanchor(anchor: number, x: number, fullLock: number): number {
  if (x - anchor > fullLock) return x - fullLock;
  if (anchor - x > fullLock) return x + fullLock;
  return anchor;
}

// ------------------------------------------------------------ tilt
/** Degrees of wheel turn that give full lock, and the dead band around level. */
export const TILT_FULL_LOCK = 28,
  TILT_DEADZONE = 3;
/**
 * The angle (degrees) the device is turned like a steering wheel, from deviceorientation beta and gamma and
 * the screen's orientation angle (0, 90, 180 or 270). Positive = turned clockwise (steer right).
 * Null when the screen is too close to flat to tell.
 */
export function wheelAngle(beta: number, gamma: number, screenAngle: number): number | null {
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
  const b = (beta * Math.PI) / 180,
    g = (gamma * Math.PI) / 180;
  // World "up" in device coordinates (x right, y towards the top edge, z out of the screen).
  const ux = -Math.sin(g) * Math.cos(b),
    uy = Math.sin(b);
  const a = ((((screenAngle % 360) + 360) % 360) * Math.PI) / 180;
  // The screen's own up and right, in device coordinates, for the current orientation.
  const upX = Math.sin(a),
    upY = Math.cos(a),
    rightX = Math.cos(a),
    rightY = -Math.sin(a);
  const sy = ux * upX + uy * upY,
    sx = ux * rightX + uy * rightY;
  if (Math.hypot(sx, sy) < 0.25) return null;
  // Turning the device clockwise moves world-up towards the screen's left.
  return (-Math.atan2(sx, sy) * 180) / Math.PI;
}
/** Steer from the wheel angle, measured from where the device was held at race start. Within -1..1. */
export function tiltSteer(angle: number | null, zero: number): number {
  if (angle === null || !Number.isFinite(angle)) return 0;
  let d = angle - zero;
  d = ((d + 540) % 360) - 180;
  const a = Math.abs(d);
  if (a <= TILT_DEADZONE) return 0;
  const v = Math.min(1, (a - TILT_DEADZONE) / (TILT_FULL_LOCK - TILT_DEADZONE));
  return d < 0 ? -v : v;
}

// ------------------------------------------------------------ the driver: pointers in, TouchState out
export type Control = 'slider' | 'arrows' | 'brake' | 'drift' | 'boost' | 'gas';
/**
 * The throttle a BOOST tap sends, one entry per sim tick: off, on, off, on, two ticks each, which is a quick
 * double-tap of the accelerator. The sim's own double-tap rule (shared/sim/race.ts) decides if it boosts.
 */
export const BOOST_PULSE: readonly boolean[] = [false, false, true, true, false, false, true];
/** Sim ticks after a throttle press before auto-gas may press again (the sim's window is 0.35 s = 21 ticks). */
export const AUTO_GAS_GUARD_TICKS = 24;

type Ptr = {
  c: Control;
  anchor: number;
  x: number;
  /** arrows: x of the split between the two arrows */ split: number;
};

export class TouchDriver {
  settings: TouchSettings;
  private ptrs = new Map<number, Ptr>();
  private fullLock = 60;
  private tilt = 0;
  private pulse = -1;
  private prevOut = false;
  private sinceEdge = 1e9;
  /** Ticks in the current race; the BOOST button is only live while a race is running. */
  constructor(settings: TouchSettings = defaultTouchSettings()) {
    this.settings = settings;
  }
  /** Call when the screen size changes. */
  resize(w: number, h: number) {
    this.fullLock = sliderFullLock(w, h);
  }
  get fullLockPx() {
    return this.fullLock;
  }
  /** A finger came down on a control. `x` is its screen x; for arrows, `split` is between the two arrows. */
  down(id: number, c: Control, x: number, split = 0) {
    if (this.ptrs.has(id)) this.ptrs.delete(id);
    if (c === 'slider' || c === 'arrows') {
      // One steering finger at a time: a new one takes over from the old.
      for (const [k, p] of this.ptrs) if (p.c === 'slider' || p.c === 'arrows') this.ptrs.delete(k);
    }
    this.ptrs.set(id, { c, anchor: x, x, split });
    if (c === 'boost' && this.pulse < 0) this.pulse = 0;
  }
  move(id: number, x: number) {
    const p = this.ptrs.get(id);
    if (!p || !Number.isFinite(x)) return;
    p.x = x;
    if (p.c === 'slider') p.anchor = reanchor(p.anchor, x, this.fullLock);
  }
  /** Finger lifted, cancelled or captured away: that control lets go. */
  up(id: number) {
    this.ptrs.delete(id);
  }
  /** Everything lets go (blur, tab hidden, pause, menus). A pulse in progress is dropped. */
  releaseAll() {
    this.ptrs.clear();
    this.pulse = -1;
  }
  /** New race: forget everything, including the auto-gas history. */
  reset() {
    this.releaseAll();
    this.prevOut = false;
    this.sinceEdge = 1e9;
    this.tilt = 0;
  }
  /** Tilt steering, from touchUi's deviceorientation handler (already relative to the calibration). */
  setTilt(v: number) {
    this.tilt = Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0;
  }
  held(c: Control): boolean {
    for (const p of this.ptrs.values()) if (p.c === c) return true;
    return false;
  }
  /** The slider finger, for the on-screen guide: where it started and where it is. */
  sliderGuide(): { anchor: number; x: number } | null {
    for (const p of this.ptrs.values()) if (p.c === 'slider') return { anchor: p.anchor, x: p.x };
    return null;
  }
  get pulsing() {
    return this.pulse >= 0;
  }
  /** Analog steer -1..1 from whichever steering the player chose. */
  steer(): number {
    const s = this.settings.steer;
    if (s === 'tilt') return this.tilt;
    for (const p of this.ptrs.values()) {
      if (s === 'slider' && p.c === 'slider') return sliderSteer(p.x - p.anchor, this.fullLock);
      if (s === 'arrows' && p.c === 'arrows') return p.x < p.split ? -1 : 1;
    }
    return 0;
  }
  /**
   * The TouchState for one sim tick. `advance` is true exactly once per sim tick (the BOOST pulse and the
   * auto-gas guard count ticks); pass false to peek (audio, HUD) without moving them on.
   */
  state(advance: boolean): TouchState {
    const st = this.steer(),
      brake = this.held('brake');
    let throttle: boolean;
    if (this.settings.autoGas) {
      if (brake) {
        throttle = false;
        this.pulse = -1;
      } else if (this.pulse >= 0) throttle = BOOST_PULSE[this.pulse];
      else throttle = this.prevOut || this.sinceEdge >= AUTO_GAS_GUARD_TICKS;
    } else {
      throttle = this.pulse >= 0 ? BOOST_PULSE[this.pulse] : this.held('gas');
    }
    if (advance) {
      if (throttle && !this.prevOut) this.sinceEdge = 0;
      else this.sinceEdge++;
      this.prevOut = throttle;
      if (this.pulse >= 0 && ++this.pulse >= BOOST_PULSE.length) this.pulse = -1;
    }
    return {
      left: false,
      right: false,
      steer: st === 0 ? 0 : st,
      throttle,
      brake,
      drift: this.held('drift'),
      item: false,
    };
  }
}

// ------------------------------------------------------------ layout (positions of the buttons)
export type ButtonId = 'brake' | 'drift' | 'boost' | 'gas' | 'left' | 'right';
export const BUTTON_IDS: readonly ButtonId[] = ['brake', 'drift', 'boost', 'gas', 'left', 'right'];
export const BUTTON_LABELS: Record<ButtonId, string> = {
  brake: 'BRAKE',
  drift: 'DRIFT',
  boost: 'BOOST',
  gas: 'GAS',
  left: '◀',
  right: '▶',
};
export type Rect = { x: number; y: number; w: number; h: number };
export type Insets = { t: number; r: number; b: number; l: number };
export type View = { w: number; h: number; insets: Insets };
/** A button in a saved layout: its centre as a fraction of the safe area, and a size multiplier. */
export type FreePos = { x: number; y: number; scale: number };
export type FreeLayout = Partial<Record<ButtonId, FreePos>>;
export const SCALE_LIMITS: [number, number] = [0.75, 1.6];
export const SIZE_FACTOR: Record<SizePreset, number> = { s: 0.88, m: 1, l: 1.2 };
/** No touch target smaller than this (CSS px). */
export const MIN_BUTTON = 56;
const SHAPE: Record<ButtonId, [number, number]> = {
  brake: [1.45, 1],
  drift: [1.25, 1.25],
  boost: [1, 1],
  gas: [1, 1.5],
  left: [1.1, 1.1],
  right: [1.1, 1.1],
};

/** Space kept round the buttons and between them on a phone (px). */
const MARGIN = 12,
  GAP = 10;
export const isTablet = (v: { w: number; h: number }) => Math.min(v.w, v.h) >= 600;
export const isUprightPhone = (v: { w: number; h: number }) => v.h > v.w && !isTablet(v);
/**
 * The base button size for this screen and preset: 64 px on a phone, 84 on a tablet, never under 56. A phone held
 * upright has little width to share: the size follows the width, and is capped so that the fullest bottom row
 * (two arrows, DRIFT and the GAS pedal) always fits side by side.
 */
export function baseSize(v: { w: number; h: number }, size: SizePreset): number {
  if (isUprightPhone(v)) {
    const z = Math.round(Math.min(64, Math.max(MIN_BUTTON, v.w * 0.164)) * SIZE_FACTOR[size]);
    const fits = Math.floor(
      (v.w - 2 * MARGIN - 3 * GAP) / (SHAPE.left[0] + SHAPE.right[0] + SHAPE.drift[0] + SHAPE.gas[0]),
    );
    return Math.max(MIN_BUTTON, Math.min(z, fits));
  }
  return Math.max(MIN_BUTTON, Math.round((isTablet(v) ? 84 : 64) * SIZE_FACTOR[size]));
}
/** Which buttons show for these settings. */
export function visibleButtons(s: TouchSettings): ButtonId[] {
  const out: ButtonId[] = ['brake', 'drift', 'boost'];
  if (!s.autoGas) out.push('gas');
  if (s.steer === 'arrows') out.push('left', 'right');
  return out;
}
export function safeArea(v: View): Rect {
  return {
    x: v.insets.l,
    y: v.insets.t,
    w: Math.max(1, v.w - v.insets.l - v.insets.r),
    h: Math.max(1, v.h - v.insets.t - v.insets.b),
  };
}
/**
 * How far the bottom row of a phone held upright is lifted off the bottom edge (px). Thumbs holding a tall phone
 * rest a little above its bottom edge, not on it.
 */
export function uprightLift(v: View): number {
  return isUprightPhone(v) ? Math.round(safeArea(v).h * 0.035) : 0;
}
/** The standard right-handed layout in px (before any mirroring). */
export function defaultRects(v: View, s: TouchSettings): Partial<Record<ButtonId, Rect>> {
  const a = safeArea(v),
    z = baseSize(v, s.size),
    m = isTablet(v) ? 20 : MARGIN,
    g = isTablet(v) ? 14 : GAP;
  const dim = (id: ButtonId) => ({ w: Math.round(z * SHAPE[id][0]), h: Math.round(z * SHAPE[id][1]) });
  const upright = isUprightPhone(v);
  const right = a.x + a.w - m,
    bottom = a.y + a.h - m - uprightLift(v);
  const out: Partial<Record<ButtonId, Rect>> = {};
  let edge = right;
  if (!s.autoGas) {
    const d = dim('gas');
    out.gas = { x: edge - d.w, y: bottom - d.h, ...d };
    edge -= d.w + g;
  }
  const dr = dim('drift');
  out.drift = { x: edge - dr.w, y: bottom - dr.h, ...dr };
  const bo = dim('boost');
  out.boost = { x: out.drift.x + (dr.w - bo.w) / 2, y: out.drift.y - g - bo.h, ...bo };
  const br = dim('brake');
  // Upright, BRAKE sits beside DRIFT only while that leaves the steering thumb its half of the bottom row. With
  // the arrows, the GAS pedal or big buttons it moves up beside BOOST, still under the right thumb.
  const beside = out.drift.x - g - br.w;
  out.brake =
    upright && (!s.autoGas || s.steer === 'arrows' || beside < a.x + a.w * 0.5)
      ? { x: out.boost.x - g - br.w, y: out.boost.y + bo.h - br.h, ...br }
      : { x: beside, y: bottom - br.h, ...br };
  if (s.steer === 'arrows') {
    const l = dim('left'),
      r = dim('right');
    out.left = { x: a.x + m, y: bottom - l.h, ...l };
    out.right = { x: a.x + m + l.w + g, y: bottom - r.h, ...r };
  }
  return out;
}
const clampN = (v: unknown, lo: number, hi: number, fb: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb;
/** A saved layout, cleaned: unknown buttons dropped, fractions and scales clamped. Null when empty or junk. */
export function parseFreeLayout(raw: unknown): FreeLayout | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>,
    out: FreeLayout = {};
  for (const id of BUTTON_IDS) {
    const p = r[id];
    if (!p || typeof p !== 'object') continue;
    const q = p as Record<string, unknown>;
    if (typeof q.x !== 'number' || typeof q.y !== 'number' || !Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
    out[id] = {
      x: clampN(q.x, 0, 1, 0.5),
      y: clampN(q.y, 0, 1, 0.5),
      scale: clampN(q.scale, SCALE_LIMITS[0], SCALE_LIMITS[1], 1),
    };
  }
  return Object.keys(out).length ? out : null;
}
export function overlaps(a: Rect, b: Rect, pad = 0): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}
export function inside(r: Rect, a: Rect): boolean {
  return r.x >= a.x - 0.5 && r.y >= a.y - 0.5 && r.x + r.w <= a.x + a.w + 0.5 && r.y + r.h <= a.y + a.h + 0.5;
}
const mirrorRect = (r: Rect, v: View): Rect => ({ ...r, x: v.w - r.x - r.w });
/** Width and height (px) of button `id` at this size preset and per-button scale; never under MIN_BUTTON. */
export function buttonDims(
  id: ButtonId,
  v: { w: number; h: number },
  size: SizePreset,
  scale = 1,
): { w: number; h: number } {
  const z = baseSize(v, size) * scale;
  return {
    w: Math.max(MIN_BUTTON, Math.round(z * SHAPE[id][0])),
    h: Math.max(MIN_BUTTON, Math.round(z * SHAPE[id][1])),
  };
}
/** A free position as a px rect for button `id`. */
export function freeRect(id: ButtonId, p: FreePos, v: View, s: TouchSettings): Rect {
  const a = safeArea(v);
  const { w, h } = buttonDims(id, v, s.size, p.scale);
  const x = Math.min(a.x + a.w - w, Math.max(a.x, a.x + p.x * a.w - w / 2)),
    y = Math.min(a.y + a.h - h, Math.max(a.y, a.y + p.y * a.h - h / 2));
  return { x, y, w, h };
}
/** The free position (fractions of the safe area) of a px rect. */
export function toFree(r: Rect, v: View, scale: number): FreePos {
  const a = safeArea(v);
  return {
    x: Math.min(1, Math.max(0, (r.x + r.w / 2 - a.x) / a.w)),
    y: Math.min(1, Math.max(0, (r.y + r.h / 2 - a.y) / a.h)),
    scale: Math.min(SCALE_LIMITS[1], Math.max(SCALE_LIMITS[0], scale)),
  };
}
/**
 * Where every visible button goes, in screen px. A saved free layout is used where it fits on this screen;
 * any button of it that would overlap another button or a keep-out area (item slot, HUD, pause) falls back
 * to its standard place. `leftHanded` mirrors the whole thing.
 */
export function computeLayout(
  v: View,
  s: TouchSettings,
  free: FreeLayout | null,
  keepOut: readonly Rect[] = [],
): Partial<Record<ButtonId, Rect>> {
  const def = defaultRects(v, s),
    out: Partial<Record<ButtonId, Rect>> = {};
  const vis = visibleButtons(s);
  const placed: Rect[] = [];
  // Free buttons first (they are the player's choice), then the standard ones around them.
  const keep = keepOut.map((r) => (s.leftHanded ? mirrorRect(r, v) : r));
  const area = safeArea(v);
  for (const id of vis) {
    const p = free?.[id];
    if (!p) continue;
    const r = freeRect(id, p, v, s);
    if (inside(r, area) && !placed.some((o) => overlaps(o, r)) && !keep.some((o) => overlaps(o, r))) {
      out[id] = r;
      placed.push(r);
    }
  }
  for (const id of vis) {
    if (out[id]) continue;
    let r = def[id]!;
    if (placed.some((o) => overlaps(o, r))) {
      // The standard spot is taken by a moved button: find the nearest free spot along the bottom edge.
      const z = r;
      let best: Rect | null = null;
      for (let dx = 0; dx < v.w && !best; dx += 8)
        for (const sgn of [-1, 1]) {
          const c = { ...z, x: z.x + sgn * dx };
          if (inside(c, area) && !placed.some((o) => overlaps(o, c)) && !keep.some((o) => overlaps(o, c))) {
            best = c;
            break;
          }
        }
      r = best ?? r;
    }
    out[id] = r;
    placed.push(r);
  }
  if (s.leftHanded) {
    for (const id of vis) out[id] = mirrorRect(out[id]!, v);
    // The ◀ arrow stays on the left of the pair.
    if (out.left && out.right) {
      const l = out.left;
      out.left = out.right;
      out.right = l;
    }
  }
  return out;
}
/**
 * Layout editor: may button `id` sit at `r`? Inside the safe area, clear of the other buttons and the
 * keep-out areas (all in the same, unmirrored or mirrored, screen space).
 */
export function canPlace(
  id: ButtonId,
  r: Rect,
  others: Partial<Record<ButtonId, Rect>>,
  keepOut: readonly Rect[],
  v: View,
): boolean {
  if (!inside(r, safeArea(v))) return false;
  for (const k of BUTTON_IDS) if (k !== id && others[k] && overlaps(others[k]!, r)) return false;
  return !keepOut.some((o) => overlaps(o, r));
}
/**
 * The editor's screen rects (as shown, mirrored when left-handed) back to a free layout in right-handed
 * space. The ◀ / ▶ pair swaps back too. Buttons not in `rects` keep what `old` had.
 */
export function editedLayout(
  rects: Partial<Record<ButtonId, Rect>>,
  scales: Partial<Record<ButtonId, number>>,
  v: View,
  s: TouchSettings,
  old: FreeLayout | null,
): FreeLayout {
  const out: FreeLayout = { ...(old ?? {}) };
  for (const id of BUTTON_IDS) {
    const r = rects[id];
    if (!r) continue;
    const sid: ButtonId = s.leftHanded ? (id === 'left' ? 'right' : id === 'right' ? 'left' : id) : id;
    const rr = s.leftHanded ? mirrorRect(r, v) : r;
    out[sid] = toFree(rr, v, scales[id] ?? 1);
  }
  return out;
}
/** Mirror a free layout left to right (the editor's LEFT-HANDED button works on the settings instead). */
export function mirrorFree(f: FreeLayout): FreeLayout {
  const out: FreeLayout = {};
  for (const id of BUTTON_IDS) if (f[id]) out[id] = { ...f[id]!, x: 1 - f[id]!.x };
  return out;
}

// ------------------------------------------------------------ haptics
/**
 * Drift charge tiers for the buzz: 1 = a drift boost is ready (the sim's DRIFT_BOOST_THRESHOLD, 0.55),
 * 2 = halfway, 3 = the longest boost (the sim caps a drift boost at 0.95 s = charge 0.95 / 0.425).
 */
export const DRIFT_TIERS: readonly number[] = [0.55, 1.4, 0.95 / 0.425];
export function driftTier(charge: number): number {
  let t = 0;
  for (const c of DRIFT_TIERS) if (charge > c) t++;
  return t;
}
export type Buzz = 'hit' | 'boost' | 'drift1' | 'drift2' | 'drift3' | 'wall' | 'go';
/** Vibration patterns (ms). Short: a buzz is a hint, not a rumble. */
export const BUZZ: Record<Buzz, number | number[]> = {
  hit: [40, 30, 60],
  boost: 35,
  drift1: 12,
  drift2: [12, 40, 12],
  drift3: [12, 30, 12, 30, 12],
  wall: 18,
  go: 60,
};
/** At most one buzz in this many ms, except a hit or GO, which always come through. */
export const BUZZ_GAP_MS = 90;
export class Buzzer {
  private last = -1e9;
  private vibrate: ((p: number | number[]) => boolean) | null;
  enabled: boolean;
  constructor(vibrate: ((p: number | number[]) => boolean) | null, enabled = true) {
    this.vibrate = vibrate;
    this.enabled = enabled;
  }
  /** Returns the pattern sent, or null when nothing was sent. */
  buzz(kind: Buzz, now: number): number | number[] | null {
    if (!this.enabled || !this.vibrate) return null;
    if (now - this.last < BUZZ_GAP_MS && kind !== 'hit' && kind !== 'go') return null;
    this.last = now;
    const p = BUZZ[kind];
    try {
      this.vibrate(p);
    } catch {
      return null;
    }
    return p;
  }
}

// ------------------------------------------------------------ screen
/** A phone: the shorter side is under 600 CSS px (tablets race in either orientation). */
export const isPhoneSize = (w: number, h: number) => Math.min(w, h) < 600;
