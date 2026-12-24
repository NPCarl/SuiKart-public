// The sim's math must give the same bits on every JavaScript engine (shared/sim/exactMath.ts).
//   1. Nothing under shared/sim may call an engine-dependent Math function or use **.
//   2. exactMath's results over a fixed set of inputs hash to the recorded fingerprint.
//   3. The results agree with this engine's own Math functions to a few units in the last place,
//      and the special cases (signed zero, infinities, NaN) follow the standard.
// `--print` prints the fingerprint (after a deliberate change to exactMath.ts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Exact from '../shared/sim/exactMath.ts';
import { exactMathFingerprint, EXACT_MATH_FINGERPRINT } from '../shared/sim/exactMathFingerprint.ts';

if (process.argv.includes('--print')) {
  console.log(exactMathFingerprint());
  process.exit(0);
}

// ---- 1. source scan --------------------------------------------------------
const simDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'sim');
const FORBIDDEN =
  /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log2|log10|log1p|pow|hypot|cbrt|random)\b/;
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ts')) files.push(p);
  }
})(simDir);
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
const bad = [];
for (const f of files) {
  if (f.endsWith('exactMath.ts')) continue;
  stripComments(fs.readFileSync(f, 'utf8'))
    .split('\n')
    .forEach((line, i) => {
      const m = FORBIDDEN.exec(line);
      if (m) bad.push(`${path.relative(simDir, f)}:${i + 1} uses ${m[0]} (use Exact.${m[1]} from exactMath.ts)`);
      if (line.includes('**')) bad.push(`${path.relative(simDir, f)}:${i + 1} uses ** (multiply instead)`);
    });
}
assert.equal(bad.length, 0, 'engine-dependent math in the sim:\n  ' + bad.join('\n  '));
// exactMath.ts itself may only use the exact operations.
const own = stripComments(fs.readFileSync(path.join(simDir, 'exactMath.ts'), 'utf8'));
const used = [...new Set([...own.matchAll(/\bMath\.([a-zA-Z0-9]+)/g)].map((m) => m[1]))].sort();
assert.deepEqual(
  used.filter((n) => !['abs', 'round', 'sqrt'].includes(n)),
  [],
  'exactMath.ts may only use Math.abs, Math.round and Math.sqrt',
);
assert.ok(!own.includes('**'), 'exactMath.ts must not use **');
console.log(`PASS: no engine-dependent math in shared/sim (${files.length} files)`);

// ---- 2. fingerprint --------------------------------------------------------
const fp = exactMathFingerprint();
assert.equal(
  fp,
  EXACT_MATH_FINGERPRINT,
  `exact math fingerprint changed on ${process.version}.\n  If exactMath.ts was changed on purpose, update EXACT_MATH_FINGERPRINT; otherwise this engine computes differently.`,
);
console.log('PASS: exact math fingerprint matches on ' + process.version);

// ---- 3. accuracy and special cases ----------------------------------------
const view = new DataView(new ArrayBuffer(8));
const ord = (x) => {
  view.setFloat64(0, x);
  const b = view.getBigInt64(0);
  return b < 0n ? -(b & 0x7fffffffffffffffn) : b;
};
const ulps = (a, b) => {
  if (Object.is(a, b)) return 0;
  if (a !== a || b !== b) return Infinity;
  const d = ord(a) - ord(b);
  return Number(d < 0n ? -d : d);
};
let seed = 99;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const r = (lo, hi) => lo + (hi - lo) * rnd();
const worst = {};
function near(name, mine, theirs, gen, limit) {
  let max = 0;
  for (let i = 0; i < 60000; i++) {
    const a = gen();
    const u = ulps(mine(...a), theirs(...a));
    if (u > max) max = u;
    assert.ok(u <= limit, `${name}(${a.join(', ')}) is ${u} units in the last place from Math.${name}`);
  }
  worst[name] = Math.max(worst[name] ?? 0, max);
}
near('sin', Exact.sin, Math.sin, () => [r(-8, 8)], 4);
near('sin', Exact.sin, Math.sin, () => [r(-3000, 3000)], 4);
near('sin', Exact.sin, Math.sin, () => [r(-1e6, 1e6)], 4);
near('cos', Exact.cos, Math.cos, () => [r(-8, 8)], 4);
near('cos', Exact.cos, Math.cos, () => [r(-3000, 3000)], 4);
near('cos', Exact.cos, Math.cos, () => [r(-1e6, 1e6)], 4);
near('atan2', Exact.atan2, Math.atan2, () => [r(-400, 400), r(-400, 400)], 4);
near('atan2', Exact.atan2, Math.atan2, () => [r(-1e-3, 1e-3), r(-50, 50)], 4);
near('acos', Exact.acos, Math.acos, () => [r(-1, 1)], 6);
near('acos', Exact.acos, Math.acos, () => [1 - rnd() * 1e-6], 6);
near('exp', Exact.exp, Math.exp, () => [r(-30, 30)], 4);
near('exp', Exact.exp, Math.exp, () => [r(-700, 700)], 4);
near('hypot', Exact.hypot, Math.hypot, () => [r(-500, 500), r(-500, 500)], 4);
const same = (a, b, what) => assert.ok(Object.is(a, b), `${what}: got ${a}, standard says ${b}`);
for (const x of [0, -0, Infinity, -Infinity, NaN]) {
  same(Exact.sin(x), Math.sin(x), `sin(${Object.is(x, -0) ? '-0' : x})`);
  same(Exact.cos(x), Math.cos(x), `cos(${x})`);
  same(Exact.exp(x), Math.exp(x), `exp(${x})`);
}
for (const x of [1, -1, 2, -2, NaN]) same(Exact.acos(x), Math.acos(x), `acos(${x})`);
for (const [y, x] of [
  [0, 1],
  [-0, 1],
  [0, -1],
  [-0, -1],
  [0, 0],
  [-0, 0],
  [0, -0],
  [-0, -0],
  [1, 0],
  [-1, 0],
  [1, -0],
  [Infinity, 1],
  [-Infinity, 1],
  [1, Infinity],
  [-1, Infinity],
  [1, -Infinity],
  [-1, -Infinity],
  [Infinity, Infinity],
  [Infinity, -Infinity],
  [-Infinity, Infinity],
  [-Infinity, -Infinity],
  [NaN, 1],
  [1, NaN],
])
  same(Exact.atan2(y, x), Math.atan2(y, x), `atan2(${Object.is(y, -0) ? '-0' : y}, ${Object.is(x, -0) ? '-0' : x})`);
same(Exact.exp(710), Infinity, 'exp(710)');
same(Exact.exp(-746), 0, 'exp(-746)');
same(Exact.hypot(3, 4), 5, 'hypot(3, 4)');
same(Exact.hypot3(2, 3, 6), 7, 'hypot3(2, 3, 6)');
console.log(
  'PASS: within ' +
    Object.entries(worst)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ') +
    ' unit(s) in the last place of this engine; special cases follow the standard',
);
