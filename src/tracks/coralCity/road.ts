import * as THREE from 'three';
import * as L from './layout.ts';
import { sweep, ringSweep, mergeAll, tint, placed, latheMod, type P2 } from './geometry.ts';
import { underwater, PALETTE, U, type Materials, type Textures } from './materials.ts';
import { groundAt } from './terrain.ts';

/**
 * Road surface, curbs, markings, barriers, causeway decks, tunnels.
 * All shapes are swept profiles along the layout centreline; nothing here
 * defines collision (the layout's wall polylines do).
 */

const CHUNK = 160; // metres of road per culling chunk

export type Chunked = { group: THREE.Group; chunks: Array<{ obj: THREE.Object3D; cx: number; cz: number; r: number }> };

function chunkRanges(s0: number, s1: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let a = s0; a < s1 - 1e-6; a += CHUNK) out.push([a, Math.min(s1, a + CHUNK)]);
  return out;
}

/** Split a looping track into contiguous [s0,s1] spans where pred(s) holds. */
export function spansWhere(pred: (s: number) => boolean, step = 2): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let s = 0; s <= L.LENGTH; s += step) {
    const ok = s < L.LENGTH && pred(s);
    if (ok && start < 0) start = s;
    if (!ok && start >= 0) {
      out.push([start, s]);
      start = -1;
    }
  }
  // merge wrap-around span
  if (out.length > 1 && out[0][0] === 0 && Math.abs(out[out.length - 1][1] - L.LENGTH) < step + 1e-6) {
    const last = out.pop()!;
    out[0] = [last[0], out[0][1] + L.LENGTH];
  }
  return out;
}

function boundsOf(s0: number, s1: number) {
  let minx = Infinity,
    maxx = -Infinity,
    minz = Infinity,
    maxz = -Infinity;
  for (let s = s0; s <= s1; s += 10) {
    const p = L.sample(s);
    minx = Math.min(minx, p.x);
    maxx = Math.max(maxx, p.x);
    minz = Math.min(minz, p.z);
    maxz = Math.max(maxz, p.z);
  }
  const cx = (minx + maxx) / 2,
    cz = (minz + maxz) / 2;
  return { cx, cz, r: Math.hypot(maxx - minx, maxz - minz) / 2 + 40 };
}

