import * as THREE from 'three';
import './style.css';
import './menuTheme.css';
import './leverage.css';
import { installPictureFallback } from './ui/pictureFallback.ts';
import './trackSelector.css';
import { createTrackOutline } from './trackOutline';
import './landingTheme.css';
import { KARTS, type KartSpec } from './karts';
import { KartEffects } from './vfx';
import { BoostFlames } from './boostFlames.ts';
import {
  loadKartModels,
  loadKartLods,
  updateKartLod,
  loadRaceWheels,
  setRaceWheels,
  tintKartRims,
  setKartDetail,
  setModelSource,
} from './modelLoader';
import {
  loadQuality,
  saveQuality,
  QUALITIES,
  QUALITY_PROFILES,
  pixelRatioFor,
  isWeakGpu,
  gpuName,
  setWeakGpuHint,
  FrameWatch,
  ResolutionGovernor,
  resolutionFloorFor,
  kartDetailFor,
  kartLodDistanceFor,
  trackTextureCap,
  type Quality,
} from './quality';
import { capTextures, compileSafely, freeGpu, texturesLoaded } from './gpuMemory';
import { createTrackDownloads, type KeptFiles } from './trackDownloads.ts';
import { setKnownFiles } from './tracks/shared/assets.ts';
import TRACK_FILES from './tracks/trackFiles.json';
import { animateWheels } from './wheelKit';
import { suspensionPose, LANDING_SUSPENSION_DURATION } from './suspension';
import {
  createRace,
  stepRace,
  aiInputsFor,
  racePosition,
  ranking,
  currentLap,
  raceTime,
  DT,
  DRIFT_BOOST_THRESHOLD,
  MANUAL_BOOST_RECHARGE,
  KART_RADIUS,
  TICK_RATE,
  type RaceState,
  type RaceEvent,
} from '../shared/sim/race.ts';
import type { CupNote } from '../shared/commentary/cup.ts';
import type { Inputs } from '../shared/sim/inputs.ts';
import { COUNTDOWN_SECONDS, countdownDigit } from '../shared/sim/countdown.ts';
import { KartDriver, loadPicture } from './driver/racer.ts';
import { weightOf, BASE_PACE, SPEED_SCALE, KART_IDS as STARTER_KART_IDS } from '../shared/sim/kartStats.ts';
import { kartUnlocked, unlockFor, unlockProgressText } from './profile/unlocks.ts';
import { loadGuestBeaten, saveGuestBeaten } from './profile/guestProgress.ts';
import {
  LEVERAGES,
  LEVERAGE_IDS,
  DEFAULT_LEVERAGE,
  RACE_CLASSES,
  PUMP_STEPS,
  isRaceClass,
  leverageDef,
  leveragePace,
  classPace,
  type LeverageId,
  type RaceClass,
} from '../shared/sim/leverage.ts';
import { devMpParams, startDevMp } from './net/devMp';
import { esc } from './ui/html.ts';
import { safeStorage } from './storage.ts';
import { netRaceView, renderOrder, type NetRace } from './net/raceView';
import { createOnlineMenu } from './net/onlineMenu';
import { createControls } from './input/controls.ts';
import { createControlsPanel } from './input/controlsPanel.ts';
import { bindingText, type TouchState } from './input/bindings.ts';
import { createTouchUi } from './input/touchUi.ts';
import { driftTier } from './input/touch.ts';
import { createAppShell } from './appShell.ts';
import { createSession } from './profile/session.ts';
import { LocalProfileStore } from './profile/store.ts';
import { SyncedProfileStore } from './profile/syncedStore.ts';
import { WalletProfileRemote } from './profile/remote.ts';
import { createProfilePage, flagHtml } from './profile/profilePage.ts';
import { createWalletPicker } from './profile/walletPicker.ts';
import { gatedChooser, GATE_SWITCH_KEY } from './progression/eligible.ts';
import { mountProfileChip } from './profile/profileChip.ts';
import {
  applyResult,
  applyCup,
  grantBadge,
  tracksOpen,
  leverageOpen,
  classGoals,
  type EarnedClass,
  settleBadges,
  titleLabel,
  type RaceResult,
  type Rules,
} from './profile/record.ts';
import type { NetClient, WalletSigner } from './net/netClient';
import { googleChoice, googleReturn, clearGoogleReturn } from './net/zklogin.ts';
import type { StartMsg } from '../shared/net/protocol';
import { CORAL_CITY_TRACK } from '../shared/sim/tracks/coralCity.ts';
import { DOWNPOUR_TRACK } from '../shared/sim/tracks/downpourDrift.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';
import type { TrackDef } from '../shared/sim/track.ts';
import { rampSlopeAt, geometryFor } from '../shared/sim/track.ts';
import { squashPose } from './squashLook.ts';
import type { TrackWorld } from './tracks/types.ts';
import { GameAudio } from './audio/gameAudio.ts';
import { mountAudioUi } from './audio/audioUi.ts';
import { Booth } from './commentary/booth.ts';
import { mountAudioToggles } from './audio/audioToggles.ts';
import { LoadingScreen } from './loadingScreen.ts';
import { createItemsView, createItemSlot, ITEM_LABELS } from './items/itemsView.ts';
import { ITEM_HELP as ITEM_HELP_TEXT } from './items/itemIcons.ts';
import { kb, ktitle, ICONS } from './ui/kartButtons.ts';
import { kartAvatar, createCyanOutline } from './ui/kartPictures.ts';
import { mountLockedKarts } from './ui/lockedKarts.ts';
import { createKartList } from './ui/kartList.ts';
import { createProgressPanel, type ProgressView } from './ui/progressPanel.ts';
import { createControlsCard } from './ui/controlsCard.ts';
import {
  CUPS,
  abandonRace,
  addRace,
  cupDef,
  cupOpen,
  CUP_OPENED_BY,
  cupCpuSkill,
  cupOver,
  cupPlace,
  cupTable,
  cupTracks,
  isCupId,
  nextTrack,
  parseRun,
  perfectRun,
  raceIndex,
  startRun,
  type CupId,
  type CupRun,
} from './cups/cups.ts';
import { createCupPanel, type CupCard } from './cups/cupPanel.ts';
import {
  sessionMe,
  onGuestPass,
  signOut,
  fetchReef,
  fetchReefDaily,
  claimName,
  setLocalWallet,
} from './progression/api.ts';
import { setReefRecords } from './tracks/coralCity/reefRecord.ts';
import { REEF_TRACK } from '../shared/progression/rules.ts';
import { holdsSnorkel } from './progression/myAwards.ts';
import { startPresence, playersOnline, onPlayersOnline } from './progression/presence.ts';
import { onlineLabel } from '../shared/progression/presence.ts';
import { enableSoloStats, soloStart, soloEnd, type SoloSnapshot } from './progression/solo.ts';
import { enableVisitLog, disableVisitLog, visitEvent } from './progression/visits.ts';
import { normAddress } from '../shared/progression/rules.ts';
import { bannerStyle, markHtml } from './profile/banners.ts';
import { gridRacer, type GridRacer } from '../shared/progression/genesisGrid.ts';
import { createScreenFx } from './items/screenFx.ts';
import { ITEM_COUNT, ITEM_HOLD_TICKS, FX_IN_WASH, FX_JAMMED, FX_WHIRL, FX_TOWED } from '../shared/sim/items.ts';
import {
  createFieldLaps,
  trackFieldLaps,
  standings,
  type FieldLaps,
  type Standings,
  raceTimeText,
} from './results/standings.ts';
import {
  createResultsScreen,
  STANDARD_BUTTONS,
  type Racer,
  type ResultsButton,
  type ResultsView,
  type Stat,
} from './results/resultsScreen.ts';
import { avatarSrc } from './profile/avatars.ts';
import { safeImageUrl, needsName } from './profile/schema.ts';
import { createDash } from './hud/dash.ts';
import { createMinimap, type MapKart } from './hud/minimap.ts';
import { RaceTimeline, LapSplits, kartStatus, neighbours, lapFraction } from './hud/dashModel.ts';
import { defaultDash, type DashSettings } from './hud/dashSettings.ts';
import { speedText, type SpeedUnit } from './hud/units.ts';
import { viewRig, type ViewRig } from './viewRig.ts';
import { topNavigate, isFramed } from './sideways/framed.ts';
import { sidewaysOffered } from './sideways/screenMode.ts';

const params = new URLSearchParams(location.search);
const AUTOMATION = import.meta.env.DEV && params.has('auto');
const showcase = params.has('clay') && !AUTOMATION && !location.hash.includes('id_token');
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div id="countdown" aria-live="assertive"></div>
  <div id="speed-lines" aria-hidden="true"></div>
  <div id="pump-flash" aria-live="polite"></div>
  <div id="race-notice" aria-live="polite" hidden></div>
  <div id="touch"></div>
  <div id="menu"><div id="panel"><section id="landing-screen" class="flow-screen">
<h1 class="landing-brand"><img class="landing-hero" src="${import.meta.env.BASE_URL}ui/landing-lofi.webp" alt="SuiKart" width="1672" height="941" fetchpriority="high" draggable="false"></h1>
<div class="landing-actions">
<button id="connect-wallet" class="landing-art-button" type="button" aria-label="Connect Sui wallet"><img id="connect-wallet-art" src="${import.meta.env.BASE_URL}ui/premium-connect-wallet.webp" alt="" width="900" height="300" draggable="false"></button>
</div>
<p id="wallet-status" role="status">Wallet optional. Jump in and race.</p>
<a id="guest-signin" href="/signin" hidden>Have a Sui wallet? Sign in with it</a>
<button id="landing-next" class="landing-art-button landing-play" type="button" aria-label="Play as guest"><img id="landing-play-art" src="${import.meta.env.BASE_URL}ui/premium-play-as-guest.webp" alt="" width="900" height="300" draggable="false"></button>
<button id="landing-showcase" class="landing-showcase-btn" type="button"><strong>CLAY Showcase</strong><span>All tracks unlocked</span></button>
</section><section id="mode-screen" class="flow-screen" hidden>
  <div class="track-brand"><picture><source media="(orientation:landscape) and (max-width:1100px) and (max-height:560px)" srcset="${import.meta.env.BASE_URL}ui/suikart-wordmark-wide.webp"><img src="${import.meta.env.BASE_URL}ui/suikart-wordmark.webp" srcset="${import.meta.env.BASE_URL}ui/suikart-wordmark.webp 1330w, ${import.meta.env.BASE_URL}ui/suikart-wordmark-hd.webp 1973w" sizes="(max-width:820px) 94vw, 770px" alt="SuiKart" draggable="false"></picture></div>
  <h2 id="mode-heading">HOW DO YOU WANT TO RACE?</h2>
  <div id="mode-cards">
    <button id="mode-offline" class="mode-card" type="button"><img class="mode-icon" src="${import.meta.env.BASE_URL}ui/mode-offline-flag.svg" alt="" width="104" height="114" draggable="false"><strong>SINGLE PLAYER</strong><span class="mode-text">You against five CPU racers. Win to unlock the next track in your class.</span><em id="mode-offline-state">1 OF 4 TRACKS UNLOCKED</em></button>
    <button id="mode-online" class="mode-card" type="button"><img class="mode-icon" src="${import.meta.env.BASE_URL}ui/mode-online-globe.svg" alt="" width="116" height="94" draggable="false"><strong>MULTIPLAYER</strong><span class="mode-text">Race real people. Every track is open. Create a game or join one that is waiting.</span><em id="mode-online-state">WALLET SIGN-IN</em></button>
  </div>
  <div id="mode-leaderboard" hidden>${kb('Leaderboard', { id: 'leaderboard', icon: 'badges' })}${kb('Report a bug or idea', { id: 'report', icon: 'bug' })}</div>
  <div id="mode-footer"><button id="mode-back" class="flow-back kb sm quiet" type="button">${ICONS.back}<span class="t">Back</span></button></div>
</section><section id="track-screen" class="flow-screen" hidden>
  <div class="track-brand"><picture><source media="(orientation:landscape) and (max-width:1100px) and (max-height:560px)" srcset="${import.meta.env.BASE_URL}ui/suikart-wordmark-wide.webp"><img src="${import.meta.env.BASE_URL}ui/suikart-wordmark.webp" srcset="${import.meta.env.BASE_URL}ui/suikart-wordmark.webp 1330w, ${import.meta.env.BASE_URL}ui/suikart-wordmark-hd.webp 1973w" sizes="(max-width:820px) 94vw, 770px" alt="SuiKart" draggable="false"></picture></div>
  <h2 id="track-heading" aria-label="Select Track">SELECT TRACK</h2>
  <div id="leverage-bar"><span id="leverage-label">LEVERAGE</span><div id="leverage-row"><div id="leverage-picker" role="radiogroup" aria-labelledby="leverage-label"></div><button id="track-cups" class="leverage-pill lev-cups" type="button" title="Four races in a row for a trophy">${ICONS.badges}<span>CUPS</span></button></div><p id="leverage-tagline" aria-live="polite"></p></div>
  <div id="track-stage">
    <button id="track-prev" class="track-arrow" type="button" aria-label="Previous track">Previous track</button>
    <div id="track-card">
      <div id="track-art" role="group" aria-label="Track preview">
        <canvas id="track-outline" role="img" tabindex="0" aria-label="Rotating 3D track outline"></canvas>
        <div id="track-outline-controls"><span>DRAG TO EXPLORE</span><button type="button" id="track-rotation" aria-pressed="true">Ⅱ PAUSE</button></div>
        <div id="track-locked-visual" hidden aria-hidden="true"><span class="track-padlock"></span><span id="track-locked-text">COMING SOON</span></div>
      </div>
      <div id="track-meta">
        <strong id="track-name">CORAL CITY CIRCUIT</strong>
        <p id="track-description">3 laps · Two jump ramps · Boost pads.</p>
        <span id="track-state">AVAILABLE</span>
        <span id="track-pips" aria-label="Leverage cleared on this track"></span>
      </div>
    </div>
    <button id="track-next" class="track-arrow" type="button" aria-label="Next track">Next track</button>
  </div>
  <div id="track-dots" role="group" aria-label="Choose a track"></div>
  <div id="track-footer">
    <button id="track-back" class="flow-back kb sm quiet" type="button">${ICONS.back}<span class="t">Back</span></button>
    <button id="track-continue" class="gold-action" type="button" aria-label="Continue to Choose Car">CONTINUE</button>
  </div>
