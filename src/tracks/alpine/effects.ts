// Sno-Fi Summit: weather and hazard effects (visual only).
//
// storm cloud "looks too much like a T shape". Snow is now makeSnow below: soft round flakes that drift, flutter
// and are blown sideways in the blizzard (the streaks of makeRain are no longer used here). The storm is a
// long front of cloud towers of uneven height ('front'), not one anvil.
//
//  - Rain "looks very square and blocky, more like snowflakes": rain is now thin slanted streaks (one
//    LineSegments draw call), animated on the GPU and wrapped round the camera so it doesn't drag along.
//  - Under a bridge, in the grotto or the storm drain there should be no rain: the renderer fades it out.
//  - The storm cloud "looks like a solid purple blob": a painted cumulonimbus (procedural canvas: billowing
//    puffs, shaded underside, a gold rim where the low sun catches it), in layers, plus an overcast deck that
//    rolls overhead once the storm breaks.
//  - Geysers "shake and vibrate, don't look like water": a layered column with rising streaks, a spray crown
//    falling back, a foam ring at the base; it rises and drops smoothly.
//  - The tipping bucket pours a visible stream of water and wet sand.
import * as THREE from 'three';
import { mulberry32 } from '../../random.ts';

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// --------------------------------------------------------------------------- rain
export type Rain = {
  obj: THREE.LineSegments;
  update(t: number, cam: THREE.Vector3, amount: number): void;
  dispose(): void;
};
/** Falling streaks round the camera. Defaults are rain; Sno-Fi Summit passes slow, short, wind-blown white ones (snow). */
export function makeRain(
  count: number,
  o: { speed?: number; len?: number; wind?: [number, number]; color?: number } = {},
): Rain {
  const R = mulberry32(9),
    W = 80,
    H = 46,
    SP = o.speed ?? 26,
    LN = o.len ?? 1.5,
    WD = o.wind ?? [0.22, 0.1];
  const pos = new Float32Array(count * 6),
    end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = (R() - 0.5) * W,
      y = R() * H,
      z = (R() - 0.5) * W;
    pos.set([x, y, z, x, y, z], i * 6);
    end[i * 2] = 0;
    end[i * 2 + 1] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uAmount: { value: 0 },
      uColor: { value: new THREE.Color(o.color ?? 0xd6e6ee) },
    },
    vertexShader: /* glsl */ `
uniform float uTime;uniform vec3 uCam;attribute float aEnd;varying float vA;
const float W=${W.toFixed(1)},H=${H.toFixed(1)},SPEED=${SP.toFixed(2)},LEN=${LN.toFixed(2)};
const vec2 WIND=vec2(${WD[0].toFixed(2)},${WD[1].toFixed(2)});
void main(){
 vec3 p=position;
 float y=mod(p.y-uTime*SPEED-uCam.y,H);// world-anchored, wrapped round the camera
 vec2 xz=mod(p.xz-uCam.xz+uTime*SPEED*WIND+W*.5,W)-W*.5;
 vec3 w=vec3(xz.x+uCam.x,y+uCam.y-H*.45,xz.y+uCam.z);
 w+=aEnd*vec3(-WIND.x,1.,-WIND.y)*LEN;// the streak trails up and upwind of the falling drop
 vec4 mv=viewMatrix*vec4(w,1.);
 // fade with distance and near the box edges so the wrap never pops
 float d=length(w.xz-uCam.xz)/(W*.5);
 vA=(1.-smoothstep(.55,1.,d))*mix(.25,.75,aEnd);
 gl_Position=projectionMatrix*mv;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;uniform float uAmount;varying float vA;
void main(){gl_FragColor=vec4(uColor,vA*uAmount*.55);}`,
  });
  const obj = new THREE.LineSegments(geo, mat);
  obj.frustumCulled = false;
  obj.renderOrder = 3;
  obj.visible = false;
  return {
    obj,
    update(t, cam, amount) {
      obj.visible = amount > 0.01;
      mat.uniforms.uTime.value = t;
      mat.uniforms.uCam.value.copy(cam);
      mat.uniforms.uAmount.value = amount;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

// --------------------------------------------------------------------------- snow
export type Snow = {
  obj: THREE.Points;
  update(t: number, cam: THREE.Camera, amount: number, gale: number): void;
  dispose(): void;
};
/**
 * Snowflakes round the camera: one draw call of soft round points in a box that wraps round the camera, so
 * the fall never drags along with it. Every flake has its own size, fall speed and flutter. `amount` (0..1) is
 * how many of them show (a few all race, all of them in the blizzard) and `gale` (0..1) how hard the wind
 * drives them sideways. Flakes are drawn bigger the nearer they are, as real ones look through a windscreen.
 */
export function makeSnow(count: number, renderer: THREE.WebGLRenderer): Snow {
  const R = mulberry32(21),
    W = 64,
    H = 38;
  const pos = new Float32Array(count * 3),
    seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    pos.set([(R() - 0.5) * W, R() * H, (R() - 0.5) * W], i * 3);
    // x: when it shows (0 = always .. 1 = only in the thick of it), y: size, z: fall speed, w: flutter phase
    seed.set([R(), 0.55 + R() * R() * 1.6, 0.7 + R() * 0.9, R() * 6.283], i * 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uAmount: { value: 0 },
      uGale: { value: 0 },
      uPx: { value: 1 },
      uScale: { value: 600 },
    },
    vertexShader: /* glsl */ `
uniform float uTime,uAmount,uGale,uPx,uScale;uniform vec3 uCam;attribute vec4 aSeed;varying float vA;varying float vSoft;
const float W=${W.toFixed(1)},H=${H.toFixed(1)};
void main(){
 vec3 p=position;
 // fall: slow and floating in calm air, harder and flatter in the gale (which blows across the resort)
 float fall=(1.7+2.3*uGale)*aSeed.z;
 vec2 wind=vec2(1.2,.5)*(1.+10.*uGale)*(.75+.5*aSeed.z);
 // flutter: each flake swings on its own little spiral
 vec2 sway=vec2(sin(uTime*1.7*aSeed.z+aSeed.w),cos(uTime*1.3*aSeed.z+aSeed.w*1.7))*(.55-.25*uGale);
 float y=mod(p.y-uTime*fall-uCam.y,H);// world-anchored, wrapped round the camera
 vec2 xz=mod(p.xz-uCam.xz+uTime*wind+sway+W*.5,W)-W*.5;
 vec3 w=vec3(xz.x+uCam.x,y+uCam.y-H*.42,xz.y+uCam.z);
 vec4 mv=viewMatrix*vec4(w,1.);
 float d=length(w-uCam);
 // fade near the box's edges so the wrap never pops, and right at the lens
 float edge=1.-smoothstep(.62,1.,max(abs(xz.x),abs(xz.y))/(W*.5));
 float show=step(aSeed.x,uAmount);
 vA=show*edge*smoothstep(.6,2.5,d)*(.55+.45*aSeed.y*.5);
 float size=aSeed.y*(.085+.03*uGale)*uScale/max(1.,-mv.z);
 gl_PointSize=clamp(size,1.5*uPx,26.*uPx);
 // big near flakes are out of focus: softer and fainter
 vSoft=smoothstep(7.,22.,size/uPx);
 vA*=1.-.45*vSoft;
 gl_Position=projectionMatrix*mv;
}`,
    fragmentShader: /* glsl */ `
varying float vA;varying float vSoft;
void main(){
 vec2 c=gl_PointCoord-.5;float r=length(c)*2.;
 float a=smoothstep(1.,mix(.35,0.,vSoft),r);
 if(a*vA<.01)discard;
 gl_FragColor=vec4(vec3(1.),a*vA);
}`,
  });
  const obj = new THREE.Points(geo, mat);
  obj.frustumCulled = false;
  obj.renderOrder = 4;
  obj.visible = false;
  obj.name = 'snow';
  return {
    obj,
    update(t, cam, amount, gale) {
      obj.visible = amount > 0.01;
      // pixels per metre at one metre from the lens, in the drawing buffer (so flakes keep their size at any resolution)
      const h = renderer.domElement.height;
      mat.uniforms.uScale.value = cam.projectionMatrix.elements[5] * h * 0.5;
      mat.uniforms.uPx.value = Math.max(0.5, h / 720);
      mat.uniforms.uTime.value = t;
      mat.uniforms.uCam.value.copy(cam.position);
      mat.uniforms.uAmount.value = amount;
      mat.uniforms.uGale.value = gale;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** A soft, lumpy cloud of thrown snow (for billboards): where the Yeti's drift bursts. */
export function puffTexture(): THREE.CanvasTexture {
  return canvas(128, 128, (c) => {
    const r = mulberry32(17);
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.283,
        d = r() * 30,
        x = 64 + Math.cos(a) * d,
        y = 64 + Math.sin(a) * d,
        s = 16 + r() * 22;
      const g = c.createRadialGradient(x, y, 0, x, y, s);
      g.addColorStop(0, 'rgba(255,255,255,.5)');
      g.addColorStop(0.6, 'rgba(244,249,255,.22)');
      g.addColorStop(1, 'rgba(240,247,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
    }
  });
}

// --------------------------------------------------------------------------- the storm cloud
/**
 * A painted cloud. Hundreds of round billows are summed into a height field (so they merge into one
 * cauliflower surface instead of stacking as balls), roughened with fractal noise, then lit like a relief
 * from the low sun at the upper left: bright billow tops, violet-grey shadowed flanks, a dark rain-heavy base
 * and a warm gold rim on the sunward edges. `front` is a stretch of the snow front: a broad wall of cloud with
 * a few heaped towers of different heights and no flat top (every seed gives a different skyline), `anvil` the
 * old thunderhead (not used here), `bank` a low wall of cloud, `deck` the ragged overcast that rolls
 * overhead once the storm breaks.
 */
export function cloudTexture(seed: number, kind: 'anvil' | 'bank' | 'deck' | 'front'): THREE.CanvasTexture {
  const W = kind === 'deck' ? 384 : 768,
    H = 384;
  const r = mulberry32(seed),
    perm = new Uint8Array(512);
  {
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  }
  const fade = (t: number) => t * t * (3 - 2 * t);
  const val = (x: number, y: number) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      u = fade(x - xi),
      v = fade(y - yi),
      X = xi & 255,
      Y = yi & 255;
    const a = perm[X + perm[Y]],
      b = perm[X + 1 + perm[Y]],
      c = perm[X + perm[Y + 1]],
      d = perm[X + 1 + perm[Y + 1]];
    return ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v) / 255;
  };
  const fbm = (x: number, y: number) => {
    let s = 0,
      a = 0.5,
      f = 1;
    for (let i = 0; i < 5; i++) {
      s += a * val(x * f, y * f);
      a *= 0.5;
      f *= 2.07;
    }
    return s / 0.97;
  };
  const Hf = new Float32Array(W * H);
  const puff = (cx: number, cy: number, rad: number, amp = 0.65) => {
    const x0 = Math.max(0, Math.floor(cx - rad)),
      x1 = Math.min(W - 1, Math.ceil(cx + rad)),
      y0 = Math.max(0, Math.floor(cy - rad)),
      y1 = Math.min(H - 1, Math.ceil(cy + rad));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        if (d2 < rad * rad) {
          const h = Math.sqrt(rad * rad - d2) * amp,
            k = y * W + x;
          Hf[k] = Math.max(Hf[k], h) + h * 0.12;
        }
      }
  };
  if (kind === 'anvil') {
    // broad base, a towering core of cauliflower billows, the flat anvil spreading at the top
    for (let i = 0; i < 60; i++) puff(W * (0.2 + 0.6 * r()), H * (0.74 + 0.1 * r()), 18 + r() * 30, 0.45);
    for (let i = 0; i < 170; i++) {
      const f = r() ** 0.8,
        x = W * (0.5 + (r() - 0.5) * (0.2 + 0.1 * f) + 0.04 * f),
        y = H * (0.8 - 0.55 * f);
      puff(x, y, (10 + r() * 38) * (1 - 0.35 * f));
    }
    for (let i = 0; i < 90; i++) {
      const f = 0.3 + 0.7 * r(),
        x = W * (0.5 + (r() - 0.5) * (0.24 + 0.1 * f)),
        y = H * (0.8 - 0.55 * f) - 8;
      puff(x, y, 6 + r() * 12, 0.7);
    }
    for (let i = 0; i < 120; i++) {
      const x = W * (0.16 + 0.72 * r()),
        y = H * (0.19 + 0.06 * r() + 0.05 * (x / W - 0.5));
      puff(x, y, 10 + r() * 22, 0.5);
    }
  } else if (kind === 'front') {
    // a wall of cloud along the bottom, and three to five towers heaped on it: each a pile of billows that narrows
    // as it climbs, leans a little, and ends in a rounded head at its own height
    for (let i = 0; i < 150; i++) {
      const x = W * (0.02 + 0.96 * r()),
        y = H * (0.66 + 0.26 * r());
      puff(x, y, 16 + r() * 30, 0.5);
    }
    const towers = 3 + Math.floor(r() * 3);
    for (let k = 0; k < towers; k++) {
      const cx = W * (0.12 + (0.76 * (k + 0.2 + 0.6 * r())) / towers),
        top = 0.1 + 0.42 * r(),
        wide = 0.07 + 0.07 * r(),
        lean = (r() - 0.5) * 0.1;
      for (let i = 0; i < 70; i++) {
        const f = r() ** 0.75,
          y = H * (0.78 - (0.78 - top) * f),
          x = cx + W * ((r() - 0.5) * 2 * wide * (1 - 0.55 * f) + lean * f);
        puff(x, y, (12 + r() * 30) * (1 - 0.4 * f), 0.6);
      }
      // the head: a knot of bright billows
      for (let i = 0; i < 16; i++) {
        const a = r() * 6.283,
          d = r() * W * wide * 0.45;
        puff(cx + W * lean + Math.cos(a) * d, H * top + Math.abs(Math.sin(a)) * d * 0.6 + 6, 9 + r() * 14, 0.7);
      }
    }
  } else if (kind === 'bank') {
    for (let i = 0; i < 180; i++) {
      const x = W * (0.06 + 0.88 * r()),
        top = 0.45 + 0.25 * (1 - Math.sin((x / W) * Math.PI)),
        y = H * (top + r() * (0.9 - top));
      puff(x, y, 14 + r() * 34, 0.55);
    }
  } else {
    for (let i = 0; i < 260; i++) puff(W * r(), H * r(), 14 + r() * 34, 0.4);
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!,
    img = c.createImageData(W, H),
    px = img.data;
  // fractal roughness on the surface and erosion at the edges
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (Hf[k] > 0) Hf[k] += (fbm(i / 34 + seed, j / 34) - 0.5) * (kind === 'deck' ? 5 : 8) * Math.min(1, Hf[k] / 8);
    }
  const L = [-0.55, -0.62, 0.56];
  for (let j = 1; j < H - 1; j++)
    for (let i = 1; i < W - 1; i++) {
      const k = j * W + i,
        h = Hf[k];
      if (h <= 0) continue;
      const gx = (Hf[k + 1] - Hf[k - 1]) * 0.5,
        gy = (Hf[k + W] - Hf[k - W]) * 0.5;
      const nl = Math.hypot(gx, gy, 1),
        nx = -gx / nl,
        ny = -gy / nl,
        nz = 1 / nl;
      const lam = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      const edge = 1 - Math.min(1, h / 10),
        y = j / H,
        depth = kind === 'deck' ? 0.45 : Math.min(1, Math.max(0, (y - 0.15) * 1.3));
      // (a front's foot dissolves into the snow falling under it)
      const foot = kind === 'front' ? 1 - Math.min(1, Math.max(0, (y - 0.8) / 0.2)) : 1;
      const n = fbm(i / 60 + 3, j / 60 + seed);
      const a = Math.min(1, Math.max(0, (h - 2) / 8)) * Math.min(1, Math.max(0, (n - 0.18) * 4 + h / 14));
      // shadowed violet-grey to sunlit lilac-white, darker toward the rain-heavy base
      const lit = (0.12 + 0.95 * Math.pow(lam, 1.4)) * (1 - 0.5 * depth);
      let R = 48 + 180 * lit,
        G = 42 + 160 * lit,
        B = 64 + 150 * lit;
      // gold rim where the low sun catches thin, sunward edges
      const rim = kind === 'deck' ? 0 : edge * Math.max(0, nx * L[0] + ny * L[1]) * (1 - depth);
      R += 170 * rim;
      G += 105 * rim;
      B += 30 * rim;
      if (kind === 'deck') {
        R = R * 0.6 + 24;
        G = G * 0.6 + 22;
        B = B * 0.6 + 32;
      }
      px[k * 4] = Math.min(255, R);
      px[k * 4 + 1] = Math.min(255, G);
      px[k * 4 + 2] = Math.min(255, B);
      px[k * 4 + 3] = 255 * a * foot;
    }
  if (kind === 'deck') {
    // the lighting above skips the outermost pixels: copy their neighbours in, or every repeat of the deck is
    // ruled off by a see-through line (the straight blue lines that crossed the overcast)
    const cp = (to: number, from: number) => {
      for (let q = 0; q < 4; q++) px[to * 4 + q] = px[from * 4 + q];
    };
    for (let i = 0; i < W; i++) {
      cp(i, W + i);
      cp((H - 1) * W + i, (H - 2) * W + i);
    }
    for (let j = 0; j < H; j++) {
      cp(j * W, j * W + 1);
      cp(j * W + W - 1, j * W + W - 2);
    }
  }
  c.putImageData(img, 0, 0);
  if (kind === 'anvil') {
    // rain shafts hanging under the base
    const rr = mulberry32(seed + 1);
    for (let i = 0; i < 10; i++) {
      const x = W * (0.15 + 0.7 * rr()),
        w = 12 + rr() * 30,
        g = c.createLinearGradient(0, H * 0.84, 0, H);
      g.addColorStop(0, 'rgba(70,62,86,.4)');
      g.addColorStop(1, 'rgba(70,62,86,0)');
      c.fillStyle = g;
      c.fillRect(x, H * 0.84, w, H * 0.16);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// --------------------------------------------------------------------------- water streaks (geysers, the bucket's pour)
/** A soft foam ring (where an icicle lands, under the Yeti's feet). */
export function foamTexture(): THREE.CanvasTexture {
  return canvas(128, 128, (c) => {
    const r = mulberry32(5);
    const g = c.createRadialGradient(64, 64, 10, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.45, 'rgba(225,250,248,.55)');
    g.addColorStop(0.7, 'rgba(255,255,255,.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 220; i++) {
      const a = r() * Math.PI * 2,
        d = 30 + r() * 30;
      c.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.5})`;
      c.beginPath();
      c.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 1 + r() * 3, 0, Math.PI * 2);
      c.fill();
    }
  });
}
