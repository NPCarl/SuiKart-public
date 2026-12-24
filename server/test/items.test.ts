// Items over the network (plan step 4): the item button, item fields and pickups on the wire, the
// lobby's items on/off setting, and every pickup and item use in the race log.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { RaceServer } from '../src/server.ts';
import { FreeChain } from '../src/chain/freeChain.ts';
import { Settlement } from '../src/settlement.ts';
import { SignLedger } from '../src/signLedger.ts';
import { DEFAULT_NET_CONFIG, DEFAULT_ROOM_CONFIG, type RoomConfig } from '../src/config.ts';
import { readRaceLog, replay, type LogItem, type LogHeader } from '../src/raceLog.ts';
import { normalizeAddress } from '../src/resultMessage.ts';
import { registerTrack } from '../../shared/net/trackRegistry.ts';
import {
  createRace,
  stepRace,
  OVAL_TRACK,
  KART_IDS,
  ITEM_TOW_HOOK,
  ITEM_JAMMER,
  ITEM_NONE,
  ITEM_ID_MASK,
  PICKUPS_PER_ROW,
} from '../../shared/sim/index.ts';
import {
  parseClientMessage,
  inputsToBits,
  bitsToInputs,
  packKart,
  unpackKart,
  packItemState,
  raceFromSnapshot,
  PACKED_KART_FIELDS,
  PACKED_KART_FIELDS_ITEMS,
  type SnapshotMsg,
  type StartMsg,
} from '../../shared/net/protocol.ts';
import { startBot, waitFor, RawClient, startServer, LOBBY, TEST_KEY, tmpDir } from './helpers.ts';

// The Oval with two rows of pickups: a small, fast items track for server races.
const ITEMS_TRACK = { ...OVAL_TRACK, id: 'oval-items', itemRows: [{ progress: 0.2 }, { progress: 0.7 }] };
registerTrack(ITEMS_TRACK);

async function startFree(room: Partial<RoomConfig> = {}) {
  const dir = tmpDir();
  const chain = new FreeChain({ maxSeats: 6 });
  const server = new RaceServer({
    chain,
    settlement: new Settlement(chain, TEST_KEY, new SignLedger(dir)),
    room: {
      ...DEFAULT_ROOM_CONFIG,
      trackId: ITEMS_TRACK.id,
      laps: 2,
      fillCountdownMs: 150,
      countdownMs: 100,
      tickMs: 2,
      snapshotEveryTicks: 2,
      reconnectGraceMs: 30_000,
      lobbyPollMs: 50,
      settleRetries: 0,
      free: true,
      minHumans: 1,
      readyFirstMs: 0,
      readyNextMs: 0,
      ...room,
    },
    net: { ...DEFAULT_NET_CONFIG, msgRatePerSec: 2000, msgBurst: 4000, authRatePerSec: 50, authBurst: 50 },
    logDir: path.join(dir, 'races'),
    seed: 4242,
  });
  const port = await server.listen(0, '127.0.0.1');
  return { server, chain, url: `ws://127.0.0.1:${port}`, close: () => server.close() };
}
async function listLobbies(url: string) {
  const c = new RawClient(url);
  await c.open();
  c.send({ t: 'lobbies' });
  const m = await c.next('lobbies');
  c.close();
  return m.list as { lobby: string; track: string; seated: number; items?: boolean }[];
}

test('protocol: the item button is the fourth input bit', () => {
  const base = { steer: 0.25, throttle: true, brake: false, drift: true };
  assert.equal(inputsToBits(base), 5);
  assert.equal(inputsToBits({ ...base, item: true }), 13);
  assert.deepEqual(bitsToInputs(0.25, 5), base, 'no item key unless pressed');
  assert.deepEqual(bitsToInputs(0.25, 13), { ...base, item: true });
  assert.ok(parseClientMessage(JSON.stringify({ t: 'i', s: 1, c: 1, st: 0, b: 15 })));
  assert.equal(parseClientMessage(JSON.stringify({ t: 'i', s: 1, c: 1, st: 0, b: 16 })), null);
});

test("protocol: join carries the opener's items choice, strictly typed", () => {
  const lobby = '0x' + 'ab'.repeat(32);
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'join', lobby })), { t: 'join', lobby });
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'join', lobby, items: false })), {
    t: 'join',
    lobby,
    items: false,
  });
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'join', lobby, kart: 'shell', items: true })), {
    t: 'join',
    lobby,
    kart: 'shell',
    items: true,
  });
  assert.equal(parseClientMessage(JSON.stringify({ t: 'join', lobby, items: 1 })), null);
  assert.equal(parseClientMessage(JSON.stringify({ t: 'join', lobby, items: 'on' })), null);
});

