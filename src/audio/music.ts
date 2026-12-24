// One looping song at a time. The buffer loops sample-accurately, so a properly
// trimmed loop file repeats with no gap for as long as the race lasts.
import type { AudioCore } from './core.ts';
import type { SoundBank } from './soundBank.ts';
import { MUSIC } from './catalog.ts';
import { blendSeam, loopFits } from './loopSeam.ts';

export class MusicPlayer {
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private token = 0;
  /** The fade-in of the song in play: start (audio-clock seconds) and length. */
  private fadeIn = { t0: 0, len: 0 };
  /** A song asked for is still downloading or decoding (a second play() of the same song waits for it). */
  private loading = false;
  current: string | null = null;
  /** Seconds the song in play repeats between, and whether they came from the catalog's loop region (status(), for tests). */
  loop: { start: number; end: number; region: boolean } | null = null;

  /** Playback rate of the songs (Leverage: a 50x or 100x race runs its song a little faster). */
  private rateValue = 1;
  /** The song in play's own rate (MUSIC[name].rate, real files only): multiplied with rateValue. */
  private songRate = 1;

  constructor(
    private core: AudioCore,
    private bank: SoundBank,
  ) {}

  /** Set the playback rate of the song in play and of songs started later (1 = as recorded). */
  setRate(r: number): void {
    if (!(r > 0)) return;
    this.rateValue = r;
    const ctx = this.core.ctx;
    if (this.src && ctx) this.src.playbackRate.setTargetAtTime(r * this.songRate, ctx.currentTime, 0.4);
  }

  /** Starts (or keeps playing) the named song, fading in; the song in play fades out over `fadeOut`. Safe to call again with the same name. */
  async play(name: string, fade = 1.2, fadeOut = 0.3): Promise<void> {
    if (this.current === name && (this.src || this.loading)) return;
    const token = ++this.token;
    // The fade ends `fade` seconds after the call, however long the song takes to load (the race song must be
    // at full level by GO, not 5 s after a slow decode).
    const asked = this.core.ctx?.currentTime ?? 0;
    this.fadeOutCurrent(fadeOut);
    this.current = name;
    this.loading = true;
    const buf = await this.bank.music(name).finally(() => {
      if (token === this.token) this.loading = false;
    });
    const ctx = this.core.ctx;
    if (token !== this.token || !buf || !ctx || !this.core.music) return;
    const src = ctx.createBufferSource(),
      gain = ctx.createGain();
    src.buffer = buf;
    src.loop = true;
    // A song with a loop region in the catalog (a generated song cut out of a longer one) repeats between those two
    // points; only real files have one, the built-in stand-in is already a loop.
    // Otherwise: MP3/AAC files carry a few ms of encoder silence at each end; loop between the
    // first and last audible samples so the repeat has no gap.
    const region = this.bank.sources.get('music:' + name) === 'file' ? MUSIC[name]?.loop : undefined;
    const [start, end] = (region && this.seam(buf, region.start, region.end)) || audibleRange(buf);
    if (end > start) {
      src.loopStart = start;
      src.loopEnd = end;
    }
    this.loop = { start, end, region: start === region?.start && end === region?.end };
    gain.gain.value = 0;
    // A song can be played faster than it was recorded (Sno-Fi's, 120 -> 128 BPM); the stand-in is left alone.
    this.songRate = this.bank.sources.get('music:' + name) === 'file' ? (MUSIC[name]?.rate ?? 1) : 1;
    src.playbackRate.value = this.rateValue * this.songRate;
    src.connect(gain);
    gain.connect(this.core.music);
    src.start(0, src.loopStart);
    const t0 = ctx.currentTime,
      len = Math.max(0.25, asked + fade - t0);
    // Ease in (gain rises with the square of time): it creeps in from silence instead of the old near-instant
    // exponential rise, which put most of the level in the first few hundred ms and sounded like a hard start.
    // Piecewise-linear so a fade-out can cut it off anywhere cleanly.
    const g = gain.gain,
      STEPS = 10;
    g.setValueAtTime(0, t0);
    for (let k = 1; k <= STEPS; k++) g.linearRampToValueAtTime((k / STEPS) ** 2, t0 + (len * k) / STEPS);
    this.fadeIn = { t0, len };
    this.src = src;
    this.gain = gain;
  }

  /** Buffers whose loop seam has been blended already (it is done in place, once per decoded buffer). */
  private seamed = new WeakSet<AudioBuffer>();
  private seam(buf: AudioBuffer, start: number, end: number): [number, number] | null {
    const ch = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i));
    if (this.seamed.has(buf)) return loopFits(buf.length, buf.sampleRate, start, end) ? [start, end] : null;
    if (!blendSeam(ch, buf.sampleRate, start, end)) return null;
    this.seamed.add(buf);
    return [start, end];
  }

  stop(fade = 1.5): void {
    this.token++;
    this.current = null;
    this.loop = null;
    this.loading = false;
    this.fadeOutCurrent(fade);
  }

  private fadeOutCurrent(fade: number): void {
    const { src, gain } = this,
      ctx = this.core.ctx;
    this.src = null;
    this.gain = null;
    if (!src || !gain || !ctx) return;
    const t = ctx.currentTime;
    // Hold the level it has reached (a song cut off mid fade-in must not jump to full before fading out).
    const { t0, len } = this.fadeIn,
      level = len > 0 ? Math.min(1, Math.max(0, (t - t0) / len)) ** 2 : 1;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(level, t);
    gain.gain.setTargetAtTime(0, t, fade / 3);
    try {
      src.stop(t + fade + 0.3);
    } catch {
      /* already stopped */
    }
    src.onended = () => {
      src.disconnect();
      gain.disconnect();
    };
  }
}

/** Seconds of the first and last sample above the noise floor (encoder padding is near-silent). */
export function audibleRange(buf: AudioBuffer, floor = 1e-3): [number, number] {
  const n = buf.length,
    ch = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i));
  const loud = (i: number) => ch.some((c) => Math.abs(c[i]) > floor);
  let a = 0,
    b = n - 1;
  const max = Math.min(n >> 2, buf.sampleRate); // never trim more than 1 s or a quarter of the song
  while (a < max && !loud(a)) a++;
  while (n - 1 - b < max && !loud(b)) b--;
  return [a / buf.sampleRate, (b + 1) / buf.sampleRate];
}
