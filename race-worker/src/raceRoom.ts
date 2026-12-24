// One race room as a Durable Object.
//
// The race itself is NOT reimplemented here. The object hosts the same Room, RaceEngine, AuthService and
// protocol parser the Node server uses (server/src, shared/net, shared/sim), so a race on Cloudflare and a
// race on the Node server are the same code and replay the same way. What is specific to this file is only
// what the Node server's front door (server/src/server.ts) and file system did:
//   - accepting WebSockets and checking each frame,
//   - sign-in, the seat and the join for this one room,
//   - keeping the race log in the object's own SQLite storage instead of a file.
//
// One object is one lobby and one race. Its id is the lobby id in the URL (/room/<lobby id>).
//
// With the lobby directory (lobbyDirectory.ts, 2026-11-23) a room is opened by the directory when a player creates a
// game (`open`, an RPC call): the track, items and class are fixed then and the creator's seat is held for them.
// The room tells the directory who is in its queue (`report`) while it waits, accepts the directory's session
// tokens on `resume`, and gives a seat up when the directory asks (`unseatWallet`, one waiting game per wallet).
// A room nobody opened only exists in the proof build (SUIKART_PROOF=1), where the first connection names the track.
//
// The sockets are accepted the ordinary way, not with the hibernation API: a room that ticks 60 times a
// second is never idle, so there is nothing to hibernate while a race is on.
import { DurableObject } from 'cloudflare:workers';
import {
  parseClientMessage,
  playerCard,
  type ServerMsg,
  type ClientMsg,
  type LobbySummary,
} from '../../shared/net/protocol.ts';
import type { RaceClass } from '../../shared/sim/leverage.ts';
import { getTrack, canonicalTrackId, DEFAULT_TRACK_ID } from '../../shared/net/trackRegistry.ts';
import { displayName } from '../../shared/net/nameRules.ts';
import { AuthService, type Challenge } from '../../server/src/auth.ts';
import { KeyedLimiter, TokenBucket } from '../../server/src/rateLimit.ts';
import { LOBBY_STATUS } from '../../server/src/chain/types.ts';
import { Room, type PlayerConn } from '../../server/src/room.ts';
import { deviceOf } from '../../shared/progression/awards.ts';
import { PERK_LIST } from '../../shared/progression/perks.ts';
import { DEFAULT_NET_CONFIG, DEFAULT_ROOM_CONFIG, type NetConfig, type RoomConfig } from '../../server/src/config.ts';
import type { Settlement } from '../../server/src/settlement.ts';
import { replay, type RaceLogSink, type LogLine } from '../../server/src/raceLog.ts';
import { normalizeAddress } from '../../server/src/resultMessage.ts';
import { log, setLogLevel, setLogSink } from '../../server/src/log.ts';
import { RoomLobby } from './roomLobby.ts';
import type { BadgeClaimResult } from './badgeLedger.ts';
import { nftVerifier } from '../../shared/net/nftCheck.ts';
import { envNumber, type Env } from './env.ts';
import { RACE_AUTH_BURST, RACE_CONNS_PER_IP } from './limits.ts';
import { isMood } from '../../shared/commentary/mood.ts';

/** NFT profile pictures are checked on Sui mainnet; one checker per isolate, so wallets are read once per 10 min. */
const verifyNft = nftVerifier();

// The shared logger writes to stderr, which a Worker does not have; console output goes to Workers Logs.
setLogSink((line) => console.log(line));

const ROOM_PATH = /^\/room\/(0x[0-9a-f]{64})(\/log|\/replay)?$/;
/** How often a waiting room tells the directory about its queue when nothing changed (the directory drops a game
 *  it has not heard from in 15 s). */
const HEARTBEAT_MS = 5_000;
/** How long the creator's seat is held for them before an unvisited game closes. */
const HOST_ARRIVAL_MS = 45_000;
/**
 * A game whose host has waited this long with nobody to race closes (it leaves the list), so idle games cannot fill
 * SUIKART_MAX_OPEN_GAMES and stop everyone else creating one.
 */
