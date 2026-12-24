#!/usr/bin/env node
// End-to-end badge mint on testnet via the SDK (no CLI argument encoding):
// sign the claim with the attestation key, then call badge::mint signed by the
// demo minter wallet, which is also the recipient. Usage:
//   node scripts/badge-mint-sdk.mjs [race-id] [track-id] [position]
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { badgeClaimMessage, attestationKeypair } from './badge-claim.mjs';

const PACKAGE = '0x6dede35a53b47bb11fc48968544505ac984344a05921e2c20b3258fb7f5523ff';
const REGISTRY = '0x2f41d439c59dc33536c042b20a11ff2c45d8bee09e25e6a599531115c4d6d483';

const raceId = Buffer.from(process.argv[2] ?? 'demo-race-1');
const trackId = Buffer.from(process.argv[3] ?? 'coral-city');
const position = Number(process.argv[4] ?? 1);
const stateHash = createHash('sha256')
  .update(raceId.toString() + ' final state')
  .digest();

const { secret } = JSON.parse(readFileSync(process.env.HOME + '/.config/suikart/badge-minter.json', 'utf8'));
const minter = Ed25519Keypair.fromSecretKey(secret);
const recipient = minter.getPublicKey().toSuiAddress();
console.log('recipient (minter):', recipient);

const expiresAtMs = Date.now() + 24 * 60 * 60 * 1000;
const message = badgeClaimMessage(REGISTRY, raceId, stateHash, recipient, trackId, position, expiresAtMs);
const signature = await attestationKeypair().sign(message);
console.log('claim signed, signature bytes:', signature.length);

const client = new SuiGrpcClient({ baseUrl: 'https://fullnode.testnet.sui.io:443', network: 'testnet' });
const tx = new Transaction();
tx.moveCall({
  target: `${PACKAGE}::badge::mint`,
  arguments: [
    tx.object(REGISTRY),
    tx.pure.vector('u8', Array.from(raceId)),
    tx.pure.vector('u8', Array.from(stateHash)),
    tx.pure.vector('u8', Array.from(trackId)),
    tx.pure.u8(position),
    tx.pure.vector('u8', Array.from(signature)),
    tx.pure.u64(expiresAtMs),
    tx.object('0x6'), // shared Clock object
  ],
});
tx.setGasBudget(100_000_000);

const result = await client.signAndExecuteTransaction({ signer: minter, transaction: tx });
const digest = result.digest ?? result.Transaction?.digest;
console.log('digest:', digest);
const success = result.Transaction?.status?.success ?? result.effects?.status?.status === 'success';
console.log('success:', success);
if (!success) process.exit(1);
