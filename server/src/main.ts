// Entry point. online mode only: no blockchain, no settlement. Players sign in
// with their Sui wallet (a signed message, no transaction, no gas) and
// create or join games; the server runs the shared simulation.
import path from 'node:path';
import crypto from 'node:crypto';
import { RaceServer } from './server.ts';
import { DEFAULT_NET_CONFIG, DEFAULT_ROOM_CONFIG } from './config.ts';
import { SignLedger } from './signLedger.ts';
import { Settlement } from './settlement.ts';
import { BadgeClaimSigner } from './badge.ts';
import { readSecret } from './config.ts';
import { keyFromSeed } from './resultMessage.ts';
import { FreeChain } from './chain/freeChain.ts';
import { trackIds, canonicalTrackId } from '../../shared/net/trackRegistry.ts';
import { log } from './log.ts';
import { nftVerifier } from '../../shared/net/nftCheck.ts';

const env = process.env;
const dataDir = path.resolve(env.SUIKART_DATA_DIR ?? './data');
const banned = (env.SUIKART_BANNED ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// races sign nothing, so no result key is needed: a throwaway key keeps
// the (unused in online mode) settlement plumbing uniform.
const key = crypto.generateKeyPairSync('ed25519').privateKey;

// Badge attestation key: SUIKART_BADGE_KEY_FILE (PEM, mode 600) or
// SUIKART_BADGE_KEY (hex seed / base64). Only when SUIKART_BADGE_REGISTRY
// is also set does the server sign podium badge claims; otherwise no claims.
function loadBadgeSigner(dataDir: string): BadgeClaimSigner | undefined {
  const registry = env.SUIKART_BADGE_REGISTRY?.trim();
  if (!registry) return undefined;
  const v = readSecret('SUIKART_BADGE_KEY', env);
  if (!v) throw new Error('SUIKART_BADGE_KEY(_FILE) is not set but SUIKART_BADGE_REGISTRY is');
  let badgeKey: crypto.KeyObject;
  if (v.includes('BEGIN')) badgeKey = crypto.createPrivateKey(v);
  else if (/^(0x)?[0-9a-fA-F]{64}$/.test(v)) badgeKey = keyFromSeed(Buffer.from(v.replace(/^0x/, ''), 'hex'));
  else badgeKey = keyFromSeed(Buffer.from(v, 'base64'));
  if (badgeKey.asymmetricKeyType !== 'ed25519') throw new Error('SUIKART_BADGE_KEY must be ed25519');
  return new BadgeClaimSigner(badgeKey, registry, dataDir);
}

const maxOpen = Math.min(500, Math.max(1, Math.round(Number(env.SUIKART_MAX_GAMES ?? 50)) || 50));
const chain = new FreeChain({ maxSeats: DEFAULT_ROOM_CONFIG.maxKarts, maxOpen, banned });
log.info('online mode: player-created games, no settlement', { tracks: trackIds(), maxOpen });

const server = new RaceServer({
  chain,
  settlement: new Settlement(chain, key, new SignLedger(dataDir)),
  badge: loadBadgeSigner(dataDir),
  room: {
    ...DEFAULT_ROOM_CONFIG,
    fillCountdownMs: Number(env.SUIKART_FILL_COUNTDOWN_MS ?? DEFAULT_ROOM_CONFIG.fillCountdownMs),
    // Test servers: shorter races (1-3 laps; race time cap in seconds, 30 s to 10 min).
    laps: Math.min(
      3,
      Math.max(1, Math.round(Number(env.SUIKART_LAPS ?? DEFAULT_ROOM_CONFIG.laps)) || DEFAULT_ROOM_CONFIG.laps),
    ),
    maxRaceTicks: env.SUIKART_MAX_RACE_SECONDS
      ? Math.min(600, Math.max(30, Number(env.SUIKART_MAX_RACE_SECONDS) || 360)) * 60
      : DEFAULT_ROOM_CONFIG.maxRaceTicks,
    trackId: canonicalTrackId(env.SUIKART_TRACK_ID ?? DEFAULT_ROOM_CONFIG.trackId),
    // Items are on unless SUIKART_ITEMS=off; a lobby's opener can still choose per lobby.
    items: (env.SUIKART_ITEMS ?? 'on') !== 'off',
    // a lone tester race the CPUs.
    free: true,
    minHumans: Math.min(6, Math.max(1, Math.round(Number(env.SUIKART_MIN_HUMANS ?? 2)) || 2)),
  },
  net: {
    ...DEFAULT_NET_CONFIG,
    authDomain: env.SUIKART_AUTH_DOMAIN ?? DEFAULT_NET_CONFIG.authDomain,
    allowedOrigins: (env.SUIKART_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean),
    bannedAddresses: banned,
  },
  logDir: path.join(dataDir, 'races'),
  // NFT profile pictures are checked on Sui mainnet (SUIKART_NFT_PICTURES=off turns the check, and NFT pictures, off).
  ...(env.SUIKART_NFT_PICTURES === 'off' ? {} : { verifyNft: nftVerifier() }),
});
const port = await server.listen(Number(env.PORT ?? DEFAULT_NET_CONFIG.port), env.HOST ?? DEFAULT_NET_CONFIG.host);
log.info('race server listening', { port, chain: 'free' });
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    void server.close().then(() => process.exit(0));
  });
