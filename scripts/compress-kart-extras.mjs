// Geometry compression for the kart LODs (public/models/lod/, from scripts/make-kart-lods.mjs) and race wheels
// (public/models/race-wheels/, from scripts/rebuild-kart-wheels.mjs --race), in place: quantized + meshopt
// (scripts/lib/kart-compress.mjs). Triangles and textures are unchanged. Files already compressed are skipped, so
// it is safe to re-run; run it again after regenerating either folder.
// Usage: node scripts/compress-kart-extras.mjs
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compressKartGeometry, isCompressed } from './lib/kart-compress.mjs';

const models = new URL('../public/models/', import.meta.url).pathname;
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
for (const dir of ['lod', 'race-wheels']) {
  for (const f of readdirSync(join(models, dir)).filter((f) => f.endsWith('.glb'))) {
    const path = join(models, dir, f),
      before = statSync(path).size;
    const doc = await io.read(path);
    if (isCompressed(doc)) {
      console.log(`${dir}/${f}: already compressed`);
      continue;
    }
    await compressKartGeometry(doc);
    await io.write(path, doc);
    console.log(`${dir}/${f}: ${(before / 1048576).toFixed(2)} MB -> ${(statSync(path).size / 1048576).toFixed(2)} MB`);
  }
}
