// Sno-Fi Summit: builds public/alpine/textures from ambientCG's CC0 1K-JPG sets (credits: docs/alpine/ASSET_CREDITS.md).
//   node scripts/build-alpine-textures.mjs <dir holding one folder per ambientCG asset, e.g. Rock030/Rock030_1K-JPG_Color.jpg>
// Each set becomes <name>-albedo / -normal / -roughness .webp at 1024 px (roughness 512). Albedos are graded so every set sits in the
// track's cold, bright palette: `mean` is the target average brightness (0-255), `contrast` scales the detail round it,
// `saturation` keeps or drains the source's own colour (the material colour in index.ts does the tinting).
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SETS = {
  snow: { src: 'Snow004' },
  snowPacked: { src: 'Snow010A' },
  ice: { src: 'Ice004', mean: 188, contrast: 0.8, saturation: 0.9 },
  rock: { src: 'Rock030', mean: 158, contrast: 0.72, saturation: 0.25, normalQuality: 72 },
  planks: { src: 'Planks021' },
  planksDark: { src: 'Planks012' },
};
const raw = process.argv[2];
if (!raw || !existsSync(raw)) {
  console.error('usage: node scripts/build-alpine-textures.mjs <raw ambientCG dir>');
  process.exit(1);
}
const out = path.resolve('public/alpine/textures');
mkdirSync(out, { recursive: true });
let total = 0;
for (const [name, s] of Object.entries(SETS)) {
  const file = (kind) => path.join(raw, s.src, `${s.src}_1K-JPG_${kind}.jpg`);
  const save = async (img, suffix, quality, size = 1024) => {
    const to = path.join(out, `${name}-${suffix}.webp`);
    await img.resize(size, size).webp({ quality }).toFile(to);
    total += statSync(to).size;
  };
  let albedo = sharp(file('Color'));
  if (s.mean !== undefined) {
    const { channels } = await sharp(file('Color')).stats();
    const mean = (channels[0].mean + channels[1].mean + channels[2].mean) / 3;
    albedo = albedo.modulate({ saturation: s.saturation ?? 1 }).linear(s.contrast, s.mean - s.contrast * mean);
  }
  await save(albedo, 'albedo', 82);
  await save(sharp(file('NormalGL')), 'normal', s.normalQuality ?? 76);
  await save(sharp(file('Roughness')).greyscale(), 'roughness', 72, 512);
  console.log(name.padEnd(11), s.src);
}
console.log(`${Object.keys(SETS).length} sets, ${(total / 1048576).toFixed(2)} MB -> ${path.relative('.', out)}`);