test('protocol: an items race packs the item fields; a no-items race keeps the old frame', () => {
  const race = createRace({ seed: 7, track: ITEMS_TRACK, kartIds: KART_IDS, items: true });
  const k = race.karts[2];
  Object.assign(k, {
    item: ITEM_JAMMER,
    gold: 1,
    prevItem: true,
    hold: 12,
    tow: 1.25,
    towTarget: 4,
    wash: 0.5,
    jam: 2,
    phase: 0.75,
    shield: 6.5,
    guard: 1.25,
    inked: 2.5,
    bubbled: 0.75,
    vr: 9,
    fx: 13,
  });
  assert.equal(packKart(k).length, PACKED_KART_FIELDS);
  const packed = JSON.parse(JSON.stringify(packKart(k, true)));
  assert.equal(packed.length, PACKED_KART_FIELDS_ITEMS);
  const u = unpackKart(packed, k.kartId, k.driver);
  for (const f of [
    'item',
    'gold',
    'prevItem',
    'hold',
    'tow',
    'towTarget',
    'wash',
    'jam',
    'phase',
    'shield',
    'guard',
    'inked',
    'bubbled',
    'vr',
    'fx',
  ] as const)
    assert.equal(u[f], k[f], f);
  // The short frame (a no-items race, or an older server) decodes with nothing held.
  const plain = unpackKart(packKart(k), k.kartId, k.driver);
  assert.deepEqual(
    [plain.item, plain.gold, plain.prevItem, plain.hold, plain.tow, plain.towTarget, plain.shield, plain.fx],
    [ITEM_NONE, 0, false, 0, 0, -1, 0, 0],
  );
});

test('protocol: a squashed kart stays squashed over the wire; frames from before it still decode', () => {
  const race = createRace({ seed: 7, track: ITEMS_TRACK, kartIds: KART_IDS, items: true });
  const k = race.karts[1];
  Object.assign(k, { squashed: 1.75, item: ITEM_JAMMER, shield: 6.5, fx: 13 });
  for (const items of [false, true]) {
    const packed = JSON.parse(JSON.stringify(packKart(k, items)));
    assert.equal(unpackKart(packed, k.kartId, k.driver).squashed, 1.75);
    // the old frame: no `squashed` (the items one place earlier)
    const old = [...packed.slice(0, 31), ...packed.slice(32)];
    const u = unpackKart(old, k.kartId, k.driver);
    assert.equal(u.squashed, 0);
    if (items) assert.deepEqual([u.item, u.shield, u.fx], [ITEM_JAMMER, 6.5, 13]);
  }
});

test('protocol: a snapshot rebuilds pickups and drops exactly', () => {
  const race = createRace({
    seed: 99,
    track: ITEMS_TRACK,
    kartIds: KART_IDS,
    drivers: KART_IDS.map(() => 'ai' as const),
    difficulty: 'hard',
    items: true,
  });
  const start: StartMsg = {
    t: 'start',
    lobby: LOBBY,
    raceId: '1',
    track: ITEMS_TRACK.id,
    seed: 99,
    laps: race.laps,
    difficulty: 'hard',
    kartIds: [...KART_IDS],
    drivers: race.karts.map((k) => k.driver),
    humans: [],
    you: -1,
    countdownTicks: 0,
    items: true,
  };
  const snap = (): SnapshotMsg =>
    JSON.parse(
      JSON.stringify({
        t: 's',
        k: race.tick,
        r: race.rngState,
        f: race.finishCount,
        fin: race.finished ? 1 : 0,
        a: race.karts.map(() => -1),
        p: race.karts.map((k) => packKart(k, true)),
        go: 1,
        ...packItemState(race),
      }),
    );
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  let sawTaken = false,
    sawDrop = false;
  for (let t = 0; t < 60 * 40; t++) {
    stepRace(race);
    if (t % 7) continue;
    const rebuilt = raceFromSnapshot(snap(), start, ITEMS_TRACK);
    assert.equal(rebuilt.items, true);
    assert.equal(rebuilt.itemSeed, race.itemSeed);
    assert.deepEqual(rebuilt.pickups, race.pickups);
    // Drop positions travel rounded to a tenth of a millimetre; everything else is exact.
    assert.deepEqual(
      rebuilt.drops,
      race.drops.map((d) => ({ ...d, x: r4(d.x), y: r4(d.y), z: r4(d.z), ox: r4(d.ox), oy: r4(d.oy), oz: r4(d.oz) })),
    );
    assert.deepEqual(
      rebuilt.karts.map((k) => [k.item, k.gold, k.hold, k.vr]),
      race.karts.map((k) => [k.item, k.gold, k.hold, k.vr]),
    );
    sawTaken ||= race.pickups.some((row) => row.some((p) => p.back > 0));
    sawDrop ||= race.drops.length > 0;
  }
  assert.ok(sawTaken, 'the race took pickups');
  assert.ok(sawDrop, 'the race put things on the road');
  // A no-items start message: no item state at all, whatever the snapshot says.
  const off = raceFromSnapshot(snap(), { ...start, items: undefined }, ITEMS_TRACK);
  assert.equal(off.items, false);
  assert.deepEqual(off.pickups, []);
  assert.deepEqual(off.drops, []);
});

