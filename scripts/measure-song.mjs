// Measures a song so its loop can be chosen without listening to it: tempo, where the bar lines are,
// how steady the bass is, loudness, and which whole-bar stretches repeat cleanly.
// Used on 2026-11-23 to pick the loops in scripts/music-sources.json.
//
// Two ways to run it:
//   node scripts/measure-song.mjs song.mp3 [bpmGuess]     needs ffmpeg to decode the file
//   the desktop app's browser pane can): paste the three functions, decode with
//   `new OfflineAudioContext(2,1,44100).decodeAudioData(bytes)` and pass [left,right] channel data.
// Not part of the build.

// Measures a decoded song: tempo, beat grid, bass continuity, loudness, and the best whole-bar loop.
// Plain JS, no dependencies: runs in Node (tests) and in a browser page (the real songs).
export function analyzeSong(chs, rate, opt) {
  opt = opt || {};
  const n = chs[0].length,
    m = n >> 1,
    sr = rate / 2,
    x = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    let s = 0;
    for (let c = 0; c < chs.length; c++) s += chs[c][2 * i] + chs[c][2 * i + 1];
    x[i] = s / (2 * chs.length);
  }
  const N = 1024,
    H = 128,
    F = Math.floor((m - N) / H) + 1,
    fps = sr / H;
  // FFT
  const cos = new Float32Array(N / 2),
    sin = new Float32Array(N / 2),
    win = new Float32Array(N),
    rev = new Uint16Array(N);
  for (let i = 0; i < N / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N);
    sin[i] = Math.sin((2 * Math.PI * i) / N);
  }
  for (let i = 0; i < N; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    let r = 0;
    for (let b = 0; b < 10; b++) r |= ((i >> b) & 1) << (9 - b);
    rev[i] = r;
  }
  const re = new Float32Array(N),
    im = new Float32Array(N);
  function fft() {
    for (let s = 2; s <= N; s <<= 1) {
      const h = s >> 1,
        st = N / s;
      for (let i = 0; i < N; i += s)
        for (let j = 0; j < h; j++) {
          const wr = cos[j * st],
            wi = -sin[j * st],
            a = i + j,
            b = a + h,
            tr = re[b] * wr - im[b] * wi,
            ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
    }
  }
  // log bands 40 Hz .. 10 kHz
  const NB = 24,
    edges = [];
  for (let b = 0; b <= NB; b++) edges.push(40 * Math.pow(10000 / 40, b / NB));
  const binHz = sr / N,
    bandOf = new Int8Array(N / 2).fill(-1);
  for (let k = 1; k < N / 2; k++) {
    const f = k * binHz;
    for (let b = 0; b < NB; b++)
      if (f >= edges[b] && f < edges[b + 1]) {
        bandOf[k] = b;
        break;
      }
  }
  const bands = new Float32Array(F * NB),
    bass = new Float32Array(F),
    sub = new Float32Array(F),
    mid = new Float32Array(F),
    tot = new Float32Array(F);
  const kBassHi = Math.floor(150 / binHz),
    kSubHi = Math.floor(60 / binHz),
    kMidHi = Math.floor(500 / binHz);
  for (let t = 0; t < F; t++) {
    const o = t * H;
    for (let i = 0; i < N; i++) {
      re[rev[i]] = x[o + i] * win[i];
      im[rev[i]] = 0;
    }
    fft();
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      tot[t] += p;
      if (k <= kBassHi) {
        bass[t] += p;
        if (k <= kSubHi) sub[t] += p;
      } else if (k <= kMidHi) mid[t] += p;
      const b = bandOf[k];
      if (b >= 0) bands[t * NB + b] += p;
    }
  }
  // onset envelope: spectral flux over log bands
  const on = new Float32Array(F),
    lowOn = new Float32Array(F);
  for (let t = 1; t < F; t++) {
    let s = 0,
      l = 0;
    for (let b = 0; b < NB; b++) {
      const d = Math.log1p(1000 * bands[t * NB + b]) - Math.log1p(1000 * bands[(t - 1) * NB + b]);
      if (d > 0) {
        s += d;
        if (b < 5) l += d;
      }
    }
    on[t] = s;
    lowOn[t] = l;
  }
  const at = (a, p) => {
    const i = Math.floor(p);
    if (i < 0 || i + 1 >= a.length) return 0;
    const f = p - i;
    return a[i] * (1 - f) + a[i + 1] * f;
  };
  // tempo: pulse-train score (beats + half-weight off-beats), coarse then fine
  function score(bpm, phStep) {
    const P = (fps * 60) / bpm;
    let best = -1,
      bph = 0;
    for (let ph = 0; ph < P; ph += phStep) {
      let s = 0;
      for (let p = ph; p < F - 1; p += P) s += at(on, p) + 0.5 * at(on, p + P / 2);
      if (s > best) {
        best = s;
        bph = ph;
      }
    }
    return [best / (F / P), bph, P];
  }
  const lo = opt.bpmLo || 110,
    hi = opt.bpmHi || 175;
  let top = [];
  for (let bpm = lo; bpm <= hi; bpm += 0.1) {
    const [s] = score(bpm, 2);
    top.push([s, bpm]);
  }
  top.sort((a, b) => b[0] - a[0]);
  const coarse = top[0][1];
  let bestBpm = coarse,
    bs = -1,
    bph = 0,
    P = 0;
  for (let bpm = coarse - 0.15; bpm <= coarse + 0.15; bpm += 0.002) {
    const [s, ph, p] = score(bpm, 0.5);
    if (s > bs) {
      bs = s;
      bestBpm = bpm;
      bph = ph;
      P = p;
    }
  }
  // other tempo candidates (distinct)
  const cands = [];
  for (const [s, b] of top) {
    if (cands.every((c) => Math.abs(c[1] - b) > 3)) cands.push([+s.toFixed(3), +b.toFixed(1)]);
    if (cands.length >= 4) break;
  }
  // tempo steadiness: best phase per quarter of the song with the global period
  const drift = [];
  for (let q = 0; q < 4; q++) {
    const a = Math.floor((F * q) / 4),
      b = Math.floor((F * (q + 1)) / 4);
    let best = -1,
      bp = 0;
    for (let d = -P / 2; d < P / 2; d += 0.5) {
      let s = 0;
      const k0 = Math.ceil((a - bph - d) / P);
      for (let p = bph + d + k0 * P; p < b; p += P) s += at(on, p);
      if (s > best) {
        best = s;
        bp = d;
      }
    }
    drift.push(Math.round((bp / fps) * 1000));
  }
  // downbeat: which beat of four carries the most low-band onsets
  const nBeats = Math.floor((F - 1 - bph) / P);
  const acc = [0, 0, 0, 0];
  for (let k = 0; k < nBeats; k++) acc[k % 4] += at(lowOn, bph + k * P);
  const down = acc.indexOf(Math.max(...acc));
  const frameT = (f) => (f * H + N / 2) / sr; // centre of frame f, seconds
  let beatSec = P / fps,
    barSec = 4 * beatSec,
    bar0 = frameT(bph + down * P) - N / 4 / sr; // flux peaks about a quarter window before the centre reaches the hit
  if (opt.bpm) {
    beatSec = 60 / opt.bpm;
    barSec = 4 * beatSec;
  } // a known tempo and first bar line (from barGrid) beat the estimate
  if (opt.bar0 != null) bar0 = opt.bar0;
  const nBars = Math.floor((m / sr - bar0) / barSec);
  // per-bar levels
  const dB = (v) => 10 * Math.log10(v + 1e-12);
  const bassAll = Array.from(bass).sort((a, b) => a - b),
    bassRef = dB(bassAll[Math.floor(F * 0.95)]);
  const fOf = (s) => Math.max(0, Math.min(F - 1, Math.round((s * sr - N / 2) / H)));
  const bars = [];
  for (let i = 0; i < nBars; i++) {
    const a = fOf(bar0 + i * barSec),
      b = fOf(bar0 + (i + 1) * barSec);
    let e = 0,
      bs2 = 0,
      gap = 0;
    for (let t = a; t < b; t++) {
      e += tot[t];
      bs2 += bass[t];
      if (dB(bass[t]) < bassRef - 12) gap++;
    }
    bars.push({ e: dB(e / (b - a)), bass: dB(bs2 / (b - a)), gap: gap / (b - a) });
  }
  const med = (a) => {
    const s = [...a].sort((p, q) => p - q);
    return s[s.length >> 1];
  };
  const eMed = med(bars.map((b) => b.e)),
    bMed = med(bars.map((b) => b.bass));
  // loop candidates: whole bars, multiples of 8 (then 4), scored on how alike the music is around the two cut points
  const feat = (s, len) => {
    const a = fOf(s),
      b = fOf(s + len),
      v = [];
    for (let t = a; t < b; t += 4) for (let k = 0; k < NB; k++) v.push(Math.log1p(1000 * bands[t * NB + k]));
    return v;
  };
  const cosSim = (a, b) => {
    const L = Math.min(a.length, b.length);
    let d = 0,
      x2 = 0,
      y2 = 0,
      ma = 0,
      mb = 0;
    for (let i = 0; i < L; i++) {
      ma += a[i];
      mb += b[i];
    }
    ma /= L;
    mb /= L;
    for (let i = 0; i < L; i++) {
      const p = a[i] - ma,
        q = b[i] - mb;
      d += p * q;
      x2 += p * p;
      y2 += q * q;
    }
    return d / Math.sqrt(x2 * y2 + 1e-12);
  };
  const loops = [];
  const minBars = opt.minBars || 40;
  for (let i = 0; i < nBars; i++)
    for (let L = nBars - i; L >= minBars; L--) {
      if (L % 4) continue;
      const j = i + L;
      if (j > nBars) continue;
      const s = bar0 + i * barSec,
        e = bar0 + j * barSec;
      if (s < 0.03 || e > m / sr - 0.05) continue;
      if (opt.pick && !opt.pick(i, L)) continue;
      // what follows the end in the file vs what will follow it in the loop (the start), and the same for what comes before
      const haveAfter = j + 2 <= nBars,
        haveBefore = i >= 2;
      const after = haveAfter ? cosSim(feat(s, 2 * barSec), feat(e, 2 * barSec)) : null;
      const before = haveBefore ? cosSim(feat(s - 2 * barSec, 2 * barSec), feat(e - 2 * barSec, 2 * barSec)) : null;
      // levels just inside each end of the loop against the song's median
      const lvl = (k) => Math.abs(bars[k].e - eMed) + Math.abs(bars[k].bass - bMed);
      const edge = (lvl(i) + lvl(Math.min(i + 1, nBars - 1)) + lvl(j - 1) + lvl(j - 2)) / 4;
      const inside = bars.slice(i, j),
        gap = inside.reduce((a, b) => a + b.gap, 0) / L,
        weak = inside.filter((b) => b.bass < bMed - 6).length;
      const sim = ((after ?? before ?? 0) + (before ?? after ?? 0)) / 2;
      const phrase = L % 16 === 0 ? 0.06 : L % 8 === 0 ? 0.03 : 0;
      loops.push({
        i,
        L,
        s: +s.toFixed(4),
        e: +e.toFixed(4),
        after: after == null ? null : +after.toFixed(3),
        before: before == null ? null : +before.toFixed(3),
        edge: +edge.toFixed(1),
        gap: +gap.toFixed(3),
        weak,
        score: +(sim + phrase - edge * 0.03 - weak * 0.01 + L * 0.0015).toFixed(3),
      });
    }
  loops.sort((a, b) => b.score - a.score);
  // whole-song numbers
  let sum = 0,
    peak = 0;
  for (let i = 0; i < m; i++) {
    sum += x[i] * x[i];
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
  }
  let ch = 0;
  for (let c = 0; c < chs.length; c++)
    for (let i = 0; i < n; i += 7) {
      const a = Math.abs(chs[c][i]);
      if (a > ch) ch = a;
    }
  const S = (a) => {
      let s = 0;
      for (let i = 0; i < F; i++) s += a[i];
      return s;
    },
    T = S(tot);
  let gapF = 0,
    runs = 0,
    run = 0,
    longest = 0;
  for (let t = 0; t < F; t++) {
    if (dB(bass[t]) < bassRef - 12) {
      gapF++;
      run++;
    } else {
      if ((run * 1000) / fps >= 120) runs++;
      if (run > longest) longest = run;
      run = 0;
    }
  }
  // first and last audible moments, and the level through the song in 8-bar steps
  let first = 0;
  while (first < m && Math.abs(x[first]) < 0.003) first++;
  let last = m - 1;
  while (last > 0 && Math.abs(x[last]) < 0.003) last--;
  const eight = [];
  for (let i = 0; i + 8 <= nBars; i += 8) {
    const sl = bars.slice(i, i + 8);
    eight.push([
      Math.round(sl.reduce((a, b) => a + b.e, 0) / 8 - eMed),
      Math.round(sl.reduce((a, b) => a + b.bass, 0) / 8 - bMed),
      +(sl.reduce((a, b) => a + b.gap, 0) / 8).toFixed(2),
    ]);
  }
  return {
    dur: +(n / rate).toFixed(3),
    bpm: +bestBpm.toFixed(3),
    tempoCands: cands,
    driftMs: drift,
    beatSec: +beatSec.toFixed(5),
    barSec: +barSec.toFixed(5),
    bar0: +bar0.toFixed(4),
    nBars,
    downAcc: acc.map((v) => Math.round(v)),
    rmsDb: +(10 * Math.log10(sum / m)).toFixed(1),
    peak: +ch.toFixed(3),
    share: {
      sub60: +((S(sub) / T) * 100).toFixed(1),
      bass150: +((S(bass) / T) * 100).toFixed(1),
      mid150to500: +((S(mid) / T) * 100).toFixed(1),
    },
    bassGap: { frac: +(gapF / F).toFixed(3), gapsOver120ms: runs, longestMs: Math.round((longest * 1000) / fps) },
    barGap: bars.map((b) => Math.min(9, Math.floor(b.gap * 10))).join(''), // per bar: tenths of the bar with the bass 12 dB down
    audible: [+(first / sr).toFixed(3), +(last / sr).toFixed(3)],
    eightBar_e_bass_gap: eight,
    loops: loops.slice(0, opt.top || 5),
  };
}

