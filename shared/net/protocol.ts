// Wire protocol between the authoritative race server and game clients.
// JSON text frames. Everything a client sends is untrusted: the server parses
// with the strict validators below and drops anything that does not match.
import type { Inputs } from '../sim/inputs.ts';
import type { KartState, DriverKind, RaceState, RaceEvent, RaceEventType } from '../sim/race.ts';
import { neutralItemState, leaderTotal } from '../sim/race.ts';
import { seedToState } from '../sim/rng.ts';
import { BASE_PACE } from '../sim/kartStats.ts';
import { isRaceClass, type RaceClass } from '../sim/leverage.ts';
import { PICKUPS_PER_ROW, type DropState } from '../sim/items.ts';
import type { Difficulty } from '../sim/ai.ts';
import type { TrackDef } from '../sim/track.ts';

export const PROTOCOL_VERSION = 1;
/** Ordinary client frame limit. Inputs are ~60 bytes. */
export const MAX_CLIENT_MESSAGE_BYTES = 1024;
// The Sui SDK serializes up to 2048 proof bytes plus the scheme byte, then base64 encodes them.
const MAX_SIGNATURE_CHARS = 4 * Math.ceil(2049 / 3);
export const MAX_AUTH_FRAME = MAX_SIGNATURE_CHARS + 128;
export const MAX_SEQ = 2 ** 31 - 1;

// ------------------------------------------------------------ client -> server
export type HelloMsg = { t: 'hello'; v: number };
export type AuthMsg = { t: 'auth'; address: string; signature: string };
export type ResumeMsg = { t: 'resume'; token: string };
/**
 * `items`: the lobby opener's choice of an items race or a no-items race. Only honoured from the first
 * seated player while nobody else is seated; everyone else's value is ignored.
 */
export type JoinMsg = {
  t: 'join';
  lobby: string;
  kart?: string;
  items?: boolean;
  /** Display name to show the other players (the server runs the name filter on it). */ name?: string;
} & PlayerCard &
  SeatInfo;
export type SeatInfo = { pad?: boolean; dev?: 'computer' | 'phone' | 'tablet' };
export const DEVICES = ['computer', 'phone', 'tablet'] as const;
/**
 * online mode: open a new game on a track of the creator's choice and take its first seat. The creator is the
 * host: they choose items on or off, and may start the race early (`go`) once enough players are in.
 */
/** `leverage`: the game's class (Leverage or Pump), chosen by its creator. Absent = 20x. */
export type CreateMsg = {
  t: 'create';
  track: string;
  items?: boolean;
  leverage?: RaceClass;
  kart?: string;
  name?: string;
} & PlayerCard &
  SeatInfo;
/** Host only: start the race now instead of waiting for the countdown (needs the minimum number of players). */
export type GoMsg = { t: 'go' };
/** Leave the game this connection is in (a waiting game: the seat is given up; a finished one: just step out). */
export type LeaveMsg = { t: 'leave' };
/** Input: s = sequence (strictly increasing), c = client tick, st = steer, b = bits (1 throttle, 2 brake, 4 drift, 8 item). */
export type InputMsg = { t: 'i'; s: number; c: number; st: number; b: number };
export type PingMsg = { t: 'ping'; c: number };
/** Ask for the open lobbies. */
export type LobbiesReqMsg = { t: 'lobbies' };
export type HornMsg = { t: 'hn' };
/** A vote for the next track in a session (one of VoteStateMsg.options, or 'random'). The latest vote counts. */
export type VoteMsg = { t: 'vote'; track: string };
/**
 * The game has this track loaded and can race on it at once. The room waits for everyone's (up to a cap) before it
 * starts a race, so a phone still loading the picked track doesn't start late.
 */
export type ReadyMsg = { t: 'rdy'; track: string };
export type ClientMsg =
  | HelloMsg
  | AuthMsg
  | ResumeMsg
  | JoinMsg
  | InputMsg
  | PingMsg
  | LobbiesReqMsg
  | CreateMsg
  | GoMsg
  | LeaveMsg
  | HornMsg
  | VoteMsg
  | ReadyMsg;

