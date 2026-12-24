// Who is playing: a guest (nothing kept) or a signed-in wallet with a profile (kept online for the server's
// wallet with a copy in this browser: profile/syncedStore.ts
// signed here because nothing leaves the device. The race server's own signed sign-in is unchanged.
import type { WalletSigner } from '../net/netClient.ts';
import { watchSuiWallets, testWallet, type WalletChoice } from '../net/wallet.ts';
import type { Controls } from '../input/controls.ts';
import { parseControls, type ControlsConfig } from '../input/bindings.ts';
import { defaultProfile, defaultName, type Profile } from './schema.ts';
import type { ProfileStore } from './store.ts';
import { mergeProfiles } from './merge.ts';
import { defaultSuinsName, ownedNfts } from './sui.ts';
import { NFT_COLLECTIONS } from './nftCollections.ts';

export const LAST_WALLET_KEY = 'suikart.lastWallet';
/** The account picked in that wallet, so a reconnect on load signs in to the same one (a wallet can hold several). */
export const LAST_ACCOUNT_KEY = 'suikart.lastAccount';
export type SessionState =
  | { kind: 'guest' }
  | { kind: 'wallet'; address: string; wallet: WalletChoice; signer: WalletSigner; profile: Profile; isNew: boolean };

export function createSession(opts: {
  store: ProfileStore;
  controls: Controls;
  allowTestWallet: boolean;
  /** True while no race is running (a wallet switching account mid-race waits for the menu). */
  inMenu: () => boolean;
}) {
  let state: SessionState = { kind: 'guest' };
  let guestControls: ControlsConfig = opts.controls.config;
  let offAccount: (() => void) | null = null;
  let pendingSwitch: string | null | undefined;
  /** A guest pass: no wallet signs in on this page (lockGuest). */
  let guestLock = false;
  const GUEST_ONLY = 'Guest pass: Single Player as a guest only.';
  const listeners = new Set<(s: SessionState) => void>();
  const emit = () => {
    for (const f of listeners) {
      try {
        f(state);
      } catch (e) {
        console.error('[session] listener failed', e);
      }
    }
  };
  const kv = () => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  };

  async function save() {
    if (state.kind === 'wallet') await opts.store.save(state.profile);
  }
  // The profile changed where it is kept (profile/syncedStore.ts): progress earned on another device, or the server's
  // word on the username. Taken into the profile being played, in place, so a change the game is making this very
  // moment is not lost: this copy's settings stay, the progress of both is kept, and the server's name stands.
  opts.store.onMerged?.((address, theirs, ruled) => {
    if (state.kind !== 'wallet' || state.address !== address) return;
    Object.assign(state.profile, mergeProfiles(state.profile, theirs, 'a'));
    if (ruled) {
      state.profile.identity.name = ruled.name;
      state.profile.meta.onboarded = ruled.onboarded;
    }
    emit();
  });
  /** Change the profile and keep it. */
  async function update(fn: (p: Profile) => void) {
    if (state.kind !== 'wallet') return;
    fn(state.profile);
    await save();
    emit();
  }

  /**
   * `choose`: asks the player which account to use when the wallet shares several. `address`: the account wanted
   * (a reconnect, or the wallet switching account), used without asking if the wallet shares it. `fresh`: the player
   * pressed CONNECT, so the wallet is asked to show its own account prompt again (net/wallet.ts).
   */
  async function signIn(
    wallet: WalletChoice,
    silent = false,
    choose?: (addresses: string[]) => Promise<string | null>,
    want?: string,
    fresh = false,
  ): Promise<SessionState> {
    if (guestLock) throw new Error(GUEST_ONLY);
    const signer = await wallet.connect({ silent, choose, address: want, fresh });
    const address = signer.address.toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(address))
      throw new Error('The wallet shared an address this game does not understand.');
    if (state.kind === 'guest') guestControls = JSON.parse(JSON.stringify(opts.controls.config));
    const stored = await opts.store.load(address);
    // A reconnect that started before the page knew it was on a guest pass ends here.
    if (guestLock) throw new Error(GUEST_ONLY);
    const profile = stored ?? defaultProfile(address);
    // A guest who mapped a controller keeps that mapping if this wallet has none for it.
    for (const [model, pad] of Object.entries(guestControls.pads)) profile.controls.pads[model] ??= pad;
    if (!stored && JSON.stringify(guestControls.keyboard) !== JSON.stringify(parseControls(null).keyboard))
      profile.controls.keyboard = guestControls.keyboard;
    offAccount?.();
    offAccount =
      wallet.onAccountChange?.((a) => {
        const next = a?.toLowerCase() ?? null;
        if (state.kind !== 'wallet' || next === state.address) return;
        if (opts.inMenu()) void followAccount(next);
        else pendingSwitch = next;
      }) ?? null;
    state = { kind: 'wallet', address, wallet, signer, profile, isNew: !stored };
    opts.controls.load(profile.controls);
    opts.controls.setSaver((c) => {
      if (state.kind === 'wallet') {
        state.profile.controls = c;
        void save();
      }
    });
    try {
      kv()?.setItem(LAST_WALLET_KEY, wallet.name);
      kv()?.setItem(LAST_ACCOUNT_KEY, address);
    } catch {
      /* blocked */
    }
    if (!stored) await save();
    emit();
    // SuiNS name, looked up after sign-in so a slow network never holds it up.
    void defaultSuinsName(address).then((n) => {
      if (state.kind !== 'wallet' || state.address !== address || !n) return;
      const p = state.profile;
      if (p.identity.suins === n) return;
      p.identity.suins = n;
      // A brand-new profile starts with the SuiNS name as its display name when it fits the rules.
      if (!p.meta.onboarded && p.identity.name === defaultName(address)) {
        const base = n.replace(/\.sui$/, '');
        if (/^[a-z0-9][a-z0-9_.-]{2,15}$/i.test(base)) p.identity.name = base;
      }
      void save();
      emit();
    });
    // An NFT avatar that has left the wallet falls back to the generated badge. If the lookup fails, it stays.
    const av = profile.identity.avatar;
    if (av.kind === 'nft')
      void ownedNfts(address, NFT_COLLECTIONS).then((list) => {
        if (!list || state.kind !== 'wallet' || state.address !== address) return;
        const cur = state.profile.identity.avatar;
        if (cur.kind === 'nft' && !list.some((n) => n.objectId === cur.objectId)) {
          state.profile.identity.avatar = { kind: 'generated' };
          void save();
          emit();
        }
      });
    return state;
  }
  async function followAccount(next: string | null) {
    pendingSwitch = undefined;
    if (state.kind !== 'wallet') return;
    const w = state.wallet;
    if (!next) {
      signOut();
      return;
    }
    try {
      await signIn(w, true, undefined, next);
    } catch {
      signOut();
    }
  }
  function signOut(forget: unknown = true) {
    offAccount?.();
    offAccount = null;
    state = { kind: 'guest' };
    opts.controls.setSaver(null);
    opts.controls.load(guestControls);
    if (forget !== false)
      try {
        kv()?.removeItem(LAST_WALLET_KEY);
        kv()?.removeItem(LAST_ACCOUNT_KEY);
      } catch {
        /* blocked */
      }
    emit();
  }
  function lockGuest() {
    guestLock = true;
    if (state.kind !== 'guest') signOut(false);
  }
  /**
   * On load: reconnect the last wallet without a prompt, if it still trusts this site. `only`: the one account to
   * reconnect to (the wallet the server's gate let in); without it, the account used last time.
   */
  function autoReconnect(only?: string) {
    let name: string | null = null,
      account: string | undefined;
    try {
      name = kv()?.getItem(LAST_WALLET_KEY) ?? null;
      account = kv()?.getItem(LAST_ACCOUNT_KEY) ?? undefined;
    } catch {
      /* blocked */
    }
    if (only) account = only;
    // Google sign-in never auto-reconnects: a silent connect would bounce straight to Google on page load.
    if (!name || name === 'Google') return;
    let tried = false;
    const stop = watchSuiWallets((list) => {
      const w = list.find((x) => x.name === name);
      if (!w || tried) return;
      tried = true;
      setTimeout(() => stop(), 0);
      void signIn(w, true, undefined, account).catch(() => {
        /* the wallet wants a prompt: stay a guest until CONNECT WALLET */
      });
    });
    setTimeout(() => {
      if (!tried) stop();
    }, 8000);
  }
  return {
    get state() {
      return state;
    },
    get profile() {
      return state.kind === 'wallet' ? state.profile : null;
    },
    get address() {
      return state.kind === 'wallet' ? state.address : null;
    },
    get isGuest() {
      return state.kind === 'guest';
    },
    onChange(fn: (s: SessionState) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    signIn,
    signOut,
    update,
    save,
    autoReconnect,
    lockGuest,
    /** A wallet switched account during a race: follow it now that the menu is back. */
    menuShown() {
      if (pendingSwitch !== undefined) void followAccount(pendingSwitch);
    },
    /** The connected wallet, for the online menu (so it does not ask again). */
    walletForOnline(): WalletChoice | null {
      // Reusing the stored signer is safe for Google too: this returns it directly, never a new redirect.
      if (state.kind !== 'wallet') return null;
      const { wallet, signer } = state;
      return { name: wallet.name, icon: wallet.icon, connect: async () => signer };
    },
    async testWallet() {
      return opts.allowTestWallet ? testWallet() : null;
    },
  };
}
export type Session = ReturnType<typeof createSession>;