</section><section id="car-screen"><h1 id="brand-title"><picture><source media="(orientation: landscape) and (max-width: 1100px) and (max-height: 560px)" srcset="${import.meta.env.BASE_URL}ui/suikart-wordmark-wide.webp"><img id="suikart-water-logo" src="${import.meta.env.BASE_URL}ui/suikart-wordmark.webp" srcset="${import.meta.env.BASE_URL}ui/suikart-wordmark.webp 1330w, ${import.meta.env.BASE_URL}ui/suikart-wordmark-hd.webp 1973w" sizes="(max-width:820px) 94vw, 770px" alt="SuiKart — water-filled glass racing logo" draggable="false" width="1330" height="356"></picture></h1><p id="intro">Coral City Circuit · 3 laps</p><div id="kart-select"><h3>Choose your kart</h3><div id="kart-preview" aria-label="Rotating 3D preview of the selected kart"><div id="kart-preview-loading" role="status">Loading 3D kart…</div></div><div id="kart-load-status" role="status">Loading six detailed 3D kart models…</div><div id="kart-options"></div><div id="kart-details"></div></div><div id="race-settings"><div class="setting-group" role="radiogroup" aria-labelledby="graphics-label"><span id="graphics-label">GRAPHICS</span><div class="kslider" id="quality-slider" data-v="2"><span class="kr" aria-hidden="true"><span class="kf"></span></span><span class="kk" aria-hidden="true"></span><button type="button" id="quality-low" class="ks-stop" role="radio" aria-checked="false"><span>LOW</span></button><button type="button" id="quality-medium" class="ks-stop" role="radio" aria-checked="false"><span>MED</span></button><button type="button" id="quality-high" class="ks-stop" role="radio" aria-checked="false"><span>HIGH</span></button></div></div><div class="setting-group" id="items-group"><span id="items-label">ITEMS</span><button type="button" id="items-switch" class="items-switch kswitch" role="switch" aria-checked="true" aria-labelledby="items-label"><span class="items-switch-track ks-track" aria-hidden="true"><span class="items-switch-state ks-state">ON</span><span class="items-switch-knob ks-knob"></span></span></button></div></div><button id="car-back" class="flow-back kb sm quiet">${ICONS.back}<span class="t">Back to tracks</span></button><button class="primary" id="start">START RACE</button><p id="control-help">Keyboard: W/↑ gas, S/↓ brake, A/D or ←/→ steer, SPACE drift, E or SHIFT use item (tap or hold)<br>Mobile: hold GAS and steer; hold DRIFT to charge; tap or hold the item icon to use it</p></section></div></div>
`;
const $ = (id: string) => document.getElementById(id)!;
// The race dashboard (src/hud/dash.ts): Cockpit on desktop, Visor on touch devices and small windows.
const dash = createDash(app, {
  itemIcon: (item) => itemsView.iconUrl(item),
  itemName: (item) => ITEM_LABELS[item] ?? '',
});
/** The minimap beside the dashboard (src/hud/minimap.ts; owner, 2026-11-29). */
const minimap = createMinimap(app, dash);
/** Where each kart is drawn this frame, for the minimap (kept, not rebuilt every frame). */
const mapKarts: MapKart[] = [];
/** Gaps between karts and the player's lap delta, for the dashboard (noted after every tick). */
const raceTimeline = new RaceTimeline(),
  lapSplits = new LapSplits();
/** False until the session exists: graphics quality is applied before it does, and the dashboard's settings need it. */
let dashReady = false;
let guestDash: DashSettings = defaultDash();
const loading = new LoadingScreen(app, import.meta.env.BASE_URL + 'ui/suikart-wordmark.webp');
// A track load that stops moving (2026-11-30: a new tester's phone sat on LOADING TRACK for minutes, with no error and
// no way back to the menus) gets a way out: reload, or reload on Low graphics, which is lighter on a phone. It is logged
// with the step it stopped on, so the triage page shows where phones get stuck. Reloading is the only sure way out: a
// stalled step cannot be called off, and the next load would wait behind it.
let loadStep = 'download',
  loadTrack: string | null = null,
  loadBegan = 0;
/** Where the last track load's time went (set by setTrack), sent with the visit log's `ready` event. */
let loadSummary: string | null = null;
/** Seconds the player waited on the GET READY card before this race (loadAndRace), sent with its `race` event. */
let getReadySecs: number | null = null;
loading.onStall = (_stage, progress) => {
  visitEvent('stall', {
    track: loadTrack,
    detail: loadStep,
    n: Math.round(progress * 100),
    secs: (performance.now() - loadBegan) / 1000,
  });
  const low = quality === 'low';
  loading.stuck(
    low
      ? 'This track has stopped loading. Reloading the game usually gets it going.'
      : 'This track has stopped loading on this device. Try again, or try Low graphics, which is lighter on phones.',
    [
      ...(low
        ? []
        : [
            {
              label: 'Low graphics',
              icon: 'refresh' as const,
              gold: true,
              run: () => {
                saveQuality('low');
                location.reload();
              },
            },
          ]),
      { label: 'Try again', icon: 'again' as const, gold: low, run: () => location.reload() },
    ],
  );
};
const scene = new THREE.Scene();
const itemsView = createItemsView(scene);
/** What an item that hits the player does to the player's view (water on the glass, ink, and so on). */
const screenFx = createScreenFx();
const effects = new KartEffects(scene);
const boostFlames = new BoostFlames();
// Sound: engine, drift, boosts, hazards and one looping song per track.
/**
 * The track files, kart files and sounds kept on this device between visits, in the browser's Cache Storage
 * (src/trackDownloads.ts says why the browser's own cache is not relied on). Best effort throughout: a browser without the storage, one that refuses
 * it, or one that does not answer within two seconds simply has no kept copies, and the file is downloaded.
 */
const keptFiles: KeptFiles = (() => {
  const VERSION_HEADER = 'x-suikart-version',
    KEPT_FILE_MAX = 3 * 1048576;
  const soon = <T>(p: Promise<T>) =>
    Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('storage is not answering')), 2000))]);
  let store: Promise<Cache | null> | null = null;
  const open = () =>
    (store ??= (async () => {
      try {
        const cache = await soon(caches.open('suikart-track-files'));
        // Copies of track and kart files the game no longer has (a prop replaced or renamed) are dropped. Sounds stay:
        // each is checked against the audio manifest's version when it is read.
        const sounds = import.meta.env.BASE_URL + 'audio/';
        void cache
          .keys()
          .then((kept) => {
            for (const k of kept) {
              const path = new URL(k.url).pathname;
              if (!path.startsWith(sounds) && !trackDownloads.has(path)) void cache.delete(k);
            }
          })
          .catch(() => {});
        return cache;
      } catch {
        return null;
      }
    })());
  return {
    async get(url, version) {
      try {
        const cache = await open(),
          hit = cache ? await soon(cache.match(url)) : undefined;
        if (!hit || hit.headers.get(VERSION_HEADER) !== String(version)) return null;
        return await soon(hit.blob());
      } catch {
        return null;
      }
    },
    put(url, version, blob) {
      // Phone-sized files only: a track's art, the karts' phone copies, far-away copies and race wheels, and the sounds
      // and songs (2.5 MB at most). The full kart models a computer shows are 2 to 12 MB each, and a computer's own
      // cache keeps those.
      if (blob.size > KEPT_FILE_MAX) return;
      void open()
        .then((cache) =>
          cache?.put(
            url,
            new Response(blob, { headers: { 'content-type': blob.type, [VERSION_HEADER]: String(version) } }),
          ),
        )
        .catch(() => {});
    },
  };
})();
const audio = new GameAudio(import.meta.env.BASE_URL, keptFiles);
// Until his clips are in this build he stays hidden: no lobby switch, no Commentator rows in the speaker panel.
const booth = new Booth(audio.core, import.meta.env.BASE_URL, () => document.body.classList.add('reg-ready'));
let soloReg: ReturnType<(typeof import('./commentary/devReg.ts'))['devReg']> | null = null;
if (showcase || import.meta.env.DEV) {
  const p = showcase ? '' : params.get('reg');
  if (p !== null)
    void import('./commentary/devReg.ts')
      .then((m) => {
        soloReg = m.devReg(booth, p);
      })
      .catch((err) => console.warn('Commentary unavailable', err));
}
// switches and his clip of the player's username from the site (a guest gets him too, without a name).
let cupReg: import('./commentary/cupReg.ts').CupReg | null = null;
let cupRegInfo: import('./commentary/cupReg.ts').CupRegInfo = { off: false };
let cupRegLoad: Promise<void> | null = null;
function prepCupReg(): Promise<void> {
  const info = Promise.resolve();
  cupRegLoad ??= import('./commentary/cupReg.ts').then((m) => {
    cupReg ??= m.cupReg(booth, regSaidInCup);
  });
  return Promise.all([info, cupRegLoad]).then(() => {});
}
/** The nightly lines Reg said about the player in a cup race: the site marks them heard (best effort). */
function regSaidInCup(_ids: string[]) {}
function cupDoneForReg(_run: CupRun) {}
/** A cup race's opening shot has started: Reg's hello, over the shot and the countdown. */
function startCupReg() {
  const run = cupRun;
  if (!cupReg || !run || !cupRace || cupRegInfo.off || !booth.ready) return;
  const p = session.profile;
  cupReg.start(
    race,
    {
      ...(p?.identity.name ? { name: p.identity.name } : {}),
      ...(p?.look.plate ? { tag: p.look.plate } : {}),
      ...(cupRegInfo.nk ? { nk: cupRegInfo.nk } : {}),
      ...(cupRegInfo.nv ? { nv: cupRegInfo.nv } : {}),
    },
    run,
    p ? (p.record.cups[run.cup] ?? null) : null,
    cupRegInfo,
    introLeft + COUNTDOWN_SECONDS,
  );
}
mountAudioUi(audio.core);
mountAudioToggles(audio.core, $('panel'));
const showLockedKarts = mountLockedKarts($('panel'));
scene.background = new THREE.Color(0x65d5ee);
scene.fog = new THREE.Fog(0x8bdce9, 115, 245);
const camera = new THREE.PerspectiveCamera(64, innerWidth / innerHeight, 0.1, 350);
/** How the chase camera frames this window's shape (an upright phone is wider-angled, higher and further back). */
let classFov = 64,
  rig: ViewRig = viewRig(innerWidth / innerHeight, classFov),
  rigOverride: Partial<ViewRig> | null = null;
/** Fit the camera to the window and the race's speed class. */
function applyCameraRig() {
  camera.aspect = innerWidth / innerHeight;
  rig = { ...viewRig(camera.aspect, classFov), ...rigOverride };
  camera.fov = rig.fov;
  camera.updateProjectionMatrix();
  document.body.classList.toggle('race-upright', rig.upright >= 0.5);
}
applyCameraRig();
// Probe the GPU on a throwaway context so the starting quality (and MSAA, which can only be chosen when the
// renderer is created) are known up front. Low skips MSAA; switching to/from Low applies it on the next load.
{
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2') ?? probe.getContext('webgl');
  setWeakGpuHint(isWeakGpu(gl), gpuName(gl));
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
}
let quality: Quality = loadQuality();
const renderer = new THREE.WebGLRenderer({
  antialias: quality !== 'low',
  powerPreference: 'high-performance',
  preserveDrawingBuffer: AUTOMATION,
});
renderer.setPixelRatio(pixelRatioFor(quality, devicePixelRatio));
const frameWatch = new FrameWatch();
/** Adaptive resolution inside the quality's pixel ratio. */
const resolution = new ResolutionGovernor();
let menuRenderWait = 0;
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.24;
renderer.shadowMap.enabled = false;
renderer.localClippingEnabled = true; // Coral City clam hinge split
app.prepend(renderer.domElement);
type TrackId = 'coral' | 'downpour' | 'fiftyfun' | 'snofi';
type TrackEntry = { def: TrackDef; title: string; intro: string; build: () => Promise<TrackWorld> };
/** Each track's art folder in public/ (the folders scripts/track-files.mjs lists). */
const TRACK_FOLDER: Record<TrackId, keyof typeof TRACK_FILES> = {
  coral: 'coral-city',
  downpour: 'downpour',
  fiftyfun: 'area-fifty-fun',
  snofi: 'alpine',
};
// A track's files are fetched as plain downloads before its build, and ahead of time while the player is in the menus
// (src/trackDownloads.ts). Every three.js loader asks here first, so the build reads what has arrived from memory; and
// the tracks' "is this optional prop there?" is answered from the list, not by asking the site.
const trackDownloads = createTrackDownloads(TRACK_FILES, {
  base: import.meta.env.BASE_URL,
  fetch: (url, init) => fetch(url, init),
  objectUrl: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
  kept: keptFiles,
});
THREE.DefaultLoadingManager.setURLModifier((url) => trackDownloads.resolve(url));
setKnownFiles((url) => trackDownloads.has(url));
// Kart models come the same way, one file at a time: kept on the device, and tried again when a download fails.
setModelSource(async (url) => {
  await trackDownloads.one(url);
  return () => trackDownloads.drop(url);
});
/**
 * Start fetching a track's files before anyone waits on them: the track the track screen shows, or the one the results
 * lead on to. Not for the track already built, and not for a browser that has been asked to save data.
 */
function fetchTrackAhead(id: TrackId | null | undefined) {
  if (!id || AUTOMATION || (id === activeTrack && world)) return;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  trackDownloads.ahead(TRACK_FOLDER[id]);
}
/**
 * Which track files the browser served from its own cache instead of the network. A second visit should find them all
 * there; the visit log's `ready` event carries the share, which shows whether a wallet's in-app browser keeps them.
 */
const cachedTrackFiles = new Set<string>();
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      const url = e.name.startsWith(location.origin) ? e.name.slice(location.origin.length) : e.name;
      if (trackDownloads.has(url) && e.encodedBodySize > 0 && e.transferSize < e.encodedBodySize)
        cachedTrackFiles.add(url);
    }
  }).observe({ type: 'resource', buffered: true });
} catch {
  /* no resource timings in this browser: the share reads 0 */
}
/** The share of a track's files that came from the browser's cache, 0 to 100. */
const cachedShare = (folder: keyof typeof TRACK_FILES) => {
  const files = Object.keys(TRACK_FILES[folder]),
    at = import.meta.env.BASE_URL + folder + '/';
  return Math.round((100 * files.filter((f) => cachedTrackFiles.has(at + f)).length) / Math.max(files.length, 1));
};
const TRACKS: Record<TrackId, TrackEntry> = {
  coral: {
    def: CORAL_CITY_TRACK,
    title: 'CORAL CITY CIRCUIT',
    intro: 'Coral City Circuit · 3 laps<br>Hit the tidal boost strips; dodge urchins, clam gates and jellyfish.',
    build: async () => {
      const { buildCoralCity } = await import('./tracks/coralCity/index.ts');
      const mobile = matchMedia('(pointer: coarse)').matches;
      return buildCoralCity(renderer, { cullDistance: mobile ? 180 : 210 });
    },
  },
  downpour: {
    def: DOWNPOUR_TRACK,
    title: 'DOWNPOUR DRIFT',
    intro:
      'Downpour Drift · 3 laps<br>Orange means pay attention: the risky sky-aqueduct High Road, cross-traffic drones, the slick puddles.',
    build: async () => {
      const { buildDownpour } = await import('./tracks/downpour/index.ts');
      return buildDownpour(renderer);
    },
  },
  fiftyfun: {
    def: FIFTYFUN_TRACK,
    title: 'AREA FIFTY-FUN',
    intro:
      'Area Fifty-Fun · 3 laps<br>Through the gift shop, down to the secret base: watch the alien doorways, the door signals, the glowing ring and the spill signs.',
    build: async () => {
      const { buildFiftyFun } = await import('./tracks/fiftyfun/index.ts');
      return buildFiftyFun(renderer);
    },
  },
  snofi: {
    def: SNOFI_TRACK,
    title: 'SNO-FI SUMMIT',
    intro:
      'Sno-Fi Summit · 3 laps<br>Ride the Magic Carpet up the Horn, then pick: the Ski Jump (fast, no rails) or the Corkscrew. Watch the teetering snowballs, the runaway bobsled, the sheen sweeping the lake, the creaking Snow Hopper, and the icicles: one drops from each arch with no warning. The big drift at the end of the straight is not a drift. Once he is up, a shadow spreading on the road means Lofi the Yeti is about to step there. The blizzard hits on the last lap.',
    build: async () => {
      const { buildAlpine } = await import('./tracks/alpine/index.ts');
      return buildAlpine(renderer);
    },
  },
};
/** Null until a track has been built on demand. Only one world is kept in memory. */
let activeTrack: TrackId | null = null,
  activeTrackDef: TrackDef = CORAL_CITY_TRACK;
let world: TrackWorld | null = null,
  worldLoading: Promise<void> | null = null;
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
/** Prepare a freshly built world off the critical frame. Without this, the first render after a track build
 * compiled every shader and uploaded every geometry buffer and texture in one frame (the multi-second freeze
 * between Track and Car select). Shaders compile in parallel (KHR_parallel_shader_compile); textures and buffers
 * upload in small per-frame batches, so the menu keeps animating. Warming the whole world also covers props that start
 * off-screen, so they no longer hitch the first time they come into view mid-race. */
const WARM_LAYER = 31;
type Progress = (fraction: number) => void;
/** Milliseconds each step of a warm-up took (for the visit log's `ready` event). */
type WarmTimes = { shaders: number; textures: number; buffers: number };
/**
 * Milliseconds of warm-up work done per frame before letting a frame be drawn. Behind a loading card nothing moves but
 * the card's bar, so the warm-up takes most of each frame there (2026-12-02: at 8 ms a frame a 60 Hz phone spent half
 * of every frame waiting, which doubled the textures and buffers steps). Anywhere else (an online game's lobby) it
 * keeps to 8 ms so the menus keep animating.
 */
const warmBudget = () => (loading.visible ? 24 : 8);
async function warmScene(group: THREE.Object3D | null, onProgress?: Progress): Promise<WarmTimes> {
  const times: WarmTimes = { shaders: 0, textures: 0, buffers: 0 },
    budget = warmBudget();
  let mark = performance.now();
  const lap = () => {
    const now = performance.now(),
      ms = now - mark;
    mark = now;
    return ms;
  };
  // Staging scene = the future live scene: the new world (if any) plus everything already in the scene (karts,
  // effects), with the current fog/environment. Every track keeps its lights inside its group, so the programs
  // compiled here are exactly the ones the race will use (a fog change also recompiles the karts' shaders).
  // Meanwhile the live scene shows only its background colour, hidden behind the loading screen.
  const staging = new THREE.Scene();
  staging.fog = scene.fog;
  staging.environment = scene.environment;
  staging.background = null;
  const resident = [...scene.children];
  for (const o of resident) staging.add(o);
  if (group) staging.add(group);
  // Hidden objects (race wheels and LODs while in the menu, effects that switch on mid-race) are drawn too, so
  // nothing uploads for the first time when the race starts.
  const hidden: THREE.Object3D[] = [];
  staging.traverse((o) => {
    if (!o.visible) {
      hidden.push(o);
      o.visible = true;
    }
  });
  const drawables: THREE.Object3D[] = [],
    culled: boolean[] = [];
  try {
    onProgress?.(0);
    loadStep = 'shaders';
    await compileSafely(renderer, staging, camera);
    // The same shaders as screen effects draw them (into a texture, not tone mapped): without this the first item
    // hit (ink, short circuit, whirlpool, bubble, backwash) compiled everything in view and the race froze for a moment.
    const fxTarget = screenFx.warmTarget(renderer);
    {
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(fxTarget);
      const compiling = compileSafely(renderer, staging, camera);
      renderer.setRenderTarget(prev);
      await compiling;
    }
    times.shaders = lap();
    onProgress?.(0.2);
    loadStep = 'textures';
    // Textures (material maps and ones held in shader uniforms) upload one at a time within a per-frame budget:
    // a single large texture is the most expensive upload, so they must not bunch up in one draw batch.
    const textures = new Set<THREE.Texture>();
    const collect = (v: unknown) => {
      if (
        v instanceof THREE.Texture &&
        !(v as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture
      )
        textures.add(v);
    };
    staging.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mat) return;
      for (const m of Array.isArray(mat) ? mat : [mat]) {
        for (const v of Object.values(m)) collect(v);
        const uniforms = (m as THREE.ShaderMaterial).uniforms;
        if (uniforms) for (const u of Object.values(uniforms)) collect(u?.value);
      }
    });
    let t0 = performance.now(),
      n = 0;
    for (const tex of textures) {
      if (performance.now() - t0 > budget) {
        onProgress?.(0.2 + (0.4 * n) / textures.size);
        await nextFrame();
        t0 = performance.now();
      }
      renderer.initTexture(tex);
      n++;
    }
    times.textures = lap();
    onProgress?.(0.6);
    loadStep = 'buffers';
    // Geometry buffers only upload on a real draw, so draw the world in small batches into a 1×1 scissor: the GPU
    // uploads every buffer but rasterizes almost nothing.
    const warmCam = camera.clone();
    warmCam.layers.set(WARM_LAYER);
    staging.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(WARM_LAYER);
      else if (
        (o as THREE.Mesh).isMesh ||
        (o as THREE.Points).isPoints ||
        (o as THREE.Line).isLine ||
        (o as THREE.Sprite).isSprite
      ) {
        drawables.push(o);
        culled.push(o.frustumCulled);
        o.frustumCulled = false;
      }
    });
    const scissor = renderer.getScissor(new THREE.Vector4()),
      scissorTest = renderer.getScissorTest();
    let i = 0,
      batch = 16;
    while (i < drawables.length) {
      await nextFrame();
      t0 = performance.now();
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 1, 1);
      try {
        while (i < drawables.length && performance.now() - t0 < budget) {
          const end = Math.min(drawables.length, i + batch),
            b0 = performance.now();
          for (let j = i; j < end; j++) drawables[j].layers.enable(WARM_LAYER);
          renderer.render(staging, warmCam);
          // And once into the screen effects' texture: many drivers only finish a shader the first time it draws, so
          // compiling alone still left the first hit to stall (measured 400 ms on the first ink frame).
          fxTarget.scissor.set(0, 0, 1, 1);
          fxTarget.scissorTest = true;
          renderer.setRenderTarget(fxTarget);
          renderer.render(staging, warmCam);
          renderer.setRenderTarget(null);
          fxTarget.scissorTest = false;
          fxTarget.scissor.set(0, 0, fxTarget.width, fxTarget.height);
          for (let j = i; j < end; j++) drawables[j].layers.disable(WARM_LAYER);
          if (performance.now() - b0 < 3) batch = Math.min(batch * 2, 128);
          i = end;
        }
      } finally {
        renderer.setScissor(scissor);
        renderer.setScissorTest(scissorTest);
      }
      onProgress?.(0.6 + (0.4 * i) / drawables.length);
    }
    times.buffers = lap();
  } finally {
    drawables.forEach((o, k) => {
      o.frustumCulled = culled[k];
      o.layers.disable(WARM_LAYER);
    });
    for (const o of hidden) o.visible = false;
    staging.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.disable(WARM_LAYER);
    });
    if (group) staging.remove(group);
    for (const o of resident) scene.add(o);
  }
  return times;
}
/** Build a track on demand and make it the rendered scene + sim track (the previous world is freed). */
async function setTrack(id: TrackId, onProgress?: (fraction: number, stage: string) => void) {
  while (worldLoading) await worldLoading;
  if (id === activeTrack && world) return;
  worldLoading = (async () => {
    // Let the loading screen paint before anything else.
    onProgress?.(0.04, 'Downloading track');
    loadStep = 'download';
    await nextFrame();
    await nextFrame();
    // The track's models and pictures first, as plain downloads (6 to 14 MB; src/trackDownloads.ts). On a slow phone
    // connection this is most of the wait (2026-11-30, a tester on Slush: minutes on this card), so the bar counts the
    // megabytes in. Whatever arrived while the player was in the menus is already here.
    const folder = TRACK_FOLDER[id],
      began = performance.now(),
      ahead = trackDownloads.progress(folder);
    const mb = (bytes: number) => (bytes / 1048576).toFixed(1);
    await trackDownloads.all(folder, (p) =>
      onProgress?.(
        0.04 + (0.36 * p.bytes) / Math.max(p.total, 1),
        'Downloading track · ' + mb(p.bytes) + ' of ' + mb(p.total) + ' MB',
      ),
    );
    const downloaded = performance.now(),
      from = trackDownloads.sources(folder),
      files = trackDownloads.progress(folder).of;
    onProgress?.(0.4, 'Building track');
    loadStep = 'build';
    await nextFrame();
    let next: TrackWorld,
      built = 0,
      pictures = 0;
    try {
      next = await TRACKS[id].build();
      built = performance.now();
      onProgress?.(0.45, 'Preparing graphics');
      await nextFrame();
      if (world) {
        scene.remove(world.group);
        world.dispose();
        freeGpu(world.group);
        world = null;
      }
      scene.background = new THREE.Color(0x65d5ee);
      scene.fog = null;
      next.applyToScene(scene);
      // Every picture in before the size cap and the warm-up (TextureLoader.load() fills them in later).
      loadStep = 'pictures';
      pictures = performance.now();
      await texturesLoaded(next.group);
      pictures = performance.now() - pictures;
    } finally {
      // The build has read every file (or has failed): the copies held in memory can go.
      trackDownloads.release(folder);
    }
    // Phones and tablets: large track textures are shrunk before upload (the world's own textures only).
    let shrink = performance.now();
    {
      const cap = trackTextureCap(quality);
      loadStep = 'shrink';
      if (cap) await capTextures(next.group, cap);
    }
    shrink = performance.now() - shrink;
    const warm = await warmScene(next.group, (f) => onProgress?.(0.45 + 0.55 * f, 'Preparing graphics'));
    scene.add(next.group);
    // Where this load's time went, for the visit log's `ready` event (shared/progression/visits.ts, VISIT_READY_DETAIL).
    const secs = (ms: number) => Math.min(9999, ms / 1000).toFixed(1);
    loadSummary =
      `dl=${secs(downloaded - began)};mb=${mb(from.downloaded)};` +
      `pre=${Math.round((100 * ahead.bytes) / Math.max(ahead.total, 1))};` +
      `kept=${Math.round((100 * from.kept) / Math.max(files, 1))};cache=${cachedShare(folder)};` +
      `build=${secs(built - downloaded)};warm=${secs(performance.now() - built)};` +
      `pics=${secs(pictures)};shrink=${secs(shrink)};shaders=${secs(warm.shaders)};` +
      `tex=${secs(warm.textures)};bufs=${secs(warm.buffers)}`;
    world = next;
    activeTrack = id;
    activeTrackDef = TRACKS[id].def;
    void audio.setTrack(id);
    // START is dull while a track builds; whoever asked for the track, it comes back once the build is over.
  })().finally(() => {
    worldLoading = null;
    updateStartButton();
  });
  await worldLoading;
  if (!world) return;
  camera.far = 1700;
  camera.updateProjectionMatrix();
  reset();
  if (import.meta.env.DEV) (window as unknown as { __suikart?: unknown }).__suikart = debugHooks;
}
const trackIntro = () => TRACKS[activeTrack ?? 'coral'].intro;
// Render-side kart: THREE objects plus purely visual animation state. All
// gameplay state lives in the shared simulation (race.karts[i] <-> karts[i]).
type Kart = {
  group: THREE.Group;
  spec: KartSpec;
  body: THREE.Group;
  wheels: THREE.Object3D[];
  driver: KartDriver;
  /** Which picture the driver's head shows now (so it is loaded only when it changes). */
  driverPic?: string;
  /** Interpolated yaw currently shown on screen. */
  yaw: number;
  /** Sim pose at the previous tick, for render interpolation. */
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  landingTime: number;
  landingForce: number;
  /** Urchin stuck to the kart (visual only; the sim owns race.karts[i].stuck). */
  burr?: THREE.Group;
  /** Stuck by a sticky surface (goo): slowed, but no urchin drawn on the kart. */
  surfaceStuck?: boolean;
  /** Squashed flat (the sim owns race.karts[i].squashed): seconds it has lain flat, and seconds since it popped back up; -1 = not. */
  flatFor: number;
  popFor: number;
  /** Where the rear tyres sit in the kart's own space (x to its right, z forward), for drift sparks; `of`: the wheels it was read from. */
  rear?: { lx: number; lz: number; rx: number; rz: number; of: THREE.Object3D | undefined };
};
// Production models are loaded from the six GLBs; do NOT create legacy
// placeholder geometry. No old-style kart should flash before loading finishes.
// Soft contact shadow under every kart (playtest 2026-11-06: karts looked like they hovered).
// One shared texture and material, a single quad per kart, no shadow maps.
const contactShadowMat = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  r.addColorStop(0, 'rgba(0,0,0,0.85)');
  r.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
    fog: true,
  });
})();
const contactShadowGeo = new THREE.PlaneGeometry(2.3, 3.4).rotateX(-Math.PI / 2);
function makeKart(spec: KartSpec): Kart {
  const group = new THREE.Group(),
    body = new THREE.Group();
  group.add(body);
  // The driver is not a child of the body: the body's children are the kart model, swapped for LODs and lite copies.
  const driver = new KartDriver(spec.id);
  group.add(driver.group);
  const shadow = new THREE.Mesh(contactShadowGeo, contactShadowMat.clone());
  shadow.name = 'contact-shadow';
  shadow.position.y = 0.05;
  shadow.renderOrder = 1;
  group.add(shadow);
  scene.add(group);
  boostFlames.attach(group);
  return {
    group,
    spec,
    body,
    driver,
    wheels: [],
    yaw: 0,
    prevX: 0,
    prevY: 0,
    prevZ: 0,
    prevYaw: 0,
    landingTime: LANDING_SUSPENSION_DURATION,
    landingForce: 0,
    flatFor: -1,
    popFor: -1,
  };
}
let burrParts: { geo: THREE.BufferGeometry[]; mat: THREE.Material[] } | null = null;
/** A small spiky urchin that clings to a kart while the sim's `stuck` timer runs. */
function makeBurr(): THREE.Group {
  if (!burrParts) {
    const spike = new THREE.ConeGeometry(0.07, 0.55, 5).translate(0, 0.45, 0);
    burrParts = {
      geo: [new THREE.IcosahedronGeometry(0.4, 1), spike],
      mat: [
        new THREE.MeshStandardMaterial({ color: 0x3a1f6e, roughness: 0.5 }),
        new THREE.MeshStandardMaterial({ color: 0x8a3cff, emissive: 0x6a22d0, emissiveIntensity: 0.6, roughness: 0.4 }),
      ],
    };
  }
  const g = new THREE.Group();
  g.add(new THREE.Mesh(burrParts.geo[0], burrParts.mat[0]));
  const n = 18;
  for (let i = 0; i < n; i++) {
    const yy = 1 - (i / (n - 1)) * 2,
      rr = Math.sqrt(Math.max(0, 1 - yy * yy)),
      th = i * 2.399963;
    const dir = new THREE.Vector3(Math.cos(th) * rr, yy, Math.sin(th) * rr);
    const m = new THREE.Mesh(burrParts.geo[1], burrParts.mat[1]);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.add(m);
  }
  g.position.set(0.45, 1.25, -0.5);
  return g;
}
/** Every kart in the game (the six starters, then the Single Player unlocks), each with its own 3D slot. */
const garage = KARTS.map(makeKart);
/** A race field is six karts: every track's grid has six slots. */
const FIELD_SIZE = 6;
const isStarter = (k: Kart) => STARTER_KART_IDS.includes(k.spec.id);
const karts: Kart[] = [];
/** The kart picked on the kart screen. A locked one can be looked at but not raced. */
let myKart: Kart = garage[0];
function setField(list: readonly Kart[]) {
  karts.length = 0;
  karts.push(...list);
  for (const k of garage) k.group.visible = karts.includes(k);
}
/** Offline: the player's kart and five starters (one of the six sits out, at random, when the player drives an unlock). */
function offlineField(me: Kart): Kart[] {
  const cpus = garage.filter((k) => k !== me && isStarter(k));
  while (cpus.length > FIELD_SIZE - 1) cpus.splice(Math.floor(Math.random() * cpus.length), 1);
  return [me, ...cpus];
}
setField(offlineField(myKart));
let cameraKart = 0;
const player = () => karts[cameraKart];
// The authoritative race state. Sim kart index i is karts[i] here; index 0
// is the human driver.
let race: RaceState;
// DEV ONLY multiplayer hook; null in production builds and in single-player play.
let netRace: NetRace | null = null;
const devMpTarget = devMpParams();
const playerState = () => race.karts[0];
// Second small WebGL renderer displays the actual selected kart model, not a flat placeholder.
const previewScene = new THREE.Scene();
// Transparent showroom canvas reveals the glossy water-glass backdrop under
// the actual 3D vehicle and allows true transparent thumbnail captures.
previewScene.background = null;
previewScene.add(new THREE.HemisphereLight(0xffffff, 0x385d80, 2.25));
// No oversized showroom pedestal: the actual kart, not a platform,
// should occupy the available viewer area.
const previewFill = new THREE.DirectionalLight(0x74ecff, 1.8);
previewFill.position.set(5, 3, -4);
previewScene.add(previewFill);
const previewSun = new THREE.DirectionalLight(0xffe3a2, 2.8);
previewSun.position.set(-3, 8, 7);
previewScene.add(previewSun);
// Dynamic showroom framing: every imported kart fills the viewer without
// clipping when its body rotates, regardless of its source model dimensions.
const previewCamera = new THREE.PerspectiveCamera(38, 2.8, 0.1, 80);
// A lower three-quarter view shows more body and less empty space above it.
const previewDirection = new THREE.Vector3(0.78, 0.24, 1).normalize();
const previewRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), previewDirection).normalize();
const previewUp = new THREE.Vector3().crossVectors(previewDirection, previewRight).normalize();
const previewLookAt = new THREE.Vector3(0, 1, 0);
let previewDistance = 5;
// The fit below walks every mesh of the kart (Box3 + 8 corners per mesh). The kart only rotates about Y,
// so the fit barely changes between frames: reuse the last fit until the turn has moved enough to matter.
let previewFit: { angle: number; center: THREE.Vector3; needed: number } | null = null;
const PREVIEW_FIT_STEP = 0.05; // radians of turn before the fit is recomputed
function framePreview(dt = 0, snap = false, fitEntireModel = false) {
  if (!previewModel) return;
  const angle = previewModel.rotation.y;
  let center: THREE.Vector3, needed: number;
  if (!snap && previewFit && Math.abs(angle - previewFit.angle) < PREVIEW_FIT_STEP) {
    center = previewFit.center;
    needed = previewFit.needed;
  } else {
    previewModel.updateMatrixWorld(true);
    // Fit the actual submeshes, NOT the inflated eight corners of the entire
    // kart's rotating axis-aligned bounding box (which caused the tiny preview).
    const bounds = new THREE.Box3().setFromObject(previewModel);
    if (bounds.isEmpty()) return;
    center = bounds.getCenter(new THREE.Vector3());
    const tanY = Math.tan(THREE.MathUtils.degToRad(previewCamera.fov) * 0.5);
    const tanX = tanY * previewCamera.aspect;
    const corner = new THREE.Vector3(),
      offset = new THREE.Vector3();
    needed = 1.4;
    previewModel.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const geometry = object.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      if (!box) return;
      for (const x of [box.min.x, box.max.x])
        for (const y of [box.min.y, box.max.y])
          for (const z of [box.min.z, box.max.z]) {
            corner.set(x, y, z).applyMatrix4(object.matrixWorld);
            offset.copy(corner).sub(center);
            const depth = offset.dot(previewDirection);
            needed = Math.max(
              needed,
              depth + Math.abs(offset.dot(previewUp)) / (tanY * 0.95),
              depth + Math.abs(offset.dot(previewRight)) / (tanX * 0.95),
            );
          }
    });
    previewFit = { angle, center, needed };
  }
  // Keep the showroom close-up, but capture icons at the full fitted distance.
  // `needed` already reserves a 5% margin for the outline edge detector.
  const desiredDistance = Math.max(2.1, needed * (fitEntireModel ? 1 : 0.88));
  previewDistance = snap ? desiredDistance : THREE.MathUtils.damp(previewDistance, desiredDistance, 9, dt);
  previewLookAt.lerp(center, snap ? 1 : 1 - Math.exp(-10 * dt));
  previewCamera.position.copy(previewLookAt).addScaledVector(previewDirection, previewDistance);
  previewCamera.lookAt(previewLookAt);
}
const previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
previewRenderer.setPixelRatio(Math.min(devicePixelRatio, 2.5));
previewRenderer.outputColorSpace = THREE.SRGBColorSpace;
previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
previewRenderer.toneMappingExposure = 1.35;
$('kart-preview').appendChild(previewRenderer.domElement);
let previewModel: THREE.Group | null = null;
const kartIconCache = new Map<string, string>();
const kartAvatarCache = new Map<string, string>();
// The showroom's bright sky light washes near-black rubber out to grey. Showroom
// clones get darker copies of the tire materials (race karts keep the originals).
const showroomRubber = new WeakMap<THREE.Material, THREE.Material>();
function showroomTires<T extends THREE.Object3D>(model: T): T {
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    let inWheel = false;
    for (let p: THREE.Object3D | null = o; p && !inWheel; p = p.parent) inWheel = /^wheel_/.test(p.name);
    if (!inWheel) return;
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (!m || Array.isArray(m) || !m.isMeshStandardMaterial || m.metalness > 0.15 || m.roughness < 0.6) return;
    let dark = showroomRubber.get(m);
    if (!dark) {
      const c = m.clone();
      c.color.multiplyScalar(0.45);
      c.roughness = Math.min(1, m.roughness + 0.12);
      dark = c;
      showroomRubber.set(m, c);
    }
    mesh.material = dark;
  });
  return model;
}
function refreshPreview() {
  if (previewModel) previewScene.remove(previewModel);
  const secret = !kartOpen(player().spec.id);
  $('kart-preview').classList.toggle('kart-secret', secret);
  if (secret) {
    previewModel = null;
    $('kart-preview-loading').textContent = '🔒';
    $('kart-preview-loading').hidden = false;
    return;
  }
  $('kart-preview-loading').textContent = 'Loading 3D kart…';
  // No temporary procedural art. While a GLB is loading the viewer shows
  // its loading status, not the retired old kart silhouette.
  if (!player().body.children.length) {
    previewModel = null;
    $('kart-preview-loading').hidden = false;
    return;
  }
  previewModel = showroomTires(player().body.clone(true));
  previewModel.position.set(0, 0, 0);
  previewModel.rotation.set(0, 0, 0);
  previewScene.add(previewModel);
  $('kart-preview-loading').hidden = true;
  framePreview(0, true);
}
function resizePreview() {
  const viewport = $('kart-preview');
  // The car selector is hidden while the player visits Landing or Track.
  // Never shrink the canvas to a 160×90 fallback when its parent is hidden:
  // that tiny framebuffer was being stretched across the entire showroom.
  if (!viewport.isConnected || !viewport.getClientRects().length) return;
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  if (width < 100 || height < 60) return;
  previewCamera.aspect = width / height;
  previewCamera.updateProjectionMatrix();
  // Render a high-resolution showroom even on a 1× DPR desktop display.
  const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 2), 2.5);
  // setPixelRatio/setSize reallocate the drawing buffer even when nothing changed, and this runs several times
  // per Car-screen reveal (showStep, its rAF, the ResizeObserver): only touch the canvas when the size differs.
  const key = width + 'x' + height + '@' + ratio;
  if (key !== previewSizeKey) {
    previewSizeKey = key;
    previewRenderer.setPixelRatio(ratio);
    previewRenderer.setSize(width, height, false);
  }
  framePreview(0, true);
}
let previewSizeKey = '';
// Render actual model thumbnails, not generic vehicle icons. All six share the
// EXISTING showroom WebGL context (no extra contexts on mobile). Captures are
// taken once after the GLBs finish loading and cached through selection changes.
/** Kart pictures for the kart screen, avatars and results: every loaded kart, or just `only` (a kart loaded later). */
function captureKartIcons(only?: readonly Kart[]) {
  const snapshotWidth = 184,
    snapshotHeight = 112;
  // Thumbnail capture must not leave the showroom at 184×112 pixels.
  const showroomPixelRatio = Math.min(Math.max(window.devicePixelRatio || 1, 2), 2.5);
  if (previewModel) previewScene.remove(previewModel);
  previewModel = null;
  for (const kart of only ?? garage) {
    if (!kart.body.children.length) continue;
    const model = showroomTires(kart.body.clone(true));
    model.position.set(0, 0, 0);
    model.rotation.set(0, 0, 0);
    previewScene.add(model);
    previewModel = model;
    previewRenderer.setSize(snapshotWidth, snapshotHeight, false);
    previewCamera.aspect = snapshotWidth / snapshotHeight;
    previewCamera.updateProjectionMatrix();
    // Fit every wheel and body detail before extracting the outline. The
    // transparent crop below removes excess space without cutting off geometry.
    framePreview(0, true, true);
    previewCamera.updateMatrixWorld();
    previewRenderer.render(previewScene, previewCamera);
    try {
      kartIconCache.set(kart.spec.id, createCyanOutline(previewRenderer.domElement));
    } catch (err) {
      console.warn('Could not capture kart thumbnail for', kart.spec.id, err);
    }
    // The square avatar: a larger, near-square render so the trim keeps detail.
    try {
      previewRenderer.setSize(300, 240, false);
      previewCamera.aspect = 300 / 240;
      previewCamera.updateProjectionMatrix();
      framePreview(0, true, true);
      previewCamera.updateMatrixWorld();
      previewRenderer.render(previewScene, previewCamera);
      kartAvatarCache.set(kart.spec.id, kartAvatar(previewRenderer.domElement, kart.spec.id));
    } catch (err) {
      console.warn('Could not capture kart avatar for', kart.spec.id, err);
    }
    previewScene.remove(model);
  }
  previewModel = null;
  previewRenderer.setPixelRatio(showroomPixelRatio);
  previewSizeKey = ''; // the snapshot size above replaced the showroom size; let resizePreview restore it
  renderKartSelection();
  refreshPreview();
  resizePreview();
}
function selectKart(id: string) {
  if (running) return;
  // A cup keeps the kart it started with.
  if (cupPending && cupRun?.cup === cupPending && cupRun.field[0] !== id) return;
  const picked = garage.find((k) => k.spec.id === id);
  if (!picked) return;
  // Every competitor stays visually distinct: the CPUs drive the other starters.
  myKart = picked;
  setField(offlineField(picked));
  renderKartSelection();
  refreshPreview();
  reset();
  // A kart not loaded yet (an unlock) is fetched now for the showroom. A locked one is never fetched: it stays a
  // secret until unlocked.
  if (!isStarter(picked) && kartOpen(id) && !loadedKarts.has(id)) void loadGarageKarts([picked]);
  updateStartButton();
  $('intro').innerHTML = carIntro();
}
/** Drivers further than this from the camera are not drawn. */
const DRIVER_DRAW_DISTANCE = 70;
/** A CPU's picture: an emblem per kart, so every CPU driver has a face of its own. */
const CPU_EMBLEM: Record<string, string> = {
  shell: 'emblem-wave',
  steam: 'emblem-flame',
  ufo: 'emblem-rocket',
  paper: 'emblem-star',
  shopping: 'emblem-wheel',
  cloud: 'emblem-bolt',
  iceshark: 'emblem-flake',
  timemachine: 'emblem-crown',
  suicart: 'emblem-drop',
};
/** Online: the other people in this race, by kart index (their name, title, flag and picture). */
function humansOnline(): Map<number, OnlineHuman> {
  const s = netRace?.client.start,
    out = new Map<number, OnlineHuman>();
  if (!onlineRace || !s) return out;
  const order = renderOrder(s);
  for (const h of s.humans) {
    const i = order.indexOf(h.kart);
    if (i > 0) out.set(i, h);
  }
  return out;
}
type OnlineHuman = {
  address: string;
  name?: string;
  title?: string;
  flag?: string;
  pic?: string;
  img?: string;
  head?: string;
  mark?: string;
};
/**
 * The picture another player shows (sent over the race server): their preset or generated tile, or an NFT
 * the server checked they hold (its picture address read from the chain, never sent by the player). A game
 * that sent no picture gets the helmet.
 */
function cardPicture(h: OnlineHuman): string {
  const pic = h.pic ?? '',
    name = h.name ?? '';
  if (pic === 'gen') return avatarSrc({ kind: 'generated' }, h.address, name, kartIcon);
  if (pic.startsWith('p:')) return avatarSrc({ kind: 'preset', id: pic.slice(2) }, h.address, name, kartIcon);
  const img = pic.startsWith('nft:') && h.img ? safeImageUrl(h.img) : null;
  if (img)
    return avatarSrc(
      { kind: 'nft', objectId: pic.slice(4), type: '', image: img, name: '' },
      h.address,
      name,
      kartIcon,
    );
  return HELMET_SRC();
}
/** The picture reference this player sends to the race server (an NFT is checked there before anyone sees it). */
function picRef(): string {
  const a = session.profile?.identity.avatar;
  return !a || a.kind === 'generated' ? 'gen' : a.kind === 'preset' ? 'p:' + a.id : 'nft:' + a.objectId.toLowerCase();
}
/**
 * Put the right picture, suit and Tag on every driver: the player gets their profile picture (or NFT), suit
 * colour and Tag; other people online their own pictures; a guest the helmet emblem; CPUs their kart's
 * emblem and the kart's own suit colour.
 */
function dressDrivers() {
  const p = session.profile,
    humans = humansOnline();
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i],
      me = i === 0,
      other = humans.get(i);
    const src =
      me && p
        ? avatarSrc(p.identity.avatar, p.address, p.identity.name, kartIcon)
        : other
          ? cardPicture(other)
          : avatarSrc(
              { kind: 'preset', id: me ? 'emblem-helmet' : (CPU_EMBLEM[k.spec.id] ?? 'emblem-star') },
              '',
              '',
              kartIcon,
            );
    k.driver.setSuit(me && p?.look.suit ? parseInt(p.look.suit.slice(1), 16) : null);
    const grid = !me && !other ? cpuGrid(i) : null;
    k.driver.setTag(
      me ? (p?.look.plate ?? '').slice(0, 3) : (grid?.tag ?? ''),
      bannerStyle(p?.look.banner ?? '').accent,
      me ? (p?.look.plateStyle ?? '') : grid ? 'block-zero' : '',
    );
    // The head: the player's choice; another racer online wears the head the server let through (a badge's, if earned).
    k.driver.setHead(me ? (p?.look.head ?? 'pebble') : (other?.head ?? 'pebble'));
    if (k.driverPic !== src) {
      k.driverPic = src;
      void loadPicture(src).then((img) => {
        if (k.driverPic !== src) return;
        if (img) k.driver.setPicture(img);
        // An NFT host that will not share its picture with the page: fall back to the helmet.
        else if (src !== HELMET_SRC())
          void loadPicture(HELMET_SRC()).then((h) => {
            if (h && k.driverPic === src) k.driver.setPicture(h);
          });
      });
    }
  }
}
const HELMET_SRC = () => avatarSrc({ kind: 'preset', id: 'emblem-helmet' }, '', '', kartIcon);
/** A CPU's Genesis grid namesake (shared/progression/genesisGrid.ts): the n-th CPU on the grid, or null while it is empty. */
function cpuGrid(kart: number): GridRacer | null {
  const humans = humansOnline();
  let n = 0;
  for (let j = 1; j < kart; j++) if (!humans.has(j)) n++;
  return gridRacer(n);
}
function hasGamepad(): boolean {
  try {
    return Array.from(navigator.getGamepads?.() ?? []).some(Boolean);
  } catch {
    // Browsers can deny gamepad access. Optional device information must not block a seat.
    return false;
  }
}
/** The kind of device, as the server's Test Checklist counts it: a touch screen is a phone or a tablet by its size. */
function deviceKind(): 'computer' | 'phone' | 'tablet' {
  if (!matchMedia('(pointer:coarse)').matches) return 'computer';
  return Math.min(screen.width, screen.height) >= 600 ? 'tablet' : 'phone';
}
/** The kart screen's class columns and the picked kart's write-up (ui/kartList.ts). */
const kartList = createKartList($('kart-options'), $('kart-details'), $('kart-select'));
/**
 * Redraw the kart screen: the open karts under their weight classes, the picked kart's details, and the count of
 * karts still locked with what earns each (ui/lockedKarts.ts).
 */
function renderKartSelection() {
  kartList.render({
    karts: KARTS,
    picked: myKart.spec,
    isOpen: kartOpen,
    icon: (id) => kartIconCache.get(id),
    onPick: selectKart,
  });
  showLockedKarts(
    KARTS.filter((spec) => !kartOpen(spec.id)).map((spec) => ({
      how: unlockFor(spec.id)?.how ?? 'Keep racing in Single Player',
      progress: unlockOffline(spec.id),
    })),
  );
}
let countdownLeft = 0,
  countdownShown = -1;
/** Track opening camera shot before the countdown (single-player play only; multiplayer follows the server's clock). */
const INTRO_SECONDS = 3.4;
const defIntroPos = new THREE.Vector3(),
  defIntroLook = new THREE.Vector3();
/** Pre-countdown crane shot for tracks without their own: same move as Downpour Drift's (high behind the grid,
 * off to one side, drifting down and in, then handing over to the chase view). */
function defaultIntroShot(k: number) {
  const t0 = activeTrackDef,
    h = t0.heading(0),
    c = t0.sample(0, 0);
  const fx = Math.sin(h),
    fz = Math.cos(h),
    lx = Math.cos(h),
    lz = -Math.sin(h);
  const e = (x: number) => x * x * (3 - 2 * x),
    t = e(Math.min(1, k / 0.7));
  const back = 46 - 16 * t,
    side = -16 + 9 * t,
    up = 27 - 13 * t;
  defIntroPos.set(c.x - fx * back + lx * side, c.y + up, c.z - fz * back + lz * side);
  defIntroLook.set(c.x + fx * 20, c.y + 14 - 10 * t, c.z + fz * 20);
  return { pos: defIntroPos, look: defIntroLook, blend: e(Math.min(1, Math.max(0, (k - 0.5) / 0.45))) };
}
let introLeft = 0;
const LEVERAGE_KEY = 'suikart-leverage';
// The cup being raced, if any (src/cups/cups.ts; the cups section below keeps it). `cupRace`: the race on now is one of
// its races. `cupPending`: the kart screen is open for this cup (its START starts or continues the cup).
let cupRun: CupRun | null = null,
  cupRace = false,
  cupPending: CupId | null = null;
const FIRST_RACE_EASE = 0.1;
const FIRST_RACE_KEY = 'suikart-first-race';
let firstRaceUsed = (() => {
  try {
    return localStorage.getItem(FIRST_RACE_KEY) !== null;
  } catch {
    return false;
  }
})();
function firstRaceHelp(): boolean {
  try {
    if (cupRace || cupPending || AUTOMATION || onlineRace) return false;
    if (leverage !== '20x' || activeTrackDef.id !== SNOFI_TRACK.id) return false;
    return showcase || (!firstRaceUsed && !session.profile?.record.podiums);
  } catch {
    // Asked while the page is still setting up (the first reset runs before the session exists): no race then.
    return false;
  }
}
// Before a new player's first Single Player race on a desktop, after the opening shot: how to drift and how to turbo,
// and the countdown waits for OK. Phones and tablets skip it (their DRIFT and BOOST buttons are on screen). Shown
// once per browser.
const CONTROLS_CARD_KEY = 'suikart-controls-card';
let controlsCardShownAt = 0;
const controlsCard = createControlsCard(() => {
  try {
    localStorage.setItem(CONTROLS_CARD_KEY, String(Date.now()));
  } catch {
    /* not remembered: it shows again next visit */
  }
  visitEvent('controls', { secs: (performance.now() - controlsCardShownAt) / 1000 });
  startCountdown();
});
/** Show the controls card if it is due. True when it is up (the countdown waits for its OK). */
function openControlsCard(): boolean {
  if (AUTOMATION || onlineRace || devMpTarget || touchUi.active || matchMedia('(pointer:coarse)').matches) return false;
  try {
    if (localStorage.getItem(CONTROLS_CARD_KEY) !== null) return false;
  } catch {
    return false;
  }
  const k = controls.config.keyboard,
    p = controls.pads.current,
    pb = p ? controls.padConfig(p).bindings : null;
  controlsCardShownAt = performance.now();
  controlsCard.show({
    drift: bindingText(k.drift),
    gas: bindingText(k.gas),
    ...(p && pb ? { padDrift: bindingText(pb.drift, p.standard), padGas: bindingText(pb.gas, p.standard) } : {}),
  });
  return true;
}
/** The first-race help has been used (its race was finished). */
function useFirstRace() {
  firstRaceUsed = true;
  try {
    localStorage.setItem(FIRST_RACE_KEY, String(Date.now()));
  } catch {
    /* not remembered: it ends with the page */
  }
}
/** True while an online race runs (declared here: the first reset() at load reads it through currentPace()). */
let onlineRace = false;
let onlineAfter = false;
/** Online: the pace from the server's start message (Leverage of the game). */
let onlinePace: number | null = null;
/** The pace of the race being set up or run: online, the server's; offline, the picked Leverage. */
const currentPace = () =>
  onlineRace ? (onlinePace ?? BASE_PACE) : leverage === 'pump' ? PUMP_STEPS[0] : leveragePace(leverage);
/** Pump: the pace steps of the race being set up (online, the server's). */
let onlinePaceSteps: readonly number[] = [];
/** The Leverage whose pace this is (20x if none matches). */
const classOfPace = (pace: number): LeverageId => LEVERAGES.find((l) => l.pace === pace)?.id ?? DEFAULT_LEVERAGE;
/** The race's class: its Leverage id or Pump (online, from the start message). */
const raceClass = (): RaceClass =>
  onlineRace ? (onlinePaceSteps.length ? 'pump' : classOfPace(currentPace())) : leverage;
/** The Leverage the race is running at right now (in Pump, the step it is on). */
const paceClassNow = (): LeverageId => {
  const c = raceClass();
  return c === 'pump' ? classOfPace(race?.pace ?? PUMP_STEPS[0]) : c;
};
const PUMP_TAGLINE = 'Lap 1 at 5x, lap 2 at 20x, lap 3 at 50x. Up only.';
const LEVERAGE_FEEL: Record<LeverageId, { fov: number; lines: number; fire: number }> = {
  '5x': { fov: 62, lines: 0, fire: 0.9 },
  '20x': { fov: 64, lines: 0, fire: 1 },
  '50x': { fov: 68, lines: 0.32, fire: 1.2 },
  '100x': { fov: 72, lines: 0.55, fire: 1.45 },
};
let speedLinesShown = -1;
/** Dress the screen for the race's class: camera, HUD chip, fire size, the 100x pulse. */
function applyLeverageFeel() {
  const cls = paceClassNow(),
    feel = LEVERAGE_FEEL[cls],
    pump = raceClass() === 'pump';
  classFov = feel.fov;
  applyCameraRig();
  effects.boostScale = feel.fire;
  dash.setLeverage(pump ? 'PUMP ' + cls : cls);
  document.body.dataset.lev = cls;
  document.body.classList.toggle('pump-race', pump);
  speedLinesShown = -1;
  $('speed-lines').style.opacity = '0';
}
/** Pump: the field just stepped up. Flash the screen green, sound the horn, move the feel up a class. */
function pumpStep() {
  applyLeverageFeel();
  audio.paceStep(race.pace);
  const el = $('pump-flash');
  el.textContent = 'PUMP! ' + paceClassNow();
  el.className = '';
  void el.offsetWidth;
  el.className = 'show';
  touchUi.buzz('go');
}
let leverage: RaceClass = (() => {
  try {
    if (showcase) return DEFAULT_LEVERAGE;
    const v = localStorage.getItem(LEVERAGE_KEY);
    return isRaceClass(v) ? v : DEFAULT_LEVERAGE;
  } catch {
    return DEFAULT_LEVERAGE;
  }
})();
let running = false,
  last = performance.now(),
  tickAccumulator = 0;
const ITEMS_KEY = 'suikart-items';
let itemsOn = (() => {
  try {
    return showcase || localStorage.getItem(ITEMS_KEY) !== 'off';
  } catch {
    return true;
  }
})();
/** The player's laps this race (for the record; see recordRace). */
const lapLog = { start: 0, done: 0, laps: [] as number[], afterLap1: 0, falls: 0, stuck: 0, drift: 0, ledAll: true };
/** Every kart's lap times this race (the results screen). */
let fieldLaps: FieldLaps = createFieldLaps(FIELD_SIZE);
/** The player's race stats for the results screen: grid slot, top speed (m/s), items used, item hits taken. */
const raceStats = {
  grid: 0,
  top: 0,
  used: 0,
  hits: 0,
  prevItem: 0,
  prevHit: false,
  hitEnded: -999,
  bumps: 0,
  shoves: 0,
};
/** A hit that starts within this many ticks of the last one ending is the same hit (spray flickering on and off). */
const HIT_MERGE_TICKS = 30;
// Crossing the line no longer stops the race: the player's kart rolls on on autopilot, the CPUs race on and the
// track keeps moving behind a see-through results screen. Rows fill in as karts finish; whoever is still out after
// RESULTS_WAIT seconds (or when the player skips) gets a projected time.
const RESULTS_WAIT = 25;
/** Seconds for one full swing of the results camera: behind the kart, out to one side, across to the other. */
const RESULTS_SWING_PERIOD = 16;
/** Controller A / Enter is ignored this long after the screen opens (A may be the gas the player was holding). */
const RESULTS_CONFIRM_DELAY = 1.5;
const resultsScreen = createResultsScreen({
  onAct: (act) => {
    if (resultsAge() < RESULTS_CONFIRM_DELAY) return;
    if (act === 'again' || act === 'next' || act === 'kart' || act === 'tracks') visitEvent('button', { detail: act });
    if (act === 'cup-next' || act === 'cup-leave') visitEvent('button', { detail: 'cup' });
    if (act === 'cup-end') visitEvent('button', { detail: 'cup-end' });
    if (act === 'again') {
      appShell.enterFromTap();
      closeResults();
      running = false;
      audio.stopRace(0.1, true);
      beginRace();
    } else if (act === 'next') void nextRace();
    else if (act === 'kart') leaveResults('car');
    else if (act === 'tracks') leaveResults('track');
    else if (act === 'cup-next' || act === 'cup-leave' || act === 'cup-end') cupAfterRace(act);
  },
  onSkip: () => {
    if (resultsState) resultsState.closedOff = true;
    refreshResults(true);
  },
});
let resultsState: {
  openedAt: number;
  closedOff: boolean;
  frozen: Standings | null;
  record: string[];
  shownAt: number;
  /** Outside a cup, after a win: the track (index in `tracks`) and class NEXT RACE goes to; null = RACE AGAIN. */
  next: { index: number; cls: RaceClass } | null;
} | null = null;
const resultsAge = () => (resultsState ? (performance.now() - resultsState.openedAt) / 1000 : 0);
/** Race seconds since the player crossed the line (race time, so a slow device does not cut the wait short). */
const sinceFinish = () => Math.max(0, race.tick - playerState().finishTick) / 60;
function closeResults() {
  if (resultsState) {
    resultsState = null;
    resultsScreen.close();
  }
}
function leaveResults(step: 'car' | 'track') {
  cupRace = false;
  closeResults();
  running = false;
  audio.stopRace(0.3);
  audio.menu();
  // Back on the kart screen the gold button starts a new race (showStep sets its words).
  $('intro').innerHTML = carIntro();
  delete ($('start') as HTMLButtonElement).dataset.raceMode;
  if (step === 'track') renderTrack();
  showStep(step);
  menu(true);
}
function racerInfo(): Racer[] {
  const p = session.profile,
    humans = humansOnline();
  return karts.map((k, i) => {
    const other = i === 0 ? undefined : humans.get(i);
    if (other)
      return {
        name: other.name ?? other.address.slice(0, 6) + '…' + other.address.slice(-4),
        sub: k.spec.name,
        icon: cardPicture(other),
        you: false,
        ...(other.flag || other.mark ? { flag: markHtml(other.mark) + flagHtml(other.flag ?? '') } : {}),
        ...(other.title ? { title: titleLabel(other.title) } : {}),
      };
    if (i !== 0) {
      const g = cpuGrid(i);
      return {
        name: g ? g.name : k.spec.name,
        sub: g ? 'CPU · ' + k.spec.name : 'CPU',
        icon: kartIcon(k.spec.id),
        you: false,
      };
    }
    if (!p) return { name: 'You', sub: k.spec.name, icon: kartIcon(k.spec.id), you: true };
    return {
      name: p.identity.name,
      sub: k.spec.name,
      icon: avatarSrc(p.identity.avatar, p.address, p.identity.name, kartIcon),
      you: true,
      flag: markHtml(p.look.mark) + flagHtml(p.identity.country),
      title: titleLabel(p.identity.title),
    };
  });
}
function resultStats(place: number): Stat[] {
  const s: Stat[] = [];
  const gained = raceStats.grid - place;
  s.push({
    label: 'GRID → FINISH',
    value: `P${raceStats.grid} → P${place}${gained > 0 ? ` (+${gained})` : gained < 0 ? ` (${gained})` : ''}`,
    good: gained > 0,
  });
  s.push({ label: 'TOP SPEED', value: speedText(raceStats.top, speedUnit()) });
  s.push({ label: 'DRIFT BOOSTS', value: String(lapLog.drift) });
  s.push({ label: 'FALLS', value: String(lapLog.falls), good: lapLog.falls === 0 });
  if (race.items) {
    s.push({ label: 'ITEMS USED', value: String(raceStats.used) });
    s.push({ label: 'ITEM HITS TAKEN', value: String(raceStats.hits), good: raceStats.hits === 0 });
  }
  return s;
}
function resultsView(): ResultsView {
  const st = resultsState!;
  if (!st.frozen && (st.closedOff || race.finished || sinceFinish() >= RESULTS_WAIT))
    st.frozen = standings(race, fieldLaps, true);
  const table = st.frozen ?? standings(race, fieldLaps, false);
  const place = table.rows.find((r) => r.kart === 0)?.place ?? racePosition(race, 0);
  return {
    track: TRACKS[activeTrack ?? 'coral'].title,
    meta: `${race.laps} laps · ${itemsOn ? 'Items on' : 'No items'} · ${leverage === 'pump' ? 'Pump' : 'Leverage ' + leverage}`,
    laps: race.laps,
    you: 0,
    racers: racerInfo(),
    standings: table,
    waitLeft: st.frozen ? null : Math.max(0, RESULTS_WAIT - sinceFinish()),
    record: st.record,
    stats: resultStats(place),
    buttons: resultButtons(st),
    ...(cupRace && cupRun ? { cup: cupResultsView(cupRun, table) } : {}),
  };
}
function resultButtons(st: NonNullable<typeof resultsState>): ResultsButton[] {
  if (cupRace && cupRun)
    return raceIndex(cupRun) + 1 < cupRun.tracks.length
      ? [
          { act: 'cup-leave', label: 'Leave cup', icon: 'exit', quiet: true },
          { act: 'cup-next', label: 'Next race', icon: 'play', main: true },
        ]
      : [{ act: 'cup-end', label: 'Cup results', icon: 'badges', main: true }];
  return STANDARD_BUTTONS(
    st.next ? { act: 'next', label: 'Next race', icon: 'play' } : { act: 'again', label: 'Race again', icon: 'again' },
  );
}
/** Redraw the results (at most a few times a second unless forced). */
function refreshResults(force = false) {
  const st = resultsState;
  if (!st) return;
  const now = performance.now();
  if (!force && now - st.shownAt < 200) return;
  st.shownAt = now;
  resultsScreen.update(resultsView());
}
function openResults(record: string[], next: { index: number; cls: RaceClass } | null = null) {
  resultsState = {
    openedAt: performance.now(),
    closedOff: false,
    frozen: null,
    record,
    shownAt: performance.now(),
    next,
  };
  resultsCam.t = 0;
  resultsCam.yaw = player().yaw;
  resultsScreen.open(resultsView());
  // The track the results lead on to starts arriving while they are read: NEXT RACE after a win, or a cup's next race
  // (the race just run is not in the cup's tally yet, so the one after it is two on).
  const onward = next
    ? tracks[next.index].id
    : cupRace && cupRun
      ? tracks.find((t) => t.id && TRACKS[t.id].def.id === cupRun!.tracks[cupRun!.places.length + 1])?.id
      : null;
  fetchTrackAhead(onward);
}
function reset() {
  countdownLeft = 0;
  introLeft = 0;
  controlsCard.hide();
  $('countdown').textContent = '';
  resetLapLog();
  closeResults();
  applyLeverageFeel();
  // This track's own dust and debris, and nothing left hanging in the air from the last race.
  effects.setTrack(activeTrack);
  // After the page has finished setting up (the first reset runs before the profile session exists).
  setTimeout(dressDrivers, 0);
  race = createRace({
    // Single-player: the seed only feeds (future) gameplay randomness.
    seed: Math.floor(Math.random() * 0x100000000),
    track: activeTrackDef,
    kartIds: karts.map((k) => k.spec.id),
    ...(onlineRace
      ? onlinePaceSteps.length
        ? { paceSteps: onlinePaceSteps }
        : { pace: currentPace() }
      : classPace(leverage)),
    items: itemsOn,
    ...(firstRaceHelp() ? { cpuEase: FIRST_RACE_EASE } : {}),
    ...(cupRace && cupRun ? { cpuSkill: cupCpuSkill(cupRun) } : {}),
  });
  tickAccumulator = 0;
  fieldLaps = createFieldLaps(race.karts.length);
  raceTimeline.reset(race.karts.length, race.laps);
  lapSplits.reset();
  if (dashReady) setDashField();
  Object.assign(raceStats, {
    grid: racePosition(race, 0),
    top: 0,
    used: 0,
    hits: 0,
    prevItem: 0,
    prevHit: false,
    hitEnded: -999,
    bumps: 0,
    shoves: 0,
  });
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i],
      s = race.karts[i];
    k.group.position.set(s.pos.x, s.pos.y, s.pos.z);
    k.yaw = s.yaw;
    k.group.rotation.y = k.yaw;
    k.prevX = s.pos.x;
    k.prevY = s.pos.y;
    k.prevZ = s.pos.z;
    k.prevYaw = s.yaw;
    k.body.rotation.set(0, 0, 0);
    k.body.position.y = 0;
    k.body.scale.y = 1;
    k.landingTime = LANDING_SUSPENSION_DURATION;
    k.landingForce = 0;
    k.flatFor = -1;
    k.popFor = -1;
    k.group.scale.set(1, 1, 1);
  }
}
function applyQuality(q: Quality, save = true) {
  quality = q;
  if (save) {
    saveQuality(q);
    resolution.scale = 1;
  }
  const prof = QUALITY_PROFILES[q];
  // browsers show that as a black frame. Auto quality stepped High -> Medium there, which on a 1x screen is the
  // same resolution, so the canvas is only resized when its pixel size really changes.
  resolution.setFloor(resolutionFloorFor(q, devicePixelRatio));
  const pr = pixelRatioFor(q, devicePixelRatio) * resolution.scale;
  if (
    renderer.getPixelRatio() !== pr ||
    renderer.domElement.width !== Math.floor(innerWidth * pr) ||
    renderer.domElement.height !== Math.floor(innerHeight * pr)
  ) {
    renderer.setPixelRatio(pr);
    renderer.setSize(innerWidth, innerHeight);
  }
  document.body.classList.toggle('quality-vignette', prof.vignette);
  // Fewer sparks and less smoke on the lower settings (the look is the same, there is just less of it).
  effects.detail = q === 'low' ? 0.5 : q === 'medium' ? 0.75 : 1;
  // The dashboard's frosted blur is skipped on Low graphics.
  if (dashReady) applyDash();
  // The player's own choice can switch between the full and phone-tier kart models (the automatic step-down never does).
  if (save)
    void setKartDetail(garage, kartDetailFor(q)).then((n) => {
      if (n) {
        applyLook();
        refreshPreview();
      }
    });
  for (const value of QUALITIES) {
    const button = $('quality-' + value);
    button.setAttribute('aria-checked', String(value === q));
    button.tabIndex = value === q ? 0 : -1;
  }
  $('quality-slider').dataset.v = String(QUALITIES.indexOf(q));
}
for (const value of QUALITIES) {
  $('quality-' + value).addEventListener('click', () => applyQuality(value));
}
// The GRAPHICS slider: arrow keys step it, and the knob can be dragged along the rail.
$('quality-slider').addEventListener('keydown', (e) => {
  const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const i = Math.max(0, Math.min(QUALITIES.length - 1, QUALITIES.indexOf(quality) + d));
  if (QUALITIES[i] !== quality) {
    applyQuality(QUALITIES[i]);
    ($('quality-' + QUALITIES[i]) as HTMLButtonElement).focus();
  }
});
{
  const el = $('quality-slider');
  let dragging = false;
  const pick = (x: number) => {
    const r = el.getBoundingClientRect(),
      i = Math.max(0, Math.min(2, Math.round(((x - r.left) / r.width) * 3 - 0.5)));
    if (QUALITIES[i] !== quality) applyQuality(QUALITIES[i]);
  };
  el.addEventListener('pointerdown', (e) => {
    dragging = true;
    pick(e.clientX);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* fine */
    }
  });
  el.addEventListener('pointermove', (e) => {
    if (dragging) pick(e.clientX);
  });
  for (const ev of ['pointerup', 'pointercancel'])
    el.addEventListener(ev, () => {
      dragging = false;
    });
}
applyQuality(quality);
reset();
renderKartSelection();
refreshPreview();
resizePreview();
const loadedKarts = new Set<KartSpec['id']>();
/** Every kart in the field has its model: the race can start. */
const fieldReady = () => karts.every((k) => loadedKarts.has(k.spec.id));
const startButton = $('start') as HTMLButtonElement;
startButton.disabled = true;
/** START works once the field is loaded, the track is built and the picked kart is unlocked. */
function updateStartButton() {
  const open = kartOpen(myKart.spec.id);
  startButton.disabled = !fieldReady() || !!worldLoading || !open;
  startButton.classList.toggle('kart-locked', !open);
}
// The six starters load up front, as before. The Single Player unlocks are fetched only when needed: once unlocked
// (after the starters), when a locked one is picked to look at, or when someone races one online. Phones never
// download a kart nobody shows them.
const starters = garage.filter(isStarter);
let startersLoaded = false;
const garageLoads = new Map<string, Promise<void>>();
/** Load karts not loaded yet: the model, then its picture, LOD and race wheels. */
function loadGarageKarts(list: readonly Kart[]): Promise<void> {
  return Promise.all(
    list.map((k) => {
      let job = garageLoads.get(k.spec.id);
      if (!job) {
        job = loadKartModels(
          [k],
          (spec) => {
            loadedKarts.add(spec.id);
          },
          kartDetailFor(quality),
        ).then(async () => {
          if (!loadedKarts.has(k.spec.id)) {
            garageLoads.delete(k.spec.id);
            return;
          }
          if (!running) captureKartIcons([k]);
          await loadKartLods([k]);
          await loadRaceWheels([k]);
          applyLook();
          if (k === myKart && !running) refreshPreview();
          updateStartButton();
        });
        garageLoads.set(k.spec.id, job);
      }
      return job;
    }),
  ).then(() => {});
}
/** Unlocked karts not loaded yet: fetch them in the background (after the starters). */
function loadOpenUnlocks() {
  if (startersLoaded) void loadGarageKarts(garage.filter((k) => !isStarter(k) && kartOpen(k.spec.id)));
}
/**
 * The six starters. START stays dull until every kart in the field has its model, so a starter that did not arrive is
 * asked for again: after 2, 5 and 10 s, then every 20 s, at once when the connection or the page comes back, and when
 * the note is tapped. (2026-12-02: one failed kart download left START dull for good under a note to "check
 * public/models/ and refresh", which is what a tester's "Race not starting" report looks like from the inside.)
 */
let startersLoading = false,
  starterRounds = 0,
  starterRetry = 0;
/**
 * The starters' far-away copies and race wheels, which arrive after the models. On a slow connection the track's
 * files go ahead of them (src/trackDownloads.ts), so a race waits for them behind GET READY (loadAndRace).
 */
let starterExtras: Promise<void> = Promise.resolve();
async function loadStarters() {
  if (startersLoaded || startersLoading) return;
  startersLoading = true;
  clearTimeout(starterRetry);
  const status = $('kart-load-status');
  const missing = () => starters.filter((k) => !loadedKarts.has(k.spec.id));
  const count = () => starters.length - missing().length + ' of ' + starters.length;
  try {
    await loadKartModels(
      missing(),
      (spec) => {
        loadedKarts.add(spec.id);
        status.classList.remove('load-error');
        status.textContent = 'Loading 3D karts: ' + count();
        refreshPreview();
      },
      kartDetailFor(quality),
    );
  } catch (err) {
    console.error('Kart asset loading failed', err);
  }
  startersLoading = false;
  if (!missing().length) {
    captureKartIcons();
    // Low-detail models for distant rivals; loaded after the menu is usable.
    // (A quality picked while the karts were loading may want the other kart copy: swap first.)
    starterExtras = setKartDetail(starters, kartDetailFor(quality))
      .then(() => loadKartLods(starters))
      .then(() => loadRaceWheels(starters))
      .then(() => applyLook())
      .catch(() => {});
    for (const k of starters) garageLoads.set(k.spec.id, Promise.resolve());
    startersLoaded = true;
    updateStartButton();
    status.textContent = '';
    status.hidden = true;
    loadOpenUnlocks();
    // The karts are in: next is the track the track screen will open on (a new player's first race is on it), while
    // the player signs in and finds their way through the menus.
    fetchTrackAhead(tracks[showcase ? 0 : Math.max(0, offlineOpen().lastIndexOf(true))].id);
  } else {
    // The first rounds read as still loading; after that it says what to look at, and that a tap asks again now.
    status.hidden = false;
    status.classList.toggle('load-error', starterRounds >= 2);
    status.textContent =
      starterRounds >= 2
        ? 'Could not download every kart (' + count() + '). Check your connection. Tap here to try again.'
        : 'Still downloading the karts (' + count() + ')…';
    starterRetry = window.setTimeout(() => void loadStarters(), [2000, 5000, 10000][starterRounds] ?? 20000);
    starterRounds++;
  }
  refreshPreview();
}
addEventListener('online', () => void loadStarters());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void loadStarters();
});
$('kart-load-status').addEventListener('click', () => void loadStarters());
void loadStarters();
const keys = new Set<string>();
/** Typing in a text box (profile name, friend address) is not driving. */
const typing = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  touchItem = false;
});
// Touch controls (src/input/touchUi.ts): built once, shown only on touch devices while racing.
const signedIn = () => {
  try {
    return session.profile;
  } catch {
    return null;
  }
};
const touchUi = createTouchUi({
  racing: () => running && !userPaused && !resultsState,
  onSettings: () => refreshControlHelp(),
  layout: (upright) => (upright ? signedIn()?.touchLayoutUpright : signedIn()?.touchLayout) ?? null,
  canSaveLayout: () => !!signedIn(),
  saveLayout: (f, upright) => {
    if (signedIn())
      void session.update((x) => {
        if (upright) x.touchLayoutUpright = f;
        else x.touchLayout = f;
      });
  },
  beforeMeasure: () => {
    dash.sync();
    minimap.sync();
  },
});
// The touch buttons keep clear of the minimap: they move when it appears, goes or changes size.
minimap.onMove = () => touchUi.relayout();
/** The touch controls' state for this tick, plus the item slot (which works with a mouse too). `touch` is the last one read. */
let touchItem = false;
const touch: TouchState = { left: false, right: false, drift: false, throttle: false, brake: false, item: false };
function readTouch(advance: boolean): TouchState {
  Object.assign(touch, touchUi.state(advance));
  touch.item = touchItem;
  return touch;
}
const itemSlot = createItemSlot(itemsView, (down) => {
  touchItem = down;
});
// Phones and tablets: fullscreen and wake lock while racing, sound back after the background.
const appShell = createAppShell({ touch: () => touchUi.active, resumeAudio: () => audio.core.resume() });
// Keyboard and game controllers, mapped by the player.
const controls = createControls();
const controlsPanel = createControlsPanel(controls, {
  keys,
  touch,
  onClose: () => {
    refreshControlHelp();
    profilePage.render();
  },
});
// A game controller in use hides the touch controls (they come back with the next touch).
controls.pads.onChange(() => {
  if (controls.pads.current) touchUi.padUsed();
});

/** Automated online tests only (?auto&autopilot): the player's kart drives itself with the CPUs' driving (scripts/shoot-online.mjs). */
const AUTOPILOT = AUTOMATION && params.has('autopilot');
//   offline: Track (each one unlocked by winning on the one before) → Choose Car → Race against the CPUs
//   online:  Choose Car → Create a game or Join a game (every track open) → Race real people.
type MenuStep = 'landing' | 'mode' | 'track' | 'car';
type RaceMode = 'offline' | 'online';
/** In through a guest pass: Single Player only (enterGuestPass, below). */
let guestOnly = false;
let menuStep: MenuStep = 'landing',
  trackIndex = 0,
  raceMode: RaceMode = 'offline';
const trackOutline = createTrackOutline(
  $('track-outline') as HTMLCanvasElement,
  $('track-rotation') as HTMLButtonElement,
);
const tracks: { name: string; description: string; art: string; available: boolean; id?: TrackId }[] = [
  {
    name: 'SNO-FI SUMMIT',
    description: '3 laps · 3.7 km ski village under the Horn · Ski Jump or Corkscrew, final-lap blizzard.',
    art: 'radial-gradient(ellipse at 50% 60%,#eaf3fb,#7fb2dc 55%,#1d3557)',
    available: true,
    id: 'snofi',
  },
  {
    name: 'CORAL CITY CIRCUIT',
    description: '3 laps · 2.75 km reef metropolis · Clam gates, urchins, jellyfish, tidal boosts.',
    art: '',
    available: true,
    id: 'coral',
  },
  {
    name: 'AREA FIFTY-FUN',
    description: '3 laps · 3.5 km desert tourist trap hiding a secret alien base.',
    art: 'radial-gradient(ellipse at 50% 60%,#7a4a22,#2a1608 66%,#0a0502)',
    available: true,
    id: 'fiftyfun',
  },
  {
    name: 'DOWNPOUR DRIFT',
    description: '3 laps · 2.9 km rain-soaked neon city · High Road, drones, slick puddles.',
    art: 'radial-gradient(ellipse at 50% 62%,#2bffb0,#0b3a55 52%,#030814)',
    available: true,
    id: 'downpour',
  },
];
function showStep(step: MenuStep) {
  menuStep = step;
  trackOutline.setVisible(step === 'track');
  $('panel').dataset.screen = step;
  for (const name of ['landing', 'mode', 'track', 'car'] as const) {
    const el = $(name + '-screen');
    el.hidden = name !== step;
  }
  $('intro').hidden = step !== 'car';
  if (step === 'mode') renderMode();
  if (step === 'car') refreshCarScreen();
  // Restore the WebGL drawing buffer AFTER the car screen becomes visible.
  // Capturing thumbnails or navigating hidden menus must not determine its size.
  if (step === 'car') {
    preselectKart();
    applyLook();
    resizePreview();
    requestAnimationFrame(resizePreview);
  }
}
// Offline, the tracks open one at a time: beat a track (finish first; CPUs are always Hard) and the next one opens.
// 2026-11-28). Progress from before Leverage is 20x.
// A wallet keeps its progress in its profile. A guest keeps it until the page closes, like everything else a
// guest has; signing in later in the same visit carries it into the wallet. Online, every track is open.
const guestBeaten = loadGuestBeaten();
/** Has the player beaten this track (sim id) offline in this class (a Leverage, or Pump): first place? */
const beatenOffline = (simId: string, lev: RaceClass = leverage) =>
  guestBeaten[lev].has(simId) || !!session.profile?.offline.beaten[lev]?.includes(simId);
let adminUnlocks = false;
/** Headless test runs (?auto) get every kart, unless ?locks asks for the real Single Player unlocks. */
const LOCKS_TEST = params.has('locks');
/** May this kart be driven: a starter, or a Single Player unlock the player has earned (src/profile/unlocks.ts)? */
function kartOpen(id: string): boolean {
  if (showcase || !unlockFor(id)) return true;
  try {
    return (AUTOMATION && !LOCKS_TEST) || adminUnlocks || kartUnlocked(id, (c, t) => beatenOffline(t, c), ladderIds());
  } catch {
    return false;
  } // asked while the page is still setting up (no profile yet): locked for now
}
/** A locked kart's progress, e.g. "3 / 5 done". */
function unlockOffline(id: string): string {
  try {
    return 'Progress ' + unlockProgressText(id, (c, t) => beatenOffline(t, c), ladderIds());
  } catch {
    return '';
  }
}
/** The sim ids of the offline tracks, in order (tracks not built yet left out). */
const ladderIds = () => tracks.filter((t) => t.available && t.id).map((t) => TRACKS[t.id!].def.id);
/** Which Leverage classes are open offline. Headless test runs (?auto) get every class. */
function classesOpen(): Record<RaceClass, boolean> {
  const ids = ladderIds();
  const open = {
    ...leverageOpen(ids, (c, id) => beatenOffline(id, c)),
    pump: ids.some((id) => beatenOffline(id, '50x')),
  };
  if (showcase || AUTOMATION || adminUnlocks) for (const l of RACE_CLASSES) open[l] = true;
  return open;
}
/** Per entry of `tracks`: may it be raced offline in this class? Headless test runs (?auto) get every track. */
function offlineOpen(lev: RaceClass = leverage): boolean[] {
  if (showcase) return tracks.map((t) => t.available);
  const sim = tracks.map((t) => (t.id ? TRACKS[t.id].def.id : ''));
  // Each class has its own rule for which tracks are open (profile/record.ts, tracksOpen).
  const open = tracksOpen(lev, sim, (c, id) => beatenOffline(id, c)),
    classOpen = classesOpen()[lev];
  return tracks.map((t, i) => t.available && (AUTOMATION || adminUnlocks || (classOpen && open[i])));
}
function offlineReached(): boolean[] {
  const perClass = RACE_CLASSES.map((c) => offlineOpen(c));
  return tracks.map((_, i) => perClass.some((open) => open[i]));
}
/**
 * The player beat a track offline in the current class: remember it. Returns what just opened, the biggest news
 * first: a kart, the track on 100x (a first win on it on 50x), a class, the next track in this class's run.
 */
function noteOfflineWin(simId: string): string[] {
  const lev = leverage,
    before = offlineOpen(lev),
    classesBefore = classesOpen(),
    firstWin = !beatenOffline(simId, lev);
  const lockedBefore = garage.filter((k) => !kartOpen(k.spec.id));
  // Pump wins are kept too (since 2026-11-23): Pump has no ladder, but its wins unlock karts.
  if (session.profile)
    void session.update((x) => {
      if (!x.offline.beaten[lev].includes(simId)) x.offline.beaten[lev].push(simId);
    });
  else {
    guestBeaten[lev].add(simId);
    saveGuestBeaten(guestBeaten);
  }
  const counted = (id: string, l: RaceClass) => beatenOffline(id, l) || (l === lev && id === simId);
  const news: string[] = [];
  // A Single Player kart unlock comes first: it is the bigger news.
  const newKart = lockedBefore.find((k) => kartUnlocked(k.spec.id, (c, id) => counted(id, c), ladderIds()));
  if (newKart) {
    void loadGarageKarts([newKart]);
    news.push(`NEW KART UNLOCKED: ${newKart.spec.name.toUpperCase()} (SINGLE PLAYER AND MULTIPLAYER)`);
  }
  if (lev === 'pump') return news; // Pump keeps no ladder
  if (lev === '50x' && firstWin) {
    const name = tracks.find((t) => t.id && TRACKS[t.id].def.id === simId)?.name;
    if (name) news.push(`100x UNLOCKED ON ${name}`);
  }
  const ids = ladderIds(),
    classesAfter = {
      ...leverageOpen(ids, (c, id) => c !== 'pump' && counted(id, c)),
      pump: ids.some((id) => counted(id, '50x')),
    };
  // 100x opening is the line above: it opens track by track.
  const newClass = RACE_CLASSES.find((l) => l !== '100x' && classesAfter[l] && !classesBefore[l]);
  if (newClass)
    news.push(
      newClass === 'pump' ? 'PUMP UNLOCKED: LAP 1 AT 5x, LAP 2 AT 20x, LAP 3 AT 50x' : `LEVERAGE ${newClass} UNLOCKED`,
    );
  const sim = tracks.map((t) => (t.id ? TRACKS[t.id].def.id : '')),
    open = tracksOpen(lev, sim, (c, id) => counted(id, c));
  const i = tracks.findIndex((t, n) => t.available && open[n] && !before[n]);
  if (i >= 0) news.push(`NEW TRACK UNLOCKED: ${tracks[i].name}`);
  return news;
}
/** Pick a Leverage class (only an open one). */
function setLeverage(lev: RaceClass) {
  if (!classesOpen()[lev]) return;
  leverage = lev;
  try {
    if (!showcase) localStorage.setItem(LEVERAGE_KEY, lev);
  } catch {
    /* not remembered */
  }
  if (!offlineOpen()[trackIndex]) trackIndex = Math.max(0, offlineOpen().lastIndexOf(true));
  renderTrack();
}
/** Pump shows itself once 50x is open (it is one 50x win away) or it has opened; before that it is not mentioned. */
const pumpShown = (open: Record<RaceClass, boolean>) => open.pump || open['50x'];
/**
 * What the progress card shows (ui/progressPanel.ts): every Single Player track against every class, and what each
 * locked class takes. 100x keeps its name to itself until it opens, and Pump is left out until it is in the picker.
 */
function progressView(): ProgressView {
  const open = classesOpen(),
    ladder = tracks.flatMap((t, i) => (t.available && t.id ? [{ name: t.name, simId: TRACKS[t.id].def.id, i }] : []));
  const label = (id: RaceClass) => (id === 'pump' ? 'PUMP' : id === '100x' && !open[id] ? '???' : id);
  const shown: RaceClass[] = [...LEVERAGES.map((l) => l.id), ...(pumpShown(open) ? (['pump'] as const) : [])];
  const goals = classGoals(
    ladder.map((t) => t.simId),
    (c, id) => beatenOffline(id, c),
  );
  const earned: EarnedClass[] = ['50x', '100x', 'pump'];
  return {
    tracks: ladder,
    classes: shown.map((id) => ({ id, label: label(id), open: open[id] })),
    beaten: (cls, simId) => beatenOffline(simId, cls as RaceClass),
    canRace: (cls, simId) =>
      open[cls as RaceClass] && !!offlineOpen(cls as RaceClass)[ladder.find((t) => t.simId === simId)?.i ?? -1],
    goals: earned.filter((id) => !open[id] && shown.includes(id)).map((id) => ({ label: label(id), ...goals[id] })),
    guest: !session.profile,
  };
}
const progressPanel = createProgressPanel(progressView);
/**
 * After a win outside a cup: where NEXT RACE goes. First the next track not beaten yet in this class (the one the win
 * just opened, usually); with every open track in this class beaten, the first track of a class this win opened.
 * Null when there is nowhere new to go: the button stays RACE AGAIN. A wallet's win is saved a moment later, so the
 * track just won is counted as beaten here.
 */
function nextAfterWin(
  simId: string,
  lev: RaceClass,
  classesBefore: Record<RaceClass, boolean>,
): { index: number; cls: RaceClass } | null {
  const counted = (id: string, l: RaceClass) => beatenOffline(id, l) || (l === lev && id === simId);
  const sim = tracks.map((t) => (t.id ? TRACKS[t.id].def.id : ''));
  const openIn = (l: RaceClass) => {
    const open = tracksOpen(l, sim, (c, id) => counted(id, c));
    return tracks.map((t, i) => t.available && !!t.id && (AUTOMATION || adminUnlocks || open[i]));
  };
  const here = sim.indexOf(simId),
    same = openIn(lev);
  for (let step = 1; step < tracks.length; step++) {
    const i = (here + step) % tracks.length;
    if (same[i] && !counted(sim[i], lev)) return { index: i, cls: lev };
  }
  if (lev === 'pump') return null;
  const after = leverageOpen(ladderIds(), (c, id) => c !== 'pump' && counted(id, c));
  const cls = LEVERAGE_IDS.find((l) => l !== '100x' && after[l] && !classesBefore[l]);
  if (!cls) return null;
  const open = openIn(cls),
    i = open.findIndex((ok, n) => ok && !counted(sim[n], cls));
  return i >= 0 ? { index: i, cls } : null;
}
/** Pick a class without the picker's check (a win has just opened it, and a wallet's save may still be on its way). */
function useLeverage(lev: RaceClass) {
  leverage = lev;
  try {
    if (!showcase) localStorage.setItem(LEVERAGE_KEY, lev);
  } catch {
    /* not remembered */
  }
}
/** NEXT RACE on the results: straight on to the next track, behind the GET READY card. */
async function nextRace() {
  const next = resultsState?.next;
  if (!next) return;
  const id = tracks[next.index].id;
  if (!id) return;
  appShell.enterFromTap();
  closeResults();
  running = false;
  audio.stopRace(0.1, true);
  useLeverage(next.cls);
  trackIndex = next.index;
  // A track that fails to build: the kart screen for that track, which builds it again (not the last race's).
  if (!(await loadAndRace(id))) {
    renderTrack();
    await openKartScreen();
  }
}

// A cup is saved after every race: a wallet's on this browser (localStorage), a guest's until the page closes, like
// the rest of a guest's progress. A cup race left half-driven (the page closed, or Quit from the pause menu) counts
// as last, so leaving is no way to retry it; Restart is off in a cup race.
const CUP_RUN_KEY = 'suikart.cup.run';
const GUEST_CUPS_KEY = 'suikart.guest.cups';
const cupWho = () => session.profile?.address ?? 'guest';
function cupStorage(): Storage | null {
  try {
    return session.profile ? safeStorage() : sessionStorage;
  } catch {
    return null;
  }
}
function saveCupRun() {
  const st = cupStorage();
  try {
    if (cupRun) st?.setItem(CUP_RUN_KEY, JSON.stringify(cupRun));
    else st?.removeItem(CUP_RUN_KEY);
  } catch {
    /* not saved: the cup lasts until the page closes */
  }
}
/** The cup run saved on this browser for whoever is playing (one left mid-race counts that race as last). */
function loadCupRun(): CupRun | null {
  let run: CupRun | null = null;
  try {
    run = parseRun(JSON.parse(cupStorage()?.getItem(CUP_RUN_KEY) ?? 'null'), ladderIds());
  } catch {
    run = null;
  }
  if (!run || run.who !== cupWho()) return null;
  if (run.racing) {
    run = abandonRace(run, Date.now());
    cupRun = run;
    saveCupRun();
  }
  return cupOver(run) ? null : run;
}
/** A guest's best place in each cup, for the visit. */
function guestCups(): Partial<Record<CupId, number>> {
  try {
    const v = JSON.parse(sessionStorage.getItem(GUEST_CUPS_KEY) ?? '{}') as Record<string, unknown>;
    const out: Partial<Record<CupId, number>> = {};
    for (const [id, place] of Object.entries(v))
      if (isCupId(id) && typeof place === 'number' && place >= 1 && place <= 12) out[id] = place;
    return out;
  } catch {
    return {};
  }
}
function cupBest(id: CupId): number | null {
  return session.profile ? (session.profile.record.cups[id]?.best ?? null) : (guestCups()[id] ?? null);
}
/** Is this cup open (src/cups/cups.ts, cupOpen)? The admin wallet and headless test runs get every cup. */
function cupIsOpen(id: CupId): boolean {
  return AUTOMATION || adminUnlocks || cupOpen(id, cupBest);
}
/** What still locks a cup: a trophy in the cup before it. */
function cupLockedWhy(id: CupId): string {
  const before = CUP_OPENED_BY[id];
  return before ? `Take a trophy in the ${cupDef(before).name} first` : '';
}
function cupCards(): CupCard[] {
  const open = classesOpen();
  return CUPS.map((c) => {
    // Margin Call keeps 100x a secret until either the class or the cup opens.
    const secret = c.cls === '100x' && !open['100x'] && !cupIsOpen(c.id);
    const run = cupRun?.cup === c.id ? cupRun : null;
    return {
      id: c.id,
      name: secret ? '??? Cup' : c.name,
      tagline: secret ? 'A class still to find.' : c.tagline,
      cls: secret ? '???' : c.cls === 'pump' ? 'PUMP' : c.cls,
      open: cupIsOpen(c.id),
      lockedWhy: cupLockedWhy(c.id),
      best: cupBest(c.id),
      run: run ? { race: raceIndex(run) + 1, of: run.tracks.length } : null,
    };
  });
}
const cupPanel = createCupPanel(
  () => ({
    cards: cupCards(),
    current: cupRun ? cupDef(cupRun.cup).name : null,
    guest: !session.profile,
  }),
  {
    onStart: (id) => void toCup(id, true),
    onContinue: (id) => void toCup(id, false),
  },
);
/** CUPS on the track screen. */
function openCups() {
  cupRun = cupRun ?? loadCupRun();
  cupPanel.open();
}
/**
 * Start a cup (`fresh`: any run on the go is dropped) or carry one on: the kart screen opens on the cup's next track,
 * in its class. Starting, the player picks the kart for all four races; carrying on, the cup's kart is kept.
 */
async function toCup(id: CupId, fresh: boolean) {
  if (!cupIsOpen(id)) return;
  if (fresh && cupRun) {
    visitEvent('cup', { detail: 'quit' });
    cupRun = null;
    saveCupRun();
  }
  const run = cupRun?.cup === id ? cupRun : null;
  const next = run ? nextTrack(run) : cupTracks(id, ladderIds())[0];
  const i = tracks.findIndex((t) => t.id && TRACKS[t.id].def.id === next);
  if (i < 0) return;
  cupPending = id;
  useLeverage(cupDef(id).cls);
  trackIndex = i;
  if (run) {
    const kart = garage.find((k) => k.spec.id === run.field[0]);
    if (kart && kartOpen(kart.spec.id)) {
      myKart = kart;
      setField(cupField(run));
      renderKartSelection();
      refreshPreview();
    }
  }
  renderTrack();
  await openKartScreen();
}
/** The cup's field, slot by slot (a kart missing from the garage is swapped for a starter not already in it). */
function cupField(run: CupRun): Kart[] {
  const out: Kart[] = [];
  for (const id of run.field) {
    const k =
      garage.find((x) => x.spec.id === id && !out.includes(x)) ?? garage.find((x) => isStarter(x) && !out.includes(x));
    if (k) out.push(k);
  }
  return out;
}
/** START on the kart screen for a cup: the cup starts (or carries on) with this race. */
function cupStartRace(): boolean {
  if (!cupPending) return false;
  const id = cupPending;
  if (cupRun?.cup !== id) {
    cupRun = startRun(
      id,
      cupWho(),
      offlineField(myKart).map((k) => k.spec.id),
      ladderIds(),
      Date.now(),
    );
    visitEvent('cup', { detail: 'start' });
  } else visitEvent('cup', { detail: 'continue' });
  cupPending = null;
  cupRace = true;
  void prepCupReg();
  return true;
}
/** The places of every slot in a finished (frozen) results table. */
function slotPlaces(table: Standings): number[] {
  const out = karts.map((_, i) => i + 1);
  for (const r of table.rows) out[r.kart] = r.place;
  return out;
}
/** The cup's table for the results screen, with this race counted in (projected while karts are still out). */
function cupResultsView(run: CupRun, table: Standings): NonNullable<ResultsView['cup']> {
  const info = racerInfo();
  return {
    name: cupDef(run.cup).name,
    race: raceIndex(run) + 1,
    of: run.tracks.length,
    rows: cupTable(run, slotPlaces(table)).map((r) => ({
      name: info[r.slot]?.name ?? 'Racer',
      icon: info[r.slot]?.icon ?? null,
      you: r.slot === 0,
      points: r.points,
      gained: r.gained,
    })),
    projected: table.racing > 0 && !resultsState?.frozen,
  };
}
/** A cup race's results are done with: the race counts, then on to the next race, back to the menu, or the cup's end. */
function cupAfterRace(act: 'cup-next' | 'cup-leave' | 'cup-end') {
  const st = resultsState;
  if (!st || !cupRun) return;
  // The table is final from here: karts still out get their projected place, as on SKIP.
  st.closedOff = true;
  const table = resultsView().standings;
  cupRun = addRace(cupRun, slotPlaces(table), cupNote(table), Date.now());
  saveCupRun();
  if (act === 'cup-next') {
    const next = nextTrack(cupRun),
      i = tracks.findIndex((t) => t.id && TRACKS[t.id].def.id === next);
    if (i < 0 || !tracks[i].id) return leaveResults('track');
    appShell.enterFromTap();
    closeResults();
    running = false;
    audio.stopRace(0.1, true);
    trackIndex = i;
    // A track that fails to build must not leave the kart screen of the race just run, where START would race the
    // the next track instead, and builds it again.
    void loadAndRace(tracks[i].id!).then((ok) => {
      if (ok || !cupRun) return;
      cupRace = false;
      void toCup(cupRun.cup, false);
    });
    return;
  }
  cupRace = false;
  leaveResults('track');
  if (act === 'cup-end' || cupOver(cupRun)) endCup();
}
/**
 * What Reg noted about the player's race, for his callbacks in the next (the director's walls, falls and leading,
 * plus a whisker at the front and the race's best lap from the results). Null when there is nothing to say.
 */
function cupNote(table: Standings): CupNote | null {
  const n: CupNote = { ...(cupReg?.note() ?? {}) };
  const [a, b] = [...table.rows].sort((x, y) => x.place - y.place);
  if (
    a &&
    b &&
    (a.kart === 0 || b.kart === 0) &&
    a.ticks !== null &&
    b.ticks !== null &&
    b.ticks - a.ticks <= 1.2 * TICK_RATE
  )
    n.close = true;
  if (table.fastest?.kart === 0) n.lap = true;
  return Object.keys(n).length ? n : null;
}
/** Quit from the pause menu in a cup race: the race counts as last (and may have been the cup's last). */
function cupQuitRace() {
  if (!cupRace || !cupRun) return;
  cupRace = false;
  cupReg?.stop();
  cupRun = abandonRace(cupRun, Date.now());
  saveCupRun();
  if (cupOver(cupRun)) endCup();
}
/** The cup's fourth race is in: the trophy, the record, the badges, and the final table. */
function endCup() {
  const run = cupRun;
  if (!run || !cupOver(run)) return;
  cupRun = null;
  saveCupRun();
  const place = cupPlace(run),
    perfect = perfectRun(run),
    def = cupDef(run.cup);
  visitEvent('cup', { detail: 'done', place, cls: def.cls });
  cupDoneForReg(run);
  const news: string[] = [];
  const p = session.profile;
  if (p) {
    const before = p.record.cups[run.cup]?.best ?? null;
    const a = applyCup(p.record, run.cup, place, perfect, { tracks: simTrackIds(), karts: STARTER_KART_IDS });
    void session.update((x) => {
      x.record = a.record;
    });
    if (place <= 3 && (before === null || place < before))
      news.push(`New best in the ${esc(def.name)}: <b>${['gold', 'silver', 'bronze'][place - 1]}</b>`);
    for (const b of a.newBadges)
      news.push(`${b.icon} Badge: <b>${esc(b.label)}</b> · title unlocked: <b>${esc(b.title)}</b>`);
  } else {
    const g = guestCups();
    g[run.cup] = Math.min(g[run.cup] ?? 12, place);
    try {
      sessionStorage.setItem(GUEST_CUPS_KEY, JSON.stringify(g));
    } catch {
      /* lasts until the page reloads */
    }
  }
  if (perfect) news.push('⛰️ Every race won: <b>a perfect cup</b>');
  const info = racerInfo();
  cupPanel.showFinal(
    {
      cup: run.cup,
      name: def.name,
      place,
      rows: cupTable(run).map((r) => ({
        name: info[r.slot]?.name ?? 'Racer',
        icon: info[r.slot]?.icon ?? null,
        you: r.slot === 0,
        points: r.points,
        wins: r.wins,
      })),
      news,
      guest: !p,
    },
    { onCups: () => {}, onTracks: () => {}, onTrophy: (place) => audio.cupTrophy(place) },
  );
}
function renderLeverage() {
  const open = classesOpen();
  if (!open[leverage] && !cupPending) leverage = DEFAULT_LEVERAGE;
  const pill = (id: RaceClass, name: string, tagline: string, lockedWhy: string, secret: boolean) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'leverage-pill lev-' + id + (id === leverage ? ' on' : '') + (open[id] ? '' : ' locked');
    b.textContent = secret ? '???' : name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(id === leverage));
    b.setAttribute('aria-label', secret ? 'Hidden class, locked' : name + (open[id] ? '' : ', locked'));
    b.setAttribute('aria-disabled', String(!open[id]));
    b.title = open[id] ? tagline : lockedWhy;
    b.onclick = () => (open[id] ? setLeverage(id) : progressPanel.open());
    return b;
  };
  $('leverage-picker').replaceChildren(
    // 100x stays a secret until it opens (the first 50x win); Pump shows itself once 50x is open.
    ...LEVERAGES.map((l) =>
      pill(
        l.id,
        l.name,
        l.tagline,
        l.id === '50x' ? 'Win every track on 20x to unlock' : 'Win a track on 50x to race it on 100x',
        l.id === '100x' && !open[l.id],
      ),
    ),
    ...(pumpShown(open) ? [pill('pump', 'PUMP', PUMP_TAGLINE, 'Win a race on 50x to unlock', false)] : []),
  );
  $('leverage-tagline').textContent = leverage === 'pump' ? PUMP_TAGLINE : leverageDef(leverage).tagline;
}
function renderMode() {
  const n = offlineReached().filter(Boolean).length,
    all = tracks.filter((t) => t.available).length;
  $('mode-offline-state').textContent = n >= all ? 'EVERY TRACK UNLOCKED' : n + ' OF ' + all + ' TRACKS UNLOCKED';
  const on = guestOnly || !onlineServer ? null : playersOnline(),
    state = $('mode-online-state');
  state.classList.toggle('is-live', on !== null);
  if (on !== null) state.innerHTML = '<i class="live-dot" aria-hidden="true"></i>' + onlineLabel(on);
  else state.textContent = onlineServer ? 'OPEN · WALLET SIGN-IN' : 'NOT OPEN YET';
  $('mode-online').classList.toggle('is-closed', guestOnly || !onlineServer);
}
/** The kart screen serves both modes: offline it starts a race against the CPUs, online it leads to create or join. */
function refreshCarScreen() {
  const on = raceMode === 'online',
    start = $('start') as HTMLButtonElement;
  $('panel').dataset.mode = raceMode;
  $('car-back').querySelector('.t')!.textContent = on ? 'Back' : 'Back to tracks';
  if (on) {
    start.dataset.raceMode = 'online';
    start.textContent = 'CONTINUE';
    start.setAttribute('aria-label', 'Continue to create or join a game');
  } else {
    if (start.dataset.raceMode === 'online') delete start.dataset.raceMode;
    start.textContent = start.dataset.raceMode === 'again' ? 'RACE AGAIN' : 'START RACE';
    start.removeAttribute('aria-label');
  }
}
function ladderNote(): string {
  if (leverage !== '20x' || classesOpen()['50x']) return '';
  const goal = classGoals(ladderIds(), (c, id) => beatenOffline(id, c))['50x'];
  return `20x: <b>${goal.done} of ${goal.need}</b> tracks beaten. Beat them all to unlock 50x.`;
}
/** Offline kart screen, while this track still has to be beaten to open the next: say how. */
function unlockHint(): string {
  const i = tracks.findIndex((t) => t.id === activeTrack),
    next = tracks.slice(i + 1).find((t) => t.available);
  if (
    i < 0 ||
    !next ||
    AUTOMATION ||
    beatenOffline(TRACKS[tracks[i].id!].def.id) ||
    offlineOpen()[tracks.indexOf(next)]
  )
    return '';
  // Pump and 100x have no run of tracks to open.
  return leverage === 'pump' || leverage === '100x'
    ? ''
    : `<br>🔒 Finish 1st on <b>${leverage}</b> to unlock ${next.name}.`;
}
/** The line above the kart list: the track (offline) or what happens next (online). */
function carIntro(): string {
  if (raceMode !== 'online' && cupPending) {
    const run = cupRun?.cup === cupPending ? cupRun : null;
    const head = `<strong>${cupDef(cupPending).name.toUpperCase()}</strong> · race ${run ? raceIndex(run) + 1 : 1} of 4`;
    const kart = run ? garage.find((k) => k.spec.id === run.field[0]) : null;
    return `${head}<br>${trackHeadline()}${kart ? ` · your cup kart: ${kart.spec.name}` : ' · pick your kart for all four races'}`;
  }
  return raceMode === 'online' ? ONLINE_INTRO : trackHeadline();
}
function trackHeadline(): string {
  const id = tracks[trackIndex].id;
  const title = id ? TRACKS[id].intro : trackIntro();
  return title.split('<br>')[0] + ' · ' + (leverage === 'pump' ? 'Pump' : leverage);
}
const ONLINE_INTRO =
  '<strong>MULTIPLAYER</strong><br>Pick your kart, then create a game on any track or join one that is waiting for racers.';
let trackAheadTimer = 0;
function renderTrack() {
  const t = tracks[trackIndex];
  // Three kinds of lock: a track that is not built yet, one the player has not reached offline in any class, and one
  // reached but not open in the picked class (100x on a track not beaten on 50x yet). Only the first two hide it.
  const reachedAll = offlineReached(),
    reached = reachedAll[trackIndex];
  const locked = !offlineOpen()[trackIndex];
  const before = tracks
    .slice(0, trackIndex)
    .reverse()
    .find((x) => x.available);
  $('track-name').textContent = t.name;
  $('track-description').textContent = t.description;
  $('track-locked-text').textContent = t.available ? 'LOCKED' : 'COMING SOON';
  renderLeverage();
  const sim = t.id ? TRACKS[t.id].def.id : '';
  // missing here, and a lit pill did not say "beaten"), then PROGRESS for the whole picture.
  const classes = classesOpen();
  const pipClasses: { id: RaceClass; name: string }[] = [
    ...LEVERAGES,
    ...(pumpShown(classes) ? [{ id: 'pump' as const, name: 'PUMP' }] : []),
  ];
  const progress = document.createElement('button');
  progress.type = 'button';
  progress.className = 'lev-progress';
  progress.textContent = 'PROGRESS';
  progress.setAttribute('aria-label', 'Your progress: every track and class');
  progress.onclick = () => progressPanel.open();
  $('track-pips').replaceChildren(
    ...(t.available && sim
      ? pipClasses.map((l) => {
          const pip = document.createElement('span'),
            won = beatenOffline(sim, l.id),
            hidden = l.id === '100x' && !classes['100x'];
          pip.className = 'lev-pip lev-' + l.id + (won ? ' won' : '');
          pip.textContent = (won ? '✓ ' : '') + (hidden ? '?' : l.name);
          pip.title = (hidden ? '???' : l.name) + (won ? ': beaten' : ': not beaten yet');
          return pip;
        })
      : []),
    progress,
  );
  const why =
    leverage === '100x'
      ? 'BEAT THIS TRACK ON 50x FIRST'
      : 'FINISH 1ST ON ' + leverage + ' ON ' + (before?.name ?? 'THE TRACK BEFORE');
  $('track-state').textContent = !t.available
    ? 'COMING SOON · LOCKED'
    : locked
      ? (reached ? leverage + ' LOCKED · ' : 'LOCKED · ') + why
      : showcase
        ? 'PRACTICE · RESULTS ARE NOT SAVED'
        : 'AVAILABLE TO RACE';
  $('track-card').classList.toggle('is-locked', locked);
  trackOutline.setTrack(reached && t.id ? TRACKS[t.id].def : null, t.name, t.art);
  $('track-outline-controls').hidden = !reached;
  $('track-locked-visual').hidden = reached;
  $('track-art').style.background = reached ? '' : t.art;
  ($('track-continue') as HTMLButtonElement).disabled = locked;
  $('track-dots').replaceChildren();
  tracks.forEach((item, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    const open = reachedAll[i],
      why = item.available ? 'locked' : 'coming soon';
    dot.className = (i === trackIndex ? 'active ' : '') + (open ? '' : 'locked');
    dot.setAttribute('aria-label', item.name + (open ? '' : ' (' + why + ')'));
    dot.setAttribute('aria-pressed', String(i === trackIndex));
    dot.title = item.name + (open ? '' : ' · ' + why[0].toUpperCase() + why.slice(1));
    dot.onclick = () => {
      trackIndex = i;
      renderTrack();
    };
    $('track-dots').appendChild(dot);
  });
  // A track the player stays on for a moment starts arriving before CONTINUE; flicking through the tracks fetches none.
  clearTimeout(trackAheadTimer);
  if (!locked && t.id) {
    const id = t.id;
    trackAheadTimer = window.setTimeout(() => {
      if (menuStep === 'track' && tracks[trackIndex].id === id) fetchTrackAhead(id);
    }, 1200);
  }
}
$('landing-next').onclick = () => {
  audio.menu();
  showStep('mode');
};
$('landing-showcase').onclick = () => {
  audio.menu();
  topNavigate(location.pathname + '?clay');
};
$('mode-back').onclick = () => showStep('landing');
$('mode-offline').onclick = () => {
  raceMode = 'offline';
  // Open on the furthest track the player has reached.
  trackIndex = Math.max(0, offlineOpen().lastIndexOf(true));
  renderTrack();
  showStep('track');
};
$('mode-online').onclick = () => {
  if (guestOnly || showcase) return;
  if (!onlineServer) {
    online.open();
    return;
  }
  raceMode = 'online';
  $('intro').innerHTML = carIntro();
  showStep('car');
};
$('track-prev').onclick = () => {
  trackIndex = (trackIndex + tracks.length - 1) % tracks.length;
  renderTrack();
};
$('track-next').onclick = () => {
  trackIndex = (trackIndex + 1) % tracks.length;
  renderTrack();
};
$('track-back').onclick = () => (showcase ? topNavigate(location.pathname) : showStep('mode'));
/** Loading-screen backdrop for a track: its key art where we have one, over its menu gradient. */
function loadingArt(id: TrackId) {
  const image: Partial<Record<TrackId, string>> = { coral: 'track-coral-city.webp', downpour: 'track-downpour.webp' };
  const gradient = tracks.find((t) => t.id === id)?.art || 'radial-gradient(ellipse at 50% 60%,#0d5f8c,#041327 70%)';
  const file = image[id];
  return file ? `url("${import.meta.env.BASE_URL}ui/${file}") center/cover no-repeat,${gradient}` : gradient;
}
$('track-cups').onclick = () => openCups();
$('track-continue').onclick = () => {
  cupPending = null;
  void openKartScreen();
};
/** Build the picked track behind the loading card and open the kart screen for it (CONTINUE, and a cup's start). */
async function openKartScreen() {
  const t = tracks[trackIndex];
  // A cup race may run where its class is not open yet (cups have their own ladder; owner, 2026-11-29).
  if (!t.available || !t.id || (!cupPending && !offlineOpen()[trackIndex])) return;
  const id = t.id;
  const btn = $('track-continue') as HTMLButtonElement;
  btn.disabled = true;
  const intro = $('intro');
  const needsBuild = id !== activeTrack || !world;
  if (needsBuild) {
    // The track build and GPU warm-up happen behind a loading card instead of freezing the Kart screen.
    loading.show({ label: 'LOADING TRACK', title: t.name, tip: TRACKS[id].intro, art: loadingArt(id) });
    startButton.disabled = true;
  }
  intro.innerHTML = carIntro();
  showStep('car');
  const loadStart = performance.now();
  if (needsBuild) visitEvent('load', { track: TRACKS[id].def.id, cls: leverage });
  loadTrack = TRACKS[id].def.id;
  loadBegan = loadStart;
  try {
    await setTrack(id, (f, stage) => loading.update(f, stage));
    if (needsBuild && world)
      visitEvent('ready', {
        track: TRACKS[id].def.id,
        secs: (performance.now() - loadStart) / 1000,
        detail: loadSummary,
      });
  } catch (err) {
    // A failed load must not leave START dull: START builds the picked track again if none is in place.
    console.error('Track load failed', err);
    intro.textContent = 'Could not load this track.';
    btn.disabled = false;
    updateStartButton();
    void loading.hide();
    return;
  }
  btn.disabled = false;
  updateStartButton();
  intro.innerHTML = carIntro();
  if (needsBuild) {
    loading.update(1, 'Ready!');
    await loading.hide(650);
  }
}
window.addEventListener('keydown', (e) => {
  if (menuStep !== 'track' || e.repeat) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    trackIndex = (trackIndex + (e.key === 'ArrowLeft' ? -1 : 1) + tracks.length) % tracks.length;
    renderTrack();
  }
});
$('car-back').onclick = () => {
  cupPending = null;
  if (raceMode === 'online') {
    showStep('mode');
    return;
  }
  renderTrack();
  showStep('track');
};
// ---------------------------------------------------------------- wallet sign-in and profiles
// Online profiles (): one copy per wallet in the race Worker's lobby directory (no D1, no site
// Worker), plus a copy in this browser. The remote needs the wallet's signer, which only exists after sign-in,
// so it is wired in once the session reports a wallet (session.onChange below).
const RACE_SERVER = 'wss://suikart-race.tapdroponsui.workers.dev/lobby';
const configuredServer = import.meta.env.VITE_SUIKART_SERVER as string | undefined;
const profileServer = new URL(configuredServer || RACE_SERVER, location.href).origin.replace(/^ws/, 'http');
const profileStore = new SyncedProfileStore({ local: new LocalProfileStore() });
let walletSigner: WalletSigner | null = null;
const session = createSession({
  store: profileStore,
  controls,
  allowTestWallet: import.meta.env.DEV,
  inMenu: () => !running,
});
// NFT pictures on IPFS: a gateway that fails is swapped for the next one (ui/pictureFallback.ts).
installPictureFallback();
const walletPicker = createWalletPicker(() => session.testWallet());
const kartIcon = (id: string) => kartAvatarCache.get(id) ?? null;
const simTrackIds = () => tracks.filter((t) => t.available && t.id).map((t) => TRACKS[t.id!].def.id);
const profilePage = createProfilePage(session, {
  kartIcon,
  kartName: (id) => KARTS.find((k) => k.id === id)?.name ?? id,
  kartOpen,
  trackTitle: (simId) => {
    const t = (Object.keys(TRACKS) as TrackId[]).find((k) => TRACKS[k].def.id === simId);
    return t ? TRACKS[t].title : simId;
  },
  tracks: simTrackIds,
  openControls: () => controlsPanel.open(),
  controlsSummary: () => {
    const l = controlsLines();
    return `<b>Keyboard</b><br>${l.keyboard}${l.pad ? `<br><br><b>Controller</b><br>${l.pad}` : ''}`;
  },
  playHorn: (id) => playHorn(id),
  onLookChange: () => applyLook(),
  profilePlace: (a) => profileStore.where(a),
  // Signed-in usernames are locked to their wallet.
  // The server has the last word (a wallet whose name another wallet holds may still pick a new one).
  nameLocked: () => false,
  //  one wallet per name, in this browser only. Guests (no wallet) may use any name.
  claimName: async (name) => {
    if (gateWallet === null || session.address !== gateWallet) return 'ok';
    return claimName(name);
  },
});
profileStore.onPlace(() => profilePage.showPlace());
function askForName() {
  const p = session.profile;
  if (p && needsName(p) && !running && !profilePage.isOpen) profilePage.open({ welcome: true });
}
session.onChange((s) => {
  const next = s.kind === 'wallet' ? s.signer : null;
  if (next === walletSigner) return;
  const prevAddr = walletSigner?.address?.toLowerCase() ?? null;
  const nextAddr = next?.address?.toLowerCase() ?? null;
  walletSigner = next;
  if (prevAddr !== nextAddr) {
    try {
      online.resetSession();
    } catch {
      /* online menu not initialized yet */
    }
  }
  if (walletSigner) {
    profileStore.setRemote(new WalletProfileRemote(profileServer, () => walletSigner));
  } else {
    profileStore.setRemote(null);
  }
});
session.onChange(askForName);
const profileChip = mountProfileChip(session, {
  kartIcon,
  onClick: () => {
    if (session.profile) profilePage.open();
    else void connectWallet();
  },
});
/** CONNECT WALLET: pick a wallet, load (or start) its profile, and show the profile page the first time. */
function afterSignIn(st: { kind: string; address?: string }) {
  renderSession(); // Do not depend on the listener chain alone: the buttons must switch immediately.
  audio.menu();
  if (st.kind === 'wallet' && st.address) {
    setLocalWallet(normAddress(st.address));
    gateWallet = normAddress(st.address);
    askForName();
  }
}

async function connectWallet(note = '') {
  const w = await walletPicker.pick(note);
  if (!w) return;
  try {
    const st = await session.signIn(
      w,
      false,
      gatedChooser((addresses, hidden) => walletPicker.chooseAccount(w.name, addresses, hidden)),
      undefined,
      true,
    );
    afterSignIn(st);
  } catch (e) {
    const m = (e as Error).message || '';
    void connectWallet(/reject|denied|cancel/i.test(m) ? 'Connection cancelled.' : m || 'Could not connect.');
  }
}
$('connect-wallet').onclick = () => {
  if (session.profile) profilePage.open();
  else void connectWallet();
};
function renderSession() {
  const p = session.profile,
    status = $('wallet-status');
  status.textContent = p
    ? 'Signed in as ' + p.identity.name + '. Your profile and controls are saved.'
    : guestOnly
      ? 'Guest pass: Single Player, no wallet needed.'
      : 'Wallet optional. Jump in and race.';
  ($('landing-play-art') as HTMLImageElement).src =
    import.meta.env.BASE_URL + 'ui/' + (p ? 'premium-play.webp' : 'premium-play-as-guest.webp');
  $('landing-next').setAttribute('aria-label', p ? 'Play' : 'Play as guest');
  // Signed in, the wallet button above PLAY becomes the PROFILE button (same glass pill and gold band).
  ($('connect-wallet-art') as HTMLImageElement).src =
    import.meta.env.BASE_URL + (p ? 'ui/premium-profile.webp' : 'ui/premium-connect-wallet.webp');
  $('connect-wallet').setAttribute('aria-label', p ? 'Profile' : 'Connect Sui wallet');
  refreshControlHelp();
  applyLook();
  preselectKart();
  settleProfile();
  // Unlocks belong to the profile (or the guest's visit): redraw the kart boxes, fetch any newly open kart.
  if (!running) {
    renderKartSelection();
    updateStartButton();
  }
  loadOpenUnlocks();
  if (menuStep === 'mode') renderMode();
  else if (menuStep === 'track') renderTrack();
}
/**
 * Once a profile is loaded: pay out any badge its record has already earned (a record older than the badge),
 * and carry over tracks won as a guest earlier in this visit. Saves only when something changed.
 */
function settleProfile() {
  const p = session.profile;
  if (!p) return;
  const carry = RACE_CLASSES.flatMap((l) =>
    [...guestBeaten[l]].filter((id) => !p.offline.beaten[l].includes(id)).map((id) => [l, id] as const),
  );
  const owed =
    settleBadges(JSON.parse(JSON.stringify(p.record)), { tracks: simTrackIds(), karts: STARTER_KART_IDS }).length > 0;
  if (!carry.length && !owed) return;
  void session.update((x) => {
    for (const [l, id] of carry) if (!x.offline.beaten[l].includes(id)) x.offline.beaten[l].push(id);
    settleBadges(x.record, { tracks: simTrackIds(), karts: STARTER_KART_IDS });
  });
}
session.onChange(dressDrivers);
session.onChange(() => {
  renderSession();
  applyDash();
  touchUi.relayout();
});
dashReady = true;
applyDash();
// "I'm stuck with the admin wallet"). It used to go to whichever account this browser used last; when that was not
// the gate's wallet the game threw the player back to the gate, again and again.
// A guest pass reconnects no wallet (a plain guest, like a new player).
// Google sign-in returns to a fresh page load: the picker that started it is gone, so finish here
// from the id_token in the URL instead of leaving the player as a guest. Failures surface in the
// picker (with the failing stage) instead of only in the console.
const ret = googleReturn();
if (ret) {
  // A Google return finishes regardless of any stored wallet: onGuestPass() is just "no wallet stored
  // yet", which is exactly the first-time sign-in this resume exists for.
  const g = googleChoice();
  if ('error' in ret || !g) {
    clearGoogleReturn();
    void connectWallet(`Google sign-in failed: ${'error' in ret ? ret.error : 'not configured'}`);
  } else {
    // connect() clears the token from the URL once it has read it.
    const report = (e: unknown, where: string) => {
      const m = (e as Error).message;
      console.error('[zklogin] resume failed', where, e);
      void connectWallet(m.startsWith('Google sign-in failed') ? m : `Google sign-in failed (${where}): ${m}`);
    };
    void (async () => {
      let s;
      try {
        s = await session.signIn(g, false, undefined, undefined, true);
      } catch (e) {
        return report(e, 'session');
      }
      try {
        afterSignIn(s);
      } catch (e) {
        report(e, 'after sign-in');
      }
    })();
  }
} else if (!showcase) {
  void sessionMe().then((m) => {
    if (!onGuestPass()) session.autoReconnect(m ? (normAddress(m.address) ?? undefined) : undefined);
  });
}
// The kart icons are drawn after the models load: refresh anything showing a kart avatar.
let kartIconsSeen = 0;
setInterval(() => {
  if (kartAvatarCache.size !== kartIconsSeen) {
    kartIconsSeen = kartAvatarCache.size;
    profileChip.render();
    profilePage.render();
  }
}, 1000);
renderTrack();
if (showcase) {
  audio.core.onFirstGesture(() => audio.menu());
  $('profile-chip').style.display = 'none';
  $('track-cups').style.display = 'none';
  $('track-pips').style.display = 'none';
  $('track-heading').textContent = 'CLAY SHOWCASE';
  $('track-heading').setAttribute('aria-label', 'CLAY Showcase');
  $('track-back').querySelector('.t')!.textContent = 'Full game';
  showStep('track');
} else showStep('landing');

// The speaker button (volume panel) is for racing only: body.in-menu hides it on every menu screen.
function menu(show: boolean) {
  $('menu').style.display = show ? 'grid' : 'none';
  document.body.classList.toggle('in-menu', show);
  if (show && !onlineRace) {
    soloReg?.stop();
    cupReg?.stop();
  }
  if (show) {
    touchUi.releaseAll();
    touchItem = false;
    appShell.menusShown();
  } else appShell.raceShown();
  if (show) {
    session.menuShown();
    askForName();
  }
  // Light wheels while racing; full-detail wheels in the kart select showroom.
  setRaceWheels(karts, !show);
}
document.body.classList.add('in-menu');
function selectItems(on: boolean, save = true) {
  itemsOn = on;
  const sw = $('items-switch');
  sw.setAttribute('aria-checked', String(on));
  sw.querySelector('.items-switch-state')!.textContent = on ? 'ON' : 'OFF';
  if (save && !showcase)
    try {
      localStorage.setItem(ITEMS_KEY, on ? 'on' : 'off');
    } catch {
      /* private mode: the choice lasts for this visit */
    }
}
$('items-switch').onclick = () => selectItems(!itemsOn);
selectItems(itemsOn, false);
// ---------------------------------------------------------------- pause menu + controls help (playtest 2026-11-06)
// just these, no general item explainer).
const ITEM_HELP = Array.from({ length: ITEM_COUNT }, (_, i) => i + 1)
  .map(
    (id) =>
      `<li><img class="item-help-icon" src="${itemsView.iconUrl(id)}" alt=""><span><b>${ITEM_LABELS[id]}</b> ${ITEM_HELP_TEXT[id].tap}. <i>Hold:</i> ${ITEM_HELP_TEXT[id].hold}.</span></li>`,
  )
  .join('');
/** The keyboard and controller lines of the help, from the player's own mapping. */
function controlsLines() {
  const k = controls.config.keyboard,
    t = (a: keyof typeof k) => bindingText(k[a]);
  const p = controls.pads.current,
    pb = p ? controls.padConfig(p).bindings : null,
    pt = (a: keyof typeof k) => (pb ? bindingText(pb[a], p!.standard) : '');
  const lk = t('look');
  return {
    keyboard: `${t('gas')} gas · ${t('brake')} brake · ${t('left')} left · ${t('right')} right · ${t('drift')} drift · ${t('item')} item${lk ? ` · ${lk} look back` : ''} · ${t('horn')} horn`,
    pad:
      p && pb
        ? `${pt('gas')} gas · ${pt('brake')} brake · ${pt('left')} left · ${pt('right')} right · ${pt('drift')} drift · ${pt('item')} item · ${pt('pause')} pause`
        : '',
  };
}
function controlsHtml() {
  const l = controlsLines();
  // On a phone or tablet the keyboard lines are no use and push the items off a small screen.
  const touchOnly = touchUi.active && !l.pad;
  const tip = touchOnly && touchUi.settings.autoGas ? '<b>tap BOOST</b>' : '<b>double-tap gas</b> for boost';
  return `${touchOnly ? '' : `<h3>Keyboard</h3><p class="ph-keys">${l.keyboard}</p>`}
