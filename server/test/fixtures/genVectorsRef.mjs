// Verbatim copy of the reference encoder from
// reference implementation of the signed result message
// (resultMessage + helpers + keyFromSeed). Used to cross-check the server's
// encoder byte-for-byte. Keep in sync if the contract format changes.
import crypto from 'node:crypto';

export const DOMAIN = Buffer.from('SUIKART_RESULT_V1', 'utf8');

export function uleb128(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return Buffer.from(out);
}

export function u64le(v) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
}

export function addr32(hex) {
  const h = hex.replace(/^0x/, '').padStart(64, '0');
  if (h.length !== 64) throw new Error(`bad address ${hex}`);
  return Buffer.from(h, 'hex');
}

/** Exact bytes the contract verifies. */
export function resultMessage(arenaId, lobbyId, raceId, winner) {
  return Buffer.concat([
    uleb128(DOMAIN.length),
    DOMAIN,
    addr32(arenaId),
    addr32(lobbyId),
    u64le(raceId),
    addr32(winner),
  ]);
}

/** Deterministic ed25519 key from a 32-byte seed (PKCS#8 DER wrapper). */
export function keyFromSeed(seed) {
  const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const priv = crypto.createPrivateKey({ key: Buffer.concat([prefix, seed]), format: 'der', type: 'pkcs8' });
  const spki = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' });
  return { priv, pub: spki.subarray(spki.length - 32) };
}

// Known-answer vector t0_p2 (key A = seed 0xa1 x32).
export const KAT_T0_P2 = {
  pubkeyA: 'bc7cbcb5636375fa1d82434d466724d92377f53b980695dd49d26d0ce12205a5',
  arena: '0x034401905bebdf8c04f3cd5f04f442a39372c8dc321c29edfb4f9cb30b23ab96',
  lobby: '0x01c5e4703d8ab941c77c53ac590c7764b9e6f197cd1bb6692613a1d3df9a2564',
  race: 1,
  winner: '0x00000000000000000000000000000000000000000000000000000000000000b2',
  msg: '115355494b4152545f524553554c545f5631034401905bebdf8c04f3cd5f04f442a39372c8dc321c29edfb4f9cb30b23ab9601c5e4703d8ab941c77c53ac590c7764b9e6f197cd1bb6692613a1d3df9a2564010000000000000000000000000000000000000000000000000000000000000000000000000000b2',
  sig: '444c4ab2a4c2f5392bc33d86222629dcda1a40d0381f560116f55866a6a7f68a2677551accd55ec14c210014396f6ab88da680b69368e5bc7527cdfa72d97e0d',
};
