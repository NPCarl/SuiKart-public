# SuiKart race server on Cloudflare

This is the live online race server. It's a Cloudflare Worker named `suikart-race`, separate from the game site. Each race room is one Durable Object, and one more object — the lobby directory — signs players in and lists the games. Durable Objects were chosen because a race room that crashes costs one race, not the whole server.

The production build connects to `wss://suikart-race.tapdroponsui.workers.dev/lobby` (`RACE_SERVER` in `src/main.ts`; `VITE_SUIKART_SERVER` at build time overrides it).

## What's in here

| File | What it does |
|---|---|
| `src/index.ts` | Front door. Routes `/lobby` to the directory and `/room/<lobby id>` to that room's object; checks the browser Origin. |
| `src/lobbyDirectory.ts` | The lobby directory (one object): wallet sign-in, signed session tokens, the list of waiting games. Its sockets hibernate, so players sitting on it during a race cost nothing. |
| `src/raceRoom.ts` | The room object: accepts WebSockets, sign-in, the seat and the join, keeps the race log in the object's SQLite storage. |
| `src/roomLobby.ts` | The room's lobby store. Stands where `server/src/chain/freeChain.ts` stands on the Node server. |
| `test/proof.mjs` | Runs a real race through one room with the game's own network client and checks timing and replays. |
| `test/online.mjs` | The whole player flow through the directory: sign in, create, list, join, host start, race, race again, leave, one seat per wallet, forged tokens. |

## How a player gets into a race

