// Google sign-in via zkLogin (Shinami wallet + prover services, through the race Worker's /shinami
// proxy: Shinami has no CORS headers, so the browser cannot call it directly, and the real key stays
// server-side). Offered only when the build is configured with a Google client id and the proxy URL
// (VITE_ZKLOGIN_*); otherwise the choice is hidden and sign-in stays wallet-only. Signing a personal
// message is free: no gas, no coins move.
// Trophy sponsorship uses /trophy/sponsor for both sign-in methods.
import type { WalletChoice } from './wallet.ts';
import type { WalletSigner } from './netClient.ts';

export type ZkLoginConfig = {
  clientId: string;
  /** Race Worker's /shinami proxy base, e.g. http://127.0.0.1:8787/shinami. */
  proxyUrl: string;
  network: 'mainnet' | 'testnet' | 'devnet';
  rpcUrl: string;
};

// Public fullnodes dropped JSON-RPC, so the epoch lookup uses the GraphQL endpoint instead.
const RPC_URLS: Record<ZkLoginConfig['network'], string> = {
  mainnet: 'https://graphql.mainnet.sui.io/graphql',
  testnet: 'https://graphql.testnet.sui.io/graphql',
  devnet: 'https://graphql.devnet.sui.io/graphql',
};

function config(): ZkLoginConfig | null {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  const clientId = env.VITE_ZKLOGIN_CLIENT_ID;
  const proxyUrl = env.VITE_ZKLOGIN_PROXY_URL;
  if (!clientId || !proxyUrl) return null;
  const network = (env.VITE_ZKLOGIN_NETWORK ?? 'testnet') as ZkLoginConfig['network'];
  if (!RPC_URLS[network]) return null;
  return { clientId, proxyUrl, network, rpcUrl: env.VITE_ZKLOGIN_RPC_URL ?? RPC_URLS[network] };
}

export function googleReturn(): { token: string } | { error: string } | null {
  const h = new URLSearchParams(window.location.hash.slice(1));
  const q = new URLSearchParams(window.location.search);
  const token = h.get('id_token') ?? q.get('id_token');
  if (token) return { token };
  const error = h.get('error') ?? q.get('error');
  return error ? { error } : null;
}

export function clearGoogleReturn() {
  const u = new URL(window.location.href);
  u.hash = '';
  for (const k of ['id_token', 'error', 'state']) u.searchParams.delete(k);
  window.history.replaceState(null, '', u.toString());
}

/** The Google (zkLogin) sign-in choice, or null when the build has no zkLogin configuration. */
let finishing: Promise<WalletSigner> | null = null;

export function googleChoice(): WalletChoice | null {
  const cfg = config();
  if (!cfg) return null;
  return {
    name: 'Google',
    icon: '',
    async connect(): Promise<WalletSigner> {
      // Google returns the id_token in the URL fragment (#id_token=...), not the query string.
      const jwt =
        new URLSearchParams(window.location.hash.slice(1)).get('id_token') ??
        new URLSearchParams(window.location.search).get('id_token');
      if (jwt) {
        if (!finishing) {
          finishing = import('./zkLoginFlow.ts')
            .then((m) => m.finishGoogleSignIn(cfg, jwt))
            .finally(() => {
              clearGoogleReturn();
            });
        }
        return finishing;
      }
      return (await import('./zkLoginFlow.ts')).startGoogleSignIn(cfg);
    },
  };
}
