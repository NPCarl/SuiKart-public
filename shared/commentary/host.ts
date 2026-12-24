// Reg hosting a session: the lobby show while a game fills, the
// grid intro or the race number as a race starts, and the next-track vote after it (the recap, the roulette, the pick).
// The race itself is the Director's (director.ts). Same rules: the server is the only author, everyone hears the
// same cue, names come from clips the name box made (else the kart), a line nobody can voice is never sent.
//
// Who a cue is about: in the lobby `n` is the player's place in the lobby's queue (LobbyMsg.players); after a race it
// is the kart, as in the race. `q` may hold "@<n>" for another player in the same numbering.
import { LINES, type Line, type Category, type Mood, type Voice } from './lines.ts';
import { CHARS_PER_S, type Noise } from './cue.ts';
import { clipSeconds, NAME_S } from './timing.ts';
import type { Cue } from './director.ts';

/** Someone Reg may name: the voices there are a clip of their name in, and the kart they drive (or picked). */
export type HostRacer = { nameVoices?: readonly Voice[]; kartId?: string };

/** The lobby: the first hello waits this long (ms) after the first player sits down; a remark when it drags on. */
const WAIT_REMARK_MS = 45_000,
  HELLO_GAP_MS = 6000,
  HELLO_MAX = 4;
/** The grid intro names at most this many racers (then the ending). */
const GRID_NAMES = 6;
const GRID_S = 4.6;

export class Host {
  private readonly used = new Set<string>();
  private rng: number;
  private hellos = 0;
  private lastHello = -1e9;
  private waitDone = false;
  private firstDone = false;
  /** He has spoken in this lobby (so the race opens with the grid intro, not "G'day legends" again). */
  spoke = false;
  private readonly mood: Mood;
  private readonly avoid: ReadonlySet<string>;
  constructor(mood: Mood, seed: number, avoid: ReadonlySet<string> = new Set()) {
    this.mood = mood;
    this.avoid = avoid;
    this.rng = (seed ^ 0x51f15e1d) >>> 0;
  }

  // ---------------------------------------------------------------- the lobby show
  /**
   * A player took a seat. `index` their place in the queue, `count` how many are in it now, `now` ms. Null when he lets
   * it pass (not every arrival gets a hello).
   */
  joined(index: number, count: number, who: HostRacer, now: number): Cue | null {
    if (count === 1 && !this.firstDone) {
      this.firstDone = true;
      this.lastHello = now;
      return this.cue('lobbyfirst', {});
    }
    if (this.hellos >= HELLO_MAX || now - this.lastHello < HELLO_GAP_MS) return null;
    this.hellos++;
    this.lastHello = now;
    return this.cue('lobbyhi', { n: index, who, must: true });
  }
  /** The lobby has waited `waited` ms without starting: one remark, once. */
  waiting(waited: number, now: number): Cue | null {
    if (this.waitDone || waited < WAIT_REMARK_MS || now - this.lastHello < HELLO_GAP_MS) return null;
    this.waitDone = true;
    this.lastHello = now;
    return this.cue('lobbywait', {});
  }
  /** The game locked: the grid, every human by name (kart index numbering from here on). */
  grid(humans: { kart: number; who: HostRacer }[]): Cue | null {
    if (!humans.length) return null;
    // Everyone by name or not at all (leaving someone out of "here's your grid" is worse than a plain hello), and the
    // ending only when it still fits before the start.
    // An opening short enough to leave room for everyone's name (his hungover ones are slower).
    const n = Math.min(GRID_NAMES, humans.length),
      namesS = n * (NAME_S + 0.18);
    const open = this.line('gridintro', undefined, GRID_S - 0.15 - namesS);
    if (!open) return null;
    const left = GRID_S - clipSeconds(open.id) - 0.15 - namesS;
    if (left < 0) return null;
    const tail = this.line('gridtail', undefined, left - 0.2);
    const names = humans.slice(0, n).map((h) => '@' + h.kart);
    this.used.add(open.id);
    if (tail) this.used.add(tail.id);
    this.spoke = true;
    return { c: open.id, p: 1, q: tail ? [...names, tail.id] : names, v: open.voice };
  }
  /** The same lobby goes again: "Race number three in this lobby." */
  raceNumber(n: number): Cue | null {
    return this.cue('sessionrace', { fact: 'race:' + Math.min(12, n), p: 1, maxS: GRID_S });
  }

