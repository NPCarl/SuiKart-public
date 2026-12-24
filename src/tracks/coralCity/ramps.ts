import * as THREE from 'three';
import * as L from './layout.ts';
import { mergeAll } from './geometry.ts';
import { PALETTE, type Materials } from './materials.ts';

/**
 * Optional jump ramps, drawn from the same JUMP_RAMPS data the shared sim builds
 * its RampDefs from, so the wedge you see is the wedge you hit. Each is a striped
 * coral/cream wedge (rising 2.2 m over 13 m) with glowing chevrons on the surface.
 */
export function buildJumpRamps(m: Materials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'jump-ramps';
  if (L.jumpRampGeometry().length === 0) return group;
  const bodies: THREE.BufferGeometry[] = [],
    glows: THREE.BufferGeometry[] = [];
  for (const r of L.jumpRampGeometry()) {
    const dx = r.endX - r.startX,
      dz = r.endZ - r.startZ,
      len = Math.hypot(dx, dz);
    const ux = dx / len,
      uz = dz / len,
      sx = uz,
      sz = -ux; // forward, side (right) unit vectors
    const hw = r.width / 2;
    const y0 = r.y + 0.03;
    const BANDS = 6;
    const pos: number[] = [],
      col: number[] = [],
      idx: number[] = [];
    const cA = new THREE.Color(PALETTE.coral),
      cB = new THREE.Color(PALETTE.cream),
      edge = new THREE.Color(PALETTE.brass);
    const v = (u: number, side: number, h: number, c: THREE.Color) => {
      pos.push(r.startX + ux * len * u + sx * hw * side, y0 + h, r.startZ + uz * len * u + sz * hw * side);
      col.push(c.r, c.g, c.b);
      return pos.length / 3 - 1;
    };
    // striped deck: BANDS quads, height follows the wedge (rise * u)
    for (let b = 0; b < BANDS; b++) {
      const u0 = b / BANDS,
        u1 = (b + 1) / BANDS,
        c = b % 2 ? cB : cA;
      const a = v(u0, -1, r.rise * u0, c),
        bb = v(u0, 1, r.rise * u0, c),
        cc = v(u1, 1, r.rise * u1, c),
        d = v(u1, -1, r.rise * u1, c);
      idx.push(a, bb, cc, a, cc, d);
    }
    // lip face (vertical, at the high end) and the two side walls
    {
      const a = v(1, -1, 0, edge),
        bb = v(1, 1, 0, edge),
        cc = v(1, 1, r.rise, edge),
        d = v(1, -1, r.rise, edge);
      idx.push(a, cc, bb, a, d, cc);
      for (const side of [-1, 1]) {
        const p = v(0, side, 0, edge),
          q = v(1, side, 0, edge),
          t = v(1, side, r.rise, edge);
        if (side > 0) idx.push(p, q, t);
        else idx.push(p, t, q);
      }
    }
    // the wedge is convex: flip any triangle whose normal points toward the wedge centre
    const cx = r.startX + dx * 0.6,
      cy = y0 + r.rise * 0.3,
      cz = r.startZ + dz * 0.6;
    const P = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    for (let t = 0; t < idx.length; t += 3) {
      const a = P(idx[t]),
        b = P(idx[t + 1]),
        c = P(idx[t + 2]);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      const mid = a.add(b).add(c).divideScalar(3);
      if (n.dot(new THREE.Vector3(mid.x - cx, mid.y - cy, mid.z - cz)) < 0) {
        const tmp = idx[t + 1];
        idx[t + 1] = idx[t + 2];
        idx[t + 2] = tmp;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    bodies.push(g);
    // glowing chevrons pointing up the ramp, just above the deck
    for (let i = 0; i < 3; i++) {
      const u = 0.2 + i * 0.25,
        w = hw * 0.55,
        back = 1.1;
      const h = (uu: number) => r.rise * uu + 0.06;
      const tip = [r.startX + ux * len * (u + 0.1), y0 + h(u + 0.1), r.startZ + uz * len * (u + 0.1)];
      const l = [
        r.startX + ux * (len * u - back) - sx * w,
        y0 + h(u - back / len),
        r.startZ + uz * (len * u - back) - sz * w,
      ];
      const rr = [
        r.startX + ux * (len * u - back) + sx * w,
        y0 + h(u - back / len),
        r.startZ + uz * (len * u - back) + sz * w,
      ];
      const mid = [
        r.startX + ux * (len * u - back * 0.4),
        y0 + h(u - (back * 0.4) / len),
        r.startZ + uz * (len * u - back * 0.4),
      ];
      const cg = new THREE.Color(0.4, 1.0, 0.95);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([...tip, ...l, ...mid, ...tip, ...mid, ...rr], 3));
      geo.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(Array.from({ length: 6 }, () => [cg.r, cg.g, cg.b]).flat(), 3),
      );
      geo.setIndex([0, 1, 2, 3, 4, 5, 0, 2, 1, 3, 5, 4]);
      glows.push(geo);
    }
  }
  group.add(new THREE.Mesh(mergeAll(bodies)!, m.glossV));
  const glow = new THREE.Mesh(mergeAll(glows)!, m.glowV);
  glow.renderOrder = 3;
  group.add(glow);
  return group;
}
