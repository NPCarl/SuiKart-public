#!/usr/bin/env python3
"""Voice Reg Ledger's lines on a local voice box (the 8 GB Linux laptop), free, with a local TTS engine.
Writes public/reg/<line id>.mp3 for every line in shared/commentary/lines.ts, his noises as
public/reg/noise-<name>.mp3, and public/reg/manifest.json (the game reads it to know which clips exist; a line
without a clip is shown as a caption only).
Settings are "version 6": the generator 4.0.1, model english_2026-09_24l,
temp 0.7, quantize on, one thread, eos_threshold 0. Each line copies one reference clip (calm, hype or hungover);
track-nerd and sponsor lines use calm (the nerd clip does not copy reliably; the awed wording carries it).
Setup once (the model is gated: accept the terms at huggingface.co/kyutai/pocket-tts and log in):
  python3 -m venv ~/suikart-voice/pt && ~/suikart-voice/pt/bin/pip install "pocket-tts[quantize]==4.0.1" soundfile numpy
  ~/suikart-voice/pt/bin/hf auth login
Run from the repo (lines already voiced are skipped, so it can be stopped and run again):
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py            # everything missing
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --only win- # just the winner calls (ends in -: every id starting with it)
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --only go-1,win-1 # exactly these lines
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --force --only tag-lfg
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --noises   # only (re)cut his noises and the booth sounds
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --clean-tails --relevel  # tidy the ends, even the loudness
  ~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --manifest # only rewrite manifest.json
Expect roughly 1 to 1.5x real time on the laptop: about 400 lines take a couple of hours the first time.
"""
import argparse, hashlib, json, os, subprocess, sys, time, urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / 'public' / 'reg'
CACHE = Path(os.environ.get('SUIKART_REG_CACHE', Path.home() / '.cache' / 'suikart-reg'))

# Reference clips, one per voice (AI_COMMENTATOR_SMALL_BOX.md). The copy flattens accent and feeling, so each is
# pushed past the target on purpose.
CLIPS = {
    'calm': 'https://cdn.creativeclaw.co/u/53c02e35/audio/7267a1ed-dd5d-4675-aa8f-e9b062f668a5.mp3',
    'hype': 'https://cdn.creativeclaw.co/u/53c02e35/audio/63cba452-4752-476d-b32c-bb4c06ceeb2c.mp3',
    'hungover': 'https://cdn.creativeclaw.co/u/53c02e35/audio/836e3f8a-8724-45a9-8b49-1e08509b7730.mp3',
}
# His noises, one recording in this order (sigh, yawn, pfft, groan, deep sigh, mm, righto, laugh, chuckle, sip,
# burp, tut, whistle, ooh); cut apart at the silences.
NOISES_CLIP = 'https://cdn.creativeclaw.co/u/53c02e35/audio/f13f72ef-a79b-4ff8-aa67-ba61f93f1d48.mp3'
SPLIT_NOISES = ['sigh', 'yawn', 'pfft', 'groan', 'deepsigh', 'mm', 'righto', 'laugh', 'chuckle', 'sip', 'burp', 'tut',
                'whistle', 'ooh']
EXTRA_NOISES = {
    # hall, the producer in his earpiece (through the phone filter: tiny and far away), his glass on the desk.
    'door': ('https://cdn.creativeclaw.co/u/53c02e35/audio/9bbfa618-4ac8-46c5-b150-de40f40ad41b.mp3', False),
    'creak': ('https://cdn.creativeclaw.co/u/53c02e35/audio/310f17f3-0047-4da8-9f07-71a25a0f1624.mp3', False),
    'flush': ('https://cdn.creativeclaw.co/u/53c02e35/audio/44f2ad64-12d1-4232-8dd9-973c533edcf9.mp3', False),
    'earpiece': ('https://cdn.creativeclaw.co/u/53c02e35/audio/c60cf393-6382-4675-aad9-b194f05f8a70.mp3', True),
    'clink': ('https://cdn.creativeclaw.co/u/53c02e35/audio/46a47ed8-2cd5-43d7-8cf1-da914e93a75c.mp3', False),
}
# Sound effects, not voice: levelled a little under his voice like his noises.
QUIET_NOISES = {'door', 'creak', 'flush', 'clink'}

