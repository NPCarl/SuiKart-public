// Downpour Drift: checks the city that src/tracks/downpour/skyline.ts builds round the track layout.
//   node --experimental-strip-types scripts/test-downpour-city.mjs [--verbose]
//  - nothing it builds (walls, ledges, canopies, signs) reaches a road, its barriers or the High Road deck;
//  - the plan is the same on every run, uses every building shape, and stays inside its triangle budget;
//  - the numbers the shaders share with the builder (storey heights, bay widths) agree.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import * as L from '../shared/sim/tracks/downpourDriftLayout.ts';
import { planLots, buildSkyline, STYLES, PODIUM, GF, BAY, lobbyAt } from '../src/tracks/downpour/skyline.ts';

const verbose = process.argv.includes('--verbose');
const MAIN = L.MAIN_RIBBON,
  DECK = L.DECK_RIBBON;
const MAX_TRIANGLES = 40000,
  CLEAR = 0.5;
const SHAPES = ['slab', 'podium', 'setback', 'lplan', 'twin', 'round', 'octagon', 'wedge', 'taper', 'annex', 'lowrise'];

// Lots: the same every time, and (with no landmark keep-out, the widest plan there can be) plenty of them.
const lots = planLots(
  () => 0,
  () => false,
);
assert.deepEqual(
  planLots(
    () => 0,
    () => false,
  ),
  lots,
  'the lot plan is seeded',
);
assert.ok(lots.length > 600, 'the city keeps its blocks: ' + lots.length);

const mat = new THREE.MeshBasicMaterial();
const city = buildSkyline(lots, mat, mat);
assert.deepEqual(buildSkyline(lots, mat, mat).stats, city.stats, 'the buildings are seeded');
for (const s of SHAPES) assert.ok(city.stats[s] > 0, 'no building of shape ' + s);
const triangles = city.stats.towerTriangles + city.stats.streetTriangles;
assert.ok(triangles <= MAX_TRIANGLES, `the city is ${triangles} triangles (budget ${MAX_TRIANGLES})`);
assert.equal(city.group.children.length, 2, 'the city is two meshes: two draw calls');

// Every vertex is a finite point clear of the roads. Vertices repeat up the height of a wall, so test each spot once.
const spots = new Map();
let vertices = 0;
for (const mesh of city.group.children) {
  const g = mesh.geometry,
    p = g.getAttribute('position'),
    n = g.getAttribute('normal'),
    idx = g.getIndex();
  vertices += p.count;
  assert.ok(idx && idx.count % 3 === 0, 'indexed triangles');
  for (let i = 0; i < idx.count; i++) assert.ok(idx.getX(i) < p.count, 'index in range');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), 'finite vertex');
    assert.ok(y >= -1e-6 && y < 400, 'vertex height ' + y);
    const nl = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
    assert.ok(nl > 0.9 && nl < 1.1, 'unit normal, got ' + nl);
    const key = Math.round(x * 20) + ',' + Math.round(z * 20);
    if (!spots.has(key)) spots.set(key, [x, z]);
  }
}
let closest = 1e9;
for (const [x, z] of spots.values()) {
  const m = MAIN.nearest(x, z),
    edge = m.distance - (L.mainHalfWidth(m.u) + L.RAIL_OFFSET);
  assert.ok(edge >= CLEAR, `city geometry ${edge.toFixed(2)} m from the road barrier at u=${m.u.toFixed(0)}`);
  closest = Math.min(closest, edge);
  const d = DECK.nearest(x, z);
  if (d.u >= L.DECK_START_U - 2 && d.u <= L.MERGE_END_U + 2)
    assert.ok(
      d.distance - L.HALF_DECK >= CLEAR,
      `city geometry ${(d.distance - L.HALF_DECK).toFixed(2)} m from the High Road at u=${d.u.toFixed(0)}`,
    );
}

// The lights sit on what was built.
for (const l of city.lights) assert.ok(Number.isFinite(l.x + l.y + l.z) && l.y > GF, 'light above the street');
assert.ok(
  city.lights.some((l) => l.kind === 'aircraft') && city.lights.some((l) => l.kind === 'sign'),
  'aircraft lights and signs',
);

// The lobby is a whole bay inside its wall.
for (const len of [6, 9, 16, 22.5, 34]) {
  const u = lobbyAt(len);
  if (len < BAY + 1.6) assert.equal(u, null, 'no bay fits a ' + len + ' m wall');
  else assert.ok(u - BAY / 2 >= 0.8 - 1e-9 && u + BAY / 2 <= len - 0.8 + 1e-9, 'lobby bay inside a ' + len + ' m wall');
}

// The shaders repeat the builder's numbers: keep them in step.
const glsl = readFileSync(new URL('../src/tracks/downpour/materials.ts', import.meta.url), 'utf8');
const num = (name) => Number(new RegExp('const float ' + name + '=([0-9.]+);').exec(glsl)?.[1]);
assert.equal(num('GF'), GF, 'GF in the shaders');
assert.equal(num('BAY'), BAY, 'BAY in the shaders');
const table = glsl.slice(glsl.indexOf('void styleOf('), glsl.indexOf('void main()', glsl.indexOf('void styleOf(')));
const cells = [...table.matchAll(/cs=vec2\(([0-9.]+),([0-9.]+)\)/g)].map((m) => ({
  cw: Number(m[1]),
  fh: Number(m[2]),
}));
assert.deepEqual(
  cells,
  STYLES.map((s) => ({ cw: s.cw, fh: s.fh })),
  'facade style table in the tower shader',
);
assert.ok(
  glsl.includes(`if(pod){cs=vec2(${PODIUM.cw.toFixed(1)},${PODIUM.fh.toFixed(1)})`),
  'podium grid in the tower shader',
);

if (verbose) console.log(city.stats);
console.log(
  `Downpour Drift city PASS: ${lots.length} blocks in ${SHAPES.length} shapes, ${triangles} triangles (${vertices} vertices), nearest point ${closest.toFixed(1)} m outside the barriers`,
);
