// Downpour Drift: materials and shaders.
//
// The look comes from a handful of cheap, shared pieces rather than many props:
//  - building shader: lit-window grids drawn procedurally (one instanced draw call);
//  - wet road shader: puddles, ripples and lamp reflections faked in the fragment shader;
//  - GPU rain: one LineSegments draw call;
//  - additive halo points standing in for bloom (no post-processing pass exists in this game,
//    and the quality system deliberately avoids extra GPU passes).
// Palette: near-black navy, matrix green and cyan, deep blue, warm orange street lamps (hazards pulse
// brighter orange so they still read), and sparse dark red accents (reflectors, tail lights, aircraft
// warning lights, the odd window and mural).
import * as THREE from 'three';

export const PAL = {
  // Linear components (what the shaders and Color(r,g,b) expect).
  cyan: new THREE.Color(0.1, 0.9, 1.0),
  green: new THREE.Color(0.16, 1.0, 0.58),
  blue: new THREE.Color(0.04, 0.2, 0.85),
  orange: new THREE.Color(1.0, 0.4, 0.05),
  red: new THREE.Color(0.6, 0.015, 0.03),
  fog: new THREE.Color(0x07161d),
};
export const FOG_DENSITY = 0.003;

/** Uniforms shared by every material so one update moves them all. */
export const U = {
  time: { value: 0 },
  flash: { value: 0 },
};
const palUniforms = () => ({
  uCyan: { value: PAL.cyan },
  uGreen: { value: PAL.green },
  uBlue: { value: PAL.blue },
  uOrange: { value: PAL.orange },
  uRed: { value: PAL.red },
});

const NOISE_GLSL = /* glsl */ `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){
 vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
 return mix(mix(h21(i),h21(i+vec2(1.0,0.0)),f.x),mix(h21(i+vec2(0.0,1.0)),h21(i+vec2(1.0,1.0)),f.x),f.y);
}`;

function canvasTex(
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D) => void,
  srgb: boolean,
): THREE.CanvasTexture {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Orange chevrons pointing along the road (up the canvas = forward), on a transparent background. */
export function chevronTexture() {
  return canvasTex(
    128,
    128,
    (c) => {
      c.clearRect(0, 0, 128, 128);
      c.lineCap = 'round';
      c.lineJoin = 'round';
      for (const [w, a] of [
        [22, 0.22],
        [11, 1],
      ] as const) {
        c.strokeStyle = `rgba(255,${w > 15 ? 110 : 150},30,${a})`;
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(22, 96);
        c.lineTo(64, 42);
        c.lineTo(106, 96);
        c.stroke();
      }
    },
    true,
  );
}

/**
 * Street ironwork, drawn here (no image files): a manhole cover in the left half and a kerb-side drain grate
 * in the right half, both wet steel with a worn sheen. Transparent outside the iron.
 */
export function streetIronTexture() {
  return canvasTex(
    512,
    256,
    (c) => {
      c.clearRect(0, 0, 512, 256);
      let s = 11;
      const r = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      // manhole cover
      {
        const cx = 128,
          cy = 128;
        const body = c.createRadialGradient(cx - 30, cy - 36, 10, cx, cy, 120);
        body.addColorStop(0, '#46556b');
        body.addColorStop(0.55, '#2c384c');
        body.addColorStop(1, '#18202e');
        c.fillStyle = '#0a0e16';
        c.beginPath();
        c.arc(cx, cy, 124, 0, 7);
        c.fill(); // the frame set into the road
        c.fillStyle = body;
        c.beginPath();
        c.arc(cx, cy, 112, 0, 7);
        c.fill();
        c.strokeStyle = '#0b1019';
        c.lineWidth = 5;
        for (const rad of [100, 72, 44]) {
          c.beginPath();
          c.arc(cx, cy, rad, 0, 7);
          c.stroke();
        }
        // raised tread: short bars in rings, turned a little ring by ring
        c.fillStyle = '#55667f';
        for (const [rad, n] of [
          [86, 26],
          [58, 18],
          [30, 10],
        ] as const)
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + rad * 0.07;
            c.save();
            c.translate(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
            c.rotate(a + Math.PI / 2);
            c.fillRect(-8, -3.5, 16, 7);
            c.restore();
          }
        c.fillStyle = '#0b1019';
        for (const a of [0.6, 3.74]) {
          c.beginPath();
          c.arc(cx + Math.cos(a) * 100, cy + Math.sin(a) * 100, 6, 0, 7);
          c.fill();
        } // pick holes
        c.fillStyle = '#62748e';
        c.beginPath();
        c.arc(cx, cy, 9, 0, 7);
        c.fill();
      }
      // drain grate: long side across the canvas (it lies along the kerb)
      {
        const x0 = 268,
          y0 = 66,
          w = 232,
          h = 124;
        c.fillStyle = '#0a0e16';
        c.fillRect(x0 - 6, y0 - 6, w + 12, h + 12);
        const g = c.createLinearGradient(0, y0, 0, y0 + h);
        g.addColorStop(0, '#56667e');
        g.addColorStop(1, '#2a364a');
        c.fillStyle = g;
        c.fillRect(x0, y0, w, h);
        c.fillStyle = '#03050a';
        for (let i = 0; i < 9; i++) c.fillRect(x0 + 12 + i * 24, y0 + 12, 13, h - 24); // the slots
        c.fillStyle = '#35435a';
        c.fillRect(x0 + 8, y0 + h / 2 - 5, w - 16, 10); // the cross bar
        c.fillStyle = 'rgba(150,190,230,.25)';
        c.fillRect(x0, y0, w, 3);
      }
      // rust and grit
      for (let i = 0; i < 900; i++) {
        c.fillStyle = `rgba(${r() < 0.3 ? '120,70,40' : '8,10,16'},${0.1 + r() * 0.25})`;
        c.fillRect(r() * 512, r() * 256, 1 + r() * 2, 1 + r() * 2);
      }
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = '#000';
      c.beginPath();
      c.arc(128, 128, 124, 0, 7);
      c.rect(262, 60, 244, 136);
      c.fill();
    },
    true,
  );
}

/**
 * Barrier wall panels, one 4 m panel per texture repeat (wall UV: x along / 4 m, y up the 1.3 m wall).
 * Returns the colour map and an emissive map: glowing seams between panels, a cyan top lip, and dark red
 * reflector studs, like real road barriers.
 */
export function barrierTextures() {
  const W = 512,
    H = 170;
  const map = canvasTex(
    W,
    H,
    (c) => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#1d2e52');
      g.addColorStop(0.18, '#13213f');
      g.addColorStop(0.8, '#0c162c');
      g.addColorStop(1, '#070c18');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      // a pressed horizontal channel and fine brushed streaks
      c.fillStyle = 'rgba(0,0,0,.35)';
      c.fillRect(0, H * 0.46, W, H * 0.08);
      c.fillStyle = 'rgba(120,170,255,.12)';
      c.fillRect(0, H * 0.44, W, 2);
      let s = 3;
      const r = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      for (let i = 0; i < 500; i++) {
        c.fillStyle = `rgba(160,200,255,${0.02 + r() * 0.04})`;
        c.fillRect(r() * W, r() * H, 8 + r() * 40, 1);
      }
      // bolts at the panel corners
      c.fillStyle = 'rgba(140,170,220,.45)';
      for (const [x, y] of [
        [14, 14],
        [W - 14, 14],
        [14, H - 14],
        [W - 14, H - 14],
      ]) {
        c.beginPath();
        c.arc(x, y, 3.2, 0, 7);
        c.fill();
      }
      // the kick plate along the bottom
      c.fillStyle = '#05080f';
      c.fillRect(0, H * 0.88, W, H * 0.12);
    },
    true,
  );
  const emissive = canvasTex(
    W,
    H,
    (c) => {
      c.fillStyle = '#000';
      c.fillRect(0, 0, W, H);
      // seams between panels
      c.fillStyle = '#1fd8ff';
      c.fillRect(0, 0, 3, H);
      c.fillRect(W - 3, 0, 3, H);
      // top lip
      c.fillStyle = '#38f0ff';
      c.fillRect(0, 0, W, 5);
      // dark red reflector studs
      for (const x of [W * 0.25, W * 0.75]) {
        const gr = c.createRadialGradient(x, H * 0.5, 0, x, H * 0.5, 14);
        gr.addColorStop(0, '#c0101a');
        gr.addColorStop(0.55, '#7a0610');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gr;
        c.fillRect(x - 14, H * 0.5 - 14, 28, 28);
      }
    },
    true,
  );
  return { map, emissive };
}

// ------------------------------------------------------------------ fog-aware shader plumbing
const FOG_VERT_PARS = '#include <fog_pars_vertex>';
const FOG_VERT = '#include <fog_vertex>';
const FOG_FRAG_PARS = '#include <fog_pars_fragment>';
const OUT_FRAG = /* glsl */ `
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 #include <fog_fragment>`;

