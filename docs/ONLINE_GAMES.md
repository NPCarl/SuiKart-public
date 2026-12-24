# Online games

This is the contract between the game's online screens (`src/net/onlineMenu.ts`, `src/net/netClient.ts`) and the race servers (`server/`, `race-worker/`). The wire types and the strict parser live in `shared/net/protocol.ts`, and the same code runs on both servers, so the client does not care what runs the race — only that these messages come and go.

## The shape of it

A player signs in with a wallet, picks a track and creates a game or joins one waiting for racers. The waiting room shows who's seated, and the host can start early. The race runs on the server at 60 Hz; clients send only steering and four buttons and predict their own kart until a snapshot arrives. After the race the room votes on the next track and keeps running points.

## Messages

Client to server (all validated by `parseClientMessage`):

- `hello`, `auth`, `resume` — sign in, or reconnect with a session token.
- `lobbies` — list the games waiting for racers, oldest first.
- `create` — open a game on a track of the creator's choice and take its first seat. Takes `track`, `items?` (on or off), `kart?`, `name?`, `leverage?` (`'5x' | '20x' | '50x' | '100x' | 'pump'`, absent = 20x) and `title?` / `flag?` (a title id and two capital letters). Anything else makes the message malformed.
- `join` — take a seat in a game, or re-join to update a seat. A second `join` with `items` while alone changes the host's items choice.
- `go` — the host starts now, rather than waiting out the countdown. Needs at least 2 humans.
- `leave` — give up a seat before the start, or step out of a finished race.
- `i` — one input per tick: sequence, client tick, steer, buttons (throttle, brake, drift, item).
- `ping` — liveness.

Server to client: `challenge`, `authed`, `lobbies`, `created`, `lobby` (seats, host, track, countdown), `start`, `s` (snapshots at 20 Hz), `dnf`, `result`, `error`, `pong`.

## The waiting room

A game needs 2 connected wallets to start. Then a fill countdown runs (10 minutes on the live server, 45 s where it isn't set). The race starts when the countdown ends, at once when all 6 seats fill, or when the host sends `go`. Dropping below 2 wallets stops the countdown.

Every `lobby` message carries the seats in order, the host, the track, the items setting, the speed class and the countdown. A wallet only holds one waiting seat at a time: taking a seat elsewhere gives up the old one. A seated player who never connects after the lock is DNF after 30 s.

## Items and speed classes

The creator picks items on or off; the host can change it while alone. The creator also picks the speed class. Both are fixed once a second player sits, and both show in the lobby list, the `lobby` message, the `start` message and the race log header. CPUs stay on Hard at every class.

## Names, titles and flags

Names go through the same filter as the profile page, and show in the waiting room and the results. Titles and flags ride along on `create` and `join`; each client turns the id into words itself. A name that fails the filter is simply not shown.

## Profile pictures

A driver's helmet can show their NFT picture. Some NFT hosts refuse CORS, so the site Worker proxies those pictures (`/nft-pic`), checking the first bytes and a size limit. Only the listed hosts, only GET, only real pictures.

## The servers

The Node server (`server/`) is one process. The Cloudflare server (`race-worker/`) is one Durable Object per race room plus one lobby directory object that signs players in and lists games. Both host the same `Room` and `RaceEngine`, so they behave the same. The game connects to the lobby directory first, gets a session token, then opens the room's socket — no second signature.

## Fixed along the way

Finished karts. Finished karts brake to a stop in about 4 to 6 seconds and stay ghosts to karts still racing. Finishing order and times are unchanged.

Rivals drawn from the prediction. Rival karts were drawn interpolated 100 ms in the past, behind the server, so karts drove through rivals they could see and were bumped by ones they could not. Now every kart is drawn from the prediction, and the clock, hazards and items all come from the same place.

Idle racers and the finish cutoff. A racer who presses nothing for 30 seconds of race time is warned at 20 and kicked at 30. The last racer gets a minute after everyone else finishes; when it runs out, the race ends with whoever is left ranked by progress. Both live in the shared `Room`, so both servers behave the same.

## Checks

- `server/test/integration.test.ts` — the whole flow against the Node server, including rivals drawn from the prediction.
- `race-worker/test/online.mjs` — the player flow through the lobby directory.
- `race-worker/test/proof.mjs` — a full race whose log replays to the same hash in Cloudflare's runtime and in Node.

Full detail on the protocol is in `shared/net/protocol.ts`; this page is the summary.