// Worker front door for the race server. It routes room requests, the lobby directory, the zkLogin
// Shinami proxy (wallet + prover only), and authenticated server-side trophy gas sponsorship.
//
//   GET  /healthz                 -> "ok"
//   GET  /lobby                   -> WebSocket to the lobby directory: sign-in, the list of games, create a game
//   GET  /room/<lobby id>         -> WebSocket (the protocol in shared/net/protocol.ts)
//   GET  /room/<lobby id>/log     -> the room's race log as JSON lines (proof build only)
//   GET  /room/<lobby id>/replay  -> re-runs that log inside this runtime and reports whether it matches (proof build only)
//   GET  /exact-math              -> the sim's math fingerprint as computed in this runtime (proof build only)
//   POST /trophy/sponsor          -> authenticated server-built, budget-capped Shinami gas sponsorship for trophy claims
//   POST /trophy/confirm          -> verifies on-chain trophy execution and records actual gas / ownership
//
// <lobby id> is 0x + 64 lowercase hex, the same shape as a lobby id.
import { exactMathFingerprint, EXACT_MATH_FINGERPRINT } from '../../shared/sim/exactMathFingerprint.ts';
import type { Env } from './env.ts';
export { RaceRoomDO } from './raceRoom.ts';
export { LobbyDirectoryDO } from './lobbyDirectory.ts';
export { BadgeLedger } from './badgeLedger.ts';

const ROOM_PATH = /^\/room\/(0x[0-9a-f]{64})(\/log|\/replay)?$/;

/**
 * Browsers always send their page's Origin on a WebSocket; it must be the game's site. A request without one is
 * not from a browser page (a test bot), and could claim any Origin it liked anyway, so it is let through.
 */
