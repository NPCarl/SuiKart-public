// Sound Board (/tools/audio-preview.html): audition every song and effect, and see
// whether each one is a real file or the built-in placeholder.
import { SFX, MUSIC, type SfxScope } from './audio/catalog.ts';
import { AudioCore } from './audio/core.ts';
import { SoundBank } from './audio/soundBank.ts';
import { MusicPlayer } from './audio/music.ts';
import { LoopVoice, playOneShot } from './audio/voices.ts';
import { engineParams } from './audio/mapping.ts';
import { mountAudioUi } from './audio/audioUi.ts';

const core = new AudioCore();
const bank = new SoundBank(core, import.meta.env.BASE_URL);
const music = new MusicPlayer(core, bank);
mountAudioUi(core);
const board = document.getElementById('board')!;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...kids: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const section = (title: string) => board.append(el('h2', { textContent: title }));
const badge = () => el('span', { className: 'badge placeholder', textContent: 'PLACEHOLDER' });
function setBadge(b: HTMLElement, file: string | undefined, failed = false) {
  b.className = 'badge ' + (file && !failed ? 'file' : 'placeholder');
  b.textContent = file && !failed ? 'FILE' : 'PLACEHOLDER';
  b.title = file
    ? (failed ? 'File could not be read, using the placeholder: ' : '') + file
    : 'No file with this name yet';
}
/** The browser only starts sound after a tap, and resuming takes a moment. */
async function ready(): Promise<boolean> {
  const ctx = core.ensure();
  if (!ctx) return false;
  if (ctx.state !== 'running')
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  return ctx.state === 'running';
}
function row(name: string, label: string, b: HTMLElement, play: HTMLButtonElement) {
  board.append(
    el(
      'div',
      { className: 'row' },
      play,
      el('div', {}, el('span', { className: 'name', textContent: label }), el('code', { textContent: name })),
      b,
    ),
  );
}

const manifestP = bank.manifest();
const badges = new Map<string, HTMLElement>();
const refresh = async (kind: 'sfx' | 'music', name: string) => {
  const m = await manifestP,
    file = (kind === 'sfx' ? m.sfx : m.music)[name];
  const b = badges.get(kind + ':' + name);
  if (b) setBadge(b, file, bank.sources.get(kind + ':' + name) === 'placeholder');
};

// ---------------------------------------------------------------- songs
section('Songs (one per track, loops during the race)');
let playingSong: string | null = null;
const songButtons = new Map<string, HTMLButtonElement>();
for (const [id, def] of Object.entries(MUSIC)) {
  const b = badge(),
    btn = el('button', { textContent: '▶', ariaLabel: 'Play ' + def.label });
  badges.set('music:' + id, b);
  songButtons.set(id, btn);
  btn.onclick = async () => {
    if (!(await ready())) return;
    if (playingSong === id) {
      music.stop(0.4);
      playingSong = null;
    } else {
      playingSong = id;
      await music.play(id, 0.4);
      await refresh('music', id);
    }
    for (const [k, v] of songButtons) {
      v.textContent = k === playingSong ? '■' : '▶';
      v.classList.toggle('on', k === playingSong);
    }
  };
  row(id, def.label, b, btn);
  void refresh('music', id);
}

// ---------------------------------------------------------------- engine demo
section('Engine and tyres (live)');
{
  const speed = el('input', { type: 'range', min: '0', max: '125', value: '0' });
  let gas = true,
    boost = false,
    voice: LoopVoice | null = null,
    drift: LoopVoice | null = null;
  const apply = () => {
    const p = engineParams({
      speedRatio: Number(speed.value) / 100,
      throttle: gas,
      boosting: boost,
      airborne: false,
      finished: false,
    });
    voice?.set(p.rate, p.gain * 0.55, 0);
  };
  const start = el('button', { className: 'wide', textContent: '▶ Engine' });
  const gasBtn = el('button', { className: 'wide on', textContent: 'Gas' });
  const boostBtn = el('button', { className: 'wide', textContent: 'Boost' });
  const driftBtn = el('button', { className: 'wide', textContent: '▶ Drift screech' });
  start.onclick = async () => {
    if (voice) {
      voice.stop(0.2);
      voice = null;
      start.textContent = '▶ Engine';
      start.classList.remove('on');
      return;
    }
    if (!(await ready())) return;
    const buf = await bank.sfx('engine-loop');
    if (!buf) return;
    voice = new LoopVoice(core, buf);
    start.textContent = '■ Engine';
    start.classList.add('on');
    apply();
    void refresh('sfx', 'engine-loop');
  };
  gasBtn.onclick = () => {
    gas = !gas;
    gasBtn.classList.toggle('on', gas);
    apply();
  };
  boostBtn.onclick = () => {
    boost = !boost;
    boostBtn.classList.toggle('on', boost);
    apply();
  };
  speed.oninput = apply;
  driftBtn.onclick = async () => {
    if (drift) {
      drift.stop(0.15);
      drift = null;
      driftBtn.textContent = '▶ Drift screech';
      driftBtn.classList.remove('on');
      return;
    }
    if (!(await ready())) return;
    const buf = await bank.sfx('drift-loop');
    if (!buf) return;
    drift = new LoopVoice(core, buf);
    drift.set(1, 0.5, 0);
    driftBtn.textContent = '■ Drift screech';
    driftBtn.classList.add('on');
    void refresh('sfx', 'drift-loop');
  };
  board.append(
    el(
      'div',
      { className: 'engine' },
      el('label', {}, 'Speed', speed),
      el('div', { className: 'btns' }, start, gasBtn, boostBtn, driftBtn),
    ),
  );
}

// ---------------------------------------------------------------- one-shots
const GROUPS: Array<[SfxScope, string]> = [
  ['common', 'Every track'],
  ['coral', 'Coral City Circuit'],
  ['downpour', 'Downpour Drift'],
  ['fiftyfun', 'Area Fifty-Fun'],
  ['snofi', 'Sno-Fi Summit'],
];
for (const [scope, title] of GROUPS) {
  section(title);
  for (const [name, def] of Object.entries(SFX)) {
    // The engine and the tyre screech have their own live demo above.
    if (def.scope !== scope || name === 'engine-loop' || name === 'drift-loop') continue;
    const b = badge(),
      btn = el('button', { textContent: '▶', ariaLabel: 'Play ' + def.label });
    badges.set('sfx:' + name, b);
    let looping: LoopVoice | null = null;
    btn.onclick = async () => {
      if (def.loop) {
        // A looping sound: the button starts and stops it.
        if (looping) {
          looping.stop(0.15);
          looping = null;
          btn.textContent = '▶';
          btn.classList.remove('on');
          return;
        }
        if (!(await ready())) return;
        const buf = await bank.sfx(name);
        if (!buf) return;
        looping = new LoopVoice(core, buf, 1, def.gain);
        btn.textContent = '■';
        btn.classList.add('on');
        void refresh('sfx', name);
        return;
      }
      if (!(await ready())) return;
      playOneShot(core, await bank.sfx(name), { gain: def.gain });
      void refresh('sfx', name);
    };
    row(name, def.label, b, btn);
    void refresh('sfx', name);
  }
}