function shader(
  opts: {
    uniforms: Record<string, THREE.IUniform>;
    vertex: string;
    fragment: string;
  } & Partial<THREE.ShaderMaterialParameters>,
) {
  const { uniforms, vertex, fragment, ...rest } = opts;
  // Only the fog uniforms are cloned: merging ours too would copy the shared time/flash uniforms
  // and stop them updating every material at once.
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms },
    vertexShader: vertex,
    fragmentShader: fragment,
    fog: true,
    ...rest,
  });
}

// ------------------------------------------------------------------ road and ground
/**
 * Wet asphalt (`road`: the road ribbons; UV x across, UV y = metres along from station 0, so the lamp
 * reflections line up with the lamps) or the wet concrete of the city floor (`road`=false).
 * The road's grain is a real asphalt normal map: the damp surface glitters under the lamps and breaks up the
 * reflected city glow, while puddles stay mirror-flat. Worn wheel tracks and tar-edged repair patches are drawn
 * on top. `detail`=false drops the normal map (two texture reads a pixel) for phones.
 */
export function wetSurface(
  tex: { asphalt: THREE.Texture; asphaltN: THREE.Texture; concrete: THREE.Texture },
  road: boolean,
  detail = true,
) {
  return shader({
    defines: { ...(road ? { ROAD: 1 } : {}), ...(detail ? { DETAIL: 1 } : {}) },
    uniforms: {
      ...palUniforms(),
      uTime: U.time,
      uFlash: U.flash,
      uAsphalt: { value: tex.asphalt },
      uAsphaltN: { value: tex.asphaltN },
      uConcrete: { value: tex.concrete },
    },
    vertex: /* glsl */ `
   varying vec2 vUv;varying vec3 vWorld;
   ${FOG_VERT_PARS}
   void main(){
    vUv=uv;
    vec4 wp=modelMatrix*vec4(position,1.0);
    vWorld=wp.xyz;
    vec4 mvPosition=viewMatrix*wp;
    gl_Position=projectionMatrix*mvPosition;
    ${FOG_VERT}
   }`,
    fragment: /* glsl */ `
   uniform float uTime;uniform float uFlash;
   uniform sampler2D uAsphalt;uniform sampler2D uAsphaltN;uniform sampler2D uConcrete;
   uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uBlue;uniform vec3 uOrange;
   varying vec2 vUv;varying vec3 vWorld;
   ${NOISE_GLSL}
   ${FOG_FRAG_PARS}
   void main(){
    vec3 V=normalize(cameraPosition-vWorld);
    float pn=vnoise(vWorld.xz*0.045)*0.65+vnoise(vWorld.xz*0.17)*0.35;
    vec3 refl=vec3(0.0);
    vec3 Nm=vec3(0.0,1.0,0.0);
   #ifdef ROAD
    float lat=abs(vUv.x-0.5)*2.0;                          // 0 centre .. 1 edge
    float side=vUv.x>0.5?1.0:-1.0;
    // water gathers in the gutters and in the worn wheel tracks
    float wear=smoothstep(0.45,1.0,0.5+0.5*cos(vUv.x*25.13))*(0.55+0.45*vnoise(vec2(vUv.y*0.04,vUv.x*5.0)));
    float puddle=smoothstep(0.46,0.62,pn+smoothstep(0.80,1.0,lat)*0.16+wear*0.05);
    float wet=mix(0.55,1.0,puddle);                         // the whole road is damp, puddles are mirrors
    vec3 ta=texture2D(uAsphalt,vWorld.xz/2.3).rgb*2.0;
    float ag=clamp(1.0+2.2*(ta.g-1.0),0.25,2.2);            // the aggregate: pale stones in dark tar
    vec3 col=vec3(0.020,0.035,0.062)*ag*mix(1.0,0.55,puddle);
    col*=1.0-0.20*wear;                                     // polished dark by tyres
    // repair patches: a slightly different mix, outlined in tar
    vec2 pc=vec2(vUv.x*4.0,vUv.y/7.0);vec2 pid=floor(pc);
    float ph=h21(pid+3.1);
    vec2 pd=abs(fract(pc)-0.5)-vec2(0.16+0.26*h21(pid+5.7),0.14+0.30*h21(pid+8.3));
    float pm=max(pd.x,pd.y)*step(0.90,ph)+(1.0-step(0.90,ph));
    col*=1.0-0.17*step(pm,0.0)*(1.0-puddle);
    col*=1.0-0.5*smoothstep(0.03,0.0,abs(pm))*(1.0-puddle);
   #ifdef DETAIL
    vec2 nn=(texture2D(uAsphaltN,vWorld.xz/2.3).xy*2.0-1.0)+(texture2D(uAsphaltN,vWorld.xz/0.71+0.37).xy*2.0-1.0)*0.6;
    Nm=normalize(vec3(nn.x,1.0/(0.9*(1.0-puddle)+0.02),nn.y));
   #endif
    float i=floor(vUv.y/34.0);
    float lampSide=mod(i,2.0)<0.5?1.0:-1.0;                // matches the lamp placement in index.ts
    float along=fract(vUv.y/34.0)-0.5;
    float streak=exp(-along*along*18.0);
    vec3 lc=uOrange;                                       // every street lamp is orange
    float latGlow=smoothstep(0.55,1.0,lat)*step(0.0,side*lampSide);
    float fres=pow(1.0-clamp(dot(V,Nm),0.0,1.0),3.0);      // grazing angle = mirror-like
    // each grain of the asphalt that tilts toward you throws back a glint of the lamp
    float glint=pow(max(dot(normalize(V+vec3(0.0,1.0,0.0)),Nm),0.0),18.0);
    refl+=lc*streak*latGlow*(0.30+1.1*fres)*wet*0.65*(0.55+2.6*glint);
    refl+=uCyan*smoothstep(0.86,1.0,lat)*0.20*(0.4+fres)*(0.6+1.6*glint);   // curb light strips bleed onto the asphalt
    refl+=vec3(0.05,0.19,0.25)*glint*wet*(1.0-puddle)*0.55;                 // and of the glowing sky everywhere else
   #else
    float puddle=smoothstep(0.46,0.62,pn);
    float wet=mix(0.55,1.0,puddle);
    // poured concrete slabs with dark joints
    vec3 tc=texture2D(uConcrete,vWorld.xz/9.0).rgb*2.0;
    vec3 col=vec3(0.017,0.029,0.052)*clamp(1.0+1.7*(tc-1.0),0.3,2.0)*mix(1.0,0.55,puddle);
    vec2 sl=abs(fract(vWorld.xz/4.666667)-0.5);
    col*=1.0-0.6*smoothstep(0.486,0.5,max(sl.x,sl.y))*(1.0-puddle);
    vec2 g=abs(fract(vWorld.xz/14.0)-0.5);
    col+=uBlue*smoothstep(0.468,0.5,max(g.x,g.y))*0.22*(1.0-puddle);
    float fres=pow(1.0-clamp(V.y,0.0,1.0),3.0);
   #endif
    // the wet surface mirrors the glow of the city low down and the dark sky above
    vec3 R=reflect(-V,Nm);
    float ry=max(R.y,0.0);
    vec3 sky=mix(vec3(0.03,0.14,0.20),vec3(0.015,0.05,0.10),smoothstep(0.0,0.6,ry))+uGreen*0.035*exp(-ry*9.0);
    col=mix(col,sky,(0.10+0.42*puddle)*(0.3+fres));
    // raindrop ripples inside puddles
    vec2 rp=vWorld.xz/1.1;vec2 cid=floor(rp);vec2 cf=fract(rp)-0.5;
    float rs=h21(cid);vec2 off=(vec2(h21(cid+7.1),h21(cid+3.3))-0.5)*0.3;
    float rt=fract(uTime*1.1+rs*3.0);
    float rd=length(cf-off)*1.1;
    float ring=smoothstep(0.045,0.0,abs(rd-rt*0.42))*(1.0-rt)*(1.0-rt)*step(0.30,rs);
    refl+=uCyan*ring*puddle*0.40;
    col+=refl;
    col+=col*uFlash*4.0;
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`,
  });
}

/**
 * The slip zone (the sim's grip-loss strip): standing rainwater with dense ripples, a drifting oily
 * cyan/green sheen and orange lamp glints. Its edge is ragged like a real puddle but stays within the
 * strip, so what you see is where the grip drops. Orange warning hatching marks where it starts.
 * UV: x across (0..1), y along the whole strip (0..1); `uLen` is its length in metres.
 */
