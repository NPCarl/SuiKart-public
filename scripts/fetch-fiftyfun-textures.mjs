// Downloads the Poly Haven (CC0) texture sets Area Fifty-Fun uses and writes 1k WebPs to
// public/area-fifty-fun/textures/<set>-{albedo,normal,roughness}.webp.  Run: node scripts/fetch-fiftyfun-textures.mjs
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
export const SETS = {
  sand: 'aerial_sand',
  rock: 'red_sandstone_wall',
  stucco: 'white_stucco',
  tin: 'worn_corrugated_iron',
  precast: 'concrete_wall_008',
  plate: 'metal_plate',
  asphalt: 'asphalt_02',
  hangarFloor: 'hangar_concrete_floor',
  shutter: 'painted_metal_shutter',
};
const out = 'public/area-fifty-fun/textures';
mkdirSync(out, { recursive: true });
const MAPS = { albedo: ['Diffuse'], normal: ['nor_gl'], roughness: ['Rough', 'rough'] };
for (const [key, id] of Object.entries(SETS)) {
  const files = await (await fetch('https://api.polyhaven.com/files/' + id)).json();
  for (const [map, names] of Object.entries(MAPS)) {
    const entry = names.map((n) => files[n]).find(Boolean);
    const url = entry['1k'].jpg?.url ?? entry['1k'].png.url;
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    const webp = await sharp(buf)
      .resize(1024, 1024, { fit: 'fill' })
      .webp({ quality: map === 'albedo' ? 82 : 78 })
      .toBuffer();
    writeFileSync(`${out}/${key}-${map}.webp`, webp);
    console.log(key, map, (webp.length / 1024).toFixed(0) + ' KB');
  }
}
