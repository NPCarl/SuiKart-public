import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as L from './layout.ts';
import { U, loadTextures, makeMaterials, underwater } from './materials.ts';
import { buildRoad, buildTunnels, buildShadeMap } from './road.ts';
import {
  buildSkyDome,
  buildTerrain,
  buildGodRays,
  buildPlankton,
  buildBubbleColumns,
  buildFishSchools,
  buildKelp,
  buildAbyssGlow,
} from './environment.ts';
import { buildCity, buildSkyline, buildFiller, planCity, planReef } from './city.ts';
import { buildHazards } from './hazards.ts';
import { buildWhale } from './whale.ts';
import { buildRoundabout } from './roundabout.ts';
import { buildKelpSlalom } from './kelpSlalom.ts';
import { buildJumpRamps } from './ramps.ts';
import { loadPropOverrides, type PropName } from './props.ts';
import { CellBatcher, LOD_SWITCH, type Chunk } from './batch.ts';
import { buildStreetLife } from './streetLife.ts';
import { buildBillboards } from './billboards.ts';
import { REEF_POSTER, onReefRecords, drawReefPoster, reefPictures } from './reefRecord.ts';

export * as layout from './layout.ts';

export type CoralCityWorld = {
  group: THREE.Group;
  /** call every frame with seconds since race start (hazards) and the camera */
  update(t: number, camera: THREE.Camera): void;
  /** apply scene-level settings (lights, background). Lights go into `group`. */
  applyToScene(scene: THREE.Scene): void;
  /** Free every GPU resource owned by this world (call after removing group). */
  dispose(): void;
  overrides: PropName[];
};

const CORAL_FILES = [
  'coral-coral13-coral.glb',
  'coral-coral17-coral.glb',
  'coral-coral14-coral.glb',
  'coral-coral02_low-coral2.glb',
  'coral-coral01_low-coral2.glb',
];

