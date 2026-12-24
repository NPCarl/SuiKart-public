// solid green glass into it) is cut away so only the steel base and cap remain; the glass, liquid,
// side pipes and the floating alien are built in code (src/tracks/fiftyfun/landmarks.ts).
// Batch 2 (Nov 21): textures are named by slot first, so the colour map keeps the listed size and the
// metal/roughness and normal maps are cut to the 4th value (they are hard to see and half the file).
// The item pickup frame (used on every track) is built here too, into public/items/.
// The aliens (pumplian-1..3.glb) are not built here: their textures need re-packing first, see
// scripts/pumplian-rebake.py and
// Output: public/area-fifty-fun/props/<name>.glb. Requires @gltf-transform/cli (npm i -g @gltf-transform/cli).
// Usage: node scripts/optimize-fiftyfun-props.mjs <rawDir> [path/to/gltf-transform]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = process.argv[2];
if (!raw) {
  console.error('usage: node scripts/optimize-fiftyfun-props.mjs <rawDir> [gltf-transform]');
  process.exit(1);
}
const G = process.argv[3] ?? 'gltf-transform';
const out = path.join(root, 'public/area-fifty-fun/props');
mkdirSync(out, { recursive: true });
const t0 = path.join(tmpdir(), 'ff-shape.glb'),
  t1 = path.join(tmpdir(), 'ff-resize.glb'),
  t2 = path.join(tmpdir(), 'ff-weld.glb');
// [texture px, fraction of triangles kept, max simplify error, metal/roughness + normal map px (default: same)]
export const PROPS = {
  'fifty-fun-gate': [1536, 0.8, 0.003],
  'sport-model-saucer': [1024, 0.7, 0.003],
  'gift-shop': [1536, 0.85, 0.003],
  'test-hover-saucer': [1024, 0.8, 0.003],
  mothership: [1024, 0.85, 0.004],
  'specimen-tank': [1024, 1, 0],
  'toxic-drum': [512, 0.6, 0.004],
  'tipped-forklift': [1024, 0.8, 0.003],
  tumbleweed: [512, 0.75, 0.006],
  'fake-crash-saucer': [1024, 0.85, 0.004],
  'plush-alien': [512, 0.12, 0.05],
  'motel-block': [1024, 0.35, 0.012, 512], // instanced, ~8 copies
  'googie-diner': [1024, 0.6, 0.01, 512],
  'gas-station': [1024, 0.6, 0.01, 512],
  'motel-sign': [1024, 0.8, 0.005, 512],
  'water-tower': [1024, 0.8, 0.006, 512], // thin legs and bracing: trim gently
  'retro-car': [1024, 0.3, 0.012, 512], // instanced, ~10 copies, recoloured in code
  'workbench-set': [512, 0.45, 0.012, 512], // instanced per hangar
  'locker-bank': [512, 0.4, 0.012, 256], // instanced per hangar, ~6 copies each
  'control-console': [512, 0.45, 0.012, 512],
  'wall-pipes': [512, 0.55, 0.012, 512], // every 36 m down the S-4 Corridor
  'item-pickup': [256, 1, 0, 256], // every track: public/items/
};
/** Props written somewhere other than public/area-fifty-fun/props. */
const OUT_DIR = { 'item-pickup': 'public/items' };
const ALIASES = { mothership: ['mother-ship'] };

/** Name each texture by its slot ('base', 'orm', 'nrm', 'emit'), so `resize --pattern` can size them apart. */
async function nameTextures(src, dst) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  for (const m of doc.getRoot().listMaterials()) {
    m.getBaseColorTexture()?.setName('base');
    m.getMetallicRoughnessTexture()?.setName('orm');
    m.getNormalTexture()?.setName('nrm');
    m.getEmissiveTexture()?.setName('emit');
    m.getOcclusionTexture()?.setName('orm');
  }
  await io.write(dst, doc);
}

/** Keep only the tank's base (y < Y0) and cap (y > Y1): the glass band between is replaced in code. */
export const TANK_BAND = { y0: 1.95, y1: 6.1 };
async function cutTank(src, dst) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const P = prim.getAttribute('POSITION'),
    Ix = prim.getIndices(),
    I = Ix.getArray();
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0],
    keep = [];
  for (let i = 0; i < I.length; i += 3) {
    P.getElement(I[i], a);
    P.getElement(I[i + 1], b);
    P.getElement(I[i + 2], c);
    const y = (a[1] + b[1] + c[1]) / 3;
    if (y <= TANK_BAND.y0 || y >= TANK_BAND.y1) keep.push(I[i], I[i + 1], I[i + 2]);
  }
  Ix.setArray(new I.constructor(keep));
  await doc.transform(prune());
  await io.write(dst, doc);
}

/**
 * The gift shop's doorway is a recess: its back (behind z = SHOP_CUT.z) is solid. Cut a hole through the back of
 * the doorway so karts drive straight in; the shop's interior is built in code behind it.
 */
export const SHOP_CUT = { halfX: 3.0, maxY: 5.0, z: 0.5 };
async function cutShop(src, dst) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const P = prim.getAttribute('POSITION'),
    Ix = prim.getIndices(),
    I = Ix.getArray();
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0],
    keep = [];
  for (let i = 0; i < I.length; i += 3) {
    P.getElement(I[i], a);
    P.getElement(I[i + 1], b);
    P.getElement(I[i + 2], c);
    const x = (a[0] + b[0] + c[0]) / 3,
      y = (a[1] + b[1] + c[1]) / 3,
      z = (a[2] + b[2] + c[2]) / 3;
    if (!(Math.abs(x) < SHOP_CUT.halfX && y < SHOP_CUT.maxY && z < SHOP_CUT.z)) keep.push(I[i], I[i + 1], I[i + 2]);
  }
  Ix.setArray(new I.constructor(keep));
  await doc.transform(prune());
  await io.write(dst, doc);
}

const t3 = path.join(tmpdir(), 'ff-named.glb');
for (const [n, [px, ratio, err, aux]] of Object.entries(PROPS)) {
  const src = [n, ...(ALIASES[n] ?? [])].map((k) => path.join(raw, k + '.glb')).find(existsSync);
  if (!src) {
    console.log('skip (no source)', n);
    continue;
  }
  let cur = src;
  if (n === 'specimen-tank') {
    await cutTank(src, t0);
    cur = t0;
  }
  if (n === 'gift-shop') {
    await cutShop(src, t0);
    cur = t0;
  }
  if (aux) {
    await nameTextures(cur, t3);
    cur = t3;
  }
  execFileSync(G, ['resize', cur, t1, '--width', String(px), '--height', String(px)]);
  if (aux && aux < px)
    for (const pat of ['orm', 'nrm'])
      execFileSync(G, ['resize', t1, t1, '--width', String(aux), '--height', String(aux), '--pattern', pat]);
  cur = t1;
  if (ratio < 1) {
    execFileSync(G, ['weld', t1, t2]);
    execFileSync(G, ['simplify', t2, t1, '--ratio', String(ratio), '--error', String(err)]);
  }
  const dir = OUT_DIR[n] ? path.join(root, OUT_DIR[n]) : out;
  mkdirSync(dir, { recursive: true });
  execFileSync(G, ['webp', cur, path.join(dir, n + '.glb'), '--quality', '82']);
  console.log('optimized', n);
}
