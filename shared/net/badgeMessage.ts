// The exact claim bytes the Move contract verifies (badge::message): domain "SUIKART_V1", then the registry
// id, len-prefixed race id, the 32-byte state hash, the recipient, len-prefixed track id, the position, and
// the expiry, with lengths as 8-byte little-endian. Pure (no Buffer), so the Node server and the Cloudflare
// race worker sign identical bytes. Keep in step with contracts/badge/sources/badge.move::message.
export function pushLenBytes(len: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, BigInt(len), true);
  return out;
}

export function addr32(address: string): Uint8Array {
  const hex = address.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('badge address must be 32 bytes');
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function badgeClaimMessage(
  registryId: string,
  raceId: Uint8Array,
  stateHash: Uint8Array,
  recipient: string,
  trackId: Uint8Array,
  position: number,
  expiresAtMs: number,
): Uint8Array {
  if (stateHash.length !== 32) throw new Error('badge state_hash must be 32 bytes');
  if (raceId.length === 0 || trackId.length === 0) throw new Error('badge ids must not be empty');
  if (!Number.isInteger(position) || position < 1 || position > 3) throw new Error('badge position must be 1-3');
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0)
    throw new Error('badge expiry must be a positive integer');
  const parts: Uint8Array[] = [
    new TextEncoder().encode('SUIKART_V1'),
    addr32(registryId),
    pushLenBytes(raceId.length),
    raceId,
    stateHash,
    addr32(recipient),
    pushLenBytes(trackId.length),
    trackId,
    new Uint8Array([position]),
    pushLenBytes(expiresAtMs),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
