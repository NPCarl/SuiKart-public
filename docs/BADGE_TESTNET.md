# Achievement badges on testnet

This is the original testnet verification record (Sui 1.86.1). The current badge package and race Worker target Sui mainnet. See the [current setup](../README.md#what-sui-does).

## Live IDs

| Thing | Value |
|---|---|
| Package | `0x6dede35a53b47bb11fc48968544505ac984344a05921e2c20b3258fb7f5523ff` |
| Registry (shared) | `0x2f41d439c59dc33536c042b20a11ff2c45d8bee09e25e6a599531115c4d6d483` |
| AdminCap | `0x29ee931c3ab718ba4e5ea96d3a3737a2935c624084118408e2d623a1cc82d9c8` |
| Publish tx | (see `contracts/badge/Published.toml`) |
| Pubkey registration tx | `MfJkAkXJDwgtSgsgM7vw6YrRR4cLpA5Pu1hr6y2Z6Nd` |
| Demo mint tx | `FfBKWMjGWPfVgE4s5hnQx98wXCWSivrY688zPcQEhmEn` |
| Demo Badge | `0x4d28a5ea71ee6ede69b9c8320277661e362ca25c08f7ed58d2061d183f3bf87f` (recipient `0x8e75…f2c6`, position 1, `demo-race-5` / `coral-city`) |

## Keys (never commit these)

- Attestation keypair: `~/.config/suikart/badge-attestation.pem` (0600). Its raw 32-byte public key (`abc54540…995450`) is registered in the Registry.
- Demo minter wallet: `~/.config/suikart/badge-minter.json` (0600, testnet only).

## How it works

`scripts/badge-claim.mjs` builds the claim message exactly as `contracts/badge/sources/badge.move::message` does (`SUIKART_V1` + registry id + length-prefixed race id + 32-byte state hash + recipient + length-prefixed track id + position + length-prefixed expiry) and signs it with the attestation key. `scripts/badge-mint-sdk.mjs` calls `badge::mint` signed by the recipient wallet; the contract verifies the signature on-chain, so a badge only exists for a server-signed result.

## Regression test

`node scripts/test-badge-claim.mjs` guards the 8-byte little-endian length prefix. (The first mint failed because JS `>>` wraps mod 32; the encoder now uses arithmetic.)

## To mint again

```sh
node scripts/badge-mint-sdk.mjs [race-id] [track-id] [position]
```

One badge per (recipient, race id) — re-running the same race id aborts with `EAlreadyMinted`. The local Node server signs claims for podium finishers; the in-game claim button is not wired up yet, and the live Cloudflare server does not sign claims yet.