import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, 'public/coral-city/manifest.json'), 'utf8'));
const assetRoot = join(root, 'public/coral-city');
assert.equal(manifest.status, 'review-only');
assert.equal(manifest.models.length, 5);
const credited = readFileSync(join(root, 'docs/coral-city/ASSET_CREDITS.md'), 'utf8');
assert.ok(credited.includes('Kanna-Nakajima') && credited.includes('CC BY'));
let total = 0;
for (const model of manifest.models) {
  const file = join(assetRoot, 'props', model.file);
  assert.ok(existsSync(file), 'Missing coral model ' + model.id);
  const bytes = readFileSync(file);
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF', 'Invalid GLB magic: ' + model.file);
  assert.equal(bytes.readUInt32LE(4), 2, 'Unsupported GLB version');
  assert.equal(bytes.readUInt32LE(8), bytes.length, 'GLB length mismatch');
  assert.ok(bytes.length < 750000, 'Model not sized for browsing: ' + model.file);
  total += bytes.length;
}
for (const set of manifest.textureSets) {
  for (const kind of set.maps) {
    const file = join(assetRoot, 'textures', set.id + '-' + kind + '.webp');
    assert.ok(existsSync(file), 'Missing material map ' + file);
    const header = readFileSync(file).subarray(0, 12);
    assert.equal(header.toString('ascii', 0, 4), 'RIFF', 'Not WebP ' + file);
    assert.equal(header.toString('ascii', 8, 12), 'WEBP', 'Invalid WebP ' + file);
    assert.ok(statSync(file).size < 780000, 'Texture too heavy: ' + file);
    total += statSync(file).size;
  }
}
assert.ok(!manifest.models.some((x) => x.id === 'smithsonian-branching-coral'));
assert.ok(total < 8000000, 'Art review payload must remain under 8MB');
const HERO = [
  'city-gate',
  'coral-tower',
  'giant-clam',
  'jellyfish',
  'market-stall',
  'mermaid-statue',
  'pearl-lantern',
  'sea-urchin',
];
let heroTotal = 0;
for (const n of HERO) {
  const file = join(assetRoot, 'props', n + '.glb');
  assert.ok(existsSync(file), 'Missing optimized Asset prop ' + n);
  const bytes = readFileSync(file);
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
  assert.ok(bytes.length < 1500000, 'Asset prop too heavy (re-run scripts/optimize-coral-props.mjs): ' + n);
  heroTotal += bytes.length;
}
// Optional drop-in props: the loader falls back to procedural stand-ins when absent; if present they must be sane GLBs.
for (const n of ['shell-cart', 'pearl-pavilion', 'whale', 'kelp-clump']) {
  const file = join(assetRoot, 'props', n + '.glb');
  if (!existsSync(file)) {
    console.log('INFO: optional prop ' + n + '.glb not present yet (procedural stand-in is used)');
    continue;
  }
  const bytes = readFileSync(file);
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF', 'Invalid GLB magic: ' + n);
  assert.ok(bytes.length < 1500000, 'Optional prop too heavy: ' + n);
}
assert.ok(credited.includes('Asset'), 'Asset props must be credited');
console.log('PASS: Coral City Asset hero props, ' + HERO.length + ' GLBs, ' + (heroTotal / 1e6).toFixed(2) + 'MB');
console.log(
  'PASS: Coral City art-review payload, ' +
    manifest.models.length +
    ' GLBs, ' +
    manifest.textureSets.length +
    ' PBR sets, ' +
    (total / 1e6).toFixed(2) +
    'MB',
);
