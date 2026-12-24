// A wallet's profile (version 1). Pure: parseProfile() never trusts storage, so a hand-edited or
// corrupted save loads as defaults rather than breaking the game. Tested in scripts/test-profile.mjs.
import { parseControls, type ControlsConfig } from '../input/bindings.ts';
import { parseFreeLayout, type FreeLayout } from '../input/touch.ts';
import { checkName, checkPlate, defaultName } from './nameRules.ts';
import { parseRecord, emptyRecord, unlockedTitles, NO_TITLE, type Record_ } from './record.ts';
import { COUNTRY_CODES } from './countries.ts';
import { canonicalTrackId } from '../../shared/net/legacyTrackIds.ts';
import { RACE_CLASSES, type RaceClass } from '../../shared/sim/leverage.ts';
import { ALL_KART_IDS } from '../../shared/sim/kartStats.ts';
import { defaultDash, parseDash, type DashSettings } from '../hud/dashSettings.ts';
import { perkValues, HEAD_IDS, MARK_IDS, FLAME_IDS, PLATE_STYLES } from '../../shared/progression/perks.ts';

export const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;

export type AvatarRef =
  | { kind: 'generated' }
  | { kind: 'preset'; id: string }
  | { kind: 'nft'; objectId: string; type: string; image: string; name: string };
/** `kart`: the kart preselected on the kart screen ('' = the last one raced, kept in `lastKart`). */
/** `suit`: the driver's suit colour. */
/**
 * The Reward slots (shared/progression/perks.ts): `flame` the double-tap fire ('' = the boost colour), `head`
 * the driver's head, `mark` the small mark beside the name, `plateStyle` the Tag plate ('' = carbon). A badge's values
 * are offered on the profile page only once it is earned; the race server shows a badge head or mark to the others
 * only for a wallet that earned it.
 */
export type Look = {
  kart: string;
  lastKart: string;
  rim: string;
  boost: string;
  suit: string;
  plate: string;
  horn: string;
  banner: string;
  flame: string;
  head: string;
  mark: string;
  plateStyle: string;
};
export type Profile = {
  v: 1;
  address: string;
  /** `title`: a title id from record.ts, or '' for no title at all. */
  identity: { name: string; title: string; country: string; avatar: AvatarRef; suins: string; showSuins: boolean };
  look: Look;
  controls: ControlsConfig;
  /** Where this wallet put the touch buttons (null = the standard places). Size, steering and the rest are device settings. */
  touchLayout: FreeLayout | null;
  /** The same for a phone held upright, which keeps its own places (null = the standard places). */
  touchLayoutUpright: FreeLayout | null;
  /** The race dashboard: speed in km/h or mph, how solid the glass is, its size and what it shows. */
  dash: DashSettings;
  record: Record_;
  /**
   * Offline progress: the tracks (sim ids) this wallet has won on offline, per Leverage class (each one opens the
   * next track) and on Pump (no ladder: Pump wins unlock karts, src/profile/unlocks.ts).
   */
  offline: { beaten: Record<RaceClass, string[]> };
  /** On-chain trophy prompts: 'new' prompts for uncollected podium trophies; 'off' disables all prompts & minting. */
  trophies: { mode: TrophyMode };
  meta: { createdAt: number; updatedAt: number; onboarded: boolean };
};
export type TrophyMode = 'new' | 'off';

export const KART_COLOURS: readonly string[] = [
  '',
  '#f2f4f8',
  '#1b1d22',
  '#e23b3b',
  '#ff8a1f',
  '#ffd23f',
  '#3ddc84',
  '#24c6dc',
  '#3f7cff',
  '#a259ff',
  '#ff5fa2',
];
export const RIM_COLOURS = KART_COLOURS;
export const BOOST_COLOURS = KART_COLOURS;
/** The driver's suit: the same palette, in the same order. */
export const SUIT_COLOURS = KART_COLOURS;
/** Boost colours saved before the two palettes were made one: each moves to its match in KART_COLOURS. */
const OLD_BOOST: Record<string, string> = {
  '#ff7a1a': '#ff8a1f',
  '#24e0ff': '#24c6dc',
  '#b06bff': '#a259ff',
  '#ff4fa0': '#ff5fa2',
  '#ffffff': '#f2f4f8',
  '#ff3b3b': '#e23b3b',
};
const OLD_RIM: Record<string, string> = { '#d9a521': '#b8860b' };
export const HORNS: readonly string[] = [
  'horn-beep',
  'horn-clown',
  'horn-air',
  'horn-foghorn',
  'horn-bubble',
  'horn-fanfare',
];
/** Nameplate colours, in dropdown order (profile/banners.ts holds how each looks). The first eight are the originals. */
export const BANNERS: readonly string[] = [
  'reef',
  'sui',
  'storm',
  'night',
  'snow',
  'mint',
  'lime',
  'gold',
  'sunset',
  'flame',
  'rose',
  'neon',
  'grape',
  'carbon',
];
/** Values a profile may hold: everyone's, plus the initial-release sets (shown only to wallets that earned them). */
const ANY_RIM = [...RIM_COLOURS, ...perkValues('rim')],
  ANY_BOOST = [...BOOST_COLOURS, ...perkValues('boost')],
  ANY_SUIT = [...SUIT_COLOURS, ...perkValues('suit')],
  ANY_HORN = [...HORNS, ...perkValues('horn')],
  ANY_BANNER = [...BANNERS, ...perkValues('banner')];
