// Sno-Fi Summit: its own CC0 PBR sets (ambientCG; credits in docs/alpine/ASSET_CREDITS.md), in the same
// albedo / normal / roughness layout as Area Fifty-Fun's, so dress() and SurfaceBatch work on them unchanged.
import * as THREE from 'three';
import type { Surface } from '../fiftyfun/surfaces.ts';

export const ALPINE_SETS = ['snow', 'snowPacked', 'ice', 'rock', 'planks', 'planksDark'] as const;
export type AlpineSet = (typeof ALPINE_SETS)[number];

export function loadAlpineSurfaces(renderer: THREE.WebGLRenderer, mobile: boolean): Record<AlpineSet, Surface> {
  const aniso = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();
  const base = import.meta.env.BASE_URL + 'alpine/textures/';
  const tex = (name: string, srgb: boolean) => {
    const t = loader.load(base + name + '.webp');
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const out = {} as Record<AlpineSet, Surface>;
  for (const s of ALPINE_SETS)
    out[s] = {
      map: tex(s + '-albedo', true),
      normalMap: tex(s + '-normal', false),
      roughnessMap: tex(s + '-roughness', false),
    };
  return out;
}
