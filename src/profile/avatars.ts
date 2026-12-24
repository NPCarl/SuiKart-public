// Avatars: a generated badge (the default), preset pictures, or an NFT from an approved collection.
// Presets: the six karts (rendered by the game itself) and a few original emblems drawn here. Sui mascot
// presets go in public/avatars/<id>.webp (256 px) and are listed in MASCOTS once their art is approved.
import type { AvatarRef } from './schema.ts';
import { pictureUrl } from '../ui/pictureFallback.ts';

export type Preset = { id: string; label: string };
/** Mascot art files in public/avatars/. */
export const MASCOTS: readonly Preset[] = [];
export const KART_PRESETS: readonly Preset[] = [
  { id: 'kart-shell', label: 'Pearl Cruiser' },
  { id: 'kart-steam', label: 'Brass Baron' },
  { id: 'kart-ufo', label: 'Saucer Sprint' },
  { id: 'kart-paper', label: 'Cardboardillac' },
  { id: 'kart-shopping', label: 'Shop Rod' },
  { id: 'kart-cloud', label: 'Storm Chaser' },
];
export const EMBLEMS: readonly Preset[] = [
  { id: 'emblem-helmet', label: 'Helmet' },
  { id: 'emblem-flag', label: 'Chequered flag' },
  { id: 'emblem-wave', label: 'Wave' },
  { id: 'emblem-bolt', label: 'Lightning' },
  { id: 'emblem-flake', label: 'Snowflake' },
  { id: 'emblem-drop', label: 'Water drop' },
  { id: 'emblem-flame', label: 'Flame' },
  { id: 'emblem-crown', label: 'Crown' },
  { id: 'emblem-rocket', label: 'Rocket' },
  { id: 'emblem-star', label: 'Star' },
  { id: 'emblem-wheel', label: 'Wheel' },
  { id: 'emblem-skull', label: 'Skull' },
];

const tile = (art: string, bg: [string, string, string], defs = '') =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>` +
      `<radialGradient id="bg" cx="38%" cy="30%" r="80%"><stop offset="0" stop-color="${bg[0]}"/><stop offset=".55" stop-color="${bg[1]}"/><stop offset="1" stop-color="${bg[2]}"/></radialGradient>` +
      `<linearGradient id="gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
      `<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="1.6" stdDeviation="1.3" flood-color="#000820" flood-opacity=".6"/></filter>` +
      `${defs}</defs><rect width="64" height="64" rx="14" fill="url(#bg)"/>` +
      `<g opacity=".13" fill="#fff">${Array.from({ length: 8 }, (_, i) => `<path d="M32 34 L${(32 + 40 * Math.cos((i * Math.PI) / 4 - 0.12)).toFixed(1)} ${(34 + 40 * Math.sin((i * Math.PI) / 4 - 0.12)).toFixed(1)} L${(32 + 40 * Math.cos((i * Math.PI) / 4 + 0.12)).toFixed(1)} ${(34 + 40 * Math.sin((i * Math.PI) / 4 + 0.12)).toFixed(1)}z"/>`).join('')}</g>` +
      `<g filter="url(#sh)">${art}</g>` +
      `<path d="M3 14A11 11 0 0 1 14 3h36a11 11 0 0 1 11 11v8C46 28 18 28 3 22z" fill="url(#gl)" opacity=".55"/>` +
      `<rect x=".75" y=".75" width="62.5" height="62.5" rx="13.3" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.5"/></svg>`,
  );
