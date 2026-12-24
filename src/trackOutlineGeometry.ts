import type { TrackDef } from '../shared/sim/track';

export type OutlinePoint = { x: number; y: number; z: number };
export type OutlineKind = 'edge' | 'rib' | 'start' | 'pad' | 'ramp' | 'checker' | 'centre';
/** `span` is the lap-progress range a road edge covers (draw-on trace); `alt` marks an alternate route. */
export type OutlineStroke = { points: OutlinePoint[]; kind: OutlineKind; span?: [number, number]; alt?: boolean };
/** Indices into `strokes` of a road's left and right edge; both have one point per sample. */
export type OutlineRibbon = { left: number; right: number };

/** A small road-only diorama, sampled from the same geometry as the race. */
export function buildTrackOutline(track: TrackDef) {
  const strokes: OutlineStroke[] = [];
  /** Each road (main track or alternate route) as the indices of its left/right edge strokes. */
  const ribbons: OutlineRibbon[] = [];
  const stroke = (points: OutlinePoint[], kind: OutlineKind = 'edge', extra: Partial<OutlineStroke> = {}) =>
    strokes.push({ points, kind, ...extra });
  const road = (geometry: Pick<TrackDef, 'sample' | 'halfWidthAt'>, start: number, end: number, alt = false) => {
    const count = Math.max(32, Math.ceil((track.length * (end - start)) / 4));
    const left: OutlinePoint[] = [],
      right: OutlinePoint[] = [];
    for (let i = 0; i <= count; i++) {
      const p = start + ((end - start) * i) / count,
        w = geometry.halfWidthAt(p);
      left.push({ ...geometry.sample(p, -w) });
      right.push({ ...geometry.sample(p, w) });
    }
    ribbons.push({ left: strokes.length, right: strokes.length + 1 });
    const extra = { span: [start, end] as [number, number], ...(alt ? { alt } : {}) };
    stroke(left, 'edge', extra);
    stroke(right, 'edge', extra);
    // A shallow lower contour gives flat roads a readable miniature thickness.
    for (const edge of [left, right])
      stroke(
        edge.map((p) => ({ ...p, y: p.y - 2 })),
        'rib',
      );
    for (let i = 0; i <= count; i += Math.max(1, Math.round(count / 36))) {
      stroke([left[i], right[i]], 'rib');
      for (const edge of [left, right]) stroke([edge[i], { ...edge[i], y: edge[i].y - 2 }], 'rib');
    }
  };
  road(track, 0, 1);
  for (const route of track.routes ?? []) road(route, route.start, route.end, true);
  for (const ramp of track.ramps) {
    const dx = ramp.endX - ramp.startX,
      dz = ramp.endZ - ramp.startZ,
      length = Math.hypot(dx, dz);
    if (!length) continue;
    const geometry = (track.routes ?? []).find((r) => r.id === (ramp.route ?? 0)) ?? track;
    const point = (x: number, z: number, lift: number, side: number) => {
      const p = geometry.nearest(x, z).progress;
      return {
        x: x + (((dz / length) * ramp.width) / 2) * side,
        z: z - (((dx / length) * ramp.width) / 2) * side,
        y: geometry.surfaceHeightAt(x, z, p) + lift,
      };
    };
    const a = point(ramp.startX, ramp.startZ, 0, -1),
      b = point(ramp.startX, ramp.startZ, 0, 1);
    const c = point(ramp.endX, ramp.endZ, ramp.rise, 1),
      d = point(ramp.endX, ramp.endZ, ramp.rise, -1);
    stroke([a, b, c, d, a], 'ramp');
  }
  // Boost pads: a dash along the middle of each strip, slightly above the road.
  for (const pad of track.boostPads) {
    const geometry = (track.routes ?? []).find((r) => r.id === (pad.route ?? 0)) ?? track;
    const end = pad.end < pad.start ? pad.end + 1 : pad.end,
      lateral = (pad.lateralMin + pad.lateralMax) / 2;
    const steps = Math.max(2, Math.ceil((track.length * (end - pad.start)) / 4));
    const pts: OutlinePoint[] = [];
    for (let i = 0; i <= steps; i++) {
      const q = geometry.sample((pad.start + ((end - pad.start) * i) / steps) % 1, lateral);
      pts.push({ x: q.x, y: q.y + 0.5, z: q.z });
    }
    stroke(pts, 'pad');
  }
  // Main-road centreline in racing direction, for the moving light and the draw-on trace.
  const centre: OutlinePoint[] = [];
  const cCount = Math.max(64, Math.ceil(track.length / 8));
  for (let i = 0; i <= cCount; i++) {
    const q = track.sample(i / cCount, 0);
    centre.push({ x: q.x, y: q.y + 0.3, z: q.z });
  }
  stroke(centre, 'centre');
  const w = track.halfWidthAt(0),
    a = { ...track.sample(0, -w) },
    b = { ...track.sample(0, w) };
  stroke([a, { ...a, y: a.y + 8 }, { ...b, y: b.y + 8 }, b], 'start');
  stroke([a, b], 'start');
  // Checkered start/finish: two offset rows of alternating squares across the road.
  const SQUARES = 8,
    f = track.sample(0.0015, 0),
    f0 = track.sample(0, 0);
  const fl = Math.hypot(f.x - f0.x, f.z - f0.z) || 1,
    fx = ((f.x - f0.x) / fl) * 2.5,
    fz = ((f.z - f0.z) / fl) * 2.5;
  for (let row = 0; row < 2; row++)
    for (let k = row; k < SQUARES; k += 2) {
      const t0 = k / SQUARES,
        t1 = (k + 1) / SQUARES,
        o = row ? 1 : -1;
      const lerp = (t: number) => ({
        x: a.x + (b.x - a.x) * t + fx * o * 0.5,
        y: a.y + 0.4,
        z: a.z + (b.z - a.z) * t + fz * o * 0.5,
      });
      stroke([lerp(t0), lerp(t1)], 'checker');
    }
  const points = strokes.flatMap((s) => s.points);
  const min = { x: Infinity, y: Infinity, z: Infinity },
    max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of points)
    for (const axis of ['x', 'y', 'z'] as const) {
      min[axis] = Math.min(min[axis], p[axis]);
      max[axis] = Math.max(max[axis], p[axis]);
    }
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  let radius = 0;
  // Copy before centering: rib endpoints intentionally share sampled vertices.
  const centered = strokes.map((s) => ({
    ...s,
    points: s.points.map((p) => {
      const q = { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z };
      radius = Math.max(radius, Math.hypot(q.x, q.y, q.z));
      return q;
    }),
  }));
  return { strokes: centered, ribbons, radius: Math.max(1, radius) };
}
