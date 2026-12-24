import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as L from './layout.ts';

/** 2D cross-section point: x = lateral (m, + = away from road centre for walls), y = up (m). */
export type P2 = readonly [number, number];

/**
 * Turn a polyline profile into vertices with per-vertex 2D normals.
 * Corners sharper than `crease` radians are split so they shade hard;
 * gentle corners (bevels, rounds) are smoothed.
 */
export function profileWithNormals(points: readonly P2[], closed: boolean, crease = 0.6) {
  const n = points.length;
  const segN: Array<[number, number]> = [];
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i],
      b = points[(i + 1) % n];
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      l = Math.hypot(dx, dy) || 1;
    // left normal (-dy,dx): road profiles walk from the road side outward/upward
    segN.push([-dy / l, dx / l]);
  }
  const out: Array<{ p: P2; n: [number, number]; u: number }> = [];
  let u = 0;
  for (let i = 0; i < n + (closed ? 1 : 0); i++) {
    const idx = i % n;
    if (i > 0) u += Math.hypot(points[idx][0] - points[i - 1][0], points[idx][1] - points[i - 1][1]);
    const prev = i === 0 ? (closed ? segN[segCount - 1] : null) : segN[i - 1];
    const next = i >= segCount ? (closed ? segN[0] : null) : segN[i];
    if (prev && next) {
      const dot = prev[0] * next[0] + prev[1] * next[1];
      if (Math.acos(Math.max(-1, Math.min(1, dot))) > crease) {
        out.push({ p: points[idx], n: prev, u });
        out.push({ p: points[idx], n: next, u });
        continue;
      }
      const nx = prev[0] + next[0],
        ny = prev[1] + next[1],
        l = Math.hypot(nx, ny) || 1;
      out.push({ p: points[idx], n: [nx / l, ny / l], u });
    } else {
      out.push({ p: points[idx], n: (prev ?? next)!, u });
    }
  }
  return out;
}

export type SweepOptions = {
  s0: number;
  s1: number;
  /** longitudinal step (m) */
  step?: number;
  profile: readonly P2[];
  closedProfile?: boolean;
  /** -1 = left side, +1 = right side, 0 = centred (x used as signed lateral). */
  side?: -1 | 0 | 1;
  /** lateral anchor of the profile origin (signed, unsided) */
  anchor?: (s: number) => number;
  /** vertical anchor: default road elevation */
  base?: (s: number) => number;
  /** metres of profile per U unit / metres along per V unit */
  uScale?: number;
  vScale?: number;
  crease?: number;
  /** optional vertex color callback */
  color?: (s: number, px: number, py: number) => [number, number, number];
};

