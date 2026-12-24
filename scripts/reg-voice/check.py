#!/usr/bin/env python3
"""Check Reg's voiced lines by ear, automatically: a speech-to-text model writes down what each clip actually says,
and every clip whose words don't match its script is flagged (gibberish, mangled or skipped words, a cut-off
ending, rambling on). Free, on the laptop. You then only listen to the flagged ones.
Setup once (Whisper base.en, about 300 MB the first time, from Hugging Face like the voice model):
  ~/suikart-voice/pt/bin/pip install transformers
Run from the repo:
  ~/suikart-voice/pt/bin/python scripts/reg-voice/check.py            # every voiced line
  ~/suikart-voice/pt/bin/python scripts/reg-voice/check.py --only win- # some of them (as render.py --only)
  ~/suikart-voice/pt/bin/python scripts/reg-voice/check.py --trim      # also cut babble after his last scripted word
It prints the flagged clips (what he should say, what was heard) and the command to voice them again, and writes
the full list to reg-check.txt.
"""
import argparse, json, re, subprocess, sys, time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / 'public' / 'reg'
REPORT = REPO / 'reg-check.txt'
# How to start this Python from the repo folder on this machine (the laptop, or the Windows PC in PowerShell).
PY = f'& "{sys.executable}"' if sys.platform == 'win32' else (
    '~' + sys.executable[len(str(Path.home())):] if sys.executable.startswith(str(Path.home())) else sys.executable)
MODEL = 'openai/whisper-base.en'
SR = 16000

# Words the speech model often writes differently; the same meaning, so not mistakes.
SAME = {
    'gday': 'gday', 'g day': 'gday', 'good day': 'gday', 'gidday': 'gday', 'giday': 'gday', 'okay': 'ok', 'alright': 'alright', 'all right': 'alright',
    'mr': 'mister', 'mrs': 'missus', 'sui': 'swee', 'sweet': 'swee', 'lofi': 'lofi', 'lo fi': 'lofi', 'low fi': 'lofi',
    'tapdrop': 'tap drop', 'skooner': 'schooner', 'schooners': 'schooner', 'mum': 'mum', 'mom': 'mum', 'mam': 'mum',
    'reg': 'reg', 'ledger': 'ledger', 'arse': 'ass', 'arsed': 'assed', 'gm': 'g m', 'fud': 'fud', 'fudd': 'fud',
}
NUM = {'zero': '0', 'one': '1', 'two': '2', 'three': '3', 'four': '4', 'five': '5', 'six': '6', 'seven': '7', 'eight': '8',
       'nine': '9', 'ten': '10', 'oh': '0'}


def words(text):
    t = text.lower().replace('’', "'")
    t = re.sub(r"'", '', t)
    t = re.sub(r'[^a-z0-9 ]+', ' ', t)
    t = ' ' + ' '.join(t.split()) + ' '
    for a, b in sorted(SAME.items(), key=lambda kv: -len(kv[0])):
        t = t.replace(f' {a} ', f' {b} ')
    out = []
    for w in t.split():
        if w.isdigit():
            out.extend(list(w))  # "808" heard as digits vs "eight oh eight"
        else:
            out.append(NUM.get(w, w))
    return out


def wer(ref, hyp):
    """Word error rate of what was heard against the script (0 perfect, 1 nothing right)."""
    if not ref:
        return 0.0 if not hyp else 1.0
    d = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        prev, d[0] = d[0], i
        for j, h in enumerate(hyp, 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (r != h))
            prev, d[j] = d[j], cur
    return d[len(hyp)] / len(ref)


