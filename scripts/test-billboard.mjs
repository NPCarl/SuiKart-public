// Roadside billboards (src/tracks/shared/billboard.ts): the shape stays a billboard and stays cheap.
//   node --experimental-strip-types scripts/test-billboard.mjs [--verbose]
//  - every mount, style and one- or two-sided build is valid geometry inside its triangle budget;
//  - the poster is 2:1, sits inside its frame, and nothing (rail, lamps, frame) covers more than the frame's lip;
//  - a whole set is one draw call for the structures plus one per different poster;
//  - Downpour Drift's stand straight ahead of its two longest straights, clear of every road and the High Road, and
//    nothing in the city stands between the karts on the straight and the face;
//  - the snowy variant (Sno-Fi Summit) keeps its snow above the picture and its icicles below it, inside its budget;
//  - Sno-Fi Summit's stand straight ahead of the Parking Lot's and Snowcat Ridge's straights, clear of the roads, never
//  - the billboards placed on Coral City stand on solid ground outside the barriers, face the karts, have their posters,
//    and stand in a clearing (no towers beside them, no corals or kelp in front).
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { billboardGeometry, BillboardSet, POSTER_ASPECT } from '../src/tracks/shared/billboard.ts';
import { existsSync } from 'node:fs';
import * as CL from '../src/tracks/coralCity/layout.ts';
import { groundAt, footprintOnGround } from '../src/tracks/coralCity/terrain.ts';
import {
  planBillboards as coralBillboards,
  BILLBOARD_SITES as CORAL_SITES,
  inBillboardClearing,
  DRAWN_POSTERS as CORAL_DRAWN,
} from '../src/tracks/coralCity/billboards.ts';
import { planCity, planReef, planFiller } from '../src/tracks/coralCity/city.ts';
import * as FL from '../shared/sim/tracks/areaFiftyFunLayout.ts';
import {
  planBillboards as fiftyBillboards,
  BILLBOARD_SITES as FIFTY_SITES,
  inBillboardClearing as inFiftyClearing,
} from '../src/tracks/fiftyfun/billboards.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import * as DL from '../shared/sim/tracks/downpourDriftLayout.ts';
import {
  planBillboards as downpourBillboards,
  BILLBOARD_SITES as DOWNPOUR_SITES,
  inBillboardClearing as inDownpourClearing,
  boardPose as downpourPose,
} from '../src/tracks/downpour/billboards.ts';
import { planLots as downpourLots } from '../src/tracks/downpour/skyline.ts';
import * as SL from '../shared/sim/tracks/snoFiSummitLayout.ts';
import {
  planBillboards as snofiBillboards,
  BILLBOARD_SITES as SNOFI_SITES,
  inBillboardClearing as inSnofiClearing,
  boardPose as snofiPose,
  viewpoints as snofiViewpoints,
} from '../src/tracks/alpine/billboards.ts';

const verbose = process.argv.includes('--verbose');
const MAX_ONE = 450,
  MAX_TWO = 720,
  SNOW_ONE = 650,
  SNOW_TWO = 1150;
assert.equal(POSTER_ASPECT, 2, 'posters are 2:1');

