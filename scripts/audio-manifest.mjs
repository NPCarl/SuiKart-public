// Lists the sound files in public/audio/{sfx,music} into public/audio/manifest.json,
// which the game reads at start-up to know which real files replace the built-in
// placeholders. Runs automatically before `npm run dev` and `npm run build`. Each file also gets a version, a number
// that changes when its contents do, so the game can tell whether the copy of a sound it kept on the device on an
// earlier visit is still the file as it is now (src/audio/soundBank.ts).
//   node scripts/audio-manifest.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AUDIO_EXTENSIONS } from '../src/audio/catalog.ts';

/**
 * Scan <root>/public/audio. Returns the manifest plus anything worth warning about:
 * duplicate names (same name in two formats), files with unsupported extensions, sizes.
 */
export function scanAudio(root) {
  const manifest = { version: 1, sfx: {}, music: {}, versions: {} };
  const duplicates = [],
    ignored = [],
    files = [];
  for (const kind of ['sfx', 'music']) {
    const dir = join(root, 'public/audio', kind);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).sort()) {
      if (file.startsWith('.') || statSync(join(dir, file)).isDirectory()) continue;
      const ext = extname(file).slice(1).toLowerCase();
      const name = basename(file, extname(file));
      if (!AUDIO_EXTENSIONS.includes(ext)) {
        ignored.push(kind + '/' + file);
        continue;
      }
      if (manifest[kind][name]) {
        duplicates.push(kind + '/' + name);
        continue;
      }
      const data = readFileSync(join(dir, file));
      manifest[kind][name] = kind + '/' + file;
      // The first four bytes of the file's SHA-256, as scripts/track-files.mjs does for the tracks and karts.
      manifest.versions[kind + '/' + file] = createHash('sha256').update(data).digest().readUInt32BE(0);
      files.push({ kind, name, path: kind + '/' + file, bytes: data.length });
    }
  }
  return { manifest, duplicates, ignored, files };
}

export function writeManifest(root, manifest) {
  const dir = join(root, 'public/audio');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const { manifest, duplicates, ignored } = scanAudio(root);
  writeManifest(root, manifest);
  const n = Object.keys(manifest.sfx).length,
    m = Object.keys(manifest.music).length;
  console.log('audio manifest: ' + n + ' effect file(s), ' + m + ' song file(s)');
  for (const d of duplicates)
    console.warn('WARNING: ' + d + ' exists in more than one format; only the first is listed');
  for (const i of ignored) console.warn('WARNING: ignored ' + i + ' (supported: mp3, wav, ogg, m4a)');
}
