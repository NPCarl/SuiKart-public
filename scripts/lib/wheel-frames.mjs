// Shared helpers for the kart wheel scripts: where each wheel sits relative to
// the (single-mesh) kart body, in wheel-local coordinates (axle = local X).
import * as THREE from 'three';

export const WHEEL_NAMES = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];

export function worldMatrix(node) {
  const chain = [];
  for (let p = node; p; p = p.listParents().find((x) => x.propertyType === 'Node')) chain.unshift(p);
  const m = new THREE.Matrix4();
  for (const c of chain)
    m.multiply(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...c.getTranslation()),
        new THREE.Quaternion(...c.getRotation()),
        new THREE.Vector3(...c.getScale()),
      ),
    );
  return m;
}

export function bodyNode(doc) {
  return doc
    .getRoot()
    .listNodes()
    .find((n) => n.getMesh() && !/^wheel_/.test(n.getName()));
}

/** Measured radius / half-width of a wheel node's current mesh (cached in extras by the rebuild script). */
export function wheelDims(node) {
  const ex = node.getExtras();
  if (ex.rebuiltRadius) return { R: ex.rebuiltRadius, hw: ex.rebuiltHalfWidth };
  let R = 0,
    hw = 0;
  const v = [];
  for (const p of node.getMesh().listPrimitives()) {
    const a = p.getAttribute('POSITION');
    for (let i = 0; i < a.getCount(); i++) {
      a.getElement(i, v);
      R = Math.max(R, Math.hypot(v[1], v[2]));
      hw = Math.max(hw, Math.abs(v[0]));
    }
  }
  return { R, hw };
}

/**
 * One frame per wheel: inverse world matrix, radius/half-width, and outSign =
 * which way local +X points relative to the kart (+1 = outboard, -1 = inboard).
 */
export function wheelFrames(doc) {
  const nodes = doc.getRoot().listNodes();
  const body = bodyNode(doc),
    bm = worldMatrix(body);
  const bb = new THREE.Box3(),
    t = [];
  for (const prim of body.getMesh().listPrimitives()) {
    const a = prim.getAttribute('POSITION');
    for (let i = 0; i < a.getCount(); i += 5) {
      a.getElement(i, t);
      bb.expandByPoint(new THREE.Vector3(...t));
    }
  }
  const centre = bb.getCenter(new THREE.Vector3()).applyMatrix4(bm);
  const frames = WHEEL_NAMES.map((name) => {
    const node = nodes.find((n) => n.getName() === name);
    const inv = worldMatrix(node).invert();
    const { R, hw } = wheelDims(node);
    const outSign = centre.clone().applyMatrix4(inv).x > 0 ? -1 : 1;
    return { name, node, R, hw, outSign, rear: name[6] === 'R', toLocal: inv.clone().multiply(bm) };
  });
  return { body, frames };
}

/** Visit every body triangle as three wheel-local points (x flipped so +x = outboard). */
export function forEachBodyTriangle(body, frame, fn) {
  const v = new THREE.Vector3(),
    t = [];
  for (const prim of body.getMesh().listPrimitives()) {
    const pos = prim.getAttribute('POSITION'),
      ia = prim.getIndices().getArray();
    const local = new Float32Array(pos.getCount() * 3);
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, t);
      v.set(...t).applyMatrix4(frame.toLocal);
      local[i * 3] = v.x * frame.outSign;
      local[i * 3 + 1] = v.y;
      local[i * 3 + 2] = v.z;
    }
    for (let i = 0; i < ia.length; i += 3) fn(prim, i, local, ia[i] * 3, ia[i + 1] * 3, ia[i + 2] * 3);
  }
}

/**
 * Where the body's skin sits across the tire, as a fraction of the tire's half-width
 * (0 = axle plane, +1 = outer face, -1 = inner face). Averaged over left and right.
 */
export function skinPosition(body, frames, rear) {
  const vals = [];
  for (const f of frames.filter((f) => f.rear === rear)) {
    const xs = [];
    forEachBodyTriangle(body, f, (prim, i, L, a, b, c) => {
      for (const k of [a, b, c]) {
        const r = Math.hypot(L[k + 1], L[k + 2]),
          x = L[k] / f.hw;
        if (r > 0.66 * f.R && r < f.R && Math.abs(x) < 1.6) xs.push(x);
      }
    });
    xs.sort((p, q) => p - q);
    if (xs.length) vals.push(xs[Math.floor(0.75 * (xs.length - 1))]);
  }
  const mean = vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : -1;
  return Math.max(-1, Math.min(0, mean));
}