export function slickMaterial(len: number, width: number) {
  return shader({
    uniforms: { ...palUniforms(), uTime: U.time, uLen: { value: len }, uWid: { value: width } },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertex: /* glsl */ `
   varying vec2 vUv;varying vec3 vWorld;
   ${FOG_VERT_PARS}
   void main(){
    vUv=uv;vec4 wp=modelMatrix*vec4(position,1.0);vWorld=wp.xyz;
    vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;
    ${FOG_VERT}
   }`,
    fragment: /* glsl */ `
   uniform float uTime;uniform float uLen;uniform float uWid;uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uOrange;
   varying vec2 vUv;varying vec3 vWorld;
   ${NOISE_GLSL}
   ${FOG_FRAG_PARS}
   void main(){
    vec3 V=normalize(cameraPosition-vWorld);
    float fres=pow(1.0-clamp(V.y,0.0,1.0),2.5);
    // distance to the strip edge in metres, eaten into by noise so the edge is ragged
    float ex=min(vUv.x,1.0-vUv.x)*uWid,ey=min(vUv.y,1.0-vUv.y)*uLen;
    float edgeD=min(ex,ey);
    float n1=vnoise(vWorld.xz*0.35)*0.7+vnoise(vWorld.xz*1.3)*0.3;
    float inside=smoothstep(0.0,0.35,edgeD-n1*1.4);
    // water body: a dark mirror of the sky
    vec3 col=mix(vec3(0.004,0.016,0.034),vec3(0.02,0.09,0.13),fres);
    // oily sheen: thin drifting bands
    float sh=vnoise(vWorld.xz*vec2(0.6,0.22)+vec2(uTime*0.22,-uTime*0.08));
    float band=smoothstep(0.03,0.0,abs(fract(sh*4.0)-0.5)-0.44);
    col+=mix(uCyan,uGreen,sh)*band*(0.12+0.35*fres);
    // dense rain ripples
    vec2 rp=vWorld.xz/0.7;vec2 cid=floor(rp);vec2 cf=fract(rp)-0.5;
    float rs=h21(cid);vec2 off=(vec2(h21(cid+7.1),h21(cid+3.3))-0.5)*0.35;
    float rt=fract(uTime*1.4+rs*3.0);
    float ring=smoothstep(0.05,0.0,abs(length(cf-off)-rt*0.45))*(1.0-rt)*step(0.2,rs);
    col+=mix(uCyan,vec3(0.7,0.85,1.0),0.4)*ring*0.45;
    // orange lamp glints smeared toward the camera
    float gl=pow(vnoise(vec2(vWorld.x*0.25,vWorld.z*2.5)),6.0)*fres;
    col+=uOrange*gl*1.4;
    // orange warning hatching across the first few metres
    float hz=1.0-smoothstep(3.0,3.6,vUv.y*uLen);
    float stripe=step(0.5,fract((vUv.x*uWid+vUv.y*uLen)/1.6));
    vec3 hatch=mix(vec3(0.03,0.02,0.01),uOrange*0.9,stripe);
    float a=mix(0.86*inside,0.95*step(0.15,edgeD),hz);
    col=mix(col,hatch,hz);
    gl_FragColor=vec4(col,a);
    ${OUT_FRAG}
   }`,
  });
}

/** Deck/ceiling underside: dark navy with light bars across, so an underpass never reads as a black slab. */
export function undersideTexture() {
  return canvasTex(
    64,
    64,
    (c) => {
      c.fillStyle = '#050e22';
      c.fillRect(0, 0, 64, 64);
      // two long cyan light strips running along the road, with a soft glow, and faint cross ribs
      for (const x of [16, 48]) {
        const g = c.createLinearGradient(x - 7, 0, x + 7, 0);
        g.addColorStop(0, 'rgba(40,220,255,0)');
        g.addColorStop(0.5, 'rgba(90,245,255,.9)');
        g.addColorStop(1, 'rgba(40,220,255,0)');
        c.fillStyle = g;
        c.fillRect(x - 7, 0, 14, 64);
      }
      c.fillStyle = 'rgba(60,160,255,.22)';
      c.fillRect(0, 0, 64, 2);
    },
    true,
  );
}

// ------------------------------------------------------------------ buildings
// The city is two meshes built by skyline.ts, each with its own material, so no pixel pays for shading it
// does not use: the towers (walls, windows, roofs, roof plant) and the street level (shopfronts, canopies, signs).
// Per-vertex inputs, shared by both:
//  aUv   x metres along the wall, y height, z the wall's length (negative on the wall with the main entrance),
//        w the top of this part;
//  aData x seed (0..1), y zone (0 cyan-white, 1 green, 2 deep blue, 3 green+cyan), z kind*8+style, w a kind-specific
//        value (facades and podiums: the height their storeys start at, 0 = street level; signs: their base;
//        plain parts: 1 = a lit canopy).
// Kinds: 0 windowed facade, 1 podium, 2 plain (roof plant, ledges, canopies, masts), 3 neon sign.
// GF, BAY and the style table must match skyline.ts.
const CITY_VERT = /* glsl */ `
 attribute vec4 aUv;attribute vec4 aData;
 varying vec3 vWorld;varying vec3 vN;varying vec4 vF;varying vec4 vD;
 ${FOG_VERT_PARS}
 void main(){
  vec4 wp=modelMatrix*vec4(position,1.0);
  vWorld=wp.xyz;vN=normal;vF=aUv;vD=aData;
  vec4 mvPosition=viewMatrix*wp;
  gl_Position=projectionMatrix*mvPosition;
  ${FOG_VERT}
 }`;
const CITY_FRAG_PARS = /* glsl */ `
 uniform float uTime;uniform float uFlash;
 uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uBlue;uniform vec3 uOrange;uniform vec3 uRed;
 uniform sampler2D uConcrete;uniform sampler2D uBrick;
 varying vec3 vWorld;varying vec3 vN;varying vec4 vF;varying vec4 vD;
 ${NOISE_GLSL}
 ${FOG_FRAG_PARS}
 const float GF=6.4;
 const float BAY=7.2;`;
/** What every city pixel needs: its seed, kind and style, the view, the district's neon and the two detail textures. */
const CITY_FRAG_SETUP = /* glsl */ `
 float sd=floor(vD.x*4096.0+0.5)/4096.0;               // interpolation error would flip the hash per pixel
 float zone=vD.y;
 float ks=floor(vD.z+0.5);float kind=floor(ks/8.0+0.01);float style=ks-kind*8.0;
 float param=vD.w;
 vec3 N=normalize(vN);
 vec3 toCam=cameraPosition-vWorld;float d=length(toCam);vec3 V=toCam/d;
 float y=vWorld.y;
 float faceLen=abs(vF.z);
 bool roof=N.y>0.5;
 float hgt=clamp(y/130.0,0.0,1.0);
 float far=smoothstep(70.0,520.0,d);
 float zb=zone<0.5?-0.35:(zone<1.5?0.45:(zone<2.5?-0.55:0.15));
 float mixG=clamp(far*0.85+hgt*0.35+zb,0.0,1.0);
 vec3 neonC=mix(uCyan,uGreen,mixG);
 // Detail textures, in metres (sampled before any branch so their mip level is always defined).
 vec2 tuv=roof?vWorld.xz:vec2(vF.x,y);
 vec3 tc=texture2D(uConcrete,tuv/4.5).rgb*2.0;
 vec3 tb=texture2D(uBrick,tuv/1.9).rgb*2.0;
 // A dim key from the storm sky gives every block a lit side and a dark side; the street glows up the bases.
 float key=0.5+0.5*dot(N,vec3(-0.40,0.74,-0.54));
 float shade=mix(0.55,1.45,key);
 float street=exp(-max(y,0.0)/7.0);
 float streak=vnoise(vec2(vF.x*1.3,y*0.06+sd*30.0));    // rain streaks down the walls
 float fres=pow(1.0-max(dot(V,N),0.0),3.0);
 vec3 body=mix(vec3(0.012,0.026,0.060),vec3(0.024,0.054,0.105),hgt);
 vec3 stone=vec3(0.052,0.060,0.076)*tc;
 vec3 brickC=vec3(0.060,0.040,0.037)*tb;
 vec3 col;`;
const CITY_FRAG_END = /* glsl */ `
 col+=(col*2.0+body*5.0)*uFlash;
 gl_FragColor=vec4(col,1.0);
 #include <colorspace_fragment>
 #include <fog_fragment>`;
const cityUniforms = (t: { concrete: THREE.Texture; brick: THREE.Texture }) => ({
  ...palUniforms(),
  uTime: U.time,
  uFlash: U.flash,
  uConcrete: { value: t.concrete },
  uBrick: { value: t.brick },
});

/**
 * The towers: every wall above the shopfronts, the roofs and the roof plant. Facade styles: 0 glass curtain
 * wall, 1 ribbon windows, 2 concrete with punched windows, 3 vertical fins, 4 brick, 5 dark monolith. Windows
 * sit in whole bays centred on each wall, with solid piers at the corners and a parapet on top, so no wall ends
 * in half a window.
 */
