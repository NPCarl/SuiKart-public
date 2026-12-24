// Inside the turned frame (see screenMode.ts): what the game needs to know and do because it is not the top page.
//  - Wallets announce themselves on the top page of a wallet browser, not in frames: their announcements are
//    passed down, and the game's own "ready" call is passed up, so sign-in works as on a normal page.
//  - Links and form posts go to the top page, never the frame.
//  - Tilt steering needs to know which way the phone was turned: the browser still reports an upright screen.
import type { Turn } from './screenMode.ts';

/** What the outer page (host.ts) leaves on its window for the frame to find. */
export type HostHandle = {
  /** The screen angle to assume for tilt steering: 0, 90 or 270. */
  angle(): number;
  turn(): Turn;
  /** Turn the picture the other way (no reload). */
  setTurn(t: Turn): void;
  /** Leave the frame: store the choice and load the game on the top page. */
  leave(): void;
};
type HostWindow = Window & { __suikartHost?: HostHandle };

/** The outer page's handle, or null when this page is not inside our own frame. */
export function hostHandle(): HostHandle | null {
  try {
    if (window.self === window.top) return null;
    // Reading a property of another origin's window throws: only our own outer page gets past this line.
    return (window.parent as HostWindow).__suikartHost ?? null;
  } catch {
    return null;
  }
}
export const isFramed = () => hostHandle() !== null;
/** The screen angle for tilt steering: the real one on a normal page, the turn's inside the frame. */
export function effectiveScreenAngle(): number {
  const h = hostHandle();
  if (h) return h.angle();
  return screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
}
/** Go to a page on the top window (a frame must never navigate itself to the gate or anywhere else). */
export function topNavigate(url: string) {
  try {
    (window.top ?? window).location.replace(url);
  } catch {
    location.replace(url);
  }
}

const REGISTER = 'wallet-standard:register-wallet',
  READY = 'wallet-standard:app-ready';
/** Call once, before anything asks for wallets. Does nothing on a normal page. */
export function prepareFrame() {
  if (!isFramed()) return;
  document.documentElement.classList.add('framed');
  const base = document.createElement('base');
  base.target = '_top';
  document.head.prepend(base);
  const top = window.parent;
  // An event made for one window cannot be sent to another as it is: make its twin with the other window's own class.
  const twin = (to: Window, e: Event) =>
    new (to as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent(e.type, {
      detail: (e as CustomEvent).detail,
    });
  try {
    // A wallet on the top page announcing itself (now or later): tell the game in here.
    top.addEventListener(REGISTER, (e) => {
      try {
        window.dispatchEvent(twin(window, e));
      } catch {
        /* a broken wallet must not break the page */
      }
    });
    // The game saying it is ready for wallets: tell the wallets already on the top page.
    window.addEventListener(READY, (e) => {
      try {
        top.dispatchEvent(twin(top, e));
      } catch {
        /* as above */
      }
    });
  } catch {
    /* the top page went away */
  }
}
