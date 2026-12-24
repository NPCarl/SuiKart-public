import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { latheMod, tint, placed, mergeAll } from './geometry.ts';
import { roundedRect, circleFootprint, footprintSweep, footprintCap } from './batch.ts';
import { PALETTE, underwater, type Materials } from './materials.ts';
import { urlExists } from '../shared/assets.ts';

export const PROP_NAMES = [
  'city-gate',
  'pearl-lantern',
  'coral-tower',
  'giant-clam',
  'sea-urchin',
  'jellyfish',
  'market-stall',
  'mermaid-statue',
  'shell-cart',
  'pearl-pavilion',
  'whale',
  'kelp-clump',
] as const;
/**
 * Props whose GLB is optional and may be added later (public/coral-city/props/<name>.glb).
 * Without the file the procedural stand-in is used, so the scene never breaks.
 */
export const OPTIONAL_PROP_NAMES: readonly PropName[] = ['shell-cart', 'pearl-pavilion', 'whale', 'kelp-clump'];
export type PropName = (typeof PROP_NAMES)[number];

/** Target bounding dimensions (m): width (X), height (Y), depth (Z). */
export const PROP_DIMENSIONS: Record<PropName, [number, number, number]> = {
  'city-gate': [53, 44, 21],
  'pearl-lantern': [1.2, 3.5, 1.2],
  'coral-tower': [12, 30, 12],
  'giant-clam': [6, 3.2, 5],
  'sea-urchin': [2, 1.6, 2],
  jellyfish: [2.4, 3, 2.4],
  'market-stall': [5, 4, 4],
  'mermaid-statue': [7, 10, 7],
  'shell-cart': [3.2, 2.6, 2.2],
  'pearl-pavilion': [8, 8, 8],
  // nose toward local +Z; the giant whale over the trench (see whale.ts / whalePath.ts)
  whale: [24, 24, 90],
  'kelp-clump': [14, 16, 5.2],
};

export type Part = { geo: THREE.BufferGeometry; mat: THREE.Material };
const P = (geo: THREE.BufferGeometry, mat: THREE.Material, color?: number | THREE.Color): Part => ({
  geo: color === undefined ? geo : tint(geo, color),
  mat,
});

export function arch(w: number, h: number, depth: number, bevel: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, h - w / 2);
  s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
  s.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 14,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}
