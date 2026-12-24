// A track's art, fetched as plain downloads before the track is built (2026-12-02). the server's visit log had phones on
// slow connections sitting on LOADING TRACK for two to six minutes: the build asked for its 6 to 14 MB of models and
// pictures only once CONTINUE was pressed, one prop at a time, each after a question to the site about whether the
// file was there. Here the files are an ordinary list (src/tracks/trackFiles.json, written by
// scripts/track-files.mjs), so they can start arriving while the player is still in the menus, the loading card can
// count the megabytes in, and the build then reads every file from memory.
//
// Each file is also kept on the device (`kept`, the browser's Cache Storage in the game), with the version the list
// gives it. The same two testers' second visits were no quicker than their first: a wallet's in-app browser (Slush on
// an iPhone) did not hand back what it had downloaded the hour before, so the game keeps its own copy and does not
//
// Nothing here knows about three.js or the page: the game hands in `fetch` and the blob URL calls (src/main.ts), and
// the check (scripts/test-track-downloads.mjs) hands in stand-ins.

/** Each track folder's files as scripts/track-files.mjs lists them: [size in bytes, version of the contents]. */
export type TrackFileTable = Record<string, Record<string, number[]>>;
/**
 * Files kept on the device between visits. `get` answers null for a file that is not kept, or kept in another version;
 * neither call may reject or hang (the game's store gives up after a moment, src/main.ts).
 */
export type KeptFiles = {
  get(url: string, version: number): Promise<Blob | null>;
  put(url: string, version: number, blob: Blob): void;
};
/** How much of a folder is in: bytes and whole files. A file that could not be fetched counts as done. */
export type DownloadProgress = { bytes: number; total: number; files: number; of: number };
export type DownloadDeps = {
  /** The site's base path, as the game writes it in front of every file (import.meta.env.BASE_URL). */
  base: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  objectUrl: (blob: Blob) => string;
  revoke: (url: string) => void;
  kept?: KeptFiles;
  /** Waits between tries of a failed download (the check hands in one that does not wait). */
  pause?: (ms: number) => Promise<void>;
};

/** Files fetched at once. More only split a slow connection further; fewer leave a fast one waiting. */
export const DOWNLOADS_AT_ONCE = 6;
/**
 * A file that fails is tried again after these waits (ms), three tries in all. A phone's connection drops single
 * requests now and then, and a wallet's signing sheet can cut off everything in flight for a moment.
 */
export const RETRY_AFTER_MS = [1000, 3000];
/** The loading card hears about arriving bytes this often at most (ms). */
const TELL_EVERY_MS = 100;

type Job = {
  url: string;
  size: number;
  version: number;
  got: number;
  /** Read from the device's kept copy, not the network. */
  kept: boolean;
  state: 'queued' | 'loading' | 'in' | 'failed';
  blobUrl: string | null;
  stop: AbortController | null;
};
type Folder = {
  jobs: Job[];
  /** A build is waiting on it: its files go first and at high priority. */
  wanted: boolean;
  /** Let go while files were still arriving: whatever lands now is dropped. */
  gone: boolean;
  /** A single file (`one`): how many callers are reading it. */
  uses: number;
  told: number;
  listeners: Set<(p: DownloadProgress) => void>;
  waiters: (() => void)[];
};

export type TrackDownloads = ReturnType<typeof createTrackDownloads>;

