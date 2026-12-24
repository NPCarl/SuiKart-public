// The game's audio director. main.ts calls a handful of methods on this; it turns
// sim events and per-frame kart state into sound. It only READS the race state and
// never feeds anything back, so it cannot affect the simulation or multiplayer.
import {
  KART_RADIUS,
  currentLap,
  stormActive,
  wakeClock,
  type RaceEvent,
  type RaceState,
} from '../../shared/sim/race.ts';
import { SPEED_SCALE, BASE_PACE } from '../../shared/sim/kartStats.ts';
import { ITEM_NAMES, ITEM_ID_MASK, ITEM_BUBBLE_TRAP } from '../../shared/sim/items.ts';
import { COUNTDOWN_SECONDS } from '../../shared/sim/countdown.ts';
import { SFX, MENU_MUSIC } from './catalog.ts';
import { TRACK_AUDIO, profileSounds, type TrackAudioProfile } from './profiles.ts';
import { AudioCore } from './core.ts';
import { SoundBank } from './soundBank.ts';
import type { KeptFiles } from '../trackDownloads.ts';
import { MusicPlayer } from './music.ts';
import { LoopVoice, ShotVoice, playOneShot } from './voices.ts';
import {
  Gate,
  DriftTracker,
  WallContact,
  WALL_HIT_MIN,
  classifyImpact,
  engineParams,
  playerEngineMix,
  revUpWanted,
  REV_UP,
  REV_UP_FILE,
  newEngineRev,
  itemHitSfx,
  spatial,
  varyRate,
  zoneKindUnder,
  type Listener,
} from './mapping.ts';
import { worldSoundsAt } from './worldSounds.ts';

/** Speed treated as "full speed" for engine pitch. */
/** The speed the engine sound treats as flat out: scales with the race's pace, so every class revs through its range. */
const referenceSpeed = () => 40 * SPEED_SCALE;
/** Leverage: the engines sing higher and the song runs a little faster as the pace rises (1 at 20x). */
const pitchForPace = (pace: number) => Math.pow(pace / BASE_PACE, 0.35);
const songRateForPace = (pace: number) => (pace > BASE_PACE ? 1 + (0.06 * (pace - BASE_PACE)) / 0.6 : 1);
const ENGINE_GAIN = 0.4,
  RIVAL_ENGINE_GAIN = 0.24,
  DRIFT_GAIN = 0.5;
/** Each kart's engine is pitched a touch apart so a field of identical engines does not phase. */
const engineDetune = (kart: number) => 0.93 + 0.025 * kart;
/**
 * The throttle-up recording ends at the steady loop's level (the pull levels each file to the same peak, and its
 * swell peaks a little above the steady part), so it plays as loud as the steady loop does just after a fresh press.
 */
const REV_UP_LEVEL = 0.85;
/** Sound for using each item, by item id ('item-tow-hook', ...). */
const ITEM_SFX: readonly (string | undefined)[] = ITEM_NAMES.map((name, id) => (id > 0 ? 'item-' + name : undefined));
/** A sound asked for before it has finished loading still plays if it is ready within this long (ms). */
const LATE_MS = 250;
/** After a stall (a hidden tab, a debugger) the track's own sounds are caught up over at most this many ticks. */
const MAX_WORLD_TICKS = 30;
/** The race song creeps in over the whole countdown and reaches full level at GO (every track). */
const MENU_FADE_OUT = 3.2,
  RACE_SONG_FADE_IN = COUNTDOWN_SECONDS;
/** Sounds every track uses; loaded as soon as a track is picked. */
const COMMON_SFX = Object.keys(SFX).filter((name) => SFX[name].scope === 'common');

export type FrameInfo = {
  race: RaceState;
  /** Sim index of the human driver (their engine/drift sounds are non-positional). */
  player: number;
  /** Sim index of the kart the camera follows (where sounds are heard from). */
  listenerKart: number;
  throttle: boolean;
  /**
   * Seconds until GO (0 once the race is on). A sleeper awake at GO (TrackDef.wake.atGo: Sno-Fi's Yeti) gets up
   * during the countdown, so its wake sound plays then, when its clock run back from GO passes 0.
   */
  preGo?: number;
};

