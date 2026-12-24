/**
 * Coral City Circuit — pure track layout data.
 *
 * Three-free, DOM-free, plain math. Written in type-erasable TypeScript so it
 * runs under `node --experimental-strip-types` and can later be wrapped as a
 * shared-sim `TrackDef` without pulling any rendering code along with it.
 *
 * Coordinate system (matches the game): metres, +Y up, ground plane X/Z.
 * Heading = atan2(dx, dz) — the same yaw convention as the kart physics.
 * "Right" is the horizontal vector (tz, -tx) used by the existing tracks;
 * positive `lateral` values lie on that side.
 *
 * Everything gameplay-relevant (road, walls, hazards, boosts, grid,
 * checkpoints) is derived from this module. Meshes never define collision.
 */
import { gridPads } from '../grid.ts';
import * as Exact from '../exactMath.ts';
// Layout targets and the racing line are at BASE_PACE (the AI scales racing lines to the race's pace).
import { BASE_PACE as SPEED_SCALE } from '../kartStats.ts';

// ---------------------------------------------------------------------------
// Authored data
// ---------------------------------------------------------------------------

export const CORAL_CITY_ID = 'coral-city-circuit';
export const CORAL_CITY_NAME = 'Coral City Circuit';
export const BASE_ROAD_WIDTH = 20;
export const MIN_ROAD_WIDTH = 14;
/** Road width through the Pearl Roundabout (statue island in the middle). */
export const ROUNDABOUT_WIDTH = 34;
export const MAX_ROAD_WIDTH = 34; // the roundabout; elsewhere <= 24
/** Barrier face sits this far beyond the road edge (curb + run-off). */
export const BARRIER_OFFSET = 2.2;
/** Seafloor level of the city districts. */
export const CITY_FLOOR_Y = 0;
/** Floor of the glowing abyss crossed by the Glass Causeway. */
export const ABYSS_FLOOR_Y = -42;

/** Closed route, X/Z control points (centripetal Catmull-Rom). */
export const CONTROL_POINTS: ReadonlyArray<readonly [number, number]> = [
  [-192, -44], // 0  Pearl Plaza west (final-turn exit)
  [-36, -44], // 1  start/finish under the city gate
  [120, -44], // 2  plaza straight
  [215, -44], // 3  Roundabout entry
  [240.5, -29.5], // 4  Pearl Roundabout: statue island (~45 m quarter turn)
  [255.0, -4.0], // 5  Roundabout exit
  [255.0, 60], // 6  Sunlit Boulevard
  [300, 130], // 7  S-bend (14 m pinch)
  [306, 210], // 8
  [268, 280], // 9  S-bend (14 m pinch)
  [276, 350], // 10
  [330, 410], // 11 S-bend (14 m pinch) into the reef
  [354, 496], // 12  Cathedral Reef portal
  [288, 562], // 13  inside the reef nave
  [192, 574], // 14 nave exit
  [120, 520], // 15 Shell Market
  [48, 490], // 16 Shell Market
  [-48, 520], // 17 Shell Market chicane
  [-132, 556], // 18 Shell Market
  [-228, 532], // 19 Kelp ramp foot
  [-312, 472], // 20 ramp
  [-400, 448], // 21 causeway abutment: tight bend onto the causeway
  [-425, 368], // 22 Glass Causeway S-curve
  [-492, 256], // 23 glass tube
  [-492, 124], // 24 glass tube
  [-474, 4], // 25 causeway end / descent
  [-420, -98], // 26 Tidal Gardens
  [-336, -134], // 27 final sweeper
];

export type SectionKind =
  'plaza' | 'plaza-turn' | 'boulevard' | 'reef-tunnel' | 'market' | 'ramp' | 'causeway' | 'glass-tube' | 'gardens';

export type SectionDef = {
  readonly id: string;
  readonly title: string;
  readonly kind: SectionKind;
  readonly district: 'pearl-plaza' | 'cathedral-market' | 'glass-causeway';
  /** Control-point parameter (index + fraction) bounds; resolved to metres. */
  readonly fromCp: number;
  readonly toCp: number;
};

export const SECTION_DEFS: readonly SectionDef[] = [
  { id: 'pearl-plaza', title: 'Pearl Plaza', kind: 'plaza', district: 'pearl-plaza', fromCp: 0.2, toCp: 3.0 },
  { id: 'pearl-rotunda', title: 'Pearl Rotunda', kind: 'plaza-turn', district: 'pearl-plaza', fromCp: 3.0, toCp: 5.5 },
  {
    id: 'sunlit-boulevard',
    title: 'Sunlit Boulevard',
    kind: 'boulevard',
    district: 'pearl-plaza',
    fromCp: 5.5,
    toCp: 12.0,
  },
  {
    id: 'cathedral-reef',
    title: 'Cathedral Reef Nave',
    kind: 'reef-tunnel',
    district: 'cathedral-market',
    fromCp: 12.0,
    toCp: 14.0,
  },
  { id: 'shell-market', title: 'Shell Market', kind: 'market', district: 'cathedral-market', fromCp: 14.0, toCp: 19.0 },
  { id: 'kelp-ramp', title: 'Kelp Ramp', kind: 'ramp', district: 'glass-causeway', fromCp: 19.0, toCp: 21.6 },
  {
    id: 'glass-causeway',
    title: 'Glass Causeway',
    kind: 'causeway',
    district: 'glass-causeway',
    fromCp: 21.6,
    toCp: 22.9,
  },
  { id: 'glass-tube', title: 'Glass Tube', kind: 'glass-tube', district: 'glass-causeway', fromCp: 22.9, toCp: 24.6 },
  {
    id: 'causeway-descent',
    title: 'Causeway Descent',
    kind: 'causeway',
    district: 'glass-causeway',
    fromCp: 24.6,
    toCp: 25.7,
  },
  {
    id: 'tidal-gardens',
    title: 'Tidal Gardens',
    kind: 'gardens',
    district: 'glass-causeway',
    fromCp: 25.7,
    toCp: 28.2,
  },
];

