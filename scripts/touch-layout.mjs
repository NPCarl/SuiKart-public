// Checks the touch layout editor, size presets, left-handed play and the guest rule in headless Chrome with
// synthetic touch. Not part of the build (needs a browser).
//   npx vite --port 5174 &   node scripts/touch-layout.mjs http://localhost:5174/ [shots-dir]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const url = process.argv[2] ?? 'http://localhost:5174/',
  shots = process.argv[3];
const W = 852,
  H = 393;
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const cdp = await ctx.newCDPSession(page);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' (' + detail + ')' : ''));
};
const down = new Map();
const touch = async (type, id, x, y) => {
  if (type === 'touchEnd') {
    const p = down.get(id);
    down.delete(id);
    return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  }
  down.set(id, { x, y, id, radiusX: 6, radiusY: 6, force: 1 });
  return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down.values()] });
};
const drag = async (id, from, to, steps = 8) => {
  await touch('touchStart', id, from.x, from.y);
  for (let i = 1; i <= steps; i++)
    await touch('touchMove', id, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  await touch('touchEnd', id);
};
const rect = (sel) =>
  page.evaluate((s) => {
    const e = document.querySelector(s);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, l: r.x, t: r.y, w: r.width, h: r.height };
  }, sel);
const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
const shot = async (name) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.jpg`, type: 'jpeg', quality: 60 });
};

await page.goto(url + '?auto', { waitUntil: 'load' });
await page.waitForFunction(
  () => {
    const s = document.getElementById('start');
    return !!window.__suikart && !!s && !s.disabled;
  },
  null,
  { timeout: 240000 },
);
await page.evaluate(() => localStorage.removeItem('suikart.touch.v1'));
// ---- guest: no MOVE BUTTONS, but size and hands work
await click('#touch-btn');
ok(
  'guest: MOVE BUTTONS is off',
  await page.evaluate(
    () =>
      !document.getElementById('tp-move') &&
      [...document.querySelectorAll('#touch-panel button')].some(
        (b) => /^move buttons$/i.test(b.textContent.trim()) && b.disabled,
      ),
  ),
);
ok(
  'guest: says to sign in',
  await page.evaluate(() =>
    document.querySelector('#touch-panel').textContent.includes('Sign in with a wallet to move the buttons'),
  ),
);
await shot('a2-panel-guest');
await click('#touch-panel [data-size="l"]');
ok(
  'size L saved for a guest',
  await page.evaluate(() => JSON.parse(localStorage.getItem('suikart.touch.v1')).size === 'l'),
);
await click('#touch-panel [data-size="m"]');
await click('#tp-done');
// ---- sign in with the test wallet
await click('#connect-wallet');
await page.waitForSelector('#wallet-picker [data-w]', { timeout: 30000 });
await page.evaluate(() => {
  const b = [...document.querySelectorAll('#wallet-picker [data-w]')];
  b[b.length - 1].click();
});
await page.waitForFunction(
  () =>
    document.querySelector('#profile-page:not([hidden])') ||
    document.getElementById('wallet-status').textContent.includes('Signed in'),
  null,
  { timeout: 30000 },
);
await page.evaluate(() => {
  const n = document.getElementById('pp-name');
  if (n && !n.readOnly && document.querySelector('#profile-page:not([hidden])')) {
    n.value = 'Touch Tester';
    n.dispatchEvent(new Event('input'));
    document.getElementById('pp-save')?.click();
  }
});
await page.waitForTimeout(300);
await click('#touch-btn');
ok(
  'wallet: MOVE BUTTONS is on',
  await page.evaluate(() => !!document.getElementById('tp-move') && !document.getElementById('tp-move').disabled),
);
await click('#tp-move');
await page.waitForSelector('#touch-editor:not([hidden])');
await shot('a2-editor');
const d0 = await rect('#touch-editor [data-ed="drift"]'),
  b0 = await rect('#touch-editor [data-ed="brake"]');
// Drag DRIFT up and left into open space.
const target = { x: W * 0.62, y: H * 0.62 };
await drag(1, d0, target);
const d1 = await rect('#touch-editor [data-ed="drift"]');
ok(
  'editor: DRIFT drags to a new place',
  Math.abs(d1.x - target.x) < 3 && Math.abs(d1.y - target.y) < 3,
  `${Math.round(d1.x)},${Math.round(d1.y)}`,
);
// Drag BRAKE onto DRIFT: refused, it stops short.
await drag(2, b0, { x: d1.x, y: d1.y });
const b1 = await rect('#touch-editor [data-ed="brake"]');
const ov = (a, b) => a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;
ok('editor: buttons cannot overlap', !ov(b1, await rect('#touch-editor [data-ed="drift"]')));
// Drag BOOST off the screen: it stays inside.
const bo = await rect('#touch-editor [data-ed="boost"]');
await drag(3, bo, { x: W + 80, y: -50 });
const bo1 = await rect('#touch-editor [data-ed="boost"]');
ok('editor: buttons stay on the screen', bo1.l >= 0 && bo1.t >= 0 && bo1.l + bo1.w <= W && bo1.t + bo1.h <= H);
// Drag DRIFT onto the HUD (top left): refused.
const d2 = await rect('#touch-editor [data-ed="drift"]');
const hud = await rect('#touch-editor .te-keep');
await drag(4, d2, { x: hud.x, y: hud.y });
const d3 = await rect('#touch-editor [data-ed="drift"]');
ok('editor: buttons cannot cover the HUD', !ov(d3, hud), 'keep-out ' + JSON.stringify(hud));
// Put BRAKE back where it was and DRIFT back in open space, so DRIFT has room to grow.
await drag(8, b1, b0);
await drag(9, d3, target);
// Pinch DRIFT bigger: one finger holds it, a second moves away.
const dd = await rect('#touch-editor [data-ed="drift"]');

await touch('touchStart', 5, dd.x, dd.y);
await touch('touchStart', 6, dd.x + 40, dd.y);
for (let i = 1; i <= 6; i++) await touch('touchMove', 6, dd.x + 40 + i * 6, dd.y);
await touch('touchEnd', 6);
await touch('touchEnd', 5);
const dp = await rect('#touch-editor [data-ed="drift"]');

ok('editor: pinch makes a button bigger', dp.w > dd.w + 5, `${dd.w} -> ${dp.w}`);
await shot('a2-editor-moved');
await click('#touch-editor [data-te="save"]');
const saved = await page.evaluate(() => {
  const k = Object.keys(localStorage).find((k) => k.startsWith('suikart.profile.v1.'));
  return k ? JSON.parse(localStorage.getItem(k)).touchLayout : null;
});
ok('layout saved on the wallet profile', !!saved?.drift && saved.drift.scale > 1, JSON.stringify(saved?.drift));
await click('#tp-done');
// ---- race: the buttons are where they were put
await page.evaluate(`window.__suikart.setQuality('low')`);
await page.evaluate(() => document.getElementById('start').click());
await page.waitForFunction(`!document.body.classList.contains('in-menu')`, null, { timeout: 240000 });
await page.evaluate(`window.__suikart.skipIntro()`);
await page.waitForTimeout(1500);
const rd = await rect('#touch .tbtn-drift');
ok(
  'race: DRIFT where the editor left it',
  Math.abs(rd.x - dp.x) < 3 && Math.abs(rd.y - dp.y) < 3 && Math.abs(rd.w - dp.w) < 2,
  `${Math.round(rd.x)},${Math.round(rd.y)} vs ${Math.round(dp.x)},${Math.round(dp.y)}`,
);
await shot('a2-race-moved');
// ---- left-handed: everything mirrors, and the steering zone moves right
await page.evaluate(() => document.getElementById('pause-btn').click());
await click('#pause-touch');
await click('#touch-panel [data-hand="left"]');
await click('#tp-done');
await click('#pause-resume');
await page.waitForTimeout(500);
const lm = await rect('#touch .tbtn-drift');
ok('left-handed: DRIFT mirrors', Math.abs(lm.x - (W - rd.x)) < 3, `${Math.round(lm.x)} vs ${Math.round(W - rd.x)}`);
const slot = await rect('#item-slot');
ok('left-handed: item slot moves right', !slot || slot.x > W / 2);
// The steering zone is now the right half.
await touch('touchStart', 7, W * 0.8, H * 0.75);
await touch('touchMove', 7, W * 0.8 + 60, H * 0.75);
await page.waitForTimeout(800);
const steer = await page.evaluate(`window.__suikart.touch.steer`);
ok('left-handed: slider on the right half steers', steer > 0.5, 'steer ' + steer);
await touch('touchEnd', 7);
await shot('a2-left-handed');
// ---- RESET goes back to the standard places
await page.evaluate(() => document.getElementById('pause-btn').click());
await click('#pause-touch');
await click('#touch-panel [data-hand="right"]');
await click('#tp-move');
await click('#touch-editor [data-te="reset"]');
await click('#touch-editor [data-te="save"]');
await click('#tp-done');
await click('#pause-resume');
await page.waitForTimeout(500);
const rr = await rect('#touch .tbtn-drift');
ok('RESET: DRIFT back in the corner', rr.x > W * 0.85 && rr.y > H * 0.7, `${Math.round(rr.x)},${Math.round(rr.y)}`);
// ---- size preset changes button size
await page.evaluate(() => document.getElementById('pause-btn').click());
await click('#pause-touch');
await click('#touch-panel [data-size="l"]');
await click('#tp-done');
await click('#pause-resume');
await page.waitForTimeout(300);
const big = await rect('#touch .tbtn-drift');
ok('size L: bigger buttons', big.w > rr.w, `${rr.w} -> ${big.w}`);
await page.evaluate(() => localStorage.removeItem('suikart.touch.v1'));
ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
