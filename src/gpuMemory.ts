import * as THREE from 'three';
/** Every image texture's source under `root` (data, compressed and render-target textures left out), with its textures. */
function imageSources(root: THREE.Object3D): Map<THREE.Source, THREE.Texture[]> {
  const sources = new Map<THREE.Source, THREE.Texture[]>();
  const add = (v: unknown) => {
    const t = v as THREE.Texture;
    if (
      !t ||
      !t.isTexture ||
      (t as THREE.DataTexture).isDataTexture ||
      (t as THREE.CompressedTexture).isCompressedTexture ||
      (t as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture
    )
      return;
    const list = sources.get(t.source);
    if (list) list.push(t);
    else sources.set(t.source, [t]);
  };
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      for (const v of Object.values(m)) add(v);
      const u = (m as THREE.ShaderMaterial).uniforms;
      if (u) for (const x of Object.values(u)) add(x?.value);
    }
  });
  return sources;
}

/**
 * Wait until every image texture under `root` has its picture (perf pass 2026-11-24). Tracks load their surface sets
 * with TextureLoader.load(), which returns at once and fills the image in later. Measured on Area Fifty-Fun: its 27
 * surface maps were still empty when setTrack() ran capTextures() and warmScene(), so on phones they skipped the size
 * cap (27 maps at 1024 px instead of 512 on Low, about 108 MB of GPU memory) and on every device they were uploaded
 * to the GPU during the race instead of on the loading screen. A picture that never arrives (a failed load) stops the
 * wait after `timeoutMs`; the texture then behaves as before.
 */
export async function texturesLoaded(root: THREE.Object3D, timeoutMs = 15000): Promise<void> {
  const pending = [...imageSources(root).keys()].filter((s) => s.data == null);
  const t0 = performance.now();
  while (pending.some((s) => s.data == null) && performance.now() - t0 < timeoutMs)
    await new Promise((r) => setTimeout(r, 16));
}

/**
 * Phones and tablets: shrink a track's large textures before they reach the GPU
 * rate"). Every image texture in `root` bigger than `cap` px on its longer side is resized (halved until it fits)
 * with createImageBitmap, which keeps the pixels exactly as stored (no premultiplying, no colour conversion), so
 * normal and roughness maps stay correct. Where the browser cannot resize (createImageBitmap without resize options,
 * or a failure), the texture is left as it is. Returns the bytes saved (RGBA8 with mipmaps), for the perf report.
 */
export async function capTextures(root: THREE.Object3D, cap: number): Promise<number> {
  const sources = imageSources(root);
  let saved = 0;
  await Promise.all(
    [...sources].map(async ([source, textures]) => {
      const img = source.data as ImageBitmap | HTMLImageElement | HTMLCanvasElement | undefined;
      if (!img || typeof img.width !== 'number') return;
      const w = img.width,
        h = img.height,
        big = Math.max(w, h);
      if (
        big <= cap ||
        !(img instanceof ImageBitmap || img instanceof HTMLImageElement || img instanceof HTMLCanvasElement)
      )
        return;
      let f = 1;
      while (big * f > cap) f /= 2;
      const rw = Math.max(1, Math.round(w * f)),
        rh = Math.max(1, Math.round(h * f));
      // An ImageBitmap ignores WebGL's UNPACK_FLIP_Y, so an <img>/<canvas> texture that relied on flipY gets its bitmap
      // flipped here instead (and flipY turned off). Textures sharing one image must agree on flipY.
      const flip = !(img instanceof ImageBitmap) && textures[0].flipY;
      if (textures.some((t) => t.flipY !== textures[0].flipY)) return;
      try {
        const small = await createImageBitmap(img, {
          resizeWidth: rw,
          resizeHeight: rh,
          resizeQuality: 'high',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
          imageOrientation: flip ? 'flipY' : 'from-image',
        } as ImageBitmapOptions);
        if (small.width !== rw || small.height !== rh) {
          small.close();
          return;
        } // resize options ignored: keep the original
        source.data = small;
        source.needsUpdate = true;
        if (flip) for (const t of textures) t.flipY = false;
        if (img instanceof ImageBitmap) img.close();
        saved += ((w * h - rw * rh) * 4 * 4) / 3;
      } catch {
        /* keep the original */
      }
    }),
  );
  return saved;
}

export function compileSafely(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Object3D,
  camera: THREE.Camera,
  maxMs = 10000,
): Promise<void> {
  const pending = renderer.compile(scene, camera);
  const props = renderer.properties as unknown as {
    get(m: THREE.Material): { currentProgram?: { isReady(): boolean } };
  };
  const gl = renderer.getContext(),
    t0 = performance.now();
  return new Promise<void>((resolve) => {
    const check = () => {
      try {
        for (const m of pending) {
          let done = true;
          try {
            const p = props.get(m).currentProgram;
            done = !p || p.isReady();
          } catch {
            /* gone: done */
          }
          if (done) pending.delete(m);
        }
        if (pending.size && !gl.isContextLost() && performance.now() - t0 < maxMs) {
          setTimeout(check, 10);
          return;
        }
      } catch {
        /* never leave the wait hanging */
      }
      resolve();
    };
    setTimeout(check, 0);
  });
}

/**
 * Free everything a removed track world holds on the GPU: every geometry, material and texture under `root` (shared
 * ones once). A track's own dispose() runs first; this catches what it misses (2026-11-22: leaving Sno-Fi Summit left
 * about 27 textures on the GPU per visit). Safe on objects that are built again later: three uploads a disposed
 * geometry or texture again the next time it is drawn.
 */
export function freeGpu(root: THREE.Object3D): void {
  const seen = new Set<unknown>();
  const tex = (v: unknown) => {
    if (v instanceof THREE.Texture && !seen.has(v)) {
      seen.add(v);
      v.dispose();
    }
  };
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !seen.has(m.geometry)) {
      seen.add(m.geometry);
      m.geometry.dispose();
    }
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    for (const mt of Array.isArray(mat) ? mat : [mat]) {
      if (seen.has(mt)) continue;
      seen.add(mt);
      for (const v of Object.values(mt)) tex(v);
      const u = (mt as THREE.ShaderMaterial).uniforms;
      if (u) for (const x of Object.values(u)) tex(x?.value);
      mt.dispose();
    }
  });
}
