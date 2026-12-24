// wallet to any device signed in to the release. Shared by the game's Worker (worker/), which checks every upload, and
// the game (src/profile/syncedStore.ts), which decides which copy is newer. Pure: runs in a Worker, Node and a browser.
//
// The server stores and returns the profile, and rules on two things about it:
//  - the username: one wallet per name, and it stays put while the server's gate is on (ruleOnName). The name others
//    see in an online race is the one saved here, never the one a game sends (progression/profiles.ts, profileName);
//  - which copy a save replaces: a save names the copy it was made from (`base`), and one made from an older copy is
//    sent back to be merged instead of wiping what another device earned (worker/db.ts, saveProfile).
// The game still runs parseProfile() on whatever it loads, so a bad copy on the server loads as defaults rather than
// breaking the game.
import { checkName, defaultName, type NameOpts } from '../net/nameRules.ts';
import { normAddress } from './rules.ts';

/** Largest profile the server keeps (a full record is a few KB; the rest is headroom). */
export const PROFILE_MAX_BYTES = 64 * 1024;
/** A browser sends at most this much with `keepalive` when the page closes; bigger saves wait for the next visit. */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;
/** Saves per wallet per minute the server accepts (the game sends at most one every couple of seconds). */
export const PROFILE_SAVES_PER_MINUTE = 30;

export type ProfileUpload =
  | {
      ok: true;
      /** The profile as sent (the same object). */
      profile: Record<string, unknown>;
      json: string;
      updatedAt: number;
      /** The name it carries, and whether its welcome page was saved. */
      name: string;
      onboarded: boolean;
    }
  | { ok: false; code: 'malformed' | 'too_big' | 'wrong_wallet' | 'bad_name' };

export function checkProfileUpload(raw: unknown, address: string, opts: NameOpts = {}): ProfileUpload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, code: 'malformed' };
  const p = raw as Record<string, unknown>;
  if (p.v !== 1 || typeof p.address !== 'string') return { ok: false, code: 'malformed' };
  if (normAddress(p.address) !== address) return { ok: false, code: 'wrong_wallet' };
  const id = p.identity as Record<string, unknown> | undefined;
  if (!id || typeof id !== 'object' || typeof id.name !== 'string' || !checkName(id.name, opts).ok)
    return { ok: false, code: 'bad_name' };
  let json: string;
  try {
    json = JSON.stringify(p);
  } catch {
    return { ok: false, code: 'malformed' };
  }
  if (new TextEncoder().encode(json).length > PROFILE_MAX_BYTES) return { ok: false, code: 'too_big' };
  const meta = p.meta as Record<string, unknown> | undefined;
  const updatedAt = typeof meta?.updatedAt === 'number' && Number.isFinite(meta.updatedAt) ? meta.updatedAt : 0;
  return { ok: true, profile: p, json, updatedAt, name: id.name, onboarded: meta?.onboarded === true };
}

/** Is this a username of the player's own: the welcome page was saved, with a name other than the made-up Racer one? */
export function isUsername(name: string, onboarded: boolean, address: string): boolean {
  return onboarded && name !== defaultName(address);
}
/** The username in a saved profile (its JSON), or null when it has none of its own yet. */
export function storedUsername(data: string, address: string): string | null {
  try {
    const p = JSON.parse(data) as { identity?: { name?: unknown }; meta?: { onboarded?: unknown } };
    const name = p.identity?.name;
    return typeof name === 'string' && isUsername(name, p.meta?.onboarded === true, address) ? name : null;
  } catch {
    return null;
  }
}

/**
 * What the server does about the name in a profile being saved:
 *  - 'restore': the wallet's username is locked (the server's gate is on, and the wallet holds that name) and the save
 *    carries another name, or none: the saved username goes back in. This is what makes the profile page's lock real;
 *  - 'claim': a new username: it must be free (one wallet per name) before the save is kept;
 *  - 'keep': nothing to rule on (the same username, or a profile that has not picked one yet).
 */
export type NameRuling = { action: 'keep' } | { action: 'claim'; name: string } | { action: 'restore'; name: string };
export function ruleOnName(
  sent: { name: string; onboarded: boolean },
  stored: string | null,
  address: string,
  locked: boolean,
): NameRuling {
  const picked = isUsername(sent.name, sent.onboarded, address);
  if (stored && locked && (!picked || sent.name !== stored)) return { action: 'restore', name: stored };
  if (picked && sent.name !== stored) return { action: 'claim', name: sent.name };
  return { action: 'keep' };
}
/** The same profile under another name (the server's ruling), as JSON. `onboarded: false` asks for the welcome page again. */
export function renamed(profile: Record<string, unknown>, name: string, onboarded: boolean): string {
  return JSON.stringify({
    ...profile,
    identity: { ...(profile.identity as Record<string, unknown>), name },
    meta: { ...(profile.meta as Record<string, unknown> | undefined), onboarded },
  });
}
