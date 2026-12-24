// The player's controls at run time: the current mapping, the active controller, and the presses the
// menus care about (pause, horn, confirm) and the held look-back. main.ts calls frame() once a frame and read() once a tick.
import type { Inputs } from '../../shared/sim/inputs.ts';
import {
  ControlReader,
  defaultControls,
  defaultPad,
  padName,
  parseControls,
  type ControlsConfig,
  type PadConfig,
  type PadSnapshot,
  type TouchState,
} from './bindings.ts';
import { Gamepads } from './gamepad.ts';

export type FrameEdges = {
  pause: boolean;
  horn: boolean;
  /** Held now (not an edge): look back. */ look: boolean;
  /** A on a standard pad: START RACE from the kart screen. */ confirm: boolean;
};

export function createControls() {
  let cfg: ControlsConfig = defaultControls();
  let saver: ((c: ControlsConfig) => void) | null = null;
  const pads = new Gamepads();
  const reader = new ControlReader();
  let prev = { pause: false, horn: false, confirm: false };
  const listeners = new Set<() => void>();
  const ensurePad = (p: PadSnapshot): PadConfig => (cfg.pads[p.model] ??= defaultPad(p.standard, padName(p.id)));
  return {
    pads,
    get config() {
      return cfg;
    },
    /** Replace the whole mapping (a profile loaded or signed out). Not saved. */
    load(raw: unknown) {
      cfg = parseControls(raw);
      reader.reset();
      for (const f of listeners) f();
    },
    /** Where changes are kept: a wallet's profile, or nowhere for a guest. */
    setSaver(fn: ((c: ControlsConfig) => void) | null) {
      saver = fn;
    },
    get saved() {
      return saver !== null;
    },
    /** Re-check the mapping (rule 1 and the limits) and keep it. */
    commit() {
      cfg = parseControls(JSON.parse(JSON.stringify(cfg)));
      saver?.(cfg);
      for (const f of listeners) f();
    },
    onChange(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    padConfig(p: PadSnapshot) {
      return ensurePad(p);
    },
    frame(keys: ReadonlySet<string>, touch: TouchState): FrameEdges {
      const p = pads.poll();
      if (p) ensurePad(p);
      const r = reader.read(cfg, keys, p, touch);
      const confirm = !!p && p.standard && (p.buttons[0] ?? 0) > 0.5;
      const edges = {
        pause: r.pause && !prev.pause,
        horn: r.horn && !prev.horn,
        look: r.look,
        confirm: confirm && !prev.confirm,
      };
      prev = { pause: r.pause, horn: r.horn, confirm };
      return edges;
    },
    read(keys: ReadonlySet<string>, touch: TouchState): Inputs {
      return reader.read(cfg, keys, pads.current, touch).inputs;
    },
    levels(keys: ReadonlySet<string>, touch: TouchState) {
      return reader.read(cfg, keys, pads.current, touch);
    },
    rumble(strong: number, weak: number, ms: number) {
      const p = pads.current;
      if (p && cfg.pads[p.model]?.rumble !== false) pads.rumble(strong, weak, ms);
    },
  };
}
export type Controls = ReturnType<typeof createControls>;
