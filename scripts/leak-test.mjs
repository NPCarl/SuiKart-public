// Leak test: finds holes in the road and spots where you can see into the void beside it.
// Drives an all-AI race (so both fork routes get covered) and, every half second of race time,
// casts rays from each kart against the visible scene:
//   - DOWN from 1.5 m above the kart: must hit a surface within 3 m (else: hole in the road),
//   - LEFT and RIGHT, tilted 30 degrees down: must hit something within 25 m (else: open void
//     beside the road: a missing wall, a one-sided wall seen from behind, or a missing skirt).
// Rays respect material sides, so a one-sided wall seen from its back counts as missing.
// Allowed openings (places that are meant to be open) are listed per track below.
//
// Start `npx vite --port 5199` (or `npx vite preview --port 5199` after a build), then:
//   NODE_PATH=$(npm root -g) node scripts/leak-test.mjs [track ...] [--laps 1] [--out leaks.json]
// Tracks: coral downpour fiftyfun snofi (default: all). Needs `playwright` (or playwright-core
// with CHROME=/path/to/chrome). Exit code 1 when any unallowed leak is found.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('playwright-core'));
}

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const laps = Number(opt('--laps', '1')),
  out = opt('--out', null),
  url = opt('--url', 'http://localhost:5199/?auto');
const tracks = args.length ? args : ['coral', 'downpour', 'fiftyfun', 'snofi'];

// Race-time windows (seconds into an all-AI Hard race, lap 1) or route names that may be open.
// Fill these in from the first run's report: each entry needs a reason.
const ALLOWED = {
  coral: [],
  downpour: [{ route: 'high', sides: ['left', 'right'], why: 'High Road deck has no rails by design' }],
  fiftyfun: [{ route: 'catwalk', sides: ['left', 'right'], why: 'Catwalk has no rails by design' }],
  snofi: [{ route: 'plunge', sides: ['left', 'right'], why: 'The Plunge has no rails by design' }],
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
  ],
});
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.setDefaultTimeout(900000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const report = {};
let bad = 0;

for (const track of tracks) {
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('#start')?.disabled, null, { timeout: 300000 });
  await page.evaluate((t) => window.__suikart.setTrack(t), track);
  await page.evaluate(async () => {
    document.querySelector('#start').click();
    const H = window.__suikart;
    H.pause(true);
    H.allAi();
    await H.loadKartLods();
    H.render();
  });
  const res = await page.evaluate(
    async ({ laps }) => {
      const H = window.__suikart,
        THREE_R = H.Raycaster,
        scene = H.scene,
        race = H.race;
      // Everything a ray may hit: visible, opaque-ish meshes that are not karts or effects.
      const kartRoots = new Set();
      for (const o of scene.children)
        if (
          o.type === 'Group' &&
          o.children.some((c) => c.name === 'contact-shadow' || c.type === 'Group') &&
          o.children.length <= 3
        )
          kartRoots.add(o);
      const visibleChain = (o) => {
        for (let p = o; p; p = p.parent) if (!p.visible) return false;
        return true;
      };
      const targets = [];
      scene.traverse((o) => {
        if (!o.isMesh || o.isSprite || o.isPoints || o.isLine) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!m || m.visible === false || (m.transparent && m.opacity < 0.5) || m.depthWrite === false) return;
        for (let p = o; p; p = p.parent) if (kartRoots.has(p)) return;
        targets.push(o);
      });
      const ray = new THREE_R();
      const leaks = [];
      let samples = 0;
      // Raycaster.set needs real Vector3s: borrow them from the camera.
      const V = H.camera.position.constructor;
      const o = new V(),
        d = new V();
      const cast = (x, y, z, dx, dy, dz, far) => {
        o.set(x, y, z);
        d.set(dx, dy, dz).normalize();
        ray.set(o, d);
        ray.far = far;
        const h = ray.intersectObjects(targets.filter(visibleChain), false);
        return h.length ? h[0].distance : null;
      };
      const stepTicks = 30,
        endTick = race.karts.length ? Math.round(laps * 95 * 60) : 0;
      while (race.tick < endTick && !race.finished) {
        H.step(stepTicks);
        for (let i = 0; i < race.karts.length; i++) {
          const k = race.karts[i];
          if (k.finished || k.respawn > 0 || k.airborne) continue;
          // Follow this kart and render, so distance culling shows exactly what its driver would see.
          H.followIndex(i);
          H.render();
          const { x, y, z } = k.pos,
            fx = Math.sin(k.yaw),
            fz = Math.cos(k.yaw),
            lx = fz,
            lz = -fx;
          samples++;
          const route = k.route
            ? (race.track.routes?.find((r) => r.id === k.route)?.name ?? 'route ' + k.route)
            : 'main';
          if (cast(x, y + 1.5, z, 0, -1, 0, 4.5) === null)
            leaks.push({
              t: +(race.tick / 60).toFixed(1),
              kart: i,
              route,
              kind: 'hole',
              x: +x.toFixed(1),
              y: +y.toFixed(1),
              z: +z.toFixed(1),
            });
          for (const [side, sx, sz] of [
            ['left', lx, lz],
            ['right', -lx, -lz],
          ]) {
            if (cast(x, y + 1.2, z, sx, -0.58, sz, 25) === null)
              leaks.push({
                t: +(race.tick / 60).toFixed(1),
                kart: i,
                route,
                kind: 'void',
                side,
                x: +x.toFixed(1),
                y: +y.toFixed(1),
                z: +z.toFixed(1),
              });
          }
        }
      }
      H.followIndex(0);
      return { samples, leaks, targets: targets.length };
    },
    { laps },
  );
  const allowed = ALLOWED[track] ?? [];
  const isAllowed = (l) =>
    allowed.some(
      (a) =>
        (a.route === undefined || l.route.toLowerCase().includes(a.route)) &&
        (!a.sides || l.kind !== 'void' || a.sides.includes(l.side)) &&
        (a.from === undefined || (l.t >= a.from && l.t <= a.to)),
    );
  const real = res.leaks.filter((l) => !isAllowed(l));
  // Merge nearby leaks into spots (within 8 m) so the report lists places, not samples.
  const spots = [];
  for (const l of real) {
    const s = spots.find((s) => s.kind === l.kind && Math.hypot(s.x - l.x, s.z - l.z) < 8 && Math.abs(s.y - l.y) < 3);
    if (s) s.count++;
    else spots.push({ ...l, count: 1 });
  }
  report[track] = {
    samples: res.samples,
    meshes: res.targets,
    leaks: real.length,
    allowed: res.leaks.length - real.length,
    spots,
  };
  bad += spots.length;
  console.log(
    `${track}: ${res.samples} samples, ${spots.length} leak spots (${real.length} hits, ${res.leaks.length - real.length} allowed)`,
  );
  for (const s of spots.slice(0, 40))
    console.log(
      `  ${s.kind}${s.side ? ' ' + s.side : ''} at t=${s.t}s route=${s.route} (${s.x}, ${s.y}, ${s.z}) x${s.count}`,
    );
}
if (out) writeFileSync(out, JSON.stringify(report, null, 1));
await browser.close();
process.exit(bad ? 1 : 0);
