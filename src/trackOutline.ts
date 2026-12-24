import type { TrackDef } from '../shared/sim/track';
import { buildTrackOutline } from './trackOutlineGeometry';

type Kind = 'edge' | 'alt' | 'rib' | 'start' | 'pad' | 'ramp' | 'checker';
const KINDS: readonly Kind[] = ['rib', 'alt', 'edge', 'ramp', 'pad', 'start', 'checker'];
/** Per kind: crisp line width, colour, glow, dash. Gold = gameplay features, white = start. */
const STYLE: Record<Kind, { core: number; color: string; glow: boolean; dash?: number[]; cap?: CanvasLineCap }> = {
  rib: { core: 0.65, color: '#43c4ff', glow: false },
  alt: { core: 1.1, color: '#d4f8ff', glow: true, dash: [5, 4] },
  edge: { core: 1.25, color: '#a8f4ff', glow: true },
  ramp: { core: 1.4, color: '#ffcf4a', glow: true },
  pad: { core: 2.4, color: '#ffcf4a', glow: true, cap: 'butt' },
  start: { core: 1.8, color: '#a8f4ff', glow: true },
  checker: { core: 2.6, color: '#ffffff', glow: false, cap: 'butt' },
};
const DRAW_ON = 0.6; // s for the outline to trace itself after switching tracks
const STREAK_LAP = 6; // s for the moving light to run one lap
const STREAK_LEN = 0.07; // fraction of the lap the light's tail covers
const STREAK_SEGS = 4; // tail fades over this many alpha steps

/** First #rrggbb in a CSS gradient, as "r,g,b"; null when there is none. */
function tintFrom(art: string) {
  const m = /#([0-9a-f]{6})\b/i.exec(art);
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return `${(v >> 16) & 255},${(v >> 8) & 255},${v & 255}`;
}
const BANDS = 6;
const TAU = Math.PI * 2;
const SPIN = 0.3; // rad/s
const REDRAW = 1 / 45 - 0.001; // idle rotation: 45 fps reads smooth without redrawing every frame
const PITCH_MIN = 0.25,
  PITCH_MAX = 1.25;
const DPR_CAP = 1.5;
const PAD_X = 12,
  PAD_TOP = 8,
  PAD_BOTTOM = 26; // bottom leaves room for the control row
const FILL = 0.95;

// Diorama styling. Real elevation is tiny next to the footprint (a few units against a
// ~500 unit reach, i.e. a couple of pixels), so heights are exaggerated for readability.
// The geometry itself stays exact; only this renderer stretches Y.
const RELIEF = 0.1; // aim for road height range ≈ 10% of the footprint reach…
const MAX_EXAGGERATION = 6; // …but never stretch more than this
const MIN_RELIEF_FOR_TINT = 3; // flatter tracks get one uniform road colour and no pillars
const FLOOR_GAP = 0.05; // floor sits this fraction of reach below the lowest road point
const FILL_STRIDE = 2; // road surface uses every 2nd sample; chords are far below a pixel off
const SHADOW_STRIDE = 4; // the soft floor shadow can be coarser still
const PILLAR_SPACING = 0.1; // pillars at least this fraction of reach apart along the road
const TIERS = 4;
const TIER_FILL = ['rgba(16,104,160,.16)', 'rgba(30,140,196,.20)', 'rgba(70,190,232,.25)', 'rgba(140,235,255,.30)'];
const RINGS = 3,
  SPOKES = 12;

/** Camera tilt that suits the card: wide strips want a low angle, near-square cards a high one. */
function autoPitch(aspect: number) {
  const t = Math.max(0, Math.min(1, (aspect - 1.2) / 1.8));
  return 0.78 - 0.36 * t; // .78 for <=1.2, .42 for >=3.0
}

/** Convex hull (monotone chain). Support-function maxima only ever land on hull vertices. */
function hull2d(input: [number, number][]) {
  const pts = input.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return half(pts).concat(half(pts.slice().reverse()));
}

type Strip = { left: Uint32Array; right: Uint32Array };
/** Append a road strip: along the left edge, back along the right edge. For a closed loop this
 *  is one keyhole contour whose two loops wind oppositely, so a nonzero fill gives the annulus. */
