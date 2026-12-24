import {
  TROPHY_CIRCUITS,
  TROPHY_TIERS,
  suiscanObjectUrl,
  type OwnedTrophy,
  type TrophyPosition,
  type TrophyTier,
} from '../../shared/net/trophies.ts';
import { esc } from '../ui/html.ts';
import type { TrophyMode } from './schema.ts';

export type TrophyCabinetLoadState =
  | { status: 'loading' }
  | { status: 'ready'; items: OwnedTrophy[] }
  | { status: 'offline'; message: string }
  | { status: 'unavailable'; message: string };

const CIRCUIT_ACCENT: Record<string, { tag: string; tint: string }> = {
  'sno-fi-summit': { tag: 'Alpine Peak', tint: '#7ce8ff' },
  'coral-city-circuit': { tag: 'Reef Metro', tint: '#ff8ea8' },
  'area-fifty-fun': { tag: 'Desert Base', tint: '#6ef5a8' },
  'downpour-drift': { tag: 'Storm Quay', tint: '#95b8ff' },
};

export const TROPHY_CABINET_CSS = `
#pp-body .tc-pref{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 14px;margin:0 0 14px;border-radius:16px;
  background:linear-gradient(180deg,#ffffff10,#ffffff00 55%),#0b2c44e6;border:1px solid #63d8ff44;box-shadow:inset 0 1px 0 #ffffff1c}
#pp-body .tc-pref-copy{flex:1 1 210px;min-width:0}
#pp-body .tc-pref-copy b{display:block;font:italic 900 13px/1.2 "SuiKart Display",system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#ffdc62}
#pp-body .tc-pref-copy small{display:block;margin-top:3px;font-size:12px;color:#9fc6da;line-height:1.35}
#pp-body .tc-seg{display:inline-flex;padding:3px;border-radius:999px;background:#041426;border:1px solid #4c9ec480;gap:3px}
#pp-body .tc-seg button{border:0;border-radius:999px;padding:6px 12px;cursor:pointer;font:700 12px/1.1 system-ui,sans-serif;color:#9fc6da;background:transparent;transition:background .15s,color .15s,box-shadow .15s}
#pp-body .tc-seg button:hover{color:#fff}
#pp-body .tc-seg button.on{background:linear-gradient(180deg,#ffe574,#f59a00);color:#081a57;box-shadow:0 2px 8px #ffc93f55}

#pp-body .tc-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:2px 0 12px}
#pp-body .tc-count{display:flex;align-items:baseline;gap:8px}
#pp-body .tc-count strong{font:italic 900 26px/1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.02em;
  background:linear-gradient(180deg,#fff7c8,#ffd23f 55%,#f59a00);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 2px 0 #5a3000)}
#pp-body .tc-count span{font-size:12px;color:#9fc6da}
#pp-body .tc-bar{height:8px;border-radius:999px;background:#041426;border:1px solid #3f93b888;overflow:hidden;margin:0 0 14px;box-shadow:inset 0 2px 4px #000a}
#pp-body .tc-bar i{display:block;height:100%;background:linear-gradient(90deg,#ffd23f,#2fe0ef);box-shadow:0 0 10px #46e0ff88;transition:width .25s ease}

#pp-body .tc-banner{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 13px;margin:0 0 12px;border-radius:14px;font-size:12.5px;line-height:1.4}
#pp-body .tc-banner.info{background:#0b3048;border:1px solid #63d8ff55;color:#bfe9ff}
#pp-body .tc-banner.warn{background:#2c2214;border:1px solid #ffbe5c66;color:#ffdca3}

#pp-body .tc-circuits{display:grid;grid-template-columns:1fr 1fr;gap:12px}
#pp-body .tc-circuit{padding:12px 12px 13px;border-radius:18px;
  background:radial-gradient(110% 80% at 50% 0%,color-mix(in srgb,var(--tc-tint,#63d8ff) 14%,transparent),transparent 65%),linear-gradient(180deg,#103b58e6,#071f33f2);
  border:1px solid #63d8ff40;box-shadow:inset 0 1px 0 #ffffff1c,0 4px 14px #0006}
#pp-body .tc-circuit-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px;margin:0 0 9px}
#pp-body .tc-circuit-head b{font:italic 900 13.5px/1.15 "SuiKart Display",system-ui,sans-serif;letter-spacing:.04em;color:#fff}
#pp-body .tc-circuit-head small{font-size:11px;color:#8cb8ce;white-space:nowrap}

#pp-body .tc-slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
#pp-body .tc-slot{display:flex;flex-direction:column;align-items:center;text-align:center;padding:10px 6px 8px;border-radius:14px;text-decoration:none;position:relative;transition:transform .15s,border-color .15s,box-shadow .15s}
#pp-body .tc-slot.locked{background:#051726c8;border:1px dashed #4a7e9955;color:#6c93a8}
#pp-body .tc-slot.earned{border:1.5px solid #ffd23f99;color:#fff;cursor:pointer}
#pp-body .tc-slot.earned.gold{background:radial-gradient(90% 80% at 50% 20%,#ffd23f38,transparent 70%),linear-gradient(180deg,#253e52,#0b2336);border-color:#ffd23fcc;box-shadow:0 0 16px #ffd23f30,inset 0 1px 0 #fff4b844}
#pp-body .tc-slot.earned.silver{background:radial-gradient(90% 80% at 50% 20%,#d8ecff33,transparent 70%),linear-gradient(180deg,#1d3b52,#0a2235);border-color:#c6e2ffcc;box-shadow:0 0 14px #a6d4ff2b,inset 0 1px 0 #ffffff44}
#pp-body .tc-slot.earned.bronze{background:radial-gradient(90% 80% at 50% 20%,#f09c6533,transparent 70%),linear-gradient(180deg,#263748,#0b2030);border-color:#eba06ecc;box-shadow:0 0 14px #e58e542b,inset 0 1px 0 #ffd2b338}
#pp-body .tc-slot.earned:hover,#pp-body .tc-slot.earned:focus-visible{transform:translateY(-2px);filter:brightness(1.08);outline:none}
#pp-body .tc-svg{width:46px;height:46px;display:block;margin:0 auto 5px}
#pp-body .tc-slot.locked .tc-svg{opacity:.3;filter:grayscale(1) contrast(.85)}
#pp-body .tc-tier{font:italic 900 11px/1.1 "SuiKart Display",system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase}
#pp-body .tc-slot.earned.gold .tc-tier{color:#ffdc62}
#pp-body .tc-slot.earned.silver .tc-tier{color:#dceeff}
#pp-body .tc-slot.earned.bronze .tc-tier{color:#f4ae7c}
#pp-body .tc-meta{margin-top:3px;font-size:10px;line-height:1.2;color:#9fc6da}
#pp-body .tc-slot.earned .tc-meta{color:#bfe9ff;text-decoration:underline;text-underline-offset:2px}
#pp-body .tc-foot{margin:12px 0 0;font-size:11.5px;color:#8cb8ce;line-height:1.4;text-align:center}
@media (max-width:600px){#pp-body .tc-circuits{grid-template-columns:1fr}}
`;

