# SuiKart race server

This is the authoritative online race server. It runs the same 60 Hz simulation as the game (`shared/sim`) and only lets a wallet into a race if that wallet is seated in a game someone created or joined over WebSocket. Players sign in with a wallet message — no transaction, no gas.

Single-player against the CPUs stays in the browser and never touches this server. The Cloudflare version of this server lives in `race-worker/` — one Durable Object per race room, hosting this same room code. The live server runs on Cloudflare because one crash should cost one race, not the whole server.

## How a game works

- **Create:** `{t:'create',track,items?,kart?,name?}` opens a game on any track and seats the creator as host. Answer: a `lobby` message. Errors: `bad_track`, `too_many_games` (`SUIKART_MAX_GAMES`, default 50).
- **Join:** `{t:'lobbies'}` lists games waiting for racers, oldest first. `{t:'join',lobby,kart?,name?}` takes a seat. A game that filled or started answers `lobby_full` / `race_started`; a gone one, `lobby_unavailable`.
- **The queue:** every `lobby` message carries `players` (seat order), `host`, `track`, `min` and `max`, so the waiting room shows who is there.
- **Starting:** a race needs 2 connected humans. Then a fill countdown runs (45 s by default, `SUIKART_FILL_COUNTDOWN_MS`). It starts when the countdown ends, at once when all 6 seats fill, or when the host sends `{t:'go'}`. Dropping below 2 humans stops the countdown. Empty seats are filled by CPUs.
- **CPUs are always on Hard.** There is no difficulty setting, on the server or in the game.
- **Items:** the creator's choice. While alone, the host can change it by sending `join` again. Fixed once a second player sits.
- **Leaving:** `{t:'leave'}` or a dropped connection gives up the seat of a game that hasn't started. The next in the queue becomes host, and a game nobody is left in closes.
- **One seat per wallet:** creating or joining a game leaves any other game that wallet was waiting in.
- **Names:** `name` goes through the same filter as the profile page. A name that fails is not shown; clients fall back to the short address.

There is no blockchain in this server. `src/chain/freeChain.ts` stands in for the chain, and results carry empty `message` / `signature` fields: nothing is signed here.

## Run it locally

```bash
cd server && npm install
SUIKART_FILL_COUNTDOWN_MS=10000 npm start
# Then open two tabs of `npm run dev`: http://localhost:5173/?mp=ws://localhost:8787
npm test                            # node:test, no network
npm run typecheck
npm run replay -- data/races/race-*.jsonl
```

## How it's put together

```
browser (src/net/netClient.ts)            server/ (Node 22)
wallet signPersonalMessage  ──auth──▶  server.ts   WebSocket front door: origin check, per-IP
                                           conn cap, max frame size, rate limit, strict parser
inputs only (seq, tick, steer, bits) ▶ room.ts    one Room per lobby: wait → lock → countdown
◀── snapshots 20 Hz, acks, result ───             → race (60 Hz) → result
                                           raceEngine.ts  sim + DNF + end condition + winner policy
                                           raceLog.ts     per-race JSONL log + replay()
                                           chain/         lobby store: FreeChain (production) / MockChain (tests)
```

The client predicts its own kart and re-simulates unacknowledged inputs on top of each snapshot; other karts are interpolated about 100 ms behind. The client sends no state — positions, times and laps always come from the server sim.

## Race lifecycle

1. A player creates a game or joins one, then connects, signs in and sends `join`.
2. Admission comes from the game's seats, never from client claims.
3. With at least 2 seated humans connected, a fill countdown starts. The server locks at once if all 6 seats are filled, or when the host sends `go`.
4. At lock, the humans in the race are exactly the seats at that moment. CPUs fill the rest.
5. The grid is shuffled from a server-random seed, a 3 s countdown follows, then the 60 Hz race.
6. The race ends when every human has finished or is DNF, or at a 6 minute hard cap.
7. The server picks the winner and broadcasts the result to everyone.

## Winner policy

AI karts can never win. The winner is the highest-placed human. Humans who finished rank by finish order, then humans still racing at the hard cap by lap progress, then DNF humans by progress when they dropped. If every human DNFs, the human with the most progress wins. Ties go to the lower kart index. Disconnects get 30 s to reconnect in the same seat; after that the kart is DNF and ranks below every finisher.

## Environment

See `.env.example` (names only). No secrets are needed — online mode uses no keys, no RPC and no blockchain.

