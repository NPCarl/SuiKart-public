// Item system: ids, tuning and the pickup rows.
// Design and owner decisions: Pure data and pure functions only, so the server, every client
// and the renderer read the same numbers. The rules themselves run inside stepRace() (race.ts).
//
// - One item button, one item held at a time. A tap uses the item; holding the button uses its second form.
//   2026-11-21: cycling pickups), so you time your grab. No luck: the order comes from the race seed and the
//   race clock, and you can see what is showing and what comes next.
// - Catch-up without luck: a kart in the back half of the field takes a gold version of the item.
// - Every race is an items race or a no-items race (RaceConfig.items). With items off none of this runs.
import { rngNext } from './rng.ts';
import { SPEED_SCALE as S } from './kartStats.ts';

export const ITEM_NONE = 0;
export const ITEM_TOW_HOOK = 1;
export const ITEM_BACKWASH = 2;
export const ITEM_JAMMER = 3;
export const ITEM_PHASE_SHIFT = 4;
export const ITEM_BUBBLE_TRAP = 5;
export const ITEM_BUBBLE_SHIELD = 6;
export const ITEM_SQUID_INK = 7;
export const ITEM_WHIRLPOOL = 8;
/** Number of real items (ids 1..ITEM_COUNT). */
export const ITEM_COUNT = 8;
/** Catalog names by item id (sound files, icons and logs use these). */
export const ITEM_NAMES: readonly string[] = [
  'none',
  'tow-hook',
  'backwash',
  'jammer',
  'phase-shift',
  'bubble-trap',
  'bubble-shield',
  'squid-ink',
  'whirlpool',
];

/**
 * 'itemPickup' and 'itemUse' events carry the item id in the low bits of `intensity`, plus these flags:
 * gold = the catch-up version, hold = the button was held (the item's second form).
 */
export const ITEM_ID_MASK = 15;
export const ITEM_FLAG_GOLD = 16;
export const ITEM_FLAG_HOLD = 32;

/** Every item, in id order: what the pickups flip through. */
export const ITEM_LIST: readonly number[] = [
  ITEM_TOW_HOOK,
  ITEM_BACKWASH,
  ITEM_JAMMER,
  ITEM_PHASE_SHIFT,
  ITEM_BUBBLE_TRAP,
  ITEM_BUBBLE_SHIELD,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
];

// ------------------------------------------------------------------ pickups
/** Pickups in a row, side by side across the road. Slot 0 is the driver's left. */
export const PICKUPS_PER_ROW = 4;
/** A pickup taken by a kart is gone for everyone and comes back this much later. */
export const PICKUP_RESPAWN_SECONDS = 3;
/**
 * A kart takes a pickup when its centre crosses the row within this distance of it (kart radius 1.75 m + 0.8 m).
 * This is the reach for a neighbour: a kart always takes the pickup whose share of the row it crosses (see
 * pickupSlotFor), however wide the road, so there are no gaps between pickups.
 */
export const PICKUP_REACH = 2.55;
/**
 * A kart in the air still takes a pickup while it is no higher than this above the road (m). The pickup's frame
 * stands about 0.5-2.5 m up, so a kart hopping a roller or bouncing on landing drives through it; one flying a
 * real jump goes over the top. (2026-11-22: Sno-Fi's last row sits just past the ridge roller, and every kart
 * crossed it still in the air, so nobody could take an item there.)
 */
export const PICKUP_FLY_HEIGHT = 2.5;
/** The outermost pickups sit this far inside the road edge (clear of the edge strip). */
export const PICKUP_EDGE_MARGIN = 2.5;
/** Every pickup shows one item for this long, then flips to the next (ticks at 60 a second). */
export const ITEM_BEAT_SECONDS = 2;
export const ITEM_BEAT_TICKS = ITEM_BEAT_SECONDS * 60;
/** Hold the item button this many ticks for an item's second form; release sooner for a tap. */
export const ITEM_HOLD_TICKS = 21;

/** KartState.fx bits: effects other karts' items are having on this kart right now (recomputed every tick). */
export const FX_TOWED = 1;
export const FX_IN_WASH = 2;
export const FX_JAMMED = 4;
export const FX_WHIRL = 8;

