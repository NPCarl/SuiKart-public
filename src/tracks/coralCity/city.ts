import * as THREE from 'three';
import * as L from './layout.ts';
import { groundAt, footprintOnGround } from './terrain.ts';
import { CellBatcher, type Chunk } from './batch.ts';
import { standIn, type PropName } from './props.ts';
import { rng, tint, latheMod, mergeAll as mergeGeo } from './geometry.ts';
import { roundedRect, footprintSweep } from './batch.ts';
import { PALETTE, type Materials } from './materials.ts';
import { inBillboardClearing } from './billboards.ts';

/** Lanterns are drawn at twice their authored size (3.5 m -> 7 m) so they read from the chase cam. */
export const LANTERN_SCALE = 2;
/** Lanterns stand every LANTERN_STEP metres along the barrier, both sides (was 16; every other one removed for performance). */
export const LANTERN_STEP = 32;
/** About this many back-row coral towers are removed for performance, spread evenly round the track (front row untouched). */
export const TOWERS_THINNED = 30;
/** Which art a coral tower uses. Fixed per tower at plan time: no distance morphing between the two. */
/** The roundabout statue is drawn at this scale (7 x 10 m -> 14 x 20 m). */
export const STATUE_SCALE = 2;
/** Distance (m) up the approach road the statue is turned to face: where it is first seen head-on. */
export const STATUE_VIEW_DISTANCE = 70;
/** The statue model's faceplate points this far (rad) round from its local +Z (measured from renders: ~30 deg). */
export const STATUE_FRONT_YAW = (30 * Math.PI) / 180;
/** Plaza clearing around the statue: along the road (each way) and beyond the statue, towers are removed. */
export const STATUE_CLEAR_HALF_LENGTH = 75;
export const STATUE_CLEAR_BEYOND = 14;
/** Market stalls stand every STALL_STEP metres (was 13); carts fill alternate gaps. */
export const STALL_STEP = 26;
/** Pavilions sit this far beyond the barrier line. */
export const PAVILION_SETBACK = 8;
/** Height of the roundabout island's planter wall above the road. */
export const ISLAND_PLINTH = 0.9;
/** Where the statue stands: the centre of the Pearl Roundabout island (on the road centreline). */
/**
 * Kelp base height: the lowest ground within 3 m, sunk 0.3 m. The terrain mesh is coarser than groundAt()
 * on steep slopes (abyss walls), so a stalk planted at the exact groundAt() height could hover over the
 * drawn slope (prop check 2026-11-09).
 */
function kelpRoot(x: number, z: number): number {
  let y = groundAt(x, z).y;
  for (const [dx, dz] of [
    [3, 0],
    [-3, 0],
    [0, 3],
    [0, -3],
    [2.1, 2.1],
    [-2.1, 2.1],
    [2.1, -2.1],
    [-2.1, -2.1],
  ])
    y = Math.min(y, groundAt(x + dx, z + dz).y);
  return y - 0.3;
}

export function statueSite(): { s: number; side: number; lat: number } {
  return { s: L.ROUNDABOUT_S, side: L.roundaboutInside(), lat: 0 };
}
/** True inside the cleared roundabout plaza (both sides of the road near the island) so the statue reads from the road. */
export function inStatuePlaza(x: number, z: number, extra = 0): boolean {
  const st = statueSite();
  const n = L.nearest(x, z);
  let ds = Math.abs(n.s - st.s);
  ds = Math.min(ds, L.LENGTH - ds);
  return (
    ds < STATUE_CLEAR_HALF_LENGTH + extra && Math.abs(n.lateral) < n.halfWidth + L.BARRIER_OFFSET + STATUE_CLEAR_BEYOND
  );
}
export type TowerModel = 'asset' | 'procedural';
export type Placement = {
  name: PropName;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  variant: number;
  model?: TowerModel;
  row?: 0 | 1;
};

