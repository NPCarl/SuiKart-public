// make it more clear"). One table: every track down the side, every class across the top, and in each box whether
// the track is beaten in that class, open to race, or still locked. Under it, what each locked class takes and how
// far along the player is, because the game used to keep that to itself.
//
// Opened from PROGRESS under the track's name, and by tapping a locked class. This module only draws: what is
// beaten and what is open are the game's to say (main.ts passes them in). The rules are in profile/record.ts.
import './progressPanel.css';
import { createOverlay } from './overlay.ts';
import { kb, ktitle } from './kartButtons.ts';
import { esc } from './html.ts';

export type ProgressView = {
  /** The Single Player tracks, in the order they open. */
  tracks: readonly { name: string; simId: string }[];
  /** The classes, in the picker's order. `label`: its name, or ??? while it is still a secret. */
  classes: readonly { id: string; label: string; open: boolean }[];
  /** Has this track been beaten (finished 1st) in this class? */
  beaten(cls: string, simId: string): boolean;
  /** May this track be raced in this class now? */
  canRace(cls: string, simId: string): boolean;
  /** The classes still locked: what each one takes, and how far along the player is. */
  goals: readonly { label: string; how: string; done: number; need: number }[];
  /** A guest: the progress lasts until the page closes. */
  guest: boolean;
};

export function createProgressPanel(view: () => ProgressView) {
  const o = createOverlay('progress-panel', 620);

  function cell(v: ProgressView, cls: string, simId: string): string {
    if (v.beaten(cls, simId)) return '<td class="won" title="Beaten"><span aria-label="Beaten">✓</span></td>';
    if (v.canRace(cls, simId))
      return '<td class="open" title="Open to race"><span aria-label="Not beaten yet">○</span></td>';
    return '<td class="locked" title="Locked"><span aria-label="Locked">🔒</span></td>';
  }
  function render() {
    const v = view();
    const head = v.classes.map((c) => `<th scope="col" class="lev-${esc(c.id)}">${esc(c.label)}</th>`).join('');
    const rows = v.tracks
      .map(
        (t) => `<tr><th scope="row">${esc(t.name)}</th>${v.classes.map((c) => cell(v, c.id, t.simId)).join('')}</tr>`,
      )
      .join('');
    const goals = v.goals.length
      ? `<h3>Still to unlock</h3>${v.goals
          .map(
            (g) =>
              `<div class="goal"><b>${esc(g.label)}</b><span class="how">${esc(g.how)}</span><span class="count">${g.done} of ${g.need}</span><meter min="0" max="${g.need}" value="${g.done}"></meter></div>`,
          )
          .join('')}`
      : '<p class="sub">Every class is open.</p>';
    o.show(`${ktitle('Your progress', 'progress-panel-title')}
   <p class="sub">Finish 1st to beat a track. On 5x, 20x and 50x each win opens the next track. Beating a track on 50x opens it in the class above.</p>
   <table><thead><tr><th scope="col"><span class="visually-hidden">Track</span></th>${head}</tr></thead><tbody>${rows}</tbody></table>
   <p class="legend"><span class="won">✓</span> beaten <span class="open">○</span> open, not beaten yet <span class="locked">🔒</span> locked</p>
   ${goals}
   ${v.guest ? '<p class="sub">Playing as a guest: this lasts until you close the page. Sign in with a wallet to keep it.</p>' : ''}
   <div class="actions">${kb('Close', { id: 'pg-close', look: 'gold' })}</div>`);
    o.on('#pg-close', close);
  }
  function open() {
    o.setOpen(true);
    render();
  }
  function close() {
    o.setOpen(false);
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (o.open && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    },
    true,
  );
  return {
    open,
    close,
    get isOpen() {
      return o.open;
    },
  };
}
