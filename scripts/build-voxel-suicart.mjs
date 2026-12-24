// smooth extruded shapes, so they stay sharp at any distance. The white squares in the checkered strips are sunk a
//
// Look: each visible cube face is one quad with a small tile texture (a soft bevel groove round the edge, plus a
// matching normal map), multiplied by the cube's vertex colour. Neighbouring cubes read as separate toy bricks with
// two triangles a face and no per-colour textures.
//
// centred on the origin), ready for scripts/rig-new-kart.mjs suicart (which reads its hub numbers from WHEELS below).
// Usage: node scripts/build-voxel-suicart.mjs [out=art-source/karts/suicart-voxel-body.glb]
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import * as THREE from 'three';
import sharp from 'sharp';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const OUT = process.argv[2] ?? join(root, 'art-source/karts/suicart-voxel-body.glb');

// ---------------------------------------------------------------- grid
// i: along the kart, 0 = nose .. 29 = tail. j: half-width column, 0 = beside the centre line .. 6 = outer edge
// (mirrored, so the kart is 14 cubes wide). k: height, 0 = the chassis floor.
const V = 0.032,
  LEN = 30,
  HALF = 7,
  TALL = 10;
const X0 = (-LEN * V) / 2,
  Y0 = (-TALL * V) / 2;

const C = {
  // sRGB colours of the concept
  blue: '#3592f2',
  white: '#f2f5f9',
  navy: '#0b1f3a',
  black: '#0e0f12',
  seat: '#142a5c',
  engine: '#5b6068',
  head: '#9aa0a8',
  pipe: '#c4c9d0',
  soot: '#22252b',
  wheel: '#2a2d33',
  stub: '#7b8089',
};
const grid = new Map(); // "i,j,k" -> colour key (half; mirrored when meshing)
const key = (i, j, k) => i + ',' + j + ',' + k;
function fill(i0, i1, j0, j1, k0, k1, col) {
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++)
      for (let k = k0; k <= k1; k++) grid.set(key(i, j, k), typeof col === 'function' ? col(i, j, k) : col);
}
const clear = (i0, i1, j0, j1, k0, k1) => {
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) grid.delete(key(i, j, k));
};
// 'check' cubes are resolved when mirroring, so the pattern alternates across the centre line as well.

// Front wing: a navy plate with solid white end plates.
fill(0, 2, 0, 5, 0, 0, 'navy');
fill(0, 2, 6, 6, 0, 1, 'white');
// Nose, stepping up towards the cockpit, a white stripe down the middle of each step's top.
const noseTop = (i) => (i <= 1 ? 1 : i <= 3 ? 2 : i <= 6 ? 3 : 4);
const noseW = (i) => (i <= 3 ? 2 : 3);
for (let i = 0; i <= 9; i++) {
  const top = noseTop(i),
    w = noseW(i);
  fill(i, i, 0, w, 1, top, (ii, j, k) => (k === top && j === 0 ? 'white' : 'blue'));
  if (i >= 3) fill(i, i, 0, w, 0, 0, 'navy');
}
// Front axle beam, under the nose out to where the stub leaves the body.
fill(4, 6, 0, 5, 0, 0, 'navy');
fill(4, 6, 4, 5, 1, 1, 'navy'); // hub carriers the stubs come out of
// Chassis floor under the cockpit, pods and engine.
fill(9, 25, 0, 6, 0, 0, 'navy');
// Side pods: navy, blue, a white stripe, then a top row of checkers.
fill(9, 25, 4, 6, 1, 1, 'blue');
fill(9, 25, 4, 6, 2, 2, 'white');
fill(9, 25, 4, 6, 3, 3, 'check');
fill(13, 19, 6, 6, 1, 2, 'blue');
// Cockpit: navy floor, blue rim, the dash behind the nose.
fill(10, 19, 0, 3, 1, 1, 'navy');
fill(10, 19, 3, 3, 2, 3, 'blue');
fill(10, 10, 0, 2, 2, 4, (i, j, k) => (k === 4 && j === 0 ? 'white' : 'blue'));
// Seat: base, tall back, side bolsters.
fill(14, 17, 0, 1, 2, 2, 'seat');
fill(17, 18, 0, 1, 3, 6, 'seat');
fill(15, 18, 2, 2, 2, 4, 'seat');
// Steering column and a square wheel (hollow in the middle).
fill(11, 12, 0, 0, 2, 3, 'wheel');
fill(12, 12, 0, 1, 4, 6, 'wheel');
clear(12, 12, 0, 0, 5, 5);
// Engine behind the seat: block, lighter cylinder heads, two exhausts pointing back.
fill(19, 25, 0, 2, 1, 4, 'engine');
fill(20, 23, 0, 1, 5, 5, 'head');
fill(24, 27, 1, 1, 4, 4, 'pipe');
fill(28, 28, 1, 1, 4, 4, 'soot');
// Tail: navy diffuser and the rear axle beam.
fill(26, 28, 0, 4, 0, 0, 'navy');
fill(26, 27, 0, 2, 1, 1, 'navy'); // under the exhausts
fill(22, 24, 0, 6, 0, 0, 'navy');
// Rear wing: navy struts, a checkered plate, blue end plates.
fill(27, 27, 3, 3, 1, 7, 'navy');
fill(25, 29, 0, 5, 8, 8, 'check');
fill(25, 29, 6, 6, 7, 9, 'blue');

