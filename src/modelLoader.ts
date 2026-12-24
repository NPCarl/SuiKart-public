/// <reference types="vite/client" />
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { KartSpec } from './karts';
import { addExternalWheels } from './wheelKit';
import { fileKnown } from './tracks/shared/assets.ts';

type ModelEntry =
  | string
  | {
      file: string;
      rotateYDegrees?: number;
      externalWheels?: boolean;
      scaleMultiplier?: number;
      // Only used during a safe authored-asset rollout: new GLB preferred;
      // old file remains playable until replacement is actually installed.
      fallbackFile?: string;
      fallbackRotateYDegrees?: number;
    };
type Manifest = Partial<Record<KartSpec['id'], ModelEntry>>;

let manifestRequest: Promise<Manifest | null> | undefined;

function kartManifest(): Promise<Manifest | null> {
  return (manifestRequest ??= fetch(import.meta.env.BASE_URL + 'models/manifest.json')
    .then(async (response) => {
      if (!response.ok) throw new Error('Kart manifest unavailable');
      const data = await response.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid kart manifest');
      return data as Manifest;
    })
    .catch(() => {
      manifestRequest = undefined;
      return null;
    }));
}

// 90° import rotation and size normalization, so the outlets remain attached
// to the actual pipe artwork after loading and while driving.
const exhaustOutlets: Partial<Record<KartSpec['style'], readonly [number, number, number][]>> = {
  steam: [
    [0.365, 0.165, -0.068],
    [0.365, 0.165, 0.068],
  ],
  shopping: [
    [0.407, 0.17, -0.157],
    [0.407, 0.17, 0.157],
  ],
};
function addExhaustAnchors(visual: THREE.Group, style: KartSpec['style']) {
  const points = exhaustOutlets[style];
  if (!points) return;
  for (let i = 0; i < points.length; i++) {
    const name = i === 0 ? 'boost_exhaust_L' : 'boost_exhaust_R';
    if (visual.getObjectByName(name)) continue;
    const anchor = new THREE.Object3D();
    anchor.name = name;
    anchor.position.set(...points[i]);
    anchor.userData.type = 'kart-exhaust-boost';
    visual.add(anchor);
  }
}
/**
 * Perf: each race wheel is about ten small plain-coloured parts (tyre, rim, hub, bolts...), each its own draw
 * call: about 45 per kart, 260 for a pack of six. A wheel's parts all spin together, so they are baked into one
 * mesh. Colour, glow, roughness and metalness move into per-vertex attributes read by one shared material, so every
 * part keeps exactly its own look. Only plain, untextured, opaque standard materials are merged; anything
 * else leaves the wheel as it is.
 */