| Var | Meaning |
|---|---|
| `SUIKART_AUTH_DOMAIN` | Domain inside the sign-in message. |
| `SUIKART_ALLOWED_ORIGINS` | Comma list of allowed browser Origins. Required in production. |
| `SUIKART_DATA_DIR` | Sign ledger and race logs (default `./data`). Must be persistent. |
| `SUIKART_FILL_COUNTDOWN_MS`, `SUIKART_TRACK_ID`, `SUIKART_LOG_LEVEL`, `PORT`, `HOST` | Tuning. |
| `SUIKART_ITEMS` | `off` makes new games no-items races by default. A game's opener can still choose either way. |
| `SUIKART_MAX_GAMES`, `SUIKART_BANNED`, `SUIKART_MIN_HUMANS`, `SUIKART_LAPS`, `SUIKART_MAX_RACE_SECONDS` | Game limits and test-server tuning. |

## Message protocol

JSON text frames, `PROTOCOL_VERSION = 1`. Any frame that fails strict validation (unknown or extra keys, wrong types, out-of-range values, over 1 KiB, binary) is dropped and counts as a violation. 30 violations get the connection kicked.

| msg | fields | notes |
|---|---|---|
| `hello` | `v` | Requests a sign-in challenge. Rate-limited per IP. |
| `auth` | `address`, `signature` | Base64 Sui serialized signature over the challenge, as a personal message. |
| `resume` | `token` | Reconnect with a session token (15 min TTL). |
| `join` | `lobby`, `kart?`, `items?`, `name?` | Kart is cosmetic and only applies before the lock. |
| `create`, `go`, `leave`, `lobbies` | see above | |
| `i` | `s` seq, `c` client tick, `st` steer in [-1,1], `b` bits (1 throttle, 2 brake, 4 drift, 8 item) | `s` must strictly increase. |
| `ping` | `c` | |

Server to client: `challenge`, `authed`, `lobby`, `start`, `s` (snapshots every 3 ticks, 20 Hz), `dnf`, `result`, `error`, `pong`.

The sign-in message is rebuilt by the server from its own stored nonce — never from text the client sends:

```
SuiKart race server sign-in
Domain: <SUIKART_AUTH_DOMAIN>
Nonce: <32 hex>
Expires: <ISO-8601>
```

Each player has a FIFO queue of at most 8 inputs, one consumed per tick. Inputs during the countdown are discarded. With no input, the last one repeats for 15 ticks (250 ms), then the server uses neutral input. A fast client cannot bank inputs because the oldest are dropped.

## Replays

`data/races/race-<lobby>-<raceId>.jsonl` holds the header (seed, track, laps, karts, drivers, human addresses), every effective human input change keyed by tick, DNF events, and an end record with the outcome and a SHA-256 of the final sim state.

`npm run replay -- <file>` re-runs the race and checks the winner, order, end tick and state hash. It exits non-zero on any mismatch. Replays are exact because the sim is deterministic and the log records the input actually applied on each tick, not raw network traffic. The sim uses `shared/sim/exactMath.ts` instead of the engine's trig, whose last digits differ between Node, Cloudflare's runtime and browsers — so a log from a Cloudflare race room replays here to the same hash.

## What I defend against

- **Impersonation:** the wallet signature is bound to a server-issued, single-use, expiring nonce and to the domain. Only seated addresses are admitted, and a new connection for an address replaces the old one.
- **Cheating:** clients send inputs only. Steer is clamped, buttons are bits, one input is applied per tick, and the queue is capped. Positions always come from the server sim.
- **Flooding:** 1 KiB max frame, token bucket per connection, per-IP limits, strict schema, kick on repeated violations.
- **Disputes:** any race can be replayed exactly from its log.

Not solved: one person filling several seats with several wallets, input bots, or a compromised server. Race logs record every seat's address, so addresses can be clustered offline by IP and co-occurrence and banned — that needs a manual-review policy, which has not been written yet.

## Items

Every game is an items race or a no-items race. The setting is fixed once a second player is seated, and shows in the lobby list, `lobby`, `start` and the race log. The server default (`SUIKART_ITEMS`) applies unless the opener sets it while alone. All items races use the same eight items. The item button is input bit 8, read as held or not on every tick — tap and hold do different things. Your own pickups and item uses are predicted; if another kart got to a pickup first, the next snapshot corrects it.