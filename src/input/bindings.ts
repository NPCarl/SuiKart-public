// Player control mapping: which key, button or stick drives which action, and the rules that keep a
// mapping fair. Pure logic (no browser): main.ts and the Controls panel feed it a snapshot of the
// keyboard and the active controller, and get the sim's Inputs back. See
//
// Fairness rules (each one is tested in scripts/test-controls.mjs):
//  1. One physical input drives one action. parseControls drops any repeat.
//  2. No autofire, turbo, macros or toggles: an action is on only while its input is held. resolve()
//     is a function of what is held right now (plus a trigger latch, below), never of time.
//  3. Steering can be softened, never boosted: every setting keeps |steer| <= 1, and the sim winds the
//     lock at its own fixed rate whatever arrives. A keyboard already sends an instant full lock.
//  4. An analog trigger presses at a threshold and releases a little below it, so a trigger resting
//     at the threshold cannot chatter into free double-taps.
//  5. (main.ts) Controls change only in menus and the solo pause menu, never mid-race online.
//  6. Settings never leave the device: the server sees the same Inputs as before.
import type { Inputs } from '../../shared/sim/inputs.ts';

export const ACTIONS = ['left', 'right', 'gas', 'brake', 'drift', 'item', 'look', 'horn', 'pause'] as const;
export type Action = (typeof ACTIONS)[number];
export const ACTION_LABELS: Record<Action, string> = {
  left: 'Steer left',
  right: 'Steer right',
  gas: 'Gas',
  brake: 'Brake',
  drift: 'Drift',
  item: 'Use item',
  look: 'Look back',
  horn: 'Horn',
  pause: 'Pause',
};
/** Added after mappings were first saved: a saved mapping with no entry for these gets the default. */
const LATER_ACTIONS: readonly Action[] = ['look'];
/** The keyboard has no pause binding: Esc always pauses, and M always mutes. */
export const KEYBOARD_ACTIONS: readonly Action[] = ACTIONS.filter((a) => a !== 'pause');
export const RESERVED_KEYS: readonly string[] = ['Escape', 'KeyM', 'Tab', 'F5', 'F11', 'F12', 'MetaLeft', 'MetaRight'];

/** `rest` is where the axis sits when nobody touches it (most sticks 0; some triggers -1). */
export type Source =
  { k: 'key'; code: string } | { k: 'btn'; i: number } | { k: 'axis'; i: number; dir: 1 | -1; rest: number };
export type Bindings = Record<Action, Source[]>;
export type PadTuning = {
  /** Stick travel ignored around the centre (0.05 to 0.40). */
  deadzone: number;
  /** Stick travel that gives full lock (0.70 to 1.00). Never more than full lock. */
  fullLockAt: number;
  /** 0 = linear, 1 = squared (gentler around the centre). */
  curve: number;
  /** How far an analog trigger or axis must travel to count as pressed (0.10 to 0.90). */
  trigger: number;
};
export type PadConfig = { bindings: Bindings; tuning: PadTuning; rumble: boolean; name: string };
export type ControlsConfig = { keyboard: Bindings; pads: Record<string, PadConfig> };

export const MAX_SOURCES = 3;
export const MAX_PADS = 12;
export const TRIGGER_RELEASE_GAP = 0.15;
export const TUNING_LIMITS: Record<keyof PadTuning, [number, number]> = {
  deadzone: [0.05, 0.4],
  fullLockAt: [0.7, 1],
  curve: [0, 1],
  trigger: [0.1, 0.9],
};
export const DEFAULT_TUNING: Readonly<PadTuning> = Object.freeze({
  deadzone: 0.15,
  fullLockAt: 0.95,
  curve: 0.35,
  trigger: 0.35,
});

const key = (code: string): Source => ({ k: 'key', code });
const btn = (i: number): Source => ({ k: 'btn', i });
const axis = (i: number, dir: 1 | -1, rest = 0): Source => ({ k: 'axis', i, dir, rest });

