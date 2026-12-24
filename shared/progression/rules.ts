// Shared sign-in and badge rules, used by the Worker (worker/), the race server (race-worker/) and the
// game's screens (src/progression/). Pure: Web Crypto only, so the same code runs in a Worker, in Node 22
// (scripts/run-checks.mjs) and in a browser.
//
// - Sign-in: a wallet signs a personal message; no transaction and no gas.
// - Badges: Genesis Racer (10 counted races on 3 or more days) and Testnet Survivor (a confirmed bug, or the checklist).
// - Waves: NFT collections open in order (Snorkel Explorers first); a wallet holding an eligible NFT can sign in.
//   Online races are open to any signed-in wallet.
import { GENESIS_RACES, GENESIS_DAYS } from './awards.ts';
/** The session cookie set by the gate. */
export const SESSION_COOKIE = 'sk_session';
export const SESSION_TTL_MS = 7 * 24 * 3600_000;
/** How long a sign-in challenge may wait for the wallet. */
export const CHALLENGE_TTL_MS = 5 * 60_000;

export const REPORT_KINDS = ['bug', 'idea', 'other'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_MAX_CHARS = 1500;
export const REPORT_MIN_CHARS = 8;
export const REPORTS_PER_DAY = 10;

export const REPORT_SHOTS_MAX = 3;
export const REPORT_SHOT_MAX_BYTES = 900_000;
/** The longest edge the game sends a screenshot at. */
export const REPORT_SHOT_MAX_EDGE = 1920;
export type ShotMime = 'image/png' | 'image/jpeg' | 'image/webp';
/** What an image really is, from its first bytes (never from the name or the type the browser claims). */
export function sniffImage(b: Uint8Array): ShotMime | null {
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  )
    return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return 'image/webp';
  return null;
}

