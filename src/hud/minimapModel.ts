// per race from the same road geometry the race drives on, so it can be tested without a page.
//   - Looked at from above with the top fixed (it does not turn with the kart): easier to read at a glance, and
//     only the kart markers move from frame to frame.
//   - Each track is laid square to the world, as it was built, unless turning it lets it fill the panel clearly
//     better; then wide rather than tall (a wide panel in a corner covers less of the road), with the start line
//     in the lower half.
//   - Where the road passes over itself (a corkscrew, a deck over the road below), the higher stretch is drawn
//     again on top as a bridge, so the crossing reads the right way round.
import type { TrackDef } from '../../shared/sim/track';

export type MapPoint = { x: number; y: number };
/** One road (the main road, or an alternate route) as an SVG path, in map units. */
export type MapRoad = { d: string; alt: boolean };
export type TrackMap = {
  /** The map's size in map units: the longer side is MAP_SIZE, and w >= h. */
  w: number;
  h: number;
  roads: MapRoad[];
  /** The stretches that pass over another bit of road, drawn again on top. */
  bridges: MapRoad[];
  /** Across the road at the start line. */
  start: [MapPoint, MapPoint];
  /** The usual road width, in map units (the page keeps it a few pixels wide however small the map is). */
  roadWidth: number;
  /** The turn applied to the world, in radians. */
  angle: number;
  /** Where a world position (x, z) is on the map. */
  project(x: number, z: number): MapPoint;
  /** Which way a kart facing `yaw` points on the map, in degrees clockwise from pointing down. */
  heading(yaw: number): number;
};
type MapTrack = Pick<TrackDef, 'length' | 'sample' | 'halfWidthAt' | 'routes'>;
type Sample = { x: number; y: number; z: number; w: number };

export const MAP_SIZE = 100;
/** Angles tried for the best fit (half a turn is enough: the other half is the same box). */
const FIT_STEPS = 36;
/** A road sample every this many metres. */
const SAMPLE_METRES = 4;
/** Stretches this many samples long are tested for passing over something. */
const CHUNK = 6;
/** A turned map must come out at least this much bigger than one square to the world to be worth turning. */
const TURN_GAIN = 1.12;
/** Higher than the road below by this much (metres) counts as passing over it. */
const BRIDGE_RISE = 2.5;

function samples(geometry: Pick<TrackDef, 'sample' | 'halfWidthAt'>, start: number, end: number, length: number) {
  const span = end - start,
    count = Math.max(24, Math.ceil((length * span) / SAMPLE_METRES)),
    out: Sample[] = [];
  for (let i = 0; i <= count; i++) {
    const p = (start + (span * i) / count) % 1,
      q = geometry.sample(p, 0);
    out.push({ x: q.x, y: q.y, z: q.z, w: geometry.halfWidthAt(p) });
  }
  return out;
}
const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

export function buildTrackMap(track: MapTrack): TrackMap {
  const main = samples(track, 0, 1, track.length);
  const routes = (track.routes ?? []).map((r) =>
    samples(r, r.start, r.end < r.start ? r.end + 1 : r.end, track.length),
  );
  const all = [main, ...routes];
  const flat = all.flat();
  // The bounding box (with the road's width on) at a turn: the smaller its longer side, the bigger the map.
  const box = (a: number) => {
    const c = Math.cos(a),
      s = Math.sin(a);
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const p of flat) {
      const x = p.x * c - p.z * s,
        y = p.x * s + p.z * c;
      x0 = Math.min(x0, x - p.w);
      x1 = Math.max(x1, x + p.w);
      y0 = Math.min(y0, y - p.w);
      y1 = Math.max(y1, y + p.w);
    }
    return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
  };
  const square = Math.min(Math.max(box(0).w, box(0).h), Math.max(box(Math.PI / 2).w, box(Math.PI / 2).h));
  let angle = 0,
    best = square / TURN_GAIN;
  for (let i = 0; i < FIT_STEPS; i++) {
    const a = (i / FIT_STEPS) * Math.PI,
      b = box(a),
      size = Math.max(b.w, b.h);
    if (size < best - 1e-6) {
      best = size;
      angle = a;
    }
  }
  // Wide, not tall.
  let b = box(angle);
  if (b.h > b.w) {
    angle += Math.PI / 2;
    b = box(angle);
  }
  // Start line in the lower half (the half turn round keeps the same box).
  {
    const c = Math.cos(angle),
      s = Math.sin(angle),
      y = main[0].x * s + main[0].z * c;
    if (y < (b.y0 + b.y1) / 2) {
      angle += Math.PI;
      b = box(angle);
    }
  }
  const scale = MAP_SIZE / Math.max(b.w, b.h, 1e-6),
    c = Math.cos(angle),
    s = Math.sin(angle);
  const project = (x: number, z: number): MapPoint => ({
    x: (x * c - z * s - b.x0) * scale,
    y: (x * s + z * c - b.y0) * scale,
  });
  const n = (v: number) => (Math.round(v * 10) / 10).toString();
  const pathOf = (list: Sample[]) =>
    list
      .map((p, i) => {
        const q = project(p.x, p.z);
        return (i ? 'L' : 'M') + n(q.x) + ' ' + n(q.y);
      })
      .join('');
  const roads: MapRoad[] = all.map((list, i) => ({ d: pathOf(list), alt: i > 0 }));
  // Bridges: a stretch with any sample over another stretch of road (not its own neighbours) and clearly higher.
  const bridges: MapRoad[] = [];
  all.forEach((list, r) => {
    const closed = r === 0,
      count = list.length;
    const over = (i: number) => {
      const p = list[i];
      return all.some((other, o) =>
        other.some((q, j) => {
          if (o === r) {
            const along = closed ? Math.min(Math.abs(i - j), count - Math.abs(i - j)) : Math.abs(i - j);
            if (along < CHUNK * 3) return false;
          }
          if (p.y - q.y < BRIDGE_RISE) return false;
          const reach = (p.w + q.w) * 0.9;
          return (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < reach * reach;
        }),
      );
    };
    let run: Sample[] = [];
    const flush = () => {
      if (run.length > 1) bridges.push({ d: pathOf(run), alt: r > 0 });
      run = [];
    };
    for (let i0 = 0; i0 < count - 1; i0 += CHUNK) {
      const i1 = Math.min(count - 1, i0 + CHUNK);
      let up = false;
      for (let i = i0; i <= i1 && !up; i++) up = over(i);
      if (up) {
        // Consecutive stretches join into one bridge (the shared sample is not repeated).
        for (let i = run.length ? i0 + 1 : i0; i <= i1; i++) run.push(list[i]);
      } else flush();
    }
    flush();
  });
  const w0 = track.halfWidthAt(0),
    a = track.sample(0, -w0),
    z = track.sample(0, w0);
  return {
    w: b.w * scale,
    h: b.h * scale,
    roads,
    bridges,
    start: [project(a.x, a.z), project(z.x, z.z)],
    roadWidth: 2 * median(main.map((p) => p.w)) * scale,
    angle,
    project,
    // A kart facing yaw moves along (sin yaw, cos yaw) in (x, z); on the map that is (sin(yaw - angle),
    // cos(yaw - angle)), which is "down" turned clockwise by angle - yaw.
    heading: (yaw: number) => (((angle - yaw) * 180) / Math.PI) % 360,
  };
}
