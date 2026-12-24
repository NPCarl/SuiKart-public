// Writes every item icon as an SVG file, to look at them outside the game.
//   node --experimental-strip-types scripts/item-icons.mjs [out-dir]
import fs from 'node:fs';
import path from 'node:path';
import { itemIconSvg } from '../src/items/itemIcons.ts';
import { ITEM_COUNT, ITEM_NAMES } from '../shared/sim/items.ts';
const out = process.argv[2] ?? 'item-icons';
fs.mkdirSync(out, { recursive: true });
for (let item = 1; item <= ITEM_COUNT; item++) {
  fs.writeFileSync(path.join(out, ITEM_NAMES[item] + '.svg'), itemIconSvg(item));
  fs.writeFileSync(path.join(out, ITEM_NAMES[item] + '-pickup.svg'), itemIconSvg(item, { disc: true }));
  fs.writeFileSync(path.join(out, ITEM_NAMES[item] + '-gold.svg'), itemIconSvg(item, { gold: true }));
}
console.log('wrote ' + 3 * ITEM_COUNT + ' icons to ' + out);
