// (a hello as people join, a remark if it drags on, the grid intro as it locks), the next-track vote after each race (the
// recap while people vote, the roulette when it's a tie, the pick), and the race number when the same lobby goes again.
// Voiced ahead on the PC like every other line; merged into LINES by lines.ts.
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
const CARD = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

export const SESSION_LINES: readonly Line[] = [
  // ---------------------------------------------------------------- the lobby show
  // Someone takes a seat (after their name or kart).
  ...both('lobbyhi-1', 'lobbyhi', 'Welcome in.', { pre: true }, 'Oh. Hello.'),
  ...both('lobbyhi-2', 'lobbyhi', 'Pull up a stool.', { pre: true }, 'Sit down. Quietly.'),
  ...both('lobbyhi-3', 'lobbyhi', 'Good to see you. Grab a kart.', { pre: true }),
  ...both('lobbyhi-4', 'lobbyhi', "Here's one. Look at that, a punter.", { pre: true }),
  ...both('lobbyhi-5', 'lobbyhi', 'Another one turns up. The more the merrier. Mostly.', { pre: true }),
  // The first one in, on their own.
  ...both(
    'lobbyfirst-1',
    'lobbyfirst',
    "Just the one of you so far. We'll give it a minute.",
    {},
    'Just you. Good. Quiet.',
  ),
  ...both('lobbyfirst-2', 'lobbyfirst', "First one here. Keen. I like keen. Let's see who else shows.", {}),
  // It drags on.
  ...both(
    'lobbywait-1',
    'lobbywait',
    "Still waiting on a few. I'll have a sip while we wait.",
    {},
    'Still waiting. Fine by me.',
  ),
  ...both(
    'lobbywait-2',
    'lobbywait',
    "Come on, you lot, the karts aren't going to drive themselves. Well, some of them do. The robots.",
    {},
  ),
  ...both('lobbywait-3', 'lobbywait', 'Any more for any more? Last call for the grid.', {}, 'Anyone else? No? Good.'),
  // The grid intro as the game locks: an opener, every human's name, an ending.
  ...both('gridintro-1', 'gridintro', "Righto, here's your grid.", {}, 'Right. The grid.'),
  ...both('gridintro-2', 'gridintro', "Let's see who we've got today.", {}, "Who've we got. Let's see."),
  ...both('gridintro-3', 'gridintro', 'Lining up for you this time.', {}),
  ...both(
    'gridtail-1',
    'gridtail',
    "And the robots, for company. Let's go racing.",
    {},
    "And some robots. Let's get on with it.",
  ),
  ...both('gridtail-2', 'gridtail', 'Plus the usual robots. Nobody cares about the robots.', {}),
  ...both('gridtail-3', 'gridtail', "That's your lot. Engines on.", {}, "That's it. Go."),
  // The same lobby goes again: the race number.
  ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((n) =>
    both(
      `sessionrace-${n}`,
      'sessionrace',
      // Short enough to finish before the start (2026-11-26).
      `Race ${CARD[n]} in this lobby.${n >= 6 ? ' Go outside, some of you.' : n >= 4 ? ' Same faces, same walls.' : ' Same lot. Go.'}`,
      { fact: `race:${n}` },
      `Race ${CARD[n]}. Again.`,
    ),
  ),

  // ---------------------------------------------------------------- the vote
  ...both('voteopen-1', 'voteopen', 'Right, where to next? Get your votes in.', {}, 'Where to next. Vote. Quietly.'),
  ...both('voteopen-2', 'voteopen', 'Pick a track, legends. Majority wins. A tie, and I spin the wheel.', {}),
  ...both(
    'voteopen-3',
    'voteopen',
    "Votes, please. Twenty seconds. I'll be at the bar.",
    {},
    "Vote. I'll wait. I'm good at waiting.",
  ),
  // The winner of the race just run, and who leads on points (after their name or kart).
  ...both('recapwin-1', 'recapwin', 'Takes that one.', { pre: true }, 'Won that. Well done.'),
  ...both('recapwin-2', 'recapwin', 'Your winner, in case you missed it.', { pre: true }),
  ...both('recapwin-3', 'recapwin', "First past the post. Drinks are on them. They're not.", { pre: true }),
  ...both(
    'recappoints-1',
    'recappoints',
    'Top of the points in this lobby.',
    { pre: true },
    'Leads on points. Lovely.',
  ),
  ...both('recappoints-2', 'recappoints', 'Leads the points. Everyone else, sort it out.', { pre: true }),
  // A tie: the wheel, then the pick.
  ...both('roulette-1', 'roulette', "It's a tie. Spin the wheel.", {}, 'A tie. Spinning. Ugh, spinning.'),
  ...both('roulette-2', 'roulette', "Can't agree? The wheel decides. Round she goes.", {}),
  // The pick, by track.
  ...both(
    'votepick-sno-1',
    'votepick',
    'Sno-Fi Summit it is. Rug up.',
    { track: 'sno-fi-summit' },
    'Sno-Fi Summit. Cold. Fine.',
  ),
  ...both('votepick-sno-2', 'votepick', "Back up the mountain. Say g'day to the Yeti for me.", {
    track: 'sno-fi-summit',
  }),
  ...both(
    'votepick-coral-1',
    'votepick',
    'Coral City it is. Masks on.',
    { track: 'coral-city-circuit' },
    'Coral City. Wet. Fine.',
  ),
  ...both('votepick-coral-2', 'votepick', 'Down to the reef. Wave to the whale.', { track: 'coral-city-circuit' }),
  ...both(
    'votepick-fifty-1',
    'votepick',
    "Area Fifty-Fun it is. Don't touch anything.",
    { track: 'area-fifty-fun' },
    'Area Fifty-Fun. Aliens. Fine.',
  ),
  ...both('votepick-fifty-2', 'votepick', 'Off to the desert. The Pumplians are waiting.', { track: 'area-fifty-fun' }),
  ...both(
    'votepick-down-1',
    'votepick',
    'Downpour Drift it is. Bring a brolly.',
    { track: 'downpour-drift' },
    'Downpour Drift. Rain. Of course.',
  ),
  ...both('votepick-down-2', 'votepick', 'Back to the big smoke. Lock your doors.', { track: 'downpour-drift' }),

  // ---------------------------------------------------------------- prize races
  ...both(
    'prizegrid-2',
    'prizegrid',
    "This one's for prizes. First and second get paid. Everyone else gets my sympathy.",
    {},
    'Prizes this time. Try. For me.',
  ),
  ...both('prizegrid-3', 'prizegrid', "Prize race. There's money on this one. Make it count.", {}),
  ...both(
    'prizeintro-1',
    'prizeintro',
    'Right. The stewards have checked the times.',
    {},
    'The stewards have checked. Here we go.',
  ),
  ...both('prizeintro-2', 'prizeintro', 'The results are in from both lobbies.', {}, 'Results. Both lobbies. Ready?'),
  ...both(
    'prizewin1-1',
    'prizewin1',
    'Takes first prize. Lovely stuff.',
    { pre: true },
    'First prize. Well done. Quietly.',
  ),
  ...both('prizewin1-2', 'prizewin1', 'First prize. Drinks are on them. They really are this time.', { pre: true }),
  ...both(
    'prizewin2-1',
    'prizewin2',
    'Takes second prize. Not bad at all.',
    { pre: true },
    'Second prize. Good effort.',
  ),
  ...both('prizewin2-2', 'prizewin2', 'Second prize. Close, but no schooner.', { pre: true }),
  ...both(
    'prizeother1-1',
    'prizeother1',
    'First prize goes to the other lobby. They were quicker over there.',
    {},
    'First prize went to the other lobby. Faster lot.',
  ),
  ...both('prizeother2-1', 'prizeother2', 'Second prize goes to the other lobby.', {}, 'Second prize. Other lobby.'),
  ...both(
    'prizenone-1',
    'prizenone',
    'No prize this time. Not enough of you turned up. Still counts for bragging rights.',
    {},
    'No prize. Not enough racers. Next time.',
  ),
  ...both('prizenone-2', 'prizenone', "Nobody's getting paid this round, legends. Bring a mate next time.", {}),
];
