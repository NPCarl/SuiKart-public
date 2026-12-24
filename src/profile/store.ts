// Where profiles are kept. One async interface, so the screens never know where: SyncedProfileStore (syncedStore.ts)
// keeps a wallet's profile online with a copy in this browser (LocalProfileStore). Guests use MemoryProfileStore.
import { parseProfile, type Profile } from './schema.ts';
import { safeStorage } from '../storage.ts';

export interface ProfileStore {
  load(address: string): Promise<Profile | null>;
  save(profile: Profile): Promise<void>;
  remove(address: string): Promise<void>;
  /**
   * A store that keeps the profile somewhere else too (SyncedProfileStore) calls back when the profile being played
   * changed there: another device's progress was merged in, or the server ruled on the username (`ruled`).
   */
  onMerged?(fn: (address: string, profile: Profile, ruled?: { name: string; onboarded: boolean }) => void): () => void;
}
export const PROFILE_KEY_PREFIX = 'suikart.profile.v1.';
type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Browser storage on this device. Survives reloads; cleared if the player clears site data. */
export class LocalProfileStore implements ProfileStore {
  private kv: KV | null;
  constructor(kv: KV | null = safeStorage()) {
    this.kv = kv;
  }
  async load(address: string) {
    try {
      const raw = this.kv?.getItem(PROFILE_KEY_PREFIX + address);
      return raw ? parseProfile(JSON.parse(raw), address) : null;
    } catch {
      return null;
    }
  }
  async save(p: Profile) {
    p.meta.updatedAt = Date.now();
    try {
      this.kv?.setItem(PROFILE_KEY_PREFIX + p.address, JSON.stringify(p));
    } catch {
      /* storage full or blocked: the profile lasts this visit */
    }
  }
  /** Keeps a profile exactly as given, change time included (a copy fetched from the server). */
  async put(p: Profile) {
    try {
      this.kv?.setItem(PROFILE_KEY_PREFIX + p.address, JSON.stringify(p));
    } catch {
      /* storage full or blocked */
    }
  }
  async remove(address: string) {
    try {
      this.kv?.removeItem(PROFILE_KEY_PREFIX + address);
    } catch {
      /* blocked */
    }
  }
}
export class MemoryProfileStore implements ProfileStore {
  private m = new Map<string, string>();
  async load(a: string) {
    const r = this.m.get(a);
    return r ? parseProfile(JSON.parse(r), a) : null;
  }
  async save(p: Profile) {
    this.m.set(p.address, JSON.stringify(p));
  }
  async remove(a: string) {
    this.m.delete(a);
  }
}
