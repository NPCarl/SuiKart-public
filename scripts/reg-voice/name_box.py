#!/usr/bin/env python3
"""The name box: voices players' names for Reg Ledger as they turn up, and on the PC, the nightly writers' room's
fresh lines.
Names can't be recorded ahead. The race server puts every name it hasn't heard before on a list (the release database);
this checks the list every few seconds, says each name in his three voices (calm, excited, hungover) and uploads the
clips to the game site. Every game in a lobby then fetches the clips for its racers.
Two boxes :
  * the laptop runs it all day with the small engine (--engine pt, the default): a new name is ready in seconds;
  * the PC runs it when it is on with the bigger engine (--engine vox): it redoes every name the laptop made, so names
    sound like the rest of his lines. The PC's clips are never replaced by the laptop's.
The site needs a secret key for this, the same on both boxes (set it once on the game site's Worker):
  npx wrangler secret put REG_BOX_KEY
and on each box, either in the environment as REG_BOX_KEY or in the file ~/.suikart-reg-box-key.
Laptop (the venv from render.py):
  ~/suikart-voice/pt/bin/python scripts/reg-voice/name_box.py
PC (the venv from render_vox.py; not while render_vox.py is running, they share the processor). Leave it running
overnight: it also voices the fresh lines the game site writes at 1 am Hawaii time.
  & "$HOME\\reg-vox\\Scripts\\python.exe" scripts\\reg-voice\\name_box.py --engine vox
The owner's tools (no engine needed):
  ... name_box.py --ask "Dusty Merkin"      make a name before anyone races with it
  ... name_box.py --block "Some Name"       never say this name (--unblock to undo)
Stop it with Ctrl+C. It picks up where it left off.
"""
import argparse, json, os, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

SITE = 'https://suikart.tapdrop.link'
VOICES = ('calm', 'hype', 'hungover')
IDLE_S = 5          # wait between looks at an empty list
ERROR_S = 30        # wait after the site could not be reached
TAKES = 3           # tries a name at most; the first of a believable length is kept
UA = 'suikart-name-box/1'


def box_key():
    k = os.environ.get('REG_BOX_KEY', '').strip()
    if not k:
        f = Path.home() / '.suikart-reg-box-key'
        if f.exists():
            k = f.read_text(encoding='utf-8').strip()
    if len(k) < 24:
        sys.exit('No name box key. Put the key (the REG_BOX_KEY secret on the game site) in ~/.suikart-reg-box-key')
    return k


def call(site, key, method, path, body=None, ctype='application/json'):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    req = urllib.request.Request(site + path, data=data, method=method,
                                 headers={'Authorization': 'Bearer ' + key, 'User-Agent': UA, 'Content-Type': ctype})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode() or '{}')


def text_for(say, voice):
    """What the engine reads: just the name, said as a call ("Dusty Merkin!") or a remark ("Dusty Merkin.")."""
    return say + ('!' if voice == 'hype' else '.')


class Pocket:
    """The laptop's small engine (render.py's settings, "version 6")."""
    name = 'pt'

    def __init__(self):
        import torch
        torch.set_num_threads(1)
        import render as R
        from pocket_tts import TTSModel
        self.R = R
        self.model = TTSModel.load_model(language=R.MODEL, temp=R.TEMP, quantize=True, eos_threshold=R.EOS)
        self.sr = self.model.sample_rate
        self.states = {}

    def speak(self, voice, text):
        if voice not in self.states:
            self.states[voice] = self.model.get_state_for_audio_prompt(str(self.R.fetch(self.R.CLIPS[voice])))
        return self.model.generate_audio(self.states[voice], text).squeeze().cpu().numpy()