export class GameAudio {
  readonly core = new AudioCore();
  readonly bank: SoundBank;
  readonly music: MusicPlayer;
  private profile: TrackAudioProfile | null = null;
  private trackId: string | null = null;
  private engines: Array<LoopVoice | null> = [];
  private idle: LoopVoice | null = null;
  private revUp: ShotVoice | null = null;
  private revUpAt = -1;
  private revUpBuf: AudioBuffer | null = null;
  /** The player's engine speed (rev up / down on the throttle). */
  private rev = newEngineRev();
  private lastFrame = 0;
  private drift: LoopVoice | null = null;
  /** The track's zone loops (Area Fifty-Fun's gravity field, Sno-Fi's water and ice): silent until the player is inside one. */
  private zones: (LoopVoice | null)[] = [];
  /** The track's storm (Sno-Fi Summit's final-lap blizzard): silent until the storm breaks. */
  private storm: LoopVoice | null = null;
  private wall = new WallContact();
  /** Sim index of the human driver: their own sounds are never crowded out or faded by distance. */
  private player = 0;
  /** Sim tick and wake clock at the last frame, for the sounds the track makes on its own clock. */
  private lastTick = -1;
  private lastWake = -1;
  /** The wake sound of a sleeper awake at GO has played this race. */
  private preWoke = false;
  /** Per sound: how often it was asked for this race and how often it did not start (status(), for tests and debugging). */
  private asked = new Map<string, number>();
  private missed = new Map<string, number>();
  private racing = false;
  private raceToken = 0;
  private gate = new Gate();
  private driftTracker = new DriftTracker();
  private listener: Listener = { x: 0, z: 0, yaw: 0 };
  private lastLap = 1;
  private wasAirborne = false;

  constructor(baseUrl: string, kept?: KeptFiles) {
    this.bank = new SoundBank(this.core, baseUrl, kept);
    this.music = new MusicPlayer(this.core, this.bank);
    // The menu song is the first thing heard after Play, so download it while the landing
    // screen is up, and decode it on the first touch (the press of Play itself is enough).
    this.bank.prefetch('music', MENU_MUSIC);
    this.core.onFirstGesture(() => {
      void this.bank.preload(['ui-click']);
      void this.bank.music(MENU_MUSIC);
    });
    // Soft click on every menu button (not the on-screen driving controls).
    document.addEventListener(
      'click',
      (e) => {
        const b = (e.target as Element | null)?.closest?.('button');
        if (!b || (b as HTMLButtonElement).disabled || b.closest('#touch,#audio-ui')) return;
        this.ui();
      },
      true,
    );
  }

  /**
   * Selection-screen song (landing -> track -> kart). Loops until a race starts;
   * startRace() crossfades to the track's song. Safe to call repeatedly.
   */
  menu(): void {
    if (this.racing) return;
    this.music.setRate(1);
    // The race song (still playing on the results screen) hands over gently.
    void this.music.play(MENU_MUSIC, 1.2, 1.2);
  }

  /** Pick a track: loads its song and its hazard sounds ahead of the race. */
  async setTrack(id: string): Promise<void> {
    const profile = TRACK_AUDIO[id];
    if (this.trackId && this.trackId !== id && this.profile?.music) this.bank.release('music', this.profile.music);
    this.trackId = id;
    this.profile = profile ?? null;
    // The common sounds are needed on every track, profile or not: left to load on first use, the first
    // time each one was asked for it was not ready and stayed silent (Sno-Fi Summit, 2026-11-23).
    await this.bank.preload([...COMMON_SFX, ...(profile ? profileSounds(profile) : [])]);
    if (profile?.music) await this.bank.music(profile.music);
  }

