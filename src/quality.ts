// Global render quality (Low / Medium / High). Only touches renderer-level
// settings and kart LOD distance; track content is never changed.
// Low renders at a reduced internal resolution (renderScale), so it is genuinely
// lighter than Medium even on 1x screens (playtest 2026-11-06).
export type Quality = 'low' | 'medium' | 'high';
export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];
const KEY = 'suikart.quality';

export type QualityProfile = {
  /** Upper bound for renderer pixel ratio. */
  maxPixelRatio: number;
  /** Non-player karts farther than this (m) use the low-detail model. */
  kartLodDistance: number;
  /** Cheap screen-space vignette overlay (CSS, no extra GPU pass). */
  vignette: boolean;
  /** Fraction of the capped pixel ratio actually rendered (the canvas is stretched to fit). */
  renderScale: number;
};
export const QUALITY_PROFILES: Record<Quality, QualityProfile> = {
  low: { maxPixelRatio: 1, kartLodDistance: 12, vignette: false, renderScale: 0.7 },
  medium: { maxPixelRatio: 1.5, kartLodDistance: 25, vignette: false, renderScale: 1 },
  high: { maxPixelRatio: 2, kartLodDistance: 45, vignette: true, renderScale: 1 },
};

/** Renderer pixel ratio for a quality on this screen. */
export function pixelRatioFor(q: Quality, dpr: number): number {
  const p = QUALITY_PROFILES[q];
  return Math.min(dpr, p.maxPixelRatio) * p.renderScale;
}
/** True for software renderers and very old integrated GPUs (start these on Low). */
export function isWeakGpu(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return true;
  try {
    const name = gpuName(gl);
    return /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen|intel\(r\) (hd|gma)|mali-4|adreno \(tm\) [34]\d\d\b|powervr sgx/.test(
      name,
    );
  } catch {
    return false;
  }
}
/** The GPU's name as WebGL reports it (unmasked where the browser allows), lower case; '' if unknown. */
export function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext | null): string {
  if (!gl) return '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  } catch {
    return '';
  }
}
let weakGpuHint = false,
  gpuHint = '';
/** Called once the main renderer exists, before loadQuality(). */
export function setWeakGpuHint(v: boolean, gpu = ''): void {
  weakGpuHint = v;
  gpuHint = gpu;
}

export type DeviceHints = {
  /** Lower-case GPU name from WebGL ('apple gpu', 'angle (qualcomm, adreno (tm) 740, ...)', ...). */
  gpu: string;
  /** Screen size in CSS px, short and long side. */
  shortSide: number;
  longSide: number;
  /** navigator.deviceMemory (GB, Chrome only; undefined elsewhere). */
  memoryGB?: number;
  userAgent: string;
};
/**
 * Starting quality for a phone or tablet. Recent iPads and iPhones and
 * Android phones with a flagship-class GPU start on Medium; everything else on Low, as before. Never High: High is
 * the player's choice. Adaptive resolution then holds the frame rate inside the chosen tier.
 */
export function handheldTier(h: DeviceHints): Quality {
  if (h.memoryGB !== undefined && h.memoryGB <= 3) return 'low';
  const gpu = h.gpu,
    ua = h.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && !/iPhone/.test(ua));
  if (/apple/.test(gpu) || /iPhone|iPad|iPod/.test(ua) || ipad) {
    if (ipad || h.shortSide >= 744) return 'medium';
    // iPhone 12 and later are 390 px wide or more (A14 and newer); the SE, 8 and older are 375.
    return h.shortSide >= 390 ? 'medium' : 'low';
  }
  const adreno = /adreno[^\d]*(\d{3})/.exec(gpu);
  if (adreno) return Number(adreno[1]) >= 640 ? 'medium' : 'low';
  const mali = /mali-g(\d+)/.exec(gpu);
  if (mali) {
    const n = Number(mali[1]);
    return (n >= 76 && n < 100) || n >= 610 ? 'medium' : 'low';
  }
  if (/immortalis|xclipse/.test(gpu)) return 'medium';
  return 'low';
}
function defaultQuality(): Quality {
  if (weakGpuHint) return 'low';
  if (!handheld()) return 'medium';
  return handheldTier({
    gpu: gpuHint,
    shortSide: Math.min(screen.width, screen.height),
    longSide: Math.max(screen.width, screen.height),
    memoryGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    userAgent: navigator.userAgent,
  });
}

/**
 * Adaptive resolution: a fraction (floor..1) of the quality's pixel ratio, moved to hold the frame rate. Feed it every
 * rendered race frame's length; it returns the new scale when it changes, else null. It steps down when a window
 * of frames averages slower than `downMs` (under ~50 fps), and back up after several windows at full speed; every
 * time a step up has to be undone, the next step up waits twice as long, so it does not keep flipping. Changes are
 * at least `windowS` apart because each one resizes the canvas.
 */
/** Lowest render pixel ratio adaptive resolution goes to (half a CSS pixel per pixel: below that text-free 3D
 *  still reads, but edges turn to mush). */