/** Smooth elevation ramps, cosine-eased (grade continuous, no crests). */
const ELEVATION_RAMPS: ReadonlyArray<{ fromCp: number; toCp: number; dy: number }> = [
  { fromCp: 6.0, toCp: 10.0, dy: 4 }, // boulevard S-bends rise toward the reef
  { fromCp: 11.3, toCp: 13.0, dy: -6 }, // dives into the cathedral nave
  { fromCp: 16.6, toCp: 18.2, dy: 2 }, // market climbs back to the floor
  { fromCp: 18.6, toCp: 21.6, dy: 10 }, // kelp ramp onto the causeway
  { fromCp: 24.6, toCp: 27.0, dy: -10 }, // causeway descent into the gardens
];

/** Width overrides; blended with BLEND metres of smoothstep. */
const WIDTH_ZONES: ReadonlyArray<{ fromCp: number; toCp: number; width: number }> = [
  { fromCp: 27.2, toCp: 28 + 3.0, width: 24 }, // plaza + start grid (wraps)
  { fromCp: 1.55, toCp: 2.6, width: 26 }, // clam alcoves on the plaza straight
  { fromCp: 3.5, toCp: 4.5, width: ROUNDABOUT_WIDTH }, // roundabout: lanes either side of the statue island
  { fromCp: 6.8, toCp: 7.3, width: 14 }, // S-bend pinch
  { fromCp: 7.8, toCp: 8.2, width: 26 }, // clam alcoves (room behind the shells)
  { fromCp: 8.7, toCp: 9.3, width: 14 }, // S-bend pinch
  { fromCp: 9.8, toCp: 10.2, width: 26 }, // clam alcoves
  { fromCp: 10.7, toCp: 11.2, width: 14 }, // S-bend pinch
  { fromCp: 14.6, toCp: 18.4, width: 22 }, // market (hazard room)
  { fromCp: 22.3, toCp: 22.5, width: 14 }, // causeway pinch before the tube
  { fromCp: 22.9, toCp: 24.6, width: 19 }, // glass tube (still >= 18)
];
const WIDTH_BLEND = 45;

// ---------------------------------------------------------------------------
// Spline + arc-length tables
// ---------------------------------------------------------------------------

const N_CP = CONTROL_POINTS.length;
const SUB = 160; // sub-samples per control span for the arc table

