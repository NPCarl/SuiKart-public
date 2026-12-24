// A track's files fetched ahead of its build (src/trackDownloads.ts) and the list they come from
// (scripts/track-files.mjs, src/tracks/trackFiles.json). No browser: `fetch` and the blob URL calls are stand-ins.
// Part of `npm run build`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createTrackDownloads, DOWNLOADS_AT_ONCE, RETRY_AFTER_MS } from '../src/trackDownloads.ts';
import {
  KART_FOLDER,
  NOT_LOADED,
  TRACK_FILES_PATH,
  TRACK_FOLDERS,
  scanTrackFiles,
  trackFilesText,
} from './track-files.mjs';

const root = process.cwd();

// ---------------------------------------------------------------- the list
{
  const text = readFileSync(join(root, TRACK_FILES_PATH), 'utf8'),
    table = JSON.parse(text);
  assert.equal(
    text,
    await trackFilesText(root, scanTrackFiles(root)),
    TRACK_FILES_PATH + ' is not the folders as they are: run `node scripts/track-files.mjs`',
  );
  assert.deepEqual(Object.keys(table), [...TRACK_FOLDERS, KART_FOLDER]);
  let files = 0;
  for (const folder of [...TRACK_FOLDERS, KART_FOLDER]) {
    const list = Object.entries(table[folder]);
    assert.ok(list.length > 5, folder + ' has its files listed');
    for (const [file, [bytes, version]] of list) {
      assert.equal(statSync(join(root, 'public', folder, file)).size, bytes, folder + '/' + file + ' size');
      assert.ok(Number.isInteger(version) && version >= 0, folder + '/' + file + ' has a version');
      files++;
    }
  }
  // A name left on the skip list after its file is gone would hide a new file of that name from phones.
  for (const f of NOT_LOADED) {
    assert.ok(existsSync(join(root, 'public', f)), f + ' is skipped but is not there: take it off NOT_LOADED');
    const [folder, ...rest] = f.split('/');
    assert.equal(table[folder][rest.join('/')], undefined, f + ' is skipped');
  }
  // The folders the game names for each track are the ones listed.
  const main = readFileSync(join(root, 'src/main.ts'), 'utf8'),
    named = [...main.match(/const TRACK_FOLDER[^{]*\{([^}]*)\}/)[1].matchAll(/'([a-z-]+)',/g)].map((m) => m[1]);
  assert.deepEqual(named.sort(), [...TRACK_FOLDERS].sort(), 'src/main.ts TRACK_FOLDER names every listed folder');
  // Every kart the game ships has its phone copy, far-away copy and race wheels listed where the loader asks for them.
  const karts = JSON.parse(readFileSync(join(root, 'public/models/manifest.json'), 'utf8'));
  for (const [id, entry] of Object.entries(karts)) {
    const file = typeof entry === 'string' ? entry : entry.file;
    assert.ok(table[KART_FOLDER][file], id + ': the full model is listed');
    assert.ok(table[KART_FOLDER]['lite/' + file], id + ': the phone copy is listed');
  }
  console.log(`PASS: file list matches public/ (${files} files: ${TRACK_FOLDERS.length} tracks and the kart models)`);
}

// ---------------------------------------------------------------- the downloads
const TABLE = {
  ice: { 'props/yeti.glb': [4000, 11], 'props/hut.glb': [1000, 12], 'textures/snow.webp': [500, 13] },
  reef: { 'props/clam.glb': [3000, 21], 'textures/sand.webp': [600, 22] },
};
/**
 * A stand-in site: every request waits until the test lets it through. `fail` names URLs that answer with an error
 * (a number: only that many times), `missing` ones the site answers with its HTML page.
 */
function site({ fail = {}, missing = [], kept = null } = {}) {
  const asked = [],
    waiting = [],
    made = [],
    revoked = [],
    paused = [];
  let n = 0;
  const deps = {
    base: '/',
    fetch: (url, init) =>
      new Promise((res, rej) => {
        const size = TABLE[url.split('/')[1]]?.[url.split('/').slice(2).join('/')]?.[0] ?? 10;
        const ask = { url, priority: init.priority, aborted: false };
        asked.push(ask);
        init.signal.addEventListener('abort', () => {
          ask.aborted = true;
          rej(new Error('aborted'));
        });
        waiting.push(() => {
          if (ask.aborted) return;
          if (fail[url]) {
            if (typeof fail[url] === 'number') fail[url]--;
            return rej(new Error('network'));
          }
          const html = missing.includes(url);
          // Two chunks, so progress is heard part-way through a file.
          const half = new Uint8Array(size >> 1),
            rest = new Uint8Array(size - (size >> 1));
          res(
            new Response(
              new ReadableStream({
                start(c) {
                  c.enqueue(half);
                  c.enqueue(rest);
                  c.close();
                },
              }),
              { headers: { 'content-type': html ? 'text/html' : 'model/gltf-binary' } },
            ),
          );
        });
      }),
    objectUrl: (blob) => {
      made.push(blob.size);
      return 'blob:' + ++n;
    },
    revoke: (u) => revoked.push(u),
    pause: async (ms) => void paused.push(ms),
    ...(kept ? { kept } : {}),
  };
  /** Let every waiting request through, and the ones they make room for, until nothing is waiting. */
  const flow = async () => {
    for (let i = 0; i < 50; i++) {
      for (const go of waiting.splice(0)) go();
      await new Promise((r) => setTimeout(r, 2));
      if (!waiting.length) break;
    }
  };
  return { deps, asked, made, revoked, paused, flow, waiting };
}

