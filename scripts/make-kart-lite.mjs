// Builds the phone-tier ("lite") copies of the six kart models: public/models/lite/<file>.glb, beside the originals
// (which are never touched). Phones, tablets and the Low/Medium qualities show these; desktop on High keeps the
// full-detail models.
//  - Geometry is NOT simplified (same triangles, same silhouette). It is quantized and meshopt-compressed
//    (EXT_meshopt_compression; the game decodes it with three's MeshoptDecoder, which needs 'wasm-unsafe-eval' in
//    the CSP, see public/_headers).
//  - Textures: the colour map is capped at COLOR px, the normal and metal/roughness maps at AUX px, all re-encoded
//    as WebP (EXT_texture_webp).
//  - Each wheel_XX node keeps its own transform (the game spins and steers it): its mesh moves into a child node
//    wheel_XX_parts before quantizing (scripts/lib/kart-compress.mjs).
// Usage: node scripts/make-kart-lite.mjs [colorPx=1024] [auxPx=512]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { compressKartGeometry } from './lib/kart-compress.mjs';
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const root = new URL('..', import.meta.url).pathname;
const models = join(root, 'public/models');
const out = join(models, 'lite');
mkdirSync(out, { recursive: true });
const nums = process.argv.slice(2).filter((a) => /^\d+$/.test(a));
const COLOR = Number(nums[0] ?? 1024),
  AUX = Number(nums[1] ?? 512);
// Per-model sizes [colour, aux] where the default is visibly worse (checked with scripts/shoot-kart-lite.mjs).
// Cardboardillac's atlas is thousands of tiny UV islands: at 512 px its metal/roughness map bleeds between them and
// the cardboard turns into shiny pastel smears (2026-11-22 showroom comparison), so it keeps 1024 px aux maps.
// LITE_OVERRIDE='{"file.glb":[c,a]}' tries other sizes without editing this file.
const OVERRIDE = { 'cardboardillac-wheels.glb': [1024, 1024], ...JSON.parse(process.env.LITE_OVERRIDE ?? '{}') };
const manifest = JSON.parse(readFileSync(join(models, 'manifest.json'), 'utf8'));
// --only a.glb,b.glb: just those files (the others are left as they are).
const ONLY = (() => {
  const i = process.argv.indexOf('--only');
  return i > 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await MeshoptEncoder.ready;

for (const entry of Object.values(manifest)) {
  const file = typeof entry === 'string' ? entry : entry.file;
  if (ONLY && !ONLY.has(file)) continue;
  const src = join(models, file);
  const [color, aux] = OVERRIDE[file] ?? [COLOR, AUX];
  const doc = await io.read(src);
  await doc.transform(
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      slots: /^baseColorTexture$|^emissiveTexture$/,
      resize: [color, color],
      quality: 86,
    }),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      slots: /^normalTexture$|^metallicRoughnessTexture$|^occlusionTexture$/,
      resize: [aux, aux],
      quality: 90,
    }),
  );
  await compressKartGeometry(doc);
  await io.write(join(out, file), doc);
  const a = statSync(src).size,
    b = statSync(join(out, file)).size;
  console.log(
    `${file}: ${(a / 1048576).toFixed(2)} MB -> ${(b / 1048576).toFixed(2)} MB (textures ${color}/${aux} px)`,
  );
}