// How steady is the low end? Low-passes the song, takes a 50 ms level every 10 ms, and reports how far and how often it falls below its own loud level (95th percentile).
export function bassProfile(chs, rate, fc, from, to) {
  const n = chs[0].length,
    a0 = Math.floor((from || 0) * rate),
    a1 = Math.min(n, Math.floor((to || n / rate) * rate));
  const lp = (x, fc, Q) => {
    const w = (2 * Math.PI * fc) / rate,
      al = Math.sin(w) / (2 * Q),
      c = Math.cos(w),
      b0 = (1 - c) / 2 / (1 + al),
      b1 = (1 - c) / (1 + al),
      b2 = b0,
      A1 = (-2 * c) / (1 + al),
      A2 = (1 - al) / (1 + al);
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      const v = b0 * x[i] + b1 * x1 + b2 * x2 - A1 * y1 - A2 * y2;
      x2 = x1;
      x1 = x[i];
      y2 = y1;
      y1 = v;
      y[i] = v;
    }
    return y;
  };
  let x = new Float32Array(a1 - a0);
  for (let i = a0; i < a1; i++) {
    let s = 0;
    for (let c = 0; c < chs.length; c++) s += chs[c][i];
    x[i - a0] = s / chs.length;
  }
  x = lp(lp(x, fc, 0.5412), fc, 1.3066);
  const hop = Math.round(rate * 0.01),
    w = Math.round(rate * 0.05),
    lev = [];
  for (let o = 0; o + w <= x.length; o += hop) {
    let s = 0;
    for (let i = o; i < o + w; i++) s += x[i] * x[i];
    lev.push(10 * Math.log10(s / w + 1e-12));
  }
  const srt = [...lev].sort((p, q) => p - q),
    pc = (p) => srt[Math.floor((srt.length - 1) * p)],
    ref = pc(0.95);
  const below = (d) => +(lev.filter((v) => v < ref - d).length / lev.length).toFixed(3);
  let run = 0,
    drops = 0,
    longest = 0;
  for (const v of lev) {
    if (v < ref - 20) {
      run++;
    } else {
      if (run >= 15) drops++;
      if (run > longest) longest = run;
      run = 0;
    }
  }
  if (run >= 15) drops++;
  if (run > longest) longest = run;
  return {
    fc,
    secs: +((a1 - a0) / rate).toFixed(1),
    p95: +ref.toFixed(1),
    p50: +(pc(0.5) - ref).toFixed(1),
    p25: +(pc(0.25) - ref).toFixed(1),
    p10: +(pc(0.1) - ref).toFixed(1),
    p5: +(pc(0.05) - ref).toFixed(1),
    below12: below(12),
    below20: below(20),
    below30: below(30),
    dropsOver150ms: drops,
    dropsPerMin: +((drops / ((a1 - a0) / rate)) * 60).toFixed(1),
    longestMs: longest * 10,
  };
}

