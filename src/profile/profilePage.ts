// The profile page: Identity, Kart, Controls, Record, Badges. Buttons are the game's own (ui/kartButtons). Opens by itself when a
// wallet signs in without a username of its own (welcome mode: SAVE is the only way out), and from the profile chip afterwards.
// read from the chain is escaped before it reaches the page.
import { GLASS_MIN, GLASS_MAX, GLASS_STEP, GLASS_DEFAULT } from '../hud/dashSettings.ts';
import { localiseSpeeds } from '../hud/units.ts';
import { createOverlay } from '../ui/overlay.ts';
import { esc } from '../ui/html.ts';
import { checkName, checkPlate, NAME_MAX, OWNER_NAMES, PLATE_MAX } from './nameRules.ts';
import { bannerCss, BANNER_STYLES, TAG_PLATE_CSS, tagPlateHtml, markHtml } from './banners.ts';
import { mySets, myHolderSets, holdsSnorkel, onAwards, hasRewards, isAdmin } from '../progression/myAwards.ts';
import { PERK_LIST, HOLDER_SETS } from '../../shared/progression/perks.ts';
import {
  BANNERS,
  BOOST_COLOURS,
  HORNS,
  KART_IDS,
  RIM_COLOURS,
  SUIT_COLOURS,
  defaultName,
  flag,
  type AvatarRef,
  type Profile,
} from './schema.ts';
import { KART_IDS as STARTER_KART_IDS } from '../../shared/sim/kartStats.ts';
import { kb, ktitle, medal, type IconName } from '../ui/kartButtons.ts';
import { pictureUrl } from '../ui/pictureFallback.ts';
import {
  BADGES,
  BADGE_GROUPS,
  NO_TITLE,
  RULES,
  TITLES,
  titleLabel,
  unlockedTitles,
  type Badge,
  type BadgeCtx,
} from './record.ts';
import { COUNTRY_CODES, countryName } from './countries.ts';
import { RACE_CLASSES, type RaceClass } from '../../shared/sim/leverage.ts';
import { EMBLEMS, KART_PRESETS, MASCOTS, avatarSrc } from './avatars.ts';
import { NFT_COLLECTIONS } from './nftCollections.ts';
import { ownedNfts, forgetWallet, type Nft } from './sui.ts';
import { shortAddress } from '../net/wallet.ts';
import type { Session } from './session.ts';
import type { ProfilePlace } from './syncedStore.ts';
import { raceTimeText } from '../results/standings.ts';
import { fetchOwnedTrophies } from '../../shared/net/trophies.ts';
import { TROPHY_CABINET_CSS, renderTrophyCabinetHtml, type TrophyCabinetLoadState } from './trophyCabinet.ts';

export type ProfileHooks = {
  kartIcon(id: string): string | null;
  kartName(id: string): string;
  /** May this kart be driven yet (the Single Player unlocks)? Absent: every kart. */
  kartOpen?(id: string): boolean;
  trackTitle(simId: string): string;
  /** Every track a player can race (sim ids), in menu order. */
  tracks(): readonly string[];
  openControls(): void;
  controlsSummary(): string;
  playHorn(id: string): void;
  onLookChange(): void;
  /** Where the profile is kept right now (online, this browser, or on its way online). Absent: this browser. */
  profilePlace?(address: string): ProfilePlace;
  /** Name locking: a username, once saved, cannot be changed. Absent: never locked. */
  nameLocked?(): boolean;
  /**
   * Asks the server for a new username before it is saved: one wallet holds a name, so 'taken' is said while the
   * player is still at the box. 'unknown' (the server could not be asked) lets the save go ahead; the server rules on
   * the name when the profile reaches it. Absent: no server to ask.
   */
  claimName?(name: string): Promise<'ok' | 'taken' | 'locked' | 'bad' | 'unknown'>;
};
/** Under the username, on the welcome page and wherever the name is locked. */
export const NAME_LOCKED_NOTE = 'Usernames are kept in this browser for this wallet.';
/** The footer under the profile page: the wallet, and where its profile is kept. */
export function placeText(address: string, _place: ProfilePlace): string {
  const where = 'saved in this browser';
  return `${shortAddress(address)} · ${where}`;
}
export const HORN_LABELS: Record<string, string> = {
  'horn-beep': 'Beep beep',
  'horn-clown': 'Clown honk',
  'horn-air': 'Air horn',
  'horn-foghorn': 'Foghorn',
  'horn-bubble': 'Bubble pop',
  'horn-fanfare': 'Fanfare',
  ...Object.fromEntries(PERK_LIST.flatMap((s) => s.horns.map((h) => [h.id, h.label]))),
};
export const BANNER_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(BANNER_STYLES).map(([id, b]) => [id, b.label]),
);
const COLOUR_NAMES: Record<string, string> = {
  '': 'Kart’s own',
  '#f2f4f8': 'White',
  '#1b1d22': 'Black',
  '#e23b3b': 'Red',
  '#ff8a1f': 'Orange',
  '#ffd23f': 'Yellow',
  '#3ddc84': 'Green',
  '#24c6dc': 'Teal',
  '#3f7cff': 'Blue',
  '#a259ff': 'Purple',
  '#ff5fa2': 'Pink',
  '#ff7a1a': 'Orange',
  '#24e0ff': 'Cyan',
  '#b06bff': 'Violet',
  '#ff4fa0': 'Pink',
  '#ffffff': 'White',
  '#ff3b3b': 'Red',
  ...Object.fromEntries(
    PERK_LIST.flatMap((s) => [
      [s.rim.colour, s.rim.label],
      [s.boost.colour, s.boost.label],
      [s.suit.colour, s.suit.label],
    ]),
  ),
};
/** Everyone's choices for a slot, then the ones from initial-release badges this wallet earned. */
const withPerks = (base: readonly string[], pick: (s: (typeof PERK_LIST)[number]) => string | string[]) => [
  ...base,
  ...mySets()
    .flatMap(pick)
    .filter((v) => !base.includes(v)),
];
/** The nameplates: everyone's, the initial-release ones this wallet earned, then the holder ones it has. */
const myBanners = () => [...withPerks(BANNERS, (x) => x.banner.id), ...myHolderSets().map((x) => x.banner.id)];
const HEAD_LABEL: Record<string, string> = {
  pebble: 'Pebble (your picture)',
  ...Object.fromEntries(PERK_LIST.map((s) => [s.head.id, s.head.label])),
};
const FLAME_LABEL: Record<string, string> = {
  '': 'My boost colour',
  ...Object.fromEntries([...PERK_LIST, ...HOLDER_SETS].map((s) => [s.flame.id, s.flame.label])),
};
const MARK_LABEL: Record<string, string> = {
  '': 'None',
  ...Object.fromEntries(PERK_LIST.map((s) => [s.mark.id, s.mark.label])),
};
const PLATE_LABEL: Record<string, string> = {
  '': 'Carbon',
  ...Object.fromEntries([...PERK_LIST, ...HOLDER_SETS].map((s) => [s.plate.id, s.plate.label])),
};

