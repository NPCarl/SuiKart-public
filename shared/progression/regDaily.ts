// Reg Ledger's nightly writers' room.
//
// Each night (1 am in Hawaii, 11:00 UTC) the game site's Worker:
//  1. reads the UTC day just gone from the release ledger and turns it into a fact sheet about each player who played:
//     their online races, their Single Player races, the cups they finished, a first win, a fastest lap, a rivalry
//     fact has a subject wallet, and the line is said straight after that racer's name clip.
//  3. checks every line in code: speakable, the right length, nothing on the phrasebook's never list, no money talk,
//     and every number it says is a number on that fact. Lines that fail are dropped.
//  4. stores the rest (reg_daily) in both his everyday and hungover voices: a line waits for the next time its player
// The PC's box voices them; the race server and the cup races offer a player's lines until they have heard one.
import { regHeard, regName, type RegDb } from './regStore.ts';
import type { Voice } from '../commentary/lines.ts';

/** One fact for the writer. `subject`: a wallet (never shown to the model). `numbers`: what the line may say, in words. */
export type DailyFact = {
  id: string;
  kind: string;
  text: string;
  subject?: string;
  track?: string;
  numbers: Record<string, number>;
};
export type DailyLine = { fact: string; say: string };
export const TRACK_NAMES: Record<string, string> = {
  'sno-fi-summit': 'Sno-Fi Summit',
  'coral-city-circuit': 'Coral City',
  'area-fifty-fun': 'Area Fifty-Fun',
  'downpour-drift': 'Downpour Drift',
};
/** A fact's share of the lines, a player's, and the night's. */
const PER_FACT = 2,
  PER_PLAYER = 4,
  MAX_LINES = 120;
/** Players a writer call is about (so the answer stays inside the token limit). */
const BATCH = 6;
/** How long a player's lines wait for them (ms). */
export const DAILY_KEEP_MS = 7 * 86_400_000;

