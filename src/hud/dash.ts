//   Cockpit: wraps under the kart at the bottom of the screen. Desktop and big windows.
//   Visor:   two corner pods joined by a thin rail across the top. Touch devices and small windows, where the
//            bottom of the screen belongs to the thumbs.
// It shows position, laps, race time and the lap delta, a lap progress line with every kart on it, the gaps to
// the karts ahead and behind, speed (km/h or mph), drift charge, the double-tap boost, what is acting on the
// kart, a warning when the kart behind holds something that reaches forward, and a flash on the final lap.
// This file is the page side only: no race rules, no numbers of its own (those are in dashModel.ts).
import './dash.css';
import { DASH_SIZE_SCALE, type DashSettings } from './dashSettings.ts';
import { speedNumber, unitLabel } from './units.ts';
import { gapLabel, deltaLabel, ordinalSuffix, type DashStatus } from './dashModel.ts';
import { readSafeAreaInsets } from '../safeArea.ts';

export type DashLayout = 'cockpit' | 'visor';
export type DashField = { icon: string | null; color: string }[];
export type DashFrame = {
  place: number;
  field: number;
  lap: number;
  laps: number;
  /** Race clock, already as text. */
  clock: string;
  /** Seconds against the best lap of this race at this point; null on the first lap. */
  delta: number | null;
  /** Metres per second. */
  speed: number;
  /** Drift charge 0..1, and what the drift boost is doing. */
  drift: number;
  driftState: 'idle' | 'ready' | 'active';
  /** Double-tap boost: 0..1 recharged, and whole seconds left (0 = ready). */
  boost: number;
  boostLeft: number;
  boostFired: boolean;
  ahead: { place: number; seconds: number | null } | null;
  behind: { place: number; seconds: number | null; item: number } | null;
  status: DashStatus | null;
  /** Each kart's place round the lap, 0..1, in kart order (0 = the player). */
  fractions: readonly number[];
  finished: readonly boolean[];
};
export type DashOptions = {
  /** A small picture of an item, for the warning beside the kart behind. */
  itemIcon(item: number): string;
  itemName(item: number): string;
};

const DRIFT_SEGMENTS = 10;
const RING = 2 * Math.PI * 19;
const FINAL_LAP_SECONDS = 3.2;
/** Geometry of each shape, in the dashboard's own (unscaled) pixels. */
const SHAPE = {
  cockpit: { h: 78, thin: 20, c: 37, r: 22 },
  visor: { h: 56, thin: 22, c: 22, r: 16 },
} as const;

/**
 * The outline: two tall ends (widths `l` and `r`) joined by a thin middle, with S-curves between them. For the
 * Visor the thin part runs along the top; `flip` puts it along the bottom (Cockpit).
 */
export function yokePath(
  w: number,
  h: number,
  l: number,
  r: number,
  c: number,
  thin: number,
  rad: number,
  flip: boolean,
): string {
  const y = (v: number) => (flip ? h - v : v).toFixed(1),
    x = (v: number) => v.toFixed(1);
  return (
    `M ${x(rad)} ${y(0)} L ${x(w - rad)} ${y(0)} Q ${x(w)} ${y(0)} ${x(w)} ${y(rad)} L ${x(w)} ${y(h - rad)} Q ${x(w)} ${y(h)} ${x(w - rad)} ${y(h)} ` +
    `L ${x(w - r + c)} ${y(h)} C ${x(w - r)} ${y(h)} ${x(w - r)} ${y(thin)} ${x(w - r - c)} ${y(thin)} L ${x(l + c)} ${y(thin)} C ${x(l)} ${y(thin)} ${x(l)} ${y(h)} ${x(l - c)} ${y(h)} ` +
    `L ${x(rad)} ${y(h)} Q ${x(0)} ${y(h)} ${x(0)} ${y(h - rad)} L ${x(0)} ${y(rad)} Q ${x(0)} ${y(0)} ${x(rad)} ${y(0)} Z`
  );
}
const hexRgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};
const CHEVRON_L = '<svg class="dash-chev" viewBox="0 0 8 10" aria-hidden="true"><path d="M7 0 1 5l6 5z"/></svg>';
const CHEVRON_R = '<svg class="dash-chev" viewBox="0 0 8 10" aria-hidden="true"><path d="M1 0l6 5-6 5z"/></svg>';