for (const mount of ['center', 'left', 'right', 'twin'])
  for (const style of ['steel', 'dark', 'wood'])
    for (const two of [false, true])
      for (const width of [8, 12, 16, 24])
        for (const snow of [false, true]) {
          const b = billboardGeometry({ poster: 'a', posterBack: two ? 'b' : undefined, mount, style, width, snow });
          const tag = `${mount}/${style}/${two ? 2 : 1}-sided/${width}m${snow ? '/snow' : ''}`;
          const g = b.structure,
            p = g.getAttribute('position'),
            idx = g.getIndex();
          assert.ok(idx && idx.count % 3 === 0, tag + ': indexed triangles');
          for (const name of ['normal', 'color', 'glow'])
            assert.equal(g.getAttribute(name).count, p.count, tag + ': ' + name + ' on every vertex');
          assert.ok(!g.getAttribute('uv'), tag + ': the structure carries no uv');
          for (let i = 0; i < p.count; i++)
            assert.ok(
              Number.isFinite(p.getX(i)) && Number.isFinite(p.getY(i)) && Number.isFinite(p.getZ(i)),
              tag + ': finite vertex',
            );
          {
            const max = snow ? (two ? SNOW_TWO : SNOW_ONE) : two ? MAX_TWO : MAX_ONE;
            assert.ok(b.triangles <= max, `${tag}: ${b.triangles} triangles (budget ${max})`);
          }
          assert.equal(b.posters.length, two ? 2 : 1, tag + ': one quad per face');
          assert.equal(b.face.width / b.face.height, 2, tag + ': 2:1 face');
          assert.equal(b.lamps.length, two ? 8 : 4, tag + ': four floodlights per face');

          // The front poster: a flat quad just proud of the board, uv 0..1 left to right and bottom to top as seen from the front.
          const q = b.posters[0].geo,
            qp = q.getAttribute('position'),
            uv = q.getAttribute('uv');
          q.computeBoundingBox();
          const bb = q.boundingBox;
          assert.ok(
            Math.abs(bb.max.x - bb.min.x - width) < 1e-6 && Math.abs(bb.max.y - bb.min.y - width / 2) < 1e-6,
            tag + ': poster quad is the face size',
          );
          assert.ok(bb.min.z > 0 && bb.max.z < 0.05, tag + ': poster sits on the face plane');
          for (let i = 0; i < qp.count; i++) {
            assert.ok(Math.abs(uv.getX(i) - (qp.getX(i) / width + 0.5)) < 1e-6, tag + ': u runs left to right');
            assert.ok(
              Math.abs(uv.getY(i) - (qp.getY(i) - b.face.bottom) / (width / 2)) < 1e-6,
              tag + ': v runs bottom to top',
            );
          }
          // Nothing in front of the face plane hides the picture beyond the frame's lip (1.2% of the width), from straight
          // on or from a kart's eye (2 m up, 25 m out): the rail and the lamps stay below the bottom edge.
          const lip = 0.012 * width + 1e-6,
            eye = new THREE.Vector3(0, 2, 25);
          for (let i = 0; i < p.count; i++) {
            const x = p.getX(i),
              y = p.getY(i),
              z = p.getZ(i);
            if (z <= bb.max.z) continue;
            const inside = (px, py) =>
              Math.abs(px) < width / 2 - lip && py > b.face.bottom + lip && py < b.face.top - lip;
            assert.ok(
              !inside(x, y),
              `${tag}: a part in front of the poster at ${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`,
            );
            const k = (eye.z - bb.max.z) / (eye.z - z); // project the vertex from the eye onto the face
            assert.ok(
              !inside(eye.x + (x - eye.x) * k, eye.y + (y - eye.y) * k),
              `${tag}: a part hides the poster from the road at ${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`,
            );
          }
          // It stands on the ground: below the face there is structure down to (and into) the ground, and nothing floats above the frame.
          g.computeBoundingBox();
          assert.ok(g.boundingBox.min.y <= 0, tag + ': reaches the ground');
          assert.ok(
            g.boundingBox.max.y < b.face.top + (snow ? 0.12 * width : 0.6),
            tag + ': nothing towers over the frame',
          );
          if (two) {
            // The back poster faces the other way and reads the right way round from behind.
            const r = b.posters[1].geo,
              rn = r.getAttribute('normal');
            assert.ok(rn.getZ(0) < -0.99, tag + ': back poster faces -z');
            const rp = r.getAttribute('position'),
              ruv = r.getAttribute('uv');
            for (let i = 0; i < rp.count; i++)
              assert.ok(
                Math.abs(ruv.getX(i) - (0.5 - rp.getX(i) / width)) < 1e-6,
                tag + ': back poster is not mirrored',
              );
          }
          if (verbose && width === 12 && style === 'steel' && !snow)
            console.log(
              tag.padEnd(28),
              b.triangles,
              'triangles, depth',
              b.depth.toFixed(2),
              'm, front',
              b.front.toFixed(2),
              'm',
            );
        }

// A set: ten billboards, three different posters -> 1 + 3 meshes.
const set = new BillboardSet({ posterBase: '/billboards/' });
for (let i = 0; i < 10; i++)
  set.add({
    x: i * 40,
    z: 0,
    yaw: i,
    poster: ['a', 'b', 'c'][i % 3],
    posterBack: i % 4 === 0 ? 'a' : undefined,
    mount: ['center', 'left', 'right', 'twin'][i % 4],
  });
