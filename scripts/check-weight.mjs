// Download-size budget, part of `npm run build` so weight cannot creep
// back. Fails the build when a file or folder goes over its budget.
//   node scripts/check-weight.mjs          public/ assets only (runs before vite build)
//   node scripts/check-weight.mjs --dist   also the built JavaScript in dist/assets (runs after vite build)
// Budgets are set a little above the 2026-11-22 sizes. Raising one is fine when the extra weight is worth it: say why
// in the commit.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const MB = 1024 * 1024;
let fail = false;
const bad = (msg) => {
  console.error('FAIL ' + msg);
  fail = true;
};
const mb = (n) => (n / MB).toFixed(2) + ' MB';
const size = (p) => statSync(p).size;
function folder(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true }))
    n += e.isDirectory() ? folder(join(dir, e.name)) : size(join(dir, e.name));
  return n;
}

// 1. Karts. Phones, tablets and Low/Medium download the lite copies, their LODs and race wheels.
const models = join(root, 'public/models');
const manifest = JSON.parse(readFileSync(join(models, 'manifest.json'), 'utf8'));
const PER = { lite: 2 * MB, lod: 1 * MB, 'race-wheels': 0.25 * MB };
// The Single Player unlocks (2026-11-23) are fetched only when a player has unlocked one, picks one to look at or
// races one online: every file has the same per-file budget, but they count apart from the six every phone downloads.
const UNLOCKABLE = new Set(['iceshark', 'timemachine', 'suicart']);
let phoneKarts = 0,
  unlockKarts = 0;
for (const [id, entry] of Object.entries(manifest)) {
  const file = typeof entry === 'string' ? entry : entry.file;
  for (const [dir, max] of Object.entries(PER)) {
    const p = join(models, dir, file);
    if (!existsSync(p)) {
      bad(`missing ${dir}/${file} (run scripts/make-kart-lite.mjs / make-kart-lods.mjs)`);
      continue;
    }
    const buf = readFileSync(p),
      n = buf.length;
    if (buf.toString('latin1', 0, 4) !== 'glTF') {
      bad(`${dir}/${file} is not a GLB`);
      continue;
    }
    const json = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
    if (!(json.extensionsUsed ?? []).includes('EXT_meshopt_compression'))
      bad(`${dir}/${file} is not meshopt-compressed (scripts/compress-kart-extras.mjs)`);
    if (dir === 'lite') {
      const names = new Set((json.nodes ?? []).map((x) => x.name));
      for (const w of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR', 'steering_FL', 'steering_FR'])
        if (!names.has(w)) bad(`lite/${file} lost ${w}`);
      // The full copy must be the older file: a lite copy older than its source is stale.
      if (statSync(p).mtimeMs + 1000 < statSync(join(models, file)).mtimeMs)
        console.warn(`warn: lite/${file} is older than ${file}: re-run scripts/make-kart-lite.mjs`);
    }
    if (n > max) bad(`${dir}/${file} is ${mb(n)} (max ${mb(max)})`);
    if (UNLOCKABLE.has(id)) unlockKarts += n;
    else phoneKarts += n;
  }
}
const PHONE_KARTS = 12 * MB;
if (phoneKarts > PHONE_KARTS) bad(`phone kart download ${mb(phoneKarts)} (max ${mb(PHONE_KARTS)})`);
// All three unlocks together, on demand: lighter than the starters (2026-11-23: 3.99 MB).
const UNLOCK_KARTS = 4.5 * MB;
if (unlockKarts > UNLOCK_KARTS) bad(`unlockable kart files ${mb(unlockKarts)} (max ${mb(UNLOCK_KARTS)})`);

// 2. Tracks, audio and menu art (each track's own check-*-assets script budgets its files one by one).
// audio was 6 MB until 2026-11-23: the four track songs add 7.2 MB (1.3 to 2.7 MB each). A race downloads only its own track's song.
// 2026-11-23 later: the round 3 sounds took sfx to 6 MB and audio to 14.84 MB, failing the 14 MB line on main; raised to 15.5.
// 2026-11-24: engine B (three takes) and the longer Sno-Fi song took audio to 16.56 MB. Nine sounds with nothing above
// 10 kHz (engines, hums, the blizzard) now install at 22 kHz (sfx-sources.json `rate`), back to 15.16 MB; the line goes to
// 16 MB for the six horns (each only loaded by a player who picks it).
// reg (2026-11-25): Reg Ledger the commentator's clips, about 540 short lines (the first 333 came to 7 MB); a race fetches only the ones he says.
// Later that day: a whole race in his hungover voice and the measured calls add about 115 lines (13.6 MB before them), so 17 MB.
// And the 85 excited lines are voiced by a bigger engine at 48 kHz (render_vox.py), about twice the size each: 20 MB.
// Then every line moved to that engine (one voice throughout): 24 MB. A race still fetches only the clips he says.
// 2026-11-26: the PC voiced phases 1 to 4 (he knows you, sessions, prize races) and three takes of his 60 most-said
// lines: 1,442 clips, 33.4 MB. 40 MB, and still only the clips said in a race are fetched.
const FOLDERS = {
  'coral-city': 12.5,
  downpour: 7,
  'area-fifty-fun': 16,
  alpine: 8,
  audio: 16,
  ui: 3,
  items: 0.25,
  billboards: 4,
  reg: 40,
};
const sizes = {};
for (const [dir, max] of Object.entries(FOLDERS)) {
  const p = join(root, 'public', dir);
  if (!existsSync(p)) continue;
  const n = (sizes[dir] = folder(p));
  if (n > max * MB) bad(`public/${dir} is ${mb(n)} (max ${max} MB)`);
}

// 3. Built JavaScript (after vite build).
let js = 0;
if (process.argv.includes('--dist')) {
  const dir = join(root, 'dist/assets');
  // Reg in cup races (2026-11-29): the director and his lines, loaded only when a cup race starts, budgeted on their own.
  let cupReg = 0,
    wallet = 0;
  for (const f of readdirSync(dir))
    if (f.endsWith('.js')) {
      if (/^(cupReg|director|devReg)-/.test(f)) cupReg += size(join(dir, f));
      else if (/^(zkLoginFlow|badgeClaim|walletSdk)-/.test(f)) wallet += size(join(dir, f));
      else js += size(join(dir, f));
    }
  // 1.8 MB from the mobile pass (2026-11-22); 1.82 MB from 2026-11-28, for the Reef Record gantry and its letters;
  // 1.83 MB from 2026-12-02, for the list of track files and their downloads (11 kB, 4 kB gzipped; it saves a phone
  // twenty-odd requests a track and lets it keep the files between visits).
  const JS = 1.83 * MB,
    CUP_REG = 0.25 * MB;
  if (wallet > 0.96 * MB) bad(`on-demand wallet JavaScript is ${mb(wallet)} (max ${mb(0.96 * MB)})`);
  if (js > JS) bad(`dist JavaScript is ${mb(js)} (max ${mb(JS)})`);
  if (cupReg > CUP_REG) bad(`cup races' Reg (on demand) is ${mb(cupReg)} (max ${mb(CUP_REG)})`);
}
if (fail) process.exit(1);
console.log(
  `PASS weight: phone karts ${mb(phoneKarts)}, unlockable karts ${mb(unlockKarts)} on demand` +
    Object.entries(sizes)
      .map(([d, n]) => `, ${d} ${mb(n)}`)
      .join('') +
    (js ? `, JS ${mb(js)}` : ''),
);
