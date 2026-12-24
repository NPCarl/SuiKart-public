// Sno-Fi Summit: the Snow Fort's icicles and the ice arches they hang from (visual only).
//
// so you are not sure which one will drop". Each arch is a rough rib of glacier ice under a cap of snow, with
// a row of big icicles (the ones that can fall, one over each of the sim's GEYSER_SLOTS), and between them a
// ragged fringe of pale drips and a few small blue icicles placed at random. A big icicle is a cluster: a long, rippled, slightly crooked spike that is milky where
// it joins the arch and clear toward its tip, with two or three short ones fused to its root. They are drawn
// in a glassy material (iceGlass) that picks up the sky and brightens at grazing angles.
import * as THREE from 'three';
import { mulberry32 } from '../../random.ts';

/** Milky root colour and clear tip colour (linear multipliers on the glass material). */
const ROOT = [0.9, 0.955, 1],
  TIP = [0.42, 0.7, 0.98];
const BLUE_ROOT = [0.8, 0.92, 1],
  BLUE_TIP = [0.34, 0.64, 1];

/** One spike hanging down from the origin: `len` long, `r` wide at its root, into the given arrays. */
function spike(
  pos: number[],
  col: number[],
  idx: number[],
  ox: number,
  oy: number,
  oz: number,
  len: number,
  r: number,
  R: () => number,
  seg: number,
  rings: number,
  c0: readonly number[] = ROOT,
  c1: readonly number[] = TIP,
) {
  const base = pos.length / 3,
    ph = [R() * 6.28, R() * 6.28, R() * 6.28, R() * 6.28],
    bendA = R() * 6.28,
    bend = (0.03 + R() * 0.07) * len,
    rip = 5 + R() * 4;
  for (let i = 0; i <= rings; i++) {
    const v = i / rings;
    // a flared root, then a long taper to a sharp tip; frozen drips make rings that fade toward the tip
    const taper = Math.pow(1 - v, 0.9) * (0.82 + 0.75 * Math.exp(-v * 11));
    const ring = 1 + (0.13 * Math.sin(v * rip * 6.28 + ph[0]) + 0.07 * Math.sin(v * rip * 14 + ph[1])) * (1 - v * 0.8);
    const cx = ox + Math.cos(bendA) * bend * v * v,
      cz = oz + Math.sin(bendA) * bend * v * v;
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * 6.283,
        lump = 1 + 0.13 * Math.sin(a * 2 + ph[2] + v * 2.4) + 0.07 * Math.sin(a * 3 + ph[3] - v * 4);
      const rad = i === rings ? 0 : r * taper * ring * lump;
      pos.push(cx + Math.cos(a) * rad, oy - len * v, cz + Math.sin(a) * rad);
      const k = Math.min(1, v * 1.25);
      col.push(c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < seg; j++) {
      const a = base + i * seg + j,
        b = base + i * seg + ((j + 1) % seg),
        c = a + seg,
        d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
}
function finish(pos: number[], col: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * A big icicle: root at the origin, tip `len` below it, `radius` wide at the root, with short ones fused to
 * its root. About 280 triangles.
 */
export function icicleGeometry(len: number, radius: number, seed = 7): THREE.BufferGeometry {
  const R = mulberry32(seed),
    pos: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  spike(pos, col, idx, 0, 0, 0, len, radius, R, 8, 10);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 6.283 + R() * 1.2,
      d = radius * (0.62 + R() * 0.25),
      l = len * (0.22 + R() * 0.24);
    spike(pos, col, idx, Math.cos(a) * d, 0, Math.sin(a) * d, l, radius * (0.34 + R() * 0.14), R, 5, 4);
  }
  return finish(pos, col, idx);
}

/** Broken ice lying round a fallen icicle's foot: chunky splinters in a ring, radius about `r`. */
export function shardGeometry(r: number, seed = 3): THREE.BufferGeometry {
  const R = mulberry32(seed),
    pos: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  const m = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler(),
    v = new THREE.Vector3();
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * 6.283 + R() * 0.4,
      d = r * (0.75 + R() * 0.7),
      l = 0.7 + R() * 1.3,
      base = pos.length / 3;
    spike(pos, col, idx, 0, 0, 0, l, 0.16 + R() * 0.2, R, 5, 3);
    // lay it down, pointing outward and a little up
    q.setFromEuler(e.set(0, -a, Math.PI / 2 + 0.25 + R() * 0.5, 'YXZ'));
    m.compose(v.set(Math.cos(a) * d, 0.12 + R() * 0.2, Math.sin(a) * d), q, new THREE.Vector3(1, 1, 1));
    for (let k = base; k < pos.length / 3; k++) {
      v.set(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]).applyMatrix4(m);
      pos[k * 3] = v.x;
      pos[k * 3 + 1] = v.y;
      pos[k * 3 + 2] = v.z;
    }
  }
  return finish(pos, col, idx);
}

