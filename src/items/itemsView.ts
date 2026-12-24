// Items in the 3D view and the HUD. Reads the race state only; nothing here feeds back into the simulation.
//  - a row of pickups at every TrackDef.itemRows entry. Each pickup shows the item it gives right now on its
//    face and, small on its corner, the item it flips to next; the face spins as the beat turns over. The frame
//    player would take a gold item. Until that file loads (or without it) a spinning icon cube stands in;
//  - what the karts' running items look like: tow cable, backwash water, jammer ring, the see-through ghost kart, shield bubble,
//    the bubble round a trapped kart, ink on an inked kart;
//  - the things left on the road: Bubble Traps and Whirlpools (and their flight when lobbed);
//  - what a hit looks like on the kart it lands on: splashes, sparks and ink, a badge over the kart showing
//    what has it, and the kart itself rocking, shaking or floating up in its bubble (pose());
//  - for the player: the item's name and what tap and hold do when they pick it up, a word when something
//    catches them (and who did it, when that can be told), and a marker on the kart their Tow Hook would take;
//  - the HUD item slot, which is also the item button on phones.
// Everything is read from the race state, frame to frame (never from events), so a server race looks the same
// as a single-player one. Icons and names: itemIcons.ts. Screen effects for the player's own view: screenFx.ts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { geometryFor, type TrackDef } from '../../shared/sim/track.ts';
import { pickupShows, takesGold, type RaceState, type KartState } from '../../shared/sim/race.ts';
import { progressDelta } from '../../shared/sim/vec.ts';
import {
  ITEM_COUNT,
  ITEM_NAMES,
  FX_TOWED,
  FX_IN_WASH,
  FX_JAMMED,
  FX_WHIRL,
  ITEM_BEAT_TICKS,
  MAX_DROPS,
  GOLD_SCALE,
  ITEM_TUNING,
  dropRadius,
  ITEM_TOW_HOOK,
  ITEM_BACKWASH,
  ITEM_JAMMER,
  ITEM_PHASE_SHIFT,
  ITEM_BUBBLE_TRAP,
  ITEM_BUBBLE_SHIELD,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
  VR_WASH_LONG,
  VR_JAM_WIDE,
  VR_SHIELD_DOUBLE,
  pickupLaterals,
  type DropState,
} from '../../shared/sim/items.ts';
import {
  ITEM_COLORS,
  ITEM_LABELS,
  ITEM_HINTS,
  ITEM_HIT_WORDS,
  GOLD_COLOR,
  itemIconSvg,
  itemIconUrl,
} from './itemIcons.ts';
import { ParticleField, SHAPE, blank, reset, tint, tintEnd } from '../particles.ts';
import './items.css';

/** How far the Backwash water floats above the road under it (m). */
const WASH_LIFT = 0.16;

export { ITEM_COLORS, ITEM_LABELS };

/** Pickup: a spinning cube this big, floating with its centre this high above the road (m). */
const PICKUP_SIZE = 1.7,
  PICKUP_HEIGHT = 1.5;
const FRAME_H = 2,
  DISC_R = 0.66;
/** The small "next item" disc: its radius, and where it sits on the frame (up and to the driver's right). */
const NEXT_R = 0.3,
  NEXT_X = -0.8,
  NEXT_Y = 0.8;
/** The face spins round once in this many ticks as the beat turns over. */
const FLIP_TICKS = 18;
/** Rows farther than this from the viewer are not drawn. */
const ROW_DRAW_DISTANCE = 260;
/** A lobbed drop rises this high (m) on its way. */
const LOB_ARC = 5;
const BADGE_FULL_SIZE_M = 12,
  BADGE_SIZE = 1.25;

export type KartHandle = { readonly group: THREE.Object3D };

type Row = {
  group: THREE.Group;
  tokens: THREE.Mesh[];
  nexts: THREE.Mesh[];
  shown: number[];
  shownNext: number[];
  gold: boolean;
  baseY: number[];
  frames: THREE.InstancedMesh | null;
};
type KartFx = {
  cable: THREE.Mesh;
  knot: THREE.Mesh;
  wash: THREE.Mesh;
  jam: THREE.Mesh;
  /** Ghost: one see-through copy of the kart that stands in for it (built when it turns ghost). */
  ghosts: GhostCopy[];
  shield: THREE.Mesh;
  bubble: THREE.Mesh;
  badge: THREE.Sprite;
};
/** How a kart's own model should sit this frame because of an item: floating up, rocking, nose up or down. */
export type KartPose = { lift: number; roll: number; pitch: number };
/** What the view remembers of a kart from the last frame, to see what changed. */
type Seen = {
  item: number;
  gold: number;
  fx: number;
  inked: number;
  bubbled: number;
  shield: number;
  vr: number;
  jam: number;
  jamStart: number;
  float: number;
  /** The kart's own model is hidden while its ghost copy shows. */
  hidden: boolean;
};
const newSeen = (): Seen => ({
  item: 0,
  gold: 0,
  fx: 0,
  inked: 0,
  bubbled: 0,
  shield: 0,
  vr: 0,
  jam: 0,
  jamStart: 0,
  float: 0,
  hidden: false,
});
/**
 * A see-through copy of a kart's model. `pairs` lines up every node of the kart with its copy, so the copy can
 * follow the kart's wheels, body tilt and detail level frame by frame.
 */
type GhostCopy = { root: THREE.Object3D; pairs: [THREE.Object3D, THREE.Object3D][] };
/**
 * Ghost: over its last GHOST_BLINK seconds the kart blinks between ghost and solid, slow at first and faster
 * as it runs out (blinks per second at the start and at the very end).
 */
const GHOST_BLINK = 1.2,
  GHOST_BLINK_RATE = [4, 10] as const;
/** Most particles alive at once (one draw call). */
const PARTICLES = 320;

/** A soap-bubble material: clear in the middle, bright at the rim, with a slow shimmer. */
function bubbleMaterial(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uOpacity: { value: 1 } },
    vertexShader: `varying vec3 vN;varying vec3 vV;
   void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `uniform vec3 uColor;uniform float uTime;uniform float uOpacity;varying vec3 vN;varying vec3 vV;
   void main(){
    float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),2.2);
    float shimmer=.5+.5*sin(vN.y*7.+vN.x*5.+uTime*2.4);
    vec3 col=mix(uColor,vec3(1.),.35+.45*f*shimmer);
    float glint=smoothstep(.92,.99,dot(normalize(vN),normalize(vec3(-.45,.75,.5))));
    gl_FragColor=vec4(col+glint*.6,(.04+.82*f+glint*.7)*uOpacity);
   }`,
  });
}
/** Water turning round a drain: spiral arms that spin, dark in the middle, fading out at the rim. */
function whirlMaterial(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 uColor;uniform float uTime;varying vec2 vUv;
   void main(){
    vec2 p=vUv*2.-1.;float r=length(p);if(r>1.)discard;
    float a=atan(p.y,p.x);
    float arms=.5+.5*sin(a*3.+log(r+.04)*5.5+uTime*5.);
    float foam=smoothstep(.55,.95,arms);
    vec3 col=mix(uColor*.45,vec3(.62,.8,.95),foam);
    col=mix(vec3(.02,.06,.14),col,smoothstep(.0,.32,r));
    gl_FragColor=vec4(col,(.55+.4*foam)*smoothstep(1.,.82,r));
   }`,
  });
}

/**
 * Ghost (Phase Shift): a see-through kart, bright at its edges, with bands of light running up through it.
 * Only its front faces draw, so it reads as one glassy shape rather than a tangle of insides.
 */
