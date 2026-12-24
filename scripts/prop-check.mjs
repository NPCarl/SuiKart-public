// Prop check: finds props that float above the ground (playtest 2026-11-06: floating clam, raised
// coral pots). Loads each track, then for every separate prop (a small mesh/group, or one copy of an
// instanced mesh) casts rays straight down from 5 points of its base (centre + 4 corners pulled in 25%)
// against the rest of the scene. If the closest of those rays finds ground more than MIN_GAP below the
// prop's lowest point, the prop is floating.
//   - Props up to MAX_GAP above ground are reported as "floating" (almost always a placement bug).
//   - Higher ones are counted as "airborne" but not failed (hanging signs, fish, drones are meant to fly).
// Merged batches (many props combined into one mesh for speed) can't be split apart and are skipped;
// the report says how many of those there are so coverage is clear.
//
// Start `npx vite preview --port 5199` (after `npx vite build`), then:
//   NODE_PATH=$(npm root -g) node scripts/prop-check.mjs [track ...] [--out props.json]
// Tracks: coral downpour fiftyfun snofi (default: all). Needs `playwright` (or playwright-core with
// CHROME=/path/to/chrome). Exit code 1 when any unallowed floating prop is found.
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
const out = opt('--out', null),
  url = opt('--url', 'http://localhost:5199/?auto');
const tracks = args.length ? args : ['coral', 'downpour', 'fiftyfun', 'snofi'];
const MIN_GAP = 0.08,
  MAX_GAP = 4,
  MAX_PROP = 25;

// Scene names (any object in the prop's parent chain) that are meant to float or move: never failed.
// Each entry needs a reason.
const ALLOWED = {
  coral: [/^(fish|bubbles|plankton|god-rays|abyss-glow|water-dome|whale|hazards)$/], // swimming life, light shafts, jellyfish bob by design
  downpour: [/^(rain|halos|night-sky|skyline)$/], // weather and sky
  fiftyfun: [],
  snofi: [],
};

