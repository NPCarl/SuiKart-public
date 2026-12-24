//
// The Yeti's first export (16 clips) gave the game its walk and idle; scripts/optimize-alpine-props.mjs built
// yeti.glb from it. The owner later exported the same rig again with other clips (2026-11-21: a slow stomping
// walk, a dance, a get-up). This copies the wanted ones across by bone name, renamed for the game, and drops
// the clips the game no longer plays. The mesh, skeleton and textures of yeti.glb are left as they are.
//  - Only rotations are kept, plus the hips' position: every other bone's position and every scale is
//  - A clip can be trimmed to the part the game plays (times in seconds).
// Usage: node scripts/add-yeti-clips.mjs <raw yeti export.glb>
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

export const YETI_EXTRA_CLIPS = {
  Slow_Orc_Walk: { name: 'stomp' },
  All_Night_Dance: { name: 'dance' },
  // he lies still for the first 1.5 s and stands still from 6.1 s: the game plays 1.45 to 6.15
  Stand_Up1: { name: 'rise', keep: [1, 6.4] },
};
export const YETI_DROP_CLIPS = ['roar'];
/** The bone whose position is animated (the hips). */
const ROOT_BONE = 'spine';

const src = process.argv[2];
if (!src) {
  console.error('usage: node scripts/add-yeti-clips.mjs <raw yeti export.glb>');
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const game = path.join(root, 'public/alpine/props/yeti.glb');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(game),
  from = await io.read(src);
const R = doc.getRoot(),
  buffer = R.listBuffers()[0];
const nodes = new Map(R.listNodes().map((n) => [n.getName(), n]));
for (const a of R.listAnimations())
  if (YETI_DROP_CLIPS.includes(a.getName()) || Object.values(YETI_EXTRA_CLIPS).some((c) => c.name === a.getName()))
    a.dispose();
for (const a of from.getRoot().listAnimations()) {
  const want = YETI_EXTRA_CLIPS[a.getName()];
  if (!want) continue;
  const out = doc.createAnimation(want.name);
  let kept = 0,
    keys = 0;
  for (const ch of a.listChannels()) {
    const bone = ch.getTargetNode()?.getName(),
      p = ch.getTargetPath();
    if (p === 'scale' || (p === 'translation' && bone !== ROOT_BONE)) continue;
    const node = nodes.get(bone);
    if (!node) throw new Error(`${a.getName()}: the game's Yeti has no bone "${bone}" (a different rig?)`);
    const s = ch.getSampler(),
      tin = s.getInput().getArray(),
      vin = s.getOutput().getArray(),
      w = p === 'rotation' ? 4 : 3;
    // the keys inside the kept part, re-timed to start at 0
    const [t0, t1] = want.keep ?? [0, Infinity];
    let i0 = 0;
    while (i0 < tin.length - 1 && tin[i0 + 1] <= t0) i0++;
    let i1 = tin.length - 1;
    while (i1 > 0 && tin[i1 - 1] >= t1) i1--;
    const n = i1 - i0 + 1,
      times = new Float32Array(n),
      vals = new Float32Array(n * w);
    for (let i = 0; i < n; i++) {
      times[i] = tin[i0 + i] - tin[i0];
      for (let k = 0; k < w; k++) vals[i * w + k] = vin[(i0 + i) * w + k];
    }
    const sampler = doc
      .createAnimationSampler()
      .setInterpolation(s.getInterpolation())
      .setInput(doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer))
      .setOutput(
        doc
          .createAccessor()
          .setType(w === 4 ? 'VEC4' : 'VEC3')
          .setArray(vals)
          .setBuffer(buffer),
      );
    out
      .addSampler(sampler)
      .addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(p).setSampler(sampler));
    kept++;
    keys = n;
  }
  console.log(
    `added ${want.name} (Asset's ${a.getName()}): ${kept} channels, ${keys} keys` +
      (want.keep ? `, from ${want.keep[0]} s` : ''),
  );
}
const missing = Object.entries(YETI_EXTRA_CLIPS)
  .filter(([, c]) => !R.listAnimations().some((a) => a.getName() === c.name))
  .map(([m]) => m);
if (missing.length) {
  console.error('not in that file:', missing.join(', '));
  process.exit(1);
}
await doc.transform(prune());
await io.write(game, doc);
console.log(
  'yeti.glb clips now:',
  R.listAnimations()
    .map((a) => a.getName())
    .join(', '),
);
