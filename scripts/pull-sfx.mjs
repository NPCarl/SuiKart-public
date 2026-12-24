// Downloads the real sound effects listed in scripts/sfx-sources.json, cleans each one
// up and installs it as public/audio/sfx/<name>.wav, where it replaces the built-in
// placeholder of the same name. Pure Node: no ffmpeg or other tools needed.
//
//   npm run sfx:pull                      every sound, the take marked "use"
//   npm run sfx:pull -- engine-loop=2     switch engine-loop to take 2 (saved) and pull it
//   npm run sfx:pull -- turbo impact      only these
//   npm run sfx:pull -- --list            show every sound and its takes
//   npm run sfx:pull -- --parked          sounds with no slot in the game yet, into
//                                         art-source/audio/parked/ for listening
//
// Clean-up per sound. One-shots: silence trimmed off both ends, optional length cap,
// short fades so nothing clicks, levelled to the same peak, and a sound that is still far
// quieter than the rest (one sharp spike and little else) lifted. Loops: never trimmed in the
// middle; if the end does not meet the start cleanly the seam is crossfaded.
// Everything is written as 16-bit mono WAV (no MP3 padding, so loops and short cues are exact).
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SFX, AUDIO_EXTENSIONS, MAX_SFX_BYTES } from '../src/audio/catalog.ts';
import { scanAudio, writeManifest } from './audio-manifest.mjs';

/** Peak every installed sound is levelled to (about -1 dBFS). catalog.ts `gain` sets the mix. */
export const TARGET_PEAK = 0.89;

// ------------------------------------------------------------------ WAV in / out
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** Any plain PCM or float WAV -> {rate, samples: mono Float32Array in -1..1}. */
export function decodeWav(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 12 || tag(b, 0) !== 'RIFF' || tag(b, 8) !== 'WAVE') {
    const isMp3 = tag(b, 0).startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    throw new Error(
      isMp3 ? 'this is an MP3, not a WAV' : 'not a WAV file (starts "' + tag(b, 0).replace(/[^\x20-\x7e]/g, '?') + '")',
    );
  }
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let fmt = null,
    dataAt = -1,
    dataLen = 0;
  for (let o = 12; o + 8 <= b.length;) {
    const id = tag(b, o);
    let size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      const channels = v.getUint16(body + 2, true),
        rate = v.getUint32(body + 4, true),
        bits = v.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE: real format in the sub-format
      fmt = { format, channels, rate, bits };
    } else if (id === 'data') {
      // Streamed files leave the length as 0 or all ones: take the rest of the file.
      if (size === 0 || size === 0xffffffff || body + size > b.length) size = b.length - body;
      dataAt = body;
      dataLen = size;
      break;
    }
    o = body + size + (size & 1);
  }
  if (!fmt) throw new Error('WAV has no format chunk');
  if (dataAt < 0) throw new Error('WAV has no audio data');
  const { format, channels, rate, bits } = fmt;
  if (!channels || !rate) throw new Error('WAV header is broken (channels ' + channels + ', rate ' + rate + ')');
  const bytesPer = bits >> 3,
    frame = bytesPer * channels,
    n = Math.floor(dataLen / frame);
  let read;
  if (format === 1 && bits === 8) read = (o) => (v.getUint8(o) - 128) / 128;
  else if (format === 1 && bits === 16) read = (o) => v.getInt16(o, true) / 32768;
  else if (format === 1 && bits === 24)
    read = (o) => ((v.getInt8(o + 2) << 16) | (v.getUint8(o + 1) << 8) | v.getUint8(o)) / 8388608;
  else if (format === 1 && bits === 32) read = (o) => v.getInt32(o, true) / 2147483648;
  else if (format === 3 && bits === 32) read = (o) => v.getFloat32(o, true);
  else if (format === 3 && bits === 64) read = (o) => v.getFloat64(o, true);
  else throw new Error('unsupported WAV encoding (format ' + format + ', ' + bits + ' bit)');
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const at = dataAt + i * frame;
    for (let c = 0; c < channels; c++) s += read(at + c * bytesPer);
    samples[i] = s / channels;
  }
  return { rate, samples, channels, bits };
}

