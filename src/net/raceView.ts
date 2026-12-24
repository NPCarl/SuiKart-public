// What the game renders during an online race: the server's view of the race, built from the network client's
// interpolated karts and its own prediction, with the local kart moved to index 0 (main.ts follows kart 0).
import type { RaceState } from '../../shared/sim/index.ts';
import { requireTrack } from '../../shared/net/trackRegistry.ts';
import { raceFromSnapshot } from '../../shared/net/protocol.ts';
import type { NetClient } from './netClient.ts';

/** An online race in progress: its connection, and the race to draw this frame (null until the first snapshot). */
export type NetRace = { client: NetClient; view(): RaceState | null };

/** The race to draw for an online race (the release and the dev link): local kart first. Null until the first snapshot. */
export function netRaceView(client: NetClient): () => RaceState | null {
  return function view() {
    const s = client.start,
      karts = client.renderKarts(),
      snap = client.latestSnapshot();
    if (!s || !karts || !snap || s.you < 0) return null;
    const order = [s.you, ...karts.map((_, i) => i).filter((i) => i !== s.you)];
    const track = requireTrack(s.track);
    // The race's clock, the track's moving parts and the items come from our own prediction when there is one,
    // otherwise straight from the server's latest snapshot. The prediction is the race the player's own kart is
    // driving in: drawn from the snapshot's clock instead (as until 2026-11-28), the clam gates ran a fifth of a
    // second behind the ones the kart was hitting and stepped forward 20 times a second, and an item the player had
    const src = client.predicted ?? raceFromSnapshot(snap, s, track);
    // Kart indices move with the reorder, so a tow line's target index and a drop's owner index move too.
    const moved = new Map(order.map((from, to) => [from, to]));
    return {
      track,
      tick: src.tick,
      laps: s.laps,
      difficulty: 'hard',
      pace: src.pace,
      paceSteps: src.paceSteps,
      rngState: snap.r,
      finishCount: snap.f,
      finished: snap.fin === 1,
      stormTick: src.stormTick,
      wakeTick: src.wakeTick,
      wakeClock: src.wakeClock,
      items: src.items,
      itemSeed: src.itemSeed,
      pickups: src.pickups,
      drops: src.drops.map((d) => ({ ...d, owner: moved.get(d.owner) ?? -1 })),
      karts: order.map((i) => {
        const k = karts[i];
        return k.towTarget >= 0 ? { ...k, towTarget: moved.get(k.towTarget) ?? -1 } : k;
      }),
      events: [],
    };
  };
}
/** Server kart indices in render order (local kart first), as netRaceView() lays them out. */
export function renderOrder(start: { you: number; kartIds: string[] }): number[] {
  return [start.you, ...start.kartIds.map((_, i) => i).filter((i) => i !== start.you)];
}
