// Rebuilds the wheel meshes inside each kart GLB with realistic tires and a
// rim design unique to that kart. Node hierarchy, pivots, radii and widths are
// kept exactly (the new mesh fills the same bounding box), so the karts still
// sit on the road the same way and the game code needs no change.
//
// Wheels are built around their own axle (local X) with the outer face at +X.
// The inner half is squeezed to fit where the body's skin actually sits (measured
// from the body mesh), and tread blocks that would be buried in the body are
// dropped, so tires emerge cleanly instead of spiking through panels. Left and
// right wheels get mirrored meshes. Safe to re-run.
// Run scripts/clean-kart-hubs.mjs first (removes the old hubs inside the rims).
// Usage: node scripts/rebuild-kart-wheels.mjs   (then: node scripts/make-kart-lods.mjs)
//        node scripts/rebuild-kart-wheels.mjs --race   (lighter in-race wheels ->
//        public/models/race-wheels/<file>; run after the full rebuild, then scripts/compress-kart-extras.mjs
//        and scripts/make-kart-lite.mjs, which build the compressed and phone-tier copies)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { wheelFrames, skinPosition } from './lib/wheel-frames.mjs';

const root = new URL('..', import.meta.url).pathname;
const models = join(root, 'public/models');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const TAU = Math.PI * 2;
// --race builds the lighter in-race wheels: fewer segments, no bevels, no tiny parts.
const RACE = process.argv.includes('--race');
const SEG = RACE ? 28 : 48; // segments around the wheel
// --only a.glb,b.glb rebuilds just those files (the others are left byte for byte as they are).
const ONLY = (() => {
  const i = process.argv.indexOf('--only');
  return i > 0 ? new Set(process.argv[i + 1].split(',')) : null;
})();

// ---------- geometry helpers (all in wheel space: axle = X, radius in YZ) ----------
function lathe(profile, seg = SEG) {
  // profile: [[x, r], ...]; revolves around X.
  const pos = [],
    idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = (i / seg) * TAU,
      c = Math.cos(t),
      s = Math.sin(t);
    for (const [x, r] of profile) pos.push(x, r * c, r * s);
  }
  const n = profile.length;
  for (let i = 0; i < seg; i++)
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j,
        b = (i + 1) * n + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// Make the profile face the right way whatever order it was written in.
function latheAuto(profile, seg) {
  const g = lathe(profile, seg);
  return g;
}
function mirrorX(g) {
  const m = g.clone().toNonIndexed();
  m.scale(-1, 1, 1);
  const p = m.attributes.position.array,
    nn = m.attributes.normal?.array;
  for (let i = 0; i < p.length; i += 9)
    for (const arr of [p, nn]) {
      if (!arr) continue;
      for (let k = 0; k < 3; k++) {
        const t = arr[i + 3 + k];
        arr[i + 3 + k] = arr[i + 6 + k];
        arr[i + 6 + k] = t;
      }
    }
  return m;
}
const both = (g) => [g, mirrorX(g)];
function box(ax, rad, tan) {
  return new THREE.BoxGeometry(ax, rad, tan);
}
// Place a part at axial x, radius r, angle t (part's local Y = radial out).
function place(g, x, r, t, yaw = 0, roll = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, r * Math.cos(t), r * Math.sin(t)),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(t, yaw, roll, 'XYZ')),
    new THREE.Vector3(1, 1, 1),
  );
  return g.clone().applyMatrix4(m);
}
// A flat 2D shape in the wheel face, extruded along X from x0 by depth.
function faceShape(shape, x0, depth, bevel = 0.006, curveSegments = 40) {
  if (RACE) {
    bevel = 0;
    curveSegments = Math.min(curveSegments, 16);
  }
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments,
  });
  g.rotateY(Math.PI / 2); // extrude Z -> +X, shape X -> -Z
  g.translate(x0, 0, 0);
  return g;
}
// Flat ring / disc on the wheel face as a cheap lathe with chamfered edges.
function ringLathe(r0, r1, x0, depth, ch = 0.004) {
  const c = Math.min(ch, depth / 2, (r1 - r0) / 3);
  const prof = [
    [x0, r1],
    [x0 + depth - c, r1],
    [x0 + depth, r1 - c],
    [x0 + depth, r0 + (r0 > 0 ? c : 0)],
  ];
  if (r0 > 0) prof.push([x0 + depth - c, r0], [x0, r0]);
  else prof[3][1] = 1e-4;
  return lathe(prof, Math.max(16, Math.round(SEG * Math.min(1, r1 / 0.7))));
}
function discLathe(r, x0, depth) {
  return ringLathe(0, r, x0, depth);
}
function ringShape(r0, r1, seg = 64) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r1, 0, TAU, false);
  const h = new THREE.Path();
  h.absarc(0, 0, r0, 0, TAU, true);
  s.holes.push(h);
  return s;
}
function polar(r, t) {
  return [r * Math.cos(t), r * Math.sin(t)];
}
function polyShape(pts) {
  const s = new THREE.Shape();
  s.moveTo(...pts[0]);
  for (const p of pts.slice(1)) s.lineTo(...p);
  s.closePath();
  return s;
}
function hexNut(rad, len) {
  const g = new THREE.CylinderGeometry(rad, rad, len, 6);
  g.rotateZ(Math.PI / 2);
  return g;
}
function cyl(rad, len, seg = 16) {
  const g = new THREE.CylinderGeometry(rad, rad, len, seg);
  g.rotateZ(Math.PI / 2);
  return g;
}
function dome(r, h, x0, seg = 24) {
  // cap bulging toward +X
  const prof = [];
  for (let i = 0; i <= 8; i++) {
    const a = ((i / 8) * Math.PI) / 2;
    prof.push([x0 + h * Math.sin(a), r * Math.cos(a) + 1e-4]);
  }
  return lathe(prof, Math.max(14, Math.round(seg * Math.min(1, r / 0.25))));
}

