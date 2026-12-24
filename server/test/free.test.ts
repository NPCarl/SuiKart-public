// online mode : off-chain games that players create and join. Any signed-in wallet races, nothing is
// signed or paid. A game has a track its creator chose, a host, a visible queue, and needs 2 people to start.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { RaceServer } from '../src/server.ts';
import { FreeChain } from '../src/chain/freeChain.ts';
import { Settlement } from '../src/settlement.ts';
import { SignLedger } from '../src/signLedger.ts';
import { DEFAULT_NET_CONFIG, DEFAULT_ROOM_CONFIG, type RoomConfig } from '../src/config.ts';
import { snorkelPicture, type RoomDeps } from '../src/room.ts';
import { SNORKEL_TYPE } from '../../shared/net/nftCollections.ts';
import { normalizeAddress } from '../src/resultMessage.ts';
import { registerTrack } from '../../shared/net/trackRegistry.ts';
import { OVAL_TRACK } from '../../shared/sim/index.ts';
import { FORK_TRACK } from '../../shared/sim/tracks/forkFixture.ts';
import { RaceEngine } from '../src/raceEngine.ts';
import { readRaceLog, replay } from '../src/raceLog.ts';
import { KART_IDS } from '../../shared/sim/kartStats.ts';
import { parseClientMessage, type LobbySummary } from '../../shared/net/protocol.ts';
import { nftVerifier, type NftVerifier } from '../../shared/net/nftCheck.ts';
import { startBot, waitFor, RawClient, startServer, LOBBY, TEST_KEY, tmpDir } from './helpers.ts';

registerTrack(FORK_TRACK);

async function startFree(
  opts: {
    banned?: string[];
    maxOpen?: number;
    room?: Partial<RoomConfig>;
    verifyNft?: NftVerifier;
    reg?: RoomDeps['reg'];
  } = {},
) {
  const dir = tmpDir();
  const chain = new FreeChain({ maxSeats: opts.room?.maxKarts ?? 6, maxOpen: opts.maxOpen, banned: opts.banned });
  const server = new RaceServer({
    chain,
    settlement: new Settlement(chain, TEST_KEY, new SignLedger(dir)),
    room: {
      ...DEFAULT_ROOM_CONFIG,
      trackId: OVAL_TRACK.id,
      laps: 1,
      fillCountdownMs: 150,
      countdownMs: 100,
      tickMs: 2,
      snapshotEveryTicks: 2,
      reconnectGraceMs: 30_000,
      lobbyPollMs: 50,
      settleRetries: 0,
      free: true,
      minHumans: 2,
      maxLobbyAgeMs: 1,
      readyFirstMs: 0,
      readyNextMs: 0,
      ...opts.room,
    },
    net: {
      ...DEFAULT_NET_CONFIG,
      msgRatePerSec: 2000,
      msgBurst: 4000,
      authRatePerSec: 50,
      authBurst: 50,
      bannedAddresses: opts.banned ?? [],
    },
    logDir: path.join(dir, 'races'),
    seed: 777,
    ...(opts.verifyNft ? { verifyNft: opts.verifyNft } : {}),
    ...(opts.reg ? { reg: opts.reg } : {}),
  });
  const port = await server.listen(0, '127.0.0.1');
  return { server, chain, url: `ws://127.0.0.1:${port}`, close: () => server.close() };
}
async function listGames(url: string) {
  const c = new RawClient(url);
  await c.open();
  c.send({ t: 'lobbies' });
  const m = await c.next('lobbies');
  c.close();
  return m.list as LobbySummary[];
}
/** A signed-in raw connection. */
async function signedIn(url: string, kp = new Ed25519Keypair()) {
  const c = new RawClient(url);
  await c.open();
  await c.auth(kp);
  return { c, kp, address: normalizeAddress(kp.toSuiAddress()) };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('free: a created game is listed with its track, host and queue; it waits for a second racer, then they race', async () => {
  const h = await startFree();
  try {
    assert.deepEqual(await listGames(h.url), [], 'no games until someone creates one');
    const a = startBot(h.url, { create: FORK_TRACK.id }, { name: 'Speedy', title: 'champion', flag: 'US' });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    const A = normalizeAddress(a.address);
    const [g] = await listGames(h.url);
    assert.equal(g.track, FORK_TRACK.id, 'the creator picks the track');
    assert.equal(g.seated, 1);
    assert.equal(g.max, 6);
    assert.equal(g.state, 'waiting');
    assert.equal(g.host, A);
    assert.deepEqual(
      g.players,
      [{ address: A, name: 'Speedy', kart: KART_IDS[0], title: 'champion', flag: 'US' }],
      'the queue shows who is waiting, with their title and flag',
    );
    // Old games must still start (free games have no contract age limit; maxLobbyAgeMs is 1 ms here), but not with one person.
    await sleep(400);
    assert.equal(a.client.start, null, 'one person is not a race');
    assert.equal(a.client.lobby!.lockAt, null, 'and no countdown runs');
    assert.equal(a.client.lobby!.min, 2);
    const b = startBot(h.url, g.lobby, { name: 'Carl', skill: 0.5 });
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results');
    a.stop();
    b.stop();
    const start = a.client.start!,
      r = a.client.result!;
    assert.equal(start.track, FORK_TRACK.id);
    assert.equal(start.drivers.filter((d) => d === 'human').length, 2);
    assert.equal(start.drivers.filter((d) => d === 'ai').length, 4, 'CPUs fill the empty seats');
    assert.equal(start.difficulty, 'hard', 'online CPUs are always on Hard');
    assert.equal(
      new Set(start.kartIds.filter((_, i) => start.drivers[i] === 'ai')).size,
      4,
      'the CPUs drive four different karts',
    );
    assert.deepEqual(start.humans.map((x) => x.name).sort(), ['Carl', 'Speedy'], 'names travel with the race');
    assert.deepEqual(
      start.humans.map((x) => [x.name, x.title, x.flag]).sort(),
      [
        ['Carl', undefined, undefined],
        ['Speedy', 'champion', 'US'],
      ],
      'and so do titles and flags ',
    );
    assert.equal(r.signature, '');
    assert.equal(r.message, '', 'nothing is signed');
    assert.deepEqual(await listGames(h.url), [], 'a game that has started is no longer listed');
  } finally {
    await h.close();
  }
});

test('free: every registered track can be chosen; an unknown one is refused; a name must pass the filter', async () => {
  const h = await startFree();
  try {
    const { c, address } = await signedIn(h.url);
    c.send({ t: 'create', track: 'no-such-track' });
    assert.equal((await c.next('error')).code, 'bad_track');
    c.send({ t: 'create', track: OVAL_TRACK.id, items: false, kart: 'ufo', name: 'Admin' });
    const l = await c.next('lobby');
    assert.equal(l.track, OVAL_TRACK.id);
    assert.equal(l.items, false);
    assert.equal(l.host, address);
    assert.deepEqual(l.players, [{ address, kart: 'ufo' }], 'a reserved name is not shown (the short address is)');
    // A title is an id and a flag a country code: anything else is a malformed message, never shown to anyone.
    for (const bad of [
      { title: '<b>Champ</b>' },
      { title: 'x'.repeat(40) },
      { flag: 'usa' },
      { flag: 'U$' },
      { flag: 'us' },
    ])
      assert.equal(
        parseClientMessage(JSON.stringify({ t: 'join', lobby: l.lobby, ...bad })),
        null,
        'refused: ' + JSON.stringify(bad),
      );
    assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'create', track: 'x', title: 'yeti-tamer', flag: 'NZ' })), {
      t: 'create',
      track: 'x',
      title: 'yeti-tamer',
      flag: 'NZ',
    });
    c.close();
  } finally {
    await h.close();
  }
});