class Vox:
    """The PC's bigger engine (render_vox.py's settings)."""
    name = 'vox'

    def __init__(self):
        import numpy as np, soundfile as sf, torch
        torch.set_num_threads(os.cpu_count() // 2 or 1)
        import render as R
        from voxcpm import VoxCPM
        import voxcpm.model.voxcpm2 as v2
        v2.pick_runtime_dtype = lambda device, dtype: 'float32'
        self.R, self.np, self.sf = R, np, sf
        self.model = VoxCPM.from_pretrained('openbmb/VoxCPM2', load_denoiser=False, optimize=False, device='cpu')
        self.sr = int(self.model.tts_model.sample_rate)
        self.caches = {}

    def speak(self, voice, text):
        if voice not in self.caches:
            src = self.R.fetch(self.R.CLIPS[voice])
            wav = src.with_suffix('.vox.wav')
            if not wav.exists():
                a, rate = self.sf.read(str(src), dtype='float32', always_2d=True)
                self.sf.write(str(wav), a.mean(axis=1), rate)
            self.caches[voice] = self.model.tts_model.build_prompt_cache(reference_wav_path=str(wav))
        gen = self.model.tts_model._generate_with_prompt_cache(
            target_text=text, prompt_cache=self.caches[voice], min_len=2, max_len=1024, inference_timesteps=10,
            cfg_value=2.0, retry_badcase=True, retry_badcase_max_times=3, retry_badcase_ratio_threshold=6.0,
            streaming=False)
        try:
            wav, _, _ = next(gen)
        finally:
            gen.close()
        raw = wav.squeeze(0).cpu().numpy().astype('float32')
        peak = float(self.np.abs(raw).max()) if raw.size else 0.0
        return raw * (0.6 / peak) if peak > 1e-6 else raw


def voice_line(engine, text, voice):
    """A whole line (the nightly writers' room) in one voice, as MP3 bytes."""
    import numpy as np, soundfile as sf
    R = engine.R
    expect = max(.8, len(text) / R.CHARS_PER_S)
    ok = lambda d: 0.6 * expect <= d <= 1.8 * expect + 0.6
    best, best_err = None, None
    for _ in range(TAKES):
        audio = R.trim_and_level(engine.speak(voice, text), engine.sr, np)
        dur = audio.size / engine.sr
        err = abs(dur - expect) / expect
        if best is None or err < best_err:
            best, best_err = audio, err
        if ok(dur):
            break
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / 'line.mp3'
        R.write_mp3(p, best, engine.sr, sf)
        return p.read_bytes(), best.size / engine.sr


def voice_name(engine, say, voice):
    """The best of a few takes of one name in one voice, as MP3 bytes."""
    import numpy as np, soundfile as sf
    R = engine.R
    text = text_for(say, voice)
    expect = max(.4, len(say) / R.CHARS_PER_S)
    ok = lambda d: 0.3 * expect <= d <= 3 * expect + 0.5
    best, best_err = None, None
    for _ in range(TAKES):
        audio = R.trim_and_level(engine.speak(voice, text), engine.sr, np)
        dur = audio.size / engine.sr
        err = abs(dur - expect) / expect
        if best is None or err < best_err:
            best, best_err = audio, err
        if ok(dur):
            break
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / 'name.mp3'
        R.write_mp3(p, best, engine.sr, sf)
        return p.read_bytes(), best.size / engine.sr


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--engine', choices=['pt', 'vox'], default='pt', help='pt: the laptop (default); vox: the PC')
    ap.add_argument('--site', default=os.environ.get('SUIKART_SITE', SITE), help=f'the game site (default {SITE})')
    ap.add_argument('--once', action='store_true', help='voice what is on the list now, then stop')
    ap.add_argument('--daily', action=argparse.BooleanOptionalAction, default=None,
                    help="also voice the nightly writers' room's lines (default: on for the PC, off for the laptop)")
    ap.add_argument('--ask', metavar='NAME', help='put a name on the list (then voice it, unless --no-voice)')
    ap.add_argument('--block', metavar='NAME', help='never say this name')
    ap.add_argument('--unblock', metavar='NAME', help='let a blocked name be said again')
    args = ap.parse_args()
    key, site = box_key(), args.site.rstrip('/')

    if args.block or args.unblock:
        r = call(site, key, 'POST', '/api/reg/block', {'name': args.block or args.unblock, 'blocked': bool(args.block)})
        print(('Blocked: ' if args.block else 'Unblocked: ') + (args.block or args.unblock) if r.get('ok') else f'Refused: {r}')
        return
    if args.ask:
        r = call(site, key, 'POST', '/api/reg/ask', {'name': args.ask})
        if not r.get('ok'):
            sys.exit(f'He won\'t say that one ({r.get("code")}): a jumble, an address or another alphabet.')
        print(f'On the list: {args.ask} ({r["key"]}).')

    print(f'Loading the {"bigger (PC)" if args.engine == "vox" else "small (laptop)"} engine ...', flush=True)
    t0 = time.time()
    engine = Vox() if args.engine == 'vox' else Pocket()
    print(f'  ready in {time.time() - t0:.0f} s. Watching {site} for new names (Ctrl+C to stop).', flush=True)
    daily = args.daily if args.daily is not None else args.engine == 'vox'
    if daily:
        print('  and the nightly fresh lines.', flush=True)
    quiet = False
    failed = {}  # (key, voice) -> failures this run: a name that keeps failing is left alone after two
    while True:
        try:
            names = call(site, key, 'GET', f'/api/reg/queue?engine={engine.name}&limit=10').get('names', [])
        except KeyboardInterrupt:
            print('\nStopped.')
            return
        except (urllib.error.URLError, OSError, ValueError) as e:
            code = getattr(e, 'code', None)
            if code in (401, 403):
                sys.exit('The site refused the key: check ~/.suikart-reg-box-key matches REG_BOX_KEY.')
            print(f'  could not reach the site ({e}); trying again in {ERROR_S} s', flush=True)
            time.sleep(ERROR_S)
            continue
        names = [dict(n, voices=[v for v in n['voices'] if failed.get((n['key'], v), 0) < 2]) for n in names]
        names = [n for n in names if n['voices']]
        lines = []
        if daily and not names:
            try:
                lines = [l for l in call(site, key, 'GET', f'/api/reg/daily/queue?engine={engine.name}&limit=10').get('lines', [])
                         if failed.get((l['id'], 'line'), 0) < 2]
            except (urllib.error.URLError, OSError, ValueError) as e:
                print(f'  could not read the nightly lines ({e})', flush=True)
        for l in lines:
            try:
                t1 = time.time()
                mp3, dur = voice_line(engine, l['say'], l['voice'])
                r = call(site, key, 'PUT', f"/api/reg/daily/{l['id']}?engine={engine.name}", mp3, 'audio/mpeg')
                print(f"  nightly {l['id']} ({l['voice']}): {dur:.1f} s, made in {time.time() - t1:.0f} s"
                      + ('' if r.get('kept') else ' (not kept)'), flush=True)
            except KeyboardInterrupt:
                print('\nStopped. Run it again to carry on.')
                return
            except Exception as e:
                failed[(l['id'], 'line')] = failed.get((l['id'], 'line'), 0) + 1
                print(f"  nightly {l['id']}: FAILED ({type(e).__name__}: {e})", flush=True)
        if lines:
            quiet = False
            continue
        if not names:
            if args.once:
                print('Nothing left to voice.')
                return
            if not quiet:
                print('  nothing to voice; waiting for new names ...', flush=True)
                quiet = True
            time.sleep(IDLE_S)
            continue
        quiet = False
        for n in names:
            for voice in [v for v in VOICES if v in n['voices']]:
                try:
                    t1 = time.time()
                    mp3, dur = voice_name(engine, n['say'], voice)
                    r = call(site, key, 'PUT', f"/api/reg/name/{n['key']}/{voice}?engine={engine.name}", mp3, 'audio/mpeg')
                    print(f"  {n['say']} ({voice}): {dur:.1f} s, made in {time.time() - t1:.0f} s"
                          + ('' if r.get('kept') else ' (not kept: the PC has a better one)'), flush=True)
                except KeyboardInterrupt:
                    print('\nStopped. Run it again to carry on.')
                    return
                except Exception as e:  # one bad name must not stop the box
                    failed[(n['key'], voice)] = failed.get((n['key'], voice), 0) + 1
                    print(f"  {n['say']} ({voice}): FAILED ({type(e).__name__}: {e})", flush=True)
                    time.sleep(2)


if __name__ == '__main__':
    main()
