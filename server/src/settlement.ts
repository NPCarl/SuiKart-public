// Turns a decided race into a signed, submitted settlement.
import type crypto from 'node:crypto';
import type { ChainClient } from './chain/types.ts';
import { resultMessage, signResult, normalizeAddress } from './resultMessage.ts';
import type { SignLedger } from './signLedger.ts';
import { log } from './log.ts';

export type SignedResult = { message: Buffer; signature: Buffer; winner: string };

export class Settlement {
  private readonly chain: ChainClient;
  private readonly key: crypto.KeyObject;
  private readonly ledger: SignLedger;
  constructor(chain: ChainClient, key: crypto.KeyObject, ledger: SignLedger) {
    this.chain = chain;
    this.key = key;
    this.ledger = ledger;
  }

  /**
   * Sign the result for (lobby, raceId). The intent is durably recorded first;
   * if a different winner was ever recorded for this race, this throws and
   * nothing is signed.
   */
  sign(lobbyId: string, raceId: bigint, winner: string, seated: readonly string[]): SignedResult {
    const lobby = normalizeAddress(lobbyId),
      w = normalizeAddress(winner);
    if (raceId <= 0n) throw new Error('refusing to sign: race not locked (race_id 0)');
    if (!seated.map((s) => normalizeAddress(s)).includes(w)) throw new Error('refusing to sign: winner not seated');
    if (!this.ledger.reserve(lobby, raceId, w))
      throw new Error('refusing to sign: a different winner is already recorded for this race');
    const message = resultMessage(this.chain.arenaId, lobby, raceId, w);
    const signature = signResult(this.key, message);
    this.ledger.recordSignature(lobby, raceId, w, signature.toString('hex'));
    log.info('result signed', { lobby, raceId: raceId.toString(), winner: w });
    return { message, signature, winner: w };
  }

  /** Submit settle with retries. Failure is not fatal: clients hold the signature. */
  async submit(lobbyId: string, r: SignedResult, retries: number): Promise<string | null> {
    for (let i = 0; i <= retries; i++) {
      try {
        const { digest } = await this.chain.settle(lobbyId, r.winner, r.signature);
        log.info('settled', { lobby: lobbyId, digest });
        return digest;
      } catch (e) {
        const msg = (e as Error).message;
        // Already settled (by a client or an earlier attempt) is success for us.
        const l = await this.chain.getLobby(lobbyId).catch(() => null);
        if (l && l.status === 2) {
          log.info('already settled', { lobby: lobbyId });
          return null;
        }
        log.warn('settle attempt failed', { lobby: lobbyId, attempt: i, error: msg });
        if (i < retries) await new Promise((r) => setTimeout(r, Math.min(30_000, 250 * 2 ** i)));
      }
    }
    log.error('settle gave up; signature was sent to clients', { lobby: lobbyId });
    return null;
  }
}
