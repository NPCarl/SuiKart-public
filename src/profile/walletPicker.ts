// Pick a Sui wallet to sign in with (wallet standard: Slush, Suiet, Phantom, Nightly...).
import { watchSuiWallets, type WalletChoice } from '../net/wallet.ts';
import { createOverlay } from '../ui/overlay.ts';
import { esc } from '../ui/html.ts';
import { kb, ktitle } from '../ui/kartButtons.ts';
import { leftOutNote } from '../progression/eligible.ts';

/** 0x12345678…90abcdef: long enough to tell several accounts apart. */
export const longShort = (a: string) => (a.length > 20 ? a.slice(0, 10) + '…' + a.slice(-8) : a);

export function createWalletPicker(extra: () => Promise<WalletChoice | null>) {
  let accountDone: ((a: string | null) => void) | null = null;
  const o = createOverlay('wallet-picker', 480);
  let resolve: ((w: WalletChoice | null) => void) | null = null;
  let stop: (() => void) | null = null;
  const done = (w: WalletChoice | null) => {
    stop?.();
    stop = null;
    o.setOpen(false);
    const r = resolve;
    resolve = null;
    r?.(w);
  };
  window.addEventListener(
    'keydown',
    (e) => {
      if (o.open && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (accountDone) accountDone(null);
        else done(null);
      }
    },
    true,
  );
  return {
    /** Resolves with the chosen wallet, or null if the player backed out. */
    async pick(note = ''): Promise<WalletChoice | null> {
      if (resolve) done(null);
      const ex = await extra();
      o.setOpen(true);
      return new Promise((res) => {
        resolve = res;
        stop = watchSuiWallets((list) => {
          const all = [...list, ...(ex ? [ex] : [])];
          o.show(`${ktitle('Connect wallet', 'wallet-picker-title')}
      <p class="sub">Your profile, controls and record are saved to your wallet.<br>Connecting moves no coins and costs nothing.</p>
      ${
        all.length
          ? all
              .map(
                (w, i) =>
                  `<div class="row">${w.icon ? `<img src="${esc(w.icon)}" alt="">` : ''}<div class="grow"><b>${esc(w.name)}</b></div>${kb('Connect', { look: 'gold', size: 'sm', attrs: `data-w="${i}"` })}</div>`,
              )
              .join('')
          : `<p class="sub">No Sui wallet found in this browser.<br>Install <b>Slush</b> or <b>Suiet</b>, then reload.<br>On a phone, open this page inside your wallet app's browser.</p>`
      }
      <p class="msg" role="status">${esc(note)}</p>
      <div class="actions" style="justify-content:center">${kb('Back', { id: 'wp-back', look: 'quiet', icon: 'back' })}</div>`);
          o.on('[data-w]', (el) => done(all[Number(el.dataset.w)]));
          o.on('#wp-back', () => done(null));
        });
      });
    },
    chooseAccount(walletName: string, addresses: string[], hidden: string[] = []): Promise<string | null> {
      if (resolve) done(null);
      o.setOpen(true);
      return new Promise((res) => {
        const finish = (a: string | null) => {
          accountDone = null;
          o.setOpen(false);
          res(a);
        };
        accountDone = finish;
        const n = addresses.length;
        o.show(`${ktitle('Choose account', 'wallet-picker-title')}
     <p class="sub">${n} account${n > 1 ? 's' : ''} in <b>${esc(walletName)}</b> can play. Pick the one to sign in with:<br>your profile, controls and record belong to that address.</p>
     ${addresses.map((a, i) => `<div class="row"><div class="grow"><b class="addr" title="${esc(a)}">${esc(longShort(a))}</b></div>${kb('Use', { look: 'gold', size: 'sm', attrs: `data-a="${i}"` })}</div>`).join('')}
     <p class="sub">${esc(leftOutNote(hidden, walletName, 'connect again'))}</p>
     <div class="actions" style="justify-content:center">${kb('Back', { id: 'wp-back', look: 'quiet', icon: 'back' })}</div>`);
        o.on('[data-a]', (el) => finish(addresses[Number(el.dataset.a)]));
        o.on('#wp-back', () => finish(null));
      });
    },
    close() {
      done(null);
      accountDone?.(null);
    },
  };
}
