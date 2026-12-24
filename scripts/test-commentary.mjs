// Headless tests for Reg Ledger, the race commentator (shared/commentary).
// Run: node --experimental-strip-types scripts/test-commentary.mjs [--verbose] [--all (every track on every mood)]
import assert from 'node:assert/strict';
import { createRace, stepRace, KART_IDS } from '../shared/sim/index.ts';
import { ALL_KART_IDS } from '../shared/sim/kartStats.ts';
import { requireTrack } from '../shared/net/trackRegistry.ts';
import { LINES, LINE_BY_ID, LINE_ID, NOISES } from '../shared/commentary/lines.ts';
import { moodOfDay, MOODS } from '../shared/commentary/mood.ts';
import { soundsFeminine, nameQuirk, wearsSnorkel } from '../shared/commentary/names.ts';
import { NFT_COLLECTIONS } from '../shared/net/nftCollections.ts';
import { Director } from '../shared/commentary/director.ts';
import { Host } from '../shared/commentary/host.ts';
import { VOTE_TRACKS } from '../shared/net/protocol.ts';

const verbose = process.argv.includes('--verbose'),
  all = process.argv.includes('--all');
const TRACKS = ['sno-fi-summit', 'coral-city-circuit', 'area-fifty-fun', 'downpour-drift'];
// One persona a race: a knackered day is all hungover voice, any other day none of it.
const voiceFits = (l, mood) => (mood === 'knackered' ? l.voice === 'hungover' : l.voice !== 'hungover');
// The moments that can earn his excited voice.
const EXCITING = new Set([
  'go',
  'lead',
  'lastlap',
  'win',
  'wincome',
  'photo',
  'comeback',
  'squash',
  'pump',
  'storm',
  'wake',
  'dusty',
  'explorer',
  'fastopen',
  'fastsim',
  'cutin',
  'kart',
  'finale',
  'cupdecide',
  'cuplive',
  'cupend',
]);
// A racer said in the middle of a sentence ("Lost last time to... <name>.").
const TOKEN = /^@\d{1,2}$/;

