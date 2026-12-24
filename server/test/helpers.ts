// Test harness: a RaceServer on localhost with a MockChain, fast clock
// settings, and bot "human" players that use the real src/net client.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { RaceServer } from '../src/server.ts';
import { MockChain } from '../src/chain/mockChain.ts';
import { Settlement } from '../src/settlement.ts';
import { SignLedger } from '../src/signLedger.ts';
import { DEFAULT_NET_CONFIG, DEFAULT_ROOM_CONFIG, type RoomConfig, type NetConfig } from '../src/config.ts';
import { keyFromSeed } from '../src/resultMessage.ts';
import { setLogLevel } from '../src/log.ts';
import { NetClient } from '../../src/net/netClient.ts';
import { aiInputsFor, OVAL_TRACK, type Inputs } from '../../shared/sim/index.ts';
import { registerTrack } from '../../shared/net/trackRegistry.ts';
// The Oval is no longer playable; it stays the small, fast fixture for server races in tests.
registerTrack(OVAL_TRACK);

setLogLevel((process.env.TEST_LOG as 'debug') ?? 'silent');

export const LOBBY = '0x' + '1c'.repeat(32);
/** Public test key A from the contract vectors (seed 0xa1 x32). NOT a real key. */
export const TEST_KEY = keyFromSeed(Buffer.alloc(32, 0xa1));

export function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'suikart-test-'));
}

export type Harness = { server: RaceServer; chain: MockChain; url: string; dir: string; close(): Promise<void> };

export async function startServer(
  opts: { room?: Partial<RoomConfig>; net?: Partial<NetConfig>; seed?: number; dir?: string } = {},
): Promise<Harness> {
  const dir = opts.dir ?? tmpDir();
  const chain = new MockChain();
  chain.setServerPubkey(crypto.createPublicKey(TEST_KEY));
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
      readyFirstMs: 0,
      readyNextMs: 0,
      ...opts.room,
    },
    net: { ...DEFAULT_NET_CONFIG, msgRatePerSec: 2000, msgBurst: 4000, authRatePerSec: 50, authBurst: 50, ...opts.net },
    logDir: path.join(dir, 'races'),
    seed: opts.seed ?? 12345,
  });
  const port = await server.listen(0, '127.0.0.1');
  return {
    server,
    chain,
    url: `ws://127.0.0.1:${port}`,
    dir,
    async close() {
      await server.close();
    },
  };
}

export type Bot = { kp: Ed25519Keypair; address: string; client: NetClient; stop(): void; driving: boolean };

/**
 * A bot "human": signs in with a real Sui keypair, joins, and drives with the
 * built-in AI on its own predicted race (sending one input per server tick).
 * `skill` < 1 randomly lifts throttle to make it slower.
 */
export function startBot(
  url: string,
  lobby: string | { /** online mode: open a new game on this track instead of joining one. */ create: string },
  opts: {
    kp?: Ed25519Keypair;
    skill?: number;
    tickMs?: number;
    /** Display name sent with the join or create. */
    name?: string;
    /** Title id and flag sent with the join or create. */
    title?: string;
    flag?: string;
    /** Nameplate tag sent with the join or create. */
    tag?: string;
    /** Online races and win streak sent with the join (for Reg). */
    races?: number;
    streak?: number;
    /** Lobby opener's items on/off choice, sent with the join. */
    items?: boolean;
    /** Press the item button whenever the bot's kart holds an item. */
    useItems?: boolean;
  } = {},
): Bot {
  const kp = opts.kp ?? new Ed25519Keypair();
  const client = new NetClient({
    url,
    ...(typeof lobby === 'string' ? { lobby } : { create: lobby.create }),
    ...(opts.items === undefined ? {} : { items: opts.items }),
    ...(opts.name ? { name: opts.name } : {}),
    ...(opts.title ? { title: opts.title } : {}),
    ...(opts.flag ? { flag: opts.flag } : {}),
    ...(opts.tag ? { tag: opts.tag } : {}),
    ...(opts.races === undefined ? {} : { races: opts.races }),
    ...(opts.streak === undefined ? {} : { streak: opts.streak }),
    signer: {
      address: kp.toSuiAddress(),
      signPersonalMessage: async (m) => (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature,
    },
  });
  const bot: Bot = {
    kp,
    address: kp.toSuiAddress(),
    client,
    driving: true,
    stop() {
      clearInterval(timer);
    },
  };
  let n = 0,
    heldTicks = 0;
  const timer = setInterval(() => {
    if (!bot.driving || !client.connected) return;
    const race = client.predicted,
      you = client.you;
    let inp: Inputs = { steer: 0, throttle: true, brake: false, drift: false };
    if (race && you >= 0) inp = aiInputsFor(race, you);
    if (opts.skill !== undefined && (n++ % 10) / 10 >= opts.skill) inp = { ...inp, throttle: false };
    // Hold an item for 10 ticks, then press and release on alternate ticks so every press is a fresh one.
    if (opts.useItems && race && you >= 0) {
      if (race.karts[you].item > 0) {
        if (++heldTicks >= 10 && (heldTicks & 1) === 0) inp = { ...inp, item: true };
      } else heldTicks = 0;
    }
    client.tick(inp);
  }, opts.tickMs ?? 2);
  client.connect();
  return bot;
}

export async function waitFor(cond: () => boolean, timeoutMs = 20_000, what = 'condition') {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for ' + what);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Raw WebSocket helper for protocol-level tests. */
export class RawClient {
  ws: WebSocket;
  msgs: any[] = [];
  closed: { code: number } | null = null;
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.onmessage = (e) => this.msgs.push(JSON.parse(String(e.data)));
    this.ws.onclose = (e) => {
      this.closed = { code: e.code };
    };
  }
  open() {
    return waitFor(() => this.ws.readyState === 1, 5000, 'open');
  }
  send(o: unknown) {
    this.ws.send(typeof o === 'string' ? o : JSON.stringify(o));
  }
  async next(t: string, timeout = 5000) {
    await waitFor(() => this.msgs.some((m) => m.t === t), timeout, 'msg ' + t);
    const i = this.msgs.findIndex((m) => m.t === t);
    return this.msgs.splice(i, 1)[0];
  }
  async auth(kp: Ed25519Keypair) {
    this.send({ t: 'hello', v: 1 });
    const ch = await this.next('challenge');
    const { signature } = await kp.signPersonalMessage(new TextEncoder().encode(ch.message));
    this.send({ t: 'auth', address: kp.toSuiAddress(), signature });
    return this.next('authed');
  }
  close() {
    this.ws.close();
  }
}
