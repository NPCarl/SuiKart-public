// triangle counts trimmed. The ramp keeps its own shape (2026-11-23: it used to be sheared so its curved deck
// became a straight slope, which warped the whole model); instead this prints the deck's measured profile for
// RAMP_DECK / RAMP_PROFILE in shared/sim/tracks/downpourDriftLayout.ts, so the sim drives on the model's surface.
// Output: public/downpour/props/<name>.glb. Requires @gltf-transform/cli (npm i -g @gltf-transform/cli).
// Usage: node scripts/optimize-downpour-props.mjs <rawDir> [path/to/gltf-transform]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = process.argv[2];
if (!raw) {
  console.error('usage: node scripts/optimize-downpour-props.mjs <rawDir> [gltf-transform]');
  process.exit(1);
}
const G = process.argv[3] ?? 'gltf-transform';
const out = path.join(root, 'public/downpour/props');
mkdirSync(out, { recursive: true });
const t1 = path.join(tmpdir(), 'downpour-resize.glb'),
  t2 = path.join(tmpdir(), 'downpour-weld.glb');
// [texture px, fraction of triangles kept, max simplify error]
export const PROPS = {
  'drop-gate': [1536, 0.75, 0.003],
  'aqueduct-ramp': [1024, 1, 0],
  'cargo-drone': [1024, 0.8, 0.004],
  'freight-container': [1024, 1, 0],
  'hazard-beacon': [1024, 1, 0],
  'plaza-fountain': [1024, 0.85, 0.003],
  'street-sweeper': [1024, 0.85, 0.003],
  'fallen-drum': [1024, 1, 0],
};

/**
 * Measure the ramp's deck: cast rays straight down along its centre line and report where the deck starts and
 * ends (metres from the model's +z end, the foot) and its height every 1/16 of the way, as fractions of the
 * height at the end (the lip). The model runs along z with its lip at -z, base at y=0.
 */
async function measureRamp(src) {
  const doc = await new NodeIO().read(src);
  const tris = [];
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const P = prim.getAttribute('POSITION'),
        I = prim.getIndices(),
        v = (i) => P.getElement(i, [0, 0, 0]);
      for (let t = 0; t < I.getCount(); t += 3)
        tris.push([v(I.getScalar(t)), v(I.getScalar(t + 1)), v(I.getScalar(t + 2))]);
    }
  let zmax = -1e9;
  for (const t of tris) for (const p of t) zmax = Math.max(zmax, p[2]);
  const top = (x, z) => {
    let best = null;
    for (const [a, b, c] of tris) {
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d,
        l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d,
        l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
      if (best === null || y > best) best = y;
    }
    return best;
  };
  // deck height at a distance s from the foot: median across the deck, so trim strips do not count
  const deck = (s) => {
    const ys = [-1.2, -0.6, 0, 0.6, 1.2]
      .map((x) => top(x, zmax - s))
      .filter((y) => y !== null)
      .sort((p, q) => p - q);
    return ys.length ? ys[ys.length >> 1] : null;
  };
  let foot = 0;
  while (deck(foot) === null) foot += 0.02;
  let end = foot;
  while (deck(end + 0.02) !== null) end += 0.02;
  const ends = [...Array(5)].map((_, i) => deck(end - 0.5 - 0.1 * i)); // just short of the lip's trim
  const lip = ends.reduce((p, q) => p + q) / ends.length + ((deck(end - 0.5) - deck(end - 0.9)) / 0.4) * 0.5 * 0.9;
  const profile = [...Array(17)].map((_, i) =>
    i === 0 ? 0 : i === 16 ? 1 : +(deck(foot + ((end - foot) * i) / 16) / lip).toFixed(3),
  );
  console.log('aqueduct-ramp deck: foot', foot.toFixed(2), 'end', end.toFixed(2), 'lip height', lip.toFixed(2));
  console.log('RAMP_PROFILE=', JSON.stringify(profile));
}

for (const [n, [px, ratio, err]] of Object.entries(PROPS)) {
  const src = path.join(raw, n + '.glb');
  if (!existsSync(src)) {
    console.log('skip (no source)', n);
    continue;
  }
  let cur = src;
  if (n === 'aqueduct-ramp') await measureRamp(src);
  execFileSync(G, ['resize', cur, t1, '--width', String(px), '--height', String(px)]);
  cur = t1;
  if (ratio < 1) {
    execFileSync(G, ['weld', t1, t2]);
    execFileSync(G, ['simplify', t2, t1, '--ratio', String(ratio), '--error', String(err)]);
  }
  execFileSync(G, ['webp', cur, path.join(out, n + '.glb'), '--quality', '82']);
  console.log('optimized', n);
}