export function buildRoad(t: Textures, m: Materials): Chunked {
  const group = new THREE.Group();
  group.name = 'coral-road';
  const chunks: Chunked['chunks'] = [];

  // ---- materials (shared) ----
  const pav = t.paving;
  const roadMat = underwater(
    new THREE.MeshPhysicalMaterial({
      map: pav.map,
      normalMap: pav.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      color: 0xffffff,
      roughness: 0.78,
      clearcoat: 0.08,
      clearcoatRoughness: 0.6,
      vertexColors: true,
    }),
    { caustics: 0.85, key: 'road' },
  );
  const walkMat = underwater(
    new THREE.MeshPhysicalMaterial({
      map: pav.map,
      normalMap: pav.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      color: 0xffffff,
      roughness: 0.8,
      clearcoat: 0.05,
      vertexColors: true,
    }),
    { caustics: 0.9, key: 'walk' },
  );
  const curbMat = underwater(
    new THREE.MeshPhysicalMaterial({
      map: t.curb,
      roughness: 0.35,
      clearcoat: 0.8,
      clearcoatRoughness: 0.2,
    }),
    { caustics: 0.8, key: 'curb' },
  );
  const lineMat = underwater(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    { caustics: 0, key: 'lines' },
  );
  const edgeGlowMat = underwater(
    new THREE.MeshBasicMaterial({
      color: 0x9ff8ff,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    {
      caustics: 0,
      key: 'edgeglow',
      noShade: true,
      fragmentColor: `diffuseColor.rgb *= 1.15 + 0.25 * sin(uTime * 2.0 - vCW.x * 0.05 - vCW.z * 0.05);`,
    },
  );

  // vertex colour: tint road per section (plazas pearl, market warm, causeway cool)
  const roadTint = (s: number): [number, number, number] => {
    const sec = L.sectionAt(s);
    const c = new THREE.Color(
      sec.kind === 'plaza' || sec.kind === 'plaza-turn'
        ? 0xf2dcd6
        : sec.kind === 'market'
          ? 0xf0c9a2
          : sec.kind === 'causeway' || sec.kind === 'glass-tube'
            ? 0x9cc4e0
            : sec.kind === 'reef-tunnel'
              ? 0xb8a7c8
              : 0xd8e8e0,
    );
    return [c.r, c.g, c.b];
  };

  const SAMPLE = 2;
  // shared barrier detail meshes
  const baluster = latheMod(
    [
      [0.11, 0],
      [0.13, 0.06],
      [0.08, 0.16],
      [0.07, 0.3],
      [0.15, 0.48],
      [0.07, 0.66],
      [0.09, 0.72],
      [0.12, 0.76],
    ],
    6,
  );
  const post = latheMod(
    [
      [0.06, 0],
      [0.05, 0.95],
      [0.08, 1.0],
    ],
    6,
  );
  const finial = tint(new THREE.SphereGeometry(0.14, 8, 6), 0xfff4fb);
  const elevated = (s: number) => L.inCauseway(s);
  const inReef = (s: number) => L.inReefTunnel(s);

  for (const [a, b] of chunkRanges(0, L.LENGTH)) {
    const chunk = new THREE.Group();
    const geo: Record<string, THREE.BufferGeometry[]> = {
      road: [],
      walk: [],
      curb: [],
      line: [],
      glow: [],
      stone: [],
      brass: [],
      glass: [],
      glowV: [],
      pearl: [],
    };

    // Road surface: flat across, u = lateral/4, v = s/4
    {
      const n = Math.ceil((b - a) / SAMPLE);
      const cols = 9;
      const pos: number[] = [],
        uv: number[] = [],
        nor: number[] = [],
        col: number[] = [],
        idx: number[] = [];
      for (let i = 0; i <= n; i++) {
        const s = a + ((b - a) * i) / n;
        const f = L.sample(s);
        const hw = f.halfWidth;
        const c = roadTint(s);
        for (let j = 0; j <= cols; j++) {
          const lat = -hw + (2 * hw * j) / cols;
          pos.push(f.x + f.rx * lat, f.y, f.z + f.rz * lat);
          nor.push(0, 1, 0);
          uv.push(lat / 4 + 0.5, s / 4);
          // slight darkening toward edges (contact AO under curbs)
          const e = 1 - Math.abs(lat) / hw;
          const ao = 0.7 + 0.3 * Math.min(1, e * 6);
          // tyre-worn racing line: slightly darker, warmer band
          const rl = L.racingLineAt(s).lateral;
          const wear = 1 - 0.14 * Math.exp(-((lat - rl) ** 2) / 10);
          col.push(c[0] * ao * wear, c[1] * ao * wear, c[2] * ao * wear * 0.97);
        }
      }
      for (let i = 0; i < n; i++)
        for (let j = 0; j < cols; j++) {
          const k = i * (cols + 1) + j;
          idx.push(k, k + cols + 1, k + 1, k + 1, k + cols + 1, k + cols + 2);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      geo.road.push(g);
    }

    for (const side of [-1, 1] as const) {
      // Curb: rounded rumble kerb from road edge outwards (1.3 m), stripes every 2 m
      const curbProfile: P2[] = [
        [0, 0.0],
        [0.15, 0.1],
        [0.45, 0.17],
        [0.85, 0.17],
        [1.15, 0.1],
        [1.3, 0.02],
      ];
      const cg = sweep({
        s0: a,
        s1: b,
        step: 1,
        profile: curbProfile,
        side,
        anchor: (s) => side * L.halfWidthAt(s),
        uScale: 1.3,
        vScale: 4,
        crease: 1.2,
      });
      geo.curb.push(cg);

      // Gutter / run-off between curb and barrier (inlaid darker stone)
      const gut = sweep({
        s0: a,
        s1: b,
        step: 2,
        profile: [
          [1.3, 0.02],
          [L.BARRIER_OFFSET + 0.05, 0.02],
        ],
        side,
        anchor: (s) => side * L.halfWidthAt(s),
        uScale: 4,
        vScale: 4,
        color: () => {
          const c = new THREE.Color(0xb46a6a);
          return [c.r, c.g, c.b];
        },
      });
      geo.walk.push(gut);

      // Glowing edge line (inside road edge)
      geo.glow.push(
        sweep({
          s0: a,
          s1: b,
          step: 2,
          profile: [
            [0.55, 0.012],
            [0.85, 0.012],
          ],
          side,
          anchor: (s) => side * (L.halfWidthAt(s) - 1.35),
        }),
      );

      // Lane dashes at ±1/3 width
      for (let d = Math.ceil(a / 9) * 9; d < b; d += 9) {
        const dEnd = Math.min(b, d + 4.5);
        geo.line.push(
          sweep({
            s0: d,
            s1: dEnd,
            step: 1.5,
            profile: [
              [-0.16, 0.012],
              [0.16, 0.012],
            ],
            side: 0,
            anchor: (s) => (side * L.halfWidthAt(s)) / 3,
            color: () => [0.95, 0.98, 1],
          }),
        );
      }
    }

    // ---- barriers ----
    // City sections: carved coral-stone parapet with brass rail + low glass panel.
    // Causeway: slim deck-edge + tall glass parapet. Tunnels: wall is the tunnel.
    // Per-district barrier styles:
    //  pearl-plaza  : coral balustrade (plinth, turned balusters, scalloped coping)
    //  market/gardens: brass railings on coral-stone kerb with pearl finials
    //  causeway     : glass parapet (low pearl kerb + tall glass + brass cap)
    type BKind = 'balustrade' | 'brass' | 'glass';
    const bkind = (s: number): BKind | null => {
      if (inReef(s)) return null;
      if (elevated(s)) return 'glass';
      const d = L.sectionAt(s).district;
      return d === 'pearl-plaza' ? 'balustrade' : 'brass';
    };
    for (const kind of ['balustrade', 'brass', 'glass'] as const) {
      for (const [sa, sb] of spansWhere((s) => s >= a && s <= b && bkind(s) === kind, 1)) {
        for (const side of [-1, 1] as const) {
          const anchor = (s: number) => side * (L.halfWidthAt(s) + L.BARRIER_OFFSET);
          const at = (s: number, out: number, up: number) => {
            const f = L.sample(s),
              lat = side * (L.halfWidthAt(s) + L.BARRIER_OFFSET + out);
            return [f.x + f.rx * lat, f.y + up, f.z + f.rz * lat, f.heading] as const;
          };
          if (kind === 'balustrade') {
            const plinth: P2[] = [
              [-0.05, -0.3],
              [0, 0.0],
              [0, 0.35],
              [0.06, 0.42],
              [0.84, 0.42],
              [0.9, 0.35],
              [0.9, -0.3],
            ];
            geo.stone.push(
              sweep({
                s0: sa,
                s1: sb,
                step: 1,
                profile: plinth,
                side,
                anchor,
                uScale: 2,
                vScale: 2,
                crease: 0.9,
                color: (_s, _x, y) => {
                  const c = new THREE.Color(PALETTE.coralDeep).multiplyScalar(y < 0.05 ? 0.6 : 0.85);
                  return [c.r, c.g, c.b];
                },
              }),
            );
            const coping: P2[] = [
              [0.0, 1.18],
              [-0.08, 1.24],
              [-0.08, 1.34],
              [0.02, 1.4],
              [0.88, 1.4],
              [0.98, 1.34],
              [0.98, 1.24],
              [0.9, 1.18],
            ];
            geo.stone.push(
              sweep({
                s0: sa,
                s1: sb,
                step: 1,
                profile: coping,
                side,
                anchor,
                crease: 0.9,
                color: () => {
                  const c = new THREE.Color(PALETTE.cream);
                  return [c.r, c.g, c.b];
                },
              }),
            );
            for (let s = Math.ceil(sa / 0.9) * 0.9; s < sb; s += 0.9) {
              const [x, y, z] = at(s, 0.45, 0.42);
              geo.stone.push(placed(tint(baluster, Math.floor(s / 0.9) % 6 === 0 ? PALETTE.coral : 0xffe2d6), x, y, z));
            }
          } else if (kind === 'brass') {
            const kerb: P2[] = [
              [-0.05, -0.3],
              [0, 0.0],
              [0, 0.5],
              [0.1, 0.6],
              [0.7, 0.6],
              [0.8, 0.5],
              [0.8, -0.3],
            ];
            geo.stone.push(
              sweep({
                s0: sa,
                s1: sb,
                step: 1,
                profile: kerb,
                side,
                anchor,
                uScale: 2,
                vScale: 2,
                crease: 0.9,
                color: (_s, _x, y) => {
                  const c = new THREE.Color(0x8a5a6a).multiplyScalar(y < 0.05 ? 0.7 : 1);
                  return [c.r, c.g, c.b];
                },
              }),
            );
            for (const [cy, r0] of [
              [1.45, 0.08],
              [1.0, 0.05],
            ] as const) {
              const tube: P2[] = Array.from({ length: 9 }, (_, i) => {
                const t = -(i / 8) * Math.PI * 2;
                return [0.4 + Math.cos(t) * r0, cy + Math.sin(t) * r0] as P2;
              });
              geo.brass.push(
                sweep({ s0: sa, s1: sb, step: 2, profile: tube, closedProfile: false, side, anchor, crease: 2 }),
              );
            }
            for (let s = Math.ceil(sa / 4) * 4; s < sb; s += 4) {
              const [x, y, z] = at(s, 0.4, 0.6);
              geo.brass.push(placed(post, x, y, z));
              geo.pearl.push(placed(finial, x, y + 1.0, z));
            }
          } else {
            const kerb: P2[] = [
              [0, 0.0],
              [0, 0.42],
              [0.06, 0.5],
              [0.42, 0.5],
              [0.5, 0.42],
              [0.5, -0.1],
            ];
            geo.stone.push(
              sweep({
                s0: sa,
                s1: sb,
                step: 1,
                profile: kerb,
                side,
                anchor,
                uScale: 2,
                vScale: 2,
                crease: 0.9,
                color: () => {
                  const c = new THREE.Color(PALETTE.pearl);
                  return [c.r, c.g, c.b];
                },
              }),
            );
            geo.glowV.push(
              sweep({
                s0: sa,
                s1: sb,
                step: 2,
                profile: [
                  [-0.01, 0.18],
                  [-0.01, 0.32],
                ],
                side,
                anchor,
                color: () => [0.45, 1.0, 1.0],
              }),
            );
            geo.glass.push(
              sweep({
                s0: sa,
                s1: sb,
                step: 2,
                profile: [
                  [0.25, 0.5],
                  [0.25, 2.2],
                ],
                side,
                anchor,
              }),
            );
            const r = 0.12,
              cx = 0.25,
              cy = 2.25,
              segs = 8;
            const tube: P2[] = Array.from({ length: segs + 1 }, (_, i) => {
              const t = -(i / segs) * Math.PI * 2;
              return [cx + Math.cos(t) * r, cy + Math.sin(t) * r] as P2;
            });
            geo.brass.push(sweep({ s0: sa, s1: sb, step: 2, profile: tube, side, anchor, crease: 2 }));
          }
        }
      }
    }

    // ---- causeway deck underside ----
    for (const [sa, sb] of spansWhere((s) => s >= a && s <= b && elevated(s), 1)) {
      const deck = (s: number) => L.halfWidthAt(s) + L.BARRIER_OFFSET + 0.6;
      // fascia + soffit with a central keel (centred profile, anchor 0, side 0 uses signed x)
      const prof = (s: number): P2[] => {
        const w = deck(s);
        return [
          [w, 0.05],
          [w, -0.9],
          [w - 0.4, -1.3],
          [w * 0.55, -1.6],
          [w * 0.25, -2.9],
          [0, -3.3],
          [-w * 0.25, -2.9],
          [-w * 0.55, -1.6],
          [-w + 0.4, -1.3],
          [-w, -0.9],
          [-w, 0.05],
        ];
      };
      const w0 = deck(sa);
      const g = sweep({
        s0: sa,
        s1: sb,
        step: 2,
        profile: prof(sa),
        side: 0,
        crease: 0.7,
        uScale: 3,
        vScale: 3,
        color: (_s, _x, y) => {
          const c = new THREE.Color(PALETTE.pearl).lerp(new THREE.Color(0x7fb4d8), Math.min(1, -y / 3.3));
          return [c.r, c.g, c.b];
        },
      });
      void w0;
      geo.stone.push(g);
      // brass fascia band + glow line under deck lip
      for (const side of [-1, 1] as const) {
        geo.brass.push(
          sweep({
            s0: sa,
            s1: sb,
            step: 2,
            profile: [
              [0, -0.15],
              [0.08, -0.25],
              [0.08, -0.55],
              [0, -0.65],
            ],
            side,
            anchor: (s) => side * deck(s),
            crease: 1,
          }),
        );
        geo.glowV.push(
          sweep({
            s0: sa,
            s1: sb,
            step: 2,
            profile: [
              [0.02, -0.98],
              [-0.35, -1.36],
            ],
            side,
            anchor: (s) => side * deck(s),
            color: () => [0.35, 0.95, 1],
          }),
        );
      }
    }

    // ---- merge ----
    const add = (list: THREE.BufferGeometry[], mat: THREE.Material, name: string, order = 0) => {
      const merged = mergeAll(list);
      if (!merged) return;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = name;
      mesh.renderOrder = order;
      mesh.matrixAutoUpdate = false;
      chunk.add(mesh);
    };
    add(geo.road, roadMat, 'road');
    add(geo.walk, walkMat, 'gutter');
    add(geo.curb, curbMat, 'curb');
    add(geo.line, lineMat, 'lanes', 1);
    add(geo.glow, edgeGlowMat, 'edge-glow', 1);
    add(geo.stone, m.stoneV, 'barrier-stone');
    add(geo.brass, m.brass, 'barrier-brass');
    add(geo.glowV, m.glowV, 'glow-strips');
    add(geo.pearl, m.pearlV, 'barrier-finials');
    add(geo.glass, m.glass, 'barrier-glass', 5);
    const bb = boundsOf(a, b);
    chunks.push({ obj: chunk, ...bb });
    group.add(chunk);
  }

  // Causeway pillars (instanced): fluted pearl columns with brass collars & glowing rings
  group.add(buildPillars(m));
  return { group, chunks };
}

function buildPillars(m: Materials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'causeway-pillars';
  const { s0, s1 } = L.CAUSEWAY_RANGE;
  const spots: Array<{ x: number; y: number; z: number; h: number; yaw: number }> = [];
  for (let s = s0 + 18; s < s1 - 10; s += 34) {
    const f = L.sample(s);
    const ground = groundAt(f.x, f.z).y;
    const h = f.y - 2.9 - ground;
    if (h < 4) continue;
    spots.push({ x: f.x, y: ground, z: f.z, h, yaw: f.heading });
  }
  // unit pillar: height 1 (scaled in y), with flared capital & base kept in separate meshes
  const shaft = latheMod(
    [
      [2.2, 0],
      [2.0, 0.02],
      [1.6, 0.06],
      [1.5, 0.94],
      [1.9, 0.98],
      [2.6, 1.0],
    ],
    16,
    (a) => 1 + 0.05 * Math.cos(a * 10),
  );
  const collar = new THREE.TorusGeometry(1.75, 0.25, 6, 18).rotateX(Math.PI / 2);
  const ring = new THREE.TorusGeometry(1.62, 0.12, 4, 18).rotateX(Math.PI / 2);
  const mShaft = new THREE.InstancedMesh(tint(shaft, PALETTE.pearl), m.pearlV, spots.length);
  const collarCount = spots.length * 3;
  const mCollar = new THREE.InstancedMesh(collar, m.brass, collarCount);
  const mRing = new THREE.InstancedMesh(tint(ring, new THREE.Color(0.4, 1, 1)), m.glowV, collarCount);
  const mat4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler();
  spots.forEach((p, i) => {
    q.setFromEuler(e.set(0, p.yaw, 0));
    mat4.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, p.h, 1));
    mShaft.setMatrixAt(i, mat4);
    for (let k = 0; k < 3; k++) {
      const y = p.y + p.h * (k === 0 ? 0.08 : k === 1 ? 0.55 : 0.9);
      mat4.compose(new THREE.Vector3(p.x, y, p.z), q, new THREE.Vector3(1, 1, 1));
      mCollar.setMatrixAt(i * 3 + k, mat4);
      mat4.compose(new THREE.Vector3(p.x, y + 0.5, p.z), q, new THREE.Vector3(1, 1, 1));
      mRing.setMatrixAt(i * 3 + k, mat4);
    }
  });
  for (const im of [mShaft, mCollar, mRing]) {
    im.computeBoundingSphere();
    g.add(im);
  }
  return g;
}

// ---------------------------------------------------------------------------
// Tunnels
// ---------------------------------------------------------------------------

function noise3(x: number, y: number, z: number) {
  return (
    Math.sin(x * 0.37 + Math.sin(z * 0.21) * 2) * Math.cos(z * 0.29 + y * 0.4) * 0.5 +
    Math.sin(y * 0.8 + x * 0.13) * 0.25 +
    Math.sin(x * 1.3 + z * 1.1 + y) * 0.12
  );
}

/** Arched shell profile (counter-clockwise inner surface, centred). */
function archProfile(halfW: number, height: number, pointed: number, segs: number): P2[] {
  const pts: P2[] = [];
  // walls start below road at the barrier line, rise vertical, then (pointed) arch
  pts.push([halfW, -0.4]);
  pts.push([halfW, height * 0.38]);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const a = t * Math.PI;
    let x = Math.cos(a) * halfW;
    let y = height * 0.38 + Math.sin(a) * (height * 0.62);
    // gothic point: pinch toward centre near the apex
    y += pointed * (1 - Math.abs(x) / halfW) ** 2 * height * 0.12;
    pts.push([x, y]);
  }
  pts.push([-halfW, -0.4]);
  return pts;
}

