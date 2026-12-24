// Fire out of the exhausts while a double-tap boost (the "nitro") runs. Owner request 2026-11-23: fire graphics on
// the double-tap boost, in the colour picked on the profile ("Boost flame and drift sparks"); no colour picked =
// classic orange-and-yellow fire. Other karts always burn the classic colours. The Reward fires
// (shared/progression/perks.ts): Genesis Flame (gold, shock diamonds, glitter, Sui-blue tips) and Glitch (magenta and cyan,
// flickering); and the Snorkel Explorer holders' Bubble Jet (sea water full of bubbles).
//
// Cheap on purpose: per kart two jets of two cones each (outer flame and white-hot core), one shader for all of
// them, no lights (a light would recompile every material in the scene), no per-frame allocation. The jets live in
// the kart's group from the start, hidden, so the loading screen's warm-up compiles the shader with everything else.
// Purely visual: driven by the kart's sim state (boost and the nitro recharge timer), so it shows the same in a
// race against the CPUs and online.
import * as THREE from 'three';
import type { KartState } from '../shared/sim/race.ts';
import { MANUAL_BOOST_SECONDS, MANUAL_BOOST_RECHARGE } from '../shared/sim/race.ts';
import type { KartStyle } from './karts';

const VERT = `
uniform float uTime;
uniform float uPower;
uniform float uSeed;
uniform float uLen;
varying float vT;
varying float vRim;
varying float vAng;
void main(){
 vec3 p=position;
 float t=clamp(-p.z,0.,1.);
 // The flame licks: its length flickers, the tip wanders, and it is fatter at full power.
 float flick=1.+.16*sin(uTime*37.+uSeed)+.09*sin(uTime*61.+uSeed*2.3)+.05*sin(uTime*97.+uSeed*.7);
 p.z*=uLen*uPower*flick;
 p.xy*=.65+.35*min(uPower,1.3);
 p.x+=t*t*.09*sin(uTime*23.+uSeed);
 p.y+=t*t*(.07*sin(uTime*29.+uSeed*1.7)+.06);
 vT=t;vAng=atan(position.y,position.x);
 vec4 mv=modelViewMatrix*vec4(p,1.);
 vRim=abs(dot(normalize(normalMatrix*normal),normalize(-mv.xyz)));
 gl_Position=projectionMatrix*mv;
}`;
const FRAG = `
uniform float uTime;
uniform float uPower;
uniform float uSeed;
uniform float uGlow;
uniform vec3 uCore;
uniform vec3 uOuter;
uniform vec3 uTip;
uniform float uStyle;
varying float vT;
varying float vRim;
varying float vAng;
float h(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
void main(){
 // Tongues of fire running back along the jet.
 float n=vn(vec2(vAng*1.6+uSeed,vT*6.-uTime*15.))*.65+vn(vec2(vAng*3.1-uSeed,vT*11.-uTime*23.))*.35;
 float body=pow(1.-vT,1.25)*smoothstep(0.,.06,vT+.02);
 float edge=smoothstep(.05,.6,vRim);
 float a=clamp(body*edge*(.45+.85*n)*min(uPower,1.2),0.,1.);
 a*=smoothstep(.12,.35,a+.25*(1.-vT)); // ragged, breaking-up tip
 vec3 col=mix(uCore,uOuter,smoothstep(.0,.55,vT+.35*(1.-vRim)-.15*n));
 if(uStyle>1.5){
  // Bubble Jet: a fizzing jet of sea water instead of fire. A white throat, aqua body and pale tips, thinner than a
  // flame so the bubbles read: two sizes of bubble ring, each with a glint, streaming back through it.
  col=mix(uCore,uOuter,smoothstep(.0,.55,vT+.3*(1.-vRim)-.12*n));
  col=mix(col,uTip,smoothstep(.55,.95,vT));
  float bub=0.;
  for(int k=0;k<2;k++){
   float fk=float(k),sc=1.+fk*.7;
   vec2 g=vec2(vAng*.95*sc+uSeed*(fk+1.),vT*4.2*sc-uTime*(5.5+2.5*fk));
   vec2 gi=floor(g),gf=fract(g)-.5;
   float r=h(gi+uSeed+fk*7.3);
   vec2 o=(vec2(h(gi+3.1),h(gi+5.7))-.5)*.35;
   float rad=.17+.16*h(gi+9.3),d=length(gf-o);
   float ring=smoothstep(rad,rad-.05,d)*smoothstep(rad-.13,rad-.06,d);
   float glint=smoothstep(.08,.0,length(gf-o-vec2(-.4,.4)*rad));
   bub=max(bub,step(.5,r)*(ring+glint*.9));
  }
  bub*=smoothstep(.03,.22,vT)*(1.-.45*vT);
  col=mix(col,vec3(.92,1.,1.),clamp(bub,0.,1.)*.8);
  float p=min(uPower,1.2);
  a=clamp(max(a*.7,bub*p*smoothstep(1.,.65,vT)),0.,1.);
 }else if(uStyle>.5){
  // Genesis Flame: a deep gold body with a white-hot throat, Sui-blue tips and edges, rocket shock diamonds
  // standing in the jet and gold glitter streaming back through it.
  col=mix(uCore,uOuter,smoothstep(.0,.5,vT+.3*(1.-vRim)-.12*n));
  float tip=smoothstep(.5,.85,vT+.15*n);
  col=mix(col,uTip,max(tip,pow(1.-vRim,4.)*.35*smoothstep(.25,.6,vT)));
  float d=pow(max(0.,cos(vT*27.)),10.)*smoothstep(.7,.04,vT)*smoothstep(.25,.8,vRim);
  col+=vec3(1.,.95,.8)*d*2.;
  vec2 g=vec2(vAng*4.5,vT*24.-uTime*13.);vec2 gi=floor(g);float r=h(gi+uSeed);
  float sp=step(.9,r)*smoothstep(.45,.05,length(fract(g)-.5))*(.55+.45*sin(uTime*31.+r*70.))*(1.-vT*.6);
  col+=vec3(1.,.82,.35)*sp*2.2;
  float p=min(uPower,1.2);
  a=clamp(max(a*1.4,max(d*.9,sp)*p*smoothstep(1.,.6,vT)),0.,1.);
 }
 gl_FragColor=vec4(col*uGlow,a);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;

/** Classic fire: the outer flame runs amber to red-orange, the core white-yellow to amber. */
const FIRE = {
  outer: [new THREE.Color('#ffb52e'), new THREE.Color('#ff3a05')],
  core: [new THREE.Color('#fff3c4'), new THREE.Color('#ffa01e')],
};
const WHITE = new THREE.Color('#ffffff');
/** True for a colour too dark to show added onto the scene (black): it is painted on instead, like smoke. */
function dark(c: THREE.Color) {
  const s = c.clone().convertLinearToSRGB();
  return 0.2126 * s.r + 0.7152 * s.g + 0.0722 * s.b < 0.24;
}
/** Jet geometry: a tapering open cone, nozzle (wide end) at the origin, tip at z = -1. */
function jetGeometry(radius: number) {
  return new THREE.CylinderGeometry(radius * 0.12, radius, 1, 14, 8, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2);
}
const OUTER_GEO = jetGeometry(0.3),
  CORE_GEO = jetGeometry(0.15);

type Layer = { mesh: THREE.Mesh; mat: THREE.ShaderMaterial };
/** A fire: a colour (the profile's boost colour), a initial-release fire's id, or undefined for classic fire. */
export type FlameLook = number | string | undefined;
type KartFlames = {
  root: THREE.Group;
  jets: THREE.Group[];
  layers: Layer[];
  power: number;
  on: boolean;
  age: number;
  tint: FlameLook | null;
  glitchAt: number;
  glitchOn: boolean;
};
const GENESIS = {
  hot: new THREE.Color('#fff3c8'),
  gold: new THREE.Color('#ffb81c'),
  deep: new THREE.Color('#f08c00'),
  tip: new THREE.Color('#2f7bff'),
};
const GLITCH = [new THREE.Color('#ff2bd6'), new THREE.Color('#29f0ff')];
const BUBBLE = {
  throat: new THREE.Color('#effffd'),
  aqua: new THREE.Color('#2fe3d6'),
  deep: new THREE.Color('#0a8fb5'),
  tip: new THREE.Color('#bff6ff'),
};

function layerMaterial(seed: number, len: number, glow: number) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uSeed: { value: seed },
      uLen: { value: len },
      uGlow: { value: glow },
      uCore: { value: FIRE.outer[0].clone() },
      uOuter: { value: FIRE.outer[1].clone() },
      uTip: { value: new THREE.Color() },
      uStyle: { value: 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

const tmp = new THREE.Vector3();

export class BoostFlames {
  private karts = new Map<THREE.Group, KartFlames>();

  /** Give a kart its (hidden) exhaust jets. Call once per kart, when it is made. */
  attach(group: THREE.Group): void {
    if (this.karts.has(group)) return;
    const root = new THREE.Group();
    root.name = 'boost-flames';
    root.visible = false;
    group.add(root);
    const jets: THREE.Group[] = [],
      layers: Layer[] = [];
    for (let j = 0; j < 2; j++) {
      const jet = new THREE.Group();
      root.add(jet);
      jets.push(jet);
      const seed = Math.random() * 40;
      const outer = layerMaterial(seed, 2.5, 1),
        core = layerMaterial(seed + 7, 1.15, 1.15);
      const mo = new THREE.Mesh(OUTER_GEO, outer),
        mc = new THREE.Mesh(CORE_GEO, core);
      mo.renderOrder = 2;
      mc.renderOrder = 3;
      mo.frustumCulled = mc.frustumCulled = false;
      jet.add(mo, mc);
      layers.push({ mesh: mo, mat: outer }, { mesh: mc, mat: core });
    }
    this.karts.set(group, {
      root,
      jets,
      layers,
      power: 0,
      on: false,
      age: 0,
      tint: null,
      glitchAt: 0,
      glitchOn: false,
    });
  }

  /**
   * Per rendered frame. `tint` is the player's profile colour for kart 0 (undefined = classic fire).
   * `parts` are the kart's body, wheels and style, for finding where its exhausts are.
   */
  update(
    group: THREE.Group,
    s: KartState | undefined,
    parts: { body: THREE.Group; wheels: readonly THREE.Object3D[]; style: KartStyle },
    tint: FlameLook,
    dt: number,
    time: number,
  ): void {
    const f = this.karts.get(group);
    if (!f) return;
    const since = MANUAL_BOOST_RECHARGE - (s?.nitro ?? 0);
    const on =
      !!s && s.boost > 0 && s.nitro > 0 && since <= MANUAL_BOOST_SECONDS + 0.05 && !s.finished && s.respawn <= 0;
    if (on && !f.on) {
      f.age = 0;
      this.placeJets(f, group, parts);
    }
    f.on = on;
    f.age += dt;
    // A big first burst settling to a steady roar; dies away quickly when the boost ends.
    const target = on ? 1 + 0.45 * Math.exp(-f.age * 5) : 0;
    f.power += (target - f.power) * Math.min(1, dt * (target > f.power ? 28 : 9));
    if (f.power < 0.01) {
      f.power = 0;
      f.root.visible = false;
      return;
    }
    f.root.visible = true;
    if (f.tint !== tint) this.colour(f, tint);
    // Glitch: the two colours swap at uneven moments, like a bad signal.
    if (tint === 'glitch' && time >= f.glitchAt) {
      f.glitchOn = !f.glitchOn;
      f.glitchAt = time + 0.04 + Math.random() * 0.12;
      const a = GLITCH[f.glitchOn ? 1 : 0],
        b = GLITCH[f.glitchOn ? 0 : 1];
      f.layers.forEach((l, i) => {
        const u = l.mat.uniforms;
        u.uCore.value.copy(i % 2 ? a : b).lerp(WHITE, i % 2 ? 0.55 : 0.15);
        u.uOuter.value.copy(i % 2 ? b : a);
      });
    }
    for (const l of f.layers) {
      l.mat.uniforms.uTime.value = time;
      l.mat.uniforms.uPower.value = f.power;
    }
  }

  private colour(f: KartFlames, tint: FlameLook) {
    f.tint = tint;
    if (typeof tint === 'string') {
      // The special fires: never smoke.
      f.layers.forEach((l, i) => {
        const u = l.mat.uniforms,
          isCore = i % 2 === 1;
        if (tint === 'genesis') {
          u.uStyle.value = 1;
          u.uCore.value.copy(isCore ? GENESIS.hot : GENESIS.gold);
          u.uOuter.value.copy(isCore ? GENESIS.gold : GENESIS.deep);
          u.uTip.value.copy(GENESIS.tip);
          u.uGlow.value = isCore ? 1.1 : 1;
          // The outer flame is painted (true gold on any background); the core is added light on top of it.
          l.mat.blending = isCore ? THREE.AdditiveBlending : THREE.NormalBlending;
        } else if (tint === 'bubble-jet') {
          u.uStyle.value = 2;
          u.uCore.value.copy(isCore ? BUBBLE.throat : BUBBLE.aqua);
          u.uOuter.value.copy(isCore ? BUBBLE.aqua : BUBBLE.deep);
          u.uTip.value.copy(BUBBLE.tip);
          u.uGlow.value = isCore ? 1.05 : 1;
          l.mat.blending = isCore ? THREE.AdditiveBlending : THREE.NormalBlending;
        } else {
          u.uStyle.value = 0;
          u.uCore.value.copy(GLITCH[0]);
          u.uOuter.value.copy(GLITCH[1]);
          u.uGlow.value = isCore ? 1.2 : 1.05;
          l.mat.blending = THREE.AdditiveBlending;
        }
        l.mat.needsUpdate = true;
      });
      return;
    }
    const c = tint === undefined ? null : new THREE.Color(tint);
    const smoky = !!c && dark(c);
    f.layers.forEach((l, i) => {
      const u = l.mat.uniforms,
        isCore = i % 2 === 1;
      u.uStyle.value = 0;
      if (!c) {
        const f = isCore ? FIRE.core : FIRE.outer;
        u.uCore.value.copy(f[0]);
        u.uOuter.value.copy(f[1]);
      } else if (smoky) {
        u.uCore.value.set('#4a3f6b');
        u.uOuter.value.copy(c);
        u.uGlow.value = 1;
      } else {
        u.uCore.value.copy(c).lerp(WHITE, isCore ? 0.7 : 0.3);
        u.uOuter.value.copy(c).lerp(WHITE, isCore ? 0.2 : 0);
      }
      l.mat.blending = smoky ? THREE.NormalBlending : THREE.AdditiveBlending;
      if (!smoky) u.uGlow.value = isCore ? 1.15 : 1;
      l.mat.needsUpdate = true;
    });
  }

  /** Put the jets on the kart's exhausts (or behind its rear wheels), pointing back and a little up. */
  private placeJets(
    f: KartFlames,
    group: THREE.Group,
    p: { body: THREE.Group; wheels: readonly THREE.Object3D[]; style: KartStyle },
  ) {
    group.updateMatrixWorld(true);
    const spots: THREE.Vector3[] = [];
    if (p.style === 'steam' || p.style === 'shopping') {
      for (const name of ['boost_exhaust_L', 'boost_exhaust_R']) {
        const a = p.body.getObjectByName(name);
        if (a) spots.push(group.worldToLocal(a.getWorldPosition(tmp)).clone());
      }
    }
    if (spots.length < 2) {
      spots.length = 0;
      for (const name of ['wheel_RL', 'wheel_RR']) {
        const w = p.body.getObjectByName(name) ?? p.wheels.find((x) => x.name === name);
        if (w) {
          const v = group.worldToLocal(w.getWorldPosition(tmp)).clone();
          spots.push(v.set(v.x * 0.5, v.y + 0.3, v.z - 0.45));
        }
      }
    }
    if (spots.length < 2) {
      spots.length = 0;
      spots.push(new THREE.Vector3(-0.42, 0.6, -1.55), new THREE.Vector3(0.42, 0.6, -1.55));
    }
    f.jets.forEach((j, i) => {
      j.position.copy(spots[Math.min(i, spots.length - 1)]);
      j.rotation.set(-0.12, 0, 0);
    });
  }
}