const group = set.build();
assert.equal(group.children.length, 4, 'one mesh for the structures and one per different poster');
assert.equal(set.lamps.length, (10 + 3) * 4, 'a lamp position for every floodlight');
assert.ok(set.triangles < 10 * MAX_TWO, 'ten billboards: ' + set.triangles + ' triangles');
assert.throws(() => set.add({ x: 0, z: 0, yaw: 0, poster: 'a' }), 'no add() after build()');
set.dispose();
assert.equal(group.children.length, 0, 'dispose empties the group');
// Coral City: every billboard is scenery beyond the barrier, on solid ground, turned towards the karts coming up the road.
{
  const specs = coralBillboards(),
    CLEAR = 1.5;
  assert.equal(specs.length, CORAL_SITES.length);
  specs.forEach((sp, i) => {
    const site = CORAL_SITES[i],
      tag = 'Coral City ' + sp.poster;
    if (!CORAL_DRAWN.has(sp.poster))
      assert.ok(
        existsSync(new URL(`../public/billboards/${sp.poster}.webp`, import.meta.url)),
        tag + ': poster file is missing (scripts/build-billboard-posters.mjs)',
      );
    assert.ok(!CL.inCauseway(site.s) && !CL.inReefTunnel(site.s), tag + ': not on the causeway or in the tunnel');
    if (!site.overRoad) assert.ok(footprintOnGround(sp.x, sp.z, sp.width / 2), tag + ': stands on solid ground');
    assert.ok(Math.abs(sp.y - groundAt(sp.x, sp.z).y) < 1e-9, tag + ': at ground height');
    const b = billboardGeometry(sp),
      m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      );
    const p = b.structure.applyMatrix4(m).getAttribute('position');
    let nearest = Infinity,
      lowOverRoad = Infinity;
    for (let k = 0; k < p.count; k++) {
      const n = CL.nearest(p.getX(k), p.getZ(k)),
        off = n.distance - n.halfWidth - CL.BARRIER_OFFSET;
      // A gantry's posts must stand off the road; whatever is over the road must clear a kart (6 m, jumps included).
      if (site.overRoad && off < CLEAR) lowOverRoad = Math.min(lowOverRoad, p.getY(k) - sp.y);
      else nearest = Math.min(nearest, off);
    }
    assert.ok(nearest >= CLEAR, `${tag}: ${nearest.toFixed(2)} m from the barrier (min ${CLEAR})`);
    if (site.overRoad) {
      assert.ok(lowOverRoad >= 6, `${tag}: ${lowOverRoad.toFixed(2)} m over the road (min 6)`);
      assert.ok(b.posts?.length === 2, tag + ': a gantry, on two posts');
      for (const x of b.posts) {
        const q = new THREE.Vector3(x, 0, 0).applyMatrix4(m);
        assert.ok(footprintOnGround(q.x, q.z, 1), tag + ': each post on solid ground');
      }
    }
    // a kart 60 m back up the road is in front of the face, within 50 degrees of square-on
    const f = CL.sample(site.s),
      eye = CL.pointAt(site.s - 60, 0),
      nx = Math.sin(sp.yaw),
      nz = Math.cos(sp.yaw);
    assert.ok(-(f.tx * nx + f.tz * nz) > 0.6, tag + ': faces back up the road');
    const dx = eye.x - sp.x,
      dz = eye.z - sp.z,
      cos = (dx * nx + dz * nz) / Math.hypot(dx, dz);
    assert.ok(
      cos > Math.cos((50 * Math.PI) / 180),
      `${tag}: seen at ${((Math.acos(cos) * 180) / Math.PI).toFixed(0)} degrees off square from 60 m back`,
    );
    if (verbose)
      console.log(
        tag.padEnd(28),
        's',
        CL.wrapS(site.s).toFixed(0),
        CL.sectionAt(site.s).title + ',',
        nearest.toFixed(1),
        'm outside the barrier,',
        ((Math.acos(cos) * 180) / Math.PI).toFixed(0),
        'degrees off square from 60 m back',
      );
  });
  // The clearings: no building beside or behind a billboard, nothing growing or standing between it and the karts;
  // the lanterns along the barrier stay.
  const city = planCity(),
    reef = planReef();
  for (const p of city) {
    if (p.name === 'coral-tower')
      assert.ok(!inBillboardClearing(p.x, p.z, 'tower'), 'Coral City: a tower crowds a billboard');
    if (p.name === 'market-stall' || p.name === 'shell-cart' || p.name === 'pearl-pavilion')
      assert.ok(!inBillboardClearing(p.x, p.z, 'verge'), 'Coral City: ' + p.name + ' in front of a billboard');
  }
  for (const c of [...reef.corals, ...reef.kelp])
    assert.ok(!inBillboardClearing(c.x, c.z, 'verge'), 'Coral City: reef dressing in front of a billboard');
  // a billboard beside the reef portal stays clear of the portal facade (18 m either side of the centre line, 2 m thick)
  specs.forEach((sp) => {
    const b = billboardGeometry(sp),
      m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      );
    const p = b.structure.applyMatrix4(m).getAttribute('position'),
      { s0, s1 } = CL.REEF_TUNNEL_RANGE;
    for (let k = 0; k < p.count; k++) {
      const n = CL.nearest(p.getX(k), p.getZ(k));
      if (n.s > s0 - 6 && n.s < s1 + 6)
        assert.ok(
          Math.abs(n.lateral) > CL.halfWidthAt(n.s) + 9,
          'Coral City ' + sp.poster + ': inside the reef portal',
        );
    }
  });
  assert.ok(
    planFiller().filter((f) => inBillboardClearing(f.x, f.z, 'tower')).length > 0,
    'Coral City: the filler check is live',
  );
  const lanterns = city.filter((p) => p.name === 'pearl-lantern');
  assert.equal(
    lanterns.filter((p) => inBillboardClearing(p.x, p.z, 'lantern')).length,
    0,
    'Coral City: a lantern in front of the SnorkelMeme billboard',
  );
  assert.ok(
    lanterns.filter((p) => inBillboardClearing(p.x, p.z, 'verge')).length >= 3,
    'Coral City: the other lanterns along the billboards stay',
  );
  // every other lantern was removed for performance (LANTERN_STEP 16 -> 32 m): about 80 remain
  assert.ok(
    lanterns.length >= 80 && lanterns.length <= 90,
    'Coral City: only the lanterns in front of a billboard go, ' + lanterns.length + ' left',
  );
  // (187 towers stand with the sponsors' two boards; the Reef Record gantry clears only round its posts)
  assert.ok(
    city.filter((p) => p.name === 'coral-tower').length > 180 && reef.corals.length > 300,
    'Coral City: the clearings stay local',
  );
  const start = CORAL_SITES[0];
  assert.ok(
    start.s < CL.START_S && CL.START_S - start.s <= 80,
    'Coral City: the first billboard is a bit before the start gate',
  );
}