// ---------------------------------------------------------------- numbers in words
const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** 0 to 999 in words, the way he says them ("twenty-three", "a hundred and four"). */
export function numberWords(n: number): string {
  n = Math.round(n);
  if (n < 0) return 'minus ' + numberWords(-n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
  if (n < 1000)
    return (
      (Math.floor(n / 100) === 1 ? 'a hundred' : ONES[Math.floor(n / 100)] + ' hundred') +
      (n % 100 ? ' and ' + numberWords(n % 100) : '')
    );
  return 'a lot';
}
/** Every number word a line uses, as numbers (twenty-three is 23; a bare "a hundred" is 100). Ordinals count too. */
export function numbersIn(say: string): number[] {
  const ORD: Record<string, number> = {
    first: 1,
    second: 2,
    third: 3,
    fourth: 4,
    fifth: 5,
    sixth: 6,
    seventh: 7,
    eighth: 8,
    ninth: 9,
    tenth: 10,
    eleventh: 11,
    twelfth: 12,
  };
  const words = say
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out: number[] = [];
  for (const w of words) {
    if (w in ORD) {
      out.push(ORD[w]);
      continue;
    }
    const parts = w.split('-');
    const val = (p: string) => {
      const o = ONES.indexOf(p);
      if (o >= 0) return o;
      const t = TENS.indexOf(p);
      return t >= 2 ? t * 10 : -1;
    };
    if (parts.length === 2 && val(parts[0]) >= 20 && val(parts[1]) > 0 && val(parts[1]) < 10) {
      out.push(val(parts[0]) + val(parts[1]));
      continue;
    }
    const v = val(w);
    if (v >= 0 && w !== 'zero') out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------- the fact sheet
type Row = Record<string, number | string | null>;
const all = async (db: RegDb, sql: string, ...v: unknown[]) =>
  (
    await db
      .prepare(sql)
      .bind(...v)
      .all<Row>()
  ).results;

/** The cups as he says them (src/cups/cups.ts; "HODL" said as a word). */
export const CUP_NAMES: Record<string, string> = {
  hodl: 'Hodl Cup',
  bull: 'Bull Cup',
  moon: 'Moon Cup',
  margin: 'Margin Call Cup',
  pump: 'Pump Cup',
};
const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
const ordinal = (n: number) => ORDINALS[n] ?? numberWords(n);
const plural = (n: number, one: string, many = one + 's') => `${numberWords(n)} ${n === 1 ? one : many}`;
/** The most players written about a night, and the facts kept for each (the most telling first). */
export const MAX_PLAYERS = 30,
  FACTS_PER_PLAYER = 3;

export async function factSheet(db: RegDb, day: string): Promise<DailyFact[]> {
  type Player = { address: string; score: number; facts: Omit<DailyFact, 'id'>[] };
  const players = new Map<string, Player>();
  const of = (address: string) => {
    let p = players.get(address);
    if (!p) players.set(address, (p = { address, score: 0, facts: [] }));
    return p;
  };
  const online = await all(
    db,
    'SELECT address,COUNT(*) races,SUM(place=1) wins,SUM(place<=3) podiums,MIN(place) best FROM race_entries WHERE day=? AND counted=1 GROUP BY address',
    day,
  );
  const topWins = Math.max(0, ...online.map((r) => Number(r.wins))),
    topRaces = Math.max(0, ...online.map((r) => Number(r.races)));
  // The cups first: the biggest news a Single Player day has (at most two cups a player).
  let cups: Row[] = [];
  try {
    cups = await all(db, 'SELECT address,cup,place,perfect FROM cup_results WHERE day=? ORDER BY place,at DESC', day);
  } catch {
    /* the cup_results table is not there yet (migration 0014): no cup facts */
  }
  for (const c of cups) {
    const p = of(String(c.address)),
      place = Number(c.place),
      name = CUP_NAMES[String(c.cup)];
    if (!name || place < 1 || p.facts.filter((f) => f.kind === 'cup').length >= 2) continue;
    const prize = place === 1 ? 'the gold trophy' : place === 2 ? 'silver' : place === 3 ? 'bronze' : 'no trophy';
    p.score += 4;
    p.facts.push({
      kind: 'cup',
      subject: p.address,
      text:
        `This racer finished the ${name} in ${ordinal(place)} place on the table, so ${prize}` +
        (Number(c.perfect) ? ', and won all four races.' : '.'),
      numbers: { place, ...(Number(c.perfect) ? { races: 4 } : {}) },
    });
  }
  // A first ever online win.
  const firsts = await all(
    db,
    `SELECT DISTINCT e.address FROM race_entries e WHERE e.day=? AND e.counted=1 AND e.place=1
  AND NOT EXISTS (SELECT 1 FROM race_entries p WHERE p.address=e.address AND p.counted=1 AND p.place=1 AND p.ended_at<e.ended_at)`,
    day,
  );
  for (const f of firsts)
    of(String(f.address)).facts.push({
      kind: 'firstwin',
      subject: String(f.address),
      text: 'This racer won an online race for the very first time.',
      numbers: {},
    });
  // The fastest online lap on each track (lap ticks at 60 a second).
  const laps = await all(
    db,
    'SELECT track,address,MIN(best_lap) lap FROM race_entries WHERE day=? AND counted=1 AND best_lap IS NOT NULL GROUP BY track',
    day,
  );
  for (const l of laps) {
    const s = Math.round(Number(l.lap) / 60);
    const p = of(String(l.address));
    // One fast lap a player: their day matters more than a second track.
    if (s < 10 || s > 300 || p.facts.some((f) => f.kind === 'fastlap')) continue;
    p.facts.push({
      kind: 'fastlap',
      subject: String(l.address),
      text: `This racer set the fastest online lap of the day at ${TRACK_NAMES[String(l.track)] ?? l.track}: ${numberWords(s)} seconds.`,
      numbers: { seconds: s },
    });
  }
  // Their online day: races, wins, podiums, their best finish, and whether they topped anyone.
  for (const r of online) {
    const p = of(String(r.address)),
      races = Number(r.races),
      wins = Number(r.wins),
      podiums = Number(r.podiums),
      best = Number(r.best);
    p.score += races * 2;
    const bits = [`This racer raced ${plural(races, 'online race')}`];
    if (wins) bits.push(`won ${numberWords(wins)}`);
    else if (races >= 5) bits.push('and did not win once');
    else bits.push(`and finished ${ordinal(best)} at best`);
    if (podiums > wins && podiums >= 2) bits.push(`with ${numberWords(podiums)} podiums in all`);
    let text = bits.join(', ') + '.';
    if (wins >= 2 && wins === topWins) text += ' Nobody won more online.';
    else if (races >= 6 && races === topRaces) text += ' Nobody raced more online.';
    p.facts.push({
      kind: 'online',
      subject: p.address,
      text,
      numbers: { races, ...(wins ? { wins } : { best }), ...(podiums > wins && podiums >= 2 ? { podiums } : {}) },
    });
  }
  // Their Single Player day: races, wins, tracks, and the falls and quits worth a dig.
  const solo = await all(
    db,
    `SELECT address,COUNT(*) races,SUM(outcome='finished' AND place=1) wins,COUNT(DISTINCT track) tracks,
  SUM(falls) falls,SUM(outcome IN ('quit','restart')) quits FROM solo_races WHERE day=? AND address IS NOT NULL GROUP BY address`,
    day,
  ).catch(() => [] as Row[]);
  for (const r of solo) {
    const races = Number(r.races);
    if (races < 2) continue;
    const p = of(String(r.address)),
      wins = Number(r.wins),
      tracks = Number(r.tracks),
      falls = Number(r.falls),
      quits = Number(r.quits);
    p.score += races;
    const numbers: Record<string, number> = { races };
    let text = `This racer played ${plural(races, 'Single Player race')}`;
    if (tracks >= 2) {
      text += ` across ${numberWords(tracks)} tracks`;
      numbers.tracks = tracks;
    }
    text += wins ? ` and won ${numberWords(wins)}.` : ' and did not win one.';
    if (wins) numbers.wins = wins;
    if (falls >= 4) {
      text += ` Fell off the track ${plural(falls, 'time')}.`;
      numbers.falls = falls;
    }
    if (quits >= 3) {
      text += ` Quit or restarted ${plural(quits, 'race')}.`;
      numbers.quits = quits;
    }
    p.facts.push({ kind: 'solo', subject: p.address, text, numbers });
  }
  // Each player's sharpest rivalry: the other racer they met most online, and the score.
  const pairs = await all(
    db,
    `SELECT a.address aa,b.address bb,COUNT(*) n,SUM(a.place<b.place) aw FROM race_entries a JOIN race_entries b ON b.race_id=a.race_id AND a.address<b.address
  WHERE a.day=? AND a.counted=1 AND b.counted=1 GROUP BY a.address,b.address HAVING COUNT(*)>=3 ORDER BY n DESC`,
    day,
  );
  const rivalled = new Set<string>();
  for (const pr of pairs) {
    const met = Number(pr.n),
      aw = Number(pr.aw),
      bw = met - aw;
    for (const [me, mine, theirs] of [
      [String(pr.aa), aw, bw],
      [String(pr.bb), bw, aw],
    ] as const) {
      if (rivalled.has(me) || !players.has(me)) continue;
      rivalled.add(me);
      of(me).facts.push({
        kind: 'rivalry',
        subject: me,
        text: `This racer met the same rival ${plural(met, 'time')} online; this racer finished ahead ${plural(mine, 'time')}, the rival ${plural(theirs, 'time')}.`,
        numbers: { met, ahead: mine, behind: theirs },
      });
    }
  }
  // The busiest players first; for each, the most telling facts (a cup, a first win, a fast lap, then the day).
  const RANK: Record<string, number> = { cup: 0, firstwin: 1, fastlap: 2, online: 3, solo: 4, rivalry: 5 };
  const facts: DailyFact[] = [];
  let n = 0;
  for (const p of [...players.values()]
    .filter((p) => p.facts.length)
    .sort((a, b) => b.score - a.score || (a.address < b.address ? -1 : 1))
    .slice(0, MAX_PLAYERS))
    for (const f of p.facts.sort((a, b) => RANK[a.kind] - RANK[b.kind]).slice(0, FACTS_PER_PLAYER))
      facts.push({ id: 'f' + ++n, ...f });
  return facts;
}

// ---------------------------------------------------------------- the writer
/** Who Reg is, for the writer (from the character sheet and the phrasebook). */
export const REG_BRIEF = `You write lines for Reg Ledger, the race commentator in SuiKart, an online kart racing game.
Reg is a washed-up kart racer from outback Queensland who calls races from a booth and would rather be at the pub.
He is cheeky, dry, warm underneath; he talks like a mate at the bar, not a TV presenter. He loves an
underdog, is proud of new racers, and misses racing. Running gags: the pub (the Liquidated Arms), free beer,
his mullet, his old crash (he waved to the crowd on the last lap and hit the only wall).

Rules for every line:
- One or two short sentences, 4 to 22 words, spoken out loud. Plain Australian English, no hashtags, no emoji.
- Never use a person's name or any name for a racer. Every line is about "this racer" and is said straight after the
  racer's name, so start as if their name was just said ("Won five last time out. Greedy.").
- No "he", "she", "they" or "you" for the racer: the same line is heard in a crowd online and by the racer alone in a
  cup. Talk about what they did, not who they are.
- Only use the numbers given on the fact, written in words exactly as given. No other numbers, no digits.
- Never: slurs, jokes about bodies, gender, race, religion, nationality or disability, anything sexual, drink-driving,
  telling anyone to drink, real people or real commentators, buying, selling, prices or tokens.
- No swearing at all (not even bloody or bugger) and nothing crude. Never mention his mum. Roast the driving, never the person. Be kind about first wins.
- The line is heard the next time this racer plays, which may be days later: say "last time out", "last session" or
  "the other day", never "yesterday", "last night" or "today".
- Make it personal and specific to what this racer did: tease the falls and the quits, cheer the wins and trophies.`;

/** The JSON shape the writer must return. */
export const WRITER_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: { fact: { type: 'string' }, say: { type: 'string' } },
        required: ['fact', 'say'],
      },
    },
  },
  required: ['lines'],
};

