// Server configuration. Secrets are read from files (preferred) or env vars,
// held only as KeyObjects / Keypairs, and never logged.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { keyFromSeed } from './resultMessage.ts';
import { COUNTDOWN_SECONDS } from '../../shared/sim/countdown.ts';

export type RoomConfig = {
  trackId: string;
  laps: number;
  difficulty: 'hard';
  maxKarts: number;
  /** Lock this long after `minHumans` humans are seated+connected, unless all seats fill first. */
  fillCountdownMs: number;
  /** Pre-race countdown (sim does not advance). */
  countdownMs: number;
  /** Wall-clock ms per sim tick (1000/60 in production; smaller in tests). */
  tickMs: number;
  snapshotEveryTicks: number;
  /** Repeat a player's last input for this many ticks when none arrive, then neutral. */
  inputRepeatTicks: number;
  /** Max queued (future) inputs per player; older ones are dropped. */
  inputQueueMax: number;
  reconnectGraceMs: number;
  /** Race hard cap in ticks (humans still racing are then ranked by progress). */
  maxRaceTicks: number;
  /**
   * Owner, 2026-11-28: "auto kick people out of the multiplayer if they go idle, or maybe a minute after everyone else
   * finishes". `idleKickTicks`: a racer who presses nothing for this long is taken out (a DNF) and their socket
   * closed, with a warning `idleWarnTicks` in. `finishCutoffTicks`: once every other human is in, the last one racing
   * has this long to finish (RaceSetup.cutoffTicks). Absent: the defaults below (30 s, 20 s, 60 s); 0 turns one off.
   */
  idleKickTicks?: number;
  idleWarnTicks?: number;
  finishCutoffTicks?: number;
  /** How often to re-read the lobby from chain while waiting. */
  lobbyPollMs: number;
  /** Do not try to lock a lobby older than this (contract rejects at 10 min). */
  maxLobbyAgeMs: number;
  settleRetries: number;
  /** Connected seated humans needed before the fill countdown starts (2: a race needs someone to race). */
  minHumans: number;
  /** Online mode: the result is neither signed nor settled. */
  free: boolean;
  items: boolean;
  commentary?: boolean;
  regMood?: 'larrikin' | 'knackered' | 'nerd';
  session?: boolean;
  voteMs?: number;
  sessionMaxRaces?: number;
  voteTracks?: readonly string[];
  /** How long the room stays after the results (ms, default 10 s). */
  closeAfterMs?: number;
  /**
   * The longest a race waits for every racer's game to say it has the track loaded (ms): `readyFirstMs` as the lobby
   * locks (default 12 s; the waiting room loads it early), `readyNextMs` for a session's next race (default 25 s, the
   * picked track loads after the vote). 0: don't wait.
   */
  readyFirstMs?: number;
  readyNextMs?: number;
};

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  trackId: 'coral-city-circuit',
  laps: 3,
  difficulty: 'hard',
  maxKarts: 6,
  fillCountdownMs: 45_000,
  countdownMs: COUNTDOWN_SECONDS * 1000,
  tickMs: 1000 / 60,
  snapshotEveryTicks: 3,
  inputRepeatTicks: 15,
  inputQueueMax: 8,
  reconnectGraceMs: 30_000,
  maxRaceTicks: 60 * 60 * 6,
  lobbyPollMs: 2_000,
  maxLobbyAgeMs: 9 * 60_000,
  settleRetries: 5,
  minHumans: 2,
  free: false,
  items: true,
};

export type NetConfig = {
  port: number;
  host: string;
  /** Shown in the sign-in message; must match what the client displays. */
  authDomain: string;
  challengeTtlMs: number;
  sessionTtlMs: number;
  maxMessageBytes: number;
  /** Per connection: all messages. */
  msgRatePerSec: number;
  msgBurst: number;
  /** Per IP: auth attempts (challenge requests + signatures). */
  authRatePerSec: number;
  authBurst: number;
  maxConnsPerIp: number;
  /** Malformed / rate-limited / out-of-order messages tolerated before a kick. */
  maxViolations: number;
  /** Unauthenticated connections are closed after this long. */
  authTimeoutMs: number;
  /** Allowed browser Origins (empty = allow any, for non-browser clients/tests). */
  allowedOrigins: string[];
  /** Wallets refused at sign-in (normalised 0x + 64 hex). */
  bannedAddresses: string[];
};

export const DEFAULT_NET_CONFIG: NetConfig = {
  port: 8787,
  host: '0.0.0.0',
  authDomain: 'suikart.local',
  challengeTtlMs: 120_000,
  sessionTtlMs: 15 * 60_000,
  maxMessageBytes: 1024,
  msgRatePerSec: 90,
  msgBurst: 180,
  authRatePerSec: 0.5,
  authBurst: 6,
  maxConnsPerIp: 8,
  maxViolations: 30,
  authTimeoutMs: 30_000,
  allowedOrigins: [],
  bannedAddresses: [],
};

/** Read a secret from FOO_FILE (path) or FOO (inline). Never echoes the value. */
export function readSecret(name: string, env = process.env): string | undefined {
  const file = env[name + '_FILE'];
  if (file) {
    const st = fs.statSync(file);
    if ((st.mode & 0o077) !== 0) throw new Error(`${name}_FILE must not be group/world readable (chmod 600)`);
    return fs.readFileSync(file, 'utf8').trim();
  }
  return env[name]?.trim() || undefined;
}

/**
 * Result-signing key. Accepts a PKCS#8 PEM, or 32-byte seed as hex / base64.
 * (Separate from the operator key: the contract README requires that.)
 */
export function loadSigningKey(env = process.env): crypto.KeyObject {
  const v = readSecret('SUIKART_RESULT_KEY', env);
  if (!v) throw new Error('SUIKART_RESULT_KEY(_FILE) is not set');
  let key: crypto.KeyObject;
  if (v.includes('BEGIN')) key = crypto.createPrivateKey(v);
  else if (/^(0x)?[0-9a-fA-F]{64}$/.test(v)) key = keyFromSeed(Buffer.from(v.replace(/^0x/, ''), 'hex'));
  else key = keyFromSeed(Buffer.from(v, 'base64'));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('SUIKART_RESULT_KEY must be ed25519');
  return key;
}
