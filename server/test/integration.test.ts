// End-to-end over real WebSockets on localhost with a MockChain (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { startServer, startBot, waitFor, RawClient, LOBBY, TEST_KEY, type Harness } from './helpers.ts';
import { readRaceLog, replay } from '../src/raceLog.ts';
import { DEFAULT_ROOM_CONFIG } from '../src/config.ts';
import * as ref from './fixtures/genVectorsRef.mjs';

const SERVER_DIR = path.resolve(import.meta.dirname, '..');

function seat(h: Harness, ...kps: Ed25519Keypair[]) {
  h.chain.createLobby(
    LOBBY,
    kps.map((k) => k.toSuiAddress()),
  );
}

test('full mock race: 2 bot humans + 4 AI, locks, settles once with a contract-valid signature, replay matches', async () => {
  const h = await startServer();
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    const ba = startBot(h.url, LOBBY, { kp: a }),
      bb = startBot(h.url, LOBBY, { kp: b });
    await waitFor(() => !!ba.client.result && !!bb.client.result, 60_000, 'results');
    ba.stop();
    bb.stop();
    const room = [...h.server.rooms.values()][0];
    await room?.settleDone;
    assert.equal(h.chain.lockCalls, 1);
    assert.equal(h.chain.settlements.length, 1, 'settled exactly once');
    const r = ba.client.result!;
    assert.deepEqual(r, bb.client.result);
    assert.ok([a.toSuiAddress(), b.toSuiAddress()].includes(r.winner), 'winner is a seated human');
    const start = ba.client.start!;
    assert.equal(start.kartIds.length, 6);
    assert.equal(start.drivers.filter((d) => d === 'human').length, 2);
    assert.equal(start.drivers[r.winnerKart], 'human');
    // Signature: verify against the contract's message format using the reference encoder.
    const msg = ref.resultMessage(h.chain.arenaId, LOBBY, BigInt(r.raceId), r.winner);
    assert.equal(msg.length, 122);
    assert.equal(r.message, msg.toString('hex'));
    assert.ok(crypto.verify(null, msg, crypto.createPublicKey(TEST_KEY), Buffer.from(r.signature, 'hex')));
    assert.equal(h.chain.settlements[0].winner, r.winner);
    assert.equal(h.chain.settlements[0].signature.toString('hex'), r.signature);
    // Prediction worked: the client predicted ahead with acked inputs.
    assert.ok(ba.client.latestSnapshot()!.a[start.you] > 0, 'server acked inputs');
    // Replay (library + CLI).
    const logFile = room!.logFile!;
    const rep = replay(readRaceLog(logFile));
    assert.ok(rep.ok, rep.mismatches.join('; '));
    assert.equal(rep.outcome.winner, r.winner);
    const out = execFileSync(process.execPath, ['--experimental-strip-types', 'src/replayCli.ts', logFile], {
      cwd: SERVER_DIR,
      encoding: 'utf8',
    });
    assert.match(out, /^MATCH /);
  } finally {
    await h.close();
  }
});

test("rivals are drawn where the prediction has them, the race the player's kart bumps them in", async () => {
  // Owner, 2026-11-28: "I can just go right through players". Rivals were drawn interpolated in the past, metres
  // behind where the player's kart could bump them. Now every kart is drawn from the prediction, and only a correction
  // still easing out (under 4 m) can separate the two.
  const h = await startServer();
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    const ba = startBot(h.url, LOBBY, { kp: a }),
      bb = startBot(h.url, LOBBY, { kp: b, skill: 0.7 });
    let checked = 0,
      worst = 0;
    await waitFor(
      () => {
        const c = ba.client,
          race = c.status === 'racing' ? c.predicted : null,
          drawn = race ? c.renderKarts() : null;
        if (race && drawn)
          race.karts.forEach((k, i) => {
            if (i === c.you) return;
            worst = Math.max(worst, Math.hypot(drawn[i].pos.x - k.pos.x, drawn[i].pos.z - k.pos.z));
            checked++;
          });
        return !!c.result;
      },
      60_000,
      'result',
    );
    ba.stop();
    bb.stop();
    assert.ok(checked > 100, 'rivals were checked through the race');
    assert.ok(worst < 4, `every rival drawn within 4 m of its predicted place (worst ${worst.toFixed(2)} m)`);
  } finally {
    await h.close();
  }
});

test('replay detects a tampered log', async () => {
  const h = await startServer({ seed: 777 });
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    const ba = startBot(h.url, LOBBY, { kp: a }),
      bb = startBot(h.url, LOBBY, { kp: b, skill: 0.6 });
    await waitFor(() => !!ba.client.result, 60_000, 'result');
    ba.stop();
    bb.stop();
    const lines = readRaceLog([...h.server.rooms.values()][0].logFile!);
    // Flip one logged input of the winner to "brake".
    const idx = lines.findIndex((l, i) => i > 20 && l.type === 'in');
    (lines[idx] as { b: number }).b = 2;
    assert.equal(replay(lines).ok, false);
  } finally {
    await h.close();
  }
});

