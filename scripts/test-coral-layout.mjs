// Coral City Circuit layout contract (pure data, no three.js).
// Run: node --experimental-strip-types scripts/test-coral-layout.mjs
import assert from 'node:assert/strict';
import { SPEED_SCALE } from '../shared/sim/kartStats.ts';
import * as L from '../src/tracks/coralCity/layout.ts';

const st = L.layoutStats();
const fail = (m) => {
  throw new Error('Coral layout: ' + m);
};

// Length envelope (~1:20 lap at ~25-28 m/s mean)
assert.ok(
  st.length >= 2500 && st.length <= 2900,
  'centreline must be 2.5-2.9 km (calibrated: AI Hard laps ~78 s), got ' + st.length.toFixed(0),
);

// Closure: position, elevation and heading continuous across s = 0 / LENGTH
const a = L.sample(0),
  b = L.sample(L.LENGTH - 1e-6);
assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05, 'centreline must close');
assert.ok(Math.abs(a.y - b.y) < 1e-6, 'elevation must close');
assert.ok(Math.abs(L.elevationAt(0) - L.elevationAt(L.LENGTH)) < 1e-9);
for (let s = 0; s < L.LENGTH; s += 2) {
  const p = L.sample(s),
    q = L.sample(s + 2);
  const step = Math.hypot(q.x - p.x, q.z - p.z);
  if (step > 2.05 || step < 1.9) fail('non-uniform sampling at ' + s);
  let dh = Math.abs(q.heading - p.heading);
  if (dh > Math.PI) dh = 2 * Math.PI - dh;
  if (dh > 0.12) fail('heading discontinuity at ' + s.toFixed(0));
  if (!Number.isFinite(p.y)) fail('bad elevation');
}

// Widths
assert.ok(st.minWidth >= L.MIN_ROAD_WIDTH - 1e-9, 'road never narrower than ' + L.MIN_ROAD_WIDTH + ' m');
assert.ok(st.maxWidth <= L.MAX_ROAD_WIDTH + 1e-9, 'road never wider than ' + L.MAX_ROAD_WIDTH + ' m');
assert.ok(Math.abs(L.widthAt(L.START_S) - 24) < 0.5, 'Pearl Plaza start must be 24 m');

// Grades / vertical curves
assert.ok(st.maxGrade <= 0.08 + 1e-9, 'grade limit 8%, got ' + (st.maxGrade * 100).toFixed(2) + '%');
// At 36 m/s the crest centripetal demand must stay well under 1 g (no launch).
assert.ok(st.maxCrestSpeedRatio < 0.5, 'crest too sharp: ' + st.maxCrestSpeedRatio.toFixed(2) + ' g at 36 m/s');
assert.ok(st.maxY - st.minY >= 10, 'route must have real elevation change');

// Horizontal curvature
assert.ok(
  st.minRadius >= 25,
  'min radius ≈ 25 m, got ' + st.minRadius.toFixed(1) + ' at s=' + st.minRadiusAt.toFixed(0),
);
// The inside edge must also never fold over itself
for (let s = 0; s < L.LENGTH; s += 1) {
  const k = Math.abs(L.curvatureAt(s));
  if (k * (L.halfWidthAt(s) + L.BARRIER_OFFSET) >= 0.6) fail('road edge folds at s=' + s);
}

// Self clearance: no deliberate crossings in this layout, so walls must stay apart.
const clear = st.minSelfSeparation - 2 * (L.MAX_ROAD_WIDTH / 2 + L.BARRIER_OFFSET);
assert.ok(clear >= 9, 'non-adjacent road sections must keep ≥ 9 m between barriers, got ' + clear.toFixed(1));