/** Deterministic dressing plan (pure placement; no geometry). */
export function planCity(): Placement[] {
  const out: Placement[] = [];
  const r = rng(2024);
  const clearOfRoad = (x: number, z: number, need: number) => {
    const n = L.nearest(x, z);
    return n.distance - n.halfWidth - L.BARRIER_OFFSET >= need;
  };
  const facing = (s: number, side: number) => L.sample(s).heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
  // Hero gate over the start line
  {
    const f = L.sample(L.START_S + 6);
    out.push({ name: 'city-gate', x: f.x, y: f.y, z: f.z, yaw: f.heading + Math.PI, scale: 1, variant: 0 });
  }
  // Mermaid statue: the centrepiece of the Pearl Roundabout, standing on the island in the
  // middle of the road, facing karts as they arrive.
  {
    const isl = L.roundaboutIsland();
    // Face the kart head-on along the approach straight: aim at a point 70 m back up the road,
    // then undo the model's own twist (the diver's faceplate points STATUE_FRONT_YAW off local +Z).
    const view = L.sample(L.ROUNDABOUT_S - STATUE_VIEW_DISTANCE);
    const yaw = Math.atan2(view.x - isl.x, view.z - isl.z) - STATUE_FRONT_YAW;
    out.push({
      name: 'mermaid-statue',
      x: isl.x,
      y: isl.y + ISLAND_PLINTH,
      z: isl.z,
      yaw,
      scale: STATUE_SCALE,
      variant: 0,
    });
  }
  let v = 0;
  for (let s = 0; s < L.LENGTH; s += 1) {
    const sec = L.sectionAt(s);
    if (L.inCauseway(s) || L.inReefTunnel(s)) continue;
    // Towers: city districts, both sides, staggered; a second, taller back row
    const towerStep = sec.kind === 'boulevard' ? 22 : sec.kind === 'market' ? 30 : 34;
    if (Math.floor(s) % towerStep === 0) {
      for (const side of [-1, 1]) {
        for (const row of [0, 1]) {
          if (row === 1 && r() < 0.35) continue;
          const f = L.sample(s + side * 7 + row * 11);
          const lat =
            side * (f.halfWidth + L.BARRIER_OFFSET + (sec.kind === 'market' ? 15 : 11) + 7 + row * 20 + r() * 4);
          const x = f.x + f.rx * lat,
            z = f.z + f.rz * lat;
          const g = groundAt(x, z);
          const sc = (row ? 1.15 : 0.85) + r() * 0.35;
          if (!footprintOnGround(x, z, 7 * sc) || !clearOfRoad(x, z, 9 + row * 2)) continue;
          out.push({
            name: 'coral-tower',
            x,
            y: g.y,
            z,
            yaw: facing(f.s, side),
            scale: sc,
            variant: v++,
            row: row as 0 | 1,
          });
        }
      }
    }
    // Lanterns: boulevard + plaza, every LANTERN_STEP m both sides, just behind the barrier
    if (
      (sec.kind === 'boulevard' || sec.kind === 'plaza' || sec.kind === 'plaza-turn' || sec.kind === 'gardens') &&
      Math.floor(s) % LANTERN_STEP === 0
    ) {
      for (const side of [-1, 1]) {
        const f = L.sample(s);
        const lat = side * (f.halfWidth + L.BARRIER_OFFSET + 2.2);
        const x = f.x + f.rx * lat,
          z = f.z + f.rz * lat;
        if (!clearOfRoad(x, z, 1.5)) continue;
        out.push({ name: 'pearl-lantern', x, y: f.y - 0.3, z, yaw: facing(s, side), scale: LANTERN_SCALE, variant: 0 });
      }
    }
    // Market stalls: roughly a third as many as the first pass (every 26 m, ~30% skipped)
    if (sec.kind === 'market' && Math.floor(s) % STALL_STEP === 0) {
      for (const side of [-1, 1]) {
        if (r() < 0.3) continue;
        const f = L.sample(s);
        const lat = side * (f.halfWidth + L.BARRIER_OFFSET + 5.5);
        const x = f.x + f.rx * lat,
          z = f.z + f.rz * lat;
        if (!clearOfRoad(x, z, 3) || !footprintOnGround(x, z, 3)) continue;
        out.push({ name: 'market-stall', x, y: groundAt(x, z).y, z, yaw: facing(s, side), scale: 1, variant: v++ });
      }
    }
    if (sec.kind === 'market' && Math.floor(s) % (STALL_STEP * 2) === STALL_STEP / 2) {
      const side = Math.floor(s / (STALL_STEP * 2)) % 2 ? 1 : -1;
      const f = L.sample(s);
      const lat = side * (f.halfWidth + L.BARRIER_OFFSET + 3.4);
      const x = f.x + f.rx * lat,
        z = f.z + f.rz * lat;
      if (clearOfRoad(x, z, 2) && footprintOnGround(x, z, 2))
        out.push({ name: 'shell-cart', x, y: groundAt(x, z).y, z, yaw: facing(s, side), scale: 1, variant: v++ });
    }
  }
  const pavilions: Placement[] = [];
  for (const [id, off] of [
    ['pearl-plaza', 0.62],
    ['tidal-gardens', 0.5],
  ] as const) {
    const sec = L.SECTIONS.find((x) => x.id === id)!;
    const s = sec.s0 + (sec.s1 - sec.s0) * off;
    const f = L.sample(s);
    for (const side of [1, -1]) {
      const lat = side * (f.halfWidth + L.BARRIER_OFFSET + PAVILION_SETBACK);
      const x = f.x + f.rx * lat,
        z = f.z + f.rz * lat;
      const g = groundAt(x, z);
      if (!footprintOnGround(x, z, 5) || !clearOfRoad(x, z, PAVILION_SETBACK - 4)) continue;
      pavilions.push({ name: 'pearl-pavilion', x, y: g.y, z, yaw: facing(s, side), scale: 1, variant: 0 });
      break;
    }
  }
  // Rotunda plaza: nothing tall stands between the road and the statue (towers, stalls, carts) so it is visible from the track.
  const clearPlaza = (p: Placement) =>
    p.name !== 'city-gate' && p.name !== 'mermaid-statue' && p.name !== 'pearl-lantern' && inStatuePlaza(p.x, p.z);
  // make room: drop anything (except the hero props) that would overlap a pavilion
  const roomy = out.filter(
    (p) =>
      !clearPlaza(p) &&
      (p.name === 'city-gate' ||
        p.name === 'mermaid-statue' ||
        !pavilions.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < (p.name === 'coral-tower' ? 16 : 5))),
  );
  out.length = 0;
  out.push(...roomy, ...pavilions);
  {
    const towers = out.filter((p) => p.name === 'coral-tower');
    const order = towers.map((_, i) => i);
    const rs = rng(31337);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rs() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((ti, k) => {
      towers[ti].model = k < Math.ceil(order.length / 2) ? 'asset' : 'procedural';
    });
  }
  // The billboards' clearings (billboards.ts): no buildings beside or behind one, no stalls or carts in front of it,
  // and no lanterns where a site asks for that.
  // Filtered last, after the model split, so every other building keeps the look it had.
  const DRESSING: readonly PropName[] = ['market-stall', 'shell-cart', 'pearl-pavilion'];
  const cleared = out.filter(
    (p) =>
      !(p.name === 'coral-tower'
        ? inBillboardClearing(p.x, p.z, 'tower')
        : p.name === 'pearl-lantern'
          ? inBillboardClearing(p.x, p.z, 'lantern')
          : DRESSING.includes(p.name) && inBillboardClearing(p.x, p.z, 'verge')),
  );
  // Performance thinning: drop TOWERS_THINNED back-row towers, evenly spaced through the back row so no
  // district goes bare. Done after the model split so every remaining tower keeps the art it had.
  const back = cleared.filter((p) => p.name === 'coral-tower' && p.row === 1);
  const thin = new Set<Placement>();
  const n = Math.min(TOWERS_THINNED, back.length);
  for (let i = 0; i < n; i++) thin.add(back[Math.floor(((i + 0.5) * back.length) / n)]);
  // Market stalls: every other one removed for performance, counted along each side of the road separately
  // so both sides keep alternating stalls.
  for (const side of [-1, 1]) {
    cleared
      .filter((p) => p.name === 'market-stall' && Math.sign(L.nearest(p.x, p.z).lateral) === side)
      .forEach((p, i) => {
        if (i % 2 === 1) thin.add(p);
      });
  }
  const kept = cleared.filter((p) => !thin.has(p));
  // The towers taken out (billboard clearings, thinning) may not have been half and half: swap the model of the last few of the larger half
  // (one tower today) so the mix stays 50/50.
  {
    const towers = kept.filter((p) => p.name === 'coral-tower');
    const asset = towers.filter((p) => p.model === 'asset').length;
    const more: TowerModel = asset > towers.length - asset ? 'asset' : 'procedural';
    let swaps = Math.floor(Math.abs(2 * asset - towers.length) / 2);
    for (let i = towers.length - 1; i >= 0 && swaps > 0; i--)
      if (towers[i].model === more) {
        towers[i].model = more === 'asset' ? 'procedural' : 'asset';
        swaps--;
      }
  }
  return kept;
}

