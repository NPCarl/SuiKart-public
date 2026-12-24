// Tests for player control mapping (src/input/bindings.ts): defaults, parsing hostile storage, and the
// fairness rules that keep a custom mapping from doing anything a keyboard cannot.
// Run: node --experimental-strip-types scripts/test-controls.mjs [--verbose]
import assert from 'node:assert/strict';
import {
  ACTIONS,
  ControlReader,
  DEFAULT_TUNING,
  TUNING_LIMITS,
  assign,
  axisLevel,
  defaultControls,
  defaultPad,
  defaultStandardPad,
  parseControls,
  padModel,
  shapeSteer,
  sourceLabel,
  bindingText,
  keyLabel,
} from '../src/input/bindings.ts';
import { PadCapture } from '../src/input/gamepad.ts';
import { sanitizeInputs } from '../shared/sim/inputs.ts';

const verbose = process.argv.includes('--verbose');
const log = (...a) => {
  if (verbose) console.log(...a);
};
const noTouch = { left: false, right: false, throttle: false, brake: false, drift: false, item: false };
const pad = (axes = [0, 0, 0, 0], buttons = new Array(17).fill(0), model = '045e:028e', standard = true) => ({
  id: 'Xbox (STANDARD GAMEPAD Vendor: 045e Product: 028e)',
  model,
  standard,
  axes,
  buttons,
});
const withPad = (p, cfg = defaultControls()) => {
  cfg.pads[p.model] = defaultPad(p.standard, 'Test');
  return cfg;
};

