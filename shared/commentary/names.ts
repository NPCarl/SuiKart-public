// whether or not the racer is a woman). A guess from the display name only; nothing else about the player is used.
import { isSnorkelType } from '../net/nftCollections.ts';

const NAMES = new Set(
  (
    'abby abigail ada addison adele adriana agnes aimee aisha alana alexa alexandra alice alicia alina alison ' +
    'allie alyssa amanda amber amelia amy ana anastasia andrea angel angela angelina anita ann anna annabelle anne annie april ' +
    'aria ariana ariel ashley astrid aubrey audrey aurora ava barbara beatrice becky bella belle beth betty bianca bonnie ' +
    'brenda bridget brittany brooke caitlin camila candy cara carla carmen carol caroline cassandra cassie catherine cathy ' +
    'charlotte chelsea cherry chloe christina cindy claire clara claudia coco cora courtney crystal daisy daniela daphne ' +
    'debbie diana dolly donna dora dorothy eleanor elena eliza elizabeth ella ellie elsa emily emma erica erin esme esther eva ' +
    'eve evelyn faith fiona flora florence frida gabriela gemma georgia gigi gina ginger grace gwen hailey hannah harper ' +
    'hazel heather heidi helen hermione holly hope isabel isabella ivy jade jane janet jasmine jean jenna jennifer jenny ' +
    'jess jessica jill joan jolene josephine joy julia julie june kara karen kate katie kayla kelly kim kimberly kira kitty ' +
    'lana laura lauren layla leah lena lexi lily linda lisa liz lola lorraine lucy luna lydia mabel madeline madison maggie ' +
    'maria marie marilyn martha mary maya megan melissa mia michelle mila millie mimi mira miranda molly monica nadia nancy ' +
    'naomi natalie natasha nicole nina nora olivia paige pam pamela patricia paula peggy penny phoebe pippa polly poppy ' +
    'priya queenie rachel rebecca rihanna rita rose rosie ruby ruth sabrina sadie sally samantha sandra sara sarah sasha ' +
    'scarlett selena serena sharon sheila shirley sienna sofia sophia sophie stella stephanie sue summer susan suzy sydney ' +
    'tamara tara taylor tess tiffany tina trixie valentina vanessa vera veronica victoria violet wendy willow yasmin yuki zara zoe'
  ).split(' '),
);
/** Words that read feminine anywhere in a name (long enough not to turn up inside other words). */
const WORDS =
  /(queen|princess|ladies|girl|gurl|madam|duchess|empress|goddess|barbie|mommy|momma|sister|mermaid|fairy|kitten|sweetie|darling)/;
/** Short ones count only as a whole word. */
const SHORT = new Set('lady miss mrs ms diva babe baby mama mom sis wife bride honey belle bella hun'.split(' '));

/** True when a display name sounds feminine to Reg. */
export function soundsFeminine(name: string | undefined): boolean {
  if (!name) return false;
  const s = name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  if (WORDS.test(s)) return true;
  // Any word of the name (split on spaces, digits and punctuation, and on camel case in the original) that is a known name.
  const parts = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z]+/);
  return parts.some((p) => p.length > 1 && (NAMES.has(p) || SHORT.has(p)));
}

export function wearsSnorkel(nftType: string | undefined): boolean {
  return isSnorkelType(nftType);
}

export type NameQuirk = 'hard' | 'spell';
/** Spellings on purpose: numbers for letters, xX wrappers, stretched letters, the usual shortcuts. */
const SPELL = /(kool|kwik|skillz|boyz|gurl|thicc|sk8|h8|luv|bois|pwn|n00b|noob|gr8|l33t|leet|xtreme|rekt|tha\b|da\b)/i;

export function nameQuirk(name: string | undefined): NameQuirk | undefined {
  if (!name) return undefined;
  const raw = name.trim();
  if (raw.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return undefined;
  if (/^0x[0-9a-f]{4,}/i.test(raw)) return 'hard';
  // Another alphabet: Reg reads only the one.
  const plain = raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (/\p{L}/u.test(plain) && !/[a-z]/i.test(plain)) return 'hard';
  if (
    /[a-z][0134578][a-z]/i.test(plain) ||
    (/[a-z]{2}[0134578]\b/i.test(plain) && /[0134578][a-z]/i.test(plain)) ||
    /^x+X|Xx+$|^xx|xx$/.test(plain) ||
    /([a-z])\1\1/i.test(plain) ||
    SPELL.test(plain)
  )
    return 'spell';
  const words = plain
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  for (const w of words) {
    if (w.length >= 15) return 'hard';
    const clusters = w.match(/[^aeiouy]{3,}/g) ?? [];
    if (clusters.some((c) => c.length >= 5)) return 'hard';
    if (clusters.length >= 2 && clusters.some((c) => /[zxqjwkv]/.test(c))) return 'hard';
    if (w.length >= 6 && !/[aeiouy]/.test(w)) return 'hard';
  }
  return undefined;
}