export const LONE_WAIT_MS = 15 * 60_000;
/** While a room is open its alarm fires this often, so the object stays in memory even when every player has
 *  dropped mid-race (the 30 s reconnect grace runs on timers in memory). */
const KEEPALIVE_MS = 20_000;

/** What the directory asks a room to open. */
export type OpenGame = {
  lobby: string;
  track: string;
  creator: string;
  items?: boolean;
  leverage?: RaceClass;
};
/** A room's game as the directory lists it (null: started or closed), numbered so a late report never undoes a newer one. */
export type GameReport = { summary: LobbySummary | null; seq: number };

/** Race log lines per stored row (a row holds at most 2 MB; a line is well under 1 KB). */
const LOG_CHUNK_LINES = 600;

/** Free rooms sign and settle nothing; reaching this means a settlement path ran in a free room. */
const NO_SETTLEMENT = {
  sign() {
    throw new Error('free room: nothing to sign');
  },
  submit() {
    throw new Error('free room: nothing to settle');
  },
} as unknown as Settlement;

let nextConnId = 1;

class Conn implements PlayerConn {
  readonly id = nextConnId++;
  address: string | null = null;
  challenge: Challenge | null = null;
  joined = false;
  violations = 0;
  authPending = false;
  readonly bucket: TokenBucket;
  readonly ws: WebSocket;
  readonly ip: string;
  /** The browser's kind of device, from its User-Agent (the server's Test Checklist). */
  readonly device: 'computer' | 'phone' | 'tablet';
  /** The User-Agent is a Mac's: an iPad asking for the desktop site looks exactly like one. */
  readonly macUa: boolean;
  /** Called when the room sends this player its lobby (the queue or the game's state changed). */
  private readonly onLobby: () => void;
  constructor(ws: WebSocket, ip: string, ua: string | null, net: NetConfig, onLobby: () => void) {
    this.ws = ws;
    this.ip = ip;
    this.onLobby = onLobby;
    this.device = deviceOf(ua);
    this.macUa = /Macintosh/.test(ua ?? '');
    this.bucket = new TokenBucket(net.msgRatePerSec, net.msgBurst);
  }
  send(m: ServerMsg) {
    if (m.t === 'lobby') this.onLobby();
    try {
      if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
    } catch {}
  }
  close(code: number, reason: string) {
    try {
      this.ws.close(code, reason);
    } catch {}
  }
}

