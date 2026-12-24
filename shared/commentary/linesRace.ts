// who's closing in, who's getting away, where everyone stands, who came home where, and how the race went. Short lines said after a racer's
// name (or kart), so the call is always about someone: "Sarah. Up to second." "Carl. Leads the way. Jo. Right behind."
// The director (shared/commentary/director.ts) only picks a line once its clip has been voiced on the PC.
import type { Line, Category, Voice, Mood } from './lines.ts';

const L = (id: string, cat: Category, voice: Voice, say: string, o: Partial<Line> = {}): Line => ({
  id,
  cat,
  voice,
  say,
  ...o,
});
const both = (id: string, cat: Category, say: string, o: Partial<Line> = {}, tired = say): Line[] => [
  L(id, cat, 'calm', say, o),
  L(id + '-k', cat, 'hungover', tired, { ...o, mood: 'knackered' as Mood }),
];
const pre = { pre: true } as const;

export const RACE_LINES: readonly Line[] = [
  // Once the start has shaken out: whoever got away in front (said after their name).
  ...both('startlead-1', 'startlead', 'Gets the best start.', pre, 'Good start. Good for them.'),
  ...both('startlead-2', 'startlead', 'Away cleanest of the lot.', pre, 'Away first. Fine.'),
  ...both('startlead-3', 'startlead', 'Leads them away.', pre, 'In front early. Lovely.'),
  ...both('startlead-4', 'startlead', 'Takes the early lead.', pre, "Early lead. Don't get used to it."),
  // A human moves up into second or third (`fact` the place) and holds it.
  ...both('climb-2a', 'climb', 'Up to second.', { ...pre, fact: '2' }, 'Second now.'),
  ...both('climb-2b', 'climb', 'Into second place. Nicely done.', { ...pre, fact: '2' }, 'Second. Fine. Good.'),
  ...both(
    'climb-2c',
    'climb',
    'Second now, and looking for more.',
    { ...pre, fact: '2' },
    "Up to second. Don't rush on my account.",
  ),
  ...both('climb-3a', 'climb', 'Up to third.', { ...pre, fact: '3' }, 'Third now.'),
  ...both(
    'climb-3b',
    'climb',
    'Into the top three.',
    { ...pre, fact: '3' },
    "Top three. Look at that. I won't, but you can.",
  ),
  ...both(
    'climb-3c',
    'climb',
    "That's third place, and climbing.",
    { ...pre, fact: '3' },
    'Third. Still climbing. Exhausting.',
  ),
  // Second is catching the leader (said after second's name).
  ...both('chase-1', 'chase', 'Closing in on the leader.', pre, 'Catching up. Slowly. Like me.'),
  ...both('chase-2', 'chase', 'Reeling in the leader now.', pre, 'Closing in. Keen, this one.'),
  ...both('chase-3', 'chase', 'Eating into that gap.', pre, "Gap's coming down. Great. More shouting."),
  ...both('chase-4', 'chase', "The gap's coming down. Watch this.", pre),
  // The leader is getting away (said after the leader's name).
  ...both('away-1', 'away', 'Pulling away now.', pre, 'Getting away. Good for them.'),
  ...both('away-2', 'away', 'Starting to break clear.', pre, 'Breaking clear. Less to watch. Lovely.'),
  ...both('away-3', 'away', 'Opening up a gap at the front.', pre),
  ...both('away-4', 'away', 'Daylight behind now. Lovely driving.', pre, 'Nobody near them now. Peaceful.'),
  // Where they stand: the leader's name, a 'picture' line, second's name, a 'pictail' line (`fact` close or gap).
  ...both('pic-1', 'picture', 'Leads the way.', pre, 'In front.'),
  ...both('pic-2', 'picture', 'Out in front.', pre, 'Leading. Still.'),
  ...both('pic-3', 'picture', 'Still the one to catch.', pre),
  ...both('pictail-1', 'pictail', 'Right behind.', { ...pre, fact: 'close' }, 'Right there behind.'),
  ...both('pictail-2', 'pictail', 'Chasing hard.', { ...pre, fact: 'close' }),
  ...both('pictail-3', 'pictail', 'In second.', { ...pre, fact: 'gap' }, 'Second.'),
  ...both('pictail-4', 'pictail', 'Best of the rest.', { ...pre, fact: 'gap' }),
  // A callback, after a lead or a climb by someone whose knock he called earlier this race (`fact` wall or hit).
  ...both(
    'callback-w1',
    'callback',
    'Not bad for someone who was in the wall a minute ago.',
    { fact: 'wall' },
    'Was in the wall before. Now look.',
  ),
  ...both(
    'callback-w2',
    'callback',
    'From the wall to here. I like it.',
    { fact: 'wall' },
    'Wall, then this. Fair enough.',
  ),
  ...both('callback-w3', 'callback', 'Remember the wall earlier? Neither do they, apparently.', { fact: 'wall' }),
  ...both(
    'callback-h1',
    'callback',
    'Shook off that hit nicely, too.',
    { fact: 'hit' },
    "Got hit earlier. Doesn't seem to mind.",
  ),
  ...both(
    'callback-h2',
    'callback',
    'Took a hit earlier, and look now.',
    { fact: 'hit' },
    'Took one earlier. Bounced back. Good for them.',
  ),
  // Two racers in one breath: the first one's name, "And...", the second one's name, then the line about the pair
  // ("Sarah. And... Carl. These two can't leave each other alone.").
  ...both('pairand-1', 'pairand', 'And...', { trail: true }),
  // A human he hasn't mentioned in a while gets a word (said after their name; `fact` clean: no knocks yet).
  ...both(
    'checkin-c1',
    'checkin',
    "Hasn't put a wheel wrong yet.",
    { ...pre, fact: 'clean' },
    "Hasn't hit anything. Respect.",
  ),
  ...both(
    'checkin-c2',
    'checkin',
    'Keeping out of trouble, quietly.',
    { ...pre, fact: 'clean' },
    'Quiet one. I like quiet.',
  ),
  ...both('checkin-c3', 'checkin', 'Tidy race so far. Not a scratch.', { ...pre, fact: 'clean' }),
  ...both(
    'checkin-a1',
    'checkin',
    'Doing their own thing out there.',
    { ...pre, fact: 'any' },
    'Still out there. Good.',
  ),
  ...both(
    'checkin-a2',
    'checkin',
    "Haven't said much about this one. Still going strong.",
    { ...pre, fact: 'any' },
    'Forgot about this one. Sorry. Still going.',
  ),
  ...both(
    'checkin-a3',
    'checkin',
    'Plugging away, lap after lap.',
    { ...pre, fact: 'any' },
    'Still plugging away. Good for them.',
  ),
  // As the leader starts lap two of three (then where the front two stand).
  ...both('lapcall-1', 'lapcall', 'Lap two.', {}, 'Lap two. Somehow.'),
  ...both('lapcall-2', 'lapcall', 'Into lap two.', {}, 'Lap two. Already. Great.'),
  ...both('lapcall-3', 'lapcall', "That's one down, two to go.", {}, 'One down. Two to go. Two.'),
  // How the race went, before he signs off (`fact`: thriller, cruise, chaos, close).
  ...both(
    'verdict-t1',
    'verdict',
    "What a race that was. Couldn't keep the lead still.",
    { fact: 'thriller' },
    'That was a lot. Too much, honestly.',
  ),
  ...both(
    'verdict-t2',
    'verdict',
    'Lead changing hands all race. Loved every bit of it.',
    { fact: 'thriller' },
    'Lead going back and forth all race. My neck hurts.',
  ),
  ...both('verdict-c1', 'verdict', 'Never really in doubt, that one.', { fact: 'cruise' }, 'Easy one. Thank god.'),
  ...both(
    'verdict-c2',
    'verdict',
    'Got out front early and never looked back.',
    { fact: 'cruise' },
    'Out front early, stayed there. Nice and quiet.',
  ),
  ...both(
    'verdict-x1',
    'verdict',
    'Items everywhere. Carnage. Beautiful carnage.',
    { fact: 'chaos' },
    'Carnage. Loud carnage.',
  ),
  ...both(
    'verdict-x2',
    'verdict',
    'More bumps than a dirt road back home, that race.',
    { fact: 'chaos' },
    'Bumpy one. Like my head.',
  ),
  ...both(
    'verdict-n1',
    'verdict',
    'Settled by a whisker. What a finish.',
    { fact: 'close' },
    'Close finish. Too close. My heart.',
  ),
  ...both(
    'verdict-n2',
    'verdict',
    'Right down to the line, that one.',
    { fact: 'close' },
    'Down to the line. Of course it was.',
  ),
  // The last corners with nothing in it at the front: the build-up to the flag (excited; weary when knackered).
  L('finale-1', 'finale', 'hype', "It's going right to the line!"),
  L('finale-1-k', 'finale', 'hungover', 'Going to the line. Of course it is.', { mood: 'knackered' }),
  L('finale-2', 'finale', 'hype', 'Can they hold on? Can they hold on?'),
  L('finale-2-k', 'finale', 'hungover', 'Can they hold on. Please hold on. I want to go home.', { mood: 'knackered' }),
  L('finale-3', 'finale', 'hype', 'Here it comes! Nothing in it!'),
  L('finale-3-k', 'finale', 'hungover', 'Nothing in it. My poor heart.', { mood: 'knackered' }),
  L('finale-4', 'finale', 'hype', 'Down to the wire, this!'),
  L('finale-4-k', 'finale', 'hungover', 'Down to the wire. Course it is.', { mood: 'knackered' }),
  // Home after the winner (`fact` the place: 2, 3, or any later one).
  ...both('placed-2a', 'placed', 'Takes second.', { ...pre, fact: '2' }, 'Second. Good.'),
  ...both('placed-2b', 'placed', 'Second place. Well driven.', { ...pre, fact: '2' }),
  ...both('placed-3a', 'placed', 'Home in third.', { ...pre, fact: '3' }, 'Third. Lovely.'),
  ...both('placed-3b', 'placed', 'Third, and onto the podium.', { ...pre, fact: '3' }),
  ...both('placed-n1', 'placed', 'Brings it home.', { ...pre, fact: 'n' }, 'Home. Well done.'),
  ...both('placed-n2', 'placed', 'Over the line. Good effort.', { ...pre, fact: 'n' }, "Over the line. That'll do."),
];
