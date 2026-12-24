import { ed25519 } from '@noble/curves/ed25519.js';
import { fromBase64 } from '@mysten/sui/utils';
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { badgeClaimMessage } from '../../shared/net/badgeMessage.ts';
import { canonicalTrackId } from '../../shared/net/legacyTrackIds.ts';
import { SUI_GRAPHQL } from '../../shared/net/sui.ts';
import {
  BADGE_REGISTRY_ID,
  BADGE_PACKAGE,
  fetchOwnedTrophies,
  trophySlotKey,
  type OwnedTrophy,
} from '../../shared/net/trophies.ts';
import { validateSponsoredTrophyTx } from '../../shared/net/sponsoredTrophyTx.ts';
import { normalizeAddress } from '../../server/src/resultMessage.ts';

export const BADGE_CLAIM_TTL_MS = 24 * 60 * 60 * 1000;
const SHINAMI_FEE_MIST = 2_000_000;
const FLAT_FEE_MAX_GAS_MIST = 20_000_000;
export const SPONSOR_RESERVATION_TTL_MS = 2 * 60 * 1000;

export type SqlCursor = {
  toArray(): Record<string, unknown>[];
};

export type SqlLike = {
  exec(query: string, ...bindings: unknown[]): SqlCursor;
};

export type BadgeClaimInput = {
  raceId: string;
  recipient: string;
  trackId: string;
  position: number;
  stateHash: string;
};

export type BadgeClaimResult = {
  registry: string;
  raceId: string;
  trackId: string;
  position: number;
  stateHash: string;
  recipient: string;
  expiresAtMs: number;
  signature: string;
};

export type SponsorshipConfig = {
  enabled: boolean;
  shinamiGasKey: string;
  shinamiGasUrl: string;
  registryId: string;
  maxGasBudgetMist: number;
  walletLimitMist: number;
  dailyLimitMist: number;
  totalLimitMist: number;
  minFundBalanceMist: number;
};

export type TrophyLedgerEnv = {
  BADGE_CLAIM_KEY?: string;
  BADGE_REGISTRY_ID?: string;
  BADGE_PUBKEY?: string;
  SHINAMI_GAS_KEY?: string;
  SHINAMI_REGION?: string;
  SUI_GRAPHQL_URL?: string;
  SPONSORSHIP_ENABLED?: string;
  SPONSOR_MAX_GAS_BUDGET_MIST?: string;
  SPONSOR_WALLET_LIMIT_MIST?: string;
  SPONSOR_DAILY_LIMIT_MIST?: string;
  SPONSOR_TOTAL_LIMIT_MIST?: string;
  SPONSOR_MIN_FUND_BALANCE_MIST?: string;
};

export type SponsorClaimOutcome =
  | {
      ok: true;
      reservationId: string;
      txBytes: string;
      sponsorSignature: string;
      expiresAtMs: number;
    }
  | {
      ok: false;
      status: number;
      code:
        | 'sponsorship_disabled'
        | 'claim_not_found'
        | 'claim_expired'
        | 'already_collected'
        | 'in_flight'
        | 'budget_limit'
        | 'ownership_check_failed'
        | 'fund_unavailable'
        | 'provider_error'
        | 'invalid_sponsored_tx';
      error: string;
    };