def judge(script_variants, heard):
    """('ok' | 'check' | 'bad', reason) for one clip."""
    h = words(heard)
    best = min((wer(words(s), h), s) for s in script_variants)
    score, script = best
    ref = words(script)
    reasons = []
    if not h:
        return 'bad', 'silent or nothing understood', score
    # Cut off: the script's last two words are nowhere near the end of what was heard.
    tail = ref[-2:] if len(ref) >= 4 else ref[-1:]
    if tail and not all(w in h[-(len(tail) + 3):] for w in tail):
        reasons.append('ending missing (cut off?)')
    if len(h) > len(ref) * 1.5 + 3:
        reasons.append('much longer than the script (rambling or repeats)')
    if len(h) < len(ref) * 0.6 - 1:
        reasons.append('words missing')
    if score >= 0.5:
        reasons.insert(0, 'words do not match (gibberish or mangled)')
    elif score >= 0.25 and not reasons:
        reasons.append('some words differ')
    level = 'bad' if score >= 0.5 or 'ending missing (cut off?)' in reasons and score >= 0.2 else 'check' if reasons else 'ok'
    return level, '; '.join(reasons), score


def trim_after_last_word(path, line, asr, np, sf):
    """Cut a clip 0.25 s after the last word of its script, if more than 0.4 s of sound follows it (babble, a stray
    syllable). Returns the seconds cut, or 0. Leaves the clip alone when the last word can't be found."""
    raw, sr = sf.read(str(path), dtype='float32', always_2d=True)
    raw = raw.mean(axis=1)
    audio16 = load_audio(path, np, sf)
    out = asr({'raw': audio16, 'sampling_rate': SR}, return_timestamps='word')
    heard = (out.get('text') or '').strip()
    if len(words(line['text'])) < 3:
        return 0, heard
    chunks = [c for c in out.get('chunks', []) if c.get('timestamp') and c['timestamp'][1] is not None]
    last = words(line['text'])[-1]
    end = None
    for c in reversed(chunks[-6:]):
        w = words(c['text'])
        if w and (w[-1] == last or (len(last) > 3 and w[-1][:4] == last[:4])):
            end = float(c['timestamp'][1])
            break
    dur = raw.size / sr
    if end is None or dur - end <= 0.4:
        return 0, heard
    keep = int(min(dur, end + 0.25) * sr)
    clip = raw[:keep].copy()
    f = min(clip.size // 2, int(0.08 * sr))
    clip[-f:] *= np.linspace(1, 0, f, dtype='float32')
    tmp = path.with_suffix('.tmp.mp3')
    try:
        sf.write(str(tmp), clip, sr, format='MP3', compression_level=0.55)
    except TypeError:
        sf.write(str(tmp), clip, sr, format='MP3')
    tmp.replace(path)
    # What was heard, minus anything after the cut.
    kept = ' '.join(c['text'].strip() for c in chunks if c['timestamp'][1] <= keep / sr + 0.05)
    return dur - keep / sr, kept or heard


def lines_json():
    # Node 22 needs the flag to read TypeScript; newer Nodes read it anyway and may not know the flag.
    for flags in (['--experimental-strip-types'], []):
        r = subprocess.run(['node', *flags, str(REPO / 'scripts' / 'reg-lines.mjs')],
                           capture_output=True, text=True, encoding='utf-8', cwd=REPO)
        if r.returncode == 0 and r.stdout.strip():
            break
    if r.returncode != 0 or not r.stdout.strip():
        sys.exit('Could not read the lines (is Node 22+ installed?):\n' + r.stderr)
    return json.loads(r.stdout)


def load_audio(path, np, sf):
    a, sr = sf.read(str(path), dtype='float32', always_2d=True)
    a = a.mean(axis=1)
    if sr != SR:  # linear resample is plenty for speech-to-text
        n = int(round(a.size * SR / sr))
        a = np.interp(np.linspace(0, a.size - 1, n), np.arange(a.size), a).astype('float32')
    return a


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--only', help="line ids, comma-separated; one ending in '-' matches every id starting with it")
    ap.add_argument('--skip', help="leave these out (same form as --only), e.g. lines you have already listened to")
    ap.add_argument('--model', default=MODEL, help=f'speech-to-text model (default {MODEL}; small.en is better and slower)')
    ap.add_argument('--trim', action='store_true', help='cut anything after his last scripted word (babble, a stray syllable), then check')
    args = ap.parse_args()
    import numpy as np, soundfile as sf, torch
    torch.set_num_threads(4)
    try:
        from transformers import WhisperForConditionalGeneration, WhisperProcessor
        from transformers.utils import logging as hf_logging
        hf_logging.set_verbosity_error()  # no per-clip notes about generation settings
    except ImportError:
        sys.exit('Install the speech-to-text library first:\n  ~/suikart-voice/pt/bin/pip install transformers')
    data = lines_json()
    only = args.only or ''
    if only.startswith('@'):
        only = (REPO / only[1:]).read_text(encoding='utf-8')
    prefixes = [p.strip() for p in only.replace('\n', ',').split(',') if p.strip()]
    skips = [p.strip() for p in (args.skip or '').split(',') if p.strip()]
    hit = lambda i, ps: any(i == p or (p.endswith('-') and i.startswith(p)) for p in ps)
    match = lambda i: (not prefixes or hit(i, prefixes)) and not hit(i, skips)
    # Single words for tag guesses ("Arvo.") are too short to judge fairly; they are listed, not flagged.
    todo = [l for l in data['lines'] if match(l['id']) and (OUT / f"{l['id']}.mp3").exists()]
    if not todo:
        sys.exit('No voiced lines to check (run render.py first).')
    model_name = args.model if '/' in args.model else f'openai/whisper-{args.model}'
    print(f'Checking {len(todo)} clips with {model_name} ...')
    proc = model = None
    if not args.trim:
        proc = WhisperProcessor.from_pretrained(model_name)
        model = WhisperForConditionalGeneration.from_pretrained(model_name).eval()
        model.generation_config.max_length = None  # max_new_tokens below is the limit
    asr = None
    if args.trim:
        from transformers import pipeline
        asr = pipeline('automatic-speech-recognition', model=model_name, device=-1)
    trimmed = []
    results, t0 = [], time.time()
    for n, l in enumerate(todo, 1):
        if asr is not None:
            # One listen per clip: the trim pass's transcript is the one checked.
            cut, heard = trim_after_last_word(OUT / f"{l['id']}.mp3", l, asr, np, sf)
            if cut:
                trimmed.append((l['id'], cut))
        else:
            audio = load_audio(OUT / f"{l['id']}.mp3", np, sf)
            feats = proc(audio, sampling_rate=SR, return_tensors='pt').input_features
            with torch.inference_mode():
                ids = model.generate(feats, max_new_tokens=160)
            heard = proc.batch_decode(ids, skip_special_tokens=True)[0].strip()
        short = l['cat'] in ('tagword',) or len(words(l['text'])) <= 2
        level, why, score = judge([l['say'], l['text']], heard)
        if short and level != 'ok':
            level, why = 'short', 'one or two words: listen if unsure'
        results.append({'id': l['id'], 'level': level, 'why': why, 'score': round(score, 2), 'say': l['text'], 'heard': heard})
        if n % 25 == 0:
            print(f'  {n}/{len(todo)} ({time.time() - t0:.0f} s)')
    order = {'bad': 0, 'check': 1, 'short': 2, 'ok': 3}
    results.sort(key=lambda r: (order[r['level']], -r['score']))
    counts = {k: sum(r['level'] == k for r in results) for k in order}
    lines = [f"Reg clip check: {len(results)} clips. {counts['bad']} bad, {counts['check']} to check, "
             f"{counts['short']} too short to judge, {counts['ok']} fine.", '']
    for r in results:
        if r['level'] in ('bad', 'check'):
            lines += [f"[{r['level'].upper()}] {r['id']}  ({r['why']})", f"   should say: {r['say']}", f"   heard:      {r['heard']}", '']
    bad = [r['id'] for r in results if r['level'] == 'bad']
    if bad:
        lines += ['Voice the bad ones again:', f'  {PY} scripts/reg-voice/render.py --force --only "' + ','.join(bad) + '"', '']
    lines += ['--- every clip ---'] + [f"{r['level']:5} {r['score']:.2f} {r['id']}: {r['heard']}" for r in results]
    REPORT.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    if args.trim:
        lines.insert(1, f'Trimmed the end of {len(trimmed)} clips: ' + ', '.join(f'{i} ({c:.1f} s)' for i, c in trimmed))
    flagged = '\n'.join(lines[:lines.index('--- every clip ---')])
    print('\n' + flagged)
    print(f'Full list: {REPORT}')


if __name__ == '__main__':
    main()
