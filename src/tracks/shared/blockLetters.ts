// Solid 3D capitals in the game's display font (Montserrat Black Italic), for signs: the Reef Record board's
import * as THREE from 'three';
import { BLOCK_GLYPHS } from './blockLetterGlyphs.ts';

/** Capital height in the outlines' units, thousandths of an em (Montserrat's caps stand 0.7 em). */
const CAP = 700;

/** One glyph's outline (SVG path commands M, L, H, V, Q, Z, y up) as a three.js ShapePath, moved by `dx`. */
function glyphPath(d: string, dx: number, into: THREE.ShapePath) {
  const tokens = d.match(/[MLHVQZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  let i = 0,
    cmd = '',
    x = 0,
    y = 0;
  const n = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Z]/i.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    else if (cmd === 'M') cmd = 'L'; // more pairs after a move are lines
    switch (cmd) {
      case 'M':
        x = n();
        y = n();
        into.moveTo(x + dx, y);
        break;
      case 'L':
        x = n();
        y = n();
        into.lineTo(x + dx, y);
        break;
      case 'H':
        x = n();
        into.lineTo(x + dx, y);
        break;
      case 'V':
        y = n();
        into.lineTo(x + dx, y);
        break;
      case 'Q': {
        const cx = n(),
          cy = n();
        x = n();
        y = n();
        into.quadraticCurveTo(cx + dx, cy, x + dx, y);
        break;
      }
      case 'Z':
        break;
      default:
        i++;
    }
  }
}

/**
 * Solid letters: the text's capitals (other characters are gaps) `height` metres tall, `depth` deep, standing on
 * y = 0, centred on x = 0, the face at z = depth and the back at z = 0. Geometry group 0 is the faces (front and
 * back), group 1 the sides, for a two-colour sign. `width` is how wide it came out.
 */
export function blockLetters(
  text: string,
  o: { height: number; depth: number; /** Between letters, in ems. */ spacing?: number; curve?: number },
): { geometry: THREE.ExtrudeGeometry; width: number } {
  const path = new THREE.ShapePath(),
    gap = (o.spacing ?? 0.03) * 1000;
  let x = 0;
  for (const ch of text.toUpperCase()) {
    const g = BLOCK_GLYPHS[ch];
    if (g) glyphPath(g.d, x, path);
    x += (g?.adv ?? 300) + gap;
  }
  const s = o.height / CAP,
    bevel = Math.min(o.depth * 0.18, o.height * 0.04) / s;
  const geometry = new THREE.ExtrudeGeometry(path.toShapes(false), {
    depth: o.depth / s - bevel * 2,
    curveSegments: o.curve ?? 4,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.7,
    bevelSegments: 2,
  });
  geometry.computeBoundingBox();
  // (Read the box before moving it: translate() and scale() refit the same box.)
  const b = geometry.boundingBox!.clone();
  geometry.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -b.min.z);
  geometry.scale(s, s, s);
  return { geometry, width: (b.max.x - b.min.x) * s };
}
