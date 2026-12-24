// Sui wallet sign-in for online races, without React: finds wallets through the Sui wallet standard
// (Slush, Suiet, Phantom, Nightly...), connects, and signs the race server's sign-in challenge as a
// personal message. Signing a message is free: no transaction, no gas, no coins move.
// On a phone, wallets only appear when the game is opened inside the wallet app's own browser.
import { getWallets, type WalletWithRequiredFeatures } from '@mysten/wallet-standard';
import type { WalletSigner } from './netClient.ts';
import { googleChoice } from './zklogin.ts';

export type ConnectOptions = {
  /** Reconnect without a prompt (only works if the wallet already trusts this site). */
  silent?: boolean;
  /** Use this account if the wallet shares it (a choice made before, or the account the wallet switched to). */
  address?: string;
  choose?: (addresses: string[]) => Promise<string | null>;
  fresh?: boolean;
};
/** Thrown when the player backs out of choosing an account (callers show it as a cancelled sign-in). */
export const ACCOUNT_CANCELLED = 'Sign-in cancelled.';

export type WalletChoice = {
  name: string;
  icon: string;
  /** Connect and pick the account to sign with. A bare boolean is `silent` (older callers). */
  connect(opts?: boolean | ConnectOptions): Promise<WalletSigner>;
  /** Hear when the wallet switches account or disconnects. Returns an unsubscribe. */
  onAccountChange?(fn: (address: string | null) => void): () => void;
};

type SuiWallet = WalletWithRequiredFeatures;
const isSuiWallet = (w: { features: Record<string, unknown>; chains: readonly string[] }): w is SuiWallet =>
  'standard:connect' in w.features &&
  'sui:signPersonalMessage' in w.features &&
  w.chains.some((c) => c.startsWith('sui:'));

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function choiceFor(w: SuiWallet): WalletChoice {
  /** The account the player picked: followed when the wallet reports account changes. */
  let chosen: string | null = null;
  return {
    name: w.name,
    icon: w.icon,
    async connect(o: boolean | ConnectOptions = {}) {
      const opts: ConnectOptions = typeof o === 'boolean' ? { silent: o } : o;
      if (opts.fresh && !opts.silent) {
        const off = (w.features as Record<string, unknown>)['standard:disconnect'] as
          { disconnect?: () => Promise<void> } | undefined;
        try {
          await off?.disconnect?.();
        } catch {
          /* not connected, or the wallet has no disconnect: connect as usual */
        }
      }
      const { accounts } = await w.features['standard:connect'].connect(opts.silent ? { silent: true } : undefined);
      const sui = accounts.filter((a) => a.chains.some((c) => c.startsWith('sui:')));
      const list = (sui.length ? sui : accounts).filter(
        (a, i, all) => all.findIndex((b) => same(b.address, a.address)) === i,
      );
      let account = opts.address ? list.find((a) => same(a.address, opts.address!)) : undefined;
      // A quiet reconnect is for one account. If the wallet no longer shares it, stop: falling back to another account
      // signed the game in as a wallet the server's gate did not let in, which sent the player back to the gate in a loop.
      if (!account && opts.address && opts.silent) throw new Error('The wallet does not share that account.');
      if (!account && list.length > 1 && opts.choose && !opts.silent) {
        const pick = await opts.choose(list.map((a) => a.address));
        if (!pick) throw new Error(ACCOUNT_CANCELLED);
        account = list.find((a) => same(a.address, pick));
      }
      account ??= list[0];
      if (!account) throw new Error('The wallet did not share an account.');
      chosen = account.address;
      const sign = w.features['sui:signPersonalMessage'];
      if (!sign) throw new Error('This wallet cannot sign messages.');
      const signTxFeature = (w.features as Record<string, unknown>)['sui:signTransaction'] as
        | {
            signTransaction?: (input: {
              transaction: { toJSON: () => Promise<string> };
              account: typeof account;
              chain: `${string}:${string}`;
            }) => Promise<{ bytes: string; signature: string }>;
          }
        | undefined;
      return {
        address: account.address,
        async signPersonalMessage(message) {
          const r = await sign.signPersonalMessage({ message: new TextEncoder().encode(message), account });
          return r.signature;
        },
        ...(signTxFeature?.signTransaction
          ? {
              async signTransaction(input: { transactionBytes: string }) {
                const { Transaction } = await import('@mysten/sui/transactions');
                const tx = Transaction.from(input.transactionBytes);
                const r = await signTxFeature.signTransaction!({
                  transaction: tx,
                  account,
                  chain: 'sui:mainnet',
                });
                return { bytes: r.bytes, signature: r.signature };
              },
            }
          : {}),
      };
    },
    onAccountChange(fn) {
      const ev = (w.features as Record<string, unknown>)['standard:events'] as
        | {
            on?: (
              e: 'change',
              cb: (p: { accounts?: readonly { address: string; chains: readonly string[] }[] }) => void,
            ) => () => void;
          }
        | undefined;
      if (!ev?.on) return () => {};
      return ev.on('change', (p) => {
        if (!p.accounts) return;
        // Stay on the chosen account while the wallet still shares it; otherwise follow the wallet's first one.
        const keep = chosen ? p.accounts.find((x) => same(x.address, chosen!)) : undefined;
        const a = keep ?? p.accounts.find((x) => x.chains.some((c) => c.startsWith('sui:'))) ?? p.accounts[0];
        fn(a?.address ?? null);
      });
    },
  };
}

/** Installed Sui wallets now, and a way to hear about ones that register later (extensions load late). */
export function watchSuiWallets(onChange: (list: WalletChoice[]) => void): () => void {
  const api = getWallets();
  // One entry per wallet name: a wallet that announces itself twice (some do so in every frame of a page) is one wallet.
  const emit = () => {
    const list = api
      .get()
      .filter(isSuiWallet)
      .filter((w, i, all) => all.findIndex((o) => o.name === w.name) === i)
      .map(choiceFor);
    const google = googleChoice();
    if (google) list.unshift(google);
    onChange(list);
  };
  emit();
  const offA = api.on('register', emit),
    offB = api.on('unregister', emit);
  return () => {
    offA();
    offB();
  };
}

/**
 * A throwaway in-browser wallet, for development and automated tests only (never offered in a
 * normal production page). Kept for the tab's lifetime so a reload keeps the same address.
 */
export async function testWallet(): Promise<WalletChoice> {
  const { Ed25519Keypair } = await import('@mysten/sui/keypairs/ed25519');
  return {
    name: 'Test wallet (dev)',
    icon: '',
    async connect() {
      let secret: string | null = null;
      try {
        secret = sessionStorage.getItem('suikart-dev-key');
      } catch {}
      const kp = secret ? Ed25519Keypair.fromSecretKey(secret) : new Ed25519Keypair();
      try {
        sessionStorage.setItem('suikart-dev-key', kp.getSecretKey());
      } catch {}
      return {
        address: kp.toSuiAddress(),
        signPersonalMessage: async (m) => (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature,
      };
    },
  };
}

/** 0x1234…cdef */
export function shortAddress(a: string) {
  return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a;
}
