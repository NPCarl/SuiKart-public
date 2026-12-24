// In-memory ChainClient that mirrors the lobby rules the server depends on
// (seating, lock preconditions, race_id counter, single settlement with an
// ed25519 check against the configured server pubkey). For tests and the
// local dev server only.
import crypto from 'node:crypto';
import { LOBBY_STATUS, type ChainClient, type LobbyInfo, type LockResult } from './types.ts';
import { normalizeAddress, resultMessage } from '../resultMessage.ts';

export class MockChain implements ChainClient {
  readonly arenaId: string;
  readonly lobbies = new Map<string, LobbyInfo>();
  readonly settlements: { lobbyId: string; winner: string; signature: Buffer }[] = [];
  lockCalls = 0;
  settleCalls = 0;
  private nextRaceId = 1n;
  private serverPub: crypto.KeyObject | null = null;
  /** Optional hook to make lock/settle fail (simulate RPC outage). */
  failLock = false;
  failSettle = false;
  private readonly now: () => number;
  constructor(arenaId = '0x' + 'a1'.repeat(32), now: () => number = Date.now) {
    this.now = now;
    this.arenaId = normalizeAddress(arenaId);
  }
  setServerPubkey(pub: crypto.KeyObject) {
    this.serverPub = pub;
  }
  createLobby(lobbyId: string, players: string[], tier = 0, entry = 1_000_000_000n): LobbyInfo {
    const l: LobbyInfo = {
      lobbyId: normalizeAddress(lobbyId),
      arenaId: this.arenaId,
      tier,
      entry,
      status: LOBBY_STATUS.open,
      players: players.map(normalizeAddress),
      createdAtMs: this.now(),
      raceId: 0n,
      coinType: '0x2::sui::SUI',
    };
    this.lobbies.set(l.lobbyId, l);
    return l;
  }
  join(lobbyId: string, player: string) {
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    if (!l || l.status !== LOBBY_STATUS.open) throw new Error('ENotOpen');
    if (l.players.length >= 6) throw new Error('ELobbyFull');
    const p = normalizeAddress(player);
    if (l.players.includes(p)) throw new Error('EAlreadyJoined');
    l.players.push(p);
  }
  leave(lobbyId: string, player: string) {
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    if (!l || l.status !== LOBBY_STATUS.open) throw new Error('ENotOpen');
    l.players = l.players.filter((p) => p !== normalizeAddress(player));
    if (l.players.length === 0) l.status = LOBBY_STATUS.refunded;
  }
  async getLobby(lobbyId: string) {
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    return l ? { ...l, players: [...l.players] } : null;
  }
  async lock(lobbyId: string): Promise<LockResult> {
    this.lockCalls++;
    if (this.failLock) throw new Error('mock lock failure');
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    if (!l) throw new Error('no lobby');
    if (l.status !== LOBBY_STATUS.open) throw new Error('ENotOpen');
    if (l.players.length < 2) throw new Error('ENotEnoughPlayers');
    if (this.now() - l.createdAtMs >= 10 * 60_000) throw new Error('ELobbyExpired');
    if (!this.serverPub) throw new Error('EServerKeyNotSet');
    l.status = LOBBY_STATUS.locked;
    l.raceId = this.nextRaceId++;
    return { raceId: l.raceId, players: [...l.players], digest: 'mock-lock-' + l.raceId };
  }
  async settle(lobbyId: string, winner: string, signature: Uint8Array) {
    this.settleCalls++;
    if (this.failSettle) throw new Error('mock settle failure');
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    if (!l) throw new Error('no lobby');
    if (l.status !== LOBBY_STATUS.locked) throw new Error('ENotLocked');
    const w = normalizeAddress(winner);
    if (!l.players.includes(w)) throw new Error('ENotPlayer');
    const msg = resultMessage(this.arenaId, l.lobbyId, l.raceId, w);
    if (!this.serverPub || !crypto.verify(null, msg, this.serverPub, Buffer.from(signature)))
      throw new Error('EBadSignature');
    l.status = LOBBY_STATUS.settled;
    this.settlements.push({ lobbyId: l.lobbyId, winner: w, signature: Buffer.from(signature) });
    return { digest: 'mock-settle-' + l.raceId };
  }
}
