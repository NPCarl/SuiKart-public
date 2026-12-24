// Make an engine's idle loop and throttle-up from its steady-throttle loop, so all three are one engine
// states inside one clip (measured on seven tries), so only the steady loop is generated; the other two are made
// here from it, the way kart games do it:
//
//   idle      the steady loop slowed to IDLE_SPEED (exactly one pass, so it still loops), through a 1400 Hz low-pass
//   rev-up    1.6 s: idle speed, sweeping up to 1.06 by 0.8 s with the filter opening and a small swell, settling
//             at full speed by 1.15 s (REV_UP_FILE in src/audio/mapping.ts plays it back on that curve)
//
// Usage:  node scripts/engine-sets.mjs steady.wav out-dir
// Writes out-dir/engine-idle.wav and out-dir/engine-rev-up.wav (16-bit, the steady file's rate and channels).
// The engine B set in sfx-sources.json was rendered with the same recipe in a browser (OfflineAudioContext).
// Levels do not matter here: `npm run sfx:pull` levels every file and catalog.ts / gameAudio.ts set the mix.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const IDLE_SPEED = 0.55;
export const REV_UP_FILE = { length: 1.6, hold: 0.08, peak: 1.06, peakAt: 0.8, settle: 1.15 };
const IDLE_CUTOFF = 1400,
  OPEN_CUTOFF = 20000;

export function readWav(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 12,
    fmt = null,
    data = null;
  while (o + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)),
      size = v.getUint32(o + 4, true);
    if (id === 'fmt ')
      fmt = {
        format: v.getUint16(o + 8, true),
        channels: v.getUint16(o + 10, true),
        rate: v.getUint32(o + 12, true),
        bits: v.getUint16(o + 22, true),
      };
    if (id === 'data') data = { at: o + 8, size };
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('not a WAV file');
  const { channels, bits, format } = fmt,
    bps = bits / 8,
    n = Math.floor(data.size / (bps * channels));
  const ch = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++)
    for (let c = 0; c < channels; c++) {
      const p = data.at + (i * channels + c) * bps;
      ch[c][i] =
        format === 3
          ? v.getFloat32(p, true)
          : bits === 16
            ? v.getInt16(p, true) / 32768
            : bits === 24
              ? (v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16)) / 8388608
              : v.getInt32(p, true) / 2147483648;
    }
  return { rate: fmt.rate, channels: ch };
}
export function writeWav(rate, channels) {
  const n = channels[0].length,
    c = channels.length,
    buf = Buffer.alloc(44 + n * c * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * c * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(c, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * c * 2, 28);
  buf.writeUInt16LE(c * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * c * 2, 40);
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let k = 0; k < c; k++) {
      buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[k][i])) * 32767), o);
      o += 2;
    }
  return buf;
}

/**
 * Play `src` (looping) for `seconds` with a playback rate, low-pass cutoff and gain that move over time, like an
 * AudioBufferSourceNode into a BiquadFilterNode (low-pass, Q 0.6) into a GainNode.
 */
function render(src, rate, seconds, curves) {
  const n = Math.round(seconds * rate),
    len = src[0].length;
  return src.map((x) => {
    const o = new Float32Array(n);
    let pos = 0,
      x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate,
        i0 = Math.floor(pos) % len,
        f = pos - Math.floor(pos);
      const s = x[i0] * (1 - f) + x[(i0 + 1) % len] * f;
      // RBJ low-pass biquad
      const w = (2 * Math.PI * Math.min(curves.cutoff(t), rate * 0.45)) / rate,
        al = Math.sin(w) / (2 * 0.6),
        cw = Math.cos(w),
        a0 = 1 + al;
      const b0 = (1 - cw) / 2 / a0,
        b1 = (1 - cw) / a0,
        b2 = b0,
        a1 = (-2 * cw) / a0,
        a2 = (1 - al) / a0;
      const y = b0 * s + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = s;
      y2 = y1;
      y1 = y;
      o[i] = y * curves.gain(t);
      pos += curves.speed(t);
    }
    return o;
  });
}
const expRamp = (a, b, t0, t1, t) => (t <= t0 ? a : t >= t1 ? b : a * Math.pow(b / a, (t - t0) / (t1 - t0)));
const linRamp = (a, b, t0, t1, t) => (t <= t0 ? a : t >= t1 ? b : a + ((b - a) * (t - t0)) / (t1 - t0));

export function makeEngineSet({ rate, channels }) {
  const len = channels[0].length,
    idleLen = Math.round(len / IDLE_SPEED),
    idleRate = len / idleLen;
  // Rendered twice and the second pass kept, so the filter has settled and the loop seam is clean.
  const twice = render(channels, rate, (2 * idleLen) / rate, {
    speed: () => idleRate,
    cutoff: () => IDLE_CUTOFF,
    gain: () => 1,
  });
  const idle = twice.map((c) => c.slice(idleLen, 2 * idleLen));
  const f = REV_UP_FILE;
  const revUp = render(channels, rate, f.length, {
    speed: (t) =>
      t <= f.hold
        ? IDLE_SPEED
        : t <= f.peakAt
          ? expRamp(IDLE_SPEED, f.peak, f.hold, f.peakAt, t)
          : expRamp(f.peak, 1, f.peakAt, f.settle, t),
    cutoff: (t) => expRamp(IDLE_CUTOFF, OPEN_CUTOFF, f.hold, 0.85, t),
    gain: (t) =>
      t <= f.hold
        ? 0.5
        : t <= f.peakAt
          ? linRamp(0.5, 1.12, f.hold, f.peakAt, t)
          : linRamp(1.12, 1, f.peakAt, f.settle, t),
  });
  return { idle, revUp };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [steady, out] = process.argv.slice(2);
  if (!steady || !out) {
    console.error('usage: node scripts/engine-sets.mjs steady.wav out-dir');
    process.exit(1);
  }
  const src = readWav(readFileSync(steady));
  const { idle, revUp } = makeEngineSet(src);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'engine-idle.wav'), writeWav(src.rate, idle));
  writeFileSync(join(out, 'engine-rev-up.wav'), writeWav(src.rate, revUp));
  console.log(
    `engine-idle.wav ${(idle[0].length / src.rate).toFixed(3)} s, engine-rev-up.wav ${REV_UP_FILE.length} s -> ${out}`,
  );
}
