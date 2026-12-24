// are a real problem", "the same ooh, ooh, ooh", "That's it, that's the race... That's the race, folks".)
// Six ordinary three-lap online races (every track, every mood) through the director, timed with the real clips (clipTimes.ts; a line not
// voiced yet is estimated from its words), checked for what gives a recording away.
// Run: node --experimental-strip-types scripts/test-reg-realism.mjs [--verbose]
import assert from 'node:assert/strict';
import { createRace, stepRace, KART_IDS } from '../shared/sim/index.ts';
import { requireTrack } from '../shared/net/trackRegistry.ts';
import { Director } from '../shared/commentary/director.ts';
import { LINE_BY_ID } from '../shared/commentary/lines.ts';
import { cueSpoken, openerOf, HE } from '../shared/commentary/timing.ts';
import { COUNTDOWN_SECONDS } from '../shared/sim/countdown.ts';

const verbose = process.argv.includes('--verbose');
const TRACKS = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'],
  MOODS = ['larrikin', 'nerd', 'knackered'];
const PLOT = new Set(['door', 'flush', 'earpiece', 'creak']);
const karts = KART_IDS.slice(0, 6);
// Carl (tag 808), Sarah (a woman, by her name), Jo on their first race, three CPUs.
const lobby = [
  { human: true, name: 'Carl', kartId: karts[0], tag: '808', nameVoices: ['calm', 'hype', 'hungover'] },
  { human: true, name: 'Sarah', kartId: karts[1], tag: 'GM', nameVoices: ['calm', 'hype', 'hungover'] },
  { human: true, name: 'Jo', kartId: karts[2], rookie: true },
  { human: false, kartId: karts[3] },
  { human: false, kartId: karts[4] },
  { human: false, kartId: karts[5] },
];
const cat = (id) => LINE_BY_ID.get(id)?.cat;
const stats = { races: 0, lines: 0, cuts: 0, queued: 0, noises: 0, chatGaps: [] };
let seed = 900;
for (const [i, trackId] of [...TRACKS, 'sno-fi-summit', 'coral-city-circuit'].entries()) {
  const mood = MOODS[i % 3];
  const race = createRace({
    seed,
    track: requireTrack(trackId),
    kartIds: karts,
    difficulty: 'hard',
    drivers: karts.map(() => 'ai'),
    items: true,
    laps: 3,
  });
  const d = new Director({ trackId, laps: 3, seed: seed++, mood, karts: lobby, now: Date.UTC(2026, 10, 26, 22) });
  const cues = [];
  const g = d.grid();
  if (g) cues.push({ t: -COUNTDOWN_SECONDS, c: g });
  let finalLapAt = Infinity;
  while (!race.finished && race.tick < 60 * 600) {
    stepRace(race, []);
    if (finalLapAt === Infinity && race.karts.some((k) => k.lap >= 3)) finalLapAt = race.tick / 60;
    const c = d.step(race, race.events);
    if (c) cues.push({ t: race.tick / 60, c, finished: race.finishCount > 0 });
  }
  const e = d.end(race.tick);
  if (e) cues.push({ t: race.tick / 60 + e.wait, c: e.cue });
  const where = `${trackId} ${mood}`;
  // 1. He finishes his sentence: nothing starts while he is talking but the start or the winner.
  let until = -1e9;
  for (const { t, c } of cues) {
    if (t < until - 0.05) {
      assert.ok(c.ur, `${where}: ${c.c} at ${t.toFixed(1)} s talks over the line before (ends ${until.toFixed(1)} s)`);
      stats.cuts++;
    }
    until = t + cueSpoken(c);
  }
  // His hello ends before "And they're off!".
  if (g)
    assert.ok(
      cueSpoken(g) <= COUNTDOWN_SECONDS + 0.1,
      `${where}: the hello (${g.c}, ${cueSpoken(g).toFixed(1)} s) runs past the start`,
    );
  // 2. His noises: each once a race (the story ones aside), three at most.
  const noises = cues.map((x) => x.c.w).filter((w) => w && !PLOT.has(w));
  assert.equal(new Set(noises).size, noises.length, `${where}: a noise twice (${noises})`);
  assert.ok(noises.length <= 3, `${where}: ${noises.length} noises`);
  stats.noises += noises.length;
  // 3. Not starting the way one of his last three lines did.
  const opens = cues.map((x) => openerOf(x.c.c));
  for (let i = 1; i < opens.length; i++)
    assert.ok(
      !opens.slice(Math.max(0, i - 3), i).includes(opens[i]) || !opens[i],
      `${where}: "${opens[i]}" twice close together (${cues[i].c.c})`,
    );
  // 3b. No four-word phrase twice in a race ("Oh, and there's a race on" at the start and again in a bridge).
  const seen = new Map();
  for (const { c } of cues)
    for (const id of [c.c, c.b, ...(c.q ?? [])].filter((x) => x && !x.startsWith('@'))) {
      const w = (LINE_BY_ID.get(id)?.say ?? '')
        .toLowerCase()
        .replace(/[^a-z\s']/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
      for (let i = 0; i + 4 <= w.length; i++) {
        const g = w.slice(i, i + 4).join(' ');
        assert.ok(!seen.has(g) || seen.get(g) === id, `${where}: "${g}" in ${seen.get(g)} and ${id}`);
        seen.set(g, id);
      }
    }
  // 4. Not too much of one thing: comebacks, trivia, the scenery.
  const count = (c) => cues.filter((x) => cat(x.c.c) === c).length;
  assert.ok(count('comeback') <= 2, `${where}: ${count('comeback')} comebacks`);
  assert.ok(count('nerd') <= (mood === 'nerd' ? 4 : 2), `${where}: ${count('nerd')} trivia`);
  assert.ok(count('colour') <= 4, `${where}: ${count('colour')} scenery lines`);
  // 5. The final lap is for racing: no yarns once it starts (until the flag).
  for (const { t, c, finished } of cues)
    if (t >= finalLapAt + 1 && !finished && c.p === 0 && !c.q)
      assert.ok(
        cueSpoken(c) <= 3.2 + 1.3,
        `${where}: a long ${cat(c.c)} line on the final lap (${c.c}, ${cueSpoken(c).toFixed(1)} s)`,
      );
  // 6. A woman (by her name) never gets a "he" line about her.
  for (const { c } of cues)
    if (c.n === 1) {
      const l = LINE_BY_ID.get(c.c);
      assert.ok(l.gent || !HE.test(l.say), `${where}: "${l.say}" about Sarah`);
    }
  // 7. Not a metronome: the gaps between his chat lines vary.
  const chat = cues.filter((x) => x.c.p === 0 && x.t > 0);
  for (let i = 1; i < chat.length; i++) stats.chatGaps.push(chat[i].t - chat[i - 1].t);
  stats.races++;
  stats.lines += cues.length;
  if (verbose)
    console.log(
      `${where}: ${cues.length} lines, ${noises.length} noises, cut ${cues.filter((x, i) => i && x.t < cues[i - 1].t + cueSpoken(cues[i - 1].c) - 0.05).length}`,
    );
}
const gaps = stats.chatGaps,
  mean = gaps.reduce((a, b) => a + b, 0) / gaps.length,
  sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
assert.ok(
  sd / mean >= 0.35,
  `gaps between chat lines too even (mean ${mean.toFixed(1)} s, spread ${(sd / mean).toFixed(2)})`,
);
// Cutting in happens (the winner over a line), but rarely.
assert.ok(stats.cuts <= stats.races, `${stats.cuts} cut-ins in ${stats.races} races`);
console.log(
  `Reg realism: ${stats.races} races, ${stats.lines} lines, ${stats.cuts} cut-ins (start or winner, at a pause), ${stats.noises} noises, chat gaps ${mean.toFixed(1)} s ± ${sd.toFixed(1)}`,
);
