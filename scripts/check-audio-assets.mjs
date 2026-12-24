// Sanity-checks the sound files in public/audio. Every sound is optional at
// runtime (a built-in placeholder plays instead), so a missing file is only an INFO
// line. A file that IS present must have a known name, be one format, and be light.
import assert from 'node:assert/strict';
import { SFX, MUSIC, MAX_SFX_BYTES, MAX_MUSIC_BYTES, MAX_AUDIO_TOTAL_BYTES } from '../src/audio/catalog.ts';
import { scanAudio } from './audio-manifest.mjs';

const root = process.cwd();
const { manifest, duplicates, ignored, files } = scanAudio(root);

assert.deepEqual(duplicates, [], 'Same sound present in two formats, keep one: ' + duplicates.join(', '));
assert.deepEqual(ignored, [], 'Unsupported audio file type (use mp3, wav, ogg or m4a): ' + ignored.join(', '));

let total = 0;
for (const f of files) {
  const known = f.kind === 'sfx' ? SFX : MUSIC;
  assert.ok(
    known[f.name],
    'Unknown ' +
      (f.kind === 'sfx' ? 'effect' : 'song') +
      ' file name "' +
      f.name +
      '" (' +
      f.path +
      '). ' +
      'Valid names: ' +
      Object.keys(known).join(', '),
  );
  const cap = f.kind === 'sfx' ? MAX_SFX_BYTES : MAX_MUSIC_BYTES;
  assert.ok(f.bytes > 0, 'Empty audio file: ' + f.path);
  assert.ok(
    f.bytes <= cap,
    f.path +
      ' is ' +
      (f.bytes / 1e6).toFixed(2) +
      'MB, over the ' +
      cap / 1e6 +
      'MB limit; export it smaller (mp3 is fine)',
  );
  total += f.bytes;
}
assert.ok(
  total <= MAX_AUDIO_TOTAL_BYTES,
  'Audio payload must stay under ' + MAX_AUDIO_TOTAL_BYTES / 1e6 + 'MB, is ' + (total / 1e6).toFixed(1) + 'MB',
);

const missingSfx = Object.keys(SFX).filter((n) => !manifest.sfx[n]);
const missingMusic = Object.keys(MUSIC).filter((n) => !manifest.music[n]);
if (missingSfx.length)
  console.log('INFO: ' + missingSfx.length + ' effect(s) still use placeholders: ' + missingSfx.join(', '));
if (missingMusic.length)
  console.log('INFO: ' + missingMusic.length + ' song(s) still use placeholders: ' + missingMusic.join(', '));
// Generated sounds whose chosen take (scripts/sfx-sources.json) is not the file in the repo: the game still plays the
// old take, or the code-made stand-in, until someone runs the pull (2026-11-24: the boost pad's round 5 take and
// Sno-Fi's water, ice and groomer sounds had never been pulled).
{
  const { readFileSync, existsSync } = await import('node:fs');
  const sources = JSON.parse(readFileSync(root + '/scripts/sfx-sources.json', 'utf8')).sounds ?? {};
  const installed = existsSync(root + '/scripts/sfx-installed.json')
    ? (JSON.parse(readFileSync(root + '/scripts/sfx-installed.json', 'utf8')).installed ?? {})
    : {};
  const stale = Object.entries(sources)
    .filter(([name, s]) => {
      const t = s.takes?.[(s.use ?? 1) - 1];
      return t && (!manifest.sfx[name] || installed[name] !== t.url);
    })
    .map(([n]) => n);
  if (stale.length)
    console.log(
      'WARN: ' +
        stale.length +
        ' sound(s) are not the chosen take yet. On a machine that can reach the sound host, run: npm run sfx:pull -- ' +
        stale.join(' '),
    );
}
console.log(
  'PASS: audio files, ' +
    (Object.keys(SFX).length - missingSfx.length) +
    '/' +
    Object.keys(SFX).length +
    ' effects and ' +
    (Object.keys(MUSIC).length - missingMusic.length) +
    '/' +
    Object.keys(MUSIC).length +
    ' songs from files, ' +
    (total / 1e6).toFixed(2) +
    'MB',
);