// ------------------------------------------------------------ server -> client
export type ChallengeMsg = { t: 'challenge'; nonce: string; message: string; exp: number };
export type AuthedMsg = { t: 'authed'; address: string; token: string; exp: number };
export type ErrorMsg = { t: 'error'; code: string; msg?: string };
/** `items`: items race or no-items race (absent from servers that predate items = no items). */
export type LobbyMsg = {
  t: 'lobby';
  lobby: string;
  seated: string[];
  connected: string[];
  lockAt: number | null;
  state: RoomPhase;
  items?: boolean;
  /** The game's class (absent from servers that predate Leverage = 20x). */
  leverage?: RaceClass;
  /** Who is in the queue, in the order they sat down (online mode). */
  players?: LobbyPlayer[];
  /** The host: the first seated player (online mode). */
  host?: string;
  track?: string;
  /** Players needed before the race can start, and the most it takes. */
  min?: number;
  max?: number;
};
/** One player waiting in a game. `name` is absent when they gave none (or it failed the name filter). */
export type LobbyPlayer = { address: string; name?: string; kart?: string } & PlayerCard;
export type PlayerCard = {
  title?: string;
  flag?: string;
  pic?: string;
  /** Server to clients only: the checked NFT's picture address, read from the chain (never from the player). */
  img?: string;
  /**
   * The driver's head (`pebble`, or a initial-release badge head) and the small mark beside the name (initial-release badges).
   * Ids only. A badge's title, head or mark is passed on only for a wallet the release ledger says earned that badge
   * (shared/progression/perks.ts).
   */
  head?: string;
  mark?: string;
  /** The tag from the player's nameplate: up to three letters or digits (checkPlate). Reg reads it out. */
  tag?: string;
  /**
   * For Reg Ledger, the commentator: online races this player has finished before (0 = first-timer: Reg never roasts
   * them) and their online win streak (a repeat winner gets grudging respect). From the player's own record, 0 to 999.
   */
  races?: number;
  streak?: number;
  /**
   * Server to clients only: Reg's clips of this player's name (made by the name box). `nk` the clip key, `nv` the
   * voices there are (c calm, h excited, k hungover). The game fetches /api/reg/name/<nk>/<voice>.mp3.
   */
  nk?: string;
  nv?: string;
  /** The player's horn (an id from the game's sound list): the others hear it when they honk online. */
  horn?: string;
};
/** A `pic` a client may send. */
export const PIC_REF = /^(gen|p:[a-z0-9-]{1,32}|nft:0x[0-9a-f]{64})$/;
/** The card fields of a join or create message (empty when the player shows none). `img` never comes from a player. */
export function playerCard(m: PlayerCard): PlayerCard {
  return {
    ...(m.title === undefined ? {} : { title: m.title }),
    ...(m.flag === undefined ? {} : { flag: m.flag }),
    ...(m.pic === undefined ? {} : { pic: m.pic }),
    ...(m.head === undefined ? {} : { head: m.head }),
    ...(m.mark === undefined ? {} : { mark: m.mark }),
    ...(m.tag === undefined ? {} : { tag: m.tag }),
    ...(m.races === undefined ? {} : { races: m.races }),
    ...(m.streak === undefined ? {} : { streak: m.streak }),
    ...(m.horn === undefined ? {} : { horn: m.horn }),
  };
}
export type RoomPhase = 'waiting' | 'locking' | 'countdown' | 'racing' | 'finished' | 'aborted';
export type StartMsg = {
  t: 'start';
  lobby: string;
  raceId: string;
  track: string;
  seed: number;
  laps: number;
  difficulty: Difficulty;
  kartIds: string[];
  drivers: DriverKind[];
  humans: ({ kart: number; address: string; name?: string } & PlayerCard)[];
  you: number;
  countdownTicks: number;
  /** Items race (fixed when the race is set up). Absent = no items. */
  items?: boolean;
  /** The race's pace (Leverage; see shared/sim/leverage.ts). Absent = BASE_PACE (20x). */
  pace?: number;
  /** Pump: the pace for each lap the leader is on (overrides `pace`). */
  paceSteps?: number[];
};
/** Snapshot. k = server tick, a = last applied input seq per kart (-1 for none/AI), p = packed karts. */
/** `st`: tick the storm broke on (Sno-Fi Summit's final-lap blizzard), omitted while it has not (older servers never send it). */
/**
 * Items races only: `pk` = the pickups, per row the tick each one comes back on (0 = on the road; what a pickup
 * shows comes from the race clock); `dr` = the Bubble Traps and Whirlpools on the road, DROP_FIELDS numbers each
 * (omitted while there are none).
 */
