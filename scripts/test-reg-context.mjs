// it doesn't really have context", "doesn't just bring up random stuff. He's got to feel like a real live commentator.")
// Twelve three-lap online races (every track, every mood) through the director, each line checked against what was
// really happening when he said it:
//  - a line about a racer says who (their name or kart), unless his last line was about the same racer;
//  - no pub talk in the middle of a scrap, and never two off-race chats back to back while the race is lively;
//  - "last place" only for whoever is last; "Last few corners." only in the last few corners;
//  - "Where was I?" only when a race call really did cut him off; a mutter only at a fight he has told you about.
// Then the same again with every written line counted as voiced (lines waiting for the PC: linesRace.ts), so new lines
// are checked before anyone voices them.
// Run: node --experimental-strip-types scripts/test-reg-context.mjs [--verbose]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const all = process.argv.includes('--all'),
  verbose = process.argv.includes('--verbose');
if (all) process.env.REG_ALL_LINES = '1';
const { createRace, stepRace, KART_IDS } = await import('../shared/sim/index.ts');
const { ranking, currentLap } = await import('../shared/sim/race.ts');
const { requireTrack } = await import('../shared/net/trackRegistry.ts');
const { Director } = await import('../shared/commentary/director.ts');
const { LINE_BY_ID } = await import('../shared/commentary/lines.ts');
const { cueSpoken } = await import('../shared/commentary/timing.ts');
const { COUNTDOWN_SECONDS } = await import('../shared/sim/countdown.ts');

const TRACKS = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'],
  MOODS = ['larrikin', 'nerd', 'knackered'];