export type ConfirmClaimOutcome =
  | {
      ok: true;
      status: 'confirmed' | 'failed';
      txDigest: string;
      objectId?: string;
      actualGasMist?: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export type VerifiedTxResult = {
  executed: boolean;
  success: boolean;
  actualGasMist: number | null;
  mintedObjectId: string | null;
};

export type TrophyLedgerDeps = {
  now?: () => number;
  fetchFn?: typeof fetch;
  fetchOwnedTrophiesFn?: (address: string) => Promise<OwnedTrophy[]>;
  buildTxKindFn?: (claim: BadgeClaimResult) => Promise<string>;
  verifyTxFn?: (digest: string, recipient: string) => Promise<VerifiedTxResult>;
  randomId?: () => string;
};

type ClaimRow = {
  race_id: string;
  recipient: string;
  track_id: string;
  position: number;
  state_hash: string;
  expires_at_ms: number;
  signature: string | null;
};

type ReservationRow = {
  id: string;
  race_id: string;
  recipient: string;
  track_id: string;
  position: number;
  day_utc: string;
  reserved_mist: number;
  actual_mist: number | null;
  status: string;
  tx_digest: string | null;
  created_at_ms: number;
  expires_at_ms: number;
  updated_at_ms: number;
};

function parsePositiveMist(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

export function parseSponsorshipConfig(env: TrophyLedgerEnv): SponsorshipConfig | null {
  if (env.SPONSORSHIP_ENABLED !== '1') return null;
  if (!env.SHINAMI_GAS_KEY || env.BADGE_REGISTRY_ID !== BADGE_REGISTRY_ID || !env.BADGE_CLAIM_KEY || !env.BADGE_PUBKEY)
    return null;
  const maxGasBudgetMist = parsePositiveMist(env.SPONSOR_MAX_GAS_BUDGET_MIST);
  const walletLimitMist = parsePositiveMist(env.SPONSOR_WALLET_LIMIT_MIST);
  const dailyLimitMist = parsePositiveMist(env.SPONSOR_DAILY_LIMIT_MIST);
  const totalLimitMist = parsePositiveMist(env.SPONSOR_TOTAL_LIMIT_MIST);
  const minFundBalanceMist = parsePositiveMist(env.SPONSOR_MIN_FUND_BALANCE_MIST);
  if (
    maxGasBudgetMist === null ||
    walletLimitMist === null ||
    dailyLimitMist === null ||
    totalLimitMist === null ||
    minFundBalanceMist === null
  ) {
    return null;
  }
  if (
    maxGasBudgetMist > FLAT_FEE_MAX_GAS_MIST ||
    maxGasBudgetMist > walletLimitMist ||
    maxGasBudgetMist + SHINAMI_FEE_MIST > dailyLimitMist ||
    maxGasBudgetMist > totalLimitMist ||
    walletLimitMist > totalLimitMist ||
    dailyLimitMist > totalLimitMist
  ) {
    return null;
  }
  let registryId: string;
  try {
    registryId = normalizeAddress(env.BADGE_REGISTRY_ID);
  } catch {
    return null;
  }
  const region = env.SHINAMI_REGION ?? 'us1';
  if (!/^[a-z]{2}[0-9]$/.test(region)) return null;
  const shinamiGasUrl = `https://api.${region}.shinami.com/sui/gas/v1`;
  return {
    enabled: true,
    shinamiGasKey: env.SHINAMI_GAS_KEY,
    shinamiGasUrl,
    registryId,
    maxGasBudgetMist,
    walletLimitMist,
    dailyLimitMist,
    totalLimitMist,
    minFundBalanceMist,
  };
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function defaultBuildTxKind(claim: BadgeClaimResult, graphqlUrl: string): Promise<string> {
  const client = new SuiGraphQLClient({ url: graphqlUrl, network: 'mainnet' });
  const tx = new Transaction();
  tx.moveCall({
    target: `${BADGE_PACKAGE}::badge::mint`,
    arguments: [
      tx.object(claim.registry),
      tx.pure.vector('u8', Array.from(new TextEncoder().encode(claim.raceId))),
      tx.pure.vector('u8', Array.from(hexToBytes(claim.stateHash))),
      tx.pure.vector('u8', Array.from(new TextEncoder().encode(claim.trackId))),
      tx.pure.u8(claim.position),
      tx.pure.vector('u8', Array.from(hexToBytes(claim.signature))),
      tx.pure.u64(claim.expiresAtMs),
      tx.object('0x6'),
    ],
  });
  const kindBytes = await tx.build({ client, onlyTransactionKind: true });
  return toBase64(kindBytes);
}

const Q_TX_VERIFY = `query($d:String!){transaction(digest:$d){effects{status gasEffects{gasSummary{computationCost storageCost storageRebate}} objectChanges{nodes{idCreated outputState{address asMoveObject{contents{type{repr}}}}} }}}}`;

async function defaultVerifyTx(
  digest: string,
  _recipient: string,
  graphqlUrl: string,
  fetchFn: typeof fetch,
): Promise<VerifiedTxResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetchFn(graphqlUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: Q_TX_VERIFY, variables: { d: digest } }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`Sui GraphQL returned HTTP ${res.status}`);
    const payload = (await res.json()) as {
      errors?: { message?: string }[];
      data?: {
        transaction?: {
          effects?: {
            status?: string;
            gasEffects?: {
              gasSummary?: {
                computationCost?: string | number;
                storageCost?: string | number;
                storageRebate?: string | number;
              };
            };
            objectChanges?: {
              nodes?: {
                idCreated?: boolean;
                outputState?: {
                  address?: string;
                  asMoveObject?: { contents?: { type?: { repr?: string } } };
                };
              }[];
            };
          };
        } | null;
      };
    };
    if (payload.errors?.length) throw new Error(payload.errors[0]?.message ?? 'GraphQL error');
    const effects = payload.data?.transaction?.effects;
    if (effects?.status !== 'SUCCESS' && effects?.status !== 'FAILURE')
      return { executed: false, success: false, actualGasMist: null, mintedObjectId: null };
    const summary = effects.gasEffects?.gasSummary;
    let actualGasMist: number | null = null;
    if (summary) {
      const comp = Number(summary.computationCost ?? 0);
      const stor = Number(summary.storageCost ?? 0);
      const reb = Number(summary.storageRebate ?? 0);
      if (Number.isFinite(comp) && Number.isFinite(stor) && Number.isFinite(reb)) {
        actualGasMist = Math.max(0, Math.round(comp + stor - reb));
      }
    }
    const badgeType = `${BADGE_PACKAGE}::badge::Badge`;
    let mintedObjectId: string | null = null;
    for (const node of effects.objectChanges?.nodes ?? []) {
      if (!node.idCreated) continue;
      const repr = node.outputState?.asMoveObject?.contents?.type?.repr?.toLowerCase();
      const addr = node.outputState?.address?.toLowerCase();
      if (repr === badgeType && addr && /^0x[0-9a-f]{64}$/.test(addr)) {
        mintedObjectId = addr;
        break;
      }
    }
    return {
      executed: true,
      success: effects.status === 'SUCCESS',
      actualGasMist,
      mintedObjectId,
    };
  } finally {
    clearTimeout(timer);
  }
}