export type SnapshotMsg = {
  t: 's';
  k: number;
  r: number;
  f: number;
  fin: 0 | 1;
  a: number[];
  p: number[][];
  go: 0 | 1;
  st?: number;
  /** Tick the track's sleeper woke on, and its wake clock (absent while it sleeps). */ wk?: number;
  wc?: number;
  pk?: number[][];
  dr?: number[];
  /** The race's events since the last snapshot, flat: event code, kart, intensity (packEvents). Absent from older servers. */
  ev?: number[];
};
export type DnfMsg = { t: 'dnf'; kart: number };
export type CutoffMsg = { t: 'cutoff'; k: number };
export type IdleMsg = { t: 'idle'; k: number };
/** Only to the player it is about: taken out of the race (a DNF) for not driving. The room then closes their socket. */
export type KickedMsg = { t: 'kicked'; why: 'idle' };
/**
 * Reg Ledger, the race commentator (multiplayer races only; shared/commentary). `c` the clean line's id, `x` a crude
 * alternative (players with Clean language off hear it), `w` a noise he makes first, `p` priority (a higher one cuts
 * in on a lower one), `n` the kart the line is about (the game shows its name in the caption). Older games ignore it.
 */
export type CommentaryMsg = {
  t: 'cm';
  c: string;
  x?: string;
  w?: string;
  p: number;
  n?: number;
  /** Older race servers only: spare lines for each game to pick from. Not used now (everyone hears the same call). */
  a?: string[];
  xa?: string[];
  /**
   * Who the line is about, said first: `nm` the racer's name clip in that voice (calm, hype or hungover), else `k`
   * their kart's name clip. `r`: the line makes no sense without one. `tk` picks the take when a line has several
   * recordings.
   */
  nm?: string;
  k?: string;
  r?: 1;
  tk?: number;
  /**
   * Urgent (the start, the winner): the only cue that may cut in on the line playing, at its next pause. Any other cue
   * waits for him to finish (the race server times them so that is rare).
   */
  ur?: 1;
  /** `q` may hold "@<kart>": that racer's name in voice `v` (else their kart's name). `u`: under his breath (played quietly). */
  v?: string;
  u?: 1;
  /** Parts of `q` (by index) that start a new sentence: a breath before them, so two thoughts don't run together. */
  bk?: number[];
  /** A transition played just before the line ("Oh, hang on!", "Anyway."). */
  b?: string;
  /** Line ids played straight after `c` (his guess at what a nameplate tag stands for). */
  q?: string[];
};
/** `message` and `signature` are empty in online mode (nothing to sign). */
export type ResultMsg = {
  t: 'result';
  lobby: string;
  arenaId: string;
  raceId: string;
  winner: string;
  winnerKart: number;
  order: number[];
  dnf: number[];
  message: string;
  signature: string;
};
export type PongMsg = { t: 'pong'; c: number; k: number };
/** A podium badge claim, sent only to the finisher's own connection. */
export type BadgeMsg = {
  t: 'badge' | 'trophy';
  offeredFor?: string;
  registry: string;
  raceId: string;
  trackId: string;
  position: number;
  stateHash: string;
  recipient: string;
  expiresAtMs: number;
  signature: string;
};
/** One open game: its track is fixed when it is created, shown before anyone joins. */
export type LobbySummary = {
  lobby: string;
  tier: number;
  track: string;
  seated: number;
  max: number;
  state: RoomPhase;
  lockAt: number | null;
  /** Items race or no-items race, shown before anyone joins (or pays). */
  items?: boolean;
  /** The game's class (Leverage or Pump). Absent = 20x. */
  leverage?: RaceClass;
  /** Who is in the queue (online mode), and which of them is the host. */
  players?: LobbyPlayer[];
  host?: string;
};
export type LobbiesMsg = { t: 'lobbies'; list: LobbySummary[] };
/**
 * The Cloudflare lobby directory's answer to `create` (race-worker, 2026-11-23): the new game is open and its host's
 * seat is held. The client connects to that game's room (`/room/<lobby>`), resumes with its session token and
 * sends `join`, as it would for a game from the list. The Node server never sends it (it answers `create` with
 * `lobby` on the same connection).
 */
