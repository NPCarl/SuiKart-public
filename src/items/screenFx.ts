// "water droplets somewhat distorting your view, things like that").
//
//   Soaked   in a Backwash        droplets on the glass bend the picture, then run off
//   Inked    Squid Ink            black blots round the edges, shrinking and dripping away
//   Bubbled  Bubble Trap          the view from inside a wobbling bubble (fisheye), until it pops
//   Static   Short Circuit        scanlines, tearing and colour fringes
//   Swirl    Whirlpool            the picture twists round the middle of the screen
//
// How: while an effect is on, the scene is drawn into a texture and that texture is drawn to the screen
// through one shader that bends, tints and covers it. While nothing is on, the scene is drawn straight to the
// screen exactly as before, so the effects cost nothing when they are not showing.
//
// mapped, so three.js needs a second version of every material's shader for it, and the loading screen only
// compiled the on-screen versions: the first hit compiled everything in view in one frame. main.ts now compiles
// both versions while loading (warmTarget() gives it the texture to compile against), and the texture is kept at the
// screen's size between hits, so a hit neither compiles nor allocates anything.
//
// Everything here is driven by the player's kart state (never by events), so it works the same in a
// single-player race and in a server race. It only changes the picture: nothing feeds back into the race.
// Each effect leaves the middle of the screen readable; the handicap is real but the game stays playable.
import * as THREE from 'three';
import type { KartState } from '../../shared/sim/race.ts';
import { FX_IN_WASH, FX_JAMMED, FX_WHIRL } from '../../shared/sim/items.ts';

const VERT = `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const FRAG = `
uniform sampler2D tScene;
uniform vec2 uRes;
uniform float uTime;
uniform float uSoak;    // 0..1 water on the glass
uniform float uSplash;  // 1 -> 0 over the first moment of a soaking: a sheet of water
uniform float uInk;     // 0..1 how much ink
uniform float uInkSeed;
uniform float uInkAge;  // seconds since the ink landed (drips grow with it)
uniform float uBubble;  // 0..1 inside a bubble
uniform float uStatic;  // 0..1 short circuit
uniform float uSwirl;   // 0..1 whirlpool
varying vec2 vUv;

float h21(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x),mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x),f.y);}

// One layer of droplets. Returns (offset to look through the drop, how much drop is here, its highlight).
vec4 dropLayer(vec2 uv,float cells,float t,float amount){
 float aspect=uRes.x/uRes.y;
 vec2 grid=vec2(cells*aspect,cells);
 vec2 st=uv*grid;
 float col=floor(st.x);
 float cs=h21(vec2(col,cells));
 // Each column slides down at its own pace, in fits and starts like water on a windscreen.
 float slide=t*(.2+.5*cs)+.3*sin(t*(1.3+cs)+cs*6.28);
 st.y+=cs*7.+slide;
 vec2 id=floor(st),f=fract(st)-.5;
 float n=h21(id+cells);
 // Fewer drops as the glass dries.
 float here=step(n,amount*.6);
 vec2 c=(vec2(h21(id+3.1),h21(id+7.7))-.5)*.5;
 vec2 d=f-c;
 float r=.14+.2*h21(id+1.7);
 float len=length(d);
 float m=smoothstep(r,r*.72,len)*here;
 // The wet track a drop leaves above itself.
 float trail=smoothstep(.05,.015,abs(d.x))*smoothstep(0.,.12,d.y)*smoothstep(.7,.1,d.y)*here*.3;
 // A glint near the top left of the drop.
 float glint=smoothstep(r*.28,r*.1,length(d-vec2(-.32,.34)*r))*here;
 return vec4(-d*(m*1.7+trail*.4)/grid,max(m,trail),glint);
}