test('free: the creator picks the Leverage; it shows in the lobby and the game list and sets the race pace', async () => {
  const h = await startFree({ room: { fillCountdownMs: 60_000 } });
  try {
    const a = await signedIn(h.url),
      b = await signedIn(h.url);
    a.c.send({ t: 'create', track: OVAL_TRACK.id, leverage: '100x' });
    const l = await a.c.next('lobby');
    assert.equal(l.leverage, '100x', 'the lobby shows the class');
    const [g] = await listGames(h.url);
    assert.equal(g.leverage, '100x', 'and so does the game list, before anyone joins');
    assert.equal(
      parseClientMessage(JSON.stringify({ t: 'create', track: 'x', leverage: '1000x' })),
      null,
      'an unknown class is a malformed message',
    );
    assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'create', track: 'x', leverage: 'pump' })), {
      t: 'create',
      track: 'x',
      leverage: 'pump',
    });
    b.c.send({ t: 'join', lobby: l.lobby });
    await waitFor(() => a.c.msgs.some((m) => m.t === 'lobby' && m.seated.length === 2), 5000, 'both seated');
    a.c.send({ t: 'go' });
    const start = await a.c.next('start');
    assert.equal(start.pace, 2.1, 'the start message carries the 100x pace');
    assert.equal(start.paceSteps, undefined);
    a.c.close();
    b.c.close();
  } finally {
    await h.close();
  }
});

