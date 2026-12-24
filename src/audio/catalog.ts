// The single list of every sound the game knows about. The renderer, the
// placeholder synth, the asset checker and the Sound Board page all read this,
// so adding a sound means adding one entry here (plus a file or a placeholder).
//
// Files live in public/audio/sfx/<name>.<ext> and public/audio/music/<name>.<ext>
// (ext: mp3, wav, ogg or m4a). A file with the exact name replaces the built-in
// placeholder automatically; no code change is needed.

export type SfxScope = 'common' | 'coral' | 'downpour' | 'fiftyfun' | 'snofi';
export type SfxDef = {
  /** Which tracks use it: common sounds are heard on every track. */
  scope: SfxScope;
  /** Loops forever while active (engine, tyre squeal) instead of playing once. */
  loop?: boolean;
  /** Base loudness 0..1 before the player's volume settings. */
  gain: number;
  /** One-shots: seconds to fade in over when played, so the sound cannot start with a crack. */
  attack?: number;
  label: string;
  /** Ready-to-paste text prompt for an AI sound-effect generator. */
  prompt: string;
};

export const SFX: Readonly<Record<string, SfxDef>> = {
  // ---- common to every track
  // Idle and throttle-up are made from the steady recording (scripts/engine-sets.mjs), so all three match; rivals
  // use the steady loop alone.
  'engine-loop': {
    scope: 'common',
    loop: true,
    gain: 0.5,
    label: 'Kart engine: steady throttle',
    prompt:
      'Small sporty kart engine with a deep, low, bassy burble at a steady cruise, rich and smooth like a tiny muscle car heard from behind, warm low end, not loud, not raspy, no revving, no pops or backfires, constant pitch, seamless loop',
  },
  'engine-idle': {
    scope: 'common',
    loop: true,
    gain: 0.5,
    label: 'Kart engine: idle',
    prompt:
      '(made from the steady-throttle recording: the same loop slowed to 0.55x and muffled, see scripts/engine-sets.mjs)',
  },
  'engine-rev-up': {
    scope: 'common',
    gain: 0.5,
    label: 'Kart engine: throttle up',
    prompt:
      '(made from the steady-throttle recording: a 1.6 s sweep from idle up to full throttle, see scripts/engine-sets.mjs)',
  },
  'drift-loop': {
    scope: 'common',
    loop: true,
    gain: 0.5,
    label: 'Drift tyre screech',
    prompt:
      'Looping car tyre screech on dry tarmac, continuous high rubber squeal, rubber only with no engine, metal or grinding, seamless loop, 2.5 seconds',
  },
  // Owner, 2026-11-23: the boost pad sounded like a gunshot (that take reached full level in 3 ms). It now fades in.
  'boost-pad': {
    scope: 'common',
    gain: 0.75,
    attack: 0.09,
    label: 'Boost pad',
    prompt:
      'Smooth sci-fi warp pad, a soft airy whoosh that fades in gently and glides upward in pitch with a wobbly warping shimmer, like slipping into a warp tunnel, no attack, no bang, no crack, no gunshot, no impact, gentle fade in and out, 1 second',
  },
  'drift-boost': {
    scope: 'common',
    gain: 0.8,
    label: 'Drift boost (mini-turbo)',
    prompt:
      'Short rising whoosh, a quick zip of air sweeping up in pitch, airy and smooth, no pop, no bubble, 0.6 seconds',
  },
  turbo: {
    scope: 'common',
    gain: 0.9,
    label: 'Turbo (double-tap boost)',
    prompt:
      'Jet afterburner whoosh that swells fast, roars briefly and trails off as wind, soft start, no bang, no gunshot, 1.3 seconds',
  },
  impact: {
    scope: 'common',
    gain: 0.7,
    label: 'Bump / wall hit',
    prompt: 'Cartoon kart bump, soft rubbery thud with a small squeak, 0.3 seconds',
  },
  'kart-bump': {
    scope: 'common',
    gain: 0.75,
    label: 'Kart-to-kart collision',
    prompt:
      'Two go-karts bumping side to side, a solid punchy crunch of hard plastic bodywork and rubber bumpers knocking together with a short metallic rattle, arcade racing, 0.4 seconds',
  },
  'wall-scrape': {
    scope: 'common',
    gain: 0.55,
    label: 'Wall scrape (grinding a wall)',
    prompt: 'Short metal-on-concrete scrape with a few crackling sparks, kart grinding along a wall, 0.3 seconds',
  },
  // A track may swap 'impact' (first touch of a wall), 'wall-scrape' and 'landing' for its own: see profiles.ts.
  landing: {
    scope: 'common',
    gain: 0.7,
    label: 'Landing after a jump',
    prompt: 'Go-kart landing after a jump, suspension thump with a short rattle, 0.4 seconds',
  },
  launch: {
    scope: 'common',
    gain: 0.6,
    label: 'Ramp take-off',
    prompt: 'Quick springy whoosh as a kart leaves a ramp, 0.5 seconds',
  },
  fall: {
    scope: 'common',
    gain: 0.7,
    label: 'Falling off the track',
    prompt:
      'Cartoon falling off a cliff, a clean slide whistle gliding down in pitch with rushing wind, ending in a faint distant thud, dry, no water, no bubbles, 1.1 seconds',
  },
  respawn: { scope: 'common', gain: 0.6, label: 'Respawn', prompt: 'Short magical bubbly pop-in chime, 0.6 seconds' },
  'countdown-beep': {
    scope: 'common',
    gain: 0.7,
    label: 'Countdown beep',
    prompt: 'Single clean race countdown beep, medium pitch, 0.2 seconds',
  },
  'countdown-go': {
    scope: 'common',
    gain: 0.8,
    label: 'Countdown GO',
    prompt: 'Higher brighter race start GO beep with a little sparkle, 0.6 seconds',
  },
  lap: { scope: 'common', gain: 0.7, label: 'Lap complete', prompt: 'Short cheerful lap complete chime, 0.7 seconds' },
  finish: {
    scope: 'common',
    gain: 0.9,
    label: 'Race finish',
    prompt: 'Triumphant short arcade race finish fanfare, 2 seconds',
  },
  'ui-click': {
    scope: 'common',
    gain: 0.5,
    label: 'Menu button click',
    prompt: 'Soft glossy menu button click, 0.1 seconds',
  },
  // ---- Horns (the player's horn button, and a toot when they win; picked on the profile page)
  'horn-beep': {
    scope: 'common',
    gain: 0.7,
    label: 'Horn: beep beep',
    prompt: 'Two quick cheerful toy car horn beeps, bright and friendly, cartoon go-kart, 0.5 seconds',
  },
  'horn-clown': {
    scope: 'common',
    gain: 0.7,
    label: 'Horn: clown honk',
    prompt: 'Single squeezy rubber bulb clown horn honk, comedic, 0.4 seconds',
  },
  'horn-air': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: air horn',
    prompt: 'Short loud truck air horn blast, punchy, 0.6 seconds, no echo',
  },
  'horn-foghorn': {
    scope: 'common',
    gain: 0.7,
    label: 'Horn: foghorn',
    prompt: 'Deep low ship foghorn, short single blast, warm and booming, 0.9 seconds',
  },
  'horn-bubble': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: bubble pop',
    prompt: 'Playful underwater bubble horn, three quick rising bloops ending in a pop, 0.5 seconds',
  },
  'horn-fanfare': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: fanfare',
    prompt: 'Tiny triumphant three-note trumpet fanfare horn, arcade, 0.7 seconds',
  },
  // The Badge horns (shared/progression/perks.ts): only wallets that earned the badge can pick them.
  // Owner, 2026-11-24: of three rounds of generated horns only the kazoo stayed; the Ah-ooga is a free recording.
  // A free recording: BigSoundBank "Party horn #2" (#1554), saved as public/audio/sfx/horn-party.mp3 (docs/AUDIO_CREDITS.md).
  'horn-party': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: Party Horn',
    prompt: 'A party blower toot (a recording, not generated)',
  },
  'horn-rooster': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: Rooster',
    prompt: 'A rooster crowing (a recording, not generated)',
  },
  'horn-moo': {
    scope: 'common',
    gain: 0.7,
    label: 'Horn: Moo',
    prompt: 'A cow mooing (a recording, not generated)',
  },
  'horn-goat': {
    scope: 'common',
    gain: 0.7,
    label: 'Horn: Goat',
    prompt: 'A goat bleating (a recording, not generated)',
  },
  'horn-kazoo': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: Kazoo (Testnet Survivor)',
    prompt:
      'Goofy kazoo car horn: a quick buzzy kazoo toot-toot, silly and cheerful, go-kart arcade, 0.7 seconds, dry, no echo',
  },
  // saved as public/audio/sfx/horn-ahooga.mp3 (docs/AUDIO_CREDITS.md).
  'horn-ahooga': {
    scope: 'common',
    gain: 0.65,
    label: 'Horn: Ah-ooga',
    prompt:
      'Antique Model T electric klaxon horn going AH-OOGA: a raspy mechanical buzzing diaphragm that swoops up in pitch on AH then wobbles down on OOGA, two clear syllables, comedic old-timey, 1.2 seconds, dry, no echo',
  },
  // ---- Items
  'item-pickup': {
    scope: 'common',
    gain: 0.6,
    label: 'Item pickup (taking an item off the road)',
    prompt: 'Bright short arcade pickup chime with a soft electric shimmer, 0.3 seconds',
  },
  'item-tow-hook': {
    scope: 'common',
    gain: 0.75,
    label: 'Tow Hook',
    prompt: 'Cartoon grappling hook firing and latching, springy twang then a fast winch whirr, 0.8 seconds',
  },
  'item-backwash': {
    scope: 'common',
    gain: 0.75,
    label: 'Backwash',
    prompt: 'Powerful rush of churning water thrown from a boat wake, low rumble with spray, 1.5 seconds',
  },
  'item-jammer': {
    scope: 'common',
    gain: 0.7,
    label: 'Jammer',
    prompt: 'Short electronic jamming burst, static crackle with a descending buzz, 0.7 seconds',
  },
  'item-phase-shift': {
    scope: 'common',
    gain: 0.7,
    label: 'Phase Shift',
    prompt: 'Ghostly sci-fi phase shimmer, airy rising hum with a glassy sparkle, 0.8 seconds',
  },
  'item-bubble-trap': {
    scope: 'common',
    gain: 0.7,
    label: 'Bubble Trap (dropped, thrown, or catching a kart)',
    prompt: 'Cartoon soap bubble being blown, wet rising bloop with a soft wobble, 0.6 seconds',
  },
  'item-bubble-shield': {
    scope: 'common',
    gain: 0.7,
    label: 'Bubble Shield (going up)',
    prompt:
      'Large bubble inflating around a kart, quick stream of underwater bubbles swelling into one big round wobbly bwoomp, no chime, 1 second',
  },
  'item-squid-ink': {
    scope: 'common',
    gain: 0.75,
    label: 'Squid Ink',
    prompt: 'Cartoon squid squirting ink, wet squelchy spurt with a splat, 0.6 seconds',
  },
  'item-whirlpool': {
    scope: 'common',
    gain: 0.75,
    label: 'Whirlpool',
    prompt:
      'Toilet flushing, a powerful whooshing swirl of water circling a bowl and sucked down the pipe, ending in a deep slurping gurgle, no lever click, 1.6 seconds',
  },
  'item-hit': {
    scope: 'common',
    gain: 0.8,
    label: 'Item hit (an item catches a kart)',
    prompt: 'Cartoon water splash impact, a wet slap with a short spray, 0.5 seconds',
  },
  'item-bubble-pop': {
    scope: 'common',
    gain: 0.8,
    label: 'Bubble pop (a shield pops or bursts)',
    prompt: 'Big cartoon bubble pop, sharp wet pop with a tiny sparkle of droplets, 0.3 seconds',
  },
  // ---- Coral City Circuit
  'hazard-urchin': {
    scope: 'coral',
    gain: 0.8,
    label: 'Sea urchin sting',
    prompt: 'Cartoon spiky sea urchin sting, sharp pop with a squelchy prickle, 0.6 seconds',
  },
  'hazard-clam': {
    scope: 'coral',
    gain: 0.8,
    label: 'Giant clam snap',
    prompt: 'Giant clam shell snapping shut, wet clack with a hollow thud, 0.6 seconds',
  },
  'hazard-jellyfish': {
    scope: 'coral',
    gain: 0.8,
    label: 'Jellyfish bounce',
    prompt: 'Squishy jellyfish bounce, bubbly wobble squelch, 0.5 seconds',
  },
  'hazard-kelp': {
    scope: 'coral',
    gain: 0.75,
    label: 'Kelp stalk thwack',
    prompt:
      'Underwater: a go-kart hitting a thick rubbery kelp stalk, a wet rubbery thwack and springy wobble heard through water with a few bubbles shaken loose, 0.7 seconds',
  },
  'coral-wall-hit': {
    scope: 'coral',
    gain: 0.75,
    label: 'Reef wall hit (first touch of a wall)',
    prompt:
      'Underwater: a go-kart bumping a stone and coral reef wall on the sea floor, a muffled low knock heard through water followed by a quick burst of rising bubbles, no metal clang, 0.8 seconds',
  },
  'coral-wall-scrape': {
    scope: 'coral',
    gain: 0.55,
    label: 'Reef wall scrape (grinding along a wall)',
    prompt:
      'Underwater: a go-kart scraping along rough coral and stone on the sea floor, a short muffled gritty grinding heard through water with a trail of small fizzing bubbles, no sparks, 0.6 seconds',
  },
  // ---- Downpour Drift (rainy neon city at night)
  'hazard-drone': {
    scope: 'downpour',
    gain: 0.8,
    label: 'Cargo drone hit',
    prompt:
      'Small kart clipping a hovering cargo drone, metallic clang with a whiny electric rotor wobble, 0.7 seconds',
  },
  'hazard-sweeper': {
    scope: 'downpour',
    gain: 0.8,
    label: 'Street sweeper bump',
    prompt:
      'Kart bumping a heavy street sweeper truck, deep metal thud with a motor groan and wet brush scrape, 0.8 seconds',
  },
  'zone-goo': {
    scope: 'downpour',
    gain: 0.75,
    label: 'Stuck in the neon goo',
    prompt: 'Kart wheels sinking into thick sticky slime, gloopy wet squelch with a stretchy suction pull, 0.8 seconds',
  },
  'zone-puddle': {
    scope: 'downpour',
    gain: 0.7,
    label: 'Sliding through a neon puddle',
    prompt:
      'Kart tyres hydroplaning through a deep rain puddle, wet hiss and splash with a short tyre squeak, 0.7 seconds',
  },
  'hazard-street': {
    scope: 'downpour',
    gain: 0.8,
    label: 'Street furniture hit (container, drum, pipe stack, fountain)',
    prompt:
      'Go-kart hitting a heavy steel freight container on a wet city street, a deep hollow metal thunk with a short ringing resonance inside the empty container and raindrops shaken off, no explosion, 0.9 seconds',
  },
  'downpour-wall-hit': {
    scope: 'downpour',
    gain: 0.75,
    label: 'Street barrier hit (first touch of a wall)',
    prompt:
      'Go-kart slamming into a steel street barrier on a rain-soaked city road at night, a solid metallic clang with a short rattle of the barrier and a spray of rainwater thrown off it, 0.8 seconds',
  },
  'downpour-landing': {
    scope: 'downpour',
    gain: 0.7,
    label: 'Landing on the wet street',
    prompt:
      'Go-kart landing on a flooded city street after a jump, a suspension thump straight into a wide splash of rainwater, spray pattering back down on wet asphalt, 0.8 seconds',
  },
  // ---- Area Fifty-Fun (secret desert base)
  'hazard-alien': {
    scope: 'fiftyfun',
    gain: 0.8,
    label: 'Bumping a little green alien',
    prompt:
      'Small cartoon alien startled and chattering angrily in fast high-pitched gibberish, squeaky warbling nonsense syllables, no real words, 1.3 seconds',
  },
  'hazard-blast-door': {
    scope: 'fiftyfun',
    gain: 0.8,
    label: 'Containment door hit',
    prompt:
      'Go-kart slamming into a heavy sliding steel blast door, deep metallic clang with a short hydraulic hiss, 0.9 seconds',
  },
  'hazard-tug': {
    scope: 'fiftyfun',
    gain: 0.8,
    label: 'Security tug bump',
    prompt:
      'Go-kart bumping a slow airfield tow tractor, solid metal thunk with a rattling chassis and a short electric motor whine, 0.8 seconds',
  },
  'hazard-barrel': {
    scope: 'fiftyfun',
    gain: 0.8,
    label: 'Rolling drum hit',
    prompt:
      'Go-kart hitting a rolling steel oil drum, hollow resonant metal bong with liquid sloshing inside, 0.9 seconds',
  },
  'hazard-tumbleweed': {
    scope: 'fiftyfun',
    gain: 0.75,
    label: 'Tumbleweed crunch',
    prompt:
      'Go-kart driving through a dry desert tumbleweed, brittle crunch and rustle of dry twigs snapping, 0.7 seconds',
  },
  'zone-toxic': {
    scope: 'fiftyfun',
    gain: 0.75,
    label: 'Stuck in the toxic spill',
    prompt:
      'Go-kart tyres driving into thick sticky glue-like toxic goo, slow stretchy tacky squelches, wet sucking peel as the rubber pulls off the gunk, gooey strands snapping, no splash, 0.9 seconds',
  },
  'zone-gravity-loop': {
    scope: 'fiftyfun',
    loop: true,
    gain: 0.6,
    label: 'Under the saucer (gravity field)',
    prompt:
      'Looping flying saucer tractor beam, pulsing theremin woo-woo-woo wobbling up and down in pitch three times a second, steady, seamless loop, 3 seconds',
  },
  'hazard-saucer': {
    scope: 'fiftyfun',
    gain: 0.8,
    label: 'Parked saucer bonk',
    prompt:
      'Go-kart bonking into the hull of a parked flying saucer, a hollow resonant metallic bong like a huge steel bowl with a short wobbly electronic sci-fi hum ringing off it, no laser, 1 second',
  },
  'fiftyfun-wall-hit': {
    scope: 'fiftyfun',
    gain: 0.75,
    label: 'Concrete wall hit (first touch of a wall)',
    prompt:
      'Go-kart crashing into a concrete barrier wall in a dry desert, a dull heavy concrete thud with a scrape of grit, a puff of dust and a few pebbles and chips pattering onto sand, no metal clang, 0.8 seconds',
  },
  'fiftyfun-landing': {
    scope: 'fiftyfun',
    gain: 0.7,
    label: 'Landing on the desert floor',
    prompt:
      'Go-kart landing on dry desert hardpan after a jump, a dusty suspension thump with a scatter of loose gravel and sand kicked up, no splash, 0.6 seconds',
  },
  // ---- Sno-Fi Summit (ski village under the Horn). The sim's hazard kinds kept their waterpark names:
  // tube = giant snowball, raft = runaway bobsled, geyser = falling icicle.
  'snofi-wall-hit': {
    scope: 'snofi',
    gain: 0.8,
    label: 'Ice wall hit (first touch of a wall)',
    prompt:
      'Go-kart crashing into a wall of glacier ice, a sharp brittle ice crack followed at once by chunks of ice breaking off and shards tinkling onto packed snow, bright and glassy, no metal clang, 1 second',
  },
  'snofi-wall-scrape': {
    scope: 'snofi',
    gain: 0.6,
    label: 'Ice wall scrape (grinding along a wall)',
    prompt:
      'Go-kart scraping along a wall of ice, a short gritty hiss of metal dragging across hard ice with fine crackling and a spray of ice chips, no sparks, no metal clang, 0.6 seconds',
  },
  'hazard-snowball': {
    scope: 'snofi',
    gain: 0.8,
    label: 'Giant snowball hit',
    prompt:
      'Go-kart ploughing into a giant rolling snowball, a heavy soft whump of packed snow bursting apart with clumps pattering down, 0.8 seconds',
  },
  'hazard-bobsled': {
    scope: 'snofi',
    gain: 0.8,
    label: 'Runaway bobsled hit',
    prompt:
      'Go-kart struck by a runaway bobsled, a hard hollow fibreglass and steel clack with runners scraping on ice, 0.8 seconds',
  },
  'hazard-icicle': {
    scope: 'snofi',
    gain: 0.85,
    label: 'Icicle smash (driving into a fallen icicle)',
    prompt:
      'Go-kart smashing through a big icicle standing in the road, one loud brittle ice crack as the icicle snaps in two, then glassy shards scattering and tinkling across ice, 0.9 seconds',
  },
  'hazard-yeti-foot': {
    scope: 'snofi',
    gain: 0.85,
    label: "Bumping the Yeti's foot",
    prompt:
      'Go-kart bumping into the enormous furry foot of a giant yeti, a deep soft heavy thud into thick fur and packed snow with one short low surprised creature grunt, comedic, no words, no roar, 1 second',
  },
  'snofi-icicle-fall': {
    scope: 'snofi',
    gain: 0.7,
    label: 'Icicle falling into the road (heard from nearby)',
    prompt:
      'A big icicle breaks off an ice arch, drops and stabs into packed snow, a sharp crack overhead, a short whistle of falling ice, then a crunchy shattering thud, 1 second',
  },
  'snofi-yeti-stomp': {
    scope: 'snofi',
    gain: 0.9,
    label: 'Yeti footstep (heard across the village)',
    prompt:
      'One footstep of a 40 metre tall yeti landing in deep snow, a huge low booming thud that shakes the ground with a crunch of compacted snow, distant and heavy, 1.2 seconds',
  },
  'snofi-yeti-wake': {
    scope: 'snofi',
    gain: 0.9,
    label: 'The Yeti wakes',
    prompt:
      'A giant yeti bursting out of a snow drift as he wakes, an avalanche-like rush of snow sliding off him and a long deep sleepy yawning groan, no words, 2.5 seconds',
  },
  'snofi-blizzard-loop': {
    scope: 'snofi',
    loop: true,
    gain: 0.45,
    label: 'Final-lap blizzard (wind)',
    prompt:
      'Looping mountain blizzard wind, steady howling gusts with fine snow hissing past, even level, no thunder, seamless loop, 10 seconds',
  },
  'zone-ice': {
    scope: 'snofi',
    gain: 0.7,
    label: 'Sliding on glassy ice',
    prompt:
      'Go-kart tyres sliding sideways across wet glassy lake ice, a smooth high slippery skating hiss with a faint squeak of rubber on ice and a little meltwater spray, gentle start, no tarmac screech, 0.8 seconds',
  },
  // blue icy patches". Loops, heard while the kart is in the water or on the ice, louder the faster it goes.
  'zone-water-loop': {
    scope: 'snofi',
    loop: true,
    gain: 0.6,
    label: 'Driving through the Meltwater Run (splashing)',
    prompt:
      'Car driving fast through a deep flooded puddle that never ends, a continuous roaring wall of spray, heavy sheets of water slamming into the wheel arches and splashing out wide, loud and dramatic, steady level, no engine, no rain, no bubbles, no music',
  },
  'zone-ice-loop': {
    scope: 'snofi',
    loop: true,
    gain: 0.55,
    label: 'Sliding across glassy ice (the ribbons, the lake, the Ice Cave)',
    prompt:
      'Gliding over a frozen lake on blades, smooth scraping ice-skate glide with a resonant hollow ringing of thick lake ice underneath, soft crackles and creaks in the ice, slippery and cold, steady level, no footsteps, no engine, no wind, no music',
  },
  'hazard-groomer': {
    scope: 'snofi',
    gain: 0.8,
    label: 'Snow groomer hit',
    prompt:
      'Go-kart crashing into the front blade of a big snowcat snow groomer, a heavy dull clank against a thick steel blade, a grinding rattle of caterpillar tracks and a burst of packed snow, deep diesel rumble underneath, 1 second',
  },
  'snofi-landing': {
    scope: 'snofi',
    gain: 0.75,
    label: 'Landing on packed snow',
    prompt:
      'Go-kart landing on packed snow after a jump, a soft muffled thump with a crisp crunch of compressing snow and a small puff of powder as the suspension settles, no metal rattle, 0.6 seconds',
  },
};

