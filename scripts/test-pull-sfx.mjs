// Tests the clean-up used by `npm run sfx:pull` (scripts/pull-sfx.mjs) on made-up WAV
// files, and checks scripts/sfx-sources.json against the sound catalog. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SFX } from '../src/audio/catalog.ts';
import {
  decodeWav,
  encodeWav,
  cleanOneShot,
  cleanLoop,
  liftQuiet,
  loudestDb,
  TARGET_PEAK,
  LOUDNESS_FLOOR_DB,
  MAX_LIFT_DB,
  resample,
} from './pull-sfx.mjs';

const RATE = 44100,
  TAU = Math.PI * 2;
const peak = (a) => {
  let m = 0;
  for (const x of a) m = Math.max(m, Math.abs(x));
  return m;
};

/** Builds a WAV by hand in the given encoding so the decoder is tested against known samples. */
function makeWav(
  samples,
  { bits = 16, float = false, channels = 1, extensible = false, streamed = false, junk = false } = {},
) {
  const bytesPer = bits >> 3,
    dataLen = samples.length * bytesPer * channels;
  const fmtLen = extensible ? 40 : 16,
    junkLen = junk ? 8 + 5 + 1 : 0; // an odd-sized chunk plus its pad byte
  const out = new Uint8Array(12 + 8 + fmtLen + junkLen + 8 + dataLen),
    v = new DataView(out.buffer);
  const put = (o, s) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  let o = 0;
  put(o, 'RIFF');
  v.setUint32(o + 4, out.length - 8, true);
  put(o + 8, 'WAVE');
  o += 12;
  put(o, 'fmt ');
  v.setUint32(o + 4, fmtLen, true);
  v.setUint16(o + 8, extensible ? 0xfffe : float ? 3 : 1, true);
  v.setUint16(o + 10, channels, true);
  v.setUint32(o + 12, RATE, true);
  v.setUint32(o + 16, RATE * bytesPer * channels, true);
  v.setUint16(o + 20, bytesPer * channels, true);
  v.setUint16(o + 22, bits, true);
  if (extensible) {
    v.setUint16(o + 24, 22, true);
    v.setUint16(o + 26, bits, true);
    v.setUint32(o + 28, 4, true);
    v.setUint16(o + 32, float ? 3 : 1, true);
  }
  o += 8 + fmtLen;
  if (junk) {
    put(o, 'LIST');
    v.setUint32(o + 4, 5, true);
    o += junkLen;
  }
  put(o, 'data');
  v.setUint32(o + 4, streamed ? 0xffffffff : dataLen, true);
  o += 8;
  for (const s of samples)
    for (let c = 0; c < channels; c++) {
      // Stereo: put the whole signal in the mix (left = 1.5x, right = 0.5x averages back to 1x).
      const x = channels === 2 ? s * (c ? 0.5 : 1.5) : s;
      if (float && bits === 32) v.setFloat32(o, x, true);
      else if (bits === 16) v.setInt16(o, Math.round(x * 32767), true);
      else if (bits === 24) {
        const n = Math.round(x * 8388607);
        v.setUint8(o, n & 255);
        v.setUint8(o + 1, (n >> 8) & 255);
        v.setInt8(o + 2, n >> 16);
      } else if (bits === 32) v.setInt32(o, Math.round(x * 2147483647), true);
      else if (bits === 8) v.setUint8(o, Math.round(x * 127) + 128);
      o += bytesPer;
    }
  return out;
}

