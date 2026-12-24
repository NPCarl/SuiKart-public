//
// Runtime copies will live in public/alpine/props/<name>.glb.
// Every file is optional: when one is missing the greybox stand-in in index.ts is drawn instead.
// Static props are a single mesh: (geometry re-origined to the centre of its base, material, native size).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { turnHands, centreHips } from './yetiRig.ts';
import { toProp, urlExists, type Prop } from '../shared/assets.ts';

export const PROP_NAMES = [
  'start-gate',
  'summit-station',
  'chalet-a',
  'chalet-b',
  'pine-tall',
  'pine-short',
  'bobsled',
  'giant-snowball',
  'fort-turret',
  'ski-patrol-hut',
  'mountain-hut',
  'market-stall',
  'snow-groomer',
  'snowmobile',
  'chairlift-chair',
  'street-lamp',
  'snow-boulder-a',
  'snow-boulder-b',
  'wooden-sled',
] as const;
export type PropName = (typeof PROP_NAMES)[number];

/**
 * The rigged Yeti: its scene (skinned mesh + skeleton, native height `height`) and its clips: the walk, and if
 * the file has them the idle, the stomp (his walk across the road), the dance and the get-up.
 */
export type YetiRig = {
  object: THREE.Object3D;
  height: number;
  walk: THREE.AnimationClip;
  idle: THREE.AnimationClip | null;
  stomp: THREE.AnimationClip | null;
  dance: THREE.AnimationClip | null;
  rise: THREE.AnimationClip | null;
};
/** The scene's reflection map (a soft studio room), for glassy materials built in code. Null when no prop loaded. */
export type PropSet = { get(name: PropName): Prop | undefined; yeti: YetiRig | null; env: THREE.Texture | null };

/** Load whichever props exist. Never rejects. */
export async function loadAlpineProps(renderer: THREE.WebGLRenderer): Promise<PropSet> {
  const out = new Map<PropName, Prop>();
  const loader = new GLTFLoader();
  const base = import.meta.env.BASE_URL + 'alpine/props/';
  const mats: THREE.Material[] = [];
  let yeti: YetiRig | null = null;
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
    (async () => {
      const url = base + 'yeti.glb';
      if (!(await urlExists(url))) return;
      try {
        const g = await loader.loadAsync(url),
          clip = (n: string) => g.animations.find((a) => a.name === n) ?? null,
          walk = clip('walk');
        if (!walk) return;
        // one skinned mesh, always drawn: it culls on its bind pose, which is 22 times smaller than he stands
        g.scene.traverse((o) => {
          const m = o as THREE.SkinnedMesh;
          if (m.isMesh) {
            m.frustumCulled = false;
            mats.push(m.material as THREE.Material);
          }
        });
        const box = new THREE.Box3().setFromObject(g.scene);
        // his palms are turned to face his thighs in every clip; the dance and the stomp are put on his spot
        for (const a of g.animations) turnHands(a);
        const stomp = clip('stomp'),
          dance = clip('dance');
        if (stomp) centreHips(stomp, 'middle', g.scene);
        if (dance) centreHips(dance, 'start', g.scene);
        yeti = {
          object: g.scene,
          height: box.max.y - box.min.y,
          walk,
          idle: clip('idle'),
          stomp,
          dance,
          rise: clip('rise'),
        };
      } catch {
        /* stand-in */
      }
    })(),
  ]);
  let env: THREE.Texture | null = null;
  {
    const pmrem = new THREE.PMREMGenerator(renderer);
    env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    for (const m of mats) {
      const mt = m as THREE.MeshStandardMaterial;
      if (mt.isMeshStandardMaterial) {
        mt.envMap = env;
        mt.envMapIntensity = 0.55;
      }
    }
  }
  return { get: (n) => out.get(n), yeti, env };
}