/** KartState.vr bits: which form of a running effect this kart started. */
export const VR_TOW_LONG = 1;
export const VR_WASH_LONG = 2;
export const VR_JAM_WIDE = 4;
/** A gold Bubble Shield still has its second hit. */
export const VR_SHIELD_DOUBLE = 8;

/** Gold items: times and reaches are this much longer. */
export const GOLD_SCALE = 1.5;

/** The numbers items play with (distances in metres, times in seconds). */
export const ITEM_TUNING = {
  /** Tow Hook (tap): nearest kart ahead within `towRange` on your level; the line snaps past `towSnap`. */
  towRange: 35,
  towSnap: 45,
  towSeconds: 2,
  /** Tow Hook (hold), the long line: reaches further, lasts a shorter time. */
  towLongRange: 60,
  towLongSnap: 75,
  towLongSeconds: 1.4,
  /** Top-speed multipliers while the line holds: the hooker is pulled, the target drags. */
  towPullCap: 1.2,
  towDragCap: 0.95,
  /** Extra acceleration toward the raised cap while being pulled (m/s^2). */
  get towPullAccel() {
    return 4 * S * S;
  },
  /** Slingshot when the line runs its full time (or straight away with no target): drift-boost power. */
  towSlingSeconds: 0.5,
  /** Backwash (tap), the burst: short and wide. Lengths are behind the kart, half widths centre to centre. */
  washSeconds: 2.5,
  washLength: 14,
  washHalfWidth: 4.5,
  /** Backwash (hold), the trail: long and narrow. */
  washLongSeconds: 5,
  washLongLength: 22,
  washLongHalfWidth: 2.5,
  washCap: 0.8,
  /** Kick when nobody is in the water at the press: drift-boost power. */
  washKickSeconds: 0.4,
  /** Jammer (tap): other karts within this radius get no boosts. */
  jamSeconds: 5,
  jamRadius: 25,
  /** Jammer (hold), the wide pulse: bigger, shorter. */
  jamWideSeconds: 2.5,
  jamWideRadius: 40,
  /** Phase Shift (tap). */
  phaseSeconds: 4,
  /** Phase Shift (hold), the dash: a shorter ghost with a drift-power boost. */
  phaseDashSeconds: 2,
  phaseDashBoost: 0.6,
  /** Bubble Trap: a bubble this big sits on the road this long. A kart that touches it floats. */
  trapRadius: 1.6,
  trapGoldRadius: 2.4,
  trapSeconds: 20,
  /** Floating: no gas, brakes or steering for this long, and the kart's speed is cut to this at once. */
  trapFloat: 1.3,
  trapGoldFloatScale: 1.3,
  trapSlow: 0.7,
  /** Bubble Shield: lasts this long and pops the next thing that hits you. */
  shieldSeconds: 8,
  /** After a pop nothing else can hit the kart for this long (so the thing that popped it does not land anyway). */
  guardSeconds: 1.5,
  /** Bubble Shield (hold), the burst: karts this close are shoved away and lose a little speed. */
  burstRadius: 9,
  get burstKnock() {
    return 14 * S;
  },
  burstSlow: 0.92,
  /** Squid Ink: karts ahead within `inkRange` (tap) or behind within `inkBackRange` (hold) are inked this long. */
  inkSeconds: 3.5,
  inkRange: 80,
  inkBackRange: 45,
  /**
   * Whirlpool: sits on the road this long. Karts inside are dragged toward its centre, and the deeper in they
   * are the slower they go: top speed x`whirlRimCap` at the rim down to x`whirlCap` at the centre, with speed
   * above that bled off at `whirlBleed` (m/s^2). Skirt the edge and it costs little; drive through the middle and it bites.
   */
  whirlRadius: 8,
  whirlGoldRadius: 10,
  whirlSeconds: 8,
  get whirlPull() {
    return 8 * S;
  },
  whirlRimCap: 0.9,
  whirlCap: 0.42,
  get whirlBleed() {
    return 26 * S * S;
  },
  /** Things placed on the road (Bubble Trap, Whirlpool): dropped this far behind (tap) or lobbed this far ahead (hold). */
  dropBehind: 6,
  lobAhead: 32,
  /** A lobbed drop is in the air this long before it lands and works. */
  lobSeconds: 0.7,
  /** Whoever placed a drop cannot be caught by it for this long. */
  dropOwnerImmune: 3,
};
export type ItemTuning = typeof ITEM_TUNING;
/** At most this many drops lie on the road at once; the oldest goes when another is placed. */
export const MAX_DROPS = 16;

