import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2];
const choices = {
  original: { file: 'pearl-cruiser.glb' },
  preview: { file: 'pearl-cruiser-meshy-preview.glb' },
  textured: { file: 'pearl-cruiser-meshy-textured.glb', rotateYDegrees: 90 },
  roadster: {
    file: 'pearl-roadster-wheels.glb',
    rotateYDegrees: 90,
    fallbackFile: 'pearl-cruiser.glb',
    fallbackRotateYDegrees: 0,
  },
};
if (!Object.hasOwn(choices, mode)) {
  console.error('Usage: npm run model:pearl -- original|preview|textured|roadster');
  process.exit(1);
}
const manifestPath = path.resolve('public/models/manifest.json');
const selected = choices[mode];
const assetPath = path.resolve('public/models', selected.file);
if (!fs.existsSync(assetPath)) {
  console.error('Missing file:', assetPath);
  console.error('Upload your model into public/models/ first; no manifest changes were made.');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.shell = mode === 'original' ? selected.file : selected;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Pearl kart model mode:', mode, '→', selected.file);
if (mode === 'preview') console.warn('This untextured test mesh has fused wheels: this is not a finished game asset.');
if (mode === 'textured')
  console.warn('Asset single-mesh GLB wheels will not spin independently until Blender separation and pivot rigging.');