test('free: the host can start early once 2 are in; nobody else can', async () => {
  const h = await startFree({ room: { fillCountdownMs: 60_000 } });
  try {
    const a = startBot(h.url, { create: OVAL_TRACK.id });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    a.client.go();
    await waitFor(() => a.client.lastError === 'cannot_start', 5000, 'refused while alone');
    const b = startBot(h.url, a.client.lobby!.lobby, { skill: 0.5 });
    await waitFor(() => a.client.lobby?.seated.length === 2 && !!b.client.lobby, 10_000, 'second racer in');
    assert.ok(a.client.lobby!.lockAt, 'the countdown is running');
    b.client.go();
    await waitFor(() => b.client.lastError === 'cannot_start', 5000, 'a guest cannot start it');
    assert.equal(a.client.start, null);
    a.client.go();
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results (long before the 60 s countdown)');
    a.stop();
    b.stop();
  } finally {
    await h.close();
  }
});

test('free: leaving gives up the seat, the host role passes on, and the last one out closes the game', async () => {
  const h = await startFree({ room: { fillCountdownMs: 60_000 } });
  try {
    const a = await signedIn(h.url),
      b = await signedIn(h.url);
    a.c.send({ t: 'create', track: OVAL_TRACK.id });
    const lobby = (await a.c.next('lobby')).lobby as string;
    b.c.send({ t: 'join', lobby, name: 'Bee' });
    await waitFor(
      () => b.c.msgs.some((m) => m.t === 'lobby' && m.seated.length === 2 && m.lockAt),
      5000,
      'both seated, countdown on',
    );
    b.c.msgs.length = 0;
    a.c.send({ t: 'leave' });
    await waitFor(() => b.c.msgs.some((m) => m.t === 'lobby' && m.seated.length === 1), 5000, 'the host left');
    const after = b.c.msgs.filter((m) => m.t === 'lobby').pop();
    assert.equal(after.host, b.address, 'the next in the queue is the host');
    assert.equal(after.lockAt, null, 'one person left: the countdown stops');
    let [g] = await listGames(h.url);
    assert.equal(g.seated, 1);
    assert.deepEqual(g.players, [{ address: b.address, name: 'Bee', kart: KART_IDS[0] }]);
    // The one who left can create or join again on the same connection.
    a.c.msgs.length = 0;
    a.c.send({ t: 'join', lobby });
    await waitFor(() => a.c.msgs.some((m) => m.t === 'lobby' && m.seated.length === 2), 5000, 'rejoined');
    a.c.close();
    await waitFor(
      () => b.c.msgs.some((m) => m.t === 'lobby' && m.seated.length === 1 && m.connected.length === 1),
      5000,
      'a dropped connection gives up the seat too',
    );
    b.c.close();
    await waitFor(() => h.server.rooms.size === 0, 5000, 'room closed');
    assert.deepEqual(await listGames(h.url), [], 'an empty game is gone');
    void g;
  } finally {
    await h.close();
  }
});

test('free: one seat per wallet, and a cap on open games', async () => {
  const h = await startFree({ maxOpen: 2 });
  try {
    const kp = new Ed25519Keypair();
    const first = await signedIn(h.url, kp);
    first.c.send({ t: 'create', track: OVAL_TRACK.id });
    const l1 = (await first.c.next('lobby')).lobby as string;
    // The same wallet on a second connection creates another game: it leaves the first, which closes.
    const second = await signedIn(h.url, kp);
    second.c.send({ t: 'create', track: FORK_TRACK.id });
    const l2 = (await second.c.next('lobby')).lobby as string;
    assert.notEqual(l1, l2);
    await waitFor(() => !h.server.rooms.has(l1), 5000, 'first game closed');
    assert.deepEqual(
      (await listGames(h.url)).map((g) => g.lobby),
      [l2],
    );
    const other = await signedIn(h.url);
    other.c.send({ t: 'create', track: OVAL_TRACK.id });
    await other.c.next('lobby');
    const third = await signedIn(h.url);
    third.c.send({ t: 'create', track: OVAL_TRACK.id });
    assert.equal((await third.c.next('error')).code, 'too_many_games');
    // Joining is still possible.
    third.c.send({ t: 'join', lobby: l2 });
    await waitFor(() => third.c.msgs.some((m) => m.t === 'lobby' && m.seated.length === 2), 5000, 'joined instead');
    for (const x of [first, second, other, third]) x.c.close();
  } finally {
    await h.close();
  }
});

test('free: a game that has started, or is gone, turns a join away politely', async () => {
  const h = await startFree({ room: { maxKarts: 2, fillCountdownMs: 60_000 } });
  try {
    const a = startBot(h.url, { create: OVAL_TRACK.id });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    const lobby = a.client.lobby!.lobby;
    const b = startBot(h.url, lobby, { skill: 0.5 });
    // Two seats, both filled and connected: the race starts at once.
    await waitFor(() => !!a.client.start, 10_000, 'start');
    const late = await signedIn(h.url);
    late.c.send({ t: 'join', lobby });
    assert.equal((await late.c.next('error')).code, 'race_started');
    late.c.send({ t: 'join', lobby: '0x' + '9'.repeat(64) });
    assert.equal((await late.c.next('error')).code, 'lobby_unavailable');
    assert.equal(late.c.closed, null, 'neither is treated as abuse');
    late.c.close();
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results');
    a.stop();
    b.stop();
  } finally {
    await h.close();
  }
});

