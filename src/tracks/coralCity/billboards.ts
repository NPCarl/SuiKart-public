// Coral City: the sponsor billboards.
//
// Each one stands outside the barrier, turned to face the karts coming up the road. The sites are road stations,
// so they follow the layout; scripts/test-billboard.mjs checks every one stays clear of the barriers.
import * as THREE from 'three';
import * as L from './layout.ts';
import { groundAt } from './terrain.ts';
import { underwater } from './materials.ts';
import { BillboardSet, type BillboardSpec } from '../shared/billboard.ts';
/** The Reef Record board's poster name (drawn by the game, src/tracks/coralCity/reefRecord.ts). */
export const REEF_POSTER = 'reef-record';

export type BillboardSite = {
  poster: string;
  /** Road station of the billboard's middle (m). */
  s: number;
  /** Which side of the road, as the layout counts it (sign of `lateral`): -1 is on a driver's right, +1 on their left. */
  side: 1 | -1;
  /** Middle of the face to the road centre line (m). */
  lateral: number;
  /** How far the face turns from square-on to the road towards the karts' side of it (rad). */
  turn: number;
  width: number;
  clearance: number;
  /** Face the karts at this road station instead of turning by `turn` (for a site on a bend). */
  aimS?: number;
  /** This site's own clearing, in place of the default one (see CLEARING). */
  clearing?: Clearing;
  /** Pop-out letters on top of the frame (BillboardSpec.letters). */
  letters?: BillboardSpec['letters'];
  /**
   * A gantry over the road instead of a roadside board: the face square across the road, its two posts standing
   * GANTRY_POST_CLEAR beyond the barriers on both sides (`side` and `lateral` are not used).
   */
  overRoad?: boolean;
};
/** How far a gantry's posts stand beyond the barrier line (m). */
export const GANTRY_POST_CLEAR = 3.5;
/** A gantry's post span at a road station: barrier to barrier, and GANTRY_POST_CLEAR beyond each. */
export const gantrySpan = (s: number) => 2 * (L.halfWidthAt(s) + L.BARRIER_OFFSET + GANTRY_POST_CLEAR);
type Zone = { back: number; ahead: number; beyond: number };
/** `lantern`: the barrier lanterns, which normally stay; only a site that names a zone loses any. */
type Clearing = { verge: Zone; tower: Zone; lantern?: Zone };

const REEF_PORTAL_S = L.REEF_TUNNEL_RANGE.s0;
export const BILLBOARD_SITES: readonly BillboardSite[] = [
  { poster: 'serp', s: L.START_S - 55, side: -1, lateral: 26, turn: 0.42, width: 16, clearance: 8 },
  {
    poster: 'snorkel-meme',
    s: REEF_PORTAL_S - 20,
    side: 1,
    lateral: 33,
    turn: 0,
    aimS: REEF_PORTAL_S - 95,
    width: 18,
    clearance: 8,
    // Owner, same day: "remove the street light blocking its view": the last three lanterns on its side before the portal.
    clearing: {
      verge: { back: 110, ahead: 26, beyond: 50 },
      tower: { back: 90, ahead: 75, beyond: 80 },
      lantern: { back: 45, ahead: 26, beyond: 10 },
    },
  },
  // their Explorers, under pop-out letters, in view from the starting grid. A gantry over the plaza straight, 90 m past
  // the start line: from the grid the city gate hides both roadsides beyond it, but every pad looks down the road
  // through its opening (the two outside pads lose the last tenth of one end to the gate's arch). About 105 m from the
  // back row, where the water hides a quarter of it; the karts drive under it every lap. Wider than the sponsors'
  {
    poster: REEF_POSTER,
    s: L.START_S + 90,
    side: -1,
    lateral: 0,
    turn: 0,
    width: 24,
    clearance: 10.5,
    overRoad: true,
    letters: { text: 'REEF RECORD', face: 0xfff4e6, side: 0xff6f61 },
  },
];
/** Posters the game draws (no file in public/billboards). */
export const DRAWN_POSTERS: ReadonlySet<string> = new Set([REEF_POSTER]);

const CLEARING: Clearing = {
  verge: { back: 60, ahead: 18, beyond: 14 },
  tower: { back: 34, ahead: 48, beyond: 24 },
};
export function inBillboardClearing(x: number, z: number, what: keyof Clearing): boolean {
  const n = L.nearest(x, z);
  for (const b of BILLBOARD_SITES) {
    if (b.overRoad) {
      let ds = L.wrapS(n.s - b.s);
      if (ds > L.LENGTH / 2) ds -= L.LENGTH;
      // The barrier lanterns from 30 m in front of a gantry to just past it, both sides: nothing stands between the
      if (what === 'lantern') {
        if (ds >= -30 && ds <= 6) return true;
        continue;
      }
      // Anything else only round the two posts, so the city behind keeps its layout.
      if (Math.abs(Math.abs(n.lateral) - gantrySpan(b.s) / 2) < 5 && Math.abs(ds) < 6) return true;
      continue;
    }
    const c = (b.clearing ?? CLEARING)[what];
    if (!c) continue;
    if (n.lateral * b.side <= 0 || Math.abs(n.lateral) > b.lateral + c.beyond) continue;
    let ds = L.wrapS(n.s - b.s);
    if (ds > L.LENGTH / 2) ds -= L.LENGTH;
    if (ds >= -c.back && ds <= c.ahead) return true;
  }
  return false;
}

/** Brass, like the city gate's trim. */
const TRIM = 0xb9872e;

/** Where each billboard stands and which way it faces. Pure. */
export function planBillboards(): BillboardSpec[] {
  return BILLBOARD_SITES.map((b) => {
    const f = L.sample(b.s),
      p = L.pointAt(b.s, b.side * b.lateral);
    // towards the road centre, and back up the road at the karts
    const inX = -b.side * f.rx,
      inZ = -b.side * f.rz;
    const aim = b.aimS === undefined ? null : L.pointAt(b.aimS, 0);
    const nx = aim ? aim.x - p.x : -f.tx * Math.cos(b.turn) + inX * Math.sin(b.turn),
      nz = aim ? aim.z - p.z : -f.tz * Math.cos(b.turn) + inZ * Math.sin(b.turn);
    return {
      x: p.x,
      z: p.z,
      y: groundAt(p.x, p.z).y,
      yaw: Math.atan2(nx, nz),
      poster: b.poster,
      width: b.width,
      clearance: b.clearance,
      // the column on the far end from the road, so the face reaches towards the karts; or a gantry
      ...(b.overRoad ? { mount: 'gantry' as const, span: gantrySpan(b.s) } : { mount: b.side > 0 ? 'left' : 'right' }),
      style: 'steel',
      trim: TRIM,
      ...(b.letters ? { letters: b.letters } : {}),
    };
  });
}

/** The billboards, lit a little from their own floodlights and fogged and rippled by the water like everything else. */
export function buildBillboards(renderer: THREE.WebGLRenderer, mobile: boolean): BillboardSet {
  const ads = new BillboardSet({
    renderer,
    mobile,
    glow: 0.4,
    lampsOn: true,
    drawn: DRAWN_POSTERS,
    wrap: (m, h) =>
      underwater(m, {
        ...h,
        uniforms: h.uniforms as Record<string, THREE.IUniform>,
        caustics: h.key === 'billboard-poster' ? 0.2 : h.key.startsWith('billboard-letters') ? 0.4 : 0.7,
      }),
  });
  for (const spec of planBillboards()) ads.add(spec);
  ads.build();
  return ads;
}
