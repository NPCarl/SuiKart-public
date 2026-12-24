// Generates low-detail kart GLBs (public/models/lod/*.glb) for karts far from
// the camera. Geometry is simplified with meshoptimizer (~30% of triangles,
// node hierarchy kept so wheel_* pivots still exist) and textures are
// downscaled to 256 px so the extra download stays small. Geometry is then quantized and meshopt-compressed
// (scripts/lib/kart-compress.mjs; the race wheels get the same from scripts/compress-kart-extras.mjs).
// Usage: node scripts/make-kart-lods.mjs [ratio=0.3]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, prune, dedup, textureCompress } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { compressKartGeometry } from './lib/kart-compress.mjs';
import { MeshoptEncoder } from 'meshoptimizer';

const root = new URL('..', import.meta.url).pathname;
const models = join(root, 'public/models');
const out = join(models, 'lod');
mkdirSync(out, { recursive: true });
const ratio = Number(process.argv.slice(2).find((a) => /^[\d.]+$/.test(a)) ?? 0.3);
const manifest = JSON.parse(readFileSync(join(models, 'manifest.json'), 'utf8'));
// --only a.glb,b.glb: just those files (the others are left as they are).
const ONLY = (() => {
  const i = process.argv.indexOf('--only');
  return i > 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await MeshoptSimplifier.ready;

function tris(doc) {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      n += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3;
    }
  return n;
}

for (const entry of Object.values(manifest)) {
  const file = typeof entry === 'string' ? entry : entry.file;
  if (ONLY && !ONLY.has(file)) continue;
  const doc = await io.read(join(models, file));
  const before = tris(doc);
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.02, lockBorder: false }),
    dedup(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [256, 256], quality: 80 }),
  );
  const after = tris(doc);
  await compressKartGeometry(doc);
  await io.write(join(out, file), doc);
  console.log(`${file}: ${before} -> ${after} tris (${((100 * after) / before).toFixed(0)}%)`);
}
