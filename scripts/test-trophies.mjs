// Automated tests for the SuiKart gas-sponsored 12-trophy system.
// Uses local in-memory SQLite and mocked Shinami / Sui GraphQL / wallet signers only.
// No live mainnet transactions, signatures, or funds are used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ed25519 } from '@noble/curves/ed25519.js';
import { TransactionDataBuilder, Transaction, Inputs } from '@mysten/sui/transactions';
import { toBase64 } from '@mysten/sui/utils';
import {
  TrophyLedgerCore,
  BADGE_CLAIM_TTL_MS,
  SPONSOR_RESERVATION_TTL_MS,
  parseSponsorshipConfig,
} from '../race-worker/src/trophyLedgerCore.ts';
import {
  BADGE_PACKAGE,
  BADGE_REGISTRY_ID,
  TROPHY_CATALOG,
  fetchOwnedTrophies,
  parseBadgeObjectNode,
  trophySlotKey,
} from '../shared/net/trophies.ts';
import { validateSponsoredTrophyTx } from '../shared/net/sponsoredTrophyTx.ts';
import { claimSponsoredTrophy, SponsoredTrophyClaimError } from '../src/net/badgeClaim.ts';
import { defaultProfile, parseProfile } from '../src/profile/schema.ts';
import { mergeProfiles } from '../src/profile/merge.ts';
import { renderTrophyCabinetHtml } from '../src/profile/trophyCabinet.ts';

const WALLET_A = '0x' + 'aa'.repeat(32);
const WALLET_B = '0x' + 'bb'.repeat(32);
const SPONSOR_ADDR = '0x' + '55'.repeat(32);
const STATE_HASH = '12'.repeat(32);
const TEST_SEED = new Uint8Array(32).fill(7);
const TEST_SEED_B64 = Buffer.from(TEST_SEED).toString('base64');
const TEST_PUBKEY_HEX = Buffer.from(ed25519.getPublicKey(TEST_SEED)).toString('hex');

function createSqliteAdapter() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    exec(query, ...bindings) {
      const stmt = db.prepare(query);
      const isSelect = /^\s*SELECT\b/i.test(query);
      if (isSelect) {
        const rows = stmt.all(...bindings);
        return { toArray: () => rows };
      }
      stmt.run(...bindings);
      return { toArray: () => [] };
    },
  };
}

function baseEnv(overrides = {}) {
  return {
    BADGE_CLAIM_KEY: TEST_SEED_B64,
    BADGE_PUBKEY: TEST_PUBKEY_HEX,
    BADGE_REGISTRY_ID,
    SHINAMI_GAS_KEY: 'test-shinami-key-not-real',
    SUI_GRAPHQL_URL: 'http://mock-sui.local/graphql',
    SPONSORSHIP_ENABLED: '1',
    SPONSOR_MAX_GAS_BUDGET_MIST: '15000000',
    SPONSOR_WALLET_LIMIT_MIST: '200000000',
    SPONSOR_DAILY_LIMIT_MIST: '5000000000',
    SPONSOR_TOTAL_LIMIT_MIST: '25000000000',
    SPONSOR_MIN_FUND_BALANCE_MIST: '2000000000',
    ...overrides,
  };
}

function hexToArr(hex) {
  return Array.from(Buffer.from(hex, 'hex'));
}

async function buildMockSponsoredTxBytes(claim, opts = {}) {
  const tx = new Transaction();
  tx.setSender(opts.sender ?? claim.recipient);
  tx.setGasOwner(opts.gasOwner ?? SPONSOR_ADDR);
  tx.setGasBudget(opts.gasBudget ?? 15_000_000);
  tx.setGasPrice(1000);
  tx.setGasPayment(
    opts.gasPayment ?? [{ objectId: '0x' + '99'.repeat(32), version: '1', digest: '11111111111111111111111111111111' }],
  );
  const sigBytes = /^[0-9a-f]{128}$/i.test(claim.signature)
    ? hexToArr(claim.signature)
    : Array.from(Buffer.from(claim.signature, 'base64'));
  tx.moveCall({
    target: `${opts.packageId ?? BADGE_PACKAGE}::badge::mint`,
    arguments: [
      tx.object(
        Inputs.SharedObjectRef({
          objectId: opts.registry ?? claim.registry,
          initialSharedVersion: '1',
          mutable: true,
        }),
      ),
      tx.pure.vector('u8', Array.from(new TextEncoder().encode(opts.raceId ?? claim.raceId))),
      tx.pure.vector('u8', hexToArr(claim.stateHash)),
      tx.pure.vector('u8', Array.from(new TextEncoder().encode(opts.trackId ?? claim.trackId))),
      tx.pure.u8(opts.position ?? claim.position),
      tx.pure.vector('u8', sigBytes),
      tx.pure.u64(claim.expiresAtMs),
      tx.object(
        Inputs.SharedObjectRef({
          objectId: '0x0000000000000000000000000000000000000000000000000000000000000006',
          initialSharedVersion: '1',
          mutable: false,
        }),
      ),
    ],
  });
  return toBase64(await tx.build());
}

