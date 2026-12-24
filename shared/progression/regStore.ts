// Reg Ledger's memory in the release database (D1, migrations/0007_reg_names.sql): his clips of players' names and
// the lines each wallet has heard lately. Used by the race server (race-worker/src/raceRoom.ts) and the game site's
// Worker (worker/reg.ts)..
import { NAME_VOICES, VOICE_LETTER, spokenName } from '../commentary/regNames.ts';
import type { Voice } from '../commentary/lines.ts';

/** The clip key for a spoken name (the same name, however it was typed, is one clip). */
export async function nameKey(spoken: string): Promise<string> {
  const bytes = new TextEncoder().encode(
    spoken
      .toLowerCase()
      .replace(/[^a-z ]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The little of D1 this needs (so the Node tests can pass a stand-in). */
export type RegDb = {
  prepare(sql: string): {
    bind(...v: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      run(): Promise<unknown>;
    };
  };
};
/** Lines remembered for each wallet. */
export const HEARD_MAX = 400;

/** The PlayerCard.nv string for a row: which voices have a clip. */
function nvOfRow(r: Record<string, unknown>): string {
  return NAME_VOICES.filter((v) => Number(r[v]) === 1)
    .map((v) => VOICE_LETTER[v])
    .join('');
}

/**
 * His clips of a display name: the key and the voices there are ('' while the name box has not made them yet). A name
 * he has never seen goes on the name box's list. Null: a name he won't attempt, or one that is blocked.
 */
export async function regName(db: RegDb, name: string, now: number): Promise<{ key: string; nv: string } | null> {
  const say = spokenName(name);
  if (!say) return null;
  const key = await nameKey(say);
  const row = await db
    .prepare(
      'SELECT calm IS NOT NULL calm,hype IS NOT NULL hype,hungover IS NOT NULL hungover,blocked,seen FROM reg_names WHERE key=?',
    )
    .bind(key)
    .first();
  if (!row) {
    await db
      .prepare('INSERT OR IGNORE INTO reg_names(key,say,name,asked,seen) VALUES(?,?,?,?,?)')
      .bind(key, say, name.slice(0, 40), now, now)
      .run();
    return { key, nv: '' };
  }
  if (Number(row.blocked)) return null;
  // Remember when it was last seen (at most once a day), so old names can be cleared out one day.
  if (now - Number(row.seen) > 86_400_000)
    await db.prepare('UPDATE reg_names SET seen=? WHERE key=?').bind(now, key).run();
  return { key, nv: nvOfRow(row) };
}

/** The lines these wallets have heard lately, all together. */
export async function regHeard(db: RegDb, addresses: readonly string[]): Promise<string[]> {
  if (!addresses.length) return [];
  const rows = await db
    .prepare(`SELECT ids FROM reg_heard WHERE address IN (${addresses.map(() => '?').join(',')})`)
    .bind(...addresses)
    .all<{ ids: string }>();
  return [...new Set(rows.results.flatMap((r) => r.ids.split(',').filter(Boolean)))];
}

/** Adds what he said in a race to each wallet's list (newest last, the oldest dropped past HEARD_MAX). */
export async function regSaid(
  db: RegDb,
  addresses: readonly string[],
  ids: readonly string[],
  now: number,
): Promise<void> {
  if (!ids.length) return;
  for (const a of addresses) {
    const row = await db.prepare('SELECT ids FROM reg_heard WHERE address=?').bind(a).first<{ ids: string }>();
    const old = (row?.ids ?? '').split(',').filter((x) => x && !ids.includes(x));
    const next = [...old, ...ids].slice(-HEARD_MAX).join(',');
    await db
      .prepare(
        'INSERT INTO reg_heard(address,ids,at) VALUES(?,?,?) ON CONFLICT(address) DO UPDATE SET ids=excluded.ids,at=excluded.at',
      )
      .bind(a, next, now)
      .run();
  }
}

/** The name box's list: names with a clip missing (the laptop), or with any clip not yet made by the PC ('vox'). */
export async function regQueue(
  db: RegDb,
  engine: 'pt' | 'vox',
  limit: number,
): Promise<{ key: string; say: string; voices: Voice[] }[]> {
  const missing = NAME_VOICES.map((v) => `${v} IS NULL`).join(' OR ');
  const notVox = NAME_VOICES.map((v) => `${v}_eng IS NOT 'vox'`).join(' OR ');
  const rows = await db
    .prepare(
      `SELECT key,say,${NAME_VOICES.map((v) => `${v} IS NULL ${v}_none,${v}_eng`).join(',')} FROM reg_names
  WHERE blocked=0 AND (${engine === 'vox' ? notVox : missing}) ORDER BY (${missing}) DESC, asked LIMIT ?`,
    )
    .bind(Math.max(1, Math.min(50, limit)))
    .all();
  return rows.results.map((r) => ({
    key: String(r.key),
    say: String(r.say),
    voices: NAME_VOICES.filter((v) => Number(r[`${v}_none`]) === 1 || (engine === 'vox' && r[`${v}_eng`] !== 'vox')),
  }));
}

/** Stores one clip from the name box. A clip from the laptop never replaces one the PC made. False: nothing stored. */
export async function regPut(
  db: RegDb,
  key: string,
  voice: Voice,
  engine: 'pt' | 'vox',
  mp3: ArrayBuffer,
  now: number,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT ${voice}_eng eng,blocked FROM reg_names WHERE key=?`)
    .bind(key)
    .first<{ eng: string | null; blocked: number }>();
  if (!row || Number(row.blocked) || (engine === 'pt' && row.eng === 'vox')) return false;
  await db
    .prepare(`UPDATE reg_names SET ${voice}=?,${voice}_eng=?,made=? WHERE key=?`)
    .bind(mp3, engine, now, key)
    .run();
  return true;
}

/** One clip, for a game. */
export async function regClip(db: RegDb, key: string, voice: Voice): Promise<ArrayBuffer | null> {
  const row = await db
    .prepare(`SELECT ${voice} clip,blocked FROM reg_names WHERE key=?`)
    .bind(key)
    .first<{ clip: ArrayBuffer | number[] | null; blocked: number }>();
  if (!row || Number(row.blocked) || !row.clip) return null;
  return row.clip instanceof ArrayBuffer ? row.clip : new Uint8Array(row.clip).buffer;
}

/** The owner blocks (or unblocks) a name: by the name as typed, or by its key. Returns the key, or null. */
export async function regBlock(db: RegDb, nameOrKey: string, blocked: boolean, now: number): Promise<string | null> {
  let key = /^[0-9a-f]{16}$/.test(nameOrKey) ? nameOrKey : null;
  if (!key) {
    const say = spokenName(nameOrKey);
    if (!say) return null;
    key = await nameKey(say);
    await db
      .prepare('INSERT OR IGNORE INTO reg_names(key,say,name,asked,seen) VALUES(?,?,?,?,?)')
      .bind(key, say, nameOrKey.slice(0, 40), now, now)
      .run();
  }
  await db
    .prepare('UPDATE reg_names SET blocked=? WHERE key=?')
    .bind(blocked ? 1 : 0, key)
    .run();
  return key;
}

export type RegSettings = { off: boolean; mood?: 'larrikin' | 'knackered' | 'nerd' };
const MOODS = ['larrikin', 'knackered', 'nerd'] as const;
export async function regSettings(db: RegDb): Promise<RegSettings> {
  const rows = (
    await db
      .prepare("SELECT key,value FROM settings WHERE key IN ('reg_off','reg_mood')")
      .bind()
      .all<{ key: string; value: string }>()
  ).results;
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const mood = get('reg_mood');
  return {
    off: get('reg_off') === '1',
    ...((MOODS as readonly string[]).includes(mood ?? '') ? { mood: mood as RegSettings['mood'] } : {}),
  };
}
export async function setRegSettings(db: RegDb, s: { off?: boolean; mood?: string | null }): Promise<void> {
  const put = (k: string, v: string | null) =>
    v === null
      ? db.prepare('DELETE FROM settings WHERE key=?').bind(k).run()
      : db
          .prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
          .bind(k, v)
          .run();
  if (s.off !== undefined) await put('reg_off', s.off ? '1' : null);
  if (s.mood !== undefined)
    await put('reg_mood', s.mood && (MOODS as readonly string[]).includes(s.mood) ? s.mood : null);
}
/** A name box looked at its list (at most once a minute is written). */
export async function regBoxSeen(db: RegDb, engine: 'pt' | 'vox', now: number): Promise<void> {
  const k = 'reg_box_' + engine;
  const row = await db.prepare('SELECT value FROM settings WHERE key=?').bind(k).first<{ value: string }>();
  if (row && now - Number(row.value) < 60_000) return;
  await db
    .prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(k, String(now))
    .run();
}
export type RegNameRow = {
  key: string;
  say: string;
  name: string;
  asked: number;
  seen: number;
  made: number | null;
  blocked: boolean;
  /** For each voice: 'pt' made by the laptop, 'vox' by the PC, null not yet. */
  voices: Record<'calm' | 'hype' | 'hungover', 'pt' | 'vox' | null>;
};
export async function regOverview(
  db: RegDb,
  limit = 60,
): Promise<RegSettings & { boxes: { pt: number | null; vox: number | null }; waiting: number; names: RegNameRow[] }> {
  const s = await regSettings(db);
  const boxes = (
    await db
      .prepare("SELECT key,value FROM settings WHERE key IN ('reg_box_pt','reg_box_vox')")
      .bind()
      .all<{ key: string; value: string }>()
  ).results;
  const box = (e: string) => {
    const v = boxes.find((r) => r.key === 'reg_box_' + e)?.value;
    return v ? Number(v) : null;
  };
  const waiting = Number(
    (
      await db
        .prepare(
          'SELECT COUNT(*) n FROM reg_names WHERE blocked=0 AND (calm IS NULL OR hype IS NULL OR hungover IS NULL)',
        )
        .bind()
        .first<{ n: number }>()
    )?.n ?? 0,
  );
  const rows = (
    await db
      .prepare(
        'SELECT key,say,name,asked,seen,made,blocked,calm_eng,hype_eng,hungover_eng FROM reg_names ORDER BY seen DESC LIMIT ?',
      )
      .bind(Math.max(1, Math.min(200, limit)))
      .all()
  ).results;
  const eng = (v: unknown) => (v === 'pt' || v === 'vox' ? v : null);
  return {
    ...s,
    boxes: { pt: box('pt'), vox: box('vox') },
    waiting,
    names: rows.map((r) => ({
      key: String(r.key),
      say: String(r.say),
      name: String(r.name),
      asked: Number(r.asked),
      seen: Number(r.seen),
      made: r.made === null ? null : Number(r.made),
      blocked: Number(r.blocked) === 1,
      voices: { calm: eng(r.calm_eng), hype: eng(r.hype_eng), hungover: eng(r.hungover_eng) },
    })),
  };
}

// ---------------------------------------------------------------- what Reg knows about each racer (phase 1)
/**
 * A wallet's record in the ledger (counted online races only), as Reg uses it. `h2h`: the last counted race this wallet
 * shared with each other wallet asked about, and whether this one finished ahead.
 */
export type LedgerFacts = {
  races: number;
  wins: number;
  today: number;
  winsToday: number;
  streak: number;
  last?: { place: number; field: number; hoursAgo: number };
  here: { races: number; wins: number };
  h2h: { address: string; won: boolean }[];
};

/** What the ledger says about these wallets, for a race on `trackId` (three queries, a few rows each). */
export async function regFacts(
  db: RegDb,
  addresses: readonly string[],
  trackId: string,
  now: number,
): Promise<Record<string, LedgerFacts>> {
  const out: Record<string, LedgerFacts> = {};
  if (!addresses.length) return out;
  const inList = addresses.map(() => '?').join(',');
  const today = new Date(now).toISOString().slice(0, 10);
  for (const a of addresses)
    out[a] = { races: 0, wins: 0, today: 0, winsToday: 0, streak: 0, here: { races: 0, wins: 0 }, h2h: [] };
  const totals = await db
    .prepare(
      `SELECT address,COUNT(*) races,SUM(place=1) wins,SUM(day=?) today,SUM(day=? AND place=1) wins_today,
  SUM(track=?) here,SUM(track=? AND place=1) here_wins FROM race_entries WHERE counted=1 AND address IN (${inList}) GROUP BY address`,
    )
    .bind(today, today, trackId, trackId, ...addresses)
    .all<Record<string, number | string>>();
  for (const r of totals.results) {
    const f = out[String(r.address)];
    if (!f) continue;
    f.races = Number(r.races);
    f.wins = Number(r.wins ?? 0);
    f.today = Number(r.today ?? 0);
    f.winsToday = Number(r.wins_today ?? 0);
    f.here = { races: Number(r.here ?? 0), wins: Number(r.here_wins ?? 0) };
  }
  // The last ten races of each: the latest result and the current winning streak.
  const recent = await db
    .prepare(
      `SELECT address,place,ended_at,karts FROM (SELECT e.address,e.place,e.ended_at,r.karts,
  ROW_NUMBER() OVER (PARTITION BY e.address ORDER BY e.ended_at DESC) n FROM race_entries e JOIN races r ON r.race_id=e.race_id
  WHERE e.counted=1 AND e.address IN (${inList})) WHERE n<=10 ORDER BY address,ended_at DESC`,
    )
    .bind(...addresses)
    .all<Record<string, number | string>>();
  for (const r of recent.results) {
    const f = out[String(r.address)];
    if (!f) continue;
    if (!f.last) {
      f.last = {
        place: Number(r.place),
        field: Number(r.karts),
        hoursAgo: Math.max(0, (now - Number(r.ended_at)) / 3_600_000),
      };
      f.streak = Number(r.place) === 1 ? 1 : 0;
      (f as { open?: boolean }).open = f.streak === 1;
    } else if ((f as { open?: boolean }).open) {
      if (Number(r.place) === 1) f.streak++;
      else (f as { open?: boolean }).open = false;
    }
  }
  for (const f of Object.values(out)) delete (f as { open?: boolean }).open;
  // Head to head: the latest race each pair shared.
  if (addresses.length >= 2) {
    const pairs = await db
      .prepare(
        `SELECT a.address aa,b.address bb,a.place ap,b.place bp FROM race_entries a JOIN race_entries b ON b.race_id=a.race_id AND b.address<>a.address
   WHERE a.counted=1 AND b.counted=1 AND a.address IN (${inList}) AND b.address IN (${inList}) ORDER BY a.ended_at DESC LIMIT 60`,
      )
      .bind(...addresses, ...addresses)
      .all<Record<string, number | string>>();
    for (const r of pairs.results) {
      const f = out[String(r.aa)];
      if (!f || f.h2h.some((h) => h.address === String(r.bb))) continue;
      f.h2h.push({ address: String(r.bb), won: Number(r.ap) < Number(r.bp) });
    }
  }
  return out;
}