// ---------- tire ----------
// R = outer radius (1 in normalized units), hw = half-width, rb = bead (rim) radius.
function tireProfile(hw, rb, crownR, round = 0.35) {
  const h = crownR - rb;
  const sideMax = hw; // widest point of the sidewall
  // One half, from bead (+x side) round the shoulder to centre.
  const p = [
    [0.8 * hw, rb - 0.01],
    [0.86 * hw, rb + 0.06 * h],
    [0.95 * hw, rb + 0.28 * h],
    [sideMax, rb + 0.52 * h],
    [0.985 * hw, rb + 0.7 * h],
    [0.94 * hw, rb + 0.84 * h],
  ];
  // Rounded shoulder into the crown.
  // Rounded shoulder: a quarter ellipse from (sx, sy) to (cx, crownR).
  const sx = 0.94 * hw,
    sy = rb + 0.84 * h,
    cx = (1 - round) * 0.94 * hw;
  for (let i = 1; i <= 4; i++) {
    const a = ((i / 4) * Math.PI) / 2;
    p.push([cx + (sx - cx) * Math.cos(a), sy + (crownR - sy) * Math.sin(a)]);
  }
  p.push([0, crownR + 0.004]); // slight crown
  const full = [
    ...p,
    ...p
      .slice(0, -1)
      .reverse()
      .map(([x, r]) => [-x, r]),
  ];
  return full;
}
// Sidewall x at a radius (outer surface), for laying rings on the sidewall.
function sideXAt(profile, r) {
  let best = 0;
  for (let i = 0; i < profile.length - 1; i++) {
    const [x0, r0] = profile[i],
      [x1, r1] = profile[i + 1];
    if (x0 < 0 || x1 < 0) continue;
    if ((r - r0) * (r - r1) <= 0 && r0 !== r1) {
      const x = x0 + ((x1 - x0) * (r - r0)) / (r1 - r0);
      best = Math.max(best, x);
    }
  }
  return best;
}
function sidewallBand(profile, rA, rB, lift = 0.006, steps = 6) {
  const prof = [];
  for (let i = 0; i <= steps; i++) {
    const r = rA + ((rB - rA) * i) / steps;
    prof.push([sideXAt(profile, r) + lift, r]);
  }
  return both(lathe(prof.reverse()));
}

// Tread patterns. Each returns geometries for the tread material.
function tread(kind, hw, R, d, dropBelow = -Infinity) {
  const out = [];
  const W = 0.86 * hw; // tread width (half)
  const rc = R - d / 2;
  const add = (g, x, t, yaw = 0) => {
    if (x >= dropBelow) out.push(place(g, x, rc, t, yaw));
  };
  // Continuous circumferential rib (one cheap lathe ring) centred at x, width w.
  const rib = (x, w) =>
    out.push(
      lathe([
        [x + w / 2, R - d],
        [x + w / 2 - 0.006, R],
        [x - w / 2 + 0.006, R],
        [x - w / 2, R - d],
      ]),
    );
  if (kind === 'vintage') {
    // four ribs with cross sipes cut as small gaps between short blocks on the outer two
    rib(-0.22 * W, 0.34 * W);
    rib(0.22 * W, 0.34 * W);
    const n = 30;
    for (const s of [-1, 1])
      for (let i = 0; i < n; i++)
        add(box(0.34 * W, d, ((TAU * R) / n) * 0.78), s * 0.74 * W, ((i + (s > 0 ? 0.5 : 0)) / n) * TAU);
  } else if (kind === 'block') {
    // chunky staggered blocks, a little worn
    const n = 22,
      cols = 3,
      gap = 0.08,
      bw = (2 * W - gap * (cols - 1)) / cols;
    for (let i = 0; i < n; i++)
      for (let k = 0; k < cols; k++) {
        const x = -W + bw / 2 + k * (bw + gap);
        add(
          box(bw, d * (0.85 + (0.15 * ((i * 7 + k * 3) % 5)) / 4), ((TAU * R) / n) * 0.64),
          x,
          ((i + (k === 1 ? 0.5 : 0)) / n) * TAU,
        );
      }
  } else if (kind === 'touring') {
    // two smooth centre ribs + slanted shoulder blocks
    rib(-0.3 * W, 0.34 * W);
    rib(0.3 * W, 0.34 * W);
    const n = 36;
    for (const s of [-1, 1])
      for (let i = 0; i < n; i++) add(box(0.3 * W, d, ((TAU * R) / n) * 0.66), s * 0.76 * W, (i / n) * TAU, s * 0.35);
  } else if (kind === 'lowpro') {
    // slanted directional slashes either side of a centre rib
    rib(0, 0.14 * W);
    const n = 32;
    for (const s of [-1, 1])
      for (let i = 0; i < n; i++) add(box(0.78 * W, d, ((TAU * R) / n) * 0.5), s * 0.52 * W, (i / n) * TAU, s * 0.55);
  } else if (kind === 'chevron') {
    // directional V blocks
    const n = 28;
    for (let i = 0; i < n; i++)
      for (const s of [-1, 1])
        add(box(0.9 * W, d, ((TAU * R) / n) * 0.42), s * 0.5 * W, (i / n) * TAU + s * 0.03, -s * 0.75);
  } else if (kind === 'studded') {
    // Ice Shark: four columns of square ice blocks, staggered (studs: iceStuds)
    const n = RACE ? 18 : STUD_N,
      cols = 4,
      gap = 0.07,
      bw = (2 * W - gap * (cols - 1)) / cols;
    for (let i = 0; i < n; i++)
      for (let k = 0; k < cols; k++)
        add(box(bw, d, ((TAU * R) / n) * 0.62), -W + bw / 2 + k * (bw + gap), ((i + (k % 2 ? 0.5 : 0)) / n) * TAU);
  } else if (kind === 'herring') {
    // Time Machine: four columns of slanted blocks, the slant flipping column to column
    const n = 30,
      cols = [-0.66, -0.22, 0.22, 0.66];
    cols.forEach((c, k) => {
      for (let i = 0; i < n; i++)
        add(
          box(0.36 * W, d, ((TAU * R) / n) * 0.46),
          c * W,
          ((i + (k % 2 ? 0.5 : 0)) / n) * TAU,
          (k % 2 ? -1 : 1) * 0.6,
        );
    });
  } else if (kind === 'runner') {
    // skinny front: three smooth ribs
    for (const x of [-0.64 * W, 0, 0.64 * W]) rib(x, 0.56 * W);
  }
  return out;
}

