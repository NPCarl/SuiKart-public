// like you won something). One 2D canvas and about 150 paper pieces: it stops drawing and removes itself once the
// last piece has fallen, so nothing keeps running behind the menus.

type Piece = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  turn: number;
  flip: number;
  flipRate: number;
  w: number;
  h: number;
  colour: string;
};

const GRAVITY = 540;
/** Air drag a frame at 60 fps (scaled to the real frame time, so slow devices see the same fall). */
const DRAG = 0.985;
/** No piece lives longer than this, however slowly it falls. */
const MAX_SECONDS = 5;

/**
 * Fires from (x, y) in viewport pixels, up and outwards. Returns a function that stops it early.
 * `host` is the full-screen layer the canvas goes on (the cup panel's backdrop).
 */
export function confettiBurst(host: HTMLElement, x: number, y: number, colours: readonly string[], count = 150) {
  const canvas = document.createElement('canvas');
  canvas.className = 'cup-confetti';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  // Confetti is small and quick: a DPR above 1.5 costs fill rate and nobody sees the difference.
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const width = window.innerWidth,
    height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);

  const pieces: Piece[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2,
      speed = 380 + Math.random() * 620;
    pieces.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      spin: Math.random() * Math.PI * 2,
      turn: (Math.random() - 0.5) * 12,
      flip: Math.random() * Math.PI * 2,
      flipRate: 6 + Math.random() * 8,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 4,
      colour: colours[i % colours.length],
    });
  }

  let last = performance.now(),
    age = 0,
    frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    canvas.remove();
  };
  const step = (now: number) => {
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    age += dt;
    if (!ctx || age > MAX_SECONDS) return stop();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    let alive = 0;
    const drag = Math.pow(DRAG, dt * 60);
    for (const p of pieces) {
      p.vx *= drag;
      p.vy = p.vy * drag + GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += p.turn * dt;
      p.flip += p.flipRate * dt;
      if (p.y > height + 20) continue;
      alive++;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      // The paper turning over: squash one side, and darken it a little while it shows its back.
      const face = Math.cos(p.flip);
      ctx.scale(1, Math.max(Math.abs(face), 0.15));
      ctx.globalAlpha = face < 0 ? 0.75 : 1;
      ctx.fillStyle = p.colour;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (!alive) return stop();
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return stop;
}
