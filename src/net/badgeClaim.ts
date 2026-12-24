import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import type { BadgeMsg } from '../../shared/net/protocol.ts';
import { SUI_GRAPHQL } from '../../shared/net/sui.ts';
import { BADGE_PACKAGE } from '../../shared/net/trophies.ts';
import { validateSponsoredTrophyTx } from '../../shared/net/sponsoredTrophyTx.ts';
import type { WalletSigner } from './netClient.ts';

export { BADGE_PACKAGE, validateSponsoredTrophyTx };

export type SponsoredTrophyClaimErrorCode =
  | 'unsupported_wallet'
  | 'expired'
  | 'wallet_mismatch'
  | 'sponsorship_failed'
  | 'validation_failed'
  | 'execution_failed'
  | 'already_collected';

export class SponsoredTrophyClaimError extends Error {
  readonly code: SponsoredTrophyClaimErrorCode;
  constructor(code: SponsoredTrophyClaimErrorCode, message: string) {
    super(message);
    this.name = 'SponsoredTrophyClaimError';
    this.code = code;
  }
}

export type ExecuteSponsoredTxResult = {
  digest: string;
  success: boolean;
  error?: string;
};

export type ClaimSponsoredTrophyOptions = {
  claim: BadgeMsg;
  signer: WalletSigner;
  serverUrl: string;
  sessionToken: string;
  packageId?: string;
  graphqlUrl?: string;
  fetchFn?: typeof fetch;
  executeTxFn?: (input: { transactionBytes: string; signatures: string[] }) => Promise<ExecuteSponsoredTxResult>;
  active?: () => boolean;
  onStatus?: (message: string) => void;
};

export type ClaimSponsoredTrophyResult = {
  digest: string;
  reservationId: string;
  objectId?: string;
};

/** Converts the race server WebSocket URL (wss://host/lobby) to its HTTPS base origin. */
export function raceServerHttpBase(wsUrl: string): string {
  const u = new URL(wsUrl);
  u.protocol = u.protocol === 'wss:' ? 'https:' : u.protocol === 'ws:' ? 'http:' : u.protocol;
  u.pathname = '';
  u.search = '';
  u.hash = '';
  return u.toString().replace(/\/$/, '');
}

async function defaultExecuteSponsoredTx(
  input: { transactionBytes: string; signatures: string[] },
  graphqlUrl: string,
): Promise<ExecuteSponsoredTxResult> {
  const client = new SuiGraphQLClient({ url: graphqlUrl, network: 'mainnet' });
  const result = await client.executeTransaction({
    transaction: fromBase64(input.transactionBytes),
    signatures: input.signatures,
    include: { effects: true },
  });
  if (result.$kind === 'Transaction' && result.Transaction) {
    return {
      digest: result.Transaction.digest,
      success: result.Transaction.status.success === true,
      error: result.Transaction.status.success ? undefined : 'Transaction execution failed on Sui.',
    };
  }
  if (result.$kind === 'FailedTransaction' && result.FailedTransaction) {
    return {
      digest: result.FailedTransaction.digest,
      success: false,
      error: 'Transaction failed on Sui.',
    };
  }
  return { digest: '', success: false, error: 'Transaction was not accepted by Sui.' };
}

/**
 * Collects a podium trophy using mandatory server-side Shinami gas sponsorship.
 * Never submits a player-funded transaction or falls back to self-funded gas.
 */
