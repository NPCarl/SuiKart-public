// Tests for the touch controls (src/input/touch.ts): the thumb slider, tilt, auto-gas and BRAKE, the BOOST
// button (one tap, one boost, checked against the real sim), letting go, settings and layouts, haptics.
// Run: node --experimental-strip-types scripts/test-touch.mjs [--verbose]
import assert from 'node:assert/strict';
import {
  TouchDriver,
  sliderSteer,
  sliderFullLock,
  reanchor,
  SLIDER_DEADZONE,
  wheelAngle,
  tiltSteer,
  TILT_FULL_LOCK,
  BOOST_PULSE,
  AUTO_GAS_GUARD_TICKS,
  defaultTouchSettings,
  parseTouchSettings,
  computeLayout,
  defaultRects,
  parseFreeLayout,
  toFree,
  freeRect,
  canPlace,
  overlaps,
  inside,
  safeArea,
  visibleButtons,
  baseSize,
  MIN_BUTTON,
  mirrorFree,
  Buzzer,
  BUZZ,
  buttonDims,
  editedLayout,
  driftTier,
  DRIFT_TIERS,
  isUprightPhone,
  uprightLift,
  isPhoneSize,
} from '../src/input/touch.ts';
import { ControlReader, defaultControls } from '../src/input/bindings.ts';
import { createRace, stepRace, DOUBLE_TAP_WINDOW, DRIFT_BOOST_THRESHOLD } from '../shared/sim/race.ts';
import { OVAL_TRACK } from '../shared/sim/tracks/oval.ts';

const verbose = process.argv.includes('--verbose');
const log = (...a) => {
  if (verbose) console.log(...a);
};
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const S = (o) => ({ ...defaultTouchSettings(), ...o });

