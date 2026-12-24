// Sno-Fi Summit: the ground (visual only): flat village level with holes
// cut for the sunken roads.
//
// up into the lazy river trench (the "dirt triangles" you could drive through) and left sloping ditches
// beside the walls (lifeguard towers floated over them). Now the ground is flat park level everywhere, and
// every 6 m cell that touches a low road's walled footprint (or a pool) is simply left out. The walls stand
// on the hole's edge, and a flat sand cover strip along their tops (renderer) hides the cells' jagged edge.
// It runs out to the horizon, so the mesas stand on it instead of floating over the void.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/snoFiSummitLayout.ts';
import { finish } from '../shared/geom.ts';

const MAIN = L.MAIN_RIBBON,
  PL = L.PLUNGE_RIBBON,
  LEN = L.LENGTH;
const wrapU = (u: number) => ((u % LEN) + LEN) % LEN;
/** Thickness of every wall the renderer draws (the trench walls match the sim's tube drop edge). */
export const WALL_T = L.TRENCH_WALL;
/** A road is "low" (sunk into the ground, with a hole cut for it) below this height. */
export const LOW = -0.3;

export type RoadIndex = {
  /** Ground height at (x,z): park level, or just under a low road whose footprint covers the point. */
  ground(x: number, z: number): number;
  /** True if a road (other than one higher than `below`) passes within `margin` of (x,z). */
  onRoad(x: number, z: number, below: number, margin?: number): boolean;
  /** True if (x,z) is inside a low road's walled footprint (the ground has a hole there). */
  inLowFootprint(x: number, z: number, margin?: number): boolean;
  /** Highest road deck above (x,y,z) within its width (for "is the camera under cover"). */
  coverAbove(x: number, y: number, z: number): boolean;
  bounds(): { x0: number; x1: number; z0: number; z1: number };
};

/** Road samples every 2 m in a hash grid. */
export function makeRoadIndex(): RoadIndex {
  const C = 16,
    grid = new Map<number, number[]>(),
    pts: number[] = [];
  const key = (gx: number, gz: number) => (gx + 5000) * 10000 + gz + 5000;
  const put = (x: number, y: number, z: number, h: number) => {
    const i = pts.length;
    pts.push(x, y, z, h);
    const k = key(Math.floor(x / C), Math.floor(z / C));
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(i);
  };
  for (let u = 0; u < LEN; u += 2) {
    const p = MAIN.pointAt(u, 0);
    put(p.x, p.y, p.z, L.mainHalfWidth(wrapU(u)) + L.RAIL_OFFSET);
  }
  for (let u = L.PLUNGE_START_U; u < L.MERGE_END_U; u += 2) {
    const p = PL.pointAt(u, 0);
    put(p.x, p.y, p.z, L.HALF_PLUNGE);
  }
  const near = (x: number, z: number, margin: number, fn: (y: number, d: number, h: number) => void) => {
    const gx = Math.floor(x / C),
      gz = Math.floor(z / C);
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const l = grid.get(key(gx + dx, gz + dz));
        if (!l) continue;
        for (const i of l) {
          const d = Math.hypot(pts[i] - x, pts[i + 2] - z);
          if (d < pts[i + 3] + margin) fn(pts[i + 1], d, pts[i + 3]);
        }
      }
  };
  let bb: { x0: number; x1: number; z0: number; z1: number } | null = null;
  return {
    ground(x, z) {
      let g = 0;
      near(x, z, WALL_T, (y) => {
        if (y < LOW) g = Math.min(g, y - 0.25);
      });
      return g;
    },
    onRoad(x, z, below, margin = 1.5) {
      let hit = false;
      near(x, z, margin, (y) => {
        if (y < below - 1) hit = true;
      });
      return hit;
    },
    inLowFootprint(x, z, margin = WALL_T) {
      let hit = false;
      near(x, z, margin, (y) => {
        if (y < LOW) hit = true;
      });
      return hit;
    },
    coverAbove(x, y, z) {
      let hit = false;
      near(x, z, 1, (ry) => {
        if (ry > y + 1.2 && ry < y + 40) hit = true;
      });
      return hit;
    },
    bounds() {
      if (!bb) {
        let x0 = Infinity,
          x1 = -Infinity,
          z0 = Infinity,
          z1 = -Infinity;
        for (let i = 0; i < pts.length; i += 4) {
          x0 = Math.min(x0, pts[i]);
          x1 = Math.max(x1, pts[i]);
          z0 = Math.min(z0, pts[i + 2]);
          z1 = Math.max(z1, pts[i + 2]);
        }
        bb = { x0, x1, z0, z1 };
      }
      return bb;
    },
  };
}

/**
 * Flat park-level ground with holes for the low roads and for any extra hole (`holeAt`, e.g. the lagoon),
 * out to `far` metres around the park. Flat 4x4-cell blocks become one quad; past the fine grid, four big
 * quads reach the horizon.
 */
export function groundGeometry(
  idx: RoadIndex,
  step: number,
  holeAt: (x: number, z: number) => boolean,
  far = 2600,
): THREE.BufferGeometry {
  const b = idx.bounds(),
    pad = 360;
  const x0 = Math.floor((b.x0 - pad) / step) * step,
    z0 = Math.floor((b.z0 - pad) / step) * step;
  const nx = Math.ceil((b.x1 + pad - x0) / step),
    nz = Math.ceil((b.z1 + pad - z0) / step);
  const X1 = x0 + nx * step,
    Z1 = z0 + nz * step;
  const hole = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const cx = x0 + i * step,
        cz = z0 + j * step;
      let h = false;
      for (let a = 0; a <= 2 && !h; a++)
        for (let c = 0; c <= 2 && !h; c++) {
          const x = cx + (a * step) / 2,
            z = cz + (c * step) / 2;
          if (idx.inLowFootprint(x, z) || holeAt(x, z)) h = true;
        }
      hole[j * nx + i] = h ? 1 : 0;
    }
  const pos: number[] = [];
  const quad = (xa: number, za: number, xb: number, zb: number) =>
    pos.push(xa, 0, za, xa, 0, zb, xb, 0, zb, xa, 0, za, xb, 0, zb, xb, 0, za);
  const BLK = 4;
  for (let bj = 0; bj < nz; bj += BLK)
    for (let bi = 0; bi < nx; bi += BLK) {
      const i1 = Math.min(nx, bi + BLK),
        j1 = Math.min(nz, bj + BLK);
      let any = false;
      for (let j = bj; j < j1 && !any; j++)
        for (let i = bi; i < i1; i++)
          if (hole[j * nx + i]) {
            any = true;
            break;
          }
      if (!any) {
        quad(x0 + bi * step, z0 + bj * step, x0 + i1 * step, z0 + j1 * step);
        continue;
      }
      for (let j = bj; j < j1; j++)
        for (let i = bi; i < i1; i++)
          if (!hole[j * nx + i]) quad(x0 + i * step, z0 + j * step, x0 + (i + 1) * step, z0 + (j + 1) * step);
    }
  // The horizon: four big quads round the fine grid (their shared edges are all at height 0, so no cracks).
  const cx = (x0 + X1) / 2,
    cz = (z0 + Z1) / 2,
    FX0 = cx - far,
    FX1 = cx + far,
    FZ0 = cz - far,
    FZ1 = cz + far;
  quad(FX0, FZ0, X1, z0);
  quad(X1, FZ0, FX1, Z1);
  quad(x0, Z1, FX1, FZ1);
  quad(FX0, z0, x0, FZ1);
  return finish(pos, new Array((pos.length / 3) * 2).fill(0));
}
