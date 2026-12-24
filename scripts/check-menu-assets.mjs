import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const css = readFileSync(join(root, 'src/menuTheme.css'), 'utf8');
const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
const trackCss = readFileSync(join(root, 'src/trackSelector.css'), 'utf8');
// The checks below look for pieces of source code. Compare code, not layout: whitespace and trailing commas are
// ignored on both sides, so reformatting a file (npm run format) never fails a check.
const code = (s) => s.replace(/\s+/g, '').replace(/,(?=[}\])])/g, '');
const compact = new Map();
const has = (src, needle) => {
  if (!compact.has(src)) compact.set(src, code(src));
  return compact.get(src).includes(code(needle));
};
const assets = [
  ['suikart-wordmark.webp', 750, 120],
  ['suikart-wordmark-hd.webp', 1900, 500],
  ['suikart-wordmark-wide.webp', 750, 120],
  ['ref-start-race-gold.webp', 750, 100],
  ['ref-choose-your-kart.webp', 750, 80],
  ['ref-water-corner.webp', 320, 320],
  ['premium-connect-wallet.webp', 900, 300],
  ['premium-profile.webp', 900, 300],
];
for (const [name, minW, minH] of assets) {
  const file = join(root, 'public/ui', name);
  const bytes = readFileSync(file);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', name + ' has no RIFF header');
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', name + ' is not WebP');
  assert.equal(bytes.toString('ascii', 12, 16), 'VP8X', name + ' lacks extended WebP format');
  assert.ok((bytes[20] & 0x10) !== 0, name + ' lost transparency (alpha channel)');
  const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
  const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
  assert.ok(width >= minW && height >= minH, name + ' is too small for a crisp UI asset');
  assert.ok(statSync(file).size < 350_000, name + ' exceeds the mobile art budget');
  assert.ok(css.includes('ui/' + name) || has(main, 'ui/' + name), name + ' is no longer referenced by the menu');
  console.log('OK', name, width + '×' + height, Math.ceil(bytes.length / 1024) + 'KB', 'RGBA');
}
assert.ok(has(main, "import './menuTheme.css'"), 'new menu CSS must load after legacy styles');
assert.ok(has(main, 'ui/suikart-wordmark.webp'), 'liquid-glass logo must be active');
assert.ok(has(main, 'ui/suikart-wordmark-wide.webp'), 'mobile logo source must be active');
assert.ok(has(main, "dataset.raceMode='again'"), 'finish button must retain working Race Again text');
assert.ok(!css.includes('water-splash-frame.webp'), 'do not reinstate stretched splash wallpaper');
console.log('PASS: SuiKart menu assets, alpha, art direction, and fallback CTA');

// Track-selector visual assets are separate from the unchanged Choose Car art.
const trackAssets = [
  ['track-select-water-title.webp', 900, 190, true],
  ['track-continue-gold.webp', 950, 180, true],
  ['track-arrow-prev-gold.webp', 250, 230, true],
  ['track-arrow-next-gold.webp', 250, 230, true],
];
for (const [name, minW, minH, needsAlpha] of trackAssets) {
  const bytes = readFileSync(join(root, 'public/ui', name));
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', name + ' has no RIFF header');
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', name + ' is not WebP');
  const format = bytes.toString('ascii', 12, 16);
  assert.ok(format === 'VP8X' || (!needsAlpha && format === 'VP8 '), name + ' has unsupported WebP format');
  assert.ok(!needsAlpha || (bytes[20] & 0x10) !== 0, name + ' lost transparency');
  const width =
    format === 'VP8X' ? 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16) : bytes.readUInt16LE(26) & 0x3fff;
  const height =
    format === 'VP8X' ? 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16) : bytes.readUInt16LE(28) & 0x3fff;
  assert.ok(width >= minW && height >= minH, name + ' is too small');
  assert.ok(bytes.length < 300_000, name + ' is over mobile art budget');
  assert.ok(has(trackCss + main, 'ui/' + name), name + ' not referenced');
  console.log('OK track asset', name, width + '×' + height, Math.ceil(bytes.length / 1024) + 'KB');
}
assert.ok(has(main, "showStep('track')"), 'track step is wired');
assert.ok(
  has(main, 'if(!t.available||!t.id||(!cupPending&&!offlineOpen()[trackIndex]))return;'),
  'locked tracks cannot start (not built, or not reached offline), except in a cup, which has its own ladder',
);
// Owner, 2026-11-22: landing leads to the offline/online choice; controller mapping is reached from the profile only.
assert.ok(
  has(main, "showStep('mode')") && has(main, 'id="mode-offline"') && has(main, 'id="mode-online"'),
  'the offline/online choice is wired',
);
assert.ok(!has(main, 'map-controls-btn'), 'no controller mapping button on the kart screen');
assert.ok(
  has(main, "$('pause-controls').hidden=!session.profile") &&
    has(main, "{id:'pause-controls',icon:'controls',attrs:'hidden'}"),
  'the pause menu offers mapping to signed-in wallets only',
);
// Owner, 2026-11-23: CPUs are Hard only (no EASY / HARD buttons); first place beats a track in the race's Leverage class.
assert.ok(
  has(main, 'place===1?noteOfflineWin(') && !has(main, 'id="easy"') && !has(main, 'id="difficulty-group"'),
  'first place beats a track; no difficulty buttons',
);
assert.ok(
  has(main, 'id="leverage-picker"') && has(main, 'pace:currentPace()') && has(main, 'leveragePace(leverage)'),
  'the Leverage picker sets the race pace',
);
assert.ok(
  has(readFileSync(join(root, 'server/src/config.ts'), 'utf8'), "laps:3,difficulty:'hard'") &&
    !has(readFileSync(join(root, 'server/src/main.ts'), 'utf8'), 'difficulty'),
  'online CPUs are always Hard: the server has no difficulty setting',
);
assert.ok(has(main, "b.id='controls-btn'"), 'the ? CONTROLS help button stays on the kart screen');
assert.ok(
  has(main, 'trackOutline.setTrack(reached&&t.id?TRACKS[t.id].def:null'),
  'a track locked in every class must hide its playable outline',
);
