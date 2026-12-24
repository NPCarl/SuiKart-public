// yeti.glb are left as exported).
//
//    them normally"). The model was made with its palms facing forward and the clips were written for palms
//    facing down, so in most clips his right palm faced forward and his left sat half way. Each hand's keys are
//    turned about the hand's own long axis so both palms face his thighs. The turn is measured per clip: his
//    right hand was 85 degrees out in the walk and idle but only about 40 in the stomp.
//  - Root drift. The dance starts off to one side of where he stands and the stomp sways about a line beside
//    him; both are moved so he dances from, and stomps along, the spot the game puts him on.
//  - Foot lock. The stomp's own stride is 8.3 m at his size and the sim's footsteps are 11.7 m apart, so
//    played as it comes his planted foot would skate 3 m a step. lockFoot moves an ankle onto its footstep
//    (two-bone IK on the leg, the knee kept on the side the clip bent it to), so a stomping foot comes down on
//    its print and stays there.
import * as THREE from 'three';

/** Turn of each hand about its own long axis (radians), by clip name ('' = every other clip): [bone, angle]. */
const HAND_TWIST: Record<string, readonly (readonly [string, number])[]> = {
  '': [
    ['handL', 0.8],
    ['handR', -1.48],
  ],
  stomp: [
    ['handL', 0.9],
    ['handR', -0.75],
  ],
};
/** Bake the hand turn into a clip's keys (in place). */
export function turnHands(clip: THREE.AnimationClip): void {
  const q = new THREE.Quaternion(),
    tw = new THREE.Quaternion(),
    Y = new THREE.Vector3(0, 1, 0);
  for (const [bone, angle] of HAND_TWIST[clip.name] ?? HAND_TWIST['']) {
    const tr = clip.tracks.find((t) => t.name === bone + '.quaternion');
    if (!tr) continue;
    tw.setFromAxisAngle(Y, angle);
    const v = tr.values;
    for (let i = 0; i < v.length; i += 4) {
      q.fromArray(v, i).multiply(tw).toArray(v, i);
    }
  }
}

/** The hips' bone (the only one whose position the clips animate). */
const HIPS = 'spine';
/**
 * Move a clip's hips sideways and fore-and-aft (in place) so he stays on his spot: 'start' puts the clip's
 * first frame where the rest pose has him standing; 'middle' centres the clip's sideways sway on that line
 * and leaves its fore-and-aft motion alone.
 */
export function centreHips(clip: THREE.AnimationClip, how: 'start' | 'middle', root: THREE.Object3D): void {
  const tr = clip.tracks.find((t) => t.name === HIPS + '.position'),
    rest = root.getObjectByName(HIPS);
  if (!tr || !rest) return;
  const v = tr.values;
  let dx = 0,
    dz = 0;
  if (how === 'start') {
    dx = rest.position.x - v[0];
    dz = rest.position.z - v[2];
  } else {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
      lo = Math.min(lo, v[i]);
      hi = Math.max(hi, v[i]);
    }
    dx = rest.position.x - (lo + hi) / 2;
  }
  for (let i = 0; i < v.length; i += 3) {
    v[i] += dx;
    v[i + 2] += dz;
  }
}

export const STOMP_LANDS = [1.2, 2.53, 4, 5.33, 6.7] as const;
export const STOMP_SECONDS = 5.5;
/**
 * Where in the stomp clip he is at fractional sim step `step` (even steps are his left foot's, as in the sim):
 * each sim step runs from one of the clip's landings to the next.
 */
export function stompTime(step: number): number {
  const k = Math.floor(step),
    i = ((k % 4) + 4) % 4;
  return (STOMP_LANDS[i] + (step - k) * (STOMP_LANDS[i + 1] - STOMP_LANDS[i])) % STOMP_SECONDS;
}
export const RISE = { asleep: 0.2, from: 0.45, to: 5.15 } as const;

const _h = new THREE.Vector3(),
  _k = new THREE.Vector3(),
  _a = new THREE.Vector3(),
  _d = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _t = new THREE.Vector3();
const _q = new THREE.Quaternion(),
  _w = new THREE.Quaternion(),
  _pi = new THREE.Quaternion(),
  _f = new THREE.Quaternion(),
  _y = new THREE.Vector3();
/** Turn bone `b` (in world space) so its long axis (+y) points along `dir`. */
function aim(b: THREE.Object3D, dir: THREE.Vector3) {
  b.updateWorldMatrix(true, false);
  b.getWorldQuaternion(_w);
  _y.set(0, 1, 0).applyQuaternion(_w).normalize();
  _q.setFromUnitVectors(_y, _t.copy(dir).normalize()).multiply(_w);
  b.parent!.getWorldQuaternion(_pi).invert();
  b.quaternion.copy(_pi.multiply(_q));
}
export type Leg = { thigh: THREE.Object3D; shin: THREE.Object3D; foot: THREE.Object3D };
/** The rig's legs, [left, right], or null if it is not the rig this was written for. */
export function legsOf(root: THREE.Object3D): [Leg, Leg] | null {
  const leg = (s: string) => {
    const thigh = root.getObjectByName('thigh' + s),
      shin = root.getObjectByName('shin' + s),
      foot = root.getObjectByName('foot' + s);
    return thigh && shin && foot ? { thigh, shin, foot } : null;
  };
  const l = leg('L'),
    r = leg('R');
  return l && r ? [l, r] : null;
}
/**
 * Move a leg's ankle to (x, z) in the world, `weight` of the way from where the clip has it, keeping its
 * height. The knee stays on the side of the leg the clip bent it to, and the foot keeps the tilt the clip
 * gave it. A leg that cannot reach is stretched straight toward the spot. Call after the mixer has posed him
 * and he has been placed.
 */
export function lockFoot(leg: Leg, x: number, z: number, weight: number): void {
  if (weight <= 0) return;
  leg.thigh.updateWorldMatrix(true, true);
  leg.thigh.getWorldPosition(_h);
  leg.shin.getWorldPosition(_k);
  leg.foot.getWorldPosition(_a);
  leg.foot.getWorldQuaternion(_f);
  const l1 = _h.distanceTo(_k),
    l2 = _k.distanceTo(_a);
  // the knee's own direction, off the line from hip to ankle
  _d.subVectors(_a, _h).normalize();
  _n.subVectors(_k, _h);
  _n.addScaledVector(_d, -_n.dot(_d));
  if (_n.lengthSq() < 1e-6) _n.set(0, 0, 1).applyQuaternion(_f);
  // the ankle's new place
  _a.set(_a.x + (x - _a.x) * weight, _a.y, _a.z + (z - _a.z) * weight);
  _d.subVectors(_a, _h);
  const L = Math.min(_d.length(), (l1 + l2) * 0.999);
  _d.normalize();
  _n.addScaledVector(_d, -_n.dot(_d)).normalize();
  const along = (l1 * l1 - l2 * l2 + L * L) / (2 * L),
    out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  _k.copy(_h).addScaledVector(_d, along).addScaledVector(_n, out);
  _a.copy(_h).addScaledVector(_d, L);
  aim(leg.thigh, _k.clone().sub(_h));
  aim(leg.shin, _a.clone().sub(_k));
  leg.shin.updateWorldMatrix(true, false);
  leg.shin.getWorldQuaternion(_pi).invert();
  leg.foot.quaternion.copy(_pi.multiply(_f));
}
