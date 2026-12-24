//
//   HODL         a diamond held in two gold hands
//   Bull         a cup with bull's horns and a bull's head
//   Moon         a crescent moon with a rocket
//   Margin Call  a cracked cup on fire, a falling chart on the bowl
//   Pump         a rocket bursting out of rising green candles
//
// scripts/build-cup-art.py turns each gold picture into public/ui/cups/<cup>-cup.webp and makes the silver and bronze
// from it (-silver, -bronze), recolouring only the gold metal. A trophy not won yet is the gold picture as a dark
// silhouette (cupPanel.css .m-unlit). If a picture fails to load, the small plain cup of the race results stands in
// (results/resultsScreen.ts trophySvg), so nothing ever shows a broken image.
import { trophySvg } from '../results/resultsScreen.ts';
import type { CupId } from './cups.ts';

/** Each metal from its brightest highlight to its darkest edge: the ceremony's glow, ribbon and confetti. */
const METALS = {
  gold: ['#fff7c4', '#ffd23f', '#e0a019', '#7d4f06'],
  silver: ['#ffffff', '#e1e8ef', '#a9b6c4', '#56616d'],
  bronze: ['#ffe2c6', '#e39d5f', '#b26a31', '#5a2c0e'],
  unlit: ['#3e6d89', '#27536e', '#183d55', '#0c2738'],
} as const;
type Metal = keyof typeof METALS;

/** Each cup's colour (the same as its class pill on the track screen): light, main, dark. */
export const CUP_COLOURS: Record<CupId, readonly [string, string, string]> = {
  hodl: ['#b8ffe2', '#3fe0a0', '#138a5c'],
  bull: ['#c4f4ff', '#2fd0f5', '#0d7fa3'],
  moon: ['#ffe0bd', '#ff9f3d', '#b65a0b'],
  margin: ['#ffd0d8', '#ff6f85', '#b3213b'],
  pump: ['#fff3c0', '#ffdc62', '#b88a0c'],
};

/** The metal of a place: 1 gold, 2 silver, 3 bronze; any other place, or none yet, is unlit. */
export function metalName(place: number | null): Metal {
  if (place === 1) return 'gold';
  if (place === 2) return 'silver';
  if (place === 3) return 'bronze';
  return 'unlit';
}
export function metalOf(place: number | null): readonly string[] {
  return METALS[metalName(place)];
}

/** The picture for a cup in a metal; unlit uses the gold one, darkened in CSS. */
export function cupArtUrl(cup: CupId, metal: Metal): string {
  const tint = metal === 'silver' || metal === 'bronze' ? '-' + metal : '';
  return `${import.meta.env.BASE_URL}ui/cups/${cup}-cup${tint}.webp`;
}

/**
 * A cup's trophy in the metal of a place; `cls` sizes it. The shine is a sweep of light masked to the trophy's own
 * shape: the ceremony runs it, and it is hidden everywhere else.
 */
export function cupTrophyHtml(cup: CupId, place: number | null, cls = 'cup-art'): string {
  const metal = metalName(place),
    url = cupArtUrl(cup, metal);
  return `<span class="${cls} m-${metal}" data-place="${place ?? 0}" aria-hidden="true"><img src="${url}" alt="" draggable="false"><i class="cup-shine" style="--art:url('${url}')"></i></span>`;
}

/**
 * Swaps any trophy whose picture is missing for the plain cup. Called after drawing: catches a picture that has
 * already failed (from the cache) as well as one that fails later.
 */
export function fallBackMissingArt(root: HTMLElement): void {
  root.querySelectorAll<HTMLImageElement>('[data-place] > img').forEach((img) => {
    const art = img.parentElement as HTMLElement;
    const swap = () => {
      if (art.classList.contains('plain')) return;
      // A trophy not won yet keeps its .m-unlit class, which darkens the plain cup too.
      const place = Number(art.dataset.place);
      art.classList.add('plain');
      art.innerHTML = trophySvg(place >= 1 && place <= 3 ? place : 1);
    };
    if (img.complete && img.naturalWidth === 0) swap();
    else img.addEventListener('error', swap, { once: true });
  });
}
