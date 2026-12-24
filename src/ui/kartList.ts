// class, Small Cap | Mid Cap | Large Cap, each headed by its badge, and under the 3D preview the picked kart's name,
// class, character and stats. Phones have room for one class at a time, so there the badges are tabs.
//
// Locked karts are not listed: each joins its class once it is earned, and the box beside the title counts them
//
// This module only draws. Which karts are open, which is picked and what a pick does are the game's to say
// (main.ts passes them in); the styles are in menuTheme.css.
import { KART_STAT_LABELS, type KartSpec } from '../karts.ts';
import { weightOf, WEIGHT_LABELS, type WeightClass } from '../../shared/sim/kartStats.ts';
import { ICONS } from './kartButtons.ts';

/** What each weight class means in a race, for the kart details. */
const WEIGHT_BLURB: Record<WeightClass, string> = {
  small: 'gets shoved around, shakes off hits fast',
  mid: 'holds its ground',
  large: 'shoves everyone aside, slow to shake off hits',
};
/** The weight classes in the order the kart screen lists them, lightest first. */
const WEIGHT_ORDER: readonly WeightClass[] = ['small', 'mid', 'large'];
const WEIGHT_ICONS: Record<WeightClass, string> = {
  small: ICONS.weightSmall,
  mid: ICONS.weightMid,
  large: ICONS.weightLarge,
};
/** A weight class's badge: its rising bars and its name ("Mid Cap"; just "Mid" on a phone's class tab). */
function weightBadge(weight: WeightClass): string {
  const name = WEIGHT_LABELS[weight].replace(' Cap', '<span class="cap"> Cap</span>');
  return WEIGHT_ICONS[weight] + '<span class="t">' + name + '</span>';
}

export type KartListView = {
  /** Every kart, in roster order. */
  karts: readonly KartSpec[];
  /** The kart picked now. */
  picked: KartSpec;
  /** May this kart be driven by whoever is playing (a starter, or an unlock they have earned)? */
  isOpen(id: string): boolean;
  /** The kart's picture for its card (a data address), once it has been drawn. */
  icon(id: string): string | undefined;
  /** A card was pressed. */
  onPick(id: string): void;
};

/**
 * `options`: where the class tabs and columns go. `details`: the picked kart's write-up. `screen`: the kart screen
 * itself, which is told when a class has more than three karts (the details then move under the 3D preview).
 */
export function createKartList(options: HTMLElement, details: HTMLElement, screen: HTMLElement) {
  /** The class a phone lists (it has room for one at a time). Until a class is tapped, the picked kart's class. */
  let classShown: WeightClass | null = null;

  /** One kart's button: its picture and its name. */
  function card(spec: KartSpec, v: KartListView): HTMLButtonElement {
    const mine = spec.id === v.picked.id;
    const button = document.createElement('button');
    button.className = 'kart-choice' + (mine ? ' selected' : '');
    button.dataset.kartId = spec.id;
    button.setAttribute('aria-pressed', String(mine));
    const icon = document.createElement('span');
    icon.className = 'kart-icon';
    icon.setAttribute('aria-hidden', 'true');
    const thumbnail = v.icon(spec.id);
    if (thumbnail) {
      icon.style.backgroundImage = 'url("' + thumbnail + '")';
      icon.classList.add('kart-icon-loaded');
    }
    const title = document.createElement('span');
    title.className = 'kart-label';
    // The whole name's length sizes one-line names to fit their card (menuTheme.css, class columns).
    title.style.setProperty('--len', String(spec.name.length));
    // One span per word: each word carries its own lettering fill, and the words stack on wide cards.
    for (const word of spec.name.split(' ')) {
      const w = document.createElement('span');
      w.className = 'kart-word' + (word.length > 10 ? ' kart-word-long' : '');
      w.style.setProperty('--n', String(word.length));
      w.textContent = word;
      title.append(w, ' ');
    }
    button.append(icon, title);
    button.onclick = () => v.onPick(spec.id);
    return button;
  }

  function renderDetails(v: KartListView) {
    const spec = v.picked,
      weight = weightOf(spec.id);
    // A locked kart stays a secret. The game moves off one as soon as it can (main.ts, preselectKart); until it
    if (!v.isOpen(spec.id)) {
      details.innerHTML = '<strong class="kart-detail-name" aria-label="Locked kart">🔒</strong>';
      return;
    }
    const statLines = KART_STAT_LABELS.map(
      ([key, label]) =>
        '<div class="stat-line"><span>' +
        label +
        '</span><meter min="0" max="10" value="' +
        spec.stats[key] +
        '"></meter><b>' +
        spec.stats[key] +
        '</b></div>',
    ).join('');
    details.innerHTML =
      '<strong class="kart-detail-name">' +
      spec.name +
      '</strong>' +
      '<div class="kart-weight-line weight-' +
      weight +
      '"><span class="kart-weight-badge">' +
      weightBadge(weight) +
      '</span><span class="kart-weight-blurb">' +
      WEIGHT_BLURB[weight] +
      '</span></div>' +
      (spec.subtitle ? '<div class="kart-detail-subtitle">' + spec.subtitle + '</div>' : '') +
      '<p>' +
      spec.personality +
      '</p><div class="kart-stats">' +
      statLines +
      '</div>';
  }

  function render(v: KartListView) {
    options.innerHTML = '';
    const open = v.karts.filter((spec) => v.isOpen(spec.id));
    const inClass = (weight: WeightClass) => open.filter((spec) => weightOf(spec.id) === weight);
    // Every column gets as many rows as the fullest class, so a card is the same height in every column.
    const rows = Math.max(1, ...WEIGHT_ORDER.map((weight) => inClass(weight).length));
    options.style.setProperty('--kart-rows', String(rows));
    options.style.setProperty('--kart-tab-rows', String(Math.ceil(rows / 3)));
    // More than three karts in a class: on computers the details move under the 3D preview, so the list gets its height.
    screen.classList.toggle('kart-list-tall', rows > 3);
    const shown = classShown ?? weightOf(v.picked.id);
    for (const weight of WEIGHT_ORDER) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'kart-class-tab weight-' + weight;
      tab.setAttribute('aria-pressed', String(weight === shown));
      tab.innerHTML = weightBadge(weight);
      tab.onclick = () => {
        classShown = weight;
        render(v);
      };
      options.appendChild(tab);
    }
    for (const weight of WEIGHT_ORDER) {
      const column = document.createElement('div');
      column.className = 'kart-class weight-' + weight + (weight === shown ? ' shown' : '');
      column.setAttribute('role', 'group');
      column.setAttribute('aria-label', WEIGHT_LABELS[weight] + ' karts');
      column.append(...inClass(weight).map((spec) => card(spec, v)));
      options.appendChild(column);
    }
    renderDetails(v);
  }
  return { render };
}