function ghostMaterial(color: string, opacity: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uOpacity: { value: opacity } },
    vertexShader: `varying vec3 vN;varying vec3 vV;varying float vY;
   void main(){vec4 wp=modelMatrix*vec4(position,1.);vY=wp.y;vec4 mv=viewMatrix*wp;
    vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `uniform vec3 uColor;uniform float uTime;uniform float uOpacity;varying vec3 vN;varying vec3 vV;varying float vY;
   void main(){
    float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),1.6);
    float band=smoothstep(.55,1.,.5+.5*sin(vY*7.-uTime*6.));
    vec3 col=mix(uColor,vec3(1.),.2+.55*f+.25*band);
    gl_FragColor=vec4(col,clamp(.1+.75*f+.18*band,0.,1.)*uOpacity);
   }`,
  });
}

/** Backwash: churning water thrown behind the kart, foam streaking away from it and thinning out. */
function washMaterial(color: string) {
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
      uSize: { value: new THREE.Vector2(5, 20) },
    },
    // uv.x runs across the water, uv.y from the kart (0) to its far end (1). (2026-11-22: this used to read it the
    // other way round, so the foam ran toward the kart that threw it and the water was thickest at its far end.)
    vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 uColor;uniform float uTime;uniform vec2 uSize;varying vec2 vUv;
   float h(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
   float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
   void main(){
    vec2 m=vec2((vUv.x-.5)*uSize.x,vUv.y*uSize.y);   // metres: across, and back from the kart
    float foam=n(vec2(m.x*.9,m.y*.35-uTime*7.))*.6+n(vec2(m.x*2.3+3.,m.y*.9-uTime*11.))*.4;
    float streak=smoothstep(.42,.78,foam);
    float side=smoothstep(uSize.x*.5,uSize.x*.5-1.1,abs(m.x));
    float along=smoothstep(0.,1.2,m.y)*smoothstep(uSize.y,uSize.y*.45,m.y);
    vec3 col=mix(uColor,vec3(1.),streak*.85);
    gl_FragColor=vec4(col,(.3+.6*streak)*side*along);
   }`,
  });
  return m;
}

