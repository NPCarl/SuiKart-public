// Reg Ledger's lines as JSON, for the voice box (scripts/reg-voice/render.py): every line id, the reference clip
// (mood voice) to copy and the text to speak. The spoken text is the caption with a few words respelled so the
// voice model says them right (Sui is "swee"). Run: node --experimental-strip-types scripts/reg-lines.mjs
import { LINES, NOISES } from '../shared/commentary/lines.ts';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const LETTER = {
  A: 'Ay',
  B: 'Bee',
  C: 'See',
  D: 'Dee',
  E: 'Ee',
  F: 'Eff',
  G: 'Gee',
  H: 'Aitch',
  I: 'Eye',
  J: 'Jay',
  K: 'Kay',
  L: 'Ell',
  M: 'Em',
  N: 'En',
  O: 'Oh',
  P: 'Pee',
  Q: 'Queue',
  R: 'Ar',
  S: 'Ess',
  T: 'Tee',
  U: 'You',
  V: 'Vee',
  W: 'Double-you',
  X: 'Ex',
  Y: 'Why',
  Z: 'Zed',
};
const SPOKEN = [
  [/\bGm\b/g, 'Gee Em'],
  [
    /\b[A-Z](?: [A-Z]){1,3}\b/g,
    (m) =>
      m
        .split(' ')
        .map((c) => LETTER[c])
        .join(', '),
  ],
  [/\bG'day\b/g, 'Gidday'],
  [/\bg'day\b/g, 'gidday'],
  [/\bReg\b/g, 'Redge'],
  [/\bYetis?\b/g, (m) => (m.endsWith('s') ? 'Yettis' : 'Yetti')],
  [/\bLofi\b/g, 'Low-fye'],
  [/\bSuiPump\b/g, 'Swee Pump'],
  [/\bSuiCart\b/g, 'Swee Cart'],
  [/\bCardboardillac\b/g, 'Cardboardillack'],
  [/\bSui\b/g, 'Swee'],
  [/\bSUI\b/g, 'Swee'],
  [/\bTapDrop\b/g, 'Tap Drop'],
  [/\bAlienz\b/g, 'Aliens'],
  [/\bFUD\b/g, 'fudd'],
  [/\bschooner\b/gi, (m) => (m[0] === 'S' ? 'Skooner' : 'skooner')],
];
export const spoken = (say) => SPOKEN.reduce((s, [re, to]) => s.replace(re, to), say);
/** A letter he spells a name out with ('spell' lines): the letter's name, so the voice does not read "A." as a word. */
const letter = (l) => (l.cat === 'spell' && LETTER[l.tag] ? LETTER[l.tag] + '.' : null);

export const TAKES = 3;
const common = (() => {
  try {
    return readFileSync(fileURLToPath(new URL('./reg-voice/common.txt', import.meta.url)), 'utf8')
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
})();
const ids = new Set(LINES.map((l) => l.id));

/** A line that leads into a name is voiced trailing off ("Lost last time to..."), so the name follows naturally. */
const trail = (l) => (l.trail ? spoken(l.say).replace(/[.!?]*$/, '...') : null);
const one = (l) => ({
  id: l.id,
  voice: l.voice,
  say: letter(l) ?? trail(l) ?? spoken(l.say),
  text: l.say,
  cat: l.cat,
  ...(l.cat === 'nerd' || l.cat === 'sponsor' ? { awe: true } : {}),
});
// The extra takes go through the voice box, the checker and the review page as lines of their own ("lead-1.t2").
const extra = common
  .filter((id) => ids.has(id))
  .flatMap((id) =>
    Array.from({ length: TAKES - 1 }, (_, i) => ({
      ...one(LINES.find((l) => l.id === id)),
      id: `${id}.t${i + 2}`,
      take: i + 2,
    })),
  );
const out = { lines: [...LINES.map(one), ...extra], noises: [...NOISES] };
// Run directly (not imported): print the lines. pathToFileURL so the check also holds on Windows (C:\\... paths).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(out, null, 1) + '\n');
export default out;
