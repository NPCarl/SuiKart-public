// Sno-Fi Summit: the sponsor billboards.
//
// strategically for maximum view when driving", in the areas before the start gate (not past it), in different
// spots "so you can only see one at a time", and never taking attention away from the giant Yeti.
//
// The Yeti owns the run-in to the line: he gets up and dances dead ahead of it, waits beside it, and crosses
// Chalet Row twice. The chase camera draws 350 m, and every spot from Snowcat Ridge back is further than that
// from anywhere he goes, so a board there never shares the screen with him. The two longest straights before the
// gate each end in a right-hander, so (as on Downpour Drift) each board stands straight ahead of one, beyond its
// end on the outside of the bend, turned back up it: in the middle of the windscreen from the moment the straight
// opens up until the kart turns away.
//    billboard with the website link right here"). It was at the end of Crevasse Gorge's long straight; it now
//    stands on the snowfield inside the lot's weave, where the road crests and swings right, about 190 m ahead of
//    the Parking Lot straight and just right of the three spires. It is in the middle of the view coming out of the
//    gorge's right-hander and down the lot straight, and again through the weave. Through the weave it shares the
//  - $LOFI: the end of Snowcat Ridge's crest straight, before the right-hander down into the Schuss; in view from
//    the far side of the weaves, the last board before the run-in.
// scripts/test-billboard.mjs checks round the whole lap that neither is ever in view with the Yeti's Gate Spot, his
// wait spot or his walk.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/snoFiSummitLayout.ts';
import { BillboardSet, type BillboardSpec, type ShaderHooks } from '../shared/billboard.ts';

const MAIN = L.MAIN_RIBBON,
  M = L.MARKS;

export type BillboardSite = {
  poster: string;
  /** Last station of the straight the board looks down (m). */
  u: number;
  /** First station of that straight (m): the clearing keeps the view from here to the face open. */
  from: number;
  /** Metres past `u` along the straight's heading, beyond the end of the straight on the outside of the bend. */
  ahead: number;
  /** Shift to the driver's left (+) or right (-) of the straight's centre line (m). */
  across: number;
  width: number;
  clearance: number;
  ownerSpot?: boolean;
};

/** The last station of the straight that runs into `mark` (where the heading starts to change). */
function straightEnd(mark: number): number {
  const h0 = MAIN.headingAt(mark - 40);
  for (let u = mark - 40; u < mark + 40; u += 0.5) if (Math.abs(MAIN.headingAt(u) - h0) > 1e-4) return u - 0.5;
  return mark;
}

/**
 * Both 24 x 12 m, the biggest size in the game (Downpour Drift's "spectacular"). The lot's board stands on the
 * snowfield inside the weave, its face 14 m up, so it shows over the crest where the lot road (6 m up on its snow
 * bank) swings right; the ridge's is 14 m up too, about 5 m over the crest road (which runs 9 m above the snowfield on its snow bank),
 * and stands 22 m out to the outside of the right-hander, past the foot of the bank.
 */
export const BILLBOARD_SITES: readonly BillboardSite[] = [
  // straight ahead of the Parking Lot straight (58 m, after the right-hander out of the gorge), 162 m past its end
  // and 37 m to the right: inside the weave's first right-hander, clear of the road's raised snow bank
  {
    poster: 'lofitheyeti',
    u: straightEnd(M.lot),
    from: M.lot - 60,
    ahead: 162,
    across: -37,
    width: 24,
    clearance: 14,
    ownerSpot: true,
  },
  { poster: 'lofi', u: straightEnd(M.ridge + 100), from: M.ridge, ahead: 55, across: 22, width: 24, clearance: 14 },
];

/** The race camera: 64 degrees tall, 16:9 (so 96 degrees wide), drawing 350 m. */
export const VIEW_FAR = 350,
  VIEW_HALF = Math.atan((Math.tan((32 * Math.PI) / 180) * 16) / 9);

/**
 * Where on the lap a board at (x, z) facing `yaw` is on screen: every 2 m of the road from which it is within the
 * camera's view and its face is turned towards the kart. Each sample carries the direction to the kart (unit) and
 * how big the board looks from there (1 / distance).
 */
export function viewpoints(x: number, z: number, yaw: number) {
  const out: { u: number; dx: number; dz: number; w: number }[] = [];
  const nx = Math.sin(yaw),
    nz = Math.cos(yaw);
  for (let u = 0; u < L.LENGTH; u += 2) {
    const p = MAIN.pointAt(u, 0),
      h = MAIN.headingAt(u),
      dx = p.x - x,
      dz = p.z - z,
      d = Math.hypot(dx, dz);
    if (d > VIEW_FAR || dx * nx + dz * nz <= 0) continue;
    const a = Math.atan2(-dx, -dz) - h;
    if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) >= VIEW_HALF) continue;
    out.push({ u, dx: dx / d, dz: dz / d, w: 1 / d });
  }
  return out;
}

function bestYaw(x: number, z: number, square: number): number {
  let yaw = square;
  for (let i = 0; i < 6; i++) {
    let sx = 0,
      sz = 0;
    for (const v of viewpoints(x, z, yaw)) {
      sx += v.dx * v.w;
      sz += v.dz * v.w;
    }
    if (sx === 0 && sz === 0) break;
    yaw = Math.atan2(sx, sz);
  }
  return yaw;
}

