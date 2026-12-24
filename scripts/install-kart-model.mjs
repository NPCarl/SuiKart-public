import fs from 'node:fs';
import path from 'node:path';

// This script never modifies the source file or deletes the previous artwork.
// Run from Codespaces: npm run model:install -- shell public/models/Pearl_Roadster_Animated_Wheels_TEST.glb
const entries = {
  shell: 'pearl-roadster-wheels.glb',
  steam: 'brass-baron-wheels.glb',
  ufo: 'saucer-sprint-wheels.glb',
  paper: 'cardboardillac-wheels.glb',
  shopping: 'shop-rod-wheels.glb',
  cloud: 'storm-chaser-wheels.glb',
};
const [kart, input] = process.argv.slice(2);
if (!Object.hasOwn(entries, kart) || !input) {
  console.error('Usage: npm run model:install -- <shell|steam|ufo|paper|shopping|cloud> <path-to-rigged.glb>');
  process.exit(1);
}
const source = path.resolve(input);
const folder = path.resolve('public/models');
const target = path.join(folder, entries[kart]);
if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
  console.error('Cannot find the GLB at', source);
  process.exit(1);
}
const bytes = fs.readFileSync(source);
if (
  bytes.length < 32 ||
  bytes.length > 16 * 1024 * 1024 ||
  bytes.toString('ascii', 0, 4) !== 'glTF' ||
  bytes.readUInt32LE(4) !== 2 ||
  bytes.readUInt32LE(8) !== bytes.length
) {
  console.error('Not a valid optimized GLB (maximum supported size 16 MiB).');
  process.exit(1);
}
const jsonLen = bytes.readUInt32LE(12);
if (bytes.readUInt32LE(16) !== 0x4e4f534a || jsonLen + 28 > bytes.length) throw new Error('Invalid JSON chunk');
const doc = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLen));
const names = new Set((doc.nodes ?? []).map((node) => node.name));
for (const name of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR', 'steering_FL', 'steering_FR']) {
  if (!names.has(name)) throw new Error('GLB missing required animated wheel pivot: ' + name);
}
if (names.has('steering_RL') || names.has('steering_RR')) throw new Error('Rear wheels must not steer');
if (!doc.meshes?.length) throw new Error('GLB has no meshes');
fs.mkdirSync(folder, { recursive: true });
if (source !== target) {
  const temp = target + '.staging';
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, target);
}
const manifestPath = path.join(folder, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const selected = { file: entries[kart], rotateYDegrees: 90 };
if (kart === 'shell') {
  // Keep the original Pearl Cruiser binary as a recoverable fallback.
  selected.fallbackFile = 'pearl-cruiser.glb';
  selected.fallbackRotateYDegrees = 0;
}
if (kart === 'paper') selected.scaleMultiplier = 1.15;
manifest[kart] = selected;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Installed ' + kart + ' → ' + target);
console.log('All four wheels spin, only the front wheels steer.');
console.log('Next: npm run build && npm run dev');
console.log('When approved, commit the changed public/models/ files to feat/3d-racing-foundation.');
