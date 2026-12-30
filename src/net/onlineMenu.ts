// Online screens: wallet sign-in, then CREATE A GAME or JOIN A GAME, the waiting room and the results.
// The race itself runs in main.ts (it owns the 3D world); this module owns the menus and the
// NetClient up to the moment a race starts, and again when the results arrive.
//
//   -> CREATE A GAME (any track, items on or off; you are the host) or JOIN A GAME (the open games, each
//      showing who is in its queue) -> waiting room (the track preloads here; the race needs 2 people)
//   -> server 'start' -> main.ts races -> results -> RACE AGAIN (back to create or join) or MENU.
import { RACE_CLASSES, LEVERAGES, type RaceClass } from '../../shared/sim/leverage.ts';
const levName = (l: RaceClass) => (l === 'pump' ? 'PUMP' : l);
const levBlurb = (l: RaceClass) =>
  l === 'pump' ? 'Lap 1 at 5x, lap 2 at 20x, lap 3 at 50x.' : (LEVERAGES.find((x) => x.id === l)?.tagline ?? '');
import {
  unpackKart,
  type LobbyPlayer,
  type LobbySummary,
  type ResultMsg,
  type StartMsg,
} from '../../shared/net/protocol.ts';
import { raceTimeText } from '../results/standings.ts';
import { NetClient } from './netClient.ts';
import type { BadgeMsg } from '../../shared/net/protocol.ts';
import { suiscanObjectUrl, suiscanTxUrl, trophyInfo } from '../../shared/net/trophies.ts';
import { watchSuiWallets, testWallet, shortAddress, type WalletChoice } from './wallet.ts';
import { gatedChooser, leftOutNote, shortAccount } from '../progression/eligible.ts';
import { esc } from '../ui/html.ts';
import { kb, ktitle, kswitch, ICONS } from '../ui/kartButtons.ts';
import { onlineLabel } from '../../shared/progression/presence.ts';
import { VISIT_SIGNIN_FAILS } from '../../shared/progression/visits.ts';
import { visitEvent } from '../progression/visits.ts';

export type OnlineHooks = {
  /** Race server URL (wss://...), or null when online races are not open. */
  serverUrl: string | null;
  /** Offer a throwaway test wallet (development and automated tests only). */
  allowTestWallet: boolean;
  /** The wallet already connected on the landing page, if any (skips this menu's own wallet list). */
  sessionWallet?(): WalletChoice | null;
  /**
   * The player's place in a race (1st = 1, out of `field` karts): keep it in the profile. Returns extra lines for the
   * results card (HTML). Called once per race: from the server's result, or from the player's own place over the
   * line when they leave before the others are in.
   */
  onResult?(place: number, field: number, s: StartMsg): string;
  /** The player's own display name (from the profile), shown to the other players. Null: the short address. */
  playerName?(): string | null;
  /** Wallets in the game right now, this one included (the Players online counter). Null: not known. */
  playersOnline?(): number | null;
  /** The title id, flag (country code) and picture reference the player shows next to their name; '' for none. */
  /** Reg Ledger, the race commentator: on or off for this player (the speaker panel has his volume). */
  commentator?: { available(): boolean; on(): boolean; set(on: boolean): void };
  playerCard?(): {
    title: string;
    flag: string;
    pic?: string;
    head?: string;
    mark?: string;
    tag?: string;
    races?: number;
    streak?: number;
    horn?: string;
    pad?: boolean;
    dev?: 'computer' | 'phone' | 'tablet';
  };
  /** The small mark beside a name (initial-release badges; HTML, already safe). */
  markHtml?(id: string): string;
  /** A player's picture for the queue (their own from the profile, others' as the server passed them on). */
  pictureSrc?(p: LobbyPlayer, mine: boolean): string | null;
  /** A title id's words ('' when unknown) and a country code's flag, for the other players' cards. */
  titleLabel?(id: string): string;
  flagHtml?(code: string): string;
  kartId(): string;
  kartName(id: string): string;
  trackTitle(simTrackId: string): string;
  /** Every track a game can be created on (all of them: nothing is locked online), in menu order. */
  tracks(): { id: string; title: string; blurb: string }[];
  /** Items on or off in a game this player creates, until they change it. */
  itemsDefault(): boolean;
  /** Build a track ahead of the race (called from the waiting room). */
  preloadTrack(simTrackId: string, onProgress: (fraction: number) => void): Promise<void>;
  /** The server started a race: main.ts takes over (track, karts, camera, HUD). */
  startRace(client: NetClient, start: StartMsg): Promise<void>;
  /** Back to the normal menu. */
  onClose(): void;
  /** The player left the results screen (race again or the menu). */
  leftResults?(): void;
  /** Reg in the lobby (the lobby show): the queue as it changes; null when the player leaves the lobby. */
  lobbyBooth?(client: NetClient | null, players: LobbyPlayer[] | null): void;
  /** Whether the player wants on-chain trophy prompts (default true). False suppresses prompts and sponsorship calls. */
  onChainTrophiesEnabled?(): boolean;
  /** Called after a trophy is confirmed on mainnet so the Profile cabinet can refresh. */
  onTrophyCollected?(info: { trackId: string; position: number; digest: string; objectId?: string }): void;
};

const ordinal = (n: number) =>
  n +
  (n % 10 === 1 && n % 100 !== 11
    ? 'st'
    : n % 10 === 2 && n % 100 !== 12
      ? 'nd'
      : n % 10 === 3 && n % 100 !== 13
        ? 'rd'
        : 'th');
/** Why a create or join was refused, in words. */
const JOIN_ERRORS: Record<string, string> = {
  lobby_full: 'That game just filled up.',
  race_started: 'That race already started.',
  lobby_unavailable: 'That game is no longer open.',
  seat_timeout: 'The race room did not confirm your seat. Please try again.',
  room_closed: 'That game is no longer open.',
  too_many_games: 'The server has as many games open as it allows. Join one instead.',
  bad_track: 'The server does not have that track.',
  aborted: 'That game was closed.',
  auth_bad_token: 'Your sign-in ran out. Press MENU, then MULTIPLAYER to sign in again.',
  unsupported: 'This server does not let players create games.',
};

/** What a failed Multiplayer sign-in tells the player, by the reason the visit log records (VISIT_SIGNIN_FAILS). */
const SIGNIN_MESSAGES: Record<string, string> = {
  cancelled: 'Sign-in cancelled.',
  sign_failed: 'Your wallet could not sign the message. Try again.',
  dropped:
    'The link to the race server dropped while your wallet was open. Tap CONNECT to try again, and keep this screen open while you approve.',
  unreachable: 'Could not reach the race server. Check your connection and try again.',
  auth_expired: 'The sign-in request ran out of time before your wallet answered. Tap CONNECT to try again.',
  auth_bad_signature: 'The race server could not match that signature to your wallet. Try again.',
  auth_bad_address: 'The race server did not recognise that wallet address. Try again.',
  auth_wrong_account:
    'Your wallet signed with a different account from the one it shared. Switch to this account in the wallet and try again.',
  auth_rate_limited: 'Too many sign-in tries just now. Wait a minute, then try again.',
  banned: 'This wallet is not allowed online.',
};
/** A sign-in that failed for a known reason, already logged; its message is the one to show. */
class SignInError extends Error {}
const signinFailed = (why: string) => visitEvent('signin', { detail: why });

