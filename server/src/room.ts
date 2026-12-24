// One race room per lobby.
//
// waiting  -> seated players connect; once >=2 are connected a fill countdown
//             starts (or we lock at once when all 6 seats are filled and
//             connected). The host (first seat) may also start it early, and a
//             player who disconnects gives up the seat.
// locking  -> lock the lobby locally; race_id is recorded for the race.
// countdown-> start message sent, sim frozen for countdownMs.
// racing   -> fixed 60 Hz sim; inputs consumed one per tick per player.
// finished -> outcome decided, result broadcast.
// aborted  -> lobby left Open state without us, expired, or lock failed hard.
import crypto from 'node:crypto';
import path from 'node:path';
import {
  KART_IDS,
  ALL_KART_IDS,
  NEUTRAL_INPUTS,
  serializeRace,
  type Inputs,
  type DriverKind,
} from '../../shared/sim/index.ts';
import {
  bitsToInputs,
  inputsToBits,
  packKart,
  packItemState,
  packEvents,
  HORN_ID,
  VOTE_TRACKS,
  SESSION_POINTS,
  type ServerMsg,
  type StartMsg,
  type RoomPhase,
  type InputMsg,
  type LobbyPlayer,
  type PlayerCard,
} from '../../shared/net/protocol.ts';
import { requireTrack } from '../../shared/net/trackRegistry.ts';
import { classPace, DEFAULT_LEVERAGE, type RaceClass } from '../../shared/sim/leverage.ts';
/** What the start message says about the pace (nothing for 20x, so older clients see no change). */
function startPace(cls: RaceClass | undefined): { pace?: number; paceSteps?: number[] } {
  if (!cls || cls === DEFAULT_LEVERAGE) return {};
  const p = classPace(cls);
  return p.paceSteps ? { paceSteps: [...p.paceSteps] } : { pace: p.pace! };
}
import { LOBBY_STATUS, type ChainClient, type LobbyInfo } from './chain/types.ts';
import type { RoomConfig } from './config.ts';
import { RaceEngine, type RaceSetup, type RaceOutcome } from './raceEngine.ts';
import { RaceLogWriter, stateHash, itemLogLines, type RaceLogSink } from './raceLog.ts';
import { createFieldLaps, trackFieldLaps, type FieldLaps } from '../../shared/sim/laps.ts';
import type { Settlement, SignedResult } from './settlement.ts';
import type { BadgeClaim } from './badge.ts';
import { log } from './log.ts';
import { allowedCard, cardNeedsAwards } from '../../shared/progression/perks.ts';
import { Director, type Cue, type KartFacts } from '../../shared/commentary/director.ts';
import type { LedgerFacts } from '../../shared/progression/regStore.ts';
import type { NftVerifier } from '../../shared/net/nftCheck.ts';
import { moodOfDay } from '../../shared/commentary/mood.ts';
import { wearsSnorkel } from '../../shared/commentary/names.ts';
import { voicesOf } from '../../shared/commentary/regNames.ts';
import { Host, type HostRacer } from '../../shared/commentary/host.ts';
import { checkPlate } from '../../shared/net/nameRules.ts';

export interface PlayerConn {
  readonly id: number;
  send(msg: ServerMsg): void;
  close(code: number, reason: string): void;
}

type Player = {
  address: string;
  /** Display name, already through the name filter (absent: show the short address). */
  name?: string;
  /** Title id and flag shown next to the name (see PlayerCard). */
  title?: string;
  flag?: string;
  /** Nameplate tag (checked with checkPlate; Reg reads it out). */
  tag?: string;
  /** From the player's own record, for Reg: online races before this one, and their online win streak. */
  races?: number;
  streak?: number;
  /** Their horn (others hear it in the race), and when they last honked (one honk a second and a half at most). */
  horn?: string;
  honkAt?: number;
  /** The track their game has loaded (they can race on it at once). */
  ready?: string;
  /** Reg's clips of this player's name: the key, the voices there are, and the name they are for. */
  nk?: string;
  nv?: string;
  nkFor?: string;
  /** The picture shown to the others (see PlayerCard): an NFT only once it is checked, with its picture `img`. */
  pic?: string;
  pictureRequest?: symbol;
  img?: string;
  /** The checked NFT's Move type: which collection the picture is from (a Snorkel Explorer: names.ts, wearsSnorkel). */
  nftType?: string;
  /** Driver head and name mark (see PlayerCard); a initial-release badge's only once the ledger confirms the badge. */
  head?: string;
  mark?: string;
  /** The card whose badge check is in flight (a newer card makes an older answer moot). */
  perkAsk?: string;
  conn: PlayerConn | null;
  kartChoice: string;
  kart: number;
  queue: InputMsg[];
  lastSeq: number;
  /** Seq of the input applied on the most recent tick (-1 = none yet). */
  appliedSeq: number;
  lastInput: Inputs;
  idleTicks: number;
  /** Racing ticks in a row with nothing pressed (no input arriving counts too): the idle kick's clock. */
  stillTicks: number;
  /** Effective input key on the previous tick, so holding one button does not count as activity. */
  lastIdleKey?: string;
  /** Has been warned about being idle since they last pressed something. */
  idleWarned: boolean;
  /** Ticks in a row this player's queue has held more than INPUT_BACKLOG inputs. */
  backlogTicks: number;
  logged: { st: number; b: number } | null;
  graceTimer: NodeJS.Timeout | null;
  dnfPending: boolean;
  /** Sent at least one input that steers or presses something during the race (a parked kart does not count). */
  drove: boolean;
};

/**
 * A finished race as the ledger records it (RoomDeps.onFinished). Every kart, CPUs too, in finishing
 * order; humans carry their wallet. Times are in ticks (60 a second).
 */
export type FinishedRace = {
  lobby: string;
  raceId: string;
  trackId: string;
  leverage: RaceClass;
  items: boolean;
  laps: number;
  startedAt: number;
  endedAt: number;
  endTick: number;
  reason: RaceOutcome['reason'];
  karts: {
    kart: number;
    kartId: string;
    driver: DriverKind;
    address?: string;
    name?: string;
    /** A human who opened this game (online mode: the first seat). */
    host?: boolean;
    /** Seat info the client sent (the server's Test Checklist), filled in by the room's owner. */
    device?: string;
    pad?: boolean;
    place: number;
    finished: boolean;
    dnf: boolean;
    drove: boolean;
    finishTick: number | null;
    laps: number[];
    bestLap: number | null;
    /** The checked Snorkel Explorer picture this human raced in (read from the chain; the Reef Records billboard). */
    snorkelImg?: string;
  }[];
};

