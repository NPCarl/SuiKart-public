// The wallet sign-in check (shared/net/signin.ts) used by both race servers. Key-based wallets (Ed25519,
// Secp256k1) sign with a key the SDK checks locally: no node call, no gas. Social-login proofs are
// not accepted in the .
//   node --experimental-strip-types scripts/test-signin.mjs
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { parseClientMessage } from '../shared/net/protocol.ts';
import { checkSignin } from '../shared/net/signin.ts';
import { getZkLoginSignature, toZkLoginPublicIdentifier } from '@mysten/sui/zklogin';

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
// Decimal proof coordinates are much longer than the single-digit dummy inputs used in unit tests.
const coord = '1'.repeat(76);
const zkSig = getZkLoginSignature({
  inputs: {
    proofPoints: {
      a: [coord, coord, '1'],
      b: [
        [coord, coord],
        [coord, coord],
        ['1', '0'],
      ],
      c: [coord, coord, '1'],
    },
    issBase64Details: {
      value: btoa('"iss":"https://accounts.google.com",').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      indexMod4: 0,
    },
    headerBase64: btoa(JSON.stringify({ alg: 'RS256', kid: 'a'.repeat(40), typ: 'JWT' })),
    addressSeed: coord,
  },
  maxEpoch: 999,
  userSignature: Uint8Array.from(atob(ephSig.signature), (c) => c.charCodeAt(0)).slice(1),
});
const frame = (signature) => JSON.stringify({ t: 'auth', address: a.toSuiAddress(), signature });
check(frame(zkSig).length > 1024, 'fixture covers a large Google sign-in frame');
check(parseClientMessage(frame(zkSig))?.signature === zkSig, 'the lobby parser preserves the entire proof');
check(!parseClientMessage(frame('A'.repeat(2736))), 'oversized signatures are rejected');
check(!parseClientMessage(frame('!'.repeat(1400))), 'invalid base64 is rejected');
check(!parseClientMessage(' '.repeat(1024) + '{"t":"lobbies"}'), 'ordinary messages keep the original cap');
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

const googleAddress = toZkLoginPublicIdentifier(BigInt(coord), 'https://accounts.google.com', {
  legacyAddress: false,
}).toSuiAddress();
r = await checkSignin(msg, zkSig, googleAddress, okClient);
check(r.ok, 'a matching Google address is accepted when the verifier confirms the proof');

if (failures.length) process.exit(1);