/** Coral / kelp / anemone dressing spots (for GLB corals and kelp). */
export function planReef(): {
  corals: Array<{ x: number; y: number; z: number; yaw: number; scale: number; kind: number }>;
  kelp: Array<{ x: number; y: number; z: number; h: number }>;
  vents: Array<{ x: number; y: number; z: number }>;
} {
  const r = rng(77);
  const corals: Array<{ x: number; y: number; z: number; yaw: number; scale: number; kind: number }> = [];
  const kelp: Array<{ x: number; y: number; z: number; h: number }> = [];
  const vents: Array<{ x: number; y: number; z: number }> = [];
  for (let s = 0; s < L.LENGTH; s += 11) {
    if (L.inReefTunnel(s)) continue;
    const f = L.sample(s);
    for (const side of [-1, 1]) {
      const lat = side * (f.halfWidth + L.BARRIER_OFFSET + 3 + r() * (L.inCauseway(s) ? 4 : 9));
      const x = f.x + f.rx * lat,
        z = f.z + f.rz * lat;
      const n = L.nearest(x, z);
      if (n.distance - n.halfWidth - L.BARRIER_OFFSET < 2.5) continue;
      const g = groundAt(x, z);
      if (L.inCauseway(s) || inStatuePlaza(x, z, 20)) continue;
      corals.push({
        x,
        y: g.y,
        z,
        yaw: r() * 6.28,
        scale: 0.55 + r() * 0.6,
        kind: [0, 1, 2, 3, 3, 4, 4, 4][Math.floor(r() * 8)],
      });
      if (r() < 0.45) {
        const kx = x + (r() - 0.5) * 6,
          kz = z + (r() - 0.5) * 6;
        if (inStatuePlaza(kx, kz, 20)) continue;
        kelp.push({ x: kx, y: kelpRoot(kx, kz), z: kz, h: 5 + r() * 9 });
      }
    }
  }
  // tall kelp forest on the ramp + gardens + the abyss walls
  for (let i = 0; i < 260; i++) {
    const s = L.cpToS(18.6) + r() * (L.cpToS(21.4) - L.cpToS(18.6));
    const f = L.sample(s);
    const lat = (r() < 0.5 ? -1 : 1) * (f.halfWidth + 6 + r() * 40);
    const x = f.x + f.rx * lat,
      z = f.z + f.rz * lat;
    kelp.push({ x, y: kelpRoot(x, z), z, h: 9 + r() * 16 });
  }
  for (let i = 0; i < 18; i++) {
    const s = r() * L.LENGTH;
    const f = L.sample(s);
    const lat = (r() < 0.5 ? -1 : 1) * (f.halfWidth + 14 + r() * 30);
    const x = f.x + f.rx * lat,
      z = f.z + f.rz * lat;
    vents.push({ x, y: groundAt(x, z).y, z });
  }
  // nothing growing in a billboard's clearing (filtered here, after the seeded plan, so the rest of the reef is unchanged)
  const open = (c: { x: number; z: number }) => !inBillboardClearing(c.x, c.z, 'verge');
  return { corals: corals.filter(open), kelp: kelp.filter(open), vents };
}