// Carbide studs on every other Ice Shark block (full-detail wheels only: they are too small to see in a race).
const STUD_N = 24;
function iceStuds(hw, R, d, dropBelow) {
  const out = [],
    W = 0.86 * hw,
    cols = 4,
    gap = 0.07,
    bw = (2 * W - gap * (cols - 1)) / cols;
  const stud = new THREE.ConeGeometry(0.016, 0.022, 4);
  for (let i = 0; i < STUD_N; i++)
    for (let k = 0; k < cols; k++) {
      if ((i + k) % 2) continue;
      const x = -W + bw / 2 + k * (bw + gap);
      if (x >= dropBelow) out.push(place(stud, x, R + 0.011, ((i + (k % 2 ? 0.5 : 0)) / STUD_N) * TAU));
    }
  return out;
}
// A thin bar in the wheel face from point a to point b (2D, face coordinates), w0 wide at a and w1 at b.
function bar(a, b, w0, w1) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    l = Math.hypot(dx, dy),
    nx = -dy / l,
    ny = dx / l;
  return polyShape([
    [a[0] + (nx * w0) / 2, a[1] + (ny * w0) / 2],
    [b[0] + (nx * w1) / 2, b[1] + (ny * w1) / 2],
    [b[0] - (nx * w1) / 2, b[1] - (ny * w1) / 2],
    [a[0] - (nx * w0) / 2, a[1] - (ny * w0) / 2],
  ]);
}

// ---------- rims ----------
// Returns {rim:[], accent:[], inlay:[], bolt:[], cap:[], center:[], dark:[]} lists of geometries (+X face only unless noted).
function spokesRadial(n, r0, r1, w0, w1, x0, depth, twist = 0) {
  const g = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU,
      a0 = w0 / r0 / 2,
      a1 = w1 / r1 / 2,
      tw = twist;
    g.push(
      faceShape(
        polyShape([polar(r0, t - a0), polar(r1, t + tw - a1), polar(r1, t + tw + a1), polar(r0, t + a0)]),
        x0,
        depth,
      ),
    );
  }
  return g;
}
function curvedSpokes(n, r0, r1, w, x0, depth, sweep, steps = 6, bevel = 0.006) {
  const g = [];
  for (let i = 0; i < n; i++) {
    const t0 = (i / n) * TAU,
      L = [],
      Rr = [];
    for (let k = 0; k <= steps; k++) {
      const f = k / steps,
        r = r0 + (r1 - r0) * f,
        t = t0 + sweep * f * f,
        ww = (w * (1 - 0.3 * f)) / r / 2;
      L.push(polar(r, t - ww));
      Rr.push(polar(r, t + ww));
    }
    g.push(faceShape(polyShape([...L, ...Rr.reverse()]), x0, depth, bevel));
  }
  return g;
}