test('AI finishing first does not win: slow humans, the best human wins', async () => {
  const h = await startServer({ seed: 4242 });
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    // Humans throttle only 30% / 20% of the time so the AIs reliably finish first (at 50% / 40% a human
    // sometimes won outright after the wall-scrape change, making this test flaky).
    const ba = startBot(h.url, LOBBY, { kp: a, skill: 0.3 }),
      bb = startBot(h.url, LOBBY, { kp: b, skill: 0.2 });
    await waitFor(() => !!ba.client.result, 90_000, 'result');
    ba.stop();
    bb.stop();
    const r = ba.client.result!,
      start = ba.client.start!;
    assert.equal(start.drivers[r.order[0]], 'ai', 'an AI kart won the race on track');
    assert.equal(start.drivers[r.winnerKart], 'human');
    const humanPositions = r.order.filter((i) => start.drivers[i] === 'human');
    assert.equal(r.winnerKart, humanPositions[0], 'highest-placed human gets paid');
  } finally {
    await h.close();
  }
});

test('non-seated address is rejected', async () => {
  const h = await startServer();
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair(),
      evil = new Ed25519Keypair();
    seat(h, a, b);
    const c = new RawClient(h.url);
    await c.open();
    await c.auth(evil);
    c.send({ t: 'join', lobby: LOBBY });
    assert.equal((await c.next('error')).code, 'not_seated');
    // Unknown lobby
    c.send({ t: 'join', lobby: '0x' + '9'.repeat(64) });
    assert.equal((await c.next('error')).code, 'lobby_unavailable');
    // Joining without auth
    const d = new RawClient(h.url);
    await d.open();
    d.send({ t: 'join', lobby: LOBBY });
    assert.equal((await d.next('error')).code, 'not_authed');
    c.close();
    d.close();
  } finally {
    await h.close();
  }
});

test('auth over the wire: forged signature and replayed auth rejected', async () => {
  const h = await startServer();
  try {
    const kp = new Ed25519Keypair(),
      evil = new Ed25519Keypair();
    const c = new RawClient(h.url);
    await c.open();
    c.send({ t: 'hello', v: 1 });
    const ch = await c.next('challenge');
    const { signature } = await evil.signPersonalMessage(new TextEncoder().encode(ch.message));
    c.send({ t: 'auth', address: kp.toSuiAddress(), signature });
    // A good signature, but by another wallet than the one named.
    assert.equal((await c.next('error')).code, 'auth_wrong_account');
    // Replaying a valid signature on a new connection (different nonce) fails.
    const c2 = new RawClient(h.url);
    await c2.open();
    c2.send({ t: 'hello', v: 1 });
    const ch2 = await c2.next('challenge');
    const good = (await kp.signPersonalMessage(new TextEncoder().encode(ch2.message))).signature;
    c2.send({ t: 'auth', address: kp.toSuiAddress(), signature: good });
    await c2.next('authed');
    const c3 = new RawClient(h.url);
    await c3.open();
    c3.send({ t: 'hello', v: 1 });
    await c3.next('challenge');
    c3.send({ t: 'auth', address: kp.toSuiAddress(), signature: good });
    assert.equal((await c3.next('error')).code, 'auth_bad_signature');
    c.close();
    c2.close();
    c3.close();
  } finally {
    await h.close();
  }
});

test('auth attempts are rate limited per IP', async () => {
  const h = await startServer({ net: { authRatePerSec: 0.01, authBurst: 3, maxConnsPerIp: 50 } });
  try {
    const c = new RawClient(h.url);
    await c.open();
    for (let i = 0; i < 3; i++) {
      c.send({ t: 'hello', v: 1 });
      await c.next('challenge');
    }
    c.send({ t: 'hello', v: 1 });
    assert.equal((await c.next('error')).code, 'auth_rate_limited');
    const d = new RawClient(h.url);
    await d.open();
    d.send({ t: 'hello', v: 1 });
    assert.equal((await d.next('error')).code, 'auth_rate_limited', 'limit is per IP, not per socket');
    c.close();
    d.close();
  } finally {
    await h.close();
  }
});

test('message rate limit, oversize, malformed and binary traffic -> kicked', async () => {
  const h = await startServer({ net: { msgRatePerSec: 5, msgBurst: 5, maxViolations: 5 } });
  try {
    const c = new RawClient(h.url);
    await c.open();
    for (let i = 0; i < 20; i++) c.send({ t: 'ping', c: i });
    await waitFor(() => c.closed !== null, 5000, 'kick');
    assert.equal(c.closed!.code, 4029);
    const h2 = await startServer({ net: { maxViolations: 4 } });
    try {
      const d = new RawClient(h2.url);
      await d.open();
      d.send('{garbage');
      d.send({ t: 'i', s: 1, c: 1, st: 9, b: 0 });
      d.ws.send(new Uint8Array([1, 2, 3]));
      d.send({ t: 'auth', address: '0x' + '1'.repeat(64), signature: 'AA==' }); // auth without challenge
      await waitFor(() => d.closed !== null, 5000, 'kick');
      assert.equal(d.closed!.code, 4029);
      const e = new RawClient(h2.url);
      await e.open();
      e.send('{"t":"ping","c":1,"pad":"' + 'x'.repeat(5000) + '"}');
      await waitFor(() => e.closed !== null, 5000, 'oversize close');
      assert.equal(e.closed!.code, 1009, 'ws maxPayload closes oversize frames');
    } finally {
      await h2.close();
    }
  } finally {
    await h.close();
  }
});