type WheelPart = { name: string; start: number; count: number; color: [number, number, number] };
let wheelMaterial: THREE.MeshStandardMaterial | null = null;
function sharedWheelMaterial(like: THREE.MeshStandardMaterial) {
  if (wheelMaterial) return wheelMaterial;
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 1,
    side: like.side,
    envMapIntensity: like.envMapIntensity,
  });
  m.name = 'kart_wheel_merged';
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 rm;\nattribute vec3 em;\nvarying vec2 vRM;\nvarying vec3 vEm;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM=rm;\nvEm=em;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRM;\nvarying vec3 vEm;')
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = vEm;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=roughness*vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=metalness*vRM.y;');
  };
  m.customProgramCacheKey = () => 'kart_wheel_merged';
  return (wheelMaterial = m);
}
function mergeWheelParts(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(),
    rel = new THREE.Matrix4();
  const parts: THREE.Mesh[] = [];
  let ok = true,
    side: THREE.Side | null = null;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mt = m.material as THREE.MeshStandardMaterial;
    if (
      Array.isArray(m.material) ||
      !mt.isMeshStandardMaterial ||
      (mt as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial ||
      mt.transparent ||
      mt.map ||
      mt.normalMap ||
      mt.roughnessMap ||
      mt.metalnessMap ||
      mt.emissiveMap ||
      mt.alphaMap ||
      mt.aoMap ||
      mt.vertexColors ||
      Object.keys(m.geometry.morphAttributes).length ||
      (side !== null && mt.side !== side)
    ) {
      ok = false;
      return;
    }
    side = mt.side;
    for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent)
      if (!p.visible) {
        ok = false;
        return;
      }
    parts.push(m);
  });
  if (!ok || parts.length < 2) return;
  const geos = parts.map((m) => {
    rel.multiplyMatrices(inv, m.matrixWorld);
    const src = m.geometry,
      g = new THREE.BufferGeometry();
    g.setAttribute('position', floatAttr(src.getAttribute('position')));
    g.setAttribute(
      'normal',
      floatAttr(src.getAttribute('normal') ?? (src.computeVertexNormals(), src.getAttribute('normal'))),
    );
    if (src.index) g.setIndex(src.index.clone());
    g.applyMatrix4(rel);
    if (rel.determinant() < 0 && g.index) {
      const a = g.index.array;
      for (let i = 0; i < a.length; i += 3) {
        const t = a[i + 1];
        a[i + 1] = a[i + 2];
        a[i + 2] = t;
      }
    }
    const mt = m.material as THREE.MeshStandardMaterial,
      n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3),
      rm = new Float32Array(n * 2),
      em = new Float32Array(n * 3),
      ei = mt.emissiveIntensity;
    for (let i = 0; i < n; i++) {
      col[i * 3] = mt.color.r;
      col[i * 3 + 1] = mt.color.g;
      col[i * 3 + 2] = mt.color.b;
      rm[i * 2] = mt.roughness;
      rm[i * 2 + 1] = mt.metalness;
      em[i * 3] = mt.emissive.r * ei;
      em[i * 3 + 1] = mt.emissive.g * ei;
      em[i * 3 + 2] = mt.emissive.b * ei;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('rm', new THREE.BufferAttribute(rm, 2));
    g.setAttribute('em', new THREE.BufferAttribute(em, 3));
    return g;
  });
  // mergeGeometries needs all-indexed or all-non-indexed
  const allIdx = geos.every((g) => g.index);
  const list = allIdx ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g));
  // Remember which vertices came from which part, so a part can be recoloured later (rim colour).
  const ranges: WheelPart[] = [];
  let at = 0;
  list.forEach((g, i) => {
    const n = g.getAttribute('position').count,
      c = (parts[i].material as THREE.MeshStandardMaterial).color;
    ranges.push({ name: (parts[i].material as THREE.Material).name, start: at, count: n, color: [c.r, c.g, c.b] });
    at += n;
  });
  const merged = mergeGeometries(list, false);
  for (const g of geos) g.dispose();
  if (!merged) return;
  const out = new THREE.Mesh(merged, sharedWheelMaterial(parts[0].material as THREE.MeshStandardMaterial));
  out.name = 'wheel_parts_merged';
  out.castShadow = out.receiveShadow = false;
  out.userData.wheelParts = ranges;
  for (const m of parts) m.removeFromParent();
  root.add(out);
}

/**
 * Fetches a model file into memory before the loader reads it, and resolves with what to call once it has been read.
 * The game sets this (src/main.ts, src/trackDownloads.ts): a kart is then read from the copy kept on the device, or
 * downloaded with the same retries as a track's files. Without it (the review pages in tools/) the loader downloads
 * the file itself.
 */
let modelSource: ((url: string) => Promise<() => void>) | null = null;
export function setModelSource(source: (url: string) => Promise<() => void>) {
  modelSource = source;
}
/** Load one kart GLB (the model, its far-away copy or its race wheels). */
async function loadModel(loader: GLTFLoader, url: string) {
  const done = modelSource ? await modelSource(url) : null;
  try {
    return await loader.loadAsync(url);
  } finally {
    done?.();
  }
}
/** Every kart GLB goes through this loader: the phone-tier copies are meshopt-compressed (EXT_meshopt_compression). */
function kartLoader(): GLTFLoader {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  return l;
}
/**
 * Which copy of the kart models is shown: `full` is today's full-detail
 * GLB in public/models/, `lite` the phone-tier copy in public/models/lite/ (same geometry, quantized and
 * meshopt-compressed, textures capped; scripts/make-kart-lite.mjs). A kart with no lite file falls back to the full
 * one. A lite file that is there but did not arrive does not (2026-12-02: one dropped request sent a phone the 8 to
 * 12 MB full model in its place); the kart stays unloaded and the game asks again (src/main.ts, loadStarters).
 */