export function buildingMaterial(tex: { concrete: THREE.Texture; brick: THREE.Texture }) {
  return shader({
    uniforms: cityUniforms(tex),
    vertex: CITY_VERT,
    fragment: /* glsl */ `
   ${CITY_FRAG_PARS}
   // window cell size (metres) and the window's rectangle inside its cell (x0,x1,y0,y1)
   void styleOf(float st,out vec2 cs,out vec4 wr){
    if(st<0.5){cs=vec2(2.3,3.1);wr=vec4(0.20,0.80,0.24,0.76);}
    else if(st<1.5){cs=vec2(1.7,3.5);wr=vec4(0.0,1.0,0.36,0.78);}
    else if(st<2.5){cs=vec2(3.0,3.3);wr=vec4(0.27,0.73,0.26,0.72);}
    else if(st<3.5){cs=vec2(1.5,3.6);wr=vec4(0.26,0.74,0.06,0.94);}
    else if(st<4.5){cs=vec2(2.7,3.2);wr=vec4(0.30,0.70,0.24,0.70);}
    else{cs=vec2(2.0,3.4);wr=vec4(0.06,0.94,0.08,0.92);}
   }
   void main(){
    ${CITY_FRAG_SETUP}
    if(kind>1.5){
     // ---- roof plant, ledges, masts
     col=vec3(0.040,0.048,0.064)*tc*shade*(0.85+0.3*streak)+neonC*0.05*street;
    }else if(roof){
     col=body*1.5*mix(vec3(1.0),tc,0.55)*(0.8+0.4*key)+uCyan*0.02;
    }else{
     // ---- walls
     bool pod=kind>0.5;
     bool onStreet=param<0.5;
     float base=max(param,GF);
     vec2 cs;vec4 wr;
     if(pod){cs=vec2(3.6,4.2);wr=vec4(0.22,0.78,0.14,0.80);}else styleOf(style,cs,wr);
     vec3 wall;float holes=0.55;
     if(pod){wall=style>3.5?brickC:stone;holes=1.0;}
     else if(style<0.5)wall=body;
     else if(style<1.5)wall=body*1.2*mix(vec3(1.0),tc,0.6);
     else if(style<2.5){wall=vec3(0.046,0.055,0.072)*tc;holes=1.0;}
     else if(style<3.5)wall=body*0.85;
     else if(style<4.5){wall=brickC;holes=1.0;}
     else wall=vec3(0.005,0.011,0.026);
     wall*=mix(0.8,1.25,key)*(0.84+0.32*streak);
     col=wall+neonC*0.07*street;
     if(!onStreet||y>=GF){
      // whole bays, centred on the wall, with solid piers at the corners and a parapet on top
      float nx=max(1.0,floor((faceLen-1.0)/cs.x+0.01));
      float margin=(faceLen-nx*cs.x)*0.5;
      vec2 cell=vec2((vF.x-margin)/cs.x,(y-base)/cs.y);
      vec2 id=floor(cell),f=fract(cell);
      float rows=floor((vF.w-base-0.7)/cs.y+0.02);
      float inY=step(0.0,cell.y)*step(cell.y,rows);
      float inside=step(0.0,cell.x)*step(cell.x,nx)*inY;
      float win=inside*step(wr.x,f.x)*step(f.x,wr.y)*step(wr.z,f.y)*step(f.y,wr.w);
      vec2 lid=(style>0.5&&style<1.5&&!pod)?vec2(floor(id.x/3.0),id.y):id;   // ribbon windows light up an office at a time
      float hc=h21(lid+sd*91.7);
      float hr=h21(vec2(id.y*1.3,sd*57.0));               // whole floors tend to be lit together
      float h=hc*0.55+hr*0.45;
      float litFrac=(0.28+0.40*fract(sd*7.13))*((style>4.5&&!pod)?0.42:1.0);
      float lit=step(1.0-litFrac,h);
      float fl=h21(lid+vec2(3.7,sd*5.0));
      float flick=fl>0.985?(0.55+0.45*sin(uTime*(0.35+fl*0.6)+fl*40.0)):1.0;   // slow, gentle flicker
      vec3 wc=neonC;
      float h2=h21(lid*1.7+sd*13.0);
      if(h2<0.30)wc=mix(wc,uBlue*2.4,0.8);
      if(hc>0.996)wc=uOrange*1.1;                        // the rare orange window
      float fw=max(fwidth(cell.x),fwidth(cell.y));
      float aa=smoothstep(0.30,0.85,fw);
      float area=(wr.y-wr.x)*(wr.w-wr.z);
      // unlit glass is a dark pane with a sheen of sky at grazing angles
      vec3 glass=vec3(0.004,0.010,0.022)+vec3(0.02,0.09,0.12)*fres*0.7;
      col=mix(col,glass,win*holes*(1.0-aa));
      float m=mix(win*lit*flick,inside*litFrac*area*1.15,aa);
      col+=wc*m*(0.62+0.30*hc);
      col+=wc*lit*0.025*inside;
      float near=(1.0-aa)*inY;
      if(pod){
       col+=stone*0.35*smoothstep(0.06,0.0,f.y)*near;      // string courses
       col*=1.0-0.75*smoothstep(0.035,0.0,abs(f.x-0.5))*win*(1.0-aa);   // each opening is a pair of tall lights
      }else if(style<0.5){
       // floor lines and mullions give the curtain wall structure
       col+=uBlue*(smoothstep(0.05,0.0,f.y)*0.5+smoothstep(0.03,0.0,f.x)*0.25)*0.55*near;
      }else if(style<1.5){
       col+=uBlue*smoothstep(0.03,0.0,abs(f.y-wr.z))*0.35*near;
       col*=1.0-0.5*smoothstep(0.03,0.0,min(f.x,1.0-f.x)-0.02)*win*(1.0-aa);
      }else if(style<2.5||(style>3.5&&style<4.5)){
       // a sill under each window catches the light
       col+=vec3(0.035,0.045,0.060)*step(wr.x-0.03,f.x)*step(f.x,wr.y+0.03)*smoothstep(0.035,0.0,abs(f.y-wr.z+0.035))*inside*(1.0-aa);
      }else if(style<3.5){
       float fin=1.0-smoothstep(0.07,0.12,min(f.x,1.0-f.x));
       col=mix(col,vec3(0.050,0.072,0.105)*mix(0.7,1.5,key),fin*near*step(0.0,cell.x)*step(cell.x,nx));
      }else{
       // light bands every few floors and a light strip up each corner
       float led=step(6.5,mod(id.y+floor(sd*7.0),7.0))*step(f.y,0.08)*inY;
       col+=neonC*led*0.9*(1.0-aa*0.6);
       col+=neonC*smoothstep(0.32,0.06,min(vF.x,faceLen-vF.x))*0.75*step(GF,y);
      }
      float roofLine=smoothstep(0.45,0.0,vF.w-y)*step(0.5,fract(sd*3.1));
      col+=mix(uCyan,uGreen,hgt)*roofLine*0.75;
     }else{
      // the foot of a far tower (never seen from the road): a dark base with the glow of its shops
      col=wall*0.8+neonC*(0.06+0.10*step(y,4.2)*step(0.6,y));
     }
    }
    ${CITY_FRAG_END}
   }`,
  });
}

/**
 * Street level: the shopfronts and lobbies of the blocks near the road, their canopies and the neon signs.
 * Every wall is a row of bays set between stone or brick piers with a lamp on each pier. You look INTO each
 * shop: its back wall (shelves, a counter, a strip light) sits 3 m behind the glass and shifts as you pass.
 * The wall that faces the road has the lobby, under the entrance canopy.
 */