/** Middle of a board's face on the ground, the way it faces, and the straight's frame (forward, left). */
const poses = new Map<BillboardSite, ReturnType<typeof computePose>>();
export function boardPose(b: BillboardSite) {
  let p = poses.get(b);
  if (!p) poses.set(b, (p = computePose(b)));
  return p;
}
function computePose(b: BillboardSite) {
  const h = MAIN.headingAt(b.u),
    p = MAIN.pointAt(b.u, 0);
  const fx = Math.sin(h),
    fz = Math.cos(h),
    lx = Math.cos(h),
    lz = -Math.sin(h);
  const x = p.x + fx * b.ahead + lx * b.across,
    z = p.z + fz * b.ahead + lz * b.across;
  return { x, z, yaw: bestYaw(x, z, h + Math.PI), fx, fz, lx, lz };
}

/**
 * "Front and centre": none of the valley's dressing (pines, boulders, snow mounds) at a board or between it and
 * its straight. A box as wide as the face plus 10 m each side, from 16 m behind the face to 40 m back along the
 * straight, and the wedge from the face's two ends back to the start of the straight. `r` is the thing's radius.
 */
const CLEAR_BACK = 40,
  CLEAR_BEHIND = 16,
  CLEAR_SIDE = 10;
export function inBillboardClearing(x: number, z: number, r = 0): boolean {
  for (const b of BILLBOARD_SITES) {
    const p = boardPose(b);
    const along = (x - p.x) * p.fx + (z - p.z) * p.fz,
      side = (x - p.x) * p.lx + (z - p.z) * p.lz;
    if (
      along > -(b.ahead + CLEAR_BACK) - r &&
      along < CLEAR_BEHIND + r &&
      Math.abs(side) < b.width / 2 + CLEAR_SIDE + r
    )
      return true;
    const w = b.width / 2 + 2,
      s0 = MAIN.pointAt(b.from, 0);
    if (inTriangle(x, z, r, s0, { x: p.x + p.lx * w, z: p.z + p.lz * w }, { x: p.x - p.lx * w, z: p.z - p.lz * w }))
      return true;
  }
  return false;
}

type XZ = { x: number; z: number };
/** Inside the triangle (either winding), grown by r. */
function inTriangle(x: number, z: number, r: number, a: XZ, b: XZ, c: XZ): boolean {
  const s = (p: XZ, q: XZ) => {
    const ex = q.x - p.x,
      ez = q.z - p.z;
    return ((x - p.x) * ez - (z - p.z) * ex) / (Math.hypot(ex, ez) || 1);
  };
  const d1 = s(a, b),
    d2 = s(b, c),
    d3 = s(c, a);
  return (d1 <= r && d2 <= r && d3 <= r) || (d1 >= -r && d2 >= -r && d3 >= -r);
}

/** Where each billboard stands and which way it faces. `ground` gives the snow's height (0 off the roads). Pure. */
export function planBillboards(ground: (x: number, z: number) => number = () => 0): BillboardSpec[] {
  return BILLBOARD_SITES.map((b) => {
    const p = boardPose(b);
    // not red), snow on top and icicles off the catwalk
    return {
      x: p.x,
      z: p.z,
      y: ground(p.x, p.z),
      yaw: p.yaw,
      poster: b.poster,
      width: b.width,
      clearance: b.clearance,
      mount: 'twin',
      style: 'steel',
      trim: TRIM,
      snow: true,
    };
  });
}

/** Frosted steel: a pale, icy blue-grey, lighter than the bare steel of the structure behind it. */
const TRIM = 0xb4cadb;

/**
 * How much of the fog a poster takes. In the last-lap blizzard (about 300 m of visibility) the boards would be gone
 * until the last stretch of their straights; a lit face cuts through the snow haze a little, the structure does not.
 */
export const POSTER_FOG = 0.6;

function wrap(m: THREE.Material, h: ShaderHooks): void {
  const fog = THREE.ShaderChunk.fog_fragment.replace(
    'fogColor, fogFactor )',
    `fogColor, fogFactor * ${POSTER_FOG.toFixed(2)} )`,
  );
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, h.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + h.vertexHeader)
      .replace('#include <project_vertex>', h.vertexBody + '\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + h.fragmentHeader)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + h.fragmentColor);
    if (h.key === 'billboard-poster') sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', fog);
  };
  m.customProgramCacheKey = () => 'snofi-' + h.key;
}

/** Golden hour: floodlights on, the posters lit a little. The renderer raises the glow as the blizzard comes. */
export const GLOW_CLEAR = 0.32,
  GLOW_STORM = 0.85;

export function buildBillboards(
  renderer: THREE.WebGLRenderer,
  mobile: boolean,
  ground?: (x: number, z: number) => number,
): BillboardSet {
  const ads = new BillboardSet({ renderer, mobile, glow: GLOW_CLEAR, lampsOn: true, wrap });
  for (const spec of planBillboards(ground)) ads.add(spec);
  ads.build();
  return ads;
}
