import * as THREE from 'three';

/**
 * Shared look-dev for Coral City.
 *
 * Every lit material goes through `underwater()`, which injects:
 *  - world-position varying (instancing / batching aware)
 *  - animated caustics (two scrolling samples of one procedural tile, min-blended)
 *  - a top-down occlusion map for tunnels/arches (kills caustics, darkens floor)
 *  - gradient water fog that matches the sky dome exactly (same GLSL function)
 * Fog is computed in linear space before tone mapping, so the dome
 * (which runs the same tone-mapping chunk) blends seamlessly.
 */

export const U = {
  time: { value: 0 },
  causticTex: { value: null as THREE.Texture | null },
  shadeMap: { value: null as THREE.Texture | null },
  /** xz origin and size of the shade map, metres */
  shadeRect: { value: new THREE.Vector4(-600, -260, 1100, 1000) },
  fogDensity: { value: 1 / 260 },
  fogTop: { value: new THREE.Color(0x2fa6c4) },
  fogHorizon: { value: new THREE.Color(0x0d5f8c) },
  fogDeep: { value: new THREE.Color(0x031a3a) },
  sunDir: { value: new THREE.Vector3(-0.35, 0.86, 0.36).normalize() },
  causticColor: { value: new THREE.Color(0x9feeff) },
};

export const FOG_GLSL = /* glsl */ `
uniform float uFogDensity;
uniform vec3 uFogTop;
uniform vec3 uFogHorizon;
uniform vec3 uFogDeep;
uniform vec3 uSunDir;
vec3 ccWaterColor(vec3 dir, float worldY){
  float up = dir.y;
  vec3 c = mix(uFogHorizon, uFogTop, smoothstep(-0.05, 0.75, up));
  c = mix(c, uFogDeep, smoothstep(0.02, -0.55, up));
  // sun scatter glow toward the light
  float sun = max(dot(dir, uSunDir), 0.0);
  c += vec3(0.55, 0.85, 0.80) * pow(sun, 7.0) * 0.32 + vec3(0.9, 1.0, 0.9) * pow(sun, 60.0) * 0.5;
  // deeper viewpoints see darker water
  c *= mix(0.55, 1.0, smoothstep(-55.0, 5.0, worldY));
  return c;
}
vec3 ccApplyFog(vec3 col, vec3 worldPos){
  vec3 v = worldPos - cameraPosition;
  float d = length(v);
  vec3 dir = v / max(d, 1e-3);
  float f = 1.0 - exp(-pow(d * uFogDensity, 1.35));
  // a little extra murk near the abyss floor
  f = max(f, smoothstep(-8.0, -48.0, worldPos.y) * 0.35 * smoothstep(20.0, 140.0, d));
  // absorption: reds die first with distance, giving the teal-to-deep-blue falloff
  vec3 absorb = exp(-d * vec3(0.0065, 0.0022, 0.0012));
  col *= mix(vec3(1.0), absorb, 0.85);
  return mix(col, ccWaterColor(dir, cameraPosition.y), clamp(f, 0.0, 1.0));
}
`;

const CAUSTIC_GLSL = /* glsl */ `
uniform sampler2D uCausticTex;
uniform sampler2D uShadeMap;
uniform vec4 uShadeRect;
uniform float uTime;
uniform vec3 uCausticColor;
float ccCaustic(vec2 p){
  vec2 a = p * 0.085 + vec2(uTime * 0.021, uTime * 0.013);
  vec2 b = p * 0.071 * mat2(0.8, -0.6, 0.6, 0.8) - vec2(uTime * 0.017, -uTime * 0.019);
  float c1 = texture2D(uCausticTex, a).r;
  float c2 = texture2D(uCausticTex, b).r;
  float c = min(c1, c2);
  return c * c * 2.6;
}
vec2 ccShade(vec3 wp){
  vec2 uv = (wp.xz - uShadeRect.xy) / uShadeRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec2(0.0);
  vec4 s = texture2D(uShadeMap, uv);
  float top = s.g * 100.0 - 50.0;
  float occ = s.r * smoothstep(top + 0.5, top - 0.5, wp.y);
  return vec2(occ, s.b);
}
`;

