// SuiKart's custom buttons (see kartButtons.css): glass pills with chrome lettering and round icon medals.
// Icons are drawn here, 24 x 24, one colour (the stylesheet fills them), so they stay sharp at any size.
import './kartButtons.css';
import { esc } from './html.ts';

const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="${d}"/></svg>`;
export const ICONS = {
  /** A racing licence: card, driver's head and shoulders, three lines. */
  identity: svg(
    'M3 4.5h18A1.5 1.5 0 0 1 22.5 6v12a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 18V6A1.5 1.5 0 0 1 3 4.5zM8.2 7.9a2.15 2.15 0 1 0 0 4.3 2.15 2.15 0 0 0 0-4.3zM4.5 16.5h7.4c0-2-1.6-3.3-3.7-3.3s-3.7 1.3-3.7 3.3zM13.8 8.4v1.7h5.5V8.4zM13.8 11.7v1.7h5.5v-1.7zM13.8 15v1.6h3.5V15z',
  ),
  kart: svg(
    'M2 14l2-4 5-1 2-3h5l1 3 4 1 1 4h-2a3 3 0 0 1-6 0h-4a3 3 0 0 1-6 0zM7 12.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 12.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  ),
  controls: svg(
    'M7 7h10a5 5 0 0 1 5 5.5c-.3 2.5-1.5 4.5-3 4.5s-2-2-3.5-2h-7C7 15 6.5 17 5 17s-2.7-2-3-4.5A5 5 0 0 1 7 7zM7 9.5V11H5.5v1.5H7V14h1.5v-1.5H10V11H8.5V9.5zM15.5 10a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM18 12a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  ),
  record: svg(
    'M9.5 1.5h5v2h-1.5v1.1a8.5 8.5 0 1 1-2 0V3.5H9.5zM12 6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM11 8.5h2v4.1l2.7 2.7-1.4 1.4L11 13.4z',
  ),
  badges: svg(
    'M6 3h12v2h3v3a4 4 0 0 1-3.6 4A6 6 0 0 1 13 15.9V18h3v3H8v-3h3v-2.1A6 6 0 0 1 6.6 12 4 4 0 0 1 3 8V5h3zM6 7H5v1a2 2 0 0 0 1 1.7zM18 7v2.7A2 2 0 0 0 19 8V7z',
  ),
  camera: svg('M4 6h3l2-2h6l2 2h3v13H4zM12 8.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'),
  play: svg('M8 5v14l11-7z'),
  check: svg('M9.5 16.2 5.3 12l-1.8 1.8 6 6L21 8.3l-1.8-1.8z'),
  exit: svg('M4 3h9v2H6v14h7v2H4zM15.5 7.5 20 12l-4.5 4.5-1.4-1.4 2.1-2.1H9v-2h7.2l-2.1-2.1z'),
  refresh: svg('M12 4a8 8 0 0 1 7.4 5H22l-3.5 4L15 9h2.2A6 6 0 1 0 18 12h2a8 8 0 1 1-8-8z'),
  picture: svg('M3 4h18v16H3zM5 6v9.5l4-4 3.5 3.5 2.5-2.5 4 4V6zM15.5 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z'),
  again: svg('M12 4V1L7.5 5 12 9V6a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z'),
  map: svg('M9 3 3 5v16l6-2 6 2 6-2V3l-6 2zM9 5.2l6 2v11.6l-6-2z'),
  skip: svg('M5 5l9 7-9 7zM16 5h3v14h-3z'),
  back: svg('M14.5 5 8 12l6.5 7 1.5-1.4L10.8 12 16 6.4z'),
  title: svg('M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z'),
  /** A plus in a ring: create a game. */
  create: svg(
    'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zM12 4.2a7.8 7.8 0 1 0 0 15.6 7.8 7.8 0 0 0 0-15.6zM10.8 7.5h2.4v3.3h3.3v2.4h-3.3v3.3h-2.4v-3.3H7.5v-2.4h3.3z',
  ),
  /** Two racers: join a game. */
  join: svg(
    'M8.5 4a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM2 19c0-3.6 2.9-6.2 6.5-6.2S15 15.4 15 19zM16.5 6a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4zM16.2 12.8c3.3 0 5.8 2.3 5.8 5.6v.6h-5.2c0-2.4-.9-4.5-2.5-5.9.6-.2 1.2-.3 1.9-.3z',
  ),
  /** A wallet. */
  wallet: svg(
    'M3 6.5A2.5 2.5 0 0 1 5.5 4H18v3h1.5A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-14A2.5 2.5 0 0 1 3 17.5zM5.5 6a.5.5 0 0 0 0 1H16V6zM15 12a1.5 1.5 0 1 0 0 3h4v-3z',
  ),
  /** A phone with a thumb on it (touch controls). */
  touch: svg(
    'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM7 5v13h10V5zM12 19a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM11 8.5a1.5 1.5 0 0 1 3 0V12l2.5.6c.6.2.9.7.8 1.3l-.6 3.1H12l-2.4-3.2 1-.7 1.4 1.3z',
  ),
  /** Resume: two bars becoming a play arrow. */
  resume: svg('M7 4.5v15L19.5 12z'),
  /** A beetle: report a bug. */
  bug: svg(
    'M9 3.5 10.6 5a4 4 0 0 1 2.8 0L15 3.5l1.1 1.1-1.4 1.4A4 4 0 0 1 16 8H8a4 4 0 0 1 1.3-2L7.9 4.6zM6 9.5h12V11h3v2h-3v1.5h3v2h-3.2A6 6 0 0 1 13 20.9V11.5h-2v9.4A6 6 0 0 1 6.2 16.5H3v-2h3V13H3v-2h3z',
  ),
  /** A speedometer: dial, needle and hub. */
  dash: svg(
    'M12 4a10 10 0 0 0-8.7 15h17.4A10 10 0 0 0 12 4zM12 6.2a7.8 7.8 0 0 1 7.3 10.6H4.7A7.8 7.8 0 0 1 12 6.2zM16.9 8.6l-3.6 3.9a2 2 0 1 0 1.4 1.3z',
  ),
  /** Weight classes (Small / Mid / Large Cap): three rising bars, one, two or all three filled. */
  weightSmall: svg('M2.5 14h5v7h-5zM9.5 9h5v12h-5zM11.1 10.6v8.8h1.8v-8.8zM16.5 4h5v17h-5zM18.1 5.6v13.8h1.8V5.6z'),
  weightMid: svg('M2.5 14h5v7h-5zM9.5 9h5v12h-5zM16.5 4h5v17h-5zM18.1 5.6v13.8h1.8V5.6z'),
  weightLarge: svg('M2.5 14h5v7h-5zM9.5 9h5v12h-5zM16.5 4h5v17h-5z'),
} as const;
export type IconName = keyof typeof ICONS;

export type KbOptions = {
  /** gold: the choice that is on or the main action. quiet: the way out. */
  look?: 'gold' | 'quiet';
  size?: 'sm' | 'lg';
  icon?: IconName;
  id?: string;
  /** Extra attributes, already HTML-safe (data-*, aria-*, disabled). */
  attrs?: string;
  /** Extra class names. */
  cls?: string;
};
/** A glass pill button. `label` is plain text (escaped here). */
export function kb(label: string, o: KbOptions = {}): string {
  const cls = ['kb', o.look ?? '', o.size ?? '', o.cls ?? ''].filter(Boolean).join(' ');
  return `<button type="button" class="${cls}"${o.id ? ` id="${o.id}"` : ''}${o.attrs ? ' ' + o.attrs : ''}>${o.icon ? ICONS[o.icon] : ''}<span class="t">${esc(label)}</span></button>`;
}
/** A screen title (an <h2>): gold liquid lettering between chequered flags. `words` is plain text. */
export function ktitle(words: string, id: string): string {
  return `<h2 id="${id}" class="ktitle"><span class="kt-flag l" aria-hidden="true"></span><span class="kt-words">${esc(words)}</span><span class="kt-flag r" aria-hidden="true"></span></h2>`;
}
/** A round icon medal with its word underneath (a section tab). */
export function medal(label: string, icon: IconName, on: boolean, attrs = ''): string {
  return `<button type="button" class="kmedal${on ? ' on' : ''}"${attrs ? ' ' + attrs : ''}><span class="m">${ICONS[icon]}</span>${esc(label)}</button>`;
}

/** The game's on/off switch (kartButtons.css .kswitch). `attrs` are HTML-safe extra attributes (id, data-*). */
export function kswitch(on: boolean, attrs = '', size: 'sm' | '' = ''): string {
  return `<button type="button" class="kswitch${size ? ' ' + size : ''}" role="switch" aria-checked="${on}" ${attrs}><span class="ks-track" aria-hidden="true"><span class="ks-state">${on ? 'ON' : 'OFF'}</span><span class="ks-knob"></span></span></button>`;
}
