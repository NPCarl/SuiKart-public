// Exact math for the simulation.
//
// JavaScript only promises that +, -, *, / and Math.sqrt give the same bits on every engine. Math.sin,
// Math.cos, Math.atan2, Math.exp, Math.acos, Math.hypot and ** are "implementation-approximated": Node,
// Cloudflare's runtime and each browser may return different last digits (measured 2026-11-22: Node 22 and
// Cloudflare disagree on sin, cos, atan2, exp, acos and fractional **). A race that used them could not be
// replayed bit for bit anywhere but the engine it ran in.
//
// So the sim uses these instead. They are built only from +, -, *, /, Math.sqrt, Math.round, Math.abs and
// comparisons, so every engine computes the same bits. The methods and constants are the classic fdlibm
// ones (Sun Microsystems, 1993; the same family V8 and Firefox use), so results stay within about one unit
// in the last place of the true value. No bit tricks, typed arrays or tables depending on byte order.
//
// Rule (checked by scripts/test-exact-math.mjs in the build): nothing under shared/sim may call the
// engine's versions of these functions, or use **.
//
// Every constant is written in its shortest exact form (17 digits or fewer), which every engine parses
// to the same double.

const PI = 3.141592653589793,
  PI_LO = 1.2246467991473532e-16,
  PIO2 = 1.5707963267948966;

// ---- sin / cos -------------------------------------------------------------
const S1 = -0.16666666666666632,
  S2 = 0.00833333333332249,
  S3 = -0.0001984126982985795,
  S4 = 0.0000027557313707070068,
  S5 = -2.5050760253406863e-8,
  S6 = 1.58969099521155e-10;
const C1 = 0.0416666666666666,
  C2 = -0.001388888888887411,
  C3 = 0.00002480158728947673,
  C4 = -2.7557314351390663e-7,
  C5 = 2.087572321298175e-9,
  C6 = -1.1359647557788195e-11;
// pi/2 in three exact pieces plus a tail each, so x - n*pi/2 keeps its precision for |n| up to about a million.
const INVPIO2 = 0.6366197723675814,
  PIO2_1 = 1.5707963267341256,
  PIO2_2 = 6.077100506303966e-11,
  PIO2_2T = 2.0222662487959506e-21,
  PIO2_3 = 2.0222662487111665e-21,
  PIO2_3T = 8.4784276603689e-32;
const TWO_PI = 6.283185307179586;

/** sin(x + y) for |x| <= pi/4, y the tail of x. */
function kSin(x: number, y: number): number {
  const z = x * x,
    w = z * z,
    r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6),
    v = z * x;
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}
/** cos(x + y) for |x| <= pi/4, y the tail of x. */
function kCos(x: number, y: number): number {
  const z = x * x,
    w = z * z,
    r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6)),
    hz = 0.5 * z,
    a = 1 - hz;
  return a + (1 - a - hz + (z * r - x * y));
}
// The reduced argument of the last reduce() call: R0 + R1, |R0| <= pi/4 (plus rounding).
let R0 = 0,
  R1 = 0;
/** Split x into n quarter turns plus a remainder (left in R0, R1). Returns n modulo 4. */
function reduce(x: number): number {
  // Far outside anything the sim produces: fold into one turn, repeatedly
  // until small enough for the split pi/2 below. One fold can leave a large
  // residual for huge |x| (the product rounds at ULP(x)); looping keeps the
  // residual bounded for every finite input.
  while (x > 1e6 || x < -1e6) x -= Math.round(x / TWO_PI) * TWO_PI;
  const fn = Math.round(x * INVPIO2);
  let r = x - fn * PIO2_1;
  let t = r,
    w = fn * PIO2_2;
  r = t - w;
  w = fn * PIO2_2T - (t - r - w);
  t = r;
  w = fn * PIO2_3;
  r = t - w;
  w = fn * PIO2_3T - (t - r - w);
  R0 = r - w;
  R1 = r - R0 - w;
  return ((fn % 4) + 4) % 4;
}
export function sin(x: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  if (x === 0) return x; // keeps the sign of zero
  switch (reduce(x)) {
    case 0:
      return kSin(R0, R1);
    case 1:
      return kCos(R0, R1);
    case 2:
      return -kSin(R0, R1);
    default:
      return -kCos(R0, R1);
  }
}
export function cos(x: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  switch (reduce(x)) {
    case 0:
      return kCos(R0, R1);
    case 1:
      return -kSin(R0, R1);
    case 2:
      return -kCos(R0, R1);
    default:
      return kSin(R0, R1);
  }
}