/** Every kart a profile may name (the six everyone has, then the ones unlocked in Single Player). */
export const KART_IDS: readonly string[] = ALL_KART_IDS;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;

export { defaultName };
export function needsName(p: Profile): boolean {
  return !p.meta.onboarded || p.identity.name === defaultName(p.address);
}
export function defaultLook(): Look {
  return {
    kart: '',
    lastKart: '',
    rim: '',
    boost: '',
    suit: '',
    plate: '',
    horn: 'horn-beep',
    banner: 'reef',
    flame: '',
    head: 'pebble',
    mark: '',
    plateStyle: '',
  };
}
export function defaultProfile(address: string, now = Date.now()): Profile {
  return {
    v: 1,
    address,
    identity: {
      name: defaultName(address),
      title: 'rookie',
      country: '',
      avatar: { kind: 'generated' },
      suins: '',
      showSuins: true,
    },
    look: defaultLook(),
    controls: parseControls(null),
    touchLayout: null,
    touchLayoutUpright: null,
    dash: defaultDash(),
    record: emptyRecord(),
    offline: emptyOffline(),
    trophies: { mode: 'new' },
    meta: { createdAt: now, updatedAt: now, onboarded: false },
  };
}

function parseAvatar(raw: unknown): AvatarRef {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (r.kind === 'preset' && typeof r.id === 'string' && /^[a-z0-9:-]{1,32}$/.test(r.id))
    return { kind: 'preset', id: r.id };
  if (
    r.kind === 'nft' &&
    typeof r.objectId === 'string' &&
    SUI_ADDRESS.test(r.objectId) &&
    typeof r.type === 'string' &&
    r.type.length <= 300 &&
    typeof r.image === 'string'
  ) {
    const image = safeImageUrl(r.image);
    if (image) return { kind: 'nft', objectId: r.objectId, type: r.type, image, name: str(r.name, 60) };
  }
  return { kind: 'generated' };
}
export { IPFS_GATEWAYS, ipfsPath, safeImageUrl } from '../../shared/net/pictures.ts';
import { IPFS_GATEWAYS, safeImageUrl } from '../../shared/net/pictures.ts';
/** The same IPFS picture on the next gateway down the list, or null (not on IPFS, or no gateway left). */
export function nextImageUrl(u: string): string | null {
  const i = IPFS_GATEWAYS.findIndex((g) => u.startsWith(g));
  return i >= 0 && i + 1 < IPFS_GATEWAYS.length ? IPFS_GATEWAYS[i + 1] + u.slice(IPFS_GATEWAYS[i].length) : null;
}
function parseLook(raw: unknown): Look {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // Letters, digits or both: "808" is a plate. Cleaned first, then cut to length.
  const checked = checkPlate(str(r.plate, 24)),
    plate = checked.ok ? checked.value : '';
  return {
    kart: oneOf(r.kart, KART_IDS, '' as string),
    lastKart: oneOf(r.lastKart, KART_IDS, '' as string),
    rim: oneOf(typeof r.rim === 'string' ? (OLD_RIM[r.rim] ?? r.rim) : r.rim, ANY_RIM, ''),
    boost: oneOf(typeof r.boost === 'string' ? (OLD_BOOST[r.boost] ?? r.boost) : r.boost, ANY_BOOST, ''),
    suit: oneOf(r.suit, ANY_SUIT, ''),
    plate,
    horn: oneOf(r.horn, ANY_HORN, 'horn-beep'),
    banner: oneOf(r.banner, ANY_BANNER, 'reef'),
    flame: oneOf(r.flame, FLAME_IDS, ''),
    head: oneOf(r.head, HEAD_IDS, 'pebble'),
    mark: oneOf(r.mark, MARK_IDS, ''),
    plateStyle: oneOf(r.plateStyle, PLATE_STYLES, ''),
  };
}
export function emptyOffline(): Profile['offline'] {
  return { beaten: { '5x': [], '20x': [], '50x': [], '100x': [], pump: [] } };
}
/**
 * Offline progress. A profile saved before tracks had to be unlocked keeps every track it has a win on; one saved
 * before Leverage (a plain list) keeps it as its 20x progress.
 */
