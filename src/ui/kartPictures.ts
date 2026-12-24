// Kart pictures made from the showroom's 3D render (2026-11-28: moved out of main.ts). Both take the canvas the kart
// was just drawn on and return a PNG data address; neither touches the scene. main.ts (captureKartIcons) renders each
// kart once and keeps the pictures.
//   kartAvatar         the whole kart on a lit backdrop, square: profile pictures, the results screen, CPU racers
//   createCyanOutline  the kart as a cyan contour drawing: the kart screen's cards

/** Backdrop colours behind each kart's picture: [centre, edge]. */
const KART_AVATAR_BG: Record<string, [string, string]> = {
  shell: ['#ffb6dd', '#5b1f6e'],
  steam: ['#ffd27a', '#5a2410'],
  ufo: ['#b8ff8a', '#0b4d5a'],
  paper: ['#ffe6a8', '#7a2e3e'],
  shopping: ['#ffc96b', '#2b3a55'],
  cloud: ['#c9f1ff', '#1d3f8a'],
  iceshark: ['#dff6ff', '#13406f'],
  timemachine: ['#ffcf8a', '#1d2433'],
  suicart: ['#a9d4ff', '#0b2a66'],
};
/**
 * A kart's avatar: the showroom render of the whole kart, trimmed to what it covers, then centred and scaled to fit
 * inside a square on a lit backdrop. Nothing is cut off whatever the kart's shape.
 */
export function kartAvatar(webglCanvas: HTMLCanvasElement, id: string): string {
  const w = webglCanvas.width,
    h = webglCanvas.height;
  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  const sctx = src.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(webglCanvas, 0, 0);
  const px = sctx.getImageData(0, 0, w, h).data;
  let l = w,
    t = h,
    r = -1,
    b = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (px[(y * w + x) * 4 + 3] > 20) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
  const S = 256,
    out = document.createElement('canvas');
  out.width = out.height = S;
  const c = out.getContext('2d')!;
  const [hi, lo] = KART_AVATAR_BG[id] ?? ['#9fe8ff', '#0b2a5c'];
  const g = c.createRadialGradient(S * 0.42, S * 0.34, S * 0.05, S * 0.5, S * 0.5, S * 0.78);
  g.addColorStop(0, hi);
  g.addColorStop(0.55, lo);
  g.addColorStop(1, '#020a18');
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  // Light rays behind the kart.
  c.save();
  c.translate(S / 2, S * 0.56);
  c.globalAlpha = 0.13;
  c.fillStyle = '#fff';
  for (let k = 0; k < 12; k++) {
    c.rotate(Math.PI / 6);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(S, -S * 0.09);
    c.lineTo(S, S * 0.09);
    c.closePath();
    c.fill();
  }
  c.restore();
  // A soft shadow under the kart.
  const sh = c.createRadialGradient(S / 2, S * 0.8, 2, S / 2, S * 0.8, S * 0.36);
  sh.addColorStop(0, '#000a');
  sh.addColorStop(1, '#0000');
  c.fillStyle = sh;
  c.fillRect(0, S * 0.62, S, S * 0.38);
  if (r >= l && b >= t) {
    const bw = r - l + 1,
      bh = b - t + 1,
      fit = Math.min((S * 0.86) / bw, (S * 0.74) / bh);
    const dw = bw * fit,
      dh = bh * fit;
    c.drawImage(src, l, t, bw, bh, (S - dw) / 2, S * 0.86 - dh, dw, dh);
  }
  // Glass shine.
  const gl = c.createLinearGradient(0, 0, 0, S * 0.5);
  gl.addColorStop(0, '#ffffff40');
  gl.addColorStop(1, '#ffffff00');
  c.fillStyle = gl;
  c.beginPath();
  c.ellipse(S * 0.5, S * 0.06, S * 0.62, S * 0.32, 0, 0, Math.PI * 2);
  c.fill();
  return out.toDataURL('image/png');
}

// Turn each REAL model preview into a cyan silhouette/contour illustration.
// The output has transparent interiors and no original kart paint colors.
// Capture happens only once per model, not every animation frame.
export function createCyanOutline(webglCanvas: HTMLCanvasElement): string {
  const width = webglCanvas.width,
    height = webglCanvas.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D thumbnail drawing unavailable');
  ctx.drawImage(webglCanvas, 0, 0, width, height);
  const input = ctx.getImageData(0, 0, width, height);
  const source = input.data,
    output = ctx.createImageData(width, height);
  const dest = output.data;
  const alphaAt = (x: number, y: number) => source[(y * width + x) * 4 + 3];
  const lightAt = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return source[i] * 0.24 + source[i + 1] * 0.62 + source[i + 2] * 0.14;
  };
  for (let y = 2; y < height - 2; y++)
    for (let x = 2; x < width - 2; x++) {
      const i = (y * width + x) * 4;
      const a = source[i + 3];
      if (a < 24) continue;
      const boundary =
        alphaAt(x - 2, y) < 38 || alphaAt(x + 2, y) < 38 || alphaAt(x, y - 2) < 38 || alphaAt(x, y + 2) < 38;
      // Select material boundaries only, suppressing noisy texture speckles.
      const intensityDiff = Math.max(
        Math.abs(lightAt(x - 2, y) - lightAt(x + 2, y)),
        Math.abs(lightAt(x, y - 2) - lightAt(x, y + 2)),
      );
      const interior = a > 95 && intensityDiff > 91;
      if (!boundary && !interior) continue;
      dest[i] = boundary ? 168 : 67;
      dest[i + 1] = boundary ? 244 : 196;
      dest[i + 2] = 255;
      dest[i + 3] = boundary ? 255 : 174;
    }
  ctx.clearRect(0, 0, width, height);
  ctx.putImageData(output, 0, 0);
  // Crop transparent whitespace so each tiny outline fills its button and
  // remains recognizable even on short landscape phones.
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (dest[(y * width + x) * 4 + 3] < 80) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  if (right < left) return canvas.toDataURL('image/png');
  const pad = 4;
  const x0 = Math.max(0, left - pad),
    y0 = Math.max(0, top - pad);
  const w = Math.min(width - x0, right - x0 + pad + 1);
  const h = Math.min(height - y0, bottom - y0 + pad + 1);
  const cropped = document.createElement('canvas');
  cropped.width = w;
  cropped.height = h;
  cropped.getContext('2d')?.drawImage(canvas, x0, y0, w, h, 0, 0, w, h);
  return cropped.toDataURL('image/png');
}
