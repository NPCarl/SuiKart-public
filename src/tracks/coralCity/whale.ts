import * as THREE from 'three';
import { mergeAll, tint } from './geometry.ts';
import { underwater, type Materials } from './materials.ts';
import { WHALE_LENGTH, WHALE_WIDTH, whaleAt } from './whalePath.ts';

export type WhaleVisual = { group: THREE.Group; update(t: number): void; procedural: boolean };

/**
 * Procedural stand-in whale (local +Z = nose, Y up, centred on its middle).
 * One merged mesh with vertex colours (slate back, pale belly); the tail and flukes beat
 * up and down in the vertex shader, so it needs no skeleton.
 */
function proceduralWhale(): THREE.Object3D {
  const L = WHALE_LENGTH,
    R = WHALE_WIDTH / 2;
  const SEG = 48,
    RING = 24;
  // body of revolution along Z: blunt head, fullest a third of the way back, tapering to the tail stock
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG; // 0 = nose, 1 = tail
    const r = R * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.72) * (1 - 0.22 * t) + (i === SEG ? 0 : 0.02);
    pts.push(new THREE.Vector2(Math.max(0.02, r), (0.5 - t) * L));
  }
  const body = new THREE.LatheGeometry(pts, RING);
  body.rotateX(Math.PI / 2); // lathe axis Y -> Z (the t=0 nose end lands at +Z)
  body.scale(1, 0.82, 1);
  // colour by normal: slate back, pale belly, a soft band between
  const nrm = body.getAttribute('normal'),
    pos = body.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const back = new THREE.Color(0x35506e),
    belly = new THREE.Color(0xd5e4ee),
    c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const k = THREE.MathUtils.smoothstep(nrm.getY(i), -0.55, 0.1);
    c.copy(belly).lerp(back, k);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  body.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const parts: THREE.BufferGeometry[] = [body];
  // flukes: a crescent in the XZ plane at the tail
  const fluke = new THREE.Shape();
  fluke.moveTo(0, 0);
  fluke.bezierCurveTo(5, 2, 12, 6, 16, 13);
  fluke.bezierCurveTo(10, 11, 5, 9, 0, 10);
  fluke.bezierCurveTo(-5, 9, -10, 11, -16, 13);
  fluke.bezierCurveTo(-12, 6, -5, 2, 0, 0);
  const flukeGeo = new THREE.ExtrudeGeometry(fluke, {
    depth: 0.9,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.35,
    bevelSegments: 2,
    curveSegments: 14,
  });
  flukeGeo.translate(0, 0, -0.45);
  flukeGeo.rotateX(Math.PI / 2); // shape Y -> Z
  flukeGeo.rotateY(Math.PI); // trail behind the body (-Z)
  flukeGeo.translate(0, 0, -L / 2 + 2);
  parts.push(tint(flukeGeo, 0x2d4560));
  // pectoral flippers
  for (const sx of [-1, 1]) {
    const fl = new THREE.SphereGeometry(1, 14, 10);
    fl.scale(0.55, 0.35, 5.5);
    fl.rotateY(sx * 0.5);
    fl.rotateZ(sx * 0.45);
    fl.translate(sx * (R * 0.95), -R * 0.55, L * 0.2);
    parts.push(tint(fl, 0x3b5875));
  }
  // dorsal nub
  const dorsal = new THREE.ConeGeometry(1.6, 4, 8);
  dorsal.rotateX(-0.5);
  dorsal.translate(0, R * 0.8, -L * 0.22);
  parts.push(tint(dorsal, 0x2d4560));
  // eyes
  for (const sx of [-1, 1])
    parts.push(tint(new THREE.SphereGeometry(0.55, 10, 8).translate(sx * R * 0.78, R * 0.02, L * 0.33), 0x0b1520));
  // throat grooves: pale lines along the belly front
  for (let i = 0; i < 6; i++) {
    const g = new THREE.TorusGeometry(R * 0.7, 0.07, 4, 20, Math.PI);
    g.rotateZ(Math.PI); // lower half
    g.scale(1, 0.82, 1);
    g.translate(0, 0, L * (0.08 + i * 0.045));
    parts.push(tint(g, 0xf2f8fc));
  }
  const geo = mergeAll(parts)!;
  const half = L / 2;
  const mat = underwater(
    new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.5, metalness: 0.02 }),
    {
      caustics: 0.55,
      key: 'whale',
      // the tail half beats up and down as a travelling wave; the head stays steady
      vertexBody: `{ float w = clamp((${half.toFixed(1)} - position.z) / ${L.toFixed(1)} - 0.1, 0.0, 1.0);
      transformed.y += sin(uTime * 1.3 - position.z * 0.1) * w * w * 5.5;
      transformed.x += sin(uTime * 0.7 - position.z * 0.07) * w * 1.2; }`,
    },
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'whale-body';
  mesh.frustumCulled = false; // the shader moves the tail outside the static bounds
  return mesh;
}

/**
 * The giant whale over the trench. Uses public/coral-city/props/whale.glb when it exists
 * (nose toward local +Z, fitted to ~90 m long), otherwise the procedural stand-in above.
 */
export function buildWhale(_m: Materials, override?: THREE.Object3D): WhaleVisual {
  const group = new THREE.Group();
  group.name = 'whale';
  const body = override ? override.clone(true) : proceduralWhale();
  if (override) body.position.y -= WHALE_WIDTH * 0.5; // normaliseProp puts the base at y=0; centre it
  const pivot = new THREE.Group();
  pivot.add(body);
  group.add(pivot);
  const update = (t: number) => {
    const p = whaleAt(t);
    group.position.set(p.x, p.y, p.z);
    group.rotation.set(0, 0, 0);
    group.rotateY(p.yaw);
    group.rotateX(p.pitch);
    group.rotateZ(p.roll);
  };
  update(0);
  return { group, update, procedural: !override };
}