function parseOffline(raw: unknown, record: Record_): Profile['offline'] {
  const out = emptyOffline();
  const r = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null;
  if (!r || r.beaten === undefined) {
    out.beaten['20x'] = Object.keys(record.tracks).filter((id) => record.tracks[id].wins > 0);
    return out;
  }
  // Track ids saved before the 2026-11-22 renames are moved to the new ids.
  const list = (v: unknown) => {
    const beaten: string[] = [];
    if (Array.isArray(v))
      for (const raw of v) {
        if (typeof raw !== 'string' || !/^[a-z0-9-]{1,40}$/.test(raw)) continue;
        const id = canonicalTrackId(raw);
        if (!beaten.includes(id) && beaten.length < 40) beaten.push(id);
      }
    return beaten;
  };
  if (Array.isArray(r.beaten)) {
    out.beaten['20x'] = list(r.beaten);
    return out;
  }
  const b = r.beaten as Record<string, unknown>;
  for (const id of RACE_CLASSES) out.beaten[id] = list(b?.[id]);
  // Pump wins were only kept in the record before 2026-11-23. A track never won online had all its wins offline,
  // so its Pump wins count as offline wins too.
  if (b?.pump === undefined)
    for (const [id, t] of Object.entries(record.tracks))
      if ((t.classWins.pump ?? 0) > 0 && t.onlineWins === 0 && !out.beaten.pump.includes(id)) out.beaten.pump.push(id);
  return out;
}

export function parseProfile(raw: unknown, address: string, now = Date.now()): Profile {
  const base = defaultProfile(address, now);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const id = (r.identity && typeof r.identity === 'object' ? r.identity : {}) as Record<string, unknown>;
  // accepts them only from the admin wallet, and the race server shows them only for it.
  const name = checkName(str(id.name, 64), { owner: true });
  const record = parseRecord(r.record);
  // A title needs its badge. No title at all ('') is always allowed. A initial-release title is kept as saved: the profile
  // page offers it only to a wallet that earned it, and the race server shows it to the others only then.
  const unlocked = [...unlockedTitles(record).map((t) => t.id), ...perkValues('title'), NO_TITLE];
  const meta = (r.meta && typeof r.meta === 'object' ? r.meta : {}) as Record<string, unknown>;
  const suins = str(id.suins, 80).toLowerCase();
  return {
    v: 1,
    address,
    identity: {
      name: name.ok ? name.value : base.identity.name,
      title: oneOf(id.title, unlocked, 'rookie'),
      country: oneOf(id.country, COUNTRY_CODES, ''),
      avatar: parseAvatar(id.avatar),
      suins:
        /^[a-z0-9.-]{1,76}\.sui$/.test(suins) || (/^@?[a-z0-9.-]{1,76}$/.test(suins) && suins.includes('.'))
          ? suins
          : '',
      showSuins: id.showSuins !== false,
    },
    look: parseLook(r.look),
    controls: parseControls(r.controls),
    touchLayout: parseFreeLayout(r.touchLayout),
    touchLayoutUpright: parseFreeLayout(r.touchLayoutUpright),
    dash: parseDash(r.dash),
    record,
    offline: parseOffline(r.offline, record),
    trophies: {
      mode:
        r.trophies && typeof r.trophies === 'object' && (r.trophies as Record<string, unknown>).mode === 'off'
          ? 'off'
          : 'new',
    },
    meta: {
      createdAt: num(meta.createdAt, now),
      updatedAt: num(meta.updatedAt, now),
      onboarded: meta.onboarded === true,
    },
  };
}
/** Regional-indicator flag for a country code ("" for none). */
export function flag(code: string): string {
  return /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '';
}
