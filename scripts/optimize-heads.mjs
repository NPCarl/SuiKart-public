// cleaning up); the game puts a crisp bug sticker on as a decal instead (src/driver/racer.ts). Each head is about 5,500 triangles; the
// textures go from 2048 px PNG/JPEG to 512 px WebP (a head is a few dozen pixels tall on screen).
//
//   node scripts/optimize-heads.mjs
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, dedup, prune, textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..'),
  src = join(root, 'art-source/heads'),
  out = join(root, 'public/heads');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of readdirSync(src).filter((f) => f.endsWith('.glb'))) {
  const doc = await io.read(join(src, f));
  await doc.transform(
    weld(),
    dedup(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 85 }),
  );
  const to = join(out, f);
  await io.write(to, doc);
  console.log(
    `${f}: ${Math.round(statSync(join(src, f)).size / 1024)} KB -> ${Math.round(statSync(to).size / 1024)} KB`,
  );
}