export type UnderwaterOptions = {
  caustics?: number;
  /** extra uniforms for custom hooks */
  uniforms?: Record<string, THREE.IUniform>;
  /** GLSL declared at top of the vertex shader */
  vertexHeader?: string;
  /** GLSL run after `transformed` is computed (object space), before projection */
  vertexBody?: string;
  fragmentHeader?: string;
  /** GLSL that may modify `diffuseColor` / `totalEmissiveRadiance` after map sampling */
  fragmentColor?: string;
  /** GLSL that may modify `outgoingLight` before caustics/fog */
  fragmentLight?: string;
  /** unique cache key for this program variant */
  key?: string;
  /** disable occlusion map */
  noShade?: boolean;
  fog?: boolean;
};

export function underwater<T extends THREE.Material>(mat: T, o: UnderwaterOptions = {}): T {
  const caus = o.caustics ?? 1;
  const fog = o.fog ?? true;
  (mat as unknown as { fog: boolean }).fog = false;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: U.time,
      uCausticTex: U.causticTex,
      uShadeMap: U.shadeMap,
      uShadeRect: U.shadeRect,
      uFogDensity: U.fogDensity,
      uFogTop: U.fogTop,
      uFogHorizon: U.fogHorizon,
      uFogDeep: U.fogDeep,
      uSunDir: U.sunDir,
      uCausticColor: U.causticColor,
      uCausticAmt: { value: caus },
      ...(o.uniforms ?? {}),
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCW;
uniform float uTime;
${o.vertexHeader ?? ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `
${o.vertexBody ?? ''}
#include <project_vertex>
{
  vec4 cw = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    cw = batchingMatrix * cw;
  #endif
  #ifdef USE_INSTANCING
    cw = instanceMatrix * cw;
  #endif
  vCW = (modelMatrix * cw).xyz;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCW;
uniform float uCausticAmt;
${FOG_GLSL}
${CAUSTIC_GLSL}
${o.fragmentHeader ?? ''}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
${o.fragmentColor ?? ''}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `
{
  ${(mat as unknown as { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial ? 'vec3 wN = normalize(cross(dFdx(vCW), dFdy(vCW)));' : 'vec3 wN = inverseTransformDirection(normal, viewMatrix);'}
  ${o.noShade ? 'vec2 shade = vec2(0.0);' : 'vec2 shade = ccShade(vCW);'}
  float up = smoothstep(-0.2, 0.9, wN.y);
  ${o.fragmentLight ?? ''}
  if (uCausticAmt > 0.0) {
    float c = ccCaustic(vCW.xz + wN.xz * 2.0 + vec2(vCW.y * 0.35));
    float depthFade = smoothstep(-60.0, 0.0, vCW.y) * 0.75 + 0.25;
    float distFade = 1.0 - smoothstep(60.0, 220.0, length(vCW - cameraPosition));
    outgoingLight += diffuseColor.rgb * uCausticColor * c * uCausticAmt * (0.12 + 0.88 * up) * depthFade * distFade * (1.0 - shade.x);
  }
  outgoingLight *= 1.0 - shade.x * 0.6 * up;
  ${fog ? 'outgoingLight = ccApplyFog(outgoingLight, vCW);' : ''}
}
#include <opaque_fragment>`,
      );
  };
  const base = (o.key ?? '') + '|c' + (caus > 0 ? 1 : 0) + (o.noShade ? 'n' : '') + (fog ? 'f' : '');
  mat.customProgramCacheKey = () =>
    base +
    '|' +
    (o.vertexBody ?? '').length +
    '|' +
    (o.fragmentColor ?? '').length +
    '|' +
    (o.fragmentLight ?? '').length;
  return mat;
}

/** Vertex-shader sway for kelp, anemones and soft coral (height-weighted). */
export const SWAY_VERTEX = /* glsl */ `
{
  vec4 swW = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    swW = batchingMatrix * swW;
  #endif
  #ifdef USE_INSTANCING
    swW = instanceMatrix * swW;
  #endif
  swW = modelMatrix * swW;
  float h = max(position.y, 0.0) * uSwayScale;
  float w = h * h;
  float ph = swW.x * 0.05 + swW.z * 0.07;
  vec3 sway = vec3(sin(uTime * 0.9 + ph) + 0.4 * sin(uTime * 2.1 + ph * 3.0), 0.0, cos(uTime * 0.7 + ph * 1.3)) * uSwayAmt * w;
  transformed += sway;
}`;

// ---------------------------------------------------------------------------
// Procedural textures (original, generated at load)
// ---------------------------------------------------------------------------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
}
function hash2(x: number, y: number, seed = 0) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable Worley-edge caustic pattern. */
export function makeCausticTexture(size = 256): THREE.Texture {
  const cells = 7;
  const pts: Array<[number, number]> = [];
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++)
      pts.push([(i + 0.15 + 0.7 * hash2(i, j, 3)) / cells, (j + 0.15 + 0.7 * hash2(i, j, 9)) / cells]);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      let f1 = 9,
        f2 = 9;
      const ci = Math.floor(u * cells),
        cj = Math.floor(v * cells);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = (ci + di + cells) % cells,
            jj = (cj + dj + cells) % cells;
          const p = pts[jj * cells + ii];
          const px = p[0] + Math.floor((ci + di) / cells) * 0 + (ci + di < 0 ? -1 : ci + di >= cells ? 1 : 0);
          const py = p[1] + (cj + dj < 0 ? -1 : cj + dj >= cells ? 1 : 0);
          const d = Math.hypot(u - px, v - py);
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) f2 = d;
        }
      const e = (f2 - f1) * cells; // 0 at edges
      const val = Math.pow(Math.max(0, 1 - e * 2.4), 3);
      const k = (y * size + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = Math.round(255 * val);
      data[k + 3] = 255;
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Height-field → normal map (RGB). */
function heightToNormal(h: Float32Array, w: number, hh: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * hh * 4);
  for (let y = 0; y < hh; y++)
    for (let x = 0; x < w; x++) {
      const l = h[y * w + ((x - 1 + w) % w)],
        r = h[y * w + ((x + 1) % w)];
      const u = h[((y - 1 + hh) % hh) * w + x],
        d = h[((y + 1) % hh) * w + x];
      let nx = (l - r) * strength,
        ny = (u - d) * strength,
        nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const k = (y * w + x) * 4;
      out[k] = (nx * 0.5 + 0.5) * 255;
      out[k + 1] = (ny * 0.5 + 0.5) * 255;
      out[k + 2] = (nz * 0.5 + 0.5) * 255;
      out[k + 3] = 255;
    }
  return out;
}