// Nearest query round-trips
for (let s = 0; s < L.LENGTH; s += 7.3) {
  for (const lat of [-8, 0, 8]) {
    const p = L.pointAt(s, lat);
    const n = L.nearest(p.x, p.z);
    let dS = Math.abs(n.s - L.wrapS(s));
    dS = Math.min(dS, L.LENGTH - dS);
    if (dS > 0.6 || Math.abs(n.lateral - lat) > 0.15) fail('nearest() mismatch at s=' + s.toFixed(1) + ' lat=' + lat);
    if (Math.abs(L.surfaceHeightAt(p.x, p.z) - L.elevationAt(s)) > 0.05) fail('surfaceHeightAt mismatch');
    const h = L.nearest(p.x, p.z, s + 10);
    if (Math.abs(h.lateral - lat) > 0.15) fail('hinted nearest mismatch');
  }
}

// Start grid: 6 karts, on road, ≥ 3.6 m apart (kart radius 1.75), behind line
assert.equal(L.START_GRID.length, 6);
for (const g of L.START_GRID) {
  const n = L.nearest(g.x, g.z);
  assert.ok(Math.abs(n.lateral) + 1.75 <= n.halfWidth - 1, 'grid slot ' + g.slot + ' must be on the road');
  let behind = L.START_S - g.s;
  if (behind < 0) behind += L.LENGTH;
  assert.ok(behind > 4 && behind < 60, 'grid slot ' + g.slot + ' must sit behind the start line');
  for (const h of L.START_GRID) if (h !== g) assert.ok(Math.hypot(g.x - h.x, g.z - h.z) >= 3.6, 'grid slots overlap');
  assert.ok(Math.abs(L.gradeAt(g.s)) < 0.005, 'grid must be level');
}

// Checkpoints: ordered, evenly distributed, first at start line
assert.ok(L.CHECKPOINTS.length >= 8);
assert.ok(Math.abs(L.CHECKPOINTS[0].s - L.START_S) < 1e-6);
for (let i = 1; i < L.CHECKPOINTS.length; i++) {
  let gap = L.CHECKPOINTS[i].s - L.CHECKPOINTS[i - 1].s;
  if (gap < 0) gap += L.LENGTH;
  assert.ok(gap > 100 && gap < 260, 'checkpoint spacing ' + i);
}

// Walls
const walls = L.wallPolylines(4);
assert.equal(walls.length, 2);
for (const w of walls) assert.ok(w.points.length > 400);

