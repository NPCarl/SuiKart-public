// Area Fifty-Fun: the track renderer.
//
// Everything is drawn from the shared sim layout (shared/sim/tracks/areaFiftyFunLayout.ts), so what you
// see is exactly what the karts drive and collide with. Above ground: a desert highway at dusk, Motel Row,
// the little gift shop and its stockroom. Below: the S-4 base, 24 m down.
//
// How the two levels are kept apart:
//  - The desert floor is one-sided (faces up), so from inside the base it is invisible.
//  - A rock mesa behind the shop hides the corkscrew Descent; the Hatch Climb surfaces through an open cut.
//  - Hangar Bay A and the Bay B / Test Bay hall are rooms (convex hulls round their roads); everything else
//    underground is an enclosed tunnel along the guardrails.
//  - Lighting and fog blend from dusk to cold base light as the camera goes below ground.
//
// red/green lane signals (never both), the gravity zone has a glowing floor ring, signs before the toxic spill.
// Tumbleweeds have no warning.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as L from '../../../shared/sim/tracks/areaFiftyFunLayout.ts';
import { CURB_ZONE, TICK_RATE } from '../../../shared/sim/race.ts';
import type { TrackWorld } from '../types.ts';
import { Batch, box, place, strip, wall, constant, finish, type LatFn } from '../shared/geom.ts';
import { mulberry32 } from '../../random.ts';
import * as DMT from '../downpour/materials.ts';
import * as MT from './materials.ts';
import { loadFiftyFunProps, type PropName } from './props.ts';
import * as DS from './desert.ts';
import * as LM from './landmarks.ts';
import { buildBillboards, inBillboardClearing } from './billboards.ts';
import { loadSurfaces, dress, boxUV, SurfaceBatch, aoMaterial, bakeRigid } from './surfaces.ts';
import { smoothstep } from '../../../shared/sim/vec.ts';

const MAIN = L.MAIN_RIBBON,
  DECK = L.DECK_RIBBON,
  M = L.MARKS,
  LEN = L.LENGTH;
const { PAL } = MT;
const E = (u: number) => MAIN.elevationAt(((u % LEN) + LEN) % LEN);
function smoothWall(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position'),
    n = g.getAttribute('normal');
  if (!n) return g;
  const key = (i: number) =>
    Math.round(p.getX(i) * 200) + ',' + Math.round(p.getY(i) * 200) + ',' + Math.round(p.getZ(i) * 200);
  const sum = new Map<string, [number, number]>();
  for (let i = 0; i < p.count; i++) {
    const k = key(i),
      s = sum.get(k);
    if (s) {
      s[0] += n.getX(i);
      s[1] += n.getZ(i);
    } else sum.set(k, [n.getX(i), n.getZ(i)]);
  }
  for (let i = 0; i < p.count; i++) {
    const s = sum.get(key(i))!,
      l = Math.hypot(s[0], s[1]) || 1;
    n.setXYZ(i, s[0] / l, 0, s[1] / l);
  }
  n.needsUpdate = true;
  return g;
}
const half = (u: number) => L.mainHalfWidth(((u % LEN) + LEN) % LEN);

/**
 * Perf: the road station beside a point (main road, or the Catwalk's mapped station), using a hash grid of
 * road samples every 2 m, taken at tunnel mid-height (4 m up). Height counts double, so a corkscrew level
 * never claims the level above or below (a tunnel ceiling is nearer its own road's mid-height than the next).
 */
const roadU = (() => {
  const C = 16,
    grid = new Map<string, number[]>(),
    pts: number[] = [];
  const put = (x: number, y: number, z: number, u: number) => {
    const i = pts.length;
    pts.push(x, y, z, u);
    const k = Math.floor(x / C) + ',' + Math.floor(z / C);
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(i);
  };
  for (let u = 0; u < LEN; u += 2) {
    const p = MAIN.pointAt(u, 0);
    put(p.x, E(u) + 4, p.z, u);
  }
  for (let u = L.DECK_START_U; u < L.MERGE_END_U; u += 2) {
    const p = DECK.pointAt(u, 0);
    put(p.x, L.deckHeight(u) + 4, p.z, u);
  }
  return (x: number, y: number, z: number): number => {
    const gx = Math.floor(x / C),
      gz = Math.floor(z / C);
    for (let r = 1; r <= 6; r++) {
      let best = Infinity,
        bu = NaN;
      for (let i = -r; i <= r; i++)
        for (let j = -r; j <= r; j++) {
          const l = grid.get(gx + i + ',' + (gz + j));
          if (!l) continue;
          for (const k of l) {
            const dx = pts[k] - x,
              dy = (pts[k + 1] - y) * 2,
              dz = pts[k + 2] - z,
              d = dx * dx + dy * dy + dz * dz;
            if (d < best) {
              best = d;
              bu = pts[k + 3];
            }
          }
        }
      if (best <= r * C * (r * C)) return bu;
    }
    return MAIN.nearest(x, z).u;
  };
})();
const railL = (u: number) => L.mainRails(((u % LEN) + LEN) % LEN).max,
  railR = (u: number) => L.mainRails(((u % LEN) + LEN) % LEN).min;

/** Tunnel height above the road, hangar room height above the base floor, shop interior height. */
export const TUNNEL_H = 9,
  ROOM_H = 22,
  SHOP_H = 9;
const BUILDING_TURN = (40 * Math.PI) / 180;
/** Mothership centre: ahead of the Desert Sprint (which runs east along z = -156 from x = -340 to 0). */
const MOTHER_C = new THREE.Vector3(330, 118, -10);
/** Hangar rooms reach this far past their roads' guardrails. */
const ROOM_PAD = 12;
/** Test Hover saucer: its belly rests this high over the road on its test rig (karts pass under it). */
const HOVER_REST = 7.5;

const GATE_OPENING_HALF = 5.26;
/** Native z of the back of the gift shop's door frame (the frame runs from here to the front). */
const SHOP_FRAME_BACK_NATIVE = 2.4,
  SHOP_SCALE = L.SHOP_SCALE;
/** Native z a little behind the front of the door frame's pillars (they front at ~4.47), where the guardrails end. */
const SHOP_FRAME_PILLAR_FRONT_NATIVE = 4.2;
/** Native z where the doorway's code-built lining starts, just behind the pillars' front trim. */
const SHOP_DOOR_LINING_NATIVE = 3.9;

// ------------------------------------------------------------------ 2D helpers
type P2 = { x: number; z: number };
function hull(pts: P2[]): P2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lo: P2[] = [],
    hi: P2[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  return lo.slice(0, -1).concat(hi.slice(0, -1)); // counter-clockwise in (x,z)
}
function inHull(h: P2[], q: P2): boolean {
  for (let i = 0; i < h.length; i++) {
    const a = h[i],
      b = h[(i + 1) % h.length];
    if ((b.x - a.x) * (q.z - a.z) - (b.z - a.z) * (q.x - a.x) < 0) return false;
  }
  return true;
}
/** Intervals [a,b] of integer stations in [u0,u1) where pred holds. */
function runs(u0: number, u1: number, pred: (u: number) => boolean, step = 1): [number, number][] {
  const out: [number, number][] = [];
  let a: number | null = null;
  for (let u = u0; u < u1; u += step) {
    if (pred(u)) {
      if (a === null) a = u;
    } else if (a !== null) {
      out.push([a, u]);
      a = null;
    }
  }
  if (a !== null) out.push([a, u1]);
  return out;
}
function subtract(r: [number, number][], cuts: [number, number][]): [number, number][] {
  let cur = r;
  for (const [A, B] of cuts)
    cur = cur.flatMap(([a, b]): [number, number][] =>
      b <= A || a >= B
        ? [[a, b]]
        : [...(a < A ? ([[a, A]] as [number, number][]) : []), ...(b > B ? ([[B, b]] as [number, number][]) : [])],
    );
  return cur.filter(([a, b]) => b - a > 0.3);
}

