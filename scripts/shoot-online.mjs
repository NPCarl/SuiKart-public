// Review shots of an online session in the real game (2026-11-26): the prize race banner, the waiting room with Reg's
// lobby show, a race, the results with the next-track vote, and the second race of the session.
//
// The page signs in with the test wallet and drives itself (?auto&autopilot); two bots (the game's own network client)
// join its game, drive with the CPUs' driving and vote.
//
// PRIZE=1: a prize race instead. The page and two bots check in; at the hour the page is sent to its lobby, they race,
// and the results show the verdict. Run the race worker with prize races on in its local database and
// SUIKART_PRIZE_SKEW_MS set so the event's hour comes a few minutes after it starts.
//
//   1. cd race-worker && npx wrangler dev --port 8796 --var SUIKART_LAPS:1 \
//        --var SUIKART_ALLOWED_ORIGINS:http://127.0.0.1:5199 --var SUIKART_FILL_COUNTDOWN_MS:60000
//      (with a local database that has prize races on, to see the banner)
//   2. npx vite --port 5199 --host 127.0.0.1
//   3. NODE_PATH=$(npm root -g) node --experimental-strip-types scripts/shoot-online.mjs <outDir>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { NetClient } from '../src/net/netClient.ts';
import { aiInputsFor } from '../shared/sim/index.ts';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'online-review';
mkdirSync(out, { recursive: true });
const SERVER = process.env.SERVER ?? 'ws://127.0.0.1:8796/lobby';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(250);
  }
  throw new Error('timed out: ' + what);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
// VIEWPORT=852x393 (a phone on its side) or 393x852 (upright): a touch device of that size.
const [vw, vh] = (process.env.VIEWPORT ?? '1280x720').split('x').map(Number),
  touch = !!process.env.VIEWPORT;
