// scripts/test-profile.mjs. Shared with the race server, which runs it on every name it shows in an online game.
//
// Tiers:
//   A  slurs, sexual violence, anything sexual about children, hate groups, telling people to kill
//      themselves: always blocked.
//   R  impersonation of staff, the game or the chain: reserved.
// Short stems match whole words only, so Scunthorpe, class, Sussex, assassin and cocktail all pass.

export const NAME_MIN = 3,
  NAME_MAX = 16,
  PLATE_MAX = 3;

const ch = (n: number) => String.fromCharCode(n);
/** C0/C1 controls, zero-width and direction marks, line/paragraph separators, word joiners, BOM. */
const CONTROL = new RegExp(
  '[\\x00-\\x1f\\x7f-\\x9f' +
    ch(0x200b) +
    '-' +
    ch(0x200f) +
    ch(0x2028) +
    '-' +
    ch(0x202e) +
    ch(0x2060) +
    '-' +
    ch(0x206f) +
    ch(0xfeff) +
    ']',
  'g',
);
/** NFKC, strip control and zero-width characters, collapse spaces, trim. */
export function normalizeText(s: string): string {
  return s.normalize('NFKC').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
}

// Lists are stored lightly obscured (reversed) so the source does not read as a word list.
const r = (s: string) => s.split(',').map((w) => [...w].reverse().join(''));
/** Tier A, matched anywhere inside the squashed text. */
const A_ANYWHERE = r(
  'reggin,aggin,toggaf,ynnart,elihpodep,elihpodeap,reltihlieh,liehgeis,flesruoyllik,nropdlihc,retselom,kcabtew',
);
/** Tier A, whole words only (too short to match safely inside other words). */
const A_WORDS = r(
  'gaf,sgaf,ekik,sekik,cips,scips,knihc,sknihc,nooc,snooc,koog,skoog,drater,sdrater,dedrater,epar,depar,tsipar,gnipar,izan,sizan,kkk,88hh,8841,sisi,syk',
);
/** Reserved: staff, the game, the chain, and names a player could hide behind. */
const RESERVED = [
  'admin',
  'administrator',
  'mod',
  'moderator',
  'official',
  'support',
  'system',
  'staff',
  'dev',
  'developer',
  'suikart',
  'sui kart',
  'tapdrop',
  'mysten',
  'mystenlabs',
  'suifoundation',
  'sui foundation',
  'sui',
  'cpu',
  'guest',
  'anthropic',
  'server',
  'racer',
  'you',
];

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '9': 'g',
  '(': 'c',
  '€': 'e',
  '£': 'l',
};
/** Lower-case, strip accents, undo letter swaps. Keeps word breaks. */
function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[0-9!|@$+€£(]/g, (c) => LEET[c] ?? c);
}
/** A word as typed, and with stretched letters (3 or more) cut to one and to two: "shiiit", "asss". */
function variants(w: string): string[] {
  return [...new Set([w, w.replace(/(.)\1{2,}/g, '$1'), w.replace(/(.)\1{2,}/g, '$1$1')])];
}

export type NameCheck = { ok: true; value: string } | { ok: false; reason: string };
export const OWNER_NAMES: readonly string[] = ['tapdrop'];
export type NameOpts = { /** The admin wallet: OWNER_NAMES are allowed. */ owner?: boolean };

function badWords(text: string): 'A' | null {
  const f = fold(text);
  // The whole name with separators removed catches "f u c k" and "s.h.i.t"; words catch the short ones.
  const whole = variants(f.replace(/[^a-z]/g, ''));
  const ws = f
    .split(/[^a-z]+/)
    .filter(Boolean)
    .flatMap(variants);
  const anywhere = (l: string[]) => l.some((b) => whole.some((v) => v.includes(fold(b))));
  const word = (l: string[]) =>
    l.some((b) => {
      const fb = fold(b);
      return ws.some((w) => w === fb) || whole.some((v) => v === fb);
    });
  if (anywhere(A_ANYWHERE) || word(A_WORDS)) return 'A';
  return null;
}

export function checkName(raw: string, opts: NameOpts = {}): NameCheck {
  const v = normalizeText(raw);
  // Chinese, Japanese and Korean names are often two characters.
  const cjk = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(v);
  if ([...v].length < (cjk ? 2 : NAME_MIN)) return { ok: false, reason: `At least ${NAME_MIN} characters.` };
  if (v.length > NAME_MAX) return { ok: false, reason: `At most ${NAME_MAX} characters.` };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.\-]*$/u.test(v))
    return { ok: false, reason: 'Letters, numbers, spaces, _ - and . only, starting with a letter or number.' };
  if (!/[\p{L}]/u.test(v)) return { ok: false, reason: 'Use at least one letter.' };
  if (/0x[0-9a-f]{4,}/i.test(v)) return { ok: false, reason: 'Names can’t look like a wallet address.' };
  const f = fold(v)
      .replace(/[^a-z ]/g, '')
      .trim(),
    sq = f.replace(/ /g, '');
  if (
    RESERVED.some((x) => {
      if (opts.owner && OWNER_NAMES.includes(x)) return false;
      const fx = fold(x).replace(/ /g, '');
      return f === x || sq === fx || (fx.length >= 6 && sq.includes(fx));
    })
  )
    return { ok: false, reason: 'That name is reserved.' };
  const bad = badWords(v);
  if (bad) return { ok: false, reason: 'Please pick a different name.' };
  return { ok: true, value: v };
}
/**
 * A number plate: up to three letters or digits, in any mix. All digits is fine ("808"), and so is nothing at
 * all. Only the always-blocked words are refused; the name rules about length, letters and reserved names do
 * not apply to a plate.
 */
export function checkPlate(raw: string): NameCheck {
  const v = normalizeText(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PLATE_MAX);
  // A plate of digits is a number, not a word in disguise.
  if (v && !/^[0-9]+$/.test(v) && badWords(v)) return { ok: false, reason: 'That plate is not allowed.' };
  return { ok: true, value: v };
}
export function nameTier(raw: string): 'A' | 'R' | 'ok' {
  const v = normalizeText(raw);
  const c = checkName(v.length < NAME_MIN ? v + 'xxx' : v);
  if (c.ok) return 'ok';
  const t = badWords(v);
  if (t) return t;
  return c.reason === 'That name is reserved.' ? 'R' : 'ok';
}

/**
 * A display name a client sent to a race server, through the name filter: the cleaned name, or undefined when
 * there was none or it is refused (the screens then show the short wallet address).
 */
export function displayName(raw: string | undefined, opts: NameOpts = {}): string | undefined {
  if (raw === undefined) return undefined;
  const n = checkName(raw, opts);
  return n.ok ? n.value : undefined;
}

/** A readable default name from the address, that passes the name rules: what a profile is called until its owner picks. */
export function defaultName(address: string): string {
  const hex = address.replace(/^0x/, '');
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    const n = 'Racer-' + hex.slice(i, i + 4).toUpperCase();
    if (checkName(n).ok) return n;
  }
  return 'Racer';
}
/**
 * What two usernames share when they read as the same name: spaces dropped, capitals A-Z lowered ("Dusty Merkin" and
 * "dustymerkin"). One wallet holds a key at a time (the server's `usernames` table). Kept this plain so the
 * database can work out the same key for the names saved before the table existed (migrations/0012).
 */
export function nameKey(name: string): string {
  return normalizeText(name)
    .replace(/ /g, '')
    .replace(/[A-Z]/g, (c) => c.toLowerCase());
}
