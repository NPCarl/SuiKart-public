// Checks the billboard posters in public/billboards. Every poster is optional: a track that
// asks for a missing one shows the "your brand here" stand-in. Present files must be real 2:1 WebP pictures in budget.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'public/billboards');
const MAX_FILE = 400e3,
  MAX_TOTAL = 4e6,
  MAX_SIDE = 2048;
/** Pixel size from a WebP header (VP8, VP8L or VP8X). */
function webpSize(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') {
    const v = b.readUInt32LE(21);
    return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
  }
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  return null;
}
let total = 0,
  found = 0,
  fail = false;
const bad = (m) => {
  console.error('FAIL ' + m);
  fail = true;
};
for (const f of existsSync(dir) ? readdirSync(dir).sort() : []) {
  if (!/^[a-z0-9][a-z0-9-]*\.webp$/.test(f)) {
    bad(
      `public/billboards/${f}: posters are lower-case-with-dashes .webp files (scripts/build-billboard-posters.mjs makes them)`,
    );
    continue;
  }
  const buf = readFileSync(path.join(dir, f)),
    size = webpSize(buf);
  if (!size) {
    bad(f + ' is not a WebP');
    continue;
  }
  const [w, h] = size;
  if (w !== h * 2) bad(`${f} is ${w} x ${h}: posters are 2:1`);
  if (w > MAX_SIDE) bad(`${f} is ${w} px wide (max ${MAX_SIDE})`);
  if (buf.length > MAX_FILE) bad(`${f} is ${(buf.length / 1e3).toFixed(0)} KB (max ${MAX_FILE / 1e3})`);
  total += buf.length;
  found++;
}
if (total > MAX_TOTAL) bad(`billboard posters total ${(total / 1e6).toFixed(2)} MB (max ${MAX_TOTAL / 1e6})`);
if (fail) process.exit(1);
console.log(`PASS: billboard posters, ${found} files, ${(total / 1e6).toFixed(2)}MB`);
