// drawn the same way on the nameplate and on the back of the driver's helmet.
export type BannerStyle = {
  label: string;
  /** CSS background of the nameplate. */ bg: string;
  /** Text colour on it. */ ink: string;
  /** The Tag plate's edge and stripe: a bright tone of the nameplate. */ accent: string;
};
/** Gold foil: the rim and lettering of the Gold Foil nameplate. */
const GOLD_FOIL = 'linear-gradient(115deg,#7a4d05,#c8901c 18%,#ffe9a3 34%,#d9a521 48%,#fff4c4 62%,#b47b0c 80%,#6b4400)';
/** The Living Reef nameplate's rim: coral pinks running into sea green. */
const REEF_RIM = 'linear-gradient(115deg,#ff6f61,#ffb38a 28%,#5fffe0 52%,#ff8ac0 78%,#ff6f61)';
export const BANNER_STYLES: Readonly<Record<string, BannerStyle>> = {
  reef: { label: 'Reef', bg: 'linear-gradient(135deg,#0f6f95,#22b3c9)', ink: '#fff', accent: '#5fe6ff' },
  sui: { label: 'Sui Blue', bg: 'linear-gradient(135deg,#0a2f7a,#3d8bff 60%,#7cc4ff)', ink: '#fff', accent: '#6fb8ff' },
  storm: { label: 'Storm', bg: 'linear-gradient(135deg,#2c2f6e,#6e7cff)', ink: '#fff', accent: '#a3adff' },
  night: { label: 'Night', bg: 'linear-gradient(135deg,#05070f,#283048)', ink: '#fff', accent: '#8ea6d6' },
  snow: { label: 'Snow', bg: 'linear-gradient(135deg,#7fb2dc,#eaf3fb)', ink: '#0b2a3e', accent: '#bfe4ff' },
  mint: { label: 'Mint', bg: 'linear-gradient(135deg,#0d5b45,#3ddc84)', ink: '#fff', accent: '#5cf0a0' },
  lime: { label: 'Lime', bg: 'linear-gradient(135deg,#2f5a00,#8fd11f 60%,#c8ff5a)', ink: '#122200', accent: '#c8ff5a' },
  gold: { label: 'Gold', bg: 'linear-gradient(135deg,#8a5a00,#f2b632)', ink: '#1d1300', accent: '#ffd34f' },
  sunset: {
    label: 'Sunset',
    bg: 'linear-gradient(135deg,#4c1466,#e84a5f 55%,#ffb347)',
    ink: '#fff',
    accent: '#ffb04a',
  },
  flame: { label: 'Flame', bg: 'linear-gradient(135deg,#8a1500,#ff7a1a)', ink: '#fff', accent: '#ff9a3d' },
  rose: { label: 'Rose', bg: 'linear-gradient(135deg,#6e0f3a,#ff5fa2)', ink: '#fff', accent: '#ff8cc4' },
  neon: { label: 'Neon', bg: 'linear-gradient(135deg,#1b0638,#ff3fbf 70%,#29f0ff)', ink: '#fff', accent: '#ff6fd8' },
  grape: { label: 'Grape', bg: 'linear-gradient(135deg,#2a0650,#8a3dff 65%,#c49bff)', ink: '#fff', accent: '#c08bff' },
  carbon: {
    label: 'Carbon',
    bg: 'repeating-linear-gradient(45deg,#ffffff0a 0 3px,#0000 3px 6px),linear-gradient(135deg,#0d0e11,#3a3d44)',
    ink: '#fff',
    accent: '#ff4a4a',
  },
  // The Reward nameplates (shared/progression/perks.ts): offered only to wallets that earned the badge.
  'gold-foil': {
    label: 'Gold Foil',
    bg: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='12'%3E%3Cpath d='M0 6Q6 0 12 6T24 6' fill='none' stroke='%23d9a521' stroke-opacity='.16' stroke-width='.8'/%3E%3Cpath d='M0 9Q6 3 12 9T24 9' fill='none' stroke='%23d9a521' stroke-opacity='.09' stroke-width='.8'/%3E%3C/svg%3E") 0 0/24px 12px padding-box,radial-gradient(120% 140% at 20% 0%,#2a2110,#0c0a06 55%,#050403) padding-box,${GOLD_FOIL} border-box`,
    ink: '#f6d77a',
    accent: '#ffd34f',
  },
  'hazard-tape': { label: 'Hazard Tape', bg: 'linear-gradient(#1d1f25,#0d0e11)', ink: '#ffd21a', accent: '#ffd21a' },
  // For holding a Snorkel Explorer (shared/progression/perks.ts, HOLDER_SETS): offered only to a wallet that holds one.
  'living-reef': {
    label: 'Living Reef',
    bg: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='22'%3E%3Ccircle cx='6' cy='15' r='2.2' fill='none' stroke='%23fff' stroke-opacity='.28'/%3E%3Ccircle cx='17' cy='6' r='1.3' fill='none' stroke='%23fff' stroke-opacity='.22'/%3E%3Ccircle cx='31' cy='13' r='3' fill='none' stroke='%23fff' stroke-opacity='.18'/%3E%3Ccircle cx='40' cy='4' r='1.1' fill='%23fff' fill-opacity='.2'/%3E%3C/svg%3E") 0 0/44px 22px padding-box,radial-gradient(90% 160% at 85% 120%,#ff6f61aa,#ff6f6100 55%) padding-box,linear-gradient(160deg,#04203a,#07506b 55%,#0b8a93) padding-box,${REEF_RIM} border-box`,
    ink: '#fff',
    accent: '#ff8a73',
  },
};
const BANNER_EXTRA = `.banner-gold-foil{border-color:transparent!important;position:relative;overflow:hidden;isolation:isolate}
.banner-gold-foil::after{content:"";position:absolute;inset:-2px;pointer-events:none;z-index:3;mix-blend-mode:soft-light;transform:translateX(-110%);
 background:linear-gradient(105deg,#fff0 38%,#fff8dcb0 48%,#ffffffe0 50%,#fff8dcb0 52%,#fff0 60%);animation:np-glint 5.5s cubic-bezier(.45,0,.25,1) infinite}
@keyframes np-glint{0%,55%{transform:translateX(-110%)}85%,100%{transform:translateX(110%)}}
@media (prefers-reduced-motion:reduce){.banner-gold-foil::after{animation:none}}
.banner-gold-foil .np-name{background:${GOLD_FOIL} 0 0/180% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 1px 0 #000)}
.banner-gold-foil .np-sub{color:#d9b660}
.banner-gold-foil img{box-shadow:0 0 0 1.5px #d9a521}
.banner-hazard-tape{border:3px solid transparent!important;background-color:#15161a!important;background-image:linear-gradient(#1d1f25,#0d0e11),repeating-linear-gradient(135deg,#15161a 0 7px,#ffd21a 7px 14px)!important;
 background-origin:border-box!important;background-clip:padding-box,border-box!important}
.banner-living-reef{border-color:transparent!important;position:relative;overflow:hidden;isolation:isolate}
.banner-living-reef::after{content:"";position:absolute;inset:-40% -10%;pointer-events:none;z-index:3;mix-blend-mode:screen;opacity:.32;
 background:radial-gradient(28% 40% at 20% 40%,#bff 0,#bff0 70%),radial-gradient(22% 34% at 62% 70%,#bff 0,#bff0 70%),radial-gradient(18% 30% at 88% 30%,#bff 0,#bff0 70%);
 animation:np-caustic 9s ease-in-out infinite alternate}
@keyframes np-caustic{0%{transform:translate(-6%,-4%) scale(1)}100%{transform:translate(6%,5%) scale(1.15)}}
@media (prefers-reduced-motion:reduce){.banner-living-reef::after{animation:none}}
.banner-living-reef .np-name{text-shadow:0 1px 0 #021626,0 0 8px #5fffe066}
.banner-living-reef .np-sub{color:#a8f5ec}
.banner-living-reef img{box-shadow:0 0 0 1.5px #ff8a73}
.np-mark{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;margin-right:4px;border-radius:50%;vertical-align:-2px;flex:0 0 auto;
 font:italic 900 10px/1 "SuiKart Display",system-ui,sans-serif}
.np-mark-genesis{color:#2a1600;background:radial-gradient(circle at 35% 30%,#fff6c9,#ffd23a 45%,#b47b0c);box-shadow:0 0 0 1px #6b4400,0 0 5px #ffd23a99}
.np-mark-testnet{color:#15161a;background:#ffd21a;box-shadow:0 0 0 1px #15161a}
.np-mark svg{width:10px;height:10px}`;
export const bannerStyle = (id: string): BannerStyle => BANNER_STYLES[id] ?? BANNER_STYLES.reef;

