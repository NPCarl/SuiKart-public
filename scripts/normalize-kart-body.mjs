// shared source length (0.96, like the six original karts), one named material, colour map re-encoded as JPEG.
// Usage: node scripts/normalize-kart-body.mjs <raw.glb> <out.glb> <name> "<material name>" [roughness=1] [metalness=0]
// The three Single Player unlocks' normalised bodies are kept in art-source/karts/ (2026-11-23):
//   iceshark-body.glb (roughness 0.8), timemachine-body.glb (1, 0). (SuiCart is built in code since 2026-11-24:
//   scripts/build-voxel-suicart.mjs.)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, dedup, prune, textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out, name, matName, rough = '1', metal = '0'] = process.argv.slice(2);
const doc = await io.read(src);
const root = doc.getRoot();
await doc.transform(weld(), dedup());
const node = root.listNodes().find((n) => n.getMesh());
node.setName('');
const prim = node.getMesh().listPrimitives()[0];
const pos = prim.getAttribute('POSITION');
const mn = pos.getMin([]),
  mx = pos.getMax([]);
const L = mx[0] - mn[0],
  s = 0.96 / L;
const c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
const v = [];
for (let i = 0; i < pos.getCount(); i++) {
  pos.getElement(i, v);
  pos.setElement(i, [(v[0] - c[0]) * s, (v[1] - c[1]) * s, (v[2] - c[2]) * s]);
}
node.getMesh().setName(name + '_body');
const mat = prim.getMaterial();
mat.setName(matName);
mat.setRoughnessFactor(+rough);
mat.setMetallicFactor(+metal);
await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'jpeg', quality: 90 }));
await io.write(out, doc);
console.log(
  name,
  'scale',
  s.toFixed(4),
  'bbox',
  pos.getMin([]).map((x) => x.toFixed(3)),
  pos.getMax([]).map((x) => x.toFixed(3)),
  'tris',
  prim.getIndices().getCount() / 3,
);
