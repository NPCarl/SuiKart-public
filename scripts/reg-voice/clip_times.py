#!/usr/bin/env python3
"""How long each of Reg's clips really is, for the director on the race server.
It times his lines from these, so it knows when he will finish a sentence and never talks over
himself, and it picks a hello that ends before the start.
Writes shared/commentary/clipTimes.ts from public/reg/manifest.json. render.py and render_vox.py run it after each
run (it is part of the manifest step); on its own:
  python scripts/reg-voice/clip_times.py
Needs soundfile (as render.py does).
"""
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / 'public' / 'reg'
TS = REPO / 'shared' / 'commentary' / 'clipTimes.ts'


def write():
    import soundfile as sf
    files = json.loads((OUT / 'manifest.json').read_text(encoding='utf-8'))['files']
    times = {}
    for cid, name in sorted(files.items()):
        try:
            info = sf.info(str(OUT / name))
            times[cid] = round(info.frames / info.samplerate, 2)
        except Exception as e:  # a clip that will not open is simply not timed (the director estimates it)
            print(f'  could not time {name}: {type(e).__name__}')
    body = ',\n'.join(f' {json.dumps(k)}:{v}' for k, v in times.items())
    TS.write_text(
        '// Made by scripts/reg-voice/clip_times.py from public/reg (do not edit): how long each clip is, in seconds.\n'
        '// The director times his lines with these; a line without one is estimated from its words.\n'
        f'export const CLIP_S:Readonly<Record<string,number>>={{\n{body}\n}};\n',
        encoding='utf-8', newline='\n')
    print(f'clipTimes.ts: {len(times)} clips timed')


if __name__ == '__main__':
    write()
