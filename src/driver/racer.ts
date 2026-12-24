//
// The racer: an upper body in a racing suit (the legs are hidden in the cockpit), sitting low: broad shoulders, shaped
// arms reaching the kart's own steering wheel, gloves closed round its rim, a rolled collar, a padded four-point
// The "pebble" head: rounded, domed, a slightly narrower chin; the player's picture on the front and both sides,
// bent round the head with no frame and fading into a shell coloured from the picture's own background; the
// back plain with the player's Tag (3 characters) on its own plate. No face ever looks back at the race camera.
//
// Cheap on purpose: the body is ONE merged mesh (vertex colours) on seven bones, the head three meshes (shell,
// picture, Tag plate): four draw calls a driver. Motion is code-driven (update(), stepped by dt): the body leans and
// turns into corners while the hands stay on the wheel and slide round it, the arms reach by two-bone IK so the elbows
// bend, the head follows a beat late and looks into the turn, the driver is pressed back under acceleration and boost,
// sinks on landings, snaps when hit, and at a standstill breathes and looks about.
// Cosmetic only: nothing here touches the race.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { drawTagPlate } from '../profile/banners.ts';
import { buildBody, paintBody, elbowPole, BONE, type BodyRig, type DriverSeat } from './body.ts';
import { PERK_LIST, HEAD_IDS } from '../../shared/progression/perks.ts';
import { texturePictureUrl } from '../../shared/net/pictures.ts';
import { nextImageUrl } from '../profile/schema.ts';

/**
 * The Badge suits (shared/progression/perks.ts) have their own trim: Founder's White wears gold stripes, Crash Test
 * black ones. Any other suit's stripes are a light tone of the suit.
 */
const SUIT_TRIM = new Map(
  PERK_LIST.map((s) => [parseInt(s.suit.colour.slice(1), 16), parseInt(s.suit.trim.slice(1), 16)]),
);

export type { DriverSeat } from './body.ts';
export const DRIVER_SEATS: Readonly<Record<string, DriverSeat>> = {
  ufo: { y: 0.7, z: -0.45, rim: { hub: [0, 0.98, 0.14], r: 0.212, tilt: 32, t: 0.021 } },
  shopping: { x: 0.03, y: 0.76, z: -0.5, rim: { hub: [0.08, 1.055, 0.236], r: 0.205, tilt: 38, t: 0.022 } },
  shell: { y: 0.72, z: -0.42, rim: { hub: [0, 0.985, 0.07], r: 0.185, tilt: 40, t: 0.02 } },
  steam: { y: 0.7, z: -0.42, rim: { hub: [0, 0.93, 0.05], r: 0.213, tilt: 42, t: 0.02 } },
  // The Cardboardillac's wheel is an oval, taller than it is wide (measured down its axis, 2026-11-27).
  paper: { x: 0.1, y: 0.82, z: -0.4, rim: { hub: [0.28, 1.02, 0.52], r: 0.232, ry: 0.295, tilt: 40, t: 0.028 } },
  cloud: { y: 0.78, z: -0.5, rim: { hub: [0, 1.054, 0.147], r: 0.248, tilt: 35, t: 0.022 } },
  iceshark: { y: 0.88, z: -0.12, rim: { hub: [0, 1.195, 0.73], r: 0.25, tilt: 50, t: 0.026 } },
  timemachine: { y: 0.5, z: -0.1, rim: { hub: [0, 0.718, 0.406], r: 0.17, tilt: 40, t: 0.017 } },
  suicart: { y: 0.45, z: -0.16, rim: { hub: [0, 0.73, 0.28], r: 0.17, tilt: 0, t: 0.057, square: true } },
};
const DEFAULT_SEAT: DriverSeat = { y: 0.75, z: -0.45, rim: { hub: [0, 0.98, 0.1], r: 0.21, tilt: 35, t: 0.021 } };
/** Each kart's helmet and trim colours (the suit colour is the player's, default the kart's own). */
export const DRIVER_LOOKS: Readonly<Record<string, { suit: number; shell: number; glove: number }>> = {
  ufo: { suit: 0x4a3aa6, shell: 0xeeeaf8, glove: 0x1a1830 },
  shopping: { suit: 0xb5302f, shell: 0xe4e7ec, glove: 0x1c1c20 },
  shell: { suit: 0xd77fb4, shell: 0xfff3e0, glove: 0x3a2a3a },
  steam: { suit: 0x6b3f28, shell: 0xd9a441, glove: 0x2a1c12 },
  paper: { suit: 0x516dbb, shell: 0xf4dfa9, glove: 0x2a2a2a },
  cloud: { suit: 0x5b7fd6, shell: 0xf4faff, glove: 0x26304a },
  iceshark: { suit: 0x2f7fd6, shell: 0xeaf7ff, glove: 0x1a2a40 },
  timemachine: { suit: 0xd8742a, shell: 0xe9ebef, glove: 0x22262e },
  suicart: { suit: 0x2f8cff, shell: 0xffffff, glove: 0x0b1a3a },
};
const DEFAULT_LOOK = { suit: 0x3a6fd8, shell: 0xeef2f8, glove: 0x1c1f2a };
/** The Tag plate's edge colour when no nameplate colour is given (Reef). */
const DEFAULT_ACCENT = '#5fe6ff';

/**
 * What the motion reads each frame (from the race state). `preGo`: seconds until GO (the opening shot plus the
 * countdown; 0 once racing; leave it out where there is no countdown). `rev`: the throttle held on the grid (0..1).
 */
export type DriverPose = {
  steer: number;
  boosting: boolean;
  airborne: boolean;
  speed: number;
  preGo?: number;
  rev?: number;
};
/** The countdown's length (shared/sim/countdown.ts): the driver gets ready over it. */
const COUNTDOWN = 5;

const HEAD_Y = 0.82,
  HEAD_W = 0.62,
  HEAD_H = 0.58,
  HEAD_D = 0.58,
  PIC_SIZE = 0.53;
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const mix = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

// ---------------------------------------------------------------- head geometry
/**
 * A pebble: a rounded-off block with a domed top and a slightly narrower chin. u runs once round the head
 * (0.5 = dead ahead, 0 and 1 = the back), v from chin to crown. A patch is cut with uRange and vRange and
 * pushed out a hair with `lift`.
 */