// Area Fifty-Fun: on the desert floor beyond the guardrail, facing the karts; Alienz.tech is in view from the grid.
{
  const specs = fiftyBillboards(),
    CLEAR = 1.5,
    MAIN = FL.MAIN_RIBBON,
    LEN = FL.LENGTH,
    W = (u) => ((u % LEN) + LEN) % LEN;
  assert.equal(specs.length, FIFTY_SITES.length);
  specs.forEach((sp, i) => {
    const site = FIFTY_SITES[i],
      tag = 'Area Fifty-Fun ' + sp.poster,
      u = W(site.u);
    if (!CORAL_DRAWN.has(sp.poster))
      assert.ok(
        existsSync(new URL(`../public/billboards/${sp.poster}.webp`, import.meta.url)),
        tag + ': poster file is missing (scripts/build-billboard-posters.mjs)',
      );
    assert.ok(u < FL.MARKS.shopTurn || u > FL.CLIMB_END, tag + ': on the desert highway, not in the shop or the base');
    assert.equal(MAIN.elevationAt(u), 0, tag + ': the road is at desert level there');
    const b = billboardGeometry(sp),
      m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      );
    const p = b.structure.applyMatrix4(m).getAttribute('position');
    let nearest = Infinity;
    for (let k = 0; k < p.count; k++) {
      const n = MAIN.nearest(p.getX(k), p.getZ(k));
      nearest = Math.min(nearest, n.distance - (FL.mainHalfWidth(W(n.u)) + FL.RAIL_OFFSET));
    }
    assert.ok(nearest >= CLEAR, `${tag}: ${nearest.toFixed(2)} m from the guardrail (min ${CLEAR})`);
    const hd = MAIN.headingAt(u),
      nx = Math.sin(sp.yaw),
      nz = Math.cos(sp.yaw);
    assert.ok(-(Math.sin(hd) * nx + Math.cos(hd) * nz) > 0.6, tag + ': faces back up the road');
    const eye = MAIN.pointAt(W(u - 60), 0),
      dx = eye.x - sp.x,
      dz = eye.z - sp.z,
      cos = (dx * nx + dz * nz) / Math.hypot(dx, dz);
    assert.ok(
      cos > Math.cos((50 * Math.PI) / 180),
      `${tag}: seen at ${((Math.acos(cos) * 180) / Math.PI).toFixed(0)} degrees off square from 60 m back`,
    );
    if (site.ahead === undefined)
      assert.ok(
        inFiftyClearing(
          MAIN.pointAt(W(u - 30), FL.mainRails(W(u - 30)).min - 6).x,
          MAIN.pointAt(W(u - 30), FL.mainRails(W(u - 30)).min - 6).z,
        ),
        tag + ': the desert in front of it is cleared',
      );
    else
      for (const d of [8, 20, 40])
        assert.ok(
          inFiftyClearing(sp.x + nx * d, sp.z + nz * d),
          tag + ': the desert in front of it is cleared (' + d + ' m)',
        );
    if (verbose)
      console.log(
        tag.padEnd(28),
        'u',
        u.toFixed(0) + ',',
        nearest.toFixed(1),
        'm outside the guardrail,',
        ((Math.acos(cos) * 180) / Math.PI).toFixed(0),
        'degrees off square from 60 m back',
      );
  });
  // Alienz.tech, from every grid slot (eye 2 m up): ahead of the line, the face within 15 degrees of square-on, and
  // the line of sight to its middle passes through the gate's opening (pillars 11.6 m either side of the centre).
  const ad = specs.find((s) => s.poster === 'alienz-tech');
  assert.ok(ad, 'Area Fifty-Fun: the Alienz.tech billboard');
  const h0 = MAIN.headingAt(0),
    g = MAIN.pointAt(0, 0),
    fx = Math.sin(h0),
    fz = Math.cos(h0),
    lx = Math.cos(h0),
    lz = -Math.sin(h0),
    OPEN = FL.HALF_HWY + FL.RAIL_OFFSET + 0.35;
  for (const slot of FIFTYFUN_TRACK.startGrid) {
    const gu = slot.progress * LEN,
      e = MAIN.pointAt(W(gu), slot.lateral),
      dx = ad.x - e.x,
      dz = ad.z - e.z;
    const a0 = (e.x - g.x) * fx + (e.z - g.z) * fz,
      a1 = (ad.x - g.x) * fx + (ad.z - g.z) * fz;
    assert.ok(
      a0 < 0 && a1 > 0,
      'Area Fifty-Fun: the grid is behind the gate and the Alienz.tech billboard ahead of it',
    );
    const t = -a0 / (a1 - a0),
      lat = (e.x + dx * t - g.x) * lx + (e.z + dz * t - g.z) * lz;
    assert.ok(
      Math.abs(lat) < OPEN - 1,
      `Area Fifty-Fun: from grid slot ${(slot.progress * LEN - LEN).toFixed(0)} m / ${slot.lateral} m the Alienz.tech billboard is behind a gate pillar (${lat.toFixed(1)} m)`,
    );
    const cos = (-dx * Math.sin(ad.yaw) - dz * Math.cos(ad.yaw)) / Math.hypot(dx, dz);
    assert.ok(cos > Math.cos((15 * Math.PI) / 180), 'Area Fifty-Fun: Alienz.tech is seen square-on from the grid');
  }
}

