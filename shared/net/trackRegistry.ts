// Track registry shared by the race server and the network client. A race
// names its track by id (in the race log, the start message and snapshots),
// so both sides must resolve ids identically. New tracks (e.g. Coral City)
// only need to be added here.
import type { TrackDef } from '../sim/track.ts';
import { CORAL_CITY_TRACK } from '../sim/tracks/coralCity.ts';
import { DOWNPOUR_TRACK } from '../sim/tracks/downpourDrift.ts';
import { FIFTYFUN_TRACK } from '../sim/tracks/areaFiftyFun.ts';
import { SNOFI_TRACK } from '../sim/tracks/snoFiSummit.ts';
import { canonicalTrackId, LEGACY_TRACK_IDS } from './legacyTrackIds.ts';
export { canonicalTrackId, LEGACY_TRACK_IDS };

// The Oval Jump Test is no longer a playable track; tests register it themselves as a fixture.
const TRACKS = new Map<string, TrackDef>(
  [CORAL_CITY_TRACK, DOWNPOUR_TRACK, FIFTYFUN_TRACK, SNOFI_TRACK].map((t) => [t.id, t]),
);
// Every old id must point at a real track.
for (const [old, id] of Object.entries(LEGACY_TRACK_IDS))
  if (!TRACKS.has(id)) throw new Error('Legacy track id ' + old + ' points at unknown track ' + id);
/** Register an additional track (call once at module load). Ids are unique. */
export function registerTrack(track: TrackDef): void {
  const existing = TRACKS.get(track.id);
  if (existing && existing !== track) throw new Error('Duplicate track id ' + track.id);
  TRACKS.set(track.id, track);
}
export function getTrack(id: string): TrackDef | undefined {
  return TRACKS.get(canonicalTrackId(id));
}
export function requireTrack(id: string): TrackDef {
  const t = TRACKS.get(canonicalTrackId(id));
  if (!t) throw new Error('Unknown track id ' + id);
  return t;
}
export function trackIds(): string[] {
  return [...TRACKS.keys()];
}
export const DEFAULT_TRACK_ID = CORAL_CITY_TRACK.id;