// ------------------------------------------------ defaults
{
  const c = parseControls(JSON.parse(JSON.stringify(defaultControls())));
  assert.deepEqual(c, defaultControls(), 'defaults survive a save and load');
  const r = new ControlReader().read(c, new Set(['KeyW', 'KeyD', 'Space']), null, noTouch);
  assert.deepEqual(
    r.inputs,
    { steer: 1, throttle: true, brake: false, drift: true, item: false },
    'keyboard defaults: W gas, D right, Space drift',
  );
  const s = new ControlReader().read(c, new Set(['ArrowLeft', 'ShiftRight']), null, noTouch);
  assert.equal(s.inputs.steer, -1);
  assert.equal(s.inputs.item, true, 'either Shift uses the item, as before');
  const both = new ControlReader().read(c, new Set(['KeyA', 'KeyD']), null, noTouch);
  assert.equal(both.inputs.steer, 0, 'left and right together cancel, as before');
  const t = new ControlReader().read(c, new Set(), null, { ...noTouch, right: true, throttle: true, item: true });
  assert.deepEqual(
    t.inputs,
    { steer: 1, throttle: true, brake: false, drift: false, item: true },
    'touch buttons still drive',
  );
  const cfg = withPad(pad());
  const rr = new ControlReader().read(
    cfg,
    new Set(),
    pad([-1, 0, 0, 0], Object.assign(new Array(17).fill(0), { 7: 1, 5: 1 })),
    noTouch,
  );
  assert.equal(rr.inputs.steer, -1);
  assert.equal(rr.inputs.throttle, true);
  assert.equal(rr.inputs.drift, true);
  assert.deepEqual(
    defaultPad(false, 'X').bindings.gas,
    [],
    'a non-standard controller starts unmapped (the wizard maps it)',
  );
  log('PASS defaults');
}
// ------------------------------------------------ hostile storage
{
  const junk = [
    null,
    undefined,
    42,
    'x',
    [],
    { keyboard: 'x' },
    { keyboard: { gas: [{ k: 'key', code: '<img src=x>' }] } },
    { pads: { a: { tuning: { deadzone: NaN, fullLockAt: 9e9, curve: -4, trigger: 'x' } } } },
  ];
  for (const j of junk) {
    const c = parseControls(j);
    assert.ok(c.keyboard && c.pads, 'never throws: ' + JSON.stringify(j));
  }
  const c = parseControls({
    pads: {
      a: {
        tuning: { deadzone: NaN, fullLockAt: 9e9, curve: -4, trigger: 'x' },
        bindings: {
          gas: [
            { k: 'btn', i: -1 },
            { k: 'btn', i: 1.5 },
            { k: 'axis', i: 0, dir: 2 },
          ],
        },
      },
    },
  });
  const t = c.pads.a.tuning;
  assert.equal(t.deadzone, DEFAULT_TUNING.deadzone);
  assert.equal(t.fullLockAt, TUNING_LIMITS.fullLockAt[1]);
  assert.equal(t.curve, 0);
  assert.equal(t.trigger, DEFAULT_TUNING.trigger);
  assert.deepEqual(c.pads.a.bindings.gas, [], 'bad sources dropped');
  const k = parseControls({
    keyboard: {
      gas: [
        { k: 'key', code: '<img src=x>' },
        { k: 'key', code: 'Escape' },
        { k: 'key', code: 'KeyM' },
      ],
    },
  });
  assert.deepEqual(k.keyboard.gas, [], 'markup and the reserved keys (Esc, M) are refused');
  const many = {};
  for (let i = 0; i < 40; i++) many['m' + i] = {};
  assert.ok(Object.keys(parseControls({ pads: many }).pads).length <= 12, 'controller list is capped');
  // Rule 2: no toggle, turbo, autofire or macro field survives.
  const extra = parseControls({
    keyboard: { gas: [{ k: 'key', code: 'KeyW', toggle: true, turbo: 5 }] },
    pads: { a: { autofire: true, macro: ['KeyW'], bindings: { drift: [{ k: 'btn', i: 2, toggle: true }] } } },
  });
  assert.deepEqual(extra.keyboard.gas, [{ k: 'key', code: 'KeyW' }]);
  assert.deepEqual(extra.pads.a.bindings.drift, [{ k: 'btn', i: 2 }]);
  assert.equal('autofire' in extra.pads.a, false);
  assert.equal('macro' in extra.pads.a, false);
  log('PASS hostile storage');
}
// ------------------------------------------------ rule 1: one input, one action
{
  const c = parseControls({
    keyboard: {
      gas: [{ k: 'key', code: 'KeyW' }],
      drift: [
        { k: 'key', code: 'KeyW' },
        { k: 'key', code: 'Space' },
      ],
    },
  });
  assert.deepEqual(c.keyboard.drift, [{ k: 'key', code: 'Space' }], 'a key already on gas cannot also drift');
  const p = parseControls({
    pads: {
      a: {
        bindings: {
          gas: [{ k: 'btn', i: 0 }],
          drift: [{ k: 'btn', i: 0 }],
          left: [{ k: 'axis', i: 0, dir: -1 }],
          right: [
            { k: 'axis', i: 0, dir: 1 },
            { k: 'axis', i: 0, dir: -1 },
          ],
        },
      },
    },
  });
  assert.deepEqual(p.pads.a.bindings.drift, []);
  assert.deepEqual(
    p.pads.a.bindings.right,
    [{ k: 'axis', i: 0, dir: 1, rest: 0 }],
    'the two directions of one stick are two inputs, but each only once',
  );
  const b = defaultStandardPad();
  const from = assign(b, 'drift', { k: 'btn', i: 7 });
  assert.equal(from, 'gas', 'mapping RT to drift takes it off gas');
  assert.ok(!b.gas.some((s) => s.k === 'btn' && s.i === 7));
  for (const a of ACTIONS)
    for (const a2 of ACTIONS)
      if (a !== a2)
        for (const s of b[a])
          assert.ok(!b[a2].some((t) => JSON.stringify(t) === JSON.stringify(s)), 'no input on two actions');
  log('PASS rule 1');
}
// ------------------------------------------------ rule 2: held only, no time
{
  const cfg = withPad(pad());
  const r = new ControlReader();
  const held = pad([0, 0, 0, 0], Object.assign(new Array(17).fill(0), { 7: 1 }));
  for (let i = 0; i < 500; i++)
    assert.equal(
      r.read(cfg, new Set(), held, noTouch).inputs.throttle,
      true,
      'held gas stays held: no autofire pulses',
    );
  const free = pad();
  for (let i = 0; i < 50; i++)
    assert.equal(
      r.read(cfg, new Set(), free, noTouch).inputs.throttle,
      false,
      'released gas stays released: no toggle',
    );
  log('PASS rule 2');
}
// ------------------------------------------------ rule 3: never past full lock
{
  const values = [-5, -1.0001, -1, -0.999, -0.5, -0.2, 0, 0.2, 0.5, 0.999, 1, 1.0001, 5, NaN, Infinity, -Infinity];
  let worst = 0;
  for (const dz of [0.05, 0.15, 0.4])
    for (const fl of [0.7, 0.85, 1])
      for (const cv of [0, 0.5, 1]) {
        const cfg = withPad(pad());
        cfg.pads[pad().model].tuning = { deadzone: dz, fullLockAt: fl, curve: cv, trigger: 0.35 };
        for (const v of values) {
          const st = new ControlReader().read(cfg, new Set(), pad([v, 0, 0, 0]), noTouch).inputs.steer;
          assert.ok(Number.isFinite(st) && Math.abs(st) <= 1, 'steer in range for ' + v);
          worst = Math.max(worst, Math.abs(st));
          assert.deepEqual(
            sanitizeInputs(new ControlReader().read(cfg, new Set(), pad([v, 0, 0, 0]), noTouch).inputs).steer,
            st,
            'the sim accepts it unchanged',
          );
        }
        for (let x = 0; x <= 1; x += 0.01)
          assert.ok(
            shapeSteer(x, { deadzone: dz, fullLockAt: fl, curve: cv, trigger: 0.35 }) <=
              Math.min(1, x / Math.max(0.01, fl - dz) + 1e-9),
            'shaped stick never leads a linear one',
          );
      }
  assert.equal(worst, 1, 'a full push still reaches full lock');
  // Stick, D-pad, key and touch all at once cannot add up past one lock.
  const cfg = withPad(pad());
  const all = new ControlReader().read(
    cfg,
    new Set(['KeyD', 'ArrowRight']),
    pad([1, 0, 0, 0], Object.assign(new Array(17).fill(0), { 15: 1 })),
    { ...noTouch, right: true },
  );
  assert.equal(all.inputs.steer, 1, 'every right input at once is still exactly full lock');
  assert.equal(axisLevel(-1, { dir: 1, rest: -1 }), 0);
  assert.equal(axisLevel(1, { dir: 1, rest: -1 }), 1);
  assert.equal(axisLevel(0, { dir: 1, rest: -1 }), 0.5, 'a trigger resting at -1 reads half at 0');
  log('PASS rule 3');
}
// ------------------------------------------------ rule 4: no trigger chatter
{
  const cfg = withPad(pad());
  const r = new ControlReader();
  let flips = 0,
    last = false;
  for (let i = 0; i < 600; i++) {
    const v = 0.35 + (i % 2 ? 0.04 : -0.04) + Math.sin(i * 0.37) * 0.03; // a trigger shaking around the press point
    const on = r.read(cfg, new Set(), pad([0, 0, 0, 0], Object.assign(new Array(17).fill(0), { 7: v })), noTouch).inputs
      .throttle;
    if (on !== last) flips++;
    last = on;
  }
  assert.ok(flips <= 1, 'a trigger hovering at the press point presses at most once (' + flips + ')');
  const r2 = new ControlReader();
  const seq = [0, 0.4, 0.25, 0.4, 0.1, 0.4];
  const out = seq.map(
    (v) =>
      r2.read(cfg, new Set(), pad([0, 0, 0, 0], Object.assign(new Array(17).fill(0), { 7: v })), noTouch).inputs
        .throttle,
  );
  assert.deepEqual(out, [false, true, true, true, false, true], 'press at 0.35, release only under 0.20');
  log('PASS rule 4');
}
// ------------------------------------------------ capture
{
  const held = pad([0, 0, 0, 0], Object.assign(new Array(17).fill(0), { 3: 1 }));
  const cap = new PadCapture(held, [0, 0, 0, 0]);
  assert.equal(cap.check(held), null, 'a button already held when capture starts is ignored');
  assert.equal(cap.check(pad([0, 0, 0, 0], Object.assign(new Array(17).fill(0), { 3: 0 }))), null);
  assert.deepEqual(
    cap.check(pad([0, 0, 0, 0], Object.assign(new Array(17).fill(0), { 3: 1 }))),
    { k: 'btn', i: 3 },
    'pressed again: captured',
  );
  const trig = new PadCapture(pad([0, 0, -1, 0]), [0, 0, -1, 0]);
  assert.equal(trig.check(pad([0, 0.3, -1, 0])), null, 'small stick wobble is ignored');
  assert.deepEqual(
    trig.check(pad([0, 0, 0.2, 0])),
    { k: 'axis', i: 2, dir: 1, rest: -1 },
    'a trigger axis resting at -1 is captured with its rest',
  );
  log('PASS capture');
}
// ------------------------------------------------ names
{
  assert.equal(padModel('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), '054c:09cc');
  assert.equal(padModel('54c-9cc-Wireless Controller'), '054c:09cc', 'Firefox ids match Chrome ids for the same model');
  assert.ok(padModel('Some Wheel').startsWith('id:'));
  assert.equal(sourceLabel({ k: 'btn', i: 7 }, true), 'RT');
  assert.equal(sourceLabel({ k: 'btn', i: 7 }, false), 'Button 8');
  assert.equal(sourceLabel({ k: 'axis', i: 0, dir: -1, rest: 0 }, true), 'Left stick ←');
  assert.equal(keyLabel('KeyW'), 'W');
  assert.equal(bindingText([]), 'not set');
  log('PASS names');
}
console.log(
  'PASS: controls (defaults, hostile storage, one input one action, held-only, never past full lock, no trigger chatter, capture, names)',
);