/** The writer's message: a few players' facts (each player numbered, never named), two lines a fact. */
export function writerMessages(facts: readonly DailyFact[]) {
  const who = new Map<string, number>();
  const sheet = facts.map((f) => {
    if (f.subject && !who.has(f.subject)) who.set(f.subject, who.size + 1);
    return {
      id: f.id,
      about: f.subject ? `racer ${who.get(f.subject)}` : 'the whole game',
      fact: f.text,
      ...(f.track ? { track: TRACK_NAMES[f.track] ?? f.track } : {}),
    };
  });
  return [
    { role: 'system', content: REG_BRIEF },
    {
      role: 'user',
      content: `What these racers did the last time they played:\n${JSON.stringify(sheet, null, 1)}\n\nWrite ${PER_FACT} different lines for each fact. Return JSON: {"lines":[{"fact":"f1","say":"..."}]}.`,
    },
  ];
}

// ---------------------------------------------------------------- the checker
const NEVER =
  /\b(buy|sell|selling|buying|invest\w*|price[sd]?|profit|financial|moon(ing)?(?!\s+cup)|pump(ing)?\s+it|token|coin|drunk\s+driv\w*|drink\s+and\s+drive|retard\w*|fag\w*|nigg\w*|spastic|tranny|rape\w*|kill\s+yourself|suicid\w*|cunt|fuck\w*|shit\w*|bloody|bugger\w*|hell|piss\w*|arse\w*|bastard\w*|crap\w*|damn\w*|bollocks|dill|mum|mother|wank\w*|dick\w*|cock\w*|pussy|bitch\w*|slut|whore)\b/i;