const tmpM = new THREE.Matrix4(),
  tmpQ = new THREE.Quaternion(),
  tmpE = new THREE.Euler();

export function buildCity(
  m: Materials,
  plan: Placement[],
  overrides: Map<PropName, THREE.Object3D>,
): { group: THREE.Group; chunks: Chunk[]; tris: number } {
  const batch = new CellBatcher(150),
    always = new CellBatcher(150);
  const glbGroup = new THREE.Group();
  const cache = new Map<string, ReturnType<typeof standIn>>();
  // GLB overrides are drawn instanced, bucketed by spatial cell so each cell
  // is one draw per GLB mesh and still distance-culls. Towers are a fixed
  // procedural art when the GLB is absent.
  const glbBuckets = new Map<string, { name: PropName; cx: number; cz: number; mats: THREE.Matrix4[] }>();
  const glbChunks: Chunk[] = [];
  const CELL = 150;
  for (const p of plan) {
    const o = overrides.get(p.name);
    if (o && !(p.name === 'coral-tower' && p.model === 'procedural')) {
      const cx = Math.floor(p.x / CELL),
        cz = Math.floor(p.z / CELL),
        k = p.name + '@' + cx + ',' + cz;
      let b = glbBuckets.get(k);
      if (!b) glbBuckets.set(k, (b = { name: p.name, cx: (cx + 0.5) * CELL, cz: (cz + 0.5) * CELL, mats: [] }));
      b.mats.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(p.x, p.y, p.z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw, 0)),
          new THREE.Vector3(p.scale, p.scale, p.scale),
        ),
      );
      continue;
    }
    const key =
      p.name + ':' + (p.name === 'coral-tower' ? p.variant % 12 : p.name === 'market-stall' ? p.variant % 4 : 0);
    let parts = cache.get(key);
    if (!parts) cache.set(key, (parts = standIn(p.name, m, p.variant)));
    tmpM.compose(
      new THREE.Vector3(p.x, p.y, p.z),
      tmpQ.setFromEuler(tmpE.set(0, p.yaw, 0)),
      new THREE.Vector3(p.scale, p.scale, p.scale),
    );
    const nearOnly = p.name === 'pearl-lantern' || p.name === 'market-stall';
    for (const part of parts) (nearOnly ? batch : always).add(part.geo.clone().applyMatrix4(tmpM), part.mat, p.x, p.z);
  }
  for (const b of glbBuckets.values()) {
    const src = overrides.get(b.name)!;
    src.updateMatrixWorld(true);
    const cellGroup = new THREE.Group();
    cellGroup.name = 'glb-' + b.name;
    src.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, b.mats.length);
      const local = mesh.matrixWorld;
      b.mats.forEach((mm, i) => inst.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(mm, local)));
      inst.computeBoundingSphere();
      cellGroup.add(inst);
    });
    glbGroup.add(cellGroup);
    glbChunks.push({ obj: cellGroup, cx: b.cx, cz: b.cz, r: CELL * 0.75 + 20 });
  }
  const a = batch.build('city-near', 'near'),
    c = always.build('city-props');
  const group = new THREE.Group();
  group.name = 'city';
  group.add(a.group, c.group, glbGroup);
  return { group, chunks: [...a.chunks, ...c.chunks, ...glbChunks], tris: a.tris + c.tris };
}