const DESIGNS = {
  // Brass Baron: antique artillery wheel, tall vintage ribbed tire with a thin brass pinstripe.
  steam: {
    tread: 'vintage',
    profile: 0.34,
    depth: 0.035,
    mats: {
      tire: 'rubber',
      side: 'side',
      tread: 'tread',
      rim: 'rim',
      accent: 'accent',
      inlay: 'inlay',
      bolt: 'bolt',
      cap: 'cap',
      center: 'center',
    },
    rubber: [0.06, 0.055, 0.05],
    side: [0.075, 0.07, 0.065],
    backplate: [0.1, 0.065, 0.04],
    build(P) {
      const o = {};
      const f = P.face;
      o.rim = [
        ringLathe(P.rr - 0.06, P.rr, f, 0.05),
        ...spokesRadial(12, P.rh, P.rr - 0.04, 0.085, 0.05, f - 0.01, 0.05),
      ];
      o.accent = [ringLathe(P.rh - 0.03, P.rh + 0.02, f + 0.02, 0.05)];
      o.bolt = [];
      if (!RACE)
        for (let i = 0; i < 12; i++)
          o.bolt.push(place(new THREE.SphereGeometry(0.018, 6, 4), f + 0.055, P.rr - 0.03, ((i + 0.5) / 12) * TAU));
      for (let i = 0; i < 6; i++) o.bolt.push(place(hexNut(0.026, 0.05), f + 0.08, P.rh - 0.075, (i / 6) * TAU));
      o.cap = [dome(P.rh - 0.11, 0.09, f + 0.07)];
      o.center = [dome(0.06, 0.04, f + 0.155)];
      o.stripe = { r0: P.rb + 0.36 * P.h, r1: P.rb + 0.4 * P.h, mat: 'accent' };
      return o;
    },
  },
  // Cardboardillac: dark recycled-rubber block tires, corrugated kraft hubcap held on with duct tape.
  paper: {
    tread: 'block',
    profile: 0.4,
    depth: 0.04,
    mats: {
      tire: 'Black recycled rubber',
      side: 'Charcoal rubber sidewall',
      tread: 'Black recycled rubber',
      rim: 'Dark cardboard layers',
      accent: 'Hand-painted red rim stripe',
      inlay: 'Corrugated kraft cardboard hubcap',
      bolt: 'Worn axle nut',
      cap: 'Corrugated kraft cardboard hubcap',
      center: 'Painted golden cardboard crown',
      tape: 'Dull silver duct tape',
    },
    rubber: [0.065, 0.065, 0.068],
    side: [0.085, 0.085, 0.088],
    build(P) {
      const o = {};
      const f = P.face;
      o.inlay = [discLathe(P.rr, f - 0.02, 0.03)];
      o.rim = []; // corrugation rings on the hubcap
      for (let k = 1; k <= 5; k++) {
        const r = P.rh + ((P.rr - P.rh) * k) / 6;
        o.rim.push(ringLathe(r - 0.012, r + 0.012, f + 0.012, 0.012));
      }
      o.accent = [ringLathe(P.rr - 0.035, P.rr + 0.01, f + 0.01, 0.022)];
      o.tape = []; // two crossed tape strips, slightly askew
      for (const t of [0.35, 0.35 + Math.PI / 2 + 0.12]) {
        const s = new THREE.Shape();
        const L = P.rr * 0.98,
          W = 0.075;
        const c = Math.cos(t),
          sn = Math.sin(t);
        const pts = [
          [-L, -W],
          [L, -W],
          [L, W],
          [-L, W],
        ].map(([u, v]) => [u * c - v * sn, u * sn + v * c]);
        o.tape.push(faceShape(polyShape(pts), f + 0.028, 0.008, 0.002));
      }
      o.bolt = [place(hexNut(0.05, 0.05), f + 0.06, 0, 0)];
      const crown = [];
      for (let i = 0; i <= 6; i++) {
        const x = -0.13 + (0.26 * i) / 6;
        crown.push([x, i % 2 ? 0.05 : 0.11]);
      }
      o.center = [faceShape(polyShape([[-0.13, -0.02], ...crown, [0.13, -0.02]]), f + 0.035, 0.015, 0.004)];
      o.center[0].translate(0, 0.17, 0);
      return o;
    },
  },
  // Pearl Cruiser: five scalloped shell-rib spokes in pearl, gold lip, teal dish, pearl whitewall tire.
  shell: {
    tread: 'touring',
    profile: 0.36,
    depth: 0.028,
    mats: {
      tire: 'rubber',
      side: 'rubber',
      tread: 'tread',
      rim: 'rim',
      accent: 'accent',
      inlay: 'inlay',
      bolt: 'bolt',
      cap: 'cap',
      center: 'center',
      wall: 'side',
    },
    rubber: [0.065, 0.07, 0.085],
    side: [0.78, 0.75, 0.8],
    treadRGB: [0.07, 0.08, 0.1],
    build(P) {
      const o = {};
      const f = P.face;
      o.rim = [ringLathe(P.rr - 0.035, P.rr + 0.02, f + 0.01, 0.04)];
      o.inlay = [ringLathe(P.rh, P.rr - 0.02, f - 0.04, 0.02)];
      o.accent = [];
      for (let i = 0; i < 5; i++) {
        // shell fan: each spoke is a widening scallop
        const t = (i / 5) * TAU,
          pts = [];
        for (let k = 0; k <= 8; k++) {
          const a = -0.16 + (0.32 * k) / 8;
          pts.push(polar(P.rr - 0.02 - 0.03 * Math.cos(a * 18), t + a));
        }
        o.accent.push(
          faceShape(
            polyShape([polar(P.rh - 0.01, t - 0.1), ...pts, polar(P.rh - 0.01, t + 0.1)]),
            f - 0.02,
            0.04,
            0.008,
          ),
        );
        for (let k = -1; k <= 1; k++)
          o.rim.push(
            faceShape(
              polyShape([
                polar(P.rh + 0.02, t + k * 0.05 - 0.008),
                polar(P.rr - 0.05, t + k * 0.11 - 0.008),
                polar(P.rr - 0.05, t + k * 0.11 + 0.008),
                polar(P.rh + 0.02, t + k * 0.05 + 0.008),
              ]),
              f + 0.02,
              0.012,
              0.003,
            ),
          );
      }
      o.bolt = [];
      for (let i = 0; i < 5; i++) o.bolt.push(place(hexNut(0.024, 0.04), f + 0.05, P.rh - 0.06, ((i + 0.5) / 5) * TAU));
      o.cap = [dome(P.rh - 0.03, 0.06, f + 0.03)];
      o.center = [new THREE.SphereGeometry(0.075, 14, 10).translate(f + 0.09, 0, 0)];
      o.wall = { r0: P.rb + 0.22 * P.h, r1: P.rb + 0.5 * P.h };
      return o;
    },
  },
  // Saucer Sprint: low-profile tire, deep-dish titanium turbine rim with curved blades and a cyan glow lip.
  ufo: {
    tread: 'lowpro',
    profile: 0.24,
    depth: 0.025,
    mats: {
      tire: 'Saucer low-profile tire: matte graphite',
      side: 'Saucer tire inner sidewall deep indigo',
      tread: 'Saucer V-cut outer tread',
      rim: 'Saucer brushed titanium rim',
      accent: 'Saucer rim illuminated cyan ring',
      inlay: 'Saucer rim violet ion ring',
      bolt: 'Saucer tiny dark hub rivets',
      cap: 'Saucer violet active hub rings',
      center: 'Saucer cyan energy core',
      hub: 'Saucer rotating capped axle titanium',
    },
    rubber: [0.055, 0.06, 0.08],
    side: [0.07, 0.075, 0.11],
    backplate: [0.04, 0.05, 0.12],
    treadRGB: [0.05, 0.055, 0.075],
    dish: 0.55,
    build(P) {
      const o = {};
      const f = P.face;
      o.rim = curvedSpokes(9, P.rh, P.rr, 0.08, f - 0.02, 0.035, 0.55);
      o.accent = [ringLathe(P.rr - 0.012, P.rr + 0.018, P.lip - 0.01, 0.02)];
      o.inlay = [ringLathe(P.rh + 0.04, P.rh + 0.065, f + 0.02, 0.012)];
      o.hub = [discLathe(P.rh, f - 0.03, 0.05)];
      o.bolt = [];
      for (let i = 0; i < 6; i++) o.bolt.push(place(hexNut(0.02, 0.04), f + 0.04, P.rh - 0.05, (i / 6) * TAU));
      o.cap = [ringLathe(0.07, 0.1, f + 0.03, 0.025)];
      o.center = [dome(0.07, 0.05, f + 0.04)];
      return o;
    },
  },
  // Shop Rod: five-spoke steel mag with exposed chrome lug nuts and a red pinstripe; drag slicks out back.
  shopping: {
    tread: 'runner',
    rearTread: 'slick',
    profile: 0.3,
    rearProfile: 0.42,
    depth: 0.03,
    mats: {
      tire: 'Shop Rod black drag rubber',
      side: 'Shop Rod charcoal sidewall',
      tread: 'Shop Rod heavy dark rubber tread',
      rim: 'Shop Rod perforated steel rim',
      accent: 'Shop Rod scratched red wheel trim',
      inlay: 'Shop Rod brushed aluminum hub',
      bolt: 'Shop Rod center wheel nut',
      cap: 'Shop Rod brushed aluminum hub',
      center: 'Shop Rod center wheel nut',
    },
    rubber: [0.055, 0.055, 0.058],
    side: [0.07, 0.07, 0.072],
    backplate: [0.07, 0.07, 0.08],
    build(P) {
      const o = {};
      const f = P.face;
      o.rim = [
        ringLathe(P.rr - 0.03, P.rr + 0.015, P.lip - 0.015, 0.03),
        ...spokesRadial(5, P.rh, P.rr - 0.02, 0.17, 0.11, f - 0.02, 0.05, 0.12),
      ];
      for (let i = 0; i < 5; i++) {
        // star webbing between spoke roots
        const t = ((i + 0.5) / 5) * TAU;
        o.rim.push(
          faceShape(
            polyShape([polar(P.rh - 0.01, t - 0.5), polar(P.rh + 0.07, t), polar(P.rh - 0.01, t + 0.5)]),
            f - 0.02,
            0.035,
          ),
        );
      }
      o.accent = [ringLathe(P.rr - 0.045, P.rr - 0.03, P.lip - 0.005, 0.01)];
      o.inlay = [discLathe(P.rh, f - 0.02, 0.06)];
      o.bolt = [];
      for (let i = 0; i < 5; i++) o.bolt.push(place(hexNut(0.03, 0.05), f + 0.07, P.rh - 0.06, ((i + 0.5) / 5) * TAU));
      o.center = [place(hexNut(0.05, 0.06), f + 0.08, 0, 0)];
      return o;
    },
  },
  // Storm Chaser: directional chevron tread on navy rubber, six split lightning spokes, gold lip.
  cloud: {
    tread: 'chevron',
    profile: 0.32,
    depth: 0.03,
    mats: {
      tire: 'rubber',
      side: 'side',
      tread: 'tread',
      rim: 'rim',
      accent: 'accent',
      inlay: 'inlay',
      bolt: 'bolt',
      cap: 'cap',
      center: 'center',
    },
    rubber: [0.045, 0.075, 0.15],
    side: [0.06, 0.11, 0.22],
    backplate: [0.03, 0.06, 0.13],
    treadRGB: [0.04, 0.07, 0.14],
    build(P) {
      const o = {};
      const f = P.face;
      o.accent = [ringLathe(P.rr - 0.02, P.rr + 0.02, P.lip - 0.01, 0.025)];
      o.rim = [];
      for (let i = 0; i < 6; i++) {
        // zig-zag bolt spoke
        const t = (i / 6) * TAU,
          a = P.rh,
          b = P.rr - 0.01,
          m1 = a + (b - a) * 0.45,
          m2 = a + (b - a) * 0.55,
          w = 0.045;
        const pts = [
          polar(a, t - w / a),
          polar(m2, t - 0.16 - w / m2),
          polar(m1, t + 0.1 - w / m1),
          polar(b, t - 0.06),
          polar(b, t + 0.06 + (2 * w) / b),
          polar(m1 + 0.05, t + 0.1 + w / m1),
          polar(m2 + 0.05, t - 0.16 + w / m2),
          polar(a, t + w / a),
        ];
        o.rim.push(faceShape(polyShape(pts), f - 0.02, 0.04, 0.006));
      }
      o.inlay = [discLathe(P.rh, f - 0.02, 0.05)];
      o.bolt = [];
      for (let i = 0; i < 6; i++)
        o.bolt.push(place(hexNut(0.022, 0.04), f + 0.055, P.rh - 0.055, ((i + 0.5) / 6) * TAU));
      o.cap = [ringLathe(0.09, 0.12, f + 0.03, 0.03)];
      o.center = [dome(0.09, 0.06, f + 0.035)];
      return o;
    },
  },
  // Ice Shark (2026-11-23): fat navy studded ice tires; frosted six-spoke snowflake rim, a glacier-blue glow ring
  // inside the lip and a hexagonal crystal core.
  iceshark: {
    tread: 'studded',
    profile: 0.38,
    depth: 0.045,
    studs: true,
    plainInside: true,
    mats: {
      tire: 'Ice Shark studded rubber',
      side: 'Ice Shark sidewall',
      tread: 'Ice Shark ice tread',
      rim: 'Ice Shark frost rim',
      accent: 'Ice Shark glacier glow',
      inlay: 'Ice Shark deep-ice hub',
      bolt: 'Ice Shark steel bolt',
      cap: 'Ice Shark frost hubcap',
      center: 'Ice Shark crystal core',
      stud: 'Ice Shark carbide stud',
    },
    rubber: [0.03, 0.045, 0.07],
    side: [0.045, 0.065, 0.1],
    backplate: [0.05, 0.09, 0.16],
    treadRGB: [0.035, 0.05, 0.075],
    palette: {
      rim: { rgb: [0.9, 0.95, 1], metal: 0.25, rough: 0.35 },
      accent: { rgb: [0.3, 0.82, 1], emissive: [0.08, 0.5, 0.95], rough: 0.3 },
      inlay: { rgb: [0.06, 0.2, 0.48], metal: 0.4, rough: 0.4 },
      bolt: { rgb: [0.75, 0.78, 0.83], metal: 0.9, rough: 0.3 },
      cap: { rgb: [0.9, 0.96, 1], metal: 0.3, rough: 0.22 },
      center: { rgb: [0.55, 0.9, 1], emissive: [0.2, 0.65, 1], rough: 0.12 },
      stud: { rgb: [0.78, 0.82, 0.88], metal: 1, rough: 0.22 },
    },
    build(P) {
      const o = {};
      const f = P.face;
      o.inlay = [discLathe(P.rh, f - 0.02, 0.05)];
      o.rim = [
        ringLathe(P.rr - 0.05, P.rr + 0.015, P.lip - 0.012, 0.035),
        ...spokesRadial(6, P.rh, P.rr - 0.03, 0.09, 0.055, f - 0.02, 0.045),
      ];
      for (let i = 0; i < 6; i++) {
        // snowflake branches: a pair on each spoke, leaning outwards
        const t = (i / 6) * TAU,
          u = [Math.cos(t), Math.sin(t)],
          n = [-Math.sin(t), Math.cos(t)];
        for (const [rm, len] of [
          [P.rh + (P.rr - P.rh) * 0.42, 0.13],
          [P.rh + (P.rr - P.rh) * 0.7, 0.08],
        ])
          for (const s of [-1, 1]) {
            const a = [u[0] * rm, u[1] * rm],
              c = Math.cos(0.85),
              sn = Math.sin(0.85) * s;
            const dir = [u[0] * c + n[0] * sn, u[1] * c + n[1] * sn];
            o.rim.push(faceShape(bar(a, [a[0] + dir[0] * len, a[1] + dir[1] * len], 0.044, 0.03), f - 0.015, 0.04, 0));
          }
      }
      o.accent = [ringLathe(P.rr - 0.068, P.rr - 0.05, P.lip - 0.004, 0.012)];
      o.bolt = [];
      for (let i = 0; i < 6; i++)
        o.bolt.push(place(hexNut(0.024, 0.045), f + 0.05, P.rh - 0.055, ((i + 0.5) / 6) * TAU));
      o.cap = [dome(P.rh - 0.05, 0.07, f + 0.03)];
      const hex = [];
      for (let i = 0; i < 6; i++) hex.push(polar(0.075, (i / 6) * TAU));
      o.center = [faceShape(polyShape(hex), f + 0.085, 0.03, 0)];
      return o;
    },
  },
  // Time Machine (2026-11-23): brushed stainless turbine wheel (curved blades with dark slots between), a cyan flux
  // ring round the hub and a neon stripe on the sidewall, an orange plutonium core under a three-arm emblem.
  timemachine: {
    tread: 'herring',
    profile: 0.3,
    depth: 0.028,
    dish: 0.62,
    plainInside: true,
    mats: {
      tire: 'Time Machine rubber',
      side: 'Time Machine sidewall',
      tread: 'Time Machine tread',
      rim: 'Time Machine turbine rim',
      accent: 'Time Machine flux glow',
      inlay: 'Time Machine slot shadow',
      bolt: 'Time Machine chrome nut',
      cap: 'Time Machine chrome hubcap',
      center: 'Time Machine plutonium core',
    },
    rubber: [0.045, 0.045, 0.05],
    side: [0.06, 0.06, 0.066],
    backplate: [0.06, 0.06, 0.07],
    palette: {
      rim: { rgb: [0.82, 0.84, 0.88], metal: 0.6, rough: 0.3 },
      accent: { rgb: [0.2, 0.85, 1], emissive: [0.08, 0.6, 1], rough: 0.3 },
      inlay: { rgb: [0.03, 0.03, 0.035], metal: 0.3, rough: 0.6 },
      bolt: { rgb: [0.85, 0.86, 0.9], metal: 1, rough: 0.2 },
      cap: { rgb: [0.8, 0.82, 0.86], metal: 0.9, rough: 0.18 },
      center: { rgb: [1, 0.5, 0.1], emissive: [1, 0.38, 0.04], rough: 0.25 },
    },
    build(P) {
      const o = {};
      const f = P.face;
      o.rim = [
        discLathe(P.rr, f - 0.03, 0.03),
        ringLathe(P.rr - 0.035, P.rr + 0.015, P.lip - 0.012, 0.03),
        ...curvedSpokes(10, P.rh + 0.03, P.rr - 0.035, 0.05, f - 0.005, 0.022, 0.42, RACE ? 3 : 5, 0),
      ];
      o.inlay = RACE
        ? []
        : curvedSpokes(10, P.rh + 0.05, P.rr - 0.05, 0.035, f - 0.006, 0.012, 0.42, 4, 0).map((g) =>
            g.rotateX(Math.PI / 10),
          );
      o.accent = [ringLathe(P.rh - 0.01, P.rh + 0.022, f + 0.012, 0.02)];
      o.bolt = [];
      if (!RACE)
        for (let i = 0; i < 5; i++)
          o.bolt.push(place(hexNut(0.022, 0.04), f + 0.04, P.rh - 0.06, ((i + 0.5) / 5) * TAU));
      o.cap = [dome(P.rh - 0.03, 0.045, f + 0.015)];
      // A clock: the glowing core is the dial, chrome hands set to ten past ten, a pin in the middle.
      o.center = [dome(0.085, 0.03, f + 0.052)];
      o.bolt.push(
        faceShape(bar([0, 0], polar(0.075, 0.55), 0.024, 0.014), f + 0.08, 0.012, 0),
        faceShape(bar([0, 0], polar(0.055, 2.5), 0.028, 0.018), f + 0.08, 0.012, 0),
        dome(0.018, 0.012, f + 0.09),
      );
      o.stripe = { r0: P.rb + 0.44 * P.h, r1: P.rb + 0.52 * P.h, mat: 'accent' };
      return o;
    },
  },
  // SuiCart (2026-11-23): racing slicks (narrow front, fat rear) with a Sui-blue sidewall band; Sui-blue six-spoke
  // mag with a white lip, carbon hub, three-nut racing hub and a Sui droplet on the cap. Since 2026-11-24 the spokes
  // on a grid in the wheel face, with thin gaps between them; the rest of the rim is unchanged.
  suicart: {
    tread: 'slick',
    rearTread: 'slick',
    profile: 0.34,
    rearProfile: 0.4,
    depth: 0,
    treadRough: 0.5,
    plainInside: true,
    mats: {
      tire: 'SuiCart racing slick',
      side: 'SuiCart sidewall',
      tread: 'SuiCart slick crown',
      rim: 'SuiCart sui-blue rim',
      accent: 'SuiCart white lip',
      inlay: 'SuiCart carbon hub',
      bolt: 'SuiCart titanium nut',
      cap: 'SuiCart pearl hubcap',
      center: 'SuiCart droplet emblem',
      wall: 'SuiCart sidewall band',
    },
    rubber: [0.028, 0.028, 0.032],
    side: [0.04, 0.04, 0.046],
    backplate: [0.03, 0.05, 0.1],
    treadRGB: [0.03, 0.03, 0.035],
    palette: {
      rim: { rgb: [0.05, 0.3, 1], metal: 0.5, rough: 0.28 },
      accent: { rgb: [0.9, 0.92, 0.95], metal: 0.2, rough: 0.3 },
      inlay: { rgb: [0.03, 0.035, 0.045], metal: 0.2, rough: 0.35 },
      bolt: { rgb: [0.7, 0.72, 0.76], metal: 1, rough: 0.3 },
      cap: { rgb: [0.93, 0.95, 0.98], metal: 0.2, rough: 0.3 },
      center: { rgb: [0.074, 0.36, 1], emissive: [0.02, 0.12, 0.4], rough: 0.25 },
      wall: { rgb: [0.074, 0.36, 1], rough: 0.5 },
    },
    build(P) {
      const o = {};
      const f = P.face;
      o.inlay = [discLathe(P.rh, f - 0.02, 0.05)];
      o.rim = [ringLathe(P.rr - 0.04, P.rr + 0.012, P.lip - 0.015, 0.03)];
      {
        // pixel spokes: grid blocks whose centre lies within one block of a spoke line, so each spoke is a solid
        // staircase about two blocks wide
        const c = 0.058,
          gap = 0.007,
          r0 = P.rh - 0.02,
          r1 = P.rr - 0.03,
          N = Math.ceil(r1 / c);
        for (let iy = -N; iy < N; iy++)
          for (let iz = -N; iz < N; iz++) {
            const y = (iy + 0.5) * c,
              z = (iz + 0.5) * c,
              d = Math.hypot(y, z);
            if (d < r0 || d > r1) continue;
            for (let k = 0; k < 6; k++) {
              const t = (k / 6) * TAU,
                along = y * Math.cos(t) + z * Math.sin(t),
                across = -y * Math.sin(t) + z * Math.cos(t);
              if (along > 0 && Math.abs(across) <= c) {
                const g = new THREE.BoxGeometry(0.045, c - gap, c - gap);
                g.translate(f - 0.02 + 0.0225, y, z);
                o.rim.push(g);
                break;
              }
            }
          }
      }
      o.accent = [ringLathe(P.rr - 0.01, P.rr + 0.022, P.lip - 0.004, 0.02)];
      o.bolt = [];
      for (let i = 0; i < 3; i++)
        o.bolt.push(place(hexNut(0.028, 0.045), f + 0.05, P.rh - 0.07, ((i + 0.5) / 3) * TAU));
      o.cap = [dome(P.rh - 0.07, 0.04, f + 0.035)];
      const drop = []; // Sui droplet: a round base rising to a point
      for (let k = 0; k <= 16; k++) {
        const a = -Math.PI / 6 + (k / 16) * ((Math.PI * 4) / 3);
        drop.push([0.045 * Math.cos(a + Math.PI / 2 + Math.PI), -0.012 + 0.045 * Math.sin(a + Math.PI / 2 + Math.PI)]);
      }
      o.center = [faceShape(polyShape([[0, 0.085], ...drop].map(([u, v]) => [u * 1.4, v * 1.4])), f + 0.07, 0.016, 0)];
      o.wall = { r0: P.rb + 0.3 * P.h, r1: P.rb + 0.46 * P.h };
      return o;
    },
  },
};
const STYLE_BY_FILE = {
  'brass-baron-wheels.glb': 'steam',
  'cardboardillac-wheels.glb': 'paper',
  'pearl-roadster-wheels.glb': 'shell',
  'saucer-sprint-wheels.glb': 'ufo',
  'shop-rod-wheels.glb': 'shopping',
  'storm-chaser-wheels.glb': 'cloud',
  'ice-shark-wheels.glb': 'iceshark',
  'time-machine-wheels.glb': 'timemachine',
  'suicart-wheels.glb': 'suicart',
};