export function streetMaterial(tex: { concrete: THREE.Texture; brick: THREE.Texture }) {
  return shader({
    uniforms: cityUniforms(tex),
    vertex: CITY_VERT,
    fragment: /* glsl */ `
   ${CITY_FRAG_PARS}
   void main(){
    ${CITY_FRAG_SETUP}
    if(kind>2.5){
     // ---- neon sign: a glowing frame round a mosaic of lit blocks (abstract: no letters)
     float h0=param,sh=max(0.5,vF.w-h0);
     float hs=fract(sd*17.3);
     vec3 sc=hs<0.38?uCyan:(hs<0.62?uGreen:(hs<0.82?uOrange:(hs<0.93?uRed*1.9:uBlue*2.6)));
     if(roof||faceLen<0.7){col=vec3(0.02,0.03,0.045)+sc*0.22;}
     else{
      vec2 q=vec2(vF.x,y-h0);
      float cellS=faceLen<2.2?faceLen*0.5:sh/4.0;
      vec2 gc=q/cellS;vec2 gi=floor(gc),gf=fract(gc);
      float inner=step(0.28,q.x)*step(q.x,faceLen-0.28)*step(0.28,q.y)*step(q.y,sh-0.28);
      float bit=step(0.42,h21(gi+sd*23.0));
      float blk=step(0.14,gf.x)*step(gf.x,0.86)*step(0.14,gf.y)*step(gf.y,0.86);
      float fl=fract(sd*9.7)>0.8?(0.72+0.28*step(0.5,fract(uTime*0.7+sd*5.0))):1.0;   // the odd faulty tube
      col=vec3(0.010,0.014,0.024)+sc*(bit*blk*inner*1.1+(1.0-inner)*0.85)*fl+sc*0.05;
     }
    }else if(kind>1.5){
     // ---- canopies and the undersides of skybridges
     col=vec3(0.040,0.048,0.064)*tc*shade*(0.85+0.3*streak)+neonC*0.05*street;
     if(N.y<-0.5){
      // the underside: rows of downlights
      vec2 g=fract(vWorld.xz/1.15)-0.5;
      float spot=smoothstep(0.24,0.06,length(g));
      col=vec3(0.030,0.040,0.056)+mix(uCyan,vec3(1.0),0.6)*(spot*0.85+0.10);
     }else if(!roof){
      col+=neonC*0.85;                                     // its edge is a light strip
     }
    }else{
     // ---- shopfronts and lobbies between piers
     bool bricky=(style>3.5&&style<4.5);
     vec3 gw=(bricky?brickC:stone)*mix(0.8,1.25,key)*(0.86+0.28*streak);
     gw*=0.5+0.5*smoothstep(0.0,0.8,y);                      // the wet, dark plinth
     gw+=neonC*0.05*exp(-y/3.0);
     float nb=floor((faceLen-1.6)/BAY+0.001);
     float m0=(faceLen-nb*BAY)*0.5;
     float bx=(vF.x-m0)/BAY;float si=floor(bx);float sx=fract(bx);
     float inB=step(0.5,nb)*step(0.0,bx)*step(bx,nb);
     // a lamp on every pier, and the pool it throws down the stone
     float bnd=clamp(floor(bx+0.5),0.0,nb);
     vec2 lp=vec2((bx-bnd)*BAY,y-3.35);
     float lampOn=step(0.5,nb);
     float pool=exp(-(lp.x*lp.x*2.2+lp.y*lp.y*0.32))*step(y,3.45)*lampOn;
     gw+=(gw*5.0+uOrange*0.05)*pool;
     gw+=uOrange*1.5*smoothstep(0.17,0.07,length(lp*vec2(1.0,0.55)))*lampOn;
     // the cornice over the shops
     gw*=1.0+0.9*smoothstep(0.5,0.42,GF-y);
     col=gw;
     float pier=0.62/BAY;
     float ox=(sx-pier)/(1.0-2.0*pier);
     float W=BAY-1.24;
     if(inB>0.5&&ox>0.0&&ox<1.0&&y<5.05){
      float gxm=ox*W;
      float ks2=h21(vec2(si,sd*31.0));
      bool lobby=vF.z<-0.5&&abs(si-floor(nb*0.5))<0.5;
      vec3 sc=ks2<0.45?uCyan:(ks2<0.70?uOrange:(ks2<0.82?uGreen:uRed*1.4));
      if(lobby)sc=mix(uCyan,vec3(1.0),0.5);
      bool shut=!lobby&&h21(vec2(si,sd*11.0+3.0))<0.2;       // closed for the night
      float gtop=lobby?4.95:3.95;
      vec3 shop=vec3(0.010,0.014,0.022);                     // frames, stall riser
      float frame=step(0.09,gxm)*step(gxm,W-0.09)*step(lobby?0.12:0.5,y)*step(y,gtop);
      if(y>gtop+0.1){
       // the sign band over the shop: a backlit row of blocks
       float gi=floor(gxm/0.46),gf=fract(gxm/0.46);
       float inS=step(W*0.16,gxm)*step(gxm,W*0.84)*step(4.28,y)*step(y,4.84);
       float bit=step(0.36,h21(vec2(gi,si+sd*19.0)));
       shop=vec3(0.014,0.018,0.030)+sc*bit*step(0.16,gf)*step(gf,0.84)*inS*(shut?0.25:0.95)+sc*0.03;
      }else if(shut){
       // a rolled shutter with a little light leaking under it
       float slat=0.5+0.5*sin(y*20.0);
       shop=mix(shop,vec3(0.022,0.030,0.046)*(0.6+0.6*slat)+sc*0.22*smoothstep(0.7,0.4,y),frame);
      }else{
       // look into the room: its back wall is 3 m behind the glass and shifts as you pass
       vec3 T=vec3(N.z,0.0,-N.x);
       float vn=max(dot(V,N),0.28);
       vec2 q=vec2(gxm,y)-vec2(dot(V,T),V.y)/vn*3.0;
       float inRoom=step(0.0,q.x)*step(q.x,W)*step(0.0,q.y)*step(q.y,gtop+0.3);
       vec3 back;
       if(lobby){
        // panelled wall, a lit reception desk, a bright ceiling
        float panel=0.75+0.25*step(0.5,fract(q.x/0.9));
        back=sc*0.20*panel;
        back+=uOrange*0.55*step(abs(q.x-W*0.5),1.5)*step(q.y,1.15)*step(0.25,q.y);
        back+=sc*0.55*smoothstep(gtop-0.9,gtop,q.y);
       }else{
        // shelves of stock, a counter, a strip light
        vec2 shf=floor(q/vec2(0.85,0.7));
        float stock=h21(shf+si*7.0+sd*3.0);
        back=sc*(0.07+0.26*stock*step(0.8,q.y));
        back+=sc*0.5*smoothstep(3.3,3.9,q.y);
       }
       vec3 room=mix(sc*0.045,back,inRoom)*(0.8+0.3*h21(vec2(si,7.0)));
       // glazing bars; the lobby has a pair of doors in the middle
       float bars=lobby?smoothstep(0.02,0.0,abs(abs(ox-0.5)-0.13)-0.006)+smoothstep(0.02,0.0,abs(ox-0.5)-0.004)*step(y,2.6)+smoothstep(0.05,0.0,abs(y-2.65))
                       :smoothstep(0.03,0.0,abs(fract(ox*3.0)-0.5)-0.47)+smoothstep(0.05,0.0,abs(y-2.9))*0.7;
       room*=1.0-clamp(bars,0.0,1.0)*0.8;
       room+=vec3(0.02,0.08,0.11)*fres*0.5;                  // the street reflected in the glass
       // the glass sits back in the wall: shade under the head and beside the piers
       float rec=smoothstep(0.0,0.45,gxm)*smoothstep(0.0,0.45,W-gxm)*smoothstep(gtop,gtop-0.6,y);
       room*=0.5+0.5*rec;
       shop=mix(shop,room,frame);
      }
      shop+=sc*smoothstep(0.07,0.0,abs(y-(gtop+0.05)))*0.9*(shut?0.2:1.0);   // light strip under the sign band
      col=shop;
     }
    }
    ${CITY_FRAG_END}
   }`,
  });
}

/** The colour the building shader gives a neon sign with this seed (for its halo). */
export function signColor(seed: number): THREE.Color {
  const sd = Math.floor(seed * 4096 + 0.5) / 4096,
    hs = (sd * 17.3) % 1;
  return hs < 0.38
    ? PAL.cyan
    : hs < 0.62
      ? PAL.green
      : hs < 0.82
        ? PAL.orange
        : hs < 0.93
          ? PAL.red.clone().multiplyScalar(1.9)
          : PAL.blue.clone().multiplyScalar(2.6);
}

// ------------------------------------------------------------------ sky
export function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uFlash: U.flash, uHorizon: { value: PAL.fog }, uGreen: { value: PAL.green } },
    vertexShader: /* glsl */ `
   varying vec3 vDir;
   void main(){
    vDir=normalize(position);
    vec4 p=modelViewMatrix*vec4(position,1.0);
    gl_Position=projectionMatrix*p;
    gl_Position.z=gl_Position.w*0.99999;
   }`,
    fragmentShader: /* glsl */ `
   uniform float uFlash;uniform vec3 uHorizon;uniform vec3 uGreen;
   varying vec3 vDir;
   void main(){
    vec3 d=normalize(vDir);
    float up=clamp(d.y,0.0,1.0);
    vec3 zenith=vec3(0.002,0.006,0.020);
    vec3 c=mix(uHorizon,zenith,pow(up,0.45));
    c+=uGreen*0.020*exp(-up*14.0);                       // faint glow of the city on the cloud base
    c+=vec3(0.25,0.45,0.55)*uFlash*(0.25+0.75*exp(-up*3.0));
    gl_FragColor=vec4(c,1.0);
    #include <colorspace_fragment>
   }`,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
}