1. The game opens `wss://<host>/lobby` and signs in there (`hello`, `challenge`, `auth`) — one wallet signature. The directory answers `authed` with a session token (24 h, HMAC-signed with a key kept in the directory's storage).
2. `lobbies` lists the waiting games (rooms report their queue to the directory as it changes and every 5 s; a game not heard from in 15 s drops off the list).
3. `create` opens a new room object with the track, items and class, holding the creator's seat as host. A host who never arrives within 45 s loses the game.
4. The game opens that room's socket, sends `resume` with the token (the room asks the directory to check it — no second signature), then `join`.
5. Waiting room, race and results run on the room's socket. RACE AGAIN or LEAVE closes it and goes back to the directory socket, which stays open.
6. One waiting game per wallet: when a wallet takes a seat, the directory tells any other game it was waiting in to give that seat up.

The client side is `src/net/netClient.ts`: a server URL ending in `/lobby` switches it to this two-socket mode. The Node server keeps the single socket.

## The race itself

I didn't reimplement the race. The object hosts the same `Room`, `RaceEngine`, `AuthService`, rate limiter and protocol parser as the Node server (`server/src`, `shared/net`, `shared/sim`). The only change to `server/src` was one optional hook, `RoomDeps.openLog`, so a host can say where the race log goes. The Node server and its tests are otherwise untouched and still pass.

Protocol: `shared/net/protocol.ts`, as the Node server speaks it, except that `lobbies` and `create` go to the directory. The game creates a game or joins one, and the shared `Room` already does the room's side of it: the queue and host in every `lobby` message, names into `lobby` and `start`, the host's `go` to start early, `leave`, a second `join` to update a seat, 2 people to start, CPUs always on Hard, and a seat given up when its player leaves or drops before the start. What a room can't do is the directory's side: `lobbies` and `create`.

## Run it

```sh
npm ci                       # repo root (the room code uses the root's @mysten/sui)
cd race-worker && npm ci
npm run test:online          # the player flow through the directory, local runtime
npm run proof                # 6 humans, Sno-Fi Summit, local runtime
npm run proof -- --humans 1 --track coral-city-circuit
npm run proof -- --url wss://suikart-race.<account>.workers.dev   # a deployed Worker
npm run typecheck
```

`npm run proof` starts `wrangler dev` by itself and stops it afterwards.

Deploy by hand, from this folder: `npx wrangler deploy`. It updates the Worker `suikart-race` and does not touch the game site. Workers Builds for the site ignores this folder, so **a change here goes live only when it is deployed by hand**.

`npm run proof -- --url ...` against the deployed Worker needs `SUIKART_PROOF=1`, which is off for real players. `npm run test:online -- --url wss://suikart-race.tapdroponsui.workers.dev` needs nothing switched on; its bots race on the live server for about two minutes (the live fill countdown is 10 minutes, so the host starts the race).

## Proof results (local runtime)

| Run | Tick rate | Snapshot gap (target 50 ms) | Result |
|---|---|---|---|
| 6 humans, Sno-Fi Summit, 1 lap | 60.00 /s over 82.1 s | median 50.0, p95 52.2, p99 55.1, max 70.4 ms | PASS |
| 1 human + 5 CPUs, Coral City, 1 lap | 60.11 /s over 62.3 s | median 50.0, p95 51.7, p99 53.3, max 61.4 ms | PASS |

In both runs every player got the same result, and the race log replayed to the same winner, order, end tick and final-state hash inside the Worker and in Node.

Nothing has been measured on Cloudflare's real network yet — timer behaviour, CPU speed, latency to players. That needs one manual deploy and `npm run proof -- --url ...`.

## Replays and the runtime

The first version of this proof found that a race log replayed in Node reached the same winner but a different final-state hash than inside the Worker: `Math.sin`, `Math.cos`, `Math.atan2`, `Math.exp`, `Math.acos` and `**` with a fractional exponent return slightly different last digits in different JavaScript engines.

So `shared/sim/exactMath.ts` is built only from operations every engine computes identically:

- A race log replays to the same hash here (`GET /room/<lobby id>/replay`) and in Node (`server`: `npm run replay`). Checked in Cloudflare's runtime and Node 22 and 24. By construction the same holds in any engine; Firefox and Safari haven't been run yet.
- `GET /exact-math` (proof build) reports the math fingerprint as computed inside Cloudflare's runtime; `npm run proof` checks it against the recorded one.
- The game build fails if anything under `shared/sim` uses engine-dependent math again (`scripts/test-exact-math.mjs`).

## Settings

`wrangler.jsonc` `vars` (names match the Node server's): `SUIKART_AUTH_DOMAIN`, `SUIKART_ALLOWED_ORIGINS`, `SUIKART_BANNED`, `SUIKART_FILL_COUNTDOWN_MS`, `SUIKART_LAPS`, `SUIKART_MAX_RACE_SECONDS`, `SUIKART_ITEMS`, `SUIKART_TRACK_ID`, `SUIKART_LOG_LEVEL`, `SUIKART_MIN_HUMANS` (default 2; tests only), `SUIKART_MAX_OPEN_GAMES` (default 50).

`SUIKART_ALLOWED_ORIGINS` is the game's site. A custom domain for the game has to be added to it, or browsers on that domain are refused. Requests with no Origin (bots) are let through.

Proof build only: `SUIKART_PROOF=1` lets the first connection pick the track and serves `/room/<id>/log` and `/room/<id>/replay`. **Turn `SUIKART_PROOF` off before real players.**

## Not built yet

1. Profiles, unique names, presence.
2. A long replay on Cloudflare may exceed the default 30 s CPU limit of one request (Coral City, 3 laps, 5 CPUs took about 22 s of CPU in Node).
3. Rejoining a race after a reload. A player whose page reloads mid-race keeps their kart for the 30 s grace, but the game has no button to go back into a race in progress yet.

## zkLogin verification

Google (zkLogin) sign-ins are verified through the Sui RPC endpoint in `SUIKART_RPC_URL` (`SUIKART_SUI_NETWORK` picks mainnet/testnet/devnet, default testnet). The URL must be `https://`; anything else is ignored and zkLogin proofs are refused. Store any API key in the URL as a Wrangler secret, not a plain var. Without `SUIKART_RPC_URL`, key-based wallets still sign in and zkLogin proofs are refused. The local Node server never verifies zkLogin proofs.