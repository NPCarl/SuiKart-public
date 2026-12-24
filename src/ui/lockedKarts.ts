// are not listed with the others: this box counts them, and tapping it lists what earns each one, with the player's
import './lockedKarts.css';
import { esc } from './html.ts';

export type LockedKart = {
  /** What earns it, e.g. "Beat every track on Pump". */
  how: string;
  /** The player's progress, e.g. "Progress 3 / 5". */
  progress: string;
};

/** Adds the box to the menu panel. Returns the function that shows the karts still locked (none: no box). */
export function mountLockedKarts(parent: HTMLElement): (locked: readonly LockedKart[]) => void {
  const corner = document.createElement('div');
  corner.className = 'locked-corner';
  corner.hidden = true;
  corner.innerHTML =
    '<button type="button" class="locked-count" aria-expanded="false" aria-controls="locked-hints">' +
    '<span class="locked-name"><span class="locked-icon" aria-hidden="true">🔒</span><span class="locked-label">LOCKED</span></span>' +
    '<span class="locked-number"><b></b><span class="locked-word"></span></span></button>' +
    '<div id="locked-hints" class="locked-hints" role="dialog" aria-label="How to unlock karts" hidden></div>';
  const button = corner.querySelector<HTMLButtonElement>('.locked-count')!;
  const hints = corner.querySelector<HTMLElement>('.locked-hints')!;
  const setOpen = (open: boolean) => {
    hints.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', () => setOpen(hints.hidden));
  // The list closes on a tap anywhere else, or on Escape.
  document.addEventListener('pointerdown', (e) => {
    if (!hints.hidden && !corner.contains(e.target as Node)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !hints.hidden) setOpen(false);
  });
  parent.prepend(corner);
  return (locked) => {
    corner.hidden = locked.length === 0;
    if (!locked.length) setOpen(false);
    const word = locked.length === 1 ? 'KART' : 'KARTS';
    button.querySelector('b')!.textContent = String(locked.length);
    button.querySelector('.locked-word')!.textContent = word;
    button.setAttribute('aria-label', locked.length + ' ' + word.toLowerCase() + ' locked. Show how to unlock them');
    hints.innerHTML =
      '<strong class="locked-hints-title">HOW TO UNLOCK</strong><ol>' +
      locked
        .map(
          (kart) =>
            '<li><span class="locked-hint-how">' +
            esc(kart.how) +
            '</span><span class="locked-hint-progress">' +
            esc(kart.progress) +
            '</span></li>',
        )
        .join('') +
      '</ol><p class="locked-hints-note">Earn them in Single Player, then race them in Multiplayer too.</p>';
  };
}