export function defaultKeyboard(): Bindings {
  return {
    left: [key('KeyA'), key('ArrowLeft')],
    right: [key('KeyD'), key('ArrowRight')],
    gas: [key('KeyW'), key('ArrowUp')],
    brake: [key('KeyS'), key('ArrowDown')],
    drift: [key('Space')],
    item: [key('KeyE'), key('ShiftLeft'), key('ShiftRight')],
    look: [key('KeyQ')],
    horn: [key('KeyH')],
    pause: [],
  };
}
/** The browser's "standard" layout (Xbox, PlayStation, Switch Pro and most modern pads in Chrome). */
export function defaultStandardPad(): Bindings {
  return {
    left: [axis(0, -1), btn(14)],
    right: [axis(0, 1), btn(15)],
    gas: [btn(7), btn(0)],
    brake: [btn(6), btn(1)],
    drift: [btn(5), btn(2)],
    item: [btn(4), btn(3)],
    look: [btn(11)],
    horn: [btn(10)],
    pause: [btn(9)],
  };
}
export function emptyBindings(): Bindings {
  return { left: [], right: [], gas: [], brake: [], drift: [], item: [], look: [], horn: [], pause: [] };
}
export function defaultPad(standard: boolean, name: string): PadConfig {
  return {
    bindings: standard ? defaultStandardPad() : emptyBindings(),
    tuning: { ...DEFAULT_TUNING },
    rumble: true,
    name,
  };
}
export function defaultControls(): ControlsConfig {
  return { keyboard: defaultKeyboard(), pads: {} };
}

// ------------------------------------------------------------ identity of a controller
/**
 * A stable name for a controller model, so a mapping follows the model rather than the USB port.
 * Chrome: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)". Firefox: "054c-09cc-Wireless Controller".
 */
export function padModel(id: string): string {
  const chrome = /vendor:\s*([0-9a-f]{1,4})\s*product:\s*([0-9a-f]{1,4})/i.exec(id);
  if (chrome) return chrome[1].toLowerCase().padStart(4, '0') + ':' + chrome[2].toLowerCase().padStart(4, '0');
  const ff = /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  if (ff) return ff[1].toLowerCase().padStart(4, '0') + ':' + ff[2].toLowerCase().padStart(4, '0');
  return (
    'id:' +
    id
      .replace(/[^\x20-\x7e]/g, '')
      .trim()
      .slice(0, 64)
  );
}
/** A readable controller name from its id. */
export function padName(id: string): string {
  const n = id
    .replace(/\(.*?\)/g, '')
    .replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, '')
    .replace(/[^\x20-\x7e]/g, '')
    .trim();
  return (n || 'Controller').slice(0, 40);
}

// ------------------------------------------------------------ parsing (never trust storage)
const clampNum = (v: unknown, [lo, hi]: [number, number], fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const sameSource = (a: Source, b: Source) =>
  a.k === b.k &&
  (a.k === 'key'
    ? a.code === (b as { code: string }).code
    : a.k === 'btn'
      ? a.i === (b as { i: number }).i
      : a.i === (b as { i: number }).i && a.dir === (b as { dir: number }).dir);

function parseSource(raw: unknown, keyboard: boolean): Source | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (keyboard) {
    if (
      r.k !== 'key' ||
      typeof r.code !== 'string' ||
      !/^[A-Za-z0-9]{1,24}$/.test(r.code) ||
      RESERVED_KEYS.includes(r.code)
    )
      return null;
    return key(r.code);
  }
  if (r.k === 'btn' && typeof r.i === 'number' && Number.isInteger(r.i) && r.i >= 0 && r.i < 64) return btn(r.i);
  if (
    r.k === 'axis' &&
    typeof r.i === 'number' &&
    Number.isInteger(r.i) &&
    r.i >= 0 &&
    r.i < 32 &&
    (r.dir === 1 || r.dir === -1)
  ) {
    const rest = typeof r.rest === 'number' && Number.isFinite(r.rest) ? Math.min(1, Math.max(-1, r.rest)) : 0;
    // An axis that rests at its far end in the direction it is pushed could never move: refuse it.
    if (rest * r.dir > 0.9) return null;
    return axis(r.i, r.dir, rest);
  }
  return null;
}
/** Rule 1: an input already used (by this action or an earlier one) is dropped. */
export function parseBindings(raw: unknown, keyboard: boolean): Bindings {
  const out = emptyBindings();
  if (!raw || typeof raw !== 'object') return keyboard ? defaultKeyboard() : out;
  const r = raw as Record<string, unknown>,
    used: Source[] = [];
  for (const a of ACTIONS) {
    if (keyboard && a === 'pause') continue;
    const list = Array.isArray(r[a]) ? (r[a] as unknown[]) : [];
    for (const s of list.slice(0, MAX_SOURCES * 2)) {
      const p = parseSource(s, keyboard);
      if (!p || used.some((u) => sameSource(u, p)) || out[a].length >= MAX_SOURCES) continue;
      used.push(p);
      out[a].push(p);
    }
  }
  // A keyboard saved before an action existed gets that action's default keys, if they are still free.
  if (keyboard)
    for (const a of LATER_ACTIONS)
      if (!(a in r))
        for (const d of defaultKeyboard()[a])
          if (!used.some((u) => sameSource(u, d))) {
            used.push(d);
            out[a].push(d);
          }
  return out;
}
export function parseTuning(raw: unknown): PadTuning {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const t = {} as PadTuning;
  for (const k of Object.keys(TUNING_LIMITS) as (keyof PadTuning)[])
    t[k] = clampNum(r[k], TUNING_LIMITS[k], DEFAULT_TUNING[k]);
  return t;
}
export function parseControls(raw: unknown): ControlsConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pads: Record<string, PadConfig> = {};
  const rp = r.pads && typeof r.pads === 'object' ? (r.pads as Record<string, unknown>) : {};
  for (const model of Object.keys(rp).slice(0, MAX_PADS)) {
    if (typeof model !== 'string' || model.length > 72) continue;
    const p = (rp[model] && typeof rp[model] === 'object' ? rp[model] : {}) as Record<string, unknown>;
    pads[model] = {
      bindings: parseBindings(p.bindings, false),
      tuning: parseTuning(p.tuning),
      rumble: p.rumble !== false,
      name:
        typeof p.name === 'string' ? p.name.replace(/[^\x20-\x7e]/g, '').slice(0, 40) || 'Controller' : 'Controller',
    };
  }
  return { keyboard: parseBindings(r.keyboard, true), pads };
}