/** How the owner marks a report, and the points it is worth to the bug-hunter board. */
export const REPORT_STATUSES = ['new', 'confirmed', 'duplicate', 'not_bug', 'useful', 'thanks'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export const SEVERITIES = ['minor', 'major', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];
export function reportPoints(status: ReportStatus, severity: Severity | null): number {
  switch (status) {
    case 'confirmed':
      return severity === 'critical' ? 400 : severity === 'major' ? 150 : 50;
    case 'duplicate':
      return 10;
    case 'useful':
      return 30;
    default:
      return 0;
  }
}

/** Badges earned at launch: scored in shared/progression/awards.ts (the Test Checklist, Proof of Play). */
export { GENESIS_RACES, GENESIS_DAYS };

// ---------------------------------------------------------------- waves
/** A collection's wave. `collection` is the NFT's Move type, or '*' for any wallet. */
export type Wave = { collection: string; name: string; wave: number; opensAt: number };

export const DEFAULT_WAVES: Wave[] = [
  {
    collection: '0xf74b6469d18dc7669e84d6d11c898e500ce585eb585683e8716fe1212f31c3d8::snorkel_explorers::Nft',
    name: 'Snorkel Explorers',
    wave: 1,
    opensAt: Date.parse('2026-11-23T00:00:00-10:00'),
  },
  {
    collection: '0xc813dd750cff7592251334cd65e5d34a368cd6fbe3207103978415fbff877057::collection::Pumplienz',
    name: 'Pumplienz',
    wave: 2,
    opensAt: Date.parse('2026-12-07T00:00:00-10:00'),
  },
  {
    collection: '0xb07b09b016d28f989b6adda8069096da0c0a0ff6490f6e0866858c023b061bee::mystic_yeti::MysticYeti',
    name: 'Mystic Yetis',
    wave: 3,
    opensAt: Date.parse('2026-12-14T00:00:00-10:00'),
  },
  { collection: '*', name: 'All wallets', wave: 4, opensAt: Date.parse('2026-12-21T00:00:00-10:00') },
];

export type Holding = { collection: string; nftId: string };
export type EntryDecision =
  | { ok: true; admittedBy: 'allowlist' | 'nft' | 'open'; collection?: string; nftId?: string; wave?: number }
  | { ok: false; reason: 'not_yet'; name: string; opensAt: number }
  | { ok: false; reason: 'nft_used' }
  | { ok: false; reason: 'no_nft' };

/**
 * Whether a wallet that is not enrolled yet may enter now. `holdings` are the NFTs it holds from the wave collections
 * (any wave, open or not); `used` are NFT ids that already admitted another wallet.
 */
export function decideEntry(o: {
  now: number;
  waves: readonly Wave[];
  allowlisted: boolean;
  holdings: readonly Holding[];
  used: ReadonlySet<string>;
}): EntryDecision {
  if (o.allowlisted) return { ok: true, admittedBy: 'allowlist' };
  const open = o.waves.filter((w) => w.opensAt <= o.now);
  const byType = new Map(o.waves.map((w) => [w.collection, w]));
  // An open wave first (lowest wave number), and an NFT nobody used yet.
  const usable = o.holdings
    .map((h) => ({ h, w: byType.get(h.collection) }))
    .filter((x) => x.w && x.w.opensAt <= o.now)
    .sort((a, b) => a.w!.wave - b.w!.wave);
  const fresh = usable.find((x) => !o.used.has(x.h.nftId.toLowerCase()));
  if (fresh)
    return {
      ok: true,
      admittedBy: 'nft',
      collection: fresh.h.collection,
      nftId: fresh.h.nftId.toLowerCase(),
      wave: fresh.w!.wave,
    };
  if (open.some((w) => w.collection === '*')) return { ok: true, admittedBy: 'open' };
  if (usable.length) return { ok: false, reason: 'nft_used' };
  const later = o.holdings
    .map((h) => byType.get(h.collection))
    .filter((w): w is Wave => !!w)
    .sort((a, b) => a.opensAt - b.opensAt)[0];
  if (later) return { ok: false, reason: 'not_yet', name: later.name, opensAt: later.opensAt };
  return { ok: false, reason: 'no_nft' };
}

// ---------------------------------------------------------------- text and days
/** The day a moment falls on (UTC), for "races on 3 different days" and the daily caps. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function normAddress(a: string): string | null {
  if (typeof a !== 'string') return null;
  const s = a.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(s)) return null;
  return '0x' + s.slice(2).padStart(64, '0');
}
export function shortAddress(a: string) {
  return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a;
}
/** What the wallet signs at the gate. Plain words, so the wallet's prompt says what it is for. */
export function gateMessage(domain: string, address: string, nonce: string, exp: number): string {
  return `${domain} wants you to sign in to SuiKart.\n\nThis proves you own this wallet. No transaction is made: no gas, nothing moves.\n\nWallet: ${address}\nNonce: ${nonce}\nExpires: ${new Date(exp).toISOString()}`;
}

// ---------------------------------------------------------------- signed tokens (cookie and challenge)
const enc = new TextEncoder();
export function b64u(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
export async function hmacKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}
/** "<payload>.<signature>", both base64url. The payload is plain JSON. */
export async function signToken(key: CryptoKey, payload: Record<string, unknown>): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return body + '.' + b64u(sig);
}
/** The payload of a token this key signed, if it has not expired (`exp`, ms), else null. */
export async function readToken<T extends { exp: number }>(
  key: CryptoKey,
  token: string | null | undefined,
  now: number,
): Promise<T | null> {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const body = token.slice(0, dot),
    sig = token.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(sig)) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', key, unb64u(sig) as BufferSource, enc.encode(body)))) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64u(body))) as T;
    if (typeof p?.exp !== 'number' || now > p.exp) return null;
    return p;
  } catch {
    return null;
  }
}
export function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// ---------------------------------------------------------------- leaderboard rows (the API's shapes)
export type RacerRow = {
  address: string;
  name: string | null;
  races: number;
  wins: number;
  podiums: number;
  avgPlace: number;
};
export type LapRow = { address: string; name: string | null; ticks: number; kartId: string; at: number };
export type PlayRow = { address: string; name: string | null; races: number; days: number; minutes: number };
export type HunterRow = { address: string; name: string | null; points: number; bugs: number; ideas: number };
export type ReefRecord = {
  address: string;
  name: string | null;
  ticks: number;
  kartId: string;
  img: string;
  at: number;
};
export const REEF_TRACK = 'coral-city-circuit';
export const REEF_CLASSES = ['20x', '50x', '100x'] as const;
export type ReefClass = (typeof REEF_CLASSES)[number];
/** The board: each class's record, or null while nobody holds it. */
export type ReefBoard = Record<ReefClass, ReefRecord | null>;
export type Board = {
  racers: RacerRow[];
  laps: LapRow[];
  played: PlayRow[];
  hunters: HunterRow[];
  track: string;
  leverage: string;
  updatedAt: number;
};
