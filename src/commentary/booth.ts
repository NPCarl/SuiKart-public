// Reg Ledger's booth in the game. The race
// server picks his lines (shared/commentary/director.ts) and sends a cue (in a cup race, src/commentary/cupReg.ts does); this plays the matching clip on the voice bus and dips the music
//
// recorded several times (<id>.t2, <id>.t3), which take. Before a line he may say who it is about: the racer's name
// (a clip the name box made, fetched from /api/reg/name) or their kart's.
//
// The booth's sound (a faint room, a broadcast-microphone tone, room tone under the race) is built but off until the
import type { AudioCore } from '../audio/core.ts';
import type { CommentaryMsg } from '../../shared/net/protocol.ts';
import { LINE_ID, NOISES } from '../../shared/commentary/cue.ts';

/** public/reg/manifest.json: which clips exist (id -> file), written by scripts/reg-voice/render.py. */
type Manifest = { v?: string; files: Record<string, string> };
type Playing = {
  p: number;
  sources: AudioBufferSourceNode[];
  gain: GainNode | null;
  until: number;
  timer: number;
  /** What is playing and when (AudioContext time), to find the next pause in his sentence. */
  parts: { at: number; b: AudioBuffer }[];
};
/** A racer he has a clip of the name of: the clip's key and the voices it exists in (c calm, h excited, k hungover). */
export type NamedRacer = { kart: number; nk?: string; nv?: string };
const NAME_KEY = /^[0-9a-f]{16}$/,
  VOICE_LETTER: Record<string, string> = { calm: 'c', hype: 'h', hungover: 'k' };
/** A line cut off by a bigger moment fades out over this long (s): a real voice stops, it does not click. */
const CUT_FADE = 0.07;
const PAUSE_S = 0.12,
  PAUSE_WAIT = 0.9;
/** A line from the nightly writers' room (shared/progression/regDaily.ts). */
const DAILY_ID = /^d-\d{8}-\d{1,3}(-k)?$/;
const ROOM_KEY = 'suikart.reg.room';
/** A clip that is not ready this long after its cue is skipped; longer at the start, while the track loads too. */
const LOAD_WAIT_MS = 1400,
  FIRST_WAIT_MS = 4000,
  FIRST_SPAN_MS = 8000;
/** A cue that can't cut in waits this long at most for the line on air to finish. */
const QUEUE_MS = 3500;
/** While a cue's clips load, the booth counts as busy for this long. */
const HOLD_MS = 3000;
/** He has a voice once at least this many clips exist (before that the game hides him: no switch, no slider). */
const READY_CLIPS = 40;
/** What each game used to remember having heard; the race server keeps that now, for the whole lobby. */
const OLD_HEARD_KEY = 'suikart.reg.heard';

/** The breath between two sentences joined in one cue (s). */
const BREATH_S = 0.35;
/** How loud the producer's mumble in his earpiece plays against his voice. */
const EARPIECE_GAIN = 0.22;

export class Booth {
  private manifest: Promise<Manifest | null>;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private playing: Playing | null = null;
  private queued: { m: CommentaryMsg; at: number } | null = null;
  private live = false;
  private begunAt = 0;
  private readonly racers = new Map<number, { key: string; voices: string }>();
  /** Each kart's model id in this race (for "The Ice Shark." when he has no clip of the racer's name). */
  private kartIds: readonly string[] = [];
  private readonly nameBuffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly roomOn: boolean;
  private room: { ctx: AudioContext; input: GainNode } | null = null;
  private tone: AudioBufferSourceNode | null = null;
  /** True once his clips are in this build (the lobby switch and the panel's Commentator rows show then). */
  ready = false;

