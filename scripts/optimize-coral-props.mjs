// into public/coral-city/props/: textures resized (1024, or 512 for small
// props) and re-encoded as WebP. Requires @gltf-transform/cli + sharp.
// Usage: node scripts/optimize-coral-props.mjs [path/to/gltf-transform]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const G = process.argv[2] ?? 'gltf-transform';
const tmp = path.join(tmpdir(), 'coral-prop-resize.glb');
const SMALL = ['sea-urchin', 'jellyfish', 'pearl-lantern', 'kelp-clump'];
// Runtime triangle targets (fraction kept by meshopt simplify). Repeated props
// (lanterns, towers, stalls) are cut hardest; single hero props keep detail.
const RATIO = {
  'city-gate': 0.6,
  'coral-tower': 0.22,
  'giant-clam': 0.5,
  jellyfish: 0.5,
  'market-stall': 0.3,
  'mermaid-statue': 0.45,
  'pearl-lantern': 0.12,
  'sea-urchin': 0.5,
  whale: 0.6,
  'kelp-clump': 0.85,
  'shell-cart': 0.5,
  'pearl-pavilion': 0.5,
};
const tmp2 = path.join(tmpdir(), 'coral-prop-simplify.glb');
for (const n of [
  'city-gate',
  'coral-tower',
  'giant-clam',
  'jellyfish',
  'market-stall',
  'mermaid-statue',
  'pearl-lantern',
  'sea-urchin',
  'whale',
  'shell-cart',
  'pearl-pavilion',
  'kelp-clump',
]) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(n)) continue;
  const s = SMALL.includes(n) ? '512' : '1024';
  execFileSync(G, ['resize', path.join(root, 'art-source/coral-city', n + '.glb'), tmp, '--width', s, '--height', s]);
  execFileSync(G, ['weld', tmp, tmp2]);
  execFileSync(G, ['simplify', tmp2, tmp, '--ratio', String(RATIO[n]), '--error', '0.004']);
  execFileSync(G, ['webp', tmp, path.join(root, 'public/coral-city/props', n + '.glb'), '--quality', '82']);
  console.log('optimized', n);
}
