// Review shots of the minimap (src/hud/minimap.ts) beside the dashboard: every track on desktop, a phone held
// sideways, a phone held upright and a tablet.
// Usage: start `npx vite --port 5199`, then NODE_PATH=$(npm root -g) node scripts/shoot-minimap.mjs <outDir> [track…]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'minimap-review';
const tracks = process.argv.length > 3 ? process.argv.slice(3) : ['snofi', 'coral', 'fiftyfun', 'downpour'];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const SHOTS = [
  { name: 'desktop-1280', viewport: { width: 1280, height: 720 } },
  { name: 'phone-852', viewport: { width: 852, height: 393 }, touch: true },
  // Upright play: a phone held normally with SIDEWAYS switched off (otherwise the game runs turned in a frame).
  { name: 'upright-393', viewport: { width: 393, height: 852 }, touch: true, upright: true },
  { name: 'tablet-1180', viewport: { width: 1180, height: 820 }, touch: true },
];
for (const shot of SHOTS) {
  const ctx = await browser.newContext({
    viewport: shot.viewport,
    hasTouch: !!shot.touch,
    isMobile: !!shot.touch,
    deviceScaleFactor: 1,
  });
  if (shot.upright)
    await ctx.addInitScript(() => localStorage.setItem('suikart.screen.v1', JSON.stringify({ sideways: false })));
  const page = await ctx.newPage();
  page.setDefaultTimeout(600000);
  page.on('pageerror', (e) => console.log('[pageerror]', shot.name, e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('[page]', shot.name, m.text().slice(0, 300));
  });
  await page.goto('http://127.0.0.1:5199/?auto', { timeout: 120000 });
  // Wait for the field and the first track to load (START comes on).
  for (let i = 0; i < 240; i++) {
    if (await page.evaluate(() => !!window.__suikart && document.querySelector('#start')?.disabled === false)) break;
    await page.waitForTimeout(1000);
  }
  // Desktop gets every track; the other sizes only need one to check the placement.
  for (const track of shot.name === 'desktop-1280' ? tracks : tracks.slice(0, 1)) {
    await page.evaluate((t) => window.__suikart.setTrack(t), track);
    await page.evaluate(() => {
      document.querySelector('#start').click();
      const H = window.__suikart;
      H.pause(true);
      H.skipIntro();
      H.allAi();
    });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const H = window.__suikart;
      H.step(60 * 20);
      H.render();
      H.hud();
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const H = window.__suikart;
      H.render();
      H.hud();
    });
    await page.screenshot({ path: `${out}/${shot.name}-${track}.png` });
    console.log(shot.name, track);
    if (shot.name === 'desktop-1280' && track === tracks[0]) {
      // Into the last lap: the map's edge turns gold with the dashboard's.
      await page.evaluate(() => {
        const H = window.__suikart;
        for (let n = 0; n < 60 * 400 && Math.floor(H.race.karts[0].total) < H.race.laps - 1; n += 30) H.step(30);
        H.hud();
        H.step(20);
        H.render();
        H.hud();
      });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${out}/${shot.name}-${track}-final-lap.png` });
      // Switched off on the Dashboard tab: no panel at all.
      await page.evaluate(async () => {
        const H = window.__suikart;
        await H.dash({ map: false });
        H.hud();
      });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${out}/${shot.name}-${track}-map-off.png` });
      await page.evaluate(() => window.__suikart.dash({ map: true }));
    }
    await page.evaluate(() => window.__suikart.showMenu('car'));
  }
  await ctx.close();
}
await browser.close();
