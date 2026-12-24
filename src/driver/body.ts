// move better").
//
// SCULPTED, NOT ASSEMBLED. The first bodies were primitives pushed into each other (a barrel torso, tube arms, a ball
// for a shoulder): every join showed, and from behind (the race camera) the driver was a can with no shoulders. This
// body is one skin. Its shape is described as a distance field (a broad chest, a waist, a shoulder line, deltoids,
// arms with a bicep and a forearm), the parts melted into each other, and the field is meshed once per kart
// (surface nets). Shoulders, armpits and elbows are therefore continuous surface, with no seam to get wrong.
//
// The same field gives:
//   - shading: ambient occlusion baked per vertex (armpits, under the collar, where an arm passes the chest),
//   - fit: straps, seams and sleeve stripes are laid ON the surface by walking rays onto it,
//   - skin weights: every vertex knows how far along which limb it is.
//
// RIGGED. Seven bones, all siblings (no chain to solve): pelvis (stays in the seat), chest, an upper arm and a forearm
// per side, and the hands (which pivot on the kart's steering-wheel hub). The arms are placed each frame by two-bone
// reach from the moving shoulder to the hand on the wheel (racer.ts), so the elbows really bend.
//
// Still one draw call: one merged, indexed mesh with vertex colours. Built once per kart and shared; a suit colour
// change only repaints the colour buffer.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * Where the driver sits in a kart (kart space: +Z forward, Y up from the ground): the hips (`x` across, 0 = centred;
 * `lean`: radians tipped forward from the hips), and the kart's own steering wheel, which the hands grip: its hub,
 * rim radius (`ry`: its radius up the wheel, when the model's wheel is an oval), how far its top tips forward (degrees),
 * the rim's thickness (tube radius) and, for the SuiCart's voxel wheel, `square`.
 */
export type DriverSeat = {
  x?: number;
  y: number;
  z: number;
  lean?: number;
  rim: { hub: readonly [number, number, number]; r: number; ry?: number; tilt: number; t: number; square?: boolean };
};

export const BONE = { pelvis: 0, chest: 1, upper: [2, 4], fore: [3, 5], hands: 6, count: 7 } as const;
export const PAINT = { suit: 0, trim: 1, accent: 2, glove: 3, strap: 4, pad: 5, metal: 6, dial: 7, seam: 8 } as const;

/** One kart's body: the mesh data (hips at the origin, +Z forward) and what the motion needs to pose it. */
export type BodyRig = {
  position: Float32Array;
  normal: Float32Array;
  index: Uint16Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  /** Per vertex: which colour (PAINT), how far it is blended toward the trim colour, and its baked shade. */
  paint: Uint8Array;
  toTrim: Float32Array;
  shade: Float32Array;
  /** Rest pose. Arms: side -1, side +1; shoulder, elbow, wrist; the way the elbow points; where the hand holds the rim. */
  arms: {
    S: THREE.Vector3;
    E: THREE.Vector3;
    W: THREE.Vector3;
    pole: THREE.Vector3;
    side: number;
    grip: THREE.Vector3;
  }[];
  hub: THREE.Vector3;
  axis: THREE.Vector3;
  chestPivot: THREE.Vector3;
  tilt: number;
  triangles: number;
  /** How the driver was fitted to this kart's wheel: leaning forward (radians) and sitting forward (metres). */
  lean: number;
  slide: number;
};

type V3 = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Melt two shapes into each other over a distance k (0 = a hard join). */
const smin = (a: number, b: number, k: number) => {
  if (k < 1e-5) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const ell = (x: number, y: number, z: number, rx: number, ry: number, rz: number) => {
  const ax = x / rx,
    ay = y / ry,
    az = z / rz,
    k0 = Math.sqrt(ax * ax + ay * ay + az * az),
    bx = ax / rx,
    by = ay / ry,
    bz = az / rz,
    k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
};
/** A cone with rounded ends from a (radius r1) to b (radius r2): a limb segment. */
function roundCone(a: V3, b: V3, r1: number, r2: number) {
  const bx = b.x - a.x,
    by = b.y - a.y,
    bz = b.z - a.z,
    l2 = bx * bx + by * by + bz * bz,
    rr = r1 - r2,
    a2 = l2 - rr * rr,
    il2 = 1 / l2,
    sg = Math.sign(rr);
  return (px: number, py: number, pz: number) => {
    const ax = px - a.x,
      ay = py - a.y,
      az = pz - a.z,
      y = ax * bx + ay * by + az * bz,
      z = y - l2;
    const cx = ax * l2 - bx * y,
      cy = ay * l2 - by * y,
      cz = az * l2 - bz * y,
      x2 = cx * cx + cy * cy + cz * cz,
      y2 = y * y * l2,
      z2 = z * z * l2,
      k = sg * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
  };
}
type Field = (x: number, y: number, z: number) => number;
const grad = (f: Field, p: V3, e = 0.004) =>
  v3(
    f(p.x + e, p.y, p.z) - f(p.x - e, p.y, p.z),
    f(p.x, p.y + e, p.z) - f(p.x, p.y - e, p.z),
    f(p.x, p.y, p.z + e) - f(p.x, p.y, p.z - e),
  ).normalize();
/** Walk a ray onto a shape's surface (null if it misses). */
function trace(f: Field, o: V3, d: V3, max = 1.4): V3 | null {
  let t = 0;
  for (let i = 0; i < 96; i++) {
    const dist = f(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
    if (dist < 0.0005) return v3(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
    t += Math.min(dist, 0.04);
    if (t > max) return null;
  }
  return v3(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
}
/** Piecewise-smooth value through [t,value] keys. */
const keys = (t: number, k: readonly (readonly [number, number])[]) => {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++)
    if (t <= k[i][0]) {
      const u = smooth(k[i - 1][0], k[i][0], t);
      return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * u;
    }
  return k[k.length - 1][1];
};
const basis = (x: V3, y: V3, z: V3) =>
  new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
const at = (p: V3, q = new THREE.Quaternion(), s = v3(1, 1, 1)) => new THREE.Matrix4().compose(p, q, s);
/** A tube that narrows along a curve (a finger, a seam). */
function tube(
  curve: THREE.Curve<THREE.Vector3>,
  r0: number,
  r1: number,
  segs: number,
  radial: number,
): THREE.BufferGeometry {
  const f = curve.computeFrenetFrames(segs, false),
    pos: number[] = [],
    idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs,
      p = curve.getPointAt(t),
      N = f.normals[i],
      B = f.binormals[i],
      r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2,
        c = Math.cos(a) * r,
        d = Math.sin(a) * r;
      pos.push(p.x + c * N.x + d * B.x, p.y + c * N.y + d * B.y, p.z + c * N.z + d * B.z);
    }
  }
  for (let i = 0; i < segs; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j,
        b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Which way an elbow points (out and a little down, so the arms show from behind): the same at rest and in motion. */
export const elbowPole = (side: number, out = new THREE.Vector3()) => out.set(side, -0.42, -0.08);

/** How fine the skin is meshed (metres a cell). */
const CELL = 0.033;

const SHOULDER = [0.272, 0.388, -0.018] as const;
/** Where a hand holds the rim: `grip` degrees above the hub's level (ten-to-two is 24). The rim may be an oval. */
function rimGrip(R: DriverSeat['rim'], hub: V3, side: number, grip: number): { P: V3; t: V3; o: V3 } {
  const wt = (R.tilt * Math.PI) / 180,
    U = v3(0, Math.cos(wt), Math.sin(wt)),
    X = v3(1, 0, 0);
  // The SuiCart's voxel wheel: hold the side bars, a little above the hub.
  if (R.square)
    return {
      P: hub
        .clone()
        .addScaledVector(X, side * R.r)
        .addScaledVector(U, 0.03),
      t: U,
      o: X.clone().multiplyScalar(side),
    };
  const a = (grip * Math.PI) / 180,
    rx = R.r,
    ry = R.ry ?? R.r,
    ca = Math.cos(a),
    sa = Math.sin(a);
  return {
    P: hub
      .clone()
      .addScaledVector(X, side * ca * rx)
      .addScaledVector(U, sa * ry),
    o: X.clone()
      .multiplyScalar((side * ca) / rx)
      .addScaledVector(U, sa / ry)
      .normalize(),
    t: X.clone()
      .multiplyScalar(-side * sa * rx)
      .addScaledVector(U, ca * ry)
      .normalize(),
  };
}
/** The longest an arm may be (shoulder to wrist along the arm) before the driver moves to the wheel instead. */
const ARM_MAX = 0.7;
const armLength = (reach: number) => reach * 1.085 + Math.max(0, 0.5 - reach) * 0.1;
export function fitToWheel(seat: DriverSeat): { lean: number; slide: number; grip: number } {
  const R = seat.rim,
    wt = (R.tilt * Math.PI) / 180,
    Nw = v3(0, Math.sin(wt), -Math.cos(wt)),
    base = seat.lean ?? 0;
  let best = { lean: base, slide: 0, grip: 24 };
  for (let u = 0; u <= 1.0001; u += 0.05) {
    const lean = base + 0.3 * u,
      slide = 0.24 * u * u,
      grip = 24 - 42 * Math.min(1, u * 1.5),
      tilt = lean - 0.1,
      c = Math.cos(tilt),
      s = Math.sin(tilt);
    const hub = v3(...R.hub).sub(v3(seat.x ?? 0, seat.y, seat.z + slide));
    let reach = 0;
    for (const side of [-1, 1]) {
      const S = v3(SHOULDER[0] * side, SHOULDER[1] * c - SHOULDER[2] * s, SHOULDER[1] * s + SHOULDER[2] * c),
        { P, t, o } = rimGrip(R, hub, side, grip);
      reach = Math.max(reach, S.distanceTo(gloveFrame(P, t, o, Nw, R.t, S.clone().sub(P).normalize()).wrist));
    }
    best = { lean, slide, grip };
    if (armLength(reach) <= ARM_MAX) break;
  }
  return best;
}

export function buildBody(seat: DriverSeat): BodyRig {
  // ------------------------------------------------------------ the shape
  // The torso leans back a touch in the seat (and forward toward a far-off wheel: seat.lean).
  const fit = fitToWheel(seat),
    tilt = fit.lean - 0.1,
    ct = Math.cos(tilt),
    st = Math.sin(tilt);
  const toRest = (x: number, y: number, z: number) => v3(x, y * ct - z * st, y * st + z * ct);
  const dirRest = toRest;
  // Torso (in its own upright frame): a waist, a broad chest, a shoulder line wider than both, the base of the neck.
  const torso: Field = (x, y, z) => {
    const yl = y * ct + z * st,
      zl = -y * st + z * ct;
    let d = ell(x, yl - 0.09, zl, 0.195, 0.21, 0.15);
    d = smin(d, ell(x, yl - 0.3, zl - 0.005, 0.262, 0.165, 0.168), 0.08);
    const cx = Math.max(Math.abs(x) - 0.2, 0),
      gy = yl - 0.398,
      gz = zl + 0.018;
    d = smin(d, Math.sqrt(cx * cx + gy * gy + gz * gz) - 0.082, 0.06);
    const ny = yl - 0.455,
      nz = zl + 0.02;
    return smin(d, Math.sqrt(x * x + ny * ny + nz * nz) - 0.105, 0.05);
  };
  // The wheel and the hands on it.
  const R = seat.rim,
    hub = v3(...R.hub).sub(v3(seat.x ?? 0, seat.y, seat.z + fit.slide)),
    wt = (R.tilt * Math.PI) / 180;
  const Nw = v3(0, Math.sin(wt), -Math.cos(wt));
  const arms = [-1, 1].map((side) => {
    const { P, t, o } = rimGrip(R, hub, side, fit.grip);
    const S = toRest(SHOULDER[0] * side, SHOULDER[1], SHOULDER[2]);
    // The elbow points out and a little down, so the arms show from behind. Solved twice: the cuff lines up with the
    // forearm, which depends on where the elbow is, which depends on where the wrist (the cuff's end) is.
    const reach = (W: V3) => {
      const L = S.distanceTo(W),
        total = armLength(L),
        Lu = total * 0.52,
        Lf = total * 0.48,
        dir = W.clone().sub(S).normalize();
      const pole = elbowPole(side);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const a = (Lu * Lu - Lf * Lf + L * L) / (2 * L),
        h = Math.sqrt(Math.max(0, Lu * Lu - a * a));
      return { E: S.clone().addScaledVector(dir, a).addScaledVector(pole, h), pole };
    };
    let hand = gloveFrame(P, t, o, Nw, R.t, S.clone().sub(P).normalize()),
      bend = reach(hand.wrist);
    for (let i = 0; i < 2; i++) {
      hand = gloveFrame(P, t, o, Nw, R.t, bend.E.clone().sub(hand.W).normalize());
      bend = reach(hand.wrist);
    }
    const E = bend.E,
      W = hand.wrist,
      dU = E.clone().sub(S).normalize(),
      dF = W.clone().sub(E).normalize();
    // Upper arm and forearm, a deltoid over the shoulder, a bicep, and the forearm's swell below the elbow.
    const up = roundCone(S, E, 0.084, 0.064),
      fo = roundCone(E, W, 0.067, 0.047);
    const D = S.clone().add(v3(side * 0.004, 0.01, 0)),
      B = S.clone()
        .lerp(E, 0.5)
        .add(v3(0, 0.014, 0)),
      F = E.clone().lerp(W, 0.3);
    const lo = S.clone().min(E).min(W).subScalar(0.2),
      hi = S.clone().max(E).max(W).addScalar(0.2);
    const sph = (c: V3, r: number, x: number, y: number, z: number) =>
      Math.sqrt((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2) - r;
    const f: Field = (x, y, z) => {
      if (x < lo.x || x > hi.x || y < lo.y || y > hi.y || z < lo.z || z > hi.z) return 9;
      let d = smin(up(x, y, z), fo(x, y, z), 0.03);
      d = smin(d, sph(D, 0.096, x, y, z), 0.045);
      d = smin(d, sph(B, 0.075, x, y, z), 0.04);
      return smin(d, sph(F, 0.0675, x, y, z), 0.04);
    };
    return { side, S, E, W, dU, dF, pole: bend.pole, f, hand, P, t, o, Lu: S.distanceTo(E), Lf: E.distanceTo(W) };
  });
  /** The whole skin: torso and arms, melted together round the shoulder only (an arm passing the chest stays apart). */
  const body: Field = (x, y, z) => {
    let d = torso(x, y, z);
    for (const A of arms) {
      const a = A.f(x, y, z);
      if (a > 1) continue;
      const ds = Math.sqrt((x - A.S.x) ** 2 + (y - A.S.y) ** 2 + (z - A.S.z) ** 2);
      d = smin(d, a, 0.06 * (1 - smooth(0.09, 0.24, ds)));
    }
    return d;
  };
  // The collar and the head, for shading only (they cast shade on the shoulders).
  const collarAt = toRest(0, 0.5, -0.025),
    CR = 0.148,
    CT = 0.058;
  const collar: Field = (x, y, z) => {
    const yl = y * ct + z * st - 0.5,
      zl = (-y * st + z * ct + 0.025) / 0.92,
      xl = x / 1.1,
      q = Math.sqrt(xl * xl + zl * zl) - CR;
    return Math.sqrt(q * q + yl * yl) - CT;
  };
  const headAt = toRest(0, 0.82, 0);
  const occluders: Field = (x, y, z) =>
    Math.min(body(x, y, z), collar(x, y, z), ell(x - headAt.x, y - headAt.y, z - headAt.z, 0.31, 0.29, 0.29));

  // ------------------------------------------------------------ whose skin is it (weights, paint)
  const nearestArm = (x: number, y: number, z: number) => {
    const a0 = arms[0].f(x, y, z),
      a1 = arms[1].f(x, y, z);
    return a0 < a1 ? { A: arms[0], a: a0 } : { A: arms[1], a: a1 };
  };
  /** How much of the point belongs to an arm (0..1) and which. */
  const armShare = (x: number, y: number, z: number) => {
    const { A, a } = nearestArm(x, y, z),
      dT = torso(x, y, z);
    const ds = Math.sqrt((x - A.S.x) ** 2 + (y - A.S.y) ** 2 + (z - A.S.z) ** 2),
      kb = 0.045 * (1 - smooth(0.1, 0.22, ds));
    const s = kb > 1e-4 ? clamp(0.5 + (dT - a) / (2 * kb), 0, 1) : a < dT ? 1 : 0;
    return { A, s };
  };
  /** Bone weights for a point on (or lying on) the skin: [bone,weight] x4. */
  const weightsAt = (x: number, y: number, z: number): number[] => {
    const { A, s } = armShare(x, y, z),
      si = A.side < 0 ? 0 : 1,
      w = new Array<number>(BONE.count).fill(0);
    let arm = 0;
    if (s > 0) {
      const rx = x - A.S.x,
        ry = y - A.S.y,
        rz = z - A.S.z,
        along = rx * A.dU.x + ry * A.dU.y + rz * A.dU.z;
      arm = s * smooth(-0.03, 0.11, along);
      const ex = x - A.E.x,
        ey = y - A.E.y,
        ez = z - A.E.z,
        bis = A.dU.clone().add(A.dF).normalize();
      const wf = smooth(-0.05, 0.05, ex * bis.x + ey * bis.y + ez * bis.z),
        wh = 0.5 * smooth(A.Lf - 0.05, A.Lf, ex * A.dF.x + ey * A.dF.y + ez * A.dF.z);
      w[BONE.upper[si]] = arm * (1 - wf);
      w[BONE.fore[si]] = arm * wf * (1 - wh);
      w[BONE.hands] = arm * wf * wh;
    }
    const yl = y * ct + z * st,
      chest = (1 - arm) * smooth(0.04, 0.27, yl);
    w[BONE.chest] = chest;
    w[BONE.pelvis] = 1 - arm - chest;
    const order = w
        .map((v, i) => [i, v] as [number, number])
        .sort((p, q) => q[1] - p[1])
        .slice(0, 4),
      sum = order.reduce((t, [, v]) => t + v, 0) || 1;
    return order.flatMap(([i, v]) => [i, v / sum]);
  };

  // ------------------------------------------------------------ collecting the mesh
  let P: number[] = [],
    N: number[] = [],
    SLOT: number[] = [],
    TRIM: number[] = [],
    SI: number[] = [],
    SW: number[] = [];
  const I: number[] = [];
  /** Skin that can never be seen (under the collar, inside the seat, inside a glove's cuff): its triangles are left out. */
  const hidden: boolean[] = [];
  const vert = (p: V3, n: V3, slot: number, bone: number | 'skin', trim = 0) => {
    P.push(p.x, p.y, p.z);
    N.push(n.x, n.y, n.z);
    SLOT.push(slot);
    TRIM.push(trim);
    if (bone === 'skin') {
      const w = weightsAt(p.x, p.y, p.z);
      SI.push(w[0], w[2], w[4], w[6]);
      SW.push(w[1], w[3], w[5], w[7]);
    } else {
      SI.push(bone, 0, 0, 0);
      SW.push(1, 0, 0, 0);
    }
    return P.length / 3 - 1;
  };
  /** Add a ready-made shape. `bone`: a bone it rides rigidly, or 'skin' to move with the skin under it. */
  const add = (g: THREE.BufferGeometry, slot: number, bone: number | 'skin', m?: THREE.Matrix4) => {
    if (m) g.applyMatrix4(m);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal'),
      base = P.length / 3,
      a = v3(),
      b = v3();
    for (let i = 0; i < p.count; i++) vert(a.fromBufferAttribute(p, i), b.fromBufferAttribute(n, i), slot, bone);
    if (g.index) for (let i = 0; i < g.index.count; i++) I.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) I.push(base + i);
    g.dispose();
  };

  // ------------------------------------------------------------ the skin (surface nets over the field)
  {
    const lo = v3(-0.4, -0.08, -0.3),
      hi = v3(0.4, 0.62, 0.3);
    for (const A of arms)
      for (const q of [A.S, A.E, A.W]) {
        lo.min(q.clone().subScalar(0.13));
        hi.max(q.clone().addScalar(0.13));
      }
    lo.y = Math.max(lo.y, -0.1);
    const h = CELL,
      nx = Math.ceil((hi.x - lo.x) / h) + 2,
      ny = Math.ceil((hi.y - lo.y) / h) + 2,
      nz = Math.ceil((hi.z - lo.z) / h) + 2;
    const val = new Float32Array(nx * ny * nz).fill(1),
      id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
    // Only where there can be skin: the torso's box and a box round each limb segment.
    const boxes: [V3, V3][] = [[v3(-0.4, -0.1, -0.3), v3(0.4, 0.62, 0.3)]];
    for (const A of arms)
      for (const [a, b] of [
        [A.S, A.E],
        [A.E, A.W],
      ])
        boxes.push([a.clone().min(b).subScalar(0.13), a.clone().max(b).addScalar(0.13)]);
    const done = new Uint8Array(nx * ny * nz);
    for (const [a, b] of boxes) {
      const i0 = Math.max(0, Math.floor((a.x - lo.x) / h)),
        i1 = Math.min(nx - 1, Math.ceil((b.x - lo.x) / h));
      const j0 = Math.max(0, Math.floor((a.y - lo.y) / h)),
        j1 = Math.min(ny - 1, Math.ceil((b.y - lo.y) / h));
      const k0 = Math.max(0, Math.floor((a.z - lo.z) / h)),
        k1 = Math.min(nz - 1, Math.ceil((b.z - lo.z) / h));
      for (let k = k0; k <= k1; k++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const q = id(i, j, k);
            if (done[q]) continue;
            done[q] = 1;
            val[q] = body(lo.x + i * h, lo.y + j * h, lo.z + k * h);
          }
    }
    const cell = new Int32Array(nx * ny * nz).fill(-1),
      C = [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [1, 1, 0],
        [0, 0, 1],
        [1, 0, 1],
        [0, 1, 1],
        [1, 1, 1],
      ];
    const EDGE = [
        [0, 1],
        [2, 3],
        [4, 5],
        [6, 7],
        [0, 2],
        [1, 3],
        [4, 6],
        [5, 7],
        [0, 4],
        [1, 5],
        [2, 6],
        [3, 7],
      ],
      cv = new Float32Array(8);
    for (let k = 0; k < nz - 1; k++)
      for (let j = 0; j < ny - 1; j++)
        for (let i = 0; i < nx - 1; i++) {
          let mask = 0;
          for (let c = 0; c < 8; c++) {
            cv[c] = val[id(i + C[c][0], j + C[c][1], k + C[c][2])];
            if (cv[c] < 0) mask |= 1 << c;
          }
          if (mask === 0 || mask === 255) continue;
          let sx = 0,
            sy = 0,
            sz = 0,
            n = 0;
          for (const [a, b] of EDGE) {
            if (cv[a] < 0 === cv[b] < 0) continue;
            const t = cv[a] / (cv[a] - cv[b]);
            sx += C[a][0] + (C[b][0] - C[a][0]) * t;
            sy += C[a][1] + (C[b][1] - C[a][1]) * t;
            sz += C[a][2] + (C[b][2] - C[a][2]) * t;
            n++;
          }
          const p = v3(lo.x + (i + sx / n) * h, lo.y + (j + sy / n) * h, lo.z + (k + sz / n) * h);
          // Pull the vertex onto the true surface (two steps along the field's slope): rounder than the grid alone.
          for (let s = 0; s < 2; s++) {
            const g = grad(body, p, 0.003);
            p.addScaledVector(g, -body(p.x, p.y, p.z));
          }
          // Soft two-tone: darker panels down the sides of the torso and along the insides of the arms.
          const { A, s } = armShare(p.x, p.y, p.z),
            yl = p.y * ct + p.z * st,
            zl = -p.y * st + p.z * ct;
          let trim =
            (1 - s) *
            Math.exp(-(((Math.abs(Math.atan2(Math.abs(p.x), zl)) - Math.PI / 2) / 0.3) ** 2)) *
            smooth(0, 0.05, yl) *
            (1 - smooth(0.2, 0.3, yl)) *
            0.85;
          if (s > 0) {
            const rx = p.x - A.S.x,
              ry = p.y - A.S.y,
              rz = p.z - A.S.z,
              al = rx * A.dU.x + ry * A.dU.y + rz * A.dU.z;
            const inner = v3(-A.side * 0.75, -1, 0).normalize(),
              nrm = grad(body, p);
            trim = Math.max(trim, s * 0.8 * smooth(0.3, 0.75, nrm.dot(inner)) * smooth(0.1, 0.2, al));
          }
          const vi = (cell[id(i, j, k)] = vert(p, grad(body, p), PAINT.suit, 'skin', trim));
          hidden[vi] =
            yl < -0.004 ||
            collar(p.x, p.y, p.z) < -0.012 ||
            (s > 0.5 && (p.x - A.E.x) * A.dF.x + (p.y - A.E.y) * A.dF.y + (p.z - A.E.z) * A.dF.z > A.Lf - 0.018);
        }
    for (let k = 1; k < nz - 1; k++)
      for (let j = 1; j < ny - 1; j++)
        for (let i = 1; i < nx - 1; i++) {
          const v0 = val[id(i, j, k)] < 0;
          for (let a = 0; a < 3; a++) {
            const e = [0, 0, 0];
            e[a] = 1;
            if (v0 === val[id(i + e[0], j + e[1], k + e[2])] < 0) continue;
            const u = [0, 0, 0],
              w = [0, 0, 0];
            u[(a + 1) % 3] = 1;
            w[(a + 2) % 3] = 1;
            const c0 = cell[id(i, j, k)],
              c1 = cell[id(i - u[0], j - u[1], k - u[2])],
              c2 = cell[id(i - u[0] - w[0], j - u[1] - w[1], k - u[2] - w[2])],
              c3 = cell[id(i - w[0], j - w[1], k - w[2])];
            if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) continue;
            for (const [a0, a1, a2] of v0
              ? [
                  [c0, c1, c2],
                  [c0, c2, c3],
                ]
              : [
                  [c0, c2, c1],
                  [c0, c3, c2],
                ])
              if (!(hidden[a0] && hidden[a1] && hidden[a2])) I.push(a0, a1, a2);
          }
        }
  }

  // ------------------------------------------------------------ laid on the skin
  const Y0 = 0.27;
  /** A point on the torso, found by a level ray toward the spine: `phi` round the body (0 = front), `yl` up it. */
  const ring = (phi: number, yl: number) => {
    const o = toRest(Math.sin(phi) * 0.8, yl, Math.cos(phi) * 0.8),
      p = trace(torso, o, toRest(0, yl, 0).sub(o).normalize());
    return p ? { p, n: grad(torso, p) } : null;
  };
  /** A point on the torso found in the upright plane `xl` from the middle: `th` 0 = front, pi/2 = from above, pi = behind. */
  const arc = (th: number, xl: number) => {
    const o = toRest(xl, Y0 + Math.sin(th) * 0.8, Math.cos(th) * 0.8),
      p = trace(torso, o, toRest(xl, Y0, 0).sub(o).normalize());
    return p ? { p, n: grad(torso, p) } : null;
  };
  type On = { p: V3; n: V3 };
  /** A flat padded strap along points on the skin: a bar with chamfered edges. Returns its frames (for buckles). */
  const strap = (pts: On[], width: (u: number) => number, thick: (u: number) => number, slot: number) => {
    const n = pts.length - 1,
      fr = pts.map((q, i) => {
        const t = pts[Math.min(n, i + 1)].p
            .clone()
            .sub(pts[Math.max(0, i - 1)].p)
            .normalize(),
          nn = q.n.clone().addScaledVector(t, -q.n.dot(t)).normalize();
        return { p: q.p, n: nn, t, b: t.clone().cross(nn).normalize() };
      });
    // (No underside: it lies on the skin.)
    const sec: [number, number][] = [
        [-1, -0.35],
        [-0.8, 1],
        [0.8, 1],
        [1, -0.35],
      ],
      S = sec.length,
      pos: number[] = [],
      idx: number[] = [];
    fr.forEach((f, i) => {
      const u = i / n,
        w = width(u) / 2,
        h = thick(u);
      for (const [x, y] of sec) {
        const p = f.p
          .clone()
          .addScaledVector(f.b, x * w)
          .addScaledVector(f.n, y * h);
        pos.push(p.x, p.y, p.z);
      }
    });
    for (let i = 0; i < n; i++)
      for (let j = 0; j < S - 1; j++) {
        const a = i * S + j,
          b = a + 1,
          c = a + S,
          d = b + S;
        idx.push(a, b, c, b, d, c);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    add(g, slot, 'skin');
    return fr;
  };
  const sample = (n: number, f: (u: number) => On | null) => {
    const out: On[] = [];
    for (let i = 0; i <= n; i++) {
      const q = f(i / n);
      if (q) out.push(q);
    }
    return out;
  };
  /** A thin seam through points on the skin. */
  const seam = (pts: On[]) => {
    if (pts.length > 2)
      add(
        tube(
          new THREE.CatmullRomCurve3(pts.map((q) => q.p.clone().addScaledVector(q.n, 0.0015))),
          0.006,
          0.006,
          pts.length,
          3,
        ),
        PAINT.seam,
        'skin',
      );
  };

  // Seams: two panel seams down the front and two down the back, and a yoke across the shoulder blades (the part the
  // race camera sees).
  for (const side of [-1, 1]) {
    seam(sample(4, (u) => ring(side * (0.4 + 0.08 * u), 0.03 + 0.36 * u)));
    seam(sample(4, (u) => ring(side * (Math.PI - 0.44 - 0.1 * u), 0.03 + 0.36 * u)));
  }
  seam(
    sample(9, (u) => {
      const a = (u - 0.5) * 2;
      return ring(Math.PI + a * 1.25, 0.33 + 0.05 * a * a);
    }),
  );
  seam(sample(3, (u) => ring(Math.PI, 0.04 + 0.28 * u)));

  // The harness: two shoulder belts from the buckle, up the chest, over the shoulders and down the back, padded where
  // they cross the shoulders; two lap belts; a cam-lock buckle; an adjuster on each chest belt.
  const beltX = [
      [-0.9, 0.03],
      [-0.3, 0.075],
      [0.5, 0.128],
      [1.57, 0.168],
      [2.6, 0.14],
      [3.95, 0.09],
    ] as const,
    T0 = -0.88,
    T1 = 3.9;
  for (const side of [-1, 1]) {
    const fr = strap(
      sample(24, (u) => {
        const th = T0 + (T1 - T0) * u;
        return arc(th, side * keys(th, beltX));
      }),
      () => 0.078,
      () => 0.013,
      PAINT.strap,
    );
    strap(
      sample(7, (u) => {
        const th = 0.75 + 1.75 * u;
        return arc(th, side * keys(th, beltX));
      }),
      (u) => 0.1 - 0.02 * Math.abs(u - 0.5) * 2,
      (u) => 0.026 - 0.01 * Math.abs(u - 0.5) * 2,
      PAINT.pad,
    );
    const f = fr[Math.round(fr.length * 0.19)];
    add(
      new THREE.BoxGeometry(0.088, 0.028, 0.012),
      PAINT.dial,
      'skin',
      at(f.p.clone().addScaledVector(f.n, 0.016), basis(f.b, f.t, f.n)),
    );
    strap(
      sample(6, (u) => ring(side * (0.07 + 1.4 * u), 0.118 - 0.09 * u)),
      () => 0.078,
      () => 0.013,
      PAINT.strap,
    );
  }
  const bk = ring(0, 0.122);
  if (bk) {
    const bx = v3(1, 0, 0),
      by = bk.n.clone().cross(bx).normalize(),
      q = basis(bx, by, bk.n);
    add(
      new RoundedBoxGeometry(0.112, 0.1, 0.022, 1, 0.01),
      PAINT.metal,
      'skin',
      at(bk.p.clone().addScaledVector(bk.n, 0.012), q),
    );
    add(
      new THREE.CylinderGeometry(0.035, 0.038, 0.016, 10),
      PAINT.dial,
      'skin',
      at(
        bk.p.clone().addScaledVector(bk.n, 0.028),
        q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), Math.PI / 2)),
      ),
    );
    add(
      new THREE.BoxGeometry(0.05, 0.009, 0.008),
      PAINT.accent,
      'skin',
      at(
        bk.p.clone().addScaledVector(bk.n, 0.037),
        q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), 0.6)),
      ),
    );
  }

  // The rolled collar, with piping round its outer edge.
  const upQ = new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), tilt),
    flat = upQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), Math.PI / 2));
  add(new THREE.TorusGeometry(CR, CT, 7, 16), PAINT.suit, BONE.chest, at(collarAt, flat, v3(1.1, 0.92, 1)));
  add(
    new THREE.TorusGeometry(CR + CT - 0.006, 0.013, 4, 16),
    PAINT.accent,
    BONE.chest,
    at(collarAt, flat, v3(1.1, 0.92, 1)),
  );

  // The sleeve stripe: a band lying on the skin from under the collar, over the shoulder and down the top of the arm.
  for (const A of arms) {
    const side = A.side,
      up = dirRest(0, 1, 0),
      armTop = v3(side * 0.8, 1, 0).normalize();
    const path = new THREE.CatmullRomCurve3(
      [
        toRest(side * 0.13, 0.4, -0.018),
        toRest(side * 0.21, 0.398, -0.018),
        A.S.clone().addScaledVector(A.dU, 0.02),
        A.S.clone().lerp(A.E, 0.55),
        A.E,
        A.E.clone().lerp(A.W, 0.5),
        A.W.clone().addScaledVector(A.dF, -0.035),
      ],
      false,
      'centripetal',
    );
    const NU = 32,
      cols = [-1, 0, 1],
      rows: number[][] = [],
      uS = 0.3;
    for (let i = 0; i <= NU; i++) {
      const u = i / NU,
        c = path.getPointAt(u),
        tg = path.getTangentAt(u).normalize();
      const want = up.clone().lerp(armTop, smooth(uS - 0.12, uS + 0.12, u)),
        ref = want.addScaledVector(tg, -want.dot(tg)).normalize();
      const mid = trace(body, c.clone().addScaledVector(ref, 0.17), ref.clone().negate());
      const r = mid ? Math.max(0.04, mid.distanceTo(c)) : 0.07,
        half = Math.min(0.6, 0.026 / r),
        row: number[] = [];
      cols.forEach((k) => {
        const dir = ref.clone().applyAxisAngle(tg, k * half),
          hit =
            trace(body, c.clone().addScaledVector(dir, 0.17), dir.clone().negate()) ??
            c.clone().addScaledVector(dir, r);
        const n = grad(body, hit);
        row.push(vert(hit.addScaledVector(n, k === 0 ? 0.0065 : 0.003), n, PAINT.accent, 'skin'));
      });
      rows.push(row);
    }
    for (let i = 0; i < NU; i++)
      for (let j = 0; j < cols.length - 1; j++) {
        const a = rows[i][j],
          b = rows[i][j + 1],
          c = rows[i + 1][j],
          d = rows[i + 1][j + 1];
        if (side > 0) I.push(a, b, c, b, d, c);
        else I.push(a, c, b, b, c, d);
      }
  }

  // The gloves, closed round the rim. They ride the hands bone.
  for (const A of arms) gloveParts(A.P, A.t, A.o, Nw, R.t, A.hand, (g, slot, m) => add(g, slot, BONE.hands, m));

  // Drop the vertices nothing uses any more (the hidden skin).
  {
    const n = P.length / 3,
      map = new Int32Array(n).fill(-1);
    let m = 0;
    for (const i of I) if (map[i] < 0) map[i] = m++;
    const pack = (src: number[], w: number) => {
      const out = new Array<number>(m * w);
      for (let i = 0; i < n; i++) {
        const j = map[i];
        if (j >= 0) for (let c = 0; c < w; c++) out[j * w + c] = src[i * w + c];
      }
      return out;
    };
    P = pack(P, 3);
    N = pack(N, 3);
    SLOT = pack(SLOT, 1);
    TRIM = pack(TRIM, 1);
    SI = pack(SI, 4);
    SW = pack(SW, 4);
    for (let i = 0; i < I.length; i++) I[i] = map[I[i]];
  }

  // ------------------------------------------------------------ baked shade
  // Ambient occlusion from the field: how crowded the space just off each vertex is. Plus a little sky/ground tone,
  // and the body darkening as it sinks into the seat.
  const count = P.length / 3,
    shade = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = P[i * 3],
      y = P[i * 3 + 1],
      z = P[i * 3 + 2],
      nx = N[i * 3],
      ny = N[i * 3 + 1],
      nz = N[i * 3 + 2];
    let occ = 0;
    const here = Math.max(0, occluders(x, y, z));
    for (const [s, w] of [
      [0.025, 0.34],
      [0.05, 0.3],
      [0.085, 0.22],
      [0.13, 0.14],
    ] as const)
      occ += w * clamp((here + s - occluders(x + nx * s, y + ny * s, z + nz * s)) / s, 0, 1);
    const yl = y * ct + z * st;
    shade[i] =
      (1 - 0.72 * clamp(occ * 1.25, 0, 1)) *
      (0.84 + 0.16 * (0.5 + 0.5 * ny)) *
      (SLOT[i] === PAINT.glove ? 1 : 0.66 + 0.34 * smooth(-0.02, 0.2, yl));
  }
  return {
    position: new Float32Array(P),
    normal: new Float32Array(N),
    index: new Uint16Array(I),
    skinIndex: new Uint16Array(SI),
    skinWeight: new Float32Array(SW),
    paint: new Uint8Array(SLOT),
    toTrim: new Float32Array(TRIM),
    shade,
    arms: arms.map((A) => ({ S: A.S, E: A.E, W: A.W, pole: A.pole, side: A.side, grip: A.P })),
    hub,
    axis: Nw,
    chestPivot: toRest(0, 0.05, 0),
    tilt,
    triangles: I.length / 3,
    lean: fit.lean,
    slide: fit.slide,
  };
}

