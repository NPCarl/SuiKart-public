// Downpour Drift: builds public/downpour/textures from ambientCG's CC0 1K-JPG sets (credits: docs/downpour/ASSET_CREDITS.md).
//   node scripts/build-downpour-textures.mjs <dir holding one folder per ambientCG asset, e.g. Asphalt031/Asphalt031_1K-JPG_Color.jpg>
//
// The track's shaders use these as DETAIL, not as colour: every albedo is graded to the same average brightness (about
// 0.5 linear, 188 in sRGB) so `texture * 2.0` is a modulation round 1 and the night palette in materials.ts stays in charge.
// `contrast` scales the detail round that mean; `saturation` keeps or drains the source's own hue (brick keeps its red).
// Only the surfaces that are seen wet and close get a normal map (the road and the alley's brick), and only the
// road's is 1024 px: everything else is seen from 10 m or more, where 512 px is already finer than a screen pixel.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const MEAN = 188;
const SETS = {
  asphalt: { src: 'Asphalt031', contrast: 1.25, saturation: 0.2, size: 512, normal: 1024 },
  paving: { src: 'PavingStones128', contrast: 1.1, saturation: 0.35, size: 512 },
  concrete: { src: 'Concrete044C', contrast: 1.35, saturation: 0.15, size: 512 },
  brick: { src: 'Bricks097', contrast: 1.0, saturation: 0.55, size: 512, normal: 512 },
};
const raw = process.argv[2];
if (!raw || !existsSync(raw)) {
  console.error('usage: node scripts/build-downpour-textures.mjs <raw ambientCG dir>');
  process.exit(1);
}
const out = path.resolve('public/downpour/textures');
mkdirSync(out, { recursive: true });
let total = 0,
  files = 0;
for (const [name, s] of Object.entries(SETS)) {
  const file = (kind) => path.join(raw, s.src, `${s.src}_1K-JPG_${kind}.jpg`);
  const save = async (img, suffix, quality, size) => {
    const to = path.join(out, `${name}-${suffix}.webp`);
    await img.resize(size, size).webp({ quality }).toFile(to);
    total += statSync(to).size;
    files++;
  };
  const { channels } = await sharp(file('Color')).stats();
  const mean = (channels[0].mean + channels[1].mean + channels[2].mean) / 3;
  await save(
    sharp(file('Color'))
      .modulate({ saturation: s.saturation })
      .linear(s.contrast, MEAN - s.contrast * mean),
    'albedo',
    80,
    s.size,
  );
  if (s.normal) await save(sharp(file('NormalGL')), 'normal', 78, s.normal);
  console.log(name.padEnd(9), s.src);
}
console.log(`${files} files, ${(total / 1048576).toFixed(2)} MB -> ${path.relative('.', out)}`);