function originOk(req: Request, env: Env) {
  const allowed = (env.SUIKART_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.get('Origin');
  return (
    !allowed.length ||
    !origin ||
    allowed.includes(origin) ||
    (env.SUIKART_PROOF === '1' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
  );
}

/** Shinami has no CORS headers, so the browser cannot call it directly; this proxy forwards only the two
 * zkLogin calls server-side and injects the real key (kept in worker secrets, never in the client bundle).
 * Gas sponsorship is never proxied directly — it goes through /trophy/sponsor with server-side tx construction. */
const SHINAMI_METHODS: Record<string, readonly string[]> = {
  zkwallet: ['shinami_zkw_getOrCreateZkLoginWallet'],
  zkprover: ['shinami_zkp_createZkLoginProof'],
};

async function handleShinami(req: Request, env: Env, svc: string): Promise<Response> {
  const origin = req.headers.get('Origin') ?? '';
  const h = new Headers({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-api-key',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  });
  if (!origin || !originOk(req, env)) return new Response('origin not allowed', { status: 403, headers: h });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: h });
  const key = svc === 'zkwallet' ? env.SHINAMI_WALLET_KEY : env.SHINAMI_PROVER_KEY;
  if (!key) return new Response('shinami not configured', { status: 503, headers: h });
  const body = await req.text();
  if (body.length > 16_384) return new Response('too large', { status: 413, headers: h });
  try {
    const parsed = JSON.parse(body) as { method?: unknown };
    if (typeof parsed.method !== 'string' || !SHINAMI_METHODS[svc].includes(parsed.method))
      return new Response('method not allowed', { status: 405, headers: h });
  } catch {
    return new Response('bad json', { status: 400, headers: h });
  }
  const up = await fetch(`https://api.${env.SHINAMI_REGION ?? 'us1'}.shinami.com/sui/${svc}/v1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
    body,
  });
  h.set('Content-Type', up.headers.get('Content-Type') ?? 'application/json');
  return new Response(up.body, { status: up.status, headers: h });
}

function trophyCorsHeaders(req: Request, env: Env): Headers {
  const origin = req.headers.get('Origin');
  const h = new Headers({
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  });
  if (origin && originOk(req, env)) h.set('Access-Control-Allow-Origin', origin);
  return h;
}

async function handleTrophyEndpoint(req: Request, env: Env, action: 'sponsor' | 'confirm'): Promise<Response> {
  const h = trophyCorsHeaders(req, env);
  if (req.method === 'OPTIONS') {
    if (req.headers.get('Origin') && !originOk(req, env)) return new Response('origin not allowed', { status: 403 });
    return new Response(null, { status: 204, headers: h });
  }
  if (req.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: h });

  // Financial protection relies on the signed wallet session token and authoritative BadgeLedger state,
  // never on CORS or IP checks alone.
  const authHeader = req.headers.get('Authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(authHeader);
  if (!m) {
    return Response.json({ error: 'Authentication required.' }, { status: 401, headers: h });
  }
  const directory = env.LOBBY_DIRECTORY.get(env.LOBBY_DIRECTORY.idFromName('directory'));
  const wallet = await directory.checkToken(m[1]);
  if (!wallet) {
    return Response.json({ error: 'Invalid or expired session.' }, { status: 401, headers: h });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 4096) return Response.json({ error: 'Request too large.' }, { status: 413, headers: h });
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('bad body');
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400, headers: h });
  }

  const ledger = env.BADGE_LEDGER.get(env.BADGE_LEDGER.idFromName(env.BADGE_REGISTRY_ID ?? 'mainnet'));
  if (action === 'sponsor') {
    const raceId = typeof body.raceId === 'string' ? body.raceId : '';
    const outcome = await ledger.sponsorClaim(wallet, raceId);
    if (!outcome.ok) {
      return Response.json({ code: outcome.code, error: outcome.error }, { status: outcome.status, headers: h });
    }
    return Response.json(
      {
        reservationId: outcome.reservationId,
        txBytes: outcome.txBytes,
        sponsorSignature: outcome.sponsorSignature,
        expiresAtMs: outcome.expiresAtMs,
      },
      { status: 200, headers: h },
    );
  }

  const reservationId = typeof body.reservationId === 'string' ? body.reservationId : '';
  const txDigest = typeof body.txDigest === 'string' ? body.txDigest : '';
  const outcome = await ledger.confirmClaim(wallet, reservationId, txDigest);
  if (!outcome.ok) {
    return Response.json({ error: outcome.error }, { status: outcome.status, headers: h });
  }
  return Response.json(
    {
      status: outcome.status,
      txDigest: outcome.txDigest,
      ...(outcome.objectId ? { objectId: outcome.objectId } : {}),
    },
    { status: 200, headers: h },
  );
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const shinami = /^\/shinami\/(zkwallet|zkprover)\/?$/.exec(url.pathname);
    if (shinami) return handleShinami(req, env, shinami[1]);
    if (url.pathname === '/trophy/sponsor') return handleTrophyEndpoint(req, env, 'sponsor');
    if (url.pathname === '/trophy/confirm') return handleTrophyEndpoint(req, env, 'confirm');
    if (url.pathname === '/healthz') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    if (url.pathname === '/exact-math' && env.SUIKART_PROOF === '1') {
      // The sim's math, computed here in Cloudflare's runtime, must hash to the same value as everywhere else.
      const fingerprint = exactMathFingerprint();
      return Response.json({
        ok: fingerprint === EXACT_MATH_FINGERPRINT,
        fingerprint,
        expected: EXACT_MATH_FINGERPRINT,
      });
    }
    if (url.pathname === '/profile' || url.pathname.startsWith('/profile/')) {
      if (!originOk(req, env)) return new Response('origin not allowed', { status: 403 });
      return env.LOBBY_DIRECTORY.get(env.LOBBY_DIRECTORY.idFromName('directory')).fetch(req);
    }
    if (url.pathname === '/lobby') {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return new Response('expected a WebSocket', { status: 426 });
      if (!originOk(req, env)) return new Response('origin not allowed', { status: 403 });
      return env.LOBBY_DIRECTORY.get(env.LOBBY_DIRECTORY.idFromName('directory')).fetch(req);
    }
    const m = ROOM_PATH.exec(url.pathname);
    if (!m) return new Response('not found', { status: 404 });
    if (m[2]) {
      if (env.SUIKART_PROOF !== '1') return new Response('not found', { status: 404 });
    } else {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return new Response('expected a WebSocket', { status: 426 });
      if (!originOk(req, env)) return new Response('origin not allowed', { status: 403 });
    }
    return env.RACE_ROOM.get(env.RACE_ROOM.idFromName(m[1])).fetch(req);
  },
} satisfies ExportedHandler<Env>;
