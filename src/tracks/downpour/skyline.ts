// Downpour Drift: the skyline.
//
// Every building is planned from its lot (footprint, height, distance to the road) as a handful of simple
// solids: podiums, towers that step back as they rise, L-shaped blocks, twin towers with a skybridge, round and
// chamfered towers, slanted crowns, tapered shafts, low brick walk-ups. Near the road they also get what you
// see at street level: a ledge over the shopfronts, an entrance canopy, awnings, blade signs, and roof plant
// (lift houses, air handlers, water tanks, masts, the odd rooftop sign). Farther back only the silhouette is built.
//
// Performance: the whole city is two static meshes (towers; street level), each one draw call with its own
// material. A plain block costs 10 triangles and the city about 33,000. Nothing is animated on the CPU. Everything is seeded, so the
// city is identical on every load.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/downpourDriftLayout.ts';
import { mulberry32 } from '../../random.ts';

/** Height of the street-level storey (shopfronts and lobbies). Must match GF in the building shader. */
export const GF = 6.4;
/** Width of one shopfront bay. Must match BAY in the building shader. */
export const BAY = 7.2;
/**
 * Facade styles: window cell width and storey height in metres (must match styleOf() in the building shader).
 * 0 glass curtain wall, 1 ribbon windows, 2 concrete with punched windows, 3 vertical fins, 4 brick, 5 dark monolith.
 */
export const STYLES = [
  { cw: 2.3, fh: 3.1 },
  { cw: 1.7, fh: 3.5 },
  { cw: 3.0, fh: 3.3 },
  { cw: 1.5, fh: 3.6 },
  { cw: 2.7, fh: 3.2 },
  { cw: 2.0, fh: 3.4 },
] as const;
/** The podium's own grid (taller storeys, wider bays). */
export const PODIUM = { cw: 3.6, fh: 4.2 };
/** Solid band above the top row of windows. */
const PARAPET = 1.1;

/** What a piece of geometry is, for the shaders. */
export const KIND = { facade: 0, podium: 1, plain: 2, sign: 3 } as const;

export type Lot = {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  yaw: number;
  zone: number;
  seed: number;
  /** Distance from the lot's centre to the nearest road centre line, and that point. */
  dist: number;
  rx: number;
  rz: number;
};
export type SkylineLight = { x: number; y: number; z: number; kind: 'aircraft' | 'sign'; hue: number };
type P2 = [number, number];
type Face = { mx: number; mz: number; tx: number; tz: number; nx: number; nz: number; len: number };

