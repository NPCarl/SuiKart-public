// Placement rules for rows of item pickups, checked against a track's real data:
//    a third row, for more supply);
//  - on a straight of at least 60 m;
//  - at least 80 m clear before the next hazard, obstacle, bad surface, jump, fork or pinch;
//  - never on (or beside) a narrow optional route.
// Used by scripts/test-items.mjs. Run it directly to list the spots that qualify on every track:
//   node --experimental-strip-types scripts/item-row-rules.mjs
import { progressDelta, wrap01, angleDelta } from '../shared/sim/vec.ts';

export const ROW_RULES = {
  rows: 3,
  /** Rows are spread out: neighbouring rows (round the lap) are at least this much lap progress apart. */
  minSpacing: 0.15,
  straightM: 60,
  /** Largest heading change (radians) across the straight. */
  straightBend: 0.1,
  clearAheadM: 80,
  /** A hazard this close behind the row still counts (its body overlaps the pickups). */
  clearBehindM: 10,
  /** The road may not narrow by more than this within the clear distance. */
  pinchM: 0.5,
};
/**
 * Rules relaxed for one row, each with its reason. Coral City curves all the way through its first half
 * (no 60 m straight between the start and 47% of the lap), so its first row may stand on a gentle bend.
 */
export const ROW_EXCEPTIONS = {
  'coral-city-circuit': { 0: { straightBend: 0.22 } },
};

/** Progress spans [from,to] (lap progress, to>=from, may exceed 1) that rows must keep clear of, with a reason. */
function blockers(track) {
  const out = [],
    len = track.length;
  const add = (from, to, why) => out.push({ from: wrap01(from), span: Math.max(0, to - from), why });
  const onRoad = (x, z, radius, y) => {
    const n = track.nearest(x, z);
    if (n.distance > track.halfWidthAt(n.progress) + radius) return null;
    if (y !== undefined && Math.abs(track.sample(n.progress, 0).y - y) > 3) return null;
    return n.progress;
  };
  for (const o of track.obstacles) {
    if ((o.route ?? 0) !== 0) continue;
    const p = onRoad(o.x, o.z, o.radius);
    if (p !== null) add(p - o.radius / len, p + o.radius / len, 'obstacle');
  }
  for (const h of track.hazards) {
    if ((h.route ?? 0) !== 0) continue;
    // Hazards move: mark every stretch of road one touches over two minutes.
    const seen = new Set();
    for (let tick = 0; tick < 60 * 120; tick += 4) {
      if (h.solidAt && !h.solidAt(tick)) continue;
      const q = h.positionAt(tick);
      const p = onRoad(q.x, q.z, h.radius, q.y);
      if (p !== null) seen.add(Math.round((p * len) / 2));
    }
    for (const cell of seen) add((cell * 2 - h.radius) / len, (cell * 2 + h.radius) / len, 'hazard ' + h.id);
  }
  for (const z of track.surfaceZones ?? []) {
    if ((z.route ?? 0) !== 0) continue;
    const bad = (z.gripFactor ?? 1) < 1 || (z.speedFactor ?? 1) < 1 || z.stickSeconds || z.windowAt || z.cpuAvoid;
    if (!bad) continue;
    if (z.windowAt) {
      for (let tick = 0; tick < 60 * 120; tick += 10) {
        const w = z.windowAt(tick);
        if (w) add(w.start, w.start + wrap01(w.end - w.start), 'zone ' + z.id);
      }
    } else add(z.start, z.start + wrap01(z.end - z.start), 'zone ' + z.id);
  }
  for (const r of track.ramps) {
    if ((r.route ?? 0) !== 0) continue;
    const a = track.nearest(r.startX, r.startZ).progress,
      b = track.nearest(r.endX, r.endZ).progress;
    add(a, a + Math.max(0, progressDelta(b, a)), 'jump');
  }
  for (const r of track.routes ?? []) {
    const from = r.entry ? Math.min(r.entry.approachStart, r.start) : r.start;
    add(from, r.end, 'fork (' + r.name + ')');
  }
  return out;
}