/**
 * Put `src` on `action` (in slot `slot`, or appended), taking it off any other action first (rule 1).
 * Returns the action it was taken from, if any, so the panel can say so.
 */
export function assign(b: Bindings, action: Action, src: Source, slot?: number): Action | null {
  let movedFrom: Action | null = null;
  for (const a of ACTIONS) {
    const at = b[a].findIndex((s) => sameSource(s, src));
    if (at >= 0) {
      b[a].splice(at, 1);
      if (a !== action) movedFrom = a;
    }
  }
  const list = b[action];
  if (slot !== undefined && slot < list.length) list[slot] = src;
  else if (list.length < MAX_SOURCES) list.push(src);
  else list[list.length - 1] = src;
  return movedFrom;
}

// ------------------------------------------------------------ reading the controls
export type PadSnapshot = {
  id: string;
  model: string;
  standard: boolean;
  axes: readonly number[];
  buttons: readonly number[];
};
/** On-screen touch controls. `steer` (-1..1) is the thumb slider or tilt; it is clamped like a stick (rule 3). */
export type TouchState = {
  left: boolean;
  right: boolean;
  throttle: boolean;
  brake: boolean;
  drift: boolean;
  item: boolean;
  steer?: number;
};
export type ResolvedControls = {
  inputs: Inputs;
  horn: boolean;
  pause: boolean;
  /** Held: the camera looks back (never reaches the sim). */ look: boolean;
  /** Per-action analog level 0..1 (for the panel's meters). */ levels: Record<Action, number>;
};

/** How far an axis is pushed in a source's direction, 0..1, measured from where it rests. */
export function axisLevel(v: number, s: { dir: 1 | -1; rest: number }): number {
  if (!Number.isFinite(v)) return 0;
  const span = 1 - s.rest * s.dir;
  return span <= 0 ? 0 : Math.min(1, Math.max(0, ((v - s.rest) * s.dir) / span));
}
/** Rule 3: deadzone, full-lock point and curve; never above 1. */
export function shapeSteer(level: number, t: PadTuning): number {
  const x = Math.min(1, Math.max(0, (level - t.deadzone) / Math.max(0.01, t.fullLockAt - t.deadzone)));
  const y = (1 - t.curve) * x + t.curve * x * x;
  return Math.min(1, Math.max(0, y));
}

