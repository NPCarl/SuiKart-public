// Area Fifty-Fun: the sponsor billboards.
//
// Each one stands outside the right-hand guardrail, turned to face the karts coming up the road. The sites are
// road stations, so they follow the layout; scripts/test-billboard.mjs checks every one stays clear of the barriers.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/areaFiftyFunLayout.ts';
import { BillboardSet, type BillboardSpec } from '../shared/billboard.ts';

const MAIN = L.MAIN_RIBBON,
  LEN = L.LENGTH;
const wrapU = (u: number) => ((u % LEN) + LEN) % LEN;

export type BillboardSite = {
  poster: string;
  /** Road station of the billboard's middle (m). */
  u: number;
  /** Middle of the face, metres beyond the right-hand guardrail. */
  beyondRail: number;
  /** How far the face turns from facing straight back down the road towards the road (rad). */
  turn: number;
  width: number;
  clearance: number;
  /**
   * Stand straight ahead of the road instead of beside it: this many metres past station `u` along the road's
   * heading there (beyond the end of a straight, on the outside of the bend that follows), square to the
   * straight. `across` shifts it to the driver's left (+) or right (-). `beyondRail` and `turn` are then unused.
   */
  ahead?: number;
  across?: number;
};

/** Where the Desert Sprint's long straight ends and the right-hander onto the highway starts. */
const SPRINT_END = (() => {
  const u0 = L.MARKS.desert + 100,
    h0 = MAIN.headingAt(u0);
  for (let u = u0; u < L.MARKS.finalRun; u += 0.5) if (Math.abs(MAIN.headingAt(u) - h0) > 1e-4) return u - 0.5;
  return L.MARKS.finalRun;
})();

export const BILLBOARD_SITES: readonly BillboardSite[] = [
  { poster: 'alienz-tech', u: 48, beyondRail: 11, turn: 0.35, width: 16, clearance: 6.5 },
  { poster: 'pumplienz', u: SPRINT_END, beyondRail: 0, turn: 0, width: 16, clearance: 6.5, ahead: 54, across: 2 },
];

/**
 * "Front and centre" (boards beside the road): no Joshua trees, sagebrush, rocks or cacti on the billboard's side of the road from 70 m
 * before it to 14 m past it, out to 16 m beyond the face (so nothing grows in front of it or pokes out behind it).
 * The dressing is filtered after it is planned, so the rest of the desert keeps its seeded layout.
 */
const CLEARING = { back: 70, ahead: 14, beyond: 16 };
export function inBillboardClearing(x: number, z: number): boolean {
  // boards straight ahead of a straight: the corridor between the karts and the face (the straight's last 150 m
  // and the ground beyond its end), as wide as the face plus 8 m each side
  for (const b of BILLBOARD_SITES) {
    if (b.ahead === undefined) continue;
    const p = boardPose(b),
      h = MAIN.headingAt(wrapU(b.u)),
      fx = Math.sin(h),
      fz = Math.cos(h);
    const along = (x - p.x) * fx + (z - p.z) * fz,
      side = (x - p.x) * Math.cos(h) - (z - p.z) * Math.sin(h);
    if (along > -(b.ahead + 150) && along < 6 && Math.abs(side) < b.width / 2 + 8) return true;
  }
  const n = MAIN.nearest(x, z);
  if (n.lateral >= 0) return false; // left of the road (lateral counts to the left)
  const rail = -L.mainRails(wrapU(n.u)).min; // right-hand rail, as a distance from the centre line
  for (const b of BILLBOARD_SITES) {
    if (b.ahead !== undefined) continue;
    if (-n.lateral > rail + b.beyondRail + CLEARING.beyond) continue;
    let du = wrapU(n.u - b.u);
    if (du > LEN / 2) du -= LEN;
    if (du >= -CLEARING.back && du <= CLEARING.ahead) return true;
  }
  return false;
}

/** Middle of a board's face on the ground and the way it faces. */
function boardPose(b: BillboardSite): { x: number; z: number; yaw: number } {
  const u = wrapU(b.u),
    hd = MAIN.headingAt(u);
  if (b.ahead !== undefined) {
    const p = MAIN.pointAt(u, 0),
      a = b.ahead,
      c = b.across ?? 0;
    // forward (sin h, cos h), left (cos h, -sin h); face straight back down the straight
    return {
      x: p.x + Math.sin(hd) * a + Math.cos(hd) * c,
      z: p.z + Math.cos(hd) * a - Math.sin(hd) * c,
      yaw: hd + Math.PI,
    };
  }
  const p = MAIN.pointAt(u, L.mainRails(u).min - b.beyondRail);
  // Face back down the road at the karts (hd + PI), swung `turn` towards the road on its left.
  return { x: p.x, z: p.z, yaw: hd + Math.PI - b.turn };
}

/** Where each billboard stands and which way it faces. Pure. */
export function planBillboards(): BillboardSpec[] {
  return BILLBOARD_SITES.map((b) => {
    const p = boardPose(b);
    return {
      x: p.x,
      z: p.z,
      y: 0,
      yaw: p.yaw,
      poster: b.poster,
      width: b.width,
      clearance: b.clearance,
      // beside the road: the column on the far end from the road, so the face reaches towards the karts;
      // straight ahead: twin posts, centred under the face
      mount: b.ahead !== undefined ? 'twin' : 'right',
      style: 'dark',
      trim: TRIM,
    };
  });
}

const TRIM = 0x9aa3ab;

/** The billboards at dusk: floodlights on, posters glowing a little more than by day. */
export function buildBillboards(renderer: THREE.WebGLRenderer, mobile: boolean): BillboardSet {
  const ads = new BillboardSet({ renderer, mobile, glow: 0.5, lampsOn: true });
  for (const spec of planBillboards()) ads.add(spec);
  ads.build();
  return ads;
}
