import * as THREE from 'three';
import * as L from './layout.ts';
import { tint } from './geometry.ts';
import { PALETTE, type Materials } from './materials.ts';
import { ISLAND_PLINTH } from './city.ts';

/**
 * The Pearl Roundabout island: a round coral-stone planter the statue stands on, sized to
 * the sim's solid island (L.ISLAND_RADIUS) so what you see is what you hit. A brass rim and
 * a glowing kerb ring make it read at speed from either lane.
 */
export function buildRoundabout(m: Materials): THREE.Group {
  const isl = L.roundaboutIsland();
  const g = new THREE.Group();
  g.name = 'pearl-roundabout';
  g.position.set(isl.x, isl.y, isl.z);
  const R = isl.radius;
  // planter wall (slightly flared) + soil bed of anemones
  const wall = new THREE.CylinderGeometry(R - 0.15, R, ISLAND_PLINTH + 0.4, 64, 1, false);
  wall.translate(0, (ISLAND_PLINTH + 0.4) / 2 - 0.4, 0);
  g.add(new THREE.Mesh(tint(wall, PALETTE.peach), m.glossV));
  const bed = new THREE.CircleGeometry(R - 0.5, 64).rotateX(-Math.PI / 2);
  bed.translate(0, ISLAND_PLINTH - 0.02, 0);
  g.add(new THREE.Mesh(tint(bed, 0xff7aa8), m.glossV));
  // brass rim on the wall top
  const rim = new THREE.TorusGeometry(R - 0.2, 0.22, 8, 96).rotateX(Math.PI / 2);
  rim.translate(0, ISLAND_PLINTH, 0);
  g.add(new THREE.Mesh(rim, m.brass));
  // glowing kerb ring at road level
  const kerb = new THREE.TorusGeometry(R + 0.25, 0.18, 6, 96).rotateX(Math.PI / 2);
  kerb.translate(0, 0.12, 0);
  g.add(new THREE.Mesh(tint(kerb, new THREE.Color(1.0, 0.7, 0.95)), m.glowV));
  return g;
}
