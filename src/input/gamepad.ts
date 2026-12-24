// Game controllers through the browser Gamepad API. Polled once a frame from main.ts.
// Browsers hide a controller until a button is pressed on the page, so the UI says "press any button".
import { padModel, padName, type PadSnapshot, type Source } from './bindings.ts';

type Pad = Gamepad & {
  vibrationActuator?: { playEffect?: (type: string, params: Record<string, number>) => Promise<unknown> };
};

export class Gamepads {
  private active: PadSnapshot | null = null;
  private activeIndex = -1;
  private last = new Map<number, string>();
  private listeners = new Set<() => void>();
  /** Axis resting values, recorded the first time each pad is seen (for capture and for the wizard). */
  private rest = new Map<number, number[]>();
  readonly supported = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
  constructor() {
    if (!this.supported) return;
    window.addEventListener('gamepadconnected', () => this.emit());
    window.addEventListener('gamepaddisconnected', (e) => {
      this.rest.delete((e as GamepadEvent).gamepad.index);
      if ((e as GamepadEvent).gamepad.index === this.activeIndex) {
        this.active = null;
        this.activeIndex = -1;
      }
      this.emit();
    });
  }
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const f of this.listeners) f();
  }
  private raw(): Pad[] {
    if (!this.supported) return [];
    try {
      return [...navigator.getGamepads()].filter((p): p is Pad => !!p && p.connected);
    } catch {
      return [];
    }
  }
  private snap(p: Pad): PadSnapshot {
    return {
      id: p.id,
      model: padModel(p.id),
      standard: p.mapping === 'standard',
      axes: [...p.axes],
      buttons: p.buttons.map((b) => (b.pressed && b.value < 0.5 ? 1 : b.value)),
    };
  }
  /** Call once a frame. The active controller is the last one that moved. */
  poll(): PadSnapshot | null {
    const pads = this.raw();
    let changed = false;
    for (const p of pads) {
      if (!this.rest.has(p.index)) {
        this.rest.set(p.index, [...p.axes]);
        changed = true;
      }
      const sig =
        p.buttons.map((b) => (b.value > 0.5 ? 1 : 0)).join('') + p.axes.map((a) => Math.round(a * 2)).join(',');
      if (this.last.get(p.index) !== sig) {
        const first = !this.last.has(p.index);
        this.last.set(p.index, sig);
        if (!first && p.index !== this.activeIndex) {
          this.activeIndex = p.index;
          changed = true;
        }
      }
    }
    if (this.activeIndex < 0 && pads.length) {
      this.activeIndex = pads[0].index;
      changed = true;
    }
    const cur = pads.find((p) => p.index === this.activeIndex);
    if (!cur && this.activeIndex >= 0) {
      this.activeIndex = pads[0]?.index ?? -1;
      changed = true;
    }
    const pick = pads.find((p) => p.index === this.activeIndex);
    this.active = pick ? this.snap(pick) : null;
    if (changed) this.emit();
    return this.active;
  }
  get current(): PadSnapshot | null {
    return this.active;
  }
  get currentName(): string | null {
    return this.active ? padName(this.active.id) : null;
  }
  restingAxes(): number[] {
    return this.rest.get(this.activeIndex) ?? [];
  }
  rumble(strong: number, weak: number, ms: number) {
    const p = this.raw().find((x) => x.index === this.activeIndex);
    try {
      void p?.vibrationActuator
        ?.playEffect?.('dual-rumble', {
          duration: ms,
          strongMagnitude: Math.min(1, strong),
          weakMagnitude: Math.min(1, weak),
          startDelay: 0,
        })
        ?.catch(() => {});
    } catch {
      /* not supported */
    }
  }
}

/**
 * Watches the active controller for the next deliberate input: a button pressed after capture began,
 * or an axis pushed well away from where it rests. Inputs already held when capture starts are ignored.
 */
export class PadCapture {
  private held: Set<number>;
  private axesAtStart: number[];
  private rest: readonly number[];
  constructor(start: PadSnapshot, rest: readonly number[]) {
    this.rest = rest;
    this.held = new Set(start.buttons.flatMap((v, i) => (v > 0.5 ? [i] : [])));
    this.axesAtStart = [...start.axes];
  }
  /** The captured source, or null while nothing new has moved. */
  check(p: PadSnapshot): Source | null {
    for (let i = 0; i < p.buttons.length; i++) {
      const v = p.buttons[i];
      if (v < 0.3) this.held.delete(i);
      else if (v > 0.6 && !this.held.has(i)) return { k: 'btn', i };
    }
    for (let i = 0; i < p.axes.length; i++) {
      const rest = this.rest[i] ?? 0,
        v = p.axes[i];
      // Ignore an axis that was already pushed when capture began until it comes back.
      if (Math.abs((this.axesAtStart[i] ?? rest) - rest) > 0.5) {
        if (Math.abs(v - rest) < 0.25) this.axesAtStart[i] = rest;
        continue;
      }
      const d = v - rest;
      if (Math.abs(d) > 0.6) {
        // A rest near an end (a trigger at -1) only moves one way; a centred stick goes either way.
        const r = Math.abs(rest) > 0.7 ? Math.sign(rest) : 0;
        return { k: 'axis', i, dir: d > 0 ? 1 : -1, rest: r };
      }
    }
    return null;
  }
}
