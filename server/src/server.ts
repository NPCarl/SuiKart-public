// WebSocket front door: connection limits, framing, auth, join, routing.
import http from 'node:http';
import fs from 'node:fs';
import { WebSocketServer, type WebSocket, type RawData } from 'ws';
import { parseClientMessage, playerCard, type ServerMsg, type ClientMsg } from '../../shared/net/protocol.ts';
import { getTrack } from '../../shared/net/trackRegistry.ts';
import { displayName } from '../../shared/net/nameRules.ts';
import { AuthService, type Challenge } from './auth.ts';
import { KeyedLimiter, TokenBucket } from './rateLimit.ts';
import { LOBBY_STATUS, type ChainClient } from './chain/types.ts';
import { Room, type PlayerConn, type RoomDeps } from './room.ts';
import type { RoomConfig, NetConfig } from './config.ts';
import type { Settlement } from './settlement.ts';
import type { NftVerifier } from '../../shared/net/nftCheck.ts';
import { normalizeAddress } from './resultMessage.ts';
import { log } from './log.ts';

export type ServerDeps = {
  chain: ChainClient;
  settlement: Settlement;
  room: RoomConfig;
  net: NetConfig;
  logDir: string;
  now?: () => number;
  seed?: number;
  /** Called before admission so a dev chain can auto-seat. Unset in online mode. */
  beforeJoin?: (lobbyId: string, address: string) => void;
  /** Checks an NFT profile picture (wallet holds it, approved collection); returns its picture address. */
  verifyNft?: NftVerifier;
  /** Reg Ledger's memory (names, lines heard): see RoomDeps.reg. Tests only here; the race worker has the real one. */
  reg?: RoomDeps['reg'];
  /** Badge attestation signer for podium claims. Absent: no claims. */
  badge?: RoomDeps['badge'];
};

let nextConnId = 1;

class Conn implements PlayerConn {
  readonly id = nextConnId++;
  address: string | null = null;
  challenge: Challenge | null = null;
  room: Room | null = null;
  violations = 0;
  authPending = false;
  readonly bucket: TokenBucket;
  readonly ws: WebSocket;
  readonly ip: string;
  constructor(ws: WebSocket, ip: string, net: NetConfig) {
    this.ws = ws;
    this.ip = ip;
    this.bucket = new TokenBucket(net.msgRatePerSec, net.msgBurst);
  }
  send(m: ServerMsg) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  close(code: number, reason: string) {
    try {
      this.ws.close(code, reason);
    } catch {}
  }
}

