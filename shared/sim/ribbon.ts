// Ribbon: a road described by a dense polyline of centreline vertices, each with
// a half width and a surface height. It gives a TrackDef everything geometric
// (nearest point, sample, heading, width, elevation) without any closed-form
// maths, so new circuits can be authored as "go straight, turn left, ..." paths.
//
// Pure data + arithmetic: no three.js, no DOM, no Math.random. Runs unchanged in
// the browser and under Node on the authoritative server.
//
// Conventions match track.ts: headings are yaws with forward = (sin h, 0, cos h);
// a positive heading change turns LEFT; lateral is measured along
// (cos h, 0, -sin h), i.e. +lateral is the driver's left.
import * as Exact from './exactMath.ts';
import type { Vec3 } from './vec.ts';

/** A path vertex before width/height are attached. `u` is the station parameter. */
export type PathPoint = { x: number; z: number; u: number };

export type PathCommand =
  | { readonly line: number }
  /** Arc of `radius` metres turning `angle` radians (positive = left). */
  | { readonly arc: { readonly radius: number; readonly angle: number } };

/**
 * Walk a start pose along line/arc commands. Vertices are at most `step` metres
 * apart; `u` is distance travelled, so a closed loop has `u` = arc length.
 * Arcs use the exact circular-arc formulae (no integration drift), so a loop
 * authored to close does close.
 */
export function buildPath(
  start: { x: number; z: number; heading: number },
  commands: readonly PathCommand[],
  step = 1,
): PathPoint[] {
  let x = start.x,
    z = start.z,
    h = start.heading,
    u = 0;
  const out: PathPoint[] = [{ x, z, u }];
  for (const cmd of commands) {
    if ('line' in cmd) {
      const n = Math.max(1, Math.ceil(cmd.line / step)),
        dl = cmd.line / n;
      for (let i = 1; i <= n; i++) {
        x += Exact.sin(h) * dl;
        z += Exact.cos(h) * dl;
        u += dl;
        out.push({ x, z, u });
      }
    } else {
      const { radius, angle } = cmd.arc;
      const length = Math.abs(angle) * radius;
      const n = Math.max(1, Math.ceil(length / step));
      const k = (angle < 0 ? -1 : 1) / radius,
        x0 = x,
        z0 = z,
        h0 = h;
      for (let i = 1; i <= n; i++) {
        const hh = h0 + angle * (i / n);
        x = x0 + (Exact.cos(h0) - Exact.cos(hh)) / k;
        z = z0 + (Exact.sin(hh) - Exact.sin(h0)) / k;
        u = u + length / n;
        out.push({ x, z, u });
      }
      h = h0 + angle;
    }
  }
  return out;
}

export type RibbonVertex = { x: number; z: number; y: number; half: number; u: number };

export type RibbonSample = { x: number; y: number; z: number; heading: number; half: number };
export type RibbonNearest = { u: number; lateral: number; distance: number };

export interface Ribbon {
  /** Station of the first and last vertex. */
  readonly u0: number;
  readonly u1: number;
  readonly closed: boolean;
  /** Centreline point, heading, width and height at a station. */
  at(u: number): RibbonSample;
  /** World position of a point `lateral` metres to the left of the centreline at `u`. */
  pointAt(u: number, lateral: number): Vec3;
  headingAt(u: number): number;
  halfWidthAt(u: number): number;
  elevationAt(u: number): number;
  /**
   * Nearest centreline point to (x,z). `hintU` makes the search local (+-`window`
   * stations); without it the whole ribbon is searched. Open ribbons clamp to
   * their end vertices, so `distance` keeps growing beyond either end.
   */
  nearest(x: number, z: number, hintU?: number, window?: number): RibbonNearest;
}

/**
 * Build a ribbon from path points. `half` and `height` are functions of the
 * station `u` (not of distance), evaluated once per vertex. Stations must be
 * strictly increasing. For a closed ribbon the last vertex is NOT repeated:
 * the closing segment runs from the last vertex back to the first, and
 * `closedLength` is the station at which the loop returns to the start.
 */