/** Collects indexed triangles with the building shader's attributes. Positions and normals are in world space. */
class Mesher {
  pos: number[] = [];
  nor: number[] = [];
  fuv: number[] = [];
  dat: number[] = [];
  idx: number[] = [];
  private cx = 0;
  private cz = 0;
  private c = 1;
  private s = 0;
  private seed = 0;
  private zone = 0;
  private ks = 0;
  private param = 0;
  lot(x: number, z: number, yaw: number) {
    this.cx = x;
    this.cz = z;
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
  }
  /** `param`: for facades and podiums the height the storey grid starts at (0 = street level); for signs their base. */
  data(seed: number, zone: number, kind: number, style: number, param: number) {
    this.seed = seed;
    this.zone = zone;
    this.ks = kind * 8 + style;
    this.param = param;
  }
  world(lx: number, lz: number): P2 {
    return [this.cx + lx * this.c + lz * this.s, this.cz - lx * this.s + lz * this.c];
  }
  private dir(lx: number, lz: number): P2 {
    return [lx * this.c + lz * this.s, -lx * this.s + lz * this.c];
  }
  private vert(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    faceLen: number,
    top: number,
  ) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.fuv.push(u, y, faceLen, top);
    this.dat.push(this.seed, this.zone, this.ks, this.param);
    return this.pos.length / 3 - 1;
  }
  /**
   * A solid between a base outline at y0 and a top outline (same point count) at `yTop` (one height, or one per
   * corner for a slanted top). Outlines are in the lot's own axes (x across its width, z across its depth).
   * `smooth` shades it as one round wall with windows running unbroken round it; `front` (a direction in the lot's
   * axes) marks the wall facing that way as the one with the main entrance and returns where that wall is.
   */
  solid(
    base: P2[],
    top: P2[],
    y0: number,
    yTop: number | number[],
    o: { smooth?: boolean; cap?: boolean; front?: P2; cell?: number } = {},
  ): Face | null {
    const n = base.length,
      ys = (i: number) => (typeof yTop === 'number' ? yTop : yTop[i]);
    let topMax = -1e9;
    for (let i = 0; i < n; i++) topMax = Math.max(topMax, ys(i));
    let ax = 0,
      az = 0;
    for (const p of base) {
      ax += p[0];
      az += p[1];
    }
    ax /= n;
    az /= n;
    // which wall faces the road
    let best = -1,
      bestDot = -1e9;
    const edge = (i: number) => {
      const a = base[i],
        b = base[(i + 1) % n],
        ex = b[0] - a[0],
        ez = b[1] - a[1],
        len = Math.hypot(ex, ez) || 1e-6;
      let nx = ez / len,
        nz = -ex / len;
      if (nx * ((a[0] + b[0]) / 2 - ax) + nz * ((a[1] + b[1]) / 2 - az) < 0) {
        nx = -nx;
        nz = -nz;
      }
      return { a, b, len, nx, nz };
    };
    if (o.front)
      for (let i = 0; i < n; i++) {
        const e = edge(i),
          d = e.nx * o.front[0] + e.nz * o.front[1] + e.len * 0.002;
        if (d > bestDot) {
          bestDot = d;
          best = i;
        }
      }
    let perim = 0;
    const lens: number[] = [];
    for (let i = 0; i < n; i++) {
      const l = edge(i).len;
      lens.push(l);
      perim += l;
    }
    // a round wall carries a whole number of window cells
    const wrap = o.smooth && o.cell ? (Math.max(3, Math.round(perim / o.cell)) * o.cell) / perim : 1;
    let run = 0,
      face: Face | null = null;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        e = edge(i);
      const [wax, waz] = this.world(e.a[0], e.a[1]),
        [wbx, wbz] = this.world(e.b[0], e.b[1]);
      const [tax, taz] = this.world(top[i][0], top[i][1]),
        [tbx, tbz] = this.world(top[j][0], top[j][1]);
      const ya = ys(i),
        yb = ys(j);
      // outward normal of this wall (leaning back when the solid tapers)
      const [hx, hz] = this.dir(e.nx, e.nz);
      const inset =
        ((e.a[0] - top[i][0]) * e.nx +
          (e.a[1] - top[i][1]) * e.nz +
          (e.b[0] - top[j][0]) * e.nx +
          (e.b[1] - top[j][1]) * e.nz) /
        2;
      const rise = Math.max(0.01, (ya + yb) / 2 - y0),
        nl = Math.hypot(rise, inset) || 1;
      const fnx = (hx * rise) / nl,
        fny = inset / nl,
        fnz = (hz * rise) / nl;
      const N = (p: P2): [number, number, number] => {
        if (!o.smooth) return [fnx, fny, fnz];
        const rx = p[0] - ax,
          rz = p[1] - az,
          rl = Math.hypot(rx, rz) || 1,
          [sx, sz] = this.dir(rx / rl, rz / rl);
        return [(sx * rise) / nl, fny, (sz * rise) / nl];
      };
      // u runs along the shader's wall tangent (nz, -nx), so a shop's interior shifts the right way as you pass
      const flip = (wbx - wax) * hz - (wbz - waz) * hx < 0;
      const faceLen = o.smooth ? perim * wrap : e.len;
      const ua = o.smooth ? run * wrap : flip ? e.len : 0,
        ub = o.smooth ? (run + e.len) * wrap : flip ? 0 : e.len;
      const L = i === best ? -faceLen : faceLen;
      const na = N(e.a),
        nb = N(e.b);
      const v0 = this.vert(wax, y0, waz, na[0], na[1], na[2], ua, L, topMax),
        v1 = this.vert(wbx, y0, wbz, nb[0], nb[1], nb[2], ub, L, topMax);
      const v2 = this.vert(tbx, yb, tbz, nb[0], nb[1], nb[2], ub, L, topMax),
        v3 = this.vert(tax, ya, taz, na[0], na[1], na[2], ua, L, topMax);
      // wind it so the front faces outward
      const ux = wbx - wax,
        uz = wbz - waz,
        vy = ya - y0,
        vx = tax - wax,
        vz = taz - waz;
      const cxn = -uz * vy,
        czn = ux * vy,
        cyn = uz * vx - ux * vz;
      if (cxn * hx + czn * hz + cyn * 0 > 0) this.idx.push(v0, v1, v2, v0, v2, v3);
      else this.idx.push(v0, v2, v1, v0, v3, v2);
      if (i === best) {
        const [tx, tz] = [hz, -hx];
        face = { mx: (wax + wbx) / 2, mz: (waz + wbz) / 2, tx, tz, nx: hx, nz: hz, len: e.len };
      }
      run += e.len;
    }
    if (o.cap !== false) {
      // the roof: a fan (the outlines are convex), facing up
      const w0 = this.world(top[0][0], top[0][1]),
        w1 = this.world(top[1][0], top[1][1]),
        w2 = this.world(top[2][0], top[2][1]);
      const e1 = [w1[0] - w0[0], ys(1) - ys(0), w1[1] - w0[1]],
        e2 = [w2[0] - w0[0], ys(2) - ys(0), w2[1] - w0[1]];
      let nx = e1[1] * e2[2] - e1[2] * e2[1],
        ny = e1[2] * e2[0] - e1[0] * e2[2],
        nz = e1[0] * e2[1] - e1[1] * e2[0];
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const up = ny >= 0;
      if (!up) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const vs = top.map((p, i) => {
        const [x, z] = this.world(p[0], p[1]);
        return this.vert(x, ys(i), z, nx, ny, nz, 0, 0, topMax);
      });
      for (let i = 1; i < n - 1; i++) {
        if (up) this.idx.push(vs[0], vs[i], vs[i + 1]);
        else this.idx.push(vs[0], vs[i + 1], vs[i]);
      }
    }
    return face;
  }
  /** The underside of a canopy or bridge (a rectangle in the lot's axes), facing down. */
  soffit(pts: P2[], y: number) {
    const vs = pts.map((p) => {
      const [x, z] = this.world(p[0], p[1]);
      return this.vert(x, y, z, 0, -1, 0, 0, 0, y);
    });
    const a = this.world(pts[0][0], pts[0][1]),
      b = this.world(pts[1][0], pts[1][1]),
      c = this.world(pts[2][0], pts[2][1]);
    const ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    for (let i = 1; i < pts.length - 1; i++) {
      if (ny < 0) this.idx.push(vs[0], vs[i], vs[i + 1]);
      else this.idx.push(vs[0], vs[i + 1], vs[i]);
    }
  }
  get triangles() {
    return this.idx.length / 3;
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    const n8 = new Int8Array(this.nor.length);
    for (let i = 0; i < n8.length; i++) n8[i] = Math.round(Math.max(-1, Math.min(1, this.nor[i])) * 127);
    g.setAttribute('normal', new THREE.BufferAttribute(n8, 3, true));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.fuv, 4));
    g.setAttribute('aData', new THREE.Float32BufferAttribute(this.dat, 4));
    const count = this.pos.length / 3;
    g.setIndex(
      count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1),
    );
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