test('free: race again on the same connection (leave the finished race, create the next)', async () => {
  // Test servers may let one person race the CPUs (SUIKART_MIN_HUMANS=1).
  const h = await startFree({ room: { minHumans: 1 } });
  try {
    const bot = startBot(h.url, { create: OVAL_TRACK.id });
    await waitFor(() => !!bot.client.result, 60_000, 'first result');
    const first = bot.client.start!;
    assert.equal(first.drivers.filter((d) => d === 'human').length, 1);
    assert.equal(new Set(first.kartIds).size, 6, 'CPUs take the karts no human picked: six different karts');
    assert.equal(bot.client.result!.winner, normalizeAddress(bot.address), 'the only human is the winner');
    bot.client.leave();
    assert.equal(bot.client.result, null);
    assert.equal(bot.client.start, null);
    bot.client.create(FORK_TRACK.id);
    await waitFor(() => !!bot.client.result, 60_000, 'second result');
    bot.stop();
    assert.equal(bot.client.start!.track, FORK_TRACK.id);
    assert.notEqual(bot.client.start!.raceId, first.raceId);
  } finally {
    await h.close();
  }
});

test('free: banned wallets are refused at sign-in', async () => {
  const bad = new Ed25519Keypair();
  const h = await startFree({ banned: [bad.toSuiAddress()] });
  try {
    const c = new RawClient(h.url);
    await c.open();
    c.send({ t: 'hello', v: 1 });
    const ch = await c.next('challenge');
    const { signature } = await bad.signPersonalMessage(new TextEncoder().encode(ch.message));
    c.send({ t: 'auth', address: bad.toSuiAddress(), signature });
    assert.equal((await c.next('error')).code, 'banned');
  } finally {
    await h.close();
  }
});

test('non-online mode neither lists games nor lets players create them', async () => {
  const h = await startServer();
  try {
    const c = new RawClient(h.url);
    await c.open();
    c.send({ t: 'lobbies' });
    assert.equal((await c.next('error')).code, 'unsupported');
    await c.auth(new Ed25519Keypair());
    c.send({ t: 'create', track: OVAL_TRACK.id });
    assert.equal((await c.next('error')).code, 'unsupported');
    c.close();
    void LOBBY;
  } finally {
    await h.close();
  }
});

test('a race still refuses a single human', () => {
  const setup = {
    trackId: OVAL_TRACK.id,
    seed: 1,
    laps: 1,
    difficulty: 'hard' as const,
    kartIds: Array(6).fill(KART_IDS[0]),
    drivers: ['human', 'ai', 'ai', 'ai', 'ai', 'ai'] as ('human' | 'ai')[],
    humans: [{ kart: 0, address: '0x' + '1'.repeat(64) }],
    maxTicks: 600,
  };
  assert.throws(() => new RaceEngine(setup), /at least 2 humans/);
  assert.doesNotThrow(() => new RaceEngine({ ...setup, free: true }));
});

