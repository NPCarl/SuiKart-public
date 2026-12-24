// Lists each track's art and the kart models (public/<folder>/**, with every file's size and a number that changes
// when its contents do) into src/tracks/trackFiles.json. The game reads it to fetch a track's files ahead of the build
// (src/trackDownloads.ts), to know which optional props exist without asking the site for each one, and to tell
// whether a copy kept on the phone from an earlier visit is still the file as it is now. Runs before `npm run dev`, and before the checks in `npm test` and
// `npm run build`, so the list in a build is always the folder as it is.
//   node scripts/track-files.mjs
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as prettier from 'prettier';

/** The four tracks' art folders in public/ (src/main.ts, TRACK_FOLDER, names the track each belongs to). */
export const TRACK_FOLDERS = ['alpine', 'area-fifty-fun', 'coral-city', 'downpour'];
/**
 * The kart models (public/models: the full copies, and the phone copies, far-away copies and race wheels in their
 * folders). The game fetches these one at a time as karts are needed, never the folder whole.
 */
export const KART_FOLDER = 'models';
/**
 * Files in those folders that no track asks for, so a phone is not sent them: Area Fifty-Fun's specimen tank was
 * replaced by the specimen window, which is built in code, and Coral City's manifest is a note for the asset scripts.
 */
export const NOT_LOADED = ['area-fifty-fun/props/specimen-tank.glb', 'coral-city/manifest.json'];
export const TRACK_FILES_PATH = 'src/tracks/trackFiles.json';

const walk = (dir, under = '') =>
  readdirSync(join(dir, under), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) =>
      e.name.startsWith('.') ? [] : e.isDirectory() ? walk(dir, under + e.name + '/') : [under + e.name],
    );

/**
 * Every track folder's files: { folder: { 'props/yeti.glb': [bytes, version] } }. The version is the first four bytes
 * of the file's SHA-256 as a number: a file that changes gets a new one, so a kept copy of the old file is not used.
 */
export function scanTrackFiles(root) {
  const out = {};
  for (const folder of [...TRACK_FOLDERS, KART_FOLDER]) {
    const dir = join(root, 'public', folder);
    out[folder] = Object.fromEntries(
      walk(dir)
        .filter((f) => !NOT_LOADED.includes(folder + '/' + f))
        .map((f) => {
          const data = readFileSync(join(dir, f));
          return [f, [data.length, createHash('sha256').update(data).digest().readUInt32BE(0)]];
        }),
    );
  }
  return out;
}

/** The list as the file holds it: in Prettier's style, so writing it again never fails the format check. */
export async function trackFilesText(root, table) {
  const file = join(root, TRACK_FILES_PATH);
  return prettier.format(JSON.stringify(table), { ...(await prettier.resolveConfig(file)), filepath: file });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const table = scanTrackFiles(root);
  writeFileSync(join(root, TRACK_FILES_PATH), await trackFilesText(root, table));
  for (const [folder, files] of Object.entries(table)) {
    const bytes = Object.values(files).reduce((a, [size]) => a + size, 0);
    console.log(`track files: ${folder} ${Object.keys(files).length} file(s), ${(bytes / 1048576).toFixed(2)} MB`);
  }
}