// Hazards: always leave a clear lane ≥ 8 m; deterministic.
const KART = 1.75;
function clearLane(s, t) {
  // gather lateral blocked intervals for every hazard body within ±4 m of s
  const hw = L.halfWidthAt(s);
  const blocked = [];
  for (const h of L.HAZARDS) {
    let dS = Math.abs(h.s - s);
    dS = Math.min(dS, L.LENGTH - dS);
    if (dS > 4 + h.radius) continue;
    for (const body of L.hazardBodies(h, t))
      blocked.push([body.lateral - body.radius - KART, body.lateral + body.radius + KART]);
  }
  blocked.sort((x, y) => x[0] - y[0]);
  let cursor = -hw,
    best = 0;
  for (const [lo, hi] of blocked) {
    best = Math.max(best, lo - cursor);
    cursor = Math.max(cursor, hi);
  }
  return Math.max(best, hw - cursor);
}
for (const h of L.HAZARDS) {
  assert.ok(h.s >= 0 && h.s < L.LENGTH);
  for (let t = 0; t < 20; t += 0.25) {
    const bodies = L.hazardBodies(h, t);
    assert.deepEqual(bodies, L.hazardBodies(h, t), 'hazard motion must be deterministic');
    for (const body of bodies) {
      if (Math.abs(body.lateral) > L.halfWidthAt(h.s) + 0.01) fail(h.id + ' leaves the road');
    }
    const lane = clearLane(h.s, t);
    // Clam gates are deliberately tight (one kart only just squeezes between the shells), but a
    // kart must always have SOME way through: between the shells or behind one.
    const need = h.kind === 'clam-gate' ? 2.5 : 5;
    if (lane < need)
      fail(h.id + ' leaves only ' + lane.toFixed(1) + ' m clear (needs a kart-centre lane ≥ ' + need + ' m) at t=' + t);
  }
  if (h.kind === 'clam-gate')
    for (let t = 0; t < 12; t += 0.05) {
      const r = L.clamReach(h, t);
      if (r.gap < h.minGap - 1e-6) fail(h.id + ' gap below guaranteed minimum');
      if (r.gap < 2 * KART + 0.8) fail(h.id + ' closed gap too narrow for one kart to squeeze through');
      if (Math.abs(r.left - r.right) > 1e-6) fail(h.id + ' shells must reach equally far');
      if (L.clamClosure(h, t) >= 1 - 1e-9 && r.left - L.CLAM_DEPTH < 2.5)
        fail(h.id + ' closed shell leaves no room to drive behind it (' + (r.left - L.CLAM_DEPTH).toFixed(1) + ' m)');
      // solid only where the shell is: the road behind a slid-out shell is open
      const hw = L.halfWidthAt(h.s);
      for (const b of L.hazardBodies(h, t)) {
        const reach = b.lateral < 0 ? r.left : r.right,
          inward = hw - Math.abs(b.lateral);
        if (inward < reach - L.CLAM_DEPTH + L.CLAM_BODY_RADIUS - 1e-6 && inward > L.CLAM_BODY_RADIUS * 0.4 + 1e-6)
          fail(h.id + ' blocks the road behind its shell');
      }
    }
}
// No hazard inside the start grid / first 80 m, nor inside the glass tube.
for (const h of L.HAZARDS) {
  let d = h.s - L.START_S;
  if (d < 0) d += L.LENGTH;
  assert.ok(d > 80, h.id + ' too close to the start');
  assert.ok(!L.inGlassTube(h.s), h.id + ' inside tube');
}
// Boosts on road
for (const b of L.BOOST_STRIPS) {
  assert.ok(b.s1 > b.s0 && b.s1 - b.s0 >= 15);
  for (let s = b.s0; s <= b.s1; s += 2)
    assert.ok(Math.max(Math.abs(b.lateralMin), Math.abs(b.lateralMax)) <= L.halfWidthAt(s) - 1, b.id + ' off road');
  assert.ok(L.boostAt((b.s0 + b.s1) / 2, (b.lateralMin + b.lateralMax) / 2) === b);
}

// Required set pieces
const kinds = new Set(L.SECTIONS.map((x) => x.kind));
for (const k of ['plaza', 'plaza-turn', 'boulevard', 'reef-tunnel', 'market', 'causeway', 'glass-tube', 'gardens'])
  assert.ok(kinds.has(k), 'missing section kind ' + k);
// The causeway is genuinely elevated over the abyss.
const mid = (L.CAUSEWAY_RANGE.s0 + L.CAUSEWAY_RANGE.s1) / 2;
assert.ok(L.elevationAt(mid) - L.ABYSS_FLOOR_Y >= 40, 'causeway must cross a deep abyss');

// Lap estimate envelope
assert.ok(
  st.estimatedLapSeconds > 65 / SPEED_SCALE && st.estimatedLapSeconds < 95 / SPEED_SCALE,
  'lap estimate ' + st.estimatedLapSeconds.toFixed(1),
);

const pct = (v) => (v * 100).toFixed(1) + '%';
console.log(
  'Coral City layout PASS:',
  st.length.toFixed(0) + ' m,',
  'width ' + st.minWidth.toFixed(0) + '-' + st.maxWidth.toFixed(0) + ' m,',
  'elev ' + st.minY.toFixed(1) + '..' + st.maxY.toFixed(1) + ' m,',
  'max grade ' + pct(st.maxGrade) + ',',
  'min R ' + st.minRadius.toFixed(1) + ' m,',
  'sep ' + st.minSelfSeparation.toFixed(0) + ' m,',
  'lap est ' + st.estimatedLapSeconds.toFixed(1) + ' s',
);
if (process.argv.includes('--verbose')) {
  for (const s of st.sections)
    console.log(
      '  ',
      s.id.padEnd(18),
      s.kind.padEnd(12),
      pct(s.from).padStart(6),
      '-',
      pct(s.to).padStart(6),
      s.metres.toFixed(0) + ' m',
    );
  console.log('  crest g@36m/s', st.maxCrestSpeedRatio.toFixed(3), 'minR at', st.minRadiusAt.toFixed(0));
}

