#!/usr/bin/env python3
"""Voice Reg Ledger's lines with the bigger engine (VoxCPM2, Apache-2.0) on the owner's Windows PC.
The laptop's small engine (render.py) flattens a shouted voice and needed round after round of re-voicing. In a blind
test this engine's excited takes won 7 of 8, and 79 of its 85 excited lines were right first
take, so every line is voiced here now: one engine, one voice. It copies the same three reference clips, and the clips
go through the same trimming, levelling and manifest as the laptop's.
It runs on the processor (the PC's graphics card is not supported): about 12 s of work for each second of speech
on a Ryzen 5 3600, so all 729 lines are an overnight job (about 9 hours) and one line is under a minute.
Setup once, in PowerShell (Python 3.12; the engine does not run on 3.13 or later):
  py -3.12 -m venv "$HOME\\reg-vox"
  & "$HOME\\reg-vox\\Scripts\\python.exe" -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
  & "$HOME\\reg-vox\\Scripts\\python.exe" -m pip install voxcpm soundfile
Run from the repo folder (the first run downloads the engine, about 5 GB):
  & "$HOME\\reg-vox\\Scripts\\python.exe" scripts\\reg-voice\\render_vox.py                 # every line not yet voiced here
  & "$HOME\\reg-vox\\Scripts\\python.exe" scripts\\reg-voice\\render_vox.py --force --only "win-7,lead-9"
It can be stopped and run again: it carries on where it stopped (scripts/reg-voice/vox-voiced.json lists what is done).
Trying spellings for a word he says wrong: --try voices "The <spelling>." once for each spelling given, into the
reg-try folder (not committed), and opens a page to listen and pick. Nothing in public/reg changes.
  & "$HOME\\reg-vox\\Scripts\\python.exe" scripts\\reg-voice\\render_vox.py --try "Cardboardilack,Cardboard Illack"
Takes: the lines he says most (scripts/reg-voice/common.txt) are voiced three times, as <id>.mp3, <id>.t2.mp3 and
<id>.t3.mp3, so the same words are not always the very same recording. They are in the same run, after every other
line; "--only lead-1.t2" voices one take again.
"""
import argparse, json, os, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render as R  # the laptop script: the same lines, trimming, levelling, MP3 and manifest

DONE = Path(__file__).with_name('vox-voiced.json')
ENGINE = 'openbmb/VoxCPM2'
TAKES = 2  # tries a line at most; the first take of a believable length is kept


def load_done():
    try:
        return set(json.loads(DONE.read_text(encoding='utf-8')))
    except (OSError, ValueError):
        return set()


