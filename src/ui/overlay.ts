// A full-screen card over the game, in the same style as the online and pause menus.
const BASE = (
  id: string,
  width: number,
) => `#${id}{position:fixed;inset:0;z-index:48;display:grid;place-items:center;background:#020d16d9;padding:12px;color:#d8ecf7}
#${id}[hidden]{display:none}
#${id} .card{width:min(96vw,${width}px);max-height:94vh;overflow:auto;background:#0b2a3ef7;border:2px solid #63d8ff;border-radius:20px;padding:18px 20px;box-shadow:0 10px 40px #000a}
#${id} h2{margin:0 0 6px;color:#ffdc62;letter-spacing:.08em;text-align:center;font-size:22px}
#${id} .sub{margin:4px 0 12px;text-align:center;font-size:13px;color:#9fc6da;line-height:1.45}
#${id} .row{display:flex;align-items:center;gap:10px;padding:9px 12px;margin:0 0 8px;border:1px solid #63d8ff55;border-radius:14px;background:#0f3650}
#${id} .row .grow{flex:1 1 auto;min-width:0}
#${id} .row b{display:block;color:#fff;font-size:15px;overflow-wrap:anywhere}
#${id} .row small{display:block;color:#9fc6da;font-size:12px;margin-top:2px;overflow-wrap:anywhere}
#${id} .row img{width:32px;height:32px;border-radius:8px}
#${id} button{margin:0;min-height:38px;width:auto}
#${id} .ghost{background:none;border:1px solid #63d8ff80;color:#bfe9ff}
#${id} .msg{min-height:1.3em;margin:6px 0;text-align:center;font-size:13px;color:#ffb3a1}
#${id} .msg.ok{color:#9dffb0}
#${id} .actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
#${id} .actions button{flex:1 1 auto;min-height:42px}`;

export function createOverlay(id: string, width: number, css = '') {
  const root = document.createElement('div');
  root.id = id;
  root.hidden = true;
  root.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-labelledby="${id}-title"></div>`;
  document.body.appendChild(root);
  const style = document.createElement('style');
  style.textContent = BASE(id, width) + css;
  document.head.appendChild(style);
  const card = root.querySelector('.card') as HTMLElement;
  return {
    root,
    card,
    show(html: string) {
      card.innerHTML = html;
    },
    on(sel: string, fn: (el: HTMLElement) => void) {
      card.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.onclick = () => fn(el)));
    },
    get open() {
      return !root.hidden;
    },
    setOpen(v: boolean) {
      root.hidden = !v;
      if (v) card.scrollTop = 0;
    },
  };
}
