// Built-in placeholder sounds. Pure maths (no DOM, no Web Audio), so they can be
// unit-tested in Node. They exist so the whole audio system works before any real
// files do; a real file with the same name always replaces its placeholder.
// Deterministic: the same call always returns the same samples.

import { mulberry32 } from '../random.ts';

export const PLACEHOLDER_RATE = 22050;
const TAU = Math.PI * 2;

type Buf = Float32Array;

const count = (sr: number, sec: number) => Math.max(1, Math.round(sr * sec));
function make(sr: number, sec: number, fn: (t: number) => number): Buf {
  const n = count(sr, sec),
    o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = fn(i / sr);
  return o;
}
function noise(sr: number, sec: number, seed: number): Buf {
  const r = mulberry32(seed),
    o = new Float32Array(count(sr, sec));
  for (let i = 0; i < o.length; i++) o[i] = r() * 2 - 1;
  return o;
}
function lowpass(b: Buf, cutoff: number, sr: number): Buf {
  const a = 1 - Math.exp((-TAU * cutoff) / sr);
  let y = 0;
  for (let i = 0; i < b.length; i++) {
    y += a * (b[i] - y);
    b[i] = y;
  }
  return b;
}
function highpass(b: Buf, cutoff: number, sr: number): Buf {
  const low = lowpass(b.slice(), cutoff, sr);
  for (let i = 0; i < b.length; i++) b[i] -= low[i];
  return b;
}
function bandpass(b: Buf, lo: number, hi: number, sr: number): Buf {
  return lowpass(highpass(b, lo, sr), hi, sr);
}
function shape(b: Buf, sr: number, fn: (t: number) => number): Buf {
  for (let i = 0; i < b.length; i++) b[i] *= fn(i / sr);
  return b;
}
function scale(b: Buf, g: number): Buf {
  for (let i = 0; i < b.length; i++) b[i] *= g;
  return b;
}
function sum(...bs: Buf[]): Buf {
  let n = 1;
  for (const b of bs) n = Math.max(n, b.length);
  const o = new Float32Array(n);
  for (const b of bs) for (let i = 0; i < b.length; i++) o[i] += b[i];
  return o;
}
function peakOf(b: Buf): number {
  let m = 0;
  for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(b[i]));
  return m;
}
function normalize(b: Buf, peak = 0.85): Buf {
  const m = peakOf(b);
  return m > 0 ? scale(b, peak / m) : b;
}
/** Short fades so a one-shot never starts or ends with a click. */
function declick(b: Buf, sr: number): Buf {
  const fin = Math.min(b.length, Math.round(sr * 0.003)),
    fout = Math.min(b.length, Math.round(sr * 0.02));
  for (let i = 0; i < fin; i++) b[i] *= i / fin;
  for (let i = 0; i < fout; i++) b[b.length - 1 - i] *= i / fout;
  return b;
}
/** Cross-fades the tail into the head so a noise loop has no seam. Result is `fade` seconds shorter. */
function makeLoop(b: Buf, fade: number, sr: number): Buf {
  const f = Math.round(fade * sr),
    n = b.length - f,
    o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = b[i];
  for (let i = 0; i < f; i++) {
    const w = i / f;
    o[i] = b[i] * w + b[n + i] * (1 - w);
  }
  return o;
}

const sine = (f: number, t: number) => Math.sin(TAU * f * t);
const sweep = (f0: number, f1: number, dur: number, t: number) =>
  Math.sin(TAU * (f0 * t + ((f1 - f0) * t * t) / (2 * dur)));
const decay = (t: number, k: number) => Math.exp(-t * k);
const rise = (t: number, a: number) => Math.min(1, t / a);

/**
 * A scatter of short bright pings at seeded random times and pitches: ice shards tinkling, pebbles pattering.
 * `n` pings between `f0` and `f1` Hz, each dying away at rate `k`, none before `from` seconds.
 */
function pings(sr: number, sec: number, seed: number, n: number, f0: number, f1: number, k: number, from = 0): Buf {
  const r = mulberry32(seed),
    o = new Float32Array(count(sr, sec));
  for (let j = 0; j < n; j++) {
    const t0 = from + r() * (sec - from) * 0.7,
      f = f0 + r() * (f1 - f0),
      a = 0.4 + 0.6 * r(),
      i0 = Math.floor(t0 * sr);
    for (let i = i0; i < o.length; i++) {
      const t = (i - i0) / sr,
        e = Math.exp(-t * k);
      if (e < 0.001) break;
      o[i] += a * Math.sin(TAU * f * t) * e;
    }
  }
  return o;
}
/** A few rising bloops at seeded random times: bubbles shaken loose under water. */
function bubbles(sr: number, sec: number, seed: number, n: number, from = 0): Buf {
  const r = mulberry32(seed),
    o = new Float32Array(count(sr, sec));
  for (let j = 0; j < n; j++) {
    const t0 = from + r() * (sec - from) * 0.75,
      f = 350 + r() * 500,
      dur = 0.05 + 0.04 * r(),
      a = 0.5 + 0.5 * r(),
      i0 = Math.floor(t0 * sr),
      len = Math.floor(dur * sr);
    for (let i = 0; i < len && i0 + i < o.length; i++) {
      const t = i / sr;
      o[i0 + i] += a * Math.sin(TAU * (f * t + (f * 0.8 * t * t) / (2 * dur))) * Math.sin((Math.PI * t) / dur);
    }
  }
  return o;
}
/** Noise that comes in grains (seeded): crackling ice, crunching snow. `rate` grains a second, each dying at `k`. */
function crackle(sr: number, sec: number, seed: number, rate: number, k: number): Buf {
  const r = mulberry32(seed),
    o = new Float32Array(count(sr, sec));
  let env = 0;
  for (let i = 0; i < o.length; i++) {
    if (r() < rate / sr) env = 0.4 + 0.6 * r();
    o[i] = (r() * 2 - 1) * env;
    env *= Math.exp(-k / sr);
  }
  return o;
}

type Recipe = (sr: number) => Buf;

