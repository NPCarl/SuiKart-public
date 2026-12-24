// Side-by-side showroom pictures of the full-detail and phone-tier (lite) kart models, at phone size
// (852x393, DPR 3, touch), the same turn for both. Look at every picture before shipping a lite copy.
//   npx vite preview --port 4173 &  node scripts/shoot-kart-lite.mjs http://localhost:4173/ out-dir [angles=0.6,2.4,4.2]
// Writes <out>/<kart>-<angle>.png: full on the left, lite on the right. Needs playwright (see smoke-perf.mjs).
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const [url = 'http://localhost:4173/', out = 'kart-lite-shots', anglesArg = '0.6,2.4,4.2'] = process.argv.slice(2);
const angles = anglesArg.split(',').map(Number);
mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME ?? (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const KARTS = (process.env.KARTS ?? 'shell,steam,ufo,paper,shopping,cloud').split(',');
const shots = {};
for (const detail of ['full', 'lite']) {
  const page = await browser.newPage({
    viewport: { width: 852, height: 393 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url.replace(/\/?$/, '/') + '?auto&karts=' + detail, { waitUntil: 'load' });
  await page.waitForFunction(
    () => {
      const s = document.getElementById('start');
      return !!window.__suikart && !!s && !s.disabled;
    },
    null,
    { timeout: 600000 },
  );
  await page.evaluate(() => window.__suikart.showMenu('car'));
  await page.waitForTimeout(1500);
  for (const id of KARTS) {
    await page.evaluate((k) => window.__suikart.selectKart(k), id);
    await page.waitForTimeout(300);
    for (const a of angles) {
      const data = await page.evaluate((x) => window.__suikart.showroom(x), a);
      (shots[id + '@' + a] ??= {})[detail] = Buffer.from(data.split(',')[1], 'base64');
    }
  }
  if (errors.length) console.error(detail, 'errors:', errors);
  await page.close();
}
for (const [key, { full, lite }] of Object.entries(shots)) {
  const m = await sharp(full).metadata();
  const pair = await sharp({ create: { width: m.width * 2 + 8, height: m.height, channels: 4, background: '#1b2433' } })
    .composite([
      { input: full, left: 0, top: 0 },
      { input: lite, left: m.width + 8, top: 0 },
    ])
    .png()
    .toBuffer();
  const file = `${out}/${key.replace('@', '-')}.png`;
  writeFileSync(file, pair);
  console.log(file, m.width + 'x' + m.height);
}
await browser.close();