  constructor(
    private readonly core: AudioCore,
    private readonly baseUrl: string,
    onReady?: () => void,
  ) {
    core.onSettings((s) => {
      if (!s.regOn || s.reg === 0) this.stop();
    });
    this.roomOn = roomSetting();
    try {
      localStorage.removeItem(OLD_HEARD_KEY);
    } catch {
      /* storage blocked */
    }
    this.manifest = fetch(`${baseUrl}reg/manifest.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
      .catch(() => null);
    void this.manifest.then((m) => {
      this.ready = !!m && Object.keys(m.files ?? {}).length >= READY_CLIPS;
      if (this.ready) onReady?.();
    });
  }

  /** A multiplayer race is starting. Fetches his noises, and his clips of the racers' names. */
  begin(humans: readonly NamedRacer[] = [], kartIds: readonly string[] = []) {
    this.stop();
    this.live = true;
    this.begunAt = performance.now();
    this.racers.clear();
    this.kartIds = kartIds;
    for (const h of humans) {
      if (!h.nk || !NAME_KEY.test(h.nk) || !h.nv) continue;
      this.racers.set(h.kart, { key: h.nk, voices: h.nv });
      for (const [voice, letter] of Object.entries(VOICE_LETTER))
        if (h.nv.includes(letter)) void this.nameClip(h.nk, voice);
    }
    void this.manifest.then((m) => {
      if (m) for (const n of NOISES) void this.clip('noise-' + n);
    });
    this.roomTone(true);
  }
  /**
   * The lobby show: Reg is live while a game fills. `players` is the lobby's queue (a cue about player n is about
   * players[n]); called as the queue changes.
   */
  lobby(players: readonly { kart?: string; nk?: string; nv?: string }[]) {
    if (!this.live) {
      this.live = true;
      this.begunAt = performance.now();
      void this.manifest.then((m) => {
        if (m) for (const n of NOISES) void this.clip('noise-' + n);
      });
    }
    this.racers.clear();
    players.forEach((p, i) => {
      if (p.nk && NAME_KEY.test(p.nk) && p.nv) this.racers.set(i, { key: p.nk, voices: p.nv });
    });
    this.kartIds = players.map((p) => p.kart ?? '');
  }
  /** Left the race (results closed, menu): silence. */
  end() {
    this.live = false;
    this.stop();
    this.roomTone(false);
  }

  /** A cue from the race server. */
  cue(m: CommentaryMsg) {
    if (!this.live || !this.ready || !this.core.settings.regOn || this.core.settings.reg === 0) return;
    if (!LINE_ID.test(m.c)) return;
    const now = performance.now();
    if (this.playing && now < this.playing.until) {
      // He finishes his sentence: anything but the start or the winner waits its turn.
      if (!m.ur) {
        if (!this.queued || m.p >= this.queued.m.p) this.queued = { m, at: now };
        return;
      }
      const at = this.nextPause();
      this.cut(at);
      void this.play(m, at);
      return;
    }
    void this.play(m);
  }
  /** When (AudioContext time) the line playing next draws breath: a pause inside a clip or the gap after one. */
  private nextPause(): number {
    const ctx = this.core.ctx,
      p = this.playing;
    if (!ctx || !p) return 0;
    const now = ctx.currentTime + 0.03;
    for (const { at, b } of p.parts) {
      for (const x of [...pausesIn(b).map((s) => at + s), at + b.duration])
        if (x >= now) return x - now <= PAUSE_WAIT ? x : ctx.currentTime;
    }
    return ctx.currentTime;
  }

  private async play(m: CommentaryMsg, startAt = 0) {
    const s = this.core.settings,
      files = (await this.manifest)?.files ?? {};
    // The line (the crude one with Clean language off), in the take the server picked for the whole race.
    const line =
      !s.clean && m.x && LINE_ID.test(m.x) && files[m.x] ? m.x : files[m.c] || DAILY_ID.test(m.c) ? m.c : null;
    if (!line) return;
    const id = DAILY_ID.test(line) ? line : takeOf(line, m.tk, files);
    // `@<kart>` in the sequence: that racer's name in the cue's voice, else their kart's name (a line in the middle of a
    // sentence: "Lost last time to... Dusty Merkin. Revenge is on.").
    const voice = m.v ?? m.nm ?? 'calm';
    const qi = (m.q ?? []).map((x, i) => ({ x, i })).filter(({ x }) => LINE_ID.test(x) || /^@\d{1,2}$/.test(x)),
      q = qi.map((v) => v.x);
    const noise = m.w && (NOISES as readonly string[]).includes(m.w) ? 'noise-' + m.w : null;
    // Hold the booth while the clips load, so another cue waits or cuts in properly.
    const slot: Playing = { p: m.p, sources: [], gain: null, until: performance.now() + HOLD_MS, timer: 0, parts: [] };
    this.cut();
    this.playing = slot;
    const bridge = m.b && LINE_ID.test(m.b) && files[m.b] ? m.b : null;
    // Who it is about: the racer's name when there is a clip of it in this voice, else their kart's name.
    const racer = m.nm && m.n !== undefined ? this.racers.get(m.n) : undefined;
    const named =
      racer && m.nm && racer.voices.includes(VOICE_LETTER[m.nm] ?? '?') ? this.nameClip(racer.key, m.nm) : null;
    const kart = m.k && LINE_ID.test(m.k) && files[m.k] ? this.clip(takeOf(m.k, m.tk, files)) : null;
    const who = Promise.all([named, kart]).then(([a, b]) => a ?? b ?? null);
    const ids = [...(noise ? [noise] : []), ...(bridge ? [bridge] : []), 'who', id, ...q];
    const loaded = await Promise.race([
      Promise.all(
        ids.map((x) =>
          x === 'who' ? who : x.startsWith('@') ? this.racerClip(Number(x.slice(1)), voice, files, m.tk) : this.clip(x),
        ),
      ),
      new Promise<null>((r) =>
        setTimeout(() => r(null), performance.now() - this.begunAt < FIRST_SPAN_MS ? FIRST_WAIT_MS : LOAD_WAIT_MS),
      ),
    ]);
    if (this.playing !== slot || !this.live) return;
    const ctx = this.core.ctx,
      bus = this.core.voice;
    // Every spoken part must be there (a noise may be missing, and so may who it is about, unless the line makes no
    // sense without it); otherwise he says nothing.
    const parts = loaded ? ids.map((x, i) => ({ x, b: loaded[i] })) : null;
    const optional = (x: string) => x.startsWith('noise-') || (x === 'who' && !m.r);
    // Under his breath: quieter, and a little duller, as if he has leaned back from the microphone.
    if (!ctx || !bus || ctx.state !== 'running' || !parts || !parts.filter((v) => !optional(v.x)).every((v) => v.b)) {
      this.done(slot);
      return;
    }
    // One gain for the whole cue, so a bigger moment can fade it out; his own words go through the booth's sound.
    const gain = ctx.createGain();
    gain.connect(this.output(ctx, bus));
    slot.gain = gain;
    if (m.u) gain.gain.value = 0.38;
    let ear: GainNode | null = null;
    const earpiece = () => {
      if (!ear) {
        ear = ctx.createGain();
        ear.gain.value = EARPIECE_GAIN;
        ear.connect(gain);
      }
      return ear;
    };
    // A breath before a part that starts a new sentence (the director marks them), so two thoughts don't run together.
    const first = ids.indexOf(id) + 1,
      breaths = new Set(qi.flatMap((v, j) => (m.bk?.includes(v.i) ? [first + j] : [])));
    let t = Math.max(ctx.currentTime + 0.02, startAt);
    for (const [n, { x, b }] of parts.entries()) {
      if (breaths.has(n)) t += BREATH_S;
      if (!b) continue;
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(x === 'noise-earpiece' ? earpiece() : gain);
      src.start(t);
      slot.sources.push(src);
      slot.parts.push({ at: t, b });
      t +=
        b.duration +
        (x.startsWith('noise-')
          ? 0.05
          : x === bridge
            ? 0.15
            : x === 'who' || x.startsWith('@')
              ? 0.12
              : x === id
                ? 0.12
                : 0.18);
    }
    const ms = (t - ctx.currentTime) * 1000;
    slot.until = performance.now() + ms;
    this.core.duckMusic(true);
    slot.timer = window.setTimeout(() => this.done(slot), ms);
  }

  /** Where a cue's sound goes: the voice bus, through the booth's own sound when that is on. */
  private output(ctx: AudioContext, bus: AudioNode): AudioNode {
    if (!this.roomOn) return bus;
    if (this.room?.ctx !== ctx) this.room = { ctx, input: boothSound(ctx, bus) };
    return this.room.input;
  }
  /** Room tone: the booth's faint air under the race, so his lines do not come out of dead silence. */
  private roomTone(on: boolean) {
    try {
      this.tone?.stop();
    } catch {
      /* not started */
    }
    this.tone = null;
    const ctx = this.core.ctx,
      bus = this.core.voice;
    if (!on || !this.roomOn || !ctx || !bus) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, 2.5, true);
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.value = 0.012;
    src.connect(lp);
    lp.connect(g);
    g.connect(bus);
    src.start();
    this.tone = src;
  }

  /** A racer, said in the middle of a sentence: their name clip in this voice, else their kart's name, else nothing. */
  private async racerClip(
    kart: number,
    voice: string,
    files: Record<string, string>,
    tk: number | undefined,
  ): Promise<AudioBuffer | null> {
    const r = this.racers.get(kart);
    if (r && r.voices.includes(VOICE_LETTER[voice] ?? '?')) {
      const b = await this.nameClip(r.key, voice);
      if (b) return b;
    }
    const id = this.kartIds[kart];
    if (!id || !/^[a-z0-9]{1,24}$/.test(id)) return null;
    const line = `kart-${id}${voice === 'hype' ? '-h' : voice === 'hungover' ? '-k' : ''}`;
    return files[line] ? this.clip(takeOf(line, tk, files)) : null;
  }

  /** His clip of a racer's name in one voice. */
  private nameClip(key: string, voice: string): Promise<AudioBuffer | null> {
    const k = key + '/' + voice;
    let p = this.nameBuffers.get(k);
    if (!p) {
      p = (async () => {
        const ctx = this.core.ensure();
        if (!ctx || !NAME_KEY.test(key) || !VOICE_LETTER[voice]) return null;
        try {
          const r = await fetch(`/api/reg/name/${key}/${voice}.mp3`);
          if (!r.ok) return null;
          return await ctx.decodeAudioData(await r.arrayBuffer());
        } catch {
          return null;
        }
      })();
      this.nameBuffers.set(k, p);
      void p.then((b) => {
        if (!b) this.nameBuffers.delete(k);
      });
    }
    return p;
  }

  private done(slot: Playing) {
    if (this.playing !== slot) return;
    this.playing = null;
    this.core.duckMusic(false);
    const q = this.queued;
    this.queued = null;
    if (q && performance.now() - q.at < QUEUE_MS && this.live) void this.play(q.m);
  }

  /**
   * Stops the line on air (the start or the winner is coming in): a quick fade, like a voice breaking off, at `at`
   * (AudioContext time: the next pause in his sentence), or now.
   */
  private cut(at = 0) {
    const p = this.playing;
    if (!p) return;
    this.playing = null;
    clearTimeout(p.timer);
    const ctx = this.core.ctx,
      t = ctx ? Math.max(ctx.currentTime, at) : 0;
    if (ctx && p.gain) {
      p.gain.gain.cancelScheduledValues(ctx.currentTime);
      p.gain.gain.setValueAtTime(p.gain.gain.value, t);
      p.gain.gain.linearRampToValueAtTime(0, t + CUT_FADE);
    }
    for (const s of p.sources) {
      try {
        s.stop(ctx ? t + CUT_FADE + 0.01 : 0);
      } catch {
        /* not started */
      }
    }
  }
  private stop() {
    this.cut();
    this.queued = null;
    this.core.duckMusic(false);
  }

  private clip(id: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(id);
    if (!p) {
      p = (async () => {
        const ctx = this.core.ensure();
        // Last night's fresh lines live on the game site, not in the build.
        if (DAILY_ID.test(id)) {
          if (!ctx) return null;
          try {
            const r = await fetch(`/api/reg/daily/${id}.mp3`);
            return r.ok ? await ctx.decodeAudioData(await r.arrayBuffer()) : null;
          } catch {
            return null;
          }
        }
        const m = await this.manifest;
        const file = m?.files[id];
        if (!file || !ctx || !/^[a-z0-9-]+(\.t[2-9])?\.(mp3|ogg|wav)$/.test(file)) return null;
        try {
          const r = await fetch(`${this.baseUrl}reg/${file}${m.v ? '?v=' + encodeURIComponent(m.v) : ''}`);
          if (!r.ok) return null;
          return await ctx.decodeAudioData(await r.arrayBuffer());
        } catch {
          return null;
        }
      })();
      this.buffers.set(id, p);
      // A failed fetch may be tried again next race.
      void p.then((b) => {
        if (!b) this.buffers.delete(id);
      });
    }
    return p;
  }
}

/** The take of a line to play: the server's number picks among the recordings there are (<id>, <id>.t2, <id>.t3). */
/**
 * Where a clip has pauses (s from its start): stretches of near-silence of at least PAUSE_S inside it, where he can be
 * cut off without breaking a word. Worked out once per clip.
 */
const PAUSES = new WeakMap<AudioBuffer, number[]>();
function pausesIn(b: AudioBuffer): number[] {
  let out = PAUSES.get(b);
  if (out) return out;
  out = [];
  const d = b.getChannelData(0),
    win = Math.max(1, Math.round(b.sampleRate * 0.01)),
    n = Math.floor(d.length / win);
  const rms = new Float32Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * win; j < (i + 1) * win; j++) s += d[j] * d[j];
    rms[i] = Math.sqrt(s / win);
    if (rms[i] > top) top = rms[i];
  }
  const quiet = top * 0.06,
    need = Math.round(PAUSE_S / 0.01),
    edge = Math.round(0.15 / 0.01);
  for (let i = edge, run = 0; i < n - edge; i++) {
    if (rms[i] < quiet) {
      run++;
      if (run === need) out.push((i - need + 1) * 0.01 + 0.02);
    } else run = 0;
  }
  PAUSES.set(b, out);
  return out;
}

function takeOf(id: string, tk: number | undefined, files: Record<string, string>): string {
  let n = 1;
  while (n < 9 && files[`${id}.t${n + 1}`]) n++;
  const i = (tk !== undefined && Number.isInteger(tk) && tk >= 0 ? tk : 0) % n;
  return i === 0 ? id : `${id}.t${i + 1}`;
}

/** ?regroom turns the booth's sound on for this device (and it stays on), ?regroom=0 off. Off by default. */
function roomSetting(): boolean {
  try {
    const q = new URLSearchParams(location.search).get('regroom');
    if (q !== null) localStorage.setItem(ROOM_KEY, q === '0' ? '0' : '1');
    return localStorage.getItem(ROOM_KEY) === '1';
  } catch {
    return false;
  }
}

/** A few seconds of noise: white for the room's echo, darker (`brown`) for room tone. The same every time. */
function noiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds),
    buf = ctx.createBuffer(1, n, ctx.sampleRate),
    d = buf.getChannelData(0);
  let seed = 0x2e9c1b7d,
    last = 0;
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const w = seed / 2147483648 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else d[i] = w;
  }
  return buf;
}

/**
 * The booth's sound: a commentary microphone (rumble off, a little presence, evened out) in a small room (a short,
 * quiet echo). Subtle on purpose: it glues the clips together and takes the studio dryness off them.
 */
function boothSound(ctx: AudioContext, bus: AudioNode): GainNode {
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 120;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3200;
  presence.Q.value = 0.9;
  presence.gain.value = 2;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -22;
  comp.ratio.value = 3;
  comp.attack.value = 0.005;
  comp.release.value = 0.18;
  const dry = ctx.createGain();
  dry.gain.value = 1.1;
  // A small room: a fifth of a second of fading noise as the echo, kept low.
  const echo = ctx.createConvolver(),
    ir = noiseBuffer(ctx, 0.22, false),
    d = ir.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] *= Math.pow(1 - i / d.length, 3);
  echo.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.1;
  input.connect(hp);
  hp.connect(presence);
  presence.connect(comp);
  comp.connect(dry);
  dry.connect(bus);
  comp.connect(echo);
  echo.connect(wet);
  wet.connect(bus);
  return input;
}