  /** Begin the race soundscape (one engine voice per kart, tyre squeal, the song). Call when the countdown starts. */
  /** Engine pitch for the race being run (Leverage). */
  private pitch = 1;
  async startRace(kartCount: number, pace = BASE_PACE): Promise<void> {
    this.pitch = pitchForPace(pace);
    this.music.setRate(songRateForPace(pace));
    // Racing the same track again keeps its song going; anything else (the menu song) fades out over the opening shot.
    const song = this.profile?.music ?? null;
    this.stopRace(0.2, true);
    if (this.music.current !== song) this.music.stop(MENU_FADE_OUT);
    const token = ++this.raceToken;
    this.racing = true;
    this.lastLap = 1;
    this.wasAirborne = false;
    this.gate.clear();
    this.driftTracker.clear();
    this.wall.clear();
    this.lastTick = -1;
    this.lastWake = -1;
    this.preWoke = false;
    this.asked.clear();
    this.missed.clear();
    if (!this.core.ensure()) return;
    const zoneLoops = this.profile?.zoneLoops ?? [],
      stormName = this.profile?.stormLoop;
    const [engineBuf, idleBuf, revUpBuf, driftBuf, stormBuf, ...zoneBufs] = await Promise.all([
      this.bank.sfx('engine-loop'),
      this.bank.sfx('engine-idle'),
      this.bank.sfx('engine-rev-up'),
      this.bank.sfx('drift-loop'),
      stormName ? this.bank.sfx(stormName) : null,
      ...zoneLoops.map((z) => this.bank.sfx(z.sfx)),
    ]);
    if (token !== this.raceToken || !this.core.ctx) return;
    this.engines = [];
    // Every engine has a low-pass filter: the player's opens with the revs, rivals' close with distance.
    for (let i = 0; i < kartCount; i++)
      this.engines.push(engineBuf ? new LoopVoice(this.core, engineBuf, engineDetune(i), 0, true) : null);
    // The player's idle starts audible: the countdown is spent sitting on the line at idle.
    this.idle = idleBuf ? new LoopVoice(this.core, idleBuf, 1, 0, true) : null;
    this.revUpBuf = revUpBuf;
    this.revUp = null;
    this.revUpAt = -1;
    this.rev = newEngineRev();
    this.lastFrame = 0;
    this.drift = driftBuf ? new LoopVoice(this.core, driftBuf) : null;
    this.zones = zoneBufs.map((b) => (b ? new LoopVoice(this.core, b) : null));
    this.storm = stormBuf ? new LoopVoice(this.core, stormBuf) : null;
  }

  /** The countdown has started: the track's song comes in (or carries on, when racing the same track again). */
  countdownStart(): void {
    const song = this.profile?.music;
    if (song) void this.music.play(song, RACE_SONG_FADE_IN);
  }

  /** Silence the race soundscape. `keepMusic`: the song plays on (racing the same track again). */
  stopRace(fade = 0.6, keepMusic = false): void {
    this.raceToken++;
    this.racing = false;
    for (const v of this.engines) v?.stop(fade);
    this.engines = [];
    this.idle?.stop(fade);
    this.idle = null;
    this.revUp?.stop(fade);
    this.revUp = null;
    this.drift?.stop(fade);
    this.drift = null;
    for (const z of this.zones) z?.stop(fade);
    this.zones = [];
    this.storm?.stop(fade);
    this.storm = null;
    if (!keepMusic) this.music.stop(fade + 0.8);
  }

  /** Pause menu: freeze all race audio, then pick up where it left off. */
  setPaused(v: boolean): void {
    if (v) void this.core.ctx?.suspend().catch(() => {});
    else this.core.resume();
  }
  finish(): void {
    this.racing = false;
    this.play('finish', 1, 1, 0, true);
    for (const v of this.engines) v?.stop(1.2);
    this.engines = [];
    this.idle?.stop(1.2);
    this.idle = null;
    this.revUp?.stop(0.3);
    this.revUp = null;
    this.drift?.stop(0.4);
    this.drift = null;
    for (const z of this.zones) z?.stop(0.4);
    this.zones = [];
    this.storm?.stop(2.5);
    this.storm = null;
  }

  /**
   * The trophy lands at the end of a cup (cups/cupPanel.ts): the finish fanfare for a podium place, with a party horn
   * on top for gold. Fourth or lower gets a single soft chime, so the ending still sounds like an ending.
   */
  cupTrophy(place: number): void {
    if (place > 3) {
      this.play('lap', 0.7, 0.85, 0, true);
      return;
    }
    this.play('finish', 1, 1, 0, true);
    if (place === 1) window.setTimeout(() => this.horn('horn-party', 0.8), 450);
  }

  /** One countdown step: digit 5..1, then 0 for GO. */
  countdown(digit: number): void {
    if (digit > 0) this.play('countdown-beep', 1, 1 + (5 - digit) * 0.08, 0, true);
    else this.play('countdown-go', 1, 1, 0, true);
  }

