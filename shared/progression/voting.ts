// game's Worker, the in-game card and the triage page.
//
// - Votes: new title names, track themes, anything the owner puts up. Every enrolled tester
//   until then. Advisory: the owner keeps the veto.
import type { SoloSummary } from './solo.ts';
import type { Points } from './awards.ts';

export const POLL_MAX_OPTIONS = 8;
export const POLL_QUESTION_MAX = 160;
export const POLL_OPTION_MAX = 60;

export type Poll = {
  id: number;
  question: string;
  options: string[];
  closesAt: number;
  closed: boolean;
  /** This wallet's choice (index into options), or null. */
  mine: number | null;
  counts?: number[];
};

export function checkPoll(
  raw: { question?: unknown; options?: unknown; closesAt?: unknown },
  now: number,
): { ok: true; question: string; options: string[]; closesAt: number } | { ok: false; reason: string } {
  const question = typeof raw.question === 'string' ? raw.question.trim() : '';
  if (question.length < 4 || question.length > POLL_QUESTION_MAX)
    return { ok: false, reason: `The question needs 4 to ${POLL_QUESTION_MAX} characters.` };
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map((o) => (typeof o === 'string' ? o.trim() : ''))
    .filter(Boolean);
  if (options.length < 2 || options.length > POLL_MAX_OPTIONS)
    return { ok: false, reason: `Give 2 to ${POLL_MAX_OPTIONS} options.` };
  if (options.some((o) => o.length > POLL_OPTION_MAX))
    return { ok: false, reason: `Each option is ${POLL_OPTION_MAX} characters at most.` };
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length)
    return { ok: false, reason: 'Two options are the same.' };
  const closesAt = typeof raw.closesAt === 'number' && Number.isFinite(raw.closesAt) ? raw.closesAt : NaN;
  if (!(closesAt > now + 60_000) || closesAt > now + 60 * 864e5)
    return { ok: false, reason: 'Pick a closing time between a minute and 60 days from now.' };
  return { ok: true, question, options, closesAt };
}

// ---------------------------------------------------------------- the feedback form
export type FeedbackQuestion = {
  id: string;
  label: string;
  kind: 'stars' | 'choice' | 'text';
  options?: string[];
  max?: number;
  required?: boolean;
};
/** Short on purpose: a tester should finish it in two minutes. */
export const FEEDBACK_QUESTIONS: readonly FeedbackQuestion[] = [
  { id: 'overall', label: 'How much fun was SuiKart overall?', kind: 'stars', required: true },
  {
    id: 'track',
    label: 'Your favourite track',
    kind: 'choice',
    options: ['Sno-Fi Summit', 'Coral City Circuit', 'Area Fifty-Fun', 'Downpour Drift'],
    required: true,
  },
  {
    id: 'feel',
    label: 'How does driving feel?',
    kind: 'choice',
    options: ['Too slippery', 'Just right', 'Too grippy', 'Not sure'],
    required: true,
  },
  {
    id: 'items',
    label: 'Items races or no items?',
    kind: 'choice',
    options: ['Items', 'No items', 'Both, depends on the mood'],
    required: true,
  },
  {
    id: 'device',
    label: 'Where did you play most?',
    kind: 'choice',
    options: ['Computer, keyboard', 'Computer, controller', 'Phone', 'Tablet'],
    required: true,
  },
  { id: 'fix', label: 'The one thing to fix before launch', kind: 'text', max: 600, required: true },
  { id: 'love', label: 'The best thing about it', kind: 'text', max: 600 },
  { id: 'more', label: 'Anything else?', kind: 'text', max: 1000 },
];
export type FeedbackAnswers = Record<string, string | number>;

/** Checks a sent form: every required answer, each within its kind. Returns the answers to keep, or why not. */
export function checkFeedback(raw: unknown): { ok: true; answers: FeedbackAnswers } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'malformed' };
  const r = raw as Record<string, unknown>,
    out: FeedbackAnswers = {};
  for (const q of FEEDBACK_QUESTIONS) {
    const v = r[q.id];
    if (v === undefined || v === '' || v === null) {
      if (q.required) return { ok: false, reason: `Answer "${q.label}".` };
      continue;
    }
    if (q.kind === 'stars') {
      if (!(typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5))
        return { ok: false, reason: 'malformed' };
      out[q.id] = v;
    } else if (q.kind === 'choice') {
      if (typeof v !== 'string' || !q.options!.includes(v)) return { ok: false, reason: 'malformed' };
      out[q.id] = v;
    } else {
      if (typeof v !== 'string') return { ok: false, reason: 'malformed' };
      const t = v.replace(/\r\n?/g, '\n').trim();
      if (t.length > (q.max ?? 600)) return { ok: false, reason: `"${q.label}" is too long.` };
      if (t) out[q.id] = t;
      else if (q.required) return { ok: false, reason: `Answer "${q.label}".` };
    }
  }
  return { ok: true, answers: out };
}

// ---------------------------------------------------------------- close-out
/** One tester on the triage page's MVP list. */
export type MvpRow = {
  address: string;
  name: string | null;
  tag: string | null;
  wave: number | null;
  admittedBy: string;
  points: Points;
  races: number;
  days: number;
  confirmedBugs: number;
  checklist: number;
  genesisRacer: boolean;
  testnetSurvivor: boolean;
  awards: string[];
  mvpNote: string | null;
  /** Single Player play (shared/progression/solo.ts): recorded by the player's browser, shown for the review, never scored. */
  solo: SoloSummary | null;
};
/** MVPs: the top two of each wave, six in all, one per CPU seat. */
export const MVPS_PER_WAVE = 2;
export const ROSTER_SLOTS = 6;