export async function buildCoralCity(
  renderer: THREE.WebGLRenderer,
  opts: { cullDistance?: number } = {},
): Promise<CoralCityWorld> {
  const group = new THREE.Group();
  group.name = 'coral-city';
  const textures = loadTextures(renderer);
  const mats = makeMaterials(textures);
  buildShadeMap();
  const overrides = await loadPropOverrides();
  const chunks: Chunk[] = [];
  const addChunked = (c: { group: THREE.Group; chunks: Chunk[] }) => {
    group.add(c.group);
    chunks.push(...c.chunks);
  };

  group.add(buildSkyDome());
  addChunked(buildTerrain(textures));
  addChunked(buildRoad(textures, mats));
  addChunked(buildTunnels(textures, mats));
  addChunked(buildCity(mats, planCity(), overrides));
  addChunked(buildStreetLife(mats));
  group.add(buildSkyline(mats));
  group.add(buildFiller(mats));
  const hazards = buildHazards(mats, overrides);
  group.add(hazards.group);
  group.add(buildJumpRamps(mats));
  group.add(buildRoundabout(mats));
  group.add(buildKelpSlalom(mats, overrides.get('kelp-clump')));
  const whale = buildWhale(mats, overrides.get('whale'));
  group.add(whale.group);
  const coarse = matchMedia('(pointer: coarse)').matches;
  const ads = buildBillboards(renderer, coarse);
  group.add(ads.group);
  // The Reef Record board: redrawn whenever the game says who holds the records (20x, 50x, 100x). The names and laps
  // go up at once; the Explorers follow as their pictures load. Phones draw it at half size.
  let reefAsk = 0;
  const reefWidth = coarse ? 1024 : 2048;
  const stopReef = onReefRecords((records) => {
    const ask = ++reefAsk,
      canvas = document.createElement('canvas');
    drawReefPoster(canvas, records, [], reefWidth);
    ads.setPoster(REEF_POSTER, canvas);
    if (Object.values(records).every((r) => !r)) return;
    void reefPictures(records).then((pics) => {
      if (ask !== reefAsk) return;
      const done = document.createElement('canvas');
      drawReefPoster(done, records, pics, reefWidth);
      ads.setPoster(REEF_POSTER, done);
    });
  });

  const reef = planReef();
  group.add(buildKelp(reef.kelp));
  const rays = buildGodRays();
  group.add(rays.mesh);
  const plankton = buildPlankton();
  group.add(plankton.points);
  const bubbles = buildBubbleColumns(mats, reef.vents);
  group.add(bubbles.mesh);
  const fish = buildFishSchools();
  group.add(fish.group);
  const abyss = buildAbyssGlow(textures);
  group.add(abyss.points);

  // Credited CC-BY soft corals (Kanna-Nakajima): recoloured to the city palette,
  // merged per spatial cell so they distance-cull with the city.
  try {
    const loader = new GLTFLoader();
    const loaded = await Promise.all(
      CORAL_FILES.map((f) => loader.loadAsync(import.meta.env.BASE_URL + 'coral-city/props/' + f)),
    );
    const tints = [0xff6f91, 0xffa65c, 0xb48cff, 0x52e0c8, 0xff8fd0];
    const batch = new CellBatcher(150);
    loaded.forEach((gl, kind) => {
      gl.scene.updateMatrixWorld(true);
      gl.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        geo.computeBoundingBox();
        const h = geo.boundingBox!.max.y || 1;
        const py = geo.getAttribute('position');
        const aH = new Float32Array(py.count);
        for (let i = 0; i < py.count; i++) aH[i] = Math.max(0, py.getY(i)) / h;
        geo.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
        const src = mesh.material as THREE.MeshStandardMaterial;
        const mat = new THREE.MeshPhysicalMaterial({
          map: src.map,
          normalMap: src.normalMap,
          color: tints[kind],
          roughness: 0.45,
          clearcoat: 0.6,
          clearcoatRoughness: 0.3,
          emissive: new THREE.Color(tints[kind]).multiplyScalar(0.12),
          side: src.side,
        });
        underwater(mat, {
          caustics: 0.9,
          key: 'coralglb' + kind,
          vertexHeader: 'attribute float aH;',
          vertexBody: `{ float hh = aH; vec4 wp = modelMatrix * vec4(position,1.0); transformed.x += sin(uTime*1.1 + wp.x*0.3)*0.25*hh*hh; transformed.z += cos(uTime*0.9 + wp.z*0.3)*0.25*hh*hh; }`,
        });
        for (const s of reef.corals.filter((c) => c.kind === kind)) {
          const m4 = new THREE.Matrix4().compose(
            new THREE.Vector3(s.x, s.y - 0.1, s.z),
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw),
            new THREE.Vector3(s.scale, s.scale, s.scale),
          );
          batch.add(geo.clone().applyMatrix4(m4), mat, s.x, s.z);
        }
      });
    });
    addChunked(batch.build('reef-corals', 'near'));
  } catch (e) {
    console.warn('Coral City: coral GLBs unavailable', e);
  }

  const cull = opts.cullDistance ?? 210;
  const clock0 = performance.now();
  return {
    group,
    overrides: [...overrides.keys()],
    applyToScene(scene) {
      scene.background = new THREE.Color(0x0d5f8c);
      scene.fog = null;
      // Deeper grade: cooler, dimmer ambient from above, near-black teal bounce,
      // a warm low-angle key so emissive windows/lanterns read as warm accents.
      group.add(new THREE.HemisphereLight(0x8fe6ff, 0x0c2a46, 1.35));
      const sun = new THREE.DirectionalLight(0xffe2b0, 2.4);
      sun.position.copy(U.sunDir.value).multiplyScalar(100);
      group.add(sun);
      const fill = new THREE.DirectionalLight(0x3f9fff, 0.55);
      fill.position.set(60, 20, -80);
      group.add(fill);
    },
    dispose() {
      stopReef();
      ads.dispose(); // also stops a poster that is still downloading from landing on a freed material
      const seen = new Set<unknown>();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !seen.has(m.geometry)) {
          seen.add(m.geometry);
          m.geometry.dispose();
        }
        const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
        for (const mt of mats) {
          if (seen.has(mt)) continue;
          seen.add(mt);
          for (const v of Object.values(mt as unknown as Record<string, unknown>))
            if (v instanceof THREE.Texture && !seen.has(v)) {
              seen.add(v);
              v.dispose();
            }
          const uni = (mt as THREE.ShaderMaterial).uniforms;
          if (uni)
            for (const u of Object.values(uni))
              if (u.value instanceof THREE.Texture && !seen.has(u.value)) {
                seen.add(u.value);
                u.value.dispose();
              }
          mt.dispose();
        }
      });
      for (const v of Object.values(U)) if (v.value instanceof THREE.Texture) v.value.dispose();
    },
    update(t, camera) {
      U.time.value = (performance.now() - clock0) / 1000;
      const camY = (camera as THREE.PerspectiveCamera).position.y;
      U.fogDensity.value = camY > 60 ? 1 / 900 : 1 / 250;
      hazards.update(t);
      whale.update(t);
      plankton.update(t, camera);
      abyss.update(t, camera);
      const p = (camera as THREE.PerspectiveCamera).position;
      const far = camY > 60 ? 1e9 : cull;
      for (const c of chunks) {
        const d = Math.hypot(c.cx - p.x, c.cz - p.z);
        let vis = d - c.r < far;
        if (c.lod === 'near') vis = vis && d < LOD_SWITCH && camY <= 60;
        else if (c.lod === 'far') vis = vis && (d >= LOD_SWITCH || camY > 60);
        c.obj.visible = vis;
      }
    },
  };
}
export { L };