// Skyline towers must never sit on or beside the road (a blue column once blocked the reef portal).
{
  const { planSkyline, SKYLINE_ROAD_CLEARANCE } = await import('../src/tracks/coralCity/city.ts');
  const spots = planSkyline();
  assert.ok(spots.length >= 60, 'skyline keeps its ring');
  for (const t of spots) {
    const n = L.nearest(t.x, t.z);
    const clear = n.distance - n.halfWidth - L.BARRIER_OFFSET - t.w;
    assert.ok(
      clear >= SKYLINE_ROAD_CLEARANCE - 1e-6,
      'skyline tower at ' + t.x.toFixed(0) + ',' + t.z.toFixed(0) + ' only ' + clear.toFixed(1) + ' m from the road',
    );
  }
  // reef tunnel mouths specifically: nothing within the clearance of either portal
  for (const s of [L.REEF_TUNNEL_RANGE.s0, L.REEF_TUNNEL_RANGE.s1]) {
    const f = L.sample(s);
    for (const t of spots)
      assert.ok(Math.hypot(t.x - f.x, t.z - f.z) - t.w >= SKYLINE_ROAD_CLEARANCE, 'skyline tower near tunnel portal');
  }
  console.log(
    'Coral City skyline clearance PASS:',
    spots.length,
    'towers, >=',
    SKYLINE_ROAD_CLEARANCE,
    'm off the road',
  );
}

// Lanterns are 2x their authored 3.5 m height and still sit clear of the road.
{
  const { planCity, LANTERN_SCALE } = await import('../src/tracks/coralCity/city.ts');
  const { PROP_DIMENSIONS } = await import('../src/tracks/coralCity/props.ts');
  const lanterns = planCity().filter((p) => p.name === 'pearl-lantern');
  assert.ok(lanterns.length > 40, 'lanterns still line the plazas');
  assert.equal(LANTERN_SCALE, 2);
  for (const p of lanterns) {
    assert.equal(p.scale, LANTERN_SCALE);
    const n = L.nearest(p.x, p.z);
    assert.ok(n.distance - n.halfWidth - L.BARRIER_OFFSET >= 1.5, 'lantern too close to the barrier');
  }
  assert.ok(PROP_DIMENSIONS['pearl-lantern'][1] * LANTERN_SCALE >= 7 - 1e-9, 'lantern height must be 7 m');
  console.log(
    'Coral City lanterns PASS:',
    lanterns.length,
    'lanterns at',
    PROP_DIMENSIONS['pearl-lantern'][1] * LANTERN_SCALE + ' m',
  );
}

{
  const { planCity } = await import('../src/tracks/coralCity/city.ts');
  const a = planCity().filter((p) => p.name === 'coral-tower'),
    b = planCity().filter((p) => p.name === 'coral-tower');
  assert.ok(a.length > 100, 'towers present');
  const asset = a.filter((p) => p.model === 'asset').length,
    proc = a.filter((p) => p.model === 'procedural').length;
  assert.equal(asset + proc, a.length, 'every tower is assigned a model');
  assert.ok(Math.abs(asset - proc) <= 1, 'tower mix must be 50/50, got ' + asset + '/' + proc);
  assert.deepEqual(
    a.map((p) => p.model),
    b.map((p) => p.model),
    'tower model assignment is deterministic',
  );
  // spatially mixed: not one model per side or per district
  let flips = 0;
  for (let i = 1; i < a.length; i++) if (a[i].model !== a[i - 1].model) flips++;
  assert.ok(flips > a.length * 0.3, 'models must be interleaved along the route');
  console.log('Coral City tower mix PASS:', asset, 'asset /', proc, 'procedural');
}

