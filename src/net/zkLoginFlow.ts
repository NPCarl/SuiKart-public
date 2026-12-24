import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import {
  ZkLoginSigner,
  decodeJwt,
  genAddressSeed,
  type ZkLoginSignatureInputs,
  generateNonce,
  generateRandomness,
} from '@mysten/sui/zklogin';
import { ZkProverClient, ZkWalletClient } from '@shinami/clients/sui';
import { fromBase64 } from '@mysten/sui/utils';
import type { WalletSigner } from './netClient.ts';
import type { ZkLoginConfig } from './zklogin.ts';

const PENDING_KEY = 'suikart-zklogin-pending';

/** Start the Google round trip: stash the ephemeral key, then leave for Google. Returns when it must reload. */
export async function startGoogleSignIn(cfg: ZkLoginConfig): Promise<never> {
  const client = new SuiGraphQLClient({ url: cfg.rpcUrl, network: cfg.network });
  const state = await client.core.getCurrentSystemState();
  const maxEpoch = Number(state.systemState.epoch) + 2;
  const ephemeral = new Ed25519Keypair();
  const randomness = generateRandomness();
  const nonce = generateNonce(ephemeral.getPublicKey(), maxEpoch, BigInt(randomness));
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ secret: ephemeral.getSecretKey(), maxEpoch, randomness }));
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('response_type', 'id_token');
  url.searchParams.set('scope', 'openid email');
  url.searchParams.set('client_id', cfg.clientId);
  // Keep the redirect plain (origin + path only) so the console entry is the simple form; the
  // ?server= choice survives the Google round trip in sessionStorage instead, where main.ts reads it.
  const server = new URLSearchParams(window.location.search).get('server');
  if (server && /^(wss?|https?):\/\//.test(server)) sessionStorage.setItem('suikart-server', server);
  url.searchParams.set('redirect_uri', window.location.origin + window.location.pathname);
  url.searchParams.set('nonce', nonce);
  window.location.assign(url.toString());
  // Never settle: callers must not treat the redirect as a failure and reopen the picker.
  return new Promise<never>(() => {});
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms)),
  ]);
}

export async function finishGoogleSignIn(cfg: ZkLoginConfig, jwt: string): Promise<WalletSigner> {
  let stage = 'pending state';
  const t0 = performance.now();
  const mark = (s: string) => {
    stage = s;
    console.info('[zklogin] stage', s, Math.round(performance.now() - t0), 'ms');
  };
  try {
    mark('pending state');
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as {
      secret: string;
      maxEpoch: number;
      randomness: string;
    } | null;
    if (!pending) throw new Error('Google sign-in state was lost; please try again.');
    const decoded = decodeJwt(jwt);
    const ephemeral = Ed25519Keypair.fromSecretKey(pending.secret);
    mark('nonce');
    const expectedNonce = generateNonce(ephemeral.getPublicKey(), pending.maxEpoch, BigInt(pending.randomness));
    const gotNonce = (decoded as { nonce?: string }).nonce;
    if (gotNonce !== expectedNonce) throw new Error('token is from a different sign-in attempt; please try again.');
    mark('wallet');
    const wallet = await withTimeout(
      new ZkWalletClient('proxy', `${cfg.proxyUrl}/zkwallet`).getOrCreateZkLoginWallet(jwt, 'sub'),
      30_000,
      'wallet service',
    );
    stage = 'proof';
    const proof = await withTimeout(
      new ZkProverClient('proxy', `${cfg.proxyUrl}/zkprover`).createZkLoginProof(
        jwt,
        pending.maxEpoch,
        ephemeral.getPublicKey(),
        BigInt(pending.randomness),
        wallet.salt,
        'sub',
      ),
      90_000,
      'prover',
    );
    mark('signer');
    const addressSeed = genAddressSeed(wallet.salt, 'sub', decoded.sub, decoded.aud).toString();
    const signer = new ZkLoginSigner({
      ephemeralSigner: ephemeral,
      maxEpoch: pending.maxEpoch,
      inputs: { ...(proof.zkProof as unknown as ZkLoginSignatureInputs), addressSeed },
      legacyAddress: false,
      address: wallet.address,
      client: new SuiGraphQLClient({ url: cfg.rpcUrl, network: cfg.network }),
    });
    mark('sign');
    await signer.signPersonalMessage(new TextEncoder().encode('suikart zklogin self-test'));
    sessionStorage.removeItem(PENDING_KEY);
    mark('done');
    return {
      address: wallet.address,
      async signPersonalMessage(message: string): Promise<string> {
        return (await signer.signPersonalMessage(new TextEncoder().encode(message))).signature;
      },
      async signTransaction({
        transactionBytes,
      }: {
        transactionBytes: string;
      }): Promise<{ bytes: string; signature: string }> {
        if (cfg.network !== 'mainnet') throw new Error('Trophy claims require Sui mainnet.');
        const signed = await signer.signTransaction(fromBase64(transactionBytes));
        return { bytes: signed.bytes, signature: signed.signature };
      },
    };
  } catch (e) {
    console.error('[zklogin] failed at', stage, e);
    throw new Error(`Google sign-in failed (${stage}): ${(e as Error).message}`);
  }
}
