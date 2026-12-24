import * as THREE from 'three';
import * as L from './layout.ts';
import { standIn, splitClam, type ClamHalves, type PropName } from './props.ts';
import { mergeAll, tint, sweep, latheMod } from './geometry.ts';
import { underwater, U, PALETTE, type Materials } from './materials.ts';

/** Visuals driven *only* by the pure motion functions in layout.ts. */
export type HazardVisuals = { group: THREE.Group; update(t: number): void };

function partsMesh(name: PropName, m: Materials, override?: THREE.Object3D): THREE.Object3D {
  if (override) return override.clone(true);
  const g = new THREE.Group();
  for (const p of standIn(name, m)) g.add(new THREE.Mesh(p.geo, p.mat));
  return g;
}

export function buildHazards(m: Materials, overrides: Map<PropName, THREE.Object3D>): HazardVisuals {
  const group = new THREE.Group();
  group.name = 'hazards';
  const updaters: Array<(t: number) => void> = [];

  // urchin glow material (pulse)
  const urchinGlow = new THREE.MeshBasicMaterial({
    color: 0xd07bff,
    transparent: true,
    opacity: 0.4,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  for (const h of L.HAZARDS) {
    if (h.kind === 'urchin') {
      const o = partsMesh('sea-urchin', m, overrides.get('sea-urchin'));
      // GLB/stand-in is 2 m wide: diameter = 2 x collision radius (visual == collider)
      const s = h.radius;
      o.scale.setScalar(s);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(1.25, 16, 12), urchinGlow);
      halo.position.y = 0.75;
      o.add(halo);
      // warning ring painted on the road
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.3, 1.55, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffd257, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      ring.position.y = 0.03;
      o.add(ring);
      const p0 = L.pointAt(h.s, h.lateral);
      o.position.set(p0.x, p0.y, p0.z);
      o.rotation.y = h.s;
      group.add(o);
      updaters.push((t) => {
        const b = L.hazardBodies(h, t)[0];
        const k = 1 + b.phase01 * 0.06;
        halo.scale.setScalar(k);
        (halo.material as THREE.MeshBasicMaterial).opacity = 0.18 + b.phase01 * 0.17;
      });
    } else if (h.kind === 'clam-gate') {
      // Two giant clams, one per road edge; their upper shells hinge open as the gate "opens".
      const hw = L.halfWidthAt(h.s);
      const f = L.sample(h.s);
      for (const side of [-1, 1] as const) {
        const root = new THREE.Group();
        const pivot = new THREE.Group();
        const lower = new THREE.Group(),
          upper = new THREE.Group();
        let glbHinge: ClamHalves | null = null;
        let clamFront = 2.9;
        const ov = overrides.get('giant-clam');
        // hinges at the back; falls back to the procedural clam if the GLB
        // can't be split.
        const halves = ov ? splitClam(ov.clone(true)) : null;
        if (halves) {
          lower.add(halves.base);
          halves.lid.position.copy(halves.hinge).negate();
          upper.add(halves.lid);
          glbHinge = halves;
          clamFront = new THREE.Box3().setFromObject(halves.base).max.z;
        } else {
          const shellGeo = standIn('giant-clam', m)[0].geo;
          const low = new THREE.Mesh(shellGeo, m.pearlV);
          low.scale.set(1, -0.6, 1);
          low.position.y = 0.9;
          lower.add(low);
          const up = new THREE.Mesh(shellGeo, m.pearlV);
          up.scale.set(1, 0.75, 1);
          upper.add(up);
          // pearl + glowing mantle lip
          const pearl = new THREE.Mesh(tint(new THREE.SphereGeometry(0.9, 20, 14), PALETTE.pearl), m.pearlV);
          pearl.position.set(0, 1.3, 0.4);
          lower.add(pearl);
          const lip = new THREE.Mesh(
            tint(new THREE.TorusGeometry(2.6, 0.16, 8, 40), new THREE.Color(1.0, 0.45, 0.9)),
            m.glowV,
          );
          lip.rotation.x = Math.PI / 2;
          lip.position.y = 0.95;
          lip.scale.set(1, 0.85, 1);
          lower.add(lip);
        }
        if (glbHinge) pivot.position.copy(glbHinge.hinge);
        else {
          pivot.position.set(0, 0.95, -2.2);
          upper.position.set(0, 0, 2.2);
        }
        pivot.add(upper);
        root.add(lower, pivot);
        group.add(root);
        updaters.push((t) => {
          const r = L.clamReach(h, t);
          const reach = side < 0 ? r.left : r.right;
          // the clam slides from its alcove: its inner lip sits at hw - reach
          const lat = side * (hw - reach + clamFront);
          root.position.set(f.x + f.rx * lat, f.y, f.z + f.rz * lat);
          root.rotation.y = Math.atan2(f.rx, f.rz) * 1 + (side > 0 ? Math.PI : 0);
          const c = L.clamClosure(h, t);
          // open when retracted, snapping shut as it closes
          pivot.rotation.x = glbHinge ? glbHinge.closeAngle * c : -(1 - c) * 0.9 - 0.05;
        });
      }
    } else {
      // jellyfish: translucent bell + glowing inner + tentacle ribbons
      const root = new THREE.Group();
      const ov = overrides.get('jellyfish');
      if (ov) {
        const c = ov.clone(true);
        c.traverse((o) => {
          const mm = o as THREE.Mesh;
          if (!mm.isMesh) return;
          const src = mm.material as THREE.MeshStandardMaterial;
          const jm = new THREE.MeshPhysicalMaterial({
            map: src.map,
            color: 0xffc8f4,
            emissive: 0xc04cff,
            emissiveMap: src.map,
            emissiveIntensity: 0.9,
            roughness: 0.2,
            transparent: true,
            opacity: 0.72,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          underwater(jm, {
            caustics: 0,
            noShade: true,
            key: 'jellyglb',
            fragmentLight: `vec3 vd = normalize(vCW - cameraPosition); float fr = pow(1.0 - abs(dot(vd, wN)), 2.0); outgoingLight += vec3(1.0,0.6,1.0)*fr*0.9; diffuseColor.a = 0.45 + fr*0.5;`,
          });
          mm.material = jm;
          mm.renderOrder = 7;
        });
        c.scale.multiplyScalar(h.radius / 1.2);
        root.add(c);
      } else {
        const bellGeo = latheMod(
          [
            [0, 1.0],
            [0.6, 0.95],
            [1.0, 0.7],
            [1.15, 0.3],
            [1.05, 0.12],
            [0.85, 0.2],
            [0, 0.4],
          ],
          28,
          (a) => 1 + 0.05 * Math.sin(a * 8),
        );
        const bellMat = new THREE.MeshPhysicalMaterial({
          color: 0xff9be9,
          emissive: 0xc04cff,
          emissiveIntensity: 0.55,
          roughness: 0.15,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          side: THREE.DoubleSide,
          clearcoat: 1,
        });
        underwater(bellMat, {
          caustics: 0,
          noShade: true,
          key: 'jelly',
          fragmentLight: `vec3 vd = normalize(vCW - cameraPosition); float fr = pow(1.0 - abs(dot(vd, wN)), 2.0); outgoingLight += vec3(1.0,0.6,1.0)*fr*0.8; diffuseColor.a = 0.35 + fr*0.5;`,
        });
        const bell = new THREE.Mesh(bellGeo, bellMat);
        bell.scale.setScalar(1.25);
        bell.position.y = 0.6;
        bell.renderOrder = 7;
        root.add(bell);
        const core = new THREE.Mesh(
          tint(new THREE.SphereGeometry(0.55, 14, 10), new THREE.Color(1.1, 0.7, 1.4)),
          m.glowV,
        );
        core.position.y = 1.2;
        core.scale.set(1, 0.6, 1);
        root.add(core);
        // tentacles: thin ribbons
        const tents: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2,
            rr = 0.85;
          const pts = Array.from(
            { length: 8 },
            (_, k) =>
              new THREE.Vector3(Math.cos(a) * rr * (1 - k * 0.05), 0.75 - k * 0.42, Math.sin(a) * rr * (1 - k * 0.05)),
          );
          tents.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.045, 4, false));
        }
        const tentMat = underwater(
          new THREE.MeshBasicMaterial({ color: 0xffc4f4, transparent: true, opacity: 0.7, depthWrite: false }),
          {
            caustics: 0,
            noShade: true,
            key: 'tent',
            vertexBody:
              'transformed.x += sin(uTime*2.2 + position.y*2.0 + position.z) * 0.18 * (0.75 - position.y); transformed.z += cos(uTime*1.9 + position.y*2.0 + position.x) * 0.18 * (0.75 - position.y);',
          },
        );
        root.add(new THREE.Mesh(mergeAll(tents)!, tentMat));
        // soft ground glow
        const glowDisc = new THREE.Mesh(
          new THREE.CircleGeometry(2.6, 24).rotateX(-Math.PI / 2),
          new THREE.MeshBasicMaterial({
            color: 0x9a3fd0,
            map: null,
            transparent: true,
            opacity: 0.12,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        glowDisc.name = 'jelly-shadow';
        group.add(glowDisc);
        updaters.push((t) => {
          const b = L.hazardBodies(h, t)[0];
          const n = L.nearest(b.x, b.z, h.s);
          glowDisc.position.set(b.x, n.y + 0.04, b.z);
          bell.scale.set(
            1.25 * (1 + 0.06 * Math.sin(t * 3)),
            1.25 * (1 - 0.08 * Math.sin(t * 3)),
            1.25 * (1 + 0.06 * Math.sin(t * 3)),
          );
        });
      }
      group.add(root);
      updaters.push((t) => {
        const b = L.hazardBodies(h, t)[0];
        root.position.set(b.x, b.y - 1.2, b.z);
      });
    }
  }

  // ---- Tidal current boost strips: flowing chevrons ----
  const boostMat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying vec2 vUv;
      void main(){
        // u: across (0..1), v: metres along
        float x = abs(vUv.x - 0.5) * 2.0;
        float ch = fract(vUv.y * 0.28 - x * 0.35 - uTime * 1.6);
        float band = smoothstep(0.0, 0.08, ch) * (1.0 - smoothstep(0.38, 0.5, ch));
        float edge = smoothstep(1.0, 0.86, x);
        float flow = 0.5 + 0.5 * sin(vUv.y * 0.9 - uTime * 6.0 + x * 3.0);
        vec3 c = mix(vec3(0.05, 0.55, 0.85), vec3(0.45, 1.0, 0.95), band);
        c += vec3(0.6, 1.0, 1.0) * band * 0.6 + vec3(0.1, 0.3, 0.35) * flow * 0.3;
        float a = edge * (0.45 + band * 0.55);
        gl_FragColor = vec4(c * a * 1.3, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  for (const b of L.BOOST_STRIPS) {
    const lat0 = b.lateralMin,
      lat1 = b.lateralMax;
    const g = sweep({
      s0: b.s0,
      s1: b.s1,
      step: 1,
      profile: [
        [lat0, 0.03],
        [lat1, 0.03],
      ],
      side: 0,
      uScale: lat1 - lat0,
      vScale: 1,
    });
    // remap u to 0..1 across, v = metres
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) - b.s0);
    const mesh = new THREE.Mesh(g, boostMat);
    mesh.renderOrder = 3;
    group.add(mesh);
  }

  // ---- Start / finish checker line ----
  {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 16; col++) {
        ctx.fillStyle = (row + col) % 2 ? '#fff8ec' : '#173049';
        ctx.fillRect(col * 32, row * 32, 32, 32);
      }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const hw = L.halfWidthAt(L.START_S);
    const g = sweep({
      s0: L.START_S - 1,
      s1: L.START_S + 1,
      step: 1,
      profile: [
        [-hw, 0.02],
        [hw, 0.02],
      ],
      side: 0,
      uScale: 2 * hw,
      vScale: 2,
    });
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), (uv.getY(i) * 2 - (L.START_S - 1)) / 2);
    const mat = underwater(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.5,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
      { caustics: 0.8, key: 'finish' },
    );
    group.add(new THREE.Mesh(g, mat));
    // grid boxes
    const boxMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const boxes: THREE.BufferGeometry[] = [];
    for (const slot of L.START_GRID) {
      for (const [a, bb] of [
        [-1.7, -1.4],
        [1.4, 1.7],
      ] as const)
        boxes.push(
          sweep({
            s0: slot.s - 2.4,
            s1: slot.s + 2.2,
            step: 1,
            profile: [
              [slot.lateral + a, 0.025],
              [slot.lateral + bb, 0.025],
            ],
            side: 0,
          }),
        );
      boxes.push(
        sweep({
          s0: slot.s + 1.9,
          s1: slot.s + 2.2,
          step: 0.3,
          profile: [
            [slot.lateral - 1.7, 0.025],
            [slot.lateral + 1.7, 0.025],
          ],
          side: 0,
        }),
      );
    }
    group.add(new THREE.Mesh(mergeAll(boxes)!, boxMat));
  }

  return {
    group,
    update(t) {
      for (const u of updaters) u(t);
    },
  };
}
