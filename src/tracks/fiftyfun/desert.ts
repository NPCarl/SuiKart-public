// Area Fifty-Fun: procedural desert dressing (dunes, layered buttes, far mountains, Joshua trees,
// sagebrush, telephone poles with sagging wires, dusk stars). Pure geometry: nothing here collides.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { smoothstep } from '../../../shared/sim/vec.ts';

// ------------------------------------------------------------------ noise
function hash(x: number, z: number) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, z: number) {
  const xi = Math.floor(x),
    zi = Math.floor(z),
    xf = x - xi,
    zf = z - zi,
    u = xf * xf * (3 - 2 * xf),
    v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi),
    b = hash(xi + 1, zi),
    c = hash(xi, zi + 1),
    d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, z: number, oct = 4) {
  let s = 0,
    a = 0.5,
    f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x * f, z * f);
    a *= 0.5;
    f *= 2.03;
  }
  return s;
}

/** Distance to the nearest of a set of road samples (each with its own half width), brute force over a coarse list. */
export function roadDistance(pts: { x: number; z: number; w: number }[]) {
  return (x: number, z: number) => {
    let d = 1e9;
    for (const p of pts) {
      const q = Math.hypot(x - p.x, z - p.z) - p.w;
      if (q < d) d = q;
    }
    return d;
  };
}

/**
 * Rolling dunes: a grid over the desert whose height rises from below the flat floor near the road
 * (hidden under it) to low wind-shaped dunes further out. `hide` pushes ground down (under the mesa).
 */
export function duneHeight(x: number, z: number, d: number) {
  const n = fbm(x * 0.006 + z * 0.002, z * 0.012 - x * 0.003, 4),
    ridge = 1 - Math.abs(n * 2 - 1);
  return (
    (ridge * ridge * 9 + fbm(x * 0.03, z * 0.03, 2) * 2) * smoothstep(28, 110, d) - 1.5 * (1 - smoothstep(20, 34, d))
  );
}
export function duneGeometry(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  cell: number,
  dist: (x: number, z: number) => number,
  sink: (x: number, z: number) => number,
) {
  const nx = Math.ceil((x1 - x0) / cell),
    nz = Math.ceil((z1 - z0) / cell);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const x = x0 + i * cell,
        z = z0 + j * cell,
        d = dist(x, z);
      // long dunes stretched across the prevailing wind, plus a little ripple
      let h = duneHeight(x, z, d);
      // `sink` 1 = pushed far down (under the mesa, below anything underground), blended smoothly
      const sk = sink(x, z);
      if (sk > 0) h = h * (1 - sk) - 34 * sk;
      const k = (j * (nx + 1) + i) * 3;
      pos[k] = x;
      pos[k + 1] = h;
      pos[k + 2] = z;
    }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i,
        b = a + 1,
        c = a + nx + 1,
        d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A layered sandstone butte: stacked strata with ragged edges and ledges, a cap, and a scree apron. */
export function butteGeometry(
  rnd: () => number,
  R: number,
  H: number,
): { light: THREE.BufferGeometry; dark: THREE.BufferGeometry } {
  const light: THREE.BufferGeometry[] = [],
    dark: THREE.BufferGeometry[] = [];
  const seg = 14,
    phase = rnd() * 10;
  const ragged = (g: THREE.BufferGeometry, amp: number, seed: number) => {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        z = p.getZ(i),
        a = Math.atan2(z, x),
        r = Math.hypot(x, z);
      if (r < 1e-3) continue;
      const k = 1 + amp * (fbm(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + phase, 3) - 0.5) * 2;
      p.setX(i, x * k);
      p.setZ(i, z * k);
    }
    g.computeVertexNormals();
    return g;
  };
  // scree apron
  light.push(
    ragged(new THREE.CylinderGeometry(R * 1.05, R * 1.45, H * 0.16, seg, 1).translate(0, H * 0.08, 0), 0.22, 1),
  );
  let y = H * 0.12,
    r = R;
  const layers = 4 + Math.floor(rnd() * 3);
  for (let i = 0; i < layers; i++) {
    const h = ((H * 0.88) / layers) * (0.75 + rnd() * 0.5),
      rTop = r * (0.9 - rnd() * 0.08);
    const g = ragged(new THREE.CylinderGeometry(rTop, r, h, seg, 1).translate(0, y + h / 2, 0), 0.16, i * 3.1);
    (i % 2 ? dark : light).push(g);
    // a ledge lip on some layers
    if (rnd() < 0.6) {
      (i % 2 ? light : dark).push(
        ragged(
          new THREE.CylinderGeometry(rTop * 1.04, rTop * 1.04, h * 0.08, seg, 1).translate(0, y + h, 0),
          0.18,
          i * 7.7,
        ),
      );
    }
    y += h;
    r = rTop * (0.96 + rnd() * 0.05);
  }
  dark.push(ragged(new THREE.CylinderGeometry(r * 0.97, r, 1.2, seg, 1).translate(0, y + 0.6, 0), 0.16, 99));
  const m = (l: THREE.BufferGeometry[]) =>
    mergeGeometries(
      l.map((g) => (g.index ? g.toNonIndexed() : g)),
      false,
    )!;
  return { light: m(light), dark: m(dark) };
}

