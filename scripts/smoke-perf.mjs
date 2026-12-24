// Headless browser smoke + perf test against a running preview server.
//   npx vite preview --port 4173 &
//   node scripts/smoke-perf.mjs http://localhost:4173/ [--profile phone|desktop] [--tracks coral,downpour,fiftyfun,snofi]
//        [--seconds 12] [--out result.json] [--query quality=high] [--csp] [--shots dir] [--skip-intro]
// One fresh browser context per track (cache empty), so each track reports a cold download.
// Per track it reports:
//   bytes      bytes over the wire until the race clock starts, split by kind (kart models, track assets, audio, js...)
//   kartScreenMs / trackReadyMs / raceStartMs   navigation -> START enabled (karts loaded), -> track built and
//                                warmed, -> first race tick (the last includes the opening shot and countdown)
//   calls / tris                 draw calls and triangles per frame of the main view during the live race (avg, max)
//   textureMB / geometryMB       what the scene's textures and buffers take on the GPU (sizes read from the objects)
//   heapMB                       JS heap after a forced GC
//   frameMs                      average and worst-1% frame time of the live race (see the caveat below)
// The phone profile is the plan's B1 profile: touch, 852x393, DPR 3, CPU throttled 4x.
// CAVEAT: headless Chrome renders WebGL with SwiftShader (on the CPU). Frame times therefore measure this machine's
// CPU, not a phone GPU: use them only to compare two builds on the same machine, never as phone numbers.
// Needs `playwright` resolvable (global install is fine via NODE_PATH, or PLAYWRIGHT_MODULE=/path/to/playwright).
// Uses the browser in CHROME (default /usr/bin/google-chrome when it exists) unless playwright has its own.
import { createRequire } from 'node:module';
import { existsSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
};
const url = (args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:4173/').replace(/\/?$/, '/');
const profile = opt('profile', 'phone');
const tracks = opt('tracks', 'coral,downpour,fiftyfun,snofi').split(',');
const seconds = Number(opt('seconds', '12'));
const extraQuery = opt('query', '');
const outFile = opt('out', '');
const shotDir = opt('shots', '');
// --csp: serve the page with the production Content-Security-Policy from public/_headers (vite preview sends none),
// so a blocked decoder or wasm shows up as an error here.
const csp = args.includes('--csp')
  ? (await import('node:fs'))
      .readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
      .match(/Content-Security-Policy:\s*(.+)/)[1]
      .trim()
  : '';

const PROFILES = {
  phone: {
    viewport: { width: 852, height: 393 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    cpu: 4,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36',
  },
  desktop: { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, cpu: 1 },
};
const P = PROFILES[profile];
if (!P) throw new Error('unknown profile ' + profile);
const chrome = process.env.CHROME ?? (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const kindOf = (u) => {
  const p = new URL(u).pathname;
  if (p.startsWith('/models/')) return 'karts';
  if (p.startsWith('/audio/')) return 'audio';
  if (/^\/(coral-city|downpour|area-fifty-fun|alpine)\//.test(p)) return 'track';
  if (p.endsWith('.js')) return 'js';
  return 'other';
};
const MB = (n) => +(n / 1048576).toFixed(2);

async function measureTrack(track) {
  const { cpu, ...ctxOpts } = P;
  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const errors = [],
    reqs = new Map(),
    done = [];
  // The browser's own "Failed to load resource" lines are listed (with their URLs) under httpErrors instead.
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  // HEAD probes (Coral City checks which optional props exist) report ERR_ABORTED once their headers arrive: not a failure.
  page.on('requestfailed', (r) => {
    if (r.method() !== 'HEAD') errors.push('requestfailed: ' + r.url() + ' ' + (r.failure()?.errorText ?? ''));
  });
  const notFound = [];
  cdp.on('Network.responseReceived', (e) => {
    if (e.response.status >= 400) notFound.push(e.response.status + ' ' + e.response.url);
  });
  cdp.on('Network.requestWillBeSent', (e) => reqs.set(e.requestId, e.request.url));
  cdp.on('Network.loadingFinished', (e) => {
    const u = reqs.get(e.requestId);
    if (u && !u.startsWith('data:')) done.push({ u, n: e.encodedDataLength });
  });
  const bytes = () => {
    const by = { total: 0, karts: 0, track: 0, audio: 0, js: 0, other: 0 };
    for (const { u, n } of done) {
      by.total += n;
      by[kindOf(u)] += n;
    }
    return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, MB(v)]));
  };
  // Main-thread time of every animation-frame callback (the game's frame(): sim ticks, scene update, three.js
  // draw submission). Unlike the frame interval this does not wait on SwiftShader's rasterizing, so under the
  // 4x CPU throttle it is the closest thing to a phone's CPU cost per frame that this machine can give.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window),
      cpu = (window.__cpuFrames = []);
    window.requestAnimationFrame = (cb) =>
      cb.__probe
        ? raf(cb)
        : raf((t) => {
            const a = performance.now();
            try {
              cb(t);
            } finally {
              if (window.__cpuOn) cpu.push(performance.now() - a);
            }
          });
  });
  if (csp)
    await page.route(
      (u) => u.pathname === '/' || u.pathname.endsWith('.html'),
      async (route) => {
        const r = await route.fetch();
        await route.fulfill({ response: r, headers: { ...r.headers(), 'content-security-policy': csp } });
      },
    );
  const H = 'window.__suikart';
  const t0 = Date.now();
  await page.goto(url + '?auto' + (extraQuery ? '&' + extraQuery : ''), { waitUntil: 'load' });
  await page.waitForFunction(
    () => {
      const s = document.getElementById('start');
      return !!window.__suikart && !!s && !s.disabled;
    },
    null,
    { timeout: 600000 },
  );
  const kartScreenMs = Date.now() - t0;
  const atKartScreen = bytes();
  await page.evaluate(`${H}.setTrack('${track}')`);
  const trackReadyMs = Date.now() - t0;
  // Let the kart LODs and race wheels (loaded after the showroom models) finish too: they are needed in the race.
  await page.evaluate(() => document.getElementById('start').click());
  // --skip-intro: no opening shot or countdown (at Medium under SwiftShader they take many minutes); raceStartMs then
  // means "race clock running" without them.
  if (args.includes('--skip-intro')) await page.evaluate(() => window.__suikart.skipIntro());
  await page.waitForFunction(() => window.__suikart.race.tick > 0, null, { timeout: 600000 });
  const raceStartMs = Date.now() - t0;
  const atRace = bytes();
  const quality = await page.evaluate(
    `({q:document.querySelector('[id^=quality-].selected')?.id.slice(8),pr:${H}.renderer.getPixelRatio(),w:${H}.renderer.domElement.width,h:${H}.renderer.domElement.height})`,
  );
  await page.evaluate(`${H}.allAi()`);
  // Kart model sanity: every kart has its four wheels with the light race wheels attached, and they turn.
  const wheelState = () =>
    page.evaluate(`(()=>{const w=[];${H}.scene.traverse(o=>{if(/^wheel_(FL|FR|RL|RR)$/.test(o.name)){let lod=false;for(let p=o;p;p=p.parent)lod||=p.name==='kart_lod_low';if(!lod)w.push(o)}});
    return {wheels:w.length,withRaceDetail:w.filter(o=>o.children.some(c=>c.name==='wheel_race_detail'&&c.visible)).length,angles:w.map(o=>o.rotation.x)}})()`);
  const wheels0 = await wheelState();
  // Live race: every main-view render is counted; every frame's length is recorded.
  await page.evaluate(`(()=>{const h=${H},r=h.renderer,orig=r.render.bind(r),s=window.__perf={calls:[],tris:[],frames:[]};
    r.render=(sc,cam)=>{orig(sc,cam);if(sc===h.scene){s.calls.push(r.info.render.calls);s.tris.push(r.info.render.triangles)}};
    window.__cpuFrames.length=0;window.__cpuOn=true;
    let last=performance.now();const loop=t=>{s.frames.push(t-last);last=t;if(!s.stop)requestAnimationFrame(loop)};loop.__probe=true;requestAnimationFrame(loop)})()`);
  await page.waitForTimeout(seconds * 1000);
  const live = await page.evaluate(() => {
    const s = window.__perf;
    s.stop = true;
    window.__cpuOn = false;
    const f = s.frames.slice(5).sort((a, b) => a - b),
      avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const c = window.__cpuFrames.slice().sort((a, b) => a - b);
    return {
      frames: f.length,
      frameAvg: +avg(f).toFixed(1),
      frameP99: +(f[Math.floor(f.length * 0.99)] ?? 0).toFixed(1),
      cpuFrames: c.length,
      cpuAvg: +avg(c).toFixed(1),
      cpuP99: +(c[Math.floor(c.length * 0.99)] ?? 0).toFixed(1),
      callsAvg: Math.round(avg(s.calls)),
      callsMax: Math.max(...s.calls),
      trisAvg: Math.round(avg(s.tris)),
      trisMax: Math.max(...s.tris),
    };
  });
  const wheels1 = await wheelState();
  const wheels = {
    count: wheels1.wheels,
    withRaceDetail: wheels1.withRaceDetail,
    turned: wheels1.angles.filter((a, i) => Math.abs(a - (wheels0.angles[i] ?? a)) > 1e-3).length,
  };
  const tick = await page.evaluate(`${H}.race.tick`);
  const kartTris = (await page.evaluate(`${H}.tris()`)).karts;
  const finalQuality = await page.evaluate(`document.querySelector('[id^=quality-].selected')?.id.slice(8)`);
  // GPU memory, read from the scene's own objects (textures: every mip level; uncompressed RGBA8 unless compressed).
  const gpu = await page.evaluate(`(()=>{const h=${H},tex=new Set(),geo=new Set();
    const col=v=>{if(v&&v.isTexture&&!v.isRenderTargetTexture)tex.add(v)};
    h.scene.traverse(o=>{if(o.geometry)geo.add(o.geometry);const m=o.material;if(!m)return;for(const x of Array.isArray(m)?m:[m]){for(const v of Object.values(x))col(v);if(x.uniforms)for(const u of Object.values(x.uniforms))col(u&&u.value)}});
    col(h.scene.environment);col(h.scene.background);
    let tb=0,big=0;for(const t of tex){const im=t.image||{};let b=0;
      if(t.isCompressedTexture&&t.mipmaps)b=t.mipmaps.reduce((s,m)=>s+(m.data?m.data.byteLength:0),0);
      else if(t.isDataTexture||t.isData3DTexture||t.isDataArrayTexture)b=(im.data?im.data.byteLength:0);
      else{const w=im.width||0,hh=im.height||0;b=w*hh*4*(t.generateMipmaps!==false&&t.minFilter!==1006&&t.minFilter!==1003?4/3:1);if(Math.max(w,hh)>1024)big++}
      tb+=b}
    let gb=0;for(const g of geo){for(const a of Object.values(g.attributes))gb+=a.array?a.array.byteLength:0;if(g.index)gb+=g.index.array.byteLength}
    return {textures:tex.size,texturesOver1024:big,textureMB:+(tb/1048576).toFixed(1),geometries:geo.size,geometryMB:+(gb/1048576).toFixed(1),rendererTextures:h.renderer.info.memory.textures,rendererGeometries:h.renderer.info.memory.geometries}})()`);
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  if (shotDir) {
    const data = await page.evaluate(`${H}.shot()`);
    writeFileSync(`${shotDir}/${profile}-${track}.jpg`, Buffer.from(data.split(',')[1], 'base64'));
  }
  await context.close();
  // A missing favicon is Track A's (app shell); anything else that 404s is a real missing asset.
  for (const n of notFound) if (!n.endsWith('/favicon.ico')) errors.push('HTTP ' + n);
  return {
    track,
    kartScreenMs,
    trackReadyMs,
    raceStartMs,
    httpErrors: notFound,
    bytesAtKartScreen: atKartScreen,
    bytesToRace: atRace,
    quality,
    finalQuality,
    tick,
    kartTris,
    wheels,
    ...live,
    ...gpu,
    heapMB: MB(heap.usedSize),
    errors,
  };
}

const out = { profile, url, seconds, extraQuery, csp: !!csp, when: new Date().toISOString(), tracks: [] };
for (const t of tracks) {
  const r = await measureTrack(t);
  out.tracks.push(r);
  console.error(
    `${t}: race ${r.raceStartMs} ms, ${r.bytesToRace.total} MB, ${r.callsAvg} calls, ${r.trisAvg} tris, tex ${r.textureMB} MB, heap ${r.heapMB} MB, frame ${r.frameAvg}/${r.frameP99} ms, cpu ${r.cpuAvg}/${r.cpuP99} ms, wheels ${r.wheels.count}/${r.wheels.withRaceDetail}/${r.wheels.turned}, ${r.errors.length} errors`,
  );
}
out.errorCount = out.tracks.reduce((n, t) => n + t.errors.length, 0);
if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
await browser.close();
if (out.errorCount) process.exitCode = 1;