export function createTrackDownloads(table: TrackFileTable, deps: DownloadDeps) {
  const folders = new Map<string, Folder>(),
    byUrl = new Map<string, Job>();
  let active = 0;

  /** The folder and file a URL names, when it is one of a track's files. */
  const place = (url: string): [string, string] | null => {
    if (!url.startsWith(deps.base)) return null;
    const rest = url.slice(deps.base.length),
      cut = rest.indexOf('/');
    return cut > 0 && table[rest.slice(0, cut)] ? [rest.slice(0, cut), rest.slice(cut + 1)] : null;
  };
  const progressOf = (f: Folder): DownloadProgress => {
    const p = { bytes: 0, total: 0, files: 0, of: f.jobs.length };
    for (const j of f.jobs) {
      const done = j.state === 'in' || j.state === 'failed';
      p.total += j.size;
      p.bytes += done ? j.size : Math.min(j.got, j.size);
      if (done) p.files++;
    }
    return p;
  };
  const tell = (f: Folder, now: boolean) => {
    const t = performance.now();
    if (!now && t - f.told < TELL_EVERY_MS) return;
    f.told = t;
    const p = progressOf(f);
    for (const l of f.listeners) l(p);
  };
  const job = (url: string, size: number, version: number): Job => ({
    url,
    size,
    version,
    got: 0,
    kept: false,
    state: 'queued',
    blobUrl: null,
    stop: null,
  });
  const open = (name: string): Folder => {
    let f = folders.get(name);
    if (f) return f;
    // Biggest first: the long downloads start early, and the small ones fill in around them.
    const jobs = Object.entries(table[name] ?? {})
      .sort((a, b) => b[1][0] - a[1][0])
      .map(([file, [size, version]]) => job(deps.base + name + '/' + file, size, version));
    f = { jobs, wanted: false, gone: false, uses: 0, told: 0, listeners: new Set(), waiters: [] };
    folders.set(name, f);
    for (const j of jobs) byUrl.set(j.url, j);
    return f;
  };
  const settle = (f: Folder) => {
    if (f.jobs.some((j) => j.state === 'queued' || j.state === 'loading')) return;
    tell(f, true);
    for (const w of f.waiters.splice(0)) w();
  };

  async function load(f: Folder, job: Job) {
    job.state = 'loading';
    active++;
    // The copy kept from an earlier visit, when it is the file as it is now: no download at all.
    const had = deps.kept ? await deps.kept.get(job.url, job.version) : null;
    if (had && !f.gone) {
      job.blobUrl = deps.objectUrl(had);
      job.kept = true;
      job.state = 'in';
    }
    const pause = deps.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let attempt = 0; attempt <= RETRY_AFTER_MS.length && job.state === 'loading' && !f.gone; attempt++) {
      if (attempt > 0) {
        await pause(RETRY_AFTER_MS[attempt - 1]);
        if (f.gone) break;
      }
      const stop = new AbortController();
      job.stop = stop;
      job.got = 0;
      try {
        const res = await deps.fetch(job.url, {
          signal: stop.signal,
          priority: f.wanted ? 'high' : 'low',
        } as RequestInit);
        const type = res.headers.get('content-type') ?? '';
        // The site answers a missing file with its HTML page.
        if (!res.ok || type.includes('text/html')) throw new Error('missing ' + job.url);
        const reader = res.body?.getReader();
        let blob: Blob;
        if (reader) {
          const parts: BlobPart[] = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parts.push(value);
            job.got += value.byteLength;
            tell(f, false);
          }
          blob = new Blob(parts, { type });
        } else blob = await res.blob();
        if (f.gone) break;
        job.blobUrl = deps.objectUrl(blob);
        job.state = 'in';
        deps.kept?.put(job.url, job.version, blob);
      } catch {
        if (attempt === RETRY_AFTER_MS.length && !f.gone) job.state = 'failed';
      }
    }
    job.stop = null;
    active--;
    if (!f.gone) settle(f);
    pump();
  }
  /** Start waiting files while there is room: a folder a build is waiting on goes before one fetched ahead. */
  function pump() {
    for (const wanted of [true, false])
      for (const f of folders.values())
        if (f.wanted === wanted)
          for (const j of f.jobs) {
            if (active >= DOWNLOADS_AT_ONCE) return;
            if (j.state === 'queued') void load(f, j);
          }
  }

  /** Let a folder go: stop what is still arriving and free what has arrived. */
  function release(name: string) {
    const f = folders.get(name);
    if (!f) return;
    f.gone = true;
    folders.delete(name);
    for (const j of f.jobs) {
      byUrl.delete(j.url);
      j.stop?.abort();
      if (j.blobUrl) deps.revoke(j.blobUrl);
      j.blobUrl = null;
    }
    for (const w of f.waiters.splice(0)) w();
  }

  return {
    /**
     * Whether a track file is there: true or false for a file in a track's folder, null for any other URL (the caller
     * asks the site). This is what saves a question to the site for every optional prop.
     */
    has(url: string): boolean | null {
      const at = place(url);
      return at ? table[at[0]][at[1]] !== undefined : null;
    },
    /**
     * Start fetching a track's files while nothing waits on them (the player is in the menus). One track at a time:
     * a folder fetched ahead earlier and never built is let go, so browsing the track screen does not download
     * every track.
     */
    ahead(name: string) {
      if (!table[name]) return;
      for (const [other, f] of [...folders]) if (other !== name && !f.wanted) release(other);
      open(name);
      pump();
    },
    /**
     * Every file of a track, for its build: resolves once each is in memory (or has failed twice, in which case the
     * build asks the site for it as before). `onProgress` hears the megabytes arrive.
     */
    all(name: string, onProgress?: (p: DownloadProgress) => void): Promise<void> {
      if (!table[name]) return Promise.resolve();
      // The player has picked this track: one fetched ahead for another choice would only share the connection.
      for (const [other, o] of [...folders]) if (other !== name && !o.wanted) release(other);
      const f = open(name);
      f.wanted = true;
      if (onProgress) {
        f.listeners.add(onProgress);
        onProgress(progressOf(f));
      }
      pump();
      return new Promise<void>((done) => {
        f.waiters.push(() => {
          if (onProgress) f.listeners.delete(onProgress);
          done();
        });
        settle(f);
      });
    },
    /**
     * One listed file by itself (a kart model), ahead of anything fetched ahead: its kept copy, or downloaded with
     * the same retries. Resolves once it is in memory, or cannot be fetched (the caller's loader then asks the site,
     * as it would without this). Every `one` is paired with a `drop` once the file has been read.
     */
    one(url: string): Promise<void> {
      const at = place(url),
        entry = at && table[at[0]][at[1]];
      if (!entry) return Promise.resolve();
      let f = folders.get('file:' + url);
      if (!f) {
        f = {
          jobs: [job(url, entry[0], entry[1])],
          wanted: true,
          gone: false,
          uses: 0,
          told: 0,
          listeners: new Set(),
          waiters: [],
        };
        folders.set('file:' + url, f);
        byUrl.set(url, f.jobs[0]);
      }
      f.uses++;
      const file = f;
      pump();
      return new Promise<void>((done) => {
        file.waiters.push(done);
        settle(file);
      });
    },
    /** A file fetched by `one` has been read: free it once nobody else is reading it. */
    drop(url: string) {
      const f = folders.get('file:' + url);
      if (f && --f.uses <= 0) release('file:' + url);
    },
    /** How much of a folder is in right now (nothing, for a folder not being fetched). */
    progress(name: string): DownloadProgress {
      const f = folders.get(name);
      if (f) return progressOf(f);
      const files = Object.values(table[name] ?? {});
      return { bytes: 0, total: files.reduce((a, [size]) => a + size, 0), files: 0, of: files.length };
    },
    /** Where a folder's files came from: how many were kept copies, and the bytes that were downloaded. */
    sources(name: string): { kept: number; downloaded: number } {
      const jobs = folders.get(name)?.jobs ?? [];
      return {
        kept: jobs.filter((j) => j.kept).length,
        downloaded: jobs.reduce((a, j) => a + (j.state === 'in' && !j.kept ? j.size : 0), 0),
      };
    },
    /** Where to read a file from: memory when it has been fetched, otherwise the URL as it was. */
    resolve(url: string): string {
      return byUrl.get(url)?.blobUrl ?? url;
    },
    release,
  };
}
