import assert from 'node:assert/strict';
import { buildTrackOutline } from '../src/trackOutlineGeometry.ts';
import { CORAL_CITY_TRACK } from '../shared/sim/tracks/coralCity.ts';
import { DOWNPOUR_TRACK } from '../shared/sim/tracks/downpourDrift.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';

for (const track of [CORAL_CITY_TRACK, DOWNPOUR_TRACK, FIFTYFUN_TRACK, SNOFI_TRACK]) {
  const before = track.sample(0, 0);
  const model = buildTrackOutline(track);
  const points = model.strokes.flatMap((s) => s.points);
  assert.ok(points.length < 12000, 'preview must remain lightweight');
  assert.ok(points.every((p) => Object.values(p).every(Number.isFinite)));
  assert.ok(points.every((p) => Math.hypot(p.x, p.y, p.z) <= model.radius + 1e-6));
  const [left, right] = model.strokes;
  assert.ok(
    Math.hypot(left.points[0].x - left.points.at(-1).x, left.points[0].z - left.points.at(-1).z) < 0.01,
    'main road closes',
  );
  const width = track.halfWidthAt(0) * 2;
  assert.ok(
    Math.abs(Math.hypot(left.points[0].x - right.points[0].x, left.points[0].z - right.points[0].z) - width) < 0.01,
    'authored road width',
  );
  // Translation is the only geometry transform: preserve all sampled elevations.
  const yOffset = left.points[0].y - track.sample(0, -width / 2).y;
  for (let i = 0; i < left.points.length; i++) {
    const p = i / (left.points.length - 1);
    assert.ok(Math.abs(left.points[i].y - track.sample(p, -track.halfWidthAt(p)).y - yOffset) < 1e-6);
  }
  for (const route of track.routes ?? []) {
    const start = route.sample(route.start, -route.halfWidthAt(route.start));
    const end = route.sample(route.end, -route.halfWidthAt(route.end));
    assert.ok(
      model.strokes.some(
        (s) =>
          s.points.length > 2 &&
          Math.abs(s.points.at(-1).y - s.points[0].y - (end.y - start.y)) < 1e-6 &&
          Math.abs(s.points.at(-1).x - s.points[0].x - (end.x - start.x)) < 1e-6,
      ),
      'alternate route retained',
    );
  }
  // Road ribbons: one per road (main track + each alternate route), each naming a matching pair
  // of edge strokes sampled in lockstep so the renderer can fill between them.
  assert.equal(model.ribbons.length, 1 + (track.routes?.length ?? 0), 'one ribbon per road');
  assert.deepEqual(model.ribbons[0], { left: 0, right: 1 }, 'main road ribbon uses the first two strokes');
  for (const ribbon of model.ribbons) {
    const l = model.strokes[ribbon.left],
      r = model.strokes[ribbon.right];
    assert.ok(l && r && l.kind === 'edge' && r.kind === 'edge', 'ribbon edges are edge strokes');
    assert.equal(l.points.length, r.points.length, 'ribbon edges share sample count');
    assert.ok(l.points.length >= 3, 'ribbon has area');
  }
  // Phase 3 features: one gold dash per boost pad, one gold outline per ramp, a checkered
  // start line, a closed centreline, and alternate routes flagged for the dashed style.
  const kinds = (k) => model.strokes.filter((s) => s.kind === k);
  assert.equal(kinds('pad').length, track.boostPads.length, 'one dash per boost pad');
  assert.ok(
    kinds('pad').every((s) => s.points.length >= 3),
    'pad dash follows the road',
  );
  assert.equal(
    kinds('ramp').length,
    track.ramps.filter((r) => Math.hypot(r.endX - r.startX, r.endZ - r.startZ) > 0).length,
    'one outline per ramp',
  );
  assert.equal(kinds('checker').length, 8, 'checkered start line');
  const [centre] = kinds('centre');
  assert.ok(
    centre &&
      Math.hypot(centre.points[0].x - centre.points.at(-1).x, centre.points[0].z - centre.points.at(-1).z) < 0.01,
    'centreline closes',
  );
  assert.equal(
    model.strokes.filter((s) => s.kind === 'edge' && s.alt).length,
    2 * (track.routes?.length ?? 0),
    'alternate routes flagged',
  );
  assert.ok(
    model.strokes.filter((s) => s.kind === 'edge').every((s) => s.span && s.span[0] < s.span[1]),
    'edges carry a progress span',
  );
  assert.deepEqual(track.sample(0, 0), before, 'preview does not mutate race geometry');
  assert.deepEqual(buildTrackOutline(track), model, 'repeatable switching');
  console.log('PASS', track.id, points.length, 'points; widths, elevations, routes and closure');
}
