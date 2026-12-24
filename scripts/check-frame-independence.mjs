// Confirms that frame rate never changes a race result: an all-AI race
// run by the real-time loop in a slow headless browser (SwiftShader, optional CPU throttle: frames of a second or
// more, so every frame hits the catch-up cap) must reach exactly the same state, tick for tick, as the same race
// stepped one fixed tick at a time with no rendering.
//   npx vite preview --port 4173 &  node scripts/check-frame-independence.mjs http://localhost:4173/ [track=downpour] [ticks=900] [cpu=4]
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const [url = 'http://localhost:4173/', track = 'downpour', ticks = '900', cpu = '4'] = process.argv.slice(2);
const chrome = process.env.CHROME ?? (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
// The whole race state the sim keeps (every kart, items, RNG, laps...), minus the static track definition.
const state = () => {
  const r = window.__suikart.race,
    seen = new WeakSet();
  return JSON.stringify(r, (k, x) => {
    if (k === 'track') return undefined;
    if (x && typeof x === 'object') {
      if (seen.has(x)) return '[seen]';
      seen.add(x);
    }
    return x;
  });
};
async function open(throttle) {
  const page = await browser.newPage({ viewport: { width: 852, height: 393 } });
  if (throttle > 1)
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  // Offline races draw their seed from Math.random(): make it the same in both pages (reseeded just before START,
  // whose click handler builds the race synchronously). The sim itself never calls Math.random.
  await page.addInitScript(() => {
    let s = 1;
    const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    Math.random = r;
    window.__reseed = (n) => {
      s = n;
    };
  });
  await page.goto(url.replace(/\/?$/, '/') + '?auto', { waitUntil: 'load' });
  await page.waitForFunction(
    () => {
      const s = document.getElementById('start');
      return !!window.__suikart && !!s && !s.disabled;
    },
    null,
    { timeout: 600000 },
  );
  await page.evaluate((t) => window.__suikart.setTrack(t), track);
  await page.evaluate(() => {
    window.__reseed(20261122);
    document.getElementById('start').click();
    window.__suikart.allAi();
  });
  return page;
}
// 1. Real-time loop, slow frames.
const live = await open(Number(cpu));
await live.waitForFunction((n) => window.__suikart.race.tick >= n, Number(ticks), { timeout: 1800000, polling: 50 });
await live.evaluate(() => window.__suikart.pause(true));
const a = await live.evaluate(state),
  aTick = JSON.parse(a).tick;
const frames = await live.evaluate(() => performance.now());
// 2. Same race, stepped tick by tick.
const stepped = await open(1);
await stepped.evaluate(() => window.__suikart.pause(true));
const t0 = await stepped.evaluate(() => window.__suikart.race.tick);
await stepped.evaluate((n) => window.__suikart.step(n), aTick - t0);
const b = await stepped.evaluate(state);
await browser.close();
const same = a === b,
  bTick = JSON.parse(b).tick;
console.log(
  `${track}: live loop reached tick ${aTick} (${(frames / 1000).toFixed(0)} s of wall time); stepped run tick ${bTick} (from ${t0}): ${same ? 'IDENTICAL' : 'DIFFERENT'}`,
);
if (!same) {
  const i = [...a].findIndex((c, k) => c !== b[k]);
  console.log(
    'first difference:',
    a.slice(Math.max(0, i - 200), i + 100),
    '\n vs',
    b.slice(Math.max(0, i - 200), i + 100),
  );
  process.exit(1);
}