export type RoomDeps = {
  chain: ChainClient;
  settlement: Settlement;
  cfg: RoomConfig;
  logDir: string;
  now?: () => number;
  /** Badge attestation signer (podium claims in online mode). Absent: no claims. */
  /** Badge claim signer. The Node server's is synchronous; the live worker's goes through a Durable Object. */
  badge?: {
    signClaim(
      raceId: string,
      recipient: string,
      trackId: string,
      position: number,
      stateHashHex: string,
    ): BadgeClaim | null | Promise<BadgeClaim | null>;
  };
  onClosed?: (room: Room) => void;
  /** Override seed (tests only). */
  seed?: number;
  /** Where the race log goes. Default: a file under `logDir` (the Node server). `file` is the log's name. */
  openLog?: (file: string) => RaceLogSink;
  /**
   * Check an NFT picture: does this wallet hold this object (an approved collection, not listed for sale)?
   * Resolves the picture address read from the chain, or null. Absent: NFT pictures are never shown.
   */
  verifyNft?: NftVerifier;
  /** Told once when a race ends normally (not when it is aborted): who finished where, with lap times. */
  onFinished?: (race: FinishedRace) => void;
  /**
   * The initial-release badges a wallet holds (shared/progression/perks.ts). A badge's title, head or name mark is shown to the
   * others only once this confirms the badge. Absent: such a card is never shown (other titles still are).
   */
  awardsFor?: (address: string) => Promise<ReadonlySet<string>>;
  /**
   * Reg Ledger's memory. `name`: his clips of a
   * display name (asking the name box for it when it is new). `heard`: the lines these wallets have heard lately.
   * `said`: what he said in a race, for those wallets. Absent: no names, nothing remembered.
   */
  reg?: {
    name(name: string): Promise<{ key: string; nv: string } | null>;
    heard(addresses: string[]): Promise<string[]>;
    said(addresses: string[], ids: string[]): void;
    settings?(): Promise<{ off: boolean; mood?: 'larrikin' | 'knackered' | 'nerd' }>;
    /** What the ledger says about these wallets, for a race on this track (shared/progression/regStore.ts, regFacts). */
    facts?(addresses: string[], trackId: string): Promise<Record<string, LedgerFacts>>;
    /** Last night's fresh lines that fit these wallets and this track (shared/progression/regDaily.ts, dailyFor). */
    daily?(
      addresses: string[],
      trackId: string,
    ): Promise<{ id: string; voice: 'calm' | 'hype' | 'hungover'; subject?: string }[]>;
  };
};
/** One honk a player every this long (ms) at most. */
const HONK_EVERY_MS = 1500;
/**
 * Sessions: the vote runs this long (ms) by default; Reg's recap and call to vote come this long after the results
 * (after his winner call); a decided vote waits this long before the next race (longer for a tie: the wheel spins);
 * a vote everyone has cast closes early, but not before this long; a session ends after this many races.
 */
const READY_FIRST_MS = 12_000,
  READY_NEXT_MS = 25_000;
const VOTE_MS = 20_000,
  VOTE_TALK_MS = 3500,
  PICK_MS = 3000,
  ROULETTE_MS = 5000,
  VOTE_MIN_MS = 5000,
  SESSION_MAX = 12;
const IDLE_KICK_TICKS = 30 * 60,
  IDLE_WARN_TICKS = 20 * 60,
  FINISH_CUTOFF_TICKS = 60 * 60;
/** The lobby show: Reg's hello this long (ms) after someone sits down. */
const HELLO_DELAY_MS = 1200;
/** How long the race start waits for Reg's memory at most (ms): a slow database never holds a race up. */
const REG_WAIT_MS = 700;

export class Room {
  readonly lobbyId: string;
  phase: RoomPhase = 'waiting';
  readonly players = new Map<string, Player>();
  seated: string[] = [];
  raceId = 0n;
  engine: RaceEngine | null = null;
  outcome: RaceOutcome | null = null;
  signed: SignedResult | null = null;
  logFile: string | null = null;
  private lockAt: number | null = null;
  /** When the fill countdown ends (for the lobby list), or null while waiting for players. */
  get lockAtMs() {
    return this.lockAt;
  }
  private lobbyCreatedAt = 0;
  private timers = new Set<NodeJS.Timeout>();
  private logWriter: RaceLogSink | null = null;
  private t0 = 0;
  private start: StartMsg | null = null;
  /** The finish cutoff has been announced (CutoffMsg) for this race. */
  private cutoffSent = false;
  /** Reg Ledger, the commentator (cfg.commentary): picks his lines as the race runs. */
  private director: Director | null = null;
  /** Lines this lobby has heard lately (deps.reg), and what he has said this race. */
  private regAvoid: string[] = [];
  private regSaid: string[] = [];
  private regOff = false;
  private regMood: 'larrikin' | 'knackered' | 'nerd' | undefined;
  /** What the ledger says about each seated wallet (deps.reg.facts). */
  private regFacts: Record<string, LedgerFacts> = {};
  private regDaily: { id: string; voice: 'calm' | 'hype' | 'hungover'; subject?: string }[] = [];
  /** Reg hosting the lobby and the session (the lobby show, the grid, the vote). Made the first time he speaks. */
  private mc: Host | null = null;
  private settingsAsked = false;
  private firstSeatAt = 0;
  /** The session: this race's number in the room, running points by wallet, the vote, his sign-off held until it ends. */
  private sessionRace = 1;
  private readonly points = new Map<string, number>();
  private vote: {
    startedAt: number;
    endsAt: number;
    votes: Map<string, string>;
    options: string[];
    done: boolean;
    pick?: string;
    tie?: string[];
    end?: boolean;
  } | null = null;
  private heldBye: Cue | null = null;
  /** Lap times of every kart, for onFinished. */
  private fieldLaps: FieldLaps | null = null;
  private startedAt = 0;
  private readonly now: () => number;
  settleDone: Promise<string | null> | null = null;

  private readonly deps: RoomDeps;
  /** Fixed when the lobby opened (online mode: its creator's choice); never changes for this room. */
  /** The lobby's track (online mode: its creator's choice); in a session, the track the vote picked for the next race. */
  trackId: string;
  readonly tier: number;
  /**
   * Items race or no-items race. Starts as the server's default; the lobby's opener may change it while
   * they are the only one seated (chooseItems). Fixed from the moment a second player is seated, so
   * nobody joins for one kind of race and gets the other.
   */
  items: boolean;
  leverage: RaceClass = DEFAULT_LEVERAGE;
  constructor(lobby: LobbyInfo, deps: RoomDeps) {
    this.deps = deps;
    this.lobbyId = lobby.lobbyId;
    this.trackId = lobby.trackId ?? deps.cfg.trackId;
    this.tier = lobby.tier;
    this.items = deps.cfg.items;
    this.seated = [...lobby.players];
    this.lobbyCreatedAt = lobby.createdAtMs;
    this.now = deps.now ?? Date.now;
    this.every(deps.cfg.lobbyPollMs, () => {
      if (this.phase === 'waiting') {
        void this.refreshLobby();
        this.lobbyWait();
      }
    });
  }

  // ---------------------------------------------------------------- admission
  /**
   * Seat a connection. The caller has already verified the address is seated
   * on chain. A second connection for the same address replaces the first.
   */
  attach(
    address: string,
    conn: PlayerConn,
    kartChoice: string | undefined,
    name?: string,
    card?: PlayerCard,
  ): { ok: true } | { ok: false; code: string } {
    if (this.phase === 'finished' || this.phase === 'aborted') return { ok: false, code: 'room_closed' };
    let p = this.players.get(address);
    if (!p) {
      if (this.phase !== 'waiting') return { ok: false, code: 'race_started' }; // seated players get a Player at lock
      p = newPlayer(address, validKart(kartChoice));
      this.players.set(address, p);
      this.lobbyHello(address);
    } else if (this.phase === 'waiting' && kartChoice) p.kartChoice = validKart(kartChoice);
    if (name && this.phase === 'waiting') {
      p.name = name;
      this.setRegName(p);
    }
    // A card replaces the one before it, so a player who dropped their title or flag is shown without it.
    if (card && this.phase === 'waiting') {
      p.flag = card.flag;
      const tag = card.tag ? checkPlate(card.tag) : null;
      p.tag = tag?.ok && tag.value ? tag.value : undefined;
      p.races = card.races;
      p.streak = card.streak;
      p.horn = card.horn && HORN_ID.test(card.horn) ? card.horn : undefined;
      this.setPicture(p, card.pic);
      this.setPerks(p, card);
    }
    if (p.conn && p.conn !== conn) {
      log.info('connection replaced', { lobby: this.lobbyId, address });
      p.conn.close(4001, 'replaced by a newer connection');
    }
    p.conn = conn;
    if (p.graceTimer) {
      clearTimeout(p.graceTimer);
      this.timers.delete(p.graceTimer);
      p.graceTimer = null;
    }
    if (this.start) conn.send({ ...this.start, you: p.kart });
    if (this.cutoffSent && this.engine?.cutoffTick != null) conn.send({ t: 'cutoff', k: this.engine.cutoffTick });
    this.broadcastLobby();
    this.evaluateLock();
    return { ok: true };
  }

