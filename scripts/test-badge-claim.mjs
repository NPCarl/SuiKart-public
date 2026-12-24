#!/usr/bin/env node
// Regression test for the badge claim encoder (scripts/badge-claim.mjs).
// Guards the 8-byte little-endian length prefix: JS bitwise shifts wrap mod 32,
// so bytes 4-7 must come from arithmetic, not `>>`.
import assert from 'node:assert';
import { badgeClaimMessage, pushLen } from './badge-claim.mjs';

{
  const m = [];
  pushLen(m, 11);
  assert.deepEqual(m, [11, 0, 0, 0, 0, 0, 0, 0], 'small length stays in byte 0');
}
{
  const m = [];
  pushLen(m, 0x0102030405);
  assert.deepEqual(m, [5, 4, 3, 2, 1, 0, 0, 0], 'little-endian bytes in order');
}
{
  const msg = badgeClaimMessage(
    '0x669f35d366e91f22c84da2da86e14875ba3816811884f3e85e00f802b727917f',
    Buffer.from('demo-race-1'),
    Buffer.alloc(32, 0),
    '0x8e7518181915769f8ea5dc857da6e23cd8fe666e3673b2c4e05beff45cb3f2c6',
    Buffer.from('coral-city'),
    1,
    1_000_000,
  );
  assert.equal(msg.length, 152);
  assert.deepEqual([...msg.slice(144, 152)], [0x40, 0x42, 0x0f, 0, 0, 0, 0, 0]);
  // Race length prefix at offset 42 (10-byte domain + 32-byte registry id).
  assert.deepEqual([...msg.slice(42, 50)], [11, 0, 0, 0, 0, 0, 0, 0]);
  // Track length prefix: 42 + 8 + 11 + 32 + 32 = 125.
  assert.deepEqual([...msg.slice(125, 133)], [10, 0, 0, 0, 0, 0, 0, 0]);
}
{
  // Review findings: malformed inputs must throw, not silently sign wrong bytes.
  const good = {
    registryId: '0x669f35d366e91f22c84da2da86e14875ba3816811884f3e85e00f802b727917f',
    raceId: Buffer.from('demo-race-1'),
    stateHash: Buffer.alloc(32, 0),
    recipient: '0x8e7518181915769f8ea5dc857da6e23cd8fe666e3673b2c4e05beff45cb3f2c6',
    trackId: Buffer.from('coral-city'),
    position: 1,
    expiresAtMs: 1_000_000,
  };
  const call = (over = {}) => {
    const v = { ...good, ...over };
    return badgeClaimMessage(v.registryId, v.raceId, v.stateHash, v.recipient, v.trackId, v.position, v.expiresAtMs);
  };
  assert.throws(() => call({ recipient: '0x123' }), /32-byte hex address/);
  assert.throws(() => call({ position: 256 }), /position must be/);
  assert.throws(() => call({ position: -1 }), /position must be/);
  assert.throws(() => call({ stateHash: Buffer.alloc(31) }), /exactly 32 bytes/);
  assert.throws(() => call({ raceId: 'demo-race-1' }), /byte arrays/);
  assert.throws(() => call({ raceId: Buffer.alloc(0) }), /must not be empty/);
  assert.throws(() => call({ raceId: Buffer.alloc(1025) }), /at most 1024 bytes/);
  assert.throws(() => call({ expiresAtMs: 0 }), /positive integer/);
}
console.log('badge claim encoder: PASS');