{
  const s = site(),
    d = createTrackDownloads(TABLE, s.deps);
  assert.equal(d.has('/ice/props/yeti.glb'), true);
  assert.equal(d.has('/ice/props/sled.glb'), false, 'a prop that is not in the folder: no question to the site');
  assert.equal(d.has('/billboards/lofi.webp'), null, 'not a track file: the caller asks the site');
  assert.equal(d.has('blob:1'), null);
  assert.equal(d.resolve('/ice/props/yeti.glb'), '/ice/props/yeti.glb', 'not fetched yet: the URL as it was');
  assert.deepEqual(d.progress('ice'), { bytes: 0, total: 5500, files: 0, of: 3 });

  const heard = [];
  const done = d.all('ice', (p) => heard.push(p.bytes));
  assert.deepEqual(
    s.asked.map((a) => a.url),
    ['/ice/props/yeti.glb', '/ice/props/hut.glb', '/ice/textures/snow.webp'],
    'biggest first',
  );
  assert.ok(
    s.asked.every((a) => a.priority === 'high'),
    'a build is waiting: high priority',
  );
  await s.flow();
  await done;
  assert.equal(heard[0], 0, 'the card hears where the download starts');
  assert.equal(heard.at(-1), 5500, 'and that it is all in');
  assert.ok(
    heard.every((b, i) => i === 0 || b >= heard[i - 1]),
    'progress never goes back',
  );
  assert.deepEqual(d.progress('ice'), { bytes: 5500, total: 5500, files: 3, of: 3 });
  assert.match(d.resolve('/ice/props/yeti.glb'), /^blob:/, 'the build reads it from memory');
  assert.deepEqual([...s.made].sort(), [1000, 4000, 500].sort(), 'each file whole');
  d.release('ice');
  assert.equal(s.revoked.length, 3, 'released: the copies are freed');
  assert.equal(d.resolve('/ice/props/yeti.glb'), '/ice/props/yeti.glb');
  console.log('PASS: a track is fetched whole before its build, biggest file first, then freed');
}

{
  // Fetched ahead in the menus, then built: nothing is asked for twice, and the card starts part-way.
  const s = site(),
    d = createTrackDownloads(TABLE, s.deps);
  d.ahead('ice');
  assert.ok(
    s.asked.every((a) => a.priority === 'low'),
    'nobody is waiting: low priority',
  );
  await s.flow();
  assert.equal(d.progress('ice').bytes, 5500);
  const heard = [];
  await d.all('ice', (p) => heard.push(p.bytes));
  assert.equal(s.asked.length, 3, 'nothing fetched twice');
  assert.deepEqual(heard, [5500, 5500], 'already in when the card comes up');
  console.log('PASS: files fetched ahead in the menus are there when the build asks');
}

{
  // The player looks at one track, then picks another: the first is let go, and never shares the connection.
  const s = site(),
    d = createTrackDownloads(TABLE, s.deps);
  d.ahead('ice');
  d.ahead('reef');
  assert.ok(
    s.asked.filter((a) => a.url.startsWith('/ice/')).every((a) => a.aborted),
    'one track ahead at a time',
  );
  const done = d.all('ice');
  assert.ok(
    s.asked.filter((a) => a.url.startsWith('/reef/')).every((a) => a.aborted),
    'the track picked takes the connection',
  );
  await s.flow();
  await done;
  assert.equal(d.progress('ice').files, 3);
  assert.equal(d.progress('reef').bytes, 0);
  // A track being built is not let go by one fetched ahead (the results screen fetches the next track).
  d.ahead('reef');
  assert.match(d.resolve('/ice/props/yeti.glb'), /^blob:/);
  console.log('PASS: one track is fetched ahead at a time, and the picked track comes first');
}