def save_done(done):
    DONE.write_text(json.dumps(sorted(done), indent=1) + '\n', encoding='utf-8', newline='\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--only', help="only these line ids, comma-separated; one ending in '-' matches every id starting with it")
    ap.add_argument('--force', action='store_true', help='voice again even if this engine has already voiced the line')
    ap.add_argument('--list', action='store_true', help='only say what would be voiced')
    ap.add_argument('--try', dest='spellings', help='spellings to try, comma-separated: each voiced as "The <spelling>." into reg-try/')
    ap.add_argument('--voice', default='calm', help="the voice for --try: calm, hype or hungover")
    args = ap.parse_args()
    import numpy as np
    import soundfile as sf

    data = R.lines_json()
    R.data = data
    prefixes = [p.strip() for p in (args.only or '').replace('\n', ',').split(',') if p.strip()]
    match = lambda i: any(i == p or (p.endswith('-') and i.startswith(p)) for p in prefixes)
    done = load_done()
    todo = [l for l in data['lines'] if l['voice'] in R.VOX_VOICES and (not prefixes or match(l['id']))
            and (args.force or l['id'] not in done or not (R.OUT / f"{l['id']}.mp3").exists())]
    # Lines with no clip at all first, then his hungover lines (the least tested voice), then the rest; the extra
    # takes of his most-said lines come last of all (he works without them).
    todo.sort(key=lambda l: ('take' in l, (R.OUT / f"{l['id']}.mp3").exists(), l['voice'] != 'hungover'))
    tries_ = [x.strip() for x in (args.spellings or '').split(',') if x.strip()]
    if tries_:
        todo = [{'id': f'try-{i + 1}', 'voice': args.voice, 'say': f'The {w}.', 'word': w} for i, w in enumerate(tries_)]
    if not todo:
        print('Nothing to voice.')
        try:
            R.extra_noises(sf, np, False)
        except Exception as e:
            print(f'Could not fetch the booth sounds ({type(e).__name__}: {e}).')
        R.write_manifest()
        return
    speech = sum(len(l['say']) for l in todo) / R.CHARS_PER_S
    print(f'{len(todo)} lines to voice with {ENGINE}: about {speech / 60:.0f} min of speech, '
          f'so about {speech * 12.5 / 3600:.1f} hours on a Ryzen 5 3600.')
    if args.list:
        print(', '.join(l['id'] for l in todo))
        return

    t0 = time.time()
    import torch
    torch.set_num_threads(os.cpu_count() // 2 or 1)  # the real cores
    from voxcpm import VoxCPM
    import voxcpm.model.voxcpm2 as v2
    # The engine's own number format (bfloat16) has to be emulated on a processor without it (a Ryzen 3600 has none),
    # which is twice as slow. Plain float32 is what processors are fast at.
    v2.pick_runtime_dtype = lambda device, dtype: 'float32'
    model = VoxCPM.from_pretrained(ENGINE, load_denoiser=False, optimize=False, device='cpu')
    sr = int(model.tts_model.sample_rate)
    print(f'  engine ready in {time.time() - t0:.0f} s')

    # His reference clip, as a WAV (the engine reads it with librosa), studied once for each voice.
    caches = {}

    def cache(voice):
        if voice not in caches:
            t = time.time()
            src = R.fetch(R.CLIPS[voice])
            wav = src.with_suffix('.vox.wav')
            if not wav.exists():
                a, rate = sf.read(str(src), dtype='float32', always_2d=True)
                sf.write(str(wav), a.mean(axis=1), rate)
            caches[voice] = model.tts_model.build_prompt_cache(reference_wav_path=str(wav))
            print(f'  {voice} voice studied in {time.time() - t:.0f} s')
        return caches[voice]

    def speak(voice, say):
        gen = model.tts_model._generate_with_prompt_cache(
            target_text=' '.join(say.split()), prompt_cache=cache(voice), min_len=2, max_len=4096,
            inference_timesteps=10, cfg_value=2.0, retry_badcase=True, retry_badcase_max_times=3,
            retry_badcase_ratio_threshold=6.0, streaming=False)
        try:
            wav, _, _ = next(gen)
        finally:
            gen.close()
        raw = wav.squeeze(0).cpu().numpy().astype('float32')
        peak = float(np.abs(raw).max()) if raw.size else 0.0
        return raw * (0.6 / peak) if peak > 1e-6 else raw  # a steady level going in: the trim's threshold is absolute

    if tries_:
        out = R.REPO / 'reg-try'
        out.mkdir(exist_ok=True)
        rows = []
        for l in todo:
            audio = R.trim_and_level(speak(l['voice'], l['say']), sr, np)
            R.write_mp3(out / f"{l['id']}.mp3", audio, sr, sf)
            print(f"  {l['word']}: {audio.size / sr:.1f} s", flush=True)
            rows.append(f"<p><button onclick=\"new Audio('{l['id']}.mp3').play()\">Play</button> {l['say']}</p>")
        page = out / 'index.html'
        page.write_text('<!doctype html><meta charset=utf-8><title>Reg: spellings</title><body style="font:18px sans-serif">'
                        '<h1>Which one sounds right?</h1>' + ''.join(rows), encoding='utf-8')
        import webbrowser
        webbrowser.open(page.as_uri())
        print(f'Listen in {page}')
        return

    spent, spoken, n_done = 0.0, 0.0, 0
    for n, l in enumerate(todo, 1):
        expect = len(l['say']) / R.CHARS_PER_S
        ok = lambda d: 0.6 * expect <= d <= 1.8 * expect + 0.6
        best, best_err, tries = None, None, 0
        t1 = time.time()
        try:
            for _ in range(TAKES):
                tries += 1
                audio = R.trim_and_level(speak(l['voice'], l['say']), sr, np)
                dur = audio.size / sr
                err = abs(dur - expect) / max(expect, .5)
                if best is None or err < best_err:
                    best, best_err = audio, err
                if ok(dur):
                    break
        except KeyboardInterrupt:
            print('\nStopped. Run it again to carry on.')
            break
        except Exception as e:  # one bad line must not stop the run
            print(f"[{n}/{len(todo)}] {l['id']}: FAILED ({type(e).__name__}: {e})")
            continue
        took = time.time() - t1
        R.write_mp3(R.OUT / f"{l['id']}.mp3", best, sr, sf)
        done.add(l['id'])
        save_done(done)
        spent += took
        spoken += best.size / sr
        n_done += 1
        left = sum(len(x['say']) for x in todo[n:]) / R.CHARS_PER_S * spent / max(spoken, 1) / 60
        flag = '' if ok(best.size / sr) else '  (check this one: odd length)'
        print(f"[{n}/{len(todo)}] {l['id']}: {best.size / sr:.1f} s, voiced in {took:.0f} s"
              f"{f' ({tries} takes)' if tries > 1 else ''}{flag}   about "
              + (f'{left / 60:.1f} hours' if left >= 90 else f'{left:.0f} min') + ' left', flush=True)
        if n % 25 == 0:
            R.write_manifest()
    print(f'Done: {n_done} lines, {spoken:.0f} s of speech in {spent / 60:.0f} min.')
    # Sound effects for the booth that are not cut yet (the door, the flush...): fetched once, a few seconds' work.
    try:
        R.extra_noises(sf, np, False)
    except Exception as e:
        print(f'Could not fetch the booth sounds ({type(e).__name__}: {e}); run render.py --noises later.')
    R.write_manifest()


if __name__ == '__main__':
    main()
