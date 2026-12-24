// Roadside billboards, shared by every track.
//
// A real billboard's shape: a poster panel in a trim frame, an apron band under it, a service catwalk with a
// rail, floodlights on arms shining up at the face, and behind it stringers and uprights hung on a torsion
// beam on one steel column (or on two posts with back braces). One face or two, back to back.
//
// Cheap by construction:
//  - every billboard on a track is merged into ONE mesh with ONE material (vertex colours): 1 draw call,
//    378 triangles each (704 two-sided);
//  - posters are one quad each, merged per picture: 1 draw call per DIFFERENT poster on the track;
//  - no shadows, no transparency, no per-frame work.
//
// Posters are 2:1 pictures in public/billboards/<name>.webp (scripts/build-billboard-posters.mjs makes them).
// A missing file shows a "your brand here" stand-in with the file name on it, never an error.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadImage } from './assets.ts';
import { blockLetters } from './blockLetters.ts';

/** Poster width / height. Art is 2048 x 1024 px. */
export const POSTER_ASPECT = 2;

/**
 * Where the structure stands: one column behind the middle, one column towards an end, two posts, or a gantry over
 * the road (two posts `span` apart and a portal beam between them, the face hung over the middle).
 */
export type BillboardMount = 'center' | 'left' | 'right' | 'twin' | 'gantry';
export type BillboardStyle = 'steel' | 'dark' | 'wood';
export type BillboardSpec = {
  /** Ground position of the middle of the face, and the ground height there (default 0). */
  x: number;
  z: number;
  y?: number;
  /** Rotation about y. The face looks along local +z, so yaw 0 faces world +z (same as the track landmarks). */
  yaw: number;
  /** Poster name: public/billboards/<poster>.webp. */
  poster: string;
  /** A second poster on the back makes it a two-sided billboard. Use the same name for the same ad both ways. */
  posterBack?: string;
  /** Face width in metres (height is half). Default 12. */
  width?: number;
  /** Ground to the bottom of the face, in metres. Default 6.5. */
  clearance?: number;
  mount?: BillboardMount;
  /** Gantry only: the distance between its two posts (m), wider than the face, so they stand off the road. */
  span?: number;
  style?: BillboardStyle;
  /** Colour of the trim frame and apron (hex), to match a track or a sponsor. Default: the style's own. */
  trim?: number;
  /** Floodlight arms (default true). */
  lamps?: boolean;
  /**
   * Winter dress (Sno-Fi Summit): a lumpy cap of snow along the top of the frame, snow on the catwalk and on the
   * posts, icicles hanging from the catwalk's front edge. All of it stays above or below the picture.
   */
  snow?: boolean;
  letters?: { text: string; face: number; side: number; height?: number };
};

/** Shader additions, named as coralCity's underwater() options so that track can pass them straight through. */
export type ShaderHooks = {
  key: string;
  uniforms: Record<string, { value: unknown }>;
  vertexHeader: string;
  vertexBody: string;
  fragmentHeader: string;
  fragmentColor: string;
};

const PALETTE: Record<
  BillboardStyle,
  { column: number; frame: number; back: number; trim: number; deck: number; footing: number; lampBody: number }
> = {
  steel: {
    column: 0x8f979d,
    frame: 0x7b838a,
    back: 0x9aa1a6,
    trim: 0x262b31,
    deck: 0x5a6168,
    footing: 0xa9a69d,
    lampBody: 0x23272c,
  },
  dark: {
    column: 0x2b3238,
    frame: 0x242a30,
    back: 0x30373d,
    trim: 0x14181c,
    deck: 0x1d2227,
    footing: 0x6f6d68,
    lampBody: 0x101316,
  },
  wood: {
    column: 0x6a4a2f,
    frame: 0x5b3f28,
    back: 0x8a6b47,
    trim: 0x3d2a1a,
    deck: 0x55391f,
    footing: 0x8d8777,
    lampBody: 0x23272c,
  },
};
const LENS = new THREE.Color(0xfff1c9);

