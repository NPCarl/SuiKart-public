// Usage: node --experimental-strip-types server/src/replayCli.ts <race-log.jsonl> [...more]
// Re-runs each logged race through the shared sim and checks the result
// matches the logged outcome. Exit code 0 = all match, 1 = mismatch/error.
import { readRaceLog, replay } from './raceLog.ts';
import { registerTrack } from '../../shared/net/trackRegistry.ts';
import { OVAL_TRACK } from '../../shared/sim/index.ts';

// The Oval is not playable, but test race logs use it as a fixture, so the replay tool still knows it.
registerTrack(OVAL_TRACK);

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: replay <race-log.jsonl>...');
  process.exit(2);
}
let failed = false;
for (const f of files) {
  try {
    const r = replay(readRaceLog(f));
    const tag = r.ok ? 'MATCH' : 'MISMATCH';
    console.log(
      `${tag} ${f} winner=${r.outcome.winner} kart=${r.outcome.winnerKart} endTick=${r.outcome.endTick} order=${r.outcome.order.join(',')} dnf=${r.outcome.dnf.join(',') || '-'} hash=${r.stateHash.slice(0, 16)}`,
    );
    for (const m of r.mismatches) console.log('  - ' + m);
    if (!r.ok) failed = true;
  } catch (e) {
    console.log(`ERROR ${f}: ${(e as Error).message}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
