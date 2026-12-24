# Badge testnet setup

This guide covers the historical testnet setup for the local Node server. The production race Worker and badge client now target Sui mainnet. Keep testnet keys and objects separate.

## 1. Get a testnet wallet

1. Open your wallet app (Sui Wallet, Slush, etc.).
2. Go to **Settings → Network → Testnet**. The address is the same as on other networks; only balances and objects are separate.
3. Note your testnet address (it starts with `0x`).

## 2. Get testnet SUI (the faucet)

Testnet SUI is free and has no real value. Pick one:

- **In your wallet:** most wallet apps have a "Faucet" or "Get testnet SUI" button under the wallet screen.
- **From a terminal (if you use the Sui CLI):**
  ```
  sui client faucet --address <your-testnet-address>
  ```
  Run it again if you need more.
- **Online:** go to `https://faucet.testnet.sui.io` and paste your address.

Check your balance in the wallet — it should show testnet SUI.

## 3. Server side

The local Node server needs two settings when it starts:

```
SUIKART_BADGE_KEY_FILE=<path to an ed25519 attestation key file, 0600, never committed>
SUIKART_BADGE_REGISTRY=0x2f41d439c59dc33536c042b20a11ff2c45d8bee09e25e6a599531115c4d6d483
```

Generate an ed25519 attestation keypair and register its public key in the Registry before starting the server. With those two settings, the server signs a badge claim for podium finishers (1st–3rd, non-DNF) at race end and sends it privately to that player's connection.

## 4. Test it

1. Start the local server with the two settings above.
2. Race locally and finish in the podium.
3. The server sends you a claim. Minting it from the result screen is not wired up yet; use `scripts/badge-mint-sdk.mjs` (see `docs/BADGE_TESTNET.md`).