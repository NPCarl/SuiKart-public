// Wallet sign-in.
//  1. Server issues a single-use random nonce bound to this connection.
//  2. Client signs a Sui *personal message* (wallet signPersonalMessage):
//       SuiKart race server sign-in
//       Domain: <domain>
//       Nonce: <nonce>
//       Expires: <ISO time>
//  3. Server rebuilds the exact message from its own stored challenge (never
//     from client text), verifies the signature (shared/net/signin.ts: key-based
//     wallets, checked locally), checks it is the claimed
//     address's, burns the nonce, and issues a short-lived opaque session token
//     for reconnects.
import crypto from 'node:crypto';
import { checkSignin } from '../../shared/net/signin.ts';
import { normalizeAddress } from './resultMessage.ts';

export type Challenge = { nonce: string; message: string; exp: number };
type Session = { address: string; exp: number };

export type AuthConfig = {
  domain: string;
  challengeTtlMs: number;
  sessionTtlMs: number;
  now?: () => number;
};

export function challengeText(domain: string, nonce: string, exp: number): string {
  return (
    'SuiKart race server sign-in\nDomain: ' + domain + '\nNonce: ' + nonce + '\nExpires: ' + new Date(exp).toISOString()
  );
}

export class AuthService {
  private readonly nonces = new Map<string, number>(); // nonce -> exp (outstanding only)
  private readonly sessions = new Map<string, Session>(); // sha256(token) -> session
  private readonly now: () => number;
  readonly cfg: AuthConfig;
  constructor(cfg: AuthConfig) {
    this.cfg = cfg;
    this.now = cfg.now ?? Date.now;
  }

  issueChallenge(): Challenge {
    this.gc();
    const nonce = crypto.randomBytes(16).toString('hex');
    const exp = this.now() + this.cfg.challengeTtlMs;
    this.nonces.set(nonce, exp);
    return { nonce, message: challengeText(this.cfg.domain, nonce, exp), exp };
  }

  /**
   * Verify a signed challenge. The nonce is consumed whether or not the
   * signature is valid, so each challenge allows exactly one attempt.
   */
  async verify(
    ch: Challenge,
    address: string,
    signature: string,
  ): Promise<{ ok: true; address: string } | { ok: false; code: string }> {
    const exp = this.nonces.get(ch.nonce);
    this.nonces.delete(ch.nonce);
    if (exp === undefined) return { ok: false, code: 'nonce_used' };
    if (this.now() > exp) return { ok: false, code: 'expired' };
    let addr: string;
    try {
      addr = normalizeAddress(address);
    } catch {
      return { ok: false, code: 'bad_address' };
    }
    // Key-based wallets only here: this server passes no Sui client, so zkLogin proofs are refused (shared/net/signin.ts).
    const r = await checkSignin(
      new TextEncoder().encode(challengeText(this.cfg.domain, ch.nonce, exp)),
      signature,
      addr,
    );
    return r.ok ? { ok: true, address: addr } : { ok: false, code: r.code };
  }

  issueSession(address: string): { token: string; exp: number } {
    const token = crypto.randomBytes(32).toString('base64url');
    const exp = this.now() + this.cfg.sessionTtlMs;
    this.sessions.set(hash(token), { address, exp });
    return { token, exp };
  }
  resume(token: string): string | null {
    const s = this.sessions.get(hash(token));
    if (!s) return null;
    if (this.now() > s.exp) {
      this.sessions.delete(hash(token));
      return null;
    }
    return s.address;
  }
  revoke(token: string) {
    this.sessions.delete(hash(token));
  }

  private gc() {
    const t = this.now();
    if (this.nonces.size > 10_000) for (const [n, e] of this.nonces) if (e < t) this.nonces.delete(n);
    if (this.sessions.size > 10_000) for (const [k, s] of this.sessions) if (s.exp < t) this.sessions.delete(k);
  }
}
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
