// Wallet-following profile sync: the same signed sign-in as the race server, over HTTP. One profile copy per
// wallet address lives in the race Worker's lobby directory (race-worker/src/lobbyDirectory.ts); this browser
// keeps its own copy and merges on load. No gas, no site Worker, no D1. Guests never call this (no signer).
import type { WalletSigner } from '../net/netClient.ts';
import type { Profile } from './schema.ts';

export type StoredProfile = { savedAt: number; data: Profile };

export class WalletProfileRemote {
  private token: string | null = null;
  private tokenExp = 0;
  private tokenAddress: string | null = null;
  constructor(
    private baseUrl: string,
    private signer: () => WalletSigner | null,
  ) {}

  private async authed(address: string): Promise<string | null> {
    if (this.token && this.tokenAddress === address.toLowerCase() && Date.now() < this.tokenExp - 60_000)
      return this.token;
    const signer = this.signer();
    if (!signer || signer.address.toLowerCase() !== address.toLowerCase()) return null;
    try {
      const ch = await fetch(`${this.baseUrl}/profile/challenge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address }),
      });
      if (!ch.ok) return null;
      const c = (await ch.json()) as { nonce: string; exp: number; message: string };
      const signature = await signer.signPersonalMessage(c.message);
      const r = await fetch(`${this.baseUrl}/profile/signin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address, signature, nonce: c.nonce }),
      });
      if (!r.ok) return null;
      const s = (await r.json()) as { token: string; exp: number };
      this.token = s.token;
      this.tokenExp = s.exp;
      this.tokenAddress = address.toLowerCase();
      return this.token;
    } catch {
      return null;
    }
  }

  /** The stored profile, or null when there is none or the remote is unreachable. */
  async load(address: string): Promise<StoredProfile | null> {
    const token = await this.authed(address);
    if (!token) return null;
    try {
      const r = await fetch(`${this.baseUrl}/profile`, { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok) return null;
      const b = (await r.json()) as { profile: StoredProfile | null };
      return b.profile;
    } catch {
      return null;
    }
  }

  /**
   * Push a profile. Returns 'ok', or the stored profile on a 409 (another device saved first) so the caller can
   * merge and retry, or null when the remote is unreachable (the local copy is still kept).
   */
  async save(profile: Profile, baseSavedAt: number): Promise<{ ok: true; savedAt: number } | StoredProfile | null> {
    const token = await this.authed(profile.address);
    if (!token) return null;
    const savedAt = Date.now();
    try {
      const r = await fetch(`${this.baseUrl}/profile`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ savedAt, data: profile, baseSavedAt }),
      });
      if (r.ok) return { ok: true, savedAt };
      if (r.status === 409) {
        const b = (await r.json()) as { profile: StoredProfile };
        return b.profile;
      }
      return null;
    } catch {
      return null;
    }
  }

  /** Delete the stored profile for a wallet. Best-effort: the local copy is already gone. */
  async remove(address: string): Promise<boolean> {
    const token = await this.authed(address);
    if (!token) return false;
    try {
      const r = await fetch(`${this.baseUrl}/profile`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` },
      });
      return r.ok;
    } catch {
      return false;
    }
  }
}