// ---------------------------------------------------------------- gloves
type Hand = { C: V3; W: V3; wrist: V3; toward: V3; k: number; backDir: V3; off: number };
function gloveFrame(P: V3, t: V3, o: V3, n: V3, rr: number, toward: V3): Hand {
  const w = toward.clone().addScaledVector(t, -toward.dot(t)).normalize();
  const th = clamp((Math.atan2(w.dot(n), w.dot(o)) * 180) / Math.PI, 15, 165),
    off = th - 152;
  const d = (deg: number) => {
    const a = ((deg + off) * Math.PI) / 180;
    return o.clone().multiplyScalar(Math.cos(a)).addScaledVector(n, Math.sin(a));
  };
  const backDir = d(62),
    k = clamp(0.9 + rr * 2.4, 0.92, 1.12),
    out = d(152);
  const C = P.clone()
      .addScaledVector(backDir, rr + 0.024 * k)
      .addScaledVector(out, 0.022),
    W = C.clone().addScaledVector(out, 0.045 * k);
  return { C, W, wrist: W.clone().addScaledVector(toward, 0.05), toward, k, backDir, off };
}
/**
 * A mitt closed round the rim at P (so the wheel is plainly held, not hovered over), a thumb wrapped from the inside,
 * and a flared gauntlet cuff with a strap, which the sleeve tucks into. `t` runs along the rim toward the wheel's top, `o` out from the hub, `n` toward the driver.
 */
