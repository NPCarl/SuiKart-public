// Multiplayer race client: talks to the authoritative race server.
//
// - Own kart: client-side prediction. Every local tick we send the input
//   (with a sequence number) and remember it. When a snapshot arrives we
//   rebuild the race from it, drop inputs the server has acknowledged, and
//   re-simulate the still-unacknowledged ones on top (reconciliation).
//   Reconciliation runs once per local tick or frame, against the newest
//   snapshot only: doing it for every snapshot as it arrived froze a slow
//   device (each one re-simulated up to 120 ticks, 20 times a second, so the
//   page fell further behind the slower it got).
// - Other karts: drawn from the same prediction as the player's own kart, each with its corrections eased out.
//   Entity interpolation ~100 ms in the past between the two snapshots that bracket the render tick is only the
//   fallback before there is a prediction.
//
// rivals where the prediction has them, but until then they were drawn interpolated in the past, a median 2.7 m and
// up to 11 m behind that place in a Coral City race at 80 ms. Karts drove through the rival they could see and were
// bumped by one they could not. Drawing rivals from the prediction puts every kart, item and hazard on one clock.
//
// - A replay plays the CPU drivers' inputs back from the tick it predicted first (stepRace's cpuTape) instead of
//   working them out again: thinking is most of a tick, and every snapshot replays ten to twenty ticks.
// - A correction to the player's own kart is eased out over a few frames instead of jumping (renderKarts).
// - The rivals' clock is smoothed over many snapshots, so a late or early packet does not make them jerk.
//
// Two kinds of race server (2026-11-23):
// - The Node server: one socket for everything (sign-in, the list, create, join, the race, race again).
// - The Cloudflare race server, whose URL ends in /lobby: that socket goes to the lobby directory (sign-in, the
//   list, create). Each game is its own object with its own socket, /room/<lobby id>, opened here when a game is
//   created or joined; it resumes with the directory's session token. Join, go, leave, inputs and pings go to the
//   room's socket. The screens see one client either way.
//
// No DOM or three.js here: uses only the standard WebSocket API, so it also
// runs under Node 22 (the server tests drive bot players with it).
import type { RaceClass } from '../../shared/sim/leverage.ts';
import {
  stepRace,
  NEUTRAL_INPUTS,
  TICK_RATE,
  type Inputs,
  type RaceState,
  type KartState,
} from '../../shared/sim/index.ts';
import type { RaceEvent, RaceEventType } from '../../shared/sim/race.ts';

/**
 * Online sounds and effects (2026-11-24). The player's own kart is heard from the prediction, at once, for what the
 * player does; what other karts do to it (an item catching it, a shield popping, a bump, a drop landing) is heard
 * from the server's events, which also carry every rival's events and the race-wide ones (a Pump step, the Yeti).
 */
const DONE_TO_YOU: ReadonlySet<RaceEventType> = new Set<RaceEventType>(['itemHit', 'shieldPop', 'bump', 'dropLand']);
/** Server events wait for the rivals' interpolated karts to reach them, but never longer than this (ms). */
const EVENT_HOLD_MS = 400;
/** Share of the eased-out correction left after each tick (about 90 ms to halve), and the largest one eased (m). */
const EASE_KEEP = 0.88,
  EASE_MAX_M = 4;
/** The rivals' clock never runs more than this many ticks past the newest snapshot (a stall stops them in place). */
const RIVAL_AHEAD_MAX = 12;
import {
  PROTOCOL_VERSION,
  seatFieldsOk,
  inputsToBits,
  raceFromSnapshot,
  unpackEvents,
  type ServerMsg,
  type CommentaryMsg,
  type VoteStateMsg,
  type StartMsg,
  type SnapshotMsg,
  type ResultMsg,
  type BadgeMsg,
  type LobbyMsg,
  type ClientMsg,
  type LobbySummary,
} from '../../shared/net/protocol.ts';
import { requireTrack } from '../../shared/net/trackRegistry.ts';

export type WalletSigner = {
  address: string;
  /** Sign the exact challenge text as a Sui personal message; return the serialized signature (base64). */
  signPersonalMessage(message: string): Promise<string>;
  /** Sign pre-built sponsored transaction bytes without executing. Optional: unsupported wallets omit it. */
  signTransaction?: (input: { transactionBytes: string }) => Promise<{ bytes: string; signature: string }>;
};

