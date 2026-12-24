// Gameplay stats live in the shared simulation so the browser and the
// authoritative server can never disagree; this roster adds presentation.
import { KART_STATS, normalizedStat, type KartStats } from '../shared/sim/kartStats.ts';
export { normalizedStat, type KartStats };
export type KartStyle =
  'shell' | 'steam' | 'ufo' | 'paper' | 'shopping' | 'cloud' | 'iceshark' | 'timemachine' | 'suicart';
export type KartSpec = {
  id: string;
  name: string;
  subtitle: string;
  personality: string;
  color: number;
  accent: number;
  trim: number;
  style: KartStyle;
  stats: KartStats;
};
const stats = (id: KartStyle): KartStats => ({ ...KART_STATS[id] });
// Performance differences are intentionally modest so every vehicle can compete.
export const KARTS: readonly KartSpec[] = [
  {
    id: 'shell',
    name: 'Pearl Cruiser',
    subtitle: 'Reef racing go brrr.',
    personality: 'A scallop-shell hull, coral regalia and pearly trim. Graceful and precise through corners.',
    color: 0xf0abd3,
    accent: 0xffe7af,
    trim: 0x74c9c3,
    style: 'shell',
    stats: stats('shell'),
  },
  {
    id: 'steam',
    name: 'Brass Baron',
    subtitle: '',
    personality:
      'This steampunk car runs on coal, spite, and the tears of a Victorian engineer. A strong accelerator with deliberate steering.',
    color: 0x9b5b3b,
    accent: 0xe7b65f,
    trim: 0x345b56,
    style: 'steam',
    stats: stats('steam'),
  },
  {
    id: 'ufo',
    name: 'Saucer Sprint',
    subtitle: 'Alien engineering, earthly tires.',
    personality:
      'Sleek open-cockpit saucer with neon wheel rims and glowing energy cores. Ready to probe your neighbors.',
    color: 0x7fe6ed,
    accent: 0xb7ff74,
    trim: 0x735acf,
    style: 'ufo',
    stats: stats('ufo'),
  },
  {
    id: 'paper',
    name: 'Cardboardillac',
    subtitle: '',
    personality:
      'Corrugated cardboard luxury, patched together with duct tape and bodily fluids, degen approved. Nimble and tight through turns.',
    color: 0xf4dfa9,
    accent: 0xe9768e,
    trim: 0x516dbb,
    style: 'paper',
    stats: stats('paper'),
  },
  {
    id: 'shopping',
    name: 'Shop Rod',
    subtitle: '',
    personality:
      'A shopping cart assembled during a 72-hour meth binge by someone who kept muttering “needs more pipes”. Oversized rear tires, explosive launches.',
    color: 0xbac8d6,
    accent: 0xf2a931,
    trim: 0xe94747,
    style: 'shopping',
    stats: stats('shopping'),
  },
  {
    id: 'cloud',
    name: 'Storm Chaser',
    subtitle: 'Thunderstorm-powered cloud racer',
    personality: 'Sculpted storm-cloud body, lightning accents, blue wheels and twin turbines. Silky drifting.',
    color: 0xe8f5ff,
    accent: 0x95d9ff,
    trim: 0xb8a4ff,
    style: 'cloud',
    stats: stats('cloud'),
  },
  {
    id: 'iceshark',
    name: 'Ice Shark',
    subtitle: 'Resurfaces the rink. And your rivals.',
    personality:
      'A rink-resurfacing machine with a snow tank, a frozen roller and studded ice tires. Heavy, planted, and happiest sliding sideways.',
    color: 0x3d8fe0,
    accent: 0xe8f6ff,
    trim: 0x7fd8ff,
    style: 'iceshark',
    stats: stats('iceshark'),
  },
  {
    id: 'timemachine',
    name: 'Time Machine',
    subtitle: 'Shows up before the race starts.',
    personality:
      'Gull-wing stainless bodywork, glowing flux plumbing and turbine wheels. Slow to wind up, then it leaves the present behind.',
    color: 0x9aa1ad,
    accent: 0xff9a2e,
    trim: 0x35d4ff,
    style: 'timemachine',
    stats: stats('timemachine'),
  },
  {
    id: 'suicart',
    name: 'SuiCart',
    subtitle: 'Sub-second finality, now on four wheels.',
    personality:
      'A proper racing go-kart built from solid Sui-blue and chequered blocks, on slicks. Explosive launches and razor-sharp steering for the purists.',
    color: 0x4da2ff,
    accent: 0xffffff,
    trim: 0x0b2a66,
    style: 'suicart',
    stats: stats('suicart'),
  },
];
export const KART_STAT_LABELS: ReadonlyArray<[keyof KartStats, string]> = [
  ['acceleration', 'Acceleration'],
  ['topSpeed', 'Top speed'],
  ['steering', 'Steering'],
  ['drift', 'Drift'],
  ['brake', 'Brakes'],
];
