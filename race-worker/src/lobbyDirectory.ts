// working, races only").
//
// The game's online screens connect here first (wss://<host>/lobby) to:
//   - sign in with the wallet (hello / challenge / auth), or resume with a session token;
//   - list the games waiting for racers (`lobbies`);
//   - create a game (`create`): the directory opens a new room object, holds the creator's seat there as host,
//     and answers `{t:'created',lobby,track}`.
// The client then opens that room's own socket (/room/<lobby id>), resumes with the token from here and sends
// `join`. Joining a game from the list is the same: straight to its room. The race runs in the room's object,
// so a crash or a slow track costs one race, not every race.
//
// Session tokens are signed here (HMAC, key kept in this object's storage) and checked by rooms through
// `checkToken`, so a wallet signs once per session, not once per room.
//
// Rooms report their queue (`report`) whenever it changes and every few seconds while they wait; a game that
// stops reporting drops off the list on its own. `claimSeat` keeps a wallet in one waiting game at a time.
//
// Sockets use the hibernation API: a signed-in player sits on this socket for the whole race without keeping
// the directory awake (and billed). Everything a connection needs is in its attachment, and the list of games is
// in SQLite, so nothing is lost when the object sleeps.
import { DurableObject } from 'cloudflare:workers';
import { checkSignin } from '../../shared/net/signin.ts';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import type { ClientWithCoreApi } from '@mysten/sui/client';
import {
  MAX_AUTH_FRAME,
  parseClientMessage,
  type ServerMsg,
  type ClientMsg,
  type LobbySummary,
} from '../../shared/net/protocol.ts';
import { getTrack, canonicalTrackId } from '../../shared/net/trackRegistry.ts';
import { challengeText } from '../../server/src/auth.ts';
import { KeyedLimiter, TokenBucket } from '../../server/src/rateLimit.ts';
import { DEFAULT_NET_CONFIG } from '../../server/src/config.ts';
import { normalizeAddress } from '../../server/src/resultMessage.ts';
import { log, setLogLevel, setLogSink } from '../../server/src/log.ts';
import { envNumber, type Env } from './env.ts';
import { RACE_AUTH_BURST, RACE_CONNS_PER_IP } from './limits.ts';
import type { GameReport } from './raceRoom.ts';

setLogSink((line) => console.log(line));

/** How long a session token lasts. Long enough for an evening of races without signing again. */
export const SESSION_TTL_MS = 24 * 3600_000;
/** A game whose room has not reported for this long is not listed (its room is gone or stuck). */
const STALE_MS = 15_000;
/** Most games open at once. */
const DEFAULT_MAX_OPEN = 50;
/** Seats per game. */
const MAX_SEATS = 6;

/** What a connection carries through hibernation. */
type Attachment = {
  ip: string;
  at: number;
  address: string | null;
  challenge: { nonce: string; exp: number } | null;
  violations: number;
  authPending?: boolean;
};