# Voices that this script leaves alone: they are voiced with the bigger engine on the Windows PC (render_vox.py).
# Owner, 2026-11-25: in a blind test the bigger engine's excited takes won 7 of 8 against this one's, and 79 of its 85
# excited lines were right first take; then every line moved there, so he is one voice throughout.
# This script is the fallback (--any-voice).
VOX_VOICES = {'calm', 'hype', 'hungover'}

MODEL = 'english_2026-09_24l'
TEMP = 0.7
EOS = 0.0
TAKES = 3              # tries a line at most; the first take of a believable length is kept
CHARS_PER_S = 15.0     # his pace, for judging a take's length (shared/commentary/director.ts uses the same)
PEAK = 0.89            # about -1 dBFS
LINE_RMS = 0.085       # every line this loud (about -21 dBFS over the voiced part): shouts and mutters match.
NOISE_RMS = 0.06       # his noises a little under his voice
MP3_QUALITY = 0.55     # soundfile compression_level (0 best quality, 1 smallest)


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


def fetch(url):
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / (hashlib.sha1(url.encode()).hexdigest()[:12] + Path(url).suffix)
    if not dest.exists():
        print('  downloading', url)
        tmp = dest.with_suffix('.part')
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(dest)
    return dest


def trim_and_level(audio, sr, np, pad=0.06, quiet=False):
    """Cut leading and trailing quiet, keep a little air, and bring the peak to PEAK (a noise: a bit lower)."""
    a = audio.astype('float32')
    if a.size == 0:
        return a
    loud = np.abs(a) > (0.05 * float(np.abs(a).max()) if quiet else 0.02)
    if loud.any():
        idx = np.flatnonzero(loud)
        s = max(0, idx[0] - int(pad * sr))
        e = min(a.size, idx[-1] + int(pad * 2 * sr))
        a = a[s:e]
    if not quiet:
        a = clean_tail(a, sr, np)
    a = level(a, sr, np, NOISE_RMS if quiet else LINE_RMS)
    # 8 ms fades so clips never click.
    f = min(a.size // 2, int(0.008 * sr))
    if f > 0:
        ramp = np.linspace(0, 1, f, dtype='float32')
        a[:f] *= ramp
        a[-f:] *= ramp[::-1]
    return a


def level(a, sr, np, target):
    """Bring the voiced part of a clip to the target loudness (RMS), then softly limit peaks above about -2 dBFS."""
    n = max(1, int(0.05 * sr))
    frames = a[:a.size // n * n].reshape(-1, n) if a.size >= n else a.reshape(1, -1)
    rms = np.sqrt((frames ** 2).mean(axis=1))
    voiced = rms[rms > 0.1 * float(rms.max() or 1)]
    loud = float(np.sqrt((voiced ** 2).mean())) if voiced.size else 0.0
    if loud <= 1e-6:
        return a
    out = a * (target / loud)
    knee, top = 0.85, PEAK
    mag = np.abs(out)
    over = mag > knee
    out[over] = np.sign(out[over]) * (knee + (top - knee) * np.tanh((mag[over] - knee) / (top - knee)))
    return out.astype('float32')


def clean_tail(a, sr, np):
    """Cut the little noises after his last word: a breath, a click, a half-syllable.
    Finds the loud stretches of the clip; while the last one is short, clearly quieter than his speech and set apart
    by a gap, it is dropped. The clip then ends shortly after the last real word, with a short fade.
    """
    hop = max(1, int(0.01 * sr))
    win = int(0.02 * sr)
    if a.size < win * 4:
        return a
    env = np.sqrt(np.convolve(a ** 2, np.ones(win) / win, mode='same'))[::hop]
    speech = float(np.percentile(env, 90)) or 1e-6
    loud = env > 0.15 * speech
    runs, start = [], None
    for i, v in enumerate(loud):
        if v and start is None:
            start = i
        elif not v and start is not None:
            runs.append([start, i])
            start = None
    if start is not None:
        runs.append([start, len(loud)])
    if len(runs) < 2:
        return a
    dropped = 0
    while len(runs) >= 2 and dropped < 3:
        s0, e0 = runs[-1]
        gap = s0 - runs[-2][1]
        length = e0 - s0
        peak = float(env[s0:e0].max())
        # A tail blip: under 0.4 s, under 55% of his speech level, after a gap of 60 ms or more.
        if length < 40 and peak < 0.55 * speech and gap >= 6:
            runs.pop()
            dropped += 1
        else:
            break
    if not dropped:
        return a
    end = min(a.size, (runs[-1][1] + 8) * hop)
    out = a[:end].copy()
    f = min(out.size // 2, int(0.05 * sr))
    if f > 0:
        out[-f:] *= np.linspace(1, 0, f, dtype='float32')
    return out


def clean_tails_all(sf, np):
    """Clean the ends of clips already made (lines only: his noises are breaths on purpose)."""
    done = 0
    for p in sorted(OUT.glob('*.mp3')):
        if p.stem.startswith('noise-') or p.name.endswith('.tmp.mp3'):
            continue
        a, sr = sf.read(str(p), dtype='float32', always_2d=True)
        a = a.mean(axis=1)
        b = clean_tail(a, sr, np)
        if b.size < a.size:
            write_mp3(p, b, sr, sf)
            done += 1
            print(f'  {p.stem}: cut {(a.size - b.size) / sr:.2f} s off the end')
    print(f'Cleaned the end of {done} clips.')


def relevel_all(sf, np):
    """Even out clips already made (decode, level, encode again) without voicing them again."""
    done = 0
    for p in sorted(OUT.glob('*.mp3')):
        if p.name.endswith('.tmp.mp3'):
            continue
        a, sr = sf.read(str(p), dtype='float32', always_2d=True)
        a = level(a.mean(axis=1), sr, np, NOISE_RMS if p.stem.startswith('noise-') else LINE_RMS)
        write_mp3(p, a, sr, sf)
        done += 1
    print(f'Levelled {done} clips.')


def write_mp3(path, audio, sr, sf):
    tmp = path.with_suffix('.tmp.mp3')
    try:
        sf.write(str(tmp), audio, sr, format='MP3', compression_level=MP3_QUALITY)
    except TypeError:  # older soundfile without compression_level
        sf.write(str(tmp), audio, sr, format='MP3')
    tmp.replace(path)


def phone_line(audio, sr, np):
    """A voice heard through someone else's phone: only 300 to 3400 Hz, quiet, a touch of crackle."""
    spec = np.fft.rfft(audio)
    f = np.fft.rfftfreq(audio.size, 1 / sr)
    spec[(f < 300) | (f > 3400)] = 0
    out = np.fft.irfft(spec, audio.size).astype('float32')
    out = np.tanh(out * 3) / 3
    out += np.random.default_rng(7).normal(0, 0.004, out.size).astype('float32')
    peak = float(np.abs(out).max()) or 1.0
    return out * (0.35 / peak)


def extra_noises(sf, np, force):
    for name, (url, phone) in EXTRA_NOISES.items():
        path = OUT / f'noise-{name}.mp3'
        if path.exists() and not force:
            continue
        audio, sr = sf.read(str(fetch(url)), dtype='float32', always_2d=True)
        audio = trim_and_level(audio.mean(axis=1), sr, np, quiet=name in QUIET_NOISES)
        if phone:
            audio = phone_line(audio, sr, np)
        write_mp3(path, audio, sr, sf)
        print(f'  noise-{name} written')


def split_points(audio, sr, n, np):
    """Where the n sounds in one recording start and end: the voiced stretches, split at the n-1 longest silences.
    Works on loudness relative to the recording (sighs and breaths are much quieter than laughs), and glues together the
    short gaps inside one sound (a laugh is several bursts; "righto" is two syllables).
    """
    hop = max(1, int(0.01 * sr))
    win = int(0.03 * sr)
    env = np.sqrt(np.convolve(audio ** 2, np.ones(win) / win, mode='same'))[::hop]
    top = float(np.percentile(env, 95)) or 1e-6
    for rel in (0.12, 0.08, 0.05, 0.035, 0.025, 0.015):
        voiced = env > max(rel * top, 1e-4)
        runs, start = [], None
        for i, v in enumerate(voiced):
            if v and start is None:
                start = i
            elif not v and start is not None:
                runs.append([start, i])
                start = None
        if start is not None:
            runs.append([start, len(voiced)])
        runs = [r for r in runs if r[1] - r[0] >= 6]  # drop clicks under 60 ms
        if len(runs) < n:
            continue
        gaps = sorted(range(len(runs) - 1), key=lambda i: runs[i + 1][0] - runs[i][1], reverse=True)[:n - 1]
        cuts = sorted(gaps)
        spans, first = [], 0
        for g in cuts + [len(runs) - 1]:
            spans.append((runs[first][0], runs[g][1]))
            first = g + 1
        # Widen each sound into the silence around it (soft starts and ends of sighs sit under the threshold),
        # up to halfway to its neighbour and at most 0.4 s; the clip is trimmed against its own loudness afterwards.
        reach, parts = int(0.4 * sr / hop), []
        for i, (a, b) in enumerate(spans):
            lo = max(a - reach, (spans[i - 1][1] + a) // 2 if i else 0)
            hi = min(b + reach, (b + spans[i + 1][0]) // 2 if i + 1 < len(spans) else len(env))
            parts.append((lo * hop, min(audio.size, hi * hop)))
        return parts
    return None


NOISE_MAP = Path(__file__).with_name('noise-map.json')
CANDIDATES = REPO / 'reg-noises'


def candidates(audio, sr, np):
    """Every separate sound in the noises recording: loud stretches, with gaps under 0.25 s inside one sound kept
    together (a laugh's bursts), each widened a little into the silence around it."""
    hop = max(1, int(0.01 * sr))
    win = int(0.03 * sr)
    env = np.sqrt(np.convolve(audio ** 2, np.ones(win) / win, mode='same'))[::hop]
    top = float(np.percentile(env, 95)) or 1e-6
    voiced = env > max(0.05 * top, 1e-4)
    runs, start = [], None
    for i, v in enumerate(voiced):
        if v and start is None:
            start = i
        elif not v and start is not None:
            runs.append([start, i])
            start = None
    if start is not None:
        runs.append([start, len(voiced)])
    runs = [r for r in runs if r[1] - r[0] >= 6]
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] < 25:
            merged[-1][1] = r[1]
        else:
            merged.append(list(r))
    reach, out = int(0.3 * sr / hop), []
    for i, (a, b) in enumerate(merged):
        lo = max(a - reach, (merged[i - 1][1] + a) // 2 if i else 0)
        hi = min(b + reach, (b + merged[i + 1][0]) // 2 if i + 1 < len(merged) else len(env))
        out.append((lo * hop, min(audio.size, hi * hop)))
    return out


def write_candidates(sf, np):
    """Number every sound in the noises recording and make a page to label them by ear (reg-noises.html)."""
    audio, sr = sf.read(str(fetch(NOISES_CLIP)), dtype='float32', always_2d=True)
    audio = audio.mean(axis=1)
    parts = candidates(audio, sr, np)
    CANDIDATES.mkdir(exist_ok=True)
    for old in CANDIDATES.glob('*.mp3'):
        old.unlink()
    rows = []
    for i, (s0, e0) in enumerate(parts, 1):
        write_mp3(CANDIDATES / f'{i:02d}.mp3', trim_and_level(audio[s0:e0], sr, np, quiet=True), sr, sf)
        rows.append({'n': i, 'from': round(s0 / sr, 1), 'len': round((e0 - s0) / sr, 1)})
    page = REPO / 'reg-noises.html'
    page.write_text(NOISE_PAGE.replace('__ROWS__', json.dumps(rows)).replace('__NAMES__', json.dumps(SPLIT_NOISES)), encoding='utf-8')
    print(f'{len(parts)} sounds found. Label them in a browser:  {"start" if os.name == "nt" else "google-chrome"} {page}')


NOISE_PAGE = r'''<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reg: label his noises</title>
<style>body{font:15px/1.5 system-ui,sans-serif;background:#0d1b26;color:#f4ead6;margin:20px}h1{color:#f2b84b;font-size:18px}
.row{display:flex;gap:12px;align-items:center;padding:6px 8px;border-radius:8px}.row:nth-child(odd){background:#ffffff08}
button,select{font:inherit;border-radius:8px;border:1px solid #f2b84b88;background:#13293a;color:#f4ead6;padding:4px 10px}
small{color:#9fb3c2}textarea{width:100%;height:70px;font:12px ui-monospace,monospace;background:#13293a;color:#f4ead6;border-radius:8px;margin-top:10px}</style></head><body>
<h1>Label Reg's noises</h1><small>Play each sound and pick what it is. A sound split in two: give both halves the same name. Anything else: leave it on "skip".</small>
<div id="list"></div><small>Then paste this in the terminal (in ~/SuiKart):</small><textarea id="cmd" readonly></textarea><button id="copy">Copy</button>
<script>
const rows=__ROWS__,names=__NAMES__,a=new Audio(),pick={};
const list=document.getElementById('list');
for(const r of rows){const d=document.createElement('div');d.className='row';
 d.innerHTML='<button>&#9654; '+String(r.n).padStart(2,'0')+'</button><small>'+r.len+' s, at '+r.from+' s</small><select><option value="">skip</option>'+names.map(n=>'<option>'+n+'</option>').join('')+'</select>';
 d.querySelector('button').onclick=()=>{a.src='reg-noises/'+String(r.n).padStart(2,'0')+'.mp3';a.play()};
 const sel=d.querySelector('select');sel.onchange=()=>{pick[r.n]=sel.value;cmd()};list.appendChild(d)}
function cmd(){const m={};for(const [n,v] of Object.entries(pick))if(v)(m[v]??=[]).push(+n);
 const missing=names.filter(n=>!m[n]);
 document.getElementById('cmd').value="~/suikart-voice/pt/bin/python scripts/reg-voice/render.py --noise-map '"+JSON.stringify(m)+"'"+(missing.length?'\n# not labelled yet: '+missing.join(', '):'')}
document.getElementById('copy').onclick=()=>{const t=document.getElementById('cmd');t.select();navigator.clipboard?.writeText(t.value)};
cmd();
</script></body></html>'''


DROPPED_NOISES = {'ooh'}


def cut_noises(sf, np, force):
    extra_noises(sf, np, force)
    names = SPLIT_NOISES
    want = [OUT / f'noise-{n}.mp3' for n in names]
    if not force and all(p.exists() for n, p in zip(names, want) if n not in DROPPED_NOISES):
        return
    print('Noises: cutting the noises recording')
    audio, sr = sf.read(str(fetch(NOISES_CLIP)), dtype='float32', always_2d=True)
    audio = audio.mean(axis=1)
    if NOISE_MAP.exists():
        # Labelled by ear (reg-noises.html): each name is one or more numbered sounds, joined.
        cmap = json.loads(NOISE_MAP.read_text(encoding='utf-8'))
        cands = candidates(audio, sr, np)
        for name, path in zip(names, want):
            if name in DROPPED_NOISES:
                continue
            nums = sorted(cmap.get(name) or [])
            if not nums or not all(1 <= n <= len(cands) for n in nums):
                print(f'  noise-{name}: not labelled, left as it was')
                continue
            s0, e0 = cands[nums[0] - 1][0], cands[nums[-1] - 1][1]
            write_mp3(path, trim_and_level(audio[s0:e0], sr, np, quiet=True), sr, sf)
            print(f'  noise-{name}: {(e0 - s0) / sr:.1f} s (sounds {", ".join(map(str, nums))})')
        return
    parts = split_points(audio, sr, len(names), np)
    if not parts:
        print(f'  Could not find {len(names)} sounds in it; noises skipped (the game plays lines without them).')
        return
    for (s, e), name, path in zip(parts, names, want):
        if name in DROPPED_NOISES:
            continue
        clip = trim_and_level(audio[s:e], sr, np, quiet=True)
        write_mp3(path, clip, sr, sf)
        print(f'  noise-{name}: {(e - s) / sr:.1f} s (from {s / sr:.1f} s)')


def write_manifest():
    known = {l['id'] for l in data['lines']} | {f'noise-{n}' for n in data['noises']}
    files = {}
    for p in sorted(OUT.glob('*.mp3')):
        if p.stem in known and not p.name.endswith('.tmp.mp3'):
            files[p.stem] = p.name
    h = hashlib.sha1()
    for k in sorted(files):
        h.update(k.encode())
        h.update(str((OUT / files[k]).stat().st_size).encode())
    manifest = {'v': h.hexdigest()[:10], 'files': files}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=1) + '\n', encoding='utf-8', newline='\n')
    size = sum((OUT / f).stat().st_size for f in files.values())
    print(f'manifest.json: {len(files)} clips of {len(known)}, {size / 1e6:.1f} MB')
    # How long each clip really is, for the director (it times his lines with these; commit it with the clips).
    import clip_times
    clip_times.write()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--only', help="only these line ids, comma-separated; one ending in '-' matches every id starting with it")
    ap.add_argument('--force', action='store_true', help='voice again even if the clip exists')
    ap.add_argument('--any-voice', action='store_true', help='voice the lines here (normally left for render_vox.py on the Windows PC)')
    ap.add_argument('--manifest', action='store_true', help='only rewrite manifest.json')
    ap.add_argument('--no-noises', action='store_true', help='skip cutting the noises')
    ap.add_argument('--clean-tails', action='store_true', help='cut breaths and little noises after the last word of clips already made')
    ap.add_argument('--relevel', action='store_true', help='even out the loudness of clips already made, then the manifest')
    ap.add_argument('--noise-candidates', action='store_true', help='number every sound in the noises recording and make a page to label them')
    ap.add_argument('--noise-map', help='labels from that page (JSON): saved to noise-map.json, then the noises are cut by it')
    ap.add_argument('--noises', action='store_true', help='only cut the noises (and the booth sounds), then the manifest')
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    if args.manifest:
        write_manifest()
        return
    if args.noise_candidates or args.noise_map:
        import numpy as np, soundfile as sf
        if args.noise_candidates:
            write_candidates(sf, np)
            return
        labels = json.loads(args.noise_map)
        NOISE_MAP.write_text(json.dumps(labels, indent=1) + '\n', encoding='utf-8', newline='\n')
        cut_noises(sf, np, True)
        write_manifest()
        return
    if args.relevel or args.clean_tails:
        import numpy as np, soundfile as sf
        if args.clean_tails:
            clean_tails_all(sf, np)
        if args.relevel:
            relevel_all(sf, np)
        write_manifest()
        return

    import numpy as np, soundfile as sf, torch
    torch.set_num_threads(1)
    from pocket_tts import TTSModel

    # Re-voicing some lines (--force --only) leaves the noises alone; --noises (or --force for everything) re-cuts them.
    if not args.no_noises:
        cut_noises(sf, np, args.noises or (args.force and not args.only))
    if args.noises:
        write_manifest()
        return

    only = args.only or ''
    if only.startswith('@'):  # a file of ids, e.g. --only @scripts/reg-voice/revoice-2026-11-25.txt
        only = (REPO / only[1:]).read_text(encoding='utf-8')
    prefixes = [p.strip() for p in only.replace('\n', ',').split(',') if p.strip()]
    match = lambda i: any(i == p or (p.endswith('-') and i.startswith(p)) for p in prefixes)
    todo = [l for l in data['lines'] if (not prefixes or match(l['id']))
            and (args.force or not (OUT / f"{l['id']}.mp3").exists())]
    theirs = [l['id'] for l in todo if l['voice'] in VOX_VOICES]
    if theirs and not args.any_voice:
        print(f'Leaving {len(theirs)} lines for the Windows PC (render_vox.py; --any-voice to voice them here): ' + ', '.join(theirs[:8])
              + (' ...' if len(theirs) > 8 else ''))
        todo = [l for l in todo if l['voice'] not in VOX_VOICES]
    if not todo:
        print('Nothing to voice.')
        write_manifest()
        return
    print(f'Voicing {len(todo)} lines with {MODEL} (temp {TEMP}, quantized, 1 thread)')
    tl = time.time()
    model = TTSModel.load_model(language=MODEL, temp=TEMP, quantize=True, eos_threshold=EOS)
    sr = model.sample_rate
    print(f'  model loaded in {time.time() - tl:.0f} s')
    states = {}
    # Speed counts only the voicing itself (not loading, downloads or setting up each voice).
    gen_s, spoken_s, raw_s, takes_total = 0.0, 0.0, 0.0, 0
    for n, l in enumerate(todo, 1):
        voice = l['voice'] if l['voice'] in CLIPS else 'calm'
        if voice not in states:
            tv = time.time()
            states[voice] = model.get_state_for_audio_prompt(str(fetch(CLIPS[voice])))
            print(f'  {voice} voice ready in {time.time() - tv:.0f} s')
        expect = len(l['say']) / CHARS_PER_S
        best, best_err = None, None
        ok = lambda d: 0.6 * expect <= d <= 1.8 * expect + 0.6
        tries = 0
        t1 = time.time()
        for take in range(TAKES):
            tries += 1
            raw = model.generate_audio(states[voice], l['say']).squeeze().cpu().numpy()
            raw_s += raw.size / sr
            audio = trim_and_level(raw, sr, np)
            dur = audio.size / sr
            err = abs(dur - expect) / max(expect, .5)
            if best is None or err < best_err:
                best, best_err = audio, err
            # A believable length: not cut short, not rambling on.
            if ok(dur):
                break
        took = time.time() - t1
        gen_s += took
        takes_total += tries
        write_mp3(OUT / f"{l['id']}.mp3", best, sr, sf)
        spoken_s += best.size / sr
        flag = '' if ok(best.size / sr) else '  (check this one: odd length)'
        print(f"[{n}/{len(todo)}] {l['id']}: {best.size / sr:.1f} s, voiced in {took:.1f} s"
              f"{f' ({tries} takes)' if tries > 1 else ''}{flag}")
        if n % 20 == 0:
            write_manifest()
    print(f'Done: {spoken_s:.0f} s of speech kept, {raw_s:.0f} s generated in {takes_total} takes, '
          f'{gen_s:.0f} s of voicing ({raw_s / max(gen_s, 1):.1f}x real time)')
    left = [l for l in data['lines'] if not (OUT / f"{l['id']}.mp3").exists()]
    if left:
        guess = sum(len(l['say']) / CHARS_PER_S for l in left) * max(gen_s, 1) / max(spoken_s, 1) / 3600
        print(f'{len(left)} lines still to voice: about {guess:.1f} hours at this speed.')
    write_manifest()


data = lines_json()
if __name__ == '__main__':
    main()