// ---------------------------------------------------------------- wheels (read by rig-new-kart.mjs)
// The SuiCart's own wheel design is kept (scripts/rebuild-kart-wheels.mjs, DESIGNS.suicart): narrow fronts beside
// the nose just behind the front wing, fat rears outboard of the side pods. Ground sits a cube's height under the floor.
const GROUND = Y0 - 0.03;
export const WHEELS = {
  front: { x: X0 + 5.5 * V, y: +(GROUND + 0.068).toFixed(4), z: 0.27, R: 0.068, hw: 0.04 },
  rear: { x: X0 + 23.5 * V, y: +(GROUND + 0.075).toFixed(4), z: 0.3, R: 0.075, hw: 0.054 },
};

// ---------------------------------------------------------------- mesh
const lin = (hex) => new THREE.Color(hex).toArray(); // THREE.Color stores linear values (ColorManagement on)
const COL = Object.fromEntries(Object.entries(C).map(([n, h]) => [n, lin(h)]));
// Mirrored grid on integer cells: x = i, y = k, z = m, where m = HALF + j on the right (+Z) and HALF - 1 - j on the
// left. A cell's box runs from (cell * V + origin) to ((cell + 1) * V + origin) on each axis.
const ORIGIN = [X0, Y0, -HALF * V];
const full = new Map(); // "i,k,m" -> colour
const recessed = new Set();
const cell = (i, k, m) => i + ',' + k + ',' + m;
for (const [kk, c] of grid) {
  const [i, j, k] = kk.split(',').map(Number);
  for (const [m, colIndex] of [
    [HALF + j, j],
    [HALF - 1 - j, -(j + 1)],
  ]) {
    // Checker column index: j on the right, -(j+1) on the left, so neighbours across the centre differ too.
    let col = c;
    if (c === 'check') col = (((i + colIndex) % 2) + 2) % 2 ? 'black' : 'white';
    full.set(cell(i, k, m), col);
    if (c === 'check' && col === 'white') recessed.add(cell(i, k, m));
  }
}
const at = (p) => full.get(cell(p[0], p[1], p[2]));
// A cube's box. Recessed cubes pull every open face in by half a cube, except the bottom (they keep their footing,
// so a one-cube-thick wing still has a floor), which leaves the white squares sunk between the black ones.
const RECESS = Number(process.env.RECESS ?? 0.2) * V;
function boxOf(p) {
  const lo = [0, 1, 2].map((a) => ORIGIN[a] + p[a] * V),
    hi = lo.map((v) => v + V);
  if (recessed.has(cell(...p)))
    for (let a = 0; a < 3; a++)
      for (const sg of [-1, 1]) {
        if (a === 1 && sg < 0) continue;
        const q = [...p];
        q[a] += sg;
        if (at(q)) continue;
        if (sg > 0) hi[a] -= RECESS;
        else lo[a] += RECESS;
      }
  return { lo, hi };
}
const pos = [],
  nrm = [],
  uv = [],
  col = [],
  idx = [];
