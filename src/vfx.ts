import * as THREE from 'three';
import type { KartStyle } from './karts';
import { ParticleField, SHAPE, blank, reset, tint, tintEnd } from './particles.ts';

// What a kart throws off as it drives: sparks and smoke off the rear tyres in a drift, a shower of sparks where it
// hits or grinds along a wall, a flash and a burst when it runs into something, dust when it lands. All of it is
// soft particles in one draw call (src/particles.ts; owner, 2026-11-25: no more square particles), and each track
// adds its own: powder snow and glinting ice on Sno-Fi, bubbles and silt in Coral City, sand in Area Fifty-Fun,
// road water in Downpour.
//
// Cosmetic only: the sim says what happened (a drift tick, a wall touch, a landing) and this decides what flies.
//
// The older per-kart boost particles (emitBoost) are still here but switched off: the double-tap boost's fire is
// src/boostFlames.ts. Toggle BOOST_GRAPHICS_ENABLED back to true if custom per-kart VFX are revisited.
/** True for a colour too dark to show with additive blending (the black boost flame). */
function darkTint(hex: number): boolean {
  return 0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255) < 60;
}

export const BOOST_GRAPHICS_ENABLED = false;

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** A count that may be a fraction: 2.3 is two, and a third one three times in ten. */
const some = (n: number) => Math.floor(n + Math.random());
const C = (hex: string) => new THREE.Color(hex);
/**
 * What each track's road and walls give up (the sounds are matched the same way: src/audio/profiles.ts).
 * `dust`: the cloud a tyre or a knock raises, and how solid it is. `hot`/`cool`: sparks off its walls, at birth
 * and as they die. `sparkGain`: how far past white-hot they burn. `sparkLight`: how much of a spark is light added
 * to the picture, the rest being painted over it: light alone vanishes against snow or bright sand, so the
 * brighter the track, the more its sparks are painted. `extra`: what else breaks loose.
 */
type Flavor = {
  dust: THREE.Color;
  dustAlpha: number;
  hot: THREE.Color;
  cool: THREE.Color;
  sparkGain: number;
  sparkLight: number;
  extra: 'none' | 'ice' | 'bubbles' | 'spray';
};
const FLAVORS: Record<string, Flavor> = {
  default: {
    dust: C('#d8d4cd'),
    dustAlpha: 0.3,
    hot: C('#ffc46b'),
    cool: C('#ff5a12'),
    sparkGain: 1.5,
    sparkLight: 0.7,
    extra: 'none',
  },
  // Sno-Fi Summit: powder snow off the road (in the blue-grey of snow in shadow, or it would not show against the
  // snow), and walls of ice that chip and glitter blue rather than burn.
  snofi: {
    dust: C('#cfdff2'),
    dustAlpha: 0.55,
    hot: C('#c4ecff'),
    cool: C('#3f9ee8'),
    sparkGain: 1.3,
    sparkLight: 0.3,
    extra: 'ice',
  },
  // Coral City: silt off the seabed and bubbles knocked loose.
  coral: {
    dust: C('#cfe6dc'),
    dustAlpha: 0.24,
    hot: C('#ffd48a'),
    cool: C('#ff8a2c'),
    sparkGain: 1.5,
    sparkLight: 0.8,
    extra: 'bubbles',
  },
  // Area Fifty-Fun: desert sand.
  fiftyfun: {
    dust: C('#d9b98c'),
    dustAlpha: 0.38,
    hot: C('#ffc46b'),
    cool: C('#ff5a12'),
    sparkGain: 1.4,
    sparkLight: 0.5,
    extra: 'none',
  },
  // Downpour Drift: night, and a wet road, so mist and flying water.
  downpour: {
    dust: C('#c3d2de'),
    dustAlpha: 0.22,
    hot: C('#ffc46b'),
    cool: C('#ff5a12'),
    sparkGain: 1.6,
    sparkLight: 1,
    extra: 'spray',
  },
};
const ICE = C('#bfe8ff'),
  ICE_DEEP = C('#4aa8ea'),
  SNOW = C('#e4f1ff'),
  WATER = C('#a9cbf0'),
  BUBBLE = C('#dff6ff');
/** Drift sparks with no colour picked: gold, cooling to orange. */
const DRIFT_HOT = C('#ffc46b'),
  DRIFT_COOL = C('#ff6a14');