test('per-connection input rules: seq must increase; second connection replaces the first', async () => {
  const h = await startServer({ room: { fillCountdownMs: 60_000 } });
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    const c1 = new RawClient(h.url);
    await c1.open();
    await c1.auth(a);
    c1.send({ t: 'join', lobby: LOBBY });
    await c1.next('lobby');
    c1.send({ t: 'i', s: 5, c: 1, st: 0, b: 1 });
    c1.send({ t: 'i', s: 5, c: 2, st: 0, b: 1 });
    c1.send({ t: 'i', s: 4, c: 3, st: 0, b: 1 });
    await new Promise((r) => setTimeout(r, 100));
    const conn = [...(h.server as any).wss.clients][0];
    assert.ok(conn, 'still connected');
    const c2 = new RawClient(h.url);
    await c2.open();
    await c2.auth(a);
    c2.send({ t: 'join', lobby: LOBBY });
    await c2.next('lobby');
    await waitFor(() => c1.closed !== null, 5000, 'old conn closed');
    assert.equal(c1.closed!.code, 4001);
    c2.close();
  } finally {
    await h.close();
  }
});

test('reconnect within the grace period keeps the seat (token resume)', async () => {
  const h = await startServer({ seed: 99 });
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    const ba = startBot(h.url, LOBBY, { kp: a }),
      bb = startBot(h.url, LOBBY, { kp: b });
    await waitFor(() => ba.client.status === 'racing' && (ba.client.latestSnapshot()?.k ?? 0) > 200, 30_000, 'racing');
    const you = ba.client.you;
    ba.client.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    ba.client.connect(); // resumes with session token, re-joins
    await waitFor(() => !!ba.client.result && !!bb.client.result, 60_000, 'results');
    ba.stop();
    bb.stop();
    assert.equal(ba.client.you, you, 'same kart after reconnect');
    assert.ok(!ba.client.result!.dnf.includes(you), 'not DNF');
    await [...h.server.rooms.values()][0]?.settleDone;
    assert.equal(h.chain.settlements.length, 1);
  } finally {
    await h.close();
  }
});

test('no reconnect within the grace period -> DNF, other human wins', async () => {
  assert.equal(DEFAULT_ROOM_CONFIG.reconnectGraceMs, 30_000, 'production grace is 30 s');
  const h = await startServer({ seed: 5, room: { reconnectGraceMs: 400 } });
  try {
    const a = new Ed25519Keypair(),
      b = new Ed25519Keypair();
    seat(h, a, b);
    const ba = startBot(h.url, LOBBY, { kp: a }),
      bb = startBot(h.url, LOBBY, { kp: b, skill: 0.3 });
    await waitFor(() => ba.client.status === 'racing' && (ba.client.latestSnapshot()?.k ?? 0) > 300, 30_000, 'racing');
    const aKart = ba.client.you,
      bKart = bb.client.you;
    ba.stop();
    ba.client.disconnect();
    await waitFor(() => !!bb.client.result, 60_000, 'result');
    bb.stop();
    const r = bb.client.result!;
    assert.deepEqual(r.dnf, [aKart]);
    assert.equal(r.winnerKart, bKart, 'slow-but-connected human beats the DNF');
    assert.equal(r.order[r.order.length - 1], aKart, 'DNF ranks last');
    const room = [...h.server.rooms.values()][0];
    assert.ok(replay(readRaceLog(room.logFile!)).ok, 'DNF race replays');
  } finally {
    await h.close();
  }
});

test('lobby with 6 seated and connected locks immediately; fewer waits for fill countdown', async () => {
  const h = await startServer({ room: { fillCountdownMs: 60_000, laps: 1 } });
  try {
    const kps = Array.from({ length: 6 }, () => new Ed25519Keypair());
    seat(h, ...kps);
    const bots = kps.slice(0, 5).map((kp) => startBot(h.url, LOBBY, { kp }));
    await waitFor(() => bots.every((b) => b.client.lobby?.connected.length === 5), 10_000, '5 connected');
    assert.equal(h.chain.lockCalls, 0, '5/6 waits for countdown');
    bots.push(startBot(h.url, LOBBY, { kp: kps[5] }));
    await waitFor(() => h.chain.lockCalls === 1, 10_000, 'locked at 6');
    await waitFor(() => bots.every((b) => b.client.start !== null), 10_000, 'start');
    assert.ok(bots[0].client.start!.drivers.every((d) => d === 'human'));
    for (const b of bots) {
      b.stop();
      b.client.disconnect();
    }
  } finally {
    await h.close();
  }
});