/** Where an arch's rib runs: its centre line at angle `a` (0 at one foot, pi at the other), radius R, in its own frame. */
const rib = (R: number, a: number) => [Math.cos(a) * R, Math.sin(a) * R] as const;
/** How fat the rib is at angle `a` round the arch and `f` round its section: lumpy, thicker at the feet. */
function girth(t: number, a: number, f: number, seed: number) {
  return (
    t *
    (1 +
      0.2 * Math.sin(a * 9 + seed) * Math.cos(f * 2 + seed * 0.7) +
      0.1 * Math.sin(a * 23 + seed * 2.1) +
      0.08 * Math.cos(f * 3 - a * 5)) *
    (1 + 0.45 * Math.pow(Math.abs(Math.cos(a)), 6))
  );
}
/**
 * A tube along the arch between section angles f0..f1 (0 = outward, the arch's back; pi = inward, its
 * underside), swollen by `grow`. The arch stands in the x/y plane on y=0 (x across the road).
 */
function ribSurface(
  R: number,
  t: number,
  f0: number,
  f1: number,
  grow: number,
  seed: number,
  nA = 24,
  nF = 7,
): THREE.BufferGeometry {
  const pos: number[] = [],
    idx: number[] = [];
  for (let i = 0; i <= nA; i++) {
    const a = (Math.PI * i) / nA,
      [cx, cy] = rib(R, a);
    for (let j = 0; j <= nF; j++) {
      const f = f0 + ((f1 - f0) * j) / nF,
        g = girth(t, a, f, seed) * grow,
        o = Math.cos(f) * g;
      pos.push(cx + Math.cos(a) * o, cy + Math.sin(a) * o, Math.sin(f) * g);
    }
  }
  for (let i = 0; i < nA; i++)
    for (let j = 0; j < nF; j++) {
      const a = i * (nF + 1) + j,
        b = a + 1,
        c = a + nF + 1,
        d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const n = g.toNonIndexed();
  g.dispose();
  n.computeVertexNormals();
  return n;
}
/** The ice rib of an arch (radius R, about `t` thick), standing in the x/y plane on y=0. */
export const archIce = (R: number, t: number, seed: number) => ribSurface(R, t, 0, Math.PI * 2, 1, seed);
/** The snow lying on the arch's back: a thicker shell over its outer side only. */
export const archSnow = (R: number, t: number, seed: number) => ribSurface(R, t, -1.25, 1.25, 1.22, seed, 24, 4);
/** Height of the arch's underside over y=0 at `x` across it (where an icicle's root sits). */
export const archUnder = (R: number, t: number, x: number) => Math.sqrt(Math.max(0, R * R - x * x)) - t * 0.7;

export function archFringe(
  R: number,
  t: number,
  slots: readonly number[],
  gap: number,
  seed: number,
  kind: 'drips' | 'blue',
  blueGap = gap,
): { pos: number[]; col: number[]; idx: number[] } {
  const rnd = mulberry32(seed + (kind === 'blue' ? 7919 : 0)),
    pos: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  const clear = (x: number, g: number) => !slots.some((s) => Math.abs(s - x) < g);
  const crown = (x: number) => 0.55 + 0.45 * Math.sqrt(Math.max(0, 1 - (x / R) ** 2));
  if (kind === 'drips') {
    let run = rnd() < 0.5;
    for (let x = -R * 0.93; x < R * 0.93; x += 0.4 + rnd() * 0.7) {
      if (rnd() < 0.22) run = !run;
      if (!run || !clear(x, gap)) continue;
      spike(
        pos,
        col,
        idx,
        x,
        archUnder(R, t, x) + 0.15,
        (rnd() - 0.5) * t * 0.9,
        (0.35 + rnd() * rnd() * 1.5) * crown(x),
        0.08 + rnd() * 0.12,
        rnd,
        5,
        3,
      );
    }
    return { pos, col, idx };
  }
  // (between the big ones and just outside the outermost: the crown of the arch, where they are seen from the road)
  const reach = Math.min(R * 0.7, Math.max(...slots.map(Math.abs)) + 2.1),
    n = 2 + Math.floor(rnd() * 4),
    used: number[] = [];
  for (let i = 0, tries = 0; i < n && tries < 80; tries++) {
    const x = (rnd() * 2 - 1) * reach;
    if (!clear(x, blueGap) || used.some((u) => Math.abs(u - x) < 0.9)) continue;
    used.push(x);
    const len = (1.8 + rnd() * 1.6) * crown(x);
    spike(
      pos,
      col,
      idx,
      x,
      archUnder(R, t, x) + 0.2,
      (rnd() - 0.5) * t * 0.7,
      len,
      0.32 + rnd() * 0.14,
      rnd,
      6,
      5,
      BLUE_ROOT,
      BLUE_TIP,
    );
    i++;
    // now and then a second, shorter one right beside it
    if (rnd() < 0.3) {
      const x2 = x + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.25);
      if (clear(x2, blueGap - 0.4)) {
        spike(
          pos,
          col,
          idx,
          x2,
          archUnder(R, t, x2) + 0.2,
          (rnd() - 0.5) * t * 0.7,
          len * (0.45 + rnd() * 0.3),
          0.24 + rnd() * 0.08,
          rnd,
          5,
          4,
          BLUE_ROOT,
          BLUE_TIP,
        );
        i++;
      }
    }
  }
  return { pos, col, idx };
}
export function fringeGeometry(parts: { pos: number[]; col: number[]; idx: number[] }[]): THREE.BufferGeometry {
  const pos: number[] = [],
    col: number[] = [],
    idx: number[] = [];
  for (const p of parts) {
    const base = pos.length / 3;
    pos.push(...p.pos);
    col.push(...p.col);
    for (const i of p.idx) idx.push(base + i);
  }
  return finish(pos, col, idx);
}

