// Item names, colours and icons. Pure strings (no DOM, no three.js), so scripts can render the icons too:
//   node --experimental-strip-types scripts/item-icons.mjs out-dir
// Each icon is a picture of the thing itself, drawn as SVG: a hook, a wave, a ghost, a bubble.
import {
  ITEM_TOW_HOOK,
  ITEM_BACKWASH,
  ITEM_JAMMER,
  ITEM_PHASE_SHIFT,
  ITEM_BUBBLE_TRAP,
  ITEM_BUBBLE_SHIELD,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
} from '../../shared/sim/items.ts';

/** One colour per item id (index 0 unused): the pickup, the HUD icon and the effect all share it. */
export const ITEM_COLORS: readonly string[] = [
  '#000000',
  '#ff9a3c',
  '#35d0ff',
  '#ffe14a',
  '#b9a7ff',
  '#ff7ab8',
  '#6ee58f',
  '#eef1ff',
  '#4a7dff',
];
/** Names shown to the player. (The Jammer and Phase Shift keep those names in code, logs and sound files.) */
export const ITEM_LABELS: readonly string[] = [
  '',
  'Tow Hook',
  'Backwash',
  'Short Circuit',
  'Ghost',
  'Bubble Trap',
  'Bubble Shield',
  'Squid Ink',
  'Whirlpool',
];
/** What a tap and a hold do, for the help screen. */
export const ITEM_HELP: readonly { tap: string; hold: string }[] = [
  { tap: '', hold: '' },
  { tap: 'hooks the kart ahead: it pulls you in, then slingshots you', hold: 'a longer line that reaches further' },
  { tap: 'a wide burst of water that slows karts right behind you', hold: 'a long narrow trail' },
  { tap: 'karts near you get no boosts for a few seconds', hold: 'a wider, shorter pulse' },
  { tap: 'ghost through hazards, karts and items', hold: 'a short ghost dash with a boost' },
  { tap: 'drops a bubble behind you; a kart that hits it floats helplessly', hold: 'lobs it ahead' },
  { tap: 'pops the next thing that hits you', hold: 'bursts it now, shoving karts beside you away' },
  { tap: 'inks the screens of the karts ahead', hold: 'inks the karts behind' },
  { tap: 'drops a whirlpool behind you that drags karts in', hold: 'lobs it ahead' },
];
/** Short reminders shown when the player picks an item up: what a tap does, what a hold does. */
export const ITEM_HINTS: readonly { tap: string; hold: string }[] = [
  { tap: '', hold: '' },
  { tap: 'hook the kart ahead', hold: 'long line' },
  { tap: 'wide burst behind', hold: 'long trail' },
  { tap: 'no boosts nearby', hold: 'wide pulse' },
  { tap: 'ghost', hold: 'ghost dash' },
  { tap: 'drop behind', hold: 'lob ahead' },
  { tap: 'shield', hold: 'burst' },
  { tap: 'ink karts ahead', hold: 'ink karts behind' },
  { tap: 'drop behind', hold: 'lob ahead' },
];
/** What the player is told when an item catches them (by item id). */
export const ITEM_HIT_WORDS: readonly string[] = [
  '',
  'HOOKED',
  'SOAKED',
  'SHORT CIRCUIT',
  '',
  'BUBBLED',
  'SHOVED',
  'INKED',
  'WHIRLPOOL',
];
export const GOLD_COLOR = '#ffcf3a';
const INK = '#0b2233';