const RECIPES: Readonly<Record<string, Recipe>> = {
  // Engine: 44 whole cycles in exactly 0.5 s, so it loops seamlessly. Pitched in code.
  'engine-loop': (sr) =>
    normalize(
      make(sr, 0.5, (t) => {
        let v = 0;
        for (let k = 1; k <= 16; k++) v += Math.sin(TAU * 88 * k * t + k * 0.7) / Math.pow(k, 1.15);
        return v * (1 + 0.3 * Math.sin(TAU * 8 * t));
      }),
      0.6,
    ),
  // Idle: the same engine slowed down (the real idle file is made from the steady file at 0.55x). 44 whole cycles
  // and 4 flutter cycles in exactly 0.9 s, so it loops seamlessly; fewer harmonics, so it is muffled.
  'engine-idle': (sr) =>
    normalize(
      make(sr, 0.9, (t) => {
        let v = 0;
        for (let k = 1; k <= 8; k++) v += Math.sin(TAU * (44 / 0.9) * k * t + k * 0.7) / Math.pow(k, 1.4);
        return v * (1 + 0.3 * Math.sin(TAU * (4 / 0.9) * t));
      }),
      0.6,
    ),
  // Throttle-up: the engine swept from idle speed to full throttle along the real file's curve (REV_UP_FILE).
  'engine-rev-up': (sr) => {
    const n = count(sr, 1.6),
      o = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr,
        sp =
          t <= 0.08
            ? 0.55
            : t < 0.8
              ? 0.55 * Math.pow(1.06 / 0.55, (t - 0.08) / 0.72)
              : t < 1.15
                ? 1.06 * Math.pow(1 / 1.06, (t - 0.8) / 0.35)
                : 1;
      ph += (88 * sp) / sr;
      let v = 0;
      for (let k = 1; k <= 16; k++) v += Math.sin(TAU * k * ph + k * 0.7) / Math.pow(k, 1.15);
      o[i] = v * (0.5 + 0.5 * Math.min(1, t / 0.8)) * (1 + 0.3 * Math.sin(TAU * 8 * sp * t));
    }
    return declick(normalize(o, 0.6), sr);
  },
  // Band-limited noise with a 5 Hz flutter; 1.2 s after the seam crossfade = exactly 6 flutter cycles.
  'drift-loop': (sr) => {
    const raw = bandpass(noise(sr, 1.3, 4242), 1300, 3800, sr);
    const loop = makeLoop(raw, 0.1, sr);
    for (let i = 0; i < loop.length; i++) loop[i] *= 0.8 + 0.2 * Math.sin((TAU * 5 * i) / sr);
    return normalize(loop, 0.6);
  },
  'boost-pad': (sr) =>
    declick(
      normalize(
        shape(
          sum(
            make(sr, 0.5, (t) => sweep(260, 1500, 0.5, t) * 0.5),
            scale(highpass(noise(sr, 0.5, 11), 900, sr), 0.35),
          ),
          sr,
          (t) => rise(t, 0.02) * decay(t, 4.5),
        ),
        0.85,
      ),
      sr,
    ),
  'drift-boost': (sr) =>
    declick(
      normalize(
        make(
          sr,
          0.4,
          (t) => (sweep(500, 1200, 0.4, t) * 0.6 + sine(90, t) * decay(t, 40)) * rise(t, 0.004) * decay(t, 6),
        ),
        0.85,
      ),
      sr,
    ),
  turbo: (sr) =>
    declick(
      normalize(
        shape(
          sum(
            make(sr, 1, (t) => sweep(180, 900, 1, t) * 0.5),
            scale(lowpass(noise(sr, 1, 23), 2500, sr), 0.7),
          ),
          sr,
          (t) => rise(t, 0.18) * decay(t, 2.6),
        ),
        0.9,
      ),
      sr,
    ),
  impact: (sr) =>
    declick(
      normalize(
        sum(
          shape(lowpass(noise(sr, 0.3, 5), 1800, sr), sr, (t) => decay(t, 22)),
          make(sr, 0.3, (t) => sine(110, t) * decay(t, 25)),
        ),
        0.85,
      ),
      sr,
    ),
  'kart-bump': (sr) =>
    declick(
      normalize(
        sum(
          shape(bandpass(noise(sr, 0.35, 17), 300, 2600, sr), sr, (t) => decay(t, 26)),
          make(sr, 0.35, (t) => (sine(150, t) + 0.5 * sine(310, t)) * decay(t, 20)),
          make(sr, 0.35, (t) => sine(1250, t) * 0.15 * decay(t, 40)),
        ),
        0.85,
      ),
      sr,
    ),
  'wall-scrape': (sr) =>
    declick(
      normalize(
        sum(
          shape(highpass(noise(sr, 0.3, 31), 2200, sr), sr, (t) => rise(t, 0.01) * decay(t, 9)),
          make(sr, 0.3, (t) => sine(1900 + 400 * Math.sin(t * 90), t) * 0.12 * decay(t, 12)),
        ),
        0.6,
      ),
      sr,
    ),
  landing: (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.4, (t) => sine(75, t) * decay(t, 14)),
          shape(lowpass(noise(sr, 0.4, 6), 1400, sr), sr, (t) => decay(t, 18) * 0.5),
        ),
        0.85,
      ),
      sr,
    ),
  launch: (sr) =>
    declick(
      normalize(
        shape(highpass(noise(sr, 0.5, 7), 700, sr), sr, (t) => Math.sin(Math.PI * Math.min(1, t / 0.5))),
        0.7,
      ),
      sr,
    ),
  fall: (sr) =>
    declick(
      normalize(
        make(sr, 1, (t) => sweep(900, 140, 1, t) * rise(t, 0.03) * (1 - t)),
        0.7,
      ),
      sr,
    ),
  respawn: (sr) =>
    declick(
      normalize(
        make(sr, 0.6, (t) => {
          const k = Math.min(2, Math.floor(t / 0.1)),
            tt = t - k * 0.1,
            f = [523, 659, 784][k];
          return (sine(f, tt) + 0.4 * sine(f * 2, tt)) * decay(tt, 7) * rise(tt, 0.004);
        }),
        0.7,
      ),
      sr,
    ),
  'countdown-beep': (sr) =>
    declick(
      normalize(
        make(sr, 0.2, (t) => (sine(660, t) + 0.35 * sine(1320, t)) * rise(t, 0.006) * Math.min(1, (0.2 - t) / 0.04)),
        0.7,
      ),
      sr,
    ),
  'countdown-go': (sr) =>
    declick(
      normalize(
        make(
          sr,
          0.6,
          (t) => (sine(990, t) + 0.5 * sine(1485, t) + 0.3 * sine(1980, t)) * rise(t, 0.006) * decay(t, 4.5),
        ),
        0.8,
      ),
      sr,
    ),
  lap: (sr) =>
    declick(
      normalize(
        make(sr, 0.7, (t) => {
          const second = t >= 0.15,
            tt = second ? t - 0.15 : t,
            f = second ? 1175 : 784;
          return (sine(f, tt) + 0.35 * sine(f * 2, tt)) * decay(tt, second ? 5 : 12) * rise(tt, 0.004);
        }),
        0.7,
      ),
      sr,
    ),
  finish: (sr) =>
    declick(
      normalize(
        make(sr, 1.8, (t) => {
          const notes = [523, 659, 784, 1047];
          let v = 0;
          for (let k = 0; k < notes.length; k++) {
            const tt = t - k * 0.14;
            if (tt < 0) continue;
            const hold = k === notes.length - 1 ? 2.2 : 7;
            v += (sine(notes[k], tt) + 0.4 * sine(notes[k] * 2, tt)) * decay(tt, hold) * rise(tt, 0.005);
          }
          return v;
        }),
        0.8,
      ),
      sr,
    ),
  'ui-click': (sr) =>
    declick(
      make(sr, 0.07, (t) => sine(1500, t) * decay(t, 55) * rise(t, 0.002) * 0.6),
      sr,
    ),
  // ---- Horns
  'horn-beep': (sr) =>
    declick(
      normalize(
        make(sr, 0.5, (t) => {
          const tt = t < 0.2 ? t : t - 0.25,
            on = t < 0.2 || t >= 0.25;
          return on
            ? (Math.sign(Math.sin(TAU * 440 * tt)) * 0.5 + sine(554, tt) * 0.5) *
                rise(tt, 0.01) *
                Math.min(1, (0.2 - Math.min(tt, 0.2)) / 0.03 + 0.001)
            : 0;
        }),
        0.7,
      ),
      sr,
    ),
  'horn-clown': (sr) =>
    declick(
      normalize(
        make(sr, 0.4, (t) => {
          const f = 330 + 140 * Math.sin(TAU * 2.4 * t);
          return (Math.sin(TAU * f * t) + 0.5 * Math.sign(Math.sin(TAU * f * 0.5 * t))) * rise(t, 0.02) * decay(t, 3.5);
        }),
        0.7,
      ),
      sr,
    ),
  'horn-air': (sr) =>
    declick(
      normalize(
        make(
          sr,
          0.6,
          (t) =>
            (Math.sign(Math.sin(TAU * 233 * t)) * 0.4 + Math.sign(Math.sin(TAU * 277 * t)) * 0.4 + sine(466, t) * 0.2) *
            rise(t, 0.015) *
            Math.min(1, (0.6 - t) / 0.08),
        ),
        0.75,
      ),
      sr,
    ),
  'horn-foghorn': (sr) =>
    declick(
      normalize(
        make(
          sr,
          0.9,
          (t) =>
            (sine(87, t) + 0.6 * sine(174, t) + 0.3 * sine(261, t)) * rise(t, 0.12) * Math.min(1, (0.9 - t) / 0.25),
        ),
        0.8,
      ),
      sr,
    ),
  'horn-bubble': (sr) =>
    declick(
      normalize(
        make(sr, 0.5, (t) => {
          const k = Math.min(2, Math.floor(t / 0.14)),
            tt = t - k * 0.14,
            f = 500 + k * 180 + 900 * tt;
          return sine(f, tt) * decay(tt, 18) * rise(tt, 0.004);
        }),
        0.7,
      ),
      sr,
    ),
  'horn-fanfare': (sr) =>
    declick(
      normalize(
        make(sr, 0.7, (t) => {
          const notes = [523, 659, 784];
          let v = 0;
          for (let k = 0; k < 3; k++) {
            const tt = t - k * 0.12;
            if (tt < 0) continue;
            v +=
              (Math.sign(Math.sin(TAU * notes[k] * tt)) * 0.3 + sine(notes[k], tt)) *
              decay(tt, k === 2 ? 3 : 12) *
              rise(tt, 0.005);
          }
          return v;
        }),
        0.7,
      ),
      sr,
    ),
  // The Badge horns (stand-ins until the files are in): a kazoo, an ah-ooga klaxon, a party blower, a rooster, a moo
  // and a goat.
  'horn-party': (sr) =>
    declick(
      normalize(
        make(
          sr,
          1,
          (t) =>
            (Math.sign(Math.sin(TAU * (520 + 60 * Math.sin(TAU * 6 * t)) * t)) * 0.35 + sine(1040, t) * 0.25) *
            rise(t, 0.03) *
            Math.min(1, (1 - t) / 0.2),
        ),
        0.7,
      ),
      sr,
    ),
  'horn-rooster': (sr) =>
    declick(
      normalize(
        make(sr, 1.2, (t) => {
          const f = t < 0.15 ? 500 : t < 0.4 ? 700 : t < 0.9 ? 820 - 200 * (t - 0.4) : 560;
          return (
            (Math.sign(Math.sin(TAU * f * t)) * 0.3 + sine(f * 2, t) * 0.3) *
            rise(t, 0.02) *
            Math.min(1, (1.2 - t) / 0.2)
          );
        }),
        0.7,
      ),
      sr,
    ),
  'horn-moo': (sr) =>
    declick(
      normalize(
        make(sr, 1, (t) => {
          const f = 140 - 30 * t;
          return (
            (sine(f, t) + 0.5 * sine(f * 2, t) + 0.25 * Math.sign(Math.sin(TAU * f * t))) *
            rise(t, 0.1) *
            Math.min(1, (1 - t) / 0.25)
          );
        }),
        0.75,
      ),
      sr,
    ),
  'horn-goat': (sr) =>
    declick(
      normalize(
        make(sr, 0.7, (t) => {
          const f = 420 * (1 + 0.06 * Math.sign(Math.sin(TAU * 14 * t)));
          return (
            (Math.sign(Math.sin(TAU * f * t)) * 0.35 + sine(f * 2, t) * 0.3) *
            rise(t, 0.02) *
            Math.min(1, (0.7 - t) / 0.15)
          );
        }),
        0.7,
      ),
      sr,
    ),
  'horn-kazoo': (sr) =>
    declick(
      normalize(
        make(sr, 0.7, (t) => {
          const on = t < 0.25 || (t > 0.33 && t < 0.65),
            tt = t < 0.3 ? t : t - 0.33,
            f = t < 0.3 ? 392 : 494;
          return on
            ? (Math.sign(Math.sin(TAU * f * tt)) * 0.4 + sine(f * 3, tt) * 0.25) *
                (1 + 0.3 * Math.sin(TAU * 28 * tt)) *
                rise(tt, 0.01)
            : 0;
        }),
        0.7,
      ),
      sr,
    ),
  'horn-ahooga': (sr) =>
    declick(
      normalize(
        make(sr, 0.9, (t) => {
          const f = t < 0.35 ? 180 + 260 * t : 300 - 60 * (t - 0.35);
          return (
            (Math.sign(Math.sin(TAU * f * t)) * 0.4 + sine(f * 2, t) * 0.3) *
            rise(t, 0.02) *
            Math.min(1, (0.9 - t) / 0.12)
          );
        }),
        0.75,
      ),
      sr,
    ),
  'item-pickup': (sr) =>
    declick(
      normalize(
        make(sr, 0.3, (t) => {
          const second = t >= 0.08,
            tt = second ? t - 0.08 : t,
            f = second ? 1568 : 1047;
          return (sine(f, tt) + 0.3 * sine(f * 2, tt)) * decay(tt, second ? 9 : 20) * rise(tt, 0.003);
        }),
        0.7,
      ),
      sr,
    ),
  'item-tow-hook': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.8, (t) =>
            t < 0.12 ? Math.sin(TAU * (260 * t + 900 * t * t)) * decay(t, 14) * rise(t, 0.003) : 0,
          ),
          make(sr, 0.8, (t) =>
            t < 0.12
              ? 0
              : Math.sin(TAU * (420 * (t - 0.12) + 500 * (t - 0.12) * (t - 0.12)) + 2 * Math.sin(TAU * 38 * t)) *
                0.6 *
                rise(t - 0.12, 0.03) *
                Math.min(1, (0.8 - t) / 0.12),
          ),
        ),
        0.8,
      ),
      sr,
    ),
  'item-backwash': (sr) =>
    declick(
      normalize(
        sum(
          shape(lowpass(noise(sr, 1.5, 53), 900, sr), sr, (t) => rise(t, 0.06) * decay(t, 1.6)),
          shape(bandpass(noise(sr, 1.5, 59), 900, 3200, sr), sr, (t) => rise(t, 0.03) * decay(t, 3.2) * 0.5),
          make(sr, 1.5, (t) => sine(58, t) * 0.5 * rise(t, 0.05) * decay(t, 2)),
        ),
        0.8,
      ),
      sr,
    ),
  'item-jammer': (sr) =>
    declick(
      normalize(
        sum(
          shape(
            bandpass(noise(sr, 0.7, 61), 1500, 5000, sr),
            sr,
            (t) => (Math.sin(TAU * 31 * t) > 0 ? 1 : 0.25) * decay(t, 4),
          ),
          make(sr, 0.7, (t) => Math.sign(sweep(520, 110, 0.7, t)) * 0.35 * decay(t, 3) * rise(t, 0.004)),
        ),
        0.75,
      ),
      sr,
    ),
  'item-phase-shift': (sr) =>
    declick(
      normalize(
        make(sr, 0.8, (t) => {
          const env = Math.sin(Math.PI * Math.min(1, t / 0.8));
          return (
            (sweep(240, 960, 0.8, t) + 0.5 * sweep(480, 1920, 0.8, t) + 0.25 * sine(2637, t) * Math.sin(TAU * 11 * t)) *
            env
          );
        }),
        0.7,
      ),
      sr,
    ),
  'item-bubble-trap': (sr) =>
    declick(
      normalize(
        make(
          sr,
          0.6,
          (t) =>
            (sweep(220, 760, 0.45, Math.min(t, 0.45)) + 0.3 * sweep(440, 1520, 0.45, Math.min(t, 0.45))) *
            (1 + 0.35 * Math.sin(TAU * 13 * t)) *
            rise(t, 0.02) *
            decay(t, 3.2),
        ),
        0.75,
      ),
      sr,
    ),
  'item-bubble-shield': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.7, (t) => sweep(500, 1500, 0.35, Math.min(t, 0.35)) * 0.6 * rise(t, 0.01) * decay(t, 5)),
          make(sr, 0.7, (t) =>
            t < 0.3 ? 0 : (sine(1568, t - 0.3) + 0.4 * sine(2349, t - 0.3)) * decay(t - 0.3, 7) * rise(t - 0.3, 0.004),
          ),
        ),
        0.7,
      ),
      sr,
    ),
  'item-squid-ink': (sr) =>
    declick(
      normalize(
        sum(
          shape(
            bandpass(noise(sr, 0.6, 71), 300, 1800, sr),
            sr,
            (t) => rise(t, 0.01) * decay(t, 9) * (1 + 0.6 * Math.sin(TAU * 27 * t)),
          ),
          make(sr, 0.6, (t) => sweep(420, 90, 0.3, Math.min(t, 0.3)) * 0.7 * decay(t, 8) * rise(t, 0.004)),
          shape(lowpass(noise(sr, 0.6, 73), 700, sr), sr, (t) => (t < 0.28 ? 0 : decay(t - 0.28, 22) * 1.4)),
        ),
        0.8,
      ),
      sr,
    ),
  'item-whirlpool': (sr) =>
    declick(
      normalize(
        sum(
          shape(
            lowpass(noise(sr, 1.2, 79), 650, sr),
            sr,
            (t) => rise(t, 0.15) * Math.min(1, (1.2 - t) / 0.25) * (1 + 0.5 * Math.sin(TAU * (3 + 7 * t) * t)),
          ),
          make(
            sr,
            1.2,
            (t) => Math.sin(TAU * (70 * t + 45 * t * t)) * 0.5 * rise(t, 0.1) * Math.min(1, (1.2 - t) / 0.2),
          ),
        ),
        0.8,
      ),
      sr,
    ),
  'item-hit': (sr) =>
    declick(
      normalize(
        sum(
          shape(bandpass(noise(sr, 0.5, 83), 500, 4200, sr), sr, (t) => rise(t, 0.003) * decay(t, 11)),
          make(sr, 0.5, (t) => sweep(300, 80, 0.2, Math.min(t, 0.2)) * 0.8 * decay(t, 16) * rise(t, 0.002)),
        ),
        0.85,
      ),
      sr,
    ),
  'item-bubble-pop': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.3, (t) => sweep(1500, 300, 0.06, Math.min(t, 0.06)) * decay(t, 45) * rise(t, 0.001)),
          shape(highpass(noise(sr, 0.3, 89), 3000, sr), sr, (t) => decay(t, 26) * 0.5),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-urchin': (sr) =>
    declick(
      normalize(
        sum(
          shape(highpass(noise(sr, 0.6, 31), 2500, sr), sr, (t) => decay(t, 38)),
          make(sr, 0.6, (t) => sweep(900, 200, 0.3, Math.min(t, 0.3)) * decay(t, 9) * 0.6 * rise(t, 0.003)),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-clam': (sr) =>
    declick(
      normalize(
        make(sr, 0.6, (t) => {
          const click = (t0: number, k: number) => (t < t0 ? 0 : Math.sin(TAU * 2100 * (t - t0)) * decay(t - t0, k));
          return click(0, 90) * 0.6 + click(0.09, 70) * 0.9 + (t < 0.09 ? 0 : sine(80, t - 0.09) * decay(t - 0.09, 16));
        }),
        0.85,
      ),
      sr,
    ),
  'zone-goo': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.8,
            (t) => Math.sin(TAU * (140 * t - 40 * t * t) + 3 * Math.sin(TAU * 9 * t)) * decay(t, 3.5) * rise(t, 0.015),
          ),
          shape(lowpass(noise(sr, 0.8, 41), 700, sr), sr, (t) => decay(t, 5) * 0.5),
        ),
        0.8,
      ),
      sr,
    ),
  'hazard-jellyfish': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.5, (t) => Math.sin(TAU * 320 * t + 4 * Math.sin(TAU * 18 * t)) * decay(t, 6) * rise(t, 0.004)),
          shape(lowpass(noise(sr, 0.5, 17), 1200, sr), sr, (t) => decay(t, 12) * 0.4),
        ),
        0.8,
      ),
      sr,
    ),
  'hazard-drone': (sr) =>
    declick(
      normalize(
        make(sr, 0.7, (t) => {
          const partials = [
            [523, 1, 6],
            [1180, 0.6, 8],
            [1760, 0.5, 10],
            [2490, 0.35, 12],
            [3230, 0.25, 14],
          ];
          let v = sine(70, t) * decay(t, 12) * 1.2;
          for (const [f, a, k] of partials) v += sine(f, t) * a * decay(t, k);
          return v * rise(t, 0.002);
        }),
        0.85,
      ),
      sr,
    ),
  'hazard-sweeper': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.8, (t) => (sine(60, t) + 0.6 * sine(120, t) + 0.4 * sine(180, t)) * decay(t, 4)),
          shape(bandpass(noise(sr, 0.8, 29), 400, 2600, sr), sr, (t) => decay(t, 5) * 0.6),
        ),
        0.85,
      ),
      sr,
    ),
  'zone-puddle': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.7,
            (t) =>
              Math.sin(TAU * (500 * t + (1000 / (2 * 0.7)) * t * t) + 0.6 * Math.sin(TAU * 14 * t)) *
              decay(t, 4) *
              rise(t, 0.02),
          ),
          shape(highpass(noise(sr, 0.7, 37), 1800, sr), sr, (t) => decay(t, 8) * 0.5),
        ),
        0.8,
      ),
      sr,
    ),
  // ---- Area Fifty-Fun
  // Babble: a squeaky voice hopping between six pitches with a fast warble; each syllable fades in and out.
  'hazard-alien': (sr) =>
    declick(
      normalize(
        make(sr, 0.9, (t) => {
          const notes = [880, 1320, 700, 1560, 990, 1240],
            step = 0.15,
            i = Math.min(notes.length - 1, Math.floor(t / step)),
            lt = t - i * step;
          return (
            Math.sin(TAU * notes[i] * t + 5 * Math.sin(TAU * 22 * t)) *
            Math.sin(Math.PI * Math.min(1, lt / step)) *
            (0.6 + 0.4 * Math.sin(TAU * 9 * t))
          );
        }),
        0.8,
      ),
      sr,
    ),
  'hazard-blast-door': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.8,
            (t) =>
              (sine(55, t) * decay(t, 9) * 1.2 +
                sine(311, t) * decay(t, 7) * 0.5 +
                sine(743, t) * decay(t, 10) * 0.35 +
                sine(1190, t) * decay(t, 14) * 0.25) *
              rise(t, 0.002),
          ),
          shape(highpass(noise(sr, 0.8, 53), 2500, sr), sr, (t) => (t < 0.12 ? 0 : decay(t - 0.12, 9) * 0.3)),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-tug': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.7,
            (t) =>
              (sine(95, t) * decay(t, 14) + Math.sign(Math.sin(TAU * 38 * t)) * 0.25 * decay(t, 9) * sine(900, t)) *
              rise(t, 0.002),
          ),
          make(sr, 0.7, (t) => sweep(420, 260, 0.7, t) * 0.3 * rise(t, 0.05) * decay(t, 4)),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-barrel': (sr) =>
    declick(
      normalize(
        make(sr, 0.8, (t) => {
          const bong = (t0: number) =>
            t < t0
              ? 0
              : (sine(142, t - t0) + 0.7 * sine(356, t - t0) + 0.4 * sine(611, t - t0) + 0.25 * sine(934, t - t0)) *
                decay(t - t0, 8) *
                rise(t - t0, 0.002);
          return bong(0) + 0.5 * bong(0.22);
        }),
        0.85,
      ),
      sr,
    ),
  'hazard-tumbleweed': (sr) =>
    declick(
      normalize(
        shape(
          bandpass(noise(sr, 0.6, 97), 1500, 6000, sr),
          sr,
          (t) =>
            rise(t, 0.004) *
            decay(t, 6) *
            (0.35 + 0.65 * Math.pow(Math.abs(Math.sin(TAU * 17 * t + 2 * Math.sin(TAU * 5 * t))), 6)),
        ),
        0.8,
      ),
      sr,
    ),
  'zone-toxic': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.8,
            (t) => Math.sin(TAU * (120 * t - 30 * t * t) + 4 * Math.sin(TAU * 7 * t)) * decay(t, 3.5) * rise(t, 0.015),
          ),
          shape(
            highpass(noise(sr, 0.8, 101), 3500, sr),
            sr,
            (t) => rise(t, 0.05) * decay(t, 3) * 0.45 * (0.6 + 0.4 * Math.sin(TAU * 31 * t)),
          ),
        ),
        0.8,
      ),
      sr,
    ),
  // Theremin wobble, three "woo"s a second. One second holds whole cycles of the tone (520) and the wobble (3), so it loops.
  'zone-gravity-loop': (sr) =>
    normalize(
      make(sr, 1, (t) => {
        const ph = TAU * 520 * t - (170 / 3) * Math.cos(TAU * 3 * t);
        return (Math.sin(ph) + 0.3 * Math.sin(2 * ph)) * (0.8 + 0.2 * Math.sin(TAU * 3 * t));
      }),
      0.6,
    ),
  'hazard-saucer': (sr) =>
    declick(
      normalize(
        make(sr, 0.9, (t) => {
          const wob = 3 * Math.sin(TAU * 7 * t);
          return (
            ((Math.sin(TAU * 196 * t + wob) + 0.6 * Math.sin(TAU * 523 * t + wob) + 0.35 * Math.sin(TAU * 911 * t)) *
              decay(t, 5) +
              Math.sin(TAU * 1250 * t + 6 * Math.sin(TAU * 13 * t)) * 0.25 * decay(t, 4)) *
            rise(t, 0.002)
          );
        }),
        0.85,
      ),
      sr,
    ),
  'fiftyfun-wall-hit': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.6, (t) => sine(80, t) * decay(t, 20) * rise(t, 0.002)),
          shape(lowpass(noise(sr, 0.6, 107), 1500, sr), sr, (t) => decay(t, 16)),
          scale(pings(sr, 0.6, 109, 8, 900, 2500, 60, 0.1), 0.3),
        ),
        0.85,
      ),
      sr,
    ),
  'fiftyfun-landing': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.45, (t) => sine(72, t) * decay(t, 15)),
          shape(bandpass(noise(sr, 0.45, 113), 500, 3000, sr), sr, (t) => decay(t, 10) * 0.6),
          scale(pings(sr, 0.45, 127, 5, 1200, 2800, 70, 0.08), 0.2),
        ),
        0.85,
      ),
      sr,
    ),
  // ---- Coral City Circuit: everything is heard through water (dull knocks, bubbles)
  'hazard-kelp': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.5, (t) => Math.sin(TAU * 180 * t + 3 * Math.sin(TAU * 12 * t)) * decay(t, 7) * rise(t, 0.004)),
          shape(lowpass(noise(sr, 0.5, 131), 600, sr), sr, (t) => decay(t, 20) * 0.6),
          scale(bubbles(sr, 0.5, 137, 3, 0.12), 0.35),
        ),
        0.8,
      ),
      sr,
    ),
  'coral-wall-hit': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.6, (t) => sine(95, t) * decay(t, 14) * rise(t, 0.003)),
          shape(lowpass(noise(sr, 0.6, 139), 500, sr), sr, (t) => decay(t, 18)),
          scale(bubbles(sr, 0.6, 149, 6, 0.06), 0.4),
        ),
        0.85,
      ),
      sr,
    ),
  'coral-wall-scrape': (sr) =>
    declick(
      normalize(
        sum(
          shape(
            bandpass(noise(sr, 0.4, 151), 300, 1200, sr),
            sr,
            (t) => rise(t, 0.01) * decay(t, 6) * (0.6 + 0.4 * Math.sin(TAU * 37 * t)),
          ),
          scale(bubbles(sr, 0.4, 157, 3, 0.05), 0.3),
        ),
        0.6,
      ),
      sr,
    ),
  // ---- Downpour Drift: wet steel
  'hazard-street': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.8,
            (t) =>
              (sine(96, t) * decay(t, 6) +
                sine(233, t) * 0.6 * decay(t, 7) +
                sine(410, t) * 0.4 * decay(t, 9) +
                sine(655, t) * 0.25 * decay(t, 10)) *
              rise(t, 0.002),
          ),
          shape(lowpass(noise(sr, 0.8, 163), 2000, sr), sr, (t) => decay(t, 30) * 0.7),
        ),
        0.85,
      ),
      sr,
    ),
  'downpour-wall-hit': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.7,
            (t) =>
              (sine(80, t) * decay(t, 16) +
                sine(380, t) * 0.6 * decay(t, 9) +
                sine(910, t) * 0.45 * decay(t, 11) +
                sine(1480, t) * 0.35 * decay(t, 13) +
                sine(2210, t) * 0.25 * decay(t, 14)) *
              rise(t, 0.002),
          ),
          shape(highpass(noise(sr, 0.7, 167), 2500, sr), sr, (t) => (t < 0.05 ? 0 : decay(t - 0.05, 7) * 0.4)),
        ),
        0.85,
      ),
      sr,
    ),
  'downpour-landing': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.7, (t) => sine(75, t) * decay(t, 14)),
          shape(bandpass(noise(sr, 0.7, 173), 600, 5000, sr), sr, (t) => rise(t, 0.01) * decay(t, 6) * 0.8),
          scale(highpass(crackle(sr, 0.7, 179, 90, 60), 3000, sr), 0.3),
        ),
        0.85,
      ),
      sr,
    ),
  // ---- Sno-Fi Summit: brittle ice (a crack, then shards tinkling), soft snow, a very large Yeti
  'snofi-wall-hit': (sr) =>
    declick(
      normalize(
        sum(
          shape(highpass(noise(sr, 0.8, 181), 2500, sr), sr, (t) => decay(t, 40) * 1.2),
          make(sr, 0.8, (t) => sine(140, t) * 0.5 * decay(t, 25)),
          scale(pings(sr, 0.8, 191, 14, 2500, 7000, 35, 0.03), 0.5),
          scale(highpass(crackle(sr, 0.8, 193, 70, 90), 3000, sr), 0.35),
        ),
        0.85,
      ),
      sr,
    ),
  'snofi-wall-scrape': (sr) =>
    declick(
      normalize(
        sum(
          shape(highpass(crackle(sr, 0.35, 197, 260, 140), 3500, sr), sr, (t) => rise(t, 0.01) * decay(t, 7)),
          shape(highpass(noise(sr, 0.35, 199), 5000, sr), sr, (t) => rise(t, 0.01) * decay(t, 9) * 0.4),
          scale(pings(sr, 0.35, 211, 4, 4000, 8000, 50, 0.05), 0.2),
        ),
        0.6,
      ),
      sr,
    ),
  'hazard-snowball': (sr) =>
    declick(
      normalize(
        sum(
          shape(lowpass(noise(sr, 0.6, 223), 900, sr), sr, (t) => decay(t, 9)),
          make(sr, 0.6, (t) => sine(70, t) * 0.8 * decay(t, 14)),
          scale(bandpass(crackle(sr, 0.6, 227, 60, 45), 600, 3000, sr), 0.35),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-bobsled': (sr) =>
    declick(
      normalize(
        sum(
          make(
            sr,
            0.6,
            (t) =>
              (sine(85, t) * decay(t, 16) +
                sine(480, t) * 0.6 * decay(t, 18) +
                sine(1130, t) * 0.4 * decay(t, 20) +
                sine(1900, t) * 0.25 * decay(t, 24)) *
              rise(t, 0.002),
          ),
          shape(highpass(noise(sr, 0.6, 229), 3000, sr), sr, (t) =>
            t < 0.08 ? 0 : rise(t - 0.08, 0.03) * decay(t - 0.08, 8) * 0.35,
          ),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-icicle': (sr) =>
    declick(
      normalize(
        sum(
          shape(
            highpass(noise(sr, 0.8, 233), 3000, sr),
            sr,
            (t) => decay(t, 55) * 1.3 + (t < 0.07 ? 0 : decay(t - 0.07, 60)),
          ),
          scale(pings(sr, 0.8, 239, 20, 3000, 8000, 30, 0.02), 0.6),
          scale(highpass(crackle(sr, 0.8, 241, 50, 100), 3500, sr), 0.3),
        ),
        0.85,
      ),
      sr,
    ),
  'hazard-yeti-foot': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.8, (t) => sine(55, t) * decay(t, 8) * rise(t, 0.004)),
          shape(lowpass(noise(sr, 0.8, 251), 500, sr), sr, (t) => decay(t, 12)),
          // the grunt: a low falling voice with two harmonics
          make(sr, 0.8, (t) => {
            if (t < 0.12 || t > 0.55) return 0;
            const u = t - 0.12,
              ph = TAU * (108 * u - 34 * u * u);
            return (
              (Math.sin(ph) + 0.6 * Math.sin(2 * ph) + 0.4 * Math.sin(3 * ph)) * 0.45 * Math.sin((Math.PI * u) / 0.43)
            );
          }),
        ),
        0.85,
      ),
      sr,
    ),
  'snofi-icicle-fall': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.9, (t) => (t < 0.25 ? sweep(2400, 900, 0.25, t) * 0.2 * rise(t, 0.03) : 0)),
          make(sr, 0.9, (t) => (t < 0.25 ? 0 : sine(90, t - 0.25) * decay(t - 0.25, 18))),
          shape(highpass(noise(sr, 0.9, 257), 2500, sr), sr, (t) =>
            t < 0.25 ? decay(t, 70) * 0.5 : decay(t - 0.25, 35),
          ),
          scale(pings(sr, 0.9, 263, 12, 2800, 7000, 32, 0.27), 0.45),
        ),
        0.85,
      ),
      sr,
    ),
  'snofi-yeti-stomp': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 1, (t) => (sine(42, t) * decay(t, 5) + sine(63, t) * 0.6 * decay(t, 7)) * rise(t, 0.006)),
          shape(lowpass(noise(sr, 1, 269), 300, sr), sr, (t) => decay(t, 6) * 1.5),
          scale(bandpass(crackle(sr, 1, 271, 50, 40), 500, 2500, sr), 0.2),
        ),
        0.9,
      ),
      sr,
    ),
  'snofi-yeti-wake': (sr) =>
    declick(
      normalize(
        sum(
          shape(lowpass(noise(sr, 2, 277), 700, sr), sr, (t) => rise(t, 0.3) * Math.min(1, (2 - t) / 0.9)),
          make(sr, 2, (t) => {
            if (t < 0.5) return 0;
            const u = t - 0.5,
              ph = TAU * (140 * u - 22 * u * u) + 1.5 * Math.sin(TAU * 5 * u);
            return (
              (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph)) * 0.5 * Math.sin((Math.PI * u) / 1.5)
            );
          }),
        ),
        0.85,
      ),
      sr,
    ),
  // Wind: 2.0 s after the seam crossfade, and the gusts are whole cycles of 0.5 and 1 Hz, so it loops.
  'snofi-blizzard-loop': (sr) => {
    const loop = makeLoop(bandpass(noise(sr, 2.2, 281), 300, 2200, sr), 0.2, sr);
    for (let i = 0; i < loop.length; i++) {
      const t = i / sr;
      loop[i] *= 0.65 + 0.25 * Math.sin(TAU * 0.5 * t) + 0.1 * Math.sin(TAU * t + 1);
    }
    return normalize(loop, 0.6);
  },
  'zone-ice': (sr) =>
    declick(
      normalize(
        sum(
          shape(highpass(noise(sr, 0.7, 283), 4000, sr), sr, (t) => rise(t, 0.08) * decay(t, 3.5)),
          make(
            sr,
            0.7,
            (t) => Math.sin(TAU * 2600 * t + 2 * Math.sin(TAU * 19 * t)) * 0.15 * rise(t, 0.1) * decay(t, 5),
          ),
        ),
        0.7,
      ),
      sr,
    ),
  // Splashing water: churning noise with fast random surges, looped (whole cycles of 4 and 7 Hz in 2 s).
  'zone-water-loop': (sr) => {
    const loop = makeLoop(bandpass(noise(sr, 2.2, 293), 300, 5000, sr), 0.2, sr);
    for (let i = 0; i < loop.length; i++) {
      const t = i / sr;
      loop[i] *= 0.7 + 0.2 * Math.sin(TAU * 4 * t) + 0.1 * Math.sin(TAU * 7 * t + 1);
    }
    return normalize(loop, 0.6);
  },
  // Glassy ice: a high hiss with a fine crackle, looped.
  'zone-ice-loop': (sr) => {
    const loop = makeLoop(
      sum(highpass(noise(sr, 2.2, 307), 3500, sr), scale(highpass(crackle(sr, 2.2, 311, 60, 80), 3000, sr), 0.4)),
      0.2,
      sr,
    );
    return normalize(loop, 0.55);
  },
  'hazard-groomer': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.9, (t) => (sine(48, t) + 0.6 * sine(96, t) + 0.4 * sine(233, t)) * decay(t, 4) * rise(t, 0.002)),
          shape(
            bandpass(noise(sr, 0.9, 313), 300, 2400, sr),
            sr,
            (t) => decay(t, 5) * (0.5 + 0.5 * Math.sign(Math.sin(TAU * 22 * t))) * 0.5,
          ),
          shape(lowpass(noise(sr, 0.9, 317), 900, sr), sr, (t) => decay(t, 9) * 0.6),
        ),
        0.85,
      ),
      sr,
    ),
  'snofi-landing': (sr) =>
    declick(
      normalize(
        sum(
          make(sr, 0.4, (t) => sine(70, t) * decay(t, 16)),
          shape(bandpass(crackle(sr, 0.4, 311, 400, 120), 800, 5000, sr), sr, (t) => decay(t, 12) * 0.8),
        ),
        0.85,
      ),
      sr,
    ),
};