// Fewer market stalls; optional shell-cart / pearl-pavilion hooks are planned, on solid ground and off the road.
{
  const { planCity, STALL_STEP } = await import('../src/tracks/coralCity/city.ts');
  const { PROP_NAMES, OPTIONAL_PROP_NAMES, PROP_DIMENSIONS } = await import('../src/tracks/coralCity/props.ts');
  const count = (n) => planCity().filter((p) => p.name === n);
  // 47 -> 21 (STALL_STEP) -> every other one removed for performance: about 11
  assert.ok(
    count('market-stall').length >= 8 && count('market-stall').length <= 14,
    'stalls reduced to every other one, got ' + count('market-stall').length,
  );
  assert.ok(STALL_STEP >= 26);
  assert.ok(count('shell-cart').length >= 4, 'shell carts fill in the market');
  assert.equal(count('pearl-pavilion').length, 2, 'one pavilion in the plaza and one in the gardens');
  for (const n of ['shell-cart', 'pearl-pavilion']) {
    assert.ok(
      PROP_NAMES.includes(n) && OPTIONAL_PROP_NAMES.includes(n) && PROP_DIMENSIONS[n],
      n + ' has a loader hook',
    );
    for (const p of count(n)) {
      const nr = L.nearest(p.x, p.z);
      assert.ok(nr.distance - nr.halfWidth - L.BARRIER_OFFSET >= 2, n + ' must be clear of the barrier');
    }
  }
  console.log(
    'Coral City stalls/carts/pavilions PASS:',
    count('market-stall').length,
    'stalls,',
    count('shell-cart').length,
    'carts,',
    count('pearl-pavilion').length,
    'pavilions',
  );
}

// Roundabout statue: present, large, on the solid island in the middle of the road, lanes either side.
{
  const { planCity, planReef, statueSite, inStatuePlaza, STATUE_SCALE } =
    await import('../src/tracks/coralCity/city.ts');
  const plan = planCity();
  const statue = plan.find((p) => p.name === 'mermaid-statue');
  assert.ok(statue && STATUE_SCALE >= 2, 'statue planned at >= 2x');
  const site = statueSite();
  const rot = L.SECTIONS.find((x) => x.id === 'pearl-rotunda');
  assert.ok(site.s > rot.s0 && site.s < rot.s1, 'statue stands in the Rotunda');
  const isl = L.roundaboutIsland();
  assert.ok(Math.hypot(statue.x - isl.x, statue.z - isl.z) < 0.5, 'statue stands on the roundabout island');
  assert.ok((7 * STATUE_SCALE) / 2 <= L.ISLAND_RADIUS, 'statue fits on the island');
  for (let d = -L.ISLAND_RADIUS; d <= L.ISLAND_RADIUS; d += 1) {
    const lane = L.halfWidthAt(isl.s + d) - Math.sqrt(L.ISLAND_RADIUS ** 2 - d * d);
    assert.ok(lane >= 7.5, 'each roundabout lane >= 7.5 m wide, got ' + lane.toFixed(1));
    assert.ok(Math.abs(L.racingLineAt(isl.s + d).lateral) >= L.ISLAND_RADIUS + 2, 'AI racing line clears the island');
  }
  for (const p of plan) {
    if (p.name === 'pearl-lantern' || p.name === 'mermaid-statue' || p.name === 'city-gate') continue;
    assert.ok(!inStatuePlaza(p.x, p.z), p.name + ' inside the statue plaza');
    if (p.name === 'coral-tower')
      assert.ok(Math.hypot(p.x - statue.x, p.z - statue.z) > 18, 'tower too close to the statue');
  }
  const reef = planReef();
  for (const c of [...reef.corals, ...reef.kelp])
    assert.ok(!inStatuePlaza(c.x, c.z), 'reef dressing inside the statue plaza');
  console.log(
    'Coral City roundabout PASS: statue x' +
      STATUE_SCALE +
      ' on a ' +
      L.ISLAND_RADIUS +
      ' m island, lanes >= 7.5 m, plaza clear',
  );
}