// ------------------------------------------------ slider maths
{
  const L = 60;
  assert.equal(sliderSteer(0, L), 0, 'centre is straight');
  assert.equal(sliderSteer(L * SLIDER_DEADZONE * 0.9, L), 0, 'inside the deadzone is straight');
  assert.equal(sliderSteer(-L * SLIDER_DEADZONE * 0.9, L), 0);
  const half = sliderSteer(L * (SLIDER_DEADZONE + (1 - SLIDER_DEADZONE) / 2), L);
  assert.ok(near(half, 0.5, 1e-9), 'halfway between deadzone and full lock is half lock: ' + half);
  assert.equal(sliderSteer(L, L), 1, 'full lock at the full-lock distance');
  assert.equal(sliderSteer(-L, L), -1);
  assert.equal(sliderSteer(L * 5, L), 1, 'never more than full lock');
  assert.equal(sliderSteer(-L * 50, L), -1, 'never more than full lock (left)');
  for (const junk of [NaN, Infinity, -Infinity]) assert.equal(sliderSteer(junk, L), 0, 'junk travel is straight');
  assert.equal(sliderSteer(10, 0), 0, 'zero full-lock distance cannot divide by zero');
  // Monotonic.
  let prev = -2;
  for (let dx = -100; dx <= 100; dx += 0.5) {
    const v = sliderSteer(dx, L);
    assert.ok(v >= prev && v >= -1 && v <= 1);
    prev = v;
  }
  // Scaled to the screen, inside thumb-comfortable limits.
  assert.equal(sliderFullLock(852, 393), 63);
  assert.equal(sliderFullLock(667, 375), 60);
  assert.equal(sliderFullLock(1180, 820), 96, 'tablets capped');
  assert.equal(sliderFullLock(300, 200), 52, 'tiny screens floored');
  // Re-anchoring: running past full lock drags the centre, so reversing is instant.
  assert.equal(reanchor(100, 130, 60), 100, 'inside full lock the centre stays');
  assert.equal(reanchor(100, 200, 60), 140, 'past full lock (right) the centre follows');
  assert.equal(reanchor(100, 0, 60), 60, 'past full lock (left) the centre follows');
  log('PASS slider maths');
}
// ------------------------------------------------ the driver: slider through to the sim's Inputs
{
  const d = new TouchDriver(S({}));
  d.resize(852, 393);
  const L = d.fullLockPx;
  d.down(1, 'slider', 200);
  assert.equal(d.state(true).steer, 0, 'touch down sets the centre');
  d.move(1, 200 + L / 2);
  const part = d.state(true).steer;
  assert.ok(part > 0.3 && part < 0.6, 'partial steering: ' + part);
  d.move(1, 200 + L * 3);
  assert.equal(d.state(true).steer, 1, 'full lock');
  // The centre followed the thumb: coming back a little is already less than full lock.
  d.move(1, 200 + L * 3 - L * 0.4);
  const back = d.state(true).steer;
  assert.ok(back < 1 && back > 0, 'reversing past full lock responds at once: ' + back);
  d.move(1, 200 + L * 3 - L * 1.2);
  assert.ok(d.state(true).steer < 0, 'and crosses to the other side without travelling back to the old centre');
  // Through the ControlReader: analog steer, clamped.
  const r = new ControlReader();
  const t = { ...d.state(false) };
  const inp = r.read(defaultControls(), new Set(), null, t).inputs;
  assert.ok(near(inp.steer, t.steer), 'reader passes analog touch steer through');
  assert.equal(
    r.read(defaultControls(), new Set(), null, { ...t, steer: 7 }).inputs.steer,
    1,
    'reader clamps touch steer (high)',
  );
  assert.equal(
    r.read(defaultControls(), new Set(), null, { ...t, steer: -7 }).inputs.steer,
    -1,
    'reader clamps touch steer (low)',
  );
  assert.equal(
    r.read(defaultControls(), new Set(), null, { ...t, steer: NaN }).inputs.steer,
    0,
    'reader ignores junk touch steer',
  );
  assert.equal(
    r.read(defaultControls(), new Set(['KeyD']), null, { ...t, steer: 1 }).inputs.steer,
    1,
    'key + slider together is still exactly full lock',
  );
  assert.equal(
    r.read(defaultControls(), new Set(['KeyA']), null, { ...t, steer: 0.5 }).inputs.steer,
    -0.5,
    'left key against half right slider',
  );
  const noSteer = { left: false, right: false, throttle: false, brake: false, drift: false, item: false };
  assert.equal(
    r.read(defaultControls(), new Set(['KeyD']), null, noSteer).inputs.steer,
    1,
    'keyboard unchanged without touch steer',
  );
  // Lifting the steering finger centres the steering.
  d.up(1);
  assert.equal(d.state(true).steer, 0, 'lift centres');
  // A second steering finger takes over from the first.
  d.down(2, 'slider', 300);
  d.move(2, 300 + L);
  d.down(3, 'slider', 500);
  assert.equal(d.state(true).steer, 0, 'a new steering finger starts its own centre');
  d.move(2, 0);
  assert.equal(d.state(true).steer, 0, 'the old finger no longer steers');
  log('PASS slider driver');
}
// ------------------------------------------------ arrows and tilt
{
  const d = new TouchDriver(S({ steer: 'arrows' }));
  d.down(1, 'arrows', 50, 100);
  assert.equal(d.state(true).steer, -1, 'left arrow is full left');
  d.move(1, 150);
  assert.equal(d.state(true).steer, 1, 'sliding onto the right arrow steers right');
  d.up(1);
  assert.equal(d.state(true).steer, 0);
  // Tilt: wheel angle from deviceorientation, in landscape.
  const angle = wheelAngle(60, 0, 90);
  assert.ok(angle !== null);
  // Turning the device like a wheel moves the angle; the steer follows from the calibrated zero.
  assert.equal(tiltSteer(10, 10), 0, 'held as at race start: straight');
  assert.equal(tiltSteer(10 + TILT_FULL_LOCK, 10), 1, 'full lock');
  assert.equal(tiltSteer(10 + TILT_FULL_LOCK * 3, 10), 1, 'never more than full lock');
  assert.equal(tiltSteer(10 - TILT_FULL_LOCK * 3, 10), -1);
  assert.equal(tiltSteer(null, 0), 0, 'flat device: straight');
  {
    const w = tiltSteer(170, -170);
    assert.ok(w < 0 && w > -1, 'wraps around 180 the short way (170 is 20 degrees left of -170): ' + w);
  }
  // Portrait upright with no roll is level; rolling right (gamma>0 with beta=90 is not a roll, so use a landscape sweep).
  const a0 = wheelAngle(0, -70, 90),
    a1 = wheelAngle(15, -70, 90);
  assert.ok(a0 !== null && a1 !== null && Math.abs(a1 - a0) > 5, 'landscape: turning changes the angle');
  assert.equal(wheelAngle(0, 0, 0), null, 'flat on a table: no angle');
  for (let b = -180; b <= 180; b += 15)
    for (let g = -90; g <= 90; g += 15)
      for (const sa of [0, 90, 180, 270]) {
        const w = wheelAngle(b, g, sa);
        if (w !== null) assert.ok(tiltSteer(w, 0) >= -1 && tiltSteer(w, 0) <= 1);
      }
  const td = new TouchDriver(S({ steer: 'tilt' }));
  td.setTilt(5);
  assert.equal(td.state(true).steer, 1, 'driver clamps tilt');
  td.setTilt(NaN);
  assert.equal(td.state(true).steer, 0);
  log('PASS arrows and tilt');
}
// ------------------------------------------------ auto-gas, BRAKE, GAS pedal
{
  const d = new TouchDriver(S({}));
  assert.equal(d.state(true).throttle, true, 'auto-gas: throttle on with no finger down');
  d.down(1, 'brake', 0);
  const b = d.state(true);
  assert.equal(b.throttle, false, 'BRAKE overrides auto-gas');
  assert.equal(b.brake, true);
  d.up(1);
  // The throttle press right after a press inside the window is held back (no accidental double-tap).
  let gap = 0;
  while (!d.state(true).throttle && gap < 100) gap++;
  assert.ok(gap > 0 && gap <= AUTO_GAS_GUARD_TICKS, 'after a quick brake, gas comes back within the guard: ' + gap);
  // A long brake: gas comes back on the very next tick.
  const e = new TouchDriver(S({}));
  e.state(true);
  e.down(1, 'brake', 0);
  for (let i = 0; i < 40; i++) e.state(true);
  e.up(1);
  assert.equal(e.state(true).throttle, true, 'after a long brake, gas is back at once');
  // GAS pedal mode: manual throttle.
  const p = new TouchDriver(S({ autoGas: false }));
  assert.equal(p.state(true).throttle, false, 'pedal mode: no gas without the pedal');
  p.down(4, 'gas', 0);
  assert.equal(p.state(true).throttle, true);
  p.down(5, 'brake', 0);
  const both = p.state(true);
  assert.ok(both.throttle && both.brake, 'pedal mode: gas and brake together, like keys');
  p.up(4);
  p.up(5);
  assert.equal(p.state(true).throttle, false);
  // Peeking does not advance anything.
  const q = new TouchDriver(S({}));
  q.down(1, 'boost', 0);
  const peek = [q.state(false).throttle, q.state(false).throttle, q.state(false).throttle];
  assert.deepEqual(peek, [BOOST_PULSE[0], BOOST_PULSE[0], BOOST_PULSE[0]], 'peeking leaves the pulse where it is');
  log('PASS auto-gas and brake');
}
// ------------------------------------------------ release on cancel / blur / menus
{
  const d = new TouchDriver(S({ autoGas: false }));
  d.resize(852, 393);
  d.down(1, 'slider', 100);
  d.move(1, 300);
  d.down(2, 'drift', 0);
  d.down(3, 'gas', 0);
  d.down(4, 'brake', 0);
  let s = d.state(true);
  assert.ok(s.steer === 1 && s.drift && s.throttle && s.brake, 'everything held');
  d.up(2);
  s = d.state(true);
  assert.ok(!s.drift && s.throttle, 'lifting one finger releases only its control');
  d.releaseAll();
  s = d.state(true);
  assert.deepEqual(
    [s.steer, s.drift, s.throttle, s.brake],
    [0, false, false, false],
    'releaseAll lets go of everything',
  );
  d.move(1, 500);
  assert.equal(d.state(true).steer, 0, 'moves from a released finger are ignored');
  d.up(99); // unknown finger: no throw
  // A pulse in progress is dropped by releaseAll (pause, blur).
  const e = new TouchDriver(S({}));
  e.down(1, 'boost', 0);
  e.state(true);
  e.releaseAll();
  assert.equal(e.pulsing, false, 'releaseAll drops a pulse');
  log('PASS release');
}
// ------------------------------------------------ BOOST against the real sim: one tap, one boost
const mk = () => createRace({ seed: 7, track: OVAL_TRACK, kartIds: ['shell'], drivers: ['human'] });
const fired = (ev) => ev.filter((e) => e.type === 'manualBoost' && e.kart === 0).length;
function drive(race, d, ticks, each) {
  let n = 0;
  for (let t = 0; t < ticks; t++) {
    each?.(t);
    const st = d.state(true);
    n += fired(stepRace(race, [{ steer: st.steer, throttle: st.throttle, brake: st.brake, drift: st.drift }]));
  }
  return n;
}
{
  // Auto-gas moves the kart from GO with nobody touching anything, and never boosts on its own.
  const r = mk(),
    d = new TouchDriver(S({}));
  assert.equal(drive(r, d, 600), 0, 'auto-gas alone never boosts');
  assert.ok(r.karts[0].speed > 10, 'auto-gas moves the kart: ' + r.karts[0].speed.toFixed(1));
  // One tap: exactly one boost.
  assert.equal(
    drive(r, d, 30, (t) => {
      if (t === 0) {
        d.down(7, 'boost', 0);
        d.up(7);
      }
    }),
    1,
    'one BOOST tap gives one boost',
  );
  assert.ok(r.karts[0].nitro > 0, 'recharging after the boost');
  // A held BOOST finger does not repeat.
  const r2 = mk(),
    d2 = new TouchDriver(S({}));
  drive(r2, d2, 200);
  assert.equal(
    drive(r2, d2, 60 * 25, (t) => {
      if (t === 0) d2.down(1, 'boost', 0);
    }),
    1,
    'holding BOOST for 25 s gives one boost',
  );
  // Taps during the pulse do not start a second pulse.
  const r3 = mk(),
    d3 = new TouchDriver(S({}));
  drive(r3, d3, 200);
  assert.equal(
    drive(r3, d3, 60, (t) => {
      if (t < BOOST_PULSE.length) {
        d3.down(t + 10, 'boost', 0);
        d3.up(t + 10);
      }
    }),
    1,
    'mashing BOOST gives one boost',
  );
  // Tapping BRAKE twice quickly under auto-gas must not boost.
  for (const gapTicks of [1, 2, 3, 5, 8, 12, 18]) {
    const r4 = mk(),
      d4 = new TouchDriver(S({}));
    drive(r4, d4, 200);
    const n = drive(r4, d4, 120, (t) => {
      if (t === 0) d4.down(1, 'brake', 0);
      if (t === 3) d4.up(1);
      if (t === 3 + gapTicks) d4.down(2, 'brake', 0);
      if (t === 6 + gapTicks) d4.up(2);
    });
    assert.equal(n, 0, 'double-tapping BRAKE never boosts (gap ' + gapTicks + ' ticks)');
  }
  // Brake mashing for ten seconds: no boost.
  {
    const r5 = mk(),
      d5 = new TouchDriver(S({}));
    drive(r5, d5, 200);
    assert.equal(
      drive(r5, d5, 600, (t) => {
        if (t % 6 === 0) d5.down(1, 'brake', 0);
        if (t % 6 === 2) d5.up(1);
      }),
      0,
      'mashing BRAKE never boosts',
    );
  }
  // Pedal mode: double-tap GAS still works as before, and BOOST works too.
  {
    const r6 = mk(),
      d6 = new TouchDriver(S({ autoGas: false }));
    drive(r6, d6, 120, (t) => {
      if (t === 0) d6.down(1, 'gas', 0);
    });
    const n = drive(r6, d6, 30, (t) => {
      if (t === 0) d6.up(1);
      if (t === 4) d6.down(2, 'gas', 0);
      if (t === 8) d6.up(2);
      if (t === 12) d6.down(3, 'gas', 0);
    });
    assert.equal(n, 1, 'pedal mode: double-tap GAS boosts as before');
    const r7 = mk(),
      d7 = new TouchDriver(S({ autoGas: false }));
    drive(r7, d7, 120, (t) => {
      if (t === 0) d7.down(1, 'gas', 0);
    });
    assert.equal(
      drive(r7, d7, 30, (t) => {
        if (t === 0) {
          d7.down(2, 'boost', 0);
          d7.up(2);
        }
      }),
      1,
      'pedal mode: one BOOST tap gives one boost',
    );
  }
  // BOOST at GO (right after the first throttle press) still gives exactly one.
  {
    const r8 = mk(),
      d8 = new TouchDriver(S({}));
    assert.equal(
      drive(r8, d8, 40, (t) => {
        if (t === 2) {
          d8.down(1, 'boost', 0);
          d8.up(1);
        }
      }),
      1,
      'BOOST right at GO: one boost',
    );
  }
  // The pulse is a real double tap inside the sim's window.
  const edges = [];
  for (let i = 1; i < BOOST_PULSE.length; i++) if (BOOST_PULSE[i] && !BOOST_PULSE[i - 1]) edges.push(i);
  assert.equal(edges.length, 2, 'the pulse presses twice');
  assert.ok((edges[1] - edges[0]) / 60 < DOUBLE_TAP_WINDOW, 'inside the window');
  assert.ok(AUTO_GAS_GUARD_TICKS / 60 > DOUBLE_TAP_WINDOW, 'auto-gas guard is longer than the window');
  log('PASS boost against the sim');
}
// ------------------------------------------------ settings
{
  assert.deepEqual(
    parseTouchSettings(JSON.parse(JSON.stringify(defaultTouchSettings()))),
    defaultTouchSettings(),
    'defaults round-trip',
  );
  const d = defaultTouchSettings();
  assert.equal(d.steer, 'slider');
  assert.equal(d.autoGas, true, 'auto-gas is the default');
  assert.equal(d.leftHanded, false);
  assert.equal(d.size, 'm');
  for (const junk of [
    null,
    undefined,
    1,
    'x',
    [],
    { steer: 'wheel', autoGas: 'yes', size: 'xl', leftHanded: 1, haptics: null },
  ])
    assert.deepEqual(parseTouchSettings(junk), defaultTouchSettings(), 'junk: ' + JSON.stringify(junk));
  assert.deepEqual(parseTouchSettings({ steer: 'tilt', autoGas: false, leftHanded: true, size: 'l', haptics: false }), {
    steer: 'tilt',
    autoGas: false,
    leftHanded: true,
    size: 'l',
    haptics: false,
  });
  log('PASS settings');
}
// ------------------------------------------------ layout
{
  const sizes = [
    [667, 375],
    [852, 393],
    [915, 412],
    [1024, 768],
    [768, 1024],
    [1180, 820],
    [820, 1180],
  ];
  const insets = { t: 0, r: 47, b: 21, l: 47 };
  for (const [w, h] of sizes)
    for (const steer of ['slider', 'arrows', 'tilt'])
      for (const autoGas of [true, false])
        for (const size of ['s', 'm', 'l'])
          for (const leftHanded of [false, true]) {
            const v = { w, h, insets },
              s = S({ steer, autoGas, size, leftHanded });
            const L = computeLayout(v, s, null);
            const ids = visibleButtons(s);
            assert.deepEqual(Object.keys(L).sort(), [...ids].sort(), 'only the visible buttons');
            for (const id of ids) {
              const r = L[id];
              assert.ok(inside(r, safeArea(v)), `${id} inside the safe area at ${w}x${h} ${JSON.stringify(s)}`);
              assert.ok(r.w >= MIN_BUTTON && r.h >= MIN_BUTTON, `${id} at least ${MIN_BUTTON}px`);
              for (const o of ids)
                if (o !== id) assert.ok(!overlaps(r, L[o]), `${id} and ${o} do not overlap at ${w}x${h}`);
            }
            if (leftHanded) {
              const R = computeLayout(v, { ...s, leftHanded: false }, null);
              for (const id of ids) {
                const m = id === 'left' ? 'right' : id === 'right' ? 'left' : id;
                assert.ok(near(L[id].x, w - R[m].x - R[m].w, 1e-6), 'left-handed mirrors ' + id);
              }
            }
            if (steer === 'arrows') assert.ok(L.left.x < L.right.x, 'the ◀ arrow is always the left one');
          }
  // buttons under the thumbs (lower third) and lifted off the bottom edge.
  for (const [w, h] of [
    [390, 844],
    [393, 852],
    [430, 932],
    [360, 780],
    [320, 568],
    [390, 690],
    [412, 915],
  ])
    for (const steer of ['slider', 'arrows', 'tilt'])
      for (const autoGas of [true, false])
        for (const size of ['s', 'm', 'l'])
          for (const leftHanded of [false, true]) {
            const v = { w, h, insets: { t: 47, r: 0, b: 34, l: 0 } },
              s = S({ steer, autoGas, size, leftHanded });
            assert.ok(isUprightPhone(v));
            const L = computeLayout(v, s, null),
              ids = visibleButtons(s),
              area = safeArea(v);
            for (const id of ids) {
              const r = L[id];
              assert.ok(inside(r, area), `upright ${id} inside the safe area at ${w}x${h} ${JSON.stringify(s)}`);
              assert.ok(r.w >= MIN_BUTTON && r.h >= MIN_BUTTON, `upright ${id} at least ${MIN_BUTTON}px`);
              assert.ok(r.y >= area.y + area.h * 0.6, `upright ${id} in the lower part of the screen at ${w}x${h}`);
              assert.ok(r.y + r.h <= area.y + area.h - uprightLift(v), `upright ${id} lifted off the bottom edge`);
              for (const o of ids)
                if (o !== id)
                  assert.ok(
                    !overlaps(r, L[o]),
                    `upright ${id} and ${o} do not overlap at ${w}x${h} ${JSON.stringify(s)}`,
                  );
            }
            // With the slider, the steering thumb keeps a clear strip on its own side at the bottom.
            if (steer !== 'arrows') {
              const rest = { x: leftHanded ? w * 0.5 + 1 : 0, y: L.drift.y, w: w * 0.5 - 1, h: L.drift.h };
              for (const id of ids)
                assert.ok(
                  !overlaps(L[id], rest),
                  `upright ${id} leaves the steering thumb its half of the bottom row at ${w}x${h} ${JSON.stringify(s)}`,
                );
            }
            if (steer === 'arrows') assert.ok(L.left.x < L.right.x, 'upright: the ◀ arrow is always the left one');
          }
  assert.equal(uprightLift({ w: 852, h: 393, insets: { t: 0, r: 0, b: 0, l: 0 } }), 0, 'no lift sideways');
  assert.equal(uprightLift({ w: 768, h: 1024, insets: { t: 0, r: 0, b: 0, l: 0 } }), 0, 'no lift on a tablet');
  assert.ok(
    !isUprightPhone({ w: 852, h: 393 }) && !isUprightPhone({ w: 768, h: 1024 }) && isUprightPhone({ w: 393, h: 852 }),
  );
  assert.ok(isPhoneSize(393, 852) && !isPhoneSize(768, 1024));
  assert.ok(baseSize({ w: 1180, h: 820 }, 'm') > baseSize({ w: 852, h: 393 }, 'm'), 'tablets get bigger buttons');
  assert.ok(baseSize({ w: 667, h: 375 }, 's') >= MIN_BUTTON, 'small preset still at least the minimum');
  assert.ok(!visibleButtons(S({})).includes('gas'), 'no GAS pedal with auto-gas');
  assert.ok(visibleButtons(S({ autoGas: false })).includes('gas'), 'GAS pedal when auto-gas is off');
  // Free layout: fractions survive another screen size; overlaps fall back to the standard spot.
  const v = { w: 852, h: 393, insets: { t: 0, r: 0, b: 0, l: 0 } },
    s = S({});
  const f = parseFreeLayout({
    drift: { x: 0.1, y: 0.9, scale: 1.2 },
    brake: { x: 0.9, y: 0.9, scale: 1 },
    junk: { x: 1, y: 1 },
    boost: { x: 'a', y: 1 },
  });
  assert.deepEqual(Object.keys(f).sort(), ['brake', 'drift'], 'junk dropped');
  const L = computeLayout(v, s, f);
  assert.ok(L.drift.x < 100, 'drift moved to the left');
  for (const a of Object.keys(L))
    for (const b of Object.keys(L))
      if (a !== b) assert.ok(!overlaps(L[a], L[b]), 'no overlaps with a free layout: ' + a + '/' + b);
  const big = { w: 1180, h: 820, insets: { t: 0, r: 0, b: 0, l: 0 } },
    Lb = computeLayout(big, s, f);
  assert.ok(
    near((Lb.drift.x + Lb.drift.w / 2) / 1180, (L.drift.x + L.drift.w / 2) / 852, 0.06),
    'fractions survive a bigger screen',
  );
  // A free button over a keep-out area (the item slot) goes back to its standard place.
  const slot = { x: 0, y: 300, w: 120, h: 93 };
  const Lk = computeLayout(v, s, f, [slot]);
  assert.ok(!overlaps(Lk.drift, slot), 'never covers the item slot');
  // Overlapping free buttons: the later one falls back.
  const g = parseFreeLayout({ drift: { x: 0.5, y: 0.5, scale: 1 }, brake: { x: 0.5, y: 0.5, scale: 1 } });
  const Lg = computeLayout(v, s, g);
  assert.ok(!overlaps(Lg.drift, Lg.brake), 'two free buttons on one spot do not overlap');
  assert.equal(parseFreeLayout(null), null);
  assert.equal(parseFreeLayout({}), null);
  assert.equal(parseFreeLayout([1]), null);
  const sc = parseFreeLayout({ drift: { x: 5, y: -5, scale: 99 } });
  assert.deepEqual(sc.drift, { x: 1, y: 0, scale: 1.6 }, 'clamped');
  // toFree and freeRect are inverses (inside the area).
  const r = freeRect('brake', { x: 0.3, y: 0.6, scale: 1.1 }, v, s),
    back = toFree(r, v, 1.1);
  assert.ok(near(back.x, 0.3, 1e-6) && near(back.y, 0.6, 1e-6), 'toFree inverts freeRect');
  // canPlace: inside, no overlaps, clear of keep-out areas.
  const others = computeLayout(v, s, null);
  assert.equal(canPlace('brake', { x: -5, y: 10, w: 64, h: 64 }, others, [], v), false, 'off screen refused');
  assert.equal(canPlace('brake', others.drift, others, [], v), false, 'on top of another button refused');
  assert.equal(canPlace('brake', { x: 300, y: 200, w: 64, h: 64 }, others, [], v), true, 'open space allowed');
  assert.equal(
    canPlace('brake', { x: 300, y: 200, w: 64, h: 64 }, others, [{ x: 310, y: 210, w: 10, h: 10 }], v),
    false,
    'keep-out refused',
  );
  assert.deepEqual(mirrorFree({ drift: { x: 0.2, y: 0.5, scale: 1 } }), { drift: { x: 0.8, y: 0.5, scale: 1 } });
  // The editor: what is on screen is what comes back, right-handed or left-handed.
  for (const leftHanded of [false, true]) {
    const s2 = S({ steer: 'arrows', leftHanded }),
      vv = { w: 852, h: 393, insets: { t: 0, r: 30, b: 20, l: 30 } };
    const shown = computeLayout(vv, s2, null);
    shown.drift = { ...shown.drift, x: 200, y: 150 };
    const saved = editedLayout(shown, { drift: 1 }, vv, s2, { gas: { x: 0.5, y: 0.5, scale: 1 } });
    assert.ok(saved.gas, 'buttons not on screen keep their saved place');
    const again = computeLayout(vv, s2, saved);
    for (const id of visibleButtons(s2))
      assert.ok(
        near(again[id].x, shown[id].x, 1) && near(again[id].y, shown[id].y, 1),
        `editor round trip (${leftHanded ? 'left' : 'right'}-handed): ${id}`,
      );
  }
  // Resized buttons keep their size; never under the minimum.
  assert.ok(buttonDims('drift', { w: 852, h: 393 }, 'm', 1.5).w > buttonDims('drift', { w: 852, h: 393 }, 'm', 1).w);
  assert.ok(
    buttonDims('brake', { w: 667, h: 375 }, 's', 0.75).h >= MIN_BUTTON,
    'scaled down still at least the minimum',
  );
  log('PASS layout');
}
// ------------------------------------------------ haptics
{
  const sent = [];
  const b = new Buzzer((p) => {
    sent.push(p);
    return true;
  });
  assert.deepEqual(b.buzz('boost', 0), BUZZ.boost);
  assert.equal(b.buzz('wall', 10), null, 'too soon after the last buzz');
  assert.deepEqual(b.buzz('hit', 20), BUZZ.hit, 'a hit always comes through');
  b.enabled = false;
  assert.equal(b.buzz('go', 1000), null, 'switched off: nothing');
  assert.equal(new Buzzer(null).buzz('go', 0), null, 'no vibration (iPhone): nothing, no error');
  assert.equal(
    new Buzzer(() => {
      throw new Error('x');
    }).buzz('go', 0),
    null,
    'a throwing vibrate is swallowed',
  );
  assert.equal(sent.length, 2);
  assert.equal(DRIFT_TIERS[0], DRIFT_BOOST_THRESHOLD, 'first buzz when a drift boost is ready');
  assert.deepEqual([0, 0.5, 0.6, 1.5, 2.3, 9].map(driftTier), [0, 0, 1, 2, 3, 3]);
  log('PASS haptics');
}
console.log(
  'PASS: touch controls (slider, tilt, arrows, auto-gas + BRAKE, one tap one boost against the sim, release, settings, layout sideways and upright, haptics)',
);