/** Reads keyboard + one controller + touch into the sim's Inputs. Holds only the trigger latch (rule 4). */
export class ControlReader {
  private latch = new Map<string, boolean>();
  /** Raw level of a pad source, 0..1. */
  static padLevel(pad: PadSnapshot, s: Source): number {
    if (s.k === 'btn') return Math.min(1, Math.max(0, pad.buttons[s.i] ?? 0));
    if (s.k === 'axis') return axisLevel(pad.axes[s.i] ?? s.rest, s);
    return 0;
  }
  /** A button-type action from analog sources, with a release point below the press point. */
  private pressed(id: string, level: number, threshold: number): boolean {
    const was = this.latch.get(id) ?? false;
    const on = was ? level > Math.max(0.02, threshold - TRIGGER_RELEASE_GAP) : level >= threshold;
    if (on !== was) this.latch.set(id, on);
    return on;
  }
  read(cfg: ControlsConfig, keys: ReadonlySet<string>, pad: PadSnapshot | null, touch: TouchState): ResolvedControls {
    const levels = {} as Record<Action, number>;
    const kb = cfg.keyboard;
    const padCfg = pad ? cfg.pads[pad.model] : undefined;
    const t = padCfg?.tuning ?? DEFAULT_TUNING;
    const held: Record<Action, boolean> = {} as Record<Action, boolean>;
    let padLeft = 0,
      padRight = 0;
    for (const a of ACTIONS) {
      const keyOn = kb[a].some((s) => s.k === 'key' && keys.has(s.code));
      let lvl = keyOn ? 1 : 0,
        on = keyOn;
      if (pad && padCfg) {
        for (let n = 0; n < padCfg.bindings[a].length; n++) {
          const s = padCfg.bindings[a][n],
            raw = ControlReader.padLevel(pad, s);
          if (a === 'left' || a === 'right') {
            // Sticks steer in proportion; a button or D-pad is a full lock, like a key.
            const v = s.k === 'axis' ? shapeSteer(raw, t) : raw >= 0.5 ? 1 : 0;
            if (a === 'left') padLeft = Math.max(padLeft, v);
            else padRight = Math.max(padRight, v);
            lvl = Math.max(lvl, v);
          } else {
            const p = this.pressed(pad.model + '|' + a + '|' + n, raw, t.trigger);
            on ||= p;
            lvl = Math.max(lvl, raw);
          }
        }
      }
      levels[a] = lvl;
      held[a] = on;
    }
    const ts =
      typeof touch.steer === 'number' && Number.isFinite(touch.steer) ? Math.min(1, Math.max(-1, touch.steer)) : 0;
    const left = Math.max(held.left ? 1 : 0, padLeft, touch.left ? 1 : 0, ts < 0 ? -ts : 0);
    const right = Math.max(held.right ? 1 : 0, padRight, touch.right ? 1 : 0, ts > 0 ? ts : 0);
    const steer = Math.min(1, Math.max(-1, right - left));
    return {
      inputs: {
        steer: steer === 0 ? 0 : steer,
        throttle: held.gas || touch.throttle,
        brake: held.brake || touch.brake,
        drift: held.drift || touch.drift,
        item: held.item || touch.item,
      },
      horn: held.horn,
      pause: held.pause,
      look: held.look,
      levels,
    };
  }
  reset() {
    this.latch.clear();
  }
}

// ------------------------------------------------------------ names for the screen
const STD_BUTTONS = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'Back',
  'Start',
  'Left stick click',
  'Right stick click',
  'D-pad up',
  'D-pad down',
  'D-pad left',
  'D-pad right',
  'Home',
];
const STD_AXES = ['Left stick', 'Left stick', 'Right stick', 'Right stick'];
export function sourceLabel(s: Source, standard = false): string {
  if (s.k === 'key') return keyLabel(s.code);
  if (s.k === 'btn') return standard && STD_BUTTONS[s.i] ? STD_BUTTONS[s.i] : 'Button ' + (s.i + 1);
  if (standard && s.i < 4) {
    const vertical = s.i % 2 === 1;
    return STD_AXES[s.i] + ' ' + (vertical ? (s.dir < 0 ? '↑' : '↓') : s.dir < 0 ? '←' : '→');
  }
  return 'Axis ' + (s.i + 1) + (s.dir < 0 ? ' −' : ' +');
}
export function keyLabel(code: string): string {
  const m = /^Key([A-Z])$/.exec(code) || /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  const named: Record<string, string> = {
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    Space: 'Space',
    ShiftLeft: 'Left Shift',
    ShiftRight: 'Right Shift',
    ControlLeft: 'Left Ctrl',
    ControlRight: 'Right Ctrl',
    AltLeft: 'Left Alt',
    AltRight: 'Right Alt',
    Enter: 'Enter',
    Backspace: 'Backspace',
    CapsLock: 'Caps Lock',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
  };
  if (named[code]) return named[code];
  const np = /^Numpad(.+)$/.exec(code);
  return np ? 'Num ' + np[1] : code;
}
/** "A / ←", or "not set". */
export function bindingText(list: readonly Source[], standard = false): string {
  return list.length ? list.map((s) => sourceLabel(s, standard)).join(' / ') : 'not set';
}
