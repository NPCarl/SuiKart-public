// What he knows about each racer from the release ledger, the day and time where he is (outback Queensland), a storyline
// that runs through a four-week cycle, the booth's comings and goings, and what he notices players doing.
// Voiced ahead on the PC like every other line; merged into LINES by lines.ts.
import type { Line, Category, Voice, Mood } from './lines.ts';

const L = (id: string, cat: Category, voice: Voice, say: string, o: Partial<Line> = {}): Line => ({
  id,
  cat,
  voice,
  say,
  ...o,
});
/** The same words in his everyday voice and, for knackered days, his hungover voice (`<id>-k`). */
const both = (id: string, cat: Category, say: string, o: Partial<Line> = {}, tired = say): Line[] => [
  L(id, cat, 'calm', say, o),
  L(id + '-k', cat, 'hungover', tired, { ...o, mood: 'knackered' as Mood }),
];
const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const CARD = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export const LIVE_LINES: readonly Line[] = [
  // ================================================================ what he knows (the release ledger; said after the racer's name or kart)
  // Races today, 3 to 10.
  ...[3, 4, 5, 6, 7, 8, 9].flatMap((n) =>
    both(
      `known-today-${n}`,
      'known',
      `${cap(ORD[n])} race today.${n >= 6 ? ' Somebody get this one a sandwich.' : n >= 4 ? ' Keen.' : ''}`,
      { pre: true, fact: `today:${n}` },
      `${cap(ORD[n])} race today. Lord.`,
    ),
  ),
  ...both(
    'known-today-10',
    'known',
    "Double figures today. I'd be worried, but I'm in no position to judge.",
    { pre: true, fact: 'today:10' },
    'Ten races today. Go home. Please.',
  ),
  // Wins today, 2 to 5.
  ...both(
    'known-wins-2',
    'known',
    'Second win today. Getting a taste for it.',
    { pre: true, fact: 'wins:2' },
    'Second win today. Good for you. Quietly.',
  ),
  ...both(
    'known-wins-3',
    'known',
    'Third win today. Getting greedy, this one.',
    { pre: true, fact: 'wins:3' },
    'Three wins today. Leave some for the rest.',
  ),
  ...both(
    'known-wins-4',
    'known',
    'Four wins today. Leave some for everyone else, mate.',
    { pre: true, fact: 'wins:4' },
    'Four wins. Show-off.',
  ),
  ...both(
    'known-wins-5',
    'known',
    "Five wins today. I'm calling the stewards.",
    { pre: true, fact: 'wins:5' },
    "Five wins. I can't even count that high today.",
  ),
  // Won the last n in a row (the ledger, not the player's own record).
  ...[2, 3, 4, 5].flatMap((n) =>
    both(
      `known-streak-${n}`,
      'known',
      `Won the last ${CARD[n]}.${n >= 4 ? ' Someone stop this.' : ' Hot hand.'}`,
      { pre: true, fact: `streak:${n}` },
      `Won the last ${CARD[n]}. Fine.`,
    ),
  ),
  ...both(
    'known-streak-6',
    'known',
    'Won the last six or more. This is getting silly.',
    { pre: true, fact: 'streak:6' },
    'Won everything lately. Someone beat them. Quietly.',
  ),
  // The last race.
  ...both(
    'known-lastwin-1',
    'known',
    "Won last time out. Let's see if it sticks.",
    { pre: true, fact: 'lastwin' },
    'Won last time. Good. Moving on.',
  ),
  ...both('known-lastwin-2', 'known', 'Fresh off a win, this one. Bit of swagger about the kart.', {
    pre: true,
    fact: 'lastwin',
  }),
  ...both(
    'known-lastlast-1',
    'known',
    'Finished last, last time. Only one way to go. In theory.',
    { pre: true, fact: 'lastlast' },
    'Last, last time. Same as me, most days.',
  ),
  ...both('known-lastlast-2', 'known', "Dead last last time out. Today's a new day. Allegedly.", {
    pre: true,
    fact: 'lastlast',
  }),
  // This track.
  ...both(
    'known-herewins-1',
    'known',
    'Knows this track. Won here a few times now.',
    { pre: true, fact: 'herewins' },
    'Won here before. Knows the way round.',
  ),
  ...both('known-herewins-2', 'known', 'Owns this place, apparently. Should be paying rent.', {
    pre: true,
    fact: 'herewins',
  }),
  ...both(
    'known-herenever-1',
    'known',
    'Plenty of laps here, never a win here. Today, maybe.',
    { pre: true, fact: 'herenever' },
    "Never won here. Today won't be easy either.",
  ),
  ...both('known-herenever-2', 'known', 'This track has been cruel to this one. Never won here. Not yet.', {
    pre: true,
    fact: 'herenever',
  }),
  ...both(
    'known-firsthere-1',
    'known',
    "First time on this track online. Watch the walls. They're everywhere.",
    { pre: true, fact: 'firsthere' },
    'First time here. Good luck. Mind the walls.',
  ),
  // Back after a while.
  ...both(
    'known-back-days-1',
    'known',
    'Back after a few days off. Missed you. Mostly.',
    { pre: true, fact: 'back:days' },
    'Back again. Few days off. Lucky.',
  ),
  ...both(
    'known-back-week-1',
    'known',
    "Haven't seen this one in over a week. Welcome back.",
    { pre: true, fact: 'back:week' },
    "Haven't seen you in a week. Welcome back. Quietly.",
  ),
  ...both(
    'known-back-long-1',
    'known',
    "Long time no see. Thought you'd retired. I did once. Didn't stick.",
    { pre: true, fact: 'back:long' },
    "Long time no see. Don't make any sudden moves.",
  ),
  // A regular.
  ...both(
    'known-regular-1',
    'known',
    'One of the regulars, this one.',
    { pre: true, fact: 'regular' },
    'A regular. Like me at the pub.',
  ),
  ...both('known-regular-2', 'known', 'Practically lives here. Like me at the Liquidated Arms.', {
    pre: true,
    fact: 'regular',
  }),
  ...both('known-regular-3', 'known', 'Been here more than the furniture, this one.', { pre: true, fact: 'regular' }),

  // ================================================================ two racers who have met before: <name> + lead-in + <other name> + tail
  ...both('h2h-lost-1', 'h2h', 'Lost last time to', { trail: true, fact: 'lost' }, 'Lost last time to'),
  ...both('h2h-lost-2', 'h2h', 'Came off second best last time against', { trail: true, fact: 'lost' }),
  ...both('h2h-won-1', 'h2h', 'Got the better of', { trail: true, fact: 'won' }, 'Beat'),
  ...both('h2h-won-2', 'h2h', 'Had the wood over', { trail: true, fact: 'won' }),
  ...both('h2htail-lost-1', 'h2htail', 'Revenge is on.', { fact: 'lost' }, 'Revenge. If you can be bothered.'),
  ...both('h2htail-lost-2', 'h2htail', 'Bit of a score to settle, then.', { fact: 'lost' }),
  ...both('h2htail-lost-3', 'h2htail', "They won't have forgotten.", { fact: 'lost' }),
  ...both(
    'h2htail-won-1',
    'h2htail',
    'last time they met. Can it happen again?',
    { fact: 'won' },
    'last time. Again, maybe.',
  ),
  ...both('h2htail-won-2', 'h2htail', 'last time out. Watch the mirrors.', { fact: 'won' }),

  // ================================================================ his week: the day and time in outback Queensland
  ...both(
    'cal-early-1',
    'cal',
    "It's not even eight in the morning here. Who races at this hour? You lot, apparently.",
    { cal: 'early' },
    "It's early. It's so early. Why am I awake.",
  ),
  ...both('cal-early-2', 'cal', "Sun's barely up here. I've had a coffee and half a pie. Breakfast of champions.", {
    cal: 'early',
  }),
  ...both(
    'cal-late-1',
    'cal',
    "It's gone eleven here. I should be in bed. Or at the pub. Not here.",
    { cal: 'late' },
    "It's late. I'm tired. You're all still racing.",
  ),
  ...both('cal-late-2', 'cal', 'Middle of the night in Queensland. The roos are out. So am I, apparently.', {
    cal: 'late',
  }),
  ...both(
    'cal-fri-1',
    'cal',
    'Friday arvo. Knock-off time. And where am I? Here. With you lot.',
    { cal: 'fri' },
    "Friday. Pub's calling. I'm not answering. Yet.",
  ),
  ...both('cal-fri-2', 'cal', "Friday night. The Liquidated Arms has a meat raffle on and I'm missing it for this.", {
    cal: 'fri',
  }),
  ...both(
    'cal-sat-1',
    'cal',
    "Saturday. Footy's on at the pub and I'm stuck in a booth. The sacrifices I make.",
    { cal: 'sat' },
    "Saturday. Should be asleep. I'm not.",
  ),
  ...both('cal-sun-1', 'cal', 'Sunday. Day of rest. Not for me, obviously.', { cal: 'sun' }, 'Sunday. Rest. Ha.'),
  ...both(
    'cal-mon-1',
    'cal',
    "Monday. Nobody likes a Monday. Let's get through it together.",
    { cal: 'mon' },
    'Monday. Ugh. Monday.',
  ),
  ...both('cal-mon-2', 'cal', 'Start of the week. Fresh week, fresh walls.', { cal: 'mon' }),
  ...both(
    'cal-summer-1',
    'cal',
    "Forty degrees in the booth today. The beer's warm before it hits the glass.",
    { cal: 'summer' },
    "It's so hot. The beer's warm. Everything's warm.",
  ),
  ...both('cal-winter-1', 'cal', "Bit nippy here today. Fourteen degrees. That's winter in Queensland. Get a jumper.", {
    cal: 'winter',
  }),
  ...both(
    'cal-xmas-2',
    'cal',
    'Christmas in Queensland. Thirty-five degrees and a prawn on the barbie. Happy Christmas, you lot.',
    { cal: 'xmas' },
  ),
  ...both(
    'cal-nye-1',
    'cal',
    'Last day of the year. New year, same walls.',
    { cal: 'nye' },
    'New year. Same headache.',
  ),
  ...both(
    'cal-newyear-1',
    'cal',
    "Happy new year, legends. My resolution? Fewer beers. It's going terribly.",
    { cal: 'newyear' },
    "Happy new year. Don't ask about last night.",
  ),

  // ================================================================ the storyline: a four-week cycle, one beat a day (arc = day of the cycle)
  // Week one: the ute.
  ...both('arc-0', 'arc', "The ute's making a noise. A new noise. I'm choosing to ignore it.", { arc: 0 }),
  ...both('arc-1', 'arc', "The ute's noise is louder today. Still ignoring it. It's working so far.", { arc: 1 }),
  ...both('arc-2', 'arc', 'The ute died at the servo this morning. Just stopped. Like a lot of you on the last lap.', {
    arc: 2,
  }),
  ...both('arc-3', 'arc', "Ute's at the mechanic's. He made a sound when he saw it. Not a good sound.", { arc: 3 }),
  ...both('arc-4', 'arc', 'Mechanic rang. The number he said, I had to sit down. I was already sitting down.', {
    arc: 4,
  }),
  ...both(
    'arc-6',
    'arc',
    "Got the ute back. Runs like a dream. A dream where it makes a new noise. It's making a new noise.",
    { arc: 6 },
  ),
  // Week two: trivia night at the Liquidated Arms.
  ...both(
    'arc-7',
    'arc',
    "Trivia night at the Liquidated Arms on Thursday. The fish and I are entering. Team name's still in committee.",
    { arc: 7, track: 'coral-city-circuit' },
  ),
  ...both(
    'arc-8',
    'arc',
    "We've got a team name for trivia. Quiz in My Pants. The publican said no. We're appealing.",
    { arc: 8 },
  ),
  ...both(
    'arc-9',
    'arc',
    "Studying for trivia. Did you know a wombat's poo is square? That's going to win us the night.",
    { arc: 9 },
  ),
  ...both(
    'arc-10',
    'arc',
    "Trivia's tonight. If anyone asks about kart racing, I'm the expert. I've seen a lot of walls.",
    { arc: 10 },
  ),
  ...both(
    'arc-11',
    'arc',
    "We came fourth at trivia. Out of four. The fish got the wombat question. I'm so proud of him.",
    { arc: 11, track: 'coral-city-circuit' },
  ),
  ...both(
    'arc-12',
    'arc',
    'Still thinking about trivia. The capital of Australia is not Sydney. I know that now. Forever.',
    { arc: 12 },
  ),
  ...both(
    'arc-13',
    'arc',
    "The fish wants a rematch at trivia. I've told him we need to train. He's training. At the bar.",
    { arc: 13, track: 'coral-city-circuit' },
  ),
  // Week three: the mullet.
  ...both('arc-15', 'arc', "Walked past the barber today. Didn't go in. The mullet sensed it. It went quiet.", {
    arc: 15,
  }),
  ...both('arc-19', 'arc', "Washed the mullet. It's never been this full. The booth fan's struggling.", { arc: 19 }),
  // Week four: the comeback.
  ...both(
    'arc-21',
    'arc',
    "There's a charity kart race at the showgrounds next month. Somebody's put my name down. I didn't say no.",
    { arc: 21 },
  ),
  ...both(
    'arc-22',
    'arc',
    "Sat in a kart today for the first time in years. It still fits. Mostly. The door's not closing.",
    { arc: 22 },
  ),
  ...both(
    'arc-23',
    'arc',
    "Practice lap at the showgrounds. Didn't wave to anyone. Didn't hit a wall. Character growth.",
    { arc: 23 },
  ),
  ...both('arc-24', 'arc', "Second practice lap. Hit a hay bale. It's not a wall. It doesn't count.", { arc: 24 }),
  ...both(
    'arc-25',
    'arc',
    'Charity race is off. Rain. In Queensland. In this weather. Somebody up there knows my history.',
    { arc: 25 },
  ),
  ...both('arc-26', 'arc', 'Charity race is back on next year. That gives me a year to not wave at the crowd.', {
    arc: 26,
  }),
  ...both(
    'arc-27',
    'arc',
    "Gave the kart back. Kept the helmet. It's on the desk in front of me. For luck. Yours, not mine.",
    { arc: 27 },
  ),

  // ================================================================ the day after a hungover day
  L('sheepish-1', 'sheepish', 'calm', "About yesterday. I wasn't at my best. We don't need to talk about it."),
  L(
    'sheepish-2',
    'sheepish',
    'calm',
    'Feeling much better today, thanks for asking. Nobody asked. Feeling better anyway.',
  ),
  L('sheepish-3', 'sheepish', 'calm', 'Yesterday was a write-off. New day. Fresh liver.'),
  L(
    'sheepish-4',
    'sheepish',
    'calm',
    "If you were here yesterday, I apologise. If you weren't, you didn't miss much. Mostly sighing.",
  ),

  // ================================================================ the booth's comings and goings
  // Turning up late (a door, a chair).
  ...both('late-1', 'late', 'Sorry, sorry. Traffic. What have I missed?', {}, "Sorry. Overslept. Don't look at me."),
  ...both(
    'late-2',
    'late',
    "I'm here, I'm here. Bloody parking. Right, who's winning?",
    {},
    "I'm here. Barely. Who's winning? Don't shout it.",
  ),
  ...both(
    'late-3',
    'late',
    "Made it. The ute wouldn't start. Where are we? Doesn't matter. Let's go.",
    {},
    "Made it. Don't ask how.",
  ),
  // The dunny.
  ...both(
    'dunnyout-1',
    'dunnyout',
    'Back in a sec, legends. Nature calls.',
    {},
    "Back in a minute. Don't do anything.",
  ),
  ...both(
    'dunnyout-2',
    'dunnyout',
    'Hold that thought. Got to see a man about a dog.',
    {},
    'Excuse me. Just. Excuse me.',
  ),
  ...both('dunnyout-3', 'dunnyout', "That's the last beer talking. Back in a minute. Don't crash without me.", {}),
  ...both('dunnyback-1', 'dunnyback', 'Right. What did I miss?', {}, 'Back. Better. Slightly.'),
  ...both(
    'dunnyback-2',
    'dunnyback',
    "I'm back. Anyone crash? Someone always crashes.",
    {},
    "Back. Did anyone crash? Don't tell me.",
  ),
  ...both(
    'dunnyback-lead-1',
    'dunnyback',
    "Back. Hang on, that's a different leader. What did I miss?",
    { moment: 'lead' },
    'Back. Different leader. Of course.',
  ),
  ...both('dunnyback-lead-2', 'dunnyback', "Two minutes on the dunny and they've changed the leader on me. Typical.", {
    moment: 'lead',
  }),
  // The producer in his ear (before the sponsor's thank-you).
  ...both(
    'producer-1',
    'producer',
    "Yes, yes. I'm getting to it. The producer wants the sponsor bit.",
    {},
    'Yes. Fine. Sponsor. Stop yelling in my ear.',
  ),
  ...both(
    'producer-2',
    'producer',
    "Alright, alright, he's in my ear. Sponsor time.",
    {},
    "He's in my ear. Again. Fine.",
  ),
  ...both(
    'producer-3',
    'producer',
    'The producer says I have to read this. The producer can come up here and read it himself.',
    {},
  ),
  // Under his breath (played quietly): a close fight near the end.
  ...both('mutter-1', 'mutter', 'Go on. Go on.', { u: true }, 'Go on then.'),
  ...both('mutter-3', 'mutter', 'Hold it. Hold it.', { u: true }),
  ...both('mutter-4', 'mutter', 'Easy. Easy.', { u: true }),
  ...both('mutter-5', 'mutter', "Oh, that's close.", { u: true }),
  ...both('mutter-6', 'mutter', 'Come on, come on, come on.', { u: true }),
  // Worn out: some of the lobby have raced a lot today.
  ...both(
    'wear-1',
    'wear',
    "That's a lot of races for some of you today. My voice is going.",
    {},
    'My voice is gone. My head is gone. Carry on.',
  ),
  ...both(
    'wear-2',
    'wear',
    "I've called more races today than I've had beers. Nearly.",
    {},
    'So many races. So few beers.',
  ),
  ...both(
    'wear-3',
    'wear',
    "Same faces, race after race. I'm starting to think you lot live here. I'm starting to think I do.",
    {},
  ),

  // ================================================================ what he notices
  // Still on the grid after the start.
  ...both('parked-1', 'parked', 'Er. The race has started, mate.', {}, "Someone's still parked. Relatable."),
  ...both('parked-2', 'parked', 'Still on the grid. Has anyone told him?', {}, 'Still parked. Me too, mentally.'),
  ...both('parked-3', 'parked', "Everyone's gone, mate. They're not coming back for you.", {}),
  L('rookie-parked-1', 'rookie', 'calm', "Off you go, legend. Right pedal. You've got this.", { moment: 'parked' }),
  L('rookie-parked-k', 'rookie', 'hungover', 'Off you go, legend. In your own time.', {
    moment: 'parked',
    mood: 'knackered',
  }),
  // Driving the wrong way.
  ...both('wrongway-1', 'wrongway', 'Wrong way, mate! Wrong way!', {}, 'Wrong way. Yep. Done that. Last night.'),
  ...both(
    'wrongway-2',
    'wrongway',
    "He's going the wrong way. Bold strategy. Let's see how it plays out.",
    {},
    'Wrong way. Bold.',
  ),
  ...both('wrongway-3', 'wrongway', 'Other way, mate! The race is that way!', {}),
  L('rookie-wrongway-1', 'rookie', 'calm', "Other way, legend! Turn her round, you're fine.", { moment: 'wrongway' }),
  L('rookie-wrongway-k', 'rookie', 'hungover', 'Other way, legend. No rush. Turn around.', {
    moment: 'wrongway',
    mood: 'knackered',
  }),
  ...both('honk-1', 'honk', 'Yes, I heard you.', {}, 'Please. No honking. My head.'),
  ...both('honk-2', 'honk', "Honk all you like, mate, I'm not moving.", {}, "That's loud. Why is it so loud."),
  ...both('honk-3', 'honk', 'Was that at me? Rude.', {}, "Don't. Just don't."),
  ...both('honk-4', 'honk', 'Beep beep yourself.', {}),
  ...both('honk-5', 'honk', "Somebody's happy. Or angry. Hard to tell with a horn.", {}),
];