export function makeRibbon(
  points: readonly PathPoint[],
  options: {
    closed?: boolean;
    closedLength?: number;
    half: (u: number) => number;
    height?: (u: number) => number;
  },
): Ribbon {
  const closed = options.closed === true;
  const n = points.length;
  if (n < 2) throw new Error('ribbon needs at least two points');
  const heightOf = options.height ?? (() => 0);
  const verts: RibbonVertex[] = points.map((p) => ({
    x: p.x,
    z: p.z,
    u: p.u,
    y: heightOf(p.u),
    half: options.half(p.u),
  }));
  for (let i = 1; i < n; i++) if (!(verts[i].u > verts[i - 1].u)) throw new Error('ribbon stations must increase');
  const u0 = verts[0].u;
  const period = closed ? (options.closedLength ?? verts[n - 1].u + (verts[n - 1].u - verts[n - 2].u)) : 0;
  if (closed && !(period > verts[n - 1].u)) throw new Error('closedLength must exceed the last station');
  const u1 = closed ? period : verts[n - 1].u;
  const segCount = closed ? n : n - 1;
  const segEnd = (i: number) => verts[(i + 1) % n];
  const segU1 = (i: number) => (closed && i === n - 1 ? period : verts[i + 1].u);

  // Heading at each vertex: direction of the neighbouring segments blended
  // (summed unit vectors), so heading() is smooth rather than stair-stepped.
  const dirX = new Float64Array(segCount),
    dirZ = new Float64Array(segCount);
  for (let i = 0; i < segCount; i++) {
    const a = verts[i],
      b = segEnd(i);
    const dx = b.x - a.x,
      dz = b.z - a.z,
      l = Exact.hypot(dx, dz) || 1;
    dirX[i] = dx / l;
    dirZ[i] = dz / l;
  }
  const vertHeading = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? i - 1 : closed ? segCount - 1 : 0;
    const next = i < segCount ? i : segCount - 1;
    vertHeading[i] = Exact.atan2(dirX[prev] + dirX[next], dirZ[prev] + dirZ[next]);
  }

  const wrapU = (u: number) =>
    closed ? u0 + ((((u - u0) % (period - u0)) + (period - u0)) % (period - u0)) : Math.min(u1, Math.max(u0, u));

  // Segment index containing station u (binary search over vertex stations).
  const segmentOf = (u: number): number => {
    if (!closed) {
      if (u <= verts[0].u) return 0;
      if (u >= verts[n - 1].u) return n - 2;
    } else if (u >= verts[n - 1].u) return n - 1;
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (verts[mid].u <= u) lo = mid;
      else hi = mid;
    }
    return lo;
  };

  const at = (uRaw: number): RibbonSample => {
    const u = wrapU(uRaw);
    const i = segmentOf(u),
      a = verts[i],
      b = segEnd(i);
    const ua = a.u,
      ub = segU1(i);
    const f = ub > ua ? Math.min(1, Math.max(0, (u - ua) / (ub - ua))) : 0;
    const ha = vertHeading[i],
      hb = vertHeading[(i + 1) % n];
    const dh = Exact.atan2(Exact.sin(hb - ha), Exact.cos(hb - ha));
    return {
      x: a.x + (b.x - a.x) * f,
      z: a.z + (b.z - a.z) * f,
      y: a.y + (b.y - a.y) * f,
      heading: ha + dh * f,
      half: a.half + (b.half - a.half) * f,
    };
  };

  const pointAt = (u: number, lateral: number): Vec3 => {
    const c = at(u);
    return { x: c.x + Exact.cos(c.heading) * lateral, y: c.y, z: c.z - Exact.sin(c.heading) * lateral };
  };

  const nearest = (x: number, z: number, hintU?: number, window = 40): RibbonNearest => {
    let best = Infinity,
      bestSeg = 0,
      bestF = 0;
    const test = (i: number) => {
      const a = verts[i],
        b = segEnd(i);
      const abx = b.x - a.x,
        abz = b.z - a.z,
        l2 = abx * abx + abz * abz;
      let f = l2 > 0 ? ((x - a.x) * abx + (z - a.z) * abz) / l2 : 0;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      const dx = x - (a.x + abx * f),
        dz = z - (a.z + abz * f),
        d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        bestSeg = i;
        bestF = f;
      }
    };
    if (hintU === undefined) {
      for (let i = 0; i < segCount; i++) test(i);
    } else {
      const h = wrapU(hintU);
      const centre = segmentOf(h);
      test(centre);
      // Walk outward from the hint segment until the window (in stations) is covered.
      for (const dir of [-1, 1]) {
        let i = centre;
        for (let guard = 0; guard < segCount; guard++) {
          const next = closed ? (i + dir + segCount) % segCount : i + dir;
          if (next < 0 || next >= segCount) break;
          const nearU = dir === 1 ? verts[next].u : segU1(next);
          let du = Math.abs(nearU - h);
          if (closed) du = Math.min(du, period - u0 - du);
          if (du > window) break;
          test(next);
          i = next;
        }
      }
    }
    const a = verts[bestSeg];
    const ub = segU1(bestSeg);
    const u = a.u + (ub - a.u) * bestF;
    const c = at(u);
    const dx = x - c.x,
      dz = z - c.z;
    // lateral axis = (cos h, -sin h)
    const lateral = dx * Exact.cos(c.heading) - dz * Exact.sin(c.heading);
    return { u: closed ? wrapU(u) : u, lateral, distance: Math.sqrt(best) };
  };

  return {
    u0,
    u1,
    closed,
    at,
    pointAt,
    headingAt: (u) => at(u).heading,
    halfWidthAt: (u) => at(u).half,
    elevationAt: (u) => at(u).y,
    nearest,
  };
}
