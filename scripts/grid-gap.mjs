//
// Whole races are no use for this: hazard timing makes a 3-lap time swing by seconds whichever pad you start on.
// So each pad is timed to a mark a short way past the start line, before luck has a say. All karts are the same
// model, so only the pad differs.
//   solo   one kart alone from each pad, a flat-out driver (AI steering, gas held, as a human would), timed to
//          MARK_M past the line. This is the pure distance cost of the pad, and it carries through the race: once
//          everyone is at speed, nobody makes it back.
//   field  six hard-AI karts, every pad filled, timed to FIELD_M past the line (out of the first corners). This adds
//          the traffic, which is what a player feels. The CPUs drive the same way every time, so one race is one
//          sample: the six starter karts are rotated round the pads (every pad gets every kart once) at several
//          hazard timings, and each pad's time is the average.
// Gaps are seconds behind the best pad.
//
// Run: node --experimental-strip-types scripts/grid-gap.mjs [--track <id>] [--json]
import { createRace, stepRace, aiInputsFor, TICK_RATE } from '../shared/sim/race.ts';
import { trackIds, requireTrack } from '../shared/net/trackRegistry.ts';
import { KART_IDS } from '../shared/sim/kartStats.ts';

const args = process.argv.slice(2);
const only = args.includes('--track') ? args[args.indexOf('--track') + 1] : null;
const asJson = args.includes('--json');
export const MARK_M = 150,
  FIELD_M = 400;
const OFFSETS = [0, 577, 1301];
const KART = KART_IDS[0];
const MAX_TICKS = 60 * 60;

/** Seconds for one kart, alone, from `slot` to MARK_M past the line. */
export function soloTime(track, slot) {
  const t = { ...track, startGrid: [track.startGrid[slot]] };
  const r = createRace({ seed: 5, track: t, kartIds: [KART], drivers: ['human'], difficulty: 'hard', laps: 3 });
  const k = r.karts[0],
    mark = MARK_M / track.length;
  while (k.total < mark && r.tick < MAX_TICKS) {
    const a = aiInputsFor(r, 0);
    stepRace(r, [{ steer: a.steer, throttle: true, brake: false, drift: a.drift }]);
  }
  if (k.total < mark) throw new Error(track.id + ' pad ' + slot + ': solo kart never reached the mark');
  return r.tick / TICK_RATE;
}

function fieldTimes(track, rot, offset) {
  const n = track.startGrid.length,
    mark = FIELD_M / track.length;
  const kartIds = Array.from({ length: n }, (_, i) => KART_IDS[(i + rot) % KART_IDS.length]);
  const r = createRace({ seed: 1, track, kartIds, drivers: Array(n).fill('ai'), difficulty: 'hard', laps: 3 });
  r.tick = offset;
  const t0 = offset;
  const at = Array(n).fill(NaN);
  while (at.some(Number.isNaN) && r.tick - t0 < MAX_TICKS) {
    stepRace(r, []);
    r.karts.forEach((k, i) => {
      if (Number.isNaN(at[i]) && k.total >= mark) at[i] = (r.tick - t0) / TICK_RATE;
    });
  }
  return at;
}

export function measure(track) {
  const n = track.startGrid.length;
  const solo = [...Array(n).keys()].map((s) => soloTime(track, s));
  const sum = Array(n).fill(0),
    cnt = Array(n).fill(0);
  for (let rot = 0; rot < KART_IDS.length; rot++)
    for (const o of OFFSETS) {
      const ts = fieldTimes(track, rot, o);
      ts.forEach((v, i) => {
        if (Number.isFinite(v)) {
          sum[i] += v;
          cnt[i]++;
        }
      });
    }
  const field = sum.map((s, i) => s / cnt[i]);
  const rel = (a) => {
    const b = Math.min(...a);
    return a.map((v) => v - b);
  };
  return { track: track.id, solo: rel(solo), field: rel(field) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = [];
  for (const id of trackIds()) {
    if (only && id !== only) continue;
    const m = measure(requireTrack(id));
    out.push(m);
    if (!asJson) {
      console.log(id);
      console.log(`  pad   solo to ${MARK_M} m   field to ${FIELD_M} m`);
      m.solo.forEach((v, i) =>
        console.log(
          '  ' +
            String(i).padEnd(5) +
            (' +' + v.toFixed(2) + ' s').padStart(14) +
            (' +' + m.field[i].toFixed(2) + ' s').padStart(16),
        ),
      );
    }
  }
  if (asJson) console.log(JSON.stringify(out, null, 1));
}