{
  // A request that fails is tried twice more, a little later each time; one that keeps failing is left to the build,
  // which asks the site itself.
  const s = site({
      fail: { '/ice/props/hut.glb': 1, '/ice/textures/snow.webp': true },
      missing: ['/reef/props/clam.glb'],
    }),
    d = createTrackDownloads(TABLE, s.deps);
  const done = d.all('ice');
  await s.flow();
  await done;
  assert.match(d.resolve('/ice/props/hut.glb'), /^blob:/, 'second try');
  assert.equal(d.resolve('/ice/textures/snow.webp'), '/ice/textures/snow.webp', 'failed every time: the URL as it was');
  assert.equal(s.asked.filter((a) => a.url === '/ice/textures/snow.webp').length, 1 + RETRY_AFTER_MS.length);
  assert.deepEqual(s.paused.slice(0, 1), [RETRY_AFTER_MS[0]], 'a wait before the second try');
  assert.deepEqual(d.progress('ice'), { bytes: 5500, total: 5500, files: 3, of: 3 }, 'the bar still fills');
  const reef = d.all('reef');
  await s.flow();
  await reef;
  assert.equal(d.resolve('/reef/props/clam.glb'), '/reef/props/clam.glb', "the site's HTML page is not a model");
  console.log(`PASS: a failed download is tried ${RETRY_AFTER_MS.length} more times, then left to the build`);
}

{
  // No more than DOWNLOADS_AT_ONCE at a time, and a released track's waiters are not left hanging.
  const big = { many: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['f' + i + '.glb', [100 + i, i]])) };
  const s = site(),
    d = createTrackDownloads(big, s.deps);
  const done = d.all('many');
  assert.equal(s.asked.length, DOWNLOADS_AT_ONCE);
  d.release('many');
  await done;
  assert.ok(s.asked.every((a) => a.aborted));
  await d.all('nowhere');
  console.log(`PASS: ${DOWNLOADS_AT_ONCE} downloads at a time; letting a track go never leaves a load waiting`);
}

{
  // Kept on the device between visits: the second visit downloads nothing, and a file that has changed since is
  // downloaded again and kept in its new version.
  const shelf = new Map();
  const kept = {
    get: async (url, version) => (shelf.get(url)?.version === version ? shelf.get(url).blob : null),
    put: (url, version, blob) => shelf.set(url, { version, blob }),
  };
  const first = site({ kept }),
    a = createTrackDownloads(TABLE, first.deps);
  const one = a.all('ice');
  await first.flow();
  await one;
  assert.equal(shelf.size, 3, 'every downloaded file is kept');
  assert.deepEqual(a.sources('ice'), { kept: 0, downloaded: 5500 });

  const second = site({ kept }),
    b = createTrackDownloads(TABLE, second.deps);
  await b.all('ice');
  assert.equal(second.asked.length, 0, 'the second visit asks the site for nothing');
  assert.match(b.resolve('/ice/props/yeti.glb'), /^blob:/);
  assert.deepEqual(b.sources('ice'), { kept: 3, downloaded: 0 });

  const changed = { ...TABLE, ice: { ...TABLE.ice, 'props/hut.glb': [1100, 99] } };
  const third = site({ kept }),
    c = createTrackDownloads(changed, third.deps);
  const three = c.all('ice');
  await third.flow();
  await three;
  assert.deepEqual(
    third.asked.map((x) => x.url),
    ['/ice/props/hut.glb'],
    'only the file that changed is downloaded',
  );
  assert.equal(shelf.get('/ice/props/hut.glb').version, 99);
  console.log('PASS: files are kept on the device between visits, and a changed file is fetched again');
}

{
  // A kart model by itself: fetched ahead of a track fetched ahead, tried again when it fails, shared by two readers.
  const karts = { ...TABLE, models: { 'lite/shell.glb': [900, 31], 'lod/shell.glb': [300, 32] } };
  const s = site({ fail: { '/models/lite/shell.glb': 2 } }),
    d = createTrackDownloads(karts, s.deps);
  assert.equal(d.has('/models/lite/shell.glb'), true);
  assert.equal(d.has('/models/lite/nokart.glb'), false, 'a kart with no phone copy: known without asking');
  d.ahead('ice');
  const a = d.one('/models/lite/shell.glb'),
    b = d.one('/models/lite/shell.glb');
  assert.equal(s.asked.at(-1).priority, 'high', 'a kart someone is waiting on goes at high priority');
  await s.flow();
  await Promise.all([a, b]);
  assert.equal(s.asked.filter((x) => x.url === '/models/lite/shell.glb').length, 3, 'two failures, then it arrives');
  assert.match(d.resolve('/models/lite/shell.glb'), /^blob:/);
  assert.equal(d.progress('ice').files, 3, 'the track fetched ahead is not let go by a kart');
  d.drop('/models/lite/shell.glb');
  assert.match(d.resolve('/models/lite/shell.glb'), /^blob:/, 'still being read by the other caller');
  d.drop('/models/lite/shell.glb');
  assert.equal(d.resolve('/models/lite/shell.glb'), '/models/lite/shell.glb', 'read by both: freed');
  await d.one('/billboards/lofi.webp');
  console.log('PASS: a kart model is fetched by itself, tried again when it fails, and freed once read');
}