/** Minimum clearance (m) between any skyline tower footprint and the road edge/barrier. */
export const SKYLINE_ROAD_CLEARANCE = 70;
export type SkylineSpot = { x: number; z: number; h: number; w: number; y: number };

/**
 * Deterministic skyline plan: towers ring the circuit but are pushed radially
 * outward until they are well clear of the road (the old ring clipped the
 * Cathedral Reef portal and parked a huge blue column across the way in).
 */
export function planSkyline(): SkylineSpot[] {
  const r = rng(404);
  const n = 90;
  const out: SkylineSpot[] = [];
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + r() * 0.05;
    let R = 520 + r() * 160;
    const h = 40 + r() * 70,
      w = 8 + r() * 10;
    let x = 0,
      z = 0;
    for (let k = 0; k < 40; k++) {
      x = -60 + Math.cos(ang) * R * 1.05;
      z = 220 + Math.sin(ang) * R * 0.85;
      const nr = L.nearest(x, z);
      if (nr.distance - nr.halfWidth - L.BARRIER_OFFSET - w >= SKYLINE_ROAD_CLEARANCE) break;
      R += 15;
    }
    // over the open trench there is nothing to stand on: leave that stretch of the ring empty
    if (!footprintOnGround(x, z, w)) continue;
    out.push({ x, z, h, w, y: groundAt(x, z).y - 4 });
  }
  return out;
}

/** Distant skyline silhouettes: instanced, fog-heavy towers ringing the circuit. */
export function buildSkyline(m: Materials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'skyline';
  const tower = latheMod(
    [
      [1, 0],
      [1, 0.75],
      [0.8, 0.8],
      [0.75, 0.92],
      [0.4, 0.96],
      [0.05, 1.0],
    ],
    10,
    (a) => 1 + 0.08 * Math.abs(Math.sin(a * 3)),
  );
  const spire = latheMod(
    [
      [0.6, 0],
      [0.4, 0.5],
      [0.08, 1.0],
    ],
    8,
  );
  const spots = planSkyline();
  const n = spots.length;
  const a = new THREE.InstancedMesh(tint(tower, 0xffffff), m.glossV, n);
  const b = new THREE.InstancedMesh(tint(spire, 0xffffff), m.pearlV, n);
  const hues = [0x9c7ad8, 0x6fb6d9, 0xd98fa8, 0x7fc9c4, 0xb0a0f0];
  for (let i = 0; i < n; i++) {
    const { x, z, h, w, y } = spots[i];
    tmpM.compose(new THREE.Vector3(x, y, z), tmpQ.identity(), new THREE.Vector3(w, h, w));
    a.setMatrixAt(i, tmpM);
    a.setColorAt(i, new THREE.Color(hues[i % hues.length]));
    tmpM.compose(new THREE.Vector3(x, y + h * 0.97, z), tmpQ.identity(), new THREE.Vector3(w * 0.5, h * 0.35, w * 0.5));
    b.setMatrixAt(i, tmpM);
    b.setColorAt(i, new THREE.Color(PALETTE.pearl));
  }
  a.frustumCulled = b.frustumCulled = false;
  g.add(a, b);
  return g;
}