export class TrophyLedgerCore {
  private seed: Uint8Array | null = null;
  private readonly sql: SqlLike;
  private readonly env: TrophyLedgerEnv;
  private readonly now: () => number;
  private readonly fetchFn: typeof fetch;
  private readonly fetchOwnedTrophiesFn: (address: string) => Promise<OwnedTrophy[]>;
  private readonly buildTxKindFn: (claim: BadgeClaimResult) => Promise<string>;
  private readonly verifyTxFn: (digest: string, recipient: string) => Promise<VerifiedTxResult>;
  private readonly randomId: () => string;

  constructor(sql: SqlLike, env: TrophyLedgerEnv, deps: TrophyLedgerDeps = {}) {
    this.sql = sql;
    this.env = env;
    this.now = deps.now ?? (() => Date.now());
    this.fetchFn = deps.fetchFn ?? fetch;
    const graphqlUrl = env.SUI_GRAPHQL_URL || SUI_GRAPHQL;
    this.fetchOwnedTrophiesFn =
      deps.fetchOwnedTrophiesFn ?? ((addr) => fetchOwnedTrophies(addr, { graphqlUrl, fetchFn: this.fetchFn }));
    this.buildTxKindFn = deps.buildTxKindFn ?? ((claim) => defaultBuildTxKind(claim, graphqlUrl));
    this.verifyTxFn =
      deps.verifyTxFn ?? ((digest, recipient) => defaultVerifyTx(digest, recipient, graphqlUrl, this.fetchFn));
    this.randomId = deps.randomId ?? (() => crypto.randomUUID());

    this.initSchema();
  }

