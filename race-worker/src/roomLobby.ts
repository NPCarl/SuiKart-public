// The lobby of one  race room, held by that room's Durable Object. It stands where the Node
// server's FreeChain stands (server/src/chain/freeChain.ts): any signed-in wallet takes a seat, nothing is
// paid, locked on chain or settled. One object is one lobby and one race; a finished room stays finished.
import { LOBBY_STATUS, type ChainClient, type LobbyInfo, type LockResult } from '../../server/src/chain/types.ts';
import { normalizeAddress } from '../../server/src/resultMessage.ts';

export class RoomLobby implements ChainClient {
  readonly arenaId = '0x' + 'f'.repeat(64);
  private readonly lobby: LobbyInfo;
  private readonly maxSeats: number;
  private readonly banned: ReadonlySet<string>;
  constructor(opts: { lobbyId: string; trackId: string; maxSeats: number; banned: ReadonlySet<string>; now: number }) {
    this.maxSeats = opts.maxSeats;
    this.banned = opts.banned;
    this.lobby = {
      lobbyId: opts.lobbyId,
      arenaId: this.arenaId,
      tier: 0,
      entry: 0n,
      status: LOBBY_STATUS.open,
      players: [],
      createdAtMs: opts.now,
      raceId: 0n,
      coinType: 'free',
      trackId: opts.trackId,
    };
  }
  get lobbyId() {
    return this.lobby.lobbyId;
  }
  get status() {
    return this.lobby.status;
  }
  get trackId() {
    return this.lobby.trackId!;
  }
  /** Who holds a seat, in the order they sat down. */
  get players() {
    return [...this.lobby.players];
  }
  private mine(lobbyId: string) {
    return normalizeAddress(lobbyId) === this.lobby.lobbyId;
  }
  private copy(): LobbyInfo {
    return { ...this.lobby, players: [...this.lobby.players] };
  }

  async getLobby(lobbyId: string) {
    return this.mine(lobbyId) ? this.copy() : null;
  }

  async autoSeat(lobbyId: string, address: string) {
    const a = normalizeAddress(address),
      l = this.lobby;
    if (!this.mine(lobbyId) || l.status !== LOBBY_STATUS.open || this.banned.has(a) || l.players.includes(a)) return;
    if (l.players.length < this.maxSeats) l.players.push(a);
  }

  /**
   * A wallet that leaves or disconnects before the race starts gives its seat back (a room has no other lobby to
   * move to). The shared Room calls this itself in online mode (ChainClient.unseat), so the queue it shows is who is
   * really there.
   */
  async unseat(lobbyId: string, address: string) {
    const a = normalizeAddress(address);
    if (this.mine(lobbyId) && this.lobby.status === LOBBY_STATUS.open)
      this.lobby.players = this.lobby.players.filter((p) => p !== a);
  }

  async lock(lobbyId: string): Promise<LockResult> {
    const l = this.lobby;
    if (!this.mine(lobbyId)) throw new Error('no lobby');
    if (l.status !== LOBBY_STATUS.open) throw new Error('ENotOpen');
    if (l.players.length < 1) throw new Error('ENotEnoughPlayers');
    l.status = LOBBY_STATUS.locked;
    l.raceId = 1n;
    return { raceId: l.raceId, players: [...l.players], digest: 'free-' + l.lobbyId.slice(2, 14) };
  }

  /** Nothing to settle: races pay nobody. */
  async settle(): Promise<{ digest: string }> {
    this.lobby.status = LOBBY_STATUS.settled;
    return { digest: 'free' };
  }
}
