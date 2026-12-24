// Which of Reg's lines are heard most. Runs a few hundred ordinary online races through
// his director and writes the most-said line ids to scripts/reg-voice/common.txt; the voice box then records each of
// those several times, so the same words do not always come out as the very same recording.
// Run: npm run reg:common            (after adding lines, then voice the new takes)
import { writeFileSync } from 'node:fs';
import { createRace, stepRace, KART_IDS } from '../shared/sim/index.ts';
import { requireTrack } from '../shared/net/trackRegistry.ts';
import { LINE_BY_ID } from '../shared/commentary/lines.ts';
import { MOODS } from '../shared/commentary/mood.ts';
import { Director } from '../shared/commentary/director.ts';

const TRACKS = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'];
/** How many lines get extra takes, and races to count over (each track on each mood, this many times). */
const KEEP = 60,
  ROUNDS = Number(process.argv[2] ?? 4);
// An ordinary lobby: two to four humans in different karts from race to race, most with a tag (some he knows, some
// he has to guess), one of them sometimes new, no odd names.
const TAGS = ['LFG', 'GM', '808', 'WEN', 'BTC', 'SUI', 'QRS', 'ABC', '777', 'XYZ', 'REG', 'MVP'];
const karts = (n) => KART_IDS.map((_, i) => KART_IDS[(i + n) % KART_IDS.length]);
const lobby = (n) =>
  karts(n).map((kartId, i) =>
    i < 2 + (n % 3)
      ? {
          human: true,
          name: ['Carl', 'Sam', 'Jo', 'Alex'][i],
          kartId,
          ...((i + n) % 3 ? { tag: TAGS[(n * 3 + i) % TAGS.length] } : {}),
          ...(i === 2 && n % 4 === 0 ? { rookie: true } : {}),
        }
      : { human: false, kartId },
  );
const count = new Map();
const add = (id) => {
  if (id && LINE_BY_ID.has(id)) count.set(id, (count.get(id) ?? 0) + 1);
};
let n = 0;
for (let round = 0; round < ROUNDS; round++)
  for (const trackId of TRACKS)
    for (const mood of MOODS) {
      const seed = 7000 + n,
        track = requireTrack(trackId);
      const race = createRace({
        seed,
        track,
        kartIds: karts(n),
        difficulty: 'hard',
        drivers: KART_IDS.map(() => 'ai'),
        items: true,
        laps: 3,
      });
      const d = new Director({ trackId, laps: race.laps, seed, mood, karts: lobby(n) });
      const said = (c) => {
        if (c) {
          add(c.c);
          add(c.b);
          add(c.k);
        }
      };
      said(d.grid());
      let guard = 0;
      while (!race.finished && guard++ < 60 * 600) {
        stepRace(race, []);
        said(d.step(race, race.events));
      }
      said(d.end(race.tick)?.cue);
      n++;
    }
// Letters and tag words are heard in runs, never alone: one take is enough.
const top = [...count]
  .filter(([id]) => !['spell', 'tagword'].includes(LINE_BY_ID.get(id).cat))
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  .slice(0, KEEP);
writeFileSync(new URL('./reg-voice/common.txt', import.meta.url), top.map(([id]) => id).join('\n') + '\n');
console.log(`${n} races. The ${top.length} lines he says most (${top[0][1]} to ${top.at(-1)[1]} times):`);
for (const [id, c] of top) console.log(`${String(c).padStart(4)}  ${id}: ${LINE_BY_ID.get(id).say}`);