  /**
   * The lobby opener's choice of items on or off. Honoured only from the first seated player, while the
   * room is still waiting and nobody else is seated. Returns whether the setting is now `on`.
   */
  chooseItems(address: string, on: boolean): boolean {
    if (this.phase !== 'waiting' || this.seated.length !== 1 || this.seated[0] !== address) return this.items === on;
    if (this.items !== on) {
      this.items = on;
      log.info('lobby items setting chosen', { lobby: this.lobbyId, address, items: on });
      this.broadcastLobby();
    }
    return true;
  }

  /** The opener's choice of class, under the same rules as chooseItems. Returns whether it is now `cls`. */
  chooseLeverage(address: string, cls: RaceClass): boolean {
    if (this.phase !== 'waiting' || this.seated.length !== 1 || this.seated[0] !== address)
      return this.leverage === cls;
    if (this.leverage !== cls) {
      this.leverage = cls;
      log.info('lobby leverage chosen', { lobby: this.lobbyId, address, leverage: cls });
      this.broadcastLobby();
    }
    return true;
  }

  detach(address: string, conn: PlayerConn) {
    const p = this.players.get(address);
    if (!p || p.conn !== conn) return;
    p.conn = null;
    p.queue.length = 0;
    this.readyCheck?.(); // a race waiting on this one's track goes without them
    if (this.phase === 'waiting') {
      // online mode: nothing was paid for the seat, so leaving (or dropping) gives it up and the queue shows who is really there.
      if (this.deps.cfg.free && this.deps.chain.unseat) {
        void this.giveUpSeat(address);
        return;
      }
      this.broadcastLobby();
      this.evaluateLock();
      return;
    }
    if (this.phase === 'locking' || this.phase === 'countdown' || this.phase === 'racing') this.startGrace(p);
  }
  private async giveUpSeat(address: string) {
    this.players.delete(address);
    this.seated = this.seated.filter((a) => a !== address);
    try {
      await this.deps.chain.unseat!(this.lobbyId, address);
    } catch (e) {
      log.warn('unseat failed', { lobby: this.lobbyId, error: (e as Error).message });
    }
    if (this.phase !== 'waiting') return;
    // The last one out closes the game (the chain has already dropped it from the list).
    if (this.seated.length === 0) {
      this.phase = 'aborted';
      this.close();
      return;
    }
    this.broadcastLobby();
    this.evaluateLock();
  }

  /** The host: whoever has been seated longest. */
  get host(): string | null {
    return this.seated[0] ?? null;
  }
  /** Who is in the queue, in seat order. */
  queue(): LobbyPlayer[] {
    return this.seated.map((a) => {
      const p = this.players.get(a);
      return { address: a, ...(p?.name ? { name: p.name } : {}), ...(p ? { kart: p.kartChoice } : {}), ...cardOf(p) };
    });
  }
  /**
   * A player's picture. A preset or the letter badge is shown at once. An NFT is shown only once the server
   * has checked that the wallet holds it (deps.verifyNft; without a checker it is never shown, and the
   * others see the letter badge). The check can finish after the race starts: the picture then waits for the
   * next race.
   */
  private setPicture(p: Player, pic: string | undefined) {
    const request = Symbol();
    p.pictureRequest = request;
    if (!pic || !pic.startsWith('nft:')) {
      p.pic = pic;
      p.img = undefined;
      p.nftType = undefined;
      return;
    }
    if (p.pic === pic && p.img) return;
    p.pic = 'gen';
    p.img = undefined;
    p.nftType = undefined;
    const verify = this.deps.verifyNft;
    if (!verify) return;
    const objectId = pic.slice(4);
    void verify(p.address, objectId).then(
      (nft) => {
        if (
          p.pictureRequest !== request ||
          !nft ||
          this.players.get(p.address) !== p ||
          (this.phase !== 'waiting' && this.phase !== 'locking')
        )
          return;
        p.pic = pic;
        p.img = nft.image;
        p.nftType = nft.type;
        log.info('nft picture checked', { lobby: this.lobbyId, address: p.address, objectId });
        this.broadcastLobby();
      },
      () => {},
    );
  }
  /**
   * Title, head and name mark. Anything that belongs to a initial-release badge waits for the ledger (deps.awardsFor) and
   * is dropped if the wallet has not earned it; everything else is shown at once.
   */
  private setPerks(p: Player, card: PlayerCard) {
    const asked = { title: card.title, head: card.head, mark: card.mark };
    const open = allowedCard(asked, NO_AWARDS);
    p.title = open.title;
    p.head = open.head;
    p.mark = open.mark;
    const key = JSON.stringify(asked);
    p.perkAsk = key;
    if (!cardNeedsAwards(asked)) return;
    const check = this.deps.awardsFor;
    if (!check) return;
    void check(p.address).then(
      (awards) => {
        if (this.players.get(p.address) !== p || (this.phase !== 'waiting' && this.phase !== 'locking')) return;
        // A newer card may have replaced this one while the ledger was asked.
        if (p.perkAsk !== key) return;
        const ok = allowedCard(asked, awards);
        p.title = ok.title;
        p.head = ok.head;
        p.mark = ok.mark;
        this.broadcastLobby();
      },
      () => {},
    );
  }
  /**
   * Reg's clips of a player's name: asked for as soon as the name is known (a new name goes to the name box, which has
   * the lobby's wait to make it) and looked up again as the race locks.
   */
  private setRegName(p: Player): Promise<void> {
    const reg = this.deps.reg,
      name = p.name;
    if (!reg || !this.deps.cfg.commentary || !name) return Promise.resolve();
    return reg.name(name).then(
      (r) => {
        if (this.players.get(p.address) !== p || p.name !== name) return;
        p.nk = r?.key;
        p.nv = r?.nv || undefined;
        p.nkFor = name;
      },
      (e) => log.warn('reg name lookup failed', { lobby: this.lobbyId, error: (e as Error).message }),
    );
  }
  /** A player's game has `track` loaded. The race waiting on everyone's goes as soon as the last one is in. */
  ready(address: string, track: string) {
    const p = this.players.get(address);
    if (!p) return;
    p.ready = track;
    this.readyCheck?.();
  }
  private readyCheck: (() => void) | null = null;
  /** Wait (at most `ms`) until every connected racer's game has this race's track loaded. */
  private waitReady(ms: number): Promise<void> {
    const all = () =>
      this.seated.every((a) => {
        const p = this.players.get(a);
        return !p?.conn || p.ready === this.trackId;
      });
    if (ms <= 0 || all()) return Promise.resolve();
    const started = this.now();
    return new Promise((res) => {
      const done = () => {
        if (this.readyCheck !== check) return;
        this.readyCheck = null;
        clearTimeout(timer);
        this.timers.delete(timer);
        log.info('ready', { lobby: this.lobbyId, waited: Math.round(this.now() - started), all: all() });
        res();
      };
      const check = () => {
        if (all()) done();
      };
      this.readyCheck = check;
      const timer = this.after(ms, done);
    });
  }
  /** As the race locks: the latest name clips, and what the players have heard lately (never longer than REG_WAIT_MS). */
  private async regReady() {
    const reg = this.deps.reg;
    if (!reg || !this.deps.cfg.commentary) return;
    const players = this.seated.map((a) => this.players.get(a)).filter((p): p is Player => !!p);
    const work = Promise.all([
      ...players.filter((p) => p.name && p.nv !== 'chk').map((p) => this.setRegName(p)),
      reg.heard(players.map((p) => p.address)).then(
        (ids) => {
          this.regAvoid = ids;
        },
        (e) => log.warn('reg heard lookup failed', { error: (e as Error).message }),
      ),
      reg.settings?.().then(
        (s) => {
          this.regOff = s.off;
          this.regMood = s.mood;
        },
        (e) => log.warn('reg settings lookup failed', { error: (e as Error).message }),
      ),
      reg
        .facts?.(
          players.map((p) => p.address),
          this.trackId,
        )
        .then(
          (f) => {
            this.regFacts = f;
          },
          (e) => log.warn('reg facts lookup failed', { error: (e as Error).message }),
        ),
      reg
        .daily?.(
          players.map((p) => p.address),
          this.trackId,
        )
        .then(
          (d) => {
            this.regDaily = d;
          },
          (e) => log.warn('reg daily lookup failed', { error: (e as Error).message }),
        ),
    ]);
    await Promise.race([work, new Promise((r) => this.after(REG_WAIT_MS, () => r(null)))]);
  }