  ui(): void {
    this.play('ui-click', 1, varyRate(Math.random(), 0.03));
  }
  /** Pump: the field stepped up to a new pace. An air-horn blast, the engines and the song move up with it. */
  paceStep(pace: number): void {
    this.pitch = pitchForPace(pace);
    this.music.setRate(songRateForPace(pace));
    void this.bank.load('sfx', 'horn-air').then((buf) => {
      if (buf && this.racing) this.play('horn-air', 0.9, 1.1, 0, true);
    });
  }
  /** The player's horn (also the win toot). Loads the first time it is used. */
  horn(name: string, gain = 1): void {
    if (!SFX[name]) return;
    // Not preloaded (only the chosen horn is ever used): wait for it however long the first load takes.
    void this.bank.load('sfx', name).then((buf) => {
      if (buf) this.play(name, gain, 1, 0, true);
    });
  }

  /** Feed every sim event here (from handleRaceEvents). */
  onRaceEvent(e: RaceEvent, race: RaceState): void {
    if (!this.racing) return;
    const p = this.profile;
    // Race-wide events (kart -1). The sleeper waking is heard by everyone; the storm is a loop that update() fades in.
    if (e.type === 'wake') {
      if (p?.wakeSfx) this.play(p.wakeSfx, 1, 1, 0, true);
      return;
    }
    const k = race.karts[e.kart];
    if (!k) return;
    const now = performance.now() / 1000;
    if (e.type === 'drift') {
      this.driftTracker.mark(e.kart, now);
      return;
    }
    if (e.type === 'boost') return; // continuous: heard as the engine pitching up
    // The player's own sounds are heard at full level, centred, and are never dropped in a crowd.
    const own = e.kart === this.player;
    const sp = own ? { gain: 1, pan: 0 } : spatial(this.listener, k.pos.x, k.pos.z);
    if (sp.gain < 0.03) return;
    const vol = sp.gain,
      pan = sp.pan,
      key = e.kart;
    const spot = (name: string, v: number, minGap: number) => this.spot(name, v, pan, key, minGap, own);
    switch (e.type) {
      case 'padBoost':
        spot('boost-pad', vol, 0.15);
        break;
      case 'driftBoost':
        spot('drift-boost', vol, 0.15);
        break;
      case 'manualBoost':
        spot('turbo', vol, 0.3);
        break;
      case 'landing':
        spot(p?.landingSfx ?? 'landing', vol * (0.5 + 0.5 * Math.min(1, e.intensity)), 0.2);
        break;
      case 'fall':
        spot('fall', vol, 0.5);
        break;
      case 'respawn':
        spot('respawn', vol, 0.5);
        break;
      case 'squash':
        for (const name of p?.squashSfx ?? ['impact']) spot(name, vol, 0.5);
        break;
      case 'stuck':
        spot((e.intensity >= 1 ? p?.stuckSfx : p?.stickySurfaceSfx) ?? 'impact', vol, 0.2);
        break;
      case 'slick':
        if (p?.slickSfx) spot(p.slickSfx, vol * (0.5 + 0.5 * Math.min(1, e.intensity)), 0.9);
        break;
      case 'scrape': {
        // The first touch at speed is the hit (ice cracks, a barrier clangs); after that the kart is grinding along it.
        const first = this.wall.first(e.kart, now);
        if (first && e.intensity >= WALL_HIT_MIN && p?.wallHitSfx)
          spot(p.wallHitSfx, vol * (0.45 + 0.55 * Math.min(1, e.intensity)), 0.5);
        // A rival grinding a wall repeats less often, so one kart cannot fill the mix.
        else spot(p?.wallScrapeSfx ?? 'wall-scrape', vol * (0.5 + 0.5 * Math.min(1, e.intensity)), own ? 0.1 : 0.25);
        break;
      }
      // Items: no popup text in races, so each item is heard (intensity = the item id).
      case 'itemPickup':
        spot('item-pickup', vol, 0.2);
        break;
      case 'itemUse': {
        const name = ITEM_SFX[e.intensity & ITEM_ID_MASK];
        if (name) spot(name, vol, 0.2);
        break;
      }
      // An item catching a kart, a shield or a bubble bursting, a thrown drop landing.
      // The bubble items stay bubbly: a trap swallowing a kart bloops, a shield's burst pops.
      case 'itemHit':
        spot(itemHitSfx(e.intensity & ITEM_ID_MASK), vol, 0.25);
        break;
      case 'shieldPop':
        spot('item-bubble-pop', vol, 0.2);
        break;
      case 'dropLand':
        spot((e.intensity & ITEM_ID_MASK) === ITEM_BUBBLE_TRAP ? 'item-bubble-trap' : 'item-hit', vol * 0.6, 0.2);
        break;
      case 'impact': {
        const kind = classifyImpact(
          race.track,
          race.tick,
          k.pos.x,
          k.pos.z,
          KART_RADIUS,
          { y: k.pos.y, route: k.route },
          wakeClock(race),
        );
        // No hazard or obstacle where the kart stopped: it ran into another kart.
        const name =
          kind === null ? 'kart-bump' : ((kind === 'obstacle' ? p?.obstacleSfx : p?.hazardSfx[kind]) ?? 'impact');
        spot(name, vol * (0.6 + 0.4 * Math.min(1, e.intensity)), 0.12);
        break;
      }
    }
  }

