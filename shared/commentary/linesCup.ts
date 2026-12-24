// 4 races in a row. And he can play off of each race."). Spoken by the Single Player
// booth (src/commentary/soloReg.ts) through the director, from the cup so far (src/cups/cups.ts) and the player's
// record for that cup. Every fact a line states is checked against the run before it is picked (`fact`).
//
// A cup has one listener, so these talk to the player straight ("you"), not about "him".
// moods, picked race by race). Calm for the everyday, excited only for the moments that earn it. Clean, always.
// Voiced ahead on the PC like every other line; merged into LINES by lines.ts.
import type { Line, Category, Voice, Mood } from './lines.ts';

const L = (id: string, cat: Category, voice: Voice, say: string, o: Partial<Line> = {}): Line => ({
  id,
  cat,
  voice,
  say,
  ...o,
});
/**
 * A cup line's `fact` is the middle of its id ("cuplast-won-2": won) unless it says otherwise; none for an id with no
 * middle ("cupopen-3": any cup). The director only picks a line whose fact is true of the cup so far.
 */
const factOf = (id: string) => id.split('-').slice(1, -1).join('-') || undefined;
const F = (id: string, cat: Category, voice: Voice, say: string, o: Partial<Line>) => {
  const fact = o.fact ?? factOf(id);
  return L(id, cat, voice, say, { ...(fact ? { fact } : {}), ...o });
};
const C = (id: string, cat: Category, say: string, o: Partial<Line> = {}) => F(id, cat, 'calm', say, o);
const H = (id: string, cat: Category, say: string, o: Partial<Line> = {}) => F(id, cat, 'hype', say, o);
const NERD: Partial<Line> = { mood: 'nerd' as Mood };