// ------------------------------------------------ decoding
const ramp = Float32Array.from({ length: 2000 }, (_, i) => 0.5 * Math.sin((TAU * 440 * i) / RATE));
for (const [label, opts, tol] of [
  ['16-bit mono', {}, 1e-4],
  ['16-bit stereo', { channels: 2 }, 1e-4],
  ['24-bit', { bits: 24 }, 1e-5],
  ['32-bit int', { bits: 32 }, 1e-6],
  ['32-bit float', { bits: 32, float: true }, 1e-7],
  ['8-bit', { bits: 8 }, 0.01],
  ['extensible 16-bit', { extensible: true }, 1e-4],
  ['extensible float', { bits: 32, float: true, extensible: true }, 1e-7],
  ['streamed length', { streamed: true }, 1e-4],
  ['extra chunk before data', { junk: true }, 1e-4],
]) {
  const d = decodeWav(makeWav(ramp, opts));
  assert.equal(d.rate, RATE, label + ': rate');
  assert.equal(d.samples.length, ramp.length, label + ': length');
  for (let i = 0; i < ramp.length; i++)
    assert.ok(
      Math.abs(d.samples[i] - ramp[i]) <= tol,
      label + ': sample ' + i + ' off by ' + Math.abs(d.samples[i] - ramp[i]),
    );
}
assert.throws(
  () => decodeWav(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
  /MP3/,
  'an MP3 is named as one',
);
assert.throws(() => decodeWav(new Uint8Array(64)), /not a WAV/, 'junk is refused');
// Round trip through our own writer.
const back = decodeWav(encodeWav(ramp, RATE));
for (let i = 0; i < ramp.length; i++) assert.ok(Math.abs(back.samples[i] - ramp[i]) < 1e-4, 'round trip sample ' + i);
console.log('PASS: WAV decoding (10 encodings) and writing');

// ------------------------------------------------ one-shots
// 0.2 s of silence, a 0.3 s decaying blip, 0.5 s of silence, quiet overall.
const blip = new Float32Array(RATE);
for (let i = 0; i < 0.3 * RATE; i++)
  blip[Math.round(0.2 * RATE) + i] = 0.2 * Math.sin((TAU * 800 * i) / RATE) * Math.exp(-i / (RATE * 0.05));
const one = cleanOneShot(blip, RATE);
const secs = one.samples.length / RATE;
assert.ok(Math.abs(one.cutStart - 0.2) < 0.01, 'leading silence cut, got ' + one.cutStart.toFixed(3));
assert.ok(secs > 0.15 && secs < 0.36, 'trailing silence cut, length ' + secs.toFixed(3));
assert.ok(Math.abs(peak(one.samples) - TARGET_PEAK) < 1e-3, 'levelled to the target peak');
assert.ok(one.samples[0] === 0, 'starts at zero (no click)');
assert.ok(one.samples[one.samples.length - 1] === 0, 'ends at zero (no click)');
assert.equal(one.capped, false);
const capped = cleanOneShot(blip, RATE, { maxSeconds: 0.1 });
assert.ok(Math.abs(capped.samples.length / RATE - 0.1) < 0.001 && capped.capped, 'length cap');
assert.ok(capped.samples[capped.samples.length - 1] === 0, 'capped sound still ends at zero');
// A sound that fills the whole file is left whole.
const full = cleanOneShot(
  Float32Array.from({ length: RATE / 2 }, (_, i) => 0.7 * Math.sin((TAU * 300 * i) / RATE)),
  RATE,
);
assert.ok(full.samples.length >= RATE / 2 - 2, 'nothing cut from a full-length sound');
// A DC offset must not be mistaken for sound.
const offset = cleanOneShot(
  blip.map((x) => x + 0.05),
  RATE,
);
assert.ok(Math.abs(offset.samples.length - one.samples.length) < RATE * 0.02, 'DC offset removed before trimming');
assert.throws(() => cleanOneShot(new Float32Array(1000), RATE), /silent/);
assert.equal(one.lifted, 0, 'a sound of ordinary loudness is not lifted');
// A sound that is one sharp spike and little else: levelled by peak alone it is far too quiet to hear in a race.
const spiky = new Float32Array(Math.round(0.3 * RATE));
for (let i = 0; i < spiky.length; i++) spiky[i] = 0.1 * Math.sin((TAU * 900 * i) / RATE) * Math.exp(-i / (RATE * 0.08));
for (let i = 0; i < 40; i++) spiky[Math.round(0.1 * RATE) + i] += (i % 2 ? -1 : 1) * 0.9 * Math.exp(-i / 8);
const pop = cleanOneShot(spiky, RATE),
  plain = cleanOneShot(spiky, RATE, { quiet: true });
assert.ok(
  loudestDb(plain.samples, RATE) < LOUDNESS_FLOOR_DB - 4,
  'the test sound really is quiet when only its peak is levelled',
);
assert.equal(plain.lifted, 0, 'a sound marked quiet is left alone');
assert.ok(
  pop.lifted > 4 && pop.lifted <= MAX_LIFT_DB + 0.5,
  'the quiet sound is lifted, by ' + pop.lifted.toFixed(1) + ' dB',
);
assert.ok(
  Math.abs(loudestDb(pop.samples, RATE) - LOUDNESS_FLOOR_DB) < 1,
  'up to the floor, got ' + loudestDb(pop.samples, RATE).toFixed(1) + ' dB',
);
assert.ok(peak(pop.samples) <= TARGET_PEAK + 1e-6, 'without going over the peak');
assert.ok(pop.samples[0] === 0 && pop.samples[pop.samples.length - 1] === 0, 'and still starts and ends at zero');
assert.equal(pop.samples.length, plain.samples.length, 'lifting does not change the length');
// Lifting twice does nothing more: files already lifted can be run through again.
const again = Float32Array.from(pop.samples);
assert.ok(Math.abs(liftQuiet(again, RATE)) < 0.3, 'lifting is stable');
console.log('PASS: one-shot trim, cap, fades, level and the lift for too-quiet sounds');

// ------------------------------------------------ loops
const seamJump = (a) => Math.abs(a[a.length - 1] - a[0]);
const maxStep = (a) => {
  let m = 0;
  for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1]));
  return m;
};
// Whole cycles: already seamless, must come back untouched in length.
const clean = Float32Array.from(
  { length: RATE },
  (_, i) => 0.4 * Math.sin((TAU * 220 * i) / RATE) + 0.2 * Math.sin((TAU * 330 * i) / RATE),
);
const l1 = cleanLoop(clean, RATE);
assert.equal(l1.crossfaded, false, 'a seamless loop is left alone');
assert.equal(l1.samples.length, clean.length, 'a seamless loop keeps its length');
assert.ok(Math.abs(peak(l1.samples) - TARGET_PEAK) < 1e-3, 'loop levelled');
// A loop cut at the wrong place: the end does not meet the start.
const broken = Float32Array.from(
  { length: Math.round(RATE * 1.013) },
  (_, i) => 0.5 * Math.sin((TAU * 97.3 * i) / RATE + 1.1),
);
assert.ok(seamJump(broken) > 3 * maxStep(broken), 'test loop really is broken');
const l2 = cleanLoop(broken, RATE);
assert.equal(l2.crossfaded, true, 'a broken seam is crossfaded');
assert.ok(seamJump(l2.samples) <= 1.5 * maxStep(l2.samples), 'no jump left at the seam');
assert.ok(
  l2.samples.length < broken.length && l2.samples.length > broken.length - RATE * 0.06,
  'crossfade costs at most 50 ms',
);
// Silence at the ends would be a gap on every repeat.
const padded = new Float32Array(RATE * 2);
padded.set(clean, RATE / 2);
const l3 = cleanLoop(padded, RATE);
assert.ok(l3.crossfaded && l3.silence > 0.9, 'padding silence found');
assert.ok(
  l3.samples.length <= clean.length && l3.samples.length > clean.length - RATE * 0.06,
  'padding silence removed',
);
assert.ok(seamJump(l3.samples) <= 1.5 * maxStep(l3.samples), 'no jump after removing the padding');
console.log('PASS: loop seam check, crossfade and padding removal');
{
  // A lower rate (sfx-sources.json `rate`): half the samples, the same tone, and a loop still meets itself.
  const from = 44100,
    to = 22050,
    f = 220,
    n = from * 2;
  const sine = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * f * i) / from) * 0.8);
  const out = resample(sine, from, to, true);
  assert.equal(out.length, n / 2);
  let worst = 0;
  for (let i = 0; i < out.length; i++)
    worst = Math.max(worst, Math.abs(out[i] - Math.sin((2 * Math.PI * f * i) / to) * 0.8));
  assert.ok(worst < 0.01, 'the tone survives (' + worst.toFixed(4) + ')');
  assert.ok(Math.abs(out[0] - out[out.length - 1]) < 0.07, 'the loop still meets itself');
  assert.equal(resample(sine, from, from), sine, 'no change at the same rate');
  for (const [name, s] of Object.entries(
    JSON.parse(readFileSync(new URL('./sfx-sources.json', import.meta.url), 'utf8')).sounds,
  ))
    if (s.rate !== undefined) assert.ok(s.rate === 22050 || s.rate === 32000, name + ': rate is 22050 or 32000');
}
console.log('PASS: lower rates for sounds with nothing up high, loops kept seamless');

