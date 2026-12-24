//  every perk set is available to every player, no badge or holder check. The race server
// applies the same rule (race-worker awardsFor), so what is offered here is what shows.
import { PERK_LIST, HOLDER_SETS, SNORKEL_AWARD, type PerkSet, type HolderSet } from '../../shared/progression/perks.ts';

const subs = new Set<() => void>();
export function setMyAwards(_list: readonly string[] | null, _isAdmin = false) {
  for (const f of subs) f();
}
/**  the game is open to everyone, wallet or guest. */
export const hasRewards = () => true;
/** No admin role in the . */
export const isAdmin = () => false;
/** Every reward set, for every wallet. */
export const mySets = (): PerkSet[] => [...PERK_LIST];
/** Every holder set, for every wallet. */
export const myHolderSets = (): HolderSet[] => [...HOLDER_SETS];
/** Snorkel badges are available to everyone in the . */
export const holdsSnorkel = () => true;
export function onAwards(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
export { SNORKEL_AWARD };
