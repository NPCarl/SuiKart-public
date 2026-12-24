// Authoritative trophy claim ledger and gas sponsorship Durable Object.
//
// One singleton Durable Object holds the attestation key, the sign-once claim ledger, permanent 12-trophy
// uniqueness records, and atomic gas sponsorship reservations.
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';
import {
  BADGE_CLAIM_TTL_MS,
  TrophyLedgerCore,
  type BadgeClaimInput,
  type BadgeClaimResult,
  type ConfirmClaimOutcome,
  type SponsorClaimOutcome,
} from './trophyLedgerCore.ts';

export { BADGE_CLAIM_TTL_MS };
export type { BadgeClaimInput, BadgeClaimResult, ConfirmClaimOutcome, SponsorClaimOutcome };

export class BadgeLedger extends DurableObject<Env> {
  private readonly core: TrophyLedgerCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.core = new TrophyLedgerCore(this.ctx.storage.sql, env);
  }

  signClaim(input: BadgeClaimInput): Promise<BadgeClaimResult | null> {
    return this.core.signClaim(input);
  }

  sponsorClaim(recipient: string, raceId: string): Promise<SponsorClaimOutcome> {
    return this.core.sponsorClaim(recipient, raceId);
  }

  confirmClaim(recipient: string, reservationId: string, txDigest: string): Promise<ConfirmClaimOutcome> {
    return this.core.confirmClaim(recipient, reservationId, txDigest);
  }
}
