//  Single Player races are kept in this browser only (localStorage), never scored or sent anywhere.
import { SOLO_MIN_SECS, type SoloOutcome, type SoloReport } from '../../shared/progression/solo.ts';

export type SoloSnapshot = Omit<
  SoloReport,
  'id' | 'outcome' | 'track' | 'cls' | 'kart' | 'items' | 'quality' | 'dropped'
> & {
  quality: string;
};

type Open = { id: string; track: string; cls: string; kart: string; items: boolean; quality: string };
let enabled = false,
  current: Open | null = null,
  read: (() => SoloSnapshot | null) | null = null;

const newId = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
};
const KEY = 'suikart.solo';
export function enableSoloStats(snapshot: () => SoloSnapshot | null) {
  if (enabled) return;
  enabled = true;
  read = snapshot;
  addEventListener('pagehide', () => soloEnd('left', true));
}
export function soloStart(r: Omit<Open, 'id'>) {
  if (!enabled) return;
  current = { id: newId(), ...r };
}
export function soloEnd(outcome: SoloOutcome, _leaving = false) {
  if (!enabled || !current || !read) return;
  const open = current;
  current = null;
  let s: SoloSnapshot | null = null;
  try {
    s = read();
  } catch {
    return;
  }
  if (!s) return;
  if (outcome !== 'finished' && s.secs < SOLO_MIN_SECS) return;
  const report: SoloReport = {
    ...s,
    id: open.id,
    outcome,
    track: open.track,
    cls: open.cls,
    kart: open.kart,
    items: open.items,
    quality: s.quality,
    dropped: s.quality !== open.quality,
  };
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '[]') as SoloReport[];
    kept.push(report);
    localStorage.setItem(KEY, JSON.stringify(kept.slice(-300)));
  } catch {
    /* best effort */
  }
}
