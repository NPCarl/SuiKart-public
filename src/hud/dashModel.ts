// The numbers behind the race dashboard that the sim does not hand over directly: time gaps between karts,
// the live lap delta, what is acting on the player's kart, and whether the kart behind holds something that
// can reach forward. Pure functions and small classes over the shared sim's race state, so they are tested
// headless (scripts/test-dash.mjs). Nothing here changes the race.
import { ranking, TICK_RATE, type KartState, type RaceState } from '../../shared/sim/race.ts';
import {
  FX_TOWED,
  FX_IN_WASH,
  FX_JAMMED,
  FX_WHIRL,
  ITEM_TOW_HOOK,
  ITEM_JAMMER,
  ITEM_BUBBLE_TRAP,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
} from '../../shared/sim/items.ts';

/** Samples per lap kept for gaps and lap deltas. */
export const SPLITS = 64;

/**
 * When every kart passed each point of the race. The gap from one kart to the kart ahead is then a real time:
 * how long ago the kart ahead was where this kart is now.
 */
export class RaceTimeline {
  private hist: Float64Array[] = [];
  private filled: number[] = [];
  reset(karts: number, laps: number): void {
    this.hist = Array.from({ length: karts }, () => new Float64Array(laps * SPLITS + 2).fill(NaN));
    this.filled = Array.from({ length: karts }, () => -1);
  }
  /** Call after every tick. */
  note(race: RaceState): void {
    if (this.hist.length !== race.karts.length) this.reset(race.karts.length, race.laps);
    for (let i = 0; i < race.karts.length; i++) {
      const h = this.hist[i],
        at = Math.min(h.length - 1, Math.floor(Math.max(0, race.karts[i].total) * SPLITS));
      if (race.karts[i].total < 0) continue;
      for (let b = this.filled[i] + 1; b <= at; b++) h[b] = race.tick;
      if (at > this.filled[i]) this.filled[i] = at;
    }
  }
  /** The tick on which kart `k` passed `total` laps (between samples: a straight line), or null if not known. */
  passedAt(k: number, total: number): number | null {
    const h = this.hist[k];
    if (!h || total < 0) return null;
    const pos = total * SPLITS,
      i = Math.floor(pos);
    if (i > this.filled[k]) return null;
    const a = h[i],
      b = i + 1 <= this.filled[k] ? h[i + 1] : NaN;
    if (Number.isNaN(a)) return null;
    return Number.isNaN(b) ? a : a + (b - a) * (pos - i);
  }
  /** Seconds between two karts: how long ago `ahead` was where `behind` is now. Never negative. */
  gap(race: RaceState, ahead: number, behind: number): number | null {
    const a = race.karts[ahead],
      b = race.karts[behind];
    if (!a || !b) return null;
    const at = this.passedAt(ahead, b.total);
    if (at !== null) return Math.max(0, (race.tick - at) / TICK_RATE);
    // Before the start line (or with no history yet): the distance between them at the follower's speed.
    const metres = Math.max(0, a.total - b.total) * race.track.length;
    return metres / Math.max(8, b.speed);
  }
}

/** The player's lap against their best lap of this race, sampled at the same points of the lap. */
export class LapSplits {
  private best: Float64Array | null = null;
  private bestTicks = Infinity;
  private cur = new Float64Array(SPLITS + 1).fill(NaN);
  private filled = 0;
  private lap = 0;
  private lapStart = 0;
  reset(): void {
    this.best = null;
    this.bestTicks = Infinity;
    this.cur.fill(NaN);
    this.cur[0] = 0;
    this.filled = 0;
    this.lap = 0;
    this.lapStart = 0;
  }
  constructor() {
    this.reset();
  }
  /** Call after every tick with the player's kart. */
  note(k: KartState, tick: number, laps: number): void {
    const total = Math.max(0, k.total),
      idx = Math.min(laps, Math.floor(total));
    while (this.lap < idx) {
      const end = k.finished && this.lap === laps - 1 ? k.finishTick : tick,
        ticks = end - this.lapStart;
      for (let b = this.filled + 1; b <= SPLITS; b++) this.cur[b] = ticks;
      if (ticks < this.bestTicks) {
        this.bestTicks = ticks;
        this.best = this.cur.slice();
      }
      this.cur.fill(NaN);
      this.cur[0] = 0;
      this.filled = 0;
      this.lapStart = end;
      this.lap++;
    }
    if (k.finished) return;
    const at = Math.min(SPLITS - 1, Math.floor((total - this.lap) * SPLITS));
    for (let b = this.filled + 1; b <= at; b++) this.cur[b] = tick - this.lapStart;
    if (at > this.filled) this.filled = at;
  }
  /** Ticks into the current lap. */
  lapTicks(tick: number): number {
    return tick - this.lapStart;
  }
  /** Seconds ahead (negative) or behind (positive) the best lap at this point; null on the first lap. */
  delta(k: KartState, tick: number): number | null {
    if (!this.best || k.finished) return null;
    const pos = Math.min(SPLITS, Math.max(0, (Math.max(0, k.total) - this.lap) * SPLITS)),
      i = Math.min(SPLITS - 1, Math.floor(pos));
    const a = this.best[i],
      b = this.best[i + 1];
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return (tick - this.lapStart - (a + (b - a) * (pos - i))) / TICK_RATE;
  }
}

