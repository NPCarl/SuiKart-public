// Downpour Drift: the sponsor billboards.
//
// driving". The track's two longest straights end in a right-hander, so each board stands straight ahead of one,
// beyond its end on the outside of the bend, square to the straight: it sits in the middle of the windscreen from
// the moment the straight opens up until the kart turns away.
//  - TapDrop Radar: the end of the Aisle C straight (228 m, the longest on the track), before the turn into the
//    drone canyon.
//  - TapDrop.link: the end of the final run (about 200 m once you are out of the alley's mouse hole), before the
//    last turn onto the start straight, so every lap and the race itself end driving at it.
// The night fog (FogExp2 .003) leaves a board at the far end of either straight about two thirds visible, and the
// posters light themselves, so they read from the start of the straight and are sharp for the last 150 m.
//
// The sites are road stations, so they follow the layout; scripts/test-billboard.mjs checks every one stays clear
// of the roads and the High Road, faces the karts, and stands in its clearing.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/downpourDriftLayout.ts';
import { BillboardSet, type BillboardSpec, type ShaderHooks } from '../shared/billboard.ts';

const MAIN = L.MAIN_RIBBON,
  M = L.MARKS;

export type BillboardSite = {
  poster: string;
  /** Last station of the straight the board looks down (m). */
  u: number;
  /** First station of that straight from which the board is in plain view (m); the build checks the sightline from here. */
  from: number;
  /** Metres past `u` along the straight's heading, beyond the end of the straight on the outside of the bend. */
  ahead: number;
  /** Shift to the driver's left (+) or right (-) of the straight's centre line (m). */
  across: number;
  width: number;
  clearance: number;
};

/** The last station of the straight that runs into `mark` (where the heading starts to change). */
function straightEnd(mark: number): number {
  const h0 = MAIN.headingAt(mark - 40);
  for (let u = mark - 40; u < mark + 40; u += 0.5) if (Math.abs(MAIN.headingAt(u) - h0) > 1e-4) return u - 0.5;
  return mark;
}

/**
 * Both 24 x 12 m, the size of a city "spectacular" (Coral City's largest is 18 x 9), 8 m off the ground so the face
 * sits above the barriers and the karts ahead: from the start of a 200 m straight it is a picture, not a speck.
 * Each is shifted a little to the outside of its bend, away from the corner.
 */
export const BILLBOARD_SITES: readonly BillboardSite[] = [
  {
    poster: 'tapdrop-radar',
    u: straightEnd(M.cerealTurn),
    from: M.aisleC,
    ahead: 40,
    across: 3,
    width: 24,
    clearance: 8,
  },
  {
    poster: 'tapdrop',
    u: straightEnd(M.finalTurn),
    from: M.mouseHole + 10,
    ahead: 36,
    across: 3,
    width: 24,
    clearance: 8,
  },
];

/** Middle of a board's face on the ground, the way it faces, and the straight's frame (forward, left). */
export function boardPose(b: BillboardSite) {
  const h = MAIN.headingAt(b.u),
    p = MAIN.pointAt(b.u, 0);
  const fx = Math.sin(h),
    fz = Math.cos(h),
    lx = Math.cos(h),
    lz = -Math.sin(h);
  return {
    x: p.x + fx * b.ahead + lx * b.across,
    z: p.z + fz * b.ahead + lz * b.across,
    yaw: h + Math.PI,
    fx,
    fz,
    lx,
    lz,
  };
}

/**
 * "Front and centre": nothing between the karts and the face, nothing crowding it. A box as wide as the face plus
 * 10 m each side, from 16 m behind the face (so no tower stands against it) to 40 m back along the straight: the
 * corner block and the last of the straight's kerb, the only ground that can come between a kart on the straight
 * and the face (further back, anything beside the road is outside the view of it). `r` is the thing's own radius,
 * so a building whose footprint reaches into the box goes too. Filtered after the seeded plans, so the rest of the
 * city keeps its layout.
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
  }
  return false;
}

/** Where each billboard stands and which way it faces. Pure. */
export function planBillboards(): BillboardSpec[] {
  return BILLBOARD_SITES.map((b) => {
    const p = boardPose(b);
    // twin posts centred under the face; the city's dark steel with a cyan trim like the barrier tops
    return {
      x: p.x,
      z: p.z,
      y: 0,
      yaw: p.yaw,
      poster: b.poster,
      width: b.width,
      clearance: b.clearance,
      mount: 'twin',
      style: 'dark',
      trim: TRIM,
    };
  });
}

/** Cyan trim: the barrier tops' and curbs' neon, toned down to paint. */
const TRIM = 0x1f9fc0;

/**
 * How much of the night fog a poster takes: a lit screen cuts through the rain haze that swallows the dark
 * buildings, so the picture still reads at the far end of a straight. The structure takes the full fog.
 */
export const POSTER_FOG = 0.45;

/** The shared model's shader lines (billboard.ts), plus the thinner fog on the posters. */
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
  m.customProgramCacheKey = () => 'downpour-' + h.key;
}

/** The billboards at night: floodlights on, posters glowing. */
export function buildBillboards(renderer: THREE.WebGLRenderer, mobile: boolean): BillboardSet {
  const ads = new BillboardSet({ renderer, mobile, glow: 0.9, lampsOn: true, wrap });
  for (const spec of planBillboards()) ads.add(spec);
  ads.build();
  return ads;
}