test('free: profile pictures travel to the other players; an NFT only once the server checked the wallet holds it', async () => {
  const HELD = '0x' + 'aa'.repeat(32),
    NOT_HELD = '0x' + 'bb'.repeat(32),
    IMG = 'https://ipfs.filebase.io/ipfs/QmHeld';
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const asked: string[] = [];
  const h = await startFree({
    room: { fillCountdownMs: 60_000 },
    verifyNft: async (_address, objectId) => {
      asked.push(objectId);
      await gate;
      return objectId === HELD ? { image: IMG, type: '0x1::yeti::Yeti' } : null;
    },
  });
  try {
    const a = await signedIn(h.url),
      b = await signedIn(h.url),
      c = await signedIn(h.url);
    // A client may only name its picture; the picture address of an NFT is never taken from a player.
    assert.equal(
      parseClientMessage(
        JSON.stringify({ t: 'create', track: 'x', pic: 'nft:' + HELD, img: 'https://evil.example/x.png' }),
      ),
      null,
      'img from a client is refused',
    );
    for (const bad of ['nft:0x12', 'p:<b>', 'p:' + 'x'.repeat(40), 'https://x.y/z.png', 'nft:' + HELD.toUpperCase()])
      assert.equal(parseClientMessage(JSON.stringify({ t: 'create', track: 'x', pic: bad })), null, 'refused: ' + bad);
    a.c.send({ t: 'create', track: OVAL_TRACK.id, name: 'Snorkel', pic: 'nft:' + HELD });
    let l = await a.c.next('lobby');
    assert.deepEqual(
      l.players.map((p: any) => [p.pic, p.img]),
      [['gen', undefined]],
      'until the check is done, the others see the generated picture',
    );
    b.c.send({ t: 'join', lobby: l.lobby, name: 'Faker', pic: 'nft:' + NOT_HELD });
    c.c.send({ t: 'join', lobby: l.lobby, name: 'Preset', pic: 'p:emblem-flame' });
    await waitFor(() => a.c.msgs.some((m) => m.t === 'lobby' && m.players.length === 3), 5000, 'three seated');
    release();
    await waitFor(
      () => a.c.msgs.some((m) => m.t === 'lobby' && m.players.some((p: any) => p.img)),
      5000,
      'checked NFT shown',
    );
    l = a.c.msgs.filter((m) => m.t === 'lobby').at(-1);
    const by = (n: string) => l.players.find((p: any) => p.name === n);
    assert.deepEqual(
      [by('Snorkel').pic, by('Snorkel').img],
      ['nft:' + HELD, IMG],
      'a held NFT is shown, its picture read from the chain',
    );
    assert.deepEqual(
      [by('Faker').pic, by('Faker').img],
      ['gen', undefined],
      'an NFT the wallet does not hold is never shown',
    );
    assert.deepEqual(
      [by('Preset').pic, by('Preset').img],
      ['p:emblem-flame', undefined],
      'a preset picture passes straight through',
    );
    assert.deepEqual(asked.sort(), [HELD, NOT_HELD], 'only NFT pictures are checked');
    a.c.send({ t: 'go' });
    const start = await a.c.next('start', 10_000);
    const hs = Object.fromEntries(start.humans.map((x: any) => [x.name, [x.pic, x.img]]));
    assert.deepEqual(
      hs,
      { Snorkel: ['nft:' + HELD, IMG], Faker: ['gen', undefined], Preset: ['p:emblem-flame', undefined] },
      'and the race carries every picture',
    );
    a.c.close();
    b.c.close();
    c.c.close();
  } finally {
    release();
    await h.close();
  }
});

test('nftVerifier: reads a wallet once per ten minutes, retries a failed read, matches object ids in any case', async () => {
  const ID = '0x' + 'ab'.repeat(32);
  let t = 0,
    reads = 0,
    fail = true;
  const v = nftVerifier({
    now: () => t,
    lookup: async () => {
      reads++;
      if (fail) return null;
      return [{ objectId: ID, type: '0x1::a::B', name: 'Yeti', image: 'https://ipfs.io/ipfs/Qm1', collection: 'yeti' }];
    },
  });
  assert.equal(await v('0xAA', ID), null, 'a failed read shows nothing');
  fail = false;
  assert.deepEqual(
    await v('0xaa', ID.toUpperCase().replace('0X', '0x')),
    { image: 'https://ipfs.io/ipfs/Qm1', type: '0x1::a::B' },
    'a failed read is not kept: the next join reads again (the picture and the collection it is from)',
  );
  assert.equal(await v('0xaa', '0x' + 'cd'.repeat(32)), null, 'an NFT not in the wallet');
  assert.equal(reads, 2, 'one read covers every check within ten minutes');
  t = 11 * 60_000;
  await v('0xaa', ID);
  assert.equal(reads, 3, 'then the wallet is read again (sold NFTs drop off)');
});