<p class="ph-tip">When <b>BOOST READY</b> shows, ${tip}.</p>
<h3>Items</h3><ul class="ph-items">${ITEM_HELP}</ul>`;
}
/** The line under START RACE and the pause help follow the mapping. */
function refreshControlHelp() {
  const l = controlsLines(),
    el = document.getElementById('control-help');
  if (el)
    el.innerHTML =
      touchUi.active && !l.pad
        ? `Touch: ${touchUi.helpLine()}`
        : `Keyboard: ${l.keyboard}${l.pad ? '<br>Controller: ' + l.pad : ''}`;
  const help = document.querySelector('#pause-menu .pause-help');
  if (help) help.innerHTML = controlsHtml();
  // The key shown on the HUD's item slot.
  const slotKey = document.querySelector('#item-slot .item-key'),
    first = controls.config.keyboard.item[0];
  if (slotKey) slotKey.textContent = first ? bindingText([first]) : '';
}
const pauseEl = document.createElement('div');
pauseEl.id = 'pause-menu';
pauseEl.hidden = true;
pauseEl.innerHTML = `<div class="pause-card" role="dialog" aria-modal="true" aria-labelledby="pause-title">${ktitle('Paused', 'pause-title')}
<div class="pause-buttons">${kb('Resume', { id: 'pause-resume', look: 'gold', icon: 'resume', size: 'lg' })}${kb('Restart', { id: 'pause-restart', icon: 'again' })}${kb('Controller & keys', { id: 'pause-controls', icon: 'controls', attrs: 'hidden' })}${kb('Touch controls', { id: 'pause-touch', icon: 'touch' })}${kb('Report a bug', { id: 'pause-report', icon: 'bug', attrs: 'hidden' })}${kb('Quit to menu', { id: 'pause-quit', look: 'quiet', icon: 'exit' })}</div>
<div class="pause-help"></div><p><a style="color:#bfe9ff" href="https://sketchfab.com/3d-models/soft-coral-set-256355f15fcb4095af17b75ae572bff0" target="_blank" rel="noopener noreferrer">Soft Coral Set by Kanna-Nakajima (CC BY)</a> · adapted for Coral City</p>${kb('Got it', { id: 'help-close', look: 'gold', icon: 'check', attrs: 'hidden' })}</div>`;
document.body.appendChild(pauseEl);
const pauseStyle = document.createElement('style');
pauseStyle.textContent = `#pause-menu{position:fixed;inset:0;z-index:40;display:grid;place-items:center;padding:16px;
 background:radial-gradient(120% 90% at 50% 40%,#04263acc,#010a12ee)}
#pause-menu[hidden]{display:none}
#pause-menu .pause-card{position:relative;width:min(92vw,420px);max-height:92vh;overflow:auto;padding:20px 22px 22px;text-align:center;border-radius:26px;
 background:radial-gradient(120% 70% at 50% 0%,#1d6f9a66,transparent 60%),linear-gradient(180deg,#0d3550f5,#071d30f7);
 border:1.5px solid #8fe6ffaa;box-shadow:0 0 0 4px #0a2a4499,0 0 0 5.5px #63d8ff33,0 18px 50px #000c,inset 0 1px 0 #ffffff40;scrollbar-width:thin}
#pause-menu .pause-buttons{display:grid;gap:12px;margin:6px 8px 0}
#pause-menu .pause-buttons .kb{width:100%;min-height:46px}
#pause-menu .pause-buttons .kb.lg{min-height:56px}
#pause-menu .pause-buttons .kb[hidden],#pause-menu #help-close[hidden]{display:none!important}
#pause-menu #help-close{margin:14px auto 0;min-width:160px}
.pause-help{margin-top:16px;text-align:left;font-size:13.5px;line-height:1.45;color:#d8ecf7}
.pause-help:empty{display:none}
.pause-help h3{display:flex;align-items:center;gap:10px;margin:12px 0 6px;font:italic 900 12px/1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#ffdc62}
.pause-help h3::after{content:"";flex:1 1 auto;height:1.5px;background:linear-gradient(90deg,#63d8ff88,#63d8ff00)}
.pause-help p{margin:0 0 6px}.pause-help .ph-keys{color:#bfe9ff}
.pause-help .ph-tip{padding:7px 11px;border-radius:12px;background:#ffc61a1c;border:1px solid #ffc61a55;color:#fff3c4}
.pause-help .ph-items{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.pause-help .ph-items li{display:flex;align-items:flex-start;gap:10px;padding:6px 8px;border-radius:12px;background:#0f365099;border:1px solid #63d8ff26}
.pause-help .ph-items b{color:#fff;margin-right:2px}.pause-help .ph-items i{color:#9fe8ff;font-style:normal;font-weight:700}
.pause-help .item-help-icon{width:30px;height:30px;flex:0 0 auto;margin-top:1px}
#pause-btn{position:fixed;top:12px;left:50%;transform:translateX(64px);z-index:6;width:40px;height:40px;padding:0;border-radius:50%;font-size:16px;background:#13475cd0;border:2px solid #63d8ffa0}
body.in-menu #pause-btn,body.online-race #pause-btn{display:none}#controls-row{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}#controls-row button{width:auto!important;flex:0 0 auto}`;
document.head.appendChild(pauseStyle);

let gateWallet: string | null = null,
  lastWallet: string | null = session.address,
  leaving = false;
async function leaveSession(switchTo?: { wallet: string; address: string }) {
  if (leaving) return;
  leaving = true;
  try {
    if (switchTo) sessionStorage.setItem(GATE_SWITCH_KEY, JSON.stringify(switchTo));
    else sessionStorage.removeItem(GATE_SWITCH_KEY);
  } catch {}
  await profileStore.flush().catch(() => {});
  setLocalWallet(null);
  await signOut();
  topNavigate('/');
}
function followGate() {
  const now = session.address,
    prev = lastWallet;
  lastWallet = now;
  if (!gateWallet) return;
  const st = session.state;
  if (st.kind === 'wallet' && normAddress(st.address) !== gateWallet)
    void leaveSession({ wallet: st.wallet.name, address: st.address });
  else if (prev && !now) void leaveSession();
}
session.onChange(followGate);
visitEvent('open');
void sessionMe().then((m) => {
  // Single Player stats and the visit log (local only): everyone, wallet or guest.
  if (!AUTOMATION && !showcase) {
    enableSoloStats(soloSnapshot);
    enableVisitLog();
    startPresence();
    onPlayersOnline(() => renderMode());
  } else disableVisitLog();
  if (showcase || !m) return;
  gateWallet = normAddress(m.address);
  setLocalWallet(gateWallet);
  followGate();
});
/** The pause card's heading (PAUSED, or HOW TO PLAY for the ? CONTROLS help). */
const setPauseTitle = (t: string) => {
  const w = document.querySelector('#pause-title .kt-words');
  if (w) w.textContent = t;
};
// Pause is single player only: in a multiplayer race the server keeps the race going.
let userPaused = false;
function canPause() {
  return (running || userPaused) && !netRace && !devMpTarget && !playerState().finished;
}
function setUserPause(v: boolean) {
  if (v === userPaused || !canPause()) return;
  userPaused = v;
  running = !v;
  last = performance.now();
  keys.clear();
  touchUi.releaseAll();
  touchItem = false;
  touchLook = false;
  pauseEl.hidden = !v;
  $('help-close').hidden = true;
  for (const id of ['pause-resume', 'pause-restart', 'pause-quit']) $(id).hidden = false;
  $('pause-restart').hidden = cupRace;
  setPauseTitle('Paused');
  $('pause-touch').hidden = false;
  $('pause-controls').hidden = !session.profile;
  audio.setPaused(v);
  if (v) ($('pause-resume') as HTMLButtonElement).focus();
}
function showControlsHelp() {
  pauseEl.hidden = false;
  setPauseTitle('How to play');
  $('help-close').hidden = false;
  for (const id of ['pause-resume', 'pause-restart', 'pause-controls', 'pause-quit', 'pause-touch'])
    $(id).hidden = true;
  ($('help-close') as HTMLButtonElement).focus();
}
$('help-close').onclick = () => {
  pauseEl.hidden = true;
};
$('pause-resume').onclick = () => {
  appShell.enterFromTap();
  setUserPause(false);
};
$('pause-controls').onclick = () => {
  if (session.profile) controlsPanel.open();
};
$('pause-touch').onclick = () => touchUi.openPanel(() => ($('pause-resume') as HTMLButtonElement).focus());
// Speed in km/h or mph lives in the profile only (Dashboard tab; owner, 2026-11-23).
refreshControlHelp();
controls.pads.onChange(refreshControlHelp);
$('pause-restart').onclick = () => {
  if (cupRace) return; // no retries in a cup
  appShell.enterFromTap();
  setUserPause(false);
  audio.stopRace(0.1, true);
  beginRace();
};
$('pause-quit').onclick = () => {
  soloEnd('quit');
  setUserPause(false);
  running = false;
  audio.stopRace(0.3);
  audio.menu();
  // Quitting a cup race counts it as last and goes back to the tracks, where CUPS carries the cup on.
  if (cupRace) {
    cupQuitRace();
    renderTrack();
    showStep('track');
  } else showStep('car');
  menu(true);
};
{
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'pause-btn';
  b.setAttribute('aria-label', 'Pause');
  b.textContent = '❚❚';
  b.onclick = () => setUserPause(true);
  // On touch, pause as the finger lands: a tap made while the other thumb is still steering never becomes a click.
  b.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      e.preventDefault();
      setUserPause(true);
    }
  });
  document.body.appendChild(b);
}
// Touch: hold the eye to look back (it sits beside the pause button on the visor dashboard).
{
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'look-btn';
  b.setAttribute('aria-label', 'Look back (hold)');
  b.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.4-6 9-6 9 6 9 6-3.4 6-9 6-9-6-9-6z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M8 20.5 4.5 17 8 13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const down = (e: PointerEvent) => {
    e.preventDefault();
    touchLook = true;
    try {
      b.setPointerCapture(e.pointerId);
    } catch {
      /* fine */
    }
    b.classList.add('held');
  };
  const up = () => {
    touchLook = false;
    b.classList.remove('held');
  };
  b.addEventListener('pointerdown', down);
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  document.body.appendChild(b);
}
// pause menu of a race against the CPUs. The kart screen keeps the help card. A guest plays with the standard controls.
{
  const row = document.createElement('div');
  row.id = 'controls-row';
  $('race-settings').after(row);
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'controls-btn';
  b.className = 'kb sm quiet';
  b.innerHTML = `${ICONS.controls}<span class="t">Controls</span>`;
  b.onclick = showControlsHelp;
  row.append(b);
  // Touch devices only (CSS): steering style and gas, for everyone (device settings).
  const t = document.createElement('button');
  t.type = 'button';
  t.id = 'touch-btn';
  t.className = 'kb sm';
  t.innerHTML = `${ICONS.touch}<span class="t">Touch controls</span><i class="new-tag" aria-hidden="true">NEW</i>`;
  row.append(t);
  // A NEW tag on it until the panel has been opened once on a phone that has the SCREEN row (sideways or upright).
  const SEEN = 'suikart.sideways.seen';
  const tagNew = () => {
    let seen = true;
    try {
      seen = !!localStorage.getItem(SEEN);
    } catch {
      /* blocked: no tag */
    }
    t.classList.toggle('has-new', !seen && sidewaysOffered(innerWidth, innerHeight, touchUi.active, isFramed()));
  };
  tagNew();
  addEventListener('resize', tagNew);
  t.onclick = () => {
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      /* fine */
    }
    t.classList.remove('has-new');
    touchUi.openPanel();
  };
}
// Results screen: Enter races again (unless a button has focus, which handles Enter itself).
window.addEventListener('keydown', (e) => {
  if (!resultsState || e.key !== 'Enter' || e.repeat || controlsPanel.isOpen || profilePage.isOpen) return;
  if ((document.activeElement as HTMLElement | null)?.closest?.('#results button')) return;
  e.preventDefault();
  resultsScreen.confirm();
});
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || controlsPanel.isOpen) return;
  if (!pauseEl.hidden && !userPaused) {
    pauseEl.hidden = true;
    return;
  }
  if (canPause()) {
    e.preventDefault();
    setUserPause(!userPaused);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && canPause() && introLeft <= 0) setUserPause(true);
});
function showReefRecords(trackId: string, live: boolean) {
  if (trackId !== REEF_TRACK) return;
  const ask = live ? fetchReef().then((r) => (r.ok ? r.records : null)) : fetchReefDaily();
  void ask.then((records) => {
    if (!records || race?.track.id !== REEF_TRACK) return;
    setReefRecords(records);
    const me = session.address;
    if (me && Object.values(records).some((x) => x?.address === me))
      void session.update((x) => {
        grantBadge(x.record, 'snorkel-reef-record');
      });
  });
}
function beginRace() {
  // A Restart ends the race being driven (a Race Again after the results has nothing left to send).
  soloEnd('restart');
  // Offline: the player's kart and five starters (an online race may have left other players' karts in the field).
  // A cup race keeps the cup's field, and is marked as being driven: a page closed now counts it as last.
  if (!devMpTarget) setField(cupRace && cupRun ? cupField(cupRun) : offlineField(myKart));
  if (cupRace && cupRun) {
    cupRun = { ...cupRun, racing: true };
    saveCupRun();
  }
  touchUi.raceStart();
  touchItem = false;
  if (devMpTarget && !netRace)
    void startDevMp(devMpTarget, karts[0].spec.id).then((m) => {
      netRace = m;
    });
  delete ($('start') as HTMLButtonElement).dataset.raceMode;
  reset();
  frameWatch.reset();
  resolution.reset();
  running = true;
  last = performance.now();
  menu(false);
  // Play the track's opening shot first; the 5-4-3-2-1 starts once the camera has settled behind the kart.
  if (!devMpTarget) {
    introLeft = INTRO_SECONDS;
    $('countdown').textContent = '';
    // Reg in a cup race: his hello starts with the opening shot (the module may still be loading on the first race).
    if (cupRace) {
      if (cupReg) startCupReg();
      else
        void prepCupReg().then(() => {
          if (introLeft > 1) startCupReg();
        });
    }
  } else startCountdown();
  void audio.startRace(karts.length, currentPace());
  if (!devMpTarget && !showcase) {
    soloStart({ track: race.track.id, cls: leverage, kart: karts[0].spec.id, items: itemsOn, quality });
    visitEvent('race', { track: race.track.id, cls: leverage, secs: getReadySecs });
    getReadySecs = null;
  }
  if (!showcase) showReefRecords(race.track.id, false);
}
$('start').onclick = async () => {
  if (!fieldReady() || startButton.disabled || !kartOpen(myKart.spec.id)) return;
  // Tilt steering on iPhone needs its motion permission asked from this tap, and fullscreen needs the tap too,
  // before anything waits.
  void touchUi.prepare();
  if (raceMode !== 'online') appShell.enterFromTap();
  // Online: the kart is chosen, now create a game or join one.
  if (raceMode === 'online') {
    online.open();
    return;
  }
  // A cup's kart screen: this START starts the cup, or its next race.
  cupStartRace();
  // A cup race is always on the cup's next track, whatever track is built now.
  const cupTrack =
    cupRace && cupRun ? tracks.find((t) => t.id && TRACKS[t.id].def.id === nextTrack(cupRun!))?.id : null;
  if (AUTOMATION && world && (!cupTrack || cupTrack === activeTrack)) {
    beginRace();
    return;
  }
  // Make sure the chosen track is built before racing (e.g. ?auto or a direct START).
  await loadAndRace(cupTrack ?? (world && activeTrack ? activeTrack : (tracks[trackIndex].id ?? 'coral')));
};
async function loadAndRace(id: TrackId): Promise<boolean> {
  startButton.disabled = true;
  const needsBuild = id !== activeTrack || !world;
  if (!AUTOMATION)
    loading.show({
      label: 'GET READY',
      title: TRACKS[id].title,
      tip: $('control-help').innerHTML,
      art: loadingArt(id),
    });
  const loadStart = performance.now();
  if (needsBuild) visitEvent('load', { track: TRACKS[id].def.id, cls: leverage });
  loadTrack = TRACKS[id].def.id;
  loadBegan = loadStart;
  try {
    if (needsBuild) {
      await setTrack(id, (f, stage) => loading.update(f * 0.85, stage));
      if (!world) throw new Error('track did not load');
    }
    if (!AUTOMATION) {
      // The karts' far-away copies and race wheels may still be arriving on a slow connection. The race waits for
      // them here (20 s at most), so it does not start on showroom wheels and swap them mid-lap.
      loading.update(needsBuild ? 0.85 : 0, 'Fetching karts');
      await Promise.race([starterExtras, new Promise((r) => setTimeout(r, 20_000))]);
      // Swap in the race wheels behind the card, then make sure every kart LOD, race wheel and effect is on the
      // GPU so the opening shot starts without a hitch.
      menu(false);
      await warmScene(null, (f) =>
        loading.update((needsBuild ? 0.85 : 0) + (needsBuild ? 0.15 : 1) * f, 'Warming up engines'),
      );
      loading.update(1, 'Go!');
      await loading.held(550);
    }
  } catch (err) {
    console.error('Race start failed', err);
    $('intro').textContent = 'Could not load this track.';
    menu(true);
    startButton.disabled = false;
    void loading.hide();
    return false;
  }
  if (needsBuild)
    visitEvent('ready', {
      track: TRACKS[id].def.id,
      secs: (performance.now() - loadStart) / 1000,
      detail: loadSummary,
    });
  startButton.disabled = false;
  getReadySecs = AUTOMATION ? null : (performance.now() - loadStart) / 1000;
  // The opening shot starts as the card fades, so none of it plays hidden behind it.
  beginRace();
  void loading.hide();
  return true;
}
function showCountdown(text: string, go: boolean) {
  const el = $('countdown');
  el.textContent = text;
  el.className = '';
  void el.offsetWidth;
  el.className = go ? 'pop go' : 'pop';
}
function startCountdown() {
  countdownLeft = COUNTDOWN_SECONDS;
  countdownShown = -1;
  audio.countdownStart();
  tickCountdown(0);
  if (soloReg && !onlineRace && !netRace && !cupRace) {
    const p = session.profile;
    soloReg.start(
      race,
      p
        ? {
            name: p.identity.name,
            ...(p.look.plate ? { tag: p.look.plate } : {}),
            races: p.record.online | 0,
            streak: p.record.onlineStreak | 0,
          }
        : {},
    );
  }
}
/** Holds the race still for COUNTDOWN_SECONDS (every track, every mode), then flashes GO!. Returns true while holding. */
/**
 * Online races: the countdown follows the server (its start message and its GO), not a local timer,
 * so a slow device or a long track load can't leave the kart parked while the race is already on.
 */
function tickOnlineCountdown(c: NetClient) {
  if (!c.start || c.startAt === null) return;
  let d: number;
  if (c.status === 'countdown')
    d = countdownDigit(Math.max(0.001, c.start.countdownTicks / 60 - (performance.now() - c.startAt) / 1000));
  else d = 0;
  if (d === countdownShown) return;
  countdownShown = d;
  audio.countdown(d);
  if (d === 0) touchUi.buzz('go');
  if (d > 0) showCountdown(String(d), false);
  else {
    showCountdown('GO!', true);
    setTimeout(() => {
      if (countdownShown === 0) $('countdown').textContent = '';
    }, 900);
  }
}
/**
 * Seconds until GO: the opening shot plus the countdown offline, the server's countdown online, 0 once the race
 * is on. In the menus (and online before the countdown starts) it is a long way off. Sno-Fi Summit's Yeti gets
 * up during the countdown on this.
 */
function secondsToGo(): number {
  if (!running) return 99;
  if (race.tick > 0) return 0;
  if (onlineRace && netRace) {
    const c = netRace.client;
    if (c.status === 'countdown' && c.start && c.startAt !== null)
      return Math.max(0, c.start.countdownTicks / 60 - (performance.now() - c.startAt) / 1000);
    return c.status === 'racing' || c.status === 'finished' ? 0 : 99;
  }
  if (introLeft > 0) return introLeft + COUNTDOWN_SECONDS;
  return Math.max(0, countdownLeft);
}
function tickCountdown(dt: number): boolean {
  if (countdownLeft <= 0) return false;
  countdownLeft -= dt;
  const d = countdownDigit(countdownLeft);
  if (d !== countdownShown) {
    countdownShown = d;
    audio.countdown(d);
    if (d === 0) touchUi.buzz('go');
    if (d > 0) showCountdown(String(d), false);
    else {
      showCountdown('GO!', true);
      setTimeout(() => {
        if (countdownLeft <= 0) $('countdown').textContent = '';
      }, 900);
    }
  }
  return countdownLeft > 0;
}
// ------------------------------------------------------------------ race loop
// Gameplay runs in the shared, headless, fixed-timestep simulation
// (shared/sim), the same code an authoritative server runs. This file only
// gathers input, steps the sim at exactly 60 Hz, interpolates the rendered
// karts between the last two ticks, and turns sim events into VFX and sounds.
// Suspension, body pitch/roll and wheel spin are client-side visuals.
/** Never run more than this many ticks in one frame; drop older backlog. */
const MAX_TICKS_PER_FRAME = 5;
const tmpOrigin = new THREE.Vector3();
function forward(yaw: number) {
  return new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
}
function lerpAngle(a: number, b: number, t: number) {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
}
/** `advance`: true exactly once per sim tick (the touch BOOST pulse and auto-gas count ticks); false to peek. */
function humanControls(advance = true): Inputs {
  // Keyboard, controller and touch, through the player's mapping (src/input/bindings.ts holds the fairness rules).
  return controls.read(keys, readTouch(advance));
}
/** Phone buzz for the player's own boosts and bumps (touch controls, Android; BUZZ in TOUCH CONTROLS). */
function buzzFor(e: RaceEvent) {
  if (e.type === 'manualBoost' || e.type === 'driftBoost' || e.type === 'padBoost') touchUi.buzz('boost');
  else if (e.type === 'itemHit') touchUi.buzz('hit');
  else if (e.type === 'scrape' || e.type === 'impact') touchUi.buzz('wall');
}
/** Drift charge tier last buzzed (0 = none): one buzz as each tier is reached. */
let driftBuzzTier = 0;
/** Controller rumble for the player's own knocks (client only; off per controller in the Controls panel). */
function rumbleFor(e: RaceEvent) {
  if (e.type === 'impact') controls.rumble(0.35 + 0.4 * Math.min(1, e.intensity), 0.5, 140);
  else if (e.type === 'landing') controls.rumble(0.2 + 0.5 * Math.min(1, e.intensity), 0.3, 120);
  else if (e.type === 'fall') controls.rumble(0.8, 0.8, 380);
  else if (e.type === 'stuck' && e.intensity >= 1) controls.rumble(0.6, 0.3, 220);
}
/** Karts farther than this from the camera throw fewer particles (m). */
const FULL_VFX_DISTANCE = 45;
const tmpRearL = new THREE.Vector3(),
  tmpRearR = new THREE.Vector3();
/**
 * Where a kart's rear tyres meet the road right now (into tmpRearL / tmpRearR), for its drift sparks. Read once
 * from the model's rear wheels; a kart without named rear wheels gets the usual spots.
 */
function rearContacts(k: Kart, s: RaceState['karts'][number]) {
  if (!k.rear || k.rear.of !== k.wheels[0]) {
    const r = (k.rear = { lx: -0.8, lz: -1.18, rx: 0.8, rz: -1.18, of: k.wheels[0] });
    const a = k.body.getObjectByName('wheel_RL') ?? k.wheels.find((w) => w.name === 'wheel_RL');
    const b = k.body.getObjectByName('wheel_RR') ?? k.wheels.find((w) => w.name === 'wheel_RR');
    if (a && b) {
      k.group.updateMatrixWorld(true);
      k.group.worldToLocal(a.getWorldPosition(tmpRearL));
      k.group.worldToLocal(b.getWorldPosition(tmpRearR));
      // Whichever is on the kart's right goes second. (Ignored if the model's wheels are somewhere odd.)
      const [l, rt] = tmpRearL.x <= tmpRearR.x ? [tmpRearL, tmpRearR] : [tmpRearR, tmpRearL];
      if (l.x < -0.3 && rt.x > 0.3 && l.x > -1.8 && rt.x < 1.8 && l.z < 0 && rt.z < 0) {
        r.lx = l.x;
        r.lz = l.z;
        r.rx = rt.x;
        r.rz = rt.z;
      }
    }
  }
  const r = k.rear,
    sin = Math.sin(s.yaw),
    cos = Math.cos(s.yaw);
  tmpRearL.set(s.pos.x + cos * r.lx + sin * r.lz, s.pos.y, s.pos.z - sin * r.lx + cos * r.lz);
  tmpRearR.set(s.pos.x + cos * r.rx + sin * r.rz, s.pos.y, s.pos.z - sin * r.rx + cos * r.rz);
}
// Visual-only randomness stays here: the sim reports that a kart is drifting
// or boosting on a tick, and the client decides whether to spawn a particle.
function handleRaceEvents(events: readonly RaceEvent[]) {
  for (const e of events) {
    if ((e.type === 'itemHit' || e.type === 'bump' || e.type === 'impact') && e.kart >= 0)
      karts[e.kart]?.driver.hit(e.type === 'itemHit' ? 1.2 : e.type === 'bump' ? 0.6 : 0.4);
    audio.onRaceEvent(e, race);
    if (e.kart === 0) {
      rumbleFor(e);
      buzzFor(e);
      noteRaceEvent(e);
    }
    if (e.type === 'pump') pumpStep();
    if (e.kart < 0) continue; // race-wide events (the storm, a Pump step) have no kart
    const k = karts[e.kart],
      s = race.karts[e.kart];
    tmpOrigin.set(s.pos.x, s.pos.y, s.pos.z);
    const near = e.kart === cameraKart || tmpOrigin.distanceToSquared(camera.position) < FULL_VFX_DISTANCE ** 2;
    switch (e.type) {
      case 'drift':
        // Sparks off the rear tyre on the inside of the turn, flung out that way, more and bigger as the drift charges
        // the outside, tried first, was the wrong side). The sim turns the kart with yaw -= steer (forward =
        // (sin yaw, cos yaw)), so the inside is sign(steer) * (-cos yaw, sin yaw).
        if (!s.airborne && s.steer !== 0 && Math.random() < DT * 22) {
          rearContacts(k, s);
          const turn = Math.sign(s.steer);
          effects.drift(
            tmpRearL,
            tmpRearR,
            s.vel.x,
            s.vel.z,
            -turn * Math.cos(s.yaw),
            turn * Math.sin(s.yaw),
            driftTier(s.charge),
            e.kart === 0 ? playerTint : undefined,
            near,
          );
        }
        break;
      case 'boost':
        if (Math.random() < DT * 25)
          effects.emitBoost(
            k.body,
            k.group,
            k.wheels,
            k.spec.style,
            s.yaw,
            false,
            e.kart === 0 ? playerTint : undefined,
          );
        break;
      case 'driftBoost':
        effects.emitBoost(k.body, k.group, k.wheels, k.spec.style, s.yaw, true, e.kart === 0 ? playerTint : undefined);
        break;
      case 'manualBoost':
        effects.emitBoost(k.body, k.group, k.wheels, k.spec.style, s.yaw, true, e.kart === 0 ? playerTint : undefined);
        if (e.kart === 0) nitroFlash = performance.now();
        break;
      case 'padBoost':
        effects.emitBoost(k.body, k.group, k.wheels, k.spec.style, s.yaw, true, e.kart === 0 ? playerTint : undefined);
        break;
      case 'impact': {
        // Another kart right beside it: they met between the two. Otherwise it drove into something.
        let x = s.pos.x + Math.sin(s.yaw) * 1.2,
          z = s.pos.z + Math.cos(s.yaw) * 1.2;
        for (const o of race.karts) {
          if (
            o === s ||
            Math.abs(o.pos.y - s.pos.y) > 1.5 ||
            Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z) > 2 * KART_RADIUS + 0.8
          )
            continue;
          x = (o.pos.x + s.pos.x) / 2;
          z = (o.pos.z + s.pos.z) / 2;
          break;
        }
        effects.impact(x, s.pos.y + 0.7, z, e.intensity, s.vel.x, s.vel.z, near);
        break;
      }
      case 'stuck':
        if (e.intensity < 0.5) {
          k.surfaceStuck = true;
          break;
        }
        k.surfaceStuck = false;
        effects.impact(s.pos.x, s.pos.y + 0.7, s.pos.z, 0.9, s.vel.x, s.vel.z, near);
        break;
      case 'scrape': {
        // Wall contact (the sim caps speed like the edge strip): sparks where the kart's flank meets the wall. The
        // sim does not say which wall, so it is worked out the way the sim does: the rail the kart is up against.
        const geo = geometryFor(race.track, s.route),
          loc = geo.nearest(s.pos.x, s.pos.z, s.progress);
        const c = geo.sample(loc.progress, 0),
          rail = geo.guardrailAt(loc.progress);
        const dx = s.pos.x - c.x,
          dz = s.pos.z - c.z,
          d = Math.hypot(dx, dz) || 1,
          sgn = loc.lateral >= 0 ? 1 : -1,
          lat = sgn * d;
        // (ux,uz) points to the driver's left; `side` is +1 on the left rail, -1 on the right.
        const ux = (dx / d) * sgn,
          uz = (dz / d) * sgn,
          side = rail.max - lat < lat - rail.min ? 1 : -1,
          reach = KART_RADIUS * 0.85;
        effects.wall(
          e.kart,
          s.pos.x + ux * side * reach,
          s.pos.y,
          s.pos.z + uz * side * reach,
          -ux * side,
          -uz * side,
          s.vel.x,
          s.vel.z,
          e.intensity,
          near,
        );
        break;
      }
      case 'landing':
        k.landingForce = e.intensity;
        k.landingTime = 0;
        effects.landing(s.pos.x, s.pos.y, s.pos.z, e.intensity, s.vel.x, s.vel.z, near);
        break;
    }
  }
}
function runTicks(frameDt: number) {
  tickAccumulator += frameDt;
  let ticks = 0;
  while (tickAccumulator >= DT && ticks < MAX_TICKS_PER_FRAME) {
    for (let i = 0; i < karts.length; i++) {
      const k = karts[i],
        s = race.karts[i];
      k.prevX = s.pos.x;
      k.prevY = s.pos.y;
      k.prevZ = s.pos.z;
      k.prevYaw = s.yaw;
    }
    if (netRace && onlineAfter && netRace.client.status !== 'racing' && netRace.client.status !== 'countdown') {
      // The server has sent its result (or gone): nothing more of the race comes from it, so the field runs on
      // here behind the results, as offline.
      if (race.finished) race.finished = false;
      handleRaceEvents(stepRace(race, []));
    } else if (netRace) {
      // Online: the server is authoritative; render its view.
      const c = netRace.client,
        pv = AUTOPILOT ? c.predicted : null;
      c.tick(pv && c.you >= 0 ? aiInputsFor(pv, c.you) : humanControls());
      const v = netRace.view();
      if (v) {
        race = v;
        handleRaceEvents(onlineEvents(netRace));
      }
    } else {
      // Behind the results screen, once every kart is in: keep the sim ticking so the hazards and the track's set
      // pieces keep moving (finished karts just roll on; stepRace sets finished again at the end of the tick).
      if (race.finished && resultsState) race.finished = false;
      const ev = stepRace(race, [humanControls()]);
      soloReg?.step(race, ev);
      cupReg?.step(race, ev);
      handleRaceEvents(ev);
    }
    trackLaps();
    tickAccumulator -= DT;
    ticks++;
    if (playerState().finished && !resultsState && !onlineAfter) break;
  }
  // A long stall (slow device, debugger) slows the game down instead of
  // fast-forwarding through a burst of unseen ticks.
  if (ticks === MAX_TICKS_PER_FRAME) tickAccumulator = Math.min(tickAccumulator, DT);
}
/**
 * Online races (2026-11-24): the race's events for this tick, in the view's kart order (the player first), so online
 * races are heard and shown like offline ones: items, boosts, hits, walls, landings, a Pump step, the Yeti waking.
 * Until then nothing was passed on and Multiplayer was almost silent. Drift sparks and boost flames are not sent by
 * the server (they fire every tick): for rivals they are read off the karts here, like the sim does.
 */
const lastCharge: number[] = [];
function onlineEvents(mp: NetRace): RaceEvent[] {
  const start = mp.client.start;
  if (!start) return [];
  const order = renderOrder(start),
    view = new Map(order.map((server, i) => [server, i]));
  const out: RaceEvent[] = [];
  for (const e of mp.client.drainEvents()) {
    const kart = e.kart < 0 ? e.kart : view.get(e.kart);
    if (kart !== undefined) out.push({ ...e, kart });
  }
  for (let i = 1; i < race.karts.length; i++) {
    const k = race.karts[i];
    if (k.finished) {
      lastCharge[i] = 0;
      continue;
    }
    if (k.charge > (lastCharge[i] ?? 0) + 1e-4 && !k.airborne) out.push({ type: 'drift', kart: i, intensity: 1 });
    lastCharge[i] = k.charge;
    if (k.boost > 0 && k.speed > 12 * SPEED_SCALE) out.push({ type: 'boost', kart: i, intensity: 1 });
  }
  return out;
}
/** Rivals far from the camera use the low-detail model; the followed kart never does. */
function updateKartLods() {
  const d2 = kartLodDistanceFor(quality) ** 2;
  for (let i = 0; i < karts.length; i++)
    updateKartLod(karts[i], i !== cameraKart && karts[i].group.position.distanceToSquared(camera.position) > d2);
}
const squashOut = { y: 1, xz: 1 };
function updateKartVisuals(dt: number) {
  const alpha = Math.min(1, tickAccumulator / DT);
  // The drivers on the grid get ready through the countdown; the player's leans in while revving, the CPUs over the
  // last second and a half (racer.ts).
  const preGo = secondsToGo(),
    gridRev = preGo > 0 && preGo < COUNTDOWN_SECONDS + 1 ? Number(humanControls(false).throttle) : 0;
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i],
      s = race.karts[i];
    k.group.position.set(
      k.prevX + (s.pos.x - k.prevX) * alpha,
      k.prevY + (s.pos.y - k.prevY) * alpha,
      k.prevZ + (s.pos.z - k.prevZ) * alpha,
    );
    k.yaw = lerpAngle(k.prevYaw, s.yaw, alpha);
    k.group.rotation.y = k.yaw;
    // Items: a kart caught in a bubble floats up and rocks; water and a short circuit shake it (visual only).
    {
      const pose = itemsView.pose(i);
      k.group.position.y += pose.lift;
      k.group.rotation.z = pose.roll;
      k.group.rotation.x = pose.pitch;
    }
    {
      const sh = k.group.getObjectByName('contact-shadow') as THREE.Mesh | undefined;
      if (sh) {
        const m = sh.material as THREE.MeshBasicMaterial;
        m.opacity = THREE.MathUtils.damp(m.opacity, s.airborne ? 0.12 : 0.6, 10, dt);
        const sc = THREE.MathUtils.damp(sh.scale.x, s.airborne ? 1.25 : 1, 10, dt);
        sh.scale.set(sc, 1, sc);
      }
    }
    const pitch = s.airborne
      ? THREE.MathUtils.clamp(-Math.atan2(s.verticalSpeed, Math.max(s.speed, 1)) * 0.65, -0.22, 0.22)
      : // Nose up by the ramp's slope under the kart (curved ramps steepen toward the lip).
        s.onRamp !== null
        ? (() => {
            const r = race.track.ramps[s.onRamp];
            return r ? -Math.atan(rampSlopeAt(r, s.pos.x, s.pos.z)) * 0.6 : -0.14;
          })()
        : 0;
    k.body.rotation.x = THREE.MathUtils.damp(k.body.rotation.x, pitch, 8, dt);
    if (!s.airborne) k.body.rotation.z = THREE.MathUtils.damp(k.body.rotation.z, s.steer * -0.085, 5, dt);
    // Springs squash on contact, then recoil upward and settle gradually.
    // The entire kart art stays above ground: no wheels clip through the track.
    k.landingTime = Math.min(LANDING_SUSPENSION_DURATION, k.landingTime + dt);
    const suspension = suspensionPose(k.landingTime, k.landingForce);
    k.body.position.y = suspension.lift;
    k.body.scale.y = suspension.verticalScale;
    animateWheels(k.wheels, s.speed, s.steer, dt, s.airborne);
    if (s.airborne) k.driver.noteAirborne(s.verticalSpeed);
    // Drivers far from the camera are not drawn (four draw calls each).
    k.driver.group.visible =
      i === cameraKart || k.group.position.distanceToSquared(camera.position) < DRIVER_DRAW_DISTANCE ** 2;
    if (k.driver.group.visible)
      k.driver.update(dt, k.body, {
        steer: s.steer,
        boosting: s.boost > 0,
        airborne: s.airborne,
        speed: s.speed,
        preGo: preGo < 90 ? preGo : 0,
        rev: i === 0 ? gridRev : THREE.MathUtils.clamp((1.5 - preGo) / 1, 0, 0.7),
      });
    // Squashed flat under the Yeti's foot: pancaked while the sim holds it, then it springs back up (squashLook.ts).
    if (s.squashed > 0) {
      if (k.flatFor < 0) {
        k.flatFor = 0;
        effects.landing(s.pos.x, s.pos.y, s.pos.z, 1.6);
      } else k.flatFor += dt;
      k.popFor = -1;
    } else if (k.flatFor >= 0) {
      k.flatFor = -1;
      k.popFor = 0;
    } else if (k.popFor >= 0) k.popFor += dt;
    {
      const sq = squashPose(k.flatFor, k.popFor, squashOut);
      k.group.scale.set(sq.xz, sq.y, sq.xz);
    }
    if (s.stuck <= 0) k.surfaceStuck = false;
    if (s.stuck > 0 && !k.surfaceStuck) {
      if (!k.burr) {
        k.burr = makeBurr();
        k.group.add(k.burr);
      }
      // pops on, wobbles while it clings, shrinks away over its last half second
      k.burr.visible = true;
      k.burr.rotation.y += dt * 3;
      k.burr.scale.setScalar(Math.min(1, s.stuck * 2, (3 - s.stuck) * 8 + 0.3) * 1.0);
    } else if (k.burr) k.burr.visible = false;
  }
}
// ---------------------------------------------------------------- online races (wallet sign-in, lobbies)
/**
 * Race server for online races: VITE_SUIKART_SERVER at build time if set, otherwise the server in the live
 * build. `?server=` only for dev and tests (a dev build without it shows "not open yet").
 */
const onlineServer: string | null = (() => {
  if (configuredServer) return configuredServer;
  if (import.meta.env.DEV) {
    const q = params.get('server');
    if (q && /^wss?:\/\//.test(q)) return q;
    // Accept http(s):// too and rewrite it: a plain http:// URL silently dropped here left dev with no server.
    if (q && /^https?:\/\//.test(q)) return q.replace(/^http/, 'ws');
    // Google sign-in returns to a plain URL; the ?server= choice was stashed before the redirect.
    const saved = sessionStorage.getItem('suikart-server');
    if (saved && /^wss?:\/\//.test(saved)) return saved;
    if (saved && /^https?:\/\//.test(saved)) return saved.replace(/^http/, 'ws');
  }
  return import.meta.env.PROD ? RACE_SERVER : null;
})();
const trackIdForSim = (simId: string): TrackId => {
  const hit = (Object.keys(TRACKS) as TrackId[]).find((k) => TRACKS[k].def.id === simId);
  if (!hit) throw new Error('Unknown track ' + simId);
  return hit;
};
/** Give each sim kart the matching 3D model: render slot j shows server kart renderOrder()[j]. */
function arrangeKartsFor(start: StartMsg) {
  const pool = garage.filter((k) => loadedKarts.has(k.spec.id)),
    order = renderOrder(start);
  const picked = order.map((i) => {
    const at = pool.findIndex((k) => k.spec.id === start.kartIds[i]);
    return at >= 0 ? pool.splice(at, 1)[0] : null;
  });
  // Two karts of the same model (two humans picked it): use a spare model (a starter) for the second one.
  setField(picked.map((k) => k ?? pool.shift()!));
}
const online = createOnlineMenu({
  serverUrl: onlineServer,
  allowTestWallet: import.meta.env.DEV,
  sessionWallet: () => session.walletForOnline(),
  onChainTrophiesEnabled: () => !showcase && (session.profile?.trophies?.mode ?? 'new') !== 'off',
  onTrophyCollected: () => profilePage.refreshTrophies(),
  onResult: (place, field, s) => recordOnline(place, field, s),
  playerName: () => session.profile?.identity.name ?? null,
  playersOnline: () => playersOnline(),
  playerCard: () => {
    const p = session.profile;
    return {
      title: p?.identity.title ?? '',
      flag: p?.identity.country ?? '',
      pic: picRef(),
      ...(p
        ? {
            head: p.look.head,
            ...(p.look.mark ? { mark: p.look.mark } : {}),
            ...(/^[A-Z0-9]{1,3}$/.test(p.look.plate ?? '') ? { tag: p.look.plate } : {}),
            // For Reg: a first-timer is never roasted, a repeat winner gets grudging respect.
            races: Math.min(999, p.record.online | 0),
            streak: Math.min(999, p.record.onlineStreak | 0),
            ...(/^horn-[a-z0-9-]{1,24}$/.test(p.look.horn ?? '') ? { horn: p.look.horn } : {}),
          }
        : {}),
      // For the server's Test Checklist: a gamepad plugged in, and the kind of device (an iPad looks like a Mac to the server).
      pad: hasGamepad(),
      dev: deviceKind(),
    };
  },
  // Reg on or off from the lobby; turning him on with his volume at 0 brings the volume back up.
  commentator: {
    available: () => booth.ready,
    on: () => audio.core.settings.regOn && audio.core.settings.reg > 0,
    set: (on) => audio.core.setSettings(on ? { regOn: true, reg: audio.core.settings.reg || 0.9 } : { regOn: false }),
  },
  markHtml: (id) => markHtml(id),
  titleLabel: (id) => titleLabel(id),
  pictureSrc: (pl, mine) => {
    const p = session.profile;
    return mine && p ? avatarSrc(p.identity.avatar, p.address, p.identity.name, kartIcon) : cardPicture(pl);
  },
  flagHtml: (code) => flagHtml(code),
  // Online nothing is locked: every track that can be raced can be chosen for a game.
  tracks: () =>
    tracks
      .filter((t) => t.available && t.id)
      .map((t) => ({ id: TRACKS[t.id!].def.id, title: t.name, blurb: t.description.replace(/^3 laps · /, '') })),
  itemsDefault: () => itemsOn,
  kartId: () => myKart.spec.id,
  kartName: (id) => KARTS.find((k) => k.id === id)?.name ?? id,
  trackTitle: (simId) => {
    try {
      return TRACKS[trackIdForSim(simId)].title;
    } catch {
      return simId;
    }
  },
  preloadTrack: async (simId, onProgress) => {
    await setTrack(trackIdForSim(simId), (f) => onProgress(f));
  },
  startRace: async (client: NetClient, start: StartMsg) => {
    // The next race of a session: the last one, still running behind its results, stops before the track changes.
    endOnlineAfter();
    // Reg's hello comes straight after the start message, while the track is still loading: listen from now.
    booth.begin(start.humans, start.kartIds);
    client.onCommentary = (m) => booth.cue(m);
    // Another racer's horn, a little quieter than your own.
    client.onHorn = (_k, h) => audio.horn(h, 0.6);
    await setTrack(trackIdForSim(start.track));
    if (!world) throw new Error('track did not load');
    // Other players may race karts this player has not unlocked (or loaded) yet: fetch those models first.
    await loadGarageKarts(garage.filter((k) => start.kartIds.includes(k.spec.id)));
    arrangeKartsFor(start);
    applyLook();
    setDashField();
    netRace = { client, view: netRaceView(client) };
    onlineRace = true;
    onlinePace = start.pace ?? BASE_PACE;
    onlinePaceSteps = start.paceSteps ?? [];
    document.body.classList.add('online-race');
    touchUi.raceStart();
    touchItem = false;
    reset();
    frameWatch.reset();
    resolution.reset();
    running = true;
    last = performance.now();
    menu(false);
    // Online the countdown runs from the server's start message, so the race song comes in now.
    countdownShown = -1;
    void audio.startRace(karts.length, currentPace());
    audio.countdownStart();
    showReefRecords(race.track.id, true);
  },
  // Off the online results screen (race again or the menu): the race song gives way to the selection song.
  leftResults: () => {
    endOnlineAfter();
    netRace = null;
    booth.end();
    audio.stopRace(0.3);
    audio.menu();
  },
  // The lobby show: Reg is live while the game fills (names by the queue's order); quiet again outside a lobby.
  lobbyBooth: (client, players) => {
    if (!client || !players) {
      if (!onlineRace) booth.end();
      return;
    }
    booth.lobby(players);
    client.onCommentary = (m) => booth.cue(m);
  },
  // Closed with no race on: back to where it was opened from (the mode screen when online is not open yet).
  onClose: () => {
    booth.end();
    if (onlineRace) return;
    endOnlineAfter();
    netRace = null;
    setField(offlineField(myKart));
    reset();
    renderKartSelection();
    refreshPreview();
    if (raceMode === 'online' || menuStep === 'car') {
      $('intro').innerHTML = carIntro();
      showStep('car');
    }
    menu(true);
  },
});
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key && (key === 'suikart-ghost' || key.startsWith('suikart.ghost.'))) localStorage.removeItem(key);
  }
} catch {
  /* no storage */
}
/** An online race's result from the server: it goes in the record. */
function recordOnline(place: number, field: number, s: StartMsg): string {
  if (place < 1) return '';
  return recordRace(true, place, field, s.items ? 'on' : 'off', 'online', s.humans.length).join('<br>');
}
/** Off the online results (or into the next race of a session): the race behind them stops. */
function endOnlineAfter() {
  if (!onlineAfter) return;
  onlineAfter = false;
  running = false;
  document.body.classList.remove('in-results');
}
function finishRace() {
  if (onlineRace) {
    // Online: the server decides the order. Its results come up straight away over the race, which runs on behind
    // them (onlineAfter) until the player leaves the results; the others still racing are not waited for.
    onlineRace = false;
    onlineAfter = true;
    document.body.classList.remove('online-race');
    document.body.classList.add('in-results');
    audio.finish();
    online.raceOver();
    return;
  }
  // Solo: the race runs on behind the results screen (the CPUs finish, the track keeps moving).
  audio.finish();
  soloReg?.finish(race);
  const place = racePosition(race, 0);
  if (showcase) {
    $('start').dataset.raceMode = 'again';
    openResults(['CLAY Showcase · Practice race']);
    return;
  }
  const record = recordRace(false, place, karts.length, itemsOn ? 'on' : 'off', 'hard');
  soloEnd('finished');
  visitEvent('finish', { track: race.track.id, cls: leverage, place });
  if (race.cpuEase && place <= 3) useFirstRace();
  // Offline progress: first place beats the track in this Leverage class and opens the next one (or the next class).
  const hint = unlockHint().replace(/^<br>/, '');
  const classesBefore = classesOpen();
  const opened = place === 1 ? noteOfflineWin(race.track.id) : [];
  for (const news of opened) record.push(`🔓 <b>${news}</b>`);
  if (!opened.length && hint) record.push(hint);
  const toward = place === 1 ? ladderNote() : '';
  if (toward) record.push(toward);
  ($('start') as HTMLButtonElement).dataset.raceMode = 'again';
  openResults(record, place === 1 && !cupRace ? nextAfterWin(race.track.id, leverage, classesBefore) : null);
  // Reg in a cup race: the table with this race in (projected for the karts still out), or the cup's end.
  if (cupRace && cupRun && cupReg)
    cupReg.finish(race, cupRun, cupBest(cupRun.cup), () => slotPlaces(resultsView().standings));
}
function fmt(t: number) {
  const m = Math.floor(t / 60);
  return m + ':' + (t % 60).toFixed(1).padStart(4, '0');
}
function updateHud() {
  const s = playerState();
  dash.sync();
  const left = s.nitro ?? 0,
    near = neighbours(race, raceTimeline, 0);
  dash.update({
    place: racePosition(race, 0),
    field: karts.length,
    lap: currentLap(race, s),
    laps: race.laps,
    clock: fmt(raceTime(race)),
    delta: lapSplits.delta(s, race.tick),
    speed: s.speed,
    drift: s.charge / DRIFT_BOOST_THRESHOLD,
    driftState: s.boost > 0 ? 'active' : s.charge > DRIFT_BOOST_THRESHOLD ? 'ready' : 'idle',
    boost: left <= 0 ? 1 : 1 - left / MANUAL_BOOST_RECHARGE,
    boostLeft: left,
    boostFired: performance.now() - nitroFlash < 600,
    ahead: near.ahead,
    behind: near.behind,
    status: kartStatus(s),
    fractions: race.karts.map(lapFraction),
    finished: race.karts.map((k) => k.finished),
  });
  minimap.sync();
  mapKarts.length = karts.length;
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i],
      m = (mapKarts[i] ??= { x: 0, z: 0, yaw: 0, finished: false });
    m.x = k.group.position.x;
    m.z = k.group.position.z;
    m.yaw = k.yaw;
    m.finished = race.karts[i]?.finished ?? false;
  }
  minimap.update(race.track, mapKarts, dash.el.classList.contains('final'));
  // Leverage: speed lines at 50x and 100x, strongest near top speed.
  const lines =
    LEVERAGE_FEEL[paceClassNow()].lines * Math.min(1, Math.max(0, (s.speed / (34 * SPEED_SCALE) - 0.72) / 0.28));
  if (Math.abs(lines - speedLinesShown) > 0.02) {
    speedLinesShown = lines;
    $('speed-lines').style.opacity = lines.toFixed(2);
  }
}
let noticeShown = '';
function raceNotice() {
  const c = onlineRace && !playerState().finished ? netRace?.client : null;
  let text = '';
  if (c?.idleAt != null) {
    const left = c.secondsTo(c.idleAt);
    if (left !== null) text = `Still there? Drive, or you're out in ${Math.max(0, Math.ceil(left))}`;
  } else if (c?.cutoff != null) {
    const left = c.secondsTo(c.cutoff);
    const n = Math.max(0, Math.ceil(left ?? 0));
    if (left !== null)
      text = `Everyone else is in · finish in ${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  }
  if (text === noticeShown) return;
  noticeShown = text;
  const el = $('race-notice');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('warn', c?.idleAt != null);
}
/** When the player's double-tap boost last fired (the dashboard's ring kicks). */
let nitroFlash = 0;
// ---------------------------------------------------------------- the race dashboard's settings
function dashSettings(): DashSettings {
  return session.profile?.dash ?? guestDash;
}
function speedUnit(): SpeedUnit {
  return dashSettings().units;
}
/** Settings, glow colour and blur onto the dashboard. The blur is skipped on Low graphics. */
function applyDash() {
  dash.configure(dashSettings(), session.profile?.look.boost || null, quality !== 'low');
  minimap.configure(dashSettings(), quality !== 'low');
}
async function changeDash(fn: (d: DashSettings) => void) {
  if (session.profile)
    await session.update((x) => {
      fn(x.dash);
    });
  else {
    guestDash = { ...guestDash };
    fn(guestDash);
  }
  applyDash();
}
/** A new race: one marker per kart on the progress line (the player's is their picture). */
function setDashField() {
  const racers = racerInfo();
  dash.setItems(race.items);
  const colors = karts.map((k) => '#' + k.spec.color.toString(16).padStart(6, '0'));
  dash.setField(colors.map((color, i) => ({ icon: racers[i]?.icon ?? null, color })));
  minimap.setField(colors);
}
// Close, slightly elevated chase view. Keep the kart prominent without
// sacrificing visibility of the road and hazards immediately ahead.
const CHASE_DISTANCE = 5.23; // was 6.15: 15% closer behind the kart
const CHASE_HEIGHT = 3.87; // was 4.55: lowered 15% to match
const CAMERA_LOOK_AHEAD = 5.8;
const CHASE_SPEED_STRETCH = 3.2;
/** The camera's horizontal offset from the kart, smoothed (turns still swing it out; speed no longer drags it). */
const cameraOffset = new THREE.Vector3(0, 0, -CHASE_DISTANCE),
  chaseTarget = new THREE.Vector3();
let cameraOffsetKart = -1;
// Separate the smoothed chase position from the suspension bob. Otherwise,
// adding shake to camera.position each frame feeds the shake into the next
// interpolation and produces the glitchy/lagging sideways vibration.
const cameraFollowPosition = camera.position.clone();
let cameraSuspensionBob = 0,
  cameraCeilingDrop = 0,
  cameraLookLift = 0;
const resultsCam = { t: 0, yaw: 0 };
const camTarget = new THREE.Vector3(),
  camLook = new THREE.Vector3(),
  camRight = new THREE.Vector3();
function updateResultsCamera(dt: number) {
  resultsCam.t += dt;
  const k = player().group.position;
  resultsCam.yaw = lerpAngle(resultsCam.yaw, player().yaw, 1 - Math.exp(-1.5 * dt));
  const swing = (Math.PI / 2) * Math.sin((resultsCam.t * 2 * Math.PI) / RESULTS_SWING_PERIOD);
  const a = resultsCam.yaw + Math.PI + swing;
  const portrait = innerHeight > innerWidth || innerWidth <= 720;
  const dist = portrait ? 8.4 : 6.8,
    height = portrait ? 3.4 : 2.5;
  camTarget.set(k.x + Math.sin(a) * dist, k.y + height, k.z + Math.cos(a) * dist);
  // Under a deck (Downpour's High Road) stay below its underside.
  const ceiling = world?.cameraCeilingAt?.(camTarget.x, camTarget.z);
  if (ceiling != null && k.y < ceiling && camTarget.y > ceiling - 0.4) camTarget.y = Math.max(k.y + 1.3, ceiling - 0.4);
  // Ease in from the chase view over the first moments, then follow closely.
  cameraFollowPosition.lerp(camTarget, 1 - Math.exp(-(resultsCam.t < 1.2 ? 2.2 : 5) * dt));
  camera.position.copy(cameraFollowPosition);
  camLook.set(k.x, k.y + 1.05, k.z);
  if (portrait) camLook.y -= 3;
  else {
    // Aim to the kart's right so it sits in the left part of the screen, clear of the panel.
    camRight.subVectors(camLook, camera.position).setY(0).normalize().cross(THREE.Object3D.DEFAULT_UP);
    camLook.addScaledVector(camRight, camera.position.distanceTo(camLook) * 0.36);
  }
  camera.lookAt(camLook);
}
let wasLookingBack = false;
function updateCamera(dt: number) {
  if (resultsState) {
    updateResultsCamera(dt);
    return;
  }
  const heading = forward(player().yaw),
    kp = player().group.position;
  if (lookBackHeld) {
    // Out in front of the kart, low, looking back down the road: a straight cut there and a straight cut back.
    wasLookingBack = true;
    camera.position.copy(kp).addScaledVector(heading, CHASE_DISTANCE * 0.8);
    camera.position.y += CHASE_HEIGHT * 0.75 + cameraSuspensionBob;
    const behind = kp.clone().addScaledVector(heading, -CAMERA_LOOK_AHEAD * 1.6);
    behind.y += 1.1;
    camera.lookAt(behind);
    return;
  }
  if (wasLookingBack) {
    wasLookingBack = false;
    // Back to the chase view exactly where it settles, with no swing in from the front.
    cameraOffset
      .copy(heading)
      .multiplyScalar(-CHASE_DISTANCE * rig.distance)
      .setY(0);
    cameraFollowPosition.set(kp.x + cameraOffset.x, kp.y + CHASE_HEIGHT * rig.height, kp.z + cameraOffset.z);
  }
  const top = Math.min(1.3, Math.abs(race.karts[cameraKart]?.speed ?? 0) / (34 * SPEED_SCALE));
  chaseTarget
    .copy(heading)
    .multiplyScalar(-(CHASE_DISTANCE * rig.distance + CHASE_SPEED_STRETCH * rig.stretch * top))
    .setY(0);
  // A new kart to follow (spectating, a fresh race): start from where the camera already is.
  if (cameraOffsetKart !== cameraKart) {
    cameraOffsetKart = cameraKart;
    cameraOffset.subVectors(cameraFollowPosition, kp).setY(0);
  }
  cameraOffset.lerp(chaseTarget, 1 - Math.exp(-5 * dt));
  // Height still eases in world space, so jumps and drops keep their float.
  const fy = THREE.MathUtils.lerp(cameraFollowPosition.y, kp.y + CHASE_HEIGHT * rig.height, 1 - Math.exp(-5 * dt));
  cameraFollowPosition.set(kp.x + cameraOffset.x, fy, kp.z + cameraOffset.z);
  // One smooth, strictly vertical spring response synchronized with the kart.
  const targetBob = player().body.position.y * 0.72;
  cameraSuspensionBob = THREE.MathUtils.damp(cameraSuspensionBob, targetBob, 11, dt);
  camera.position.copy(cameraFollowPosition);
  camera.position.y += cameraSuspensionBob;
  // Under a deck (Downpour's High Road) keep the camera below its underside.
  // The drop is eased (fast going under, slow coming out) so leaving the deck never snaps the camera up.
  const ceiling = world?.cameraCeilingAt?.(camera.position.x, camera.position.z);
  let ceilDrop = 0;
  if (ceiling != null && player().group.position.y < ceiling && camera.position.y > ceiling)
    ceilDrop = camera.position.y - Math.max(player().group.position.y + 1.6, ceiling);
  cameraCeilingDrop = THREE.MathUtils.damp(cameraCeilingDrop, ceilDrop, ceilDrop > cameraCeilingDrop ? 30 : 3, dt);
  camera.position.y -= cameraCeilingDrop;
  const look = player().group.position.clone().addScaledVector(heading, CAMERA_LOOK_AHEAD);
  // A world may ask the camera to tilt up (Sno-Fi Summit: to keep all of the Yeti on screen).
  cameraLookLift = THREE.MathUtils.damp(
    cameraLookLift,
    world?.cameraLookUp?.(camera.position, player().yaw) ?? 0,
    2.5,
    dt,
  );
  look.y += 1.35 + rig.lookLift + cameraSuspensionBob * 0.4 + cameraLookLift;
  // Track opening shot during the countdown (e.g. Downpour's gate), handing over to the chase view by GO.
  const intro = running && introLeft > 0 ? (world?.introShot ?? defaultIntroShot)(1 - introLeft / INTRO_SECONDS) : null;
  if (intro) {
    camera.position.lerpVectors(intro.pos, camera.position, intro.blend);
    look.lerpVectors(intro.look, look, intro.blend);
  }
  camera.lookAt(look);
}
/** Pickups, item effects and the HUD item slot (nothing shows in a no-items race). */
function updateItems(time = performance.now() / 1000) {
  itemsView.setKartNames(karts.map((k) => k.spec.name));
  itemsView.update(race, karts, time, camera.position);
  const me = playerState();
  itemSlot.set(race.items ? me.item : 0, race.items, me.gold === 1, me.hold / ITEM_HOLD_TICKS);
}
const stallFade = (() => {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:1;transition:opacity .45s ease-out';
  document.body.appendChild(el);
  return () => {
    el.style.transition = 'none';
    el.style.opacity = '1';
    void el.offsetWidth;
    el.style.transition = 'opacity .45s ease-out';
    el.style.opacity = '0';
  };
})();
const STALL_SECONDS = 0.2;
/** Controller presses the menus care about: Start pauses, A starts a race from the kart screen. */
let lookBackHeld = false,
  touchLook = false;
function handlePadEdges() {
  const e = controls.frame(keys, touch);
  lookBackHeld = (e.look || touchLook) && running && introLeft <= 0 && !userPaused && !resultsState;
  if (controlsPanel.isOpen || profilePage.isOpen || document.querySelector('#wallet-picker:not([hidden])')) return;
  if (controlsCard.isOpen) {
    if (e.confirm) controlsCard.ok();
    return;
  }
  if (resultsState) {
    if (e.confirm) resultsScreen.confirm();
    if (e.horn) onHorn();
    return;
  }
  if (e.pause) {
    if (userPaused || canPause()) setUserPause(!userPaused);
    return;
  }
  if (e.confirm) {
    if (userPaused) {
      setUserPause(false);
      return;
    }
    const inMenu = document.body.classList.contains('in-menu');
    if (
      inMenu &&
      menuStep === 'car' &&
      pauseEl.hidden &&
      !document.querySelector('#online:not([hidden])') &&
      !startButton.disabled
    )
      $('start').click();
  }
  if (e.horn && running) onHorn();
}
/** Horn button: the profile's horn (a guest gets the plain beep). */
function onHorn() {
  playHorn(session.profile?.look.horn ?? 'horn-beep', true);
}
let hornAt = 0;
function playHorn(id: string, pressed = false) {
  const now = performance.now();
  if (now - hornAt < 1000) return;
  hornAt = now;
  audio.horn(id);
  // In an online race the others hear it too, and Reg may answer.
  if (pressed && onlineRace && netRace) netRace.client.honk();
}
/** Kart look from the profile: rims and boost colour on the player's own kart. */
let playerTint: number | undefined;
/** The double-tap fire: the boost colour, or a initial-release fire (Genesis Flame, Glitch). */
let playerFlame: number | string | undefined;
function applyLook() {
  const look = session.profile?.look;
  playerTint = look?.boost ? parseInt(look.boost.slice(1), 16) : undefined;
  playerFlame = look?.flame || playerTint;
  const rim = look?.rim ? parseInt(look.rim.slice(1), 16) : null;
  for (const k of garage) tintKartRims(k, k === myKart ? rim : null);
  if (!running && menuStep === 'car') refreshPreview();
}
/**
 * The profile's kart (or the last one raced) is picked when the kart screen opens. A picked kart that is locked for
 * whoever is playing now (the wallet that earned it signed out, or another signed in) gives way to the first open one:
 * locked karts are not on the kart screen, so nothing else could be picked from there, and a locked kart stays a
 * secret.
 */
function preselectKart() {
  if (running) return;
  const look = session.profile?.look,
    want = look ? look.kart || look.lastKart : '';
  if (want && startersLoaded && myKart.spec.id !== want && kartOpen(want)) selectKart(want);
  if (!kartOpen(myKart.spec.id)) {
    const open = KARTS.find((spec) => kartOpen(spec.id));
    if (open) selectKart(open.id);
  }
}
// ---------------------------------------------------------------- the player's race record
function resetLapLog() {
  lapLog.start = 0;
  lapLog.done = 0;
  lapLog.laps = [];
  lapLog.afterLap1 = 0;
  lapLog.falls = 0;
  lapLog.stuck = 0;
  lapLog.drift = 0;
  lapLog.ledAll = true;
}
/** After every tick: note the tick each lap of the player's kart ends on. */
function trackLaps() {
  const k = playerState();
  if (!k) return;
  trackFieldLaps(fieldLaps, race);
  raceTimeline.note(race);
  lapSplits.note(k, race.tick, race.laps);
  {
    const t = driftTier(k.charge);
    if (t > driftBuzzTier) touchUi.buzz(t === 1 ? 'drift1' : t === 2 ? 'drift2' : 'drift3');
    driftBuzzTier = t;
  }
  if (!k.finished) {
    raceStats.top = Math.max(raceStats.top, k.speed);
    if (raceStats.prevItem !== 0 && k.item === 0) raceStats.used++;
    raceStats.prevItem = k.item;
    // An item hit: ink, a bubble, someone's backwash, jammer, whirlpool or tow line starts acting on the kart.
    const hit = k.inked > 0 || k.bubbled > 0 || (k.fx & (FX_IN_WASH | FX_JAMMED | FX_WHIRL | FX_TOWED)) !== 0;
    if (hit && !raceStats.prevHit && race.tick - raceStats.hitEnded > HIT_MERGE_TICKS) raceStats.hits++;
    if (!hit && raceStats.prevHit) raceStats.hitEnded = race.tick;
    raceStats.prevHit = hit;
  }
  const done = Math.min(race.laps, Math.floor(Math.max(0, k.total)));
  while (lapLog.done < done) {
    const at = k.finished && lapLog.done === race.laps - 1 ? k.finishTick : race.tick;
    const begin = lapLog.start;
    lapLog.laps.push(at - begin);
    lapLog.start = at;
    lapLog.done++;
    if (lapLog.done === 1) lapLog.afterLap1 = racePosition(race, 0);
    if (racePosition(race, 0) !== 1) lapLog.ledAll = false;
  }
}
function noteRaceEvent(e: RaceEvent) {
  if (e.type === 'fall') lapLog.falls++;
  else if (e.type === 'stuck') lapLog.stuck++;
  else if (e.type === 'driftBoost') lapLog.drift++;
  // Weight classes: bumps taken, and karts shoved aside by a Large Cap (a lighter kart).
  else if (e.type === 'bump' && e.kart === 0) {
    raceStats.bumps++;
    const other = race.karts[e.intensity];
    if (other && weightOf(race.karts[0].kartId) === 'large' && weightOf(other.kartId) !== 'large') raceStats.shoves++;
  }
}
/** The Single Player race as it stands, for the server's stats (src/progression/solo.ts). Null when there is none. */
function soloSnapshot(): SoloSnapshot | null {
  if (onlineRace || !race) return null;
  const k = playerState();
  if (!k) return null;
  const finished = k.finished && lapLog.done >= race.laps;
  return {
    place: racePosition(race, 0),
    field: race.karts.length,
    laps: Math.min(lapLog.done, race.laps),
    lapsTotal: race.laps,
    secs: (finished ? k.finishTick : race.tick) / 60,
    bestLap: lapLog.laps.length ? Math.min(...lapLog.laps) : null,
    falls: lapLog.falls,
    stuck: lapLog.stuck,
    hits: raceStats.hits,
    quality,
    pad: hasGamepad(),
    touch: matchMedia('(pointer:coarse)').matches,
    build: import.meta.env.MODE,
  };
}
/** Fold a finished race into the profile. Returns lines (HTML) for the results screen. */
function recordRace(
  online: boolean,
  place: number,
  field: number,
  rules: Rules,
  difficulty: RaceResult['difficulty'],
  humans = 1,
): string[] {
  trackLaps();
  const me = playerState();
  let winMargin: number | null = null;
  if (place === 1) {
    const second = race.karts[ranking(race)[1]];
    if (second)
      winMargin = second.finished
        ? second.finishTick - me.finishTick
        : Math.max(0, ((me.total - second.total) * me.finishTick) / Math.max(1, race.laps));
  }
  const result: RaceResult = {
    track: race.track.id,
    online,
    rules,
    difficulty,
    leverage: online ? DEFAULT_LEVERAGE : leverage,
    kart: karts[0].spec.id,
    place,
    field,
    finishTick: me.finishTick,
    laps: lapLog.laps,
    winMargin,
    falls: lapLog.falls,
    stuck: lapLog.stuck,
    driftBoosts: lapLog.drift,
    placeAfterLap1: lapLog.afterLap1 || place,
    grid: raceStats.grid,
    topSpeed: raceStats.top,
    lapLength: race.track.length,
    humans,
    behind: ranking(race)
      .slice(place)
      .map((i) => race.karts[i].kartId),
    bumps: raceStats.bumps,
    shoves: raceStats.shoves,
    ledEveryLap: lapLog.ledAll && lapLog.done >= race.laps,
    ...(race.items ? { itemsUsed: raceStats.used, itemHits: raceStats.hits } : {}),
    ...(holdsSnorkel() ? { snorkel: true } : {}),
    allTracks: simTrackIds(),
    allKarts: STARTER_KART_IDS,
  };
  const bestThisRace = lapLog.laps.length ? Math.min(...lapLog.laps) : null;
  if (place === 1) setTimeout(() => playHorn(session.profile?.look.horn ?? 'horn-beep'), 1400);
  const p = session.profile;
  if (!p)
    return bestThisRace
      ? [
          `Best lap: <b>${raceTimeText(bestThisRace)}</b>`,
          '<small>Sign in with a wallet to keep your record and best laps.</small>',
        ]
      : [];
  const a = applyResult(p.record, result);
  void session.update((x) => {
    x.record = a.record;
    x.look.lastKart = karts[0].spec.id;
  });
  const parts: string[] = [];
  if (a.bestLap !== null)
    parts.push(
      `Best lap: <b>${raceTimeText(a.bestLap)}</b>${a.newBest ? (a.previousBest !== null ? ` · <b>NEW BEST</b> (was ${raceTimeText(a.previousBest)})` : ' · <b>FIRST RECORD</b>') : a.previousBest !== null ? ` · personal best ${raceTimeText(a.previousBest)} <small>(+${((a.bestLap - a.previousBest) / 60).toFixed(2)})</small>` : ''}`,
    );
  // One badge gets its own line; several share one, so the results stay short.
  if (a.newBadges.length === 1) {
    const b = a.newBadges[0];
    parts.push(`${b.icon} Badge: <b>${b.label}</b> · title unlocked: <b>${b.title}</b>`);
  } else if (a.newBadges.length > 1)
    parts.push(
      `🏅 <b>${a.newBadges.length} new badges:</b> ${a.newBadges.map((b) => b.label).join(', ')} · new titles in your profile`,
    );
  return parts;
}

function frame(now: number) {
  handlePadEdges();
  // Cap so a backgrounded tab cannot inflate the race clock on return.
  const raw = (now - last) / 1000;
  const dt = Math.min(raw, MAX_TICKS_PER_FRAME * DT);
  last = now;
  if (running && introLeft <= 0 && raw > STALL_SECONDS && raw < 5 && document.visibilityState === 'visible')
    stallFade();
  if (running) {
    if (onlineRace && netRace) {
      tickOnlineCountdown(netRace.client);
      runTicks(dt);
    } else if (introLeft > 0) {
      introLeft -= dt;
      if (introLeft <= 0) {
        introLeft = 0;
        // A new desktop player's first race waits here for the controls card's OK.
        if (!openControlsCard()) startCountdown();
      }
    } else if (controlsCard.isOpen) {
      // Held still until OK (the countdown has not started).
    } else if (!tickCountdown(dt)) runTicks(dt);
    // Adaptive resolution: the render scale moves inside the quality's pixel ratio to hold the frame rate, and back up
    // when there is headroom. Only once it is at its floor does the old last resort run: a race that keeps running
    // under ~25 fps steps down one tier (not saved, never steps up). A real step down (Medium -> Low) resizes the
    // canvas: hide it behind the fade from black.
    if (introLeft <= 0 && resolution.push(dt) !== null) applyQuality(quality, false);
    if (introLeft <= 0 && resolution.atFloor && frameWatch.push(dt) && quality !== 'low') {
      const next = quality === 'high' ? 'medium' : 'low';
      console.info('[quality] running slow, stepping down to', next);
      resolution.scale = 1;
      if (pixelRatioFor(next, devicePixelRatio) !== renderer.getPixelRatio()) stallFade();
      applyQuality(next, false);
    }
    updateKartVisuals(dt);
    audio.update({
      race,
      player: 0,
      listenerKart: cameraKart,
      throttle: humanControls(false).throttle,
      preGo: secondsToGo(),
    });
    {
      const me = playerState();
      touchUi.frame({ boostReady: (me.nitro ?? 0) <= 0 && !me.airborne && !me.finished });
    }
    if (resultsState) refreshResults();
    else if (
      !onlineAfter &&
      (playerState().finished || (onlineRace && (netRace?.client.result || netRace?.client.kicked)))
    )
      finishRace();
    updateHud();
    raceNotice();
  }
  trackOutline.render(dt);
  // (A test script that has frozen the loop moves the particles itself, tick by tick: stepFx().)
  if (!debugFrozen) effects.update(dt, camera.position);
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i];
    boostFlames.update(
      k.group,
      running ? race.karts[i] : undefined,
      { body: k.body, wheels: k.wheels, style: k.spec.style },
      i === 0 ? playerFlame : undefined,
      dt,
      now / 1000,
    );
  }
  if (world)
    world.update(race.tick / 60 + (running ? Math.min(1, tickAccumulator / DT) / 60 : 0), camera, race, secondsToGo());
  // (Headless test scripts freeze the loop and drive the items view and screen effects on the race clock themselves.)
  if (!debugFrozen) updateItems();
  updateCamera(dt);
  updateKartLods();
  // Menus (playtest 2026-11-06): the scene behind the menu only needs ~15 fps, and the kart preview only
  // renders while the kart screen is showing.
  const inMenu = !running && document.body.classList.contains('in-menu');
  menuRenderWait -= dt;
  if (!debugFrozen)
    screenFx.update(running && race.items ? playerState() : null, running && race.items, dt, now / 1000);
  if (!inMenu || menuRenderWait <= 0) {
    screenFx.render(renderer, scene, camera);
    menuRenderWait = 1 / 15;
  }
  if (!running && previewModel && menuStep === 'car' && inMenu) {
    previewModel.rotation.y += dt * 0.55;
    framePreview(dt);
    previewRenderer.render(previewScene, previewCamera);
  }
  requestAnimationFrame(frame);
}
// Covers menu transitions, orientation changes and CSS-driven panel resizing.
new ResizeObserver(() => resizePreview()).observe($('kart-preview'));
window.addEventListener('resize', () => {
  applyCameraRig();
  renderer.setSize(innerWidth, innerHeight);
  resizePreview();
});
updateCamera(1);
requestAnimationFrame(frame);
// Automation hooks for headless screenshots/perf (no gameplay effect).
/** True while a test script has frozen the loop with pause(true) and is stepping the race itself. */
let debugFrozen = false;
const debugHooks = {
  get race() {
    return race;
  },
  renderer,
  camera,
  scene,
  Raycaster: THREE.Raycaster,
  get audio() {
    return audio;
  },
  /** The touch controls' last state and settings (touch test scripts). */
  get touch() {
    return { ...touch, settings: { ...touchUi.settings }, active: touchUi.active };
  },
  touchLayout() {
    return touchUi.debugLayout();
  },
  get shell() {
    return {
      wakeLocked: appShell.wakeLocked,
      wakeLockError: appShell.wakeLockError,
      fullscreenError: appShell.fullscreenError,
      fullscreen: !!document.fullscreenElement,
      upright: rig.upright,
      paused: userPaused,
    };
  },
  setTrack,
  setQuality(q: Quality) {
    applyQuality(q);
  },
  /** Try other camera numbers for this window (tuning shots); null goes back to the real ones. */
  rig(o: Partial<ViewRig> | null) {
    rigOverride = o;
    applyCameraRig();
    return rig;
  },
  loadKartLods() {
    return loadKartLods(karts);
  },
  get memory() {
    return { ...renderer.info.memory };
  },
  /** Unique geometries reachable from the scene (to tell leaks from live content). */
  sceneGeometries() {
    const s = new Set();
    scene.traverse((o) => {
      const g = (o as THREE.Mesh).geometry;
      if (g) s.add(g);
    });
    return s.size;
  },
  /** Put every kart under AI control (used for screenshot races). */
  allAi() {
    for (const k of race.karts) k.driver = 'ai';
  },
  /** Chase a kart in a given race position (1 = leader). */
  follow(place: number) {
    cameraKart = ranking(race)[place - 1] ?? 0;
  },
  /** Chase a specific kart by index. */
  followIndex(i: number) {
    cameraKart = i;
  },
  info() {
    return { ...renderer.info.render };
  },
  /** Visible triangle split: karts vs world (for perf reports). */
  tris() {
    let k = 0;
    for (const kk of karts)
      kk.group.traverse((o) => {
        const m = o as THREE.Mesh;
        let v = true;
        for (let p: THREE.Object3D | null = o; p && p !== kk.group; p = p.parent) v &&= p.visible;
        if (m.isMesh && v) {
          const g = m.geometry;
          k += (g.index ? g.index.count : g.attributes.position.count) / 3;
        }
      });
    return { karts: Math.round(k) };
  },
  /** Bring the dashboard up to date with the race (review shots of a frozen race: scripts/shoot-dash.mjs). */
  hud() {
    updateHud();
  },
  /** Dashboard settings for a guest, e.g. {units:'mph'} (review shots). */
  dash(change: Partial<DashSettings>) {
    return changeDash((d) => {
      Object.assign(d, change);
    });
  },
  /**
   * Run the race on at once until the player crosses the line, every kart on the CPUs' driving (results and cup
   * checks). The next frame opens the results. Returns the player's place.
   */
  runToFinish() {
    introLeft = 0;
    countdownLeft = 0;
    $('countdown').textContent = '';
    for (const k of race.karts) k.driver = 'ai';
    for (let i = 0; i < 60 * 900 && !playerState().finished; i++) {
      handleRaceEvents(stepRace(race, []));
      trackLaps();
    }
    return racePosition(race, 0);
  },
  /** Skip the opening shot and the countdown (results-screen shots). */
  skipIntro() {
    introLeft = 0;
    countdownLeft = 0;
    $('countdown').textContent = '';
  },
  /** Freeze the real-time loop so tests can step deterministically. */
  pause(v: boolean) {
    running = !v;
    debugFrozen = v;
    last = performance.now();
  },
  /** Snap the chase camera, update the world and render one frame. */
  render() {
    updateCamera(10);
    world?.update(race.tick / 60, camera, race);
    updateItems(race.tick / 60);
    updateKartLods();
    screenFx.update(race.items ? playerState() : null, race.items, 1 / 60, race.tick / 60);
    screenFx.render(renderer, scene, camera);
    return { ...renderer.info.render };
  },
  /** Debug free camera: update the world for this view and return a JPEG (`preGo`: seconds before GO to show). */
  view(
    pos: [number, number, number],
    look: [number, number, number],
    up: [number, number, number] = [0, 1, 0],
    preGo = 0,
  ) {
    camera.up.set(...up);
    camera.position.set(...pos);
    camera.lookAt(...look);
    camera.updateMatrixWorld();
    world?.update(race.tick / 60, camera, race, preGo);
    updateItems();
    screenFx.render(renderer, scene, camera);
    camera.up.set(0, 1, 0);
    return renderer.domElement.toDataURL('image/jpeg', 0.82);
  },
  shot() {
    updateCamera(10);
    world?.update(race.tick / 60, camera, race);
    updateItems();
    updateKartLods();
    screenFx.update(race.items ? playerState() : null, race.items, 1 / 60, race.tick / 60);
    screenFx.render(renderer, scene, camera);
    return renderer.domElement.toDataURL('image/jpeg', 0.82);
  },
  /** Hold the screen effects at given levels, e.g. {soak:1} (null = follow the player's kart again). */
  screenFx(levels: Parameters<typeof screenFx.force>[0]) {
    screenFx.force(levels);
  },
  /** Open a menu screen directly (screenshot scripts: the kart showroom without building a track first). */
  showMenu(step: MenuStep) {
    showStep(step);
  },
  /** The kart showroom at a fixed turn (radians), as a PNG data URL (full vs lite kart comparisons). */
  showroom(angle: number) {
    if (!previewModel) return null;
    previewModel.rotation.y = angle;
    framePreview(0, true);
    previewRenderer.render(previewScene, previewCamera);
    return previewRenderer.domElement.toDataURL('image/png');
  },
  selectKart(id: string) {
    selectKart(id);
  },
  /** The karts' sparks, smoke and dust, to count them or set one off by hand (scripts/shoot-particles.mjs). */
  get effects() {
    return effects;
  },
  /** Like step(), but the particle effects fly too: race events are handled and everything moves one tick at a time. */
  stepFx(n: number) {
    for (let i = 0; i < n && !race.finished; i++) {
      for (let j = 0; j < karts.length; j++) {
        const k = karts[j],
          st = race.karts[j];
        k.prevX = st.pos.x;
        k.prevY = st.pos.y;
        k.prevZ = st.pos.z;
        k.prevYaw = st.yaw;
      }
      handleRaceEvents(stepRace(race, [humanControls()]));
      trackLaps();
      tickAccumulator = 0;
      updateKartVisuals(1 / 60);
      updateCamera(1 / 60);
      effects.update(1 / 60, camera.position);
      updateItems(race.tick / 60);
      screenFx.update(race.items ? playerState() : null, race.items, 1 / 60, race.tick / 60);
    }
  },
  step(n: number) {
    for (let i = 0; i < n && !race.finished; i++) {
      for (let j = 0; j < karts.length; j++) {
        const k = karts[j],
          st = race.karts[j];
        k.prevX = st.pos.x;
        k.prevY = st.pos.y;
        k.prevZ = st.pos.z;
        k.prevYaw = st.yaw;
      }
      stepRace(race, [humanControls()]);
      trackLaps();
    }
    tickAccumulator = 0;
    updateKartVisuals(1 / 60);
  },
};
if (import.meta.env.DEV) (window as unknown as { __suikart?: unknown }).__suikart = debugHooks;
