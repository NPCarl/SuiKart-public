// Drives a real race with synthetic multi-touch (Chrome DevTools touch events, which the page sees as
// pointerType "touch") and checks the touch controls end to end. Not part of the build (needs a browser).
//   npx vite --port 5174 &   node scripts/touch-drive.mjs http://localhost:5174/ [shots-dir]
// Needs `playwright` resolvable (PLAYWRIGHT_MODULE, or a global install via NODE_PATH).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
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
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
const cdp = await ctx.newCDPSession(page);
const H_ = 'window.__suikart';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond, detail });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' (' + detail + ')' : ''));
};

// Touch points currently down, by id. Every CDP touch event lists all of them.
const down = new Map();
const send = async (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down.values()] });
const press = async (id, x, y) => {
  down.set(id, { x, y, id, radiusX: 8, radiusY: 8, force: 1 });
  await send('touchStart');
};
const moveTo = async (id, x, y) => {
  down.set(id, { ...down.get(id), x, y });
  await send('touchMove');
};
// CDP: a touchEnd lists the fingers that lift.
const lift = async (id) => {
  const p = down.get(id);
  down.delete(id);
  if (p) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [p] });
};
const cancel = async () => {
  down.clear();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
};
const st = () =>
  page.evaluate(
    `(()=>{const r=${H_}.race,k=r.karts[0];return {tick:r.tick,speed:k.speed,steer:k.steer,nitro:k.nitro,boost:k.boost,touch:${H_}.touch}})()`,
  );
/** Wait for `n` sim ticks of real racing. */
const ticks = async (n) => {
  const t0 = (await st()).tick;
  await page.waitForFunction(`${H_}.race.tick>=${t0 + n}`, null, { timeout: 120000 });
};
const rect = (sel) =>
  page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, hidden: r.width === 0 };
  }, sel);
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
ok('touch controls active on a touch device', await page.evaluate(`${H_}.touch.active`));
// Software rendering is slow: Low graphics keeps the test quick (rendering does not change the controls).
await page.evaluate(`${H_}.setQuality('low')`);
await page.evaluate(() => document.getElementById('start').click());
await page.waitForFunction(`!document.body.classList.contains('in-menu')`, null, { timeout: 240000 });
await page.evaluate(`${H_}.skipIntro()`);
// The real race loop now runs. Keep the AI out of the way: only the player's own kart matters here.
await ticks(5);
const s0 = await st();
ok(
  'auto-gas moves the kart from GO with no finger down',
  s0.speed > 0 || (await ticks(30), (await st()).speed > 0),
  'speed ' + (await st()).speed.toFixed(2),
);
ok('auto-gas throttle is on', (await st()).touch.throttle === true);
ok('no boost without a tap', (await st()).nitro === 0);

// ---- slider: partial and full steering
const L = Math.round(Math.min(96, Math.max(52, Math.min(W, H) * 0.16)));
await press(1, 150, 300);
await ticks(3);
ok('slider: touch down is straight', (await st()).touch.steer === 0);
await moveTo(1, 150 + L * 0.55, 300);
await ticks(30);
let s = await st();
ok(
  'slider: half travel gives partial steering',
  s.touch.steer > 0.3 && s.touch.steer < 0.7 && s.steer > 0.3 && s.steer < 0.7,
  `input ${s.touch.steer.toFixed(2)}, kart lock ${s.steer.toFixed(2)}`,
);
await shot('a1-slider-partial');
await moveTo(1, 150 + L * 2.5, 300);
await ticks(30);
s = await st();
ok(
  'slider: full travel gives full lock, never more',
  s.touch.steer === 1 && s.steer <= 1 && s.steer > 0.95,
  `input ${s.touch.steer}, kart lock ${s.steer.toFixed(3)}`,
);
await moveTo(1, 150 + L * 2.5 - L * 0.6, 300);
await ticks(2);
s = await st();
ok(
  'slider: reversing from past full lock responds at once',
  s.touch.steer < 1 && s.touch.steer > 0,
  `input ${s.touch.steer.toFixed(2)}`,
);
await moveTo(1, 150 - L * 3, 300);
await ticks(30);
s = await st();
ok('slider: full left', s.touch.steer === -1, `input ${s.touch.steer}`);

// ---- two thumbs (plus a finger on the item slot): steer + drift + item together
const drift = await rect('#touch .tbtn-drift'),
  brake = await rect('#touch .tbtn-brake'),
  boost = await rect('#touch .tbtn-boost'),
  slot = await rect('#item-slot');
await press(2, drift.x, drift.y);
await ticks(3);
s = await st();
ok('two thumbs: steer and drift held together', s.touch.steer === -1 && s.touch.drift === true);
if (!slot.hidden) {
  await press(3, slot.x, slot.y);
  await ticks(3);
  s = await st();
  ok(
    'third finger on the item slot: item held with steer and drift',
    s.touch.item === true && s.touch.drift === true && s.touch.steer === -1,
  );
  await lift(3);
  await ticks(2);
  ok('item released on lift', (await st()).touch.item === false);
} else ok('item slot visible (items race)', false, 'item slot hidden');
await shot('a1-two-thumbs');
// ---- lifting and cancelling
await lift(2);
await ticks(2);
s = await st();
ok('lifting the drift thumb releases drift only', s.touch.drift === false && s.touch.steer === -1);
await press(2, drift.x, drift.y);
await ticks(2);
await cancel();
await ticks(20);
s = await st();
ok(
  'touch cancel releases everything',
  s.touch.drift === false && s.touch.steer === 0 && s.touch.brake === false,
  JSON.stringify(s.touch),
);
ok('kart steering returns to centre after cancel', Math.abs(s.steer) < 0.05, 'lock ' + s.steer.toFixed(3));
// Blur (another app takes over) also lets go.
await press(1, 150, 300);
await moveTo(1, 150 + L * 2, 300);
await ticks(3);
await page.evaluate(() => window.dispatchEvent(new Event('blur')));
await ticks(2);
ok('window blur releases the slider', (await st()).touch.steer === 0);
await cancel();

