// The wallet sign-in check (shared/net/signin.ts) used by both race servers. Key-based wallets (Ed25519,
// Secp256k1) sign with a key the SDK checks locally: no node call, no gas. Social-login proofs are
// not accepted in the .
//   node --experimental-strip-types scripts/test-signin.mjs
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { checkSignin } from '../shared/net/signin.ts';
import { getZkLoginSignature } from '@mysten/sui/zklogin';

const failures = [];
const check = (ok, what) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + what);
  if (!ok) failures.push(what);
};
const msg = new TextEncoder().encode('SuiKart sign-in\nNonce: abc');

const a = new Ed25519Keypair(),
  b = new Ed25519Keypair(),
  k1 = new Secp256k1Keypair();
let r = await checkSignin(msg, (await a.signPersonalMessage(msg)).signature, a.toSuiAddress());
check(r.ok, 'an Ed25519 wallet signs in');
r = await checkSignin(msg, (await k1.signPersonalMessage(msg)).signature, k1.toSuiAddress());
check(r.ok, 'a Secp256k1 wallet signs in');
r = await checkSignin(msg, (await b.signPersonalMessage(msg)).signature, a.toSuiAddress());
check(
  !r.ok && r.code === 'wrong_account' && r.signer === b.toSuiAddress(),
  'a good signature by another account is "wrong_account" and names the signer',
);
r = await checkSignin(
  new TextEncoder().encode('another message'),
  (await a.signPersonalMessage(msg)).signature,
  a.toSuiAddress(),
);
check(!r.ok && r.code === 'bad_signature', 'a signature over another message is refused');
for (const junk of ['', 'not base64 !!', 'AAAA'])
  ((r = await checkSignin(msg, junk, a.toSuiAddress())),
    check(!r.ok && r.code === 'bad_signature', `junk (${JSON.stringify(junk)}) is refused`));

// A properly formed zkLogin signature (dummy proof points, real ephemeral signature): refused without a
// client, and a client that fails must surface as 'unavailable', never as a bad signature.
const eph = new Ed25519Keypair();
const ephSig = await eph.signPersonalMessage(msg);
const zkSig = getZkLoginSignature({
  inputs: {
    proofPoints: {
      a: ['0', '0'],
      b: [
        ['0', '0'],
        ['0', '0'],
      ],
      c: ['0', '0'],
    },
    issBase64Details: {
      value: btoa('"iss":"https://accounts.google.com",').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      indexMod4: 0,
    },
    headerBase64: '',
    addressSeed: '0',
  },
  maxEpoch: 999,
  userSignature: Uint8Array.from(atob(ephSig.signature), (c) => c.charCodeAt(0)).slice(1),
});
r = await checkSignin(msg, zkSig, a.toSuiAddress());
check(!r.ok && r.code === 'bad_signature', 'a zkLogin proof without a client is refused');
const downClient = {
  core: {
    verifyZkLoginSignature: async () => {
      throw new Error('RPC down');
    },
  },
};
r = await checkSignin(msg, zkSig, a.toSuiAddress(), downClient);
check(!r.ok && r.code === 'unavailable', 'a zkLogin proof with a failing client is "unavailable", not a bad signature');
const okClient = { core: { verifyZkLoginSignature: async () => ({ success: true, errors: [] }) } };
r = await checkSignin(msg, zkSig, a.toSuiAddress(), okClient);
check(!r.ok && r.code === 'wrong_account' && !!r.signer, 'a zkLogin proof for another address is "wrong_account"');

if (failures.length) process.exit(1);