// the two longest straights, square to it, clear of the roads, the rails and the High Road, and in plain view (no
// building in the way) from a kart on the straight all the way from where it opens up.
{
  const specs = downpourBillboards(),
    MAIN = DL.MAIN_RIBBON,
    DECK = DL.DECK_RIBBON,
    LEN = DL.LENGTH,
    CLEAR = 1.5,
    SIDEWALK = 2.5;
  assert.equal(specs.length, DOWNPOUR_SITES.length);
  assert.deepEqual(
    DOWNPOUR_SITES.map((b) => b.poster).sort(),
    ['tapdrop', 'tapdrop-radar'],
    'Downpour Drift: the two TapDrop posters',
  );
  // the straights, longest first: the boards are on the two longest
  const straights = [];
  {
    let a = 0,
      h = MAIN.headingAt(0);
    for (let u = 0.5; u <= LEN; u += 0.5) {
      const hh = MAIN.headingAt(u % LEN);
      if (Math.abs(hh - h) > 1e-4 || u >= LEN) {
        straights.push({ a, b: u - 0.5, len: u - 0.5 - a });
        a = u;
        h = hh;
      }
    }
  }
  straights.sort((p, q) => q.len - p.len);
  const lots = downpourLots(
      () => 0,
      () => false,
    ),
    kept = lots.filter((l) => !inDownpourClearing(l.x, l.z, Math.hypot(l.w, l.d) / 2 + SIDEWALK));
  assert.ok(
    lots.length - kept.length > 0 && lots.length - kept.length < 12,
    `Downpour Drift: the clearings stay local (${lots.length - kept.length} blocks go)`,
  );
  specs.forEach((sp, i) => {
    const site = DOWNPOUR_SITES[i],
      tag = 'Downpour Drift ' + sp.poster;
    if (!CORAL_DRAWN.has(sp.poster))
      assert.ok(
        existsSync(new URL(`../public/billboards/${sp.poster}.webp`, import.meta.url)),
        tag + ': poster file is missing (scripts/build-billboard-posters.mjs)',
      );
    assert.ok(
      straights.slice(0, 2).some((st) => Math.abs(st.b - site.u) < 1),
      tag + ': at the end of one of the two longest straights',
    );
    const st = straights.find((q) => Math.abs(q.b - site.u) < 1);
    assert.ok(site.from >= st.a - 3 && site.from < site.u - 150, tag + ': in view for at least 150 m of the straight');
    // the whole structure stands clear of the main road's rails and the deck
    const b = billboardGeometry(sp),
      m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      );
    const p = b.structure.applyMatrix4(m).getAttribute('position');
    let nearest = Infinity;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k),
        z = p.getZ(k),
        n = MAIN.nearest(x, z);
      nearest = Math.min(nearest, n.distance - (DL.mainHalfWidth(((n.u % LEN) + LEN) % LEN) + DL.RAIL_OFFSET));
      const d = DECK.nearest(x, z);
      if (d.u >= DL.DECK_START_U - 2 && d.u <= DL.MERGE_END_U + 2)
        assert.ok(d.distance > DL.HALF_DECK + CLEAR, tag + ': clear of the High Road');
    }
    assert.ok(nearest >= CLEAR, `${tag}: ${nearest.toFixed(2)} m from the rail (min ${CLEAR})`);
    // square to the straight, facing back down it
    const ps = downpourPose(site),
      nx = Math.sin(sp.yaw),
      nz = Math.cos(sp.yaw);
    assert.ok(-(ps.fx * nx + ps.fz * nz) > 0.999, tag + ': square to the straight, facing the karts');
    // line of sight from a kart's eye (1.8 m up) on the centre line, every 10 m from `from` to 20 m before the end,
    // to the middle and both ends of the face: no block of the city (its footprint and base height) in the way
    const top = site.clearance + site.width / 2,
      mid = site.clearance + site.width / 4;
    const hides = (l, e, tx, tz, y) => {
      const c = Math.cos(l.yaw),
        s = Math.sin(l.yaw),
        hw = l.w / 2 + SIDEWALK,
        hd = l.d / 2 + SIDEWALK,
        dist = Math.hypot(tx - e.x, tz - e.z);
      for (let k = 0; k <= 1; k += 2 / dist) {
        const x = e.x + (tx - e.x) * k,
          z = e.z + (tz - e.z) * k,
          dx = x - l.x,
          dz = z - l.z;
        if (Math.abs(dx * c - dz * s) < hw && Math.abs(dx * s + dz * c) < hd && 1.8 + (y - 1.8) * k < l.h) return true;
      }
      return false;
    };
    {
      const e = MAIN.pointAt(site.from, 0);
      assert.ok(
        hides({ x: sp.x - ps.fx * 30, z: sp.z - ps.fz * 30, w: 10, d: 10, h: 40, yaw: 0 }, e, sp.x, sp.z, mid),
        tag + ': the sightline check is live',
      );
    }
    let views = 0;
    for (let u = site.from; u < site.u - 20; u += 10) {
      const e = MAIN.pointAt(u, 0);
      for (const t of [-0.4, 0, 0.4]) {
        const tx = sp.x + ps.lx * site.width * t,
          tz = sp.z + ps.lz * site.width * t;
        for (const l of kept)
          assert.ok(!hides(l, e, tx, tz, mid), `${tag}: a block of the city hides it from ${u.toFixed(0)} m`);
        views++;
      }
    }
    assert.ok(views >= 45, tag + ': checked the view from along the straight');
    assert.ok(top > 12, tag + ': the top of the face is above the karts and barriers');
    if (verbose)
      console.log(
        tag.padEnd(28),
        'u',
        site.u.toFixed(0) + ', straight',
        st.len.toFixed(0),
        'm, in view from',
        site.from.toFixed(0) + ',',
        nearest.toFixed(1),
        'm outside the rail',
      );
  });
}