export type DashStatus = { word: string; seconds: number | null; kind: 'hit' | 'good' };
/**
 * What is acting on a kart right now, worst first. A squash, ink, bubbles and urchins run on a clock the kart carries,
 * so they get a countdown; water, short circuits, whirlpools and tow lines last as long as the kart stays in
 * them, so they show the word alone.
 */
export function kartStatus(k: KartState): DashStatus | null {
  if (k.finished) return null;
  if (k.squashed > 0) return { word: 'SQUASHED', seconds: k.squashed, kind: 'hit' };
  if (k.bubbled > 0) return { word: 'BUBBLED', seconds: k.bubbled, kind: 'hit' };
  if (k.inked > 0) return { word: 'INKED', seconds: k.inked, kind: 'hit' };
  if (k.stuck > 0) return { word: 'STUCK', seconds: k.stuck, kind: 'hit' };
  if (k.fx & FX_WHIRL) return { word: 'WHIRLPOOL', seconds: null, kind: 'hit' };
  if (k.fx & FX_JAMMED) return { word: 'SHORT CIRCUIT', seconds: null, kind: 'hit' };
  if (k.fx & FX_IN_WASH) return { word: 'SOAKED', seconds: null, kind: 'hit' };
  if (k.fx & FX_TOWED) return { word: 'HOOKED', seconds: null, kind: 'hit' };
  if (k.phase > 0) return { word: 'GHOST', seconds: k.phase, kind: 'good' };
  if (k.shield > 0) return { word: 'SHIELD', seconds: k.shield, kind: 'good' };
  return null;
}

/** Items that reach the kart in front: a warning is only worth showing for these. */
export const FORWARD_ITEMS: readonly number[] = [
  ITEM_TOW_HOOK,
  ITEM_JAMMER,
  ITEM_BUBBLE_TRAP,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
];
/** A kart this close behind (seconds) with a forward item in hand is worth a warning. */
export const THREAT_SECONDS = 2.5;
/** The item the kart behind holds when it is close enough to use it on the player; 0 = no warning. */
export function itemBehind(race: RaceState, behind: number, gapSeconds: number | null): number {
  const k = race.karts[behind];
  if (!race.items || !k || k.finished || gapSeconds === null || gapSeconds > THREAT_SECONDS) return 0;
  return FORWARD_ITEMS.includes(k.item) ? k.item : 0;
}

export type Neighbours = {
  ahead: { kart: number; place: number; seconds: number | null } | null;
  behind: { kart: number; place: number; seconds: number | null; item: number } | null;
};
/** The karts directly ahead of and behind `me` in race order, with the time gaps to them. */
export function neighbours(race: RaceState, timeline: RaceTimeline, me: number): Neighbours {
  const order = ranking(race),
    at = order.indexOf(me);
  const a = at > 0 ? order[at - 1] : -1,
    b = at >= 0 && at < order.length - 1 ? order[at + 1] : -1;
  const gapA = a >= 0 ? timeline.gap(race, a, me) : null,
    gapB = b >= 0 ? timeline.gap(race, me, b) : null;
  return {
    ahead: a >= 0 ? { kart: a, place: at, seconds: gapA } : null,
    behind: b >= 0 ? { kart: b, place: at + 2, seconds: gapB, item: itemBehind(race, b, gapB) } : null,
  };
}

/** How far round the lap a kart is, 0 to 1, for the progress line. */
export function lapFraction(k: KartState): number {
  if (k.finished) return 1;
  const t = Math.max(0, k.total);
  return t - Math.floor(t);
}
/** "0.8s", "12s": short enough for the rail. */
export function gapLabel(seconds: number | null): string {
  if (seconds === null) return '';
  return seconds < 10 ? seconds.toFixed(1) + 's' : Math.round(Math.min(99, seconds)) + 's';
}
/** "−0.42" or "+1.07" (a real minus sign, so both read the same width). */
export function deltaLabel(seconds: number | null): string {
  if (seconds === null) return '';
  const v = Math.min(99.99, Math.abs(seconds));
  return (seconds < 0 ? '−' : '+') + v.toFixed(2);
}
/** 1 -> "ST", 2 -> "ND", 11 -> "TH". */
export function ordinalSuffix(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'TH';
  return n % 10 === 1 ? 'ST' : n % 10 === 2 ? 'ND' : n % 10 === 3 ? 'RD' : 'TH';
}