function crPoint(i: number, t: number): [number, number] {
  const p0 = CONTROL_POINTS[(i - 1 + N_CP) % N_CP];
  const p1 = CONTROL_POINTS[i % N_CP];
  const p2 = CONTROL_POINTS[(i + 1) % N_CP];
  const p3 = CONTROL_POINTS[(i + 2) % N_CP];
  const d = (a: readonly [number, number], b: readonly [number, number]) =>
    Math.max(1e-6, Math.sqrt(Exact.hypot(b[0] - a[0], b[1] - a[1])));
  const t0 = 0,
    t1 = d(p0, p1),
    t2 = t1 + d(p1, p2),
    t3 = t2 + d(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const lerp = (
    a: readonly [number, number],
    b: readonly [number, number],
    ta: number,
    tb: number,
  ): [number, number] => {
    const w = (tt - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  };
  const a1 = lerp(p0, p1, t0, t1),
    a2 = lerp(p1, p2, t1, t2),
    a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2),
    b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

const rawX: number[] = [],
  rawZ: number[] = [],
  rawS: number[] = [];
{
  let s = 0;
  for (let i = 0; i < N_CP; i++) {
    for (let k = 0; k < SUB; k++) {
      const [x, z] = crPoint(i, k / SUB);
      if (rawX.length) s += Exact.hypot(x - rawX[rawX.length - 1], z - rawZ[rawZ.length - 1]);
      rawX.push(x);
      rawZ.push(z);
      rawS.push(s);
    }
  }
  s += Exact.hypot(rawX[0] - rawX[rawX.length - 1], rawZ[0] - rawZ[rawZ.length - 1]);
  rawX.push(rawX[0]);
  rawZ.push(rawZ[0]);
  rawS.push(s);
}

/** Centreline length in metres (horizontal arc length). */
export const LENGTH = rawS[rawS.length - 1];

/** Arc length (m) at a control-point parameter, e.g. 7.5 = halfway 7→8. */
export function cpToS(cp: number): number {
  const c = ((cp % N_CP) + N_CP) % N_CP;
  const idx = c * SUB;
  const i = Math.floor(idx),
    f = idx - i;
  const a = rawS[i],
    b = rawS[Math.min(i + 1, rawS.length - 1)];
  const base = a + (b - a) * f;
  // allow fromCp/toCp beyond N_CP to express wrapping ranges
  return base + Math.floor(cp / N_CP) * LENGTH;
}

// Uniform-by-distance resampling (1 m steps) used by every query.
export const STEP = 1;
const NS = Math.round(LENGTH / STEP);
const SX = new Float64Array(NS),
  SZ = new Float64Array(NS);
{
  let j = 0;
  for (let n = 0; n < NS; n++) {
    const s = (n * LENGTH) / NS;
    while (j < rawS.length - 2 && rawS[j + 1] < s) j++;
    const f = (s - rawS[j]) / Math.max(1e-9, rawS[j + 1] - rawS[j]);
    SX[n] = rawX[j] + (rawX[j + 1] - rawX[j]) * f;
    SZ[n] = rawZ[j] + (rawZ[j + 1] - rawZ[j]) * f;
  }
}
const ds = LENGTH / NS;

export const wrapS = (s: number): number => ((s % LENGTH) + LENGTH) % LENGTH;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// Resolved ramps / zones in metres.
const RAMPS = ELEVATION_RAMPS.map((r) => ({ s0: cpToS(r.fromCp), s1: cpToS(r.toCp), dy: r.dy }));
const ZONES = WIDTH_ZONES.map((z) => ({ s0: cpToS(z.fromCp), s1: cpToS(z.toCp), width: z.width }));

/** Distance from s to range [s0,s1] measured around the loop (0 inside). */
function loopDistToRange(s: number, s0: number, s1: number): number {
  const len = s1 - s0;
  const d = wrapS(s - s0);
  if (d <= len) return 0;
  return Math.min(d - len, LENGTH - d);
}
function inRange(s: number, s0: number, s1: number): number {
  // 0..1 position inside a (possibly wrapping) range or -1 when outside
  const d = wrapS(s - s0),
    len = s1 - s0;
  return d <= len ? d / len : -1;
}

/** Road elevation (m) of the centreline at arc length s. */
export function elevationAt(s: number): number {
  const w = wrapS(s);
  let y = CITY_FLOOR_Y;
  for (const r of RAMPS) {
    if (w >= r.s1) y += r.dy;
    else if (w > r.s0) y += r.dy * 0.5 * (1 - Exact.cos((Math.PI * (w - r.s0)) / (r.s1 - r.s0)));
  }
  return y;
}
/** Longitudinal grade dy/ds (unitless). */
export function gradeAt(s: number): number {
  const w = wrapS(s);
  let g = 0;
  for (const r of RAMPS) {
    if (w > r.s0 && w < r.s1) {
      const L = r.s1 - r.s0;
      g += r.dy * 0.5 * (Math.PI / L) * Exact.sin((Math.PI * (w - r.s0)) / L);
    }
  }
  return g;
}
/** Vertical curvature d²y/ds² (1/m). */
export function verticalCurvatureAt(s: number): number {
  const w = wrapS(s);
  let c = 0;
  for (const r of RAMPS) {
    if (w > r.s0 && w < r.s1) {
      const L = r.s1 - r.s0;
      c += r.dy * 0.5 * ((Math.PI / L) * (Math.PI / L)) * Exact.cos((Math.PI * (w - r.s0)) / L);
    }
  }
  return c;
}

/** Full road width (m) at arc length s. */
export function widthAt(s: number): number {
  let width = BASE_ROAD_WIDTH;
  for (const z of ZONES) {
    const d = loopDistToRange(s, z.s0, z.s1);
    const k = 1 - smooth(d / WIDTH_BLEND);
    if (k > 0) width = width + (z.width - width) * k;
  }
  return width;
}
export const halfWidthAt = (s: number): number => widthAt(s) / 2;

function idxAt(s: number): [number, number, number] {
  const u = wrapS(s) / ds;
  const i = Math.floor(u) % NS;
  return [i, (i + 1) % NS, u - Math.floor(u)];
}

export type TrackSample = {
  s: number;
  progress: number;
  x: number;
  y: number;
  z: number;
  /** unit horizontal tangent */
  tx: number;
  tz: number;
  /** unit horizontal right vector (tz,-tx) */
  rx: number;
  rz: number;
  heading: number;
  grade: number;
  halfWidth: number;
  /** signed horizontal curvature (1/m), + = turning toward +right */
  curvature: number;
};

function tangentAt(s: number): [number, number] {
  const [i0, , f] = idxAt(s);
  const a = (i0 - 2 + NS) % NS,
    b = (i0 + 3) % NS;
  // central difference over 5 m, then blend with neighbour for smoothness
  let tx = SX[b] - SX[a],
    tz = SZ[b] - SZ[a];
  const a2 = (i0 - 1 + NS) % NS,
    b2 = (i0 + 4) % NS;
  tx = tx * (1 - f) + (SX[b2] - SX[a2]) * f;
  tz = tz * (1 - f) + (SZ[b2] - SZ[a2]) * f;
  const l = Exact.hypot(tx, tz) || 1;
  return [tx / l, tz / l];
}

/** Signed horizontal curvature at s (finite difference over ±6 m). */
export function curvatureAt(s: number): number {
  const h = 6;
  const [ax, az] = tangentAt(s - h),
    [bx, bz] = tangentAt(s + h);
  const cross = ax * bz - az * bx; // + when turning anticlockwise in x/z
  const ang = Exact.atan2(cross, ax * bx + az * bz);
  // right vector = (tz,-tx); turning toward right ⇔ cross < 0
  return -ang / (2 * h);
}

/** Sample the centreline at arc length s (metres, wraps). */
export function sample(s: number): TrackSample {
  const w = wrapS(s);
  const [i0, i1, f] = idxAt(w);
  const x = SX[i0] + (SX[i1] - SX[i0]) * f;
  const z = SZ[i0] + (SZ[i1] - SZ[i0]) * f;
  const [tx, tz] = tangentAt(w);
  return {
    s: w,
    progress: w / LENGTH,
    x,
    y: elevationAt(w),
    z,
    tx,
    tz,
    rx: tz,
    rz: -tx,
    heading: Exact.atan2(tx, tz),
    grade: gradeAt(w),
    halfWidth: halfWidthAt(w),
    curvature: curvatureAt(w),
  };
}

/** Point at arc length s offset `lateral` metres to the right, at road height + up. */
// pointAt and headingAt work out only the numbers they return, with the same arithmetic as sample() (so the results
// are bit for bit the same): sample() also works out the curvature, grade and width, and the race used to pay for
// all of that on every hazard, kelp stalk and AI aim point (2026-11-28, online lag pass).
export function pointAt(s: number, lateral = 0, up = 0): { x: number; y: number; z: number } {
  const w = wrapS(s);
  const [i0, i1, f] = idxAt(w);
  const x = SX[i0] + (SX[i1] - SX[i0]) * f;
  const z = SZ[i0] + (SZ[i1] - SZ[i0]) * f;
  const [tx, tz] = tangentAt(w);
  return { x: x + tz * lateral, y: elevationAt(w) + up, z: z + -tx * lateral };
}
export const headingAt = (s: number): number => {
  const [tx, tz] = tangentAt(wrapS(s));
  return Exact.atan2(tx, tz);
};

// ---------------------------------------------------------------------------
// Nearest-point query (spatial hash over 1 m samples)
// ---------------------------------------------------------------------------

const CELL = 24;
const grid = new Map<number, number[]>();
const key = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
for (let n = 0; n < NS; n++) {
  const k = key(Math.floor(SX[n] / CELL), Math.floor(SZ[n] / CELL));
  let arr = grid.get(k);
  if (!arr) grid.set(k, (arr = []));
  arr.push(n);
}

export type NearestResult = {
  s: number;
  progress: number;
  /** signed horizontal offset from centreline (+ = right) */
  lateral: number;
  /** horizontal distance to centreline */
  distance: number;
  /** road surface height at the projected point */
  y: number;
  heading: number;
  halfWidth: number;
};

/** Squared distance from (px,pz) to sample segment n, and the arc length of the closest point on it. */
const proj = { d2: 0, s: 0 };
function projectSegment(px: number, pz: number, n: number): typeof proj {
  const m = (n + 1) % NS;
  const ax = SX[n],
    az = SZ[n],
    dx = SX[m] - ax,
    dz = SZ[m] - az;
  const l2 = dx * dx + dz * dz;
  let f = l2 > 1e-12 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  f = f < 0 ? 0 : f > 1 ? 1 : f;
  const cx = ax + dx * f,
    cz = az + dz * f;
  // One shared result instead of a new object per segment: the searches below test 80 to 120 segments per call.
  proj.d2 = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
  proj.s = (n + f) * ds;
  return proj;
}

/**
 * Nearest centreline location to (x,z). `hintS` (optional, e.g. the kart's
 * previous s) restricts the search to ±`window` metres — needed only if a
 * future revision adds an over/under crossing; this layout has none.
 */
export function nearest(x: number, z: number, hintS?: number, window = 60): NearestResult {
  if (hintS !== undefined) return nearestFrom(x, z, hintS, window);
  // The whole-track search is a pure function of the point, and the CPUs ask it about the same kelp stalks, island
  // and hazards every tick (each CPU looks at every obstacle): remember the recent answers (2026-11-28, online lag).
  let row = nearestMemo.get(x);
  const hit = row?.get(z);
  if (hit) return { ...hit };
  if (nearestMemoSize >= NEAREST_MEMO_MAX) {
    nearestMemo.clear();
    nearestMemoSize = 0;
    row = undefined;
  }
  const r = nearestFrom(x, z);
  if (!row) nearestMemo.set(x, (row = new Map()));
  row.set(z, r);
  nearestMemoSize++;
  return { ...r };
}
const NEAREST_MEMO_MAX = 2048;
const nearestMemo = new Map<number, Map<number, NearestResult>>();
let nearestMemoSize = 0;
function nearestFrom(x: number, z: number, hintS?: number, window = 60): NearestResult {
  let best = Infinity,
    bestS = 0;
  if (hintS !== undefined) {
    const c = Math.round(wrapS(hintS) / ds),
      r = Math.ceil(window / ds);
    for (let k = -r; k <= r; k++) {
      const q = projectSegment(x, z, (c + k + NS) % NS);
      if (q.d2 < best) {
        best = q.d2;
        bestS = q.s;
      }
    }
  } else {
    const cx = Math.floor(x / CELL),
      cz = Math.floor(z / CELL);
    for (let ring = 0; ring < 64 && (best === Infinity || (ring - 1) * CELL < Math.sqrt(best)); ring++) {
      for (let gx = cx - ring; gx <= cx + ring; gx++) {
        for (let gz = cz - ring; gz <= cz + ring; gz++) {
          if (Math.max(Math.abs(gx - cx), Math.abs(gz - cz)) !== ring) continue;
          const arr = grid.get(key(gx, gz));
          if (!arr) continue;
          for (const n of arr) {
            const q = projectSegment(x, z, n);
            if (q.d2 < best) {
              best = q.d2;
              bestS = q.s;
            }
          }
        }
      }
    }
  }
  // As sample(bestS), less the curvature nobody here reads.
  const w = wrapS(bestS);
  const [i0, i1, f] = idxAt(w);
  const px = SX[i0] + (SX[i1] - SX[i0]) * f,
    pz = SZ[i0] + (SZ[i1] - SZ[i0]) * f;
  const [tx, tz] = tangentAt(w);
  const lateral = (x - px) * tz + (z - pz) * -tx;
  return {
    s: w,
    progress: w / LENGTH,
    lateral,
    distance: Math.sqrt(best),
    y: elevationAt(w),
    heading: Exact.atan2(tx, tz),
    halfWidth: halfWidthAt(w),
  };
}

/**
 * Cheap nearest query for the per-tick simulation: windowed search around
 * `hintS` (global when omitted), returns arc length, signed lateral and
 * distance without computing curvature. Falls back to the global search when
 * the windowed result is implausibly far (respawn / teleport).
 */
export function nearestLite(x: number, z: number, hintS?: number): { s: number; lateral: number; distance: number } {
  let best = Infinity,
    bestS = 0;
  if (hintS !== undefined) {
    const c = Math.round(wrapS(hintS) / ds),
      r = Math.ceil(40 / ds);
    // Every segment in the window lies within (r + 1) * ds of sample c. A point further than that plus 40 m from it
    // cannot come within 40 m of any of them, so the search below would only fall through to the whole-track one:
    // go there straight away. Same answer; the CPUs test every far-off kelp stalk and hazard this way each tick.
    const fx = x - SX[c % NS],
      fz = z - SZ[c % NS],
      far = (r + 1) * ds + 41;
    if (fx * fx + fz * fz > far * far) {
      const n = nearest(x, z);
      return { s: n.s, lateral: n.lateral, distance: n.distance };
    }
    for (let k = -r; k <= r; k++) {
      const q = projectSegment(x, z, (c + k + NS) % NS);
      if (q.d2 < best) {
        best = q.d2;
        bestS = q.s;
      }
    }
  }
  if (hintS === undefined || best > 40 * 40) {
    const n = nearest(x, z);
    return { s: n.s, lateral: n.lateral, distance: n.distance };
  }
  const w = wrapS(bestS);
  const [i0, i1, f] = idxAt(w);
  const px = SX[i0] + (SX[i1] - SX[i0]) * f,
    pz = SZ[i0] + (SZ[i1] - SZ[i0]) * f;
  const [tx, tz] = tangentAt(w);
  return { s: w, lateral: (x - px) * tz + (z - pz) * -tx, distance: Math.sqrt(best) };
}

/** Drivable surface height at (x,z): road elevation (flat cross-section). */
export function surfaceHeightAt(x: number, z: number, hintS?: number): number {
  return nearest(x, z, hintS).y;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export type Section = SectionDef & { s0: number; s1: number; p0: number; p1: number };
export const SECTIONS: readonly Section[] = SECTION_DEFS.map((d) => {
  const s0 = cpToS(d.fromCp),
    s1 = cpToS(d.toCp);
  return { ...d, s0, s1, p0: wrapS(s0) / LENGTH, p1: wrapS(s1) / LENGTH };
});
export function sectionAt(s: number): Section {
  for (const sec of SECTIONS) if (inRange(s, sec.s0, sec.s1) >= 0) return sec;
  return SECTIONS[0];
}

/** Structural spans. Causeway = elevated deck over the abyss (incl. tube). */
export const CAUSEWAY_RANGE = { s0: cpToS(21.2), s1: cpToS(25.4) };
export const GLASS_TUBE_RANGE = { s0: cpToS(22.9), s1: cpToS(24.6) };
export const REEF_TUNNEL_RANGE = { s0: cpToS(12.15), s1: cpToS(13.85) };
export function inCauseway(s: number) {
  return inRange(s, CAUSEWAY_RANGE.s0, CAUSEWAY_RANGE.s1) >= 0;
}
export function inGlassTube(s: number) {
  return inRange(s, GLASS_TUBE_RANGE.s0, GLASS_TUBE_RANGE.s1) >= 0;
}
export function inReefTunnel(s: number) {
  return inRange(s, REEF_TUNNEL_RANGE.s0, REEF_TUNNEL_RANGE.s1) >= 0;
}
/** Interior clearance (road surface → ceiling) of each tunnel. */
export const TUNNEL_CLEARANCE = { reef: 11, glass: 10 };

// ---------------------------------------------------------------------------
// Pearl Roundabout: a solid island (the mermaid statue) in the middle of the
// widened quarter-turn. Drive either side: the inside lane is a tight drift,
// the outside lane is longer but faster. Both rejoin at the exit.
// ---------------------------------------------------------------------------
export const ISLAND_RADIUS = 9;
export const ROUNDABOUT_S = cpToS(4);
/** Island centre (on the centreline) and radius. */
export function roundaboutIsland(): { x: number; y: number; z: number; s: number; radius: number } {
  return { ...pointAt(ROUNDABOUT_S, 0), s: ROUNDABOUT_S, radius: ISLAND_RADIUS };
}
/** +1 or -1: the lateral side on the inside of the roundabout turn. */
export function roundaboutInside(): number {
  return curvatureAt(ROUNDABOUT_S) > 0 ? 1 : -1;
}

// ---------------------------------------------------------------------------
// Kelp slalom up the Kelp Ramp: solid clumps of giant kelp alternate sides,
// each blocking from near its wall to just past the centre, so you weave.
// A narrow boost pad hides just behind each clump on its own side.
// ---------------------------------------------------------------------------
export const KELP_STALK_RADIUS = 1.7;
/** Lateral offsets (towards the clump's side) of the stalks in each clump. */
export const KELP_STALK_LATERALS = [8.2, 5.0, 1.8] as const;
export const KELP_CLUMPS: readonly { id: string; s: number; side: 1 | -1 }[] = [
  { id: 'kelp-1', s: 1700, side: -1 },
  { id: 'kelp-2', s: 1740, side: 1 },
  { id: 'kelp-3', s: 1780, side: -1 },
  { id: 'kelp-4', s: 1820, side: 1 },
];
export type KelpStalk = { id: string; s: number; lateral: number; x: number; y: number; z: number; radius: number };
/** Every solid kelp stalk (sim obstacles and meshes both come from this). */
export function kelpStalks(): KelpStalk[] {
  const out: KelpStalk[] = [];
  for (const c of KELP_CLUMPS)
    KELP_STALK_LATERALS.forEach((l, k) => {
      const lateral = c.side * l;
      out.push({ id: c.id + '#' + k, s: c.s, lateral, ...pointAt(c.s, lateral), radius: KELP_STALK_RADIUS });
    });
  return out;
}
/** Racing-line bound past a clump: stay this far on the open side of the innermost stalk. */
const KELP_LINE_CLEAR = 2.6;

// ---------------------------------------------------------------------------
// Start grid, checkpoints, walls
// ---------------------------------------------------------------------------

export const START_S = cpToS(1);
export type GridSlot = { slot: number; s: number; lateral: number; x: number; y: number; z: number; heading: number };
/** The shared six-pad grid (three abreast, two staggered rows; shared/sim/grid.ts) behind the start line. */
const GRID_HALF = Math.min(...[0, 5, 10, 15, 20, 25].map((d) => halfWidthAt(wrapS(START_S - d))));
export const START_GRID: readonly GridSlot[] = gridPads(GRID_HALF).map((g, i) => {
  const s = wrapS(START_S - g.behind);
  const lateral = g.lateral;
  const p = pointAt(s, lateral);
  return { slot: i, s, lateral, x: p.x, y: p.y, z: p.z, heading: headingAt(s) };
});

export type Checkpoint = {
  index: number;
  s: number;
  progress: number;
  left: { x: number; y: number; z: number };
  right: { x: number; y: number; z: number };
};
/** Ordered gates; index 0 is the start/finish line. */
export const CHECKPOINTS: readonly Checkpoint[] = Array.from({ length: 12 }, (_, i) => {
  const s = wrapS(START_S + (i * LENGTH) / 12);
  const hw = halfWidthAt(s) + BARRIER_OFFSET;
  return { index: i, s, progress: s / LENGTH, left: pointAt(s, -hw), right: pointAt(s, hw) };
});

export type WallPolyline = { side: -1 | 1; points: Array<{ x: number; y: number; z: number; s: number }> };
/** Barrier faces (the collision boundary), sampled every `step` metres. */
export function wallPolylines(step = 4): WallPolyline[] {
  return ([-1, 1] as const).map((side) => {
    const points: WallPolyline['points'] = [];
    for (let s = 0; s < LENGTH; s += step) {
      const lat = side * (halfWidthAt(s) + BARRIER_OFFSET);
      points.push({ ...pointAt(s, lat), s });
    }
    return { side, points };
  });
}

// ---------------------------------------------------------------------------
// Hazards & boosts — deterministic, time-based motion
// ---------------------------------------------------------------------------

export type HazardKind = 'urchin' | 'clam-gate' | 'jellyfish';
export type HazardDef = {
  id: string;
  kind: HazardKind;
  s: number;
  lateral: number;
  /** collision radius (m) of each body */
  radius: number;
  /** motion parameters, kind-specific */
  period?: number;
  phase?: number;
  amplitude?: number;
  /** clam gate: minimum guaranteed clear gap (m) and its lateral centre */
  minGap?: number;
};

export type HazardBody = {
  x: number;
  y: number;
  z: number;
  radius: number;
  lateral: number;
  /** 0..1 visual parameter: urchin glow, clam openness, jelly pulse */
  phase01: number;
};

const S = (cp: number) => wrapS(cpToS(cp));

export const HAZARDS: readonly HazardDef[] = [
  // Shell Market urchin clusters — always leave ≥ 8 m of clear road.
  { id: 'urchin-a1', kind: 'urchin', s: S(15.35), lateral: -6.0, radius: 2.1 },
  { id: 'urchin-a2', kind: 'urchin', s: S(15.42), lateral: -2.4, radius: 1.6 },
  { id: 'urchin-b1', kind: 'urchin', s: S(16.25), lateral: 5.8, radius: 2.1 },
  { id: 'urchin-b2', kind: 'urchin', s: S(16.31), lateral: 2.2, radius: 1.6 },
  { id: 'urchin-c1', kind: 'urchin', s: S(17.55), lateral: -1.0, radius: 2.2 },
  { id: 'urchin-c2', kind: 'urchin', s: S(17.62), lateral: 2.4, radius: 1.5 },
  // Giant clam gates: both shells of a gate slide out the same distance, leaving a centred
  // gap (minGap: 4.5 m, so one kart, 3.5 m wide, only just squeezes through) and room to
  // drive behind each shell. Clam sites are widened to 26 m.
  // One set just past the start, one before the roundabout, two between the S-bend pinches.
  { id: 'clam-gate-g', kind: 'clam-gate', s: S(1.6), lateral: 0, radius: 1.1, period: 2.93, phase: 0.65, minGap: 4.5 },
  { id: 'clam-gate-h', kind: 'clam-gate', s: S(1.85), lateral: 0, radius: 1.1, period: 2.93, phase: 2.11, minGap: 4.5 },
  { id: 'clam-gate-a', kind: 'clam-gate', s: S(2.25), lateral: 0, radius: 1.1, period: 2.93, phase: 0.0, minGap: 4.5 },
  { id: 'clam-gate-b', kind: 'clam-gate', s: S(2.55), lateral: 0, radius: 1.1, period: 2.93, phase: 1.95, minGap: 4.5 },
  { id: 'clam-gate-c', kind: 'clam-gate', s: S(7.85), lateral: 0, radius: 1.0, period: 2.93, phase: 0.98, minGap: 4.5 },
  { id: 'clam-gate-d', kind: 'clam-gate', s: S(8.15), lateral: 0, radius: 1.0, period: 2.93, phase: 2.44, minGap: 4.5 },
  { id: 'clam-gate-e', kind: 'clam-gate', s: S(9.85), lateral: 0, radius: 1.0, period: 3.25, phase: 0.33, minGap: 4.5 },
  {
    id: 'clam-gate-f',
    kind: 'clam-gate',
    s: S(10.15),
    lateral: 0,
    radius: 1.0,
    period: 3.25,
    phase: 1.95,
    minGap: 4.5,
  },
  // More urchins where the market clams used to be.
  { id: 'urchin-d1', kind: 'urchin', s: S(14.5), lateral: -6.5, radius: 1.8 },
  { id: 'urchin-d2', kind: 'urchin', s: S(14.56), lateral: 6.8, radius: 1.5 },
  { id: 'urchin-e1', kind: 'urchin', s: S(18.35), lateral: -3.5, radius: 2.1 },
  { id: 'urchin-e2', kind: 'urchin', s: S(18.42), lateral: 5.5, radius: 1.6 },
  { id: 'urchin-f1', kind: 'urchin', s: S(18.75), lateral: 3.0, radius: 2.0 },
  { id: 'urchin-f2', kind: 'urchin', s: S(18.81), lateral: -5.0, radius: 1.5 },
  // Jellyfish drift across the Tidal Gardens and Glass Causeway, low and slow.
  {
    id: 'jelly-a',
    kind: 'jellyfish',
    s: S(25.2),
    lateral: -1.5,
    radius: 2.2,
    period: 5.28,
    phase: 0.2,
    amplitude: 5.5,
  },
  { id: 'jelly-b', kind: 'jellyfish', s: S(26.1), lateral: 0, radius: 2.2, period: 4.5, phase: 0, amplitude: 6.5 },
  { id: 'jelly-c', kind: 'jellyfish', s: S(26.55), lateral: 2, radius: 2.2, period: 5.4, phase: 0.4, amplitude: 6 },
  { id: 'jelly-d', kind: 'jellyfish', s: S(27.0), lateral: -2, radius: 2.2, period: 4.92, phase: 0.75, amplitude: 6.5 },
  { id: 'jelly-e', kind: 'jellyfish', s: S(27.8), lateral: 1.5, radius: 2.1, period: 5.1, phase: 0.5, amplitude: 6 },
  { id: 'jelly-f', kind: 'jellyfish', s: S(26.4), lateral: -3, radius: 2.1, period: 4.68, phase: 0.3, amplitude: 5.5 },
  { id: 'jelly-g', kind: 'jellyfish', s: S(27.4), lateral: 3, radius: 2.1, period: 5.64, phase: 0.85, amplitude: 6 },
  {
    id: 'jelly-h',
    kind: 'jellyfish',
    s: S(27.35) + 34 + 16,
    lateral: -2,
    radius: 2.1,
    period: 4.8,
    phase: 0.1,
    amplitude: 6,
  },
  {
    id: 'jelly-i',
    kind: 'jellyfish',
    s: S(27.35) + 34 + 34,
    lateral: 2.5,
    radius: 2.1,
    period: 5.2,
    phase: 0.6,
    amplitude: 6,
  },
];

const TAU = Math.PI * 2;
const frac = (v: number) => v - Math.floor(v);

/** Clam closure 0 (open) .. 1 (closed), smooth dwell at both ends. */
export function clamClosure(h: HazardDef, t: number): number {
  const u = frac(t / (h.period ?? 6) + (h.phase ?? 0) / (h.period ?? 6));
  // 0-.3 open dwell, .3-.5 closing, .5-.8 closed dwell, .8-1 opening
  if (u < 0.3) return 0;
  if (u < 0.5) return smooth((u - 0.3) / 0.2);
  if (u < 0.8) return 1;
  return 1 - smooth((u - 0.8) / 0.2);
}

/** The shells of a clam gate cover [edge, edge ± reach]; this is that reach. */
export function clamReach(h: HazardDef, t: number): { left: number; right: number; gapCentre: number; gap: number } {
  const hw = halfWidthAt(h.s);
  const gap = h.minGap ?? 8;
  const centre = h.lateral;
  // fully open: shells tucked 1 m onto the road; fully closed: leave the gap
  const maxLeft = centre - gap / 2 + hw; // reach from left edge (-hw) inward
  const maxRight = hw - (centre + gap / 2); // reach from right edge (+hw) inward
  const c = clamClosure(h, t);
  const left = 1 + (maxLeft - 1) * c,
    right = 1 + (maxRight - 1) * c;
  const openGap = 2 * hw - left - right;
  return { left, right, gapCentre: -hw + left + openGap / 2, gap: openGap };
}

/** Collision bodies of a hazard at time t (seconds since race start). */
export function hazardBodies(h: HazardDef, t: number): HazardBody[] {
  if (h.kind === 'urchin') {
    const p = pointAt(h.s, h.lateral, h.radius * 0.8);
    const glow = 0.5 + 0.5 * Exact.sin(TAU * (t / 2.6 + h.s * 0.013));
    return [{ ...p, radius: h.radius, lateral: h.lateral, phase01: glow }];
  }
  if (h.kind === 'jellyfish') {
    const u = TAU * (t / (h.period ?? 8) + (h.phase ?? 0));
    const lat = h.lateral + (h.amplitude ?? 6) * Exact.sin(u);
    const bob = 2.4 + 0.6 * Exact.sin(u * 2.0 + 1.1);
    const p = pointAt(h.s + 1.5 * Exact.sin(u * 0.5), lat, bob);
    return [{ ...p, radius: h.radius, lateral: lat, phase01: 0.5 + 0.5 * Exact.sin(u * 3) }];
  }
  // clam gate: a FIXED number of circles per shell (stable identities for the
  // sim), covering only the shell itself (lip to back, CLAM_DEPTH deep) as it
  // slides in from its alcove. The road behind a shell that has moved out is
  // open: karts can drive behind it and only stop if they hit the shell.
  const hw = halfWidthAt(h.s);
  const r = clamReach(h, t);
  const bodies: HazardBody[] = [];
  const c = clamClosure(h, t);
  const n = CLAM_BODIES_PER_SIDE;
  const br = CLAM_BODY_RADIUS;
  for (const side of [-1, 1] as const) {
    const reach = side < 0 ? r.left : r.right;
    for (let k = 0; k < n; k++) {
      // body centre measured inward from the road edge; the innermost one sits
      // on the lip, so the clear gap is exactly clamReach().gap
      const lip = reach - br,
        back = reach - CLAM_DEPTH + br;
      const inward = Math.max(br * 0.4, lip + ((back - lip) * k) / Math.max(1, n - 1));
      const lat = side * (hw - inward);
      const p = pointAt(h.s, lat, 1.2);
      bodies.push({ ...p, radius: br, lateral: lat, phase01: c });
    }
  }
  return bodies;
}
export const CLAM_BODIES_PER_SIDE = 5;
export const CLAM_BODY_RADIUS = 1.1;
/** Depth of a clam shell from its lip to its back (m); matches the rendered clam. */
export const CLAM_DEPTH = 5.6;

// ---------------------------------------------------------------------------
// Optional jump ramps (off the racing line: a trick for human drivers, never AI)
// ---------------------------------------------------------------------------

export type JumpRampDef = {
  id: string;
  /** arc length of the ramp's foot (low edge) */
  s: number;
  /** lateral centre (m); the ramp spans lateral ± width/2 */
  lateral: number;
  length: number;
  width: number;
  /** height gained over `length` */
  rise: number;
};
/** Wedge ramps on the outside lane of straights, sized like the oval's test ramps (13 m, 5 m wide, 2.2 m rise). */
/** None for now: the ramps before the first tunnel were removed; jumps will return placed over obstacles. */
export const JUMP_RAMPS: readonly JumpRampDef[] = [];
export type JumpRampGeometry = JumpRampDef & { startX: number; startZ: number; endX: number; endZ: number; y: number };
/** Ramp footprints in world coordinates (x/z of foot and lip centres, road height at the foot). */
export function jumpRampGeometry(): JumpRampGeometry[] {
  return JUMP_RAMPS.map((r) => {
    const a = pointAt(r.s, r.lateral),
      b = pointAt(r.s + r.length, r.lateral);
    return { ...r, startX: a.x, startZ: a.z, endX: b.x, endZ: b.z, y: a.y };
  });
}

export type BoostStrip = {
  id: string;
  s0: number;
  s1: number;
  lateralMin: number;
  lateralMax: number;
  strength: number;
};
/** Tidal-current boost corridors (flowing chevrons). */
export const BOOST_STRIPS: readonly BoostStrip[] = [
  // Narrow pad on the OUTSIDE lane round the Pearl Roundabout statue: the long way round pays.
  ...[roundaboutInside() > 0 ? -1 : 1].map((out) => ({
    id: 'tide-statue',
    s0: ROUNDABOUT_S - 14,
    s1: ROUNDABOUT_S + 14,
    lateralMin: out > 0 ? 12 : -14.5,
    lateralMax: out > 0 ? 14.5 : -12,
    strength: 1,
  })),
  { id: 'tide-rotunda', s0: S(5.6), s1: S(5.6) + 26, lateralMin: -2, lateralMax: 6, strength: 1 },
  // Narrow pad on the inside of the Cathedral Reef nave's curve: swerve in to catch it.
  { id: 'tide-nave', s0: S(12.5), s1: S(12.5) + 22, lateralMin: -8, lateralMax: -5.5, strength: 1 },
  // Narrow pads tucked in behind each kelp clump on its own side: cut in tight to catch them.
  ...KELP_CLUMPS.map((c) => ({
    id: 'tide-' + c.id,
    s0: c.s + 4,
    s1: c.s + 20,
    lateralMin: c.side > 0 ? 6 : -8.5,
    lateralMax: c.side > 0 ? 8.5 : -6,
    strength: 1,
  })),
  { id: 'tide-causeway', s0: S(22.25), s1: S(22.25) + 30, lateralMin: -4, lateralMax: 4, strength: 1 },
  { id: 'tide-gardens', s0: S(27.35), s1: S(27.35) + 34, lateralMin: -6, lateralMax: 1, strength: 1 },
];
export function boostAt(s: number, lateral: number): BoostStrip | null {
  for (const b of BOOST_STRIPS)
    if (inRange(s, b.s0, b.s1) >= 0 && lateral >= b.lateralMin && lateral <= b.lateralMax) return b;
  return null;
}

// ---------------------------------------------------------------------------
// Racing line + speed profile (for AI, drive-through camera, lap estimate)
// ---------------------------------------------------------------------------

export const RACING_LINE_STEP = 4;
let racingCache: { lateral: Float64Array; speed: Float64Array; lapSeconds: number } | null = null;

/** Minimum-curvature-ish racing line via constrained smoothing. */
export function racingLine(): { lateral: Float64Array; speed: Float64Array; lapSeconds: number } {
  if (racingCache) return racingCache;
  const n = Math.round(LENGTH / RACING_LINE_STEP);
  const st = LENGTH / n;
  const base = Array.from({ length: n }, (_, i) => sample(i * st));
  const lat = new Float64Array(n);
  const px = new Float64Array(n),
    pz = new Float64Array(n);
  const margin = 3.2;
  const inside = roundaboutInside();
  for (let it = 0; it < 900; it++) {
    for (let i = 0; i < n; i++) {
      px[i] = base[i].x + base[i].rx * lat[i];
      pz[i] = base[i].z + base[i].rz * lat[i];
    }
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n,
        b = (i + 1) % n;
      const mx = (px[a] + px[b]) / 2,
        mz = (pz[a] + pz[b]) / 2;
      let l = (mx - base[i].x) * base[i].rx + (mz - base[i].z) * base[i].rz;
      const lim = base[i].halfWidth - margin;
      l = l < -lim ? -lim : l > lim ? lim : l;
      // through the roundabout the line keeps to the inside lane, clear of the island
      if (Math.abs(loopDistToRange(i * st, ROUNDABOUT_S, ROUNDABOUT_S)) < ISLAND_RADIUS + 8) {
        const need = ISLAND_RADIUS + margin;
        l = inside > 0 ? Math.max(l, need) : Math.min(l, -need);
      }
      // weave through the kelp slalom on the open side of each clump
      for (const c of KELP_CLUMPS) {
        if (loopDistToRange(i * st, c.s, c.s) < KELP_STALK_RADIUS + 6) {
          const edge = KELP_STALK_LATERALS[KELP_STALK_LATERALS.length - 1] - KELP_STALK_RADIUS - KELP_LINE_CLEAR;
          l = c.side > 0 ? Math.min(l, edge) : Math.max(l, -edge);
        }
      }
      lat[i] = lat[i] * 0.5 + l * 0.5;
    }
  }
  // speed: lateral-grip limit, then accel/brake passes
  const VMAX = 34 * SPEED_SCALE,
    ALAT = 15 * (SPEED_SCALE * SPEED_SCALE),
    ACC = 7 * (SPEED_SCALE * SPEED_SCALE),
    BRK = 14 * (SPEED_SCALE * SPEED_SCALE);
  const speed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = base[i].x + base[i].rx * lat[i];
    pz[i] = base[i].z + base[i].rz * lat[i];
  }
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n,
      b = (i + 2) % n;
    const ax = px[i] - px[a],
      az = pz[i] - pz[a],
      bx = px[b] - px[i],
      bz = pz[b] - pz[i];
    const ang = Math.abs(Exact.atan2(ax * bz - az * bx, ax * bx + az * bz));
    const k = (ang / (Exact.hypot(ax, az) + Exact.hypot(bx, bz))) * 2;
    speed[i] = Math.min(VMAX, Math.sqrt(ALAT / Math.max(k, 1e-6)));
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < 2 * n; i++) {
      const c = i % n,
        p = (c - 1 + n) % n;
      speed[c] = Math.min(speed[c], Math.sqrt(speed[p] * speed[p] + 2 * ACC * st));
    }
    for (let i = 2 * n; i > 0; i--) {
      const c = i % n,
        nx = (c + 1) % n;
      speed[c] = Math.min(speed[c], Math.sqrt(speed[nx] * speed[nx] + 2 * BRK * st));
    }
  }
  let lap = 0;
  for (let i = 0; i < n; i++) lap += st / speed[i];
  racingCache = { lateral: lat, speed, lapSeconds: lap };
  return racingCache;
}
/** Racing-line lateral offset and target speed at s. */
export function racingLineAt(s: number): { lateral: number; speed: number } {
  const r = racingLine();
  const n = r.lateral.length,
    u = (wrapS(s) / LENGTH) * n;
  const i = Math.floor(u) % n,
    j = (i + 1) % n,
    f = u - Math.floor(u);
  return {
    lateral: r.lateral[i] + (r.lateral[j] - r.lateral[i]) * f,
    speed: r.speed[i] + (r.speed[j] - r.speed[i]) * f,
  };
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export type LayoutStats = {
  length: number;
  minWidth: number;
  maxWidth: number;
  minY: number;
  maxY: number;
  maxGrade: number;
  minRadius: number;
  minRadiusAt: number;
  maxCrestSpeedRatio: number;
  minSelfSeparation: number;
  estimatedLapSeconds: number;
  sections: Array<{ id: string; title: string; kind: SectionKind; from: number; to: number; metres: number }>;
};
export function layoutStats(): LayoutStats {
  let minW = Infinity,
    maxW = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    maxG = 0,
    minR = Infinity,
    minRAt = 0,
    crest = 0;
  for (let s = 0; s < LENGTH; s += 1) {
    const w = widthAt(s);
    minW = Math.min(minW, w);
    maxW = Math.max(maxW, w);
    const y = elevationAt(s);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    maxG = Math.max(maxG, Math.abs(gradeAt(s)));
    const k = Math.abs(curvatureAt(s));
    if (1 / k < minR) {
      minR = 1 / k;
      minRAt = s;
    }
    // crest: downward vertical curvature × v² must stay well below g
    const kv = -verticalCurvatureAt(s);
    if (kv > 0) crest = Math.max(crest, (36 * 36 * kv) / 9.81);
  }
  // minimum separation between centreline points ≥ 150 m apart along the loop
  let sep = Infinity;
  for (let a = 0; a < NS; a += 3)
    for (let b = a + 3; b < NS; b += 3) {
      const along = Math.min(b - a, NS - (b - a)) * ds;
      if (along < 150) continue;
      const d = Exact.hypot(SX[a] - SX[b], SZ[a] - SZ[b]);
      if (d < sep) sep = d;
    }
  return {
    length: LENGTH,
    minWidth: minW,
    maxWidth: maxW,
    minY,
    maxY,
    maxGrade: maxG,
    minRadius: minR,
    minRadiusAt: minRAt,
    maxCrestSpeedRatio: crest,
    minSelfSeparation: sep,
    estimatedLapSeconds: racingLine().lapSeconds,
    sections: SECTIONS.map((x) => ({
      id: x.id,
      title: x.title,
      kind: x.kind,
      from: x.p0,
      to: x.p1,
      metres: x.s1 - x.s0,
    })),
  };
}