// ---- atan2 / acos ----------------------------------------------------------
const ATANHI0 = 0.4636476090008061,
  ATANHI1 = 0.7853981633974483,
  ATANHI2 = 0.982793723247329,
  ATANHI3 = 1.5707963267948966;
const ATANLO0 = 2.2698777452961687e-17,
  ATANLO1 = 3.061616997868383e-17,
  ATANLO2 = 1.3903311031230998e-17,
  ATANLO3 = 6.123233995736766e-17;
const AT0 = 0.3333333333333293,
  AT1 = -0.19999999999876483,
  AT2 = 0.14285714272503466,
  AT3 = -0.11111110405462356,
  AT4 = 0.09090887133436507,
  AT5 = -0.0769187620504483,
  AT6 = 0.06661073137387531,
  AT7 = -0.058335701337905735,
  AT8 = 0.049768779946159324,
  AT9 = -0.036531572744216916,
  AT10 = 0.016285820115365782;
const TWO60 = 1152921504606846976,
  TWOM60 = 8.673617379884035e-19;

/** atan(x) for x >= 0. */
function atanPos(x: number): number {
  let hi = 0,
    lo = 0,
    direct = false;
  if (x < 0.4375) direct = true;
  else if (x < 0.6875) {
    hi = ATANHI0;
    lo = ATANLO0;
    x = (2 * x - 1) / (2 + x);
  } else if (x < 1.1875) {
    hi = ATANHI1;
    lo = ATANLO1;
    x = (x - 1) / (x + 1);
  } else if (x < 2.4375) {
    hi = ATANHI2;
    lo = ATANLO2;
    x = (x - 1.5) / (1 + 1.5 * x);
  } else {
    hi = ATANHI3;
    lo = ATANLO3;
    x = -1 / x;
  }
  const z = x * x,
    w = z * z;
  const s1 = z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  return direct ? x - x * (s1 + s2) : hi - (x * (s1 + s2) - lo - x);
}
const negZero = (v: number) => v === 0 && 1 / v < 0;

export function atan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  const xNeg = x < 0 || negZero(x),
    yNeg = y < 0 || negZero(y);
  if (y === 0) return xNeg ? (yNeg ? -PI : PI) : y;
  if (x === 0) return yNeg ? -PIO2 : PIO2;
  const xInf = x === Infinity || x === -Infinity,
    yInf = y === Infinity || y === -Infinity;
  let z: number;
  if (xInf && yInf) z = ATANHI1;
  else if (yInf) return yNeg ? -PIO2 : PIO2;
  else if (xInf) z = 0;
  else {
    const q = Math.abs(y / x);
    z = q > TWO60 ? PIO2 + 0.5 * PI_LO : xNeg && q < TWOM60 ? 0 : atanPos(q);
  }
  if (!xNeg) return yNeg ? -z : z;
  return yNeg ? z - PI_LO - PI : PI - (z - PI_LO);
}
export function acos(x: number): number {
  if (x !== x || x > 1 || x < -1) return NaN;
  return atan2(Math.sqrt((1 - x) * (1 + x)), x);
}

// ---- exp -------------------------------------------------------------------
const LN2HI = 0.6931471803691238,
  LN2LO = 1.9082149292705877e-10,
  INVLN2 = 1.4426950408889634;
const P1 = 0.16666666666666602,
  P2 = -0.0027777777777015593,
  P3 = 0.00006613756321437934,
  P4 = -0.0000016533902205465252,
  P5 = 4.1381367970572385e-8;

/** 2^k for an integer -1022 <= k <= 1023, by exact squaring (every factor is a power of two). */
function pow2(k: number): number {
  let out = 1,
    base = k < 0 ? 0.5 : 2,
    n = k < 0 ? -k : k;
  while (n > 0) {
    if (n % 2 === 1) out *= base;
    n = (n - (n % 2)) / 2;
    if (n > 0) base *= base;
  }
  return out;
}
export function exp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019412) return 0;
  let k = Math.round(INVLN2 * x);
  const hi = x - k * LN2HI,
    lo = k * LN2LO,
    r = hi - lo,
    t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  let y = 1 - (lo - (r * c) / (2 - c) - hi);
  // Scale by 2^k in steps that stay inside the double range.
  while (k > 1023) {
    y *= 8.98846567431158e307;
    k -= 1023;
  }
  while (k < -1022) {
    y *= 2.2250738585072014e-308;
    k += 1022;
  }
  return y * pow2(k);
}

// ---- hypot -----------------------------------------------------------------
/** Length of (x, y). Plain sqrt(x² + y²): fine for the sim's magnitudes, which are nowhere near overflow. */
export function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}
/** Length of (x, y, z). */
export function hypot3(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}