/** Something a kart placed on the road: a Bubble Trap or a Whirlpool. */
export type DropState = {
  /** ITEM_BUBBLE_TRAP or ITEM_WHIRLPOOL. */
  kind: number;
  /** Where it sits (or will land). */
  x: number;
  y: number;
  z: number;
  /** Where it was thrown from (equal to x,y,z for one dropped behind). */
  ox: number;
  oy: number;
  oz: number;
  /** Kart index that placed it. */
  owner: number;
  /** Ticks: placed, lands and starts working, gone. */
  born: number;
  live: number;
  until: number;
  /** 1 = the gold version. */
  gold: number;
};
export function dropRadius(d: { kind: number; gold: number }, t: ItemTuning): number {
  return d.kind === ITEM_WHIRLPOOL
    ? d.gold
      ? t.whirlGoldRadius
      : t.whirlRadius
    : d.gold
      ? t.trapGoldRadius
      : t.trapRadius;
}

const cycles = new Map<string, readonly number[]>();
/**
 * The order one row's pickups flip through the items: a seeded shuffle, fixed for the whole race.
 * Which item shows when is decided by the race seed and the race clock, never by chance during the race.
 */
export function rowCycle(itemSeed: number, row: number): readonly number[] {
  const key = itemSeed + ':' + row;
  let order = cycles.get(key);
  if (order) return order;
  const list = [...ITEM_LIST];
  let state = (itemSeed ^ Math.imul(row + 1, 0x9e3779b1)) >>> 0 || 0x9e3779b9;
  // Fisher-Yates with the sim's own generator (never Math.random).
  for (let i = list.length - 1; i > 0; i--) {
    const r = rngNext(state);
    state = r.state;
    const j = Math.floor(r.value * (i + 1));
    const t = list[i];
    list[i] = list[j];
    list[j] = t;
  }
  if (cycles.size > 64) cycles.clear();
  cycles.set(key, (order = list));
  return order;
}

/**
 * The item a pickup shows on a tick. All pickups flip together on the beat; the pickups of a row are spread
 * round the cycle, so a row never shows the same item twice and every item is on show somewhere in the row
 * within two beats.
 */
export function pickupItemAt(itemSeed: number, row: number, slot: number, tick: number): number {
  const cycle = rowCycle(itemSeed, row),
    n = cycle.length;
  const step = Math.max(1, Math.floor(n / PICKUPS_PER_ROW));
  return cycle[(Math.floor(Math.max(0, tick) / ITEM_BEAT_TICKS) + slot * step) % n];
}

/** Lateral of each pickup in a row on a road of half width `halfWidth`, slot 0 (driver's left) first. */
export function pickupLaterals(halfWidth: number): number[] {
  // +lateral is the driver's left (see track.ts).
  const reach = Math.max(0, halfWidth - PICKUP_EDGE_MARGIN);
  return Array.from({ length: PICKUPS_PER_ROW }, (_, i) => reach * (1 - (2 * i) / (PICKUPS_PER_ROW - 1)));
}

export function pickupSlotFor(lats: readonly number[], lateral: number, isThere: (slot: number) => boolean): number {
  let own = -1;
  for (let slot = 0; slot < lats.length; slot++)
    if (own < 0 || Math.abs(lateral - lats[slot]) < Math.abs(lateral - lats[own])) own = slot;
  if (own >= 0 && isThere(own)) return own;
  let best = -1,
    bestDist = PICKUP_REACH;
  for (let slot = 0; slot < lats.length; slot++) {
    if (!isThere(slot)) continue;
    const dist = Math.abs(lateral - lats[slot]);
    if (dist <= bestDist) {
      best = slot;
      bestDist = dist;
    }
  }
  return best;
}

/** Catch-up: the best race position (1-based) that takes gold items in a field of `karts`. None alone. */
export function goldFromPosition(karts: number): number {
  return Math.max(2, Math.floor(karts / 2) + 1);
}