test('free: an items race over the network: wire, prediction, race log and replay', async () => {
  // Three karts (one human, two CPUs), so the four pickups of a row are never all gone before the human arrives.
  const h = await startFree({ maxKarts: 3 });
  try {
    const bot = startBot(h.url, { create: ITEMS_TRACK.id }, { useItems: true });
    let held = 0,
      sawPickupState = false;
    const watch = setInterval(() => {
      const r = bot.client.predicted,
        s = bot.client.latestSnapshot();
      if (r && bot.client.you >= 0 && r.karts[bot.client.you].item > 0) held++;
      if (s?.pk && s.pk.length === 2 && s.pk[0].length === PICKUPS_PER_ROW) sawPickupState = true;
    }, 5);
    await waitFor(() => !!bot.client.result, 120_000, 'result');
    clearInterval(watch);
    bot.stop();
    const start = bot.client.start!;
    assert.equal(start.items, true);
    assert.equal(bot.client.lobby?.items, true);
    assert.equal(bot.client.latestSnapshot()!.p[0].length, PACKED_KART_FIELDS_ITEMS);
    assert.ok(sawPickupState, 'snapshots carry the pickups');
    assert.ok(held > 0, 'the client saw its own kart holding an item');
    const room = [...h.server.rooms.values()][0];
    const lines = readRaceLog(room.logFile!);
    assert.equal((lines[0] as LogHeader).items, true, 'the log header records an items race');
    const items = lines.filter((l): l is LogItem => l.type === 'item');
    const me = start.humans[0].kart;
    assert.ok(
      items.some((l) => l.e === 'pickup' && l.kart === me),
      "the human's pickups are logged",
    );
    assert.ok(
      items.some((l) => l.e === 'use' && l.kart === me),
      "the human's item uses are logged",
    );
    assert.ok(
      items.some((l) => l.e === 'pickup' && l.kart !== me),
      'CPU pickups are logged too',
    );
    assert.ok(
      items.some((l) => l.e === 'use' && l.kart !== me),
      'CPU item uses are logged too',
    );
    assert.ok(
      lines.some((l) => l.type === 'in' && (l.b & 8) !== 0),
      'the item button press is in the input log',
    );
    const rep = replay(lines);
    assert.ok(rep.ok, 'replay reproduces the race and its item log: ' + rep.mismatches.join('; '));
    // Tamper with the item log: replay must notice.
    const forged = lines.map((l) =>
      l === items[0]
        ? { ...items[0], v: (items[0].v & ITEM_ID_MASK) === ITEM_TOW_HOOK ? ITEM_JAMMER : ITEM_TOW_HOOK }
        : l,
    );
    assert.equal(replay(forged).ok, false, 'a changed item entry fails replay');
    assert.equal(replay(lines.filter((l) => l !== items[1])).ok, false, 'a removed item entry fails replay');
  } finally {
    await h.close();
  }
});