export type CreatedMsg = { t: 'created'; lobby: string; track: string };
/** Someone else's horn in this race: kart `k`, horn `h` (a horn id from the game's sound list). */
export type HornHeardMsg = { t: 'hn'; k: number; h: string };
export type VoteStateMsg = {
  t: 'vote';
  left: number;
  options: string[];
  tally: Record<string, number>;
  race: number;
  points: { address: string; pts: number }[];
  pick?: string;
  tie?: string[];
  end?: true;
};
/** The tracks a session votes between. */
export const VOTE_TRACKS = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'] as const;
/** Points for 1st to 6th in a session. */
export const SESSION_POINTS = [10, 7, 5, 3, 2, 1] as const;
export type ServerMsg =
  | ChallengeMsg
  | AuthedMsg
  | ErrorMsg
  | LobbyMsg
  | StartMsg
  | SnapshotMsg
  | DnfMsg
  | CutoffMsg
  | IdleMsg
  | KickedMsg
  | ResultMsg
  | BadgeMsg
  | PongMsg
  | LobbiesMsg
  | CreatedMsg
  | CommentaryMsg
  | HornHeardMsg
  | VoteStateMsg;
/** A horn id a player may send with their card. */
export const HORN_ID = /^horn-[a-z0-9-]{1,24}$/;

// ------------------------------------------------------------ validation
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const HEX_ADDR = /^0x[0-9a-f]{64}$/;
const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

export function isSuiAddress(v: unknown): v is string {
  return typeof v === 'string' && HEX_ADDR.test(v);
}

function onlyKeys(o: Record<string, unknown>, allowed: readonly string[]): boolean {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) return false;
  return true;
}

/**
 * Strictly parse one client frame. Returns null for anything malformed:
 * wrong type, unknown/extra keys, out-of-range numbers, oversized strings.
 */