const page = await (
  await browser.newContext({
    viewport: { width: vw, height: vh },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1,
  })
).newPage();
page.setDefaultTimeout(120000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/favicon|404/.test(m.text())) console.log('[page]', m.text().slice(0, 200));
});
let n = 0;
const shot = async (name) => {
  const f = `${out}/${String(++n).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: f });
  console.log('shot', f);
};
const card = () =>
  page.evaluate(() => document.querySelector('#online .card')?.innerText.replace(/\s+/g, ' ').slice(0, 300) ?? '');

// Bots: the game's own client, driving with the CPUs' driving.
const bots = [];
function bot(name) {
  const kp = new Ed25519Keypair();
  const client = new NetClient({
    url: SERVER,
    signer: {
      address: kp.toSuiAddress(),
      signPersonalMessage: async (m) => (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature,
    },
  });
  client.connect();
  const b = { name, client };
  bots.push(b);
  return b;
}
const loop = setInterval(() => {
  for (const b of bots) {
    const c = b.client;
    const t = c.lobby ? (c.vote?.pick ?? c.lobby.track) : null;
    if (t && b.ready !== t) {
      b.ready = t;
      c.ready(t);
    }
    if (!c.start || c.result) continue;
    const r = c.predicted;
    c.tick(r && c.you >= 0 ? aiInputsFor(r, c.you) : { steer: 0, throttle: true, brake: false, drift: false });
    c.drainEvents();
  }
}, 1000 / 60);

/** A prize race: check in, wait for the hour, race, and the verdict on the results. */
async function prizeRun() {
  await page.click('#o-prize');
  await page.waitForTimeout(2000);
  const B = bot('Bravo'),
    C = bot('Charlie');
  await until(() => B.client.signedIn && C.client.signedIn, 20000, 'the bots to sign in');
  B.client.askPrize(true);
  C.client.askPrize(true);
  await page.waitForTimeout(3500);
  await shot('prize-three-in');
  console.log('banner:', await card());
  await until(() => B.client.prize?.lobby && C.client.prize?.lobby, 600000, 'the hour');
  for (const b of [B, C]) b.client.join(b.client.prize.lobby, { kart: b === B ? 'brass' : 'saucer', name: b.name });
  await page.waitForTimeout(5000);
  await shot('prize-lobby');
  await until(() => B.client.start, 90000, 'the start');
  await page.waitForTimeout(8000);
  await shot('prize-race');
  await until(() => B.client.result && C.client.result, 300000, 'the results');
  await page.waitForTimeout(2500);
  await shot('prize-results-checking');
  await until(() => B.client.verdict, 60000, 'the verdict');
  await page.waitForTimeout(2500);
  await shot('prize-verdict');
  console.log('results card:', await card());
}

try {
  await page.goto('http://127.0.0.1:5199/?auto&autopilot&server=' + encodeURIComponent(SERVER), { timeout: 120000 });
  await page.waitForFunction(() => !document.querySelector('#start')?.disabled, null, { timeout: 240000 });
  await page.waitForTimeout(1500);
  // Sign in with the test wallet, skip the profile, Multiplayer, Continue.
  await page.click('#connect-wallet');
  await page.waitForTimeout(800);
  await page.locator('button', { hasText: 'CONNECT' }).last().click();
  await page.waitForTimeout(2500);
  if ((await page.locator('#pp-save').isVisible()) && (await page.locator('#pp-name:not([readonly])').isVisible())) {
    await page.fill('#pp-name', 'Shot Tester');
    await page.click('#pp-save');
  }
  await page.click('#landing-next');
  await page.waitForTimeout(800);
  await page.click('#mode-online');
  await page.waitForTimeout(800);
  await page.click('#start');
  await until(() => page.locator('#o-create').isVisible(), 30000, 'the online home');
  await page.waitForTimeout(2500);
  await shot('home');
  if (process.env.PRIZE === '1') {
    await prizeRun();
    process.exit(0);
  }
  if ((await page.locator('#o-prize').isVisible()) && (await page.locator('#o-prize').isEnabled())) {
    await page.click('#o-prize');
    await page.waitForTimeout(2500);
    await shot('prize-checked-in');
    await page.click('#o-prize');
    await page.waitForTimeout(1500);
  }
  // Create a game; the bots join it.
  await page.click('#o-create');
  await page.waitForTimeout(800);
  await shot('create');
  await page.click('#o-go');
  const B = bot('Bravo'),
    C = bot('Charlie');
  await until(() => B.client.signedIn && C.client.signedIn, 20000, 'the bots to sign in');
  let lobby = null;
  await until(
    async () => {
      B.client.listLobbies();
      await sleep(400);
      lobby = B.client.lobbies?.[0]?.lobby;
      return !!lobby;
    },
    20000,
    'the game in the list',
  );
  B.client.join(lobby, { kart: 'brass', name: 'Bravo' });
  await sleep(1500);
  C.client.join(lobby, { kart: 'saucer', name: 'Charlie' });
  await until(() => B.client.lobby?.players?.length === 3, 15000, 'three in the game');
  await page.waitForTimeout(3000);
  await shot('waiting-room');
  // Start; the page drives itself.
  await until(() => page.locator('#o-start').isEnabled(), 10000, 'the start button');
  await page.click('#o-start');
  await until(() => B.client.start, 30000, 'the start');
  await page.waitForTimeout(9000);
  await shot('race');
  await page.waitForTimeout(12000);
  await shot('race-later');
  await until(() => B.client.result && C.client.result, 240000, 'the results');
  await until(() => B.client.vote, 20000, 'the vote');
  await page.waitForTimeout(4000);
  await shot('results-vote');
  console.log('results card:', await card());
  // Everyone votes: the bots for the second option, the page for the same (its vote buttons carry data-v).
  const v = B.client.vote,
    pick = v.options.find((t) => t !== B.client.start.track) ?? v.options[0];
  B.client.castVote(pick);
  C.client.castVote(pick);
  const pb = page.locator(`[data-v="${pick}"]`);
  if (await pb.count()) await pb.first().click();
  else console.log('no vote button for', pick, 'in the page');
  await page.waitForTimeout(1500);
  await shot('voted');
  const first = B.client.start;
  await until(() => B.client.vote?.pick, 30000, 'the pick');
  await page.waitForTimeout(1200);
  await shot('picked');
  await until(() => B.client.start && B.client.start !== first, 40000, 'the second race');
  await page.waitForTimeout(6000);
  await shot('race-two');
  await page.waitForTimeout(15000);
  await shot('race-two-later');
} catch (e) {
  console.log('FAILED:', e.message);
  await shot('failed').catch(() => {});
  console.log('card:', await card().catch(() => ''));
} finally {
  clearInterval(loop);
  for (const b of bots) b.client.disconnect();
  await browser.close();
}
