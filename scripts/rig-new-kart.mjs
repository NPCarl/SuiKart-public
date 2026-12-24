// with the same wheel hierarchy as the six original karts, so the rest of the pipeline works on it unchanged:
//   steering_FL/FR (front, they yaw) or axle_RL/RR (rear) -> axis_XX (turns local X onto the axle) -> wheel_XX.
// vertices themselves); y may move a few millimetres so all four tires touch the road at the same height (the hub
// cap hides the stub). Each wheel gets a placeholder mesh; scripts/rebuild-kart-wheels.mjs builds the real wheel
// to the radius and half-width stored in its extras.
// Usage: node scripts/rig-new-kart.mjs <iceshark|timemachine|suicart> <normalised-body.glb>
//   then: node scripts/clean-kart-hubs.mjs --only <file> && node scripts/rebuild-kart-wheels.mjs --only <file>
//         && node scripts/rebuild-kart-wheels.mjs --race --only <file> && model:lods / model:lite (--only <file>)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { join } from 'node:path';

// x: along the kart (-X is the nose), y: up, z: out to the side (left wheels at -z). R: tire radius, hw: half-width.
export const NEW_KARTS = {
  // Ice-resurfacer: short wheelbase under the cab, the roller overhangs at the back. Fat studded ice tires that
  // fill the arches; stubs at z 0.244, body skin round the arch at ~0.18.
  // still touches down with the fronts, 4 mm further out.
  iceshark: {
    file: 'ice-shark-wheels.glb',
    front: { x: -0.3125, y: -0.1595, z: 0.212, R: 0.068, hw: 0.042 },
    rear: { x: 0.0663, y: -0.1674, z: 0.218, R: 0.06, hw: 0.044 },
  },
  // Gull-wing time machine: wheels tucked inside deep arches (stub faces at z 0.184, arch liner ~0.16).
  // 0.070 -> 0.063 and hubs 8 mm lower, so the tread clears the arches and the kart sits 1 mm lower.
  timemachine: {
    file: 'time-machine-wheels.glb',
    front: { x: -0.2425, y: -0.1255, z: 0.162, R: 0.063, hw: 0.03 },
    rear: { x: 0.2482, y: -0.1263, z: 0.162, R: 0.063, hw: 0.032 },
  },
  // Voxel racing go-kart (2026-11-24, built in code by scripts/build-voxel-suicart.mjs, whose WHEELS these copy):
  // narrow fronts beside the nose just behind the front wing, bigger, wider rears outboard of the side pods; both
  // axles touch down on the same ground line, 0.03 under the body.
  suicart: {
    file: 'suicart-wheels.glb',
    front: { x: -0.304, y: -0.122, z: 0.27, R: 0.068, hw: 0.04 },
    rear: { x: 0.272, y: -0.115, z: 0.3, R: 0.075, hw: 0.054 },
  },
};

const isMain = import.meta.url === new URL(process.argv[1], 'file://').href;
if (isMain) {
  const [kart, input] = process.argv.slice(2);
  const K = NEW_KARTS[kart];
  if (!K || !input) {
    console.error('Usage: node scripts/rig-new-kart.mjs <' + Object.keys(NEW_KARTS).join('|') + '> <body.glb>');
    process.exit(1);
  }
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(input);
  const root = doc.getRoot(),
    scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (root.listNodes().some((n) => /^(wheel|steering|axle|axis)_/.test(n.getName())))
    throw new Error(input + ' is already rigged');
  const buf = root.listBuffers()[0];
  // One throwaway triangle: the wheel nodes need a mesh until the rebuild replaces it.
  const tri = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 0, 0.01, 0, 0, 0, 0.01]))
    .setBuffer(buf);
  const placeholder = doc
    .createMesh('wheel_placeholder')
    .addPrimitive(doc.createPrimitive().setAttribute('POSITION', tri));
  // axis_XX turns the wheel's local +X onto the kart's +Z (the axle), as on the six original karts.
  const AXIS = [0, -Math.SQRT1_2, 0, Math.SQRT1_2];
  for (const [corner, rear] of [
    ['FL', false],
    ['FR', false],
    ['RL', true],
    ['RR', true],
  ]) {
    const a = rear ? K.rear : K.front,
      side = corner[1] === 'L' ? -1 : 1;
    const pivot = doc
      .createNode((rear ? 'axle_' : 'steering_') + corner)
      .setTranslation([a.x, a.y, side * a.z])
      .setExtras({ axleAlignment: 'measured on the Asset source hub (scripts/rig-new-kart.mjs)' });
    const axis = doc.createNode('axis_' + corner).setRotation(AXIS);
    const wheel = doc
      .createNode('wheel_' + corner)
      .setMesh(placeholder)
      .setExtras({ sourceRadius: a.R, rebuiltRadius: a.R, rebuiltHalfWidth: a.hw });
    axis.addChild(wheel);
    pivot.addChild(axis);
    scene.addChild(pivot);
  }
  const out = join(new URL('..', import.meta.url).pathname, 'public/models', K.file);
  await io.write(out, doc);
  console.log('Rigged', kart, '->', out);
}
