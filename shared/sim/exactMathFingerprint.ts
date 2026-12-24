// A fingerprint of exactMath.ts: every function is run over a fixed set of inputs and all the result
// bits are hashed. Every JavaScript engine must produce EXACT_MATH_FINGERPRINT. The build checks it in
// Node (scripts/test-exact-math.mjs) and the race Worker reports it from inside Cloudflare's runtime
// (GET /exact-math in the proof build), so a runtime that computed even one bit differently would show.
//
// The inputs and the hash use only integer and exact floating-point operations, and DataView with its
// byte order stated, so the fingerprint itself cannot differ between engines.
import * as Exact from './exactMath.ts';

/** If exactMath.ts is changed on purpose, run `npm run test:exact-math -- --print` and paste the new value. */
export const EXACT_MATH_FINGERPRINT =
  'sin:b81cf5b11d94302f cos:92c9ff4edb78241c atan2:c657245fa9b7fcb2 acos:4c4937c66827ade1 exp:b52204fcb8238c82 hypot:3e7e56687273856c';

const SAMPLES = 20000;

export function exactMathFingerprint(): string {
  let seed = 0x2f6e2b1;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const range = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const view = new DataView(new ArrayBuffer(8));
  let h1 = 0x811c9dc5,
    h2 = 0x9747b28c;
  const add = (v: number) => {
    view.setFloat64(0, v, false);
    const hi = view.getUint32(0, false),
      lo = view.getUint32(4, false);
    h1 = Math.imul(h1 ^ hi, 16777619) >>> 0;
    h1 = Math.imul(h1 ^ lo, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ lo, 0x5bd1e995) >>> 0;
    h2 = (h2 ^ (h2 >>> 13)) >>> 0;
    h2 = Math.imul(h2 ^ hi, 0x5bd1e995) >>> 0;
  };
  const hex = (n: number) => n.toString(16).padStart(8, '0');
  const parts: string[] = [];
  const section = (name: string, run: () => void) => {
    h1 = 0x811c9dc5;
    h2 = 0x9747b28c;
    for (let i = 0; i < SAMPLES; i++) run();
    parts.push(name + ':' + hex(h1) + hex(h2));
  };
  // Ranges cover what the sim uses (headings, track angles, lengths in metres) and well beyond.
  section('sin', () => {
    add(Exact.sin(range(-8, 8)));
    add(Exact.sin(range(-3000, 3000)));
    add(Exact.sin(range(-1e-4, 1e-4)));
  });
  section('cos', () => {
    add(Exact.cos(range(-8, 8)));
    add(Exact.cos(range(-3000, 3000)));
    add(Exact.cos(range(-1e-4, 1e-4)));
  });
  section('atan2', () => {
    add(Exact.atan2(range(-400, 400), range(-400, 400)));
    add(Exact.atan2(range(-1e-3, 1e-3), range(-50, 50)));
    add(Exact.atan2(range(-50, 50), range(-1e-3, 1e-3)));
  });
  section('acos', () => {
    add(Exact.acos(range(-1, 1)));
    add(Exact.acos(1 - rnd() * 1e-6));
  });
  section('exp', () => {
    add(Exact.exp(range(-30, 30)));
    add(Exact.exp(range(-1e-3, 1e-3)));
    add(Exact.exp(range(-700, 700)));
  });
  section('hypot', () => {
    add(Exact.hypot(range(-500, 500), range(-500, 500)));
    add(Exact.hypot3(range(-500, 500), range(-90, 90), range(-500, 500)));
  });
  return parts.join(' ');
}