/** How big the sparks are at each drift charge (none yet, then the three tiers). */
const DRIFT_TIER_SIZE = [0.72, 0.9, 1.08, 1.28] as const;
/** A wall touch is a new hit when the kart has been off the wall this long (s); a slower touch only grinds. */
const WALL_HIT_GAP = 0.4,
  WALL_HIT_MIN = 0.25;
const tmpColorA = new THREE.Color(),
  tmpColorB = new THREE.Color();
type Particle = {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  duration: number;
  initialSize: number;
  opacity: number;
  behavior: KartStyle;
  spin: number;
};
const up = new THREE.Vector3(0, 1, 0);
const rearWheelNames = ['wheel_RL', 'wheel_RR'] as const;
const tmpForward = new THREE.Vector3();

export class KartEffects {
  private readonly live: Particle[] = [];
  private readonly max = 170;
  private readonly sparkGeometry = new THREE.OctahedronGeometry(0.095, 0);
  private readonly steamGeometry = new THREE.IcosahedronGeometry(0.16, 1);
  private readonly bubbleGeometry = new THREE.SphereGeometry(0.095, 9, 7);
  private readonly paperGeometry = new THREE.BoxGeometry(0.23, 0.018, 0.14);
  private readonly flameGeometry = new THREE.ConeGeometry(0.14, 0.68, 7);
  private readonly plasmaGeometry = new THREE.OctahedronGeometry(0.18, 0);
  private readonly ringGeometry = new THREE.TorusGeometry(0.14, 0.04, 5, 10);
  private readonly lightningGeometry: THREE.BufferGeometry;
  /** Every drift, wall, crash and landing particle, in one draw call. */
  private readonly field = new ParticleField(640, 'kart-particles');
  private readonly p = blank();
  private flavor = FLAVORS.default;
  /** How much to throw, 0-1 (graphics quality). */
  detail = 1;
  /** Seconds on this object's own clock, and when each kart last touched a wall (a hit, or still grinding?). */
  private clock = 0;
  private readonly wallAt = new Map<number, number>();
  /** Size of the boost fire and sparks (Leverage: the faster the class, the bigger the fire). */
  boostScale = 1;
  constructor(private readonly scene: THREE.Scene) {
    // Zigzag lightning cutout, not a round generic particle.
    const shape = new THREE.Shape();
    shape.moveTo(-0.05, 0.28);
    shape.lineTo(0.12, 0.28);
    shape.lineTo(0.015, 0.035);
    shape.lineTo(0.2, 0.035);
    shape.lineTo(-0.16, -0.32);
    shape.lineTo(-0.04, -0.07);
    shape.lineTo(-0.2, -0.07);
    shape.closePath();
    this.lightningGeometry = new THREE.ShapeGeometry(shape);
    scene.add(this.field.mesh);
  }
  /** A new race: the track's own dust and debris from now on (`id`: 'snofi', 'coral', ...), and a clean sky. */
  setTrack(id: string | null) {
    this.flavor = FLAVORS[id ?? ''] ?? FLAVORS.default;
    this.field.clear();
    this.wallAt.clear();
  }
  /** Soft particles in the air (for tests and perf reports). */
  get count(): number {
    return this.field.count;
  }
  private add(
    mesh: THREE.Mesh,
    origin: THREE.Vector3,
    velocity: THREE.Vector3,
    kind: Particle['behavior'],
    size: number,
    duration: number,
    opacity: number,
    spin = 0,
  ) {
    if (this.live.length >= this.max) {
      mesh.material instanceof THREE.Material && mesh.material.dispose();
      return;
    }
    mesh.position.copy(origin);
    mesh.scale.setScalar(size);
    this.scene.add(mesh);
    this.live.push({
      mesh,
      velocity: velocity.clone(),
      age: 0,
      duration,
      initialSize: size,
      opacity,
      behavior: kind,
      spin,
    });
  }
  // ---------------------------------------------------------------- the pieces every effect is built from
  /** A spark: a hot streak that arcs, bounces off the road once or twice and cools from `hot` to `cool`. */
  private spark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    floor: number,
    size: number,
    life: number,
    hot: THREE.Color,
    cool: THREE.Color,
    light = true,
    stretch = 0.03,
  ) {
    const p = reset(this.p),
      f = this.flavor;
    p.shape = SHAPE.streak;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.size = size;
    p.grow = 0.4;
    p.life = life;
    p.stretch = stretch;
    p.gravity = 14;
    p.drag = 0.7;
    p.floor = floor;
    p.bounce = 0.42;
    p.fadeOut = 0.45;
    // A dark colour (the black flame) cannot be added as light: it is painted on, like soot.
    if (light) {
      tint(p, hot, f.sparkGain);
      tintEnd(p, cool, f.sparkGain * 0.45);
      p.add = f.sparkLight;
    } else {
      tint(p, hot);
      tintEnd(p, cool);
      p.add = 0;
    }
    this.field.spawn(p);
  }
  /** A soft cloud: tyre smoke, dust, powder snow or silt, in the track's own colour. It rises a little and spreads. `floor`: the road's height. */
  private dust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    alpha: number,
    floor: number,
  ) {
    const p = reset(this.p),
      f = this.flavor;
    p.shape = SHAPE.puff;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.size = size;
    p.grow = rnd(3, 4.2);
    p.life = rnd(0.5, 0.85);
    p.drag = 2.4;
    p.rot = rnd(0, TAU);
    p.spin = rnd(-1.4, 1.4);
    p.alpha = f.dustAlpha * alpha;
    p.add = 0;
    p.fadeIn = 0.12;
    p.fadeOut = 0.85;
    p.floor = floor;
    tint(p, f.dust, rnd(0.9, 1.06));
    this.field.spawn(p);
  }
  /** A flash where something struck: a hot glow, and for a real hit a four-point glint over it. */
  private flash(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    size: number,
    colour: THREE.Color,
    glint: boolean,
  ) {
    const p = reset(this.p),
      f = this.flavor;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vz = vz;
    p.size = size;
    p.grow = 1.5;
    p.life = 0.1;
    p.alpha = 0.85;
    p.fadeOut = 0.8;
    p.add = f.sparkLight;
    tint(p, colour, f.sparkGain);
    this.field.spawn(p);
    if (!glint) return;
    p.shape = SHAPE.star;
    p.size = size * 1.9;
    p.grow = 1.25;
    p.life = 0.17;
    p.rot = rnd(0, TAU);
    p.spin = rnd(-2, 2);
    p.alpha = 0.95;
    this.field.spawn(p);
  }
  /** The ring that pops outward from a hard knock. */
  private ring(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    size: number,
    colour: THREE.Color,
    alpha: number,
  ) {
    const p = reset(this.p);
    p.shape = SHAPE.ring;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vz = vz;
    p.size = size;
    p.grow = 4.6;
    p.life = 0.26;
    p.alpha = alpha;
    p.fadeOut = 0.9;
    p.add = this.flavor.sparkLight;
    tint(p, colour, 1.3);
    this.field.spawn(p);
  }
  /**
   * The track's own debris thrown from a point: glinting ice and powder snow, bubbles, or road water. `n`: how many
   * (a fraction is a chance). `bvx,bvz`: the speed it starts with. `nx,nz`: the way it is thrown (0,0 = all round).
   */
  private debris(
    n: number,
    x: number,
    y: number,
    z: number,
    bvx: number,
    bvz: number,
    nx: number,
    nz: number,
    power: number,
    floor: number,
  ) {
    const kind = this.flavor.extra;
    if (kind === 'none') return;
    for (let i = some(n); i > 0; i--) {
      let dx = nx,
        dz = nz;
      if (!nx && !nz) {
        const a = rnd(0, TAU);
        dx = Math.cos(a);
        dz = Math.sin(a);
      }
      const out = rnd(0.5, 4.2) * power;
      const vx = bvx + dx * out + rnd(-1.1, 1.1),
        vz = bvz + dz * out + rnd(-1.1, 1.1),
        vy = rnd(1.4, 5.4) * power;
      const p = reset(this.p);
      p.x = x + rnd(-0.15, 0.15);
      p.y = y + rnd(-0.1, 0.15);
      p.z = z + rnd(-0.15, 0.15);
      p.vx = vx;
      p.vy = vy;
      p.vz = vz;
      if (kind === 'ice' && Math.random() < 0.5) {
        // A chip of ice: a glint that tumbles, flashes and skitters on the road.
        p.shape = SHAPE.star;
        p.size = rnd(0.12, 0.24);
        p.grow = 0.6;
        p.life = rnd(0.4, 0.75);
        p.gravity = 15;
        p.drag = 0.5;
        p.floor = floor;
        p.bounce = 0.32;
        p.rot = rnd(0, TAU);
        p.spin = rnd(-9, 9);
        p.add = 0.3;
        p.alpha = 0.95;
        p.fadeOut = 0.35;
        tint(p, ICE, 1.3);
        tintEnd(p, ICE_DEEP);
      } else if (kind === 'ice') {
        // Powder snow: soft specks thrown up, falling back slowly.
        p.size = rnd(0.05, 0.1);
        p.life = rnd(0.35, 0.6);
        p.gravity = 8;
        p.drag = 1.6;
        p.floor = floor;
        p.add = 0.25;
        p.alpha = 0.9;
        tint(p, SNOW, 1.2);
        tintEnd(p, ICE);
      } else if (kind === 'spray') {
        // Road water: drops that fly in an arc and catch the light.
        p.shape = SHAPE.streak;
        p.size = rnd(0.035, 0.06);
        p.grow = 0.6;
        p.life = rnd(0.3, 0.5);
        p.stretch = 0.03;
        p.gravity = 14;
        p.drag = 0.6;
        p.floor = floor;
        p.add = 0.6;
        p.alpha = 0.55;
        tint(p, WATER);
      } else {
        // Bubbles: knocked loose, wobbling up through the water.
        p.shape = SHAPE.bubble;
        p.vx = vx * 0.35;
        p.vy = vy * 0.3;
        p.vz = vz * 0.35;
        p.size = rnd(0.045, 0.12);
        p.grow = 1.35;
        p.life = rnd(0.6, 1.05);
        p.gravity = -2.6;
        p.drag = 1.3;
        p.add = 0.6;
        p.alpha = 0.85;
        p.fadeIn = 0.08;
        p.fadeOut = 0.25;
        tint(p, BUBBLE);
      }
      this.field.spawn(p);
    }
  }

  // ---------------------------------------------------------------- the effects
  /**
   * A drift: sparks off one rear tyre, flung out to that side, and the road's own smoke, powder or spray. Call it as often as the sim
   * reports the drift; each call is one puff of the stream.
   * `left`/`right`: where the rear tyres meet the road. `vx,vz`: the kart's velocity (m/s). `sideX,sideZ`: a unit
   * vector toward the side the sparks come off (the caller picks it: the inside of the turn). `tier`: the drift
   * charge, 0-3: the longer it is held the more sparks, and the bigger. `tintHex`: the player's chosen spark
   * colour. `near`: false for a kart far from the camera, which throws less.
   */
  drift(
    left: THREE.Vector3,
    right: THREE.Vector3,
    vx: number,
    vz: number,
    sideX: number,
    sideZ: number,
    tier: number,
    tintHex?: number,
    near = true,
  ) {
    const amount = this.detail * (near ? 1 : 0.55),
      k = DRIFT_TIER_SIZE[Math.max(0, Math.min(3, tier))];
    // The kart's back, from where its wheels are (in a drift it is not pointing the way it is going).
    const ax = right.x - left.x,
      az = right.z - left.z,
      axle = Math.hypot(ax, az) || 1,
      bx = az / axle,
      bz = -ax / axle;
    // The back is whichever way along that line is away from the way it is moving.
    const sb = bx * vx + bz * vz > 0 ? -1 : 1;
    // Which rear tyre the spray comes from: the one on that side.
    const sprayRight = ax * sideX + az * sideZ > 0;
    const light = tintHex === undefined || !darkTint(tintHex);
    const hot = tintHex === undefined ? DRIFT_HOT : tmpColorA.setHex(tintHex);
    const cool =
      tintHex === undefined ? DRIFT_COOL : light ? tmpColorB.copy(hot).multiplyScalar(0.75) : tmpColorB.copy(hot);
    for (let w = 0; w < 2; w++) {
      const o = w ? right : left,
        spray = (w === 1) === sprayRight;
      // The tyre's contact patch glows (the spraying one brighter).
      if (light) {
        const p = reset(this.p);
        p.x = o.x;
        p.y = o.y + 0.09;
        p.z = o.z;
        p.vx = vx;
        p.vz = vz;
        p.size = (0.2 + 0.06 * tier) * k * (spray ? 1 : 0.7);
        p.life = 0.08;
        p.alpha = spray ? 0.55 : 0.35;
        p.fadeOut = 1;
        p.add = this.flavor.sparkLight;
        tint(p, hot, 1.4);
        this.field.spawn(p);
      }
      if (!spray) {
        // The other tyre only scrubs: a little smoke, carried round with the kart.
        if (Math.random() < (0.25 + 0.05 * tier) * amount)
          this.dust(o.x, o.y + 0.22, o.z, vx * 0.3, rnd(0.4, 1), vz * 0.3, rnd(0.22, 0.32), 0.7, o.y);
        continue;
      }
      for (let i = some((1 + tier) * 1.7 * amount); i > 0; i--) {
        // They stay with the kart (at its rear corner, not strung out behind it): each keeps nearly all the kart's
        // speed and is flung out to that side, up and a little back.
        const keep = rnd(0.88, 0.99),
          kick = rnd(1, 4.2),
          back = rnd(0, 1.8) * sb;
        this.spark(
          o.x + rnd(-0.08, 0.08),
          o.y + 0.06,
          o.z + rnd(-0.08, 0.08),
          vx * keep + sideX * kick + bx * back,
          rnd(1.4, 4) * k,
          vz * keep + sideZ * kick + bz * back,
          NaN,
          rnd(0.085, 0.135) * k,
          rnd(0.2, 0.38) * (0.8 + 0.2 * k),
          hot,
          cool,
          light,
          0.05,
        ); // (no bounce: one that skips off the road is left behind)
      }
      // A full charge crackles: glints jump off the tyre.
      if (tier >= 3 && light && Math.random() < 0.6 * amount) {
        const p = reset(this.p);
        p.shape = SHAPE.star;
        p.x = o.x + sideX * rnd(0, 0.35);
        p.y = o.y + rnd(0.1, 0.45);
        p.z = o.z + sideZ * rnd(0, 0.35);
        p.vx = vx * 0.9;
        p.vz = vz * 0.9;
        p.size = rnd(0.26, 0.42);
        p.life = 0.13;
        p.rot = rnd(0, TAU);
        p.fadeOut = 0.8;
        p.add = this.flavor.sparkLight;
        tint(p, hot, 1.5);
        this.field.spawn(p);
      }
      if (Math.random() < (0.55 + 0.12 * tier) * amount) {
        const carry = rnd(0.1, 0.25),
          side = rnd(0.3, 1.2);
        this.dust(
          o.x,
          o.y + 0.22,
          o.z,
          vx * carry + sideX * side,
          rnd(0.5, 1.3),
          vz * carry + sideZ * side,
          rnd(0.26, 0.38),
          1,
          o.y,
        );
      }
      this.debris(0.9 * amount, o.x, o.y + 0.1, o.z, vx * 0.8, vz * 0.8, sideX, sideZ, 0.7, o.y + 0.03);
    }
  }
  /**
   * A kart on a wall. The first touch after a gap is the hit: a flash, a ring and a shower of sparks, with whatever
   * the wall is made of breaking off it. After that the kart is grinding along it, trailing sparks.
   * `kart`: its index (to tell the two apart). `x,y,z`: where it touches, at road level. `nx,nz`: pointing off the
   * wall, back into the road. `vx,vz`: the kart's velocity. `intensity`: 0-1 with its speed.
   */
  wall(
    kart: number,
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    vx: number,
    vz: number,
    intensity: number,
    near = true,
  ) {
    const last = this.wallAt.get(kart);
    this.wallAt.set(kart, this.clock);
    const hit = (last === undefined || this.clock - last > WALL_HIT_GAP) && intensity >= WALL_HIT_MIN;
    const f = this.flavor,
      I = Math.min(1, Math.max(0, intensity)),
      amount = this.detail * (near ? 1 : 0.55),
      floor = y + 0.03;
    const cy = y + 0.5;
    this.flash(x, cy, z, vx, vz, hit ? 0.38 + 0.4 * I : 0.2, f.hot, hit);
    if (hit && I > 0.45) this.ring(x, cy, z, vx * 0.6, vz * 0.6, 0.34, f.hot, 0.5);
    for (let i = some((hit ? 9 + 14 * I : 3.5 + 5 * I) * amount); i > 0; i--) {
      const keep = rnd(0.55, 0.95),
        off = rnd(0.8, 4.5) * (hit ? 1.3 : 1);
      this.spark(
        x + rnd(-0.2, 0.2),
        y + rnd(0.2, 0.85),
        z + rnd(-0.2, 0.2),
        vx * keep + nx * off + rnd(-1, 1),
        rnd(0.5, 5) * (0.6 + 0.6 * I),
        vz * keep + nz * off + rnd(-1, 1),
        floor,
        rnd(0.085, 0.14) * (1 + 0.35 * I),
        rnd(0.28, 0.6),
        f.hot,
        f.cool,
      );
    }
    for (let i = some((hit ? 3 : 0.6) * amount); i > 0; i--) {
      const carry = rnd(0.1, 0.3),
        off = rnd(0.3, 1.4);
      this.dust(
        x + rnd(-0.3, 0.3),
        y + rnd(0.25, 0.6),
        z + rnd(-0.3, 0.3),
        vx * carry + nx * off,
        rnd(0.4, 1.4),
        vz * carry + nz * off,
        rnd(0.3, 0.44) * (hit ? 1.25 : 1),
        hit ? 1.1 : 0.8,
        y,
      );
    }
    this.debris((hit ? 8 * (0.5 + I) : 1) * amount, x, cy, z, vx * 0.4, vz * 0.4, nx, nz, hit ? 1.1 : 0.7, floor);
  }
  /**
   * Ran into something (an obstacle, a hazard, another kart): a flash and a burst all round.
   * `x,y,z`: where they met. `vx,vz`: how fast the wreck is still travelling. `intensity`: 0-1.
   */
  impact(x: number, y: number, z: number, intensity: number, vx = 0, vz = 0, near = true) {
    const f = this.flavor,
      I = Math.min(1.2, Math.max(0, intensity)),
      amount = this.detail * (near ? 1 : 0.55),
      floor = y - 0.67;
    this.flash(x, y, z, vx, vz, 0.3 + 0.42 * I, f.hot, I > 0.3);
    if (I > 0.5) this.ring(x, y, z, vx * 0.6, vz * 0.6, 0.36, f.hot, 0.5);
    for (let i = some((6 + 12 * I) * amount); i > 0; i--) {
      const a = rnd(0, TAU),
        lift = rnd(0.1, 1.2),
        sp = rnd(3, 9) * (0.55 + 0.6 * I),
        flat = Math.cos(lift) * sp;
      this.spark(
        x,
        y,
        z,
        vx * 0.45 + Math.cos(a) * flat,
        Math.sin(lift) * sp,
        vz * 0.45 + Math.sin(a) * flat,
        floor,
        rnd(0.085, 0.14) * (1 + 0.35 * I),
        rnd(0.28, 0.55),
        f.hot,
        f.cool,
      );
    }
    for (let i = some((1.5 + 3 * I) * amount); i > 0; i--) {
      const a = rnd(0, TAU),
        sp = rnd(0.5, 2);
      this.dust(
        x + rnd(-0.3, 0.3),
        y + rnd(-0.3, 0.2),
        z + rnd(-0.3, 0.3),
        vx * 0.25 + Math.cos(a) * sp,
        rnd(0.4, 1.5),
        vz * 0.25 + Math.sin(a) * sp,
        rnd(0.3, 0.46),
        1,
        floor,
      );
    }
    this.debris(7 * I * amount, x, y, z, vx * 0.4, vz * 0.4, 0, 0, 0.9, floor);
  }
  /**
   * Wheels back on the road after a jump: dust kicked out all round from under the kart, harder for a harder landing.
   * `x,y,z`: the kart, at road level. `intensity`: 0-1 and beyond (the Yeti's foot coming down is about 1.6).
   */
  landing(x: number, y: number, z: number, intensity: number, vx = 0, vz = 0, near = true) {
    const I = Math.max(0.15, intensity),
      amount = this.detail * (near ? 1 : 0.55);
    for (let i = some((4 + 9 * I) * amount); i > 0; i--) {
      const a = rnd(0, TAU),
        r = rnd(0.6, 1.25),
        sp = rnd(1.5, 4) * (0.6 + 0.6 * I),
        dx = Math.cos(a),
        dz = Math.sin(a);
      this.dust(
        x + dx * r,
        y + 0.2,
        z + dz * r,
        vx * 0.2 + dx * sp,
        rnd(0.2, 0.9),
        vz * 0.2 + dz * sp,
        rnd(0.3, 0.45) * (0.8 + 0.45 * Math.min(1.6, I)),
        1.05,
        y,
      );
    }
    this.debris(8 * I * amount, x, y + 0.15, z, vx * 0.3, vz * 0.3, 0, 0, 0.6 + 0.3 * I, y + 0.03);
    // Flattened: the ground itself jumps.
    if (I > 1.2) this.ring(x, y + 0.25, z, 0, 0, 0.9, this.flavor.dust, 0.55);
  }
  // The authoring model contains two rear wheel nodes. Their scene transforms
  // survive source GLB rotation, normalization, steering, and chassis rotation.
  // Only steam/shopping use custom exhaust locator nodes instead.
  /** `tint`: the player's chosen boost colour; one particle in three stays white-hot. */
  emitBoost(
    body: THREE.Group,
    group: THREE.Group,
    wheels: readonly THREE.Object3D[],
    style: KartStyle,
    heading: number,
    burst = false,
    tint?: number,
  ) {
    if (!BOOST_GRAPHICS_ENABLED) return;
    if (this.live.length >= this.max - 3) return;
    group.updateMatrixWorld(true);
    tmpForward.set(Math.sin(heading), 0, Math.cos(heading));
    const back = tmpForward.clone().negate();
    const side = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const origins: THREE.Vector3[] = [];
    if (style === 'steam' || style === 'shopping') {
      for (const name of ['boost_exhaust_L', 'boost_exhaust_R']) {
        const anchor = body.getObjectByName(name);
        if (anchor) {
          origins.push(anchor.getWorldPosition(new THREE.Vector3()));
        }
      }
    } else {
      for (const name of rearWheelNames) {
        const wheel = body.getObjectByName(name) ?? wheels.find((w) => w.name === name);
        if (wheel)
          origins.push(
            wheel.getWorldPosition(new THREE.Vector3()).addScaledVector(back, 0.36).addScaledVector(up, 0.04),
          );
      }
    }
    // A missing authored anchor should not make the kart lose its effect.
    if (!origins.length) {
      for (const sign of [-1, 1]) {
        const local = new THREE.Vector3(sign * 0.85, 0.55, -1.6);
        origins.push(group.localToWorld(local));
      }
    }
    const count = burst ? 3 : 1;
    for (const origin of origins) {
      for (let i = 0; i < count && this.live.length < this.max - 2; i++) {
        const variation = 0.82 + Math.random() * 0.35;
        let geometry: THREE.BufferGeometry,
          color: number,
          life: number,
          baseSize: number,
          opacity = 0.88,
          spin = 0;
        let velocity = back.clone().multiplyScalar(3.7 + Math.random() * 1.8);
        switch (style) {
          case 'shell':
            geometry = i % 3 === 0 ? this.sparkGeometry : this.bubbleGeometry;
            color = i % 3 === 0 ? 0xffd391 : Math.random() < 0.5 ? 0xf9c8ff : 0x7ff6ee;
            life = 0.42 + 0.14 * Math.random();
            baseSize = i % 3 === 0 ? 0.74 : 1.0;
            velocity.multiplyScalar(0.53).addScaledVector(up, 1.15);
            break;
          case 'steam':
            geometry = i % 4 === 0 ? this.sparkGeometry : this.steamGeometry;
            color = i % 4 === 0 ? 0xffac4e : Math.random() < 0.55 ? 0xece2cd : 0xb4b9c0;
            life = i % 4 === 0 ? 0.24 : 0.55 + Math.random() * 0.2;
            baseSize = i % 4 === 0 ? 0.55 : 1.2;
            velocity.multiplyScalar(0.32).addScaledVector(up, 2.0 + Math.random());
            opacity = i % 4 === 0 ? 0.92 : 0.64;
            spin = 1.8;
            break;
          case 'ufo':
            geometry = i % 3 === 0 ? this.ringGeometry : this.plasmaGeometry;
            color = i % 2 === 0 ? 0x5ffbff : 0xab68ff;
            life = 0.29 + Math.random() * 0.13;
            baseSize = i % 3 === 0 ? 1.25 : 1.05;
            velocity.multiplyScalar(1.0);
            spin = 7;
            break;
          case 'paper':
            geometry = this.paperGeometry;
            color = [0xe8ca95, 0xffe2a0, 0xfa7698, 0x86b8ff][(i + Math.floor(Math.random() * 4)) % 4];
            life = 0.65 + Math.random() * 0.18;
            baseSize = 0.8 + Math.random() * 0.5;
            spin = (Math.random() < 0.5 ? -1 : 1) * (7 + Math.random() * 7);
            velocity
              .multiplyScalar(0.46)
              .addScaledVector(up, 0.9)
              .addScaledVector(side, (Math.random() - 0.5) * 2.0);
            break;
          case 'shopping':
            geometry = i % 4 === 0 ? this.sparkGeometry : this.flameGeometry;
            color = [0xffb32b, 0xff5422, 0xffe785][i % 3];
            life = 0.15 + Math.random() * 0.12;
            baseSize = i % 4 === 0 ? 0.7 : 1.0;
            velocity.multiplyScalar(1.15).addScaledVector(up, 0.5);
            spin = 0;
            break;
          case 'cloud':
            geometry = i % 3 === 0 ? this.plasmaGeometry : this.lightningGeometry;
            color = i % 3 === 0 ? 0x9cfbff : Math.random() < 0.45 ? 0xffffff : 0x84b8ff;
            life = 0.19 + Math.random() * 0.13;
            baseSize = 1.0 + Math.random() * 0.4;
            spin = 8;
            velocity
              .multiplyScalar(0.65)
              .addScaledVector(up, 0.75)
              .addScaledVector(side, (Math.random() - 0.5) * 1.4);
            break;
          case 'iceshark': // powder snow and ice glints off the roller
            geometry = i % 3 === 0 ? this.sparkGeometry : this.bubbleGeometry;
            color = i % 3 === 0 ? 0xffffff : Math.random() < 0.5 ? 0xe8f8ff : 0x9fe4ff;
            life = 0.4 + Math.random() * 0.15;
            baseSize = i % 3 === 0 ? 0.6 : 1.05;
            spin = 3;
            velocity
              .multiplyScalar(0.5)
              .addScaledVector(up, 0.7)
              .addScaledVector(side, (Math.random() - 0.5) * 1.6);
            break;
          case 'timemachine': // orange flux fire laced with cyan arcs
            geometry = i % 2 === 0 ? this.flameGeometry : this.lightningGeometry;
            color = i % 2 === 0 ? (Math.random() < 0.5 ? 0xff8a1f : 0xffc44d) : 0x5fe8ff;
            life = 0.2 + Math.random() * 0.12;
            baseSize = 1.0 + Math.random() * 0.3;
            spin = 6;
            velocity.multiplyScalar(1.0).addScaledVector(up, 0.35);
            break;
          case 'suicart': // Sui-blue droplets
            geometry = i % 3 === 0 ? this.plasmaGeometry : this.bubbleGeometry;
            color = i % 3 === 0 ? 0xbfe2ff : 0x4da2ff;
            life = 0.28 + Math.random() * 0.12;
            baseSize = i % 3 === 0 ? 0.8 : 0.95;
            spin = 4;
            velocity.multiplyScalar(0.9).addScaledVector(up, 0.45);
            break;
        }
        if (tint !== undefined) color = i % 3 === 2 ? 0xffffff : tint;
        const material = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          depthWrite: false,
          side: THREE.DoubleSide,
          // A dark colour (black) would vanish when added to the scene: it is painted on instead, like smoke.
          blending:
            style === 'paper' || style === 'steam' || (tint !== undefined && darkTint(color))
              ? THREE.NormalBlending
              : THREE.AdditiveBlending,
        });
        const mesh = new THREE.Mesh(geometry, material);
        if (style === 'shopping') {
          // Cone tips point out of the actual tailpipes, along rearward motion.
          mesh.quaternion.setFromUnitVectors(up, back.clone().addScaledVector(up, 0.22).normalize());
        } else mesh.rotation.set(Math.random() * 2, Math.random() * Math.PI * 2, Math.random() * 2);
        const pos = origin.clone().addScaledVector(side, (Math.random() - 0.5) * 0.09);
        this.add(mesh, pos, velocity, style, baseSize * variation * this.boostScale, life, opacity, spin);
      }
    }
  }
  update(dt: number, eye?: THREE.Vector3) {
    this.clock += dt;
    this.field.update(dt, eye);
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.age += dt;
      if (p.age >= p.duration) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.live.splice(i, 1);
        continue;
      }
      p.mesh.position.addScaledVector(p.velocity, dt);
      const t = p.age / p.duration;
      const remaining = 1 - t;
      let growth = remaining;
      switch (p.behavior) {
        case 'shell':
          growth = 0.7 + t * 0.85;
          break; // bubbles drift upward and expand
        case 'steam':
          growth = 0.8 + t * 2.3;
          break; // escaping pressure plume
        case 'ufo':
          growth = 0.85 + (1 - t) * 0.5;
          p.mesh.rotation.z += p.spin * dt;
          break;
        case 'paper':
          growth = 1 - t * 0.38;
          p.mesh.rotation.y += p.spin * dt;
          p.mesh.rotation.z += p.spin * 0.6 * dt;
          break;
        case 'shopping':
          growth = remaining * 0.95;
          p.mesh.scale.y = p.initialSize * (1 + t);
          break;
        case 'cloud':
          growth = remaining + 0.3;
          p.mesh.rotation.z += p.spin * dt;
          break;
        default:
          growth = remaining;
          break;
      }
      p.mesh.scale.setScalar(Math.max(0.015, p.initialSize * growth));
      if (p.behavior === 'shopping') p.mesh.scale.y = p.initialSize * (0.8 + remaining * 0.9);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = p.opacity * Math.max(0, Math.min(1, remaining * 2));
    }
  }
}
