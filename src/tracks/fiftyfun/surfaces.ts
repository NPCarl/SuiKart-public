// Area Fifty-Fun: PBR surfaces (Poly Haven CC0 sets, fetched by scripts/fetch-fiftyfun-textures.mjs).
//
// Most of the track is built from world-space boxes and ribbon strips whose own UVs are not usable
// for a real texture (a 34 m box gets one 0..1 square per face). So surfaces are box-projected:
// as geometry goes into a batch, each triangle gets UVs from its world position on the axis plane
// it faces most, at a per-material tile size. That keeps every texture at true scale everywhere.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const SURFACE_SETS = [
  'sand',
  'rock',
  'stucco',
  'tin',
  'precast',
  'plate',
  'asphalt',
  'hangarFloor',
  'shutter',
] as const;
export type SurfaceSet = (typeof SURFACE_SETS)[number];
export type Surface = { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture };

export function loadSurfaces(renderer: THREE.WebGLRenderer, mobile: boolean): Record<SurfaceSet, Surface> {
  const aniso = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();
  const base = import.meta.env.BASE_URL + 'area-fifty-fun/textures/';
  const tex = (name: string, srgb: boolean) => {
    const t = loader.load(base + name + '.webp');
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const out = {} as Record<SurfaceSet, Surface>;
  for (const s of SURFACE_SETS)
    out[s] = {
      map: tex(s + '-albedo', true),
      normalMap: tex(s + '-normal', false),
      roughnessMap: tex(s + '-roughness', false),
    };
  return out;
}

/** Give a standard material a surface set. `normal` scales the bumps; roughness keeps its value as a multiplier. */
export function dress<T extends THREE.MeshStandardMaterial>(m: T, s: Surface, normal = 1, useAlbedo = true): T {
  if (useAlbedo) m.map = s.map;
  m.normalMap = s.normalMap;
  m.normalScale = new THREE.Vector2(normal, normal);
  m.roughnessMap = s.roughnessMap;
  m.needsUpdate = true;
  return m;
}

/**
 * Box-projected UVs in world space: each triangle is mapped on the axis plane its face normal points
 * along most (top/bottom faces use x/z, walls use their horizontal axis and y), `tile` metres per repeat.
 */
export function boxUV(g: THREE.BufferGeometry, tile: number): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const p = geo.getAttribute('position'),
    n = p.count,
    uv = new Float32Array(n * 2);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    e1 = new THREE.Vector3(),
    e2 = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    a.fromBufferAttribute(p, t);
    b.fromBufferAttribute(p, t + 1);
    c.fromBufferAttribute(p, t + 2);
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    e1.cross(e2);
    const ax = Math.abs(e1.x),
      ay = Math.abs(e1.y),
      az = Math.abs(e1.z);
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? a : k === 1 ? b : c;
      let u0: number, u1: number;
      if (ay >= ax && ay >= az) {
        u0 = v.x;
        u1 = v.z;
      } else if (ax >= az) {
        u0 = v.z * Math.sign(e1.x || 1);
        u1 = v.y;
      } else {
        u0 = -v.x * Math.sign(e1.z || 1);
        u1 = v.y;
      }
      uv[(t + k) * 2] = u0 / tile;
      uv[(t + k) * 2 + 1] = u1 / tile;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/**
 * Collects geometry per material AND per 200 m cell, then merges each (material, cell) into one mesh,
 * so the renderer can frustum-cull what is off screen (one giant merged mesh per material never culls).
 * Materials with a registered tile size get world box-projected UVs.
 *
 * With `bucketOf` (perf: the underground base), triangles are instead split by the road station they sit
 * beside, `bucket` metres of road per mesh, and each mesh records that station range in userData.cullU so
 * the track can skip whatever is out of sight along the road (behind tunnel walls, other corkscrew levels).
 */
const MAP_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'alphaMap',
  'aoMap',
  'lightMap',
  'bumpMap',
  'displacementMap',
  'envMap',
  'specularMap',
] as const;
const DEFAULT_COMPILE = THREE.Material.prototype.onBeforeCompile;
/**
 * Perf: plain-colour opaque materials (no textures, no shader hooks, no polygon offset) that differ only in
 * colour are drawn with one shared vertex-coloured material, so they merge into the same mesh per bucket.
 * Returns the shared key, or null when the material must stay its own draw call.
 */
