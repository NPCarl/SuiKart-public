// fastest laps set online by racers wearing a Snorkel Explorer, with their Explorers on it, until someone beats them.
// REEF RECORD, in view from the starting grid. The records come from the server (GET /api/reef,
// worker/db.ts reefBoard): the race server read each picture from the chain, never from a player.
//
// The game tells the track what to show (setReefRecords); the track draws it onto its billboard.
import { REEF_CLASSES, type ReefBoard, type ReefClass } from '../../../shared/progression/rules.ts';
import { safeImageUrl } from '../../../shared/net/pictures.ts';
import { loadPicture } from '../../driver/racer.ts';
import { raceTimeText } from '../../results/standings.ts';

export { REEF_POSTER } from './billboards.ts';

/** Nobody holds any of them (also what shows before the server answers, or without one). */
export const EMPTY_REEF: ReefBoard = { '20x': null, '50x': null, '100x': null };

let shown: ReefBoard = EMPTY_REEF;
const subs = new Set<(s: ReefBoard) => void>();
/** The records to show. */
export function setReefRecords(records: ReefBoard): void {
  if (JSON.stringify(shown) === JSON.stringify(records)) return;
  shown = records;
  for (const f of subs) f(shown);
}
export function onReefRecords(fn: (s: ReefBoard) => void): () => void {
  subs.add(fn);
  fn(shown);
  return () => subs.delete(fn);
}

const FONT = '"SuiKart Display",system-ui,Arial,sans-serif';
const shortAddress = (a: string) => a.slice(0, 6) + '…' + a.slice(-4);

/** The sea, light from the surface and a coral band along the bottom. */
function backdrop(c: CanvasRenderingContext2D, W: number, H: number) {
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#04203a');
  g.addColorStop(0.65, '#07506b');
  g.addColorStop(1, '#0b8a93');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  c.save();
  c.globalAlpha = 0.1;
  c.fillStyle = '#bff';
  for (const [x, w] of [
    [0.12, 0.06],
    [0.4, 0.04],
    [0.68, 0.08],
    [0.9, 0.035],
  ]) {
    c.beginPath();
    c.moveTo(x * W, 0);
    c.lineTo((x + w) * W, 0);
    c.lineTo((x + w * 2.4) * W, H);
    c.lineTo((x + w * 1.2) * W, H);
    c.closePath();
    c.fill();
  }
  c.restore();
  const band = c.createLinearGradient(0, H * 0.9, 0, H);
  band.addColorStop(0, '#ff6f61');
  band.addColorStop(1, '#c2405a');
  c.fillStyle = band;
  c.fillRect(0, H * 0.92, W, H * 0.08);
  c.fillStyle = '#ff8ac0';
  const r = H * 0.022;
  for (let x = 0; x < W; x += r * 2.9) {
    c.beginPath();
    c.arc(x + r, H * 0.92, r * (1 + ((x * 7) % 5) / 10), Math.PI, 0);
    c.fill();
  }
}