export type KartDetail = 'full' | 'lite';
const INSTALLED = new WeakMap<THREE.Object3D, KartDetail>();
const modelPath = (file: string, detail: KartDetail) =>
  import.meta.env.BASE_URL + 'models/' + (detail === 'lite' ? 'lite/' : '') + file;

export type KartVisualSlot = {
  spec: KartSpec;
  body: THREE.Group;
  wheels: THREE.Object3D[];
};

// Production-quality models are optional and incrementally shipped.
// Missing or failed assets retain our playable procedural fallback.
// Both remote manifest imports and local test uploads use identical transforms.
// Never clear the current working model until a replacement is validated.
function installKartVisual(
  slot: KartVisualSlot,
  visual: THREE.Group,
  degrees: number,
  externalWheels = false,
  scaleMultiplier = 1,
): number {
  if (!visual.children.length) throw new Error('GLB is empty');
  if (!Number.isFinite(scaleMultiplier) || scaleMultiplier < 0.5 || scaleMultiplier > 1.35)
    throw new Error('Invalid kart visual size');
  visual.rotation.y = THREE.MathUtils.degToRad(degrees);
  visual.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(visual);
  if (bounds.isEmpty()) throw new Error('Model has no geometry');
  const size = bounds.getSize(new THREE.Vector3());
  if (size.x < 0.001 || size.y < 0.001 || size.z < 0.001) throw new Error('Invalid model dimensions');
  // Same physical footprint as the rest of the SUI KART roster.
  const scale = Math.min(2.9 / size.x, 3.4 / size.z, 2.9 / size.y) * scaleMultiplier;
  visual.scale.setScalar(scale);
  const center = bounds.getCenter(new THREE.Vector3());
  visual.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
  addExhaustAnchors(visual, slot.spec.style);
  visual.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = false;
      child.receiveShadow = false;
    }
  });
  const importedWheels: THREE.Object3D[] = [];
  for (const name of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']) {
    const wheel = visual.getObjectByName(name);
    if (wheel instanceof THREE.Object3D) {
      // Authored wheels can declare their original radius in glTF node.extras.
      // Convert that radius to game units using the same scale as the body.
      const sourceRadius = wheel.userData.sourceRadius;
      if (typeof sourceRadius === 'number' && sourceRadius > 0.01) wheel.userData.radius = sourceRadius * scale;
      importedWheels.push(wheel);
    }
  }
  slot.body.clear();
  slot.body.add(visual);
  // Wheel positions are measured in normalized game coordinates, not GLB units.
  const kit = externalWheels ? addExternalWheels(slot.body, slot.spec.style) : null;
  slot.wheels.length = 0;
  slot.wheels.push(...(kit ? kit.wheels : importedWheels));
  return slot.wheels.length;
}

