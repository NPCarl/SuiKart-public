// The one AudioContext plus the volume buses: master -> limiter -> speakers, with
// separate music and effects buses under it. Browsers only allow sound after a tap
// or key press, so the context is created and resumed from the first gesture, and
// resumed again if the browser interrupts it (iOS phone calls, tab switches).
import { type AudioSettings, loadSettings, saveSettings } from './settings.ts';

type Ctor = typeof AudioContext;
const contextCtor = (): Ctor | null => {
  const w = window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
};

/** Music sits a little under effects at equal slider positions. */
const MUSIC_TRIM = 0.7;

export class AudioCore {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  music: GainNode | null = null;
  sfx: GainNode | null = null;
  /** Reg Ledger's voice (multiplayer commentary), and the dip the music takes while he talks. */
  voice: GainNode | null = null;
  private musicDip: GainNode | null = null;
  settings: AudioSettings = loadSettings();
  private changeListeners = new Set<(s: AudioSettings) => void>();
  private gestureListeners: Array<() => void> = [];
  private gestureSeen = false;

  constructor() {
    const unlock = () => {
      const first = !this.gestureSeen;
      this.gestureSeen = true;
      this.ensure();
      this.resume();
      if (first) for (const cb of this.gestureListeners) cb();
    };
    for (const type of ['pointerdown', 'touchend', 'keydown', 'click'])
      window.addEventListener(type, unlock, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend().catch(() => {});
      else if (this.gestureSeen) this.resume();
    });
  }

  get supported(): boolean {
    return contextCtor() !== null;
  }
  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Creates the context and buses on first use. Returns null when Web Audio is unavailable. */
  ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const C = contextCtor();
    if (!C) return null;
    // Older Safari's webkitAudioContext rejects the options object, so retry without it.
    try {
      this.ctx = new C({ latencyHint: 'interactive' });
    } catch {
      try {
        this.ctx = new C();
      } catch {
        return null;
      }
    }
    const ctx = this.ctx;
    const master = ctx.createGain(),
      music = ctx.createGain(),
      sfx = ctx.createGain(),
      voice = ctx.createGain(),
      dip = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    music.connect(dip);
    dip.connect(master);
    sfx.connect(master);
    voice.connect(master);
    master.connect(limiter);
    limiter.connect(ctx.destination);
    this.master = master;
    this.music = music;
    this.sfx = sfx;
    this.voice = voice;
    this.musicDip = dip;
    this.applySettings(true);
    return ctx;
  }

  resume(): void {
    const ctx = this.ctx;
    if (ctx && ctx.state !== 'running' && !document.hidden) void ctx.resume().catch(() => {});
  }

  /** Run once, on the first tap/click/key press (e.g. to preload the menu click). */
  onFirstGesture(cb: () => void): void {
    if (this.gestureSeen) cb();
    else this.gestureListeners.push(cb);
  }

  onSettings(cb: (s: AudioSettings) => void): () => void {
    this.changeListeners.add(cb);
    return () => {
      this.changeListeners.delete(cb);
    };
  }

  setSettings(patch: Partial<AudioSettings>): void {
    const unit = (v: number) => Math.min(1, Math.max(0, v));
    const next = { ...this.settings, ...patch };
    next.master = unit(next.master);
    next.music = unit(next.music);
    next.sfx = unit(next.sfx);
    next.reg = unit(next.reg);
    this.settings = next;
    saveSettings(next);
    this.applySettings(false);
    for (const cb of this.changeListeners) cb(next);
  }

  toggleMuted(): void {
    this.setSettings({ muted: !this.settings.muted });
  }

  /** Music dips while Reg talks (about -7 dB), and comes back up when he stops. */
  duckMusic(on: boolean): void {
    const ctx = this.ctx,
      g = this.musicDip;
    if (!ctx || !g) return;
    g.gain.setTargetAtTime(on ? 0.45 : 1, ctx.currentTime, on ? 0.08 : 0.35);
  }

  private applySettings(immediate: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.music || !this.sfx || !this.voice) return;
    const s = this.settings,
      t = ctx.currentTime,
      tau = immediate ? 0.001 : 0.03;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, t, tau);
    this.music.gain.setTargetAtTime(s.musicOn ? s.music * MUSIC_TRIM : 0, t, tau);
    this.sfx.gain.setTargetAtTime(s.sfxOn ? s.sfx : 0, t, tau);
    this.voice.gain.setTargetAtTime(s.regOn ? s.reg : 0, t, tau);
  }
}
