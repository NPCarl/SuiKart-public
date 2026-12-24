// Sno-Fi Summit: material shader touches (visual only).
//
// realism. Two cheap hooks on MeshStandardMaterial (no extra passes, no extra textures):
//  - antiTile: the albedo is sampled twice (the second copy rotated and scaled) and blended by world-space
//    noise, then tinted by a slow macro noise, so no tile repeat lines up and the ground gets patches.
//  - strata: sandstone bands by world height, wobbled by noise (red cliffs, cream bands, dark varnish).
import * as THREE from 'three';

const NOISE = /* glsl */ `
varying vec3 vWPos;
float wHash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float wNoise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
 return mix(mix(wHash(i),wHash(i+vec2(1,0)),u.x),mix(wHash(i+vec2(0,1)),wHash(i+vec2(1,1)),u.x),u.y);}
float wFbm(vec2 p){return wNoise(p)*.55+wNoise(p*2.13+7.1)*.3+wNoise(p*4.7+3.3)*.15;}
`;

export type TileOpts = {
  /** Macro tint: colour multipliers at the dark and the light end of the slow noise. */
  low?: [number, number, number];
  high?: [number, number, number];
  /** World metres per macro noise cell. */
  macro?: number;
  /** Sandstone bands by height (cliffs, mesas, the grotto). */
  strata?: boolean;
  /** Snow on every face flatter than this (world normal y, 0..1): rock faces stay bare where they are steep. */
  snow?: number;
  /** Snow line (world y, metres): above `from` snow creeps onto steeper faces, fully by `to` (peaks). */
  snowLine?: [number, number];
};

export function antiTile<T extends THREE.MeshStandardMaterial>(m: T, o: TileOpts = {}): T {
  const low = o.low ?? [0.84, 0.8, 0.76],
    high = o.high ?? [1.08, 1.04, 1];
  const macro = 1 / (o.macro ?? 140),
    strata = !!o.strata,
    snow = o.snow ?? -1,
    line = o.snowLine;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE).replace(
      '#include <map_fragment>',
      /* glsl */ `
#ifdef USE_MAP
 vec4 tA=texture2D(map,vMapUv);
 vec2 uvB=mat2(.8,-.6,.6,.8)*vMapUv*.47+vec2(.37,.11);
 vec4 tB=texture2D(map,uvB);
 float nb=wFbm(vWPos.xz*.045+vWPos.y*.02);
 diffuseColor*=mix(tA,tB,smoothstep(.36,.64,nb));
#endif
 {
  float mc=wFbm(vWPos.xz*${macro.toFixed(5)});
  diffuseColor.rgb*=mix(vec3(${low.join(',')}),vec3(${high.join(',')}),smoothstep(.2,.8,mc));
  ${
    strata
      ? `
  float wob=wFbm(vWPos.xz*.012)*9.+wNoise(vWPos.xz*.08)*1.2;
  float b=fract((vWPos.y+wob)/7.5);
  vec3 band=mix(vec3(1.12,.98,.86),vec3(.98,.66,.52),smoothstep(.15,.35,b));
  band=mix(band,vec3(.82,.5,.4),smoothstep(.62,.8,b));
  band=mix(band,vec3(1.05,.84,.68),smoothstep(.9,.98,b));
  // desert varnish: dark streaks running down the cliff faces
  float st=wNoise(vec2((vWPos.x+vWPos.z)*.35,vWPos.y*.03));
  band*=1.-.22*smoothstep(.62,.9,st);
  diffuseColor.rgb*=band;`
      : ''
  }
 }
`,
    );
    if (snow >= 0)
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
 {
  vec3 wn=inverseTransformDirection(normal,viewMatrix);
  float sn=smoothstep(${snow.toFixed(3)},${(snow + 0.22).toFixed(3)},wn.y+(wFbm(vWPos.xz*.07+vWPos.y*.05)-.5)*.3${line ? `+.3*smoothstep(${line[0].toFixed(1)},${line[1].toFixed(1)},vWPos.y+(wFbm(vWPos.xz*.02)-.5)*40.)` : ''});
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.92,.95,1.),sn);
 }`,
      );
  };
  m.customProgramCacheKey = () =>
    'alpine-tile:' + low.join(',') + high.join(',') + macro + strata + snow + (line ? line.join(',') : '');
  m.needsUpdate = true;
  return m;
}
