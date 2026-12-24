// realistic and a darker/greyer white instead of blue"). A print pressed into packed snow: a heel and a broad ball,
// five toes with claw dents past them, steep shaded walls on the side away from the sun and a bright crumbled lip
// on the sunny side, a compacted grey floor with a faint sole grain, and loose snow thrown up round the rim.
// Toes point to the canvas bottom (with the plane laid flat, its bottom edge points along the foot's heading).
import { mulberry32 } from '../../random.ts';

/** His toes in the 256 x 512 canvas: centre x, y and radii. */
const TOES: readonly (readonly [number, number, number, number])[] = [
  [58, 414, 16, 20],
  [90, 440, 17, 22],
  [128, 452, 18, 23],
  [166, 440, 17, 22],
  [198, 414, 16, 20],
];
/**
 * The Yeti's foot seen from above, in a 256 x 512 canvas (toes at the bottom): one smooth sole, a narrow heel
 * widening to a broad ball, and five toes clear of it, spread round the ball's front.
 */
function footOutline(): Path2D {
  const sole = new Path2D(),
    Y0 = 72,
    Y1 = 404;
  const halfAt = (y: number) => {
    const t = (y - Y0) / (Y1 - Y0),
      body =
        t < 0.42
          ? 50 + 12 * Math.sin(((t / 0.42) * Math.PI) / 2)
          : 62 + 24 * Math.sin((Math.min(1, (t - 0.42) / 0.4) * Math.PI) / 2);
    // (rounded off at both ends)
    const ends =
      Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, 0.16 - t) / 0.16, 2))) *
      Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, t - 0.8) / 0.2, 2)));
    return body * ends;
  };
  const N = 60,
    lean = (y: number) => 6 * Math.sin(((y - Y0) / (Y1 - Y0)) * Math.PI); // (a slight curve, like a real foot's arch)
  for (let i = 0; i <= N; i++) {
    const y = Y0 + ((Y1 - Y0) * i) / N,
      x = 128 - halfAt(y) + lean(y) * 0.8;
    i ? sole.lineTo(x, y) : sole.moveTo(x, y);
  }
  for (let i = N; i >= 0; i--) {
    const y = Y0 + ((Y1 - Y0) * i) / N;
    sole.lineTo(128 + halfAt(y) * 0.94 + lean(y) * 0.3, y);
  }
  sole.closePath();
  const print = new Path2D();
  print.addPath(sole);
  for (const [x, y, rx, ry] of TOES) {
    print.moveTo(x + rx, y);
    print.ellipse(x, y, rx, ry, (x - 128) * 0.004, 0, Math.PI * 2);
  }
  return print;
}