/** Whether the writer's line can go to air for this fact (null) or why not. */
export function checkLine(say: string, fact: DailyFact, names: readonly string[] = []): string | null {
  const s = say.trim();
  if (s.length < 12 || s.length > 150) return 'length';
  if (/[${}<>@#&*_\\/|~^=+[\]]|https?:|\.com|\d/i.test(s)) return 'symbols';
  if (/[^\x20-\x7e’‘]/.test(s)) return 'characters';
  const words = s.split(/\s+/).length;
  if (words < 4 || words > 26) return 'words';
  if (NEVER.test(s)) return 'never';
  for (const n of names) if (n.length >= 3 && s.toLowerCase().includes(n.toLowerCase())) return 'name';
  const allowed = new Set(Object.values(fact.numbers));
  // "one" as a word ("one rival", "this one") is not a count: only checked when it is not on the fact.
  for (const n of numbersIn(s)) if (!allowed.has(n) && !(n === 1 && /\bone\b/i.test(s))) return 'number';
  return null;
}

// ---------------------------------------------------------------- a night's work
/** The AI binding's little interface (so tests can stand one in). */
export type Writer = { run(model: string, input: unknown): Promise<unknown> };
export const WRITER_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
/**
 * The voices the lines are made in. A player's line waits for them up to a week, across days of every mood, so it is
 * made in both his everyday and his hungover voice (cups only ever use the everyday one).
 */
export function dailyVoices(_now: number): Voice[] {
  return ['calm', 'hungover'];
}
export function parseWriter(out: unknown): DailyLine[] {
  let v: unknown = out;
  if (v && typeof v === 'object' && 'response' in (v as object)) v = (v as { response: unknown }).response;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v.slice(v.indexOf('{'), v.lastIndexOf('}') + 1));
    } catch {
      return [];
    }
  }
  const lines = (v as { lines?: unknown })?.lines;
  return Array.isArray(lines)
    ? lines.filter((l): l is DailyLine => !!l && typeof l.fact === 'string' && typeof l.say === 'string')
    : [];
}
export async function writeNight(
  db: RegDb,
  ai: Writer,
  day: string,
  now: number,
): Promise<{ facts: number; kept: number; dropped: Record<string, number>; players?: number; skipped?: string }> {
  const facts = await factSheet(db, day);
  const subjects = [...new Set(facts.flatMap((f) => (f.subject ? [f.subject] : [])))];
  if (!facts.length)
    return { facts: 0, kept: 0, dropped: {}, skipped: 'a quiet day (nobody played enough for a line)' };
  // Their names: kept out of the lines, and put on the name box's list so he can say them next time.
  const names = new Set<string>();
  for (const r of await all(db, 'SELECT DISTINCT name FROM race_entries WHERE day=? AND name IS NOT NULL', day))
    names.add(String(r.name));
  for (const a of subjects) {
    const row = await db
      .prepare("SELECT json_extract(data,'$.identity.name') name FROM profiles WHERE address=?")
      .bind(a)
      .first<{ name: string | null }>()
      .catch(() => null);
    if (typeof row?.name === 'string' && row.name.trim()) names.add(row.name.trim());
  }
  for (const n of names) await regName(db, n, now).catch(() => null);
  const dropped: Record<string, number> = {};
  const drop = (why: string) => (dropped[why] = (dropped[why] ?? 0) + 1);
  const perFact = new Map<string, number>(),
    perPlayer = new Map<string, number>(),
    seen = new Set<string>(),
    keep: { fact: DailyFact; say: string }[] = [];
  // A few players a call, so each answer stays well inside the writer's token limit.
  for (let i = 0; i < subjects.length && keep.length < MAX_LINES; i += BATCH) {
    const group = new Set(subjects.slice(i, i + BATCH));
    const batch = facts.filter((f) => f.subject && group.has(f.subject));
    let out: unknown = null;
    try {
      out = await ai.run(WRITER_MODEL, {
        messages: writerMessages(batch),
        max_tokens: 2600,
        temperature: 0.9,
        response_format: { type: 'json_schema', json_schema: WRITER_SCHEMA },
      });
    } catch {
      drop('writer');
      continue;
    }
    for (const l of parseWriter(out)) {
      const fact = batch.find((f) => f.id === l.fact);
      const say = l.say.trim().replace(/\s+/g, ' ').replace(/[‘’]/g, "'");
      const who = fact?.subject ?? '';
      const why = !fact
        ? 'fact'
        : seen.has(say.toLowerCase())
          ? 'repeat'
          : (perFact.get(l.fact) ?? 0) >= PER_FACT || (perPlayer.get(who) ?? 0) >= PER_PLAYER
            ? 'extra'
            : /\b(you|your|he|she|his|her|him|they|them|their)\b/i.test(say)
              ? 'pronoun'
              : /\b(yesterday|last night|tonight|today)\b/i.test(say)
                ? 'when'
                : checkLine(say, fact, [...names]);
      if (why) {
        drop(why);
        continue;
      }
      seen.add(say.toLowerCase());
      perFact.set(l.fact, (perFact.get(l.fact) ?? 0) + 1);
      perPlayer.set(who, (perPlayer.get(who) ?? 0) + 1);
      keep.push({ fact: fact!, say });
      if (keep.length >= MAX_LINES) break;
    }
  }
  await db.prepare('DELETE FROM reg_daily WHERE day=?').bind(day).run();
  const voices = dailyVoices(now);
  let i = 0;
  for (const k of keep) {
    i++;
    for (const voice of voices) {
      const id = `d-${day.replace(/-/g, '')}-${i}${voice === 'hungover' ? '-k' : ''}`;
      await db
        .prepare('INSERT INTO reg_daily(id,day,voice,say,kind,subject,track,created) VALUES(?,?,?,?,?,?,?,?)')
        .bind(id, day, voice, k.say, k.fact.kind, k.fact.subject ?? null, null, now)
        .run();
    }
  }
  return { facts: facts.length, kept: keep.length, dropped, players: subjects.length };
}