function toTex(data: Uint8ClampedArray, w: number, h: number, srgb: boolean, aniso: number): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array(data.buffer), w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * Stylised road paving: staggered pale-aqua flagstones with rounded edges,
 * soft colour variation and inset grout. Tile = 4 m × 4 m of road.
 */
export function makePavingTextures(aniso: number, size = 512) {
  // One texture tile = 4 m × 4 m of road: 8 courses of 0.5 m, staggered,
  // ~0.7-1.1 m stones of three stone types, deep teal grout, a pearl-and-
  // lapis mosaic rosette in one corner cell, worn/darkened tyre zones.
  const w = size,
    h = size;
  const height = new Float32Array(w * h);
  const albedo = new Uint8ClampedArray(w * h * 4);
  const rows = 8;
  const stones = [
    [128, 150, 156],
    [146, 160, 152],
    [112, 136, 150],
    [160, 150, 138],
    [124, 146, 140],
  ];
  for (let y = 0; y < h; y++) {
    const v = (y / h) * rows;
    const row = Math.floor(v);
    const fy = v - row;
    // per-row irregular stone lengths (4 or 5 stones per row)
    const cols = 4 + (row % 3 === 1 ? 1 : 0);
    for (let x = 0; x < w; x++) {
      const off = hash2(row, 3, 21) * 0.9;
      const uu = ((x / w) * cols + off) % cols;
      const col = Math.floor(uu);
      const fx = uu - col;
      const ex = Math.min(fx, 1 - fx) * (w / cols),
        ey = Math.min(fy, 1 - fy) * (h / rows);
      const e = Math.min(ex, ey);
      const grout = 2.2,
        round = 5.0;
      const bevel = Math.min(1, Math.max(0, (e - grout) / round));
      const dome = Math.sqrt(bevel) * (1 - bevel * 0.12);
      const id = col + row * 17;
      const n1 = hash2(id, row, 1);
      const grain = (hash2(x >> 2, y >> 2, 7) - 0.5) * 0.08 + (hash2(x, y, 5) - 0.5) * 0.05;
      height[y * w + x] = e < grout ? 0 : dome * 0.9 + grain;
      let r: number, g: number, b: number;
      // mosaic rosette inlay (centre of the tile)
      const mx = x / w - 0.5,
        my = y / h - 0.5,
        md = Math.hypot(mx, my);
      if (md < 0.06 && hash2(0, 0, 1) >= 0) {
        const ang = Math.atan2(my, mx);
        const petal = Math.abs(Math.cos(ang * 4)) * 0.03 + 0.015;
        const cell = hash2(Math.floor(x / 5), Math.floor(y / 5), 13);
        const groutM = x % 5 === 0 || y % 5 === 0;
        if (md < 0.012) {
          r = 236;
          g = 214;
          b = 168;
        } else if (md < petal + 0.03) {
          r = 240 - cell * 20;
          g = 226 - cell * 18;
          b = 232;
        } else if (md > 0.05) {
          r = 214;
          g = 168;
          b = 92;
        } else {
          r = 38 + cell * 30;
          g = 92 + cell * 30;
          b = 150 + cell * 40;
        }
        if (groutM) {
          r *= 0.7;
          g *= 0.7;
          b *= 0.72;
        }
        height[y * w + x] = groutM ? 0.6 : 0.85;
      } else if (e < grout) {
        r = 22;
        g = 52;
        b = 64;
      } else {
        const base = stones[Math.floor(n1 * stones.length)];
        const wear = 0.9 + 0.1 * hash2(id, 9, 2);
        const shade = (0.88 + 0.12 * dome + grain * 1.8 + (hash2(col, row, 11) - 0.5) * 0.1) * wear;
        const edgeDark = 0.72 + 0.28 * bevel;
        // occasional pearl-shell inlay stones
        const pearl = hash2(id, 4, 33) < 0.06;
        const bb = pearl ? [196, 190, 204] : base;
        r = bb[0] * shade * edgeDark;
        g = bb[1] * shade * edgeDark;
        b = bb[2] * shade * edgeDark;
        // chipped corners / stains
        const stain = hash2(x >> 4, y >> 4, 17);
        if (stain > 0.86) {
          r *= 0.86;
          g *= 0.9;
          b *= 0.92;
        }
      }
      const k = (y * w + x) * 4;
      albedo[k] = r;
      albedo[k + 1] = g;
      albedo[k + 2] = b;
      albedo[k + 3] = 255;
    }
  }
  const normal = heightToNormal(height, w, h, 2.6);
  return { map: toTex(albedo, w, h, true, aniso), normalMap: toTex(normal, w, h, false, aniso) };
}

