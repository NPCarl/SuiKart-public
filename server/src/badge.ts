// Badge attestation signing for the race server.
//
// Signs the exact claim the Move contract verifies (SUIKART_V1 || registry
// id || len-prefixed race_id || state_hash || recipient || len-prefixed
// track_id || position || expires_at_ms, all lengths 8-byte little-endian).
// Podium finishers only (positions 1-3). Each (race_id, recipient) is
// signed at most once: the intent is fsync'd to a ledger before the key is
// used, so a corrected result can never be signed a second time. Claims
// expire 24 hours after the race ends; the Move contract rejects expired
// claims, so a held signature cannot be redeemed forever.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeAddress } from './resultMessage.ts';
import { badgeClaimMessage as sharedBadgeClaimMessage } from '../../shared/net/badgeMessage.ts';
import { log } from './log.ts';

export const BADGE_CLAIM_TTL_MS = 24 * 60 * 60 * 1000;

export type BadgeClaim = {
  registry: string;
  raceId: string;
  trackId: string;
  position: number;
  stateHash: string;
  recipient: string;
  expiresAtMs: number;
  signature: string;
};

export function badgeClaimMessage(
  registryId: string,
  raceId: Uint8Array,
  stateHash: Uint8Array,
  recipient: string,
  trackId: Uint8Array,
  position: number,
  expiresAtMs: number,
): Uint8Array {
  return sharedBadgeClaimMessage(registryId, raceId, stateHash, recipient, trackId, position, expiresAtMs);
}

type ClaimEntry = {
  raceId: string;
  recipient: string;
  trackId: string;
  position: number;
  stateHash: string;
  expiresAtMs: number;
  at: string;
  signature?: string;
};

function claimKey(raceId: string, recipient: string): string {
  return raceId + '|' + recipient;
}

export class BadgeClaimSigner {
  private readonly key: crypto.KeyObject;
  private readonly registry: string;
  private readonly entries = new Map<string, ClaimEntry>();
  private readonly file: string;
  private readonly now: () => number;

  constructor(key: crypto.KeyObject, registry: string, dataDir: string, now: () => number = Date.now) {
    if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519')
      throw new Error('badge claim key must be an ed25519 private key');
    this.key = key;
    this.registry = normalizeAddress(registry);
    this.now = now;
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.file = path.join(dataDir, 'badge-claims.jsonl');
    if (fs.existsSync(this.file)) {
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let e: ClaimEntry;
        try {
          e = JSON.parse(line);
        } catch {
          throw new Error('badge claim ledger corrupt: unparseable line');
        }
        if (
          typeof e.raceId !== 'string' ||
          typeof e.recipient !== 'string' ||
          typeof e.trackId !== 'string' ||
          typeof e.position !== 'number' ||
          typeof e.stateHash !== 'string' ||
          typeof e.expiresAtMs !== 'number'
        )
          throw new Error('badge claim ledger corrupt: malformed entry');
        const k = claimKey(e.raceId, e.recipient);
        const prev = this.entries.get(k);
        if (prev && prev.stateHash !== e.stateHash) throw new Error('badge claim ledger corrupt: two claims for ' + k);
        this.entries.set(k, { ...prev, ...e });
      }
    }
  }

  private append(e: ClaimEntry) {
    const fd = fs.openSync(this.file, 'a', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(e) + '\n');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  signClaim(
    raceId: string,
    recipient: string,
    trackId: string,
    position: number,
    stateHashHex: string,
    expiresAtMs: number = this.now() + BADGE_CLAIM_TTL_MS,
  ): BadgeClaim {
    const recip = normalizeAddress(recipient);
    const stateHash = Buffer.from(stateHashHex.replace(/^0x/, ''), 'hex');
    if (stateHash.length !== 32) throw new Error('badge state_hash must be 32 bytes');
    if (expiresAtMs <= this.now()) throw new Error('refusing to sign: badge claim already expired');
    const k = claimKey(raceId, recip);
    const prev = this.entries.get(k);
    if (prev) {
      if (prev.stateHash !== stateHashHex.replace(/^0x/, '') || prev.position !== position || prev.trackId !== trackId)
        throw new Error('refusing to sign: a different badge claim is already recorded for this race and recipient');
      if (!prev.signature) throw new Error('badge claim recorded without signature');
      return {
        registry: this.registry,
        raceId,
        trackId: prev.trackId,
        position: prev.position,
        stateHash: prev.stateHash,
        recipient: recip,
        expiresAtMs: prev.expiresAtMs,
        signature: prev.signature,
      };
    }
    const entry: ClaimEntry = {
      raceId,
      recipient: recip,
      trackId,
      position,
      stateHash: stateHashHex.replace(/^0x/, ''),
      expiresAtMs,
      at: new Date(this.now()).toISOString(),
    };
    this.append(entry);
    this.entries.set(k, entry);
    const message = badgeClaimMessage(
      this.registry,
      Buffer.from(raceId, 'utf8'),
      stateHash,
      recip,
      Buffer.from(trackId, 'utf8'),
      position,
      expiresAtMs,
    );
    const signature = crypto.sign(null, message, this.key);
    const signed: ClaimEntry = { ...entry, signature: signature.toString('hex') };
    this.append(signed);
    this.entries.set(k, signed);
    log.info('badge claim signed', { raceId, recipient: recip, position, expiresAtMs });
    return {
      registry: this.registry,
      raceId,
      trackId,
      position,
      stateHash: entry.stateHash,
      recipient: recip,
      expiresAtMs,
      signature: signature.toString('hex'),
    };
  }
}