const digestFor = async (claim) =>
  TransactionDataBuilder.getDigestFromBytes(Buffer.from(await buildMockSponsoredTxBytes(claim), 'base64'));
function toWireClaim(claim) {
  return {
    t: 'trophy',
    offeredFor: claim.raceId,
    ...claim,
    signature: Buffer.from(claim.signature, 'hex').toString('base64'),
  };
}

function createMockHarness(opts = {}) {
  let now = opts.now ?? Date.now();
  let idSeq = 0;
  let fundBalance = opts.fundBalance ?? 10_000_000_000;
  let fundInFlight = opts.fundInFlight ?? 0;
  let sponsorCalls = 0;
  const ownedByWallet = new Map(opts.initialOwned ?? []);
  const txResults = new Map();
  let lastClaim = null;

  const sql = createSqliteAdapter();
  const core = new TrophyLedgerCore(sql, baseEnv(opts.env), {
    now: () => now,
    randomId: () => `res-${++idSeq}`,
    fetchOwnedTrophiesFn: async (addr) => {
      if (opts.failOwnershipCheck) throw new Error('rpc offline');
      return [...(ownedByWallet.get(addr.toLowerCase()) ?? [])];
    },
    buildTxKindFn: async (claim) => {
      lastClaim = claim;
      return 'bW9jay10eC1raW5k';
    },
    verifyTxFn: async (digest) => {
      const r = txResults.get(digest);
      if (!r) return { executed: false, success: false, actualGasMist: null, mintedObjectId: null };
      return r;
    },
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.method === 'gas_getFund') {
        if (opts.failFundCheck) return new Response('err', { status: 503 });
        return Response.json({
          jsonrpc: '2.0',
          id: 1,
          result: { network: 'SUI_MAINNET', balance: fundBalance, inFlight: fundInFlight },
        });
      }
      if (body.method === 'gas_sponsorTransactionBlock') {
        sponsorCalls++;
        if (opts.onSponsorCall) await opts.onSponsorCall(body.params);
        if (opts.failSponsorRpc)
          return Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'down' } });
        if (opts.timeoutSponsorRpc) throw new Error('network timeout');
        const txBytes = await buildMockSponsoredTxBytes(lastClaim, opts.tamperTx ?? {});
        return Response.json({
          jsonrpc: '2.0',
          id: 1,
          result: { txBytes, signature: 'bW9jay1zcG9uc29yLXNpZw==' },
        });
      }
      return new Response('not found', { status: 404 });
    },
  });

  const clientFetch = async (url, init) => {
    const u = new URL(url);
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (u.pathname === '/trophy/sponsor') {
      const res = await core.sponsorClaim(opts.authWallet ?? WALLET_A, body.raceId);
      return Response.json(
        res.ok
          ? {
              reservationId: res.reservationId,
              txBytes: res.txBytes,
              sponsorSignature: res.sponsorSignature,
              expiresAtMs: res.expiresAtMs,
            }
          : { code: res.code, error: res.error },
        { status: res.ok ? 200 : res.status },
      );
    }
    if (u.pathname === '/trophy/confirm') {
      const res = await core.confirmClaim(opts.authWallet ?? WALLET_A, body.reservationId, body.txDigest);
      return Response.json(res.ok ? res : { error: res.error }, { status: res.ok ? 200 : res.status });
    }
    return new Response('not found', { status: 404 });
  };

  return {
    core,
    sql,
    clientFetch,
    txResults,
    ownedByWallet,
    advanceTime: (ms) => {
      now += ms;
    },
    setFund: (bal, inFlight = 0) => {
      fundBalance = bal;
      fundInFlight = inFlight;
    },
    getSponsorCalls: () => sponsorCalls,
  };
}