export function buildTunnels(t: Textures, m: Materials): Chunked {
  const group = new THREE.Group();
  group.name = 'tunnels';
  const chunks: Chunked['chunks'] = [];

  // ---------------- Cathedral Reef nave (rock / coral tunnel) ----------------
  {
    const { s0, s1 } = L.REEF_TUNNEL_RANGE;
    const reefMat = underwater(
      new THREE.MeshStandardMaterial({
        map: t.wall.map,
        normalMap: t.wall.normalMap,
        roughnessMap: t.wall.roughnessMap,
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.9,
        side: THREE.DoubleSide,
      }),
      {
        caustics: 0.4,
        key: 'reef',
        fragmentColor: `
        float pol = texture2D(uCausticTex, vCW.xz * 0.09 + vec2(vCW.y * 0.11, 0.0)).r;
        float spots = smoothstep(0.55, 0.9, pol);
        float pulse = 0.7 + 0.3 * sin(uTime * 1.3 + vCW.x * 0.2 + vCW.z * 0.15);
        totalEmissiveRadiance += mix(vec3(1.0, 0.35, 0.75), vec3(0.3, 0.95, 1.0), step(0.5, fract(vCW.y * 0.13))) * spots * pulse * 0.9;
        totalEmissiveRadiance += diffuseColor.rgb * 0.18;`,
      },
    );
    const inner = (s: number) => L.halfWidthAt(s) + L.BARRIER_OFFSET + 0.3;
    const H = L.TUNNEL_CLEARANCE.reef + 3;
    const unit = archProfile(1, 1, 1, 26);
    const ringFn = (s: number): P2[] => {
      const f = L.sample(s);
      const hw = inner(s);
      return unit.map(([ux, uy]) => {
        let X = ux * hw,
          Y = uy < 0 ? uy : uy * H;
        const n = noise3(f.x * 0.11 + ux * 3, Y * 0.22, f.z * 0.11);
        const bulge = (0.35 + 0.65 * Math.min(1, Math.max(0, Y / H))) * 2.2 * n;
        const nx = ux,
          ny = Math.max(0, uy - 0.38) * 1.3,
          nl = Math.hypot(nx, ny) || 1;
        X += (nx / nl) * Math.max(-0.35, bulge);
        Y += (ny / nl) * Math.max(-0.35, bulge);
        if (Math.abs(X) < hw - 0.2 && Y > 0.5) Y = Math.max(Y, L.TUNNEL_CLEARANCE.reef);
        return [X, Y] as P2;
      });
    };
    const g = ringSweep(
      s0 - 1,
      s1 + 1,
      1.5,
      ringFn,
      (s, _k, _lat, up) => {
        const f = L.sample(s);
        const n = noise3(f.x * 0.3, up * 0.5, f.z * 0.3);
        const c = new THREE.Color(0xff9ab8).lerp(
          new THREE.Color(0x8a78d8),
          Math.min(1, Math.max(0, up / H)) * 0.75 + n * 0.2,
        );
        return [c.r, c.g, c.b];
      },
      6,
    );
    const shell = new THREE.Mesh(g, reefMat);
    shell.name = 'reef-nave-shell';
    const chunk = new THREE.Group();
    chunk.add(shell);

    // Gothic ribs every 14 m: pointed coral-pink ribs with brass inlay
    const ribProfile = archProfile(1, 1, 1, 18).slice(1, -1);
    const ribGeos: THREE.BufferGeometry[] = [],
      ribBrass: THREE.BufferGeometry[] = [],
      ribGlow: THREE.BufferGeometry[] = [];
    for (let s = s0 + 6; s < s1 - 3; s += 14) {
      const f = L.sample(s);
      const hw = inner(s) - 0.4;
      const curvePts = ribProfile.map(([x, y]) => {
        const X = x * hw,
          Y = y * (H - 0.8);
        return new THREE.Vector3(f.x + f.rx * X, f.y + Math.max(Y, -0.3), f.z + f.rz * X);
      });
      const curve = new THREE.CatmullRomCurve3(curvePts);
      ribGeos.push(tint(new THREE.TubeGeometry(curve, 48, 0.75, 8, false), PALETTE.coral));
      // brass inlay offset inward
      const inPts = ribProfile.map(([x, y]) => {
        const X = x * (hw - 0.6),
          Y = y * (H - 1.5);
        return new THREE.Vector3(f.x + f.rx * X, f.y + Math.max(Y, 0.2), f.z + f.rz * X);
      });
      ribBrass.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(inPts), 48, 0.18, 6, false));
      // glowing anemone lamps at the springing points
      for (const side of [-1, 1]) {
        const X = side * (hw - 0.9);
        const lamp = new THREE.SphereGeometry(0.5, 12, 8);
        ribGlow.push(
          tint(placed(lamp, f.x + f.rx * X, f.y + H * 0.38, f.z + f.rz * X), new THREE.Color(1.0, 0.75, 0.95)),
        );
      }
    }
    const ribMesh = new THREE.Mesh(mergeAll(ribGeos)!, m.glossV);
    const brassMesh = new THREE.Mesh(mergeAll(ribBrass)!, m.brass);
    const glowMesh = new THREE.Mesh(mergeAll(ribGlow)!, m.glowV);
    chunk.add(ribMesh, brassMesh, glowMesh);

    // Portal facades at both ends: big carved pointed arch frame with rose window
    for (const [s, dir] of [
      [s0, 1],
      [s1, -1],
    ] as const) {
      chunk.add(portal(s, dir, inner(s), H, m));
    }
    const bb = boundsOf(s0, s1);
    chunks.push({ obj: chunk, ...bb });
    group.add(chunk);
  }

  // ---------------- Glass tube over the causeway ----------------
  {
    const { s0, s1 } = L.GLASS_TUBE_RANGE;
    const rx = (s: number) => L.halfWidthAt(s) + L.BARRIER_OFFSET + 0.4;
    const ry = L.TUNNEL_CLEARANCE.glass + 2.5;
    const segs = 28;
    // ellipse arc from right base (angle 0) over the top to left base (angle π)
    const prof: P2[] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI;
      prof.push([Math.cos(a), Math.sin(a)]);
    }
    const g = ringSweep(s0, s1, 2, (s) => prof.map(([cx, cy]) => [cx * rx(s), 2.2 + cy * (ry - 2.2)] as P2));
    const chunk = new THREE.Group();
    const glassTube = new THREE.Mesh(g, m.glass);
    glassTube.renderOrder = 6;
    glassTube.name = 'glass-tube';
    chunk.add(glassTube);
    // Brass ribs every 8 m + glowing pearl studs at the crown
    const ribs: THREE.BufferGeometry[] = [],
      studs: THREE.BufferGeometry[] = [],
      longis: THREE.BufferGeometry[] = [];
    for (let s = s0; s <= s1 + 0.01; s += 8) {
      const f = L.sample(s);
      const R = rx(s);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI;
        const X = Math.cos(a) * R,
          Y = 2.2 + Math.sin(a) * (ry - 2.2);
        pts.push(new THREE.Vector3(f.x + f.rx * X, f.y + Y, f.z + f.rz * X));
      }
      // down to the parapet top
      pts.unshift(new THREE.Vector3(f.x + f.rx * R, f.y + 0.4, f.z + f.rz * R));
      pts.push(new THREE.Vector3(f.x - f.rx * R, f.y + 0.4, f.z - f.rz * R));
      ribs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.22, 6, false));
      studs.push(
        tint(placed(new THREE.SphereGeometry(0.42, 14, 10), f.x, f.y + ry + 0.1, f.z), new THREE.Color(0.7, 1, 1)),
      );
    }
    // longitudinal brass purlins at 4 angles
    for (const a of [0.35, 0.8, Math.PI - 0.8, Math.PI - 0.35]) {
      const pts: THREE.Vector3[] = [];
      for (let s = s0; s <= s1 + 0.01; s += 4) {
        const f = L.sample(s);
        const R = rx(s);
        const X = Math.cos(a) * R,
          Y = 2.2 + Math.sin(a) * (ry - 2.2);
        pts.push(new THREE.Vector3(f.x + f.rx * X, f.y + Y, f.z + f.rz * X));
      }
      longis.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, 0.1, 5, false));
    }
    chunk.add(new THREE.Mesh(mergeAll([...ribs, ...longis])!, m.brass));
    chunk.add(new THREE.Mesh(mergeAll(studs)!, m.glowV));
    const bb = boundsOf(s0, s1);
    chunks.push({ obj: chunk, ...bb });
    group.add(chunk);
  }
  return { group, chunks };
}