/** The glyph of an item on a 128 x 128 canvas, drawn in colour `c` (`bg` shows through for eyes and gaps). */
function glyph(item: number, c: string, bg: string): string {
  const stroke = (d: string, w = 11) =>
    `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const fill = (d: string) => `<path d="${d}" fill="${c}"/>`;
  const dot = (x: number, y: number, r: number, col = c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${col}"/>`;
  switch (item) {
    case ITEM_TOW_HOOK:
      // A tow hook on its rope: eye, shank, and the hook curling up to a barbed point.
      return (
        `<circle cx="70" cy="27" r="10" fill="none" stroke="${c}" stroke-width="9"/>` +
        stroke('M70 38 V76 A23 23 0 0 1 24 76 V62', 12) +
        fill('M24 40 L41 66 H7 Z') +
        stroke('M79 20 L104 8', 7) +
        stroke('M96 30 L112 24', 7)
      );
    case ITEM_BACKWASH:
      // A wave curling over, with spray.
      return (
        fill(
          'M10 104 C22 104 26 80 40 60 C56 36 86 28 104 44 C116 56 112 74 98 78 C88 80 80 72 84 64 C74 62 66 72 68 84 C70 96 84 104 118 104 Z',
        ) +
        dot(100, 26, 6) +
        dot(116, 40, 4.5) +
        dot(84, 16, 4.5)
      );
    case ITEM_JAMMER:
      // A lightning bolt inside a "no" sign: no boosts.
      return (
        `<circle cx="64" cy="64" r="47" fill="none" stroke="${c}" stroke-width="9"/>` +
        stroke('M31 97 L97 31', 9) +
        `<path d="M72 22 L40 68 H60 L52 106 L90 56 H68 Z" fill="${c}" stroke="${bg}" stroke-width="7" stroke-linejoin="round" paint-order="stroke"/>`
      );
    case ITEM_PHASE_SHIFT:
      // A ghost.
      return (
        fill('M30 110 V58 A34 34 0 0 1 98 58 V110 L86.7 99 L75.3 110 L64 99 L52.7 110 L41.3 99 Z') +
        `<ellipse cx="52" cy="58" rx="7" ry="10" fill="${bg}"/><ellipse cx="78" cy="58" rx="7" ry="10" fill="${bg}"/>`
      );
    case ITEM_BUBBLE_TRAP:
      // A big bubble sitting on the road, with a warning mark inside.
      return (
        `<circle cx="64" cy="56" r="38" fill="none" stroke="${c}" stroke-width="10"/>` +
        stroke('M40 40 A28 28 0 0 1 56 28', 7) +
        stroke('M64 38 V62', 11) +
        dot(64, 78, 6.5) +
        `<ellipse cx="64" cy="112" rx="30" ry="6" fill="${c}"/>`
      );
    case ITEM_BUBBLE_SHIELD:
      // A shield, glossy like a bubble.
      return (
        stroke('M64 12 L104 26 V60 C104 86 88 106 64 116 C40 106 24 86 24 60 V26 Z', 10) +
        stroke('M46 64 L59 78 L84 48', 11)
      );
    case ITEM_SQUID_INK:
      // A splat of ink, dripping.
      return (
        dot(62, 56, 31) +
        dot(30, 42, 11) +
        dot(42, 22, 9) +
        dot(92, 30, 13) +
        dot(100, 64, 10) +
        dot(26, 74, 9) +
        dot(74, 16, 6) +
        dot(112, 44, 5) +
        dot(14, 56, 5) +
        fill('M40 76 H54 V104 A7 7 0 0 1 40 104 Z') +
        fill('M66 80 H80 V114 A7 7 0 0 1 66 114 Z') +
        fill('M86 72 H98 V92 A6 6 0 0 1 86 92 Z')
      );
    case ITEM_WHIRLPOOL: {
      // A spiral of water.
      let d = '';
      for (let i = 0; i <= 64; i++) {
        const t = i / 64,
          a = t * Math.PI * 4.6 - 1.2,
          r = 5 + t * 45;
        d += (i ? ' L' : 'M') + (64 + Math.cos(a) * r).toFixed(1) + ' ' + (64 + Math.sin(a) * r).toFixed(1);
      }
      return stroke(d, 10);
    }
  }
  return '';
}

/**
 * An item's icon as an SVG document: a tile in the item's colour with a dark glyph, so its colour reads from
 * far down the road. `disc`: a round tile (the pickup's face). `gold`: a gold rim (the catch-up version).
 */
export function itemIconSvg(item: number, opts: { disc?: boolean; gold?: boolean } = {}): string {
  const tint = ITEM_COLORS[item] ?? '#ffffff',
    rim = opts.gold ? GOLD_COLOR : '#ffffff';
  const tile = opts.disc
    ? `<circle cx="64" cy="64" r="${opts.gold ? 57 : 59}" fill="${tint}" stroke="${rim}" stroke-width="${opts.gold ? 10 : 7}"/>`
    : `<rect x="${opts.gold ? 7 : 5}" y="${opts.gold ? 7 : 5}" width="${opts.gold ? 114 : 118}" height="${opts.gold ? 114 : 118}" rx="24" fill="${tint}" stroke="${rim}" stroke-width="${opts.gold ? 10 : 7}"/>`;
  // The glyph sits a little smaller than the tile so nothing touches the rim.
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">${tile}` +
    `<g transform="translate(64 64) scale(.78) translate(-64 -64)">${glyph(item, INK, tint)}</g></svg>`
  );
}
/** The icon as a data URL (for <img> and for loading into a texture). */
export function itemIconUrl(item: number, opts: { disc?: boolean; gold?: boolean } = {}): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(itemIconSvg(item, opts));
}
