// Sno-Fi Summit: renderer (greybox).
//
// Everything is drawn from the shared sim layout (shared/sim/tracks/snoFiSummitLayout.ts), so what you
// see is exactly what the karts drive and collide with. A ski village under the Horn at golden hour; a
// blizzard rolls in on the final lap; a 38 m Yeti walks his loop through the middle of it.
//
// The layout began as a desert waterpark, so many section names (the Plunge, the flume, the lazy river) still
// come from there. Built here: snow and ice materials, solid causeways under the raised roads, the Horn and the ring of peaks, the village pond,
// stand-in dressing (pines, chalets, huts), re-skinned hazards (snowballs, bobsled, falling icicles, the snow
// groomer, the lake sheen) and the Yeti with his footprints and step warnings.
//
// Colour rules: packed white snow = normal grip; glassy blue ice = slippery; deep powder at the edge = slow;
// all the red and green flashing lights"): the hazards are read from the things themselves.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/snoFiSummitLayout.ts';
import { CURB_ZONE, leaderTotal, type RaceState } from '../../../shared/sim/race.ts';
import type { TrackWorld } from '../types.ts';
import { box, strip, wall, constant, finish, type LatFn } from '../shared/geom.ts';
import { mulberry32 } from '../../random.ts';
import { dress, SurfaceBatch, boxUV } from '../fiftyfun/surfaces.ts';
import { loadAlpineSurfaces } from './textures.ts';
import { loadAlpineProps, type PropName } from './props.ts';
import { RISE, stompTime, legsOf, lockFoot } from './yetiRig.ts';
import { drawYetiPrint, drawYetiFootShadow } from './footprint.ts';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { makeRoadIndex, groundGeometry, WALL_T, LOW } from './terrain.ts';
import { antiTile } from './shaders.ts';
import { alpineGeometry, type PeakKind } from './peaks.ts';
import { makeSnow, puffTexture, cloudTexture, foamTexture } from './effects.ts';
import {
  painted,
  paint,
  paintedGeometry,
  farPineGeometry,
  hillGeometry,
  hillShape,
  snowman,
  pylon,
  liftStation,
  cabinGeometry,
  balloonGeometry,
} from './valley.ts';
import { buildBillboards, inBillboardClearing, GLOW_CLEAR, GLOW_STORM } from './billboards.ts';
import { smoothstep } from '../../../shared/sim/vec.ts';
import {
  icicleGeometry,
  shardGeometry,
  archIce,
  archSnow,
  archUnder,
  archFringe,
  fringeGeometry,
  iceGlass,
} from './icicles.ts';

const MAIN = L.MAIN_RIBBON,
  PL = L.PLUNGE_RIBBON,
  M = L.MARKS,
  LEN = L.LENGTH;
const wrapU = (u: number) => ((u % LEN) + LEN) % LEN;
const E = (u: number) => MAIN.elevationAt(wrapU(u));
const half = (u: number) => L.mainHalfWidth(wrapU(u));
const railMin: LatFn = (u) => L.mainRails(wrapU(u)).min;
const railMax: LatFn = (u) => L.mainRails(wrapU(u)).max;
const TICK = 60;

/** Palette: snow, glacier ice, granite, honey timber, race red, and one turquoise for moving water. */
const PAL = {
  snow: 0xf6f9fd,
  road: 0xd7e2ef,
  bank: 0xeaf1f9,
  ice: 0x8fcdf0,
  iceDeep: 0x5aa6dc,
  lake: 0xcadcec,
  granite: 0x9aa2ad,
  timber: 0xa5713f,
  timberDark: 0x6e4a2b,
  red: 0xc8402f,
  stone: 0x9aa0a8,
  water: 0x2fd9cf,
  belt: 0x2b2b30,
  steel: 0x9aa1a8,
  pine: 0x2f5d45,
  dye: 0x4f9be8,
  fur: 0xeef2f8,
  skin: 0x5f8fcc,
} as const;

/** The summit station: scaled so it stays inside the summit hairpin's inner rail (native radius to be set when the model arrives). */
const STATION_R = L.SUMMIT_RADIUS - L.HALF_SUMMIT - L.RAIL_OFFSET - 1;
/** Distances (m) past which small dressing is hidden: huts and chalets, pines, snow mounds and boulders. */
const DRESS_FAR = 260,
  PINE_FAR = 420,
  MOUND_FAR = 220,
  ROCK_FAR = 340;
/** The village pond (frozen): centre and half axes. The Yeti's loop passes north of it. */
const POND = { x: -300, z: -110, ax: 85, az: 52 };
/** The chairlift line beside the Magic Carpet: stations, lateral offset, cable height above the road. */
const LIFT = { u0: M.conveyor - 4, u1: M.conveyor + 139, lat: 24, up: 11 };
const liftY = (u: number) => Math.max(0, E(u)) + LIFT.up;
/** The lift's two sheds (hollow, with sliding doors): width across, height, depth along, wall thickness, doorway width. */
const SHED = { w: 6, h: 5.5, d: 7, t: 0.3, doorW: 4.4 } as const;
/** The chairs ride this far into each shed before they come round (out of sight). */
const SHED_RIDE = SHED.d / 2 + 0.6;
const inPond = (x: number, z: number, margin = 0) =>
  ((x - POND.x) / (POND.ax + margin)) ** 2 + ((z - POND.z) / (POND.az + margin)) ** 2 < 1;
/** The Snow Fort's icicle arches: radius of the rib's centre line over the road's middle, and its thickness. */
const ARCH = { R: L.HALF_FORT + L.RAIL_OFFSET + WALL_T + 1.1, t: 0.85 } as const;
/**
 * The valley floor inside the lap (see valley.ts). Low snow hills [x, z, radius, height]; the giant snowman on the
 * pond's east shore; the gondola line up the west side, from its valley station to a crag under the Horn
 * (supports: [x, z, ground height, cable height over the ground]); the balloons [x, z, height, colours].
 */
const HILLS: readonly (readonly [number, number, number, number])[] = [
  [-150, -215, 52, 8],
  [-300, -238, 42, 6],
  [-498, -122, 46, 9],
  [-520, 92, 40, 8],
  [-110, -88, 40, 6],
];
const hillY = (x: number, z: number) => {
  let y = 0;
  for (const [cx, cz, r, h] of HILLS) y = Math.max(y, h * hillShape(Math.hypot(x - cx, z - cz) / (r * 0.94)));
  return y;
};
const SNOWMAN = { x: -190, z: -112, h: 16 };
const GONDOLA = {
  half: 2.6,
  supports: [
    [-455, -225, 0, 7],
    [-468, -130, 0, 17],
    [-481, -35, 0, 23],
    [-494, 60, 0, 27],
    [-507, 155, 0, 27],
    [-520, 250, 30, 7],
  ] as readonly (readonly [number, number, number, number])[],
};
const BALLOONS: readonly (readonly [number, number, number, number, number, number])[] = [
  [-330, -60, 78, 0xc8402f, 0xf3e6c8, 0x2a3f5c],
  [-140, -190, 62, 0x2fb7c9, 0xf3e6c8, 0xf08a24],
  [-455, 110, 96, 0xf2c230, 0x6b3fa0, 0xf3e6c8],
];
const GROOMER_TURN_X = Math.PI / 2,
  GROOMER_TURN_Z = Math.PI;
/** Thickness of a raised road's deck (its pillars stop under it). */
const DECK = 1.2;
/**
 * Underside of the road structure at station u: just below ground for roads at or under park level, the deck's
 * underside for raised road, blended between 2 and 4 m so low raised road (the flume's tail) reads as solid.
 */
function deckBottom(u: number) {
  const e = E(u);
  if (e >= 4) return e - DECK;
  if (e > 2) return -0.3 + ((e - DECK + 0.3) * (e - 2)) / 2;
  return -0.3;
}
const elevated = (u: number) => deckBottom(u) > -0.25;
/**
 * Raised road that stands on a solid causeway down to the ground instead of a deck on pillars: the Magic
 * Carpet and the summit hairpin (a rock spur of the Horn), the Meltwater Run (the glacier's tongue), and the
 * Ridge and the Schuss (a snow bank). The Corkscrew's stacked turns and the Ski Jump keep their decks.
 */
const solid = (u: number) =>
  (elevated(u) && ((u >= M.conveyor && u < M.summitExit + 15) || (u >= M.flume && u < M.lip + 4))) ||
  // (the Ridge's snow bank starts where the road comes up out of the gorge, so it grows out of the ground instead of
  (u >= M.parking && E(u) >= -0.05);

// --------------------------------------------------------------------------- road sections
/** [from station, to station, surface]: what the main road is paved with. */
type Pave = 'asphalt' | 'concrete' | 'tile' | 'belt' | 'plate' | 'fibre' | 'fort';
const PAVE: readonly (readonly [number, number, Pave])[] = [
  [0, M.river, 'asphalt'],
  [M.river, M.conveyor, 'concrete'],
  [M.conveyor, M.summit, 'belt'],
  [M.summit, M.twister, 'plate'],
  [M.twister, M.flume, 'fibre'],
  [M.flume, M.lip + 4, 'concrete'],
  [M.lip + 4, M.fort, 'tile'],
  [M.fort, M.drain, 'fort'],
  [M.drain, M.canyon, 'concrete'],
  [M.canyon, M.parking, 'concrete'],
  [M.parking, LEN, 'asphalt'],
];
/** Wall style along a stretch: top height (absolute), and its look. */
type WallKind = 'barrier' | 'river' | 'drain' | 'tube' | 'rail' | 'rock' | 'flume' | 'pool';
type WallStyle = { top: (u: number) => number; kind: WallKind };
const ABOVE = (h: number) => (u: number) => E(u) + h;
const RETAIN = (u: number) => Math.max(E(u) + 1, 0.6);
const WALLS: readonly (readonly [number, number, WallStyle])[] = [
  [0, M.river, { top: ABOVE(0.9), kind: 'barrier' }],
  // The lazy river's banks are flush with the park (the tubes roll off their edge).
  [M.river, M.conveyor + 20, { top: (u) => Math.max(E(u) + 1, 0.05), kind: 'river' }],
  [M.conveyor + 20, M.twister, { top: ABOVE(1.2), kind: 'rail' }],
  // The Twister's tube walls ease down to the flume's height instead of stopping dead at its foot.
  [M.twister, M.flume + 30, { top: (u) => E(u) + 3.2 - 1.7 * smoothstep(M.flume - 15, M.flume + 30, u), kind: 'tube' }],
  [M.flume + 30, M.lip, { top: ABOVE(1.5), kind: 'flume' }],
  [M.lip, M.fort, { top: RETAIN, kind: 'pool' }],
  [M.fort, M.drain, { top: ABOVE(1.1), kind: 'barrier' }],
  [M.drain, M.canyon, { top: (u) => Math.max(E(u) + 5, 0.6), kind: 'drain' }],
  // (the gorge's rock runs on until the road is nearly out of the wash: it used to stop 40 m up the climb and leave a
  // 9 m snow wall)
  [M.canyon, M.parking + 160, { top: (u) => Math.max(E(u) + 16, 4), kind: 'rock' }],
  [M.parking + 160, LEN, { top: ABOVE(0.8), kind: 'barrier' }],
];
/** A wall beside a sunken road always stands a little proud of the park (except the river's flush banks). */
function wallTop(st: WallStyle, u: number) {
  const t = st.top(u);
  return E(u) < LOW ? Math.max(t, st.kind === 'river' ? 0.05 : 0.6) : t;
}
const WALL_EASE: Readonly<Record<number, readonly [number, number]>> = {
  1: [6, 6],
  2: [8, 8],
  3: [6, 12],
  5: [3, 3],
  6: [10, 10],
  7: [20, 4],
  8: [0, 22],
  9: [70, 10],
};
/** The top of the main road's walls at station u, eased across style changes. */
function wallTopAt(u: number): number {
  let j = 0;
  while (j < WALLS.length - 1 && u >= WALLS[j + 1][0]) j++;
  const here = wallTop(WALLS[j][2], u);
  for (const k of [j, j + 1]) {
    const e = WALL_EASE[k];
    if (!e || k >= WALLS.length) continue;
    const b = WALLS[k][0];
    if (u < b - e[0] || u >= b + e[1]) continue;
    const before = wallTop(WALLS[k - 1][2], u),
      after = wallTop(WALLS[k][2], u);
    return before + (after - before) * smoothstep(b - e[0], b + e[1], u);
  }
  return here;
}

// --------------------------------------------------------------------------- helpers
function wedge(
  u0: number,
  u1: number,
  lat: number,
  width: number,
  rise: number,
  rb = MAIN,
  yOf: LatFn = E,
): THREE.BufferGeometry[] {
  const y = (u: number) => yOf(u) + rise * Math.max(0, Math.min(1, (u - u0) / (u1 - u0))) + 0.04;
  const out = [strip(rb, u0, u1, constant(lat + width / 2), constant(lat - width / 2), y, { step: 1 })];
  out.push(
    wall(rb, u0, u1, constant(lat + width / 2), yOf, y, { step: 1 }),
    wall(rb, u0, u1, constant(lat - width / 2), yOf, y, { step: 1 }),
  );
  // the lip face
  const a = rb.pointAt(u1, lat + width / 2),
    b = rb.pointAt(u1, lat - width / 2),
    y0 = yOf(u1),
    y1 = y(u1);
  out.push(
    finish(
      [a.x, y0, a.z, b.x, y0, b.z, b.x, y1, b.z, a.x, y0, a.z, b.x, y1, b.z, a.x, y1, a.z],
      [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
    ),
  );
  return out;
}
/** A strip between two laterals whose edges sit at different heights (banks, slopes). Faces up. */
function band(
  rb: typeof MAIN,
  u0: number,
  u1: number,
  latA: LatFn,
  latB: LatFn,
  yA: LatFn,
  yB: LatFn,
  step = 2,
): THREE.BufferGeometry {
  const n = Math.max(1, Math.ceil((u1 - u0) / step)),
    pos: number[] = [];
  for (let i = 0; i < n; i++) {
    const ua = u0 + ((u1 - u0) * i) / n,
      ub = u0 + ((u1 - u0) * (i + 1)) / n;
    const a1 = rb.pointAt(ua, latA(ua)),
      a2 = rb.pointAt(ua, latB(ua)),
      b1 = rb.pointAt(ub, latA(ub)),
      b2 = rb.pointAt(ub, latB(ub));
    const A1 = [a1.x, yA(ua), a1.z],
      A2 = [a2.x, yB(ua), a2.z],
      B1 = [b1.x, yA(ub), b1.z],
      B2 = [b2.x, yB(ub), b2.z];
    pos.push(...A2, ...B1, ...A1, ...A2, ...B2, ...B1);
  }
  // make it face up whichever side is left
  const p = pos,
    e1 = [p[3] - p[0], p[4] - p[1], p[5] - p[2]],
    e2 = [p[6] - p[0], p[7] - p[1], p[8] - p[2]];
  if (e1[2] * e2[0] - e1[0] * e2[2] < 0)
    for (let i = 0; i < p.length; i += 9)
      for (let k = 0; k < 3; k++) {
        const t = p[i + 3 + k];
        p[i + 3 + k] = p[i + 6 + k];
        p[i + 6 + k] = t;
      }
  return finish(pos, new Array((pos.length / 3) * 2).fill(0));
}
/** Station sub-ranges of [a,b) where `pred` holds (2 m resolution). */
function ranges(a: number, b: number, pred: (u: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let s = -1;
  for (let u = a; ; u += 2) {
    const uu = Math.min(u, b),
      ok = uu < b && pred(uu);
    if (ok && s < 0) s = uu;
    if ((!ok || uu >= b) && s >= 0) {
      out.push([s, uu]);
      s = -1;
    }
    if (uu >= b) break;
  }
  return out;
}
/** Yaw that lays a box's local +x across the road at station u. */
function yawX0(u: number) {
  const a = MAIN.pointAt(wrapU(u), 0),
    b = MAIN.pointAt(wrapU(u), 1);
  return Math.atan2(-(b.z - a.z), b.x - a.x);
}
/** [a,b) with [c,d) taken out (zero, one or two pieces). */
function cut(a: number, b: number, c: number, d: number): [number, number][] {
  if (d <= a || c >= b) return [[a, b]];
  const out: [number, number][] = [];
  if (c > a) out.push([a, c]);
  if (d < b) out.push([d, b]);
  return out;
}
const PRINT_SPANS: [number, number][] = (() => {
  const r = L.YETI_ROAD_STEPS.map(
    (st) => [st.road!.u - L.YETI_PRINT.halfL - 2, st.road!.u + L.YETI_PRINT.halfL - 2 + 4] as [number, number],
  ).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const x of r) {
    const l = out[out.length - 1];
    if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]);
    else out.push([...x]);
  }
  return out;
})();
/** [a,b) with every print span taken out. */
function outsidePrints(a: number, b: number): [number, number][] {
  let parts: [number, number][] = [[a, b]];
  for (const [c, d] of PRINT_SPANS) parts = parts.flatMap(([x, y]) => cut(x, y, c, d));
  return parts;
}
/** A grid that follows the road surface, dents included: positions, and each vertex's height on the bare road. */
type Conform = { geo: THREE.BufferGeometry; base: Float32Array };
function conform(geo: THREE.BufferGeometry, base: Float32Array): Conform {
  return { geo, base };
}
/** Sink a conforming grid into the dents made by `tick` (y = bare road - dent), or lift it back out. */
function settle(c: Conform, tick: number) {
  const p = c.geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, c.base[i] - L.yetiDentAt(p.getX(i), p.getZ(i), tick));
  p.needsUpdate = true;
  c.geo.computeVertexNormals();
  c.geo.computeBoundingSphere();
}
/**
 * A road-following grid over stations [u0,u1] between laterals latR..latL, `lift` over the road, about half a
 * metre per cell. uv: 'world' = box projection from above (x/tile, z/tile), 'strip' = across 0..1, along/vScale.
 */
function roadGrid(
  u0: number,
  u1: number,
  latL: LatFn,
  latR: LatFn,
  lift: number,
  uv: { tile: number } | { vScale: number },
): Conform {
  const nu = Math.max(1, Math.ceil((u1 - u0) / 0.5)),
    nl = Math.max(1, Math.ceil((latL(u0) - latR(u0)) / 0.5));
  const pos: number[] = [],
    uvs: number[] = [],
    base: number[] = [],
    idx: number[] = [];
  for (let i = 0; i <= nu; i++) {
    const u = u0 + ((u1 - u0) * i) / nu;
    for (let j = 0; j <= nl; j++) {
      const f = j / nl,
        p = MAIN.pointAt(wrapU(u), latR(u) + (latL(u) - latR(u)) * f),
        y = E(u) + lift;
      pos.push(p.x, y, p.z);
      base.push(y);
      if ('tile' in uv) uvs.push(p.x / uv.tile, p.z / uv.tile);
      else uvs.push(f, (u - u0) / uv.vScale);
    }
  }
  const V = (i: number, j: number) => i * (nl + 1) + j;
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nl; j++) idx.push(V(i, j), V(i + 1, j + 1), V(i, j + 1), V(i, j), V(i + 1, j), V(i + 1, j + 1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return conform(g, new Float32Array(base));
}
/**
 * A flat decal (w x l, `lift` over the road) centred on (x,z) and turned to `heading`, as a grid that can
 * follow the dents. Local +z (the texture's bottom edge) points along `heading`.
 */
function roadDecal(
  src: THREE.BufferGeometry,
  x: number,
  z: number,
  heading: number,
  lift: number,
  hintU: number,
): Conform {
  const g = src.clone().rotateY(heading).translate(x, 0, z),
    p = g.getAttribute('position'),
    base = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const n = MAIN.nearest(p.getX(i), p.getZ(i), hintU, 30);
    base[i] = E(n.u) + lift;
    p.setY(i, base[i]);
  }
  g.computeVertexNormals();
  return conform(g, base);
}
const MERGE_WALLS: [number, number] = [L.FUNNEL_START, L.MERGE_WALL_END];
/** The Ski Jump's run-out is a solid snow bank from here (Plunge station) to the merge: nothing passes under it. */
const PLUNGE_SOLID_FROM = 1330;
/** Plunge station at which the flume's left wall becomes the slide's left side (the sim's left rail starts). */
const PLUNGE_IN = (() => {
  for (let u = L.FUNNEL_START - 20; u < L.MERGE_END_U; u += 0.5) if (L.plungeRails(u).max < 1e5) return u;
  throw new Error('no Plunge left rail');
})();
/** Main station of the same place. */
const MAIN_IN = (() => {
  const p = PL.pointAt(PLUNGE_IN, L.PLUNGE_EDGE);
  return MAIN.nearest(p.x, p.z).u;
})();
/** Height of the Ski Jump's road nearest the main-route point (u, lat). */
function plungeYAt(u: number, lat: number) {
  const p = MAIN.pointAt(wrapU(u), lat),
    n = PL.nearest(p.x, p.z);
  return PL.elevationAt(n.u);
}
const DYE_IN = (() => {
  for (let u = L.MERGE_WALL_END - 10; u < L.MERGE_END_U + 40; u += 0.25)
    if (plungeYAt(u, half(u) - CURB_ZONE / 2) + 0.03 < E(u) + 0.045) return u;
  return L.MERGE_WALL_END;
})();
const DYE_TAPER = 14;
/** Width of the main road's left dye line, as a fraction of CURB_ZONE (0 under the Ski Jump through the merge). */
const leftDye = (u: number) =>
  u >= L.FUNNEL_START && u < DYE_IN + DYE_TAPER ? smoothstep(DYE_IN, DYE_IN + DYE_TAPER, u) : 1;
/** Main station of the Ski Jump's outside edge on `side` (+1 left, -1 right) at Plunge station u. */
function plungeEdgeMainU(u: number, side: number) {
  const p = PL.pointAt(u, side * L.PLUNGE_EDGE);
  return MAIN.nearest(p.x, p.z).u;
}
function cyl(r0: number, r1: number, h: number, x: number, y: number, z: number, seg = 10): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg).toNonIndexed();
  g.translate(x, y + h / 2, z);
  return g;
}
/** Canvas texture helper (visual only). */
function canvasTex(
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D) => void,
  repeat = true,
): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/**
 * The start gate's nameplate: SNO-FI SUMMIT in chunky rounded letters (drawn as strokes, so it looks the same on
 * every device: no font is needed), deep red with a dark edge and a cream highlight, snow lying on the top of
 * every letter, a snowflake at each end. Transparent round the lettering: the gate's own panel shows behind it.
 */