function addStrip(path: Path2D, strip: Strip, xs: Float32Array, ys: Float32Array) {
  const { left, right } = strip;
  path.moveTo(xs[left[0]], ys[left[0]]);
  for (let i = 1; i < left.length; i++) path.lineTo(xs[left[i]], ys[left[i]]);
  for (let i = right.length - 1; i >= 0; i--) path.lineTo(xs[right[i]], ys[right[i]]);
  path.closePath();
}

/** Flat typed arrays so each frame projects without allocating per-point objects. */
function prepare(track: TrackDef) {
  const model = buildTrackOutline(track);
  const { strokes: src, ribbons } = model;
  let n = 0,
    reach = 1,
    yMin = Infinity,
    yMax = -Infinity;
  for (const s of src) {
    n += s.points.length;
    for (const p of s.points) reach = Math.max(reach, Math.hypot(p.x, p.z));
  }
  for (const r of ribbons)
    for (const k of [r.left, r.right])
      for (const p of src[k].points) {
        yMin = Math.min(yMin, p.y);
        yMax = Math.max(yMax, p.y);
      }
  const relief = ribbons.length ? yMax - yMin : 0;
  const exaggeration = relief >= 1 ? Math.max(1, Math.min(MAX_EXAGGERATION, (RELIEF * reach) / relief)) : 1;
  const tinted = relief >= MIN_RELIEF_FOR_TINT;

  const pos = new Float32Array(n * 3);
  const strokes: { kind: Kind; from: number; to: number; span?: [number, number] }[] = [];
  let centre = { from: 0, to: 0 };
  const strokeFrom: number[] = [];
  const ry: [number, number][] = [];
  let i = 0,
    radius = 1,
    lowest = Infinity;
  for (const s of src) {
    const from = i;
    for (const p of s.points) {
      const y = p.y * exaggeration;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = p.z;
      const r = Math.hypot(p.x, p.z);
      radius = Math.max(radius, Math.hypot(r, y));
      lowest = Math.min(lowest, y);
      ry.push([r, y]);
      i++;
    }
    if (s.kind === 'centre') {
      centre = { from, to: i };
      strokeFrom.push(from);
      continue;
    }
    strokeFrom.push(from);
    strokes.push({ kind: s.kind === 'edge' && s.alt ? 'alt' : s.kind, from, to: i, span: s.span });
  }
  const floorY = lowest - FLOOR_GAP * reach;
  ry.push([reach, floorY]); // the floor ring is part of what must fit

  // Road surface as strip polygons (left edge forward, right edge back), split into runs of
  // equal height tier, plus a coarser whole-road strip for the floor shadow, and pillars
  // under the raised stretches. One polygon per run is far cheaper to rasterize than a quad per
  // sample, because there are no shared internal edges.
  const tierRuns: Strip[][] = Array.from({ length: TIERS }, () => []);
  const shadowStrips: Strip[] = [],
    pillars: number[] = [];
  const rawY = (index: number) => pos[index * 3 + 1] / exaggeration;
  for (const ribbon of ribbons) {
    const L = strokeFrom[ribbon.left],
      R = strokeFrom[ribbon.right];
    const count = src[ribbon.left].points.length;
    const sampled = (stride: number) => {
      const at: number[] = [];
      for (let k = 0; k < count; k += stride) at.push(k);
      if (at[at.length - 1] !== count - 1) at.push(count - 1);
      return at;
    };
    const strip = (ids: number[]): Strip => ({
      left: Uint32Array.from(ids, (k) => L + k),
      right: Uint32Array.from(ids, (k) => R + k),
    });
    shadowStrips.push(strip(sampled(SHADOW_STRIDE)));
    const at = sampled(FILL_STRIDE),
      m = at.length;
    const tierOf = (j: number) => {
      // tier of the segment between samples at[j-1] and at[j]
      if (!tinted) return 0;
      const y = (rawY(L + at[j - 1]) + rawY(L + at[j]) + rawY(R + at[j - 1]) + rawY(R + at[j])) / 4;
      return Math.max(0, Math.min(TIERS - 1, Math.floor(((y - yMin) / relief) * TIERS)));
    };
    let runStart = 1,
      runTier = tierOf(1);
    for (let j = 2; j <= m; j++) {
      const tier = j < m ? tierOf(j) : -1; // -1 flushes the final run
      if (tier === runTier) continue;
      tierRuns[runTier].push(strip(at.slice(runStart - 1, j)));
      runStart = j;
      runTier = tier;
    }
    if (!tinted) continue;
    // Space pillars by distance along the road (not by sample count: alternate routes are
    // sampled more densely and would bunch into a comb).
    const spacing = PILLAR_SPACING * reach;
    let since = spacing;
    for (let k = 0; k < count; k++) {
      if (k > 0)
        since += Math.hypot(pos[(L + k) * 3] - pos[(L + k - 1) * 3], pos[(L + k) * 3 + 2] - pos[(L + k - 1) * 3 + 2]);
      const y = (rawY(L + k) + rawY(R + k)) / 2;
      if (y - yMin > 0.3 * relief && since >= spacing) {
        pillars.push(L + k, R + k);
        since = 0;
      }
    }
  }
  return {
    n,
    pos,
    strokes,
    centre,
    reach,
    radius,
    floorY,
    hull: hull2d(ry),
    tierRuns,
    shadowStrips,
    pillars: Uint32Array.from(pillars),
    px: new Float32Array(n),
    py: new Float32Array(n),
    pf: new Float32Array(n),
    pd: new Float32Array(n),
  };
}
type Prepared = ReturnType<typeof prepare>;

