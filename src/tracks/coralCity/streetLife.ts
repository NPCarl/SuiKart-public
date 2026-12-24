import * as THREE from 'three';
import * as L from './layout.ts';
import { groundAt } from './terrain.ts';
import { CellBatcher, type Chunk } from './batch.ts';
import { rng, tint, latheMod, placed, mergeAll } from './geometry.ts';
import type { Materials } from './materials.ts';
import { inBillboardClearing } from './billboards.ts';

function hashN(a: number, b: number) {
  let h = Math.imul(a * 374761393 + b * 668265263, 1274126177);
  h ^= h >>> 15;
  return ((h >>> 0) % 1000) / 1000;
}

export function buildStreetLife(m: Materials): { group: THREE.Group; chunks: Chunk[] } {
  const r = rng(5150);
  // The beds are culled with the city. As near-only cells they appeared about 50 m ahead of the kart, a block at a
  const beds = new CellBatcher(150);
  const verge = new CellBatcher(150);
  const anemone = latheMod(
    [
      [0.05, 0],
      [0.35, 0.1],
      [0.42, 0.35],
      [0.3, 0.55],
      [0.5, 0.75],
      [0.15, 0.7],
      [0.02, 0.65],
    ],
    9,
    (a) => 1 + 0.25 * Math.abs(Math.sin(a * 4.5)),
  );
  const brain = latheMod(
    [
      [0.9, 0],
      [0.95, 0.25],
      [0.75, 0.62],
      [0.35, 0.82],
      [0.02, 0.86],
    ],
    12,
    (a) => 1 + 0.06 * Math.sin(a * 11),
  );
  const plate = latheMod(
    [
      [0.1, 0],
      [0.12, 0.35],
      [1.3, 0.55],
      [1.35, 0.62],
      [0.15, 0.45],
    ],
    12,
    (a) => 1 + 0.12 * Math.sin(a * 5),
  );
  const tube = latheMod(
    [
      [0.18, 0],
      [0.2, 1.4],
      [0.24, 1.5],
      [0.12, 1.45],
    ],
    7,
  );
  const hues = [0xff5f8f, 0xff9a3c, 0xb05cff, 0x2ee0c0, 0xffd34d, 0xff4fd0, 0x5fa8ff];
  const kindOf = (s: number) => L.sectionAt(s).kind;

  // ---- planted beds ----
  for (let s = 0; s < L.LENGTH; s += 5) {
    if (L.inCauseway(s) || L.inReefTunnel(s)) continue;
    const f = L.sample(s);
    const k = kindOf(s);
    for (const side of [-1, 1] as const) {
      const base = f.halfWidth + L.BARRIER_OFFSET + 0.9;
      // Two plants a side every 5 m, one by the market (three and two until the owner thinned them, 2026-11-28).
      const count = k === 'market' ? 1 : 2;
      for (let i = 0; i < count; i++) {
        const lat = side * (base + 3.5 + r() * 8);
        const ss = s + r() * 3;
        const q = L.pointAt(ss, lat);
        const n = L.nearest(q.x, q.z);
        if (n.distance - n.halfWidth - L.BARRIER_OFFSET < 2.5) continue;
        const gy = groundAt(q.x, q.z).y;
        const pick = r();
        const hue = hues[Math.floor(r() * hues.length)];
        let g: THREE.BufferGeometry;
        if (pick < 0.45) g = placed(tint(anemone, hue), q.x, gy, q.z, r() * 6, 0.9 + r() * 1.4);
        else if (pick < 0.65)
          g = placed(
            tint(brain, new THREE.Color(hue).lerp(new THREE.Color(0xffe0c0), 0.4)),
            q.x,
            gy - 0.1,
            q.z,
            r() * 6,
            0.8 + r() * 0.9,
          );
        else if (pick < 0.82) g = placed(tint(plate, hue), q.x, gy, q.z, r() * 6, 0.7 + r() * 0.8);
        else {
          const parts: THREE.BufferGeometry[] = [];
          for (let t = 0; t < 4; t++)
            parts.push(
              placed(
                tint(tube, hue),
                q.x + (r() - 0.5) * 0.9,
                gy,
                q.z + (r() - 0.5) * 0.9,
                0,
                0.8 + r() * 0.9,
                0.7 + r() * 1.6,
                0.8 + r(),
              ),
            );
          g = mergeAll(parts)!;
        }
        if (!inBillboardClearing(q.x, q.z, 'verge')) beds.add(g, m.glossV, q.x, q.z); // built either way: the seeded sequence must not shift
      }
    }
  }

  // ---- verge ribbons ----
  for (let s0 = 0; s0 < L.LENGTH; s0 += 40) {
    const s1 = Math.min(L.LENGTH, s0 + 40);
    const mid = (s0 + s1) / 2;
    if (L.inCauseway(mid) || L.inReefTunnel(mid)) continue;
    const k = kindOf(mid);
    for (const side of [-1, 1] as const) {
      const ribbon = (inner: number, outer: number, c0: number, c1: number, lift: number) => {
        const pos: number[] = [],
          col: number[] = [],
          idx: number[] = [],
          nor: number[] = [];
        const N = Math.ceil((s1 - s0) / 2),
          M = 4;
        const ca = new THREE.Color(c0),
          cb = new THREE.Color(c1),
          c = new THREE.Color();
        for (let i = 0; i <= N; i++) {
          const s = s0 + ((s1 - s0) * i) / N;
          const f = L.sample(s);
          for (let j = 0; j <= M; j++) {
            const lat = side * (f.halfWidth + L.BARRIER_OFFSET + inner + ((outer - inner) * j) / M);
            const x = f.x + f.rx * lat,
              z = f.z + f.rz * lat;
            const y = Math.max(groundAt(x, z).y, f.y - 0.6) + lift;
            pos.push(x, y, z);
            nor.push(0, 1, 0);
            c.copy(ca).lerp(cb, hashN(Math.floor(s * 0.7), j) * 0.8 + (j / M) * 0.2);
            col.push(c.r, c.g, c.b);
          }
        }
        for (let i = 0; i < N; i++)
          for (let j = 0; j < M; j++) {
            const a = i * (M + 1) + j;
            if (side > 0) idx.push(a, a + M + 1, a + 1, a + 1, a + M + 1, a + M + 2);
            else idx.push(a, a + 1, a + M + 1, a + 1, a + M + 2, a + M + 1);
          }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        g.setIndex(idx);
        const p = L.pointAt(mid, side * 20);
        verge.add(g, m.stoneV, p.x, p.z);
      };
      ribbon(0.9, 3.4, k === 'market' ? 0xb9876a : 0x9a8fb0, 0x7d7398, 0.05);
      ribbon(3.4, 15, k === 'gardens' ? 0x2f7a5a : 0x3b6e66, k === 'market' ? 0x6d4a5a : 0x24525e, 0.03);
    }
  }

  const b = beds.build('beds');
  const v = verge.build('verge');
  const group = new THREE.Group();
  group.name = 'street-life';
  group.add(b.group, v.group);
  return { group, chunks: [...b.chunks, ...v.chunks] };
}