export type NetClientOptions = {
  url: string;
  /** Lobby to join right after sign-in. Leave out to sign in first and call join() later (lobby list). */
  lobby?: string;
  /** Session token from an earlier client: resumes without asking the wallet to sign again. */
  token?: string;
  kart?: string;
  /** Lobby opener only: ask for an items race (true) or a no-items race (false). Ignored from anyone else. */
  items?: boolean;
  /** online mode: instead of joining a lobby, open a new game on this track right after sign-in. */
  create?: string;
  /** Display name shown to the other players (the server runs the name filter on it). */
  name?: string;
  /** Title id and flag shown next to the name, and the profile picture reference (PlayerCard). */
  title?: string;
  flag?: string;
  pic?: string;
  /** Driver head and name mark (initial-release badges are checked by the server), and the Test Checklist's seat info. */
  head?: string;
  mark?: string;
  pad?: boolean;
  dev?: 'computer' | 'phone' | 'tablet';
  /** The nameplate tag (up to three letters or digits; Reg reads it out). */
  tag?: string;
  /** The player's online races so far and online win streak (for Reg). */
  races?: number;
  streak?: number;
  /** The player's horn: the others hear it in online races. */
  horn?: string;
  signer: WalletSigner;
  /** Interpolation delay for remote karts. */
  interpDelayMs?: number;
  /** Max unacked inputs kept for re-simulation (older are dropped). */
  maxPending?: number;
  now?: () => number;
  log?: (msg: string) => void;
};

/**
 * What a player brings to a seat: kart, items choice (host), name, the title id and flag shown with the name,
 * and the profile picture (`gen`, `p:<preset id>` or `nft:<object id>`; the server checks an NFT before others see it).
 */
export type SeatOptions = {
  kart?: string;
  items?: boolean;
  name?: string;
  title?: string;
  flag?: string;
  pic?: string;
  head?: string;
  mark?: string;
  tag?: string;
  races?: number;
  streak?: number;
  horn?: string;
  pad?: boolean;
  dev?: 'computer' | 'phone' | 'tablet';
};
export type NetStatus =
  'connecting' | 'authenticating' | 'joined' | 'countdown' | 'racing' | 'finished' | 'closed' | 'error';

type Snap = { msg: SnapshotMsg; recvAt: number };

export class NetClient {
  status: NetStatus = 'connecting';
  lastError: string | null = null;
  address: string | null = null;
  start: StartMsg | null = null;
  lobby: LobbyMsg | null = null;
  result: ResultMsg | null = null;
  badge: BadgeMsg | null = null;
  /** Local time (opts.now) when the current race's start message arrived; the countdown runs from here. */
  startAt: number | null = null;
  /** Latest open-lobby list (online mode), from listLobbies(). */
  lobbies: LobbySummary[] | null = null;
  onLobbies?: (list: LobbySummary[]) => void;
  /** Predicted race (own kart authoritative-reconciled + predicted). Reading it folds in the newest snapshot first. */
  get predicted(): RaceState | null {
    this.reconcile();
    return this.predictedRace;
  }
  private predictedRace: RaceState | null = null;
  /** The newest snapshot not yet folded into the prediction. */
  private unreconciled: SnapshotMsg | null = null;
  readonly dnf = new Set<number>();
  /** The finish cutoff's tick (CutoffMsg): the last one still racing must be over the line by then. */
  cutoff: number | null = null;
  /** The idle warning (IdleMsg): the tick the player is taken out at, until they press something. */
  idleAt: number | null = null;
  /** Taken out of the race by the server (KickedMsg) for not driving. */
  kicked: 'idle' | null = null;
  /** Count of corrections where the server state differed from our prediction. */
  corrections = 0;
  onResult: ((r: ResultMsg) => void) | null = null;
  onBadge: ((b: BadgeMsg) => void) | null = null;
  onStart: ((s: StartMsg) => void) | null = null;
  onMessage: ((m: ServerMsg) => void) | null = null;
  /** Reg Ledger, the race commentator (shared/commentary): a line to play. */
  onCommentary: ((m: CommentaryMsg) => void) | null = null;
  /** The session's vote after a race (VoteStateMsg), and when it arrived (performance.now()). */
  vote: VoteStateMsg | null = null;
  voteAt = 0;
  onVote: ((m: VoteStateMsg) => void) | null = null;
  /** Someone else in the race honked: their kart and horn. */
  onHorn: ((kart: number, horn: string) => void) | null = null;
  private ws: WebSocket | null = null;
  private token: string | null = null;
  /** Cloudflare race server: the URL is the lobby directory, and each game has its own socket. */
  private readonly split: boolean;
  private roomWs: WebSocket | null = null;
  private roomLobby: string | null = null;
  private roomAuthed = false;
  /** Directory messages waiting for the directory socket to come back and sign in again. */
  private queued: ClientMsg[] = [];
  private seq = 0;
  private localTick = 0;
  private pending: { seq: number; inputs: Inputs; cpu: Inputs[] }[] = [];
  /** How far each drawn kart is from the predicted one (eases to 0), by server index: a correction is not a jump. */
  private eases: Ease[] = [];
  /** Server tick minus local time in ticks, smoothed over the snapshots (null until the race's first one). */
  private clockOffset: number | null = null;
  private snaps: Snap[] = [];
  /** Events not yet handed to the game (drainEvents), in server kart indices. */
  private ownEvents: RaceEvent[] = [];
  private serverEvents: { k: number; at: number; ev: RaceEvent[] }[] = [];
  private readonly opts: Required<
    Omit<
      NetClientOptions,
      | 'kart'
      | 'log'
      | 'items'
      | 'lobby'
      | 'token'
      | 'create'
      | 'name'
      | 'title'
      | 'flag'
      | 'pic'
      | 'head'
      | 'mark'
      | 'tag'
      | 'races'
      | 'streak'
      | 'horn'
      | 'pad'
      | 'dev'
    >
  > & {
    tag?: string;
    races?: number;
    streak?: number;
    horn?: string;
    kart?: string;
    items?: boolean;
    lobby?: string;
    create?: string;
    name?: string;
    title?: string;
    flag?: string;
    pic?: string;
    head?: string;
    mark?: string;
    pad?: boolean;
    dev?: 'computer' | 'phone' | 'tablet';
    log: (m: string) => void;
  };
  /** Round-trip time to the server (ms), from ping(); null until the first pong. */
  rtt: number | null = null;
  private authed = false;
  private leftLobby: string | null = null;
  private closedByUser = false;

