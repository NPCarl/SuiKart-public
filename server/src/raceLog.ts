// Per-race audit log (JSON lines) and deterministic replay.
//
// Line 1   {type:'header', ...RaceSetup, lobby, arenaId, raceId, players, startedAt}
// Then     {type:'in', k:tick, kart, st, b, s:seq}  effective input for `kart`
//                                                    from tick k on (only on change;
//                                                    s=-1 for repeat-expired neutral)
//          {type:'dnf', k:tick, kart}                  kart DNF before stepping tick k
//          {type:'item', k:tick, kart, e, v}           items races: what every kart (human or CPU) did
//                                                    with items on tick k. e = 'pickup' (took a pickup,
//                                                    v = item id, +16 gold), 'use' (v = item id, +16 gold,
//                                                    +32 held), 'towEnd' (v = 1 slingshot, 0 snapped),
//                                                    'hit' (an item caught this kart, v = item id), 'pop'
//                                                    (its Bubble Shield stopped something, v = item id,
//                                                    0 = a track hazard), 'land' (its lobbed drop landed).
//                                                    Not an input: the sim produces these, replay re-derives
//                                                    them and checks they match.
// Last     {type:'end', ...RaceOutcome, stateHash}
//
// Together with the shared sim this is everything that decided the race, so
// replay() re-runs it and checks the winner, order and final-state hash.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { serializeRace } from '../../shared/sim/index.ts';
import { bitsToInputs } from '../../shared/net/protocol.ts';
import { RaceEngine, type RaceSetup, type RaceOutcome } from './raceEngine.ts';
import type { Inputs, RaceEvent } from '../../shared/sim/index.ts';

export type LogHeader = RaceSetup & {
  type: 'header';
  lobby: string;
  arenaId: string;
  raceId: string;
  startedAt: string;
};
export type LogInput = { type: 'in'; k: number; kart: number; st: number; b: number; s: number };
export type LogDnf = { type: 'dnf'; k: number; kart: number };
export type LogItem = {
  type: 'item';
  k: number;
  kart: number;
  e: 'pickup' | 'use' | 'towEnd' | 'hit' | 'pop' | 'land';
  v: number;
};
export type LogEnd = RaceOutcome & { type: 'end'; stateHash: string };
export type LogLine = LogHeader | LogInput | LogDnf | LogItem | LogEnd;

const ITEM_EVENTS: Readonly<Record<string, LogItem['e']>> = {
  itemPickup: 'pickup',
  itemUse: 'use',
  towEnd: 'towEnd',
  itemHit: 'hit',
  shieldPop: 'pop',
  dropLand: 'land',
};
/** The item log lines for one tick's sim events (empty in a no-items race). */
export function itemLogLines(k: number, events: readonly RaceEvent[]): LogItem[] {
  const out: LogItem[] = [];
  for (const ev of events) {
    const e = ITEM_EVENTS[ev.type];
    if (e) out.push({ type: 'item', k, kart: ev.kart, e, v: ev.intensity });
  }
  return out;
}

export function stateHash(engine: RaceEngine): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(serializeRace(engine.race)))
    .digest('hex');
}

/** Where a race's log lines go. The Node server appends to a file; other hosts (a Durable Object) supply their own. */
export interface RaceLogSink {
  write(line: LogLine): void;
  close(): void;
}

export class RaceLogWriter implements RaceLogSink {
  private fd: number;
  readonly file: string;
  constructor(file: string) {
    this.file = file;
    this.fd = fs.openSync(file, 'a', 0o600);
  }
  write(line: LogLine) {
    fs.writeSync(this.fd, JSON.stringify(line) + '\n');
  }
  close() {
    try {
      fs.fsyncSync(this.fd);
    } catch {}
    fs.closeSync(this.fd);
  }
}

export function readRaceLog(file: string): LogLine[] {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LogLine);
}

export type ReplayResult = {
  ok: boolean;
  outcome: RaceOutcome;
  stateHash: string;
  expected?: LogEnd;
  mismatches: string[];
};

export function replay(lines: LogLine[]): ReplayResult {
  const header = lines[0];
  if (!header || header.type !== 'header') throw new Error('log has no header');
  const engine = new RaceEngine(header);
  const current = new Map<number, Inputs>();
  let idx = 1;
  const end = lines.find((l): l is LogEnd => l.type === 'end');
  const events = lines.slice(1).filter((l) => l.type === 'in' || l.type === 'dnf') as (LogInput | LogDnf)[];
  const derivedItems: string[] = [];
  idx = 0;
  while (!engine.isOver()) {
    const k = engine.tick + 1;
    while (idx < events.length && events[idx].k <= k) {
      const e = events[idx++];
      if (e.k < k) throw new Error('log event out of order at tick ' + e.k);
      if (e.type === 'dnf') engine.markDnf(e.kart);
      else current.set(e.kart, bitsToInputs(e.st, e.b));
    }
    for (const line of itemLogLines(k, engine.step(current))) derivedItems.push(JSON.stringify(line));
  }
  const outcome = engine.outcome();
  const hash = stateHash(engine);
  const mismatches: string[] = [];
  // Items: the log's record of every pickup and item use must be exactly what the sim produces.
  const loggedItems = lines.filter((l) => l.type === 'item').map((l) => JSON.stringify(l));
  if (loggedItems.length !== derivedItems.length)
    mismatches.push(`item log has ${loggedItems.length} entries, replay produced ${derivedItems.length}`);
  else {
    const at = loggedItems.findIndex((l, i) => l !== derivedItems[i]);
    if (at >= 0) mismatches.push(`item log entry ${at} differs: logged ${loggedItems[at]}, replay ${derivedItems[at]}`);
  }
  if (!end) mismatches.push('log has no end record');
  else {
    if (end.winner !== outcome.winner) mismatches.push(`winner ${outcome.winner} != logged ${end.winner}`);
    if (end.winnerKart !== outcome.winnerKart) mismatches.push('winnerKart differs');
    if (JSON.stringify(end.order) !== JSON.stringify(outcome.order)) mismatches.push('order differs');
    if (end.endTick !== outcome.endTick) mismatches.push(`endTick ${outcome.endTick} != logged ${end.endTick}`);
    if (end.stateHash !== hash) mismatches.push('final state hash differs');
  }
  return { ok: mismatches.length === 0, outcome, stateHash: hash, expected: end, mismatches };
}
