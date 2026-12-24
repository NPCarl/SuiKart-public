// None is ever sold. Shared by the game (the profile page offers them), the race
// server (it shows a badge title, head or mark to the others only for a wallet that earned it) and the tests.
import type { BadgeAward } from './awards.ts';
import { SNORKEL_TYPE } from '../net/nftCollections.ts';

/** One badge's set. Colours are the profile's palette values; the rest are ids the game draws. */
export type PerkSet = {
  award: BadgeAward;
  name: string;
  title: { id: string; label: string };
  rim: { colour: string; label: string };
  boost: { colour: string; label: string };
  flame: { id: string; label: string };
  suit: { colour: string; label: string; trim: string };
  banner: { id: string; label: string };
  plate: { id: string; label: string };
  mark: { id: string; label: string };
  horns: readonly { id: string; label: string }[];
  head: { id: string; label: string };
};

export const PERK_SETS: Readonly<Record<BadgeAward, PerkSet>> = {
  'genesis-racer': {
    award: 'genesis-racer',
    name: 'Genesis Racer',
    title: { id: 'genesis-racer', label: 'Genesis Racer' },
    rim: { colour: '#b8860b', label: 'Genesis Gold' },
    boost: { colour: '#fff1c2', label: 'First Light' },
    flame: { id: 'genesis', label: 'Genesis Flame' },
    suit: { colour: '#f4f1e8', label: "Founder's White", trim: '#b8860b' },
    banner: { id: 'gold-foil', label: 'Gold Foil' },
    plate: { id: 'block-zero', label: 'Block Zero' },
    mark: { id: 'genesis', label: 'Gold G' },
    horns: [
      { id: 'horn-ahooga', label: 'Ah-ooga' },
      { id: 'horn-party', label: 'Party Horn' },
      { id: 'horn-rooster', label: 'Rooster' },
    ],
    head: { id: 'genesis-helmet', label: 'Genesis Helmet' },
  },
  'testnet-survivor': {
    award: 'testnet-survivor',
    name: 'Testnet Survivor',
    title: { id: 'testnet-survivor', label: 'Testnet Survivor' },
    rim: { colour: '#f5c400', label: 'Caution Yellow' },
    boost: { colour: '#39ff6a', label: 'Debug Green' },
    flame: { id: 'glitch', label: 'Glitch' },
    suit: { colour: '#ffd21a', label: 'Crash Test', trim: '#15161a' },
    banner: { id: 'hazard-tape', label: 'Hazard Tape' },
    plate: { id: 'hazard', label: 'Hazard Plate' },
    mark: { id: 'testnet', label: 'Wrench' },
    horns: [
      { id: 'horn-kazoo', label: 'Kazoo' },
      { id: 'horn-moo', label: 'Moo' },
      { id: 'horn-goat', label: 'Goat' },
    ],
    head: { id: 'crash-dummy', label: 'Crash-Test Dummy' },
  },
};
export const PERK_LIST: readonly PerkSet[] = Object.values(PERK_SETS);

export const SNORKEL_AWARD = 'snorkel-explorer';
export type HolderAward = typeof SNORKEL_AWARD;
export type HolderSet = {
  award: HolderAward;
  name: string;
  /** The NFT collection's Move type: holding one of these gives the set. */
  collection: string;
  flame: { id: string; label: string };
  banner: { id: string; label: string };
  plate: { id: string; label: string };
};
export const HOLDER_SETS: readonly HolderSet[] = [
  {
    award: SNORKEL_AWARD,
    name: 'Snorkel Explorer',
    collection: SNORKEL_TYPE,
    flame: { id: 'bubble-jet', label: 'Bubble Jet' },
    banner: { id: 'living-reef', label: 'Living Reef' },
    plate: { id: 'reef-plate', label: 'Reef Plate' },
  },
];
/** Every award that unlocks looks: the release badges, then holding an NFT. */
export type LookAward = BadgeAward | HolderAward;

type Slot = 'title' | 'rim' | 'boost' | 'flame' | 'suit' | 'banner' | 'plate' | 'mark' | 'horn' | 'head';
/** A set's values in a slot (one each, except two horns). */
export const setValues = (s: PerkSet, slot: Slot): string[] =>
  slot === 'horn'
    ? s.horns.map((h) => h.id)
    : [slot === 'rim' || slot === 'boost' || slot === 'suit' ? s[slot].colour : s[slot].id];
/** A holder set's values in a slot (it fills only the fire, the nameplate and the Tag plate). */
export const holderValues = (s: HolderSet, slot: Slot): string[] =>
  slot === 'flame' || slot === 'banner' || slot === 'plate' ? [s[slot].id] : [];
/** The award a value needs, or null for a value anyone may use. */
export function perkNeeds(slot: Slot, value: string | undefined | null): LookAward | null {
  if (!value) return null;
  const v = value.toLowerCase();
  for (const s of PERK_LIST) if (setValues(s, slot).some((x) => x.toLowerCase() === v)) return s.award;
  for (const s of HOLDER_SETS) if (holderValues(s, slot).some((x) => x.toLowerCase() === v)) return s.award;
  return null;
}
/** Every value in a slot that belongs to a badge set or a holder set. */
export function perkValues(slot: Slot): string[] {
  return [...PERK_LIST.flatMap((s) => setValues(s, slot)), ...HOLDER_SETS.flatMap((s) => holderValues(s, slot))];
}

/** Driver heads: the pebble everyone has, then the two badge heads. */
export const HEAD_IDS: readonly string[] = ['pebble', ...perkValues('head')];
/** The mark beside the name ('' = none). */
export const MARK_IDS: readonly string[] = ['', ...perkValues('mark')];
export const FLAME_IDS: readonly string[] = ['', ...perkValues('flame')];
/** Tag plate styles ('' = the standard carbon plate). */
export const PLATE_STYLES: readonly string[] = ['', ...perkValues('plate')];

/**
 * What a player shows the others online, with any badge title, head or mark the wallet has not earned taken out.
 * `awards`: the wallet's badges as the release ledger has them.
 */
export function allowedCard<T extends { title?: string; head?: string; mark?: string }>(
  card: T,
  awards: ReadonlySet<string>,
): T {
  const out = { ...card };
  for (const slot of ['title', 'head', 'mark'] as const) {
    const need = perkNeeds(slot, out[slot]);
    if (need && !awards.has(need)) delete out[slot];
  }
  return out;
}
/** Whether a card asks for anything a badge must unlock (so the server has to look the wallet up first). */
export function cardNeedsAwards(card: { title?: string; head?: string; mark?: string }): boolean {
  return !!(perkNeeds('title', card.title) || perkNeeds('head', card.head) || perkNeeds('mark', card.mark));
}