export function parseClientMessage(raw: string): ClientMsg | null {
  if (raw.length > MAX_AUTH_FRAME) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return null;
  const m = o as Record<string, unknown>;
  if (raw.length > MAX_CLIENT_MESSAGE_BYTES && m.t !== 'auth') return null;
  switch (m.t) {
    case 'i':
      if (!onlyKeys(m, ['t', 's', 'c', 'st', 'b'])) return null;
      if (!isInt(m.s, 0, MAX_SEQ) || !isInt(m.c, 0, MAX_SEQ) || !isInt(m.b, 0, INPUT_BITS_MAX)) return null;
      if (typeof m.st !== 'number' || !Number.isFinite(m.st) || m.st < -1 || m.st > 1) return null;
      return { t: 'i', s: m.s, c: m.c, st: m.st === 0 ? 0 : m.st, b: m.b };
    case 'ping':
      if (!onlyKeys(m, ['t', 'c']) || !isInt(m.c, 0, Number.MAX_SAFE_INTEGER)) return null;
      return { t: 'ping', c: m.c };
    case 'hello':
      if (!onlyKeys(m, ['t', 'v']) || m.v !== PROTOCOL_VERSION) return null;
      return { t: 'hello', v: m.v };
    case 'auth':
      if (!onlyKeys(m, ['t', 'address', 'signature'])) return null;
      if (!isSuiAddress(m.address) || !isStr(m.signature, MAX_SIGNATURE_CHARS) || !B64.test(m.signature)) return null;
      return { t: 'auth', address: m.address, signature: m.signature };
    case 'resume':
      if (!onlyKeys(m, ['t', 'token']) || typeof m.token !== 'string' || !TOKEN.test(m.token)) return null;
      return { t: 'resume', token: m.token };
    case 'lobbies':
      if (!onlyKeys(m, ['t'])) return null;
      return { t: 'lobbies' };
    case 'join':
      if (!onlyKeys(m, ['t', 'lobby', ...SEAT_KEYS]) || !isSuiAddress(m.lobby)) return null;
      if (!seatFieldsOk(m)) return null;
      return { t: 'join', lobby: m.lobby, ...seatFields(m) };
    case 'create':
      if (
        !onlyKeys(m, ['t', 'track', 'leverage', ...SEAT_KEYS]) ||
        !isStr(m.track, 40) ||
        !/^[a-z0-9-]+$/.test(m.track)
      )
        return null;
      if (m.leverage !== undefined && !isRaceClass(m.leverage)) return null;
      if (!seatFieldsOk(m)) return null;
      return {
        t: 'create',
        track: m.track,
        ...seatFields(m),
        ...(m.leverage === undefined ? {} : { leverage: m.leverage as RaceClass }),
      };
    case 'go':
      if (!onlyKeys(m, ['t'])) return null;
      return { t: 'go' };
    case 'leave':
      if (!onlyKeys(m, ['t'])) return null;
      return { t: 'leave' };
    case 'hn':
      if (!onlyKeys(m, ['t'])) return null;
      return { t: 'hn' };
    case 'vote':
      if (!onlyKeys(m, ['t', 'track']) || !isStr(m.track, 40) || !/^[a-z0-9-]+$/.test(m.track)) return null;
      return { t: 'vote', track: m.track };
    case 'rdy':
      if (!onlyKeys(m, ['t', 'track']) || !isStr(m.track, 40) || !/^[a-z0-9-]+$/.test(m.track)) return null;
      return { t: 'rdy', track: m.track };
    default:
      return null;
  }
}

/** Longest display name a client may send (the name filter then cuts it to its own limit or refuses it). */
export const MAX_NAME_CHARS = 64;
const SEAT_KEYS = [
  'kart',
  'items',
  'name',
  'title',
  'flag',
  'pic',
  'head',
  'mark',
  'tag',
  'races',
  'streak',
  'horn',
  'pad',
  'dev',
] as const;
/** The optional fields `join` and `create` share: kart, items on/off, a display name, the card and the seat info. */
export function seatFieldsOk(m: Record<string, unknown>): boolean {
  if (m.kart !== undefined && !(isStr(m.kart, 16) && /^[a-z]+$/.test(m.kart))) return false;
  if (m.items !== undefined && typeof m.items !== 'boolean') return false;
  if (m.name !== undefined && !isStr(m.name, MAX_NAME_CHARS)) return false;
  if (m.title !== undefined && !(isStr(m.title, 32) && /^[a-z0-9-]+$/.test(m.title))) return false;
  if (m.flag !== undefined && !(isStr(m.flag, 2) && /^[A-Z]{2}$/.test(m.flag))) return false;
  if (m.pic !== undefined && !(isStr(m.pic, 70) && PIC_REF.test(m.pic))) return false;
  if (m.head !== undefined && !(isStr(m.head, 24) && /^[a-z0-9-]+$/.test(m.head))) return false;
  if (m.mark !== undefined && !(isStr(m.mark, 16) && /^[a-z0-9-]+$/.test(m.mark))) return false;
  if (m.tag !== undefined && !(isStr(m.tag, 3) && /^[A-Z0-9]{0,3}$/.test(m.tag))) return false;
  for (const k of ['races', 'streak'] as const)
    if (m[k] !== undefined && !(Number.isInteger(m[k]) && (m[k] as number) >= 0 && (m[k] as number) <= 999))
      return false;
  if (m.horn !== undefined && !(isStr(m.horn, 32) && HORN_ID.test(m.horn))) return false;
  if (m.pad !== undefined && typeof m.pad !== 'boolean') return false;
  if (m.dev !== undefined && !(DEVICES as readonly unknown[]).includes(m.dev)) return false;
  return true;
}
function seatFields(
  m: Record<string, unknown>,
): { kart?: string; items?: boolean; name?: string } & PlayerCard & SeatInfo {
  return {
    ...(m.kart === undefined ? {} : { kart: m.kart as string }),
    ...(m.items === undefined ? {} : { items: m.items as boolean }),
    ...(m.name === undefined ? {} : { name: m.name as string }),
    ...(m.title === undefined ? {} : { title: m.title as string }),
    ...(m.flag === undefined ? {} : { flag: m.flag as string }),
    ...(m.pic === undefined ? {} : { pic: m.pic as string }),
    ...(m.head === undefined ? {} : { head: m.head as string }),
    ...(m.mark === undefined ? {} : { mark: m.mark as string }),
    ...(m.tag === undefined ? {} : { tag: m.tag as string }),
    ...(m.races === undefined ? {} : { races: m.races as number }),
    ...(m.streak === undefined ? {} : { streak: m.streak as number }),
    ...(m.horn === undefined ? {} : { horn: m.horn as string }),
    ...(m.pad === undefined ? {} : { pad: m.pad as boolean }),
    ...(m.dev === undefined ? {} : { dev: m.dev as SeatInfo['dev'] }),
  };
}

