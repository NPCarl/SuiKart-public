// Sno-Fi Summit: the valley floor inside the lap (visual only).
//
// the lap was 500 m of flat white with a pond in it. It is now the resort's valley: pine woods in drifts over
// low snow hills, a giant snowman on the pond's shore, a gondola line climbing the west side to a crag under the
// Horn, and three hot-air balloons riding over it all. Everything here is built in code from plain painted
// shapes (no textures, a handful of draw calls), stands clear of every road, and keeps off the Yeti's walk and
// pieces (the snowman, the cabins, the balloons).
import * as THREE from 'three';
import { mulberry32 } from '../../random.ts';

/** Painted triangles: positions, normals and a colour per vertex (non-indexed). */
export type Painted = { pos: number[]; nor: number[]; col: number[] };
export const painted = (): Painted => ({ pos: [], nor: [], col: [] });
const _c = new THREE.Color(),
  _v = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _m3 = new THREE.Matrix3();
/**
 * Add a geometry to a painted buffer in one colour (or one per vertex from `tint`), moved by `m`. It keeps the
 * geometry's own normals (round things stay round); `flat` gives every face its own instead.
 */
export function paint(
  out: Painted,
  g: THREE.BufferGeometry,
  color: number,
  m?: THREE.Matrix4,
  tint?: (v: THREE.Vector3, c: THREE.Color) => void,
  flat = false,
): void {
  if (!flat && !g.getAttribute('normal')) g.computeVertexNormals();
  const n = g.index ? g.toNonIndexed() : g;
  if (flat) n.computeVertexNormals();
  const p = n.getAttribute('position'),
    nn = n.getAttribute('normal');
  if (m) _m3.getNormalMatrix(m);
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i);
    _n.fromBufferAttribute(nn, i);
    _c.setHex(color);
    if (tint) tint(_v, _c);
    if (m) {
      _v.applyMatrix4(m);
      _n.applyMatrix3(_m3).normalize();
    }
    out.pos.push(_v.x, _v.y, _v.z);
    out.nor.push(_n.x, _n.y, _n.z);
    out.col.push(_c.r, _c.g, _c.b);
  }
  if (n !== g) n.dispose();
  g.dispose();
}
export function paintedGeometry(p: Painted): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(p.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(p.col, 3));
  g.computeBoundingSphere();
  return g;
}
const at = (x: number, y: number, z: number, yaw = 0, sx = 1, sy = sx, sz = sx, pitch = 0, roll = 0) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')),
    new THREE.Vector3(sx, sy, sz),
  );
/** A bar from a to b, `w` thick. */
function bar(out: Painted, a: THREE.Vector3, b: THREE.Vector3, w: number, color: number, seg = 5) {
  const d = new THREE.Vector3().subVectors(b, a),
    l = d.length(),
    mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  paint(
    out,
    new THREE.CylinderGeometry(w / 2, w / 2, l, seg, 1, true),
    color,
    new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)),
  );
}

