// Downpour Drift: landmarks and street furniture.
//
//  - Move Vault: a tower of glowing blocks whose rings slide around the core and push in and out on a
//    timer. One instanced draw call, animated entirely in the vertex shader from race time.
//  - Deep Shaft: a huge circular void beside the Low Road, with a bright rim, light rings falling away
//    into the dark and a column of green code rising out of it.
//  - Drop lamps: the city's own streetlight, a slim pole curving over the road to a glowing droplet.
//  - Bins: chunky rounded garbage cans with a glowing lid band, plus a few bags beside them.
// Everything here is visual only; the sim's colliders are untouched.
import * as THREE from 'three';
import { PAL, U } from './materials.ts';

// Each include must start its own line, even when spliced into a one-line shader.
const FOG_VERT_PARS = '\n#include <fog_pars_vertex>\n';
const FOG_VERT = '\n#include <fog_vertex>\n';
const FOG_FRAG_PARS = '\n#include <fog_pars_fragment>\n';
const NOISE = /* glsl */ `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}`;
/** Matrix-style glyph: a 3x5 grid of random bits per cell, re-rolled at `rate` per second. */
const GLYPH = /* glsl */ `
float glyph(vec2 cellId,vec2 f,float t,float rate){
 vec2 sub=floor(f*vec2(3.0,5.0));
 float roll=floor(t*rate+h21(cellId)*13.0);
 float bit=step(0.45,h21(cellId*7.31+sub*1.7+roll*0.37));
 vec2 g=fract(f*vec2(3.0,5.0));
 float dot_=step(0.18,g.x)*step(g.x,0.82)*step(0.12,g.y)*step(g.y,0.88);
 float pad=step(0.08,f.x)*step(f.x,0.92)*step(0.06,f.y)*step(f.y,0.94);
 return bit*dot_*pad;
}`;

function fogShader(
  p: {
    uniforms: Record<string, THREE.IUniform>;
    vertex: string;
    fragment: string;
  } & Partial<THREE.ShaderMaterialParameters>,
) {
  const { uniforms, vertex, fragment, ...rest } = p;
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms },
    vertexShader: vertex,
    fragmentShader: fragment,
    fog: true,
    ...rest,
  });
}
const pal = () => ({
  uCyan: { value: PAL.cyan },
  uGreen: { value: PAL.green },
  uBlue: { value: PAL.blue },
  uOrange: { value: PAL.orange },
});

export type Animated = { object: THREE.Object3D; update?(t: number): void };

// =====================================================================================================
// Move Vault
// =====================================================================================================
/**
 * A 4x4 tower of cubes. Per level, the 12 outer blocks ride a square ring around the 2x2 glowing core;
 * every few seconds each level slides one or two slots (alternating direction), and blocks breathe
 * outward and back, so the silhouette keeps rearranging. Pure function of race time.
 */