const CSS = `#online{position:fixed;inset:0;z-index:45;display:grid;place-items:center;padding:16px;color:#d8ecf7;
 background:radial-gradient(120% 90% at 50% 35%,#04263acc,#010a12ee)}
#online[hidden]{display:none}
#online .card{position:relative;width:min(94vw,540px);max-height:92vh;overflow:auto;padding:20px 22px 22px;border-radius:26px;scrollbar-width:thin;
 background:radial-gradient(120% 60% at 50% 0%,#1d6f9a66,transparent 60%),linear-gradient(180deg,#0d3550f5,#071d30f7);
 border:1.5px solid #8fe6ffaa;box-shadow:0 0 0 4px #0a2a4499,0 0 0 5.5px #63d8ff33,0 18px 50px #000c,inset 0 1px 0 #ffffff40}
#online .sub{margin:0 0 14px;text-align:center;font-size:13px;color:#9fc6da;line-height:1.5}
#online .sub b{color:#fff}
#online .lbl{display:flex;align-items:center;gap:10px;margin:16px 2px 8px;font:italic 900 12px/1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#ffdc62}
#online .lbl::after{content:"";flex:1 1 auto;height:1.5px;background:linear-gradient(90deg,#63d8ff88,#63d8ff00)}
#online .row{display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0 0 9px;border-radius:16px;
 background:linear-gradient(180deg,#ffffff12,#ffffff00 50%),#0d3450d9;border:1px solid #63d8ff40;box-shadow:inset 0 1px 0 #ffffff1f,0 3px 10px #0005}
#online .row .grow{flex:1 1 auto;min-width:0}
#online .row b{display:block;color:#fff;font:italic 900 15px/1.2 "SuiKart Display",system-ui,sans-serif;letter-spacing:.03em}
#online .row small{display:block;color:#9fc6da;font-size:12px;margin-top:3px;line-height:1.35}
#online .row img{width:34px;height:34px;border-radius:10px}
#online .row .kb{flex:0 0 auto}
#online button{margin:0}
#online .actions{display:flex;flex-wrap:wrap;justify-content:center;gap:12px;margin-top:16px}
#online .actions .kb{flex:0 1 auto;min-width:150px}
#online .msg{min-height:1.4em;margin:8px 0 0;text-align:center;font-size:13px;color:#ffb3a1}
#online .big{margin:8px 0;text-align:center;font:italic 900 40px/1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.02em;
 background:linear-gradient(180deg,#fff7c8,#ffd23f 50%,#f59a00);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 3px 0 #5a3000)}
#online .pill{display:inline-block;padding:3px 9px;border-radius:999px;font:italic 900 10.5px/1.2 "SuiKart Display",system-ui,sans-serif;letter-spacing:.08em;background:#0a2a44;border:1px solid #63d8ff66;color:#bfe9ff;margin-right:5px;vertical-align:1px}
#online .pill.on{background:#123f2a;border-color:#5cf0a0aa;color:#b8ffd6}
#online .livebar .pill{margin-right:0}
#online .nw{white-space:nowrap}
#online .pill.live i{display:inline-block;width:7px;height:7px;margin-right:6px;border-radius:50%;background:#5cf0a0;box-shadow:0 0 6px #5cf0a0;vertical-align:1px;animation:online-live 2s ease-in-out infinite}
#online .livebar{margin:-6px 0 12px;text-align:center}
@keyframes online-live{50%{opacity:.4}}
@media (prefers-reduced-motion:reduce){#online .pill.live i{animation:none}}
#online .pill.lev{background:linear-gradient(180deg,#ffe574,#f59a00);border-color:#fff3b0;color:#081a57}
#online .bar{height:8px;border-radius:999px;background:#041426;border:1px solid #3f93b8;overflow:hidden;margin-top:8px;box-shadow:inset 0 2px 3px #000a}
#online .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#0b86c0,#2fe0ef);box-shadow:0 0 8px #46e0ff;transition:width .2s}
#online ol{margin:6px 0 0;padding-left:22px;line-height:1.7}
#online li.you{color:#ffdc62;font-weight:700}
#online li.racing{color:#7fa3b8;font-style:italic}
/* CREATE / JOIN: two big cards with an icon medal */
#online .choice{display:flex!important;align-items:center;gap:16px;width:100%;text-align:left;padding:16px 18px;margin:0 0 12px;border-radius:20px;cursor:pointer;color:#d8ecf7;
 background:radial-gradient(90% 120% at 0% 0%,#2a8fc044,transparent 60%),linear-gradient(180deg,#134466,#0a2a44);border:1.5px solid #63d8ff80;
 box-shadow:0 0 0 2px #071a30,0 6px 16px #0007,inset 0 1px 0 #ffffff33;transition:transform .15s,border-color .15s,filter .15s}
#online .choice:hover,#online .choice:focus-visible{border-color:#ffdc62;transform:translateY(-2px);filter:brightness(1.08);outline:none}
#online .choice .m{flex:0 0 auto;width:54px;height:54px;border-radius:50%;display:grid;place-items:center;position:relative;
 background:radial-gradient(circle at 35% 25%,#fff7c8 0,#ffc61a 50%,#f59a00 100%);box-shadow:0 0 0 2px #fff0a6,0 0 0 4px #b56a00,0 0 12px 3px #ffc93f66,0 4px 8px #0009,inset 0 -6px 10px #c66a00}
#online .choice .m svg{width:28px;height:28px;fill:#081a57}
#online .choice .tx{flex:1 1 auto;min-width:0}
#online .choice b{display:block;font:italic 900 20px/1.1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.05em;
 background:linear-gradient(180deg,#fff 0%,#f4f8ff 40%,#aebfd6 56%,#fff 100%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 2px 0 #010b33)}
#online .choice span.d{display:block;font-size:13px;color:#bfe9ff;margin-top:4px;line-height:1.4}
#online .choice span.d b{display:inline;font:700 13px system-ui,sans-serif;background:none;color:#ffdc62;filter:none}
/* Track picks: a card each, gold when picked */
#online .tracks{display:grid;grid-template-columns:1fr 1fr;gap:9px}
#online .row.pick{cursor:pointer;width:100%;text-align:left;color:inherit;margin:0;align-items:flex-start;transition:transform .15s,border-color .15s}
#online .row.pick:hover{transform:translateY(-1px);border-color:#9fe8ff}
#online .row.vote{align-items:center;min-height:44px;padding-top:9px;padding-bottom:9px}
/* The session's results share the screen with the vote: the order and the points in two columns, the tracks in three. */
#online ol.two{columns:2;column-gap:22px;line-height:1.6}
#online ol.two li{break-inside:avoid}
#online .tracks.votes{grid-template-columns:repeat(3,1fr);gap:8px}
#online .tracks.votes .row b{font-size:14px}
#online .row.vote.mine{border-color:#ffdc62}
#online .row.vote.lit{border-color:#5cf0a0;box-shadow:0 0 0 2px #5cf0a066,0 0 18px #5cf0a055;transform:translateY(-1px)}
#online .row.vote[disabled]{cursor:default}
#online .row.pick.on{border-color:#ffdc62;background:radial-gradient(100% 120% at 0% 0%,#ffd23f33,transparent 60%),linear-gradient(180deg,#ffffff14,#fff0 50%),#17425c;box-shadow:0 0 0 1px #ffdc6299,0 0 14px #ffc93f44,inset 0 1px 0 #ffffff33}
#online .row.pick.on b{color:#ffdc62}
#online .row.pick .tick{flex:0 0 auto;width:22px;height:22px;margin-top:1px;border-radius:50%;border:2px solid #63d8ff80;display:grid;place-items:center;background:#041426}
#online .row.pick .tick svg{width:14px;height:14px;fill:#081a57}
#online .row.pick.on .tick{background:radial-gradient(circle at 35% 25%,#fff7c8,#ffc61a 55%,#f59a00);border-color:#fff0a6;box-shadow:0 0 8px #ffc93f99}
#online .opts .row{flex-wrap:wrap}
#online .seg{display:flex;flex-wrap:wrap;gap:7px;justify-content:flex-end}
#online .seg .kb{min-width:56px}
#online .queue{list-style:none;margin:8px 0 0;padding:0}
#online .queue li{display:flex;align-items:center;gap:9px;padding:8px 11px;margin:0 0 6px;border-radius:12px;background:#0d3450d9;border:1px solid #63d8ff33;font-size:14px;color:#fff;line-height:1.3}
#online .queue li .qpic{width:30px;height:30px;flex:0 0 30px;border-radius:9px;object-fit:cover;background:#0a2335}
#online .queue li.empty{background:none;border:1px dashed #63d8ff55;color:#7fa9bf}
#online .queue li .grow{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#online .queue li small{color:#9fc6da;font-size:12px}
#online .who{font-size:12px;color:#bfe9ff;margin-top:5px;line-height:1.4}
@media (max-width:420px){#online ol.two{columns:1}}
/* Phones held sideways (2026-11-26, from 852×393 review shots): tighter cards, and the session's results beside the
   vote instead of above it, so the vote, its countdown and the buttons are on screen without scrolling. */
@media (orientation:landscape) and (max-height:500px){
 #online{padding:6px}
 #online .card{width:min(96vw,900px);max-height:97vh;padding:8px 16px 10px;border-radius:18px}
 #online .card .ktitle{font-size:22px!important;margin:0 0 4px!important}
 #online .card .ktitle .kt-flag{width:24px;height:15px}
 #online .sub{margin:0 0 6px;font-size:12px;line-height:1.35}
 #online .lbl{margin:8px 2px 5px}
 #online .big{margin:2px 0;font-size:28px}
 #online .choice{padding:8px 12px;margin:0 0 7px;gap:12px;border-radius:16px}
 #online .choice .m{width:40px;height:40px}
 #online .choice .m svg{width:21px;height:21px}
 #online .choice b{font-size:16px}
 #online .choice span.d{font-size:12px;margin-top:2px;line-height:1.3}
 #online .actions{margin-top:8px;gap:10px}
 #online .split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:0 20px;align-items:start}
 #online .split .res-b:empty{display:none}
 #online .split:has(.res-b:empty){grid-template-columns:1fr}
 #online .split ol.two{columns:1;line-height:1.45;font-size:13px}
 #online .split .res-b .lbl:first-child{margin-top:2px}
 #online .row.vote{min-height:38px;padding-top:6px;padding-bottom:6px}
 #online .tracks.votes{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
 #online .tracks.votes .row b{font-size:12px;line-height:1.15}
 #online .tracks.votes .row small{font-size:11px}
 /* The waiting room: the queue in two columns, slimmer rows, so Start and Leave stay in view. */
 #online .queue{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 8px;margin-top:4px}
 #online .queue li small.addr,#online .queue li small.kart{display:none}
 #online .row:not(.vote) .grow small{display:none}
 #online .queue li{padding:4px 9px;margin:0 0 5px;font-size:13px;border-radius:10px}
 #online .queue li .qpic{width:24px;height:24px;flex-basis:24px;border-radius:7px}
 #online .queue li.empty{grid-column:1/-1}
 #online .row{padding:6px 12px;margin:0 0 6px;border-radius:12px}
 #online .bar{margin-top:4px}
 #online .msg:empty{display:none}
}
@media (max-width:520px){#online .tracks{grid-template-columns:1fr}#online .tracks.votes{grid-template-columns:1fr 1fr}#online .actions .kb{min-width:0;flex:1 1 40%}#online .big{font-size:32px}}`;