// No floating buildings over the trench; giant whale path stays clear of the road and the floor.
{
  const { planCity, planSkyline, planFiller } = await import('../src/tracks/coralCity/city.ts');
  const { groundAt, footprintOnGround } = await import('../src/tracks/coralCity/terrain.ts');
  const W = await import('../src/tracks/coralCity/whalePath.ts');
  const buildings = [
    ...planCity()
      .filter((p) => ['coral-tower', 'market-stall', 'shell-cart', 'pearl-pavilion', 'mermaid-statue'].includes(p.name))
      .map((p) => ({ what: p.name, x: p.x, z: p.z, r: p.name === 'coral-tower' ? 6 * p.scale : 2.5 })),
    ...planSkyline().map((p) => ({ what: 'skyline', x: p.x, z: p.z, r: p.w })),
    ...planFiller().map((p) => ({ what: 'filler', x: p.x, z: p.z, r: p.w * 0.75 })),
  ];
  assert.ok(buildings.length > 400);
  for (const b of buildings) {
    assert.ok(
      footprintOnGround(b.x, b.z, b.r),
      b.what + ' at ' + b.x.toFixed(0) + ',' + b.z.toFixed(0) + ' floats over the trench',
    );
    assert.ok(groundAt(b.x, b.z).abyss <= 0.011, b.what + ' over the abyss');
  }
  // trench has no buildings at all in its core
  for (const b of buildings) assert.ok(!(b.x < -560 && b.z > 30 && b.z < 430), b.what + ' inside the open trench');

  // whale: closed deterministic loop, clear of the road (body ends included) and well above the floor
  const p0 = W.whaleAt(0),
    p1 = W.whaleAt(W.WHALE_LOOP_SECONDS);
  assert.ok(Math.hypot(p0.x - p1.x, p0.z - p1.z) < 1e-6, 'whale path loops');
  assert.deepEqual(W.whaleAt(33.3), W.whaleAt(33.3));
  // Near the road the whale may only be over the causeway, belly above the glass-tube crown;
  // everywhere else it must be over the open trench (no buildings there).
  const { groundAt: gAt } = await import('../src/tracks/coralCity/terrain.ts');
  let minRoofGap = Infinity,
    minY = Infinity;
  for (let t = 0; t < W.WHALE_LOOP_SECONDS; t += 0.5) {
    const p = W.whaleAt(t);
    for (const k of [-0.5, -0.25, 0, 0.25, 0.5]) {
      const h = Math.cos(p.pitch) * W.WHALE_LENGTH * k;
      const x = p.x + Math.sin(p.yaw) * h,
        z = p.z + Math.cos(p.yaw) * h;
      const y = p.y - Math.sin(p.pitch) * W.WHALE_LENGTH * k;
      const n = L.nearest(x, z);
      const clear = n.distance - n.halfWidth - L.BARRIER_OFFSET - W.WHALE_WIDTH / 2;
      if (clear < 25) {
        assert.ok(L.inCauseway(n.s), 'whale near the road only over the causeway (t=' + t + ', k=' + k + ')');
        minRoofGap = Math.min(minRoofGap, y - W.WHALE_HALF_HEIGHT - (L.sample(n.s).y + W.GLASS_TUBE_CROWN));
      } else {
        assert.ok(gAt(x, z).abyss > 0.5, 'whale away from the road stays over the open trench (t=' + t + ')');
      }
      minY = Math.min(minY, y - W.WHALE_HALF_HEIGHT);
    }
  }
  assert.ok(minRoofGap >= 1, 'whale belly clears the glass tube by >= 1 m, got ' + minRoofGap.toFixed(2));
  const pass = W.whaleAt(W.WHALE_PASS_TIME),
    np = L.nearest(pass.x, pass.z);
  assert.ok(
    L.inGlassTube(np.s) && np.distance < np.halfWidth,
    'whale is right over the glass tube at ' + W.WHALE_PASS_TIME + ' s',
  );
  assert.ok(minY > L.ABYSS_FLOOR_Y + 20, 'whale stays well above the abyss floor, got ' + minY.toFixed(1));
  assert.ok(W.WHALE_LENGTH >= 80, 'the whale is giant');
  console.log(
    'Coral City trench PASS:',
    buildings.length,
    'buildings all grounded; whale',
    W.WHALE_LENGTH +
      ' m, passes over the glass tube at ' +
      W.WHALE_PASS_TIME +
      ' s, belly gap ' +
      minRoofGap.toFixed(1) +
      ' m',
  );
}

