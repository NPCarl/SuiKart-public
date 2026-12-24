// Downloads the race-track songs listed in scripts/music-sources.json, cuts the looping part
// out of each (whole MP3 frames, so nothing is re-encoded and nothing needs installing) and
// writes it to public/audio/music/<name>.mp3, where it replaces the built-in stand-in.
//
//   npm run music:pull                          every song, the take marked "use"
//   npm run music:pull -- music-coral-city      only this one
//   npm run music:pull -- --list                show every song and its takes
//
// Where each song repeats is fixed in src/audio/catalog.ts (MUSIC[name].loop); this script
// checks the file it writes matches it, so a song can never loop in the wrong place.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MUSIC, AUDIO_EXTENSIONS, MAX_MUSIC_BYTES } from '../src/audio/catalog.ts';
import { scanAudio, writeManifest } from './audio-manifest.mjs';
import { cutMp3 } from './mp3-cut.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Where a take's loop lands in the installed file, given the source's sample rate and frame size. */
export function loopInFile(take, lead, rate = 44100, spf = 1152) {
  const startSec = (Math.max(0, Math.floor(((take.cut[0] - lead) * rate) / spf)) * spf) / rate;
  return { start: take.cut[0] - startSec, end: take.cut[1] - startSec };
}

/** The take in play for a song, or an error saying what is wrong with the entry. */
export function takeInUse(name, song) {
  const take = song.takes[(song.use ?? 1) - 1];
  if (!take) throw new Error(name + ': take ' + song.use + ' does not exist');
  if (!take.cut) throw new Error(name + ': take ' + song.use + ' has no loop cut (it was rejected or never measured)');
  return take;
}

/** Cuts one downloaded song. Returns the bytes to install; throws if anything does not add up. */
export function buildSong(name, take, source, lead, tail) {
  const def = MUSIC[name];
  if (!def) throw new Error('not a song in src/audio/catalog.ts');
  if (take.sha256 && sha256(source) !== take.sha256)
    throw new Error(
      'the downloaded file is not the one that was measured (checksum differs); the loop points would be wrong',
    );
  const cut = cutMp3(source, take.cut[0], take.cut[1], lead, tail);
  const loop = { start: take.cut[0] - cut.startSec, end: take.cut[1] - cut.startSec };
  if (!def.loop || Math.abs(def.loop.start - loop.start) > 0.0005 || Math.abs(def.loop.end - loop.end) > 0.0005)
    throw new Error(
      'loop is ' +
        loop.start.toFixed(4) +
        ' to ' +
        loop.end.toFixed(4) +
        ' s in the cut file but the catalog says ' +
        (def.loop ? def.loop.start + ' to ' + def.loop.end : 'nothing') +
        '; update MUSIC["' +
        name +
        '"].loop in src/audio/catalog.ts',
    );
  if (loop.end + 0.05 > (cut.frameCount * cut.spf) / cut.rate) throw new Error('the song ends before the loop does');
  if (cut.bytes.length > MAX_MUSIC_BYTES)
    throw new Error(
      'comes to ' + (cut.bytes.length / 1e6).toFixed(2) + ' MB, over the ' + MAX_MUSIC_BYTES / 1e6 + ' MB limit',
    );
  if (take.installedSha256 && sha256(cut.bytes) !== take.installedSha256)
    throw new Error('the cut file differs from the one that was tested (checksum differs)');
  return { bytes: cut.bytes, loop, seconds: (cut.frameCount * cut.spf) / cut.rate };
}

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('download failed: HTTP ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  const root = process.cwd(),
    args = process.argv.slice(2);
  const sources = JSON.parse(readFileSync(join(root, 'scripts/music-sources.json'), 'utf8'));
  const lead = sources.lead ?? 0.5,
    tail = sources.tail ?? 0.5;
  if (args.includes('--list')) {
    for (const [name, s] of Object.entries(sources.songs)) {
      console.log(name + '  (' + (MUSIC[name]?.label ?? 'not in the catalog') + ')');
      s.takes.forEach((t, i) =>
        console.log(
          '  ' + (i + 1 === (s.use ?? 1) ? '*' : ' ') + ' take ' + (i + 1) + ': ' + t.note + '\n      ' + t.url,
        ),
      );
    }
    return;
  }
  const picks = args.filter((a) => !a.startsWith('--'));
  for (const p of picks)
    if (!sources.songs[p]) throw new Error('Unknown song "' + p + '". Run with --list to see the names.');
  const names = picks.length ? picks : Object.keys(sources.songs);
  const dir = join(root, 'public/audio/music');
  mkdirSync(dir, { recursive: true });
  const rows = {},
    failed = [];
  for (const name of names) {
    try {
      const s = sources.songs[name],
        take = takeInUse(name, s);
      const r = buildSong(name, take, await download(take.url), lead, tail);
      // One format per name: a leftover wav/ogg of the same song would fail the asset check.
      for (const ext of AUDIO_EXTENSIONS)
        if (ext !== 'mp3' && existsSync(join(dir, name + '.' + ext))) unlinkSync(join(dir, name + '.' + ext));
      writeFileSync(join(dir, name + '.mp3'), r.bytes);
      rows[name] = {
        take: (s.use ?? 1) + ' of ' + s.takes.length,
        MB: +(r.bytes.length / 1e6).toFixed(2),
        'loop (s)': (r.loop.end - r.loop.start).toFixed(1),
        bars: take.bars,
        bpm: take.bpm,
      };
    } catch (err) {
      failed.push(name + ': ' + err.message);
    }
  }
  const { manifest } = scanAudio(root);
  writeManifest(root, manifest);
  console.table(rows);
  console.log(
    Object.keys(rows).length +
      ' song(s) installed in public/audio/music/. Commit public/audio and push: deploys build from GitHub.',
  );
  for (const f of failed) console.error('FAILED ' + f);
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