type Part = { g: THREE.BufferGeometry; c: THREE.Color; glow: number };
export type BillboardGeometry = {
  /** The structure, local space (face front on z = 0, ground on y = 0), with `color` and `glow` attributes. */
  structure: THREE.BufferGeometry;
  /** One quad per face, local space, uv 0..1. */
  posters: Array<{ name: string; geo: THREE.BufferGeometry }>;
  /** Floodlight lens centres, local space. */
  lamps: THREE.Vector3[];
  triangles: number;
  /** Face size and where it sits, for placement checks. */
  face: { width: number; height: number; bottom: number; top: number };
  /** A gantry's two posts: their x in local space (the road passes between them). */
  posts?: number[];
  /** How far the structure reaches behind the face plane (m). The front reaches `front` (catwalk and lamp arms). */
  depth: number;
  front: number;
};

/**
 * A box, less the faces nobody can see: `skip` lists them, upper case for the + side and lower for the - side
 * ('Yy' = no top or bottom, for a rail post standing between the deck and the rail).
 */
function box(sx: number, sy: number, sz: number, x: number, y: number, z: number, skip = ''): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
  if (skip) {
    const src = g.getIndex()!.array,
      keep: number[] = [];
    for (let f = 0; f < 6; f++) if (!skip.includes('XxYyZz'[f])) for (let i = 0; i < 6; i++) keep.push(src[f * 6 + i]);
    g.setIndex(keep);
  }
  return g;
}

const SNOW = new THREE.Color(0xf4f8ff),
  ICICLE = new THREE.Color(0xcfe8fb);

/**
 * A pillow of snow lying along x from -len/2 to len/2 on y = 0: a five-point cross-section (back foot, back
 * shoulder, crest, front shoulder, a lip that droops over the front edge), its height going up and down along
 * the length and tapering at both ends. `back`/`front` are how far it reaches behind and in front of z = 0.
 */
