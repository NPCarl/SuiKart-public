// final standings when its fourth race is done. Opened from CUPS on the track screen. This module only draws: which
// cups are open, the runs and the trophies are main.ts's to say; the rules are in cups.ts.
//
// cup's own trophy drops in under spinning light, confetti bursts, a ribbon names the place, the top three rise on a
// podium, and only then the points table. A tap skips straight to the end; reduced motion shows the end at once.
import './cupPanel.css';
import { createOverlay } from '../ui/overlay.ts';
import { kb, ktitle } from '../ui/kartButtons.ts';
import { esc } from '../ui/html.ts';
import { trophySvg } from '../results/resultsScreen.ts';
import { CUP_POINTS, type CupId } from './cups.ts';
import { CUP_COLOURS, cupTrophyHtml, fallBackMissingArt, metalOf } from './cupArt.ts';
import { confettiBurst } from './confetti.ts';

export type CupCard = {
  id: CupId;
  /** The cup's name, or ??? while its class is still a secret (100x). */
  name: string;
  tagline: string;
  /** The class's label (5x, 20x ... PUMP), or ???. */
  cls: string;
  open: boolean;
  /** What opens it, while it is locked. */
  lockedWhy: string;
  /** Best place in a finished run (1 = gold), or null for none yet. */
  best: number | null;
  /** The run of this cup on the go: the next race (1-based) of how many. */
  run: { race: number; of: number } | null;
};
export type CupView = {
  cards: CupCard[];
  /** The cup another run is on, if any (starting a new cup ends it). */
  current: string | null;
  guest: boolean;
};
export type CupFinal = {
  cup: CupId;
  name: string;
  place: number;
  rows: { name: string; icon: string | null; you: boolean; points: number; wins: number }[];
  /** Lines (HTML-safe) about what the cup earned: badges, titles, a new best. */
  news: string[];
  guest: boolean;
};

