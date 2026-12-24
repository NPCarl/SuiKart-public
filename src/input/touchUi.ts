// On-screen touch controls: the buttons, the thumb slider's guide, tilt, and the TOUCH CONTROLS panel.
// Shown on touch devices only, hidden once a game controller is used (and back on the next touch).
// The logic (what a finger does) is in touch.ts; this file is the page around it. See
import './touchUi.css';
import {
  TouchDriver,
  computeLayout,
  parseTouchSettings,
  visibleButtons,
  wheelAngle,
  tiltSteer,
  TOUCH_SETTINGS_KEY,
  BUTTON_LABELS,
  BUTTON_IDS,
  Buzzer,
  buttonDims,
  canPlace,
  editedLayout,
  safeArea,
  SCALE_LIMITS,
  isUprightPhone,
  uprightLift,
  type Buzz,
  type ButtonId,
  type Control,
  type FreeLayout,
  type Rect,
  type TouchSettings,
  type View,
  type SteerStyle,
  type SizePreset,
} from './touch.ts';
import type { TouchState } from './bindings.ts';
import { kb, ktitle } from '../ui/kartButtons.ts';
import { loadScreenMode, storeScreenMode, sidewaysOffered } from '../sideways/screenMode.ts';
import { hostHandle, effectiveScreenAngle } from '../sideways/framed.ts';
import { readSafeAreaInsets } from '../safeArea.ts';

type OrientationPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };
export type TouchUiHost = {
  /** Is a race on screen and being driven (not menus, not results)? */
  racing(): boolean;
  /** Settings changed: refresh the help text. */
  onSettings?(): void;
  /**
   * The signed-in wallet's button layout (null for a guest, or the standard places). A phone held upright keeps
   * its own (`upright`): places chosen for a wide screen make no sense on a tall one, and the other way round.
   */
  layout(upright: boolean): FreeLayout | null;
  /** Keep a layout on the wallet's profile. Only called when canSaveLayout() is true. */
  saveLayout(f: FreeLayout | null, upright: boolean): void;
  canSaveLayout(): boolean;
  /** Called before the buttons measure what they must not cover (the race dashboard lays itself out). */
  beforeMeasure?(): void;
};

const STEER_TEXT: Record<SteerStyle, string> = {
  slider:
    'Put your left thumb down anywhere on the left side and slide it sideways. A little slide is a little steering.',
  arrows: 'Two arrow buttons: full left or full right, like the keyboard.',
  tilt: 'Turn the device like a steering wheel. Straight is however you hold it when the race starts.',
};

