import * as THREE from 'three';
import type { KartStyle } from './karts';

// Reusable body-independent wheels for externally authored wheel-free GLBs.
// Local kart axes: +Z forward, X left/right, Y up. All pivot axes spin about X.
export type WheelRig = { wheels: THREE.Object3D[]; steeringPivots: THREE.Object3D[] };
type WheelLook = {
  radiusFront: number;
  radiusRear: number;
  thicknessFront: number;
  thicknessRear: number;
  trackFront: number;
  trackRear: number;
  frontZ: number;
  rearZ: number;
  rubber: number;
  rim: number;
  hub: number;
  glow?: number;
  spokes: number;
};

const LOOKS: Record<KartStyle, WheelLook> = {
  shell: {
    radiusFront: 0.51,
    radiusRear: 0.54,
    thicknessFront: 0.27,
    thicknessRear: 0.31,
    trackFront: 1.22,
    trackRear: 1.23,
    frontZ: 1.11,
    rearZ: -1.1,
    rubber: 0x29364a,
    rim: 0xf9d88b,
    hub: 0xffe6f4,
    spokes: 7,
  },
  steam: {
    radiusFront: 0.52,
    radiusRear: 0.57,
    thicknessFront: 0.31,
    thicknessRear: 0.38,
    trackFront: 1.23,
    trackRear: 1.24,
    frontZ: 1.11,
    rearZ: -1.05,
    rubber: 0x272426,
    rim: 0xb9803c,
    hub: 0xf0cb85,
    spokes: 8,
  },
  ufo: {
    radiusFront: 0.53,
    radiusRear: 0.53,
    thicknessFront: 0.29,
    thicknessRear: 0.29,
    trackFront: 1.25,
    trackRear: 1.25,
    frontZ: 1.12,
    rearZ: -1.1,
    rubber: 0x151931,
    rim: 0x7dd7f5,
    hub: 0x94f5ff,
    glow: 0x28dcff,
    spokes: 5,
  },
  paper: {
    radiusFront: 0.49,
    radiusRear: 0.53,
    thicknessFront: 0.29,
    thicknessRear: 0.31,
    trackFront: 1.19,
    trackRear: 1.23,
    frontZ: 1.1,
    rearZ: -1.12,
    rubber: 0x393739,
    rim: 0xd5a873,
    hub: 0xf6d2a0,
    spokes: 6,
  },
  shopping: {
    radiusFront: 0.37,
    radiusRear: 0.7,
    thicknessFront: 0.24,
    thicknessRear: 0.43,
    trackFront: 1.16,
    trackRear: 1.29,
    frontZ: 1.17,
    rearZ: -1.05,
    rubber: 0x252b35,
    rim: 0xcccccf,
    hub: 0xf3aa3b,
    spokes: 5,
  },
  cloud: {
    radiusFront: 0.53,
    radiusRear: 0.56,
    thicknessFront: 0.29,
    thicknessRear: 0.31,
    trackFront: 1.21,
    trackRear: 1.24,
    frontZ: 1.09,
    rearZ: -1.09,
    rubber: 0x14233f,
    rim: 0x63ddff,
    hub: 0xe8f8ff,
    glow: 0x21a7ff,
    spokes: 6,
  },
  // The three Single Player unlocks ship with their own wheels; these only matter for a body-only test import.
  iceshark: {
    radiusFront: 0.24,
    radiusRear: 0.23,
    thicknessFront: 0.3,
    thicknessRear: 0.31,
    trackFront: 1.5,
    trackRear: 1.52,
    frontZ: 1.1,
    rearZ: -0.23,
    rubber: 0x0e1626,
    rim: 0xe6f2ff,
    hub: 0x7fd8ff,
    glow: 0x2fb8ff,
    spokes: 6,
  },
  timemachine: {
    radiusFront: 0.25,
    radiusRear: 0.25,
    thicknessFront: 0.21,
    thicknessRear: 0.23,
    trackFront: 1.15,
    trackRear: 1.15,
    frontZ: 0.86,
    rearZ: -0.88,
    rubber: 0x15161a,
    rim: 0xc9ccd2,
    hub: 0xff9a2e,
    glow: 0x35d4ff,
    spokes: 10,
  },
  suicart: {
    radiusFront: 0.24,
    radiusRear: 0.27,
    thicknessFront: 0.28,
    thicknessRear: 0.38,
    trackFront: 2.2,
    trackRear: 2.1,
    frontZ: 1.09,
    rearZ: -0.99,
    rubber: 0x101114,
    rim: 0x4da2ff,
    hub: 0xffffff,
    spokes: 6,
  },
};