/** Canvas projection of real 3D road edges; no extra WebGL context or track assets. */
export function createTrackOutline(canvas: HTMLCanvasElement, toggle: HTMLButtonElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Track outline canvas unavailable');
  const context = ctx;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduced.matches,
    visible = false,
    onscreen = true,
    prep: Prepared | null = null;
  let selected: TrackDef | null = null,
    tint: string | null = null,
    since = 0,
    clock = 0,
    yaw = -0.5,
    pitchOverride: number | null = null;
  let drag: number | null = null,
    lastX = 0,
    lastY = 0,
    dirty = true,
    acc = 0;
  const currentPitch = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    return pitchOverride ?? autoPitch(w && h ? w / h : 1.5);
  };
  const clampPitch = (v: number) => Math.max(PITCH_MIN, Math.min(PITCH_MAX, v));
  function syncButton() {
    toggle.textContent = paused ? '▶ ROTATE' : 'Ⅱ PAUSE';
    toggle.setAttribute('aria-label', paused ? 'Rotate track preview' : 'Pause track rotation');
    toggle.setAttribute('aria-pressed', String(!paused));
  }
  toggle.onclick = () => {
    paused = !paused;
    syncButton();
    dirty = true;
  };
  reduced.addEventListener('change', () => {
    paused = reduced.matches;
    syncButton();
    dirty = true;
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (!visible || !prep || e.button !== 0) return;
    drag = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag) return;
    yaw += (e.clientX - lastX) * 0.008;
    pitchOverride = clampPitch(currentPitch() + (e.clientY - lastY) * 0.006);
    lastX = e.clientX;
    lastY = e.clientY;
    dirty = true;
  });
  const endDrag = () => {
    drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    paused = true;
    syncButton();
    if (e.key === 'ArrowLeft') yaw -= 0.15;
    if (e.key === 'ArrowRight') yaw += 0.15;
    if (e.key === 'ArrowUp') pitchOverride = clampPitch(currentPitch() + 0.1);
    if (e.key === 'ArrowDown') pitchOverride = clampPitch(currentPitch() - 0.1);
    dirty = true;
  });
  new ResizeObserver(() => {
    dirty = true;
  }).observe(canvas);
  // Skip all drawing while the card is scrolled or laid out out of view.
  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver((entries) => {
      onscreen = entries[entries.length - 1].isIntersecting;
      if (onscreen) dirty = true;
    }).observe(canvas);
  }
  syncButton();
  return {
    setTrack(track: TrackDef | null, name: string, art = '') {
      if (track !== selected) {
        selected = track;
        prep = track ? prepare(track) : null;
        yaw = -0.5;
        pitchOverride = null;
        dirty = true;
        since = reduced.matches ? DRAW_ON : 0;
        tint = tintFrom(art);
      }
      canvas.hidden = !track;
      toggle.hidden = !track;
      canvas.setAttribute('aria-label', name + ' — 3D cyan road outline. Drag or use arrow keys to turn and tilt.');
    },
    setVisible(value: boolean) {
      visible = value;
      dirty = true;
      if (!value) drag = null;
    },
    render(dt: number) {
      if (!visible || !onscreen || !prep || document.hidden) return;
      const rotating = !paused && drag === null;
      // The moving light keeps running while rotation is paused; reduced motion stops both.
      const animating = rotating || !reduced.matches || since < DRAW_ON;
      if (animating) {
        const step = Math.min(dt, 0.1);
        acc += step;
        if (acc >= REDRAW || since < DRAW_ON) {
          if (rotating) yaw = (yaw + acc * SPIN) % TAU;
          clock += acc;
          since += acc;
          acc = 0;
          dirty = true;
        }
      } else acc = 0;
      if (!dirty) return;
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (!width || !height) return;
      dirty = false;
      const ratio = Math.min(devicePixelRatio || 1, DPR_CAP);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);

      const pitch = currentPitch();
      const cy = Math.cos(yaw),
        sy = Math.sin(yaw),
        cp = Math.cos(pitch),
        sp = Math.sin(pitch);
      const { n, pos, px, py, pf, pd, strokes, centre, radius, reach, floorY, tierRuns, shadowStrips, pillars } = prep;
      // Tight, rotation-safe fit. For any yaw a point sits within its horizontal radius r of the
      // centre, so the vertical extent over a full turn is the support function of the (r,y)
      // hull (which includes the floor ring). Top and bottom are measured separately.
      let top = 1,
        bottom = 1;
      for (const [r, y] of prep.hull) {
        top = Math.max(top, r * sp + y * cp);
        bottom = Math.max(bottom, r * sp - y * cp);
      }
      const availH = height - PAD_TOP - PAD_BOTTOM;
      const scale = Math.min((width - PAD_X * 2) / (reach * 2), availH / (top + bottom)) * FILL;
      const ox = width / 2,
        oy = PAD_TOP + availH / 2 + ((top - bottom) / 2) * scale;

      const lift = cp * scale;
      for (let i = 0; i < n; i++) {
        const x = pos[i * 3],
          y = pos[i * 3 + 1],
          z = pos[i * 3 + 2];
        const depth = z * cy - x * sy;
        px[i] = ox + (x * cy + z * sy) * scale;
        py[i] = oy + (depth * sp - y * cp) * scale;
        pf[i] = py[i] + (y - floorY) * lift; // the same point dropped straight down onto the floor
        pd[i] = depth * cp + y * sp;
      }

      // Floor: a faintly lit turntable disc, rings, and spokes that turn with the track.
      const fx = ox,
        fy = oy - floorY * lift,
        rx = reach * scale,
        ryy = rx * sp;
      context.save();
      context.translate(fx, fy);
      context.scale(1, sp);
      const glow = context.createRadialGradient(0, 0, 0, 0, 0, rx);
      // Per-track tint on the floor only; the lines stay cyan.
      glow.addColorStop(0, tint ? `rgba(${tint},.30)` : 'rgba(40,170,225,.20)');
      glow.addColorStop(0.65, tint ? `rgba(${tint},.10)` : 'rgba(20,110,170,.08)');
      glow.addColorStop(1, 'rgba(10,80,130,0)');
      context.fillStyle = glow;
      context.beginPath();
      context.arc(0, 0, rx, 0, TAU);
      context.fill();
      context.restore();
      context.lineWidth = 1;
      context.strokeStyle = '#43c4ff';
      for (let ring = 1; ring <= RINGS; ring++) {
        context.globalAlpha = 0.08 + 0.05 * ring;
        context.beginPath();
        context.ellipse(fx, fy, (rx * ring) / RINGS, (ryy * ring) / RINGS, 0, 0, TAU);
        context.stroke();
      }
      const spokes = new Path2D();
      for (let s = 0; s < SPOKES; s++) {
        const a = (s * TAU) / SPOKES - yaw;
        spokes.moveTo(fx, fy);
        spokes.lineTo(fx + Math.cos(a) * rx, fy + Math.sin(a) * ryy);
      }
      context.globalAlpha = 0.1;
      context.stroke(spokes);
      context.globalAlpha = 1;

      // Draw-on: road edges trace from the start gate; everything else fades in behind them.
      const trace = Math.min(1, since / DRAW_ON),
        fade = trace * trace;
      context.globalAlpha = fade;
      // Shadow of the road on the floor, then pillars from the raised stretches down to it.
      const shadow = new Path2D();
      for (const strip of shadowStrips) addStrip(shadow, strip, px, pf);
      context.fillStyle = 'rgba(1,8,20,.5)';
      context.fill(shadow);
      if (pillars.length) {
        const posts = new Path2D();
        for (let p = 0; p < pillars.length; p += 2) {
          const l = pillars[p],
            r = pillars[p + 1];
          const x = (px[l] + px[r]) / 2;
          posts.moveTo(x, (py[l] + py[r]) / 2);
          posts.lineTo(x, (pf[l] + pf[r]) / 2);
        }
        context.strokeStyle = 'rgba(110,215,255,.35)';
        context.stroke(posts);
      }

      // Road surface, brighter the higher it is.
      tierRuns.forEach((runs, tier) => {
        if (!runs.length) return;
        const surface = new Path2D();
        for (const strip of runs) addStrip(surface, strip, px, py);
        context.fillStyle = TIER_FILL[tier];
        context.fill(surface);
      });
      context.globalAlpha = 1;

      context.lineJoin = 'round';
      // Batch segments into a few depth bands per kind (far dim, near bright), so the strokes
      // are ~15 calls instead of thousands. Drawn straight into the context path (two passes:
      // a wide faint glow, then the crisp line) instead of building Path2D objects per frame.
      const bandOf = (i: number) => {
        const near = 0.5 + (pd[i - 1] + pd[i]) / (4 * radius);
        return Math.max(0, Math.min(BANDS - 1, Math.floor(near * BANDS)));
      };
      KINDS.forEach((kind, k) => {
        const { core, color, glow: halo, dash, cap } = STYLE[kind];
        const alpha = (band: number) =>
          kind === 'rib' ? 0.16 + band * 0.024 : kind === 'alt' ? 0.35 + band * 0.08 : 0.5 + band * 0.1;
        context.strokeStyle = color;
        context.setLineDash(dash ?? []);
        context.lineCap = cap ?? 'round';
        for (const glowPass of halo ? [true, false] : [false]) {
          for (let band = 0; band < BANDS; band++) {
            context.beginPath();
            let used = false;
            for (const s of strokes) {
              if (KINDS.indexOf(s.kind) !== k) continue;
              let to = s.to;
              if (trace < 1) {
                if (!s.span) continue; // only road edges are drawn while tracing
                const [a, b] = s.span,
                  f = Math.max(0, Math.min(1, (trace - a) / (b - a || 1)));
                to = s.from + Math.round(f * (s.to - s.from));
              }
              for (let i = s.from + 1; i < to; i++) {
                if (bandOf(i) !== band) continue;
                context.moveTo(px[i - 1], py[i - 1]);
                context.lineTo(px[i], py[i]);
                used = true;
              }
            }
            if (!used) continue;
            if (glowPass) {
              context.globalAlpha = alpha(band) * 0.2;
              context.lineWidth = core * 3.4;
            } else {
              context.globalAlpha = alpha(band);
              context.lineWidth = core;
            }
            context.stroke();
          }
        }
      });
      context.setLineDash([]);
      context.lineCap = 'round';

      // Moving light: a short streak running round the main road in racing direction.
      const cn = centre.to - centre.from - 1;
      if (cn > 1 && !reduced.matches && trace >= 1) {
        const head = (clock / STREAK_LAP) % 1,
          tail = Math.max(2, Math.round(STREAK_LEN * cn));
        const h = Math.floor(head * cn);
        for (let seg = 0; seg < STREAK_SEGS; seg++) {
          const path = new Path2D(),
            a = Math.floor((tail * seg) / STREAK_SEGS),
            b = Math.floor((tail * (seg + 1)) / STREAK_SEGS);
          for (let j = a; j <= b; j++) {
            const idx = centre.from + ((((h - tail + j) % cn) + cn) % cn);
            j === a ? path.moveTo(px[idx], py[idx]) : path.lineTo(px[idx], py[idx]);
          }
          const t = (seg + 1) / STREAK_SEGS;
          context.strokeStyle = '#ffffff';
          context.globalAlpha = 0.18 * t;
          context.lineWidth = 7;
          context.stroke(path);
          context.globalAlpha = 0.9 * t;
          context.lineWidth = 2;
          context.stroke(path);
        }
      }
      context.globalAlpha = 1;
    },
  };
}