/** Highest valid input bit set: throttle, brake, drift and the item button. */
export const INPUT_BITS_MAX = 15;
export function inputsToBits(i: Inputs): number {
  return (i.throttle ? 1 : 0) | (i.brake ? 2 : 0) | (i.drift ? 4 : 0) | (i.item ? 8 : 0);
}
export function bitsToInputs(steer: number, bits: number): Inputs {
  // `item` is only present while pressed, like sanitizeInputs().
  return {
    steer: steer === 0 ? 0 : steer,
    throttle: (bits & 1) !== 0,
    brake: (bits & 2) !== 0,
    drift: (bits & 4) !== 0,
    ...((bits & 8) !== 0 ? { item: true } : {}),
  };
}

// ------------------------------------------------------------ snapshot packing
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const r7 = (n: number) => Math.round(n * 1e7) / 1e7;

/**
 * Pack one kart into a fixed-order numeric array (field order is the protocol).
 * `items`: an items race appends the kart's item fields; a no-items race keeps the shorter frame.
 */
export function packKart(k: KartState, items = false): number[] {
  const base = [
    r4(k.pos.x),
    r4(k.pos.y),
    r4(k.pos.z),
    r4(k.vel.x),
    r4(k.vel.z),
    r4(k.knock.x),
    r4(k.knock.z),
    r4(k.yaw),
    r4(k.speed),
    r4(k.steer),
    r4(k.boost),
    r4(k.charge),
    r7(k.progress),
    r7(k.total),
    (k.finished ? 1 : 0) |
      (k.airborne ? 2 : 0) |
      (k.bouncedOnce ? 4 : 0) |
      (k.prevThrottle ? 8 : 0) |
      (k.fell ? 16 : 0) |
      (k.prevItem ? 32 : 0),
    k.finishPlace,
    k.finishTick,
    r4(k.contactCooldown),
    r4(k.padCooldown),
    k.onRamp ?? -1,
    r4(k.verticalSpeed),
    k.checkpoint,
    r4(k.stuck),
    r4(k.nitro),
    r4(k.tapWindow),
    r4(k.pinned),
    k.route,
    r4(k.respawn),
    k.plan,
    r4(k.boostPower),
    r4(k.wallTouch),
    r4(k.squashed),
  ];
  if (items)
    base.push(
      k.item,
      k.gold,
      k.hold,
      r4(k.tow),
      k.towTarget,
      r4(k.wash),
      r4(k.jam),
      r4(k.phase),
      r4(k.shield),
      r4(k.guard),
      r4(k.inked),
      r4(k.bubbled),
      k.vr,
      k.fx,
    );
  return base;
}
export const PACKED_KART_FIELDS = 32;
/** Frame length in an items race: the 32 fields plus item, gold, hold, tow, towTarget, wash, jam, phase, shield, guard, inked, bubbled, vr, fx. */
export const PACKED_KART_FIELDS_ITEMS = 46;
/**
 * Frame lengths unpackKart() still decodes: items race, no-items race, then the frames from before `squashed`
 * (45 items, 31 none), 30 (no wall scrape), 29 (no boost power), 26 (no routes), 25 (no anti-wedge), 23 (no
 * double-tap boost), 22 (no urchin `stuck`).
 */
