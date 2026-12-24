#!/usr/bin/env python3
"""Make a page for listening to Reg's voiced lines and picking the ones to voice again.
Writes reg-review.html in the repo folder (not committed) and opens it. Every line is listed by moment with its text,
its length and a play button. Space plays the next one, Enter plays again, X marks it bad. The box at the bottom
gives the exact command to voice the bad ones again. Marks are kept in the browser between visits.
  ~/suikart-voice/pt/bin/python scripts/reg-voice/review.py
  ~/suikart-voice/pt/bin/python scripts/reg-voice/review.py --only city-,hero-   # just some (as check.py --only)
  ~/suikart-voice/pt/bin/python scripts/reg-voice/review.py --changed            # only clips voiced again since the last commit
  ~/suikart-voice/pt/bin/python scripts/reg-voice/review.py --latest             # only the batch voiced last
  ~/suikart-voice/pt/bin/python scripts/reg-voice/review.py --changed --skip-voice hype   # ... without his excited lines
"""
import argparse, html, json, os, subprocess, sys, webbrowser
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / 'public' / 'reg'
PAGE = REPO / 'reg-review.html'
CHARS_PER_S = 15.0
VOX_VOICES = {'calm', 'hype', 'hungover'}  # voiced with the bigger engine on the Windows PC (render_vox.py); as in render.py
LATEST_GAP = 300  # seconds between two clips that ends a batch (--latest)


def python_cmd():
    """How to start this Python from the repo folder on this machine (the laptop, or the Windows PC in PowerShell)."""
    if os.name == 'nt':
        return '& "$HOME\\reg-pt\\Scripts\\python.exe"'
    home = str(Path.home())
    return '~' + sys.executable[len(home):] if sys.executable.startswith(home) else sys.executable


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--only', help="line ids, comma-separated; one ending in '-' matches every id starting with it")
    ap.add_argument('--skip', help="leave these out (same form as --only), e.g. lines you have already listened to")
    ap.add_argument('--changed', action='store_true',
                    help='only clips that differ from the last commit (the ones just voiced again), with no marks carried over')
    ap.add_argument('--skip-voice', help='leave out lines in these voices, comma-separated: calm, hype (his excited voice), hungover')
    ap.add_argument('--latest', action='store_true',
                    help='only the batch voiced last (the newest clips, back to the first break of more than 5 minutes), with no marks carried over')
    args = ap.parse_args()
    changed = None
    if args.latest:
        clips = sorted(((p.stat().st_mtime, p.stem) for p in OUT.glob('*.mp3')), reverse=True)
        if not clips:
            sys.exit('No clips yet.')
        changed, last = set(), clips[0][0]
        for t, name in clips:
            if last - t > LATEST_GAP:
                break
            changed.add(name)
            last = t
    if args.changed:
        g = subprocess.run(['git', 'status', '--porcelain', '--', 'public/reg'], capture_output=True, text=True, encoding='utf-8', cwd=REPO)
        changed = {Path(l[3:].strip().strip('"')).stem for l in g.stdout.splitlines() if l[3:].strip().strip('"').endswith('.mp3')}
        if not changed:
            sys.exit('No clips have changed since the last commit.')
    only = args.only or ''
    if only.startswith('@'):
        only = (REPO / only[1:]).read_text(encoding='utf-8')
    prefixes = [p.strip() for p in only.replace('\n', ',').split(',') if p.strip()]
    skips = [p.strip() for p in (args.skip or '').split(',') if p.strip()]
    hit = lambda i, ps: any(i == p or (p.endswith('-') and i.startswith(p)) for p in ps)
    match = lambda i: (not prefixes or hit(i, prefixes)) and not hit(i, skips) and (changed is None or i in changed)
    # Node 22 needs the flag to read TypeScript; newer Nodes read it anyway and may not know the flag.
    for flags in (['--experimental-strip-types'], []):
        r = subprocess.run(['node', *flags, str(REPO / 'scripts' / 'reg-lines.mjs')],
                           capture_output=True, text=True, encoding='utf-8', cwd=REPO)
        if r.returncode == 0 and r.stdout.strip():
            break
    if r.returncode != 0 or not r.stdout.strip():
        sys.exit('Could not read the lines (is Node 22+ installed?):\n' + r.stderr)
    data = json.loads(r.stdout)
    try:
        import soundfile as sf
    except ImportError:
        sf = None
    rows = []
    skip_voices = {v.strip() for v in (args.skip_voice or '').split(',') if v.strip()}
    for l in data['lines']:
        if not match(l['id']) or l['voice'] in skip_voices:
            continue
        p = OUT / f"{l['id']}.mp3"
        dur = None
        if p.exists() and sf:
            try:
                dur = round(sf.info(str(p)).duration, 1)
            except Exception:
                dur = None
        expect = len(l['say']) / CHARS_PER_S
        odd = dur is not None and not (0.6 * expect <= dur <= 1.8 * expect + 0.6)
        rows.append({'id': l['id'], 'say': l['say'], 'voice': l['voice'], 'have': p.exists(), 'dur': dur, 'odd': odd,
                     'v': int(p.stat().st_mtime) if p.exists() else 0})
    for n in data['noises']:
        if not match(f'noise-{n}'):
            continue
        p = OUT / f'noise-{n}.mp3'
        rows.append({'id': f'noise-{n}', 'say': f'({n})', 'voice': 'noise', 'have': p.exists(), 'dur': None, 'odd': False,
                     'v': int(p.stat().st_mtime) if p.exists() else 0})
    have = sum(r['have'] for r in rows)
    # A batch of re-voiced clips starts with no marks (its own store, named after the newest clip in it).
    key = 'suikart.reg.review.bad' + (f".{max(r['v'] for r in rows)}" if changed is not None else '')
    count = f'{len(rows)} clips voiced again, none marked yet' if changed is not None else f'{have} of {len(rows)} voiced'
    PAGE.write_text(TEMPLATE.replace('__ROWS__', json.dumps(rows)).replace('__KEY__', key).replace('__PY__', json.dumps(python_cmd())).replace('__VOX__', json.dumps(sorted(VOX_VOICES))).replace('__WIN__', json.dumps(os.name == 'nt')).replace('__COUNT__', html.escape(count)), encoding='utf-8')
    print(f'{PAGE} ({have} of {len(rows)} clips voiced)')
    webbrowser.open(PAGE.as_uri())


