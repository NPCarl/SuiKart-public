//  - the cup's facts (shared/commentary/cup.ts): the table agrees with the cup's own (src/cups/cups.ts), and the
//    stand, the decider, the recap and the trophy read the table right;
//  - his mood in a cup is his everyday or track-nerd self, race by race, never the hungover one;
//  - whole cups (four races, every class's cup) through the director with every cup line counted as voiced: the grid
//    opens with a cup line, every cup line said is true of the cup so far, nothing in the hungover voice, nothing to a
//    crowd, no cup line or yarn twice in a cup, and after each race the table now or the cup's end.
// Run: node --experimental-strip-types scripts/test-reg-cup.mjs [--verbose]
import assert from 'node:assert/strict';

const verbose = process.argv.includes('--verbose');
process.env.REG_ALL_LINES = '1';
const { createRace, stepRace, KART_IDS } = await import('../shared/sim/index.ts');
const { ranking } = await import('../shared/sim/race.ts');
const { requireTrack } = await import('../shared/net/trackRegistry.ts');
const { Director } = await import('../shared/commentary/director.ts');
const { LINE_BY_ID } = await import('../shared/commentary/lines.ts');
const cup = await import('../shared/commentary/cup.ts');
const cups = await import('../src/cups/cups.ts');
const { cupSoFar } = await import('../src/commentary/cupReg.ts');

const P = cups.CUP_POINTS;
const line = (id) => LINE_BY_ID.get(id);

