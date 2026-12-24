// Tests the MP3 cutter used by `npm run music:pull` on made-up MP3 files, the loop seam the
// game blends, and scripts/music-sources.json against the song catalog. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MUSIC } from '../src/audio/catalog.ts';
import { blendSeam, loopFits, SEAM_FADE } from '../src/audio/loopSeam.ts';
import { parseMp3, cutMp3 } from './mp3-cut.mjs';
import { buildSong, loopInFile, takeInUse, sha256 } from './pull-music.mjs';

const RATE = 44100,
  SPF = 1152;

/** A fake MP3: 192 kbps 44.1 kHz stereo frames whose bodies carry the frame number, so a cut can be checked frame by frame. */
function makeMp3(frames, { id3 = 0, info = false } = {}) {
  const parts = [];
  if (id3) {
    const t = new Uint8Array(10 + id3);
    t.set([0x49, 0x44, 0x33, 4, 0, 0, (id3 >> 21) & 127, (id3 >> 14) & 127, (id3 >> 7) & 127, id3 & 127]);
    t.fill(0xff, 10);
    parts.push(t);
  } // a tag full of 0xff must not be taken for frames
  const frame = (i, pad, tagged) => {
    const f = new Uint8Array(626 + pad);
    f.set([0xff, 0xfb, 0xb0 | (pad << 1), 0x00]);
    if (tagged)
      f.set([0x49, 0x6e, 0x66, 0x6f], 4 + 32); // "Info"
    else {
      f[4] = i & 127;
      f[5] = (i >> 7) & 127;
      f[6] = (i >> 14) & 127;
    }
    return f;
  };
  if (info) parts.push(frame(0, 0, true));
  // Real encoders pad some frames by a byte to hold the bit rate; 626.94 bytes a frame on average.
  let owed = 0;
  for (let i = 0; i < frames; i++) {
    owed += 0.9388;
    const pad = owed >= 1 ? 1 : 0;
    owed -= pad;
    parts.push(frame(i, pad, false));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const frameNo = (b, o) => b[o + 4] | (b[o + 5] << 7) | (b[o + 6] << 14);

// ------------------------------------------------ finding frames
{
  const p = parseMp3(makeMp3(200));
  assert.equal(p.frames.length, 200);
  assert.equal(p.rate, RATE);
  assert.equal(p.spf, SPF);
  assert.equal(p.kbps, 192);
  assert.equal(p.channels, 2);
  assert.equal(p.infoFrame, false);
  const b = makeMp3(200, { id3: 7718, info: true }),
    q = parseMp3(b);
  assert.equal(q.frames.length, 200, 'the tag and the Info frame are not audio');
  assert.equal(q.infoFrame, true);
  assert.equal(frameNo(b, q.frames[0].o), 0);
  assert.equal(frameNo(b, q.frames[199].o), 199);
  const short = b.subarray(0, b.length - 100);
  assert.equal(parseMp3(short).frames.length, 199, 'a cut-off last frame is dropped');
  assert.throws(() => parseMp3(new Uint8Array(5000)), /no MP3 audio frames/);
}
console.log('PASS: MP3 frames found (plain, with an ID3 tag and Info frame, cut off)');

// ------------------------------------------------ cutting
{
  const b = makeMp3(4000, { id3: 300, info: true }); // 104.5 s
  const c = cutMp3(b, 20, 60, 0.5, 0.5);
  const first = Math.floor((19.5 * RATE) / SPF),
    last = Math.ceil((60.5 * RATE) / SPF);
  assert.equal(c.firstFrame, first);
  assert.equal(c.frameCount, last - first);
  assert.ok(Math.abs(c.startSec - (first * SPF) / RATE) < 1e-9);
  const p = parseMp3(c.bytes);
  assert.equal(p.frames.length, last - first, 'the cut is a clean run of frames');
  assert.equal(p.infoFrame, false);
  assert.equal(frameNo(c.bytes, p.frames[0].o), first);
  assert.equal(frameNo(c.bytes, p.frames.at(-1).o), last - 1);
  for (let i = 1; i < p.frames.length; i++)
    assert.equal(frameNo(c.bytes, p.frames[i].o), first + i, 'frames stay in order with none missing');
  // The loop sits where it should in the cut: 20 s of the source is 20 - startSec in the file.
  assert.ok(
    20 - c.startSec >= 0.5 && 20 - c.startSec < 0.5 + SPF / RATE,
    'lead-in is half a second, rounded down to a frame',
  );
  const head = cutMp3(b, 0.05, 10, 0.5, 0.5);
  assert.equal(head.firstFrame, 0);
  assert.equal(head.startSec, 0, 'a loop at the very start keeps the start');
  const end = cutMp3(b, 90, 104.4, 0.5, 0.5);
  assert.equal(end.firstFrame + end.frameCount, 4000, 'a loop at the very end stops at the last frame');
  assert.throws(() => cutMp3(b, 200, 210), /outside the song/);
}
console.log('PASS: MP3 cut keeps whole frames, in order, with the lead-in and tail');

// ------------------------------------------------ the seam the game blends
{
  const n = RATE * 4,
    make = () => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * 0.5 + (i > RATE * 3 ? 0.3 : 0));
  const L = make(),
    R = make(),
    before = make(),
    a = RATE,
    z = RATE * 3,
    x = Math.ceil(SEAM_FADE * RATE);
  assert.equal(blendSeam([L, R], RATE, 1, 3), true);
  assert.ok(Math.abs(L[a] - before[z]) < 1e-6, 'the loop start now begins where the music after the loop end began');
  assert.ok(Math.abs(L[a] - L[z - 1]) < 0.06, 'so wrapping from the end to the start has no jump');
  assert.ok(Math.abs(before[a] - before[z - 1]) > 0.25, '(there was one before)');
  assert.equal(L[a + x], before[a + x], 'only the fade is touched');
  assert.equal(L[a - 1], before[a - 1]);
  assert.equal(L[z], before[z]);
  for (let i = 0; i < x; i++)
    assert.ok(
      Math.abs(L[a + i]) <= Math.max(Math.abs(before[a + i]), Math.abs(before[z + i])) + 1e-6,
      'the blend is never louder than its two sources',
    );
  assert.deepEqual(R, L);
  const untouched = make();
  assert.equal(blendSeam([untouched], RATE, 1, 4), false, 'no room after the end');
  assert.equal(blendSeam([untouched], RATE, -1, 3), false);
  assert.equal(blendSeam([untouched], RATE, 2, 2.5), false, 'too short to be a song');
  assert.equal(blendSeam([], RATE, 1, 3), false);
  assert.deepEqual(untouched, before, 'a region that does not fit changes nothing');
  assert.equal(loopFits(n, RATE, 1, 3), true);
  assert.equal(loopFits(n, RATE, 1, 3.999), false);
}
console.log('PASS: loop seam blend');

// ------------------------------------------------ sources agree with the catalog
const sources = JSON.parse(readFileSync(new URL('./music-sources.json', import.meta.url), 'utf8'));
const lead = sources.lead,
  tail = sources.tail;
assert.ok(lead >= 0.3, 'lead-in must cover the frames that decode wrongly at the start of a cut (60 ms measured)');
assert.ok(tail >= SEAM_FADE + 0.1, 'the file must run past the loop end for the seam blend');
for (const [name, def] of Object.entries(MUSIC)) {
  if (def.track === 'menu') {
    assert.equal(def.loop, undefined, 'the menu song is a finished loop file');
    continue;
  }
  assert.ok(sources.songs[name], name + ': a track song with no entry in scripts/music-sources.json');
}
for (const [name, song] of Object.entries(sources.songs)) {
  const def = MUSIC[name];
  assert.ok(def, name + ': not a song in src/audio/catalog.ts');
  const take = takeInUse(name, song);
  assert.match;
  assert.ok(
    take.sha256?.length === 64 && take.installedSha256?.length === 64,
    name + ': needs the checksums of the measured file and of the cut',
  );
  const loop = loopInFile(take, lead);
  assert.ok(def.loop, name + ': the catalog has no loop for it');
  assert.ok(
    Math.abs(def.loop.start - loop.start) < 0.0005 && Math.abs(def.loop.end - loop.end) < 0.0005,
    name +
      ': catalog loop ' +
      def.loop.start +
      '..' +
      def.loop.end +
      ' does not match the cut (' +
      loop.start.toFixed(4) +
      '..' +
      loop.end.toFixed(4) +
      ')',
  );
  assert.equal(def.bpm, take.bpm);
  assert.equal(def.bars, take.bars);
  const want = (take.bars * 240) / take.bpm;
  assert.ok(
    Math.abs(loop.end - loop.start - want) < 0.002,
    name +
      ': loop is ' +
      (loop.end - loop.start).toFixed(4) +
      ' s, ' +
      take.bars +
      ' bars at ' +
      take.bpm +
      ' BPM is ' +
      want.toFixed(4),
  );
  assert.equal(take.bars % 8, 0, name + ': loop whole 8-bar phrases');
  assert.ok(loop.start >= 0.05 && loop.start < lead + 0.03, name + ': loop should start just after the lead-in');
}
console.log(
  'PASS: ' +
    Object.keys(sources.songs).length +
    ' track songs: sources, catalog loop points, tempo and bar counts agree',
);

// ------------------------------------------------ building a song from a download
{
  const name = 'music-area-fifty-fun',
    take = { ...takeInUse(name, sources.songs[name]) };
  const fake = makeMp3(5878, { id3: 7718 });
  delete take.sha256;
  delete take.installedSha256;
  const r = buildSong(name, take, fake, lead, tail);
  assert.ok(
    Math.abs(r.loop.start - MUSIC[name].loop.start) < 0.0005 && Math.abs(r.loop.end - MUSIC[name].loop.end) < 0.0005,
  );
  assert.ok(r.seconds > r.loop.end + 0.4 && r.seconds < r.loop.end + 0.6, 'half a second of tail after the loop');
  assert.ok(r.bytes.length < fake.length * 0.4, 'only the loop is kept');
  assert.throws(
    () => buildSong(name, { ...take, sha256: '0'.repeat(64) }, fake, lead, tail),
    /not the one that was measured/,
  );
  assert.throws(
    () => buildSong(name, { ...take, installedSha256: '0'.repeat(64) }, fake, lead, tail),
    /differs from the one that was tested/,
  );
  assert.throws(() => buildSong(name, { ...take, cut: [1, 55.865] }, fake, lead, tail), /catalog says/);
  assert.throws(() => buildSong(name, take, makeMp3(2000), lead, tail), /ends before the loop/);
  assert.throws(() => buildSong('music-nope', take, fake, lead, tail), /not a song/);
  assert.throws(
    () => takeInUse('music-downpour-drift', { use: 1, takes: sources.songs['music-downpour-drift'].takes }),
    /no loop cut/,
  );
  assert.equal(
    sha256(new Uint8Array([97, 98, 99])),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
}
console.log('PASS: song build checks (checksums, catalog mismatch, short file)');
