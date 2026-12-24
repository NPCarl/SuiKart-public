// square particles ... make it nice and premium"). Until then every particle was a little solid (an octahedron or
// a 20-sided ball), which reads as a block at any distance.
//
// One field = one draw call, however many particles are in the air, and nothing is drawn while none are.
// Every particle is a flat card that always faces the camera; its picture is worked out in the shader, so there
// are no texture files and it stays sharp up close:
//
//   glow    a hot dot with a soft halo                    embers, flashes
//   streak  a glow smeared along the way it is flying     sparks, water drops
//   puff    a soft, uneven cloud                          tyre smoke, dust, snow powder, ink
//   bubble  a thin rim with a highlight                   bubbles
//   ring    a thin circle                                 the pop of a burst
//   star    a four-point glint                            sparkles, ice, the flash of a hit
//   blob    a glossy drop with a wobbly edge              ink drops
//
// A glowing particle is its own colour, white-hot only at its very centre and a deeper shade toward its edge and
// along its tail, so a gold spark has an orange rim and still shows against snow.
//
// Light and paint in the same draw call: each particle says how much of it is added to the picture as light
// (sparks) and how much is painted over it (smoke, ink). The shader writes "premultiplied" colour, which lets one
// blend mode do both.
//
// The particles are moved here, on the CPU (a few hundred at most: gravity, drag, a bounce off the road), and
// only the live ones are sent to the GPU. Nothing is allocated while the game runs.
import * as THREE from 'three';

export const SHAPE = { glow: 0, streak: 1, puff: 2, bubble: 3, ring: 4, star: 5, blob: 6 } as const;

/** Everything one particle needs. Emitters keep one of these and refill it (see `blank()`). */
export type Spawn = {
  x: number;
  y: number;
  z: number;
  /** World velocity (m/s). */
  vx: number;
  vy: number;
  vz: number;
  /** Half its height (m). */
  size: number;
  /** Size at the end of its life, as a multiple of `size` (puffs swell, sparks shrink). */
  grow: number;
  /** Seconds. */
  life: number;
  shape: number;
  /** Colour at birth and at death (linear; above 1 glows white-hot through the tone mapping). */
  r: number;
  g: number;
  b: number;
  r2: number;
  g2: number;
  b2: number;
  alpha: number;
  /** 1 = light added to the picture, 0 = paint over it. */
  add: number;
  /** Downward pull (m/s²); negative floats up. */
  gravity: number;
  /** How quickly the air stops it (1/s). */
  drag: number;
  /** Motion smear: seconds of travel drawn as its length. 0 = round. */
  stretch: number;
  rot: number;
  spin: number;
  /** Height of the road under it, or NaN for none: sparks and drops bounce there, and a puff thins out into it. */
  floor: number;
  bounce: number;
  /** Fractions of its life spent fading in and fading out. */
  fadeIn: number;
  fadeOut: number;
};
const DEFAULTS: Readonly<Spawn> = {
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  size: 0.1,
  grow: 1,
  life: 0.5,
  shape: SHAPE.glow,
  r: 1,
  g: 1,
  b: 1,
  r2: 1,
  g2: 1,
  b2: 1,
  alpha: 1,
  add: 1,
  gravity: 0,
  drag: 0,
  stretch: 0,
  rot: 0,
  spin: 0,
  floor: NaN,
  bounce: 0,
  fadeIn: 0,
  fadeOut: 0.5,
};
export function blank(): Spawn {
  return { ...DEFAULTS };
}
/** Put a particle description back to its defaults, ready to be filled in again. */
export function reset(p: Spawn): Spawn {
  return Object.assign(p, DEFAULTS);
}
/** Set a particle's colour (both ends of its life) from a colour, times a brightness. */
export function tint(p: Spawn, c: THREE.Color, k = 1): void {
  p.r = p.r2 = c.r * k;
  p.g = p.g2 = c.g * k;
  p.b = p.b2 = c.b * k;
}
/** Set the colour it fades to by the end of its life. */
export function tintEnd(p: Spawn, c: THREE.Color, k = 1): void {
  p.r2 = c.r * k;
  p.g2 = c.g * k;
  p.b2 = c.b * k;
}

