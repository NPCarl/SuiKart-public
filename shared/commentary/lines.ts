// Reg Ledger's stock lines.
// public/reg/<id>.mp3. A line with no file yet is shown as a caption only.
//
// `say` is what he speaks: never a racer's name (the same clip plays for everyone), no symbols, plain spelling
// (the voice model reads exactly what is written). The caption shows `say`; the racer it is about is named next to it.
//
// Levels: 0 clean (everyone), 1 pub (P), 2 hard pub (P+, aimed only at racers wearing a Snorkel Explorer).
// A player with Clean language on only ever hears level 0.
// Voices: which reference clip the line is voiced from (calm, hype or hungover). Track-nerd lines use calm.

export type Mood = 'larrikin' | 'knackered' | 'nerd';
export type Voice = 'calm' | 'hype' | 'hungover';
export type Category =
  /** Grid, as the countdown starts. */
  | 'signon'
  /** Lights out. */
  | 'go'
  /** A new leader. */
  | 'lead'
  /** The leader starts the last lap. */
  | 'lastlap'
  /** The winner crosses the line. */
  | 'win'
  /** An item caught a racer. */
  | 'hit'
  /** A big wall hit. */
  | 'wall'
  /** Off the edge. */
  | 'fall'
  /** Flattened by a hazard (Sno-Fi's Yeti). */
  | 'squash'
  /** A quiet stretch: banter, the pub, the day's mood. */
  | 'colour'
  /** A quiet stretch: a dig at whoever is last. */
  | 'last'
  /** A quiet stretch on a track-nerd day: a fact about the track or its crew. */
  | 'nerd'
  /** A thank-you to the track's sponsor (at most one a race). */
  | 'sponsor'
  /** The race is over. */
  | 'signoff'
  /** A quiet stretch: a word about a racer's name (one he can't say, or one spelled wrong). */
  | 'name'
  | 'tag'
  | 'tagword'
  | 'tagend'
  /** A runner-up right on the winner's bumper. */
  | 'photo'
  /** A human from the back of the field takes the lead (he loves an underdog), and wins ('wincome'). */
  | 'comeback'
  | 'wincome'
  /** A human's third or fifth big wall: onto the Wall of Shame. */
  | 'shame'
  /** A human leader miles ahead. */
  | 'runaway'
  /** Two humans who keep swapping places. */
  | 'rivals'
  /** Race-wide: a Pump race steps up its pace, Sno-Fi Summit's blizzard breaks (final lap), the Yeti wakes. Downpour Drift rains the whole race: no change of weather there. */
  | 'pump'
  | 'storm'
  | 'wake'
  /** Comparisons built from two clips: an opener and a tail (slow: 'simopen' + 'simile'; fast: 'fastopen' + 'fastsim'). */
  | 'simopen'
  | 'simile'
  | 'fastopen'
  | 'fastsim'
  /** First-timers: a welcome, and encouragement instead of a roast (`moment` says which). Never mocked. */
  | 'rookie'
  /** A repeat winner on the grid: grudging respect, and rooting for someone to beat them. */
  | 'champ'
  | 'dusty'
  | 'explorer'
  /** Quiet stretches: his racing-days stories, and his rants. */
  | 'story'
  | 'rant'
  | 'cutin'
  | 'torace'
  | 'resume'
  /** A quiet stretch: a plain, true call with no joke in it ("Still out front."). `when` says what must be true. */
  | 'plain'
  /** A word or two at a small knock he would otherwise let go by ("Oof."). */
  | 'react'
  /** An afterthought, a beat after one of his own chat lines ("I stand by that."). */
  | 'after'
  /** The same racer doing the same thing a second time ("Twice now."). */
  | 'again'
  /** A kart's name, said just before a line about it when he has no clip of the racer's name ("The Ice Shark."). */
  | 'kart'
  /** A name he won't attempt, spelled out: a 'spellopen', one 'spell' a letter or digit, then a 'spellend'. */
  | 'spell'
  | 'spellopen'
  | 'spellend'
  // Added 2026-11-26 (REG_REALISM_PLAN.md v3, phase 1: he knows you). shared/commentary/linesLive.ts.
  /** What he knows about a racer from the release ledger (`fact`), said after their name or kart. */
  | 'known'
  /** Two racers who met before: a lead-in ('h2h', `fact` won or lost), the other racer's name, then a 'h2htail'. */
  | 'h2h'
  | 'h2htail'
  /** The day and time where he is, in outback Queensland (`cal`). */
  | 'cal'
  /** His storyline: one beat for each day of a four-week cycle (`arc`). */
  | 'arc'
  /** The day after a hungover day. */
  | 'sheepish'
  /** The booth: turning up late, the dunny (out and back), the producer in his ear, under his breath, worn out. */
  | 'late'
  | 'dunnyout'
  | 'dunnyback'
  | 'producer'
  | 'mutter'
  | 'wear'
  /** What he notices: still on the grid after the start, the wrong way, a horn. */
  | 'parked'
  | 'wrongway'
  | 'honk'
  // Added 2026-11-26 (phase 2: sessions). shared/commentary/linesSession.ts, spoken by shared/commentary/host.ts.
  /** The lobby show: someone takes a seat, the first one in, it drags on, the grid intro (opener, names, ending). */
  | 'lobbyhi'
  | 'lobbyfirst'
  | 'lobbywait'
  | 'gridintro'
  | 'gridtail'
  /** The same lobby goes again: the race number (`fact` "race:3"). */
  | 'sessionrace'
  /** The vote: it opens, the recap (the winner, the points leader), a tie and its wheel, the pick (`track`). */
  | 'voteopen'
  | 'recapwin'
  | 'recappoints'
  | 'roulette'
  | 'votepick'
  /** Prize races: the grid call, the verdict (an intro, the winners here by name, the other lobby's, or no prize). */
  | 'prizegrid'
  | 'prizeintro'
  | 'prizewin1'
  | 'prizewin2'
  | 'prizeother1'
  | 'prizeother2'
  | 'prizenone'
  /**
   * After a racer's name: moving up into second or third ('climb', `fact` the place), closing on the leader ('chase'),
   * the leader getting away ('away'), where the front two stand ('picture' after the leader's name, then 'pictail'
   * after second's, `fact` close or gap), home after the winner ('placed', `fact` 2, 3 or n).
   */
  | 'climb'
  | 'chase'
  | 'away'
  | 'picture'
  | 'pictail'
  | 'placed'
  /**
   * A 'callback' after a lead or a climb by someone whose knock he called earlier (`fact` wall or hit); 'lapcall' as the
   * leader starts lap two of three (then where the front two stand); a 'verdict' on the race before he signs off
   * (`fact` thriller, cruise, chaos or close).
   */
  | 'callback'
  | 'lapcall'
  | 'verdict'
  /** "And...", between two racers' names, before a line about the pair (two who keep swapping places). */
  | 'pairand'
  /** Once the start has shaken out: whoever got away in front (said after their name). */
  | 'startlead'
  /** The last corners with nothing in it at the front: the build-up to the flag. */
  | 'finale'
  /** A human he hasn't mentioned in a while (said after their name; `fact` clean: no knocks yet, or any). */
  | 'checkin'
  /**
   * The grid: the cup opening ('cupopen', `fact` cup:<id> or none), which race of four ('cuprace', race:<n>), the last
   * race's decider ('cupdecide'). Early in a race: his history with the player in this cup ('cuphist'), the last
   * race ('cuplast'), the table ('cupstand'), a robot rival after its kart's name ('cuprival'), something from the last
   * race ('cupback'), back after a break ('cupbreak'). During the race: the table if it holds ('cuplive'). After it:
   * the table now ('cuprecap'), or the cup's end ('cupend').
   */
  | 'cupopen'
  | 'cuprace'
  | 'cupdecide'
  | 'cuphist'
  | 'cuplast'
  | 'cupstand'
  | 'cuprival'
  | 'cupback'
  | 'cupbreak'
  | 'cuplive'
  | 'cuprecap'
  | 'cupend';

export type Line = {
  id: string;
  cat: Category;
  voice: Voice;
  say: string;
  /** 0 clean, 1 pub, 2 hard pub (Snorkel Explorer avatars only). Default 0. */
  level?: 0 | 1 | 2;
  /** Only on days in this mood. Default: any day. */
  mood?: Mood;
  /** Only on this track (canonical id). */
  track?: string;
  /** For racers whose names sound feminine (the gentleman quirk). */
  gent?: true;
  dry?: true;
  /**
   * For racers whose names he can't say ('hard': he has a go and gives up) or that are spelled wrong ('spell').
   * Owner, 2026-11-24. The voice never says the name; the caption shows it. Once a racer per race.
   */
  name?: 'hard' | 'spell';
  /** 'tag' lines: the tag this line is about ('#' any all-digit tag, '?' an opener for a guess). 'tagword': its letter. */
  tag?: string;
  /** Hit lines about one kind of item (ITEM_* ids). */
  item?: number[];
  /** 'shame' lines: the wall count they are for (3 or 5). */
  walls?: number;
  /** Only at this stage of the race (the leader's lap): early is lap one, late the final lap. */
  phase?: 'early' | 'late';
  /** 'rookie', 'dusty' and 'explorer' lines: the moment they are for. */
  moment?: Category;
  /** Win lines for a repeat winner. */
  champ?: true;
  /** 'plain' lines: only while this is true (the same leader for a while, first and second close, the field strung out). */
  when?: 'steady' | 'close' | 'spread';
  /** 'kart' lines: the kart id this names. */
  kart?: string;
  /** Only makes sense straight after the racer's name or kart ("Up to second."). */
  pre?: true;
  /** 'known' and 'h2h' lines: the fact it is about ("today:3", "wins:2", "lastwin", "back:week", "won", "lost"). */
  fact?: string;
  /** 'cal' lines: when (early, late, fri, sat, sun, mon, summer, winter, xmas, nye, newyear), in Queensland time. */
  cal?: string;
  /** 'arc' lines: the day of the four-week storyline (0 to 27). */
  arc?: number;
  /** Leads into a name: voiced trailing off ("Lost last time to..."). */
  trail?: true;
  /** Said under his breath: played quietly. */
  u?: true;
};

const SNO = 'sno-fi-summit',
  CORAL = 'coral-city-circuit',
  FIFTY = 'area-fifty-fun',
  DOWN = 'downpour-drift';

import { NOISES, LINE_ID, type Noise } from './cue.ts';
export { NOISES, LINE_ID, type Noise };
import { LIVE_LINES } from './linesLive.ts';
import { SESSION_LINES } from './linesSession.ts';
import { RACE_LINES } from './linesRace.ts';
import { CUP_LINES } from './linesCup.ts';

const L = (id: string, cat: Category, voice: Voice, say: string, o: Partial<Line> = {}): Line => ({
  id,
  cat,
  voice,
  say,
  ...o,
});