function quad(
  corners,
  n,
  c,
  uvs = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
) {
  // Counter-clockwise seen from outside: flip the order if the corners wind the other way.
  const [a, b1, c2] = corners,
    e1 = [0, 1, 2].map((i) => b1[i] - a[i]),
    e2 = [0, 1, 2].map((i) => c2[i] - a[i]);
  const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) {
    corners = [corners[0], corners[3], corners[2], corners[1]];
    uvs = [uvs[0], uvs[3], uvs[2], uvs[1]];
  }
  const b = pos.length / 3;
  for (const p of corners) {
    pos.push(...p);
    nrm.push(...n);
    col.push(...c);
  }
  for (const t of uvs) uv.push(...t);
  idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
}
// Rectangle R minus rectangle Q (both [u0, u1, v0, v1]): up to four pieces.
function minus(R, Q) {
  const q = [Math.max(R[0], Q[0]), Math.min(R[1], Q[1]), Math.max(R[2], Q[2]), Math.min(R[3], Q[3])];
  if (q[0] >= q[1] - 1e-9 || q[2] >= q[3] - 1e-9) return [R];
  return [
    [R[0], R[1], R[2], q[2]],
    [R[0], R[1], q[3], R[3]],
    [R[0], q[0], q[2], q[3]],
    [q[1], R[1], q[2], q[3]],
  ].filter((r) => r[1] - r[0] > 1e-9 && r[3] - r[2] > 1e-9);
}
// Every cube face, minus whatever part of it the neighbouring cube covers. Plain cubes map the bevel tile to the
// whole cube face (a piece left open beside a recessed square keeps its own share of the tile); a recessed square
// maps the whole tile to its own smaller face, so it reads as a block of its own.
for (const [kk, c] of full) {
  const p = kk.split(',').map(Number),
    B = boxOf(p),
    sunk = recessed.has(kk);
  for (let a = 0; a < 3; a++)
    for (const sg of [-1, 1]) {
      const [u, v] = [0, 1, 2].filter((x) => x !== a);
      const R = [B.lo[u], B.hi[u], B.lo[v], B.hi[v]];
      const q = [...p];
      q[a] += sg;
      let pieces = [R];
      if (at(q)) {
        const N = boxOf(q),
          plane = sg > 0 ? B.hi[a] : B.lo[a],
          touch = sg > 0 ? N.lo[a] : N.hi[a];
        if (Math.abs(plane - touch) < 1e-9) pieces = minus(R, [N.lo[u], N.hi[u], N.lo[v], N.hi[v]]);
      }
      const n = [0, 0, 0];
      n[a] = sg;
      const plane = sg > 0 ? B.hi[a] : B.lo[a];
      const cu = ORIGIN[u] + p[u] * V,
        cv = ORIGIN[v] + p[v] * V;
      for (const r of pieces) {
        const P = (uu, vv) => {
          const o = [0, 0, 0];
          o[a] = plane;
          o[u] = uu;
          o[v] = vv;
          return o;
        };
        const T2 = sunk
          ? (uu, vv) => [(uu - R[0]) / (R[1] - R[0]), (vv - R[2]) / (R[3] - R[2])]
          : (uu, vv) => [(uu - cu) / V, (vv - cv) / V];
        const corners = [
          [r[0], r[2]],
          [r[1], r[2]],
          [r[1], r[3]],
          [r[0], r[3]],
        ];
        quad(
          corners.map(([x, y]) => P(x, y)),
          n,
          COL[c],
          corners.map(([x, y]) => T2(x, y)),
        );
      }
    }
}
// Axle stubs: plain square bars from the body out to the hub (the rebuilt wheel's brake plate hides the end).
function box(x0, x1, y0, y1, z0, z1, c) {
  const P = (a, b, e) => [a ? x1 : x0, b ? y1 : y0, e ? z1 : z0];
  quad([P(0, 0, 1), P(0, 0, 0), P(0, 1, 0), P(0, 1, 1)], [-1, 0, 0], c);
  quad([P(1, 0, 0), P(1, 0, 1), P(1, 1, 1), P(1, 1, 0)], [1, 0, 0], c);
  quad([P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)], [0, -1, 0], c);
  quad([P(0, 1, 1), P(1, 1, 1), P(1, 1, 0), P(0, 1, 0)], [0, 1, 0], c);
  quad([P(1, 0, 0), P(0, 0, 0), P(0, 1, 0), P(1, 1, 0)], [0, 0, -1], c);
  quad([P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)], [0, 0, 1], c);
}
for (const [w, inner] of [
  [WHEELS.front, 5.5 * V],
  [WHEELS.rear, 6.5 * V],
])
  for (const side of [-1, 1]) {
    const h = 0.011,
      z0 = inner,
      z1 = w.z + 0.006;
    box(w.x - h, w.x + h, w.y - h, w.y + h, side > 0 ? z0 : -z1, side > 0 ? z1 : -z0, COL.stub);
  }

