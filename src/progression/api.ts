//  no server. The signed-in wallet is this browser's wallet connection (set by the wallet
// sign-in in main.ts); profiles and names live in this browser only, keyed by wallet address. Guests (no wallet)
// play Single Player with a session-only profile: nothing is saved for them.
import type { Board, ReportKind, ReefBoard } from '../../shared/progression/rules.ts';
import type { Standing } from '../../shared/progression/awards.ts';
import type { Poll, FeedbackQuestion, FeedbackAnswers } from '../../shared/progression/voting.ts';
import { setMyAwards } from './myAwards.ts';
import { nameKey } from '../../shared/net/nameRules.ts';

export type MyReport = {
  id: number;
  kind: string;
  body: string;
  created_at: number;
  status: string;
  severity: string | null;
  points: number;
  shots?: number;
};
export type Session = {
  address: string;
  admin: boolean;
  nameLocked?: boolean;
  admittedBy: string | null;
  wave: number | null;
  standing: Standing;
  awards: string[];
  feedback: { open: boolean; sent: boolean };
  reports: MyReport[];
};

const WALLET_KEY = 'suikart.wallet';
const NAMES_KEY = 'suikart.names';
const REEF_KEY = 'suikart.reef';

export function setLocalWallet(address: string | null) {
  try {
    if (address) localStorage.setItem(WALLET_KEY, address);
    else localStorage.removeItem(WALLET_KEY);
  } catch {}
}
export function localWallet(): string | null {
  try {
    return localStorage.getItem(WALLET_KEY);
  } catch {
    return null;
  }
}

const EMPTY_STANDING = {
  races: 0,
  days: 0,
  confirmedBugs: 0,
  checklistDone: 0,
  checklistNeed: 0,
  genesisRacer: false,
  testnetSurvivor: false,
  votingPass: false,
  points: {},
  checklist: [],
} as unknown as Standing;

let meCache: Promise<Session | null> | null = null;
export function sessionMe(fresh = false): Promise<Session | null> {
  if (!meCache || fresh) {
    meCache = Promise.resolve().then(() => {
      const address = localWallet();
      if (!address) {
        setMyAwards(null);
        return null;
      }
      setMyAwards([]);
      return {
        address,
        admin: false,
        nameLocked: false,
        admittedBy: null,
        wave: null,
        standing: EMPTY_STANDING,
        awards: [],
        feedback: { open: false, sent: false },
        reports: [],
      } satisfies Session;
    });
  }
  return meCache;
}
/** Guests play without a wallet: no guest-pass links any more, just no wallet connection. */
export const onGuestPass = () => localWallet() === null;

const EMPTY: { ok: false; code: string } = { ok: false, code: 'unavailable' };
export function fetchPolls() {
  return Promise.resolve({ ok: false as const, code: 'unavailable' });
}
export function castVote(_poll: number, _choice: number) {
  return Promise.resolve(EMPTY);
}
export function fetchFeedback() {
  return Promise.resolve({ ok: false as const, code: 'unavailable' });
}
export function sendFeedback(_answers: FeedbackAnswers) {
  return Promise.resolve(EMPTY);
}
export function sendReport(
  _kind: ReportKind,
  _body: string,
  _context: Record<string, unknown>,
  _shots: readonly Blob[] = [],
) {
  return Promise.resolve(EMPTY);
}
export function fetchBoard(_track: string, _leverage: string) {
  return Promise.resolve(EMPTY);
}
const emptyReef = (): ReefBoard => ({ '20x': null, '50x': null, '100x': null });
export function fetchReef() {
  try {
    const kept = JSON.parse(localStorage.getItem(REEF_KEY) ?? 'null') as ReefBoard | null;
    return Promise.resolve({ ok: true as const, records: kept ?? emptyReef() });
  } catch {
    return Promise.resolve({ ok: true as const, records: emptyReef() });
  }
}
const REEF_DAILY_KEY = 'suikart.reefDaily';
export async function fetchReefDaily(): Promise<ReefBoard | null> {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const kept = JSON.parse(localStorage.getItem(REEF_DAILY_KEY) ?? 'null') as {
      day: string;
      records: ReefBoard;
    } | null;
    if (kept?.day === today && kept.records) return kept.records;
  } catch {}
  const r = await fetchReef();
  if (!r.ok) return null;
  try {
    localStorage.setItem(REEF_DAILY_KEY, JSON.stringify({ day: today, records: r.records }));
  } catch {}
  return r.records;
}
/** Local name registry: one wallet per name, in this browser only. Guests (no wallet) may use any name. */
export async function claimName(name: string): Promise<'ok' | 'taken' | 'locked' | 'bad' | 'unknown'> {
  const address = localWallet();
  if (!address) return 'ok';
  try {
    const held = JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}') as Record<string, string>;
    const key = nameKey(name);
    if (held[key] && held[key].toLowerCase() !== address.toLowerCase()) return 'taken';
    held[key] = address;
    localStorage.setItem(NAMES_KEY, JSON.stringify(held));
  } catch {
    return 'unknown';
  }
  return 'ok';
}
export function signOut() {
  setLocalWallet(null);
  return Promise.resolve({ ok: true as const });
}
export type { Board, Poll, FeedbackQuestion, FeedbackAnswers };