/** Nameplate CSS (chip, profile header, results). Exported so other screens can show one. */
export const BANNER_CSS = `.nameplate{display:inline-flex;align-items:center;gap:8px;padding:4px 12px 4px 4px;border-radius:999px;border:2px solid #ffffff40;color:#fff;font-weight:800;max-width:100%;min-width:0}
.nameplate img{width:30px;height:30px;border-radius:50%;object-fit:cover;background:#0006;flex:0 0 auto}
.nameplate .np-text{display:flex;flex-direction:column;line-height:1.1;min-width:0}
.nameplate .np-name{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nameplate .np-sub{font-size:10px;font-weight:700;opacity:.85;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nameplate .np-sub .flag{font-size:13px;vertical-align:-1px}
.nameplate .np-plate{margin-left:4px}
${TAG_PLATE_CSS}
${bannerCss()}`;

/** A country's flag as a picture (the flag font in kartButtons.css draws it on devices with no flag emoji). '' for none. */
export function flagHtml(code: string): string {
  const f = flag(code);
  return f
    ? `<span class="flag" role="img" aria-label="${esc(countryName(code))}" title="${esc(countryName(code))}">${f}</span>`
    : '';
}
export function nameplateHtml(p: Profile, src: string, opts: { plate?: boolean } = {}): string {
  // No title ('') leaves the line to the flag and SuiNS name, or leaves it out.
  const sub = [
    flagHtml(p.identity.country),
    esc(titleLabel(p.identity.title)),
    p.identity.showSuins && p.identity.suins ? esc(p.identity.suins) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return `<span class="nameplate banner-${esc(p.look.banner)}"><img src="${esc(src)}" alt="" referrerpolicy="no-referrer"><span class="np-text"><span class="np-name">${markHtml(p.look.mark)}${esc(p.identity.name)}</span>${sub ? `<span class="np-sub">${sub}</span>` : ''}</span>${opts.plate !== false && p.look.plate ? tagPlateHtml(esc(p.look.plate), p.look.plateStyle) : ''}</span>`;
}

const CSS =
  BANNER_CSS +
  `
#profile-page .tabs{display:flex;justify-content:space-around;gap:6px;margin:10px 0 14px}
#profile-page .rec-classes{display:flex;gap:6px;justify-content:center;margin:12px 0 8px}#profile-page .rec-classes .pick{min-width:64px;font-weight:900}
#profile-page .head{display:flex;justify-content:center;margin:4px 0 8px}
#profile-page label.f{display:block;font:italic 800 12px/1.2 "SuiKart Display",system-ui,sans-serif;color:#8fd8f7;margin:14px 0 6px;letter-spacing:.06em;text-transform:uppercase}
#profile-page input[type=text],#profile-page select{width:100%;box-sizing:border-box;padding:9px 12px;border-radius:12px;border:1.5px solid #63d8ffa0;background:linear-gradient(180deg,#041a2b,#082c44);color:#fff;font-size:15px;box-shadow:inset 0 2px 5px #0008}
/* Dark lists when a dropdown opens (they were white text on white in Chrome and Brave on Windows). */
#profile-page select{font-family:"Twemoji Country Flags",system-ui,Arial,sans-serif;color-scheme:dark}
#profile-page select option{background:#06202f;color:#fff}
#profile-page select option:checked{background:#1f6f95;color:#fff}
#profile-page input[type=text]:focus,#profile-page select:focus{outline:2px solid #ffdc62;outline-offset:1px}
#profile-page .hint{font-size:12px;color:#9fc6da;margin-top:4px}
#profile-page .banner-pick{position:relative}#profile-page .banner-pick select{padding-left:44px}
#profile-page .banner-dot{position:absolute;left:10px;top:50%;width:24px;height:24px;margin-top:-12px;border-radius:50%;border:2px solid #ffffffb0;box-shadow:0 0 0 1px #0008,0 0 8px var(--pl,#5fe6ff);pointer-events:none}
#profile-page .err{font-size:12px;color:#ffb3a1;margin-top:3px;min-height:1.2em}
#profile-page .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:8px;margin:8px 0}
#profile-page .pick{padding:3px;border-radius:12px;border:2px solid transparent;background:#0f3650;min-height:0;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px;color:#bfe9ff;margin:0;width:auto}
#profile-page .pick img{width:56px;height:56px;border-radius:10px;object-fit:cover;background:#0006}
#profile-page .pick.on{border-color:#ffdc62;background:#1f4f6a}
#profile-page .swatches{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}
#profile-page .sw{width:34px;height:34px;min-height:0;min-width:0;border-radius:50%;border:3px solid #ffffff30;padding:0;margin:0}
#profile-page .sw.on{border-color:#ffdc62;box-shadow:0 0 0 2px #0b2a3e inset}
#profile-page .sw.none{background:repeating-linear-gradient(45deg,#2a4a5e 0 5px,#0f3650 5px 10px)}
#profile-page table{width:100%;border-collapse:collapse;font-size:13px}
#profile-page th,#profile-page td{padding:6px 4px;text-align:left;border-bottom:1px solid #63d8ff30}
#profile-page th{color:#9fc6da;font-weight:600;font-size:11px;text-transform:uppercase}
#profile-page .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:6px 0 12px}
#profile-page .stat{background:#0f3650;border-radius:12px;padding:8px;text-align:center}
#profile-page .stat b{display:block;font:italic 900 24px/1.1 "SuiKart Display",system-ui,sans-serif;color:#fff}#profile-page .stat span{font-size:11px;color:#9fc6da}
#profile-page .two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#profile-page .inline{display:flex;gap:10px;align-items:center;flex-wrap:wrap}#profile-page .seg{display:flex;flex-wrap:wrap;gap:10px;margin:6px 0}
#profile-page input[type=range]{flex:1 1 10em;min-width:0;min-height:36px;margin:0;padding:0;accent-color:#46e0c9;touch-action:manipulation}
#profile-page .inline input[type=text]{flex:1 1 8em}
#profile-page .horn-pick{display:flex;align-items:center;gap:10px}#profile-page .horn-pick select{flex:1 1 auto;min-width:0}#profile-page .horn-pick .kb{flex:0 0 auto}
#profile-page .controls-go{display:flex;justify-content:center;margin:14px 0 8px}
#profile-page .actions{align-items:center;justify-content:center;gap:14px;margin-top:16px}
#profile-page .actions .kb{flex:0 1 auto}
#profile-page .foot{margin:10px 0 0;text-align:center;font-size:12px;color:#8fb6ca}
#profile-page .foot::before{content:'';display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:7px;vertical-align:1px;background:#7fa9bf}
#profile-page .foot[data-place="online"]::before{background:#3ddc84;box-shadow:0 0 6px #3ddc84aa}
#profile-page .foot[data-place="sending"]::before{background:#ffd23f}
#profile-page .bsum{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 10px}
#profile-page .bsum .count{flex:1 1 200px;min-width:0;font-size:13px;color:#9fc6da}
#profile-page .bsum .count b{font:italic 900 18px/1.1 "SuiKart Display",system-ui,sans-serif;color:#fff}
#profile-page .bar{height:5px;border-radius:3px;background:#163f58;overflow:hidden;margin-top:6px}#profile-page .bar i{display:block;height:100%;background:#ffdc62}
#profile-page .bfilter{display:flex;flex-wrap:wrap;align-items:center;gap:9px 10px;margin:4px 2px 4px}
#profile-page .bfilter .grow{flex:1 1 auto}
#profile-page .bgroup{display:flex;justify-content:space-between;align-items:baseline;margin:16px 0 2px;padding-bottom:4px;border-bottom:1.5px solid #63d8ff66;
 font:italic 900 13px/1.2 "SuiKart Display",system-ui,sans-serif;letter-spacing:.06em;color:#ffdc62;text-transform:uppercase}
#profile-page .bgroup span{font:600 11px system-ui,sans-serif;font-style:normal;color:#9fc6da;letter-spacing:.03em}
#profile-page .blist{list-style:none;margin:0;padding:0}
#profile-page .brow{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:10px;align-items:center;padding:6px 2px;border-bottom:1px solid #63d8ff1f;line-height:1.3}
#profile-page .brow b{font-size:13.5px;color:#fff;font-weight:700}
#profile-page .brow .st{font-size:11.5px;color:#9fc6da;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums}
#profile-page .brow .how{grid-column:1;font-size:11.5px;color:#9fc6da;min-width:0}
#profile-page .brow .how i{font-style:normal;color:#bfe9ff}
#profile-page .brow .act{grid-column:2;grid-row:1/span 2;display:flex;align-items:center;gap:10px;justify-content:flex-end}
#profile-page .brow.on .st{color:#ffdc62;font-weight:700}
#profile-page .brow.off b{color:#bcd3e0;font-weight:600}
#profile-page .brow .mini{display:inline-block;width:46px;height:4px;border-radius:2px;background:#163f58;overflow:hidden;margin-right:6px;vertical-align:middle}
#profile-page .brow .mini i{display:block;height:100%;background:#63d8ff}
#profile-page .bnone{font-size:13px;color:#9fc6da;padding:14px 2px}
@media (max-width:520px){#profile-page .stats{grid-template-columns:repeat(2,1fr)}#profile-page .two{grid-template-columns:1fr}#profile-page .tabs{gap:2px}#profile-page .tabs .kmedal{flex:1 1 0;min-width:0;font-size:8px!important;letter-spacing:-.02em!important;white-space:normal;text-align:center;line-height:1.1}#profile-page .tabs .kmedal .m{width:42px;height:42px}
 #profile-page .actions{gap:12px}#profile-page .brow .mini{display:none}}`;

type Tab = 'identity' | 'look' | 'controls' | 'dash' | 'record' | 'trophies' | 'badges';
type Draft = {
  name: string;
  title: string;
  country: string;
  avatar: AvatarRef;
  showSuins: boolean;
  banner: string;
  /** The tag on the nameplate (was the number plate, on Kart look; owner, 2026-11-22). Saved in look.plate. */
  tag: string;
};
const TABS: readonly [Tab, string, IconName][] = [
  ['identity', 'Identity', 'identity'],
  ['look', 'Kart', 'kart'],
  ['controls', 'Controls', 'controls'],
  ['dash', 'Dashboard', 'dash'],
  ['record', 'Record', 'record'],
  ['trophies', 'Trophies', 'badges'],
  ['badges', 'Badges', 'badges'],
];

export function createProfilePage(session: Session, h: ProfileHooks) {
  const o = createOverlay('profile-page', 640, CSS + TROPHY_CABINET_CSS);
  // A badge earned while the page is open (the release card refreshed it) shows its rewards at once.
  onAwards(() => {
    if (o.open) render();
  });
  let tab: Tab = 'identity',
    welcome = false,
    draft: Draft | null = null,
    avatarOpen = false;
  /** Record tab: whose best laps and wins are shown (Leverage class, or Pump). */
  let recClass: RaceClass = '20x';
  /** Badges tab: the group shown ('all' = every group) and whether only earned badges are listed. */
  let earnedOnly = false,
    shownTab: Tab | null = null;
  let trophyState: TrophyCabinetLoadState = { status: 'loading' },
    trophyAddr = '',
    trophyReq = 0;
  function loadTrophies(addr: string, force = false) {
    if (!force && trophyAddr === addr && trophyState.status === 'ready') return;
    trophyAddr = addr;
    const reqId = ++trophyReq;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      trophyState = {
        status: 'offline',
        message: 'You appear to be offline. Connect to the internet to verify your Sui mainnet trophies.',
      };
      if (o.open && tab === 'trophies') render();
      return;
    }
    trophyState = { status: 'loading' };
    if (o.open && tab === 'trophies') render();
    void fetchOwnedTrophies(addr)
      .then((items) => {
        if (reqId !== trophyReq) return;
        trophyState = { status: 'ready', items };
        if (o.open && tab === 'trophies') render();
      })
      .catch(() => {
        if (reqId !== trophyReq) return;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        trophyState = offline
          ? {
              status: 'offline',
              message: 'You appear to be offline. Connect to the internet to verify your Sui mainnet trophies.',
            }
          : {
              status: 'unavailable',
              message: 'Could not reach Sui mainnet to verify your trophies. Try again in a moment.',
            };
        if (o.open && tab === 'trophies') render();
      });
  }
  let nfts: Nft[] | null | 'loading' | 'failed' = null,
    msg = '',
    msgOk = false,
    /** SAVE is asking the server for a username: a second press waits for the first. */
    saving = false;
  const p = () => session.profile;
  /** The name box is read-only: the release is on and this username was already saved (not the welcome page). */
  const locked = () => !welcome && !!h.nameLocked?.();
  const checkDraftName = (pr: Profile, name: string) =>
    !welcome && pr.meta.onboarded && name === pr.identity.name && OWNER_NAMES.includes(name.toLowerCase())
      ? { ok: true as const, value: pr.identity.name }
      : checkName(name, { owner: isAdmin() });
  const src = (pr: Profile, ref = pr.identity.avatar, name = pr.identity.name) =>
    avatarSrc(ref, pr.address, name, h.kartIcon);

  function startDraft(pr: Profile) {
    const i = pr.identity;
    // The welcome page starts with an empty box rather than the made-up Racer name (a SuiNS name stays filled in).
    draft = {
      name: welcome && i.name === defaultName(pr.address) ? '' : i.name,
      title: i.title,
      country: i.country,
      avatar: { ...i.avatar } as AvatarRef,
      showSuins: i.showSuins,
      tag: pr.look.plate,
      banner: pr.look.banner,
    };
  }
  function render() {
    const pr = p();
    if (!pr) {
      o.show(
        `${ktitle('Profile', 'profile-page-title')}<p class="sub">Sign in with a wallet to keep a profile.</p><div class="actions">${kb('Close', { id: 'pp-close', look: 'gold' })}</div>`,
      );
      o.on('#pp-close', close);
      return;
    }
    if (!draft) startDraft(pr);
    const d = draft!;
    const tagNow = checkPlate(d.tag);
    const preview: Profile = {
      ...pr,
      identity: {
        ...pr.identity,
        name: !locked() && checkDraftName(pr, d.name).ok ? d.name.trim() : pr.identity.name,
        title: d.title,
        country: d.country,
        avatar: d.avatar,
        showSuins: d.showSuins,
      },
      look: { ...pr.look, plate: tagNow.ok ? tagNow.value : pr.look.plate, banner: d.banner },
    };
    // Scroll position survives a redraw (picking a title halfway down the badges must not jump to the top); a new
    // tab starts at the top.
    const at = shownTab === tab ? o.card.scrollTop : 0;
    shownTab = tab;
    const i = pr.identity,
      dirty =
        (!locked() && d.name.trim() !== i.name) ||
        d.title !== i.title ||
        d.country !== i.country ||
        d.showSuins !== i.showSuins ||
        JSON.stringify(d.avatar) !== JSON.stringify(i.avatar) ||
        (tagNow.ok ? tagNow.value : d.tag) !== pr.look.plate ||
        d.banner !== pr.look.banner;
    const note = msg || (dirty && !welcome && tab === 'identity' ? 'Unsaved changes: press SAVE to keep them.' : '');
    o.show(`${ktitle(welcome ? 'Pick your username' : 'Profile', 'profile-page-title')}
   ${welcome ? `<p class="sub">Choose the name other racers will see, then press SAVE to start racing. Pick a picture too if you like.${h.nameLocked?.() ? '<br>' + esc(NAME_LOCKED_NOTE) : ''}</p>` : ''}
   <div class="head">${nameplateHtml(preview, src(preview))}</div>
   ${welcome ? '' : `<div class="tabs" role="tablist">${TABS.map(([id, l, icon]) => medal(l, icon, tab === id, `role="tab" data-tab="${id}" aria-selected="${tab === id}"`)).join('')}</div>`}
   <div id="pp-body">${body(pr, d)}</div>
   <p class="msg ${msgOk && msg ? 'ok' : ''}" role="status">${esc(note)}</p>
   ${
     tab === 'badges' && !welcome
       ? ''
       : `<div class="actions">${
           welcome
             ? kb('Save', { id: 'pp-save', look: 'gold', icon: 'check', size: 'lg' })
             : kb('Sign out', { id: 'pp-signout', look: 'quiet', icon: 'exit' }) +
               (tab === 'identity' ? kb('Save', { id: 'pp-save', look: 'gold', icon: 'check' }) : '') +
               kb('Done', { id: 'pp-close', look: tab === 'identity' ? undefined : 'gold' })
         }</div>`
   }
   <p class="foot" data-place="${esc(h.profilePlace?.(pr.address) ?? 'device')}">${esc(placeText(pr.address, h.profilePlace?.(pr.address) ?? 'device'))}</p>`);
    o.card.scrollTop = at;
    wire(pr, d);
  }

  function body(pr: Profile, d: Draft): string {
    switch (tab) {
      case 'identity': {
        const nameCheck = checkDraftName(pr, d.name),
          nameFixed = locked();
        const unlocked = [
          ...unlockedTitles(pr.record),
          ...mySets().map((x) => ({ id: x.title.id, label: x.title.label, badge: null })),
        ];
        const banners = myBanners();
        const pick = (ref: AvatarRef, label: string, img: string) => {
          const on = JSON.stringify(ref) === JSON.stringify(d.avatar);
          return `<button class="pick${on ? ' on' : ''}" data-avatar='${esc(JSON.stringify(ref))}' aria-pressed="${on}" title="${esc(label)}"><img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer"><span>${esc(label.slice(0, 14))}</span></button>`;
        };
        const presets = [...MASCOTS, ...KART_PRESETS, ...EMBLEMS].filter(
          (x) => !x.id.startsWith('kart-') || h.kartIcon(x.id.slice(5)),
        );
        const nftHtml =
          nfts === 'loading'
            ? '<p class="hint">Looking in your wallet…</p>'
            : nfts === 'failed'
              ? '<p class="err">Could not reach the Sui network. Try again in a moment.</p>'
              : Array.isArray(nfts)
                ? nfts.length
                  ? `<div class="grid">${nfts.map((n) => pick({ kind: 'nft', objectId: n.objectId, type: n.type, image: n.image, name: n.name }, n.name, pictureUrl(n.image))).join('')}</div>`
                  : `<p class="hint">No NFTs from ${esc(new Intl.ListFormat('en', { type: 'disjunction' }).format(NFT_COLLECTIONS.map((c) => c.name)) || 'the approved collections')} in this wallet.</p>`
                : '';
        const suinsName = pr.identity.suins.replace(/\.sui$/, '');
        return `<label class="f" for="pp-name">Username</label><input id="pp-name" type="text" maxlength="${NAME_MAX + 8}" value="${esc(nameFixed ? pr.identity.name : d.name)}" placeholder="Your username" autocomplete="off" spellcheck="false"${nameFixed ? ' readonly aria-readonly="true" style="opacity:.75"' : ''}>
    ${nameFixed ? `<div class="hint">${esc(NAME_LOCKED_NOTE)}</div>` : `<div class="err" id="pp-name-err">${nameCheck.ok || !d.name.trim() ? '' : esc(nameCheck.reason)}</div>`}
    <div class="two"><div><label class="f" for="pp-tag">Tag</label><input id="pp-tag" type="text" maxlength="${PLATE_MAX}" value="${esc(d.tag)}" autocomplete="off" spellcheck="false" style="text-transform:uppercase;text-align:center;font:italic 900 18px/1.1 'SuiKart Display',system-ui,sans-serif;letter-spacing:.14em">
     <div class="hint">Up to ${PLATE_MAX} letters or numbers. On your nameplate and the back of your helmet.</div></div>
     <div><label class="f" for="pp-banner">Nameplate colour</label><div class="banner-pick"><span class="banner-dot banner-${esc(d.banner)}" aria-hidden="true"></span><select id="pp-banner">${banners.map((b) => `<option value="${b}" ${b === d.banner ? 'selected' : ''}>${esc(BANNER_LABELS[b])}</option>`).join('')}</select></div>
     <div class="hint">Your Tag plate takes its edge colour from it.</div></div></div>
    <div class="err" id="pp-tag-err"></div>
    ${
      pr.identity.suins
        ? `<div class="inline"><label class="inline" style="flex:1 1 auto"><input type="checkbox" id="pp-suins" ${d.showSuins ? 'checked' : ''}> <span>Show my SuiNS name <b>${esc(pr.identity.suins)}</b></span></label>
     ${!nameFixed && d.name !== suinsName && checkName(suinsName, { owner: isAdmin() }).ok ? kb('Use ' + suinsName, { id: 'pp-use-suins', size: 'sm' }) : ''}</div>`
        : ''
    }
    <label class="f">Picture</label>
    <div class="inline"><img src="${esc(src(pr, d.avatar, d.name))}" alt="" referrerpolicy="no-referrer" style="width:56px;height:56px;border-radius:12px;object-fit:cover">${kb(avatarOpen ? 'Hide pictures' : 'Change picture', { id: 'pp-avatar', icon: 'camera' })}</div>
    ${
      avatarOpen
        ? `<div class="grid">${pick({ kind: 'generated' }, 'Initial', src(pr, { kind: 'generated' }, d.name))}${presets.map((x) => pick({ kind: 'preset', id: x.id }, x.label, src(pr, { kind: 'preset', id: x.id }))).join('')}</div>
     <label class="f">From your wallet</label>
     ${
       NFT_COLLECTIONS.length
         ? `${nfts === null ? kb('Show my NFTs', { id: 'pp-nfts', icon: 'picture' }) : kb('Refresh', { id: 'pp-nfts-refresh', icon: 'refresh', size: 'sm' })}${nftHtml}
      <p class="hint">${esc(new Intl.ListFormat('en', { type: 'conjunction' }).format(NFT_COLLECTIONS.map((c) => c.name)))} can be your picture.</p>`
         : '<p class="hint">No approved collections yet.</p>'
     }`
        : ''
    }
    <div class="two"><div><label class="f" for="pp-title">Title</label><select id="pp-title"><option value="${NO_TITLE}" ${d.title === NO_TITLE ? 'selected' : ''}>No title</option>${unlocked.map((t) => `<option value="${t.id}" ${t.id === d.title ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
     <div class="hint">${unlocked.length} of ${TITLES.length + PERK_LIST.length} unlocked. Every badge unlocks one.</div></div>
     <div><label class="f" for="pp-country">Flag</label><select id="pp-country"><option value="">No flag</option>${COUNTRY_CODES.map(
       (c) => [c, countryName(c)] as const,
     )
       .sort((a, b) => a[1].localeCompare(b[1]))
       .map(([c, n]) => `<option value="${c}" ${c === d.country ? 'selected' : ''}>${flag(c)} ${esc(n)}</option>`)
       .join('')}</select>
     <div class="hint">Other racers see your title and flag next to your name. Pick No flag to keep your country to yourself.</div></div></div>`;
      }
      case 'look': {
        const l = pr.look;
        const sw = (list: readonly string[], cur: string, key: string) =>
          `<div class="swatches">${list.map((c) => `<button class="sw${c === cur ? ' on' : ''}${c ? '' : ' none'}" data-${key}="${c}" ${c ? `style="background:${c}"` : ''} aria-pressed="${c === cur}" title="${esc(COLOUR_NAMES[c] ?? c)}"></button>`).join('')}</div>`;
        return `<label class="f" for="pp-kart">Kart on the kart screen</label><select id="pp-kart"><option value="">The last one I raced</option>${KART_IDS.filter(
          (k) => k === l.kart || (h.kartOpen?.(k) ?? true),
        )
          .map((k) => `<option value="${k}" ${k === l.kart ? 'selected' : ''}>${esc(h.kartName(k))}</option>`)
          .join('')}</select>
    <label class="f">Wheel rims</label>${sw(
      withPerks(RIM_COLOURS, (x) => x.rim.colour),
      l.rim,
      'rim',
    )}
    <label class="f">Boost fire and drift sparks</label>${sw(
      withPerks(BOOST_COLOURS, (x) => x.boost.colour),
      l.boost,
      'boost',
    )}
    <label class="f">Driver's suit</label>${sw(
      withPerks(SUIT_COLOURS, (x) => x.suit.colour),
      l.suit,
      'suit',
    )}
    <div class="hint">Your driver wears it in every kart. The first swatch is each kart's own colour. Your picture is on the driver's head.</div>
    <div class="hint">The fire shoots out of your exhausts on a double-tap boost. The first swatch is classic orange fire.</div>
    <label class="f" for="pp-horn">Horn</label><div class="horn-pick"><select id="pp-horn">${withPerks(HORNS, (x) =>
      x.horns.map((h) => h.id),
    )
      .map((x) => `<option value="${x}" ${x === l.horn ? 'selected' : ''}>${esc(HORN_LABELS[x])}</option>`)
      .join('')}</select>
     ${kb('Play', { size: 'sm', icon: 'play', attrs: `data-play="${esc(l.horn)}" aria-label="Play ${esc(HORN_LABELS[l.horn] ?? 'horn')}"` })}</div>
    <div class="hint">Your horn button plays it, and it sounds when you win.</div>
    ${rewardLook(l)}`;
      }
      case 'controls':
        return `<p class="sub" style="text-align:left">${h.controlsSummary()}</p>
    <div class="controls-go">${kb('Controller & keys', { id: 'pp-controls', icon: 'controls', size: 'lg' })}</div>
    <p class="hint" style="text-align:center">Your keyboard and every controller you map are saved with this profile, one layout per controller model.</p>`;
      case 'dash': {
        const s = pr.dash;
        const opt = (label: string, on: boolean, attrs: string) =>
          kb(label, {
            size: 'sm',
            look: on ? 'gold' : undefined,
            icon: on ? 'check' : undefined,
            attrs: `${attrs} aria-pressed="${on}"`,
          });
        return `<label class="f">Speed</label><div class="seg">${opt('KM/H', s.units === 'kmh', 'data-dash-units="kmh"')}${opt('MPH', s.units === 'mph', 'data-dash-units="mph"')}</div>
    <div class="hint">Used on the dashboard, the results and the badge goals.</div>
    <label class="f">Size</label><div class="seg">${opt('Small', s.size === 's', 'data-dash-size="s"')}${opt('Medium', s.size === 'm', 'data-dash-size="m"')}${opt('Large', s.size === 'l', 'data-dash-size="l"')}</div>
    <label class="f" for="pp-glass">Glass</label><div class="inline"><span class="hint" style="margin:0">Clear</span><input id="pp-glass" type="range" min="${GLASS_MIN}" max="${GLASS_MAX}" step="${GLASS_STEP}" value="${s.glass}" aria-label="How solid the dashboard glass is"><span class="hint" style="margin:0">Solid</span></div>
    <label class="f">Show</label><div class="seg">${opt('Time gaps', s.gaps, 'data-dash-toggle="gaps"')}${opt('Lap progress line', s.line, 'data-dash-toggle="line"')}${opt('Minimap', s.map, 'data-dash-toggle="map"')}</div>
    <div class="hint">Time gaps are to the karts ahead of you and behind you. The line shows where every kart is on the lap, and the minimap shows where they are on the track.</div>
    <label class="f">Glow</label><div class="seg">${opt('Standard', !s.glow, 'data-dash-glow="0"')}${opt('My boost colour', s.glow, 'data-dash-glow="1"')}</div>
    <div class="hint">${pr.look.boost ? 'Matches the boost colour picked on the Kart tab.' : 'Pick a boost colour on the Kart tab first: the classic fire has no colour of its own.'}</div>
    <p class="hint">On a computer the dashboard wraps under your kart and the minimap sits in the top right corner. On phones and tablets the dashboard runs along the top, clear of your thumbs, with the minimap under its right end.</p>`;
      }
      case 'record': {
        const r = pr.record;
        const tracks = h.tracks();
        const rows = tracks
          .map((id) => {
            const t = r.tracks[id],
              b = t?.best[recClass];
            return `<tr><td>${esc(h.trackTitle(id))}</td><td>${t?.races ?? 0}</td><td>${t?.wins ?? 0}</td><td>${t?.classWins[recClass] ?? 0}</td>${RULES.map((k) => `<td>${b?.[k] ? raceTimeText(b[k]!) : '–'}</td>`).join('')}</tr>`;
          })
          .join('');
        // Pump is only listed once something has been recorded in it.
        const shown = RACE_CLASSES.filter(
          (c) => c !== 'pump' || tracks.some((id) => r.tracks[id]?.classWins.pump || r.tracks[id]?.best.pump),
        );
        const classes = `<div class="rec-classes" role="radiogroup" aria-label="Leverage">${shown.map((c) => `<button class="pick${c === recClass ? ' on' : ''}" data-recclass="${c}" role="radio" aria-checked="${c === recClass}">${c === 'pump' ? 'PUMP' : c}</button>`).join('')}</div>`;
        return `<div class="stats"><div class="stat"><b>${r.races}</b><span>Races</span></div><div class="stat"><b>${r.wins}</b><span>Wins</span></div><div class="stat"><b>${r.podiums}</b><span>Podiums</span></div><div class="stat"><b>${r.online}</b><span>Online</span></div></div>
    ${classes}<div style="overflow-x:auto"><table><thead><tr><th>Track</th><th>Races</th><th>Wins</th><th>Wins ${recClass === 'pump' ? 'Pump' : recClass}</th><th>Best lap ${recClass === 'pump' ? 'Pump' : recClass} · Items</th><th>No items</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint">Finished races only. Saved with your profile.</p>`;
      }
      case 'trophies': {
        if (trophyAddr !== pr.address) loadTrophies(pr.address);
        return renderTrophyCabinetHtml({
          mode: pr.trophies?.mode ?? 'new',
          state: trophyState,
        });
      }
      case 'badges': {
        const r = pr.record,
          ctx: BadgeCtx = { tracks: h.tracks(), karts: STARTER_KART_IDS };
        // The Snorkel Explorer badges are listed for holders, and for anyone who has earned one already.
        const shown = BADGES.filter(
          (b) =>
            b.group !== 'snorkel' ||
            holdsSnorkel() ||
            r.badges[b.id] ||
            BADGES.some((x) => x.group === 'snorkel' && r.badges[x.id]),
        );
        const have = shown.filter((b) => r.badges[b.id]).length;
        const cur = d.title;
        // One badge: its name and where it stands on the first line, how to earn it and its title on the second.
        const row = (b: Badge) => {
          const at = r.badges[b.id],
            pg = b.progress?.(r, ctx),
            mine = !!at && cur === b.titleId;
          const status = at
            ? '✓ ' + new Date(at).toLocaleDateString()
            : pg && pg[1] > 1
              ? `<span class="mini" aria-hidden="true"><i style="width:${Math.round(100 * Math.min(1, pg[0] / pg[1]))}%"></i></span>${Math.min(pg[0], pg[1]).toLocaleString()} / ${pg[1].toLocaleString()}`
              : '';
          return `<li class="brow ${at ? 'on' : 'off'}"><b>${esc(b.label)}</b>
     <span class="act"><span class="st">${status}</span>${at ? (mine ? kb('Picked', { size: 'sm', look: 'gold', icon: 'check', attrs: 'disabled' }) : kb('Use title', { size: 'sm', attrs: `data-title="${b.titleId}"` })) : ''}</span>
     <span class="how">${esc(localiseSpeeds(b.how, pr.dash.units))} · title: <i>${esc(b.title)}</i></span></li>`;
        };
        const groups = BADGE_GROUPS.map((g) => {
          const all = shown.filter((b) => b.group === g.id),
            list = earnedOnly ? all.filter((b) => r.badges[b.id]) : all;
          return list.length
            ? `<div class="bgroup">${esc(g.label)}<span>${all.filter((b) => r.badges[b.id]).length} of ${all.length}</span></div><ul class="blist">${list.map(row).join('')}</ul>`
            : '';
        }).join('');
        return `<div class="bsum"><div class="count"><b>${have} of ${shown.length}</b> badges<div class="bar"><i style="width:${Math.round((100 * have) / shown.length)}%"></i></div></div>
     <span class="hint" style="margin:0">Title: <b style="color:#fff">${esc(titleLabel(cur) || 'none')}</b></span></div>
    <div class="bfilter" role="group" aria-label="Badges">${kb('All', { size: 'sm', look: earnedOnly ? undefined : 'gold', attrs: `data-earned="0" aria-pressed="${!earnedOnly}"` })}${kb('Earned only', { size: 'sm', look: earnedOnly ? 'gold' : undefined, attrs: `data-earned="1" aria-pressed="${earnedOnly}"` })}${kb('No title', { size: 'sm', look: cur === NO_TITLE ? 'gold' : undefined, attrs: `data-title="${NO_TITLE}"${cur === NO_TITLE ? ' disabled' : ''}` })}
     <span class="grow"></span>${kb('Back', { size: 'sm', look: 'quiet', icon: 'back', id: 'pp-back' })}</div>
    ${groups || '<p class="bnone">Nothing earned yet. Go racing.</p>'}`;
      }
    }
  }

  function rewardLook(l: Profile['look']): string {
    const sets = mySets(),
      held = myHolderSets();
    const list = (xs: readonly string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(xs);
    const opts = (id: string, cur: string, values: string[], labels: Record<string, string>) =>
      `<select id="${id}">${values.map((v) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(labels[v] ?? v)}</option>`).join('')}</select>`;
    // One list each for the fire and the Tag plate, badge looks and holder looks together.
    const flame = `<div><label class="f" for="pp-flame">Double-tap fire</label>${opts('pp-flame', l.flame, ['', ...sets.map((x) => x.flame.id), ...held.map((x) => x.flame.id)], FLAME_LABEL)}</div>`;
    const plate = `<div><label class="f" for="pp-platestyle">Tag plate</label>${opts('pp-platestyle', l.plateStyle, ['', ...sets.map((x) => x.plate.id), ...held.map((x) => x.plate.id)], PLATE_LABEL)}</div>`;
    const holderNote = held.length
      ? `<div class="hint">For holding a ${esc(held.map((x) => x.name).join(' or '))}: the ${esc(list(held.map((x) => x.flame.label)))} fire, the ${esc(list(held.map((x) => x.plate.label)))} and the ${esc(list(held.map((x) => x.banner.label)))} nameplate (pick it on the Identity tab). Yours for as long as you hold one.</div>`
      : '';
    const holder = held.length ? `<label class="f">${esc(list(held.map((x) => x.name)))} holder</label>` : '';
    if (!sets.length)
      return (
        (held.length ? `${holder}<div class="two">${flame}${plate}</div>${holderNote}` : '') +
        (hasRewards()
          ? '<label class="f">Rewards</label><div class="hint">Earn Genesis Racer or Testnet Survivor to unlock a driver head, fire, Tag plate, mark and more. See Leaderboard › You.</div>'
          : '')
      );
    return `${holder}${holderNote}<label class="f">Rewards</label>
   <div class="two"><div><label class="f" for="pp-head">Driver's head</label>${opts('pp-head', l.head, ['pebble', ...sets.map((x) => x.head.id)], HEAD_LABEL)}</div>${flame}</div>
   <div class="two"><div><label class="f" for="pp-mark">Mark beside your name</label>${opts('pp-mark', l.mark, ['', ...sets.map((x) => x.mark.id)], MARK_LABEL)}</div>${plate}</div>
   <div class="hint">From ${esc(list(sets.map((x) => x.name)))}. Other racers see your head and mark online. The rims, boost colour, suit, nameplate and horns from your set are in the lists above.</div>`;
  }
  function wire(pr: Profile, d: Draft) {
    o.on('[data-tab]', (el) => {
      tab = el.dataset.tab as Tab;
      msg = '';
      render();
    });
    o.on('#pp-close', close);
    o.on('#pp-signout', () => {
      session.signOut();
      close();
    });
    o.on('#pp-save', () => saveIdentity());
    const name = o.card.querySelector<HTMLInputElement>('#pp-name');
    if (name && !locked())
      name.oninput = () => {
        d.name = name.value;
        const c = checkDraftName(pr, d.name);
        const e = o.card.querySelector('#pp-name-err');
        if (e) e.textContent = c.ok || !d.name.trim() ? '' : c.reason;
      };
    const sel = (id: string, fn: (v: string) => void) => {
      const s = o.card.querySelector<HTMLSelectElement>(id);
      if (s)
        s.onchange = () => {
          fn(s.value);
          render();
        };
    };
    sel('#pp-title', (v) => (d.title = v));
    sel('#pp-country', (v) => (d.country = v));
    sel('#pp-banner', (v) => {
      if (myBanners().includes(v)) d.banner = v;
    });
    const sn = o.card.querySelector<HTMLInputElement>('#pp-suins');
    if (sn)
      sn.onchange = () => {
        d.showSuins = sn.checked;
        render();
      };
    o.on('#pp-use-suins', () => {
      d.name = pr.identity.suins.replace(/\.sui$/, '');
      render();
    });
    o.on('#pp-avatar', () => {
      avatarOpen = !avatarOpen;
      render();
    });
    o.on('[data-avatar]', (el) => {
      try {
        d.avatar = JSON.parse(el.dataset.avatar!) as AvatarRef;
        msg = '';
        msgOk = false;
      } catch {
        /* ignore */
      }
      render();
    });
    const loadNfts = () => {
      nfts = 'loading';
      render();
      void ownedNfts(pr.address, NFT_COLLECTIONS).then((l) => {
        nfts = l ?? 'failed';
        render();
      });
    };
    o.on('#pp-nfts', loadNfts);
    o.on('#pp-nfts-refresh', () => {
      forgetWallet(pr.address);
      loadNfts();
    });
    // Kart tab: saved as soon as it changes.
    const look = (fn: (p: Profile) => void) => {
      void session.update(fn).then(() => {
        h.onLookChange();
        render();
      });
    };
    sel('#pp-kart', (v) =>
      look((x) => {
        x.look.kart = v;
      }),
    );
    o.on('[data-rim]', (el) =>
      look((x) => {
        x.look.rim = el.dataset.rim!;
      }),
    );
    o.on('[data-boost]', (el) =>
      look((x) => {
        x.look.boost = el.dataset.boost!;
      }),
    );
    o.on('[data-suit]', (el) =>
      look((x) => {
        x.look.suit = el.dataset.suit!;
      }),
    );
    sel('#pp-horn', (v) => {
      if (!withPerks(HORNS, (x) => x.horns.map((h) => h.id)).includes(v)) return;
      h.playHorn(v);
      look((x) => {
        x.look.horn = v;
      });
    });
    // The Reward slots: only values from a set this wallet earned.
    const perk = (id: string, slot: 'head' | 'flame' | 'mark' | 'plateStyle', ok: (v: string) => boolean) =>
      sel(id, (v) => {
        if (ok(v))
          look((x) => {
            x.look[slot] = v;
          });
      });
    perk('#pp-head', 'head', (v) => v === 'pebble' || mySets().some((x) => x.head.id === v));
    perk(
      '#pp-flame',
      'flame',
      (v) => v === '' || mySets().some((x) => x.flame.id === v) || myHolderSets().some((x) => x.flame.id === v),
    );
    perk('#pp-mark', 'mark', (v) => v === '' || mySets().some((x) => x.mark.id === v));
    perk(
      '#pp-platestyle',
      'plateStyle',
      (v) => v === '' || mySets().some((x) => x.plate.id === v) || myHolderSets().some((x) => x.plate.id === v),
    );
    o.on('[data-play]', (el) => h.playHorn(el.dataset.play!));
    o.on('[data-recclass]', (el) => {
      recClass = el.dataset.recclass as RaceClass;
      render();
    });
    // The tag: letters, numbers or both ("808" is fine). Only the always-blocked words are refused. Saved with SAVE.
    const tagIn = o.card.querySelector<HTMLInputElement>('#pp-tag');
    if (tagIn) {
      tagIn.oninput = () => {
        d.tag = tagIn.value;
        const c = checkPlate(d.tag);
        const e = o.card.querySelector('#pp-tag-err');
        if (e) e.textContent = c.ok ? '' : c.reason;
      };
    }
    o.on('#pp-controls', () => h.openControls());
    // Dashboard: saved as soon as it changes (the game follows the session).
    const dashSet = (fn: (x: Profile['dash']) => void) => {
      void session.update((x) => {
        fn(x.dash);
      });
    };
    o.on('[data-dash-units]', (el) =>
      dashSet((x) => {
        x.units = el.dataset.dashUnits === 'mph' ? 'mph' : 'kmh';
      }),
    );
    o.on('[data-dash-size]', (el) =>
      dashSet((x) => {
        const v = el.dataset.dashSize;
        x.size = v === 's' || v === 'l' ? v : 'm';
      }),
    );
    o.on('[data-dash-toggle]', (el) =>
      dashSet((x) => {
        const t = el.dataset.dashToggle;
        if (t === 'gaps') x.gaps = !x.gaps;
        else if (t === 'map') x.map = !x.map;
        else x.line = !x.line;
      }),
    );
    o.on('[data-dash-glow]', (el) =>
      dashSet((x) => {
        x.glow = el.dataset.dashGlow === '1';
      }),
    );
    const glassIn = o.card.querySelector<HTMLInputElement>('#pp-glass');
    if (glassIn)
      glassIn.onchange = () =>
        dashSet((x) => {
          x.glass = Math.min(GLASS_MAX, Math.max(GLASS_MIN, Number(glassIn.value) || GLASS_DEFAULT));
        });
    o.on('[data-earned]', (el) => {
      earnedOnly = el.dataset.earned === '1';
      render();
    });
    // Badges: a title picked here goes into the Identity form, and BACK goes there to save it.
    o.on('[data-title]', (el) => {
      const v = el.dataset.title ?? NO_TITLE;
      if (v !== NO_TITLE && !unlockedTitles(pr.record).some((t) => t.id === v)) return;
      d.title = v;
      msg = '';
      render();
    });
    o.on('[data-trophy-mode]', (el) => {
      const mode = el.dataset.trophyMode === 'off' ? 'off' : 'new';
      void session.update((x) => {
        x.trophies = { mode };
      });
    });
    o.on('#pp-trophies-refresh', () => {
      loadTrophies(pr.address, true);
    });
    o.on('#pp-back', () => {
      tab = 'identity';
      msg = '';
      render();
    });
  }
  async function saveIdentity() {
    const pr = p();
    if (!pr || !draft) return;
    const d = draft,
      fixed = locked(),
      n = fixed ? { ok: true as const, value: pr.identity.name } : checkDraftName(pr, d.name),
      tag = checkPlate(d.tag);
    if (!n.ok) {
      msg = 'Username: ' + n.reason;
      msgOk = false;
      render();
      return;
    }
    if (!fixed && n.value === defaultName(pr.address)) {
      msg = 'Pick a username of your own: ' + n.value + ' is the one the game made up.';
      msgOk = false;
      render();
      return;
    }
    if (!tag.ok) {
      msg = 'Tag: ' + tag.reason;
      msgOk = false;
      render();
      return;
    }
    // A new username has to be free: the server keeps one wallet per name.
    if (!fixed && n.value !== pr.identity.name && h.claimName) {
      if (saving) return;
      saving = true;
      const claim = await h.claimName(n.value).finally(() => (saving = false));
      // The page was closed, or the wallet changed, while the server was asked.
      if (p() !== pr || draft !== d) return;
      if (claim === 'taken' || claim === 'locked' || claim === 'bad') {
        msg =
          claim === 'taken'
            ? 'Username: another racer has that one. Pick a different name.'
            : claim === 'locked'
              ? NAME_LOCKED_NOTE
              : 'Username: please pick a different name.';
        msgOk = false;
        render();
        return;
      }
    }
    await session.update((x) => {
      x.identity = {
        ...x.identity,
        name: n.value,
        title: d.title,
        country: d.country,
        avatar: d.avatar,
        showSuins: d.showSuins,
      };
      x.look.plate = tag.value;
      x.look.banner = d.banner;
      x.meta.onboarded = true;
    });
    if (p() !== pr || draft !== d) return;
    if (JSON.stringify(pr.identity.avatar) !== JSON.stringify(d.avatar)) {
      msg = 'Picture changed before it could be saved. Please select it again.';
      msgOk = false;
      render();
      return;
    }
    draft = null;
    if (welcome) {
      close();
      return;
    }
    msg = 'Saved.';
    msgOk = true;
    render();
  }
  function open(opts: { welcome?: boolean; tab?: Tab } = {}) {
    welcome = !!opts.welcome;
    tab = opts.tab ?? 'identity';
    draft = null;
    avatarOpen = welcome;
    msg = '';
    nfts = null;
    earnedOnly = false;
    shownTab = null;
    o.setOpen(true);
    render();
  }
  function close() {
    o.setOpen(false);
    draft = null;
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (o.open && e.key === 'Escape' && !document.querySelector('#controls-panel:not([hidden])')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!welcome) close();
      }
    },
    true,
  );
  session.onChange(() => {
    const nextAddr = session.profile?.address ?? '';
    if (nextAddr !== trophyAddr) {
      trophyAddr = '';
      trophyState = { status: 'loading' };
      trophyReq++;
    }
    if (o.open && !session.profile) close();
    else if (o.open) render();
  });
  /** The footer only (a full redraw would interrupt typing in the name box). */
  function showPlace() {
    const pr = p(),
      el = o.card.querySelector<HTMLElement>('.foot');
    if (!o.open || !pr || !el) return;
    const place = h.profilePlace?.(pr.address) ?? 'device';
    el.dataset.place = place;
    el.textContent = placeText(pr.address, place);
  }
  return {
    open,
    close,
    showPlace,
    refreshTrophies() {
      const pr = p();
      if (pr) loadTrophies(pr.address, true);
    },
    get isOpen() {
      return o.open;
    },
    render: () => {
      if (o.open) render();
    },
  };
}