/** Two-tone curb stripe (along V) with a rounded highlight across U. */
export function makeStripeTexture(a: string, b: string): THREE.Texture {
  const [c, ctx] = canvas(32, 64);
  ctx.fillStyle = a;
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = b;
  ctx.fillRect(0, 32, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Facade tile: coral-stone courses with one arched window.
 * Returns albedo (stone neutral-light so instance colour tints it) and emissive (window only).
 * Tile covers 4 m wide × 5 m tall.
 */
export function makeFacadeTextures(aniso: number) {
  const W = 256,
    H = 320;
  const [c, ctx] = canvas(W, H);
  const [e, ex] = canvas(W, H);
  // stone courses
  ctx.fillStyle = '#efe6dc';
  ctx.fillRect(0, 0, W, H);
  for (let row = 0; row < 10; row++) {
    const y = row * 32;
    const off = row % 2 ? 40 : 0;
    for (let x = -80; x < W + 80; x += 80) {
      const v = hash2(x + off, row, 4);
      const l = 86 + v * 9;
      ctx.fillStyle = `hsl(28, 30%, ${l}%)`;
      ctx.beginPath();
      ctx.roundRect(x + off + 2, y + 2, 76, 28, 6);
      ctx.fill();
    }
  }
  // pilaster edges
  const pil = ctx.createLinearGradient(0, 0, W, 0);
  pil.addColorStop(0, 'rgba(255,255,255,.55)');
  pil.addColorStop(0.08, 'rgba(255,255,255,0)');
  pil.addColorStop(0.92, 'rgba(0,0,0,0)');
  pil.addColorStop(1, 'rgba(60,30,30,.25)');
  ctx.fillStyle = pil;
  ctx.fillRect(0, 0, W, H);
  // arched window
  const wx = W * 0.27,
    ww = W * 0.46,
    wy = H * 0.22,
    wh = H * 0.56;
  const arch = (g: CanvasRenderingContext2D, inset: number) => {
    g.beginPath();
    g.moveTo(wx + inset, wy + wh - inset);
    g.lineTo(wx + inset, wy + ww / 2);
    g.arc(wx + ww / 2, wy + ww / 2, ww / 2 - inset, Math.PI, 0);
    g.lineTo(wx + ww - inset, wy + wh - inset);
    g.closePath();
  };
  ctx.fillStyle = '#c99a5a';
  arch(ctx, -10);
  ctx.fill(); // brass frame
  ctx.fillStyle = '#7b5733';
  arch(ctx, -4);
  ctx.fill();
  const glass = ctx.createLinearGradient(0, wy, 0, wy + wh);
  glass.addColorStop(0, '#1d3c58');
  glass.addColorStop(1, '#0e2236');
  ctx.fillStyle = glass;
  arch(ctx, 0);
  ctx.fill();
  // mullions
  ctx.strokeStyle = '#c99a5a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(wx + ww / 2, wy + 6);
  ctx.lineTo(wx + ww / 2, wy + wh);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(wx, wy + wh * 0.55);
  ctx.lineTo(wx + ww, wy + wh * 0.55);
  ctx.stroke();
  // sill
  ctx.fillStyle = '#fff5e4';
  ctx.fillRect(wx - 16, wy + wh, ww + 32, 12);
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  ctx.fillRect(wx - 12, wy + wh + 12, ww + 24, 6);
  // keystone
  ctx.fillStyle = '#fff3df';
  ctx.beginPath();
  ctx.moveTo(wx + ww / 2 - 12, wy - 12);
  ctx.lineTo(wx + ww / 2 + 12, wy - 12);
  ctx.lineTo(wx + ww / 2 + 8, wy + 8);
  ctx.lineTo(wx + ww / 2 - 8, wy + 8);
  ctx.fill();
  // emissive: warm/cyan interior glow
  ex.fillStyle = '#000';
  ex.fillRect(0, 0, W, H);
  const glow = ex.createRadialGradient(wx + ww / 2, wy + wh * 0.65, 4, wx + ww / 2, wy + wh * 0.5, wh * 0.7);
  glow.addColorStop(0, '#ffe2a0');
  glow.addColorStop(0.5, '#ffb75e');
  glow.addColorStop(1, '#5a3a20');
  ex.fillStyle = glow;
  arch(ex, 2);
  ex.fill();
  ex.strokeStyle = '#000';
  ex.lineWidth = 4;
  ex.beginPath();
  ex.moveTo(wx + ww / 2, wy + 6);
  ex.lineTo(wx + ww / 2, wy + wh);
  ex.stroke();
  ex.beginPath();
  ex.moveTo(wx, wy + wh * 0.55);
  ex.lineTo(wx + ww, wy + wh * 0.55);
  ex.stroke();
  const mk = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { map: mk(c, true), emissiveMap: mk(e, true) };
}

/** Soft radial gradient sprite for glows / light shafts. */
export function makeGlowTexture(): THREE.Texture {
  const [c, ctx] = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

export type Textures = ReturnType<typeof loadTextures>;
export function loadTextures(renderer: THREE.WebGLRenderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();
  const tex = (name: string, srgb: boolean) => {
    const t = loader.load(import.meta.env.BASE_URL + 'coral-city/textures/' + name + '.webp');
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  U.causticTex.value = makeCausticTexture();
  return {
    aniso,
    paving: makePavingTextures(aniso),
    facade: makeFacadeTextures(aniso),
    curb: makeStripeTexture('#f25c6e', '#fff4e6'),
    glow: makeGlowTexture(),
    ground: {
      map: tex('coral_ground_02-albedo', true),
      normalMap: tex('coral_ground_02-normal', false),
      roughnessMap: tex('coral_ground_02-roughness', false),
    },
    wall: {
      map: tex('coral_fort_wall_03-albedo', true),
      normalMap: tex('coral_fort_wall_03-normal', false),
      roughnessMap: tex('coral_fort_wall_03-roughness', false),
    },
    rock: {
      map: tex('rock_moss_set_01-albedo', true),
      normalMap: tex('rock_moss_set_01-normal', false),
      roughnessMap: tex('rock_moss_set_01-roughness', false),
    },
    shell: {
      map: tex('lambis_shell-albedo', true),
      normalMap: tex('lambis_shell-normal', false),
      roughnessMap: tex('lambis_shell-roughness', false),
    },
  };
}

/** Shared palette — saturated, glossy, toy-like, matching the kart GLBs. */
export const PALETTE = {
  coral: 0xff7a7a,
  coralDeep: 0xe2475f,
  peach: 0xffb08a,
  sand: 0xf3dcb6,
  cream: 0xfff3df,
  pearl: 0xf4f1ff,
  turquoise: 0x3fd6c9,
  aqua: 0x7ff0ff,
  lagoon: 0x1fa8c9,
  lavender: 0xb79cff,
  violet: 0x7d5cff,
  brass: 0xe8b85c,
  gold: 0xffcc55,
  kelp: 0x3fae5a,
  deep: 0x0b3b5e,
};

export type Materials = ReturnType<typeof makeMaterials>;
export function makeMaterials(t: Textures) {
  const std = (p: THREE.MeshStandardMaterialParameters, o?: UnderwaterOptions) =>
    underwater(new THREE.MeshStandardMaterial(p), o);
  const phys = (p: THREE.MeshPhysicalMaterialParameters, o?: UnderwaterOptions) =>
    underwater(new THREE.MeshPhysicalMaterial(p), o);
  const brass = phys(
    { color: PALETTE.brass, metalness: 0.85, roughness: 0.28, clearcoat: 0.4, clearcoatRoughness: 0.25 },
    { caustics: 0.6, key: 'brass' },
  );
  const brassV = phys(
    { color: 0xffffff, vertexColors: true, metalness: 0.85, roughness: 0.3, clearcoat: 0.4 },
    { caustics: 0.6, key: 'brassV' },
  );
  const stoneV = phys(
    { color: 0xffffff, vertexColors: true, roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.5 },
    { caustics: 1, key: 'stoneV' },
  );
  const glossV = phys(
    { color: 0xffffff, vertexColors: true, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15 },
    { caustics: 0.9, key: 'glossV' },
  );
  const pearlV = phys(
    {
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.18,
      metalness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      iridescence: 0.8,
      iridescenceIOR: 1.6,
      iridescenceThicknessRange: [180, 520],
      sheen: 0.4,
      sheenColor: new THREE.Color(0xffd6f0),
    },
    { caustics: 0.7, key: 'pearlV' },
  );
  const glowV = underwater(new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true }), {
    caustics: 0,
    key: 'glowV',
    noShade: true,
  });
  const facade = phys(
    {
      color: 0xffffff,
      map: t.facade.map,
      emissiveMap: t.facade.emissiveMap,
      emissive: 0xffffff,
      emissiveIntensity: 1.25,
      roughness: 0.66,
      clearcoat: 0.15,
      vertexColors: true,
    },
    { caustics: 1, key: 'facade' },
  );
  const glass = underwater(
    new THREE.MeshPhysicalMaterial({
      color: 0xbff6ff,
      roughness: 0.05,
      metalness: 0,
      transparent: true,
      opacity: 0.16,
      clearcoat: 1,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    {
      caustics: 0,
      key: 'glass',
      noShade: true,
      fragmentLight: `
      vec3 vdir = normalize(vCW - cameraPosition);
      float fres = pow(1.0 - abs(dot(vdir, wN)), 3.0);
      outgoingLight += vec3(0.55, 0.95, 1.0) * fres * 0.9;
      diffuseColor.a = clamp(diffuseColor.a + fres * 0.55, 0.0, 0.85);`,
    },
  );
  return { brass, brassV, stoneV, glossV, pearlV, glowV, facade, glass, std, phys };
}
