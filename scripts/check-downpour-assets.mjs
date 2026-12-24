// the track draws a stand-in when one is missing; present files must be real GLBs within budget)
// and its surface textures in public/downpour/textures (all six must be there).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'public/downpour/props');
const NAMES = [
  'drop-gate',
  'aqueduct-ramp',
  'cargo-drone',
  'freight-container',
  'hazard-beacon',
  'plaza-fountain',
  'street-sweeper',
  'fallen-drum',
];
const MAX_FILE = 2.5e6,
  MAX_TOTAL = 9e6;
let total = 0,
  found = 0,
  fail = false;
for (const n of NAMES) {
  const f = path.join(dir, n + '.glb');
  if (!existsSync(f)) {
    console.log('stand-in (no file)', n);
    continue;
  }
  const buf = readFileSync(f),
    size = statSync(f).size;
  if (buf.toString('latin1', 0, 4) !== 'glTF') {
    console.error('FAIL not a GLB:', n);
    fail = true;
    continue;
  }
  if (size > MAX_FILE) {
    console.error(
      `FAIL ${n} is ${(size / 1e6).toFixed(2)} MB (max ${MAX_FILE / 1e6}); run scripts/optimize-downpour-props.mjs`,
    );
    fail = true;
  }
  total += size;
  found++;
}
if (total > MAX_TOTAL) {
  console.error(`FAIL Downpour props total ${(total / 1e6).toFixed(2)} MB (max ${MAX_TOTAL / 1e6})`);
  fail = true;
}
// The surface textures ship with the game (scripts/build-downpour-textures.mjs makes them). The track still runs
// without one, flat where it was textured, so a missing file must fail here rather than go unnoticed in a deploy.
const texDir = path.join(root, 'public/downpour/textures'),
  MAX_TEX = 300e3,
  MAX_TEX_TOTAL = 1.2e6;
let texTotal = 0,
  texFound = 0;
for (const name of [
  'asphalt-albedo',
  'asphalt-normal',
  'paving-albedo',
  'concrete-albedo',
  'brick-albedo',
  'brick-normal',
]) {
  const f = path.join(texDir, name + '.webp');
  if (!existsSync(f)) {
    console.error('FAIL missing texture:', path.basename(f));
    fail = true;
    continue;
  }
  const buf = readFileSync(f),
    size = statSync(f).size;
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
    console.error('FAIL not a WebP:', path.basename(f));
    fail = true;
    continue;
  }
  if (size > MAX_TEX) {
    console.error(`FAIL ${path.basename(f)} is ${(size / 1e3).toFixed(0)} KB (max ${MAX_TEX / 1e3})`);
    fail = true;
  }
  texTotal += size;
  texFound++;
}
if (texTotal > MAX_TEX_TOTAL) {
  console.error(`FAIL Downpour Drift textures total ${(texTotal / 1e6).toFixed(2)} MB (max ${MAX_TEX_TOTAL / 1e6})`);
  fail = true;
}
if (fail) process.exit(1);
console.log(
  `PASS: Downpour Drift Asset props, ${found} GLBs, ${(total / 1e6).toFixed(2)}MB; textures, ${texFound} files, ${(texTotal / 1e6).toFixed(2)}MB`,
);