/**
 * Clear ice: a pale, glossy, slightly see-through material that mirrors the sky and whitens at grazing angles
 * (the rim that makes an icicle read as ice and not as plastic). Vertex colours tint it from root to tip.
 * `blue` is the deep-blue ice of the small icicles between the big ones: the same glass, but it glows blue
 * from inside and mirrors less sky, so its colour is not washed out to white (a thin spike is nearly all rim).
 */
export function iceGlass(env: THREE.Texture | null, blue = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial(
    blue
      ? {
          color: 0x86c2ff,
          vertexColors: true,
          roughness: 0.14,
          metalness: 0,
          transparent: true,
          opacity: 0.9,
          emissive: new THREE.Color(0x1f7ae8),
          emissiveIntensity: 0.55,
          envMap: env,
          envMapIntensity: 0.35,
        }
      : {
          color: 0xffffff,
          vertexColors: true,
          roughness: 0.06,
          metalness: 0,
          transparent: true,
          opacity: 0.74,
          emissive: new THREE.Color(0x3f9be6),
          emissiveIntensity: 0.2,
          envMap: env,
          envMapIntensity: 1.25,
        },
  );
  const rimCol = blue ? 'vec3(.35,.62,1.)*rim*.18' : 'vec3(.8,.92,1.)*rim*.5';
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
 {
  float rim=pow(1.-clamp(abs(dot(normalize(vViewPosition),normal)),0.,1.),2.2);
  outgoingLight+=${rimCol};
  diffuseColor.a=mix(diffuseColor.a,1.,rim*.8);
 }
#include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => (blue ? 'alpine-ice-glass-blue' : 'alpine-ice-glass');
  return m;
}