test('free: Reg Ledger calls a multiplayer race when commentary is on, and reads out tags; off by default', async () => {
  // His memory: a clip of Speedy's name in all three voices, none yet for Carl; what the lobby heard before.
  const asked: string[] = [],
    saidTo: string[][] = [],
    said: string[][] = [];
  let heardFor: string[] = [];
  const reg: RoomDeps['reg'] = {
    name: async (n) => {
      asked.push(n);
      return n === 'Speedy' ? { key: '0123456789abcdef', nv: 'chk' } : { key: 'fedcba9876543210', nv: '' };
    },
    heard: async (a) => {
      heardFor = a;
      return ['signon-1', 'go-1'];
    },
    said: (a, ids) => {
      saidTo.push(a);
      said.push(ids);
    },
  };
  const h = await startFree({ room: { commentary: true, regMood: 'larrikin', countdownMs: 300 }, reg });
  try {
    const a = startBot(h.url, { create: OVAL_TRACK.id }, { name: 'Speedy', tag: 'LFG', races: 0, streak: 0 });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    const cues: { c: string; n?: number; q?: string[] }[] = [];
    a.client.onCommentary = (m) => cues.push(m);
    const b = startBot(h.url, a.client.lobby!.lobby, { name: 'Carl', tag: 'ZQX', skill: 0.5 });
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results');
    // He signs off last: on its own, or after a verdict on the race (then the sign-off is the cue's last part). It waits
    // for his winner call to finish (up to 7 s), and the room stays 10 s after the results.
    await waitFor(
      () => cues.some((c) => (c.q?.length ? c.q.at(-1)! : c.c).startsWith('signoff-')),
      10_000,
      'his sign-off after the race',
    );
    a.stop();
    b.stop();
    assert.ok(cues[0].c.startsWith('signon-'), 'hello at the countdown');
    assert.ok(
      cues.some((c) => c.c.startsWith('go-')),
      'calls the start',
    );
    assert.ok(
      cues.some((c) => c.c.startsWith('win-')),
      'calls the winner',
    );
    const start = a.client.start!;
    assert.equal(start.humans.find((x) => x.name === 'Speedy')?.tag, 'LFG', 'the tag travels with the race');
    assert.equal(start.humans.find((x) => x.name === 'Carl')?.tag, 'ZQX');
    // Names: Speedy's clips travel with the race; Carl's name went on the name box's list and has none yet.
    assert.ok(asked.includes('Speedy') && asked.includes('Carl'), 'each name is looked up');
    const sp = start.humans.find((x) => x.name === 'Speedy')!,
      ca = start.humans.find((x) => x.name === 'Carl')!;
    assert.equal(sp.nk, '0123456789abcdef');
    assert.equal(sp.nv, 'chk');
    assert.equal(ca.nk, undefined, 'no clips yet: no key sent');
    // What the lobby heard lately is avoided, and what he said is remembered for both wallets.
    assert.equal(heardFor.length, 2, 'both wallets asked about');
    assert.ok(
      !cues.some((c) => c.c === 'signon-1' || c.c === 'go-1'),
      'lines the lobby heard lately are not said again',
    );
    await waitFor(() => said.length > 0, 2_000, 'what he said is remembered');
    assert.equal(saidTo[0].length, 2);
    assert.ok(said[0].includes(cues[0].c), 'his hello is in the list');
    assert.equal(
      parseClientMessage(JSON.stringify({ t: 'join', lobby: LOBBY, nk: '0123456789abcdef' })),
      null,
      'a player cannot send name clips for themselves',
    );
    assert.equal(
      parseClientMessage(JSON.stringify({ t: 'join', lobby: LOBBY, tag: 'q!x' })),
      null,
      'a bad tag is refused at the door',
    );
    assert.ok(
      parseClientMessage(JSON.stringify({ t: 'join', lobby: LOBBY, races: 0, streak: 3 })),
      'race count and win streak (for Reg) are accepted',
    );
    assert.equal(
      parseClientMessage(JSON.stringify({ t: 'join', lobby: LOBBY, races: -1 })),
      null,
      'a bad race count is refused',
    );
  } finally {
    await h.close();
  }
  const offH = await startFree({
    room: { commentary: true, countdownMs: 100 },
    reg: { name: async () => null, heard: async () => [], said: () => {}, settings: async () => ({ off: true }) },
  });
  try {
    const a = startBot(offH.url, { create: OVAL_TRACK.id }, { name: 'Speedy' });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    let heard = 0;
    a.client.onCommentary = () => heard++;
    const b = startBot(offH.url, a.client.lobby!.lobby, { name: 'Carl' });
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results');
    a.stop();
    b.stop();
    assert.equal(heard, 0, 'switched off for everyone: no commentary');
  } finally {
    await offH.close();
  }
  const quiet = await startFree();
  try {
    const a = startBot(quiet.url, { create: OVAL_TRACK.id }, { name: 'Speedy' });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    let heard = 0;
    a.client.onCommentary = () => heard++;
    const b = startBot(quiet.url, a.client.lobby!.lobby, { name: 'Carl' });
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results');
    a.stop();
    b.stop();
    assert.equal(heard, 0, 'no commentary unless the room turns it on (the race worker does)');
  } finally {
    await quiet.close();
  }
});