/**
 * The mesa over the corkscrew, in the same layered style as the far buttes: a scree apron, stacked strata
 * with cliff faces and ledges, and a flat cap. Its edge only ever bulges outwards from `R`, so it always
 * covers a hole of radius R in the desert floor (and the tunnel inside it) up to `cover` metres high.
 * Strata alternate light / dark. Centred on the origin, base at y = -2.
 */
export function mesaGeometry(
  R: number,
  H: number,
  cover: number,
  seed: number,
  limit: (a: number) => number = () => 1e9,
): { light: THREE.BufferGeometry; dark: THREE.BufferGeometry } {
  // profile: [radius factor, height, layer] (layer parity picks the material)
  const prof: [number, number, number][] = [
    [1.16, -2, 0],
    [1.08, 1.5, 0],
    [1.02, 3, 1],
  ];
  let y = 3,
    r = 1.02,
    layer = 1;
  const n = 4,
    lh = (H - 3) / n;
  for (let i = 0; i < n; i++) {
    const top = y + lh * (0.85 + 0.1 * (i % 2));
    const rTop = Math.max(i === 0 && top <= cover ? 1 : 0, r - 0.06 - 0.03 * i);
    prof.push([r, y + 0.01, layer], [rTop, Math.min(H, top), layer]); // cliff face of the stratum
    if (i < n - 1) {
      prof.push([rTop + 0.025, Math.min(H, top) + 0.05, layer + 1], [rTop + 0.02, Math.min(H, top) + 0.9, layer + 1]);
    } // ledge lip
    y = Math.min(H, top) + 0.9;
    r = rTop - 0.02;
    layer += 2;
  }
  const seg = 44,
    rings = prof.length;
  // outward-only raggedness, different per stratum (fbm round the rim)
  // big lobes shared by every stratum (so it isn't a round drum) plus a little per-stratum fraying
  const lobe = (a: number) =>
    0.3 * fbm(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3 - seed, 2) + 0.12 * Math.max(0, Math.cos(2 * a + seed));
  // `limit(a)`: how far out the apron may reach at angle a (keeps the lobes off the road); never below R
  const cap: number[] = [];
  for (let j = 0; j < 44; j++) cap.push(Math.max(1, limit((j / 44) * Math.PI * 2) / (1.16 * R)));
  const kk = (a: number, l: number) =>
    Math.min(
      cap[Math.round((a / (Math.PI * 2)) * 44) % 44],
      1 + lobe(a) + 0.1 * fbm(Math.cos(a) * 3 + l * 1.7 + seed, Math.sin(a) * 3 + seed * 0.3, 3),
    );
  const P: THREE.Vector3[][] = [];
  for (let i = 0; i < rings; i++) {
    const [f, yy, l] = prof[i];
    P.push([]);
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2,
        k = kk(a, l) * f * R;
      P[i].push(new THREE.Vector3(Math.cos(a) * k, yy, Math.sin(a) * k));
    }
  }
  const light: number[] = [],
    dark: number[] = [];
  const tri = (o: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) =>
    o.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let i = 0; i < rings - 1; i++) {
    const o = prof[i + 1][2] % 2 ? dark : light;
    for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg,
        a = P[i][j],
        b = P[i][j2],
        c = P[i + 1][j],
        d = P[i + 1][j2];
      tri(o, a, c, b);
      tri(o, b, c, d);
    }
  }
  // the cap: flat, a touch domed in the middle
  const top = rings - 1,
    cy = prof[top][1] + 0.6,
    cen = new THREE.Vector3(0, cy, 0);
  for (let j = 0; j < seg; j++) tri(dark, P[top][j], cen, P[top][(j + 1) % seg]);
  const mk = (a: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    g.computeVertexNormals();
    return g;
  };
  return { light: mk(light), dark: mk(dark) };
}

