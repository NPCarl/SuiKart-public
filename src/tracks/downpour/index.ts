// Downpour Drift: a rain-soaked neon night city, drawn on its shared layout (downpourDriftLayout.ts).
//
// The layout, hazards, grip zones and route data are exactly the shared sim's
// (shared/sim/tracks/downpourDriftLayout.ts + downpourDrift.ts), so nothing in the sim changes: only the skin does.
//   rolling cans -> cross-traffic cargo drones (same ids, same pure position functions)
//   scrubber bot -> street sweeper
//   cheese wedge -> aqueduct entry ramp; pallet deck -> glowing sky-aqueduct High Road (no rails)
//   juice spill  -> neon puddle slick
//
// Performance budget (checked with the in-game stats hook): the whole city is a few dozen draw calls.
//  - Skyline: two static meshes (towers; street level), one draw call each, written nearest-the-road first.
//  - Rain: one draw call. Halos (bloom stand-in): one draw call.
//  - Dense night fog hides the far field, so nothing is ever distance-culled: no pop-in.
import * as THREE from 'three';
import * as L from '../../../shared/sim/tracks/downpourDriftLayout.ts';
import { DOWNPOUR_TRACK } from '../../../shared/sim/tracks/downpourDrift.ts';
import type { TrackWorld } from '../types.ts';
import { Batch, box, place, strip, wall, constant, finish } from '../shared/geom.ts';
import { mulberry32 } from '../../random.ts';
import * as MT from './materials.ts';
import { loadDownpourProps } from './props.ts';
import { loadDownpourTextures } from './textures.ts';
import { buildSkyline, planLots } from './skyline.ts';
import { buildBillboards, inBillboardClearing } from './billboards.ts';
import {
  buildMoveVault,
  buildDeepShaft,
  buildDropLamps,
  buildBins,
  buildStreetFurniture,
  type LampSpot,
  type BinSpot,
  type FurnitureSpot,
} from './landmarks.ts';

const MAIN = L.MAIN_RIBBON,
  DECK = L.DECK_RIBBON,
  M = L.MARKS,
  LEN = L.LENGTH;
const { PAL } = MT;

/** Which district a stretch of road runs through: steers the skyline palette and the lamp colours. */
function zoneAt(u: number): number {
  if (u < M.produce) return 0; // Drop Plaza: cyan-white
  if (u < M.diverge) return 1; // canals, avenues, signal canyon, the fork: matrix green
  if (u < M.merge) return 2; // underpass and slick: deep blue
  if (u < M.bakery) return 0; // Deep Shaft merge: cyan
  if (u < M.squeeze) return 1;
  if (u < M.finalRun) return 3; // service alley: green + cyan
  return 0;
}

/** True when a footprint point is clear of every road surface (main road + rails, and the deck). */
function clearOfRoads(x: number, z: number, margin: number): boolean {
  const n = MAIN.nearest(x, z);
  if (n.distance < L.mainHalfWidth(n.u) + L.RAIL_OFFSET + margin) return false;
  const d = DECK.nearest(x, z);
  if (d.u >= L.DECK_START_U - 2 && d.u <= L.MERGE_END_U + 2 && d.distance < L.HALF_DECK + margin) return false;
  return true;
}

const GATE_OPENING_HALF = 2.85,
  GATE_DROPLET_Y = 15.3;
const RAMP_DECK = { foot: 0.16, end: 12, lip: 3.17, half: 2.18 };
/** Street sweeper model length: in step with the sim's collider (SCRUBBER.radius 3.3 m). */
const SWEEPER_LENGTH = (6.2 * L.SCRUBBER.radius) / 2.8;
/** The billboards' floodlight glow: warm white against the city's cyan. */
const LAMP_HALO = new THREE.Color(1, 0.82, 0.55);
/** Width of the pavement round every block. */
const SIDEWALK = 2.5;

/** Deep Shaft: beside the Low Road just after the fork, on the right (24 m of clear ground past the rail). */
const SHAFT = { u: 1396, lateral: -1, R: 20 };
/** Move Vault: behind the left wall of the service alley, looming over the finale (26 m clear past the rail). */
const VAULT = { u: 2483, lateral: 1 };
function sideSpot(u: number, side: number, off: number) {
  const lat = side * (L.mainHalfWidth(u) + L.RAIL_OFFSET + off);
  return MAIN.pointAt(u, lat);
}

