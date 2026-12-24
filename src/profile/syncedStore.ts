//  the profile follows the wallet. This browser keeps a local copy (LocalProfileStore) and syncs a
// second copy to the race Worker's lobby directory (profile/remote.ts), keyed by wallet address. On load the two
// copies merge (profile/merge.ts), so progress earned on another device shows up here. A guest (no wallet) has a
// session-only profile and nothing is saved anywhere. Saves write locally first, then push (debounced); a push
// that loses to another device (409) merges and retries. If the remote is unreachable, the local copy is kept.
import type { Profile } from './schema.ts';
import { LocalProfileStore, type ProfileStore } from './store.ts';
import { mergeProfiles } from './merge.ts';
import { WalletProfileRemote } from './remote.ts';

export type ProfilePlace = 'device' | 'wallet';
export type NameRuled = { name: string; onboarded: boolean };
type MergedListener = (address: string, profile: Profile, ruled?: NameRuled) => void;

export class SyncedProfileStore implements ProfileStore {
  private local: LocalProfileStore;
  private remote: WalletProfileRemote | null;
  private pushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private revisions = new Map<string, number>();
  private pending = new Map<string, Profile>();
  private place = new Map<string, ProfilePlace>();
  private placeListeners = new Set<(address: string, place: ProfilePlace) => void>();
  private mergedListeners = new Set<MergedListener>();
  private lastSeen = new Map<string, number>();
  constructor(opts: { local?: LocalProfileStore; remote?: WalletProfileRemote | null } = {}) {
    this.local = opts.local ?? new LocalProfileStore();
    this.remote = opts.remote ?? null;
  }
  setRemote(remote: WalletProfileRemote | null) {
    // Pending pushes belong to the previous wallet's remote: drop them rather
    // than sending one wallet's profile to another wallet's signer.
    for (const t of this.pushTimers.values()) clearTimeout(t);
    this.pushTimers.clear();
    this.pending.clear();
    this.revisions.clear();
    this.remote = remote;
  }
  where(address: string): ProfilePlace {
    return this.place.get(address.toLowerCase()) ?? 'device';
  }
  onPlace(fn: (address: string, place: ProfilePlace) => void): () => void {
    this.placeListeners.add(fn);
    return () => this.placeListeners.delete(fn);
  }
  onMerged(fn: MergedListener): () => void {
    this.mergedListeners.add(fn);
    return () => this.mergedListeners.delete(fn);
  }
  private setPlace(address: string, place: ProfilePlace) {
    const key = address.toLowerCase();
    if (this.place.get(key) === place) return;
    this.place.set(key, place);
    for (const fn of this.placeListeners) fn(address, place);
  }
  async load(address: string): Promise<Profile | null> {
    const local = await this.local.load(address);
    if (!this.remote) return local;
    const stored = await this.remote.load(address);
    if (!stored) return local;
    // A pending push may predate this remote copy; drop it so it cannot
    // overwrite the newer remote profile with a stale base.
    const key = address.toLowerCase();
    clearTimeout(this.pushTimers.get(key));
    this.pushTimers.delete(key);
    this.pending.delete(key);
    this.setPlace(address, 'wallet');
    this.lastSeen.set(key, stored.savedAt);
    if (!local) return stored.data;
    const merged = mergeProfiles(local, stored.data);
    if (JSON.stringify(merged) !== JSON.stringify(local)) {
      await this.local.save(merged);
      for (const fn of this.mergedListeners) fn(address, merged);
    }
    return merged;
  }
  async save(p: Profile): Promise<void> {
    await this.local.save(p);
    if (!this.remote) return;
    const key = p.address.toLowerCase();
    this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1);
    this.pending.set(key, p);
    clearTimeout(this.pushTimers.get(key));
    this.pushTimers.set(
      key,
      setTimeout(() => void this.flushOne(key), 500),
    );
  }
  private async flushOne(key: string): Promise<void> {
    const p = this.pending.get(key);
    const remote = this.remote;
    if (!p || !remote) return;
    this.pending.delete(key);
    const revision = this.revisions.get(key);
    const stale = () => remote !== this.remote || revision !== this.revisions.get(key);
    const base = this.lastSeen.get(key) ?? 0;
    const r = await remote.save(p, base);
    if (stale()) return;
    if (r && 'ok' in r) {
      this.setPlace(p.address, 'wallet');
      this.lastSeen.set(key, r.savedAt);
    } else if (r && !('ok' in r)) {
      const merged = mergeProfiles(p, r.data);
      await this.local.save(merged);
      this.lastSeen.set(key, r.savedAt);
      if (stale()) return;
      const retry = await remote.save(merged, r.savedAt);
      if (stale()) return;
      if (retry && 'ok' in retry) this.lastSeen.set(key, retry.savedAt);
      for (const fn of this.mergedListeners) fn(p.address, merged);
    }
  }
  async remove(address: string) {
    const key = address.toLowerCase();
    clearTimeout(this.pushTimers.get(key));
    this.pushTimers.delete(key);
    this.pending.delete(key);
    this.revisions.delete(key);
    this.lastSeen.delete(key);
    this.place.delete(key);
    await this.local.remove(address);
    if (this.remote) await this.remote.remove(address);
  }
  async flush(): Promise<void> {
    for (const key of [...this.pending.keys()]) await this.flushOne(key);
  }
}
