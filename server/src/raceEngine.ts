// Deterministic race runner used by BOTH the live room and the replay CLI.
// Everything that influences the outcome goes through here: the shared sim,
// the effective per-tick human inputs, DNF events, the end condition and the
// winner policy. The live room only decides *which* inputs/DNFs happen on a
// tick (from the network and wall clock) and logs them; replay feeds the
// same log back and must reach the identical result.
import {
  createRace,
  stepRace,
  ranking,
  NEUTRAL_INPUTS,
  sanitizeInputs,
  type RaceState,
  type DriverKind,
  type Inputs,
} from '../../shared/sim/index.ts';
import type { Difficulty } from '../../shared/sim/ai.ts';
import { requireTrack } from '../../shared/net/trackRegistry.ts';
import { classPace, DEFAULT_LEVERAGE, type RaceClass } from '../../shared/sim/leverage.ts';

export type RaceSetup = {
  trackId: string;
  seed: number;
  laps: number;
  difficulty: Difficulty;
  kartIds: string[];
  drivers: DriverKind[];
  /** Kart index -> wallet address, humans only. */
  humans: { kart: number; address: string }[];
  /** Hard cap on race length in ticks; humans still racing then are ranked by progress. */
  maxTicks: number;
  cutoffTicks?: number;
  /** Single-human race: one human may race the AI. Absent/false = needs 2 humans. */
  free?: boolean;
  /** The race's class (Leverage or Pump). Absent = 20x (also every race logged before Leverage). */
  leverage?: RaceClass;
  /** Items race. Absent/false = no items (also every race logged before items existed). */
  items?: boolean;
};

export type RaceOutcome = {
  /** Kart index of the winner (always a human). */
  winnerKart: number;
  winner: string;
  /** All kart indices, final order (sim ranking; DNF humans moved below every non-DNF kart). */
  order: number[];
  /** Human kart indices, best first, under the results policy. */
  humanOrder: number[];
  dnf: number[];
  endTick: number;
  reason: EndReason;
};

/** Why a race ended: every human in, the finish cutoff (RaceSetup.cutoffTicks), or the hard cap. */
export type EndReason = 'all_humans_done' | 'time_up' | 'max_ticks';