/** Nameplate backgrounds, and the accent each one hands to its Tag plate (--pl). */
export function bannerCss(): string {
  return (
    Object.entries(BANNER_STYLES)
      .map(([id, b]) => `.banner-${id}{background:${b.bg};color:${b.ink};--pl:${b.accent}}`)
      .join('\n') +
    '\n' +
    BANNER_EXTRA +
    '\n' +
    PLATE_STYLE_CSS
  );
}
/** The mark beside a name (initial-release badges): a small gold G, or a wrench. '' for none. */
export function markHtml(id: string | undefined): string {
  if (id === 'genesis')
    return '<span class="np-mark np-mark-genesis" role="img" aria-label="Genesis Racer" title="Genesis Racer">G</span>';
  if (id === 'testnet')
    return '<span class="np-mark np-mark-testnet" role="img" aria-label="Testnet Survivor" title="Testnet Survivor"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M10.6 1.2a4 4 0 0 0-4.7 5.2L1.5 10.8a1.6 1.6 0 0 0 2.3 2.3l4.4-4.4a4 4 0 0 0 5.2-4.7l-2.2 2.2-2-.4-.4-2z"/></svg></span>';
  return '';
}
/** The Tag plate on the nameplate: a skewed carbon racing plate, chrome lettering, the nameplate's colour on its edge. */
export const TAG_PLATE_CSS = `.np-plate{position:relative;display:inline-flex;align-items:center;flex:0 0 auto;margin-left:3px;padding:4px 8px 4px 11px;border-radius:5px;transform:skewX(-12deg);
 background:linear-gradient(180deg,#ffffff1f,#fff0 45%),linear-gradient(180deg,#1d2633,#060b14);border:1.5px solid var(--pl,#5fe6ff);
 box-shadow:0 0 0 1px #000a,0 2px 5px #000a,inset 0 1px 0 #ffffff38,0 0 7px color-mix(in srgb,var(--pl,#5fe6ff) 45%,transparent)}
.np-plate::before{content:"";position:absolute;left:3px;top:3px;bottom:3px;width:3px;border-radius:2px;background:var(--pl,#5fe6ff);box-shadow:0 0 4px var(--pl,#5fe6ff)}
.np-plate b{display:block;transform:skewX(12deg);font:italic 900 12px/1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.12em;
 background:linear-gradient(180deg,#fff 0%,#f4f8ff 40%,#aebfd6 56%,#fff 100%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 1px 0 #000)}`;