// Exact tempo and where the kick and snare sit inside the bar, from time-domain onsets (2 ms steps).
export function barGrid(chs, rate, bpmGuess) {
  const n = chs[0].length,
    x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < chs.length; c++) s += chs[c][i];
    x[i] = s / chs.length;
  }
  const bq = (x, type, fc, Q) => {
    const w = (2 * Math.PI * fc) / rate,
      al = Math.sin(w) / (2 * Q),
      c = Math.cos(w),
      a0 = 1 + al;
    let b0, b1, b2;
    if (type === 'lp') {
      b0 = (1 - c) / 2;
      b1 = 1 - c;
      b2 = b0;
    } else {
      b0 = (1 + c) / 2;
      b1 = -(1 + c);
      b2 = b0;
    }
    b0 /= a0;
    b1 /= a0;
    b2 /= a0;
    const A1 = (-2 * c) / a0,
      A2 = (1 - al) / a0;
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      const v = b0 * x[i] + b1 * x1 + b2 * x2 - A1 * y1 - A2 * y2;
      x2 = x1;
      x1 = x[i];
      y2 = y1;
      y1 = v;
      y[i] = v;
    }
    return y;
  };
  const step = Math.round(rate * 0.002),
    dt = step / rate;
  function onsets(y) {
    const k = Math.exp(-1 / (rate * 0.006));
    let e = 0;
    const env = [];
    for (let i = 0; i < y.length; i++) {
      e = k * e + (1 - k) * y[i] * y[i];
      if (i % step === 0) env.push(Math.log10(e + 1e-9));
    }
    const d = new Float32Array(env.length);
    for (let i = 5; i < env.length; i++) {
      const v = env[i] - env[i - 5];
      d[i] = v > 0 ? v : 0;
    }
    const srt = Array.from(d).sort((a, b) => a - b),
      thr = 0.3 * srt[Math.floor(srt.length * 0.995)];
    const out = [];
    let last = -1e9;
    for (let i = 1; i < d.length - 1; i++) {
      if (d[i] > thr && d[i] >= d[i - 1] && d[i] > d[i + 1]) {
        // back up to where the rise began (the hit itself), not the steepest point
        let j = i;
        while (j > 0 && d[j - 1] > d[i] * 0.15) j--;
        if ((j - last) * dt > 0.09) {
          out.push([j * dt, d[i]]);
          last = j;
        }
      }
    }
    return out;
  }
  const kick = onsets(bq(bq(x, 'lp', 150, 0.5412), 'lp', 150, 1.3066)),
    snr = onsets(bq(bq(x, 'hp', 1500, 0.5412), 'hp', 1500, 1.3066));
  const R = (bpm, sets) => {
    const T = 30 / bpm;
    let cr = 0,
      ci = 0,
      w = 0;
    for (const set of sets)
      for (const [t, a] of set) {
        const ph = (2 * Math.PI * t) / T;
        cr += a * Math.cos(ph);
        ci += a * Math.sin(ph);
        w += a;
      }
    return Math.hypot(cr, ci) / w;
  };
  let best = 0,
    bpm = bpmGuess;
  for (let b = bpmGuess - 0.4; b <= bpmGuess + 0.4; b += 0.001) {
    const r = R(b, [kick, snr]);
    if (r > best) {
      best = r;
      bpm = b;
    }
  }
  const B = 240 / bpm,
    bin = 0.005,
    nb = Math.round(B / bin);
  const fold = (set) => {
    const h = new Float32Array(nb);
    for (const [t, a] of set) {
      h[Math.floor(((t % B) / B) * nb) % nb] += a;
    }
    const sm = new Float32Array(nb);
    for (let i = 0; i < nb; i++) sm[i] = h[(i + nb - 1) % nb] + h[i] + h[(i + 1) % nb];
    const pk = [];
    for (let i = 0; i < nb; i++)
      if (sm[i] >= sm[(i + nb - 1) % nb] && sm[i] > sm[(i + 1) % nb])
        pk.push([Math.round(((i * B) / nb) * 1000), +sm[i].toFixed(1)]);
    pk.sort((a, b) => b[1] - a[1]);
    return pk.slice(0, 7);
  };
  return {
    bpm: +bpm.toFixed(3),
    R: +best.toFixed(3),
    Rround: +R(Math.round(bpm), [kick, snr]).toFixed(3),
    barMs: Math.round(B * 1000),
    beatMs: Math.round(B * 250),
    kicks: kick.length,
    snares: snr.length,
    firstKick: kick.slice(0, 3).map((k) => +k[0].toFixed(3)),
    firstSnare: snr.slice(0, 3).map((k) => +k[0].toFixed(3)),
    kickAtMsInBar: fold(kick),
    snareAtMsInBar: fold(snr),
  };
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  const { execFileSync } = await import('node:child_process');
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/measure-song.mjs song.mp3 [bpmGuess]');
    process.exit(1);
  }
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '44100', '-'], {
    maxBuffer: 1 << 30,
  });
  const a = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4),
    n = a.length / 2,
    L = new Float32Array(n),
    R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = a[2 * i];
    R[i] = a[2 * i + 1];
  }
  const song = analyzeSong([L, R], 44100, { minBars: 16 });
  const grid = barGrid([L, R], 44100, Number(process.argv[3]) || Math.round(song.bpm));
  // Loops again on the precise grid: bar lines at the strongest kick position, 12 ms early so the seam sits before the hit.
  const bar0 = ((grid.kickAtMsInBar[0]?.[0] ?? 0) / 1000 - 0.012 + grid.barMs / 1000) % (grid.barMs / 1000);
  console.log(
    JSON.stringify(
      {
        grid,
        bar0: +bar0.toFixed(4),
        song: analyzeSong([L, R], 44100, { bpm: grid.bpm, bar0, minBars: 16, top: 6 }),
        lowEnd300: bassProfile([L, R], 44100, 300),
        lowEnd150: bassProfile([L, R], 44100, 150),
      },
      null,
      1,
    ),
  );
}