  private initSchema() {
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS badge_claims (
        race_id TEXT NOT NULL, recipient TEXT NOT NULL, track_id TEXT NOT NULL,
        position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 3),
        state_hash TEXT NOT NULL, expires_at_ms INTEGER NOT NULL,
        signature TEXT, PRIMARY KEY (race_id, recipient))`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS collected_trophies (
        recipient TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 3),
        race_id TEXT NOT NULL,
        object_id TEXT,
        tx_digest TEXT,
        collected_at_ms INTEGER NOT NULL,
        source TEXT NOT NULL,
        PRIMARY KEY (recipient, track_id, position))`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS sponsor_reservations (
        id TEXT PRIMARY KEY,
        race_id TEXT NOT NULL,
        recipient TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 3),
        day_utc TEXT NOT NULL,
        reserved_mist INTEGER NOT NULL,
        actual_mist INTEGER,
        status TEXT NOT NULL CHECK (status IN ('reserving', 'sponsored', 'confirmed', 'failed', 'expired', 'uncertain')),
        tx_digest TEXT,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL)`,
    );
    this.sql.exec(
      `CREATE INDEX IF NOT EXISTS idx_sponsor_res_slot ON sponsor_reservations (recipient, track_id, position, status)`,
    );
    this.sql.exec('CREATE INDEX IF NOT EXISTS badge_slot ON badge_claims (recipient,position)');
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sponsor_res_day ON sponsor_reservations (day_utc, status)`);
  }

  private firstAward(recipient: string, track: string, position: number) {
    return (
      this.sql
        .exec('SELECT * FROM badge_claims WHERE recipient = ? AND position = ? ORDER BY rowid', recipient, position)
        .toArray() as ClaimRow[]
    ).find((r) => canonicalTrackId(r.track_id) === track);
  }

  private keySeed(): Uint8Array {
    if (this.seed) return this.seed;
    const encoded = this.env.BADGE_CLAIM_KEY;
    if (!encoded) throw new Error('badge signing not configured');
    const bin = atob(encoded);
    const seed = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) seed[i] = bin.charCodeAt(i);
    if (seed.length !== 32) throw new Error('BADGE_CLAIM_KEY must be a 32-byte seed');
    const expected = this.env.BADGE_PUBKEY?.toLowerCase();
    if (expected) {
      const pub = ed25519.getPublicKey(seed);
      const hex = Array.from(pub, (b) => b.toString(16).padStart(2, '0')).join('');
      if (hex !== expected) throw new Error('badge claim key does not match BADGE_PUBKEY');
    }
    this.seed = seed;
    return seed;
  }

  private hasCollectedLocally(recipient: string, canonicalTrack: string, position: number): boolean {
    const rows = this.sql
      .exec(
        'SELECT 1 AS c FROM collected_trophies WHERE recipient = ? AND track_id = ? AND position = ? LIMIT 1',
        recipient,
        canonicalTrack,
        position,
      )
      .toArray();
    return rows.length > 0;
  }

  private recordCollected(
    recipient: string,
    canonicalTrack: string,
    position: number,
    raceId: string,
    objectId: string | null,
    txDigest: string | null,
    collectedAtMs: number,
    source: string,
  ) {
    this.sql.exec(
      `INSERT OR IGNORE INTO collected_trophies
        (recipient, track_id, position, race_id, object_id, tx_digest, collected_at_ms, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      recipient,
      canonicalTrack,
      position,
      raceId,
      objectId,
      txDigest,
      collectedAtMs,
      source,
    );
  }

  private async syncOnChainTrophies(recipient: string): Promise<OwnedTrophy[]> {
    const owned = await this.fetchOwnedTrophiesFn(recipient);
    const now = this.now();
    for (const t of owned) {
      this.recordCollected(
        recipient,
        t.trackId,
        t.position,
        t.raceId,
        t.objectId,
        null,
        t.mintedAtMs || now,
        'onchain',
      );
    }
    return owned;
  }

  /**
   * Signs an authoritative podium trophy claim, enforcing permanent 12-trophy uniqueness.
   * Returns null when the wallet already owns this (track, position) trophy or when the track is not one of the 4 circuits.
   */
  async signClaim(input: BadgeClaimInput): Promise<BadgeClaimResult | null> {
    if (!parseSponsorshipConfig(this.env)) return null;
    const now = this.now();
    const registry = this.env.BADGE_REGISTRY_ID;
    if (!registry) throw new Error('badge registry not configured');
    const recipient = normalizeAddress(input.recipient);
    let stateHashHex = input.stateHash.replace(/^0x/, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(stateHashHex)) throw new Error('badge state_hash must be 32 bytes');
    if (!Number.isInteger(input.position) || input.position < 1 || input.position > 3)
      throw new Error('badge position must be 1-3');
    if (!input.raceId || !input.trackId) throw new Error('badge ids must not be empty');

    const slot = trophySlotKey(input.trackId, input.position);
    if (!slot) return null;
    const canonicalTrack = canonicalTrackId(input.trackId);

    if (this.hasCollectedLocally(recipient, canonicalTrack, input.position)) {
      return null;
    }

    // Recognize previously minted legitimate on-chain badges before issuing a new claim.
    try {
      await this.syncOnChainTrophies(recipient);
    } catch {
      // Fail closed on signClaim if on-chain ownership cannot be verified, preventing duplicate offers.
      return null;
    }
    if (this.hasCollectedLocally(recipient, canonicalTrack, input.position)) {
      return null;
    }

    // The deployed contract keys a mint by wallet and race. Reoffer the first qualifying race for each slot.
    const first = this.firstAward(recipient, canonicalTrack, input.position);
    if (first && first.race_id !== input.raceId) {
      input = { ...input, raceId: first.race_id };
      stateHashHex = first.state_hash;
    }
    const rows = this.sql
      .exec('SELECT * FROM badge_claims WHERE race_id = ? AND recipient = ?', input.raceId, recipient)
      .toArray();
    const existing = (rows[0] as ClaimRow | undefined) ?? null;
    if (existing) {
      if (
        canonicalTrackId(existing.track_id) !== canonicalTrack ||
        existing.position !== input.position ||
        existing.state_hash !== stateHashHex
      ) {
        throw new Error('a different badge claim is already recorded for this race and recipient');
      }
      if (existing.signature && existing.expires_at_ms > now) {
        return {
          registry: normalizeAddress(registry),
          raceId: input.raceId,
          trackId: existing.track_id,
          position: existing.position,
          stateHash: existing.state_hash,
          recipient,
          expiresAtMs: existing.expires_at_ms,
          signature: existing.signature,
        };
      }
      const freshExpiry = existing.expires_at_ms > now ? existing.expires_at_ms : now + BADGE_CLAIM_TTL_MS;
      const rowToSign: ClaimRow = { ...existing, expires_at_ms: freshExpiry };
      const signature = this.sign(registry, rowToSign, recipient);
      this.sql.exec(
        'UPDATE badge_claims SET signature = ?, expires_at_ms = ? WHERE race_id = ? AND recipient = ?',
        signature,
        freshExpiry,
        input.raceId,
        recipient,
      );
      return {
        registry: normalizeAddress(registry),
        raceId: input.raceId,
        trackId: existing.track_id,
        position: existing.position,
        stateHash: existing.state_hash,
        recipient,
        expiresAtMs: freshExpiry,
        signature,
      };
    }

    const expiresAtMs = now + BADGE_CLAIM_TTL_MS;
    if (expiresAtMs <= now) throw new Error('refusing to sign: badge claim already expired');
    this.sql.exec(
      'INSERT INTO badge_claims (race_id, recipient, track_id, position, state_hash, expires_at_ms, signature) VALUES (?, ?, ?, ?, ?, ?, NULL)',
      input.raceId,
      recipient,
      canonicalTrack,
      input.position,
      stateHashHex,
      expiresAtMs,
    );
    const row: ClaimRow = {
      race_id: input.raceId,
      recipient,
      track_id: canonicalTrack,
      position: input.position,
      state_hash: stateHashHex,
      expires_at_ms: expiresAtMs,
      signature: null,
    };
    const signature = this.sign(registry, row, recipient);
    this.sql.exec(
      'UPDATE badge_claims SET signature = ? WHERE race_id = ? AND recipient = ?',
      signature,
      input.raceId,
      recipient,
    );
    return {
      registry: normalizeAddress(registry),
      raceId: input.raceId,
      trackId: canonicalTrack,
      position: input.position,
      stateHash: stateHashHex,
      recipient,
      expiresAtMs,
      signature,
    };
  }

  private sign(registry: string, row: ClaimRow, recipient: string): string {
    const message = badgeClaimMessage(
      registry,
      new TextEncoder().encode(row.race_id),
      hexToBytes(row.state_hash),
      recipient,
      new TextEncoder().encode(row.track_id),
      row.position,
      row.expires_at_ms,
    );
    const signature = ed25519.sign(message, this.keySeed());
    let hex = '';
    for (const byte of signature) hex += byte.toString(16).padStart(2, '0');
    return hex;
  }

  // Count the full authorized budget even on failed or unconfirmed submissions.
  private countedSpend(feeMist: number, whereClause: string, ...params: unknown[]): number {
    const rows = this.sql
      .exec(
        `SELECT SUM(
           CASE
             WHEN status = 'failed' AND tx_digest IS NULL AND actual_mist = 0 THEN 0
             ELSE reserved_mist + ?
           END
         ) AS total
         FROM sponsor_reservations
         ${whereClause}`,
        feeMist,
        ...params,
      )
      .toArray();
    const total = (rows[0] as { total: number | null } | undefined)?.total;
    if (total === null) return 0;
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0)
      throw new Error('Invalid sponsorship total');
    return total;
  }

  /**
   * Authoritatively verifies eligibility, uniqueness, budgets, and Shinami fund balance, then builds and sponsors
   * the exact `badge::mint` transaction server-side.
   */
  async sponsorClaim(rawRecipient: string, raceId: string): Promise<SponsorClaimOutcome> {
    const cfg = parseSponsorshipConfig(this.env);
    if (!cfg) {
      return {
        ok: false,
        status: 503,
        code: 'sponsorship_disabled',
        error: 'Trophy gas sponsorship is currently unavailable.',
      };
    }

    let recipient: string;
    try {
      recipient = normalizeAddress(rawRecipient);
    } catch {
      return { ok: false, status: 400, code: 'claim_not_found', error: 'Invalid wallet address.' };
    }
    if (!raceId || typeof raceId !== 'string') {
      return { ok: false, status: 400, code: 'claim_not_found', error: 'Missing race identifier.' };
    }

    const now = this.now();
    const claimRows = this.sql
      .exec('SELECT * FROM badge_claims WHERE race_id = ? AND recipient = ?', raceId, recipient)
      .toArray();
    const claimRow = (claimRows[0] as ClaimRow | undefined) ?? null;
    if (!claimRow || !claimRow.signature) {
      return {
        ok: false,
        status: 404,
        code: 'claim_not_found',
        error: 'No eligible trophy claim was found for this race.',
      };
    }
    if (claimRow.expires_at_ms <= now) {
      return {
        ok: false,
        status: 410,
        code: 'claim_expired',
        error: 'This trophy claim has expired.',
      };
    }
    const slot = trophySlotKey(claimRow.track_id, claimRow.position);
    if (!slot) {
      return {
        ok: false,
        status: 404,
        code: 'claim_not_found',
        error: 'This race is not eligible for a circuit trophy.',
      };
    }
    const canonicalTrack = canonicalTrackId(claimRow.track_id);
    if (
      this.firstAward(recipient, canonicalTrack, claimRow.position)?.race_id !== raceId ||
      this.sign(cfg.registryId, claimRow, recipient) !== claimRow.signature
    ) {
      return { ok: false, status: 409, code: 'claim_not_found', error: 'This trophy offer is no longer available.' };
    }

    // Local uniqueness check before network calls.
    if (this.hasCollectedLocally(recipient, canonicalTrack, claimRow.position)) {
      return {
        ok: false,
        status: 409,
        code: 'already_collected',
        error: 'You have already collected this trophy.',
      };
    }

    // Mainnet ownership check (fail closed if RPC cannot be reached).
    try {
      await this.syncOnChainTrophies(recipient);
    } catch {
      return {
        ok: false,
        status: 503,
        code: 'ownership_check_failed',
        error: 'Unable to verify existing trophies right now. Please try again later.',
      };
    }
    if (this.hasCollectedLocally(recipient, canonicalTrack, claimRow.position)) {
      return {
        ok: false,
        status: 409,
        code: 'already_collected',
        error: 'You have already collected this trophy.',
      };
    }

    // Synchronous atomic reservation block (no awaits between check and insert).
    const reserveNow = this.now();
    const day = utcDay(reserveNow);

    // Transition expired in-flight reservations to 'uncertain' so their reserved budget remains conservatively accounted for.
    this.sql.exec(
      `UPDATE sponsor_reservations
       SET status = 'uncertain', updated_at_ms = ?
       WHERE status IN ('reserving', 'sponsored') AND expires_at_ms <= ?`,
      reserveNow,
      reserveNow,
    );

    if (this.hasCollectedLocally(recipient, canonicalTrack, claimRow.position)) {
      return {
        ok: false,
        status: 409,
        code: 'already_collected',
        error: 'You have already collected this trophy.',
      };
    }

    // Prevent concurrent duplicate sponsorship requests for the same trophy slot or same race claim.
    const inFlight = this.sql
      .exec(
        `SELECT id FROM sponsor_reservations
         WHERE status IN ('reserving', 'sponsored') AND expires_at_ms > ?
           AND ((recipient = ? AND track_id = ? AND position = ?) OR (race_id = ? AND recipient = ?))
         LIMIT 1`,
        reserveNow,
        recipient,
        canonicalTrack,
        claimRow.position,
        raceId,
        recipient,
      )
      .toArray();
    if (inFlight.length > 0) {
      return {
        ok: false,
        status: 409,
        code: 'in_flight',
        error: 'A trophy claim is already in progress. Please finish or wait a moment before retrying.',
      };
    }

    const walletSpent = this.countedSpend(0, 'WHERE recipient = ?', recipient);
    const dailySpent = this.countedSpend(SHINAMI_FEE_MIST, 'WHERE day_utc = ?', day);
    const totalSpent = this.countedSpend(SHINAMI_FEE_MIST, '');
    if (
      walletSpent + cfg.maxGasBudgetMist > cfg.walletLimitMist ||
      dailySpent + cfg.maxGasBudgetMist + SHINAMI_FEE_MIST > cfg.dailyLimitMist ||
      totalSpent + cfg.maxGasBudgetMist + SHINAMI_FEE_MIST > cfg.totalLimitMist
    ) {
      return {
        ok: false,
        status: 429,
        code: 'budget_limit',
        error: 'Trophy gas sponsorship limit reached. Please try again later.',
      };
    }

    const reservationId = this.randomId();
    const reservationExpiry = reserveNow + SPONSOR_RESERVATION_TTL_MS;
    this.sql.exec(
      `INSERT INTO sponsor_reservations
        (id, race_id, recipient, track_id, position, day_utc, reserved_mist, actual_mist, status, tx_digest, created_at_ms, expires_at_ms, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'reserving', NULL, ?, ?, ?)`,
      reservationId,
      raceId,
      recipient,
      canonicalTrack,
      claimRow.position,
      day,
      cfg.maxGasBudgetMist,
      reserveNow,
      reservationExpiry,
      reserveNow,
    );

    const markFailedPreSponsor = () => {
      this.sql.exec(
        `UPDATE sponsor_reservations SET status = 'failed', actual_mist = 0, updated_at_ms = ? WHERE id = ?`,
        this.now(),
        reservationId,
      );
    };
    const markUncertain = () => {
      this.sql.exec(
        `UPDATE sponsor_reservations SET status = 'uncertain', updated_at_ms = ? WHERE id = ?`,
        this.now(),
        reservationId,
      );
    };

    // Check Shinami Gas Station fund balance before sponsoring. Never leak balance details.
    const fundOk = await this.checkShinamiFund(cfg);
    if (!fundOk) {
      markFailedPreSponsor();
      return {
        ok: false,
        status: 503,
        code: 'fund_unavailable',
        error: 'Trophy gas sponsorship is temporarily unavailable.',
      };
    }

    // Construct the exact permitted transaction server-side from trusted claim data.
    const claim: BadgeClaimResult = {
      registry: cfg.registryId,
      raceId: claimRow.race_id,
      trackId: claimRow.track_id,
      position: claimRow.position,
      stateHash: claimRow.state_hash,
      recipient,
      expiresAtMs: claimRow.expires_at_ms,
      signature: claimRow.signature,
    };

    let txKindB64: string;
    try {
      txKindB64 = await this.buildTxKindFn(claim);
    } catch {
      markFailedPreSponsor();
      return {
        ok: false,
        status: 503,
        code: 'provider_error',
        error: 'Unable to prepare the sponsored trophy transaction right now.',
      };
    }

    if (
      this.now() >= Math.min(reservationExpiry, claimRow.expires_at_ms) ||
      utcDay(this.now()) !== day ||
      this.hasCollectedLocally(recipient, canonicalTrack, claimRow.position)
    ) {
      markFailedPreSponsor();
      return { ok: false, status: 409, code: 'claim_expired', error: 'Offer expired or collected.' };
    }
    let sponsored: { txBytes: string; signature: string };
    try {
      const res = await this.callShinamiGas(cfg, 'gas_sponsorTransactionBlock', [
        txKindB64,
        recipient,
        String(cfg.maxGasBudgetMist),
      ]);
      if (!res.ok) {
        markUncertain();
        return {
          ok: false,
          status: 503,
          code: 'provider_error',
          error: 'Gas sponsorship service is temporarily unavailable.',
        };
      }
      const r = res.result as { txBytes?: unknown; signature?: unknown } | null;
      if (!r || typeof r.txBytes !== 'string' || typeof r.signature !== 'string' || !r.signature) {
        markUncertain();
        return {
          ok: false,
          status: 502,
          code: 'invalid_sponsored_tx',
          error: 'Gas sponsorship service returned an invalid response.',
        };
      }
      sponsored = { txBytes: r.txBytes, signature: r.signature };
    } catch {
      markUncertain();
      return {
        ok: false,
        status: 503,
        code: 'provider_error',
        error: 'Gas sponsorship service could not be reached.',
      };
    }

    // Validate the returned sponsored transaction before sending to client.
    try {
      validateSponsoredTrophyTx(sponsored.txBytes, claim, {
        packageId: BADGE_PACKAGE,
        maxGasBudgetMist: cfg.maxGasBudgetMist,
      });
    } catch {
      markUncertain();
      return {
        ok: false,
        status: 502,
        code: 'invalid_sponsored_tx',
        error: 'Sponsored transaction failed safety validation.',
      };
    }

    const doneNow = this.now();
    const finalExpiry = Math.min(claim.expiresAtMs, doneNow + SPONSOR_RESERVATION_TTL_MS);
    if (doneNow >= reservationExpiry || doneNow >= finalExpiry) {
      markUncertain();
      return { ok: false, status: 503, code: 'provider_error', error: 'Sponsorship expired.' };
    }
    this.sql.exec(
      `UPDATE sponsor_reservations
       SET status = 'sponsored', tx_digest = ?, expires_at_ms = ?, updated_at_ms = ?
       WHERE id = ?`,
      TransactionDataBuilder.getDigestFromBytes(fromBase64(sponsored.txBytes)),
      finalExpiry,
      doneNow,
      reservationId,
    );

    return {
      ok: true,
      reservationId,
      txBytes: sponsored.txBytes,
      sponsorSignature: sponsored.signature,
      expiresAtMs: finalExpiry,
    };
  }

  /**
   * Verifies on-chain transaction effects for a sponsored reservation and updates authoritative
   * collected trophy & actual gas accounting.
   */
  async confirmClaim(rawRecipient: string, reservationId: string, txDigest: string): Promise<ConfirmClaimOutcome> {
    let recipient: string;
    try {
      recipient = normalizeAddress(rawRecipient);
    } catch {
      return { ok: false, status: 400, error: 'Invalid wallet address.' };
    }
    if (!reservationId || !txDigest || !/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(txDigest)) {
      return { ok: false, status: 400, error: 'Invalid confirmation parameters.' };
    }
    const rows = this.sql
      .exec('SELECT * FROM sponsor_reservations WHERE id = ? AND recipient = ?', reservationId, recipient)
      .toArray();
    const resRow = (rows[0] as ReservationRow | undefined) ?? null;
    if (!resRow) {
      return { ok: false, status: 404, error: 'Sponsorship reservation not found.' };
    }
    if (resRow.tx_digest !== txDigest || !['sponsored', 'uncertain', 'confirmed', 'failed'].includes(resRow.status))
      return { ok: false, status: 409, error: 'Transaction does not match this reservation.' };
    if (resRow.status === 'failed')
      return { ok: true, status: 'failed', txDigest, actualGasMist: resRow.actual_mist ?? resRow.reserved_mist };
    if (resRow.status === 'confirmed') {
      return {
        ok: true,
        status: 'confirmed',
        txDigest: resRow.tx_digest ?? txDigest,
        actualGasMist: resRow.actual_mist ?? resRow.reserved_mist,
      };
    }

    let verified: VerifiedTxResult;
    try {
      verified = await this.verifyTxFn(txDigest, recipient);
    } catch {
      return { ok: false, status: 503, error: 'Unable to verify transaction on Sui right now.' };
    }
    if (!verified.executed || (verified.success && !verified.mintedObjectId)) {
      return { ok: false, status: 409, error: 'Transaction not yet confirmed on Sui.' };
    }

    const now = this.now();
    const actualGas = verified.actualGasMist ?? resRow.reserved_mist;
    if (verified.success) {
      this.recordCollected(
        recipient,
        resRow.track_id,
        resRow.position,
        resRow.race_id,
        verified.mintedObjectId,
        txDigest,
        now,
        'sponsored',
      );
      this.sql.exec(
        `UPDATE sponsor_reservations
         SET status = 'confirmed', actual_mist = ?, tx_digest = ?, updated_at_ms = ?
         WHERE id = ?`,
        actualGas,
        txDigest,
        now,
        reservationId,
      );
      return {
        ok: true,
        status: 'confirmed',
        txDigest,
        ...(verified.mintedObjectId ? { objectId: verified.mintedObjectId } : {}),
        actualGasMist: actualGas,
      };
    }

    // On-chain failure: do not mark trophy collected, but retain actual gas paid on-chain in spend accounting.
    this.sql.exec(
      `UPDATE sponsor_reservations
       SET status = 'failed', actual_mist = ?, tx_digest = ?, updated_at_ms = ?
       WHERE id = ?`,
      actualGas,
      txDigest,
      now,
      reservationId,
    );
    return {
      ok: true,
      status: 'failed',
      txDigest,
      actualGasMist: actualGas,
    };
  }

  private async checkShinamiFund(cfg: SponsorshipConfig): Promise<boolean> {
    try {
      const res = await this.callShinamiGas(cfg, 'gas_getFund', []);
      if (!res.ok || !res.result || typeof res.result !== 'object') return false;
      const fund = res.result as { network?: unknown; balance?: unknown; inFlight?: unknown };
      if (fund.network !== 'SUI_MAINNET' || !Number.isSafeInteger(fund.balance) || !Number.isSafeInteger(fund.inFlight))
        return false;
      const balance = Number(fund.balance);
      const inFlight = fund.inFlight === undefined ? 0 : Number(fund.inFlight);
      if (!Number.isFinite(balance) || !Number.isFinite(inFlight) || balance < 0 || inFlight < 0) return false;
      const available = balance - inFlight;
      const pending = this.countedSpend(SHINAMI_FEE_MIST, "WHERE status IN ('reserving','sponsored','uncertain')");
      return available - pending >= cfg.minFundBalanceMist;
    } catch {
      return false;
    }
  }

  private async callShinamiGas(
    cfg: SponsorshipConfig,
    method: string,
    params: unknown[],
  ): Promise<{ ok: true; result: unknown } | { ok: false }> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10_000);
    try {
      const response = await this.fetchFn(cfg.shinamiGasUrl, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': cfg.shinamiGasKey,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: ctl.signal,
      });
      if (!response.ok) {
        return { ok: false };
      }
      const json = (await response.json()) as { result?: unknown; error?: unknown };
      if (json.error !== undefined) {
        return { ok: false };
      }
      return { ok: true, result: json.result };
    } finally {
      clearTimeout(timer);
    }
  }
}