const rect = (cx: number, cz: number, w: number, d: number): P2[] => [
  [cx - w / 2, cz - d / 2],
  [cx + w / 2, cz - d / 2],
  [cx + w / 2, cz + d / 2],
  [cx - w / 2, cz + d / 2],
];
const scaled = (pts: P2[], k: number): P2[] => {
  let ax = 0,
    az = 0;
  for (const p of pts) {
    ax += p[0];
    az += p[1];
  }
  ax /= pts.length;
  az /= pts.length;
  return pts.map((p) => [ax + (p[0] - ax) * k, az + (p[1] - az) * k]);
};
const ring = (cx: number, cz: number, rx: number, rz: number, n: number): P2[] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cz + Math.sin(a) * rz] as P2;
  });
const chamfered = (cx: number, cz: number, w: number, d: number, c: number): P2[] => {
  const x = w / 2,
    z = d / 2;
  return [
    [cx - x + c, cz - z],
    [cx + x - c, cz - z],
    [cx + x, cz - z + c],
    [cx + x, cz + z - c],
    [cx + x - c, cz + z],
    [cx - x + c, cz + z],
    [cx - x, cz + z - c],
    [cx - x, cz - z + c],
  ];
};
/** A rectangle given by its centre, the unit tangent it runs along, and its size along and across that tangent. */
const along = (cx: number, cz: number, tx: number, tz: number, len: number, depth: number): P2[] => {
  const nx = tz,
    nz = -tx,
    a = len / 2,
    b = depth / 2;
  return [
    [cx - tx * a - nx * b, cz - tz * a - nz * b],
    [cx + tx * a - nx * b, cz + tz * a - nz * b],
    [cx + tx * a + nx * b, cz + tz * a + nz * b],
    [cx - tx * a + nx * b, cz - tz * a + nz * b],
  ];
};

/** Top of a windowed part that starts at `base` and should end near `want`: whole storeys plus the parapet. */
function storeyTop(base: number, want: number, fh: number, minFloors = 1) {
  const start = base <= 0 ? GF : base;
  return start + Math.max(minFloors, Math.round((want - start - PARAPET) / fh)) * fh + PARAPET;
}
/** Where the lobby bay sits along a street wall of this length (metres from the wall's start), or null if it has no bays. */
export function lobbyAt(faceLen: number): number | null {
  const nb = Math.floor((faceLen - 1.6) / BAY + 0.001);
  if (nb < 1) return null;
  return (faceLen - nb * BAY) / 2 + (Math.floor(nb / 2) + 0.5) * BAY;
}

type Level = 0 | 1 | 2;
type Roof = { cx: number; cz: number; w: number; d: number; y: number };

