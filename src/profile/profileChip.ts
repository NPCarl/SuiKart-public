// The nameplate in the corner of the menus: opens the profile, or offers sign-in to a guest.
import { BANNER_CSS, nameplateHtml } from './profilePage.ts';
import { avatarSrc } from './avatars.ts';
import type { Session } from './session.ts';

const CSS = `#profile-chip{position:fixed;top:10px;left:10px;z-index:30;margin:0;padding:0;min-height:0;width:auto;max-width:min(62vw,280px);background:none;border:0;box-shadow:none;cursor:pointer;display:none}
body.in-menu #profile-chip{display:block}
#profile-chip .guest{display:inline-flex;white-space:nowrap;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;background:#0b2a3ee0;border:1px solid #63d8ff80;color:#bfe9ff;font-size:12px;font-weight:700}
#profile-chip .nameplate{box-shadow:0 4px 14px #0008}
/* A phone sideways: the logo sits in the middle of a short, wide screen. The nameplate stops before it. */
@media (orientation:landscape) and (max-height:560px){#profile-chip{max-width:max(130px,calc(50vw - 178px))}}`;

export function mountProfileChip(session: Session, h: { kartIcon(id: string): string | null; onClick(): void }) {
  if (!document.getElementById('profile-chip-css')) {
    const s = document.createElement('style');
    s.id = 'profile-chip-css';
    s.textContent = (document.querySelector('style[data-banner]') ? '' : BANNER_CSS) + CSS;
    document.head.appendChild(s);
  }
  const b = document.createElement('button');
  b.id = 'profile-chip';
  b.type = 'button';
  document.body.appendChild(b);
  const render = () => {
    const p = session.profile;
    if (p) {
      b.innerHTML = nameplateHtml(p, avatarSrc(p.identity.avatar, p.address, p.identity.name, h.kartIcon));
      b.setAttribute('aria-label', 'Your profile: ' + p.identity.name);
    } else {
      b.innerHTML = '<span class="guest">👤 Guest · sign in to save</span>';
      b.setAttribute('aria-label', 'Sign in with a wallet');
    }
  };
  b.onclick = h.onClick;
  session.onChange(render);
  render();
  return { render };
}