/**
 * `loop`: for a song whose file is longer than the part that repeats (a generated song with a lead-in
 * or an ending). Seconds in the installed file; the song starts at `start` and repeats between the two.
 * Set from scripts/music-sources.json (scripts/test-pull-music.mjs checks they agree).
 * `bpm` and `bars` are for the record: the loop is that many whole bars at that tempo.
 */
export type MusicDef = {
  track: string;
  label: string;
  brief: string;
  loop?: { start: number; end: number };
  bpm?: number;
  bars?: number;
  /** Playback rate of the real file (not the stand-in): the song runs this much faster than recorded. `bpm` is the recording's. */
  rate?: number;
};
// Every race song shares the selection-screen song's family (about 140 BPM, half-time drums, heavy bass) with its
const SONG_RULES =
  ' Thick growly mid-range bass over a solid sub, playing continuously at a steady level: no gaps, swells, pumping or breakdowns. Full energy from the first bar to the last, no intro, no fade, instrumental, cut on a bar line to loop.';
export const MUSIC: Readonly<Record<string, MusicDef>> = {
  'music-coral-city': {
    track: 'coral',
    label: 'Coral City Circuit',
    bpm: 145,
    bars: 48,
    loop: { start: 0.5244, end: 79.9727 },
    brief:
      'High-energy dubstep and bass house for a cartoon kart race through an underwater coral city, 140-145 BPM, liquid rubbery growl bass, steel drums and glassy marimba plucks, bubble pops and watery sweeps.' +
      SONG_RULES,
  },
  'music-downpour-drift': {
    track: 'downpour',
    label: 'Downpour Drift',
    bpm: 140,
    bars: 64,
    loop: { start: 0.078, end: 109.7923 },
    brief:
      'Dark, gritty, heavy underground dubstep for a kart race through a rain-soaked neon city at night, 140 BPM, filthy distorted reese and growl bass, ominous minor-key stabs, cold arpeggio, distant sirens and rain. Not pop: no catchy melody, no bright leads.' +
      SONG_RULES,
  },
  'music-area-fifty-fun': {
    track: 'fiftyfun',
    label: 'Area Fifty-Fun',
    bpm: 139.98,
    bars: 32,
    loop: { start: 0.058, end: 54.923 },
    brief:
      'High-energy goofy dubstep for a cartoon kart race through a desert alien theme park and secret base, 140 BPM, bouncy squelchy growl bass, wailing theremin lead, laser zaps, twangy desert surf guitar, chopped alien-babble blips.' +
      SONG_RULES,
  },
  // Owner, 2026-11-24: a lo-fi song for Sno-Fi ("lofi snowy mountain vibes with a nice bass and steady beats"). Picked
  // the lo-fi house take, recorded at 120 BPM, and asked for it "a tiny bit" faster: played at 128 BPM.
  'music-sno-fi-summit': {
    track: 'snofi',
    label: 'Sno-Fi Summit',
    bpm: 120,
    bars: 32,
    loop: { start: 0.51861, end: 64.51861 },
    rate: 128 / 120,
    brief:
      'Lo-fi house instrumental for a snowy mountain kart race, steady four-on-the-floor kick with soft brushed hi-hats, warm rolling filtered bassline that plays continuously from the first bar to the last, never fading out, never dropping out. Snowy alpine sunrise vibe: hazy detuned synth pads, warm Rhodes stabs, sparkling bell and chime snowflakes, tape saturation and light vinyl crackle. No intro without kick or bass, no breakdown, no build-ups or drops, no vocals.',
  },
  // Not a race track: plays on the selection screens (landing -> track -> kart) until the race starts.
  'music-menu': {
    track: 'menu',
    label: 'Selection screens',
    brief: 'Selection-screen loop, about 55 seconds, seamless',
  },
};

/** Song for the selection screens (not tied to a track). */
export const MENU_MUSIC = 'music-menu';

export const AUDIO_EXTENSIONS: readonly string[] = ['mp3', 'wav', 'ogg', 'm4a'];
/** Per-file size caps (bytes), enforced by scripts/check-audio-assets.mjs. */
export const MAX_SFX_BYTES = 1.5e6;
export const MAX_MUSIC_BYTES = 12e6;
export const MAX_AUDIO_TOTAL_BYTES = 60e6;