  /** The class of the game being created (Leverage or Pump); absent = 20x. */
  private createLeverage: RaceClass | undefined;
  constructor(opts: NetClientOptions) {
    this.opts = { interpDelayMs: 100, maxPending: 120, now: () => performance.now(), log: () => {}, ...opts };
    if (opts.token) this.token = opts.token;
    this.split = /\/lobby\/?$/.test(opts.url);
  }
  /** Session token (reuse it for the next race's client so the wallet is asked only once). */
  get sessionToken() {
    return this.token;
  }
  /** The wallet this client signed in with (badge claims mint with it). */
  get walletSigner() {
    return this.opts.signer;
  }
  get signedIn() {
    return this.authed;
  }
  /** Join a lobby (after sign-in it is sent at once, otherwise as soon as sign-in completes). */
  join(lobby: string, opts: SeatOptions = {}) {
    this.opts.lobby = lobby;
    delete this.opts.create;
    this.leftLobby = null;
    this.seatOptions(opts);
    if (this.authed) this.sendJoin();
  }
  /** online mode: open a new game on a track and take its first seat (the host). The answer is a `lobby` message. */
  create(track: string, opts: SeatOptions = {}, leverage?: RaceClass) {
    this.opts.create = track;
    delete this.opts.lobby;
    this.createLeverage = leverage;
    this.seatOptions(opts);
    if (this.authed) this.sendJoin();
  }
  private seatOptions(o: SeatOptions) {
    if (o.kart) this.opts.kart = o.kart;
    if (o.items !== undefined) this.opts.items = o.items;
    else delete this.opts.items;
    if (o.name !== undefined) this.opts.name = o.name;
    // '' takes the title or flag off the other players' screens; leaving the field out keeps what was set.
    if (o.title !== undefined) {
      if (o.title) this.opts.title = o.title;
      else delete this.opts.title;
    }
    if (o.flag !== undefined) {
      if (o.flag) this.opts.flag = o.flag;
      else delete this.opts.flag;
    }
    if (o.pic !== undefined) {
      if (o.pic) this.opts.pic = o.pic;
      else delete this.opts.pic;
    }
    if (o.head !== undefined) {
      if (o.head) this.opts.head = o.head;
      else delete this.opts.head;
    }
    if (o.mark !== undefined) {
      if (o.mark) this.opts.mark = o.mark;
      else delete this.opts.mark;
    }
    if (o.tag !== undefined) {
      if (o.tag) this.opts.tag = o.tag;
      else delete this.opts.tag;
    }
    if (o.races !== undefined) this.opts.races = o.races;
    if (o.streak !== undefined) this.opts.streak = o.streak;
    if (o.horn !== undefined) {
      if (o.horn) this.opts.horn = o.horn;
      else delete this.opts.horn;
    }
    if (o.pad !== undefined) this.opts.pad = o.pad;
    if (o.dev !== undefined) this.opts.dev = o.dev;
  }
  /** Host only: start the race now (the server refuses unless enough players are in). */
  go() {
    this.send({ t: 'go' });
  }
  /**
   * Step out of the current game and keep the connection: give up a seat in a waiting game, or leave a
   * finished race behind, ready to create or join the next one.
   */
  leave() {
    this.send({ t: 'leave' });
    // Cloudflare: the game's own socket goes too (closing it also gives up a seat in a waiting game).
    if (this.split) this.closeRoom();
    // A lobby message already on its way from the game just left must not pull this client back into it.
    this.leftLobby = this.lobby?.lobby ?? this.opts.lobby ?? null;
    delete this.opts.lobby;
    delete this.opts.create;
    delete this.opts.items;
    this.start = null;
    this.lobby = null;
    this.result = null;
    this.badge = null;
    this.vote = null;
    this.predictedRace = null;
    this.unreconciled = null;
    this.startAt = null;
    this.lastError = null;
    this.pending = [];
    this.snaps = [];
    this.dnf.clear();
    this.cutoff = null;
    this.idleAt = null;
    this.kicked = null;
    this.ownEvents = [];
    this.serverEvents = [];
    this.resetSmoothing();
    if (this.authed) this.status = 'joined';
  }
  /** A vote for the session's next track (a track id, or 'random'). */
  castVote(track: string) {
    if (this.vote && !this.vote.pick && !this.vote.end) this.send({ t: 'vote', track });
  }
  /** The player honked during an online race: the others hear it (the server rate-limits it). */
  honk() {
    if (this.status === 'racing' || this.status === 'countdown') this.send({ t: 'hn' });
  }
  /** This game has `track` loaded and can race on it now (the room waits for everyone's before it starts a race). */
  ready(track: string) {
    if (this.lobby) this.send({ t: 'rdy', track });
  }
  /** Measure round-trip time; the answer updates `rtt`. */
  ping() {
    this.send({ t: 'ping', c: Math.round(this.opts.now()) });
  }
  private sendJoin() {
    const seat: SeatOptions = {
      ...(this.opts.kart ? { kart: this.opts.kart } : {}),
      ...(this.opts.items === undefined ? {} : { items: this.opts.items }),
      ...(this.opts.name ? { name: this.opts.name } : {}),
      ...(this.opts.title ? { title: this.opts.title } : {}),
      ...(this.opts.flag ? { flag: this.opts.flag } : {}),
      ...(this.opts.pic ? { pic: this.opts.pic } : {}),
      ...(this.opts.head ? { head: this.opts.head } : {}),
      ...(this.opts.mark ? { mark: this.opts.mark } : {}),
      ...(this.opts.tag ? { tag: this.opts.tag } : {}),
      ...(this.opts.races === undefined ? {} : { races: this.opts.races }),
      ...(this.opts.streak === undefined ? {} : { streak: this.opts.streak }),
      ...(this.opts.horn ? { horn: this.opts.horn } : {}),
      ...(this.opts.pad === undefined ? {} : { pad: this.opts.pad }),
      ...(this.opts.dev ? { dev: this.opts.dev } : {}),
    };
    // A stale cosmetic id must not invalidate the entire create/join request. Keep every valid field.
    if (!seatFieldsOk(seat)) {
      for (const key of Object.keys(seat) as (keyof SeatOptions)[]) {
        if (!seatFieldsOk({ [key]: seat[key] })) delete seat[key];
      }
    }
    // A game is created once: from then on this client is in it (see the `lobby` message below).
    if (this.opts.create) {
      const track = this.opts.create;
      delete this.opts.create;
      this.send({ t: 'create', track, ...seat, ...(this.createLeverage ? { leverage: this.createLeverage } : {}) });
      return;
    }
    if (!this.opts.lobby) return;
    if (this.split && (this.roomLobby !== this.opts.lobby || !this.roomAuthed)) {
      // The join is sent when the game's socket has signed in (see `authed`).
      if (this.roomLobby !== this.opts.lobby) this.openRoom(this.opts.lobby);
      return;
    }
    this.send({ t: 'join', lobby: this.opts.lobby, ...seat });
  }