// ------------------------------------------------------------------ rain
/** Thousands of streaks in one draw call, animated entirely on the GPU, leaning with the camera's speed. */
export function rainSystem(count: number) {
  const rnd = new Float32Array(count * 2 * 4),
    end = new Float32Array(count * 2),
    pos = new Float32Array(count * 2 * 3);
  let s = 12345;
  const r = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const a = r(),
      b = r(),
      c = r(),
      d = r();
    for (let k = 0; k < 2; k++) {
      rnd.set([a, b, c, d], (i * 2 + k) * 4);
      end[i * 2 + k] = k;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 4));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  // uSlope = horizontal metres per metre of fall (a steady wind plus a lean against the camera's speed).
  // uDrift integrates that slope over time, so changing the slope never makes drops jump.
  const uniforms = {
    ...palUniforms(),
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uSlope: { value: new THREE.Vector3() },
    uDrift: { value: new THREE.Vector3() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
   uniform float uTime;uniform vec3 uCam;uniform vec3 uSlope;uniform vec3 uDrift;
   uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uOrange;
   attribute vec4 aRnd;attribute float aEnd;
   varying float vA;varying vec3 vTint;
   void main(){
    vec3 box=vec3(70.0,44.0,70.0);
    float speed=28.0+aRnd.w*14.0;
    vec3 p=vec3(aRnd.x*box.x+uDrift.x*speed,aRnd.y*box.y-uTime*speed,aRnd.z*box.z+uDrift.z*speed);
    p=mod(p-uCam+box*0.5,box)-box*0.5+uCam;
    float len=1.1+aRnd.w*1.0;
    vec3 dir=normalize(vec3(uSlope.x,-1.0,uSlope.z));
    vec3 pe=p+dir*len*aEnd;
    gl_Position=projectionMatrix*viewMatrix*vec4(pe,1.0);
    float d=length(pe-uCam);
    vA=(0.10+0.55*aEnd)*smoothstep(58.0,10.0,d)*smoothstep(0.0,2.5,d);
    // streaks catch the colour of the neon pool they fall through
    vec2 cell=floor(pe.xz/26.0);
    float h=fract(sin(dot(cell,vec2(12.9898,78.233)))*43758.5453);
    vec3 pool=h<0.78?uCyan:(h<0.96?uGreen:uOrange);
    vTint=mix(vec3(0.62,0.82,0.95),pool,0.42);
   }`,
    fragmentShader: /* glsl */ `
   varying float vA;varying vec3 vTint;
   void main(){
    gl_FragColor=vec4(vTint,vA);
    #include <colorspace_fragment>
   }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const lines = new THREE.LineSegments(g, mat);
  lines.frustumCulled = false;
  lines.renderOrder = 8;
  lines.name = 'rain';
  return { lines, uniforms };
}

// ------------------------------------------------------------------ halos (stand-in for bloom)
/** Soft additive glows on lamps, signals and the gate: all of them in one draw call. */
export function haloPoints(
  items: Array<{ x: number; y: number; z: number; color: THREE.Color; size: number; blink?: number }>,
) {
  const pos = new Float32Array(items.length * 3),
    col = new Float32Array(items.length * 3),
    size = new Float32Array(items.length),
    blink = new Float32Array(items.length);
  items.forEach((it, i) => {
    pos.set([it.x, it.y, it.z], i * 3);
    col.set([it.color.r, it.color.g, it.color.b], i * 3);
    size[i] = it.size;
    blink[i] = it.blink ?? 0;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aBlink', new THREE.BufferAttribute(blink, 1));
  const uniforms = { uPR: { value: 1 }, uTime: U.time, uFlash: U.flash, uFogDensity: { value: FOG_DENSITY } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
   uniform float uPR;uniform float uFogDensity;uniform float uTime;
   attribute vec3 aColor;attribute float aSize;attribute float aBlink;
   varying vec3 vCol;varying float vFade;
   void main(){
    vec4 mv=modelViewMatrix*vec4(position,1.0);
    float d=max(-mv.z,1.0);
    gl_PointSize=clamp(aSize*uPR*520.0/d,2.0,260.0*uPR);
    gl_Position=projectionMatrix*mv;
    float f=d*uFogDensity;
    vFade=exp(-f*f)*smoothstep(1.0,6.0,d);
    // aBlink > 0: a slow aircraft-warning blink, phase-shifted per light
    if(aBlink>0.0)vFade*=0.08+0.92*step(fract(uTime*0.55+aBlink),0.22);
    vCol=aColor;
   }`,
    fragmentShader: /* glsl */ `
   varying vec3 vCol;varying float vFade;
   void main(){
    float r=length(gl_PointCoord-0.5)*2.0;
    float a=pow(clamp(1.0-r,0.0,1.0),2.2);
    gl_FragColor=vec4(vCol*a*vFade,1.0);
    #include <colorspace_fragment>
   }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = 7;
  points.name = 'halos';
  return { points, uniforms };
}

/** The droplet on the gate: a glossy teal body with a bright rim and a slow travelling highlight. */
export function dropletMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...palUniforms(), uTime: U.time },
    vertexShader: /* glsl */ `
   varying vec3 vN;varying vec3 vW;
   void main(){
    vN=normalize(normalMatrix*normal);
    vec4 wp=modelMatrix*vec4(position,1.0);vW=wp.xyz;
    gl_Position=projectionMatrix*viewMatrix*wp;
   }`,
    fragmentShader: /* glsl */ `
   uniform float uTime;uniform vec3 uCyan;uniform vec3 uGreen;
   varying vec3 vN;varying vec3 vW;
   void main(){
    vec3 n=normalize(vN);
    float f=pow(1.0-abs(n.z),2.0);
    float hl=smoothstep(0.92,1.0,sin(vW.y*0.9-uTime*1.4+n.x*3.0)*0.5+0.5);
    vec3 col=mix(vec3(0.0,0.20,0.26),uCyan*1.5,f)+uGreen*hl*0.35+uCyan*0.18;
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
   }`,
    toneMapped: false,
    fog: false,
  });
}

// ------------------------------------------------------------------ plain emissive / dark bodies
/** Unlit saturated neon (not tone-mapped, so cyan stays cyan under the ACES curve). */
export function neon(color: THREE.Color, intensity = 1) {
  return new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(intensity), toneMapped: false });
}
/** Dark lacquered navy for rails, pillars and towers: lit only by the scene lights. */
export function darkBody(color = 0x0a1630, roughness = 0.35, metalness = 0.5, emissive = 0x000000) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: 1 });
}

// ------------------------------------------------------------------ alley facades and sidewalks
/**
 * The backs of the buildings lining the service alley (a ribbon wall with UV in metres: x along,
 * y up). Lit windows above, a band of abstract murals at street level (no letters), drainpipes and
 * small wall lamps. `side` flips the mural pattern so the two walls differ.
 */
