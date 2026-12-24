//
// Six pads, three abreast in two rows, so the back row is one short row behind instead of two long ones.
// row just a little bit so you're not stacked up"), so every back-row kart looks down a gap or open road instead
// of a gearbox, and a quick-accelerating kart has a line to zip past on. The lanes are as wide as each track's road
// allows (up to GRID_LANE_MAX_M), so the gaps are as big as they can be.
//
// Measured with scripts/grid-gap.mjs (`npm run grid:gap`; identical karts, each timed alone to 150 m past the line):
//   old grid, 2 abreast, 3 rows 8 m apart:  back row 0.30 to 0.47 s behind the best pad
//   3 abreast, 2 rows 5 m apart:            front row 0.00 to 0.05 s, back row 0.12 to 0.22 s
// Up to three humans all start on the front row. Traffic into the first corner still costs some pads more in an
// all-CPU field; that is racing, not the pad.
//
// The race server puts the humans on the lowest-numbered pads (front row first) in a random order, and the
// CPUs behind them (server/src/room.ts), so no human starts behind a CPU and nobody picks pole.

/** Metres from the start line back to the front row. */
export const GRID_FRONT_M = 8;
/** Metres between the two rows, centre to centre (a kart is 3.5 m long, so 1.5 m of clear road). */
export const GRID_ROW_M = 5;
/** Widest lane, centre to centre. On narrow roads the lanes shrink to fit, down to GRID_LANE_MIN_M. */
export const GRID_LANE_MAX_M = 6;
/** Narrowest lane: a kart is 3.5 m wide, so 0.7 m of clear road between karts. */
export const GRID_LANE_MIN_M = 4.2;
/** Pads per row. */
export const GRID_ABREAST = 3;
/** Kart collision radius, and the road margin a pad keeps from the edge (as the Coral City layout test). */
const KART_R = 1.75,
  EDGE_M = 1;

export type GridPad = { readonly behind: number; readonly lateral: number };

/** Lane width for a road of this half width: the five half-lanes the staggered grid spans fit on the road. */
export function gridLane(halfWidth: number): number {
  const fit = (2 * (halfWidth - EDGE_M - KART_R)) / 2.5;
  return Math.max(GRID_LANE_MIN_M, Math.min(GRID_LANE_MAX_M, fit));
}

/**
 * The six pads in kart-index order for a road of `halfWidth` metres at the grid: the front row (centre, left,
 * right), then the back row the same way. The back row is shifted half a lane to the right and the whole grid
 * half a quarter-lane left, so it sits centred: front at -1.25, -0.25, +0.75 lanes, back at -0.75, +0.25, +1.25.
 */
export function gridPads(halfWidth: number): readonly GridPad[] {
  const lane = gridLane(halfWidth);
  return Object.freeze(
    Array.from({ length: 6 }, (_, i) => {
      const row = Math.floor(i / GRID_ABREAST),
        col = i % GRID_ABREAST;
      const slot = col === 0 ? 0 : col === 1 ? -1 : 1;
      return Object.freeze({ behind: GRID_FRONT_M + row * GRID_ROW_M, lateral: (slot - 0.25 + row * 0.5) * lane });
    }),
  );
}
