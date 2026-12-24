// The page around a race on phones and tablets: fullscreen, screen wake lock, holding the screen the way it
// was at the start, and getting sound back after the app was in the background. See
// Only for touch devices: desktop keeps today's behaviour (no fullscreen, no wake lock).
//
// asks the player to turn the phone any more.

import { isFramed } from './sideways/framed.ts';

type WakeLockLike = { release(): Promise<void>; addEventListener?(t: 'release', f: () => void): void };
type OrientationLock = { lock?: (o: string) => Promise<void>; unlock?: () => void };
export type AppShellHost = {
  /** Touch controls in use (touch device, no game controller lately). */
  touch(): boolean;
  /** Wake the sound back up (after the app was in the background). */
  resumeAudio(): void;
};

export function createAppShell(host: AppShellHost) {
  let inRace = false,
    wakeLock: WakeLockLike | null = null,
    weWentFullscreen = false,
    wakeLockError = '',
    fullscreenError = '';
  // In the turned frame of sideways play, fullscreen and the orientation lock belong to the outer page: making
  // the frame itself fullscreen would draw it straight and undo the turn. The outer page going fullscreen and
  // locking to landscape (Android Chrome) turns the page for real, and the frame is then simply drawn straight.
  type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
  const pageWin = (): Window => {
    try {
      return isFramed() ? window.parent : window;
    } catch {
      return window;
    }
  };
  const pageDoc = () => pageWin().document as FsDoc;
  const fsElement = () => {
    const d = pageDoc();
    return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
  };
  const standalone = () =>
    matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

  async function takeWakeLock() {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockLike> } }).wakeLock;
    if (!wl || wakeLock || !inRace || document.hidden) return;
    try {
      wakeLock = await wl.request('screen');
      wakeLockError = '';
      wakeLock.addEventListener?.('release', () => {
        wakeLock = null;
      });
    } catch (e) {
      wakeLockError = String(e); /* refused (low battery, not visible, not allowed): the screen may dim */
    }
  }
  function dropWakeLock() {
    const w = wakeLock;
    wakeLock = null;
    void w?.release().catch(() => {});
  }

  /** From a tap (START RACE, RACE AGAIN, RESTART): fullscreen, and the screen held as it is, where the browser allows. */
  function enterFromTap() {
    if (!host.touch() || standalone() || fsElement()) return;
    const el = pageDoc().documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      const p = el.requestFullscreen?.({ navigationUI: 'hide' });
      if (p) {
        weWentFullscreen = true;
        void p.then(holdOrientation).catch((e) => {
          weWentFullscreen = false;
          fullscreenError = String(e);
        });
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
        weWentFullscreen = true;
      }
    } catch {
      weWentFullscreen = false;
    }
  }
  /**
   * Keep the screen the way the player holds it as the race starts, so leaning into a corner cannot flip the
   * picture mid-race. Android Chrome in fullscreen and installed apps only; elsewhere the page simply follows
   * the phone, and the race is laid out for either way up.
   */
  function holdOrientation() {
    // (Inside the turned frame the game is always wide, so this asks the outer page for landscape.)
    const o = pageWin().screen.orientation as (ScreenOrientation & OrientationLock) | undefined;
    try {
      void o?.lock?.(innerWidth >= innerHeight ? 'landscape' : 'portrait')?.catch(() => {});
    } catch {
      /* not supported (iPhone) */
    }
  }
  function unlockOrientation() {
    try {
      (pageWin().screen.orientation as (ScreenOrientation & OrientationLock) | undefined)?.unlock?.();
    } catch {
      /* fine */
    }
  }

  /** The race is on screen. */
  function raceShown() {
    inRace = true;
    void takeWakeLock();
    if (standalone() || fsElement()) holdOrientation();
  }
  /** Back to the menus: give everything back. */
  function menusShown() {
    inRace = false;
    dropWakeLock();
    unlockOrientation();
    if (weWentFullscreen && fsElement()) {
      const d = pageDoc();
      try {
        void (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.())?.catch?.(() => {});
      } catch {
        /* fine */
      }
    }
    weWentFullscreen = false;
  }

  // ---------------------------------------------------------------- coming back from the background
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    host.resumeAudio();
    // The browser drops the wake lock whenever the tab is hidden: take it again.
    void takeWakeLock();
  });
  addEventListener('pageshow', () => host.resumeAudio());
  addEventListener('focus', () => host.resumeAudio());
  pageDoc().addEventListener('fullscreenchange', () => {
    if (!fsElement()) weWentFullscreen = false;
  });

  return {
    enterFromTap,
    raceShown,
    menusShown,
    get wakeLocked() {
      return !!wakeLock;
    },
    get wakeLockError() {
      return wakeLockError;
    },
    get fullscreenError() {
      return fullscreenError;
    },
  };
}