function snowCap(len: number, h: number, back: number, front: number, seed: number, n = 12): THREE.BufferGeometry {
  const prof = [
      [-back, 0],
      [-back * 0.55, 0.78],
      [front * 0.1, 1],
      [front * 0.7, 0.72],
      [front, 0.12],
    ] as const,
    P = prof.length;
  const pos: number[] = [],
    idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n,
      x = (t - 0.5) * len,
      end = Math.min(1, Math.min(t, 1 - t) * 6);
    const lump = 1 + 0.22 * Math.sin(t * 17.3 + seed) + 0.12 * Math.sin(t * 41 + seed * 2.1);
    const hy = h * lump * (0.35 + 0.65 * end),
      reach = 0.75 + 0.25 * end;
    for (const [z, y] of prof) pos.push(x, y * hy, z * reach);
  }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < P - 1; k++) {
      const a = i * P + k,
        b = a + 1,
        c = a + P,
        d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  for (const [i, dir] of [
    [0, 1],
    [n, -1],
  ] as const)
    for (let k = 1; k < P - 2; k++) {
      const o = i * P;
      if (dir > 0) idx.push(o, o + k, o + k + 1);
      else idx.push(o, o + k + 1, o + k);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** One billboard's geometry in its own space. Pure (no DOM, no GPU): scripts/test-billboard.mjs runs it in node. */
export function billboardGeometry(
  spec: Pick<
    BillboardSpec,
    'poster' | 'posterBack' | 'width' | 'clearance' | 'mount' | 'span' | 'style' | 'trim' | 'lamps' | 'snow'
  >,
): BillboardGeometry {
  const W = spec.width ?? 12,
    H = W / POSTER_ASPECT,
    C = spec.clearance ?? 6.5,
    mount = spec.mount ?? 'center',
    style = spec.style ?? 'steel';
  const s = W / 12,
    P = PALETTE[style],
    two = spec.posterBack !== undefined,
    twin = mount === 'twin',
    gantry = mount === 'gantry',
    span = Math.max(spec.span ?? W + 4, W + 1);
  const col = (hex: number) => new THREE.Color(hex);
  const cTrim = col(spec.trim ?? P.trim),
    cBack = col(P.back),
    cFrame = col(P.frame),
    cColumn = col(P.column),
    cDeck = col(P.deck),
    cFoot = col(P.footing),
    cLamp = col(P.lampBody);

  // One face and everything hung on it. The front of the board is z = 0; the poster floats just proud of it.
  const tB = 0.1,
    edge = 0.07 * s,
    lip = 0.012 * W,
    trimD = 0.08; // board thickness, frame overhang, frame overlap on the poster, frame depth
  const apron = 0.85,
    deckTop = C - apron - 0.15,
    deckD = 0.85,
    railTop = C - 0.15; // the rail stops short of the poster's bottom edge
  const zStr = -tB - 0.05,
    upD = 0.26 * s,
    zUp = -tB - 0.1 - upD / 2;
  const half: Part[] = [],
    lampsF: THREE.Vector3[] = [];
  const add = (g: THREE.BufferGeometry, c: THREE.Color, glow = 0) => half.push({ g, c, glow });
  add(box(W + 2 * edge, H + 2 * edge, tB, 0, C + H / 2, -tB / 2, 'Z'), cBack); // its front is behind the poster
  add(box(W + 2 * edge, edge + lip, trimD, 0, C + H + (edge - lip) / 2, trimD / 2), cTrim);
  add(box(W + 2 * edge, edge + lip, trimD, 0, C - (edge - lip) / 2, trimD / 2), cTrim);
  for (const sd of [-1, 1])
    add(box(edge + lip, H - 2 * lip, trimD, sd * (W / 2 + (edge - lip) / 2), C + H / 2, trimD / 2), cTrim);
  add(box(W, apron, 0.05, 0, C - edge - apron / 2, -0.03), cTrim); // apron band
  for (const k of [0.14, 0.5, 0.86]) add(box(W * 0.98, 0.12 * s, 0.1, 0, C + H * k, zStr, 'Z'), cFrame); // stringers
  const upX = twin ? [-0.1, 0.1] : [-0.36, -0.12, 0.12, 0.36];
  for (const k of upX) add(box(0.16 * s, H + apron + 0.15, upD, k * W, C + H / 2 - (apron + 0.15) / 2, zUp), cFrame); // uprights, down to the catwalk
  // catwalk: deck, joists, rail
  add(box(W * 0.96, 0.07, deckD, 0, deckTop - 0.035, deckD / 2 + 0.02), cDeck);
  for (const k of [-0.36, -0.12, 0.12, 0.36])
    add(box(0.1 * s, 0.1 * s, deckD + 0.36, k * W, deckTop - 0.07 - 0.05 * s, (deckD - 0.3) / 2, 'YZz'), cFrame);
  add(box(W * 0.96, 0.05, 0.05, 0, railTop - 0.025, deckD - 0.03), cFrame);
  for (const k of [-0.48, -0.24, 0, 0.24, 0.48])
    add(box(0.05, railTop - deckTop, 0.05, k * W, (railTop + deckTop) / 2, deckD - 0.03, 'Yy'), cFrame);
  if (spec.lamps !== false) {
    // Floodlights: an arm out from the catwalk, a head tilted back at the face, a lit lens on it.
    const arm = 1.5 * s,
      tilt = -0.62,
      hw = 0.55 * s,
      hh = 0.16 * s,
      hd = 0.32 * s;
    for (const k of [-0.375, -0.125, 0.125, 0.375]) {
      const x = k * W,
        z = deckD + arm,
        y = deckTop + 0.06;
      add(box(0.07, 0.07, arm, x, deckTop - 0.02, deckD + arm / 2, 'Zz'), cFrame);
      add(new THREE.BoxGeometry(hw, hh, hd).rotateX(tilt).translate(x, y, z), cLamp);
      add(
        new THREE.PlaneGeometry(hw * 0.86, hd * 0.8)
          .rotateX(-Math.PI / 2)
          .translate(0, hh / 2 + 0.004, 0)
          .rotateX(tilt)
          .translate(x, y, z),
        LENS,
        1,
      );
      lampsF.push(new THREE.Vector3(x, y + 0.1, z - 0.05));
    }
  }
  if (spec.snow) {
    // A pillow of snow on the top of the frame (above the picture: its lip droops over the trim, never the poster),
    // a crust on the catwalk, and icicles hanging off the catwalk's front edge (below the picture).
    add(
      snowCap(W + 2 * edge + 0.12, 0.75 * s, tB + 0.28 * s, trimD + 0.2 * s, W * 0.37).translate(
        0,
        C + H + edge - 0.02,
        0,
      ),
      SNOW,
    );
    add(box(W * 0.94, 0.1, deckD * 0.82, 0, deckTop + 0.05, deckD * 0.45 + 0.02, 'y'), SNOW);
    for (let i = 0; i < 16; i++) {
      const t = (i + 0.5) / 16 + 0.018 * Math.sin(i * 7.1),
        len = (0.35 + 0.75 * Math.abs(Math.sin(i * 2.39 + 0.7)) ** 2) * s,
        r = (0.06 + 0.04 * Math.abs(Math.sin(i * 1.7))) * s;
      add(
        new THREE.ConeGeometry(r, len, 4, 1, true)
          .rotateX(Math.PI)
          .translate((t - 0.5) * W * 0.94, deckTop - 0.07 - len / 2, deckD - 0.02),
        ICICLE,
      );
    }
  }

  // What the faces hang on. zc is the middle plane of the structure: the back face is the front one turned round it.
  const shared: Part[] = [],
    beam = 0.64 * s,
    post = 0.45 * s;
  const zc = twin ? -tB - 0.1 - post / 2 : -tB - 0.1 - upD - beam / 2;
  const addS = (g: THREE.BufferGeometry, c: THREE.Color) => shared.push({ g, c, glow: 0 });
  if (gantry) {
    // A portal frame over the road: two square posts off the road with footings, a beam across the top, another
    // across the middle carrying the face, each post kicked back with a brace.
    const P = post * 1.5,
      top = C + H + 0.25;
    for (const sd of [-1, 1]) {
      const x = (sd * span) / 2;
      addS(box(P, top + 1, P, x, (top - 1) / 2, zc, 'y'), cColumn);
      addS(box(P * 2.6, 0.4, P * 2.6, x, 0.2, zc, 'y'), cFoot);
      const y0 = C * 0.9,
        run = C * 0.45,
        len = Math.hypot(y0, run);
      addS(
        new THREE.BoxGeometry(P * 0.6, len, P * 0.6)
          .rotateX(Math.atan2(run, y0))
          .translate(x, y0 / 2, zc - P / 2 - run / 2),
        cColumn,
      );
    }
    addS(box(span + P, beam, beam, 0, top - beam / 2, zc), cColumn); // top beam
    addS(box(span, beam, beam, 0, C + H * 0.5, zc), cColumn); // the face's beam
  } else if (twin) {
    // two posts sunk in the ground, each with a brace kicked out behind (a one-sided board only: no room on a two-sided one)
    for (const sd of [-1, 1]) {
      const x = sd * W * 0.3,
        top = C + H + 0.25;
      addS(box(post, top + 1, post, x, (top - 1) / 2, zc, 'y'), cColumn);
      if (spec.snow)
        shared.push({ g: box(post * 1.3, 0.3 * s, post * 1.3, x, top + 0.15 * s, zc, 'y'), c: SNOW, glow: 0 });
      if (!two) {
        const y0 = C + H * 0.45,
          run = y0 * 0.55,
          len = Math.hypot(y0 + 0.6, run);
        addS(
          new THREE.BoxGeometry(post * 0.7, len, post * 0.7)
            .rotateX(Math.atan2(run, y0 + 0.6))
            .translate(x, (y0 - 0.6) / 2, zc - post / 2 - run / 2),
          cColumn,
        );
      }
    }
  } else {
    const cx = mount === 'left' ? -0.36 * W : mount === 'right' ? 0.36 * W : 0,
      yT = C + H * 0.5,
      r = 0.42 * s,
      top = yT + beam / 2 + 0.08;
    addS(box(W * 0.84, beam, beam, 0, yT, zc), cColumn); // torsion beam
    if (spec.snow)
      shared.push({ g: box(W * 0.82, 0.2 * s, beam * 1.1, 0, yT + beam / 2 + 0.1 * s, zc, 'y'), c: SNOW, glow: 0 });
    const shaft = new THREE.CylinderGeometry(r, r * 1.06, top + 1, 10).translate(cx, (top - 1) / 2, zc);
    shaft.setIndex(Array.from(shaft.getIndex()!.array).slice(0, 90)); // sides and top cap; the bottom cap is 1 m underground
    addS(shaft, cColumn);
    addS(box(r * 4, 0.3, r * 4, cx, 0.15, zc, 'y'), cFoot); // footing pad
  }

  const turn = new THREE.Matrix4()
    .makeTranslation(0, 0, zc)
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
    .multiply(new THREE.Matrix4().makeTranslation(0, 0, -zc));
  const parts: Part[] = [...half, ...shared];
  const lamps = [...lampsF];
  const quad = () => new THREE.PlaneGeometry(W, H).translate(0, C + H / 2, 0.015);
  const posters = [{ name: spec.poster, geo: quad() }];
  if (two) {
    for (const p of half) parts.push({ g: p.g.clone().applyMatrix4(turn), c: p.c, glow: p.glow });
    for (const l of lampsF) lamps.push(l.clone().applyMatrix4(turn));
    posters.push({ name: spec.posterBack!, geo: quad().applyMatrix4(turn) });
  }
  for (const p of parts) {
    const n = p.g.getAttribute('position').count,
      c = new Float32Array(n * 3),
      gl = new Float32Array(n).fill(p.glow);
    for (let i = 0; i < n; i++) {
      c[i * 3] = p.c.r;
      c[i * 3 + 1] = p.c.g;
      c[i * 3 + 2] = p.c.b;
    }
    p.g.deleteAttribute('uv');
    p.g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    p.g.setAttribute('glow', new THREE.BufferAttribute(gl, 1));
  }
  const structure = mergeGeometries(
    parts.map((p) => p.g),
    false,
  )!;
  for (const p of parts) p.g.dispose();
  const triangles = structure.getIndex()!.count / 3 + posters.length * 2;
  structure.computeBoundingBox();
  const bb = structure.boundingBox!;
  return {
    structure,
    posters,
    lamps,
    triangles,
    face: { width: W, height: H, bottom: C, top: C + H },
    ...(gantry ? { posts: [-span / 2, span / 2] } : {}),
    depth: -bb.min.z,
    front: bb.max.z,
  };
}

/** The stand-in poster: plain enough to read as "nothing sold here yet", with the missing file's name on it. */
function standInTexture(name: string): THREE.Texture {
  if (typeof document === 'undefined')
    return new THREE.DataTexture(new Uint8Array([232, 236, 240, 255]), 1, 1, THREE.RGBAFormat);
  const el = document.createElement('canvas');
  el.width = 1024;
  el.height = 512;
  const c = el.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 1024, 512);
  g.addColorStop(0, '#f4f7fa');
  g.addColorStop(1, '#d5dde5');
  c.fillStyle = g;
  c.fillRect(0, 0, 1024, 512);
  c.fillStyle = '#4da2ff';
  c.fillRect(0, 0, 1024, 70);
  c.fillRect(0, 442, 1024, 70);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#0f2a44';
  c.font = '900 118px Arial Black, Arial, sans-serif';
  c.fillText('YOUR BRAND HERE', 512, 215, 940);
  c.fillStyle = '#35608f';
  c.font = 'bold 46px Arial, sans-serif';
  c.fillText('SUIKART TRACKSIDE  •  THIS SPACE AVAILABLE', 512, 335, 940);
  c.fillStyle = '#ffffff';
  c.font = 'bold 30px Arial, sans-serif';
  c.fillText('billboards/' + name + '.webp', 512, 477, 980);
  return new THREE.CanvasTexture(el);
}

function patch(m: THREE.Material, h: ShaderHooks) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, h.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + h.vertexHeader)
      .replace('#include <project_vertex>', h.vertexBody + '\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + h.fragmentHeader)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + h.fragmentColor);
  };
  m.customProgramCacheKey = () => h.key;
}