export async function loadKartModels(
  slots: readonly KartVisualSlot[],
  onLoaded: (spec: KartSpec) => void,
  detail: KartDetail = 'full',
): Promise<void> {
  const manifest = await kartManifest();
  if (!manifest) return;
  const loader = kartLoader();
  const jobs = slots.map(async (slot) => {
    const entry = manifest[slot.spec.id];
    const file = typeof entry === 'string' ? entry : entry?.file;
    const degrees = typeof entry === 'string' ? 0 : (entry?.rotateYDegrees ?? 0);
    const externalWheels = typeof entry === 'string' ? false : (entry?.externalWheels ?? false);
    // Cardboardillac reads small at standard fit; render its imported art 15% larger.
    const scaleMultiplier =
      typeof entry === 'string'
        ? slot.spec.id === 'paper'
          ? 1.15
          : 1
        : (entry?.scaleMultiplier ?? (slot.spec.id === 'paper' ? 1.15 : 1));
    const fallbackFile = typeof entry === 'string' ? undefined : entry?.fallbackFile;
    const fallbackDegrees = typeof entry === 'string' ? 0 : (entry?.fallbackRotateYDegrees ?? 0);
    const validFile = (f: string) => /^[-\w/]+\.glb$/.test(f);
    if (!Number.isFinite(degrees) || Math.abs(degrees) > 360) return;
    if (!file || !validFile(file)) return;
    const candidates = [
      ...(detail === 'lite' ? [{ file, degrees, detail }] : []),
      { file, degrees, detail: 'full' as KartDetail },
      ...(fallbackFile &&
      validFile(fallbackFile) &&
      Number.isFinite(fallbackDegrees) &&
      Math.abs(fallbackDegrees) <= 360
        ? [{ file: fallbackFile, degrees: fallbackDegrees, detail: 'full' as KartDetail }]
        : []),
    ];
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i],
        url = modelPath(candidate.file, candidate.detail);
      // No phone-tier copy of this kart: straight to the full model, without asking the site for a file it lacks.
      if (candidate.detail === 'lite' && fileKnown(url) === false) continue;
      try {
        const root = await loadModel(loader, url);
        const old = [...slot.body.children];
        const wheelCount = installKartVisual(slot, root.scene, candidate.degrees, externalWheels, scaleMultiplier);
        // A swap between full and lite: free the replaced copy (and its LOD) on the GPU.
        LODS.delete(slot.body);
        for (const o of old) disposeTree(o);
        INSTALLED.set(slot.body, candidate.detail);
        if (wheelCount !== 4)
          console.info(
            'SUI KART: ' + slot.spec.name + ' is a visual-only model with ' + wheelCount + '/4 wheel pivots.',
          );
        if (candidate.file === fallbackFile)
          console.info('SUI KART: using backup model until replacement is uploaded for', slot.spec.id);
        else if (detail === 'lite' && candidate.detail === 'full')
          console.info(
            'SUI KART: no phone-tier copy of',
            slot.spec.id,
            '(run scripts/make-kart-lite.mjs); using the full model',
          );
        onLoaded(slot.spec);
        return;
      } catch (err) {
        // The phone-tier copy exists but did not arrive: a connection problem, not a missing file.
        const dropped = candidate.detail === 'lite' && fileKnown(url) === true;
        if (dropped || i === candidates.length - 1) {
          console.warn('SUI KART: keeping procedural fallback for', slot.spec.id, err);
          return;
        }
      }
    }
  });
  await Promise.all(jobs);
}

/** Free a removed model's geometry, materials and textures (the shared merged-wheel material stays). */
function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mt of Array.isArray(m.material) ? m.material : [m.material]) {
      if (mt === wheelMaterial) continue;
      for (const v of Object.values(mt)) if (v instanceof THREE.Texture) v.dispose();
      mt.dispose();
    }
  });
}

/**
 * Show every kart in `detail` (full or lite), loading the other copy where a kart shows the wrong one, then its
 * LOD and race wheels again. Resolves with the number of karts swapped. Karts not loaded yet are left alone.
 */
let detailRun = 0;
export async function setKartDetail(slots: readonly KartVisualSlot[], detail: KartDetail): Promise<number> {
  const run = ++detailRun;
  const stale = slots.filter((s) => {
    const d = INSTALLED.get(s.body);
    return d !== undefined && d !== detail;
  });
  if (!stale.length) return 0;
  let n = 0;
  await loadKartModels(
    stale,
    () => {
      n++;
    },
    detail,
  );
  if (run !== detailRun) return n; // a newer request supersedes this one; it reloads the LODs itself
  await loadKartLods(stale);
  await loadRaceWheels(stale);
  return n;
}