// ---------------------------------------------------------------- after the writing
/** The night box's list: lines with no clip, or (for the PC) not made by the PC. */
export async function dailyQueue(
  db: RegDb,
  engine: 'pt' | 'vox',
  limit: number,
  now: number,
): Promise<{ id: string; say: string; voice: Voice }[]> {
  const rows = await all(
    db,
    `SELECT id,say,voice FROM reg_daily WHERE blocked=0 AND ${engine === 'vox' ? "(eng IS NULL OR eng<>'vox')" : 'mp3 IS NULL'} AND created>? ORDER BY created DESC,id LIMIT ?`,
    now - 3 * 86_400_000,
    Math.max(1, Math.min(50, limit)),
  );
  return rows.map((r) => ({ id: String(r.id), say: String(r.say), voice: String(r.voice) as Voice }));
}
export async function dailyPut(
  db: RegDb,
  id: string,
  engine: 'pt' | 'vox',
  mp3: ArrayBuffer,
  now: number,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT eng,blocked FROM reg_daily WHERE id=?')
    .bind(id)
    .first<{ eng: string | null; blocked: number }>();
  if (!row || Number(row.blocked) || (engine === 'pt' && row.eng === 'vox')) return false;
  await db.prepare('UPDATE reg_daily SET mp3=?,eng=?,made=? WHERE id=?').bind(mp3, engine, now, id).run();
  return true;
}
export async function dailyClip(db: RegDb, id: string): Promise<ArrayBuffer | null> {
  const row = await db
    .prepare('SELECT mp3,blocked FROM reg_daily WHERE id=?')
    .bind(id)
    .first<{ mp3: ArrayBuffer | number[] | null; blocked: number }>();
  if (!row || Number(row.blocked) || !row.mp3) return null;
  return row.mp3 instanceof ArrayBuffer ? row.mp3 : new Uint8Array(row.mp3).buffer;
}
/** A line's id without its voice (`d-20261130-4-k` is `d-20261130-4`): hearing it in one voice uses it up in both. */
export const dailyBase = (id: string) => id.replace(/-k$/, '');