  /** Cloudflare: open the socket of one game (`/room/<lobby id>`) and resume there with the session token. */
  private openRoom(lobby: string) {
    this.closeRoom();
    const ws = new WebSocket(this.opts.url.replace(/\/lobby\/?$/, '/room/' + lobby));
    this.roomWs = ws;
    this.roomLobby = lobby;
    this.roomAuthed = false;
    ws.onopen = () => {
      if (this.token) ws.send(JSON.stringify({ t: 'resume', token: this.token } satisfies ClientMsg));
      else this.lastError = 'auth_bad_token';
    };
    ws.onmessage = (ev) => {
      if (this.roomWs !== ws) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      void this.handle(m, true);
    };
    ws.onclose = () => {
      if (this.roomWs !== ws) return;
      this.roomWs = null;
      this.roomLobby = null;
      this.roomAuthed = false;
      if (this.status === 'countdown' || this.status === 'racing') this.status = 'error';
      else if (this.status !== 'finished' && this.opts.lobby && !this.lastError) this.lastError = 'room_closed';
    };
    ws.onerror = () => {};
  }
  private closeRoom() {
    const ws = this.roomWs;
    this.roomWs = null;
    this.roomLobby = null;
    this.roomAuthed = false;
    try {
      ws?.close();
    } catch {}
  }