function shellFan(r: number, ribs: number, phi = Math.PI, segs = 6): THREE.BufferGeometry {
  // scallop: ribbed half-disc dome
  const g = new THREE.SphereGeometry(r, ribs * 4, segs, 0, phi, 0, Math.PI / 2);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.atan2(v.z, v.x);
    const k = 1 + 0.07 * Math.abs(Math.sin(a * ribs));
    p.setXYZ(i, v.x * k, v.y * 0.45, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Procedural stand-in parts per prop (local space). `variant` adds deterministic variety. */
export function standIn(name: PropName, m: Materials, variant = 0): Part[] {
  switch (name) {
    case 'pearl-lantern': {
      const plinth = footprintSweep(
        roundedRect(1.1, 1.1, 0.25, 3),
        [
          [0, 0],
          [0, 0.45],
          [-0.08, 0.55],
          [-0.2, 0.6],
        ],
        1,
        1,
      );
      const col = latheMod(
        [
          [0.17, 0.55],
          [0.13, 0.8],
          [0.12, 2.6],
          [0.2, 2.75],
          [0.12, 2.85],
        ],
        8,
        (a) => 1 + 0.12 * Math.abs(Math.cos(a * 4)),
      );
      const shellTop = shellFan(0.62, 5, Math.PI * 2, 4)
        .rotateX(Math.PI)
        .translate(0, 3.45, 0);
      const cup = shellFan(0.5, 5, Math.PI * 2, 3).translate(0, 2.85, 0);
      const pearl = new THREE.SphereGeometry(0.33, 10, 8).translate(0, 3.12, 0);
      const brace = new THREE.TorusGeometry(0.42, 0.05, 6, 20, Math.PI).rotateY(Math.PI / 2).translate(0, 2.85, 0);
      return [
        P(plinth, m.stoneV, PALETTE.turquoise),
        P(footprintCap(roundedRect(1.1, 1.1, 0.25, 3), 0.6, -0.2), m.stoneV, PALETTE.turquoise),
        P(col, m.pearlV, PALETTE.cream),
        P(cup, m.pearlV, PALETTE.cream),
        P(shellTop, m.pearlV, 0xffe3ef),
        P(brace, m.brass),
        P(pearl, m.glowV, new THREE.Color(0.55, 0.9, 1.6)),
      ];
    }
    case 'coral-tower': {
      const hues = [PALETTE.coral, PALETTE.peach, 0xffd1a8, 0xa9e6e0, 0xc9b4ff, 0xffa3c2];
      const wall = new THREE.Color(hues[variant % hues.length]);
      const parts: Part[] = [];
      const tiers = 3 + (variant % 2);
      let y = 0,
        w = 12;
      for (let t = 0; t < tiers; t++) {
        const h = t === 0 ? 10 : 7 - t;
        const fp = roundedRect(w, w, 1.6, 2);
        // facade (textured) + plinth band + cornice
        parts.push(
          P(
            footprintSweep(
              fp,
              [
                [0, y],
                [0, y + h],
              ],
              4,
              5,
            ),
            m.facade,
            wall,
          ),
        );
        parts.push(
          P(
            footprintSweep(
              fp,
              [
                [0.05, y - 0.1],
                [0.45, y],
                [0.45, y + 0.6],
                [0.15, y + 0.75],
              ],
              4,
              5,
              0.9,
            ),
            m.stoneV,
            PALETTE.cream,
          ),
        );
        parts.push(
          P(
            footprintSweep(
              fp,
              [
                [0, y + h - 0.2],
                [0.4, y + h - 0.05],
                [0.75, y + h + 0.35],
                [0.75, y + h + 0.6],
                [0, y + h + 0.7],
              ],
              4,
              5,
              0.9,
            ),
            m.stoneV,
            PALETTE.cream,
          ),
        );
        parts.push(
          P(
            footprintSweep(
              fp,
              [
                [0.76, y + h + 0.36],
                [0.8, y + h + 0.48],
                [0.76, y + h + 0.6],
              ],
              4,
              5,
              2,
            ),
            m.brass,
          ),
        );
        parts.push(P(footprintCap(fp, y + h + 0.7, 0), m.stoneV, PALETTE.cream));
        y += h + 0.7;
        w *= 0.78;
      }
      // crown: shell dome or pearl spire
      if (variant % 3 === 0) {
        parts.push(
          P(
            latheMod(
              [
                [w * 0.5, 0],
                [w * 0.5, 0.6],
                [w * 0.45, 2.4],
                [w * 0.3, 4],
                [0.1, 5],
              ],
              14,
              (a) => 1 + 0.06 * Math.abs(Math.sin(a * 6)),
            ).translate(0, y, 0),
            m.pearlV,
            0xfff0f7,
          ),
        );
        parts.push(
          P(new THREE.SphereGeometry(0.6, 10, 8).translate(0, y + 5.4, 0), m.glowV, new THREE.Color(1.2, 0.9, 1.4)),
        );
      } else {
        parts.push(
          P(
            latheMod(
              [
                [w * 0.35, 0],
                [w * 0.2, 1.5],
                [0.4, 7],
                [0.05, 9],
              ],
              10,
              (a) => 1 + 0.15 * Math.abs(Math.cos(a * 3)),
            ).translate(0, y, 0),
            m.glossV,
            PALETTE.coralDeep,
          ),
        );
        parts.push(P(new THREE.SphereGeometry(0.75, 10, 8).translate(0, y + 8.6, 0), m.pearlV, PALETTE.pearl));
      }
      return parts;
    }
    case 'giant-clam': {
      // two halves; top half tagged by userData in the hazard builder (here: lower only)
      const shell = shellFan(3, 7, Math.PI * 2, 8).scale(1, 1.4, 0.85);
      return [P(shell, m.pearlV, 0xc9a6ff)];
    }
    case 'sea-urchin': {
      const body = new THREE.IcosahedronGeometry(0.75, 2);
      const spike = new THREE.ConeGeometry(0.07, 1, 5).translate(0, 0.5, 0);
      const spikes: THREE.BufferGeometry[] = [];
      const n = 46;
      for (let i = 0; i < n; i++) {
        const yy = 1 - (i / (n - 1)) * 1.6,
          rr = Math.sqrt(Math.max(0, 1 - yy * yy)),
          th = i * 2.399963;
        const dir = new THREE.Vector3(Math.cos(th) * rr, yy, Math.sin(th) * rr).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const g = spike
          .clone()
          .applyMatrix4(
            new THREE.Matrix4().compose(
              dir.clone().multiplyScalar(0.6),
              q,
              new THREE.Vector3(1, 0.7 + (i % 3) * 0.15, 1),
            ),
          );
        spikes.push(g);
      }
      return [
        P(body.translate(0, 0.75, 0), m.glossV, 0x3a1f6e),
        P(mergeAll(spikes)!.translate(0, 0.75, 0), m.glossV, 0x8a3cff),
      ];
    }
    case 'jellyfish': {
      const bell = latheMod(
        [
          [0, 1.0],
          [0.6, 0.95],
          [1.0, 0.7],
          [1.15, 0.3],
          [1.05, 0.15],
          [0.7, 0.25],
          [0, 0.35],
        ],
        24,
        (a) => 1 + 0.05 * Math.sin(a * 8),
      );
      return [P(bell.translate(0, 2, 0), m.glowV, new THREE.Color(1.0, 0.55, 1.1))];
    }
    case 'market-stall': {
      const stripeA = [PALETTE.coral, PALETTE.turquoise, PALETTE.gold, PALETTE.lavender][variant % 4];
      const parts: Part[] = [];
      const counter = footprintSweep(
        roundedRect(4.6, 1.6, 0.35, 3),
        [
          [0, 0],
          [0, 1.0],
          [0.15, 1.1],
          [0.15, 1.2],
          [0, 1.25],
        ],
        2,
        2,
        0.9,
      );
      parts.push(P(counter.translate(0, 0, 0.8), m.stoneV, PALETTE.cream));
      parts.push(P(footprintCap(roundedRect(4.6, 1.6, 0.35, 3), 1.25, 0).translate(0, 0, 0.8), m.stoneV, 0x7fd9d0));
      for (const x of [-2.2, 2.2])
        for (const z of [-1.6, 1.6])
          parts.push(P(new THREE.CylinderGeometry(0.08, 0.1, 3.4, 8).translate(x, 1.7, z), m.brass));
      // scalloped awning: ribbed shell roof, two-tone stripes
      for (let i = 0; i < 6; i++) {
        const seg = new THREE.CylinderGeometry(0.8, 0.8, 0.86, 10, 1, true, 0, Math.PI)
          .rotateZ(Math.PI / 2)
          .rotateY(Math.PI / 2);
        seg.scale(1, 0.55, 2.4).translate(-2.15 + i * 0.86, 3.4, 0);
        parts.push(P(seg, m.glossV, i % 2 ? PALETTE.cream : stripeA));
      }
      for (let i = 0; i < 6; i++)
        parts.push(
          P(new THREE.SphereGeometry(0.18, 10, 8).translate(-2.15 + i * 0.86, 3.35, 2.0), m.pearlV, PALETTE.pearl),
        );
      // goods: shells and pearls on counter
      for (let i = 0; i < 5; i++)
        parts.push(
          P(
            new THREE.SphereGeometry(0.22, 10, 8).translate(-1.6 + i * 0.8, 1.45, 0.8),
            m.pearlV,
            [0xffd1e6, 0xfff4c2, 0xc8f4ff][i % 3],
          ),
        );
      return parts;
    }
    case 'kelp-clump':
      return []; // built by kelpSlalom.ts (procedural stand-in lives there)
    case 'whale':
      return []; // the whale is built by whale.ts (animated, single mesh) rather than as static parts
    case 'shell-cart': {
      // handcart: cream body, turquoise rail, two wheels, scalloped parasol, shells + pearls on top
      const parts: Part[] = [];
      const fp = roundedRect(2.4, 1.3, 0.3, 3);
      parts.push(
        P(
          footprintSweep(
            fp,
            [
              [0, 0.5],
              [0, 1.0],
              [0.1, 1.08],
              [0, 1.16],
            ],
            2,
            2,
            0.9,
          ),
          m.stoneV,
          PALETTE.cream,
        ),
      );
      parts.push(
        P(
          footprintCap(fp, 1.16, 0),
          m.stoneV,
          [PALETTE.turquoise, PALETTE.coral, PALETTE.gold, PALETTE.lavender][variant % 4],
        ),
      );
      for (const sx of [-1, 1]) {
        parts.push(
          P(
            new THREE.CylinderGeometry(0.46, 0.46, 0.16, 14).rotateZ(Math.PI / 2).translate(sx * 1.25, 0.46, 0),
            m.brass,
          ),
        );
        parts.push(
          P(
            new THREE.CylinderGeometry(0.12, 0.12, 0.3, 8).rotateZ(Math.PI / 2).translate(sx * 1.3, 0.46, 0),
            m.stoneV,
            PALETTE.cream,
          ),
        );
      }
      parts.push(P(new THREE.CylinderGeometry(0.07, 0.07, 1.9, 8).translate(0.9, 2.1, -0.4), m.brass));
      parts.push(
        P(
          shellFan(1.35, 5, Math.PI * 2, 4).translate(0.9, 3.0, -0.4),
          m.glossV,
          [PALETTE.coral, PALETTE.turquoise, PALETTE.gold][variant % 3],
        ),
      );
      parts.push(
        P(new THREE.CylinderGeometry(0.06, 0.06, 1.3, 6).rotateX(Math.PI / 2 - 0.35).translate(0, 0.9, 1.5), m.brass),
      ); // pull handle
      for (let i = 0; i < 4; i++)
        parts.push(
          P(
            new THREE.SphereGeometry(0.2, 10, 8).translate(-0.8 + i * 0.5, 1.36, 0.1),
            m.pearlV,
            [0xffd1e6, 0xfff4c2, 0xc8f4ff][i % 3],
          ),
        );
      return parts;
    }
    case 'pearl-pavilion': {
      // open gazebo: stepped plinth, six fluted columns, ribbed pearl dome with a glowing finial
      const parts: Part[] = [];
      parts.push(
        P(
          footprintSweep(
            circleFootprint(3.9, 28),
            [
              [0, 0],
              [0, 0.35],
              [-0.35, 0.35],
              [-0.35, 0.6],
            ],
            2,
            2,
            0.9,
          ),
          m.stoneV,
          PALETTE.cream,
        ),
      );
      parts.push(P(footprintCap(circleFootprint(3.55, 28), 0.6, 0), m.stoneV, PALETTE.turquoise));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        parts.push(
          P(
            latheMod(
              [
                [0.34, 0],
                [0.26, 0.2],
                [0.24, 3.6],
                [0.36, 3.75],
                [0.4, 3.95],
              ],
              10,
              (ang) => 1 + 0.1 * Math.abs(Math.cos(ang * 4)),
            ).translate(Math.cos(a) * 3.1, 0.6, Math.sin(a) * 3.1),
            m.pearlV,
            PALETTE.cream,
          ),
        );
      }
      parts.push(P(new THREE.TorusGeometry(3.1, 0.2, 6, 30).rotateX(Math.PI / 2).translate(0, 4.5, 0), m.brass));
      parts.push(P(shellFan(3.7, 6, Math.PI * 2, 5).translate(0, 4.5, 0), m.pearlV, 0xfff0f7));
      parts.push(
        P(new THREE.SphereGeometry(0.3, 10, 8).translate(0, 6.25, 0), m.glowV, new THREE.Color(0.7, 1.2, 1.6)),
      );
      parts.push(
        P(
          new THREE.TorusGeometry(2.5, 0.08, 6, 30).rotateX(Math.PI / 2).translate(0, 4.4, 0),
          m.glowV,
          new THREE.Color(0.4, 0.95, 1.2),
        ),
      );
      return parts;
    }
    case 'mermaid-statue': {
      // seahorse-knight fountain: basin, pedestal, stylised seahorse with shield + lance
      const parts: Part[] = [];
      const basin = footprintSweep(
        circleFootprint(3.4, 32, (a) => 1 + 0.05 * Math.cos(a * 8)),
        [
          [0, 0],
          [0.3, 0.4],
          [0.3, 0.9],
          [0.05, 1.05],
          [-0.4, 1.05],
          [-0.4, 0.5],
        ],
        3,
        2,
        0.9,
      );
      parts.push(P(basin, m.stoneV, PALETTE.cream));
      parts.push(P(footprintCap(circleFootprint(3.0, 32), 0.6, 0), m.glowV, new THREE.Color(0.25, 0.8, 1.0)));
      parts.push(
        P(
          latheMod(
            [
              [1.3, 0.6],
              [1.0, 1.2],
              [0.7, 2.6],
              [1.0, 3.0],
              [1.2, 3.3],
            ],
            20,
            (a) => 1 + 0.08 * Math.abs(Math.cos(a * 4)),
          ),
          m.stoneV,
          PALETTE.turquoise,
        ),
      );
      // seahorse body: S-curve tube
      const spine = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 9.0, 0.6),
        new THREE.Vector3(0, 8.0, 0.9),
        new THREE.Vector3(0, 6.6, 0.4),
        new THREE.Vector3(0, 5.2, -0.3),
        new THREE.Vector3(0, 4.0, 0.2),
        new THREE.Vector3(0, 3.6, 1.0),
        new THREE.Vector3(0, 4.0, 1.5),
        new THREE.Vector3(0, 4.5, 1.2),
      ]);
      const body = new THREE.TubeGeometry(spine, 60, 1, 14, false);
      const bp = body.getAttribute('position');
      // taper radius along the tube
      const v = new THREE.Vector3();
      for (let i = 0; i < bp.count; i++) {
        const t = Math.floor(i / 15) / 60;
        const c = spine.getPoint(t);
        v.fromBufferAttribute(bp, i).sub(c);
        const r = t < 0.15 ? 0.55 + t * 3 : t < 0.5 ? 1.0 - (t - 0.15) * 0.4 : Math.max(0.15, 0.86 - (t - 0.5) * 1.4);
        v.multiplyScalar(r).add(c);
        bp.setXYZ(i, v.x, v.y, v.z);
      }
      body.computeVertexNormals();
      parts.push(P(body, m.glossV, PALETTE.gold));
      parts.push(
        P(new THREE.ConeGeometry(0.35, 1.6, 10).rotateX(Math.PI / 2).translate(0, 9.0, 1.6), m.glossV, PALETTE.gold),
      );
      parts.push(
        P(
          shellFan(0.9, 6, Math.PI)
            .rotateZ(Math.PI / 2)
            .translate(0, 7.2, -0.6),
          m.glossV,
          PALETTE.coral,
        ),
      ); // dorsal fin
      parts.push(
        P(new THREE.SphereGeometry(0.18, 10, 8).translate(0.42, 9.1, 0.8), m.glowV, new THREE.Color(0.4, 1, 1.4)),
      );
      parts.push(
        P(new THREE.SphereGeometry(0.18, 10, 8).translate(-0.42, 9.1, 0.8), m.glowV, new THREE.Color(0.4, 1, 1.4)),
      );
      // knight helm crest + shield + lance
      parts.push(
        P(
          shellFan(0.7, 7, Math.PI)
            .rotateZ(Math.PI / 2)
            .translate(0, 9.7, 0.3),
          m.brass,
        ),
      );
      parts.push(
        P(
          footprintSweep(
            circleFootprint(1.1, 24),
            [
              [0, -0.15],
              [0.12, 0],
              [0, 0.15],
            ],
            2,
            1,
            2,
          )
            .rotateZ(Math.PI / 2)
            .translate(1.1, 6.4, 0.6),
          m.brass,
        ),
      );
      parts.push(
        P(
          footprintCap(circleFootprint(1.05, 24), 0)
            .rotateZ(Math.PI / 2)
            .translate(1.12, 6.4, 0.6),
          m.pearlV,
          PALETTE.lagoon,
        ),
      );
      parts.push(P(new THREE.CylinderGeometry(0.07, 0.12, 6, 8).rotateX(-0.6).translate(-1.0, 6.8, 1.2), m.brass));
      return parts;
    }
    case 'city-gate': {
      // twin coral towers + scalloped pearl arch + crest; clear opening 24 m × 11 m
      const parts: Part[] = [];
      for (const sx of [-1, 1]) {
        const fp = roundedRect(3.6, 4.8, 1.0, 4);
        const tower = footprintSweep(
          fp,
          [
            [0.5, 0],
            [0.5, 0.8],
            [0, 1.2],
            [0, 13],
            [0.6, 13.4],
            [0.6, 14.2],
            [0, 14.6],
          ],
          3.6,
          5,
          0.9,
        );
        parts.push(P(tower.translate(sx * 14.6, 0, 0), m.facade, PALETTE.coral));
        parts.push(P(footprintCap(fp, 14.6).translate(sx * 14.6, 0, 0), m.stoneV, PALETTE.cream));
        parts.push(
          P(
            latheMod(
              [
                [1.8, 0],
                [1.6, 1.4],
                [0.5, 3.8],
                [0.05, 5],
              ],
              18,
              (a) => 1 + 0.1 * Math.abs(Math.sin(a * 5)),
            ).translate(sx * 14.6, 14.6, 0),
            m.pearlV,
            0xfff0f6,
          ),
        );
        parts.push(
          P(new THREE.SphereGeometry(0.7, 16, 12).translate(sx * 14.6, 20, 0), m.glowV, new THREE.Color(0.6, 1.1, 1.5)),
        );
      }
      // arch span: tube along a flattened arc with brass trim
      const arc = new THREE.CatmullRomCurve3(
        Array.from({ length: 13 }, (_, i) => {
          const a = (i / 12) * Math.PI;
          return new THREE.Vector3(-Math.cos(a) * 14.6, 12.5 + Math.sin(a) * 4.5, 0);
        }),
      );
      parts.push(P(new THREE.TubeGeometry(arc, 64, 1.25, 14, false), m.pearlV, PALETTE.pearl));
      parts.push(P(new THREE.TubeGeometry(arc, 64, 0.32, 8, false).translate(0, -1.1, 1.0), m.brass));
      parts.push(P(new THREE.TubeGeometry(arc, 64, 0.32, 8, false).translate(0, -1.1, -1.0), m.brass));
      // scallop crest at the keystone
      parts.push(
        P(
          shellFan(3.2, 9, Math.PI)
            .rotateX(-Math.PI / 2)
            .translate(0, 17.2, 0.3),
          m.pearlV,
          0xffd9ea,
        ),
      );
      parts.push(
        P(new THREE.SphereGeometry(1.0, 20, 16).translate(0, 18.3, 0.9), m.glowV, new THREE.Color(0.7, 1.2, 1.5)),
      );
      // finish banner beam (checker drawn by hazards/markings) + glowing ring
      parts.push(P(new THREE.TorusGeometry(2.2, 0.18, 8, 32).translate(0, 18.3, 0.6), m.brass));
      return parts;
    }
  }
}