export function facadeMaterial(
  side: number,
  graffiti: THREE.Texture,
  brick: { brick: THREE.Texture; brickN: THREE.Texture },
  grafStart = 0,
  forceBrick = false,
) {
  return shader({
    uniforms: {
      ...palUniforms(),
      uTime: U.time,
      uFlash: U.flash,
      uSide: { value: side },
      uGraf: { value: graffiti },
      uGrafStart: { value: grafStart },
      uBrick: { value: forceBrick ? 1 : 0 },
      uBrickT: { value: brick.brick },
      uBrickN: { value: brick.brickN },
    },
    side: THREE.DoubleSide,
    vertex: /* glsl */ `
   varying vec2 vM;varying vec3 vWorld;
   ${FOG_VERT_PARS}
   void main(){
    vM=uv;vec4 wp=modelMatrix*vec4(position,1.0);vWorld=wp.xyz;
    vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;
    ${FOG_VERT}
   }`,
    fragment: /* glsl */ `
   uniform float uTime;uniform float uFlash;uniform float uSide;uniform sampler2D uGraf;uniform float uGrafStart;uniform float uBrick;
   uniform sampler2D uBrickT;uniform sampler2D uBrickN;
   uniform vec3 uCyan;uniform vec3 uGreen;uniform vec3 uBlue;uniform vec3 uOrange;uniform vec3 uRed;
   varying vec2 vM;varying vec3 vWorld;
   ${NOISE_GLSL}
   ${FOG_FRAG_PARS}
   // real brick, dark and rain-streaked, damper toward the ground
   vec3 brickCol(vec3 t,float x,float y){
    vec3 ob=vec3(0.064,0.042,0.038)*t;
    float streak=vnoise(vec2(x*1.7,y*0.08))*smoothstep(22.0,8.0,y);
    ob*=0.75+0.35*streak;
    ob*=0.7+0.3*smoothstep(0.0,3.0,y);
    return ob;
   }
   void main(){
    float x=vM.x,y=vM.y;
    // sampled before any branch so the mip level is always defined
    vec3 bt=texture2D(uBrickT,vM/1.9).rgb*2.0;
    vec3 bn=texture2D(uBrickN,vM/1.9).xyz*2.0-1.0;
    // The left wall's front faces point into the alley, the right wall's back faces do. The outer faces,
    // seen from elsewhere on the lap, are plain dark brick with rain streaks.
    bool inner=uBrick<0.5&&((uSide>0.0)==gl_FrontFacing);
    if(!inner){
     vec3 ob=brickCol(bt,x,y);
     ob+=uCyan*smoothstep(0.25,0.0,abs(y-21.4))*0.5;           // keep the cornice line
     ob+=ob*uFlash*4.0;
     gl_FragColor=vec4(ob,1.0);
     #include <colorspace_fragment>
     #include <fog_fragment>
     return;
    }
    vec3 col=mix(vec3(0.014,0.026,0.058),vec3(0.022,0.040,0.080),smoothstep(0.0,22.0,y));
    // brick-ish courses
    float course=smoothstep(0.04,0.0,abs(fract(y/0.9)-0.5)-0.46);
    col+=vec3(0.01,0.02,0.04)*course;
    float bay=floor(x/9.0),bx=fract(x/9.0);
    // windows from the second floor up
    if(y>7.0){
     vec2 cell=vec2(x/2.6,(y-7.0)/3.2);vec2 id=floor(cell),f=fract(cell);
     float h=h21(id+uSide*17.0);
     float win=step(0.2,f.x)*step(f.x,0.8)*step(0.22,f.y)*step(f.y,0.78);
     vec3 wc=h<0.55?uCyan:(h<0.8?uBlue*2.2:(h<0.95?uGreen:uOrange));
     float lit=step(0.5,h21(id*1.3+uSide*5.0));
     col+=wc*win*lit*0.55+wc*win*0.03;
     // fire-escape landings every few floors
     float land=step(0.94,fract((y-7.0)/9.6))*step(0.30,bx)*step(bx,0.70);
     col=mix(col,vec3(0.01,0.015,0.03),land);
     col+=uCyan*land*smoothstep(0.98,1.0,fract((y-7.0)/9.6))*0.25;
    }
    // street-level graffiti: the generated mural texture (24.8 m x 6.2 m per repeat), offset per wall
    if(y<6.4){
     float top=smoothstep(6.4,6.0,y);
     vec3 g=texture2D(uGraf,vec2(x/24.8+uSide*0.37,clamp(y/6.4,0.0,1.0))).rgb*0.85;
     float paint=smoothstep(uGrafStart,uGrafStart+4.0,x);      // murals only once you are inside the alley
     col=mix(col,mix(brickCol(bt,x,y),g*(0.55+0.45*bt.g),paint),top);          // paint over brick: the courses show through
    }
    // drainpipes and wall lamps with a glow pool
    float pipe=smoothstep(0.12,0.04,abs(bx-0.04)*9.0);
    col=mix(col,vec3(0.03,0.05,0.09),pipe);
    vec2 lp=vec2((bx-0.5)*9.0,y-6.8);
    float lamp=smoothstep(0.35,0.15,length(lp*vec2(1.0,2.0)));
    float pool=exp(-dot(lp,lp)*0.12)*step(y,6.8);
    // the lamp rakes across the brick: courses facing it catch the light
    float rake=clamp(dot(normalize(vec3(bn.xy*1.6,bn.z)),normalize(vec3(-lp.x,-lp.y,1.6))),0.0,1.0);
    col+=uOrange*lamp*1.6+uOrange*pool*0.18*(0.35+1.3*rake);
    // cornice light at the top
    col+=uCyan*smoothstep(0.25,0.0,abs(y-21.4))*0.8;
    col+=col*uFlash*4.0;
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`,
  });
}

/**
 * The pavement round every block (an instanced slab `walk` metres wider than the building all round): real
 * paving stones under a wet sheen, a granite kerb with a lit line on its face, a dark line where the wall meets
 * the ground, and the light of the shopfronts spilling out across the wet stones bay by bay.
 */
export function sidewalkMaterial(paving: THREE.Texture, walk = 2.5) {
  return shader({
    uniforms: { ...palUniforms(), uTime: U.time, uFlash: U.flash, uPaving: { value: paving }, uWalk: { value: walk } },
    vertex: /* glsl */ `
   uniform float uWalk;
   varying vec3 vWorld;varying vec3 vN;varying vec2 vUv;varying vec2 vLocal;varying vec2 vHalf;
   ${FOG_VERT_PARS}
   void main(){
    vUv=uv;vN=normal;
    vec2 sc=vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[2].xyz));
    vLocal=position.xz*sc;                                   // metres from the block's centre, in its own axes
    vHalf=sc*0.5-uWalk;                                      // half the building's footprint
    vec4 wp=modelMatrix*instanceMatrix*vec4(position,1.0);vWorld=wp.xyz;
    vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;
    ${FOG_VERT}
   }`,
    fragment: /* glsl */ `
   uniform float uTime;uniform float uFlash;uniform float uWalk;uniform vec3 uCyan;uniform vec3 uBlue;uniform vec3 uOrange;
   uniform sampler2D uPaving;
   varying vec3 vWorld;varying vec3 vN;varying vec2 vUv;varying vec2 vLocal;varying vec2 vHalf;
   ${NOISE_GLSL}
   ${FOG_FRAG_PARS}
   void main(){
    vec3 V=normalize(cameraPosition-vWorld);
    float fres=pow(1.0-clamp(V.y,0.0,1.0),3.0);
    vec3 tp=texture2D(uPaving,vWorld.xz/3.4).rgb*2.0;
    vec3 col=vec3(0.034,0.047,0.072)*tp;
    col+=vec3(0.02,0.07,0.10)*fres*0.6*(0.5+0.5*tp.g);        // wet sheen
    if(vN.y>0.5){
     vec2 q=abs(vLocal)-vHalf;
     float dw=max(q.x,q.y);                                   // metres out from the building's wall
     float out_=step(0.0,dw);
     float run=q.x>q.y?vLocal.y:vLocal.x;                     // metres along that wall
     float bay=h21(vec2(floor(run/7.2),q.x>q.y?sign(vLocal.x):3.0*sign(vLocal.y)));
     vec3 lc=bay<0.5?mix(uCyan,vec3(1.0),0.45):(bay<0.78?uOrange:uCyan);
     col+=lc*exp(-dw*0.85)*out_*(0.035+0.085*bay)*(0.55+1.6*fres)*(0.6+0.4*tp.g);
     col*=1.0-0.55*smoothstep(0.30,0.0,abs(dw));              // where the wall meets the ground
     col=mix(col,vec3(0.052,0.062,0.082)*(0.7+0.3*tp.g),smoothstep(uWalk-0.34,uWalk-0.30,dw));   // the kerb stone
    }else{
     col=vec3(0.02,0.03,0.05)+uCyan*0.35*step(0.55,vUv.y);    // kerb face with a light line
    }
    col+=col*uFlash*4.0;
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`,
  });
}

/**
 * A wall of graffiti, generated (no image files, nothing copied): brick under layered spray clouds,
 * bold black-outlined wildstyle shapes with arrow tips and highlights (abstract, no readable letters),
 * drips, splatter, bubble loops and thin tag scribbles. 4:1 so one repeat covers 24.8 m x 6.2 m.
 */
