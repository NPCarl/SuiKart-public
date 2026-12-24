import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { AuthService } from '../src/auth.ts';
import { resultMessage, signResult, rawPublicKey, keyFromSeed } from '../src/resultMessage.ts';
import { SignLedger } from '../src/signLedger.ts';
import { Settlement } from '../src/settlement.ts';
import { MockChain } from '../src/chain/mockChain.ts';
import { TokenBucket, KeyedLimiter } from '../src/rateLimit.ts';
import { parseClientMessage } from '../../shared/net/protocol.ts';
import { decideOutcome, RaceEngine } from '../src/raceEngine.ts';
import { createRace } from '../../shared/sim/index.ts';
import { OVAL_TRACK } from '../../shared/sim/index.ts';
import { registerTrack } from '../../shared/net/trackRegistry.ts';
// The Oval is no longer playable but remains the small, fast test fixture here.
registerTrack(OVAL_TRACK);
import { loadSigningKey } from '../src/config.ts';
import { gridOrder } from '../src/room.ts';
import { gridPads, gridLane } from '../../shared/sim/grid.ts';
import { requireTrack } from '../../shared/net/trackRegistry.ts';
import * as ref from './fixtures/genVectorsRef.mjs';
import { tmpDir } from './helpers.ts';
import '../src/log.ts';

// ------------------------------------------------------------ result message
test('result message matches the contract known-answer vector byte-for-byte', () => {
  const k = ref.KAT_T0_P2;
  const ours = resultMessage(k.arena, k.lobby, BigInt(k.race), k.winner);
  assert.equal(ours.length, 122);
  assert.equal(ours.toString('hex'), k.msg);
  assert.deepEqual(ours, ref.resultMessage(k.arena, k.lobby, k.race, k.winner));
  // Signing with test key A (seed 0xa1*32) reproduces the vector signature exactly (ed25519 is deterministic).
  const key = keyFromSeed(Buffer.alloc(32, 0xa1));
  assert.equal(rawPublicKey(key).toString('hex'), k.pubkeyA);
  assert.equal(signResult(key, ours).toString('hex'), k.sig);
  assert.ok(crypto.verify(null, ours, crypto.createPublicKey(key), Buffer.from(k.sig, 'hex')));
});

test('result message encoder agrees with reference on random inputs', () => {
  for (let i = 0; i < 200; i++) {
    const a = '0x' + crypto.randomBytes(32).toString('hex'),
      l = '0x' + crypto.randomBytes(32).toString('hex');
    const w = '0x' + crypto.randomBytes(32).toString('hex');
    const r = crypto.randomBytes(8).readBigUInt64LE();
    assert.deepEqual(resultMessage(a, l, r, w), ref.resultMessage(a, l, r, w));
  }
  assert.throws(() => resultMessage('0x1', '0x2', -1n, '0x3'));
  assert.throws(() => resultMessage('0x1', '0x2', 1n << 64n, '0x3'));
  assert.throws(() => resultMessage('zz', '0x2', 1n, '0x3'));
});

