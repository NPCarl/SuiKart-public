// Speaker button with a small panel: Master / Music / Effects / Commentator sliders, Clean language, and Mute.
// Press M to mute or unmute from the keyboard. Settings are remembered.
import './audioUi.css';
import type { AudioCore } from './core.ts';
import type { AudioSettings } from './settings.ts';

export function mountAudioUi(core: AudioCore, parent: HTMLElement = document.body): void {
  const root = document.createElement('div');
  root.id = 'audio-ui';
  root.innerHTML = `
  <button id="audio-btn" type="button" aria-label="Sound settings" aria-expanded="false" aria-controls="audio-panel"></button>
  <div id="audio-panel" role="group" aria-label="Sound settings" hidden>
   <label class="audio-row"><span>Master</span><input id="audio-master" type="range" min="0" max="100" step="1"></label>
   <label class="audio-row"><span>Music</span><input id="audio-music" type="range" min="0" max="100" step="1"></label>
   <label class="audio-row"><span>Effects</span><input id="audio-sfx" type="range" min="0" max="100" step="1"></label>
   <label class="audio-row reg-only" title="Reg Ledger calls online races"><span>Commentator</span><input id="audio-reg" type="range" min="0" max="100" step="1"></label>
   <label class="audio-check reg-only"><input id="audio-clean" type="checkbox"><span>Clean language</span></label>
   <button id="audio-mute" type="button" aria-pressed="false">Mute (M)</button>
  </div>`;
  parent.appendChild(root);
  const btn = root.querySelector<HTMLButtonElement>('#audio-btn')!;
  const panel = root.querySelector<HTMLElement>('#audio-panel')!;
  const mute = root.querySelector<HTMLButtonElement>('#audio-mute')!;
  const sliders = {
    master: root.querySelector<HTMLInputElement>('#audio-master')!,
    music: root.querySelector<HTMLInputElement>('#audio-music')!,
    sfx: root.querySelector<HTMLInputElement>('#audio-sfx')!,
    reg: root.querySelector<HTMLInputElement>('#audio-reg')!,
  };
  const clean = root.querySelector<HTMLInputElement>('#audio-clean')!;
  const show = (s: AudioSettings) => {
    btn.textContent = s.muted || s.master === 0 ? '🔇' : '🔊';
    mute.setAttribute('aria-pressed', String(s.muted));
    mute.textContent = s.muted ? 'Unmute (M)' : 'Mute (M)';
    for (const key of ['master', 'music', 'sfx', 'reg'] as const)
      if (document.activeElement !== sliders[key]) sliders[key].value = String(Math.round(s[key] * 100));
    clean.checked = s.clean;
  };
  show(core.settings);
  core.onSettings(show);
  for (const key of ['master', 'music', 'sfx', 'reg'] as const)
    sliders[key].addEventListener('input', () =>
      core.setSettings({ [key]: Number(sliders[key].value) / 100, ...(key === 'reg' ? { regOn: true } : {}) }),
    );
  clean.addEventListener('change', () => core.setSettings({ clean: clean.checked }));
  mute.addEventListener('click', () => core.toggleMuted());
  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => setOpen(panel.hidden));
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !root.contains(e.target as Node)) setOpen(false);
  });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
    core.toggleMuted();
  });
}