/** Problems with putting a row at `progress` on the main road (empty = fine). */
export function rowProblems(track, progress, blocked = blockers(track), relaxed = {}) {
  const len = track.length,
    R = { ...ROW_RULES, ...relaxed },
    problems = [];
  // Straight: heading stays put across the 60 m around the row.
  const h0 = track.heading(progress);
  let bend = 0;
  for (let d = -R.straightM / 2; d <= R.straightM / 2; d += 2)
    bend = Math.max(bend, Math.abs(angleDelta(track.heading(wrap01(progress + d / len)), h0)));
  if (bend > R.straightBend)
    problems.push(`not on a ${R.straightM} m straight (bends ${((bend * 180) / Math.PI).toFixed(1)} deg)`);
  // Clear ahead.
  for (const b of blocked) {
    const ahead = wrap01(b.from - progress) * len; // metres from the row to where it starts
    const insideBy = wrap01(progress - b.from) * len; // metres the row is past its start
    if (ahead < R.clearAheadM) problems.push(`${b.why} ${ahead.toFixed(0)} m ahead`);
    else if (insideBy <= b.span * len + R.clearBehindM) problems.push(`inside or just past ${b.why}`);
  }
  // Pinch.
  const hw = track.halfWidthAt(progress);
  for (let d = 0; d <= R.clearAheadM; d += 2) {
    const w = track.halfWidthAt(wrap01(progress + d / len));
    if (w < hw - R.pinchM / 2) {
      problems.push(`road narrows ${d} m ahead (${(2 * hw).toFixed(1)} to ${(2 * w).toFixed(1)} m)`);
      break;
    }
  }
  return problems;
}

/** Check a track's authored itemRows. Returns {problems, lines}. */
export function checkItemRows(track) {
  const rows = track.itemRows ?? [],
    R = ROW_RULES,
    problems = [],
    lines = [];
  const main = rows.filter((r) => (r.route ?? 0) === 0);
  if (rows.length !== main.length) problems.push('rows on alternate routes are not expected (keep rows outside forks)');
  if (main.length !== R.rows) problems.push(`expected ${R.rows} rows, found ${main.length}`);
  const blocked = blockers(track);
  main.forEach((row, i) => {
    const next = main[(i + 1) % main.length],
      gap = wrap01(next.progress - row.progress) || 1;
    if (main.length > 1 && gap < R.minSpacing)
      problems.push(
        `row ${i} at ${row.progress.toFixed(3)} is only ${(gap * 100).toFixed(0)}% of a lap before the next row`,
      );
    for (const p of rowProblems(track, row.progress, blocked, ROW_EXCEPTIONS[track.id]?.[i]))
      problems.push(`row ${i} at ${row.progress.toFixed(3)}: ${p}`);
    lines.push(
      `${track.id}: row ${i} at ${row.progress.toFixed(4)} (${(row.progress * track.length).toFixed(0)} m of ${track.length.toFixed(0)} m), road ${(2 * track.halfWidthAt(row.progress)).toFixed(1)} m wide`,
    );
  });
  return { problems, lines };
}

/** Stretches of the lap where a row would pass every rule: [{from,to}] in metres along the lap. */
export function findItemRowSpots(track, stepM = 2) {
  const len = track.length,
    blocked = blockers(track),
    spans = [];
  let open = null;
  for (let s = stepM; s < len; s += stepM) {
    const ok = rowProblems(track, s / len, blocked).length === 0;
    if (ok && open === null) open = s;
    if (!ok && open !== null) {
      spans.push({ from: open, to: s - stepM });
      open = null;
    }
  }
  if (open !== null) spans.push({ from: open, to: len - stepM });
  return spans;
}

if (import.meta.url === new URL(process.argv[1], 'file:').href || process.argv[1]?.endsWith('item-row-rules.mjs')) {
  const { CORAL_CITY_TRACK } = await import('../shared/sim/tracks/coralCity.ts');
  const { DOWNPOUR_TRACK } = await import('../shared/sim/tracks/downpourDrift.ts');
  const { FIFTYFUN_TRACK } = await import('../shared/sim/tracks/areaFiftyFun.ts');
  const { SNOFI_TRACK } = await import('../shared/sim/tracks/snoFiSummit.ts');
  for (const track of [CORAL_CITY_TRACK, DOWNPOUR_TRACK, FIFTYFUN_TRACK, SNOFI_TRACK]) {
    const len = track.length;
    console.log(
      `\n${track.id} (${len.toFixed(0)} m; rows now at ${(track.itemRows ?? []).map((r) => (r.progress * len).toFixed(0) + ' m').join(', ')})`,
    );
    for (const s of findItemRowSpots(track))
      console.log(
        `  ${s.from.toFixed(0)}-${s.to.toFixed(0)} m  (progress ${(s.from / len).toFixed(4)}-${(s.to / len).toFixed(4)}, ${(s.to - s.from).toFixed(0)} m long, road ${(2 * track.halfWidthAt((s.from + s.to) / 2 / len)).toFixed(1)} m)`,
      );
    if (process.argv.includes('--why'))
      for (const t of [1 / 3, 2 / 3]) console.log(`  at ${t.toFixed(3)}: ${rowProblems(track, t).join('; ') || 'ok'}`);
  }
}