function buildWheel(D, R, hw, rear, { skin = -1 } = {}) {
  // Work in normalized units (outer radius 1), scale at the end.
  const k = 1 / R,
    H = hw * k;
  const prof = rear && D.rearProfile ? D.rearProfile : D.profile;
  const treadKind = rear && D.rearTread ? D.rearTread : D.tread;
  const d = treadKind === 'slick' ? 0 : D.depth;
  const rb = 1 - prof,
    h = 1 - rb;
  const lip = 0.8 * H,
    face = (D.dish ?? 0.7) * H;
  // Inner half-width as a fraction of the outer one, from where the body skin sits (skin: -1 inner face .. 0 axle plane).
  const hin = Math.max(0.55, Math.min(1, 0.3 - skin));
  const dropBelow = ((skin + 0.1) * H) / hin; // tread blocks centred inboard of this end up buried in the body
  const P = { rb, h, rr: rb - 0.05, rh: 0.17 + 0.05 * (1 - prof), face, lip, H };
  const g = {};
  const push = (m, list) => {
    if (!list?.length) return;
    (g[m] ??= []).push(...list);
  };
  const tp = tireProfile(H, rb, 1 - d);
  push('tire', [lathe(tp)]);
  if (d > 0) push('tread', tread(treadKind, H, 1, d, dropBelow));
  if (D.studs && !RACE) push('stud', iceStuds(H, 1, d, dropBelow));
  else
    push('tread', [
      lathe(
        [
          [0.7 * H, 1.003],
          [0, 1.006],
          [-0.7 * H, 1.003],
        ].reverse(),
      ),
    ]); // slick: satin crown
  // Sidewall rib near the bead + rim protector ring (both faces).
  if (!RACE) push('side', sidewallBand(tp, rb + 0.04 * h, rb + 0.16 * h, 0.008));
  push('side', [
    lathe([
      [0.25 * H, rb - 0.02],
      [0.25 * H, P.rh * 0.6],
      [-0.25 * H, P.rh * 0.6],
      [-0.25 * H, rb - 0.02],
    ]),
  ]); // dark barrel
  // Solid dark backplate behind the spokes, so gaps in the rim show a brake plate, not the car's insides.
  push('backplate', both(discLathe(P.rb - 0.03, 0.3 * H, 0.02))); // reaches past the barrel wall: no see-through ring
  // Rim barrel: outer flange over the bead, lip, then barrel walls in to the face.
  const barrel = [
    [lip + 0.02, rb + 0.02],
    [lip + 0.03, rb],
    [lip + 0.02, rb - 0.03],
    [lip - 0.02, rb - 0.04],
    [face, rb - 0.05],
    [0.3 * H, rb - 0.055],
  ];
  const parts = D.build({ ...P });
  push(D.mats.rim ? 'rim' : 'rim', both(lathe(barrel)));
  for (const key of Object.keys(parts)) {
    const v = parts[key];
    // plainInside (the three karts added 2026-11-23): nuts, caps and emblems only on the outer face. The inner face
    // sits against the body where nobody sees it; it keeps its spokes, lip and brake plate.
    // In races (--race) their inner face keeps only the barrel and brake plate.
    if (Array.isArray(v))
      push(key, D.plainInside && (RACE || ['bolt', 'cap', 'center'].includes(key)) ? v : v.flatMap(both));
  }
  // A thin painted band needs only a couple of rings of vertices (plainInside designs; the six keep theirs).
  const bandSteps = D.plainInside ? 2 : 6;
  if (parts.stripe) push(parts.stripe.mat, sidewallBand(tp, parts.stripe.r0, parts.stripe.r1, 0.006, bandSteps));
  if (parts.wall) push('wall', sidewallBand(tp, parts.wall.r0, parts.wall.r1, 0.006, bandSteps));
  // Valve stem on one face.
  if (!RACE) push('bolt', [place(cyl(0.012, 0.06, 8), lip - 0.03, rb - 0.06, 0.7, 0, 0)]);
  // Merge per material and scale to real size.
  const out = {};
  for (const [m, list] of Object.entries(g)) {
    const flat = list.map((x) => {
      const y = x.index ? x.toNonIndexed() : x.clone();
      for (const a of Object.keys(y.attributes)) if (a !== 'position' && a !== 'normal') y.deleteAttribute(a);
      if (!y.attributes.normal) y.computeVertexNormals();
      return y;
    });
    let merged = mergeGeometries(flat, false);
    merged = mergeVertices(merged, 1e-5);
    {
      // squeeze the inner half (x < 0) and keep normals correct for that non-uniform scale
      const p = merged.attributes.position,
        n = merged.attributes.normal;
      for (let i = 0; i < p.count; i++)
        if (p.getX(i) < 0) {
          p.setX(i, p.getX(i) * hin);
          const nx = n.getX(i) / hin,
            ny = n.getY(i),
            nz = n.getZ(i),
            l = Math.hypot(nx, ny, nz) || 1;
          n.setXYZ(i, nx / l, ny / l, nz / l);
        }
    }
    merged.scale(R, R, R);
    out[m] = merged;
  }
  // Clamp to the original bounding box so fit/radius never change.
  return out;
}