// ---------------------------------------------------------------- kart LODs
// Low-detail copies (scripts/make-kart-lods.mjs -> public/models/lod/) are
// loaded after the full models and swapped in for karts far from the camera.
// The player's (camera) kart always stays on the full-detail model.
type KartLod = {
  full: THREE.Object3D[];
  fullWheels: THREE.Object3D[];
  low: THREE.Group;
  lowWheels: THREE.Object3D[];
  usingLow: boolean;
};
const LODS = new WeakMap<THREE.Object3D, KartLod>();
/** Plain float copy of an attribute (quantized GLBs store int16/int8 normalized data, which cannot be re-transformed). */
function floatAttr(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return new THREE.BufferAttribute(out, a.itemSize);
}

export async function loadKartLods(slots: readonly KartVisualSlot[]): Promise<number> {
  const manifest = await kartManifest();
  if (!manifest) return 0;
  const loader = kartLoader();
  let count = 0;
  await Promise.all(
    slots.map(async (slot) => {
      const entry = manifest[slot.spec.id];
      if (!entry || typeof entry === 'string' || !/^[-\w]+\.glb$/.test(entry.file)) return;
      if (!slot.body.children.length || LODS.has(slot.body)) return;
      const body = slot.body.children[0];
      try {
        const root = await loadModel(loader, import.meta.env.BASE_URL + 'models/lod/' + entry.file);
        const low = new THREE.Group();
        low.name = 'kart_lod_low';
        const lowWheels: THREE.Object3D[] = [];
        const scaleMultiplier = entry.scaleMultiplier ?? (slot.spec.id === 'paper' ? 1.15 : 1);
        installKartVisual(
          { spec: slot.spec, body: low, wheels: lowWheels },
          root.scene,
          entry.rotateYDegrees ?? 0,
          entry.externalWheels ?? false,
          scaleMultiplier,
        );
        // The full/lite copy was swapped while this LOD loaded: it belongs to the old copy.
        if (slot.body.children[0] !== body || LODS.has(slot.body)) {
          disposeTree(low);
          return;
        }
        low.visible = false;
        for (const w of lowWheels) mergeWheelParts(w); // LOD karts are only ever seen in races
        const lod: KartLod = {
          full: [...slot.body.children],
          fullWheels: [...slot.wheels],
          low,
          lowWheels,
          usingLow: false,
        };
        slot.body.add(low);
        LODS.set(slot.body, lod);
        count++;
      } catch (err) {
        console.info('SUI KART: no LOD for', slot.spec.id, err);
      }
    }),
  );
  return count;
}

/** Choose full or low detail for a kart. Call once per frame per kart. */
export function updateKartLod(slot: KartVisualSlot, useLow: boolean): void {
  const lod = LODS.get(slot.body);
  if (!lod || lod.usingLow === useLow) return;
  lod.usingLow = useLow;
  for (const o of lod.full) o.visible = !useLow;
  lod.low.visible = useLow;
  slot.wheels.length = 0;
  slot.wheels.push(...(useLow ? lod.lowWheels : lod.fullWheels));
}

// ---------------------------------------------------------------- race wheels
// The full models carry high-detail wheels for the kart select showroom and
// icons. In races each wheel switches to a lighter copy
// (scripts/rebuild-kart-wheels.mjs --race -> public/models/race-wheels/).
type WheelDetail = { hd: THREE.Object3D[]; race: THREE.Object3D };
const RACE_WHEELS = new WeakMap<THREE.Object3D, WheelDetail>();
let raceWheelsOn = false;