  /** Call once per rendered frame while racing. */
  update(f: FrameInfo): void {
    if (!this.racing || !this.core.running) return;
    const race = f.race,
      me = race.karts[f.player],
      view = race.karts[f.listenerKart] ?? me;
    if (!me) return;
    this.player = f.player;
    this.listener = { x: view.pos.x, z: view.pos.z, yaw: view.yaw };
    this.world(race);
    if (
      !this.preWoke &&
      race.track.wake?.atGo !== undefined &&
      race.tick === 0 &&
      race.wakeClock - (f.preGo ?? 0) * 60 >= 0
    ) {
      this.preWoke = true;
      if (this.profile?.wakeSfx) this.play(this.profile.wakeSfx, 1, 1, 0, true);
    }
    const now = performance.now() / 1000;
    const dt = this.lastFrame ? Math.min(0.1, Math.max(0, now - this.lastFrame)) : 1 / 60;
    this.lastFrame = now;
    for (let i = 0; i < this.engines.length; i++) {
      const voice = this.engines[i],
        k = race.karts[i];
      if (!voice || !k) continue;
      const speedRatio = k.speed / referenceSpeed();
      if (i === f.player) {
        const input = {
          speedRatio,
          throttle: f.throttle,
          boosting: k.boost > 0,
          airborne: k.airborne,
          finished: k.finished,
        };
        // A fresh press of the gas from low revs plays the throttle-up; letting go cuts it short.
        if (
          this.revUpBuf &&
          this.core.ctx?.state === 'running' &&
          revUpWanted(this.rev, f.throttle, input, this.revUpAt < 0 ? 1e9 : now - this.revUpAt)
        ) {
          this.revUp?.stop(0.05);
          this.revUp = new ShotVoice(this.core, this.revUpBuf, this.pitch * engineDetune(i), this.revUpGain());
          this.revUpAt = now;
        }
        if (this.revUp && (!f.throttle || k.finished)) {
          this.revUp.stop(0.12);
          this.revUp = null;
        }
        if (this.revUp?.ended) this.revUp = null;
        const age = this.revUp ? now - this.revUpAt : null;
        const m = playerEngineMix(this.rev, input, dt, age);
        if (this.revUp && age !== null && age >= REV_UP_FILE.settle + REV_UP.crossfade + 0.05) {
          this.revUp.stop(0.05);
          this.revUp = null;
        }
        this.revUp?.set(m.revUpGain * this.revUpGain());
        const run = SFX['engine-loop']?.gain ?? 0.5,
          idle = SFX['engine-idle']?.gain ?? 0.5;
        voice.set(m.runRate * this.pitch, (m.runGain * run * ENGINE_GAIN) / 0.5, 0, 0.06, m.cutoff);
        this.idle?.set(
          m.idleRate * this.pitch * engineDetune(i),
          (m.idleGain * idle * ENGINE_GAIN) / 0.5,
          0,
          0.06,
          m.cutoff + 1200,
        );
      } else {
        const sp = spatial(this.listener, k.pos.x, k.pos.z, 60);
        const p = engineParams({
          speedRatio,
          throttle: k.speed > 3,
          boosting: k.boost > 0,
          airborne: k.airborne,
          finished: k.finished,
        });
        voice.set(p.rate * this.pitch, p.gain * RIVAL_ENGINE_GAIN * sp.gain, sp.pan, 0.07, 900 + 2600 * sp.gain);
      }
    }
    const skidding =
      this.driftTracker.active(f.player, now) && !me.airborne && me.speed > 6 * SPEED_SCALE && !me.finished;
    this.drift?.set(
      (0.85 + 0.35 * Math.min(1.2, me.speed / referenceSpeed())) * this.pitch,
      skidding ? DRIFT_GAIN : 0,
      0,
    );
    const zls = this.profile?.zoneLoops;
    if (zls && this.zones.length) {
      const kind = me.finished ? null : zoneKindUnder(race.track, me, race.tick, wakeClock(race));
      // (tyre sounds: none standing still, full from about 40% of race speed, a little higher in pitch flat out)
      const pace = Math.min(1, me.speed / (0.4 * referenceSpeed()));
      zls.forEach((zl, i) => {
        const inside = kind !== null && zl.kinds.includes(kind);
        this.zones[i]?.set(
          zl.moving ? 0.85 + 0.25 * pace : 1,
          inside ? (SFX[zl.sfx]?.gain ?? 0.6) * (zl.moving ? pace : 1) : 0,
          0,
        );
      });
    }
    // The blizzard swells in over a few seconds when the storm breaks and howls to the end of the race.
    const sl = this.profile?.stormLoop;
    if (this.storm && sl) this.storm.set(1, stormActive(race) ? (SFX[sl]?.gain ?? 0.45) : 0, 0, 1.2);
    const lap = currentLap(race, me);
    if (lap > this.lastLap && !me.finished) {
      this.lastLap = lap;
      this.play('lap', 1, 1, 0, true);
    }
    if (me.airborne && !this.wasAirborne && me.verticalSpeed > 1.5) this.play('launch', 1, 1, 0, true);
    this.wasAirborne = me.airborne;
  }

