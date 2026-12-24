// Public entry point of the shared, headless race simulation.
// Runs unchanged in the browser (via Vite) and under plain Node 22
// (`node --experimental-strip-types`), e.g. on the authoritative server.
export * from './vec.ts';
export * from './rng.ts';
export * from './kartStats.ts';
export * from './track.ts';
export * from './inputs.ts';
export * from './ai.ts';
export * from './flight.ts';
export * from './race.ts';
export * from './items.ts';
export * from './countdown.ts';
export * from './leverage.ts';
export { OVAL_TRACK } from './tracks/oval.ts';
export { CORAL_CITY_TRACK } from './tracks/coralCity.ts';
export { makeRibbon, buildPath } from './ribbon.ts';
export type { Ribbon, RibbonVertex, PathPoint, PathCommand } from './ribbon.ts';
export { makeRacingLine } from './racingLine.ts';
