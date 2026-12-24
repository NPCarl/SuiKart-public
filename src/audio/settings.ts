// Player volume settings, remembered between visits. Pure logic: the storage
// object is injected so it can be tested without a browser.
import { safeStorage } from '../storage.ts';

export type AudioSettings = {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
  musicOn: boolean;
  sfxOn: boolean;
  reg: number;
  regOn: boolean;
  clean: boolean;
};
export const DEFAULT_SETTINGS: Readonly<AudioSettings> = {
  master: 0.8,
  music: 0.6,
  sfx: 0.9,
  muted: false,
  musicOn: true,
  sfxOn: true,
  reg: 0.9,
  regOn: true,
  clean: false,
};
export const SETTINGS_KEY = 'suikart.audio';

const unit = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;

export function parseSettings(raw: string | null | undefined): AudioSettings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof AudioSettings, unknown>> | null;
    if (!v || typeof v !== 'object') return { ...DEFAULT_SETTINGS };
    return {
      master: unit(v.master, DEFAULT_SETTINGS.master),
      music: unit(v.music, DEFAULT_SETTINGS.music),
      sfx: unit(v.sfx, DEFAULT_SETTINGS.sfx),
      muted: false,
      musicOn: v.musicOn !== false,
      sfxOn: v.sfxOn !== false,
      reg: unit(v.reg, DEFAULT_SETTINGS.reg),
      regOn: v.regOn !== false,
      clean: v.clean === true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export type SwitchKey = 'musicOn' | 'sfxOn';

/** What a pre-race switch shows: on only when that sound is actually playing, so a race's Mute shows as both off. */
export function switchOn(s: AudioSettings, key: SwitchKey): boolean {
  return !s.muted && s[key];
}

export function flipSwitch(s: AudioSettings, key: SwitchKey): Partial<AudioSettings> {
  if (s.muted) return { muted: false, musicOn: false, sfxOn: false, [key]: true };
  return { [key]: !s[key] };
}

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem'>;

export function loadSettings(store: ReadStore | null = safeStorage()): AudioSettings {
  try {
    return parseSettings(store?.getItem(SETTINGS_KEY));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
export function saveSettings(s: AudioSettings, store: WriteStore | null = safeStorage()): void {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked */
  }
}