const VERT = `
attribute vec4 aPos;  // xyz, size
attribute vec4 aVel;  // world velocity, smear seconds
attribute vec4 aCol;  // rgb, alpha
attribute vec4 aMisc; // shape, turn, seed, how much is light
attribute float aFloor; // height of the road under it
uniform vec3 uEyeVel;
varying vec2 vUv;
varying vec4 vCol;
varying vec4 vMisc;   // shape, length / width, seed, how much is light
varying float vGround; // 0 at the road, 1 a little above it
#include <fog_pars_vertex>
void main(){
 vec4 mv=viewMatrix*vec4(aPos.xyz,1.);
 float size=aPos.w,halfLen=size;
 vec2 ax=vec2(cos(aMisc.y),sin(aMisc.y)),off=vec2(0.);
 if(aVel.w>0.){
  // Smeared along the way it moves across the screen, which is its motion as the (moving) camera sees it.
  vec3 vv=(viewMatrix*vec4(aVel.xyz-uEyeVel,0.)).xyz;
  float sp=length(vv.xy);
  if(sp>.001)ax=vv.xy/sp;
  float len=min(sp*aVel.w,size*9.);
  halfLen=size+len*.5;
  off=-ax*len*.5;
 }
 off+=ax*position.x*halfLen+vec2(-ax.y,ax.x)*position.y*size;
 mv.xy+=off;
 vUv=position.xy;
 // How far this corner of the card is above the road (the camera's right and up, read off the view matrix).
 vGround=(aPos.y+viewMatrix[1][0]*off.x+viewMatrix[1][1]*off.y-aFloor)/max(size*.5,.001);
 // Right up against the lens a particle would fill the screen: it fades out instead.
 vCol=vec4(aCol.rgb,aCol.a*smoothstep(.8,2.6,-mv.z));
 vMisc=vec4(aMisc.x,halfLen/max(size,1e-4),aMisc.z,aMisc.w);
 #ifdef USE_FOG
  vFogDepth=-mv.z;
 #endif
 gl_Position=projectionMatrix*mv;
}`;
const FRAG = `
varying vec2 vUv;
varying vec4 vCol;
varying vec4 vMisc;
varying float vGround;
#include <fog_pars_fragment>
// (Every falling edge below is 1 - smoothstep(low, high, x): GLSL leaves smoothstep with its edges swapped undefined.)
float h21(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x),mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x),f.y);}
void main(){
 int shape=int(vMisc.x+.5);
 float d=length(vUv),a=0.;
 vec3 col=vCol.rgb;
 // The same colour, deeper and never brighter than full: what a glow fades to at its edge and along its tail.
 float peak=max(max(col.r,max(col.g,col.b)),.001);
 vec3 deep=col*col/(peak*peak)*min(peak,1.);
 if(shape==0){
  // Glow: a hot centre and a soft halo.
  float core=exp(-d*d*9.);
  a=core+pow(max(0.,1.-d),2.)*mix(.85,.45,vMisc.w);
  col=mix(deep,col,core)*(1.+exp(-d*d*36.)*2.);
 }else if(shape==1){
  // Streak: a glow drawn out into a tail that thins and dims behind it.
  float asp=vMisc.y,h=asp-1.,x=vUv.x*asp;
  float dx=max(abs(x)-h,0.);
  float along=clamp((x+h)/(2.*h+.001),0.,1.);
  float y=vUv.y/mix(.4,1.,along);
  float dd=sqrt(dx*dx+y*y);
  float core=exp(-dd*dd*9.);
  float fade=mix(.05,1.,along*sqrt(along));
  a=(core+pow(max(0.,1.-dd),2.)*mix(.85,.45,vMisc.w))*fade;
  col=mix(deep,col,core*fade)*(1.+exp(-dd*dd*40.)*fade*2.);
 }else if(shape==2){
  // Puff: a cloud with an uneven edge and lighter and darker billows.
  vec2 q=vUv*1.7+vMisc.z*vec2(37.,91.);
  float n=vn(q)*.62+vn(q*2.3+7.)*.38;
  float body=(1.-smoothstep(.2,1.,d+(n-.5)*.6))*(1.-smoothstep(.72,1.,d));
  // A cloud sitting on the road thins out into it, rather than being sliced off in a straight line where its
  // card passes through the road.
  a=body*body*(.6+.4*n)*smoothstep(0.,1.,vGround);
  col*=.76+.44*n;
 }else if(shape==3){
  // Bubble: a thin bright rim, a faint body and a highlight.
  float rim=smoothstep(.7,.88,d)*(1.-smoothstep(.9,.99,d));
  vec2 hp=vUv-vec2(-.36,.4);
  float spec=exp(-dot(hp,hp)*34.);
  a=rim*.85+(1.-smoothstep(0.,.95,d))*.1+spec;
  col=mix(col,vec3(1.6),clamp(spec+rim*.35,0.,1.));
 }else if(shape==4){
  // Ring: a thin circle with a breath of light inside it.
  float band=exp(-pow((d-.8)/.075,2.));
  a=band+(1.-smoothstep(0.,.8,d))*.12;
  col=mix(deep,col*1.6,band);
 }else if(shape==5){
  // Star: a four-point glint.
  vec2 q=abs(vUv);
  float g=exp(-d*d*14.);
  float rays=exp(-q.y*22.)*pow(max(0.,1.-q.x),2.)+exp(-q.x*22.)*pow(max(0.,1.-q.y),2.);
  a=g+rays*.9+pow(max(0.,1.-d),2.5)*.3;
  col=mix(deep,col,clamp(g+rays,0.,1.))*(1.+exp(-d*d*50.)*2.);
 }else{
  // Blob: a glossy drop with a wobbly edge.
  float n=vn(vUv*2.1+vMisc.z*vec2(53.,17.));
  float m=1.-smoothstep(.7,.84,d+(n-.5)*.4);
  vec2 hp=vUv-vec2(-.24,.3);
  a=m;
  col+=vec3(.2,.18,.34)*exp(-dot(hp,hp)*18.)*m;
 }
 a=clamp(a*vCol.a,0.,1.);
 #ifdef USE_FOG
  #ifdef FOG_EXP2
   a*=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
  #else
   a*=1.-smoothstep(fogNear,fogFar,vFogDepth);
  #endif
 #endif
 gl_FragColor=vec4(col,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 // Premultiplied: with alpha 0 the colour is added as light, with alpha = coverage it is painted over the scene.
 gl_FragColor=vec4(gl_FragColor.rgb*a,a*(1.-vMisc.w));
}`;