function trophySvg(tier: TrophyTier, position: TrophyPosition, earned: boolean, idSuffix: string): string {
  const palette =
    tier === 'gold'
      ? { hi: '#fff6b8', mid: '#ffc928', lo: '#c47200', rim: '#ffea80', badge: '#5a3000' }
      : tier === 'silver'
        ? { hi: '#ffffff', mid: '#c8ddef', lo: '#6d88a3', rim: '#eef7ff', badge: '#1a344d' }
        : { hi: '#ffd4b2', mid: '#dd874f', lo: '#8c4218', rim: '#f7b98e', badge: '#3d1906' };
  const gid = `tc-${tier}-${idSuffix}`;
  const stroke = earned ? palette.rim : '#4c6f85';
  const fill = earned ? `url(#${gid})` : '#122c40';
  const crest =
    position === 1
      ? `<polygon points="32,7 34.4,12 40,12.7 35.8,16.5 36.9,22 32,19.2 27.1,22 28.2,16.5 24,12.7 29.6,12" fill="${earned ? '#fff7c8' : '#3a596e'}" opacity="${earned ? '0.95' : '0.45'}"/>`
      : position === 2
        ? `<path d="M26 17 L32 10 L38 17 L32 21 Z" fill="${earned ? '#eef7ff' : '#3a596e'}" opacity="${earned ? '0.9' : '0.45'}"/>`
        : `<circle cx="32" cy="15.5" r="4.5" fill="${earned ? '#ffd7ba' : '#3a596e'}" opacity="${earned ? '0.88' : '0.45'}"/>`;
  return `<svg class="tc-svg" viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${palette.hi}"/>
        <stop offset="52%" stop-color="${palette.mid}"/>
        <stop offset="100%" stop-color="${palette.lo}"/>
      </linearGradient>
    </defs>
    <path d="M18 16 H10 C10 27 14 33 21 34" fill="none" stroke="${stroke}" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M46 16 H54 C54 27 50 33 43 34" fill="none" stroke="${stroke}" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M18 12 H46 V24 C46 34 39.5 41 32 41 C24.5 41 18 34 18 24 Z" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
    ${crest}
    <rect x="28.5" y="40" width="7" height="9" rx="1.5" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
    <path d="M21 53 C21 49.5 24 48 32 48 C40 48 43 49.5 43 53 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
    <rect x="17" y="53" width="30" height="5.5" rx="2.5" fill="${earned ? palette.lo : '#0c2030'}" stroke="${stroke}" stroke-width="1.5"/>
    <text x="32" y="34.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="900" font-size="11" fill="${earned ? palette.badge : '#4c6f85'}">${position}</text>
  </svg>`;
}