export async function buildFiftyFun(renderer: THREE.WebGLRenderer): Promise<TrackWorld> {
  const group = new THREE.Group();
  group.name = 'area-fifty-fun';
  const above = new THREE.Group();
  above.name = 'above-ground';
  group.add(above);
  const base = new THREE.Group();
  base.name = 'base';
  group.add(base);
  const props = await loadFiftyFunProps(renderer);
  const mobile = matchMedia('(pointer: coarse)').matches;
  // above-ground and base batches; materials with a surface set get world box-projected UVs (tile metres)
  // perf pass 2026-11-24: base pieces 300 m of road (150 m cost many tiny draw calls), tinted surfaces shared
  const TILES = new Map<THREE.Material, number>();
  const BA = new SurfaceBatch(TILES, 500, undefined, 60, true),
    BB = new SurfaceBatch(TILES, 200, roadU, 300, true);
  const SURF = loadSurfaces(renderer, mobile);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  // ---------------------------------------------------------------- materials
  const rep = (t: THREE.Texture, a = true) => {
    t.anisotropy = a ? (mobile ? Math.min(4, maxAniso) : maxAniso) : 1;
    return t;
  };
  const decal = <T extends THREE.Material>(m: T, f = -1) => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = f;
    m.polygonOffsetUnits = f;
    return m;
  };
  const hazardTex = rep(MT.hazardTexture());
  const mats = {
    road: decal(MT.std(0xffffff, { map: rep(MT.asphaltTexture()), roughness: 0.9 })),
    sand: MT.std(0xffffff, { map: rep(MT.sandTexture()), roughness: 1 }),
    concrete: MT.std(0xffffff, { map: rep(MT.concreteTexture()), roughness: 0.92, side: THREE.DoubleSide }),
    floor: decal(MT.std(0xb9bcbf, { map: rep(MT.concreteTexture()), roughness: 0.7, metalness: 0.05 }), -0.5),
    ceiling: MT.std(0x4b4f55, { roughness: 0.95, side: THREE.DoubleSide, emissive: 0x262a30 }),
    steel: MT.std(PAL.steel, { roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }),
    darkSteel: MT.std(0x2b3036, { roughness: 0.5, metalness: 0.55, side: THREE.DoubleSide }),
    hazard: MT.std(0xffffff, { map: hazardTex, roughness: 0.6, side: THREE.DoubleSide }),
    hazardDecal: decal(MT.std(0xffffff, { map: hazardTex, roughness: 0.6 }), -2),
    barrier: MT.std(0xe9dcc8, { roughness: 0.85, side: THREE.DoubleSide }),
    stucco: MT.std(PAL.pink, { roughness: 0.9, side: THREE.DoubleSide }),
    stuccoT: MT.std(PAL.turquoise, { roughness: 0.9, side: THREE.DoubleSide }),
    shopCeiling: MT.std(0xf3e6d0, { roughness: 0.9, side: THREE.DoubleSide, emissive: 0x5a4a3a }),
    shopFloor: decal(MT.std(0xcfc4ae, { roughness: 0.8 }), -1),
    wood: MT.std(0x8a5a36, { roughness: 0.85 }),
    rock: MT.std(0xb06a42, { roughness: 1, flatShading: true }),
    rockDark: MT.std(0x8d5536, { roughness: 1, flatShading: true }),
    cactus: MT.std(0x4d7a3a, { roughness: 0.9 }),
    white: decal(MT.glow(new THREE.Color(0.85, 0.85, 0.8)), -2),
    yellowLine: decal(MT.std(0xe8b923, { roughness: 0.6 }), -2),
    checker: decal(new THREE.MeshBasicMaterial({ map: MT.checkerTexture(), toneMapped: false }), -2),
    chevron: decal(
      new THREE.MeshBasicMaterial({
        map: MT.chevronTexture(),
        toneMapped: false,
        transparent: true,
        depthWrite: false,
      }),
      -3,
    ),
    lightPanel: MT.glow(PAL.cool, 1.1),
    bulb: MT.glow(PAL.bulb, 1.3),
    lime: MT.glow(PAL.lime, 1.1, { side: THREE.DoubleSide }),
    red: MT.glow(PAL.red, 1.6),
    green: MT.glow(PAL.green, 1.2),
    dimRed: MT.glow(PAL.red, 0.035),
    dimGreen: MT.glow(PAL.green, 0.03),
    doorDark: MT.std(0x101215, { roughness: 1 }),
    shelfWood: MT.std(0xc79a66, { roughness: 0.8 }),
    shopWall: MT.std(0xf2e6cf, { roughness: 0.9, side: THREE.DoubleSide }),
    ufoLime: MT.glow(PAL.lime, 1.4),
    shelfBack: MT.std(0x5b3a22, { roughness: 0.9 }),
    partition: MT.std(0x9aa3ab, { roughness: 0.7, metalness: 0.15, side: THREE.DoubleSide }),
    roof: MT.std(0x3a4047, { roughness: 0.8, side: THREE.DoubleSide }),
    toolRed: MT.std(0xb3261e, { roughness: 0.45, metalness: 0.3 }),
    locker: MT.std(0x4f6d86, { roughness: 0.5, metalness: 0.4 }),
    paper: MT.std(0xf1efe8, { roughness: 0.9 }),
    black: MT.std(0x1b1d20, { roughness: 0.6 }),
    screen: MT.glow(new THREE.Color(0.35, 0.75, 1), 0.9),
    pipeYellow: MT.std(0xd8a21c, { roughness: 0.5, metalness: 0.3 }),
    pipeGreen: MT.std(0x3f6b4a, { roughness: 0.5, metalness: 0.3 }),
    busWhite: MT.std(0xe8e6df, { roughness: 0.5, metalness: 0.2 }),
    lampAmber: MT.glow(new THREE.Color(1, 0.75, 0.2), 1.6),
    lampLime: MT.glow(PAL.lime, 1.8),
    glass: new THREE.MeshStandardMaterial({
      color: 0xbfe8d8,
      roughness: 0.05,
      metalness: 0.1,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    liquid: new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.35, 1, 0.15).multiplyScalar(0.55),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      toneMapped: false,
    }),
    bus: MT.std(0x16181b, { roughness: 0.4, metalness: 0.3 }),
    // square picture were blended but still wrote depth, so they hid the glows and light pools behind them.
    // Cut out instead (alphaTest): the corners are simply not drawn.
    sign: new THREE.MeshBasicMaterial({
      map: MT.toxicSignTexture(),
      alphaTest: 0.5,
      toneMapped: false,
      side: THREE.DoubleSide,
    }),
  };
  // Real surfaces: Poly Haven sets, world box-projected at true scale (tile = metres per repeat).
  const shutterMat = MT.std(0xc4c8cc, { roughness: 1, metalness: 0.45, side: THREE.DoubleSide });
  const wallPaint = MT.std(0xa3b9c2, { roughness: 1, side: THREE.DoubleSide });
  const hopMat = MT.std(0xc4cad0, { roughness: 1, metalness: 0.25, side: THREE.DoubleSide });
  // desert grime along the foot, a painted stripe and amber reflectors on the guardrails.
  const cutWallMat = MT.std(0xffffff, { roughness: 1, side: THREE.DoubleSide });
  const grimeMat = MT.std(0xffffff, { roughness: 1, side: THREE.DoubleSide });
  const jointMat = MT.std(0x5e554c, { roughness: 1 });
  const railPaint = MT.std(0x2fa89e, { roughness: 0.7, side: THREE.DoubleSide });
  {
    const D = (m: THREE.Material, set: keyof typeof SURF, tile: number, normal = 1, albedo = true, color?: number) => {
      const sm = m as THREE.MeshStandardMaterial;
      dress(sm, SURF[set], normal, albedo);
      if (color !== undefined) sm.color.setHex(color);
      if (albedo) sm.roughness = 1;
      TILES.set(m, tile);
    };
    D(mats.road, 'asphalt', 8, 0.9, true, 0xb8aea6);
    D(mats.sand, 'sand', 22, 1.2, true, 0xf0c49a);
    D(mats.concrete, 'precast', 5, 1, true, 0xa9bfd6);
    D(mats.floor, 'hangarFloor', 10, 0.8, true, 0xd6d6d6);
    D(mats.ceiling, 'precast', 7, 0.5, true, 0x5c6670);
    D(mats.steel, 'plate', 2.4, 0.45, false);
    D(mats.darkSteel, 'plate', 2.4, 0.35, false);
    D(mats.barrier, 'precast', 2.5, 1.1, true, 0xeee2cc);
    D(cutWallMat, 'precast', 4, 1.2, true, 0xe2cba9);
    D(grimeMat, 'precast', 2, 1, true, 0xa47e58);
    D(mats.stucco, 'stucco', 3, 0.9, true, 0xf28aa4);
    D(mats.stuccoT, 'stucco', 3, 0.9, true, 0x56c4bb);
    D(mats.shopWall, 'stucco', 2.5, 0.6, true, 0xf6ead6);
    D(mats.busWhite, 'stucco', 3, 0.4, true, 0xf4f1ea);
    D(mats.partition, 'tin', 3.2, 1, true, 0xb9c2c9);
    D(mats.rock, 'rock', 10, 1.2, true, 0xe08a5c);
    D(mats.rockDark, 'rock', 7, 1.2, true, 0xb06a46);
    D(mats.shopFloor, 'hangarFloor', 1.2, 0.5, false, 0xffffff);
    {
      const el = document.createElement('canvas');
      el.width = el.height = 128;
      const c = el.getContext('2d')!;
      c.fillStyle = '#efe4cf';
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = '#2e9d95';
      c.fillRect(0, 0, 64, 64);
      c.fillRect(64, 64, 64, 64);
      const t = new THREE.CanvasTexture(el);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      (mats.shopFloor as THREE.MeshStandardMaterial).map = t;
      (mats.shopFloor as THREE.MeshStandardMaterial).roughness = 0.55;
    }
    D(shutterMat, 'shutter', 3, 1, true, 0xd2d6da);
    D(hopMat, 'plate', 1.6, 0.9, true, 0xc8ced4);
    D(wallPaint, 'precast', 5, 0.6, false);
  }
  const pmg = new THREE.PMREMGenerator(renderer);
  const env = pmg.fromScene(new RoomEnvironment(), 0.04).texture;
  pmg.dispose();
  const shiny = (c: number, metal = 0.55, rough = 0.3, k = 0.8) => {
    const m = MT.std(c, { roughness: rough, metalness: metal });
    m.envMap = env;
    m.envMapIntensity = k;
    return m;
  };
  // Metals and glossy paint reflect a soft studio environment (without one, metal reads as black).
  {
    for (const [m, k] of [
      [mats.steel, 0.7],
      [mats.darkSteel, 0.55],
      [mats.partition, 0.45],
      [shutterMat, 0.5],
      [mats.glass, 1],
      [mats.locker, 0.6],
      [mats.toolRed, 0.5],
      [mats.pipeYellow, 0.5],
      [mats.pipeGreen, 0.5],
      [mats.busWhite, 0.35],
      [mats.bus, 0.6],
      [mats.roof, 0.3],
    ] as const) {
      const sm = m as THREE.MeshStandardMaterial;
      sm.envMap = env;
      sm.envMapIntensity = k;
      sm.needsUpdate = true;
    }
  }
  // Contact shadows: soft dark gradients up the base of walls and across the floor beside them.
  const aoWall = aoMaterial(0.6),
    aoFloorR = aoMaterial(0.55, true),
    aoFloorL = aoMaterial(0.55, true);
  {
    const t = aoFloorL.alphaMap!.clone();
    t.repeat.set(-1, 1);
    t.offset.set(1, 0);
    t.needsUpdate = true;
    aoFloorL.alphaMap = t;
  }
  /** Contact shadow along a wall at `lat` (side +1 = left wall, -1 = right wall), on the wall and the floor. */
  const contact = (
    B: { add(m: THREE.Material, g: THREE.BufferGeometry): void },
    u0: number,
    u1: number,
    lat: (u: number) => number,
    side: 1 | -1,
    h = 2.2,
    w = 1.8,
    floorY: (u: number) => number = E,
  ) => {
    if (h > 0)
      B.add(
        aoWall,
        wall(
          MAIN,
          u0,
          u1,
          (u) => lat(u) - side * 0.04,
          floorY,
          (u) => floorY(u) + h,
          { step: 1, uScale: 1, vScale: h },
        ),
      );
    if (side > 0)
      B.add(
        aoFloorL,
        strip(MAIN, u0, u1, lat, (u) => lat(u) - w, floorY, { step: 1, lift: 0.03 }),
      );
    else
      B.add(
        aoFloorR,
        strip(MAIN, u0, u1, (u) => lat(u) + w, lat, floorY, { step: 1, lift: 0.03 }),
      );
  };
  const railPanelTex = (() => {
    const el = document.createElement('canvas');
    el.width = 512;
    el.height = 128;
    const c = el.getContext('2d')!;
    const g = c.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#9aa4ad');
    g.addColorStop(0.55, '#7f8992');
    g.addColorStop(1, '#5c656d');
    c.fillStyle = g;
    c.fillRect(0, 0, 512, 128);
    // a pressed rib along the panel and its shadow
    c.fillStyle = 'rgba(255,255,255,.14)';
    c.fillRect(0, 50, 512, 3);
    c.fillStyle = 'rgba(0,0,0,.16)';
    c.fillRect(0, 53, 512, 4);
    // panel joint (both edges, so it tiles) and bolt heads beside it
    c.fillStyle = 'rgba(20,24,28,.55)';
    c.fillRect(0, 0, 4, 128);
    c.fillRect(508, 0, 4, 128);
    c.fillStyle = 'rgba(30,34,38,.6)';
    for (const x of [14, 498])
      for (const y of [22, 100]) {
        c.beginPath();
        c.arc(x, y, 4, 0, Math.PI * 2);
        c.fill();
      }
    const t = new THREE.CanvasTexture(el);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = mobile ? Math.min(4, maxAniso) : maxAniso;
    return t;
  })();
  const railFlat = new THREE.MeshBasicMaterial({
    map: railPanelTex,
    color: new THREE.Color(0.62, 0.62, 0.62),
    side: THREE.DoubleSide,
  });
  const railHazardFlat = new THREE.MeshBasicMaterial({
    map: hazardTex,
    color: new THREE.Color(0.82, 0.82, 0.82),
    side: THREE.DoubleSide,
  });
  const railCapFlat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6b747c), side: THREE.DoubleSide });
  const balconyGlass = new THREE.MeshBasicMaterial({
    color: 0xbfe8d8,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  /** Rail height 1.2 m: the panel texture spans it top to bottom, one panel every 3 m along the rail. */
  const RAIL_PANEL = { step: 1, uScale: 3, vScale: 1.2 };
  // Light pools: soft additive glows on the floor under the ceiling lights.
  const poolMat = (() => {
    const el = document.createElement('canvas');
    el.width = el.height = 128;
    const c = el.getContext('2d')!;
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(el);
    return new THREE.MeshBasicMaterial({
      map: t,
      color: new THREE.Color(1, 0.93, 0.8).multiplyScalar(0.22),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
  })();
  const chevronMap = mats.chevron.map!;
  const halos: Array<{ x: number; y: number; z: number; color: THREE.Color; size: number; blink?: number }> = [];
  const baseHalos: typeof halos = [];
  const deco = new THREE.Group();
  deco.name = 'asset-props';
  const baseDeco = new THREE.Group();
  baseDeco.name = 'base-props';
  above.add(deco);
  base.add(baseDeco);
  const ads = buildBillboards(renderer, mobile);
  /** The gift shop's plushies (20,000 triangles): only drawn on the way into the shop (see update). */
  let plushMesh: THREE.InstancedMesh | null = null;

  const put = (
    name: PropName,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    yaw: number,
    fit: (s: THREE.Vector3) => number | THREE.Vector3,
    spin = 0,
  ) => {
    const p = props.get(name);
    if (!p) return null;
    const m = new THREE.Mesh(p.geo, p.mat);
    m.name = name;
    const k = fit(p.size);
    if (typeof k === 'number') m.scale.setScalar(k);
    else m.scale.copy(k);
    m.rotation.y = spin;
    const o = new THREE.Group();
    o.position.set(x, y, z);
    o.rotation.y = yaw;
    o.add(m);
    parent.add(o);
    return { o, m, size: p.size, k: typeof k === 'number' ? k : k.x };
  };
  type Copy = { x: number; y: number; z: number; yaw: number; s: THREE.Vector3; c?: THREE.Color };
  const copy = (x: number, y: number, z: number, yaw: number, s: number | THREE.Vector3, c?: THREE.Color): Copy => ({
    x,
    y,
    z,
    yaw,
    s: typeof s === 'number' ? new THREE.Vector3(s, s, s) : s,
    c,
  });
  /**
   * Perf: all copies of a prop in one InstancedMesh (one draw call). Sets placed in the base get the road stations
   * they stand beside, so the base culling hides them like the merged batches (see "perf: base culling").
   */
  const many = (name: PropName, parent: THREE.Object3D, list: Copy[], mat?: THREE.Material) => {
    const p = props.get(name);
    if (!p || !list.length) return null;
    const im = new THREE.InstancedMesh(p.geo, mat ?? p.mat, list.length);
    const q = new THREE.Quaternion(),
      Y = new THREE.Vector3(0, 1, 0),
      m4 = new THREE.Matrix4(),
      v = new THREE.Vector3();
    list.forEach((c, i) => {
      m4.compose(v.set(c.x, c.y, c.z), q.setFromAxisAngle(Y, c.yaw), c.s);
      im.setMatrixAt(i, m4);
      if (c.c) im.setColorAt(i, c.c);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.name = name;
    parent.add(im);
    if (parent === baseDeco) {
      let u0 = Infinity,
        u1 = -Infinity;
      for (const c of list) {
        const u = roadU(c.x, c.y + 4, c.z);
        u0 = Math.min(u0, u);
        u1 = Math.max(u1, u);
      }
      im.userData.cullU = [u0 - 20, u1 + 20];
    }
    return im;
  };
  const carPaintMat = (() => {
    const p = props.get('retro-car');
    if (!p) return null;
    const m = (p.mat as THREE.MeshStandardMaterial).clone();
    // vertex shader (the fragment gets USE_COLOR and vColor), so this block never compiled. Test USE_COLOR.
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <color_fragment>',
        `
#ifdef USE_COLOR
 {vec3 c=diffuseColor.rgb;vec4 K=vec4(0.,-1./3.,2./3.,-1.);
  vec4 P=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 Q=mix(vec4(P.xyw,c.r),vec4(c.r,P.yzx),step(P.x,c.r));
  float d=Q.x-min(Q.w,Q.y);vec3 h=vec3(abs(Q.z+(Q.w-Q.y)/(6.*d+1e-10)),d/(Q.x+1e-10),Q.x);
  h.x=fract(h.x+vColor.x);h.y=clamp(h.y*vColor.y,0.,1.);h.z*=vColor.z;
  diffuseColor.rgb=h.z*mix(vec3(1.),clamp(abs(fract(h.xxx+vec3(1.,2./3.,1./3.))*6.-3.)-1.,0.,1.),h.y);}
#endif`,
      );
    };
    m.customProgramCacheKey = () => 'fiftyfun-car-paint';
    return m;
  })();
  const CAR_PAINT = [
    [0.52, 1.1, 0.95],
    [0.13, 1.2, 0.7],
    [0, 0.22, 1.25],
    [-0.17, 1, 0.75],
    [-0.42, 1.2, 1.1],
    [0, 1, 1],
  ].map(([h, sa, v]) => new THREE.Color(h, sa, v));
  const CAR_WRECK = new THREE.Color(-0.43, 0.65, 0.45);
  const CAR_K = (() => {
    const p = props.get('retro-car');
    return p ? 5.2 / p.size.x : 0;
  })();
  const cars: Copy[] = [];
  const car = (x: number, y: number, z: number, yaw: number, paint: THREE.Color, standIn: () => void) => {
    if (CAR_K) cars.push(copy(x, y, z, yaw + Math.PI / 2, CAR_K, paint));
    else standIn();
  };

  // ---------------------------------------------------------------- where everything is
  const US = M.shelfWall,
    UE = L.CLIMB_END;
  /** First station on the climb where the tunnel's ceiling would break the desert surface: the open cut starts. */
  let trapDoor: { panel: THREE.Group; hd2: number; sgnOut: number } | null = null;
  let uCut = UE;
  for (let u = L.CLIMB_START; u < UE; u += 0.5)
    if (E(u) + TUNNEL_H > -0.3) {
      uCut = u;
      break;
    }
  const roomHull = (u0: number, u1: number, extra: P2[] = []) => {
    const pts: P2[] = [...extra];
    for (let u = u0; u <= u1; u += 2) {
      const w = half(u) + L.RAIL_OFFSET + ROOM_PAD;
      for (const s of [-1, 1]) {
        const p = MAIN.pointAt(u, s * w);
        pts.push({ x: p.x, z: p.z });
      }
    }
    return hull(pts);
  };
  const hullA = roomHull(M.bayA, M.passage - 30);
  const deckPts: P2[] = [];
  for (let u = L.DECK_START_U; u < L.MERGE_END_U; u += 3)
    for (const s of [-1, 1]) {
      const p = DECK.pointAt(u, s * (L.HALF_DECK + ROOM_PAD));
      deckPts.push({ x: p.x, z: p.z });
    }
  const hullHall = roomHull(M.forkApproach - 6, M.deconTurn, deckPts);
  const ROOMS = [
    { id: 'bay-a', h: hullA, u0: M.bayA - 60, u1: M.passage + 20 },
    { id: 'hall', h: hullHall, u0: M.passage, u1: M.decon + 20 },
  ];
  /** Which part of the base a station is in: 'room id', 'tunnel', 'cut' (open trench), or null above ground. */
  const zoneAt = (u: number): string | null => {
    if (u < US || u >= UE) return null;
    const p = MAIN.at(u);
    for (const r of ROOMS) if (u >= r.u0 && u <= r.u1 && inHull(r.h, { x: p.x, z: p.z })) return r.id;
    return u >= uCut ? 'cut' : 'tunnel';
  };
  const zones = new Map<number, string | null>();
  const zone = (u: number) => {
    const k = Math.round(u * 2) / 2;
    let z = zones.get(k);
    if (z === undefined) {
      z = zoneAt(k);
      zones.set(k, z);
    }
    return z;
  };

  // The mesa that hides the corkscrew Descent: centred on the corkscrew, just covering it and the stockroom's back.
  const screwC = MAIN.pointAt(M.descent + 20, -42);
  const MESA_R = L.HALF_TUNNEL + L.RAIL_OFFSET + 42 + 5;

  // ---------------------------------------------------------------- desert floor (one-sided, with holes for the mesa and the cut)
  let minX = 1e9,
    maxX = -1e9,
    minZ = 1e9,
    maxZ = -1e9;
  for (let u = 0; u < LEN; u += 10) {
    const p = MAIN.at(u);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  {
    const pad = 700,
      cx = (minX + maxX) / 2,
      cz = (minZ + maxZ) / 2,
      w = maxX - minX + pad * 2,
      d = maxZ - minZ + pad * 2;
    const shape = new THREE.Shape();
    shape.moveTo(cx - w / 2, -(cz + d / 2));
    shape.lineTo(cx + w / 2, -(cz + d / 2));
    shape.lineTo(cx + w / 2, -(cz - d / 2));
    shape.lineTo(cx - w / 2, -(cz - d / 2));
    shape.closePath();
    const mesaHole = new THREE.Path();
    mesaHole.absarc(screwC.x, -screwC.z, MESA_R - 1.5, 0, Math.PI * 2, true);
    shape.holes.push(mesaHole);
    // the open cut: along the outside of both trench walls
    const cut = new THREE.Path();
    const edge: P2[] = [];
    for (let u = uCut - 1; u <= UE + 1; u += 2) {
      const p = MAIN.pointAt(u, railL(u) + 0.4);
      edge.push({ x: p.x, z: -p.z });
    }
    for (let u = UE + 1; u >= uCut - 1; u -= 2) {
      const p = MAIN.pointAt(u, railR(u) - 0.4);
      edge.push({ x: p.x, z: -p.z });
    }
    cut.moveTo(edge[0].x, edge[0].z);
    for (const q of edge.slice(1)) cut.lineTo(q.x, q.z);
    cut.closePath();
    shape.holes.push(cut);
    const g = new THREE.ShapeGeometry(shape, 24);
    g.rotateX(-Math.PI / 2);
    g.translate(0, -0.06, 0);
    const m = new THREE.Mesh(boxUV(g, 22), mats.sand);
    m.name = 'desert-floor';
    above.add(m);
  }

  // ---------------------------------------------------------------- road surfaces (the whole lap, following the elevation)
  const shopFront = M.shopDoor - L.SHOP_FACADE_DEPTH; // the model's front (uniform scale)
  // door frame. The model's porch roof sticks out past the frame, so the rails now run on until they tuck
  // into the front of the frame's pillars (native z ~4.5, measured).
  const shopRailEnd = (shopFront + M.shopDoor) / 2 - SHOP_FRAME_PILLAR_FRONT_NATIVE * SHOP_SCALE;
  for (const [a, b] of [
    [0, US],
    [US, UE],
    [UE, LEN],
  ] as const) {
    const BX = a === US ? BB : BA;
    BX.add(
      mats.road,
      strip(
        MAIN,
        a,
        b,
        (u) => half(u),
        (u) => -half(u),
        E,
        { step: 2, vScale: 6, lift: 0.02 },
      ),
    );
  }
  // Lane paint above ground: white edge lines, dashed yellow centre line on the highway.
  for (const [a, b] of [
    [0, shopFront - 4],
    [UE, LEN],
  ] as const) {
    BA.add(
      mats.white,
      strip(
        MAIN,
        a,
        b,
        (u) => half(u) - 0.3,
        (u) => half(u) - 0.55,
        E,
        { step: 2, lift: 0.035 },
      ),
    );
    BA.add(
      mats.white,
      strip(
        MAIN,
        a,
        b,
        (u) => -half(u) + 0.55,
        (u) => -half(u) + 0.3,
        E,
        { step: 2, lift: 0.035 },
      ),
    );
    for (let d = a + 4; d < b - 4; d += 10)
      BA.add(mats.yellowLine, strip(MAIN, d, d + 4.5, constant(0.15), constant(-0.15), E, { step: 2.25, lift: 0.035 }));
  }
  // Underground shoulders: concrete from the road edge out to each wall, so nothing shows through beside the road.
  BB.add(
    mats.floor,
    strip(MAIN, US - 1, UE, railL, (u) => half(u) - 0.05, E, { step: 1, lift: 0.012 }),
  );
  BB.add(
    mats.floor,
    strip(MAIN, US - 1, UE, (u) => -half(u) + 0.05, railR, E, { step: 1, lift: 0.012 }),
  );
  // Underground: yellow lane edges and a dashed white centre line.
  for (let d = US + 8; d < UE - 4; d += 12)
    BB.add(mats.white, strip(MAIN, d, d + 4, constant(0.12), constant(-0.12), E, { step: 2, lift: 0.035 }));
  // Edge strips (2026-11-06): drawn exactly over the sim's 1 m edge-slowdown zone (CURB_ZONE), which also
  // applies while scraping a wall. Above ground a faded shoulder band; underground yellow/black hazard blocks.
  {
    const shoulder = decal(MT.std(0xc9a77a, { roughness: 0.95 }), -1);
    for (const [a, b] of [
      [0, shopFront - 4],
      [UE, LEN],
    ] as const) {
      BA.add(
        shoulder,
        strip(
          MAIN,
          a,
          b,
          (u) => half(u),
          (u) => half(u) - CURB_ZONE,
          E,
          { step: 2, lift: 0.03 },
        ),
      );
      BA.add(
        shoulder,
        strip(
          MAIN,
          a,
          b,
          (u) => -half(u) + CURB_ZONE,
          (u) => -half(u),
          E,
          { step: 2, lift: 0.03 },
        ),
      );
    }
    const hazardDark = decal(MT.std(0x1c1c1e, { roughness: 0.8 }), -2);
    for (let d = US + 2, i = 0; d < UE - 2; d += 2, i++) {
      const m = i % 2 ? hazardDark : mats.yellowLine,
        e = Math.min(d + 2, UE - 2);
      BB.add(
        m,
        strip(
          MAIN,
          d,
          e,
          (u) => half(u),
          (u) => half(u) - CURB_ZONE,
          E,
          { step: 2, lift: 0.036 },
        ),
      );
      BB.add(
        m,
        strip(
          MAIN,
          d,
          e,
          (u) => -half(u) + CURB_ZONE,
          (u) => -half(u),
          E,
          { step: 2, lift: 0.036 },
        ),
      );
    }
  }
  // start/finish line
  BA.add(
    mats.checker,
    strip(
      MAIN,
      -1.5,
      1.5,
      (u) => half(u),
      (u) => -half(u),
      E,
      { step: 3, vScale: 3, lift: 0.04 },
    ),
  );

  // ---------------------------------------------------------------- above-ground guardrails (low painted barriers)
  const RAIL_H = 1.1;
  for (const [a, b] of [
    [0, shopRailEnd],
    [UE, LEN],
  ] as const)
    for (const lat of [railL, railR]) {
      BA.add(
        mats.barrier,
        wall(MAIN, a, b, lat, E, (u) => E(u) + RAIL_H, { step: 2 }),
      );
      BA.add(
        mats.barrier,
        strip(
          MAIN,
          a,
          b,
          lat === railL ? (u) => lat(u) + 0.3 : lat,
          lat === railL ? lat : (u) => lat(u) - 0.3,
          (u) => E(u) + RAIL_H,
          { step: 2 },
        ),
      );
      // road-facing dressing, just proud of the face: grime along the foot, a painted stripe under the top,
      // panel joints every 3 m and an amber reflector every 9 m
      const sd = lat === railL ? -1 : 1,
        face = (o: number) => (u: number) => lat(u) + sd * o;
      BA.add(
        grimeMat,
        wall(MAIN, a, b, face(0.012), E, (u) => E(u) + 0.24, { step: 2 }),
      );
      BA.add(
        railPaint,
        wall(
          MAIN,
          a,
          b,
          face(0.014),
          (u) => E(u) + 0.8,
          (u) => E(u) + 0.9,
          { step: 2 },
        ),
      );
      for (let u = Math.ceil(a / 3) * 3; u < b; u += 3) {
        const hd = MAIN.headingAt(u),
          q = MAIN.pointAt(u, lat(u) + sd * 0.01);
        BA.add(jointMat, box(0.05, RAIL_H + 0.01, 0.05, q.x, E(u), q.z, hd));
        if (Math.round(u / 3) % 3 === 0) {
          const r = MAIN.pointAt(u + 1.5, lat(u + 1.5) + sd * 0.03);
          BA.add(mats.lampAmber, box(0.05, 0.09, 0.2, r.x, E(u + 1.5) + 0.94, r.z, hd));
        }
      }
    }

  // ---------------------------------------------------------------- start/finish: the Fifty-Fun gate
  const h0 = MAIN.headingAt(0),
    gc = MAIN.pointAt(0, 0);
  {
    const k = (L.HALF_HWY + L.RAIL_OFFSET + 0.35) / GATE_OPENING_HALF;
    const g = put('fifty-fun-gate', deco, gc.x, 0, gc.z, h0, () => k);
    if (g) {
      halos.push({ x: gc.x, y: 16.5 * k, z: gc.z, color: PAL.lime, size: 18 });
    } else {
      const gl = L.HALF_HWY + L.RAIL_OFFSET + 2.2;
      for (const s of [-1, 1]) {
        const p = MAIN.pointAt(0, s * gl);
        BA.add(mats.stuccoT, box(3.6, 20, 3.6, p.x, 0, p.z, h0));
      }
      BA.add(mats.stucco, box(gl * 2 + 3.6, 2.6, 3.2, gc.x, 18, gc.z, h0));
      halos.push({ x: gc.x, y: 22, z: gc.z, color: PAL.lime, size: 14 });
    }
  }

  {
    const uc = (shopFront + M.shopDoor) / 2,
      c = MAIN.pointAt(uc, 0),
      hd = MAIN.headingAt(uc);
    const g = put('gift-shop', deco, c.x, 0, c.z, hd, () => SHOP_SCALE, Math.PI);
    if (!g) {
      for (const s of [-1, 1]) {
        const p = MAIN.pointAt(uc, s * (railL(uc) + 5));
        BA.add(mats.stucco, box(10, 9, M.shopDoor - shopFront, p.x, 0, p.z, hd));
      }
      BA.add(mats.stuccoT, box(railL(uc) * 2 + 20, 2.5, M.shopDoor - shopFront, c.x, 9, c.z, hd));
    }
    // behind the frame (half-open walls into the wings, stray floor faces) is removed and lined in code.
    if (g) {
      const src = g.m.geometry.index ? g.m.geometry.toNonIndexed() : g.m.geometry.clone();
      const pa = src.getAttribute('position'),
        na = src.getAttribute('normal'),
        ua = src.getAttribute('uv');
      const keep: number[] = [];
      for (let t = 0; t < pa.count; t += 3) {
        let x = 0,
          y = 0,
          z = 0;
        for (let k = 0; k < 3; k++) {
          x += pa.getX(t + k);
          y += pa.getY(t + k);
          z += pa.getZ(t + k);
        }
        x /= 3;
        y /= 3;
        z /= 3;
        const inPassage = Math.abs(x) < L.SHOP_FRAME_HALF_NATIVE + 0.25 && y < 3.6 && z < SHOP_FRAME_BACK_NATIVE,
          floor = Math.abs(x) < L.SHOP_FRAME_HALF_NATIVE && y < 0.08;
        if (!(inPassage || floor)) keep.push(t, t + 1, t + 2);
      }
      const ng = new THREE.BufferGeometry();
      for (const [name, attr] of [
        ['position', pa],
        ['normal', na],
        ['uv', ua],
      ] as const) {
        if (!attr) continue;
        const sz = attr.itemSize,
          arr = new Float32Array(keep.length * sz);
        keep.forEach((v, i) => {
          for (let k = 0; k < sz; k++) arr[i * sz + k] = attr.getComponent(v, k);
        });
        ng.setAttribute(name, new THREE.BufferAttribute(arr, sz));
      }
      g.m.geometry = ng;
    }
    // Interior: a clean passage along the rails from the back of the door frame, flush with the frame's inner
    // faces (the road is pinched to the frame), widening to the shop's 12 m behind the facade.
    const FB = uc - SHOP_FRAME_BACK_NATIVE * SHOP_SCALE;
    const a = FB,
      b = L.SHELF_WALL.u,
      SK = 4.5,
      SKIN_H = 12;
    const outL = (u: number) => railL(u) + SK,
      outR = (u: number) => railR(u) - SK;
    BA.add(mats.shopFloor, strip(MAIN, a, b, railL, railR, E, { step: 1, lift: 0.03 }));
    for (const [lat, sd] of [
      [railL, 1],
      [railR, -1],
    ] as const) {
      BA.add(
        mats.shopWall,
        wall(MAIN, a, b, lat, E, (u) => E(u) + SHOP_H, { step: 1 }),
      );
      contact(BA, a, b, lat, sd, 2.6, 1.6);
      BA.add(
        mats.stuccoT,
        wall(
          MAIN,
          a,
          b,
          (u) => lat(u) - sd * 0.03,
          E,
          (u) => E(u) + 1.1,
          { step: 1 },
        ),
      );
      BA.add(
        mats.stucco,
        wall(
          MAIN,
          a,
          b,
          (u) => lat(u) - sd * 0.03,
          (u) => E(u) + SHOP_H - 0.35,
          (u) => E(u) + SHOP_H,
          { step: 1 },
        ),
      );
    }
    BA.add(
      mats.shopCeiling,
      strip(MAIN, a, b, railL, railR, (u) => E(u) + SHOP_H, { step: 1 }),
    );
    // between the frame's pillars and the clean interior. The interior's walls, skirting and ceiling now start
    // just behind the pillars' front trim, so the frame tucks over them.
    {
      const d0 = uc - SHOP_DOOR_LINING_NATIVE * SHOP_SCALE,
        d1 = a + 0.05;
      for (const [lat, sd] of [
        [railL, 1],
        [railR, -1],
      ] as const) {
        BA.add(
          mats.shopWall,
          wall(
            MAIN,
            d0,
            d1,
            lat,
            (u) => E(u) - 0.05,
            (u) => E(u) + SHOP_H,
            { step: 0.5 },
          ),
        );
        contact(BA, d0, d1 + 0.95, lat, sd, 2.6, 1.6);
        BA.add(
          mats.stuccoT,
          wall(
            MAIN,
            d0,
            d1,
            (u) => lat(u) - sd * 0.03,
            E,
            (u) => E(u) + 1.1,
            { step: 0.5 },
          ),
        );
      }
      BA.add(
        mats.shopCeiling,
        strip(MAIN, d0, d1, railL, railR, (u) => E(u) + SHOP_H, { step: 0.5 }),
      );
    }
    // Outer shell from inside the model to the mesa: no gap of open desert between the shop and its rooms.
    {
      const s0 = M.shopDoor - 1,
        s1 = b;
      BA.add(mats.stuccoT, wall(MAIN, s0, s1, outL, constant(-0.1), constant(SKIN_H), { step: 1 }));
      BA.add(mats.stuccoT, wall(MAIN, s0, s1, outR, constant(-0.1), constant(SKIN_H), { step: 1 }));
      BA.add(mats.barrier, strip(MAIN, s0, s1, outL, outR, constant(SKIN_H), { step: 1 }));
      BA.add(
        mats.stucco,
        wall(MAIN, s0, s1, (u) => outL(u) + 0.05, constant(SKIN_H - 1.2), constant(SKIN_H), { step: 1 }),
      );
      BA.add(
        mats.stucco,
        wall(MAIN, s0, s1, (u) => outR(u) - 0.05, constant(SKIN_H - 1.2), constant(SKIN_H), { step: 1 }),
      );
      // back end: two side pieces and a header over the tunnel mouth
      const hd = MAIN.headingAt(s1);
      for (const sd of [-1, 1]) {
        const lat = sd > 0 ? railL(s1) + SK / 2 : railR(s1) - SK / 2,
          q = MAIN.pointAt(s1, lat);
        BA.add(mats.stuccoT, box(SK + 0.2, SKIN_H + 0.1, 0.5, q.x, -0.1, q.z, hd));
      }
      const q = MAIN.pointAt(s1, 0);
      BA.add(mats.stuccoT, box(railL(s1) - railR(s1) + 0.4, SKIN_H - SHOP_H, 0.5, q.x, SHOP_H, q.z, hd));
    }
    for (const l of [-3, 3])
      BA.add(
        mats.lightPanel,
        strip(MAIN, a + 1, b - 1, constant(l + 0.4), constant(l - 0.4), (u) => E(u) + SHOP_H - 0.05, { step: 1 }),
      );
    for (let u = a + 3; u < b - 2; u += 5)
      for (const l of [-3, 3])
        BA.add(
          poolMat,
          strip(MAIN, u - 3, u + 3, constant(l + 3), constant(l - 3), E, { step: 3, vScale: 6, lift: 0.04 }),
        );
    // Shelves of souvenirs along both walls (stand-ins: wooden shelving), the counter on the left.
    const rnd = mulberry32(51);
    const plushSpots: THREE.Matrix4[] = [];
    // Proper shelving units: dark back panel, side uprights and pale boards the plushies sit on.
    const SHELF_YS = [0.15, 1.3, 2.5, 3.7];
    // Things on the shelves (the owner: too many plushies). Plushies stay the most common; the rest are easy shapes:
    // a UFO toy (saucer with a glowing dome), a snow globe (a saucer under glass) and an alien mug.
    const addItem = (
      kind: 'plush' | 'ufo' | 'globe' | 'mug',
      x: number,
      y: number,
      z: number,
      yaw: number,
      scale = 1.1,
    ) => {
      if (kind === 'plush') {
        plushSpots.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(x, y, z),
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
            new THREE.Vector3(1, 1, 1).multiplyScalar(scale),
          ),
        );
        return;
      }
      if (kind === 'ufo') {
        BA.add(mats.steel, place(new THREE.CylinderGeometry(0.3, 0.3, 0.07, 18).translate(0, 0.035, 0), x, y, z, yaw));
        BA.add(
          mats.ufoLime,
          place(
            new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2)
              .scale(1, 0.6, 1)
              .translate(0, 0.07, 0),
            x,
            y,
            z,
            yaw,
          ),
        );
        BA.add(
          mats.steel,
          place(new THREE.TorusGeometry(0.26, 0.02, 5, 16).rotateX(Math.PI / 2).translate(0, 0.07, 0), x, y, z, yaw),
        );
      } else if (kind === 'globe') {
        BA.add(mats.wood, place(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 14).translate(0, 0.05, 0), x, y, z, yaw));
        BA.add(mats.glass, place(new THREE.SphereGeometry(0.26, 14, 10).translate(0, 0.36, 0), x, y, z, yaw));
        BA.add(mats.steel, place(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 12).translate(0, 0.3, 0), x, y, z, yaw));
        BA.add(mats.ufoLime, place(new THREE.SphereGeometry(0.05, 8, 6).translate(0, 0.33, 0), x, y, z, yaw));
      } else {
        BA.add(
          mats.stuccoT,
          place(new THREE.CylinderGeometry(0.14, 0.14, 0.34, 12).translate(0, 0.17, 0), x, y, z, yaw),
        );
        BA.add(
          mats.busWhite,
          place(
            new THREE.TorusGeometry(0.08, 0.022, 6, 10).rotateY(Math.PI / 2).translate(0.16, 0.17, 0),
            x,
            y,
            z,
            yaw,
          ),
        );
        BA.add(mats.ufoLime, place(new THREE.CircleGeometry(0.1, 14).translate(0, 0.2, 0.145), x, y, z, yaw));
      }
    };
    // Owner: sections of alike merchandise, not a pattern. Each shelving unit holds one kind, in runs of units.
    const SECTIONS = [
      'plush',
      'plush',
      'plush',
      'ufo',
      'ufo',
      'globe',
      'globe',
      'mug',
      'mug',
      'plush',
      'plush',
      'ufo',
      'ufo',
      'globe',
      'mug',
      'mug',
    ] as const;
    const pickItem = (_level: number, k: number): 'plush' | 'ufo' | 'globe' | 'mug' => SECTIONS[k % SECTIONS.length];
    const shelf = (u0: number, u1: number, side: 1 | -1, start: number) => {
      let unit = start;
      for (let u = u0; u < u1; u += 3.2, unit++) {
        const wl = Math.abs(side > 0 ? railL(u + 1.5) : railR(u + 1.5)),
          lat = side * (wl - 0.6),
          p = MAIN.pointAt(u + 1.5, lat),
          hd2 = MAIN.headingAt(u + 1.5);
        const back = MAIN.pointAt(u + 1.5, side * (wl - 0.08));
        BA.add(mats.shelfBack, box(0.12, 4.6, 3, back.x, 0, back.z, hd2));
        for (const du of [-1.45, 1.45]) {
          const q = MAIN.pointAt(u + 1.5 + du, lat);
          BA.add(mats.shelfWood, box(1.1, 4.6, 0.1, q.x, 0, q.z, hd2));
        }
        for (const y of [...SHELF_YS, 4.55]) BA.add(mats.shelfWood, box(1.1, 0.07, 2.9, p.x, y - 0.07, p.z, hd2));
        SHELF_YS.slice(1).forEach((y, level) => {
          for (let i = 0; i < 2; i++) {
            const q = MAIN.pointAt(u + 0.9 + i * 1.3, lat),
              kind = pickItem(level + 1, unit);
            const yaw = hd2 - (side * Math.PI) / 2 + (rnd() - 0.5) * 0.6;
            addItem(kind, q.x, y, q.z, yaw, kind === 'plush' ? 1.1 : 1);
          }
        });
      }
    };
    shelf(M.shopDoor + 2, M.counter - 1, 1, 0);
    shelf(M.shopDoor + 2, M.stockroom - 1, -1, 5);
    {
      const u = M.counter + 3,
        p = MAIN.pointAt(u, railL(u) - 1.2);
      BA.add(mats.stuccoT, box(1.6, 1.2, 6, p.x, 0, p.z, MAIN.headingAt(u)));
      BA.add(mats.wood, box(1.8, 0.12, 6.2, p.x, 1.2, p.z, MAIN.headingAt(u)));
    }
    // Stockroom: crates stacked against both walls.
    for (let u = M.stockroom + 1; u < L.SHELF_WALL.u - 1; u += 2.6)
      for (const s of [-1, 1] as const) {
        const lat = s * (Math.abs(s > 0 ? railL(u) : railR(u)) - 0.9),
          p = MAIN.pointAt(u, lat),
          n = 1 + Math.floor(rnd() * 3);
        for (let i = 0; i < n; i++)
          BA.add(mats.wood, box(1.6, 1.5, 1.6, p.x, i * 1.5, p.z, MAIN.headingAt(u) + (rnd() - 0.5) * 0.3));
      }
    // The stockroom's shelf unit (the trap door). Its first PANEL_LEN metres are a hinged panel: pivot at the
    // stockroom end, it swings 80 degrees out of the road into the recess beside it and back, looping.
    {
      const u = L.SHELF_WALL.u,
        hd2 = MAIN.headingAt(u),
        w = railL(u) - railR(u);
      const a0 = u - 1,
        a1 = u + w - 1,
        PANEL_LEN = 3.8,
        lat = railR(u) - 0.7,
        boardLat = railR(u) + 0.15,
        shelfY = [1.4, 2.9, 4.4, 5.9, 7.4];
      const m0 = a0 + PANEL_LEN,
        len = a1 - m0,
        c = MAIN.pointAt((m0 + a1) / 2, lat);
      // static remainder: back panel, boards, and the things on them
      BA.add(mats.shelfBack, box(1.2, SHOP_H - 0.4, len, c.x, 0, c.z, hd2 + 0.08));
      for (const y of shelfY) {
        const q = MAIN.pointAt((m0 + a1) / 2, boardLat);
        BA.add(mats.shelfWood, box(0.9, 0.08, len - 0.3, q.x, y - 0.08, q.z, hd2 + 0.08));
      }
      shelfY.forEach((y, li) => {
        for (let k = 0; m0 + 1.2 + k * 2.1 < a1 - 1.2; k++) {
          const q = MAIN.pointAt(m0 + 1.2 + k * 2.1, boardLat);
          addItem(
            (['plush', 'ufo', 'plush', 'mug', 'plush'] as const)[li],
            q.x,
            y,
            q.z,
            hd2 + Math.PI / 2 + (rnd() - 0.5) * 0.6,
          );
        }
      });
      // the hinged panel, in its own group about the pivot
      const piv = MAIN.pointAt(a0, lat),
        panel = new THREE.Group();
      panel.position.set(piv.x, 0, piv.z);
      panel.name = 'stockroom-trapdoor';
      const pm = new THREE.Mesh(new THREE.BoxGeometry(1.2, SHOP_H - 0.4, PANEL_LEN), mats.shelfBack);
      pm.position.set(0, (SHOP_H - 0.4) / 2, PANEL_LEN / 2);
      panel.add(pm);
      for (const y of shelfY) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, PANEL_LEN - 0.3), mats.shelfWood);
        b.position.set(0.1, y - 0.04, PANEL_LEN / 2);
        panel.add(b);
      }
      bakeRigid(panel); // perf: one draw call per material
      above.add(panel);
      // which way it swings: the way that points out of the road (away from the centre line)
      const q0 = MAIN.pointAt(u, 0),
        q1 = MAIN.pointAt(u, -1),
        outX = q1.x - q0.x,
        outZ = q1.z - q0.z;
      const a80 = (Math.PI * 80) / 180;
      const sgnOut =
        [1, -1].find((s2) => {
          const ph = hd2 + s2 * a80;
          return Math.sin(ph) * outX + Math.cos(ph) * outZ > 0;
        }) ?? 1;
      trapDoor = { panel, hd2, sgnOut };
    }
    const plush = props.get('plush-alien');
    if (plush) {
      const im = new THREE.InstancedMesh(plush.geo, plush.mat, plushSpots.length);
      plushSpots.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.name = 'plush-aliens';
      above.add(im);
      plushMesh = im;
    } else
      for (const m of plushSpots) {
        const g2 = new THREE.SphereGeometry(0.28, 8, 6);
        g2.applyMatrix4(m);
        BA.add(mats.lime, g2);
      }
  }

  // ---------------------------------------------------------------- the mesa over the corkscrew
  // buttes. It is now a layered butte like them: scree apron, light and dark strata with ledges, a flat cap.
  {
    // how far out the rock may reach in each direction before it comes within 4 m of a road on the surface
    const reach = (a: number) => {
      for (let d = MESA_R; d < MESA_R * 1.7; d += 2) {
        const x = screwC.x + Math.cos(a) * d,
          z = screwC.z + Math.sin(a) * d,
          n = MAIN.nearest(x, z);
        if ((n.u < US || n.u >= UE) && n.distance < half(n.u) + L.RAIL_OFFSET + 4) return d - 2;
      }
      return MESA_R * 1.7;
    };
    const mg = DS.mesaGeometry(MESA_R, 28, 11, 3.7, reach);
    const cutShop = (g0: THREE.BufferGeometry) => {
      const pa = g0.getAttribute('position').array as Float32Array,
        keep: number[] = [];
      const inside = (x: number, y: number, z: number) => {
        if (y >= 11) return false;
        const n = MAIN.nearest(screwC.x + x, screwC.z + z, US, 60);
        return (
          n.u > M.shopDoor - 4 &&
          n.u < M.descent + 30 &&
          n.distance < railL(n.u) + (n.u < US + 1.5 ? 4 : 2) &&
          y < E(n.u) + TUNNEL_H + 1.5
        );
      };
      // so a long triangle with its centre outside reached in. Now its corners and edge middles count too.
      const W = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [1 / 3, 1 / 3, 1 / 3],
        [0.5, 0.5, 0],
        [0, 0.5, 0.5],
        [0.5, 0, 0.5],
      ];
      for (let i = 0; i < pa.length; i += 9) {
        const cut = W.some(([a, b, c]) =>
          inside(
            a * pa[i] + b * pa[i + 3] + c * pa[i + 6],
            a * pa[i + 1] + b * pa[i + 4] + c * pa[i + 7],
            a * pa[i + 2] + b * pa[i + 5] + c * pa[i + 8],
          ),
        );
        if (!cut) for (let k = 0; k < 9; k++) keep.push(pa[i + k]);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
      g.computeVertexNormals();
      return boxUV(g, 12);
    };
    const m = new THREE.Mesh(cutShop(mg.light), mats.rock);
    m.position.set(screwC.x, 0, screwC.z);
    m.name = 'mesa';
    above.add(m);
    const m2 = new THREE.Mesh(cutShop(mg.dark), mats.rockDark);
    m2.position.set(screwC.x, 0, screwC.z);
    m2.name = 'mesa';
    above.add(m2);
  }

  // ---------------------------------------------------------------- distant desert: buttes, rocks and cacti (instanced)
  const clear = (x: number, z: number, margin: number) => {
    const n = MAIN.nearest(x, z);
    if (n.distance < half(n.u) + L.RAIL_OFFSET + margin) return false;
    return Math.hypot(x - screwC.x, z - screwC.z) > MESA_R + margin;
  };
  {
    const r = mulberry32(2051);
    const rocks: THREE.Matrix4[] = [],
      cacti: THREE.Matrix4[] = [],
      buttes: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion(),
      Y = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < 900 && rocks.length < 160; i++) {
      const x = minX - 260 + r() * (maxX - minX + 520),
        z = minZ - 260 + r() * (maxZ - minZ + 520),
        s = 1 + r() * 3.5;
      if (!clear(x, z, 6 + s)) continue;
      q.setFromAxisAngle(Y, r() * 6.28);
      rocks.push(new THREE.Matrix4().compose(new THREE.Vector3(x, -0.3, z), q, new THREE.Vector3(s * 1.4, s * 0.8, s)));
    }
    for (let i = 0; i < 900 && cacti.length < 110; i++) {
      const x = minX - 220 + r() * (maxX - minX + 440),
        z = minZ - 220 + r() * (maxZ - minZ + 440),
        s = 0.8 + r() * 0.9;
      if (!clear(x, z, 5)) continue;
      q.setFromAxisAngle(Y, r() * 6.28);
      cacti.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s, s)));
    }
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + r() * 0.2,
        R = 650 + r() * 350,
        cx = (minX + maxX) / 2,
        cz = (minZ + maxZ) / 2;
      q.setFromAxisAngle(Y, r() * 6.28);
      buttes.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(cx + Math.cos(a) * R, 0, cz + Math.sin(a) * R),
          q,
          new THREE.Vector3(60 + r() * 90, 40 + r() * 70, 60 + r() * 90),
        ),
      );
    }
    const rockG = new THREE.DodecahedronGeometry(1, 0);
    rockG.translate(0, 0.5, 0);
    const cactG = (() => {
      const parts = [
        new THREE.CylinderGeometry(0.35, 0.4, 4.2, 8).translate(0, 2.1, 0),
        new THREE.CylinderGeometry(0.25, 0.25, 1.6, 8).rotateZ(Math.PI / 2).translate(0.8, 2.2, 0),
        new THREE.CylinderGeometry(0.25, 0.25, 1.4, 8).translate(1.5, 2.9, 0),
        new THREE.CylinderGeometry(0.22, 0.22, 1.2, 8).translate(-0.9, 2.8, 0),
        new THREE.CylinderGeometry(0.22, 0.22, 1.1, 8).rotateZ(Math.PI / 2).translate(-0.5, 2.3, 0),
      ];
      const p = new THREE.BufferGeometry();
      return mergeAll(parts) ?? p;
    })();
    const butteG = new THREE.CylinderGeometry(0.78, 1, 1, 9, 1);
    butteG.translate(0, 0.5, 0);
    // ---- the ground: dunes rising away from the road, things sitting on them
    const roadPts: { x: number; z: number; w: number }[] = [];
    for (let u = 0; u < LEN; u += 5)
      if (u < US + 2 || u > uCut - 5) {
        const p = MAIN.pointAt(u, 0);
        roadPts.push({ x: p.x, z: p.z, w: half(u) + L.RAIL_OFFSET });
      }
    const rdist = DS.roadDistance(roadPts);
    // the Hatch Climb and its open cut climb through the desert surface: no ground over them
    const cutPts: { x: number; z: number; w: number }[] = [];
    for (let u = uCut - 70; u < UE + 6; u += 4) {
      const p = MAIN.pointAt(u, 0);
      cutPts.push({ x: p.x, z: p.z, w: half(u) + L.RAIL_OFFSET });
    }
    const cutDist = DS.roadDistance(cutPts);
    const underMesa = (x: number, z: number) => Math.hypot(x - screwC.x, z - screwC.z) < MESA_R + 6;
    // Dressing sits on the drawn dune triangle it lands in: the dunes are an 18 m grid, so the smooth dune
    // formula left sagebrush and cacti hovering or buried on slopes (prop check 2026-11-09).
    const duneCell = mobile ? 26 : 18,
      duneX0 = minX - 700,
      duneZ0 = minZ - 700;
    const duneSink = (x: number, z: number) =>
      Math.hypot(x - screwC.x, z - screwC.z) < 53.5 ? 1 : 1 - smoothstep(24, 36, cutDist(x, z));
    const duneVertex = (x: number, z: number) => {
      const sk = duneSink(x, z);
      let h = DS.duneHeight(x, z, rdist(x, z));
      if (sk > 0) h = h * (1 - sk) - 34 * sk;
      return h;
    };
    const groundY = (x: number, z: number) => {
      if (underMesa(x, z)) return 0;
      // exact height of the drawn dune triangle (same split as duneGeometry: a-c-b and b-c-d)
      const gx = (x - duneX0) / duneCell,
        gz = (z - duneZ0) / duneCell,
        i = Math.floor(gx),
        j = Math.floor(gz),
        fx = gx - i,
        fz = gz - j;
      const X = (k: number) => duneX0 + (i + k) * duneCell,
        Z = (k: number) => duneZ0 + (j + k) * duneCell;
      const h00 = duneVertex(X(0), Z(0)),
        h10 = duneVertex(X(1), Z(0)),
        h01 = duneVertex(X(0), Z(1)),
        h11 = duneVertex(X(1), Z(1));
      const h =
        fx + fz <= 1
          ? h00 + fx * (h10 - h00) + fz * (h01 - h00)
          : h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
      return h < -0.5 ? -60 : Math.max(0, h); // ground pushed down for the open cut: hide dressing well under it
    };
    {
      const pad = 700,
        g = DS.duneGeometry(minX - pad, minZ - pad, maxX + pad, maxZ + pad, duneCell, rdist, duneSink);
      const m = new THREE.Mesh(boxUV(g, 22), mats.sand);
      m.name = 'dunes';
      above.add(m);
    }
    const seat = (list: THREE.Matrix4[], sink: number) => {
      const v = new THREE.Vector3(),
        q2 = new THREE.Quaternion(),
        s2 = new THREE.Vector3();
      for (const m of list) {
        m.decompose(v, q2, s2);
        v.y += groundY(v.x, v.z) - sink;
        m.compose(v, q2, s2);
      }
    };
    seat(rocks, 0.2);
    seat(cacti, 0.3);
    // the billboards' clearings (billboards.ts): filtered after the seeded plan, so the rest of the desert is unchanged
    const unblock = (list: THREE.Matrix4[]) => {
      const keep = list.filter((m) => !inBillboardClearing(m.elements[12], m.elements[14]));
      list.length = 0;
      list.push(...keep);
    };
    unblock(rocks);
    unblock(cacti);
    // layered sandstone buttes (replace the plain cylinders), at the old spots
    for (const [i, bm] of buttes.entries()) {
      // over the right-hand wall of the cut as you climb out). Its seeded spot is kept so the others don't move.
      if (i === 7) continue;
      const v = new THREE.Vector3(),
        q2 = new THREE.Quaternion(),
        sc = new THREE.Vector3();
      bm.decompose(v, q2, sc);
      const bt = DS.butteGeometry(mulberry32(900 + i), sc.x * 0.55, sc.y * 1.1),
        yy = groundY(v.x, v.z) - 3;
      BA.add(mats.rock, bt.light.translate(v.x, yy, v.z));
      BA.add(mats.rockDark, bt.dark.translate(v.x, yy, v.z));
    }
    // far mountains in the haze
    {
      const cx = (minX + maxX) / 2,
        cz = (minZ + maxZ) / 2;
      const m = new THREE.Mesh(
        DS.mountainRing(cx, cz, Math.max(maxX - minX, maxZ - minZ) / 2 + 560, 3.3),
        MT.std(0x8a5a52, { roughness: 1, flatShading: true }),
      );
      m.name = 'mountains';
      m.frustumCulled = false;
      above.add(m);
    }
    // Joshua trees and sagebrush
    {
      const rr = mulberry32(4242),
        trees: THREE.Matrix4[] = [],
        brush: THREE.Matrix4[] = [];
      const qq = new THREE.Quaternion(),
        Y2 = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < 3000 && trees.length < (mobile ? 40 : 80); i++) {
        const x = minX - 300 + rr() * (maxX - minX + 600),
          z = minZ - 300 + rr() * (maxZ - minZ + 600),
          d = rdist(x, z);
        if (d < 9 || d > 260 || !clear(x, z, 8)) continue;
        const s2 = 0.8 + rr() * 0.6;
        qq.setFromAxisAngle(Y2, rr() * 6.28);
        trees.push(
          new THREE.Matrix4().compose(new THREE.Vector3(x, groundY(x, z) - 0.1, z), qq, new THREE.Vector3(s2, s2, s2)),
        );
      }
      for (let i = 0; i < 6000 && brush.length < (mobile ? 110 : 200); i++) {
        const x = minX - 250 + rr() * (maxX - minX + 500),
          z = minZ - 250 + rr() * (maxZ - minZ + 500),
          d = rdist(x, z);
        if (d < 3.5 || d > 220 || !clear(x, z, 2)) continue;
        const s2 = 0.6 + rr() * 0.9;
        qq.setFromAxisAngle(Y2, rr() * 6.28);
        brush.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(x, groundY(x, z) - 0.05, z),
            qq,
            new THREE.Vector3(s2, s2 * (0.7 + rr() * 0.5), s2),
          ),
        );
      }
      unblock(trees);
      unblock(brush);
      const jt = DS.joshuaTree(mulberry32(7)),
        sb = DS.sagebrush(mulberry32(8));
      const barkMat = MT.std(0x6b5440, { roughness: 1, flatShading: true }),
        leafMat = MT.std(0x4f6b3a, { roughness: 0.9, flatShading: true }),
        brushMat = MT.std(0x8a9466, { roughness: 1, flatShading: true });
      for (const [g, mat, list, name] of [
        [jt.bark, barkMat, trees, 'joshua-bark'],
        [jt.leaf, leafMat, trees, 'joshua-leaves'],
        [sb, brushMat, brush, 'sagebrush'],
      ] as const) {
        const im = new THREE.InstancedMesh(g, mat, list.length);
        list.forEach((m, i) => im.setMatrixAt(i, m));
        im.instanceMatrix.needsUpdate = true;
        im.name = name;
        im.frustumCulled = false;
        above.add(im);
      }
    }
    // telephone poles with sagging wires along the left of the highway
    {
      const wires: number[] = [],
        tops: THREE.Vector3[][] = [];
      const runs2 = [
        [12, M.shopTurn - 15],
        [UE + 30, LEN - 12],
      ] as const;
      for (const [a, b] of runs2) {
        let prev: THREE.Vector3[] | null = null;
        for (let u = a; u < b; u += 36) {
          const lat = railL(u) + 7.5,
            p = MAIN.pointAt(u, lat),
            hd = MAIN.headingAt(u);
          if (!clear(p.x, p.z, 3) || inBillboardClearing(p.x, p.z)) {
            prev = null;
            continue;
          }
          BA.add(mats.wood, place(new THREE.CylinderGeometry(0.14, 0.2, 9.5, 7).translate(0, 4.75, 0), p.x, 0, p.z));
          BA.add(mats.wood, box(2.6, 0.16, 0.16, p.x, 8.6, p.z, hd));
          const lx = Math.cos(hd),
            lz = -Math.sin(hd),
            pts: THREE.Vector3[] = [];
          for (const o of [-1.1, 0, 1.1]) {
            const v = new THREE.Vector3(p.x + lx * o, 8.85, p.z + lz * o);
            pts.push(v);
            BA.add(mats.white, place(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 6), v.x, v.y - 0.1, v.z));
          }
          if (prev) for (let k = 0; k < 3; k++) wires.push(...DS.catenary(prev[k], pts[k], 0.9));
          prev = pts;
          tops.push(pts);
        }
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
      const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x2b2420 }));
      lines.name = 'wires';
      above.add(lines);
    }
    for (const [g, mat, list, name] of [
      [rockG, mats.rockDark, rocks, 'rocks'],
      [cactG, mats.cactus, cacti, 'cacti'],
    ] as const) {
      const im = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.name = name;
      im.frustumCulled = false;
      above.add(im);
    }
  }

  // ---------------------------------------------------------------- Roadside Straight and Motel Row (stand-ins)
  {
    // Landmarks on the Roadside Straight: the AREA FIFTY-FUN water tower and a rusty wreck. The sponsor billboards
    // (Alienz.tech here, Pumplienz on the Desert Sprint) are in billboards.ts.
    {
      const u = 95,
        p = MAIN.pointAt(u, railL(u) + 42),
        hd = MAIN.headingAt(u);
      if (clear(p.x, p.z, 8)) {
        const wt = put('water-tower', deco, p.x, 0, p.z, hd + Math.PI, (s) => 26 / s.y);
        if (wt) {
          const k = wt.k,
            band = new THREE.Mesh(
              new THREE.CylinderGeometry(3.66 * k, 3.66 * k, 1.5 * k, 48, 1, true),
              LM.towerBandMaterial('AREA 50-FUN'),
            );
          band.position.y = 14.05 * k;
          wt.o.add(band);
          halos.push({ x: p.x, y: wt.size.y * k + 0.3, z: p.z, color: PAL.red, size: 4, blink: 0.2 });
        } else {
          LM.waterTower(
            (m, g) => BA.add(m, g),
            {
              steel: shiny(0xc9cdd2, 0.5, 0.4, 0.7),
              dark: mats.darkSteel,
              paint: shiny(0xece5d6, 0.1, 0.6, 0.4),
              band: LM.towerBandMaterial('AREA 50-FUN'),
            },
            p.x,
            p.z,
            hd + Math.PI,
          );
          halos.push({ x: p.x, y: 30.7, z: p.z, color: PAL.red, size: 4, blink: 0.2 });
        }
      }
      const w = MAIN.pointAt(170, railR(170) - 24);
      if (clear(w.x, w.z, 4))
        car(w.x, -0.25, w.z, 1.1, CAR_WRECK, () =>
          LM.retroCar(
            (m, g) => BA.add(m, g),
            {
              body: MT.std(0x7a3a20, { roughness: 1, metalness: 0.2 }),
              glass: mats.doorDark,
              chrome: mats.darkSteel,
              tyre: mats.black,
              white: mats.black,
            },
            w.x,
            -0.25,
            w.z,
            1.1,
            1,
          ),
        );
      above.add(ads.group);
    }
    // The fake crashed saucer tourist display on the left of the Roadside Straight.
    {
      const u = 120,
        p = MAIN.pointAt(u, railL(u) + 14),
        hd = MAIN.headingAt(u);
      if (!put('fake-crash-saucer', deco, p.x, 0, p.z, hd + 0.6, (s) => 14 / Math.max(s.x, s.z))) {
        const g = new THREE.CylinderGeometry(6, 6.5, 1.4, 24);
        g.rotateZ(0.25);
        BA.add(mats.steel, place(g, p.x, 1.5, p.z, hd));
      }
      halos.push({ x: p.x, y: 3, z: p.z, color: PAL.bulb, size: 7 });
    }
    // Motel Row: a run of motel blocks on the right (two rooms each: door, window with curtains, AC unit,
    // porch roof on posts, walkway, room numbers), a tall MOTEL / VACANCY sign, parked cars; a diner with a
    // window band and striped awning on the left, and a gas station with a canopy, pumps and a price sign.
    const r = mulberry32(77);
    const signTex = (
      lines: { t: string; c: string; s: number; y: number }[],
      w = 512,
      h = 256,
      bg = 'rgba(0,0,0,0)',
    ) => {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d')!;
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const l of lines) {
        g.font = 'bold ' + l.s + 'px Arial Black, Arial, sans-serif';
        g.shadowColor = l.c;
        g.shadowBlur = 18;
        g.fillStyle = l.c;
        g.fillText(l.t, w / 2, l.y);
      }
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, side: THREE.DoubleSide });
    };
    const numMat = (n: number) => signTex([{ t: String(n), c: '#2a1a10', s: 150, y: 135 }], 256, 256, '#e9dcc8');
    const curtain = MT.std(0xc9a14a, { roughness: 1 }),
      windowMat = new THREE.MeshStandardMaterial({
        color: 0x3a3024,
        roughness: 0.2,
        metalness: 0.2,
        emissive: new THREE.Color(0xffb560),
        emissiveIntensity: 0.55,
      }); // lit from inside at dusk
    const curtainLit = curtain;
    curtainLit.emissive = new THREE.Color(0x7a5020);
    curtainLit.emissiveIntensity = 0.5;
    const carPaint = [0xc23b2e, 0x2f6fa8, 0xe9dcc0, 0x3f8f6a, 0xf0a23a, 0x6fc4c0].map((c) => shiny(c, 0.35, 0.28, 0.9)),
      carGlass = shiny(0x1c2a33, 0.6, 0.08, 1.2),
      chrome = shiny(0xe6e9ec, 1, 0.12, 1.3);
    /** Box in a road-aligned frame at (u, lat): a = metres along the road, b = metres to the left. */
    // `turn` swings the frame round its centre (BUILDING_TURN: the building faces oncoming karts).
    const fr = (u: number, lat: number, turn = 0) => {
      const hd = MAIN.headingAt(u) + turn,
        c = MAIN.pointAt(u, lat),
        fx = Math.sin(hd),
        fz = Math.cos(hd),
        lx = Math.cos(hd),
        lz = -Math.sin(hd);
      return {
        hd,
        at: (a: number, b: number) => ({ x: c.x + fx * a + lx * b, z: c.z + fz * a + lz * b }),
        b: (mat: THREE.Material, w: number, h: number, d: number, a: number, bb: number, y: number, yaw = 0) =>
          BA.add(mat, box(w, h, d, c.x + fx * a + lx * bb, y, c.z + fz * a + lz * bb, hd + yaw)),
      };
    };
    let room = 101,
      firstMotel: number | null = null;
    // the old one when the model's centre is 1.5 m toward the road. Doors at model x = -4.0 / 0.96, lamps at -2.9 / 2.1.
    const MOTEL_S = props.get('motel-block') ? new THREE.Vector3(1.3, 1.05, 1) : null;
    const motels: Copy[] = [],
      plates: THREE.BufferGeometry[] = [];
    // Room numbers: every number on one canvas, so all the door plates are a single draw call.
    const plateAtlas = (() => {
      const cv = document.createElement('canvas');
      cv.width = 1024;
      cv.height = 512;
      const g = cv.getContext('2d')!;
      g.fillStyle = '#e9dcc8';
      g.fillRect(0, 0, 1024, 512);
      g.fillStyle = '#2a1a10';
      g.font = 'bold 52px Arial Black, Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (let i = 0; i < 32; i++) g.fillText(String(101 + i), (i % 8) * 128 + 64, Math.floor(i / 8) * 128 + 66);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
    })();
    const numberPlate = (n: number, q: THREE.Vector3, yaw: number) => {
      const i = (n - 101) % 32,
        g = new THREE.PlaneGeometry(0.36, 0.36),
        uv = g.getAttribute('uv');
      const u0 = (i % 8) / 8,
        v0 = 1 - (Math.floor(i / 8) + 1) / 4;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) / 8, v0 + uv.getY(k) / 4);
      return place(g, q.x, q.y, q.z, yaw);
    };
    for (let u = M.motel + 20; u < M.shopTurn - 20; u += 19) {
      const lat = -(Math.abs(railR(u)) + 14),
        F = fr(u, lat, BUILDING_TURN);
      const p = MAIN.pointAt(u, lat);
      if (!clear(p.x, p.z, 6)) continue;
      firstMotel ??= u;
      const wall = r() < 0.5 ? mats.stucco : mats.stuccoT,
        front = 4.5; // the road-facing wall is at b=+front
      if (MOTEL_S) {
        const c = F.at(0, 1.5),
          yaw = F.hd + Math.PI / 2,
          S = MOTEL_S;
        motels.push(copy(c.x, 0, c.z, yaw, S));
        const at = (x: number, y: number, z: number) => {
          const X = x * S.x,
            Z = z * S.z;
          return new THREE.Vector3(
            c.x + Math.cos(yaw) * X + Math.sin(yaw) * Z,
            y * S.y,
            c.z - Math.sin(yaw) * X + Math.cos(yaw) * Z,
          );
        };
        for (const [dx, lx] of [
          [-4.0, -2.9],
          [0.96, 2.1],
        ]) {
          plates.push(numberPlate(room++, at(dx, 2.9, 2.95), yaw));
          const h = at(lx, 3.1, 3.4);
          halos.push({ x: h.x, y: h.y, z: h.z, color: PAL.bulb, size: 2.2 });
        }
      } else {
        F.b(wall, 9, 4.2, 15, 0, 0, 0); // the block
        F.b(mats.barrier, 9.6, 0.35, 15.6, 0, 0, 4.2);
        F.b(mats.barrier, 9.8, 0.6, 0.3, 0, 0, 4.55, 0); // roof slab + parapet cap
        for (const a of [-7.65, 7.65]) F.b(mats.barrier, 9.8, 0.6, 0.3, a, 0, 4.55);
        F.b(mats.barrier, 0.3, 0.6, 15.6, 0, front + 0.15, 4.55);
        F.b(mats.barrier, 0.3, 0.6, 15.6, 0, -front - 0.15, 4.55);
        F.b(mats.shopFloor, 2.6, 0.18, 15.4, 0, front + 1.3, 0); // walkway
        F.b(mats.barrier, 2.8, 0.18, 15.8, 0, front + 1.4, 3.2); // porch roof
        for (const a of [-7.3, -2.5, 2.5, 7.3]) F.b(mats.wood, 0.18, 3.2, 0.18, a, front + 2.6, 0);
        for (const k of [-1, 1]) {
          const a0 = k * 3.6;
          F.b(mats.barrier, 0.12, 2.45, 1.25, a0 - 1.6, front + 0.02, 0);
          F.b(mats.doorDark, 0.1, 2.25, 1.0, a0 - 1.6, front + 0.05, 0); // door frame + door
          F.b(mats.bulb, 0.06, 0.07, 0.06, a0 - 0.85, front + 0.08, 1.05); // knob
          {
            const q = F.at(a0 - 1.6, front + 0.09);
            const m = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), numMat(room++));
            m.position.set(q.x, 2.55, q.z);
            m.rotation.y = F.hd + Math.PI / 2;
            deco.add(m);
          }
          F.b(mats.barrier, 0.14, 1.5, 2.3, a0 + 1.2, front + 0.02, 1.0);
          F.b(windowMat, 0.1, 1.3, 2.1, a0 + 1.2, front + 0.05, 1.1); // window frame + glass
          F.b(curtain, 0.05, 1.2, 0.8, a0 + 0.5, front + 0.02, 1.15);
          F.b(curtain, 0.05, 1.2, 0.8, a0 + 1.9, front + 0.02, 1.15); // drawn curtains
          F.b(mats.steel, 0.6, 0.5, 0.8, a0 + 1.2, front + 0.3, 0.45);
          F.b(mats.darkSteel, 0.02, 0.35, 0.6, a0 + 1.2, front + 0.61, 0.52); // AC unit + grille
          halos.push({ ...F.at(a0 - 1.6, front + 1.2), y: 3.0, color: PAL.bulb, size: 2.2 });
        }
      }
      // a parked car in front of some rooms
      if (r() < 0.6) {
        const cu = (r() - 0.5) * 7,
          q = F.at(cu, front + 4.9),
          pi = Math.floor(r() * carPaint.length),
          yaw = F.hd + (Math.PI / 2) * (r() < 0.5 ? 1 : -1);
        car(q.x, 0, q.z, yaw, CAR_PAINT[pi], () =>
          LM.retroCar(
            (m, g) => BA.add(m, g),
            { body: carPaint[pi], glass: carGlass, chrome: chrome, tyre: mats.black, white: mats.barrier },
            q.x,
            0,
            q.z,
            yaw,
          ),
        );
      }
      for (const a of [-7.5, -2.5, 2.5, 7.5]) F.b(mats.white, 4.6, 0.02, 0.1, a, front + 4.8, 0.02); // parking stall lines
    }
    many('motel-block', deco, motels);
    if (plates.length) {
      const pm = new THREE.Mesh(mergeGeometries(plates), plateAtlas);
      pm.name = 'room-numbers';
      deco.add(pm);
      for (const g of plates) g.dispose();
    }
    // the motel sign: a tall pole with a neon MOTEL board and a VACANCY panel under it
    if (firstMotel !== null) {
      const u = firstMotel - 10,
        lat = railR(u) - 3.5,
        p = MAIN.pointAt(u, lat),
        hd = MAIN.headingAt(u);
      const ms = clear(p.x, p.z, 1) ? put('motel-sign', deco, p.x, 0, p.z, hd + Math.PI, (s) => 12.5 / s.y) : null;
      if (ms) {
        const g = new THREE.Group();
        g.scale.setScalar(ms.k);
        ms.o.add(g);
        const m1 = new THREE.Mesh(
          new THREE.PlaneGeometry(1.25, 3.2),
          signTex(
            'MOTEL'.split('').map((t, i) => ({ t, c: '#ff5d8f', s: 86, y: 56 + i * 100 })),
            160,
            512,
          ),
        );
        m1.position.set(-0.18, 5.95, 0.57);
        g.add(m1);
        const m2 = new THREE.Mesh(
          new THREE.PlaneGeometry(2.3, 0.8),
          signTex([{ t: 'VACANCY', c: '#9dff4a', s: 96, y: 90 }], 512, 180),
        );
        m2.position.set(0.24, 2.15, 0.19);
        g.add(m2);
      } else if (clear(p.x, p.z, 1)) {
        BA.add(mats.darkSteel, place(new THREE.CylinderGeometry(0.22, 0.26, 12, 10).translate(0, 6, 0), p.x, 0, p.z));
        const g = new THREE.Group();
        g.position.set(p.x, 0, p.z);
        g.rotation.y = hd + Math.PI;
        const board = new THREE.Mesh(new THREE.BoxGeometry(6.4, 2.6, 0.4), mats.stuccoT);
        board.position.y = 11.2;
        g.add(board);
        const m1 = new THREE.Mesh(
          new THREE.PlaneGeometry(6, 2.3),
          signTex([{ t: 'MOTEL', c: '#ff5d8f', s: 150, y: 130 }]),
        );
        m1.position.set(0, 11.2, 0.22);
        g.add(m1);
        const b2 = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.1, 0.3), mats.darkSteel);
        b2.position.y = 9.1;
        g.add(b2);
        const m2 = new THREE.Mesh(
          new THREE.PlaneGeometry(4, 1),
          signTex([{ t: 'VACANCY', c: '#9dff4a', s: 110, y: 130 }], 512, 128 + 128),
        );
        m2.position.set(0, 9.1, 0.17);
        g.add(m2);
        deco.add(g);
      }
    }
    {
      // the diner
      const u = M.motel + 55,
        lat = railL(u) + 17.5,
        F = fr(u, lat, -BUILDING_TURN),
        p = MAIN.pointAt(u, lat); // owner: its cars poked through the road wall
      if (clear(p.x, p.z, 6)) {
        const fb = -6.5; // road-facing wall at b=-6.5 (the road is to the right of it)
        const dq = F.at(0, -2),
          dn = put('googie-diner', deco, dq.x, 0, dq.z, F.hd - Math.PI / 2, (s) => 19 / s.x);
        if (!dn) {
          F.b(mats.stuccoT, 13, 4.6, 20, 0, 0, 0);
          F.b(mats.busWhite, 13.4, 0.3, 20.4, 0, 0, 4.6);
          {
            const q = F.at(0, 0);
            LM.googieRoof((m, g) => BA.add(m, g), mats.stucco, chrome, q.x, 4.85, q.z, F.hd + Math.PI, 21, 13);
          }
        }
        // classic roadside EAT arrow on a pole, angled to the oncoming traffic
        {
          const q = F.at(-13, fb - 3);
          BA.add(mats.darkSteel, place(new THREE.CylinderGeometry(0.18, 0.22, 8, 10).translate(0, 4, 0), q.x, 0, q.z));
          const g = new THREE.Group();
          g.position.set(q.x, 0, q.z);
          g.rotation.y = F.hd + BUILDING_TURN + Math.PI + 0.5;
          const ar = new THREE.Shape();
          ar.moveTo(-2.6, -0.9);
          ar.lineTo(1.4, -0.9);
          ar.lineTo(1.4, -1.5);
          ar.lineTo(3, 0);
          ar.lineTo(1.4, 1.5);
          ar.lineTo(1.4, 0.9);
          ar.lineTo(-2.6, 0.9);
          ar.closePath();
          const ag = new THREE.ExtrudeGeometry(ar, {
            depth: 0.3,
            bevelEnabled: true,
            bevelSize: 0.06,
            bevelThickness: 0.06,
            bevelSegments: 1,
          });
          ag.translate(0, 8.4, -0.15);
          const am = new THREE.Mesh(ag, mats.stucco);
          g.add(am);
          const t = new THREE.Mesh(
            new THREE.PlaneGeometry(3.6, 1.6),
            signTex([{ t: 'EAT', c: '#fff3c0', s: 180, y: 135 }]),
          );
          t.position.set(-0.5, 8.4, 0.25);
          g.add(t);
          for (let i = 0; i < 9; i++) {
            const bb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 4), mats.bulb);
            const a = i / 9;
            bb.position.set(-2.4 + a * 3.6, i % 2 ? 9.15 : 7.65, 0.27);
            g.add(bb);
          }
          deco.add(g);
          halos.push({ x: q.x, y: 8.4, z: q.z, color: PAL.bulb, size: 5 });
        }
        // customers' cars angle-parked out front
        for (const [a, k] of [
          [-5, 0],
          [0, 1],
          [5, 2],
        ] as const) {
          const q = F.at(a, fb - 5.2),
            pi = CAR_K ? k * 2 : (k * 2 + 1) % carPaint.length;
          car(q.x, 0, q.z, F.hd - Math.PI / 2 + 0.35, CAR_PAINT[pi], () =>
            LM.retroCar(
              (m, g) => BA.add(m, g),
              { body: carPaint[pi], glass: carGlass, chrome, tyre: mats.black, white: mats.barrier },
              q.x,
              0,
              q.z,
              F.hd - Math.PI / 2 + 0.35,
            ),
          );
        }
        if (!dn) {
          F.b(mats.steel, 0.2, 0.25, 20.2, 0, fb - 0.05, 1.0);
          F.b(mats.steel, 0.2, 0.25, 20.2, 0, fb - 0.05, 3.2); // chrome trim
          F.b(windowMat, 0.1, 2.0, 16, -1.5, fb - 0.06, 1.2); // window band
          for (let a = -9; a <= 6; a += 2.5) F.b(mats.steel, 0.14, 2.0, 0.12, a, fb - 0.08, 1.2);
          F.b(mats.doorDark, 0.12, 2.5, 1.6, 8.2, fb - 0.06, 0);
          F.b(mats.steel, 0.16, 2.7, 1.9, 8.2, fb - 0.04, 0);
          for (let a = -10; a < 10; a += 1) {
            F.b(a % 2 ? mats.stucco : mats.busWhite, 1.8, 0.08, 1, a + 0.5, fb - 0.9, 3.55, 0);
          } // striped awning
        }
        const g = new THREE.Group(),
          q = dn ? F.at(-3, -2) : F.at(0, -1);
        g.position.set(q.x, dn ? 5.7 : 5.4, q.z);
        g.rotation.y = F.hd - Math.PI / 2;
        const bd = new THREE.Mesh(new THREE.BoxGeometry(9, 2.2, 0.3), mats.darkSteel);
        bd.position.y = 1.1;
        g.add(bd);
        const t = new THREE.Mesh(
          new THREE.PlaneGeometry(8.6, 2),
          signTex([{ t: 'DINER', c: '#ff7ab0', s: 170, y: 130 }]),
        );
        t.position.set(0, 1.1, 0.17);
        g.add(t);
        deco.add(g);
        halos.push({ ...F.at(0, fb - 2), y: 3.9, color: PAL.pink, size: 6 });
      }
      // the gas station: canopy on posts, two pump islands, a price sign
      const ug = u + 40,
        G = fr(ug, railL(ug) + 13, -BUILDING_TURN),
        g2 = MAIN.pointAt(ug, railL(ug) + 13);
      if (clear(g2.x, g2.z, 5)) {
        if (!put('gas-station', deco, g2.x, 0, g2.z, G.hd - Math.PI / 2, (s) => 14 / s.x)) {
          G.b(mats.busWhite, 10, 0.7, 14, 0, 0, 5.2);
          G.b(mats.stucco, 10.2, 0.35, 14.2, 0, 0, 5.0);
          for (const a of [-4.5, 4.5]) for (const bq of [-2.5, 2.5]) G.b(mats.steel, 0.4, 5, 0.4, a, bq, 0);
          for (const a of [-3, 3]) {
            G.b(mats.barrier, 1.4, 0.25, 4, a, 0, 0);
            for (const bq of [-0.9, 0.9]) {
              G.b(mats.stuccoT, 0.7, 1.6, 0.5, a + bq * 0.6, 0, 0.25);
              G.b(mats.screen, 0.02, 0.3, 0.4, a + bq * 0.6, -0.36, 1.35);
            }
          }
        }
        halos.push({ ...G.at(0, 0), y: 4.8, color: PAL.bulb, size: 8 });
        // thicker than the board). The pole now stands just behind the board and the board hangs on its front.
        const sp = G.at(9, -4);
        const sg = new THREE.Group();
        sg.position.set(sp.x, 0, sp.z);
        sg.rotation.y = G.hd + Math.PI;
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.15, 0.17, 7.3, 10).translate(0, 3.65, 0),
          mats.darkSteel,
        );
        pole.position.z = -0.33;
        sg.add(pole);
        const sb = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.4, 0.25), mats.busWhite);
        sb.position.y = 6.2;
        sg.add(sb);
        const st = new THREE.Mesh(
          new THREE.PlaneGeometry(2.6, 2.2),
          signTex(
            [
              { t: 'GAS', c: '#d23a2a', s: 90, y: 70 },
              { t: '$8.99', c: '#1b1d20', s: 74, y: 178 },
            ],
            256,
            256,
          ),
        );
        st.position.set(0, 6.2, 0.14);
        sg.add(st);
        deco.add(sg);
      }
    }
    many('retro-car', deco, cars, carPaintMat ?? undefined);
    // Warm bulbs on poles along the highway (string-light stand-ins).
    // Owner: half as many as before (every 96 m, was 48).
    const GAS_U = M.motel + 95;
    for (const [a, b] of [
      [10, M.shopTurn - 10],
      [UE + 20, LEN - 10],
    ] as const)
      for (let u = a; u < b; u += 96)
        for (const s of [-1, 1]) {
          if (s > 0 && Math.abs(u - GAS_U) < 24) continue;
          const lat = s > 0 ? railL(u) + 1.2 : railR(u) - 1.2,
            p = MAIN.pointAt(u, lat);
          BA.add(mats.wood, box(0.25, 6, 0.25, p.x, 0, p.z));
          halos.push({ x: p.x, y: 6.1, z: p.z, color: PAL.bulb, size: 2.4 });
        }
  }

  // ---------------------------------------------------------------- underground: tunnels, the open cut, rooms
  type Cut = { side: 1 | -1; u0: number; u1: number };
  const wallCuts: Cut[] = [];
  const alcove = (u0: number, u1: number, side: 1 | -1, depth: number) => {
    wallCuts.push({ side, u0, u1 });
    const rail = side > 0 ? railL : railR,
      out = (u: number) => rail(u) + side * depth;
    BB.add(
      mats.concrete,
      wall(MAIN, u0, u1, out, E, (u) => E(u) + TUNNEL_H, { step: 1 }),
    );
    BB.add(
      mats.ceiling,
      strip(MAIN, u0, u1, side > 0 ? out : rail, side > 0 ? rail : out, (u) => E(u) + TUNNEL_H, { step: 1 }),
    );
    BB.add(mats.floor, strip(MAIN, u0, u1, side > 0 ? out : rail, side > 0 ? rail : out, E, { step: 1, lift: 0.005 }));
    for (const u of [u0, u1]) {
      const a = MAIN.pointAt(u, rail(u)),
        b = MAIN.pointAt(u, out(u)),
        y = E(u);
      BB.add(
        mats.concrete,
        finish(
          [
            a.x,
            y,
            a.z,
            b.x,
            y,
            b.z,
            b.x,
            y + TUNNEL_H,
            b.z,
            a.x,
            y,
            a.z,
            b.x,
            y + TUNNEL_H,
            b.z,
            a.x,
            y + TUNNEL_H,
            a.z,
          ],
          [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
        ),
      );
    }
  };
  // The blacked-out bus sits in an alcove off the S-4 Corridor; the toxic drum and forklift in a smashed bay.
  // (The Specimen Tank moved into Hangar Bay A: owner.) A glass-fronted guard booth after the checkpoint chicane.
  const busU = L.PARKED_BUS.u;
  const BOOTH_U0 = M.checkpoint + (22 * 280 * Math.PI) / 180 + 10,
    BOOTH_U1 = BOOTH_U0 + 10,
    BOOTH_D = 5;
  alcove(BOOTH_U0, BOOTH_U1, 1, BOOTH_D);
  const SCREW_U0 = M.descent + 20,
    SCREW_LEN = 42 * 3 * Math.PI;
  alcove(busU - 9, busU + 9, -1, 5.5);
  // The specimen window (replaces the tank): a lab behind a glass wall on the left of the corridor.
  const SW = L.SPECIMEN_WINDOW;
  alcove(SW.u0, SW.u1, SW.side, SW.depth);
  // Security tug garages: one bay in each wall where each tug crosses.
  const TUG_W = 2.4;
  for (const t of L.TUGS) for (const s of [-1, 1] as const) alcove(t.u - TUG_W, t.u + TUG_W, s, L.TUG_GARAGE_DEPTH);
  alcove(L.TOXIC_FORKLIFT.u - 8, L.TOXIC_DRUM.u + 4, -1, 7.5);
  // Alien doorways: a steel door in each wall that swings open into a recess, a steel frame round the
  // opening (always the same size), and an indicator lamp above it that lights before the alien runs.
  type Doorway = {
    u: number;
    side: 1 | -1;
    hinge: THREE.Group;
    hd: number;
    ang: number;
    lamp: THREE.Mesh;
    lampOff: THREE.Mesh;
  };
  const doorways: Doorway[] = [];
  // and the recess deepened so the wider leaf still swings clear inside it.
  const DOOR_W = 3.6,
    DOOR_H = 4.6,
    RECESS = 4;
  const doorGeo = new THREE.BoxGeometry(0.12, DOOR_H - 0.05, DOOR_W - 0.06);
  doorGeo.translate(0, DOOR_H / 2, DOOR_W / 2);
  const kickGeo = new THREE.BoxGeometry(0.16, 0.45, DOOR_W - 0.2);
  kickGeo.translate(0, 0.3, DOOR_W / 2);
  const winGeo = new THREE.BoxGeometry(0.16, 0.6, 0.8);
  winGeo.translate(0, DOOR_H * 0.72, DOOR_W * 0.62);
  const barGeo = new THREE.BoxGeometry(0.2, 0.08, 1.1);
  barGeo.translate(0, 1.55, DOOR_W * 0.62);
  const rivetGeo = new THREE.BoxGeometry(0.15, 0.06, DOOR_W - 0.3);
  for (const a of L.ALIENS) {
    const inTunnel = zone(a.u) === 'tunnel';
    for (const s of [-1, 1] as const) {
      const rail = s > 0 ? railL(a.u) : railR(a.u),
        hd = MAIN.headingAt(a.u),
        y = E(a.u);
      let face = rail;
      if (inTunnel) {
        wallCuts.push({ side: s, u0: a.u - DOOR_W / 2, u1: a.u + DOOR_W / 2 });
        const back = MAIN.pointAt(a.u, rail + s * RECESS);
        BB.add(mats.doorDark, box(DOOR_W + 0.4, DOOR_H + 0.4, 0.3, back.x, y, back.z, hd + Math.PI / 2));
        for (const du of [-1, 1]) {
          const q = MAIN.pointAt(a.u + du * (DOOR_W / 2 + 0.1), rail + (s * RECESS) / 2);
          BB.add(mats.concrete, box(0.2, TUNNEL_H, RECESS, q.x, y, q.z, hd + Math.PI / 2));
        }
        const top = MAIN.pointAt(a.u, rail + (s * RECESS) / 2);
        BB.add(mats.concrete, box(DOOR_W + 0.4, TUNNEL_H - DOOR_H, RECESS, top.x, y + DOOR_H, top.z, hd + Math.PI / 2));
        BB.add(
          mats.doorDark,
          place(new THREE.BoxGeometry(DOOR_W + 0.2, 0.05, RECESS), top.x, y + 0.03, top.z, hd + Math.PI / 2),
        );
      } else {
        // in the hall: a steel guard booth beside the road with the door in its face
        face = rail + s * 0.25;
        const c = MAIN.pointAt(a.u, rail + s * (0.25 + 2.2));
        BB.add(mats.steel, box(4.4, DOOR_H + 1.2, 4.6, c.x, y, c.z, hd));
        BB.add(mats.hazard, box(4.5, 0.5, 4.7, c.x, y + DOOR_H + 1.2, c.z, hd));
        const dk = MAIN.pointAt(a.u, face - s * 0.03);
        BB.add(mats.doorDark, box(0.05, DOOR_H, DOOR_W, dk.x, y, dk.z, hd));
      }
      // steel frame (jambs + header) proud of the wall face
      for (const du of [-1, 1]) {
        const q = MAIN.pointAt(a.u + du * (DOOR_W / 2 + 0.14), face - s * 0.08);
        BB.add(mats.steel, box(0.25, DOOR_H + 0.3, 0.28, q.x, y, q.z, hd));
      }
      {
        const q = MAIN.pointAt(a.u, face - s * 0.08);
        BB.add(mats.steel, box(0.25, 0.3, DOOR_W + 0.56, q.x, y + DOOR_H, q.z, hd));
        BB.add(mats.hazard, box(0.27, 0.16, DOOR_W + 0.5, q.x, y + DOOR_H + 0.07, q.z, hd));
      }
      // indicator lamp in a little housing above the frame
      const lp = MAIN.pointAt(a.u, face - s * 0.18);
      BB.add(mats.darkSteel, box(0.3, 0.45, 0.8, lp.x, y + DOOR_H + 0.55, lp.z, hd));
      const lampGeo = new THREE.SphereGeometry(0.2, 12, 8);
      lampGeo.scale(0.6, 1, 1.4);
      const lq = MAIN.pointAt(a.u, face - s * 0.36);
      const lamp = new THREE.Mesh(lampGeo, mats.lampLime);
      lamp.position.set(lq.x, y + DOOR_H + 0.78, lq.z);
      lamp.rotation.y = hd;
      baseDeco.add(lamp);
      const lampOff = new THREE.Mesh(lampGeo, mats.dimRed);
      lampOff.position.copy(lamp.position);
      lampOff.rotation.y = hd;
      baseDeco.add(lampOff);
      // the door itself, hinged at its upstream edge, swinging away from the road
      const hp = MAIN.pointAt(a.u - DOOR_W / 2, face + s * (inTunnel ? 0.07 : -0.1));
      const hinge = new THREE.Group();
      hinge.position.set(hp.x, y, hp.z);
      hinge.rotation.y = hd;
      hinge.add(
        new THREE.Mesh(doorGeo, mats.steel),
        new THREE.Mesh(kickGeo, mats.hazard),
        new THREE.Mesh(winGeo, mats.doorDark),
        new THREE.Mesh(barGeo, mats.darkSteel),
      );
      for (const ry of [0.5, DOOR_H * 0.5, DOOR_H - 0.5]) {
        const r = new THREE.Mesh(rivetGeo, mats.darkSteel);
        r.position.set(0, ry, DOOR_W / 2);
        hinge.add(r);
      }
      bakeRigid(hinge); // perf: 7 parts, 4 draw calls
      baseDeco.add(hinge);
      doorways.push({ u: a.u, side: s, hinge, hd, ang: 0, lamp, lampOff });
    }
  }
  // Containment doors: the doors slide out of slots in the passage walls.
  // (each slides out of a pocket behind its wall: the pocket hides the open door)
  // each leaf folds into a pocket in its wall, running ahead of the hinge
  for (const s of [-1, 1] as const) alcove(L.DOORS.u - 0.9, L.DOORS.u + 0.9, s, L.DOORS.width + 1.6);

  // Depth markers on the Descent's outside wall (drawn further down): their stations, so no pilaster stands in front.
  const DEPTH_SIGNS = (
    [
      [-6, '-6 M'],
      [-12, '-12 M'],
      [-18, '-18 M'],
      [-23.5, 'S-4'],
    ] as const
  ).map(([depth, label]) => {
    let u = SCREW_U0;
    while (u < SCREW_U0 + SCREW_LEN + 60 && E(u) > depth) u += 0.5;
    return { u, label };
  });
  const DEPTH_SIGN_W = 6.6,
    DEPTH_SIGN_H = 3.3;
  // Tunnel walls and ceilings, and the open cut's walls.
  {
    const tunnels = runs(US, UE, (u) => zone(u) === 'tunnel', 0.5);
    for (const s of [-1, 1] as const) {
      const rail = s > 0 ? railL : railR;
      const cuts = wallCuts.filter((c) => c.side === s).map((c) => [c.u0, c.u1] as [number, number]);
      for (const [a, b] of subtract(tunnels, cuts)) {
        BB.add(
          mats.concrete,
          wall(MAIN, a, b, rail, E, (u) => E(u) + TUNNEL_H, { step: 1, uScale: 8, vScale: TUNNEL_H }),
        );
        // a cool light strip along each wall
        BB.add(
          mats.lightPanel,
          wall(
            MAIN,
            a,
            b,
            (u) => rail(u) - s * 0.04,
            (u) => E(u) + 1.1,
            (u) => E(u) + 1.3,
            { step: 1 },
          ),
        );
        // hazard-striped skirting along the bottom of each wall
        BB.add(
          mats.hazard,
          smoothWall(
            wall(
              MAIN,
              a,
              b,
              (u) => rail(u) - s * 0.03,
              E,
              (u) => E(u) + 0.35,
              { step: 1, uScale: 1.2, vScale: 0.35 },
            ),
          ),
        );
        // painted lower band with a yellow stripe (industrial tunnel paint)
        BB.add(
          wallPaint,
          wall(
            MAIN,
            a,
            b,
            (u) => rail(u) - s * 0.02,
            (u) => E(u) + 0.35,
            (u) => E(u) + 3.2,
            { step: 1 },
          ),
        );
        BB.add(
          mats.pipeYellow,
          smoothWall(
            wall(
              MAIN,
              a,
              b,
              (u) => rail(u) - s * 0.025,
              (u) => E(u) + 3.2,
              (u) => E(u) + 3.42,
              { step: 1 },
            ),
          ),
        );
        // reached 1.8 m out from the wall, 0.55 m past the shoulder onto the edge strip; it now stops at the road edge.
        contact(BB, a, b, rail, s, 2.2, L.RAIL_OFFSET);
      }
    }
    for (const [a, b] of tunnels) {
      BB.add(
        mats.ceiling,
        strip(MAIN, a, b, railL, railR, (u) => E(u) + TUNNEL_H, { step: 1 }),
      );
      // ceiling light fittings every 10 m (not one endless strip), each with a pool of light on the road
      for (let u = a + 3; u < b - 3; u += 10) {
        BB.add(
          mats.darkSteel,
          strip(MAIN, u - 1.6, u + 1.6, constant(0.75), constant(-0.75), (v) => E(v) + TUNNEL_H - 0.08, { step: 1.6 }),
        );
        BB.add(
          mats.lightPanel,
          strip(MAIN, u - 1.4, u + 1.4, constant(0.55), constant(-0.55), (v) => E(v) + TUNNEL_H - 0.14, { step: 1.4 }),
        );
        BB.add(
          poolMat,
          strip(MAIN, u - 5, u + 5, constant(5.5), constant(-5.5), E, { step: 2.5, vScale: 10, lift: 0.045 }),
        );
      }
      // structural pilasters along both walls, every 12 m
      for (let u = a + 6; u < b - 2; u += 12)
        for (const sd of [1, -1] as const) {
          if (wallCuts.some((c) => c.side === sd && u > c.u0 - 1.5 && u < c.u1 + 1.5)) continue;
          if (sd > 0 && DEPTH_SIGNS.some((d) => Math.abs(u - d.u) < DEPTH_SIGN_W / 2 + 0.9)) continue;
          const q = MAIN.pointAt(u, (sd > 0 ? railL(u) : railR(u)) - sd * 0.12),
            hd = MAIN.headingAt(u);
          BB.add(mats.concrete, box(0.3, TUNNEL_H, 0.8, q.x, E(u), q.z, hd));
          BB.add(mats.darkSteel, box(0.34, 0.12, 0.84, q.x, E(u) + TUNNEL_H - 1.6, q.z, hd));
        }
    }
    // The open cut: concrete trench walls up to the desert, with a hazard-striped lip.
    for (const lat of [railL, railR]) {
      BB.add(cutWallMat, wall(MAIN, uCut - 0.5, UE, lat, E, constant(0.05), { step: 1, uScale: 8, vScale: TUNNEL_H }));
      // the tunnel's yellow stripe carries on up the cut, grime along the foot, expansion joints every 6 m
      const sd = lat === railL ? -1 : 1,
        face = (o: number) => (u: number) => lat(u) + sd * o;
      BB.add(
        grimeMat,
        wall(MAIN, uCut - 0.5, UE, face(0.012), E, (u) => Math.min(0.05, E(u) + 0.4), { step: 1 }),
      );
      const st0 = runs(uCut - 0.5, UE, (u) => E(u) + 3.42 < 0.05, 0.5);
      for (const [a, b] of st0)
        BB.add(
          mats.pipeYellow,
          smoothWall(
            wall(
              MAIN,
              a,
              b,
              face(0.015),
              (u) => E(u) + 3.2,
              (u) => E(u) + 3.42,
              { step: 1 },
            ),
          ),
        );
      for (let u = Math.ceil(uCut / 6) * 6; u < UE - 1; u += 6) {
        const q = MAIN.pointAt(u, lat(u) + sd * 0.01);
        BB.add(jointMat, box(0.06, 0.05 - E(u), 0.06, q.x, E(u), q.z, MAIN.headingAt(u)));
      }
      BB.add(
        mats.hazard,
        strip(
          MAIN,
          uCut - 0.5,
          UE,
          lat === railL ? (u) => lat(u) + 0.6 : lat,
          lat === railL ? lat : (u) => lat(u) - 0.6,
          constant(0.08),
          { step: 1, vScale: 1.2 },
        ),
      );
    }
    // The hatch: a concrete portal where the tunnel opens into the cut, and its two great doors folded open.
    {
      const hd = MAIN.headingAt(uCut),
        w = railL(uCut) + 0.8;
      for (const s of [-1, 1]) {
        const p = MAIN.pointAt(uCut, s * w);
        BA.add(mats.concrete, box(1.6, 6, 2.2, p.x, 0, p.z, hd));
      }
      const c = MAIN.pointAt(uCut, 0);
      BA.add(mats.hazard, box(w * 2 + 1.6, 1.2, 2.2, c.x, 6, c.z, hd + (Math.PI / 2) * 0));
      halos.push({ x: c.x, y: 7.5, z: c.z, color: PAL.red, size: 5, blink: 0.3 });
    }
  }

  // Rooms: floor, walls (with openings where the road enters and leaves), ceiling, light panels.
  for (const r of ROOMS) {
    const shape = new THREE.Shape();
    shape.moveTo(r.h[0].x, -r.h[0].z);
    for (const q of r.h.slice(1)) shape.lineTo(q.x, -q.z);
    shape.closePath();
    const y0 = L.BASE_DEPTH;
    const floor = new THREE.ShapeGeometry(shape);
    floor.rotateX(-Math.PI / 2);
    floor.translate(0, y0 - 0.03, 0);
    const fp = floor.getAttribute('position'),
      fuv = new Float32Array(fp.count * 2);
    for (let i = 0; i < fp.count; i++) {
      fuv[i * 2] = fp.getX(i) / 8;
      fuv[i * 2 + 1] = fp.getZ(i) / 8;
    }
    floor.setAttribute('uv', new THREE.BufferAttribute(fuv, 2));
    BB.add(mats.floor, floor);
    const ceil = new THREE.ShapeGeometry(shape);
    ceil.rotateX(Math.PI / 2);
    ceil.translate(0, y0 + ROOM_H, 0);
    // rotateX(+90) mirrors z: flip it back so the ceiling sits over the floor
    ceil.scale(1, 1, -1);
    BB.add(mats.ceiling, ceil);
    // where the road crosses this room's boundary
    const crossings: number[] = [];
    {
      let prev = zone(r.u0) === r.id;
      for (let u = r.u0 + 0.5; u <= r.u1; u += 0.5) {
        const cur = zone(u) === r.id;
        if (cur !== prev) crossings.push(u);
        prev = cur;
      }
    }
    for (let i = 0; i < r.h.length; i++) {
      const A = r.h[i],
        Bq = r.h[(i + 1) % r.h.length],
        len = Math.hypot(Bq.x - A.x, Bq.z - A.z),
        n = Math.max(1, Math.ceil(len / 2.5));
      for (let k = 0; k < n; k++) {
        const a = { x: A.x + ((Bq.x - A.x) * k) / n, z: A.z + ((Bq.z - A.z) * k) / n },
          b = { x: A.x + ((Bq.x - A.x) * (k + 1)) / n, z: A.z + ((Bq.z - A.z) * (k + 1)) / n };
        const mx = (a.x + b.x) / 2,
          mz = (a.z + b.z) / 2;
        let open = false,
          ry = y0;
        for (const uc of crossings) {
          const nn = MAIN.nearest(mx, mz, uc, 30);
          if (Math.abs(nn.u - uc) < 25 && nn.distance < half(nn.u) + L.RAIL_OFFSET + 0.6) {
            open = true;
            ry = E(nn.u);
            break;
          }
        }
        const lo = open ? ry + TUNNEL_H : y0 - 0.1;
        // under a raised road entry (the Bay A balcony) the wall below the road stays
        if (open && ry > y0 + 0.3)
          BB.add(
            mats.concrete,
            finish(
              [
                a.x,
                y0 - 0.1,
                a.z,
                b.x,
                y0 - 0.1,
                b.z,
                b.x,
                ry - 0.05,
                b.z,
                a.x,
                y0 - 0.1,
                a.z,
                b.x,
                ry - 0.05,
                b.z,
                a.x,
                ry - 0.05,
                a.z,
              ],
              [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
            ),
          );
        BB.add(
          mats.concrete,
          finish(
            [
              a.x,
              lo,
              a.z,
              b.x,
              lo,
              b.z,
              b.x,
              y0 + ROOM_H,
              b.z,
              a.x,
              lo,
              a.z,
              b.x,
              y0 + ROOM_H,
              b.z,
              a.x,
              y0 + ROOM_H,
              a.z,
            ],
            [
              0,
              lo / 8,
              len / n / 8,
              lo / 8,
              len / n / 8,
              ROOM_H / 8,
              0,
              lo / 8,
              len / n / 8,
              ROOM_H / 8,
              0,
              ROOM_H / 8,
            ],
          ),
        );
      }
    }
    // structure: steel columns round the walls, roof trusses across the ceiling
    // front of it. No columns along the lettering's 36 m.
    {
      let cx = 0,
        cz = 0;
      for (const q of r.h) {
        cx += q.x;
        cz += q.z;
      }
      cx /= r.h.length;
      cz /= r.h.length;
      let best = 0,
        bi = 0;
      for (let i = 0; i < r.h.length; i++) {
        const a = r.h[i],
          b = r.h[(i + 1) % r.h.length],
          l = Math.hypot(b.x - a.x, b.z - a.z);
        if (l > best) {
          best = l;
          bi = i;
        }
      }
      const LA = r.h[bi],
        LB = r.h[(bi + 1) % r.h.length],
        lmx = (LA.x + LB.x) / 2,
        lmz = (LA.z + LB.z) / 2,
        ldx = (LB.x - LA.x) / best,
        ldz = (LB.z - LA.z) / best;
      const behindLettering = (x: number, z: number) => {
        const t = (x - lmx) * ldx + (z - lmz) * ldz,
          n = Math.abs((x - lmx) * ldz - (z - lmz) * ldx);
        return Math.abs(t) < 18 + 1.2 && n < 2;
      };
      for (let i = 0; i < r.h.length; i++) {
        const A = r.h[i],
          Bq = r.h[(i + 1) % r.h.length],
          len = Math.hypot(Bq.x - A.x, Bq.z - A.z),
          n = Math.max(1, Math.round(len / 12));
        for (let k = 0; k <= n; k++) {
          const x = A.x + ((Bq.x - A.x) * k) / n,
            z = A.z + ((Bq.z - A.z) * k) / n,
            dx = cx - x,
            dz = cz - z,
            dl = Math.hypot(dx, dz),
            px = x + (dx / dl) * 0.6,
            pz = z + (dz / dl) * 0.6;
          let near = false;
          for (const uc of crossings) {
            const nn = MAIN.nearest(px, pz, uc, 30);
            if (Math.abs(nn.u - uc) < 25 && nn.distance < half(nn.u) + L.RAIL_OFFSET + 2) {
              near = true;
              break;
            }
          }
          if (near || behindLettering(px, pz)) continue;
          BB.add(mats.darkSteel, box(0.9, ROOM_H, 0.9, px, y0, pz, Math.atan2(Bq.x - A.x, Bq.z - A.z)));
          BB.add(mats.hazard, box(0.95, 1.4, 0.95, px, y0, pz, Math.atan2(Bq.x - A.x, Bq.z - A.z)));
        }
      }
      let tx0 = 1e9,
        tx1 = -1e9,
        tz0 = 1e9,
        tz1 = -1e9;
      for (const q of r.h) {
        tx0 = Math.min(tx0, q.x);
        tx1 = Math.max(tx1, q.x);
        tz0 = Math.min(tz0, q.z);
        tz1 = Math.max(tz1, q.z);
      }
      for (let z = tz0 + 8; z < tz1 - 4; z += 16) {
        let b0 = 1e9,
          b1 = -1e9;
        for (let i = 0; i < r.h.length; i++) {
          const a = r.h[i],
            b = r.h[(i + 1) % r.h.length];
          if ((a.z - z) * (b.z - z) <= 0 && a.z !== b.z) {
            const x = a.x + ((b.x - a.x) * (z - a.z)) / (b.z - a.z);
            b0 = Math.min(b0, x);
            b1 = Math.max(b1, x);
          }
        }
        if (b1 - b0 < 8) continue;
        BB.add(mats.darkSteel, box(b1 - b0 - 0.4, 0.5, 0.5, (b0 + b1) / 2, y0 + ROOM_H - 0.6, z));
        BB.add(mats.darkSteel, box(b1 - b0 - 0.4, 0.3, 0.3, (b0 + b1) / 2, y0 + ROOM_H - 2.4, z));
        for (let x = b0 + 2; x < b1 - 2; x += 3) {
          const g = new THREE.BoxGeometry(0.15, 2.3, 0.15);
          g.rotateZ((Math.round((x - b0) / 3) % 2 ? 1 : -1) * 0.6);
          BB.add(mats.darkSteel, place(g, x, y0 + ROOM_H - 1.5, z));
        }
      }
    }
    // light panels on a grid under the ceiling
    let bx0 = 1e9,
      bx1 = -1e9,
      bz0 = 1e9,
      bz1 = -1e9;
    for (const q of r.h) {
      bx0 = Math.min(bx0, q.x);
      bx1 = Math.max(bx1, q.x);
      bz0 = Math.min(bz0, q.z);
      bz1 = Math.max(bz1, q.z);
    }
    for (let x = bx0 + 10; x < bx1; x += 18)
      for (let z = bz0 + 10; z < bz1; z += 18)
        if (inHull(r.h, { x, z })) {
          BB.add(mats.lightPanel, box(6, 0.15, 2, x, y0 + ROOM_H - 0.4, z));
          baseHalos.push({ x, y: y0 + ROOM_H - 0.8, z, color: PAL.cool, size: 4 });
          BB.add(poolMat, place(new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2), x, y0 + 0.06, z));
        }
  }
  // The Bay A balcony: where the road is up off the hangar floor, solid sides down to the floor and glass
  // panels with a handrail on top of the guardrails.
  {
    const raised = runs(
      L.BALCONY_UP0,
      L.BALCONY_DOWN0 + L.BALCONY_DOWN_LEN,
      (u) => E(u) > L.BASE_DEPTH + 0.35 && zone(u) !== 'tunnel',
      0.5,
    );
    for (const [a, b] of raised)
      for (const lat of [railL, railR]) {
        const sg = lat === railL ? 1 : -1;
        BB.add(
          mats.concrete,
          wall(MAIN, a, b, (u) => lat(u) + sg * 0.02, constant(L.BASE_DEPTH - 0.05), E, {
            step: 1,
            uScale: 8,
            vScale: TUNNEL_H,
          }),
        );
        BB.add(
          railHazardFlat,
          wall(
            MAIN,
            a,
            b,
            (u) => lat(u) + sg * 0.04,
            (u) => E(u) - 0.6,
            E,
            { step: 1, uScale: 1.2, vScale: 0.35 },
          ),
        );
        BB.add(
          balconyGlass,
          wall(
            MAIN,
            a,
            b,
            lat,
            (u) => E(u) + 1.2,
            (u) => E(u) + 2.5,
            { step: 1 },
          ),
        );
        BB.add(
          railCapFlat,
          wall(
            MAIN,
            a,
            b,
            lat,
            (u) => E(u) + 2.5,
            (u) => E(u) + 2.65,
            { step: 1 },
          ),
        );
        for (let u = a; u <= b; u += 4) {
          const q = MAIN.pointAt(u, lat(u));
          BB.add(railCapFlat, box(0.12, 1.45, 0.12, q.x, E(u) + 1.2, q.z, MAIN.headingAt(u)));
        }
      }
  }
  // Room guardrails: low steel barriers along the road inside the rooms.
  for (const r of ROOMS) {
    const inside = runs(r.u0, r.u1, (u) => zone(u) === r.id, 0.5);
    for (const lat of [railL, railR])
      for (const [a, b] of inside) {
        // the left rail along the slide is the slide wall (drawn with the Catwalk)
        const segs =
          lat === railL
            ? subtract([[a, b]], [[M.merge - L.SLIDE_WALL_TAPER, L.MERGE_END_U - 4]])
            : [[a, b] as [number, number]];
        for (const [s0, s1] of segs) {
          BB.add(
            railFlat,
            wall(MAIN, s0, s1, lat, E, (u) => E(u) + 1.2, RAIL_PANEL),
          );
          // floor shadow only (h=0): no shadow layer on the rail itself, see railBothFaces
          contact(BB, s0, s1, lat, lat === railL ? 1 : -1, 0, L.RAIL_OFFSET);
          for (const off of [-0.03, 0.03])
            BB.add(
              railHazardFlat,
              wall(
                MAIN,
                s0,
                s1,
                (u) => lat(u) + off,
                (u) => E(u) + 0.85,
                (u) => E(u) + 1.2,
                { step: 1, uScale: 1.2, vScale: 0.35 },
              ),
            );
        }
      }
  }

  // ---------------------------------------------------------------- hangar bay doors (giant, closed, never open)
  for (const d of L.BAY_DOORS) {
    // A roll-up door along the outer wall: ribbed steel curtain, side guide rails, roll housing on top,
    // a hazard-striped bottom bar and a concrete frame round the opening.
    const W = 24,
      DH = ROOM_H - 5,
      lat = d.side * (half(d.u) + L.RAIL_OFFSET + ROOM_PAD - 3.5),
      p = MAIN.pointAt(d.u, lat),
      hd = MAIN.headingAt(d.u),
      y = L.BASE_DEPTH;
    const inX = -d.side * Math.cos(hd),
      inZ = d.side * Math.sin(hd),
      at = (k: number) => ({ x: p.x + inX * k, z: p.z + inZ * k }); // towards the road
    BB.add(mats.concrete, box(1.4, ROOM_H, W + 5, p.x, y, p.z, hd)); // wall slab behind
    {
      const q = at(0.75);
      BB.add(shutterMat, box(0.12, DH, W, q.x, y, q.z, hd));
    } // curtain
    for (let yy = 0.45; yy < DH - 0.2; yy += 0.45) {
      const q = at(0.83);
      BB.add(mats.darkSteel, box(0.06, 0.07, W, q.x, y + yy, q.z, hd));
    } // slat joints
    {
      const q = at(0.9);
      BB.add(mats.hazard, box(0.25, 0.5, W, q.x, y, q.z, hd));
    } // bottom bar
    for (const sd of [-1, 1]) {
      const q = at(0.9),
        fx = Math.sin(hd) * sd * (W / 2 + 0.3),
        fz = Math.cos(hd) * sd * (W / 2 + 0.3);
      BB.add(mats.darkSteel, box(0.5, DH + 1.5, 0.6, q.x + fx, y, q.z + fz, hd)); // guide rails
      BB.add(mats.hazard, box(0.55, 1.2, 0.65, q.x + fx, y, q.z + fz, hd));
    }
    {
      const q = at(1.3);
      BB.add(mats.darkSteel, box(2, 2, W + 1.6, q.x, y + DH, q.z, hd)); // roll housing
      const q2 = at(2.31);
      BB.add(mats.hazard, box(0.04, 0.4, W + 1.4, q2.x, y + DH + 0.8, q2.z, hd));
    }
    {
      const q = at(1.0);
      BB.add(
        mats.toolRed,
        box(0.3, 0.6, 0.4, q.x + Math.sin(hd) * (W / 2 + 1.3), y + 1.3, q.z + Math.cos(hd) * (W / 2 + 1.3), hd),
      );
    } // control box
  }

  // ---------------------------------------------------------------- the hairpin islands: dance stages
  // dancing Pumplian took each island. Each island gets a round podium with a lime edge light in the middle.
  const PODIUM_R = 2.4,
    PODIUM_H = 0.45;
  for (const s of L.PARKED_SAUCERS) {
    const y = L.BASE_DEPTH;
    const ring = new THREE.CylinderGeometry(L.SAUCER_ISLAND_RADIUS, L.SAUCER_ISLAND_RADIUS, 0.5, 40, 1, true);
    BB.add(mats.hazard, place(ring, s.x, y + 0.25, s.z));
    BB.add(
      mats.darkSteel,
      place(new THREE.CircleGeometry(L.SAUCER_ISLAND_RADIUS, 40).rotateX(-Math.PI / 2), s.x, y + 0.5, s.z),
    );
    BB.add(
      mats.darkSteel,
      place(new THREE.CylinderGeometry(PODIUM_R, PODIUM_R + 0.15, PODIUM_H, 32), s.x, y + 0.5 + PODIUM_H / 2, s.z),
    );
    BB.add(
      mats.lime,
      place(
        new THREE.TorusGeometry(PODIUM_R + 0.02, 0.07, 6, 48).rotateX(Math.PI / 2),
        s.x,
        y + 0.5 + PODIUM_H - 0.04,
        s.z,
      ),
    );
    baseHalos.push({ x: s.x, y: y + 0.9, z: s.z, color: PAL.lime, size: 3.2 });
  }

  // ---------------------------------------------------------------- the Catwalk (route 1) and its loading ramp
  {
    const u0 = L.DECK_START_U,
      u1 = L.MERGE_END_U,
      top = (u: number) => L.deckHeight(u) + 0.02,
      under = (u: number) => L.deckHeight(u) - 0.7;
    const uSkirt = L.MERGE_U + (L.MERGE_END_U - L.MERGE_U) * (1 - 1 / L.DECK_HEIGHT);
    BB.add(mats.steel, strip(DECK, u0, u1, constant(L.HALF_DECK), constant(-L.HALF_DECK), top, { step: 1, vScale: 2 }));
    BB.add(mats.darkSteel, strip(DECK, u0, uSkirt, constant(-L.HALF_DECK), constant(L.HALF_DECK), under, { step: 1 }));
    // the open edges are the danger: hazard stripes along both
    for (const s of [-1, 1]) {
      BB.add(
        mats.hazardDecal,
        strip(
          DECK,
          u0,
          u1,
          s > 0 ? constant(L.HALF_DECK) : constant(-L.HALF_DECK + 0.6),
          s > 0 ? constant(L.HALF_DECK - 0.6) : constant(-L.HALF_DECK),
          (u) => top(u) + 0.01,
          { step: 1, vScale: 1.2 },
        ),
      );
      BB.add(mats.darkSteel, wall(DECK, u0, uSkirt, constant(s * L.HALF_DECK), under, top, { step: 1 }));
    }
    {
      const a = DECK.pointAt(u0, L.HALF_DECK),
        b = DECK.pointAt(u0, -L.HALF_DECK),
        y = L.deckHeight(u0);
      BB.add(
        mats.darkSteel,
        finish(
          [a.x, y - 0.7, a.z, b.x, y - 0.7, b.z, b.x, y, b.z, a.x, y - 0.7, a.z, b.x, y, b.z, a.x, y, a.z],
          [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
        ),
      );
    }
    // legs where the floor below is not road
    for (let u = u0 + 2; u < L.MERGE_U; u += 8)
      for (const s of [-1, 1]) {
        const p = DECK.pointAt(u, s * (L.HALF_DECK - 0.4)),
          n = MAIN.nearest(p.x, p.z, u, 60);
        if (n.distance < half(n.u) + 0.3) continue;
        BB.add(mats.darkSteel, box(0.6, L.DECK_HEIGHT - 0.7, 0.6, p.x, L.BASE_DEPTH, p.z, DECK.headingAt(u)));
      }
    // slide wall: keeps the Hangar Floor out from under the slide
    // Owner: it ran too long and you could see through it, then it stuck up past the slide (2026-10-29).
    // Its top now sits just under the slide surface, and one cap closes the gap to the slide's edge.
    {
      const w0 = M.merge - L.SLIDE_WALL_TAPER,
        w1 = L.MERGE_END_U - 4.05,
        wTop = (u: number) => Math.max(E(u) + 1.2, L.deckHeight(u) - 0.04);
      BB.add(railFlat, wall(MAIN, w0, w1, railL, E, wTop, { step: 0.5, uScale: 3, vScale: 1.2 }));
      for (const off of [-0.03, 0.03])
        BB.add(
          railHazardFlat,
          wall(
            MAIN,
            w0,
            w1,
            (u) => railL(u) + off,
            (u) => E(u) + 0.85,
            (u) => E(u) + 1.2,
            { step: 0.5, uScale: 1.2, vScale: 0.35 },
          ),
        );
      const edge = L.RAMP_LATERAL - L.HALF_DECK;
      BB.add(
        mats.darkSteel,
        strip(MAIN, L.MERGE_U, w1, constant(edge + 0.02), railL, (u) => wTop(u), { step: 0.5 }),
      );
    }
    // loading ramp
    const r = L.rampGeometry(),
      ax = r.endX - r.startX,
      az = r.endZ - r.startZ,
      len = Math.hypot(ax, az),
      fx = ax / len,
      fz = az / len,
      y = L.BASE_DEPTH;
    const rampSide = mats.darkSteel;
    // diamond treadplate: rows of raised lozenges on dark steel (canvas, 1 m tile)
    const treadMat = (() => {
      const el = document.createElement('canvas');
      el.width = el.height = 256;
      const c = el.getContext('2d')!;
      c.fillStyle = '#5b6168';
      c.fillRect(0, 0, 256, 256);
      for (let j = 0; j < 8; j++)
        for (let i = 0; i < 8; i++) {
          const x = i * 32 + (j % 2 ? 16 : 0) + 8,
            yy = j * 32 + 8,
            rot = (i + j) % 2 ? 0.7 : -0.7;
          c.save();
          c.translate(x, yy);
          c.rotate(rot);
          c.fillStyle = '#2f3439';
          c.fillRect(-9, -2, 20, 6);
          c.fillStyle = '#aab1b8';
          c.fillRect(-10, -3, 20, 5);
          c.restore();
        }
      const t = new THREE.CanvasTexture(el);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      const m = MT.std(0x8a929a, { map: t, roughness: 0.55, metalness: 0.5, side: THREE.DoubleSide });
      m.envMap = env;
      m.envMapIntensity = 0.35;
      return m;
    })();
    {
      const lx = fz,
        lz = -fx,
        lipHd = Math.atan2(fx, fz);
      for (const s2 of [-1, 1]) {
        const px = r.endX + lx * s2 * (r.width / 2 + 0.5),
          pz = r.endZ + lz * s2 * (r.width / 2 + 0.5);
        BB.add(mats.hazard, box(0.35, r.rise + 0.9, 0.35, px, y, pz, lipHd));
      }
    }
    // had been sheared and stretched 1.7x wide to fit the sim's 16 x 7 m ramp, and came out kinked and squat.
    // It is now built here to exactly the sim's shape: one straight treadplate slope from a thin edge at the
    // floor to a squared-off high end, hazard bands along both top edges, closed riveted steel sides with
    // seams, and a hazard-striped high-end face with a row of amber lamps.
    {
      const lx = fz,
        lz = -fx,
        hw = r.width / 2,
        L0 = len,
        RISE = r.rise;
      const P = (a: number, b: number, h: number) => [r.startX + fx * a + lx * b, y + h, r.startZ + fz * a + lz * b];
      const hA = (a: number) => 0.02 + ((RISE - 0.02) * a) / L0;
      const quad = (mat: THREE.Material, A: number[], B: number[], C: number[], D: number[], uv: number[]) =>
        BB.add(
          mat,
          finish(
            [...A, ...B, ...C, ...A, ...C, ...D],
            [uv[0], uv[1], uv[2], uv[3], uv[4], uv[5], uv[0], uv[1], uv[4], uv[5], uv[6], uv[7]],
          ),
        );
      const slope = Math.hypot(L0, RISE);
      // treadplate top (UVs in metres: one tile = 1 m)
      quad(treadMat, P(0, -hw, hA(0)), P(0, hw, hA(0)), P(L0, hw, RISE), P(L0, -hw, RISE), [
        0,
        0,
        r.width,
        0,
        r.width,
        slope,
        0,
        slope,
      ]);
      // hazard bands along both top edges, just proud of the plate
      for (const sgn of [-1, 1]) {
        const o = sgn * hw,
          i = sgn * (hw - 0.55),
          lift = 0.012;
        quad(
          mats.hazardDecal,
          P(0, Math.min(o, i), hA(0) + lift),
          P(0, Math.max(o, i), hA(0) + lift),
          P(L0, Math.max(o, i), RISE + lift),
          P(L0, Math.min(o, i), RISE + lift),
          [0, 0, 0.5, 0, 0.5, slope / 1.1, 0, slope / 1.1],
        );
      }
      // sides: closed steel panels, a hazard band along the top edge, seam ribs every 4 m
      for (const sgn of [-1, 1]) {
        const b0 = sgn * hw;
        BB.add(
          rampSide,
          finish([...P(0, b0, 0), ...P(L0, b0, 0), ...P(L0, b0, RISE)], [0, 0, L0 / 2, 0, L0 / 2, RISE / 2]),
        );
        const band = 0.38;
        for (let a0 = 0; a0 < L0; a0 += 4) {
          const a1 = Math.min(L0, a0 + 4),
            t0 = hA(a0),
            t1 = hA(a1);
          if (t1 > band + 0.05)
            quad(
              mats.hazard,
              P(a0, b0 + sgn * 0.01, Math.max(0, t0 - band)),
              P(a1, b0 + sgn * 0.01, t1 - band),
              P(a1, b0 + sgn * 0.01, t1),
              P(a0, b0 + sgn * 0.01, t0),
              [a0 / 1.2, 0, a1 / 1.2, 0, a1 / 1.2, 0.35, a0 / 1.2, 0.35],
            );
          if (a1 < L0 - 0.1 && t1 > 0.6) {
            const q = P(a1, b0 + sgn * 0.04, 0);
            BB.add(mats.darkSteel, box(0.14, t1 - band - 0.02, 0.08, q[0], y, q[2], Math.atan2(fx, fz)));
          }
        }
      }
      // the squared-off high end: a hazard-striped face with a steel cap trim and a row of amber lamps
      quad(mats.hazard, P(L0, hw, 0), P(L0, -hw, 0), P(L0, -hw, RISE), P(L0, hw, RISE), [
        0,
        0,
        r.width / 1.2,
        0,
        r.width / 1.2,
        RISE / 1.2,
        0,
        RISE / 1.2,
      ]);
      // the heading, so `hd+PI/2` laid the 7 m cap trim along the slope, poking up through the treadplate as a
      // wedge, and the lamp bar stuck 1.5 m out of the face. With `hd` they run across the high-end face.
      {
        const hd = Math.atan2(fx, fz),
          q = P(L0 + 0.03, 0, 0);
        BB.add(mats.darkSteel, box(r.width + 0.1, 0.16, 0.12, q[0], y + RISE - 0.16, q[2], hd));
        const hq = P(L0 + 0.08, 0, 0);
        BB.add(mats.darkSteel, box(2.9, 0.62, 0.16, hq[0], y + RISE - 1.0, hq[2], hd));
        for (const k of [-1, 0, 1]) {
          const lq = P(L0 + 0.17, k * 0.9, 0);
          BB.add(mats.lampAmber, box(0.62, 0.4, 0.06, lq[0], y + RISE - 0.89, lq[2], hd));
        }
        baseHalos.push({ x: hq[0], y: y + RISE - 0.7, z: hq[2], color: new THREE.Color(1, 0.7, 0.2), size: 3 });
      }
    }
  }

  // ---------------------------------------------------------------- hatch hop (small wedge on the Desert Sprint)
  {
    const r = L.hatchHopGeometry(),
      ax = r.endX - r.startX,
      az = r.endZ - r.startZ,
      len = Math.hypot(ax, az),
      fx = ax / len,
      fz = az / len,
      lx = fz,
      lz = -fx,
      hw = r.width / 2;
    // It sits where the road is still climbing out of the cut: follow the road surface (it used to float).
    const y0 = E(L.HATCH_HOP.u0),
      y1 = E(L.HATCH_HOP.u0 + L.HATCH_HOP.length);
    const S0L = [r.startX + lx * hw, y0 + 0.03, r.startZ + lz * hw],
      S0R = [r.startX - lx * hw, y0 + 0.03, r.startZ - lz * hw],
      T1L = [r.endX + lx * hw, y1 + r.rise, r.endZ + lz * hw],
      T1R = [r.endX - lx * hw, y1 + r.rise, r.endZ - lz * hw];
    const B1L = [r.endX + lx * hw, y1, r.endZ + lz * hw],
      B1R = [r.endX - lx * hw, y1, r.endZ - lz * hw];
    // A plain steel ramp, with a hazard lip where it leaves the road (the striped top read as floor).
    BA.add(hopMat, finish([...S0R, ...S0L, ...T1L, ...S0R, ...T1L, ...T1R], [0, 0, 1, 0, 1, 3, 0, 0, 1, 3, 0, 3]));
    const lipL = [r.endX + lx * hw, y1 + r.rise, r.endZ + lz * hw],
      lipR = [r.endX - lx * hw, y1 + r.rise, r.endZ - lz * hw];
    const lb = (p: number[]) => [p[0], p[1] - 0.3, p[2]];
    BA.add(
      mats.hazard,
      finish([...lipR, ...lipL, ...lb(lipL), ...lipR, ...lb(lipL), ...lb(lipR)], [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]),
    );
    BA.add(hopMat, finish([...S0L, ...B1L, ...T1L], [0, 0, 1, 0, 1, 0.4]));
    BA.add(hopMat, finish([...S0R, ...T1R, ...B1R], [0, 0, 1, 0.4, 1, 0]));
    BA.add(
      hopMat,
      finish([...B1L, ...B1R, ...T1R, ...B1L, ...T1R, ...T1L], [0, 0, 1, 0, 1, 0.4, 0, 0, 1, 0.4, 0, 0.4]),
    );
  }

  // ---------------------------------------------------------------- tractor-beam boost pads
  const beams: THREE.ShaderMaterial[] = [];
  for (const b of L.BOOST_PADS) {
    const BX = zone((b.u0 + b.u1) / 2) ? BB : BA;
    // Owner: no vertical glow over the pads, just the chevrons.
    BX.add(
      mats.chevron,
      strip(MAIN, b.u0, b.u1, constant(b.lateralMax), constant(b.lateralMin), E, { step: 2, vScale: 4, lift: 0.05 }),
    );
  }

  // ---------------------------------------------------------------- the toxic spill (sticky), its drum, forklift and the two signs before it
  {
    const T = L.TOXIC;
    BB.add(
      DMT.gooMaterial(T.u1 - T.u0, T.lateralMax - T.lateralMin),
      strip(MAIN, T.u0, T.u1, constant(T.lateralMax), constant(T.lateralMin), E, {
        step: 1.5,
        vScale: T.u1 - T.u0,
        lift: 0.065,
      }),
    );
    const D = L.TOXIC_DRUM,
      F = L.TOXIC_FORKLIFT;
    // Owner: barrel turned 90 degrees clockwise, forklift 50% bigger and turned 90 degrees counter-clockwise.
    if (!put('toxic-drum', baseDeco, D.x, D.y, D.z, D.heading, (s) => 1.3 / s.y)) {
      const g = new THREE.CylinderGeometry(0.65, 0.65, 1.6, 14);
      g.rotateZ(Math.PI / 2);
      BB.add(mats.hazard, place(g, D.x, D.y + 0.65, D.z, D.heading));
    }
    {
      const fp = MAIN.pointAt(F.u, railR(F.u) - 3.6);
      if (!put('tipped-forklift', baseDeco, fp.x, F.y, fp.z, F.heading + 0.5 + Math.PI / 2, (s) => 6.3 / s.x)) {
        BB.add(mats.hazard, box(5.7, 3.9, 3, fp.x, F.y, fp.z, F.heading + 0.5 + Math.PI / 2));
      }
    }
    baseHalos.push({ x: D.x, y: D.y + 0.6, z: D.z, color: PAL.lime, size: 5 });
    // radiation signs before the spill, both sides, facing oncoming karts.
    // edge clear of the wall, over the shoulder (above kart height), turned a little towards the road. No pole.
    for (const s0 of L.TOXIC_SIGNS)
      for (const side of [-1, 1] as const) {
        const u = s0.u + (side > 0 ? 6 : 0),
          rail = side > 0 ? railL(u) : railR(u),
          hd = MAIN.headingAt(u),
          y = E(u) + 2.9,
          OUT = 1.05;
        const p = MAIN.pointAt(u, rail - side * OUT),
          w = MAIN.pointAt(u, rail);
        const g = new THREE.Group();
        g.position.set(p.x, y, p.z);
        g.rotation.y = hd + Math.PI + side * 0.35;
        const face = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), mats.sign);
        face.position.z = 0.03;
        g.add(face);
        const back = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.18, 0.03), mats.darkSteel);
        back.rotation.z = Math.PI / 4;
        g.add(back);
        baseDeco.add(g);
        // wall plate and the arm from the wall to the back of the sign, just above its top corner
        const arm = new THREE.Group();
        arm.position.set(w.x, y + 0.95, w.z);
        arm.rotation.y = hd;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(OUT, 0.1, 0.1), mats.darkSteel);
        bar.position.x = (-side * OUT) / 2;
        arm.add(bar);
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.36), mats.darkSteel);
        plate.position.x = -side * 0.03;
        arm.add(plate);
        const drop = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.06), mats.darkSteel);
        drop.position.set(-side * OUT, -0.12, 0);
        arm.add(drop);
        baseDeco.add(arm);
      }
  }

  // ---------------------------------------------------------------- base furnishing: what is clear of the road down here
  const baseRoad: { x: number; z: number; w: number }[] = [];
  for (let u = M.bayA - 80; u < M.decon + 40; u += 1)
    if (E(u) < L.BASE_DEPTH + L.BALCONY_RISE + 1) {
      const p = MAIN.pointAt(u, 0);
      baseRoad.push({ x: p.x, z: p.z, w: half(u) + L.RAIL_OFFSET });
    }
  const deckPts2: { x: number; z: number }[] = [];
  for (let u = L.DECK_START_U - 8; u < L.MERGE_END_U + 2; u += 1) {
    const p = DECK.pointAt(u, 0);
    deckPts2.push({ x: p.x, z: p.z });
  }
  const roadGap = (x: number, z: number) => {
    let g = 1e9;
    for (const q of baseRoad) {
      const d = Math.hypot(x - q.x, z - q.z) - q.w;
      if (d < g) g = d;
    }
    for (const q of deckPts2) {
      const d = Math.hypot(x - q.x, z - q.z) - L.HALF_DECK - 0.5;
      if (d < g) g = d;
    }
    return g;
  };
  /** The open floor in front of each bay's painted name (kept clear of rooms and clutter): a parked saucer's spot. */
  const letterSpots = new Map<string, P2>();
  const blockers: { x: number; z: number; r: number }[] = L.PARKED_SAUCERS.map((sc) => ({
    x: sc.x,
    z: sc.z,
    r: L.SAUCER_ISLAND_RADIUS + 2.5,
  }));
  // floor clutter out of a 36 m x 30 m patch of floor in front of each bay's lettering (on its longest wall).
  for (const r of ROOMS) {
    let best = 0,
      bi = 0;
    for (let i = 0; i < r.h.length; i++) {
      const a = r.h[i],
        b = r.h[(i + 1) % r.h.length],
        l = Math.hypot(b.x - a.x, b.z - a.z);
      if (l > best) {
        best = l;
        bi = i;
      }
    }
    let cx = 0,
      cz = 0;
    for (const q of r.h) {
      cx += q.x;
      cz += q.z;
    }
    cx /= r.h.length;
    cz /= r.h.length;
    const a = r.h[bi],
      b = r.h[(bi + 1) % r.h.length],
      mx = (a.x + b.x) / 2,
      mz = (a.z + b.z) / 2,
      tx = (b.x - a.x) / best,
      tz = (b.z - a.z) / best;
    let nx = -tz,
      nz = tx;
    if ((cx - mx) * nx + (cz - mz) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    for (let t = -16; t <= 16; t += 8)
      for (let n = 5; n <= 29; n += 8) blockers.push({ x: mx + tx * t + nx * n, z: mz + tz * t + nz * n, r: 5 });
    letterSpots.set(r.id, { x: mx + nx * 15, z: mz + nz * 15 });
  }
  for (const d of L.BAY_DOORS) {
    const hd = MAIN.headingAt(d.u),
      p = MAIN.pointAt(d.u, d.side * (half(d.u) + L.RAIL_OFFSET + ROOM_PAD - 3.5));
    for (let i = -3; i <= 3; i++)
      blockers.push({ x: p.x + Math.sin(hd) * i * 4.5, z: p.z + Math.cos(hd) * i * 4.5, r: 3.5 });
  }
  const edgeDist = (h: P2[], q: P2) => {
    let m = 1e9;
    for (let i = 0; i < h.length; i++) {
      const a = h[i],
        b = h[(i + 1) % h.length],
        dx = b.x - a.x,
        dz = b.z - a.z,
        t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.z - a.z) * dz) / (dx * dx + dz * dz)));
      m = Math.min(m, Math.hypot(q.x - a.x - dx * t, q.z - a.z - dz * t));
    }
    return m;
  };
  const taken: { x: number; z: number; r: number }[] = [];
  const SAUCER_PARKS: { x: number; z: number }[] = [];
  const clearAt = (h: P2[], x: number, z: number, gap: number) =>
    inHull(h, { x, z }) &&
    edgeDist(h, { x, z }) > 1.2 &&
    blockers.every((b) => Math.hypot(x - b.x, z - b.z) > b.r) &&
    taken.every((o) => Math.hypot(x - o.x, z - o.z) > o.r) &&
    roadGap(x, z) > gap;
  // one in the hall. First on show in front of each bay's painted name (BAY A / BAY B: that floor is kept clear,
  // and you look at it from the road), then Bay A's second on the open floor well clear of the road, the walls and
  // the bay doors, where it is in front of you for the most road. Rooms and clutter keep clear of them.
  {
    const want: Record<string, number> = { 'bay-a': 2, hall: 1 },
      COSP = Math.cos((35 * Math.PI) / 180);
    for (const r of ROOMS) {
      let x0 = 1e9,
        x1 = -1e9,
        z0 = 1e9,
        z1 = -1e9;
      for (const q of r.h) {
        x0 = Math.min(x0, q.x);
        x1 = Math.max(x1, q.x);
        z0 = Math.min(z0, q.z);
        z1 = Math.max(z1, q.z);
      }
      const eyes: { x: number; z: number; hd: number }[] = [];
      for (let u = r.u0; u < r.u1; u += 3)
        if (zone(u) === r.id) {
          const e = MAIN.pointAt(u, 0);
          eyes.push({ x: e.x, z: e.z, hd: MAIN.headingAt(u) });
        }
      const cands: { x: number; z: number; v: number }[] = [];
      for (let x = x0 + 8; x < x1 - 8; x += 3)
        for (let z = z0 + 8; z < z1 - 8; z += 3) {
          if (!inHull(r.h, { x, z }) || edgeDist(r.h, { x, z }) < 9 || roadGap(x, z) < 11) continue;
          if (!blockers.every((b) => Math.hypot(x - b.x, z - b.z) > b.r + 6.5)) continue;
          if (deckPts2.some((q) => Math.hypot(x - q.x, z - q.z) < L.HALF_DECK + 14)) continue; // not by or under the Catwalk
          let v = 0;
          for (const e of eyes) {
            const dx = x - e.x,
              dz = z - e.z,
              d = Math.hypot(dx, dz);
            if (d > 15 && d < 120 && (dx * Math.sin(e.hd) + dz * Math.cos(e.hd)) / d > COSP) v++;
          }
          cands.push({ x, z, v });
        }
      cands.sort((a, b) => b.v - a.v);
      let n = 0;
      {
        const ls = letterSpots.get(r.id);
        if (ls && roadGap(ls.x, ls.z) >= 10 && (want[r.id] ?? 0) > 0) {
          SAUCER_PARKS.push({ x: ls.x, z: ls.z });
          n++;
        }
      }
      for (const c of cands) {
        if (n >= (want[r.id] ?? 0)) break;
        if (SAUCER_PARKS.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < 40)) continue;
        SAUCER_PARKS.push({ x: c.x, z: c.z });
        n++;
      }
    }
    for (const sp of SAUCER_PARKS) {
      const y = L.BASE_DEPTH,
        yaw = sp.x * 0.3;
      blockers.push({ x: sp.x, z: sp.z, r: 9 });
      // a painted parking pad under it
      BB.add(
        mats.hazardDecal,
        place(
          new THREE.RingGeometry(L.SAUCER_RADIUS + 0.6, L.SAUCER_RADIUS + 1.2, 48).rotateX(-Math.PI / 2),
          sp.x,
          y + 0.04,
          sp.z,
        ),
      );
      if (
        !put('sport-model-saucer', baseDeco, sp.x, y, sp.z, yaw, (sz) => (2 * L.SAUCER_RADIUS) / Math.max(sz.x, sz.z))
      ) {
        const g = new THREE.SphereGeometry(L.SAUCER_RADIUS, 32, 12);
        g.scale(1, 0.28, 1);
        BB.add(mats.steel, place(g, sp.x, y + 1.9, sp.z));
      }
      baseHalos.push({ x: sp.x, y: y + 1, z: sp.z, color: new THREE.Color(0.55, 0.8, 1), size: 9 });
    }
  }
  /** A box in a local frame: centre c, heading hd; a = metres forward, b = metres to the left. */
  const frame = (cx: number, cz: number, hd: number) => {
    const fx = Math.sin(hd),
      fz = Math.cos(hd),
      lx = Math.cos(hd),
      lz = -Math.sin(hd);
    return (mat: THREE.Material, w: number, h: number, d: number, a: number, b: number, y: number, yaw = 0) =>
      BB.add(mat, box(w, h, d, cx + fx * a + lx * b, y, cz + fz * a + lz * b, hd + yaw));
  };

  // Hangar rooms: the bays are divided up by little rooms along the road (workshop, office, locker room),
  // glass-fronted so you can see in, each with a fire extinguisher by its door.
  // Owner: the first ones were tiny (looked like filing cabinets) and crowded the saucers. Now fewer, much
  // bigger rooms (10 m tall), none near the parked sport-model saucers.
  const WH = 10;
  // back wall the furniture stands out against, and ceiling light bars inside.
  const roomGlass = (mats.glass as THREE.MeshStandardMaterial).clone();
  roomGlass.opacity = 0.1;
  roomGlass.envMapIntensity = 0.25;
  const roomBack = MT.std(0xe4e9ec, { roughness: 0.85, emissive: 0x2a3036 });
  let nMods = 0;
  const roomProps = new Map<PropName, Map<string, Copy[]>>();
  const roomProp = (name: PropName, room: string, c: Copy) => {
    let m = roomProps.get(name);
    if (!m) roomProps.set(name, (m = new Map()));
    let l = m.get(room);
    if (!l) m.set(room, (l = []));
    l.push(c);
  };
  const nearSaucer = (x: number, z: number) => L.PARKED_SAUCERS.some((sc) => Math.hypot(x - sc.x, z - sc.z) < 34);
  for (const r of ROOMS) {
    let here = 0;
    for (const off of [5])
      for (let u = r.u0; u < r.u1 && here < 6; u += 3) {
        if (zone(u) !== r.id) continue;
        // from the first hairpin you only saw their backs. Rooms only go beside road that is down on the hangar floor.
        if (E(u) > L.BASE_DEPTH + 1) continue;
        for (const s of [1, -1] as const) {
          // deep), so the back wall and its furniture are much nearer the glass.
          // The whole turned footprint has to clear the road and fit the hangar, so smaller rooms are tried too.
          for (const [w, d] of [
            [28, 10],
            [22, 8.5],
            [18, 8],
            [14, 7],
          ]) {
            // On a bend, a room set 20-30 m out from station u stands beside a different part of the curve, so turning
            // it from u's heading can leave it side-on to the road: it is turned from (and set out from) the nearest station.
            const lat = (w / 2) * Math.sin(BUILDING_TURN) + (d / 2) * Math.cos(BUILDING_TURN),
              out = (v: number) => s * (half(v) + L.RAIL_OFFSET + off + lat);
            let ur = u,
              c = MAIN.pointAt(u, out(u));
            for (let it = 0; it < 3; it++) {
              ur = MAIN.nearest(c.x, c.z, ur, 60).u;
              c = MAIN.pointAt(ur, out(ur));
            }
            const hd = MAIN.headingAt(ur) - s * BUILDING_TURN;
            const fx = Math.sin(hd),
              fz = Math.cos(hd),
              lx = Math.cos(hd),
              lz = -Math.sin(hd);
            let ok = !nearSaucer(c.x, c.z);
            for (let a = -w / 2; a <= w / 2 + 0.01 && ok; a += 2)
              for (let b = -d / 2; b <= d / 2 + 0.01 && ok; b += 2)
                ok = clearAt(r.h, c.x + fx * a + lx * b, c.z + fz * a + lz * b, 3.6);
            if (!ok) continue;
            taken.push({ x: c.x, z: c.z, r: Math.hypot(w, d) / 2 + 2 });
            buildRoom(c.x, c.z, hd, w, d, s, nMods % 3, r.id);
            nMods++;
            here++;
            break;
          }
        }
      }
  }
  for (const [name, byRoom] of roomProps) for (const list of byRoom.values()) many(name, baseDeco, list);
  // an overhead crane beam, and the bay name painted big on the wall.
  {
    const bayTex = (txt: string) => {
      const c = document.createElement('canvas');
      c.width = 1024;
      c.height = 320;
      const g = c.getContext('2d')!;
      g.fillStyle = 'rgba(0,0,0,0)';
      g.fillRect(0, 0, 1024, 320);
      g.fillStyle = '#e8b923';
      g.font = 'bold 230px Arial Black, Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(txt, 512, 170);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    ROOMS.forEach((r, ri) => {
      const y = L.BASE_DEPTH,
        rr = mulberry32(4100 + ri);
      let cx = 0,
        cz = 0;
      for (const q of r.h) {
        cx += q.x;
        cz += q.z;
      }
      cx /= r.h.length;
      cz /= r.h.length;
      // painted bay name on the longest wall
      let best = 0,
        bi = 0;
      for (let i = 0; i < r.h.length; i++) {
        const a = r.h[i],
          b = r.h[(i + 1) % r.h.length],
          l = Math.hypot(b.x - a.x, b.z - a.z);
        if (l > best) {
          best = l;
          bi = i;
        }
      }
      {
        const a = r.h[bi],
          b = r.h[(bi + 1) % r.h.length],
          mx = (a.x + b.x) / 2,
          mz = (a.z + b.z) / 2;
        let nx = -(b.z - a.z),
          nz = b.x - a.x;
        const nl = Math.hypot(nx, nz);
        nx /= nl;
        nz /= nl;
        if ((cx - mx) * nx + (cz - mz) * nz < 0) {
          nx = -nx;
          nz = -nz;
        }
        // (2026-11-21: a little higher, so the 10 m hangar rooms between it and the road hide less of it)
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(34, 10.6),
          new THREE.MeshStandardMaterial({
            map: bayTex(ri === 0 ? 'BAY A' : 'BAY B'),
            transparent: true,
            roughness: 0.9,
          }),
        );
        m.position.set(mx + nx * 0.15, y + 14.6, mz + nz * 0.15);
        m.rotation.y = Math.atan2(nx, nz);
        baseDeco.add(m);
      }
      // overhead crane beams across the room
      let x0 = 1e9,
        x1 = -1e9,
        z0 = 1e9,
        z1 = -1e9;
      for (const q of r.h) {
        x0 = Math.min(x0, q.x);
        x1 = Math.max(x1, q.x);
        z0 = Math.min(z0, q.z);
        z1 = Math.max(z1, q.z);
      }
      for (const f of [0.35, 0.7]) {
        const z = z0 + (z1 - z0) * f;
        // clip the beam to the room's walls at this z
        let bx0 = 1e9,
          bx1 = -1e9;
        for (let i = 0; i < r.h.length; i++) {
          const a = r.h[i],
            b = r.h[(i + 1) % r.h.length];
          if ((a.z - z) * (b.z - z) <= 0 && a.z !== b.z) {
            const x = a.x + ((b.x - a.x) * (z - a.z)) / (b.z - a.z);
            bx0 = Math.min(bx0, x);
            bx1 = Math.max(bx1, x);
          }
        }
        if (bx1 - bx0 < 10) continue;
        bx0 += 0.5;
        bx1 -= 0.5;
        BB.add(mats.pipeYellow, box(bx1 - bx0, 1.2, 1, (bx0 + bx1) / 2, y + ROOM_H - 3.2, z));
        const hx = bx0 + (bx1 - bx0) * (0.3 + 0.4 * rr());
        BB.add(mats.darkSteel, box(1.4, 1, 2.2, hx, y + ROOM_H - 4.2, z));
        BB.add(mats.steel, box(0.08, 6, 0.08, hx, y + ROOM_H - 10.2, z));
        BB.add(mats.pipeYellow, box(0.7, 0.7, 0.7, hx, y + ROOM_H - 10.9, z));
      }
      // floor clutter on a grid of clear spots
      let n = 0;
      for (let x = x0 + 6; x < x1 - 6; x += 7)
        for (let z = z0 + 6; z < z1 - 6; z += 7) {
          if (n >= 22 || rr() < 0.45) continue;
          const jx = x + (rr() - 0.5) * 3,
            jz = z + (rr() - 0.5) * 3;
          if (!clearAt(r.h, jx, jz, 4) || L.PARKED_SAUCERS.some((sc) => Math.hypot(jx - sc.x, jz - sc.z) < 12))
            continue;
          let ok = true;
          for (let k = 0; k < 6 && ok; k++) {
            const a = (k / 6) * Math.PI * 2;
            ok = clearAt(r.h, jx + Math.cos(a) * 2.4, jz + Math.sin(a) * 2.4, 3.2);
          }
          if (!ok) continue;
          taken.push({ x: jx, z: jz, r: 3 });
          n++;
          const yaw = rr() * Math.PI * 2,
            kind = n % 4,
            m = frame(jx, jz, yaw);
          if (kind === 0) {
            // crate stack on a pallet
            m(mats.wood, 2.4, 0.15, 2.4, 0, 0, y);
            const h = 1 + Math.floor(rr() * 3);
            for (let i = 0; i < h; i++)
              m(
                i % 2 ? mats.shelfWood : mats.wood,
                1.9 - i * 0.2,
                1.1,
                1.9 - i * 0.2,
                (rr() - 0.5) * 0.2,
                (rr() - 0.5) * 0.2,
                y + 0.15 + i * 1.1,
                (rr() - 0.5) * 0.3,
              );
          } else if (kind === 1) {
            // fuel drums
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * Math.PI * 2,
                rad = i ? 1 : 0;
              BB.add(
                i % 2 ? mats.pipeYellow : mats.hazard,
                place(
                  new THREE.CylinderGeometry(0.45, 0.45, 1.25, 14).translate(0, 0.625, 0),
                  jx + Math.cos(a + yaw) * rad,
                  y,
                  jz + Math.sin(a + yaw) * rad,
                ),
              );
            }
          } else if (kind === 2) {
            // pallet rack with crates
            for (const a of [-2.2, 2.2]) for (const b of [-0.6, 0.6]) m(mats.toolRed, 0.15, 5, 0.15, a, b, y);
            for (const yy of [0.1, 1.8, 3.5]) m(mats.locker, 1.4, 0.12, 4.6, 0, 0, y + yy);
            for (const yy of [0.22, 1.92, 3.62])
              for (const a of [-1.2, 1.2]) if (rr() < 0.8) m(mats.wood, 1.1, 1.2, 1.6, a, 0, y + yy);
          } else {
            // aircraft tug
            m(mats.pipeYellow, 1.8, 1, 3.2, 0, 0, y + 0.35);
            m(mats.darkSteel, 1.6, 0.9, 1.2, 0, -0.6, y + 1.35);
            m(mats.glass, 1.5, 0.7, 0.05, 0, 0, y + 1.5);
            for (const a of [-1.1, 1.1])
              for (const b of [-1.15, 1.15]) {
                const g = new THREE.CylinderGeometry(0.4, 0.4, 0.35, 12);
                g.rotateZ(Math.PI / 2);
                BB.add(
                  mats.black,
                  place(
                    g,
                    jx + Math.sin(yaw) * a + Math.cos(yaw) * b,
                    y + 0.4,
                    jz + Math.cos(yaw) * a - Math.sin(yaw) * b,
                    yaw,
                  ),
                );
              }
          }
        }
    });
  }
  function buildRoom(
    cx: number,
    cz: number,
    hd: number,
    w: number,
    d: number,
    side: 1 | -1,
    kind: number,
    rid: string,
  ) {
    const y = L.BASE_DEPTH,
      m = frame(cx, cz, hd),
      bf = (-side * d) / 2,
      bb = (side * d) / 2,
      rr = mulberry32(Math.round(cx * 7 + cz * 13));
    const backWall = (name: PropName, a: number, s: number | THREE.Vector3) => {
      const p = props.get(name);
      if (!p) return false;
      const S = typeof s === 'number' ? new THREE.Vector3(s, s, s) : s,
        b = bb - side * (0.15 + (p.size.z * S.z) / 2);
      roomProp(
        name,
        rid,
        copy(
          cx + Math.sin(hd) * a + Math.cos(hd) * b,
          y,
          cz + Math.cos(hd) * a - Math.sin(hd) * b,
          hd - (side * Math.PI) / 2,
          S,
        ),
      );
      return true;
    };
    // walls: back, ends, roof
    m(mats.partition, 0.25, WH, w, 0, bb, y);
    for (const a of [-w / 2, w / 2]) m(mats.partition, d, WH, 0.25, a, 0, y);
    m(mats.roof, d + 0.3, 0.25, w + 0.3, 0, 0, y + WH);
    // front: a low sill, a tall shopfront window (0.7 to 6 m, was a 2.3 m strip), a header, the doorway near the
    // downstream end
    const d0 = w / 2 - 3.4,
      d1 = w / 2 - 1.2,
      gl = d0 + w / 2,
      GT = 6;
    m(mats.partition, 0.25, 0.7, gl, -w / 2 + gl / 2, bf, y);
    m(roomGlass, 0.06, GT - 0.7, gl, -w / 2 + gl / 2, bf, y + 0.7);
    for (let a = -w / 2 + 3; a < d0 - 0.5; a += 3) m(mats.steel, 0.14, GT - 0.7, 0.12, a, bf, y + 0.7);
    m(mats.darkSteel, 0.3, 0.25, gl, -w / 2 + gl / 2, bf, y + GT);
    m(mats.partition, 0.25, WH - GT - 0.25, w, 0, bf, y + GT + 0.25);
    m(mats.partition, 0.25, GT + 0.25, w / 2 - d1, (d1 + w / 2) / 2, bf, y);
    m(mats.partition, 0.25, GT + 0.25 - 3.4, d1 - d0, (d0 + d1) / 2, bf, y + 3.4);
    for (const a of [d0, d1]) m(mats.steel, 0.32, 3.4, 0.14, a, bf, y);
    // roof rail, so it reads as a building not a box
    for (const a of [-w / 2 + 0.6, w / 2 - 0.6]) m(mats.steel, 0.15, 1.1, 0.15, a, bf - side * 0.1, y + WH);
    m(mats.steel, 0.1, 0.1, w - 1, 0, bf - side * 0.1, y + WH + 1.05);
    m(mats.hazard, 0.3, 0.35, w, 0, bf, y + WH - 0.9);
    // lit inside: pale back wall, two light bars under the roof, a pool of light on the floor
    m(roomBack, 0.02, WH - 0.6, w - 0.6, 0, bb - side * 0.14, y + 0.05);
    for (const k of [-0.25, 0.2]) m(mats.lightPanel, 1, 0.1, w - 3, 0, k * d * side, y + WH - 0.2);
    BB.add(poolMat, place(new THREE.PlaneGeometry(d - 1, w - 2).rotateX(-Math.PI / 2), cx, y + 0.05, cz, hd));
    // fire extinguisher on the outside wall beside the door, with its red sign above
    const fe = d0 - 0.55,
      fb = bf - side * 0.22;
    BB.add(
      mats.toolRed,
      place(
        new THREE.CylinderGeometry(0.14, 0.14, 0.6, 12),
        cx + Math.sin(hd) * fe + Math.cos(hd) * fb,
        y + 1.15,
        cz + Math.cos(hd) * fe - Math.sin(hd) * fb,
      ),
    );
    m(mats.black, 0.12, 0.12, 0.08, fe, fb, y + 1.45);
    m(mats.darkSteel, 0.06, 0.5, 0.3, fe, bf - side * 0.13, y + 0.9);
    m(mats.toolRed, 0.05, 0.4, 0.32, fe, bf - side * 0.15, y + 1.7);
    // inside
    const ib = bb - side * 0.55;
    if (kind === 0 && props.get('workbench-set')) {
      for (const a of [-w / 4, w / 4 - 1]) backWall('workbench-set', a, 1.15);
      BB.add(
        mats.hazard,
        place(
          new THREE.CylinderGeometry(0.45, 0.45, 1.2, 14),
          cx + Math.sin(hd) * (-w / 2 + 1.2) + Math.cos(hd) * (bf + side * 1.2),
          y + 0.6,
          cz + Math.cos(hd) * (-w / 2 + 1.2) - Math.sin(hd) * (bf + side * 1.2),
        ),
      );
    } else if (kind === 0) {
      // workshop: two rolling tool chests and a workbench
      for (const a of [-w / 4, w / 4 - 1]) {
        m(mats.toolRed, 0.62, 1.05, 1.3, a, ib, y);
        for (const yy of [0.25, 0.47, 0.69, 0.9]) m(mats.darkSteel, 0.64, 0.035, 1.2, a, ib, y + yy);
        m(mats.toolRed, 0.5, 0.35, 0.95, a, ib, y + 1.05);
        m(mats.steel, 0.52, 0.04, 0.5, a, ib, y + 1.4);
      }
      m(mats.wood, 1, 0.08, 3.2, w / 4 + 2.2 > w / 2 - 1 ? 0 : w / 4 + 2.2, ib, y + 0.92);
      for (const da of [-1.4, 1.4])
        for (const db of [-0.4, 0.4])
          m(mats.darkSteel, 0.08, 0.92, 0.08, (w / 4 + 2.2 > w / 2 - 1 ? 0 : w / 4 + 2.2) + da, ib + db, y);
      BB.add(
        mats.hazard,
        place(
          new THREE.CylinderGeometry(0.45, 0.45, 1.2, 14),
          cx + Math.sin(hd) * (-w / 2 + 1.2) + Math.cos(hd) * (bf + side * 1.2),
          y + 0.6,
          cz + Math.cos(hd) * (-w / 2 + 1.2) - Math.sin(hd) * (bf + side * 1.2),
        ),
      );
    } else if (kind === 1) {
      // office: a messy desk (monitor, papers everywhere, a mug), chair, filing cabinet
      const a = -w / 6,
        b = ib - side * 0.6;
      m(mats.wood, 1, 0.06, 2.2, a, b, y + 0.74);
      for (const da of [-1, 1]) for (const db of [-0.42, 0.42]) m(mats.darkSteel, 0.06, 0.74, 0.06, a + da, b + db, y);
      m(mats.black, 0.3, 0.42, 0.62, a + 0.4, b + side * 0.25, y + 0.8);
      m(mats.screen, 0.02, 0.34, 0.54, a + 0.4, b + side * 0.09, y + 0.84);
      m(mats.black, 0.2, 0.05, 0.25, a + 0.4, b + side * 0.25, y + 0.8);
      for (let i = 0; i < 9; i++)
        m(mats.paper, 0.3, 0.01, 0.22, a - 0.8 + rr() * 1.4, b - 0.35 + rr() * 0.7, y + 0.8 + i * 0.006, rr() * 3);
      for (let i = 0; i < 5; i++)
        m(mats.paper, 0.3, 0.01, 0.22, a - 1.5 + rr() * 3, b - side * (0.8 + rr() * 1.5), y + 0.01, rr() * 3);
      BB.add(
        mats.paper,
        place(
          new THREE.CylinderGeometry(0.05, 0.045, 0.12, 10),
          cx + Math.sin(hd) * (a - 0.5) + Math.cos(hd) * b,
          y + 0.86,
          cz + Math.cos(hd) * (a - 0.5) - Math.sin(hd) * b,
        ),
      );
      m(mats.black, 0.5, 0.08, 0.5, a, b - side * 0.75, y + 0.45);
      m(mats.black, 0.08, 0.55, 0.5, a, b - side * 1.0, y + 0.5);
      m(mats.darkSteel, 0.06, 0.45, 0.06, a, b - side * 0.75, y);
      m(mats.locker, 0.55, 1.3, 0.6, a + 1.8, ib, y);
      for (const yy of [0.4, 0.85]) m(mats.steel, 0.57, 0.03, 0.3, a + 1.8, ib, y + yy);
      m(mats.paper, 0.55, 0.04, 0.4, a + 1.8, ib, y + 1.3, 0.3);
      {
        const cx0 = props.get('control-console')?.size.x ?? 2.73,
          lo = a + 1.8 + 0.6,
          hi = w / 2 - 0.35;
        const sc = hi - lo >= 2 * cx0 * 1.2 + 0.5 ? 1.2 : hi - lo >= 2 * cx0 + 0.5 ? 1 : 1.2,
          cw = cx0 * sc,
          n = hi - lo >= 2 * cw + 0.5 ? 2 : 1,
          gap = (hi - lo - n * cw) / (n + 1);
        for (let i = 0; i < n; i++) backWall('control-console', lo + gap * (i + 1) + cw * (i + 0.5), sc);
      }
    } else if (props.get('locker-bank')) {
      const n = Math.max(2, Math.floor((w - 3) / 3.7));
      for (let i = 0; i < n; i++)
        backWall('locker-bank', -((n - 1) * 3.7) / 2 + i * 3.7, new THREE.Vector3(1, 1, 0.55));
      m(mats.wood, 0.4, 0.06, 3.2, 0, ib - side * 1.6, y + 0.45);
      for (const da of [-1.4, 1.4]) m(mats.darkSteel, 0.3, 0.45, 0.06, da, ib - side * 1.6, y);
    } else {
      // locker room: a row of lockers along the back wall and a bench
      const n = Math.max(4, Math.floor((w - 3) / 0.62));
      for (let i = 0; i < n; i++) {
        const a = -((n - 1) * 0.62) / 2 + i * 0.62;
        m(mats.locker, 0.55, 2, 0.58, a, ib, y);
        for (const yy of [1.62, 1.72, 1.82]) m(mats.darkSteel, 0.57, 0.03, 0.36, a, ib, y + yy);
        m(mats.steel, 0.58, 0.16, 0.04, a + 0.2, ib, y + 1.05);
      }
      m(mats.wood, 0.4, 0.06, 3.2, 0, ib - side * 1.6, y + 0.45);
      for (const da of [-1.4, 1.4]) m(mats.darkSteel, 0.3, 0.45, 0.06, da, ib - side * 1.6, y);
    }
    baseHalos.push({ x: cx, y: y + WH - 0.6, z: cz, color: PAL.cool, size: 3 });
  }

  // Containment portal: a steel frame across the passage (jambs either side of each door slot, a hazard
  // header carrying the lane signals) and a floor track the doors run in, so it reads as a blast door.
  {
    const u = L.DOORS.u,
      hd = MAIN.headingAt(u),
      y = E(u),
      c = MAIN.pointAt(u, 0),
      wd = railL(u) - railR(u);
    BB.add(mats.darkSteel, box(wd + 0.4, 1.2, 3.2, c.x, y + TUNNEL_H - 1.2, c.z, hd));
    {
      const q = MAIN.pointAt(u - 1.62, 0);
      BB.add(mats.hazard, box(wd, 0.7, 0.06, q.x, y + TUNNEL_H - 1.0, q.z, hd));
    }
    for (const s of [-1, 1])
      for (const du of [-1.3, 1.3]) {
        const q = MAIN.pointAt(u + du, (s > 0 ? railL(u) : railR(u)) - s * 0.2);
        BB.add(mats.darkSteel, box(0.45, TUNNEL_H, 0.7, q.x, y, q.z, hd));
        BB.add(mats.hazard, box(0.47, 1.2, 0.72, q.x, y + 0.2, q.z, hd));
      }
    BB.add(mats.black, strip(MAIN, u - 0.75, u + 0.75, railL, railR, E, { step: 0.75, lift: 0.03 }));
    for (const du of [-0.8, 0.8])
      BB.add(
        mats.hazardDecal,
        strip(MAIN, u + du - 0.12, u + du + 0.12, railL, railR, E, { step: 0.24, lift: 0.04, vScale: 1 }),
      );
  }
  // Depth markers stencilled on the outside wall on the way down, and a green conduit glow near the bottom.
  {
    const tex = (txt: string) => {
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 256;
      const g = cv.getContext('2d')!;
      g.fillStyle = '#1d2126';
      g.fillRect(0, 0, 512, 256);
      g.strokeStyle = '#e8b923';
      g.lineWidth = 14;
      g.strokeRect(10, 10, 492, 236);
      g.fillStyle = '#e8b923';
      g.font = 'bold 150px Arial Black, Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(txt, 256, 135);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: t, toneMapped: false, side: THREE.DoubleSide });
    };
    // boards on a curved wall that slopes down with the road (their ends sank into the wall), and they covered the
    // stripe at 3.2 m. Each is now painted onto the wall itself: it follows the curve and the slope, and starts
    // above the stripe.
    for (const d of DEPTH_SIGNS) {
      const W = DEPTH_SIGN_W,
        y0 = 4.0;
      const g = wall(
        MAIN,
        d.u - W / 2,
        d.u + W / 2,
        (u) => railL(u) - 0.05,
        (u) => E(u) + y0,
        (u) => E(u) + y0 + DEPTH_SIGN_H,
        { step: 0.5, uScale: W, vScale: DEPTH_SIGN_H },
      );
      const m = new THREE.Mesh(g, decal(tex(d.label), -1));
      m.name = 'depth-sign';
      baseDeco.add(m);
    }
    const gl0 = SCREW_U0 + SCREW_LEN * 0.55,
      gl1 = SCREW_U0 + SCREW_LEN + 30;
    for (const [lat, sgn] of [
      [railL, -1],
      [railR, 1],
    ] as const)
      BB.add(
        mats.lime,
        wall(
          MAIN,
          gl0,
          gl1,
          (u) => lat(u) + sgn * 0.05,
          (u) => E(u) + 2.4,
          (u) => E(u) + 2.6,
          { step: 1 },
        ),
      );
  }
  // S-4 Corridor dressing from the second alien doorway to Hangar Bay A: bulkhead frames, pipe runs, wall lamps.
  {
    const u0 = L.ALIENS[1].u + 8,
      u1 = M.bayA;
    const nearCut = (u: number, m: number) => wallCuts.some((c) => u > c.u0 - m && u < c.u1 + m);
    for (let u = u0; u < u1; u += 18) {
      if (zone(u) !== 'tunnel' || nearCut(u, 3)) continue;
      const hd = MAIN.headingAt(u),
        y = E(u);
      for (const s of [1, -1]) {
        const q = MAIN.pointAt(u, (s > 0 ? railL(u) : railR(u)) - s * 0.12);
        BB.add(mats.darkSteel, box(0.3, TUNNEL_H, 0.7, q.x, y, q.z, hd));
        BB.add(mats.hazard, box(0.32, 0.5, 0.72, q.x, y + 0.5, q.z, hd));
      }
      const c = MAIN.pointAt(u, (railL(u) + railR(u)) / 2);
      BB.add(mats.darkSteel, box(railL(u) - railR(u), 0.55, 0.7, c.x, y + TUNNEL_H - 0.55, c.z, hd));
    }
    // there were too many. Now half as many (every 72 m), on the left wall, on the pipe runs: each sits at the
    // pipes' height and the runs stop inside its ends, so the pipes plug into it.
    const pipes = props.get('wall-pipes'),
      PIPE_S = new THREE.Vector3(1, 1, 0.7),
      junctions: number[] = [];
    if (pipes)
      for (let u = u0 + 9; u < u1; u += 72) {
        if (zone(u) !== 'tunnel' || zone(u - 2) !== 'tunnel' || zone(u + 2) !== 'tunnel' || nearCut(u, 3)) continue;
        junctions.push(u);
      }
    // three pipes along the left wall (one yellow, one green, one steel), with brackets
    const pipeMats = [mats.pipeYellow, mats.pipeGreen, mats.steel],
      pipeR = [0.16, 0.12, 0.2],
      pipeY = [6.2, 6.65, 7.2];
    // Each run is now one smooth tube through points 1 m apart that follow the road's rise (in pieces of up to
    // 40 m, so the culling still works), and the runs stop 1 m into each junction.
    const pipeOk = (u: number) =>
      zone(u) === 'tunnel' && nearCut(u, 0.5) === false && !junctions.some((j) => Math.abs(u - j) < 1);
    for (const [ra, rb] of runs(u0, u1, pipeOk, 0.5))
      for (let a0 = ra; a0 < rb - 0.3; a0 += 40) {
        const b0 = Math.min(rb, a0 + 40),
          n = Math.max(2, Math.ceil(b0 - a0));
        for (let i = 0; i < 3; i++) {
          const pts: THREE.Vector3[] = [];
          for (let k = 0; k <= n; k++) {
            const u = a0 + ((b0 - a0) * k) / n,
              q = MAIN.pointAt(u, railL(u) - 0.32);
            pts.push(new THREE.Vector3(q.x, E(u) + pipeY[i], q.z));
          }
          const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
          BB.add(pipeMats[i], new THREE.TubeGeometry(curve, n, pipeR[i], 8, false));
        }
      }
    for (let u = Math.ceil(u0 / 6) * 6; u < u1; u += 6) {
      if (!pipeOk(u)) continue;
      const q = MAIN.pointAt(u, railL(u) - 0.15);
      BB.add(mats.darkSteel, box(0.3, 1.4, 0.15, q.x, E(u) + 5.9, q.z, MAIN.headingAt(u)));
    }
    // the chunks out of sight. The model is 3.1 m tall: its middle sits on the middle pipe.
    if (pipes) {
      const chunks = new Map<number, Copy[]>();
      for (const u of junctions) {
        const hd = MAIN.headingAt(u),
          q = MAIN.pointAt(u, railL(u) - 0.05 - (pipes.size.z * PIPE_S.z) / 2),
          k = Math.floor((u - u0) / 144);
        let l = chunks.get(k);
        if (!l) chunks.set(k, (l = []));
        l.push(copy(q.x, E(u) + 6.7 - (pipes.size.y * PIPE_S.y) / 2, q.z, hd - Math.PI / 2, PIPE_S));
      }
      for (const l of chunks.values()) many('wall-pipes', baseDeco, l);
    }
    // the guard booth after the checkpoint: wall with a window in front of it, a desk and a monitor inside
    {
      const a = BOOTH_U0,
        b = BOOTH_U1;
      BB.add(
        mats.concrete,
        wall(MAIN, a, b, railL, E, (u) => E(u) + 1.2, { step: 1 }),
      );
      BB.add(
        mats.glass,
        wall(
          MAIN,
          a + 0.5,
          b - 0.5,
          railL,
          (u) => E(u) + 1.2,
          (u) => E(u) + 3.4,
          { step: 1 },
        ),
      );
      BB.add(
        mats.concrete,
        wall(
          MAIN,
          a,
          b,
          railL,
          (u) => E(u) + 3.4,
          (u) => E(u) + TUNNEL_H,
          { step: 1 },
        ),
      );
      for (const u of [a, a + 0.25, b - 0.25, b]) {
        const q = MAIN.pointAt(u, railL(u));
        BB.add(mats.concrete, box(0.3, 2.2, 0.5, q.x, E(u) + 1.2, q.z, MAIN.headingAt(u)));
      }
      const um = (a + b) / 2,
        hd = MAIN.headingAt(um),
        y = E(um),
        m = frame(MAIN.pointAt(um, railL(um) + 2.2).x, MAIN.pointAt(um, railL(um) + 2.2).z, hd);
      m(mats.wood, 1.2, 0.08, 5, 0, -0.6, y + 1.0);
      m(mats.darkSteel, 1.2, 1, 5, 0, -0.6, y);
      for (const da of [-1.4, 0, 1.4]) {
        m(mats.black, 0.3, 0.45, 0.6, da, -0.25, y + 1.08);
        m(mats.screen, 0.02, 0.36, 0.5, da, -0.42, y + 1.13);
      }
      m(mats.black, 0.5, 0.08, 0.5, 0, 0.6, y + 0.45);
      m(mats.black, 0.08, 0.6, 0.5, 0, 0.85, y + 0.5);
      const lp = MAIN.pointAt(um, railL(um) + BOOTH_D / 2);
      baseHalos.push({ x: lp.x, y: y + TUNNEL_H - 1, z: lp.z, color: PAL.cool, size: 5 });
      BB.add(mats.lightPanel, box(1.4, 0.1, 4, lp.x, y + TUNNEL_H - 0.15, lp.z, hd));
    }
  }

  // ---------------------------------------------------------------- the specimen window (landmark, replaces the tank)
  // A lit lab behind a glass wall on the left of the S-4 Corridor: benches, monitors, a specimen pod, green light.
  {
    const sd = SW.side,
      rail = sd > 0 ? railL : railR,
      y = (u: number) => E(u),
      dep = SW.depth;
    const inLat = (u: number, k: number) => rail(u) + sd * k; // k metres behind the glass
    // sill wall, glass, header (the glass wall), with mullions
    BB.add(
      mats.concrete,
      wall(MAIN, SW.u0, SW.u1, rail, y, (u) => y(u) + 1.1, { step: 1 }),
    );
    BB.add(
      mats.hazard,
      wall(
        MAIN,
        SW.u0,
        SW.u1,
        (u) => rail(u) - sd * 0.03,
        (u) => y(u) + 0.85,
        (u) => y(u) + 1.1,
        { step: 1, uScale: 1.2, vScale: 0.25 },
      ),
    );
    BB.add(
      mats.glass,
      wall(
        MAIN,
        SW.u0 + 0.2,
        SW.u1 - 0.2,
        rail,
        (u) => y(u) + 1.1,
        (u) => y(u) + 4.6,
        { step: 1 },
      ),
    );
    BB.add(
      mats.concrete,
      wall(
        MAIN,
        SW.u0,
        SW.u1,
        rail,
        (u) => y(u) + 4.6,
        (u) => y(u) + TUNNEL_H,
        { step: 1 },
      ),
    );
    for (let u = SW.u0; u <= SW.u1 + 0.01; u += (SW.u1 - SW.u0) / 4) {
      const q = MAIN.pointAt(u, rail(u));
      BB.add(mats.darkSteel, box(0.3, 3.6, 0.3, q.x, y(u) + 1.05, q.z, MAIN.headingAt(u)));
    }
    BB.add(
      mats.darkSteel,
      wall(
        MAIN,
        SW.u0,
        SW.u1,
        (u) => rail(u) - sd * 0.06,
        (u) => y(u) + 4.5,
        (u) => y(u) + 4.75,
        { step: 1 },
      ),
    );
    // inside: lab-white back wall band, green light strip, benches with monitors, a tall specimen pod, a gurney
    BB.add(
      mats.paper,
      wall(
        MAIN,
        SW.u0 + 0.1,
        SW.u1 - 0.1,
        (u) => inLat(u, dep - 0.05),
        y,
        (u) => y(u) + 5,
        { step: 1 },
      ),
    );
    BB.add(
      mats.lime,
      wall(
        MAIN,
        SW.u0 + 0.1,
        SW.u1 - 0.1,
        (u) => inLat(u, dep - 0.08),
        (u) => y(u) + 5,
        (u) => y(u) + 5.2,
        { step: 1 },
      ),
    );
    BB.add(
      mats.lightPanel,
      strip(
        MAIN,
        SW.u0 + 1,
        SW.u1 - 1,
        (u) => inLat(u, dep / 2 + 0.6),
        (u) => inLat(u, dep / 2 - 0.6),
        (u) => y(u) + TUNNEL_H - 0.05,
        { step: 1 },
      ),
    );
    const um = (SW.u0 + SW.u1) / 2,
      hd = MAIN.headingAt(um),
      c = MAIN.pointAt(um, inLat(um, dep / 2)),
      m = frame(c.x, c.z, hd),
      b0 = sd * (dep / 2 - 1);
    for (const a of [-5, 4]) {
      m(mats.busWhite, 2.6, 0.9, 0.9, a, b0, y(um));
      m(mats.darkSteel, 2.7, 0.08, 1, a, b0, y(um) + 0.9);
      for (const da of [-0.7, 0.7]) {
        m(mats.black, 0.5, 0.4, 0.08, a + da, b0 + sd * 0.2, y(um) + 0.98);
        m(mats.screen, 0.42, 0.3, 0.02, a + da, b0 + sd * 0.15, y(um) + 1.03);
      }
    }
    // specimen pod against the back wall: a glass cylinder of green liquid with a dark silhouette inside
    const pod = MAIN.pointAt(um + 0.5, inLat(um + 0.5, dep - 1.3)),
      py = y(um);
    BB.add(mats.darkSteel, place(new THREE.CylinderGeometry(1.1, 1.2, 0.6, 20), pod.x, py + 0.3, pod.z));
    BB.add(mats.darkSteel, place(new THREE.CylinderGeometry(1.1, 1.1, 0.5, 20), pod.x, py + 4.05, pod.z));
    BB.add(mats.liquid, place(new THREE.CylinderGeometry(0.95, 0.95, 3.4, 20), pod.x, py + 2.3, pod.z));
    BB.add(mats.black, place(new THREE.CapsuleGeometry(0.35, 1.1, 4, 10), pod.x, py + 2.4, pod.z));
    BB.add(mats.black, place(new THREE.SphereGeometry(0.42, 12, 10), pod.x, py + 3.45, pod.z));
    baseHalos.push({ x: pod.x, y: py + 2.4, z: pod.z, color: PAL.lime, size: 6 });
    baseHalos.push({ x: c.x, y: py + TUNNEL_H - 0.8, z: c.z, color: PAL.cool, size: 5 });
  }

  // ---------------------------------------------------------------- the blacked-out bus
  // Owner couldn't tell what the black box was: now a white bus with blacked-out windows, wheels and lights.
  {
    const P = L.PARKED_BUS,
      y = E(P.u),
      lat = railR(P.u) - 2.6,
      hd = P.heading,
      p = MAIN.pointAt(P.u, lat);
    BB.add(mats.busWhite, box(2.8, 2.6, 11.6, p.x, y + 0.75, p.z, hd));
    BB.add(mats.busWhite, box(2.6, 0.3, 11.2, p.x, y + 3.35, p.z, hd));
    BB.add(mats.bus, box(2.86, 1.05, 10.2, p.x, y + 2.0, p.z + 0, hd)); // blacked-out side windows
    {
      const q = MAIN.pointAt(P.u - 5.81, lat);
      BB.add(mats.bus, box(2.4, 1.2, 0.06, q.x, y + 1.95, q.z, hd));
    } // windscreen
    {
      const q = MAIN.pointAt(P.u - 5.83, lat);
      BB.add(mats.darkSteel, box(2.6, 0.45, 0.12, q.x, y + 0.75, q.z, hd));
      for (const l of [-0.95, 0.95]) {
        const r = MAIN.pointAt(P.u - 5.86, lat + l);
        BB.add(mats.bulb, box(0.4, 0.25, 0.05, r.x, y + 1.0, r.z, hd));
      }
    }
    {
      for (const l of [-1, 1]) {
        const r = MAIN.pointAt(P.u + 5.86, lat + l);
        BB.add(mats.red, box(0.3, 0.4, 0.05, r.x, y + 1.1, r.z, hd));
      }
    }
    BB.add(mats.pipeYellow, box(2.9, 0.25, 11.7, p.x, y + 1.45, p.z, hd)); // stripe
    for (const dz of [-3.8, 3.8]) {
      const q = MAIN.pointAt(P.u + dz, lat);
      const w = new THREE.CylinderGeometry(0.55, 0.55, 2.9, 14);
      w.rotateZ(Math.PI / 2);
      BB.add(mats.black, place(w, q.x, y + 0.55, q.z, hd));
    }
  }

  // ---------------------------------------------------------------- the mothership (landmark) over the desert
  const mother = (() => {
    // ahead of the Desert Sprint (the long run east after the Hatch Climb), low enough to stay in view the
    // whole way, and it ignores the fog (it is far out, like the sky).
    const c = MOTHER_C;
    const o = put('mothership', above, c.x, c.y, c.z, 0, (s) => 130 / Math.max(s.x, s.z));
    if (o) {
      const mm = (o.m.material as THREE.Material).clone();
      (mm as THREE.MeshStandardMaterial).fog = false;
      o.m.material = mm;
    }
    const g = o
      ? o.o
      : (() => {
          const gg = new THREE.Group();
          const d = new THREE.Mesh(new THREE.SphereGeometry(60, 40, 12).scale(1, 0.14, 1), mats.darkSteel);
          gg.add(d);
          gg.position.copy(c);
          above.add(gg);
          return gg;
        })();
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      halos.push({
        x: c.x + Math.cos(a) * 62,
        y: c.y + 2,
        z: c.z + Math.sin(a) * 62,
        color: i % 2 ? PAL.lime : PAL.bulb,
        size: 14,
        blink: i / 20,
      });
    }
    halos.push({ x: c.x, y: c.y - 2, z: c.z, color: PAL.lime, size: 60 });
    return g;
  })();

  BA.build(above);
  BB.build(base);

  // ---------------------------------------------------------------- moving hazards
  // aliens
  // (later the same day) they all walk: the backwards cap (pumplian-1) at the first and third crossings, the
  // beanie (pumplian-2) at the second. The flame-haired one dances in the bays.
  const PUMPLIAN_H = 3.4,
    CROSSERS = ['pumplian-1', 'pumplian-2', 'pumplian-1'];
  const rigNamed = (file: string) => props.aliens.find((a) => a.name === file) ?? props.aliens[0] ?? null;
  const aliens = L.ALIENS.map((a, ai) => {
    const hd = MAIN.headingAt(a.u),
      y = E(a.u),
      walker = a.gait === 'walk',
      rig = rigNamed(CROSSERS[ai % CROSSERS.length]);
    let obj: THREE.Object3D,
      mixer: THREE.AnimationMixer | null = null,
      action: THREE.AnimationAction | null = null,
      scale = 1;
    if (rig) {
      const made = rig.make();
      obj = made.object;
      scale = PUMPLIAN_H / rig.size.y;
      obj.scale.setScalar(scale);
      const clip = walker ? (made.walk ?? made.run) : made.run;
      if (clip) {
        mixer = new THREE.AnimationMixer(obj);
        action = mixer.clipAction(clip);
        action.play();
      }
    } else {
      obj = new THREE.Group();
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 10), mats.lime);
      head.position.y = 1.3;
      obj.add(head);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.8, 8), mats.lime);
      body.position.y = 0.55;
      obj.add(body);
      obj.scale.setScalar(2);
    }
    obj.traverse((o) => {
      o.frustumCulled = false;
    }); // skinned meshes cull on their bind pose: they popped in and out
    const g = new THREE.Group();
    g.add(obj);
    baseDeco.add(g);
    // the clip's own foot speed at this size (m/s): playback = real speed / this, so the feet don't skate
    const footSpeed =
      (rig ? (walker && rig.walkSpeed ? rig.walkSpeed : rig.runSpeed) : 4) * (rig ? (scale * rig.size.y) / 1.7 : 2);
    return { a, g, obj, mixer, action, hd, y, footSpeed, walker, lastLat: L.alienState(a, 0).lateral, dir: 1 };
  });
  // containment doors
  // Each leaf: a steel slab hinged at its wall, folded along the road when open, swung 90 degrees across the road when shut.
  // Each door: a steel slab across its lane that slides out of its wall pocket; hazard chevrons on the leading edge.
  const doorMeshes = ([1, -1] as const).map((side) => {
    const g = new THREE.Group(),
      W = L.DOORS.width,
      H = TUNNEL_H - 1.2;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W, H, 1), mats.steel);
    slab.position.y = H / 2;
    g.add(slab);
    const band = new THREE.Mesh(new THREE.BoxGeometry(W, 0.9, 1.04), mats.hazard);
    band.position.y = 1.2;
    g.add(band);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.7, H, 1.06), mats.hazard);
    edge.position.set(-side * (W / 2 - 0.35), H / 2, 0);
    g.add(edge);
    for (let k = -1; k <= 1; k++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.3, H - 1.5, 1.12), mats.darkSteel);
      rib.position.set((k * W) / 4 + side * 0.4, H / 2, 0);
      g.add(rib);
    }
    bakeRigid(g); // perf: 6 parts, 3 draw calls
    base.add(g);
    return { side, g };
  });

  // lane signals over the passage: one red and one green lamp per lane, only one lit
  const signals = ([1, -1] as const).map((side) => {
    // mounted on the portal header right over each lane
    const u = L.DOORS.u - 1.95,
      hd = MAIN.headingAt(u),
      lat = side * 4.6,
      p = MAIN.pointAt(u, lat),
      y = E(u) + TUNNEL_H - 0.8;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 0.6), mats.darkSteel);
    housing.position.set(p.x, y, p.z);
    housing.rotation.y = hd;
    base.add(housing);
    const mk = (mat: THREE.Material, off: number) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), mat);
      const q = MAIN.pointAt(u - 0.32, lat + off);
      m.position.set(q.x, y, q.z);
      m.rotation.y = hd + Math.PI;
      base.add(m);
      return m;
    };
    const red = mk(mats.red, 0.6),
      green = mk(mats.green, -0.6),
      redOff = mk(mats.dimRed, 0.6),
      greenOff = mk(mats.dimGreen, -0.6);
    return { side, red, green, redOff, greenOff };
  });
  // Test Hover saucer, its rig and the gravity ring
  const H = L.HOVER,
    hp = MAIN.pointAt(H.u, H.lateral),
    hy = E(H.u),
    hhd = MAIN.headingAt(H.u);
  const hover = (() => {
    const o = put(
      'test-hover-saucer',
      base,
      hp.x,
      hy + HOVER_REST,
      hp.z,
      hhd,
      (s) => (2 * H.radius) / Math.max(s.x, s.z),
    );
    if (o) return o.o;
    const g = new THREE.Group();
    g.position.set(hp.x, hy + HOVER_REST, hp.z);
    const d = new THREE.Mesh(new THREE.SphereGeometry(H.radius, 36, 12).scale(1, 0.3, 1), mats.steel);
    d.position.y = 2;
    g.add(d);
    base.add(g);
    return g;
  })();
  let hoverBeamMat: THREE.ShaderMaterial | null = null;
  const hoverBeam = (() => {
    const mat = MT.beamMaterial(PAL.lime);
    beams.push(mat);
    hoverBeamMat = mat;
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(H.radius * 0.55, H.radius * 0.95, HOVER_REST, 32, 1, true),
      mat,
    );
    m.position.set(hp.x, hy + HOVER_REST / 2, hp.z);
    m.rotation.x = Math.PI;
    base.add(m);
    return m;
  })();
  for (const s of [-1, 1]) {
    const p = MAIN.pointAt(H.u, s * (half(H.u) + L.RAIL_OFFSET + 1.2));
    BB.add(mats.darkSteel, box(1.4, ROOM_H - 3, 1.4, p.x, hy, p.z, hhd));
    BB.add(mats.hazard, box(1.5, 1.2, 1.5, p.x, hy, p.z, hhd));
  }
  const ringMat = new THREE.MeshBasicMaterial({
    color: PAL.lime.clone(),
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  decal(ringMat, -4);
  const ring = new THREE.Mesh(new THREE.RingGeometry(9.2, 10.4, 64), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(hp.x, hy + 0.08, hp.z);
  ring.renderOrder = 5;
  base.add(ring);
  const ringFill = new THREE.Mesh(
    new THREE.CircleGeometry(9.2, 64),
    new THREE.MeshBasicMaterial({
      color: PAL.lime.clone(),
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  decal(ringFill.material as THREE.Material, -4);
  ringFill.rotation.x = -Math.PI / 2;
  ringFill.position.set(hp.x, hy + 0.07, hp.z);
  ringFill.renderOrder = 5;
  base.add(ringFill);
  // Ceiling conveyor down the Descent: a rail along the outside half of the ceiling with crates riding it
  // the same way you drive.
  const CONV_U0 = SCREW_U0 - 12,
    CONV_U1 = SCREW_U0 + SCREW_LEN + 25,
    CONV_LAT = 3.2,
    CONV_SPEED = 13,
    CONV_GAP = 28;
  const convN = Math.floor((CONV_U1 - CONV_U0) / CONV_GAP);
  {
    const rail = new Batch();
    // Owner: the underside flickered (an open channel: thin yellow slivers seen edge-on). Now a closed box beam
    // hung just below the ceiling: dark steel underside, yellow sides.
    rail.add(
      mats.darkSteel,
      strip(MAIN, CONV_U0, CONV_U1, constant(CONV_LAT + 0.4), constant(CONV_LAT - 0.4), (u) => E(u) + TUNNEL_H - 0.8, {
        step: 1,
      }),
    );
    rail.add(
      mats.darkSteel,
      strip(MAIN, CONV_U0, CONV_U1, constant(CONV_LAT + 0.4), constant(CONV_LAT - 0.4), (u) => E(u) + TUNNEL_H - 0.4, {
        step: 1,
      }),
    );
    for (const sg of [1, -1])
      rail.add(
        mats.pipeYellow,
        wall(
          MAIN,
          CONV_U0,
          CONV_U1,
          constant(CONV_LAT + sg * 0.4),
          (u) => E(u) + TUNNEL_H - 0.8,
          (u) => E(u) + TUNNEL_H - 0.4,
          { step: 1 },
        ),
      );
    for (let u = CONV_U0; u < CONV_U1; u += 6) {
      const q = MAIN.pointAt(u, CONV_LAT);
      rail.add(mats.darkSteel, box(0.15, 0.36, 0.15, q.x, E(u) + TUNNEL_H - 0.38, q.z, MAIN.headingAt(u)));
    }
    // the crates come out of a loading hatch at the top and disappear into one at the bottom
    for (const [uh, dir] of [
      [CONV_U0 + 0.5, 1],
      [CONV_U1 - 0.5, -1],
    ] as const) {
      const q = MAIN.pointAt(uh, CONV_LAT),
        hd = MAIN.headingAt(uh),
        y = E(uh) + TUNNEL_H;
      // Owner: the bottom flickered. The hazard band used to share the body's bottom face; now the body stops
      // above the band, and the band is clearly proud of the body's sides.
      rail.add(mats.darkSteel, box(3.2, 3.6, 5.5, q.x, y - 3.6, q.z, hd));
      rail.add(mats.hazard, box(3.36, 0.45, 5.66, q.x, y - 3.95, q.z, hd));
      const mq = MAIN.pointAt(uh + dir * 2.84, CONV_LAT);
      rail.add(mats.black, box(2.2, 2.4, 0.05, mq.x, y - 3.45, mq.z, hd));
      // shutter slats sit clearly in front of the black opening (they used to overlap it and flicker)
      for (let k = -3; k <= 3; k++) {
        const fq = MAIN.pointAt(uh + dir * 2.95, CONV_LAT + k * 0.3);
        rail.add(mats.roof, box(0.26, 2.3, 0.04, fq.x, y - 3.4, fq.z, hd));
      }
    }
    rail.build(base);
  }
  const convCrates = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 1.3, 1.5), mats.wood, convN);
  const convHooks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 1.8, 0.08), mats.steel, convN); // reaches up into the beam
  convCrates.frustumCulled = convHooks.frustumCulled = false;
  base.add(convCrates, convHooks);
  const cm = new THREE.Matrix4(),
    cq = new THREE.Quaternion(),
    cv = new THREE.Vector3(),
    cs = new THREE.Vector3(1, 1, 1),
    YAX = new THREE.Vector3(0, 1, 0);
  // rolling drums in the Descent, and the amber lamp at the top that lights as each one sets off
  const drums = L.DRUMS.map((d) => {
    const g = new THREE.Group(),
      roll = new THREE.Group();
    g.add(roll);
    const R = L.DRUM_RADIUS;
    roll.add(new THREE.Mesh(new THREE.CylinderGeometry(R, R, 2.1, 20), mats.pipeYellow));
    for (const yy of [-0.55, 0.55])
      roll.add(new THREE.Mesh(new THREE.CylinderGeometry(R + 0.04, R + 0.04, 0.22, 20), mats.darkSteel).translateY(yy));
    roll.add(new THREE.Mesh(new THREE.CylinderGeometry(R + 0.02, R + 0.02, 0.5, 20), mats.hazard));
    bakeRigid(roll); // perf: 4 parts, 3 draw calls
    g.userData.noCull = true; // rolls the whole Descent
    base.add(g);
    return { d, g, roll };
  });
  // floor at the top of the Descent and drops into a return chute in the floor at the bottom. Both happen in
  // the ~1.2 s gap between a drum's runs, so the sim's drum (L.drumU) is unchanged; the road hides whatever
  // part of the drum is still below the floor.
  const DRUM_CYCLE = 3 * L.DRUM_GAP_TICKS,
    DRUM_TRAVEL = ((L.DRUM_U1 - L.DRUM_U0) / L.DRUM_SPEED) * 60;
  const DRUM_RISE = 42,
    DRUM_SINK = 16; // ticks (the gap is ~73)
  const CHUTE_RUN = (L.DRUM_SPEED * DRUM_SINK) / 60;
  {
    const hb = new Batch(),
      dark = decal(MT.std(0x06070a, { roughness: 1 }), -3),
      rim = decal(MT.std(0xffffff, { map: hazardTex, roughness: 0.6 }), -4);
    const HW = L.DRUM_RADIUS + 0.25,
      RIM = 0.28;
    const hatch = (u0: number, u1: number, lat: number) => {
      hb.add(dark, strip(MAIN, u0, u1, constant(lat + HW), constant(lat - HW), E, { step: 0.5, lift: 0.05 }));
      for (const s of [-1, 1]) {
        const a = lat + s * HW,
          b = lat + s * (HW + RIM);
        hb.add(
          rim,
          strip(MAIN, u0 - RIM, u1 + RIM, constant(Math.max(a, b)), constant(Math.min(a, b)), E, {
            step: 0.5,
            lift: 0.055,
            vScale: 1.2,
          }),
        );
      }
      for (const [e0, e1] of [
        [u0 - RIM, u0],
        [u1, u1 + RIM],
      ])
        hb.add(
          rim,
          strip(MAIN, e0, e1, constant(lat + HW), constant(lat - HW), E, { step: RIM, lift: 0.055, vScale: 1.2 }),
        );
    };
    for (const d of L.DRUMS) {
      hatch(L.DRUM_U0 - HW, L.DRUM_U0 + HW, d.lateral);
      hatch(L.DRUM_U1 - HW, L.DRUM_U1 + CHUTE_RUN + 1.2, d.lateral);
    }
    hb.build(base);
  }
  /** Drum station and centre height above the road at a tick (same run as L.drumU), or null while it is out of sight. */
  const drumPose = (phase: number, tick: number): { u: number; y: number; rising: boolean } | null => {
    const R = L.DRUM_RADIUS,
      t = (((tick - phase) % DRUM_CYCLE) + DRUM_CYCLE) % DRUM_CYCLE;
    if (t < DRUM_TRAVEL) return { u: L.DRUM_U0 + (L.DRUM_SPEED * t) / 60, y: R, rising: false };
    if (t < DRUM_TRAVEL + DRUM_SINK) {
      const e = (t - DRUM_TRAVEL) / DRUM_SINK;
      return { u: L.DRUM_U1 + (L.DRUM_SPEED * (t - DRUM_TRAVEL)) / 60, y: R - 2.45 * R * e * e, rising: false };
    }
    const left = DRUM_CYCLE - t;
    if (left < DRUM_RISE) {
      const f = 1 - left / DRUM_RISE;
      return { u: L.DRUM_U0, y: -1.15 * R + 2.15 * R * (1 - (1 - f) * (1 - f)), rising: true };
    }
    return null;
  };
  const drumLamp = (() => {
    const u = L.DRUM_U0,
      p = MAIN.pointAt(u, 0);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), mats.lampAmber);
    m.position.set(p.x, E(u) + TUNNEL_H - 0.8, p.z);
    base.add(m);
    return m;
  })();
  // Two dances (Hip_Hop_Dance and Hip_Hop_Dance_3, both in its file) alternate.
  // Round 2 (same day): one on each hairpin island's podium (where the parked saucers were), a little bigger
  // (4 m) so it shows clearly over the guardrails, plus one more beside the road on desktop, at the roadside spot in
  // view for the most road (see below). Phones: the Bay A first hairpin and the Bay B hairpin only.
  const DANCER_H = 4,
    DANCE_GAP = 2.4; // tall; metres beyond the guardrail for the roadside one
  const dancers: { obj: THREE.Object3D; mixer: THREE.AnimationMixer }[] = [];
  {
    const rig = rigNamed('pumplian-3'),
      dances = ['Hip_Hop_Dance', 'Hip_Hop_Dance_3'];
    // Pumplian (pumplian-2) instead. Its file had no dance, so Pumplian 1's Hip_Hop_Dance was retargeted onto it
    // (scripts/pumplian-retarget.py). Falls back to the flame-haired one if that clip is missing.
    const beanie = props.aliens.find((a) => a.name === 'pumplian-2') ?? null;
    const probe = rig?.make();
    if (rig && probe && dances.some((d) => probe.clips[d])) {
      const rr = mulberry32(5150),
        spots: { x: number; z: number; y: number; look: P2; beanie?: boolean }[] = [];
      // the islands: each faces the furthest point of its hairpin (the middle of the 180-degree arc)
      const HAIRPIN_OF: Record<string, number> = {
        'saucer-a1': M.hairpinA1,
        'saucer-a2': M.hairpinA2,
        'saucer-b': M.hairpinB,
      };
      for (const isl of L.PARKED_SAUCERS) {
        if (mobile && isl.id === 'saucer-a2') continue;
        const lk = MAIN.pointAt(HAIRPIN_OF[isl.id] + (L.HAIRPIN_RADIUS * Math.PI) / 2, 0);
        spots.push({ x: isl.x, z: isl.z, y: L.BASE_DEPTH + 0.5 + PODIUM_H, look: { x: lk.x, z: lk.z } });
      }
      // the roadside one (desktop): every flat-floor spot just past the guardrail along both bays' roads (not the
      // balcony, the Catwalk, the hover rig, or near an island dancer) is scored by how many metres of road you see
      // it from while driving towards it: within 110 m, inside 32 degrees of the kart's heading, from inside the
      // same room, not hidden behind a hangar room or a parked saucer. The best one wins.
      if (!mobile) {
        const hidesView = [
          ...taken.filter((o) => o.r > 4),
          ...SAUCER_PARKS.map((p) => ({ x: p.x, z: p.z, r: L.SAUCER_RADIUS + 1 })),
        ];
        const seen = (ex: number, ez: number, x: number, z: number) => {
          for (const o of hidesView) {
            const dx = x - ex,
              dz = z - ez,
              l2 = dx * dx + dz * dz,
              t = Math.max(0, Math.min(1, ((o.x - ex) * dx + (o.z - ez) * dz) / l2));
            if (Math.hypot(ex + dx * t - o.x, ez + dz * t - o.z) < o.r * 0.8) return false;
          }
          return true;
        };
        const COS = Math.cos((32 * Math.PI) / 180);
        let best: { x: number; z: number; u: number } | null = null,
          bestV = 29;
        for (const r of ROOMS)
          for (let u = r.u0 + 6; u < r.u1 - 6; u += 3)
            for (const sd of [-1, 1] as const) {
              if (zone(u) !== r.id || zone(u - 8) !== r.id || zone(u + 8) !== r.id) continue;
              if (
                Math.abs(E(u) - L.BASE_DEPTH) > 0.05 ||
                Math.abs(E(u - 8) - L.BASE_DEPTH) > 0.05 ||
                Math.abs(E(u + 8) - L.BASE_DEPTH) > 0.05
              )
                continue;
              if (u > M.rampStart - 12 && u < L.MERGE_END_U + 6) continue;
              if (Math.abs(u - L.HOVER.u) < 6) continue;
              const lat = (sd > 0 ? railL(u) : railR(u)) + sd * DANCE_GAP,
                q = MAIN.pointAt(u, lat);
              if (L.PARKED_SAUCERS.some((i) => Math.hypot(i.x - q.x, i.z - q.z) < 40)) continue;
              if (!clearAt(r.h, q.x, q.z, DANCE_GAP - 0.6)) continue;
              let ok = true;
              for (let k = 0; k < 6 && ok; k++) {
                const a = (k / 6) * Math.PI * 2;
                ok = clearAt(r.h, q.x + Math.cos(a) * 1.3, q.z + Math.sin(a) * 1.3, DANCE_GAP - 1.6);
              }
              if (!ok) continue;
              let v = 0;
              for (let ue = u - 140; ue < u - 6; ue += 2) {
                if (zone(ue) !== r.id) continue;
                const e = MAIN.pointAt(ue, 0),
                  hd = MAIN.headingAt(ue),
                  dx = q.x - e.x,
                  dz = q.z - e.z,
                  d = Math.hypot(dx, dz);
                if (d > 110 || d < 8 || (dx * Math.sin(hd) + dz * Math.cos(hd)) / d < COS) continue;
                if (seen(e.x, e.z, q.x, q.z)) v += 2;
              }
              if (v > bestV) {
                bestV = v;
                best = { x: q.x, z: q.z, u };
              }
            }
        if (best) {
          const lk = MAIN.pointAt(best.u - 14, 0);
          spots.push({ x: best.x, z: best.z, y: L.BASE_DEPTH, look: { x: lk.x, z: lk.z }, beanie: true });
          taken.push({ x: best.x, z: best.z, r: 2 });
        }
      }
      const beanieMade = spots.some((sp) => sp.beanie) ? beanie?.make() : undefined,
        beanieDance = beanieMade?.clips['Hip_Hop_Dance'];
      spots.forEach((sp, i) => {
        const useBeanie = !!(sp.beanie && beanie && beanieMade && beanieDance),
          r = useBeanie ? beanie! : rig;
        const made = useBeanie ? beanieMade! : i === 0 ? probe : rig.make(),
          obj = made.object;
        obj.scale.setScalar(DANCER_H / r.size.y);
        obj.position.set(sp.x, sp.y, sp.z);
        obj.rotation.y = Math.atan2(sp.look.x - sp.x, sp.look.z - sp.z);
        const clip = useBeanie ? beanieDance! : (made.clips[dances[i % 2]] ?? made.clips[dances[(i + 1) % 2]]);
        const mixer = new THREE.AnimationMixer(obj),
          ac = mixer.clipAction(clip);
        ac.time = rr() * clip.duration;
        ac.play();
        obj.userData.noCull = true;
        baseDeco.add(obj);
        dancers.push({ obj, mixer });
      });
    }
  }
  // small saucers circling the mothership
  const escorts = (() => {
    const sp = props.get('sport-model-saucer'),
      out: THREE.Object3D[] = [];
    for (let i = 0; i < (mobile ? 2 : 3); i++) {
      let o: THREE.Object3D;
      if (sp) {
        const m = new THREE.Mesh(sp.geo, sp.mat);
        m.scale.setScalar(10 / Math.max(sp.size.x, sp.size.z));
        o = m;
      } else o = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 8).scale(1, 0.3, 1), mats.steel);
      above.add(o);
      out.push(o);
    }
    return out;
  })();
  // the security tug: a yellow airport tug towing a flatbed of crates, lying across the road (local +x = its front)
  const tugs = L.TUGS.map((t) => {
    const g = new THREE.Group(),
      y = E(t.u);
    const add = (mat: THREE.Material, w: number, h: number, d: number, x: number, yy: number, z = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, yy + h / 2, z);
      g.add(m);
      return m;
    };
    // tug: low body, cab with a roof, bumper, beacon
    add(mats.pipeYellow, 2.4, 1.0, 2.0, 2.1, 0.35);
    add(mats.hazard, 0.2, 0.45, 2.05, 3.3, 0.35);
    add(mats.darkSteel, 1.1, 1.0, 1.8, 1.6, 1.35);
    add(mats.glass, 0.06, 0.7, 1.6, 2.17, 1.5);
    add(mats.pipeYellow, 1.3, 0.12, 2.0, 1.6, 2.35);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), mats.lampAmber);
    beacon.position.set(1.6, 2.6, 0);
    g.add(beacon);
    // tow bar and flatbed with lashed crates
    add(mats.darkSteel, 1.0, 0.12, 0.2, 0.55, 0.6);
    add(mats.darkSteel, 3.8, 0.25, 2.0, -1.35, 0.55);
    add(mats.hazard, 3.85, 0.18, 2.05, -1.35, 0.55);
    add(mats.wood, 1.5, 1.2, 1.6, -2.2, 0.8);
    add(mats.shelfWood, 1.3, 1.0, 1.4, -0.6, 0.8);
    add(mats.wood, 1.0, 0.8, 1.0, -0.6, 1.8);
    for (const x of [-2.7, -0.5, 1.0, 2.9])
      for (const z of [-0.95, 0.95]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 12), mats.black);
        w.rotation.x = Math.PI / 2;
        w.position.set(x, 0.35, z);
        g.add(w);
      }
    bakeRigid(g, new Set([beacon])); // perf: 21 parts, 8 draw calls (the beacon blinks, so it stays apart)
    base.add(g);
    return { t, g, y, beacon };
  });
  // tumbleweeds
  const weeds = L.TUMBLEWEEDS.map((t) => {
    const g = new THREE.Group();
    const roll = new THREE.Group();
    g.add(roll);
    const tw = props.get('tumbleweed');
    if (tw) {
      const m = new THREE.Mesh(tw.geo, tw.mat);
      const k = (2 * L.TUMBLEWEED_RADIUS) / Math.max(tw.size.x, tw.size.y, tw.size.z);
      m.scale.setScalar(k);
      m.position.y = (-tw.size.y * k) / 2;
      roll.add(m);
    } else
      roll.add(
        new THREE.Mesh(
          new THREE.IcosahedronGeometry(L.TUMBLEWEED_RADIUS, 1),
          new THREE.MeshStandardMaterial({ color: 0x9a6b3c, wireframe: true }),
        ),
      );
    above.add(g);
    return { t, g, roll, hd: MAIN.headingAt(t.u) };
  });

  // ---------------------------------------------------------------- sky and glows
  const sunDir = new THREE.Vector3(-0.8, 0.08, -0.35);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), MT.skyMaterial(sunDir));
  const starField = DS.stars(mobile ? 500 : 1100, 77);
  starField.onBeforeRender = (_r, _s, cam) => {
    starField.position.copy(cam.position);
    starField.updateMatrixWorld();
  };
  group.add(starField);
  sky.name = 'dusk-sky';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.onBeforeRender = (_r, _s, cam) => {
    sky.position.copy(cam.position);
    sky.updateMatrixWorld();
  };
  group.add(sky);
  const haloA = DMT.haloPoints(halos);
  above.add(haloA.points);
  const haloB = DMT.haloPoints(baseHalos);
  base.add(haloB.points);

  // ---------------------------------------------------------------- lights (dusk above, cold light below, blended by camera height)
  const hemi = new THREE.HemisphereLight(0xffc9a0, 0x5a3a2a, 1.4);
  const sun = new THREE.DirectionalLight(0xffa060, 1.8);
  sun.position.copy(sunDir).multiplyScalar(400).setY(120);
  const baseHemi = new THREE.HemisphereLight(0xdff4ff, 0x30363c, 0);
  const baseKey = new THREE.DirectionalLight(0xe8f6ff, 0);
  baseKey.position.set(60, 200, 40);
  group.add(hemi, sun, baseHemi, baseKey);
  const fogCol = new THREE.Color();
  const ZONE_COL = {
    descent: new THREE.Color(0xe6f6ea),
    corridor: new THREE.Color(0xfff0dc),
    hangar: new THREE.Color(0xeaf4ff),
    decon: new THREE.Color(0xffd0c4),
  };
  const ZONE_FOG = {
    descent: new THREE.Color(0x0e1714),
    corridor: new THREE.Color(0x14171b),
    hangar: new THREE.Color(0x121820),
    decon: new THREE.Color(0x1a1113),
  };
  const zoneLight = ZONE_COL.hangar.clone(),
    zoneFog = ZONE_FOG.hangar.clone();
  let sceneRef: THREE.Scene | null = null;

  // ---------------------------------------------------------------- perf: base culling along the road
  // Every static piece of the base knows the road stations it stands beside. Each frame only what is within
  // sight along the road is drawn: inside the curved Descent you can see ~80 m round the bend; elsewhere up to
  // the fog wall ahead, a little behind, and anything close by on the same level (hairpin look-backs, the
  // Catwalk over the floor). Everything else is behind a wall, on another corkscrew level or under the desert.
  type Cull = { o: THREE.Object3D; u0: number; u1: number; y: number; c: THREE.Vector3; r: number; shown: boolean };
  const culls: Cull[] = [];
  {
    base.updateMatrixWorld(true);
    const sph = new THREE.Sphere();
    // things (aliens, doors, the tug, drums, crates) are positioned every frame, so they are only frustum-culled.
    const vtx = new THREE.Vector3();
    const walk = (o: THREE.Object3D, inProps: boolean) => {
      if (o.userData.noCull) return;
      const isProps = inProps || o === baseDeco;
      const m = o as THREE.Mesh;
      const im = o as THREE.InstancedMesh,
        inst = !!im.isInstancedMesh && !!o.userData.cullU;
      if (
        m.isMesh &&
        !(m as THREE.SkinnedMesh).isSkinnedMesh &&
        (!im.isInstancedMesh || inst) &&
        o.frustumCulled !== false &&
        (isProps || o.matrixAutoUpdate === false)
      ) {
        if (inst) {
          if (!im.boundingSphere) im.computeBoundingSphere();
          sph.copy(im.boundingSphere!).applyMatrix4(o.matrixWorld);
        } else {
          if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
          sph.copy(m.geometry.boundingSphere!).applyMatrix4(o.matrixWorld);
        }
        let u0: number, u1: number;
        const cu = o.userData.cullU as [number, number] | undefined;
        if (cu) {
          u0 = cu[0];
          u1 = cu[1];
        } else {
          // long pieces (the conveyor beam down the whole spiral): station range from their own vertices
          const pos = m.geometry.getAttribute('position'),
            step = Math.max(1, Math.floor(pos.count / 400));
          u0 = Infinity;
          u1 = -Infinity;
          for (let i = 0; i < pos.count; i += step) {
            vtx.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            const u = roadU(vtx.x, vtx.y, vtx.z);
            if (u < u0) u0 = u;
            if (u > u1) u1 = u;
          }
          u0 -= 20;
          u1 += 20;
        }
        culls.push({ o, u0, u1, y: sph.center.y, c: sph.center.clone(), r: sph.radius, shown: true });
      }
      for (const ch of o.children) walk(ch, isProps);
    };
    walk(base, false);
  }
  const DESCENT_A = M.descent,
    DESCENT_B = M.corridor;

  const clock0 = performance.now();
  let lastNow = clock0,
    hintU = 0,
    lightU = 0;
  return {
    group,
    applyToScene(scene) {
      sceneRef = scene;
      scene.background = PAL.duskFog.clone();
      scene.fog = new THREE.FogExp2(PAL.duskFog.getHex(), MT.DUSK_FOG_DENSITY);
    },
    update(t, camera) {
      const tick = t * 60,
        now = performance.now(),
        wallT = (now - clock0) / 1000,
        dt = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      DMT.U.time.value = wallT;
      for (const b of beams) b.uniforms.uTime.value = wallT;
      if (hoverBeamMat) hoverBeamMat.uniforms.uTime.value = wallT * 4; // the gravity beam pulses fast
      chevronMap.offset.y = -wallT * 1.4;
      // above / below blend from the camera's height
      // How far "underground" the light is: by height, except along the tunnel mouths, where it follows the road
      // so it fades in over the stockroom->Descent entry and fades out up the whole Hatch Climb and its cut.
      const cy = camera.position.y;
      let b = smoothstep(-2, -12, cy);
      // half of the world is drawn and the base culling. It came from a flat (x,z) search, which can't tell the
      // corkscrew's stacked turns or the corridor under the highway apart: if it ever lost track (camera >40 m
      // off its last station, e.g. on a respawn) it jumped to whichever level was nearest from above, and the
      // culling then hid everything on the camera's own level. It now uses the height-aware road lookup.
      // camera's height, but the corkscrew is still near the surface there (-1 m), so it snapped back to full
      // dusk and only crept back to base light 100 m further down. Now every station between the two tunnel
      // mouths is fully underground, and the two mouths fade over a longer, eased stretch.
      {
        lightU = roadU(camera.position.x, camera.position.y, camera.position.z);
        if (lightU > US - 15 && lightU < US + 90) b = smoothstep(US - 15, US + 90, lightU);
        else if (lightU >= US + 90 && lightU <= uCut - 100) b = 1;
        else if (lightU > uCut - 100 && lightU < UE + 25) b = 1 - smoothstep(uCut - 100, UE + 25, lightU);
      }
      hemi.intensity = 1.4 * (1 - b);
      sun.intensity = 1.8 * (1 - b);
      baseHemi.intensity = 2.3 * b;
      baseKey.intensity = 1.2 * b;
      // underground colour zones: green-tinged Descent, amber S-4 Corridor, cold white hangars, red Decon
      {
        const u = lightU,
          z = zone(u);
        const target =
          u < M.corridor
            ? ZONE_COL.descent
            : z === 'bay-a' || z === 'hall'
              ? ZONE_COL.hangar
              : u >= M.decon - 10 && u < UE
                ? ZONE_COL.decon
                : ZONE_COL.corridor;
        const k = Math.min(1, dt * 3);
        zoneLight.lerp(target, k);
        zoneFog.lerp(
          target === ZONE_COL.hangar
            ? ZONE_FOG.hangar
            : target === ZONE_COL.descent
              ? ZONE_FOG.descent
              : target === ZONE_COL.decon
                ? ZONE_FOG.decon
                : ZONE_FOG.corridor,
          k,
        );
        baseHemi.color.copy(zoneLight);
        baseKey.color.copy(zoneLight);
      }
      fogCol.copy(PAL.duskFog).lerp(zoneFog, b);
      const dens = MT.DUSK_FOG_DENSITY + (MT.BASE_FOG_DENSITY - MT.DUSK_FOG_DENSITY) * b;
      if (sceneRef) {
        (sceneRef.fog as THREE.FogExp2).color.copy(fogCol);
        (sceneRef.fog as THREE.FogExp2).density = dens;
        (sceneRef.background as THREE.Color).copy(fogCol);
      }
      haloA.uniforms.uFogDensity.value = dens;
      haloB.uniforms.uFogDensity.value = dens;
      // Perf: underground the fog is solid (>99%) by about 2.2/density metres (340 m), so nothing past it can be
      // seen; pulling the far plane in there stops the renderer drawing whole hangars behind the tunnel walls.
      // On the surface and in the tunnel mouths (distant buttes ignore fog) the far plane stays at 1700 m.
      {
        const cam = camera as THREE.PerspectiveCamera,
          far = b < 0.98 ? 1700 : Math.min(1700, 2.25 / dens);
        if (Math.abs(cam.far - far) > 1) {
          cam.far = far;
          cam.updateProjectionMatrix();
        }
        starField.scale.setScalar(Math.min(1, (cam.far * 0.95) / 820));
      }
      haloA.uniforms.uPR.value = haloB.uniforms.uPR.value = window.devicePixelRatio || 1;
      // inside the sealed tunnels (Descent, corridor, Decon) nothing above ground can be seen
      // then the sky popped in. The desert is now drawn from where the climb's light starts to fade (uCut-100),
      // so the sky shows through the exit all the way up.
      above.visible =
        (cy > -14 || (lightU > uCut - 100 && lightU < UE + 25)) &&
        !(lightU > US + 25 && lightU < uCut - 100 && !zone(lightU)?.startsWith('cut'));
      // one straight line, so the exit can be seen from the Decon turn, 300 m down, while the sky was only drawn
      // from 100 m before the cut. The sky (and its stars) now draw whenever the exit can be in view, so it is a
      // small pink opening far up the tunnel that grows as you climb.
      sky.visible = starField.visible = above.visible || (lightU >= M.deconTurn && lightU < UE + 25);
      // Perf: the plushies stand inside the gift shop. They were drawn wherever the shop was in front of the camera
      // (the whole Desert Sprint and the run to the line, behind the facade); now only from 250 m before the shop.
      if (plushMesh) plushMesh.visible = lightU > shopFront - 250 && lightU < M.descent + 30;
      // the base is only drawn from below ground or near the two tunnel mouths (big saving on the desert)
      // Owner saw the whole screen glitch at the first Descent boost pad: there the camera was still above 1.5 m but
      // past US+60, so neither half was drawn. The Descent window now runs until the road is well underground.
      base.visible = cy < 1.5 || (lightU > US - 90 && lightU < US + 200) || (lightU > uCut - 60 && lightU < UE + 70);
      if (base.visible) {
        const inDescent = lightU >= DESCENT_A && lightU < DESCENT_B;
        const behind = inDescent ? 30 : 120,
          ahead = inDescent ? 110 : Math.min(1700, 2.25 / dens),
          lo = lightU - behind,
          hi = lightU + ahead;
        const ry = E(lightU),
          cp = camera.position;
        for (const c of culls) {
          let show = c.u1 >= lo && c.u0 <= hi;
          if (!show && !inDescent && Math.abs(c.y - ry) < 12) {
            const d = c.c.distanceTo(cp) - c.r;
            show = d < 150;
          }
          if (show !== c.shown) {
            c.shown = show;
            c.o.layers.set(show ? 0 : 31);
          }
        }
      }
      // aliens: wait inside the doorway (lit and open = warning), run across, door shuts behind
      for (const al of aliens) {
        const s = L.alienState(al.a, tick),
          p = MAIN.pointAt(al.a.u, s.lateral);
        // last frame; on a frame where the race tick hadn't moved it fell back to "face the middle", which past
        // the centre line is backwards, so it flipped round for a frame. Running: the way the run goes (from the
        // state a tick later). Waiting in a doorway: towards the road.
        const step1 = L.alienState(al.a, tick + 1).lateral - s.lateral;
        const dir = s.running ? Math.sign(step1) || al.dir : Math.sign(-s.lateral) || al.dir;
        al.dir = dir;
        al.lastLat = s.lateral;
        al.g.position.set(p.x, al.y, p.z);
        al.g.rotation.y = al.hd + (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
        // Owner: it glitched coming out of the door (the swinging leaf passed through it). It only shows once its
        // doorway is swung open, and the run cycle keeps going so it never snaps from a frozen pose into the run.
        const startDoor = s.doorSide !== 0 ? doorways.find((d) => d.u === al.a.u && d.side === s.doorSide) : undefined;
        al.g.visible = s.running || (s.doorSide !== 0 && (!startDoor || startDoor.ang > 1.2));
        // stride follows its real speed (it eases out of one doorway and into the other), so the feet don't skate:
        // the run clip played at (speed now / the clip's own foot speed). Waiting in the doorway it jogs on the spot.
        const speed = Math.abs(step1) * TICK_RATE;
        // Perf: the run cycle is only worked out while the alien can be seen (the base is drawn and it is out).
        if (al.mixer && al.action && base.visible && al.g.visible) {
          al.action.paused = false;
          al.action.timeScale = s.running ? Math.min(1.6, Math.max(0.3, speed / al.footSpeed)) : al.walker ? 0.3 : 0.45;
          al.mixer.update(dt);
        }
      }
      for (const d of doorways) {
        const al = aliens.find((x) => x.a.u === d.u)!,
          s = L.alienState(al.a, tick);
        const open = s.running || s.doorSide === d.side;
        d.ang += ((open ? 1.45 : 0) - d.ang) * Math.min(1, dt * 7);
        d.hinge.rotation.y = d.hd + d.side * d.ang;
        const warn = s.doorSide === d.side || s.running;
        d.lamp.visible = warn && (s.running || Math.sin(wallT * 18) > -0.3);
        d.lampOff.visible = !d.lamp.visible;
      }
      // security tug crossing the corridor
      for (const tug of tugs) {
        const st = L.tugState(tick, tug.t.phase),
          p = MAIN.pointAt(tug.t.u, st.lateral),
          hd = MAIN.headingAt(tug.t.u);
        tug.g.position.set(p.x, tug.y, p.z);
        tug.g.rotation.y = hd + (st.dir > 0 ? 0 : Math.PI);
        tug.beacon.material = st.moving && Math.sin(wallT * 12) > 0 ? mats.lampAmber : mats.dimRed;
      }
      // containment doors and their lane signals
      for (const d of doorMeshes) {
        const p = MAIN.pointAt(L.DOORS.u, L.doorLateral(d.side, tick));
        d.g.position.set(p.x, E(L.DOORS.u), p.z);
        d.g.rotation.y = MAIN.headingAt(L.DOORS.u);
      }
      for (const s of signals) {
        const red = L.doorSignal(s.side, tick) === 'red';
        s.red.visible = red;
        s.redOff.visible = !red;
        s.green.visible = !red;
        s.greenOff.visible = red;
      }
      // test hover and the gravity ring
      const hh = L.hoverHeight(tick);
      hover.position.y = hy + HOVER_REST + hh;
      hover.rotation.y = hhd + wallT * 0.25;
      const glow = L.gravityRingGlow(tick);
      ringMat.opacity = 0.15 + 0.75 * glow;
      (ringFill.material as THREE.MeshBasicMaterial).opacity = 0.04 + 0.16 * glow * (0.6 + 0.4 * Math.sin(wallT * 24));
      hoverBeam.visible = L.gravityActive(tick);
      // trap door: the stockroom panel swings 80 degrees out and back, looping
      if (trapDoor) {
        const th = ((0.5 - 0.5 * Math.cos((wallT * 2 * Math.PI) / 8)) * Math.PI * 80) / 180;
        trapDoor.panel.rotation.y = trapDoor.hd2 + trapDoor.sgnOut * th;
      }
      // conveyor crates
      for (let i = 0; i < convN; i++) {
        const u = CONV_U0 + ((wallT * CONV_SPEED + i * CONV_GAP) % (CONV_U1 - CONV_U0)),
          q = MAIN.pointAt(u, CONV_LAT),
          y = E(u) + TUNNEL_H;
        cq.setFromAxisAngle(YAX, MAIN.headingAt(u) + Math.sin(i * 1.7 + wallT) * 0.08);
        cm.compose(cv.set(q.x, y - 3.15, q.z), cq, cs);
        convCrates.setMatrixAt(i, cm);
        cm.compose(cv.set(q.x, y - 1.6, q.z), cq, cs);
        convHooks.setMatrixAt(i, cm);
      }
      convCrates.instanceMatrix.needsUpdate = convHooks.instanceMatrix.needsUpdate = true;
      // drums roll down the spiral
      let lampOn = false;
      for (const dr of drums) {
        const ps = drumPose(dr.d.phase, tick);
        dr.g.visible = ps !== null;
        if (ps === null) continue;
        const u = ps.u,
          p = MAIN.pointAt(u, dr.d.lateral);
        dr.g.position.set(p.x, E(u) + ps.y, p.z);
        dr.g.rotation.y = MAIN.headingAt(u);
        dr.roll.rotation.x = (u - L.DRUM_U0) / L.DRUM_RADIUS;
        dr.roll.rotation.z = Math.PI / 2;
        if (ps.rising || u < L.DRUM_U0 + 12) lampOn = true;
      }
      drumLamp.material = lampOn && Math.sin(wallT * 14) > 0 ? mats.lampAmber : mats.dimRed;
      // tumbleweeds bounce across Motel Row
      for (const w of weeds) {
        const lat = L.tumbleweedLateral(w.t.phase, tick),
          p = MAIN.pointAt(w.t.u, lat);
        w.g.position.set(p.x, E(w.t.u) + L.TUMBLEWEED_RADIUS + L.tumbleweedHop(w.t.phase, tick), p.z);
        w.g.rotation.y = w.hd;
        w.roll.rotation.z = -lat / L.TUMBLEWEED_RADIUS;
        w.g.visible = Math.abs(lat) < L.TUMBLEWEED_TRAVEL / 2 - 0.5;
      }
      // landmarks
      mother.rotation.y = wallT * 0.03;
      escorts.forEach((o, i) => {
        const a = wallT * 0.12 + (i / escorts.length) * Math.PI * 2,
          R = 105 + 12 * Math.sin(wallT * 0.3 + i);
        o.position.set(
          MOTHER_C.x + Math.cos(a) * R,
          MOTHER_C.y - 22 + 6 * Math.sin(wallT * 0.7 + i * 1.3),
          MOTHER_C.z + Math.sin(a) * R,
        );
        o.rotation.y = -a + wallT * 1.5;
      });
      // the dancers only animate while the base is drawn and they are near enough to see
      if (base.visible)
        for (const d of dancers) if (d.obj.position.distanceToSquared(camera.position) < 200 * 200) d.mixer.update(dt);
      void hintU;
    },
    cameraCeilingAt(x, z) {
      // under the Catwalk deck
      const d = DECK.nearest(x, z);
      if (d.u >= L.DECK_START_U && d.u <= L.MERGE_U && d.distance < L.HALF_DECK + 1.2) {
        const h = L.deckHeight(d.u) - 0.7;
        if (h - L.BASE_DEPTH > 1.6) return h - 0.25;
      }
      // inside a tunnel: stay under its ceiling (hinted search, so the corkscrew's stacked turns never mix up)
      const n = MAIN.nearest(x, z, hintU, 60);
      if (n.distance > 40) {
        const g = MAIN.nearest(x, z);
        hintU = g.u;
      } else hintU = n.u;
      const zz = zone(hintU);
      if (zz === 'tunnel' && n.distance < half(n.u) + L.RAIL_OFFSET + 1) return E(n.u) + TUNNEL_H - 0.6;
      if (zz && zz !== 'tunnel' && zz !== 'cut') return L.BASE_DEPTH + ROOM_H - 1.5;
      if (
        n.u >= M.shopDoor - L.SHOP_FACADE_DEPTH &&
        n.u < L.SHELF_WALL.u &&
        n.distance < half(n.u) + L.RAIL_OFFSET + 0.5
      )
        return SHOP_H - 0.6;
      return null;
    },
    dispose() {
      ads.dispose();
      const seen = new Set<unknown>();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !seen.has(m.geometry)) {
          seen.add(m.geometry);
          m.geometry.dispose();
        }
        const ms = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
        for (const mt of ms) {
          if (seen.has(mt)) continue;
          seen.add(mt);
          for (const v of Object.values(mt as unknown as Record<string, unknown>))
            if (v instanceof THREE.Texture && !seen.has(v)) {
              seen.add(v);
              v.dispose();
            }
          mt.dispose();
        }
      });
    },
  };
}

function mergeAll(parts: THREE.BufferGeometry[]) {
  const pos: number[] = [],
    nor: number[] = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    g.computeVertexNormals();
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nor.push(...(g.getAttribute('normal').array as Float32Array));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
export type { LatFn };
