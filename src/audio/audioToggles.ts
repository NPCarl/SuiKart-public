// Two pre-race switches (Music, Sound FX) in the menu panel's top-right corner,
// shown on the Choose Track and Choose Kart screens (see audioToggles.css).
// They turn each bus on/off without touching its volume level, and stay in sync
// with the speaker panel (shared AudioCore settings, saved between visits). A race's Mute shows here as both off,
// and either switch lifts it (settings.ts flipSwitch).
import './audioToggles.css';
import type { AudioCore } from './core.ts';
import { flipSwitch, switchOn, type AudioSettings, type SwitchKey } from './settings.ts';

export function mountAudioToggles(core: AudioCore, parent: HTMLElement): void {
  const group = document.createElement('div');
  group.className = 'audio-corner audio-switches';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Sound');
  group.innerHTML = `<div class="audio-switch-row"></div>`;
  const row = group.querySelector<HTMLElement>('.audio-switch-row')!;
  const switches: Array<[SwitchKey, HTMLButtonElement]> = [];
  for (const [key, label, icon] of [
    ['musicOn', 'MUSIC', '♪'],
    ['sfxOn', 'SOUND FX', '🔊'],
  ] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'audio-switch';
    b.setAttribute('role', 'switch');
    b.innerHTML =
      `<span class="audio-switch-name"><span class="audio-switch-icon" aria-hidden="true">${icon}</span>${label}</span>` +
      `<span class="audio-switch-track ks-track" aria-hidden="true"><span class="audio-switch-state ks-state"></span><span class="audio-switch-knob ks-knob"></span></span>`;
    b.addEventListener('click', () => core.setSettings(flipSwitch(core.settings, key)));
    row.appendChild(b);
    switches.push([key, b]);
  }
  const show = (s: AudioSettings) => {
    for (const [key, b] of switches) {
      const on = switchOn(s, key);
      b.setAttribute('aria-checked', String(on));
      b.querySelector('.audio-switch-state')!.textContent = on ? 'ON' : 'OFF';
      b.setAttribute('aria-label', (key === 'musicOn' ? 'Music' : 'Sound effects') + (on ? ' on' : ' off'));
    }
  };
  show(core.settings);
  core.onSettings(show);
  parent.prepend(group);
}
