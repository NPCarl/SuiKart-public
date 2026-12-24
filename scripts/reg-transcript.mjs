// A simulated online race as Reg would call it, line by line, with what was happening on the track just before each
// line (knocks, items, lead swaps; not every drift and boost). For reading how the director (shared/commentary/
// director.ts) puts a race together. Carl (tag 808), Sarah, Jo on their first race, three CPUs; three laps.
// {Name} is a racer's name (or their kart's) said before a line; | a transition said before it.
// Run: node --experimental-strip-types scripts/reg-transcript.mjs [track] [mood] [seed] [--all]
//   --all: count lines written but not voiced yet (they are never said in a real race until the PC has voiced them).
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (process.argv.includes('--all')) process.env.REG_ALL_LINES = '1';
const { createRace, stepRace, KART_IDS } = await import('../shared/sim/index.ts');
const { requireTrack } = await import('../shared/net/trackRegistry.ts');
const { Director } = await import('../shared/commentary/director.ts');
const { LINE_BY_ID } = await import('../shared/commentary/lines.ts');
const { COUNTDOWN_SECONDS } = await import('../shared/sim/countdown.ts');

const [trackId = 'sno-fi-summit', mood = 'larrikin', seedArg = '901'] = args,
  seed = Number(seedArg);
const karts = KART_IDS.slice(0, 6);
const lobby = [
  { human: true, name: 'Carl', kartId: karts[0], tag: '808', nameVoices: ['calm', 'hype', 'hungover'] },
  { human: true, name: 'Sarah', kartId: karts[1], tag: 'GM', nameVoices: ['calm', 'hype', 'hungover'] },
  { human: true, name: 'Jo', kartId: karts[2], rookie: true },
  { human: false, kartId: karts[3] },
  { human: false, kartId: karts[4] },
  { human: false, kartId: karts[5] },
];
const race = createRace({
  seed,
  track: requireTrack(trackId),
  kartIds: karts,
  difficulty: 'hard',
  drivers: karts.map(() => 'ai'),
  items: true,
  laps: 3,
});
const d = new Director({ trackId, laps: 3, seed, mood, karts: lobby, now: Date.UTC(2026, 10, 26, 22) });
const who = (n) => (n === undefined ? '' : (lobby[n]?.name ?? `CPU ${n}`));
const say = (id) => {
  if (!id) return '';
  if (id.startsWith('noise-')) return `[${id.slice(6)}]`;
  if (id.startsWith('@')) return `{${who(Number(id.slice(1)))}}`;
  return LINE_BY_ID.get(id)?.say ?? `<${id}>`;
};
const show = (t, c) => {
  const parts = [
    c.w && `[${c.w}]`,
    c.b && `${say(c.b)} |`,
    c.nm || c.k ? `{${who(c.n)}}` : '',
    say(c.c),
    ...(c.q ?? []).map(say),
  ].filter(Boolean);
  console.log(`${t.toFixed(1).padStart(6)}  ${(LINE_BY_ID.get(c.c)?.cat ?? '').padEnd(9)} ${parts.join(' ')}`);
};
const QUIET = new Set([
  'drift',
  'boost',
  'padBoost',
  'driftBoost',
  'manualBoost',
  'slick',
  'landing',
  'itemPickup',
  'bump',
  'dropLand',
  'respawn',
]);
let recent = [];
const g = d.grid();
if (g) show(-COUNTDOWN_SECONDS, g);
while (!race.finished && race.tick < 60 * 600) {
  stepRace(race, []);
  for (const e of race.events)
    if (
      !QUIET.has(e.type) &&
      (e.type !== 'scrape' || e.intensity >= 0.8) &&
      (e.type !== 'impact' || e.intensity >= 0.65)
    )
      recent.push(`${e.type}${e.kart >= 0 ? ` ${who(e.kart)}` : ''}`);
  const c = d.step(race, race.events);
  if (c) {
    if (recent.length) console.log(`          (${[...new Set(recent)].slice(-5).join(', ')})`);
    recent = [];
    show(race.tick / 60, c);
  }
}
const e = d.end(race.tick);
if (e) show(race.tick / 60 + e.wait, e.cue);