export type FillerSpot = { x: number; z: number; y: number; w: number; h: number; c: number };
/** Deterministic filler-district plan: every block rests on solid ground (never over the trench). */
export function planFiller(): FillerSpot[] {
  const r = rng(808);
  const spots: FillerSpot[] = [];
  const hues = [PALETTE.coral, PALETTE.peach, 0xffd1a8, 0xa9e6e0, 0xc9b4ff, 0xffa3c2, 0x8fd8ff];
  for (let i = 0; i < 1600 && spots.length < 260; i++) {
    const x = -560 + r() * 1000,
      z = -150 + r() * 840;
    const n = L.nearest(x, z);
    const edge = n.distance - n.halfWidth;
    if (edge < 45 || edge > 200) continue;
    const gi = groundAt(x, z);
    const w = 7 + r() * 7,
      h = 8 + r() * 22 * (1 - Math.min(1, (edge - 45) / 300)),
      c = hues[Math.floor(r() * hues.length)];
    if (!footprintOnGround(x, z, w * 0.75)) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 16)) continue;
    spots.push({ x, z, y: gi.y, w, h, c });
  }
  return spots;
}

/**
 * Filler districts: one InstancedMesh of simple domed/stepped blocks that fills
 * the infield and outer city with colour (cheap: ~150 tris each, 1–2 draws).
 */
export function buildFiller(m: Materials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'filler-district';
  const r = rng(809);
  // Turned here with the same seeded sequence as before, then the ones standing in a billboard's clearing are left out,
  // so every other block keeps its place and turn.
  const spots = planFiller()
    .map((s) => ({ ...s, turn: r() * 3 }))
    .filter((s) => !inBillboardClearing(s.x, s.z, 'tower'));
  const fp = roundedRect(1, 1, 0.18, 2);
  const body = footprintSweep(
    fp,
    [
      [0, 0],
      [0, 1],
    ],
    0.25,
    0.2,
  );
  const cornice = footprintSweep(
    fp,
    [
      [0, 1],
      [0.06, 1.01],
      [0.06, 1.05],
      [0, 1.06],
    ],
    1,
    1,
    0.9,
  );
  const dome = latheMod(
    [
      [0.5, 0],
      [0.48, 0.15],
      [0.35, 0.35],
      [0.05, 0.5],
    ],
    10,
  ).translate(0, 1.06, 0);
  const a = new THREE.InstancedMesh(tint(body, 0xffffff), m.facade, spots.length);
  const b = new THREE.InstancedMesh(
    mergeGeo([tint(cornice, PALETTE.cream), tint(dome, 0xfff4fb)])!,
    m.pearlV,
    spots.length,
  );
  spots.forEach((s, i) => {
    tmpM.compose(
      new THREE.Vector3(s.x, s.y, s.z),
      tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.turn),
      new THREE.Vector3(s.w, s.h, s.w),
    );
    a.setMatrixAt(i, tmpM);
    a.setColorAt(i, new THREE.Color(s.c));
    // keep cornice/dome proportions: scale y by w for the dome part only
    tmpM.compose(
      new THREE.Vector3(s.x, s.y + s.h - s.w * 1.06 + s.w * 1.0 - s.w * 1.0, s.z),
      tmpQ,
      new THREE.Vector3(s.w, s.w, s.w),
    );
    tmpM.setPosition(s.x, s.y + s.h - s.w, s.z);
    b.setMatrixAt(i, tmpM);
  });
  a.computeBoundingSphere();
  b.computeBoundingSphere();
  g.add(a, b);
  return g;
}