function gloveParts(
  P: V3,
  t: V3,
  o: V3,
  n: V3,
  rr: number,
  H: Hand,
  add: (g: THREE.BufferGeometry, slot: number, m?: THREE.Matrix4) => void,
): void {
  const d = (deg: number) => {
    const a = ((deg + H.off) * Math.PI) / 180;
    return o.clone().multiplyScalar(Math.cos(a)).addScaledVector(n, Math.sin(a));
  };
  const { C, W, k, backDir, toward } = H,
    G = PAINT.glove;
  // heel of the hand, over its back, round the outside and far side of the rim to the fingertips tucked underneath.
  // Thick and wide over the back of the hand, slimmer where the fingers wrap. [angle, out from the rim's middle,
  // half-thickness, half-width along the rim].
  const rho = rr + 0.017 * k;
  const RINGS: [number, number, number, number][] = [
    [125, rr + 0.024 * k, 0.027 * k, 0.05 * k],
    [95, rr + 0.027 * k, 0.031 * k, 0.058 * k],
    [62, rr + 0.026 * k, 0.031 * k, 0.061 * k],
    [28, rr + 0.022 * k, 0.025 * k, 0.058 * k],
    [-5, rho + 0.002, 0.02 * k, 0.054 * k],
    [-40, rho, 0.0185 * k, 0.052 * k],
    [-75, rho, 0.018 * k, 0.051 * k],
    [-110, rho, 0.018 * k, 0.05 * k],
    [-145, rho, 0.0175 * k, 0.048 * k],
    [-176, rho - 0.001, 0.013 * k, 0.04 * k],
  ];
  {
    const NR = 8,
      pos: number[] = [],
      idx: number[] = [],
      cs: V3[] = [];
    for (const [a, dist, th, hw] of RINGS) {
      const r = d(a),
        c = P.clone().addScaledVector(r, dist);
      cs.push(c);
      for (let j = 0; j < NR; j++) {
        const ph = (j / NR) * Math.PI * 2,
          q = c
            .clone()
            .addScaledVector(t, Math.cos(ph) * hw)
            .addScaledVector(r, Math.sin(ph) * th);
        pos.push(q.x, q.y, q.z);
      }
    }
    const n = RINGS.length,
      cap0 = n * NR,
      cap1 = cap0 + 1;
    for (const c of [cs[0], cs[n - 1]]) pos.push(c.x, c.y, c.z);
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < NR; j++) {
        const p0 = i * NR + j,
          p1 = i * NR + ((j + 1) % NR),
          q0 = p0 + NR,
          q1 = p1 + NR;
        idx.push(p0, q0, p1, p1, q0, q1);
      }
    for (let j = 0; j < NR; j++) {
      idx.push(cap0, j, (j + 1) % NR);
      idx.push(cap1, (n - 1) * NR + ((j + 1) % NR), (n - 1) * NR + j);
    }
    // Face outward whichever hand this is (the two are mirror images).
    const v = (i: number) => v3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]),
      f = v(NR)
        .sub(v(0))
        .cross(v(1).sub(v(0)));
    if (f.dot(v(0).add(v(1)).add(v(NR)).divideScalar(3).sub(cs[0].clone().lerp(cs[1], 0.33))) < 0)
      for (let i = 0; i < idx.length; i += 3) {
        const x = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = x;
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    add(g, G);
  }
  const th = new THREE.CatmullRomCurve3([
    C.clone()
      .addScaledVector(t, 0.05 * k)
      .addScaledVector(backDir, -0.008),
    P.clone()
      .addScaledVector(t, 0.068 * k)
      .addScaledVector(d(140), rho + 0.004),
    P.clone()
      .addScaledVector(t, 0.074 * k)
      .addScaledVector(d(195), rho),
    P.clone()
      .addScaledVector(t, 0.064 * k)
      .addScaledVector(d(240), rho - 0.002),
  ]);
  add(tube(th, 0.021 * k, 0.016 * k, 5, 4), G);
  add(new THREE.SphereGeometry(0.016 * k, 4, 2), G, at(th.getPointAt(1)));
  const cuffEnd = W.clone().addScaledVector(toward, 0.075),
    q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), toward);
  add(new THREE.CylinderGeometry(0.055, 0.047, 0.075, 10, 1, true), G, at(W.clone().lerp(cuffEnd, 0.5), q));
  add(
    new THREE.TorusGeometry(0.053, 0.009, 3, 10),
    G,
    at(cuffEnd, q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), Math.PI / 2))),
  );
  add(
    new THREE.CylinderGeometry(0.0515, 0.0495, 0.02, 10, 1, true),
    PAINT.accent,
    at(W.clone().lerp(cuffEnd, 0.38), q),
  );
  add(new THREE.SphereGeometry(0.052, 6, 4), G, at(W));
}

/** The body's colours for a suit: each vertex's paint, blended toward the trim where it is, times its baked shade. */
export function paintBody(
  rig: BodyRig,
  palette: readonly number[],
  out = new Float32Array(rig.paint.length * 3),
): Float32Array {
  const cols = palette.map((c) => new THREE.Color(c).convertSRGBToLinear()),
    trim = cols[PAINT.trim];
  for (let i = 0; i < rig.paint.length; i++) {
    const c = cols[rig.paint[i]],
      t = rig.toTrim[i],
      s = rig.shade[i];
    out[i * 3] = (c.r + (trim.r - c.r) * t) * s;
    out[i * 3 + 1] = (c.g + (trim.g - c.g) * t) * s;
    out[i * 3 + 2] = (c.b + (trim.b - c.b) * t) * s;
  }
  return out;
}
