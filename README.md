# SuiKart

SuiKart is a browser-based kart racing game built with TypeScript and Three.js for Lofi CLAY III. I built it to bring Sui communities together around a game anyone can play without a wallet or NFT.

The browser and multiplayer server share a deterministic simulation for up to six drivers.

[Game](https://suikart.tapdrop.link/) · [CLAY Showcase](https://suikart.tapdrop.link/?clay) · [Gameplay video](https://youtu.be/D3rNbGjWd9w) · [Credits](CREDITS.md)

<p align="center">
  <img src="docs/racing/summit.jpg" width="560" alt="Karts racing through the ski village on Sno-Fi Summit">
</p>

## Game modes

- **Single player** includes guest races and five championship Cups. The same six drivers compete across four circuits. Points carry over between races and the game saves the standings after each round.
- **Multiplayer** supports up to six players. CPU drivers fill empty seats. Players vote on the next circuit and the room keeps a running score.
- **CLAY Showcase** opens all four circuits, nine karts and five speed classes without changing saved progress. Cups, profiles and multiplayer are in the full game.

The browser supports keyboard, controller and touch input. Each kart distributes the same points budget across different handling characteristics. Drifting charges a boost, and each of the eight items has separate tap and hold actions. In Pump Cup, the speed class changes each lap from 5x to 20x to 50x.

To limit memory use on mobile, the browser builds tracks on demand and keeps only one track in memory at a time. It loads unlockable kart models, wallet transaction code and the Google sign-in flow as needed.

## Multiplayer architecture

The lobby directory manages sessions and open games. Each race room runs in a separate Cloudflare Durable Object. Clients communicate with the room over WebSockets.

```mermaid
flowchart TD
    B["Browser · local prediction"]
    R["Race room · 60 Hz simulation"]
    B -->|Numbered inputs| R
    R -->|Snapshots at 20 Hz| B
    R -->|Race events| C["Commentary director"]
    C --> D["Same cue to all drivers"]
    R -->|Finish| F["Results and standings"]
    F --> V["Vote on next track"]
    F -->|Optional claim| T["Trophy ledger"]
    T -->|Eligible and sponsored| A["Player approval"]
    A --> M["Sui mainnet mint"]
```

### Simulation and replay

- **Server authority.** Clients send numbered inputs. The server advances the shared simulation at 60 Hz, computes collisions and item effects, and determines finishing order. It sends a snapshot every third tick.
- **Client prediction.** The browser applies inputs immediately. When a snapshot arrives, the client starts from the confirmed state and replays only unacknowledged inputs. Karts, items and moving hazards share the same predicted clock so a closing gate appears where the collision occurs.
- **Deterministic replay.** The replay test records a six-client race and runs the same input log in Node.js and the local Cloudflare Worker runtime. It compares the winner, finishing order, final tick and final state hash. A difference in simulation state fails the test even if both runs produce the same winner.

**Verify multiplayer locally.** After installing the dependencies below, run `npm --prefix race-worker run proof` from the repository root. The test starts a local Worker and drives six simulated clients through a race. It checks that all six agree on the result, verifies the 60 Hz tick rate and reports snapshot intervals against the 50 ms target.

## Reg Ledger commentary

The voice in the gameplay video is Reg Ledger, the in-game commentator for Cups, multiplayer and Showcase. His **1,420 recorded voice clips** cover 1,319 distinct lines and fragments, including names and letters.

- **Selection.** Race events determine which calls fit the moment. The director accounts for Reg’s mood and tracks recent openings and phrases to reduce repetition.
- **Cup history.** Reg can refer to a close finish in the previous round or use the standings to work out whether a driver needs to win the final race.
- **Multiplayer.** The server selects each call once and broadcasts the same cue to every client. Each browser plays the corresponding audio locally.

## Tracks and community collections

I based the four circuits on my favorite Sui communities so each would have a home track.

| Community | Circuit | Track mechanics |
| --- | --- | --- |
| Lofi | Sno-Fi Summit | Lofi’s footsteps, a ski jump and a final-lap blizzard |
| Snorkel Explorers | Coral City Circuit | Timed clam gates and tidal boosts |
| Pumplienz | Area Fifty-Fun | Moving doors in an underground base |
| TapDrop | Downpour Drift | Elevated alternate route, cross traffic and wet surfaces |

Reg’s Sno-Fi Summit commentary includes Lofi’s clean water work. Some achievements span communities. For example, the game records a win on Lofi’s mountain while holding a Snorkel Explorer as one of ten collection-specific achievements.

## Sui integration

**Identity and artwork.** Players sign in with a Sui wallet or Google through zkLogin. Profiles follow the address across devices. Players can put their own Mystic Yeti NFT, Snorkel Explorer or Pumplienz artwork on their helmet. The server verifies ownership and reads the image URL from the NFT’s on-chain display.

<p align="center">
  <img src="docs/racing/yeti.jpg" width="420" alt="Mystic Yeti NFT artwork on the driver’s helmet at the starting grid">
</p>

**Optional mainnet trophies.** Only claiming a trophy requires an on-chain transaction. Signing in and racing cost no gas. Race state, progression and all 159 in-game badges stay off-chain. A wallet can collect up to 12 distinct trophies, one per circuit and medal. Players can disable offers under **Profile → Trophies → Off**.

- **Eligibility.** Gold requires at least two racing wallets, silver three and bronze four. CPU drivers count toward finishing order but cannot claim. The ledger checks for an existing trophy before sponsoring a repeat result.
- **Gas sponsorship.** Google and compatible wallets use Shinami Gas Station. The ledger enforces per-wallet, daily and total limits, accounts for provider fees and checks the available fund balance. If sponsorship fails, the client stops without requesting a self-funded transaction.
- **Verification.** Before signing, the client checks for exactly one matching `badge::mint` call and a separate gas payer. The Move contract verifies the server’s signature. The client checks transaction success before marking the trophy collected.

## Local development

Use Node.js 22.22 or 24 LTS and npm. The repository includes game assets under `public/`.

```bash
git clone --depth=1 https://github.com/NPCarl/SuiKart-public.git
cd SuiKart-public
npm ci
npm --prefix server ci
npm --prefix race-worker ci
npm run dev
```

Open the local URL printed by Vite. Google sign-in requires `VITE_ZKLOGIN_CLIENT_ID` and `VITE_ZKLOGIN_PROXY_URL`. The default network is testnet. For mainnet trophy claims through Google, set `VITE_ZKLOGIN_NETWORK=mainnet` before starting Vite or building the client.

## Tests and build

Run these commands from the repository root.

| Command | Scope |
| --- | --- |
| `npm test` | Headless tests and asset checks |
| `npm run test:trophies` | Sponsorship, duplicate claims and opt-out |
| `npm --prefix server test` | Node.js server |
| `npm --prefix race-worker run test:online` | Local multiplayer sessions, voting and repeat races |
| `npm --prefix race-worker run test:profile` | Profile persistence |
| `npm --prefix race-worker run proof` | Cross-runtime replay |
| `(cd contracts/badge && sui move test)` | Trophy contract, requires the Sui CLI |
| `npm run build` | Formatting, tests, type checks, production build and asset budgets |

Site and race server configuration are documented in `docs/DEPLOY_CLOUDFLARE.md`.
