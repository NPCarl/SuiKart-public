// Finds and decodes sounds. For each name: use the real file from
// public/audio/manifest.json if there is one, otherwise a built-in placeholder.
// Buffers are cached; only the active track's song is kept in memory.
import type { AudioCore } from './core.ts';
import { renderMusic, renderSfx, PLACEHOLDER_RATE } from './dsp.ts';
import type { KeptFiles } from '../trackDownloads.ts';

export type Manifest = {
  version: number;
  sfx: Record<string, string>;
  music: Record<string, string>;
  /** Each file's version (scripts/audio-manifest.mjs): a number that changes when the file's contents do. */
  versions?: Record<string, number>;
};
export type SourceKind = 'file' | 'placeholder' | 'missing';
type Kind = 'sfx' | 'music';

type Early = { buf?: AudioBuffer; data?: ArrayBuffer } | null;

const EMPTY: Manifest = { version: 1, sfx: {}, music: {} };

export class SoundBank {
  /** Decoded buffers that are ready right now (lets one-shots start with no waiting). */
  private ready = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  private manifestPromise: Promise<Manifest> | null = null;
  /** Files fetched (and, where possible, decoded) before the first tap; used once by load(). */
  private early = new Map<string, Promise<Early>>();
  /** Where each loaded sound came from, for the Sound Board and debug hooks. */
  readonly sources = new Map<string, SourceKind>();

  /**
   * `kept`: the game's copies of files on the device (src/main.ts). A sound is read from there when its version is the
   * manifest's, and kept there once downloaded, so a later visit does not download the race's 6 MB of sounds again
   * where the browser's own cache does not hand them back (a wallet's in-app browser; src/trackDownloads.ts).
   */
  constructor(
    private core: AudioCore,
    private baseUrl: string,
    private kept?: KeptFiles,
  ) {}

  manifest(): Promise<Manifest> {
    this.manifestPromise ??= (async () => {
      try {
        const res = await fetch(this.baseUrl + 'audio/manifest.json', { cache: 'no-cache' });
        if (!res.ok) return EMPTY;
        const m = (await res.json()) as Partial<Manifest>;
        return { version: 1, sfx: m.sfx ?? {}, music: m.music ?? {}, versions: m.versions ?? {} };
      } catch {
        return EMPTY;
      }
    })();
    return this.manifestPromise;
  }

  /** A sound file's bytes: its kept copy, or downloaded (and kept). Null when the site does not have it. */
  private async file(m: Manifest, path: string, init?: RequestInit): Promise<ArrayBuffer | null> {
    const url = this.baseUrl + 'audio/' + path,
      version = m.versions?.[path];
    if (this.kept && version !== undefined) {
      const had = await this.kept.get(url, version);
      if (had) return had.arrayBuffer();
    }
    const res = await fetch(url, init);
    if (!res.ok) return null;
    const data = await res.arrayBuffer();
    // Copied here, before decoding takes the bytes away.
    if (this.kept && version !== undefined)
      this.kept.put(url, version, new Blob([data], { type: res.headers.get('content-type') ?? '' }));
    return data;
  }

  /** The buffer if it has already finished loading, else null (and loading is started). */
  peek(kind: Kind, name: string): AudioBuffer | null {
    const b = this.ready.get(kind + ':' + name);
    if (!b) void this.load(kind, name);
    return b ?? null;
  }

  load(kind: Kind, name: string): Promise<AudioBuffer | null> {
    const key = kind + ':' + name;
    let p = this.pending.get(key);
    if (!p) {
      p = this.fetchBuffer(kind, name, key);
      this.pending.set(key, p);
    }
    return p;
  }
  /**
   * Starts downloading a sound's file now, before any tap, so a big file (the menu song)
   * is already here when the player presses Play. Decoding still waits for the first
   * gesture, because that is when the AudioContext may be created.
   */
  prefetch(kind: Kind, name: string): void {
    const key = kind + ':' + name;
    if (this.early.has(key) || this.ready.has(key)) return;
    this.early.set(
      key,
      (async (): Promise<Early> => {
        const m = await this.manifest();
        const path = (kind === 'sfx' ? m.sfx : m.music)[name];
        if (!path) return null;
        try {
          const data = await this.file(m, path, { priority: 'high' } as RequestInit);
          if (!data) return null;
          // An OfflineAudioContext may decode before any tap; the AudioBuffer it gives
          // plays fine in the real context later. Older Safari lacks the promise form.
          const Off = (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
          if (Off) {
            try {
              return { buf: await new Off(2, 1, 44100).decodeAudioData(data.slice(0)) };
            } catch {
              /* decode later instead */
            }
          }
          return { data };
        } catch {
          return null;
        }
      })(),
    );
  }

  sfx(name: string) {
    return this.load('sfx', name);
  }
  music(name: string) {
    return this.load('music', name);
  }
  preload(names: readonly string[]): Promise<unknown> {
    return Promise.all(names.map((n) => this.sfx(n)));
  }

  /** Frees a song's decoded audio (they are large) when leaving its track. */
  release(kind: Kind, name: string): void {
    const key = kind + ':' + name;
    this.ready.delete(key);
    this.pending.delete(key);
  }

  private async fetchBuffer(kind: Kind, name: string, key: string): Promise<AudioBuffer | null> {
    const ctx = this.core.ensure();
    if (!ctx) {
      this.sources.set(key, 'missing');
      return null;
    }
    const m = await this.manifest();
    const path = (kind === 'sfx' ? m.sfx : m.music)[name];
    if (path) {
      try {
        const pre = this.early.get(key);
        this.early.delete(key); // used once; a released song is fetched again normally
        const got = pre ? await pre : null;
        if (got?.buf) {
          this.ready.set(key, got.buf);
          this.sources.set(key, 'file');
          return got.buf;
        }
        let data = got?.data ?? null;
        if (!data) {
          data = await this.file(m, path);
          if (!data) throw new Error('missing ' + path);
        }
        const buf = await ctx.decodeAudioData(data);
        this.ready.set(key, buf);
        this.sources.set(key, 'file');
        return buf;
      } catch (err) {
        console.warn('[audio] could not load ' + path + ', using the placeholder instead', err);
      }
    }
    const buf = this.placeholder(ctx, kind, name);
    if (buf) {
      this.ready.set(key, buf);
      this.sources.set(key, 'placeholder');
    } else this.sources.set(key, 'missing');
    return buf;
  }

  private placeholder(ctx: AudioContext, kind: Kind, name: string): AudioBuffer | null {
    if (kind === 'sfx') {
      const data = renderSfx(name);
      if (!data) return null;
      const buf = ctx.createBuffer(1, data.length, PLACEHOLDER_RATE);
      buf.getChannelData(0).set(data);
      return buf;
    }
    const song = renderMusic(name);
    if (!song) return null;
    const buf = ctx.createBuffer(2, song.left.length, PLACEHOLDER_RATE);
    buf.getChannelData(0).set(song.left);
    buf.getChannelData(1).set(song.right);
    return buf;
  }
}
