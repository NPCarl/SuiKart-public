// Sounds a track makes by itself, whoever is near: an icicle landing in the road, the Yeti's footsteps.
// Pure functions of the sim clocks (no DOM, no Web Audio), so they are unit-tested in
// scripts/test-audio.mjs and every client hears the same thing at the same tick. Keys are the track ids
// used by TRACK_AUDIO; each sound named here must be listed under that profile's `worldSfx`.
import * as SNOFI from '../../shared/sim/tracks/snoFiSummitLayout.ts';

export type WorldSound = {
  sfx: string;
  x: number;
  z: number;
  /** Beyond this many metres it is inaudible (a giant's footstep carries much further than a kart's bump). */
  range: number;
  /** Loudness 0..1 before distance. */
  gain: number;
};

/**
 * What the track itself sounds like on sim tick `tick`. `woke` is the track's wake clock at that tick
 * (-1 while its sleeper sleeps) and `wokePrev` the same clock one tick earlier: the clock can stand still
 * (the Yeti waiting beside Chalet Row for the leader), and nothing may repeat while it does.
 */
type WorldFn = (tick: number, woke: number, wokePrev: number) => WorldSound[];

/** An icicle is heard up to here; the Yeti's ordinary steps and his stomps across the road further. */
const ICICLE_RANGE = 50,
  STEP_RANGE = 450,
  STOMP_RANGE = 550;

const snofi: WorldFn = (tick, woke, wokePrev) => {
  const out: WorldSound[] = [];
  // Falling icicles (the sim's geysers): each lands, and turns solid, on the tick its phase becomes 2.
  for (const g of SNOFI.GEYSERS) {
    if (SNOFI.geyserPhase(g, tick) !== 2 || SNOFI.geyserPhase(g, tick - 1) === 2) continue;
    const p = SNOFI.MAIN_RIBBON.pointAt(g.u, SNOFI.geyserLateral(g, tick));
    out.push({ sfx: 'snofi-icicle-fall', x: p.x, z: p.z, range: ICICLE_RANGE, gain: 1 });
  }
  // The Yeti's footsteps: every step of his walk, not only the four that land on the road. None while he
  // sleeps, gets up or stands, and none while his clock is stopped.
  if (woke >= SNOFI.YETI.wakeTicks && woke !== wokePrev) {
    const t = SNOFI.yetiWalkTick(woke);
    if (t > 0 && t < SNOFI.YETI_WALK_TICKS)
      for (const st of SNOFI.YETI_STEPS) {
        if (st.land !== t) continue;
        out.push({
          sfx: 'snofi-yeti-stomp',
          x: st.x,
          z: st.z,
          range: st.stomp ? STOMP_RANGE : STEP_RANGE,
          gain: st.stomp ? 1 : 0.75,
        });
      }
  }
  return out;
};

export const WORLD_SOUNDS: Readonly<Record<string, WorldFn>> = { snofi };

/** The track's own sounds on one sim tick ([] for a track that makes none). */
export function worldSoundsAt(trackId: string, tick: number, woke: number, wokePrev: number): WorldSound[] {
  return WORLD_SOUNDS[trackId]?.(tick, woke, wokePrev) ?? [];
}