/** Draws the print into a canvas context W wide and 2W tall: W should be 256 or more. */
export function drawYetiPrint(c: CanvasRenderingContext2D, W: number): void {
  const r = mulberry32(4242),
    s = W / 256;
  c.save();
  c.scale(s, s);
  const w = 256,
    h = 512;
  c.clearRect(0, 0, w, h);
  const print = footOutline();
  // loose snow thrown up round the rim: a soft bright halo and crumbs, a little shadow under each crumb
  c.save();
  c.filter = `blur(${6 * s}px)`;
  c.lineWidth = 26;
  c.strokeStyle = 'rgba(255,255,255,.42)';
  c.stroke(print);
  c.filter = 'none';
  c.restore();
  for (let i = 0; i < 90; i++) {
    // crumbs of broken crust just outside the edge (rejected inside the print): small lumpy chunks, shaded below
    const a = r() * Math.PI * 2,
      y = 64 + r() * 400,
      x = 128 + Math.cos(a) * (64 + r() * 30) * (y < 200 ? 0.85 : 1.08);
    if (c.isPointInPath(print, x, y)) continue;
    const sz = 1.6 + r() * 3.4,
      k = 3 + Math.floor(r() * 3),
      rot = r() * 6.28;
    const chunk = new Path2D();
    for (let j = 0; j < k; j++) {
      const q = rot + (j / k) * Math.PI * 2,
        d = sz * (0.7 + r() * 0.5);
      j
        ? chunk.lineTo(x + Math.cos(q) * d, y + Math.sin(q) * d * 0.8)
        : chunk.moveTo(x + Math.cos(q) * d, y + Math.sin(q) * d * 0.8);
    }
    chunk.closePath();
    c.save();
    c.translate(-1, 1.3);
    c.fillStyle = 'rgba(120,127,136,.28)';
    c.fill(chunk);
    c.restore();
    c.fillStyle = 'rgba(247,248,250,.85)';
    c.fill(chunk);
  }
  // the floor: compacted snow, a cool light grey, flat, with a faint sole grain and a fine speckle of crystals
  c.save();
  c.clip(print);
  c.fillStyle = 'rgb(166,172,180)';
  c.fillRect(0, 0, w, h);
  c.lineCap = 'round';
  for (let i = 0; i < 22; i++) {
    const y = 100 + r() * 300,
      x0 = 70 + r() * 60,
      len = 20 + r() * 50;
    c.strokeStyle = `rgba(${r() < 0.5 ? '120,127,136' : '214,218,223'},${0.12 + r() * 0.12})`;
    c.lineWidth = 1 + r() * 1.8;
    c.beginPath();
    c.moveTo(x0, y);
    c.quadraticCurveTo(x0 + len / 2, y + 3 + r() * 5, x0 + len, y + r() * 4);
    c.stroke();
  }
  for (let i = 0; i < 1400; i++) {
    const x = r() * w,
      y = r() * h,
      v = r() < 0.5 ? 90 : 245;
    c.fillStyle = `rgba(${v},${v + 4},${v + 8},${0.05 + r() * 0.09})`;
    c.fillRect(x, y, 1 + r() * 1.6, 1 + r() * 1.6);
  }
  // the walls (sun from the right, as on the track's afternoon light): the rim on the sunny side shades the floor
  // under it, the far wall faces the sun and is lit
  c.filter = `blur(${8 * s}px)`;
  c.lineWidth = 28;
  c.strokeStyle = 'rgba(78,85,95,.7)';
  c.save();
  c.translate(-10, 6);
  c.stroke(print);
  c.restore();
  c.filter = 'none';
  const lit = c.createLinearGradient(40, 0, 140, 0);
  lit.addColorStop(0, 'rgba(240,242,245,.6)');
  lit.addColorStop(1, 'rgba(240,242,245,0)');
  c.fillStyle = lit;
  c.fillRect(0, 0, w, h);
  c.restore();
  // the rim: a soft dark edge where the shaded wall drops away, and a bright crumbled lip on the sunny side
  c.lineWidth = 2.5;
  c.strokeStyle = 'rgba(92,99,108,.5)';
  c.stroke(print);
  const lip = c.createLinearGradient(96, 0, 200, 0);
  lip.addColorStop(0, 'rgba(255,255,255,0)');
  lip.addColorStop(1, 'rgba(255,255,255,.85)');
  c.lineWidth = 5;
  c.strokeStyle = lip;
  c.save();
  c.translate(2.5, -1.5);
  c.stroke(print);
  c.restore();
  // claw dents: a short dark slit past each toe
  for (const [x, y, , ry] of TOES) {
    const tip = y + ry + 5,
      cx = x + (x - 128) * 0.05,
      tilt = -(x - 128) * 0.005;
    const g = c.createLinearGradient(cx, tip - 4, cx, tip + 9);
    g.addColorStop(0, 'rgba(80,87,96,.7)');
    g.addColorStop(1, 'rgba(80,87,96,.1)');
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(cx, tip + 2, 3, 7, tilt, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,.6)';
    c.beginPath();
    c.ellipse(cx + 2.2, tip + 3, 1.1, 4, tilt, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/**
 * The shadow his foot casts on the snow (where it is about to land, or as it swings over the road): the foot's own
 * shape, soft-edged, white on clear (the material tints it), W wide and 2W tall.
 */
export function drawYetiFootShadow(c: CanvasRenderingContext2D, W: number): void {
  const s = W / 256;
  c.save();
  c.scale(s, s);
  c.clearRect(0, 0, 256, 512);
  // (shrunk a little about its middle so the blur stays inside the canvas)
  c.translate(128, 262);
  c.scale(0.9, 0.9);
  c.translate(-128, -262);
  c.filter = `blur(${7 * s}px)`;
  c.fillStyle = '#fff';
  c.fill(footOutline());
  c.restore();
}
