// outer half. They poke through the open rims of the rebuilt wheels (red zones in
// the overlap debug view). Only triangles whose three corners are all inside the
// hub cylinder are removed, so body panels are never cut. Safe to re-run.
// Usage: node scripts/clean-kart-hubs.mjs   (then: node scripts/make-kart-lods.mjs)
//   --trim-stubs: also push the axle stub's vertices that stick out through the wheel face back in, to 0.3 of the
//   shrunk to clear a fender, 2026-11-24): the stub's long triangles reach deep into the body, so they are never
//   removed whole, and off-centre they poke out beside the hubcap.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { wheelFrames, forEachBodyTriangle } from './lib/wheel-frames.mjs';

const models = join(new URL('..', import.meta.url).pathname, 'public/models');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const manifest = JSON.parse(readFileSync(join(models, 'manifest.json'), 'utf8'));
// --only a.glb,b.glb: just those files (the others are left as they are).
const TRIM = process.argv.includes('--trim-stubs');
const ONLY = (() => {
  const i = process.argv.indexOf('--only');
  return i > 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();

for (const entry of Object.values(manifest)) {
  const file = typeof entry === 'string' ? entry : entry.file;
  if (ONLY && !ONLY.has(file)) continue;
  const doc = await io.read(join(models, file));
  const { body, frames } = wheelFrames(doc);
  const drop = new Map(); // primitive -> Set of triangle start offsets
  // Hub zone: the outer half inside the hub; barrel zone: in front of the rim backplate
  // (0.3 of the half-width) out to the barrel wall, where body strips show as crescents.
  const inHub = (L, k, f) => {
    const x = L[k] / f.hw,
      r = Math.hypot(L[k + 1], L[k + 2]) / f.R;
    return (x > -0.12 && x < 1.2 && r < 0.66) || (x > 0.25 && x < 1.2 && r < 0.74);
  };
  let removed = 0;
  for (const f of frames)
    forEachBodyTriangle(body, f, (prim, i, L, a, b, c) => {
      if (inHub(L, a, f) && inHub(L, b, f) && inHub(L, c, f)) {
        if (!drop.has(prim)) drop.set(prim, new Set());
        if (!drop.get(prim).has(i)) {
          drop.get(prim).add(i);
          removed++;
        }
      }
    });
  for (const [prim, set] of drop) {
    const idx = prim.getIndices(),
      src = idx.getArray(),
      out = [];
    for (let i = 0; i < src.length; i += 3) if (!set.has(i)) out.push(src[i], src[i + 1], src[i + 2]);
    idx.setArray(src instanceof Uint32Array ? new Uint32Array(out) : new Uint16Array(out));
  }
  let trimmed = 0;
  if (TRIM)
    for (const f of frames) {
      const back = f.toLocal.clone().invert(),
        v = new THREE.Vector3(),
        t = [];
      for (const prim of body.getMesh().listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, t);
          v.set(...t).applyMatrix4(f.toLocal);
          const x = v.x * f.outSign,
            r = Math.hypot(v.y, v.z);
          if (r < 0.35 * f.R && x > 0.3 * f.hw && x < 1.5 * f.hw) {
            v.x = 0.3 * f.hw * f.outSign;
            v.applyMatrix4(back);
            pos.setElement(i, [v.x, v.y, v.z]);
            trimmed++;
          }
        }
      }
    }
  if (removed || trimmed) await io.write(join(models, file), doc);
  console.log(`${file}: removed ${removed} hub/axle triangles` + (TRIM ? `, trimmed ${trimmed} stub vertices` : ''));
}