function roomConfig(env: Env): RoomConfig {
  // Tests only: a short idle kick (in sim ticks); unset, the Room's own default (30 s).
  const idleKick = env.SUIKART_IDLE_KICK_SECONDS
    ? Math.round(Math.min(60, Math.max(2, envNumber(env.SUIKART_IDLE_KICK_SECONDS, 30))) * 60)
    : 0;
  return {
    ...DEFAULT_ROOM_CONFIG,
    // lone tester race the CPUs (the proof's 1-human run sets it). CPUs are always on Hard (DEFAULT_ROOM_CONFIG).
    free: true,
    minHumans: Math.min(6, Math.max(1, Math.round(envNumber(env.SUIKART_MIN_HUMANS, 2)))),
    fillCountdownMs: Math.max(0, envNumber(env.SUIKART_FILL_COUNTDOWN_MS, DEFAULT_ROOM_CONFIG.fillCountdownMs)),
    laps: Math.min(3, Math.max(1, Math.round(envNumber(env.SUIKART_LAPS, DEFAULT_ROOM_CONFIG.laps)))),
    maxRaceTicks: env.SUIKART_MAX_RACE_SECONDS
      ? Math.min(600, Math.max(30, envNumber(env.SUIKART_MAX_RACE_SECONDS, 360))) * 60
      : DEFAULT_ROOM_CONFIG.maxRaceTicks,
    trackId:
      env.SUIKART_TRACK_ID && getTrack(env.SUIKART_TRACK_ID)
        ? canonicalTrackId(env.SUIKART_TRACK_ID)
        : DEFAULT_TRACK_ID,
    items: (env.SUIKART_ITEMS ?? 'on') !== 'off',
    commentary: (env.SUIKART_COMMENTATOR ?? 'on') !== 'off',
    session: (env.SUIKART_SESSIONS ?? 'on') !== 'off',
    ...(idleKick ? { idleKickTicks: idleKick, idleWarnTicks: Math.round((idleKick * 2) / 3) } : {}),
    ...(isMood(env.SUIKART_REG_MOOD) ? { regMood: env.SUIKART_REG_MOOD } : {}),
  };
}
function netConfig(env: Env): NetConfig {
  return {
    ...DEFAULT_NET_CONFIG,
    authDomain: env.SUIKART_AUTH_DOMAIN ?? DEFAULT_NET_CONFIG.authDomain,
    // Sign-in attempts per IP. Raised only by local tests, where every client shares one address.
    authBurst: Math.max(1, envNumber(env.SUIKART_AUTH_BURST, RACE_AUTH_BURST)),
    maxConnsPerIp: Math.max(1, envNumber(env.SUIKART_MAX_CONNS_PER_IP, RACE_CONNS_PER_IP)),
    bannedAddresses: (env.SUIKART_BANNED ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export class RaceRoomDO extends DurableObject<Env> {
  private roomCfg: RoomConfig;
  private readonly net: NetConfig;
  private readonly auth: AuthService;
  private readonly authLimiter: KeyedLimiter;
  private readonly banned: Set<string>;
  private readonly conns = new Set<Conn>();
  private readonly connsPerIp = new Map<string, number>();
  private lobby: RoomLobby | null = null;
  private room: Room | null = null;
  /** Opened by the lobby directory (a real game), as opposed to the proof build's ad hoc room. */
  private opened = false;
  /** The game is over or was given up: nobody else may join this object. */
  private closed = false;
  private everJoined = false;
  private reporter: ReturnType<typeof setInterval> | null = null;
  private lastReport = '';
  private lastReportAt = 0;
  private reportSeq = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (env.SUIKART_LOG_LEVEL) setLogLevel(env.SUIKART_LOG_LEVEL as 'info');
    this.roomCfg = roomConfig(env);
    this.net = netConfig(env);
    this.banned = new Set(this.net.bannedAddresses.map(normalizeAddress));
    this.auth = new AuthService({
      domain: this.net.authDomain,
      challengeTtlMs: this.net.challengeTtlMs,
      sessionTtlMs: this.net.sessionTtlMs,
    });
    this.authLimiter = new KeyedLimiter(this.net.authRatePerSec, this.net.authBurst);
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS race_log(file TEXT NOT NULL,chunk INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(file,chunk))',
    );
    // Finished races waiting to reach the release ledger (D1). Removed once D1 has them, so a failed write is retried.
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS pending_races(race_id TEXT PRIMARY KEY,at INTEGER NOT NULL,body TEXT NOT NULL)',
    );
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const m = ROOM_PATH.exec(url.pathname);
    if (!m) return new Response('not found', { status: 404 });
    if (m[2]) {
      if (this.env.SUIKART_PROOF !== '1') return new Response('not found', { status: 404 });
      return m[2] === '/log' ? this.raceLogResponse() : this.replayResponse();
    }
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response('expected a WebSocket', { status: 426 });
    const ip = req.headers.get('CF-Connecting-IP') ?? '?';
    if ((this.connsPerIp.get(ip) ?? 0) >= this.net.maxConnsPerIp)
      return new Response('too many connections', { status: 429 });
    if (!this.lobby && !this.closed && this.env.SUIKART_PROOF === '1') {
      // Proof build: the first connection may name the track. Real games are opened by the lobby directory.
      const asked = url.searchParams.get('track');
      this.lobby = new RoomLobby({
        lobbyId: m[1],
        trackId: asked && getTrack(asked) ? canonicalTrackId(asked) : this.roomCfg.trackId,
        maxSeats: this.roomCfg.maxKarts,
        banned: this.banned,
        now: Date.now(),
      });
    }
    const pair = new WebSocketPair();
    const client = pair[0],
      server = pair[1];
    server.accept();
    this.onConnection(server, ip, req.headers.get('User-Agent'));
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------------------------------------------------------------- connections
  private onConnection(ws: WebSocket, ip: string, ua: string | null) {
    this.connsPerIp.set(ip, (this.connsPerIp.get(ip) ?? 0) + 1);
    const c = new Conn(ws, ip, ua, this.net, () => this.reportSoon());
    this.conns.add(c);
    const authTimer = setTimeout(() => {
      if (!c.address) c.close(4008, 'auth timeout');
    }, this.net.authTimeoutMs);
    ws.addEventListener('message', (ev) => {
      void this.onMessage(c, ev.data);
    });
    let gone = false;
    const onGone = () => {
      if (gone) return;
      gone = true;
      clearTimeout(authTimer);
      this.conns.delete(c);
      const n = (this.connsPerIp.get(ip) ?? 1) - 1;
      if (n <= 0) this.connsPerIp.delete(ip);
      else this.connsPerIp.set(ip, n);
      if (c.address && c.joined && this.room) {
        const waiting = this.room.phase === 'waiting';
        this.room.detach(c.address, c);
        if (waiting) {
          // The Room gives the seat up itself (online mode); this keeps the lobby right even if it had not.
          if (this.lobby) void this.lobby.unseat(this.lobby.lobbyId, c.address);
          // Nobody left before the race started: the game closes (and leaves the directory's list).
          if (this.room && ![...this.conns].some((o) => o.joined)) this.room.close();
        }
      }
    };
    ws.addEventListener('close', onGone);
    ws.addEventListener('error', onGone);
  }

  private violation(c: Conn, code: string, detail?: Record<string, unknown>) {
    c.violations++;
    log.warn('protocol violation', { conn: c.id, ip: c.ip, address: c.address, code, count: c.violations, ...detail });
    if (c.violations >= this.net.maxViolations) {
      log.warn('kicking connection', { conn: c.id, ip: c.ip, address: c.address });
      c.send({ t: 'error', code: 'kicked' });
      c.close(4029, 'abuse');
    }
  }

  private async onMessage(c: Conn, data: string | ArrayBuffer) {
    if (!c.bucket.take()) {
      this.violation(c, 'rate_limited');
      return;
    }
    if (typeof data !== 'string') {
      this.violation(c, 'binary');
      return;
    }
    const max = this.net.maxMessageBytes;
    if (data.length > max || (data.length * 3 > max && new TextEncoder().encode(data).length > max)) {
      this.violation(c, 'too_large');
      return;
    }
    const m = parseClientMessage(data);
    if (!m) {
      this.violation(c, 'malformed', { len: data.length });
      return;
    }
    try {
      await this.handle(c, m);
    } catch (e) {
      log.error('handler error', { conn: c.id, error: (e as Error).message });
      c.send({ t: 'error', code: 'internal' });
    }
  }

  /** The Node server's message handling (server/src/server.ts, `handle`), for the one room this object is. */
  private async handle(c: Conn, m: ClientMsg) {
    switch (m.t) {
      case 'ping':
        c.send({ t: 'pong', c: m.c, k: this.room?.engine?.tick ?? 0 });
        return;
      // A room is one lobby; listing the open games and creating one are the lobby directory's job, not a room's
      // (docs/ONLINE_GAMES.md).
      case 'lobbies':
      case 'create':
        c.send({ t: 'error', code: 'unsupported' });
        return;
      // The host starts the race early (needs the minimum number of players in).
      case 'go': {
        if (!c.address || !c.joined || !this.room) {
          this.violation(c, 'go_without_room');
          return;
        }
        if (!this.room.startNow(c.address)) c.send({ t: 'error', code: 'cannot_start' });
        return;
      }
      // A horn: the others hear it, Reg may answer (Room.honk rate-limits it).
      case 'hn': {
        if (c.address && c.joined && this.room) this.room.honk(c.address);
        return;
      }
      // A vote for the session's next track.
      case 'vote': {
        if (c.address && c.joined && this.room) this.room.castVote(c.address, m.track);
        return;
      }
      // The game has the track loaded (the room waits for everyone's before a race starts).
      case 'rdy': {
        if (c.address && c.joined && this.room) this.room.ready(c.address, m.track);
        return;
      }
      // Give up the seat (a waiting room) or step out of the finished race; the socket stays signed in.
      case 'leave': {
        if (c.address && c.joined && this.room) this.room.detach(c.address, c);
        c.joined = false;
        return;
      }
      case 'hello': {
        if (c.address) {
          this.violation(c, 'already_authed');
          return;
        }
        // Real players sign in at the lobby directory (which holds the gate) and resume here with its token. Signing
        // in on a room's own socket is only for the proof build's test clients: elsewhere it would let any wallet skip
        // the gate and join a game whose id it was given (security review 2026-11-27).
        if (this.env.SUIKART_PROOF !== '1') {
          c.send({ t: 'error', code: 'unsupported', msg: 'sign in at /lobby' });
          this.violation(c, 'room_signin');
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
        if (c.address || !c.challenge || c.authPending || this.env.SUIKART_PROOF !== '1') {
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
        if (c.address || c.authPending) {
          this.violation(c, 'already_authed');
          return;
        }
        if (!this.authLimiter.take(c.ip)) {
          c.send({ t: 'error', code: 'auth_rate_limited' });
          this.violation(c, 'auth_rate');
          return;
        }
        c.authPending = true;
        let a: string | null;
        try {
          a =
            this.auth.resume(m.token) ?? (this.env.LOBBY_DIRECTORY ? await this.directory().checkToken(m.token) : null);
        } finally {
          c.authPending = false;
        }
        if (c.address) return;
        if (!a) {
          c.send({ t: 'error', code: 'auth_bad_token' });
          this.violation(c, 'bad_token');
          return;
        }
        if (this.banned.has(a)) {
          c.send({ t: 'error', code: 'banned' });
          c.close(4030, 'banned');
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
        if (this.banned.has(c.address)) {
          c.send({ t: 'error', code: 'banned' });
          c.close(4030, 'banned');
          return;
        }
        if (c.joined) {
          // Already waiting here: a second join only updates the seat (kart, name) and, from a host still alone, items.
          // Re-check seat, ban and phase after the await, so a player who was unseated cannot re-attach.
          if (this.room && this.room.phase === 'waiting' && this.room.seated.includes(c.address)) {
            const name = await this.nameOf(c.address, m.name);
            if (!this.room || this.room.phase !== 'waiting' || !this.room.seated.includes(c.address)) {
              this.violation(c, 'already_joined');
              return;
            }
            if (m.items !== undefined) this.room.chooseItems(c.address, m.items);
            this.room.attach(c.address, c, m.kart, name, playerCard(m));
            return;
          }
          this.violation(c, 'already_joined');
          return;
        }
        const lobby = this.lobby;
        let lobbyId: string;
        try {
          lobbyId = normalizeAddress(m.lobby);
        } catch {
          c.send({ t: 'error', code: 'lobby_unavailable' });
          return;
        }
        if (!lobby || this.closed || lobbyId !== lobby.lobbyId) {
          c.send({ t: 'error', code: 'lobby_unavailable' });
          return;
        }
        // online mode: any signed-in wallet takes a seat (no payment is taken). Only while waiting.
        const room0 = this.roomFor(lobby);
        if (room0 && room0.phase !== 'waiting' && !room0.seated.includes(c.address)) {
          c.send({ t: 'error', code: 'race_started' });
          return;
        }
        await lobby.autoSeat(lobbyId, c.address);
        const room = this.roomFor(lobby);
        if (!room || this.closed || (room.phase !== 'waiting' && !room.seated.includes(c.address))) {
          c.send({ t: 'error', code: 'lobby_unavailable' });
          return;
        }
        let seated = room.seated.includes(c.address);
        if (!seated && room.phase === 'waiting') {
          const l = await lobby.getLobby(lobbyId);
          if (this.closed || room.phase !== 'waiting') {
            c.send({ t: 'error', code: 'race_started' });
            return;
          }
          if (l && l.status === LOBBY_STATUS.open) {
            room.seated = [...l.players];
            seated = l.players.includes(c.address);
          }
        }
        if (!seated) {
          // Nobody pays for a seat here, so missing one only means the room filled up or its race already started.
          c.send({ t: 'error', code: room.phase === 'waiting' ? 'lobby_full' : 'race_started' });
          return;
        }
        // The opener's items on/off choice (ignored from anyone else, and once a second player is seated).
        if (m.items !== undefined && room.phase === 'waiting') {
          const l = await lobby.getLobby(lobbyId);
          if (l && l.status === LOBBY_STATUS.open) {
            room.seated = [...l.players];
            room.chooseItems(c.address, m.items);
          }
        }
        const name = await this.nameOf(c.address, m.name);
        if (this.closed || (room.phase !== 'waiting' && !room.seated.includes(c.address))) {
          c.send({ t: 'error', code: 'race_started' });
          return;
        }
        const res = room.attach(c.address, c, m.kart, name, playerCard(m));
        if (!res.ok) {
          c.send({ t: 'error', code: res.code });
          return;
        }
        c.joined = true;
        this.everJoined = true;
        // One waiting game per wallet: any other game this wallet sat in gives its seat up.
        if (this.opened && room.phase === 'waiting')
          void this.directory()
            .claimSeat(lobbyId, c.address)
            .catch((e) => log.warn('claimSeat failed', { error: (e as Error).message }));
        this.reportSoon();
        return;
      }
      case 'i': {
        if (!c.address || !c.joined || !this.room) {
          this.violation(c, 'input_without_room');
          return;
        }
        if (!this.room.onInput(c.address, c, m)) this.violation(c, 'bad_seq');
        return;
      }
    }
  }

  /** This object's room, created on the first join. Null once the race is over (one object, one race). */
  private roomFor(lobby: RoomLobby): Room | null {
    if (this.room) return this.room;
    if (this.closed || lobby.status !== LOBBY_STATUS.open) return null;
    // getLobby is async only to match the chain interface; the lobby is in memory, so build the room's
    // starting view of it directly.
    const info = {
      lobbyId: lobby.lobbyId,
      arenaId: lobby.arenaId,
      tier: 0,
      entry: 0n,
      status: LOBBY_STATUS.open,
      players: lobby.players,
      createdAtMs: Date.now(),
      raceId: 0n,
      coinType: 'free',
      trackId: lobby.trackId,
    };
    const room = new Room(info, {
      chain: lobby,
      settlement: NO_SETTLEMENT,
      cfg: this.roomCfg,
      logDir: 'races',
      verifyNft,
      ...(this.env.BADGE_CLAIM_KEY
        ? {
            badge: {
              signClaim: async (
                raceId: string,
                recipient: string,
                trackId: string,
                position: number,
                stateHashHex: string,
              ): Promise<BadgeClaimResult | null> =>
                this.env.BADGE_LEDGER.get(
                  this.env.BADGE_LEDGER.idFromName(this.env.BADGE_REGISTRY_ID ?? 'mainnet'),
                ).signClaim({
                  raceId,
                  recipient,
                  trackId,
                  position,
                  stateHash: stateHashHex,
                }),
            },
          }
        : {}),
      awardsFor: (a) => this.awardsFor(a),
      openLog: (file) => this.openLog(file),
      onClosed: (r) => {
        if (this.room !== r) return;
        this.room = null;
        if (this.opened) this.closed = true;
        this.reportSoon();
      },
    });
    this.room = room;
    return room;
  }
  // ---------------------------------------------------------------- the lobby directory
  private directory() {
    return this.env.LOBBY_DIRECTORY.get(this.env.LOBBY_DIRECTORY.idFromName('directory'));
  }

  /**
   * RPC from the lobby directory: open this object as a new game on `track`, the creator's seat held as host, with
   * the creator's items and class. Returns the game as the list shows it, or null if this object is already a game.
   */
  async open(g: OpenGame): Promise<GameReport | null> {
    if (this.lobby || this.closed) return null;
    let creator: string;
    try {
      creator = normalizeAddress(g.creator);
    } catch {
      return null;
    }
    if (!getTrack(g.track) || normalizeAddress(g.lobby) !== g.lobby) return null;
    this.opened = true;
    this.lobby = new RoomLobby({
      lobbyId: g.lobby,
      trackId: canonicalTrackId(g.track),
      maxSeats: this.roomCfg.maxKarts,
      banned: this.banned,
      now: Date.now(),
    });
    await this.lobby.autoSeat(g.lobby, creator);
    const room = this.roomFor(this.lobby);
    if (!room) {
      this.closed = true;
      return null;
    }
    if (g.items !== undefined) room.chooseItems(creator, g.items);
    if (g.leverage !== undefined) room.chooseLeverage(creator, g.leverage);
    // The creator connects to this room a moment from now; a game they never reach closes.
    setTimeout(() => {
      if (!this.everJoined && this.room === room) {
        log.info('host never arrived', { lobby: g.lobby });
        room.abort('host never arrived');
      }
    }, HOST_ARRIVAL_MS);
    // Changes are reported as the room sends its lobby message (reportSoon); this catches the rest and keeps the
    // directory's heartbeat.
    this.reporter = setInterval(() => {
      this.closeIfLonely();
      this.reportNow();
    }, 1_000);
    await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
    return this.stamp();
  }

  /**
   * RPC from the lobby directory: this wallet took a seat in another game (or created one), so it gives up its seat
   * here if this game is still waiting. Returns this game as the list should now show it.
   */
  async unseatWallet(address: string): Promise<GameReport> {
    const room = this.room,
      lobby = this.lobby;
    if (!room || !lobby || room.phase !== 'waiting') return this.stamp();
    let a: string;
    try {
      a = normalizeAddress(address);
    } catch {
      return this.stamp();
    }
    for (const c of this.conns)
      if (c.address === a && c.joined) {
        room.detach(a, c);
        c.joined = false;
        c.send({ t: 'error', code: 'lobby_unavailable', msg: 'you joined another game' });
      }
    if (room.seated.includes(a)) {
      // A seat held for someone who has not connected (the creator on their way): drop it here.
      await lobby.unseat(lobby.lobbyId, a);
      room.seated = room.seated.filter((x) => x !== a);
      if (room.seated.length === 0 && this.room === room) room.abort('everyone left');
    }
    return this.stamp();
  }
  /** Since when this waiting game has had too few people for its countdown (null: it has enough, or is not waiting). */
  private lonelySince: number | null = null;
  /** Close a waiting game nobody else has joined for LONE_WAIT_MS. */
  private closeIfLonely() {
    const room = this.room;
    if (!room || room.phase !== 'waiting' || room.lockAtMs !== null) {
      this.lonelySince = null;
      return;
    }
    const now = Date.now();
    this.lonelySince ??= now;
    if (now - this.lonelySince < LONE_WAIT_MS) return;
    log.info('game closed: nobody joined', { lobby: room.lobbyId, waitedMs: now - this.lonelySince });
    this.lonelySince = null;
    room.abort('nobody else joined');
  }
  /** The game as of now, numbered, and remembered as the last thing the directory was told. */
  private stamp(): GameReport {
    const summary = this.summary();
    this.lastReport = JSON.stringify(summary);
    this.lastReportAt = Date.now();
    return { summary, seq: ++this.reportSeq };
  }

  /** This game as the directory lists it; null once it has started, finished or closed. */
  private summary(): LobbySummary | null {
    const room = this.room,
      lobby = this.lobby;
    if (!room || !lobby || this.closed || room.phase !== 'waiting' || room.seated.length === 0) return null;
    return {
      lobby: lobby.lobbyId,
      tier: 0,
      track: room.trackId,
      seated: room.seated.length,
      max: this.roomCfg.maxKarts,
      state: room.phase,
      lockAt: room.lockAtMs,
      items: room.items,
      leverage: room.leverage,
      players: room.queue(),
      ...(room.host ? { host: room.host } : {}),
    };
  }
  private reportPending = false;
  private reportSoon() {
    if (!this.opened || this.reportPending) return;
    this.reportPending = true;
    queueMicrotask(() => {
      this.reportPending = false;
      this.reportNow();
    });
  }
  /** Tell the directory about the queue when it changed, and every few seconds while waiting. */
  private reportNow() {
    if (!this.opened) return;
    const s = this.summary(),
      body = JSON.stringify(s),
      now = Date.now();
    if (body === this.lastReport && (s === null || now - this.lastReportAt < HEARTBEAT_MS)) return;
    const r = this.stamp();
    void this.directory()
      .report(this.lobby!.lobbyId, r)
      .catch((e) => {
        log.warn('report to directory failed', { error: (e as Error).message });
        this.lastReport = '';
      });
    // Started or closed: the directory has dropped the game; nothing more to report.
    if (s === null && this.reporter) {
      clearInterval(this.reporter);
      this.reporter = null;
    }
  }
  /** Keeps the object in memory while its game is open or racing (see KEEPALIVE_MS). */
  async alarm() {
    if (this.room) {
      await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
      return;
    }
  }

  /** The name a wallet races under, through the name filter. Any wallet may race under any allowed name. */
  private async nameOf(_address: string, raw: string | undefined): Promise<string | undefined> {
    return displayName(raw, { owner: false });
  }
  /**  every perk set is available to every wallet, no badge or holder check. */
  private async awardsFor(_address: string): Promise<ReadonlySet<string>> {
    return new Set(PERK_LIST.map((s) => s.award));
  }

  // ---------------------------------------------------------------- race log
  /** The race log, kept in this object's SQLite storage in chunks (the Node server appends to a file). */
  private openLog(file: string): RaceLogSink {
    const sql = this.ctx.storage.sql;
    let buf: string[] = [],
      chunk = 0;
    const flush = () => {
      if (!buf.length) return;
      sql.exec('INSERT OR REPLACE INTO race_log(file,chunk,body) VALUES(?,?,?)', file, chunk++, buf.join('\n') + '\n');
      buf = [];
    };
    return {
      write(line) {
        buf.push(JSON.stringify(line));
        if (buf.length >= LOG_CHUNK_LINES) flush();
      },
      close() {
        flush();
      },
    };
  }
  private raceLogText(): string {
    return this.ctx.storage.sql
      .exec('SELECT body FROM race_log ORDER BY file,chunk')
      .toArray()
      .map((r) => r.body as string)
      .join('');
  }
  private raceLogResponse(): Response {
    const text = this.raceLogText();
    if (!text) return new Response('no race log yet', { status: 404 });
    return new Response(text, { headers: { 'content-type': 'application/x-ndjson' } });
  }
  /**
   * Re-run the stored race log here and report whether it reaches the same winner, order, end tick and
   * final-state hash. The sim's math is exact (shared/sim/exactMath.ts), so the same log replays to the
   * same hash in Node too (server: `npm run replay`); this endpoint is the check from inside Cloudflare.
   */
  private replayResponse(): Response {
    const text = this.raceLogText();
    if (!text) return new Response('no race log yet', { status: 404 });
    const lines = text
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as LogLine);
    if (!lines.some((l) => l.type === 'end')) return new Response('race not finished', { status: 409 });
    const r = replay(lines);
    return Response.json({
      ok: r.ok,
      mismatches: r.mismatches,
      winner: r.outcome.winner,
      order: r.outcome.order,
      endTick: r.outcome.endTick,
      stateHash: r.stateHash,
    });
  }
}
