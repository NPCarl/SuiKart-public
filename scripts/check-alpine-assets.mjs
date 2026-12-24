// stand-in when one is missing; present files must be real GLBs within budget) and its surface textures in
// public/alpine/textures (all required).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'public/alpine/props');
const NAMES = [
  'yeti',
  'start-gate',
  'summit-station',
  'chalet-a',
  'chalet-b',
  'pine-tall',
  'pine-short',
  'bobsled',
  'giant-snowball',
  'fort-turret',
  'ski-patrol-hut',
  'mountain-hut',
  'market-stall',
  'snow-groomer',
  'snowmobile',
  'chairlift-chair',
  'street-lamp',
  'snow-boulder-a',
  'snow-boulder-b',
  'wooden-sled',
];
// The Yeti is rigged with five animation clips and a 2K colour map: it gets its own limit.
const MAX_FILE = 2.5e6,
  MAX_YETI = 6e6,
  MAX_TOTAL = 12e6;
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
    size = statSync(f).size,
    max = n === 'yeti' ? MAX_YETI : MAX_FILE;
  if (buf.toString('latin1', 0, 4) !== 'glTF') {
    console.error('FAIL not a GLB:', n);
    fail = true;
    continue;
  }
  if (size > max) {
    console.error(
      `FAIL ${n} is ${(size / 1e6).toFixed(2)} MB (max ${max / 1e6}); run scripts/optimize-alpine-props.mjs`,
    );
    fail = true;
  }
  total += size;
  found++;
}
if (total > MAX_TOTAL) {
  console.error(`FAIL Sno-Fi Summit props total ${(total / 1e6).toFixed(2)} MB (max ${MAX_TOTAL / 1e6})`);
  fail = true;
}
// The surface textures are not optional: the track has no stand-in for them (scripts/build-alpine-textures.mjs makes them).
const texDir = path.join(root, 'public/alpine/textures'),
  MAX_TEX = 450e3,
  MAX_TEX_TOTAL = 2.5e6;
let texTotal = 0,
  texFound = 0;
for (const set of ['snow', 'snowPacked', 'ice', 'rock', 'planks', 'planksDark'])
  for (const kind of ['albedo', 'normal', 'roughness']) {
    const f = path.join(texDir, `${set}-${kind}.webp`);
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
  console.error(`FAIL Sno-Fi Summit textures total ${(texTotal / 1e6).toFixed(2)} MB (max ${MAX_TEX_TOTAL / 1e6})`);
  fail = true;
}
if (fail) process.exit(1);
console.log(
  `PASS: Sno-Fi Summit Asset props, ${found} GLBs, ${(total / 1e6).toFixed(2)}MB; textures, ${texFound} files, ${(texTotal / 1e6).toFixed(2)}MB`,
);
