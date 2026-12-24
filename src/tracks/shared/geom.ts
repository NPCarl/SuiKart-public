// Track geometry helpers shared by Downpour Drift, Area Fifty-Fun and Sno-Fi Summit.
//
// Ribbon-strip helpers for the road and its edges, boxes, batching and a seeded random. Everything is pure geometry: collision always comes from the shared
// sim layout, never from what is drawn here.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Ribbon } from '../../../shared/sim/ribbon.ts';

export type LatFn = (u: number) => number;
export const constant =
  (v: number): LatFn =>
  () =>
    v;

export function finish(pos: number[], uv: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Horizontal strip on a ribbon between two laterals (latL is the left, larger lateral).
 * UV x runs across (0 right .. 1 left); UV y is metres along from u0 divided by vScale.
 */
export function strip(
  rb: Ribbon,
  u0: number,
  u1: number,
  latL: LatFn,
  latR: LatFn,
  y: LatFn,
  opts: { step?: number; vScale?: number; lift?: number } = {},
): THREE.BufferGeometry {
  const step = opts.step ?? 2,
    vScale = opts.vScale ?? 8,
    lift = opts.lift ?? 0;
  const n = Math.max(1, Math.ceil((u1 - u0) / step));
  const pos: number[] = [],
    uv: number[] = [];
  const P = (u: number, l: number) => {
    const p = rb.pointAt(u, l);
    return [p.x, y(u) + lift, p.z];
  };
  for (let i = 0; i < n; i++) {
    const ua = u0 + ((u1 - u0) * i) / n,
      ub = u0 + ((u1 - u0) * (i + 1)) / n;
    const a1 = P(ua, latL(ua)),
      a2 = P(ua, latR(ua)),
      b1 = P(ub, latL(ub)),
      b2 = P(ub, latR(ub));
    const va = (ua - u0) / vScale,
      vb = (ub - u0) / vScale;
    // Counter-clockwise seen from above, so the face points up.
    pos.push(...a2, ...b1, ...a1, ...a2, ...b2, ...b1);
    uv.push(0, va, 1, vb, 1, va, 0, va, 0, vb, 1, vb);
  }
  return finish(pos, uv);
}

/** Vertical strip along a ribbon at a lateral, from y0(u) to y1(u). UV x along, y up. */
export function wall(
  rb: Ribbon,
  u0: number,
  u1: number,
  lat: LatFn,
  y0: LatFn,
  y1: LatFn,
  opts: { step?: number; uScale?: number; vScale?: number } = {},
): THREE.BufferGeometry {
  const step = opts.step ?? 2,
    uScale = opts.uScale ?? 4,
    vScale = opts.vScale ?? 1;
  const n = Math.max(1, Math.ceil((u1 - u0) / step));
  const pos: number[] = [],
    uv: number[] = [];
  for (let i = 0; i < n; i++) {
    const ua = u0 + ((u1 - u0) * i) / n,
      ub = u0 + ((u1 - u0) * (i + 1)) / n;
    const pa = rb.pointAt(ua, lat(ua)),
      pb = rb.pointAt(ub, lat(ub));
    const a0 = [pa.x, y0(ua), pa.z],
      a1 = [pa.x, y1(ua), pa.z],
      b0 = [pb.x, y0(ub), pb.z],
      b1 = [pb.x, y1(ub), pb.z];
    const sa = (ua - u0) / uScale,
      sb = (ub - u0) / uScale,
      ta = (y1(ua) - y0(ua)) / vScale,
      tb = (y1(ub) - y0(ub)) / vScale;
    pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    uv.push(sa, 0, sb, 0, sb, tb, sa, 0, sb, tb, sa, ta);
  }
  return finish(pos, uv);
}

/** A box standing on the floor at (x,z), yaw-aligned (local +z = forward along the road). */
export function box(w: number, h: number, d: number, x: number, y: number, z: number, yaw = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, y + h / 2, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1),
    ),
  );
  return g;
}

export function place(g: THREE.BufferGeometry, x: number, y: number, z: number, yaw = 0): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1),
    ),
  );
  return out;
}

/** Collects geometry per material and merges it into one mesh each. */
export class Batch {
  private lists = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, g: THREE.BufferGeometry) {
    const geo = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(geo.attributes))
      if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
    if (!geo.getAttribute('uv'))
      geo.setAttribute(
        'uv',
        new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2),
      );
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    let l = this.lists.get(mat);
    if (!l) this.lists.set(mat, (l = []));
    l.push(geo);
  }
  build(group: THREE.Group) {
    for (const [mat, list] of this.lists) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      if (mat.transparent) mesh.renderOrder = 2;
      group.add(mesh);
    }
  }
}
