// Checks a wallet's signed sign-in message. Key-based wallets (Ed25519, Secp256k1) are checked locally by the
// SDK — no node call, no gas, no transaction. Social-login (zkLogin) proofs are accepted only when a Sui
// client is passed in; without one they are refused, never checked against a default endpoint. The
// race-worker passes a client when SUIKART_RPC_URL is configured; the local Node server passes none and
// stays key-based.
import { verifyPersonalMessageSignature } from '@mysten/sui/verify';
import { parseSerializedSignature } from '@mysten/sui/cryptography';
import type { ClientWithCoreApi } from '@mysten/sui/client';

export type SigninCheck =
  | { ok: true }
  /** `wrong_account`: a good signature, but made by `signer`, not the account that asked to sign in. */
  | { ok: false; code: 'bad_signature' | 'wrong_account' | 'unavailable'; signer?: string };

/**
 * Whether `signature` is `address` signing `message` as a Sui personal message. `address` must already be normalised
 * (0x and 64 lower-case hex digits).
 *
 * `unavailable` means a zkLogin signature could not be checked because the Sui client failed (RPC down,
 * timeout): callers must not punish the player for it, and must not treat it as a bad signature.
 *
 * @param suiClient Optional client for verifying zkLogin/social proofs via RPC.
 */
export async function checkSignin(
  message: Uint8Array,
  signature: string,
  address: string,
  suiClient?: ClientWithCoreApi,
): Promise<SigninCheck> {
  let scheme: string;
  try {
    scheme = parseSerializedSignature(signature).signatureScheme;
  } catch {
    return { ok: false, code: 'bad_signature' };
  }
  const isZkLogin = scheme === 'ZkLogin';
  if (isZkLogin && !suiClient) {
    // No client: refuse rather than let the SDK fall back to a default endpoint we do not control.
    return { ok: false, code: 'bad_signature' };
  }
  try {
    const pk = await verifyPersonalMessageSignature(
      message,
      signature,
      suiClient ? { client: suiClient, address } : { address },
    );
    return pk.verifyAddress(address) ? { ok: true } : { ok: false, code: 'bad_signature' };
  } catch {
    /* not a good signature for this address: fall through */
  }
  // Not this account's signature. A good signature by another account means the wallet signed with a different
  // account from the one it shared: say which, so the player can switch to it.
  try {
    const pk = await verifyPersonalMessageSignature(message, signature, suiClient ? { client: suiClient } : {});
    const signer = pk.toSuiAddress();
    if (signer !== address) return { ok: false, code: 'wrong_account', signer };
  } catch {
    if (isZkLogin && suiClient) return { ok: false, code: 'unavailable' };
    /* not a good signature by anyone */
  }
  return { ok: false, code: 'bad_signature' };
}