export async function dailyFor(
  db: RegDb,
  addresses: readonly string[],
  trackId: string,
  now: number,
): Promise<{ id: string; voice: Voice; subject?: string }[]> {
  if (!addresses.length) return [];
  const rows = await all(
    db,
    `SELECT id,day,voice,subject,track,created FROM reg_daily WHERE blocked=0 AND mp3 IS NOT NULL AND created>?
  AND (subject IS NULL OR subject IN (${addresses.map(() => '?').join(',')})) ORDER BY created DESC,id`,
    now - DAILY_KEEP_MS,
    ...addresses,
  );
  const heard = await regHeard(db, addresses).catch(() => [] as string[]);
  const used = new Set(heard.map(dailyBase));
  // Each racer's newest night only: "last time out" is about the last time they played.
  const newest = new Map<string, string>();
  for (const r of rows) if (r.subject && !newest.has(String(r.subject))) newest.set(String(r.subject), String(r.day));
  return rows
    .filter((r) =>
      r.subject
        ? newest.get(String(r.subject)) === String(r.day) && !used.has(dailyBase(String(r.id)))
        : Number(r.created) > now - 30 * 3_600_000 && (!r.track || r.track === trackId),
    )
    .map((r) => ({
      id: String(r.id),
      voice: String(r.voice) as Voice,
      ...(r.subject ? { subject: String(r.subject) } : {}),
    }));
}
/** A player's waiting lines for a cup race: his everyday voice only (the hungover one is Multiplayer only). */
export async function dailyForCup(db: RegDb, address: string, now: number): Promise<string[]> {
  return (await dailyFor(db, [address], '', now)).filter((d) => d.subject && d.voice === 'calm').map((d) => d.id);
}
export async function dailyOverview(db: RegDb, limit = 120) {
  return (
    await all(
      db,
      'SELECT id,day,voice,say,kind,subject,track,created,eng,made,blocked FROM reg_daily ORDER BY created DESC,id LIMIT ?',
      Math.max(1, Math.min(400, limit)),
    )
  ).map((r) => ({
    id: String(r.id),
    day: String(r.day),
    voice: String(r.voice),
    say: String(r.say),
    kind: String(r.kind),
    subject: r.subject ? String(r.subject) : null,
    track: r.track ? String(r.track) : null,
    eng: r.eng ? String(r.eng) : null,
    blocked: Number(r.blocked) === 1,
  }));
}
export async function dailyBlock(db: RegDb, id: string, blocked: boolean): Promise<void> {
  await db
    .prepare('UPDATE reg_daily SET blocked=? WHERE id=?')
    .bind(blocked ? 1 : 0, id)
    .run();
}