function material(color: number, metalness = 0.15, roughness = 0.4, glow?: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    metalness,
    roughness,
    ...(glow ? { emissive: glow, emissiveIntensity: 0.42 } : {}),
  });
}
function disc(parent: THREE.Object3D, radius: number, length: number, mat: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 20, 1), mat);
  mesh.rotation.z = Math.PI / 2;
  parent.add(mesh);
  return mesh;
}

export function addExternalWheels(parent: THREE.Group, style: KartStyle): WheelRig {
  const look = LOOKS[style];
  const tireMat = material(look.rubber, 0.03, 0.84);
  const rimMat = material(look.rim, 0.62, 0.28, look.glow);
  const hubMat = material(look.hub, 0.45, 0.29, look.glow);
  const spokeMat = material(look.rim, 0.52, 0.34);
  const wheels: THREE.Object3D[] = [];
  const steeringPivots: THREE.Object3D[] = [];
  for (const front of [true, false])
    for (const side of [-1, 1]) {
      const radius = front ? look.radiusFront : look.radiusRear;
      const thick = front ? look.thicknessFront : look.thicknessRear;
      const track = front ? look.trackFront : look.trackRear;
      const axle = new THREE.Group();
      axle.name = front ? (side < 0 ? 'steering_FL' : 'steering_FR') : side < 0 ? 'axle_RL' : 'axle_RR';
      axle.position.set(side * track, radius + 0.08, front ? look.frontZ : look.rearZ);
      parent.add(axle);
      if (front) steeringPivots.push(axle);
      const spin = new THREE.Group();
      spin.name = 'wheel_' + (front ? 'F' : 'R') + (side < 0 ? 'L' : 'R');
      spin.userData.radius = radius;
      axle.add(spin);
      const tire = disc(spin, radius, thick, tireMat);
      // Set a sidewall rim inset, leaving dark rubber visible on both sides.
      for (const s of [-1, 1]) {
        const rim = disc(spin, radius * 0.73, 0.018, rimMat);
        rim.position.x = s * (thick * 0.5 + 0.011);
        const hub = disc(spin, radius * 0.22, 0.027, hubMat);
        hub.position.x = s * (thick * 0.5 + 0.029);
        for (let j = 0; j < look.spokes; j++) {
          const theta = (j * Math.PI * 2) / look.spokes;
          const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.035, radius * 0.39, 0.065), spokeMat);
          spoke.position.set(
            s * (thick * 0.5 + 0.032),
            Math.cos(theta) * radius * 0.42,
            Math.sin(theta) * radius * 0.42,
          );
          spoke.rotation.x = theta;
          spin.add(spoke);
        }
      }
      // Disc/rim cylinders and spoke pieces share the spinning transform.
      tire.userData.isTire = true;
      wheels.push(spin);
    }
  return { wheels, steeringPivots };
}

// Compatible with imported glTF wheels: only external kits have steering parents.
export function animateWheels(
  wheels: readonly THREE.Object3D[],
  speed: number,
  steer: number,
  dt: number,
  steeringLocked = false,
): void {
  for (const wheel of wheels) {
    const radius =
      typeof wheel.userData.radius === 'number' && wheel.userData.radius > 0.1 ? wheel.userData.radius : 0.55;
    wheel.rotation.x += (speed * dt) / radius;
    // During flight, all four wheels keep spinning but the front-wheel yaw
    // is frozen at the last ground-contact angle.
    if (steeringLocked) continue;
    // Authored GLBs may have an intermediate axle-orientation group:
    // steering_FL -> axis_FL -> wheel_FL. Only the two front-wheel steering
    // parents are ever yawed; rear axle pivots never turn left or right.
    const parent = wheel.parent;
    const steeringPivot = parent?.name.startsWith('steering_')
      ? parent
      : parent?.parent?.name.startsWith('steering_')
        ? parent.parent
        : null;
    if (steeringPivot) {
      const rest =
        typeof steeringPivot.userData.restSteerYaw === 'number'
          ? steeringPivot.userData.restSteerYaw
          : (steeringPivot.userData.restSteerYaw = steeringPivot.rotation.y);
      steeringPivot.rotation.y = THREE.MathUtils.damp(steeringPivot.rotation.y, rest - steer * 0.3, 11, dt);
    }
  }
}