  honk(address: string) {
    const p = this.players.get(address),
      e = this.engine;
    if (!p || !e || this.phase !== 'racing' || p.kart < 0) return;
    const now = this.now();
    if (p.honkAt !== undefined && now - p.honkAt < HONK_EVERY_MS) return;
    p.honkAt = now;
    const m: ServerMsg = { t: 'hn', k: p.kart, h: p.horn ?? 'horn-beep' };
    for (const o of this.players.values()) if (o !== p) o.conn?.send(m);
    const c = this.director?.honk(p.kart, e.race.tick);
    if (c) this.cue(c);
  }

  // ---------------------------------------------------------------- Reg hosting the lobby and the session
  /** Reg as host, once commentary is on and the owner has not switched him off. */
  private ensureHost(): Host | null {
    if (!this.deps.cfg.commentary || this.regOff) return null;
    this.mc ??= new Host(
      this.regMood ?? this.deps.cfg.regMood ?? moodOfDay(this.now()),
      hashSeed(this.lobbyId),
      new Set(this.regAvoid),
    );
    return this.mc;
  }
  private hostRacer(p: Player | undefined): HostRacer {
    return { ...(p?.nv ? { nameVoices: voicesOf(p.nv) } : {}), ...(p ? { kartId: p.kartChoice } : {}) };
  }
  /** The lobby show: a hello a moment after someone sits down (not every time; the host decides). */
  private lobbyHello(address: string) {
    if (!this.deps.cfg.commentary || this.phase !== 'waiting') return;
    if (!this.firstSeatAt) this.firstSeatAt = this.now();
    if (!this.settingsAsked && this.deps.reg?.settings) {
      this.settingsAsked = true;
      void this.deps.reg.settings().then(
        (s) => {
          this.regOff = s.off;
          this.regMood = s.mood;
        },
        () => {},
      );
    }
    this.after(HELLO_DELAY_MS, () => {
      if (this.phase !== 'waiting') return;
      const p = this.players.get(address),
        i = this.seated.indexOf(address);
      if (!p?.conn || i < 0) return;
      const c = this.ensureHost()?.joined(i, this.connectedSeated().length, this.hostRacer(p), this.now());
      if (c) this.cue(c);
    });
  }
  /** The lobby show: one remark if the lobby drags on. */
  private lobbyWait() {
    if (!this.mc || !this.firstSeatAt || this.regOff) return;
    const c = this.mc.waiting(this.now() - this.firstSeatAt, this.now());
    if (c) this.cue(c);
  }

  // ---------------------------------------------------------------- the session: the vote and the next race
  private sessionOn(): boolean {
    return (
      !!this.deps.cfg.session && this.deps.cfg.free && this.sessionRace < (this.deps.cfg.sessionMaxRaces ?? SESSION_MAX)
    );
  }
  private addressOfKart(k: number): string | undefined {
    for (const p of this.players.values()) if (p.kart === k) return p.address;
    return undefined;
  }
  /** The vote opens after the results: points first, then Reg's recap and his call to vote. */
  private openVote(outcome: RaceOutcome) {
    outcome.order.forEach((k, i) => {
      const a = this.addressOfKart(k);
      if (a && !outcome.dnf.includes(k)) this.points.set(a, (this.points.get(a) ?? 0) + (SESSION_POINTS[i] ?? 0));
    });
    const ms = this.deps.cfg.voteMs ?? VOTE_MS,
      now = this.now();
    this.vote = {
      startedAt: now,
      endsAt: now + ms,
      votes: new Map(),
      options: [...(this.deps.cfg.voteTracks ?? VOTE_TRACKS)],
      done: false,
    };
    this.broadcastVote();
    this.after(Math.min(VOTE_TALK_MS, ms / 3), () => {
      const h = this.ensureHost();
      if (!h || !this.vote || this.vote.done) return;
      const w = outcome.order[0],
        wa = this.addressOfKart(w);
      const lead = [...this.points].sort((a, b) => b[1] - a[1])[0],
        la = lead?.[0],
        lk = la ? this.players.get(la)?.kart : undefined;
      const c = h.voteOpen(
        wa ? { kart: w, who: this.hostRacer(this.players.get(wa)) } : null,
        la && lk !== undefined && lk >= 0 && this.sessionRace >= 2
          ? { kart: lk, who: this.hostRacer(this.players.get(la)) }
          : null,
      );
      if (c) this.cue(c);
    });
    this.after(ms, () => this.endVote());
  }
  /** A player's vote ('random' or one of the options). Everyone in: the vote closes early. */
  castVote(address: string, track: string) {
    const v = this.vote,
      p = this.players.get(address);
    if (!v || v.done || !p?.conn || !this.seated.includes(address)) return;
    if (track !== 'random' && !v.options.includes(track)) return;
    v.votes.set(address, track);
    this.broadcastVote();
    const live = this.seated.filter((a) => this.players.get(a)?.conn);
    if (live.every((a) => v.votes.has(a))) {
      const wait = Math.max(1000, v.startedAt + VOTE_MIN_MS - this.now());
      this.after(wait, () => this.endVote());
    }
  }
  private broadcastVote() {
    const v = this.vote;
    if (!v) return;
    const tally: Record<string, number> = {};
    for (const t of v.votes.values()) if (t !== 'random') tally[t] = (tally[t] ?? 0) + 1;
    this.broadcast({
      t: 'vote',
      left: Math.max(0, v.endsAt - this.now()),
      options: v.options,
      tally,
      race: this.sessionRace,
      points: [...this.points].sort((a, b) => b[1] - a[1]).map(([address, pts]) => ({ address, pts })),
      ...(v.pick ? { pick: v.pick } : {}),
      ...(v.tie ? { tie: v.tie } : {}),
      ...(v.end ? { end: true as const } : {}),
    });
  }
  /** The vote closes: majority wins, a tie spins the wheel, nobody choosing spins it between every track. */
  private endVote() {
    const v = this.vote;
    if (!v || v.done || this.phase !== 'finished') return;
    v.done = true;
    const staying = this.seated.filter((a) => this.players.get(a)?.conn);
    if (staying.length < Math.max(2, this.deps.cfg.minHumans)) {
      this.endSession();
      return;
    }
    const tally = new Map<string, number>();
    for (const [a, t] of v.votes) if (staying.includes(a) && t !== 'random') tally.set(t, (tally.get(t) ?? 0) + 1);
    const top = Math.max(0, ...tally.values());
    let tied = [...tally].filter(([, n]) => n === top && n > 0).map(([t]) => t);
    if (!tied.length) tied = [...v.options];
    const tie = tied.length > 1,
      pick = tie ? tied[crypto.randomInt(tied.length)] : tied[0];
    v.pick = pick;
    if (tie) v.tie = tied;
    this.broadcastVote();
    const h = this.ensureHost();
    const c = h?.picked(pick, tie);
    if (c) this.cue(c);
    this.after(tie ? ROULETTE_MS : PICK_MS, () => void this.nextRace(pick, staying));
  }
  /** No next race: Reg's held sign-off, and the room closes. */
  private endSession() {
    if (this.vote) {
      this.vote.done = true;
      this.vote.end = true;
      this.broadcastVote();
    }
    const bye = this.heldBye;
    this.heldBye = null;
    if (bye && !this.regOff) this.cue(bye);
    this.after(6000, () => this.close());
  }
  /** The same room races again: whoever stayed, on the picked track, with a new race id and a fresh race. */
  private async nextRace(track: string, staying: string[]) {
    if (this.phase !== 'finished') return;
    this.seated = staying.filter((a) => this.players.get(a)?.conn);
    if (this.seated.length < Math.max(2, this.deps.cfg.minHumans)) {
      this.endSession();
      return;
    }
    this.trackId = track;
    this.sessionRace++;
    this.raceId += 1n;
    for (const [a, p] of this.players) {
      if (!this.seated.includes(a)) {
        this.players.delete(a);
        continue;
      }
      if (p.graceTimer) {
        clearTimeout(p.graceTimer);
        this.timers.delete(p.graceTimer);
        p.graceTimer = null;
      }
      p.kart = -1;
      p.queue.length = 0;
      p.lastSeq = -1;
      p.appliedSeq = -1;
      p.idleTicks = 0;
      p.stillTicks = 0;
      p.idleWarned = false;
      p.logged = null;
      p.drove = false;
      p.dnfPending = false;
      p.honkAt = undefined;
    }
    this.engine = null;
    this.outcome = null;
    this.signed = null;
    this.start = null;
    this.vote = null;
    this.heldBye = null;
    this.regSaid = [];
    this.fieldLaps = null;
    this.pendingEvents = [];
    this.settleDone = null;
    log.info('session: next race', { lobby: this.lobbyId, race: this.sessionRace, track, players: this.seated.length });
    this.phase = 'locking';
    this.broadcastLobby();
    await Promise.all([this.regReady(), this.waitReady(this.deps.cfg.readyNextMs ?? READY_NEXT_MS)]);
    if (this.phase !== 'locking') return;
    try {
      this.setupRace();
    } catch (e) {
      log.error('race setup failed', { lobby: this.lobbyId, error: (e as Error).message });
      this.abort('race setup failed');
    }
  }