const ACCEPTED_KART_FIELDS: readonly number[] = [
  PACKED_KART_FIELDS_ITEMS,
  PACKED_KART_FIELDS,
  45,
  31,
  30,
  29,
  26,
  25,
  23,
  22,
];

export function unpackKart(p: readonly number[], kartId: string, driver: DriverKind): KartState {
  // Older frames still decode; fields they lack take their neutral defaults.
  if (!ACCEPTED_KART_FIELDS.includes(p.length)) throw new Error('bad packed kart');
  const f = p[14];
  // Frames from before `squashed` have the item fields one place earlier.
  const squashed = p.length === PACKED_KART_FIELDS || p.length === PACKED_KART_FIELDS_ITEMS,
    i = squashed ? 32 : 31;
  return {
    kartId,
    driver,
    pos: { x: p[0], y: p[1], z: p[2] },
    vel: { x: p[3], y: 0, z: p[4] },
    knock: { x: p[5], y: 0, z: p[6] },
    yaw: p[7],
    speed: p[8],
    steer: p[9],
    boost: p[10],
    charge: p[11],
    progress: p[12],
    total: p[13],
    finished: (f & 1) !== 0,
    airborne: (f & 2) !== 0,
    bouncedOnce: (f & 4) !== 0,
    prevThrottle: (f & 8) !== 0,
    fell: (f & 16) !== 0,
    finishPlace: p[15],
    finishTick: p[16],
    contactCooldown: p[17],
    padCooldown: p[18],
    onRamp: p[19] < 0 ? null : p[19],
    verticalSpeed: p[20],
    checkpoint: p[21],
    stuck: p[22] ?? 0,
    nitro: p[23] ?? 0,
    tapWindow: p[24] ?? 0,
    pinned: p[25] ?? 0,
    route: p[26] ?? 0,
    respawn: p[27] ?? 0,
    plan: p[28] ?? -1,
    boostPower: p[29] ?? 1,
    wallTouch: p[30] ?? 0,
    squashed: squashed ? p[31] : 0,
    // Item fields: only an items race sends them; otherwise the kart holds nothing.
    ...neutralItemState(),
    ...(p.length >= 45
      ? {
          item: p[i],
          gold: p[i + 1],
          hold: p[i + 2],
          tow: p[i + 3],
          towTarget: p[i + 4],
          wash: p[i + 5],
          jam: p[i + 6],
          phase: p[i + 7],
          shield: p[i + 8],
          guard: p[i + 9],
          inked: p[i + 10],
          bubbled: p[i + 11],
          vr: p[i + 12],
          fx: p[i + 13],
          prevItem: (f & 32) !== 0,
        }
      : {}),
  };
}

/** Numbers per drop in a snapshot's `dr`: kind, x, y, z, ox, oy, oz, owner, born, live, until, gold. */
export const DROP_FIELDS = 12;
/** The items part of a snapshot (pickups and drops); empty for a no-items race. */
export function packItemState(race: RaceState): Pick<SnapshotMsg, 'pk' | 'dr'> {
  if (!race.items) return {};
  return {
    pk: race.pickups.map((row) => row.map((p) => p.back)),
    ...(race.drops.length
      ? {
          dr: race.drops.flatMap((d) => [
            d.kind,
            r4(d.x),
            r4(d.y),
            r4(d.z),
            r4(d.ox),
            r4(d.oy),
            r4(d.oz),
            d.owner,
            d.born,
            d.live,
            d.until,
            d.gold,
          ]),
        }
      : {}),
  };
}