/** Carved portal: pointed arch frame, columns, rose window, coral crest. */
function portal(s: number, dir: 1 | -1, hw: number, H: number, m: Materials): THREE.Group {
  const g = new THREE.Group();
  const f = L.sample(s);
  g.position.set(f.x, f.y, f.z);
  g.rotation.y = f.heading + (dir < 0 ? Math.PI : 0);
  const W = hw + 3.5;
  // Facade slab shaped as a big rounded rectangle with a pointed-arch opening (ExtrudeGeometry with bevel)
  const outer = new THREE.Shape();
  const top = H + 9;
  outer.moveTo(-W - 4, -1);
  outer.lineTo(W + 4, -1);
  outer.lineTo(W + 4, top - 6);
  outer.quadraticCurveTo(W + 4, top, W - 2, top + 2);
  outer.quadraticCurveTo(0, top + 9, -W + 2, top + 2);
  outer.quadraticCurveTo(-W - 4, top, -W - 4, top - 6);
  outer.lineTo(-W - 4, -1);
  const hole = new THREE.Path();
  const ow = hw + 0.1,
    spring = H * 0.38;
  hole.moveTo(-ow, -0.7);
  hole.lineTo(-ow, spring);
  // peak at H (the shell apex) so the opening never rises above the tunnel roof
  hole.quadraticCurveTo(-ow, H - 0.6, 0, H);
  hole.quadraticCurveTo(ow, H - 0.6, ow, spring);
  hole.lineTo(ow, -0.7);
  hole.lineTo(-ow, -0.7);
  outer.holes.push(hole);
  const slab = new THREE.ExtrudeGeometry(outer, {
    depth: 3.2,
    bevelEnabled: true,
    bevelThickness: 0.6,
    bevelSize: 0.6,
    bevelSegments: 3,
    curveSegments: 18,
  });
  slab.translate(0, 0, -1.6);
  const slabMesh = new THREE.Mesh(tint(slab, 0xff8a8a), m.glossV);
  g.add(slabMesh);
  // archivolt: brass-trimmed moulding following the opening
  // use the hole path directly for the moulding
  const holePts = hole
    .getPoints(24)
    .map((p) => new THREE.Vector3(p.x, p.y, 1.75))
    .filter((p) => p.y > -1);
  const mould = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(holePts.slice(0, -1)), 80, 0.55, 8, false);
  g.add(new THREE.Mesh(tint(mould, PALETTE.coralDeep), m.glossV));
  const mould2 = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(holePts.slice(0, -1).map((p) => new THREE.Vector3(p.x * 1.07, p.y * 1.03 + 0.4, 1.9))),
    80,
    0.2,
    6,
    false,
  );
  g.add(new THREE.Mesh(mould2, m.brass));
  // rose window: concentric pearl rings with glowing centre above the arch
  const rose = new THREE.Group();
  rose.position.set(0, H + 5.2, 1.9);
  rose.add(new THREE.Mesh(tint(new THREE.TorusGeometry(2.6, 0.38, 10, 36), PALETTE.pearl), m.pearlV));
  rose.add(new THREE.Mesh(tint(new THREE.CircleGeometry(2.4, 36), new THREE.Color(1.0, 0.6, 0.85)), m.glowV));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const petal = new THREE.Mesh(tint(new THREE.TorusGeometry(0.9, 0.12, 6, 16), PALETTE.gold), m.brass);
    petal.position.set(Math.cos(a) * 1.3, Math.sin(a) * 1.3, 0.1);
    rose.add(petal);
  }
  g.add(rose);
  // flanking twisted coral columns
  for (const side of [-1, 1]) {
    const col = latheMod(
      [
        [1.3, 0],
        [1.1, 0.5],
        [0.9, 1],
        [0.95, H * 0.8],
        [1.5, H * 0.85],
        [1.6, H * 0.9],
      ],
      18,
      (a, t) => 1 + 0.12 * Math.sin(a * 6 + t * 14),
    );
    const cm = new THREE.Mesh(tint(col, PALETTE.peach), m.glossV);
    cm.position.set(side * (ow + 2.1), -0.3, 2.3);
    g.add(cm);
    // The pearl nests half inside the column's cup (it used to hover above the open rim); a disc closes
    // the cup so it never looks hollow from above.
    const seat = new THREE.Mesh(tint(new THREE.CircleGeometry(1.5, 18).rotateX(-Math.PI / 2), PALETTE.peach), m.glossV);
    seat.position.set(side * (ow + 2.1), H * 0.85 - 0.3, 2.3);
    g.add(seat);
    const pearl = new THREE.Mesh(tint(new THREE.SphereGeometry(1.1, 20, 14), PALETTE.pearl), m.pearlV);
    pearl.position.set(side * (ow + 2.1), H * 0.85 - 0.3 + 1.0, 2.3);
    g.add(pearl);
  }
  return g;
}