// Single spots checked by eye and fine as built: [x, z] within 3 m, with the reason.
const ALLOWED_SPOTS = {
  coral: [{ at: [207.4, 576.7], why: 'decorative ring mounted on the tunnel wall' }],
  downpour: [
    { at: [-276, 241.4], why: 'cargo drone (flies by design)' },
    { at: [-259, 315.4], why: 'cargo drone (flies by design)' },
  ],
  fiftyfun: [
    { at: [-177.9, 371.6], why: 'conveyor crate hanging from its hook' },
    { at: [-175.9, 337.6], why: 'conveyor crate hanging from its hook' },
    { at: [-147.8, 313.7], why: 'conveyor crate hanging from its hook' },
    { at: [-5, -62], why: 'tumbleweed (bounces by design)' },
    { at: [53.3, 95], why: 'escort saucer circling the mothership (flies by design)' },
    { at: [-100.7, 389.3], why: 'stockroom trap door, hinged panel 0.1 m proud by design' },
  ],
  snofi: [
    { at: [-421.1, 643.1], why: 'greybox marker sphere, replaced in the Asset art pass' },
    { at: [-360.5, 377.5], why: 'greybox lamp sphere, replaced in the Asset art pass' },
  ],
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
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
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
    await H.loadKartLods();
    H.render();
  });
  const allowed = (ALLOWED[track] ?? []).map((r) => r.source);
  const res = await page.evaluate(
    ({ MIN_GAP, MAX_GAP, MAX_PROP, allowed }) => {
      const H = window.__suikart,
        scene = H.scene;
      const V = H.camera.position.constructor,
        B = new H.Raycaster().ray.constructor; // borrow classes from three
      const allowRe = allowed.map((s) => new RegExp(s));
      // The track root: the named top-level group with the most meshes (karts are unnamed groups).
      let root = null,
        best = 0;
      for (const c of scene.children) {
        if (!c.name) continue;
        let n = 0;
        c.traverse((o) => {
          if (o.isMesh) n++;
        });
        if (n > best) {
          best = n;
          root = c;
        }
      }
      scene.updateMatrixWorld(true);
      // Ground/targets: every visible, depth-writing mesh in the track.
      const solid = [];
      root.traverse((o) => {
        if (!o.isMesh || o.isPoints || o.isLine) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!m || m.depthWrite === false || (m.transparent && m.opacity < 0.5)) return;
        solid.push(o);
      });
      const box = (o) => {
        const b = { min: new V(1e9, 1e9, 1e9), max: new V(-1e9, -1e9, -1e9) };
        let any = false;
        o.traverse((c) => {
          if (!c.isMesh || c.isInstancedMesh) return;
          c.geometry.computeBoundingBox?.();
          const g = c.geometry.boundingBox;
          if (!g) return;
          for (const x of [g.min.x, g.max.x])
            for (const y of [g.min.y, g.max.y])
              for (const z of [g.min.z, g.max.z]) {
                const p = new V(x, y, z).applyMatrix4(c.matrixWorld);
                b.min.min(p);
                b.max.max(p);
                any = true;
              }
        });
        return any ? b : null;
      };
      const size = (b) => Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
      const chain = (o) => {
        const n = [];
        for (let p = o; p && p !== root; p = p.parent) if (p.name) n.push(p.name);
        return n;
      };
      const isAllowed = (o) => chain(o).some((n) => allowRe.some((r) => r.test(n)));
      // Candidates: the top-most object under the root whose box is prop-sized.
      const items = [];
      let merged = 0;
      const visit = (o) => {
        if (o.isInstancedMesh) {
          merged += 0;
          o.geometry.computeBoundingBox();
          const g = o.geometry.boundingBox,
            m = new o.matrixWorld.constructor();
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, m);
            m.premultiply(o.matrixWorld);
            const b = { min: new V(1e9, 1e9, 1e9), max: new V(-1e9, -1e9, -1e9) };
            for (const x of [g.min.x, g.max.x])
              for (const y of [g.min.y, g.max.y])
                for (const z of [g.min.z, g.max.z]) {
                  const p = new V(x, y, z).applyMatrix4(m);
                  b.min.min(p);
                  b.max.max(p);
                }
            if (size(b) <= MAX_PROP) items.push({ obj: o, inst: i, b });
          }
          return;
        }
        const b = box(o);
        if (!b) return;
        if (size(b) <= MAX_PROP) {
          items.push({ obj: o, b });
          return;
        }
        if (o.isMesh) {
          merged++;
          return;
        }
        for (const c of o.children) visit(c);
      };
      for (const c of root.children) visit(c);
      // Two-sided for the check: a prop buried under a one-sided surface (inside a dune) must count as
      // touching, not as floating over whatever lies further down.
      const sides = new Map();
      for (const t of solid) {
        const ms = Array.isArray(t.material) ? t.material : [t.material];
        for (const m of ms) {
          if (!sides.has(m)) sides.set(m, m.side);
          m.side = 2;
        }
      }
      const ray = new H.Raycaster();
      const o = new V(),
        down = new V(0, -1, 0);
      const floating = [];
      let airborne = 0,
        checked = 0,
        skipped = 0;
      for (const it of items) {
        if (it.obj.visible === false) {
          continue;
        }
        if (isAllowed(it.obj)) {
          skipped++;
          continue;
        }
        checked++;
        const own = new Set();
        if (!it.inst && it.inst !== 0) it.obj.traverse((c) => own.add(c));
        else own.add(it.obj);
        const targets = solid.filter((s) => !own.has(s));
        const { min, max } = it.b,
          cx = (min.x + max.x) / 2,
          cz = (min.z + max.z) / 2,
          hx = (max.x - min.x) * 0.5,
          hz = (max.z - min.z) * 0.5;
        // Rays start above the prop and ignore the prop itself, so a support that pokes into it (a spire tip
        // under an orb) or a wall it is mounted on counts as touching. gap = prop base minus highest support.
        let gap = Infinity;
        const top = max.y + 1;
        for (const [fx, fz] of [
          [0, 0],
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
          [-0.5, -0.5],
          [0.5, -0.5],
          [-0.5, 0.5],
          [0.5, 0.5],
        ]) {
          o.set(cx + fx * hx * 0.98, top, cz + fz * hz * 0.98);
          ray.set(o, down);
          ray.far = top - min.y + MAX_GAP;
          const h = ray.intersectObjects(targets, false);
          const g = h.length ? min.y - h[0].point.y : Infinity;
          if (g < gap) gap = g;
          if (gap <= MIN_GAP) break;
        }
        if (gap <= MIN_GAP) continue;
        // Second look for thin supports the rays slipped past (a pole under an orb): any other mesh with a
        // vertex inside the prop's box (or up to MIN_GAP below it), e.g. a spire tip poking into an orb.
        {
          const y0 = min.y - MIN_GAP,
            y1 = max.y,
            p = new V(),
            t0 = targets[0];
          let hit = false;
          const M = new t0.matrixWorld.constructor();
          const near = (g, m) => {
            let lo = new V(1e9, 1e9, 1e9),
              hi = new V(-1e9, -1e9, -1e9);
            for (const x of [g.min.x, g.max.x])
              for (const y of [g.min.y, g.max.y])
                for (const z of [g.min.z, g.max.z]) {
                  const q = new V(x, y, z).applyMatrix4(m);
                  lo.min(q);
                  hi.max(q);
                }
            return !(hi.x < min.x || lo.x > max.x || hi.z < min.z || lo.z > max.z || hi.y < y0 || lo.y > y1);
          };
          const scan = (geo, m) => {
            const pos = geo.attributes.position;
            for (let v = 0; v < pos.count; v++) {
              p.fromBufferAttribute(pos, v).applyMatrix4(m);
              if (p.y >= y0 && p.y <= y1 && p.x >= min.x && p.x <= max.x && p.z >= min.z && p.z <= max.z) return true;
            }
            return false;
          };
          for (const t of targets) {
            t.geometry.computeBoundingBox();
            const g = t.geometry.boundingBox;
            if (t.isInstancedMesh) {
              for (let i = 0; i < t.count && !hit; i++) {
                t.getMatrixAt(i, M);
                M.premultiply(t.matrixWorld);
                if (near(g, M) && scan(t.geometry, M)) hit = true;
              }
            } else if (near(g, t.matrixWorld) && scan(t.geometry, t.matrixWorld)) hit = true;
            if (hit) break;
          }
          if (hit) continue;
        }
        if (gap > MAX_GAP) {
          airborne++;
          continue;
        }
        const mat = Array.isArray(it.obj.material) ? it.obj.material[0] : it.obj.material;
        floating.push({
          where: [+cx.toFixed(1), +min.y.toFixed(2), +cz.toFixed(1)],
          gap: +gap.toFixed(2),
          name:
            [it.obj.name || '(unnamed)', ...chain(it.obj.parent)].join(' < ') +
            (it.inst !== undefined ? ` #${it.inst}` : ''),
          size: +size(it.b).toFixed(1),
          geometry: it.obj.geometry?.type ?? 'group',
          material: mat?.name || mat?.type || '',
        });
      }
      for (const [m, sd] of sides) m.side = sd;
      return { checked, skipped, airborne, merged, floating };
    },
    { MIN_GAP, MAX_GAP, MAX_PROP, allowed },
  );
  const spotsOk = ALLOWED_SPOTS[track] ?? [];
  res.floating = res.floating.filter(
    (f) => !spotsOk.some((a) => Math.hypot(a.at[0] - f.where[0], a.at[1] - f.where[2]) < 3),
  );
  res.floating.sort((a, b) => b.gap - a.gap);
  report[track] = res;
  bad += res.floating.length;
  console.log(
    `${track}: ${res.checked} props checked, ${res.floating.length} floating, ${res.airborne} high in the air (not failed), ${res.skipped} allowed, ${res.merged} merged batches not checked`,
  );
  for (const f of res.floating.slice(0, 40))
    console.log(`  +${f.gap} m  ${f.name}  at (${f.where.join(', ')})  size ${f.size} m  ${f.geometry} ${f.material}`);
}
if (out) writeFileSync(out, JSON.stringify(report, null, 1));
await browser.close();
process.exit(bad ? 1 : 0);