const lg = (id: string, stops: string, x2 = 0, y2 = 1) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops
    .split(' ')
    .map((c, i, a) => `<stop offset="${(i / (a.length - 1)).toFixed(2)}" stop-color="${c}"/>`)
    .join('')}</linearGradient>`;
const EMBLEM_ART: Record<string, string> = {
  'emblem-helmet': tile(
    '<path d="M9 41c0-16 11-27 25-27 13 0 22 9 22 21v6c0 2-1 3-3 3H35l-5 6H12c-2 0-3-1-3-3z" fill="url(#h)" stroke="#5a3a00" stroke-width="1.2"/>' +
      '<path d="M34 25h20c1 0 2 1 2 2v8H31z" fill="url(#v)" stroke="#06143a" stroke-width="1"/><path d="M36 28h15" stroke="#9fe8ff" stroke-width="1.6" stroke-linecap="round" opacity=".8"/>' +
      '<path d="M11 38c5-12 15-18 27-18" stroke="#e23b3b" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M13 43c6-11 15-16 25-16" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" opacity=".9"/>' +
      '<path d="M20 20c4-2 8-3 12-3" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/>',
    ['#7fe6ff', '#1f6fd0', '#071a4a'],
    lg('h', '#fff3b0 #ffc21a #d98a00') + lg('v', '#0b3a7a #020c24'),
  ),
  'emblem-flag': tile(
    '<path d="M14 10v46" stroke="url(#pole)" stroke-width="3.5" stroke-linecap="round"/><circle cx="14" cy="9" r="2.6" fill="#ffd23f"/>' +
      '<path d="M16 12c8-4 14 4 22 0s12-3 16-1v24c-4-2-8-3-16 1s-14-4-22 0z" fill="url(#chk)" stroke="#fff" stroke-width="1.2"/>' +
      '<path d="M16 12c8-4 14 4 22 0s12-3 16-1v24c-4-2-8-3-16 1s-14-4-22 0z" fill="url(#fold)"/>',
    ['#c6d2e6', '#3d4a66', '#0a1020'],
    '<pattern id="chk" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="#fff"/><rect width="4.5" height="4.5" fill="#111"/><rect x="4.5" y="4.5" width="4.5" height="4.5" fill="#111"/></pattern>' +
      lg('pole', '#ffffff #9aa7b3 #4b5563', 1, 0) +
      lg('fold', '#0000 #0006 #0000 #fff3 #0000', 1, 0),
  ),
  'emblem-wave': tile(
    '<path d="M4 46c8-18 22-24 32-16 7 5 6 13 1 15 9 2 14-4 23-1v16H4z" fill="url(#w)"/>' +
      '<path d="M37 45c5-2 6-10-1-15-10-8-24-2-32 16" stroke="#e8fbff" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      '<circle cx="42" cy="22" r="2.2" fill="#e8fbff"/><circle cx="48" cy="28" r="1.6" fill="#e8fbff"/><circle cx="38" cy="18" r="1.2" fill="#e8fbff"/>' +
      '<path d="M4 54c9-5 17 1 27-2s18-6 29 0" stroke="#bff4ff" stroke-width="2" fill="none" opacity=".8"/>',
    ['#a8f4ff', '#1a8fd0', '#062a5a'],
    lg('w', '#5fe1ff #1478c8 #0a3a7a'),
  ),
  'emblem-bolt': tile(
    '<path d="M37 6 14 36h14l-5 22 26-32H35z" fill="url(#b)" stroke="#7a3a00" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<path d="M33 12 20 32h10" stroke="#fffbe0" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>',
    ['#d2a8ff', '#5b2bb8', '#160838'],
    lg('b', '#fffbe0 #ffe14a #ff9a1a #ff6a00'),
  ),
  'emblem-flake': tile(
    '<g stroke="url(#f)" stroke-width="4" stroke-linecap="round" fill="none"><path d="M32 9v46M12 20.5l40 23M12 43.5l40-23"/>' +
      '<path d="M25 13l7 7 7-7M25 51l7-7 7 7M10 29l9 2-3 9M54 29l-9 2 3 9M10 35l9-2-3-9M54 35l-9-2 3-9"/></g><circle cx="32" cy="32" r="4" fill="#fff"/>',
    ['#e8f9ff', '#4aa6e8', '#0a2c66'],
    lg('f', '#ffffff #bfe9ff'),
  ),
  'emblem-drop': tile(
    '<path d="M32 8C23 23 15 31 15 41a17 17 0 0 0 34 0c0-10-8-18-17-33z" fill="url(#d)" stroke="#0a4a8a" stroke-width="1.2"/>' +
      '<path d="M24 41a8 8 0 0 0 8 8" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/><ellipse cx="25" cy="30" rx="3" ry="5" fill="#fff" opacity=".7" transform="rotate(25 25 30)"/>',
    ['#c8f6ff', '#2a9de0', '#062e5c'],
    lg('d', '#9ff0ff #33b6f0 #0e6ab8'),
  ),
  'emblem-flame': tile(
    '<path d="M33 6c2 9 12 13 12 26 0 4-1 7-3 9 1-6-3-9-5-11 1 7-4 9-4 14 0 2 1 4 2 5-9-1-15-7-15-16 0-7 4-11 7-14 0 4 2 6 4 7-2-9 1-15 2-20z" fill="url(#fl)" stroke="#7a1500" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M32 30c3 4 6 7 6 12a6 6 0 0 1-12 0c0-4 3-7 6-12z" fill="url(#fi)"/>',
    ['#ffd2a8', '#c2361a', '#3a0806'],
    lg('fl', '#ffe14a #ff8a1f #e23b3b') + lg('fi', '#fffbe0 #ffe14a'),
  ),
  'emblem-crown': tile(
    '<path d="M10 44 8 20l12 10 12-16 12 16 12-10-2 24z" fill="url(#c)" stroke="#6a4000" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<rect x="10" y="44" width="44" height="7" rx="2" fill="url(#c)" stroke="#6a4000" stroke-width="1.2"/>' +
      '<circle cx="32" cy="35" r="3.5" fill="#e23b3b" stroke="#fff" stroke-width="1"/><circle cx="20" cy="38" r="2.5" fill="#3f7cff" stroke="#fff" stroke-width="1"/><circle cx="44" cy="38" r="2.5" fill="#3ddc84" stroke="#fff" stroke-width="1"/>' +
      '<circle cx="8" cy="19" r="2.4" fill="#fff3b0"/><circle cx="32" cy="13" r="2.4" fill="#fff3b0"/><circle cx="56" cy="19" r="2.4" fill="#fff3b0"/>',
    ['#fff1c2', '#b0328a', '#2a0630'],
    lg('c', '#fff6c9 #ffd23f #d98a00'),
  ),
  'emblem-rocket': tile(
    '<path d="M44 10c-12 2-21 12-24 26l8 8c14-3 24-12 26-24 1-5-1-10-10-10z" fill="url(#r)" stroke="#2a3550" stroke-width="1.2"/>' +
      '<circle cx="40" cy="24" r="5" fill="#2bc4ff" stroke="#fff" stroke-width="2"/>' +
      '<path d="M20 36 11 34l7-9 8 1zM28 44l2 9 9-7-1-8z" fill="#e23b3b" stroke="#6a0a0a" stroke-width="1"/>' +
      '<path d="M20 44c-3 0-8 3-10 10 7-2 10-7 10-10z" fill="url(#rf)"/>',
    ['#b8c8ff', '#2a3f9a', '#070c2e'],
    lg('r', '#ffffff #d5dde6 #8a97a8', 1, 1) + lg('rf', '#fffbe0 #ffb02a #ff4a1a'),
  ),
  'emblem-star': tile(
    '<path d="M32 7l7.5 15.5 17 2.5-12.3 12 3 17L32 46l-15.2 8 3-17L7.5 25l17-2.5z" fill="url(#s)" stroke="#7a4a00" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<path d="M32 16l4 9 10 1" stroke="#fffbe0" stroke-width="2" fill="none" stroke-linecap="round" opacity=".9"/>',
    ['#a8ffe0', '#13866a', '#032a22'],
    lg('s', '#fffbe0 #ffd23f #f59300'),
  ),
  'emblem-wheel': tile(
    '<circle cx="32" cy="33" r="22" fill="#1b1d22" stroke="#000" stroke-width="1"/><circle cx="32" cy="33" r="22" fill="none" stroke="#3a3f4a" stroke-width="3" stroke-dasharray="3 3"/>' +
      '<circle cx="32" cy="33" r="13" fill="url(#rim)" stroke="#5a6472" stroke-width="1.2"/>' +
      '<g stroke="#5a6472" stroke-width="2.4" stroke-linecap="round">' +
      [0, 72, 144, 216, 288]
        .map(
          (d) =>
            `<path d="M32 33 L${(32 + 11 * Math.cos((d * Math.PI) / 180)).toFixed(1)} ${(33 + 11 * Math.sin((d * Math.PI) / 180)).toFixed(1)}"/>`,
        )
        .join('') +
      '</g>' +
      '<circle cx="32" cy="33" r="3.5" fill="#e23b3b" stroke="#fff" stroke-width="1"/>',
    ['#ffcf8a', '#b8431a', '#2a0a04'],
    lg('rim', '#ffffff #c6d0dc #7f8c99', 1, 1),
  ),
  'emblem-skull': tile(
    '<path d="M32 9c-12 0-20 8-20 19 0 6 3 10 6 12v7c0 2 2 4 4 4h20c2 0 4-2 4-4v-7c3-2 6-6 6-12 0-11-8-19-20-19z" fill="url(#k)" stroke="#2a2f3a" stroke-width="1.4"/>' +
      '<ellipse cx="24" cy="30" rx="5" ry="5.5" fill="#1b1d22"/><ellipse cx="40" cy="30" rx="5" ry="5.5" fill="#1b1d22"/><path d="M32 35l-3 6h6z" fill="#1b1d22"/>' +
      '<path d="M25 46v5M30 46v5M34 46v5M39 46v5" stroke="#2a2f3a" stroke-width="1.6"/><circle cx="25.5" cy="28.5" r="1.4" fill="#ff3b3b"/><circle cx="41.5" cy="28.5" r="1.4" fill="#ff3b3b"/>',
    ['#9aa7b3', '#2c3140', '#05070c'],
    lg('k', '#ffffff #e6eaf0 #aeb8c4'),
  ),
};
const HUES = [200, 185, 265, 325, 20, 45, 140, 215, 290, 0];
/** A badge with the name's first character on a colour picked from the address. */
export function generatedAvatar(address: string, name: string): string {
  let h = 0;
  for (const c of address) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = HUES[h % HUES.length];
  const first = [...name.trim()][0]?.toUpperCase() ?? '?';
  const safe = first.replace(/[&<>"']/g, '?');
  return tile(
    `<text x="32" y="44" font-family="Montserrat,system-ui,sans-serif" font-size="32" font-style="italic" font-weight="900" fill="#fff" stroke="#000a" stroke-width="1.5" paint-order="stroke" text-anchor="middle">${safe}</text>`,
    [`hsl(${hue} 90% 72%)`, `hsl(${hue} 70% 42%)`, `hsl(${hue} 70% 12%)`],
  );
}
/** The picture for an avatar. `kartIcon` gives the game's own kart renders (null until they exist). */
export function avatarSrc(
  ref: AvatarRef,
  address: string,
  name: string,
  kartIcon: (id: string) => string | null,
): string {
  if (ref.kind === 'nft') return pictureUrl(ref.image);
  if (ref.kind === 'preset') {
    if (ref.id.startsWith('kart-')) {
      const k = kartIcon(ref.id.slice(5));
      if (k) return k;
    }
    if (EMBLEM_ART[ref.id]) return EMBLEM_ART[ref.id];
    if (MASCOTS.some((m) => m.id === ref.id)) return (import.meta.env?.BASE_URL ?? '/') + 'avatars/' + ref.id + '.webp';
  }
  return generatedAvatar(address, name);
}