export function renderTrophyCabinetHtml(opts: { mode: TrophyMode; state: TrophyCabinetLoadState }): string {
  const { mode, state } = opts;
  const items = state.status === 'ready' ? state.items : [];
  const bySlot = new Map<string, OwnedTrophy>(items.map((t) => [t.slotKey, t]));
  const collectedCount = bySlot.size;
  const pct = Math.round((collectedCount / 12) * 100);

  const prefHtml = `<div class="tc-pref" role="group" aria-label="On-chain trophies preference">
    <div class="tc-pref-copy">
      <b>On-chain trophies</b>
      <small>${
        mode === 'off'
          ? 'Prompts and minting are off. Normal racing and achievements continue as usual.'
          : 'Show new podium trophies when sponsorship is available. The sponsor pays gas.'
      }</small>
    </div>
    <div class="tc-seg">
      <button type="button" data-trophy-mode="new" class="${mode === 'new' ? 'on' : ''}" aria-pressed="${mode === 'new'}">New trophies only</button>
      <button type="button" data-trophy-mode="off" class="${mode === 'off' ? 'on' : ''}" aria-pressed="${mode === 'off'}">Off</button>
    </div>
  </div>`;

  const bannerHtml =
    state.status === 'loading'
      ? `<div class="tc-banner info"><span>Verifying your trophies on Sui mainnet…</span></div>`
      : state.status === 'offline'
        ? `<div class="tc-banner warn"><span>${esc(state.message)}</span><button type="button" id="pp-trophies-refresh" class="kb sm">Retry</button></div>`
        : state.status === 'unavailable'
          ? `<div class="tc-banner warn"><span>${esc(state.message)}</span><button type="button" id="pp-trophies-refresh" class="kb sm">Retry</button></div>`
          : '';

  const progressText = state.status === 'ready' ? `${collectedCount}/12` : state.status === 'loading' ? '…/12' : '—/12';

  const statusNote =
    state.status === 'ready'
      ? collectedCount === 12
        ? 'Complete mainnet collection'
        : 'Verified on Sui mainnet'
      : state.status === 'loading'
        ? 'Checking Sui mainnet'
        : 'Mainnet verification unavailable';

  const headHtml = `<div class="tc-head">
    <div class="tc-count"><strong>${progressText}</strong><span>${esc(statusNote)}</span></div>
    ${state.status === 'ready' ? `<button type="button" id="pp-trophies-refresh" class="kb sm">Refresh</button>` : ''}
  </div>
  <div class="tc-bar" aria-hidden="true"><i style="width:${state.status === 'ready' ? pct : 0}%"></i></div>`;

  const circuitsHtml = `<div class="tc-circuits">${TROPHY_CIRCUITS.map((circuit, cIdx) => {
    const accent = CIRCUIT_ACCENT[circuit.id] ?? { tag: 'Circuit', tint: '#63d8ff' };
    const earnedOnCircuit = TROPHY_TIERS.filter((t) => bySlot.has(`${circuit.id}:${t.position}`)).length;
    const slotsHtml = TROPHY_TIERS.map((tier) => {
      const slotKey = `${circuit.id}:${tier.position}`;
      const owned = bySlot.get(slotKey);
      const svg = trophySvg(tier.tier, tier.position, !!owned, `${cIdx}-${tier.position}`);
      if (owned) {
        const href = suiscanObjectUrl(owned.objectId);
        return `<a class="tc-slot earned ${tier.tier}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="View ${esc(circuit.name)} ${esc(tier.label)} on Suiscan">
          ${svg}
          <span class="tc-tier">${esc(tier.label)}</span>
          <span class="tc-meta">Suiscan ↗</span>
        </a>`;
      }
      return `<div class="tc-slot locked ${tier.tier}" aria-label="${esc(circuit.name)} ${esc(tier.label)} uncollected">
        ${svg}
        <span class="tc-tier">${esc(tier.label)}</span>
        <span class="tc-meta">Uncollected</span>
      </div>`;
    }).join('');
    return `<section class="tc-circuit" style="--tc-tint:${accent.tint}">
      <div class="tc-circuit-head">
        <b>${esc(circuit.name)}</b>
        <small>${state.status === 'ready' ? `${earnedOnCircuit}/3` : accent.tag}</small>
      </div>
      <div class="tc-slots">${slotsHtml}</div>
    </section>`;
  }).join('')}</div>`;

  const footHtml = `<p class="tc-foot">Up to 12 permanent trophies per wallet — Gold, Silver, and Bronze on each circuit. Repeat podiums still count toward your career record.</p>`;

  return `${prefHtml}${headHtml}${bannerHtml}${circuitsHtml}${footHtml}`;
}