// ---------------------------------------------------------------- tile textures (bevel groove + normal map)
const T = 64,
  BEV = 5; // px; the groove is BEV px wide on each edge
const albedo = Buffer.alloc(T * T * 3),
  normal = Buffer.alloc(T * T * 3);
for (let y = 0; y < T; y++)
  for (let x = 0; x < T; x++) {
    const dx = Math.min(x + 0.5, T - x - 0.5),
      dy = Math.min(y + 0.5, T - y - 0.5),
      d = Math.min(dx, dy);
    const t = Math.min(1, d / BEV); // 0 at the edge .. 1 inside
    const shade = 0.74 + 0.26 * Math.sqrt(t);
    const o = (y * T + x) * 3;
    albedo[o] = albedo[o + 1] = albedo[o + 2] = Math.round(255 * shade);
    // Tilt the normal outwards across the groove, towards the nearest edge.
    let nx = 0,
      ny = 0;
    if (t < 1) {
      const slope = 0.85 * (1 - t);
      if (dx < dy) nx = x < T / 2 ? -slope : slope;
      else ny = y < T / 2 ? slope : -slope;
    }
    const l = Math.hypot(nx, ny, 1);
    normal[o] = Math.round(((nx / l) * 0.5 + 0.5) * 255);
    normal[o + 1] = Math.round(((ny / l) * 0.5 + 0.5) * 255);
    normal[o + 2] = Math.round(((1 / l) * 0.5 + 0.5) * 255);
  }
const png = (buf) =>
  sharp(buf, { raw: { width: T, height: T, channels: 3 } })
    .png({ compressionLevel: 9 })
    .toBuffer();

