import './loadingScreen.css';
import { kb, type IconName } from './ui/kartButtons.ts';

export type LoadingInfo = {
  /** Small caps line above the title, e.g. "LOADING TRACK" or "GET READY". */
  label: string;
  title: string;
  /** Optional line under the bar (HTML allowed: track intros use <br>). */
  tip?: string;
  /** CSS background for the backdrop (image url(...) and/or gradient). */
  art?: string;
};

/** A button on the stuck card. */
export type StuckAction = { label: string; icon?: IconName; gold?: boolean; run: () => void };

/**
 * How long the bar may sit still, while the page is on screen, before the card gives up waiting (2026-11-30: a new
 * tester's phone sat on LOADING TRACK for minutes, with no error and no way back). The slowest phone loads in the
 * log moved every few seconds; a step that has not moved for this long is not coming back.
 */
export const STALL_MS = 40_000;

/**
 * Full-screen loading card shown between menu steps and the race. Everything that moves (the spinning wheel,
 * the bar's shine, the progress fill) is a transform animation, so it keeps running on the compositor even
 * while the main thread is busy building a track.
 */
export class LoadingScreen {
  private root: HTMLDivElement;
  private labelEl: HTMLElement;
  private titleEl: HTMLElement;
  private stageEl: HTMLElement;
  private tipEl: HTMLElement;
  private fill: HTMLElement;
  private backdrop: HTMLElement;
  private shownAt = 0;
  private hideTimer = 0;
  private value = 0;
  private stuckEl: HTMLElement;
  private watchTimer = 0;
  private netWatch: PerformanceObserver | null = null;
  private stillMs = 0;
  private stuckShown = false;
  /** Called once per card when the bar has not moved for STALL_MS (with the stage line and the bar's fill). */
  onStall: ((stage: string, progress: number) => void) | null = null;
  constructor(parent: HTMLElement, wordmarkUrl: string) {
    const root = document.createElement('div');
    root.id = 'loading-screen';
    root.hidden = true;
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    root.innerHTML = `<div class="ls-backdrop"></div><div class="ls-vignette"></div>
<div class="ls-card">
 <img class="ls-logo" src="${wordmarkUrl}" alt="" draggable="false">
 <div class="ls-label"></div>
 <div class="ls-title"></div>
 <div class="ls-wheel" aria-hidden="true"><span></span></div>
 <div class="ls-bar" aria-hidden="true"><div class="ls-fill"></div><div class="ls-shine"></div></div>
 <div class="ls-stage"></div>
 <p class="ls-tip"></p>
 <div class="ls-stuck" hidden><p class="ls-stuck-text"></p><div class="ls-stuck-actions"></div></div>
</div>`;
    parent.appendChild(root);
    this.root = root;
    const q = (s: string) => root.querySelector<HTMLElement>(s)!;
    this.labelEl = q('.ls-label');
    this.titleEl = q('.ls-title');
    this.stageEl = q('.ls-stage');
    this.tipEl = q('.ls-tip');
    this.fill = q('.ls-fill');
    this.backdrop = q('.ls-backdrop');
    this.stuckEl = q('.ls-stuck');
  }
  get visible() {
    return !this.root.hidden;
  }
  /** Appears instantly (no fade-in) so it is fully up before any blocking work starts. */
  show(info: LoadingInfo) {
    clearTimeout(this.hideTimer);
    this.labelEl.textContent = info.label;
    this.titleEl.textContent = info.title;
    this.tipEl.innerHTML = info.tip ?? '';
    this.tipEl.hidden = !info.tip;
    this.backdrop.style.background = info.art || '';
    this.value = 0;
    this.fill.style.transform = 'scaleX(0)';
    this.stageEl.textContent = '';
    this.root.classList.remove('ls-out');
    this.root.hidden = false;
    this.shownAt = performance.now();
    this.clearStuck();
    this.watch();
  }
  /** Progress only moves forward (0…1). */
  update(progress: number, stage?: string) {
    if (progress > this.value || (stage !== undefined && stage !== this.stageEl.textContent)) this.stillMs = 0;
    this.value = Math.max(this.value, Math.min(1, progress));
    this.fill.style.transform = 'scaleX(' + this.value.toFixed(3) + ')';
    if (stage !== undefined) this.stageEl.textContent = stage;
  }
  /** Resolves once the card has been up for at least `minMs`, so fast loads don't flash it. */
  async held(minMs: number) {
    const wait = minMs - (performance.now() - this.shownAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  /**
   * The load gave up waiting: say so on the card and offer a way out. The bar and the wheel stay where they are, so the
   * player can see it really stopped.
   */
  stuck(message: string, actions: StuckAction[]) {
    this.stopWatch();
    this.stuckShown = true;
    this.root.classList.add('ls-stalled');
    this.stuckEl.querySelector<HTMLElement>('.ls-stuck-text')!.textContent = message;
    const row = this.stuckEl.querySelector<HTMLElement>('.ls-stuck-actions')!;
    row.innerHTML = actions.map((a) => kb(a.label, { icon: a.icon, look: a.gold ? 'gold' : undefined })).join('');
    row.querySelectorAll('button').forEach((b, i) => (b.onclick = () => actions[i].run()));
    this.stuckEl.hidden = false;
  }
  /**
   * Counts the time the bar sits still, but only while the page is on screen: a phone stops drawing frames for a page
   * that is put away, so a load paused in the background is not a stalled one.
   */
  private watch() {
    this.stopWatch();
    this.stillMs = 0;
    // A file arriving is the load moving too, even where the bar has no step for it: a slow phone connection can spend
    // most of a minute on one step's downloads (2026-11-30), and that is not a stalled load.
    try {
      this.netWatch = new PerformanceObserver(() => (this.stillMs = 0));
      this.netWatch.observe({ type: 'resource' });
    } catch {
      this.netWatch = null;
    }
    let last = performance.now();
    this.watchTimer = window.setInterval(() => {
      const now = performance.now(),
        step = Math.min(now - last, 2000);
      last = now;
      if (this.root.hidden || this.stuckShown || document.visibilityState !== 'visible') return;
      this.stillMs += step;
      if (this.stillMs >= STALL_MS) {
        this.stopWatch();
        this.onStall?.(this.stageEl.textContent ?? '', this.value);
      }
    }, 1000);
  }
  private stopWatch() {
    clearInterval(this.watchTimer);
    this.watchTimer = 0;
    this.netWatch?.disconnect();
    this.netWatch = null;
  }
  private clearStuck() {
    this.stuckShown = false;
    this.root.classList.remove('ls-stalled');
    this.stuckEl.hidden = true;
    this.stuckEl.querySelector<HTMLElement>('.ls-stuck-actions')!.innerHTML = '';
  }
  /** Fill the bar, keep the card up for at least `minMs`, then fade out. */
  async hide(minMs = 0) {
    this.stopWatch();
    if (this.root.hidden) return;
    this.update(1);
    await this.held(minMs);
    this.root.classList.add('ls-out');
    await new Promise<void>((r) => {
      this.hideTimer = window.setTimeout(() => {
        this.root.hidden = true;
        this.root.classList.remove('ls-out');
        this.clearStuck();
        r();
      }, 360);
    });
  }
}