export function createOnlineMenu(h: OnlineHooks) {
  const root = document.createElement('div');
  root.id = 'online';
  root.hidden = true;
  root.innerHTML = '<div class="card" role="dialog" aria-modal="true" aria-labelledby="online-title"></div>';
  document.body.appendChild(root);
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const card = root.querySelector('.card') as HTMLElement;

  let wallets: WalletChoice[] = [];
  let stopWatch: (() => void) | null = null;
  let client: NetClient | null = null;
  let token: string | undefined;
  let address: string | null = null;
  let screen: 'wallet' | 'signing' | 'home' | 'create' | 'games' | 'waiting' | 'racing' | 'results' = 'wallet';
  let timer: number | null = null;
  let preload: { track: string; f: number; done: boolean; told: boolean } | null = null;
  let racing = false;
  // Trophy claim for the current race (server-signed, podium only). Cleared between races, wallet changes, and disconnects.
  let badgeClaim: BadgeMsg | null = null;
  let badgeState: 'idle' | 'busy' | 'done' | 'error' = 'idle';
  let badgeNote = '';
  let badgeLink: string | null = null;
  const clearBadgeState = () => {
    badgeClaim = null;
    badgeState = 'idle';
    badgeNote = '';
    badgeLink = null;
  };
  /** Counts sign-in attempts; Cancel bumps it, so an attempt still waiting knows it was abandoned. */
  let signAttempt = 0;
  // The game being set up on the create screen.
  let newTrack = '',
    newItems = true;
  let newLeverage: RaceClass = '20x';

  // Screens that refresh on a timer only touch the page when something on it changed, so a button is never
  // swapped out from under a click.
  let shown = '';
  const show = (html: string) => {
    if (html === shown) return false;
    shown = html;
    card.innerHTML = html;
    return true;
  };
  const btn = (sel: string, fn: () => void) => {
    const b = card.querySelector(sel) as HTMLButtonElement | null;
    if (b) b.onclick = fn;
  };
  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  const every = (ms: number, fn: () => void) => {
    stopTimer();
    fn();
    timer = window.setInterval(fn, ms);
  };
  function close() {
    stopTimer();
    stopWatch?.();
    stopWatch = null;
    root.hidden = true;
    shown = '';
    if (!racing) {
      client?.disconnect();
      client = null;
    }
    h.onClose();
  }
  /** The connection to the race server is gone: back to sign-in. */
  const lost = (c: NetClient) => {
    if (c.status !== 'error' && c.status !== 'closed') return false;
    stopTimer();
    client = null;
    void walletScreen('Lost the connection to the race server.');
    return true;
  };
  const mine = (a: string) => !!address && a.toLowerCase() === address.toLowerCase();
  /** A player as the others see them: their name (already filtered by the server), or the short address. */
  const who = (p: { address: string; name?: string; title?: string; flag?: string; mark?: string }) => {
    const title = p.title ? (h.titleLabel?.(p.title) ?? '') : '',
      flag = p.flag ? (h.flagHtml?.(p.flag) ?? '') : '',
      mark = p.mark ? (h.markHtml?.(p.mark) ?? '') : '';
    return (
      (flag ? flag + ' ' : '') +
      mark +
      (p.name ? esc(p.name) : esc(shortAddress(p.address))) +
      (title ? ` <small class="ttl">${esc(title)}</small>` : '')
    );
  };
  const pic = (p: LobbyPlayer) => {
    const src = h.pictureSrc?.(p, mine(p.address));
    return src ? `<img class="qpic" src="${esc(src)}" alt="" draggable="false">` : '';
  };
  const livePill = () => {
    const n = h.playersOnline?.() ?? null;
    return n === null ? '' : `<span class="pill on live"><i aria-hidden="true"></i>${onlineLabel(n)}</span>`;
  };
  const liveBar = () => {
    const p = livePill();
    return p ? `<p class="livebar">${p}</p>` : '';
  };
  const queueLine = (players: LobbyPlayer[] | undefined, host: string | undefined) =>
    players?.length
      ? players.map((p) => who(p) + (mine(p.address) ? ' (you)' : p.address === host ? ' (host)' : '')).join(', ')
      : '';

  // ------------------------------------------------------------ 1. pick a wallet
  async function walletScreen(err = '') {
    screen = 'wallet';
    stopTimer();
    if (!h.serverUrl) {
      show(`${ktitle('Multiplayer', 'online-title')}<p class="sub">Online races aren't open yet. When they are, this is where you create a game on any track or join one that is waiting for racers.<br>Play single player for now.</p>
    <div class="actions">${kb('Back', { id: 'o-back', look: 'gold', icon: 'back' })}</div>`);
      btn('#o-back', close);
      return;
    }
    const known = h.sessionWallet?.();
    if (known && !err) {
      void signIn(known);
      return;
    }
    const extra = h.allowTestWallet ? [await testWallet()] : [];
    const render = () => {
      if (screen !== 'wallet') return;
      const list = [...(known?.name === 'Google' ? [known] : []), ...wallets, ...extra];
      show(`${ktitle('Multiplayer', 'online-title')}
    <p class="sub">Race real people and CPUs.<br>
    ${known?.name === 'Google' ? 'Reconnect with Google or choose a Sui wallet.' : 'Sign in with your Sui wallet.'} No transaction or gas needed.</p>
    ${
      list.length
        ? list
            .map(
              (
                w,
                i,
              ) => `<div class="row">${w.icon ? `<img src="${esc(w.icon)}" alt="">` : ''}<div class="grow"><b>${esc(w.name)}</b></div>
     ${kb('Connect', { look: 'gold', icon: 'wallet', size: 'sm', attrs: `data-w="${i}"` })}</div>`,
            )
            .join('')
        : `<p class="sub">No Sui wallet found in this browser.<br>Install <b>Slush</b> or <b>Suiet</b>, then reload.<br>
      On a phone, open this page inside your wallet app's browser.</p>`
    }
    <p class="msg" id="o-msg">${esc(err)}</p>
    <div class="actions">${kb('Back', { id: 'o-back', look: 'quiet', icon: 'back' })}</div>`);
      card
        .querySelectorAll<HTMLButtonElement>('[data-w]')
        .forEach((b) => (b.onclick = () => void signIn(list[Number(b.dataset.w)])));
      btn('#o-back', close);
    };
    stopWatch?.();
    stopWatch = watchSuiWallets((l) => {
      wallets = l;
      render();
    });
    render();
  }

  // ------------------------------------------------------------ 2. sign in
  function chooseAccount(walletName: string, addresses: string[], hidden: string[] = []): Promise<string | null> {
    const n = addresses.length;
    return new Promise((res) => {
      show(`${ktitle('Choose account', 'online-title')}<p class="sub">${n} account${n > 1 ? 's' : ''} in <b>${esc(walletName)}</b> can race. Race as:</p>
    ${addresses.map((a, i) => `<div class="row"><div class="grow"><b title="${esc(a)}">${esc(shortAccount(a))}</b></div>${kb('Use', { look: 'gold', size: 'sm', attrs: `data-a="${i}"` })}</div>`).join('')}
    <p class="sub">${esc(leftOutNote(hidden, walletName, 'connect again'))}</p>
    <div class="actions">${kb('Back', { id: 'o-acct-back', look: 'quiet', icon: 'back' })}</div>`);
      card
        .querySelectorAll<HTMLButtonElement>('[data-a]')
        .forEach((b) => (b.onclick = () => res(addresses[Number(b.dataset.a)])));
      btn('#o-acct-back', () => res(null));
    });
  }
  async function signIn(w: WalletChoice) {
    screen = 'signing';
    show(`${ktitle('Signing in', 'online-title')}<p class="sub">Approve the sign-in message in <b>${esc(w.name)}</b>.<br>It costs nothing and moves no coins.</p>
   <div class="actions">${kb('Cancel', { id: 'o-cancel', look: 'quiet', icon: 'back' })}</div>`);
    // Cancel abandons this attempt: anything it was still waiting for (the wallet, the server) is ignored when it lands.
    const attempt = ++signAttempt,
      abandoned = () => attempt !== signAttempt;
    btn('#o-cancel', () => {
      signAttempt++;
      client?.disconnect();
      client = null;
      void walletScreen();
    });
    let c: NetClient | null = null;
    try {
      const signer = await w.connect({
        choose: gatedChooser((addresses, hidden) => chooseAccount(w.name, addresses, hidden)),
        fresh: true,
      });
      if (abandoned()) return;
      clearBadgeState();
      if (address && address.toLowerCase() !== signer.address.toLowerCase()) token = undefined;
      address = signer.address;
      client?.disconnect();
      c = client = new NetClient({ url: h.serverUrl!, signer, kart: h.kartId(), ...(token ? { token } : {}) });
      c.onBadge = (b) => {
        if (client !== c || h.onChainTrophiesEnabled?.() === false) return;
        if (!address || b.recipient.toLowerCase() !== address.toLowerCase()) return;
        badgeClaim = b;
        badgeState = 'idle';
        badgeNote = '';
        badgeLink = null;
      };
      c.connect();
      // Reaching the server is quick; approving the signature in a wallet (on a phone, in another app) can take a
      // while, so once the server has sent its challenge we wait as long as the challenge lasts (2 minutes).
      const done = () => abandoned() || c!.signedIn || c!.status === 'error' || !!c!.lastError;
      let ok = await waitUntil(() => done() || c!.status === 'authenticating', 20_000);
      if (ok && !done()) ok = await waitUntil(done, 120_000);
      if (abandoned()) {
        c.disconnect();
        return;
      }
      if (!c.signedIn) {
        // A link that closed with no word from the server is a dropped one: phones close sockets while the wallet's
        // approval is open, or when the screen locks.
        const why =
          c.lastError === 'sign_cancelled'
            ? 'cancelled'
            : c.lastError
              ? VISIT_SIGNIN_FAILS.includes(c.lastError)
                ? c.lastError
                : 'other'
              : !ok
                ? 'unreachable'
                : c.status === 'error'
                  ? 'dropped'
                  : c.status === 'authenticating'
                    ? 'auth_expired'
                    : 'other';
        signinFailed(why);
        if (c.lastError === 'auth_unavailable')
          throw new SignInError('The race server could not verify Google sign-in. Try again in a moment.');
        throw new SignInError(SIGNIN_MESSAGES[why] ?? 'Sign-in was refused (' + (c.lastError ?? 'no reason') + ').');
      }
      token = c.sessionToken ?? undefined;
      home();
    } catch (e) {
      c?.disconnect();
      if (abandoned()) return;
      client = null;
      const m = (e as Error).message || '';
      // A wallet that would not connect (the server never asked for a signature) is logged here; SignInError was
      // logged where it was thrown.
      const cancelled = /reject|denied|cancel/i.test(m);
      if (!(e instanceof SignInError)) signinFailed(cancelled ? 'cancelled' : 'sign_failed');
      void walletScreen(e instanceof SignInError ? m : cancelled ? 'Sign-in cancelled.' : m || 'Sign-in failed.');
    }
  }

  // ------------------------------------------------------------ 3. create a game, or join one
  const seat = () => {
    const name = h.playerName?.();
    return { kart: h.kartId(), ...(name ? { name } : {}), ...h.playerCard?.() };
  };
  function home(note = '') {
    h.lobbyBooth?.(null, null);
    screen = 'home';
    const c = client!;
    const render = () => {
      if (screen !== 'home') return;
      const n = c.lobbies?.length ?? 0;
      if (
        show(`${ktitle('Multiplayer', 'online-title')}${liveBar()}
    <p class="sub">Signed in as ${esc(h.playerName?.() ?? shortAddress(address ?? ''))} · Kart: ${esc(h.kartName(h.kartId()))}<br>
    Every track is open online. A race needs at least 2 people; CPUs fill the other seats, always on Hard.</p>
    <button type="button" class="choice" id="o-create"><span class="m">${ICONS.create}</span><span class="tx"><b>CREATE A GAME</b><span class="d">Pick a track, items and Leverage, then wait for racers to join you.</span></span></button>
    <button type="button" class="choice" id="o-join"><span class="m">${ICONS.join}</span><span class="tx"><b>JOIN A GAME</b><span class="d">See who is waiting to race, and join them.
     ${c.lobbies === null ? '' : n === 0 ? '<br>No games are open right now.' : `<br><b>${n} game${n === 1 ? '' : 's'} open right now.</b>`}</span></span></button>
    <p class="msg" id="o-msg">${esc(note)}</p>
    <div class="actions">${kb('Menu', { id: 'o-back', look: 'quiet', icon: 'back' })}</div>`)
      ) {
        btn('#o-create', createScreen);
        btn('#o-join', () => gamesScreen());
        btn('#o-back', close);
      }
    };
    c.onLobbies = () => render();
    render();
    let tick = 0;
    every(1000, () => {
      if (lost(c)) return;
      if (tick % 3 === 0) c.listLobbies();
      tick++;
      render();
    });
  }

  function createScreen() {
    screen = 'create';
    stopTimer();
    const c = client!,
      tracks = h.tracks();
    if (!tracks.some((t) => t.id === newTrack)) {
      newTrack = tracks[0]?.id ?? '';
      newItems = h.itemsDefault();
    }
    const render = () => {
      if (screen !== 'create') return;
      show(`${ktitle('Create a game', 'online-title')}
    <div class="lbl">Track</div>
    <div class="tracks">${tracks
      .map(
        (
          t,
        ) => `<button type="button" class="row pick${t.id === newTrack ? ' on' : ''}" data-track="${esc(t.id)}" aria-pressed="${t.id === newTrack}">
     <span class="tick" aria-hidden="true">${t.id === newTrack ? ICONS.check : ''}</span><div class="grow"><b>${esc(t.title)}</b><small>${esc(t.blurb)}</small></div></button>`,
      )
      .join('')}</div>
    <div class="lbl">Rules</div>
    <div class="opts"><div class="row"><div class="grow"><b>Items</b><small>${newItems ? 'Pickups on the road.' : 'A pure driving race.'}</small></div>
     ${kswitch(newItems, 'id="o-items" aria-label="Items"')}</div>
    <div class="row"><div class="grow"><b>Leverage</b><small>${esc(levBlurb(newLeverage))}</small></div>
     <div class="seg" role="group" aria-label="Leverage">${RACE_CLASSES.map((l) => kb(levName(l), { size: 'sm', look: l === newLeverage ? 'gold' : undefined, attrs: `data-lev="${l}" aria-pressed="${l === newLeverage}"` })).join('')}</div></div></div>
    <p class="sub" style="margin-top:12px">You host. The race starts once 2 people are in; CPUs on Hard fill the empty seats.</p>
    <div class="actions">${kb('Back', { id: 'o-back', look: 'quiet', icon: 'back' })}${kb('Create game', { id: 'o-go', look: 'gold', icon: 'create', size: 'lg', attrs: newTrack ? '' : 'disabled' })}</div>`);
      card.querySelectorAll<HTMLButtonElement>('[data-track]').forEach(
        (b) =>
          (b.onclick = () => {
            newTrack = b.dataset.track!;
            render();
          }),
      );
      btn('#o-items', () => {
        newItems = !newItems;
        render();
      });
      card.querySelectorAll<HTMLButtonElement>('[data-lev]').forEach(
        (b) =>
          (b.onclick = () => {
            newLeverage = b.dataset.lev as RaceClass;
            render();
          }),
      );
      btn('#o-go', () => {
        if (lost(c)) return;
        c.lastError = null;
        c.create(newTrack, { ...seat(), items: newItems }, newLeverage);
        waiting(newTrack);
      });
      btn('#o-back', () => home());
    };
    render();
  }

  function gamesScreen(note = '') {
    screen = 'games';
    const c = client!;
    const render = (list: LobbySummary[] | null) => {
      if (screen !== 'games') return;
      if (
        show(`${ktitle('Join a game', 'online-title')}${liveBar()}
    <p class="sub">Games waiting for racers. Each one shows who is in its queue.</p>
    ${
      list === null
        ? '<p class="sub">Looking for games…</p>'
        : list.length === 0
          ? '<p class="sub">Nobody is waiting right now. Create a game and others can join you.</p>'
          : list
              .map(
                (l, i) => `<div class="row"><div class="grow"><b>${esc(h.trackTitle(l.track))}</b>
      <small><span class="pill lev">${levName(l.leverage ?? '20x')}</span><span class="pill ${l.items !== false ? 'on' : ''}">ITEMS ${l.items === false ? 'OFF' : 'ON'}</span>${l.seated} of ${l.max} racers${l.lockAt ? ' · starting soon' : ''}</small>
      <div class="who">In the queue: ${queueLine(l.players, l.host) || l.seated + ' racer' + (l.seated === 1 ? '' : 's')}</div></div>
      ${kb(l.seated >= l.max ? 'Full' : 'Join', { look: 'gold', size: 'sm', icon: 'join', attrs: `data-l="${i}" ${l.state !== 'waiting' || l.seated >= l.max ? 'disabled' : ''}` })}</div>`,
              )
              .join('')
    }
    <p class="msg" id="o-msg">${esc(note)}</p>
    <div class="actions">${kb('Back', { id: 'o-back', look: 'quiet', icon: 'back' })}${list && list.length === 0 ? kb('Create a game', { id: 'o-create', look: 'gold', icon: 'create' }) : ''}</div>`)
      ) {
        card.querySelectorAll<HTMLButtonElement>('[data-l]').forEach(
          (b) =>
            (b.onclick = () => {
              const l = list![Number(b.dataset.l)];
              if (lost(c)) return;
              c.lastError = null;
              c.join(l.lobby, seat());
              waiting(l.track, l);
            }),
        );
        btn('#o-create', createScreen);
        btn('#o-back', () => home());
      }
    };
    c.onLobbies = (l) => render(l);
    render(c.lobbies);
    every(3000, () => {
      if (!lost(c)) c.listLobbies();
    });
  }

  /** Load `track` ahead (once), and tell the room when it's in: the room waits for everyone's before a race starts. */
  function preloadFor(track: string) {
    if (!preload || preload.track !== track) {
      const p = { track, f: 0, done: false, told: false };
      preload = p;
      void h
        .preloadTrack(track, (f) => {
          p.f = f;
        })
        .then(() => {
          p.done = true;
          tellReady();
        })
        .catch(() => {
          if (preload === p) preload = null;
        });
    }
    tellReady();
  }
  function tellReady() {
    const c = client,
      p = preload;
    if (c && p?.done && !p.told && c.lobby) {
      p.told = true;
      c.ready(p.track);
    }
  }

  // ------------------------------------------------------------ 4. waiting room
  /** `track`: the game's track, known before the server's first lobby message (`from`: its line in the list). */
  function waiting(track: string, from?: LobbySummary) {
    const c = client!;
    c.onStart = (s) => void begin(s);
    c.onLobbies = undefined;
    screen = 'waiting';
    // Readiness belongs to a room, even when the last room used this same track.
    if (preload) preload.told = false;
    const seatDeadline = performance.now() + 20_000;
    preloadFor(track);
    let note = '';
    every(250, () => {
      if (screen !== 'waiting' || lost(c)) return;
      tellReady();
      if (!c.lobby && !c.lastError && performance.now() >= seatDeadline) {
        // Discard this socket so a delayed 'created' cannot enter a room after the timeout.
        c.onStart = null;
        c.disconnect();
        client = null;
        void walletScreen(JOIN_ERRORS.seat_timeout);
        return;
      }
      if (c.lastError) {
        const e = c.lastError;
        c.lastError = null;
        // The host pressed START before a second racer was in: stay in the room.
        if (e === 'cannot_start') note = 'Not enough racers yet.';
        else {
          c.onStart = null;
          c.leave();
          stopTimer();
          const why = JOIN_ERRORS[e] ?? 'Could not join (' + e + ').';
          if (from) gamesScreen(why);
          else home(why);
          return;
        }
      }
      if (Math.random() < 0.05) c.ping();
      const lm = c.lobby;
      const players: LobbyPlayer[] = lm?.players ?? from?.players ?? [],
        host = lm?.host ?? from?.host;
      if (lm) h.lobbyBooth?.(c, players);
      const seated = lm?.seated.length ?? from?.seated ?? 1,
        items = lm?.items ?? from?.items ?? newItems,
        lev = lm?.leverage ?? from?.leverage ?? newLeverage;
      const min = lm?.min ?? 2,
        max = lm?.max ?? from?.max ?? 6;
      const iAmHost = !!host && mine(host),
        ready = seated >= min;
      const alone = iAmHost && seated === 1;
      const left = lm?.lockAt ? Math.max(0, Math.ceil((lm.lockAt - Date.now()) / 1000)) : null;
      const need = Math.max(0, min - seated);
      const loadPct = preload?.done ? 100 : preload ? Math.round(preload.f * 100) : 0;
      const big = !lm
        ? 'Joining…'
        : left !== null
          ? left >= 60
            ? Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
            : left > 0
              ? left + ' s'
              : 'Starting…'
          : ready
            ? 'Starting…'
            : 'Waiting';
      if (
        show(`${ktitle(h.trackTitle(track), 'online-title')}
    <p class="sub">${livePill()}<span class="pill lev">${levName(lev)}</span><span class="pill ${items ? 'on' : ''}">ITEMS ${items ? 'ON' : 'OFF'}</span><span class="nw">${seated} of ${max} racers</span></p>
    <div class="big" id="o-big"></div>
    <p class="sub">${
      !lm
        ? 'Taking a seat…'
        : need > 0
          ? `Waiting for ${need} more racer${need === 1 ? '' : 's'}. A race needs at least ${min} people.`
          : iAmHost
            ? 'The race starts when the timer ends or every seat fills. You are the host: you can start it now.'
            : 'The race starts when the timer ends, when every seat fills, or when the host starts it.'
    }</p>
    <ol class="queue" aria-label="In the queue">${players
      .map(
        (
          p,
        ) => `<li>${pic(p)}<span class="grow">${who(p)}${p.name ? ` <small class="addr">${esc(shortAddress(p.address))}</small>` : ''}</span>
     <small class="kart">${esc(p.kart ? h.kartName(p.kart) : '')}</small>${p.address === host ? '<span class="pill on">HOST</span>' : ''}${mine(p.address) ? '<span class="pill">YOU</span>' : ''}</li>`,
      )
      .join('')}
     ${players.length < max ? `<li class="empty"><span class="grow">${max - players.length} open seat${max - players.length === 1 ? '' : 's'} · filled by Hard CPUs when the race starts</span></li>` : ''}</ol>
    ${
      alone
        ? `<div class="row"><div class="grow"><b>Items</b><small>You are the host, so you choose (until someone joins).</small></div>
     ${kswitch(items, 'id="o-items" aria-label="Items"')}</div>`
        : ''
    }
    ${
      h.commentator?.available()
        ? `<div class="row"><div class="grow"><b>Commentator</b><small>Reg Ledger calls the race. Only you hear your choice.</small></div>
     ${kswitch(h.commentator.on(), 'id="o-reg" aria-label="Commentator"')}</div>`
        : ''
    }
    <p class="sub" id="o-load"></p><div class="bar"><i id="o-bar"></i></div>
    <p class="msg" id="o-msg">${esc(note)}</p>
    <div class="actions">${kb('Leave', { id: 'o-leave', look: 'quiet', icon: 'exit' })}${iAmHost && ready && lm?.state === 'waiting' ? kb('Start now', { id: 'o-start', look: 'gold', icon: 'play', size: 'lg' }) : ''}</div>`)
      ) {
        btn('#o-items', () => {
          if (lm) c.join(lm.lobby, { ...seat(), items: !items });
        });
        btn('#o-reg', () => {
          if (h.commentator) h.commentator.set(!h.commentator.on());
        });
        btn('#o-start', () => {
          note = '';
          c.go();
        });
        btn('#o-leave', () => {
          c.onStart = null;
          c.leave();
          stopTimer();
          home();
        });
      }
      // The numbers that change every tick are written into the page that is already there.
      const set = (id: string, text: string) => {
        const el = card.querySelector(id);
        if (el && el.textContent !== text) el.textContent = text;
      };
      set('#o-big', big);
      set(
        '#o-load',
        'Track ' +
          (preload?.done ? 'ready' : 'loading ' + loadPct + '%') +
          (c.rtt !== null ? ' · Ping ' + Math.round(c.rtt / 10) * 10 + ' ms' : ''),
      );
      const bar = card.querySelector<HTMLElement>('#o-bar');
      if (bar) bar.style.width = loadPct + '%';
    });
  }

  // ------------------------------------------------------------ 5. race and results
  async function begin(s: StartMsg) {
    stopTimer();
    screen = 'racing';
    racing = true;
    show(`${ktitle('Get ready', 'online-title')}<p class="sub">${esc(h.trackTitle(s.track))}</p>`);
    try {
      clearBadgeState();
      await h.startRace(client!, s);
      root.hidden = true;
    } catch (e) {
      racing = false;
      console.error(e);
      client?.leave();
      home('Could not load the track.');
    }
  }
  /** The race this client last put in the player's record, and the lines that came back for the results card. */
  let recorded: { raceId: string; extra: string } | null = null;
  /**
   * Put the race in the player's record, once: from the server's result when it is in, otherwise from the place
   * the server gave the player's kart over the line (final from that moment), so leaving early still counts.
   */
  /** Collect the podium trophy using mandatory server-side Shinami gas sponsorship. Never charges the player. */
  async function claimBadgeHere(c: NetClient) {
    if (h.onChainTrophiesEnabled?.() === false) return;
    const claim = badgeClaim;
    if (!claim || badgeState === 'busy' || badgeState === 'done') return;
    if (!address || claim.recipient.toLowerCase() !== address.toLowerCase()) {
      clearBadgeState();
      shown = '';
      return;
    }
    badgeState = 'busy';
    badgeNote = 'Preparing gas-free trophy…';
    badgeLink = null;
    shown = '';
    try {
      const signer = c.walletSigner;
      if (!signer) throw new Error('Wallet is not connected.');
      const { claimSponsoredTrophy } = await import('./badgeClaim.ts');
      const res = await claimSponsoredTrophy({
        claim,
        signer,
        serverUrl: h.serverUrl!,
        sessionToken: c.sessionToken ?? '',
        active: () => client === c && badgeClaim === claim && h.onChainTrophiesEnabled?.() !== false,
        onStatus: (note) => {
          badgeNote = note;
          shown = '';
        },
      });
      if (badgeClaim !== claim) return;
      badgeState = 'done';
      const spec = trophyInfo(claim.trackId, claim.position);
      badgeNote = spec ? `${spec.trackName} ${spec.label} collected` : 'Trophy collected';
      badgeLink = res.objectId ? suiscanObjectUrl(res.objectId) : suiscanTxUrl(res.digest);
      h.onTrophyCollected?.({
        trackId: claim.trackId,
        position: claim.position,
        digest: res.digest,
        objectId: res.objectId,
      });
    } catch (e) {
      if (badgeClaim !== claim) return;
      badgeState = 'error';
      badgeNote = (e as Error).message || 'Could not collect trophy. You were not charged.';
    }
    shown = '';
  }
  const badgeRow = () => {
    if (h.onChainTrophiesEnabled?.() === false) return '';
    if (!badgeClaim || !address || badgeClaim.recipient.toLowerCase() !== address.toLowerCase()) return '';
    const spec = trophyInfo(badgeClaim.trackId, badgeClaim.position);
    const title = spec ? `${spec.trackName} ${spec.label}` : 'Podium Trophy';
    if (badgeState === 'done') {
      const link = badgeLink
        ? ` · <a href="${esc(badgeLink)}" target="_blank" rel="noopener noreferrer" style="color:#ffdc62;text-decoration:underline">View on Suiscan</a>`
        : '';
      return `<p class="sub">🏆 ${esc(badgeNote)}${link}</p>`;
    }
    return `<p class="sub">🏆 New trophy unlocked: <b>${esc(title)}</b>. Optional Sui mainnet trophy. Sponsor pays gas. Turn off in Profile → Trophies.</p>
    <div class="actions">${kb(badgeState === 'busy' ? 'Collecting…' : 'Collect trophy', { id: 'o-badge', look: 'gold', icon: 'badges' })}</div>${badgeNote ? `<p class="sub">${esc(badgeNote)}</p>` : ''}`;
  };

  function recordOnce(c: NetClient): string {
    const s = c.start;
    if (!s || s.you < 0) return '';
    if (recorded?.raceId === s.raceId) return recorded.extra;
    const field = s.kartIds.length,
      r = c.result,
      place = r ? r.order.indexOf(s.you) + 1 : (overLine(c).find((x) => x.kart === s.you)?.place ?? 0);
    if (!r && place < 1) return '';
    recorded = { raceId: s.raceId, extra: place > 0 ? (h.onResult?.(place, r ? r.order.length : field, s) ?? '') : '' };
    return recorded.extra;
  }
  /** The karts the server has over the line, in finishing order, with their places and times. */
  function overLine(c: NetClient): { kart: number; place: number; ticks: number }[] {
    const snap = c.latestSnapshot(),
      s = c.start;
    if (!snap || !s) return [];
    const out: { kart: number; place: number; ticks: number }[] = [];
    snap.p.forEach((p, i) => {
      const k = unpackKart(p, s.kartIds[i], s.drivers[i]);
      if (k.finished) out.push({ kart: i, place: k.finishPlace, ticks: k.finishTick });
    });
    return out.sort((a, b) => a.place - b.place);
  }
  function raceOver() {
    const c = client;
    if (!c) return;
    root.hidden = false;
    screen = 'results';
    racing = false;
    shown = '';
    const s = c.start;
    const kartLabel = (i: number) => {
      const human = s?.humans.find((x) => x.kart === i);
      return (
        (human ? (mine(human.address) ? 'You' : who(human)) : 'CPU') + ' · ' + esc(h.kartName(s?.kartIds[i] ?? ''))
      );
    };
    every(200, () => {
      if (screen !== 'results' || client !== c) return;
      if (c.result || c.kicked || c.status === 'error' || c.status === 'closed') {
        stopTimer();
        results(c);
        return;
      }
      const done = overLine(c),
        you = s?.you ?? -1,
        mineDone = done.find((x) => x.kart === you),
        out = (s?.kartIds ?? []).map((_, i) => i).filter((i) => !done.some((x) => x.kart === i));
      const html = `${ktitle('Results', 'online-title')}
    <div class="big">${mineDone ? ordinal(mineDone.place) : 'Finished'}</div>
    <p class="sub">${esc(h.trackTitle(s?.track ?? ''))} · ${out.length ? `${out.length} still racing. Stay to see them in, or go whenever you like.` : 'Everyone is in.'}</p>
    <ol>${done.map((x) => `<li class="${x.kart === you ? 'you' : ''}">${kartLabel(x.kart)} · ${raceTimeText(x.ticks)}</li>`).join('')}${out.map(() => '<li class="racing">Still racing…</li>').join('')}</ol>
    <div class="actions">${kb('Menu', { id: 'o-menu', look: 'quiet', icon: 'back' })}${kb('Race again', { id: 'o-again', look: 'gold', icon: 'again', size: 'lg' })}</div>${badgeRow()}`;
      if (!show(html)) return;
      btn('#o-badge', () => void claimBadgeHere(c));
      btn('#o-again', () => {
        stopTimer();
        recordOnce(c);
        h.leftResults?.();
        clearBadgeState();
        c.leave();
        home();
      });
      btn('#o-menu', () => {
        stopTimer();
        recordOnce(c);
        h.leftResults?.();
        clearBadgeState();
        c.disconnect();
        client = null;
        close();
      });
    });
  }
  function results(c: NetClient) {
    racing = false;
    // A session: the same room races again after a vote. Results and the vote share the screen.
    if (!c.kicked && (c.vote || c.status === 'finished')) {
      sessionResults(c);
      return;
    }
    const r: ResultMsg | null = c.result,
      s = c.start;
    const you = s?.you ?? -1;
    const name = (i: number) => {
      const human = s?.humans.find((x) => x.kart === i);
      const label = human ? (mine(human.address) ? 'You' : who(human)) : 'CPU';
      return label + ' · ' + esc(h.kartName(s?.kartIds[i] ?? ''));
    };
    const place = r ? r.order.indexOf(you) + 1 : 0;
    const extra = recordOnce(c);
    show(`${ktitle('Results', 'online-title')}
   ${
     r
       ? `<div class="big">${place > 0 ? ordinal(place) : 'DNF'}</div><p class="sub">${esc(h.trackTitle(s?.track ?? ''))}</p>${extra ? `<p class="sub">${extra}</p>` : ''}
    <ol>${r.order.map((i) => `<li class="${i === you ? 'you' : ''}">${name(i)}${r.dnf.includes(i) ? ' (DNF)' : ''}</li>`).join('')}</ol>`
       : c.kicked
         ? `<div class="big">DNF</div><p class="sub">${esc(h.trackTitle(s?.track ?? ''))} · Taken out of the race for not driving. Nothing was pressed for 30 seconds.</p>`
         : '<p class="sub">The connection dropped before the results arrived.</p>'
   }
   <div class="actions">${kb('Menu', { id: 'o-menu', look: 'quiet', icon: 'back' })}${kb('Race again', { id: 'o-again', look: 'gold', icon: 'again', size: 'lg' })}</div>`);
    // RACE AGAIN keeps the connection: step out of the finished race and choose create or join again.
    btn('#o-again', () => {
      if (lost(c)) return;
      h.leftResults?.();
      c.leave();
      home();
    });
    btn('#o-menu', () => {
      h.leftResults?.();
      c.disconnect();
      client = null;
      close();
    });
  }

  function sessionResults(c: NetClient) {
    racing = false;
    screen = 'results';
    const r: ResultMsg | null = c.result,
      s = c.start;
    const you = s?.you ?? -1;
    const extra = recordOnce(c);
    let myVote = '';
    const nameOf = (a: string) => {
      const x = s?.humans.find((y) => y.address.toLowerCase() === a.toLowerCase());
      return mine(a) ? 'You' : x ? who(x) : esc(shortAddress(a));
    };
    const kartLabel = (i: number) => {
      const human = s?.humans.find((x) => x.kart === i);
      return (
        (human ? (mine(human.address) ? 'You' : who(human)) : 'CPU') + ' · ' + esc(h.kartName(s?.kartIds[i] ?? ''))
      );
    };
    const place = r ? r.order.indexOf(you) + 1 : 0,
      openedAt = performance.now();
    every(150, () => {
      if (screen !== 'results' || lost(c)) return;
      const v = c.vote;
      let voteHtml = '';
      if (v?.pick && !v.end) {
        preloadFor(v.pick);
        tellReady();
      }
      if (v) {
        const now = performance.now();
        // The wheel: a tie lights each tied track in turn for three seconds, then settles on the pick.
        let lit = v.pick ?? '';
        if (v.pick && v.tie && v.tie.length > 1) {
          const t = now - c.voteAt;
          if (t < 3000) lit = v.tie[Math.floor(t / (120 + t / 12)) % v.tie.length];
        }
        const done = !!v.pick || !!v.end;
        const card = (
          id: string,
          title: string,
        ) => `<button type="button" class="row pick vote${lit === id ? ' lit' : ''}${myVote === id ? ' mine' : ''}" data-v="${esc(id)}"${done ? ' disabled' : ''}>
      <div class="grow"><b>${esc(title)}</b><small>${v.tally[id] ? v.tally[id] + ' vote' + (v.tally[id] === 1 ? '' : 's') : '&nbsp;'}${myVote === id ? ' · yours' : ''}</small></div></button>`;
        voteHtml = `<div class="lbl">${v.end ? 'The lobby is closing' : v.pick ? (v.tie && v.tie.length > 1 && performance.now() - c.voteAt < 3000 ? 'Spinning the wheel' : 'Next race') : 'Vote for the next track'}</div>
     ${
       v.end
         ? '<p class="sub">Not enough racers stayed for another one.</p>'
         : `<div class="tracks votes">${v.options.map((id) => card(id, h.trackTitle(id))).join('')}${card('random', 'Random')}</div>
     <p class="sub">${v.pick ? (lit === v.pick ? esc(h.trackTitle(v.pick)) + ' is up next. ' + (preload?.track === v.pick && preload.done ? 'Get ready.' : 'Loading the track…') : '&nbsp;') : 'Majority wins; a tie spins the wheel. <b class="vt-left"></b> s'}</p>`
     }
     ${v.points.length ? `<div class="lbl">Points · race ${v.race}</div><ol class="two">${v.points.map((p) => `<li class="${mine(p.address) ? 'you' : ''}">${nameOf(p.address)} · ${p.pts}</li>`).join('')}</ol>` : ''}`;
      } else if (performance.now() - openedAt < 4000) voteHtml = '<p class="sub">Waiting for the vote…</p>';
      const html = `${ktitle('Results', 'online-title')}
    <div class="split"><div class="res-a">
    ${
      r
        ? `<div class="big">${place > 0 ? ordinal(place) : 'DNF'}</div><p class="sub">${esc(h.trackTitle(s?.track ?? ''))}</p>${extra ? `<p class="sub">${extra}</p>` : ''}
     <ol class="two">${r.order.map((i) => `<li class="${i === you ? 'you' : ''}">${kartLabel(i)}${r.dnf.includes(i) ? ' (DNF)' : ''}</li>`).join('')}</ol>`
        : '<p class="sub">The connection dropped before the results arrived.</p>'
    }
    </div><div class="res-b">${voteHtml}</div></div>
    ${badgeRow()}
    <div class="actions">${kb('Menu', { id: 'o-menu', look: 'quiet', icon: 'back' })}${kb(v?.end ? 'Find a game' : 'Leave lobby', { id: 'o-again', look: v?.end ? 'gold' : 'quiet', icon: 'again' })}</div>`;
      if (show(html)) {
        btn('#o-badge', () => void claimBadgeHere(c));
        card.querySelectorAll<HTMLButtonElement>('[data-v]').forEach(
          (b) =>
            (b.onclick = () => {
              myVote = b.dataset.v!;
              c.castVote(myVote);
              shown = '';
            }),
        );
        btn('#o-again', () => {
          if (lost(c)) return;
          stopTimer();
          h.leftResults?.();
          clearBadgeState();
          c.leave();
          home();
        });
        btn('#o-menu', () => {
          stopTimer();
          h.leftResults?.();
          clearBadgeState();
          c.disconnect();
          client = null;
          close();
        });
      }
      // The seconds tick in place, so the vote buttons are not swapped out under a tap.
      const lt = card.querySelector('.vt-left');
      if (lt && v) lt.textContent = String(Math.max(0, Math.ceil((v.left - (performance.now() - c.voteAt)) / 1000)));
    });
  }

  return {
    open() {
      root.hidden = false;
      shown = '';
      if (client?.signedIn && screen !== 'racing') home();
      else void walletScreen();
    },
    raceOver,
    resetSession() {
      clearBadgeState();
      token = undefined;
      address = null;
      client?.disconnect();
      client = null;
      shown = '';
    },
    get active() {
      return racing;
    },
  };
}

function waitUntil(cond: () => boolean | undefined, ms: number): Promise<boolean> {
  return new Promise((res) => {
    const t0 = performance.now();
    const id = setInterval(() => {
      if (cond()) {
        clearInterval(id);
        res(true);
      } else if (performance.now() - t0 > ms) {
        clearInterval(id);
        res(false);
      }
    }, 100);
  });
}
