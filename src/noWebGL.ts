// Shown instead of the game when the browser cannot draw 3D (2026-11-30: a tester's Chrome on a Mac showed the
// landing page and the kart screen side by side and nothing worked). The game draws with WebGL 2; with graphics
// acceleration turned off, or a graphics chip the browser has blocked, there is none, and before this page the game
// stopped partway through starting with half its menus showing. Kept small and free of the game's code, so it comes up
// even where the game cannot.
import { visitEvent, enableVisitLog } from './progression/visits.ts';

/** The steps to turn graphics acceleration back on, for the browser this is. */
function howToFix(): string {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua))
    return 'In Firefox: Settings, General, Performance. Tick <b>Use recommended performance settings</b> (or <b>Use hardware acceleration when available</b>), then restart Firefox.';
  if (/Edg\//.test(ua))
    return 'In Edge: Settings, System and performance. Turn on <b>Use graphics acceleration when available</b>, then press Restart.';
  if (/Chrome\/|Chromium\/|CriOS\//.test(ua) && !/Mobile/.test(ua))
    return 'In Chrome (and Brave): Settings, System. Turn on <b>Use graphics acceleration when available</b>, then press Relaunch.';
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua))
    return 'In Safari: update macOS or iOS to a recent version; Safari 15 and later can run SuiKart.';
  return 'Turn on graphics (hardware) acceleration in your browser settings and restart the browser, or open SuiKart in an up-to-date Chrome or Safari.';
}

export function showNoWebGL() {
  const base = import.meta.env.BASE_URL;
  const style = document.createElement('style');
  style.textContent = `
#nogl{position:fixed;inset:0;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 30%,#06264a,#01050d 70%);color:#e8f6ff;font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;overflow:auto}
#nogl .card{max-width:560px;width:100%;text-align:center;padding:28px 26px;border:2px solid #39c6ff;border-radius:22px;background:rgba(3,18,38,.86);box-shadow:0 0 28px rgba(57,198,255,.35)}
#nogl img{width:min(420px,90%);height:auto}
#nogl h1{margin:14px 0 8px;font-size:22px;letter-spacing:.04em;color:#ffd75e}
#nogl p{margin:10px 0}
#nogl .fix{padding:12px 14px;border-radius:14px;background:rgba(57,198,255,.12);text-align:left}
#nogl .small{opacity:.75;font-size:14px}
#nogl button{margin-top:14px;padding:12px 28px;border:0;border-radius:999px;background:linear-gradient(#ffe27a,#f0a815);color:#1d1300;font:800 16px system-ui,sans-serif;letter-spacing:.06em;cursor:pointer}`;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'nogl';
  root.innerHTML = `<div class="card" role="alert">
<img src="${base}ui/suikart-wordmark.webp" alt="SuiKart" draggable="false">
<h1>3D GRAPHICS ARE OFF IN THIS BROWSER</h1>
<p>SuiKart draws its tracks in 3D, and this browser is not letting it use your graphics card right now.</p>
<p class="fix">${howToFix()}</p>
<p class="small">Still stuck? Try another browser, or update your graphics drivers. You can check at <b>get.webgl.org/webgl2</b>: if you see a spinning cube there, SuiKart will run too.</p>
<button type="button">TRY AGAIN</button>
</div>`;
  root.querySelector('button')!.onclick = () => location.reload();
  document.body.appendChild(root);
  // On the server's triage page, so a tester who cannot start the game shows up rather than vanishing. The site only
  // keeps it for a signed-in tester or a guest link, like every visit event.
  if (import.meta.env.PROD) {
    visitEvent('nogl');
    enableVisitLog();
  }
}