function pebble(
  uRange: [number, number] = [0, 1],
  vRange: [number, number] = [0, 1],
  lift = 1,
  detail = 1,
): THREE.BufferGeometry {
  const W = HEAD_W,
    H = HEAD_H,
    D = HEAD_D,
    n = 0.62,
    m = 0.66,
    taper = 0.1;
  const su = Math.max(6, Math.round(48 * detail * (uRange[1] - uRange[0]))),
    sv = Math.max(6, Math.round(24 * detail * (vRange[1] - vRange[0])));
  const pw = (t: number, e: number) => Math.sign(t) * Math.pow(Math.abs(t), e),
    pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [];
  for (let j = 0; j <= sv; j++) {
    const th = -Math.PI / 2 + Math.PI * (vRange[0] + ((vRange[1] - vRange[0]) * j) / sv),
      cy = pw(Math.cos(th), n),
      sy = pw(Math.sin(th), n),
      k = (1 + taper * sy) * lift;
    for (let i = 0; i <= su; i++) {
      const uu = uRange[0] + ((uRange[1] - uRange[0]) * i) / su,
        ph = Math.PI / 2 + (uu - 0.5) * 2 * Math.PI;
      pos.push((-W / 2) * cy * pw(Math.cos(ph), m) * k, (H / 2) * sy * lift, (D / 2) * cy * pw(Math.sin(ph), m) * k);
      uv.push(uu, sy * 0.5 + 0.5);
    }
  }
  for (let j = 0; j < sv; j++)
    for (let i = 0; i < su; i++) {
      const a = j * (su + 1) + i,
        b = a + 1,
        c = a + su + 1,
        d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Flat (projected) picture coordinates for a patch: on the front (axis 'z') or a side ('x'). */
function project(g: THREE.BufferGeometry, axis: 'z' | 'x'): THREE.BufferGeometry {
  const p = g.attributes.position,
    uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++)
    uv.setXY(
      i,
      (axis === 'z' ? p.getX(i) : (p.getX(i) > 0 ? -1 : 1) * p.getZ(i)) / PIC_SIZE + 0.5,
      p.getY(i) / PIC_SIZE + 0.5,
    );
  return g;
}
/** The picture patches (front and both sides) as one geometry, built once. */
let faceGeometry: THREE.BufferGeometry | null = null;
function faceGeo() {
  return (faceGeometry ??= mergeGeometries([
    project(pebble([0.3, 0.7], [0.05, 0.95], 1.006), 'z'),
    project(pebble([0.75 - 0.17, 0.75 + 0.17], [0.05, 0.95], 1.006), 'x'),
    project(pebble([0.25 - 0.17, 0.25 + 0.17], [0.05, 0.95], 1.006), 'x'),
  ])!);
}
let shellGeometry: THREE.BufferGeometry | null = null;
const shellGeo = () => (shellGeometry ??= pebble());
/** The Tag plate on the back, following the head's curve. */
let plateGeometry: THREE.BufferGeometry | null = null;
function plateGeo() {
  if (plateGeometry) return plateGeometry;
  const g = pebble([-0.19, 0.19], [0.12, 0.88], 1.008),
    p = g.attributes.position,
    uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, -p.getX(i) / 0.5 + 0.5, (p.getY(i) + 0.03) / 0.5 + 0.5);
  return (plateGeometry = g);
}

