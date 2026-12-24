// Review shots of the race dashboard (src/hud/): Cockpit on desktop, Visor on a phone and a tablet.
// Usage: start `npx vite --port 5199`, then NODE_PATH=$(npm root -g) node scripts/shoot-dash.mjs <outDir>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'dash-review';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const SHOTS = [
  { name: 'desktop-1280', viewport: { width: 1280, height: 720 } },
  { name: 'desktop-1920', viewport: { width: 1920, height: 1080 } },
  { name: 'phone-852', viewport: { width: 852, height: 393 }, touch: true },
  { name: 'phone-667', viewport: { width: 667, height: 375 }, touch: true },
  { name: 'tablet-1180', viewport: { width: 1180, height: 820 }, touch: true },
];
for (const shot of SHOTS) {
  const ctx = await browser.newContext({
    viewport: shot.viewport,
    hasTouch: !!shot.touch,
    isMobile: !!shot.touch,
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(600000);
  page.on('pageerror', (e) => console.log('[pageerror]', shot.name, e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('[page]', shot.name, m.text().slice(0, 300));
  });
  await page.goto('http://127.0.0.1:5199/?auto', { timeout: 120000 });
  await page.waitForFunction(() => !document.querySelector('#start').disabled, null, { timeout: 240000 });
  // Build the track first: START then begins the race at once instead of loading behind the menu.
  await page.evaluate(() => window.__suikart.setTrack('coral'));
  await page.evaluate(() => {
    document.querySelector('#start').click();
    const H = window.__suikart;
    H.pause(true);
    H.skipIntro();
  });
  await page.waitForTimeout(600);
  const frame = async (name, ticks, setup) => {
    await page.evaluate(
      async ({ ticks, setup }) => {
        const H = window.__suikart;
        if (ticks) H.step(ticks);
        if (setup) await new Function('H', 'return (' + setup + ')(H)')(H);
        H.render();
        H.hud();
      },
      { ticks, setup },
    );
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const H = window.__suikart;
      H.render();
      H.hud();
    });
    await page.screenshot({ path: `${out}/${shot.name}-${name}.png` });
    console.log(
      shot.name,
      name,
      await page.evaluate(() =>
        JSON.stringify({ layout: document.querySelector('#dash').dataset.layout, tick: window.__suikart.race.tick }),
      ),
    );
  };
  // Lap 1 with the CPUs driving, the player's kart included, so the numbers are real.
  await page.evaluate(() => window.__suikart.allAi());
  await frame('lap1', 60 * 14);
  if (shot.name === 'desktop-1280' || shot.name === 'phone-852') {
    await frame('mph', 60 * 4, 'H=>H.dash({units:"mph"})');
    await frame('hit', 30, 'H=>{H.dash({units:"kmh"});const k=H.race.karts[0];k.inked=2.4}');
    // Into the last lap: the final-lap flash.
    await page.evaluate(() => {
      const H = window.__suikart;
      for (let n = 0; n < 60 * 400 && Math.floor(H.race.karts[0].total) < H.race.laps - 1; n += 30) H.step(30);
      H.hud();
      H.step(20);
    });
    await frame('final-lap', 10);
  }
  await ctx.close();
}
await browser.close();