// --------------------------------------------------------------------------- woods
export function farPineGeometry(seed = 5): THREE.BufferGeometry {
  const p = painted(),
    R = mulberry32(seed);
  // the boughs: [base height, base radius, top height]
  const LOW = [0.02, 0.34, 0.66] as const,
    TOP = [0.38, 0.25, 1] as const;
  paint(
    p,
    new THREE.ConeGeometry(LOW[1], LOW[2] - LOW[0], 6, 1, true).translate(0, (LOW[0] + LOW[2]) / 2, 0),
    0x2c5e45,
  );
  paint(
    p,
    new THREE.ConeGeometry(TOP[1], TOP[2] - TOP[0], 6, 1, true).rotateY(0.5).translate(0, (TOP[0] + TOP[2]) / 2, 0),
    0x3b7556,
  );
  // the cap: a fan from the tip down to a rim that wanders up and down the upper boughs, lying just proud of them
  const N = 9,
    rim: [number, number, number][] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 6.283 + (R() - 0.5) * 0.35;
    // a tongue of snow hangs low every second or third bough; between them it stops high
    const h = i % 2 ? 0.56 + R() * 0.1 : 0.7 + R() * 0.14;
    const r = TOP[1] * (1 - (h - TOP[0]) / (TOP[2] - TOP[0])) * 1.16 + 0.012;
    rim.push([Math.cos(a) * r, h, Math.sin(a) * r]);
  }
  const cap = new THREE.BufferGeometry(),
    pos: number[] = [];
  for (let i = 0; i < N; i++) {
    const A = rim[i],
      B = rim[(i + 1) % N];
    pos.push(0, TOP[2] + 0.02, 0, ...B, ...A);
  }
  cap.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // (shaded as one soft mound, so the ragged rim reads by its outline and not by facets)
  const nor: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const l = Math.hypot(pos[i], pos[i + 2]) || 1;
    nor.push((pos[i] / l) * 0.75, 0.66, (pos[i + 2] / l) * 0.75);
  }
  cap.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  paint(p, cap, 0xf4f8fd);
  // a little snow caught on two of the lower boughs, off to one side
  for (const a of [0.9 + R(), 3.6 + R()]) {
    const y = 0.3 + R() * 0.1,
      r = LOW[1] * (1 - (y - LOW[0]) / (LOW[2] - LOW[0])) * 1.05;
    const g = new THREE.BufferGeometry(),
      q = [
        Math.cos(a) * r,
        y,
        Math.sin(a) * r,
        Math.cos(a + 0.5) * r * 0.98,
        y + 0.02,
        Math.sin(a + 0.5) * r * 0.98,
        Math.cos(a + 0.25) * r * 0.62,
        y + 0.17,
        Math.sin(a + 0.25) * r * 0.62,
      ];
    g.setAttribute('position', new THREE.Float32BufferAttribute(q, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([q[0], 0.7, q[2], q[3], 0.7, q[5], q[6], 0.7, q[8]], 3));
    paint(p, g, 0xeaf1f9);
  }
  return paintedGeometry(p);
}
/** A low snow hill: a smooth dome that runs out flat at its rim, so it grows out of the valley floor. */
export function hillGeometry(cx: number, cz: number, r: number, h: number, seed: number): THREE.BufferGeometry {
  const R = mulberry32(seed),
    ph = [R() * 6.28, R() * 6.28, R() * 6.28],
    rings = 7,
    seg = 26,
    pos: number[] = [];
  const P = (i: number, j: number) => {
    const f = i / rings,
      a = (j / seg) * 6.283,
      lump = 1 + 0.12 * Math.sin(a * 2 + ph[0]) + 0.07 * Math.sin(a * 5 + ph[1]);
    const y = h * hillShape(f) * (1 + 0.1 * Math.sin(a * 3 + ph[2]) * f);
    return [cx + Math.cos(a) * r * f * lump, y, cz + Math.sin(a) * r * f * lump];
  };
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < seg; j++) {
      const a = P(i, j),
        b = P(i, j + 1),
        c = P(i + 1, j + 1),
        d = P(i + 1, j);
      if (i > 0) pos.push(...a, ...c, ...b);
      pos.push(...a, ...d, ...c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
/** Height of a hill (as a share of its top) at a share `f` of its radius from its middle. */
export const hillShape = (f: number) => (f >= 1 ? 0 : (1 - f * f) * (1 - f * f));

// --------------------------------------------------------------------------- the giant snowman
/** A snowman `H` tall standing on (x,y,z), facing `yaw`: three snowballs, coal, a carrot, a scarf, a bucket, two branches. */
export function snowman(out: Painted, x: number, y: number, z: number, yaw: number, H: number): void {
  const k = H / 15,
    M = (lx: number, ly: number, lz: number, s = 1, sy = s, sz = s, pitch = 0, roll = 0) =>
      at(0, 0, 0).multiplyMatrices(at(x, y, z, yaw, k), at(lx, ly, lz, 0, s, sy, sz, pitch, roll));
  const ball = (ly: number, r: number, sq: number) =>
    paint(out, new THREE.IcosahedronGeometry(1, 2), 0xf4f8fd, M(0, ly, 0, r, r * sq, r), (v, c) => {
      // lumpy, and a blue shade underneath
      const n = 1 + 0.05 * Math.sin(v.x * 4.1 + v.z * 2.7) * Math.cos(v.y * 3.3);
      v.multiplyScalar(n);
      c.lerp(new THREE.Color(0xb9cfee), Math.max(0, -v.y) * 0.55);
    });
  ball(3.6, 4.5, 0.86);
  ball(9, 3.3, 0.88);
  ball(12.9, 2.35, 0.95);
  const coal = (lx: number, ly: number, lz: number, r = 0.34) =>
    paint(out, new THREE.IcosahedronGeometry(r, 0), 0x1d2026, M(lx, ly, lz));
  // eyes, a smile, three buttons (he faces local +z)
  coal(-0.85, 13.6, 2.05);
  coal(0.85, 13.6, 2.05);
  for (let i = -2; i <= 2; i++) coal(i * 0.42, 12.25 - 0.16 * (4 - i * i) * 0.5, 2.16 - 0.04 * i * i, 0.2);
  for (const ly of [7.9, 9.2, 10.5]) coal(0, ly, 3.2 + (ly > 10 ? -0.35 : 0), 0.4);
  paint(out, new THREE.ConeGeometry(0.38, 2.4, 7).rotateX(Math.PI / 2), 0xf08a24, M(0, 13, 3.3));
  // scarf: a red band round his neck and an end blown to one side
  paint(out, new THREE.TorusGeometry(2.25, 0.5, 6, 16).rotateX(Math.PI / 2), 0xc8402f, M(0, 11.15, 0, 1, 0.8, 1));
  paint(out, new THREE.BoxGeometry(0.9, 3.2, 0.35), 0xc8402f, M(1.9, 9.7, 1.7, 1, 1, 1, 0.15, -0.35));
  paint(out, new THREE.BoxGeometry(0.9, 0.5, 0.37), 0xf3e6c8, M(2.38, 8.5, 1.5, 1, 1, 1, 0.15, -0.35));
  // an upturned bucket for a hat, tipped back a little, with snow on it
  paint(out, new THREE.CylinderGeometry(1.25, 1.75, 2.3, 10), 0xb23a2c, M(0, 15.75, -0.25, 1, 1, 1, -0.16, 0.1));
  paint(out, new THREE.CylinderGeometry(1.32, 1.3, 0.35, 10), 0xf4f8fd, M(0.12, 16.95, -0.42, 1, 1, 1, -0.16, 0.1));
  // branch arms, thrown up and out, with twig fingers
  for (const s of [1, -1]) {
    const sh = new THREE.Vector3(s * 2.9, 9.9, 0),
      el = new THREE.Vector3(s * 6.4, 12.2, 0.4),
      m = at(x, y, z, yaw, k);
    const W = (v: THREE.Vector3) => v.clone().applyMatrix4(m);
    bar(out, W(sh), W(el), 0.32 * k, 0x5d4630);
    for (const [dx, dy, dz] of [
      [1.5, 1.9, 0.3],
      [1.9, 0.2, -0.4],
      [0.5, 1.9, -0.6],
    ] as const)
      bar(out, W(el), W(new THREE.Vector3(el.x + s * dx, el.y + dy, el.z + dz)), 0.2 * k, 0x5d4630, 4);
  }
}

// --------------------------------------------------------------------------- the gondola
/**
 * A lift pylon `h` tall on (x,y,z), its cross-arm square to the line (`yaw` is the line's bearing): a tapered
 * steel mast, a cross-arm with a sheave train at each end, a ladder, snow on the arm.
 */
export function pylon(out: Painted, x: number, y: number, z: number, yaw: number, h: number, half: number): void {
  const m = at(x, y, z, yaw),
    P = (lx: number, ly: number, lz: number, s = 1, sy = s, sz = s) =>
      new THREE.Matrix4().multiplyMatrices(m, at(lx, ly, lz, 0, s, sy, sz));
  paint(out, new THREE.CylinderGeometry(0.42, 0.95, h, 6), 0x7f8a96, P(0, h / 2, 0));
  paint(out, new THREE.CylinderGeometry(1.5, 1.7, 0.7, 6), 0x9aa2ad, P(0, 0.3, 0));
  paint(out, new THREE.BoxGeometry(2 * half + 1.6, 0.55, 0.7), 0x6c7783, P(0, h + 0.1, 0));
  paint(out, new THREE.BoxGeometry(2 * half + 1.3, 0.22, 0.9), 0xf4f8fd, P(0, h + 0.48, 0));
  for (const s of [1, -1]) {
    paint(out, new THREE.BoxGeometry(0.35, 0.5, 4.2), 0x3d4650, P(s * half, h - 0.3, 0));
    for (const dz of [-1.5, 0, 1.5])
      paint(
        out,
        new THREE.CylinderGeometry(0.42, 0.42, 0.24, 8).rotateZ(Math.PI / 2),
        0xc8402f,
        P(s * half, h - 0.62, dz),
      );
  }
}
/**
 * A lift station: a stone base, a timber shed open at the line's end, a red bullwheel under a snow-loaded roof.
 * (x,y,z) is the ground under its middle, `yaw` the bearing the line leaves on, `h` the cable's height there.
 */
export function liftStation(out: Painted, x: number, y: number, z: number, yaw: number, h: number, half: number): void {
  const m = at(x, y, z, yaw),
    P = (lx: number, ly: number, lz: number, s = 1, sy = s, sz = s, pitch = 0, roll = 0) =>
      new THREE.Matrix4().multiplyMatrices(m, at(lx, ly, lz, 0, s, sy, sz, pitch, roll));
  const w = 2 * half + 7,
    d = 13;
  paint(out, new THREE.BoxGeometry(w, Math.max(1.2, h - 3.6), d), 0x9aa0a8, P(0, Math.max(1.2, h - 3.6) / 2, -2));
  // side walls and a back wall of honey timber; the front is open for the cabins
  for (const s of [1, -1]) paint(out, new THREE.BoxGeometry(0.5, 5.2, d), 0xb9834f, P(s * (w / 2 - 0.25), h - 1, -2));
  paint(out, new THREE.BoxGeometry(w, 5.2, 0.5), 0xa5713f, P(0, h - 1, -2 - d / 2 + 0.25));
  // warm lit windows along the sides
  for (const s of [1, -1])
    for (const dz of [-5, -1.5, 2])
      paint(out, new THREE.BoxGeometry(0.2, 1.5, 2), 0xffd58a, P(s * (w / 2 + 0.02), h - 0.8, dz));
  // the roof: two snow-loaded slopes
  for (const s of [1, -1])
    paint(
      out,
      new THREE.BoxGeometry(w / 2 + 1.3, 0.6, d + 2),
      0xf4f8fd,
      P(s * (w / 4 + 0.25), h + 2.75, -2, 1, 1, 1, 0, -s * 0.42),
    );
  paint(out, new THREE.BoxGeometry(w + 1, 0.5, 0.6), 0x6e4a2b, P(0, h + 1.75, -2 + d / 2 + 0.7));
  // the bullwheel
  paint(out, new THREE.CylinderGeometry(half, half, 0.35, 18), 0xc8402f, P(0, h + 0.15, -3));
  paint(out, new THREE.CylinderGeometry(0.5, 0.5, 2.2, 8), 0x3d4650, P(0, h - 0.9, -3));
}
/**
 * A gondola cabin: its grip is at the origin on the cable, the cabin hangs below (about 5 m in all), the line
 * runs along local z. Red below, a band of dark glass, a white roof with snow.
 */
export function cabinGeometry(): THREE.BufferGeometry {
  const p = painted(),
    B = (w: number, h: number, d: number, y: number, c: number, x = 0, z = 0) =>
      paint(p, new THREE.BoxGeometry(w, h, d), c, at(x, y, z));
  B(0.5, 0.4, 1.3, 0, 0x3d4650);
  B(0.16, 1.9, 0.16, -0.95, 0x3d4650);
  B(2.6, 0.22, 3.2, -2, 0xf4f8fd);
  B(2.3, 0.3, 2.9, -2.2, 0xe9eef5);
  B(2.4, 1.15, 3, -2.9, 0x2a3f5c);
  B(2.5, 1.25, 3.1, -4.05, 0xc8402f);
  B(2.56, 0.16, 3.16, -3.45, 0xf3e6c8);
  // corner posts through the glass, and skis in the rack outside
  for (const sx of [1, -1]) for (const sz of [1, -1]) B(0.14, 1.2, 0.14, -2.9, 0xc8402f, sx * 1.22, sz * 1.52);
  B(0.1, 1.9, 0.12, -3.5, 0xf2c230, 1.34, 0.5);
  B(0.1, 1.9, 0.12, -3.5, 0x2fb7c9, 1.34, 0.75);
  return paintedGeometry(p);
}

// --------------------------------------------------------------------------- balloons
/**
 * A hot-air balloon about 24 m tall, its basket's floor at the origin: an envelope in two colours of gore under
 * a third at the crown and the skirt, a wicker basket, the burner's glow.
 */
export function balloonGeometry(a: number, b: number, trim: number): THREE.BufferGeometry {
  const p = painted(),
    gores = 12,
    rings = 9,
    R = 8.4,
    H = 17.5,
    y0 = 6.3;
  // the envelope's outline: a narrow mouth, swelling to its widest two thirds up, a round crown
  const prof = (f: number) => {
    const r = Math.sin(Math.PI * Math.pow(f, 0.62)) * (0.2 + 0.8 * Math.pow(f, 0.5));
    return [Math.max(0.13 * (1 - f), r) * R, y0 + H * f] as const;
  };
  const pos: number[] = [],
    col: number[] = [];
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < gores; j++) {
      const f0 = i / rings,
        f1 = (i + 1) / rings,
        [r0, ya] = prof(f0),
        [r1, yb] = prof(f1),
        a0 = (j / gores) * 6.283,
        a1 = ((j + 1) / gores) * 6.283;
      const A = [Math.cos(a0) * r0, ya, Math.sin(a0) * r0],
        Bq = [Math.cos(a1) * r0, ya, Math.sin(a1) * r0],
        C = [Math.cos(a1) * r1, yb, Math.sin(a1) * r1],
        D = [Math.cos(a0) * r1, yb, Math.sin(a0) * r1];
      pos.push(...A, ...C, ...Bq, ...A, ...D, ...C);
      _c.setHex(i === 0 || i === rings - 1 ? trim : (j + (i > rings / 2 ? 1 : 0)) % 2 ? a : b);
      // (each panel of a gore is flat: its normal points out from the middle of the panel, tipped by the outline's slope)
      const am = (a0 + a1) / 2,
        sl = Math.atan2(r0 - r1, yb - ya);
      _n.set(Math.cos(am) * Math.cos(sl), Math.sin(sl), Math.sin(am) * Math.cos(sl));
      for (let k = 0; k < 6; k++) {
        col.push(_c.r, _c.g, _c.b);
        p.nor.push(_n.x, _n.y, _n.z);
      }
    }
  p.pos.push(...pos);
  p.col.push(...col);
  paint(p, new THREE.BoxGeometry(2.2, 1.5, 2.2), 0x8a5a2e, at(0, 0.75, 0));
  paint(p, new THREE.BoxGeometry(2.36, 0.22, 2.36), 0x5d3d1f, at(0, 1.5, 0));
  paint(p, new THREE.ConeGeometry(0.5, 1.3, 6), 0xffc25a, at(0, 4.6, 0));
  for (const sx of [1, -1])
    for (const sz of [1, -1])
      bar(
        p,
        new THREE.Vector3(sx * 1, 1.5, sz * 1),
        new THREE.Vector3(sx * 1.05, y0 + 0.1, sz * 1.05),
        0.07,
        0x3a2a1a,
        3,
      );
  return paintedGeometry(p);
}
