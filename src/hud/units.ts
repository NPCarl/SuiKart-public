// Speed units for everything a player reads: the race dashboard, the results and the badge wording.
// The sim works in metres per second; this only changes what is shown. Tested in scripts/test-dash.mjs.

export type SpeedUnit = 'kmh' | 'mph';
export const SPEED_UNITS: readonly SpeedUnit[] = ['kmh', 'mph'];
export const KMH_PER_MS = 3.6;
export const MPH_PER_MS = 3600 / 1609.344;

/** A speed in metres per second as the whole number shown on screen. */
export function speedNumber(ms: number, unit: SpeedUnit): number {
  return Math.round(Math.max(0, ms) * (unit === 'mph' ? MPH_PER_MS : KMH_PER_MS));
}
/** The dashboard's unit label. */
export const unitLabel = (unit: SpeedUnit): string => (unit === 'mph' ? 'MPH' : 'KM/H');
/** "187 km/h" or "116 mph". */
export const speedText = (ms: number, unit: SpeedUnit): string =>
  speedNumber(ms, unit) + (unit === 'mph' ? ' mph' : ' km/h');
/**
 * Wording written in km/h ("Reach 240 km/h") in the player's unit ("Reach 149 mph"). The goal itself does not
 * move: badges are still judged in km/h, so the rounded mph figure can differ from it by less than 1 mph.
 */
export function localiseSpeeds(text: string, unit: SpeedUnit): string {
  if (unit !== 'mph') return text;
  return text.replace(/(\d+(?:\.\d+)?)\s*km\/h/gi, (_, n: string) => Math.round(Number(n) / 1.609344) + ' mph');
}