  /** Host only (online mode): start now rather than wait out the countdown. Needs the minimum number of players. */
  startNow(address: string): boolean {
    if (!this.deps.cfg.free || this.phase !== 'waiting' || address !== this.host) return false;
    if (this.connectedSeated().length < Math.max(1, this.deps.cfg.minHumans)) return false;
    void this.lock();
    return true;
  }

  private startGrace(p: Player) {
    if (p.graceTimer || p.dnfPending) return;
    p.graceTimer = this.after(this.deps.cfg.reconnectGraceMs, () => {
      p.graceTimer = null;
      if (!p.conn) {
        p.dnfPending = true;
        log.info('reconnect grace expired', { lobby: this.lobbyId, address: p.address });
      }
    });
  }

  // ---------------------------------------------------------------- inputs
  /** Called for every validated input frame. Returns false on a protocol violation. */
  onInput(address: string, conn: PlayerConn, m: InputMsg): boolean {
    const p = this.players.get(address);
    if (!p || p.conn !== conn) return false;
    if (m.s <= p.lastSeq) return false; // replayed / reordered
    p.lastSeq = m.s;
    if (this.phase !== 'racing' && this.phase !== 'countdown') return true; // ignore, not abusive
    p.queue.push(m);
    // A client running fast (speed-hack) cannot bank inputs: drop the oldest.
    while (p.queue.length > this.deps.cfg.inputQueueMax) dropOldestInput(p.queue);
    return true;
  }

  // ---------------------------------------------------------------- lobby
  private connectedSeated() {
    return this.seated.filter((a) => this.players.get(a)?.conn);
  }

  private async refreshLobby() {
    try {
      const l = await this.deps.chain.getLobby(this.lobbyId);
      if (this.phase !== 'waiting') return;
      if (!l || l.status !== LOBBY_STATUS.open) {
        this.abort('lobby no longer open');
        return;
      }
      this.seated = [...l.players];
      // Unseated (left on chain): drop them.
      for (const [a, p] of this.players)
        if (!this.seated.includes(a)) {
          p.conn?.send({ t: 'error', code: 'not_seated' });
          p.conn?.close(4003, 'not seated');
          this.players.delete(a);
        }
      this.broadcastLobby();
      this.evaluateLock();
    } catch (e) {
      log.warn('lobby refresh failed', { lobby: this.lobbyId, error: (e as Error).message });
    }
  }

  private evaluateLock() {
    if (this.phase !== 'waiting') return;
    // Free lobbies have no age limit.
    if (!this.deps.cfg.free && this.now() - this.lobbyCreatedAt > this.deps.cfg.maxLobbyAgeMs) {
      this.abort('lobby too old to lock');
      return;
    }
    const connected = this.connectedSeated().length;
    if (connected < Math.max(1, this.deps.cfg.minHumans)) {
      this.lockAt = null;
      this.broadcastLobby();
      return;
    }
    if (this.seated.length >= this.deps.cfg.maxKarts && connected === this.seated.length) {
      void this.lock();
      return;
    }
    if (this.lockAt === null) {
      this.lockAt = this.now() + this.deps.cfg.fillCountdownMs;
      const at = this.lockAt;
      this.after(this.deps.cfg.fillCountdownMs, () => {
        if (this.lockAt === at) void this.lock();
      });
      this.broadcastLobby();
    }
  }

  private async lock() {
    if (this.phase !== 'waiting') return;
    this.phase = 'locking';
    this.lockAt = null;
    this.broadcastLobby();
    let res;
    try {
      res = await this.deps.chain.lock(this.lobbyId);
    } catch (e) {
      const msg = (e as Error).message;
      log.warn('lock failed', { lobby: this.lobbyId, error: msg });
      const l = await this.deps.chain.getLobby(this.lobbyId).catch(() => null);
      if (l && l.status === LOBBY_STATUS.open) {
        this.phase = 'waiting';
        this.seated = [...l.players];
        this.evaluateLock();
        return;
      }
      this.abort('lock failed: ' + msg);
      return;
    }
    this.raceId = res.raceId;
    this.seated = [...res.players];
    log.info('lobby locked', {
      lobby: this.lobbyId,
      raceId: res.raceId.toString(),
      players: res.players,
      digest: res.digest,
    });
    await Promise.all([this.regReady(), this.waitReady(this.deps.cfg.readyFirstMs ?? READY_FIRST_MS)]);
    if (this.phase !== 'locking') return;
    try {
      this.setupRace();
    } catch (e) {
      log.error('race setup failed', { lobby: this.lobbyId, error: (e as Error).message });
      this.abort('race setup failed');
    }
  }

