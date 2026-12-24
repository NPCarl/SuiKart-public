// hit and a grind, a crash, a landing and Squid Ink, on every track (each has its own dust and debris).
// Usage: start `npx vite --port 5199`, then
//   NODE_PATH=$(npm root -g) node scripts/shoot-particles.mjs <outDir> [track ...]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || 'particle-review';
const tracks = process.argv.slice(3).length ? process.argv.slice(3) : ['snofi', 'coral', 'fiftyfun', 'downpour'];
const W = 1280,
  H = 720;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(600000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[page]', m.text().slice(0, 300));
});
await page.goto('http://127.0.0.1:5199/?auto', { timeout: 120000 });
await page.waitForFunction(
  () => {
    const b = document.querySelector('#start');
    return !!b && !b.disabled && !!window.__suikart;
  },
  null,
  { timeout: 240000 },
);
await page.addStyleTag({ content: '#touch{display:none!important}' });
// (A software renderer starts on Low graphics: the shots are of the full effect.)
await page.evaluate(() => window.__suikart.setQuality('high'));
const save = async (name) => {
  // Straight off the canvas as a PNG: JPEG blocks would hide what the soft edges really look like.
  const url = await page.evaluate(() => {
    const S = window.__suikart;
    S.shot();
    return S.renderer.domElement.toDataURL('image/png');
  });
  writeFileSync(`${out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(name, await page.evaluate(() => ({ particles: window.__suikart.effects.count })));
};
const step = (n) => page.evaluate((n) => window.__suikart.stepFx(n), n);
for (const track of tracks) {
  await page.evaluate((t) => window.__suikart.setTrack(t), track);
  await page.evaluate(() => {
    document.querySelector('#start').click();
    const S = window.__suikart;
    S.pause(true);
    S.skipIntro();
  });
  await page.waitForTimeout(600);
  // Up to speed, then a long drift: one shot as each charge tier comes in.
  await page.keyboard.down('KeyW');
  await step(200);
  await page.keyboard.down('Space');
  await page.keyboard.down('KeyA');
  await step(14);
  await save(`${track}-1-drift-start`);
  await step(40);
  await save(`${track}-2-drift-mid`);
  await step(70);
  await save(`${track}-3-drift-full`);
  await page.keyboard.up('Space');
  // Into the wall: the hit, then the grind.
  const hit = await page.evaluate(() => {
    const S = window.__suikart;
    for (let i = 0; i < 600; i++) {
      S.stepFx(1);
      if (S.race.karts[0].wallTouch > 0) return true;
    }
    return false;
  });
  if (!hit) console.log(track, 'never reached a wall');
  await step(3);
  await save(`${track}-4-wall-hit`);
  await step(14);
  await save(`${track}-5-wall-grind`);
  await page.keyboard.up('KeyA');
  // A crash and a landing, set off by hand at the kart.
  await step(50);
  await page.evaluate(() => {
    const S = window.__suikart,
      k = S.race.karts[0];
    S.effects.impact(
      k.pos.x + Math.sin(k.yaw) * 1.2,
      k.pos.y + 0.7,
      k.pos.z + Math.cos(k.yaw) * 1.2,
      0.9,
      k.vel.x,
      k.vel.z,
    );
  });
  await step(5);
  await save(`${track}-6-crash`);
  await step(40);
  await page.evaluate(() => {
    const S = window.__suikart,
      k = S.race.karts[0];
    S.effects.landing(k.pos.x, k.pos.y, k.pos.z, 1, k.vel.x, k.vel.z);
  });
  await step(8);
  await save(`${track}-7-landing`);
  // Squid Ink on the player's kart: the burst, then the ink still boiling off it.
  await step(40);
  await page.evaluate(() => {
    window.__suikart.race.karts[0].inked = 4;
  });
  await step(10);
  await save(`${track}-8-ink-burst`);
  await step(50);
  await save(`${track}-9-ink-trail`);
  await page.keyboard.up('KeyW');
}
await browser.close();