test('free: a session: the vote picks the next track, the same room races again with running points, Reg hosts it', async () => {
  const h = await startFree({
    room: {
      commentary: true,
      regMood: 'larrikin',
      countdownMs: 100,
      session: true,
      voteMs: 900,
      readyNextMs: 6000,
      voteTracks: [OVAL_TRACK.id, FORK_TRACK.id],
    },
  });
  try {
    const a = startBot(h.url, { create: OVAL_TRACK.id }, { name: 'Speedy' });
    const cues: { c: string; q?: string[] }[] = [];
    a.client.onCommentary = (m) => cues.push(m);
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    await waitFor(() => cues.some((c) => c.c.startsWith('lobbyfirst-')), 5_000, 'Reg says hello to the first one in');
    const b = startBot(h.url, a.client.lobby!.lobby, { name: 'Carl' });
    // Race one, then the vote: both pick the fork track.
    await waitFor(() => !!a.client.vote && !!b.client.vote, 60_000, 'the vote after race one');
    assert.deepEqual(a.client.vote!.options, [OVAL_TRACK.id, FORK_TRACK.id]);
    assert.equal(a.client.vote!.race, 1);
    // Points by place, CPUs counted in the places: 10, 7, 5, 3, 2, 1.
    const earned = () => {
      const r = a.client.result!,
        st = a.client.start!;
      return st.humans.reduce((s, x) => s + ([10, 7, 5, 3, 2, 1][r.order.indexOf(x.kart)] ?? 0), 0);
    };
    const race1 = earned();
    assert.equal(
      a.client.vote!.points.reduce((s, p) => s + p.pts, 0),
      race1,
      'points for both humans after race one',
    );
    assert.equal(a.client.vote!.points.length, 2);
    a.client.castVote(FORK_TRACK.id);
    b.client.castVote(FORK_TRACK.id);
    await waitFor(() => a.client.vote?.pick === FORK_TRACK.id, 5_000, 'the fork track is picked');
    assert.equal(a.client.vote!.tie, undefined, 'no tie');
    // The next race waits for both games to have the track loaded: one is quick, the other takes 4.5 s; the race
    // starts as soon as the slow one is in (not at the 6 s cap, nor before it).
    const picked = Date.now();
    a.client.ready(FORK_TRACK.id);
    setTimeout(() => b.client.ready(FORK_TRACK.id), 4500);
    await waitFor(
      () => a.client.start?.raceId === '2' && b.client.start?.raceId === '2',
      15_000,
      'race two starts in the same room',
    );
    const waited = Date.now() - picked;
    assert.ok(waited >= 4400 && waited < 8500, `race two waited for the slower game (${waited} ms)`);
    assert.equal(a.client.start!.track, FORK_TRACK.id);
    await waitFor(() => cues.some((c) => c.c.startsWith('sessionrace-2')), 5_000, 'Reg calls the race number');
    assert.ok(
      cues.some((c) => c.c.startsWith('recapwin-') || c.c.startsWith('voteopen-')),
      'his recap and call to vote',
    );
    // Race two, a split vote: the wheel picks one of the two.
    await waitFor(() => a.client.vote?.race === 2 && b.client.vote?.race === 2, 60_000, 'the vote after race two');
    assert.equal(
      a.client.vote!.points.reduce((s, p) => s + p.pts, 0),
      race1 + earned(),
      'points carry over',
    );
    a.client.castVote(OVAL_TRACK.id);
    b.client.castVote(FORK_TRACK.id);
    await waitFor(() => !!a.client.vote?.pick, 5_000, 'a pick after a tie');
    assert.deepEqual([...a.client.vote!.tie!].sort(), [OVAL_TRACK.id, FORK_TRACK.id].sort(), 'a tie between the two');
    assert.ok(
      cues.some((c) => c.c.startsWith('roulette-')),
      'Reg spins the wheel',
    );
    a.client.ready(a.client.vote!.pick!);
    b.client.ready(a.client.vote!.pick!);
    await waitFor(() => a.client.start?.raceId === '3', 15_000, 'race three');
    // Race three: one of them leaves during the vote, so the session ends.
    await waitFor(() => a.client.vote?.race === 3 && b.client.vote?.race === 3, 60_000, 'the vote after race three');
    b.stop();
    b.client.leave();
    await waitFor(() => !!a.client.vote?.end, 5_000, 'not enough stayed: the lobby closes');
    a.stop();
  } finally {
    await h.close();
  }
});

test('snorkelPicture: a Snorkel Explorer goes by its collection, never by where the picture is kept', () => {
  const IPFS = 'https://ipfs.filebase.io/ipfs/Qm1/1.png';
  assert.equal(snorkelPicture({ pic: 'nft:0x1', img: IPFS, nftType: SNORKEL_TYPE }), IPFS);
  assert.equal(snorkelPicture({ pic: 'nft:0x1', img: IPFS, nftType: SNORKEL_TYPE + '<0x2::sui::SUI>' }), IPFS);
  // Another collection whose pictures are on IPFS is not a Snorkel Explorer (no Reef Record, no Snorkel lines).
  assert.equal(snorkelPicture({ pic: 'nft:0x1', img: IPFS, nftType: '0x9::other::Nft' }), undefined);
  assert.equal(snorkelPicture({ pic: 'nft:0x1', img: IPFS }), undefined, 'an unchecked picture');
  assert.equal(snorkelPicture({ pic: 'preset:wave', img: IPFS, nftType: SNORKEL_TYPE }), undefined, 'not wearing it');
  assert.equal(snorkelPicture(undefined), undefined);
});