/** Names that have a built-in placeholder. */
export const PLACEHOLDER_SFX: readonly string[] = Object.keys(RECIPES);

/** Mono samples for one sound effect, or null when there is no placeholder for that name. */
export function renderSfx(name: string, sr = PLACEHOLDER_RATE): Float32Array | null {
  const r = RECIPES[name];
  return r ? r(sr) : null;
}

// ---------------------------------------------------------------- music

type Wave = 'sine' | 'tri' | 'square' | 'saw';
const WAVES: Readonly<Record<Wave, (cycles: number) => number>> = {
  sine: (p) => Math.sin(TAU * p),
  tri: (p) => (2 / Math.PI) * Math.asin(Math.sin(TAU * p)),
  square: (p) => (Math.sin(TAU * p) >= 0 ? 0.6 : -0.6),
  saw: (p) => 2 * (p - Math.floor(p + 0.5)) * 0.7,
};

type MusicSpec = {
  bpm: number;
  /** Chord roots in Hz, one per bar; the 4-bar progression repeats to fill `bars`. */
  roots: readonly number[];
  minor: readonly boolean[];
  bars: number;
  bass: Wave;
  arp: Wave;
  fourOnFloor: boolean;
  snare: boolean;
  seed: number;
};

const MUSIC_SPECS: Readonly<Record<string, MusicSpec>> = {
  // A minor / F / C / G: bright, bouncy, a little glassy.
  'music-coral-city': {
    bpm: 124,
    roots: [110, 87.31, 130.81, 98],
    minor: [true, false, false, false],
    bars: 8,
    bass: 'tri',
    arp: 'sine',
    fourOnFloor: false,
    snare: false,
    seed: 101,
  },
  // D minor / Bb / F / C: funkier and more playful.
  // Fallback only: the real selection-screen song ships as public/audio/music/music-menu.mp3.
  'music-menu': {
    bpm: 110,
    roots: [130.81, 110, 87.31, 98],
    minor: [false, true, false, false],
    bars: 4,
    bass: 'tri',
    arp: 'sine',
    fourOnFloor: false,
    snare: false,
    seed: 303,
  },
  'music-downpour-drift': {
    bpm: 134,
    roots: [146.83, 116.54, 174.61, 130.81],
    minor: [true, false, false, false],
    bars: 8,
    bass: 'square',
    arp: 'tri',
    fourOnFloor: true,
    snare: true,
    seed: 202,
  },
  // G minor / Eb / Bb / F: bouncy and a little silly.
  'music-area-fifty-fun': {
    bpm: 140,
    roots: [98, 77.78, 116.54, 87.31],
    minor: [true, false, false, false],
    bars: 8,
    bass: 'square',
    arp: 'sine',
    fourOnFloor: false,
    snare: true,
    seed: 404,
  },
  // A minor / F / D minor / E: slower-feeling and soft.
  'music-sno-fi-summit': {
    bpm: 118,
    roots: [110, 87.31, 73.42, 82.41],
    minor: [true, false, true, false],
    bars: 8,
    bass: 'tri',
    arp: 'tri',
    fourOnFloor: false,
    snare: true,
    seed: 505,
  },
};