/** A square target marker (corner brackets and a ring), drawn once on a canvas. */
function reticleTexture(color: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = color;
  g.lineWidth = 9;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    g.beginPath();
    g.moveTo(64 + sx * 54, 64 + sy * 30);
    g.lineTo(64 + sx * 54, 64 + sy * 54);
    g.lineTo(64 + sx * 30, 64 + sy * 54);
    g.stroke();
  }
  g.lineWidth = 5;
  g.beginPath();
  g.arc(64, 64, 20, 0, Math.PI * 2);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createItemsView(scene: THREE.Scene) {
  const root = new THREE.Group();
  root.name = 'items';
  root.visible = false;
  scene.add(root);
  const basic = (color: string, opacity: number) =>
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  // Icon textures, drawn from the same SVG the HUD shows. An SVG decodes a moment after it is asked for; the
  // loading warm-up below keeps a hidden copy of every material so they are all on the GPU before the race.
  const loader = new THREE.TextureLoader();
  const iconTex = (item: number, disc: boolean) => {
    const svg = itemIconSvg(item, { disc }).replace('width="128" height="128"', 'width="256" height="256"');
    const tex = loader.load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const ids = Array.from({ length: ITEM_COUNT + 1 }, (_, i) => i);
  const tokenMats = ids.map((i) => (i ? new THREE.MeshBasicMaterial({ map: iconTex(i, false) }) : null));
  const tokenGeo = new THREE.BoxGeometry(PICKUP_SIZE, PICKUP_SIZE, PICKUP_SIZE);
  // Pickups with the frame: the round icon on a disc (both sides), and the same disc small for "next".
  const discGeo = new THREE.CircleGeometry(DISC_R, 32);
  const nextGeo = new THREE.CircleGeometry(NEXT_R, 24);
  const discMats = ids.map((i) =>
    i ? new THREE.MeshBasicMaterial({ map: iconTex(i, true), side: THREE.DoubleSide, transparent: true }) : null,
  );
  const itemColors = ITEM_COLORS.map((c) => new THREE.Color(c));
  const warm = new THREE.Group();
  warm.name = 'items-warm';
  warm.visible = false;
  root.add(warm);
  for (const m of tokenMats) if (m) warm.add(new THREE.Mesh(tokenGeo, m));
  for (const m of discMats) if (m) warm.add(new THREE.Mesh(discGeo, m));
  let frame: { geo: THREE.BufferGeometry; mat: THREE.Material } | null = null;
  new GLTFLoader()
    .loadAsync(import.meta.env.BASE_URL + 'items/item-pickup.glb')
    .then((gltf) => {
      let mesh: THREE.Mesh | null = null;
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
      });
      if (!mesh) return;
      const m = mesh as THREE.Mesh,
        geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
      geo.computeBoundingBox();
      const b = geo.boundingBox!,
        c = b.getCenter(new THREE.Vector3());
      geo.translate(-c.x, -c.y, -c.z);
      geo.scale(FRAME_H / (b.max.y - b.min.y), FRAME_H / (b.max.y - b.min.y), FRAME_H / (b.max.y - b.min.y));
      // White plastic, tinted by the instance colour (the item's, or gold), and lit from within so it reads on
      // night and underground tracks: the emissive glow is tinted too.
      // (The fragment shader knows an instance colour as USE_COLOR. The glow used to test another name there and
      // stayed white, which washed every frame out to white whatever its tint.)
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material).clone() as THREE.MeshStandardMaterial;
      mat.emissive = new THREE.Color(1, 1, 1);
      mat.emissiveMap = mat.map;
      mat.emissiveIntensity = 0.55;
      mat.roughness = 0.35;
      mat.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance*=vColor.rgb;\n#endif',
        );
      };
      mat.customProgramCacheKey = () => 'item-pickup-frame';
      frame = { geo, mat };
      {
        const w = new THREE.InstancedMesh(geo, mat, 1);
        w.setColorAt(0, itemColors[1] ?? new THREE.Color(1, 1, 1));
        warm.add(w);
      }
      clearTrack(); // rebuilt with frames on the next update
    })
    .catch(() => {
      /* no file: icon cubes */
    });
  // A faint ring on the road under every pickup: it stays while the pickup is away, so you can see where it returns.
  const markMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const fxMats = {
    cable: new THREE.MeshBasicMaterial({ color: ITEM_COLORS[ITEM_TOW_HOOK] }),
    wash: washMaterial(ITEM_COLORS[ITEM_BACKWASH]),
    jam: basic(ITEM_COLORS[ITEM_JAMMER], 0.5),
    ghost: ghostMaterial(ITEM_COLORS[ITEM_PHASE_SHIFT], 1),
    shield: bubbleMaterial(ITEM_COLORS[ITEM_BUBBLE_SHIELD]),
    shieldGold: bubbleMaterial(GOLD_COLOR),
    trap: bubbleMaterial(ITEM_COLORS[ITEM_BUBBLE_TRAP]),
    trapGold: bubbleMaterial(GOLD_COLOR),
    whirl: whirlMaterial(ITEM_COLORS[ITEM_WHIRLPOOL]),
    whirlGold: whirlMaterial('#d9a514'),
  };
  // Shared effect shapes. Water, rings and drops are unit-sized and scaled to the numbers the race plays with.
  const flat = (g: THREE.BufferGeometry) => g.rotateX(-Math.PI / 2);
  const geo = {
    // A rope along local z, and the knot where it bites.
    cable: new THREE.CylinderGeometry(0.075, 0.075, 1, 6).rotateX(Math.PI / 2),
    knot: new THREE.IcosahedronGeometry(0.3, 1),
    // 1 x 1, lying on the road, reaching back from just behind the kart (local -z is behind; uv.y = 0 at the kart).
    wash: flat(new THREE.PlaneGeometry(1, 1, 1, 6)).translate(0, 0.14, -0.5),
    jam: flat(new THREE.RingGeometry(0.93, 1, 72)).translate(0, 0.16, 0),
    bubble: new THREE.SphereGeometry(1, 24, 16),
    whirl: flat(new THREE.PlaneGeometry(2, 2)).translate(0, 0.1, 0),
  };
  warm.add(new THREE.Mesh(geo.bubble, fxMats.ghost));
  for (const m of [fxMats.shield, fxMats.trap]) warm.add(new THREE.Mesh(geo.bubble, m));
  warm.add(new THREE.Mesh(geo.whirl, fxMats.whirl));
  warm.add(new THREE.Mesh(geo.wash, fxMats.wash));
  // Badges: the icon of whatever has a kart, floating over it. One sprite material per item.
  const badgeMats = ids.map((i) => (i ? new THREE.SpriteMaterial({ map: discMats[i]!.map, depthWrite: false }) : null));
  for (const m of badgeMats) if (m) warm.add(new THREE.Sprite(m));
  // The marker on the kart the player's Tow Hook would take.
  const reticle = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: reticleTexture(ITEM_COLORS[ITEM_TOW_HOOK]),
      depthTest: false,
      depthWrite: false,
      transparent: true,
    }),
  );
  reticle.visible = false;
  reticle.renderOrder = 5;
  root.add(reticle);
  // Frames are tinted a strong, even shade of each item's colour (Squid Ink's, which is white, gets an ink-dark frame).
  const frameTints = ITEM_COLORS.map((c) => {
    const col = new THREE.Color(c),
      h = { h: 0, s: 0, l: 0 };
    col.getHSL(h);
    return h.s < 0.2 ? new THREE.Color('#2b2f45') : new THREE.Color().setHSL(h.h, 1, 0.5);
  });
  const frameGold = new THREE.Color().setHSL(0.1, 1, 0.46);
  // Particles: spray, sparks, ink and bubbles. All soft (no blocks: owner, 2026-11-25) and all in one draw call,
  // drawn only while some are in the air (src/particles.ts).
  const field = new ParticleField(PARTICLES, 'item-particles');
  root.add(field.mesh);
  const part = blank(),
    pColor = new THREE.Color(),
    pPale = new THREE.Color();
  const WHITE = new THREE.Color('#ffffff'),
    INK = new THREE.Color('#0d1024'),
    INK_FADE = new THREE.Color('#241a4d');
  /**
   * What a burst is made of:
   *  spray    water: drops that arc and catch the light, with a wisp of mist among them
   *  spark    hot streaks, and the odd glint
   *  bubble   bubbles that wobble upward
   *  ink      a billowing dark cloud, with glossy drops thrown out of it
   *  sparkle  glints and motes of light (a pickup, an item going off)
   */
  type BurstKind = 'spray' | 'spark' | 'bubble' | 'ink' | 'sparkle';
  /**
   * Throw `count` particles out from a point. `up`: how much of their speed is upward; `gravity`: how hard drops
   * and sparks fall. `with`: a kart they come off, whose speed they start with (so a burst on a kart at full
   * speed stays round the kart for a moment instead of being left hanging where it happened).
   */
  function burst(
    kind: BurstKind,
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    count: number,
    speed: number,
    size: number,
    o: { up?: number; gravity?: number; life?: number; spread?: number; with?: KartState } = {},
  ) {
    pColor.set(color);
    pPale.copy(pColor).lerp(WHITE, 0.5);
    const up = o.up ?? 0.9,
      sp = o.spread ?? 0.6,
      life = o.life ?? 0.7,
      gravity = o.gravity ?? 18;
    const kvx = (o.with?.vel.x ?? 0) * 0.9,
      kvz = (o.with?.vel.z ?? 0) * 0.9;
    for (let n = 0; n < count; n++) {
      const a = Math.random() * Math.PI * 2,
        v = speed * (0.45 + 0.55 * Math.random()),
        s = size * (0.6 + 0.8 * Math.random());
      const p = reset(part);
      p.x = x + (Math.random() - 0.5) * sp;
      p.y = y + (Math.random() - 0.5) * sp;
      p.z = z + (Math.random() - 0.5) * sp;
      p.vx = Math.cos(a) * v;
      p.vy = v * up * (0.5 + Math.random());
      p.vz = Math.sin(a) * v;
      p.life = life * (0.6 + 0.4 * Math.random());
      if (kind === 'spray') {
        if (n % 4 === 3) {
          p.shape = SHAPE.puff;
          p.size = s * 2.2;
          p.grow = 3;
          p.vx *= 0.35;
          p.vy *= 0.4;
          p.vz *= 0.35;
          p.drag = 2;
          p.life *= 1.2;
          p.rot = a;
          p.alpha = 0.3;
          p.add = 0.15;
          p.fadeIn = 0.1;
          p.fadeOut = 0.85;
          p.floor = y - 0.45;
          tint(p, pPale);
        } else {
          p.shape = SHAPE.streak;
          p.size = s * 0.42;
          p.grow = 0.6;
          p.stretch = 0.045;
          p.gravity = gravity;
          p.drag = 0.5;
          p.alpha = 0.85;
          p.add = 0.45;
          tint(p, pColor, 1.25);
        }
      } else if (kind === 'spark') {
        if (n % 5 === 4) {
          p.shape = SHAPE.star;
          p.size = s * 2.4;
          p.life = 0.14;
          p.vx *= 0.2;
          p.vy *= 0.2;
          p.vz *= 0.2;
          p.rot = a;
          p.fadeOut = 0.8;
          tint(p, pPale, 1.6);
        } else {
          p.shape = SHAPE.streak;
          p.size = s * 0.9;
          p.grow = 0.35;
          p.stretch = 0.05;
          p.gravity = gravity * 0.6;
          p.drag = 1;
          p.fadeOut = 0.45;
          tint(p, pColor, 1.6);
          tintEnd(p, pColor, 0.8);
        }
      } else if (kind === 'bubble') {
        p.shape = SHAPE.bubble;
        p.size = s * 0.75;
        p.grow = 1.4;
        p.vx *= 0.5;
        p.vy *= 0.5;
        p.vz *= 0.5;
        p.gravity = -2.5;
        p.drag = 1.6;
        p.alpha = 0.9;
        p.add = 0.6;
        p.fadeIn = 0.08;
        p.fadeOut = 0.25;
        tint(p, pPale);
      } else if (kind === 'ink') {
        if (n < count * 0.45) {
          p.shape = SHAPE.puff;
          p.size = s * 3.2;
          p.grow = 2.6;
          p.vx *= 0.3;
          p.vy *= 0.4;
          p.vz *= 0.3;
          p.gravity = -0.4;
          p.drag = 2.5;
          p.life *= 1.5;
          p.rot = a;
          p.spin = (Math.random() - 0.5) * 1.6;
          p.alpha = 0.9;
          p.add = 0;
          p.fadeIn = 0.08;
          p.fadeOut = 0.7;
          tint(p, pColor);
          tintEnd(p, INK_FADE);
        } else {
          p.shape = SHAPE.blob;
          p.size = s * 0.7;
          p.stretch = 0.03;
          p.gravity = gravity;
          p.drag = 0.4;
          p.rot = a;
          p.alpha = 0.95;
          p.add = 0;
          p.fadeOut = 0.25;
          tint(p, pColor);
        }
      } else if (n % 3 === 0) {
        p.shape = SHAPE.star;
        p.size = s * 2.2;
        p.life *= 0.6;
        p.vx *= 0.35;
        p.vy *= 0.35;
        p.vz *= 0.35;
        p.rot = a;
        p.spin = (Math.random() - 0.5) * 4;
        p.fadeOut = 0.8;
        tint(p, pPale, 1.6);
      } else {
        p.size = s * 0.8;
        p.grow = 0.5;
        p.gravity = gravity * 0.5;
        p.drag = 1.2;
        p.fadeOut = 0.6;
        tint(p, pColor, 1.5);
      }
      p.vx += kvx;
      p.vz += kvz;
      field.spawn(p);
    }
  }
  /** The ring that snaps outward when something bursts (a bubble, a shield, an item going off). */
  function pop(x: number, y: number, z: number, color: THREE.ColorRepresentation, size: number, k?: KartState) {
    const p = reset(part);
    p.shape = SHAPE.ring;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = k?.vel.x ?? 0;
    p.vz = k?.vel.z ?? 0;
    p.size = size;
    p.grow = 3.6;
    p.life = 0.28;
    p.alpha = 0.6;
    p.fadeOut = 0.9;
    tint(p, pColor.set(color).lerp(WHITE, 0.4), 1.3);
    field.spawn(p);
  }
  /** An inked kart keeps boiling ink off itself for as long as it lasts: wisps rising, the odd drop falling. */
  function inkTrail(x: number, y: number, z: number, k: KartState) {
    const p = reset(part);
    p.x = x + (Math.random() - 0.5) * 1.6;
    p.y = y + 0.7 + Math.random() * 1.1;
    p.z = z + (Math.random() - 0.5) * 1.6;
    p.vx = k.vel.x * 0.7;
    p.vz = k.vel.z * 0.7;
    p.add = 0;
    if (Math.random() < 0.3) {
      p.shape = SHAPE.blob;
      p.size = 0.07 + Math.random() * 0.06;
      p.stretch = 0.03;
      p.vy = -0.5;
      p.gravity = 14;
      p.life = 0.5;
      p.alpha = 0.95;
      p.fadeOut = 0.25;
      tint(p, INK);
    } else {
      p.shape = SHAPE.puff;
      p.size = 0.26 + Math.random() * 0.16;
      p.grow = 2.6;
      p.vy = 0.5 + Math.random() * 0.7;
      p.drag = 1.5;
      p.life = 0.6 + Math.random() * 0.35;
      p.rot = Math.random() * 6.28;
      p.spin = (Math.random() - 0.5) * 1.6;
      p.alpha = 0.62;
      p.fadeIn = 0.15;
      p.fadeOut = 0.75;
      tint(p, INK);
      tintEnd(p, INK_FADE);
    }
    field.spawn(p);
  }
  // What changed since the last frame.
  const seen: Seen[] = [];
  const poses: KartPose[] = [];
  const REST: KartPose = { lift: 0, roll: 0, pitch: 0 };
  let seenRace: RaceState | null = null,
    lastTick = -1,
    lastTime = 0,
    inkBy = -1,
    inkAt = -1e9;
  let lastDrops = new Map<string, DropState>();
  /** Lobbed drops that have already made their splash. (Kept here: the view never writes on the race state.) */
  const landed = new Set<string>();
  const dropKey = (d: DropState) => d.kind + ':' + d.owner + ':' + d.born;
  // The player's callout: the name of an item just picked up, or a word when something catches them.
  const callout = document.createElement('div');
  callout.id = 'item-callout';
  callout.hidden = true;
  callout.innerHTML = '<b></b><span></span>';
  document.getElementById('app')?.appendChild(callout);
  const calloutTitle = callout.querySelector('b')!,
    calloutSub = callout.querySelector('span')!;
  let calloutUntil = 0,
    kartNames: readonly string[] = [];
  function say(kind: 'pickup' | 'gold' | 'hit' | 'good', title: string, sub: string, now: number, seconds = 1.8) {
    calloutTitle.textContent = title;
    calloutSub.textContent = sub;
    callout.className = kind;
    callout.hidden = false;
    calloutUntil = now + seconds;
    callout.style.animation = 'none';
    void callout.offsetWidth;
    callout.style.animation = '';
  }
  let rows: Row[] = [],
    builtFor: TrackDef | null = null;
  const fx: KartFx[] = [];
  const trackGroup = new THREE.Group();
  root.add(trackGroup);
  const fxGroup = new THREE.Group();
  root.add(fxGroup);
  // Drops: a pool of bubbles and whirlpools, handed out to the race's drops in order every frame.
  const dropGroup = new THREE.Group();
  root.add(dropGroup);
  const dropBubbles = Array.from({ length: MAX_DROPS }, () => {
    const o = new THREE.Mesh(geo.bubble, fxMats.trap);
    o.visible = false;
    dropGroup.add(o);
    return o;
  });
  const dropWhirls = Array.from({ length: MAX_DROPS }, () => {
    const o = new THREE.Mesh(geo.whirl, fxMats.whirl);
    o.visible = false;
    dropGroup.add(o);
    return o;
  });
  const tmpA = new THREE.Vector3(),
    tmpB = new THREE.Vector3();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const shared = new Set<THREE.BufferGeometry>([tokenGeo, discGeo, nextGeo]);

  function clearTrack() {
    for (const child of [...trackGroup.children]) {
      trackGroup.remove(child);
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !shared.has(m.geometry) && m.geometry !== frame?.geo) m.geometry.dispose();
      });
    }
    rows = [];
    builtFor = null;
  }

  function buildRow(track: TrackDef, progress: number, route: number): Row {
    const g = geometryFor(track, route),
      lats = pickupLaterals(g.halfWidthAt(progress));
    const c = g.sample(progress, 0);
    const group = new THREE.Group();
    group.position.set(c.x, c.y, c.z);
    group.rotation.y = g.heading(progress);
    // Local +x is the driver's left (= +lateral), +z is down the road.
    const tokens: THREE.Mesh[] = [],
      nexts: THREE.Mesh[] = [],
      baseY: number[] = [],
      marks: THREE.BufferGeometry[] = [];
    for (const lat of lats) {
      const y = g.sample(progress, lat).y - c.y;
      const token = frame ? new THREE.Mesh(discGeo, discMats[1]!) : new THREE.Mesh(tokenGeo, tokenMats[1]!);
      token.position.set(lat, y + PICKUP_HEIGHT, 0);
      group.add(token);
      tokens.push(token);
      baseY.push(y + PICKUP_HEIGHT);
      // What it flips to next, small on the corner, facing the oncoming driver (who looks along +z).
      const next = new THREE.Mesh(nextGeo, discMats[1]!);
      next.position.set(lat + NEXT_X, y + PICKUP_HEIGHT + NEXT_Y, -0.12);
      next.rotation.y = Math.PI;
      group.add(next);
      nexts.push(next);
      marks.push(new THREE.RingGeometry(0.95, 1.2, 28).rotateX(-Math.PI / 2).translate(lat, y + 0.08, 0));
    }
    const mark = new THREE.Mesh(mergeGeometries(marks), markMat);
    for (const m of marks) m.dispose();
    group.add(mark);
    // Perf: the row's frames are one instanced draw call; a taken pickup's frame is scaled to nothing.
    let frames: THREE.InstancedMesh | null = null;
    if (frame) {
      frames = new THREE.InstancedMesh(frame.geo, frame.mat, tokens.length);
      tokens.forEach((t, i) => {
        frames!.setMatrixAt(i, t.matrix.compose(t.position, t.quaternion, t.scale));
        frames!.setColorAt(i, itemColors[1]);
      });
      frames.computeBoundingSphere();
      frames.boundingSphere!.radius += FRAME_H;
      group.add(frames);
    }
    return { group, tokens, nexts, shown: [], shownNext: [], gold: false, baseY, frames };
  }

  function buildTrack(track: TrackDef) {
    clearTrack();
    builtFor = track;
    for (const def of track.itemRows ?? []) {
      const row = buildRow(track, def.progress, def.route ?? 0);
      rows.push(row);
      trackGroup.add(row.group);
    }
  }

  /** Ghost: one copy of the kart's model in the ghost material, standing in for the kart. */
  function buildGhosts(f: KartFx, src: THREE.Object3D) {
    {
      const mat = fxMats.ghost;
      const root = src.clone(true),
        a: THREE.Object3D[] = [],
        b: THREE.Object3D[] = [];
      // clone(true) keeps the child order, so the two walks line up node for node.
      src.traverse((o) => a.push(o));
      root.traverse((o) => b.push(o));
      const pairs: [THREE.Object3D, THREE.Object3D][] = [];
      for (let j = 0; j < a.length && j < b.length; j++) {
        const c = b[j],
          mesh = c as THREE.Mesh,
          o = c as THREE.Object3D & { isSprite?: boolean; isPoints?: boolean; isLine?: boolean };
        if (mesh.isMesh || o.isSprite || o.isPoints || o.isLine) {
          // Only the kart's own solid surfaces: no contact shadow, glass, sprites, lines or particles.
          if (
            !mesh.isMesh ||
            c.name === 'contact-shadow' ||
            (mesh.material as THREE.Material | undefined)?.transparent
          ) {
            c.visible = false;
            continue;
          }
          mesh.material = mat;
          mesh.castShadow = mesh.receiveShadow = false;
          mesh.frustumCulled = false;
          mesh.renderOrder = 2;
        }
        pairs.push([a[j], c]);
      }
      root.visible = false;
      fxGroup.add(root);
      f.ghosts.push({ root, pairs });
    }
  }
  /** Copy the kart's pose (wheels, body tilt, which detail level shows) onto a ghost copy, the root included. */
  function syncGhost(g: GhostCopy, src: THREE.Object3D) {
    for (const [from, to] of g.pairs) {
      to.position.copy(from.position);
      to.quaternion.copy(from.quaternion);
      to.scale.copy(from.scale);
      if (from !== src) to.visible = from.visible;
    }
  }
  /** Every kart solid again and every ghost copy gone (a new race, or items switched off). */
  function releaseGhosts(karts: readonly KartHandle[]) {
    seen.forEach((was, i) => {
      if (was?.hidden && karts[i]) {
        karts[i].group.visible = true;
        was.hidden = false;
      }
    });
    for (const f of fx) {
      if (!f) continue;
      for (const g of f.ghosts) fxGroup.remove(g.root);
      f.ghosts.length = 0;
    }
  }
  /** Hide (or show again) a kart's own model while its ghost copy stands in for it. */
  function setHidden(k: KartHandle, was: Seen, hide: boolean) {
    if (was.hidden === hide) return;
    was.hidden = hide;
    k.group.visible = !hide;
  }

  function bendWash(wash: THREE.Mesh, race: RaceState, s: KartState, p: THREE.Vector3, yaw: number) {
    const pos = wash.geometry.getAttribute('position') as THREE.BufferAttribute;
    const geo = geometryFor(race.track, s.route),
      sx = wash.scale.x,
      sz = wash.scale.z,
      c = Math.cos(yaw),
      sn = Math.sin(yaw);
    let hint = s.progress;
    for (let v = 0; v < pos.count; v++) {
      const lx = pos.getX(v) * sx,
        lz = pos.getZ(v) * sz;
      // Local x is across the kart, local z along it (negative = behind); the mesh turns by yaw about y.
      const wx = p.x + lx * c + lz * sn,
        wz = p.z - lx * sn + lz * c;
      const n = geo.nearest(wx, wz, hint);
      hint = n.progress;
      pos.setY(v, geo.surfaceHeightAt(wx, wz, n.progress) - p.y + WASH_LIFT);
    }
    pos.needsUpdate = true;
    wash.geometry.computeBoundingSphere();
  }
  function kartFx(i: number): KartFx {
    if (fx[i]) return fx[i];
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const o = new THREE.Mesh(g, m);
      o.visible = false;
      o.frustumCulled = false;
      fxGroup.add(o);
      return o;
    };
    // Each kart's water has its own copy of the sheet, bent every frame to lie on the road (see bendWash).
    const wash = mesh(geo.wash.clone(), fxMats.wash);
    // The water's shader works in metres: tell it this kart's water size just before it is drawn.
    wash.onBeforeRender = () => {
      fxMats.wash.uniforms.uSize.value.set(wash.scale.x, wash.scale.z);
      fxMats.wash.uniformsNeedUpdate = true;
    };
    const badge = new THREE.Sprite(badgeMats[1]!);
    badge.visible = false;
    badge.scale.setScalar(BADGE_SIZE);
    fxGroup.add(badge);
    return (fx[i] = {
      cable: mesh(geo.cable, fxMats.cable),
      knot: mesh(geo.knot, fxMats.cable),
      wash,
      jam: mesh(geo.jam, fxMats.jam),
      ghosts: [],
      shield: mesh(geo.bubble, fxMats.shield),
      bubble: mesh(geo.bubble, fxMats.trap),
      badge,
    });
  }

  /** The kart whose running item is most likely what just reached kart `i` (nearest one running it), or -1. */
  function nearestRunning(race: RaceState, i: number, running: (k: KartState) => boolean): number {
    const me = race.karts[i];
    let best = -1,
      bestD = Infinity;
    race.karts.forEach((o, j) => {
      if (j === i || !running(o)) return;
      const d = Math.hypot(o.pos.x - me.pos.x, o.pos.z - me.pos.z);
      if (d < bestD) {
        best = j;
        bestD = d;
      }
    });
    return best;
  }
  const by = (who: number) => (who < 0 ? '' : who === 0 ? 'your own' : 'by ' + (kartNames[who] ?? 'kart ' + (who + 1)));

  /**
   * See what changed for every kart since the last frame and react: splashes, sparks and pops where a hit
   * landed, and for the player (kart 0) a word on screen.
   */
  function react(race: RaceState, karts: readonly KartHandle[], time: number) {
    const fresh = seenRace !== race && (race.tick < lastTick || seenRace?.track !== race.track || race.tick < 5);
    if (fresh) {
      releaseGhosts(karts);
      seen.length = 0;
      lastDrops = new Map();
      landed.clear();
      inkBy = -1;
      callout.hidden = true;
      field.clear();
    }
    seenRace = race;
    lastTick = race.tick;
    const IT = ITEM_TUNING;
    // Drops: a bubble that is gone before its time was popped; a lobbed one splashes down when it lands.
    const drops = new Map<string, DropState>();
    for (const d of race.drops) {
      const key = dropKey(d);
      drops.set(key, d);
      if (race.tick < d.live) continue;
      if (d.live > d.born && !landed.has(key) && race.tick - d.live < 12)
        burst(
          d.kind === ITEM_WHIRLPOOL ? 'spray' : 'bubble',
          d.x,
          d.y + 0.4,
          d.z,
          d.kind === ITEM_WHIRLPOOL ? '#bfe4ff' : '#ffd0e6',
          14,
          7,
          0.16,
          { up: 1.1 },
        );
      landed.add(key);
    }
    for (const key of landed) if (!drops.has(key)) landed.delete(key);
    let poppedOwner = -1;
    for (const [key, d] of lastDrops) {
      if (drops.has(key) || race.tick >= d.until - 2) continue;
      if (d.kind === ITEM_BUBBLE_TRAP) {
        burst('bubble', d.x, d.y + 1.4, d.z, d.gold ? GOLD_COLOR : ITEM_COLORS[ITEM_BUBBLE_TRAP], 22, 9, 0.2, {
          up: 0.7,
          life: 0.8,
          spread: 1.6,
        });
        burst('sparkle', d.x, d.y + 1.4, d.z, '#ffffff', 10, 6, 0.12, { up: 0.8, gravity: 10, life: 0.45 });
        pop(d.x, d.y + 1.4, d.z, d.gold ? GOLD_COLOR : ITEM_COLORS[ITEM_BUBBLE_TRAP], 0.8);
        poppedOwner = d.owner;
      }
    }
    lastDrops = drops;
    for (let i = 0; i < race.karts.length; i++) {
      const s = race.karts[i],
        k = karts[i],
        was = (seen[i] ??= newSeen());
      if (!k) {
        continue;
      }
      const p = k.group.position,
        me = i === 0;
      const hits = s.fx & ~was.fx;
      // Picked something up.
      if (was.item === 0 && s.item > 0) {
        burst('sparkle', p.x, p.y + 1.3, p.z, s.gold ? GOLD_COLOR : ITEM_COLORS[s.item], s.gold ? 18 : 12, 6, 0.13, {
          up: 1.2,
          gravity: 9,
          life: 0.55,
          with: s,
        });
        pop(p.x, p.y + 1.3, p.z, s.gold ? GOLD_COLOR : ITEM_COLORS[s.item], 0.5, s);
        if (me)
          say(
            s.gold ? 'gold' : 'pickup',
            (s.gold ? 'GOLD ' : '') + ITEM_LABELS[s.item].toUpperCase(),
            'Tap: ' + ITEM_HINTS[s.item].tap + '  ·  Hold: ' + ITEM_HINTS[s.item].hold,
            time,
            2.2,
          );
      }
      // Used it.
      if (was.item > 0 && s.item === 0 && !(s.bubbled > 0)) {
        burst('sparkle', p.x, p.y + 1, p.z, ITEM_COLORS[was.item], 10, 8, 0.14, { up: 0.8, with: s });
        if (was.item === ITEM_SQUID_INK) {
          inkBy = i;
          inkAt = time;
        }
      }
      // Hooked: sparks where the line bites.
      if (hits & FX_TOWED) {
        burst('spark', p.x, p.y + 1, p.z, ITEM_COLORS[ITEM_TOW_HOOK], 12, 9, 0.12, { up: 0.7, with: s });
        if (me)
          say(
            'hit',
            ITEM_HIT_WORDS[ITEM_TOW_HOOK],
            by(race.karts.findIndex((o) => o.tow > 0 && o.towTarget === 0)),
            time,
          );
      }
      // Drove into someone's water: spray. It keeps spraying a little while the kart is in it.
      if (hits & FX_IN_WASH) {
        burst('spray', p.x, p.y + 0.6, p.z, '#e8fbff', 20, 10, 0.17, { up: 1.3 });
        burst('spray', p.x, p.y + 0.6, p.z, ITEM_COLORS[ITEM_BACKWASH], 12, 8, 0.14, { up: 1 });
        if (me) say('hit', ITEM_HIT_WORDS[ITEM_BACKWASH], by(nearestRunning(race, 0, (o) => o.wash > 0)), time);
      } else if (s.fx & FX_IN_WASH && Math.random() < 0.35)
        burst('spray', p.x, p.y + 0.4, p.z, '#e8fbff', 2, 6, 0.12, { up: 1.4, life: 0.4 });
      // Short-circuited: sparks, and a few more while it lasts.
      if (hits & FX_JAMMED) {
        burst('spark', p.x, p.y + 1.1, p.z, ITEM_COLORS[ITEM_JAMMER], 18, 11, 0.1, { up: 0.9, life: 0.4, with: s });
        if (me) say('hit', ITEM_HIT_WORDS[ITEM_JAMMER], by(nearestRunning(race, 0, (o) => o.jam > 0)), time);
      } else if (s.fx & FX_JAMMED && Math.random() < 0.3)
        burst('spark', p.x, p.y + 1.1, p.z, ITEM_COLORS[ITEM_JAMMER], 1, 9, 0.08, { up: 0.9, life: 0.3, with: s });
      if (hits & FX_WHIRL) {
        burst('spray', p.x, p.y + 0.5, p.z, '#cfe6ff', 16, 9, 0.15, { up: 1.2 });
        if (me) {
          let owner = -1,
            bestD = Infinity;
          for (const d of race.drops) {
            if (d.kind !== ITEM_WHIRLPOOL) continue;
            const dd = Math.hypot(d.x - s.pos.x, d.z - s.pos.z);
            if (dd < bestD) {
              bestD = dd;
              owner = d.owner;
            }
          }
          say('hit', ITEM_HIT_WORDS[ITEM_WHIRLPOOL], by(owner), time);
        }
      }
      if (was.inked <= 0 && s.inked > 0) {
        burst('ink', p.x, p.y + 1.6, p.z, INK, 22, 7, 0.2, { up: 0.6, life: 0.75, with: s });
        if (me) say('hit', ITEM_HIT_WORDS[ITEM_SQUID_INK], by(time - inkAt < 0.5 ? inkBy : -1), time);
      }
      if (was.bubbled <= 0 && s.bubbled > 0) {
        if (me)
          say(
            'hit',
            ITEM_HIT_WORDS[ITEM_BUBBLE_TRAP],
            poppedOwner === 0 ? 'by your own bubble' : by(poppedOwner),
            time,
          );
      }
      // The bubble round a trapped kart bursts when its time is up.
      if (was.bubbled > 0 && s.bubbled <= 0) {
        burst('bubble', p.x, p.y + 1.2, p.z, ITEM_COLORS[ITEM_BUBBLE_TRAP], 18, 9, 0.17, { up: 0.6, spread: 1.8 });
        pop(p.x, p.y + 1.2, p.z, ITEM_COLORS[ITEM_BUBBLE_TRAP], 0.9);
      }
      // A shield that took a hit (the kart is briefly untouchable afterwards): it bursts.
      const lostHit = (was.vr & VR_SHIELD_DOUBLE) !== 0 && (s.vr & VR_SHIELD_DOUBLE) === 0 && s.shield > 0;
      if ((was.shield > 0 && s.shield <= 0 && s.guard > IT.guardSeconds - 0.5) || lostHit) {
        burst('bubble', p.x, p.y + 1, p.z, lostHit ? GOLD_COLOR : ITEM_COLORS[ITEM_BUBBLE_SHIELD], 22, 10, 0.17, {
          up: 0.7,
          spread: 2,
          with: s,
        });
        pop(p.x, p.y + 1, p.z, lostHit ? GOLD_COLOR : ITEM_COLORS[ITEM_BUBBLE_SHIELD], 0.9, s);
        if (me)
          say(
            'good',
            lostHit ? 'SHIELD HIT' : 'SHIELD POPPED',
            lostHit ? 'one hit left' : 'it took the hit',
            time,
            1.3,
          );
      }
      if (s.jam > 0 && was.jam <= 0) was.jamStart = time;
      was.item = s.item;
      was.gold = s.gold;
      was.fx = s.fx;
      was.inked = s.inked;
      was.bubbled = s.bubbled;
      was.shield = s.shield;
      was.vr = s.vr;
      was.jam = s.jam;
    }
  }

  return {
    /** Icon image (data URL) for an item id, for HUD and help screens. */
    iconUrl: (item: number, gold = false) => (item > 0 && item <= ITEM_COUNT ? itemIconUrl(item, { gold }) : ''),
    /** The karts' names, in the same order as the karts passed to update() (for "by ..." in the player's callout). */
    setKartNames(names: readonly string[]) {
      kartNames = names;
    },
    /**
     * How kart i's model should sit this frame because of an item (floating in a bubble, rocking in a
     * whirlpool, shaking when short-circuited). Zero in a no-items race. Worked out in the last update().
     */
    pose: (i: number): Readonly<KartPose> => poses[i] ?? REST,
    /**
     * Call once per rendered frame. Draws nothing unless `race` is an items race.
     * `karts[i].group` must be kart i's (interpolated) scene object; `time` is seconds, for pulsing.
     * Kart 0 is the player: pickups turn gold while the player would take a gold item.
     */
    update(race: RaceState | null, karts: readonly KartHandle[], time: number, eye?: THREE.Vector3) {
      const on = !!race && race.items;
      root.visible = on;
      const dt = Math.min(0.05, Math.max(0, time - lastTime));
      lastTime = time;
      if (!callout.hidden && (time > calloutUntil || !on)) callout.hidden = true;
      if (!on || !race) {
        for (const pz of poses) {
          pz.lift = 0;
          pz.roll = 0;
          pz.pitch = 0;
        }
        releaseGhosts(karts);
        return;
      }
      if (builtFor !== race.track) buildTrack(race.track);
      const IT = ITEM_TUNING;
      for (const m of [
        fxMats.shield,
        fxMats.shieldGold,
        fxMats.trap,
        fxMats.trapGold,
        fxMats.whirl,
        fxMats.whirlGold,
        fxMats.wash,
        fxMats.ghost,
      ])
        m.uniforms.uTime.value = time;
      react(race, karts, time);
      field.update(dt, eye);
      // Pickups: each shows the item it gives right now (and, small, the next one); a taken one is hidden until
      // the sim brings it back. All of them flip together on the beat.
      const gold = takesGold(race, 0);
      const beatTick = race.tick % ITEM_BEAT_TICKS;
      // The face spins round once as the beat turns over (half before the flip, half after, so the new icon lands facing you).
      const flip =
        beatTick < FLIP_TICKS / 2
          ? beatTick / FLIP_TICKS + 0.5
          : beatTick >= ITEM_BEAT_TICKS - FLIP_TICKS / 2
            ? (beatTick - (ITEM_BEAT_TICKS - FLIP_TICKS / 2)) / FLIP_TICKS
            : 0;
      rows.forEach((row, r) => {
        row.group.visible = !eye || eye.distanceToSquared(row.group.position) < ROW_DRAW_DISTANCE * ROW_DRAW_DISTANCE;
        const state = race.pickups[r];
        if (!row.group.visible || !state) return;
        const fr = row.frames;
        const recolor = row.gold !== gold;
        row.gold = gold;
        for (let slot = 0; slot < row.tokens.length; slot++) {
          const token = row.tokens[slot],
            next = row.nexts[slot],
            pickup = state[slot];
          token.visible = !!pickup && pickup.back === 0;
          next.visible = token.visible && !!fr;
          if (!token.visible) {
            if (fr) {
              fr.setMatrixAt(slot, hidden);
            }
            row.shown[slot] = 0;
            continue;
          }
          const item = pickupShows(race, r, slot),
            after = pickupShows(race, r, slot, race.tick + ITEM_BEAT_TICKS);
          if (row.shown[slot] !== item || recolor) {
            row.shown[slot] = item;
            if (fr) {
              token.material = discMats[item]!;
              fr.setColorAt(slot, gold ? frameGold : frameTints[item]);
              fr.instanceColor!.needsUpdate = true;
            } else token.material = tokenMats[item]!;
          }
          if (row.shownNext[slot] !== after) {
            row.shownNext[slot] = after;
            next.material = discMats[after]!;
          }
          token.position.y = row.baseY[slot] + 0.18 * Math.sin(time * 2.6 + slot);
          next.position.y = token.position.y + NEXT_Y;
          if (fr) {
            // The frame sways (a full turn would show it edge-on); the face spins inside it on the beat.
            const sway = 0.55 * Math.sin(time * 1.7 + slot * 1.3);
            token.rotation.y = sway;
            token.updateMatrix();
            fr.setMatrixAt(slot, token.matrix);
            token.rotation.y = Math.PI + sway + flip * Math.PI * 2;
          } else token.rotation.y = time * 1.8 + slot * 1.3 + flip * Math.PI * 2;
        }
        if (fr) fr.instanceMatrix.needsUpdate = true;
      });
      // Bubble Traps and Whirlpools on the road. A lobbed one flies in an arc from where it was thrown, growing as it comes.
      let nb = 0,
        nw = 0;
      for (const d of race.drops) {
        const radius = dropRadius(d, IT),
          flying = race.tick < d.live;
        const t = flying ? Math.min(1, Math.max(0, (race.tick - d.born) / Math.max(1, d.live - d.born))) : 1;
        tmpA.set(
          d.ox + (d.x - d.ox) * t,
          d.oy + (d.y - d.oy) * t + (flying ? LOB_ARC * 4 * t * (1 - t) : 0),
          d.oz + (d.z - d.oz) * t,
        );
        if (d.kind === ITEM_WHIRLPOOL && !flying) {
          const o = dropWhirls[nw++];
          if (!o) continue;
          // It opens up when it lands and closes as its time runs out.
          const open = Math.min(1, (race.tick - d.live) / 20, (d.until - race.tick) / 30);
          o.visible = true;
          o.material = d.gold ? fxMats.whirlGold : fxMats.whirl;
          o.position.copy(tmpA);
          o.scale.setScalar(radius * Math.max(0.05, open));
        } else {
          const o = dropBubbles[nb++];
          if (!o) continue;
          const size =
            d.kind === ITEM_WHIRLPOOL
              ? 1.1
              : radius * (flying ? 0.45 + 0.55 * t : 1 + 0.06 * Math.sin(time * 3 + d.born));
          o.visible = true;
          o.material = d.gold ? fxMats.trapGold : fxMats.trap;
          o.position.copy(tmpA);
          o.position.y += flying ? 1 : radius + 0.25 + 0.12 * Math.sin(time * 2.2 + d.born);
          o.scale.setScalar(size);
        }
      }
      for (let i = nb; i < dropBubbles.length; i++) dropBubbles[i].visible = false;
      for (let i = nw; i < dropWhirls.length; i++) dropWhirls[i].visible = false;
      // The player's Tow Hook: mark the kart it would take. Solid for a tap, faint when only the long line (hold) reaches.
      reticle.visible = false;
      const me = race.karts[0];
      if (me && me.item === ITEM_TOW_HOOK && !me.finished && karts[0]) {
        const G = me.gold === 1 ? GOLD_SCALE : 1;
        let best = -1,
          bestGap = Infinity;
        race.karts.forEach((o, j) => {
          if (j === 0 || o.finished || o.respawn > 0 || o.phase > 0 || Math.abs(o.pos.y - me.pos.y) > 3) return;
          const gap = progressDelta(o.progress, me.progress) * race.track.length;
          if (gap > 0 && gap <= IT.towLongRange * G && gap < bestGap) {
            best = j;
            bestGap = gap;
          }
        });
        const k = karts[best];
        if (k) {
          const tap = bestGap <= IT.towRange * G;
          reticle.visible = true;
          reticle.position.set(k.group.position.x, k.group.position.y + 1.1, k.group.position.z);
          reticle.scale.setScalar((tap ? 3.6 : 2.8) * (1 + 0.07 * Math.sin(time * 9)));
          reticle.material.opacity = tap ? 1 : 0.45;
        }
      }
      // Running items.
      fxMats.jam.opacity = 0.45 + 0.25 * Math.sin(time * 18);
      fxMats.ghost.uniforms.uOpacity.value = 0.8 + 0.15 * Math.sin(time * 9);
      for (let i = 0; i < race.karts.length; i++) {
        const s = race.karts[i],
          k = karts[i];
        if (!k) continue;
        const was = (seen[i] ??= newSeen()),
          pose = (poses[i] ??= { lift: 0, roll: 0, pitch: 0 });
        const jammed = (s.fx & FX_JAMMED) !== 0,
          wet = (s.fx & FX_IN_WASH) !== 0,
          whirl = (s.fx & FX_WHIRL) !== 0;
        // The kart's own model: floating up in a bubble, rocking in water, shaking when short-circuited.
        was.float += ((s.bubbled > 0 ? 1 : 0) - was.float) * Math.min(1, dt * (s.bubbled > 0 ? 7 : 12));
        pose.lift = was.float * (1 + 0.12 * Math.sin(time * 4 + i));
        pose.roll =
          was.float * 0.2 * Math.sin(time * 5.1 + i) +
          (whirl ? 0.16 * Math.sin(time * 9 + i) : 0) +
          (wet ? 0.06 * Math.sin(time * 14 + i) : 0) +
          (jammed ? 0.05 * Math.sin(time * 47 + i) : 0);
        pose.pitch = was.float * 0.13 * Math.sin(time * 4.3 + i) + (jammed ? 0.03 * Math.sin(time * 39) : 0);
        const active =
          s.tow > 0 ||
          s.wash > 0 ||
          s.jam > 0 ||
          s.phase > 0 ||
          s.shield > 0 ||
          s.bubbled > 0 ||
          s.inked > 0 ||
          s.fx !== 0;
        if (!active && !fx[i]) continue;
        const f = kartFx(i),
          p = k.group.position,
          yaw = k.group.rotation.y;
        // Tow Hook: a rope from the hooker to its target, with a knot where it bites, thrumming while it pulls.
        const target = s.tow > 0 ? karts[s.towTarget] : undefined;
        f.cable.visible = f.knot.visible = !!target;
        if (target) {
          tmpA.copy(p);
          tmpA.y += 1;
          tmpB.copy(target.group.position);
          tmpB.y += 1;
          f.cable.position.copy(tmpA).lerp(tmpB, 0.5);
          const thrum = 1 + 0.5 * Math.sin(time * 40);
          f.cable.scale.set(thrum, thrum, Math.max(0.01, tmpA.distanceTo(tmpB)));
          f.cable.lookAt(tmpB);
          f.knot.position.copy(tmpB);
          f.knot.scale.setScalar(1 + 0.25 * Math.sin(time * 20));
        }
        f.wash.visible = s.wash > 0 && !s.airborne;
        if (f.wash.visible) {
          const long = (s.vr & VR_WASH_LONG) !== 0;
          f.wash.position.copy(p);
          f.wash.rotation.y = yaw;
          f.wash.scale.set(
            2 * (long ? IT.washLongHalfWidth : IT.washHalfWidth),
            1,
            long ? IT.washLongLength : IT.washLength,
          );
          bendWash(f.wash, race, s, p, yaw);
          // Spray off the back of the kart throwing it.
          if (Math.random() < 0.6)
            burst('spray', p.x - Math.sin(yaw) * 2, p.y + 0.3, p.z - Math.cos(yaw) * 2, '#e8fbff', 1, 7, 0.13, {
              up: 1.5,
              life: 0.45,
              spread: 2,
            });
        }
        // Short Circuit: a ring that bursts outward from the kart, then holds at its reach.
        f.jam.visible = s.jam > 0;
        if (f.jam.visible) {
          const reach = s.vr & VR_JAM_WIDE ? IT.jamWideRadius : IT.jamRadius,
            out = Math.min(1, (time - was.jamStart) / 0.35);
          f.jam.position.copy(p);
          f.jam.scale.setScalar(reach * (1 - (1 - out) * (1 - out)));
        }
        // Ghost: the kart turns into one see-through copy of itself (no afterimages). Over its last GHOST_BLINK seconds
        // it blinks between ghost and solid, faster and faster, so you can see it running out.
        if (s.phase > 0) {
          if (!f.ghosts.length) buildGhosts(f, k.group);
          let ghosting = true;
          if (s.phase < GHOST_BLINK) {
            // Blink phase is the integral of a rate that climbs from slow to fast as the timer runs down.
            const u = 1 - s.phase / GHOST_BLINK,
              [r0, r1] = GHOST_BLINK_RATE;
            const cycles = GHOST_BLINK * (r0 * u + ((r1 - r0) * u * u) / 2);
            ghosting = cycles % 1 < 0.55;
          }
          setHidden(k, was, ghosting);
          for (const g of f.ghosts) {
            g.root.visible = ghosting;
            if (ghosting) syncGhost(g, k.group);
          }
        } else if (f.ghosts.length || was.hidden) {
          setHidden(k, was, false);
          for (const g of f.ghosts) fxGroup.remove(g.root);
          f.ghosts.length = 0;
        }
        // Bubble Shield: a bubble round the kart; gold while it still has its second hit. It flickers as it runs out.
        f.shield.visible = s.shield > 0 && (s.shield > 1.2 || Math.sin(time * 26) > -0.3);
        if (f.shield.visible) {
          f.shield.material = s.vr & VR_SHIELD_DOUBLE ? fxMats.shieldGold : fxMats.shield;
          f.shield.position.set(p.x, p.y + 0.8, p.z);
          f.shield.scale.set(1.6, 1.35, 2.15);
          f.shield.rotation.y = yaw;
        }
        // Caught in a Bubble Trap: the bubble wobbles round the kart (which floats up inside it: pose()).
        f.bubble.visible = s.bubbled > 0;
        if (f.bubble.visible) {
          const w = 0.08 * Math.sin(time * 9);
          f.bubble.position.set(p.x, p.y + 1, p.z);
          f.bubble.scale.set(1.9 * (1 + w), 1.75 * (1 - w), 2.2 * (1 + w));
          f.bubble.rotation.y = yaw;
        }
        // Inked: ink keeps boiling off the kart until it clears.
        if (s.inked > 0 && Math.random() < dt * 16) inkTrail(p.x, p.y, p.z, s);
        // A badge over a rival showing what has it. (The player sees it on their own screen instead.)
        const has =
          i === 0
            ? 0
            : s.inked > 0
              ? ITEM_SQUID_INK
              : jammed
                ? ITEM_JAMMER
                : s.fx & FX_TOWED
                  ? ITEM_TOW_HOOK
                  : wet
                    ? ITEM_BACKWASH
                    : whirl
                      ? ITEM_WHIRLPOOL
                      : 0;
        f.badge.visible = has > 0;
        if (has) {
          f.badge.material = badgeMats[has]!;
          f.badge.position.set(p.x, p.y + 3.1 + 0.12 * Math.sin(time * 6 + i), p.z);
          const size = eye ? Math.min(1, eye.distanceTo(f.badge.position) / BADGE_FULL_SIZE_M) : 1;
          f.badge.scale.setScalar(BADGE_SIZE * size);
          f.badge.visible = size > 0.25;
        }
      }
    },
  };
}
export type ItemsView = ReturnType<typeof createItemsView>;