/** Mono Float32Array -> 16-bit PCM WAV bytes. */
export function encodeWav(samples, rate) {
  const out = new Uint8Array(44 + samples.length * 2),
    v = new DataView(out.buffer);
  const put = (o, s) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  put(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  put(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++)
    v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  return out;
}

// ------------------------------------------------------------------ clean-up
const peakOf = (a) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Math.abs(a[i]);
    if (x > m) m = x;
  }
  return m;
};
function removeDc(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  const mean = s / (a.length || 1),
    out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] - mean;
  return out;
}
function level(a) {
  const p = peakOf(a);
  if (p < 1e-4) throw new Error('the file is silent');
  const g = TARGET_PEAK / p;
  for (let i = 0; i < a.length; i++) a[i] *= g;
  return a;
}
/**
 * Levelling by peak alone leaves a sound that is one sharp spike and little else (a bubble pop, a twig snap)
 * far quieter than the rest: in a race it is not heard at all. A one-shot whose loudest tenth of a second is
 * under LOUDNESS_FLOOR_DB is lifted to it, by at most MAX_LIFT_DB, with the spike rounded off under the same
 * peak instead of clipping. Sounds already above the floor are not touched.
 */
export const LOUDNESS_FLOOR_DB = -16,
  MAX_LIFT_DB = 12;
/** Loudness (dBFS, RMS) of the loudest tenth of a second of a sound. */
export function loudestDb(a, rate) {
  const win = Math.min(a.length, Math.round(0.1 * rate)),
    hop = Math.max(1, win >> 2);
  const cs = new Float64Array(a.length + 1);
  for (let i = 0; i < a.length; i++) cs[i + 1] = cs[i] + a[i] * a[i];
  let best = 0;
  for (let i = 0; i + win <= a.length; i += hop) best = Math.max(best, (cs[i + win] - cs[i]) / win);
  return 10 * Math.log10(best + 1e-12);
}
/** Lifts a too-quiet one-shot in place (see LOUDNESS_FLOOR_DB). Returns how many dB louder it came out. */
export function liftQuiet(a, rate) {
  const before = loudestDb(a, rate);
  // Below the knee nothing changes; above it the peaks are squeezed smoothly under TARGET_PEAK.
  const knee = 0.5 * TARGET_PEAK,
    room = TARGET_PEAK - knee;
  let asked = 0;
  for (let pass = 0; pass < 6; pass++) {
    const need = Math.min(LOUDNESS_FLOOR_DB - loudestDb(a, rate), MAX_LIFT_DB - asked);
    if (need < 0.2) break;
    const g = 10 ** (need / 20);
    for (let i = 0; i < a.length; i++) {
      const x = a[i] * g,
        ax = Math.abs(x);
      a[i] = ax <= knee ? x : Math.sign(x) * (knee + room * Math.tanh((ax - knee) / room));
    }
    asked += need;
  }
  return loudestDb(a, rate) - before;
}
/** First and last sample louder than `ratio` of the peak (inclusive), or null if none. */
function loudSpan(a, ratio) {
  const thr = peakOf(a) * ratio;
  let first = 0,
    last = a.length - 1;
  while (first < a.length && Math.abs(a[first]) <= thr) first++;
  if (first >= a.length) return null;
  while (last > first && Math.abs(a[last]) <= thr) last--;
  return { first, last };
}

/**
 * A one-shot: trim the silence off both ends, cap the length if asked, fade the edges,
 * level it, and lift it if it is still far quieter than the rest (not when `opts.quiet`: a sound
 * that is meant to be faint, like the menu click). Returns the samples, what was cut (seconds)
 * and how much it was lifted (dB, 0 for most).
 */
export function cleanOneShot(input, rate, opts = {}) {
  const a = removeDc(input);
  if (peakOf(a) < 1e-4) throw new Error('the file is silent');
  // Start where it first reaches 1% of the peak (keeping 4 ms before it for soft attacks);
  // end where it last reaches 0.4% (keeping 25 ms after it for the tail).
  const head = loudSpan(a, 0.01),
    tail = loudSpan(a, 0.004);
  const from = Math.max(0, head.first - Math.round(0.004 * rate));
  let to = Math.min(a.length, tail.last + 1 + Math.round(0.025 * rate));
  let capped = false;
  if (opts.maxSeconds && to - from > opts.maxSeconds * rate) {
    to = from + Math.round(opts.maxSeconds * rate);
    capped = true;
  }
  const out = a.slice(from, to);
  const fadeIn = Math.min(out.length >> 1, Math.round(0.002 * rate));
  // A capped sound is cut mid-air, so it gets a longer fade than a natural ending.
  const fadeOut = Math.min(out.length >> 1, Math.round((capped ? 0.04 : 0.012) * rate));
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) out[out.length - 1 - i] *= i / fadeOut;
  level(out);
  const lifted = opts.quiet ? 0 : liftQuiet(out, rate);
  return { samples: out, cutStart: from / rate, cutEnd: (a.length - to) / rate, capped, lifted };
}

