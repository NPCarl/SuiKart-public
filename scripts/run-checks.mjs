// Runs every headless test and asset check, in parallel, and prints one line each. `npm test` runs this; `npm run build`
// runs it before the type checks and the bundles.
//
//   node scripts/run-checks.mjs            every check
//   node scripts/run-checks.mjs items reg  only the checks whose file name contains "items" or "reg"
//   node scripts/run-checks.mjs --serial   one at a time (easier to read a failing check's output)
//
// The audio manifest and the track file list are generated first, since the audio checks and the build read them.
// Every other check is independent (they only read the repo, and write to their own temp folders). A failing check's output is printed in full; the exit code is
// 1 if any failed.
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Checks that load TypeScript directly (Node's type stripping). The rest are plain JavaScript. */
const TS_CHECKS = [
  'test-audio',
  'test-pull-sfx',
  'test-pull-music',
  'test-countdown',
  'test-oval-jumps',
  'test-exact-math',
  'test-shared-sim',
  'test-leverage',
  'test-manual-boost',
  'test-curb',
  'test-coral-city',
  'test-coral-layout',
  'test-coral-race',
  'test-fork-routes',
  'test-downpour',
  'test-downpour-city',
  'test-fiftyfun',
  'test-snofi',
  'test-items',
  'test-finish',
  'test-screen-fx',
  'test-particles',
  'test-controls',
  'test-touch',
  'test-view-rig',
  'test-sideways',
  'test-profile',
  'test-trophies',
  'test-results',
  'test-cups',
  'test-commentary',
  'test-reg-realism',
  'test-reg-context',
  'test-reg-cup',
  'test-signin',
  'test-dash',
  'test-quality',
  'test-billboard',
  'test-track-outline',
  'test-track-downloads',
  'check-audio-assets',
];
const JS_CHECKS = [
  'validate-kart-glb',
  'check-menu-assets',
  'check-coral-assets',
  'check-downpour-assets',
  'check-fiftyfun-assets',
  'check-alpine-assets',
  'check-billboard-assets',
];

const args = process.argv.slice(2);
const serial = args.includes('--serial');
const filters = args.filter((a) => !a.startsWith('--'));
const checks = [
  ...TS_CHECKS.map((name) => ({ name, ts: true })),
  ...JS_CHECKS.map((name) => ({ name, ts: false })),
].filter((c) => !filters.length || filters.some((f) => c.name.includes(f)));

function run(file, ts) {
  const flags = ts ? ['--experimental-strip-types', '--no-warnings'] : [];
  return new Promise((res) => {
    const t0 = Date.now(),
      p = spawn(process.execPath, [...flags, path.join('scripts', file + '.mjs')], {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => res({ code, out, ms: Date.now() - t0 }));
  });
}

for (const [name, why] of [
  ['audio-manifest', 'the audio checks need it'],
  ['track-files', 'the game is built with it'],
]) {
  const generated = await run(name, true);
  if (generated.code !== 0) {
    console.error(generated.out);
    console.error(`FAIL ${name} (${why})`);
    process.exit(1);
  }
}

const width = serial ? 1 : Math.max(2, cpus().length);
const failed = [];
let next = 0;
async function worker() {
  while (next < checks.length) {
    const c = checks[next++];
    const r = await run(c.name, c.ts);
    const secs = (r.ms / 1000).toFixed(1).padStart(5);
    if (r.code === 0) console.log(`ok   ${secs}s  ${c.name}`);
    else {
      failed.push(c.name);
      console.log(
        `FAIL ${secs}s  ${c.name}\n${r.out
          .trimEnd()
          .split('\n')
          .map((l) => '     | ' + l)
          .join('\n')}`,
      );
    }
  }
}
const t0 = Date.now();
await Promise.all(Array.from({ length: Math.min(width, checks.length) }, worker));
console.log(
  `\n${checks.length - failed.length}/${checks.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(0)} s` +
    (failed.length ? `; failed: ${failed.join(', ')}` : ''),
);
process.exit(failed.length ? 1 : 0);