  private revUpGain(): number {
    return (REV_UP_LEVEL * ENGINE_GAIN * (SFX['engine-rev-up']?.gain ?? 0.5)) / 0.5;
  }

  /** Debug summary for window.__suikart.audio. */
  status() {
    return {
      supported: this.core.supported,
      state: this.core.ctx?.state ?? 'none',
      track: this.trackId,
      music: this.music.current,
      musicLoop: this.music.loop,
      racing: this.racing,
      settings: { ...this.core.settings },
      sources: Object.fromEntries(this.bank.sources),
      // One-shots this race: asked for, and of those the ones that did not start (crowd limit, not loaded in time, sound off).
      asked: Object.fromEntries(this.asked),
      missed: Object.fromEntries(this.missed),
    };
  }

  // ---------------------------------------------------------------- internals
  /**
   * The sounds the track makes on its own clock (an icicle landing, the Yeti's footsteps), for every sim tick
   * since the last frame, each heard from where it happens.
   */
  private world(race: RaceState): void {
    const id = this.trackId,
      tick = race.tick,
      wake = wakeClock(race);
    if (id && this.profile?.worldSfx && this.lastTick >= 0 && tick > this.lastTick) {
      const held = wake === this.lastWake; // the wake clock can stand still (the Yeti waiting beside Chalet Row)
      for (let t = Math.max(this.lastTick + 1, tick - MAX_WORLD_TICKS + 1); t <= tick; t++) {
        const w = wake < 0 ? -1 : Math.max(-1, wake - (held ? 0 : tick - t));
        for (const s of worldSoundsAt(id, t, w, held || w < 0 ? w : w - 1)) {
          const sp = spatial(this.listener, s.x, s.z, s.range);
          if (sp.gain >= 0.02) this.play(s.sfx, sp.gain * s.gain, varyRate(Math.random(), 0.04), sp.pan);
        }
      }
    }
    this.lastTick = tick;
    this.lastWake = wake;
  }

  /** A positional one-shot with a per-kart cooldown so ticks that repeat an event do not machine-gun. */
  private spot(name: string, vol: number, pan: number, kart: number, minGap: number, own = false): void {
    const now = performance.now() / 1000;
    if (!this.gate.allow(name + ':' + kart, now, minGap)) return;
    this.play(name, vol, varyRate(Math.random()), pan, own);
  }

  private play(name: string, vol: number, rate = 1, pan = 0, own = false): void {
    const def = SFX[name],
      opts = { gain: (def?.gain ?? 0.7) * vol, rate, pan, own, attack: def?.attack };
    const count = (m: Map<string, number>) => m.set(name, (m.get(name) ?? 0) + 1);
    count(this.asked);
    const buf = this.bank.peek('sfx', name);
    if (buf) {
      if (!playOneShot(this.core, buf, opts)) count(this.missed);
      return;
    }
    // Not decoded yet: play it the moment it is, while that is still in time to belong to what happened.
    const asked = performance.now();
    void this.bank.load('sfx', name).then((b) => {
      if (!(b && performance.now() - asked < LATE_MS && playOneShot(this.core, b, opts))) count(this.missed);
    });
  }
}
