// Sideways play, the pure part (src/sideways/screenMode.ts): the setting, when a page hosts the turned frame,
// and where the frame goes.   node --experimental-strip-types scripts/test-sideways.mjs
import assert from 'node:assert/strict';
import {
  parseScreenMode,
  defaultScreenMode,
  hostsFrame,
  sidewaysOffered,
  frameBox,
  frameToPage,
} from '../src/sideways/screenMode.ts';

assert.deepEqual(defaultScreenMode(), { sideways: true, turn: 'left' });
for (const junk of [null, undefined, 1, 'x', [], { sideways: 'no' }, { sideways: 0 }, { turn: 'up' }])
  assert.equal(
    parseScreenMode(junk).sideways,
    true,
    'anything but a plain off is the default: ' + JSON.stringify(junk),
  );
assert.deepEqual(
  parseScreenMode({ sideways: false, turn: 'right' }),
  { sideways: false, turn: 'right' },
  'UPRIGHT is remembered',
);
assert.deepEqual(parseScreenMode({ sideways: true, turn: 'right', extra: 1 }), { sideways: true, turn: 'right' });
assert.equal(parseScreenMode({ sideways: true, turn: 'sideways' }).turn, 'left', 'an odd turn falls back to left');

// ---- who hosts the frame
const on = defaultScreenMode(),
  off = { sideways: false, turn: 'left' };
assert.equal(hostsFrame(on, 390, 844, true, false), true, 'a phone page that is upright, with SIDEWAYS on');
assert.equal(hostsFrame(on, 390, 690, true, false), true, 'a wallet browser with its bars');
assert.equal(hostsFrame(off, 390, 844, true, false), false, 'not once the player picked UPRIGHT');
assert.equal(hostsFrame(on, 844, 390, true, false), false, 'a page that already turned needs no frame');
assert.equal(hostsFrame(on, 390, 844, true, true), false, 'never a frame inside the frame');
assert.equal(hostsFrame(on, 390, 844, false, false), false, 'not a narrow desktop window');
assert.equal(hostsFrame(on, 768, 1024, true, false), false, 'not a tablet');
assert.equal(sidewaysOffered(390, 844, true, false), true);
assert.equal(sidewaysOffered(844, 390, true, false), false, 'a page that turns is not offered it');
assert.equal(sidewaysOffered(844, 390, true, true), true, 'inside the frame the way back is always offered');
assert.equal(sidewaysOffered(1280, 720, false, false), false);

// ---- where the frame goes
const NONE = { t: 0, r: 0, b: 0, l: 0 },
  NOTCH = { t: 47, r: 0, b: 34, l: 0 };
for (const [w, h] of [
  [390, 844],
  [393, 852],
  [360, 780],
  [320, 568],
  [390, 690],
  [430, 932],
])
  for (const ins of [NONE, NOTCH])
    for (const turn of ['left', 'right']) {
      const b = frameBox(w, h, ins, turn);
      const W = w - ins.l - ins.r,
        H = h - ins.t - ins.b;
      assert.ok(b.turned, 'an upright page turns the frame');
      assert.equal(b.width, H, 'the game is as wide as the page is tall');
      assert.equal(b.height, W);
      assert.ok(b.width > b.height, 'so the game sees a wide window');
      assert.equal(b.angle, turn === 'left' ? 90 : 270);
      // The frame's four corners land on the four corners of the page's safe area, each exactly once.
      const corners = [
        [0, 0],
        [b.width, 0],
        [b.width, b.height],
        [0, b.height],
      ].map(([x, y]) => frameToPage(x, y, w, h, ins, turn));
      const want = [
        [ins.l, ins.t],
        [ins.l + W, ins.t],
        [ins.l + W, ins.t + H],
        [ins.l, ins.t + H],
      ];
      for (const [x, y] of want)
        assert.equal(
          corners.filter((c) => Math.abs(c.x - x) < 1e-9 && Math.abs(c.y - y) < 1e-9).length,
          1,
          `corner ${x},${y} covered once at ${w}x${h} ${turn}`,
        );
      // Turned left, the top of the picture is the page's right edge; turned right, its left edge.
      const top = frameToPage(b.width / 2, 0, w, h, ins, turn);
      assert.ok(
        turn === 'left' ? Math.abs(top.x - (ins.l + W)) < 1e-9 : Math.abs(top.x - ins.l) < 1e-9,
        'the top of the picture is on the right side of the page for ' + turn,
      );
      // The two turns are each other upside down.
      const other = frameToPage(b.width - 10, b.height - 20, w, h, ins, turn === 'left' ? 'right' : 'left'),
        here = frameToPage(10, 20, w, h, ins, turn);
      assert.ok(Math.abs(other.x - here.x) < 1e-9 && Math.abs(other.y - here.y) < 1e-9, 'flip is a half turn');
      // The CSS says the same thing as the maths (rotate about the frame's own top-left corner, then move).
      const m = /^translate\(([-\d.]+)px,([-\d.]+)px\) rotate\((-?90)deg\)$/.exec(b.transform);
      assert.ok(m, 'transform: ' + b.transform);
      const [tx, ty, deg] = [+m[1], +m[2], +m[3]];
      const css = (fx, fy) => (deg === 90 ? { x: tx - fy, y: ty + fx } : { x: tx + fy, y: ty - fx });
      for (const [fx, fy] of [
        [0, 0],
        [b.width, b.height],
        [37, 91],
      ]) {
        const a = css(fx, fy),
          p = frameToPage(fx, fy, w, h, ins, turn);
        assert.ok(Math.abs(a.x - p.x) < 1e-9 && Math.abs(a.y - p.y) < 1e-9, 'CSS matches the maths');
      }
    }
// If the browser turns after all, the frame is drawn straight and fills the safe area.
{
  const b = frameBox(844, 390, { t: 0, r: 47, b: 21, l: 47 }, 'left');
  assert.deepEqual(b, { width: 750, height: 369, transform: 'translate(47px,0px)', turned: false, angle: 0 });
  assert.deepEqual(frameToPage(10, 20, 844, 390, { t: 0, r: 47, b: 21, l: 47 }, 'right'), { x: 57, y: 20 });
}
console.log('PASS: sideways play (setting, who hosts the frame, where the frame goes for both turns and with a notch)');
