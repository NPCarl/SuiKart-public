// phone does. With SIDEWAYS on, the game runs in a frame that the page draws turned a quarter: the player turns
// the phone and gets the wide race, while the browser still thinks the page is upright. Inside the frame the
// window really is wide, so every layout rule and every size is right with nothing rewritten.
//
// This file is the pure part: the setting, when a page should host the frame, and where the frame goes.
// Tested in scripts/test-sideways.mjs. The page side is host.ts (outer page) and framed.ts (inside the frame).

/** Which way the player turns the phone: `left` puts the top of the phone in the left hand. */
export type Turn = 'left' | 'right';
export type ScreenMode = { sideways: boolean; turn: Turn };
export const SCREEN_MODE_KEY = 'suikart.screen.v1';
export function defaultScreenMode(): ScreenMode {
  return { sideways: true, turn: 'left' };
}
/** Never trust storage: anything odd falls back to the default. */
export function parseScreenMode(raw: unknown): ScreenMode {
  const d = defaultScreenMode();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  // Only a stored, plain "off" turns it off: that is the player choosing UPRIGHT.
  return { sideways: r.sideways !== false, turn: r.turn === 'right' ? 'right' : 'left' };
}
export function loadScreenMode(): ScreenMode {
  try {
    return parseScreenMode(JSON.parse(localStorage.getItem(SCREEN_MODE_KEY) ?? 'null'));
  } catch {
    return defaultScreenMode();
  }
}
export function storeScreenMode(m: ScreenMode) {
  try {
    localStorage.setItem(SCREEN_MODE_KEY, JSON.stringify(m));
  } catch {
    /* private mode: lasts this visit */
  }
}

/** A phone: the shorter side is under 600 CSS px (the same line the touch controls draw). */
const phoneSized = (w: number, h: number) => Math.min(w, h) < 600;
/**
 * Should this page hand the game to a turned frame instead of running it? Only a phone-sized touch page that is
 * upright as it loads, with SIDEWAYS on, and never a page that is itself inside the frame.
 */
export function hostsFrame(mode: ScreenMode, w: number, h: number, touch: boolean, framed: boolean): boolean {
  return mode.sideways && !framed && touch && phoneSized(w, h) && h > w;
}
/** Can SIDEWAYS be offered on this page? A phone-sized touch page that is upright, or one already in the frame. */
export function sidewaysOffered(w: number, h: number, touch: boolean, framed: boolean): boolean {
  return framed || (touch && phoneSized(w, h) && h > w);
}

export type Insets = { t: number; r: number; b: number; l: number };
export type FrameBox = {
  /** The frame's own size in CSS px: what the game inside sees as its window. */
  width: number;
  height: number;
  /** CSS transform that puts it on the page (transform-origin 0 0, left 0, top 0). */
  transform: string;
  /** True when the frame is drawn turned (the page is upright). */
  turned: boolean;
  /** The screen angle the game should assume for tilt steering: 0 unturned, 90 turned left, 270 turned right. */
  angle: 0 | 90 | 270;
};
/**
 * Where the frame goes on a page of this size. The frame fills the page's safe area (clear of the notch and the
 * home bar). On an upright page it is as wide as the page is tall and drawn turned a quarter; if the browser does
 * turn after all (the page becomes wide), it is drawn straight.
 */
export function frameBox(w: number, h: number, ins: Insets, turn: Turn): FrameBox {
  const x = ins.l,
    y = ins.t,
    W = Math.max(1, w - ins.l - ins.r),
    H = Math.max(1, h - ins.t - ins.b);
  if (W >= H) return { width: W, height: H, transform: `translate(${x}px,${y}px)`, turned: false, angle: 0 };
  // Turned left: the phone's top goes to the left hand, so the page's right edge becomes the top of the picture.
  return turn === 'left'
    ? { width: H, height: W, transform: `translate(${x + W}px,${y}px) rotate(90deg)`, turned: true, angle: 90 }
    : { width: H, height: W, transform: `translate(${x}px,${y + H}px) rotate(-90deg)`, turned: true, angle: 270 };
}
/** A point in the frame's own coordinates, as a point on the page (for tests and the headless check). */
export function frameToPage(
  fx: number,
  fy: number,
  w: number,
  h: number,
  ins: Insets,
  turn: Turn,
): { x: number; y: number } {
  const b = frameBox(w, h, ins, turn),
    x = ins.l,
    y = ins.t,
    W = Math.max(1, w - ins.l - ins.r),
    H = Math.max(1, h - ins.t - ins.b);
  if (!b.turned) return { x: x + fx, y: y + fy };
  return turn === 'left' ? { x: x + W - fy, y: y + fx } : { x: x + fy, y: y + H - fx };
}
