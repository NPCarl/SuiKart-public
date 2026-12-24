// Sno-Fi Summit: snowy alpine peaks round the resort, and the Horn itself (visual only).
//
// Each one is a noisy footprint swept up through a profile: a scree apron spreading onto the ground, steep
// faces and a pointed summit. One merged mesh; the rock shader puts snow on every face that is not steep.
import * as THREE from 'three';
import { mulberry32 } from '../../random.ts';

type Ring = readonly [number, number, number]; // [height fraction, radius scale, jitter]
const MESA: readonly Ring[] = [
  [-0.02, 1.42, 0.06],
  [0.05, 1.3, 0.06],
  [0.14, 1.14, 0.05],
  [0.22, 1.03, 0.03],
  [0.25, 1, 0.02],
  [0.5, 0.98, 0.03],
  [0.53, 0.92, 0.03],
  [0.82, 0.9, 0.02],
  [0.86, 0.95, 0.015],
  [0.9, 0.93, 0.01],
  [1, 0.9, 0.01],
];
/** A pointed alpine peak: apron, steep shoulders, a horn. */
const PEAK: readonly Ring[] = [
  [-0.02, 1.5, 0.06],
  [0.05, 1.32, 0.06],
  [0.16, 1.08, 0.07],
  [0.32, 0.84, 0.08],
  [0.5, 0.6, 0.08],
  [0.66, 0.4, 0.08],
  [0.8, 0.24, 0.07],
  [0.9, 0.13, 0.05],
  [0.97, 0.05, 0.02],
  [1, 0.02, 0.01],
];
const BUTTE: readonly Ring[] = [
  [-0.02, 1.6, 0.07],
  [0.08, 1.4, 0.06],
  [0.2, 1.12, 0.05],
  [0.3, 1, 0.02],
  [0.62, 0.96, 0.03],
  [0.66, 0.88, 0.02],
  [0.9, 0.86, 0.02],
  [0.94, 0.9, 0.01],
  [1, 0.86, 0.01],
];

// ---------------------------------------------------------------------------- alpine peaks
// mountains." Each mountain is now a polar heightfield built from summits (concave cones), arêtes (sharp
// ridges running down from a summit) and ridged noise (crags, gullies, ledges that hold snow), in four kinds:
//  - horn:   one sharp summit on three or four arêtes (the Matterhorn type)
//  - massif: a long jagged ridge with several summits and saddles between them (the Eiger-Jungfrau wall)
//  - dome:   a broad snowy dome with a rocky shoulder (the Mont Blanc type)
//  - spires: a ragged base with narrow towers (the Dolomites type)
// The footprint still fits inside 1.5 x radius, like the old profile's apron.
export type PeakKind = 'horn' | 'massif' | 'dome' | 'spires';
export const PEAK_KINDS: readonly PeakKind[] = ['horn', 'massif', 'dome', 'spires'];

function hash2(ix: number, iz: number, seed: number) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, z: number, seed: number) {
  const ix = Math.floor(x),
    iz = Math.floor(z),
    fx = x - ix,
    fz = z - iz,
    u = fx * fx * (3 - 2 * fx),
    v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed),
    b = hash2(ix + 1, iz, seed),
    c = hash2(ix, iz + 1, seed),
    d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Ridged multifractal noise, about 0..1: sharp creases (crests and gullies) at every scale. */
function ridged(x: number, z: number, seed: number, oct = 4) {
  let s = 0,
    amp = 0.5,
    f = 1,
    w = 1;
  for (let o = 0; o < oct; o++) {
    let n = 1 - Math.abs(vnoise(x * f, z * f, seed + o * 17) * 2 - 1);
    n *= n;
    n *= w;
    w = Math.min(1, Math.max(0, n * 1.7));
    s += n * amp;
    f *= 2.07;
    amp *= 0.5;
  }
  return s;
}
/** A summit: a cone (concave for p>1) or, with `dome`, a rounded top; `ax`/`ad` make one face steeper than the other. */
type Summit = { x: number; z: number; h: number; r: number; p: number; dome?: boolean; ax?: number; ad?: number };
type Arete = { x: number; z: number; a: number; len: number; h: number; w: number; p: number };