test('free: the lobby opener chooses items off; later joiners cannot change it', async () => {
  const h = await startFree({ fillCountdownMs: 600 });
  try {
    const a = startBot(h.url, { create: ITEMS_TRACK.id }, { items: false });
    await waitFor(() => a.client.lobby?.items === false, 10_000, 'opener sees items off');
    const [l0] = await listLobbies(h.url);
    assert.equal(l0.items, false, "the list of games shows the creator's choice");
    const b = startBot(h.url, l0.lobby, { items: true, useItems: true });
    await waitFor(() => !!a.client.result && !!b.client.result, 120_000, 'results');
    a.stop();
    b.stop();
    assert.equal(a.client.start!.items, undefined, 'the race is a no-items race');
    assert.equal(b.client.lobby?.items, false);
    assert.equal(a.client.latestSnapshot()!.p[0].length, PACKED_KART_FIELDS, 'a no-items race keeps the short frame');
    assert.equal(a.client.latestSnapshot()!.pk, undefined);
    const lines = readRaceLog([...h.server.rooms.values()][0].logFile!);
    assert.equal((lines[0] as LogHeader).items, undefined);
    assert.equal(lines.filter((l) => l.type === 'item').length, 0);
    assert.ok(
      lines.every((l) => l.type !== 'in' || (l.b & 8) === 0),
      'no item presses reach a no-items race',
    );
    assert.ok(replay(lines).ok);
    // A game created without a choice takes the server default.
    const c = startBot(h.url, { create: ITEMS_TRACK.id });
    await waitFor(() => !!c.client.lobby, 10_000, 'second game');
    assert.equal(c.client.lobby!.items, true);
    c.stop();
    c.client.disconnect();
  } finally {
    await h.close();
  }
});

test('the server default can be items off; the opener can turn them on', async () => {
  const h = await startFree({ items: false });
  try {
    const d = startBot(h.url, { create: ITEMS_TRACK.id });
    await waitFor(() => !!d.client.lobby, 10_000, 'default game');
    assert.equal(d.client.lobby!.items, false);
    d.stop();
    d.client.disconnect();
    const a = startBot(h.url, { create: ITEMS_TRACK.id }, { items: true, useItems: true });
    await waitFor(() => !!a.client.result, 120_000, 'result');
    a.stop();
    assert.equal(a.client.start!.items, true);
  } finally {
    await h.close();
  }
});

test('paid: only the first seated player, alone in the lobby, can choose', async () => {
  const h = await startServer({ room: { trackId: ITEMS_TRACK.id, fillCountdownMs: 60_000 } });
  try {
    const kpA = new Ed25519Keypair(),
      kpB = new Ed25519Keypair();
    const A = normalizeAddress(kpA.toSuiAddress()),
      B = normalizeAddress(kpB.toSuiAddress());
    // Two players already seated (paid) on chain: the opener's choice comes too late.
    h.chain.createLobby(LOBBY, [A, B]);
    const a = new RawClient(h.url);
    await a.open();
    await a.auth(kpA);
    a.send({ t: 'join', lobby: LOBBY, items: false });
    assert.equal((await a.next('lobby')).items, true, 'a second player is seated: the setting is fixed');
    a.close();
    // A lobby where the opener is alone: they choose, then a second player cannot change it.
    const LOBBY2 = '0x' + '2d'.repeat(32);
    h.chain.createLobby(LOBBY2, [A]);
    const a2 = new RawClient(h.url);
    await a2.open();
    await a2.auth(kpA);
    a2.send({ t: 'join', lobby: LOBBY2, items: false });
    await waitFor(() => a2.msgs.some((m) => m.t === 'lobby' && m.items === false), 5000, 'opener set items off');
    h.chain.join(LOBBY2, B);
    const b2 = new RawClient(h.url);
    await b2.open();
    await b2.auth(kpB);
    b2.send({ t: 'join', lobby: LOBBY2, items: true });
    await waitFor(() => b2.msgs.some((m) => m.t === 'lobby'), 5000, 'second player sees the lobby');
    assert.ok(
      b2.msgs.filter((m) => m.t === 'lobby').every((m) => m.items === false),
      'a later joiner cannot change the setting',
    );
    assert.equal(h.server.rooms.get(LOBBY2)!.items, false);
    // Not the opener (seated second) asking first: ignored as well.
    const LOBBY3 = '0x' + '3e'.repeat(32);
    h.chain.createLobby(LOBBY3, [A]);
    h.chain.join(LOBBY3, B);
    const b3 = new RawClient(h.url);
    await b3.open();
    await b3.auth(kpB);
    b3.send({ t: 'join', lobby: LOBBY3, items: false });
    assert.equal((await b3.next('lobby')).items, true);
    a2.close();
    b2.close();
    b3.close();
  } finally {
    await h.close();
  }
});