  // ---------------------------------------------------------------- race
  private setupRace() {
    const cfg = this.deps.cfg;
    const seed = this.deps.seed ?? crypto.randomBytes(4).readUInt32LE(0);
    // Humans = exactly the on-chain seats at lock time.
    const humans = this.seated.slice(0, cfg.maxKarts);
    for (const a of humans) if (!this.players.has(a)) this.players.set(a, newPlayer(a, KART_IDS[0]));
    for (const [a, p] of this.players)
      if (!humans.includes(a)) {
        p.conn?.close(4003, 'not seated');
        this.players.delete(a);
      }
    // pole (creating the game included) and no human starts behind a CPU. CPUs fill the pads behind them.
    // Kart index = pad (shared/sim/grid.ts: 0-2 the front row, 3-5 the row behind).
    const n = cfg.maxKarts;
    const slots = gridOrder(humans.length, n, seed);
    const kartIds: string[] = Array(n),
      drivers: DriverKind[] = Array(n);
    const humanList: { kart: number; address: string }[] = [];
    const names = new Map<string, string>(),
      cards = new Map<string, PlayerCard>();
    humans.forEach((a, i) => {
      const p = this.players.get(a)!;
      p.kart = slots[i];
      kartIds[p.kart] = p.kartChoice;
      drivers[p.kart] = 'human';
      humanList.push({ kart: p.kart, address: a });
      if (p.name) names.set(a, p.name);
      cards.set(a, cardOf(p));
    });
    // CPUs take the karts no human picked first, so every kart on the grid is different when possible.
    const taken = new Set(humans.map((a) => this.players.get(a)!.kartChoice));
    const aiKarts = [...KART_IDS.filter((k) => !taken.has(k)), ...KART_IDS.filter((k) => taken.has(k))];
    let ai = 0;
    for (let i = humans.length; i < n; i++) {
      kartIds[slots[i]] = aiKarts[ai++ % aiKarts.length];
      drivers[slots[i]] = 'ai';
    }
    humanList.sort((x, y) => x.kart - y.kart);
    const setup: RaceSetup = {
      trackId: this.trackId,
      seed,
      laps: cfg.laps,
      difficulty: cfg.difficulty,
      kartIds,
      drivers,
      humans: humanList,
      maxTicks: cfg.maxRaceTicks,
      ...(humans.length >= 2 && (cfg.finishCutoffTicks ?? FINISH_CUTOFF_TICKS) > 0
        ? { cutoffTicks: cfg.finishCutoffTicks ?? FINISH_CUTOFF_TICKS }
        : {}),
      ...(cfg.free ? { free: true } : {}),
      ...(this.items ? { items: true } : {}),
      ...(this.leverage !== DEFAULT_LEVERAGE ? { leverage: this.leverage } : {}),
    };
    requireTrack(setup.trackId);
    this.engine = new RaceEngine(setup);
    this.pendingEvents = [];
    this.fieldLaps = createFieldLaps(n);
    this.startedAt = this.now();
    this.logFile = path.join(this.deps.logDir, `race-${this.lobbyId.slice(2, 14)}-${this.raceId}.jsonl`);
    this.logWriter = this.deps.openLog ? this.deps.openLog(this.logFile) : new RaceLogWriter(this.logFile);
    this.logWriter.write({
      type: 'header',
      ...setup,
      lobby: this.lobbyId,
      arenaId: this.deps.chain.arenaId,
      raceId: this.raceId.toString(),
      startedAt: new Date().toISOString(),
    });
    const countdownTicks = Math.round((cfg.countdownMs / 1000) * 60);
    this.cutoffSent = false;
    this.start = {
      t: 'start',
      lobby: this.lobbyId,
      raceId: this.raceId.toString(),
      track: setup.trackId,
      seed,
      laps: setup.laps,
      difficulty: setup.difficulty,
      kartIds,
      drivers,
      humans: humanList.map((h) => ({
        ...h,
        ...(names.has(h.address) ? { name: names.get(h.address)! } : {}),
        ...cards.get(h.address),
      })),
      you: -1,
      countdownTicks,
      ...(this.items ? { items: true } : {}),
      ...startPace(setup.leverage),
    };
    this.director =
      cfg.commentary && !this.regOff
        ? new Director({
            trackId: setup.trackId,
            laps: setup.laps,
            seed,
            mood: this.regMood ?? cfg.regMood ?? moodOfDay(Date.now()),
            ...(this.regAvoid.length ? { avoid: this.regAvoid } : {}),
            now: this.now(),
            ...(this.regDaily.length
              ? {
                  daily: this.regDaily.flatMap((d) => {
                    if (!d.subject) return [{ id: d.id, voice: d.voice }];
                    const h = humanList.find((x) => x.address === d.subject);
                    return h ? [{ id: d.id, voice: d.voice, kart: h.kart }] : [];
                  }),
                }
              : {}),
            ...(this.mc?.spoke || this.sessionRace >= 2 ? { here: true } : {}),
            karts: kartIds.map((_, i) => {
              if (drivers[i] !== 'human') return { human: false, kartId: kartIds[i] };
              const h = humanList.find((x) => x.kart === i)!;
              return {
                human: true,
                kartId: kartIds[i],
                ...(names.has(h.address) ? { name: names.get(h.address)! } : {}),
                ...(snorkelPicture(this.players.get(h.address)) ? { snorkel: true } : {}),
                ...(cards.get(h.address)?.tag ? { tag: cards.get(h.address)!.tag } : {}),
                ...(this.players.get(h.address)?.races === 0 ? { rookie: true } : {}),
                streak: this.players.get(h.address)?.streak ?? 0,
                ...(this.players.get(h.address)?.nv ? { nameVoices: voicesOf(this.players.get(h.address)!.nv) } : {}),
                ...(this.regFacts[h.address] ? { facts: kartFacts(this.regFacts[h.address], humanList) } : {}),
              };
            }),
          })
        : null;
    this.phase = 'countdown';
    for (const p of this.players.values()) {
      p.lastInput = { ...NEUTRAL_INPUTS };
      if (p.conn) p.conn.send({ ...this.start, you: p.kart });
      else this.startGrace(p); // seated but not connected: same 30 s rule
    }
    this.broadcastSnapshot();
    // Reg's opener: the race number when the same lobby goes again, the grid by name when he hosted the lobby, else his hello.
    let hello: Cue | null = null;
    if (this.director) {
      const h = this.mc && !this.regOff ? this.mc : null;
      if (!hello && h && this.sessionRace >= 2) hello = h.raceNumber(this.sessionRace);
      if (!hello && h?.spoke)
        hello = h.grid(humanList.map((x) => ({ kart: x.kart, who: this.hostRacer(this.players.get(x.address)) })));
      hello ??= this.director.grid();
    }
    if (hello) this.cue(hello);
    this.after(cfg.countdownMs, () => {
      if (this.phase !== 'countdown') return;
      this.phase = 'racing';
      for (const p of this.players.values()) p.queue.length = 0; // inputs sent during countdown do not bank
      this.t0 = this.now();
      this.loop();
    });
  }

  private loop = () => {
    if (this.phase !== 'racing' || !this.engine) return;
    const cfg = this.deps.cfg;
    const due = Math.floor((this.now() - this.t0) / cfg.tickMs);
    let n = 0;
    while (this.engine.tick < due && n < 10) {
      this.tickOnce();
      n++;
      if (this.engine.isOver()) {
        this.finish();
        return;
      }
    }
    // Fell far behind (GC pause, overloaded host): slow down rather than burst.
    if (this.engine.tick < due - 10) this.t0 = this.now() - this.engine.tick * cfg.tickMs;
    const next = this.t0 + (this.engine.tick + 1) * cfg.tickMs - this.now();
    this.after(Math.max(1, Math.floor(next)), this.loop);
  };

  private tickOnce() {
    const engine = this.engine!,
      cfg = this.deps.cfg;
    const k = engine.tick + 1;
    const eff = new Map<number, Inputs>();
    for (const p of this.players.values()) {
      if (p.dnfPending && engine.markDnf(p.kart)) {
        this.logWriter!.write({ type: 'dnf', k, kart: p.kart });
        this.broadcast({ t: 'dnf', kart: p.kart });
        log.info('dnf', { lobby: this.lobbyId, address: p.address, kart: p.kart, tick: k });
      }
      p.dnfPending = false;
      p.backlogTicks = p.queue.length > INPUT_BACKLOG ? p.backlogTicks + 1 : 0;
      if (p.backlogTicks >= INPUT_BACKLOG_TICKS) {
        dropOldestInput(p.queue);
        p.backlogTicks = 0;
      }
      const m = p.queue.shift();
      let input: Inputs, seq: number;
      if (m) {
        input = bitsToInputs(m.st, m.b);
        p.lastInput = input;
        p.idleTicks = 0;
        seq = m.s;
        p.appliedSeq = m.s;
        if (m.st !== 0 || m.b !== 0) p.drove = true;
      } else if (++p.idleTicks <= cfg.inputRepeatTicks) {
        input = p.lastInput;
        seq = p.appliedSeq;
      } else {
        input = NEUTRAL_INPUTS;
        seq = -1;
      }
      eff.set(p.kart, input);
      this.watchIdle(p, input, k);
      const st = input.steer,
        b = inputsToBits(input);
      if (!p.logged || p.logged.st !== st || p.logged.b !== b) {
        this.logWriter!.write({ type: 'in', k, kart: p.kart, st, b, s: seq });
        p.logged = { st, b };
      }
    }
    const events = engine.step(eff);
    if (engine.cutoffTick !== null && !this.cutoffSent) {
      this.cutoffSent = true;
      this.broadcast({ t: 'cutoff', k: engine.cutoffTick });
      log.info('finish cutoff', { lobby: this.lobbyId, tick: engine.tick, until: engine.cutoffTick });
    }
    packEvents(events, this.pendingEvents);
    if (this.director) {
      const c = this.director.step(engine.race, events);
      if (c) this.cue(c);
    }
    if (this.fieldLaps) trackFieldLaps(this.fieldLaps, engine.race);
    // Items races: every pickup and item use by every kart, human or CPU, goes in the race log.
    if (engine.race.items) for (const line of itemLogLines(k, events)) this.logWriter!.write(line);
    if (engine.tick % cfg.snapshotEveryTicks === 0) this.broadcastSnapshot();
  }