/**
 * One alpine mountain centred on (cx, cz): `radius` is the main body's radius (the snowy skirt reaches about
 * 1.5 x), `height` its top. `seg` x `rings` sets the mesh's resolution. Flat-shaded triangles (non-indexed).
 */
export function alpineGeometry(
  cx: number,
  cz: number,
  radius: number,
  height: number,
  seed: number,
  opts: { kind?: PeakKind; seg?: number; rings?: number } = {},
): THREE.BufferGeometry {
  const r = mulberry32(seed),
    R = radius,
    H = height;
  const kind = opts.kind ?? PEAK_KINDS[Math.floor(r() * PEAK_KINDS.length)];
  const seg = opts.seg ?? 40,
    rings = opts.rings ?? 16;
  const summits: Summit[] = [],
    aretes: Arete[] = [];
  const axis = r() * Math.PI * 2;
  const arete = (s: Summit, a: number, len: number, w: number) =>
    aretes.push({ x: s.x, z: s.z, a, len, h: s.h * (0.97 - r() * 0.05), w, p: 0.9 + r() * 0.5 });
  if (kind === 'horn') {
    const s = { x: 0, z: 0, h: H, r: R * (1.15 + r() * 0.15), p: 0.95 + r() * 0.2 };
    summits.push(s);
    const n = 3 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++)
      arete(s, axis + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.6, R * (1.2 + r() * 0.3), R * (0.09 + r() * 0.05));
    // a lower shoulder on one arête
    const a = axis + (r() - 0.5) * 0.5,
      d = R * (0.5 + r() * 0.15);
    summits.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, h: H * (0.5 + r() * 0.12), r: R * 0.55, p: 1.1 });
  } else if (kind === 'massif') {
    const n = 3 + Math.floor(r() * 3),
      span = R * (1.05 + r() * 0.3);
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : (i / (n - 1)) * 2 - 1,
        off = (r() - 0.5) * R * 0.25;
      const s = {
        x: Math.cos(axis) * t * span * 0.7 - Math.sin(axis) * off,
        z: Math.sin(axis) * t * span * 0.7 + Math.cos(axis) * off,
        h: H * (i === Math.floor(n / 2) ? 1 : 0.62 + r() * 0.3),
        r: R * (0.75 + r() * 0.2),
        p: 0.95 + r() * 0.25,
      };
      summits.push(s);
      // spurs running down the faces either side of the crest
      for (const sd of [1, -1])
        if (r() < 0.7)
          arete(s, axis + (sd * Math.PI) / 2 + (r() - 0.5) * 0.7, R * (0.7 + r() * 0.3), R * (0.05 + r() * 0.04));
    }
    // the crest itself: an arête from each end summit along the axis, and one between neighbours
    for (let i = 0; i + 1 < n; i++) {
      const a = summits[i],
        b = summits[i + 1];
      arete(a, Math.atan2(b.z - a.z, b.x - a.x), Math.hypot(b.x - a.x, b.z - a.z), R * 0.07);
    }
    arete(summits[0], axis + Math.PI, R * 0.6, R * 0.06);
    arete(summits[n - 1], axis, R * 0.6, R * 0.06);
  } else if (kind === 'dome') {
    summits.push({ x: 0, z: 0, h: H, r: R * 1.3, p: 1.5 + r() * 0.4, dome: true }); // a rounded snow dome
    const a = axis,
      d = R * (0.55 + r() * 0.2);
    const sh = { x: Math.cos(a) * d, z: Math.sin(a) * d, h: H * (0.72 + r() * 0.12), r: R * 0.55, p: 1.1 };
    summits.push(sh);
    arete(sh, a + (r() - 0.5) * 0.8, R * 0.75, R * 0.06);
    arete(sh, a + Math.PI * 0.6, R * 0.7, R * 0.05);
  } else {
    summits.push({ x: 0, z: 0, h: H * 0.6, r: R * 1.2, p: 0.9 }); // the ragged base
    const n = 3 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2,
        d = R * Math.sqrt(r()) * 0.55;
      summits.push({
        x: Math.cos(a) * d,
        z: Math.sin(a) * d,
        h: H * (i === 0 ? 1 : 0.75 + r() * 0.2),
        r: R * (0.26 + r() * 0.12),
        p: 0.75 + r() * 0.25,
      });
    }
  }
  const asymDir = r() * Math.PI * 2;
  for (const sm of summits) {
    sm.ax = (0.18 + r() * 0.22) * (kind === 'spires' ? 0.5 : kind === 'horn' ? 1.5 : 1);
    sm.ad = asymDir + (r() - 0.5) * 0.8;
  }
  const ns = seed * 7 + 3,
    crag = kind === 'dome' ? 0.08 : kind === 'spires' ? 0.12 : 0.1,
    cragScale = 1 / (R * (kind === 'massif' ? 0.32 : 0.42));
  const height2 = (x: number, z: number) => {
    let h = 0;
    for (const s of summits) {
      const dx = x - s.x,
        dz = z - s.z,
        a = Math.atan2(dz, dx);
      // asymmetric: the face toward `ad` falls steeply (a north face), the opposite one runs out long
      const d = Math.hypot(dx, dz) / (s.r * (1 + (s.ax ?? 0) * Math.cos(a - (s.ad ?? 0))));
      if (d < 1) h = Math.max(h, s.dome ? s.h * (1 - d * d) ** s.p : s.h * (1 - d) ** s.p);
    }
    for (const g of aretes) {
      const dx = x - g.x,
        dz = z - g.z,
        c = Math.cos(g.a),
        sn = Math.sin(g.a),
        along = dx * c + dz * sn,
        perp = -dx * sn + dz * c;
      if (along <= 0 || along >= g.len) continue;
      const t = along / g.len,
        w = g.w * (0.4 + 1.6 * t);
      h = Math.max(h, g.h * (1 - t) ** g.p * Math.exp(-((perp / w) ** 2)));
    }
    // a skirt of snow and scree all round, so the mountain meets the plain
    const rr = Math.hypot(x, z) / (R * 1.5),
      wob = 0.82 + 0.36 * vnoise(Math.atan2(z, x) * 2 + 5, ns * 0.01, ns);
    h = Math.max(h, H * 0.24 * Math.max(0, 1 - rr / wob) ** 1.6);
    // crags: ridged noise (domain-warped), strongest on the high faces
    const wx = x * cragScale + 0.8 * vnoise(x * cragScale * 0.5, z * cragScale * 0.5, ns + 1),
      wz = z * cragScale + 0.8 * vnoise(x * cragScale * 0.5 + 9, z * cragScale * 0.5, ns + 2);
    h += H * crag * (ridged(wx, wz, ns + 3) - 0.45) * Math.min(1, 0.35 + h / H);
    // broad buttresses and bowls (cirques), so no two faces are the same plane
    h +=
      H * 0.07 * (vnoise(x * cragScale * 0.35 + 3, z * cragScale * 0.35 + 7, ns + 9) - 0.5) * Math.min(1, (h / H) * 2);
    // fade to the ground at the edge
    const edge = Math.min(1, Math.max(0, (1 - rr) / 0.25));
    return Math.max(-0.02 * H, h * edge * edge * (3 - 2 * edge) - 0.02 * H * (1 - edge));
  };
  // Polar grid: rings closer together near the top, where the shape is busy.
  const ring: number[][] = [];
  for (let k = 0; k <= rings; k++) {
    const f = 1.5 * (k / rings) ** 1.15,
      row: number[] = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2 + (k > 0 && k < rings ? (((r() - 0.5) * 0.35) / seg) * Math.PI * 2 : 0);
      const d = f * R * (k > 0 && k < rings ? 1 + (r() - 0.5) * 0.06 : 1),
        x = Math.cos(a) * d,
        z = Math.sin(a) * d;
      row.push(cx + x, height2(x, z), cz + z);
      if (k === 0) break;
    }
    ring.push(row);
  }
  const pos: number[] = [];
  const V = (k: number, i: number) => {
    const row = ring[k];
    if (k === 0) return [row[0], row[1], row[2]];
    const q = (((i % seg) + seg) % seg) * 3;
    return [row[q], row[q + 1], row[q + 2]];
  };
  for (let i = 0; i < seg; i++) pos.push(...V(0, 0), ...V(1, i + 1), ...V(1, i));
  for (let k = 1; k < rings; k++)
    for (let i = 0; i < seg; i++) {
      // the quad's diagonal alternates, so the facets do not all line up
      const a = V(k, i),
        b = V(k, i + 1),
        c = V(k + 1, i + 1),
        d = V(k + 1, i);
      if ((i + k) % 2) pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      else pos.push(...a, ...b, ...d, ...b, ...c, ...d);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** One mesa: a footprint of `n` points swept up through the profile, closed by a slightly domed top. */
export function mesaGeometry(
  cx: number,
  cz: number,
  radius: number,
  height: number,
  seed: number,
  opts: { butte?: boolean; tier?: boolean; peak?: boolean; n?: number } = {},
): THREE.BufferGeometry {
  const r = mulberry32(seed),
    n = opts.n ?? 34;
  const prof = opts.peak ? PEAK : opts.butte ? BUTTE : MESA;
  // Footprint: a few low harmonics (lobes, bays) with random phases, stretched along a random axis.
  const harm = [1, 2, 3, 5, 8].map((k) => ({ k, a: (r() - 0.5) * (0.34 / Math.sqrt(k)), p: r() * Math.PI * 2 }));
  const stretch = 1 + r() * (opts.peak ? 0.35 : 0.6),
    axis = r() * Math.PI;
  const R = (a: number) => {
    let s = 1;
    for (const h of harm) s += h.a * Math.cos(h.k * a + h.p);
    const c = Math.cos(a - axis);
    return radius * s * (1 + (stretch - 1) * c * c);
  };
  const rings: number[][] = [];
  for (const [f, k, j] of prof) {
    const ring: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2,
        rr = R(a) * k * (1 + (r() - 0.5) * 2 * j);
      ring.push(
        cx + Math.cos(a) * rr,
        f * height + (f > 0 && f < 1 ? (r() - 0.5) * height * 0.012 : 0),
        cz + Math.sin(a) * rr,
      );
    }
    rings.push(ring);
  }
  const pos: number[] = [];
  const V = (ring: number[], i: number) => {
    const q = (i % n) * 3;
    return [ring[q], ring[q + 1], ring[q + 2]];
  };
  for (let k = 0; k < rings.length - 1; k++)
    for (let i = 0; i < n; i++) {
      const a = V(rings[k], i),
        b = V(rings[k], i + 1),
        c = V(rings[k + 1], i + 1),
        d = V(rings[k + 1], i);
      pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    }
  // Top: a fan to a centre a little above the rim.
  const top = rings[rings.length - 1],
    tc = [cx, height * (1 + 0.01), cz];
  for (let i = 0; i < n; i++) {
    const a = V(top, i),
      b = V(top, i + 1);
    pos.push(...tc, ...b, ...a);
  }
  // A second, smaller tier on some mesas.
  if (opts.tier) {
    const g = mesaGeometry(
      cx + (r() - 0.5) * radius * 0.4,
      cz + (r() - 0.5) * radius * 0.4,
      radius * (0.35 + r() * 0.15),
      height * (0.3 + r() * 0.2),
      seed + 7,
      { butte: true, n: 22 },
    );
    g.translate(0, height * 0.97, 0);
    const p = g.getAttribute('position').array as Float32Array;
    for (let i = 0; i < p.length; i++) pos.push(p[i]);
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