/**
 * The Reward Tag plates: Block Zero (gold, black letters) and Hazard Plate (yellow and black chevrons). The Snorkel
 * Explorer holders' Reef Plate: sea green with a coral edge and stripe, and a few bubbles.
 */
const PLATE_STYLE_CSS = `.np-plate.ps-block-zero{background:linear-gradient(180deg,#ffffff55,#fff0 45%),linear-gradient(180deg,#ffe58a,#d9a521 55%,#8a5a00);border-color:#1d1300}
.np-plate.ps-block-zero::before{background:#1d1300;box-shadow:none}
.np-plate.ps-block-zero b{background:none;color:#120a00;filter:none}
.np-plate.ps-hazard{background:repeating-linear-gradient(135deg,#15161a 0 6px,#ffd21a 6px 12px);border-color:#15161a}
.np-plate.ps-hazard::before{display:none}
.np-plate.ps-hazard b{padding:1px 4px;border-radius:3px;background:#15161a;color:#ffd21a;filter:none;-webkit-background-clip:border-box;background-clip:border-box}
.np-plate.ps-reef-plate{background:radial-gradient(circle at 82% 30%,#fff6 0 1.5px,#fff0 2px),radial-gradient(circle at 90% 68%,#fff5 0 2.2px,#fff0 2.7px),linear-gradient(180deg,#ffffff40,#fff0 45%),linear-gradient(180deg,#14a3ad,#06506b 60%,#032a40);border-color:#ff8a73;
 box-shadow:0 0 0 1px #000a,0 2px 5px #000a,inset 0 1px 0 #ffffff38,0 0 7px #ff8a7366}
.np-plate.ps-reef-plate::before{background:#ff8a73;box-shadow:0 0 4px #ff8a73}
.np-plate.ps-reef-plate b{background:linear-gradient(180deg,#fff 0%,#eafffb 45%,#9fe9e0 58%,#fff 100%);-webkit-background-clip:text;background-clip:text}`;
/** The plate's HTML (text already safe). `style`: '' (carbon), or a initial-release plate id. */
export const tagPlateHtml = (safeText: string, style = '') =>
  `<span class="np-plate${style ? ' ps-' + style.replace(/[^a-z-]/g, '') : ''}"><b>${safeText}</b></span>`;