// "maximum view when driving". Each stands straight ahead of a long straight, square to it, clear of the road and
// its snow bank, with its face over the karts.
{
  // (the race camera: 64 degrees tall and 350 m deep; 16:9 makes it 96 degrees wide)
  const specs = snofiBillboards(),
    MAIN = SL.MAIN_RIBBON,
    LEN = SL.LENGTH,
    M = SL.MARKS,
    CLEAR = 3,
    FAR = 350,
    HALF_FOV = Math.atan((Math.tan((32 * Math.PI) / 180) * 16) / 9);
  assert.equal(specs.length, SNOFI_SITES.length);
  assert.deepEqual(
    SNOFI_SITES.map((b) => b.poster).sort(),
    ['lofi', 'lofitheyeti'],
    'Sno-Fi Summit: the two LOFI posters',
  );
  const wrapU = (u) => ((u % LEN) + LEN) % LEN;
  const inView = (u, x, z) => {
    const p = MAIN.pointAt(wrapU(u), 0),
      h = MAIN.headingAt(wrapU(u)),
      dx = x - p.x,
      dz = z - p.z;
    if (Math.hypot(dx, dz) > FAR) return false;
    const a = Math.atan2(dx, dz) - h;
    return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < HALF_FOV;
  };
  const faces = (u, sp) => {
    const p = MAIN.pointAt(wrapU(u), 0);
    return (p.x - sp.x) * Math.sin(sp.yaw) + (p.z - sp.z) * Math.cos(sp.yaw) > 0;
  };
  specs.forEach((sp, i) => {
    const site = SNOFI_SITES[i],
      tag = 'Sno-Fi Summit ' + sp.poster;
    if (!CORAL_DRAWN.has(sp.poster))
      assert.ok(
        existsSync(new URL(`../public/billboards/${sp.poster}.webp`, import.meta.url)),
        tag + ': poster file is missing (scripts/build-billboard-posters.mjs)',
      );
    assert.equal(sp.snow, true, tag + ': snowy');
    // before the gate: past the Yeti's crossings, in the last third of the lap, and never on the run-in to the line
    assert.ok(site.u > M.canyon && site.u < M.schuss, tag + ': on the way to the gate, not past it');
    // the driver's seat only has to be straight ahead of a straight, of any length, and face back down it)
    const h = MAIN.headingAt(site.u);
    for (let u = site.from + 2; u <= site.u; u += 1)
      assert.ok(Math.abs(MAIN.headingAt(u) - h) < 1e-4, tag + ': the straight runs from `from` to `u`');
    assert.ok(site.u - site.from >= (site.ownerSpot ? 40 : 90), tag + ': a straight of 90 m or more');
    // turned for the best view while driving: no turn either way reads better (size times squareness, summed over
    // every stretch it is seen from), and from all of that road it is within 25 degrees of square-on
    const ps = snofiPose(site),
      nx = Math.sin(sp.yaw),
      nz = Math.cos(sp.yaw);
    assert.ok(
      -(ps.fx * nx + ps.fz * nz) > Math.cos(((site.ownerSpot ? 30 : 20) * Math.PI) / 180),
      tag + ': faces back down its straight',
    );
    const score = (yaw) =>
      snofiViewpoints(sp.x, sp.z, yaw).reduce((a, v) => a + v.w * (v.dx * Math.sin(yaw) + v.dz * Math.cos(yaw)), 0);
    for (const d of [-3, -1, 1, 3])
      assert.ok(
        score(sp.yaw) >= score(sp.yaw + (d * Math.PI) / 180) - 1e-9,
        `${tag}: turning it ${d} degrees reads better`,
      );
    const worst = Math.max(
      ...snofiViewpoints(sp.x, sp.z, sp.yaw).map(
        (v) => (Math.acos(Math.min(1, v.dx * nx + v.dz * nz)) * 180) / Math.PI,
      ),
    );
    assert.ok(worst < 25, `${tag}: seen up to ${worst.toFixed(0)} degrees off square`);
    // the whole structure clear of the road, its walls and the foot of a raised road's snow bank
    const b = billboardGeometry(sp),
      m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, sp.y, sp.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw),
        new THREE.Vector3(1, 1, 1),
      );
    const p = b.structure.applyMatrix4(m).getAttribute('position');
    let nearest = Infinity;
    for (let k = 0; k < p.count; k++) {
      const n = MAIN.nearest(p.getX(k), p.getZ(k)),
        u = wrapU(n.u),
        e = Math.max(0, MAIN.elevationAt(u));
      // (a raised road's snow bank leans out 1.6 m for every metre of height: see the causeways in alpine/index.ts)
      const bank = SL.mainHalfWidth(u) + SL.RAIL_OFFSET + SL.TRENCH_WALL + 0.6 + 1.6 * e;
      if (p.getY(k) < e + 2) nearest = Math.min(nearest, n.distance - bank);
      else nearest = Math.min(nearest, n.distance - (SL.mainHalfWidth(u) + SL.RAIL_OFFSET));
      const q = SL.PLUNGE_RIBBON.nearest(p.getX(k), p.getZ(k));
      assert.ok(q.distance > 20, tag + ': clear of the Ski Jump');
    }
    assert.ok(nearest >= CLEAR, `${tag}: ${nearest.toFixed(2)} m from the road's edge or bank (min ${CLEAR})`);
    // the face is over the karts on its straight
    for (let u = site.from; u <= site.u; u += 20)
      assert.ok(
        sp.y + site.clearance > MAIN.elevationAt(u) + 4,
        tag + ': the face is over the karts from ' + u.toFixed(0),
      );
    // seen down the whole straight, from no less than 250 m of the lap, and alone
    let seen = 0;
    for (let u = 0; u < LEN; u += 2) {
      const mine = inView(u, sp.x, sp.z) && faces(u, sp);
      if (!mine) continue;
      seen += 2;
      specs.forEach((o, j) => {
        if (j !== i && !site.ownerSpot && !SNOFI_SITES[j].ownerSpot)
          assert.ok(!(inView(u, o.x, o.z) && faces(u, o)), `${tag}: in view with ${o.poster} at ${u}`);
      });
      // never on screen with the Yeti: where he gets up and dances, where he waits, and his whole walk
      for (const y of [SL.YETI_GATE_SPOT, SL.YETI_WAIT_SPOT])
        assert.ok(!inView(u, y.x, y.z), `${tag}: in view with the Yeti at ${u}`);
      // (his walk within 300 m: from Snowcat Ridge's weaves the pond's north side sits at the opposite edge of the
      // screen 306 to 349 m away, but he walks that part 32 to 42 s into lap 1; at 100x, the fastest class, a kart
      // first reaches the weaves about 48 s in, and on later laps he is back at the Gate Spot)
      for (let d = 0; d <= SL.YETI_WALK_LENGTH; d += 8) {
        const y = SL.yetiPathAt(d),
          pu = MAIN.pointAt(wrapU(u), 0);
        assert.ok(
          !inView(u, y.x, y.z) || Math.hypot(y.x - pu.x, y.z - pu.z) > 300,
          `${tag}: in view with the Yeti's walk at ${u}`,
        );
      }
    }
    // (the camera draws 350 m: on the gorge's 345 m straight that is its last 250 m)
    for (let u = Math.max(site.from, site.u - 250); u <= site.u; u += 5)
      assert.ok(inView(u, sp.x, sp.z), tag + ': in view from ' + u.toFixed(0) + ' on its straight');
    assert.ok(seen >= (site.ownerSpot ? 200 : 250), `${tag}: in view for ${seen} m of the lap`);
    // the clearing covers the face and the ground between it and the straight
    assert.ok(
      inSnofiClearing(sp.x, sp.z) &&
        inSnofiClearing((sp.x + MAIN.pointAt(site.from, 0).x) / 2, (sp.z + MAIN.pointAt(site.from, 0).z) / 2),
      tag + ': stands in its clearing',
    );
    if (verbose)
      console.log(
        tag.padEnd(28),
        'u',
        site.u.toFixed(0) + ', straight',
        (site.u - site.from).toFixed(0),
        'm, in view for',
        seen,
        'm of the lap, at most',
        worst.toFixed(0),
        'degrees off square,',
        nearest.toFixed(1),
        'm clear of the road',
      );
  });
}

console.log(
  `PASS billboards: one-sided ${billboardGeometry({ poster: 'a' }).triangles} triangles, two-sided ${billboardGeometry({ poster: 'a', posterBack: 'a' }).triangles}; ten on a track ${set.triangles} triangles in 4 draw calls; Coral City has ${CORAL_SITES.length}, Area Fifty-Fun ${FIFTY_SITES.length}, Downpour Drift ${DOWNPOUR_SITES.length}, Sno-Fi Summit ${SNOFI_SITES.length}`,
);