export async function claimSponsoredTrophy(opts: ClaimSponsoredTrophyOptions): Promise<ClaimSponsoredTrophyResult> {
  const { claim, signer, serverUrl, sessionToken } = opts;
  const fetchFn = opts.fetchFn ?? fetch;
  const packageId = opts.packageId ?? BADGE_PACKAGE;
  const graphqlUrl = opts.graphqlUrl ?? SUI_GRAPHQL;

  if (claim.recipient !== claim.recipient.toLowerCase()) {
    throw new SponsoredTrophyClaimError('validation_failed', 'Trophy claim recipient must be lowercase.');
  }
  if (signer.address.toLowerCase() !== claim.recipient) {
    throw new SponsoredTrophyClaimError(
      'wallet_mismatch',
      'Connected wallet does not match the trophy recipient. No transaction was submitted.',
    );
  }
  if (!Number.isSafeInteger(claim.expiresAtMs) || claim.expiresAtMs <= Date.now()) {
    throw new SponsoredTrophyClaimError('expired', 'This trophy offer has expired. Win again to earn a fresh offer.');
  }
  if (!signer.signTransaction) {
    throw new SponsoredTrophyClaimError(
      'unsupported_wallet',
      'Your wallet does not support gas-sponsored transactions. No transaction was submitted and you were not charged.',
    );
  }
  if (!sessionToken) {
    throw new SponsoredTrophyClaimError(
      'sponsorship_failed',
      'Your multiplayer session expired. Reconnect to collect trophies with sponsored gas.',
    );
  }

  let expires = claim.expiresAtMs;
  const checkActive = () => {
    if (opts.active?.() === false || expires <= Date.now())
      throw new SponsoredTrophyClaimError('expired', 'This trophy offer is no longer active.');
  };
  checkActive();
  const base = raceServerHttpBase(serverUrl);
  opts.onStatus?.('Requesting sponsored gas…');
  let sponsorRes: Response;
  try {
    sponsorRes = await fetchFn(`${base}/trophy/sponsor`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ raceId: claim.raceId }),
    });
  } catch {
    throw new SponsoredTrophyClaimError(
      'sponsorship_failed',
      'Could not reach the gas sponsorship service. No transaction was submitted and you were not charged.',
    );
  }

  const sponsorBody = (await sponsorRes.json().catch(() => ({}))) as {
    reservationId?: unknown;
    txBytes?: unknown;
    sponsorSignature?: unknown;
    expiresAtMs?: unknown;
    code?: unknown;
    error?: unknown;
  };
  if (!sponsorRes.ok) {
    const code = sponsorBody.code === 'already_collected' ? 'already_collected' : 'sponsorship_failed';
    const msg =
      typeof sponsorBody.error === 'string' && sponsorBody.error
        ? sponsorBody.error
        : 'Gas sponsorship is unavailable right now. No transaction was submitted and you were not charged.';
    throw new SponsoredTrophyClaimError(code, msg);
  }

  const reservationId = typeof sponsorBody.reservationId === 'string' ? sponsorBody.reservationId : '';
  const txBytes = typeof sponsorBody.txBytes === 'string' ? sponsorBody.txBytes : '';
  const sponsorSignature = typeof sponsorBody.sponsorSignature === 'string' ? sponsorBody.sponsorSignature : '';
  if (
    !reservationId ||
    !txBytes ||
    !sponsorSignature ||
    typeof sponsorBody.expiresAtMs !== 'number' ||
    !Number.isSafeInteger(sponsorBody.expiresAtMs)
  ) {
    throw new SponsoredTrophyClaimError(
      'validation_failed',
      'Sponsorship response was incomplete. No signature was requested.',
    );
  }

  expires = Math.min(expires, sponsorBody.expiresAtMs);
  try {
    validateSponsoredTrophyTx(txBytes, claim, { packageId });
  } catch (e) {
    throw new SponsoredTrophyClaimError(
      'validation_failed',
      `Sponsored transaction safety check failed: ${(e as Error).message}. No signature was requested.`,
    );
  }

  checkActive();
  opts.onStatus?.('Approve the gas-free signature in your wallet…');
  const signed = await signer.signTransaction({ transactionBytes: txBytes });
  if (!signed || !signed.signature || signed.bytes !== txBytes) {
    throw new SponsoredTrophyClaimError(
      'validation_failed',
      'Wallet returned modified transaction bytes. Submission aborted so you are not charged.',
    );
  }

  checkActive();
  opts.onStatus?.('Submitting sponsored trophy to Sui…');
  const executeTx = opts.executeTxFn ?? ((inp) => defaultExecuteSponsoredTx(inp, graphqlUrl));
  const execResult = await executeTx({
    transactionBytes: txBytes,
    signatures: [signed.signature, sponsorSignature],
  });

  if (execResult.digest && execResult.digest !== TransactionDataBuilder.getDigestFromBytes(fromBase64(txBytes)))
    throw new SponsoredTrophyClaimError(
      'execution_failed',
      'Unexpected transaction receipt. Check your trophies before retrying.',
    );
  if (!execResult.digest || !execResult.success) {
    if (execResult.digest) {
      // Best-effort server reconciliation for failed on-chain execution.
      void fetchFn(`${base}/trophy/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ reservationId, txDigest: execResult.digest }),
      }).catch(() => {});
    }
    throw new SponsoredTrophyClaimError(
      'execution_failed',
      execResult.error || 'Trophy transaction failed on Sui. You were not charged for gas.',
    );
  }

  // Confirm with the server so authoritative uniqueness and actual gas spend are updated.
  let objectId: string | undefined;
  try {
    const confirmRes = await fetchFn(`${base}/trophy/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ reservationId, txDigest: execResult.digest }),
    });
    if (confirmRes.ok) {
      const confirmBody = (await confirmRes.json().catch(() => ({}))) as { objectId?: unknown };
      if (typeof confirmBody.objectId === 'string') objectId = confirmBody.objectId;
    }
  } catch {
    // On-chain execution already succeeded; server will also reconcile via mainnet ownership check.
  }

  return {
    digest: execResult.digest,
    reservationId,
    ...(objectId ? { objectId } : {}),
  };
}
