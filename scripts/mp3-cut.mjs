// Cuts a stretch out of an MP3 without re-encoding it: MP3 audio is a row of small frames
// (26 ms each at 44.1 kHz) and a file made of a run of them plays as it is, so there is no
// quality loss and no encoder to install. Pure functions, no dependencies: used by
// scripts/pull-music.mjs and checked by scripts/test-pull-music.mjs.

const V1_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const V2_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

/** Frame header at `o`, or null: {len, rate, spf (samples per frame), kbps, channels}. MPEG 1/2/2.5 Layer III only. */
function header(b, o) {
  if (o + 4 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[o + 1] >> 3) & 3,
    layer = (b[o + 1] >> 1) & 3,
    bri = b[o + 2] >> 4,
    sri = (b[o + 2] >> 2) & 3,
    pad = (b[o + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) return null;
  const v1 = ver === 3,
    kbps = (v1 ? V1_KBPS : V2_KBPS)[bri];
  const rate = [44100, 48000, 32000][sri] / (v1 ? 1 : ver === 2 ? 2 : 4),
    spf = v1 ? 1152 : 576;
  return {
    len: Math.floor(((spf / 8) * kbps * 1000) / rate) + pad,
    rate,
    spf,
    kbps,
    channels: b[o + 3] >> 6 === 3 ? 1 : 2,
    side: v1 ? (b[o + 3] >> 6 === 3 ? 17 : 32) : b[o + 3] >> 6 === 3 ? 9 : 17,
  };
}

/**
 * Finds the audio frames of an MP3. Skips an ID3v2 tag at the front and the Xing/Info/VBRI
 * frame encoders put first (it holds no audio, only a table of contents that a cut would break).
 * Returns {frames:[{o,len}], rate, spf, kbps, channels, infoFrame}.
 */
export function parseMp3(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let o = 0;
  if (b.length > 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33)
    o =
      10 +
      (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f)) +
      (b[5] & 0x10 ? 10 : 0);
  const frames = [];
  let first = null,
    infoFrame = false;
  while (o + 4 <= b.length) {
    const h = header(b, o);
    // A real frame is followed by another frame (or the end of the file); anything else is a chance match.
    if (!h || (first && h.rate !== first.rate) || (o + h.len + 4 <= b.length && !header(b, o + h.len))) {
      o++;
      continue;
    }
    if (!first) {
      first = h;
      const tag = (at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
      const x = tag(o + 4 + h.side);
      if (x === 'Xing' || x === 'Info' || tag(o + 36) === 'VBRI') {
        infoFrame = true;
        o += h.len;
        continue;
      }
    }
    if (o + h.len > b.length) break; // a cut-off last frame
    frames.push({ o, len: h.len });
    o += h.len;
  }
  if (!first || !frames.length) throw new Error('no MP3 audio frames found');
  return { frames, rate: first.rate, spf: first.spf, kbps: first.kbps, channels: first.channels, infoFrame };
}

/**
 * The frames that cover `from`..`to` seconds, plus a lead-in and a tail. The lead-in matters:
 * an MP3 frame may borrow bits from the frames before it, so the first few frames of a cut
 * can decode wrongly; they sit before the part that is played.
 * Returns {bytes, firstFrame, frameCount, startSec} where startSec is where the cut begins in the source.
 */
export function cutMp3(bytes, from, to, lead = 0.5, tail = 0.5) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const { frames, rate, spf } = parseMp3(b);
  const a = Math.max(0, Math.floor(((from - lead) * rate) / spf)),
    z = Math.min(frames.length, Math.ceil(((to + tail) * rate) / spf));
  if (z - a < 2)
    throw new Error(
      'nothing to cut: ' +
        from +
        '..' +
        to +
        ' s is outside the song (' +
        ((frames.length * spf) / rate).toFixed(1) +
        ' s)',
    );
  let n = 0;
  for (let i = a; i < z; i++) n += frames[i].len;
  const out = new Uint8Array(n);
  let p = 0;
  for (let i = a; i < z; i++) {
    out.set(b.subarray(frames[i].o, frames[i].o + frames[i].len), p);
    p += frames[i].len;
  }
  return { bytes: out, firstFrame: a, frameCount: z - a, startSec: (a * spf) / rate, rate, spf };
}
