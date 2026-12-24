import * as THREE from 'three';
import * as L from './layout.ts';
import { mergeAll, tint } from './geometry.ts';
import { underwater, type Materials } from './materials.ts';

/**
 * Giant kelp clumps of the Kelp Ramp slalom. Each stalk stands where the sim's solid
 * obstacle is (L.kelpStalks); the colliders also cover the rock base, so what you see is what you hit.
 * The upper stalk and blades sway in the vertex shader; the base stays put.
 */
export function buildKelpSlalom(_m: Materials, override?: THREE.Object3D): THREE.Group {
  const group = new THREE.Group();
  group.name = 'kelp-slalom';
  if (override) {
    buildFromModel(group, override);
    return group;
  }
  const parts: THREE.BufferGeometry[] = [];
  const H = 16;
  for (const [i, k] of L.kelpStalks().entries()) {
    const h = H + ((i * 7) % 5) - 2;
    const trunk = new THREE.CylinderGeometry(0.55, 1.2, h, 10, 8);
    trunk.translate(0, h / 2, 0);
    const blades: THREE.BufferGeometry[] = [trunk];
    for (let b = 0; b < 7; b++) {
      const y = 3 + (b / 7) * (h - 3);
      const blade = new THREE.SphereGeometry(1, 8, 6);
      blade.scale(0.35, 2.6, 1.3);
      blade.rotateZ(0.6 * (b % 2 ? 1 : -1));
      blade.rotateY(b * 2.1 + i);
      blade.translate(Math.cos(b * 2.1 + i) * k.radius, y, Math.sin(b * 2.1 + i) * k.radius);
      blades.push(blade);
    }
    const g = mergeAll(
      blades.map((x) => tint(x, new THREE.Color(0x2fae5a).lerp(new THREE.Color(0xa8e04a), (i % 3) * 0.25))),
    )!;
    g.translate(k.x, k.y - 0.2, k.z);
    parts.push(g);
  }
  const mat = underwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55 }), {
    caustics: 0.6,
    key: 'kelpSlalom',
    // sway grows with height above the root (local y is world height here: geometry is baked in world space)
    vertexBody: `{ float hgt = clamp((position.y - ${(L.kelpStalks()[0]?.y ?? 0).toFixed(1)}) / ${H.toFixed(1)}, 0.0, 1.0);
      transformed.x += sin(uTime * 0.9 + position.z * 0.05) * hgt * hgt * 1.4;
      transformed.z += cos(uTime * 0.7 + position.x * 0.05) * hgt * hgt * 1.1; }`,
  });
  if (parts.length) group.add(new THREE.Mesh(mergeAll(parts)!, mat));
  return group;
}

function buildFromModel(group: THREE.Group, model: THREE.Object3D): void {
  const mid = L.KELP_STALK_LATERALS[1];
  model.updateMatrixWorld(true);
  const placements = L.KELP_CLUMPS.map((c) => {
    const f = L.sample(c.s),
      lat = c.side * mid;
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(-f.rz, f.rx));
    m.setPosition(f.x + f.rx * lat, f.y - 0.2, f.z + f.rz * lat);
    return m;
  });
  const H = 16;
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // own material (the shared GLB one is patched for caustics only) with a sway on top
    const mat = underwater((mesh.material as THREE.Material).clone() as THREE.MeshStandardMaterial, {
      caustics: 0.7,
      key: 'kelpGlb',
      vertexBody: `{ float hgt = clamp(position.y / ${H.toFixed(1)}, 0.0, 1.0);
        transformed.x += sin(uTime * 0.9 + position.x * 0.6) * hgt * hgt * 0.9;
        transformed.z += cos(uTime * 0.7 + position.x * 0.4) * hgt * hgt * 0.6; }`,
    });
    const inst = new THREE.InstancedMesh(mesh.geometry, mat, placements.length);
    const local = mesh.matrixWorld.clone(); // wrap scale + centring from normaliseProp
    placements.forEach((p, i) => inst.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(p, local)));
    inst.frustumCulled = false; // the shader moves the tips outside the static bounds
    group.add(inst);
  });
}
