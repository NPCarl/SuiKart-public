// Playing sounds: one-shots (fire and forget) and looping voices (engine, tyre squeal).
import type { AudioCore } from './core.ts';
import { MAX_ONE_SHOTS, OWN_HEADROOM } from './mapping.ts';

let active = 0;

export type OneShotOptions = {
  gain?: number;
  rate?: number;
  pan?: number;
  out?: AudioNode | null;
  /** Seconds to fade in over: takes the crack off a sound whose file starts too hard (the boost pad). */
  attack?: number;
  /** The player's own sound or a race-wide cue: allowed past the crowd limit. */
  own?: boolean;
};

/**
 * Plays a buffer once. Does nothing while the context is not running (no sounds queue up and burst later).
 * Returns whether it started.
 */
export function playOneShot(core: AudioCore, buf: AudioBuffer | null, o: OneShotOptions = {}): boolean {
  const ctx = core.ctx,
    out = o.out ?? core.sfx;
  if (!ctx || !out || !buf || ctx.state !== 'running' || active >= MAX_ONE_SHOTS + (o.own ? OWN_HEADROOM : 0))
    return false;
  const src = ctx.createBufferSource(),
    g = ctx.createGain();
  src.buffer = buf;
  src.playbackRate.value = o.rate ?? 1;
  g.gain.value = o.gain ?? 1;
  if (o.attack && o.attack > 0) {
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(o.gain ?? 1, ctx.currentTime + o.attack);
  }
  let tail: AudioNode = g;
  src.connect(g);
  if (o.pan && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, o.pan));
    g.connect(p);
    tail = p;
  }
  tail.connect(out);
  active++;
  src.onended = () => {
    active--;
    src.disconnect();
    tail.disconnect();
  };
  src.start();
  return true;
}

/** A looping sound whose pitch, loudness and stereo position are updated every frame. */
export class LoopVoice {
  private src: AudioBufferSourceNode;
  private g: GainNode;
  private panner: StereoPannerNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private lastCutoff = NaN;
  private tail: AudioNode;
  private lastRate = NaN;
  private lastGain = NaN;
  private lastPan = NaN;

  /** `filtered`: a low-pass filter whose cutoff set() moves (engines). */
  constructor(
    private core: AudioCore,
    buf: AudioBuffer,
    private detune = 1,
    startGain = 0,
    filtered = false,
  ) {
    const ctx = core.ctx!;
    this.src = ctx.createBufferSource();
    this.src.buffer = buf;
    this.src.loop = true;
    this.g = ctx.createGain();
    this.g.gain.value = startGain;
    if (filtered) {
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.Q.value = 0.7;
      this.filter.frequency.value = 1200;
      this.src.connect(this.filter);
      this.filter.connect(this.g);
    } else this.src.connect(this.g);
    this.tail = this.g;
    if (typeof ctx.createStereoPanner === 'function') {
      this.panner = ctx.createStereoPanner();
      this.g.connect(this.panner);
      this.tail = this.panner;
    }
    this.tail.connect(core.sfx!);
    // Start at a random point so several karts using one engine file do not phase together.
    this.src.start(0, Math.random() * buf.duration);
  }

  /** Smoothly move toward the given pitch / loudness / pan. Skips changes too small to hear. `gainTau`: how slowly the loudness follows (s). */
  set(rate: number, gain: number, pan = 0, gainTau = 0.07, cutoff?: number): void {
    const ctx = this.core.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const r = rate * this.detune;
    if (!(Math.abs(r - this.lastRate) < 0.002 * r)) {
      this.src.playbackRate.setTargetAtTime(r, t, 0.06);
      this.lastRate = r;
    }
    if (!(Math.abs(gain - this.lastGain) < 0.004)) {
      this.g.gain.setTargetAtTime(gain, t, gainTau);
      this.lastGain = gain;
    }
    if (this.filter && cutoff !== undefined && !(Math.abs(cutoff - this.lastCutoff) < 0.01 * cutoff)) {
      this.filter.frequency.setTargetAtTime(cutoff, t, 0.05);
      this.lastCutoff = cutoff;
    }
    if (this.panner && !(Math.abs(pan - this.lastPan) < 0.01)) {
      this.panner.pan.setTargetAtTime(pan, t, 0.08);
      this.lastPan = pan;
    }
  }

  stop(fade = 0.25): void {
    const ctx = this.core.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.g.gain.cancelScheduledValues(t);
    this.g.gain.setTargetAtTime(0, t, fade / 3);
    try {
      this.src.stop(t + fade + 0.15);
    } catch {
      /* already stopped */
    }
    this.src.onended = () => {
      this.src.disconnect();
      this.filter?.disconnect();
      this.tail.disconnect();
    };
  }
}

/**
 * A one-shot whose loudness can be moved while it plays and that can be cut short (the engine's throttle-up: it fades
 * out as the steady loop takes over, and stops if the gas is released half-way). Bypasses the crowd limit: it is
 * the player's own engine.
 */
export class ShotVoice {
  private src: AudioBufferSourceNode;
  private g: GainNode;
  private lastGain = NaN;
  ended = false;
  constructor(
    private core: AudioCore,
    buf: AudioBuffer,
    rate = 1,
    gain = 1,
  ) {
    const ctx = core.ctx!;
    this.src = ctx.createBufferSource();
    this.src.buffer = buf;
    this.src.playbackRate.value = rate;
    this.g = ctx.createGain();
    this.g.gain.value = gain;
    this.lastGain = gain;
    this.src.connect(this.g);
    this.g.connect(core.sfx!);
    this.src.onended = () => {
      this.ended = true;
      this.src.disconnect();
      this.g.disconnect();
    };
    this.src.start();
  }
  set(gain: number, rate?: number): void {
    const ctx = this.core.ctx;
    if (!ctx || this.ended) return;
    const t = ctx.currentTime;
    if (!(Math.abs(gain - this.lastGain) < 0.004)) {
      this.g.gain.setTargetAtTime(gain, t, 0.04);
      this.lastGain = gain;
    }
    if (rate !== undefined) this.src.playbackRate.setTargetAtTime(rate, t, 0.06);
  }
  stop(fade = 0.12): void {
    const ctx = this.core.ctx;
    if (!ctx || this.ended) return;
    const t = ctx.currentTime;
    this.g.gain.cancelScheduledValues(t);
    this.g.gain.setTargetAtTime(0, t, fade / 3);
    try {
      this.src.stop(t + fade + 0.1);
    } catch {
      /* already stopped */
    }
  }
}