const karts = KART_IDS.slice(0, 6);
const lobby = [
  { human: true, name: 'Carl', kartId: karts[0], tag: '808', nameVoices: ['calm', 'hype', 'hungover'] },
  { human: true, name: 'Sarah', kartId: karts[1], tag: 'GM', nameVoices: ['calm', 'hype', 'hungover'] },
  { human: true, name: 'Jo', kartId: karts[2], rookie: true },
  { human: false, kartId: karts[3] },
  { human: false, kartId: karts[4] },
  { human: false, kartId: karts[5] },
];
const cat = (id) => LINE_BY_ID.get(id)?.cat;
// Lines about a racer that must say who (as the director's NAMED set), and chat that is off the race.
const NAMED = new Set([
  'lead',
  'comeback',
  'hit',
  'wall',
  'fall',
  'squash',
  'shame',
  'last',
  'react',
  'again',
  'rivals',
  'runaway',
  'wincome',
  'win',
  'photo',
  'parked',
  'wrongway',
  'climb',
  'chase',
  'away',
  'placed',
  'tag',
  'startlead',
  'checkin',
]);
const OFF = new Set([
  'colour',
  'story',
  'rant',
  'nerd',
  'sponsor',
  'producer',
  'cal',
  'arc',
  'sheepish',
  'wear',
  'tag',
  'known',
  'h2h',
  'champ',
  'name',
]);
const ANON = /^(someone|somebody)\b|\bwhoever (that|it) was\b/i;
const BEER = /\b(beers?|schooners?|pints?|ales?|lagers?|stubb(y|ies)|cold ones?|drinks?|bar tab)\b/i;
const WHERE_WAS_I = new Set(['resume-2', 'resume-5', 'resume-tired-1']);
const stats = { races: 0, cues: 0, off: 0, race: 0, named: 0, newLines: 0 };
let seed = 1200;
for (const trackId of TRACKS)
  for (const mood of MOODS) {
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
    const where = `${trackId} ${mood} (seed ${seed - 1})`;
    const cues = [];
    let knockAt = -1e9,
      leadAt = -1e9,
      leader = -1;
    const g = d.grid();
    if (g) cues.push({ t: -COUNTDOWN_SECONDS, c: g, order: [] });
    while (!race.finished && race.tick < 60 * 600) {
      stepRace(race, []);
      const t = race.tick / 60,
        order = ranking(race);
      for (const e of race.events)
        if (e.kart >= 0 && lobby[e.kart]?.human && ['itemHit', 'fall', 'squash'].includes(e.type)) knockAt = t;
      if (order[0] !== leader) {
        if (leader >= 0 && t > 3) leadAt = t;
        leader = order[0];
      }
      const c = d.step(race, race.events);
      if (c) {
        const racing = order.filter((i) => !race.karts[i].finished),
          lk = race.karts[order[0]];
        cues.push({
          t,
          c,
          order,
          racing,
          knockAgo: t - knockAt,
          leadAgo: t - leadAt,
          final: currentLap(race, lk) >= race.laps,
          frac: lk.total - (currentLap(race, lk) - 1),
          finished: race.finishCount > 0,
        });
      }
    }
    const e = d.end(race.tick);
    if (e) cues.push({ t: race.tick / 60 + e.wait, c: e.cue, order: [] });
    let prev = null,
      lastOff = -1e9,
      raceSinceOff = true,
      battle = -1e9;
    for (const x of cues) {
      const { t, c } = x,
        l = LINE_BY_ID.get(c.c),
        k = l?.cat;
      if (
        c.c.match(/^(climb|chase|away|pic|pictail|placed|callback|lapcall|verdict|pairand|startlead)-/) ||
        (c.q ?? []).some((id) => /^(pic|callback|verdict)-/.test(id))
      )
        stats.newLines++;
      // 1. Who it is about.
      if (c.n !== undefined && NAMED.has(k) && !(k === 'rookie') && !l.name && !ANON.test(l.say)) {
        // The last racer he named: a name in the middle of a cue ("Carl. Leads the way. Jo. Right behind.") is the latest.
        // One line without their name at most, straight after one that said it; never for the winner or a comeback.
        const mid =
          prev &&
          [...(prev.c.q ?? [])]
            .reverse()
            .find((id) => /^@\d+$/.test(id))
            ?.slice(1);
        const lastNamed = mid ?? prev?.c.n,
          said = !!(mid || prev?.c.nm || prev?.c.k);
        const cont =
          prev &&
          said &&
          Number(lastNamed) === c.n &&
          t - (prev.t + cueSpoken(prev.c)) <= 10.6 &&
          !['win', 'wincome', 'comeback', 'photo'].includes(k);
        assert.ok(
          c.nm || c.k || cont,
          `${where}: ${c.c} at ${t.toFixed(1)} s is about a racer but never says who ("${l.say}")`,
        );
        stats.named++;
      }
      // 2. No pub talk mid-scrap; not two off-race chats back to back while it is lively.
      const off = c.p === 0 && OFF.has(k) && t > 0 && !x.finished;
      if (off) {
        assert.ok(
          x.knockAgo >= 1.5 && x.leadAgo >= 1.5,
          `${where}: ${c.c} (${k}) at ${t.toFixed(1)} s, right after a knock (${x.knockAgo.toFixed(1)} s ago) or a lead change (${x.leadAgo.toFixed(1)} s ago)`,
        );
        stats.off++;
        raceSinceOff = false;
        lastOff = t;
      } else if (c.p >= 1 || k === 'plain' || k === 'picture') {
        stats.race++;
        raceSinceOff = true;
      }
      // 3. "Last place" is true; the last corners are the last corners.
      if (k === 'last' && x.racing)
        assert.equal(
          x.racing[x.racing.length - 1],
          c.n,
          `${where}: ${c.c} at ${t.toFixed(1)} s about a racer who isn't last`,
        );
      if (c.c === 'plain-30' || c.c === 'plain-30-k')
        assert.ok(
          x.final && x.frac >= 0.7,
          `${where}: "Last few corners." at ${t.toFixed(1)} s (${(x.frac * 100).toFixed(0)}% of the lap)`,
        );
      if (c.c === 'plain-28' || c.c === 'plain-29') assert.ok(x.final, `${where}: ${c.c} before the final lap`);
      // 3b. "Up to second." is where they are.
      if (k === 'climb' && x.order?.length)
        assert.equal(
          x.order.indexOf(c.n) + 1,
          Number(l.fact),
          `${where}: "${l.say}" at ${t.toFixed(1)} s for a racer in ${x.order.indexOf(c.n) + 1}`,
        );
      const lastVoice = (y) =>
        LINE_BY_ID.get([y.c.c, ...(y.c.q ?? [])].filter((id) => !id.startsWith('@')).at(-1))?.voice;
      if (prev && lastVoice(prev) === 'hype' && l?.voice !== 'hype' && !c.ur && t > 0)
        assert.ok(
          t - (prev.t + cueSpoken(prev.c)) >= 1.3,
          `${where}: calm straight after excited at ${t.toFixed(1)} s`,
        );
      if ((c.q ?? []).length) {
        const v = [c.c, ...c.q].filter((id) => !id.startsWith('@')).map((id) => LINE_BY_ID.get(id)?.voice);
        const h = v.indexOf('hype');
        assert.ok(
          h < 0 || v.slice(h).every((x) => x === 'hype') || k === 'verdict' || cat(c.q.at(-1)) === 'signoff',
          `${where}: ${c.c} goes from excited to calm in one breath`,
        );
      }
      // 3e. One noise at a time: not two cues running with one of his noises, none before a line's own "Oh".
      const PLOTN = new Set(['door', 'flush', 'earpiece', 'creak']),
        his = (y) => y?.c.w && !PLOTN.has(y.c.w);
      if (his(x))
        assert.ok(
          !his(prev) && !/^(oh|ooh|ah|ha|whoa|oof|ouch|aw|wow)\b/i.test(l?.say ?? ''),
          `${where}: two noises in a row at ${t.toFixed(1)} s`,
        );
      // phrase, we need to make sure that the tone is the same"): every clip in a cue in the same voice.
      {
        const parts = [c.b, c.c, ...(c.q ?? [])].filter(
          (id) => id && !id.startsWith('@') && !id.startsWith('noise-') && LINE_BY_ID.get(id),
        );
        const voices = new Set(parts.map((id) => LINE_BY_ID.get(id).voice));
        if (c.nm) voices.add(c.nm);
        if (c.k) voices.add(LINE_BY_ID.get(c.k)?.voice);
        if ((c.q ?? []).some((id) => id.startsWith('@')) && c.v) voices.add(c.v);
        assert.ok(
          voices.size <= 1,
          `${where}: ${c.c} at ${t.toFixed(1)} s stitches voices together (${[...voices].join(' + ')})`,
        );
      }
      const beer = (y) =>
        [y.c.b, y.c.c, ...(y.c.q ?? [])].filter((id) => id && LINE_BY_ID.get(id) && BEER.test(LINE_BY_ID.get(id).say))
          .length;
      assert.ok(beer(x) <= 1 && !(prev && beer(prev) && beer(x)), `${where}: beer twice running at ${t.toFixed(1)} s`);
      // 4. "Where was I?" after a real interruption; a mutter at a fight he has named.
      if (c.b && WHERE_WAS_I.has(c.b))
        assert.ok(
          prev && prev.c.p >= 1,
          `${where}: "${LINE_BY_ID.get(c.b).say}" at ${t.toFixed(1)} s with nothing having cut in`,
        );
      // 5. A callback ("Not bad for someone who was in the wall a minute ago.") to a knock he really called on them.
      const back = (c.q ?? []).map((id) => LINE_BY_ID.get(id)).find((x) => x?.cat === 'callback');
      if (back)
        assert.ok(
          cues.some(
            (y) =>
              y.t < t &&
              y.t >= t - 91 &&
              y.c.n === c.n &&
              (back.fact === 'hit' ? ['hit'] : ['wall', 'shame']).includes(cat(y.c.c)),
          ),
          `${where}: "${back.say}" at ${t.toFixed(1)} s with no ${back.fact} called on them`,
        );
      if (k === 'mutter')
        assert.ok(t - battle <= 21, `${where}: a mutter at ${t.toFixed(1)} s at a fight he hasn't mentioned`);
      if (
        (['rivals', 'pairand'].includes(k) && x.order?.slice(0, 2).includes(c.n)) ||
        ['lead', 'chase', 'picture', 'finale'].includes(k) ||
        l?.when === 'close' ||
        (c.q ?? []).some((id) => LINE_BY_ID.get(id)?.fact === 'close')
      )
        battle = t;
      prev = x;
    }
    stats.races++;
    stats.cues += cues.length;
    if (verbose)
      console.log(
        `${where}: ${cues.length} lines, ${cues.filter((x) => x.c.p === 0 && OFF.has(cat(x.c.c))).length} off the race`,
      );
  }
// Mostly the race: off-race chat is the seasoning.
const offShare = stats.off / stats.cues;
assert.ok(offShare <= 0.35, `off-race chat is ${(offShare * 100).toFixed(0)}% of what he says`);
assert.ok(
  stats.race / stats.cues >= 0.45,
  `race calls are only ${((stats.race * 100) / stats.cues).toFixed(0)}% of what he says`,
);
if (all)
  assert.ok(
    stats.newLines >= stats.races,
    `the race-calling lines (linesRace.ts) came up only ${stats.newLines} times in ${stats.races} races`,
  );
console.log(
  `Reg context${all ? ' (every written line)' : ''}: ${stats.races} races, ${stats.cues} lines, ${(offShare * 100).toFixed(0)}% off the race, ${((stats.race * 100) / stats.cues).toFixed(0)}% calling it, ${stats.named} said who${all ? `, ${stats.newLines} from linesRace.ts` : ''}`,
);
if (!all)
  execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--no-warnings',
      fileURLToPath(import.meta.url),
      '--all',
      ...(verbose ? ['--verbose'] : []),
    ],
    { stdio: 'inherit' },
  );