test('1. Connected-wallet sponsored claim succeeds with dual signatures and verifies effects', async () => {
  const h = createMockHarness();
  const claim = await h.core.signClaim({
    raceId: 'lobby1:1',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  const digest = await digestFor(claim);
  const mintedObj = '0x' + '77'.repeat(32);
  h.txResults.set(digest, { executed: true, success: true, actualGasMist: 5_040_283, mintedObjectId: mintedObj });

  let signedBytes = null;
  let executedInput = null;
  const walletSigner = {
    address: WALLET_A,
    signPersonalMessage: async () => 'sig',
    signTransaction: async ({ transactionBytes }) => {
      signedBytes = transactionBytes;
      return { bytes: transactionBytes, signature: 'd2FsbGV0LXNpZw==' };
    },
  };

  const res = await claimSponsoredTrophy({
    claim: toWireClaim(claim),
    signer: walletSigner,
    serverUrl: 'wss://race.example.com/lobby',
    sessionToken: 'tok-1',
    fetchFn: h.clientFetch,
    executeTxFn: async (input) => {
      executedInput = input;
      return { digest, success: true };
    },
  });

  assert.equal(res.digest, digest);
  assert.equal(res.objectId, mintedObj);
  assert.ok(signedBytes);
  assert.deepEqual(executedInput.signatures, ['d2FsbGV0LXNpZw==', 'bW9jay1zcG9uc29yLXNpZw==']);
  const validated = validateSponsoredTrophyTx(signedBytes, toWireClaim(claim));
  assert.equal(validated.sender, WALLET_A);
  assert.equal(validated.gasOwner, SPONSOR_ADDR);
  assert.notEqual(validated.gasOwner, validated.sender);
});

test('2. Google zkLogin sponsored claim uses unified sponsored flow and succeeds', async () => {
  const h = createMockHarness();
  const claim = await h.core.signClaim({
    raceId: 'lobby2:1',
    recipient: WALLET_A,
    trackId: 'coral-city-circuit',
    position: 2,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  const digest = await digestFor(claim);
  h.txResults.set(digest, {
    executed: true,
    success: true,
    actualGasMist: 4_900_000,
    mintedObjectId: '0x' + '88'.repeat(32),
  });

  const googleZkSigner = {
    address: WALLET_A,
    signPersonalMessage: async () => 'zk-msg-sig',
    signTransaction: async ({ transactionBytes }) => ({
      bytes: transactionBytes,
      signature: 'emtsb2dpbi1zaWc=',
    }),
  };

  const res = await claimSponsoredTrophy({
    claim: toWireClaim(claim),
    signer: googleZkSigner,
    serverUrl: 'wss://race.example.com/lobby',
    sessionToken: 'tok-zk',
    fetchFn: h.clientFetch,
    executeTxFn: async (input) => {
      assert.equal(input.signatures[0], 'emtsb2dpbi1zaWc=');
      assert.equal(input.signatures[1], 'bW9jay1zcG9uc29yLXNpZw==');
      return { digest, success: true };
    },
  });
  assert.equal(res.digest, digest);
});

test('3. Sponsorship failure never falls back to self-funded gas and rejects tampered self-funded tx', async () => {
  const h = createMockHarness({ failSponsorRpc: true });
  const claim = await h.core.signClaim({
    raceId: 'lobby3:1',
    recipient: WALLET_A,
    trackId: 'area-fifty-fun',
    position: 3,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  let walletPrompted = false;
  let txExecuted = false;
  const signer = {
    address: WALLET_A,
    signPersonalMessage: async () => 'sig',
    signTransaction: async () => {
      walletPrompted = true;
      return { bytes: '', signature: '' };
    },
  };

  await assert.rejects(
    () =>
      claimSponsoredTrophy({
        claim: toWireClaim(claim),
        signer,
        serverUrl: 'wss://race.example.com/lobby',
        sessionToken: 'tok-3',
        fetchFn: h.clientFetch,
        executeTxFn: async () => {
          txExecuted = true;
          return { digest: 'x', success: true };
        },
      }),
    (err) => err instanceof SponsoredTrophyClaimError && err.code === 'sponsorship_failed',
  );
  assert.equal(walletPrompted, false);
  assert.equal(txExecuted, false);

  // Tampered tx where gasOwner === sender (player-funded) must be rejected before signing.
  const selfFundedBytes = await buildMockSponsoredTxBytes(claim, { gasOwner: WALLET_A });
  assert.throws(() => validateSponsoredTrophyTx(selfFundedBytes, toWireClaim(claim)), /not gas-sponsored/i);
});

test('4. Unsupported wallet gets clear explanation without sponsorship call or charge', async () => {
  const h = createMockHarness();
  const claim = await h.core.signClaim({
    raceId: 'lobby4:1',
    recipient: WALLET_A,
    trackId: 'downpour-drift',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  const unsupportedSigner = {
    address: WALLET_A,
    signPersonalMessage: async () => 'sig',
    // No signTransaction capability
  };

  await assert.rejects(
    () =>
      claimSponsoredTrophy({
        claim: toWireClaim(claim),
        signer: unsupportedSigner,
        serverUrl: 'wss://race.example.com/lobby',
        sessionToken: 'tok-4',
        fetchFn: h.clientFetch,
      }),
    (err) =>
      err instanceof SponsoredTrophyClaimError && err.code === 'unsupported_wallet' && /not charged/i.test(err.message),
  );
  assert.equal(h.getSponsorCalls(), 0);
});

test('5. Failed transaction effects do not report success and do not mark trophy collected', async () => {
  const h = createMockHarness();
  const claim = await h.core.signClaim({
    raceId: 'lobby5:1',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 2,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  const failedDigest = await digestFor(claim);
  h.txResults.set(failedDigest, { executed: true, success: false, actualGasMist: 2_000_000, mintedObjectId: null });

  const signer = {
    address: WALLET_A,
    signPersonalMessage: async () => 'sig',
    signTransaction: async ({ transactionBytes }) => ({ bytes: transactionBytes, signature: 'd2FsbGV0LXNpZw==' }),
  };

  await assert.rejects(
    () =>
      claimSponsoredTrophy({
        claim: toWireClaim(claim),
        signer,
        serverUrl: 'wss://race.example.com/lobby',
        sessionToken: 'tok-5',
        fetchFn: h.clientFetch,
        executeTxFn: async () => ({ digest: failedDigest, success: false, error: 'MoveAbort' }),
      }),
    (err) => err instanceof SponsoredTrophyClaimError && err.code === 'execution_failed',
  );

  // Give best-effort confirm microtask a tick to finish.
  await new Promise((r) => setTimeout(r, 10));

  // Trophy must NOT be marked collected, so a future race win can still earn it.
  const retryClaim = await h.core.signClaim({
    raceId: 'lobby5:2',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 2,
    stateHash: STATE_HASH,
  });
  assert.ok(retryClaim);
});

test('6. Duplicate trophy prevention enforces 12 unique trophies permanently', async () => {
  assert.equal(TROPHY_CATALOG.length, 12);
  const h = createMockHarness();

  const first = await h.core.signClaim({
    raceId: 'lobby6:1',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(first);
  const sp = await h.core.sponsorClaim(WALLET_A, 'lobby6:1');
  assert.equal(sp.ok, true);
  const digest = await digestFor(first);
  h.txResults.set(digest, {
    executed: true,
    success: true,
    actualGasMist: 5_000_000,
    mintedObjectId: '0x' + '61'.repeat(32),
  });
  const conf = await h.core.confirmClaim(WALLET_A, sp.reservationId, digest);
  assert.equal(conf.ok, true);

  // Second 1st-place win on the same track must return null (no duplicate trophy claim).
  const dup = await h.core.signClaim({
    raceId: 'lobby6:2',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.equal(dup, null);

  // Attempting to sponsor the original race again is rejected as already_collected.
  const dupSp = await h.core.sponsorClaim(WALLET_A, 'lobby6:1');
  assert.equal(dupSp.ok, false);
  assert.equal(dupSp.code, 'already_collected');

  // Finishing 2nd on the same track IS a distinct trophy slot and IS allowed.
  const silver = await h.core.signClaim({
    raceId: 'lobby6:3',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 2,
    stateHash: STATE_HASH,
  });
  assert.ok(silver);
});

test('7. Concurrent sponsorship requests for the same slot are rejected atomically', async () => {
  let releaseSponsor;
  const gate = new Promise((r) => {
    releaseSponsor = r;
  });
  const h = createMockHarness({
    onSponsorCall: async () => {
      await gate;
    },
  });
  const claim = await h.core.signClaim({
    raceId: 'lobby7:1',
    recipient: WALLET_A,
    trackId: 'coral-city-circuit',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  const p1 = h.core.sponsorClaim(WALLET_A, 'lobby7:1');
  const p2 = h.core.sponsorClaim(WALLET_A, 'lobby7:1');
  releaseSponsor();
  const [r1, r2] = await Promise.all([p1, p2]);

  const successes = [r1, r2].filter((r) => r.ok);
  const conflicts = [r1, r2].filter((r) => !r.ok && r.code === 'in_flight');
  assert.equal(successes.length, 1);
  assert.equal(conflicts.length, 1);
  assert.equal(h.getSponsorCalls(), 1);
});

test('8. Expired claims and expired reservations are handled safely without permanent lockout or budget leak', async () => {
  const h = createMockHarness({
    env: {
      SPONSOR_MAX_GAS_BUDGET_MIST: '15000000',
      SPONSOR_WALLET_LIMIT_MIST: '30000000', // allows 2 reservations max
    },
  });
  const claim = await h.core.signClaim({
    raceId: 'lobby8:1',
    recipient: WALLET_A,
    trackId: 'area-fifty-fun',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  // First sponsorship succeeds, then expires without confirmation -> transitions to 'uncertain' (budget stays counted!).
  const r1 = await h.core.sponsorClaim(WALLET_A, 'lobby8:1');
  assert.equal(r1.ok, true);
  h.advanceTime(SPONSOR_RESERVATION_TTL_MS + 1000);

  // Player was NOT permanently marked collected, so a retry is allowed while within wallet budget (2nd of 2).
  const r2 = await h.core.sponsorClaim(WALLET_A, 'lobby8:1');
  assert.equal(r2.ok, true);
  h.advanceTime(SPONSOR_RESERVATION_TTL_MS + 1000);

  // 3rd attempt must be blocked by wallet limit because expired reservations stayed conservatively accounted for!
  const r3 = await h.core.sponsorClaim(WALLET_A, 'lobby8:1');
  assert.equal(r3.ok, false);
  assert.equal(r3.code, 'budget_limit');

  // After claim TTL passes, sponsorClaim returns 410 claim_expired, and an unclaimed offer is still not collected.
  h.advanceTime(BADGE_CLAIM_TTL_MS + 1000);
  const expiredRes = await h.core.sponsorClaim(WALLET_A, 'lobby8:1');
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.code, 'claim_expired');

  // Fresh race on the same slot can still issue a new claim because expired offer was never marked collected.
  const fresh = await h.core.signClaim({
    raceId: 'lobby8:2',
    recipient: WALLET_A,
    trackId: 'area-fifty-fun',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(fresh);
});

test('9. Budget enforcement: disabled switch, missing config, wallet/daily/total caps, and min fund balance fail closed', async () => {
  // Disabled by default or missing any cap -> fails closed.
  assert.equal(parseSponsorshipConfig(baseEnv({ SPONSORSHIP_ENABLED: '0' })), null);
  assert.equal(parseSponsorshipConfig(baseEnv({ SPONSOR_DAILY_LIMIT_MIST: '' })), null);
  assert.equal(parseSponsorshipConfig(baseEnv({ SPONSOR_MIN_FUND_BALANCE_MIST: '0' })), null);

  // Daily limit cap (15M max per tx, 15M daily cap -> 1st succeeds, 2nd wallet blocked by daily cap).
  const hDaily = createMockHarness({
    env: {
      SPONSOR_MAX_GAS_BUDGET_MIST: '15000000',
      SPONSOR_WALLET_LIMIT_MIST: '200000000',
      SPONSOR_DAILY_LIMIT_MIST: '17000000',
      SPONSOR_TOTAL_LIMIT_MIST: '200000000',
    },
  });
  await hDaily.core.signClaim({
    raceId: 'd:1',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 1,
    stateHash: STATE_HASH,
  });
  await hDaily.core.signClaim({
    raceId: 'd:2',
    recipient: WALLET_B,
    trackId: 'sno-fi-summit',
    position: 2,
    stateHash: STATE_HASH,
  });
  assert.equal((await hDaily.core.sponsorClaim(WALLET_A, 'd:1')).ok, true);
  const dailyBlocked = await hDaily.core.sponsorClaim(WALLET_B, 'd:2');
  assert.equal(dailyBlocked.ok, false);
  assert.equal(dailyBlocked.code, 'budget_limit');

  // Minimum Shinami fund balance threshold fails closed without exposing fund amount.
  const hFund = createMockHarness({
    fundBalance: 2_010_000_000, // 2.01 SUI; after 0.015 SUI tx < 2.0 SUI min threshold!
  });
  await hFund.core.signClaim({
    raceId: 'f:1',
    recipient: WALLET_A,
    trackId: 'downpour-drift',
    position: 1,
    stateHash: STATE_HASH,
  });
  const lowFund = await hFund.core.sponsorClaim(WALLET_A, 'f:1');
  assert.equal(lowFund.ok, false);
  assert.equal(lowFund.code, 'fund_unavailable');
  assert.equal(/\d/.test(lowFund.error), false, 'error must not leak fund balance figures');
});

test('10. Opt-out persistence defaults to new trophies only, persists off, and can be restored', () => {
  const def = defaultProfile(WALLET_A);
  assert.equal(def.trophies.mode, 'new');

  const optedOut = parseProfile({ ...def, trophies: { mode: 'off' } }, WALLET_A);
  assert.equal(optedOut.trophies.mode, 'off');

  const merged = mergeProfiles(
    { ...def, meta: { ...def.meta, updatedAt: 100 } },
    {
      ...optedOut,
      meta: { ...optedOut.meta, updatedAt: 200, onboarded: true },
      identity: { ...optedOut.identity, name: 'RacerOne' },
    },
  );
  assert.equal(merged.trophies.mode, 'off');

  const restored = parseProfile({ ...merged, trophies: { mode: 'new' } }, WALLET_A);
  assert.equal(restored.trophies.mode, 'new');

  const corrupted = parseProfile({ ...def, trophies: { mode: 'invalid' } }, WALLET_A);
  assert.equal(corrupted.trophies.mode, 'new');
});

test('11. Wallet switching rejects mismatched trophy recipient before sponsorship or signing', async () => {
  const h = createMockHarness();
  const claim = await h.core.signClaim({
    raceId: 'lobby11:1',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.ok(claim);

  const switchedSigner = {
    address: WALLET_B,
    signPersonalMessage: async () => 'sig',
    signTransaction: async () => {
      throw new Error('must never be called for wrong wallet');
    },
  };

  await assert.rejects(
    () =>
      claimSponsoredTrophy({
        claim: toWireClaim(claim),
        signer: switchedSigner,
        serverUrl: 'wss://race.example.com/lobby',
        sessionToken: 'tok-b',
        fetchFn: h.clientFetch,
      }),
    (err) => err instanceof SponsoredTrophyClaimError && err.code === 'wallet_mismatch',
  );
  assert.equal(h.getSponsorCalls(), 0);
});

test('12. Existing mainnet badge recognition (including base64 Move bytes & legacy track IDs) and Trophy Cabinet states', async () => {
  const existingObjId = '0x' + '42'.repeat(32);
  // Simulate Sui GraphQL returning base64-encoded vector<u8> for legacy "waterpark-washout" -> "sno-fi-summit".
  const parsed = parseBadgeObjectNode({
    address: existingObjId,
    contents: {
      json: {
        track_id: Buffer.from('waterpark-washout', 'utf8').toString('base64'),
        race_id: Buffer.from('legacy-race-1', 'utf8').toString('base64'),
        position: 1,
        minted_at_ms: '1760000000000',
      },
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.slotKey, 'sno-fi-summit:1');
  assert.equal(parsed.objectId, existingObjId);

  // fetchOwnedTrophies recognizes it via mocked Sui GraphQL.
  const owned = await fetchOwnedTrophies(WALLET_A, {
    graphqlUrl: 'http://mock-sui.local/graphql',
    fetchFn: async () =>
      Response.json({
        data: {
          address: {
            objects: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  address: existingObjId,
                  contents: {
                    json: {
                      track_id: Buffer.from('sno-fi-summit', 'utf8').toString('base64'),
                      race_id: Buffer.from('mainnet-race-1', 'utf8').toString('base64'),
                      position: 1,
                      minted_at_ms: '1760000000000',
                    },
                  },
                },
              ],
            },
          },
        },
      }),
  });
  assert.equal(owned.length, 1);
  assert.equal(owned[0].slotKey, 'sno-fi-summit:1');

  // Server recognizes existing mainnet badge and prevents duplicate claim issuance.
  const h = createMockHarness({ initialOwned: [[WALLET_A, owned]] });
  const dupClaim = await h.core.signClaim({
    raceId: 'new-race-after-v1:1',
    recipient: WALLET_A,
    trackId: 'sno-fi-summit',
    position: 1,
    stateHash: STATE_HASH,
  });
  assert.equal(dupClaim, null);

  // Trophy Cabinet HTML reflects 1/12 progress, illuminated earned slot with Suiscan link, and offline/unavailable states.
  const readyHtml = renderTrophyCabinetHtml({ mode: 'new', state: { status: 'ready', items: owned } });
  assert.match(readyHtml, /1\/12/);
  assert.match(readyHtml, new RegExp(`https://suiscan\\.xyz/mainnet/object/${existingObjId}`));
  assert.match(readyHtml, /New trophies only/);

  const offlineHtml = renderTrophyCabinetHtml({ mode: 'off', state: { status: 'offline', message: 'Offline test' } });
  assert.match(offlineHtml, /Offline test/);
  assert.match(offlineHtml, /—\/12/);

  const loadingHtml = renderTrophyCabinetHtml({ mode: 'new', state: { status: 'loading' } });
  assert.match(loadingHtml, /…\/12/);
});

test('13. Showcase isolation and login screen preserve requirements without restoring removed tagline', () => {
  const mainSrc = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(mainSrc, /id="landing-showcase"/);
  assert.match(mainSrc, /CLAY Showcase/);
  assert.match(mainSrc, /All tracks unlocked/);
  assert.match(mainSrc, /if \(guestOnly \|\| showcase\) return;/);
  assert.match(mainSrc, /onChainTrophiesEnabled:\s*\(\)\s*=>\s*!showcase/);
  assert.equal(/A TapDrop Game/i.test(mainSrc), false, 'must not restore removed TapDrop tagline');

  // Verify /shinami/gas proxy was removed from race-worker router while zkwallet/zkprover remain.
  const workerSrc = fs.readFileSync(new URL('../race-worker/src/index.ts', import.meta.url), 'utf8');
  assert.ok(workerSrc.includes('/^\\/shinami\\/(zkwallet|zkprover)\\/?$/'));
  assert.equal(
    /gas_sponsorTransactionBlock/.test(workerSrc),
    false,
    'worker router must not proxy gas_sponsorTransactionBlock',
  );
  assert.match(workerSrc, /\/trophy\/sponsor/);
  assert.match(workerSrc, /\/trophy\/confirm/);

  // Verify trophySlotKey rejects unknown tracks and out-of-range positions.
  assert.equal(trophySlotKey('sno-fi-summit', 1), 'sno-fi-summit:1');
  assert.equal(trophySlotKey('waterpark-washout', 3), 'sno-fi-summit:3');
  assert.equal(trophySlotKey('sno-fi-summit', 4), null);
  assert.equal(trophySlotKey('unknown-track', 1), null);
});

const finish = { raceId: 'race:1', recipient: WALLET_A, trackId: 'sno-fi-summit', position: 1, stateHash: STATE_HASH };

test('Reject confirmation for any other transaction before consulting the chain', async () => {
  const h = createMockHarness();
  const offer = await h.core.signClaim(finish);
  const reservation = await h.core.sponsorClaim(WALLET_A, finish.raceId);
  const unrelated = '1'.repeat(44);
  h.txResults.set(unrelated, { executed: true, success: true, actualGasMist: 1, mintedObjectId: WALLET_B });
  assert.equal((await h.core.confirmClaim(WALLET_A, reservation.reservationId, unrelated)).ok, false);
  const row = h.sql.db.prepare('SELECT * FROM sponsor_reservations').get();
  assert.equal(row.status, 'sponsored');
  assert.equal(row.tx_digest, await digestFor(offer));
  assert.equal(h.sql.db.prepare('SELECT count(*) AS n FROM collected_trophies').get().n, 0);
});

test('Two qualifying races per trophy share a single mint key across all twelve slots', async () => {
  const h = createMockHarness();
  const ids = new Set();
  for (const { trackId, position, slotKey } of TROPHY_CATALOG) {
    const [a, b] = await Promise.all(
      [1, 2].map((n) =>
        h.core.signClaim({ ...finish, trackId, position, raceId: slotKey + ':' + n, stateHash: String(n).repeat(64) }),
      ),
    );
    assert.deepEqual(a, b);
    ids.add(a.raceId);
    h.advanceTime(BADGE_CLAIM_TTL_MS + 1);
    const renewed = await h.core.signClaim({ ...finish, trackId, position, raceId: slotKey + ':3' });
    assert.equal(renewed.raceId, a.raceId);
    assert.equal(renewed.stateHash, a.stateHash);
    assert.ok(renewed.expiresAtMs > a.expiresAtMs);
  }
  assert.equal(ids.size, 12);
});

test('Confirmed gas never releases budget for a second wallet beyond the lifetime cap', async () => {
  const h = createMockHarness({
    env: {
      SPONSOR_DAILY_LIMIT_MIST: '17000000',
      SPONSOR_TOTAL_LIMIT_MIST: '17000000',
      SPONSOR_WALLET_LIMIT_MIST: '15000000',
    },
  });
  const a = await h.core.signClaim(finish);
  const r = await h.core.sponsorClaim(WALLET_A, a.raceId);
  const d = await digestFor(a);
  h.txResults.set(d, { executed: true, success: true, actualGasMist: 5000000, mintedObjectId: WALLET_B });
  assert.equal((await h.core.confirmClaim(WALLET_A, r.reservationId, d)).status, 'confirmed');
  h.advanceTime(BADGE_CLAIM_TTL_MS + 1);
  await h.core.signClaim({ ...finish, recipient: WALLET_B });
  assert.equal((await h.core.sponsorClaim(WALLET_B, a.raceId)).code, 'budget_limit');
});

test('Malformed, incomplete and truncated ownership replies fail closed', async () => {
  for (const objects of [
    null,
    {},
    { nodes: [{}], pageInfo: { hasNextPage: false } },
    { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } },
  ]) {
    await assert.rejects(
      fetchOwnedTrophies(WALLET_A, { fetchFn: async () => Response.json({ data: { address: { objects } } }) }),
    );
  }
});

test('Opting out in flight stops signing or submitting', async () => {
  for (const at of ['before', 'sponsored', 'signed']) {
    const h = createMockHarness();
    const claim = toWireClaim(await h.core.signClaim(finish));
    let active = at !== 'before',
      signed = 0,
      executed = 0;
    await assert.rejects(
      claimSponsoredTrophy({
        claim,
        serverUrl: 'wss://race.example.com/lobby',
        sessionToken: 'local',
        active: () => active,
        fetchFn: async (...args) => {
          const r = await h.clientFetch(...args);
          if (at === 'sponsored') active = false;
          return r;
        },
        signer: {
          address: WALLET_A,
          signTransaction: async ({ transactionBytes }) => {
            signed++;
            active = false;
            return { bytes: transactionBytes, signature: 'mock' };
          },
        },
        executeTxFn: async () => {
          executed++;
        },
      }),
      /no longer active/,
    );
    assert.equal(h.getSponsorCalls(), at === 'before' ? 0 : 1);
    assert.equal(signed, at === 'signed' ? 1 : 0);
    assert.equal(executed, 0);
  }
});

test('A concurrent reservation cannot consume the fund floor', async () => {
  const h = createMockHarness({ fundBalance: 2020000000 });
  await h.core.signClaim(finish);
  await h.core.signClaim({ ...finish, recipient: WALLET_B });
  const outcomes = await Promise.all([WALLET_A, WALLET_B].map((a) => h.core.sponsorClaim(a, finish.raceId)));
  assert.ok(outcomes.filter((r) => r.ok).length <= 1);
  assert.ok(h.getSponsorCalls() <= 1);
});

test('Disabled sponsorship produces no new signed offer or provider request', async () => {
  const h = createMockHarness({ env: { SPONSORSHIP_ENABLED: '0' } });
  assert.equal(await h.core.signClaim(finish), null);
  assert.equal((await h.core.sponsorClaim(WALLET_A, finish.raceId)).code, 'sponsorship_disabled');
  assert.equal(h.getSponsorCalls(), 0);
});

test('Gas and the flat fee must both fit above the fund floor', async () => {
  for (const [fundBalance, allowed] of [
    [2016999999, false],
    [2017000000, true],
  ]) {
    const h = createMockHarness({ fundBalance });
    await h.core.signClaim(finish);
    assert.equal((await h.core.sponsorClaim(WALLET_A, finish.raceId)).ok, allowed);
    assert.equal(h.getSponsorCalls(), Number(allowed));
  }
  assert.equal(parseSponsorshipConfig(baseEnv({ SPONSOR_MAX_GAS_BUDGET_MIST: '20000001' })), null);
});

test('Two gas budgets fit but their fees exceed the global caps', async () => {
  for (const daily of [true, false]) {
    const h = createMockHarness({
      env: {
        SPONSOR_DAILY_LIMIT_MIST: '33999999',
        SPONSOR_TOTAL_LIMIT_MIST: daily ? '600000000' : '33999999',
        SPONSOR_WALLET_LIMIT_MIST: '30000000',
      },
    });
    await h.core.signClaim(finish);
    assert.equal((await h.core.sponsorClaim(WALLET_A, finish.raceId)).ok, true);
    if (!daily) h.advanceTime(BADGE_CLAIM_TTL_MS + 1);
    await h.core.signClaim({ ...finish, recipient: WALLET_B });
    assert.equal((await h.core.sponsorClaim(WALLET_B, finish.raceId)).code, 'budget_limit');
    assert.equal(h.getSponsorCalls(), 1);
  }
});
