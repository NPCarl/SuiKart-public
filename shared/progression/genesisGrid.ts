// each wave who opt in. Frozen at the close and approved by the owner on the triage page (/admin, Close-out),
// which prints this list ready to paste. Empty until then: CPUs keep their karts' names.
//
// Shown on the CPU's nameplate in the results, on its helmet's Tag plate, and marked as a CPU. Names and Tags have
// passed the name rules on the triage page.
export type GridRacer = { slot: number; name: string; tag: string; wave: number | null };

export const GENESIS_GRID: readonly GridRacer[] = [];

/** The CPU in seat `n` (0 = the first CPU on the grid), or null while the grid is empty. */
export function gridRacer(n: number): GridRacer | null {
  return GENESIS_GRID.length ? GENESIS_GRID[n % GENESIS_GRID.length] : null;
}