// ------------------------------------------------------------ auth
function authSvc(now = () => Date.now()) {
  return new AuthService({ domain: 'test.suikart', challengeTtlMs: 60_000, sessionTtlMs: 60_000, now });
}
const sign = async (kp: Ed25519Keypair, m: string) =>
  (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature;

test('auth: happy path', async () => {
  const a = authSvc(),
    kp = new Ed25519Keypair();
  const ch = a.issueChallenge();
  assert.match(ch.message, /Domain: test\.suikart/);
  const r = await a.verify(ch, kp.toSuiAddress(), await sign(kp, ch.message));
  assert.deepEqual(r, { ok: true, address: kp.toSuiAddress() });
});

test('auth: forged signature (other key / other message / claimed address mismatch)', async () => {
  const a = authSvc(),
    kp = new Ed25519Keypair(),
    evil = new Ed25519Keypair();
  let ch = a.issueChallenge();
  assert.equal((await a.verify(ch, kp.toSuiAddress(), await sign(evil, ch.message))).ok, false);
  ch = a.issueChallenge();
  assert.equal((await a.verify(ch, kp.toSuiAddress(), await sign(kp, ch.message + 'x'))).ok, false);
  ch = a.issueChallenge();
  assert.equal((await a.verify(ch, kp.toSuiAddress(), 'AAAA')).ok, false);
});

test('auth: expired challenge rejected', async () => {
  let t = 1_000_000;
  const a = authSvc(() => t),
    kp = new Ed25519Keypair();
  const ch = a.issueChallenge();
  const s = await sign(kp, ch.message);
  t += 60_001;
  assert.deepEqual(await a.verify(ch, kp.toSuiAddress(), s), { ok: false, code: 'expired' });
});

test('auth: replayed nonce rejected (single use, even after success)', async () => {
  const a = authSvc(),
    kp = new Ed25519Keypair();
  const ch = a.issueChallenge(),
    s = await sign(kp, ch.message);
  assert.equal((await a.verify(ch, kp.toSuiAddress(), s)).ok, true);
  assert.deepEqual(await a.verify(ch, kp.toSuiAddress(), s), { ok: false, code: 'nonce_used' });
  // A nonce from another server instance / never issued is also rejected.
  const b = authSvc();
  assert.deepEqual(await b.verify(ch, kp.toSuiAddress(), s), { ok: false, code: 'nonce_used' });
});

test('auth: session tokens resume and expire', () => {
  let t = 0;
  const a = authSvc(() => t);
  const s = a.issueSession('0x' + 'ab'.repeat(32));
  assert.equal(a.resume(s.token), '0x' + 'ab'.repeat(32));
  // Tamper with the last character (always to a different one: a fixed 'A' matched the real token ~1 run in 64).
  assert.equal(a.resume(s.token.slice(0, -1) + (s.token.endsWith('A') ? 'B' : 'A')), null);
  t += 60_001;
  assert.equal(a.resume(s.token), null);
});

// ------------------------------------------------------------ rate limits
test('token bucket and keyed limiter', () => {
  let t = 0;
  const b = new TokenBucket(10, 5, () => t);
  for (let i = 0; i < 5; i++) assert.ok(b.take());
  assert.equal(b.take(), false);
  t += 100;
  assert.ok(b.take());
  assert.equal(b.take(), false);
  const k = new KeyedLimiter(1, 2, 3, () => t);
  assert.ok(k.take('a'));
  assert.ok(k.take('a'));
  assert.equal(k.take('a'), false);
  assert.ok(k.take('b'));
});

// ------------------------------------------------------------ protocol parsing
test('malformed client messages are rejected', () => {
  const bad = [
    'not json',
    'null',
    '[]',
    '{}',
    '{"t":"x"}',
    '{"t":"i","s":1,"c":1,"st":2,"b":1}', // steer out of range
    '{"t":"i","s":1,"c":1,"st":"0","b":1}', // wrong type
    '{"t":"i","s":-1,"c":1,"st":0,"b":1}', // negative seq
    '{"t":"i","s":1.5,"c":1,"st":0,"b":1}', // non-integer seq
    '{"t":"i","s":1,"c":1,"st":0,"b":16}', // unknown bits (8 is the item button since the items step)
    '{"t":"join","lobby":"0x' + '1'.repeat(64) + '","items":"yes"}', // items choice must be a boolean
    '{"t":"i","s":1,"c":1,"st":0,"b":1,"x":{"pos":1}}', // extra keys (e.g. client position)
    '{"t":"i","s":1,"c":1,"st":NaN,"b":1}',
    '{"t":"auth","address":"0x12","signature":"AA=="}',
    '{"t":"join","lobby":"0x' + '1'.repeat(64) + '","kart":"<script>"}',
    '{"t":"hello","v":99}',
    '{"t":"i","s":1,"c":1,"st":0,"b":1,"__proto__":{"a":1}}',
    'x'.repeat(2000),
  ];
  for (const m of bad) assert.equal(parseClientMessage(m), null, m.slice(0, 60));
  assert.deepEqual(parseClientMessage('{"t":"i","s":3,"c":9,"st":-0.5,"b":5}'), { t: 'i', s: 3, c: 9, st: -0.5, b: 5 });
});

// ------------------------------------------------------------ outcome policy
const H = (n: string) => '0x' + n.repeat(64).slice(0, 64);
function setup() {
  return {
    trackId: OVAL_TRACK.id,
    seed: 1,
    laps: 1,
    difficulty: 'hard' as const,
    kartIds: ['shell', 'steam', 'ufo', 'paper', 'shopping', 'cloud'],
    drivers: ['ai', 'human', 'ai', 'human', 'ai', 'ai'] as ('ai' | 'human')[],
    humans: [
      { kart: 1, address: H('a') },
      { kart: 3, address: H('b') },
    ],
    maxTicks: 100,
  };
}
test('AI finishing first never wins; best human does', () => {
  const s = setup();
  const race = createRace({ seed: 1, track: OVAL_TRACK, kartIds: s.kartIds, drivers: s.drivers, laps: 1 });
  const fin = (i: number, place: number) => {
    race.karts[i].finished = true;
    race.karts[i].finishPlace = place;
  };
  fin(0, 1);
  fin(2, 2);
  fin(3, 3);
  fin(1, 4);
  const o = decideOutcome(race, s, new Set(), 'all_humans_done');
  assert.equal(o.order[0], 0);
  assert.equal(o.winnerKart, 3);
  assert.equal(o.winner, H('b'));
});
test('DNF ranks below finishers; all-DNF -> most progress wins', () => {
  const s = setup();
  const race = createRace({ seed: 1, track: OVAL_TRACK, kartIds: s.kartIds, drivers: s.drivers, laps: 1 });
  race.karts[3].total = 0.9;
  race.karts[1].total = 0.2;
  race.karts[1].finished = true;
  race.karts[1].finishPlace = 1;
  let o = decideOutcome(race, s, new Set([3]), 'all_humans_done');
  assert.equal(o.winnerKart, 1);
  assert.equal(o.order[o.order.length - 1], 3);
  race.karts[1].finished = false;
  race.karts[1].finishPlace = 0;
  o = decideOutcome(race, s, new Set([1, 3]), 'all_humans_done');
  assert.equal(o.winnerKart, 3, 'all DNF: most progress');
});
test('RaceEngine refuses a non-race with <2 humans', () => {
  const s = setup();
  s.humans = [s.humans[0]];
  assert.throws(() => new RaceEngine(s));
});

// ------------------------------------------------------------ sign-once ledger
test('sign at most once per (lobby, race): different winner refused, survives restart', () => {
  const dir = tmpDir();
  const chain = new MockChain();
  const key = keyFromSeed(Buffer.alloc(32, 7));
  const L = '0x' + '2'.repeat(64),
    A = H('a'),
    B = H('b');
  const s1 = new Settlement(chain, key, new SignLedger(dir));
  const r1 = s1.sign(L, 5n, A, [A, B]);
  assert.throws(() => s1.sign(L, 5n, B, [A, B]), /different winner/);
  assert.throws(() => s1.sign(L, 6n, '0x' + 'c'.repeat(64), [A, B]), /not seated/);
  assert.throws(() => s1.sign(L, 0n, A, [A, B]), /not locked/);
  // Restart: ledger reloaded from disk.
  const s2 = new Settlement(chain, key, new SignLedger(dir));
  assert.throws(() => s2.sign(L, 5n, B, [A, B]), /different winner/);
  assert.deepEqual(s2.sign(L, 5n, A, [A, B]).signature, r1.signature, 'same winner re-issues identical signature');
  const lines = fs.readFileSync(path.join(dir, 'sign-ledger.jsonl'), 'utf8');
  assert.ok(!lines.includes(key.export({ format: 'der', type: 'pkcs8' }).toString('hex')));
});

test('signing key loads from file and rejects world-readable files', () => {
  const dir = tmpDir(),
    f = path.join(dir, 'k');
  fs.writeFileSync(f, 'a1'.repeat(32), { mode: 0o600 });
  const k = loadSigningKey({ SUIKART_RESULT_KEY_FILE: f });
  assert.equal(rawPublicKey(k).toString('hex'), ref.KAT_T0_P2.pubkeyA);
  fs.chmodSync(f, 0o644);
  assert.throws(() => loadSigningKey({ SUIKART_RESULT_KEY_FILE: f }), /chmod 600/);
  assert.throws(() => loadSigningKey({}), /not set/);
});

// ------------------------------------------------------------ start grid
test('grid: humans take the front pads in a seeded random order, CPUs the pads behind', () => {
  for (let h = 0; h <= 6; h++)
    for (let seed = 0; seed < 200; seed++) {
      const o = gridOrder(h, 6, seed);
      assert.deepEqual(
        [...o].sort((a, b) => a - b),
        [0, 1, 2, 3, 4, 5],
        'every pad used once',
      );
      assert.deepEqual(
        o.slice(0, h).sort((a, b) => a - b),
        [...Array(h).keys()],
        'humans on the front pads',
      );
      assert.deepEqual(
        o.slice(h),
        Array.from({ length: 6 - h }, (_, i) => h + i),
        'CPUs behind, in order',
      );
    }
  assert.deepEqual(gridOrder(3, 6, 42), gridOrder(3, 6, 42), 'same seed, same grid');
  // The creator (seat 0) is not always on pad 0: over many seeds every front pad comes up about equally.
  const counts = [0, 0, 0];
  for (let seed = 0; seed < 3000; seed++) counts[gridOrder(3, 6, seed)[0]]++;
  for (const c of counts) assert.ok(c > 850 && c < 1150, 'creator pad spread ' + counts.join('/'));
});

test('grid: three abreast in two staggered rows, on the road and clear of each other on every track', () => {
  for (const hw of [8, 10, 12]) {
    const pads = gridPads(hw),
      lane = gridLane(hw);
    assert.equal(pads.length, 6);
    assert.equal(new Set(pads.slice(0, 3).map((p) => p.behind)).size, 1, 'the front row is level');
    assert.ok(pads[5].behind - pads[0].behind <= 6, 'the back row is one short row behind');
    // Every back-row kart is half a lane off the karts in front: never directly behind one.
    for (const b of pads.slice(3))
      for (const f of pads.slice(0, 3))
        assert.ok(Math.abs(b.lateral - f.lateral) >= lane / 2 - 1e-9, 'back pad stacked behind a front pad');
  }
  // The four race tracks (the registry also holds small test fixtures with their own grids).
  for (const id of ['coral-city-circuit', 'downpour-drift', 'area-fifty-fun', 'sno-fi-summit']) {
    const t = requireTrack(id),
      L = t.length;
    const m = t.startGrid.map((g) => {
      const p = g.progress;
      return { p, u: (p > 0.5 ? p - 1 : p) * L, lat: g.lateral };
    });
    for (const a of m) {
      assert.ok(
        Math.abs(a.lat) + 1.75 <= t.halfWidthAt(a.p) - 1 + 1e-9,
        id + ': pad off the road at ' + a.lat.toFixed(2) + ' m',
      );
      for (const b of m) if (a !== b) assert.ok(Math.hypot(a.u - b.u, a.lat - b.lat) >= 3.6, id + ': pads overlap');
    }
  }
});

// ------------------------------------------------------------ badge claims
import { BadgeClaimSigner, badgeClaimMessage } from '../src/badge.ts';

const REGISTRY = '0x' + '11'.repeat(32);
const WINNER = '0x' + '22'.repeat(32);

test('badge claim: sign once, identical re-issue, different result refused', () => {
  const dir = tmpDir();
  const signer = new BadgeClaimSigner(keyFromSeed(Buffer.alloc(32, 0xb1)), REGISTRY, dir, () => 1_000_000);
  const hash = '00'.repeat(32);
  const first = signer.signClaim('race-1', WINNER, 'coral-city', 1, hash);
  assert.equal(first.position, 1);
  assert.equal(first.expiresAtMs, 1_000_000 + 24 * 60 * 60 * 1000);
  const again = signer.signClaim('race-1', WINNER, 'coral-city', 1, hash);
  assert.equal(again.signature, first.signature);
  assert.throws(() => signer.signClaim('race-1', WINNER, 'coral-city', 2, hash), /already recorded/);
  assert.throws(() => signer.signClaim('race-1', WINNER, 'coral-city', 1, '01'.repeat(32)), /already recorded/);
});

test('badge claim: survives restart and refuses expired claims', () => {
  const dir = tmpDir();
  const signer = new BadgeClaimSigner(keyFromSeed(Buffer.alloc(32, 0xb1)), REGISTRY, dir, () => 1_000_000);
  const hash = '00'.repeat(32);
  const first = signer.signClaim('race-2', WINNER, 'coral-city', 1, hash);
  const restarted = new BadgeClaimSigner(keyFromSeed(Buffer.alloc(32, 0xb1)), REGISTRY, dir, () => 1_000_000);
  assert.equal(restarted.signClaim('race-2', WINNER, 'coral-city', 1, hash).signature, first.signature);
  assert.throws(() => restarted.signClaim('race-3', WINNER, 'coral-city', 1, hash, 999_999), /already expired/);
});

test('badge claim: signature verifies against the raw public key', () => {
  const dir = tmpDir();
  const key = keyFromSeed(Buffer.alloc(32, 0xb1));
  const signer = new BadgeClaimSigner(key, REGISTRY, dir, () => 1_000_000);
  const claim = signer.signClaim('race-9', WINNER, 'coral-city', 2, 'ab'.repeat(32));
  const msg = badgeClaimMessage(
    REGISTRY,
    Buffer.from('race-9', 'utf8'),
    Buffer.from('ab'.repeat(32), 'hex'),
    WINNER,
    Buffer.from('coral-city', 'utf8'),
    2,
    claim.expiresAtMs,
  );
  assert.equal(crypto.verify(null, msg, crypto.createPublicKey(key), Buffer.from(claim.signature, 'hex')), true);
  assert.equal(rawPublicKey(key).length, 32);
});

test('badge claim: position outside the podium is refused', () => {
  const signer = new BadgeClaimSigner(keyFromSeed(Buffer.alloc(32, 0xb1)), REGISTRY, tmpDir(), () => 1_000_000);
  assert.throws(() => signer.signClaim('race-4', WINNER, 'coral-city', 4, '00'.repeat(32)), /1-3/);
  assert.throws(() => signer.signClaim('race-5', WINNER, 'coral-city', 0, '00'.repeat(32)), /1-3/);
});
