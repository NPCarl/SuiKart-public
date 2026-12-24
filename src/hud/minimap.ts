// dashboard rather than inside it. The dashboard's pods are wide and thin on purpose and a map needs a squarish
// space, so it is its own piece of the same glass: it follows the dashboard's Glass, Glow and Size settings and
// turns gold with it on the final lap, and it is switched on and off on the profile's Dashboard tab.
//   Cockpit (desktop): the top right corner, clear of the sound and pause buttons at the top centre.
//   Visor (phones and tablets): under the right pod, above the touch buttons, which keep clear of it.
// The road is drawn once per race; each frame only moves the kart markers, and only those that moved.
import './minimap.css';
import { DASH_SIZE_SCALE, type DashSettings } from './dashSettings.ts';
import { buildTrackMap, type TrackMap } from './minimapModel.ts';
import type { Dash } from './dash.ts';
import type { TrackDef } from '../../shared/sim/track';
import { readSafeAreaInsets } from '../safeArea.ts';

/** A kart on the map: world position and heading (only the player's heading is shown). */
export type MapKart = { x: number; z: number; yaw: number; finished: boolean };

const SVG = 'http://www.w3.org/2000/svg';
/** The map's longer side, in pixels, before the Size setting: desktop, and phones and tablets (Visor). */
const COCKPIT_SIDE = 176,
  VISOR_SIDE = 132;
/** Padding round the road inside the glass, as a share of the longer side. */
const PAD = 0.08;
/** The panel is never flatter than this (a long thin track still gets a usable panel). */
const MIN_ASPECT = 0.56;
/** On screen, in pixels: the road's width (at least), a rival's marker and the player's arrow. */
const ROAD_MIN_PX = 4,
  ROAD_MAX_PX = 7,
  DOT_PX = 5.5,
  ARROW_PX = 10;

