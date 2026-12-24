// the track draws a stand-in when one is missing). Present files must be real GLBs within budget.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'public/area-fifty-fun/props');
const NAMES = [
  'fifty-fun-gate',
  'sport-model-saucer',
  'pumplian-1',
  'pumplian-2',
  'pumplian-3',
  'gift-shop',
  'test-hover-saucer',
  'mothership',
  'specimen-tank',
  'toxic-drum',
  'tipped-forklift',
  'tumbleweed',
  'fake-crash-saucer',
  'plush-alien',
  'motel-block',
  'googie-diner',
  'gas-station',
  'motel-sign',
  'water-tower',
  'retro-car',
  'workbench-set',
  'locker-bank',
  'control-console',
  'wall-pipes',
];
// Batch 2 (Nov 21) added 11 props, 0.1-0.37 MB each (target: under 0.5 MB per prop): total 12 -> 13 MB.
// Nov 23: the three Pumplians (2.2 MB together) replaced the little green alien (1.5 MB): 12.7 MB in all.
const MAX_FILE = 2.5e6,
  MAX_TOTAL = 13e6;
let total = 0,
  found = 0,
  fail = false;
for (const n of NAMES) {
  const f = path.join(dir, n + '.glb');
  if (!existsSync(f)) {
    console.log('stand-in (no file)', n);
    continue;
  }
  const buf = readFileSync(f),
    size = statSync(f).size;
  if (buf.toString('latin1', 0, 4) !== 'glTF') {
    console.error('FAIL not a GLB:', n);
    fail = true;
    continue;
  }
  if (size > MAX_FILE) {
    console.error(
      `FAIL ${n} is ${(size / 1e6).toFixed(2)} MB (max ${MAX_FILE / 1e6}); run scripts/optimize-fiftyfun-props.mjs`,
    );
    fail = true;
  }
  total += size;
  found++;
}
if (total > MAX_TOTAL) {
  console.error(`FAIL Area Fifty-Fun props total ${(total / 1e6).toFixed(2)} MB (max ${MAX_TOTAL / 1e6})`);
  fail = true;
}
if (fail) process.exit(1);
console.log(`PASS: Area Fifty-Fun Asset props, ${found} GLBs, ${(total / 1e6).toFixed(2)}MB`);
