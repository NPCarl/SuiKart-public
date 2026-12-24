// Roadside billboards: turns poster art into the game's files.
//   NODE_PATH=$(npm root -g) node scripts/build-billboard-posters.mjs [name ...]
//
// Reads art-source/billboards/<name>.png|jpg|jpeg|webp (files starting with "_" are skipped: the template) and
// writes public/billboards/<name>.webp at 2048 x 1024. Art that is not 2:1 is centre-cropped to fit, with a warning:
// better to fix the art than to lose an edge. The file name is the poster name tracks ask for.
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const sharp = createRequire(import.meta.url)('sharp');

const W = 2048,
  H = 1024,
  MAX = 400e3;
const src = path.resolve('art-source/billboards'),
  out = path.resolve('public/billboards');
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const files = readdirSync(src)
  .filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && !f.startsWith('_'))
  .filter((f) => !only.length || only.includes(path.parse(f).name));
if (!files.length) {
  console.error('no poster art in art-source/billboards' + (only.length ? ' named ' + only.join(', ') : ''));
  process.exit(1);
}
let fail = false;
for (const f of files) {
  const name = path.parse(f).name;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    console.error(`FAIL ${f}: name it in lower case with dashes (my-sponsor.png)`);
    fail = true;
    continue;
  }
  const img = sharp(path.join(src, f)),
    m = await img.metadata();
  const aspect = m.width / m.height;
  if (Math.abs(aspect - 2) > 0.02)
    console.warn(`warn ${f} is ${m.width} x ${m.height} (${aspect.toFixed(2)}:1, not 2:1): cropped to fit`);
  if (m.width < W) console.warn(`warn ${f} is only ${m.width} px wide: it will look soft up close (2048 wanted)`);
  const to = path.join(out, name + '.webp');
  // flatten: a billboard is a solid sheet, so any transparency becomes white paper
  let q = 84;
  for (;;) {
    await sharp(path.join(src, f))
      .flatten({ background: '#ffffff' })
      .resize(W, H, { fit: 'cover' })
      .webp({ quality: q, effort: 6 })
      .toFile(to);
    if (statSync(to).size <= MAX || q <= 60) break;
    q -= 8;
  }
  console.log(name.padEnd(24), (statSync(to).size / 1e3).toFixed(0).padStart(4) + ' KB', 'q' + q);
}
if (fail || !existsSync(out)) process.exit(1);