// ---------------------------------------------------------------- Sui logo badges
// A droplet: round base rising to a point, white, slightly proud of the surface. Smooth curves, so no pixels.
function droplet(size) {
  const r = size * 0.32,
    cy = -size * 0.18,
    apex = size * 0.5;
  const sh = new THREE.Shape();
  const a = Math.asin(r / (apex - cy)); // tangent point angle from vertical
  const t0 = Math.PI / 2 - a; // tangent angle on the circle
  sh.moveTo(0, apex);
  sh.lineTo(r * Math.cos(t0), cy + r * Math.sin(t0));
  sh.absarc(0, cy, r, t0, Math.PI - t0, true);
  sh.lineTo(0, apex);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: 0.004,
    bevelEnabled: true,
    bevelThickness: 0.0015,
    bevelSize: 0.0015,
    bevelSegments: 2,
    curveSegments: 20,
  });
  return g;
}
// sharp at any size. Falls back to the plain droplet if the traced file is missing.
const LOGO = (() => {
  try {
    return JSON.parse(readFileSync(join(root, 'art-source/karts/sui-logo.json'), 'utf8'));
  } catch {
    return null;
  }
})();
function logo(size) {
  const [outline, ...holes] = LOGO.loops.map((l) => l.map(([x, y]) => new THREE.Vector2(x * size, y * size)));
  const sh = new THREE.Shape(outline);
  for (const h of holes) sh.holes.push(new THREE.Path(h));
  return new THREE.ExtrudeGeometry(sh, {
    depth: 0.003,
    bevelEnabled: true,
    bevelThickness: 0.0008,
    bevelSize: 0.0006,
    bevelSegments: 1,
  });
}
const badge = (size) => (LOGO ? logo(size) : droplet(size));
const badges = [];
for (const side of [-1, 1]) {
  // the blue panels on the side pods, point up
  const g = badge(0.084);
  if (side < 0) g.rotateY(Math.PI);
  g.translate(X0 + 16.5 * V, Y0 + 3 * V - 0.004 - 0.042, side * (HALF * V + 0.0018));
  badges.push(g);
}
for (const side of [-1, 1]) {
  // outer faces of the rear wing end plates, point up
  const g = badge(0.084);
  if (side < 0) g.rotateY(Math.PI);
  g.translate(X0 + 27.5 * V, Y0 + 8.5 * V, side * (HALF * V + 0.0018));
  badges.push(g);
}

// ---------------------------------------------------------------- write
const doc = new Document(),
  buf = doc.createBuffer();
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
const albedoTex = doc
  .createTexture('suicart voxel bevel')
  .setImage(await png(albedo))
  .setMimeType('image/png');
const normalTex = doc
  .createTexture('suicart voxel bevel normal')
  .setImage(await png(normal))
  .setMimeType('image/png');
const voxMat = doc
  .createMaterial('SuiCart voxel')
  .setBaseColorTexture(albedoTex)
  .setNormalTexture(normalTex)
  .setRoughnessFactor(0.55)
  .setMetallicFactor(0);
const badgeMat = doc
  .createMaterial('SuiCart logo badge')
  .setBaseColorFactor([1, 1, 1, 1])
  .setRoughnessFactor(0.3)
  .setMetallicFactor(0)
  .setEmissiveFactor([0.12, 0.14, 0.16]);
const mesh = doc.createMesh('suicart_body');
mesh.addPrimitive(
  doc
    .createPrimitive()
    .setMaterial(voxMat)
    .setAttribute('POSITION', acc('VEC3', new Float32Array(pos)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(nrm)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uv)))
    .setAttribute('COLOR_0', acc('VEC3', new Float32Array(col)))
    .setIndices(acc('SCALAR', pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx))),
);
{
  const p = [],
    n = [];
  for (const g of badges) {
    g.computeVertexNormals();
    p.push(...g.attributes.position.array);
    n.push(...g.attributes.normal.array);
  }
  const ix = Array.from({ length: p.length / 3 }, (_, i) => i);
  mesh.addPrimitive(
    doc
      .createPrimitive()
      .setMaterial(badgeMat)
      .setAttribute('POSITION', acc('VEC3', new Float32Array(p)))
      .setAttribute('NORMAL', acc('VEC3', new Float32Array(n)))
      .setIndices(acc('SCALAR', ix.length > 65535 ? new Uint32Array(ix) : new Uint16Array(ix))),
  );
}
const scene = doc.createScene('SuiCart');
scene.addChild(doc.createNode('').setMesh(mesh));
doc.getRoot().setDefaultScene(scene);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const isMain = import.meta.url === new URL(process.argv[1], 'file://').href;
if (isMain) {
  await io.write(OUT, doc);
  const vox = full.size,
    tris = idx.length / 3;
  console.log(`SuiCart voxel body -> ${OUT}: ${vox} cubes, ${tris} body triangles, wheels`, JSON.stringify(WHEELS));
}