function checkerTexture() {
  const el = document.createElement('canvas');
  el.width = el.height = 128;
  const c = el.getContext('2d')!;
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      c.fillStyle = (i + j) % 2 ? '#07101f' : '#bff8ff';
      c.fillRect(i * 16, j * 16, 16, 16);
    }
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export async function buildDownpour(renderer: THREE.WebGLRenderer): Promise<TrackWorld> {
  const group = new THREE.Group();
  group.name = 'downpour-drift';
  const mobile = matchMedia('(pointer: coarse)').matches;
  const [props, tex] = await Promise.all([loadDownpourProps(renderer), loadDownpourTextures(renderer, mobile)]);
  const B = new Batch();

  // The alley starts where the road has narrowed to its width, behind a brick wall with a tunnel opening.
  const ALLEY_START = M.squeeze - 1;
  /** Length of the brick tunnel at the alley entrance (its jambs replace the barrier there). */
  const ALLEY_TUNNEL = 9;

  // ---------------------------------------------------------------- materials
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const roadMat = MT.wetSurface(tex, true, !mobile);
  roadMat.polygonOffset = true;
  roadMat.polygonOffsetFactor = -1;
  roadMat.polygonOffsetUnits = -1;
  const groundMat = MT.wetSurface(tex, false);
  const decal = (m: THREE.MeshBasicMaterial) => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
    return m;
  };
  const mats = {
    neonCyan: decal(MT.neon(PAL.cyan, 1.1)),
    neonGreen: decal(MT.neon(PAL.green, 1.0)),
    neonOrange: decal(MT.neon(PAL.orange, 1.15)),
    // wall/solid neon (double sided, no decal offset)
    cyanSolid: Object.assign(MT.neon(PAL.cyan, 1.1), { side: THREE.DoubleSide }),
    greenSolid: Object.assign(MT.neon(PAL.green, 1.0), { side: THREE.DoubleSide }),
    orangeSolid: Object.assign(MT.neon(PAL.orange, 1.15), { side: THREE.DoubleSide }),
    dark: Object.assign(MT.darkBody(0x0b1a3a, 0.3, 0.45, 0x030a1c), { side: THREE.DoubleSide }),
    darkWall: Object.assign(MT.darkBody(0x08142e, 0.45, 0.3, 0x020816), { side: THREE.DoubleSide }),
    under: new THREE.MeshBasicMaterial({ map: MT.undersideTexture(), side: THREE.DoubleSide, toneMapped: false }),
    slick: MT.slickMaterial(L.SPILL.u1 - L.SPILL.u0, L.SPILL.lateralMax - L.SPILL.lateralMin),
    checker: decal(new THREE.MeshBasicMaterial({ map: checkerTexture(), toneMapped: false })),
    // just the orange arrows: the road shows through around them
    boost: decal(
      new THREE.MeshBasicMaterial({
        map: MT.chevronTexture(),
        toneMapped: false,
        transparent: true,
        depthWrite: false,
      }),
    ),
    white: decal(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.82, 0.88, 0.92), toneMapped: false })),
    barrier: (() => {
      const t = MT.barrierTextures();
      for (const x of [t.map, t.emissive]) x.anisotropy = maxAniso;
      return new THREE.MeshStandardMaterial({
        map: t.map,
        emissiveMap: t.emissive,
        emissive: 0xffffff,
        emissiveIntensity: 1,
        roughness: 0.35,
        metalness: 0.4,
        side: THREE.DoubleSide,
      });
    })(),
    ...(() => {
      const g = MT.graffitiTexture();
      g.anisotropy = maxAniso;
      g.flipY = true;
      // wall UV x is metres from the alley walls' start; murals begin after the first turn (squeeze+26)
      const start = M.squeeze + 26 - ALLEY_START;
      return {
        facadeL: MT.facadeMaterial(1, g, tex, start),
        facadeR: MT.facadeMaterial(-1, g, tex, start),
        brick: MT.facadeMaterial(1, g, tex, 0, true),
      };
    })(),
    red: MT.neon(PAL.red, 1.4),
    rampTop: decal(new THREE.MeshBasicMaterial({ map: MT.chevronTexture(), toneMapped: false })),
    droplet: MT.dropletMaterial(),
    sigOrange: MT.neon(PAL.red, 3.2), // signal "stop/danger" lamp: red, brighter than the dark red accents
    sigGreen: MT.neon(PAL.green, 1.0),
  };
  const boostMap = mats.boost.map!;
  const halos: Array<{ x: number; y: number; z: number; color: THREE.Color; size: number; blink?: number }> = [];
  const flat = constant(0);
  const half = (u: number) => MAIN.halfWidthAt(u);

  // ---------------------------------------------------------------- landmark sites
  const shaftC = sideSpot(SHAFT.u, SHAFT.lateral, SHAFT.R + 4);
  const vaultC = sideSpot(VAULT.u, VAULT.lateral, 26),
    vaultYaw = MAIN.headingAt(VAULT.u);
  /** Keep buildings, lamps and bins off the landmarks. */
  const gateC = MAIN.pointAt(0, 0),
    gwC = MAIN.pointAt(ALLEY_START, 0);
  const nearLandmark = (x: number, z: number, r: number) =>
    Math.hypot(x - shaftC.x, z - shaftC.z) < SHAFT.R + 4 + r ||
    Math.hypot(x - vaultC.x, z - vaultC.z) < 30 + r ||
    Math.hypot(x - gateC.x, z - gateC.z) < 58 + r ||
    Math.hypot(x - gwC.x, z - gwC.z) < 26 + r;

  // ---------------------------------------------------------------- ground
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
    const pad = 420,
      cx = (minX + maxX) / 2,
      cz = (minZ + maxZ) / 2,
      w = maxX - minX + pad * 2,
      d = maxZ - minZ + pad * 2;
    // Shape space (sx, sy) becomes world (x, -z) after the rotation, so the shaft's hole sits at (x, -z).
    const shape = new THREE.Shape();
    shape.moveTo(cx - w / 2, -(cz + d / 2));
    shape.lineTo(cx + w / 2, -(cz + d / 2));
    shape.lineTo(cx + w / 2, -(cz - d / 2));
    shape.lineTo(cx - w / 2, -(cz - d / 2));
    shape.closePath();
    const hole = new THREE.Path();
    hole.absarc(shaftC.x, -shaftC.z, SHAFT.R + 0.6, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const g = new THREE.ShapeGeometry(shape, 48);
    g.rotateX(-Math.PI / 2);
    g.translate(0, -0.06, 0);
    B.add(groundMat, g);
  }

  // ---------------------------------------------------------------- road: wet asphalt, light-strip curbs, lane dashes
  B.add(
    roadMat,
    strip(
      MAIN,
      0,
      LEN,
      (u) => half(u),
      (u) => -half(u),
      flat,
      { step: 2, vScale: 1, lift: 0.02 },
    ),
  );
  B.add(
    mats.neonCyan,
    strip(
      MAIN,
      0,
      LEN,
      (u) => half(u) - 0.25,
      (u) => half(u) - 0.55,
      flat,
      { step: 2, lift: 0.035 },
    ),
  );
  B.add(
    mats.neonCyan,
    strip(
      MAIN,
      0,
      LEN,
      (u) => -half(u) + 0.55,
      (u) => -half(u) + 0.25,
      flat,
      { step: 2, lift: 0.035 },
    ),
  );
  for (let d = 6; d < LEN - 6; d += 12) {
    B.add(mats.white, strip(MAIN, d, d + 5, constant(0.14), constant(-0.14), flat, { step: 2.5, lift: 0.035 }));
  }

  // ---------------------------------------------------------------- street ironwork: manhole covers and kerb drains
  {
    const iron = MT.streetIronTexture();
    iron.anisotropy = maxAniso;
    const ironMat = decal(new THREE.MeshBasicMaterial({ map: iron, transparent: true, depthWrite: false }));
    ironMat.polygonOffsetFactor = -3;
    ironMat.polygonOffsetUnits = -3;
    // keep the ironwork off the painted and special surfaces
    const busy = (u: number) =>
      u < 8 ||
      u > LEN - 8 ||
      L.CONVEYORS.some((c) => u > c.u0 - 3 && u < c.u1 + 3) ||
      (u > L.SPILL.u0 - 4 && u < L.SPILL.u1 + 4) ||
      (u > L.GOO.u0 - 4 && u < L.GOO.u1 + 4) ||
      (u > M.rampStart - 6 && u < M.rampLip + 4);
    const put = (u: number, lat: number, w: number, l: number, u0: number) => {
      const p = MAIN.pointAt(u, lat),
        g = new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, u0 + uv.getX(i) * 0.5);
      B.add(ironMat, place(g, p.x, 0.045, p.z, MAIN.headingAt(u)));
    };
    const ri = mulberry32(909);
    for (let u = 31; u < LEN - 20; u += 64 + ri() * 52) {
      if (busy(u)) continue;
      const side = ri() < 0.5 ? -1 : 1;
      put(u, side * half(u) * (0.22 + ri() * 0.42), 1.5, 1.5, 0);
    }
    // a drain in the gutter under every lamp, on the lamp's side (the grate is drawn lying across the canvas)
    for (let i = 0; (i + 0.5) * 34 < LEN - 10; i++) {
      const u = (i + 0.5) * 34 + 2.2;
      if (busy(u)) continue;
      const side = i % 2 === 0 ? 1 : -1;
      const p = MAIN.pointAt(u, side * (half(u) - 0.95)),
        g = new THREE.PlaneGeometry(0.62, 1.16).rotateX(-Math.PI / 2);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      // turn the right half of the atlas a quarter turn, so the grate's long side runs along the kerb
      for (let k = 0; k < uv.count; k++) {
        const a = uv.getX(k),
          b = uv.getY(k);
        uv.setXY(k, 0.5 + b * 0.5, a);
      }
      B.add(ironMat, place(g, p.x, 0.045, p.z, MAIN.headingAt(u)));
    }
  }

  // ---------------------------------------------------------------- rails: dark lacquer with a glowing top line
  const railL = (u: number) => L.mainRails(u).max,
    railR = (u: number) => L.mainRails(u).min;
  const RAIL_H = 1.3;
  const runs = (lat: (u: number) => number) => {
    const out: [number, number][] = [];
    let a = 0;
    for (let u = 0.5; u <= LEN; u += 0.5)
      if (Math.abs(lat(u) - lat(u - 0.5)) > 0.8) {
        out.push([a, u - 0.5]);
        a = u;
      }
    out.push([a, LEN]);
    return out;
  };
  // The left barrier is smashed open where the goo drum fell through it.
  const GD = L.GOO_DRUM,
    gapA = GD.u - GD.gap / 2,
    gapB = GD.u + GD.gap / 2;
  const cut = (r: [number, number][], A: number, B2: number) =>
    r.flatMap(([a, b]): [number, number][] =>
      b <= A || a >= B2
        ? [[a, b]]
        : [...(a < A ? ([[a, A]] as [number, number][]) : []), ...(b > B2 ? ([[B2, b]] as [number, number][]) : [])],
    );
  // No barrier inside the alley's brick tunnel: its brick jambs run down to the road and are the wall there.
  const TUN_A = ALLEY_START,
    TUN_B = ALLEY_START + ALLEY_TUNNEL;
  for (const lat of [railL, railR])
    for (const [a, b] of cut(lat === railL ? cut(runs(lat), gapA, gapB) : runs(lat), TUN_A, TUN_B)) {
      B.add(mats.barrier, wall(MAIN, a, b, lat, flat, constant(RAIL_H), { step: 1.5, uScale: 4, vScale: RAIL_H }));
      const s = lat === railL ? 1 : -1;
      B.add(
        mats.cyanSolid,
        strip(MAIN, a, b, s > 0 ? (u) => lat(u) + 0.35 : lat, s > 0 ? lat : (u) => lat(u) - 0.35, constant(RAIL_H), {
          step: 1.5,
        }),
      );
    }
  // Broken barrier: jagged stubs at both ends of the gap and slabs knocked over behind it.
  {
    const lat = railL(GD.u),
      hd = MAIN.headingAt(GD.u);
    for (const [u, dir] of [
      [gapA, 1],
      [gapB, -1],
    ] as const) {
      // two stepped stubs per end so the break reads as torn, not cut
      for (const [du, h] of [
        [0.45, RAIL_H * 0.7],
        [0.95, RAIL_H * 0.35],
      ]) {
        const q = MAIN.pointAt(u + dir * du, lat);
        B.add(mats.barrier, box(0.9, h, 0.32, q.x, 0, q.z, hd + dir * 0.12));
      }
    }
    // chunks shoved outward by the drum, tilted and half sunk
    for (const [du, dl, rx, rz, w] of [
      [-1.9, 1.3, 0.5, 0.25, 1.6],
      [1.6, 1.9, -0.35, 0.6, 1.3],
      [-0.2, 2.7, 0.2, -0.9, 0.9],
      [2.4, 0.6, 0.8, 0.15, 0.6],
    ]) {
      const q = MAIN.pointAt(GD.u + du, lat + dl);
      const g = new THREE.BoxGeometry(w, RAIL_H * 0.6, 0.32);
      g.rotateX(rx);
      g.rotateZ(rz);
      B.add(mats.barrier, place(g, q.x, 0.25, q.z, hd + du * 0.3));
    }
  }
  // Slide wall along the slide's right edge, so nothing on the Low Road can drive under the slide.
  {
    const top = (u: number) => Math.max(RAIL_H, L.deckHeight(u) - 0.3);
    // End a hair before MERGE_END_U-4: at exactly that station the rail is back at full width, and sampling it
    // drew the wall's last segment sideways across the foot of the slide.
    B.add(
      mats.barrier,
      wall(MAIN, M.merge - L.SLIDE_WALL_TAPER, L.MERGE_END_U - 4.05, railL, flat, top, {
        step: 1.5,
        uScale: 4,
        vScale: RAIL_H,
      }),
    );
  }

  // ---------------------------------------------------------------- start/finish: the Drop gate
  const h0 = MAIN.headingAt(0),
    gc = MAIN.pointAt(0, 0);
  B.add(
    mats.checker,
    strip(
      MAIN,
      -1.5,
      1.5,
      (u) => half(u),
      (u) => -half(u),
      flat,
      { step: 3, vScale: 3, lift: 0.04 },
    ),
  );
  const gateProp = props.get('drop-gate');
  const deco = new THREE.Group();
  deco.name = 'asset-props';
  group.add(deco);
  if (gateProp) {
    // Scale so the opening at floor level just clears the barrier rails: the gate becomes a ~64 m
    // monument over the start line. Its long axis (x) lies across the road.
    const k = (L.HALF_MAIN + L.RAIL_OFFSET + 0.2) / GATE_OPENING_HALF;
    const m = new THREE.Mesh(gateProp.geo, gateProp.mat);
    m.scale.setScalar(k);
    const o = new THREE.Group();
    o.position.set(gc.x, 0, gc.z);
    o.rotation.y = h0;
    o.add(m);
    deco.add(o);
    const dy = GATE_DROPLET_Y * k;
    halos.push(
      { x: gc.x, y: dy, z: gc.z, color: PAL.cyan, size: 22 },
      { x: gc.x, y: dy, z: gc.z, color: PAL.green, size: 12 },
    );
  } else {
    const gl = L.HALF_MAIN + L.RAIL_OFFSET + 2.4;
    for (const s of [-1, 1]) {
      const p = MAIN.pointAt(0, s * gl);
      B.add(mats.dark, box(3.6, 21, 3.6, p.x, 0, p.z, h0));
      const q = MAIN.pointAt(0, s * (gl - 1.95));
      B.add(mats.cyanSolid, box(0.4, 19, 0.4, q.x, 0.5, q.z, h0));
      halos.push({ x: p.x, y: 21.5, z: p.z, color: PAL.cyan, size: 5 });
    }
    B.add(mats.dark, box(gl * 2 + 3.6, 2.4, 3, gc.x, 18, gc.z, h0));
    B.add(mats.cyanSolid, box(gl * 2 + 3.6, 0.35, 3.3, gc.x, 17.8, gc.z, h0));
    // the droplet, crowning the arch, inside a thin green ring
    const prof: THREE.Vector2[] = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      prof.push(
        new THREE.Vector2(Math.max(0, 0.95 * Math.sin(Math.pow(t, 0.62) * Math.PI) * (1 - 0.25 * t)), t * 2 - 1),
      );
    }
    const drop = new THREE.LatheGeometry(prof, 28);
    drop.scale(3.1, 3.7, 3.1);
    const dm = new THREE.Mesh(drop, mats.droplet);
    dm.position.set(gc.x, 23.6, gc.z);
    deco.add(dm);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.22, 8, 48), mats.greenSolid);
    ring.position.set(gc.x, 23.6, gc.z);
    ring.rotation.y = h0;
    deco.add(ring);
    halos.push(
      { x: gc.x, y: 23.6, z: gc.z, color: PAL.cyan, size: 11 },
      { x: gc.x, y: 23.6, z: gc.z, color: PAL.green, size: 7 },
    );
  }

  // ---------------------------------------------------------------- boost strips (orange chevrons) and the slick
  for (const cb of L.CONVEYORS) {
    B.add(
      mats.boost,
      strip(MAIN, cb.u0, cb.u1, constant(cb.lateralMax), constant(cb.lateralMin), flat, {
        step: 2,
        vScale: 5,
        lift: 0.05,
      }),
    );
  }
  // Neon goo leaking from the knocked-over drum beside the road (the sim's sticky zone), plus the trickle
  // that pours from the drum through the smashed barrier onto the road.
  {
    const G = L.GOO,
      gw = G.lateralMax - G.lateralMin;
    B.add(
      MT.gooMaterial(G.u1 - G.u0, gw),
      strip(MAIN, G.u0, G.u1, constant(G.lateralMax), constant(G.lateralMin), flat, {
        step: 1.5,
        vScale: G.u1 - G.u0,
        lift: 0.065,
      }),
    );
    const D = L.GOO_DRUM;
    B.add(
      MT.gooMaterial(5, D.lateral + 0.8 - G.lateralMax),
      strip(MAIN, D.u - 1.6, D.u + 1.6, constant(D.lateral + 0.8), constant(G.lateralMax), flat, {
        step: 1,
        vScale: 5,
        lift: 0.02,
      }),
    );
  }
  B.add(
    mats.slick,
    strip(MAIN, L.SPILL.u0, L.SPILL.u1, constant(L.SPILL.lateralMax), constant(L.SPILL.lateralMin), flat, {
      step: 1.5,
      vScale: L.SPILL.u1 - L.SPILL.u0,
      lift: 0.06,
    }),
  );

  // ---------------------------------------------------------------- High Road: a glowing sky-aqueduct (open edges, no rails)
  {
    const u0 = L.DECK_START_U,
      u1 = L.MERGE_END_U,
      top = (u: number) => Math.max(0.035, L.deckHeight(u)),
      under = (u: number) => Math.max(0.03, L.deckHeight(u) - 0.8);
    // Where the slide meets the road its underside and side skirts would poke up through the deck surface as
    // a dark bar: stop them once the slide is under a metre tall, so it blends into the road.
    const uSkirt = L.MERGE_U + (L.MERGE_END_U - L.MERGE_U) * (1 - 1 / L.DECK_HEIGHT);
    B.add(
      roadMat,
      strip(DECK, u0, u1, constant(L.HALF_DECK), constant(-L.HALF_DECK), top, { step: 1, vScale: 1, lift: 0 }),
    );
    B.add(
      mats.under,
      strip(DECK, u0, uSkirt, constant(L.HALF_DECK), constant(-L.HALF_DECK), under, { step: 1, vScale: 8 }),
    );
    // The edges are the danger: bright green so a rider always sees where the deck ends.
    B.add(
      mats.neonGreen,
      strip(DECK, u0, u1, constant(L.HALF_DECK), constant(L.HALF_DECK - 0.55), top, { step: 1, lift: 0.03 }),
    );
    B.add(
      mats.neonGreen,
      strip(DECK, u0, u1, constant(-L.HALF_DECK + 0.55), constant(-L.HALF_DECK), top, { step: 1, lift: 0.03 }),
    );
    for (const s of [-1, 1]) {
      B.add(mats.dark, wall(DECK, u0, uSkirt, constant(s * L.HALF_DECK), under, top, { step: 1 }));
      B.add(
        mats.cyanSolid,
        wall(
          DECK,
          u0,
          uSkirt,
          constant(s * (L.HALF_DECK + 0.02)),
          (u) => under(u),
          (u) => under(u) + 0.22,
          { step: 1 },
        ),
      );
    }
    {
      const a = DECK.pointAt(u0, L.HALF_DECK),
        b = DECK.pointAt(u0, -L.HALF_DECK),
        y = L.DECK_HEIGHT;
      B.add(
        mats.dark,
        finish(
          [a.x, y - 0.8, a.z, b.x, y - 0.8, b.z, b.x, y, b.z, a.x, y - 0.8, a.z, b.x, y, b.z, a.x, y, a.z],
          [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
        ),
      );
    }
    // Support pillars wherever the ground below is not road.
    for (let u = u0 + 2; u < L.MERGE_U; u += 9)
      for (const s of [-1, 1]) {
        const p = DECK.pointAt(u, s * (L.HALF_DECK + 0.5));
        const n = MAIN.nearest(p.x, p.z);
        if (n.distance < L.mainHalfWidth(n.u) + 0.2) continue;
        B.add(mats.dark, box(1.1, L.deckHeight(u) - 0.1, 1.1, p.x, 0, p.z, DECK.headingAt(u)));
      }
  }

  // ---------------------------------------------------------------- aqueduct entry ramp (the sim's wedge)
  {
    const r = L.rampGeometry(),
      hw = r.width / 2;
    const ax = r.endX - r.startX,
      az = r.endZ - r.startZ,
      len = Math.hypot(ax, az),
      fx = ax / len,
      fz = az / len,
      lx = fz,
      lz = -fx;
    const rampProp = props.get('aqueduct-ramp');
    if (rampProp) {
      // The model runs along z with its lip at -z, sitting on its flat base. Turn it so the lip faces the deck
      // and scale it (nearly evenly: 1.47 x 1.26 x 1.35) so its deck spans the sim's ramp: foot to lip along the
      // length, the lip at the deck's height, the side rails just outside the drivable width.
      const sx = r.width / (2 * RAMP_DECK.half),
        sy = r.rise / RAMP_DECK.lip,
        sz = len / (RAMP_DECK.end - RAMP_DECK.foot);
      const m = new THREE.Mesh(rampProp.geo, rampProp.mat);
      m.scale.set(sx, sy, sz);
      m.rotation.y = Math.PI;
      // Centre the deck (not the whole model, whose end towers overhang the lip) on the ramp: the geometry is
      // re-origined to its bounding-box centre, and the half turn flips z.
      const deckMid = rampProp.size.z / 2 - (RAMP_DECK.foot + RAMP_DECK.end) / 2;
      m.position.z = deckMid * sz;
      const o = new THREE.Group();
      o.position.set((r.startX + r.endX) / 2, 0, (r.startZ + r.endZ) / 2);
      o.rotation.y = Math.atan2(fx, fz);
      o.add(m);
      deco.add(o);
    } else {
      const S0L = [r.startX + lx * hw, 0.02, r.startZ + lz * hw],
        S0R = [r.startX - lx * hw, 0.02, r.startZ - lz * hw];
      const T1L = [r.endX + lx * hw, r.rise, r.endZ + lz * hw],
        T1R = [r.endX - lx * hw, r.rise, r.endZ - lz * hw];
      const B1L = [r.endX + lx * hw, 0, r.endZ + lz * hw],
        B1R = [r.endX - lx * hw, 0, r.endZ - lz * hw];
      const rep = len / 5;
      B.add(
        mats.rampTop,
        finish([...S0R, ...S0L, ...T1L, ...S0R, ...T1L, ...T1R], [0, 0, 1, 0, 1, rep, 0, 0, 1, rep, 0, rep]),
      );
      B.add(mats.dark, finish([...S0L, ...B1L, ...T1L], [0, 0, 1, 0, 1, 0.4]));
      B.add(mats.dark, finish([...S0R, ...T1R, ...B1R], [0, 0, 1, 0.4, 1, 0]));
      B.add(
        mats.dark,
        finish([...B1L, ...B1R, ...T1R, ...B1L, ...T1R, ...T1L], [0, 0, 1, 0, 1, 0.4, 0, 0, 1, 0.4, 0, 0.4]),
      );
      // glowing green water channels along both top edges
      const ins = 0.7;
      for (const s of [-1, 1]) {
        const o = s * hw,
          i = s * (hw - ins);
        const a = [r.startX + lx * o, 0.05, r.startZ + lz * o],
          b = [r.endX + lx * o, r.rise + 0.03, r.endZ + lz * o];
        const c = [r.endX + lx * i, r.rise + 0.03, r.endZ + lz * i],
          d = [r.startX + lx * i, 0.05, r.startZ + lz * i];
        B.add(mats.greenSolid, finish([...a, ...b, ...c, ...a, ...c, ...d], [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]));
      }
    }
    halos.push({
      x: (r.startX + r.endX) / 2,
      y: r.rise * 0.5 + 1,
      z: (r.startZ + r.endZ) / 2,
      color: PAL.orange,
      size: 5,
    });
  }

  const putProp = (
    name: 'plaza-fountain' | 'freight-container' | 'hazard-beacon' | 'fallen-drum',
    x: number,
    z: number,
    yaw: number,
    fit: (size: THREE.Vector3) => number,
    spin = 0,
  ) => {
    const p = props.get(name);
    if (!p) return null;
    const m = new THREE.Mesh(p.geo, p.mat);
    const k = fit(p.size);
    m.scale.setScalar(k);
    m.rotation.y = spin;
    const o = new THREE.Group();
    o.position.set(x, 0, z);
    o.rotation.y = yaw;
    o.add(m);
    deco.add(o);
    return { k, size: p.size };
  };
  // ---------------------------------------------------------------- static obstacles (match the sim's colliders)
  // The knocked-over drum the goo leaks from: lying in the smashed gap of the left barrier,
  // its open end toward the road (no collider; the goo is the hazard).
  {
    // Lying straight across the barrier gap (model axis = local x = across the road), its open end
    // touching the road's edge line so the goo pours straight out onto the tarmac.
    const D = L.GOO_DRUM,
      hd = MAIN.headingAt(D.u),
      edge = L.mainHalfWidth(D.u);
    const pr = props.get('fallen-drum');
    const len = pr ? pr.size.x * (1.9 / pr.size.y) : 2.6;
    const p = MAIN.pointAt(D.u, edge + len / 2);
    if (!putProp('fallen-drum', p.x, p.z, hd, (sz) => 1.9 / sz.y)) {
      const g = new THREE.CylinderGeometry(0.95, 0.95, 2.6, 16);
      g.rotateZ(Math.PI / 2);
      B.add(mats.dark, place(g, p.x, 0.95, p.z, hd));
    }
    halos.push({ x: p.x, y: 0.6, z: p.z, color: PAL.green, size: 5 });
  }
  for (const o of L.STATIC_OBSTACLES) {
    switch (o.kind) {
      case 'fruit-pyramid': {
        // a glowing plaza fountain
        const f = putProp('plaza-fountain', o.x, o.z, o.x * 0.7, (sz) => (2 * o.radius * 1.05) / Math.max(sz.x, sz.z));
        if (f) {
          halos.push({ x: o.x, y: f.size.y * f.k * 0.6, z: o.z, color: PAL.cyan, size: 5 });
          break;
        }
        B.add(mats.dark, place(new THREE.CylinderGeometry(o.radius, o.radius * 1.08, 0.8, 24), o.x, 0.4, o.z));
        const rim = new THREE.TorusGeometry(o.radius * 0.96, 0.16, 6, 32);
        rim.rotateX(Math.PI / 2);
        B.add(mats.cyanSolid, place(rim, o.x, 0.85, o.z));
        B.add(mats.cyanSolid, place(new THREE.CylinderGeometry(0.22, 0.42, 4.2, 10), o.x, 2.7, o.z));
        halos.push({ x: o.x, y: 3.2, z: o.z, color: PAL.cyan, size: 6 });
        break;
      }
      case 'cereal-box': // freight container with an orange hazard band
        if (
          putProp('freight-container', o.x, o.z, o.heading + 0.35, (sz) => (2 * o.radius * 0.95) / Math.max(sz.x, sz.z))
        )
          break;
        B.add(mats.dark, box(o.radius * 1.4, 2.6, o.radius * 0.8, o.x, 0, o.z, o.heading + 0.35));
        B.add(mats.orangeSolid, box(o.radius * 1.45, 0.28, o.radius * 0.85, o.x, 2.1, o.z, o.heading + 0.35));
        break;
      case 'toppled-can': {
        // a fallen drum (the model lies along x, like the stand-in)
        if (putProp('fallen-drum', o.x, o.z, o.heading + 0.4, (sz) => (2 * o.radius * 0.95) / sz.y)) break;
        const g = new THREE.CylinderGeometry(o.radius * 0.9, o.radius * 0.9, 3.6, 18);
        g.rotateZ(Math.PI / 2);
        B.add(mats.dark, place(g, o.x, o.radius * 0.9, o.z, o.heading + 0.4));
        const band = new THREE.CylinderGeometry(o.radius * 0.93, o.radius * 0.93, 0.5, 18);
        band.rotateZ(Math.PI / 2);
        B.add(mats.orangeSolid, place(band, o.x, o.radius * 0.9, o.z, o.heading + 0.4));
        break;
      }
      case 'wet-floor-sign': {
        // hazard beacon warning of the slick
        const b = putProp('hazard-beacon', o.x, o.z, o.heading, (sz) => (2 * o.radius) / Math.max(sz.x, sz.z));
        if (b) {
          halos.push({ x: o.x, y: b.size.y * b.k * 0.8, z: o.z, color: PAL.orange, size: 3 });
          break;
        }
        B.add(mats.dark, box(0.6, 1.5, 0.6, o.x, 0, o.z, o.heading));
        B.add(mats.orangeSolid, box(0.8, 0.45, 0.8, o.x, 1.5, o.z, o.heading));
        halos.push({ x: o.x, y: 1.8, z: o.z, color: PAL.orange, size: 2.6 });
        break;
      }
      case 'shelf-leg': {
        // service-alley pipe stack with a cyan band
        B.add(mats.dark, place(new THREE.CylinderGeometry(o.radius * 0.7, o.radius, 18, 10), o.x, 9, o.z));
        const band = new THREE.CylinderGeometry(o.radius * 0.74, o.radius * 0.74, 0.4, 10);
        B.add(mats.cyanSolid, place(band, o.x, 2.4, o.z));
        break;
      }
    }
  }

  // ---------------------------------------------------------------- the skyline (skyline.ts plans and builds each block)
  {
    // the sponsor billboards' clearings (billboards.ts): filtered after the seeded plan, so the rest of the city is unchanged
    const lots = planLots(zoneAt, nearLandmark).filter(
      (b) => !inBillboardClearing(b.x, b.z, Math.hypot(b.w, b.d) / 2 + SIDEWALK),
    );
    const city = buildSkyline(lots, MT.buildingMaterial(tex), MT.streetMaterial(tex));
    group.add(city.group);
    // pavement around every block (one instanced draw call)
    const walk = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 0.22, 1).translate(0, 0.11, 0),
      MT.sidewalkMaterial(tex.paving),
      Math.max(1, lots.length),
    );
    walk.count = lots.length;
    const m4 = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      ax = new THREE.Vector3(0, 1, 0);
    lots.forEach((b, i) => {
      q.setFromAxisAngle(ax, b.yaw);
      m4.compose(new THREE.Vector3(b.x, -0.04, b.z), q, new THREE.Vector3(b.w + SIDEWALK * 2, 1, b.d + SIDEWALK * 2));
      walk.setMatrixAt(i, m4);
    });
    walk.instanceMatrix.needsUpdate = true;
    walk.frustumCulled = false;
    walk.name = 'sidewalks';
    group.add(walk);
    // blinking dark red aircraft warning lights on the tallest towers, and a glow round every neon sign
    let k = 0;
    for (const l of city.lights) {
      if (l.kind === 'aircraft')
        halos.push({ x: l.x, y: l.y, z: l.z, color: PAL.red, size: 5, blink: 0.05 + ((k++ * 0.137) % 1) });
      else halos.push({ x: l.x, y: l.y, z: l.z, color: MT.signColor(l.hue), size: 5.5 });
    }
  }

  // ---------------------------------------------------------------- Drop lamps and bins (their colours match the wet-road reflections)
  {
    const SPACING = 34;
    const inAlley = (u: number) => u > M.squeeze - 36 && u < M.finalRun + 12; // the service alley has its own wall lights
    const nearWall = (u: number) => u > M.merge - 26 && u < L.MERGE_END_U + 4; // the slide wall runs here
    const lamps: LampSpot[] = [];
    for (let i = 0; (i + 0.5) * SPACING < LEN - 10; i++) {
      const u = (i + 0.5) * SPACING;
      if (nearWall(u) || inAlley(u)) continue;
      const side = i % 2 === 0 ? 1 : -1;
      const rail = side > 0 ? L.mainRails(u).max : -L.mainRails(u).min;
      const lat = side * (Math.abs(rail) + 1.4),
        p = MAIN.pointAt(u, lat),
        hd = MAIN.headingAt(u);
      if (!clearOfRoads(p.x, p.z, 1.4) || nearLandmark(p.x, p.z, 2)) continue;
      const col = PAL.orange; // every street lamp is orange
      // the arm reaches toward the road: local +x must point along -side * lateral
      lamps.push({ x: p.x, z: p.z, yaw: side > 0 ? hd + Math.PI : hd, color: col });
    }
    // nothing of the street's furniture in front of a sponsor billboard (filtered after the seeded plans)
    const clearAd = <T extends { x: number; z: number }>(list: T[]) => {
      const keep = list.filter((p) => !inBillboardClearing(p.x, p.z, 1.5));
      list.length = 0;
      list.push(...keep);
    };
    clearAd(lamps);
    const dl = buildDropLamps(lamps, mats.dark);
    group.add(dl.object);
    for (const h of dl.heads) halos.push({ ...h, size: 3.8 });

    const rb = mulberry32(4242),
      bins: BinSpot[] = [];
    for (let u = 17; u < LEN - 14; u += 23 + rb() * 20) {
      if (nearWall(u) || inAlley(u)) continue;
      const side = rb() < 0.5 ? 1 : -1;
      const rail = side > 0 ? L.mainRails(u).max : -L.mainRails(u).min;
      const p = MAIN.pointAt(u, side * (Math.abs(rail) + 2.3 + rb() * 1.2));
      if (!clearOfRoads(p.x, p.z, 1.6) || nearLandmark(p.x, p.z, 2)) continue;
      const cluster = rb() < 0.35 ? 2 : 1;
      for (let c = 0; c < cluster; c++) {
        const q = MAIN.pointAt(u + c * 1.9, side * (Math.abs(rail) + 2.3 + c * 0.3));
        bins.push({
          x: q.x,
          z: q.z,
          yaw: rb() * 6.28,
          tipped: rb() < 0.14,
          bags: rb() < 0.45 ? 1 + Math.floor(rb() * 3) : 0,
        });
      }
    }
    clearAd(bins);
    group.add(buildBins(bins, mats.dark));

    // benches, bus shelters and planters set back behind the rail, facing the road
    const rf = mulberry32(777),
      furn: FurnitureSpot[] = [];
    let n = 0;
    for (let u = 40; u < LEN - 30; u += 48 + rf() * 30) {
      if (nearWall(u) || inAlley(u)) continue;
      const side = rf() < 0.5 ? 1 : -1;
      const rail = side > 0 ? L.mainRails(u).max : -L.mainRails(u).min;
      const p = MAIN.pointAt(u, side * (Math.abs(rail) + 4.4));
      if (!clearOfRoads(p.x, p.z, 3) || nearLandmark(p.x, p.z, 3)) continue;
      const a = MAIN.pointAt(u, 0),
        bb = MAIN.pointAt(u, 1);
      const dx = -side * (bb.x - a.x),
        dz = -side * (bb.z - a.z);
      const kind = n % 4 === 0 ? 'shelter' : n % 4 === 2 ? 'bench' : 'planter';
      n++;
      furn.push({ x: p.x, z: p.z, yaw: Math.atan2(dx, dz), kind });
      if (kind === 'planter') {
        const p2 = MAIN.pointAt(u + 3.2, side * (Math.abs(rail) + 4.4));
        furn.push({ x: p2.x, z: p2.z, yaw: Math.atan2(dx, dz), kind });
      }
    }
    clearAd(furn);
    group.add(buildStreetFurniture(furn, mats.dark));
  }

  // ---------------------------------------------------------------- signal gantries: orange means pay attention
  const gantry = (u: number, lamps: Array<{ lat: number; mat: THREE.MeshBasicMaterial }>) => {
    const hd = MAIN.headingAt(u),
      hw = L.mainHalfWidth(u) + L.RAIL_OFFSET + 1.1;
    for (const s of [-1, 1]) {
      const p = MAIN.pointAt(u, s * hw);
      B.add(mats.dark, box(0.7, 12, 0.7, p.x, 0, p.z, hd));
    }
    const c = MAIN.pointAt(u, 0);
    B.add(mats.dark, box(hw * 2 + 0.7, 0.9, 0.9, c.x, 11, c.z, hd));
    const out: THREE.Mesh[] = [];
    for (const l of lamps) {
      const p = MAIN.pointAt(u, l.lat);
      B.add(mats.dark, box(2.2, 2.2, 0.9, p.x, 8.6, p.z, hd));
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.3, 0.2), l.mat);
      m.position.set(p.x, 9.7, p.z);
      m.rotation.y = hd;
      // face the oncoming karts (they travel along +heading, so the lamp sits on the road side of the housing)
      m.position.x -= Math.sin(hd) * 0.55;
      m.position.z -= Math.cos(hd) * 0.55;
      group.add(m);
      out.push(m);
    }
    return out;
  };
  // The fork: orange (risky) over the wedge side, green (safe) over the Low Road side.
  const forkU = M.forkApproach + 10;
  const forkLamps = gantry(forkU, [
    { lat: 1.6, mat: mats.sigOrange },
    { lat: -1.6, mat: mats.sigGreen },
  ]);
  // Cross-traffic canyon: each gantry blinks orange just before a drone crosses.
  const droneGantries = L.ROLLING_CANS.map((c) => {
    const u = c.u - 18;
    const o = gantry(u, [
      { lat: 1.6, mat: mats.sigOrange },
      { lat: -1.6, mat: mats.sigGreen },
    ]);
    return { def: c, orange: o[0], green: o[1] };
  });

  // ---------------------------------------------------------------- service alley (Baseboard Squeeze) and its exit gate
  {
    const s1 = M.finalRun + 10,
      a0 = ALLEY_START;
    const wl = (u: number) => L.mainRails(u).max + 0.6,
      wr = (u: number) => L.mainRails(u).min - 0.6;
    // the backs of the buildings lining the alley (UV in metres: x along, y up)
    B.add(mats.facadeL, wall(MAIN, a0, s1, wl, flat, constant(22), { step: 2, uScale: 1, vScale: 1 }));
    B.add(mats.facadeR, wall(MAIN, a0, s1, wr, flat, constant(22), { step: 2, uScale: 1, vScale: 1 }));
    // Give each wall depth: a brick back face 8 m behind it, end caps at both ends and a roof, so the
    // alley reads as two solid blocks of buildings rather than thin sheets.
    const DEPTH = 8;
    const wlo = (u: number) => wl(u) + DEPTH,
      wro = (u: number) => wr(u) - DEPTH;
    for (const [inner, outer] of [
      [wl, wlo],
      [wr, wro],
    ] as const) {
      B.add(mats.brick, wall(MAIN, a0, s1, outer, flat, constant(22), { step: 2, uScale: 1, vScale: 1 }));
      B.add(
        mats.dark,
        strip(MAIN, a0, s1, inner === wl ? outer : inner, inner === wl ? inner : outer, constant(22), { step: 2 }),
      );
      for (const u of [a0, s1]) {
        const a = MAIN.pointAt(u, inner(u)),
          b = MAIN.pointAt(u, outer(u));
        B.add(
          mats.brick,
          finish(
            [a.x, 0, a.z, b.x, 0, b.z, b.x, 22, b.z, a.x, 0, a.z, b.x, 22, b.z, a.x, 22, a.z],
            [0, 0, DEPTH, 0, DEPTH, 22, 0, 0, DEPTH, 22, 0, 22],
          ),
        );
      }
    }
    // Entrance: a brick wall across both blocks with an arched opening, extruded into a short tunnel that
    // runs into the alley. Its UVs are in metres, so the brick shader lays courses at the right size.
    {
      const TUNNEL = ALLEY_TUNNEL,
        FW = 24,
        FH = 22;
      let need = 0;
      for (let du = 0; du <= TUNNEL; du += 1) need = Math.max(need, L.mainRails(a0 + du).max + 0.05);
      const half = need,
        spring = 8.5;
      const shape = new THREE.Shape();
      shape.moveTo(-FW, 0);
      shape.lineTo(-half, 0);
      shape.lineTo(-half, spring);
      shape.absarc(0, spring, half, Math.PI, 0, true);
      shape.lineTo(half, 0);
      shape.lineTo(FW, 0);
      shape.lineTo(FW, FH);
      shape.lineTo(-FW, FH);
      shape.closePath();
      const g = new THREE.ExtrudeGeometry(shape, { depth: TUNNEL, bevelEnabled: false, curveSegments: 28 });
      // shape x is across the road, y up, z (0..TUNNEL) runs along it: front face at the alley start
      const c = MAIN.pointAt(a0, 0),
        hd = MAIN.headingAt(a0);
      B.add(mats.brick, place(g, c.x, 0, c.z, hd));
      // a cyan neon strip tracing the arch, like the rest of the city's trim
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 40; i++) {
        const t = (Math.PI * i) / 40;
        pts.push(new THREE.Vector3(-Math.cos(t) * (half + 0.25), spring + Math.sin(t) * (half + 0.25), -0.15));
      }
      pts.unshift(new THREE.Vector3(-half - 0.25, 0, -0.15));
      pts.push(new THREE.Vector3(half + 0.25, 0, -0.15));
      B.add(
        mats.cyanSolid,
        place(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.18, 6, false), c.x, 0, c.z, hd),
      );
      halos.push({ x: c.x, y: spring + half + 0.6, z: c.z, color: PAL.cyan, size: 6 });
    }
    for (const lat of [wl, wr])
      for (const y of [1.4]) {
        B.add(
          mats.cyanSolid,
          wall(MAIN, a0, s1, (u) => lat(u) + (lat === wl ? -0.02 : 0.02), constant(y), constant(y + 0.3), { step: 2 }),
        );
      }
    const um = M.mouseHole + 9,
      c = MAIN.pointAt(um, 0),
      hd = MAIN.headingAt(um);
    // The opening is 0.4 m wider than the alley on each side, so its inner faces sit hidden inside the brick
    // blocks. At exactly the alley width they shared a plane with the graffiti walls and z-fought (stripes).
    const holeHalf = wl(um) + 0.4,
      holeH = 9;
    const shape = new THREE.Shape();
    shape.moveTo(-34, 0);
    shape.lineTo(34, 0);
    shape.lineTo(34, 46);
    shape.lineTo(-34, 46);
    shape.lineTo(-34, 0);
    const hole = new THREE.Path();
    hole.moveTo(-holeHalf, 0);
    hole.lineTo(-holeHalf, holeH);
    hole.absarc(0, holeH, holeHalf, Math.PI, 0, true);
    hole.lineTo(holeHalf, 0);
    hole.lineTo(-holeHalf, 0);
    shape.holes.push(hole);
    const wg = new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false, curveSegments: 24 });
    wg.translate(0, 0, -1.5);
    B.add(mats.darkWall, place(wg, c.x, 0, c.z, hd));
    // (No green rim, posts or glow on this opening: the owner found the mint-green arch ugly.)
  }

  B.build(group);

  // ---------------------------------------------------------------- moving hazards (positions come from the sim's pure functions)
  const hazardDefs = new Map(DOWNPOUR_TRACK.hazards.map((h) => [h.id, h]));
  const hazardGroup = new THREE.Group();
  group.add(hazardGroup);
  const droneProp = props.get('cargo-drone');
  const drones = L.ROLLING_CANS.map((c) => {
    const g = new THREE.Group();
    const rotors: THREE.Object3D[] = [];
    if (droneProp) {
      const m = new THREE.Mesh(droneProp.geo, droneProp.mat);
      m.scale.setScalar(9 / Math.max(droneProp.size.x, droneProp.size.z));
      m.position.y = 1.2;
      g.add(m);
    } else {
      const body = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1, 2.4), mats.dark);
      body.position.y = 6.4;
      g.add(body);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          const arm = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 0.3), mats.dark);
          arm.position.set(sx * 3.0, 6.5, sz * 1.5);
          arm.rotation.y = sz * sx * 0.6;
          g.add(arm);
          const rotor = new THREE.Group();
          rotor.position.set(sx * 3.6, 6.7, sz * 2.0);
          const ring = new THREE.TorusGeometry(1.5, 0.12, 6, 22);
          ring.rotateX(Math.PI / 2);
          rotor.add(new THREE.Mesh(ring, mats.cyanSolid));
          rotor.add(new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.06, 0.22), mats.cyanSolid));
          g.add(rotor);
          rotors.push(rotor);
        }
      for (const sx of [-1, 1]) {
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3, 5), mats.dark);
        cable.position.set(sx * 1.2, 4.4, 0);
        g.add(cable);
      }
      const crate = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 2.6), mats.dark);
      crate.position.y = 1.5;
      g.add(crate);
      const band = new THREE.Mesh(new THREE.BoxGeometry(3.46, 0.28, 2.66), mats.orangeSolid);
      band.position.y = 1.5;
      g.add(band);
      for (const sx of [-1, 1]) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.3), mats.orangeSolid);
        lamp.position.set(sx * 2.4, 6.4, 1.3);
        g.add(lamp);
      }
    }
    // dark red tail lights on both sides (the drone crosses the road sideways)
    for (const sx of [-1, 1]) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.25, 0.6), mats.red);
      tl.position.set(sx * 4.2, 3.4, 0);
      g.add(tl);
    }
    hazardGroup.add(g);
    return { def: c, g, rotors, heading: MAIN.headingAt(c.u) };
  });
  const sweeper = (() => {
    const g = new THREE.Group();
    const sw = props.get('street-sweeper');
    if (sw) {
      // the model runs along x with its brush at -x: turn it so the brush leads (+z). 7.4 m long to suit the collider
      // (bigger since 2026-11-23: it was 6.2 m with a 2.8 m collider).
      const m = new THREE.Mesh(sw.geo, sw.mat);
      m.scale.setScalar(SWEEPER_LENGTH / sw.size.x);
      m.rotation.y = Math.PI / 2;
      g.add(m);
      g.rotation.y = MAIN.headingAt(L.SCRUBBER.u);
      hazardGroup.add(g);
      return { g, brush: new THREE.Object3D(), beacon: new THREE.Object3D(), yaw: g.rotation.y };
    }
    const body = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.6, 5.6), mats.dark);
    body.position.y = 1.9;
    g.add(body);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.4, 2.4), mats.dark);
    cab.position.set(0, 3.9, -1.3);
    g.add(cab);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(5.26, 0.3, 5.66), mats.orangeSolid);
    stripe.position.y = 1.5;
    g.add(stripe);
    const brush = new THREE.Mesh(
      new THREE.CylinderGeometry(L.SCRUBBER.radius, L.SCRUBBER.radius, 0.9, 20),
      mats.cyanSolid,
    );
    brush.position.set(0, 0.6, 3.4);
    g.add(brush);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), mats.orangeSolid);
    beacon.position.set(0, 5.1, -1.3);
    g.add(beacon);
    for (const sx of [-1, 1]) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.35, 0.1), mats.red);
      tl.position.set(sx * 2.0, 2.6, -2.85);
      g.add(tl);
    }
    g.rotation.y = MAIN.headingAt(L.SCRUBBER.u);
    hazardGroup.add(g);
    return { g, brush, beacon, yaw: g.rotation.y };
  })();

  // ---------------------------------------------------------------- landmarks
  const vault = buildMoveVault(vaultC.x, vaultC.z, vaultYaw);
  group.add(vault.object);
  const shaft = buildDeepShaft(shaftC.x, shaftC.z, SHAFT.R);
  group.add(shaft.object);
  halos.push({ x: vaultC.x, y: 16 * 7.2 + 6, z: vaultC.z, color: PAL.green, size: 16 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    halos.push({
      x: shaftC.x + Math.cos(a) * (SHAFT.R + 0.2),
      y: 0.6,
      z: shaftC.z + Math.sin(a) * (SHAFT.R + 0.2),
      color: PAL.cyan,
      size: 6,
    });
  }

  // ---------------------------------------------------------------- sponsor billboards (billboards.ts)
  const ads = buildBillboards(renderer, mobile);
  group.add(ads.group);
  for (const l of ads.lamps) halos.push({ x: l.x, y: l.y, z: l.z, color: LAMP_HALO, size: 2.6 });

  // ---------------------------------------------------------------- sky, rain, halos
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), MT.skyMaterial());
  sky.name = 'night-sky';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.onBeforeRender = (_r, _s, cam) => {
    sky.position.copy(cam.position);
    sky.updateMatrixWorld();
  };
  group.add(sky);
  const rain = MT.rainSystem(mobile ? 1400 : 3600);
  group.add(rain.lines);
  const halo = MT.haloPoints(halos);
  group.add(halo.points);

  const introPos = new THREE.Vector3(),
    introLook = new THREE.Vector3();
  const clock0 = performance.now();
  let lastNow = clock0;
  const prevCam = new THREE.Vector3();
  let havePrev = false;
  const vel = new THREE.Vector3(),
    slope = new THREE.Vector3(0.2, 0, 0),
    slopeT = new THREE.Vector3(),
    drift = new THREE.Vector3();
  return {
    group,
    applyToScene(scene) {
      scene.background = PAL.fog.clone();
      scene.fog = new THREE.FogExp2(0x07161d, MT.FOG_DENSITY);
      // Cool night light for the karts: they have to pop against the dark city.
      group.add(new THREE.HemisphereLight(0x5aa8d8, 0x0a1428, 1.5));
      const key = new THREE.DirectionalLight(0x6fd6ff, 1.5);
      key.position.set(-120, 220, -160);
      group.add(key);
      const fill = new THREE.DirectionalLight(0xff9a50, 0.25);
      fill.position.set(160, 60, 120);
      group.add(fill);
    },
    update(t, camera) {
      const tick = t * 60,
        now = performance.now(),
        wallT = (now - clock0) / 1000,
        dt = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      MT.U.time.value = wallT;
      vault.update!(t);
      shaft.update!(t);
      // occasional distant lightning: a double flash that lights up the skyline
      {
        const k = wallT % 29;
        let f = 0;
        if (k < 0.09) f = 1 - k / 0.09;
        else if (k > 0.22 && k < 0.45) f = 0.7 * (1 - (k - 0.22) / 0.23);
        MT.U.flash.value = f * 0.12;
      }
      // rain follows the camera and leans against its motion
      {
        const cp = camera.position;
        if (havePrev && dt > 0) vel.set((cp.x - prevCam.x) / dt, 0, (cp.z - prevCam.z) / dt);
        prevCam.copy(cp);
        havePrev = true;
        const lean = Math.min(0.6, vel.length() * 0.012),
          vl = vel.length() || 1;
        // A steady slant (about 12 degrees, toward the camera's right) so the rain always drives down at an
        // angle, plus a lean against the direction of travel that grows with speed.
        const e = camera.matrixWorld.elements,
          rl = Math.hypot(e[0], e[2]) || 1;
        slopeT.set((e[0] / rl) * 0.21 - (vel.x / vl) * lean, 0, (e[2] / rl) * 0.21 - (vel.z / vl) * lean);
        slope.lerp(slopeT, 1 - Math.exp(-dt * 3));
        drift.x += slope.x * dt;
        drift.z += slope.z * dt;
        rain.uniforms.uCam.value.copy(cp);
        rain.uniforms.uTime.value = wallT;
        rain.uniforms.uSlope.value.copy(slope);
        rain.uniforms.uDrift.value.copy(drift);
        halo.uniforms.uPR.value = window.devicePixelRatio || 1;
      }
      boostMap.offset.y = -wallT * 1.6;
      // cross-traffic drones
      for (const d of drones) {
        const p = hazardDefs.get(d.def.id)!.positionAt(tick);
        d.g.position.set(p.x, 0, p.z);
        d.g.rotation.y = d.heading;
        for (const r of d.rotors) r.rotation.y += dt * 38;
        d.g.position.y = 0.25 * Math.sin(wallT * 2.2 + d.def.phase);
        // They fly back and forth now: lean into the direction of travel, levelling out as they stop to turn back.
        const v = (L.canLateral(d.def.phase, tick + 1) - L.canLateral(d.def.phase, tick - 1)) * 30;
        d.g.rotation.z = -0.02 * v;
      }
      const edge = L.HALF_MAIN + L.CAN_RADIUS;
      for (const g of droneGantries) {
        // Orange when a drone will be on the road within 1.6 s, from either side (it is off the road now).
        let warn = false;
        if (Math.abs(L.canLateral(g.def.phase, tick)) > edge)
          for (let k = 4; k <= 96 && !warn; k += 4) warn = Math.abs(L.canLateral(g.def.phase, tick + k)) < edge;
        g.orange.visible = warn && (wallT * 6) % 1 < 0.6;
        g.green.visible = !warn;
      }
      // the fork: a timed signal, red for 3 s then green for 3 s, never both at once
      {
        const red = (wallT / 3) % 2 < 1;
        forkLamps[0].visible = red;
        forkLamps[1].visible = !red;
      }
      // street sweeper
      const hd = hazardDefs.get(L.SCRUBBER.id)!,
        sp = hd.positionAt(tick);
      sweeper.g.position.set(sp.x, 0, sp.z);
      {
        const a = hd.positionAt(tick - 3),
          b = hd.positionAt(tick + 3),
          dx = b.x - a.x,
          dz = b.z - a.z;
        if (Math.hypot(dx, dz) > 0.05) {
          let dd = Math.atan2(dx, dz) - sweeper.yaw;
          dd = Math.atan2(Math.sin(dd), Math.cos(dd));
          sweeper.yaw += dd * Math.min(1, dt * 6);
        }
        sweeper.g.rotation.y = sweeper.yaw;
      }
      sweeper.brush.rotation.y = wallT * 9;
      sweeper.beacon.visible = (wallT * 2.5) % 1 < 0.55;
    },
    introShot(k) {
      // Crane shot of the Drop gate from behind the grid: high and off to one side, drifting down and in,
      // then handing over to the chase view in time for GO (the gate stays ahead of the camera throughout).
      const fx = Math.sin(h0),
        fz = Math.cos(h0),
        lx = Math.cos(h0),
        lz = -Math.sin(h0);
      const e = (x: number) => x * x * (3 - 2 * x);
      const t = e(Math.min(1, k / 0.7));
      const back = 46 - 16 * t,
        side = -16 + 9 * t,
        up = 27 - 13 * t;
      introPos.set(gc.x - fx * back + lx * side, up, gc.z - fz * back + lz * side);
      introLook.set(gc.x, 30 - 12 * t, gc.z);
      return { pos: introPos, look: introLook, blend: e(Math.min(1, Math.max(0, (k - 0.5) / 0.45))) };
    },
    cameraCeilingAt(x, z) {
      const d = DECK.nearest(x, z);
      // Only where the deck is really overhead: along the slide a solid wall keeps the Low Road out, so clamping
      // there just made the camera jump as it swung over the slide's footprint.
      if (d.u < L.DECK_START_U || d.u > L.MERGE_U || d.distance > L.HALF_DECK + 1.2) return null;
      const h = L.deckHeight(d.u) - 0.8;
      return h > 1.6 ? h - 0.25 : null;
    },
    dispose() {
      ads.dispose(); // also stops a poster that is still downloading from landing on a freed material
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
      for (const t of Object.values(tex)) t.dispose();
    },
  };
}