/** Floats kept per particle while it lives, and floats sent to the GPU for it. */
const SIM = 29,
  GPU = 17;
/** Camera speeds above this (m/s) are a cut or a respawn, not motion: no smear from them. */
const EYE_SPEED_MAX = 90;

export class ParticleField {
  readonly mesh: THREE.Mesh;
  private readonly sim: Float32Array;
  private readonly gpu: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly eyeVel = new THREE.Vector3();
  private readonly lastEye = new THREE.Vector3();
  private hasEye = false;
  private n = 0;
  /** The most particles it can hold. */
  readonly capacity: number;

  constructor(capacity: number, name = 'particles') {
    this.capacity = capacity;
    this.sim = new Float32Array(capacity * SIM);
    this.gpu = new Float32Array(capacity * GPU);
    const g = (this.geometry = new THREE.InstancedBufferGeometry());
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const buf = (this.buffer = new THREE.InstancedInterleavedBuffer(this.gpu, GPU));
    buf.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', new THREE.InterleavedBufferAttribute(buf, 4, 0));
    g.setAttribute('aVel', new THREE.InterleavedBufferAttribute(buf, 4, 4));
    g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(buf, 4, 8));
    g.setAttribute('aMisc', new THREE.InterleavedBufferAttribute(buf, 4, 12));
    g.setAttribute('aFloor', new THREE.InterleavedBufferAttribute(buf, 1, 16));
    g.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uEyeVel: { value: new THREE.Vector3() } }]),
      vertexShader: VERT,
      fragmentShader: FRAG,
      fog: true,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  /** Particles in the air right now. */
  get count(): number {
    return this.n;
  }

  /** Add one particle (dropped silently when the field is full). */
  spawn(p: Spawn): void {
    if (this.n >= this.capacity || !(p.life > 0)) return;
    const s = this.sim,
      b = this.n++ * SIM;
    s[b] = p.x;
    s[b + 1] = p.y;
    s[b + 2] = p.z;
    s[b + 3] = p.vx;
    s[b + 4] = p.vy;
    s[b + 5] = p.vz;
    s[b + 6] = 0;
    s[b + 7] = p.life;
    s[b + 8] = p.size;
    s[b + 9] = p.grow;
    s[b + 10] = p.r;
    s[b + 11] = p.g;
    s[b + 12] = p.b;
    s[b + 13] = p.r2;
    s[b + 14] = p.g2;
    s[b + 15] = p.b2;
    s[b + 16] = p.alpha;
    s[b + 17] = p.add;
    s[b + 18] = p.gravity;
    s[b + 19] = p.drag;
    s[b + 20] = p.stretch;
    s[b + 21] = p.rot;
    s[b + 22] = p.spin;
    s[b + 23] = p.floor;
    s[b + 24] = p.bounce;
    s[b + 25] = p.shape;
    s[b + 26] = Math.random();
    s[b + 27] = p.fadeIn;
    s[b + 28] = p.fadeOut;
  }

  /** Throw every particle away (a new race). */
  clear(): void {
    this.n = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
    this.hasEye = false;
  }

  /** Move the particles and hand the live ones to the GPU. `eye`: the camera, for the motion smear. */
  update(dt: number, eye?: THREE.Vector3): void {
    if (eye) {
      if (this.hasEye && dt > 1e-4) {
        const k = 1 / dt,
          vx = (eye.x - this.lastEye.x) * k,
          vy = (eye.y - this.lastEye.y) * k,
          vz = (eye.z - this.lastEye.z) * k;
        if (vx * vx + vy * vy + vz * vz < EYE_SPEED_MAX * EYE_SPEED_MAX) this.eyeVel.set(vx, vy, vz);
        else this.eyeVel.set(0, 0, 0);
      }
      this.lastEye.copy(eye);
      this.hasEye = true;
    }
    if (!this.n) {
      if (this.mesh.visible) {
        this.mesh.visible = false;
        this.geometry.instanceCount = 0;
      }
      return;
    }
    const s = this.sim,
      o = this.gpu;
    let n = this.n;
    for (let i = 0; i < n;) {
      const b = i * SIM,
        age = s[b + 6] + dt,
        life = s[b + 7];
      if (age >= life) {
        // Dead: the last live particle takes its place (and is looked at next).
        n--;
        if (i !== n) s.copyWithin(b, n * SIM, n * SIM + SIM);
        continue;
      }
      s[b + 6] = age;
      const t = age / life,
        drag = 1 / (1 + s[b + 19] * dt);
      let vx = s[b + 3] * drag,
        vy = (s[b + 4] - s[b + 18] * dt) * drag,
        vz = s[b + 5] * drag;
      let y = s[b + 1] + vy * dt;
      const floor = s[b + 23];
      if (y < floor && vy < 0) {
        y = floor;
        vy *= -s[b + 24];
        vx *= 0.7;
        vz *= 0.7;
      }
      s[b] += vx * dt;
      s[b + 1] = y;
      s[b + 2] += vz * dt;
      s[b + 3] = vx;
      s[b + 4] = vy;
      s[b + 5] = vz;
      s[b + 21] += s[b + 22] * dt;
      const ease = 1 - (1 - t) * (1 - t),
        size = s[b + 8] * (1 + (s[b + 9] - 1) * ease);
      const fi = s[b + 27],
        fo = s[b + 28];
      const alpha = s[b + 16] * (fi > 0 ? Math.min(1, t / fi) : 1) * (fo > 0 ? Math.min(1, (1 - t) / fo) : 1);
      const g = i * GPU;
      o[g] = s[b];
      o[g + 1] = y;
      o[g + 2] = s[b + 2];
      o[g + 3] = size;
      o[g + 4] = vx;
      o[g + 5] = vy;
      o[g + 6] = vz;
      o[g + 7] = s[b + 20];
      o[g + 8] = s[b + 10] + (s[b + 13] - s[b + 10]) * t;
      o[g + 9] = s[b + 11] + (s[b + 14] - s[b + 11]) * t;
      o[g + 10] = s[b + 12] + (s[b + 15] - s[b + 12]) * t;
      o[g + 11] = alpha;
      o[g + 12] = s[b + 25];
      o[g + 13] = s[b + 21];
      o[g + 14] = s[b + 26];
      o[g + 15] = s[b + 17];
      o[g + 16] = floor === floor ? floor : -1e6; // (NaN = no road under it)
      i++;
    }
    this.n = n;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uEyeVel.value.copy(this.eyeVel);
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, n * GPU);
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
