// online mode (2026-11-06): no blockchain at all. Any signed-in wallet is seated in an off-chain
// lobby; no payment is taken and nobody wins money.
//
// picks its track and takes the first seat; it is listed for others to join until its race starts. A
// wallet sits in one open game at a time, and a game nobody is left in closes.
import crypto from 'node:crypto';
import { LOBBY_STATUS, type ChainClient, type LobbyInfo, type LockResult } from './types.ts';
import { normalizeAddress } from '../resultMessage.ts';

export type FreeChainOptions = {
  /** Seats per game (karts per race). */
  maxSeats: number;
  /** Most games that may be open at once (a new one is refused beyond this). */
  maxOpen?: number;
  /** Wallets that may never be seated. */
  banned?: string[];
  now?: () => number;
};

export class FreeChain implements ChainClient {
  readonly arenaId = '0x' + 'f'.repeat(64);
  private readonly lobbies = new Map<string, LobbyInfo>();
  private readonly banned: Set<string>;
  private nextRaceId = 1n;
  private counter = 0;
  private readonly now: () => number;
  private readonly opts: FreeChainOptions;
  constructor(opts: FreeChainOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
    this.banned = new Set((opts.banned ?? []).map(normalizeAddress));
  }
  isBanned(address: string) {
    return this.banned.has(normalizeAddress(address));
  }
  private openGames() {
    return [...this.lobbies.values()].filter((l) => l.status === LOBBY_STATUS.open);
  }

  /** Take `a` out of every open game except `keep`; a game left empty closes. */
  private leaveOthers(a: string, keep?: LobbyInfo) {
    for (const o of this.openGames())
      if (o !== keep && o.players.includes(a)) {
        o.players = o.players.filter((p) => p !== a);
        if (o.players.length === 0) this.lobbies.delete(o.lobbyId);
      }
  }

  async openGame(creator: string, trackId: string) {
    const a = normalizeAddress(creator);
    if (this.banned.has(a)) return null;
    // One seat per wallet: creating a game leaves any other the wallet was waiting in.
    this.leaveOthers(a);
    if (this.openGames().length >= (this.opts.maxOpen ?? 50)) return null;
    const lobbyId =
      '0x' + crypto.createHash('sha256').update(`suikart-free:${++this.counter}:${crypto.randomUUID()}`).digest('hex');
    const l: LobbyInfo = {
      lobbyId,
      arenaId: this.arenaId,
      tier: 0,
      entry: 0n,
      status: LOBBY_STATUS.open,
      players: [a],
      createdAtMs: this.now(),
      raceId: 0n,
      coinType: 'free',
      trackId,
    };
    this.lobbies.set(lobbyId, l);
    // Forget finished games so memory stays bounded.
    for (const [k, v] of this.lobbies)
      if (v.status !== LOBBY_STATUS.open && this.now() - v.createdAtMs > 3600_000) this.lobbies.delete(k);
    return { ...l, players: [...l.players] };
  }

  async listOpenLobbies() {
    return this.openGames()
      .filter((l) => l.players.length > 0)
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
      .map((l) => ({ ...l, players: [...l.players] }));
  }

  async getLobby(lobbyId: string) {
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    return l ? { ...l, players: [...l.players] } : null;
  }

  async autoSeat(lobbyId: string, address: string) {
    const l = this.lobbies.get(normalizeAddress(lobbyId)),
      a = normalizeAddress(address);
    if (!l || l.status !== LOBBY_STATUS.open || this.banned.has(a) || l.players.includes(a)) return;
    if (l.players.length >= this.opts.maxSeats) return;
    this.leaveOthers(a, l);
    l.players.push(a);
  }

  async unseat(lobbyId: string, address: string) {
    const l = this.lobbies.get(normalizeAddress(lobbyId)),
      a = normalizeAddress(address);
    if (!l || l.status !== LOBBY_STATUS.open) return;
    l.players = l.players.filter((p) => p !== a);
    if (l.players.length === 0) this.lobbies.delete(l.lobbyId);
  }

  /** Called by the room when the race starts: the game leaves the list. */
  async lock(lobbyId: string): Promise<LockResult> {
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    if (!l) throw new Error('no lobby');
    if (l.status !== LOBBY_STATUS.open) throw new Error('ENotOpen');
    if (l.players.length < 1) throw new Error('ENotEnoughPlayers');
    l.status = LOBBY_STATUS.locked;
    l.raceId = this.nextRaceId++;
    return { raceId: l.raceId, players: [...l.players], digest: 'free-' + l.raceId };
  }

  /** races pay nobody; this only marks the local lobby finished. */
  async settle(lobbyId: string): Promise<{ digest: string }> {
    const l = this.lobbies.get(normalizeAddress(lobbyId));
    if (l) l.status = LOBBY_STATUS.settled;
    return { digest: 'free' };
  }
}
