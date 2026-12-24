#!/usr/bin/env node
// Badge attestation demo (testnet): builds the exact claim message the Move contract
// verifies and signs it with the attestation key. The message layout mirrors
// contracts/badge/sources/badge.move::message(). Minting is done by badge-mint.sh
// (sui client call), which needs the CLI wallet's key.
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function pushLen(m, len) {
  // JS bitwise shifts are mod 32, so use arithmetic instead.
  for (let i = 0; i < 8; i++) m.push(Math.floor(len / 256 ** i) % 256);
}

// Return the 8-byte little-endian prefix as a Buffer, so callers can
// Buffer.concat instead of spreading huge arrays into push().
export function pushBytes(len) {
  const m = [];
  pushLen(m, len);
  return Buffer.from(m);
}

function addressBytes(hex, label) {
  const clean = typeof hex === 'string' ? hex.replace(/^0x/, '') : '';
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) throw new Error(`${label} must be a 32-byte hex address`);
  return Buffer.from(clean, 'hex');
}

export function badgeClaimMessage(registryId, raceId, stateHash, recipient, trackId, position, expiresAtMs) {
  if (!(raceId instanceof Uint8Array) || !(trackId instanceof Uint8Array) || !(stateHash instanceof Uint8Array)) {
    throw new Error('raceId, trackId and stateHash must be byte arrays');
  }
  if (stateHash.length !== 32) throw new Error('stateHash must be exactly 32 bytes');
  if (!Number.isInteger(position) || position < 0 || position > 255)
    throw new Error('position must be an integer 0-255');
  if (raceId.length === 0 || trackId.length === 0) throw new Error('raceId and trackId must not be empty');
  if (raceId.length > 1024 || trackId.length > 1024) throw new Error('raceId and trackId must be at most 1024 bytes');
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0) throw new Error('expiresAtMs must be a positive integer');
  return Buffer.concat([
    Buffer.from('SUIKART_V1'),
    addressBytes(registryId, 'registryId'),
    pushBytes(raceId.length),
    Buffer.from(raceId),
    Buffer.from(stateHash),
    addressBytes(recipient, 'recipient'),
    pushBytes(trackId.length),
    Buffer.from(trackId),
    Buffer.from([position]),
    pushBytes(expiresAtMs),
  ]);
}

// The attestation keypair is stored as an openssl PEM (private key only, 0600).
// Derive the 32-byte seed from the PKCS#8 DER (last 32 bytes of the 48-byte key).
export function attestationKeypair() {
  const pem = readFileSync(process.env.HOME + '/.config/suikart/badge-attestation.pem', 'utf8');
  const b64 = pem.replace(/-----.*-----/g, '').replace(/\s+/g, '');
  const der = Buffer.from(b64, 'base64');
  // Ed25519 PKCS#8 keys start with a fixed 16-byte prefix; X25519 shares the
  // length but not the algorithm OID, so check the prefix too.
  if (der.length !== 48 || der.subarray(0, 16).toString('hex') !== '302e020100300506032b657004220420') {
    throw new Error('not an ed25519 PKCS#8 key');
  }
  return Ed25519Keypair.fromSecretKey(der.subarray(der.length - 32));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const recipient = process.argv[2] ?? '0x7f274e507ad99eff118b826914d200325672808ddf72114ee053892364ab2b6f';
  const raceId = Buffer.from(process.argv[3] ?? 'demo-race-1');
  const trackId = Buffer.from(process.argv[4] ?? 'coral-city');
  const position = Number(process.argv[5] ?? 1);
  const stateHash = createHash('sha256')
    .update(raceId.toString() + ' final state')
    .digest();
  const kp = attestationKeypair();
  const message = badgeClaimMessage(
    '0x369cec08c7b4456beb74fd31c7ccb35509abedab1037dffb68e545b0cb05c42c',
    raceId,
    stateHash,
    recipient,
    trackId,
    position,
    Date.now() + 24 * 60 * 60 * 1000,
  );
  const signature = await kp.sign(message);
  console.log(
    JSON.stringify({
      recipient,
      raceId: raceId.toString(),
      stateHash: stateHash.toString('hex'),
      trackId: trackId.toString(),
      position,
      signature: Buffer.from(signature).toString('base64'),
    }),
  );
}