/**
 * A loop: keep it whole. Silence at either end is cut (it would be a gap on every repeat);
 * then, if the last sample does not flow into the first, the end is crossfaded into the start.
 */
/**
 * Resamples to a lower rate (sfx-sources.json `rate`, for sounds with nothing up high: engines, hums), halving
 * their size with no audible loss. Windowed-sinc low-pass at the new Nyquist; a loop is resampled round its seam
 * (wrapping), so it still loops cleanly.
 */
export function resample(input, from, to, loop = false) {
  if (!(to > 0) || to >= from) return input;
  const ratio = from / to,
    n = Math.max(1, Math.round(input.length / ratio)),
    out = new Float32Array(n);
  const cut = (0.95 * to) / from,
    half = 24,
    len = input.length;
  const at = (i) => (loop ? input[((i % len) + len) % len] : i < 0 || i >= len ? 0 : input[i]);
  for (let k = 0; k < n; k++) {
    const c = k * ratio,
      c0 = Math.floor(c);
    let acc = 0,
      wsum = 0;
    for (let i = c0 - half * Math.ceil(ratio); i <= c0 + half * Math.ceil(ratio); i++) {
      const x = (i - c) * cut,
        win = Math.abs(i - c) / (half * ratio);
      if (win >= 1) continue;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x),
        w = 0.42 + 0.5 * Math.cos(Math.PI * win) + 0.08 * Math.cos(2 * Math.PI * win);
      acc += at(i) * sinc * w;
      wsum += sinc * w;
    }
    out[k] = wsum ? acc / wsum : 0;
  }
  return out;
}

export function cleanLoop(input, rate) {
  let a = removeDc(input);
  if (peakOf(a) < 1e-4) throw new Error('the file is silent');
  const span = loudSpan(a, 0.01);
  const gap = (span.first + (a.length - 1 - span.last)) / rate;
  let fix = gap > 0.01; // more than 10 ms of silence at the ends
  if (fix) a = a.slice(span.first, span.last + 1);
  // A clean seam jumps no further than the sound moves from one sample to the next anyway.
  let sq = 0;
  for (let i = 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    sq += d * d;
  }
  const step = Math.sqrt(sq / Math.max(1, a.length - 1));
  const jump = Math.abs(a[a.length - 1] - a[0]);
  if (jump > 4 * step + 1e-4) fix = true;
  if (fix) {
    const n = Math.min(Math.round(0.05 * rate), a.length >> 2);
    const out = new Float32Array(a.length - n);
    for (let i = 0; i < out.length; i++) {
      if (i >= n) {
        out[i] = a[i];
        continue;
      }
      const t = (((i + 0.5) / n) * Math.PI) / 2; // equal-power: the tail fades out as the head fades in
      out[i] = a[i] * Math.sin(t) + a[a.length - n + i] * Math.cos(t);
    }
    a = out;
  }
  level(a);
  return { samples: a, crossfaded: fix, seamJump: jump / (step || 1), silence: gap };
}