export type BillboardSetOptions = {
  /** For the best texture filtering the GPU has. */
  renderer?: THREE.WebGLRenderer;
  /** Phones: posters at half size (a quarter of the memory). */
  mobile?: boolean;
  /** How much the posters light themselves, 0..1. About .25 by day (still readable in shade), .9 at night. */
  glow?: number;
  /** Floodlights lit (night tracks). */
  lampsOn?: boolean;
  /** Folder the posters are in. Default: <site>/billboards/. */
  posterBase?: string;
  /**
   * How to add the billboard's shader lines to a material. Default: a plain onBeforeCompile, right for any track
   * that uses the scene's own fog. Coral City passes (m,h)=>underwater(m,h) so its water fog and caustics apply.
   */
  wrap?: (m: THREE.Material, hooks: ShaderHooks) => void;
  /**
   * Posters the game draws itself (no file): each shows its stand-in until setPoster() hands it a picture. Coral City's
   * Reef Record board, which shows whoever holds the record.
   */
  drawn?: ReadonlySet<string>;
};

/**
 * All of one track's billboards.
 *   const ads=new BillboardSet({renderer,mobile,glow:.9,lampsOn:true});
 *   ads.add({x,z,yaw,poster:'sui'}).add({x,z,yaw,poster:'pumplians',posterBack:'sui',mount:'left'});
 *   group.add(ads.build());   ...   ads.dispose();
 */