/** Load optional GLBs; resolves with only the names that exist. */
export async function loadPropOverrides(
  names: readonly PropName[] = PROP_NAMES,
): Promise<Map<PropName, THREE.Object3D>> {
  const out = new Map<PropName, THREE.Object3D>();
  const loader = new GLTFLoader();
  await Promise.all(
    names.map(async (name) => {
      const url = import.meta.env.BASE_URL + 'coral-city/props/' + name + '.glb';
      if (!(await urlExists(url))) return;
      try {
        const gltf = await loader.loadAsync(url);
        out.set(name, normaliseProp(gltf.scene, PROP_DIMENSIONS[name]));
      } catch {
        /* stay procedural */
      }
    }),
  );
  return out;
}

export type ClamHalves = { base: THREE.Group; lid: THREE.Group; hinge: THREE.Vector3; closeAngle: number };

export const CLAM_SEAM_ANGLE = (-24 * Math.PI) / 180; // seam plane tilt in the Y-Z plane (found by a minimum-cut search over the model)
export const CLAM_SEAM_OFFSET = 0.417; // seam plane offset as a fraction of the model height
export const CLAM_CLOSE_ANGLE = 0.85; // lid rotation (rad) from baked-open to shut
export function splitClam(root: THREE.Object3D): ClamHalves | null {
  root.updateMatrixWorld(true);
  const base = new THREE.Group(),
    lid = new THREE.Group();
  const box = new THREE.Box3().setFromObject(root);
  const H = box.max.y - box.min.y;
  if (!(H > 1e-3)) return null;
  const ny = Math.cos(CLAM_SEAM_ANGLE),
    nz = Math.sin(CLAM_SEAM_ANGLE),
    off = CLAM_SEAM_OFFSET * H + box.min.y * ny;
  const hingeVerts: THREE.Vector3[] = [];
  let lidTris = 0,
    baseTris = 0;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const pos = geo.getAttribute('position');
    const index = geo.index ? Array.from(geo.index.array) : Array.from({ length: pos.count }, (_, i) => i);
    // weld by position and union triangles: the largest component is the shell,
    // everything else (the pearl) stays with the base
    const parent = new Int32Array(pos.count).map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const seen = new Map<string, number>();
    for (let i = 0; i < pos.count; i++) {
      const k =
        Math.round(pos.getX(i) * 400) + ',' + Math.round(pos.getY(i) * 400) + ',' + Math.round(pos.getZ(i) * 400);
      const f = seen.get(k);
      if (f === undefined) seen.set(k, i);
      else parent[find(i)] = find(f);
    }
    for (let t = 0; t < index.length; t += 3) {
      parent[find(index[t + 1])] = find(index[t]);
      parent[find(index[t + 2])] = find(index[t]);
    }
    const compTris = new Map<number, number>();
    for (let t = 0; t < index.length; t += 3) {
      const r = find(index[t]);
      compTris.set(r, (compTris.get(r) ?? 0) + 1);
    }
    let shell = -1,
      most = 0;
    for (const [r, n] of compTris)
      if (n > most) {
        most = n;
        shell = r;
      }
    const baseIdx: number[] = [],
      lidIdx: number[] = [];
    for (let t = 0; t < index.length; t += 3) {
      a.fromBufferAttribute(pos, index[t]);
      b.fromBufferAttribute(pos, index[t + 1]);
      c.fromBufferAttribute(pos, index[t + 2]);
      const da = a.y * ny + a.z * nz - off,
        db = b.y * ny + b.z * nz - off,
        dc = c.y * ny + c.z * nz - off;
      const isShell = find(index[t]) === shell;
      const up = isShell && (da + db + dc) / 3 > 0;
      (up ? lidIdx : baseIdx).push(index[t], index[t + 1], index[t + 2]);
      if (isShell && da > 0 !== (db > 0 || dc > 0) && !(da > 0 && db > 0 && dc > 0))
        hingeVerts.push(a.clone(), b.clone(), c.clone());
    }
    const mk = (idx: number[]) => {
      const g = new THREE.BufferGeometry();
      for (const [n, at] of Object.entries(geo.attributes)) g.setAttribute(n, at);
      g.setIndex(idx);
      g.computeBoundingSphere();
      return g;
    };
    if (baseIdx.length) base.add(new THREE.Mesh(mk(baseIdx), mesh.material));
    if (lidIdx.length) lid.add(new THREE.Mesh(mk(lidIdx), mesh.material));
    baseTris += baseIdx.length / 3;
    lidTris += lidIdx.length / 3;
  });
  if (lidTris < 50 || baseTris < 50 || hingeVerts.length < 3) return null;
  // hinge = back edge of the seam (lowest-Z quarter of the straddling vertices)
  hingeVerts.sort((p, q) => p.z - q.z);
  const back = hingeVerts.slice(0, Math.max(3, Math.floor(hingeVerts.length / 4)));
  const hinge = new THREE.Vector3(
    0,
    back.reduce((s, v) => s + v.y, 0) / back.length,
    back.reduce((s, v) => s + v.z, 0) / back.length,
  );
  return { base, lid, hinge, closeAngle: CLAM_CLOSE_ANGLE };
}

/** Fit a GLB into the target dims (uniform scale by the largest ratio that fits), base at y=0, centred. */
export function normaliseProp(obj: THREE.Object3D, dims: [number, number, number]): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const k = Math.min(
    dims[0] / Math.max(size.x, 1e-3),
    dims[1] / Math.max(size.y, 1e-3),
    dims[2] / Math.max(size.z, 1e-3),
  );
  const c = box.getCenter(new THREE.Vector3());
  const root = new THREE.Group();
  obj.position.set(-c.x, -box.min.y, -c.z);
  const wrap = new THREE.Group();
  wrap.add(obj);
  wrap.scale.setScalar(k);
  root.add(wrap);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((mt) => underwater(mt, { caustics: 0.8, key: 'glb-' + mt.uuid }));
    }
  });
  return root;
}
void placed;
