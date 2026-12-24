import * as THREE from 'three';

/**
 * Coral City Circuit is an entirely new, independent course.
 * The existing Oval Jump Test, ramps, AI and collision system are untouched.
 *
 * Units are metres. The path is an art/geometry foundation; it is NOT yet
 * connected to the race runtime or marked playable in the track picker.
 */
export const CORAL_CITY_ID = 'coral-city-circuit';
export const CORAL_CITY_NAME = 'Coral City Circuit';
export const CORAL_CITY_TARGET_LAP_SECONDS = 80;
export const CORAL_CITY_ROAD_WIDTH = 20; // Oval Jump Test is 13.
export const CORAL_CITY_ROAD_Y = 0.14;

// Ordered anticlockwise, X/Z ground-plane route. No background or decorative
// mesh is a substitute for the continuous, drivable road we will build here.
export const CORAL_CITY_CONTROL_POINTS: ReadonlyArray<readonly [number, number]> = [
  [270, 0], // Plaza starting grid, east edge
  [270, 90],
  [205, 164], // Sunlit Crown boulevard
  [90, 190],
  [-43, 175], // First high-speed overtaking zone
  [-141, 211],
  [-232, 181], // Cathedral reef approach
  [-262, 99],
  [-228, 30],
  [-142, 0], // Shell Market sector entry
  [-112, -77],
  [-185, -150], // Downtown sweeping bends
  [-237, -241],
  [-198, -327], // Glass reef causeway
  [-95, -361],
  [52, -331], // Long return / final-sector boost
  [138, -262],
  [206, -194],
  [267, -103], // Final banked approach to start grid
];

const wrap01 = (v: number) => ((v % 1) + 1) % 1;
const points = CORAL_CITY_CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, CORAL_CITY_ROAD_Y, z));
export const coralCityCurve = new THREE.CatmullRomCurve3(points, true, 'centripetal');
coralCityCurve.arcLengthDivisions = 2400;
export const CORAL_CITY_LENGTH_METRES = coralCityCurve.getLength();

export type CoralCitySector = {
  readonly id: string;
  readonly title: string;
  readonly from: number;
  readonly to: number;
  readonly designIntent: string;
};
export const CORAL_CITY_SECTORS: readonly CoralCitySector[] = [
  {
    id: 'pearl-plaza',
    title: 'Pearl Plaza & Sunlit Boulevard',
    from: 0,
    to: 1 / 3,
    designIntent: 'Wide starting grid, luminous shell streetlights, coral skyline and two overtaking straights.',
  },
  {
    id: 'cathedral-market',
    title: 'Cathedral Reef & Shell Market',
    from: 1 / 3,
    to: 2 / 3,
    designIntent: 'Enormous traversable coral arch, sculpted reef facades, market canopy and timed urchin hazards.',
  },
  {
    id: 'glass-causeway',
    title: 'Glass Causeway & Tidal Gardens',
    from: 2 / 3,
    to: 1,
    designIntent: 'Transparent causeway, jellyfish lanterns, tidal current boost and sweeping return to city.',
  },
] as const;

export type CoralCityHazardDesign = {
  readonly id: string;
  readonly kind: 'urchin' | 'shell-gate' | 'jellyfish' | 'tidal-current';
  readonly progress: number; // Fraction of centreline lap, reserved in the design.
  readonly lane: number; // Signed offset in metres.
  readonly notes: string;
};
// DESIGN markers only. Physics, damage and activation must be authored and
// tested before this course may become playable.
export const CORAL_CITY_HAZARD_DESIGNS: readonly CoralCityHazardDesign[] = [
  {
    id: 'urchin-a',
    kind: 'urchin',
    progress: 0.385,
    lane: -4.6,
    notes: 'Telegraphed stationary spine cluster; leave a clear inside lane.',
  },
  {
    id: 'urchin-b',
    kind: 'urchin',
    progress: 0.435,
    lane: 4.8,
    notes: 'Complementary line choice; never block the whole road.',
  },
  {
    id: 'shell-gate-a',
    kind: 'shell-gate',
    progress: 0.545,
    lane: 0,
    notes: 'Large readable swinging shell gate; safe passage during every cycle.',
  },
  {
    id: 'jellyfish-a',
    kind: 'jellyfish',
    progress: 0.735,
    lane: -5.2,
    notes: 'Slow lateral float, avoid bright strobing.',
  },
  {
    id: 'tidal-boost-a',
    kind: 'tidal-current',
    progress: 0.865,
    lane: 0,
    notes: 'Wide, legible water-flow speed lane on return straight.',
  },
];

export function coralCityPoint(progress: number, lane = 0): THREE.Vector3 {
  const u = wrap01(progress);
  const p = coralCityCurve.getPointAt(u);
  if (!lane) return p;
  const t = coralCityCurve.getTangentAt(u).normalize();
  return p.add(new THREE.Vector3(t.z, 0, -t.x).multiplyScalar(lane));
}
export function coralCityTangent(progress: number): THREE.Vector3 {
  return coralCityCurve.getTangentAt(wrap01(progress)).normalize();
}
export function coralCityHeading(progress: number): number {
  const t = coralCityTangent(progress);
  return Math.atan2(t.x, t.z);
}

// A sampled nearest-path query for future AI, collision and lap code.
// A higher-performance spatial lookup can replace the sampling implementation
// without altering the public path contract.
const SAMPLE_COUNT = 768;
let lookup: THREE.Vector3[] | null = null;
function getLookup(): THREE.Vector3[] {
  if (!lookup) lookup = Array.from({ length: SAMPLE_COUNT }, (_, i) => coralCityPoint(i / SAMPLE_COUNT));
  return lookup;
}
export type CoralCityLocation = {
  readonly progress: number;
  readonly distance: number;
  readonly lane: number;
  readonly heading: number;
};
export function nearestCoralCity(position: { x: number; z: number }): CoralCityLocation {
  const samples = getLookup();
  let minDistanceSq = Infinity,
    bestU = 0,
    bestLane = 0,
    bestHeading = 0;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const a = samples[i],
      b = samples[(i + 1) % SAMPLE_COUNT];
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const frac =
      lengthSq > 1e-8 ? THREE.MathUtils.clamp(((position.x - a.x) * dx + (position.z - a.z) * dz) / lengthSq, 0, 1) : 0;
    const closestX = a.x + frac * dx,
      closestZ = a.z + frac * dz;
    const ex = position.x - closestX,
      ez = position.z - closestZ;
    const distanceSq = ex * ex + ez * ez;
    if (distanceSq < minDistanceSq) {
      minDistanceSq = distanceSq;
      bestU = wrap01((i + frac) / SAMPLE_COUNT);
      const invLen = lengthSq > 1e-8 ? 1 / Math.sqrt(lengthSq) : 0;
      bestLane = (ex * dz - ez * dx) * invLen;
      bestHeading = Math.atan2(dx, dz);
    }
  }
  return { progress: bestU, distance: Math.sqrt(minDistanceSq), lane: bestLane, heading: bestHeading };
}
