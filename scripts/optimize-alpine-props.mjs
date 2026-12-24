// The models already come at their in-game triangle counts, so nothing is simplified by default (tried on the
// still ask for it with a third and fourth value.
//  - The Yeti is rigged and animated: it is never simplified, only two of its sixteen clips are kept (renamed
//    the same rig: run scripts/add-yeti-clips.mjs on it afterwards (this script writes yeti.glb without them).
// Output: public/alpine/props/<name>.glb. Requires @gltf-transform/cli (npm i -g @gltf-transform/cli).
// Usage: node scripts/optimize-alpine-props.mjs <rawDir> [path/to/gltf-transform]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, prune } from '@gltf-transform/functions';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = process.argv[2];
if (!raw) {
  console.error('usage: node scripts/optimize-alpine-props.mjs <rawDir> [gltf-transform]');
  process.exit(1);
}
const G = process.argv[3] ?? 'gltf-transform';
const out = path.join(root, 'public/alpine/props');
mkdirSync(out, { recursive: true });
const t0 = path.join(tmpdir(), 'al-shape.glb'),
  t1 = path.join(tmpdir(), 'al-resize.glb'),
  t2 = path.join(tmpdir(), 'al-weld.glb');
// [colour texture px, metal/roughness + normal map px (0 = none), fraction of triangles kept (default all), max simplify error]
export const PROPS = {
  yeti: [2048, 512],
  'start-gate': [1536],
  'summit-station': [1024],
  'chalet-a': [1024],
  'chalet-b': [1024],
  'pine-tall': [512],
  'pine-short': [512],
  bobsled: [512],
  'giant-snowball': [512],
  'fort-turret': [512],
  'ski-patrol-hut': [512],
  'mountain-hut': [1024],
  'market-stall': [512],
  'snow-groomer': [1024],
  snowmobile: [512],
  'chairlift-chair': [512],
  'street-lamp': [256],
  'snow-boulder-a': [256],
  'snow-boulder-b': [256],
  'wooden-sled': [256],
};
/** The Yeti's clips to keep, and what the game calls them. */
export const YETI_CLIPS = { walking_2_inplace: 'walk', Idle_5: 'idle' };
const PREFIX = { yeti: ['lofi-yeti', 'yeti', 'Meshy_AI_Frosty_the_Yeti'] };
function source(n) {
  const files = readdirSync(raw).filter((f) => f.toLowerCase().endsWith('.glb'));
  const hit = files.find((f) => f === n + '.glb') ?? files.find((f) => (PREFIX[n] ?? []).some((p) => f.startsWith(p)));
  return hit ? path.join(raw, hit) : null;
}

/** Name each texture by its slot, so `resize --pattern` can size the colour map apart from the others. */
async function prepYeti(src, dst) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  for (const m of doc.getRoot().listMaterials()) {
    m.getBaseColorTexture()?.setName('base');
    m.getMetallicRoughnessTexture()?.setName('orm');
    m.getNormalTexture()?.setName('nrm');
  }
  for (const a of doc.getRoot().listAnimations()) {
    const keep = YETI_CLIPS[a.getName()];
    if (keep) a.setName(keep);
    else a.dispose();
  }
  await doc.transform(prune());
  await io.write(dst, doc);
  console.log(
    '  yeti clips kept:',
    doc
      .getRoot()
      .listAnimations()
      .map((a) => a.getName())
      .join(', '),
  );
}

for (const [n, [px, aux, ratio = 1, err = 0.01]] of Object.entries(PROPS)) {
  const src = source(n);
  if (!src) {
    console.log('skip (no source)', n);
    continue;
  }
  let cur = src;
  if (n === 'yeti') {
    await prepYeti(src, t0);
    cur = t0;
  }
  execFileSync(G, ['resize', cur, t1, '--width', String(px), '--height', String(px)]);
  if (aux && aux < px)
    for (const pat of ['orm', 'nrm'])
      execFileSync(G, ['resize', t1, t1, '--width', String(aux), '--height', String(aux), '--pattern', pat]);
  if (ratio < 1) {
    execFileSync(G, ['weld', t1, t2]);
    execFileSync(G, ['simplify', t2, t1, '--ratio', String(ratio), '--error', String(err)]);
  }
  execFileSync(G, ['webp', t1, path.join(out, n + '.glb'), '--quality', '82']);
  console.log('optimized', n);
}