/** One class's column: the class, the Explorer in a coral frame, the lap and the name, or an unclaimed slot. */
function column(
  c: CanvasRenderingContext2D,
  cls: ReefClass,
  rec: ReefBoard[ReefClass],
  pic: HTMLImageElement | null,
  x: number,
  w: number,
  H: number,
) {
  const cx = x + w / 2,
    u = H / 1024;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  // The class, on a coral pill.
  c.font = `italic 900 ${96 * u}px ${FONT}`;
  const label = cls.toUpperCase(),
    lw = c.measureText(label).width + 70 * u;
  c.fillStyle = '#ff8a73';
  c.beginPath();
  c.roundRect(cx - lw / 2, 36 * u, lw, 116 * u, 58 * u);
  c.fill();
  c.fillStyle = '#021626';
  c.fillText(label, cx, 128 * u);
  // The picture.
  const s = 430 * u,
    px = cx - s / 2,
    py = 186 * u;
  c.save();
  c.shadowColor = '#5fffe0';
  c.shadowBlur = 34 * u;
  c.fillStyle = '#ff8a73';
  c.beginPath();
  c.roundRect(px - 14 * u, py - 14 * u, s + 28 * u, s + 28 * u, 40 * u);
  c.fill();
  c.restore();
  c.fillStyle = '#021626';
  c.beginPath();
  c.roundRect(px, py, s, s, 28 * u);
  c.fill();
  if (rec && pic) {
    c.save();
    c.beginPath();
    c.roundRect(px, py, s, s, 28 * u);
    c.clip();
    const k = Math.max(s / pic.width, s / pic.height),
      pw = pic.width * k,
      ph = pic.height * k;
    c.drawImage(pic, px + (s - pw) / 2, py + (s - ph) / 2, pw, ph);
    c.restore();
  } else {
    // A snorkel mask waiting for its owner.
    c.save();
    c.translate(cx, py + s / 2);
    c.strokeStyle = '#5fffe0';
    c.lineWidth = 18 * u;
    c.globalAlpha = 0.85;
    c.beginPath();
    c.roundRect(-150 * u, -68 * u, 300 * u, 136 * u, 64 * u);
    c.stroke();
    c.beginPath();
    c.moveTo(162 * u, -12 * u);
    c.lineTo(186 * u, -12 * u);
    c.lineTo(186 * u, -180 * u);
    c.stroke();
    c.font = `italic 900 ${150 * u}px ${FONT}`;
    c.fillStyle = '#5fffe0';
    c.textBaseline = 'middle';
    c.fillText('?', 0, 10 * u);
    c.restore();
  }
  // The lap and who set it.
  const max = w - 40 * u;
  c.textBaseline = 'alphabetic';
  if (rec) {
    c.fillStyle = '#fff';
    c.font = `italic 900 ${132 * u}px ${FONT}`;
    c.fillText(raceTimeText(rec.ticks), cx, 782 * u, max);
    c.fillStyle = '#ffe0d6';
    c.font = `italic 900 ${66 * u}px ${FONT}`;
    c.fillText(rec.name ?? shortAddress(rec.address), cx, 866 * u, max);
  } else {
    c.fillStyle = '#fff';
    c.font = `italic 900 ${104 * u}px ${FONT}`;
    c.fillText('UNCLAIMED', cx, 772 * u, max);
    c.fillStyle = '#a8f5ec';
    c.font = `bold ${52 * u}px ${FONT}`;
    c.fillText('Your Explorer here', cx, 856 * u, max);
  }
}

/**
 * Draw the board: 20x, 50x and 100x side by side. `pics` are the holders' pictures in the same order (null where
 * there is none, or it would not load). `width` is the canvas width; the height is half of it.
 */
export function drawReefPoster(
  canvas: HTMLCanvasElement,
  records: ReefBoard,
  pics: readonly (HTMLImageElement | null)[],
  width = 2048,
): void {
  const W = width,
    H = width / 2;
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;
  backdrop(c, W, H);
  const pad = W * 0.015,
    cw = (W - pad * 2) / REEF_CLASSES.length;
  REEF_CLASSES.forEach((cls, i) => {
    const x = pad + i * cw;
    if (i) {
      // A faint divider between the classes.
      c.fillStyle = 'rgba(191,255,255,.16)';
      c.fillRect(x - 2, H * 0.06, 4, H * 0.8);
    }
    column(c, cls, records[cls], pics[i] ?? null, x, cw, H);
  });
}

/** Load the holders' pictures, in REEF_CLASSES order (null where there is none or it will not load). */
export function reefPictures(records: ReefBoard): Promise<(HTMLImageElement | null)[]> {
  return Promise.all(
    REEF_CLASSES.map((cls) => {
      const rec = records[cls],
        u = rec ? safeImageUrl(rec.img) : null;
      return u ? loadPicture(u) : Promise.resolve(null);
    }),
  );
}