  // ---------------------------------------------------------------- the vote
  /** The vote opens: the recap first (the winner, then who leads on points when it's someone else), then the call to vote. */
  voteOpen(
    winner: { kart: number; who: HostRacer } | null,
    leader: { kart: number; who: HostRacer } | null,
  ): Cue | null {
    const open = this.line('voteopen');
    if (!open) return null;
    this.used.add(open.id);
    const v = open.voice;
    const w = winner ? this.line('recapwin') : undefined;
    if (!winner || !w) return { c: open.id, p: 1, v };
    this.used.add(w.id);
    const q: string[] = [];
    if (leader && leader.kart !== winner.kart) {
      const l = this.line('recappoints');
      if (l) {
        this.used.add(l.id);
        q.push('@' + leader.kart, l.id);
      }
    }
    q.push(open.id);
    return { c: w.id, p: 1, v, n: winner.kart, r: 1, q, ...this.who(winner.who, v) };
  }
  /** The vote is in: "Coral City it is." A tie spins the wheel first. A track with no line of its own: just the wheel. */
  picked(track: string, tie: boolean): Cue | null {
    const pick = this.line('votepick', (l) => l.track === track);
    const spin = tie ? this.line('roulette') : undefined;
    if (pick) this.used.add(pick.id);
    if (spin) this.used.add(spin.id);
    if (spin) return { c: spin.id, p: 1, ...(pick ? { q: [pick.id] } : {}) };
    return pick ? { c: pick.id, p: 1 } : null;
  }

  // ---------------------------------------------------------------- prize races
  /** The grid call for a prize race (instead of his usual hello or the grid by name). */
  prizeGrid(): Cue | null {
    const c = this.cue('prizegrid', { p: 1, maxS: GRID_S });
    if (c) this.spoke = true;
    return c;
  }
  /**
   * The verified result: "The stewards have checked the times." then each prize: the winner by name when they raced
   * here, else that it went to the other lobby. `none`: no prize was given.
   */
  prizeVerdict(winners: { prize: 1 | 2; kart?: number; here: boolean; who: HostRacer }[], none: boolean): Cue | null {
    if (none) return this.cue('prizenone', { p: 2 });
    const intro = this.line('prizeintro');
    if (!intro) return null;
    this.used.add(intro.id);
    const q: string[] = [];
    for (const w of [...winners].sort((a, b) => a.prize - b.prize)) {
      if (w.here && w.kart !== undefined) {
        const l = this.line(w.prize === 1 ? 'prizewin1' : 'prizewin2');
        if (l) {
          this.used.add(l.id);
          q.push('@' + w.kart, l.id);
        }
      } else {
        const l = this.line(w.prize === 1 ? 'prizeother1' : 'prizeother2');
        if (l) {
          this.used.add(l.id);
          q.push(l.id);
        }
      }
    }
    return { c: intro.id, p: 2, v: intro.voice, q };
  }

  // ---------------------------------------------------------------- lines
  private cue(
    cat: Category,
    o: { n?: number; who?: HostRacer; must?: boolean; fact?: string; p?: number; maxS?: number },
  ): Cue | null {
    const l = this.line(cat, o.fact ? (x) => x.fact === o.fact : undefined, o.maxS);
    if (!l) return null;
    let pre: Partial<Cue> = {};
    if (o.n !== undefined && o.who) {
      pre = this.who(o.who, l.voice);
      if (o.must && !pre.nm && !pre.k) return null;
    }
    this.used.add(l.id);
    this.spoke = true;
    return {
      c: l.id,
      p: o.p ?? 0,
      ...(o.n !== undefined ? { n: o.n } : {}),
      ...pre,
      ...(l.pre ? { r: 1 as const } : {}),
    };
  }
  /** Say who it is: their name clip in this voice, else their kart's. */
  private who(w: HostRacer, voice: Voice): Partial<Cue> {
    const k = w.kartId
      ? LINES.find((l) => l.cat === 'kart' && l.kart === w.kartId && l.voice === voice)?.id
      : undefined;
    return { ...(w.nameVoices?.includes(voice) ? { nm: voice } : {}), ...(k ? { k } : {}) };
  }
  /** A line for this moment in the day's voice, not said yet this session, not heard lately when there is a choice. */
  private line(cat: Category, f?: (l: Line) => boolean, maxS?: number): Line | undefined {
    const fits = LINES.filter(
      (l) =>
        l.cat === cat &&
        (this.mood === 'knackered' ? l.voice === 'hungover' : l.voice !== 'hungover') &&
        (!l.mood || l.mood === this.mood) &&
        (!f || f(l)) &&
        (!maxS || clipSeconds(l.id) <= maxS),
    );
    let pool = fits.filter((l) => !this.used.has(l.id));
    if (!pool.length) pool = fits;
    const fresh = pool.filter((l) => !this.avoid.has(l.id));
    if (fresh.length) pool = fresh;
    return pool.length ? pool[Math.floor(this.rand() * pool.length)] : undefined;
  }
  /** How long a cue takes to say (s), roughly. */
  static seconds(c: Cue): number {
    const len = (id: string) => (id.startsWith('@') ? 18 : (LINES.find((l) => l.id === id)?.say.length ?? 0));
    return (len(c.c) + (c.q ?? []).reduce((a, id) => a + len(id), 0)) / CHARS_PER_S + (c.nm || c.k ? 1.1 : 0) + 0.4;
  }
  private rand(): number {
    this.rng = (this.rng + 0x6d2b79f5) >>> 0;
    let t = this.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
export type { Noise };