export class BillboardSet {
  readonly group = new THREE.Group();
  /** World positions of every floodlight, for a track's own halo sprites. Filled by build(). */
  readonly lamps: THREE.Vector3[] = [];
  /** Triangles in the whole set. Filled by build(). */
  triangles = 0;
  /** Resolves when every poster has loaded or fallen back to its stand-in. Never rejects. */
  ready: Promise<void> = Promise.resolve();
  private specs: BillboardSpec[] = [];
  private disposables: Array<{ dispose(): void }> = [];
  private posterMats: THREE.MeshLambertMaterial[] = [];
  /** A drawn poster's material and the texture on it now. */
  private drawnPosters = new Map<
    string,
    { mat: THREE.MeshLambertMaterial; tex: THREE.Texture; dress: (t: THREE.Texture) => THREE.Texture }
  >();
  private lampU = { value: 1 };
  private built = false;
  private dead = false;
  private o: BillboardSetOptions;
  constructor(o: BillboardSetOptions = {}) {
    this.o = o;
    this.group.name = 'billboards';
  }

  add(spec: BillboardSpec): this {
    if (this.built) throw new Error('BillboardSet: add() after build()');
    this.specs.push(spec);
    return this;
  }
  get count() {
    return this.specs.length;
  }

  build(): THREE.Group {
    if (this.built) return this.group;
    this.built = true;
    if (!this.specs.length) return this.group;
    const o = this.o,
      wrap = o.wrap ?? patch,
      glow = o.glow ?? 0.25;
    this.lampU.value = o.lampsOn ? 1 : 0;
    const structs: THREE.BufferGeometry[] = [],
      byPoster = new Map<string, THREE.BufferGeometry[]>();
    for (const sp of this.specs) {
      const b = billboardGeometry(sp);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y ?? 0, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      );
      structs.push(b.structure.applyMatrix4(m));
      for (const p of b.posters) {
        const list = byPoster.get(p.name) ?? [];
        list.push(p.geo.applyMatrix4(m));
        byPoster.set(p.name, list);
      }
      for (const l of b.lamps) this.lamps.push(l.applyMatrix4(m));
      this.triangles += b.triangles;
    }
    // 1. every structure: one mesh, one material
    const sg = mergeGeometries(structs, false)!;
    for (const g of structs) g.dispose();
    const sm = new THREE.MeshLambertMaterial({ vertexColors: true });
    wrap(sm, {
      key: 'billboard-structure',
      uniforms: { uBillboardLamp: this.lampU },
      vertexHeader: 'attribute float glow;varying float vBbGlow;',
      vertexBody: 'vBbGlow=glow;',
      fragmentHeader: 'varying float vBbGlow;uniform float uBillboardLamp;',
      fragmentColor: 'totalEmissiveRadiance+=diffuseColor.rgb*vBbGlow*uBillboardLamp*2.2;',
    });
    const mesh = new THREE.Mesh(sg, sm);
    mesh.name = 'billboard-structures';
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.disposables.push(sg, sm);
    // 1b. pop-out letters on top of a frame: one mesh, a face and a side material
    for (const sp of this.specs) if (sp.letters) this.addLetters(sp, wrap, glow);
    // 2. posters: one mesh per different picture
    const base = o.posterBase ?? (import.meta.env?.BASE_URL ?? '/') + 'billboards/';
    const aniso = o.renderer ? Math.min(o.mobile ? 4 : 8, o.renderer.capabilities.getMaxAnisotropy()) : 4;
    const dress = (t: THREE.Texture) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = aniso;
      t.needsUpdate = true;
      return t;
    };
    const loads: Promise<void>[] = [];
    for (const [name, list] of byPoster) {
      const g = mergeGeometries(list, false)!;
      for (const q of list) q.dispose();
      const standIn = dress(standInTexture(name));
      const mat = new THREE.MeshLambertMaterial({
        map: standIn,
        emissive: 0xffffff,
        emissiveMap: standIn,
        emissiveIntensity: glow,
      });
      // Lit from the catwalk: the glow is strongest along the bottom of the face and falls off towards the top.
      wrap(mat, {
        key: 'billboard-poster',
        uniforms: {},
        vertexHeader: '',
        vertexBody: '',
        fragmentHeader: '',
        fragmentColor: 'totalEmissiveRadiance*=mix(1.25,.6,vEmissiveMapUv.y);',
      });
      const pm = new THREE.Mesh(g, mat);
      pm.name = 'billboard-poster-' + name;
      pm.matrixAutoUpdate = false;
      this.group.add(pm);
      this.posterMats.push(mat);
      this.disposables.push(g, mat);
      if (o.drawn?.has(name)) {
        this.drawnPosters.set(name, { mat, tex: standIn, dress });
        this.disposables.push({ dispose: () => this.drawnPosters.get(name)?.tex.dispose() });
        continue;
      }
      let current: THREE.Texture = standIn;
      this.disposables.push({ dispose: () => current.dispose() });
      if (typeof Image === 'undefined') continue;
      loads.push(
        loadImage(base + name + '.webp')
          .then((img) => {
            if (this.dead) return;
            let t: THREE.Texture;
            if (o.mobile && img.width > 1024) {
              const el = document.createElement('canvas');
              el.width = img.width >> 1;
              el.height = img.height >> 1;
              el.getContext('2d')!.drawImage(img, 0, 0, el.width, el.height);
              t = new THREE.CanvasTexture(el);
            } else t = new THREE.Texture(img);
            dress(t);
            mat.map = t;
            mat.emissiveMap = t;
            standIn.dispose();
            current = t;
          })
          .catch(() => {
            /* the stand-in stays */
          }),
      );
    }
    this.ready = Promise.all(loads).then(() => {});
    return this.group;
  }

  private addLetters(sp: BillboardSpec, wrap: NonNullable<BillboardSetOptions['wrap']>, glow: number) {
    const L = sp.letters!,
      W = sp.width ?? 12,
      top = (sp.clearance ?? 6.5) + W / POSTER_ASPECT + 0.07 * (W / 12);
    let h = L.height ?? W / 6,
      made = blockLetters(L.text, { height: h, depth: h * 0.3 });
    if (made.width > W * 0.96) {
      // Too wide for the face: smaller letters.
      made.geometry.dispose();
      h *= (W * 0.96) / made.width;
      made = blockLetters(L.text, { height: h, depth: h * 0.3 });
    }
    const g = made.geometry;
    // Standing on the frame, the back of the letters over the board's back edge, the faces proud of the poster.
    g.translate(0, top + 0.04, -h * 0.12);
    g.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y ?? 0, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      ),
    );
    const mat = (hex: number, key: string) => {
      const m = new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.35 + glow * 0.6 });
      wrap(m, { key, uniforms: {}, vertexHeader: '', vertexBody: '', fragmentHeader: '', fragmentColor: '' });
      return m;
    };
    const mats = [mat(L.face, 'billboard-letters-face'), mat(L.side, 'billboard-letters-side')];
    const mesh = new THREE.Mesh(g, mats);
    mesh.name = 'billboard-letters';
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.disposables.push(g, ...mats);
    this.triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
  }

  /** Put a picture on a drawn poster (BillboardSetOptions.drawn). The set owns the texture made from it. */
  setPoster(name: string, picture: HTMLCanvasElement): void {
    const d = this.drawnPosters.get(name);
    if (!d || this.dead) return;
    const t = d.dress(new THREE.CanvasTexture(picture));
    d.mat.map = t;
    d.mat.emissiveMap = t;
    d.mat.needsUpdate = true;
    d.tex.dispose();
    d.tex = t;
  }

  /** Change the lighting state (a track that goes from dusk to dark, or the preview's day/night switch). */
  setLighting(glow: number, lampsOn: boolean): void {
    this.lampU.value = lampsOn ? 1 : 0;
    for (const m of this.posterMats) m.emissiveIntensity = glow;
  }

  dispose(): void {
    this.dead = true;
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.posterMats.length = 0;
    this.drawnPosters.clear();
    this.group.removeFromParent();
    this.group.clear();
  }
}
