//
// Runtime copies live in public/area-fifty-fun/props/<name>.glb (built by scripts/optimize-fiftyfun-props.mjs).
// Every file is optional: when one is missing the greybox stand-in in index.ts is drawn instead.
// Static props are a single mesh, so a prop is (geometry, material) plus its native size. The aliens are
// little green alien). They are rigged and animated, so each keeps its whole scene and animation clips.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { toProp, urlExists, type Prop } from '../shared/assets.ts';

export const PROP_NAMES = [
  'fifty-fun-gate',
  'sport-model-saucer',
  'gift-shop',
  'test-hover-saucer',
  'mothership',
  'toxic-drum',
  'tipped-forklift',
  'tumbleweed',
  'fake-crash-saucer',
  'plush-alien',
  // batch 2: Motel Row and the Roadside Straight, then the hangar rooms and the S-4 Corridor
  'motel-block',
  'googie-diner',
  'gas-station',
  'motel-sign',
  'water-tower',
  'retro-car',
  'workbench-set',
  'locker-bank',
  'control-console',
  'wall-pipes',
] as const;
export type PropName = (typeof PROP_NAMES)[number];

export const PUMPLIANS = [
  { file: 'pumplian-1', runSpeed: 4.32, walkSpeed: 1.21 }, // backwards cap, green sweatshirt
  { file: 'pumplian-3', runSpeed: 3.85, walkSpeed: 1.1 }, // flame hair, black sweatshirt, gold chain
  { file: 'pumplian-2', runSpeed: 4.08, walkSpeed: 1.15 }, // beanie, grey jacket, camo pants
] as const;
/**
 * One rigged alien: make() returns a fresh copy (own skeleton), its run and walk clips, and every clip in the
 * file by name (Pumplian 3 brings Hip_Hop_Dance and Hip_Hop_Dance_3, used by the hangar dancers).
 */
export type AlienRig = {
  name: string;
  size: THREE.Vector3;
  runSpeed: number;
  walkSpeed: number;
  make(): {
    object: THREE.Object3D;
    run: THREE.AnimationClip | null;
    walk: THREE.AnimationClip | null;
    clips: Record<string, THREE.AnimationClip>;
  };
};
export type PropSet = { get(name: PropName): Prop | undefined; aliens: AlienRig[] };

/** Load whichever props exist. Never rejects. */
export async function loadFiftyFunProps(renderer: THREE.WebGLRenderer): Promise<PropSet> {
  const out = new Map<PropName, Prop>();
  const loader = new GLTFLoader();
  const base = import.meta.env.BASE_URL + 'area-fifty-fun/props/';
  const mats: THREE.Material[] = [];
  const aliens: (AlienRig | null)[] = PUMPLIANS.map(() => null);
  await Promise.all([
    ...PROP_NAMES.map(async (name) => {
      const url = base + name + '.glb';
      if (!(await urlExists(url))) return;
      try {
        const g = await loader.loadAsync(url);
        const p = toProp(g.scene);
        if (p) {
          out.set(name, p);
          mats.push(p.mat);
        }
      } catch {
        /* stand-in */
      }
    }),
    ...PUMPLIANS.map(async (pl, i) => {
      const url = base + pl.file + '.glb';
      if (!(await urlExists(url))) return;
      try {
        const g = await loader.loadAsync(url);
        const box = new THREE.Box3().setFromObject(g.scene);
        g.scene.traverse((o) => {
          const m = o as THREE.SkinnedMesh;
          if (m.isMesh) mats.push(m.material as THREE.Material);
        });
        const clip = (name: string) => g.animations.find((c) => c.name === name) ?? g.animations[0] ?? null;
        const run = clip('Running'),
          walk = clip('Walking');
        // loop). The Pumplians' clips are in place, but any forward drift of the root bone is still taken out,
        // names; three.js drops the ':' from track names).
        // (every clip, so the dances stay on their spot too)
        for (const c of new Set(g.animations))
          for (const tr of c.tracks) {
            if (!/(^|\.|\/)(spine|mixamorig:?Hips)\.position$/.test(tr.name)) continue;
            const v = tr.values,
              t = tr.times,
              n = t.length,
              T = t[n - 1] - t[0] || 1;
            const dx = v[(n - 1) * 3] - v[0],
              dz = v[(n - 1) * 3 + 2] - v[2];
            for (let k = 0; k < n; k++) {
              const f = (t[k] - t[0]) / T;
              v[k * 3] -= dx * f;
              v[k * 3 + 2] -= dz * f;
            }
          }
        // Perf: skinned meshes used to skip culling (always drawn). Each copy gets a bounding sphere padded well
        // past any running pose instead, so off-screen aliens are skipped like everything else.
        const clips: Record<string, THREE.AnimationClip> = {};
        for (const c of g.animations) clips[c.name] = c;
        const make = () => {
          const object = cloneSkinned(g.scene);
          object.traverse((o) => {
            const m = o as THREE.SkinnedMesh;
            if (m.isSkinnedMesh) {
              m.frustumCulled = true;
              m.computeBoundingSphere();
              m.boundingSphere!.radius *= 1.8;
            }
          });
          return { object, run, walk, clips };
        };
        aliens[i] = {
          name: pl.file,
          size: box.getSize(new THREE.Vector3()),
          runSpeed: pl.runSpeed,
          walkSpeed: pl.walkSpeed,
          make,
        };
      } catch {
        /* stand-in */
      }
    }),
  ]);
  if (mats.length) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    for (const m of mats) {
      const mt = m as THREE.MeshStandardMaterial;
      if (mt.isMeshStandardMaterial) {
        mt.envMap = env;
        mt.envMapIntensity = 0.55;
      }
    }
  }
  return { get: (n) => out.get(n), aliens: aliens.filter((a): a is AlienRig => a !== null) };
}
