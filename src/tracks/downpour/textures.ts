// Downpour Drift: surface detail textures (CC0, ambientCG; credits in docs/downpour/ASSET_CREDITS.md).
//
// Six small WebP files built by scripts/build-downpour-textures.mjs. The shaders use them as detail on top of
// the night palette (albedo * 2 is a modulation round 1), so a missing file only loses the detail: its
// place is taken by a single neutral pixel. Phones get every map at half size (a quarter of the memory).
import * as THREE from 'three';
import { loadImage } from '../shared/assets.ts';

export const DOWNPOUR_TEXTURES = [
  'asphalt-albedo',
  'asphalt-normal',
  'paving-albedo',
  'concrete-albedo',
  'brick-albedo',
  'brick-normal',
] as const;
export type DownpourTextureName = (typeof DOWNPOUR_TEXTURES)[number];
export type DownpourTextures = Record<
  'asphalt' | 'asphaltN' | 'paving' | 'concrete' | 'brick' | 'brickN',
  THREE.Texture
>;

const KEY: Record<DownpourTextureName, keyof DownpourTextures> = {
  'asphalt-albedo': 'asphalt',
  'asphalt-normal': 'asphaltN',
  'paving-albedo': 'paving',
  'concrete-albedo': 'concrete',
  'brick-albedo': 'brick',
  'brick-normal': 'brickN',
};

/** Load whichever textures exist. Never rejects. */
export async function loadDownpourTextures(renderer: THREE.WebGLRenderer, mobile: boolean): Promise<DownpourTextures> {
  // Only the ground is seen at a grazing angle: the wall textures do without anisotropic filtering.
  const maxAniso = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const out = {} as DownpourTextures;
  await Promise.all(
    DOWNPOUR_TEXTURES.map(async (name) => {
      const normal = name.endsWith('-normal');
      const dress = (t: THREE.Texture) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = normal ? THREE.NoColorSpace : THREE.SRGBColorSpace;
        t.needsUpdate = true;
        out[KEY[name]] = t;
      };
      try {
        const img = await loadImage(import.meta.env.BASE_URL + 'downpour/textures/' + name + '.webp');
        let t: THREE.Texture;
        if (mobile && img.width > 256) {
          const el = document.createElement('canvas');
          el.width = img.width >> 1;
          el.height = img.height >> 1;
          el.getContext('2d')!.drawImage(img, 0, 0, el.width, el.height);
          t = new THREE.CanvasTexture(el);
        } else t = new THREE.Texture(img);
        t.anisotropy = name.startsWith('asphalt') || name.startsWith('paving') ? maxAniso : 1;
        dress(t);
      } catch {
        // the stand-in: mid grey (0.5 linear) for detail, "straight up" for normals
        dress(
          new THREE.DataTexture(
            new Uint8Array(normal ? [128, 128, 255, 255] : [188, 188, 188, 255]),
            1,
            1,
            THREE.RGBAFormat,
          ),
        );
      }
    }),
  );
  return out;
}
