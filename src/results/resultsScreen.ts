// goes on behind it (the CPUs finish their laps, the hazards and the track's set pieces keep moving) while the
// camera swings behind the player's kart. Rows fill in as each kart crosses the line.
//
// Shown: place (gold, silver and bronze trophies for the podium), picture, name, kart, every lap time, race
// time, gap to the winner, the fastest lap of the race; then the player's record (best lap against their personal
// best, badges) and a strip of race stats.
import './results.css';
import { esc } from '../ui/html.ts';
import { kb, type IconName } from '../ui/kartButtons.ts';
import { gapText, ordinal, raceTimeText, type Standings } from './standings.ts';

export type Racer = {
  name: string;
  /** Second line: the kart for the player, "CPU" for a CPU. */
  sub: string;
  /** Picture URL (the player's avatar, else the kart's render); null = the name's first letter. */
  icon: string | null;
  you: boolean;
  /** The racer's flag (HTML, already safe) and title words, shown with the name. */
  flag?: string;
  title?: string;
};
export type Stat = { label: string; value: string; good?: boolean };
export type ResultsView = {
  track: string;
  meta: string;
  laps: number;
  you: number;
  /** By kart index. */
  racers: Racer[];
  standings: Standings;
  /** Seconds left of the wait for the karts still racing (null once the table is final). */
  waitLeft: number | null;
  /** Lines about the player's record (already HTML-safe). */
  record: string[];
  stats: Stat[];
  buttons: ResultsButton[];
  cup?: CupView;
};
/** A button under the results. `main`: the gold one, which Enter and a controller's A press too. */
export type ResultsButton = { act: string; label: string; icon: IconName; main?: boolean; quiet?: boolean };
/** A cup race (src/cups/cups.ts): the cup's table so far, this race counted in. */
export type CupView = {
  name: string;
  /** 1-based race number, and how many the cup has. */
  race: number;
  of: number;
  rows: { name: string; icon: string | null; you: boolean; points: number; gained: number }[];
  /** The table still counts karts that are racing (their place is projected). */
  projected: boolean;
};
export type ResultsHooks = { onAct(act: string): void; onSkip(): void };
/** Single Player outside a cup: Change kart, the gold button (RACE AGAIN or NEXT RACE), Tracks. */
export const STANDARD_BUTTONS = (main: { act: string; label: string; icon: IconName }): ResultsButton[] => [
  { act: 'kart', label: 'Change kart', icon: 'kart' },
  { ...main, main: true },
  { act: 'tracks', label: 'Tracks', icon: 'map' },
];

const TROPHY_COLOURS = [
  ['#fff3a6', '#ffd23f', '#b9780f'],
  ['#ffffff', '#d5dde6', '#7f8c99'],
  ['#ffd2a6', '#d9894a', '#7a3f17'],
];
/** A small cup, gold, silver or bronze (place 1 to 3). */
export function trophySvg(place: number): string {
  const [hi, mid, lo] = TROPHY_COLOURS[place - 1] ?? TROPHY_COLOURS[0];
  const id = 'tr' + place;
  return (
    `<svg class="res-trophy" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset=".45" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient></defs>` +
    `<path d="M9 4h14v7a7 7 0 0 1-14 0z" fill="url(#${id})" stroke="${lo}" stroke-width="1.2"/>` +
    `<path d="M9 6H5v2a5 5 0 0 0 5 5M23 6h4v2a5 5 0 0 1-5 5" fill="none" stroke="url(#${id})" stroke-width="2.2"/>` +
    `<path d="M14 17h4v4h-4z" fill="url(#${id})"/><path d="M10 21h12l1 5H9z" fill="url(#${id})" stroke="${lo}" stroke-width="1.2"/>` +
    `<path d="M12 6v4" stroke="#fff" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/></svg>`
  );
}

/** Lap times stay short in the table: 41.23, or 1:02.45 for a lap over a minute. */
function lapCell(ticks: number): string {
  const t = ticks / 60;
  if (t < 60) return t.toFixed(2);
  const m = Math.floor(t / 60);
  return m + ':' + (t - m * 60).toFixed(2).padStart(5, '0');
}