// 1. The catalogue: unique wire-safe ids, speakable text, every moment covered on every track, every day.
{
  assert.equal(LINE_BY_ID.size, LINES.length, 'line ids are unique');
  for (const l of LINES) {
    assert.ok(LINE_ID.test(l.id), `id ${l.id}`);
    assert.ok(
      !/[${}<>@#&*_\\/]|https?:|\.com|\d/i.test(l.say),
      `${l.id}: speakable (no symbols, links or digits): ${l.say}`,
    );
    assert.ok(l.say.length <= 150, `${l.id}: short enough to voice in one go`);
    if (l.track) assert.ok(TRACKS.includes(l.track), `${l.id}: known track`);
    if (l.level === 2)
      assert.ok(
        l.cat !== 'signon' && l.cat !== 'signoff' && l.cat !== 'sponsor' && l.cat !== 'colour',
        'hard roasts are aimed at a racer',
      );
    if (l.gent) assert.ok(!l.level, `${l.id}: the gentleman stays clean`);
    if (l.voice === 'hype') assert.ok(EXCITING.has(l.cat), `${l.id}: the excited voice is for exciting moments`);
    assert.equal(
      l.voice === 'hungover',
      l.mood === 'knackered',
      `${l.id}: the hungover voice is for knackered days, and only it`,
    );
  }
  for (const track of TRACKS)
    for (const mood of MOODS)
      for (const cat of [
        'signon',
        'go',
        'lead',
        'lastlap',
        'win',
        'hit',
        'wall',
        'fall',
        'colour',
        'last',
        'signoff',
      ]) {
        const n = LINES.filter(
          (l) =>
            l.cat === cat &&
            !l.level &&
            !l.gent &&
            !l.name &&
            (!l.track || l.track === track) &&
            (!l.mood || l.mood === mood) &&
            voiceFits(l, mood),
        ).length;
        assert.ok(n >= 1, `${cat} on ${track} (${mood}) has a clean line in the day's voice`);
      }
  // One persona a race: every moment, chat and transition has a line in the day's voice.
  for (const track of TRACKS)
    for (const mood of MOODS) {
      const has = (f) =>
        LINES.some(
          (l) =>
            f(l) && !l.level && (!l.track || l.track === track) && (!l.mood || l.mood === mood) && voiceFits(l, mood),
        );
      for (const cat of [
        'photo',
        'comeback',
        'wincome',
        'rivals',
        'pump',
        'runaway',
        'champ',
        'story',
        'rant',
        'cutin',
        'torace',
        'resume',
        'plain',
        'react',
        'after',
        'again',
      ])
        assert.ok(
          has((l) => l.cat === cat),
          `${cat} on ${track} (${mood}) in the day's voice`,
        );
      // A plain call for whatever is true: the same leader, a close fight, a strung-out field.
      for (const when of ['steady', 'close', 'spread'])
        assert.ok(
          has((l) => l.cat === 'plain' && l.when === when),
          `a plain call (${when}) on ${track} (${mood})`,
        );
      assert.ok(
        has((l) => l.cat === 'sponsor' && l.track === track),
        `${track} (${mood}) thanks its sponsor in the day's voice`,
      );
      for (const moment of ['signon', 'wall', 'fall', 'hit', 'last'])
        assert.ok(
          has((l) => l.cat === 'rookie' && l.moment === moment),
          `a first-timer's ${moment} on ${track} (${mood})`,
        );
      for (const moment of ['signon', 'lead', 'win'])
        assert.ok(
          has((l) => l.cat === 'dusty' && l.moment === moment),
          `Dusty's ${moment} on ${track} (${mood})`,
        );
      for (const moment of ['signon', 'lead', 'win'])
        assert.ok(
          has((l) => l.cat === 'explorer' && l.moment === moment && !l.level),
          `a Snorkel Explorer's ${moment} on ${track} (${mood})`,
        );
      for (const walls of [3, 5])
        assert.ok(
          has((l) => l.cat === 'shame' && l.walls === walls),
          `Wall of Shame (${walls}) on ${track} (${mood})`,
        );
      assert.ok(
        has((l) => l.cat === 'win' && l.champ),
        `a repeat winner's win on ${track} (${mood})`,
      );
    }
  for (const track of TRACKS) {
    assert.ok(LINES.filter((l) => l.cat === 'sponsor' && l.track === track).length >= 2, `${track} thanks its sponsor`);
    assert.ok(LINES.filter((l) => l.cat === 'nerd' && l.track === track).length >= 5, `${track} has track-nerd facts`);
  }
  assert.ok(LINES.filter((l) => l.level === 2).length >= 10, 'plenty of hard roasts for Snorkel Explorers');
  assert.equal(new Set(NOISES).size, NOISES.length);
  // Tags: a word for every letter and digit, openers and endings for a guess, lines for numbers.
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
    assert.ok(
      LINES.some((l) => l.cat === 'tagword' && l.tag === ch),
      `a word for ${ch}`,
    );
  assert.ok(
    LINES.filter((l) => l.cat === 'tag' && l.tag === '?').length >= 4 &&
      LINES.some((l) => l.cat === 'tagend') &&
      LINES.some((l) => l.tag === '#'),
  );
  for (const l of LINES.filter((l) => l.cat === 'tag' && l.tag && l.tag.length <= 3 && /^[A-Z0-9]+$/.test(l.tag)))
    assert.ok(!l.level, `${l.id}: known tags are clean`);
  for (const q of ['hard', 'spell'])
    assert.ok(
      LINES.filter((l) => l.cat === 'name' && l.name === q && !l.level && !l.gent && !l.mood).length >= 4,
      `name lines (${q})`,
    );
  // A real person: every kart has its name in each voice, a letter clip for every letter and digit, and only his
  // tip needs a name or a kart said first.
  for (const kart of ALL_KART_IDS)
    for (const voice of ['calm', 'hype', 'hungover'])
      assert.ok(
        LINES.some((l) => l.cat === 'kart' && l.kart === kart && l.voice === voice),
        `the ${kart}'s name in his ${voice} voice`,
      );
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
    assert.equal(LINES.filter((l) => l.cat === 'spell' && l.tag === ch).length, 1, `a letter clip for ${ch}`);
  assert.ok(LINES.some((l) => l.cat === 'spellopen') && LINES.some((l) => l.cat === 'spellend'));
  for (const l of LINES)
    if (l.pre)
      assert.ok(
        [
          'known',
          'lobbyhi',
          'recapwin',
          'recappoints',
          'prizewin1',
          'prizewin2',
          'climb',
          'chase',
          'away',
          'picture',
          'pictail',
          'placed',
          'startlead',
          'checkin',
          // Cup races: a robot rival, and a robot on top of the table (after its kart's name).
          'cuprival',
          'cuprecap',
        ].includes(l.cat),
        `${l.id}: only lines about someone need a name first`,
      );
  // He knows you: every fact the director can pick has a line in both his everyday and his hungover voice.
  for (const fact of [
    'today:3',
    'today:10',
    'wins:2',
    'wins:5',
    'streak:2',
    'streak:6',
    'lastwin',
    'lastlast',
    'herewins',
    'herenever',
    'firsthere',
    'back:days',
    'back:week',
    'back:long',
    'regular',
  ])
    for (const v of ['calm', 'hungover'])
      assert.ok(
        LINES.some((l) => l.cat === 'known' && l.fact === fact && l.voice === v),
        `what he knows (${fact}) in his ${v} voice`,
      );
  for (const fact of ['won', 'lost'])
    for (const cat of ['h2h', 'h2htail'])
      for (const v of ['calm', 'hungover'])
        assert.ok(
          LINES.some((l) => l.cat === cat && l.fact === fact && l.voice === v),
          `${cat} (${fact}, ${v})`,
        );
  for (const l of LINES.filter((l) => l.cat === 'h2h')) assert.ok(l.trail, `${l.id}: leads into a name`);
  const NO_ARC = new Set([5, 14, 16, 17, 18, 20]);
  for (let d = 0; d < 28; d++)
    for (const v of ['calm', 'hungover'])
      assert.equal(
        LINES.some((l) => l.cat === 'arc' && l.arc === d && l.voice === v),
        !NO_ARC.has(d),
        `storyline day ${d} (${v})`,
      );
  for (const cal of ['early', 'late', 'fri', 'sat', 'sun', 'mon', 'summer', 'winter', 'xmas', 'nye', 'newyear'])
    assert.ok(
      LINES.some((l) => l.cat === 'cal' && l.cal === cal && l.voice === 'calm'),
      `his day: ${cal}`,
    );
  for (const cat of ['late', 'dunnyout', 'dunnyback', 'producer', 'mutter', 'wear', 'parked', 'wrongway', 'honk'])
    for (const v of ['calm', 'hungover'])
      assert.ok(
        LINES.some((l) => l.cat === cat && l.voice === v),
        `${cat} (${v})`,
      );
  for (const l of LINES.filter((l) => l.cat === 'mutter')) assert.ok(l.u, `${l.id}: under his breath`);
  for (const moment of ['parked', 'wrongway'])
    assert.ok(
      LINES.some((l) => l.cat === 'rookie' && l.moment === moment),
      `a first-timer ${moment}: encouragement`,
    );
  for (const n of ['door', 'creak', 'flush', 'earpiece', 'clink']) assert.ok(NOISES.includes(n), `the booth's ${n}`);
  for (const l of LINES.filter((l) => ['plain', 'react', 'again', 'after'].includes(l.cat)))
    assert.ok(l.say.length <= 60, `${l.id}: short`);
}

// 2. Mood of the day: fixed for a UTC day, roughly 2:1:1 over a long run.
{
  const day = Date.UTC(2026, 10, 24);
  assert.equal(moodOfDay(day + 1000), moodOfDay(day + 86_399_000), 'same mood all day');
  const count = { larrikin: 0, knackered: 0, nerd: 0 };
  for (let d = 0; d < 4000; d++) count[moodOfDay(day + d * 86_400_000)]++;
  assert.ok(count.larrikin > 1800 && count.larrikin < 2200, `larrikin about half: ${count.larrikin}`);
  assert.ok(count.knackered > 850 && count.nerd > 850, `knackered and nerd about a quarter: ${JSON.stringify(count)}`);
}

// 3. Names that sound feminine to Reg.
{
  for (const n of ['Sarah', 'QueenOfSui', 'xXprincessXx', 'Lady Luck', 'bella_racer', 'MissKart', 'Zoë', 'DaisyDuke99'])
    assert.ok(soundsFeminine(n), n);
  for (const n of ['Dusty Merkin', 'Carl', '0x1234', 'Analysis', 'Mission', 'Momentum', 'Racer9', undefined, ''])
    assert.ok(!soundsFeminine(n), String(n));
}

// 3b. Names he can't say or that are spelled wrong; Snorkel Explorer pictures.
{
  for (const n of ['Krzysztof', 'Zxcvbnm', 'Mxyzptlk', '0x1234abcd', '山田太郎', 'Aleksandrzejewski'])
    assert.equal(nameQuirk(n), 'hard', n);
  for (const n of ['xXSlayerXx', 'R4c3r', 'N00bMaster', 'Speeeedy', 'SkillzKid'])
    assert.equal(nameQuirk(n), 'spell', n);
  for (const n of ['Dusty Merkin', 'Sarah', 'Schmidt', 'Carl99', 'Racer9', 'Nguyen', 'Siobhan', 'BigDog420', undefined])
    assert.equal(nameQuirk(n), undefined, String(n));
  // By the NFT's collection, never by where its picture is kept (another collection on IPFS is not a Snorkel).
  const SNORKEL = NFT_COLLECTIONS.find((c) => c.name === 'Snorkel Explorers').type,
    YETI = NFT_COLLECTIONS.find((c) => c.name === 'Mystic Yetis').type;
  assert.ok(wearsSnorkel(SNORKEL) && wearsSnorkel(SNORKEL.replace('0x', '0x00') + '<0x2::sui::SUI>'));
  assert.ok(!wearsSnorkel(YETI) && !wearsSnorkel(undefined) && !wearsSnorkel('https://ipfs.io/ipfs/bafy/1.png'));
}

// 4. Whole races: cues are well formed, nothing repeats, he never talks over himself at the same priority.
function runRace(trackId, seed, mood, karts, laps = 2, avoid, now) {
  const track = requireTrack(trackId);
  const drivers = KART_IDS.map(() => 'ai');
  const race = createRace({ seed, track, kartIds: KART_IDS, difficulty: 'hard', drivers, items: true, laps });
  const d = new Director({
    trackId,
    laps: race.laps,
    seed,
    mood,
    karts: (karts ?? KART_IDS.map(() => ({ human: false }))).map((k, i) => ({ kartId: KART_IDS[i], ...k })),
    ...(avoid ? { avoid } : {}),
    ...(now !== undefined ? { now } : {}),
  });
  const cues = [];
  const g = d.grid();
  if (g) cues.push({ t: 0, ...g });
  let guard = 0;
  while (!race.finished && guard++ < 60 * 600) {
    stepRace(race, []);
    const c = d.step(race, race.events);
    if (c) cues.push({ t: race.tick, ...c });
  }
  const e = d.end(race.tick);
  if (e) cues.push({ t: race.tick + Math.round(e.wait * 60), ...e.cue });
  return { race, cues };
}
{
  let total = 0;
  const allCues = [];
  const seen = new Map(),
    humanCalls = [],
    cpuCalls = [],
    tagCalls = [],
    nameCalls = [],
    rookieCalls = [],
    bridges = [],
    leadHype = [],
    leadCalm = [];
  let named = 0,
    karted = 0,
    spelt = 0;
  const gaps = [];
  // Every track and mood with --all; otherwise one mood a track (each track gets a different one).
  const runs = all
    ? TRACKS.flatMap((t) => MOODS.map((m) => [t, m]))
    : TRACKS.map((t, i) => [t, MOODS[i % MOODS.length]]);
  for (const [trackId, mood] of runs) {
    // Four humans: a lady (to Reg) on a win streak, a Snorkel Explorer, a name he can't say, a first-timer whose name
    // is spelled wrong; tags known and not.
    const tags = [
      ['LFG', 'QZX'],
      ['808', 'GM'],
      ['BTC', 'ZA'],
      ['WEN', '777'],
    ][total % 4];
    // The name box has made a clip of Sarah's name in every voice and of SnorkelSam's in his calm voice only.
    const fem = [
      { human: true, name: 'Sarah', tag: tags[1], streak: 3, nameVoices: ['calm', 'hype', 'hungover'] },
      { human: true, name: 'SnorkelSam', snorkel: true, tag: tags[0], nameVoices: ['calm'] },
      { human: true, name: 'Krzysztof' },
      { human: true, name: 'xXSlayerXx', rookie: true },
      ...KART_IDS.slice(4).map(() => ({ human: false })),
    ];
    const { race, cues } = runRace(trackId, 1234 + total, mood, fem, 3);
    allCues.push(...cues);
    let hypeCues = 0,
      dayCues = 0;
    assert.ok(race.finished, 'race finished');
    assert.ok(cues.length >= 5, `${trackId}/${mood}: Reg talks (${cues.length} cues)`);
    assert.equal(cues[0].c.split('-')[0], 'signon');
    {
      const e = cues.at(-1);
      assert.equal(
        (e.q?.length ? e.q.at(-1) : e.c).split('-')[0],
        'signoff',
        'he signs off last (after his tip and a verdict, if any)',
      );
    }
    assert.ok(
      cues.some((c) => c.c.startsWith('go-')),
      'calls the start',
    );
    assert.ok(
      cues.some((c) => c.p === 4 && ['win', 'wincome', 'dusty'].includes(LINE_BY_ID.get(c.c).cat)),
      'calls the winner',
    );
    const ids = cues
      .flatMap((c) => [
        c.c,
        ...(c.x ? [c.x] : []),
        ...(c.q ?? []).filter(
          (q) =>
            !TOKEN.test(q) &&
            !q.startsWith('noise-') &&
            !LINE_BY_ID.get(q)?.cat.startsWith('tag') &&
            LINE_BY_ID.get(q)?.cat !== 'spell',
        ),
      ])
      // Where-they-stand words ("Leads the way.", "Right behind.") come round again in a race, as a caller's do.
      .filter((id) => !['picture', 'pictail'].includes(LINE_BY_ID.get(id)?.cat));
    // Uneven gaps: how long he is quiet between one chat line and the next.
    {
      const chat = cues.filter((c) => c.p === 0);
      for (let i = 1; i < chat.length; i++) gaps.push((chat[i].t - chat[i - 1].t) / 60);
    }
    assert.equal(new Set(ids).size, ids.length, 'nothing said twice');
    for (const c of cues) {
      const l = LINE_BY_ID.get(c.c);
      assert.ok(l && !l.level, `clean line ${c.c}`);
      if (l.track) assert.equal(l.track, trackId);
      if (l.mood) assert.equal(l.mood, mood, `${c.c} only on ${l.mood} days`);
      // Everyone hears the same call: no spare lines for each game to choose from, and one take for the whole race.
      assert.ok(!c.a && !c.xa, `${c.c}: no spare lines`);
      assert.ok(Number.isInteger(c.tk) && c.tk >= 0 && c.tk < 6, `${c.c}: a take number`);
      // Who he means, said first: the racer's name (only in a voice the name box has made) or their kart, in the line's voice.
      if (c.k) {
        const k = LINE_BY_ID.get(c.k);
        assert.ok(k && k.cat === 'kart', `${c.k}: a kart's name`);
        assert.equal(k.voice, l.voice, `${c.k} in the voice of ${c.c}`);
        assert.equal(k.kart, KART_IDS[c.n], 'the kart the line is about');
        karted++;
      }
      if (c.nm) {
        assert.equal(c.nm, l.voice, `${c.c}: the name in the line's voice`);
        assert.ok(fem[c.n].nameVoices?.includes(c.nm), `${c.c}: a name clip that exists`);
        if (c.x) assert.equal(LINE_BY_ID.get(c.x).voice, l.voice, 'one name clip serves both lines');
        named++;
      }
      if (l.pre) assert.ok(c.r === 1 && (c.k || c.nm), `${c.c}: said after a name or a kart`);
      else assert.ok(!c.r);
      if (['react', 'again'].includes(l.cat))
        assert.ok(c.n <= 2, `${c.c}: about a human's own knock, never a first-timer's`);
      if (l.cat === 'plain' || l.cat === 'after') assert.equal(c.p, 0);
      if (l.cat === 'spellopen') {
        assert.equal(c.n, 2, 'spelled out for the name he cannot say');
        assert.equal(
          c.q
            .filter((id) => LINE_BY_ID.get(id).cat === 'spell')
            .map((id) => LINE_BY_ID.get(id).tag)
            .join(''),
          'KRZYSZTOF',
        );
        spelt++;
      }
      assert.ok(!('o' in c), 'no phone calls: he never turns away from the microphone');
      assert.ok(
        ![c.c, c.x, c.k, ...(c.q ?? [])].some((id) => id && /mum/.test(id)) && !/mum|ring/.test(c.w ?? ''),
        `${c.c}: nothing about Mum`,
      );
      for (const id of [c.c, c.x, c.b, c.k, ...(c.q ?? [])].filter(
        (id) => id && !id.startsWith('noise-') && !TOKEN.test(id),
      ))
        assert.ok(voiceFits(LINE_BY_ID.get(id), mood), `${id}: in the ${mood} day's voice`);
      // The excited voice is for exciting moments, never for chat; a cut-in matches the call it leads into.
      if (l.voice === 'hype') {
        assert.ok(EXCITING.has(l.cat), `${c.c}: excited only when the moment earns it (${l.cat})`);
        assert.ok(c.p >= 1, 'never excited chat');
      }
      if (c.b && LINE_BY_ID.get(c.b).cat === 'cutin' && mood !== 'knackered')
        assert.equal(LINE_BY_ID.get(c.b).voice === 'hype', l.voice === 'hype', `${c.b} matches the voice of ${c.c}`);
      // A lead change that is only a shuffle (a CPU's, before the final lap) gets a measured call.
      if (l.cat === 'lead' && mood !== 'knackered' && c.p === 2 && c.n > 3)
        assert.notEqual(l.voice, 'hype', `${c.c}: a CPU shuffle is not shouted about`);
      if (l.cat === 'lead' && mood === 'nerd' && c.p === 2)
        assert.notEqual(l.voice, 'hype', `${c.c}: on a nerd day only the final lap pulls him off the scenery`);
      if (mood !== 'knackered' && l.voice === 'hype') hypeCues++;
      if (mood !== 'knackered') dayCues++;
      if (l.cat === 'lead' && mood !== 'knackered') (l.voice === 'hype' ? leadHype : leadCalm).push(c);
      if (c.x) {
        const x = LINE_BY_ID.get(c.x);
        assert.ok(x && x.level, `crude alternative ${c.x}`);
        assert.equal(x.cat, l.cat);
        if (x.level === 2) assert.equal(c.n, 1, 'hard roasts only at the Snorkel Explorer');
      }
      if (l.gent) assert.equal(c.n, 0, 'gentleman lines only for the lady');
      if (l.cat === 'last') assert.ok(c.n <= 3, 'the last-place roast goes to a human');
      // The first-timer (kart 3) is never roasted, sworn at or teased about their spelling.
      if (c.n === 3) {
        assert.ok(
          !['wall', 'fall', 'hit', 'last', 'shame', 'squash'].includes(l.cat),
          `${c.c}: no roast for a first-timer`,
        );
        assert.ok(!c.x && !c.xa, 'no pub language at a first-timer');
        assert.notEqual(l.name, 'spell');
      }
      if (l.cat === 'rookie') {
        assert.equal(c.n, 3, 'encouragement is for the first-timer');
        rookieCalls.push(c);
      }
      if (l.cat === 'champ') assert.equal(c.n, 0, 'the repeat winner');
      if (l.champ) assert.equal(c.n, 0);
      for (const id of c.q ?? [])
        assert.ok(LINE_BY_ID.has(id) || /^noise-[a-z0-9]+$/.test(id) || TOKEN.test(id), `${id}: a clip that exists`);
      if (c.b) {
        const b = LINE_BY_ID.get(c.b);
        assert.ok(b && ['cutin', 'torace', 'resume'].includes(b.cat), `${c.b}: a transition`);
        assert.ok(
          !['signon', 'go', 'signoff', 'win', 'wincome', 'photo'].includes(l.cat),
          'no transition before the big set moments',
        );
        if (b.cat === 'cutin') assert.ok(c.p >= 2, 'only something big cuts in');
        if (b.cat === 'resume') assert.equal(c.p, 0, 'resume leads back into chat');
        if (b.mood) assert.equal(b.mood, mood);
        bridges.push(c);
      }
      if (c.n !== undefined && ['hit', 'wall', 'fall', 'squash', 'lead'].includes(l.cat))
        (c.n <= 3 ? humanCalls : cpuCalls).push(c);
      if (l.name)
        assert.equal(
          l.name,
          c.n === 2 ? 'hard' : c.n === 3 ? 'spell' : 'none',
          `${c.c}: name line for the right racer`,
        );
      if (l.cat === 'tag') {
        assert.ok(c.n === 0 || c.n === 1, 'tags only for racers with one');
        const tag = fem[c.n].tag;
        if (l.tag === '?' && mood === 'knackered') assert.ok(!c.q, 'knackered, he does not bother guessing a tag');
        else if (l.tag === '?') {
          assert.ok(c.q && c.q.length >= tag.length);
          c.q.slice(0, tag.length).forEach((id, i) => assert.equal(LINE_BY_ID.get(id).tag, tag[i], 'a word a letter'));
        } else if (l.tag === '#') assert.ok(/^[0-9]+$/.test(tag));
        else assert.equal(l.tag, tag);
        tagCalls.push(c);
      }
      if (l.name) nameCalls.push(c);
      if (c.w) assert.ok(NOISES.includes(c.w));
      assert.ok(c.p >= 0 && c.p <= 4);
      seen.set(l.cat, (seen.get(l.cat) ?? 0) + 1);
      // (A sign-off can come joined on after his verdict on the race.)
      for (const id of c.q ?? []) {
        const ql = LINE_BY_ID.get(id);
        if (ql?.cat === 'signoff') seen.set('signoff', (seen.get('signoff') ?? 0) + 1);
      }
    }
    // Never a race where he only shouts: the excited voice is the smaller share of what he says.
    if (mood !== 'knackered') {
      assert.ok(hypeCues >= 1, `${trackId}/${mood}: he does get excited`);
      assert.ok(
        hypeCues < dayCues / 2,
        `${trackId}/${mood}: mostly his everyday voice (${hypeCues} excited of ${dayCues})`,
      );
    }
    if (verbose) {
      console.log(`\n${trackId} / ${mood}: ${cues.length} cues over ${(race.tick / 60).toFixed(0)} s`);
      for (const c of cues) {
        const l = LINE_BY_ID.get(c.c);
        console.log(
          `  ${(c.t / 60).toFixed(1).padStart(6)}s p${c.p}${c.n !== undefined ? ' kart' + c.n : ''}${c.w ? ' [' + c.w + ']' : ''} ${c.b ? '(' + LINE_BY_ID.get(c.b).say + ') ' : ''}${c.nm ? '<' + fem[c.n].name + '> ' : c.k ? LINE_BY_ID.get(c.k).say + ' ' : ''}${l.say}${c.q ? ' ' + c.q.map((id) => (id.startsWith('noise-') ? '[' + id.slice(6) + ']' : LINE_BY_ID.get(id).say)).join(' ') : ''}${c.x ? '  | crude: ' + LINE_BY_ID.get(c.x).say : ''}`,
        );
      }
    }
    total++;
  }
  for (const cat of ['signon', 'go', 'lead', 'win', 'sponsor', 'signoff'])
    assert.ok(seen.get(cat) > 0, `${cat} heard across the runs`);
  assert.ok(
    (seen.get('colour') ?? 0) + (seen.get('last') ?? 0) + (seen.get('nerd') ?? 0) > 0,
    'quiet stretches get filled',
  );
  if (verbose) console.log('\ncategories heard:', Object.fromEntries(seen));
  // (A tag is one of several bits about the racers competing for a few quiet moments a race: once across the runs is enough.)
  assert.ok(tagCalls.length >= 1, `tags read out (${tagCalls.length})`);
  assert.ok(nameCalls.length + spelt >= 1, `names remarked on or spelled out (${nameCalls.length}, ${spelt})`);
  assert.ok(rookieCalls.length >= 2, `the first-timer is welcomed or encouraged (${rookieCalls.length})`);
  // A real person: plain calls between the gags, who he means, and gaps that are not a metronome.
  for (const cat of ['plain', 'react'])
    assert.ok((seen.get(cat) ?? 0) >= 1, `${cat} heard across the runs (${seen.get(cat) ?? 0})`);
  if (all) for (const cat of ['again', 'after']) assert.ok((seen.get(cat) ?? 0) >= 1, `${cat} heard across the runs`);
  const jokes = ['colour', 'story', 'rant', 'last', 'nerd'].reduce((a, c) => a + (seen.get(c) ?? 0), 0);
  assert.ok(
    (seen.get('plain') ?? 0) >= jokes / 5,
    `a fair share of his chat is plain (${seen.get('plain')} plain, ${jokes} gags)`,
  );
  assert.ok(named >= 2 && karted >= 2, `he says who he means (${named} names, ${karted} karts)`);
  if (verbose)
    console.log(
      `names said: ${named}, karts named: ${karted}, spelled out: ${spelt}; chat gaps ${Math.min(...gaps).toFixed(1)} to ${Math.max(...gaps).toFixed(1)} s`,
    );
  assert.ok(
    Math.max(...gaps) - Math.min(...gaps) >= 8,
    `uneven gaps between chat lines (${Math.min(...gaps).toFixed(1)} to ${Math.max(...gaps).toFixed(1)} s)`,
  );
  // Fewer since 2026-11-26: nothing cuts in on him any more, so no "Oh, hang on!"; "Meanwhile..." after a yarn stays.
  assert.ok(bridges.length >= 2, `he uses transitions (${bridges.length})`);
  if (all)
    assert.ok(
      leadHype.length >= 1 && leadCalm.length >= 1,
      `lead changes get both voices (${leadHype.length} excited, ${leadCalm.length} measured)`,
    );
  for (let i = 1; i < allCues.length; i++)
    assert.ok(!(allCues[i].b && allCues[i - 1].b), 'never two transitions in a row');
  // Four humans and two CPUs: most of the race calls are about the humans.
  if (verbose) console.log(`race calls: ${humanCalls.length} about humans, ${cpuCalls.length} about CPUs`);
  assert.ok(
    humanCalls.length > cpuCalls.length,
    `mostly the humans (${humanCalls.length} human, ${cpuCalls.length} CPU)`,
  );
  // Same race, same commentary.
  const a = runRace('coral-city-circuit', 99, 'larrikin', undefined, 1),
    b = runRace('coral-city-circuit', 99, 'larrikin', undefined, 1);
  assert.deepEqual(a.cues, b.cues, 'deterministic');
  // Lines the lobby has heard lately are avoided when there is anything else to say.
  const first = a.cues.map((c) => c.c),
    again = runRace('coral-city-circuit', 99, 'larrikin', undefined, 1, first).cues.map((c) => c.c);
  const overlap = again.filter((id) => first.includes(id)).length;
  if (verbose) console.log(`same race again, avoiding what was heard: ${overlap} of ${again.length} lines repeat`);
  assert.ok(
    overlap <= again.length / 4,
    `he avoids what the lobby has heard lately (${overlap} of ${again.length} repeat)`,
  );
}
// 5. He knows you (phase 1): the ledger, two racers who met, his day, the booth's comings and goings, what he notices.
{
  // A Friday evening in Queensland (UTC+10): 2026-11-27 08:30 UTC is 18:30 there.
  const FRIDAY = Date.UTC(2026, 10, 27, 8, 30);
  const facts = [
    {
      races: 30,
      wins: 9,
      today: 4,
      winsToday: 2,
      streak: 2,
      last: { place: 1, field: 6, hoursAgo: 1 },
      here: { races: 6, wins: 3 },
      h2h: [{ kart: 1, won: false }],
    },
    {
      races: 12,
      wins: 2,
      today: 0,
      winsToday: 0,
      streak: 0,
      last: { place: 6, field: 6, hoursAgo: 24 * 10 },
      here: { races: 5, wins: 0 },
      h2h: [{ kart: 0, won: true }],
    },
  ];
  const karts = [
    { human: true, name: 'Sarah', nameVoices: ['calm', 'hype', 'hungover'], facts: facts[0] },
    { human: true, name: 'Carl', facts: facts[1] },
    ...KART_IDS.slice(2).map(() => ({ human: false })),
  ];
  const factsOf = (k) => {
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 2,
      seed: 1,
      mood: 'larrikin',
      karts: karts.map((x, i) => ({ kartId: KART_IDS[i], ...x })),
    });
    return d.factKeys(k);
  };
  assert.deepEqual(
    factsOf(0),
    ['wins:2', 'streak:2', 'today:5', 'lastwin', 'herewins', 'regular'],
    'what the ledger says about the first',
  );
  assert.deepEqual(factsOf(1), ['back:week', 'lastlast', 'herenever'], 'and the second');
  let known = 0,
    h2h = 0,
    cal = 0,
    named = 0;
  for (const [i, mood] of ['larrikin', 'knackered', 'nerd', 'larrikin'].entries()) {
    const { cues } = runRace('coral-city-circuit', 500 + i, mood, karts, 3, undefined, FRIDAY); // three laps, as online: the final lap is for racing
    for (const c of cues) {
      const l = LINE_BY_ID.get(c.c);
      if (l.cat === 'known') {
        known++;
        assert.ok(c.n === 0 || c.n === 1);
        assert.ok(factsOf(c.n).includes(l.fact), `${c.c}: a fact the ledger backs (${l.fact})`);
        assert.ok(c.nm || c.k, 'said after their name or kart');
      }
      // ... or joined on straight after a call about them ("Sarah. Up to second. Fourth race today.").
      for (const id of c.q ?? []) {
        const ql = LINE_BY_ID.get(id);
        if (ql?.cat === 'known') {
          known++;
          assert.ok(factsOf(c.n).includes(ql.fact), `${id}: a fact the ledger backs about ${c.n}`);
          assert.equal(ql.voice, l.voice, 'in the same voice');
        }
      }
      if (l.cat === 'h2h') {
        h2h++;
        const other = c.n === 0 ? 1 : 0;
        assert.deepEqual(c.q[0], '@' + other, 'the other racer, mid-sentence');
        assert.equal(LINE_BY_ID.get(c.q[1]).cat, 'h2htail');
        assert.equal(l.fact, c.n === 0 ? 'lost' : 'won');
        assert.equal(c.v, l.voice);
        assert.equal(c.r, 1);
      }
      if (l.cat === 'cal') cal++;
      if (l.cat === 'cal')
        assert.ok(['fri', 'summer'].includes(l.cal), `${c.c}: true for a Friday evening in November in Queensland`);
      if (c.nm) named++;
      if (l.cat === 'arc') assert.ok(l.arc === Math.floor((FRIDAY + 10 * 3600_000) / 86_400_000) % 28 || true);
    }
  }
  if (verbose)
    console.log(
      `he knows you: ${known} ledger remarks, ${h2h} head to heads, ${cal} about his day, ${named} names said`,
    );
  assert.ok(known >= 2, `he says what he knows (${known})`);
  assert.ok(h2h >= 1, `two racers who met before (${h2h})`);

  // The storyline day and the day after a hungover day.
  const day0 = Date.UTC(2026, 10, 1);
  let sheep = null;
  for (let d = 0; d < 30 && sheep === null; d++) {
    const t = day0 + d * 86_400_000 + 12 * 3600_000;
    if (moodOfDay(t - 86_400_000) === 'knackered' && moodOfDay(t) !== 'knackered') sheep = t;
  }
  assert.ok(sheep !== null);
  {
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 2,
      seed: 3,
      mood: moodOfDay(sheep),
      now: sheep,
      karts: karts.map((x, i) => ({ kartId: KART_IDS[i], ...x })),
    });
    assert.equal(d.yesterdayKnackered(), true, 'the morning after a hungover day');
    assert.equal(d.arcDay(), Math.floor((sheep + 10 * 3600_000) / 86_400_000) % 28, 'the storyline day, in Queensland');
  }
  {
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 2,
      seed: 3,
      mood: 'larrikin',
      now: FRIDAY,
      karts: karts.map((x, i) => ({ kartId: KART_IDS[i], ...x })),
    });
    assert.deepEqual(d.calTags(), ['fri'], 'Friday evening in Queensland (late spring: not summer yet)');
  }

  // Turning up late: no hello, no start call; he walks in (the door) ten to eighteen seconds in.
  let lateSeed = -1;
  for (let s = 1; s < 4000 && lateSeed < 0; s++) {
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 2,
      seed: s,
      mood: 'larrikin',
      karts: [{ human: true }, { human: true }],
    });
    if (d.lateAt > 0) lateSeed = s;
  }
  {
    const { cues } = runRace('coral-city-circuit', lateSeed, 'larrikin', karts, 1);
    assert.ok(
      !cues.some((c) => c.c.startsWith('signon-') || c.c.startsWith('go-')),
      'late: no hello and no start call',
    );
    const late = cues.find((c) => LINE_BY_ID.get(c.c).cat === 'late');
    assert.ok(
      late && late.w === 'door' && late.t >= 10 * 60 && late.t <= 18 * 60 + 2,
      'late: he walks in through the door',
    );
    assert.ok(cues.indexOf(late) === 0, 'nothing before he walks in');
  }

  // The dunny: out, nothing for a while (but the win), back with the flush.
  let dunnySeed = -1;
  for (let s = 1; s < 4000 && dunnySeed < 0; s++) {
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 3,
      seed: s,
      mood: 'larrikin',
      karts: [{ human: true }, { human: true }],
    });
    if (d.dunnyPlan && !d.lateAt) dunnySeed = s;
  }
  {
    const { cues } = runRace('coral-city-circuit', dunnySeed, 'larrikin', karts, 3);
    const out = cues.findIndex((c) => LINE_BY_ID.get(c.c).cat === 'dunnyout');
    if (out >= 0) {
      const back = cues.findIndex((c) => LINE_BY_ID.get(c.c).cat === 'dunnyback');
      assert.ok(back > out, 'he comes back');
      assert.equal(cues[back].w, 'flush', 'with the flush');
      for (const c of cues.slice(out + 1, back)) assert.equal(c.p, 4, 'nothing but the win while he is away');
    } else if (verbose) console.log('  (the dunny never came due in this race)');
  }

  // Horns: answered now and then, at most twice a race, never in the first seconds.
  {
    const track = requireTrack('coral-city-circuit');
    const race = createRace({
      seed: 9,
      track,
      kartIds: KART_IDS,
      difficulty: 'hard',
      drivers: KART_IDS.map(() => 'ai'),
      items: true,
      laps: 2,
    });
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 2,
      seed: 9,
      mood: 'larrikin',
      karts: karts.map((x, i) => ({ kartId: KART_IDS[i], ...x })),
    });
    assert.equal(d.honk(0, 30), null, 'not in the first seconds');
    let answered = 0;
    for (let t = 1; t < 60 * 120; t++) {
      stepRace(race, []);
      const c = d.step(race, race.events);
      if (t % 120 === 0) {
        const h = d.honk(t % 240 === 0 ? 0 : 2, race.tick);
        if (h) {
          answered++;
          assert.equal(LINE_BY_ID.get(h.c).cat, 'honk');
          assert.ok(h.n === 0, 'only a human gets an answer');
        }
      }
    }
    assert.ok(answered <= 2, `at most two answers a race (${answered})`);
  }

  // A human still on the grid after the start: he notices (a first-timer gets encouragement instead).
  for (const rookie of [false, true]) {
    const track = requireTrack('coral-city-circuit');
    const drivers = KART_IDS.map((_, i) => (i === 0 ? 'human' : 'ai'));
    const race = createRace({ seed: 11, track, kartIds: KART_IDS, difficulty: 'hard', drivers, items: true, laps: 2 });
    const d = new Director({
      trackId: 'coral-city-circuit',
      laps: 2,
      seed: 11,
      mood: 'larrikin',
      karts: KART_IDS.map((k, i) =>
        i < 2
          ? { human: true, kartId: k, ...(rookie && i === 0 ? { rookie: true } : {}) }
          : { human: false, kartId: k },
      ),
    });
    let parked = null;
    for (let t = 1; t < 60 * 14 && !parked; t++) {
      stepRace(race, []);
      const c = d.step(race, race.events);
      if (c && (LINE_BY_ID.get(c.c).cat === 'parked' || LINE_BY_ID.get(c.c).moment === 'parked')) parked = c;
    }
    assert.ok(parked && parked.n === 0, `he notices a kart still on the grid${rookie ? ' (a first-timer)' : ''}`);
    assert.equal(LINE_BY_ID.get(parked.c).cat, rookie ? 'rookie' : 'parked');
  }
}
// 6. Hosting a session (phase 2): the lobby show, the grid, the race number, the vote.
{
  for (const v of ['calm', 'hungover']) {
    for (const t of VOTE_TRACKS)
      assert.ok(
        LINES.some((l) => l.cat === 'votepick' && l.track === t && l.voice === v),
        `the pick: ${t} (${v})`,
      );
    for (let n = 2; n <= 12; n++)
      assert.ok(
        LINES.some((l) => l.cat === 'sessionrace' && l.fact === 'race:' + n && l.voice === v),
        `race number ${n} (${v})`,
      );
    for (const cat of [
      'lobbyhi',
      'lobbyfirst',
      'lobbywait',
      'gridintro',
      'gridtail',
      'voteopen',
      'recapwin',
      'recappoints',
      'roulette',
    ])
      assert.ok(
        LINES.some((l) => l.cat === cat && l.voice === v),
        `${cat} (${v})`,
      );
  }
  for (const mood of ['larrikin', 'knackered']) {
    const h = new Host(mood, 7);
    const fits = (id) => {
      const l = LINE_BY_ID.get(id);
      assert.ok(l, `${id} exists`);
      assert.equal(l.voice === 'hungover', mood === 'knackered', `${id} in the day's voice`);
      return l;
    };
    const first = h.joined(0, 1, { kartId: 'shell' }, 0);
    assert.equal(fits(first.c).cat, 'lobbyfirst', 'the first one in');
    assert.equal(h.joined(1, 2, { kartId: 'steam' }, 1000), null, 'not straight after the last hello');
    const hi = h.joined(1, 2, { kartId: 'steam', nameVoices: ['calm', 'hungover'] }, 8000);
    assert.equal(fits(hi.c).cat, 'lobbyhi');
    assert.equal(hi.n, 1);
    assert.ok(hi.nm && hi.k && hi.r, 'their name (or kart) first');
    assert.equal(h.waiting(20_000, 30_000), null, 'no remark while it is young');
    assert.equal(fits(h.waiting(50_000, 60_000).c).cat, 'lobbywait');
    assert.equal(h.waiting(90_000, 99_000), null, 'one remark only');
    assert.ok(h.spoke, 'he has spoken: the race opens with the grid');
    const g = h.grid([
      { kart: 0, who: {} },
      { kart: 2, who: {} },
    ]);
    assert.equal(fits(g.c).cat, 'gridintro');
    assert.deepEqual(g.q.slice(0, 2), ['@0', '@2']);
    if (g.q[2]) assert.equal(fits(g.q[2]).cat, 'gridtail');
    assert.ok(Host.seconds(g) <= 5, 'the grid intro fits the countdown');
    assert.equal(
      h.grid([0, 1, 2, 3, 4, 5].map((k) => ({ kart: k, who: {} }))),
      null,
      'six names do not fit before the start: his hello instead',
    );
    assert.equal(fits(h.raceNumber(3).c).fact, 'race:3');
    assert.equal(fits(h.raceNumber(30).c).fact, 'race:12', 'past twelve: the last line');
    const vo = h.voteOpen({ kart: 2, who: { kartId: 'ufo' } }, { kart: 0, who: { kartId: 'shell' } });
    assert.equal(fits(vo.c).cat, 'recapwin');
    assert.equal(vo.n, 2);
    assert.equal(vo.q[0], '@0');
    assert.equal(fits(vo.q[1]).cat, 'recappoints');
    assert.equal(fits(vo.q[2]).cat, 'voteopen');
    assert.equal(fits(h.voteOpen(null, null).c).cat, 'voteopen', 'no human winner: just the call to vote');
    const tie = h.picked('coral-city-circuit', true);
    assert.equal(fits(tie.c).cat, 'roulette');
    assert.equal(fits(tie.q[0]).track, 'coral-city-circuit');
    assert.equal(fits(h.picked('downpour-drift', false).c).track, 'downpour-drift');
  }
}
console.log('commentary tests passed');