// ------------------------------------------------ the source list
const sources = JSON.parse(readFileSync(new URL('./sfx-sources.json', import.meta.url), 'utf8'));
for (const [name, s] of Object.entries(sources.sounds)) {
  assert.ok(SFX[name], 'sfx-sources.json: "' + name + '" is not a sound in src/audio/catalog.ts');
  assert.ok(Array.isArray(s.takes) && s.takes.length, name + ': no takes');
  assert.ok(
    Number.isInteger(s.use) && s.use >= 1 && s.use <= s.takes.length,
    name + ': "use" must be 1..' + s.takes.length,
  );
  for (const t of s.takes) assert.match(t.url, /^https:\/\/.+\.wav$/, name + ': takes must be https .wav links');
  if (s.maxSeconds !== undefined) assert.ok(!SFX[name].loop && s.maxSeconds > 0.03, name + ': odd maxSeconds');
  if (s.quiet !== undefined)
    assert.ok(s.quiet === true && !SFX[name].loop, name + ': "quiet" is true or left out, and only for one-shots');
}
const urls = [
  ...Object.values(sources.sounds).flatMap((s) => s.takes.map((t) => t.url)),
  ...Object.values(sources.parked).map((p) => p.url),
];
assert.equal(new Set(urls).size, urls.length, 'sfx-sources.json: the same link is listed twice');
for (const [name, p] of Object.entries(sources.parked)) {
  assert.ok(!SFX[name], 'sfx-sources.json: parked "' + name + '" now has a slot; move it under "sounds"');
  assert.match(p.url, /^https:\/\/.+\.wav$/, name + ': must be an https .wav link');
}
console.log(
  'PASS: sfx-sources.json, ' +
    Object.keys(sources.sounds).length +
    ' of ' +
    Object.keys(SFX).length +
    ' effects have a real take, ' +
    Object.keys(sources.parked).length +
    ' parked',
);