export const MIN_PIXEL_RATIO = 0.5;
/** The governor's floor for a quality: 0.6 of its pixel ratio, but never under MIN_PIXEL_RATIO. */
export function resolutionFloorFor(q: Quality, dpr: number): number {
  return Math.max(0.6, MIN_PIXEL_RATIO / pixelRatioFor(q, dpr));
}
export class ResolutionGovernor {
  scale = 1;
  /** Measuring windows completed so far (tests). */
  windows = 0;
  private sum = 0;
  private n = 0;
  private t = 0;
  private good = 0;
  private upAfter = 3;
  private lastUp = false;
  floor: number;
  private readonly downMs: number;
  private readonly upMs: number;
  private readonly windowS: number;
  private readonly step: number;
  // (No constructor parameter properties: scripts/test-quality.mjs loads this file with Node's type stripping.)
  constructor(floor = 0.6, downMs = 20, upMs = 17.5, windowS = 2, step = 0.1) {
    this.floor = floor;
    this.downMs = downMs;
    this.upMs = upMs;
    this.windowS = windowS;
    this.step = step;
  }
  /** Start a new measuring window (race start, unpause) without forgetting the scale. */
  reset(): void {
    this.sum = 0;
    this.n = 0;
    this.t = 0;
    this.good = 0;
  }
  push(dtS: number): number | null {
    if (!(dtS > 0) || dtS > 0.5) return null; // pauses and tab switches
    this.sum += dtS;
    this.n++;
    this.t += dtS;
    if (this.t < this.windowS) return null;
    const avgMs = (this.sum / this.n) * 1000;
    this.sum = 0;
    this.n = 0;
    this.t = 0;
    this.windows++;
    if (avgMs > this.downMs) {
      this.good = 0;
      if (this.lastUp) this.upAfter = Math.min(this.upAfter * 2, 48);
      this.lastUp = false;
      if (this.scale <= this.floor) return null;
      this.scale = Math.max(this.floor, Math.round((this.scale - this.step * (avgMs > 30 ? 2 : 1)) * 100) / 100);
      return this.scale;
    }
    if (avgMs < this.upMs && this.scale < 1) {
      if (++this.good < this.upAfter) return null;
      this.good = 0;
      this.lastUp = true;
      this.scale = Math.min(1, Math.round((this.scale + this.step) * 100) / 100);
      return this.scale;
    }
    this.good = 0;
    this.lastUp = false;
    return null;
  }
  /** Change the floor (per quality: see floorFor); the scale is raised to it if below. */
  setFloor(f: number): void {
    this.floor = Math.min(1, f);
    if (this.scale < this.floor) this.scale = this.floor;
  }
  /** At the floor: only a quality step down can help now. */
  get atFloor(): boolean {
    return this.scale <= this.floor;
  }
}

/**
 * Steps quality down one tier when a race keeps running slowly. Feed it every
 * rendered frame's length; it returns true once the average stays above
 * `slowMs` for `windowS` seconds. Never steps up on its own.
 */
export class FrameWatch {
  private sum = 0;
  private n = 0;
  private t = 0;
  private readonly slowMs: number;
  private readonly windowS: number;
  constructor(slowMs = 40, windowS = 4) {
    this.slowMs = slowMs;
    this.windowS = windowS;
  }
  reset(): void {
    this.sum = 0;
    this.n = 0;
    this.t = 0;
  }
  push(dtS: number): boolean {
    if (!(dtS > 0) || dtS > 0.5) return false; // ignore pauses and tab switches
    this.sum += dtS;
    this.n++;
    this.t += dtS;
    if (this.t < this.windowS) return false;
    const avgMs = (this.sum / this.n) * 1000;
    this.reset();
    return avgMs > this.slowMs;
  }
}
let handheldCache: boolean | null = null;
/** isHandheld(), worked out once (it is asked every frame). */
export function handheld(): boolean {
  return (handheldCache ??= isHandheld());
}
/** Rivals farther than this use the low-detail kart. Phones and tablets switch sooner (a kart 15 m away is a few
 *  dozen pixels tall on a phone), which cuts the triangles drawn for the pack. */
export function kartLodDistanceFor(q: Quality): number {
  const d = QUALITY_PROFILES[q].kartLodDistance;
  return handheld() ? Math.min(d, HANDHELD_KART_LOD) : d;
}
export const HANDHELD_KART_LOD = 15;
/** Largest track texture (px) on phones and tablets: 512 on Low, 1024 otherwise; no cap on desktops. Karts are not
 *  capped here (they have their own phone-tier copies). */
export function trackTextureCap(q: Quality): number | null {
  if (!handheld()) return null;
  return q === 'low' ? 512 : 1024;
}
/** Phones and tablets: a touch screen as the main pointer, or a mobile browser (iPadOS reports itself as a Mac). */
export function isHandheld(): boolean {
  try {
    if (matchMedia('(pointer: coarse)').matches) return true;
  } catch {
    /* no matchMedia */
  }
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
export function kartDetailFor(q: Quality): 'full' | 'lite' {
  const forced = new URLSearchParams(location.search).get('karts');
  if (forced === 'full' || forced === 'lite') return forced;
  return q === 'high' && !handheld() ? 'full' : 'lite';
}
export function loadQuality(): Quality {
  const forced = new URLSearchParams(location.search).get('quality');
  if (forced && (QUALITIES as readonly string[]).includes(forced)) return forced as Quality;
  try {
    const v = localStorage.getItem(KEY);
    if (v && (QUALITIES as readonly string[]).includes(v)) return v as Quality;
  } catch {
    /* storage blocked */
  }
  return defaultQuality();
}
export function saveQuality(q: Quality): void {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    /* storage blocked */
  }
}