/** Shade map: R = occlusion, G = (ceilingY + 50) / 100. Drawn top-down. */
export function buildShadeMap(): { texture: THREE.Texture; rect: THREE.Vector4 } {
  let minx = Infinity,
    maxx = -Infinity,
    minz = Infinity,
    maxz = -Infinity;
  for (let s = 0; s < L.LENGTH; s += 5) {
    const p = L.sample(s);
    minx = Math.min(minx, p.x);
    maxx = Math.max(maxx, p.x);
    minz = Math.min(minz, p.z);
    maxz = Math.max(maxz, p.z);
  }
  const pad = 60;
  const rect = new THREE.Vector4(minx - pad, minz - pad, maxx - minx + 2 * pad, maxz - minz + 2 * pad);
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgb(0,0,0)';
  ctx.fillRect(0, 0, size, size);
  const toPx = (x: number, z: number): [number, number] => [
    ((x - rect.x) / rect.z) * size,
    ((z - rect.y) / rect.w) * size,
  ];
  const drawSpan = (s0: number, s1: number, width: number, ceil: (s: number) => number, occ: number) => {
    for (let s = s0; s < s1; s += 2) {
      const a = L.sample(s),
        b = L.sample(Math.min(s1, s + 2));
      const g = Math.round(((ceil(s) + 50) / 100) * 255);
      // fade occlusion at the ends
      const fade = Math.min(1, (s - s0) / 10, (s1 - s) / 10);
      ctx.strokeStyle = `rgb(${Math.round(255 * occ * Math.max(0, fade))},${g},0)`;
      ctx.lineWidth = (width / rect.z) * size;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(...toPx(a.x, a.z));
      ctx.lineTo(...toPx(b.x, b.z));
      ctx.stroke();
    }
  };
  drawSpan(L.REEF_TUNNEL_RANGE.s0, L.REEF_TUNNEL_RANGE.s1, 30, (s) => L.elevationAt(s) + L.TUNNEL_CLEARANCE.reef, 0.85);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  // canvas y axis = +z; sampling uses uv=(x,z) directly with flipY=false
  U.shadeMap.value = tex;
  U.shadeRect.value.copy(rect);
  return { texture: tex, rect };
}