export function createCupPanel(view: () => CupView, h: { onStart(id: CupId): void; onContinue(id: CupId): void }) {
  const o = createOverlay('cup-panel', 640);

  function card(c: CupCard, current: string | null): string {
    // Each cup shows its own trophy: in the best metal won, or unlit while it is still to win. The hidden class keeps
    // its secret, trophy and all.
    const trophy =
      c.cls === '???' ? '<span class="cup-none" aria-hidden="true"></span>' : cupTrophyHtml(c.id, c.best, 'cup-art');
    const best =
      c.best === null
        ? 'Not raced yet'
        : c.best <= 3
          ? ['Gold', 'Silver', 'Bronze'][c.best - 1] + ' trophy'
          : `Best: ${c.best}th`;
    let action = '';
    if (!c.open) action = `<span class="cup-lock">🔒 ${esc(c.lockedWhy)}</span>`;
    else if (c.run)
      action =
        kb(`Continue · race ${c.run.race} of ${c.run.of}`, {
          look: 'gold',
          icon: 'play',
          attrs: `data-cup="${c.id}" data-do="continue"`,
        }) + kb('Start over', { look: 'quiet', icon: 'again', attrs: `data-cup="${c.id}" data-do="start"` });
    else
      action = kb(current ? `Start (ends your ${current} run)` : 'Start cup', {
        ...(current ? {} : { look: 'gold' as const }),
        icon: 'play',
        attrs: `data-cup="${c.id}" data-do="start"`,
      });
    return `<div class="cup-card lev-${esc(c.cls.toLowerCase())}${c.open ? '' : ' locked'}">
    <div class="cup-trophy">${trophy}</div>
    <div class="grow"><b>${esc(c.name)}</b><small><span class="cup-cls">${esc(c.cls)}</span> ${esc(c.tagline)}</small><small class="cup-best">${esc(best)}</small></div>
    <div class="cup-act">${action}</div></div>`;
  }
  function render() {
    const v = view();
    o.show(`${ktitle('Cups', 'cup-panel-title')}
   <p class="sub">Four races, one on each track. Points for every place (${CUP_POINTS.join(' · ')}); the most points after four races wins the cup, and the top three take a trophy. Your progress is saved after each race. Leaving a race halfway counts as last.</p>
   ${v.cards.map((c) => card(c, v.current)).join('')}
   ${v.guest ? '<p class="sub">Playing as a guest: trophies last until you close the page. Sign in with a wallet to keep them and earn the cup badges and titles.</p>' : ''}
   <div class="actions">${kb('Close', { id: 'cup-close' })}</div>`);
    fallBackMissingArt(o.card);
    o.on('#cup-close', close);
    o.on('[data-cup]', (el) => {
      const id = el.dataset.cup as CupId;
      close();
      if (el.dataset.do === 'continue') h.onContinue(id);
      else h.onStart(id);
    });
  }
  function open() {
    stopCeremony();
    o.setOpen(true);
    render();
  }
  function close() {
    stopCeremony();
    o.setOpen(false);
  }
  /** The confetti still falling, if any: stopped when the panel closes. */
  let stopConfetti: (() => void) | null = null;
  let revealTimer = 0;
  function picture(r: CupFinal['rows'][number], cls: string): string {
    return r.icon
      ? `<img src="${esc(r.icon)}" alt="" draggable="false">`
      : `<span class="${cls}">${esc([...r.name.trim()][0]?.toUpperCase() ?? '?')}</span>`;
  }
  /** One podium step: the racer's kart picture, name and points. The steps stand in the order 2, 1, 3. */
  function podiumStep(r: CupFinal['rows'][number] | undefined, place: number): string {
    if (!r) return '';
    return `<div class="pod pod-${place}${r.you ? ' is-you' : ''} ct-anim">
     <div class="pod-pic">${picture(r, 'cup-letter')}${r.you ? '<i>YOU</i>' : ''}</div>
     <b class="pod-name">${esc(r.name)}</b>
     <div class="pod-step"><span>${place}</span><small>${r.points} pts</small></div></div>`;
  }
  /** A cup's fourth race is done: the trophy ceremony, then the final table. */
  function showFinal(f: CupFinal, after: { onCups(): void; onTracks(): void; onTrophy?(place: number): void }) {
    stopCeremony();
    const rows = f.rows
      .map((r, i) => {
        return `<tr class="${r.you ? 'is-you' : ''}${i < 3 ? ' podium-' + (i + 1) : ''}"><td class="cup-p">${i < 3 ? trophySvg(i + 1) : i + 1}</td><td class="cup-pic">${picture(r, 'cup-letter')}</td><td class="cup-n"><b>${esc(r.name)}</b></td><td>${r.wins ? r.wins + ' win' + (r.wins === 1 ? '' : 's') : ''}</td><td class="cup-pts">${r.points}</td></tr>`;
      })
      .join('');
    const won = f.place <= 3,
      [, cupMain, cupDark] = CUP_COLOURS[f.cup],
      metal = metalOf(f.place);
    const ribbon = won
      ? `<small>${['GOLD', 'SILVER', 'BRONZE'][f.place - 1]} TROPHY</small><b>${['CHAMPION', 'RUNNER-UP', 'THIRD PLACE'][f.place - 1]}</b>`
      : `<small>${f.place}TH PLACE</small><b>SO CLOSE</b>`;
    const podium = [podiumStep(f.rows[1], 2), podiumStep(f.rows[0], 1), podiumStep(f.rows[2], 3)].join('');
    o.show(`${ktitle(f.name, 'cup-panel-title')}
   <div class="cup-stage ${won ? 'p' + f.place : 'px'}" style="--cup:${cupMain};--cup-dark:${cupDark};--metal:${metal[1]};--metal-hi:${metal[0]};--metal-lo:${metal[3]}">
    <div class="cup-rays" aria-hidden="true"></div>
    <div class="cup-hero-col">
     <div class="cup-hero ct-anim">${cupTrophyHtml(f.cup, f.place, 'cup-art')}<span class="cup-flash ct-anim" aria-hidden="true"></span></div>
     <div class="cup-ribbon ct-anim" role="status">${ribbon}</div>
     ${won ? '' : `<p class="cup-close-call ct-anim">The top three take a trophy. Race the ${esc(f.name)} again to bring one home.</p>`}
    </div>
    <div class="cup-podium" aria-label="Podium">${podium}</div>
   </div>
   <div class="cup-after ct-anim">
   <table class="cup-final"><tbody>${rows}</tbody></table>
   ${f.news.length ? `<div class="cup-news">${f.news.map((l) => `<p>${l}</p>`).join('')}</div>` : ''}
   ${f.guest ? '<p class="sub">Sign in with a wallet to keep your trophies and earn the cup badges and titles.</p>' : ''}
   <div class="actions">${kb('Tracks', { id: 'cup-tracks', icon: 'map' })}${kb('Cups', { id: 'cup-cups', look: 'gold', icon: 'badges' })}</div>
   </div>`);
    fallBackMissingArt(o.card);
    o.on('#cup-tracks', () => {
      close();
      after.onTracks();
    });
    o.on('#cup-cups', () => {
      stopCeremony();
      after.onCups();
      render();
    });
    // The moment the trophy lands (cupPanel.css: cup-drop ends at about 0.75 s): the fanfare, and confetti for a trophy.
    // A tap that skips the ceremony lands it at once.
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let landed = false;
    const land = () => {
      clearTimeout(revealTimer);
      if (landed || !o.open) return;
      landed = true;
      after.onTrophy?.(f.place);
      if (!won || still) return;
      const hero = o.card.querySelector<HTMLElement>('.cup-hero')?.getBoundingClientRect();
      if (!hero) return;
      stopConfetti = confettiBurst(o.root, hero.left + hero.width / 2, hero.top + hero.height * 0.35, [
        metal[0],
        metal[1],
        cupMain,
        '#ffffff',
        cupDark,
      ]);
    };
    o.on('.cup-stage', () => {
      o.card.classList.remove('cup-wait');
      o.card.classList.add('cup-skip');
      land();
    });
    o.card.classList.remove('cup-skip');
    o.card.classList.add('cup-ceremony');
    o.setOpen(true);
    requestAnimationFrame(() => o.card.querySelector<HTMLElement>('#cup-cups')?.focus({ preventScroll: true }));
    // The trophy picture is only fetched now: hold the ceremony (cupPanel.css .cup-wait) until it is in, so it never
    // drops in half-loaded. A slow or failed load starts it anyway after a moment, with the plain cup if need be.
    const img = o.card.querySelector<HTMLImageElement>('.cup-hero img');
    const start = () => {
      if (!o.card.classList.contains('cup-wait')) return;
      clearTimeout(revealTimer);
      o.card.classList.remove('cup-wait');
      revealTimer = window.setTimeout(land, still ? 0 : 750);
    };
    if (img && !img.complete) {
      o.card.classList.add('cup-wait');
      img.addEventListener('load', start, { once: true });
      img.addEventListener('error', start, { once: true });
      revealTimer = window.setTimeout(start, 1500);
    } else revealTimer = window.setTimeout(land, still ? 0 : 750);
  }
  function stopCeremony() {
    clearTimeout(revealTimer);
    stopConfetti?.();
    stopConfetti = null;
    o.card.classList.remove('cup-ceremony', 'cup-skip', 'cup-wait');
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
    showFinal,
    get isOpen() {
      return o.open;
    },
  };
}