  connect() {
    this.closedByUser = false;
    const ws = new WebSocket(this.opts.url);
    try {
      this.ws?.close();
    } catch {}
    this.ws = ws;
    this.status = 'connecting';
    ws.onopen = () => {
      if (this.token) this.send({ t: 'resume', token: this.token });
      else {
        this.status = 'authenticating';
        this.send({ t: 'hello', v: PROTOCOL_VERSION });
      }
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      void this.handle(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.authed = false;
      // Cloudflare: losing the directory (a redeploy, a network blip) does not end a game in progress; the directory
      // socket comes back by itself the next time it is needed (see send).
      if (this.split && !this.closedByUser && this.token && (this.roomWs || this.status === 'finished')) {
        this.ws = null;
        return;
      }
      if (this.status !== 'finished') this.status = this.closedByUser ? 'closed' : 'error';
    };
    ws.onerror = () => {};
  }
  /** Drop the socket (to test or after a network change); connect() again resumes via token. */
  disconnect() {
    this.closedByUser = true;
    this.closeRoom();
    this.ws?.close();
    this.ws = null;
  }
  get connected() {
    return this.ws?.readyState === 1 || this.roomWs?.readyState === 1;
  }
  get you() {
    return this.start?.you ?? -1;
  }

  private send(m: ClientMsg) {
    if (this.split) {
      // A game's messages go to its own socket; pings too while there is one (the waiting room shows the ping).
      // Horns and session votes belong to the game too.
      if (
        m.t === 'join' ||
        m.t === 'go' ||
        m.t === 'leave' ||
        m.t === 'i' ||
        m.t === 'hn' ||
        m.t === 'vote' ||
        m.t === 'rdy' ||
        (m.t === 'ping' && this.roomWs)
      ) {
        if (this.roomWs?.readyState === 1) this.roomWs.send(JSON.stringify(m));
        return;
      }
      if (!this.ws && !this.closedByUser && this.token) {
        // The directory socket dropped while a race was on: reconnect, resume, then send.
        if (m.t !== 'ping') this.queued.push(m);
        this.connect();
        return;
      }
    }
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  /** Ask the server for its open lobbies (online mode). The answer lands in `lobbies` / `onLobbies`. */
  listLobbies() {
    this.send({ t: 'lobbies' });
  }

  private async handle(m: ServerMsg, fromRoom = false) {
    this.onMessage?.(m);
    if (fromRoom && m.t === 'authed') {
      // The game's socket accepted the session token: take the seat.
      this.roomAuthed = true;
      if (this.opts.lobby && this.opts.lobby === this.roomLobby) this.sendJoin();
      return;
    }
    if (fromRoom && m.t === 'error' && m.code === 'auth_bad_token') {
      this.lastError = 'auth_bad_token';
      return;
    }
    switch (m.t) {
      case 'created':
        // Cloudflare: the directory opened the game and holds our seat; take it on the game's own socket.
        this.opts.lobby = m.lobby;
        this.leftLobby = null;
        this.openRoom(m.lobby);
        return;
      case 'challenge': {
        // The player may decline in their wallet (or the wallet may fail): say so instead of waiting for nothing.
        let sig: string;
        try {
          sig = await this.opts.signer.signPersonalMessage(m.message);
        } catch (e) {
          this.lastError = /reject|denied|cancel/i.test(String((e as Error)?.message ?? e))
            ? 'sign_cancelled'
            : 'sign_failed';
          return;
        }
        this.send({ t: 'auth', address: this.opts.signer.address, signature: sig });
        return;
      }
      case 'authed':
        this.address = m.address;
        if (m.token && m.exp) this.token = m.token;
        this.authed = true;
        if (this.status !== 'racing' && this.status !== 'countdown' && this.status !== 'finished')
          this.status = 'joined';
        if (this.queued.length) {
          const q = this.queued;
          this.queued = [];
          for (const x of q) this.send(x);
          return;
        }
        this.sendJoin();
        return;
      case 'error':
        this.lastError = m.code;
        this.opts.log('server error ' + m.code);
        if (m.code === 'auth_bad_token') {
          this.token = null;
          this.authed = false;
          this.status = 'authenticating';
          this.send({ t: 'hello', v: PROTOCOL_VERSION });
        }
        return;
      case 'lobby':
        if (m.lobby === this.leftLobby) return;
        this.lobby = m;
        if (!this.opts.lobby && m.state === 'waiting') this.opts.lobby = m.lobby;
        return;
      case 'start': {
        const fresh = !this.start || this.start.raceId !== m.raceId;
        this.start = m;
        // A session's next race arrives on the same connection: last race's result and vote are history.
        if (fresh) {
          this.result = null;
          this.badge = null;
          this.vote = null;
          this.dnf.clear();
          this.cutoff = null;
          this.idleAt = null;
          this.kicked = null;
          this.pending = [];
          this.snaps = [];
          this.ownEvents = [];
          this.serverEvents = [];
          this.predictedRace = null;
          this.unreconciled = null;
          this.resetSmoothing();
          this.status = 'countdown';
          this.startAt = this.opts.now();
          this.onStart?.(m);
        } else if (this.status === 'joined' && !this.result && !this.kicked) {
          // Back in the same race after a reconnect: the next snapshot says whether it is on (and inputs flow again).
          // Until now the client stayed 'joined' and never sent another input, so the kart sat still; with the idle
          // kick (2026-11-28) that is a DNF.
          this.status = 'countdown';
        }
        return;
      }
      case 's':
        this.onSnapshot(m);
        return;
      case 'dnf':
        this.dnf.add(m.kart);
        return;
      case 'cutoff':
        this.cutoff = m.k;
        return;
      case 'idle':
        this.idleAt = m.k;
        return;
      case 'kicked':
        // closes it too); the directory stays signed in, so Race again finds a game without signing in again.
        this.kicked = m.why;
        this.idleAt = null;
        if (this.start && this.start.you >= 0) this.dnf.add(this.start.you);
        if (fromRoom) {
          this.closeRoom();
          this.status = 'joined';
        }
        return;
      case 'cm':
        this.onCommentary?.(m);
        return;
      case 'hn':
        this.onHorn?.(m.k, m.h);
        return;
      case 'vote':
        this.vote = m;
        this.voteAt = this.opts.now();
        this.onVote?.(m);
        return;
      case 'result':
        this.result = m;
        this.status = 'finished';
        this.onResult?.(m);
        return;
      case 'trophy':
        if (
          !this.start ||
          m.offeredFor !== `${this.start.lobby}:${this.start.raceId}` ||
          m.trackId !== this.start.track
        )
          return;
        this.badge = m;
        this.onBadge?.(m);
        return;
      case 'pong':
        this.rtt = Math.max(0, this.opts.now() - m.c);
        return;
      case 'lobbies':
        this.lobbies = m.list;
        this.onLobbies?.(m.list);
        return;
    }
  }

  private resetSmoothing() {
    this.eases = [];
    this.clockOffset = null;
  }
  private onSnapshot(s: SnapshotMsg) {
    const start = this.start;
    if (!start) return;
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.k <= last.msg.k) return; // stale / duplicate
    const now = this.opts.now();
    this.snaps.push({ msg: s, recvAt: now });
    if (s.go === 1) {
      // The server's clock as seen here: each snapshot says "tick k, now". Packets arrive early and late, so follow
      // the average gently, but jump to a big change (a stall, a reconnect) rather than drift there for seconds.
      const sample = s.k - (now / 1000) * TICK_RATE;
      this.clockOffset =
        this.clockOffset === null || Math.abs(sample - this.clockOffset) > 30
          ? sample
          : this.clockOffset + (sample - this.clockOffset) * 0.06;
    }
    if (this.snaps.length > 32) this.snaps.shift();
    if (s.ev) {
      const you = start.you;
      const ev = unpackEvents(s.ev, start.kartIds.length).filter((e) => e.kart !== you || DONE_TO_YOU.has(e.type));
      if (ev.length) {
        this.serverEvents.push({ k: s.k, at: this.opts.now(), ev });
        if (this.serverEvents.length > 64) this.serverEvents.shift();
      }
    }
    if (s.go === 1 && this.status === 'countdown') this.status = 'racing';
    if (start.you >= 0) this.unreconciled = s;
  }
  /** Fold the newest snapshot into the prediction: rebuild from it and replay the inputs the server has not seen. */
  private reconcile() {
    const s = this.unreconciled,
      start = this.start;
    if (!s || !start) return;
    this.unreconciled = null;
    const ack = s.a[start.you] ?? -1;
    this.pending = this.pending.filter((p) => p.seq > ack);
    const old = this.predictedRace;
    const race = raceFromSnapshot(s, start, requireTrack(start.track));
    if (s.go === 1) for (const p of this.pending) stepRace(race, this.inputsFor(race, p.inputs), p.cpu);
    if (old)
      race.karts.forEach((after, i) => {
        const before = old.karts[i];
        if (!before) return;
        const dx = before.pos.x - after.pos.x,
          dy = before.pos.y - after.pos.y,
          dz = before.pos.z - after.pos.z;
        if (i === start.you && Math.hypot(dx, dz) > 0.05) this.corrections++;
        // Ease small corrections out; a big one (a respawn, a teleport back onto the road) is shown as it is.
        const e = (this.eases[i] ??= { x: 0, y: 0, z: 0, yaw: 0 });
        if (Math.hypot(e.x + dx, e.z + dz) < EASE_MAX_M) {
          e.x += dx;
          e.y += dy;
          e.z += dz;
          e.yaw = Math.atan2(Math.sin(e.yaw + before.yaw - after.yaw), Math.cos(e.yaw + before.yaw - after.yaw));
        } else this.eases[i] = { x: 0, y: 0, z: 0, yaw: 0 };
      });
    this.predictedRace = race;
  }

  /**
   * Inputs for one predicted tick: ours as given; other humans hold their last-seen steer with throttle, and keep
   * drifting while they have drift charge (letting go in the prediction fired a drift boost the server never saw).
   */
  private inputsFor(race: RaceState, own: Inputs): Record<number, Inputs> {
    const out: Record<number, Inputs> = {};
    race.karts.forEach((k, i) => {
      if (k.driver !== 'human') return;
      out[i] =
        i === this.you
          ? own
          : this.dnf.has(i)
            ? { ...NEUTRAL_INPUTS, brake: true }
            : { steer: k.steer, throttle: true, brake: false, drift: k.charge > 0 };
    });
    return out;
  }

  /**
   * Advance one local 60 Hz tick with this frame's input: send it and predict.
   * Call exactly TICK_RATE times per second (fixed-step accumulator).
   */
  tick(inputs: Inputs) {
    if (!this.start || this.status === 'finished') return;
    // Before this tick's input joins the unacknowledged ones (it is applied below, once).
    this.reconcile();
    this.localTick++;
    if (this.status !== 'racing') return; // inputs during countdown are ignored by the server
    for (const e of this.eases) {
      if (!e) continue;
      e.x *= EASE_KEEP;
      e.y *= EASE_KEEP;
      e.z *= EASE_KEEP;
      e.yaw *= EASE_KEEP;
    }
    const seq = ++this.seq;
    const st = Math.max(-1, Math.min(1, Number.isFinite(inputs.steer) ? inputs.steer : 0));
    // The item button only exists in an items race (an older server would reject the extra bit).
    const clean: Inputs = {
      steer: st === 0 ? 0 : st,
      throttle: !!inputs.throttle,
      brake: !!inputs.brake,
      drift: !!inputs.drift,
      ...(this.start.items && inputs.item ? { item: true } : {}),
    };
    this.send({ t: 'i', s: seq, c: this.localTick, st: clean.steer, b: inputsToBits(clean) });
    if (clean.steer !== 0 || inputsToBits(clean) !== 0) this.idleAt = null; // the server calls the kick off too
    const cpu: Inputs[] = [];
    this.pending.push({ seq, inputs: clean, cpu });
    if (this.pending.length > this.opts.maxPending) this.pending.shift();
    if (this.predictedRace && !this.predictedRace.finished) {
      const ev = stepRace(this.predictedRace, this.inputsFor(this.predictedRace, clean), cpu);
      // Only what the player's own kart did; the server tells us the rest (see DONE_TO_YOU).
      for (const e of ev) if (e.kart === this.you && !DONE_TO_YOU.has(e.type)) this.ownEvents.push(e);
      if (this.ownEvents.length > 256) this.ownEvents.splice(0, this.ownEvents.length - 256);
    }
  }

  /**
   * The race events to play now, in the server's kart indices: the player's own from the prediction, and the
   * server's as they come (the karts are drawn from the prediction, already past them), or, while the rivals are
   * interpolated, once they have caught up with them.
   */
  drainEvents(): RaceEvent[] {
    const out = this.ownEvents;
    this.ownEvents = [];
    if (this.serverEvents.length && this.snaps.length) {
      const now = this.opts.now();
      const renderTick = this.predictedRace ? Infinity : this.rivalTick(now);
      while (
        this.serverEvents.length &&
        (this.serverEvents[0].k <= renderTick || now - this.serverEvents[0].at > EVENT_HOLD_MS)
      )
        out.push(...this.serverEvents.shift()!.ev);
    }
    return out;
  }

  /** Seconds until server tick `k` by the server's clock as seen here (null until the race's clock is known). */
  secondsTo(k: number): number | null {
    if (this.clockOffset === null) return null;
    return (k - ((this.opts.now() / 1000) * TICK_RATE + this.clockOffset)) / TICK_RATE;
  }

  /** The server tick the rivals are drawn at: its smoothed clock, `interpDelayMs` in the past. */
  private rivalTick(now: number): number {
    const latest = this.snaps[this.snaps.length - 1];
    if (!latest.msg.go || this.clockOffset === null) return latest.msg.k;
    const est = Math.min((now / 1000) * TICK_RATE + this.clockOffset, latest.msg.k + RIVAL_AHEAD_MAX);
    return est - (this.opts.interpDelayMs / 1000) * TICK_RATE;
  }

  /** Latest authoritative snapshot (no prediction). */
  latestSnapshot(): SnapshotMsg | null {
    return this.snaps[this.snaps.length - 1]?.msg ?? null;
  }

  /**
   * Kart states to render: every kart from the prediction, with its eased-out correction, so a rival is drawn where
   * the player's kart can bump it. Before the first prediction, the rivals are interpolated `interpDelayMs` in the past.
   */
  renderKarts(): KartState[] | null {
    const start = this.start,
      latest = this.snaps[this.snaps.length - 1];
    if (!start || !latest) return null;
    const predicted = start.you >= 0 ? this.predicted : null;
    if (predicted)
      return predicted.karts.map((k, i) => {
        const e = this.eases[i];
        return e && (e.x || e.y || e.z || e.yaw)
          ? { ...k, pos: { x: k.pos.x + e.x, y: k.pos.y + e.y, z: k.pos.z + e.z }, yaw: k.yaw + e.yaw }
          : k;
      });
    return this.interpolatedKarts(start, latest);
  }

  /** Every kart interpolated `interpDelayMs` in the past, between the two snapshots that bracket the render tick. */
  private interpolatedKarts(start: StartMsg, latest: Snap): KartState[] {
    const track = requireTrack(start.track);
    const renderTick = this.rivalTick(this.opts.now());
    let a = this.snaps[0],
      b = latest;
    for (let i = this.snaps.length - 1; i > 0; i--) {
      if (this.snaps[i - 1].msg.k <= renderTick) {
        a = this.snaps[i - 1];
        b = this.snaps[i];
        break;
      }
    }
    const ra = raceFromSnapshot(a.msg, start, track),
      rb = raceFromSnapshot(b.msg, start, track);
    const span = b.msg.k - a.msg.k;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTick - a.msg.k) / span)) : 1;
    return rb.karts.map((kb, i) => {
      const ka = ra.karts[i];
      return {
        ...kb,
        pos: { x: lerp(ka.pos.x, kb.pos.x, t), y: lerp(ka.pos.y, kb.pos.y, t), z: lerp(ka.pos.z, kb.pos.z, t) },
        yaw: lerpAngle(ka.yaw, kb.yaw, t),
      };
    });
  }
}

type Ease = { x: number; y: number; z: number; yaw: number };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