/** Plan one building and write it. Returns its roofs (highest first) for the caller's bookkeeping. */
function plan(m: Mesher, sm: Mesher, lot: Lot, lvl: Level, lights: SkylineLight[], stats: Record<string, number>) {
  const r = mulberry32(Math.floor(lot.seed * 1e9) ^ 0x5bd1e995);
  const pick = <T>(items: Array<[T, number]>): T => {
    let t = 0;
    for (const [, w] of items) t += w;
    let k = r() * t;
    for (const [v, w] of items) {
      k -= w;
      if (k <= 0) return v;
    }
    return items[items.length - 1][0];
  };
  const { w, d, zone, seed } = lot;
  let h = lot.h;
  const tall = h > 110,
    low = h < 46;
  // direction to the road in the lot's own axes
  const c = Math.cos(lot.yaw),
    s = Math.sin(lot.yaw),
    gx = lot.rx - lot.x,
    gz = lot.rz - lot.z;
  const front: P2 = [gx * c - gz * s, gx * s + gz * c];
  m.lot(lot.x, lot.z, lot.yaw);
  sm.lot(lot.x, lot.z, lot.yaw);

  let style: number = tall
    ? pick([
        [0, 34],
        [3, 20],
        [5, 20],
        [1, 16],
        [2, 10],
      ])
    : low
      ? pick([
          [4, 34],
          [2, 30],
          [1, 16],
          [0, 20],
        ])
      : pick([
          [0, 24],
          [1, 22],
          [2, 20],
          [3, 13],
          [4, 11],
          [5, 10],
        ]);
  const recipe = pick<string>([
    ['slab', low ? 18 : 11],
    ['podium', 22],
    ['setback', tall ? 22 : h > 60 ? 12 : 0],
    ['lplan', w > 21 && d > 21 ? 11 : 0],
    ['twin', w > 25 && h > 70 ? 8 : 0],
    ['round', h > 50 ? 6 : 0],
    ['octagon', 8],
    ['wedge', h > 70 ? 7 : 0],
    ['taper', h > 90 ? 6 : 0],
    ['annex', w > 20 ? 10 : 0],
    ['lowrise', lot.dist < 150 && h < 72 ? 18 : 0],
  ]);
  stats[recipe] = (stats[recipe] ?? 0) + 1;
  if (recipe === 'lowrise') {
    h = 13 + r() * 12;
    style = r() < 0.6 ? 4 : 2;
  }
  const S = STYLES[style],
    fh = S.fh;
  const roofs: Roof[] = [];
  const st = { face: null as Face | null, top: GF, ledge: 0 };
  /**
   * A windowed solid. One that stands on the ground near the road is cut at the top of its street-level storey:
   * the shopfront band goes to the street mesh (its own, costlier shader), the rest to the towers.
   */
  const walls = (
    kind: number,
    sty: number,
    pts: P2[],
    top: P2[],
    y0: number,
    y1: number | number[],
    smooth?: boolean,
  ): Face | null => {
    const cell = kind === KIND.podium ? PODIUM.cw : STYLES[sty].cw;
    if (y0 <= 0 && lvl >= 1 && typeof y1 === 'number') {
      const k = GF / y1,
        mid = pts.map((p, i): P2 => [p[0] + (top[i][0] - p[0]) * k, p[1] + (top[i][1] - p[1]) * k]);
      sm.data(seed, zone, kind, sty, 0);
      const f = sm.solid(pts, mid, 0, GF, { smooth, cell, front, cap: false });
      m.data(seed, zone, kind, sty, 0);
      m.solid(mid, top, GF, y1, { smooth, cell });
      return f;
    }
    m.data(seed, zone, kind, sty, y0);
    return m.solid(pts, top, y0, y1, { smooth, cell, front: y0 <= 0 ? front : undefined });
  };
  const facade = (
    pts: P2[],
    top: P2[],
    y0: number,
    y1: number | number[],
    opt: { smooth?: boolean; st?: number } = {},
  ) => {
    const sty = opt.st ?? style;
    const f = walls(KIND.facade, sty, pts, top, y0, y1, opt.smooth);
    if (y0 <= 0 && f && (!st.face || f.len > st.face.len * 1.3)) st.face = f;
    return f;
  };
  const podium = (ph: number) => {
    const f = walls(KIND.podium, style === 4 || r() < 0.3 ? 4 : 2, rect(0, 0, w, d), rect(0, 0, w, d), 0, ph);
    if (f) st.face = f;
    st.top = ph;
    st.ledge = ph;
  };
  const podiumHeight = () => GF + Math.floor(r() * 3.4) * PODIUM.fh + 0.9;
  const plain = (pts: P2[], y0: number, y1: number | number[], top = pts, glow = 0) => {
    m.data(seed, zone, KIND.plain, 0, glow);
    m.solid(pts, top, y0, y1);
  };

  switch (recipe) {
    case 'slab':
    case 'lowrise': {
      const top = storeyTop(0, h, fh);
      if (recipe === 'lowrise' && w > 24 && r() < 0.5) {
        // two walk-ups sharing a party wall, a storey apart
        const k = 0.42 + r() * 0.16,
          wa = w * k,
          top2 = storeyTop(0, h + (r() < 0.5 ? -fh : fh) * 1.02, fh);
        facade(rect(-w / 2 + wa / 2, 0, wa, d), rect(-w / 2 + wa / 2, 0, wa, d), 0, top);
        facade(
          rect(w / 2 - (w - wa) / 2, 0, w - wa, d * 0.92),
          rect(w / 2 - (w - wa) / 2, 0, w - wa, d * 0.92),
          0,
          top2,
          { st: style === 4 ? 2 : 4 },
        );
        roofs.push(
          { cx: -w / 2 + wa / 2, cz: 0, w: wa, d, y: top },
          { cx: w / 2 - (w - wa) / 2, cz: 0, w: w - wa, d: d * 0.92, y: top2 },
        );
      } else {
        facade(rect(0, 0, w, d), rect(0, 0, w, d), 0, top);
        roofs.push({ cx: 0, cz: 0, w, d, y: top });
      }
      break;
    }
    case 'podium': {
      const ph = podiumHeight();
      podium(ph);
      const tw = w * (0.6 + r() * 0.22),
        td = d * (0.6 + r() * 0.22);
      const ox =
          ((w - tw) / 2) *
          pick([
            [-1, 1],
            [0, 1.4],
            [1, 1],
          ]),
        oz =
          ((d - td) / 2) *
          pick([
            [-1, 1],
            [0, 1.4],
            [1, 1],
          ]);
      const top = storeyTop(ph, Math.max(h, ph + fh * 3), fh);
      facade(rect(ox, oz, tw, td), rect(ox, oz, tw, td), ph, top);
      roofs.push({ cx: ox, cz: oz, w: tw, d: td, y: top });
      break;
    }
    case 'setback': {
      const h1 = storeyTop(0, h * (0.42 + r() * 0.16), fh),
        s2 = 0.72 + r() * 0.12,
        s3 = 0.48 + r() * 0.14;
      const h2 = storeyTop(h1, Math.max(h1 + fh * 2, h * (0.76 + r() * 0.12)), fh),
        h3 = storeyTop(h2, Math.max(h2 + fh * 2, h), fh);
      facade(rect(0, 0, w, d), rect(0, 0, w, d), 0, h1);
      facade(rect(0, 0, w * s2, d * s2), rect(0, 0, w * s2, d * s2), h1, h2);
      facade(rect(0, 0, w * s3, d * s3), rect(0, 0, w * s3, d * s3), h2, h3);
      roofs.push({ cx: 0, cz: 0, w: w * s3, d: d * s3, y: h3 });
      if (h > 120 && r() < 0.65) {
        // a stepped crown and a spire
        const cw = w * s3 * 0.55,
          cd = d * s3 * 0.55,
          ch = 5 + r() * 6;
        plain(rect(0, 0, cw, cd), h3, h3 + ch, scaled(rect(0, 0, cw, cd), 0.35));
        const sp = 14 + r() * 22;
        plain(rect(0, 0, 1.1, 1.1), h3 + ch, h3 + ch + sp, scaled(rect(0, 0, 1.1, 1.1), 0.3));
        roofs[0] = { ...roofs[0], y: h3 + ch + sp, w: 0, d: 0 };
      }
      break;
    }
    case 'lplan': {
      const dA = d * (0.4 + r() * 0.14),
        wB = w * (0.4 + r() * 0.16),
        side = r() < 0.5 ? -1 : 1;
      const topA = storeyTop(0, h, fh),
        topB = storeyTop(0, Math.max(GF + fh * 2, h * (0.5 + r() * 0.32)), fh);
      // the long wing along the back of the lot, the short one reaching toward the front
      facade(rect(0, -d / 2 + dA / 2, w, dA), rect(0, -d / 2 + dA / 2, w, dA), 0, topA);
      facade(
        rect(side * (w / 2 - wB / 2), dA / 2, wB, d - dA),
        rect(side * (w / 2 - wB / 2), dA / 2, wB, d - dA),
        0,
        topB,
      );
      roofs.push(
        { cx: 0, cz: -d / 2 + dA / 2, w, d: dA, y: topA },
        { cx: side * (w / 2 - wB / 2), cz: dA / 2, w: wB, d: d - dA, y: topB },
      );
      break;
    }
    case 'twin': {
      const ph = podiumHeight();
      podium(ph);
      const tw = w * (0.34 + r() * 0.05),
        td = d * (0.6 + r() * 0.2),
        ox = w / 2 - tw / 2 - 0.6;
      const topA = storeyTop(ph, h, fh),
        topB = storeyTop(ph, h * (0.78 + r() * 0.2), fh);
      facade(rect(-ox, 0, tw, td), rect(-ox, 0, tw, td), ph, topA);
      facade(rect(ox, 0, tw, td), rect(ox, 0, tw, td), ph, topB);
      roofs.push({ cx: -ox, cz: 0, w: tw, d: td, y: topA }, { cx: ox, cz: 0, w: tw, d: td, y: topB });
      if (lvl >= 1) {
        // a glazed skybridge between the towers
        const gap = 2 * ox - tw,
          by = ph + Math.round(((Math.min(topA, topB) - ph) * (0.4 + r() * 0.3)) / fh) * fh,
          bt = by + fh * 2 + 0.5,
          bd = td * 0.34;
        m.data(seed, zone, KIND.facade, style, by);
        m.solid(rect(0, 0, gap + 0.5, bd), rect(0, 0, gap + 0.5, bd), by, bt);
        sm.data(seed, zone, KIND.plain, 0, 1);
        sm.soffit(rect(0, 0, gap, bd), by);
      }
      break;
    }
    case 'round': {
      const ph = podiumHeight();
      podium(ph);
      const rad = Math.min(w, d) * 0.5 * (0.76 + r() * 0.12),
        seg = lvl === 0 ? 10 : lvl === 1 ? 14 : 18;
      const top = storeyTop(ph, Math.max(h, ph + fh * 4), fh);
      const pts = ring(0, 0, rad, rad, seg);
      facade(pts, pts, ph, top, { smooth: true });
      if (lvl >= 1) {
        // a crown ring and the plant drum inside it
        const crown = ring(0, 0, rad * 1.07, rad * 1.07, seg);
        plain(crown, top, top + 1.1);
        const drum = ring(0, 0, rad * 0.45, rad * 0.45, 8);
        plain(drum, top + 1.1, top + 4.6);
      }
      roofs.push({ cx: 0, cz: 0, w: 0, d: 0, y: top + (lvl >= 1 ? 4.6 : 0) });
      break;
    }
    case 'octagon': {
      const onPodium = r() < 0.4,
        ph = onPodium ? podiumHeight() : 0;
      if (onPodium) podium(ph);
      const k = onPodium ? 0.8 : 1,
        cw = w * k,
        cd = d * k,
        ch = Math.min(cw, cd) * (0.18 + r() * 0.12);
      const top = storeyTop(ph, Math.max(h, ph + fh * 3), fh);
      const pts = chamfered(0, 0, cw, cd, ch);
      facade(pts, pts, ph, top);
      roofs.push({ cx: 0, cz: 0, w: cw - 2 * ch, d: cd - 2 * ch, y: top });
      break;
    }
    case 'wedge': {
      const hb = storeyTop(0, h * 0.82, fh),
        rise = Math.max(6, h - hb),
        lo = hb + 0.6,
        hi = hb + rise;
      facade(rect(0, 0, w, d), rect(0, 0, w, d), 0, hb);
      // a glazed crown whose roof slopes across the block (windows follow it up)
      const alongX = r() < 0.5,
        flipS = r() < 0.5;
      const ysTop = rect(0, 0, w, d).map((p) => {
        const t = alongX ? p[0] / w + 0.5 : p[1] / d + 0.5;
        return flipS ? lo + (hi - lo) * (1 - t) : lo + (hi - lo) * t;
      });
      m.data(seed, zone, KIND.facade, style, hb);
      m.solid(rect(0, 0, w, d), rect(0, 0, w, d), hb, ysTop);
      roofs.push({ cx: 0, cz: 0, w: 0, d: 0, y: hi });
      break;
    }
    case 'taper': {
      const k = 0.66 + r() * 0.14,
        top = storeyTop(0, h, fh);
      facade(rect(0, 0, w, d), rect(0, 0, w * k, d * k), 0, top);
      roofs.push({ cx: 0, cz: 0, w: w * k, d: d * k, y: top });
      break;
    }
    case 'annex': {
      const k = 0.6 + r() * 0.12,
        tw = w * k,
        aw = w - tw,
        side = r() < 0.5 ? -1 : 1,
        ad = d * (0.7 + r() * 0.3);
      const top = storeyTop(0, h, fh),
        stA = r() < 0.45 ? (style === 4 ? 2 : 4) : style;
      const atop = storeyTop(0, Math.max(GF + STYLES[stA].fh * 2, h * (0.24 + r() * 0.26)), STYLES[stA].fh);
      facade(rect(side * (w / 2 - tw / 2), 0, tw, d), rect(side * (w / 2 - tw / 2), 0, tw, d), 0, top);
      const az = ((d - ad) / 2) * (r() < 0.5 ? -1 : 1),
        ann = rect(-side * (w / 2 - aw / 2), az, aw, ad);
      facade(ann, ann, 0, atop, { st: stA });
      roofs.push({ cx: -side * (w / 2 - aw / 2), cz: az, w: aw, d: ad, y: atop });
      roofs.push({ cx: side * (w / 2 - tw / 2), cz: 0, w: tw, d, y: top });
      break;
    }
  }
  roofs.sort((a, b) => b.y - a.y);

  // ---- roof plant (not on the far towers: it would never be seen)
  if (lvl >= 1)
    for (const [k, rf] of roofs.entries()) {
      if (rf.w < 6 || rf.d < 6) continue;
      const pw = rf.w * (0.3 + r() * 0.25),
        pd = rf.d * (0.3 + r() * 0.25),
        px = rf.cx + (rf.w - pw) * (r() - 0.5) * 0.6,
        pz = rf.cz + (rf.d - pd) * (r() - 0.5) * 0.6,
        pht = 3 + r() * 2.6;
      plain(rect(px, pz, pw, pd), rf.y, rf.y + pht);
      if (lvl < 2) continue;
      for (let i = 0, n = Math.floor(r() * 3); i < n; i++) {
        const aw = 2 + r() * 1.6,
          ad = 1.6 + r() * 1.2,
          ax = rf.cx + (rf.w - aw - 1.5) * (r() - 0.5),
          az = rf.cz + (rf.d - ad - 1.5) * (r() - 0.5);
        if (Math.abs(ax - px) < (aw + pw) / 2 && Math.abs(az - pz) < (ad + pd) / 2) continue;
        plain(rect(ax, az, aw, ad), rf.y, rf.y + 1.3 + r() * 0.8);
      }
      if (k === 0 && (style === 4 || style === 2) && h < 75 && r() < 0.6) {
        // a water tank on a stand
        const tx = rf.cx + (rf.w / 2 - 2.6) * (r() < 0.5 ? -1 : 1),
          tz = rf.cz + (rf.d / 2 - 2.6) * (r() < 0.5 ? -1 : 1);
        plain(rect(tx, tz, 2.4, 2.4), rf.y, rf.y + 2.2);
        const tank = ring(tx, tz, 1.75, 1.75, 8);
        plain(tank, rf.y + 2.2, rf.y + 5.4);
        plain(tank, rf.y + 5.4, rf.y + 6.5, scaled(tank, 0.12));
      }
      if (k === 0 && h > 55 && h <= 150 && r() < 0.4) {
        const mh = 7 + r() * 13;
        plain(rect(px, pz, 0.45, 0.45), rf.y + pht, rf.y + pht + mh);
      }
    }
  // ---- aircraft warning lights (and their masts) on the tallest towers
  if (lot.h > 150) {
    const rf = roofs[0];
    let y = rf.y;
    if (rf.w > 0) {
      const mh = 9 + r() * 12;
      plain(rect(rf.cx, rf.cz, 0.6, 0.6), y, y + mh);
      y += mh;
    }
    const [x, z] = m.world(rf.cx, rf.cz);
    lights.push({ x, y: y + 1.2, z, kind: 'aircraft', hue: 0 });
  }

  // ---- street level, where the road can see it
  if (lvl >= 2 && st.face) {
    const f: Face = st.face;
    // work in the lot's axes again: the face's midpoint, tangent and normal
    const toLocal = (x: number, z: number): P2 => {
      const dx = x - lot.x,
        dz = z - lot.z;
      return [dx * c - dz * s, dx * s + dz * c];
    };
    const mid = toLocal(f.mx, f.mz),
      t = toLocal(lot.x + f.tx, lot.z + f.tz),
      nrm = toLocal(lot.x + f.nx, lot.z + f.nz);
    const at = (u: number, out: number): P2 => [
      mid[0] + t[0] * (u - f.len / 2) + nrm[0] * out,
      mid[1] + t[1] * (u - f.len / 2) + nrm[1] * out,
    ];
    // a ledge over the shopfronts (round the whole block when it stands on a podium)
    if (st.ledge > 0) {
      m.data(seed, zone, KIND.plain, 0, 0);
      m.solid(rect(0, 0, w + 1, d + 1), rect(0, 0, w + 1, d + 1), st.ledge - 0.3, st.ledge + 0.3);
      m.soffit(rect(0, 0, w + 1, d + 1), st.ledge - 0.3);
    }
    const lobby = lobbyAt(f.len);
    const canopy = (u: number, len: number, depth: number, y: number, thick: number) => {
      const [cx, cz] = at(u, depth / 2 - 0.05);
      sm.data(seed, zone, KIND.plain, 0, 1);
      const pts = along(cx, cz, t[0], t[1], len, depth);
      sm.solid(pts, pts, y, y + thick);
      sm.soffit(pts, y);
    };
    if (lobby !== null) {
      // the entrance canopy over the lobby doors
      canopy(lobby, BAY * 0.86, 2.3 + r() * 0.8, 4.25, 0.38);
      // awnings over some of the shops
      const nb = Math.floor((f.len - 1.6) / BAY + 0.001),
        m0 = (f.len - nb * BAY) / 2,
        lb = Math.floor(nb / 2);
      for (let i = 0; i < nb; i++)
        if (i !== lb && r() < 0.42) canopy(m0 + (i + 0.5) * BAY, BAY * 0.78, 1.25, 4.05, 0.16);
    }
    if (r() < (st.top > GF + 3 ? 0.42 : 0.22)) {
      // a blade sign standing off the wall near a corner
      const sh = 5 + r() * 6,
        y0 = GF + 0.8 + r() * 1.5,
        u = r() < 0.5 ? 1.4 : f.len - 1.4;
      const [cx, cz] = at(u, 0.95);
      sm.data(seed, zone, KIND.sign, 0, y0);
      const pts = along(cx, cz, nrm[0], nrm[1], 1.5, 0.34);
      sm.solid(pts, pts, y0, y0 + sh);
      const [wx, wz] = m.world(cx, cz);
      lights.push({ x: wx, y: y0 + sh / 2, z: wz, kind: 'sign', hue: seed });
    }
    const rf = roofs[roofs.length - 1];
    if (rf && rf.y < 70 && rf.w > 12 && r() < 0.24) {
      // a rooftop sign on a frame, facing the road
      const bw = Math.min(rf.w, rf.d) * (0.55 + r() * 0.25),
        bh = 3.4 + r() * 2.2,
        y0 = rf.y + 1.6;
      // on the roof edge nearest the road, running along that edge
      const ax = Math.abs(nrm[0]) > Math.abs(nrm[1]),
        sg = Math.sign(ax ? nrm[0] : nrm[1]) || 1;
      const cx = ax ? rf.cx + sg * (rf.w / 2 - 0.9) : rf.cx,
        cz = ax ? rf.cz : rf.cz + sg * (rf.d / 2 - 0.9);
      const run: P2 = ax ? [0, 1] : [1, 0];
      sm.data(seed, zone, KIND.sign, 1, y0);
      const pts = along(cx, cz, run[0], run[1], bw, 0.4);
      sm.solid(pts, pts, y0, y0 + bh);
      for (const sx of [-0.36, 0.36])
        plain(along(cx + run[0] * bw * sx, cz + run[1] * bw * sx, run[0], run[1], 0.3, 0.3), rf.y, y0);
      const [wx, wz] = m.world(cx, cz);
      lights.push({ x: wx, y: y0 + bh / 2, z: wz, kind: 'sign', hue: seed });
    }
  }
}

