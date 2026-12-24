// Exact 122-byte signed result message. Byte-for-byte the same encoding as
// the reference implementation in server/test/fixtures/genVectorsRef.mjs:
//   ULEB128(17) || "SUIKART_RESULT_V1" || arena_id(32) || lobby_id(32) || race_id(u64 LE) || winner(32)
// Signed with pure ed25519 (no prehash, no Sui intent, no hashing).
import crypto from 'node:crypto';

export const RESULT_DOMAIN = 'SUIKART_RESULT_V1';
const RESULT_DOMAIN_BYTES = Buffer.from(RESULT_DOMAIN, 'utf8');
const RESULT_PREFIX = Buffer.concat([Buffer.from([RESULT_DOMAIN_BYTES.length]), RESULT_DOMAIN_BYTES]);
export const RESULT_MESSAGE_LENGTH = 122;
const U64_MAX = (1n << 64n) - 1n;

function uleb128(n: number): Buffer {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return Buffer.from(out);
}
/** Strict 32-byte Sui address/object id. Accepts 0x-prefixed hex up to 64 digits (left-padded). */
export function addr32(hex: string): Buffer {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(hex)) throw new Error('bad address');
  return Buffer.from(hex.slice(2).padStart(64, '0'), 'hex');
}
export function normalizeAddress(hex: string): string {
  return '0x' + addr32(hex).toString('hex');
}

export function resultMessage(
  arenaId: string,
  lobbyId: string,
  raceId: bigint | number | string,
  winner: string,
): Buffer {
  if (typeof raceId === 'number' && !Number.isSafeInteger(raceId)) throw new Error('race_id must be a safe integer');
  if (typeof raceId === 'string' && !/^(0|[1-9]\d*)$/.test(raceId)) throw new Error('race_id must be decimal');
  const r = BigInt(raceId);
  if (r < 0n || r > U64_MAX) throw new Error('race_id out of u64 range');
  const race = Buffer.alloc(8);
  race.writeBigUInt64LE(r);
  const msg = Buffer.concat([
    uleb128(RESULT_DOMAIN_BYTES.length),
    RESULT_DOMAIN_BYTES,
    addr32(arenaId),
    addr32(lobbyId),
    race,
    addr32(winner),
  ]);
  if (msg.length !== RESULT_MESSAGE_LENGTH) throw new Error('result message length mismatch');
  return msg;
}

export function signResult(key: crypto.KeyObject, msg: Buffer): Buffer {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519')
    throw new Error('signResult requires an ed25519 private key');
  if (msg.length !== RESULT_MESSAGE_LENGTH || !msg.subarray(0, RESULT_PREFIX.length).equals(RESULT_PREFIX))
    throw new Error('refusing to sign non-result message');
  return crypto.sign(null, msg, key);
}
/** Raw 32-byte public key (what `set_server_pubkey` takes). */
export function rawPublicKey(key: crypto.KeyObject): Buffer {
  const pub = key.type === 'private' ? crypto.createPublicKey(key) : key;
  if (pub.asymmetricKeyType !== 'ed25519') throw new Error('rawPublicKey requires an ed25519 key');
  const spki = pub.export({ format: 'der', type: 'spki' });
  if (spki.length !== 44) throw new Error('unexpected ed25519 SPKI length');
  return spki.subarray(spki.length - 32);
}
/** ed25519 private key from a raw 32-byte seed. */
export function keyFromSeed(seed: Buffer): crypto.KeyObject {
  if (seed.length !== 32) throw new Error('ed25519 seed must be 32 bytes');
  const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  return crypto.createPrivateKey({ key: Buffer.concat([prefix, seed]), format: 'der', type: 'pkcs8' });
}
