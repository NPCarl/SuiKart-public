import * as THREE from 'three';
import { mergeAll, triCount, profileWithNormals, fixWinding, type P2 } from './geometry.ts';

/** lod: 'near' shows only when camera is within LOD_SWITCH of the cell centre, 'far' only beyond it. */
export type Chunk = { obj: THREE.Object3D; cx: number; cz: number; r: number; lod?: 'near' | 'far' };
export const LOD_SWITCH = 150;

/** Static geometry merged per (spatial cell, material); cells are distance-culled. */
export class CellBatcher {
  readonly size: number;
  private cells = new Map<string, { cx: number; cz: number; byMat: Map<THREE.Material, THREE.BufferGeometry[]> }>();
  constructor(size = 140) {
    this.size = size;
  }
  add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, z: number): void {
    const cx = Math.floor(x / this.size),
      cz = Math.floor(z / this.size);
    const k = cx + ',' + cz;
    let cell = this.cells.get(k);
    if (!cell) this.cells.set(k, (cell = { cx: (cx + 0.5) * this.size, cz: (cz + 0.5) * this.size, byMat: new Map() }));
    let list = cell.byMat.get(mat);
    if (!list) cell.byMat.set(mat, (list = []));
    list.push(geo);
  }
  build(name: string, lod?: 'near' | 'far'): { group: THREE.Group; chunks: Chunk[]; tris: number } {
    const group = new THREE.Group();
    group.name = name;
    const chunks: Chunk[] = [];
    let tris = 0;
    for (const cell of this.cells.values()) {
      const g = new THREE.Group();
      let r = this.size * 0.75;
      for (const [mat, list] of cell.byMat) {
        const merged = mergeAll(list);
        if (!merged) continue;
        merged.computeBoundingSphere();
        const bs = merged.boundingSphere!;
        r = Math.max(r, Math.hypot(bs.center.x - cell.cx, bs.center.z - cell.cz) + bs.radius);
        tris += triCount(merged);
        const mesh = new THREE.Mesh(merged, mat);
        mesh.matrixAutoUpdate = false;
        if ((mat as THREE.Material).transparent) mesh.renderOrder = 5;
        g.add(mesh);
      }
      group.add(g);
      chunks.push({ obj: g, cx: cell.cx, cz: cell.cz, r, lod });
    }
    return { group, chunks, tris };
  }
}

export type Footprint = { pts: Array<[number, number]>; nrm: Array<[number, number]>; perim: number[] };
function withPerim(pts: Array<[number, number]>, nrm: Array<[number, number]>): Footprint {
  const perim = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i % pts.length];
    perim.push(perim[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return { pts, nrm, perim };
}
export function roundedRect(w: number, d: number, r: number, segs = 4): Footprint {
  const pts: Array<[number, number]> = [],
    nrm: Array<[number, number]> = [];
  const cs: Array<[number, number, number]> = [
    [w / 2 - r, d / 2 - r, 0],
    [-w / 2 + r, d / 2 - r, Math.PI / 2],
    [-w / 2 + r, -d / 2 + r, Math.PI],
    [w / 2 - r, -d / 2 + r, Math.PI * 1.5],
  ];
  for (const [cx, cz, a0] of cs)
    for (let i = 0; i <= segs; i++) {
      const a = a0 + (i / segs) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      nrm.push([Math.cos(a), Math.sin(a)]);
    }
  return withPerim(pts, nrm);
}
export function circleFootprint(r: number, segs = 20, mod?: (a: number) => number): Footprint {
  const pts: Array<[number, number]> = [],
    nrm: Array<[number, number]> = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const k = mod ? mod(a) : 1;
    pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]);
    nrm.push([Math.cos(a), Math.sin(a)]);
  }
  return withPerim(pts, nrm);
}
/** Sweep profile [outwardOffset, y] (bottom→top) around a closed footprint. */
export function footprintSweep(
  fp: Footprint,
  profile: readonly P2[],
  uScale = 4,
  vScale = 5,
  crease = 0.7,
): THREE.BufferGeometry {
  const prof = profileWithNormals(profile, false, crease);
  const n = fp.pts.length,
    m = prof.length;
  const pos: number[] = [],
    nor: number[] = [],
    uv: number[] = [],
    idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const j = i % n;
    const [px, pz] = fp.pts[j],
      [nx, nz] = fp.nrm[j];
    for (let k = 0; k < m; k++) {
      const { p, n: pn } = prof[k];
      pos.push(px + nx * p[0], p[1], pz + nz * p[0]);
      const ox = -pn[0],
        oy = -pn[1];
      nor.push(nx * ox, oy, nz * ox);
      uv.push(fp.perim[i] / uScale, p[1] / vScale);
    }
  }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < m - 1; k++) {
      if (prof[k].p === prof[k + 1].p) continue;
      const a = i * m + k,
        b = a + 1,
        c = a + m,
        d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  fixWinding(g);
  return g;
}
export function footprintCap(fp: Footprint, y: number, o = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape(
    fp.pts.map(([x, z], i) => new THREE.Vector2(x + fp.nrm[i][0] * o, -(z + fp.nrm[i][1] * o))),
  );
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}