/** Sweep a 2D profile along the centreline. */
export function sweep(o: SweepOptions): THREE.BufferGeometry {
  const step = o.step ?? 2;
  const side = o.side ?? 0;
  const prof = profileWithNormals(o.profile, !!o.closedProfile, o.crease ?? 0.6);
  const rings = Math.max(1, Math.ceil((o.s1 - o.s0) / step));
  const m = prof.length;
  const pos = new Float32Array((rings + 1) * m * 3);
  const nor = new Float32Array((rings + 1) * m * 3);
  const uv = new Float32Array((rings + 1) * m * 2);
  const col = o.color ? new Float32Array((rings + 1) * m * 3) : null;
  const uS = o.uScale ?? 1,
    vS = o.vScale ?? 1;
  const sx = side === 0 ? 1 : side;
  for (let r = 0; r <= rings; r++) {
    const s = o.s0 + ((o.s1 - o.s0) * r) / rings;
    const f = L.sample(s);
    const lat0 = o.anchor ? o.anchor(s) : 0;
    const y0 = o.base ? o.base(s) : f.y;
    for (let k = 0; k < m; k++) {
      const { p, n, u } = prof[k];
      const lat = lat0 + sx * p[0];
      const i3 = (r * m + k) * 3;
      pos[i3] = f.x + f.rx * lat;
      pos[i3 + 1] = y0 + p[1];
      pos[i3 + 2] = f.z + f.rz * lat;
      const nl = sx * n[0];
      nor[i3] = f.rx * nl;
      nor[i3 + 1] = n[1];
      nor[i3 + 2] = f.rz * nl;
      uv[(r * m + k) * 2] = u / uS;
      uv[(r * m + k) * 2 + 1] = s / vS;
      if (col) {
        const c = o.color!(s, p[0], p[1]);
        col[i3] = c[0];
        col[i3 + 1] = c[1];
        col[i3 + 2] = c[2];
      }
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings; r++) {
    for (let k = 0; k < m - 1; k++) {
      // skip zero-length segments created by crease duplication
      const a = r * m + k,
        b = a + 1,
        c = a + m,
        d = c + 1;
      if (prof[k].p === prof[k + 1].p) continue;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  fixWinding(g);
  return g;
}

/** Make index winding agree with the stored normals (majority vote). */
export function fixWinding(g: THREE.BufferGeometry): void {
  const idx = g.getIndex();
  if (!idx) return;
  const p = g.getAttribute('position'),
    n = g.getAttribute('normal');
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    fn = new THREE.Vector3(),
    vn = new THREE.Vector3();
  let agree = 0,
    disagree = 0;
  const count = idx.count;
  const stride = Math.max(3, Math.floor(count / 3 / 60) * 3);
  for (let i = 0; i + 2 < count; i += stride) {
    a.fromBufferAttribute(p, idx.getX(i));
    b.fromBufferAttribute(p, idx.getX(i + 1));
    c.fromBufferAttribute(p, idx.getX(i + 2));
    fn.subVectors(b, a).cross(c.sub(a));
    if (fn.lengthSq() < 1e-12) continue;
    vn.fromBufferAttribute(n, idx.getX(i));
    if (fn.dot(vn) >= 0) agree++;
    else disagree++;
  }
  if (disagree > agree) {
    const arr = idx.array as Uint32Array | Uint16Array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const t = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = t;
    }
    idx.needsUpdate = true;
  }
}

/** Merge geometries that may or may not have color attributes. */
export function mergeAll(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  const list = geos.filter(Boolean);
  if (!list.length) return null;
  const needColor = list.some((g) => g.getAttribute('color'));
  const needUv = list.some((g) => g.getAttribute('uv'));
  for (const g of list) {
    if (needColor && !g.getAttribute('color')) {
      const c = new Float32Array(g.getAttribute('position').count * 3).fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    if (needUv && !g.getAttribute('uv'))
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    if (!g.getIndex()) {
      const n = g.getAttribute('position').count;
      g.setIndex(Array.from({ length: n }, (_, i) => i));
    }
    const needH = list.some((x) => x.getAttribute('aH'));
    if (needH && !g.getAttribute('aH'))
      g.setAttribute('aH', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count), 1));
    for (const name of Object.keys(g.attributes))
      if (!['position', 'normal', 'uv', 'color', 'aH'].includes(name)) g.deleteAttribute(name);
  }
  return mergeGeometries(list, false);
}

/** Lathe with per-angle radius modulation (flutes, scallops). */
export function latheMod(
  points: readonly P2[],
  segments: number,
  mod?: (angle: number, t: number) => number,
  phiLength = Math.PI * 2,
): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(
    points.map((p) => new THREE.Vector2(p[0], p[1])),
    segments,
    0,
    phiLength,
  );
  if (mod) {
    const pos = g.getAttribute('position');
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const a = Math.atan2(v.x, v.z);
      const t = (v.y - points[0][1]) / Math.max(1e-6, points[points.length - 1][1] - points[0][1]);
      const k = mod(a, t);
      pos.setXYZ(i, v.x * k, v.y, v.z * k);
    }
    g.computeVertexNormals();
  }
  return g;
}

/** Bake a transform into a fresh (non-indexed-safe) geometry clone. */
export function placed(
  g: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  ry = 0,
  sx = 1,
  sy = sx,
  sz = sx,
  rx = 0,
  rz = 0,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz),
  );
  const c = g.clone();
  c.applyMatrix4(m);
  return c;
}

/** Paint a constant vertex colour onto a geometry. */
export function tint(g: THREE.BufferGeometry, color: number | THREE.Color): THREE.BufferGeometry {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Deterministic PRNG. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export function triCount(g: THREE.BufferGeometry): number {
  return (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;
}

/**
 * Sweep where every ring is supplied explicitly as [lateral, up] pairs
 * (same count per ring). Normals are computed from the resulting surface.
 */
export function ringSweep(
  s0: number,
  s1: number,
  step: number,
  ring: (s: number) => P2[],
  color?: (s: number, k: number, lat: number, up: number) => [number, number, number],
  vScale = 4,
): THREE.BufferGeometry {
  const rings = Math.max(1, Math.ceil((s1 - s0) / step));
  const first = ring(s0);
  const m = first.length;
  const pos = new Float32Array((rings + 1) * m * 3),
    uv = new Float32Array((rings + 1) * m * 2);
  const col = color ? new Float32Array((rings + 1) * m * 3) : null;
  for (let r = 0; r <= rings; r++) {
    const s = s0 + ((s1 - s0) * r) / rings;
    const f = L.sample(s);
    const pts = r === 0 ? first : ring(s);
    let u = 0;
    for (let k = 0; k < m; k++) {
      const [lat, up] = pts[k];
      if (k > 0) u += Math.hypot(lat - pts[k - 1][0], up - pts[k - 1][1]);
      const i = r * m + k;
      pos[i * 3] = f.x + f.rx * lat;
      pos[i * 3 + 1] = f.y + up;
      pos[i * 3 + 2] = f.z + f.rz * lat;
      uv[i * 2] = u / 4;
      uv[i * 2 + 1] = s / vScale;
      if (col) {
        const c = color!(s, k, lat, up);
        col[i * 3] = c[0];
        col[i * 3 + 1] = c[1];
        col[i * 3 + 2] = c[2];
      }
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings; r++)
    for (let k = 0; k < m - 1; k++) {
      const a = r * m + k,
        b = a + 1,
        c = a + m,
        d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