// ------------------------------------------------------------------ the command
async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('download failed (HTTP ' + res.status + ')');
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  const root = process.cwd();
  const sourcesPath = join(root, 'scripts/sfx-sources.json');
  const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'));
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const picks = args.filter((a) => !a.startsWith('--'));

  if (flags.has('--list')) {
    for (const [name, s] of Object.entries(sources.sounds)) {
      console.log(name + (SFX[name]?.loop ? '  (loop)' : ''));
      s.takes.forEach((t, i) =>
        console.log('  ' + (i + 1 === s.use ? '>' : ' ') + ' take ' + (i + 1) + (t.note ? '  ' + t.note : '')),
      );
    }
    console.log('\nParked (no slot in the game yet): ' + Object.keys(sources.parked ?? {}).join(', '));
    return;
  }

  const rows = [],
    failed = [];
  const fmt = (s) => s.toFixed(2) + ' s';

  if (flags.has('--parked')) {
    const dir = join(root, 'art-source/audio/parked');
    mkdirSync(dir, { recursive: true });
    for (const [name, p] of Object.entries(sources.parked ?? {})) {
      try {
        const { rate, samples } = decodeWav(await download(p.url));
        const r = p.loop ? cleanLoop(samples, rate) : cleanOneShot(samples, rate);
        writeFileSync(join(dir, name + '.wav'), encodeWav(r.samples, rate));
        rows.push([
          name,
          fmt(r.samples.length / rate),
          p.loop ? (r.crossfaded ? 'seam crossfaded' : 'seam clean') : 'ok',
        ]);
      } catch (err) {
        failed.push(name + ': ' + err.message);
      }
    }
    console.table(Object.fromEntries(rows.map(([n, len, note]) => [n, { length: len, note }])));
    console.log('Written to art-source/audio/parked/ (not used by the game).');
    for (const f of failed) console.error('FAILED ' + f);
    if (failed.length) process.exitCode = 1;
    return;
  }

  // "name=2" switches a sound to another take and remembers it.
  const wanted = [];
  let changed = false;
  for (const p of picks) {
    const [name, take] = p.split('=');
    const s = sources.sounds[name];
    if (!s) throw new Error('Unknown sound "' + name + '". Run with --list to see the names.');
    if (take !== undefined) {
      const n = Number(take);
      if (!Number.isInteger(n) || n < 1 || n > s.takes.length)
        throw new Error(name + ' has ' + s.takes.length + ' take(s); "' + take + '" is not one of them.');
      if (s.use !== n) {
        s.use = n;
        changed = true;
      }
    }
    wanted.push(name);
  }
  if (changed) writeFileSync(sourcesPath, JSON.stringify(sources, null, 1) + '\n');
  const names = wanted.length ? wanted : Object.keys(sources.sounds);

  const dir = join(root, 'public/audio/sfx');
  mkdirSync(dir, { recursive: true });
  // Which take each installed file is (check-audio-assets warns when the chosen take is not the installed one).
  const installedPath = join(root, 'scripts/sfx-installed.json');
  const installedFile = existsSync(installedPath)
    ? JSON.parse(readFileSync(installedPath, 'utf8'))
    : { about: '', installed: {} };
  const installed = (installedFile.installed ??= {});
  for (const name of names) {
    const s = sources.sounds[name],
      def = SFX[name];
    try {
      if (!def) throw new Error('not a sound in src/audio/catalog.ts');
      const take = s.takes[(s.use ?? 1) - 1];
      if (!take) throw new Error('take ' + s.use + ' does not exist');
      const { rate, samples } = decodeWav(await download(take.url));
      const r = def.loop
        ? cleanLoop(samples, rate)
        : cleanOneShot(samples, rate, { maxSeconds: s.maxSeconds, quiet: s.quiet });
      // A lower rate for sounds with nothing up high (sfx-sources.json `rate`): half the size, the same sound.
      const outRate = s.rate && s.rate < rate ? s.rate : rate;
      if (outRate !== rate) r.samples = resample(r.samples, rate, outRate, !!def.loop);
      const bytes = encodeWav(r.samples, outRate);
      if (bytes.length > MAX_SFX_BYTES)
        throw new Error(
          'comes to ' + (bytes.length / 1e6).toFixed(2) + ' MB, over the ' + MAX_SFX_BYTES / 1e6 + ' MB limit',
        );
      // One format per name: a leftover mp3/ogg of the same sound would fail the asset check.
      for (const ext of AUDIO_EXTENSIONS)
        if (ext !== 'wav' && existsSync(join(dir, name + '.' + ext))) unlinkSync(join(dir, name + '.' + ext));
      writeFileSync(join(dir, name + '.wav'), bytes);
      installed[name] = take.url;
      const note = def.loop
        ? (r.crossfaded ? 'seam crossfaded' : 'seam clean') +
          (r.silence > 0.01 ? ', ' + fmt(r.silence) + ' of silence cut' : '')
        : 'trimmed ' +
          fmt(r.cutStart) +
          ' + ' +
          fmt(r.cutEnd) +
          (r.capped ? ', capped' : '') +
          (r.lifted > 0.2 ? ', lifted ' + r.lifted.toFixed(1) + ' dB' : '');
      rows.push([
        name,
        {
          take: (s.use ?? 1) + ' of ' + s.takes.length,
          length: fmt(r.samples.length / outRate),
          kB: Math.round(bytes.length / 1000),
          note,
        },
      ]);
    } catch (err) {
      failed.push(name + ': ' + err.message);
    }
  }

  const { manifest } = scanAudio(root);
  writeManifest(root, manifest);
  installedFile.installed = Object.fromEntries(Object.entries(installed).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(installedPath, JSON.stringify(installedFile, null, 1) + '\n');
  console.table(Object.fromEntries(rows));
  console.log(
    rows.length +
      ' sound(s) installed in public/audio/sfx/. ' +
      Object.keys(manifest.sfx).length +
      ' of ' +
      Object.keys(SFX).length +
      ' effects now play from files.',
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