/** Rebuild a full RaceState from a snapshot plus the race's static config. */
export function raceFromSnapshot(s: SnapshotMsg, start: StartMsg, track: TrackDef): RaceState {
  const items = start.items === true;
  const pickups: RaceState['pickups'] = [],
    drops: DropState[] = [];
  if (items) {
    const rows = track.itemRows?.length ?? 0;
    // A snapshot without a row (should not happen in an items race) falls back to every pickup on the road.
    for (let row = 0; row < rows; row++)
      pickups.push(Array.from({ length: PICKUPS_PER_ROW }, (_, i) => ({ back: s.pk?.[row]?.[i] ?? 0 })));
    const dr = s.dr ?? [];
    for (let i = 0; i + DROP_FIELDS <= dr.length; i += DROP_FIELDS)
      drops.push({
        kind: dr[i],
        x: dr[i + 1],
        y: dr[i + 2],
        z: dr[i + 3],
        ox: dr[i + 4],
        oy: dr[i + 5],
        oz: dr[i + 6],
        owner: dr[i + 7],
        born: dr[i + 8],
        live: dr[i + 9],
        until: dr[i + 10],
        gold: dr[i + 11],
      });
  }
  const karts = s.p.map((p, i) => unpackKart(p, start.kartIds[i], start.drivers[i]));
  // Pump: the pace in force follows from how far the leader has got (the snapshot does not carry it).
  const steps = start.paceSteps ?? [];
  const pace = steps.length
    ? steps[Math.min(steps.length - 1, Math.max(0, Math.floor(leaderTotal({ karts }))))]
    : (start.pace ?? BASE_PACE);
  return {
    track,
    tick: s.k,
    laps: start.laps,
    difficulty: 'hard',
    pace,
    paceSteps: [...steps],
    rngState: s.r >>> 0,
    finishCount: s.f,
    finished: s.fin === 1,
    stormTick: s.st ?? -1,
    wakeTick: s.wk ?? -1,
    wakeClock: s.wc ?? -1,
    items,
    itemSeed: items ? seedToState(start.seed) : 0,
    pickups,
    drops,
    karts,
    events: [],
  };
}

// ------------------------------------------------------------ race events (2026-11-24)
/**
 * Race events on the wire, so online clients hear and see what the server's race did (item hits, rivals' items,
 * bumps, a Pump step, the Yeti waking). Codes are positions in this list: append only, never reorder.
 * 'drift' and 'boost' are not sent: they fire every tick, and clients read them off the karts' state instead.
 */
export const WIRE_EVENTS: readonly RaceEventType[] = [
  'padBoost',
  'driftBoost',
  'manualBoost',
  'impact',
  'landing',
  'stuck',
  'slick',
  'fall',
  'respawn',
  'scrape',
  'storm',
  'wake',
  'itemPickup',
  'itemUse',
  'towEnd',
  'itemHit',
  'shieldPop',
  'dropLand',
  'bump',
  'pump',
  'squash',
];
const WIRE_CODE = new Map<RaceEventType, number>(WIRE_EVENTS.map((t, i) => [t, i]));
/** At most this many events in one snapshot (a pile-up cannot make a frame balloon). */
export const MAX_WIRE_EVENTS = 64;
/** Appends the events worth sending to `out` as [code, kart, intensity] triples (intensity to 2 decimals). */
export function packEvents(events: readonly RaceEvent[], out: number[]): void {
  for (const e of events) {
    const c = WIRE_CODE.get(e.type);
    if (c === undefined || out.length >= MAX_WIRE_EVENTS * 3) continue;
    out.push(c, e.kart, Math.round(e.intensity * 100) / 100);
  }
}
/** A snapshot's events back into RaceEvents (anything malformed or unknown is skipped). */
export function unpackEvents(ev: unknown, kartCount: number): RaceEvent[] {
  if (!Array.isArray(ev)) return [];
  const out: RaceEvent[] = [];
  for (let i = 0; i + 2 < ev.length && out.length < MAX_WIRE_EVENTS; i += 3) {
    const [c, kart, intensity] = [ev[i], ev[i + 1], ev[i + 2]];
    const type = typeof c === 'number' ? WIRE_EVENTS[c] : undefined;
    if (
      !type ||
      !Number.isInteger(kart) ||
      kart < -1 ||
      kart >= kartCount ||
      typeof intensity !== 'number' ||
      !Number.isFinite(intensity)
    )
      continue;
    out.push({ type, kart, intensity });
  }
  return out;
}
