// its opening shot and this card says how to drift and how to turbo. OK starts the 5-4-3-2-1. Phones and tablets
// never see it: their DRIFT and BOOST buttons are already on the screen.
//
// This module only draws; main.ts decides when it is due and holds the countdown until OK.
import { createOverlay } from './overlay.ts';
import { kb, ktitle } from './kartButtons.ts';

/** The player's own keys (and controller buttons, when one is in use), as main.ts reads them from the mapping. */
export type ControlsCardKeys = { drift: string; gas: string; padDrift?: string; padGas?: string };

const CSS = (id: string) => `#${id}{background:#020d1680}
#${id} .tips{display:grid;gap:10px;margin:6px 0 4px}
#${id} .tip{display:grid;grid-template-columns:44px 1fr;gap:12px;align-items:center;padding:12px 14px;border:1px solid #63d8ff55;border-radius:14px;background:#0f3650}
#${id} .tip .ic{font-size:30px;line-height:1;text-align:center}
#${id} .tip .hd{display:block;color:#ffdc62;letter-spacing:.06em;font-size:15px;margin-bottom:3px}
#${id} .tip p b{color:#ffdc62}
#${id} .tip p{margin:0;font-size:14px;line-height:1.45;color:#d8ecf7}
#${id} kbd{display:inline-block;min-width:1.6em;padding:1px 7px;margin:0 1px;border:1px solid #9fd6f0;border-bottom-width:3px;border-radius:6px;background:#06202f;color:#fff;font:700 13px/1.4 system-ui,Arial,sans-serif;text-align:center}`;

export function createControlsCard(onOk: () => void) {
  const id = 'controls-card';
  const o = createOverlay(id, 520, CSS(id));
  const key = (k: string) => `<kbd>${k}</kbd>`;
  function show(keys: ControlsCardKeys) {
    const pad = keys.padDrift && keys.padGas;
    const drift = pad ? `${key(keys.padDrift!)} on your controller, or ${key(keys.drift)}` : key(keys.drift);
    const gas = pad ? `${key(keys.padGas!)} (or ${key(keys.gas)})` : key(keys.gas);
    o.show(`${ktitle('Two tricks before you go', id + '-title')}
   <div class="tips">
    <div class="tip"><span class="ic" aria-hidden="true">💨</span><div><b class="hd">DRIFT BOOST</b><p>Hold ${drift} while you steer through a corner. Keep holding until the sparks show, then let go for a burst of speed.</p></div></div>
    <div class="tip"><span class="ic" aria-hidden="true">🔥</span><div><b class="hd">TURBO</b><p>When <b>BOOST READY</b> shows, double-tap ${gas} for a turbo.</p></div></div>
   </div>
   <div class="actions">${kb("OK, let's race", { id: 'cc-ok', look: 'gold', size: 'lg', icon: 'check' })}</div>`);
    o.on('#cc-ok', ok);
    o.setOpen(true);
    requestAnimationFrame(() => o.card.querySelector<HTMLElement>('#cc-ok')?.focus());
  }
  function ok() {
    if (!o.open) return;
    o.setOpen(false);
    onOk();
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (!o.open || e.repeat || e.key !== 'Enter') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      ok();
    },
    true,
  );
  return {
    show,
    /** OK, from a controller's A (main.ts reads the pad). */
    ok,
    /** Put away without starting anything (the race it was for was left). */
    hide() {
      o.setOpen(false);
    },
    get isOpen() {
      return o.open;
    },
  };
}