/**
 * The same plate as a picture, for the back of the helmet: 256 x 256, the plate in the middle (racer.ts maps it
 * round the head). `accent` is the nameplate's accent colour.
 */
export function drawTagPlate(x: CanvasRenderingContext2D, text: string, accent: string, style = ''): void {
  const W = 210,
    H = 96,
    cx = 128,
    cy = 128,
    sk = -0.2;
  x.clearRect(0, 0, 256, 256);
  x.save();
  x.translate(cx, cy);
  x.transform(1, 0, sk, 1, 0, 0);
  const r = 16,
    l = -W / 2,
    t = -H / 2;
  const plate = () => {
    x.beginPath();
    x.roundRect(l, t, W, H, r);
  };
  if (style === 'block-zero' || style === 'hazard' || style === 'reef-plate') {
    drawPlate(x, text, style, { W, H, l, t, r, sk, plate });
    x.restore();
    return;
  }
  // Body: carbon black with a lighter top, an outer dark line, then the coloured edge.
  const g = x.createLinearGradient(0, t, 0, t + H);
  g.addColorStop(0, '#2a3546');
  g.addColorStop(0.5, '#111a27');
  g.addColorStop(1, '#04080f');
  plate();
  x.fillStyle = g;
  x.fill();
  x.lineWidth = 12;
  x.strokeStyle = '#02050a';
  plate();
  x.stroke();
  x.lineWidth = 7;
  x.strokeStyle = accent;
  plate();
  x.stroke();
  // Gloss on the top half.
  x.save();
  plate();
  x.clip();
  const gl = x.createLinearGradient(0, t, 0, t + H * 0.5);
  gl.addColorStop(0, 'rgba(255,255,255,.28)');
  gl.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gl;
  x.fillRect(l, t, W, H * 0.5);
  // The racing stripe down the left.
  x.fillStyle = accent;
  x.beginPath();
  x.roundRect(l + 12, t + 12, 9, H - 24, 4);
  x.fill();
  x.restore();
  // Lettering: heavy italic, white with a dark drop.
  x.font = 'italic 900 66px "SuiKart Display",system-ui,Arial,sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.transform(1, 0, -sk, 1, 0, 0);
  x.fillStyle = 'rgba(0,0,0,.7)';
  x.fillText(text, 10, 5, W - 56);
  const tg = x.createLinearGradient(0, -30, 0, 30);
  tg.addColorStop(0, '#ffffff');
  tg.addColorStop(0.5, '#eef4ff');
  tg.addColorStop(0.56, '#b4c4da');
  tg.addColorStop(1, '#ffffff');
  x.fillStyle = tg;
  x.fillText(text, 8, 2, W - 56);
  x.restore();
}

