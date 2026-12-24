// Lobby store. The race server reads a lobby, locks it, learns its race_id
// and marks it settled. Production uses FreeChain (no blockchain); tests
// use MockChain, an in-memory store with the same shape.

export const LOBBY_STATUS = { open: 0, locked: 1, settled: 2, refunded: 3 } as const;
export type LobbyStatus = (typeof LOBBY_STATUS)[keyof typeof LOBBY_STATUS];

export type LobbyInfo = {
  lobbyId: string;
  arenaId: string;
  tier: number;
  entry: bigint;
  status: LobbyStatus;
  /** Seated addresses, normalised 0x + 64 lowercase hex. */
  players: string[];
  createdAtMs: number;
  /** 0 until locked. */
  raceId: bigint;
  coinType: string;
  /** Track for this lobby (online mode: the one its creator chose). Absent = the server's configured track. */
  trackId?: string;
};

export type LockResult = { raceId: bigint; players: string[]; digest: string };

export interface ChainClient {
  readonly arenaId: string;
  /** Current on-chain state of a lobby, or null if it does not exist / is not a SuiKart lobby of our arena. */
  getLobby(lobbyId: string): Promise<LobbyInfo | null>;
  /** Lock the lobby. Resolves with the race_id. */
  lock(lobbyId: string): Promise<LockResult>;
  /** Mark the lobby settled. */
  settle(lobbyId: string, winner: string, signature: Uint8Array): Promise<{ digest: string }>;
  /** online mode only: seat a signed-in wallet in an open lobby (no payment). */
  autoSeat?(lobbyId: string, address: string): Promise<void>;
  /** online mode only: the open games (each has at least one player), oldest first. */
  listOpenLobbies?(): Promise<LobbyInfo[]>;
  /** online mode only: open a new game on `trackId` with `creator` in its first seat. Null when no more games may open. */
  openGame?(creator: string, trackId: string): Promise<LobbyInfo | null>;
  /** online mode only: a wallet gives up its seat in a game that has not started. An empty game closes. */
  unseat?(lobbyId: string, address: string): Promise<void>;
}
