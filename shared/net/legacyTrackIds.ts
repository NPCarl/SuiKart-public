// Ids the tracks had before their renames (2026-11-22): Aisle 9 Mayhem became Downpour Drift and
// Waterpark Washout became Sno-Fi Summit. Saved records, race logs and server settings may still name the
// old ids, so they resolve to the current track. Nothing sends them any more. Kept in its own small module
// so the profile code can use it without loading every track.
export const LEGACY_TRACK_IDS: Readonly<Record<string, string>> = {
  'aisle-9-mayhem': 'downpour-drift',
  'waterpark-washout': 'sno-fi-summit',
};
/** The current id for `id`: an old id becomes its track's new one; anything else comes back unchanged. */
export function canonicalTrackId(id: string): string {
  return Object.hasOwn(LEGACY_TRACK_IDS, id) ? LEGACY_TRACK_IDS[id] : id;
}
