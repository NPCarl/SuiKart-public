// The Controls panel: map the keyboard and any game controller, tune the stick, test it live.
// 2026-11-22). Mapping is for signed-in wallets, saved with the profile; never mid-race online.
import {
  ACTIONS,
  ACTION_LABELS,
  KEYBOARD_ACTIONS,
  RESERVED_KEYS,
  TUNING_LIMITS,
  assign,
  bindingText,
  defaultKeyboard,
  defaultPad,
  keyLabel,
  padName,
  sourceLabel,
  type Action,
  type PadTuning,
  type Source,
  type TouchState,
} from './bindings.ts';
import { PadCapture } from './gamepad.ts';
import type { Controls } from './controls.ts';
import { esc } from '../ui/html.ts';

const CSS = `#controls-panel{position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:#020d16d9;padding:12px;color:#d8ecf7}
#controls-panel[hidden]{display:none}
#controls-panel .card{width:min(96vw,620px);max-height:94vh;overflow:auto;background:#0b2a3ef7;border:2px solid #63d8ff;border-radius:20px;padding:18px 20px;box-shadow:0 10px 40px #000a}
#controls-panel h2{margin:0 0 10px;color:#ffdc62;letter-spacing:.08em;text-align:center;font-size:22px}
#controls-panel .tabs{display:flex;gap:8px;margin-bottom:10px}
#controls-panel .tabs button{flex:1;margin:0;min-height:38px;font-size:13px;background:#0f3650;border:1px solid #63d8ff55;color:#bfe9ff}
#controls-panel .tabs button.on{background:#1f6f95;color:#fff;border-color:#63d8ff}
#controls-panel .row{display:grid;grid-template-columns:8.5em 1fr auto;align-items:center;gap:8px;padding:7px 10px;margin:0 0 6px;border:1px solid #63d8ff40;border-radius:12px;background:#0f3650}
#controls-panel .row.capturing{border-color:#ffdc62;background:#2b3f22}
#controls-panel .row b{color:#fff;font-size:14px}
#controls-panel .row span{font-size:13px;color:#bfe9ff;overflow-wrap:anywhere}
#controls-panel .row .btns{display:flex;gap:4px;justify-content:flex-end;min-width:12.5em}
#controls-panel .row button,#controls-panel .small{margin:0;min-height:30px;padding:4px 10px;font-size:12px;width:auto}
#controls-panel .ghost{background:none;border:1px solid #63d8ff80;color:#bfe9ff}
#controls-panel .sub{margin:4px 0 10px;text-align:center;font-size:13px;color:#9fc6da;line-height:1.45}
#controls-panel .msg{min-height:1.3em;margin:6px 0;text-align:center;font-size:13px;color:#ffdc62}
#controls-panel .tune{display:grid;grid-template-columns:auto 1fr 3.5em;gap:6px 10px;align-items:center;font-size:13px;margin:10px 0}
#controls-panel .tune input[type=range]{width:100%}
#controls-panel .meter{position:relative;height:10px;border-radius:5px;background:#163f58;overflow:hidden}
#controls-panel .meter i{position:absolute;top:0;bottom:0;background:#63d8ff}
#controls-panel .meters{display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;font-size:12px;margin:8px 0}
#controls-panel .actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
#controls-panel .actions button{flex:1 1 auto;margin:0;min-height:40px;width:auto}
@media (max-width:520px){#controls-panel .row{grid-template-columns:1fr auto}#controls-panel .row .btns{min-width:0}#controls-panel .row span{grid-column:1/-1;order:3}}`;

type Mode = 'keyboard' | 'pad';
type Capture = { action: Action; slot?: number; wizard: boolean; pad?: PadCapture };

