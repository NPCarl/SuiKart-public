import * as L from './layout.ts';

/**
 * Pure terrain height function (three-free): the city ground follows the road
 * laterally (terraced districts), the abyss falls away under the causeway.
 */

function hash(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, z: number): number {
  const xi = Math.floor(x),
    zi = Math.floor(z),
    xf = x - xi,
    zf = z - zi;
  const u = xf * xf * (3 - 2 * xf),
    v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi),
    b = hash(xi + 1, zi),
    c = hash(xi, zi + 1),
    d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, z: number): number {
  return vnoise(x, z) * 0.55 + vnoise(x * 2.1 + 17, z * 2.1 - 9) * 0.3 + vnoise(x * 4.3 - 3, z * 4.3 + 5) * 0.15;
}
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Lateral distance from the road edge where city ground equals road height. */
export const PLATEAU = 7;

export type GroundInfo = { y: number; abyss: number; roadDist: number; s: number };

export function groundAt(x: number, z: number): GroundInfo {
  const n = L.nearest(x, z);
  const edge = n.distance - n.halfWidth;
  const roadY = n.y - 0.32;
  const natural = L.CITY_FLOOR_Y - 0.6 + (fbm(x * 0.012, z * 0.012) - 0.5) * 5;
  // follow road height near it, relax to rolling natural floor further away
  const k = smooth((edge - PLATEAU) / 70);
  let y = roadY + (natural - roadY) * k;
  // never rise above the road right next to it
  if (edge < PLATEAU + 4) y = Math.min(y, roadY);
  // abyss
  const ab = abyssFactor(x, z, n);
  if (ab > 0) {
    const floor = L.ABYSS_FLOOR_Y + (fbm(x * 0.03, z * 0.03) - 0.5) * 8;
    y = y + (floor - y) * ab;
  }
  return { y, abyss: ab, roadDist: edge, s: n.s };
}

function abyssFactor(x: number, z: number, n: L.NearestResult): number {
  const { s0, s1 } = L.CAUSEWAY_RANGE;
  // longitudinal: full depth inside [s0+60, s1-60], zero at the abutments
  const d0 = L.wrapS(n.s - s0),
    len = s1 - s0;
  let along: number;
  if (d0 > len) along = 0;
  else along = smooth(Math.min(d0, len - d0) / 60);
  // across: the chasm is wide, with ragged rim
  const rim = 150 + (fbm(x * 0.01 + 4, z * 0.01) - 0.5) * 70;
  const across = 1 - smooth((n.distance - rim) / 45);
  // also deepen west of the causeway into an open trench (no city there)
  const west = smooth((-x - 530) / 40) * smooth((z - -40) / 60) * smooth((480 - z) / 60);
  return Math.max(along * across, west * 0.9);
}

/** Largest abyss factor tolerated under a building (0.01 of a 42 m drop is ~0.4 m). */
export const SOLID_ABYSS_TOLERANCE = 0.01;
/**
 * True when a footprint of radius r around (x,z) rests on solid ground: no point of
 * it (centre + 8 around the rim) is over the abyss / open trench. Buildings use this
 * so nothing floats above the void.
 */
export function footprintOnGround(x: number, z: number, r: number): boolean {
  if (groundAt(x, z).abyss > SOLID_ABYSS_TOLERANCE) return false;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (groundAt(x + Math.cos(a) * r, z + Math.sin(a) * r).abyss > SOLID_ABYSS_TOLERANCE) return false;
  }
  return true;
}