function plainKey(m: THREE.Material): string | null {
  if (
    m.transparent ||
    m.polygonOffset ||
    m.onBeforeCompile !== DEFAULT_COMPILE ||
    m.alphaTest > 0 ||
    !m.depthWrite ||
    m.blending !== THREE.NormalBlending
  )
    return null;
  const r = m as unknown as Record<string, unknown>;
  for (const k of MAP_KEYS) if (r[k]) return null;
  if ((m as THREE.MeshStandardMaterial).vertexColors) return null;
  if (
    (m as THREE.MeshStandardMaterial).isMeshStandardMaterial &&
    !(m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
  ) {
    const sm = m as THREE.MeshStandardMaterial;
    return [
      'std',
      sm.roughness,
      sm.metalness,
      sm.side,
      sm.emissive.getHex(),
      sm.emissiveIntensity,
      sm.flatShading,
      sm.fog,
      sm.toneMapped,
      sm.envMapIntensity,
    ].join('|');
  }
  if ((m as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const bm = m as THREE.MeshBasicMaterial;
    return ['basic', bm.side, bm.fog, bm.toneMapped].join('|');
  }
  return null;
}
/**
 * Perf pass (2026-11-24): the same for textured opaque materials. Area Fifty-Fun tints one surface set many ways
 * (precast concrete as walls, ceilings, barriers, cut walls and grime; stucco pink and turquoise; light and dark rock),
 * and each tint was its own material and so its own draw call in every 150 m of the base. Materials that differ only
 * in colour now share one material per (surface maps, bumpiness, roughness, ...), with the colour carried as a vertex
 * colour. Vertex colour multiplies the texture exactly like the material colour did, so nothing looks different.
 */
function texturedKey(m: THREE.Material): string | null {
  if (m.transparent || m.onBeforeCompile !== DEFAULT_COMPILE || !m.depthWrite || m.blending !== THREE.NormalBlending)
    return null;
  const r = m as unknown as Record<string, unknown>;
  const maps = MAP_KEYS.map((k) => (r[k] as THREE.Texture | null | undefined)?.uuid ?? '');
  if (maps.every((x) => !x)) return null;
  if ((m as THREE.MeshStandardMaterial).vertexColors) return null;
  const common = [
    maps.join(','),
    m.side,
    m.polygonOffset,
    m.polygonOffsetFactor,
    m.polygonOffsetUnits,
    m.alphaTest,
    m.opacity,
    (m as THREE.MeshBasicMaterial).fog,
    m.toneMapped,
    m.colorWrite,
    m.depthTest,
  ];
  if (
    (m as THREE.MeshStandardMaterial).isMeshStandardMaterial &&
    !(m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
  ) {
    const sm = m as THREE.MeshStandardMaterial;
    return [
      'tstd',
      ...common,
      sm.roughness,
      sm.metalness,
      sm.emissive.getHex(),
      sm.emissiveIntensity,
      sm.flatShading,
      sm.envMapIntensity,
      sm.normalScale.x,
      sm.normalScale.y,
      sm.normalMapType,
      sm.aoMapIntensity,
      sm.lightMapIntensity,
      sm.bumpScale,
      sm.wireframe,
    ].join('|');
  }
  if ((m as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const bm = m as THREE.MeshBasicMaterial;
    return ['tbasic', ...common, bm.wireframe, bm.reflectivity, bm.combine].join('|');
  }
  return null;
}
function sharedFor(shared: Map<string, THREE.Material>, key: string, m: THREE.Material): THREE.Material {
  let s = shared.get(key);
  if (!s) {
    s = m.clone();
    (s as THREE.MeshStandardMaterial).color.setRGB(1, 1, 1);
    (s as THREE.MeshStandardMaterial).vertexColors = true;
    s.name = 'plain-vc:' + key;
    shared.set(key, s);
  }
  return s;
}

export function ribbonWallUV(g: THREE.BufferGeometry, tile: number): THREE.BufferGeometry | null {
  if (g.index) return null;
  const p = g.getAttribute('position');
  if (!p || p.count < 6 || p.count % 6) return null;
  const n = p.count / 6,
    eq = (i: number, j: number) =>
      Math.abs(p.getX(i) - p.getX(j)) < 1e-4 &&
      Math.abs(p.getY(i) - p.getY(j)) < 1e-4 &&
      Math.abs(p.getZ(i) - p.getZ(j)) < 1e-4;
  const col = (i: number, j: number) =>
    Math.abs(p.getX(i) - p.getX(j)) < 1e-4 && Math.abs(p.getZ(i) - p.getZ(j)) < 1e-4;
  for (let k = 0; k < n; k++) {
    const o = k * 6;
    if (!(eq(o, o + 3) && eq(o + 2, o + 4) && col(o, o + 5) && col(o + 1, o + 2))) return null;
  }
  const uv = new Float32Array(p.count * 2);
  let U = 0;
  for (let k = 0; k < n; k++) {
    const o = k * 6,
      len = Math.hypot(p.getX(o + 1) - p.getX(o), p.getZ(o + 1) - p.getZ(o));
    for (let j = 0; j < 6; j++) {
      const i = o + j,
        far = j === 1 || j === 2 || j === 4;
      uv[i * 2] = (far ? U + len : U) / tile;
      uv[i * 2 + 1] = p.getY(i) / tile;
    }
    U += len;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

export class SurfaceBatch {
  private lists = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  private ids = new Map<THREE.Material, number>();
  private shared = new Map<string, THREE.Material>();
  constructor(
    private readonly tiles: Map<THREE.Material, number>,
    private readonly cell = 200,
    private readonly bucketOf?: (x: number, y: number, z: number) => number,
    private readonly bucket = 60,
    /** Also share textured materials that differ only in colour (see texturedKey). */
    private readonly shareTextured = false,
  ) {}
  add(mat: THREE.Material, g: THREE.BufferGeometry) {
    const t = this.tiles.get(mat);
    let geo = t ? (ribbonWallUV(g, t) ?? boxUV(g, t)) : g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(geo.attributes))
      if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
    if (!geo.getAttribute('uv'))
      geo.setAttribute(
        'uv',
        new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2),
      );
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    // plain colours share one vertex-coloured material (skip materials with a box-projected surface)
    const pk = (t ? null : plainKey(mat)) ?? (this.shareTextured ? texturedKey(mat) : null);
    if (pk) {
      const c = (mat as THREE.MeshStandardMaterial).color,
        n = geo.getAttribute('position').count,
        col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      mat = sharedFor(this.shared, pk, mat);
    }
    let id = this.ids.get(mat);
    if (id === undefined) this.ids.set(mat, (id = this.ids.size));
    let key = String(id);
    if (!this.bucketOf) {
      geo.computeBoundingBox();
      const c = geo.boundingBox!.getCenter(new THREE.Vector3());
      key += ':' + Math.floor(c.x / this.cell) + ':' + Math.floor(c.z / this.cell);
    }
    let l = this.lists.get(key);
    if (!l) this.lists.set(key, (l = { mat, geos: [] }));
    l.geos.push(geo);
  }
  build(group: THREE.Group) {
    for (const { mat, geos } of this.lists.values()) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const parts = this.bucketOf ? this.split(merged) : [{ geo: merged, u0: NaN, u1: NaN }];
      for (const { geo, u0, u1 } of parts) {
        geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        if (mat.transparent) mesh.renderOrder = 2;
        if (this.bucketOf) mesh.userData.cullU = [u0, u1];
        group.add(mesh);
      }
    }
  }
  /** Split a non-indexed geometry into road-station buckets by triangle centroid. */
  private split(g: THREE.BufferGeometry) {
    const p = g.getAttribute('position'),
      n = p.count / 3,
      which = new Int32Array(n),
      count = new Map<number, number>();
    const range = new Map<number, [number, number]>();
    for (let t = 0; t < n; t++) {
      const i = t * 3;
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3,
        y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3,
        z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
      const u = this.bucketOf!(x, y, z),
        b = Math.floor(u / this.bucket);
      which[t] = b;
      count.set(b, (count.get(b) ?? 0) + 1);
      const r = range.get(b);
      if (!r) range.set(b, [u, u]);
      else {
        if (u < r[0]) r[0] = u;
        if (u > r[1]) r[1] = u;
      }
    }
    const out: { geo: THREE.BufferGeometry; u0: number; u1: number }[] = [];
    const names = Object.keys(g.attributes);
    for (const [b, c] of count) {
      const geo = new THREE.BufferGeometry();
      for (const name of names) {
        const a = g.getAttribute(name),
          sz = a.itemSize,
          arr = new Float32Array(c * 3 * sz);
        let o = 0;
        for (let t = 0; t < n; t++)
          if (which[t] === b) {
            const src = a.array as Float32Array;
            arr.set(src.subarray(t * 3 * sz, (t + 1) * 3 * sz), o);
            o += 3 * sz;
          }
        geo.setAttribute(name, new THREE.BufferAttribute(arr, sz));
      }
      const r = range.get(b)!;
      out.push({ geo, u0: r[0], u1: r[1] });
    }
    g.dispose();
    return out;
  }
}

/** Vertical soft-shadow gradient (dark at v=0, clear at v=1) for contact shadows at wall bases. */
export function aoTexture(across = false): THREE.Texture {
  // vertical (dark at v=0) for walls; `across` = horizontal (dark at u=0) for floor strips
  const el = document.createElement('canvas');
  el.width = across ? 128 : 4;
  el.height = across ? 4 : 128;
  const c = el.getContext('2d')!;
  const gr = across ? c.createLinearGradient(0, 0, 128, 0) : c.createLinearGradient(0, 128, 0, 0);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gr;
  c.fillRect(0, 0, el.width, el.height);
  const t = new THREE.CanvasTexture(el);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
export function aoMaterial(strength: number, across = false) {
  return new THREE.MeshBasicMaterial({
    color: 0x000000,
    alphaMap: aoTexture(across),
    transparent: true,
    opacity: strength,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });
}

/**
 * Perf pass (2026-11-24): a moving thing built from many small parts (a door leaf with its kick plate and rivets, the
 * security tug, a rolling drum) cost one draw call per part, every frame it was in view. This merges every mesh under
 * `root` into one mesh per material, in `root`'s own space, so the whole thing still moves with `root`. Only for
 * parts that never move or change on their own: anything the track animates separately (a blinking beacon) goes in
 * `keep`. The parts keep their own geometry, UVs and materials, so they look exactly the same.
 */
export function bakeRigid(root: THREE.Object3D, keep: ReadonlySet<THREE.Object3D> = new Set()): void {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(),
    rel = new THREE.Matrix4();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>(),
    parts: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (o === root || !m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh)
      return;
    if (keep.has(o) || Array.isArray(m.material) || o.children.length || !o.visible) return;
    for (let p = o.parent; p && p !== root; p = p.parent) if (keep.has(p)) return;
    let g = m.geometry.clone().applyMatrix4(rel.multiplyMatrices(inv, m.matrixWorld));
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes))
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv'))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    const l = byMat.get(m.material);
    if (l) l.push(g);
    else byMat.set(m.material, [g]);
    parts.push(m);
  });
  if (parts.length < 2) return;
  for (const m of parts) m.parent!.remove(m);
  for (const [mat, geos] of byMat) {
    const g = mergeGeometries(geos, false);
    for (const x of geos) x.dispose();
    if (!g) continue;
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    if (mat.transparent) mesh.renderOrder = 2;
    root.add(mesh);
  }
}
