// Checks the app shell in headless Chrome as a phone: manifest and icons, fullscreen and wake lock on START
// RACE (a real tap through the menus), racing upright with no rotate prompt, and giving it all back on QUIT. Not in the build.
//   npx vite --port 5174 &   node scripts/app-shell-check.mjs http://localhost:5174/ [shots-dir]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const url = process.argv[2] ?? 'http://localhost:5174/',
  shots = process.argv[3];
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: { width: 852, height: 393 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
});
const page = await ctx.newPage();
// Headless Chrome asks for screen wake lock permission: grant it, as a phone browser does for a visible page.
try {
  const b = await browser.newBrowserCDPSession();
  await b.send('Browser.setPermission', {
    permission: { name: 'screen-wake-lock' },
    setting: 'granted',
    origin: new URL(url).origin,
  });
} catch (e) {
  console.log('could not grant wake lock:', e.message);
}
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const results = [];
const ok = (n, c, d = '') => {
  results.push(!!c);
  console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? ' (' + d + ')' : ''));
};
const shell = () => page.evaluate('window.__suikart.shell');
const shot = async (n) => {
  if (shots) await page.screenshot({ path: `${shots}/${n}.jpg`, type: 'jpeg', quality: 60 });
};

await page.goto(url + '?auto', { waitUntil: 'load' });
const man = await page.evaluate(async () => {
  const l = document.querySelector('link[rel=manifest]');
  const r = await fetch(l.href);
  const j = await r.json();
  const icons = [];
  for (const i of j.icons) {
    const x = await fetch(i.src);
    icons.push(x.ok && x.headers.get('content-type')?.includes('png'));
  }
  const apple = await fetch(document.querySelector('link[rel=apple-touch-icon]').href);
  return {
    display: j.display,
    orientation: j.orientation,
    icons,
    apple: apple.ok,
    fav: (await fetch('/favicon.ico')).ok,
    vp: document.querySelector('meta[name=viewport]').content,
  };
});
ok('manifest: fullscreen, either way up', man.display === 'fullscreen' && man.orientation === 'any');
ok('manifest icons load', man.icons.length === 3 && man.icons.every(Boolean));
ok('apple touch icon and favicon load', man.apple && man.fav);
ok('viewport covers the notch area (viewport-fit=cover)', man.vp.includes('viewport-fit=cover'));
await page.waitForFunction(
  () => {
    const s = document.getElementById('start');
    return !!window.__suikart && !!s && !s.disabled;
  },
  null,
  { timeout: 240000 },
);
await page.evaluate(`window.__suikart.setQuality('low')`);
// Real taps through the menus.
for (const sel of ['#landing-next', '#mode-offline', '#track-continue']) {
  await page.tap(sel);
  await page.waitForTimeout(400);
}
await page.waitForSelector('#start:not([disabled])', { state: 'visible', timeout: 240000 });
await page
  .tap('#start', { noWaitAfter: true, timeout: 200000 })
  .catch((e) => console.log('tap slow:', e.message.split('\n')[0]));
await page.waitForFunction(`!document.body.classList.contains('in-menu')`, null, { timeout: 240000 });
await page.evaluate(`window.__suikart.skipIntro()`);
await page.waitForTimeout(1500);
let s = await shell();
ok('START RACE goes fullscreen (touch device)', s.fullscreen);
// Headless Chrome refuses every screen wake lock, so this can only be checked on a device.
const wlHeadless = /NotAllowedError/.test(s.wakeLockError);
if (wlHeadless)
  console.log('SKIP screen wake lock (headless Chrome refuses it: ' + s.wakeLockError + '); the request was made');
else ok('screen wake lock held while racing', s.wakeLocked, s.wakeLockError);
// Hide and show the tab: the wake lock comes back.
await page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(300);
ok('hidden tab pauses the race', (await shell()).paused);
await page.evaluate(() => {
  delete document.hidden;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(500);
await page.evaluate(() => document.getElementById('pause-resume').click());
await page.waitForFunction('!window.__suikart.shell.paused', null, { timeout: 20000 }).catch(() => {});
if (!wlHeadless) ok('wake lock taken again after the tab comes back', (await shell()).wakeLocked);
// (Headless cannot resize a fullscreen window: leave it first.)
await page.evaluate(() => document.exitFullscreen?.().catch(() => {}));
await page.waitForTimeout(300);
await page.setViewportSize({ width: 393, height: 852 });
await page.waitForFunction(() => window.__suikart.shell.upright === 1, null, { timeout: 15000 }).catch(() => {});
s = await shell();
ok(
  'phone upright in a race: the upright camera, no rotate prompt',
  s.upright === 1 && !(await page.evaluate(() => !!document.getElementById('rotate-prompt'))),
  JSON.stringify(s),
);
ok('and the race keeps running', !s.paused);
{
  const L = await page.evaluate(() => window.__suikart.touchLayout());
  const low = Object.values(L.rects).every((r) => r.y >= 852 * 0.6 && r.y + r.h <= 852 && r.x >= 0 && r.x + r.w <= 393);
  ok('buttons in the lower part of the tall screen', low, JSON.stringify(L.rects));
}
await shot('a3-upright');
await page.setViewportSize({ width: 852, height: 393 });
await page.waitForFunction(() => window.__suikart.shell.upright === 0, null, { timeout: 15000 }).catch(() => {});
s = await shell();
ok('sideways again: the wide camera, still racing', s.upright === 0 && !s.paused);
await shot('a3-back-landscape');
await page.evaluate(() => document.getElementById('pause-btn').click());
await page.waitForTimeout(300);
// Quit: everything given back.
await page.tap('#pause-resume');
await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 8000 }).catch(() => {});
{
  const x = await shell();
  ok('RESUME goes back to fullscreen', x.fullscreen, x.fullscreenError);
}
await page.evaluate(() => window.__suikart && document.getElementById('pause-btn').click());
await page.waitForTimeout(300);
await page.tap('#pause-quit');
await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 8000 }).catch(() => {});
s = await shell();
ok(
  'QUIT TO MENU leaves fullscreen and drops the wake lock',
  !s.fullscreen && !s.wakeLocked,
  JSON.stringify(s) + ' menu:' + (await page.evaluate(() => document.body.classList.contains('in-menu'))),
);
// Menus still work upright.
await page.setViewportSize({ width: 393, height: 852 });
await page.waitForTimeout(500);
ok('menus upright', await page.evaluate(() => document.body.classList.contains('in-menu')));
ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