// Kelp slalom: stalks on the road, each clump leaves a >= 6 m open lane on the far side,
// the AI racing line weaves through clear of every stalk, and it stays away from hazards.
{
  const stalks = L.kelpStalks();
  assert.ok(L.KELP_CLUMPS.length >= 4 && stalks.length === L.KELP_CLUMPS.length * L.KELP_STALK_LATERALS.length);
  for (const c of L.KELP_CLUMPS) {
    assert.equal(L.sectionAt(c.s).kind, 'ramp', c.id + ' on the Kelp Ramp');
    const hw = L.halfWidthAt(c.s);
    const inner = Math.min(...L.KELP_STALK_LATERALS) - L.KELP_STALK_RADIUS;
    assert.ok(hw + inner >= 6, c.id + ' leaves a >= 6 m lane, got ' + (hw + inner).toFixed(1));
    for (const h of L.HAZARDS) {
      let d = Math.abs(h.s - c.s);
      d = Math.min(d, L.LENGTH - d);
      assert.ok(d > 30, c.id + ' away from ' + h.id);
    }
  }
  for (const k of stalks) {
    assert.ok(Math.abs(k.lateral) + k.radius <= L.halfWidthAt(k.s) + 0.01, k.id + ' on the road');
    for (let d = -k.radius; d <= k.radius; d += 0.5) {
      const gap = Math.abs(L.racingLineAt(k.s + d).lateral - k.lateral) - k.radius;
      assert.ok(gap >= 1.5, k.id + ': racing line clears the stalk, gap ' + gap.toFixed(2));
    }
  }
  console.log('Coral City kelp slalom PASS:', L.KELP_CLUMPS.length, 'clumps,', stalks.length, 'stalks');
}

// Jump ramps are optional: on the road, clear of the racing line, hazards, boost strips and the start.
{
  const KART = 1.75;
  const ramps = L.jumpRampGeometry();
  for (const r of ramps) {
    assert.ok(Math.abs(r.lateral) + r.width / 2 <= L.halfWidthAt(r.s) - 1, r.id + ' sits on the road');
    for (let d = -4; d <= r.length + 4; d += 1) {
      const s = r.s + d;
      assert.ok(L.curvatureAt(s) !== undefined && Math.abs(L.curvatureAt(s)) < 0.004, r.id + ' on a straight');
      assert.ok(Math.abs(L.gradeAt(s)) < 0.04, r.id + ' on a gentle grade');
      const gap = Math.abs(L.racingLineAt(s).lateral - r.lateral) - r.width / 2 - KART;
      assert.ok(gap >= 0.5, r.id + ' must stay off the AI racing line, gap ' + gap.toFixed(2));
      assert.ok(!L.boostAt(s, r.lateral), r.id + ' not on a boost strip');
    }
    let fromStart = r.s - L.START_S;
    if (fromStart < 0) fromStart += L.LENGTH;
    assert.ok(fromStart > 120 && L.LENGTH - fromStart > 120, r.id + ' away from the start line');
    for (const h of L.HAZARDS) {
      let d = Math.abs(h.s - r.s);
      d = Math.min(d, L.LENGTH - d);
      assert.ok(d > 60, r.id + ' away from ' + h.id);
    }
    assert.ok(r.rise >= 1.5 && r.rise <= 3 && r.length >= 10, r.id + ' sized like a jump');
  }
  console.log('Coral City jump ramps PASS:', ramps.length ? ramps.map((r) => r.id).join(', ') : 'none');
}