export function createControlsPanel(
  controls: Controls,
  io: { keys: ReadonlySet<string>; touch: TouchState; onClose?: () => void },
) {
  const root = document.createElement('div');
  root.id = 'controls-panel';
  root.hidden = true;
  root.innerHTML = '<div class="card" role="dialog" aria-modal="true" aria-labelledby="cp-title"></div>';
  document.body.appendChild(root);
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const card = root.querySelector('.card') as HTMLElement;
  let mode: Mode = 'keyboard',
    capture: Capture | null = null,
    msg = '',
    raf = 0;

  const pad = () => controls.pads.current;
  const padCfg = () => {
    const p = pad();
    return p ? controls.padConfig(p) : null;
  };
  const actionsFor = (m: Mode) => (m === 'keyboard' ? KEYBOARD_ACTIONS : ACTIONS);

  function render() {
    const p = pad(),
      pc = padCfg(),
      std = !!p?.standard;
    const b = mode === 'keyboard' ? controls.config.keyboard : pc?.bindings;
    const rows = b
      ? actionsFor(mode)
          .map((a) => {
            const cap = capture?.action === a;
            return `<div class="row${cap ? ' capturing' : ''}"><b>${ACTION_LABELS[a]}</b>
    <span>${cap ? (mode === 'keyboard' ? 'Press a key… (Esc cancels)' : 'Press a button or push a stick…') : esc(bindingText(b[a], std))}</span>
    <div class="btns">${
      cap
        ? `<button class="ghost" data-cancel>${capture?.wizard ? 'SKIP' : 'CANCEL'}</button>`
        : `<button data-set="${a}">CHANGE</button>${b[a].length && b[a].length < 3 ? `<button class="ghost" data-add="${a}">ADD</button>` : ''}${b[a].length ? `<button class="ghost" data-clear="${a}">CLEAR</button>` : ''}`
    }</div></div>`;
          })
          .join('')
      : '';
    const t = pc?.tuning;
    const slider = (k: keyof PadTuning, label: string, fmt: (v: number) => string) =>
      t
        ? `<label for="cp-${k}">${label}</label>
   <input id="cp-${k}" type="range" min="${TUNING_LIMITS[k][0]}" max="${TUNING_LIMITS[k][1]}" step="0.01" value="${t[k]}" data-tune="${k}"><b id="cp-${k}-v">${fmt(t[k])}</b>`
        : '';
    const pct = (v: number) => Math.round(v * 100) + '%';
    card.innerHTML = `<h2 id="cp-title">CONTROLS</h2>
   <div class="tabs" role="tablist"><button role="tab" data-mode="keyboard" class="${mode === 'keyboard' ? 'on' : ''}" aria-selected="${mode === 'keyboard'}">KEYBOARD</button>
    <button role="tab" data-mode="pad" class="${mode === 'pad' ? 'on' : ''}" aria-selected="${mode === 'pad'}">${p ? '🎮 ' + esc(padName(p.id)) : '🎮 CONTROLLER'}</button></div>
   ${mode === 'pad' && !p ? `<p class="sub">${controls.pads.supported ? 'Plug in a controller (or pair it), then <b>press any button</b> on it.<br>Joysticks, wheels and pads all work: you map them yourself.' : 'This browser does not support game controllers.'}</p>` : ''}
   ${mode === 'pad' && p && !std && !pc?.bindings.gas.length ? '<p class="sub">This controller has no standard layout. Press <b>SET UP EVERY ACTION</b> and follow along.</p>' : ''}
   ${rows}
   ${
     mode === 'pad' && p && pc
       ? `<div class="meters"><span>Steer</span><div class="meter"><i id="cp-steer"></i></div><span>Gas</span><div class="meter"><i id="cp-gas"></i></div><span>Brake</span><div class="meter"><i id="cp-brake"></i></div></div>
    <div class="tune">${slider('deadzone', 'Stick deadzone', pct)}${slider('fullLockAt', 'Full lock at', pct)}${slider('curve', 'Steering curve', (v) => (v < 0.05 ? 'Linear' : pct(v)))}${slider('trigger', 'Trigger press', pct)}
     <label for="cp-rumble">Rumble</label><input id="cp-rumble" type="checkbox" ${pc.rumble ? 'checked' : ''}><span></span></div>
    <p class="sub">Steering settings soften the stick near the centre. Nothing here steers harder than a full lock.</p>`
       : ''
   }
   <p class="msg" role="status">${esc(msg)}</p>
   <p class="sub">${controls.saved ? 'Saved to your profile.' : 'Guest: these controls last until you close the page. Sign in with a wallet to keep them.'}</p>
   <div class="actions">${b ? `<button class="ghost" id="cp-wizard">SET UP EVERY ACTION</button><button class="ghost" id="cp-reset">RESET TO DEFAULTS</button>` : ''}<button class="primary" id="cp-done">DONE</button></div>`;
    card.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(
      (x) =>
        (x.onclick = () => {
          mode = x.dataset.mode as Mode;
          capture = null;
          msg = '';
          render();
        }),
    );
    card
      .querySelectorAll<HTMLButtonElement>('[data-set]')
      .forEach((x) => (x.onclick = () => begin(x.dataset.set as Action, 0, false)));
    card
      .querySelectorAll<HTMLButtonElement>('[data-add]')
      .forEach((x) => (x.onclick = () => begin(x.dataset.add as Action, undefined, false)));
    card.querySelectorAll<HTMLButtonElement>('[data-clear]').forEach(
      (x) =>
        (x.onclick = () => {
          const bb = binds();
          if (bb) {
            bb[x.dataset.clear as Action] = [];
            controls.commit();
            msg = '';
            render();
          }
        }),
    );
    card.querySelector<HTMLButtonElement>('[data-cancel]')?.addEventListener('click', () => {
      if (capture?.wizard) next(capture.action);
      else {
        capture = null;
        render();
      }
    });
    card.querySelectorAll<HTMLInputElement>('[data-tune]').forEach(
      (x) =>
        (x.oninput = () => {
          const pcc = padCfg();
          if (!pcc) return;
          const k = x.dataset.tune as keyof PadTuning;
          pcc.tuning[k] = Number(x.value);
          const v = card.querySelector('#cp-' + k + '-v');
          if (v)
            v.textContent = k === 'curve' && pcc.tuning[k] < 0.05 ? 'Linear' : Math.round(pcc.tuning[k] * 100) + '%';
        }),
    );
    card.querySelectorAll<HTMLInputElement>('[data-tune]').forEach((x) => (x.onchange = () => controls.commit()));
    const rumble = card.querySelector<HTMLInputElement>('#cp-rumble');
    if (rumble)
      rumble.onchange = () => {
        const pcc = padCfg();
        if (pcc) {
          pcc.rumble = rumble.checked;
          controls.commit();
          if (rumble.checked) controls.rumble(0.6, 0.4, 180);
        }
      };
    card.querySelector<HTMLButtonElement>('#cp-wizard')?.addEventListener('click', () => {
      const first = actionsFor(mode)[0];
      msg = '';
      begin(first, 0, true, true);
    });
    card.querySelector<HTMLButtonElement>('#cp-reset')?.addEventListener('click', () => {
      if (mode === 'keyboard') controls.config.keyboard = defaultKeyboard();
      else {
        const p0 = pad();
        if (p0) controls.config.pads[p0.model] = defaultPad(p0.standard, padName(p0.id));
      }
      controls.commit();
      msg = 'Back to the defaults.';
      render();
    });
    card.querySelector<HTMLButtonElement>('#cp-done')!.onclick = close;
  }
  const binds = () => (mode === 'keyboard' ? controls.config.keyboard : padCfg()?.bindings);
  function begin(action: Action, slot: number | undefined, wizard: boolean, clearAll = false) {
    const p = pad();
    if (mode === 'pad' && !p) {
      msg = 'Press a button on the controller first.';
      render();
      return;
    }
    if (clearAll) {
      const bb = binds();
      if (bb) for (const a of actionsFor(mode)) bb[a] = [];
    }
    capture = {
      action,
      slot,
      wizard,
      ...(mode === 'pad' && p ? { pad: new PadCapture(p, controls.pads.restingAxes()) } : {}),
    };
    render();
  }
  function next(done: Action) {
    const list = actionsFor(mode),
      i = list.indexOf(done);
    if (capture?.wizard && i >= 0 && i < list.length - 1) {
      begin(list[i + 1], 0, true);
      return;
    }
    if (capture?.wizard) {
      msg = 'All set. Drive it with the meters below to check.';
      controls.commit();
    }
    capture = null;
    render();
  }
  function take(src: Source) {
    if (!capture) return;
    const b = binds();
    if (!b) return;
    const from = assign(b, capture.action, src, capture.slot);
    const std = !!pad()?.standard;
    msg = from ? `${sourceLabel(src, std)} moved from ${ACTION_LABELS[from]} to ${ACTION_LABELS[capture.action]}.` : '';
    controls.commit();
    next(capture.action);
  }
  // Keyboard: capture phase, so a key being mapped never also pauses or steers.
  window.addEventListener(
    'keydown',
    (e) => {
      if (root.hidden) return;
      if (capture && mode === 'keyboard') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (e.code === 'Escape') {
          if (capture.wizard) next(capture.action);
          else {
            capture = null;
            render();
          }
          return;
        }
        if (RESERVED_KEYS.includes(e.code)) {
          msg = keyLabel(e.code) + ' is kept for the game (Esc pauses, M mutes). Pick another key.';
          render();
          return;
        }
        take({ k: 'key', code: e.code });
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (capture) {
          capture = null;
          render();
        } else close();
      }
    },
    true,
  );

  function loop() {
    if (root.hidden) return;
    raf = requestAnimationFrame(loop);
    const p = pad();
    if (capture?.pad && p && mode === 'pad') {
      const src = capture.pad.check(p);
      if (src) {
        take(src);
        return;
      }
    }
    if (mode === 'pad' && p) {
      const r = controls.levels(io.keys, io.touch);
      const steer = card.querySelector<HTMLElement>('#cp-steer');
      if (steer) {
        const s = r.inputs.steer;
        steer.style.left = 50 + Math.min(0, s) * 50 + '%';
        steer.style.width = Math.abs(s) * 50 + '%';
      }
      for (const a of ['gas', 'brake'] as const) {
        const el = card.querySelector<HTMLElement>('#cp-' + a);
        if (el) {
          el.style.left = '0';
          el.style.width = Math.round(r.levels[a] * 100) + '%';
          el.style.background = (a === 'gas' ? r.inputs.throttle : r.inputs.brake) ? '#7dff8a' : '#63d8ff';
        }
      }
    }
  }
  const offPads = controls.pads.onChange(() => {
    if (!root.hidden && !capture) render();
  });
  void offPads;
  function open(start: Mode | null = null) {
    mode = start ?? (pad() ? 'pad' : 'keyboard');
    capture = null;
    msg = '';
    root.hidden = false;
    render();
    cancelAnimationFrame(raf);
    loop();
    (card.querySelector('#cp-done') as HTMLButtonElement | null)?.focus({ preventScroll: true });
    card.scrollTop = 0;
  }
  function close() {
    capture = null;
    root.hidden = true;
    cancelAnimationFrame(raf);
    io.onClose?.();
  }
  return {
    open,
    close,
    get isOpen() {
      return !root.hidden;
    },
    render: () => {
      if (!root.hidden) render();
    },
  };
}