function loadSettings(): TouchSettings {
  try {
    return parseTouchSettings(JSON.parse(localStorage.getItem(TOUCH_SETTINGS_KEY) ?? 'null'));
  } catch {
    return parseTouchSettings(null);
  }
}
function storeSettings(s: TouchSettings) {
  try {
    localStorage.setItem(TOUCH_SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* private mode: lasts this visit */
  }
}

export function createTouchUi(host: TouchUiHost) {
  let settings = loadSettings();
  const driver = new TouchDriver(settings);
  const coarse = matchMedia('(pointer: coarse)');
  let active = coarse.matches || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches);
  const setActive = (on: boolean) => {
    active = on;
    document.body.classList.toggle('touch-ui', on);
    if (!on) driver.releaseAll();
  };
  setActive(active);
  // A real touch anywhere turns the touch controls on (a touch laptop, or back after a controller).
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch' && !active) {
        setActive(true);
        relayout();
      }
    },
    { capture: true, passive: true },
  );

  // ---------------------------------------------------------------- the overlay
  const root = document.getElementById('touch') ?? document.createElement('div');
  root.id = 'touch';
  root.replaceChildren();
  if (!root.parentElement) document.getElementById('app')!.appendChild(root);
  const guide = document.createElement('div');
  guide.className = 'slider-guide';
  guide.hidden = true;
  guide.innerHTML = '<i class="sg-track"></i><i class="sg-centre"></i><i class="sg-knob"></i>';
  const hint = document.createElement('div');
  hint.className = 'slider-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.textContent = '◀ SLIDE TO STEER ▶';
  root.append(hint, guide);
  const buttons = {} as Record<ButtonId, HTMLElement>;
  for (const id of BUTTON_IDS) {
    const b = document.createElement('div');
    b.className = 'tbtn tbtn-' + id;
    b.dataset.id = id;
    b.setAttribute('aria-hidden', 'true');
    b.innerHTML = `<span>${BUTTON_LABELS[id]}</span>`;
    root.appendChild(b);
    buttons[id] = b;
  }
  let rects: Partial<Record<ButtonId, Rect>> = {};
  let view: View = { w: innerWidth, h: innerHeight, insets: { t: 0, r: 0, b: 0, l: 0 } };
  /** What buttons may not cover: the dashboard's three parts, the minimap, the item slot, pause and sound buttons. */
  const KEEP_OUT: [string, string][] = [
    ['#dash .dash-l', 'HUD'],
    ['#dash .dash-mid', 'HUD'],
    ['#dash .dash-r', 'HUD'],
    ['#minimap', 'MAP'],
    ['#item-slot', 'ITEM'],
    ['#pause-btn', 'PAUSE'],
    ['#look-btn', 'LOOK'],
    ['#audio-ui', 'SOUND'],
  ];
  function keepOuts(): { r: Rect; label: string }[] {
    // The dashboard moves with the kind of device (top on touch): make sure it is where it will be.
    host.beforeMeasure?.();
    // Some of these are hidden in the menus: lay them out (invisibly) just long enough to measure.
    const menu = document.body.classList.contains('in-menu');
    if (menu) document.body.classList.add('touch-measure');
    const out: { r: Rect; label: string }[] = [];
    for (const [sel, label] of KEEP_OUT) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0)
        out.push({ r: { x: b.x - 4, y: b.y - 4, w: b.width + 8, h: b.height + 8 }, label });
    }
    if (menu) document.body.classList.remove('touch-measure');
    return out;
  }
  function relayout() {
    view = { w: innerWidth, h: innerHeight, insets: readSafeAreaInsets() };
    driver.resize(view.w, view.h);
    rects = computeLayout(
      view,
      settings,
      host.canSaveLayout() ? host.layout(isUprightPhone(view)) : null,
      keepOuts().map((k) => k.r),
    );
    document.body.classList.toggle('touch-left', settings.leftHanded);
    root.dataset.steer = settings.steer;
    for (const id of BUTTON_IDS) {
      const r = rects[id],
        b = buttons[id];
      b.hidden = !r;
      if (r) b.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    }
    // The slider hint sits where the steering thumb rests.
    const z = Math.round(driver.fullLockPx * 2.6);
    const hb = view.insets.b + 18 + uprightLift(view),
      hw = Math.min(z, view.w * 0.5 - view.insets.l - 26);
    hint.style.cssText = settings.leftHanded
      ? `right:${view.insets.r + 18}px;bottom:${hb}px;width:${hw}px`
      : `left:${view.insets.l + 18}px;bottom:${hb}px;width:${hw}px`;
  }
  relayout();
  addEventListener('resize', relayout);
  screen.orientation?.addEventListener?.('change', () => setTimeout(relayout, 60));

  /** Which control a finger landing at (x,y) belongs to. Buttons first, then the steering zone. */
  function hit(x: number, y: number): { c: Control; split: number } | null {
    let best: ButtonId | null = null,
      bestD = 1e9;
    const slop = 8;
    for (const id of visibleButtons(settings)) {
      const r = rects[id];
      if (!r) continue;
      if (x < r.x - slop || x > r.x + r.w + slop || y < r.y - slop || y > r.y + r.h + slop) continue;
      const d = Math.hypot(x - (r.x + r.w / 2), y - (r.y + r.h / 2));
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    if (best === 'left' || best === 'right') return { c: 'arrows', split: 0 };
    if (best) return { c: best as Control, split: 0 };
    if (settings.steer === 'slider') {
      const inZone = settings.leftHanded ? x > view.w * 0.5 : x < view.w * 0.5;
      if (inZone) return { c: 'slider', split: 0 };
    }
    return null;
  }
  const owned = new Set<number>();
  let guideY = 0;
  root.addEventListener('pointerdown', (e) => {
    if (!host.racing()) return;
    const h = hit(e.clientX, e.clientY);
    if (!h) return;
    e.preventDefault();
    try {
      root.setPointerCapture(e.pointerId);
    } catch {
      /* already gone */
    }
    owned.add(e.pointerId);
    // Arrows: which side of the gap between the two arrows the finger is on decides the direction.
    let split = h.split;
    if (h.c === 'arrows') {
      const l = rects.left!,
        r = rects.right!;
      split = (l.x + l.w + r.x) / 2;
    }
    if (h.c === 'slider') guideY = e.clientY;
    driver.down(e.pointerId, h.c, e.clientX, split);
  });
  root.addEventListener('pointermove', (e) => {
    if (owned.has(e.pointerId)) driver.move(e.pointerId, e.clientX);
  });
  const lift = (e: PointerEvent) => {
    if (owned.delete(e.pointerId)) driver.up(e.pointerId);
  };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) root.addEventListener(t, lift);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  // Browser gestures off during a race: pinch zoom (iOS), long-press menus, text selection.
  document.addEventListener('gesturestart', (e) => {
    if (host.racing()) e.preventDefault();
  });
  document.addEventListener('contextmenu', (e) => {
    if (host.racing() && (e.target as HTMLElement)?.closest?.('#touch,#item-slot,canvas')) e.preventDefault();
  });
  document.addEventListener('selectstart', (e) => {
    if (host.racing()) e.preventDefault();
  });
  document.addEventListener(
    'touchmove',
    (e) => {
      if (host.racing() && (e.target as HTMLElement)?.closest?.('#touch,#item-slot,canvas,#pause-btn,#look-btn'))
        e.preventDefault();
    },
    { passive: false },
  );
  const releaseAll = () => {
    owned.clear();
    driver.releaseAll();
  };
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });

  // ---------------------------------------------------------------- tilt
  let tiltZero: number | null = null,
    tiltOn = false;
  // In the turned frame of sideways play the browser still reports an upright screen: ask which way it was turned.
  const screenAngle = effectiveScreenAngle;
  function onOrientation(e: DeviceOrientationEvent) {
    if (settings.steer !== 'tilt' || e.beta === null || e.gamma === null) return;
    const a = wheelAngle(e.beta, e.gamma, screenAngle());
    if (a === null) return;
    if (tiltZero === null) tiltZero = a;
    driver.setTilt(tiltSteer(a, tiltZero));
  }
  function listenTilt(on: boolean) {
    if (on === tiltOn) return;
    tiltOn = on;
    if (on) addEventListener('deviceorientation', onOrientation);
    else {
      removeEventListener('deviceorientation', onOrientation);
      driver.setTilt(0);
    }
  }
  const tiltSupported = 'DeviceOrientationEvent' in window;
  // Haptics: Android browsers; iPhone Safari has no vibration, so the switch is not even shown there.
  const canBuzz = typeof navigator.vibrate === 'function';
  const buzzer = new Buzzer(canBuzz ? (p) => navigator.vibrate(p) : null, settings.haptics);
  /** iPhone asks once, from a tap. Returns false if refused. */
  async function askTilt(): Promise<boolean> {
    const O = (window as unknown as { DeviceOrientationEvent?: OrientationPermission }).DeviceOrientationEvent;
    if (!O?.requestPermission) return true;
    try {
      return (await O.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }
  listenTilt(settings.steer === 'tilt');

  // ---------------------------------------------------------------- settings
  function apply(next: TouchSettings) {
    settings = next;
    driver.settings = next;
    storeSettings(next);
    releaseAll();
    buzzer.enabled = next.haptics;
    listenTilt(next.steer === 'tilt');
    relayout();
    host.onSettings?.();
  }

  // ---------------------------------------------------------------- the TOUCH CONTROLS panel
  const panel = document.createElement('div');
  panel.id = 'touch-panel';
  panel.hidden = true;
  panel.innerHTML = '<div class="card" role="dialog" aria-modal="true" aria-labelledby="tp-title"></div>';
  document.body.appendChild(panel);
  const card = panel.querySelector('.card') as HTMLElement;
  let panelMsg = '',
    onPanelClose: (() => void) | null = null;
  // The game's glass pills (src/ui/kartButtons.ts): gold for the choice that is on.
  const opt = (group: string, value: string, label: string, on: boolean) =>
    kb(label, {
      size: 'sm',
      look: on ? 'gold' : undefined,
      cls: on ? 'on' : '',
      attrs: `data-${group}="${value}" aria-pressed="${on}"`,
    });
  function renderPanel() {
    const s = settings;
    // phone held sideways (src/sideways/screenMode.ts). Switching reloads the game, so not in the middle of a race.
    const fh = hostHandle(),
      midRace = !document.body.classList.contains('in-menu');
    const screenRow = sidewaysOffered(innerWidth, innerHeight, active, !!fh)
      ? `<div class="tp-row"><b>SCREEN</b><div class="tp-opts">${opt('screen', 'upright', 'UPRIGHT', !fh)}${opt('screen', 'sideways', 'SIDEWAYS', !!fh)}${fh ? kb('Flip', { size: 'sm', id: 'tp-flip', icon: 'refresh', look: 'quiet' }) : ''}</div></div>
   <p class="tp-sub">${fh ? 'The game is drawn turned, for a phone held sideways. FLIP turns it the other way round. UPRIGHT plays it tall instead.' : 'SIDEWAYS draws the game turned: turn the phone for the wide view.'} ${midRace ? 'To switch, finish or quit the race first.' : 'Switching reloads the game.'}</p>`
      : '';
    card.innerHTML = `${ktitle('Touch controls', 'tp-title')}${screenRow}
   <div class="tp-row"><b>STEERING</b><div class="tp-opts">${opt('steer', 'slider', 'SLIDER', s.steer === 'slider')}${opt('steer', 'arrows', 'ARROWS', s.steer === 'arrows')}${tiltSupported ? opt('steer', 'tilt', 'TILT', s.steer === 'tilt') : ''}</div></div>
   <p class="tp-sub">${STEER_TEXT[s.steer]}</p>
   <div class="tp-row"><b>GAS</b><div class="tp-opts">${opt('gas', 'auto', 'AUTO', s.autoGas)}${opt('gas', 'pedal', 'PEDAL', !s.autoGas)}</div></div>
   <p class="tp-sub">${s.autoGas ? 'The kart drives itself forward. Hold BRAKE to slow down or reverse.' : 'Hold the GAS pedal to drive, like before.'} Tap <b>BOOST</b> when it lights up for a turbo.</p>
   <div class="tp-row"><b>BUTTON SIZE</b><div class="tp-opts">${(['s', 'm', 'l'] as SizePreset[]).map((z) => opt('size', z, z.toUpperCase(), s.size === z)).join('')}</div></div>
   <div class="tp-row"><b>HANDS</b><div class="tp-opts">${opt('hand', 'right', 'STEER LEFT', !s.leftHanded)}${opt('hand', 'left', 'STEER RIGHT', s.leftHanded)}</div></div>
   ${canBuzz ? `<div class="tp-row"><b>BUZZ</b><div class="tp-opts">${opt('buzz', 'on', 'ON', s.haptics)}${opt('buzz', 'off', 'OFF', !s.haptics)}</div></div>` : ''}
   <div class="tp-row"><b>LAYOUT</b><div class="tp-opts">${host.canSaveLayout() ? kb('Move buttons', { size: 'sm', id: 'tp-move', icon: 'touch' }) : kb('Move buttons', { size: 'sm', icon: 'touch', attrs: 'disabled' })}</div></div>
   <p class="tp-sub">${host.canSaveLayout() ? 'Drag the buttons where your thumbs want them. Saved with your profile.' : 'Sign in with a wallet to move the buttons. Size and hands work for everyone.'}</p>
   <p class="tp-msg" role="status">${panelMsg}</p>
   <div class="tp-actions">${kb('Done', { id: 'tp-done', look: 'gold', icon: 'check' })}</div>`;
  }
  card.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    if (b.id === 'tp-done') {
      closePanel();
      return;
    }
    panelMsg = '';
    if (b.id === 'tp-flip') {
      const fh = hostHandle();
      fh?.setTurn(fh.turn() === 'left' ? 'right' : 'left');
      return;
    }
    if (b.dataset.screen) {
      const fh = hostHandle(),
        want = b.dataset.screen === 'sideways';
      if (want === !!fh) return;
      if (!document.body.classList.contains('in-menu')) {
        panelMsg = 'Finish or quit the race first: switching reloads the game.';
        renderPanel();
        return;
      }
      if (want) {
        storeScreenMode({ ...loadScreenMode(), sideways: true });
        location.reload();
      } else fh!.leave();
      return;
    }
    if (b.dataset.steer) {
      const want = b.dataset.steer as SteerStyle;
      if (want === 'tilt' && !(await askTilt())) {
        panelMsg =
          'Motion access was refused, so tilt cannot steer. Allow motion for this site in the browser settings to use it.';
        renderPanel();
        return;
      }
      apply({ ...settings, steer: want });
    }
    if (b.dataset.gas) apply({ ...settings, autoGas: b.dataset.gas === 'auto' });
    if (b.dataset.size) apply({ ...settings, size: b.dataset.size as SizePreset });
    if (b.dataset.hand) apply({ ...settings, leftHanded: b.dataset.hand === 'left' });
    if (b.dataset.buzz) {
      apply({ ...settings, haptics: b.dataset.buzz === 'on' });
      buzzer.buzz('boost', performance.now());
    }
    if (b.id === 'tp-move' && host.canSaveLayout()) {
      panel.hidden = true;
      openEditor();
      return;
    }
    renderPanel();
  });
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closePanel();
    }
  });
  function openPanel(onClose?: () => void) {
    onPanelClose = onClose ?? null;
    panelMsg = '';
    renderPanel();
    panel.hidden = false;
    (card.querySelector('#tp-done') as HTMLElement | null)?.focus();
  }
  function closePanel() {
    panel.hidden = true;
    const f = onPanelClose;
    onPanelClose = null;
    f?.();
  }

  // ---------------------------------------------------------------- the layout editor (signed-in wallets)
  const editor = document.createElement('div');
  editor.id = 'touch-editor';
  editor.hidden = true;
  document.body.appendChild(editor);
  let ed: {
    rects: Partial<Record<ButtonId, Rect>>;
    scales: Partial<Record<ButtonId, number>>;
    keep: { r: Rect; label: string }[];
    sel: ButtonId | null;
    drag: Map<number, { x: number; y: number }>;
    start: { rect: Rect; scale: number; dist: number; x: number; y: number } | null;
  } | null = null;
  function openEditor() {
    relayout();
    const free = host.layout(isUprightPhone(view));
    ed = { rects: { ...rects }, scales: {}, keep: keepOuts(), sel: null, drag: new Map(), start: null };
    for (const id of visibleButtons(settings)) {
      const sid = settings.leftHanded ? (id === 'left' ? 'right' : id === 'right' ? 'left' : id) : id;
      ed.scales[id] = free?.[sid]?.scale ?? 1;
    }
    editor.hidden = false;
    renderEditor();
  }
  function closeEditor(save: boolean) {
    if (!ed) return;
    if (save && host.canSaveLayout()) {
      const up = isUprightPhone(view);
      host.saveLayout(editedLayout(ed.rects, ed.scales, view, settings, host.layout(up)), up);
    }
    ed = null;
    editor.hidden = true;
    relayout();
    panel.hidden = false;
    renderPanel();
  }
  /** The editor's bar sits at the top, and moves to the bottom when the button being worked on is up there. */
  let barLow = false;
  function placeBar(y: number) {
    const low = y < view.h * 0.5;
    if (low !== barLow) {
      barLow = low;
      editor.querySelector('.te-bar')?.classList.toggle('low', low);
    }
  }
  function renderEditor() {
    if (!ed) return;
    const a = safeArea(view);
    const btn = (id: ButtonId) => {
      const r = ed!.rects[id]!;
      return `<div class="tbtn tbtn-${id}${ed!.sel === id ? ' sel' : ''}" data-ed="${id}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"><span>${BUTTON_LABELS[id]}</span></div>`;
    };
    const sel = ed.sel,
      scale = sel ? (ed.scales[sel] ?? 1) : 1;
    // The bar goes where it covers fewest buttons (top or bottom); on a tie, away from the picked one.
    {
      const bw = Math.min(480, Math.max(300, view.w - 330)),
        bx = (view.w - bw) / 2,
        bh = 110;
      const cover = (top: number) =>
        visibleButtons(settings).filter((id) => {
          const r = ed!.rects[id];
          return r && r.x < bx + bw && bx < r.x + r.w && r.y < top + bh && top < r.y + r.h;
        }).length;
      const up = cover(a.y + 6),
        down = cover(view.h - (view.h - a.y - a.h + 6) - bh);
      barLow =
        up !== down ? down < up : !!(sel && ed.rects[sel] && ed.rects[sel]!.y + ed.rects[sel]!.h / 2 < view.h * 0.5);
    }
    editor.innerHTML = `<div class="te-safe" style="left:${a.x}px;top:${a.y}px;width:${a.w}px;height:${a.h}px"></div>
   ${ed.keep.map((k) => `<div class="te-keep" style="left:${k.r.x}px;top:${k.r.y}px;width:${k.r.w}px;height:${k.r.h}px">${k.label}</div>`).join('')}
   <div id="touch-ed-buttons">${visibleButtons(settings).map(btn).join('')}</div>
   <div class="te-bar${barLow ? ' low' : ''}" style="--top:${a.y + 6}px;--bottom:${view.h - a.y - a.h + 6}px">
    <p>${sel ? `<b>${BUTTON_LABELS[sel]}</b> size <input type="range" id="te-size" min="${SCALE_LIMITS[0] * 100}" max="${SCALE_LIMITS[1] * 100}" step="5" value="${Math.round(scale * 100)}" aria-label="Button size">` : 'Drag a button. Pinch it, or pick it and use the size bar, to resize.'}</p>
    <div class="te-actions">${kb(settings.leftHanded ? 'Steer left' : 'Steer right', { size: 'sm', attrs: 'data-te="mirror"' })}${kb('Reset', { size: 'sm', attrs: 'data-te="reset"' })}${kb('Cancel', { size: 'sm', look: 'quiet', attrs: 'data-te="cancel"' })}${kb('Save', { size: 'sm', look: 'gold', attrs: 'data-te="save"' })}</div>
   </div>`;
  }
  /** Try to put button `id` at rect `r`: refused (and flashed) if it would leave the screen or cover something. */
  function tryPlace(id: ButtonId, r: Rect): boolean {
    if (!ed) return false;
    const ok = canPlace(
      id,
      r,
      ed.rects,
      ed.keep.map((k) => k.r),
      view,
    );
    const el = editor.querySelector<HTMLElement>(`[data-ed="${id}"]`);
    if (ok) {
      ed.rects[id] = r;
      if (el) el.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    }
    el?.classList.toggle('blocked', !ok);
    return ok;
  }
  /** Resize the picked button around its centre; if the full size does not fit, as close to it as fits. */
  function resizeSel(scale: number) {
    if (!ed?.sel) return;
    const id = ed.sel,
      old = ed.rects[id]!,
      cur = ed.scales[id] ?? 1,
      want = Math.min(SCALE_LIMITS[1], Math.max(SCALE_LIMITS[0], scale));
    const rectAt = (sc: number) => {
      const d = buttonDims(id, view, settings.size, sc),
        a = safeArea(view);
      const r = { x: old.x + old.w / 2 - d.w / 2, y: old.y + old.h / 2 - d.h / 2, ...d };
      r.x = Math.min(a.x + a.w - r.w, Math.max(a.x, r.x));
      r.y = Math.min(a.y + a.h - r.h, Math.max(a.y, r.y));
      return r;
    };
    const fits = (sc: number) =>
      canPlace(
        id,
        rectAt(sc),
        ed!.rects,
        ed!.keep.map((k) => k.r),
        view,
      );
    let sc = want;
    if (!fits(want)) {
      let lo = cur,
        hi = want;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      sc = lo;
    }
    if (sc !== cur && tryPlace(id, rectAt(sc))) ed.scales[id] = sc;
    else editor.querySelector(`[data-ed="${id}"]`)?.classList.toggle('blocked', sc !== want);
  }
  editor.addEventListener('pointerdown', (e) => {
    if (!ed) return;
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-ed]');
    if (t) {
      e.preventDefault();
      const id = t.dataset.ed as ButtonId;
      placeBar(e.clientY);
      if (ed.sel !== id) {
        ed.sel = id;
        renderEditor();
      }
      editor.classList.add('dragging');
      try {
        editor.setPointerCapture(e.pointerId);
      } catch {
        /* gone */
      }
      ed.drag.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const r = ed.rects[id]!;
      const pts = [...ed.drag.values()];
      ed.start = {
        rect: { ...r },
        scale: ed.scales[id] ?? 1,
        dist: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0,
        x: e.clientX,
        y: e.clientY,
      };
    } else if (ed.sel && ed.drag.size === 1 && !(e.target as HTMLElement).closest('.te-bar')) {
      // A second finger anywhere while one holds a button: pinch to resize it.
      try {
        editor.setPointerCapture(e.pointerId);
      } catch {
        /* gone */
      }
      ed.drag.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts = [...ed.drag.values()];
      ed.start = {
        rect: { ...ed.rects[ed.sel]! },
        scale: ed.scales[ed.sel] ?? 1,
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        x: pts[0].x,
        y: pts[0].y,
      };
    }
  });
  editor.addEventListener('pointermove', (e) => {
    if (!ed?.sel || !ed.start || !ed.drag.has(e.pointerId)) return;
    ed.drag.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ed.drag.values()];
    if (pts.length >= 2 && ed.start.dist > 0) {
      resizeSel((ed.start.scale * Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)) / ed.start.dist);
      return;
    }
    const r = ed.start.rect,
      a = safeArea(view);
    const nx = Math.min(a.x + a.w - r.w, Math.max(a.x, r.x + e.clientX - ed.start.x)),
      ny = Math.min(a.y + a.h - r.h, Math.max(a.y, r.y + e.clientY - ed.start.y));
    tryPlace(ed.sel, { ...r, x: nx, y: ny });
  });
  const edLift = (e: PointerEvent) => {
    if (!ed || !ed.drag.delete(e.pointerId)) return;
    if (!ed.drag.size) editor.classList.remove('dragging');
    editor.querySelectorAll('.blocked').forEach((x) => x.classList.remove('blocked'));
    // What is left down starts a fresh drag from where things are now.
    const p = [...ed.drag.values()][0];
    ed.start =
      p && ed.sel ? { rect: { ...ed.rects[ed.sel]! }, scale: ed.scales[ed.sel] ?? 1, dist: 0, x: p.x, y: p.y } : null;
    if (!ed.drag.size) renderEditor();
  };
  for (const t of ['pointerup', 'pointercancel'] as const) editor.addEventListener(t, edLift);
  editor.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'te-size') resizeSel(Number(t.value) / 100);
  });
  editor.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-te]');
    if (!b || !ed) return;
    const k = b.dataset.te;
    if (k === 'save') closeEditor(true);
    else if (k === 'cancel') closeEditor(false);
    else if (k === 'reset') {
      // Back to the standard places (saved when SAVE is pressed).
      const keep = ed.keep;
      const def = computeLayout(
        view,
        settings,
        null,
        keep.map((x) => x.r),
      );
      ed.rects = { ...def };
      ed.scales = {};
      ed.sel = null;
      renderEditor();
    } else if (k === 'mirror') {
      // One tap: the whole layout flips sides, and so do the steering thumb and the item slot.
      const cur = editedLayout(ed.rects, ed.scales, view, settings, null);
      apply({ ...settings, leftHanded: !settings.leftHanded });
      const keep = keepOuts();
      const shown = computeLayout(
        view,
        settings,
        cur,
        keep.map((x) => x.r),
      );
      const scales: Partial<Record<ButtonId, number>> = {};
      for (const id of visibleButtons(settings)) {
        const sid = settings.leftHanded ? (id === 'left' ? 'right' : id === 'right' ? 'left' : id) : id;
        scales[id] = cur[sid]?.scale ?? 1;
      }
      ed = { ...ed, rects: shown, scales, keep, sel: null };
      renderEditor();
    }
  });
  editor.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------------------------------------------------------------- per-frame visuals
  let shownReady: boolean | null = null;
  function frame(o: { boostReady: boolean }) {
    if (!active) return;
    for (const id of ['brake', 'drift', 'gas', 'boost'] as const) {
      const on = id === 'boost' ? driver.pulsing : driver.held(id);
      buttons[id].classList.toggle('held', on);
    }
    const st = settings.steer === 'arrows' ? driver.steer() : 0;
    buttons.left.classList.toggle('held', st < 0);
    buttons.right.classList.toggle('held', st > 0);
    if (o.boostReady !== shownReady) {
      shownReady = o.boostReady;
      buttons.boost.classList.toggle('ready', o.boostReady);
    }
    const g = settings.steer === 'slider' ? driver.sliderGuide() : null;
    guide.hidden = !g;
    if (g) {
      const L = driver.fullLockPx,
        steer = driver.steer();
      guide.style.cssText = `left:${g.anchor - L}px;width:${2 * L}px;top:${guideY - 24}px`;
      (guide.lastElementChild as HTMLElement).style.transform = `translateX(${(steer * L).toFixed(1)}px)`;
    }
    hint.classList.toggle('used', !!g);
  }

  return {
    get active() {
      return active;
    },
    get settings() {
      return settings;
    },
    /** A game controller was used: hide the touch controls until the next touch. */
    padUsed() {
      if (active) {
        setActive(false);
      }
    },
    /** The TouchState for one sim tick (advance = true once per tick). The item slot is added by main.ts. */
    state(advance: boolean): TouchState {
      return active
        ? driver.state(advance)
        : { left: false, right: false, throttle: false, brake: false, drift: false, item: false };
    },
    /** A race starts: let go of everything, forget the auto-gas history, re-centre tilt, lay out again. */
    raceStart() {
      releaseAll();
      driver.reset();
      tiltZero = null;
      relayout();
    },
    /** From START RACE (a tap): iPhone needs its motion permission asked from a tap. */
    async prepare() {
      if (settings.steer === 'tilt' && !(await askTilt())) apply({ ...settings, steer: 'slider' });
    },
    releaseAll,
    frame,
    openPanel,
    closePanel,
    get panelOpen() {
      return !panel.hidden || !editor.hidden;
    },
    /** A buzz on Android (iPhone has none), if the player left BUZZ on and the touch controls are in use. */
    buzz(kind: Buzz) {
      if (active) buzzer.buzz(kind, performance.now());
    },
    /** One line for the help card and the line under START RACE. */
    helpLine(): string {
      const s = settings;
      const steer =
        s.steer === 'slider' ? 'slide your left thumb to steer' : s.steer === 'arrows' ? '◀ ▶ steer' : 'tilt to steer';
      const gas = s.autoGas ? 'the kart drives itself, hold BRAKE to slow' : 'hold GAS to drive';
      return `${steer}; ${gas}; hold DRIFT to charge, let go to boost; tap BOOST when it lights; tap the item icon (hold for its second form)`;
    },
    relayout,
    /** For test scripts: the button rects and the keep-out areas last used. */
    debugLayout() {
      return {
        rects,
        keep: keepOuts(),
        view,
        settings,
        free: host.canSaveLayout() ? host.layout(isUprightPhone(view)) : null,
      };
    },
  };
}