function matByName(doc, name) {
  return doc
    .getRoot()
    .listMaterials()
    .find((m) => m.getName() === name);
}
function setRubber(mat, rgb, rough) {
  if (mat && rgb) {
    mat.setBaseColorFactor([...rgb, 1]);
    mat.setMetallicFactor(0);
    mat.setRoughnessFactor(rough);
  }
}

for (const [file, style] of Object.entries(STYLE_BY_FILE)) {
  if (ONLY && !ONLY.has(file)) continue;
  const doc = await io.read(join(models, file));
  const D = DESIGNS[style];
  const buf = doc.getRoot().listBuffers()[0];
  const { body, frames } = wheelFrames(doc);
  const skin = { F: skinPosition(body, frames, false), R: skinPosition(body, frames, true) };
  const meshes = new Map(); // "F+" / "F-" / "R+" / "R-" (axle, outer face direction) -> mesh
  let tris = 0;
  const mats = doc.getRoot().listMaterials();
  const backplate =
    mats.find((x) => x.getName() === style + ' brake backplate') ??
    doc
      .createMaterial(style + ' brake backplate')
      .setBaseColorFactor([...(D.backplate ?? [0.06, 0.06, 0.07]), 1])
      .setMetallicFactor(0.6)
      .setRoughnessFactor(0.55)
      .setDoubleSided(true);
  for (const f of frames) {
    const node = f.node,
      oldMesh = node.getMesh();
    const sign = RACE ? 1 : f.outSign; // race wheels are mirrored with node scale instead
    const key = (f.rear ? 'R' : 'F') + (sign > 0 ? '+' : '-');
    if (!meshes.has(key)) {
      // Resolve material names: generic keys map to "<prefix> rubber" style names.
      const find = (k) => {
        if (k === 'backplate') return backplate;
        const m = findMaterial(k);
        if (m && D.palette) m.setDoubleSided(true); // a re-run over a kart built before the double-sided fix
        return m;
      };
      const findMaterial = (k) => {
        const want = D.mats[k] ?? k;
        const used = new Set(
          oldMesh
            .listPrimitives()
            .map((p) => p.getMaterial())
            .filter(Boolean),
        );
        return (
          [...used].find((x) => x.getName() === want) ??
          [...used].find((x) =>
            x
              .getName()
              ?.toLowerCase()
              .endsWith(' ' + want),
          ) ??
          [...used].find((x) => k === 'cap' && /outer cap/i.test(x.getName())) ??
          [...used].find((x) => k === 'center' && /inlaid center/i.test(x.getName())) ??
          mats.find((x) => x.getName() === want) ??
          fromPalette(k, want)
        );
      };
      // Karts rigged by scripts/rig-new-kart.mjs have no wheel materials yet: make them from the design's palette.
      const fromPalette = (k, want) => {
        if (!D.palette || !D.mats[k]) return undefined;
        const p = D.palette[k] ?? { rgb: D.rubber, rough: 0.7 };
        // Double-sided like the six karts' wheel materials: some lathe profiles wind inward, and with back faces
        // culled those tires showed see-through holes.
        const m = doc
          .createMaterial(want)
          .setBaseColorFactor([...p.rgb, 1])
          .setMetallicFactor(p.metal ?? 0)
          .setRoughnessFactor(p.rough ?? 0.6)
          .setDoubleSided(true);
        if (p.emissive) m.setEmissiveFactor(p.emissive);
        mats.push(m);
        return m;
      };
      const geo = buildWheel(D, f.R, f.hw, f.rear, { skin: skin[f.rear ? 'R' : 'F'] });
      const newMesh = doc.createMesh(node.getName() + '_' + key);
      for (const [k, g0] of Object.entries(geo)) {
        const mat = find(k);
        if (!mat) throw new Error(`${file}: no material for ${k}`);
        const g = sign > 0 ? g0 : mergeVertices(mirrorX(g0), 1e-6);
        const pos = doc
          .createAccessor()
          .setType('VEC3')
          .setArray(new Float32Array(g.attributes.position.array))
          .setBuffer(buf);
        const nrm = doc
          .createAccessor()
          .setType('VEC3')
          .setArray(new Float32Array(g.attributes.normal.array))
          .setBuffer(buf);
        const ia = g.index.array;
        const idx = doc
          .createAccessor()
          .setType('SCALAR')
          .setArray(ia.length && Math.max(...ia) > 65535 ? new Uint32Array(ia) : new Uint16Array(ia))
          .setBuffer(buf);
        tris += ia.length / 3;
        newMesh.addPrimitive(
          doc
            .createPrimitive()
            .setAttribute('POSITION', pos)
            .setAttribute('NORMAL', nrm)
            .setIndices(idx)
            .setMaterial(mat),
        );
      }
      // Realistic rubber: near-black with only a hint of the kart's tint.
      setRubber(find('tire'), D.rubber, 0.72);
      setRubber(find('tread'), D.treadRGB ?? D.rubber, D.treadRough ?? 0.8);
      if (D.side) {
        const sm = find('side');
        if (sm && sm !== find('tire')) setRubber(sm, D.side, 0.62);
      }
      if (style === 'shell') setRubber(find('wall'), D.side, 0.45);
      meshes.set(key, newMesh);
    }
    node.setMesh(meshes.get(key));
    if (!node.getExtras().rebuiltRadius)
      node.setExtras({
        ...node.getExtras(),
        rebuiltRadius: f.R,
        rebuiltHalfWidth: f.hw,
        wheelDesign: 'rebuild-kart-wheels.mjs:' + style,
      });
  }
  console.log(`  body skin (F/R, -1 inner face..0 axle plane): ${skin.F.toFixed(2)} / ${skin.R.toFixed(2)}`);
  if (RACE) {
    // Keep only one front and one rear wheel mesh; the game attaches them to the full model's pivots.
    const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    for (const c of scene.listChildren()) scene.removeChild(c);
    for (const f of frames) {
      // outer face is +X in the mesh; node scale -1 mirrors the left wheels
      scene.addChild(
        doc
          .createNode('race_' + f.name)
          .setMesh(meshes.get((f.rear ? 'R' : 'F') + '+'))
          .setScale([f.outSign, 1, 1]),
      );
    }
    await doc.transform(prune());
    mkdirSync(join(models, 'race-wheels'), { recursive: true });
    await io.write(join(models, 'race-wheels', file), doc);
    console.log(`race-wheels/${file}: ${style}, ${Math.round(tris / 2)} tris per wheel`);
    continue;
  }
  await doc.transform(prune());
  await io.write(join(models, file), doc);
  console.log(`${file}: ${style}, ${Math.round(tris / (RACE ? 2 : 4))} tris per wheel`);
}
