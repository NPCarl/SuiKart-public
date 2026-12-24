// Manual check (not part of npm test): one bot races each real track, 1 lap, through a free-mode server.
// Run: node --experimental-strip-types test/free-real-tracks.mjs (from server/). ~25 s.
import path from 'node:path';
import { RaceServer } from '../src/server.ts';
import { FreeChain } from '../src/chain/freeChain.ts';
import { Settlement } from '../src/settlement.ts';
import { SignLedger } from '../src/signLedger.ts';
import { DEFAULT_NET_CONFIG, DEFAULT_ROOM_CONFIG } from '../src/config.ts';
import { trackIds } from '../../shared/net/trackRegistry.ts';
import { OVAL_TRACK } from '../../shared/sim/index.ts';
import { startBot, waitFor, TEST_KEY, tmpDir } from './helpers.ts';
// helpers.ts registers the Oval fixture; the real tracks are everything else.
const TRACKS = trackIds().filter((id) => id !== OVAL_TRACK.id);
const dir = tmpDir();
const chain = new FreeChain({ maxSeats: 6 });
const server = new RaceServer({
  chain,
  settlement: new Settlement(chain, TEST_KEY, new SignLedger(dir)),
  room: {
    ...DEFAULT_ROOM_CONFIG,
    laps: 1,
    fillCountdownMs: 100,
    countdownMs: 100,
    tickMs: 1,
    snapshotEveryTicks: 3,
    lobbyPollMs: 50,
    settleRetries: 0,
    free: true,
    minHumans: 1,
    readyFirstMs: 0,
    readyNextMs: 0,
  },
  net: { ...DEFAULT_NET_CONFIG, msgRatePerSec: 4000, msgBurst: 8000, authRatePerSec: 50, authBurst: 50 },
  logDir: path.join(dir, 'races'),
  seed: 99,
});
const port = await server.listen(0, '127.0.0.1'),
  url = `ws://127.0.0.1:${port}`;
for (const track of TRACKS) {
  // A lone bot creates a game on each real track (this server allows 1 human, for the test).
  const t0 = Date.now(),
    bot = startBot(url, { create: track }, { tickMs: 1 });
  try {
    await waitFor(() => !!bot.client.result, 240_000, 'result on ' + track);
  } catch (e) {
    console.log('FAIL', track, e.message, bot.client.lastError);
    bot.stop();
    bot.client.disconnect();
    continue;
  }
  bot.stop();
  const r = bot.client.result,
    s = bot.client.start,
    me = s.humans[0].kart;
  console.log(
    `${track}: finished in ${((Date.now() - t0) / 1000).toFixed(1)} s wall, human place ${r.order.indexOf(me) + 1}/6, dnf=${r.dnf.length}, error=${bot.client.lastError ?? 'none'}`,
  );
  bot.client.disconnect();
}
await server.close();
process.exit(0);