/**
 * Where the city's blocks stand: a jittered 40 m grid out to 380 m from the road, each lot kept clear of both
 * roads (its whole bounding circle plus `SETBACK`), of the service alley's wall blocks, and of whatever `keepOut`
 * guards (the landmarks). Blocks are low beside the road and climb with distance. `zoneAt` gives the district
 * of a stretch of road (it steers the neon colours).
 */
export const SETBACK = 4;
export function planLots(zoneAt: (u: number) => number, keepOut: (x: number, z: number, r: number) => boolean): Lot[] {
  const MAIN = L.MAIN_RIBBON,
    DECK = L.DECK_RIBBON,
    M = L.MARKS;
  let minX = 1e9,
    maxX = -1e9,
    minZ = 1e9,
    maxZ = -1e9;
  for (let u = 0; u < L.LENGTH; u += 10) {
    const p = MAIN.at(u);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const rand = mulberry32(2026),
    STEP = 40;
  const lots: Lot[] = [];
  for (let x = minX - 320; x < maxX + 320; x += STEP)
    for (let z = minZ - 320; z < maxZ + 320; z += STEP) {
      const px = x + (rand() - 0.5) * STEP * 0.55,
        pz = z + (rand() - 0.5) * STEP * 0.55;
      const w = 16 + rand() * 18,
        d = 16 + rand() * 18,
        r = Math.hypot(w, d) / 2;
      const n = MAIN.nearest(px, pz);
      if (n.distance > 380) continue;
      if (n.distance < L.HALF_WIDE + L.RAIL_OFFSET + r + SETBACK) continue;
      const dd = DECK.nearest(px, pz);
      if (dd.u >= L.DECK_START_U - 4 && dd.u <= L.MERGE_END_U + 4 && dd.distance < L.HALF_DECK + r + SETBACK) continue;
      if (keepOut(px, pz, r + 6)) continue;
      if (n.u > M.squeeze - 40 && n.u < M.finalRun + 14 && n.distance < L.HALF_SQUEEZE + L.RAIL_OFFSET + 9.5 + r)
        continue; // the alley's solid wall blocks
      const t = Math.min(1, Math.max(0, (n.distance - 30) / 220));
      const h = 24 + rand() * 34 + t * (40 + rand() * 170);
      const c = MAIN.pointAt(n.u, 0);
      lots.push({
        x: px,
        z: pz,
        w,
        d,
        h,
        yaw: MAIN.headingAt(n.u) + (rand() < 0.5 ? 0 : Math.PI / 2),
        zone: zoneAt(n.u),
        seed: rand(),
        dist: n.distance,
        rx: c.x,
        rz: c.z,
      });
    }
  return lots;
}

/**
 * Build the city on these lots: the towers (one mesh) and the street level (one mesh), each with its own
 * material. Returns both, the lights to draw as halos, and what was built.
 *
 * The blocks are written nearest-the-road first. The camera is always on the road, so the buildings that hide
 * the others are drawn before them and the hidden ones are rejected by the depth test before their pixels are shaded.
 */
export function buildSkyline(lots: Lot[], towerMaterial: THREE.Material, streetMaterial: THREE.Material) {
  const towers = new Mesher(),
    street = new Mesher();
  const lights: SkylineLight[] = [];
  const stats: Record<string, number> = {};
  for (const lot of [...lots].sort((a, b) => a.dist - b.dist)) {
    // how much to build: everything on the blocks that line the road, shopfronts and roof plant on the next rows,
    // only the silhouette beyond
    const lvl: Level = lot.dist < 105 ? 2 : lot.dist < 200 ? 1 : 0;
    plan(towers, street, lot, lvl, lights, stats);
  }
  const group = new THREE.Group();
  group.name = 'skyline';
  for (const [name, m, mat] of [
    ['towers', towers, towerMaterial],
    ['street-level', street, streetMaterial],
  ] as const) {
    const mesh = new THREE.Mesh(m.build(), mat);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.frustumCulled = false; // the city surrounds the track: always in view
    group.add(mesh);
  }
  return {
    group,
    lights,
    stats: { ...stats, lots: lots.length, towerTriangles: towers.triangles, streetTriangles: street.triangles },
  };
}