function gateSign(): THREE.CanvasTexture {
  // each letter on a 1-high grid: [width, strokes]; a stroke is a list of points, or of [x,y, cx1,cy1, cx2,cy2] curves
  type Seg = readonly number[];
  const GLYPH: Record<string, readonly [number, readonly (readonly Seg[])[]]> = {
    S: [
      0.7,
      [
        [
          [0.6, 0.17],
          [0.6, 0.17, 0.52, -0.03, 0.08, -0.02, 0.08, 0.26],
          [0.08, 0.26, 0.08, 0.5, 0.62, 0.46, 0.62, 0.74],
          [0.62, 0.74, 0.62, 1.03, 0.12, 1.02, 0.07, 0.82],
        ],
      ],
    ],
    N: [
      0.72,
      [
        [
          [0.08, 1],
          [0.08, 0],
          [0.64, 1],
          [0.64, 0],
        ],
      ],
    ],
    O: [
      0.76,
      [
        [
          [0.38, 0],
          [0.38, 0, 0.05, 0, 0.05, 0.5, 0.05, 0.5],
          [0.05, 0.5, 0.05, 1, 0.38, 1, 0.38, 1],
          [0.38, 1, 0.71, 1, 0.71, 0.5, 0.71, 0.5],
          [0.71, 0.5, 0.71, 0, 0.38, 0, 0.38, 0],
        ],
      ],
    ],
    F: [
      0.64,
      [
        [
          [0.1, 1],
          [0.1, 0],
          [0.6, 0],
        ],
        [
          [0.1, 0.48],
          [0.48, 0.48],
        ],
      ],
    ],
    I: [
      0.3,
      [
        [
          [0.15, 0],
          [0.15, 1],
        ],
      ],
    ],
    U: [
      0.72,
      [
        [
          [0.08, 0],
          [0.08, 0.68],
          [0.08, 0.68, 0.08, 1.1, 0.64, 1.1, 0.64, 0.68],
          [0.64, 0],
        ],
      ],
    ],
    M: [
      0.86,
      [
        [
          [0.07, 1],
          [0.07, 0],
          [0.43, 0.6],
          [0.79, 0],
          [0.79, 1],
        ],
      ],
    ],
    T: [
      0.68,
      [
        [
          [0.04, 0],
          [0.64, 0],
        ],
        [
          [0.34, 0],
          [0.34, 1],
        ],
      ],
    ],
    '-': [
      0.46,
      [
        [
          [0.08, 0.52],
          [0.38, 0.52],
        ],
      ],
    ],
    ' ': [0.34, []],
  };
  const text = 'SNO-FI SUMMIT',
    W = 2048,
    H = 256,
    cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!,
    size = 132,
    gap = 0.2,
    y0 = 74;
  const width = [...text].reduce((a, ch) => a + GLYPH[ch][0] + gap, -gap) * size,
    x0 = (W - width) / 2;
  const trace = (dx: number, dy: number) => {
    c.beginPath();
    let x = x0;
    for (const ch of text) {
      const [w, strokes] = GLYPH[ch];
      for (const st of strokes)
        st.forEach((p, i) => {
          const X = (v: number) => x + v * size + dx,
            Y = (v: number) => y0 + v * size + dy;
          if (i === 0) c.moveTo(X(p[0]), Y(p[1]));
          else if (p.length === 2) c.lineTo(X(p[0]), Y(p[1]));
          else c.bezierCurveTo(X(p[2]), Y(p[3]), X(p[4]), Y(p[5]), X(p[6]), Y(p[7]));
        });
      x += (w + gap) * size;
    }
  };
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // a dark timber edge, the red letter, a cream highlight down its upper left
  trace(0, 5);
  c.strokeStyle = 'rgba(40,20,10,.55)';
  c.lineWidth = 44;
  c.stroke();
  trace(0, 0);
  c.strokeStyle = '#4a2613';
  c.lineWidth = 40;
  c.stroke();
  trace(0, 0);
  c.strokeStyle = '#b8281f';
  c.lineWidth = 28;
  c.stroke();
  trace(-3, -4);
  c.strokeStyle = 'rgba(255,214,170,.55)';
  c.lineWidth = 7;
  c.stroke();
  // snow lying on the top of every letter: the same strokes, lifted, kept only over the letters' top edge
  c.save();
  c.beginPath();
  c.rect(0, 0, W, y0 + 14);
  c.clip();
  trace(0, -13);
  c.strokeStyle = '#ffffff';
  c.lineWidth = 24;
  c.stroke();
  trace(0, -9);
  c.strokeStyle = '#dbe8f6';
  c.lineWidth = 6;
  c.stroke();
  c.restore();
  // a snowflake at each end
  for (const sx of [x0 - 150, x0 + width + 150]) {
    c.save();
    c.translate(sx, H / 2 + 4);
    c.strokeStyle = '#4a2613';
    c.lineWidth = 17;
    c.lineCap = 'round';
    for (const pass of [0, 1]) {
      if (pass) {
        c.strokeStyle = '#f7fbff';
        c.lineWidth = 9;
      }
      for (let i = 0; i < 6; i++) {
        c.save();
        c.rotate((i * Math.PI) / 3);
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(0, -72);
        c.moveTo(0, -42);
        c.lineTo(-20, -60);
        c.moveTo(0, -42);
        c.lineTo(20, -60);
        c.stroke();
        c.restore();
      }
    }
    c.restore();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const roadIndex = makeRoadIndex();
const UP0 = new THREE.Vector3(0, 1, 0);

function rawUnderPlunge(u: number, lat: number): number {
  if (u < M.summitExit - 5 || u > M.twister + 260) return Infinity;
  const p = MAIN.pointAt(u, lat),
    n = PL.nearest(p.x, p.z);
  if (n.u < L.PLUNGE_START_U - 1 || n.u > L.MERGE_U - 60 || Math.abs(n.lateral) > L.HALF_PLUNGE + 1.2) return Infinity;
  const under = PL.elevationAt(n.u) - PLUNGE_DECK - 0.05;
  return under < E(u) + 0.1 ? Infinity : under;
}
const UNDER_EASE = 0.5,
  UNDER_REACH = 10;
const underCache = new Map<string, number>();
function underPlunge(u: number, lat: number, top: number): number {
  if (u < M.summitExit - 5 - UNDER_REACH || u > M.twister + 260 + UNDER_REACH) return top;
  let lim = Infinity;
  for (let d = -UNDER_REACH; d <= UNDER_REACH; d += 1) {
    const q = Math.round(u + d),
      key = q + ':' + (lat > 0 ? 1 : 0) + ':' + lat.toFixed(1);
    let r = underCache.get(key);
    if (r === undefined) {
      r = rawUnderPlunge(q, lat);
      underCache.set(key, r);
    }
    lim = Math.min(lim, r + UNDER_EASE * Math.abs(u - q));
  }
  if (lim > top) return top;
  return Math.max(E(u) + 0.15, lim);
}
/** The Plunge's deck and lips. */
const PLUNGE_DECK = 0.9,
  PLUNGE_LIP = 0.35;

/** A rough fake-rock arch over the lazy river's grotto: solid down to the park on both sides. */
function grottoArch(u0: number, u1: number, rand: () => number): THREE.BufferGeometry {
  const ceil = (u: number) => E(u) + 7.5,
    crown = (u: number) => ceil(u) + 3.2;
  // the cross-section (lateral, height) for a station, left (+) to right, as a closed loop
  const section = (u: number, jit: number[]): [number, number][] => {
    const li = railMax(u),
      ri = railMin(u),
      wt = 0.05,
      c = ceil(u),
      k = crown(u);
    return [
      [li + WALL_T + 9 + jit[0] * 3, 0],
      [li + WALL_T + 5 + jit[1] * 2, k * 0.6 + jit[2]],
      [li + WALL_T + 1.5, k + jit[3] * 0.8],
      [li * 0.4, k + 0.9 + jit[4] * 0.9],
      [ri * 0.4, k + 0.7 + jit[5] * 0.9],
      [ri - WALL_T - 1.5, k + jit[6] * 0.8],
      [ri - WALL_T - 5 - jit[7] * 2, k * 0.6 + jit[8]],
      [ri - WALL_T - 9 - jit[9] * 3, 0],
      [ri - WALL_T, 0],
      [ri, wt],
      [ri, c - 0.4],
      [ri * 0.5, c + jit[10] * 0.4],
      [li * 0.5, c + jit[11] * 0.4],
      [li, c - 0.4],
      [li, wt],
      [li + WALL_T, 0],
    ];
  };
  const n = Math.ceil((u1 - u0) / 2.5),
    secs: THREE.Vector3[][] = [];
  for (let i = 0; i <= n; i++) {
    const u = u0 + ((u1 - u0) * i) / n,
      end = i === 0 || i === n;
    const jit = Array.from({ length: 12 }, () => (rand() - 0.5) * (end ? 0.6 : 1));
    secs.push(
      section(u, jit).map(([l, y]) => {
        const p = MAIN.pointAt(u, l);
        return new THREE.Vector3(p.x, y, p.z);
      }),
    );
  }
  const pos: number[] = [],
    m = secs[0].length;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const a = secs[i][j],
        b = secs[i][(j + 1) % m],
        c = secs[i + 1][(j + 1) % m],
        d = secs[i + 1][j];
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    }
  // the two portal faces
  for (const [i, u] of [
    [0, u0],
    [n, u1],
  ] as const) {
    const prof = section(u, new Array(12).fill(0)).map(([l, y]) => new THREE.Vector2(l, y));
    const tris = THREE.ShapeUtils.triangulateShape(prof, []);
    for (const t of tris)
      for (const k of t) {
        const v = secs[i][k];
        pos.push(v.x, v.y, v.z);
      }
  }
  return finish(pos, new Array((pos.length / 3) * 2).fill(0));
}

/** The Ice Tunnel's vault: inside arch rise over the wall tops, its thickness at the crown and the walls. */
const VAULT = { spring: 0.6, rise: 3.6, crown: 1.5, haunch: 2.4, seg: 18 } as const;
/**
 * A barrel vault over [u0,u1): an elliptical arch springing from the inner faces of the wall tops, and an outer
 * shell that comes down to the snow beyond the walls. Returns the inside, the outside and the two portal rings.
 */
function iceVault(u0: number, u1: number): ['in' | 'out' | 'portal', THREE.BufferGeometry][] {
  const V = VAULT;
  const ring = (u: number, outer: boolean): [number, number][] => {
    const l = railMax(u) + (outer ? WALL_T + V.haunch : 0),
      r = railMin(u) - (outer ? WALL_T + V.haunch : 0),
      c = (l + r) / 2,
      hw = (l - r) / 2;
    const y0 = outer ? 0 : V.spring,
      rise = outer ? V.spring + V.rise + V.crown : V.rise;
    const out: [number, number][] = [];
    for (let i = 0; i <= V.seg; i++) {
      const t = (Math.PI * i) / V.seg;
      out.push([c + hw * Math.cos(t), y0 + rise * Math.sin(t)]);
    }
    return out;
  };
  const n = Math.max(1, Math.ceil((u1 - u0) / 2));
  const surface = (outer: boolean) => {
    const pos: number[] = [];
    const pt = (u: number, [l, y]: [number, number]) => {
      const p = MAIN.pointAt(u, l);
      return [p.x, y, p.z];
    };
    for (let i = 0; i < n; i++) {
      const ua = u0 + ((u1 - u0) * i) / n,
        ub = u0 + ((u1 - u0) * (i + 1)) / n,
        A = ring(ua, outer),
        Bq = ring(ub, outer);
      for (let j = 0; j < V.seg; j++) {
        const a = pt(ua, A[j]),
          b = pt(ua, A[j + 1]),
          c = pt(ub, Bq[j + 1]),
          d = pt(ub, Bq[j]);
        // outside faces out (up), inside faces in (down)
        if (outer) pos.push(...a, ...c, ...b, ...a, ...d, ...c);
        else pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    }
    return finish(pos, new Array((pos.length / 3) * 2).fill(0));
  };
  const portal = (u: number) => {
    // the ring between the outer and inner arches, down to the wall tops (and the ground beyond them)
    const o = ring(u, true),
      i = ring(u, false);
    const shape = [...o, ...i.reverse()].map(([l, y]) => new THREE.Vector2(l, y));
    const tris = THREE.ShapeUtils.triangulateShape(shape, []),
      pos: number[] = [];
    for (const t of tris)
      for (const k of t) {
        const p = MAIN.pointAt(u, shape[k].x);
        pos.push(p.x, shape[k].y, p.z);
      }
    return finish(pos, new Array((pos.length / 3) * 2).fill(0));
  };
  return [
    ['in', surface(false)],
    ['out', surface(true)],
    ['portal', portal(u0)],
    ['portal', portal(u1)],
  ];
}

// --------------------------------------------------------------------------- build
export async function buildAlpine(renderer: THREE.WebGLRenderer): Promise<TrackWorld> {
  const mobile = matchMedia('(pointer: coarse)').matches;
  const group = new THREE.Group();
  group.name = 'sno-fi-summit';
  const S = loadAlpineSurfaces(renderer, mobile);
  const props = await loadAlpineProps(renderer);
  const disposables: { dispose(): void }[] = [];
  const std = (color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o });
    disposables.push(m);
    return m;
  };

  // Materials: Sno-Fi Summit's own CC0 sets (snow, packed snow, glacier ice, grey rock, two timbers), box-projected
  // at true scale by SurfaceBatch. Granite takes snow on every face that is not steep (shaders.ts).
  const ice = (color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
    std(color, {
      roughness: 0.12,
      metalness: 0,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.12,
      side: THREE.DoubleSide,
      ...o,
    });
  const mat = {
    // fresh snow on open ground: soft drifts, cold blue patches
    snow: antiTile(dress(std(0xffffff, { roughness: 0.95 }), S.snow, 0.7), {
      macro: 110,
      low: [0.88, 0.92, 0.98],
      high: [1.03, 1.03, 1.03],
    }),
    // groomed, packed snow: every ordinary road surface (bumps only, a touch greyer and bluer than open snow, so the road reads)
    road: antiTile(dress(std(PAL.road, { roughness: 0.8, side: THREE.DoubleSide }), S.snowPacked, 0.8, false), {
      macro: 45,
      low: [0.93, 0.95, 0.98],
      high: [1.02, 1.02, 1.01],
    }),
    // ploughed snowbanks: barriers and the tops of sunken roads' walls
    bank: dress(std(PAL.bank, { roughness: 0.9, side: THREE.DoubleSide }), S.snow, 0.9, false),
    // the frozen lake's floor: snow-dusted, matt (normal grip): the ice set's cracks as bumps only
    lake: dress(std(PAL.lake, { roughness: 0.7, side: THREE.DoubleSide }), S.ice, 0.35, false),
    // glacier ice: walls of the Corkscrew, the Meltwater Run, the Ice Cave and the Ice Tunnel, the pond
    ice: dress(ice(0xbfe4fb, { roughness: 0.2 }), S.ice, 0.6),
    iceDeep: dress(ice(0x86c4ee, { emissiveIntensity: 0.2, roughness: 0.2 }), S.ice, 0.6),
    // the skating pond: one big pale sheet, so the ice set's cracks read as a few long fractures and not as tiling
    pond: antiTile(dress(ice(0xd9f0fd, { roughness: 0.16, emissiveIntensity: 0.08 }), S.ice, 0.35), {
      macro: 70,
      low: [0.9, 0.95, 1],
      high: [1.05, 1.04, 1.02],
    }),
    // cold grey rock; a faint blue self-light keeps cliffs in shadow readable, and the blue tint stops the low sun turning them brown
    granite: antiTile(
      dress(
        std(0xc3d2ea, { side: THREE.DoubleSide, emissive: new THREE.Color(0x61738f), emissiveIntensity: 0.42 }),
        S.rock,
        1.3,
      ),
      { macro: 60, low: [0.8, 0.83, 0.88], high: [1.15, 1.13, 1.1], snow: 0.42 },
    ),
    stone: dress(std(0xc9cfd8, { roughness: 0.9 }), S.rock, 0.9),
    timber: dress(std(0xe9c9a2, { roughness: 0.85, side: THREE.DoubleSide }), S.planks, 0.8),
    timberDark: dress(std(0xb99a7e, { roughness: 0.9, side: THREE.DoubleSide }), S.planksDark, 0.8),
    // glows a little with the light the snow throws back up, so the boards read from below
    under: dress(
      std(0xe6c9a0, {
        roughness: 0.9,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x93a4c2),
        emissiveIntensity: 0.62,
      }),
      S.planks,
      0.7,
    ),
    // round logs (the Broken Bridge's jump): warm brown bark that keeps its colour in the Gorge's shade
    log: dress(
      std(0xf4d8b4, { roughness: 0.9, emissive: new THREE.Color(0x6b4a2c), emissiveIntensity: 0.3 }),
      S.planksDark,
      1,
    ),
    logPale: dress(
      std(0xffeccd, { roughness: 0.9, emissive: new THREE.Color(0x7d5a36), emissiveIntensity: 0.34 }),
      S.planksDark,
      1,
    ),
    logDark: dress(
      std(0xd8b78f, { roughness: 0.9, emissive: new THREE.Color(0x553a22), emissiveIntensity: 0.26 }),
      S.planksDark,
      1,
    ),
    logEnd: std(0xe9c58e, { roughness: 0.85, emissive: new THREE.Color(0x7a5a30), emissiveIntensity: 0.25 }),
    red: std(PAL.red, { roughness: 0.6, side: THREE.DoubleSide }),
    // the Ski Jump's kerbs: clear blue ice you can see the snow through
    iceLip: std(0x6fc3f5, {
      roughness: 0.1,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.62,
      emissive: new THREE.Color(0x3f9be6),
      emissiveIntensity: 0.28,
    }),
    belt: std(PAL.belt, { roughness: 0.95, side: THREE.DoubleSide }),
    steel: std(PAL.steel, { metalness: 0.35, roughness: 0.5, side: THREE.DoubleSide }),
    white: std(0xfbfdff, { roughness: 0.85 }),
    pine: std(PAL.pine, { roughness: 0.9 }),
    glow: std(0xffd58a, { emissive: new THREE.Color(0xffb347), emissiveIntensity: 1.1, roughness: 0.6 }),
  };
  const tiles = new Map<THREE.Material, number>([
    [mat.snow, 8],
    [mat.road, 5],
    [mat.bank, 5],
    [mat.lake, 6],
    [mat.ice, 6],
    [mat.iceDeep, 6],
    [mat.granite, 14],
    [mat.pond, 26],
    [mat.stone, 5],
    [mat.timber, 3],
    [mat.timberDark, 3],
    [mat.under, 3.5],
    [mat.log, 2.2],
    [mat.logPale, 2.2],
    [mat.logDark, 2.2],
  ]);
  mat.under.emissiveMap = mat.under.map;
  const B = new SurfaceBatch(tiles, 220);
  /** Grids that follow the Yeti's road dents (re-settled whenever a print is made). */
  const printGrids: Conform[] = [];
  const addGrid = (m: THREE.Material, c: Conform) => {
    const mesh = new THREE.Mesh(c.geo, m);
    mesh.name = 'yeti-print-road';
    if (m.transparent) mesh.renderOrder = 2;
    group.add(mesh);
    return c;
  };
  const rand = mulberry32(5150);

  // ----------------------------------------------------------- ground: flat village level, cut round the sunken roads
  const STEP = mobile ? 8 : 6;
  /** Sand cover along the top of every sunken road's walls: hides the ground's jagged 6 m hole edge. */
  const COVER = STEP * 1.5 + 1.5;
  // (the ground is also cut under the road round the Yeti's prints: their dents sink below park level)
  const printBox = PRINT_SPANS.map(([a, b]) => {
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (let u = a; u <= b; u += 1)
      for (const l of [-20, 20]) {
        const p = MAIN.pointAt(u, l);
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        z0 = Math.min(z0, p.z);
        z1 = Math.max(z1, p.z);
      }
    return { a, b, x0, x1, z0, z1 };
  });
  const underPrints = (x: number, z: number) =>
    printBox.some((q) => {
      if (x < q.x0 || x > q.x1 || z < q.z0 || z > q.z1) return false;
      const n = MAIN.nearest(x, z, (q.a + q.b) / 2, 40);
      return n.u >= q.a && n.u <= q.b && n.lateral < railMax(n.u) + WALL_T && n.lateral > railMin(n.u) - WALL_T;
    });
  B.add(mat.snow, groundGeometry(roadIndex, STEP, underPrints));
  // snow cover outside the walls there, over the ground's jagged hole edge (as beside the sunken roads)
  for (const [a, b] of PRINT_SPANS)
    for (const sd of [1, -1]) {
      const o: LatFn = (u) => (sd > 0 ? railMax(u) + WALL_T : railMin(u) - WALL_T),
        f: LatFn = (u) => o(u) + sd * COVER;
      B.add(
        mat.snow,
        strip(MAIN, a - STEP - 2, b + STEP + 2, sd > 0 ? f : o, sd > 0 ? o : f, constant(0.015), { step: 2 }),
      );
    }

  // ----------------------------------------------------------- the main road
  // Every ordinary surface is packed snow; the Magic Carpet keeps its belt; the lake floor is snow-dusted ice.
  const paveMat: Record<Pave, THREE.Material> = {
    asphalt: mat.road,
    concrete: mat.road,
    tile: mat.lake,
    belt: mat.belt,
    plate: mat.road,
    fibre: mat.road,
    fort: mat.road,
  };
  for (const [u0, u1, p] of PAVE) {
    for (let a = u0; a < u1; a += 120) {
      for (const [s, e] of outsidePrints(a, Math.min(u1, a + 120)))
        B.add(
          paveMat[p],
          strip(
            MAIN,
            s,
            e,
            (u) => railMax(u) + 0.15,
            (u) => railMin(u) - 0.15,
            E,
            { step: 1.5, lift: 0.03 },
          ),
        );
    }
  }
  for (const [a, b] of ranges(0, LEN, (u) => elevated(u) && !solid(u)))
    for (let s = a; s < b; s += 120) {
      const e = Math.min(b, s + 120);
      B.add(
        mat.under,
        strip(
          MAIN,
          s,
          e,
          (u) => railMax(u) + WALL_T,
          (u) => railMin(u) - WALL_T,
          deckBottom,
          { step: 1.5 },
        ),
      );
      // joists across the deck every 4 m and a beam under each edge: the Corkscrew's turns show their carpentry from below
      for (let u = Math.ceil(s / 4) * 4; u < e; u += 4) {
        const c = MAIN.pointAt(u, (railMax(u) + railMin(u)) / 2),
          w = railMax(u) - railMin(u) + 2 * WALL_T + 0.5;
        B.add(mat.under, box(w, 0.55, 0.5, c.x, deckBottom(u) - 0.55, c.z, yawX0(u)));
      }
      for (const sd of [1, -1]) {
        const lat: LatFn = (u) => (sd > 0 ? railMax(u) + WALL_T - 0.9 : railMin(u) - WALL_T + 0.9),
          lo = (u: number) => deckBottom(u) - 0.8;
        B.add(mat.under, wall(MAIN, s, e, lat, lo, deckBottom, { step: 3 }));
        B.add(
          mat.under,
          wall(MAIN, s, e, (u) => lat(u) - sd * 0.5, lo, deckBottom, { step: 3 }),
        );
        B.add(
          mat.under,
          strip(MAIN, s, e, sd > 0 ? lat : (u) => lat(u) + 0.5, sd > 0 ? (u) => lat(u) - 0.5 : lat, lo, { step: 3 }),
        );
      }
    }
  // Belt slats on the Magic Carpet; blue dye lines over the edge-slowdown strip (as on a real downhill course).
  {
    const slat = std(0x45454c, { roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 });
    for (let u = M.conveyor; u < M.summit - 1; u += 3)
      B.add(
        slat,
        strip(MAIN, u, u + 0.6, constant(L.HALF_CONVEYOR - 0.3), constant(-L.HALF_CONVEYOR + 0.3), E, {
          step: 1,
          lift: 0.05,
        }),
      );
    // Edge strip: a dyed band exactly over the sim's 1 m edge-slowdown zone (CURB_ZONE).
    const edgePaint = std(PAL.dye, {
      roughness: 0.8,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    for (let a0 = 0; a0 < LEN; a0 += 120)
      for (const [a, b] of outsidePrints(a0, Math.min(LEN, a0 + 120))) {
        B.add(
          edgePaint,
          strip(
            MAIN,
            a,
            b,
            (u) => half(u),
            (u) => half(u) - CURB_ZONE * leftDye(u),
            E,
            { step: 1.5, lift: 0.045 },
          ),
        );
        B.add(
          edgePaint,
          strip(
            MAIN,
            a,
            b,
            (u) => -half(u) + CURB_ZONE,
            (u) => -half(u),
            E,
            { step: 1.5, lift: 0.045 },
          ),
        );
      }
    // ... and round the Yeti's road prints, the road and its dye lines as grids that sink into the dents
    for (const [a, b] of PRINT_SPANS) {
      const paveAt = PAVE.find(([x, y]) => (a + b) / 2 >= x && (a + b) / 2 < y)![2];
      printGrids.push(
        addGrid(
          paveMat[paveAt],
          roadGrid(
            a,
            b,
            (u) => railMax(u) + 0.15,
            (u) => railMin(u) - 0.15,
            0.03,
            { tile: tiles.get(paveMat[paveAt]) ?? 5 },
          ),
        ),
      );
      printGrids.push(
        addGrid(
          edgePaint,
          roadGrid(
            a,
            b,
            (u) => half(u),
            (u) => half(u) - CURB_ZONE,
            0.045,
            { tile: 1 },
          ),
        ),
      );
      printGrids.push(
        addGrid(
          edgePaint,
          roadGrid(
            a,
            b,
            (u) => -half(u) + CURB_ZONE,
            (u) => -half(u),
            0.045,
            { tile: 1 },
          ),
        ),
      );
    }
    // Rough rollers at the belt's edges (they push less).
    for (const s of [1, -1])
      B.add(
        mat.steel,
        strip(
          MAIN,
          M.conveyor,
          M.summit,
          constant(s > 0 ? L.HALF_CONVEYOR + 0.4 : -L.CONVEYOR_CORE),
          constant(s > 0 ? L.CONVEYOR_CORE : -L.HALF_CONVEYOR - 0.4),
          E,
          { step: 2, lift: 0.06 },
        ),
      );
  }

  // ----------------------------------------------------------- walls: thick, capped, standing on the deck or the ground
  const wallMat: Record<WallKind, THREE.Material> = {
    barrier: mat.bank,
    river: mat.bank,
    drain: mat.ice,
    tube: mat.ice,
    rail: mat.timber,
    rock: mat.granite,
    flume: mat.ice,
    pool: mat.ice,
  };
  const capMat: Record<WallKind, THREE.Material> = {
    barrier: mat.bank,
    river: mat.snow,
    drain: mat.ice,
    tube: mat.white,
    rail: mat.white,
    rock: mat.granite,
    flume: mat.white,
    pool: mat.snow,
  };
  /** What a solid causeway's side is made of: the Horn's rock, glacier ice, or a snow bank. */
  const causeway = (u: number) =>
    u >= M.conveyor && u < M.twister ? mat.granite : u >= M.flume && u < M.fort ? mat.iceDeep : mat.bank;
  for (const [u0, u1, st] of WALLS) {
    for (let a0 = u0; a0 < u1; a0 += 100) {
      const b0 = Math.min(u1, a0 + 100);
      for (const side of [1, -1]) {
        const lat = side > 0 ? railMax : railMin;
        const outer: LatFn = (u) => lat(u) + side * WALL_T;
        const top = (u: number) => underPlunge(u, lat(u), wallTopAt(u));
        const wm = wallMat[st.kind];
        // (the flume's left side through the merge is drawn on its own below)
        for (const [a, b] of side > 0 ? cut(a0, b0, MERGE_WALLS[0], MERGE_WALLS[1]) : [[a0, b0]]) {
          B.add(
            wm,
            wall(MAIN, a, b, lat, (u) => E(u) - 0.6, top, { step: 1.5 }),
          );
          B.add(capMat[st.kind], strip(MAIN, a, b, side > 0 ? outer : lat, side > 0 ? lat : outer, top, { step: 1.5 }));
          // Outside: a fascia down to the deck's underside or the ground; beside sunken road, the ground's cover.
          const low = (u: number) => E(u) < -0.05;
          for (const [s, e] of ranges(a, b, (u) => !low(u) && !solid(u)))
            B.add(wm, wall(MAIN, s, e, outer, deckBottom, top, { step: 1.5 }));
          // solid causeways: the side runs down to the ground and leans out (rock spur, glacier tongue, snow bank)
          for (const [s, e] of ranges(a, b, (u) => !low(u) && solid(u))) {
            // (the summit's rock spur stands steeper towards its end: leaning out as far as everywhere else, it cut
            const lean = (u: number) =>
              u >= M.parking
                ? 1.6
                : 0.35 - 0.27 * smoothstep(M.summitExit - 25, M.summitExit + 5, u) * (u < M.twister ? 1 : 0);
            const foot: LatFn = (u) => outer(u) + side * (0.6 + (E(u) + 0.05) * lean(u));
            B.add(
              causeway((s + e) / 2),
              band(MAIN, s, e, outer, foot, top, () => -0.05, 2),
            );
            // glacier tongue ended in an open, slanting edge you could see into from the Ski Jump): the tongue's side
            // and the inside under the road, down to the ground.
            for (const u of [s, e]) {
              const n = u === s ? u - 2 : u;
              if (solid(n) || low(n)) continue;
              const f = MAIN.pointAt(wrapU(u), foot(u)),
                o = MAIN.pointAt(wrapU(u), outer(u)),
                c = MAIN.pointAt(wrapU(u), (railMax(u) + railMin(u)) / 2);
              const y1 = top(u),
                y0 = E(u) - 0.3;
              B.add(
                causeway(u),
                finish(
                  [
                    f.x,
                    -0.05,
                    f.z,
                    o.x,
                    y1,
                    o.z,
                    o.x,
                    y0,
                    o.z,
                    f.x,
                    -0.05,
                    f.z,
                    o.x,
                    y0,
                    o.z,
                    c.x,
                    y0,
                    c.z,
                    f.x,
                    -0.05,
                    f.z,
                    c.x,
                    y0,
                    c.z,
                    c.x,
                    -0.05,
                    c.z,
                  ],
                  [0, 0, 1, 1, 1, 0.9, 0, 0, 1, 0.9, 0, 0.9, 0, 0, 0, 0.9, 0, 0],
                ),
              );
            }
          }
          for (const [s, e] of ranges(a, b, low)) {
            const far: LatFn = (u) => outer(u) + side * COVER;
            if (st.kind === 'rock') {
              // 2026-11-24: "round off sharp edges and transition textures more naturally": the cliff used to fold over a
              // knife edge onto a flat, pale slope)
              const RIM: readonly (readonly [number, number])[] = [
                [0, 0],
                [0.45, 0.5],
                [1.3, 0.85],
                [2.5, 0.8],
                [3.9, 0.4],
              ];
              const lump = (u: number, k: number) =>
                1 + 0.35 * Math.sin(u * 0.41 + k * 1.7 + side) + 0.2 * Math.sin(u * 1.13 + k * 2.9);
              const rimLat =
                (k: number): LatFn =>
                (u) =>
                  outer(u) + side * RIM[k][0] * lump(u, k + 3);
              const rimY = (k: number) => (u: number) => top(u) + RIM[k][1] * lump(u, k);
              for (let k = 0; k < RIM.length - 1; k++)
                B.add(mat.granite, band(MAIN, s, e, rimLat(k), rimLat(k + 1), rimY(k), rimY(k + 1), 1.5));
              const last = RIM.length - 1;
              B.add(
                mat.granite,
                band(
                  MAIN,
                  s,
                  e,
                  rimLat(last),
                  (u) => far(u) + side * 2,
                  rimY(last),
                  () => -0.05,
                  2,
                ),
              );
            } else {
              B.add(
                wm,
                wall(MAIN, s, e, outer, () => -0.05, top, { step: 1.5 }),
              );
              // (the cover runs on past where the road comes up out of the ground: the ground's hole is cut in whole 6 m
              // cells, and its corners showed the sky through the snow where the road climbs out, e.g. into the Snow Fort)
              B.add(
                mat.snow,
                strip(
                  MAIN,
                  Math.max(0, s - 14),
                  Math.min(LEN, e + 14),
                  side > 0 ? far : outer,
                  side > 0 ? outer : far,
                  constant(0.015),
                  { step: 2 },
                ),
              );
            }
          }
        }
      }
    }
  }
  // The merge's walls (see MERGE_WALLS).
  {
    // (the sim's rail jumps out to the flume's wall at F1: read it just short of there, or the last metre of the
    const [F0, F1] = MERGE_WALLS,
      lat: LatFn = (u) => railMax(Math.min(u, F1 - 0.01)),
      face: LatFn = (u) => lat(u) + WALL_T,
      NOSE_H = 0.85;
    // Funnel and merge wall: up to the slide's lip (its red edge sits on the wall's cap), at least 1.2 m over
    // the water; it eases in from the flume wall's height and ends in a sloped nose.
    const top = (u: number) => {
      const full = Math.max(E(u) + 1.2, plungeYAt(u, face(u)) + 0.25);
      const t = E(u) + 1.5 + (full - E(u) - 1.5) * smoothstep(F0, F0 + 6, u);
      // hand's height over the water, with the Ski Jump's ice kerb standing loose above it; now it eases down to knee
      // height and ends in a rounded, snow-capped ice post)
      return E(u) + NOSE_H + (t - E(u) - NOSE_H) * smoothstep(F1, F1 - 8, u);
    };
    B.add(
      mat.ice,
      wall(MAIN, F0, F1, lat, (u) => E(u) - 0.6, top, { step: 1 }),
    );
    B.add(mat.white, strip(MAIN, F0, F1, face, lat, top, { step: 1 }));
    B.add(
      mat.ice,
      wall(MAIN, F0, F1, face, (u) => plungeYAt(u, face(u)) - 0.1, top, { step: 1 }),
    );
    {
      const u = F1 - 0.01,
        a = MAIN.pointAt(u, lat(u)),
        b = MAIN.pointAt(u, face(u)),
        y0 = E(u) - 0.6,
        y1 = top(u);
      B.add(
        mat.ice,
        finish(
          [a.x, y0, a.z, b.x, y0, b.z, b.x, y1, b.z, a.x, y0, a.z, b.x, y1, b.z, a.x, y1, a.z],
          [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
        ),
      );
      // the nose: a round ice post as thick as the wall, a little proud of it, with a dome of snow on top
      const c = MAIN.pointAt(u, (lat(u) + face(u)) / 2),
        r = WALL_T / 2 + 0.12;
      B.add(mat.ice, cyl(r, r, y1 + 0.05 - y0, c.x, y0, c.z, 14));
      const dome = new THREE.SphereGeometry(r + 0.06, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
      dome.scale(1, 0.55, 1);
      dome.translate(c.x, y1 + 0.05, c.z);
      B.add(mat.white, dome);
    }
    // The flume's own left wall, back as the slide's left side: a lane wall over the slide, its glacier side to the ground.
    const W: LatFn = (u) => half(u) + L.RAIL_OFFSET,
      WO: LatFn = (u) => W(u) + WALL_T;
    const py = (u: number) => plungeYAt(u, W(u) - 0.8);
    const wtop = (u: number) => {
      const full = Math.max(E(u) + 1.5, py(u) + 1.1);
      return py(u) + 0.25 + (full - py(u) - 0.25) * smoothstep(MAIN_IN, MAIN_IN + 6, u);
    };
    B.add(
      mat.ice,
      wall(MAIN, MAIN_IN, F1, W, (u) => py(u) - 0.1, wtop, { step: 1 }),
    );
    B.add(mat.white, strip(MAIN, MAIN_IN, F1, WO, W, wtop, { step: 1 }));
    B.add(
      mat.iceDeep,
      band(
        MAIN,
        MAIN_IN,
        F1,
        WO,
        (u) => WO(u) + 0.6 + (E(u) + 0.05) * 0.35,
        wtop,
        () => -0.05,
        1,
      ),
    );
    {
      const u = MAIN_IN,
        a = MAIN.pointAt(u, W(u)),
        b = MAIN.pointAt(u, WO(u) + 0.6 + (E(u) + 0.05) * 0.35),
        c = MAIN.pointAt(u, WO(u)),
        y1 = wtop(u);
      B.add(
        mat.iceDeep,
        finish(
          [a.x, -0.05, a.z, b.x, -0.05, b.z, c.x, y1, c.z, a.x, -0.05, a.z, c.x, y1, c.z, a.x, y1, a.z],
          [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
        ),
      );
    }
  }
  // flat roof read as a slab). Glassy ice inside, a ploughed snow mound over it outside, the thickness shown
  // at both portals.
  const roofRanges: [number, number][] = ranges(M.drain, M.canyon, (u) => E(u) + 5 < 0.6);
  for (const [a, b] of roofRanges)
    for (const [m, g] of iceVault(a, b)) B.add(m === 'in' ? mat.ice : m === 'out' ? mat.bank : mat.iceDeep, g);
  // The Ice Cave: a solid ice arch over the Gully's last bend.
  const GROTTO: [number, number] = [M.grotto, M.grotto + 40];
  B.add(mat.ice, grottoArch(GROTTO[0], GROTTO[1], rand));

  // ----------------------------------------------------------- the Ski Jump (the Plunge): open in-run, no rails, a timber deck
  {
    const PE = (u: number) => PL.elevationAt(u);
    const u0 = L.PLUNGE_START_U,
      u1 = L.MERGE_END_U,
      uDeck = L.MERGE_U;
    const inner = L.HALF_PLUNGE + 0.15,
      outer = inner + PLUNGE_LIP;
    // Inside the flume's walls the slide's road runs out to the left wall (the sim's rail), and its own lips stop.
    const leftWall = (u: number) => u >= PLUNGE_IN;
    const roadL = (u: number) => (leftWall(u) ? Math.max(inner, L.plungeRails(u).max) : inner);
    /** Where the slide's right edge is over the flume: the funnel and merge wall are its right side there. */
    const rightOver = (u: number) => {
      if (u < L.MERGE_U - 150) return false;
      const m = plungeEdgeMainU(u, -1);
      return m >= MERGE_WALLS[0] - 0.5;
    };
    // (it runs on past the merge under the water that spreads across it, so the lane never ends in a square edge)
    const uRoad = L.MERGE_WALL_END + 16;
    for (let a = u0; a < uRoad; a += 80) {
      const b = Math.min(uRoad, a + 80);
      B.add(mat.road, strip(PL, a, b, roadL, constant(-inner), PE, { step: 1, lift: 0.03 }));
    }
    // low lips along each edge (visual only): the left one until the flume's wall takes over, the right one
    // translucent blue like ice": kerbs of clear blue ice.
    for (const [a, b] of ranges(u0, u1, (u) => !leftWall(u))) {
      B.add(
        mat.iceLip,
        wall(
          PL,
          a,
          b,
          constant(inner),
          (u) => PE(u) - 0.1,
          (u) => PE(u) + 0.25,
          { step: 2 },
        ),
      );
      B.add(
        mat.iceLip,
        strip(PL, a, b, constant(outer), constant(inner), (u) => PE(u) + 0.25, { step: 2 }),
      );
    }
    {
      // (the right kerb stops where the merge wall starts down to its nose: it used to stand loose over the slope)
      const b = MERGE_WALLS[1] - 8;
      B.add(
        mat.iceLip,
        wall(
          PL,
          u0,
          b,
          constant(-inner),
          (u) => PE(u) - 0.1,
          (u) => PE(u) + 0.25,
          { step: 2 },
        ),
      );
      B.add(
        mat.iceLip,
        strip(PL, u0, b, constant(-inner), constant(-outer), (u) => PE(u) + 0.25, { step: 2 }),
      );
    }
    // The outside of the slide: a timber side to the deck's underside; over the run-out a snow bank below it
    // down to the ground (solid: nothing passes under it there, and nothing can be driven into from the flume).
    const bankFoot =
      (s: number): LatFn =>
      (u) =>
        s * (outer + 0.6 + Math.max(0, PE(u) - PLUNGE_DECK) * 0.45);
    const deckY = (u: number) => PE(u) - PLUNGE_DECK;
    for (const s of [1, -1]) {
      const open = (u: number) => (s > 0 ? !leftWall(u) : !rightOver(u));
      for (const [a, b] of ranges(u0, uDeck, open))
        B.add(
          mat.timber,
          wall(PL, a, b, constant(s * outer), deckY, (u) => PE(u) + 0.25, { step: 2 }),
        );
      for (const [a, b] of ranges(PLUNGE_SOLID_FROM, uDeck, open))
        B.add(
          mat.bank,
          band(PL, a, b, constant(s * outer), bankFoot(s), deckY, () => -0.05, 2),
        );
    }
    for (let a = u0; a < PLUNGE_SOLID_FROM; a += 80) {
      const b = Math.min(PLUNGE_SOLID_FROM, a + 80);
      B.add(mat.under, strip(PL, a, b, constant(outer), constant(-outer), deckY, { step: 2 }));
    }
    // the bank's end under the deck, where the trestle stops
    {
      const u = PLUNGE_SOLID_FROM,
        y = deckY(u),
        pts = [
          [bankFoot(1)(u), -0.05],
          [outer, y],
          [-outer, y],
          [bankFoot(-1)(u), -0.05],
        ].map(([l, h]) => {
          const p = PL.pointAt(u, l);
          return [p.x, h, p.z];
        });
      B.add(
        mat.bank,
        finish(
          [...pts[0], ...pts[1], ...pts[2], ...pts[0], ...pts[2], ...pts[3]],
          [0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0],
        ),
      );
    }
    // its front edge, at the kicker's lip
    {
      const a = PL.pointAt(u0, outer),
        b = PL.pointAt(u0, -outer),
        y0 = PE(u0) - PLUNGE_DECK,
        y1 = PE(u0) + 0.03;
      B.add(
        mat.timber,
        finish(
          [a.x, y0, a.z, b.x, y0, b.z, b.x, y1, b.z, a.x, y0, a.z, b.x, y1, b.z, a.x, y1, a.z],
          [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
        ),
      );
    }
  }

  // ----------------------------------------------------------- supports: timber posts under the decks, the Corkscrew's pinnacle
  {
    const pillar = (x: number, top: number, z: number, r = 0.75) => {
      const g = roadIndex.ground(x, z);
      if (top - g < 2 || roadIndex.onRoad(x, z, top, 1.2)) return;
      B.add(mat.timber, cyl(r, r * 0.86, top - g + 0.05, x, g, z, 8));
    };
    for (let u = M.conveyor + 8; u < M.lip - 4; u += 14) {
      if (!elevated(u) || solid(u)) continue;
      for (const s of [1, -1]) {
        const p = MAIN.pointAt(u, s * (half(u) - 1));
        pillar(p.x, deckBottom(u), p.z);
      }
    }
    // The Ski Jump's trestle: a pair of posts every 10 m with a cross beam.
    for (let u = L.PLUNGE_START_U + 6; u < PLUNGE_SOLID_FROM; u += 10) {
      const top = PL.elevationAt(u) - PLUNGE_DECK;
      for (const s of [1, -1]) {
        const p = PL.pointAt(u, s * (L.HALF_PLUNGE - 0.6));
        pillar(p.x, top, p.z, 0.5);
      }
    }
    // The Corkscrew winds round a granite pinnacle; timber spokes carry each turn.
    const ax = L.TWISTER_AXIS,
      coreR = L.TWISTER_RADIUS - L.HALF_TWISTER - L.RAIL_OFFSET - WALL_T - 1.2;
    B.add(mat.granite, cyl(coreR, coreR * 0.8, L.SUMMIT_TOP - 6, ax.x, 0, ax.z, 18));
    B.add(mat.granite, cyl(coreR * 0.8, coreR * 0.28, 22, ax.x, L.SUMMIT_TOP - 6, ax.z, 14));
    {
      const tip = new THREE.ConeGeometry(coreR * 0.28, 9, 10).toNonIndexed();
      tip.translate(ax.x, L.SUMMIT_TOP + 16 + 4.5, ax.z);
      B.add(mat.white, tip);
    }
    for (let u = M.twister; u < M.flume; u += 10) {
      const inner = MAIN.pointAt(u, -(L.HALF_TWISTER + 1));
      const dx = inner.x - ax.x,
        dz = inner.z - ax.z,
        len = Math.hypot(dx, dz);
      B.add(mat.under, box(len, 0.7, 1.1, ax.x + dx / 2, deckBottom(u) - 1.5, ax.z + dz / 2, Math.atan2(dz, -dx)));
    }
  }

  // ----------------------------------------------------------- ramps: the Ski Jump kicker, the Glacier Lip, the Broken Bridge, the snow rollers
  const kStart = L.KICKER_LIP - L.KICKER_LENGTH;
  for (const g of wedge(kStart, L.KICKER_LIP, L.KICKER_LATERAL, L.KICKER_WIDTH, L.KICKER_RISE)) B.add(mat.red, g);
  // kicker from the right, and a kart rides up the bank onto it. The sim's surface is the same slope (KICKER_BANK).
  // One piece along its length: cut into short pieces, the twisted strip shaded like a flight of steps.
  {
    const edge = L.KICKER_LATERAL - L.KICKER_WIDTH / 2,
      top = (u: number) => E(u) + L.KICKER_RISE * Math.max(0, Math.min(1, (u - kStart) / L.KICKER_LENGTH)) + 0.04;
    B.add(
      mat.red,
      band(MAIN, kStart, L.KICKER_LIP, constant(edge), constant(edge - L.KICKER_BANK), top, E, L.KICKER_LENGTH),
    );
    // the bank's end, under the lip: a triangle from the lip's corner down to the bank's toe
    const a = MAIN.pointAt(L.KICKER_LIP, edge),
      b = MAIN.pointAt(L.KICKER_LIP, edge - L.KICKER_BANK),
      y0 = E(L.KICKER_LIP);
    B.add(mat.red, finish([a.x, y0, a.z, b.x, y0, b.z, a.x, top(L.KICKER_LIP), a.z], [0, 0, 1, 0, 0, 1]));
  }
  for (const g of wedge(
    L.LIP_KICKER.u0,
    L.LIP_KICKER.u0 + L.LIP_KICKER.length,
    0,
    2 * L.HALF_FLUME + 2,
    L.LIP_KICKER.rise,
  ))
    B.add(mat.ice, g);
  // across the road on log cribs, their pale sawn ends showing at the sides, snow lying in the grooves between
  // them. The tops of the logs are the sim's ramp surface.
  {
    const R0 = L.GAP_RAMP,
      u0 = R0.u0,
      len = R0.length,
      rise = R0.rise,
      hw = L.HALF_CANYON + 1,
      rr = mulberry32(612);
    const top = (u: number) => E(u) + rise * Math.max(0, Math.min(1, (u - u0) / len));
    /** A log (bark, and its two sawn ends) lying from a to b. */
    const log = (a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8) => {
      const d = new THREE.Vector3().subVectors(b, a),
        l = d.length(),
        mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(UP0, d.normalize()),
        m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
      // (a little taper and a random turn, so no two look alike)
      // (and one of three shades of bark)
      const bark = new THREE.CylinderGeometry(r * (0.92 + rr() * 0.08), r, l, seg, 1, true)
        .rotateY(rr() * 6.28)
        .toNonIndexed();
      bark.applyMatrix4(m);
      B.add([mat.log, mat.logPale, mat.logDark][Math.floor(rr() * 3)], bark);
      for (const s of [1, -1]) {
        const cap = new THREE.CircleGeometry(r * 0.97, seg)
          .rotateX((-s * Math.PI) / 2)
          .translate(0, (s * l) / 2, 0)
          .toNonIndexed();
        cap.applyMatrix4(m);
        B.add(mat.logEnd, cap);
      }
    };
    const pt = (u: number, lat: number, y: number) => {
      const p = MAIN.pointAt(u, lat);
      return new THREE.Vector3(p.x, y, p.z);
    };
    // the deck: logs across the road, shoulder to shoulder, their ends ragged
    const N = Math.round(len / 0.88);
    for (let i = 0; i < N; i++) {
      const u = u0 + ((i + 0.5) * len) / N,
        r = 0.42 + rr() * 0.05,
        y = top(u) - r + 0.07,
        o1 = rr() * 0.9,
        o2 = rr() * 0.9;
      log(pt(u, hw + 0.3 + o1, y), pt(u, -hw - 0.3 - o2, y), r, 10);
    }
    // snow packed into the grooves between them (just under their crowns): a white line between every two logs
    B.add(
      mat.white,
      strip(MAIN, u0 + 0.5, u0 + len - 0.2, constant(hw - 0.15), constant(-hw + 0.15), (u) => top(u) - 0.075, {
        step: 1,
      }),
    );
    // the cribs: logs along the road stacked under each edge and the middle, each course starting further up the ramp
    const course = 0.58;
    for (const lat of [hw - 0.5, 0, -hw + 0.5])
      for (let k = 0; k * course < rise - 0.3; k++) {
        const y = E(u0) + k * course + 0.3,
          us = u0 + len * Math.min(0.93, (k * course + 0.62) / rise);
        log(pt(us - 0.5, lat, E(us) + k * course + 0.3), pt(u0 + len + 0.35 + rr() * 0.4, lat, y), 0.3);
      }
    // and cross logs between the courses at the lip, so its face is a wall of log ends and logs, not a hole
    for (let k = 0; (k + 0.5) * course < rise - 0.5; k++)
      log(
        pt(u0 + len - 0.2, hw + 0.2, E(u0 + len) + (k + 0.5) * course + 0.3),
        pt(u0 + len - 0.2, -hw - 0.2, E(u0 + len) + (k + 0.5) * course + 0.3),
        0.28,
      );
    // a thick post at each corner of the lip, snow on its top
    for (const sd of [1, -1]) {
      const p = pt(u0 + len + 0.1, sd * (hw + 0.75), E(u0 + len) - 0.4);
      log(p, p.clone().setY(top(u0 + len) + 0.9), 0.42, 9);
      B.add(mat.white, cyl(0.5, 0.3, 0.3, p.x, top(u0 + len) + 0.88, p.z, 9));
    }
  }
  for (const r of L.ROLLERS)
    for (const g of wedge(r.u0, r.u0 + r.length, 0, 2 * half(r.u0) + 2, r.rise)) B.add(mat.white, g);

  // ----------------------------------------------------------- boost pads: orange chevrons on the snow
  {
    const chevron = canvasTex(64, 128, (c) => {
      c.clearRect(0, 0, 64, 128);
      c.fillStyle = 'rgba(255,170,90,.95)';
      for (const y0 of [8, 72]) {
        c.beginPath();
        c.moveTo(4, y0 + 40);
        c.lineTo(32, y0 + 8);
        c.lineTo(60, y0 + 40);
        c.lineTo(60, y0 + 56);
        c.lineTo(32, y0 + 24);
        c.lineTo(4, y0 + 56);
        c.closePath();
        c.fill();
      }
    });
    const padMat = new THREE.MeshBasicMaterial({
      map: chevron,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    disposables.push(padMat, chevron);
    for (const p of L.BOOST_PADS) {
      // a pad that runs into a print's stretch follows its dent
      if (PRINT_SPANS.some(([a, b]) => p.u0 < b && p.u1 > a))
        printGrids.push(
          addGrid(padMat, roadGrid(p.u0, p.u1, constant(p.lateralMax), constant(p.lateralMin), 0.07, { vScale: 4 })),
        );
      else
        B.add(
          padMat,
          strip(MAIN, p.u0, p.u1, constant(p.lateralMax), constant(p.lateralMin), E, {
            step: 1,
            vScale: 4,
            lift: 0.07,
          }),
        );
    }
  }

  // ----------------------------------------------------------- glassy ice: slippery strips and patches
  // gate (the sim's ice zones), and the Ice Cave's black-ice patch. Glassy blue = slippery (the track's colour
  // rule): a clear sheet with soft edges, polished streaks running along it and a few cracks, exactly over the
  // sim's patch. The texture runs the length of each ribbon (v along the road), so its ends fade too.
  {
    const TW = 128,
      TH = 1024,
      iceTex = canvasTex(
        TW,
        TH,
        (c) => {
          const img = c.createImageData(TW, TH),
            rnd = mulberry32(77);
          for (let y = 0; y < TH; y++)
            for (let x = 0; x < TW; x++) {
              // soft, a little ragged edges along both sides; the ends taper over the last few percent
              // (the ribbon's outline is in its geometry: only a soft rim here, so its edges are not hard lines)
              const ex = Math.min(x, TW - 1 - x) / TW,
                ey = Math.min(y, TH - 1 - y) / TH;
              const a = Math.max(0, Math.min(1, ex / 0.14)) * Math.max(0, Math.min(1, ey / 0.02));
              const tone = 0.9 + 0.1 * Math.sin(y * 0.02 + x * 0.05) + 0.05 * (rnd() - 0.5),
                deep = Math.min(1, ex * 5);
              const i = (y * TW + x) * 4;
              img.data[i] = (120 - 40 * deep) * tone;
              img.data[i + 1] = (195 - 30 * deep) * tone;
              img.data[i + 2] = 245;
              img.data[i + 3] = a * 235;
            }
          c.putImageData(img, 0, 0);
          c.globalCompositeOperation = 'source-atop';
          // polished streaks running with the road, and a few fine cracks
          for (let k = 0; k < 14; k++) {
            const x = 14 + rnd() * 100,
              y0 = rnd() * TH * 0.6;
            c.strokeStyle = 'rgba(255,255,255,' + (0.25 + 0.4 * rnd()).toFixed(2) + ')';
            c.lineWidth = 1 + rnd() * 2.5;
            c.beginPath();
            c.moveTo(x, y0);
            c.lineTo(x + (rnd() - 0.5) * 10, y0 + TH * (0.2 + 0.5 * rnd()));
            c.stroke();
          }
          c.strokeStyle = 'rgba(40,95,150,.45)';
          c.lineWidth = 1;
          for (let k = 0; k < 14; k++) {
            let x = rnd() * TW,
              y = rnd() * TH;
            c.beginPath();
            c.moveTo(x, y);
            for (let j = 0; j < 5; j++) {
              x += (rnd() - 0.5) * 30;
              y += (rnd() - 0.5) * 60;
              c.lineTo(x, y);
            }
            c.stroke();
          }
        },
        false,
      );
    const iceMat = new THREE.MeshStandardMaterial({
      map: iceTex,
      transparent: true,
      roughness: 0.04,
      metalness: 0.15,
      emissive: new THREE.Color(PAL.iceDeep),
      emissiveIntensity: 0.3,
      emissiveMap: iceTex,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    disposables.push(iceMat, iceTex);
    // the ribbons follow the sim's own outline (they meander, bulge and pinch, and taper to rounded tips)
    for (const z of L.ICE_STRIPS) {
      const mid = (z.lateralMin + z.lateralMax) / 2,
        edge = (u: number, k: 'min' | 'max') => z.band(Math.min(z.u1 - 0.01, Math.max(z.u0 + 0.01, u)))?.[k] ?? mid;
      B.add(
        iceMat,
        strip(
          MAIN,
          z.u0,
          z.u1,
          (u) => edge(u, 'max'),
          (u) => edge(u, 'min'),
          E,
          { step: 0.5, vScale: z.u1 - z.u0, lift: 0.065 },
        ),
      );
    }
    {
      const z = L.ALGAE,
        mid = (z.lateralMin + z.lateralMax) / 2,
        edge = (u: number, k: 'min' | 'max') => z.band(Math.min(z.u1 - 0.01, Math.max(z.u0 + 0.01, u)))?.[k] ?? mid;
      B.add(
        iceMat,
        strip(
          MAIN,
          z.u0,
          z.u1,
          (u) => edge(u, 'max'),
          (u) => edge(u, 'min'),
          E,
          { step: 0.4, vScale: z.u1 - z.u0, lift: 0.065 },
        ),
      );
    }
  }

  // A timber-framed slot in the floor at the top of the Corkscrew that each sled rides up out of, and another at the
  // foot that it dives into. The road itself hides whatever part of a sled is still below the floor. Owner
  // 2026-11-24 ("make these read better, maybe a door that slides open right as it goes in"): each slot has a pair
  // of doors, red and white like the sleds, that slide apart under the road as a sled comes through (moved in update()).
  const CHUTE_HW = 1.25;
  const chutes: { u0: number; u1: number; lat: number; which: 'top' | 'bottom' }[] = [
    { u0: L.RAFT_U0 - L.RAFT_CHUTE - 0.3, u1: L.RAFT_U0 + 0.3, lat: L.RAFT_TOP_LATERAL, which: 'top' },
    { u0: L.RAFT_U1 - 0.3, u1: L.RAFT_U1 + L.RAFT_CHUTE + 0.3, lat: 0, which: 'bottom' },
  ];
  {
    const HW = CHUTE_HW,
      RIM = 0.32,
      dark = std(0x0a1626, { roughness: 1, polygonOffset: true, polygonOffsetFactor: -3 });
    const rim = std(0x6b4526, { roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4 });
    for (const c of chutes) {
      const { u0, u1, lat } = c;
      B.add(dark, strip(MAIN, u0, u1, constant(lat + HW), constant(lat - HW), E, { step: 0.5, lift: 0.05 }));
      for (const sd of [1, -1])
        B.add(
          rim,
          strip(
            MAIN,
            u0 - RIM,
            u1 + RIM,
            constant(sd > 0 ? lat + HW + RIM : lat - HW),
            constant(sd > 0 ? lat + HW : lat - HW - RIM),
            E,
            { step: 0.5, lift: 0.06 },
          ),
        );
      for (const [a, b] of [
        [u0 - RIM, u0],
        [u1, u1 + RIM],
      ])
        B.add(rim, strip(MAIN, a, b, constant(lat + HW), constant(lat - HW), E, { step: RIM, lift: 0.06 }));
    }
  }

  // ----------------------------------------------------------- snow caves in the Gully's far bank: where the rolling snowballs burst
  {
    const arch = canvasTex(
      128,
      128,
      (c) => {
        c.clearRect(0, 0, 128, 128);
        const path = () => {
          c.beginPath();
          c.moveTo(14, 128);
          c.lineTo(14, 58);
          c.arc(64, 58, 50, Math.PI, 0);
          c.lineTo(114, 128);
          c.closePath();
        };
        c.fillStyle = '#eef3f9';
        path();
        c.fill();
        c.save();
        c.translate(64, 128);
        c.scale(0.8, 0.86);
        c.translate(-64, -128);
        c.fillStyle = '#1a2d45';
        path();
        c.fill();
        c.restore();
      },
      false,
    );
    const drainMat = new THREE.MeshBasicMaterial({ map: arch, alphaTest: 0.5, side: THREE.DoubleSide });
    disposables.push(drainMat, arch);
    for (const tb of L.TUBES) {
      const lat = -tb.from * (L.HALF_RIVER + L.RAIL_OFFSET - 0.04),
        p = MAIN.pointAt(tb.u, lat),
        q = MAIN.pointAt(tb.u, 0);
      const g = new THREE.PlaneGeometry(4.2, 4.2).toNonIndexed();
      g.rotateY(Math.atan2(q.x - p.x, q.z - p.z));
      g.translate(p.x, E(tb.u) + 2.1, p.z);
      B.add(drainMat, g);
    }
  }

  // ----------------------------------------------------------- landmarks and dressing (static)
  const at = (u: number, lat: number) => MAIN.pointAt(wrapU(u), lat);
  /** The chairlift's sheds: the top one (doorway facing back down the line) and the bottom one (facing up it). */
  const liftSheds = (
    [
      [LIFT.u1, -1],
      [LIFT.u0, 1],
    ] as const
  ).map(([uFace, face]) => {
    const u = uFace - (face * SHED.d) / 2,
      top = liftY(u);
    return { uFace, face, c: at(u, LIFT.lat), yaw: MAIN.headingAt(wrapU(u)), top, y0: top - 4.6 };
  });
  const deco = new THREE.Group();
  deco.name = 'asset-props';
  group.add(deco);
  /** Yaw that turns a prop's local +z toward the direction (dx,dz). */
  const yawZ = (dx: number, dz: number) => Math.atan2(dx, dz);
  /** Yaw that lays a prop's local +x along the road's +lateral direction at station u. */
  const yawX = (u: number) => {
    const a = at(u, 0),
      b = at(u, 1);
    return Math.atan2(-(b.z - a.z), b.x - a.x);
  };
  /** Yaw that turns a prop at (x,z) to face the nearest point of the main road. */
  const faceRoad = (x: number, z: number) => {
    let bu = 0,
      bd = Infinity;
    for (let u = 0; u < LEN; u += 3) {
      const p = MAIN.pointAt(u, 0),
        d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) {
        bd = d;
        bu = u;
      }
    }
    const p = MAIN.pointAt(bu, 0);
    return yawZ(p.x - x, p.z - z);
  };
  /** Dressing is hidden beyond `far` metres from the camera (landmarks pass Infinity). */
  const farList: { o: THREE.Object3D; c: THREE.Vector3; far: number }[] = [];
  const single = (name: PropName, x: number, y: number, z: number, yaw: number, k: number, far = Infinity) => {
    const p = props.get(name);
    if (!p) return null;
    const m = new THREE.Mesh(p.geo, p.mat);
    m.position.set(x, y, z);
    m.rotation.y = yaw;
    m.scale.setScalar(k);
    m.name = name;
    deco.add(m);
    if (far < Infinity) farList.push({ o: m, c: m.position.clone(), far });
    return m;
  };
  type Spot = { x: number; y: number; z: number; yaw: number; k: number; sy?: number; c?: THREE.Color };
  /**
   * Instanced copies of a geometry, split into a grid of batches over the resort (2 x 2 by default) so the
   * batches behind the camera are culled and the far ones hidden (one draw call per visible batch). The models
   * copied most (pines, boulders) use a finer grid: they are most of the scene's triangles.
   */
  const instanced = (
    name: string,
    geo: THREE.BufferGeometry,
    m: THREE.Material,
    list: Spot[],
    far = Infinity,
    cells = 2,
  ) => {
    if (!list.length) return;
    const b = roadIndex.bounds(),
      q = new THREE.Quaternion(),
      Y = new THREE.Vector3(0, 1, 0);
    const cell = (v: number, a: number, c: number) =>
      Math.max(0, Math.min(cells - 1, Math.floor(((v - a) / (c - a)) * cells)));
    const parts: Spot[][] = Array.from({ length: cells * cells }, () => []);
    for (const s of list) parts[cell(s.x, b.x0 - 60, b.x1 + 60) + cells * cell(s.z, b.z0 - 60, b.z1 + 60)].push(s);
    parts.forEach((part, j) => {
      if (!part.length) return;
      const im = new THREE.InstancedMesh(geo, m, part.length);
      part.forEach((s, i) => {
        im.setMatrixAt(
          i,
          new THREE.Matrix4().compose(
            new THREE.Vector3(s.x, s.y, s.z),
            q.setFromAxisAngle(Y, s.yaw),
            new THREE.Vector3(s.k, s.sy ?? s.k, s.k),
          ),
        );
        if (s.c) im.setColorAt(i, s.c);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.name = name + '-' + j;
      deco.add(im);
      if (far < Infinity)
        farList.push({ o: im, c: im.boundingSphere!.center.clone(), far: far + im.boundingSphere!.radius });
    });
  };
  const many = (name: PropName, list: Spot[], far = Infinity) => {
    const p = props.get(name);
    if (p) instanced(name, p.geo, p.mat, list, far);
  };
  /** Clear of the Yeti: nothing may stand on his footsteps, on the line he walks, or at the Gate Spot. */
  const yetiClear = (x: number, z: number, r: number) => {
    for (const st of L.YETI_STEPS)
      if (Math.hypot(st.x - x, st.z - z) < r + L.YETI.footRadius + L.YETI.stance) return false;
    // (nor where he lies asleep under his drift)
    const bed = L.YETI_BED;
    if (x > bed.x0 - r && x < bed.x1 + r && z > bed.z0 - r && z < bed.z1 + r) return false;
    return Math.hypot(x - L.YETI_GATE_SPOT.x, z - L.YETI_GATE_SPOT.z) > r + 16;
  };
  /** The Horn and its two shoulders: [x, z, nominal radius, height, seed]. Nothing else stands on them. */
  const HORN: readonly (readonly [number, number, number, number, number])[] = [
    [-497, 415, 55, 170, 0],
    [-470, 522, 30, 80, 0],
    [-525, 312, 28, 70, 0],
  ];
  const onHorn = (x: number, z: number) => HORN.some(([hx, hz, r]) => Math.hypot(x - hx, z - hz) < r * 1.6);
  const free = (x: number, z: number, m: number) =>
    !roadIndex.onRoad(x, z, 999, m) &&
    !roadIndex.inLowFootprint(x, z, COVER) &&
    !inPond(x, z, 6) &&
    yetiClear(x, z, m) &&
    !onHorn(x, z);
  /** A geometry turned by yaw and moved to (x,y,z). */
  const put = (g: THREE.BufferGeometry, x: number, y: number, z: number, yaw = 0) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.rotateY(yaw);
    n.translate(x, y, z);
    return n;
  };
  /** Stand-in building: stone base, timber upper floor, snow-loaded pyramid roof, a glowing window band facing local +z. */
  const building = (x: number, z: number, yaw: number, w: number, d: number, h: number) => {
    const g0 = roadIndex.ground(x, z);
    B.add(mat.stone, box(w, h * 0.4, d, x, g0, z, yaw));
    B.add(mat.timber, box(w * 1.06, h * 0.35, d * 1.06, x, g0 + h * 0.4, z, yaw));
    const roof = new THREE.ConeGeometry(0.75, 1, 4).rotateY(Math.PI / 4);
    roof.scale(w * 1.08, h * 0.38, d * 1.08);
    B.add(mat.white, put(roof, x, g0 + h * 0.75 + h * 0.19, z, yaw));
    const win = new THREE.BoxGeometry(w * 0.6, h * 0.14, 0.3);
    win.translate(0, g0 + h * 0.56, d * 0.53 + 0.1);
    B.add(mat.glow, put(win, x, 0, z, yaw));
  };
  {
    // Start gate over the line: two stone-and-timber towers and a thin beam, so the Yeti is seen through it.
    const g0 = at(0, 0),
      OPEN = L.HALF_PLAZA + L.RAIL_OFFSET + 0.5;
    const gate = props.get('start-gate');
    const gateMesh = gate
      ? single('start-gate', g0.x, g0.y, g0.z, yawX(0) + Math.PI, Math.max(1, (OPEN + 0.3) / 12.92))
      : null;
    // is 22 m wide and 3 m tall, centred 24.65 m up, 2.6 m out from the gate's middle plane (measured on the model).
    if (gateMesh) {
      const sign = gateSign(),
        sm = new THREE.MeshStandardMaterial({
          map: sign,
          transparent: true,
          alphaTest: 0.35,
          roughness: 0.8,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: sign,
          emissiveIntensity: 0.22,
        });
      disposables.push(sign, sm);
      for (const s of [1, -1]) {
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(19.6, 2.45), sm);
        pl.position.set(0, 24.62, s * 2.76);
        pl.rotation.y = s > 0 ? 0 : Math.PI;
        pl.name = 'gate-nameplate';
        gateMesh.add(pl);
      }
    }
    if (!gateMesh) {
      const h0 = MAIN.headingAt(0);
      for (const s of [1, -1]) {
        const p = at(0, s * (OPEN + 2.6));
        B.add(mat.stone, box(5, 9, 5, p.x, 0, p.z, h0));
        B.add(mat.timber, box(5.4, 9, 5.4, p.x, 9, p.z, h0));
        const roof = new THREE.ConeGeometry(0.75, 1, 4).rotateY(Math.PI / 4);
        roof.scale(6.2, 5, 6.2);
        B.add(mat.white, put(roof, p.x, 20.5, p.z, h0));
      }
      B.add(mat.timberDark, box(2 * OPEN + 5, 1.1, 1.2, g0.x, 16.4, g0.z, yawX(0)));
      B.add(mat.red, box(2 * OPEN - 2, 2.2, 0.3, g0.x, 14, g0.z, yawX(0)));
    }
    // Summit Station: a rock knob inside the hairpin with the top lift station on it.
    const T0 = L.TOWER;
    B.add(mat.granite, cyl(STATION_R - 0.3, STATION_R - 0.3, L.SUMMIT_TOP + 0.6, T0.x, 0, T0.z, 18));
    const station = props.get('summit-station');
    if (station)
      single(
        'summit-station',
        T0.x,
        L.SUMMIT_TOP + 0.5,
        T0.z,
        Math.PI,
        (2 * (STATION_R - 1.4)) / Math.max(station.size.x, station.size.z),
      );
    else {
      B.add(mat.stone, cyl(7.5, 7.5, 5, T0.x, L.SUMMIT_TOP + 0.6, T0.z, 14));
      B.add(mat.timber, cyl(8, 8, 3.5, T0.x, L.SUMMIT_TOP + 5.6, T0.z, 14));
      const roof = new THREE.ConeGeometry(9.6, 6, 14).toNonIndexed();
      roof.translate(T0.x, L.SUMMIT_TOP + 9.1 + 3, T0.z);
      B.add(mat.white, roof);
      B.add(mat.red, cyl(0.25, 0.25, 7, T0.x, L.SUMMIT_TOP + 15, T0.z, 6));
    }
    // The glacier's snout under the lip (the sheen flushes out from here): a row of ice blocks.
    const wh = MAIN.headingAt(L.WAVE_MACHINE_WALL.u);
    for (let i = -5; i <= 5; i++) {
      const p = at(L.WAVE_MACHINE_WALL.u - 1.2, i * 2.3);
      B.add(mat.iceDeep, box(2, 2.6 + ((i * 7) % 3) * 0.5, 0.9, p.x, L.POOL_FLOOR + 0.2, p.z, wh));
    }
    // The Broken Bridge: a slab of planking lying in the crevasse, snapped posts on the near bank.
    const bh = MAIN.headingAt(M.gap);
    const slab = at(M.gap + L.GAP_LEN * 0.45, -3);
    B.add(mat.timber, box(14, 0.8, 9, slab.x, E(M.gap + 12) - 0.2, slab.z, bh + 0.25));
    for (let i = 0; i < 9; i++) {
      const p = at(M.gap + 0.5, -8 + i * 2);
      B.add(mat.timberDark, cyl(0.16, 0.12, 1.6 + (i % 3) * 0.5, p.x, E(M.gap) - 0.5, p.z, 5));
    }
    // The icicle arches over the Snow Fort: a rough rib of glacier ice under a cap of snow. Each carries a row of
    // big icicles and a fringe of small ones (below, with the hazards).
    L.GEYSERS.forEach((g, i) => {
      const c = at(g.u, 0);
      B.add(mat.ice, put(archIce(ARCH.R, ARCH.t, i * 1.7 + 0.4), c.x, E(g.u) - 0.3, c.z, yawX(g.u)));
      B.add(mat.white, put(archSnow(ARCH.R, ARCH.t, i * 1.7 + 0.4), c.x, E(g.u) - 0.3, c.z, yawX(g.u)));
    });
    // Ski-patrol huts (stand-ins: stilts, cabin, snow roof).
    const huts = [...L.LIFEGUARD_TOWERS.map((t) => ({ x: t.x, z: t.z })), { x: POND.x + POND.ax + 14, z: POND.z + 10 }];
    const hutProp = props.get('ski-patrol-hut');
    if (hutProp)
      many(
        'ski-patrol-hut',
        huts.map((t) => ({
          x: t.x,
          y: roadIndex.ground(t.x, t.z),
          z: t.z,
          yaw: faceRoad(t.x, t.z),
          k: 5.2 / hutProp.size.y,
        })),
        DRESS_FAR,
      );
    else
      for (const t of huts) {
        const g0 = roadIndex.ground(t.x, t.z);
        for (const [ox, oz] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ])
          B.add(mat.timberDark, cyl(0.15, 0.15, 3, t.x + ox, g0, t.z + oz, 5));
        B.add(mat.timber, box(2.8, 1.8, 2.8, t.x, g0 + 3, t.z));
        B.add(mat.white, box(3.4, 0.5, 3.4, t.x, g0 + 4.8, t.z));
      }
    // Chalets: inside Chalet Row, and both sides of the Village Square (never on the Yeti's line).
    const spots: { u: number; lat: number }[] = [];
    for (let u = M.cabana + 14; u < M.river - 10; u += 30) spots.push({ u, lat: -(half(u) + 15) });
    for (let u = 18; u < M.cabana - 10; u += 34) for (const sd of [1, -1]) spots.push({ u, lat: sd * (half(u) + 16) });
    for (let u = M.finalRun + 20; u < LEN - 10; u += 34)
      for (const sd of [1, -1]) spots.push({ u, lat: sd * (half(u) + 16) });
    let nChalet = 0;
    const sledRand = mulberry32(4711);
    const chA = props.get('chalet-a'),
      chB = props.get('chalet-b'),
      listA: Spot[] = [],
      listB: Spot[] = [],
      sleds: Spot[] = [];
    for (const sp of spots) {
      const p = at(sp.u, sp.lat);
      if (roadIndex.onRoad(p.x, p.z, 999, 10) || !yetiClear(p.x, p.z, 10)) continue;
      const big = nChalet++ % 2 === 1,
        yaw = faceRoad(p.x, p.z),
        model = big ? chB : chA;
      if (model) (big ? listB : listA).push({ x: p.x, y: 0, z: p.z, yaw, k: 1 });
      else building(p.x, p.z, yaw, big ? 12 : 10, big ? 9 : 8, big ? 8 : 9);
      // pattern): anywhere along its front, any way round
      if (sledRand() < 0.36) {
        const q = at(sp.u - 9 + sledRand() * 18, sp.lat - Math.sign(sp.lat) * (4.5 + sledRand() * 6));
        if (!roadIndex.onRoad(q.x, q.z, 999, 2.5) && yetiClear(q.x, q.z, 2))
          sleds.push({ x: q.x, y: 0.02, z: q.z, yaw: sledRand() * 6.28, k: 1.35 + sledRand() * 0.45 });
      }
    }
    many('chalet-a', listA, DRESS_FAR * 1.6);
    many('chalet-b', listB, DRESS_FAR * 1.6);
    many('wooden-sled', sleds, 90);
    // Mountain huts: one outside Chalet Row's exit, one on the pond's south bank.
    const hut = at(M.cabana + 120, half(M.cabana + 120) + 16),
      hutSpots: [number, number, number][] = [];
    if (yetiClear(hut.x, hut.z, 8)) hutSpots.push([hut.x, hut.z, faceRoad(hut.x, hut.z)]);
    hutSpots.push([POND.x + 30, POND.z - POND.az - 14, 0]);
    const mh = props.get('mountain-hut');
    for (const [hx, hz, hy] of hutSpots) {
      if (mh) single('mountain-hut', hx, 0, hz, hy, 1.5, DRESS_FAR * 1.4);
      else building(hx, hz, hy, 10, 7, 6.5);
    }
    // Winter-market stalls round the pond's south shore, facing the ice.
    {
      const stalls: Spot[] = [];
      for (let i = 0; i < 12; i++) {
        const a = Math.PI * (1.08 + (0.84 * i) / 11),
          x = POND.x + Math.cos(a) * (POND.ax + 8),
          z = POND.z + Math.sin(a) * (POND.az + 8);
        if (free(x, z, 3)) stalls.push({ x, y: 0, z, yaw: yawZ(POND.x - x, POND.z - z), k: 1.15 });
      }
      many('market-stall', stalls, DRESS_FAR);
    }
    // Ice-block turrets at the Snow Fort's corners, outside the walls.
    {
      const turrets: Spot[] = [];
      [8, 52, 100, 140, 185, 212].forEach((du, i) => {
        const u = M.fort + du,
          p = at(u, (i % 2 ? -1 : 1) * (L.HALF_FORT + L.RAIL_OFFSET + WALL_T + 5.6));
        if (!roadIndex.onRoad(p.x, p.z, 999, 4.5)) turrets.push({ x: p.x, y: 0, z: p.z, yaw: i * 1.3, k: 1 });
      });
      many('fort-turret', turrets, DRESS_FAR * 1.5);
    }
    // Three snowmobiles parked where the road is level with the ground (the snow groomer works Crevasse Gorge now).
    {
      const park = (name: PropName, u: number, lat: number, turn: number, k: number) => {
        const p = at(u, lat);
        if (!roadIndex.onRoad(p.x, p.z, 999, 3))
          single(name, p.x, roadIndex.ground(p.x, p.z), p.z, MAIN.headingAt(wrapU(u)) + turn, k, DRESS_FAR);
      };
      park('snowmobile', M.lot - 16, -(L.HALF_PLAZA + 7), 1.9, 1.3);
      park('snowmobile', M.lot - 9, -(L.HALF_PLAZA + 8.5), 2.4, 1.3);
      park('snowmobile', LEN - 34, L.HALF_PLAZA + 7, -1.2, 1.3);
    }
    // Street lamps down both sides of the Village Square and the finish straight (their glass glows).
    {
      const lamp = props.get('street-lamp');
      if (lamp) {
        const lm = (lamp.mat as THREE.MeshStandardMaterial).clone();
        lm.emissive = new THREE.Color(0xffb561);
        lm.emissiveMap = lm.map;
        lm.emissiveIntensity = 0.55;
        disposables.push(lm);
        const lamps: Spot[] = [];
        for (let u = M.finalRun + 8; u < LEN + M.cabana - 6; u += 60)
          for (const sd of [1, -1]) {
            const p = at(u, sd * (half(u) + L.RAIL_OFFSET + WALL_T + 1.5));
            if (yetiClear(p.x, p.z, 1.5)) lamps.push({ x: p.x, y: 0, z: p.z, yaw: 0, k: 1 });
          }
        instanced('street-lamp', lamp.geo, lm, lamps, 170, 3);
      }
    }
    // The chairlift beside the Magic Carpet: timber pylons and a cable (its chairs are moved in update()).
    for (let u = LIFT.u0; u <= LIFT.u1 + 1; u += (LIFT.u1 - LIFT.u0) / 4) {
      const p = at(u, LIFT.lat),
        top = liftY(u);
      B.add(mat.timber, cyl(0.45, 0.35, top + 0.6, p.x, 0, p.z, 7));
      B.add(mat.timberDark, box(3.4, 0.4, 0.5, p.x, top + 0.2, p.z, yawX(u)));
    }
    B.add(
      mat.steel,
      strip(
        MAIN,
        LIFT.u0 - SHED.d / 2 - 0.5,
        LIFT.u1 + SHED.d / 2 + 0.5,
        constant(LIFT.lat + 0.12),
        constant(LIFT.lat - 0.12),
        liftY,
        { step: 6 },
      ),
    );
    // that opens for the chair to go into cleanly"; the chairs used to slide into a solid block). Its red barn doors
    // slide apart as a chair comes (update()); the chairs ride on inside, out of sight, and come round in the dark.
    const dark = std(0x16141c, { roughness: 1 });
    for (const sh of liftSheds) {
      const { c, yaw, y0, top, face } = sh,
        lx = Math.cos(yaw),
        lz = -Math.sin(yaw),
        fx = Math.sin(yaw),
        fz = Math.cos(yaw);
      const piece = (m: THREE.Material, w: number, h: number, d: number, ox: number, y: number, oz: number) =>
        B.add(m, box(w, h, d, c.x + lx * ox + fx * oz, y, c.z + lz * ox + fz * oz, yaw));
      const { w, h, d, t, doorW } = SHED,
        fo = face * (d / 2 - t / 2),
        y1 = y0 + h,
        doorTop = top + 0.35;
      piece(mat.timber, w, h, t, 0, y0, -fo); // back
      for (const sd of [1, -1]) piece(mat.timber, t, h, d, sd * (w / 2 - t / 2), y0, 0); // sides
      piece(mat.timber, w, t, d, 0, y1 - t, 0);
      piece(mat.timber, w, t, d, 0, y0, 0); // roof, floor
      piece(mat.timber, w, y1 - doorTop, t, 0, doorTop, fo); // over the doorway
      for (const sd of [1, -1]) piece(mat.timber, (w - doorW) / 2, doorTop - y0, t, (sd * (w + doorW)) / 4, y0, fo); // either side of it
      piece(dark, w - 2 * t - 0.05, h - 2 * t - 0.05, d - 2 * t - 0.4, 0, y0 + t + 0.02, -face * 0.15); // the dark inside
      piece(mat.timberDark, w + 3.4, 0.22, 0.3, 0, doorTop + 0.12, face * (d / 2 + 0.32)); // the doors' rail
      B.add(mat.white, box(w + 0.8, 0.7, d + 0.8, c.x, y1, c.z, yaw));
      B.add(mat.timberDark, cyl(0.5, 0.5, Math.max(0.1, y0), c.x, 0, c.z, 7));
    }
    // The village pond: a sheet of ice with a snow rim.
    {
      const ice = new THREE.CircleGeometry(1, 44).rotateX(-Math.PI / 2);
      ice.scale(POND.ax, 1, POND.az);
      B.add(mat.pond, put(ice, POND.x, 0.05, POND.z));
      const rim = new THREE.TorusGeometry(1, 0.02, 5, 44).rotateX(Math.PI / 2);
      rim.scale(POND.ax, 28, POND.az);
      B.add(mat.snow, put(rim, POND.x, 0.1, POND.z));
    }
    // The Ice Tomb: the shattered block the Yeti broke out of, beside the Gully.
    {
      const f = L.GIANT_FLAMINGO;
      for (const [dx, dz, w, h, d, tilt, yaw] of [
        [-7, 0, 9, 15, 8, 0.22, 0.3],
        [8, 2, 8, 12, 9, -0.3, -0.4],
        [1, -9, 6, 5, 7, 1.1, 1.2],
      ] as const) {
        const g = new THREE.BoxGeometry(w, h, d);
        g.translate(0, h / 2, 0);
        g.rotateZ(tilt);
        B.add(mat.iceDeep, put(g, f.x + dx, -0.4, f.z + dz, yaw));
      }
    }
    // Pines: stand-in trees (trunk, three snow-capped tiers), in loose forest patches. Never on a road, the pond,
    // the Horn or the Yeti's line; none where they would hide him from the start straight.
    {
      const parts: THREE.BufferGeometry[] = [],
        cols: number[] = [];
      const add = (g: THREE.BufferGeometry, c: number) => {
        const n = g.index ? g.toNonIndexed() : g;
        parts.push(n);
        const col = new THREE.Color(c);
        for (let i = 0; i < n.getAttribute('position').count; i++) cols.push(col.r, col.g, col.b);
      };
      add(new THREE.CylinderGeometry(0.09, 0.12, 0.3, 5).translate(0, 0.15, 0), PAL.timberDark);
      for (const [y, r, hh] of [
        [0.22, 0.36, 0.38],
        [0.46, 0.28, 0.32],
        [0.68, 0.19, 0.32],
      ] as const) {
        add(new THREE.ConeGeometry(r, hh, 7).translate(0, y + hh / 2, 0), PAL.pine);
        add(new THREE.ConeGeometry(r * 0.72, hh * 0.62, 7).translate(0, y + hh * 0.38 + hh * 0.31 + 0.02, 0), 0xf4f8fd);
      }
      const pos: number[] = [];
      for (const g of parts) {
        pos.push(...(g.getAttribute('position').array as Float32Array));
        g.dispose();
      }
      const pine = new THREE.BufferGeometry();
      pine.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      pine.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      pine.computeVertexNormals();
      disposables.push(pine);
      const pineMat = std(0xffffff, { roughness: 0.9, vertexColors: true, flatShading: true });
      const tall = props.get('pine-tall'),
        short = props.get('pine-short'),
        R = mulberry32(909),
        b = roadIndex.bounds(),
        trees: Spot[] = [],
        small: Spot[] = [];
      const patch = (x: number, z: number) =>
        Math.sin(x * 0.013 + 1.7) * Math.cos(z * 0.011 + 0.4) + 0.6 * Math.sin((x + z) * 0.021);
      const want = tall ? (mobile ? 55 : 95) : mobile ? 90 : 170;
      for (let i = 0; i < 4000 && trees.length < want; i++) {
        const x = b.x0 - 140 + R() * (b.x1 - b.x0 + 280),
          z = b.z0 - 140 + R() * (b.z1 - b.z0 + 280);
        if (patch(x, z) < 0.1 || !free(x, z, 9)) continue;
        if (Math.abs(x) < 34 && z > 140 && z < 300) continue;
        if (short && R() < 0.38) {
          const hs = 4.5 + R() * 3;
          small.push({ x, y: roadIndex.ground(x, z) - 0.1, z, yaw: R() * 6.28, k: hs / short.size.y });
          continue;
        }
        const h = 8 + R() * 6;
        trees.push({ x, y: roadIndex.ground(x, z) - 0.1, z, yaw: R() * 6.28, k: tall ? h / tall.size.y : h });
      }
      // a dense belt behind the Gate Spot: a dark backdrop for a white giant seen from the start straight
      for (let i = 0; i < (mobile ? 14 : 22); i++) {
        const x = -150 + R() * 300,
          z = 292 + R() * 70;
        if (!free(x, z, 7)) continue;
        const h = 10 + R() * 8;
        trees.push({ x, y: -0.1, z, yaw: R() * 6.28, k: tall ? h / tall.size.y : h });
      }
      // (the LOFI billboards' clearing: dropped after the draw, so every other pine keeps its place)
      const keep = (s: Spot) => !inBillboardClearing(s.x, s.z, 7);
      if (tall) instanced('pine-tall', tall.geo, tall.mat, trees.filter(keep), PINE_FAR * 0.75, 4);
      else instanced('pines', pine, pineMat, trees.filter(keep), PINE_FAR);
      if (short) instanced('pine-short', short.geo, short.mat, small.filter(keep), PINE_FAR * 0.6, 4);
    }
    // Snow mounds and snow-capped boulders scattered over the open ground.
    {
      const b = roadIndex.bounds(),
        R = mulberry32(4242);
      const moundGeo = new THREE.IcosahedronGeometry(1, 0),
        rockGeo = new THREE.DodecahedronGeometry(1, 0); // polyhedra are already non-indexed
      for (const [g, amp] of [
        [moundGeo, 0.12],
        [rockGeo, 0.22],
      ] as const) {
        const p = g.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i),
            y = p.getY(i),
            z = p.getZ(i),
            n = 1 + amp * Math.sin(x * 3.1 + z * 2.3) * Math.cos(y * 2.7 + x);
          p.setXYZ(i, x * n, Math.max(-0.2, y) * n, z * n);
        }
        g.computeVertexNormals();
        disposables.push(g);
      }
      const moundMat = std(0xffffff, { roughness: 0.95 }),
        rockMat = antiTile(std(0xffffff, { roughness: 0.9, flatShading: true }), {
          snow: 0.35,
          low: [1, 1, 1],
          high: [1, 1, 1],
        });
      const mounds: Spot[] = [],
        rocks: Spot[] = [];
      for (let i = 0; i < (mobile ? 140 : 280); i++) {
        const x = b.x0 - 180 + R() * (b.x1 - b.x0 + 360),
          z = b.z0 - 180 + R() * (b.z1 - b.z0 + 360);
        if (!free(x, z, 6)) continue;
        const s = 1.5 + R() * 3.5;
        mounds.push({
          x,
          y: -s * 0.08,
          z,
          yaw: R() * 6,
          k: s,
          sy: s * (0.22 + R() * 0.16),
          c: new THREE.Color().setHSL(0.6, 0.3, 0.93 + R() * 0.05),
        });
      }
      for (let i = 0; i < (mobile ? 110 : 220); i++) {
        const x = b.x0 - 220 + R() * (b.x1 - b.x0 + 440),
          z = b.z0 - 220 + R() * (b.z1 - b.z0 + 440);
        if (!free(x, z, 8)) continue;
        const s = 0.6 + R() ** 2 * 3.2;
        rocks.push({
          x,
          y: -s * 0.15,
          z,
          yaw: R() * 6,
          k: s,
          sy: s * (0.5 + R() * 0.4),
          c: new THREE.Color().setHSL(0.6, 0.05 + R() * 0.05, 0.42 + R() * 0.14),
        });
      }
      // (nothing in the LOFI billboards' clearing; dropped after the draw, so the rest keep their places)
      const keepM = (s: Spot) => !inBillboardClearing(s.x, s.z, s.k);
      instanced('mounds', moundGeo, moundMat, mounds.filter(keepM), MOUND_FAR);
      const ba = props.get('snow-boulder-a'),
        bb = props.get('snow-boulder-b');
      if (ba && bb) {
        const fit = (list: Spot[], w: number) =>
          list.map((r) => ({ x: r.x, y: -0.12 * r.k, z: r.z, yaw: r.yaw, k: (r.k * 2) / w }));
        // every other stand-in spot gets one; the rest stay empty (they are three times the stand-in's triangles)
        instanced(
          'snow-boulder-a',
          ba.geo,
          ba.mat,
          fit(rocks.filter((_, i) => i % 4 === 0).filter(keepM), ba.size.x),
          ROCK_FAR * 0.7,
          3,
        );
        instanced(
          'snow-boulder-b',
          bb.geo,
          bb.mat,
          fit(rocks.filter((_, i) => i % 4 === 2).filter(keepM), bb.size.x),
          ROCK_FAR * 0.7,
          3,
        );
      } else instanced('boulders', rockGeo, rockMat, rocks.filter(keepM), ROCK_FAR);
    }
  }
  // something to fill the void"): low snow hills, pine woods in drifts, a giant snowman on the pond's shore, a
  // gondola line up the west side. The balloons and the gondola's cabins move (below, with the hazards).
  const paintMat = std(0xffffff, { vertexColors: true, roughness: 0.85 });
  const gondolaLine = (() => {
    // the cable's supports: where it leaves the valley station, over each pylon, into the top station
    const pts = GONDOLA.supports.map(([x, z, g, h]) => new THREE.Vector3(x, g + h, z)),
      len = [0];
    for (let i = 1; i < pts.length; i++)
      len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    const L0 = len[len.length - 1],
      yaw = Math.atan2(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].z - pts[0].z);
    /** The cable at `d` metres along the line: it sags a little between supports. */
    const at = (d: number, out: THREE.Vector3) => {
      let i = 1;
      while (i < pts.length - 1 && len[i] < d) i++;
      const f = Math.min(1, Math.max(0, (d - len[i - 1]) / (len[i] - len[i - 1])));
      return out
        .lerpVectors(pts[i - 1], pts[i], f)
        .setY(pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f - 1.8 * 4 * f * (1 - f));
    };
    return { pts, len, L0, yaw, at, side: new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)) };
  })();
  {
    for (let i = 0; i < HILLS.length; i++) {
      const [cx, cz, r, h] = HILLS[i];
      B.add(mat.snow, hillGeometry(cx, cz, r, h, 90 + i));
    }
    const P = painted(),
      G = GONDOLA,
      gl = gondolaLine,
      first = G.supports[0],
      last = G.supports[G.supports.length - 1];
    snowman(P, SNOWMAN.x, hillY(SNOWMAN.x, SNOWMAN.z) - 0.3, SNOWMAN.z, Math.PI / 2, SNOWMAN.h);
    // the gondola: valley station, pylons, the crag and the top station on it, and both cables
    liftStation(P, first[0], first[2], first[1], gl.yaw, first[3], G.half);
    liftStation(P, last[0], last[2], last[1], gl.yaw + Math.PI, last[3], G.half);
    B.add(mat.granite, cyl(15, 11, last[2] + 0.4, last[0], -0.3, last[1], 11));
    B.add(mat.white, cyl(11.6, 11.2, 0.5, last[0], last[2] - 0.05, last[1], 11));
    for (const [x, z, g, h] of G.supports.slice(1, -1))
      pylon(P, x, g + hillY(x, z) - 0.2, z, gl.yaw, h - hillY(x, z) + 0.75, G.half);
    {
      const a = new THREE.Vector3(),
        b = new THREE.Vector3(),
        q = new THREE.Quaternion(),
        Yv = new THREE.Vector3(0, 1, 0);
      for (const s of [1, -1])
        for (let d = 0; d < gl.L0 - 0.01; d += gl.L0 / 40) {
          gl.at(d, a).addScaledVector(gl.side, s * G.half);
          gl.at(Math.min(gl.L0, d + gl.L0 / 40), b).addScaledVector(gl.side, s * G.half);
          const dir = new THREE.Vector3().subVectors(b, a),
            l = dir.length();
          paint(
            P,
            new THREE.CylinderGeometry(0.07, 0.07, l, 4, 1, true),
            0x2b2f36,
            new THREE.Matrix4().compose(
              a.clone().add(b).multiplyScalar(0.5),
              q.setFromUnitVectors(Yv, dir.normalize()),
              new THREE.Vector3(1, 1, 1),
            ),
          );
        }
    }
    const still = new THREE.Mesh(paintedGeometry(P), paintMat);
    still.name = 'valley';
    still.matrixAutoUpdate = false;
    still.updateMatrix();
    group.add(still);
    // Pine woods: far pines in drifts over the valley floor and its hills. They keep 30 m back from every road (and
    // so from the chalets and lamps along it), off the pond's shore, well clear of the Yeti's walk and of the Ski
    // Jump's run-out, and away from the snowman and the lift.
    const R = mulberry32(2718),
      far = farPineGeometry();
    const walk: number[] = [];
    for (let d = 0; d <= L.YETI_WALK_LENGTH; d += 6) {
      const q = L.yetiPathAt(d);
      walk.push(q.x, q.z);
    }
    const nearWalk = (x: number, z: number, r: number) => {
      for (let i = 0; i < walk.length; i += 2) if (Math.hypot(walk[i] - x, walk[i + 1] - z) < r) return true;
      return false;
    };
    const drift = (x: number, z: number) =>
      Math.sin(x * 0.017 + 0.9) * Math.cos(z * 0.019 + 2.2) +
      0.55 * Math.sin((x - z) * 0.031 + 0.4) +
      0.3 * Math.sin(x * 0.07) * Math.sin(z * 0.063);
    const woods: Spot[] = [];
    for (let i = 0; i < 14000 && woods.length < (mobile ? 520 : 1050); i++) {
      const x = -588 + R() * 566,
        z = -318 + R() * 508;
      if (
        drift(x, z) < -0.12 ||
        roadIndex.onRoad(x, z, 999, 30) ||
        !free(x, z, 8) ||
        inPond(x, z, 16) ||
        nearWalk(x, z, 34)
      )
        continue;
      if (z > 118 && x < -262) continue;
      if (
        Math.hypot(x - SNOWMAN.x, z - SNOWMAN.z) < 20 ||
        G.supports.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < (sz === last[1] ? 26 : 13))
      )
        continue;
      const h = 8 + R() * R() * 11;
      woods.push({ x, y: hillY(x, z) - 0.25, z, yaw: R() * 6.28, k: h * (0.5 + R() * 0.12), sy: h });
    }
    instanced('woods', far, paintMat, woods, PINE_FAR * 1.15, 3);
  }
  // ---- The Horn beside the Magic Carpet, and a ring of snowy peaks round the resort (one draw call).
  {
    const b = roadIndex.bounds(),
      cx = (b.x0 + b.x1) / 2,
      cz = (b.z0 + b.z1) / 2,
      R = mulberry32(77);
    const road: number[] = [];
    for (let u = 0; u < LEN; u += 20) {
      const p = MAIN.pointAt(u, 0);
      road.push(p.x, p.z);
    }
    const clear = (x: number, z: number, r: number) => {
      for (let i = 0; i < road.length; i += 2) if (Math.hypot(road[i] - x, road[i + 1] - z) < r) return false;
      return true;
    };
    const parts: THREE.BufferGeometry[] = [];
    // Mesh resolution (segments round, rings up): the Horn is seen close; the ring is far.
    // (performance pass 2026-11-24: the far ring 30x12, was 40x16; the Horn's shoulders keep the finer mesh)
    const RES: Record<'horn' | 'shoulder' | 'ring' | 'hill', [number, number]> = {
      horn: mobile ? [40, 16] : [64, 26],
      shoulder: mobile ? [28, 11] : [40, 16],
      ring: mobile ? [22, 9] : [30, 12],
      hill: mobile ? [22, 9] : [30, 12],
    };
    // The Horn (a sharp horn on its aretes) and its two shoulders (a jagged crest, a cluster of spires): try
    // seeds until no vertex comes within 8 m of a road.
    HORN.forEach(([hx, hz, r, h], j) => {
      const kind: PeakKind = j === 0 ? 'horn' : j === 1 ? 'massif' : 'spires',
        [seg, rings] = j === 0 ? RES.horn : RES.shoulder;
      for (let seed = 1; seed < 400; seed++) {
        const g = alpineGeometry(hx, hz, r, h, seed * 13 + j, { kind, seg, rings }),
          p = g.getAttribute('position');
        let ok = true;
        for (let i = 0; i < p.count && ok; i += 3) if (roadIndex.onRoad(p.getX(i), p.getZ(i), 999, 8)) ok = false;
        if (ok) {
          parts.push(g);
          break;
        }
        g.dispose();
      }
    });
    // far ring of big peaks: every kind, mostly horns and long massifs
    const pick = (v: number): PeakKind => (v < 0.3 ? 'horn' : v < 0.7 ? 'massif' : v < 0.9 ? 'dome' : 'spires');
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + R() * 0.12,
        rr = 860 + R() * 240,
        x = cx + Math.cos(a) * rr,
        z = cz + Math.sin(a) * rr;
      const radius = 95 + R() * 85,
        height = 170 + R() * 170,
        kind = pick(R());
      if (!clear(x, z, radius * 1.6 + 80)) continue;
      // no peak straight behind the Gate Spot: seen from the start straight, the white Yeti stands against the sky
      if (z > 300 && Math.abs(Math.atan2(x, z + 100)) < 0.26) continue;
      parts.push(
        alpineGeometry(x, z, radius, height * (kind === 'massif' ? 0.9 : 1), 1000 + i, {
          kind,
          seg: RES.ring[0],
          rings: RES.ring[1],
        }),
      );
    }
    // nearer foothills: rounded domes and low ridges
    for (let i = 0; i < 12; i++) {
      const a = R() * Math.PI * 2,
        rr = 640 + R() * 150,
        x = cx + Math.cos(a) * rr,
        z = cz + Math.sin(a) * rr;
      const radius = 36 + R() * 34,
        height = 55 + R() * 70,
        kind: PeakKind = R() < 0.5 ? 'dome' : 'massif';
      if (!clear(x, z, radius * 1.7 + 70)) continue;
      if (z > 300 && Math.abs(Math.atan2(x, z + 100)) < 0.3) continue;
      parts.push(alpineGeometry(x, z, radius, height, 2000 + i, { kind, seg: RES.hill[0], rings: RES.hill[1] }));
    }
    const pos: number[] = [];
    for (const g of parts) {
      pos.push(...(g.getAttribute('position').array as Float32Array));
      g.dispose();
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    mg.computeVertexNormals();
    const peakMat = antiTile(dress(std(0xb8c0cc, { roughness: 0.95 }), S.rock, 1.4), {
      macro: 220,
      low: [0.74, 0.78, 0.86],
      high: [1.12, 1.1, 1.06],
      snow: 0.4,
      snowLine: [120, 260],
    });
    const peaks = new THREE.Mesh(boxUV(mg, 26), peakMat);
    peaks.name = 'peaks';
    peaks.matrixAutoUpdate = false;
    peaks.updateMatrix();
    group.add(peaks);
  }
  B.build(group);

  // ----------------------------------------------------------- water (the only turquoise): the Meltwater Run
  const waterTex = canvasTex(128, 128, (c) => {
    c.fillStyle = '#2fd9cf';
    c.fillRect(0, 0, 128, 128);
    const r = mulberry32(77);
    for (let i = 0; i < 70; i++) {
      c.strokeStyle = 'rgba(255,255,255,' + (0.08 + r() * 0.18) + ')';
      c.lineWidth = 1 + r() * 2;
      const y = r() * 128;
      c.beginPath();
      c.moveTo(0, y);
      c.bezierCurveTo(40, y + r() * 10 - 5, 90, y + r() * 10 - 5, 128, y);
      c.stroke();
    }
  });
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: waterTex,
    transparent: true,
    opacity: 0.62,
    roughness: 0.12,
    metalness: 0,
    emissive: new THREE.Color(PAL.water),
    emissiveIntensity: 0.18,
    depthWrite: false,
  });
  disposables.push(waterMat, waterTex);
  const water = new THREE.Group();
  group.add(water);
  // snow down to the end of the merge wall, and past the wall's nose the water spreads across it on a long diagonal
  // instead of a square edge. The water starts below the Corkscrew's bottom chute ("push water back").
  const MERGE_SPREAD = 16;
  const flumeWaterL = (u: number) => {
    const full = Math.min(half(u) + 0.4, railMax(u));
    if (u < L.MERGE_WALL_START || u >= L.MERGE_WALL_END + MERGE_SPREAD) return full;
    return (
      L.MERGE_WALL_LATERAL +
      (full - L.MERGE_WALL_LATERAL) * smoothstep(L.MERGE_WALL_END - 1, L.MERGE_WALL_END + MERGE_SPREAD, u)
    );
  };
  const flumeWater = new THREE.Mesh(
    strip(MAIN, L.WATER_U0, M.lip - 1, flumeWaterL, (u) => -half(u) - 0.4, E, { step: 1, vScale: 6, lift: 0.12 }),
    waterMat,
  );
  water.add(flumeWater);
  // A fringe of foam along the edge where the water spreads across the Ski Jump's lane past the wall's nose, so the
  {
    const fringeTex = canvasTex(64, 256, (c) => {
      // across (x): clear on the snow side, a bright foam line at the water's edge, fading out into the water
      const g = c.createLinearGradient(0, 0, 64, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.55, 'rgba(240,252,255,.55)');
      g.addColorStop(0.78, 'rgba(255,255,255,.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 256);
      const r = mulberry32(4411);
      c.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 90; i++) {
        c.fillStyle = 'rgba(0,0,0,' + (0.25 + r() * 0.5) + ')';
        c.beginPath();
        c.ellipse(20 + r() * 44, r() * 256, 2 + r() * 5, 3 + r() * 9, 0, 0, 6.29);
        c.fill();
      }
    });
    fringeTex.wrapS = THREE.ClampToEdgeWrapping;
    const fringeMat = new THREE.MeshBasicMaterial({
      map: fringeTex,
      transparent: true,
      depthWrite: false,
      color: 0xeefbff,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    disposables.push(fringeTex, fringeMat);
    const a = L.MERGE_WALL_END - 1.5,
      b = L.MERGE_WALL_END + MERGE_SPREAD + 4;
    // (it fades in at the nose and out where the water has covered the lane)
    const fade = (u: number) => smoothstep(a, a + 2, u) * (1 - smoothstep(b - 6, b, u));
    const fringe = new THREE.Mesh(
      strip(
        MAIN,
        a,
        b,
        (u) => flumeWaterL(u) + 0.35 * fade(u),
        (u) => flumeWaterL(u) - 1.4 * fade(u),
        E,
        { step: 0.5, vScale: 8, lift: 0.14 },
      ),
      fringeMat,
    );
    fringe.renderOrder = 2;
    fringe.name = 'merge-foam';
    water.add(fringe);
  }

  // ----------------------------------------------------------- hazards (moving) and their warnings
  const dyn = new THREE.Group();
  group.add(dyn);
  const UP = new THREE.Vector3(0, 1, 0);
  // a soft ring of thrown snow: where an icicle lands, under the Yeti's feet
  const foam = foamTexture();
  const foamMat = new THREE.MeshBasicMaterial({
    map: foam,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });
  disposables.push(foam, foamMat);
  const foamGeo = new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2);
  const ballProp = props.get('giant-snowball'),
    sledProp = props.get('bobsled');
  const tubeGeo = ballProp
    ? ballProp.geo.clone().translate(0, -ballProp.size.y / 2, 0)
    : (() => {
        const g = new THREE.IcosahedronGeometry(1, 2),
          p = g.getAttribute('position'); // already non-indexed
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i),
            y = p.getY(i),
            z = p.getZ(i),
            n = 1 + 0.07 * Math.sin(x * 5.1 + z * 3.3) * Math.cos(y * 4.7 + x * 2);
          p.setXYZ(i, x * n, y * n, z * n);
        }
        g.computeVertexNormals();
        return g;
      })();
  const tubeMat = ballProp?.mat ?? std(0xf5f9fe, { roughness: 0.9, flatShading: true }),
    tubeK = ballProp ? (2 * L.TUBE_RADIUS) / ballProp.size.y : L.TUBE_RADIUS;
  const tubes = L.TUBES.map(() => {
    const m = new THREE.Mesh(tubeGeo, tubeMat);
    m.scale.setScalar(tubeK);
    dyn.add(m);
    return m;
  });
  // Three bobsleds take turns down the Corkscrew (each rides up out of the top chute and dives into the bottom one).
  const sledStand = sledProp ? null : new THREE.SphereGeometry(1, 16, 10);
  if (sledStand) disposables.push(sledStand);
  const rafts = L.RAFTS.map((r) => {
    const m = sledProp ? new THREE.Mesh(sledProp.geo, sledProp.mat) : new THREE.Mesh(sledStand!, mat.red);
    if (sledProp) m.scale.setScalar((1.95 * L.RAFT_RADIUS) / sledProp.size.x);
    else m.scale.set(1.9, 0.6, 0.85);
    dyn.add(m);
    return { r, m };
  });
  const groomerProp = props.get('snow-groomer');
  const groomer = (() => {
    if (groomerProp) {
      const m = new THREE.Mesh(groomerProp.geo, groomerProp.mat),
        long = Math.max(groomerProp.size.x, groomerProp.size.z);
      m.scale.setScalar(L.GROOMER.length / long);
      m.name = 'snow-groomer';
      // (the model's length runs along its local x or z: turn it so that axis lies along its heading)
      const g = new THREE.Group();
      g.add(m);
      m.rotation.y = groomerProp.size.x > groomerProp.size.z ? GROOMER_TURN_X : GROOMER_TURN_Z;
      dyn.add(g);
      return g;
    }
    const g = new THREE.Group(),
      b = new THREE.Mesh(new THREE.BoxGeometry(L.GROOMER.width, 2.6, L.GROOMER.length), mat.red);
    b.position.y = 1.3;
    g.add(b);
    dyn.add(g);
    return g;
  })();
  // The chutes' sliding doors: two red-and-white halves per chute, flat on the road over the slot; they slide apart
  // as a sled comes up out of the top one or goes down into the bottom one (L.raftDoorOpen), then close behind it.
  const doorTex = canvasTex(64, 256, (c) => {
    c.fillStyle = '#f3f6fa';
    c.fillRect(0, 0, 64, 256);
    c.fillStyle = '#c8402f';
    for (let y = -64; y < 256; y += 48) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(64, y + 40);
      c.lineTo(64, y + 64);
      c.lineTo(0, y + 24);
      c.closePath();
      c.fill();
    }
    c.fillStyle = '#5b3a1f';
    c.fillRect(0, 0, 6, 256);
    c.fillRect(58, 0, 6, 256);
  });
  const doorMat = new THREE.MeshStandardMaterial({
    map: doorTex,
    roughness: 0.55,
    metalness: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    side: THREE.DoubleSide,
  });
  disposables.push(doorTex, doorMat);
  const doors = chutes.flatMap((c) =>
    ([1, -1] as const).map((sd) => {
      const n = Math.ceil((c.u1 - c.u0) / 0.5),
        pos = new Float32Array((n + 1) * 2 * 3),
        uv: number[] = [],
        idx: number[] = [];
      for (let i = 0; i <= n; i++) {
        uv.push(0, (i / n) * 4, 1, (i / n) * 4);
        if (i < n) {
          const a = i * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, doorMat);
      m.name = 'chute-door';
      m.frustumCulled = false;
      dyn.add(m);
      return { c, sd, n, g, m, last: -1 };
    }),
  );
  /** Slide chute doors to how open they are at `tick` (re-laid along the road's curve only when that changes). */
  const placeDoors = (tick: number) => {
    for (const d of doors) {
      const open = L.raftDoorOpen(tick, d.c.which);
      if (Math.abs(open - d.last) < 1e-4) continue;
      d.last = open;
      const p = d.g.getAttribute('position') as THREE.BufferAttribute,
        shift = d.sd * CHUTE_HW * 1.08 * open;
      for (let i = 0; i <= d.n; i++) {
        const u = d.c.u0 - 0.15 + ((d.c.u1 - d.c.u0 + 0.3) * i) / d.n,
          y = E(u) + 0.1;
        const a = MAIN.pointAt(u, d.c.lat + shift),
          b = MAIN.pointAt(u, d.c.lat + d.sd * (CHUTE_HW + 0.12) + shift);
        p.setXYZ(i * 2, a.x, y, a.z);
        p.setXYZ(i * 2 + 1, b.x, y, b.z);
      }
      p.needsUpdate = true;
      d.g.computeVertexNormals();
    }
  };
  placeDoors(0);
  // The sheen (the sim's Ghost Wave): a glassy sheet of meltwater sweeping the lake ice. Glassy blue = slippery.
  const waveMat = new THREE.MeshStandardMaterial({
    color: PAL.ice,
    transparent: true,
    opacity: 0.72,
    emissive: new THREE.Color(PAL.iceDeep),
    emissiveIntensity: 0.35,
    roughness: 0.04,
    depthWrite: false,
  });
  disposables.push(waveMat);
  const wave = new THREE.Mesh(new THREE.PlaneGeometry(2 * L.HALF_POOL + 2, L.WAVE_THICKNESS), waveMat);
  wave.rotation.x = -Math.PI / 2;
  const waveHolder = new THREE.Group();
  waveHolder.add(wave);
  dyn.add(waveHolder);
  const crest = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2 * L.HALF_POOL + 2, 8), waveMat);
  crest.rotation.z = Math.PI / 2;
  waveHolder.add(crest);
  // Falling icicles (the sim's geysers). Five big icicles hang from each arch, one over each of the sim's slots;
  // 2026-11-21): it falls, spears into the road and stands there (solid) until it shatters, then a new one grows
  // in its place. All thirty are one instanced draw, the broken ice round a fallen one's foot another.
  const glass = iceGlass(props.env);
  disposables.push(glass);
  const ICE_LEN = 5.4,
    iceGeo = icicleGeometry(ICE_LEN, 0.86, 11),
    shardGeo = shardGeometry(1.5, 5);
  const SLOTS = L.GEYSER_SLOTS,
    NS = SLOTS.length;
  const iceIM = new THREE.InstancedMesh(iceGeo, glass, L.GEYSERS.length * NS);
  iceIM.name = 'icicles';
  iceIM.renderOrder = 2;
  const shardIM = new THREE.InstancedMesh(shardGeo, glass, L.GEYSERS.length);
  shardIM.name = 'icicle-shards';
  shardIM.renderOrder = 2;
  /** The Yeti's shadow on the snow (where a foot is about to land, or swinging over the road). */
  const YETI_SHADOW = 0x1d2229;
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0b1f3a,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  disposables.push(shadowMat);
  const icicles = L.GEYSERS.map((g, i) => {
    const R = mulberry32(300 + i * 17),
      y = E(g.u),
      yaw = yawX(g.u);
    const slots = SLOTS.map((lat) => {
      const p = at(g.u, lat),
        k = 0.84 + R() * 0.3,
        ky = k * (0.9 + R() * 0.28);
      // the root sits just inside the arch's underside; standing in the road its tip is half a metre in the snow
      return {
        x: p.x,
        z: p.z,
        k,
        ky,
        turn: R() * 6.28,
        hang: y - 0.3 + archUnder(ARCH.R, ARCH.t, lat) + 0.1,
        stand: y + ICE_LEN * ky - 0.5,
      };
    });
    // a puff of snow where one lands
    const puff = new THREE.Mesh(foamGeo, foamMat.clone());
    puff.visible = false;
    puff.renderOrder = 3;
    disposables.push(puff.material as THREE.Material);
    dyn.add(puff);
    return { g, slots, y, yaw, puff, turn: i * 1.1 };
  });
  {
    // what hangs between the big icicles on every arch: a fringe of pale drips, and a few small blue icicles
    // (two meshes, one for each kind of ice)
    const hang = (kind: 'drips' | 'blue') =>
      L.GEYSERS.map((g, i) => {
        const f = archFringe(ARCH.R, ARCH.t, SLOTS, 1.15, 40 + i, kind, 1.2),
          c = at(g.u, 0),
          m = new THREE.Matrix4().makeRotationY(yawX(g.u)).setPosition(c.x, E(g.u) - 0.3, c.z),
          v = new THREE.Vector3();
        for (let k = 0; k < f.pos.length; k += 3) {
          v.set(f.pos[k], f.pos[k + 1], f.pos[k + 2]).applyMatrix4(m);
          f.pos[k] = v.x;
          f.pos[k + 1] = v.y;
          f.pos[k + 2] = v.z;
        }
        return f;
      });
    const fringe = new THREE.Mesh(fringeGeometry(hang('drips')), glass);
    fringe.name = 'icicle-fringe';
    fringe.renderOrder = 2;
    fringe.matrixAutoUpdate = false;
    dyn.add(fringe);
    const blueGlass = iceGlass(props.env, true);
    disposables.push(blueGlass);
    const blue = new THREE.Mesh(fringeGeometry(hang('blue')), blueGlass);
    blue.name = 'icicle-blue';
    blue.renderOrder = 2;
    blue.matrixAutoUpdate = false;
    dyn.add(blue);
  }
  const iceM = new THREE.Matrix4(),
    iceP = new THREE.Vector3(),
    iceS = new THREE.Vector3(),
    iceQ = new THREE.Quaternion(),
    ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  /** Place every icicle for sim tick `tick` (fractional). */
  const placeIcicles = (tick: number) => {
    const P = L.GEYSER_PERIOD_TICKS,
      FALL = L.GEYSER_FALL_TICKS,
      ON = L.GEYSER_ON_TICKS,
      BREAK = 10;
    icicles.forEach((ic, i) => {
      const tt = (((tick + ic.g.phase) % P) + P) % P,
        drop = L.geyserSlot(ic.g, tick);
      let shard = 0,
        puffK = -1;
      ic.slots.forEach((sl, j) => {
        let y = sl.hang,
          sx = sl.k,
          sy = sl.ky;
        if (j === drop) {
          if (tt < FALL) {
            const f = tt / FALL;
            y = sl.hang + (sl.stand - sl.hang) * f * f;
          } else if (tt < FALL + ON) {
            const k = tt - FALL,
              brk = Math.max(0, (k - (ON - BREAK)) / BREAK);
            // standing in the road; it shudders as it lands, then cracks and collapses
            y = sl.stand - brk * sl.ky * ICE_LEN * 0.8 + (k < 8 ? Math.sin(k * 2.4) * 0.05 * (1 - k / 8) : 0);
            sy = sl.ky * (1 - 0.8 * brk);
            sx = sl.k * (1 + 0.35 * brk);
            shard = k < 5 ? k / 5 : 1 + brk * 0.9;
            puffK = k / 22;
          } else {
            // a new one grows where it hung
            const grow = Math.min(1, (tt - FALL - ON) / (P - FALL - ON - 12)),
              e = grow * grow * (3 - 2 * grow);
            sx = sl.k * (0.25 + 0.75 * e);
            sy = sl.ky * (0.06 + 0.94 * e);
          }
        }
        iceM.compose(iceP.set(sl.x, y, sl.z), iceQ.setFromAxisAngle(UP, sl.turn), iceS.set(sx, sy, sx));
        iceIM.setMatrixAt(i * NS + j, iceM);
      });
      const sl = ic.slots[drop];
      if (shard > 0) {
        iceM.compose(
          iceP.set(sl.x, ic.y, sl.z),
          iceQ.setFromAxisAngle(UP, ic.turn + drop),
          iceS.set(shard, Math.min(1, shard), shard),
        );
        shardIM.setMatrixAt(i, iceM);
      } else shardIM.setMatrixAt(i, ZERO);
      ic.puff.visible = puffK >= 0 && puffK < 1;
      if (ic.puff.visible) {
        ic.puff.position.set(sl.x, ic.y + 0.25, sl.z);
        ic.puff.scale.setScalar(0.7 + 1.5 * puffK);
        (ic.puff.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - puffK);
      }
    });
    iceIM.instanceMatrix.needsUpdate = true;
    shardIM.instanceMatrix.needsUpdate = true;
  };
  placeIcicles(0);
  // (they only ever move down from where they hang: one bounding sphere, taken while they all hang, covers them)
  iceIM.computeBoundingSphere();
  iceIM.boundingSphere!.radius += 14;
  shardIM.boundingSphere = iceIM.boundingSphere!.clone();
  dyn.add(iceIM, shardIM);
  // (the fort is in view from half the lap: its icicles are only drawn from within 380 m, where they are more than a few pixels)
  for (const o of [iceIM, shardIM, dyn.getObjectByName('icicle-fringe')!, dyn.getObjectByName('icicle-blue')!])
    farList.push({ o, c: iceIM.boundingSphere!.center.clone(), far: 380 });
  // ----------------------------------------------------------- the Yeti (the rigged model, or a blocky stand-in without it)
  // His body follows the sim's yetiPose; each foot stays planted on its sim footstep and swings to the next,
  // so what lands on the road is exactly the hazard. Footprints mark every step of his walk.
  // He runs on his own clock (the race keeps it: see the sim's layout). He lies asleep under a snow drift at the
  // Gate Spot and gets up out of it during the countdown (his clock run back from GO), sets off with the karts,
  // stomps in across Chalet Row, walks round the pond, waits beside the bend for the leader, stomps back out
  // across it, and dances at the Gate Spot for the rest of the race.
  const YH = L.YETI.height,
    SWING = 2 * L.YETI.stepTicks - L.YETI.plantTicks;
  const furM = std(PAL.fur, { roughness: 0.9 }),
    skinM = std(PAL.skin, { roughness: 0.8 });
  const ybox = (m: THREE.Material, w: number, h: number, d: number) =>
    new THREE.Mesh(new THREE.BoxGeometry(w * YH, h * YH, d * YH), m);
  const yeti = new THREE.Group();
  yeti.name = 'yeti-stand-in';
  dyn.add(yeti);
  {
    const torso = ybox(furM, 0.38, 0.36, 0.24);
    torso.position.y = 0.62 * YH;
    const head = ybox(furM, 0.24, 0.2, 0.22);
    head.position.y = 0.9 * YH;
    const face = ybox(skinM, 0.16, 0.11, 0.03);
    face.position.set(0, 0.89 * YH, 0.115 * YH);
    yeti.add(torso, head, face);
  }
  const yetiArms = [1, -1].map((sd) => {
    const g = new THREE.Group();
    g.position.set(sd * 0.25 * YH, 0.78 * YH, 0);
    const a = ybox(furM, 0.11, 0.4, 0.12);
    a.position.y = -0.2 * YH;
    const hand = ybox(skinM, 0.12, 0.07, 0.13);
    hand.position.y = -0.42 * YH;
    g.add(a, hand);
    yeti.add(g);
    return g;
  });
  const legGeo = new THREE.BoxGeometry(0.13 * YH, 1, 0.15 * YH).translate(0, -0.5, 0);
  const yetiLegs = [1, -1].map(() => {
    const m = new THREE.Mesh(legGeo, furM);
    dyn.add(m);
    return m;
  });
  const yetiFeet = [1, -1].map(() => {
    const m = ybox(skinM, 0.15, 0.05, 0.24);
    dyn.add(m);
    return m;
  });
  /** Each side's footsteps in order, with where that foot stands at the Gate Spot before he sets off in front. */
  const sideSteps = [1, -1].map((sd) => {
    const a = L.YETI_STEPS.filter((st) => st.side === sd).map((st) => ({
      x: st.x,
      z: st.z,
      h: st.heading,
      land: st.land,
      y: st.road ? st.road.y : 0,
    }));
    const G = L.YETI_GATE_SPOT,
      h0 = L.yetiPathAt(0.5).heading;
    return [
      {
        x: G.x + Math.cos(h0) * sd * L.YETI.stance,
        z: G.z - Math.sin(h0) * sd * L.YETI.stance,
        h: h0,
        land: -1e9,
        y: 0,
      },
      ...a,
      { ...a[a.length - 1], land: 1e9 },
    ];
  });
  const footAt = (side: number, t: number) => {
    const a = sideSteps[side];
    let i = 0;
    while (i < a.length - 2 && a[i + 1].land <= t) i++;
    const A = a[i],
      N = a[i + 1],
      f = Math.max(0, (t - (N.land - SWING)) / SWING),
      e = f * f * (3 - 2 * f);
    let dh = (N.h - A.h) % (Math.PI * 2);
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    return {
      x: A.x + (N.x - A.x) * e,
      z: A.z + (N.z - A.z) * e,
      y: A.y + (N.y - A.y) * e + Math.sin(Math.PI * f) * 0.09 * YH,
      h: A.h + dh * e,
      since: t - A.land,
    };
  };
  // grids above sink into it, and the sim's surface dips too). Off the road: one instanced draw, drawn up to the
  // last print made.
  const printTex = canvasTex(256, 512, (c) => drawYetiPrint(c, 256), false);
  const printMat = new THREE.MeshBasicMaterial({
    map: printTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  disposables.push(printTex, printMat);
  const PW = 2 * L.YETI_PRINT.halfW * 1.15,
    PLn = 2 * L.YETI_PRINT.halfL * 1.25;
  const printPlane = new THREE.PlaneGeometry(PW, PLn, 6, 10).rotateX(-Math.PI / 2);
  disposables.push(printPlane);
  const offSteps = L.YETI_STEPS.filter((st) => !st.road);
  const offPrints = new THREE.InstancedMesh(printPlane, printMat, offSteps.length);
  {
    const q = new THREE.Quaternion(),
      Y = new THREE.Vector3(0, 1, 0);
    offSteps.forEach((st, i) =>
      offPrints.setMatrixAt(
        i,
        new THREE.Matrix4().compose(
          new THREE.Vector3(st.x, 0.07, st.z),
          q.setFromAxisAngle(Y, st.heading),
          new THREE.Vector3(1, 1, 1),
        ),
      ),
    );
    offPrints.instanceMatrix.needsUpdate = true;
    offPrints.computeBoundingSphere();
    offPrints.name = 'yeti-footprints';
    offPrints.count = 0;
    dyn.add(offPrints);
  }
  const roadPrints = L.YETI_ROAD_STEPS.map((st) => {
    const c = roadDecal(printPlane, st.x, st.z, st.heading, 0.06, st.road!.u);
    const mesh = new THREE.Mesh(c.geo, printMat);
    mesh.visible = false;
    mesh.name = 'yeti-footprint-road';
    mesh.renderOrder = 3;
    dyn.add(mesh);
    printGrids.push(c);
    return { st, mesh };
  });
  const footShadowTex = canvasTex(128, 256, (c) => drawYetiFootShadow(c, 128), false);
  const footShadow = new THREE.PlaneGeometry(PW * 1.1, PLn * 1.1, 6, 10).rotateX(-Math.PI / 2);
  disposables.push(footShadowTex, footShadow);
  const footShadowMat = () => {
    const m = shadowMat.clone();
    m.color.set(YETI_SHADOW);
    m.map = footShadowTex;
    disposables.push(m);
    return m;
  };
  const stepWarns = L.YETI_ROAD_STEPS.map((st) => {
    // (road-following: from his second loop on the foot comes down in its own print)
    const c = roadDecal(footShadow, st.x, st.z, st.heading, 0.08, st.road!.u);
    printGrids.push(c);
    const shadow = new THREE.Mesh(c.geo, footShadowMat());
    dyn.add(shadow);
    return { st, shadow };
  });
  // ...and under each foot while it swings over the road (it is solid there too): the shadow darkens as it comes down.
  const swingShadows = ([1, -1] as const).map((side) => {
    const m = new THREE.Mesh(footShadow, footShadowMat());
    m.visible = false;
    m.name = 'yeti-swing-shadow';
    dyn.add(m);
    return { side, m };
  });
  /** The race tick the prints were last shown for, and how many road prints were made then. */
  let printTick = NaN,
    roadMade = -1;
  const showPrints = (tick: number) => {
    let n = 0;
    while (n < offSteps.length && tick >= L.yetiPrintTick(offSteps[n])) n++;
    offPrints.count = n;
    let made = 0;
    for (const p of roadPrints) {
      const on = tick >= L.yetiPrintTick(p.st);
      p.mesh.visible = on;
      if (on) made++;
    }
    if (made !== roadMade) {
      roadMade = made;
      for (const c of printGrids) settle(c, tick);
    }
  };
  showPrints(-1);
  // A puff of snow under each foot as it lands.
  const puffs = [0, 1].map(() => {
    const m = new THREE.Mesh(foamGeo, foamMat.clone());
    m.visible = false;
    disposables.push(m.material as THREE.Material);
    dyn.add(m);
    return m;
  });
  let yetiNow = L.yetiPose(-1);
  const spotA = { x: 0, z: 0 },
    spotB = { x: 0, z: 0 },
    spotC = { x: 0, z: 0 };
  // from the sim's step count, so his feet come down in time with the sim's footsteps.
  const rigY = props.yeti;
  /** Where in the walk clip (0..1) the left foot lands, and how far ahead of his body a foot lands (m at 38 m tall). */
  const WALK_LEFT_LANDS = 0.444,
    FOOT_LEAD = 4.2;
  /** How far ahead of his ankle a footprint's middle is (m). */
  const ANKLE_BACK = 2.3,
    WALK_ANKLE_FWD = 0.6;
  /** Home at the Gate Spot he dances from just after he has turned to face the start straight, on and on. */
  const DANCE_FROM = L.YETI_TURN_TICKS - 10;
  let yetiMixer: THREE.AnimationMixer | null = null,
    aWalk: THREE.AnimationAction | null = null,
    aIdle: THREE.AnimationAction | null = null,
    aStomp: THREE.AnimationAction | null = null,
    aDance: THREE.AnimationAction | null = null,
    aRise: THREE.AnimationAction | null = null;
  const yetiLegs2 = rigY ? legsOf(rigY.object) : null;
  /** World time at which the dance he is doing began (-1: not dancing). */
  let danceT0 = -1;
  if (rigY) {
    rigY.object.scale.setScalar(YH / rigY.height);
    rigY.object.name = 'yeti';
    dyn.add(rigY.object);
    yetiMixer = new THREE.AnimationMixer(rigY.object);
    aWalk = yetiMixer.clipAction(rigY.walk);
    aWalk.play();
    if (rigY.idle) {
      aIdle = yetiMixer.clipAction(rigY.idle);
      aIdle.play();
      aIdle.setEffectiveWeight(0);
    }
    if (rigY.stomp) {
      aStomp = yetiMixer.clipAction(rigY.stomp);
      aStomp.play();
      aStomp.setEffectiveWeight(0);
    }
    if (rigY.dance) {
      aDance = yetiMixer.clipAction(rigY.dance);
      aDance.play();
      aDance.setEffectiveWeight(0);
    }
    if (rigY.rise) {
      aRise = yetiMixer.clipAction(rigY.rise);
      aRise.play();
      aRise.setEffectiveWeight(0);
    }
    yeti.visible = false;
    for (const m of [...yetiLegs, ...yetiFeet]) m.visible = false;
  }
  // yeti and animate him to push the snowball off"). One stands on the bank behind each drop point: he watches
  // the next snowball rise out of the snow, walks up to it, leans in and shoves it over the edge, cheers, and plods
  // back to his spot. All of it is read from the sim's tubeState, so the shove is exactly when the snowball goes.
  // The same rigged model as the big Yeti, 2.4 m tall (20k triangles each). Skinned meshes are not culled by three.js,
  // so they are drawn only when in view and nearer than 95 m (60 on phones): about a dozen pixels tall there.
  // (Performance pass 2026-11-24: they used to be drawn out to 150 m whichever way the camera looked.)
  const LITTLE_H = 2.4,
    LITTLE_FAR = mobile ? 60 : 95;
  const viewFrustum = new THREE.Frustum(),
    viewMat = new THREE.Matrix4(),
    littleBound = new THREE.Sphere(new THREE.Vector3(), LITTLE_H * 0.75);
  /** Ticks of each tube's period: the snowball rises, he walks up, the shove (the roll's first leg), the cheer, the walk back. */
  const BALL_RISE = 30,
    SHOVE_END = L.TUBE_WARN_TICKS + 16,
    CHEER_END = SHOVE_END + 70,
    TURN = 20,
    BACK_END = L.TUBE_PERIOD_TICKS - 30;
  type Little = {
    tb: (typeof L.TUBES)[number];
    o: THREE.Object3D;
    mixer: THREE.AnimationMixer;
    walk: THREE.AnimationAction;
    idle: THREE.AnimationAction | null;
    dance: THREE.AnimationAction | null;
    arms: THREE.Object3D[];
    c: THREE.Vector3;
  };
  const littles: Little[] = [];
  if (rigY) {
    for (const tb of L.TUBES) {
      const o = cloneSkinned(rigY.object);
      o.scale.setScalar(LITTLE_H / rigY.height);
      o.name = 'little-yeti';
      o.rotation.set(0, 0, 0);
      o.traverse((q) => {
        const m = q as THREE.Mesh;
        if (m.isMesh) m.frustumCulled = false;
      });
      dyn.add(o);
      const mixer = new THREE.AnimationMixer(o),
        walk = mixer.clipAction(rigY.walk);
      walk.play();
      const idle = rigY.idle ? mixer.clipAction(rigY.idle) : null,
        dance = rigY.dance ? mixer.clipAction(rigY.dance) : null;
      for (const a of [idle, dance])
        if (a) {
          a.play();
          a.setEffectiveWeight(0);
        }
      const arms = ['upper_armL', 'upper_armR']
        .map((n) => o.getObjectByName(n))
        .filter((b): b is THREE.Object3D => !!b);
      const home = at(tb.u, tb.from * (L.TUBE_PARK + L.TUBE_RADIUS + 1.6));
      littles.push({
        tb,
        o,
        mixer,
        walk,
        idle,
        dance,
        arms,
        c: new THREE.Vector3(home.x, Math.max(0, E(tb.u)), home.z),
      });
    }
  }
  /** Pose the little yetis for sim tick `tick` and world time `t`. */
  const placeLittles = (tick: number, t: number, cam: THREE.Vector3, view: THREE.Frustum) => {
    for (const y of littles) {
      // (he never strays more than a few metres from his spot: a sphere round it is a safe test)
      littleBound.center.set(y.c.x, y.c.y + LITTLE_H / 2, y.c.z);
      littleBound.radius = LITTLE_H * 0.75 + 6;
      y.o.visible = y.c.distanceToSquared(cam) < LITTLE_FAR * LITTLE_FAR && view.intersectsSphere(littleBound);
      if (!y.o.visible) continue;
      const tb = y.tb,
        P = L.TUBE_PERIOD_TICKS,
        tt = (((tick + tb.phase) % P) + P) % P,
        R = L.TUBE_RADIUS;
      const home = L.TUBE_PARK + R + 1.6,
        touch = L.TUBE_PARK + R + 0.55;
      // where he stands (lateral from his own side, + = away from the road), which way he faces (+1 the road), his gait
      let lat = home,
        face = 1,
        walkW = 0,
        danceW = 0,
        push = 0,
        step = 0;
      if (tt < BALL_RISE) {
        /* watching it rise */
      } else if (tt < L.TUBE_WARN_TICKS) {
        const f = smoothstep(BALL_RISE, L.TUBE_WARN_TICKS, tt);
        lat = home + (touch - home) * f;
        walkW = 1;
        step = f * 1.2;
        push = f;
      } else if (tt < SHOVE_END) {
        const s = L.tubeState(tb, tick);
        lat = Math.abs(s.lateral) + R + 0.55;
        walkW = 1;
        push = 1;
        step = 1.2 + ((tt - L.TUBE_WARN_TICKS) / 16) * 0.9;
      } else if (tt < CHEER_END) {
        lat = L.TUBE_PARK - 1.9 + R + 0.55;
        danceW = Math.min(1, (tt - SHOVE_END) / 10) * Math.min(1, (CHEER_END - tt) / 10);
      } else if (tt < BACK_END) {
        const edge = L.TUBE_PARK - 1.9 + R + 0.55,
          f = (tt - CHEER_END - TURN) / (BACK_END - CHEER_END - 2 * TURN);
        lat = edge + (home - edge) * smoothstep(0, 1, f);
        face =
          tt < CHEER_END + TURN
            ? 1 - 2 * smoothstep(CHEER_END, CHEER_END + TURN, tt)
            : tt > BACK_END - TURN
              ? -1 + 2 * smoothstep(BACK_END - TURN, BACK_END, tt)
              : -1;
        walkW = f > 0 && f < 1 ? 1 : 0;
        step = f * 3;
      }
      const p = at(tb.u, tb.from * lat),
        h = MAIN.headingAt(tb.u);
      // facing the road from his side of it: -from along the road's left; turning round goes through facing down the road
      const toRoad = Math.atan2(-tb.from * Math.cos(h), tb.from * Math.sin(h));
      const yaw = toRoad + ((1 - face) / 2) * Math.PI;
      y.o.position.set(p.x, Math.max(0, E(tb.u)), p.z);
      // (he leans into the shove)
      y.o.rotation.set(0.22 * push, yaw, 0, 'YXZ');
      y.walk.time = ((step / 2) % 1) * rigY!.walk.duration;
      y.walk.setEffectiveWeight(walkW * (1 - danceW));
      if (y.dance) {
        y.dance.time = t % rigY!.dance!.duration;
        y.dance.setEffectiveWeight(danceW);
      }
      if (y.idle) {
        y.idle.time = t % rigY!.idle!.duration;
        y.idle.setEffectiveWeight((1 - walkW) * (1 - danceW));
      }
      y.mixer.update(0);
      // the shove: both arms reach forward, hands at shoulder height (on top of the clip; the turns were found by
      // measuring where the hands end up: the rig's two upper-arm bones are not mirror images)
      if (push > 0) {
        const [l, r] = y.arms;
        l?.rotateX(1.6 * push).rotateZ(push);
        r?.rotateX(1.6 * push).rotateZ(-0.2 * push);
      }
    }
  };
  // The drift he sleeps under: a long lumpy heap of snow north of the Gate Spot (he lies on his back, his feet at
  // the spot, his head to the north). It swells a little as he breathes. When he wakes it bursts: the heap
  // collapses into a low hollow that stays, and clouds of snow fly up round him.
  const drift = (() => {
    const bed = L.YETI_BED,
      cx = (bed.x0 + bed.x1) / 2,
      cz = (bed.z0 + bed.z1) / 2,
      ax = (bed.x1 - bed.x0) / 2 + 3,
      az = (bed.z1 - bed.z0) / 2 + 1,
      H0 = 13.5;
    const g = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI / 2),
      p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i),
        a = Math.atan2(z, x);
      // a wind-blown drift: fuller in the middle than a dome, a rumpled outline, a soft skirt where it meets the ground
      const lump =
        1 +
        0.1 * Math.sin(a * 3 + 0.7) +
        0.06 * Math.sin(a * 7 + 2.1) +
        0.07 * Math.sin(x * 5.3 + z * 3.1) * Math.cos(y * 4);
      const rise = Math.pow(y, 0.62) * (1 + 0.1 * Math.sin(x * 4.1 + 1.2) * Math.cos(z * 3.3));
      p.setXYZ(i, x * ax * lump * (1 + 0.18 * (1 - y)), rise * H0, z * az * lump * (1 + 0.12 * (1 - y)));
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(boxUV(g, 8), mat.snow);
    m.position.set(cx, -0.15, cz);
    m.name = 'yeti-drift';
    dyn.add(m);
    // the clouds thrown up when it bursts
    const R = mulberry32(88);
    const puffTex = puffTexture();
    disposables.push(puffTex);
    const bursts = Array.from({ length: 9 }, () => {
      const pm = new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, opacity: 0 });
      disposables.push(pm);
      const b = new THREE.Sprite(pm);
      b.visible = false;
      b.renderOrder = 3;
      dyn.add(b);
      return {
        b,
        x: cx + (R() - 0.5) * ax * 1.5,
        z: cz + (R() - 0.5) * az * 1.7,
        at: R() * 46,
        k: 0.8 + R() * 0.6,
        y: 3 + R() * 8,
      };
    });
    return { m, bursts };
  })();
  // Chairlift chairs riding up the cable beside the Magic Carpet (one instanced draw call, moved every frame).
  const chairProp = props.get('chairlift-chair'),
    CHAIRS = 12,
    CHAIR_K = 1.2;
  const chairs = chairProp ? new THREE.InstancedMesh(chairProp.geo, chairProp.mat, CHAIRS) : null;
  if (chairs) {
    chairs.frustumCulled = false;
    chairs.name = 'chairlift-chairs';
    dyn.add(chairs);
  }
  const chairM = new THREE.Matrix4(),
    chairS = new THREE.Vector3(CHAIR_K, CHAIR_K, CHAIR_K),
    chairQ = new THREE.Quaternion();
  // The sheds' barn doors: two red leaves each, sliding apart along their rail as a chair comes up to the doorway.
  const leafGeo = new THREE.BoxGeometry(SHED.doorW / 2 + 0.08, 1, 0.16).translate(0, 0.5, 0);
  const leaves = liftSheds.map((sh) =>
    ([1, -1] as const).map((sd) => {
      const m = new THREE.Mesh(leafGeo, mat.red);
      m.name = 'lift-door';
      m.rotation.y = sh.yaw;
      m.scale.y = sh.top + 0.35 - (sh.y0 + SHED.t);
      dyn.add(m);
      return { m, sd };
    }),
  );
  /** Where along the line (metres past LIFT.u0 - SHED_RIDE) chair i is at time t; the whole loop runs inside the sheds' ends. */
  const LIFT_LOOP = LIFT.u1 - LIFT.u0 + 2 * SHED_RIDE;
  const chairU = (t: number, i: number) => LIFT.u0 - SHED_RIDE + ((t * 2.4 + (i * LIFT_LOOP) / CHAIRS) % LIFT_LOOP);
  // The gondola's cabins: up one cable and down the other, one instanced draw. The balloons: three, drifting.
  const CABINS = 8,
    cabins = new THREE.InstancedMesh(cabinGeometry(), paintMat, CABINS);
  cabins.name = 'gondola-cabins';
  cabins.frustumCulled = false;
  dyn.add(cabins);
  const cabinP = new THREE.Vector3(),
    cabinQ = new THREE.Quaternion().setFromAxisAngle(UP, gondolaLine.yaw),
    ONE = new THREE.Vector3(1, 1, 1);
  const balloons = BALLOONS.map(([x, z, y, a, b, trim], i) => {
    const m = new THREE.Mesh(balloonGeometry(a, b, trim), paintMat);
    m.name = 'balloon-' + i;
    m.position.set(x, y, z);
    dyn.add(m);
    return { m, x, y, z, ph: i * 2.1 };
  });

  // ----------------------------------------------------------- sky, sun and the blizzard
  const skyGeo = new THREE.SphereGeometry(1500, 32, 16);
  {
    // alpenglow: deep blue overhead, rose then apricot toward the horizon
    const pos = skyGeo.getAttribute('position'),
      col = new Float32Array(pos.count * 3);
    const top = new THREE.Color(0x2f5aa8),
      mid = new THREE.Color(0xe59aa6),
      low = new THREE.Color(0xf8b384);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i) / 1500;
      c.copy(
        h > 0.07
          ? mid.clone().lerp(top, Math.min(1, (h - 0.07) / 0.3) ** 0.8)
          : low.clone().lerp(mid, Math.max(0, (h + 0.05) / 0.12)),
      );
      col.set([c.r, c.g, c.b], i * 3);
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const skyMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  disposables.push(skyMat);
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -10;
  group.add(sky);
  // The blizzard: a snow front builds along the horizon over the race; when it breaks an overcast deck rolls overhead.
  // stretches of cloud wall, each with its own towers at their own heights, spread over a third of the horizon and
  // staggered in depth, so it reads as one long, uneven range of cloud that climbs and spreads as it comes.)
  // [texture seed, bearing off the storm's (rad), size, lift, how far back (drawn first)]
  const cloud = new THREE.Group();
  sky.add(cloud);
  const cloudLayers = (
    [
      [3, -0.62, 0.62, 0.0, 3],
      [57, 0.58, 0.66, 0.02, 3],
      [8, -0.2, 0.78, 0.05, 2],
      [21, 0.27, 0.74, 0.04, 2],
      [40, -0.44, 0.5, -0.03, 1],
      [33, 0.02, 0.58, -0.02, 1],
      [64, 0.46, 0.46, -0.04, 0],
    ] as const
  ).map(([seed, da, size, lift, back]) => {
    const tex = cloudTexture(seed, 'front');
    const m = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      fog: false,
      opacity: 0.97,
    });
    disposables.push(m, tex);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.5), m);
    mesh.renderOrder = -9 - back * 0.1;
    cloud.add(mesh);
    return { mesh, mat: m, da, size, lift, back };
  });
  const CLOUD_A = Math.atan2(-1100, -950),
    CLOUD_R = 1380;
  // (mirrored repeats: the deck's ragged holes run on across the tile edges instead of ending in straight lines)
  const deckTex = cloudTexture(55, 'deck');
  deckTex.wrapS = deckTex.wrapT = THREE.MirroredRepeatWrapping;
  deckTex.repeat.set(3, 3);
  const deckAlpha = canvasTex(
    256,
    256,
    (c) => {
      const g = c.createRadialGradient(128, 128, 20, 128, 128, 128);
      g.addColorStop(0, '#fff');
      g.addColorStop(0.6, '#bbb');
      g.addColorStop(1, '#000');
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    },
    false,
  );
  const overcastMat = new THREE.MeshBasicMaterial({
    map: deckTex,
    alphaMap: deckAlpha,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  disposables.push(deckTex, deckAlpha, overcastMat);
  const overcast = new THREE.Mesh(new THREE.PlaneGeometry(3200, 3200), overcastMat);
  overcast.rotation.x = Math.PI / 2;
  overcast.position.y = 380;
  overcast.renderOrder = -8;
  sky.add(overcast);
  // The whiteout: in the blizzard the horizon (the pink glow, the cloud's foot, the far peaks' skyline) goes to the
  // haze's grey-blue, strongest low down and thinning out overhead, where the dark deck shows.
  const hazeGeo = new THREE.SphereGeometry(1340, 24, 12);
  {
    const p = hazeGeo.getAttribute('position'),
      col = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const h = p.getY(i) / 1340;
      col.set([1, 1, 1, h < 0.02 ? 1 : Math.max(0.12, 1 - smoothstep(0.02, 0.34, h) * 0.88)], i * 4);
    }
    hazeGeo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  }
  const hazeMat = new THREE.MeshBasicMaterial({
    color: 0xb9c4d6,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  disposables.push(hazeMat);
  const haze = new THREE.Mesh(hazeGeo, hazeMat);
  haze.renderOrder = -7;
  haze.visible = false;
  sky.add(haze);
  // Low warm sun; the snow bounces cold blue light back up.
  const sunLight = new THREE.DirectionalLight(0xffd0a6, 2.3);
  sunLight.position.set(-220, 105, -420);
  group.add(sunLight, sunLight.target);
  const hemi = new THREE.HemisphereLight(0xe4ecff, 0xaebcd6, 1.15);
  group.add(hemi);
  // Snow: a few flakes drifting down all race, a blizzard on the final lap. One draw call; it stops under cover.
  const snow = makeSnow(mobile ? 6000 : 15000, renderer);
  group.add(snow.obj);
  disposables.push(snow);
  // other or with the Yeti (billboards.ts).
  const ads = buildBillboards(renderer, mobile, (x, z) => roadIndex.ground(x, z));
  group.add(ads.group);
  disposables.push(ads);
  const fog = new THREE.Fog(0xf3d9cf, 420, 1600);
  const skyHaze = new THREE.Color(0xf3d9cf),
    stormHaze = new THREE.Color(0xb9c4d6);

  let storm = 0; // 0 clear .. 1 blizzard fully broken (eases in over 3 s)
  let stormStartT = -1,
    lastT = 0,
    camU = 0,
    dry = 1;
  const tmp = new THREE.Color(),
    tmpV = new THREE.Vector3(),
    tmpQ = new THREE.Quaternion(),
    DOWN = new THREE.Vector3(0, -1, 0);
  return {
    group,
    applyToScene(scene) {
      scene.background = skyHaze.clone();
      scene.fog = fog;
    },
    update(t: number, camera: THREE.Camera, race?: RaceState, preGo?: number) {
      const tick = t * TICK,
        dt = Math.max(0, Math.min(0.1, t - lastT));
      lastT = t;
      const cam = camera.position;
      camera.updateMatrixWorld();
      viewFrustum.setFromProjectionMatrix(viewMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      sky.position.copy(cam);
      // the Yeti's clock (the race keeps it; it stands still while he waits for the leader beside Chalet Row), -1
      // while he sleeps. Before GO it is run back by the time left (he gets up during the countdown).
      const held = !!race && race.wakeClock >= 0 && !!race.track.wake?.hold?.(race.wakeClock, leaderTotal(race));
      const woke =
        race && race.wakeClock >= 0
          ? race.wakeClock + (held ? 0 : Math.max(0, tick - race.tick)) - Math.max(0, preGo ?? 0) * 60
          : -1;
      // his prints: only those he has made in this race (none in the menus, none while he sleeps)
      {
        const rw = Math.floor(woke);
        if (rw !== printTick) {
          printTick = rw;
          showPrints(rw);
        }
      }
      for (const d of farList) d.o.visible = d.c.distanceToSquared(cam) < d.far * d.far;
      // --- the blizzard: builds over race time, breaks on the final lap (from the sim's storm tick)
      const broke = race && race.stormTick >= 0 ? race.stormTick / TICK : -1;
      if (broke >= 0 && stormStartT < 0) stormStartT = broke;
      if (broke < 0) stormStartT = -1;
      const build = Math.min(1, t / 240);
      storm = stormStartT >= 0 ? Math.min(1, (t - stormStartT) / 3) : 0;
      const gloom = 0.25 * build + 0.75 * storm;
      for (const l of cloudLayers) {
        // the front spreads along the horizon and climbs as it comes; the stretches behind stand a little higher
        const a = CLOUD_A + l.da * (1 + 0.75 * gloom),
          w = l.size * (760 + 1500 * gloom),
          r = CLOUD_R - l.back * 14;
        l.mesh.scale.set(w, w, 1);
        l.mesh.position.set(Math.cos(a) * r, -40 + w * (0.2 + l.lift + 0.03 * l.back), Math.sin(a) * r);
        l.mesh.rotation.set(0, Math.atan2(-l.mesh.position.x, -l.mesh.position.z), 0);
        l.mat.color.setScalar((1 - 0.3 * storm) * (1 - 0.07 * l.back));
      }
      overcastMat.opacity = 0.1 * build + 0.9 * storm;
      deckTex.offset.set(t * 0.006 + storm * t * 0.01, t * 0.004);
      // blue dusk: the sun goes, the cold sky light stays, lit windows carry the warmth
      sunLight.intensity = 2.3 * (1 - 0.7 * gloom) * (1 - 0.45 * storm);
      sunLight.color.setHex(0xffd0a6).lerp(tmp.setHex(0xff9d6e), build);
      hemi.intensity = 1.15 * (1 - 0.18 * gloom);
      const gust = storm * (0.5 + 0.5 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 1.3));
      fog.color.copy(skyHaze).lerp(stormHaze, storm * 0.95);
      fog.near = 420 - 390 * storm;
      fog.far = 1600 - (1230 + 70 * gust) * storm;
      skyMat.color.setRGB(1 - 0.62 * storm, 1 - 0.55 * storm, 1 - 0.36 * storm);
      haze.visible = storm > 0.01;
      hazeMat.opacity = 0.94 * storm;
      // snow stops under cover: beneath a deck, in the Ice Cave, in the roofed Ice Tunnel
      {
        let n = MAIN.nearest(cam.x, cam.z, camU, 80);
        if (n.distance > 40) n = MAIN.nearest(cam.x, cam.z);
        camU = n.u;
        const inside = (r: [number, number]) => camU >= r[0] - 2 && camU < r[1] + 2;
        const covered =
          roadIndex.coverAbove(cam.x, cam.y, cam.z) ||
          (cam.y < 0.6 && inside(GROTTO)) ||
          (cam.y < VAULT.spring + VAULT.rise && roofRanges.some(inside));
        dry += ((covered ? 0 : 1) - dry) * Math.min(1, dt * 5);
        snow.update(t, camera, (0.09 + 0.91 * storm) * dry, storm * (0.72 + 0.28 * gust));
      }
      // --- water: the Meltwater Run surges (faster, higher, brighter) once the blizzard breaks
      const flow = (storm > 0 ? L.FLUME_STORM_FLOW : L.FLUME_FLOW) / 6;
      waterTex.offset.y = -(t * flow) % 1;
      flumeWater.position.y = 0.25 * storm;
      waterMat.emissiveIntensity = 0.18 + 0.25 * storm;
      // the billboards light up more as the blizzard comes in (floodlights stay on from the golden hour)
      ads.setLighting(GLOW_CLEAR + (GLOW_STORM - GLOW_CLEAR) * Math.max(storm, 0.5 * gloom), true);
      // --- snowballs: roll in beside the pile and rock on the bank, roll off the edge, fall, bounce twice,
      //     roll across and burst in the far bank's snow cave (heights from the sim's tubeState)
      L.TUBES.forEach((tb, i) => {
        const s = L.tubeState(tb, tick),
          m = tubes[i],
          h = MAIN.headingAt(tb.u);
        const P = L.TUBE_PERIOD_TICKS,
          tt = (((tick + tb.phase) % P) + P) % P;
        let lat = s.lateral,
          rock = 0,
          sink = 0;
        if (s.wobble) {
          // bank's snow, then rocks as the little yeti leans on it
          if (tt < BALL_RISE) {
            const k = smoothstep(0, BALL_RISE, tt);
            sink = (2 * L.TUBE_RADIUS + 0.2) * (1 - k);
          } else rock = Math.sin(((tt - BALL_RISE) / TICK) * 9) * 0.1 * Math.min(1, (tt - BALL_RISE) / 10);
        }
        const p = at(tb.u, lat);
        m.position.set(p.x, s.y + L.TUBE_RADIUS - sink, p.z);
        m.rotation.set(0, h, 0);
        m.rotateZ(-lat / L.TUBE_RADIUS + rock);
        m.visible = -tb.from * lat < L.HALF_RIVER + L.RAIL_OFFSET + WALL_T + L.TUBE_RADIUS;
      });
      placeLittles(tick, t, cam, viewFrustum);
      // --- the snow groomer: along its loop, facing the way it goes, rocking a little on its tracks
      {
        const f = L.groomerPart(tick, 1),
          b = L.groomerPart(tick, -1),
          pf = at(f.u, f.lateral),
          pb = at(b.u, b.lateral);
        const mx = (pf.x + pb.x) / 2,
          mz = (pf.z + pb.z) / 2,
          mu = (f.u + b.u) / 2;
        groomer.position.set(mx, E(mu), mz);
        groomer.rotation.set(0, Math.atan2(pf.x - pb.x, pf.z - pb.z), Math.sin(t * 7.3) * 0.012);
      }
      // --- the chutes' doors, and the bobsleds: up out of the top chute, weaving down the spiral, down into the bottom chute
      placeDoors(tick);
      for (const { r, m } of rafts) {
        const s = L.raftState(tick, r);
        m.visible = s.shown;
        if (!s.shown) continue;
        const p = at(s.u, s.lateral),
          slope = L.raftWeave(s.u + 0.5, s.dir) - L.raftWeave(s.u - 0.5, s.dir);
        m.position.set(p.x, E(s.u) + s.depth + (sledProp ? 0.05 : 0.6), p.z);
        m.rotation.set(0, MAIN.headingAt(s.u) + Math.PI / 2 + Math.atan(slope), 0);
        // nose up as it rides out of the top chute, nose down as it dives into the bottom one
        if (s.depth < 0) m.rotateZ(s.u < L.RAFT_U0 ? -0.21 : 0.24);
      }
      // --- the sheen
      {
        const f = L.waveFront(tick);
        waveHolder.visible = f !== null;
        if (f !== null) {
          const p = at(f, 0);
          waveHolder.position.set(p.x, E(f) + 0.12, p.z);
          waveHolder.rotation.y = MAIN.headingAt(f);
        }
      }
      // --- icicles: one per arch breaks off unannounced, falls, stands in the road, shatters, and regrows
      placeIcicles(tick);
      // --- gondola: cabins go up the right-hand cable and come down the left; balloons drift and bob
      {
        const gl = gondolaLine,
          loop = 2 * gl.L0;
        for (let i = 0; i < CABINS; i++) {
          const s = (t * 4.2 + (i * loop) / CABINS) % loop,
            up = s < gl.L0;
          gl.at(up ? s : loop - s, cabinP).addScaledVector(gl.side, (up ? 1 : -1) * GONDOLA.half);
          chairM.compose(cabinP, cabinQ, ONE);
          cabins.setMatrixAt(i, chairM);
        }
        cabins.instanceMatrix.needsUpdate = true;
        for (const b of balloons) {
          b.m.position.set(
            b.x + Math.cos(t * 0.05 + b.ph) * 22,
            b.y + Math.sin(t * 0.23 + b.ph) * 2.4,
            b.z + Math.sin(t * 0.05 + b.ph) * 22,
          );
          b.m.rotation.y = t * 0.04 + b.ph;
        }
      }
      // --- chairlift: chairs ride up the cable and loop
      // (each shed's doors open while a chair is within a few metres of its doorway, either side)
      liftSheds.forEach((sh, k) => {
        let open = 0;
        for (let i = 0; i < CHAIRS; i++) {
          const d = Math.abs(chairU(t, i) - sh.uFace);
          open = Math.max(open, 1 - smoothstep(1.6, 4.6, d));
        }
        const { c, yaw, face } = sh,
          lx = Math.cos(yaw),
          lz = -Math.sin(yaw),
          fx = Math.sin(yaw),
          fz = Math.cos(yaw),
          oz = face * (SHED.d / 2 + 0.12);
        for (const { m, sd } of leaves[k]) {
          const ox = sd * (SHED.doorW / 4 + 0.04 + open * (SHED.doorW / 2 + 0.1));
          m.position.set(c.x + lx * ox + fx * oz, sh.y0 + SHED.t, c.z + lz * ox + fz * oz);
        }
      });
      if (chairs && chairProp) {
        for (let i = 0; i < CHAIRS; i++) {
          const u = chairU(t, i),
            p = at(u, LIFT.lat);
          chairM.compose(
            tmpV.set(p.x, liftY(u) - chairProp.size.y * CHAIR_K + Math.sin(t * 1.1 + i) * 0.05, p.z),
            chairQ.setFromAxisAngle(UP, MAIN.headingAt(wrapU(u))),
            chairS,
          );
          chairs.setMatrixAt(i, chairM);
        }
        chairs.instanceMatrix.needsUpdate = true;
      }
      // --- the Yeti: body from the sim's pose, feet planted on the sim's footsteps
      {
        const pose = L.yetiPose(woke),
          lt = L.yetiWalkTick(woke);
        yetiNow = pose;
        const swing = pose.walking ? Math.sin(pose.step * Math.PI) : 0,
          bob = pose.walking ? Math.abs(Math.cos(pose.step * Math.PI)) * 0.012 * YH : Math.sin(t * 1.3) * 0.004 * YH;
        yeti.position.set(pose.x, bob, pose.z);
        yeti.rotation.y = pose.yaw;
        yetiArms[0].rotation.x = swing * 0.45;
        yetiArms[1].rotation.x = -swing * 0.45;
        // the drift: breathing while he sleeps; it bursts and slumps in the first second after he wakes
        {
          const slump = woke < 0 ? 0 : smoothstep(6, 84, woke),
            shake = woke >= 0 && woke < 26 ? Math.sin(woke * 2.6) * 0.35 * (1 - woke / 26) : 0;
          drift.m.scale.set(
            1 + 0.1 * slump,
            (1 - 0.94 * slump) * (woke < 0 ? 1 + 0.012 * Math.sin(t * 1.5) : 1),
            1 + 0.06 * slump,
          );
          drift.m.position.x = (L.YETI_BED.x0 + L.YETI_BED.x1) / 2 + shake;
          for (const c of drift.bursts) {
            const k = woke < 0 ? -1 : (woke - c.at) / (95 * c.k);
            c.b.visible = k >= 0 && k < 1;
            if (c.b.visible) {
              c.b.position.set(c.x, c.y + 11 * k, c.z);
              c.b.scale.setScalar((16 + 34 * k) * c.k);
              c.b.material.opacity = 0.95 * (1 - k) * Math.min(1, k * 8);
            }
          }
        }
        if (rigY && yetiMixer && aWalk) {
          // body: a foot lands FOOT_LEAD ahead of him in the clip, so he walks that far behind the sim's next footstep
          // (easing off the spot he stood on over a walk's first step, and onto the spot he stops on over its last)
          let bx = pose.x,
            bz = pose.z;
          if (pose.walking) {
            const S = L.YETI_STEPS,
              k = Math.min(S.length - 1, Math.max(0, Math.floor(pose.step))),
              f = pose.step - k,
              w = S[k].walk;
            const lo = w === 0 ? 0 : L.YETI_WALK_A_LENGTH,
              hi = w === 0 ? L.YETI_WALK_A_LENGTH : L.YETI_WALK_LENGTH;
            let sb = L.yetiFootS(pose.step) - FOOT_LEAD;
            if (k === S.length - 1 || S[k + 1].walk !== w) sb += (hi - sb) * smoothstep(0, 1, f);
            if (k === 0 || S[k - 1].walk !== w) sb = lo + (sb - lo) * smoothstep(0, 1, f);
            const bp = L.yetiPathAt(Math.max(lo, Math.min(hi, sb)));
            bx = bp.x;
            bz = bp.z;
          }
          rigY.object.position.set(bx, 0, bz);
          rigY.object.rotation.y = pose.yaw;
          const standW = aIdle && !pose.walking ? Math.max(0, Math.min(1, pose.standIn / 24, pose.standOut / 24)) : 0;
          const riseW = aRise ? (woke < 0 ? 1 : 1 - smoothstep(L.YETI.riseTicks, L.YETI.riseTicks + 30, woke)) : 0;
          // dancing: home at the Gate Spot, on and on to the end of the race (it eases in as he starts)
          const dancing = !!aDance && pose.at === 'gate' && pose.standIn >= DANCE_FROM;
          if (dancing && (danceT0 < 0 || t < danceT0)) danceT0 = t;
          if (!dancing) danceT0 = -1;
          const danceT = danceT0 >= 0 ? Math.max(0, t - danceT0) : 0;
          const danceW = aDance && danceT0 >= 0 ? Math.min(1, danceT / 0.5) : 0;
          const stompW = aStomp ? pose.stomp : 0;
          aWalk.time = ((((WALK_LEFT_LANDS + pose.step / 2) % 1) + 1) % 1) * rigY.walk.duration;
          aWalk.setEffectiveWeight((1 - standW) * (1 - stompW));
          if (aStomp) {
            aStomp.time = stompTime(pose.step);
            aStomp.setEffectiveWeight((1 - standW) * stompW);
          }
          if (aRise) {
            aRise.time =
              woke < 0
                ? RISE.asleep
                : Math.min(RISE.to, RISE.from + Math.min(1, woke / L.YETI.riseTicks) * (RISE.to - RISE.from));
            aRise.setEffectiveWeight(standW * riseW);
          }
          if (aDance) {
            aDance.time = danceT % rigY.dance!.duration;
            aDance.setEffectiveWeight(standW * (1 - riseW) * danceW);
          }
          if (aIdle) {
            aIdle.time = t % rigY.idle!.duration;
            aIdle.setEffectiveWeight(standW * (1 - riseW) * (1 - danceW));
          }
          yetiMixer.update(0);
          // stomping: each ankle is put on its footstep (the one down stays on its print, the one in the air travels
          // from its last print to its next), so his feet do not skate. Going into the stomp and coming out of it the
          // foot on the ground is held where it stands, and a foot is only let go of in the air.
          if (yetiLegs2 && pose.walking) {
            const S = L.YETI_STEPS,
              k = Math.min(S.length - 1, Math.max(0, Math.floor(pose.step))),
              f = pose.step - k,
              down = S[k],
              next = S[Math.min(S.length - 1, k + 1)],
              last = S[Math.max(0, k - 1)];
            const wDown = down.stomp ? 1 : stompW;
            const wSwing =
              down.stomp && next.stomp
                ? 1
                : down.stomp || next.stomp
                  ? stompW
                  : last.stomp
                    ? 1 - smoothstep(0, 0.4, f)
                    : 0;
            if (wDown > 0 || wSwing > 0) {
              rigY.object.updateMatrixWorld(true);
              // (stomping his ankle comes down behind the middle of the print; walking, a little ahead of it)
              const spot = (q: L.YetiStep, out: { x: number; z: number }) => {
                const b = q.stomp ? ANKLE_BACK : -WALK_ANKLE_FWD;
                out.x = q.x - Math.sin(q.heading) * b;
                out.z = q.z - Math.cos(q.heading) * b;
                return out;
              };
              const A = spot(down, spotA),
                B0 = spot(last, spotB),
                B1 = spot(next, spotC);
              // (the foot coming forward lifts a moment after the other lands, as in the clip)
              const e = smoothstep(L.YETI_SWING.from, L.YETI_SWING.to, f);
              lockFoot(yetiLegs2[down.side > 0 ? 0 : 1], A.x, A.z, wDown);
              lockFoot(yetiLegs2[down.side > 0 ? 1 : 0], B0.x + (B1.x - B0.x) * e, B0.z + (B1.z - B0.z) * e, wSwing);
            }
          }
        } else {
          // the stand-in has no get-up: he stays under the drift, then stands as it falls away
          yeti.visible = pose.rise > 0;
          yeti.scale.y = Math.max(0.02, pose.rise);
          for (const m of [...yetiLegs, ...yetiFeet]) m.visible = pose.rise >= 1;
        }
        [1, -1].forEach((sd, i) => {
          const f = footAt(i, lt),
            foot = yetiFeet[i],
            leg = yetiLegs[i];
          if (!pose.walking) f.since = 99; // standing, asleep or getting up: no puffs
          if (!pose.walking) {
            // Standing (at the Gate Spot or the wait spot) he turns on the spot: his feet stay under him (the walk's last footsteps
            // point the way he arrived), easing in and out over half a second.
            const w = Math.max(0, Math.min(1, pose.standIn / 30, pose.standOut / 30));
            f.x += (pose.x + Math.cos(pose.yaw) * sd * L.YETI.stance - f.x) * w;
            f.z += (pose.z - Math.sin(pose.yaw) * sd * L.YETI.stance - f.z) * w;
            f.h += (pose.yaw - f.h) * w;
          }
          foot.position.set(f.x, f.y + 0.025 * YH, f.z);
          foot.rotation.y = f.h;
          // the leg runs from the hip to the ankle
          const hx = pose.x + Math.cos(pose.yaw) * sd * 0.11 * YH,
            hz = pose.z - Math.sin(pose.yaw) * sd * 0.11 * YH,
            hy = 0.45 * YH + bob;
          tmpV.set(f.x - hx, f.y + 0.05 * YH - hy, f.z - hz);
          const len = tmpV.length();
          leg.position.set(hx, hy, hz);
          leg.scale.set(1, len, 1);
          leg.quaternion.copy(tmpQ.setFromUnitVectors(DOWN, tmpV.divideScalar(len)));
          // a puff of snow as the foot comes down
          const puff = puffs[i],
            pm = puff.material as THREE.MeshBasicMaterial;
          puff.visible = f.since >= 0 && f.since < 26;
          if (puff.visible) {
            const k = f.since / 26;
            puff.position.set(f.x, f.y + 0.3, f.z);
            puff.scale.setScalar(1.6 + 3.2 * k);
            pm.opacity = 0.8 * (1 - k);
          }
        });
        for (const { side, m } of swingShadows) {
          const f = L.yetiSwingFoot(side, woke);
          m.visible = f !== null;
          if (f) {
            m.position.set(f.x, f.y + 0.1, f.z);
            m.rotation.y = f.heading;
            (m.material as THREE.MeshBasicMaterial).opacity = f.down ? 0.6 : 0.3;
          }
        }
        for (const w of stepWarns) {
          const left = L.yetiStepWarning(w.st, woke),
            sm = w.shadow.material as THREE.MeshBasicMaterial;
          // (the shadow grows about its own centre: it is built in world space, so scale round the foot's spot)
          const grow = (k: number) => {
            w.shadow.scale.set(k, 1, k);
            w.shadow.position.set(w.st.x * (1 - k), 0, w.st.z * (1 - k));
          };
          if (left !== null) {
            const k = 1 - left / L.YETI.warnTicks;
            sm.opacity = 0.2 + 0.5 * k;
            grow(0.35 + 0.65 * k);
          } else {
            sm.opacity = L.yetiStepDown(w.st, woke) ? 0.55 : 0;
            grow(1);
          }
        }
      }
    },
    /**
     * How far (m) to raise the chase camera's look target: when the Yeti is ahead and near, the camera tilts up
     * so all of him stays on screen down to about 70 m (with the normal view his head leaves the top inside 100 m).
     */
    cameraLookUp(pos: THREE.Vector3, yaw: number) {
      const dx = yetiNow.x - pos.x,
        dz = yetiNow.z - pos.z,
        d = Math.hypot(dx, dz);
      // (nothing to look up at while he lies under his drift)
      if (d > 190 || d < 24 || yetiNow.rise <= 0) return 0;
      const ahead = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d;
      // 1.5 m is about 7 degrees: more than that and the player's own kart slides off the bottom of the screen
      return 1.5 * smoothstep(190, 120, d) * smoothstep(24, 48, d) * smoothstep(0.55, 0.8, ahead) * yetiNow.rise;
    },
    introShot(k: number) {
      // From high over the finish straight, looking through the start gate up the straight (the drift at its far
      // end is the Yeti, asleep: nothing gives him away), down to the grid.
      const e = k * k * (3 - 2 * k),
        g = MAIN.pointAt(wrapU(-30), 0),
        G = L.YETI_GATE_SPOT;
      const from = new THREE.Vector3(g.x + 46, 58, g.z - 150),
        to = new THREE.Vector3(g.x + 8, 8, g.z - 26);
      const look0 = new THREE.Vector3(G.x, 12, G.z),
        look1 = new THREE.Vector3(g.x, 1, g.z + 30);
      return { pos: from.lerp(to, e), look: look0.lerp(look1, e), blend: Math.max(0, Math.min(1, (k - 0.7) / 0.3)) };
    },
    dispose() {
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      for (const d of disposables) d.dispose();
      for (const s of Object.values(S)) {
        s.map.dispose();
        s.normalMap.dispose();
        s.roughnessMap.dispose();
      }
      tubeGeo.dispose();
      leafGeo.dispose();
      skyGeo.dispose();
      hazeGeo.dispose();
      foamGeo.dispose();
      iceGeo.dispose();
      shardGeo.dispose();
      legGeo.dispose();
      props.env?.dispose();
    },
  };
}
