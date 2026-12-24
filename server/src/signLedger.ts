// Durable "sign at most once per (lobby_id, race_id)" ledger.
//
// The intent (lobby, race, winner) is appended and fsync'd BEFORE the key is
// used. A later request for the same (lobby, race) with a different winner is
// refused forever, even across restarts. The same winner may be re-issued:
// ed25519 is deterministic, so that reproduces the identical signature and
// cannot create a second valid result.
import fs from 'node:fs';
import path from 'node:path';

type Entry = { lobby: string; raceId: string; winner: string; at: string; signature?: string };

export class SignLedger {
  private readonly entries = new Map<string, Entry>();
  private readonly file: string;
  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = path.join(dir, 'sign-ledger.jsonl');
    if (fs.existsSync(this.file)) {
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let e: Entry;
        try {
          e = JSON.parse(line);
        } catch {
          // Fail closed: a torn or corrupt line may be a lost reservation, so
          // refuse to start rather than risk signing for a second winner.
          throw new Error('sign ledger corrupt: unparseable line');
        }
        if (typeof e.lobby !== 'string' || typeof e.raceId !== 'string' || typeof e.winner !== 'string')
          throw new Error('sign ledger corrupt: malformed entry');
        const key = k(e.lobby, e.raceId);
        const prev = this.entries.get(key);
        if (prev && prev.winner !== e.winner) throw new Error('sign ledger corrupt: two winners for ' + key);
        this.entries.set(key, { ...prev, ...e });
      }
    }
  }
  get(lobby: string, raceId: bigint): Entry | undefined {
    return this.entries.get(k(lobby, raceId.toString()));
  }
  /**
   * Durably record the intent to sign. Returns false (and records nothing) if
   * a different winner was already recorded for this (lobby, race).
   */
  reserve(lobby: string, raceId: bigint, winner: string): boolean {
    const key = k(lobby, raceId.toString());
    const prev = this.entries.get(key);
    if (prev) return prev.winner === winner;
    const e: Entry = { lobby, raceId: raceId.toString(), winner, at: new Date().toISOString() };
    this.append(e);
    this.entries.set(key, e);
    return true;
  }
  recordSignature(lobby: string, raceId: bigint, winner: string, signatureHex: string) {
    const key = k(lobby, raceId.toString());
    const prev = this.entries.get(key);
    if (!prev || prev.winner !== winner) throw new Error('signature without reservation');
    const e = { ...prev, signature: signatureHex };
    this.append(e);
    this.entries.set(key, e);
  }
  private append(e: Entry) {
    const fd = fs.openSync(this.file, 'a', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(e) + '\n');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
}
const k = (lobby: string, raceId: string) => lobby + '#' + raceId;