/** The special plates on the helmet: Block Zero (gold plate, black letters), Hazard Plate (chevrons), Reef Plate. */
function drawPlate(
  x: CanvasRenderingContext2D,
  text: string,
  style: 'block-zero' | 'hazard' | 'reef-plate',
  g: { W: number; H: number; l: number; t: number; r: number; sk: number; plate: () => void },
) {
  const { W, H, l, t, sk, plate } = g;
  if (style === 'reef-plate') {
    const f = x.createLinearGradient(0, t, 0, t + H);
    f.addColorStop(0, '#14a3ad');
    f.addColorStop(0.6, '#06506b');
    f.addColorStop(1, '#032a40');
    plate();
    x.fillStyle = f;
    x.fill();
    x.lineWidth = 12;
    x.strokeStyle = '#02101a';
    plate();
    x.stroke();
    x.lineWidth = 7;
    x.strokeStyle = '#ff8a73';
    plate();
    x.stroke();
    x.save();
    plate();
    x.clip();
    const gl = x.createLinearGradient(0, t, 0, t + H * 0.5);
    gl.addColorStop(0, 'rgba(255,255,255,.3)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gl;
    x.fillRect(l, t, W, H * 0.5);
    x.fillStyle = '#ff8a73';
    x.beginPath();
    x.roundRect(l + 12, t + 12, 9, H - 24, 4);
    x.fill();
    // Bubbles rising up the right-hand end.
    x.strokeStyle = 'rgba(255,255,255,.55)';
    x.lineWidth = 2.5;
    for (const [bx, by, br] of [
      [W / 2 - 22, -18, 6],
      [W / 2 - 12, 12, 4],
      [W / 2 - 30, 24, 3.5],
    ] as const) {
      x.beginPath();
      x.arc(bx, by, br, 0, Math.PI * 2);
      x.stroke();
    }
    x.restore();
    x.font = 'italic 900 66px "SuiKart Display",system-ui,Arial,sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.transform(1, 0, -sk, 1, 0, 0);
    x.fillStyle = 'rgba(0,20,30,.7)';
    x.fillText(text, 10, 5, W - 56);
    const tg = x.createLinearGradient(0, -30, 0, 30);
    tg.addColorStop(0, '#ffffff');
    tg.addColorStop(0.5, '#eafffb');
    tg.addColorStop(0.58, '#9fe9e0');
    tg.addColorStop(1, '#ffffff');
    x.fillStyle = tg;
    x.fillText(text, 8, 2, W - 56);
    return;
  }
  if (style === 'block-zero') {
    const f = x.createLinearGradient(0, t, 0, t + H);
    f.addColorStop(0, '#ffe58a');
    f.addColorStop(0.55, '#d9a521');
    f.addColorStop(1, '#8a5a00');
    plate();
    x.fillStyle = f;
    x.fill();
    x.lineWidth = 10;
    x.strokeStyle = '#1d1300';
    plate();
    x.stroke();
    x.save();
    plate();
    x.clip();
    const gl = x.createLinearGradient(0, t, 0, t + H * 0.5);
    gl.addColorStop(0, 'rgba(255,255,255,.45)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gl;
    x.fillRect(l, t, W, H * 0.5);
    x.fillStyle = '#1d1300';
    x.beginPath();
    x.roundRect(l + 12, t + 12, 9, H - 24, 4);
    x.fill();
    x.restore();
  } else {
    x.save();
    plate();
    x.clip();
    x.fillStyle = '#ffd21a';
    x.fillRect(l, t, W, H);
    x.fillStyle = '#15161a';
    for (let i = -H; i < W + H; i += 28) {
      x.beginPath();
      x.moveTo(l + i, t);
      x.lineTo(l + i + 14, t);
      x.lineTo(l + i + 14 - H, t + H);
      x.lineTo(l + i - H, t + H);
      x.closePath();
      x.fill();
    }
    x.fillStyle = '#15161a';
    x.beginPath();
    x.roundRect(l + 22, t + 16, W - 44, H - 32, 10);
    x.fill();
    x.restore();
    x.lineWidth = 10;
    x.strokeStyle = '#15161a';
    plate();
    x.stroke();
  }
  x.font = 'italic 900 66px "SuiKart Display",system-ui,Arial,sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.transform(1, 0, -sk, 1, 0, 0);
  x.fillStyle = style === 'block-zero' ? '#120a00' : '#ffd21a';
  x.fillText(text, 8, 2, W - (style === 'hazard' ? 70 : 56));
}