/** A hazy jagged mountain silhouette ring around (cx,cz). */
export function mountainRing(cx: number, cz: number, R: number, seed: number) {
  const n = 220,
    pos: number[] = [],
    idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2,
      h =
        60 +
        fbm(Math.cos(a) * 3 + seed, Math.sin(a) * 3, 5) * 230 +
        Math.max(0, fbm(Math.cos(a) * 9, Math.sin(a) * 9 + seed, 2) - 0.5) * 120;
    const rr = R + (fbm(a * 4, seed, 2) - 0.5) * 120;
    pos.push(
      cx + Math.cos(a) * rr,
      -20,
      cz + Math.sin(a) * rr,
      cx + Math.cos(a) * rr * 0.985,
      h,
      cz + Math.sin(a) * rr * 0.985,
    );
    if (i < n) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Joshua tree template (trunk, a few crooked arms, spiky leaf heads). Two geometries: bark and leaves. */
export function joshuaTree(rnd: () => number) {
  const bark: THREE.BufferGeometry[] = [],
    leaf: THREE.BufferGeometry[] = [];
  const trunkH = 2.2 + rnd() * 1.2;
  bark.push(new THREE.CylinderGeometry(0.18, 0.32, trunkH, 7).translate(0, trunkH / 2, 0));
  const arms = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + rnd(),
      len = 1.2 + rnd() * 1.4,
      tilt = 0.5 + rnd() * 0.5;
    const g = new THREE.CylinderGeometry(0.11, 0.16, len, 6).translate(0, len / 2, 0);
    g.rotateZ(tilt);
    g.rotateY(a);
    g.translate(0, trunkH * (0.75 + rnd() * 0.25), 0);
    bark.push(g);
    const tip = new THREE.Vector3(0, len, 0)
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    const head = new THREE.IcosahedronGeometry(0.55, 0);
    head.scale(1, 1.2, 1);
    head.translate(tip.x, tip.y + trunkH * (0.75 + 0.1), tip.z);
    leaf.push(head);
  }
  const top = new THREE.IcosahedronGeometry(0.6, 0);
  top.scale(1, 1.25, 1);
  top.translate(0, trunkH + 0.4, 0);
  leaf.push(top);
  const m = (l: THREE.BufferGeometry[]) =>
    mergeGeometries(
      l.map((g) => (g.index ? g.toNonIndexed() : g)),
      false,
    )!;
  return { bark: m(bark), leaf: m(leaf) };
}

/** A low sagebrush clump. */
export function sagebrush(rnd: () => number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const g = new THREE.IcosahedronGeometry(0.35 + rnd() * 0.3, 0);
    g.scale(1, 0.7, 1);
    g.translate((rnd() - 0.5) * 0.9, 0.25, (rnd() - 0.5) * 0.9);
    parts.push(g.index ? g.toNonIndexed() : g);
  }
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  return g;
}

/** Sagging wire between two points as a polyline (for LineSegments). */
export function catenary(a: THREE.Vector3, b: THREE.Vector3, sag: number, steps = 10) {
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps,
      t1 = (i + 1) / steps;
    for (const t of [t0, t1]) {
      const x = a.x + (b.x - a.x) * t,
        z = a.z + (b.z - a.z) * t,
        y = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t);
      out.push(x, y, z);
    }
  }
  return out;
}

/** Dusk stars on the upper sky (follow the camera like the sky dome). */
export function stars(count: number, seed: number) {
  let s = seed;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  const pos = new Float32Array(count * 3),
    col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const az = r() * Math.PI * 2,
      el = 0.25 + Math.pow(r(), 0.7) * 1.2,
      R = 820;
    pos[i * 3] = Math.cos(az) * Math.cos(el) * R;
    pos[i * 3 + 1] = Math.sin(el) * R;
    pos[i * 3 + 2] = Math.sin(az) * Math.cos(el) * R;
    const b = 0.35 + r() * 0.65 * Math.min(1, (el - 0.2) * 1.5);
    col[i * 3] = b;
    col[i * 3 + 1] = b * 0.95;
    col[i * 3 + 2] = b * 1.05;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.PointsMaterial({
    size: 1.6,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    fog: false,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = -9;
  return p;
}