export class RaceEngine {
  readonly race: RaceState;
  readonly setup: RaceSetup;
  readonly dnf = new Set<number>();
  /** Tick at which each DNF happened (for logs). */
  readonly dnfTick = new Map<number, number>();
  /** The tick the last human still racing must finish by (cutoffTicks); null until everyone else is in. */
  cutoffTick: number | null = null;
  private readonly humanKarts: number[];
  constructor(setup: RaceSetup) {
    if (setup.humans.length < (setup.free ? 1 : 2))
      throw new Error(setup.free ? 'A race needs a human' : 'A race needs at least 2 humans');
    if (!Number.isInteger(setup.maxTicks) || setup.maxTicks <= 0)
      throw new Error('maxTicks must be a positive integer');
    if (!Number.isInteger(setup.laps) || setup.laps <= 0) throw new Error('laps must be a positive integer');
    if (setup.cutoffTicks !== undefined && (!Number.isInteger(setup.cutoffTicks) || setup.cutoffTicks <= 0))
      throw new Error('cutoffTicks must be a positive integer');
    const karts = new Set<number>();
    const addresses = new Set<string>();
    for (const h of setup.humans) {
      if (karts.has(h.kart) || addresses.has(h.address)) throw new Error('duplicate human kart or address');
      karts.add(h.kart);
      addresses.add(h.address);
    }
    this.setup = { ...setup, humans: setup.humans.map((h) => ({ ...h })) };
    this.race = createRace({
      seed: setup.seed,
      track: requireTrack(setup.trackId),
      kartIds: setup.kartIds,
      difficulty: setup.difficulty,
      laps: setup.laps,
      drivers: setup.drivers,
      items: setup.items === true,
      ...classPace(setup.leverage ?? DEFAULT_LEVERAGE),
    });
    this.humanKarts = setup.humans.map((h) => h.kart);
    for (const k of this.humanKarts)
      if (setup.drivers[k] !== 'human') throw new Error('human kart ' + k + ' is not a human driver');
  }
  get tick() {
    return this.race.tick;
  }
  /** Mark a human kart as DNF from the next step on: it gets neutral+brake inputs forever. */
  markDnf(kart: number) {
    if (!this.humanKarts.includes(kart) || this.dnf.has(kart)) return false;
    if (this.isOver()) return false;
    if (this.race.karts[kart].finished) return false; // already finished: result stands
    this.dnf.add(kart);
    this.dnfTick.set(kart, this.race.tick);
    this.noteCutoff();
    return true;
  }
  /** Advance one tick. `inputs` holds the effective input per human kart index. */
  step(inputs: ReadonlyMap<number, Inputs>) {
    if (this.isOver()) return [];
    const arr: Record<number, Inputs> = {};
    for (const k of this.humanKarts) {
      arr[k] = this.dnf.has(k) ? STOPPED : sanitizeInputs(inputs.get(k) ?? NEUTRAL_INPUTS);
    }
    const events = stepRace(this.race, arr);
    this.noteCutoff();
    return events;
  }
  /** Starts the finish cutoff's clock once one human is left racing and at least one other has finished. */
  private noteCutoff() {
    const ticks = this.setup.cutoffTicks;
    if (!ticks || this.cutoffTick !== null || this.humanKarts.length < 2) return;
    const racing = this.humanKarts.filter((k) => !this.humanDone(k));
    if (racing.length === 1 && this.humanKarts.some((k) => !this.dnf.has(k) && this.race.karts[k].finished))
      this.cutoffTick = this.race.tick + ticks;
  }
  humanDone(k: number) {
    return this.dnf.has(k) || this.race.karts[k].finished;
  }
  isOver(): false | EndReason {
    if (this.humanKarts.every((k) => this.humanDone(k))) return 'all_humans_done';
    if (this.cutoffTick !== null && this.race.tick >= this.cutoffTick) return 'time_up';
    if (this.race.tick >= this.setup.maxTicks) return 'max_ticks';
    return false;
  }
  outcome(): RaceOutcome {
    const reason = this.isOver();
    if (!reason) throw new Error('race not over');
    return decideOutcome(this.race, this.setup, this.dnf, reason);
  }
}

const STOPPED: Inputs = Object.freeze({ steer: 0, throttle: false, brake: true, drift: false });

/**
 * Results policy (the winner must be a seated human):
 *  1. AI karts are never eligible.
 *  2. Humans who finished rank first, by finish place.
 *  3. Then humans still racing (only at the finish cutoff or the max-ticks cap), by lap progress.
 *  4. Then DNF humans, by lap progress at the moment they stopped.
 *     => if every human DNF'd, the human with the most progress wins.
 *  Ties on progress break by lower kart index (deterministic; grid slots are
 *  assigned from the race seed, so this is not chosen by any player).
 */
export function decideOutcome(
  race: RaceState,
  setup: RaceSetup,
  dnf: ReadonlySet<number>,
  reason: EndReason,
): RaceOutcome {
  const simOrder = ranking(race);
  const order = [...simOrder.filter((i) => !dnf.has(i)), ...simOrder.filter((i) => dnf.has(i))];
  const cls = (k: number) => (dnf.has(k) ? 2 : race.karts[k].finished ? 0 : 1);
  const humanOrder = setup.humans
    .map((h) => h.kart)
    .sort((a, b) => {
      const ca = cls(a),
        cb = cls(b);
      if (ca !== cb) return ca - cb;
      if (ca === 0) return race.karts[a].finishPlace - race.karts[b].finishPlace;
      return race.karts[b].total - race.karts[a].total || a - b;
    });
  const winnerKart = humanOrder[0];
  const winner = setup.humans.find((h) => h.kart === winnerKart)!.address;
  return { winnerKart, winner, order, humanOrder, dnf: [...dnf].sort((a, b) => a - b), endTick: race.tick, reason };
}