TEMPLATE = r'''<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reg Ledger: review</title>
<style>
body{font:15px/1.4 system-ui,sans-serif;margin:0;background:#0d1b26;color:#f4ead6}
header{position:sticky;top:0;background:#0d1b26f2;padding:10px 16px;border-bottom:1px solid #f2b84b55;display:flex;gap:14px;align-items:center;flex-wrap:wrap;z-index:2}
h1{font-size:17px;margin:0;color:#f2b84b}small{color:#9fb3c2}
button,select,input{font:inherit;border-radius:8px;border:1px solid #f2b84b88;background:#13293a;color:#f4ead6;padding:4px 10px;cursor:pointer}
section{padding:6px 16px 0}h2{font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:#7fe7ff;margin:16px 0 6px}
.row{display:grid;grid-template-columns:34px 140px 1fr 70px 70px 64px;gap:10px;align-items:center;padding:5px 8px;border-radius:8px}
.row:nth-child(odd){background:#ffffff08}.row.cur{outline:2px solid #f2b84b}.row.bad{background:#7a1f2a66}.row.bad .mark{background:#c0392b;border-color:#c0392b}.row.missing{opacity:.45}
.id{font:12px ui-monospace,monospace;color:#9fb3c2}.odd{color:#ffb35c;font-weight:700}.voice{font-size:12px;color:#9fb3c2}
#out{position:sticky;bottom:0;background:#13293a;padding:10px 16px;border-top:1px solid #f2b84b55}
#cmd{width:100%;box-sizing:border-box;font:12px ui-monospace,monospace;background:#0d1b26;color:#f4ead6;border:1px solid #f2b84b55;border-radius:8px;padding:8px;height:84px}
</style></head><body>
<header><h1>Reg Ledger: review</h1><small>__COUNT__</small>
<label><input type="checkbox" id="onlyOdd"> odd lengths only</label>
<label><input type="checkbox" id="onlyBad"> marked only</label>
<small>Space: next &nbsp; Enter: again &nbsp; X or the Bad button: mark bad (again to unmark) &nbsp; Up/Down: move</small></header>
<main id="list"></main>
<div id="out"><small>Voice the marked lines again (paste in the terminal, in the SuiKart folder):</small>
<textarea id="cmd" readonly></textarea> <button id="copy">Copy</button> <button id="clear">Clear marks</button></div>
<script>
const rows=__ROWS__,KEY='__KEY__',PY=__PY__,VOX=__VOX__,WIN=__WIN__,VOXPY='& "$HOME\\reg-vox\\Scripts\\python.exe"';
const voiceOf=Object.fromEntries(rows.map(r=>[r.id,r.voice]));
let bad=new Set(JSON.parse(localStorage.getItem(KEY)||'[]')),cur=-1,shown=[];
const audio=new Audio();
const cat=id=>id.startsWith('noise-')?'noises':id.replace(/-[0-9a-z]+$/,'').replace(/-\d+$/,'');
function save(){localStorage.setItem(KEY,JSON.stringify([...bad]));cmd()}
function cmd(){const ids=[...bad].filter(i=>!i.startsWith('noise-'));const n=[...bad].some(i=>i.startsWith('noise-'));
 const vox=ids.filter(i=>VOX.includes(voiceOf[i])),rest=ids.filter(i=>!VOX.includes(voiceOf[i]));
 document.getElementById('cmd').value=[rest.length?PY+' scripts/reg-voice/render.py --force --only "'+rest.join(',')+'"':'',
  vox.length?(WIN?'':'# on the Windows PC:\n')+VOXPY+' scripts/reg-voice/render_vox.py --force --only "'+vox.join(',')+'"':''].filter(Boolean).join('\n')+(n?(ids.length?'\n':'')+PY+' scripts/reg-voice/render.py --noises':'')}
function render(){
 const oo=document.getElementById('onlyOdd').checked,ob=document.getElementById('onlyBad').checked;
 const list=document.getElementById('list');list.innerHTML='';shown=[];
 const groups=new Map();
 for(const r of rows){if(oo&&!r.odd)continue;if(ob&&!bad.has(r.id))continue;const c=cat(r.id);if(!groups.has(c))groups.set(c,[]);groups.get(c).push(r)}
 for(const [c,rs] of groups){const s=document.createElement('section');s.innerHTML='<h2>'+c+' ('+rs.length+')</h2>';
  for(const r of rs){const i=shown.length;shown.push(r);const d=document.createElement('div');
   d.className='row'+(bad.has(r.id)?' bad':'')+(r.have?'':' missing');d.dataset.i=i;
   d.innerHTML='<button>&#9654;</button><span class="id"></span><span class="say"></span><span class="voice"></span><span class="len"></span><button class="mark">Bad</button>';
   d.querySelector('.id').textContent=r.id;d.querySelector('.say').textContent=r.say;d.querySelector('.voice').textContent=r.voice;
   const len=d.querySelector('.len');len.textContent=r.have?(r.dur!=null?r.dur+' s':''):'not voiced';if(r.odd)len.classList.add('odd');
   d.querySelector('button').onclick=()=>play(i);d.querySelector('.mark').onclick=()=>toggle(i);d.ondblclick=()=>toggle(i);s.appendChild(d)}
  list.appendChild(s)}
 cmd()}
function el(i){return document.querySelector('.row[data-i="'+i+'"]')}
function play(i){if(i<0||i>=shown.length)return;el(cur)?.classList.remove('cur');cur=i;const e=el(i);e.classList.add('cur');e.scrollIntoView({block:'center'});
 const r=shown[i];if(!r.have)return;audio.src='public/reg/'+r.id+'.mp3?v='+r.v;audio.play()}
function toggle(i){const r=shown[i];if(!r)return;bad.has(r.id)?bad.delete(r.id):bad.add(r.id);el(i).classList.toggle('bad',bad.has(r.id));save()}
document.addEventListener('keydown',e=>{if(e.target.tagName==='TEXTAREA')return;
 if(e.key===' '){e.preventDefault();play(cur+1)}else if(e.key==='Enter'){e.preventDefault();play(Math.max(cur,0))}
 else if(e.key==='x'||e.key==='X')toggle(cur);else if(e.key==='ArrowDown'){e.preventDefault();play(cur+1)}else if(e.key==='ArrowUp'){e.preventDefault();play(cur-1)}});
document.getElementById('onlyOdd').onchange=render;document.getElementById('onlyBad').onchange=render;
document.getElementById('copy').onclick=()=>{const t=document.getElementById('cmd');t.select();navigator.clipboard?.writeText(t.value)};
document.getElementById('clear').onclick=()=>{if(confirm('Clear all marks?')){bad.clear();save();render()}};
render();
</script></body></html>'''

if __name__ == '__main__':
    main()
