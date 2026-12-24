// Bindings and settings of the race Worker (wrangler.jsonc). The variable names match the Node server's
// (server/README.md, "Environment") wherever the meaning is the same.
import type { RaceRoomDO } from './raceRoom.ts';
import type { BadgeLedger } from './badgeLedger.ts';
import type { LobbyDirectoryDO } from './lobbyDirectory.ts';

export interface Env {
  RACE_ROOM: DurableObjectNamespace<RaceRoomDO>;
  /** The one lobby directory (sign-in, the list of games, create). */
  LOBBY_DIRECTORY: DurableObjectNamespace<LobbyDirectoryDO>;
  BADGE_LEDGER: DurableObjectNamespace<BadgeLedger>;
  /** The Sui RPC URL used for zkLogin/social verification. */
  SUIKART_RPC_URL?: string;
  /** Optional Sui GraphQL URL override (defaults to mainnet GraphQL). */
  SUI_GRAPHQL_URL?: string;
  /** Network the RPC URL belongs to (mainnet | testnet | devnet). Defaults to testnet. */
  SUIKART_SUI_NETWORK?: string;
  /** Shinami access keys (wrangler secrets in production, .dev.vars locally). */
  SHINAMI_WALLET_KEY?: string;
  SHINAMI_PROVER_KEY?: string;
  SHINAMI_GAS_KEY?: string;
  BADGE_CLAIM_KEY?: string;
  BADGE_REGISTRY_ID?: string;
  BADGE_PUBKEY?: string;
  SHINAMI_REGION?: string;
  /** Emergency sponsorship kill switch. Must be "1" with all budget vars explicitly configured to sponsor. */
  SPONSORSHIP_ENABLED?: string;
  /** Maximum gas budget per sponsored trophy transaction, in MIST. */
  SPONSOR_MAX_GAS_BUDGET_MIST?: string;
  /** Maximum cumulative sponsored gas per wallet across all trophies, in MIST. */
  SPONSOR_WALLET_LIMIT_MIST?: string;
  /** Maximum global sponsored gas per UTC day, in MIST. */
  SPONSOR_DAILY_LIMIT_MIST?: string;
  /** Maximum global cumulative sponsored gas across all time, in MIST. */
  SPONSOR_TOTAL_LIMIT_MIST?: string;
  /** Minimum remaining Shinami fund balance required to continue sponsoring, in MIST. */
  SPONSOR_MIN_FUND_BALANCE_MIST?: string;
  /** Most games open at once (default 50). */
  SUIKART_MAX_OPEN_GAMES?: string;
  SUIKART_AUTH_DOMAIN?: string;
  SUIKART_ALLOWED_ORIGINS?: string;
  SUIKART_BANNED?: string;
  SUIKART_FILL_COUNTDOWN_MS?: string;
  SUIKART_LAPS?: string;
  SUIKART_MAX_RACE_SECONDS?: string;
  SUIKART_ITEMS?: string;
  /** Reg Ledger, the race commentator: on unless 'off'. SUIKART_REG_MOOD pins his mood (larrikin, knackered, nerd). */
  SUIKART_COMMENTATOR?: string;
  SUIKART_REG_MOOD?: string;
  /** Sessions (a vote after each race, then the same room races again): on unless 'off'. */
  SUIKART_SESSIONS?: string;
  /** Humans needed before a race can start (default 2). Tests only: 1 lets a lone player race the CPUs. */
  SUIKART_MIN_HUMANS?: string;
  SUIKART_TRACK_ID?: string;
  SUIKART_IDLE_KICK_SECONDS?: string;
  SUIKART_LOG_LEVEL?: string;
  /** Sign-in attempts allowed in a burst from one IP (default 24, lobbyDirectory.ts RACE_AUTH_BURST). Local tests raise it. */
  SUIKART_AUTH_BURST?: string;
  /** Open sockets from one IP, per object (default 32, RACE_CONNS_PER_IP): shared addresses (schools, carriers). */
  SUIKART_MAX_CONNS_PER_IP?: string;
  /** "1" in the proof build: ?track= picks a room's track and GET /room/<id>/log serves its race log. */
  SUIKART_PROOF?: string;
}

/** A number setting: `fallback` when it is unset, empty or not a finite number. */
export const envNumber = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : fallback;
};