// ---------------------------------------------------------------- picture textures
/** The picture drawn square into a canvas (crisp if it is small pixel art). */
function square(img: CanvasImageSource & { width: number; height: number }, size = 256): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d')!;
  x.imageSmoothingEnabled = img.width >= size;
  x.drawImage(img, 0, 0, size, size);
  return c;
}
/** The picture with its edges faded out, so it melts into the head instead of sitting in a frame. */
function faceTexture(src: HTMLCanvasElement): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = src.width;
  const x = c.getContext('2d')!,
    s = src.width;
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  const fade = (g: CanvasGradient, a: number) => {
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(a, '#000');
    g.addColorStop(1 - a, '#000');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, s, s);
  };
  fade(x.createLinearGradient(1, 0, s - 1, 0), 0.13);
  fade(x.createLinearGradient(0, 1, 0, s - 1), 0.09);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function tintTexture(src: HTMLCanvasElement, fallback: number): THREE.Texture {
  const s = src.width,
    small = document.createElement('canvas');
  small.width = 1;
  small.height = 6;
  const sx = small.getContext('2d')!;
  sx.drawImage(src, 0, 0, Math.max(2, s / 40), s, 0, 0, 1, 6);
  sx.globalAlpha = 0.5;
  sx.drawImage(src, s - Math.max(2, s / 40), 0, Math.max(2, s / 40), s, 0, 0, 1, 6);
  let busy = false;
  try {
    // Busy: the edge strip varies a lot from pixel to pixel. Dull: low saturation and mid grey.
    const strip = document.createElement('canvas');
    strip.width = 4;
    strip.height = 48;
    const st = strip.getContext('2d')!;
    st.drawImage(src, 0, 0, Math.max(2, s / 40), s, 0, 0, 2, 48);
    st.drawImage(src, s - Math.max(2, s / 40), 0, Math.max(2, s / 40), s, 2, 0, 2, 48);
    const d = st.getImageData(0, 0, 4, 48).data;
    let sum = 0,
      sum2 = 0,
      sat = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255,
        g = d[i + 1] / 255,
        b = d[i + 2] / 255,
        l = 0.3 * r + 0.59 * g + 0.11 * b,
        mx = Math.max(r, g, b),
        mn = Math.min(r, g, b);
      sum += l;
      sum2 += l * l;
      sat += mx > 0 ? (mx - mn) / mx : 0;
    }
    const mean = sum / n,
      sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    busy = sd > 0.16 || sat / n < 0.18;
  } catch {
    busy = false;
  }
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 128;
  const x = c.getContext('2d')!;
  if (busy) {
    x.fillStyle = hex(fallback);
    x.fillRect(0, 0, 4, 128);
  } else {
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(small, 0, 0, 1, 6, 0, -11, 4, 150);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** The Tag plate (profile/banners.ts draws it, the same plate as on the nameplate). */
function plateTexture(text: string, accent: string, style = ''): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  drawTagPlate(c.getContext('2d')!, text, accent, style);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const PLATE_FONT = 'italic 900 66px "SuiKart Display"';

// ---------------------------------------------------------------- the Badge heads
/**
 * Modelled versions of the badge heads (public/heads/<id>.glb, from scripts/optimize-heads.mjs). Until one has
 * loaded (or if it cannot), the head is painted on the pebble instead. `width`: the model's width as a share of the
 * pebble's. `plateY`, `plateW`: where the Tag plate sits on its back (up from its place on the pebble) and how wide
 * (a share of the pebble's), so its ends stay on the back rather than curling round the sides. `decals`: stuck
 * on where a ray from the head's centre along `dir` meets the model: the player's picture (the Genesis Helmet's side
 * circles) or the bug sticker (the Crash-Test Dummy's forehead).
 */
type DecalKind = 'picture' | 'bug';
const HEAD_MODELS: Readonly<
  Record<
    string,
    {
      width: number;
      plateY: number;
      plateW: number;
      decals: readonly { dir: [number, number, number]; r: number; kind: DecalKind }[];
    }
  >
> = {
  'genesis-helmet': {
    width: 1.06,
    plateY: 0.025,
    plateW: 0.84,
    decals: [
      { dir: [1, -0.03, -0.03], r: 0.075, kind: 'picture' },
      { dir: [-1, -0.03, -0.03], r: 0.075, kind: 'picture' },
    ],
  },
  'crash-dummy': {
    width: 1.04,
    plateY: 0.02,
    plateW: 0.84,
    decals: [{ dir: [-0.4, 0.63, 0.66], r: 0.07, kind: 'bug' }],
  },
};
type HeadModel = {
  model: THREE.Object3D;
  size: THREE.Vector3;
  plate: THREE.BufferGeometry;
  decals: { at: THREE.Vector3; normal: THREE.Vector3; r: number; kind: DecalKind }[];
};
const headModelCache = new Map<string, Promise<HeadModel | null>>();
/**
 * Loads a modelled head once: centred, scaled to the pebble's width, with its Tag plate shaped to its back and its
 * decal spots found. Shared by every driver (each gets a clone).
 */
function loadHeadModel(id: string) {
  let p = headModelCache.get(id);
  if (!p) {
    const fit = HEAD_MODELS[id];
    const base = typeof import.meta.env === 'object' ? (import.meta.env.BASE_URL ?? '/') : '/';
    p = fit
      ? new GLTFLoader()
          .loadAsync(base + 'heads/' + id + '.glb')
          .then((gltf) => {
            const inner = gltf.scene;
            inner.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(inner),
              size = box.getSize(new THREE.Vector3()),
              c = box.getCenter(new THREE.Vector3());
            const k = (HEAD_W * fit.width) / size.x;
            inner.position.sub(c);
            const model = new THREE.Group();
            model.add(inner);
            model.scale.setScalar(k);
            model.updateMatrixWorld(true);
            inner.traverse((o) => {
              const m = o as THREE.Mesh;
              if (m.isMesh) {
                m.castShadow = false;
                m.receiveShadow = false;
              }
            });
            const ray = new THREE.Raycaster();
            const hit = (from: THREE.Vector3, dir: THREE.Vector3) => {
              ray.set(from, dir);
              const h = ray.intersectObject(model, true)[0];
              if (!h?.face) return null;
              return {
                at: h.point.clone(),
                normal: h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize(),
              };
            };
            const decals = fit.decals.flatMap((d) => {
              const dir = new THREE.Vector3(...d.dir).normalize(),
                h = hit(dir.clone().multiplyScalar(3), dir.clone().negate());
              return h ? [{ at: h.at.addScaledVector(h.normal, 0.004), normal: h.normal, r: d.r, kind: d.kind }] : [];
            });
            return { model, size: size.multiplyScalar(k), plate: conformPlate(hit, fit.plateY, fit.plateW), decals };
          })
          .catch(() => null)
      : Promise.resolve(null);
    headModelCache.set(id, p);
  }
  return p;
}
function conformPlate(
  hit: (from: THREE.Vector3, dir: THREE.Vector3) => { at: THREE.Vector3; normal: THREE.Vector3 } | null,
  dy: number,
  w: number,
): THREE.BufferGeometry {
  const NX = 28,
    NY = 14,
    x0 = -0.25,
    x1 = 0.25,
    y0 = -0.28,
    y1 = 0.22,
    pos: number[] = [],
    uv: number[] = [],
    ok: boolean[] = [],
    idx: number[] = [];
  const fwd = new THREE.Vector3(0, 0, 1);
  for (let j = 0; j <= NY; j++)
    for (let i = 0; i <= NX; i++) {
      const x = x0 + ((x1 - x0) * i) / NX,
        y = y0 + ((y1 - y0) * j) / NY + dy;
      const h = hit(new THREE.Vector3(x * w, y, -3), fwd);
      ok.push(!!h);
      const p = h ? h.at.addScaledVector(h.normal, 0.006) : new THREE.Vector3(x * w, y, 0);
      pos.push(p.x, p.y, p.z);
      uv.push(-x / 0.5 + 0.5, (y - dy + 0.03) / 0.5 + 0.5);
    }
  for (let j = 0; j < NY; j++)
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i,
        b = a + 1,
        c = a + NX + 1,
        d = c + 1;
      // Wound to face backwards (out of the head's back).
      if (ok[a] && ok[b] && ok[c]) idx.push(a, c, b);
      if (ok[b] && ok[c] && ok[d]) idx.push(b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** The Crash-Test Dummy's bug sticker: drawn clean (the model's own came out smudgy), shared by every dummy. */
let bugSticker: THREE.Texture | null = null;
function bugTexture(): THREE.Texture {
  if (bugSticker) return bugSticker;
  const S = 256,
    c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  x.lineCap = 'round';
  x.lineJoin = 'round';
  const ink = '#17201a';
  // The sticker's white die-cut edge, then the bug: antennae, six legs, a striped green body, big eyes, a smile.
  const bug = (pad: number, fill: string) => {
    x.strokeStyle = fill;
    x.fillStyle = fill;
    x.lineWidth = 10 + pad * 2;
    x.beginPath();
    x.moveTo(110, 82);
    x.quadraticCurveTo(96, 44, 76, 40);
    x.moveTo(146, 82);
    x.quadraticCurveTo(160, 44, 180, 40);
    x.stroke();
    for (const [sx, sy, ex, ey] of [
      [84, 128, 50, 112],
      [82, 152, 46, 156],
      [90, 176, 58, 200],
      [172, 128, 206, 112],
      [174, 152, 210, 156],
      [166, 176, 198, 200],
    ]) {
      x.beginPath();
      x.moveTo(sx, sy);
      x.lineTo(ex, ey);
      x.stroke();
    }
    x.beginPath();
    x.arc(76, 40, 9 + pad, 0, Math.PI * 2);
    x.arc(180, 40, 9 + pad, 0, Math.PI * 2);
    x.fill();
    x.beginPath();
    x.ellipse(128, 148, 58 + pad, 56 + pad, 0, 0, Math.PI * 2);
    x.fill();
  };
  bug(14, '#ffffff');
  bug(0, ink);
  x.save();
  x.beginPath();
  x.ellipse(128, 148, 52, 50, 0, 0, Math.PI * 2);
  x.clip();
  x.fillStyle = '#43c463';
  x.fillRect(60, 90, 140, 120);
  x.strokeStyle = '#2a9447';
  x.lineWidth = 7;
  for (const o of [-22, 0, 22]) {
    x.beginPath();
    x.moveTo(128 + o, 96);
    x.quadraticCurveTo(128 + o * 1.5, 150, 128 + o, 204);
    x.stroke();
  }
  x.fillStyle = '#ffffff55';
  x.beginPath();
  x.ellipse(104, 124, 20, 12, -0.5, 0, Math.PI * 2);
  x.fill();
  x.restore();
  for (const ex of [104, 152]) {
    x.fillStyle = '#fff';
    x.strokeStyle = ink;
    x.lineWidth = 6;
    x.beginPath();
    x.arc(ex, 118, 19, 0, Math.PI * 2);
    x.fill();
    x.stroke();
    x.fillStyle = ink;
    x.beginPath();
    x.arc(ex + 4, 121, 8, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(ex + 6, 118, 3, 0, Math.PI * 2);
    x.fill();
  }
  x.strokeStyle = ink;
  x.lineWidth = 5;
  x.beginPath();
  x.arc(128, 150, 14, 0.2 * Math.PI, 0.8 * Math.PI);
  x.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (bugSticker = t);
}

/**
 * A initial-release head painted round the pebble's shell (u once round the head, 0.5 dead ahead; v chin to crown).
 * Genesis Helmet: gold, a dark mirrored visor, a thin Sui-blue band, the player's picture as a small round decal on
 * each side. Crash-Test Dummy: test-dummy yellow, black-and-yellow target discs on the temples, a black seam.
 */
function helmetTexture(id: string, pic: HTMLCanvasElement | null): THREE.CanvasTexture {
  const W = 512,
    H = 256,
    c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  const X = (u: number) => u * W,
    Y = (v: number) => (1 - v) * H;
  const disc = (u: number, v: number, r: number, fill: string | CanvasGradient) => {
    x.beginPath();
    x.ellipse(X(u), Y(v), r * 1.25, r, 0, 0, Math.PI * 2);
    x.fillStyle = fill;
    x.fill();
  };
  if (id === 'genesis-helmet') {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#fff0a8');
    g.addColorStop(0.35, '#e6b42c');
    g.addColorStop(0.75, '#b07c10');
    g.addColorStop(1, '#6b4400');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    // The Sui-blue band round the crown, and a thin dark line under it.
    x.fillStyle = '#3d8bff';
    x.fillRect(0, Y(0.86), W, H * 0.045);
    x.fillStyle = '#1d1300';
    x.fillRect(0, Y(0.815), W, H * 0.012);
    // The visor: dark, mirrored, rounded, across the front.
    const vg = x.createLinearGradient(0, Y(0.74), 0, Y(0.36));
    vg.addColorStop(0, '#3a4a66');
    vg.addColorStop(0.45, '#0b1220');
    vg.addColorStop(0.55, '#05070d');
    vg.addColorStop(1, '#1a2a44');
    x.beginPath();
    x.roundRect(X(0.335), Y(0.74), X(0.33), Y(0.36) - Y(0.74), 38);
    x.fillStyle = vg;
    x.fill();
    x.lineWidth = 7;
    x.strokeStyle = '#1d1300';
    x.stroke();
    x.fillStyle = 'rgba(255,255,255,.28)';
    x.beginPath();
    x.ellipse(X(0.43), Y(0.66), 34, 9, -0.12, 0, Math.PI * 2);
    x.fill();
    // Side decals: the picture in a gold ring (a plain blue G without one).
    for (const u of [0.25, 0.75]) {
      disc(u, 0.5, 30, '#1d1300');
      x.save();
      x.beginPath();
      x.ellipse(X(u), Y(0.5), 26 * 1.25, 26, 0, 0, Math.PI * 2);
      x.clip();
      if (pic) x.drawImage(pic, X(u) - 33, Y(0.5) - 26, 66, 52);
      else {
        x.fillStyle = '#3d8bff';
        x.fillRect(X(u) - 33, Y(0.5) - 26, 66, 52);
        x.fillStyle = '#fff';
        x.font = 'italic 900 36px system-ui,sans-serif';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.fillText('G', X(u), Y(0.5) + 1);
      }
      x.restore();
    }
  } else {
    x.fillStyle = '#ffd21a';
    x.fillRect(0, 0, W, H);
    // A soft shade toward the chin, and the black seam from brow to the back.
    const sh = x.createLinearGradient(0, 0, 0, H);
    sh.addColorStop(0, 'rgba(255,255,255,.18)');
    sh.addColorStop(0.6, 'rgba(0,0,0,0)');
    sh.addColorStop(1, 'rgba(0,0,0,.22)');
    x.fillStyle = sh;
    x.fillRect(0, 0, W, H);
    x.fillStyle = '#15161a';
    x.fillRect(X(0.495), 0, X(0.01), Y(0.3));
    x.fillRect(0, Y(0.97), W, H * 0.03);
    // Target discs on both temples: black and yellow quarters in a black ring.
    for (const u of [0.25, 0.75]) {
      const cx = X(u),
        cy = Y(0.55),
        r = 34;
      x.beginPath();
      x.ellipse(cx, cy, r * 1.25 + 5, r + 5, 0, 0, Math.PI * 2);
      x.fillStyle = '#15161a';
      x.fill();
      for (let q = 0; q < 4; q++) {
        x.beginPath();
        x.moveTo(cx, cy);
        x.ellipse(cx, cy, r * 1.25, r, 0, (q * Math.PI) / 2, ((q + 1) * Math.PI) / 2);
        x.closePath();
        x.fillStyle = q % 2 ? '#15161a' : '#ffd21a';
        x.fill();
      }
    }
    // A plain front: two small black marks where a dummy's calibration dots sit (no face).
    disc(0.44, 0.62, 6, '#15161a');
    disc(0.56, 0.62, 6, '#15161a');
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- the driver
const shellMaterialCache = new Map<string, THREE.Material>();
let bodyMaterial: THREE.MeshStandardMaterial | null = null;
const LIT = 0.42,
  GLOW = 0.62;

/** A kart's body is sculpted once (body.ts) and shared by every driver who sits in that kart. */
const rigCache = new Map<string, BodyRig>();
function rigFor(kartId: string, seat: DriverSeat): BodyRig {
  let r = rigCache.get(kartId);
  if (!r) {
    r = buildBody(seat);
    rigCache.set(kartId, r);
  }
  return r;
}
const Z_AXIS = new THREE.Vector3(0, 0, 1),
  _s = new THREE.Vector3(),
  _w = new THREE.Vector3(),
  _d = new THREE.Vector3(),
  _e = new THREE.Vector3(),
  _p = new THREE.Vector3();
const _q = new THREE.Quaternion(),
  _eul = new THREE.Euler(),
  _pq = new THREE.Quaternion(),
  _pp = new THREE.Vector3(),
  _ps = new THREE.Vector3();

/** One driver in one kart. Add `group` to the kart's group; call update() every frame. */
export class KartDriver {
  readonly group = new THREE.Group();
  /** Follows the kart body's suspension pitch, roll and bounce. */
  private readonly root = new THREE.Group();
  /** The hips: the body's skin and its bones live here (bones are siblings: pelvis, chest, arms, hands). */
  private readonly hips = new THREE.Group();
  private readonly bones: THREE.Bone[] = [];
  private readonly head = new THREE.Group();
  private bodyMesh: THREE.SkinnedMesh;
  private readonly rig: BodyRig;
  /** Each arm at rest: which way its two bones point, their lengths, and the bones' rest turns. */
  private readonly armRest: {
    dU: THREE.Vector3;
    dF: THREE.Vector3;
    Lu: number;
    Lf: number;
    qU: THREE.Quaternion;
    qF: THREE.Quaternion;
  }[];
  private readonly shell: THREE.Mesh;
  private readonly face: THREE.Mesh;
  private readonly plate: THREE.Mesh;
  private seat: DriverSeat;
  private look: { suit: number; shell: number; glove: number };
  private suit: number;
  // motion state
  /** Where the head sits over the hips (tipped forward with a leaning seat). */
  private readonly headAt: THREE.Vector3;
  /** Each driver breathes and looks about on its own beat, so a grid of idling drivers is not in step. */
  private readonly phase = Math.random() * 100;
  /** The driver's own clock (seconds): motion is stepped by dt, never read off the wall clock. */
  private t = 0;
  private turn = 0;
  private idle = 1;
  private twist = 0;
  private surge = 0;
  private lastSpeed = 0;
  private sink = 0;
  private sinkV = 0;
  private headRoll = 0;
  private headRollV = 0;
  private headYaw = 0;
  private headYawV = 0;
  private lean = 0;
  private tip = 0;
  private tipV = 0;
  private nod = 0;
  private nodV = 0;
  private squash = 0;
  private squashV = 0;
  private snap = 0;
  private snapV = 0;
  private wasAir = false;
  private wasBoost = false;
  private lastVy = 0;
  /** On the grid: 0 waiting for the countdown, 1 ready for GO (eyes forward, leaning in). The last count beat seen. */
  private ready = 0;
  private rev = 0;
  private beat = -1;

  constructor(
    readonly kartId: string,
    opts: {
      suit?: number | null;
      tag?: string;
      tagAccent?: string;
      picture?: CanvasImageSource & { width: number; height: number };
    } = {},
  ) {
    this.seat = DRIVER_SEATS[kartId] ?? DEFAULT_SEAT;
    this.look = DRIVER_LOOKS[kartId] ?? DEFAULT_LOOK;
    this.suit = opts.suit ?? this.look.suit;
    bodyMaterial ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
    const rig = (this.rig = rigFor(kartId, this.seat)),
      g = new THREE.BufferGeometry();
    // The shape is shared (the same arrays under every driver in this kart); only the colours are this driver's own.
    g.setAttribute('position', new THREE.BufferAttribute(rig.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(rig.normal, 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(rig.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(rig.skinWeight, 4));
    g.setAttribute('color', new THREE.BufferAttribute(paintBody(rig, this.palette()), 3));
    g.setIndex(new THREE.BufferAttribute(rig.index, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.3, 0.35), 1.3);
    this.bodyMesh = new THREE.SkinnedMesh(g, bodyMaterial);
    // The skin moves with its bones: a fixed, roomy sphere for culling instead of measuring it every frame.
    this.bodyMesh.boundingSphere = g.boundingSphere.clone();
    this.shell = new THREE.Mesh(shellGeo(), this.shellMaterial(null));
    this.face = new THREE.Mesh(
      faceGeo(),
      new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        visible: false,
      }),
    );
    const plateMap = plateTexture(opts.tag ?? '', opts.tagAccent ?? DEFAULT_ACCENT);
    // Lit like the picture (partly self-lit), so the plate keeps its own colours under a track's coloured light.
    this.plate = new THREE.Mesh(
      plateGeo(),
      new THREE.MeshStandardMaterial({
        map: plateMap,
        color: new THREE.Color(LIT, LIT, LIT),
        emissiveMap: plateMap,
        emissive: 0xffffff,
        emissiveIntensity: GLOW,
        toneMapped: false,
        transparent: true,
        roughness: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        visible: !!opts.tag,
      }),
    );
    this.headAt = new THREE.Vector3(0, HEAD_Y, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), rig.lean);
    this.head.position.copy(this.headAt);
    this.head.add(this.shell, this.face, this.plate);
    // The bones, each at its rest place: the arm bones point along their limb, so a limb can lengthen a touch along
    // itself when a reach is longer than the arm.
    for (let i = 0; i < BONE.count; i++) this.bones.push(new THREE.Bone());
    this.bones[BONE.chest].position.copy(rig.chestPivot);
    this.bones[BONE.hands].position.copy(rig.hub);
    this.armRest = rig.arms.map((A, i) => {
      const dU = A.E.clone().sub(A.S),
        dF = A.W.clone().sub(A.E),
        Lu = dU.length(),
        Lf = dF.length();
      dU.normalize();
      dF.normalize();
      const qU = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dU),
        qF = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dF);
      const up = this.bones[BONE.upper[i]],
        fo = this.bones[BONE.fore[i]];
      up.position.copy(A.S);
      up.quaternion.copy(qU);
      fo.position.copy(A.E);
      fo.quaternion.copy(qF);
      return { dU, dF, Lu, Lf, qU, qF };
    });
    this.hips.add(this.bodyMesh, ...this.bones, this.head);
    // (Sitting forward by as much as the body was fitted to a far-off wheel.)
    this.hips.position.set(this.seat.x ?? 0, this.seat.y, this.seat.z + rig.slide);
    this.root.add(this.hips);
    this.group.add(this.root);
    // Bound with everything at rest.
    this.group.updateMatrixWorld(true);
    this.bodyMesh.bind(new THREE.Skeleton(this.bones));
    this.group.name = 'driver';
    for (const m of [this.bodyMesh, this.shell, this.face, this.plate]) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    if (opts.picture) this.setPicture(opts.picture);
  }
  private shellMaterial(tint: THREE.Texture | null): THREE.Material {
    if (!tint) {
      const key = 'plain:' + this.look.shell;
      let m = shellMaterialCache.get(key);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color: this.look.shell, roughness: 0.72 });
        shellMaterialCache.set(key, m);
      }
      return m;
    }
    const lit = new THREE.Color(LIT, LIT, LIT);
    return new THREE.MeshStandardMaterial({
      map: tint,
      color: lit,
      emissiveMap: tint,
      emissive: 0xffffff,
      emissiveIntensity: GLOW,
      roughness: 0.8,
      toneMapped: false,
    });
  }
  /** Put a picture on the head (the player's profile picture or NFT, or a CPU's emblem). */
  setPicture(img: CanvasImageSource & { width: number; height: number }): void {
    const sq = square(img);
    this.picSq = sq;
    const helmet = this.headId !== 'pebble';
    const old = [
      this.face.material as THREE.Material,
      helmet ? this.pebbleLook!.shell : (this.shell.material as THREE.Material),
    ];
    const face = faceTexture(sq),
      lit = new THREE.Color(LIT, LIT, LIT);
    this.face.material = new THREE.MeshStandardMaterial({
      map: face,
      color: lit,
      emissiveMap: face,
      emissive: 0xffffff,
      emissiveIntensity: GLOW,
      transparent: true,
      roughness: 0.8,
      toneMapped: false,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const shell = this.shellMaterial(tintTexture(sq, this.look.shell));
    // Under a badge helmet the pebble's new look waits for the pebble to come back; the helmet's decals take the picture.
    if (helmet) {
      this.pebbleLook = { shell, faceVisible: true };
      this.paintHelmet();
      if (this.headModel) {
        this.face.visible = false;
        this.placeDecals();
      }
    } else this.shell.material = shell;
    for (const m of old)
      if (m && !(m instanceof THREE.MeshStandardMaterial && [...shellMaterialCache.values()].includes(m))) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
  }
  /** The body's colours for this suit (PAINT order): suit, trim, accent, glove, strap, pad, metal, dial, seam. */
  private palette(): number[] {
    const suit = this.suit;
    return [
      suit,
      mix(suit, 0x000000, 0.42),
      SUIT_TRIM.get(suit) ?? mix(suit, 0xffffff, 0.62),
      this.look.glove,
      0x22262f,
      0x3a404c,
      0xc9ced6,
      0x8a919c,
      mix(suit, 0x000000, 0.5),
    ];
  }
  /** Change the suit colour (profile, Kart tab): a repaint, the shape is untouched. */
  setSuit(color: number | null): void {
    const c = color ?? this.look.suit;
    if (c === this.suit) return;
    this.suit = c;
    const col = this.bodyMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    paintBody(this.rig, this.palette(), col.array as Float32Array<ArrayBuffer>);
    col.needsUpdate = true;
  }
  private tagKey = '';
  /** The Tag on the back of the helmet, on the nameplate's plate (`accent`: the nameplate colour's accent; `style`: a initial-release plate). */
  setTag(tag: string, accent = DEFAULT_ACCENT, style = ''): void {
    const key = tag + '|' + accent + '|' + style;
    if (key === this.tagKey) return;
    this.tagKey = key;
    const m = this.plate.material as THREE.MeshStandardMaterial;
    m.map?.dispose();
    m.map = m.emissiveMap = plateTexture(tag, accent, style);
    m.visible = !!tag;
    m.needsUpdate = true;
    // The lettering's font may still be on its way: draw the plate again once it is here.
    if (tag && typeof document !== 'undefined' && document.fonts && !document.fonts.check(PLATE_FONT))
      void document.fonts
        .load(PLATE_FONT)
        .then(() => {
          if (this.tagKey === key) {
            const t = m.map as THREE.CanvasTexture | null;
            if (t?.image)
              (drawTagPlate((t.image as HTMLCanvasElement).getContext('2d')!, tag, accent, style),
                (t.needsUpdate = true));
          }
        })
        .catch(() => {});
  }
  // ---------------------------------------------------------------- the Badge heads
  private headId = 'pebble';
  /** The last picture put on the head (square), kept for a badge helmet's decals. */
  private picSq: HTMLCanvasElement | null = null;
  /** The pebble's own materials while a badge helmet is worn, put back when the pebble returns. */
  private pebbleLook: { shell: THREE.Material; faceVisible: boolean } | null = null;
  /**
   * Which head the driver wears: the pebble (the picture on three sides), or a initial-release badge head painted on
   * the same shape (Genesis Helmet, Crash-Test Dummy). Same size, motion and Tag plate; no face looks back.
   */
  setHead(id: string): void {
    const next = HEAD_IDS.includes(id) ? id : 'pebble';
    if (next === this.headId) return;
    const was = this.headId;
    this.headId = next;
    if (next === 'pebble') {
      this.dropHeadModel();
      const helmet = this.shell.material as THREE.MeshStandardMaterial;
      if (this.pebbleLook) {
        this.shell.material = this.pebbleLook.shell;
        this.face.visible = this.pebbleLook.faceVisible;
        this.pebbleLook = null;
      }
      helmet.map?.dispose();
      helmet.dispose();
      return;
    }
    if (was === 'pebble')
      this.pebbleLook = { shell: this.shell.material as THREE.Material, faceVisible: this.face.visible };
    this.paintHelmet();
    this.useHeadModel(next);
  }
  /** The modelled head (if it loads): replaces the painted shell; the Tag plate moves out onto its back. */
  private headModel: THREE.Object3D | null = null;
  private loadedHead: HeadModel | null = null;
  private decals: THREE.Mesh[] = [];
  private useHeadModel(id: string) {
    void loadHeadModel(id).then((loaded) => {
      if (!loaded || this.headId !== id || this.disposed) return;
      this.dropHeadModel();
      const m = loaded.model.clone();
      this.headModel = m;
      this.head.add(m);
      this.shell.visible = false;
      this.face.visible = false;
      this.plate.geometry = loaded.plate;
      this.loadedHead = loaded;
      this.placeDecals();
    });
  }
  private dropHeadModel() {
    if (this.headModel) {
      this.head.remove(this.headModel);
      this.headModel = null;
    }
    for (const d of this.decals) {
      this.head.remove(d);
      const m = d.material as THREE.MeshBasicMaterial;
      if (m.map !== bugSticker) m.map?.dispose();
      m.dispose();
      d.geometry.dispose();
    }
    this.decals = [];
    this.shell.visible = true;
    this.plate.geometry = plateGeo();
    this.loadedHead = null;
  }
  /** The decals on a modelled head: the player's picture (the Genesis Helmet's side circles), the bug sticker. */
  private placeDecals() {
    for (const d of this.decals) {
      this.head.remove(d);
      const m = d.material as THREE.MeshBasicMaterial;
      if (m.map !== bugSticker) m.map?.dispose();
      m.dispose();
      d.geometry.dispose();
    }
    this.decals = [];
    const spots = this.loadedHead?.decals;
    if (!spots?.length || !this.headModel) return;
    let picture: THREE.Texture | null = null;
    if (spots.some((s) => s.kind === 'picture') && this.picSq) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const x = c.getContext('2d')!;
      x.beginPath();
      x.arc(64, 64, 62, 0, Math.PI * 2);
      x.clip();
      x.drawImage(this.picSq, 0, 0, 128, 128);
      picture = new THREE.CanvasTexture(c);
      picture.colorSpace = THREE.SRGBColorSpace;
    }
    for (const s of spots) {
      const map = s.kind === 'bug' ? bugTexture() : picture;
      if (!map) continue;
      const d = new THREE.Mesh(
        new THREE.CircleGeometry(s.r, 28),
        new THREE.MeshBasicMaterial({
          map,
          transparent: true,
          toneMapped: false,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        }),
      );
      d.position.copy(s.at);
      d.lookAt(s.at.clone().add(s.normal));
      this.head.add(d);
      this.decals.push(d);
    }
  }
  private paintHelmet(): void {
    const old = this.shell.material as THREE.MeshStandardMaterial;
    const genesis = this.headId === 'genesis-helmet';
    const map = helmetTexture(this.headId, this.picSq);
    this.shell.material = new THREE.MeshStandardMaterial({
      map,
      roughness: genesis ? 0.32 : 0.55,
      metalness: genesis ? 0.45 : 0.05,
      emissiveMap: map,
      emissive: 0xffffff,
      emissiveIntensity: 0.18,
    });
    this.face.visible = false;
    if (this.headModel) this.shell.visible = false;
    // The pebble's own shell is kept to go back to; anything else this replaced is let go.
    if (old !== this.pebbleLook?.shell) {
      old.map?.dispose();
      old.dispose();
    }
  }
  /** A hit (an item, a bump): the head snaps to one side. */
  hit(strength = 1): void {
    this.snapV += (Math.random() < 0.5 ? -1 : 1) * 7 * strength;
  }
  /**
   * One frame. `body`: the kart's body group (its suspension pose is copied, so the driver rides with it).
   * `pose`: from the race state.
   */
  update(dt: number, body: THREE.Object3D, pose: DriverPose): void {
    this.root.position.copy(body.position);
    this.root.rotation.copy(body.rotation);
    this.root.scale.copy(body.scale);
    const d = Math.min(dt, 0.05),
      M = THREE.MathUtils,
      rig = this.rig,
      steer = M.clamp(pose.steer, -1, 1);
    this.t += d;
    // Into the turn (the sim's positive steer turns right, toward -X): the body leans, the chest turns a little, and
    // the hands slide round the rim.
    this.lean = M.damp(this.lean, steer * 0.17, 6, d);
    this.twist = M.damp(this.twist, -steer * 0.12, 5, d);
    // (Less on a square or oval rim: the hands turn on a circle, and those rims are not one.)
    this.turn = M.damp(this.turn, -steer * (this.seat.rim.square ? 0.16 : this.seat.rim.ry ? 0.2 : 0.32), 9, d);
    // breathing, looking about, now and then rolling the shoulders and checking the wheel. Through it, the driver gets
    // ready: the look-about stops, the eyes go to the road, the body leans in a little more with each count and dips
    // on the beat, and leans in further while the engine is revved.
    const preGo = pose.preGo ?? 0,
      counting = preGo > 0 && preGo <= COUNTDOWN + 0.2;
    this.ready = M.damp(
      this.ready,
      counting ? M.clamp((COUNTDOWN + 0.2 - preGo) / 1.2, 0, 1) : 0,
      counting ? 3 : 1.5,
      d,
    );
    this.rev = M.damp(this.rev, counting ? M.clamp(pose.rev ?? 0, 0, 1) : 0, 4, d);
    const count = counting ? Math.ceil(preGo) : -1;
    if (count !== this.beat) {
      if (count > 0 && this.beat > 0) {
        this.sinkV -= 0.07;
        this.nodV += 0.5;
      }
      this.beat = count;
    }
    // Pressed back under acceleration, thrown forward under braking.
    const acc = d > 0 ? (pose.speed - this.lastSpeed) / d : 0;
    this.lastSpeed = pose.speed;
    this.surge = M.damp(this.surge, M.clamp(-acc * 0.0035, -0.06, 0.07), 5, d);
    // Landings squash the head and sink the body into the seat; a boost tips the driver back and stretches the head.
    if (this.wasAir && !pose.airborne) {
      const hit = Math.min(1.5, Math.abs(this.lastVy) / 6 + 0.4);
      this.squashV -= 4 * hit;
      this.nodV += 3;
      this.sinkV -= 0.2 * hit;
    }
    if (pose.boosting && !this.wasBoost) {
      this.tipV -= 2.2;
      this.squashV += 1.5;
    }
    this.wasAir = pose.airborne;
    this.wasBoost = pose.boosting;
    const spring = (x: number, v: number, k: number, c: number, target = 0) => {
      v += (-(x - target) * k - v * c) * d;
      return [x + v * d, v];
    };
    [this.tip, this.tipV] = spring(this.tip, this.tipV, 60, 9, pose.boosting ? -0.12 : 0);
    [this.nod, this.nodV] = spring(this.nod, this.nodV, 90, 8, 0);
    [this.squash, this.squashV] = spring(this.squash, this.squashV, 140, 10, pose.boosting ? 0.04 : 0);
    [this.snap, this.snapV] = spring(this.snap, this.snapV, 120, 9, 0);
    [this.sink, this.sinkV] = spring(this.sink, this.sinkV, 170, 15, 0);
    // Standing still (the grid, a stop): slow breathing and an unhurried look about, all smooth curves, fading out as
    // the kart gets going. (The first try pulsed the whole body up and down twice a second: it read as a glitch.)
    this.idle = M.damp(this.idle, 1 - M.smoothstep(Math.abs(pose.speed), 0.5, 5), 2.5, d);
    const T = this.t + this.phase,
      breath = Math.sin(T * 1.45),
      inhale = 0.5 + 0.5 * breath;
    // (calm: waiting about; set: on the grid with the countdown running.)
    const calm = this.idle * (1 - this.ready),
      set = this.idle * this.ready;
    const look = calm * (0.12 * Math.sin(T * 0.41) + 0.07 * Math.sin(T * 0.97 + 1.3)),
      gaze = calm * 0.03 * Math.sin(T * 0.33 + 0.7),
      sway = calm * 0.008 * Math.sin(T * 0.55 + 2);
    // Now and then (each driver on its own beat): a slow shoulder roll and settle, and a little check of the wheel.
    const shrug = calm * M.smoothstep(Math.sin(T * 0.19 + 1.1), 0.9, 1),
      shrugSide = Math.sin(T * 0.045 + 0.4) < 0 ? -1 : 1;
    const check =
      calm * M.smoothstep(Math.sin(T * 0.23 + 2.6), 0.86, 1) * Math.sin(T * 2.4) * (this.seat.rim.square ? 0.04 : 0.07);
    // Getting ready: leaning in (more while revving), eyes kept level on the road.
    const leanIn = set * (0.05 + 0.035 * this.rev);
    // The head follows the body a beat late and overshoots a little (the bobble), and looks into the turn.
    [this.headRoll, this.headRollV] = spring(this.headRoll, this.headRollV, 55, 8.5, this.lean * 0.55);
    [this.headYaw, this.headYawV] = spring(this.headYaw, this.headYawV, 60, 11, -steer * 0.2 + look);
    // The chest: breathing lifts and fills it; the pelvis stays in the seat, so the spine bends between them.
    // The hands turn with the wheel, about its hub.
    const hands = this.bones[BONE.hands];
    hands.quaternion.setFromAxisAngle(rig.axis, this.turn + check);
    // An oval rim (the Cardboardillac's): a turn about the hub would carry the hands off the rim, so they are slid
    hands.position.copy(rig.hub);
    if (this.seat.rim.ry) hands.position.add(this.ovalShift(hands.quaternion));
    const chest = this.bones[BONE.chest];
    chest.position.copy(rig.chestPivot);
    chest.position.y += this.sink + this.idle * 0.006 * breath + shrug * 0.012;
    chest.rotation.set(
      this.tip * 0.6 + this.surge - this.idle * 0.012 * breath + leanIn - shrug * 0.035,
      this.twist,
      this.lean + sway + this.snap * 0.05 + shrug * shrugSide * 0.03,
    );
    chest.scale.set(1 + this.idle * 0.012 * inhale, 1, 1 + this.idle * 0.035 * inhale);
    chest.updateMatrix();
    // move would pull a shoulder out of reach (tipped back on a boost, twisted at full lock in a kart with a far-off
    // wheel), the chest goes only as far as the arms allow.
    // First the hands slide a little less far round the rim (the Ice Shark's big wheel at full lock), then the chest
    // holds back.
    if (this.reachNeeded(chest.matrix, hands) > 1) {
      const full = this.turn + check,
        place = (m: number) => {
          hands.quaternion.setFromAxisAngle(rig.axis, full * m);
          hands.position.copy(rig.hub);
          if (this.seat.rim.ry) hands.position.add(this.ovalShift(hands.quaternion));
        };
      // (If even the hands' rest grip is out of reach, the slide is not what is wrong: it is kept, and the chest holds back.)
      let lo = 0,
        hi = 1;
      place(0);
      if (this.reachNeeded(chest.matrix, hands) <= 1) {
        for (let it = 0; it < 7; it++) {
          const m = (lo + hi) / 2;
          place(m);
          if (this.reachNeeded(chest.matrix, hands) > 1) hi = m;
          else lo = m;
        }
        place(lo);
      } else place(1);
    }
    if (this.reachNeeded(chest.matrix, hands) > 1) {
      _pq.copy(chest.quaternion);
      _pp.copy(chest.position);
      _ps.copy(chest.scale);
      let lo = 0,
        hi = 1;
      for (let it = 0; it < 7; it++) {
        const k = (lo + hi) / 2;
        chest.quaternion.identity().slerp(_pq, k);
        chest.position.copy(rig.chestPivot).lerp(_pp, k);
        chest.scale.set(1, 1, 1).lerp(_ps, k);
        chest.updateMatrix();
        if (this.reachNeeded(chest.matrix, hands) > 1) hi = k;
        else lo = k;
      }
      chest.quaternion.identity().slerp(_pq, lo);
      chest.position.copy(rig.chestPivot).lerp(_pp, lo);
      chest.scale.set(1, 1, 1).lerp(_ps, lo);
      chest.updateMatrix();
    }
    // The head rides the chest (its turn and place, not its breathing swell).
    const bob = pose.airborne ? 0 : Math.sin(this.t * 18) * 0.006 * Math.min(1, pose.speed / 30),
      sq = M.clamp(this.squash, -0.25, 0.15);
    this.head.position.copy(this.headAt).sub(rig.chestPivot).applyQuaternion(chest.quaternion).add(chest.position);
    this.head.position.y += bob + sq * 0.1;
    _eul.set(
      this.tip * 0.5 + this.nod * 0.25 + gaze - this.surge * 0.5 + this.idle * 0.012 * breath - leanIn * 0.8,
      this.headYaw + this.snap * 0.25,
      this.headRoll + this.snap * 0.08 - shrug * shrugSide * 0.07,
    );
    this.head.quaternion.copy(chest.quaternion).multiply(_q.setFromEuler(_eul));
    this.head.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
    // Each arm reaches from its shoulder (which moves with the chest) to its hand (which stays on the wheel): the
    // elbow goes where two bones of those lengths put it, pointing out and down.
    rig.arms.forEach((A, i) => {
      const R = this.armRest[i],
        up = this.bones[BONE.upper[i]],
        fo = this.bones[BONE.fore[i]];
      _s.copy(A.S).sub(rig.chestPivot).applyMatrix4(chest.matrix);
      _w.copy(A.W).sub(rig.hub).applyQuaternion(hands.quaternion).add(hands.position);
      _d.copy(_w).sub(_s);
      const L = _d.length(),
        stretch = Math.max(1, L / ((R.Lu + R.Lf) * 0.998)),
        lu = R.Lu * stretch,
        lf = R.Lf * stretch;
      _d.divideScalar(L);
      elbowPole(A.side, _p);
      _p.addScaledVector(_d, -_p.dot(_d)).normalize();
      const a = (lu * lu - lf * lf + L * L) / (2 * L),
        h = Math.sqrt(Math.max(0, lu * lu - a * a));
      _e.copy(_s).addScaledVector(_d, a).addScaledVector(_p, h);
      up.position.copy(_s);
      fo.position.copy(_e);
      up.quaternion.setFromUnitVectors(R.dU, _p.copy(_e).sub(_s).normalize()).multiply(R.qU);
      fo.quaternion.setFromUnitVectors(R.dF, _p.copy(_w).sub(_e).normalize()).multiply(R.qF);
      up.scale.z = fo.scale.z = stretch;
    });
    this.lastVy = pose.airborne ? this.lastVy : 0;
  }
  /** The longest reach either arm needs with the chest at `chestMatrix`, as a share of the arm's length (over 1: too far). */
  private reachNeeded(chestMatrix: THREE.Matrix4, hands: THREE.Bone): number {
    const rig = this.rig;
    let worst = 0;
    rig.arms.forEach((A, i) => {
      const R = this.armRest[i];
      _s.copy(A.S).sub(rig.chestPivot).applyMatrix4(chestMatrix);
      _w.copy(A.W).sub(rig.hub).applyQuaternion(hands.quaternion).add(hands.position);
      worst = Math.max(worst, _s.distanceTo(_w) / ((R.Lu + R.Lf) * 0.998));
    });
    return worst;
  }
  private readonly shift = new THREE.Vector3();
  /**
   * How far to slide the hands so that, turned by `q` about the hub, they sit on an oval rim again: each grip point
   * is turned, put back on the oval along its own spoke, and the two corrections are averaged (both gloves ride one
   * bone). The leftover is a few millimetres, inside the mitt's padding.
   */
  private ovalShift(q: THREE.Quaternion): THREE.Vector3 {
    const R = this.seat.rim,
      rig = this.rig,
      rx = R.r,
      ry = R.ry ?? R.r,
      wt = (R.tilt * Math.PI) / 180;
    const ux = 0,
      uy = Math.cos(wt),
      uz = Math.sin(wt);
    this.shift.set(0, 0, 0);
    for (const A of rig.arms) {
      _p.copy(A.grip).sub(rig.hub).applyQuaternion(q);
      const x = _p.x,
        u = _p.x * ux + _p.y * uy + _p.z * uz,
        k = Math.hypot(x, u) / Math.max(1e-6, Math.hypot(x / rx, u / ry));
      // Back on the oval: the same spoke, the oval's radius along it.
      const s = k / Math.max(1e-6, Math.hypot(x, u));
      this.shift.x += (x * s - x) / 2;
      this.shift.y += ((u * s - u) * uy) / 2;
      this.shift.z += ((u * s - u) * uz) / 2;
    }
    return this.shift;
  }
  /** Downward speed just before landing (m/s), for the squash. */
  noteAirborne(verticalSpeed: number): void {
    this.lastVy = Math.min(this.lastVy, verticalSpeed);
  }
  private disposed = false;
  dispose(): void {
    this.disposed = true;
    this.dropHeadModel();
    if (this.pebbleLook) {
      const sm = this.shell.material as THREE.MeshStandardMaterial;
      sm.map?.dispose();
      sm.dispose();
      this.shell.material = this.pebbleLook.shell;
      this.pebbleLook = null;
    }
    this.bodyMesh.geometry.dispose();
    this.bodyMesh.skeleton.dispose();
    for (const m of [this.face.material, this.plate.material] as THREE.MeshStandardMaterial[]) {
      m.map?.dispose();
      m.dispose();
    }
    const sm = this.shell.material as THREE.MeshStandardMaterial;
    if (![...shellMaterialCache.values()].includes(sm)) {
      sm.map?.dispose();
      sm.dispose();
    }
    this.group.removeFromParent();
  }
}

/**
 * Load a picture for a head (an image URL or data: URL). Resolves null if it cannot be loaded or read.
 * NFT pictures come from other hosts: CORS is asked for so the canvas stays readable (a tainted one cannot be a
 * texture). Hosts that refuse CORS (Pumplienz, Mystic Yetis) are fetched through the game's own Worker instead
 * (shared/net/pictures.ts), and an IPFS gateway that fails moves on to the next, as the <img> pictures do.
 */
export function loadPicture(url: string): Promise<HTMLImageElement | null> {
  const once = (u: string) =>
    new Promise<HTMLImageElement | null>((done) => {
      const img = new Image();
      if (!u.startsWith('data:')) img.crossOrigin = 'anonymous';
      img.onload = () => done(img);
      img.onerror = () => done(null);
      img.src = u;
    });
  return (async () => {
    for (let u: string | null = url, tries = 0; u && tries < 4; u = nextImageUrl(u), tries++) {
      const img = await once(texturePictureUrl(u, import.meta.env?.BASE_URL ?? '/'));
      if (img) return img;
    }
    return null;
  })();
}