  /**
   * The idle kick: nothing pressed (or nothing arriving) for idleKickTicks while racing makes the player a DNF on the
   * next tick, through the same path as a dropped connection, so the race log and its replay agree. They are told,
   * then their socket closes, so a session's next race goes on without them. A kart over the line, or already out, is
   * left alone. Holding the throttle into a wall is not idle; that player is still trying.
   */
  private watchIdle(p: Player, input: Inputs, k: number) {
    const engine = this.engine!,
      cfg = this.deps.cfg;
    const kick = cfg.idleKickTicks ?? IDLE_KICK_TICKS;
    if (kick <= 0 || p.dnfPending || engine.humanDone(p.kart)) return;
    // Holding one button (or a repeated last input) is not activity: only a
    // change in the effective input counts, so a parked kart cannot dodge the
    // kick forever by holding brake or steer.
    const key = inputsToBits(input) + '|' + input.steer;
    const active = (inputsToBits(input) !== 0 || input.steer !== 0) && p.lastIdleKey !== key;
    p.lastIdleKey = key;
    if (active) {
      p.stillTicks = 0;
      p.idleWarned = false;
      return;
    }
    p.stillTicks++;
    const warn = cfg.idleWarnTicks ?? IDLE_WARN_TICKS;
    if (!p.idleWarned && warn > 0 && warn < kick && p.stillTicks >= warn) {
      p.idleWarned = true;
      p.conn?.send({ t: 'idle', k: k + kick - p.stillTicks });
    }
    if (p.stillTicks < kick) return;
    p.dnfPending = true;
    log.info('idle kick', { lobby: this.lobbyId, address: p.address, kart: p.kart, tick: k });
    const conn = p.conn;
    if (conn) {
      conn.send({ t: 'kicked', why: 'idle' });
      conn.close(4002, 'idle');
    }
  }

  private finish() {
    if (this.phase === 'finished' || this.phase === 'aborted') return;
    const engine = this.engine!;
    this.phase = 'finished';
    this.broadcastSnapshot();
    const outcome = engine.outcome();
    this.outcome = outcome;
    // Reg signs off once the line he is on has finished (the room closes 10 s after the race).
    const bye = this.director?.end(engine.race.tick);
    this.director = null;
    const session = this.sessionOn();
    if (bye && session) this.heldBye = bye.cue;
    else if (bye && bye.wait < 7) {
      this.after(Math.round(bye.wait * 1000) + 400, () => this.cue(bye.cue));
      this.noteSaid(bye.cue);
    }
    // What he said, remembered for these wallets: next time he says something else.
    if (this.deps.reg && this.regSaid.length) this.deps.reg.said([...this.players.keys()], [...new Set(this.regSaid)]);
    this.logWriter!.write({ type: 'end', ...outcome, stateHash: stateHash(engine) });
    this.logWriter!.close();
    this.logWriter = null;
    log.info('race finished', {
      lobby: this.lobbyId,
      raceId: this.raceId.toString(),
      winner: outcome.winner,
      order: outcome.order,
      dnf: outcome.dnf,
      reason: outcome.reason,
    });
    if (this.deps.onFinished) {
      try {
        this.deps.onFinished(this.finishedRace(outcome));
      } catch (e) {
        log.error('onFinished failed', { lobby: this.lobbyId, error: (e as Error).message });
      }
    }
    if (this.deps.cfg.free) {
      // online mode: nobody is paid, so there is nothing to sign or settle.
      // Podium finishers get a badge claim when a badge signer is configured.
      this.issueBadgeClaims(outcome);
      this.broadcast({
        t: 'result',
        lobby: this.lobbyId,
        arenaId: this.deps.chain.arenaId,
        raceId: this.raceId.toString(),
        winner: outcome.winner,
        winnerKart: outcome.winnerKart,
        order: outcome.order,
        dnf: outcome.dnf,
        message: '',
        signature: '',
      });
      void this.deps.chain.settle(this.lobbyId, outcome.winner, new Uint8Array()).catch(() => {});
      if (this.sessionOn()) {
        this.openVote(outcome);
        return;
      }
      this.scheduleClose();
      return;
    }
    try {
      this.signed = this.deps.settlement.sign(this.lobbyId, this.raceId, outcome.winner, this.seated);
    } catch (e) {
      log.error('signing refused', { lobby: this.lobbyId, error: (e as Error).message });
      this.broadcast({ t: 'error', code: 'settlement_failed' });
      this.scheduleClose();
      return;
    }
    this.broadcast({
      t: 'result',
      lobby: this.lobbyId,
      arenaId: this.deps.chain.arenaId,
      raceId: this.raceId.toString(),
      winner: outcome.winner,
      winnerKart: outcome.winnerKart,
      order: outcome.order,
      dnf: outcome.dnf,
      message: this.signed.message.toString('hex'),
      signature: this.signed.signature.toString('hex'),
    });
    this.settleDone = this.deps.settlement.submit(this.lobbyId, this.signed, this.deps.cfg.settleRetries);
    this.scheduleClose();
  }

  /** Podium badge claims, sent only to each finisher's own connection. The signer may be async (the live
   * worker's claim ledger is a Durable Object); each claim is sent when it arrives. */
  private issueBadgeClaims(outcome: RaceOutcome) {
    if (!this.deps.badge) return;
    const hash = stateHash(this.engine!);
    const trackId = this.engine!.setup.trackId;
    const dnf = new Set(outcome.dnf);
    // A badge means finishing ahead of other people, not bots or your own second wallet: only award the top
    // `humans - 1` places, and never in a race with fewer than two distinct signed-in wallets.
    const humans = new Set([...this.players.values()].map((v) => v.address).filter(Boolean)).size;
    const podium = Math.min(3, humans - 1);
    if (podium < 1) return;
    for (const [i, kart] of outcome.order.slice(0, podium).entries()) {
      const p = [...this.players.values()].find((v) => v.kart === kart);
      if (!p || !p.address || dnf.has(kart) || !p.conn) continue;
      const conn = p.conn;
      const offeredFor = `${this.lobbyId}:${this.raceId}`;
      const send = (claim: BadgeClaim | null) => {
        if (!claim) return;
        conn.send({
          t: 'trophy',
          offeredFor,
          ...claim,
          signature: Buffer.from(claim.signature, 'hex').toString('base64'),
        });
      };
      try {
        const claim = this.deps.badge.signClaim(`${this.lobbyId}:${this.raceId}`, p.address, trackId, i + 1, hash);
        if (claim instanceof Promise)
          void claim
            .then(send)
            .catch((e: Error) => log.error('badge claim refused', { lobby: this.lobbyId, kart, error: e.message }));
        else send(claim);
      } catch (e) {
        log.error('badge claim refused', { lobby: this.lobbyId, kart, error: (e as Error).message });
      }
    }
  }