test('free: a racer who presses nothing is warned, then taken out (a DNF) and their socket closed; the race replays', async () => {
  // Owner, 2026-11-28: "auto kick people out of the multiplayer if they go idle". Sim ticks: warned at 1 s, out at 2 s.
  const h = await startFree({ room: { idleWarnTicks: 60, idleKickTicks: 120, finishCutoffTicks: 0 } });
  try {
    const a = startBot(h.url, { create: FORK_TRACK.id });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    const b = startBot(h.url, a.client.lobby!.lobby);
    b.driving = false; // signed in and seated, but never touches the controls
    await waitFor(() => b.client.idleAt !== null, 30_000, 'the idle warning');
    await waitFor(() => b.client.kicked === 'idle', 10_000, 'the kick');
    const you = b.client.start!.you;
    assert.ok(b.client.dnf.has(you), 'the kicked player is out of the race');
    await waitFor(() => b.client.status === 'error', 5_000, 'their socket closed');
    await waitFor(() => !!a.client.result, 60_000, 'the race goes on without them');
    a.stop();
    b.stop();
    assert.ok(a.client.result!.dnf.includes(you), 'the results show the DNF');
    assert.ok(!a.client.result!.dnf.includes(a.client.start!.you), 'the one who drove is not touched');
    assert.equal(a.client.kicked, null);
    const room = [...h.server.rooms.values()][0];
    assert.ok(replay(readRaceLog(room.logFile!)).ok, 'the race log replays to the same result');
  } finally {
    await h.close();
  }
});

test('free: once everyone else is in, the last racer gets the finish cutoff, then is placed by progress', async () => {
  // Owner, 2026-11-28: "or maybe a minute after everyone else finishes". Here the cutoff is 2 sim seconds.
  const h = await startFree({ room: { finishCutoffTicks: 120, idleKickTicks: 0 } });
  try {
    const a = startBot(h.url, { create: FORK_TRACK.id });
    await waitFor(() => !!a.client.lobby, 10_000, 'game created');
    const b = startBot(h.url, a.client.lobby!.lobby, { skill: 0.3 });
    await waitFor(() => !!a.client.result && !!b.client.result, 60_000, 'results');
    a.stop();
    b.stop();
    const room = [...h.server.rooms.values()][0],
      engine = room.engine!,
      ak = a.client.start!.you,
      bk = b.client.start!.you;
    assert.equal(room.outcome!.reason, 'time_up', 'the cutoff ended the race');
    assert.ok(engine.race.karts[ak].finished && !engine.race.karts[bk].finished, 'the slow one was still racing');
    assert.equal(engine.cutoffTick, engine.race.karts[ak].finishTick + 120, 'the clock started as the other got in');
    assert.equal(room.outcome!.endTick, engine.cutoffTick);
    assert.equal(b.client.cutoff, engine.cutoffTick, 'the racer was told when the cutoff is');
    assert.deepEqual(a.client.result!.dnf, [], 'a racer the cutoff caught is placed, not a DNF');
    assert.ok(a.client.result!.order.includes(bk));
    assert.ok(replay(readRaceLog(room.logFile!)).ok, 'the race log replays to the same result');
  } finally {
    await h.close();
  }
});

test('the finish cutoff never starts in a race with one human, or before anyone has finished', () => {
  const setup = {
    trackId: OVAL_TRACK.id,
    seed: 5,
    laps: 1,
    difficulty: 'hard' as const,
    kartIds: [KART_IDS[0], KART_IDS[1], KART_IDS[2]],
    drivers: ['human', 'human', 'ai'] as ('human' | 'ai')[],
    humans: [
      { kart: 0, address: '0x' + 'a'.repeat(64) },
      { kart: 1, address: '0x' + 'b'.repeat(64) },
    ],
    maxTicks: 600,
    free: true,
    cutoffTicks: 60,
  };
  // Two humans, one out (a DNF) and one racing, nobody over the line: the last one is not on a clock.
  const two = new RaceEngine(setup);
  two.markDnf(1);
  for (let i = 0; i < 300; i++) two.step(new Map([[0, { steer: 0, throttle: true, brake: false, drift: false }]]));
  assert.equal(two.cutoffTick, null);
  assert.equal(two.isOver(), false);
  const one = new RaceEngine({
    ...setup,
    drivers: ['human', 'ai', 'ai'],
    humans: [setup.humans[0]],
  });
  for (let i = 0; i < 300; i++) one.step(new Map());
  assert.equal(one.cutoffTick, null, 'one human races the CPUs at their own pace');
});