const LINES_ALL: Line[] = [];
export const LINES: readonly Line[] = LINES_ALL;
LINES_ALL.push(
  ...[
    // ---------------------------------------------------------------- grid
    L(
      'signon-1',
      'signon',
      'calm',
      "G'day legends, Reg Ledger here. I've left a cold one on the bar for this, so make it quick.",
    ),
    L('signon-2', 'signon', 'calm', "Reg Ledger in the booth. Karts on the grid, beer on the bar. Let's go racing."),
    L(
      'signon-3',
      'signon',
      'calm',
      "G'day, g'day. Reg here. Somebody's going to embarrass themselves today, and I can't wait.",
    ),
    L('signon-4', 'signon', 'calm', 'Righto, Reg Ledger with you. Seat belts on, brains optional.'),
    L('signon-5', 'signon', 'hungover', "Yeah. G'day. Reg here. Unfortunately.", { mood: 'knackered' }),
    L(
      'signon-6',
      'signon',
      'hungover',
      "I was at the pub till close, so nobody shout, alright? Reg Ledger. Let's get this over with.",
      { mood: 'knackered' },
    ),
    L(
      'signon-7',
      'signon',
      'calm',
      "Reg Ledger here, and what a gorgeous bit of track we've got today. Oh, and there's a race on.",
      { mood: 'nerd' },
    ),
    L(
      'signon-8',
      'signon',
      'calm',
      "G'day legends. Reg here. Had a quick one with my mate Snorkel. The fish, not the blokes. Feeling sharp.",
      { track: CORAL },
    ),
    // ---------------------------------------------------------------- lights out
    L('go-2', 'go', 'hype', 'Lights out, away they go!'),
    L('go-3', 'go', 'hype', 'Here we go! Foot down, brain off!'),
    L('go-4', 'go', 'hungover', "And they're off. Yay.", { mood: 'knackered' }),
    L('go-5', 'go', 'calm', 'Away they go, and just look at that light on the snow.', { mood: 'nerd', track: SNO }),
    // ---------------------------------------------------------------- new leader
    L('lead-1', 'lead', 'hype', "Oh, he's done him! New leader!"),
    L('lead-2', 'lead', 'hype', "Up the inside, no invitation, and he's in front!"),
    L('lead-3', 'lead', 'hype', "That is filthy! He's taken the lead!"),
    L('lead-4', 'lead', 'hype', "Somebody call the cops, he's stolen that!"),
    L('lead-5', 'lead', 'hype', 'Round the outside like he owns the place! New leader!'),
    L('lead-6', 'lead', 'hype', "He's sent it! He has absolutely sent it!"),
    L('lead-7', 'lead', 'hype', "Elbows out, manners gone, and he's through!"),
    L('lead-8', 'lead', 'hype', 'Green candle! Straight to the pointy end!'),
    L('lead-9', 'lead', 'hype', "You little ripper! He's out in front!"),
    L('lead-11', 'lead', 'hype', 'Holy snapping duck, what a move!', { level: 1 }),
    L('lead-12', 'lead', 'hype', "After you, madam! And she's taken the lead! Thoroughly deserved!", { gent: true }),
    L('lead-13', 'lead', 'hype', "A flawless move. Simply flawless. She's in front!", { gent: true }),
    L('lead-14', 'lead', 'hungover', 'Big move there, apparently. New leader. Lovely.', { mood: 'knackered' }),
    L('lead-15', 'lead', 'calm', 'Sorry, new leader. As I was saying, gorgeous bit of track, this.', { mood: 'nerd' }),
    // ---------------------------------------------------------------- last lap
    L('lastlap-1', 'lastlap', 'hype', 'Final lap! Here we go!'),
    L('lastlap-2', 'lastlap', 'hype', "Last lap, and nobody's taking profit yet!"),
    L('lastlap-3', 'lastlap', 'hype', "One more lap, then it's beer o'clock!"),
    L('lastlap-4', 'lastlap', 'calm', "Last lap. If this goes to a photo finish, I'm missing last drinks."),
    L('lastlap-5', 'lastlap', 'hungover', 'Last lap. Thank god.', { mood: 'knackered' }),
    L('lastlap-6', 'lastlap', 'calm', "Final lap already? But I haven't told you about the chairlift doors.", {
      mood: 'nerd',
      track: SNO,
    }),
    // ---------------------------------------------------------------- the winner
    L('win-1', 'win', 'hype', "That's the flag! He gets the chocolates!"),
    L('win-2', 'win', 'hype', 'Home and hosed! What a drive!'),
    L('win-3', 'win', 'hype', "He's done it! Absolutely unbelievable!"),
    L('win-4', 'win', 'hype', "That's the flag! First round's on me. It isn't. But well done."),
    L('win-5', 'win', 'hype', "Check that bloke for a jetpack! He's won it!"),
    L('win-6', 'win', 'hype', "I've spilled my beer! Worth it! He's won it!"),
    L('win-8', 'win', 'hype', "She's won it! I'm not crying, it's the snow!", { gent: true, track: SNO }),
    L('win-9', 'win', 'hype', "She's won it! Thoroughly, gloriously deserved!", { gent: true }),
    L('win-10', 'win', 'hungover', "And that's the flag. Thank god. Well done, whoever that was.", {
      mood: 'knackered',
    }),
    L('win-11', 'win', 'hype', "A Snorkel's won it! I need a drink. I needed one anyway, but now it's medical.", {
      level: 2,
      track: CORAL,
    }),
    // ---------------------------------------------------------------- item hits
    // Plain calls (2026-11-26): a real caller doesn't make a joke of every hit. No "he" in them, so they fit anyone.
    L('hit-dry-1', 'hit', 'calm', 'Caught one.', { dry: true }),
    L('hit-dry-2', 'hit', 'calm', "That's a hit.", { dry: true }),
    L('hit-dry-3', 'hit', 'calm', 'Ooh, tagged.', { dry: true }),
    L('hit-dry-4', 'hit', 'calm', 'Took one there.', { dry: true }),
    L('hit-dry-5', 'hit', 'calm', 'Clipped. Keeps going.', { dry: true }),
    L('hit-dry-6', 'hit', 'calm', "Hit. That'll cost a place or two.", { dry: true }),
    L('hit-dry-7', 'hit', 'calm', 'That one landed.', { dry: true }),
    L('hit-dry-8', 'hit', 'calm', 'Ouch. Right on target.', { dry: true }),
    L('hit-dry-9', 'hit', 'calm', "Got 'em.", { dry: true }),
    L('hit-dry-10', 'hit', 'calm', 'Direct hit.', { dry: true }),
    L('hit-dry-1-k', 'hit', 'hungover', 'Caught one.', { dry: true, mood: 'knackered' }),
    L('hit-dry-2-k', 'hit', 'hungover', "That's a hit. Ow.", { dry: true, mood: 'knackered' }),
    L('hit-dry-3-k', 'hit', 'hungover', 'Took one there.', { dry: true, mood: 'knackered' }),
    L('hit-dry-4-k', 'hit', 'hungover', 'Hit. Yep.', { dry: true, mood: 'knackered' }),
    L('hit-1', 'hit', 'calm', 'Copped that right in the kisser!'),
    L('hit-2', 'hit', 'calm', 'Wears that one like a bad tattoo.'),
    L('hit-3', 'hit', 'calm', "Inked! Can't see a thing. Driving exactly the same, mind.", { item: [7] }),
    L('hit-4', 'hit', 'calm', 'Short-circuited. Lights on, nobody home. So, no change.', { item: [3] }),
    L('hit-5', 'hit', 'calm', "And he's been flushed! Round and round and gone.", { item: [8] }),
    L('hit-6', 'hit', 'calm', "Bubble's popped, and so has his afternoon.", { item: [5, 6] }),
    L('hit-7', 'hit', 'calm', "Rug pulled! Somebody's pulled the rug right out from under him!"),
    L('hit-9', 'hit', 'calm', 'Liquidated! Right there in the middle of the road.'),
    L('hit-10', 'hit', 'calm', 'Ooh, what a cheap shot. Love it.'),
    L('hit-12', 'hit', 'calm', "That's a dog's breakfast of a moment, that.", { level: 1 }),
    L('hit-13', 'hit', 'calm', 'Oi! Who did that to the lady? Clumsy. Very clumsy.', { gent: true }),
    L('hit-14', 'hit', 'calm', "Hit, m'lady. Not your fault. Shocking bit of luck.", { gent: true }),
    L('hit-15', 'hit', 'calm', "Mask's fogged up now. That's his excuse. What was it last lap?", {
      level: 2,
      item: [7],
    }),
    L('hit-16', 'hit', 'calm', "Take the snorkel out, mate, I can't hear you crying.", { level: 2, track: CORAL }),
    L('hit-17', 'hit', 'hungover', 'Someone got hit. I know how he feels.', { mood: 'knackered' }),
    // ---------------------------------------------------------------- walls
    L('wall-1', 'wall', 'calm', 'Had a quiet word with the wall, there.'),
    L('wall-2', 'wall', 'calm', "Introduced himself to the wall. Again. They're on first-name terms."),
    L('wall-3', 'wall', 'calm', "Mate, the brake's the other pedal."),
    L('wall-4', 'wall', 'calm', 'Used the wall as a brake. Bold. Wrong, but bold.'),
    L('wall-5', 'wall', 'calm', "Found the one bit of track that isn't track."),
    L('wall-6', 'wall', 'calm', "That's not a racing line, that's a cry for help."),
    L('wall-7', 'wall', 'calm', 'Somewhere, a driving instructor just felt a chill.'),
    L('wall-8', 'wall', 'calm', "Same corner, same wall, same bloke. You've got to admire the commitment."),
    L('wall-9', 'wall', 'calm', "That wheel turns, you know, champ. It's not just something to hold."),
    L('wall-11', 'wall', 'calm', "He's stuffed it. Properly, comprehensively stuffed it.", { level: 1 }),
    L('wall-17', 'wall', 'calm', 'Breathes through a tube, thinks through a straw.', { level: 2 }),
    L('wall-19', 'wall', 'calm', "She's hit the wall, and frankly the wall should apologise.", { gent: true }),
    L('wall-20', 'wall', 'calm', "Careful through here, madam, it's slippery.", { gent: true }),
    L('wall-21', 'wall', 'hungover', "He's hit the wall. I know how he feels.", { mood: 'knackered' }),
    L('wall-22', 'wall', 'calm', "Most people never notice how those walls curve. He's noticed now. Up close.", {
      mood: 'nerd',
    }),
    // ---------------------------------------------------------------- falls
    L('fall-1', 'fall', 'calm', 'Gone for a swim!'),
    L('fall-2', 'fall', 'calm', 'Lost an argument with gravity.'),
    L('fall-3', 'fall', 'calm', 'Off the edge like a dropped schooner.'),
    L('fall-4', 'fall', 'calm', "Gone to check what's at the bottom. It's the bottom."),
    L('fall-5', 'fall', 'calm', 'Booked himself a one-way ticket to the respawn.'),
    L('fall-8', 'fall', 'calm', "Wearing a snorkel and still can't swim. Unbelievable.", { level: 2, track: CORAL }),
    L('fall-10', 'fall', 'calm', 'Oh, careful, my dear! Somebody fetch the lady a towel.', { gent: true }),
    L('fall-9', 'fall', 'hungover', "And he's fallen off. Fair enough.", { mood: 'knackered' }),
    // ---------------------------------------------------------------- the Yeti's foot
    L('squash-1', 'squash', 'hype', "Stomped! The Yeti's put his foot down!", { track: SNO }),
    L('squash-2', 'squash', 'hype', "Flat as a tack! The Yeti doesn't even look sorry!", { track: SNO }),
    L('squash-3', 'squash', 'calm', "He's been footprinted.", { track: SNO }),
    L('squash-4', 'squash', 'hype', "Oi, big fella, watch where you're stepping!", { track: SNO }),
    L(
      'squash-5',
      'squash',
      'calm',
      'Woke up after a thousand years in the ice, and the first thing he does is stand on a kart.',
      { track: SNO },
    ),
    L('squash-7', 'squash', 'hype', 'Oi! Not the lady, you big hairy oaf!', { track: SNO, gent: true }),
    L('squash-6', 'squash', 'hungover', "Stepped on. Can't say I blame the Yeti.", { track: SNO, mood: 'knackered' }),
    // ---------------------------------------------------------------- quiet stretches: the pub and banter
    L('colour-1', 'colour', 'calm', "Three laps. That's one schooner. I've timed it."),
    L('colour-2', 'colour', 'calm', 'I left a full schooner on the bar for this. A full one.'),
    L('colour-3', 'colour', 'calm', "Somebody send a beer up to the booth. Not the bloke in last, he'd spill it."),
    L(
      'colour-4',
      'colour',
      'calm',
      "I've got a tab at the Liquidated Arms and a race to call. One of those is urgent.",
    ),
    L('colour-5', 'colour', 'calm', "Winner gets the glory. I get nothing. I don't even get a beer."),
    L('colour-6', 'colour', 'calm', "It's always beer o'clock. That's the system."),
    L('colour-7', 'colour', 'calm', "The bartender's cut me off, so I've come to work. Lucky you."),
    L('colour-8', 'colour', 'calm', "My mate Snorkel's buying the first round tonight. He doesn't know that yet.", {
      track: CORAL,
    }),
    L('colour-9', 'colour', 'calm', 'Proper drinker, the fish. Best bloke under the sea.', { track: CORAL }),
    L(
      'colour-10',
      'colour',
      'calm',
      "Is it just me, or is everyone driving like there's a tray of beers on the back seat?",
    ),
    L('colour-11', 'colour', 'calm', 'Lovely lap, that. Shame about all of it.'),
    L('colour-12', 'colour', 'calm', "I've seen things. That was one of them."),
    L('colour-13', 'colour', 'calm', 'Nothing but FUD in the mirrors out there.'),
    L('colour-14', 'colour', 'calm', "It's been a bear market for half this field since lap one."),
    L('colour-15', 'colour', 'calm', 'Overleveraged and under-talented, the lot of them. I love it.'),
    L('colour-16', 'colour', 'calm', "Paper hands on the brakes, diamond hands on the beer. That's me."),
    L('colour-19', 'colour', 'hungover', 'Yep.', { mood: 'knackered' }),
    L('colour-20', 'colour', 'hungover', "That's a kart. There's another one.", { mood: 'knackered' }),
    L('colour-21', 'colour', 'hungover', 'Lap two. Of three. Three.', { mood: 'knackered' }),
    L('colour-22', 'colour', 'hungover', "Don't shout. Nobody shout.", { mood: 'knackered' }),
    L('colour-23', 'colour', 'hungover', "Four hours' sleep and a head like a kicked-in bin. Let's go racing.", {
      mood: 'knackered',
    }),
    L('colour-24', 'colour', 'hungover', "If anyone needs me, I'll be right here. Unfortunately.", {
      mood: 'knackered',
    }),
    L('colour-25', 'colour', 'hungover', "I'd get excited, but I'd have to sit up.", { mood: 'knackered' }),
    L('colour-26', 'colour', 'hungover', 'Could the engines be a bit quieter. Just today.', { mood: 'knackered' }),
    L('colour-27', 'colour', 'hungover', "Someone's winning. Could be anyone.", { mood: 'knackered' }),
    L('colour-28', 'colour', 'calm', "There's a race on, I'm told. Meanwhile, have a look at that.", { mood: 'nerd' }),
    L('colour-29', 'colour', 'calm', "I could talk about this track all day. I won't. I might.", { mood: 'nerd' }),
    // ---------------------------------------------------------------- quiet stretches: whoever is last
    L('last-1', 'last', 'calm', 'Bringing up the rear, and what a rear it is.'),
    L('last-2', 'last', 'calm', "So far back he's a rumour."),
    L('last-3', 'last', 'calm', 'Leading the race, if you hold the results upside down.'),
    L('last-4', 'last', 'calm', "The wooden spoon's already got his name on it."),
    L('last-5', 'last', 'calm', "Admiring everyone's exhaust back there."),
    L('last-6', 'last', 'calm', "He's not last, he's early. That's what he's telling himself."),
    L('last-7', 'last', 'calm', 'Still holding the bag in last place.'),
    L('last-8', 'last', 'calm', 'Going like a wet week, that one.'),
    L('last-9', 'last', 'calm', "He's driving like a fridge on a skateboard.", {}),
    L('last-10', 'last', 'calm', 'Carrying on like a pork chop back there.', { level: 1 }),
    L('last-11', 'last', 'calm', 'Pull your finger out, mate!', { level: 1 }),
    L('last-13', 'last', 'calm', 'About as useful as a screen door on a submarine.', { level: 2 }),
    L('last-14', 'last', 'calm', 'Explorer by name, lost by nature.', { level: 2 }),
    L('last-15', 'last', 'calm', "Last place, but the most elegant last place I've ever seen.", { gent: true }),
    L('last-16', 'last', 'calm', "I'd never say a word against her driving. I'd think it. I wouldn't say it.", {
      gent: true,
    }),
    L('last-18', 'last', 'calm', "Finally a track he's dressed for, and he's still lost.", { level: 2, track: CORAL }),
    // ---------------------------------------------------------------- track-nerd days: the track and its crew
    L(
      'nerd-sno-1',
      'nerd',
      'calm',
      'Oh, would you look at that. The chairlift door opens just in time, every single time. Beautiful.',
      { track: SNO, mood: 'nerd' },
    ),
    L(
      'nerd-sno-2',
      'nerd',
      'calm',
      "See the bobsled? It runs the whole Corkscrew, then drops into its own little hole. Isn't that lovely?",
      { track: SNO, mood: 'nerd' },
    ),
    L(
      'nerd-sno-3',
      'nerd',
      'calm',
      "That's Lofi the Yeti, a real Sui mascot, you know. Look at the size of him. Gorgeous.",
      { track: SNO, mood: 'nerd' },
    ),
    L(
      'nerd-sno-4',
      'nerd',
      'calm',
      'Lofi spent thousands of years frozen in Himalayan ice. Still moves faster than half this field.',
      { track: SNO, mood: 'nerd' },
    ),
    L(
      'nerd-sno-5',
      'nerd',
      'calm',
      "Lofi's lot call themselves the Flurry. Welcome to the Flurry, they say. Sounds like my Saturday nights.",
      { track: SNO, mood: 'nerd' },
    ),
    L(
      'nerd-sno-6',
      'nerd',
      'calm',
      'Five thousand, five hundred and fifty-five Mystic Yetis out there. Not one of them can brake either.',
      { track: SNO, mood: 'nerd' },
    ),
    L(
      'nerd-sno-7',
      'nerd',
      'calm',
      "Lofi's out there raising money for clean water. Meanwhile I'm up here raising a schooner. We all do our bit.",
      { track: SNO, mood: 'nerd' },
    ),
    L('nerd-sno-8', 'nerd', 'calm', 'That black ice in the cave, mate. Proper black ice. Look at it.', {
      track: SNO,
      mood: 'nerd',
    }),
    L(
      'nerd-coral-1',
      'nerd',
      'calm',
      "Only five hundred Snorkel Explorers in the world, and somehow they're all in my mirrors.",
      { track: CORAL, mood: 'nerd' },
    ),
    L(
      'nerd-coral-2',
      'nerd',
      'calm',
      'Serp is short for Serpent, the villain of the Snorkelverse. Lovely bloke. Terrible influence.',
      { track: CORAL, mood: 'nerd' },
    ),
    L(
      'nerd-coral-3',
      'nerd',
      'calm',
      "Snorkel Meme reckons it's the original aquatic enigma. Still an enigma to me, mate.",
      { track: CORAL, mood: 'nerd' },
    ),
    L('nerd-coral-4', 'nerd', 'calm', 'The Snorkels were the first lot in the water. First in, first in the wall.', {
      track: CORAL,
      mood: 'nerd',
    }),
    L(
      'nerd-coral-5',
      'nerd',
      'calm',
      "That billboard by the reef? They cleared all the coral so you'd see it. Thoughtful.",
      { track: CORAL, mood: 'nerd' },
    ),
    L('nerd-coral-6', 'nerd', 'calm', 'See that giant clam? Every time a kart goes past, I want to say hello.', {
      track: CORAL,
      mood: 'nerd',
    }),
    L(
      'nerd-fifty-1',
      'nerd',
      'calm',
      "The one with the gold chain can do a backflip. Can't say the same for this field.",
      { track: FIFTY, mood: 'nerd' },
    ),
    L('nerd-fifty-2', 'nerd', 'calm', 'Those Pumplians are three and a half metres tall. Nobody argue with them.', {
      track: FIFTY,
      mood: 'nerd',
    }),
    L(
      'nerd-fifty-3',
      'nerd',
      'calm',
      "Their website's tuned to fourteen twenty megahertz. That's the hydrogen line, the frequency they use to listen for aliens. Cheeky.",
      { track: FIFTY, mood: 'nerd' },
    ),
    L(
      'nerd-fifty-5',
      'nerd',
      'calm',
      'Something behind that lab glass watches every kart go past. Gives me the creeps. Gorgeous, though.',
      { track: FIFTY, mood: 'nerd' },
    ),
    L(
      'nerd-fifty-6',
      'nerd',
      'calm',
      'The tumbleweeds are the only hazard out here with no warning at all. Beautiful bit of chaos.',
      { track: FIFTY, mood: 'nerd' },
    ),
    L(
      'nerd-down-1',
      'nerd',
      'calm',
      "There's about six hundred and ninety buildings in this skyline. I counted. Well, someone did.",
      { track: DOWN, mood: 'nerd' },
    ),
    L(
      'nerd-down-2',
      'nerd',
      'calm',
      'Watch the street sweeper. Figure eight, every time. Better line than most of this field.',
      { track: DOWN, mood: 'nerd' },
    ),
    L('nerd-down-3', 'nerd', 'calm', 'The manhole covers out here are drawn by code, not pictures. Lovely, that.', {
      track: DOWN,
      mood: 'nerd',
    }),
    L(
      'nerd-down-4',
      'nerd',
      'calm',
      "Longest straight on the track, and there's a TapDrop billboard at the end of it. Clever, that.",
      { track: DOWN, mood: 'nerd' },
    ),
    L('nerd-down-5', 'nerd', 'calm', 'TapDrop Radar grades coins on Sui. I wish it graded drivers.', {
      track: DOWN,
      mood: 'nerd',
    }),
    L(
      'nerd-down-6',
      'nerd',
      'calm',
      "Seven tools in the TapDrop kit. Tip jar, gift, airdrop. I'd add an eighth. A brake.",
      { track: DOWN, mood: 'nerd' },
    ),
    L(
      'hero-coral-1',
      'colour',
      'calm',
      "Here's the big fella. That whale's ninety metres long. I've seen smaller ferries.",
      { track: CORAL },
    ),
    L(
      'hero-coral-2',
      'colour',
      'calm',
      "Watch the whale over the glass tunnel. He doesn't brake either. He's my kind of whale.",
      { track: CORAL },
    ),
    L(
      'hero-coral-3',
      'colour',
      'calm',
      'Every lap that whale comes in low over the tunnel, belly just clear of the roof. Show-off.',
      { track: CORAL },
    ),
    L(
      'hero-coral-4',
      'colour',
      'calm',
      'Ninety metres of whale, swooping in over the glass tube once a lap. Just look at him. Magnificent.',
      { track: CORAL, mood: 'nerd' },
    ),
    L(
      'hero-coral-5',
      'colour',
      'calm',
      'That whale does a full loop out over the trench in under a minute. Faster than half this field.',
      { track: CORAL, mood: 'nerd' },
    ),
    L('hero-coral-6', 'colour', 'hungover', "There's a whale up there. Course there is. Why wouldn't there be.", {
      track: CORAL,
      mood: 'knackered',
    }),
    L('hero-fifty-1', 'colour', 'calm', "See the mothership up there? Hasn't moved all race. Like me at the pub.", {
      track: FIFTY,
    }),
    L(
      'hero-fifty-2',
      'colour',
      'calm',
      "There's a flying saucer the size of a footy stadium over the desert, and nobody's even looked up.",
      { track: FIFTY },
    ),
    L(
      'hero-fifty-3',
      'colour',
      'calm',
      'Little saucers buzzing round the mothership like seagulls round a chip. Hungry lot.',
      { track: FIFTY },
    ),
    L(
      'hero-fifty-4',
      'colour',
      'calm',
      "Mind the saucer in the Test Bay. You drive right under it. Don't look up, look ahead.",
      { track: FIFTY },
    ),
    L(
      'hero-fifty-5',
      'colour',
      'calm',
      "That crashed saucer by the road's a fake, you know. Tourist trap. Like half the pubs I know.",
      { track: FIFTY },
    ),
    L(
      'hero-fifty-6',
      'colour',
      'calm',
      "That mothership's about a hundred and thirty metres across. Twenty lights round the rim. I counted. Twice.",
      { track: FIFTY, mood: 'nerd' },
    ),
    L(
      'hero-fifty-7',
      'colour',
      'calm',
      "The fog can't touch the mothership, you know. It's too far out. Like my bar tab.",
      { track: FIFTY, mood: 'nerd' },
    ),
    L('hero-fifty-8', 'colour', 'hungover', 'Big spaceship. Lights flashing. Please stop flashing.', {
      track: FIFTY,
      mood: 'knackered',
    }),
    L(
      'hero-down-1',
      'colour',
      'calm',
      "See that tower by the alley? It's rebuilding itself every few seconds. I can't even put a bookshelf together.",
      { track: DOWN },
    ),
    L(
      'hero-down-2',
      'colour',
      'calm',
      "That building by the alley keeps shuffling its blocks round like a puzzle cube. Even the buildings won't sit still here.",
      { track: DOWN },
    ),
    L(
      'hero-down-3',
      'colour',
      'calm',
      "The tower by the alley's putting itself back together again. I wish my mornings did that.",
      { track: DOWN },
    ),
    L(
      'hero-down-4',
      'colour',
      'calm',
      'Sixteen storeys of glowing blocks, sliding round the core all on their own. I counted the floors. Then it moved.',
      { track: DOWN, mood: 'nerd' },
    ),
    L(
      'hero-down-5',
      'colour',
      'calm',
      'Every storey of that tower slides the opposite way to the one below. Somebody planned that. Beautiful.',
      { track: DOWN, mood: 'nerd' },
    ),
    L('hero-down-6', 'colour', 'hungover', 'That building keeps moving. Stop moving. Please.', {
      track: DOWN,
      mood: 'knackered',
    }),
    L(
      'hero-down-7',
      'colour',
      'calm',
      "Don't look down the Deep Shaft. Big hole, green code pouring out of it. Looks like my bank statement.",
      { track: DOWN },
    ),
    L(
      'hero-down-8',
      'colour',
      'calm',
      'The Deep Shaft by the Low Road. Rings of light falling away into the dark. Gorgeous. Terrifying. Mostly terrifying.',
      { track: DOWN, mood: 'nerd' },
    ),
    L('city-1', 'colour', 'calm', "Big city, this. I've got my wallet down my sock.", { track: DOWN }),
    L(
      'city-2',
      'colour',
      'calm',
      "Back home the only traffic jam is a mob of sheep. Here everyone's in a rush and nobody says g'day.",
      { track: DOWN },
    ),
    L(
      'city-3',
      'colour',
      'calm',
      "Neon signs, wet roads, dark alleys. I've got one hand on my wallet and one on my beer.",
      { track: DOWN },
    ),
    L('city-4', 'colour', 'calm', "Seven dollars for a coffee in this city. Seven. Back home that's half a slab.", {
      track: DOWN,
    }),
    L('city-5', 'colour', 'calm', 'I asked for directions earlier. A drone answered. I went the other way.', {
      track: DOWN,
    }),
    L(
      'city-6',
      'colour',
      'calm',
      "Every alley in this town looks like it's about to pinch my hubcaps. I don't even have hubcaps.",
      { track: DOWN },
    ),
    L('city-7', 'colour', 'calm', "Don't stop in the alley, mate. Nobody stops in the alley. City rule number one.", {
      track: DOWN,
    }),
    L(
      'city-8',
      'colour',
      'calm',
      "I parked the ute out the front. Thirty seconds later it had a ticket and somebody's kebab on the bonnet.",
      { track: DOWN },
    ),
    L(
      'city-9',
      'colour',
      'calm',
      "City folk walk so fast. Back home we walk at the speed of a bloke who's heard the pub opens in an hour.",
      { track: DOWN },
    ),
    L(
      'city-10',
      'colour',
      'calm',
      'Rent in this city? Back home you could buy a whole cattle station for the price of this booth.',
      { track: DOWN },
    ),
    L('city-11', 'colour', 'calm', "It never stops raining here. Even the rain looks like it's late for work.", {
      track: DOWN,
    }),
    L(
      'city-12',
      'colour',
      'calm',
      "Sirens, horns, sweepers, drones. Back home the loudest thing is the neighbour's rooster. And me.",
      { track: DOWN },
    ),
    L('city-13', 'colour', 'calm', "Even the street sweeper looks like it's casing the joint.", { track: DOWN }),
    L(
      'city-14',
      'colour',
      'calm',
      "I don't trust a city where the buildings move on their own. Back home the only thing that falls over is the dunny.",
      { track: DOWN },
    ),
    L(
      'city-15',
      'colour',
      'calm',
      "Somebody tried to sell me a parking spot earlier. In the sky. I said no thanks, I'll stand.",
      { track: DOWN },
    ),
    L('city-16', 'colour', 'hungover', 'Too many lights. Too much noise. Take me back to the bush.', {
      track: DOWN,
      mood: 'knackered',
    }),
    L(
      'city-17',
      'colour',
      'calm',
      "Look at all those windows. Somebody lives behind every one. Not one of them has said g'day.",
      { track: DOWN, mood: 'nerd' },
    ),
    L('city-wall-1', 'wall', 'calm', "Into the wall. Don't hang about, mate. Not in this part of town.", {
      track: DOWN,
    }),
    L('city-wall-2', 'wall', 'calm', "Parked it in the wall. That'll be a ticket. This city tickets everything.", {
      track: DOWN,
    }),
    L('city-hit-1', 'hit', 'calm', 'Mugged in broad daylight! Well, broad neon.', { track: DOWN }),
    L('city-hit-2', 'hit', 'calm', "See? I told you this city wasn't safe. Nobody listens to me.", { track: DOWN }),
    // ---------------------------------------------------------------- sponsor thank-yous (one track each)
    L(
      'sponsor-sno-1',
      'sponsor',
      'calm',
      'This race is brought to you by Lofi the Yeti. Cheers, big fella. Mind the karts.',
      { track: SNO },
    ),
    L('sponsor-sno-2', 'sponsor', 'calm', 'Big thanks to Lofi for lending us his mountain. And his feet, apparently.', {
      track: SNO,
    }),
    L('sponsor-sno-3', 'sponsor', 'calm', 'We are all Lofi, they say. Cheers to the Lofi crew for this one.', {
      track: SNO,
    }),
    L(
      'sponsor-coral-1',
      'sponsor',
      'calm',
      'Coral City comes to you courtesy of the Snorkel crew. Cheers, fellas. Masks on.',
      { track: CORAL },
    ),
    L(
      'sponsor-coral-2',
      'sponsor',
      'calm',
      'Thanks to Snorkel Meme for the reef. And a special cheers to my drinking buddy Snorkel. The fish, that is.',
      { track: CORAL },
    ),
    L(
      'sponsor-coral-3',
      'sponsor',
      'calm',
      "This one's brought to you by the Snorkel Explorers, and their meme coin, Serp. Named after the villain. Bold move.",
      { track: CORAL },
    ),
    L(
      'sponsor-fifty-1',
      'sponsor',
      'calm',
      'Area Fifty-Fun comes to you courtesy of the Pumplians. Cheers, you lovely green lunatics.',
      { track: FIFTY },
    ),
    L(
      'sponsor-fifty-2',
      'sponsor',
      'calm',
      "Thanks to SuiPump and Alienz Tech for lending us their aliens. Don't touch them.",
      { track: FIFTY },
    ),
    L(
      'sponsor-down-1',
      'sponsor',
      'calm',
      'Downpour Drift is brought to you by TapDrop. They also make this game. So, technically, my boss. Hi, boss.',
      { track: DOWN },
    ),
    L(
      'sponsor-down-2',
      'sponsor',
      'calm',
      'Thanks to TapDrop. Tap into more, they reckon. Some of this lot tapped into the wall.',
      { track: DOWN },
    ),
    L('sponsor-down-3', 'sponsor', 'calm', 'Cheers to TapDrop for this one. They pay my wages. In exposure, mostly.', {
      track: DOWN,
    }),
    // ---------------------------------------------------------------- names he can't say
    L(
      'name-hard-1',
      'name',
      'calm',
      "Now, this next one. Zh. Zhh. Zhoo. Nope. I'm calling him mate. Mate's having a good race.",
      { name: 'hard' },
    ),
    L('name-hard-2', 'name', 'calm', "Can't pronounce it, won't try. Love your work, whoever you are.", {
      name: 'hard',
    }),
    L(
      'name-hard-3',
      'name',
      'calm',
      "I've had six schooners and that name still makes no sense. Ex. Exy. Exylo. Yeah. Him.",
      { name: 'hard' },
    ),
    L(
      'name-hard-4',
      'name',
      'calm',
      "That's a proper name, that is. I'm just not qualified to say it. Two schooners in, I'm not qualified for much.",
      { name: 'hard' },
    ),
    L('name-hard-5', 'name', 'calm', "That's a lot of consonants for one bloke. I'd like to buy a vowel.", {
      name: 'hard',
    }),
    L('name-hard-6', 'name', 'calm', "Right, I'm going to have a crack at it. Kuh. Kwuh. Kwa. No. Moving on.", {
      name: 'hard',
    }),
    L('name-hard-8', 'name', 'calm', "Such a beautiful name. I won't ruin it by trying to say it, madam.", {
      name: 'hard',
      gent: true,
    }),
    L('name-hard-10', 'name', 'calm', "Can't pronounce the name, can't drive the kart. Consistent, at least.", {
      name: 'hard',
      level: 2,
    }),
    L('name-hard-11', 'name', 'hungover', "I'm not saying that name. Not today. Not with this head.", {
      name: 'hard',
      mood: 'knackered',
    }),
    L('lead-hard-1', 'lead', 'hype', "New leader! It's. Uh. It's. Him! It's that bloke!", { name: 'hard' }),
    L('lead-hard-2', 'lead', 'hype', 'Into the lead goes, ah, the, hmm, mmhm, mrmm. What a move!', { name: 'hard' }),
    L('win-hard-1', 'win', 'hype', "And the winner is. Oh no. Oh no. I'll let the screen say it. What a drive!", {
      name: 'hard',
    }),
    L('hit-hard-1', 'hit', 'calm', "He's been hit! Poor old. Whatsisname.", { name: 'hard' }),
    // ---------------------------------------------------------------- names spelled wrong
    L('name-spell-1', 'name', 'calm', "Someone's spelled their name wrong, and they're sticking with it. Respect.", {
      name: 'spell',
    }),
    L('name-spell-2', 'name', 'calm', "Is that a typo, or a lifestyle? Either way, he's quick.", { name: 'spell' }),
    L(
      'name-spell-3',
      'name',
      'calm',
      'Letters in all the wrong places. In my day we spelled things properly, and we liked it.',
      { name: 'spell' },
    ),
    L('name-spell-4', 'name', 'calm', "That's not how you spell that. That's not how you spell anything.", {
      name: 'spell',
    }),
    L('name-spell-5', 'name', 'calm', "His English teacher's crying somewhere. Lovely racer, terrible speller.", {
      name: 'spell',
    }),
    L('name-spell-6', 'name', 'calm', "Spelled it wrong, madam, and somehow it's even prettier.", {
      name: 'spell',
      gent: true,
    }),
    L('name-spell-7', 'name', 'calm', 'Mate, spell check is free. Use it.', { name: 'spell', level: 1 }),
    L('name-spell-8', 'name', 'calm', "Can't spell, can't swim, can't drive. Snorkel Explorer, ladies and gentlemen.", {
      name: 'spell',
      level: 2,
      track: CORAL,
    }),
    L('name-spell-9', 'name', 'hungover', "Someone's spelled their name wrong. I can't even be bothered.", {
      name: 'spell',
      mood: 'knackered',
    }),
    L('lead-spell-1', 'lead', 'hype', "New leader! Can't spell, but by god he can drive!", { name: 'spell' }),
    L('win-spell-1', 'win', 'hype', "He's won it! Somebody engrave the trophy. Good luck spelling it.", {
      name: 'spell',
    }),
    // ---------------------------------------------------------------- nameplate tags: what he reckons they mean
    L('tag-guess-1', 'tag', 'calm', 'Now, his tag. No idea what it means. I reckon it stands for', { tag: '?' }),
    L('tag-guess-2', 'tag', 'calm', "Says it right there on the tag. Clearly that's short for", { tag: '?' }),
    L('tag-guess-3', 'tag', 'calm', 'Lovely little tag on that one. If you ask me, it means', { tag: '?' }),
    L('tag-guess-4', 'tag', 'calm', "I've been staring at his tag all race. I've cracked it. It's", { tag: '?' }),
    L('tag-guess-5', 'tag', 'calm', "What's on the tag, then? Oh, I know this one.", { tag: '?' }),
    L('tag-guess-6', 'tag', 'hungover', 'His tag. Means something. Probably', { tag: '?', mood: 'knackered' }),
    L('tagend-1', 'tagend', 'calm', 'Makes sense to me.'),
    L('tagend-2', 'tagend', 'calm', 'Probably.'),
    L('tagend-3', 'tagend', 'calm', "Don't check that."),
    L('tagend-4', 'tagend', 'calm', "I'm never wrong about these."),
    L('tagend-5', 'tagend', 'calm', 'Good on him.'),
    L('tag-num-1', 'tag', 'calm', "Just numbers on the tag. That's either his lucky number or his bar tab.", {
      tag: '#',
    }),
    L('tag-num-2', 'tag', 'calm', "Numbers on his tag. Is that his PIN? Don't tell everyone your PIN, mate.", {
      tag: '#',
    }),
    L('tag-gm', 'tag', 'calm', 'His tag says G M. Grog Mandatory. I like this bloke already.', { tag: 'GM' }),
    L('tag-gn', 'tag', 'calm', 'G N on the tag. Grog Now. Finally, someone who gets it.', { tag: 'GN' }),
    L('tag-lfg', 'tag', 'calm', "L F G on the tag. Let's Find Grog. That's my kind of racer.", { tag: 'LFG' }),
    L('tag-sui', 'tag', 'calm', 'His tag just says Sui. Is that a sneeze? Bless you, mate.', { tag: 'SUI' }),
    L(
      'tag-fud',
      'tag',
      'calm',
      "F U D on the tag. I'm told that's fear, uncertainty and doubt. I read it as food. Now I'm hungry.",
      { tag: 'FUD' },
    ),
    L('tag-ser', 'tag', 'calm', 'S E R. Ser. Is that sir, but tired? I respect that.', { tag: 'SER' }),
    L('tag-ape', 'tag', 'calm', 'Ape on the tag. Fair enough. He drives like one.', { tag: 'APE' }),
    L('tag-gmi', 'tag', 'calm', 'G M I. Grog Me In? Yes. Absolutely. Count me in.', { tag: 'GMI' }),
    L('tag-wen', 'tag', 'calm', "Wen, says the tag. When what? When's the pub open? Eleven, mate.", { tag: 'WEN' }),
    L('tag-btc', 'tag', 'calm', 'B T C. Beer, Tinnies, Cider. A balanced diet.', { tag: 'BTC' }),
    L('tag-eth', 'tag', 'calm', 'E T H. Extremely Thirsty Human. Same, mate. Same.', { tag: 'ETH' }),
    L('tag-nft', 'tag', 'calm', "N F T. No Free Tinnies? That's a cruel thing to put on a kart.", { tag: 'NFT' }),
    L('tag-lol', 'tag', 'calm', "L O L. Lots Of Lager. Now that's a plan.", { tag: 'LOL' }),
    L('tag-omg', 'tag', 'calm', 'O M G. Order More Grog. Someone get this bloke a medal.', { tag: 'OMG' }),
    L('tag-gg', 'tag', 'calm', "G G on the tag. Good Grog. Great Grog. Either way, I'm in.", { tag: 'GG' }),
    L('tag-ez', 'tag', 'calm', "E Z on the tag. Easy, he reckons. We'll see about that.", { tag: 'EZ' }),
    L('tag-afk', 'tag', 'calm', 'A F K. Away From Kart? Bold thing to put on a kart.', { tag: 'AFK' }),
    L('tag-brb', 'tag', 'calm', 'B R B. Be Right Back. Off to the pub, I assume. Take me with you.', { tag: 'BRB' }),
    L('tag-bot', 'tag', 'calm', 'His tag says bot. Mate, the CPUs are over there.', { tag: 'BOT' }),
    L('tag-kek', 'tag', 'calm', 'Kek, says the tag. Sounds like a sneeze. Bless you.', { tag: 'KEK' }),
    L('tag-og', 'tag', 'calm', 'O G. Old Galah. Takes one to know one.', { tag: 'OG' }),
    L('tag-mvp', 'tag', 'calm', "M V P. Most Valuable Pub-goer. Oi, that's my title.", { tag: 'MVP' }),
    L('tag-vip', 'tag', 'calm', 'V I P. Very Important Pie-eater. Respect.', { tag: 'VIP' }),
    L('tag-wtf', 'tag', 'calm', "W T F on the tag. Where's The Fridge? Fair question, mate.", { tag: 'WTF' }),
    L('tag-fml', 'tag', 'calm', 'F M L. Fetch My Lager. Yes, sir. Right away, sir.', { tag: 'FML' }),
    L('tag-ceo', 'tag', 'calm', 'C E O. Chief Esky Officer. Important job, that.', { tag: 'CEO' }),
    L('tag-dao', 'tag', 'calm', 'D A O. Drinks At Once? Steady on, mate.', { tag: 'DAO' }),
    L('tag-ath', 'tag', 'calm', "A T H. All Time Hangover. I've had that one. Tuesday.", { tag: 'ATH' }),
    L('tag-pog', 'tag', 'calm', "Pog on the tag. Is that a fish? I've never seen that fish.", { tag: 'POG' }),
    L('tag-ace', 'tag', 'calm', 'Ace on the tag. Big claim, mate.', { tag: 'ACE' }),
    L('tag-pub', 'tag', 'calm', 'P U B on his tag. Finally, a man of culture.', { tag: 'PUB' }),
    L('tag-rum', 'tag', 'calm', 'Rum on the tag. A pirate, apparently. Arr.', { tag: 'RUM' }),
    L('tag-ale', 'tag', 'calm', "It says ale on the tag. A cold ale. Now we're talking.", { tag: 'ALE' }),
    L('tag-reg', 'tag', 'calm', "R E G! He's got my name on his tag! Smart man. Excellent taste.", { tag: 'REG' }),
    L('tag-aus', 'tag', 'calm', 'A U S on the tag! A fellow Aussie! Somebody shout him a beer.', { tag: 'AUS' }),
    L('tag-oz', 'tag', 'calm', 'Oz on the tag! One of ours! Go on, son!', { tag: 'OZ' }),
    L('tag-nz', 'tag', 'calm', "N Z on the tag. A Kiwi! Welcome across the ditch, mate. First round's on you.", {
      tag: 'NZ',
    }),
    L('tag-usa', 'tag', 'calm', "U S A on the tag. G'day and welcome, mate! Long way to come for a race.", {
      tag: 'USA',
    }),
    L('tag-uk', 'tag', 'calm', "U K on the tag. Welcome, mate! The pub's this way when you're done.", { tag: 'UK' }),
    L('tag-420', 'tag', 'calm', "Four twenty on the tag. I reckon that's his lap time. In seconds. Each.", {
      tag: '420',
    }),
    L('tag-69', 'tag', 'calm', 'Sixty-nine on the tag. Nice.', { tag: '69' }),
    L('tag-666', 'tag', 'calm', 'Six six six. Spooky. Drives like the devil, too. Badly.', { tag: '666' }),
    L('tag-777', 'tag', 'calm', "Triple seven on the tag. Lucky number. Hasn't helped his driving.", { tag: '777' }),
    L('tag-808', 'tag', 'calm', "Eight oh eight. That's Hawaii, that is. Aloha, mate. Bring me back a beer.", {
      tag: '808',
    }),
    L('tag-007', 'tag', 'calm', 'Double oh seven. Licence to kill, maybe. Licence to drive, doubtful.', { tag: '007' }),
    L('tag-100', 'tag', 'calm', 'One hundred on the tag. Is that his speed, or his bar tab?', { tag: '100' }),
    L('tw-a1', 'tagword', 'calm', 'Avo on toast.', { tag: 'A' }),
    L('tw-a2', 'tagword', 'calm', 'Ankle biters.', { tag: 'A' }),
    L('tw-b1', 'tagword', 'calm', 'Beer.', { tag: 'B' }),
    L('tw-b2', 'tagword', 'calm', 'Barramundi.', { tag: 'B' }),
    L('tw-c1', 'tagword', 'calm', 'Chook.', { tag: 'C' }),
    L('tw-c2', 'tagword', 'calm', 'Cricket.', { tag: 'C' }),
    L('tw-d1', 'tagword', 'calm', 'Dunny.', { tag: 'D' }),
    L('tw-d2', 'tagword', 'calm', 'Dingo.', { tag: 'D' }),
    L('tw-e1', 'tagword', 'calm', 'Esky.', { tag: 'E' }),
    L('tw-e2', 'tagword', 'calm', 'Emu.', { tag: 'E' }),
    L('tw-f1', 'tagword', 'calm', 'Footy.', { tag: 'F' }),
    L('tw-f2', 'tagword', 'calm', 'Flannel.', { tag: 'F' }),
    L('tw-g1', 'tagword', 'calm', 'Grog.', { tag: 'G' }),
    L('tw-g2', 'tagword', 'calm', 'Galah.', { tag: 'G' }),
    L('tw-h1', 'tagword', 'calm', 'Hangover.', { tag: 'H' }),
    L('tw-h2', 'tagword', 'calm', 'Hot chips.', { tag: 'H' }),
    L('tw-i1', 'tagword', 'calm', 'Icy pole.', { tag: 'I' }),
    L('tw-i2', 'tagword', 'calm', 'Iced coffee.', { tag: 'I' }),
    L('tw-j1', 'tagword', 'calm', 'Jaffle.', { tag: 'J' }),
    L('tw-j2', 'tagword', 'calm', 'Jumbuck.', { tag: 'J' }),
    L('tw-k1', 'tagword', 'calm', 'Kebab.', { tag: 'K' }),
    L('tw-k2', 'tagword', 'calm', 'Kangaroo.', { tag: 'K' }),
    L('tw-l1', 'tagword', 'calm', 'Lager.', { tag: 'L' }),
    L('tw-l2', 'tagword', 'calm', 'Lamington.', { tag: 'L' }),
    L('tw-m1', 'tagword', 'calm', 'Meat pie.', { tag: 'M' }),
    L('tw-m2', 'tagword', 'calm', 'Mozzie.', { tag: 'M' }),
    L('tw-n1', 'tagword', 'calm', 'Nanna nap.', { tag: 'N' }),
    L('tw-n2', 'tagword', 'calm', 'Nana.', { tag: 'N' }),
    L('tw-o1', 'tagword', 'calm', 'Outback.', { tag: 'O' }),
    L('tw-o2', 'tagword', 'calm', 'Ocker.', { tag: 'O' }),
    L('tw-p1', 'tagword', 'calm', 'Pub.', { tag: 'P' }),
    L('tw-p2', 'tagword', 'calm', 'Pavlova.', { tag: 'P' }),
    L('tw-q1', 'tagword', 'calm', 'Quokka.', { tag: 'Q' }),
    L('tw-q2', 'tagword', 'calm', 'Quiet one.', { tag: 'Q' }),
    L('tw-r1', 'tagword', 'calm', 'Rissole roll.', { tag: 'R' }),
    L('tw-r2', 'tagword', 'calm', 'Roo.', { tag: 'R' }),
    L('tw-s1', 'tagword', 'calm', 'Schooner.', { tag: 'S' }),
    L('tw-s2', 'tagword', 'calm', 'Snag.', { tag: 'S' }),
    L('tw-t1', 'tagword', 'calm', 'Thongs.', { tag: 'T' }),
    L('tw-t2', 'tagword', 'calm', 'Tinny.', { tag: 'T' }),
    L('tw-u1', 'tagword', 'calm', 'Ute.', { tag: 'U' }),
    L('tw-u2', 'tagword', 'calm', 'Ugg boots.', { tag: 'U' }),
    L('tw-v1', 'tagword', 'calm', 'Vegemite.', { tag: 'V' }),
    L('tw-v2', 'tagword', 'calm', 'Very thirsty.', { tag: 'V' }),
    L('tw-w1', 'tagword', 'calm', 'Wombat.', { tag: 'W' }),
    L('tw-w2', 'tagword', 'calm', 'Wheelie bin.', { tag: 'W' }),
    L('tw-x1', 'tagword', 'calm', 'Xylophone.', { tag: 'X' }),
    L('tw-x2', 'tagword', 'calm', 'X-ray.', { tag: 'X' }),
    L('tw-y1', 'tagword', 'calm', 'Yabby.', { tag: 'Y' }),
    L('tw-y2', 'tagword', 'calm', 'Yobbo.', { tag: 'Y' }),
    L('tw-z1', 'tagword', 'calm', 'Zinc cream.', { tag: 'Z' }),
    L('tw-z2', 'tagword', 'calm', 'Zonked out.', { tag: 'Z' }),
    L('tw-01', 'tagword', 'calm', 'Zero beers.', { tag: '0' }),
    L('tw-02', 'tagword', 'calm', 'Nothing.', { tag: '0' }),
    L('tw-11', 'tagword', 'calm', 'One more round.', { tag: '1' }),
    L('tw-12', 'tagword', 'calm', 'One more.', { tag: '1' }),
    L('tw-21', 'tagword', 'calm', 'Two schooners.', { tag: '2' }),
    L('tw-22', 'tagword', 'calm', 'Double.', { tag: '2' }),
    L('tw-31', 'tagword', 'calm', 'Third schooner.', { tag: '3' }),
    L('tw-32', 'tagword', 'calm', 'Three.', { tag: '3' }),
    L('tw-41', 'tagword', 'calm', 'Four-wheel drive.', { tag: '4' }),
    L('tw-42', 'tagword', 'calm', 'Four.', { tag: '4' }),
    L('tw-51', 'tagword', 'calm', "Five o'clock.", { tag: '5' }),
    L('tw-52', 'tagword', 'calm', 'Five.', { tag: '5' }),
    L('tw-61', 'tagword', 'calm', 'Six-pack.', { tag: '6' }),
    L('tw-62', 'tagword', 'calm', 'Six.', { tag: '6' }),
    L('tw-71', 'tagword', 'calm', 'Seventh heaven.', { tag: '7' }),
    L('tw-72', 'tagword', 'calm', 'Seven.', { tag: '7' }),
    L('tw-81', 'tagword', 'calm', 'Eight ball.', { tag: '8' }),
    L('tw-82', 'tagword', 'calm', 'Eight.', { tag: '8' }),
    L('tw-91', 'tagword', 'calm', 'Nine lives.', { tag: '9' }),
    L('tw-92', 'tagword', 'calm', 'Nine.', { tag: '9' }),
    // Reg was a kart racer from outback Queensland. Final lap, leading, he waved to the crowd and hit the only wall on
    // the track; the story grows every time. Proud
    // of his mullet and of never missing a race. Drinks whatever's free. Hates braking, warm beer, RAM and GPU prices,
    // inflation. Soft on underdogs, proud of new racers, misses racing. Never mocks a first-timer. Calls you legends
    // or you lot. Bluffs his way through crypto and got burned once. Names the items his own way and rates a good shot.
    // ---------------------------------------------------------------- more hellos and goodbyes
    L('signon-9', 'signon', 'calm', "Right, you lot. Reg Ledger. Let's get this over with, shall we."),
    L(
      'signon-10',
      'signon',
      'calm',
      "G'day legends! Reg Ledger here. Never missed a race, and I'm not starting today.",
    ),
    L('signon-11', 'signon', 'calm', "Reg Ledger in the booth, mullet in the breeze. Let's go racing, you lot."),
    L(
      'signon-12',
      'signon',
      'calm',
      "G'day, legends. Somebody left a free beer in the booth. I've adopted it. Let's race.",
    ),
    L('signon-13', 'signon', 'hungover', 'Reg here. Never missed a race. Thinking about it today, mind.', {
      mood: 'knackered',
    }),
    L(
      'signon-14',
      'signon',
      'calm',
      "Reg Ledger here. Did you know they built this booth around me? True story. Probably. Let's race.",
      { mood: 'nerd' },
    ),
    L(
      'signoff-6',
      'signoff',
      'calm',
      "That's the race, legends. Back to the pub. Someone else is shouting, I've decided.",
    ),
    L(
      'signoff-8',
      'signoff',
      'calm',
      "That's it, you lot. Good racing. I'd say I'm proud of you, but I'm off to the pub.",
    ),
    L('signoff-9', 'signoff', 'calm', "Another race called. Never missed one. Right, where's that free beer."),
    // ---------------------------------------------------------------- items, his way (ids: tow 1, backwash 2, jammer 3, trap 5, shield 6, ink 7, whirlpool 8)
    L('hit-item-1', 'hit', 'calm', 'Hooked! Reeled in like a barramundi.', { item: [1] }),
    L('hit-item-2', 'hit', 'calm', 'Towed! Somebody call roadside assist.', { item: [1] }),
    L('hit-item-3', 'hit', 'calm', "Copped the backwash. Like the last sip of someone else's beer.", { item: [2] }),
    L('hit-item-4', 'hit', 'calm', "Backwash, full in the face. That's unhygienic, that is.", { item: [2] }),
    L('hit-item-6', 'hit', 'calm', 'Bubbled! Floating there like a stubby in an esky.', { item: [5] }),
    L('hit-item-7', 'hit', 'calm', 'In the bubble! Sit tight, mate. Enjoy the view.', { item: [5] }),
    L('hit-item-8', 'hit', 'calm', 'Shoved aside like the last snag at a barbie.', { item: [6] }),
    L('hit-item-9', 'hit', 'calm', "The calamari special! Can't see a thing.", { item: [7] }),
    L('hit-item-10', 'hit', 'calm', 'Squid ink in the eyes. Lovely with a bit of lemon.', { item: [7] }),
    L('hit-item-11', 'hit', 'calm', 'The dunny flush! Round the S-bend he goes.', { item: [8] }),
    L('hit-item-12', 'hit', 'calm', 'Flushed! Somebody jiggle the handle.', { item: [8] }),
    L('hit-item-14', 'hit', 'calm', 'Flushed straight down the dunny, where that driving belongs.', {
      item: [8],
      level: 2,
    }),
    L('hit-rate-1', 'hit', 'calm', "Lovely shot, that. I'll give it an eight out of ten."),
    L('hit-rate-2', 'hit', 'calm', 'Solid hit. Seven out of ten. Lost points for style.'),
    L('hit-rate-3', 'hit', 'calm', "A perfect ten! The judges are in tears. I'm the judges."),
    L('hit-rate-4', 'hit', 'calm', "I'll give that a six. Effective, but no flair. No mullet to it."),
    L('hit-rate-5', 'hit', 'calm', "Out of ten? Nine. I'm docking one for not buying me a beer first."),
    L('hit-rate-6', 'hit', 'hungover', "Someone's hit someone. Five out of ten. My head hurts.", { mood: 'knackered' }),
    // ---------------------------------------------------------------- more walls, falls and the rest
    L('wall-23', 'wall', 'calm', 'Waved to the crowd, did he? Into the wall. I know the feeling, son.'),
    L('wall-24', 'wall', 'calm', "That wall's been there all race, mate. It didn't sneak up on you."),
    L('wall-25', 'wall', 'calm', "He's braking now. Too late, but he's braking. I hate to see it."),
    L('wall-26', 'wall', 'calm', 'The wall wins again. Undefeated, that wall. Like me at pie eating. No, wait.'),
    L('fall-11', 'fall', 'calm', 'Off the edge! Come back, mate, the race is this way.'),
    L('fall-12', 'fall', 'calm', 'Over he goes. Somewhere down there, a seagull is laughing.'),
    L('squash-8', 'squash', 'calm', 'Squashed flatter than my wallet after a big night.', { track: 'sno-fi-summit' }),
    L('last-19', 'last', 'calm', "Still at the back. Is he braking? He's braking. Unbelievable."),
    L('last-20', 'last', 'calm', "Last place, but you can't fault the commitment. You can fault everything else."),
    // ---------------------------------------------------------------- comparisons from two clips
    L('simopen-1', 'simopen', 'calm', 'Have a look at him back there.'),
    L('simopen-2', 'simopen', 'calm', 'Oh, dear. Look at this one.'),
    L('simopen-3', 'simopen', 'calm', "That's not racing, mate."),
    L('simopen-4', 'simopen', 'calm', 'Bless him.'),
    L('simopen-5', 'simopen', 'calm', 'Back of the field, this one.'),
    L('simile-1', 'simile', 'calm', 'Driving like a shopping trolley with a dodgy wheel.'),
    L('simile-2', 'simile', 'calm', 'Going round like a wardrobe falling down the stairs.'),
    L('simile-3', 'simile', 'calm', 'Like a wheelie bin in a cyclone, that.'),
    L('simile-4', 'simile', 'calm', 'Driving like a fridge on a skateboard.'),
    L('simile-5', 'simile', 'calm', 'Like a dog on lino, that is.'),
    L('simile-6', 'simile', 'calm', 'Handles like a ute with three wheels.'),
    L('simile-7', 'simile', 'calm', 'Like a caravan in a crosswind.'),
    L('simile-8', 'simile', 'calm', 'Sounds like a lawnmower with a cough.'),
    L('simile-9', 'simile', 'calm', 'Like an emu trying to ice skate.'),
    L('simile-10', 'simile', 'calm', 'Like a pie with no sauce. Sad, and a bit dry.'),
    L('simile-11', 'simile', 'calm', 'Like a warm beer on a hot day. Disappointing.'),
    L('simile-12', 'simile', 'calm', 'Like a bloke looking for his keys at closing time.'),
    L('fastopen-1', 'fastopen', 'hype', 'Look at him go!'),
    L('fastopen-2', 'fastopen', 'hype', 'Will you look at that!'),
    L('fastopen-3', 'fastopen', 'hype', 'Straight into the lead!'),
    L('fastsim-1', 'fastsim', 'hype', 'Like a rat up a drainpipe!'),
    L('fastsim-2', 'fastsim', 'hype', 'Like a seagull after a chip!'),
    L('fastsim-3', 'fastsim', 'hype', 'Off like a cut snake!'),
    L('fastsim-4', 'fastsim', 'hype', "Like a bloke who heard there's free beer!"),
    L('fastsim-5', 'fastsim', 'hype', 'Like a magpie in swooping season!'),
    L('fastsim-6', 'fastsim', 'hype', 'Gone like a pie at a footy match!'),
    // ---------------------------------------------------------------- photo finishes, comebacks, runaways, rivals
    L('photo-1', 'photo', 'hype', "By a whisker! By a bee's proverbial!"),
    L('photo-2', 'photo', 'hype', "You couldn't fit a fly's eyelash between them!"),
    L('photo-3', 'photo', 'hype', "Photo finish! Somebody get a camera! Mine's full of pub photos!"),
    L('photo-4', 'photo', 'hype', 'Closer than my bar tab and my credit limit!'),
    L('photo-5', 'photo', 'hype', "Oh, that was close! Too close! My heart can't take it! Neither can my beer!"),
    L(
      'comeback-1',
      'comeback',
      'hype',
      "From the back of the field to the front! Oh, I love an underdog! Don't look at me!",
    ),
    L('comeback-2', 'comeback', 'hype', "Dead last earlier, and look at him now! That's the stuff, son!"),
    L('comeback-3', 'comeback', 'hype', "From the clouds! Where did he come from? Oh, that's beautiful, that is!"),
    L('comeback-4', 'comeback', 'hype', "From nowhere to the lead! That's racing! That's why I loved it!"),
    L('comeback-5', 'comeback', 'hype', "She's come from the back to the front! Oh, madam! Magnificent!", {
      gent: true,
    }),
    L(
      'wincome-1',
      'wincome',
      'hype',
      "From the very back to the win! I'm not crying. It's the dust. Outback dust. It follows me.",
    ),
    L('wincome-2', 'wincome', 'hype', "Last to first! That's racing, that is. Oh, give me a minute."),
    L(
      'wincome-3',
      'wincome',
      'hype',
      "He's won it from the back! I used to dream about races like that. Good on you, son. Good on you.",
    ),
    L(
      'wincome-4',
      'wincome',
      'hype',
      "From the back of the pack to the top step! Somebody hold my beer! Actually don't, it's free!",
    ),
    L('wincome-5', 'wincome', 'hype', "She's won it from the very back! Oh, madam. Oh, that's beautiful.", {
      gent: true,
    }),
    L('runaway-1', 'runaway', 'calm', "The leader's in a different postcode up there."),
    L('runaway-2', 'runaway', 'calm', "He's so far ahead he's having a second lunch."),
    L(
      'runaway-3',
      'runaway',
      'calm',
      "Nobody's catching the leader. Not today. He's out the front like a mullet. All business, then a long way back, the party.",
    ),
    L('runaway-4', 'runaway', 'calm', "Leading by a mile. Don't wave to the crowd, son. Trust me on this one."),
    L('runaway-5', 'runaway', 'hungover', "Leader's miles ahead. Good. Less to call.", { mood: 'knackered' }),
    L('rivals-1', 'rivals', 'calm', "These two can't leave each other alone. Get a room. A garage. Whatever."),
    L('rivals-2', 'rivals', 'calm', 'Back and forth, back and forth. Like me and the bartender at closing time.'),
    L('rivals-3', 'rivals', 'calm', "That's the third swap between these two. I love it. Keep going."),
    L(
      'rivals-4',
      'rivals',
      'calm',
      "There's a proper scrap on out there. Two of them, swapping like it's a garage sale.",
    ),
    // ---------------------------------------------------------------- Wall of Shame
    L('shame-3-1', 'shame', 'calm', "That's three walls for him. He's going on the Wall of Shame.", { walls: 3 }),
    L('shame-3-2', 'shame', 'calm', "Third wall. I'm getting him a frame for the Wall of Shame.", { walls: 3 }),
    L('shame-3-3', 'shame', 'calm', 'Three walls. The walls have started a group chat about him.', { walls: 3 }),
    L('shame-3-5', 'shame', 'calm', "Third wall, Snorkel boy. You're not exploring, you're demolishing.", {
      walls: 3,
      level: 2,
      track: CORAL,
    }),
    L('shame-5-1', 'shame', 'calm', "Five walls. He's not on the Wall of Shame, mate. He is the Wall of Shame.", {
      walls: 5,
    }),
    L('shame-5-2', 'shame', 'calm', "That's five. I've run out of room on the Wall of Shame. Building a second wall.", {
      walls: 5,
    }),
    L('shame-5-3', 'shame', 'calm', 'Five walls. Even I only hit the one, and I was waving.', { walls: 5 }),
    // ---------------------------------------------------------------- race-wide
    L('pump-1', 'pump', 'hype', "And the pump's on! Everyone's going faster! Except my beer!"),
    L('pump-2', 'pump', 'hype', 'Pace is up! Hold on to your hats! And your mullets!'),
    L('pump-3', 'pump', 'hype', 'Faster again! This is how I like my races! And my last drinks!'),
    L('pump-4', 'pump', 'calm', "Everything's going up. The pace, the prices. Everything except my wages."),
    // Sno-Fi Summit's blizzard breaks as the leader starts the final lap (Downpour Drift rains the whole race).
    L('storm-1', 'storm', 'hype', "Here comes the blizzard! Final lap, and the mountain's had enough of you lot!", {
      track: SNO,
    }),
    L(
      'storm-2',
      'storm',
      'calm',
      "And there's the blizzard. Can't see a thing. So, same as usual for half this field.",
      { track: SNO },
    ),
    L(
      'storm-3',
      'storm',
      'calm',
      "Snowing sideways now. I'd say put a jumper on, but you're all going too fast to hear me.",
      { track: SNO },
    ),
    L('storm-4', 'storm', 'hungover', "Blizzard. Lovely. Wake me when it's over.", { track: SNO, mood: 'knackered' }),
    L(
      'storm-5',
      'storm',
      'calm',
      "Oh, look at that storm rolling in. The whole sky's gone grey-blue. Beautiful. Freezing, but beautiful.",
      { track: SNO, mood: 'nerd' },
    ),
    L('wake-1', 'wake', 'hype', "Uh oh. The Yeti's awake! Mind your heads! And your karts!", {
      track: 'sno-fi-summit',
    }),
    L('wake-2', 'wake', 'hype', "Big fella's up! Nobody tell him what lap it is!", { track: 'sno-fi-summit' }),
    L(
      'wake-3',
      'wake',
      'calm',
      "Oh, would you look at that. The Yeti's awake. Magnificent. Terrifying. Mostly terrifying.",
      { track: 'sno-fi-summit' },
    ),
    // ---------------------------------------------------------------- first-timers: welcome and encouragement, never a roast
    L(
      'rookie-hi-1',
      'rookie',
      'calm',
      "We've got a first-timer out there today. Welcome, legend. Don't listen to a word I say.",
      { moment: 'signon' },
    ),
    L('rookie-hi-2', 'rookie', 'calm', 'A new face! Welcome to the madness. Have fun out there, mate.', {
      moment: 'signon',
    }),
    L(
      'rookie-hi-3',
      'rookie',
      'calm',
      'First race for one of you. Go easy on yourself. Everyone hits a wall or two. I hit the big one.',
      { moment: 'signon' },
    ),
    L(
      'rookie-hi-4',
      'rookie',
      'calm',
      "First online race for someone today. Love to see it. That's how it starts, legend.",
      { moment: 'signon' },
    ),
    L('rookie-wall-1', 'rookie', 'calm', "First race and finding the walls. We've all been there, mate. Keep going.", {
      moment: 'wall',
    }),
    L('rookie-wall-2', 'rookie', 'calm', "Into the wall, but that's how you learn. I learned that way a lot.", {
      moment: 'wall',
    }),
    L('rookie-wall-3', 'rookie', 'calm', 'Shake it off, legend. The walls are just part of the track. Ask me.', {
      moment: 'wall',
    }),
    L(
      'rookie-fall-1',
      'rookie',
      'calm',
      'Off the edge on your first go. Happens to the best of us. Happened to me, often.',
      { moment: 'fall' },
    ),
    L('rookie-fall-2', 'rookie', 'calm', "Back on the horse, mate. Or the kart. You'll get the hang of it.", {
      moment: 'fall',
    }),
    L('rookie-hit-1', 'rookie', 'calm', "Welcome to racing, mate! That's an item. You'll get your own back.", {
      moment: 'hit',
    }),
    L('rookie-hit-2', 'rookie', 'calm', 'Copped one on your first race. Rite of passage, that. Now go get them.', {
      moment: 'hit',
    }),
    L(
      'rookie-squash-1',
      'rookie',
      'calm',
      "Stepped on by the Yeti on your first race! That's a story for the pub, that is.",
      { moment: 'squash', track: 'sno-fi-summit' },
    ),
    L(
      'rookie-last-1',
      'rookie',
      'calm',
      "Our first-timer's at the back, but still going. That's the spirit. Proud of you.",
      { moment: 'last' },
    ),
    L(
      'rookie-last-2',
      'rookie',
      'calm',
      "Everyone starts somewhere, and our first-timer's starting here. Keep at it, legend.",
      { moment: 'last' },
    ),
    // ---------------------------------------------------------------- repeat winners
    L('champ-1', 'champ', 'calm', "Him again. He's won the last few. Fine. He's good. I hate it."),
    L('champ-2', 'champ', 'calm', "Somebody beat this bloke, please. He's on a streak. I'm begging you."),
    L('champ-3', 'champ', 'calm', "Look who's back. The streak's alive. Somebody end it. Politely."),
    L(
      'champ-4',
      'champ',
      'calm',
      "Our repeat winner's here. Grudging respect. Very grudging. Now somebody knock him off.",
    ),
    L('win-champ-1', 'win', 'hype', 'Him again! Of course! Grudging respect. Very grudging.', { champ: true }),
    L('win-champ-2', 'win', 'hype', "He's won it again! Next time, somebody, please! I'm begging!", { champ: true }),
    L('win-champ-3', 'win', 'hype', "Another one for the streak! Fine! He's brilliant! I hate it!", { champ: true }),
    // ---------------------------------------------------------------- his mate Dusty Merkin
    L('dusty-hi-1', 'dusty', 'hype', 'Hang on, is that Dusty Merkin out there? My old drinking mate! Go on, Dusty!', {
      moment: 'signon',
    }),
    L('dusty-hi-2', 'dusty', 'hype', "Dusty Merkin's racing today! Lock up your beers! Actually, lock up mine!", {
      moment: 'signon',
    }),
    L('dusty-lead-1', 'dusty', 'hype', "Dusty Merkin takes the lead! That's my mate! Get in!", { moment: 'lead' }),
    L(
      'dusty-lead-2',
      'dusty',
      'hype',
      "Dusty's in front! I taught him everything he knows! Not the braking. He learned that himself.",
      { moment: 'lead' },
    ),
    L('dusty-win-1', 'dusty', 'hype', "Dusty's won it! Drinks are on Dusty! That's how this works, right, Dusty?", {
      moment: 'win',
    }),
    L('dusty-win-2', 'dusty', 'hype', "Dusty Merkin wins! My mate! I'm not biased! I'm extremely biased!", {
      moment: 'win',
    }),
    L(
      'explorer-hi-1',
      'explorer',
      'calm',
      'Got a Snorkel Explorer on the grid. Good. My mate the fish says hello. Mask on, legend.',
      { moment: 'signon' },
    ),
    L(
      'explorer-hi-2',
      'explorer',
      'calm',
      "One of the Snorkel crew's racing today. I give that lot a hard time, but I'd share a table with any of them.",
      { moment: 'signon' },
    ),
    L(
      'explorer-hi-3',
      'explorer',
      'calm',
      'A Snorkel Explorer out there. Only five hundred of them in the world, and one turned up for me. Cheers.',
      { moment: 'signon' },
    ),
    L('explorer-lead-1', 'explorer', 'hype', "A Snorkel takes the lead! The fish'll be proud! Go on!", {
      moment: 'lead',
    }),
    L(
      'explorer-lead-2',
      'explorer',
      'hype',
      'Snorkel in front! Look at that! Exploring the front of the field for once!',
      { moment: 'lead' },
    ),
    L('explorer-lead-3', 'explorer', 'hype', "Into the lead, mask and all! Didn't see that coming! Love it!", {
      moment: 'lead',
    }),
    L('explorer-win-1', 'explorer', 'hype', "The Snorkel's won it! Get in! The fish is buying!", { moment: 'win' }),
    L('explorer-win-2', 'explorer', 'hype', 'A Snorkel Explorer wins! I give you lot stick, but that was brilliant!', {
      moment: 'win',
    }),
    L(
      'explorer-win-3',
      'explorer',
      'hype',
      'Snorkel takes the flag! Explored all the way to the top step! Proper job!',
      { moment: 'win' },
    ),
    L('explorer-win-coral', 'explorer', 'hype', 'A Snorkel wins at Coral City! Home reef! Of course they did!', {
      moment: 'win',
      track: CORAL,
    }),
    L(
      'explorer-win-sno',
      'explorer',
      'hype',
      "A Snorkel's won it on a mountain! Wrong gear, right result! Beautiful!",
      { moment: 'win', track: SNO },
    ),
    // ---------------------------------------------------------------- his racing days (the story changes every time)
    L(
      'story-1',
      'story',
      'calm',
      'Back in my racing days, I was leading the final lap by half a lap. Waved to the crowd. Hit the only wall on the track.',
    ),
    L(
      'story-2',
      'story',
      'calm',
      "Did I ever tell you about my last race? Leading by a whole lap. Waved to the crowd. Found the wall. The wall's still there. So am I.",
    ),
    L(
      'story-3',
      'story',
      'calm',
      'My last race, I was so far in front the crowd went home. I waved anyway. Then the wall.',
    ),
    L(
      'story-4',
      'story',
      'calm',
      "Final lap, leading by three laps, crowd of fifty thousand. Waved. Wall. It's a bigger crowd every time I tell it, I know.",
    ),
    L('story-6', 'story', 'calm', "In my day we raced with no brakes. Not by choice. I'd just never found the pedal."),
    L(
      'story-7',
      'story',
      'calm',
      "I miss it, you know. The smell of the fuel. The wind in the mullet. Anyway. Somebody's crashed, probably.",
    ),
    L(
      'story-8',
      'story',
      'calm',
      'Sometimes I watch you lot and think, that used to be me. Then someone hits a wall and I think, that also used to be me.',
    ),
    L(
      'story-9',
      'story',
      'calm',
      "Out where I'm from, in outback Queensland, the nearest track was a dry creek bed. Best track I ever raced. Only track I ever raced.",
    ),
    L(
      'story-10',
      'story',
      'calm',
      "The wall I hit in my last race. They put a plaque on it. Not for me. For the wall. It's a local hero.",
    ),
    L(
      'story-11',
      'story',
      'calm',
      "People ask if I'd race again. Every day, mate. Every single day. Then I remember the wall.",
    ),
    L('story-12', 'story', 'hungover', 'I used to race, you know. Then I waved. Then the wall. Then this.', {
      mood: 'knackered',
    }),
    L(
      'story-13',
      'story',
      'calm',
      'Never missed a race in this booth. Hungover, heartbroken, half asleep. Always here. Unfortunately for you.',
    ),
    L(
      'story-14',
      'story',
      'calm',
      "This mullet's never been cut. It's survived three barbecues, a cyclone and a shark. It'll survive this race.",
    ),
    // ---------------------------------------------------------------- his rants
    L('rant-1', 'last', 'calm', "Look at him braking. Braking! In a race! What's next, indicating?"), // about whoever's last, after their name
    L('rant-2', 'rant', 'calm', "If you're braking, you're not racing. You're parking slowly."),
    L(
      'rant-3',
      'rant',
      'calm',
      "Warm beer. That's what they gave me before the race. Warm. I've reported it to the authorities.",
    ),
    L('rant-4', 'rant', 'calm', 'Is there anything worse than a warm beer? Yes. Two warm beers.'),
    L(
      'rant-5',
      'rant',
      'calm',
      'Price of a schooner these days. I remember when a beer cost a beer. Lucky mine are free.',
    ),
    L('rant-6', 'rant', 'calm', "Inflation's so bad, my free beer's started costing me money."),
    L(
      'rant-7',
      'rant',
      'calm',
      'Have you seen what they want for a graphics card now? I could buy a ute. A used one. With no wheels.',
    ),
    L(
      'rant-8',
      'rant',
      'calm',
      'The price of RAM, mate. I paid less for my first kart. And my first kart was a shopping trolley.',
    ),
    L(
      'rant-9',
      'rant',
      'calm',
      "Everything's going up. Rent, groceries, graphics cards. Everything except my wages and my lap times.",
    ),
    L('rant-10', 'rant', 'calm', 'Who brakes on a straight? Who does that? Show yourself.'),
    L(
      'rant-11',
      'rant',
      'calm',
      "They want how much for a computer now? I'll stick with my brain. Runs on beer. Cheap to run. Mostly free.",
    ),
    L('rant-12', 'rant', 'calm', "Brakes are a sign of weakness. I've said it before. My insurance company disagrees."),
    L('rant-14', 'rant', 'hungover', "Warm beer last night. That's why I'm like this. That's my story.", {
      mood: 'knackered',
    }),
    L(
      'rant-15',
      'rant',
      'calm',
      "I'm across all this blockchain stuff, you know. Gas, wallets, the lot. Gas is the fuel, right? Right.",
    ),
    L(
      'rant-16',
      'rant',
      'calm',
      'Keep your seed phrase safe, mate. I keep mine in the glovebox. Of a ute I no longer own.',
    ),
    L(
      'rant-17',
      'rant',
      'calm',
      "I got into a meme coin once. Named after a sandwich. The sandwich is doing fine. I'm not. That's all I'll say.",
    ),
    // ---------------------------------------------------------------- more pub and booth chat (early and late in the race)
    L('colour-30', 'colour', 'calm', "First schooner's going down nicely. Whose shout was it? Not mine. Never mine.", {
      phase: 'early',
    }),
    L('colour-31', 'colour', 'calm', 'Early days. Plenty of race left. Plenty of free beer left too, I hope.', {
      phase: 'early',
    }),
    L('colour-32', 'colour', 'calm', "That's my fourth schooner. There's two of every kart now.", { phase: 'late' }),
    L('colour-33', 'colour', 'calm', "I'm a few in now, so if I call the wrong winner, that's on you lot.", {
      phase: 'late',
    }),
    L('colour-34', 'colour', 'calm', 'Final lap, final schooner. Well. Second last schooner. Who am I kidding.', {
      phase: 'late',
    }),
    L(
      'colour-35',
      'colour',
      'calm',
      "Wind's picking up in the booth. The mullet's flapping. That means it's a fast race.",
    ),
    L('colour-36', 'colour', 'calm', "The mullet's dead still. Nobody's going fast enough, you lot."),
    L(
      'colour-37',
      'colour',
      'calm',
      "Business at the front, party at the back. That's the mullet, and that's this race.",
    ),
    L('colour-38', 'colour', 'calm', 'My favourite beer? Whichever one somebody else paid for.'),
    L(
      'colour-39',
      'colour',
      'calm',
      "Somebody's left a beer on the desk. It's mine now. Finders keepers. That's the law.",
    ),
    L(
      'colour-41',
      'colour',
      'calm',
      "Snorkel says hi, by the way. The fish. He's watching from the pub. Holding my seat.",
      { track: CORAL },
    ),
    L('colour-42', 'colour', 'calm', 'Nothing happening. Lovely. Gives me time to think about beer.'),
    L(
      'colour-43',
      'colour',
      'calm',
      'Back home in outback Queensland, this would be the most exciting thing all year. Apart from the rain.',
    ),
    L('colour-44', 'colour', 'calm', "You lot are doing alright, you know. Don't tell anyone I said that."),
    L('colour-45', 'colour', 'hungover', 'Nobody crash for a bit. I need a minute.', { mood: 'knackered' }),
    L('colour-47', 'colour', 'calm', "See that light coming through? Gorgeous. Don't tell the pub I said gorgeous.", {
      mood: 'nerd',
    }),
    // ---------------------------------------------------------------- transitions between subjects
    L('cutin-1', 'cutin', 'hype', 'Oh, hang on!'),
    L('cutin-2', 'cutin', 'hype', 'Hold that thought!'),
    L('cutin-3', 'cutin', 'hype', 'Sorry, sorry, look at this!'),
    L('cutin-4', 'cutin', 'hype', 'Wait, wait, wait!'),
    L('cutin-5', 'cutin', 'hype', 'Never mind all that!'),
    L('cutin-6', 'cutin', 'hype', 'Oh, forget that!'),
    L('cutin-7', 'cutin', 'hype', 'Hang about!'),
    L('cutin-8', 'cutin', 'hype', 'Whoa, whoa, look out!'),
    L('cutin-9', 'cutin', 'hungover', 'Oh. Hang on.', { mood: 'knackered' }),
    L('cutin-10', 'cutin', 'calm', 'Sorry, the scenery can wait.', { mood: 'nerd' }),
    L('torace-1', 'torace', 'calm', 'Back to the racing.'),
    L('torace-2', 'torace', 'calm', 'Meanwhile, out on the track.'),
    L('torace-3', 'torace', 'calm', 'Right, eyes on the race.'),
    L('torace-4', 'torace', 'calm', 'And down on the track.'),
    L('torace-5', 'torace', 'calm', 'Speaking of chaos.'),
    L('torace-6', 'torace', 'calm', 'Anyway, the race.'),
    L('torace-7', 'torace', 'hungover', 'Right. Racing. Yes.', { mood: 'knackered' }),
    L('torace-8', 'torace', 'calm', "Oh, and there's a race on, too.", { mood: 'nerd' }),
    L('resume-1', 'resume', 'calm', 'Anyway.'),
    L('resume-2', 'resume', 'calm', 'Right. Where was I.'),
    L('resume-4', 'resume', 'calm', 'Moving on.'),
    L('resume-5', 'resume', 'calm', 'Where was I? Oh, yeah.'),
    L('resume-6', 'resume', 'calm', 'Right then.'),
    L('resume-7', 'resume', 'calm', 'Now then.'),
    L('resume-8', 'resume', 'calm', 'Settle down, everyone. Me included.'),
    L('resume-9', 'resume', 'hungover', 'Yeah. Anyway.', { mood: 'knackered' }),
    L('resume-10', 'resume', 'calm', 'Now, more importantly.', { mood: 'nerd' }),
    // ---------------------------------------------------------------- knackered days: a whole race in his hungover voice
    L('go-tired-1', 'go', 'hungover', 'Lights out. Off they go. Loudly.', { mood: 'knackered' }),
    L('go-tired-2', 'go', 'hungover', "And they're away. Somebody had to say it.", { mood: 'knackered' }),
    L('go-tired-3', 'go', 'hungover', "Go. That's it. That's the call.", { mood: 'knackered' }),
    L('lead-tired-1', 'lead', 'hungover', 'New leader. Good for them. Keep it down.', { mood: 'knackered' }),
    L('lead-tired-2', 'lead', 'hungover', "Someone's passed someone. That's a new leader, that is.", {
      mood: 'knackered',
    }),
    L('lead-tired-3', 'lead', 'hungover', 'Ooh. Big move. Too big. My head moved with it.', { mood: 'knackered' }),
    L('lead-tired-4', 'lead', 'hungover', "New leader. Don't make me say it twice.", { mood: 'knackered' }),
    L('lead-tired-5', 'lead', 'hungover', 'Into the lead. Lovely. Very fast. Too fast for this time of day.', {
      mood: 'knackered',
    }),
    L('lastlap-tired-1', 'lastlap', 'hungover', 'Last lap. Nearly there. Nearly bed.', { mood: 'knackered' }),
    L('lastlap-tired-2', 'lastlap', 'hungover', "Final lap. Hang in there. I'm talking to myself.", {
      mood: 'knackered',
    }),
    L('lastlap-tired-3', 'lastlap', 'hungover', 'One more lap. I can do one more lap. Probably.', {
      mood: 'knackered',
    }),
    L('win-tired-1', 'win', 'hungover', "That's the flag. Winner. Well done. Lovely. Bed.", { mood: 'knackered' }),
    L('win-tired-2', 'win', 'hungover', "And they've won it. I'm clapping. In my head. Quietly.", {
      mood: 'knackered',
    }),
    L('win-tired-3', 'win', 'hungover', 'Winner! Sorry. Too loud. Winner.', { mood: 'knackered' }),
    L('win-tired-4', 'win', 'hungover', 'Race over. Somebody won. Good on them. Honestly.', { mood: 'knackered' }),
    L('win-tired-5', 'win', 'hungover', "That's a win. I'd get up and cheer, but no.", { mood: 'knackered' }),
    L('win-tired-champ-1', 'win', 'hungover', 'Same winner as last time. Course. Wake me when somebody else wins.', {
      champ: true,
      mood: 'knackered',
    }),
    L('hit-tired-1', 'hit', 'hungover', 'Ooh. Felt that one from here.', { mood: 'knackered' }),
    L('hit-tired-2', 'hit', 'hungover', 'Bang. Right in the head. Like my morning.', { mood: 'knackered' }),
    L('hit-tired-3', 'hit', 'hungover', 'Hit. Ouch. Not so loud next time.', { mood: 'knackered' }),
    L('hit-tired-4', 'hit', 'hungover', "Someone threw something. Someone's sore. Story of my night.", {
      mood: 'knackered',
    }),
    L('hit-tired-5', 'hit', 'hungover', "That's a hit. I'll give it a four. Everything's a four today.", {
      mood: 'knackered',
    }),
    L('wall-tired-1', 'wall', 'hungover', 'Into the wall. Gently, at least.', { mood: 'knackered' }),
    L('wall-tired-2', 'wall', 'hungover', 'Wall. Yep. Been there. Last night, actually.', { mood: 'knackered' }),
    L('wall-tired-3', 'wall', 'hungover', 'Found the wall. Walls are always right where you left them.', {
      mood: 'knackered',
    }),
    L('wall-tired-4', 'wall', 'hungover', "Wall. Don't make me look.", { mood: 'knackered' }),
    L('fall-tired-1', 'fall', 'hungover', "Off the edge. Fair enough. I'd lie down too.", { mood: 'knackered' }),
    L('fall-tired-2', 'fall', 'hungover', "Gone over the side. Peaceful down there, I'd say.", { mood: 'knackered' }),
    L('fall-tired-3', 'fall', 'hungover', 'Fallen off. Back in a sec, probably.', { mood: 'knackered' }),
    L('squash-tired-1', 'squash', 'hungover', 'Squashed. Flat. Same as me.', { track: SNO, mood: 'knackered' }),
    L('squash-tired-2', 'squash', 'hungover', "The Yeti's stood on someone. Quietly, I hope.", {
      track: SNO,
      mood: 'knackered',
    }),
    L('photo-tired-1', 'photo', 'hungover', "Oh no. It's close. Don't make me look at a photo.", { mood: 'knackered' }),
    L('photo-tired-2', 'photo', 'hungover', "That's a photo finish. Exciting. Too exciting.", { mood: 'knackered' }),
    L('photo-tired-3', 'photo', 'hungover', 'Close. Really close. My heart. My head. Both.', { mood: 'knackered' }),
    L('comeback-tired-1', 'comeback', 'hungover', 'From the back to the front. Good effort. Exhausting to watch.', {
      mood: 'knackered',
    }),
    L('comeback-tired-2', 'comeback', 'hungover', "Came from last place. I couldn't come from bed.", {
      mood: 'knackered',
    }),
    L('wincome-tired-1', 'wincome', 'hungover', "Last to first. That's lovely. I'd cry, but I'm dehydrated.", {
      mood: 'knackered',
    }),
    L('wincome-tired-2', 'wincome', 'hungover', "From the very back, and they've won it. Good on them. Really.", {
      mood: 'knackered',
    }),
    L('signon-tired-1', 'signon', 'hungover', "Reg here. Shh. Let's just get through this.", { mood: 'knackered' }),
    L('signon-tired-2', 'signon', 'hungover', "G'day. Quietly. Reg Ledger. Big night. Don't ask.", {
      mood: 'knackered',
    }),
    L('signoff-tired-1', 'signoff', 'hungover', "That's the race. I'm going to go lie down in the car park.", {
      mood: 'knackered',
    }),
    L('signoff-tired-3', 'signoff', 'hungover', 'Done. Good race. I think. Bye.', { mood: 'knackered' }),
    L('last-tired-1', 'last', 'hungover', "Someone's at the back, taking it easy. I respect that.", {
      mood: 'knackered',
    }),
    L('last-tired-2', 'last', 'hungover', "Our mate at the back's going about my speed today.", { mood: 'knackered' }),
    L('last-tired-3', 'last', 'hungover', 'Last place. No rush. No rush at all.', { mood: 'knackered' }),
    L('last-tired-4', 'last', 'hungover', 'Back of the field. Nice and quiet back there. Can I join you?', {
      mood: 'knackered',
    }),
    L('rivals-tired-1', 'rivals', 'hungover', 'These two keep swapping places. Pick one. Please.', {
      mood: 'knackered',
    }),
    L('rivals-tired-2', 'rivals', 'hungover', 'Back and forth, back and forth. Like my stomach.', {
      mood: 'knackered',
    }),
    L('shame-tired-3', 'shame', 'hungover', "Three walls. Wall of Shame. I'd get the hammer, but I can't lift it.", {
      walls: 3,
      mood: 'knackered',
    }),
    L('shame-tired-5', 'shame', 'hungover', "Five walls. He's on the Wall of Shame. I'm on the floor of shame.", {
      walls: 5,
      mood: 'knackered',
    }),
    L('pump-tired-1', 'pump', 'hungover', "Pump's on. Everyone's faster. Great. More noise.", { mood: 'knackered' }),
    L('wake-tired-1', 'wake', 'hungover', "The Yeti's up. Grumpy. Woke up too early. I get it, mate.", {
      track: SNO,
      mood: 'knackered',
    }),
    L('storm-tired-1', 'storm', 'hungover', 'Snow everywhere. Lovely. Last lap. Nearly home.', {
      track: SNO,
      mood: 'knackered',
    }),
    L('rookie-tired-hi', 'rookie', 'hungover', 'First race for someone today. Welcome, mate. Be gentle with me.', {
      moment: 'signon',
      mood: 'knackered',
    }),
    L('rookie-tired-wall', 'rookie', 'hungover', "First race and a wall. Don't worry about it. Walls are everywhere.", {
      moment: 'wall',
      mood: 'knackered',
    }),
    L('rookie-tired-fall', 'rookie', 'hungover', 'Off the edge on your first go. All good. Back on you get.', {
      moment: 'fall',
      mood: 'knackered',
    }),
    L(
      'rookie-tired-hit',
      'rookie',
      'hungover',
      "Copped one on your first race. Shake it off, mate. You're doing fine.",
      { moment: 'hit', mood: 'knackered' },
    ),
    L('rookie-tired-squash', 'rookie', 'hungover', 'Squashed by the Yeti on your first go. Rite of passage, that.', {
      moment: 'squash',
      track: SNO,
      mood: 'knackered',
    }),
    L(
      'rookie-tired-last',
      'rookie',
      'hungover',
      "Our first-timer's at the back, still going. Good on you. Proud of you.",
      { moment: 'last', mood: 'knackered' },
    ),
    L('champ-tired-1', 'champ', 'hungover', "Our repeat winner's back. Course they are. Somebody beat them. Quietly.", {
      mood: 'knackered',
    }),
    L('champ-tired-2', 'champ', 'hungover', "Same bloke winning again. I'd complain, but that's effort.", {
      mood: 'knackered',
    }),
    L('dusty-tired-hi', 'dusty', 'hungover', "Dusty Merkin's racing. My mate. My mate who kept me out last night.", {
      moment: 'signon',
      mood: 'knackered',
    }),
    L('dusty-tired-lead', 'dusty', 'hungover', "Dusty's in front. Go on, Dusty. Quietly, Dusty.", {
      moment: 'lead',
      mood: 'knackered',
    }),
    L('dusty-tired-win', 'dusty', 'hungover', "Dusty's won it. Good on you, mate. Your shout. Not today, though.", {
      moment: 'win',
      mood: 'knackered',
    }),
    L(
      'explorer-tired-hi',
      'explorer',
      'hungover',
      'Snorkel Explorer on the grid. Hello. The fish says hello too. Quietly.',
      { moment: 'signon', mood: 'knackered' },
    ),
    L('explorer-tired-lead', 'explorer', 'hungover', "Snorkel's in front. Good. Good for you. Lovely.", {
      moment: 'lead',
      mood: 'knackered',
    }),
    L(
      'explorer-tired-win',
      'explorer',
      'hungover',
      "Snorkel's won it. Well done, mate. Genuinely. I'd cheer, but my head.",
      { moment: 'win', mood: 'knackered' },
    ),
    L(
      'sponsor-tired-sno',
      'sponsor',
      'hungover',
      'Thanks to Lofi the Yeti for this one. Big fella. Quiet fella. My kind of sponsor.',
      { track: SNO, mood: 'knackered' },
    ),
    L(
      'sponsor-tired-coral',
      'sponsor',
      'hungover',
      "Coral City's brought to you by the Snorkel crew. Cheers, fellas. Keep it down.",
      { track: CORAL, mood: 'knackered' },
    ),
    L(
      'sponsor-tired-fifty',
      'sponsor',
      'hungover',
      'Thanks to the Pumplians for this one. Lovely green blokes. Dim the lights, would you?',
      { track: FIFTY, mood: 'knackered' },
    ),
    L(
      'sponsor-tired-down',
      'sponsor',
      'hungover',
      "Downpour Drift's brought to you by TapDrop. Hi, boss. I'm fine. I'm totally fine.",
      { track: DOWN, mood: 'knackered' },
    ),
    L(
      'story-tired-1',
      'story',
      'hungover',
      'Back in my racing days I never raced hungover. Except the last one. Waved. Wall. You know the rest.',
      { mood: 'knackered' },
    ),
    L('rant-tired-1', 'rant', 'hungover', "Who brakes? Don't answer that. Too loud.", { mood: 'knackered' }),
    L(
      'rant-tired-2',
      'rant',
      'hungover',
      'Price of a pie at the servo this morning. I nearly cried. Then I bought two.',
      { mood: 'knackered' },
    ),
    L('cutin-tired-1', 'cutin', 'hungover', "Hang on. Something's happening.", { mood: 'knackered' }),
    L('torace-tired-1', 'torace', 'hungover', 'The race. Yes. That.', { mood: 'knackered' }),
    L('resume-tired-1', 'resume', 'hungover', "Where was I. Doesn't matter.", { mood: 'knackered' }),
    // for exciting moments). A lead change that is only a shuffle gets one of these in his everyday voice.
    L('lead-easy-1', 'lead', 'calm', 'New leader. Tidy little move, that.'),
    L('lead-easy-2', 'lead', 'calm', "And there's a change at the front. Nicely done."),
    L('lead-easy-3', 'lead', 'calm', "He's through into the lead. No fuss, no drama."),
    L('lead-easy-4', 'lead', 'calm', "Change of leader. Didn't even spill my beer."),
    L('lead-easy-5', 'lead', 'calm', "Quiet little move, and he's in front."),
    L('lead-easy-6', 'lead', 'calm', 'Slipped through into the lead. Sneaky. I like it.'),
    L('lead-easy-7', 'lead', 'calm', "And they've swapped again at the front. Make your minds up."),
    L('lead-easy-8', 'lead', 'calm', "New leader. We'll see how long that lasts."),
    L('lead-easy-9', 'lead', 'calm', 'And the lady moves into the lead. Beautifully done.', { gent: true }),
    L('lead-easy-11', 'lead', 'calm', "New leader. It's the one with the name. You know the one.", { name: 'hard' }),
    L('lead-nerd-1', 'lead', 'calm', 'New leader. Took the best corner on the track to do it, too. Lovely corner.', {
      mood: 'nerd',
    }),
    L('lead-nerd-2', 'lead', 'calm', 'Change at the front. Did you see the kerbs there? Gorgeous kerbs.', {
      mood: 'nerd',
    }),
    L('lead-nerd-3', 'lead', 'calm', "Someone's taken the lead. Right in front of my favourite bit of scenery.", {
      mood: 'nerd',
    }),
    L('go-nerd-1', 'go', 'calm', "And they're away. Now, while they sort themselves out, look at this place.", {
      mood: 'nerd',
    }),
    L('lastlap-nerd-1', 'lastlap', 'calm', 'Last lap. Shame. I was enjoying the view.', { mood: 'nerd' }),
    L('lastlap-nerd-2', 'lastlap', 'calm', 'Final lap. One more look at everything, then.', { mood: 'nerd' }),
    L('cutin-easy-1', 'cutin', 'calm', 'Hang on a tick.'),
    L('cutin-easy-2', 'cutin', 'calm', 'Oh, hello.'),
    L('cutin-easy-3', 'cutin', 'calm', 'Sorry, one second.'),
    L('cutin-easy-4', 'cutin', 'calm', 'Ooh, hold on.'),
    // ---------------------------------------------------------------- knackered days, more
    L('tag-tired-1', 'tag', 'hungover', "There's letters on his kart. I'm not reading today.", {
      tag: '?',
      mood: 'knackered',
    }),
    L('tag-tired-2', 'tag', 'hungover', "Tag on the nameplate. Could mean anything. Sorry. Best I've got.", {
      tag: '?',
      mood: 'knackered',
    }),
    L('colour-tired-1', 'colour', 'hungover', 'Is it over? No? Righto.', { mood: 'knackered' }),
    L('colour-tired-2', 'colour', 'hungover', 'Somebody bring me a pie. And a bucket. Pie first.', {
      mood: 'knackered',
    }),
    L('colour-tired-3', 'colour', 'hungover', "I'm watching. My eyes are shut, but I'm watching.", {
      mood: 'knackered',
    }),
    L('colour-tired-4', 'colour', 'hungover', 'Never again. I say that every time. Never again.', {
      mood: 'knackered',
    }),
    L('colour-tired-5', 'colour', 'hungover', "Everyone's driving very well. I assume.", { mood: 'knackered' }),
    L('story-tired-2', 'story', 'hungover', 'I miss racing. Not today. Today I miss my bed.', { mood: 'knackered' }),
    L('rant-tired-3', 'rant', 'hungover', 'Whoever invented the morning. I want a word.', { mood: 'knackered' }),
    L('resume-tired-2', 'resume', 'hungover', 'Anyway. Quietly.', { mood: 'knackered' }),
    L('torace-tired-2', 'torace', 'hungover', 'Back to it. Sadly.', { mood: 'knackered' }),
    // ---------------------------------------------------------------- the end
    L('signoff-1', 'signoff', 'calm', "That's the race. I'm off back to the pub. Don't follow me."),
    L('signoff-2', 'signoff', 'calm', 'Reg Ledger, signing off. The fish is holding my stool.', { track: CORAL }),
    L('signoff-3', 'signoff', 'calm', "That's your lot. Is it last drinks yet? It's last drinks."),
    L('signoff-4', 'signoff', 'hungover', "And that's that. I'm going back to bed.", { mood: 'knackered' }),
    L('signoff-5', 'signoff', 'calm', "That's the race. Next time, look at the scenery. It's gorgeous.", {
      mood: 'nerd',
    }),
    // ---------------------------------------------------------------- plain calls: true, short, no joke
    L('plain-1', 'plain', 'calm', 'Right. On we go.'),
    L('plain-2', 'plain', 'calm', 'Round they come again.'),
    L('plain-3', 'plain', 'calm', 'On they go.'),
    L('plain-4', 'plain', 'calm', 'Here they come.'),
    L('plain-5', 'plain', 'calm', "Nobody's stuffed it for a bit."),
    L('plain-6', 'plain', 'calm', 'Good pace out there.'),
    L('plain-7', 'plain', 'calm', 'Settling down a bit now.'),
    L('plain-8', 'plain', 'calm', 'Plenty of racing left.'),
    L('plain-9', 'plain', 'calm', 'Tidy enough, all of that.'),
    L('plain-10', 'plain', 'calm', "I've lost count of the laps. Carry on."),
    L('plain-11', 'plain', 'calm', 'Still out front.', { when: 'steady' }),
    L('plain-12', 'plain', 'calm', 'No change at the pointy end.', { when: 'steady' }),
    L('plain-13', 'plain', 'calm', 'Holding it. Holding it nicely.', { when: 'steady' }),
    L('plain-14', 'plain', 'calm', 'Same leader. Steady as.', { when: 'steady' }),
    L('plain-15', 'plain', 'calm', 'Leader looks comfortable.', { when: 'steady' }),
    L('plain-16', 'plain', 'calm', 'Still out front. I think. Yes. Still out front.', { when: 'steady' }),
    L('plain-17', 'plain', 'calm', 'Nothing in it at the front.', { when: 'close' }),
    L('plain-18', 'plain', 'calm', 'Nose to tail up the front.', { when: 'close' }),
    L('plain-19', 'plain', 'calm', 'Right on the bumper.', { when: 'close' }),
    L('plain-20', 'plain', 'calm', "That's close. That's very close.", { when: 'close' }),
    L('plain-21', 'plain', 'calm', "Second's all over the leader here.", { when: 'close' }),
    L('plain-22', 'plain', 'calm', 'Strung out now.', { when: 'spread' }),
    L('plain-23', 'plain', 'calm', 'Big gaps out there.', { when: 'spread' }),
    L('plain-24', 'plain', 'calm', 'Bit of daylight between them now.', { when: 'spread' }),
    L('plain-25', 'plain', 'calm', "Field's stretched right out.", { when: 'spread' }),
    L('plain-26', 'plain', 'calm', 'Early days.', { phase: 'early' }),
    L('plain-27', 'plain', 'calm', 'Long way to go yet.', { phase: 'early' }),
    L('plain-28', 'plain', 'calm', 'Not long now.', { phase: 'late' }),
    L('plain-29', 'plain', 'calm', 'Nearly home.', { phase: 'late' }),
    L('plain-30', 'plain', 'calm', 'Last few corners.', { phase: 'late' }),
    L('plain-k1', 'plain', 'hungover', 'Yep. Still going.', { mood: 'knackered' }),
    L('plain-k2', 'plain', 'hungover', 'Round they go.', { mood: 'knackered' }),
    L('plain-k3', 'plain', 'hungover', 'Karts. Going round.', { mood: 'knackered' }),
    L('plain-k4', 'plain', 'hungover', 'Nothing to report. Good.', { mood: 'knackered' }),
    L('plain-k5', 'plain', 'hungover', 'Still a race on.', { mood: 'knackered' }),
    L('plain-k6', 'plain', 'hungover', 'Mm. Racing.', { mood: 'knackered' }),
    L('plain-k7', 'plain', 'hungover', 'Same bloke leading. Fine.', { mood: 'knackered', when: 'steady' }),
    L('plain-k8', 'plain', 'hungover', 'No change. Lovely. Quiet.', { mood: 'knackered', when: 'steady' }),
    L('plain-k9', 'plain', 'hungover', 'Close up the front. Apparently.', { mood: 'knackered', when: 'close' }),
    L('plain-k10', 'plain', 'hungover', "They're close. Don't make me look.", { mood: 'knackered', when: 'close' }),
    L('plain-k11', 'plain', 'hungover', 'Spread out now. Quieter that way.', { mood: 'knackered', when: 'spread' }),
    L('plain-k12', 'plain', 'hungover', 'Early yet. Sadly.', { mood: 'knackered', phase: 'early' }),
    L('plain-k13', 'plain', 'hungover', 'Nearly done. Thank god.', { mood: 'knackered', phase: 'late' }),
    // ---------------------------------------------------------------- little reactions
    L('react-1', 'react', 'calm', 'Oof.'),
    L('react-2', 'react', 'calm', "Ooh, that'll sting."),
    L('react-3', 'react', 'calm', 'Ha! Whoops.'),
    L('react-4', 'react', 'calm', 'Ouch.'),
    L('react-5', 'react', 'calm', 'Steady.'),
    L('react-6', 'react', 'calm', 'Careful.'),
    L('react-7', 'react', 'calm', 'Easy, tiger.'),
    L('react-8', 'react', 'calm', "That'll leave a mark."),
    L('react-9', 'react', 'calm', 'Yeah, nah.'),
    L('react-10', 'react', 'calm', 'Oh, mate.'),
    L('react-11', 'react', 'calm', 'Unlucky.'),
    L('react-12', 'react', 'calm', 'Tidy that up.'),
    L('react-13', 'react', 'calm', 'Saw that.'),
    L('react-14', 'react', 'calm', 'Whoa, whoa.'),
    L('react-k1', 'react', 'hungover', 'Ugh.', { mood: 'knackered' }),
    L('react-k2', 'react', 'hungover', 'Ow. Loud.', { mood: 'knackered' }),
    L('react-k3', 'react', 'hungover', 'Yep. Saw it.', { mood: 'knackered' }),
    L('react-k4', 'react', 'hungover', 'Mm. Unlucky.', { mood: 'knackered' }),
    L('react-k5', 'react', 'hungover', 'Oof. Quietly, please.', { mood: 'knackered' }),
    L('react-k6', 'react', 'hungover', 'Right. That happened.', { mood: 'knackered' }),
    // ---------------------------------------------------------------- afterthoughts
    L('after-1', 'after', 'calm', 'I stand by that.'),
    L('after-3', 'after', 'calm', 'Nobody laughed. Fair enough.'),
    L('after-4', 'after', 'calm', 'Anyway. Racing.'),
    L('after-5', 'after', 'calm', "Where's my beer gone?"),
    L('after-6', 'after', 'calm', 'That sounded better in my head.'),
    L('after-7', 'after', 'calm', "I'll be here all week. Unfortunately."),
    L('after-8', 'after', 'calm', 'Write that one down.'),
    L('after-9', 'after', 'calm', 'No? Nothing? Tough booth.'),
    L('after-10', 'after', 'calm', 'Moving on.'),
    L('after-11', 'after', 'calm', 'True story, that.'),
    L('after-12', 'after', 'calm', 'Sorry. Where were we?'),
    L('after-k1', 'after', 'hungover', 'Forget I spoke.', { mood: 'knackered' }),
    L('after-k2', 'after', 'hungover', 'That took a lot out of me.', { mood: 'knackered' }),
    L('after-k3', 'after', 'hungover', 'Anyway. Ow.', { mood: 'knackered' }),
    L('after-k4', 'after', 'hungover', 'I need a lie down.', { mood: 'knackered' }),
    L('after-k5', 'after', 'hungover', 'Moving on. Slowly.', { mood: 'knackered' }),
    L('after-k6', 'after', 'hungover', "Don't make me say it twice.", { mood: 'knackered' }),
    // ---------------------------------------------------------------- the same racer, the same thing, twice
    L('again-1', 'again', 'calm', 'Same again.'),
    L('again-2', 'again', 'calm', 'Twice now.'),
    L('again-3', 'again', 'calm', "That's two of those."),
    L('again-4', 'again', 'calm', 'Back for seconds.'),
    L('again-5', 'again', 'calm', 'Again? Again.'),
    L('again-6', 'again', 'calm', 'Did that not hurt enough the first time?'),
    L('again-7', 'again', 'calm', 'Encore. Nobody asked for one.'),
    L('again-8', 'again', 'calm', "Mate. We've been through this."),
    L('again-9', 'again', 'calm', 'Same racer, same mistake. I admire the consistency.'),
    L('again-11', 'again', 'calm', "Twice now, m'lady. I blame the track.", { gent: true }),
    L('again-k1', 'again', 'hungover', 'Again. Yep.', { mood: 'knackered' }),
    L('again-k2', 'again', 'hungover', 'Same thing. Twice.', { mood: 'knackered' }),
    L('again-k3', 'again', 'hungover', 'Seen it. Seen it before.', { mood: 'knackered' }),
    L('again-k4', 'again', 'hungover', 'Him again. Fine.', { mood: 'knackered' }),
    L('again-k5', 'again', 'hungover', 'Another one. Lovely.', { mood: 'knackered' }),
    // ---------------------------------------------------------------- self-corrections (he gets it wrong like anyone)
    L('lead-oops-1', 'lead', 'calm', 'New leader. No. Hang on. Yes. New leader.'),
    L('lead-oops-2', 'lead', 'calm', 'Change at the front. Sorry, I was looking at my beer. Change at the front.'),
    L('lastlap-oops-1', 'lastlap', 'calm', 'Two to go. No, one. One to go. Last lap.'),
    L('colour-oops-1', 'colour', 'calm', "What was I saying? No, it's gone. It'll come back. It won't."),
    L('colour-oops-2', 'colour', 'calm', 'Sorry, I missed that. I was reading the label on this beer.'),
    // ---------------------------------------------------------------- the karts by name (before a line about one)
    ...(
      [
        ['shell', 'Pearl Cruiser'],
        ['steam', 'Brass Baron'],
        ['ufo', 'Saucer Sprint'],
        ['paper', 'Cardboardillac'],
        ['shopping', 'Shop Rod'],
        ['cloud', 'Storm Chaser'],
        ['iceshark', 'Ice Shark'],
        ['timemachine', 'Time Machine'],
        ['suicart', 'SuiCart'],
      ] as const
    ).flatMap(([kart, name]) => [
      L(`kart-${kart}`, 'kart', 'calm', `The ${name}.`, { kart }),
      L(`kart-${kart}-h`, 'kart', 'hype', `The ${name}!`, { kart }),
      L(`kart-${kart}-k`, 'kart', 'hungover', `The ${name}.`, { kart, mood: 'knackered' }),
    ]),
    // ---------------------------------------------------------------- a name he won't attempt, spelled out
    L('spellopen-1', 'spellopen', 'calm', "I'm not even trying this one. I'll spell it."),
    L('spellopen-2', 'spellopen', 'calm', "Right, I can't say it, so here's the letters."),
    L('spellopen-3', 'spellopen', 'calm', "Stuff it. I'll just read it out."),
    L('spellopen-4', 'spellopen', 'calm', 'One of you has done this on purpose. Here it is.'),
    ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((ch) =>
      L(`sp-${ch.toLowerCase()}`, 'spell', 'calm', `${ch}.`, { tag: ch }),
    ),
    ...['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'].map((w, i) =>
      L(`sp-${w.toLowerCase()}`, 'spell', 'calm', `${w}.`, { tag: String(i) }),
    ),
    L('spellend-1', 'spellend', 'calm', 'Good luck to them.'),
    L('spellend-2', 'spellend', 'calm', 'Whatever that spells.'),
    L('spellend-3', 'spellend', 'calm', 'Your guess is as good as mine.'),
    L('spellend-4', 'spellend', 'calm', "That's a name, apparently."),
  ],
);

LINES_ALL.push(...LIVE_LINES, ...SESSION_LINES, ...RACE_LINES, ...CUP_LINES);
export const LINE_BY_ID: ReadonlyMap<string, Line> = new Map(LINES.map((l) => [l.id, l]));