const b64u = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hexBytes = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export class LobbyDirectoryDO extends DurableObject<Env> {
  private key: CryptoKey | null = null;
  private readonly authLimiter: KeyedLimiter;
  private readonly buckets = new WeakMap<WebSocket, TokenBucket>();
  private readonly banned: Set<string>;
  private readonly authDomain: string;
  private suiClient: ClientWithCoreApi | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (env.SUIKART_LOG_LEVEL) setLogLevel(env.SUIKART_LOG_LEVEL as 'info');
    this.authDomain = env.SUIKART_AUTH_DOMAIN ?? DEFAULT_NET_CONFIG.authDomain;
    this.authLimiter = new KeyedLimiter(
      DEFAULT_NET_CONFIG.authRatePerSec,
      Math.max(1, envNumber(env.SUIKART_AUTH_BURST, RACE_AUTH_BURST)),
    );
    // zkLogin verification trusts this endpoint: only https, and the network label must be explicit.
    const network = env.SUIKART_SUI_NETWORK ?? 'testnet';
    if (env.SUIKART_RPC_URL) {
      if (!env.SUIKART_RPC_URL.startsWith('https://') || !['mainnet', 'testnet', 'devnet'].includes(network)) {
        log.warn('ignoring SUIKART_RPC_URL: must be https and SUIKART_SUI_NETWORK must be mainnet/testnet/devnet', {
          network,
        });
      } else {
        // Public fullnodes dropped JSON-RPC, so verification uses the GraphQL endpoint (same network).
        const gqlUrl = env.SUIKART_RPC_URL.replace(
          /^https:\/\/fullnode\.(mainnet|testnet|devnet)\.sui\.io.*$/,
          'https://graphql.$1.sui.io/graphql',
        );
        this.suiClient = new SuiGraphQLClient({
          url: gqlUrl,
          network: network as 'mainnet' | 'testnet' | 'devnet',
          fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) }),
        });
      }
    }
    this.banned = new Set(
      (env.SUIKART_BANNED ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((a) => {
          try {
            return normalizeAddress(a);
          } catch {
            return a;
          }
        }),
    );
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS listed_games(lobby TEXT PRIMARY KEY,created INTEGER NOT NULL,updated INTEGER NOT NULL,seq INTEGER NOT NULL,body TEXT NOT NULL)`,
    );
  }

  // ---------------------------------------------------------------- sockets + profile HTTP
  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === '/profile' || path.startsWith('/profile/')) return this.handleProfileHttp(req);
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response('expected a WebSocket', { status: 426 });
    const ip = req.headers.get('CF-Connecting-IP') ?? '?';
    const fromIp = this.ctx.getWebSockets().filter((w) => this.att(w)?.ip === ip).length;
    if (fromIp >= Math.max(1, envNumber(this.env.SUIKART_MAX_CONNS_PER_IP, RACE_CONNS_PER_IP)))
      return new Response('too many connections', { status: 429 });
    const pair = new WebSocketPair();
    const client = pair[0],
      server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      ip,
      at: Date.now(),
      address: null,
      challenge: null,
      violations: 0,
    } satisfies Attachment);
    // Sign-in must finish within the time limit; the alarm closes sockets that never signed in.
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + DEFAULT_NET_CONFIG.authTimeoutMs + 5_000);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------------------------------------------------------------- wallet-following profiles (HTTP)
  // The profile store follows the wallet, not the browser: one copy per wallet address in this directory's
  // storage, reached over HTTP with the same signed sign-in as the socket. The browser keeps its own copy and
  // merges (src/profile/merge.ts); PUT carries the savedAt it last saw, so a save from another device is a 409
  // with the stored profile instead of a silent overwrite.
  private profileChallenges = new Map<string, { nonce: string; address: string; exp: number }>();

  private async handleProfileHttp(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const ip = req.headers.get('CF-Connecting-IP') ?? '?';
    try {
      if (path === '/profile/challenge' && req.method === 'POST') {
        if (!this.authLimiter.take(ip)) return Response.json({ ok: false, code: 'rate_limited' }, { status: 429 });
        const b = (await req.json()) as { address?: unknown };
        let addr: string;
        try {
          addr = normalizeAddress(String(b.address ?? ''));
        } catch {
          return Response.json({ ok: false, code: 'bad_address' }, { status: 400 });
        }
        // Challenges live in memory only: drop expired ones and cap the map so a flood of
        // challenge requests cannot grow it without bound. Cap per address too, so one
        // address cannot fill the whole table and lock everyone else out.
        const now = Date.now();
        for (const [k, v] of this.profileChallenges) if (v.exp <= now) this.profileChallenges.delete(k);
        if (this.profileChallenges.size >= 500) return Response.json({ ok: false, code: 'too_many' }, { status: 429 });
        let forAddress = 0;
        for (const v of this.profileChallenges.values()) if (v.address === addr) forAddress++;
        if (forAddress >= 5) return Response.json({ ok: false, code: 'too_many' }, { status: 429 });
        const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
        const exp = now + 60_000;
        this.profileChallenges.set(nonce, { nonce, address: addr, exp });
        return Response.json({ ok: true, nonce, exp, message: challengeText(this.authDomain, nonce, exp) });
      }
      if (path === '/profile/signin' && req.method === 'POST') {
        if (!this.authLimiter.take(ip)) return Response.json({ ok: false, code: 'rate_limited' }, { status: 429 });
        const b = (await req.json()) as { address?: unknown; signature?: unknown; nonce?: unknown };
        const ch = this.profileChallenges.get(String(b.nonce ?? ''));
        if (!ch) return Response.json({ ok: false, code: 'bad_challenge' }, { status: 400 });
        this.profileChallenges.delete(String(b.nonce));
        const v = await this.verify(
          ch,
          String(b.address ?? ''),
          String(b.signature ?? ''),
          this.suiClient ?? undefined,
        );
        if (!v.ok) return Response.json({ ok: false, code: v.code }, { status: v.code === 'unavailable' ? 503 : 401 });
        if (v.address !== ch.address) return Response.json({ ok: false, code: 'wrong_account' }, { status: 401 });
        if (this.banned.has(v.address)) return Response.json({ ok: false, code: 'banned' }, { status: 401 });
        return Response.json({ ok: true, ...(await this.issueToken(v.address)) });
      }
      if (path === '/profile' && (req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE')) {
        const authHeader = req.headers.get('Authorization') ?? '';
        if (!authHeader.startsWith('Bearer '))
          return Response.json({ ok: false, code: 'unauthorized' }, { status: 401 });
        const token = authHeader.slice('Bearer '.length);
        const address = await this.checkToken(token);
        if (!address) return Response.json({ ok: false, code: 'unauthorized' }, { status: 401 });
        const key = 'profile:' + address;
        if (req.method === 'DELETE') {
          await this.ctx.storage.delete(key);
          return Response.json({ ok: true });
        }
        if (req.method === 'GET') {
          const stored = await this.ctx.storage.get<{ savedAt: number; data: unknown }>(key);
          return stored ? Response.json({ ok: true, profile: stored }) : Response.json({ ok: true, profile: null });
        }
        const raw = await req.text();
        if (new TextEncoder().encode(raw).length > 65_536)
          return Response.json({ ok: false, code: 'too_large' }, { status: 413 });
        const b = JSON.parse(raw) as { savedAt?: unknown; data?: unknown; baseSavedAt?: unknown };
        if (
          typeof b.savedAt !== 'number' ||
          !Number.isFinite(b.savedAt) ||
          b.savedAt < 0 ||
          typeof b.baseSavedAt !== 'number' ||
          !Number.isFinite(b.baseSavedAt) ||
          b.baseSavedAt < 0 ||
          !b.data ||
          typeof b.data !== 'object' ||
          Array.isArray(b.data)
        )
          return Response.json({ ok: false, code: 'bad_profile' }, { status: 400 });
        const prev = await this.ctx.storage.get<{ savedAt: number; data: unknown }>(key);
        if (prev && prev.savedAt > b.baseSavedAt)
          return Response.json({ ok: false, code: 'conflict', profile: prev }, { status: 409 });
        await this.ctx.storage.put(key, { savedAt: b.savedAt, data: b.data });
        return Response.json({ ok: true });
      }
    } catch {
      return Response.json({ ok: false, code: 'bad_request' }, { status: 400 });
    }
    return new Response('not found', { status: 404 });
  }

  async alarm() {
    const now = Date.now();
    let waiting = false;
    for (const ws of this.ctx.getWebSockets()) {
      const a = this.att(ws);
      if (!a || a.address) continue;
      if (now - a.at > DEFAULT_NET_CONFIG.authTimeoutMs) {
        try {
          ws.close(4008, 'auth timeout');
        } catch {}
      } else waiting = true;
    }
    this.ctx.storage.sql.exec('DELETE FROM listed_games WHERE updated<?', now - 10 * 60_000);
    const at = waiting ? now + 10_000 : Infinity;
    if (at < Infinity) await this.ctx.storage.setAlarm(at);
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    let bucket = this.buckets.get(ws);
    if (!bucket) {
      bucket = new TokenBucket(DEFAULT_NET_CONFIG.msgRatePerSec, DEFAULT_NET_CONFIG.msgBurst);
      this.buckets.set(ws, bucket);
    }
    if (!bucket.take()) {
      this.violation(ws, 'rate_limited');
      return;
    }
    if (typeof data !== 'string') {
      this.violation(ws, 'binary');
      return;
    }
    if (
      data.length > DEFAULT_NET_CONFIG.maxMessageBytes &&
      (data.length > MAX_AUTH_FRAME || !this.att(ws)?.challenge)
    ) {
      this.violation(ws, 'too_large');
      return;
    }
    const m = parseClientMessage(data);
    if (!m) {
      this.violation(ws, 'malformed', { len: data.length });
      return;
    }
    try {
      await this.handle(ws, m);
    } catch (e) {
      log.error('directory handler error', { error: (e as Error).message });
      this.send(ws, { t: 'error', code: 'internal' });
    }
  }
  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code, 'closing');
    } catch {}
  }
  async webSocketError() {}

  private att(ws: WebSocket): Attachment | null {
    try {
      return ws.deserializeAttachment() as Attachment | null;
    } catch {
      return null;
    }
  }
  private setAtt(ws: WebSocket, a: Attachment) {
    ws.serializeAttachment(a);
  }
  private send(ws: WebSocket, m: ServerMsg) {
    try {
      ws.send(JSON.stringify(m));
    } catch {}
  }
  private violation(ws: WebSocket, code: string, detail?: Record<string, unknown>) {
    const a = this.att(ws);
    if (!a) return;
    a.violations++;
    this.setAtt(ws, a);
    log.warn('directory protocol violation', { ip: a.ip, address: a.address, code, count: a.violations, ...detail });
    if (a.violations >= DEFAULT_NET_CONFIG.maxViolations) {
      this.send(ws, { t: 'error', code: 'kicked' });
      try {
        ws.close(4029, 'abuse');
      } catch {}
    }
  }

  private async handle(ws: WebSocket, m: ClientMsg) {
    const a = this.att(ws);
    if (!a) return;
    switch (m.t) {
      case 'ping':
        this.send(ws, { t: 'pong', c: m.c, k: 0 });
        return;
      case 'hello': {
        if (a.address) {
          this.violation(ws, 'already_authed');
          return;
        }
        if (!this.authLimiter.take(a.ip)) {
          this.send(ws, { t: 'error', code: 'auth_rate_limited' });
          this.violation(ws, 'auth_rate');
          return;
        }
        const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
        const exp = Date.now() + DEFAULT_NET_CONFIG.challengeTtlMs;
        a.challenge = { nonce, exp };
        this.setAtt(ws, a);
        this.send(ws, { t: 'challenge', nonce, exp, message: challengeText(this.authDomain, nonce, exp) });
        return;
      }
      case 'auth': {
        // The challenge lives in the socket's attachment, so a wallet that takes a while to approve (and lets this
        // object sleep) still signs in. It is used once, whatever the outcome.
        if (a.address || !a.challenge || a.authPending) {
          this.violation(ws, 'unexpected_auth');
          return;
        }
        if (!this.authLimiter.take(a.ip)) {
          this.send(ws, { t: 'error', code: 'auth_rate_limited' });
          this.violation(ws, 'auth_rate');
          return;
        }
        const ch = a.challenge;
        a.challenge = null;
        a.authPending = true;
        this.setAtt(ws, a);
        const r = await this.verify(ch, m.address, m.signature, this.suiClient ?? undefined);
        const b = this.att(ws) ?? a;
        b.authPending = false;
        if (!r.ok) {
          this.setAtt(ws, b);
          if (r.code === 'unavailable') {
            log.warn('auth unavailable (RPC)', { ip: a.ip });
            this.send(ws, { t: 'error', code: 'auth_unavailable' });
            return;
          }
          log.warn('auth failed', { ip: a.ip, code: r.code });
          this.send(ws, { t: 'error', code: 'auth_' + r.code });
          this.violation(ws, 'auth_failed');
          return;
        }
        if (this.banned.has(r.address)) {
          this.setAtt(ws, b);
          this.send(ws, { t: 'error', code: 'banned' });
          try {
            ws.close(4030, 'banned');
          } catch {}
          return;
        }
        b.address = r.address;
        this.setAtt(ws, b);
        const s = await this.issueToken(r.address);
        log.info('authenticated', { ip: a.ip, address: r.address });
        this.send(ws, { t: 'authed', address: r.address, token: s.token, exp: s.exp });
        return;
      }
      case 'resume': {
        if (a.address) {
          this.violation(ws, 'already_authed');
          return;
        }
        if (!this.authLimiter.take(a.ip)) {
          this.send(ws, { t: 'error', code: 'auth_rate_limited' });
          this.violation(ws, 'auth_rate');
          return;
        }
        const addr = await this.checkToken(m.token);
        if (!addr) {
          this.send(ws, { t: 'error', code: 'auth_bad_token' });
          this.violation(ws, 'bad_token');
          return;
        }
        a.address = addr;
        this.setAtt(ws, a);
        this.send(ws, { t: 'authed', address: addr, token: m.token, exp: 0 });
        return;
      }
      case 'lobbies': {
        if (!a.address) {
          this.send(ws, { t: 'error', code: 'not_authed' });
          return;
        }
        this.send(ws, { t: 'lobbies', list: this.openGames() });
        return;
      }
      case 'create': {
        if (!a.address) {
          this.send(ws, { t: 'error', code: 'not_authed' });
          this.violation(ws, 'create_unauthed');
          return;
        }
        if (!getTrack(m.track)) {
          this.send(ws, { t: 'error', code: 'bad_track' });
          return;
        }
        // Full: refused before anything changes, so the wallet keeps its seat in any game it was already waiting in.
        if (this.openGames().length >= Math.max(1, envNumber(this.env.SUIKART_MAX_OPEN_GAMES, DEFAULT_MAX_OPEN))) {
          this.send(ws, { t: 'error', code: 'too_many_games' });
          return;
        }
        // One seat per wallet: creating a game leaves any other game this wallet was waiting in.
        await this.claimSeat(null, a.address);
        // Rows of games long gone (kept a while so a late report cannot bring a game back).
        this.ctx.storage.sql.exec('DELETE FROM listed_games WHERE updated<?', Date.now() - 10 * 60_000);
        const lobby = '0x' + hex(crypto.getRandomValues(new Uint8Array(32)));
        const track = canonicalTrackId(m.track);
        const room = this.env.RACE_ROOM.get(this.env.RACE_ROOM.idFromName(lobby));
        const opened = await room.open({
          lobby,
          track,
          creator: a.address,
          ...(m.items === undefined ? {} : { items: m.items }),
          ...(m.leverage === undefined ? {} : { leverage: m.leverage }),
        });
        if (!opened?.summary) {
          this.send(ws, { t: 'error', code: 'lobby_unavailable' });
          return;
        }
        await this.report(lobby, opened);
        log.info('game created', {
          lobby,
          address: a.address,
          track,
          items: opened.summary.items,
          leverage: opened.summary.leverage,
        });
        this.send(ws, { t: 'created', lobby, track });
        return;
      }
      // Joining, starting, leaving and racing happen on the room's own socket.
      case 'join':
      case 'go':
      case 'leave':
      case 'i':
      case 'hn':
      case 'vote':
      case 'rdy':
        this.send(ws, { t: 'error', code: 'unsupported' });
        return;
    }
  }

  private async verify(
    ch: { nonce: string; exp: number },
    address: string,
    signature: string,
    suiClient?: ClientWithCoreApi,
  ): Promise<{ ok: true; address: string } | { ok: false; code: string }> {
    if (Date.now() > ch.exp) return { ok: false, code: 'expired' };
    let addr: string;
    try {
      addr = normalizeAddress(address);
    } catch {
      return { ok: false, code: 'bad_address' };
    }
    // Key-based wallets verify locally. Google proofs require the configured Sui client.
    const r = await checkSignin(
      new TextEncoder().encode(challengeText(this.authDomain, ch.nonce, ch.exp)),
      signature,
      addr,
      suiClient,
    );
    return r.ok ? { ok: true, address: addr } : { ok: false, code: r.code };
  }

  // ---------------------------------------------------------------- session tokens
  private async hmacKey(): Promise<CryptoKey> {
    if (this.key) return this.key;
    let raw = await this.ctx.storage.get<Uint8Array>('hmac-key');
    if (!raw) {
      raw = crypto.getRandomValues(new Uint8Array(32));
      await this.ctx.storage.put('hmac-key', raw);
    }
    this.key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    return this.key;
  }
  /**
   * A token is 96 base64url characters (the protocol's token rule allows no dots): the wallet (32 bytes), the expiry
   * in ms (8 bytes) and an HMAC-SHA256 of those 40 bytes (32 bytes).
   */
  private async issueToken(address: string): Promise<{ token: string; exp: number }> {
    const exp = Date.now() + SESSION_TTL_MS;
    const body = new Uint8Array(40);
    body.set(hexBytes(normalizeAddress(address).slice(2)), 0);
    new DataView(body.buffer).setBigUint64(32, BigInt(exp));
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await this.hmacKey(), body));
    const t = new Uint8Array(72);
    t.set(body, 0);
    t.set(sig, 40);
    return { token: b64u(t), exp };
  }
  /** RPC (rooms, and `resume` here): the wallet a session token was issued to, or null if it is forged or expired. */
  async checkToken(token: string): Promise<string | null> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{96}$/.test(token)) return null;
    try {
      const t = unb64u(token);
      if (t.length !== 72) return null;
      const body = t.slice(0, 40);
      if (!(await crypto.subtle.verify('HMAC', await this.hmacKey(), t.slice(40), body))) return null;
      if (Date.now() > Number(new DataView(body.buffer).getBigUint64(32))) return null;
      const a = '0x' + hex(body.slice(0, 32));
      return this.banned.has(a) ? null : a;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- the list of games
  private openGames(): LobbySummary[] {
    return this.ctx.storage.sql
      .exec(`SELECT body FROM listed_games WHERE updated>=? AND body<>'' ORDER BY created`, Date.now() - STALE_MS)
      .toArray()
      .map((r) => JSON.parse(r.body as string) as LobbySummary)
      .filter((l) => l.state === 'waiting' && l.seated > 0);
  }
  /**
   * RPC from a room: its game as the list should show it, or null once it has started or closed. Reports can arrive
   * out of order, so one older than the last one kept is ignored; a closed game stays as an empty row (not listed)
   * until the alarm clears it, so a late report cannot bring it back.
   */
  async report(lobby: string, r: GameReport) {
    const sql = this.ctx.storage.sql;
    const prev = sql.exec('SELECT seq FROM listed_games WHERE lobby=?', lobby).toArray()[0];
    if (prev && Number(prev.seq) >= r.seq) return;
    const s = r.summary,
      now = Date.now();
    const body =
      !s || s.state !== 'waiting' || s.seated <= 0 ? '' : JSON.stringify({ ...s, lobby, max: s.max || MAX_SEATS });
    sql.exec(
      'INSERT INTO listed_games(lobby,created,updated,seq,body) VALUES(?,?,?,?,?) ON CONFLICT(lobby) DO UPDATE SET updated=excluded.updated,seq=excluded.seq,body=excluded.body',
      lobby,
      now,
      now,
      r.seq,
      body,
    );
  }
  /**
   * RPC from a room (and `create` here): `address` has just taken a seat in `lobby` (null: is creating a game).
   * Every other waiting game gives that wallet's seat up, so a wallet waits in one game at a time.
   */
  async claimSeat(lobby: string | null, address: string) {
    const others = this.openGames().filter((g) => g.lobby !== lobby && g.players?.some((p) => p.address === address));
    await Promise.all(
      others.map(async (g) => {
        try {
          await this.report(
            g.lobby,
            await this.env.RACE_ROOM.get(this.env.RACE_ROOM.idFromName(g.lobby)).unseatWallet(address),
          );
        } catch (e) {
          log.warn('unseat in other game failed', { lobby: g.lobby, error: (e as Error).message });
        }
      }),
    );
  }
}