/** The cup's table under the race results: points so far, with this race's points beside them. */
function cupHtml(c: CupView): string {
  const rows = c.rows
    .map((r, i) => {
      const pic = r.icon
        ? `<img src="${esc(r.icon)}" alt="" draggable="false">`
        : `<span class="res-letter">${esc([...r.name.trim()][0]?.toUpperCase() ?? '?')}</span>`;
      return `<tr class="${r.you ? 'is-you' : ''}"><td class="res-place">${i + 1}</td><td class="res-pic">${pic}</td><td class="res-name"><b>${esc(r.name)}</b></td><td class="cup-gain">+${r.gained}</td><td class="cup-pts">${r.points}</td></tr>`;
    })
    .join('');
  return `<div class="res-cup"><h3>${esc(c.name)} · race ${c.race} of ${c.of}${c.projected ? ' <small>(others still racing)</small>' : ''}</h3>
   <table class="res-cup-table"><thead><tr><th></th><th></th><th class="res-name">CUP STANDINGS</th><th>RACE</th><th>PTS</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function createResultsScreen(h: ResultsHooks) {
  const root = document.createElement('div');
  root.id = 'results';
  root.hidden = true;
  root.innerHTML = '<section class="res-panel" role="dialog" aria-modal="false" aria-labelledby="res-title"></section>';
  document.body.appendChild(root);
  const panel = root.querySelector('.res-panel') as HTMLElement;
  panel.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'skip') h.onSkip();
    else if (act) h.onAct(act);
  });
  let shown = '',
    mainAct = 'again',
    seenFinished = new Set<number>(),
    opened = 0;

  function row(v: ResultsView, i: number): string {
    const s = v.standings.rows[i],
      r = v.racers[s.kart] ?? { name: 'Racer', sub: '', icon: null, you: false };
    const settled = s.finished || s.projected;
    const fresh = settled && !seenFinished.has(s.kart) && performance.now() - opened > 400;
    const fastest = v.standings.fastest;
    const pic = r.icon
      ? `<img src="${esc(r.icon)}" alt="" draggable="false">`
      : `<span class="res-letter">${esc([...r.name.trim()][0]?.toUpperCase() ?? '?')}</span>`;
    const place = settled && s.place <= 3 ? trophySvg(s.place) : `<span class="res-num">${s.place}</span>`;
    const laps: string[] = [];
    for (let n = 0; n < v.laps; n++) {
      const t = s.laps[n];
      if (t === undefined) {
        laps.push(
          `<td class="res-lap res-empty">${!settled && n === s.lap - 1 ? '<span class="res-live" aria-label="on this lap"></span>' : '—'}</td>`,
        );
        continue;
      }
      const cls = ['res-lap'];
      if (fastest && fastest.kart === s.kart && fastest.lap === n + 1) cls.push('res-fastest');
      else if (s.laps.length > 1 && t === s.bestLap) cls.push('res-best');
      laps.push(`<td class="${cls.join(' ')}">${lapCell(t)}</td>`);
    }
    const winner = v.standings.rows[0]?.ticks;
    const time =
      s.ticks === null
        ? `<span class="res-racing">LAP ${Math.min(s.lap, v.laps)}/${v.laps}</span>`
        : `${s.projected ? '<span class="res-est" title="Still racing: estimated from their pace">~</span>' : ''}${raceTimeText(s.ticks)}`;
    const gap = s.ticks === null || winner == null ? '' : s.place === 1 ? '' : gapText(s.ticks - winner);
    const tags =
      fastest && fastest.kart === s.kart
        ? '<span class="res-tag res-fl" title="Fastest lap of the race">⚡<span class="res-fl-text"> FASTEST LAP</span></span>'
        : '';
    const sub = [r.title ? `<span class="res-title">${esc(r.title)}</span>` : '', esc(r.sub)]
      .filter(Boolean)
      .join(' · ');
    return `<tr class="res-row${r.you ? ' is-you' : ''}${settled ? '' : ' is-racing'}${fresh ? ' is-fresh' : ''}${settled && s.place <= 3 ? ' podium-' + s.place : ''}">
   <td class="res-place">${place}</td><td class="res-pic">${pic}</td>
   <td class="res-name"><b>${r.flag ? r.flag + ' ' : ''}${esc(r.name)}</b><small>${sub}${tags}</small></td>
   ${laps.join('')}<td class="res-time">${time}</td><td class="res-gap">${gap}</td></tr>`;
  }

  function render(v: ResultsView) {
    const you = v.standings.rows.find((s) => s.kart === v.you);
    const place = you?.place ?? 0;
    const head = `<header class="res-head"><div class="res-big${place >= 1 && place <= 3 ? ' p' + place : ''}">${place ? ordinal(place).toUpperCase() : '—'}</div>
   <div class="res-titles"><h2 id="res-title" class="ktitle res-ktitle"><span class="kt-words">Race results</span></h2><p>${esc(v.track)} · ${esc(v.meta)}</p></div></header>`;
    const wait =
      v.waitLeft !== null && v.standings.racing > 0
        ? `<div class="res-wait"><span><span class="res-live"></span>${v.standings.racing} still racing · ${Math.ceil(v.waitLeft)}s</span>${kb('Skip', { size: 'sm', look: 'quiet', icon: 'skip', attrs: 'data-act="skip"' })}</div>`
        : '';
    const lapHeads = Array.from({ length: v.laps }, (_, n) => `<th class="res-lap">L${n + 1}</th>`).join('');
    const table = `<div class="res-scroll"><table class="res-table"><thead><tr><th class="res-place"></th><th class="res-pic"></th><th class="res-name">RACER</th>${lapHeads}<th class="res-time">TIME</th><th class="res-gap">GAP</th></tr></thead>
   <tbody>${v.standings.rows.map((_, i) => row(v, i)).join('')}</tbody></table></div>`;
    const record = v.record.length
      ? `<div class="res-record">${v.record.map((l) => `<p>${l}</p>`).join('')}</div>`
      : '';
    const stats = v.stats.length
      ? `<ul class="res-stats" style="--cols:${v.stats.length > 4 ? 3 : v.stats.length}">${v.stats.map((s) => `<li${s.good ? ' class="good"' : ''}><span>${esc(s.label)}</span><b>${esc(s.value)}</b></li>`).join('')}</ul>`
      : '';
    mainAct = v.buttons.find((b) => b.main)?.act ?? mainAct;
    const actions = `<div class="res-actions">${v.buttons
      .map((b) =>
        kb(b.label, {
          icon: b.icon,
          attrs: `data-act="${esc(b.act)}"`,
          ...(b.main ? { look: 'gold', size: 'lg' } : b.quiet ? { look: 'quiet' } : {}),
        }),
      )
      .join('')}</div>`;
    const cup = v.cup ? cupHtml(v.cup) : '';
    const html =
      `<div class="res-inner">${head + wait + table + (record || stats || cup ? `<div class="res-extra">${cup}${record}${stats}</div>` : '')}</div>` +
      actions;
    if (html === shown) return;
    // Keep focus on the button that had it across a redraw (a controller or keyboard player stays put).
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.act;
    panel.innerHTML = html;
    shown = html;
    if (focused) panel.querySelector<HTMLElement>(`[data-act="${focused}"]`)?.focus();
    for (const s of v.standings.rows) if (s.finished || s.projected) seenFinished.add(s.kart);
  }

  return {
    open(v: ResultsView) {
      seenFinished = new Set(v.standings.rows.filter((s) => s.finished || s.projected).map((s) => s.kart));
      opened = performance.now();
      shown = '';
      render(v);
      root.hidden = false;
      document.body.classList.add('in-results');
      requestAnimationFrame(() => root.classList.add('is-open'));
    },
    update(v: ResultsView) {
      if (!root.hidden) render(v);
    },
    close() {
      root.hidden = true;
      root.classList.remove('is-open');
      document.body.classList.remove('in-results');
      panel.innerHTML = '';
      shown = '';
    },
    get isOpen() {
      return !root.hidden;
    },
    /** The gold button (RACE AGAIN, NEXT RACE ...), for Enter and a controller's A. */
    confirm() {
      h.onAct(mainAct);
    },
  };
}
