import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('public/models');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const strict = process.argv.includes('--strict');
const required = ['shell', 'steam', 'ufo', 'paper', 'shopping', 'cloud'];
const unlockable = ['iceshark', 'timemachine', 'suicart'];
for (const id of required) if (!Object.hasOwn(manifest, id)) throw new Error('Kart missing from model manifest: ' + id);
let missingFiles = 0;
for (const [kart, entry] of Object.entries(manifest)) {
  if (!required.includes(kart) && !unlockable.includes(kart))
    throw new Error('Unknown kart ID in model manifest: ' + kart);
  const file = typeof entry === 'string' ? entry : entry?.file;
  if (!file || !/^[-\w/]+\.glb$/.test(file)) throw new Error('Unsafe model path: ' + file);
  const assetPath = path.join(dir, file);
  if (!fs.existsSync(assetPath)) {
    missingFiles++;
    // Library to Codespaces. The strict check below is the release gate.
    console.warn('Missing authored kart asset: ' + kart + ' → ' + file);
    continue;
  }
  const bytes = fs.readFileSync(assetPath);
  if (bytes.length < 28 || bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error('Invalid GLB signature: ' + file);
  if (bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length)
    throw new Error('Invalid GLB version or size: ' + file);
  const jsonLen = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== 0x4e4f534a || jsonLen + 28 > bytes.length)
    throw new Error('GLB missing JSON chunk: ' + file);
  const document = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLen));
  const binAt = 20 + jsonLen;
  if (binAt + 8 > bytes.length || bytes.readUInt32LE(binAt + 4) !== 0x004e4942)
    throw new Error('GLB missing BIN chunk: ' + file);
  const binLen = bytes.readUInt32LE(binAt),
    declared = document.buffers?.[0]?.byteLength;
  if (binAt + 8 + binLen > bytes.length || declared > binLen) throw new Error('Corrupt GLB binary payload: ' + file);
  if (!document.meshes?.length) throw new Error('GLB has no meshes: ' + file);
  const names = new Set((document.nodes || []).map((node) => node.name));
  for (const name of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR', 'steering_FL', 'steering_FR']) {
    if (!names.has(name)) throw new Error(kart + ' missing ' + name);
  }
  if (names.has('steering_RL') || names.has('steering_RR')) throw new Error(kart + ' has steering rear wheels');
  for (const access of document.accessors || []) {
    const view = document.bufferViews?.[access.bufferView];
    if (!view || (view.byteOffset ?? 0) + view.byteLength > binLen) throw new Error('Invalid accessor buffer: ' + file);
  }
  let triangles = 0;
  for (const mesh of document.meshes)
    for (const primitive of mesh.primitives || []) {
      const idx = document.accessors?.[primitive.indices];
      if (idx && (!primitive.mode || primitive.mode === 4)) triangles += Math.floor(idx.count / 3);
    }
  const mb = bytes.length / (1024 * 1024);
  if (!document.images?.length) console.warn('Missing texture images: ' + kart);
  if (triangles > 90000) console.warn('Performance warning ' + kart + ': ' + triangles + ' triangles');
  if (mb > 16) throw new Error('GLB too large for target browser upload budget: ' + file);
  console.log('Validated', kart, file, '(', triangles, 'triangles,', mb.toFixed(2), 'MiB)');
}
if (missingFiles) {
  if (strict)
    throw new Error(
      missingFiles + ' model files not installed. Copy the final kart pack to public/models/ before release.',
    );
  console.warn(
    missingFiles + ' authored models awaiting binary upload. Run npm run assets:check to enforce complete rollout.',
  );
}