export function buildMoveVault(x: number, z: number, yaw: number): Animated {
  const LEVELS = 16,
    S = 7.2,
    GAP = 0.45,
    RING = 12;
  const n = LEVELS * RING;
  const geo = new THREE.BoxGeometry(S - GAP, S - GAP, S - GAP);
  const cell = new Float32Array(n * 3);
  for (let k = 0; k < LEVELS; k++)
    for (let r = 0; r < RING; r++) {
      const i = k * RING + r;
      cell.set([r, k, 0], i * 3);
    }
  // deterministic seeds (visual only, but keep it stable between loads)
  let s = 99;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    cell[i * 3 + 2] = s / 4294967296;
  }
  geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 3));
  const uT = { value: 0 };
  const mat = fogShader({
    uniforms: { ...pal(), uT, uWall: U.time, uS: { value: S } },
    vertex: /* glsl */ `
   uniform float uT;uniform float uS;
   attribute vec3 aCell;
   varying vec2 vUv;varying vec3 vN;varying float vSeed;varying float vLevel;varying float vPush;varying vec3 vWorld;
   ${FOG_VERT_PARS}
   vec2 ringPos(float p){
    // 12 slots on the perimeter of a 4x4 grid (half extent 1.5 slots), walked continuously
    p=mod(p,12.0);
    float side=floor(p/3.0),f=p-side*3.0;
    vec2 a,d;
    if(side<0.5){a=vec2(-1.5,-1.5);d=vec2(1.0,0.0);}
    else if(side<1.5){a=vec2(1.5,-1.5);d=vec2(0.0,1.0);}
    else if(side<2.5){a=vec2(1.5,1.5);d=vec2(-1.0,0.0);}
    else{a=vec2(-1.5,1.5);d=vec2(0.0,-1.0);}
    return a+d*f;
   }
   float ease(float x){x=clamp(x,0.0,1.0);return x*x*x*(x*(x*6.0-15.0)+10.0);}
   void main(){
    float k=aCell.y,seed=aCell.z;
    float period=3.2;
    float ph=k*0.37;
    float cyc=floor(uT/period+ph);
    float fr=fract(uT/period+ph);
    float dir=mod(k,2.0)<0.5?1.0:-1.0;
    float stepN=1.0+step(0.6,fract(sin(k*12.9898)*43758.5453));       // some levels jump two slots
    float slide=dir*stepN*(cyc+ease((fr-0.15)/0.45));
    vec2 rp=ringPos(aCell.x+slide);
    // breathe outward: a travelling wave up the tower plus a per-block twitch
    float wave=sin(uT*1.1-k*0.55);
    float push=max(0.0,wave)*0.55+step(0.88,fract(seed*7.0+cyc*0.31))*ease(sin(fr*3.14159))*0.6;
    vec2 outDir=normalize(rp+vec2(1e-4));
    vec3 c=vec3(rp.x+outDir.x*push,k+0.5,rp.y+outDir.y*push)*uS;
    vec3 p=position+c;
    vec4 wp=modelMatrix*vec4(p,1.0);
    vWorld=wp.xyz;vUv=uv;vN=normal;vSeed=seed;vLevel=k;vPush=push;
    vec4 mvPosition=viewMatrix*wp;
    gl_Position=projectionMatrix*mvPosition;
    ${FOG_VERT}
   }`,
    fragment: /* glsl */ `
   uniform float uWall;uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uBlue;uniform vec3 uOrange;
   varying vec2 vUv;varying vec3 vN;varying float vSeed;varying float vLevel;varying float vPush;varying vec3 vWorld;
   ${NOISE}
   ${GLYPH}
   ${FOG_FRAG_PARS}
   void main(){
    vec2 e=min(vUv,1.0-vUv);
    float edge=smoothstep(0.11,0.06,min(e.x,e.y));
    vec3 body=vec3(0.012,0.030,0.070);
    vec3 accent=mix(uCyan,uGreen,smoothstep(3.0,13.0,vLevel));
    if(vSeed>0.965)accent=uOrange;
    vec3 col=body+accent*edge*(1.1+0.7*vPush);
    // a 3x3 grid of lit panels on every face, so the tower reads like a lit building block
    vec2 pg=fract(vUv*3.0);float panel=step(0.18,pg.x)*step(pg.x,0.82)*step(0.18,pg.y)*step(pg.y,0.82);
    float lit=step(0.45,h21(floor(vUv*3.0)+vSeed*17.0));
    col+=mix(accent,uBlue*2.0,0.35)*panel*lit*0.32*(1.0-edge);
    // matrix code on about a third of the faces, falling down
    if(fract(vSeed*3.7)<0.5&&abs(vN.y)<0.5){
     vec2 g=vec2(vUv.x*6.0,vUv.y*8.0+uWall*(1.5+vSeed*2.0));
     vec2 id=floor(g);
     float trail=fract(-id.y*0.11+h21(vec2(id.x,vSeed))+uWall*0.25);
     col+=uGreen*glyph(id,fract(g),uWall,4.0)*pow(trail,2.0)*1.4;
    }
    if(vN.y>0.5)col=body*1.6+accent*edge;
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`,
  });
  const im = new THREE.InstancedMesh(geo, mat, n);
  const id = new THREE.Matrix4();
  for (let i = 0; i < n; i++) im.setMatrixAt(i, id);
  im.frustumCulled = false;
  const g = new THREE.Group();
  g.name = 'move-vault';
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  g.add(im);
  // the glowing 2x2 core the rings slide around, a plinth, and a crown ring
  const H = LEVELS * S;
  const coreMat = fogShader({
    uniforms: { ...pal(), uWall: U.time },
    vertex: /* glsl */ `varying vec3 vP;${FOG_VERT_PARS}
   void main(){vP=position;vec4 wp=modelMatrix*vec4(position,1.0);vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;${FOG_VERT}}`,
    fragment: /* glsl */ `uniform float uWall;uniform vec3 uCyan;uniform vec3 uGreen;varying vec3 vP;${FOG_FRAG_PARS}
   void main(){float b=0.55+0.45*sin(vP.y*0.35-uWall*3.0);vec3 c=mix(uCyan,uGreen,clamp(vP.y/${H.toFixed(1)},0.0,1.0))*(0.35+0.4*b);gl_FragColor=vec4(c,1.0);
   #include <colorspace_fragment>
   #include <fog_fragment>
   }`,
  });
  const core = new THREE.Mesh(new THREE.BoxGeometry(S * 1.7, H, S * 1.7).translate(0, H / 2, 0), coreMat);
  g.add(core);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x0b1a3a,
    roughness: 0.35,
    metalness: 0.45,
    emissive: 0x030a1c,
  });
  g.add(new THREE.Mesh(new THREE.BoxGeometry(S * 4.6, 2.4, S * 4.6).translate(0, 1.2, 0), plinthMat));
  const ringMat = new THREE.MeshBasicMaterial({ color: PAL.cyan.clone().multiplyScalar(1.1), toneMapped: false });
  const plinthRing = new THREE.Mesh(new THREE.BoxGeometry(S * 4.64, 0.3, S * 4.64).translate(0, 2.2, 0), ringMat);
  g.add(plinthRing);
  const crown = new THREE.Mesh(
    new THREE.TorusGeometry(S * 2.6, 0.5, 8, 64),
    new THREE.MeshBasicMaterial({ color: PAL.green.clone(), toneMapped: false }),
  );
  crown.rotation.x = Math.PI / 2;
  crown.position.y = H + 6;
  g.add(crown);
  return {
    object: g,
    update(t) {
      uT.value = t;
      crown.position.y = H + 6 + Math.sin(t * 0.8) * 1.5;
      crown.rotation.z = t * 0.15;
    },
  };
}