export const PLACEHOLDER_MUSIC: readonly string[] = Object.keys(MUSIC_SPECS);

/** A short generated loop (stereo) so each track has something to play before the real song arrives. */
export function renderMusic(id: string, sr = PLACEHOLDER_RATE): { left: Float32Array; right: Float32Array } | null {
  const spec = MUSIC_SPECS[id];
  if (!spec) return null;
  const beat = 60 / spec.bpm,
    bar = beat * 4,
    n = count(sr, bar * spec.bars);
  const L = new Float32Array(n),
    R = new Float32Array(n),
    rand = mulberry32(spec.seed);

  const note = (
    dst: Buf[],
    start: number,
    dur: number,
    freq: number,
    amp: number,
    wave: Wave,
    k: number,
    attack = 0.006,
  ) => {
    const s0 = Math.round(start * sr),
      len = Math.round((dur + 0.3) * sr),
      w = WAVES[wave];
    for (let j = 0; j < len; j++) {
      const t = j / sr,
        release = t < dur ? 1 : Math.max(0, 1 - (t - dur) / 0.3);
      const v = w(freq * t) * Math.min(1, t / attack) * Math.exp(-t * k) * release * amp;
      const idx = (s0 + j) % n; // wraps, so tails fold back into the start of the loop
      for (const d of dst) d[idx] += v;
    }
  };
  const hit = (dst: Buf[], start: number, dur: number, amp: number, k: number, bright: boolean) => {
    const s0 = Math.round(start * sr),
      len = Math.round(dur * sr);
    let prev = 0;
    for (let j = 0; j < len; j++) {
      const t = j / sr,
        x = rand() * 2 - 1,
        y = bright ? x - prev * 0.92 : x;
      prev = x;
      const idx = (s0 + j) % n,
        v = y * Math.exp(-t * k) * amp;
      for (const d of dst) d[idx] += v;
    }
  };
  const kick = (start: number) => {
    const s0 = Math.round(start * sr),
      len = Math.round(0.35 * sr);
    for (let j = 0; j < len; j++) {
      const t = j / sr,
        phase = 45 * t + (85 * (1 - Math.exp(-35 * t))) / 35,
        v = Math.sin(TAU * phase) * Math.exp(-t * 14) * 0.7;
      const idx = (s0 + j) % n;
      L[idx] += v;
      R[idx] += v;
    }
  };

  for (let b = 0; b < spec.bars; b++) {
    const c = b % spec.roots.length,
      root = spec.roots[c],
      third = Math.pow(2, (spec.minor[c] ? 3 : 4) / 12),
      fifth = Math.pow(2, 7 / 12);
    const t0 = b * bar;
    for (const m of [1, third, fifth]) note([L, R], t0, bar, root * 2 * m, 0.05, 'sine', 0.4, 0.05);
    for (let q = 0; q < 4; q++) {
      if (spec.fourOnFloor || q % 2 === 0) kick(t0 + q * beat);
      if (spec.snare && q % 2 === 1) hit([L, R], t0 + q * beat, 0.18, 0.22, 22, true);
    }
    for (let e = 0; e < 8; e++) {
      const te = t0 + (e * beat) / 2;
      if (e % 2 === 1) hit([L, R], te, 0.05, 0.07, 70, true);
      note([L, R], te, beat * 0.42, e % 4 === 3 ? root * 2 : root, 0.3, spec.bass, 6);
      const pattern = [0, 1, 2, 1, 0, 2, 1, 2][e],
        ratio = [1, third, fifth][pattern];
      note(e % 2 === 0 ? [L] : [R], te, beat * 0.4, root * 4 * ratio, 0.14, spec.arp, 7);
    }
  }
  let m = Math.max(peakOf(L), peakOf(R));
  if (m <= 0) m = 1;
  scale(L, 0.85 / m);
  scale(R, 0.85 / m);
  return { left: L, right: R };
}