  /** The race as onFinished reports it. */
  private finishedRace(outcome: RaceOutcome): FinishedRace {
    const engine = this.engine!,
      race = engine.race,
      setup = engine.setup;
    const byKart = new Map<number, Player>();
    for (const p of this.players.values()) if (p.kart >= 0) byKart.set(p.kart, p);
    const dnf = new Set(outcome.dnf),
      host = this.host;
    return {
      lobby: this.lobbyId,
      raceId: this.raceId.toString(),
      trackId: setup.trackId,
      leverage: setup.leverage ?? DEFAULT_LEVERAGE,
      items: !!this.items,
      laps: setup.laps,
      startedAt: this.startedAt,
      endedAt: this.now(),
      endTick: outcome.endTick,
      reason: outcome.reason,
      karts: outcome.order.map((k, i) => {
        const st = race.karts[k],
          p = byKart.get(k),
          laps = this.fieldLaps?.laps[k]?.slice() ?? [];
        return {
          kart: k,
          kartId: setup.kartIds[k],
          driver: setup.drivers[k],
          ...(p ? { address: p.address, ...(p.name ? { name: p.name } : {}), host: p.address === host } : {}),
          place: i + 1,
          finished: st.finished,
          dnf: dnf.has(k),
          drove: p?.drove ?? false,
          finishTick: st.finished ? st.finishTick : null,
          laps,
          bestLap: laps.length ? Math.min(...laps) : null,
          ...(snorkelPicture(p) ? { snorkelImg: snorkelPicture(p)! } : {}),
        };
      }),
    };
  }

  private scheduleClose() {
    this.after(this.deps.cfg.closeAfterMs ?? 10_000, () => this.close());
  }

  abort(reason: string) {
    if (this.phase === 'finished' || this.phase === 'aborted') return;
    log.warn('room aborted', { lobby: this.lobbyId, reason });
    this.phase = 'aborted';
    this.broadcast({ t: 'error', code: 'aborted', msg: reason });
    this.broadcastLobby();
    this.logWriter?.close();
    this.logWriter = null;
    this.close();
  }

  close() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.deps.onClosed?.(this);
  }

  // ---------------------------------------------------------------- output
  private broadcast(m: ServerMsg) {
    for (const p of this.players.values()) p.conn?.send(m);
  }
  private broadcastLobby() {
    this.broadcast({
      t: 'lobby',
      lobby: this.lobbyId,
      seated: this.seated,
      connected: this.connectedSeated(),
      lockAt: this.lockAt,
      state: this.phase,
      items: this.items,
      leverage: this.leverage,
      players: this.queue(),
      ...(this.host ? { host: this.host } : {}),
      track: this.trackId,
      min: Math.max(1, this.deps.cfg.minHumans),
      max: this.deps.cfg.maxKarts,
    });
  }
  /** Race events since the last snapshot (packEvents), sent with the next one so clients can play them. */
  private cue(c: Cue) {
    this.noteSaid(c);
    this.broadcast({ t: 'cm', ...c });
  }
  private noteSaid(c: Cue) {
    if (this.regSaid.includes(c.c)) return;
    for (const id of [c.c, c.x, c.b, ...(c.q ?? [])])
      if (id && !id.startsWith('noise-') && !id.startsWith('@')) this.regSaid.push(id);
  }
  private pendingEvents: number[] = [];
  private broadcastSnapshot() {
    const e = this.engine;
    if (!e) return;
    const s = serializeRace(e.race);
    const ev = this.pendingEvents;
    this.pendingEvents = [];
    const acks = e.race.karts.map(() => -1);
    for (const p of this.players.values()) acks[p.kart] = p.appliedSeq;
    this.broadcast({
      t: 's',
      k: s.tick,
      r: s.rngState,
      f: s.finishCount,
      fin: s.finished ? 1 : 0,
      a: acks,
      p: e.race.karts.map((k) => packKart(k, e.race.items)),
      go: this.phase === 'countdown' ? 0 : 1,
      ...((s.stormTick ?? -1) >= 0 ? { st: s.stormTick } : {}),
      ...((s.wakeTick ?? -1) >= 0 ? { wk: s.wakeTick, wc: s.wakeClock } : {}),
      ...packItemState(e.race),
      ...(ev.length ? { ev } : {}),
    });
  }
  private after(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }
  private every(ms: number, fn: () => void) {
    const tick = () => {
      fn();
      this.after(ms, tick);
    };
    this.after(ms, tick);
  }
}

/**
 * The checked picture of the Snorkel Explorer a player is wearing, if they are wearing one. Goes by the NFT's
 * collection as the chain gave it, never by where the picture is kept.
 */
export function snorkelPicture(p: Pick<Player, 'pic' | 'img' | 'nftType'> | undefined): string | undefined {
  return p?.pic?.startsWith('nft:') && p.img && wearsSnorkel(p.nftType) ? p.img : undefined;
}

/** The title, flag and picture a player shows, as they go into the lobby and start messages. */
function cardOf(p: Player | undefined): PlayerCard {
  return {
    ...(p?.title ? { title: p.title } : {}),
    ...(p?.flag ? { flag: p.flag } : {}),
    ...(p?.pic ? { pic: p.pic } : {}),
    ...(p?.pic?.startsWith('nft:') && p.img ? { img: p.img } : {}),
    ...(p?.head ? { head: p.head } : {}),
    ...(p?.mark ? { mark: p.mark } : {}),
    ...(p?.tag ? { tag: p.tag } : {}),
    ...(p?.nk && p.nv && p.nkFor === p.name ? { nk: p.nk, nv: p.nv } : {}),
  };
}
const NO_AWARDS: ReadonlySet<string> = new Set();
/** A number from a lobby id, to seed Reg's host. */
function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** A wallet's ledger facts as the director wants them: the other racers by kart, not by wallet. */
function kartFacts(f: LedgerFacts, humans: { kart: number; address: string }[]): KartFacts {
  const { h2h, ...rest } = f;
  return {
    ...rest,
    h2h: h2h.flatMap((h) => {
      const o = humans.find((x) => x.address === h.address);
      return o ? [{ kart: o.kart, won: h.won }] : [];
    }),
  };
}
const INPUT_BACKLOG = 2,
  INPUT_BACKLOG_TICKS = 20;
/** The item button's bit in an input frame (inputsToBits). */
const ITEM_BIT = 8;
/** Drop the oldest queued input; an item press in it moves to the next one, so the press still happens. */
function dropOldestInput(queue: InputMsg[]) {
  const gone = queue.shift();
  if (gone && queue.length && gone.b & ITEM_BIT) queue[0] = { ...queue[0], b: queue[0].b | ITEM_BIT };
}
function newPlayer(address: string, kartChoice: string): Player {
  return {
    address,
    conn: null,
    kartChoice,
    kart: -1,
    queue: [],
    lastSeq: -1,
    appliedSeq: -1,
    lastInput: { ...NEUTRAL_INPUTS },
    idleTicks: 0,
    stillTicks: 0,
    idleWarned: false,
    backlogTicks: 0,
    logged: null,
    graceTimer: null,
    dnfPending: false,
    drove: false,
  };
}
function validKart(k: string | undefined): string {
  return k && ALL_KART_IDS.includes(k) ? k : KART_IDS[0];
}

/**
 * Pads for a race of `humans` humans in an `n`-kart field: entry i is the pad (kart index) of seat i. The humans
 * get pads 0..humans-1 in a random order from the seed; the CPUs after them get the pads behind, in order.
 */
export function gridOrder(humans: number, n: number, seed: number): number[] {
  const h = Math.max(0, Math.min(humans, n));
  return [...shuffle([...Array(h).keys()], seed), ...Array.from({ length: n - h }, (_, i) => h + i)];
}

/** Deterministic Fisher-Yates from a 32-bit seed (mulberry32). */
function shuffle<T>(a: T[], seed: number): T[] {
  let s = (seed ^ 0x5bd1e995) >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
