// The outer page of sideways play (see screenMode.ts): it does not run the game. It holds one frame with the game
// in it, drawn turned a quarter while the page is upright, and gets out of the way.
import { frameBox, loadScreenMode, storeScreenMode, type Turn } from './screenMode.ts';
import type { HostHandle } from './framed.ts';
import { readSafeAreaInsets } from '../safeArea.ts';

export function startHost() {
  const mode = loadScreenMode();
  let turn: Turn = mode.turn,
    angle = 0;
  const style = document.createElement('style');
  // Nothing on the outer page scrolls, zooms, selects or pulls to refresh: every touch belongs to the frame.
  style.textContent = `html.sideways-host,html.sideways-host body{margin:0;height:100%;overflow:hidden;background:#01050d;overscroll-behavior:none;touch-action:none;
 user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
html.sideways-host #app{display:none}
#sideways-frame{position:fixed;left:0;top:0;border:0;margin:0;padding:0;transform-origin:0 0;background:#01050d;display:block}`;
  document.head.appendChild(style);
  document.documentElement.classList.add('sideways-host');
  const frame = document.createElement('iframe');
  frame.id = 'sideways-frame';
  frame.title = 'SuiKart';
  frame.allow = 'screen-wake-lock; accelerometer; gyroscope; gamepad; autoplay; clipboard-write';
  function layout() {
    const b = frameBox(innerWidth, innerHeight, readSafeAreaInsets(), turn);
    angle = b.angle;
    Object.assign(frame.style, { width: b.width + 'px', height: b.height + 'px', transform: b.transform });
  }
  const handle: HostHandle = {
    angle: () => angle,
    turn: () => turn,
    setTurn(t) {
      turn = t;
      storeScreenMode({ sideways: true, turn });
      layout();
    },
    leave() {
      storeScreenMode({ sideways: false, turn });
      location.reload();
    },
  };
  (window as Window & { __suikartHost?: HostHandle }).__suikartHost = handle;
  layout();
  addEventListener('resize', layout);
  screen.orientation?.addEventListener?.('change', () => setTimeout(layout, 60));
  window.visualViewport?.addEventListener('resize', layout);
  // The same address, query and all: inside, the game sees it is framed and runs as usual.
  frame.src = location.href;
  document.body.appendChild(frame);
  // Keys and game controllers belong to the game.
  frame.addEventListener('load', () => {
    try {
      frame.contentWindow?.focus();
    } catch {
      /* fine */
    }
  });
  addEventListener('focus', () => {
    try {
      frame.contentWindow?.focus();
    } catch {
      /* fine */
    }
  });
}