// =====================================================================================================
// Deep Shaft
// =====================================================================================================
export const SHAFT_DEPTH = 160;
export function buildDeepShaft(x: number, z: number, R: number): Animated {
  const g = new THREE.Group();
  g.name = 'deep-shaft';
  g.position.set(x, 0, z);
  // inner wall: dark, with light rings falling away and green code streams
  const wallMat = fogShader({
    uniforms: { ...pal(), uWall: U.time, uR: { value: R } },
    side: THREE.BackSide,
    vertex: /* glsl */ `varying vec3 vP;${FOG_VERT_PARS}
   void main(){vP=position;vec4 wp=modelMatrix*vec4(position,1.0);vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;${FOG_VERT}}`,
    fragment: /* glsl */ `
   uniform float uWall;uniform float uR;uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uBlue;
   varying vec3 vP;
   ${NOISE}
   ${GLYPH}
   ${FOG_FRAG_PARS}
   void main(){
    float depth=-vP.y;
    float fade=exp(-depth/55.0);
    vec3 col=vec3(0.006,0.016,0.040)*(0.4+0.6*fade);
    // light rings every 12 m, dimming with depth
    float ring=smoothstep(0.35,0.0,abs(fract(depth/12.0)-0.5)-0.47)*step(2.0,depth);
    col+=mix(uCyan,uBlue*1.6,smoothstep(0.0,90.0,depth))*ring*fade*1.2;
    // code streams climbing the wall
    float a=atan(vP.z,vP.x);
    vec2 gcell=vec2(a/6.28318*uR*6.28318/1.4,(depth-uWall*6.0)/1.9);
    vec2 id=floor(gcell);
    float col_on=step(0.55,h21(vec2(id.x,3.0)));
    float trail=fract(id.y*0.07+h21(vec2(id.x,9.0))+uWall*0.35);
    col+=uGreen*glyph(id,fract(gcell),uWall,5.0)*col_on*pow(trail,4.0)*(0.25+0.75*fade);
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`,
  });
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R, SHAFT_DEPTH, 72, 1, true).translate(0, -SHAFT_DEPTH / 2, 0),
    wallMat,
  );
  g.add(wall);
  // a faint green glow far below
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(R, 48).rotateX(-Math.PI / 2).translate(0, -SHAFT_DEPTH + 0.5, 0),
    new THREE.MeshBasicMaterial({ color: PAL.green.clone().multiplyScalar(0.18), toneMapped: false }),
  );
  g.add(floor);
  // bright rim + a dark lip so the edge reads as an edge
  const lip = new THREE.Mesh(
    new THREE.RingGeometry(R, R + 2.2, 72).rotateX(-Math.PI / 2).translate(0, 0.04, 0),
    new THREE.MeshStandardMaterial({
      color: 0x0b1a3a,
      roughness: 0.3,
      metalness: 0.5,
      emissive: 0x030a1c,
      side: THREE.DoubleSide,
    }),
  );
  g.add(lip);
  const rimMat = new THREE.MeshBasicMaterial({ color: PAL.cyan.clone().multiplyScalar(1.15), toneMapped: false });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R + 0.15, 0.32, 8, 96), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.3;
  g.add(rim);
  const rim2 = new THREE.Mesh(
    new THREE.TorusGeometry(R + 2.2, 0.16, 6, 96),
    new THREE.MeshBasicMaterial({ color: PAL.green.clone(), toneMapped: false }),
  );
  rim2.rotation.x = Math.PI / 2;
  rim2.position.y = 0.2;
  g.add(rim2);
  // the rising code column: crossed glowing sheets, additive
  const colMat = new THREE.ShaderMaterial({
    uniforms: { ...pal(), uWall: U.time, uFogDensity: { value: 0.003 } },
    vertexShader: /* glsl */ `varying vec2 vUv;varying float vD;
   void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(position,1.0);vD=-mv.z;gl_Position=projectionMatrix*mv;}`,
    fragmentShader: /* glsl */ `
   uniform float uWall;uniform vec3 uGreen;uniform vec3 uCyan;uniform float uFogDensity;
   varying vec2 vUv;varying float vD;
   ${NOISE}
   ${GLYPH}
   void main(){
    vec2 gcell=vec2(vUv.x*14.0,vUv.y*90.0-uWall*7.0);
    vec2 id=floor(gcell);
    float on=step(0.35,h21(vec2(id.x,1.0)));
    float trail=fract(id.y*0.05+h21(vec2(id.x,5.0))-uWall*0.08);
    float gl=glyph(id,fract(gcell),uWall,6.0)*on*pow(trail,2.0);
    float beam=exp(-pow((vUv.x-0.5)*3.2,2.0));
    float sideFade=smoothstep(0.0,0.25,vUv.x)*smoothstep(1.0,0.75,vUv.x);
    float hFade=smoothstep(0.0,0.08,vUv.y)*smoothstep(1.0,0.55,vUv.y);
    float f=vD*uFogDensity;float fog=exp(-f*f);
    vec3 c=(uGreen*gl*2.4+mix(uCyan,uGreen,vUv.y)*beam*0.16)*sideFade*hFade*fog;
    gl_FragColor=vec4(c,1.0);
    #include <colorspace_fragment>
   }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const CH = SHAFT_DEPTH + 120,
    CW = R * 1.2;
  for (let i = 0; i < 3; i++) {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(CW, CH).translate(0, CH / 2 - SHAFT_DEPTH, 0), colMat);
    sheet.rotation.y = (i * Math.PI) / 3;
    sheet.renderOrder = 6;
    g.add(sheet);
  }
  return {
    object: g,
    update(t) {
      rim.scale.setScalar(1 + 0.004 * Math.sin(t * 2.2));
    },
  };
}

// =====================================================================================================
// Drop lamps
// =====================================================================================================
export type LampSpot = { x: number; z: number; yaw: number; color: THREE.Color };
/**
 * `yaw` points the arm toward the road. Pole, collar ring and droplet head are three instanced meshes
 * (four draw calls with the per-colour head tint done via instance colour).
 */
export function buildDropLamps(
  spots: LampSpot[],
  bodyMat: THREE.Material,
): { object: THREE.Object3D; heads: Array<{ x: number; y: number; z: number; color: THREE.Color }> } {
  const g = new THREE.Group();
  g.name = 'drop-lamps';
  const POLE_H = 8.6,
    REACH = 3.1;
  // pole: rises straight, then arcs over the road (local +x) and droops into the head
  const pts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, POLE_H * 0.6, 0),
    new THREE.Vector3(0, POLE_H, 0),
    new THREE.Vector3(REACH * 0.5, POLE_H + 0.9, 0),
    new THREE.Vector3(REACH, POLE_H + 0.4, 0),
  ];
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const pole = new THREE.TubeGeometry(curve, 18, 0.16, 6, false);
  // taper: thicker at the base
  {
    const p = pole.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y < POLE_H * 0.6) {
        const k = 1 + 0.9 * (1 - y / (POLE_H * 0.6));
        const cx = 0;
        p.setX(i, cx + (p.getX(i) - cx) * k);
        p.setZ(i, p.getZ(i) * k);
      }
    }
    pole.computeVertexNormals();
  }
  const base = new THREE.CylinderGeometry(0.42, 0.55, 0.6, 12).translate(0, 0.3, 0);
  const fin = new THREE.BoxGeometry(0.06, 2.4, 0.5).translate(0, 3.4, 0); // a thin light blade up the pole
  const head = (() => {
    const prof: THREE.Vector2[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      prof.push(new THREE.Vector2(Math.max(0, 0.62 * Math.sin(Math.pow(t, 0.6) * Math.PI) * (1 - 0.3 * t)), -t * 1.7));
    }
    return new THREE.LatheGeometry(prof, 12).translate(REACH, POLE_H + 0.35, 0);
  })();
  const n = spots.length;
  const mPole = new THREE.InstancedMesh(pole, bodyMat, n),
    mBase = new THREE.InstancedMesh(base, bodyMat, n);
  const glow = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const mHead = new THREE.InstancedMesh(head, glow, n),
    mFin = new THREE.InstancedMesh(fin, glow, n);
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    ax = new THREE.Vector3(0, 1, 0),
    one = new THREE.Vector3(1, 1, 1);
  const heads: Array<{ x: number; y: number; z: number; color: THREE.Color }> = [];
  spots.forEach((s, i) => {
    q.setFromAxisAngle(ax, s.yaw);
    m4.compose(new THREE.Vector3(s.x, 0, s.z), q, one);
    for (const m of [mPole, mBase, mHead, mFin]) m.setMatrixAt(i, m4);
    mHead.setColorAt(i, s.color.clone().multiplyScalar(1.25));
    mFin.setColorAt(i, s.color.clone().multiplyScalar(0.9));
    const hx = s.x + Math.cos(s.yaw) * REACH,
      hz = s.z - Math.sin(s.yaw) * REACH;
    heads.push({ x: hx, y: POLE_H - 0.6, z: hz, color: s.color });
  });
  for (const m of [mPole, mBase, mHead, mFin]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    g.add(m);
  }
  return { object: g, heads };
}

// =====================================================================================================
// Bins
// =====================================================================================================
export type BinSpot = { x: number; z: number; yaw: number; tipped: boolean; bags: number };
export function buildBins(spots: BinSpot[], bodyMat: THREE.Material, seed = 7): THREE.Object3D {
  const g = new THREE.Group();
  g.name = 'bins';
  // a chunky rounded can: lathe body, domed lid, glowing band under the lid
  const bodyProf: THREE.Vector2[] = [
    [0, 0],
    [0.62, 0],
    [0.7, 0.08],
    [0.74, 0.3],
    [0.78, 1.25],
    [0.84, 1.32],
    [0.84, 1.42],
    [0.8, 1.46],
    [0.3, 1.62],
    [0, 1.66],
  ].map(([a, b]) => new THREE.Vector2(a, b));
  const body = new THREE.LatheGeometry(bodyProf, 12);
  const band = new THREE.TorusGeometry(0.8, 0.05, 4, 16).rotateX(Math.PI / 2).translate(0, 1.2, 0);
  const stripe = new THREE.TorusGeometry(0.755, 0.035, 4, 16).rotateX(Math.PI / 2).translate(0, 0.45, 0);
  const bag = new THREE.SphereGeometry(0.55, 8, 6).scale(1, 0.75, 1).translate(0, 0.38, 0);
  let s = seed >>> 0;
  const r = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const bagSpots: THREE.Matrix4[] = [];
  const n = spots.length;
  const mBody = new THREE.InstancedMesh(body, bodyMat, n);
  const glow = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const mBand = new THREE.InstancedMesh(band, glow, n),
    mStripe = new THREE.InstancedMesh(stripe, glow, n);
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler(),
    one = new THREE.Vector3(1, 1, 1);
  spots.forEach((sp, i) => {
    if (sp.tipped) {
      e.set(0, sp.yaw, Math.PI / 2 - 0.08, 'YXZ');
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(sp.x, 0.8, sp.z), q, one);
    } else {
      e.set(0, sp.yaw, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(sp.x, 0, sp.z), q, new THREE.Vector3(1, 0.92 + r() * 0.16, 1));
    }
    for (const m of [mBody, mBand, mStripe]) m.setMatrixAt(i, m4);
    const c = i % 5 === 0 ? PAL.green : PAL.cyan;
    mBand.setColorAt(i, c.clone().multiplyScalar(1.1));
    mStripe.setColorAt(i, (i % 7 === 3 ? PAL.orange : c).clone().multiplyScalar(0.8));
    for (let b = 0; b < sp.bags; b++) {
      const a = r() * Math.PI * 2,
        d = 1.1 + r() * 0.5,
        k = 0.75 + r() * 0.5;
      e.set(0, r() * 6, 0);
      q.setFromEuler(e);
      bagSpots.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(sp.x + Math.cos(a) * d, 0, sp.z + Math.sin(a) * d),
          q,
          new THREE.Vector3(k, k * (0.8 + r() * 0.4), k),
        ),
      );
    }
  });
  for (const m of [mBody, mBand, mStripe]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    g.add(m);
  }
  if (bagSpots.length) {
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x0a0f1c, roughness: 0.25, metalness: 0.1 });
    const mBag = new THREE.InstancedMesh(bag, bagMat, bagSpots.length);
    bagSpots.forEach((mx, i) => mBag.setMatrixAt(i, mx));
    mBag.instanceMatrix.needsUpdate = true;
    mBag.computeBoundingSphere();
    g.add(mBag);
  }
  return g;
}

// =====================================================================================================
// Street furniture: benches, bus shelters, planters (all instanced; a few thousand triangles in total)
// =====================================================================================================
export type FurnitureSpot = { x: number; z: number; yaw: number; kind: 'bench' | 'shelter' | 'planter' };
/** `yaw` turns local +z to face the road. */
export function buildStreetFurniture(spots: FurnitureSpot[], bodyMat: THREE.Material): THREE.Object3D {
  const g = new THREE.Group();
  g.name = 'street-furniture';
  const glow = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x2a6f8f,
    roughness: 0.08,
    metalness: 0.2,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const leaf = new THREE.MeshStandardMaterial({ color: 0x0e3a2c, roughness: 0.6, emissive: 0x03140e });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
  const merge = (list: THREE.BufferGeometry[]) => {
    // merge without extra attributes (all parts are plain boxes/cylinders)
    const pos: number[] = [],
      nor: number[] = [];
    for (const gg of list) {
      const n = gg.index ? gg.toNonIndexed() : gg;
      pos.push(...(n.getAttribute('position').array as Float32Array));
      nor.push(...(n.getAttribute('normal').array as Float32Array));
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return out;
  };
  const parts: Record<string, { geo: THREE.BufferGeometry; mat: THREE.Material; tint?: (i: number) => THREE.Color }[]> =
    {
      bench: [
        {
          geo: merge([
            box(2.4, 0.12, 0.6, 0, 0.5, 0),
            box(2.4, 0.5, 0.1, 0, 0.62, -0.28),
            box(0.12, 0.5, 0.5, -1.05, 0, 0),
            box(0.12, 0.5, 0.5, 1.05, 0, 0),
          ]),
          mat: bodyMat,
        },
        { geo: box(2.2, 0.04, 0.04, 0, 0.48, 0.3), mat: glow, tint: () => PAL.cyan.clone() },
      ],
      shelter: [
        {
          geo: merge([
            box(0.14, 2.7, 0.14, -2.2, 0, -0.7),
            box(0.14, 2.7, 0.14, 2.2, 0, -0.7),
            box(4.8, 0.16, 1.9, 0, 2.7, 0),
            box(3.6, 0.1, 0.45, 0, 0.48, -0.65),
          ]),
          mat: bodyMat,
        },
        { geo: box(4.4, 2.2, 0.05, 0, 0.4, -0.85), mat: glass },
        // a glowing ad panel at one end (abstract colour, no text)
        {
          geo: box(0.08, 1.7, 1.2, 2.25, 0.6, 0),
          mat: glow,
          tint: (i) => (i % 3 === 0 ? PAL.red : i % 3 === 1 ? PAL.cyan : PAL.green).clone().multiplyScalar(0.75),
        },
        { geo: box(4.6, 0.06, 0.06, 0, 2.66, 0.92), mat: glow, tint: () => PAL.orange.clone() },
      ],
      planter: [
        { geo: box(1.6, 0.7, 1.6, 0, 0, 0), mat: bodyMat },
        { geo: box(1.64, 0.05, 1.64, 0, 0.7, 0), mat: glow, tint: () => PAL.cyan.clone().multiplyScalar(0.7) },
        { geo: new THREE.IcosahedronGeometry(0.95, 0).scale(1, 1.3, 1).translate(0, 1.75, 0), mat: leaf },
      ],
    };
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    ax = new THREE.Vector3(0, 1, 0),
    one = new THREE.Vector3(1, 1, 1);
  for (const kind of ['bench', 'shelter', 'planter'] as const) {
    const list = spots.filter((s) => s.kind === kind);
    if (!list.length) continue;
    for (const p of parts[kind]) {
      const im = new THREE.InstancedMesh(p.geo, p.mat, list.length);
      list.forEach((s, i) => {
        q.setFromAxisAngle(ax, s.yaw);
        m4.compose(new THREE.Vector3(s.x, 0, s.z), q, one);
        im.setMatrixAt(i, m4);
        if (p.tint) im.setColorAt(i, p.tint(i));
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      if (p.mat === glass) im.renderOrder = 3;
      g.add(im);
    }
  }
  return g;
}
