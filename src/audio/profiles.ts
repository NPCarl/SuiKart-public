// What each track sounds like: its song, which sound plays for each of its
// hazards, and what its walls, obstacles and ground sound like. Keys under
// `hazardSfx` are the HazardDef.kind strings used by the shared simulation, so a
// new hazard kind without an entry is caught by scripts/test-audio.mjs.
// Keys of TRACK_AUDIO are the track ids main.ts uses (coral, downpour, fiftyfun, snofi).

export type TrackAudioProfile = {
  /** Key into MUSIC. Loops for as long as the race runs. A track without one races without music. */
  music?: string;
  /** HazardDef.kind -> SFX name, played when a kart hits that hazard. */
  hazardSfx: Readonly<Record<string, string>>;
  /** Driving into one of the track's fixed obstacles (kelp stalks, parked saucers, street furniture). Default: the common bump. */
  obstacleSfx?: string;
  /** The first touch of a wall at speed (what the track's walls are made of). Default: the common scrape. */
  wallHitSfx?: string;
  /** Grinding along a wall. Default: the common scrape. */
  wallScrapeSfx?: string;
  /** Touching down after a jump (what the track's ground is made of). Default: the common landing. */
  landingSfx?: string;
  /** Played when a hazard sticks to the kart (urchin): sim 'stuck' event with intensity 1. */
  stuckSfx?: string;
  /** Played when a sticky surface zone traps the kart (goo): sim 'stuck' event with intensity 0. */
  stickySurfaceSfx?: string;
  /** Played when a hazard comes down on a kart and squashes it flat (sim 'squash' event): all of them at once. */
  squashSfx?: readonly string[];
  /** Played while a kart slides across a low-grip surface zone. */
  slickSfx?: string;
  /**
   * Looping sounds heard for as long as the player's kart is inside an active surface zone of one of `kinds` (the
   * saucer's gravity field, Sno-Fi's water and ice). `moving`: it fades with the kart's speed (tyres in water, on
   * ice), silent when stopped.
   */
  zoneLoops?: readonly { readonly kinds: readonly string[]; readonly sfx: string; readonly moving?: boolean }[];
  /** A looping sound from the moment the track's storm breaks (the final lap) to the end of the race. */
  stormLoop?: string;
  /** Heard by everyone when the track's sleeper wakes (sim 'wake' event). */
  wakeSfx?: string;
  /** Sounds the track makes by itself, on the sim clock, whoever is near (see worldSounds.ts). */
  worldSfx?: readonly string[];
};

export const TRACK_AUDIO: Readonly<Record<string, TrackAudioProfile>> = {
  // Under water: walls and kelp sound muffled and bubbly.
  coral: {
    music: 'music-coral-city',
    hazardSfx: { urchin: 'hazard-urchin', 'clam-gate': 'hazard-clam', jellyfish: 'hazard-jellyfish' },
    obstacleSfx: 'hazard-kelp',
    wallHitSfx: 'coral-wall-hit',
    wallScrapeSfx: 'coral-wall-scrape',
    stuckSfx: 'hazard-urchin',
  },
  // The sim's hazard kinds kept their grocery-store names from the original layout: rolling cans are cargo drones, the scrubber is the sweeper.
  downpour: {
    music: 'music-downpour-drift',
    hazardSfx: { 'rolling-can': 'hazard-drone', scrubber: 'hazard-sweeper' },
    // Steel barriers and street furniture in the rain; the common metal scrape suits the barriers as it is.
    obstacleSfx: 'hazard-street',
    wallHitSfx: 'downpour-wall-hit',
    landingSfx: 'downpour-landing',
    slickSfx: 'zone-puddle',
    stickySurfaceSfx: 'zone-goo',
  },
  // The saucer's gravity field hums for as long as you are under it.
  fiftyfun: {
    music: 'music-area-fifty-fun',
    hazardSfx: {
      alien: 'hazard-alien',
      'containment-door': 'hazard-blast-door',
      tug: 'hazard-tug',
      drum: 'hazard-barrel',
      tumbleweed: 'hazard-tumbleweed',
    },
    // Precast concrete walls, parked saucers, dry desert floor; the common scrape suits concrete as it is.
    obstacleSfx: 'hazard-saucer',
    wallHitSfx: 'fiftyfun-wall-hit',
    landingSfx: 'fiftyfun-landing',
    stickySurfaceSfx: 'zone-toxic',
    zoneLoops: [{ kinds: ['gravity'], sfx: 'zone-gravity-loop' }],
  },
  // Ice and snow everywhere: walls crack, icicles shatter, the Yeti is heard walking, and the
  // final-lap blizzard howls. The sim's hazard kinds kept their waterpark names: tube = giant snowball,
  // raft = runaway bobsled, geyser = falling icicle; the groomer grinds round Crevasse Gorge. The slippery zones
  // are glassy ice (the ribbons before the gate, the lake's sheen, the Ice Cave's patch): they hiss while you slide
  snofi: {
    music: 'music-sno-fi-summit',
    hazardSfx: {
      tube: 'hazard-snowball',
      raft: 'hazard-bobsled',
      geyser: 'hazard-icicle',
      'yeti-foot': 'hazard-yeti-foot',
      groomer: 'hazard-groomer',
    },
    wallHitSfx: 'snofi-wall-hit',
    wallScrapeSfx: 'snofi-wall-scrape',
    landingSfx: 'snofi-landing',
    slickSfx: 'zone-ice',
    zoneLoops: [
      { kinds: ['shallows', 'flume'], sfx: 'zone-water-loop', moving: true },
      { kinds: ['ice', 'algae', 'wave'], sfx: 'zone-ice-loop', moving: true },
    ],
    stormLoop: 'snofi-blizzard-loop',
    wakeSfx: 'snofi-yeti-wake',
    // stepped on by the Yeti: his footstep right on top of you, and his grunt
    squashSfx: ['snofi-yeti-stomp', 'hazard-yeti-foot'],
    worldSfx: ['snofi-icicle-fall', 'snofi-yeti-stomp'],
  },
};

/** Every track-specific sound a profile can trigger (to preload when the track is picked). */
export function profileSounds(p: TrackAudioProfile): string[] {
  const names = new Set<string>(Object.values(p.hazardSfx));
  if (p.stuckSfx) names.add(p.stuckSfx);
  if (p.slickSfx) names.add(p.slickSfx);
  if (p.stickySurfaceSfx) names.add(p.stickySurfaceSfx);
  for (const z of p.zoneLoops ?? []) names.add(z.sfx);
  for (const n of [
    p.obstacleSfx,
    p.wallHitSfx,
    p.wallScrapeSfx,
    p.landingSfx,
    p.stormLoop,
    p.wakeSfx,
    ...(p.squashSfx ?? []),
    ...(p.worldSfx ?? []),
  ])
    if (n) names.add(n);
  return [...names];
}