// 1. The facts.
{
  // The table: the cup's own and Reg's ranking agree on random runs.
  let seed = 7;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  for (let n = 0; n < 300; n++) {
    let run = cups.startRun('bull', 'guest', KART_IDS.slice(0, 6), ['a', 'b', 'c', 'd'], 0);
    const races = 1 + Math.floor(rnd() * 4);
    for (let r = 0; r < races; r++) {
      const order = [1, 2, 3, 4, 5, 6].sort(() => rnd() - 0.5);
      run = cups.addRace(run, order);
    }
    const t = cups.cupTable(run);
    const points = run.field.map((_, s) => t.find((x) => x.slot === s).points),
      wins = run.field.map((_, s) => t.find((x) => x.slot === s).wins);
    assert.deepEqual(
      cup.rankCup(points, wins, run.places[run.places.length - 1]),
      t.map((x) => x.slot),
      'the same table',
    );
  }
  assert.equal(cup.standOf([20, 18, 10, 4, 2, 1], P), 'lead');
  assert.equal(cup.standOf([18, 18, 10, 4, 2, 1], P), 'level');
  assert.equal(cup.standOf([16, 18, 10, 4, 2, 1], P), 'close');
  assert.equal(cup.standOf([10, 18, 16, 4, 2, 1], P), 'far');
  // The last race: a win is 10, last is 1.
  assert.equal(cup.decideOf([30, 20, 18, 12, 6, 3], P), 'safe');
  assert.equal(cup.decideOf([26, 20, 18, 12, 6, 3], P), 'lead');
  assert.equal(cup.decideOf([20, 20, 18, 12, 6, 3], P), 'level');
  assert.equal(cup.decideOf([19, 20, 18, 12, 6, 3], P), 'close');
  assert.equal(cup.decideOf([14, 20, 18, 12, 6, 3], P), 'win');
  assert.equal(cup.decideOf([8, 28, 18, 12, 6, 3], P), 'gone');
  assert.equal(cup.decideOf([3, 30, 28, 26, 24, 22], P), 'none');
  assert.equal(cup.lastOf(1, 6), 'won');
  assert.equal(cup.lastOf(3, 6), 'podium');
  assert.equal(cup.lastOf(4, 6), 'mid');
  assert.equal(cup.lastOf(6, 6), 'last');
  assert.equal(cup.lastOf(6, 6, true), 'quit');
  assert.equal(cup.recapOf(1, null, 1, 0), 'first');
  assert.equal(cup.recapOf(2, 1, 1, 0), 'lead');
  assert.equal(cup.recapOf(2, 2, 1, 0), 'took');
  assert.equal(cup.recapOf(3, 1, 2, 4), 'lost');
  assert.equal(cup.recapOf(3, 3, 2, 4), 'robot');
  assert.deepEqual(cup.endOf(1, true, 3), { trophy: 'gold', perfect: true, firstGold: true, best: false });
  assert.deepEqual(cup.endOf(2, false, 3), { trophy: 'silver', perfect: false, firstGold: false, best: true });
  assert.deepEqual(cup.endOf(5, false, null), { trophy: 'none', perfect: false, firstGold: false, best: false });
  assert.equal(cup.histOf(null), 'first');
  assert.equal(cup.histOf({ runs: 2, best: 2, perfect: 0 }), 'nogold');
  assert.equal(cup.histOf({ runs: 2, best: 1, perfect: 0 }), 'gold');
  assert.equal(cup.histOf({ runs: 2, best: 1, perfect: 1 }), 'perfect');
  // Notes survive the run being saved and read back; a quit is noted.
  let run = cups.startRun('moon', 'guest', KART_IDS.slice(0, 6), ['a', 'b', 'c', 'd'], 0);
  run = cups.addRace(run, [2, 1, 3, 4, 5, 6], { walls: 3, ledAll: true }, 1000);
  run = cups.abandonRace(run, 2000);
  const back = cups.parseRun(JSON.parse(JSON.stringify(run)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(back.notes, [{ walls: 3, ledAll: true }, { quit: true }]);
  assert.equal(back.at, 2000);
  assert.equal(cups.parseRun({ ...run, notes: [{ walls: 'lots' }, null] }, ['a', 'b', 'c', 'd']).notes, undefined);
}

// 2. His mood in a cup.
{
  const seen = new Set();
  for (let s = 0; s < 200; s++) for (let r = 1; r <= 4; r++) seen.add(cup.cupMood(s * 7919, r));
  assert.deepEqual([...seen].sort(), ['larrikin', 'nerd'], 'everyday and nerd, never hungover');
}

// 3. Whole cups through the director.
const TRACKS = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'];
const CROWD = /\b(you lot|legends)\b/i;
const ONCE = new Set(['story', 'rant', 'arc']);
const factsOf = (so) => ({
  cupopen: ['cup:' + so.cup],
  cuprace: ['race:' + so.race, 'any'],
  cupdecide: [so.decide],
  cuphist: [so.hist],
  cuplast: [so.last],
  cupstand: [so.stand],
  cuprival: [so.rival?.fact],
  cupback: so.back ?? [],
  cupbreak: [so.away ? undefined : 'never'],
});
let cupLines = 0,
  races = 0;
for (const [ci, def] of cups.CUPS.entries()) {
  let run = cups.startRun(def.id, 'guest', KART_IDS.slice(0, 6), TRACKS, 1_700_000_000_000 + ci * 977);
  const heard = new Set();
  const avoid = [];
  for (let r = 0; r < 4; r++) {
    const so = {
      ...cupSoFar(run, ci % 2 ? { runs: 1, wins: 0, podiums: 1, best: 2, perfect: 0 } : null, Date.now()),
      said: [...heard].filter((id) => line(id).cat.startsWith('cup')),
    };
    const trackId = run.tracks[r],
      seed = (run.started ^ Math.imul(r + 1, 0x9e3779b1)) >>> 0;
    const race = createRace({
      seed,
      track: requireTrack(trackId),
      kartIds: run.field,
      difficulty: 'hard',
      drivers: run.field.map(() => 'ai'),
      items: true,
      laps: 3,
    });
    const mood = cup.cupMood(run.started, so.race);
    const d = new Director({
      trackId,
      laps: 3,
      seed,
      mood,
      here: true,
      now: Date.UTC(2026, 10, 29, 22),
      avoid,
      cup: so,
      helloS: 8.4,
      karts: run.field.map((k, i) =>
        i === 0 ? { human: true, name: 'Carl', kartId: k, nameVoices: ['calm', 'hype'] } : { human: false, kartId: k },
      ),
    });
    const said = [];
    const take = (c, at) => {
      if (!c) return;
      said.push({ c, at });
      for (const id of [c.c, c.x, c.b, ...(c.q ?? [])])
        if (id && !id.startsWith('@') && !id.startsWith('noise-')) avoid.push(id);
    };
    const grid = d.grid();
    assert.ok(grid, `${def.id} race ${so.race}: a hello`);
    assert.ok(line(grid.c).cat.startsWith('cup'), `${def.id} race ${so.race}: the grid is about the cup (${grid.c})`);
    take(grid, 0);
    let guard = 0;
    while (!race.karts[0].finished && guard++ < 60 * 60 * 5) {
      const ev = stepRace(race, []);
      take(d.step(race, ev), race.tick);
    }
    assert.ok(race.karts[0].finished, 'the race finished');
    const places = run.field.map(() => 0);
    ranking(race).forEach((k, i) => (places[k] = i + 1));
    const rows = cups.cupTable(run, places),
      after = rows.find((x) => x.slot === 0).place;
    const f =
      so.race === 4
        ? {
            end: cup.endOf(
              after,
              [...run.places, places].every((p) => p[0] === 1),
              null,
            ),
          }
        : {
            recap: cup.recapOf(so.race, so.race > 1 ? cups.cupPlace(run) : null, after, rows[0].slot),
            leader: rows[0].slot,
          };
    const fin = d.cupAfter(race.tick, f);
    assert.ok(fin, `${def.id} race ${so.race}: a word after the flag`);
    assert.equal(line(fin.cue.c).cat, so.race === 4 ? 'cupend' : 'cuprecap');
    take(fin.cue, race.tick);
    // Every line: not hungover, not to a crowd, never twice in the cup, and every cup line true of the cup so far.
    const facts = factsOf(so);
    for (const { c } of said)
      for (const id of [c.c, c.x, c.b, ...(c.q ?? [])]) {
        if (!id || id.startsWith('@') || id.startsWith('noise-')) continue;
        const l = line(id);
        assert.notEqual(l.voice, 'hungover', `${id}: no hungover voice in a cup`);
        assert.ok(!CROWD.test(l.say), `${id}: nothing to a crowd with one listener`);
        // His cup lines and his yarns once a cup (calls like "Right behind." come round again, as in any race).
        if (l.cat.startsWith('cup') || ONCE.has(l.cat)) assert.ok(!heard.has(id), `${id}: said once in a cup`);
        heard.add(id);
        if (facts[l.cat] && l.fact) assert.ok(facts[l.cat].includes(l.fact), `${id}: true of the cup (${l.fact})`);
        // (A robot on top with its line already said: "not top of the table yet" is just as true.)
        if (l.cat === 'cuprecap' && l.fact)
          assert.ok(l.fact === f.recap || (f.recap === 'robot' && l.fact === 'chase'), `${id}: the table now`);
        if (l.cat === 'cupend' && ['gold', 'silver', 'bronze', 'none'].includes(l.fact))
          assert.equal(l.fact, f.end.trophy, `${id}: the trophy`);
        if (l.cat.startsWith('cup')) cupLines++;
      }
    if (verbose)
      console.log(
        `${def.id} race ${so.race} (${trackId}, ${mood}): ` +
          said
            .map(({ c }) => c.c)
            .filter((id) => line(id).cat.startsWith('cup'))
            .join(', '),
      );
    const note = d.cupNote();
    run = cups.addRace(run, places, Object.keys(note).length ? note : null, Date.now());
    races++;
  }
}
assert.ok(cupLines >= races * 2, `cup lines in every race (${cupLines} in ${races})`);

// play): one comes up in a cup race, after the player's name, and is never one of the hungover takes.
{
  const daily = [
    { id: 'd-20261129-1', voice: 'calm', kart: 0 },
    { id: 'd-20261129-2', voice: 'calm', kart: 0 },
  ];
  let said = null;
  for (let n = 0; n < 12 && !said; n++) {
    const run = cups.startRun('hodl', 'guest', KART_IDS.slice(0, 6), TRACKS, 1_700_000_000_000 + n * 7919);
    const so = cupSoFar(run, null, Date.now());
    const trackId = run.tracks[0],
      seed = (run.started ^ 0x9e3779b1) >>> 0;
    const race = createRace({
      seed,
      track: requireTrack(trackId),
      kartIds: run.field,
      difficulty: 'hard',
      drivers: run.field.map(() => 'ai'),
      items: true,
      laps: 3,
    });
    const d = new Director({
      trackId,
      laps: 3,
      seed,
      mood: cup.cupMood(run.started, 1),
      here: true,
      cup: so,
      helloS: 8.4,
      daily,
      karts: run.field.map((k, i) =>
        i === 0 ? { human: true, name: 'Carl', kartId: k, nameVoices: ['calm', 'hype'] } : { human: false, kartId: k },
      ),
    });
    d.grid();
    let guard = 0;
    while (!race.karts[0].finished && !said && guard++ < 60 * 60 * 5) {
      const c = d.step(race, stepRace(race, []));
      if (c && /^d-/.test(c.c)) said = c;
    }
  }
  assert.ok(said, 'a waiting nightly line comes up in a cup race');
  assert.equal(said.n, 0, 'about the player');
  assert.ok(said.nm === 'calm' || said.k, 'after their name (or their kart)');
}
console.log(`reg cup tests passed (${races} races, ${cupLines} cup lines)`);
