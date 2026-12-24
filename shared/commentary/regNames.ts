// never seen before"). Names can't be recorded ahead, so a name is voiced the first time it shows up: the race server
// puts it on a list in the release database, the name box (scripts/reg-voice/name_box.py, on the laptop and, when it is
// on, the PC) voices it in his three voices and uploads the clips, and every game in a lobby fetches the clips for its
// racers. .
//
// A name is only ever handed to the voice engine as words to pronounce; it can never change what he says.
// The database side (clip keys, the name box's list) is in shared/progression/regStore.ts.
import { nameQuirk } from './names.ts';
import type { Voice } from './lines.ts';

/** His three voices, and the letter each has on the wire (PlayerCard.nv). */
export const NAME_VOICES: readonly Voice[] = ['calm', 'hype', 'hungover'];
export const VOICE_LETTER: Record<Voice, string> = { calm: 'c', hype: 'h', hungover: 'k' };
/** A name clip's key: the first 16 hex digits of the SHA-256 of the spoken name, lower case. */
export const NAME_KEY = /^[0-9a-f]{16}$/;
/** Longest spoken name he will have a go at (characters). */
export const SPOKEN_MAX = 28;

/** The voices in a PlayerCard.nv string ("chk" is all three). */
export function voicesOf(nv: string | undefined): Voice[] {
  return NAME_VOICES.filter((v) => !!nv?.includes(VOICE_LETTER[v]));
}
/** The PlayerCard.nv string for these voices. */
export function nvOf(voices: readonly Voice[]): string {
  return NAME_VOICES.filter((v) => voices.includes(v))
    .map((v) => VOICE_LETTER[v])
    .join('');
}

/** Digits read as letters in a name spelled on purpose (R4c3r is Racer). */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };
/** Short titles said in full. */
const TITLE: Record<string, string> = {
  mr: 'Mister',
  mrs: 'Missus',
  dr: 'Doctor',
  st: 'Saint',
  sgt: 'Sergeant',
  capt: 'Captain',
  lt: 'Lieutenant',
};
/** Respellings so the voice says it right (the same ones his lines use, scripts/reg-lines.mjs). */
const SAY: [RegExp, string][] = [
  [/\bSui\b/gi, 'Swee'],
  [/\bReg\b/gi, 'Redge'],
  [/\bLofi\b/gi, 'Low-fye'],
  [/\bYeti\b/gi, 'Yetti'],
];

/**
 * What he says for a display name, or undefined when he won't attempt it (a wallet address, another alphabet, a jumble:
 * those keep his "Nope, I'm calling him mate" lines). Words are split (DustyMerkin, dusty_merkin), a name spelled on
 * purpose is tidied (xXSlayerXx is Slayer, R4c3r is Racer, Speeeedy is Speedy) and numbers are dropped (BigDog420 is
 * Big Dog), the way a commentator would read a handle.
 */
export function spokenName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const raw = name.normalize('NFKC').trim();
  if (!raw || /^0x[0-9a-f]{4,}/i.test(raw)) return undefined;
  const quirk = nameQuirk(raw);
  if (quirk === 'hard') return undefined;
  let s = raw.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  if (/[^\x00-\x7f]/.test(s.replace(/[^\p{L}]/gu, ''))) return undefined;
  // xX...Xx wrappers.
  s = s.replace(/^[xX]+(?=[A-Z0-9_])|(?<=[a-z0-9_])[xX]+$/g, '');
  // Leet digits inside a word, only for a name spelled on purpose.
  if (quirk === 'spell')
    s = s.replace(/(?<=[a-z])[0134578]+(?=[a-z])|(?<=[a-z]{2})[0134578]\b/gi, (d) =>
      [...d].map((c) => LEET[c]).join(''),
    );
  // Words: camel case, digits, punctuation.
  s = s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[0-9]+/g, ' ')
    .replace(/[^A-Za-z' -]+/g, ' ');
  // Stretched letters: three or more of a letter become two.
  s = s.replace(/([a-z])\1{2,}/gi, '$1$1');
  s = s
    .replace(/\s+/g, ' ')
    .replace(/^[' -]+|[' -]+$/g, '')
    .trim();
  if (s.replace(/[^A-Za-z]/g, '').length < 2 || s.length > SPOKEN_MAX) return undefined;
  // A word in capitals is said as a word unless it is short enough to be letters (SUI is said "Swee"; JD is "J D").
  s = s
    .split(' ')
    .map(
      (w) =>
        TITLE[w.toLowerCase()] ??
        (/^[A-Z]{2,3}$/.test(w) && !/[AEIOU]/.test(w)
          ? w.split('').join(' ')
          : w.length > 3 && w === w.toUpperCase()
            ? w[0] + w.slice(1).toLowerCase()
            : w === w.toLowerCase()
              ? w[0].toUpperCase() + w.slice(1)
              : w),
    )
    .join(' ');
  for (const [re, to] of SAY) s = s.replace(re, to);
  return s;
}