// ---- BRAKE overrides auto-gas
await ticks(120);
const before = (await st()).speed;
await press(4, brake.x, brake.y);
await ticks(60);
s = await st();
ok(
  'BRAKE overrides auto-gas',
  s.touch.throttle === false && s.touch.brake === true && s.speed < before,
  `speed ${before.toFixed(1)} -> ${s.speed.toFixed(1)}`,
);
await lift(4);
await ticks(30);
s = await st();
ok('gas comes back after BRAKE', s.touch.throttle === true);
// Two quick BRAKE taps must not fire a turbo.
await ticks(30);
for (let i = 0; i < 2; i++) {
  await press(4, brake.x, brake.y);
  await ticks(3);
  await lift(4);
  await ticks(4);
}
await ticks(30);
ok('two quick BRAKE taps do not boost', (await st()).nitro === 0);

// ---- BOOST: lights when ready, one tap gives one boost
ok(
  'BOOST is lit when ready',
  await page.evaluate(() => document.querySelector('#touch .tbtn-boost').classList.contains('ready')),
);
await shot('a1-boost-ready');
await press(5, boost.x, boost.y);
await lift(5);
await ticks(20);
s = await st();
ok(
  'one BOOST tap gives one boost',
  s.nitro > 19 && s.nitro <= 20 && s.boost > 0,
  `nitro ${s.nitro.toFixed(2)} boost ${s.boost.toFixed(2)}`,
);
const n1 = s.nitro;
for (let i = 0; i < 5; i++) {
  await press(5, boost.x, boost.y);
  await lift(5);
  await ticks(4);
}
await ticks(5);
s = await st();
ok('more taps while recharging do nothing', s.nitro < n1, `nitro ${s.nitro.toFixed(2)}`);
ok(
  'BOOST is dim while recharging',
  !(await page.evaluate(() => document.querySelector('#touch .tbtn-boost').classList.contains('ready'))),
);

// ---- pause releases, and touch UI is hidden in the pause menu
await press(1, 150, 300);
await moveTo(1, 150 + L * 2, 300);
await ticks(2);
const pause = await rect('#pause-btn');
await press(9, pause.x, pause.y);
await lift(9);
await page
  .waitForFunction(() => !document.getElementById('pause-menu').hidden, null, { timeout: 10000 })
  .catch(() => {});
ok('the pause button pauses on touch', await page.evaluate(() => !document.getElementById('pause-menu').hidden));
await shot('a1-pause');
// The steering finger is still down: after RESUME it must not steer until it is put down again.
await page.evaluate(() => document.getElementById('pause-resume').click());
await moveTo(1, 150 + L * 2.5, 300);
await ticks(5);
ok('pausing released the steering finger', (await st()).touch.steer === 0);
await cancel();
await page.evaluate(() => document.getElementById('pause-btn').click());
ok(
  'TOUCH CONTROLS in the pause menu',
  await page.evaluate(() => {
    const b = document.getElementById('pause-touch');
    return !!b && getComputedStyle(b).display !== 'none';
  }),
);
// Switch to the GAS pedal from the pause menu, resume, check no gas without the pedal.
await page.evaluate(() => document.getElementById('pause-touch').click());
await page.evaluate(() => document.querySelector('#touch-panel [data-gas="pedal"]').click());
await shot('a1-panel');
await page.evaluate(() => document.getElementById('tp-done').click());
await page.evaluate(() => document.getElementById('pause-resume').click());
await ticks(10);
ok('pedal mode: no gas without the pedal', (await st()).touch.throttle === false);
const gas = await rect('#touch .tbtn-gas');
ok('pedal mode: GAS pedal shown', !gas.hidden);
await press(6, gas.x, gas.y);
await ticks(5);
ok('pedal mode: GAS pedal drives', (await st()).touch.throttle === true);
await lift(6);
// Arrows.
await page.evaluate(() => {
  document.getElementById('pause-btn').click();
});
await page.evaluate(() => document.getElementById('pause-touch').click());
await page.evaluate(() => document.querySelector('#touch-panel [data-steer="arrows"]').click());
await page.evaluate(() => document.querySelector('#touch-panel [data-gas="auto"]').click());
await page.evaluate(() => document.getElementById('tp-done').click());
await page.evaluate(() => document.getElementById('pause-resume').click());
const la = await rect('#touch .tbtn-left'),
  ra = await rect('#touch .tbtn-right');
await press(1, la.x, la.y);
await ticks(3);
ok('arrows: left arrow is full left', (await st()).touch.steer === -1);
await moveTo(1, ra.x, ra.y);
await ticks(3);
ok('arrows: sliding onto the right arrow steers right', (await st()).touch.steer === 1);
await shot('a1-arrows');
await lift(1);
// Back to the defaults for the next run.
await page.evaluate(() => localStorage.removeItem('suikart.touch.v1'));

ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