export function createDash(app: HTMLElement, opts: DashOptions) {
  const root = document.createElement('div');
  root.id = 'dash';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Race dashboard');
  const gap = (side: 'behind' | 'ahead') =>
    side === 'behind'
      ? `<span class="dash-gap dash-behind" hidden>${CHEVRON_L}<img class="dash-threat" alt="" hidden><b></b><i></i></span>`
      : `<span class="dash-gap dash-ahead" hidden><i></i><b></b>${CHEVRON_R}</span>`;
  root.innerHTML = `<div class="dash-glass" aria-hidden="true"></div>
<svg class="dash-edge" aria-hidden="true"><defs><linearGradient id="dash-edge-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" class="dash-edge-stop" stop-opacity=".45"/></linearGradient></defs><path fill="none" stroke="url(#dash-edge-grad)" stroke-width="1"/></svg>
<div class="dash-l">
 <div class="dash-place"><b class="dash-place-n">1</b><span class="dash-ord"><i class="dash-ord-s">ST</i></span></div>
 <div class="dash-timing">
  <div class="dash-lap"><span class="dash-lap-n">LAP 1/3</span><span class="dash-pips" aria-hidden="true"></span></div>
  <div class="dash-time"><span class="dash-clock">0:00.0</span><span class="dash-delta"></span></div>
  <div class="dash-gaps-in">${gap('behind')}<span class="dash-gap-sep" aria-hidden="true"></span>${gap('ahead')}</div>
 </div>
</div>
<div class="dash-mid">
 ${gap('behind')}
 <div class="dash-line" role="img" aria-label="Lap progress"><i class="dash-track"></i><i class="dash-fill"></i><i class="dash-finish"></i></div>
 ${gap('ahead')}
 <span class="dash-flash" aria-hidden="true">FINAL LAP</span>
</div>
<div class="dash-r">
 <div class="dash-speedbox">
  <div class="dash-speedrow"><b class="dash-speed">0</b><span class="dash-unitcol"><i class="dash-lev" hidden></i><i class="dash-unit">KM/H</i></span></div>
  <div class="dash-drift" data-state="idle" role="img" aria-label="Drift charge">${'<i></i>'.repeat(DRIFT_SEGMENTS)}</div>
 </div>
 <div class="dash-boost ready"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="dash-ring-bg" cx="22" cy="22" r="19"/><circle class="dash-ring" cx="22" cy="22" r="19" stroke-dasharray="${RING.toFixed(1)}" transform="rotate(-90 22 22)"/><path class="dash-bolt" d="M24 9 14 24h7l-2 11 10-15h-7z"/></svg><span class="dash-boost-label">BOOST</span></div>
 <div class="dash-slot dash-item-slot" aria-hidden="true"></div>
 <div class="dash-slot dash-pause-slot" aria-hidden="true"></div>
 <div class="dash-slot dash-look-slot" aria-hidden="true"></div>
</div>
<div class="dash-chip" role="status" hidden><b></b><i></i></div>`;
  app.appendChild(root);
  const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const all = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
  const glass = q('.dash-glass'),
    edge = q<SVGSVGElement>('.dash-edge'),
    edgePath = q<SVGPathElement>('.dash-edge path');
  const podL = q('.dash-l'),
    podR = q('.dash-r'),
    mid = q('.dash-mid'),
    line = q('.dash-line'),
    fill = q('.dash-fill');
  const placeN = q('.dash-place-n'),
    ordS = q('.dash-ord-s'),
    lapN = q('.dash-lap-n'),
    pips = q('.dash-pips');
  const clock = q('.dash-clock'),
    delta = q('.dash-delta'),
    speed = q('.dash-speed'),
    unit = q('.dash-unit'),
    lev = q('.dash-lev');
  const drift = q('.dash-drift'),
    driftSegs = all('.dash-drift i'),
    boost = q('.dash-boost'),
    ring = q<SVGCircleElement>('.dash-ring'),
    boostLabel = q('.dash-boost-label');
  const chip = q('.dash-chip'),
    chipWord = q('.dash-chip b'),
    chipSecs = q('.dash-chip i');
  const behindEls = all('.dash-behind'),
    aheadEls = all('.dash-ahead');
  const itemSlot = q('.dash-item-slot'),
    pauseSlot = q('.dash-pause-slot'),
    lookSlot = q('.dash-look-slot');

  let settings: DashSettings | null = null,
    accent = '#5ef2ff',
    blur = true,
    itemsOn = true;
  let layoutKey = '',
    layoutNow: DashLayout = 'cockpit',
    lineW = 0,
    scale = 1;
  let dots: HTMLElement[] = [];
  /** Last value written to each element, so a frame that changes nothing touches nothing. */
  const shown = new Map<Element | string, string>();
  const text = (el: Element, v: string) => {
    if (shown.get(el) !== v) {
      shown.set(el, v);
      el.textContent = v;
    }
  };
  const flag = (key: string, v: string, apply: () => void) => {
    if (shown.get(key) !== v) {
      shown.set(key, v);
      apply();
    }
  };

  function wantLayout(): DashLayout {
    return document.body.classList.contains('touch-ui') || innerWidth < 1000 || innerHeight < 560 ? 'visor' : 'cockpit';
  }
  /** Size and place the dashboard for this window, then cut the glass to shape. */
  function layout() {
    const lay = wantLayout(),
      g = SHAPE[lay],
      ins = readSafeAreaInsets();
    const size = DASH_SIZE_SCALE[settings?.size ?? 'm'];
    const vw = innerWidth,
      vh = innerHeight;
    layoutNow = lay;
    root.dataset.layout = lay;
    document.body.classList.toggle('dash-cockpit', lay === 'cockpit');
    document.body.classList.toggle('dash-visor', lay === 'visor');
    root.style.setProperty('--h', g.h + 'px');
    root.style.setProperty('--thin', g.thin + 'px');
    root.style.setProperty('--c', g.c + 'px');
    let w: number;
    if (lay === 'visor') {
      const left = Math.max(8, ins.l),
        right = Math.max(8, ins.r),
        avail = vw - left - right;
      // Phones show it at its drawn size; tablets scale it up rather than leaving it phone-sized.
      scale = Math.max(0.7, Math.min(Math.min(1.5, Math.max(1, vh / 400)) * size, avail / 620));
      w = avail / scale;
      // Narrow phones drop the lap delta to leave the rail room for the progress line.
      root.dataset.wide = w >= 760 ? '1' : '0';
      Object.assign(root.style, {
        left: left + 'px',
        top: Math.max(8, ins.t) + 'px',
        bottom: 'auto',
        width: w.toFixed(1) + 'px',
        transform: `scale(${scale.toFixed(4)})`,
        transformOrigin: '0 0',
      });
      mid.style.flex = '1 1 0';
      mid.style.width = '';
    } else {
      // The lip is as wide as the kart looks from the chase camera (about 31% of the window's height).
      scale = Math.min(1.25, Math.max(0.85, vh / 720)) * size;
      const lip = Math.min(320, Math.max(190, (vh * 0.31) / scale));
      mid.style.flex = '0 0 auto';
      mid.style.width = (lip + 2 * g.c).toFixed(1) + 'px';
      Object.assign(root.style, {
        left: '50%',
        top: 'auto',
        bottom: Math.max(10, ins.b) + 'px',
        width: 'max-content',
        transform: 'translateX(-50%)',
        transformOrigin: '50% 100%',
      });
      w = root.offsetWidth;
      scale = Math.min(scale, (vw - 24) / Math.max(1, w));
      root.style.transform = `translateX(-50%) scale(${scale.toFixed(4)})`;
    }
    const l = podL.offsetWidth,
      r = podR.offsetWidth;
    w = root.offsetWidth;
    const d = yokePath(w, g.h, l, r, g.c, g.thin, g.r, lay === 'cockpit');
    glass.style.clipPath = `path('${d}')`;
    edge.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${g.h}`);
    edge.setAttribute('width', w.toFixed(1));
    edge.setAttribute('height', String(g.h));
    edgePath.setAttribute('d', d);
    lineW = line.clientWidth;
    shown.delete('fill');
    for (let i = 0; i < dots.length; i++) shown.delete('dot' + i);
    // The item slot (Cockpit) and the pause button (Visor) are their own buttons: they sit in the gaps left for them.
    const place = (slot: HTMLElement, name: string) => {
      const b = slot.getBoundingClientRect(),
        s = document.body.style;
      if (b.width > 0) {
        s.setProperty(`--dash-${name}-x`, b.left.toFixed(1) + 'px');
        s.setProperty(`--dash-${name}-y`, b.top.toFixed(1) + 'px');
        s.setProperty(`--dash-${name}-s`, b.width.toFixed(1) + 'px');
      }
    };
    place(itemSlot, 'item');
    place(pauseSlot, 'pause');
    place(lookSlot, 'look');
    const rail = mid.getBoundingClientRect();
    document.body.style.setProperty('--dash-rail-bottom', (lay === 'visor' ? rail.bottom : 0).toFixed(1) + 'px');
    layoutKey = key();
  }
  const key = () =>
    [
      wantLayout(),
      innerWidth,
      innerHeight,
      settings?.size,
      itemsOn,
      document.body.classList.contains('online-race'),
      document.body.classList.contains('touch-ui'),
    ].join('|');
  /** Lay out again if anything it depends on has moved. Cheap enough to call every frame. */
  function sync() {
    if (key() !== layoutKey) layout();
  }
  addEventListener('resize', () => layout());
  addEventListener('orientationchange', () => setTimeout(layout, 60));
  // The pods change width with what they hold (a third digit, the font arriving): the glass is cut again to fit.
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => layout());
    ro.observe(podL);
    ro.observe(podR);
  }
  void document.fonts?.ready.then(() => layout());

  function applySettings() {
    if (!settings) return;
    // Without the blur the glass needs more body for the numbers to stay readable over a bright track.
    root.style.setProperty('--tint', String(Math.min(0.9, settings.glass / 100 + (blur ? 0 : 0.22))));
    root.style.setProperty('--a', accent);
    root.style.setProperty('--a-rgb', hexRgb(accent));
    root.dataset.blur = blur ? '1' : '0';
    root.dataset.gaps = settings.gaps ? '1' : '0';
    root.dataset.line = settings.line ? '1' : '0';
    text(unit, unitLabel(settings.units));
    shown.delete(speed);
    layout();
  }

  let finalUntil = 0,
    lastLap = 0;
  function setGap(
    els: HTMLElement[],
    g: { place: number; seconds: number | null; item?: number } | null,
    name: string,
  ) {
    const label = g ? g.place + ordinalSuffix(g.place) : '',
      secs = g ? gapLabel(g.seconds) : '';
    const item = g?.item ?? 0;
    flag(name, label + '|' + secs + '|' + item, () => {
      for (const el of els) {
        el.hidden = !g;
        el.querySelector('b')!.textContent = label;
        el.querySelector('i')!.textContent = secs;
        const warn = el.querySelector<HTMLImageElement>('.dash-threat');
        if (warn) {
          warn.hidden = item === 0;
          if (item) {
            warn.src = opts.itemIcon(item);
            warn.alt = 'Holding ' + opts.itemName(item);
          }
        }
        el.classList.toggle('threat', item !== 0);
      }
    });
  }

  return {
    el: root,
    get layout() {
      return layoutNow;
    },
    sync,
    relayout: layout,
    /** The player's settings, the glow colour (null = standard cyan) and whether the device can afford the blur. */
    configure(s: DashSettings, glow: string | null, canBlur: boolean) {
      settings = s;
      accent = s.glow && glow ? glow : '#5ef2ff';
      blur = canBlur;
      applySettings();
    },
    /** A no-items race has no item slot: the Cockpit closes the gap left for it. */
    setItems(on: boolean) {
      if (on !== itemsOn) {
        itemsOn = on;
        root.dataset.items = on ? '1' : '0';
        layout();
      }
    },
    /** The speed class (LEVERAGE_SPEED_CLASSES_PLAN.md): shown beside the unit once races have one. */
    setLeverage(label: string | null) {
      lev.hidden = !label;
      text(lev, label ?? '');
      layout();
    },
    /** A new race: one marker per kart on the progress line (0 = the player). */
    setField(field: DashField) {
      for (const d of dots) d.remove();
      dots = field.map((f, i) => {
        const d = document.createElement('i');
        d.className = 'dash-dot' + (i === 0 ? ' me' : '');
        d.style.setProperty('--col', f.color);
        if (f.icon) {
          const img = document.createElement('img');
          img.src = f.icon;
          img.alt = '';
          img.referrerPolicy = 'no-referrer';
          img.draggable = false;
          img.onerror = () => img.remove();
          d.appendChild(img);
        }
        return d;
      });
      // Rivals are drawn over the player's (larger) marker: in a pack they show as dots across it, not hidden under it.
      for (const d of dots) line.appendChild(d);
      shown.clear();
      lastLap = 0;
      finalUntil = 0;
      root.classList.remove('final');
      if (settings) text(unit, unitLabel(settings.units));
      layout();
    },
    update(f: DashFrame, now = performance.now() / 1000) {
      text(placeN, String(f.place));
      text(ordS, ordinalSuffix(f.place));
      text(lapN, `LAP ${f.lap}/${f.laps}`);
      flag('pips', f.lap + '/' + f.laps, () => {
        pips.innerHTML = Array.from(
          { length: f.laps },
          (_, i) => `<i class="${i < f.lap - 1 ? 'done' : i === f.lap - 1 ? 'now' : ''}"></i>`,
        ).join('');
      });
      text(clock, f.clock);
      // The delta moves every tick: shown to the hundredth, refreshed a few times a second so it can be read.
      const dl = deltaLabel(f.delta === null ? null : Math.round(f.delta * 20) / 20);
      text(delta, dl);
      flag('deltaSign', f.delta === null ? '' : f.delta < 0 ? 'up' : 'down', () => {
        delta.dataset.sign = f.delta === null ? '' : f.delta < 0 ? 'up' : 'down';
      });
      text(speed, String(speedNumber(f.speed, settings?.units ?? 'kmh')));
      const lit =
        f.driftState === 'idle' ? Math.round(Math.min(1, Math.max(0, f.drift)) * DRIFT_SEGMENTS) : DRIFT_SEGMENTS;
      flag('drift', lit + f.driftState, () => {
        drift.dataset.state = f.driftState;
        driftSegs.forEach((s, i) => s.classList.toggle('on', i < lit));
      });
      const ready = f.boostLeft <= 0;
      flag('ring', String(Math.round(f.boost * 60)), () => {
        ring.style.strokeDashoffset = (RING * (1 - Math.min(1, Math.max(0, f.boost)))).toFixed(1);
      });
      flag('boost', (ready ? 'ready' : 'charging') + (f.boostFired ? ' fired' : ''), () => {
        boost.className = 'dash-boost ' + (ready ? 'ready' : 'charging') + (f.boostFired ? ' fired' : '');
      });
      text(boostLabel, ready ? 'BOOST' : Math.ceil(f.boostLeft) + 's');
      setGap(behindEls, f.behind, 'behind');
      setGap(aheadEls, f.ahead, 'ahead');
      // What is acting on the kart, with a countdown where the kart carries one.
      const st = f.status;
      flag('chip', st ? st.word + st.kind : '', () => {
        chip.hidden = !st;
        if (st) {
          chipWord.textContent = st.word;
          chip.className = 'dash-chip ' + st.kind;
        }
      });
      text(chipSecs, st && st.seconds !== null ? st.seconds.toFixed(1) + 's' : '');
      // Final lap: a few seconds of gold.
      if (f.lap !== lastLap) {
        if (lastLap !== 0 && f.lap === f.laps && f.laps > 1) finalUntil = now + FINAL_LAP_SECONDS;
        lastLap = f.lap;
      }
      flag('final', now < finalUntil ? '1' : '0', () => root.classList.toggle('final', now < finalUntil));
      // The progress line.
      if (lineW > 0) {
        const me = f.fractions[0] ?? 0;
        flag('fill', me.toFixed(3), () => {
          fill.style.transform = `scaleX(${me.toFixed(3)})`;
        });
        for (let i = 0; i < dots.length; i++) {
          const x = ((f.fractions[i] ?? 0) * lineW).toFixed(1),
            done = i !== 0 && f.finished[i];
          flag('dot' + i, x + (done ? 'x' : ''), () => {
            dots[i].style.transform = `translate(${x}px,-50%)`;
            dots[i].hidden = !!done;
          });
        }
      }
    },
  };
}
export type Dash = ReturnType<typeof createDash>;
