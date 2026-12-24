// Sideways play end to end (not part of the build: needs a browser). A phone-sized upright page (SIDEWAYS is the
// the game runs in a turned frame, sees a wide window, takes touches where its buttons are drawn, finds a wallet
// that only announced itself on the top page, flips, and goes back to an upright page when switched off.
//   npx vite --port 5174 &   node --experimental-strip-types scripts/sideways-check.mjs http://localhost:5174/ [shots-dir]
// Needs `playwright` resolvable (PLAYWRIGHT_MODULE, or a global install via NODE_PATH).
import { createRequire } from 'node:module';
import { frameToPage } from '../src/sideways/screenMode.ts';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const url = process.argv[2] ?? 'http://localhost:5174/',
  shots = process.argv[3];
const W = 390,
  H = 844,
  NONE = { t: 0, r: 0, b: 0, l: 0 };
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
});
// Nothing stored: a phone gets SIDEWAYS by default. And a wallet that announces itself on the top page only, the
// way a wallet app's browser does it.
await ctx.addInitScript(() => {
  if (window.top !== window.self) return;
  const wallet = {
    version: '1.0.0',
    name: 'Top Page Wallet',
    icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=',
    chains: ['sui:mainnet'],
    accounts: [],
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [] }) },
      'standard:events': { version: '1.0.0', on: () => () => {} },
      'sui:signPersonalMessage': {
        version: '1.0.0',
        signPersonalMessage: async () => {
          throw new Error('test wallet');
        },
      },
    },
  };
  const cb = (api) => api.register(wallet);
  class Reg extends Event {
    constructor() {
      super('wallet-standard:register-wallet', { bubbles: false, cancelable: false, composed: false });
    }
    get detail() {
      return cb;
    }
  }
  window.dispatchEvent(new Reg());
  window.addEventListener('wallet-standard:app-ready', (e) => cb(e.detail));
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
const cdp = await ctx.newCDPSession(page);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' (' + detail + ')' : ''));
};
const shot = async (name) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.jpg`, type: 'jpeg', quality: 70 });
};
const S = 'window.__suikart';

await page.goto(url + '?auto', { waitUntil: 'load' });
await page.waitForSelector('#sideways-frame', { timeout: 30000 });
const game = () => page.frames().find((f) => f !== page.mainFrame() && f.url().startsWith(url));
await page.waitForFunction(
  () => document.getElementById('sideways-frame')?.contentWindow?.document?.getElementById('start'),
  null,
  { timeout: 120000 },
);
const g = game();
await g.waitForFunction(
  () => {
    const s = document.getElementById('start');
    return !!window.__suikart && !!s && !s.disabled;
  },
  null,
  { timeout: 240000 },
);
ok(
  'with nothing stored, a phone page hosts the turned frame and does not run the game itself',
  (await page.evaluate(() => localStorage.getItem('suikart.screen.v1') === null)) &&
    (await page.evaluate(
      () =>
        document.documentElement.classList.contains('sideways-host') &&
        !window.__suikart &&
        getComputedStyle(document.getElementById('app')).display === 'none',
    )),
);
const size = await g.evaluate(() => ({
  w: innerWidth,
  h: innerHeight,
  framed: document.documentElement.classList.contains('framed'),
  touch: document.body.classList.contains('touch-ui'),
  base: document.querySelector('base')?.target,
}));
ok('inside, the game sees a wide window', size.w === H && size.h === W, JSON.stringify(size));
ok(
  'and knows it is framed: touch controls on, links go to the top page',
  size.framed && size.touch && size.base === '_top',
);
const box = await page.evaluate(() => {
  const r = document.getElementById('sideways-frame').getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
ok(
  'the turned frame covers the whole page',
  Math.abs(box.x) < 1 && Math.abs(box.y) < 1 && Math.abs(box.w - W) < 1 && Math.abs(box.h - H) < 1,
  JSON.stringify(box),
);
await shot('s1-menu');

// ---- a wallet that lives on the top page reaches the game
await g.evaluate(() => document.getElementById('connect-wallet').click());
await g.waitForSelector('#wallet-picker [data-w]', { timeout: 30000 });
const names = await g.evaluate(() => [...document.querySelectorAll('#wallet-picker .row b')].map((b) => b.textContent));
ok(
  'a wallet announced on the top page is offered inside the frame',
  names.includes('Top Page Wallet'),
  names.join(', '),
);
ok('and only once', names.filter((n) => n === 'Top Page Wallet').length === 1);
await g.evaluate(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelector('#wallet-picker')?.remove?.();
});

// ---- race: the wide layout, and touches land where the buttons are drawn
await g.evaluate(`${S}.setQuality('low')`);
// A real tap on START RACE where it is drawn on the turned page (through the menus first).
for (const sel of ['#landing-next', '#mode-offline', '#track-continue']) {
  await g.evaluate((s) => document.querySelector(s).click(), sel);
  await page.waitForTimeout(400);
}
await g.waitForFunction(
  () => {
    const s = document.getElementById('start');
    return !s.disabled && s.getBoundingClientRect().height > 0;
  },
  null,
  { timeout: 240000 },
);
{
  const r = await g.evaluate(() => {
    const b = document.getElementById('start').getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  const p = frameToPage(r.x, r.y, W, H, NONE, 'left');
  await page.touchscreen.tap(p.x, p.y);
}
await g.waitForFunction(`!document.body.classList.contains('in-menu')`, null, { timeout: 240000 });
await g.evaluate(`${S}.skipIntro()`);
const st = () =>
  g.evaluate(
    `(()=>{const r=${S}.race;return {tick:r.tick,touch:${S}.touch,shell:${S}.shell,upright:document.body.classList.contains('race-upright'),fov:${S}.camera.fov}})()`,
  );
const ticks = async (n) => {
  const t0 = (await st()).tick;
  await g.waitForFunction(`${S}.race.tick>=${t0 + n}`, null, { timeout: 120000 });
};
await ticks(5);
let s = await st();
ok(
  'the race uses the wide camera and layout',
  !s.upright && s.shell.upright === 0 && s.fov < 80,
  JSON.stringify({ upright: s.upright, fov: s.fov }),
);
{
  const fs = await page.evaluate(() => ({
    top: document.fullscreenElement === document.documentElement,
    frame: document.fullscreenElement === document.getElementById('sideways-frame'),
  }));
  ok(
    'the tap made the outer page fullscreen, never the frame itself (that would undo the turn)',
    fs.top && !fs.frame,
    JSON.stringify(fs) + ' ' + s.shell.fullscreenError,
  );
}
const L = await g.evaluate(`${S}.touchLayout()`);
let turn = 'left';
const pagePt = (fx, fy) => frameToPage(fx, fy, W, H, NONE, turn);
const down = new Map();
const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down.values()] });
const press = async (id, fx, fy) => {
  const p = pagePt(fx, fy);
  down.set(id, { x: p.x, y: p.y, id, radiusX: 8, radiusY: 8, force: 1 });
  await send('touchStart');
};
const moveTo = async (id, fx, fy) => {
  const p = pagePt(fx, fy);
  down.set(id, { ...down.get(id), x: p.x, y: p.y });
  await send('touchMove');
};
const lift = async (id) => {
  const p = down.get(id);
  down.delete(id);
  if (p) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [p] });
};
const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
await press(1, ...mid(L.rects.drift));
await ticks(3);
ok('a finger on DRIFT (where it is drawn on the turned page) drifts', (await st()).touch.drift === true);
await lift(1);
await ticks(3);
ok('lifting lets go', (await st()).touch.drift === false);
await press(2, ...mid(L.rects.brake));
await ticks(3);
ok('BRAKE too', (await st()).touch.brake === true);
await lift(2);
// The slider runs along the long side of the phone: the frame's x, which is the page's y.
await press(3, 150, 300);
await ticks(3);
await moveTo(3, 150 + 200, 300);
await ticks(6);
s = await st();
ok('sliding the left thumb along the long side steers right', s.touch.steer > 0.9, 'steer ' + s.touch.steer);
await moveTo(3, 150 - 60, 300);
await ticks(6);
ok('and back the other way steers left', (await st()).touch.steer < -0.3, 'steer ' + (await st()).touch.steer);
await lift(3);
await shot('s2-race-turned-left');

// ---- FLIP: the picture turns the other way, touches follow, nothing reloads
const tick0 = (await st()).tick;
await g.evaluate(() => document.getElementById('pause-btn').click());
await g.evaluate(() => document.getElementById('pause-touch').click());
ok(
  'TOUCH CONTROLS shows SCREEN with SIDEWAYS on',
  await g.evaluate(
    () => !!document.querySelector('#touch-panel [data-screen="sideways"].on') && !!document.getElementById('tp-flip'),
  ),
);
await g.evaluate(() => document.querySelector('#touch-panel [data-screen="upright"]').click());
ok(
  'switching mid-race is refused with a reason',
  (await g.evaluate(() =>
    /Finish or quit the race first/.test(document.querySelector('#touch-panel .tp-msg').textContent),
  )) && !!game(),
);
await g.evaluate(() => document.getElementById('tp-flip').click());
turn = 'right';
const tf = await page.evaluate(() => document.getElementById('sideways-frame').style.transform);
ok('FLIP turns the picture the other way', /rotate\(-90deg\)/.test(tf), tf);
ok(
  'and is remembered',
  await page.evaluate(() => JSON.parse(localStorage.getItem('suikart.screen.v1')).turn === 'right'),
);
await g.evaluate(() => document.getElementById('tp-done').click());
await g.evaluate(() => document.getElementById('pause-resume').click());
await g.waitForFunction(`!${S}.shell.paused`, null, { timeout: 20000 });
await ticks(3);
ok('same race, no reload', (await st()).tick > tick0);
await press(4, ...mid(L.rects.drift));
await ticks(3);
ok('after FLIP a finger on DRIFT still drifts', (await st()).touch.drift === true);
await lift(4);
await shot('s3-race-turned-right');

// ---- back to UPRIGHT from the kart screen: the top page reloads and runs the game itself
await g.evaluate(() => document.getElementById('pause-btn').click());
await g.evaluate(() => document.getElementById('pause-quit').click());
await g.waitForFunction(() => document.body.classList.contains('in-menu'), null, { timeout: 20000 });
await page.waitForTimeout(400);
ok('quitting to the menus leaves fullscreen', !(await page.evaluate(() => !!document.fullscreenElement)));
await g.evaluate(() => document.getElementById('touch-btn').click());
await Promise.all([
  page.waitForNavigation({ waitUntil: 'load', timeout: 60000 }),
  g.evaluate(() => document.querySelector('#touch-panel [data-screen="upright"]').click()),
]);
await page.waitForFunction(
  () => window.__suikart && document.getElementById('start') && !document.getElementById('start').disabled,
  null,
  { timeout: 240000 },
);
ok(
  'UPRIGHT: no frame, the page runs the game itself',
  await page.evaluate(
    () =>
      !document.getElementById('sideways-frame') &&
      !!window.__suikart &&
      !document.documentElement.classList.contains('sideways-host'),
  ),
);
ok(
  'and the setting is off',
  await page.evaluate(() => JSON.parse(localStorage.getItem('suikart.screen.v1')).sideways === false),
);
// ---- and SIDEWAYS again from an upright page
await page.evaluate(() => document.getElementById('touch-btn').click());
ok(
  'an upright phone page offers SIDEWAYS',
  await page.evaluate(
    () =>
      !!document.querySelector('#touch-panel [data-screen="upright"].on') &&
      !!document.querySelector('#touch-panel [data-screen="sideways"]') &&
      !document.getElementById('tp-flip'),
  ),
);
await shot('s4-upright-panel');
await Promise.all([
  page.waitForNavigation({ waitUntil: 'load', timeout: 60000 }),
  page.evaluate(() => document.querySelector('#touch-panel [data-screen="sideways"]').click()),
]);
await page.waitForSelector('#sideways-frame', { timeout: 30000 });
ok(
  'SIDEWAYS: the frame is back, turned the way it was left',
  /rotate\(-90deg\)/.test(await page.evaluate(() => document.getElementById('sideways-frame').style.transform)),
);
// ---- if the browser turns after all, the frame is drawn straight
await page.setViewportSize({ width: H, height: W });
await page.waitForTimeout(400);
ok(
  'a page that turns after all: the frame is drawn straight',
  await page.evaluate(
    () =>
      !/rotate/.test(document.getElementById('sideways-frame').style.transform) &&
      document.getElementById('sideways-frame').style.width === '844px',
  ),
);
ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