export class RaceServer {
  readonly rooms = new Map<string, Room>();
  readonly auth: AuthService;
  private readonly wss: WebSocketServer;
  private readonly http: http.Server;
  private readonly authLimiter: KeyedLimiter;
  private readonly connsPerIp = new Map<string, number>();
  private readonly joining = new Map<string, Promise<Room | null>>();
  private readonly deps: ServerDeps;
  private readonly banned: Set<string>;
  constructor(deps: ServerDeps) {
    this.banned = new Set(deps.net.bannedAddresses.map(normalizeAddress));
    this.deps = deps;
    fs.mkdirSync(deps.logDir, { recursive: true, mode: 0o700 });
    this.auth = new AuthService({
      domain: deps.net.authDomain,
      challengeTtlMs: deps.net.challengeTtlMs,
      sessionTtlMs: deps.net.sessionTtlMs,
      now: deps.now,
    });
    this.authLimiter = new KeyedLimiter(deps.net.authRatePerSec, deps.net.authBurst);
    this.http = http.createServer((req, res) => {
      if (req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    this.wss = new WebSocketServer({
      server: this.http,
      maxPayload: deps.net.maxMessageBytes,
      perMessageDeflate: false,
      verifyClient: (info: { origin: string; req: http.IncomingMessage }, cb: (ok: boolean, code?: number) => void) => {
        const o = deps.net.allowedOrigins;
        if (o.length && !o.includes(info.origin)) return cb(false, 403);
        const ip = info.req.socket.remoteAddress ?? '?';
        if ((this.connsPerIp.get(ip) ?? 0) >= deps.net.maxConnsPerIp) return cb(false, 429);
        cb(true);
      },
    });
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req.socket.remoteAddress ?? '?'));
  }

  listen(port = this.deps.net.port, host = this.deps.net.host): Promise<number> {
    return new Promise((res) =>
      this.http.listen(port, host, () => res((this.http.address() as { port: number }).port)),
    );
  }
  async close() {
    for (const r of this.rooms.values()) r.close();
    for (const c of this.wss.clients) c.terminate();
    await new Promise<void>((r) => this.wss.close(() => r()));
    await new Promise<void>((r) => this.http.close(() => r()));
  }

  private onConnection(ws: WebSocket, ip: string) {
    this.connsPerIp.set(ip, (this.connsPerIp.get(ip) ?? 0) + 1);
    const c = new Conn(ws, ip, this.deps.net);
    const authTimer = setTimeout(() => {
      if (!c.address) c.close(4008, 'auth timeout');
    }, this.deps.net.authTimeoutMs);
    ws.on('message', (data: RawData, isBinary: boolean) => {
      void this.onMessage(c, data, isBinary);
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      const n = (this.connsPerIp.get(ip) ?? 1) - 1;
      if (n <= 0) this.connsPerIp.delete(ip);
      else this.connsPerIp.set(ip, n);
      if (c.address && c.room) c.room.detach(c.address, c);
    });
    ws.on('error', () => {});
  }

  private violation(c: Conn, code: string, detail?: Record<string, unknown>) {
    c.violations++;
    log.warn('protocol violation', { conn: c.id, ip: c.ip, address: c.address, code, count: c.violations, ...detail });
    if (c.violations >= this.deps.net.maxViolations) {
      log.warn('kicking connection', { conn: c.id, ip: c.ip, address: c.address });
      c.send({ t: 'error', code: 'kicked' });
      c.close(4029, 'abuse');
    }
  }

  private async onMessage(c: Conn, data: RawData, isBinary: boolean) {
    if (!c.bucket.take()) {
      this.violation(c, 'rate_limited');
      return;
    }
    if (isBinary) {
      this.violation(c, 'binary');
      return;
    }
    const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
    if (buf.length > this.deps.net.maxMessageBytes) {
      this.violation(c, 'too_large');
      return;
    }
    const m = parseClientMessage(buf.toString('utf8'));
    if (!m) {
      this.violation(c, 'malformed', { len: buf.length });
      return;
    }
    try {
      await this.handle(c, m);
    } catch (e) {
      log.error('handler error', { conn: c.id, error: (e as Error).message });
      c.send({ t: 'error', code: 'internal' });
    }
  }

  private async handle(c: Conn, m: ClientMsg) {
    switch (m.t) {
      case 'ping':
        c.send({ t: 'pong', c: m.c, k: c.room?.engine?.tick ?? 0 });
        return;
      case 'lobbies': {
        const list = await this.deps.chain.listOpenLobbies?.();
        if (!list) {
          c.send({ t: 'error', code: 'unsupported' });
          return;
        }
        // Only games someone is really waiting in: a game has a room from the moment it is created.
        c.send({
          t: 'lobbies',
          list: list.flatMap((l) => {
            const room = this.rooms.get(l.lobbyId);
            if (!room || room.phase !== 'waiting') return [];
            return [
              {
                lobby: l.lobbyId,
                tier: l.tier,
                track: room.trackId,
                seated: room.seated.length,
                max: this.deps.room.maxKarts,
                state: room.phase,
                lockAt: room.lockAtMs,
                items: room.items,
                leverage: room.leverage,
                players: room.queue(),
                ...(room.host ? { host: room.host } : {}),
              },
            ];
          }),
        });
        return;
      }
      case 'create': {
        if (!c.address) {
          c.send({ t: 'error', code: 'not_authed' });
          this.violation(c, 'create_unauthed');
          return;
        }
        if (c.room) {
          this.violation(c, 'already_joined');
          return;
        }
        if (!this.deps.chain.openGame) {
          c.send({ t: 'error', code: 'unsupported' });
          return;
        }
        if (!getTrack(m.track)) {
          c.send({ t: 'error', code: 'bad_track' });
          return;
        }
        const l = await this.deps.chain.openGame(c.address, m.track);
        if (!l) {
          c.send({ t: 'error', code: 'too_many_games' });
          return;
        }
        const room = await this.roomFor(l.lobbyId);
        if (!room) {
          await this.deps.chain.unseat?.(l.lobbyId, c.address);
          c.send({ t: 'error', code: 'lobby_unavailable' });
          return;
        }
        if (m.items !== undefined) room.chooseItems(c.address, m.items);
        if (m.leverage !== undefined) room.chooseLeverage(c.address, m.leverage);
        const res = room.attach(c.address, c, m.kart, displayName(m.name), playerCard(m));
        if (!res.ok) {
          await this.deps.chain.unseat?.(l.lobbyId, c.address);
          c.send({ t: 'error', code: res.code });
          return;
        }
        log.info('game created', {
          lobby: l.lobbyId,
          address: c.address,
          track: m.track,
          items: room.items,
          leverage: room.leverage,
        });
        c.room = room;
        return;
      }
      case 'go': {
        if (!c.address || !c.room) {
          this.violation(c, 'go_without_room');
          return;
        }
        if (!c.room.startNow(c.address)) c.send({ t: 'error', code: 'cannot_start' });
        return;
      }
      case 'hn': {
        if (c.address && c.room) c.room.honk(c.address);
        return;
      }
      case 'vote': {
        if (c.address && c.room) c.room.castVote(c.address, m.track);
        return;
      }
      case 'rdy': {
        if (c.address && c.room) c.room.ready(c.address, m.track);
        return;
      }
      case 'leave': {
        // Not an error when there is nothing to leave (a game that closed a moment ago).
        if (c.address && c.room) c.room.detach(c.address, c);
        c.room = null;
        return;
      }
      case 'hello': {
        if (c.address) {
          this.violation(c, 'already_authed');
          return;
        }
        if (!this.authLimiter.take(c.ip)) {
          c.send({ t: 'error', code: 'auth_rate_limited' });
          this.violation(c, 'auth_rate');
          return;
        }
        c.challenge = this.auth.issueChallenge();
        c.send({ t: 'challenge', ...c.challenge });
        return;
      }
      case 'auth': {
        if (c.address || !c.challenge || c.authPending) {
          this.violation(c, 'unexpected_auth');
          return;
        }
        if (!this.authLimiter.take(c.ip)) {
          c.send({ t: 'error', code: 'auth_rate_limited' });
          this.violation(c, 'auth_rate');
          return;
        }
        const ch = c.challenge;
        c.challenge = null;
        c.authPending = true;
        const r = await this.auth.verify(ch, m.address, m.signature);
        c.authPending = false;
        if (!r.ok) {
          log.warn('auth failed', { conn: c.id, ip: c.ip, code: r.code });
          c.send({ t: 'error', code: 'auth_' + r.code });
          this.violation(c, 'auth_failed');
          return;
        }
        if (this.banned.has(r.address)) {
          log.warn('banned wallet refused', { conn: c.id, ip: c.ip, address: r.address });
          c.send({ t: 'error', code: 'banned' });
          c.close(4030, 'banned');
          return;
        }
        c.address = r.address;
        const s = this.auth.issueSession(r.address);
        log.info('authenticated', { conn: c.id, ip: c.ip, address: r.address });
        c.send({ t: 'authed', address: r.address, token: s.token, exp: s.exp });
        return;
      }
      case 'resume': {
        if (c.address) {
          this.violation(c, 'already_authed');
          return;
        }
        if (!this.authLimiter.take(c.ip)) {
          c.send({ t: 'error', code: 'auth_rate_limited' });
          this.violation(c, 'auth_rate');
          return;
        }
        const a = this.auth.resume(m.token);
        if (!a) {
          c.send({ t: 'error', code: 'auth_bad_token' });
          this.violation(c, 'bad_token');
          return;
        }
        c.address = a;
        c.send({ t: 'authed', address: a, token: m.token, exp: 0 });
        return;
      }
      case 'join': {
        if (!c.address) {
          c.send({ t: 'error', code: 'not_authed' });
          this.violation(c, 'join_unauthed');
          return;
        }
        const lobbyId = normalizeAddress(m.lobby);
        if (c.room) {
          // Already waiting in this game: a second join only updates the seat (kart, name) and, from a host
          // who is still alone, the items choice.
          if (c.room.lobbyId === lobbyId && c.room.phase === 'waiting') {
            if (m.items !== undefined) c.room.chooseItems(c.address, m.items);
            c.room.attach(c.address, c, m.kart, displayName(m.name), playerCard(m));
            return;
          }
          this.violation(c, 'already_joined');
          return;
        }
        this.deps.beforeJoin?.(lobbyId, c.address);
        // online mode: any signed-in wallet takes a seat (no payment is taken).
        if (this.deps.chain.autoSeat) await this.deps.chain.autoSeat(lobbyId, c.address);
        const room = await this.roomFor(lobbyId);
        if (!room) {
          c.send({ t: 'error', code: 'lobby_unavailable' });
          return;
        }
        // Admission is decided from the lobby's seats, never client claims.
        let seated = room.seated.includes(c.address);
        if (!seated && room.phase === 'waiting') {
          const l = await this.deps.chain.getLobby(lobbyId).catch(() => null);
          if (l && l.status === LOBBY_STATUS.open) {
            room.seated = [...l.players];
            seated = l.players.includes(c.address);
          }
        }
        if (!seated) {
          // online mode: nobody pays for a seat, so missing one just means the game filled up or already started.
          if (this.deps.chain.autoSeat) {
            c.send({ t: 'error', code: room.phase === 'waiting' ? 'lobby_full' : 'race_started' });
            return;
          }
          log.warn('join rejected: not seated', { conn: c.id, address: c.address, lobby: lobbyId });
          c.send({ t: 'error', code: 'not_seated' });
          this.violation(c, 'not_seated');
          return;
        }
        // The opener's items on/off choice (ignored from anyone else, and once a second player is seated).
        // Checked against a fresh read of the lobby, so a seat taken a moment ago already counts.
        if (m.items !== undefined && room.phase === 'waiting') {
          const l = await this.deps.chain.getLobby(lobbyId).catch(() => null);
          if (l && l.status === LOBBY_STATUS.open) {
            room.seated = [...l.players];
            room.chooseItems(c.address, m.items);
          }
        }
        const res = room.attach(c.address, c, m.kart, displayName(m.name), playerCard(m));
        if (!res.ok) {
          c.send({ t: 'error', code: res.code });
          return;
        }
        c.room = room;
        return;
      }
      case 'i': {
        if (!c.address || !c.room) {
          this.violation(c, 'input_without_room');
          return;
        }
        if (!c.room.onInput(c.address, c, m)) this.violation(c, 'bad_seq');
        return;
      }
    }
  }

  /** One room per lobby; concurrent joins share the same lookup. */
  private async roomFor(lobbyId: string): Promise<Room | null> {
    const existing = this.rooms.get(lobbyId);
    if (existing) return existing;
    let p = this.joining.get(lobbyId);
    if (!p) {
      p = (async () => {
        const l = await this.deps.chain.getLobby(lobbyId).catch(() => null);
        if (!l || l.arenaId !== this.deps.chain.arenaId || l.status !== LOBBY_STATUS.open) return null;
        const room = new Room(l, {
          chain: this.deps.chain,
          settlement: this.deps.settlement,
          cfg: this.deps.room,
          logDir: this.deps.logDir,
          now: this.deps.now,
          seed: this.deps.seed,
          verifyNft: this.deps.verifyNft,
          ...(this.deps.badge ? { badge: this.deps.badge } : {}),
          ...(this.deps.reg ? { reg: this.deps.reg } : {}),
          onClosed: (r) => {
            if (this.rooms.get(r.lobbyId) === r) this.rooms.delete(r.lobbyId);
          },
        });
        this.rooms.set(lobbyId, room);
        return room;
      })().finally(() => this.joining.delete(lobbyId));
      this.joining.set(lobbyId, p);
    }
    return p;
  }
}
