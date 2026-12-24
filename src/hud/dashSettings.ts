// saved copy without trusting it. A wallet keeps these in its profile; a guest's choices last for the visit.
import { SPEED_UNITS, type SpeedUnit } from './units.ts';

export type DashSize = 's' | 'm' | 'l';
export const DASH_SIZES: readonly DashSize[] = ['s', 'm', 'l'];
export const DASH_SIZE_SCALE: Record<DashSize, number> = { s: 0.88, m: 1, l: 1.14 };
/** How solid the glass is, in percent: low is see-through, high is nearly opaque. */
export const GLASS_MIN = 10,
  GLASS_MAX = 80,
  GLASS_STEP = 5,
  GLASS_DEFAULT = 30;

export type DashSettings = {
  units: SpeedUnit;
  glass: number;
  size: DashSize;
  /** Time gaps to the karts ahead and behind. */
  gaps: boolean;
  /** The lap progress line with every kart on it. */
  line: boolean;
  map: boolean;
  /** Glow in the player's boost colour instead of the standard cyan. */
  glow: boolean;
};

export function defaultDash(): DashSettings {
  return { units: 'kmh', glass: GLASS_DEFAULT, size: 'm', gaps: true, line: true, map: true, glow: false };
}
export function parseDash(raw: unknown): DashSettings {
  const d = defaultDash();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const glass =
    typeof r.glass === 'number' && Number.isFinite(r.glass) ? Math.round(r.glass / GLASS_STEP) * GLASS_STEP : d.glass;
  return {
    units: (SPEED_UNITS as readonly unknown[]).includes(r.units) ? (r.units as SpeedUnit) : d.units,
    glass: Math.min(GLASS_MAX, Math.max(GLASS_MIN, glass)),
    size: (DASH_SIZES as readonly unknown[]).includes(r.size) ? (r.size as DashSize) : d.size,
    gaps: r.gaps !== false,
    line: r.line !== false,
    map: r.map !== false,
    glow: r.glow === true,
  };
}