export const CUP_LINES: readonly Line[] = [
  // ---------------------------------------------------------------- race one: the cup opens (`fact` the cup)
  C('cupopen-hodl-1', 'cupopen', "The Hoddle Cup. Four tracks, nice and gentle. Hold steady and don't panic.", {
    fact: 'cup:hodl',
  }),
  C('cupopen-hodl-2', 'cupopen', "Hoddle Cup, legend. Slow and steady. That's how I've held my beer for years.", {
    fact: 'cup:hodl',
  }),
  C('cupopen-bull-1', 'cupopen', 'The Bull Cup. Horns down, charge, and try not to hit the fence.', {
    fact: 'cup:bull',
  }),
  C('cupopen-bull-2', 'cupopen', "Bull Cup. Four tracks, a bit quicker. Let's see some charging.", {
    fact: 'cup:bull',
  }),
  C('cupopen-moon-1', 'cupopen', 'The Moon Cup. Up and to the right, legend. Four tracks of it.', { fact: 'cup:moon' }),
  C('cupopen-moon-2', 'cupopen', "Moon Cup. Fifty x. If you're going to the moon, take me with you.", {
    fact: 'cup:moon',
  }),
  C(
    'cupopen-margin-1',
    'cupopen',
    'The Margin Call Cup. A hundred x. One slip and you are out. Hold on to something.',
    {
      fact: 'cup:margin',
    },
  ),
  C('cupopen-margin-2', 'cupopen', "Margin Call Cup. I got margin called once. Lost the ute. Don't be me.", {
    fact: 'cup:margin',
  }),
  C('cupopen-pump-1', 'cupopen', 'The Pump Cup. Every lap faster than the last. Four tracks of it. Good luck.', {
    fact: 'cup:pump',
  }),
  C('cupopen-pump-2', 'cupopen', "Pump Cup. It starts quick and only gets quicker. I've seen grown men cry.", {
    fact: 'cup:pump',
  }),
  C('cupopen-1', 'cupopen', "Four races, one cup, and me in the booth for all of it. Let's go racing."),
  C('cupopen-2', 'cupopen', "Cup day. Four tracks back to back. I've packed a lunch."),
  C('cupopen-3', 'cupopen', "Righto, a cup run. Points every race, most points wins. I'll keep count. Roughly."),
  C(
    'cupopen-4',
    'cupopen',
    'A cup, four of the best tracks around, and every one of them a beauty. I can hardly wait.',
    {
      ...NERD,
    },
  ),

  // His history with the player in this cup, after the opener (`fact` from the player's record).
  C('cuphist-first-1', 'cuphist', "First go at this one. Don't worry, nobody gets it right the first time."),
  C('cuphist-first-2', 'cuphist', "Never raced this cup before? Lovely. I'll go easy on you. Probably."),
  C('cuphist-nogold-1', 'cuphist', "You've had a crack at this one before. No gold yet. Today's the day, maybe."),
  C('cuphist-nogold-2', 'cuphist', "Back for another go. That gold's been dodging you. Go and get it."),
  C('cuphist-gold-1', 'cuphist', 'Gold in this cup last time out. No pressure. Well, a bit of pressure.'),
  C('cuphist-gold-2', 'cuphist', "You've won this before. The robots remember. They've been practising."),
  C('cuphist-perfect-1', 'cuphist', "You've won every race of this cup before. Showing off, I call that."),

  // ---------------------------------------------------------------- races two to four: the grid
  // Which race of the cup (`fact` race:2 to race:4; race four is the last).
  C('cuprace-2-1', 'cuprace', 'Race two of four. Back in the booth. Never left, really.', { fact: 'race:2' }),
  C('cuprace-2-2', 'cuprace', "Race two. Same robots, new track. Let's see what you've learned.", { fact: 'race:2' }),
  C('cuprace-3-1', 'cuprace', "Race three of four. Halfway's behind us. It's getting serious now.", { fact: 'race:3' }),
  C('cuprace-3-2', 'cuprace', 'Race three. Two down, two to go, and I am two beers down too.', { fact: 'race:3' }),
  C('cuprace-4-1', 'cuprace', "Last race of the cup. Everything's on this one.", { fact: 'race:4' }),
  C('cuprace-4-2', 'cuprace', 'The final race. One more track, then the trophies. Or not.', { fact: 'race:4' }),
  C('cuprace-n-1', 'cuprace', "Next track, legend. Let's see what this one's got.", { fact: 'any', ...NERD }),

  // How the player did in the last race (`fact`).
  C('cuplast-won-1', 'cuplast', "You won the last one. Don't get cocky."),
  C('cuplast-won-2', 'cuplast', 'Took the last race. The robots are having a meeting about you.'),
  C('cuplast-podium-1', 'cuplast', 'On the podium last time. Not bad. Not a win, but not bad.'),
  C('cuplast-podium-2', 'cuplast', 'Top three last race. Close enough to smell it.'),
  C('cuplast-mid-1', 'cuplast', "Middle of the pack last time. We'll call that a warm up."),
  C('cuplast-mid-2', 'cuplast', 'Last race was a quiet one for you. Make some noise this time.'),
  C('cuplast-last-1', 'cuplast', 'Dead last in the last one. It happens. Happened to me most weeks.'),
  C('cuplast-last-2', 'cuplast', "Last place last time. Nowhere to go but up. That's the good news."),
  C('cuplast-quit-1', 'cuplast', 'You walked out on me last race. I noticed. Counted as last, too.'),
  C('cuplast-quit-2', 'cuplast', "Left halfway through the last one. That's last place, legend. Them's the rules."),

  // Where the player stands in the cup (`fact`: lead, level on points, close behind, well behind).
  C('cupstand-lead-1', 'cupstand', 'You lead the cup. Top of the table. Stay there.'),
  C('cupstand-lead-2', 'cupstand', "Top of the points. Everyone's chasing you now."),
  C('cupstand-level-1', 'cupstand', 'Level on points at the top. This is how I like it.'),
  C('cupstand-level-2', 'cupstand', "All square at the top of the table. Somebody's got to blink."),
  C('cupstand-close-1', 'cupstand', "Just behind in the cup. A couple of points. That's nothing."),
  C('cupstand-close-2', 'cupstand', 'Second in the cup, and close. One good race and you are top.'),
  C('cupstand-far-1', 'cupstand', 'A fair way back in the points. Long way to go. Well, not that long.'),
  C('cupstand-far-2', 'cupstand', "Down the table a bit. The podium's still there for the taking."),

  // A robot who beat the player last race, after its kart's name (`fact` once, or every race so far).
  C('cuprival-once-1', 'cuprival', 'Beat you last time. Remember that.', { pre: true }),
  C('cuprival-once-2', 'cuprival', "Got the better of you last race. It hasn't forgotten.", { pre: true }),
  C('cuprival-all-1', 'cuprival', "Has beaten you every race of this cup. It's getting personal.", { pre: true }),
  C('cuprival-all-2', 'cuprival', "Ahead of you every race so far. I'd have a word, if it could hear you.", {
    pre: true,
  }),
  C('cuprival-lead-1', 'cuprival', 'Leads the cup. That robot is the one to beat.', { pre: true }),
  C('cuprival-lead-2', 'cuprival', 'Top of the table. Go and sort it out, would you?', { pre: true }),

  // Something from the last race (the race's notes, kept with the run).
  C('cupback-walls-1', 'cupback', "Lot of wall last race. Let's keep it on the black stuff this time."),
  C('cupback-walls-2', 'cupback', 'Spent half the last race in the barriers. The barriers sent a thank-you card.'),
  C('cupback-falls-1', 'cupback', 'Went over the edge last race. Wings are optional. Bring them anyway.'),
  C('cupback-ledall-1', 'cupback', "Led every lap of the last one. Do that again and I'll buy the first round."),
  C('cupback-close-1', 'cupback', "Last race came down to a whisker. Let's have another one of those."),
  C('cupback-lap-1', 'cupback', 'Your best lap last race was a cracker. I wrote it on a coaster.', { ...NERD }),

  // The player comes back to a cup after a while (`fact` the gap).
  C('cupbreak-1', 'cupbreak', "Back for the next one. Long lunch, was it? I don't blame you."),
  C('cupbreak-2', 'cupbreak', 'Oh, you came back. I kept your seat warm. And your points.'),

  // ---------------------------------------------------------------- race four: what it comes down to (`fact`)
  H('cupdecide-safe-1', 'cupdecide', "The cup's yours already! Nobody can catch you! Enjoy this one!"),
  C('cupdecide-safe-2', 'cupdecide', "Nobody can catch you on points. This one's a lap of honour. Don't crash."),
  H('cupdecide-lead-1', 'cupdecide', "It's yours to lose! Bring it home!"),
  C('cupdecide-lead-2', 'cupdecide', 'You lead going into the last race. Keep your nose clean and it is yours.'),
  H('cupdecide-level-1', 'cupdecide', 'Level on points! Last race decides it! Whoever finishes ahead takes the cup!'),
  C('cupdecide-close-1', 'cupdecide', 'You need to finish ahead of the leader. Close enough. Go and get it.'),
  H('cupdecide-close-2', 'cupdecide', "Still in it! Beat the leader and it's yours!"),
  C('cupdecide-win-1', 'cupdecide', 'You need a win, and some help. Stranger things have happened. Not many.'),
  C('cupdecide-gone-1', 'cupdecide', "The cup's out of reach, but there's a podium to fight for."),
  C('cupdecide-gone-2', 'cupdecide', "Can't win it now. Race for pride. And a trophy, if you're quick."),
  C('cupdecide-none-1', 'cupdecide', "No trophy left on the table. Just you, me and the track. That's enough for me.", {
    ...NERD,
  }),

  // ---------------------------------------------------------------- during races two to four: the table if it holds
  C('cuplive-top-1', 'cuplive', "If it stays like this, you're top of the cup."),
  H('cuplive-top-2', 'cuplive', 'Keep this up and you lead the cup!'),
  C('cuplive-drop-1', 'cuplive', 'Careful. As it stands, you lose the lead in the cup.'),
  C('cuplive-drop-2', 'cuplive', "If this holds, that's your top spot gone."),
  H('cuplive-clinch-1', 'cuplive', 'Finish here and the cup is yours!', { phase: 'late' }),
  C('cuplive-trophy-1', 'cuplive', "As it stands, that's a trophy. Hold on.", { phase: 'late' }),
  C('cuplive-miss-1', 'cuplive', "As it stands, you're off the podium. Find a place or two.", { phase: 'late' }),

  // ---------------------------------------------------------------- after races one to three: the recap
  C('cuprecap-first-1', 'cuprecap', "That's one done, and you lead the cup."),
  C('cuprecap-lead-2', 'cuprecap', 'Top of the table after that. Next track.'),
  C('cuprecap-lead-3', 'cuprecap', "Still out in front on points. Don't look back."),
  C('cuprecap-took-1', 'cuprecap', 'And that puts you top of the cup. Lovely.'),
  C('cuprecap-lost-1', 'cuprecap', "You've lost the top spot. Plenty of time to take it back."),
  C('cuprecap-chase-1', 'cuprecap', "Not top of the table yet. There's points left. Go and get them."),
  C('cuprecap-chase-2', 'cuprecap', "Behind on points, but it's not over. Not even close to over."),
  C('cuprecap-robot-1', 'cuprecap', 'Leads the cup now. A robot. Embarrassing for all of us.', { pre: true }),

  // ---------------------------------------------------------------- the cup's end (after race four)
  H('cupend-gold-1', 'cupend', "You've won the cup! Gold! Get it on the mantelpiece!"),
  H('cupend-gold-2', 'cupend', 'Cup winner! Absolutely brilliant! Drinks are on you!'),
  H('cupend-perfect-1', 'cupend', 'Every race won! A perfect cup! I have never seen the like! Well, once. It was me.'),
  H('cupend-firstgold-1', 'cupend', 'Your first gold in this cup! About time, and well done!'),
  C('cupend-silver-1', 'cupend', "Second in the cup. Silver. Nothing wrong with silver. It's just not gold."),
  C('cupend-silver-2', 'cupend', 'Silver, legend. So close you could taste it. I could. It tasted like beer.'),
  C('cupend-bronze-1', 'cupend', 'Third in the cup. Bronze. On the podium, and that counts.'),
  C('cupend-bronze-2', 'cupend', "Bronze. You'll take it. I'd take it. I never got one."),
  C('cupend-best-1', 'cupend', 'And that is your best finish in this cup. Progress.'),
  C('cupend-none-1', 'cupend', 'Off the podium this time. Have a rest, have a drink, and have another go.'),
  C('cupend-none-2', 'cupend', "No trophy this time. The robots were too good. They don't drink. That's the secret."),
  C('cupend-bye-1', 'cupend', "That's the cup done. I'm off to the pub. You know where to find me."),
  C('cupend-bye-2', 'cupend', 'Four races, four tracks. Thanks for the company, legend. Same time tomorrow?'),
];