/**
 * The HUD item slot. Shows the held item (gold-rimmed for a gold one) and its name; pressing it is the item
 * button (touch and mouse). While the button is held a ring fills: when it is full the item's second form fires.
 * `onHold(true/false)` reports press and release.
 */
export function createItemSlot(view: ItemsView, onHold: (down: boolean) => void) {
  const el = document.createElement('button');
  el.id = 'item-slot';
  el.type = 'button';
  el.hidden = true;
  el.className = 'empty';
  el.innerHTML =
    '<span class="item-charge" aria-hidden="true"></span><img alt="" draggable="false"><span class="item-key" aria-hidden="true">E</span><span class="item-name" aria-hidden="true"></span>';
  document.getElementById('app')!.appendChild(el);
  const img = el.querySelector('img')!,
    name = el.querySelector<HTMLElement>('.item-name')!;
  const down = (e: Event) => {
      e.preventDefault();
      onHold(true);
    },
    up = () => onHold(false);
  el.addEventListener('pointerdown', down);
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  let shown = -1,
    shownCharge = -1;
  return {
    /**
     * `item`: the id held (0 = none); `visible`: false in a no-items race; `gold`: the catch-up version;
     * `charge`: 0..1, how far the button has been held toward the second form.
     */
    set(item: number, visible: boolean, gold = false, charge = 0) {
      if (el.hidden === visible) el.hidden = !visible;
      const c = Math.round(Math.min(1, Math.max(0, charge)) * 20);
      if (c !== shownCharge) {
        shownCharge = c;
        el.style.setProperty('--charge', String(c * 5) + '%');
        el.classList.toggle('charging', c > 0);
      }
      const key = item + (gold ? 100 : 0);
      if (key === shown) return;
      shown = key;
      el.classList.toggle('empty', item === 0);
      el.classList.toggle('gold', gold && item > 0);
      if (item > 0) {
        img.src = view.iconUrl(item, gold);
        name.textContent = ITEM_LABELS[item];
      }
      el.setAttribute('aria-label', item > 0 ? 'Use item: ' + (gold ? 'gold ' : '') + ITEM_LABELS[item] : 'No item');
      // Restart the pop animation for a new item.
      if (item > 0) {
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = '';
      }
    },
  };
}
/** Names for logs and help text. */
export const itemName = (item: number) => ITEM_LABELS[item] || ITEM_NAMES[item] || '';
