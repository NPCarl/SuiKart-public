//
// Runtime copies live in public/downpour/props/<name>.glb. Every file is optional: when one is
// missing, the stand-in built in code (index.ts) is drawn instead, so the track never breaks.
// Each GLB is a single mesh, so a prop is just (geometry, material) plus its native size.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { toProp, urlExists, type Prop } from '../shared/assets.ts';

export const PROP_NAMES = [
  'drop-gate',
  'aqueduct-ramp',
  'cargo-drone',
  'freight-container',
  'hazard-beacon',
  'plaza-fountain',
  'street-sweeper',
  'fallen-drum',
] as const;
export type PropName = (typeof PROP_NAMES)[number];

export type PropSet = Map<PropName, Prop>;

/** Load whichever props exist. Never rejects. */
export async function loadDownpourProps(renderer: THREE.WebGLRenderer): Promise<PropSet> {
  const out: PropSet = new Map();
  const loader = new GLTFLoader();
  await Promise.all(
    PROP_NAMES.map(async (name) => {
      const url = import.meta.env.BASE_URL + 'downpour/props/' + name + '.glb';
      if (!(await urlExists(url))) return;
      try {
        const gltf = await loader.loadAsync(url);
        const p = toProp(gltf.scene);
        if (p) out.set(name, p);
      } catch {
        /* stay on the stand-in */
      }
    }),
  );
  if (out.size) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    for (const p of out.values()) {
      const mt = p.mat as THREE.MeshStandardMaterial;
      if (mt.isMeshStandardMaterial) {
        mt.envMap = env;
        mt.envMapIntensity = 0.5;
      }
    }
  }
  return out;
}