export async function loadRaceWheels(slots: readonly KartVisualSlot[]): Promise<number> {
  const manifest = await kartManifest();
  if (!manifest) return 0;
  const loader = kartLoader();
  let count = 0;
  await Promise.all(
    slots.map(async (slot) => {
      const entry = manifest[slot.spec.id];
      if (!entry || typeof entry === 'string' || entry.externalWheels || !/^[-\w]+\.glb$/.test(entry.file)) return;
      // Always the full-detail wheels, even if a distant LOD is showing right now.
      const wheels = LODS.get(slot.body)?.fullWheels ?? slot.wheels;
      try {
        const root = await loadModel(loader, import.meta.env.BASE_URL + 'models/race-wheels/' + entry.file);
        for (const wheel of wheels) {
          if (RACE_WHEELS.has(wheel)) continue;
          // One node per wheel (race_wheel_FL ...): left/right differ by a mirrored (negative X) scale.
          const src = root.scene.getObjectByName('race_' + wheel.name);
          if (!src) continue;
          const race = src.clone(true);
          race.name = 'wheel_race_detail';
          race.traverse((o) => {
            o.castShadow = false;
          });
          mergeWheelParts(race);
          // Full models: the wheel's own parts are meshes right under it. Lite copies: under one wheel_XX_parts child
          // (quantizing moved them there so the wheel pivot keeps a clean transform).
          const hd = wheel.children.filter((c) => (c as THREE.Mesh).isMesh || c.name === wheel.name + '_parts');
          if (!hd.length && (wheel as THREE.Mesh).isMesh) continue; // single-mesh wheel: leave as is
          race.visible = raceWheelsOn;
          for (const c of hd) c.visible = !raceWheelsOn;
          wheel.add(race);
          RACE_WHEELS.set(wheel, { hd, race });
        }
        count++;
      } catch (err) {
        console.info('SUI KART: no race wheels for', slot.spec.id, err);
      }
    }),
  );
  return count;
}

/** true = light wheels for racing; false = high-detail wheels for the showroom. */
export function setRaceWheels(slots: readonly KartVisualSlot[], on: boolean): void {
  raceWheelsOn = on;
  for (const slot of slots) {
    for (const wheel of LODS.get(slot.body)?.fullWheels ?? slot.wheels) {
      const d = RACE_WHEELS.get(wheel);
      if (!d) continue;
      d.race.visible = on;
      for (const c of d.hd) c.visible = !on;
    }
  }
}

// ---------------------------------------------------------------- rim colour (profile kart look)
/** Wheel parts that take the player's rim colour: rims, hubcaps and spinning caps (not tyres, bolts or brakes). */
const RIM_PART = /\brim\b|hubcap|outer cap/i;
/**
 * Recolour the rims of one kart (full, LOD and race wheels), or put them back (`hex` null).
 * Plain parts get their own material copy; merged race wheels have their vertex colours rewritten.
 */
export function tintKartRims(slot: KartVisualSlot, hex: number | null): void {
  const want = hex === null ? null : new THREE.Color(hex);
  slot.body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const parts = m.userData.wheelParts as WheelPart[] | undefined;
    if (parts) {
      const col = m.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
      if (!col) return;
      for (const p of parts) {
        if (!RIM_PART.test(p.name)) continue;
        const [r, g, b] = want ? [want.r, want.g, want.b] : p.color;
        for (let i = p.start; i < p.start + p.count; i++) col.setXYZ(i, r, g, b);
      }
      col.needsUpdate = true;
      return;
    }
    const mt = m.material as THREE.MeshStandardMaterial;
    if (Array.isArray(m.material) || !mt.isMeshStandardMaterial || !RIM_PART.test(mt.name)) return;
    // Inside a wheel only: the body's own materials are never touched.
    let inWheel = false;
    for (let p: THREE.Object3D | null = o; p && p !== slot.body; p = p.parent)
      if (/^(wheel_|race_wheel_|wheel_race_detail)/.test(p.name)) {
        inWheel = true;
        break;
      }
    if (!inWheel) return;
    if (!m.userData.rimOwn) {
      m.material = mt.clone();
      m.userData.rimOwn = true;
      m.userData.rimOrig = mt.color.getHex();
    }
    (m.material as THREE.MeshStandardMaterial).color.setHex(want ? want.getHex() : (m.userData.rimOrig as number));
  });
}