export function graffitiTexture() {
  const W = 2048,
    H = 512;
  let s = 1234;
  const r = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pal = ['#ff2e88', '#ffd400', '#00d9ff', '#ff7a00', '#8a2be2', '#22e07a', '#ff4040', '#3a6bff', '#ffffff'];
  const pick = () => pal[Math.floor(r() * (pal.length - 1))];
  return canvasTex(
    W,
    H,
    (c) => {
      // brick
      c.fillStyle = '#3a2b2e';
      c.fillRect(0, 0, W, H);
      for (let y = 0; y < H; y += 22)
        for (let x = (y / 22) % 2 ? -24 : 0; x < W; x += 48) {
          const v = 40 + r() * 30;
          c.fillStyle = `rgb(${v + 18},${v},${v})`;
          c.fillRect(x + 2, y + 2, 44, 18);
        }
      // big soft spray clouds
      for (let i = 0; i < 70; i++) {
        const x = r() * W,
          y = r() * H,
          rad = 60 + r() * 180;
        const g = c.createRadialGradient(x, y, 0, x, y, rad);
        const col = pick();
        g.addColorStop(0, col);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.globalAlpha = 0.55 + r() * 0.35;
        c.fillStyle = g;
        c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      c.globalAlpha = 1;
      // background fills
      for (let i = 0; i < 18; i++) {
        c.fillStyle = pick();
        c.globalAlpha = 0.45 + r() * 0.35;
        c.beginPath();
        const x = r() * W,
          y = r() * H;
        c.ellipse(x, y, 30 + r() * 120, 20 + r() * 70, r() * 3, 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      // wildstyle pieces: chains of thick strokes, black outline, bright fill, white highlight, arrow tips
      const piece = (x0: number, y0: number, w: number, h: number) => {
        const fill = pick(),
          fill2 = pick();
        const strokes: Array<Array<[number, number]>> = [];
        const n = 3 + Math.floor(r() * 2);
        for (let k = 0; k < n; k++) {
          // each "letter": a tall bowed stem plus one swooping cross-stroke, leaning together like wildstyle
          const cx = x0 + ((k + 0.5) * w) / n,
            lean = (((r() - 0.3) * w) / n) * 0.5;
          const stem: Array<[number, number]> = [
            [cx - lean, y0 + h * 0.12],
            [cx + (((r() - 0.5) * w) / n) * 0.7, y0 + h * 0.5],
            [cx + lean, y0 + h * 0.9],
          ];
          const a = r() * Math.PI * 2,
            R = (w / n) * 0.42;
          const cross: Array<[number, number]> = [
            [cx - Math.cos(a) * R, y0 + h * (0.3 + r() * 0.3)],
            [cx + (r() - 0.5) * R, y0 + h * (0.2 + r() * 0.6)],
            [cx + Math.cos(a) * R * 1.2, y0 + h * (0.35 + r() * 0.4)],
          ];
          strokes.push(stem, cross);
        }
        const draw = (width: number, style: string | CanvasGradient) => {
          c.strokeStyle = style;
          c.lineWidth = width;
          for (const p of strokes) {
            c.beginPath();
            c.moveTo(p[0][0], p[0][1]);
            for (let i = 1; i < p.length - 1; i++) {
              const mx = (p[i][0] + p[i + 1][0]) / 2,
                my = (p[i][1] + p[i + 1][1]) / 2;
              c.quadraticCurveTo(p[i][0], p[i][1], mx, my);
            }
            c.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
            c.stroke();
          }
        };
        const arrows = (size: number, style: string) => {
          c.fillStyle = style;
          for (const p of strokes) {
            const a = p[p.length - 2],
              b = p[p.length - 1];
            const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
            c.beginPath();
            c.moveTo(b[0] + Math.cos(ang) * size * 1.4, b[1] + Math.sin(ang) * size * 1.4);
            c.lineTo(b[0] + Math.cos(ang + 2.3) * size, b[1] + Math.sin(ang + 2.3) * size);
            c.lineTo(b[0] + Math.cos(ang - 2.3) * size, b[1] + Math.sin(ang - 2.3) * size);
            c.closePath();
            c.fill();
          }
        };
        const t = h * 0.24;
        const rim = r() < 0.5 ? '#ffffff' : pick();
        draw(t + 34, rim);
        arrows(t * 0.9 + 22, rim);
        draw(t + 20, '#0a0a0a');
        arrows(t * 0.9 + 13, '#0a0a0a');
        const g = c.createLinearGradient(0, y0, 0, y0 + h);
        g.addColorStop(0, fill);
        g.addColorStop(1, fill2);
        draw(t, g);
        arrows(t * 0.9, fill2);
        draw(t * 0.22, 'rgba(255,255,255,.85)');
        // a 3D drop shadow edge
        c.globalAlpha = 0.6;
        c.save();
        c.translate(6, 6);
        draw(t * 0.15, 'rgba(0,0,0,.6)');
        c.restore();
        c.globalAlpha = 1;
      };
      for (let x = -40; x < W; x += 380 + r() * 200) piece(x, 50 + r() * 90, 320 + r() * 160, 300 + r() * 80);
      // drips
      for (let i = 0; i < 220; i++) {
        const x = r() * W,
          y = r() * H * 0.8,
          l = 20 + r() * 90;
        c.strokeStyle = pick();
        c.lineWidth = 2 + r() * 4;
        c.globalAlpha = 0.8;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y + l);
        c.stroke();
        c.beginPath();
        c.arc(x, y + l, c.lineWidth * 0.8, 0, 7);
        c.fillStyle = c.strokeStyle;
        c.fill();
      }
      // splatter
      for (let i = 0; i < 1400; i++) {
        c.fillStyle = pick();
        c.globalAlpha = 0.7 + r() * 0.3;
        c.beginPath();
        c.arc(r() * W, r() * H, 1 + r() * 5, 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
      // big bubble loops
      for (let i = 0; i < 7; i++) {
        c.strokeStyle = '#0a0a0a';
        c.lineWidth = 10 + r() * 10;
        c.beginPath();
        let x = r() * W,
          y = r() * H;
        c.moveTo(x, y);
        for (let j = 0; j < 4; j++) {
          const x2 = x + (r() - 0.5) * 500,
            y2 = Math.max(20, Math.min(H - 20, y + (r() - 0.5) * 400));
          c.bezierCurveTo(
            x + (r() - 0.5) * 300,
            y + (r() - 0.5) * 300,
            x2 + (r() - 0.5) * 300,
            y2 + (r() - 0.5) * 300,
            x2,
            y2,
          );
          x = x2;
          y = y2;
        }
        c.stroke();
      }
      // tags: quick loopy hand-style scribbles (white and black), unreadable, with an underline swoosh
      for (let i = 0; i < 38; i++) {
        c.strokeStyle = r() < 0.6 ? '#ffffff' : '#101010';
        c.lineWidth = 2 + r() * 3;
        let x = r() * W,
          y = 40 + r() * (H - 120);
        const n = 5 + Math.floor(r() * 5),
          sz = 14 + r() * 22;
        c.beginPath();
        c.moveTo(x, y);
        for (let j = 0; j < n; j++) {
          const kind = r();
          if (kind < 0.45) {
            c.arc(x + sz * 0.5, y - sz * 0.4, sz * 0.5, Math.PI, Math.PI * 3 * (0.6 + r() * 0.4), false);
            x += sz * 0.9;
          } else if (kind < 0.75) {
            c.lineTo(x + sz * 0.3, y - sz * 1.6);
            c.lineTo(x + sz * 0.6, y);
            x += sz * 0.7;
          } else {
            c.quadraticCurveTo(x + sz, y + sz, x + sz * 1.2, y - sz * 0.8);
            x += sz * 1.2;
          }
        }
        c.stroke();
        c.beginPath();
        c.moveTo(x - n * sz * 0.8, y + sz * 0.6);
        c.quadraticCurveTo(x - n * sz * 0.3, y + sz * 1.4, x + sz, y + sz * 0.3);
        c.stroke();
      }
      // grime toward the ground
      const gr = c.createLinearGradient(0, H * 0.75, 0, H);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(1, 'rgba(0,0,0,.55)');
      c.fillStyle = gr;
      c.fillRect(0, 0, W, H);
    },
    true,
  );
}

/**
 * Sticky neon-green goo (the sim's goo zone): thick glossy liquid with slow bubbles and a bright rim,
 * ragged at the edges but kept inside the strip so the visible puddle is where it sticks.
 * UV: x across (0..1), y along (0..1); `len`/`width` are the strip size in metres.
 */
export function gooMaterial(len: number, width: number) {
  return shader({
    uniforms: { ...palUniforms(), uTime: U.time, uLen: { value: len }, uWid: { value: width } },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertex: /* glsl */ `
   varying vec2 vUv;varying vec3 vWorld;
   ${FOG_VERT_PARS}
   void main(){
    vUv=uv;vec4 wp=modelMatrix*vec4(position,1.0);vWorld=wp.xyz;
    vec4 mvPosition=viewMatrix*wp;gl_Position=projectionMatrix*mvPosition;
    ${FOG_VERT}
   }`,
    fragment: /* glsl */ `
   uniform float uTime;uniform float uLen;uniform float uWid;uniform vec3 uGreen;uniform vec3 uCyan;
   varying vec2 vUv;varying vec3 vWorld;
   ${NOISE_GLSL}
   ${FOG_FRAG_PARS}
   void main(){
    vec3 V=normalize(cameraPosition-vWorld);
    float fres=pow(1.0-clamp(V.y,0.0,1.0),2.0);
    float ex=min(vUv.x,1.0-vUv.x)*uWid,ey=min(vUv.y,1.0-vUv.y)*uLen;
    float n=vnoise(vWorld.xz*0.22)*0.7+vnoise(vWorld.xz*0.9)*0.3;
    float d=min(ex,ey)-n*3.2;                                  // big blobby lobes, not a rectangle
    float inside=smoothstep(0.0,0.25,d);
    float rim=smoothstep(0.55,0.15,d)*inside;
    // thick, slowly churning neon liquid
    float swirl=vnoise(vWorld.xz*0.8+vec2(uTime*0.12,-uTime*0.07));
    vec3 neon=vec3(0.30,1.0,0.06);                            // pure toxic green (the palette green is too minty)
    vec3 col=mix(neon*0.22,neon*0.70,swirl);
    col+=neon*rim*0.8;
    // slow bubbles that swell and pop
    vec2 bp=vWorld.xz/0.9;vec2 id=floor(bp);vec2 f=fract(bp)-0.5;
    float h=fract(sin(dot(id,vec2(12.9898,78.233)))*43758.5453);
    float t=fract(uTime*0.35+h*5.0);
    float r=0.12+0.22*t;
    float bub=smoothstep(r,r-0.05,length(f-(vec2(h,fract(h*7.0))-0.5)*0.4))*step(0.55,h)*(1.0-t);
    col+=vec3(0.75,1.0,0.5)*bub*0.55;
    // glossy highlight toward the camera
    col+=vec3(0.7,1.0,0.6)*fres*0.18;
    gl_FragColor=vec4(col,0.95*inside);
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`,
  });
}