void main(){
 vec2 uv=vUv;
 float aspect=uRes.x/uRes.y;
 vec2 p=(uv-.5)*vec2(aspect,1.)*2.;   // -1..1 up the screen, wider across
 float r=length(p);

 // --- Whirlpool: the picture twists round the middle, most at the middle.
 if(uSwirl>.001){
  float a=uSwirl*(1.15+.25*sin(uTime*5.))*pow(max(0.,1.-r/1.5),1.6);
  float s=sin(a),c=cos(a);
  p=mat2(c,-s,s,c)*p;
  uv=p/vec2(aspect,1.)/2.+.5;
 }
 // --- Bubble: a fisheye lens that wobbles.
 if(uBubble>.001){
  float k=.3*uBubble;
  vec2 q=p*(1.-k*(1.-min(1.,r*r*.6)));
  q.x+=sin(uTime*8.+p.y*3.)*.02*uBubble;
  q.y+=cos(uTime*6.5+p.x*3.)*.02*uBubble;
  uv=q/vec2(aspect,1.)/2.+.5;
 }
 // --- Water: two sizes of droplets, each a little lens; a sheet of water in the first moment.
 float wet=0.,glint=0.;
 if(uSoak>.001){
  vec4 a=dropLayer(vUv,3.5,uTime,uSoak),b=dropLayer(vUv+.37,7.,uTime*1.3,uSoak*.8);
  uv+=a.xy+b.xy;
  wet=clamp(max(a.z,b.z),0.,1.);
  glint=max(a.w,b.w);
  uv.x+=sin(vUv.y*38.+uTime*18.)*.012*uSplash;
  uv.y+=sin(vUv.x*27.-uTime*14.)*.008*uSplash;
 }
 // --- Short circuit: the picture tears sideways in bands.
 float tear=0.;
 if(uStatic>.001){
  float band=floor(vUv.y*70.),tick=floor(uTime*18.);
  float j=h21(vec2(band,tick));
  tear=step(.9,j)*(h21(vec2(tick,band))-.5)*.08*uStatic;
  uv.x+=tear;
 }
 uv=clamp(uv,vec2(.001),vec2(.999));

 vec3 col;
 if(uStatic>.001){
  // Colour fringes: red and blue pulled apart.
  float split=(.004+.006*h21(vec2(floor(uTime*30.),1.)))*uStatic;
  col=vec3(texture2D(tScene,uv+vec2(split,0.)).r,texture2D(tScene,uv).g,texture2D(tScene,uv-vec2(split,0.)).b);
 }else col=texture2D(tScene,uv).rgb;

 if(uSoak>.001){
  // Wet glass between the drops is a little misty; the drops themselves are clear lenses with a dark
  // edge and a glint.
  vec2 px=5./uRes;
  vec3 mist=(texture2D(tScene,uv+vec2(px.x,px.y)).rgb+texture2D(tScene,uv+vec2(-px.x,px.y)).rgb
   +texture2D(tScene,uv+vec2(px.x,-px.y)).rgb+texture2D(tScene,uv+vec2(-px.x,-px.y)).rgb
   +texture2D(tScene,uv+vec2(px.x*1.4,0.)).rgb+texture2D(tScene,uv-vec2(px.x*1.4,0.)).rgb
   +texture2D(tScene,uv+vec2(0.,px.y*1.4)).rgb+texture2D(tScene,uv-vec2(0.,px.y*1.4)).rgb)*.125;
  col=mix(col,mix(mist,vec3(.6,.82,.95),.08),uSoak*(1.-wet)*.5);
  col*=1.-.45*wet*(1.-wet)*4.*.5;
  col+=vec3(.9,.97,1.)*glint*.8;
  col=mix(col,vec3(.7,.9,1.),uSplash*.3);
 }
 if(uBubble>.001){
  // The bubble's skin: a shimmering rim round the edge of the screen and a soft tint.
  float rim=smoothstep(.95,1.4,length((vUv-.5)*vec2(2.,2.)));
  vec3 sheen=mix(vec3(1.,.72,.86),.6+.4*cos(vec3(0.,2.1,4.2)+r*4.+uTime*1.5),.45);
  col=mix(col,sheen*1.15,rim*.7*uBubble);
  col=mix(col,col*vec3(1.06,.93,1.04),.5*uBubble);
 }
 if(uSwirl>.001){
  col=mix(col,col*vec3(.55,.75,1.15),uSwirl*smoothstep(.2,1.3,r)*.6);
 }
 if(uStatic>.001){
  float line=.5+.5*sin(vUv.y*uRes.y*1.6);
  col*=1.-.1*line*uStatic;
  col+=(h21(floor(vUv*uRes/2.)+uTime*60.)-.5)*.07*uStatic;
  col=mix(col,vec3(dot(col,vec3(.3,.6,.1)))*vec3(1.05,1.,.75),.3*uStatic);
  col+=vec3(1.,.9,.3)*abs(tear)*5.;
  // A flicker of the whole picture now and then.
  col*=1.-.25*uStatic*step(.86,h21(vec2(floor(uTime*14.),3.)));
 }
 // --- Ink: blots round the edges of the screen (never over the middle), shrinking and dripping.
 if(uInk>.001){
  float a=0.;
  for(int i=0;i<8;i++){
   float fi=float(i);
   float ang=fi*.785+uInkSeed*6.28+(h21(vec2(fi,uInkSeed*9.))-.5)*.5;
   float dist=.78+.32*h21(vec2(uInkSeed*5.,fi));
   vec2 c=vec2(cos(ang)*aspect*.82,sin(ang))*dist;
   float size=(.24+.19*h21(vec2(fi,uInkSeed*3.+1.)))*uInk;
   vec2 d=p-c;
   float edge=vnoise(vec2(atan(d.y,d.x)*2.5+fi*5.,uInkSeed*7.))*.16;
   float blot=smoothstep(size+edge,size+edge-.035,length(d));
   // A drip running down from the blot.
   float len=min(.7,uInkAge*.22)*(.5+h21(vec2(fi,2.)));
   float dx=d.x-(h21(vec2(fi,4.))-.5)*size;
   float drip=smoothstep(.035,.02,abs(dx))*step(d.y,0.)*smoothstep(-len-.03,-len,d.y)*step(.01,size);
   float bead=smoothstep(.05,.035,length(vec2(dx,d.y+len)))*step(.01,size);
   a=max(a,max(blot,max(drip,bead)));
  }
  col=mix(col,vec3(.012,.012,.03)+.05*vec3(.4,.3,.9)*vnoise(p*6.),a*min(1.,uInk*4.));
 }
 gl_FragColor=vec4(col,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;

/** Seconds each effect takes to come on and to clear once its cause is gone. */
const RAMP = {
  soakIn: 0.12,
  soakOut: 1.7,
  inkIn: 0.18,
  inkOut: 0.6,
  bubbleIn: 0.12,
  bubbleOut: 0.18,
  staticIn: 0.06,
  staticOut: 0.3,
  swirlIn: 0.15,
  swirlOut: 0.5,
};
const toward = (v: number, target: number, up: number, down: number, dt: number) =>
  target > v ? Math.min(target, v + dt / up) : Math.max(target, v - dt / down);

export type ScreenFxLevels = { soak: number; ink: number; bubble: number; static: number; swirl: number };

export function createScreenFx() {
  const uniforms = {
    tScene: { value: null as THREE.Texture | null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uSoak: { value: 0 },
    uSplash: { value: 0 },
    uInk: { value: 0 },
    uInkSeed: { value: 0.37 },
    uInkAge: { value: 0 },
    uBubble: { value: 0 },
    uStatic: { value: 0 },
    uSwirl: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let target: THREE.WebGLRenderTarget | null = null;
  const size = new THREE.Vector2();
  const level: ScreenFxLevels = { soak: 0, ink: 0, bubble: 0, static: 0, swirl: 0 };
  let wasInked = false,
    wasWet = false,
    forced: Partial<ScreenFxLevels> | null = null;
  // The first few frames go through the shader with every effect at zero (the picture is the same), so the
  // shader is compiled during loading, not at the moment the first item hits.
  let warmFrames = 3;

  function ensureTarget(renderer: THREE.WebGLRenderer) {
    renderer.getDrawingBufferSize(size);
    const samples = renderer.getContext().getContextAttributes()?.antialias ? 4 : 0;
    if (!target || target.width !== size.x || target.height !== size.y) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples, depthBuffer: true });
    }
    uniforms.uRes.value.copy(size);
    return target;
  }

  return {
    /** The levels showing now, 0..1 each (for tests and the HUD). */
    levels: (): Readonly<ScreenFxLevels> => level,
    /** True while any effect is on screen. */
    active: () =>
      level.soak > 0.002 || level.ink > 0.002 || level.bubble > 0.002 || level.static > 0.002 || level.swirl > 0.002,
    /** Debug: hold effects at given levels (null = follow the kart again). */
    force(levels: Partial<ScreenFxLevels> | null) {
      forced = levels;
    },
    /**
     * Follow the player's kart: `me` is its state (null or `on` false = no items race: everything clears).
     * `dt` is the frame time, `time` a running clock in seconds.
     */
    update(me: KartState | null, on: boolean, dt: number, time: number) {
      uniforms.uTime.value = time;
      const wet = on && !!me && (me.fx & FX_IN_WASH) !== 0;
      const inked = on && !!me && me.inked > 0;
      // A new soaking starts with a sheet of water across the glass; a new inking gets its own pattern of blots.
      if (wet && !wasWet && level.soak < 0.3) uniforms.uSplash.value = 1;
      if (inked && !wasInked) {
        uniforms.uInkSeed.value = (time * 0.618) % 1;
        uniforms.uInkAge.value = 0;
      }
      wasWet = wet;
      wasInked = inked;
      uniforms.uSplash.value = Math.max(0, uniforms.uSplash.value - dt / 0.45);
      uniforms.uInkAge.value += dt;
      level.soak = toward(level.soak, wet ? 1 : 0, RAMP.soakIn, RAMP.soakOut, dt);
      // Ink shrinks away over its last moment rather than vanishing.
      level.ink = toward(level.ink, inked ? Math.min(1, me!.inked / 0.9) : 0, RAMP.inkIn, RAMP.inkOut, dt);
      level.bubble = toward(level.bubble, on && me && me.bubbled > 0 ? 1 : 0, RAMP.bubbleIn, RAMP.bubbleOut, dt);
      level.static = toward(level.static, on && me && me.fx & FX_JAMMED ? 1 : 0, RAMP.staticIn, RAMP.staticOut, dt);
      level.swirl = toward(level.swirl, on && me && me.fx & FX_WHIRL ? 1 : 0, RAMP.swirlIn, RAMP.swirlOut, dt);
      if (forced) {
        Object.assign(level, forced);
        if (forced.soak !== undefined && forced.soak <= 0) uniforms.uSplash.value = 0;
      }
      uniforms.uSoak.value = level.soak;
      uniforms.uInk.value = level.ink;
      uniforms.uBubble.value = level.bubble;
      uniforms.uStatic.value = level.static;
      uniforms.uSwirl.value = level.swirl;
    },
    /**
     * The texture the scene is drawn into while an effect shows, allocated now (for compiling the scene's
     * shaders against it while loading: see the note at the top).
     */
    warmTarget(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
      const rt = ensureTarget(renderer),
        prev = renderer.getRenderTarget();
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.setRenderTarget(prev);
      return rt;
    },
    /** Draw the scene: straight to the screen, or through the effects while any is on. */
    render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
      if (!this.active() && warmFrames <= 0) {
        // The drawing size changed (dynamic resolution, a resize): resize the texture now, on a frame that is
        // reallocating the screen anyway, rather than at the moment of the next hit.
        if (target && (renderer.getDrawingBufferSize(size), target.width !== size.x || target.height !== size.y))
          this.warmTarget(renderer);
        renderer.render(scene, camera);
        return;
      }
      if (warmFrames > 0) warmFrames--;
      const rt = ensureTarget(renderer);
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      uniforms.tScene.value = rt.texture;
      renderer.render(quadScene, quadCam);
    },
    dispose() {
      target?.dispose();
      target = null;
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