export function createMinimap(app: HTMLElement, dash: Dash) {
  const root = document.createElement('div');
  root.id = 'minimap';
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Track map');
  root.hidden = true;
  root.innerHTML = `<div class="mm-glass" aria-hidden="true"></div><svg class="mm-svg" aria-hidden="true"><g class="mm-under"></g><g class="mm-road"></g><g class="mm-bridges"></g><path class="mm-start"/><g class="mm-karts"></g></svg>`;
  app.appendChild(root);
  const svg = root.querySelector<SVGSVGElement>('.mm-svg')!,
    under = svg.querySelector('.mm-under')!,
    road = svg.querySelector('.mm-road')!,
    bridges = svg.querySelector('.mm-bridges')!,
    start = svg.querySelector<SVGPathElement>('.mm-start')!,
    kartsG = svg.querySelector('.mm-karts')!;

  let map: TrackMap | null = null,
    settings: DashSettings | null = null,
    markers: SVGElement[] = [],
    layoutKey = '',
    /** Map units per screen pixel, for sizes that must stay readable however small the map is. */
    unit = 1;
  const shown = new Map<number, string>();
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, cls: string, attrs: Record<string, string> = {}) => {
    const e = document.createElementNS(SVG, tag);
    e.setAttribute('class', cls);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const on = () => !!map && !!settings?.map;
  let mapTrack: TrackDef | null = null;
  const built = new Map<TrackDef, TrackMap>();

  function setTrack(track: TrackDef) {
    mapTrack = track;
    map = built.get(track) ?? buildTrackMap(track);
    built.set(track, map);
    const paths = (g: Element, list: TrackMap['roads'], cls: string) => {
      g.replaceChildren(...list.map((r) => el('path', cls + (r.alt ? ' alt' : ''), { d: r.d })));
    };
    paths(under, map.roads, 'mm-edge');
    paths(road, map.roads, 'mm-fill');
    // A bridge is its edge and its fill again, on top of everything below it.
    bridges.replaceChildren(
      ...map.bridges.flatMap((r) => [
        el('path', 'mm-edge mm-bridge' + (r.alt ? ' alt' : ''), { d: r.d }),
        el('path', 'mm-fill' + (r.alt ? ' alt' : ''), { d: r.d }),
      ]),
    );
    const [a, b] = map.start;
    start.setAttribute('d', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
    layout();
  }

  /** Size and place the panel for this window and the dashboard's layout. */
  function layout() {
    layoutKey = key();
    const was = placed;
    root.hidden = !on();
    place();
    placed = root.hidden ? '' : [root.style.top, root.style.right, root.style.width, root.style.height].join();
    if (placed !== was) api.onMove?.();
  }
  let placed = '';
  function place() {
    if (!map || root.hidden) return;
    const lay = dash.layout,
      ins = readSafeAreaInsets(),
      size = DASH_SIZE_SCALE[settings?.size ?? 'm'];
    const vw = innerWidth,
      vh = innerHeight;
    let side: number;
    if (lay === 'cockpit') side = COCKPIT_SIDE * Math.min(1.25, Math.max(0.85, vh / 720)) * size;
    // Phones held sideways have little height between the top pod and the touch buttons; upright and tablets have more.
    else side = Math.min(VISOR_SIDE * Math.min(1.4, Math.max(0.8, Math.min(vw, vh) / 393)) * size, vw * 0.42);
    const vbW = map.w * (1 + 2 * PAD),
      vbH = Math.max(map.h + map.w * 2 * PAD, vbW * MIN_ASPECT);
    let w = side,
      h = (side * vbH) / vbW;
    // Sideways phones: never taller than about a third of the screen, so the touch buttons keep their room.
    const maxH = lay === 'visor' && vw > vh ? vh * 0.32 : Infinity;
    if (h > maxH) {
      w *= maxH / h;
      h = maxH;
    }
    svg.setAttribute('viewBox', `${-map.w * PAD} ${-(vbH - map.h) / 2} ${vbW} ${vbH}`);
    root.style.width = w.toFixed(1) + 'px';
    root.style.height = h.toFixed(1) + 'px';
    if (lay === 'cockpit') {
      Object.assign(root.style, {
        top: Math.max(14, ins.t) + 'px',
        right: Math.max(14, ins.r) + 'px',
        left: 'auto',
      });
    } else {
      const pod = dash.el.querySelector('.dash-r')!.getBoundingClientRect();
      Object.assign(root.style, {
        top: (pod.bottom + 8).toFixed(1) + 'px',
        right: Math.max(8, vw - pod.right).toFixed(1) + 'px',
        left: 'auto',
      });
    }
    unit = vbW / w;
    const roadW = Math.min(ROAD_MAX_PX * unit, Math.max(ROAD_MIN_PX * unit, map.roadWidth));
    svg.style.setProperty('--road', roadW.toFixed(2));
    svg.style.setProperty('--edge', (roadW + 1.6 * unit).toFixed(2));
    svg.style.setProperty('--line', (1.2 * unit).toFixed(2));
    markers.forEach((m, i) => {
      if (i === 0) {
        // The player: an arrow pointing the way the kart faces (drawn pointing down, turned by update()), in a glow.
        const a = ARROW_PX * unit,
          f = (v: number) => (v * a).toFixed(2);
        m.querySelector('.mm-halo')!.setAttribute('r', f(0.95));
        m.querySelector('.mm-arrow')!.setAttribute(
          'd',
          `M0 ${f(0.62)}L${f(-0.48)} ${f(-0.42)}L0 ${f(-0.16)}L${f(0.48)} ${f(-0.42)}Z`,
        );
      } else m.setAttribute('r', ((DOT_PX / 2) * unit).toFixed(2));
    });
    shown.clear();
  }
  const key = () => [on(), dash.layout, innerWidth, innerHeight, settings?.size].join('|');

  const api = {
    /** Called when the panel appears, goes, moves or changes size (the touch buttons keep clear of it). */
    onMove: null as null | (() => void),
    el: root,
    /** Lay out again if the window or the dashboard's layout has changed. Cheap enough to call every frame. */
    sync() {
      if (key() !== layoutKey) layout();
    },
    relayout: layout,
    /** The player's dashboard settings (Glass, Size, Minimap on/off) and whether to blur; call after the dashboard's. */
    configure(s: DashSettings, blur: boolean) {
      settings = s;
      // The same glow colour as the dashboard.
      for (const v of ['--a', '--a-rgb']) {
        const c = dash.el.style.getPropertyValue(v);
        if (c) root.style.setProperty(v, c);
      }
      root.style.setProperty('--tint', String(Math.min(0.9, s.glass / 100 + (blur ? 0 : 0.22))));
      root.dataset.blur = blur ? '1' : '0';
      layout();
    },
    /** A new race: one marker per kart (0 = the player, drawn last so it is on top). */
    setField(colors: readonly string[]) {
      markers = colors.map((c, i) => {
        if (i === 0) {
          const g = el('g', 'mm-me');
          g.append(el('circle', 'mm-halo'), el('path', 'mm-arrow'));
          return g;
        }
        const d = el('circle', 'mm-dot');
        d.style.setProperty('fill', c);
        return d;
      });
      kartsG.replaceChildren(...markers.slice(1), ...markers.slice(0, 1));
      layout();
    },
    /**
     * Every frame. The road is drawn when the race's track changes (an online race's track arrives with its first
     * state, after the field is set), and kept per track for the next race on it.
     */
    update(track: TrackDef, karts: readonly MapKart[], final: boolean) {
      if (track !== mapTrack) setTrack(track);
      if (!map || root.hidden) return;
      root.classList.toggle('final', final);
      for (let i = 0; i < markers.length; i++) {
        const k = karts[i];
        if (!k) continue;
        const p = map.project(k.x, k.z),
          // Rivals that have finished leave the map, as they leave the progress line.
          gone = i !== 0 && k.finished;
        const t = gone
          ? 'x'
          : i === 0
            ? `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${Math.round(map.heading(k.yaw))})`
            : `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`;
        if (shown.get(i) === t) continue;
        shown.set(i, t);
        markers[i].style.display = gone ? 'none' : '';
        if (!gone) markers[i].setAttribute('transform', t);
      }
    },
  };
  return api;
}
export type Minimap = ReturnType<typeof createMinimap>;
