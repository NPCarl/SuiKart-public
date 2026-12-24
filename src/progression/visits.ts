//  no visit log server. Kept as local no-ops so call sites stay simple.
import type { VisitKind } from '../../shared/progression/visits.ts';
export type { VisitKind };
let first = true;
export const firstVisit = () => first;
export function visitEvent(_kind: VisitKind, _extra: Record<string, unknown> = {}, _leaving = false) {}
export function enableVisitLog() {}
export function disableVisitLog() {}
