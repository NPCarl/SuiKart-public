// Tests for player profiles (src/profile): reading hostile storage, the name filter (what it blocks and,
// as important, what it lets through), the race record and badges, avatars and the stores.
// Run: node --experimental-strip-types scripts/test-profile.mjs [--verbose]
import assert from 'node:assert/strict';
import { checkName, checkPlate, nameTier, normalizeText } from '../src/profile/nameRules.ts';
import {
  parseProfile,
  defaultProfile,
  defaultName,
  needsName,
  safeImageUrl,
  nextImageUrl,
  flag,
  KART_IDS,
  IPFS_GATEWAYS,
} from '../src/profile/schema.ts';
// The "every kart" badges count the six starters (the Single Player unlocks have badges of their own).
import { KART_IDS as STARTER_KARTS } from '../shared/sim/kartStats.ts';
import {
  applyResult,
  emptyRecord,
  parseRecord,
  settleBadges,
  offlineUnlocked,
  leverageOpen,
  tracksOpen,
  classGoals,
  unlockedTitles,
  titleLabel,
  grantBadge,
  GRANTED_BADGES,
  BADGES,
  BADGE_GROUPS,
  TITLES,
  NO_TITLE,
} from '../src/profile/record.ts';
import { displayName } from '../shared/net/nameRules.ts';
import { parseClientMessage } from '../shared/net/protocol.ts';
import { generatedAvatar, avatarSrc } from '../src/profile/avatars.ts';
import { LocalProfileStore, MemoryProfileStore, PROFILE_KEY_PREFIX } from '../src/profile/store.ts';
import { typeMatches, listingId } from '../src/profile/sui.ts';
import { NFT_COLLECTIONS } from '../src/profile/nftCollections.ts';
import { proxyTarget, texturePictureUrl, PROXIED_PICTURE_HOSTS } from '../shared/net/pictures.ts';
import { raceTimeText } from '../src/results/standings.ts';

const verbose = process.argv.includes('--verbose');
const log = (...a) => {
  if (verbose) console.log(...a);
};
const A = '0x' + 'ab'.repeat(32),
  B = '0x' + 'cd'.repeat(32),
  C = '0x' + '0e'.repeat(32);

// ------------------------------------------------ names: what passes
{
  const fine = [
    'Speedy',
    'Carl',
    'NPCarl',
    'Scunthorpe',
    'Sussex',
    'Dickens',
    'Cocktail',
    'Assassin',
    'Classic',
    'Bass Pro',
    'Niger Delta',
    'Nigeria',
    'Cook',
    'Bob',
    'Cockpit',
    'Wankel',
    'Booboo',
    'Tycoon',
    'Raccoon',
    'Therapist',
    'Nazir',
    'Spicy',
    'Shitake? no'.slice(0, 0) || 'Shiitake',
    'Peacock',
    'Hancock',
    'Grape',
    'Drape',
    'Analyst',
    'Hoek',
    'Matsui',
    'Racer-AB12',
    'Damn Fast',
    'Hell Rider',
    'Crap Driver',
    'Degen',
    'Rug Pull',
    'Kart_Ninja',
    'Zoë',
    'Søren',
    'Łukasz',
    '山田',
    'Ольга',
    'محمد',
    'x-ray',
    'R2D2',
    'Mr.Speed',
    'Kiss',
    'Tit For Tat'.slice(0, 0) || 'Titan',
    'Hoedown',
    'Sextant',
    'Cumbria',
    'Scumbag'.slice(0, 0) || 'Cucumber',
    'Snowflake',
    'Yeti Fan',
  ];
  for (const n of fine)
    assert.ok(checkName(n).ok, 'should pass: ' + n + ' (' + (checkName(n).ok ? '' : checkName(n).reason) + ')');
  log('PASS names that must pass (' + fine.length + ')');
}
// ------------------------------------------------ names: what is blocked
{
  const enc = (s) => [...s].reverse().join('');
  // Stored reversed so this file does not read as a list of slurs.
  const tierA = [
    'reggin',
    'agg1n',
    'toggaf',
    'g a f',
    'ekik',
    'reltih lieh',
    '88hh',
    '8841',
    'flesruoylliK',
    'ynnarT',
  ].map(enc);
  for (const n of tierA) {
    assert.equal(checkName(n.length < 3 ? n + 'xx' : n).ok, false, 'tier A blocked: ' + enc(n));
    assert.equal(nameTier(n), 'A', 'tier A: ' + enc(n));
  }
  const tierB = [
    'kcuf',
    'tihs',
    'tiiiihs',
    'hctib',
    'kcid',
    'yssup',
    'ssa',
    'xes',
    'tnuc',
    'k.c.u.f',
    'pmuhCkcuF',
    'daehtihs',
    'r3kn4w',
    'tihsllub',
    'eroh',
    'tuls',
    'nrop',
  ].map(enc);
  for (const n of tierB) assert.ok(checkName(n.length < 3 ? n + 'xx' : n).ok, 'tier B allowed: ' + enc(n));
  for (const n of [
    'Admin',
    'Official',
    'SuiKart',
    'Sui Kart',
    'TapDrop',
    'Mysten Labs',
    'Guest',
    'CPU',
    'Sui',
    'Moderator',
    'You',
  ])
    assert.equal(checkName(n).ok, false, 'reserved: ' + n);
  for (const n of ['ab', 'x'.repeat(17), '   ', '!!!', '123', '0x1234abcd', '<b>hi</b>', 'a\u0000b'])
    assert.equal(checkName(n).ok, false, 'shape: ' + JSON.stringify(n));
  assert.equal(normalizeText('  Kart​  Ninja '), 'Kart Ninja', 'zero-width and extra spaces removed');
  assert.equal(checkName('Kart​Ninja').ok && checkName('Kart​Ninja').value, 'KartNinja');
  log('PASS names that must be blocked (tier A, reserved, shape) and tier B allowed');
}
{
  const plate = (v) => {
    const c = checkPlate(v);
    return c.ok ? c.value : null;
  };
  assert.equal(plate('808'), '808', 'all digits is a plate');
  assert.equal(plate('007'), '007');
  assert.equal(plate('1'), '1');
  assert.equal(plate('abc'), 'ABC');
  assert.equal(plate('r2d'), 'R2D');
  assert.equal(plate(''), '', 'no plate at all is fine');
  assert.equal(plate('8-0-8'), '808', 'anything but letters and digits is dropped');
  assert.equal(plate('12345'), '123', 'cut to three');
  assert.equal(plate('KKK'), null, 'the always-blocked words are still refused');
  assert.equal(
    parseProfile({ look: { plate: '808' } }, '0x' + '1'.repeat(64)).look.plate,
    '808',
    'and it survives a save and load',
  );
  log('PASS number plates');
}
// ------------------------------------------------ default name
{
  for (let i = 0; i < 500; i++) {
    const a = '0x' + [...Array(64)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
    assert.ok(checkName(defaultName(a)).ok, 'default name passes: ' + defaultName(a));
  }
  assert.ok(
    defaultName('0x' + 'b00b'.repeat(16)).length >= 5,
    'an address whose first four digits spell a word still gets a passing name',
  );
  log('PASS default names');
}
// ------------------------------------------------ profile parsing
{
  const d = defaultProfile(A, 1000);
  assert.deepEqual(
    parseProfile(JSON.parse(JSON.stringify(d)), A, 1000),
    d,
    'a default profile survives a save and load',
  );
  for (const junk of [
    null,
    1,
    'x',
    [],
    { identity: 'x' },
    { identity: { name: 42, avatar: { kind: 'nft', objectId: 'x', image: 'javascript:alert(1)' } } },
    { look: { rim: 'red', plate: '<img>' } },
    { social: { friends: 'x' } },
  ]) {
    const p = parseProfile(junk, A);
    assert.equal(p.address, A);
    assert.ok(p.identity.name.length >= 3, 'never throws, always a name');
  }
  const evil = parseProfile(
    {
      identity: {
        name: '<img src=x onerror=1>',
        tagline: '<b>',
        title: 'champion',
        country: 'ZZ',
        avatar: { kind: 'nft', objectId: B, type: '0x2::x::Y', image: 'http://insecure.example/a.png', name: 'N' },
      },
      look: { rim: '#123456', boost: '#ffd23f', plate: 'a<1>', horn: 'horn-nope', banner: 'neon', kart: 'tank' },
      record: { races: -5, wins: 99, badges: { 'first-win': 5, 'made-up': 1 } },
      social: {
        friends: [
          { address: B, note: 'pal' },
          { address: B, note: 'dupe' },
          { address: A, note: 'me' },
          { address: '0x12', note: 'bad' },
        ],
        blocked: [C, C, 'junk'],
        recent: [{ address: C, track: 'coral-city-circuit', place: 3, date: 5 }],
      },
    },
    A,
  );
  assert.equal(evil.identity.name, defaultName(A), 'markup name replaced by the default');
  assert.equal('tagline' in evil.identity, false, 'taglines are gone ');
  assert.equal(evil.identity.country, '');
  assert.equal(evil.identity.title, 'champion', 'a title is kept when its badge was earned');
  assert.deepEqual(evil.identity.avatar, { kind: 'generated' }, 'http (not https) NFT picture refused');
  assert.equal(evil.look.rim, '', 'only colours from the list');
  assert.equal(evil.look.boost, '#ffd23f');
  assert.equal(evil.look.plate, 'A1');
  assert.equal(evil.look.horn, 'horn-beep');
  assert.equal(evil.look.banner, 'neon');
  assert.equal(evil.look.kart, '');
  assert.equal(evil.record.races, 0);
  assert.equal(evil.record.wins, 0, 'wins never exceed races');
  assert.deepEqual(Object.keys(evil.record.badges), ['first-win']);
  assert.equal('social' in evil, false, "friends are gone : an old save's friend list is dropped");
  void C;
  const t = parseProfile({ identity: { title: 'champion' } }, A);
  assert.equal(t.identity.title, 'rookie', 'a title needs its badge');
  // No title at all is a choice anyone can make; a missing title is still Rookie.
  assert.equal(parseProfile({ identity: { title: '' } }, A).identity.title, NO_TITLE, 'no title is allowed');
  assert.equal(parseProfile({ identity: {} }, A).identity.title, 'rookie');
  assert.equal(parseProfile({ identity: { title: 'made-up' } }, A).identity.title, 'rookie');
  assert.equal(titleLabel(NO_TITLE), '');
  assert.equal(titleLabel('champion'), 'Beginner’s Luck');
  assert.deepEqual(
    parseProfile(JSON.parse(JSON.stringify(parseProfile({ identity: { title: '' } }, A, 5))), A, 5).identity.title,
    NO_TITLE,
    'and it survives a save and load',
  );
  // Offline progress: a save from before tracks were unlocked keeps every track it has a win on.
  const old = parseProfile(
    {
      record: {
        races: 4,
        wins: 2,
        tracks: { 'coral-city-circuit': { races: 3, wins: 2 }, 'aisle-9-mayhem': { races: 1, wins: 0 } },
      },
    },
    A,
  );
  const none = { '5x': [], '20x': [], '50x': [], '100x': [], pump: [] };
  assert.deepEqual(
    old.offline.beaten,
    { ...none, '20x': ['coral-city-circuit'] },
    'old wins count as tracks beaten (on 20x)',
  );
  assert.deepEqual(
    parseProfile({ record: old.record, offline: { beaten: [] } }, A).offline.beaten,
    none,
    'once saved, the list is its own truth',
  );
  assert.deepEqual(
    parseProfile(
      {
        offline: { beaten: ['coral-city-circuit', 'coral-city-circuit', '<x>', 7, 'aisle-9-mayhem', 'downpour-drift'] },
      },
      A,
    ).offline.beaten['20x'],
    ['coral-city-circuit', 'downpour-drift'],
    'only track ids, once each, old ids moved to new; a list saved before Leverage is 20x',
  );
  assert.deepEqual(
    parseProfile(
      {
        offline: {
          beaten: { '5x': ['downpour-drift', '<x>'], '50x': ['coral-city-circuit'], '1000x': ['sno-fi-summit'] },
        },
      },
      A,
    ).offline.beaten,
    { ...none, '5x': ['downpour-drift'], '50x': ['coral-city-circuit'] },
    'per-class progress loads, junk dropped',
  );
  assert.deepEqual(defaultProfile(A).offline.beaten, none);
  assert.equal(defaultProfile(A).touchLayout, null, 'touch buttons start in the standard places');
  assert.deepEqual(
    defaultProfile(A).dash,
    { units: 'kmh', glass: 30, size: 'm', gaps: true, line: true, map: true, glow: false },
    'the dashboard starts in km/h with everything showing',
  );
  assert.deepEqual(
    parseProfile({ dash: { units: 'mph', glass: 55, size: 'l', gaps: false, line: true, map: false, glow: true } }, A)
      .dash,
    { units: 'mph', glass: 55, size: 'l', gaps: false, line: true, map: false, glow: true },
    'saved dashboard settings load',
  );
  assert.deepEqual(
    parseProfile({ dash: { units: '<x>', glass: '9', size: 7 } }, A).dash,
    defaultProfile(A).dash,
    'junk dashboard settings load as the defaults',
  );
  assert.deepEqual(
    parseProfile({}, A).dash,
    defaultProfile(A).dash,
    'a profile saved before the dashboard had settings gets the defaults',
  );
  assert.deepEqual(
    parseProfile({ touchLayout: { drift: { x: 0.2, y: 0.8, scale: 1.2 }, evil: { x: 1, y: 1 } } }, A).touchLayout,
    { drift: { x: 0.2, y: 0.8, scale: 1.2 } },
    'a saved touch layout loads, junk dropped',
  );
  assert.equal(parseProfile({ touchLayout: 'x' }, A).touchLayout, null);
  assert.equal(defaultProfile(A).touchLayoutUpright, null, 'upright touch buttons start in the standard places');
  assert.deepEqual(
    parseProfile(
      {
        touchLayoutUpright: { brake: { x: 0.7, y: 0.9, scale: 1 } },
        touchLayout: { drift: { x: 0.2, y: 0.8, scale: 1.2 } },
      },
      A,
    ).touchLayoutUpright,
    { brake: { x: 0.7, y: 0.9, scale: 1 } },
    'upright keeps its own saved layout',
  );
  assert.equal(parseProfile({ touchLayoutUpright: [1] }, A).touchLayoutUpright, null);
  // IPFS pictures go through a gateway that serves embedded pictures; ipfs.io answers with a bot check now.
  assert.equal(safeImageUrl('ipfs://bafyabc/1.png'), IPFS_GATEWAYS[0] + 'bafyabc/1.png');
  assert.equal(
    safeImageUrl('https://ipfs.io/ipfs/bafyabc'),
    IPFS_GATEWAYS[0] + 'bafyabc',
    'an avatar saved with ipfs.io moves to the first gateway',
  );
  assert.equal(
    nextImageUrl(IPFS_GATEWAYS[0] + 'bafyabc'),
    IPFS_GATEWAYS[1] + 'bafyabc',
    'a failed picture tries the next gateway',
  );
  assert.equal(nextImageUrl(IPFS_GATEWAYS.at(-1) + 'bafyabc'), null);
  assert.equal(nextImageUrl('https://mysticyetinft.wal.app/images/1.png'), null, 'not on IPFS: nothing to try');
  assert.equal(safeImageUrl('https://user:pw@x.example/a.png'), null);
  assert.equal(safeImageUrl('data:image/svg+xml,<svg>'), null);
  const PUMP = 'https://assets.alienz.tech/collections/6a14/tokens/2148.webp';
  assert.equal(
    texturePictureUrl(PUMP),
    '/nft-pic?u=' + encodeURIComponent(PUMP),
    'a Pumplienz picture is loaded through the game',
  );
  assert.equal(
    texturePictureUrl('https://mysticyetinft.wal.app/images/758.png', '/game/'),
    '/game/nft-pic?u=' + encodeURIComponent('https://mysticyetinft.wal.app/images/758.png'),
    'Mystic Yetis too, under the base path',
  );
  assert.equal(
    texturePictureUrl(IPFS_GATEWAYS[0] + 'bafyabc'),
    IPFS_GATEWAYS[0] + 'bafyabc',
    'IPFS gateways allow CORS: loaded directly',
  );
  assert.equal(texturePictureUrl('data:image/png;base64,xx'), 'data:image/png;base64,xx');
  assert.equal(proxyTarget('https://evil.example/a.png'), null, 'the proxy passes on only the listed hosts');
  assert.equal(proxyTarget('http://assets.alienz.tech/a.webp'), null);
  assert.equal(proxyTarget('https://assets.alienz.tech:8443/a.webp'), null);
  assert.equal(proxyTarget('https://u:p@assets.alienz.tech/a.webp'), null);
  assert.equal(proxyTarget('https://assets.alienz.tech.evil.example/a.webp'), null);
  assert.equal(proxyTarget(null), null);
  assert.ok(
    PROXIED_PICTURE_HOSTS.includes('assets.alienz.tech') && PROXIED_PICTURE_HOSTS.includes('mysticyetinft.wal.app'),
  );
  assert.equal(flag('JP'), '🇯🇵');
  assert.equal(flag('xx'), '');
  log('PASS profile parsing');
}
// ------------------------------------------------ record and badges
{
  const base = {
    track: 'coral-city-circuit',
    online: false,
    rules: 'on',
    difficulty: 'hard',
    kart: 'shell',
    place: 3,
    field: 6,
    finishTick: 12000,
    laps: [4100, 3900, 4000],
    winMargin: null,
    falls: 1,
    stuck: 0,
    driftBoosts: 3,
    placeAfterLap1: 3,
    allKarts: STARTER_KARTS,
    allTracks: ['coral-city-circuit', 'downpour-drift'],
  };
  let a = applyResult(emptyRecord(), base, 1);
  assert.equal(a.record.races, 1);
  assert.equal(a.record.podiums, 1);
  assert.equal(a.record.wins, 0);
  assert.equal(a.bestLap, 3900);
  assert.equal(a.newBest, true);
  assert.equal(a.previousBest, null);
  assert.deepEqual(
    a.newBadges.map((b) => b.id).sort(),
    ['first-finish', 'on-the-box'],
    'third with a fall: First Finish and a podium',
  );
  a = applyResult(
    a.record,
    {
      ...base,
      place: 1,
      laps: [4000, 3950, 3999],
      falls: 0,
      winMargin: 10,
      difficulty: 'hard',
      driftBoosts: 15,
      placeAfterLap1: 6,
      track: 'downpour-drift',
    },
    2,
  );
  assert.deepEqual(
    a.newBadges.map((b) => b.id).sort(),
    [
      'clean-machine',
      'comeback',
      'drift-royalty',
      'first-win',
      'grand-tour',
      'hard-charger',
      'metronome',
      'pearl-diver',
      'photo-finish',
      'rainmaker',
    ].sort(),
  );
  assert.ok(!a.newBadges.some((b) => b.id === 'faster-every-lap'), 'laps 4000, 3950, 3999: not faster every lap');
  assert.equal(a.newBest, true, 'first lap on a new track is a best');
  const b = applyResult(a.record, { ...base, laps: [4500, 4400, 4300] }, 3);
  assert.equal(b.newBest, false);
  assert.equal(b.previousBest, 3900);
  assert.equal(b.record.tracks['coral-city-circuit'].best['20x'].on, 3900, 'a slower lap never replaces a best');
  const off = applyResult(b.record, { ...base, rules: 'off', laps: [5000, 5100, 5200] }, 4);
  assert.equal(off.newBest, true, 'best laps are kept with items and without');
  assert.equal(off.record.tracks['coral-city-circuit'].best['20x'].on, 3900);
  // A record saved when items races were Party or Pro: the faster of the two becomes the items best lap.
  const older = parseRecord({
    races: 3,
    tracks: {
      'coral-city-circuit': { races: 3, best: { party: 4200, pro: 3950, off: 4400 } },
      'downpour-drift': { races: 1, best: { pro: 5000 } },
    },
  });
  assert.deepEqual(
    older.tracks['coral-city-circuit'].best,
    { '20x': { on: 3950, off: 4400 } },
    'Party and Pro best laps fold into items on (and best laps from before Leverage are 20x)',
  );
  assert.deepEqual(older.tracks['downpour-drift'].best, { '20x': { on: 5000 } });
  assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(older))), older, 'and stay folded after a save and load');
  // A record saved before the 2026-11-22 track renames: old ids move to the new ones, merged with any new-id races.
  const renamed = parseRecord({
    races: 6,
    wins: 2,
    podiums: 3,
    tracks: {
      'aisle-9-mayhem': { races: 2, wins: 1, podiums: 1, hard: 1, best: { on: 5000, off: 5600 } },
      'downpour-drift': { races: 1, wins: 0, podiums: 1, best: { on: 5200 } },
      'waterpark-washout': { races: 3, wins: 1, podiums: 1, best: { off: 6100 } },
    },
  });
  assert.deepEqual(
    Object.keys(renamed.tracks).sort(),
    ['downpour-drift', 'sno-fi-summit'],
    'old track ids are gone after loading',
  );
  assert.deepEqual(
    renamed.tracks['downpour-drift'],
    {
      races: 3,
      wins: 1,
      podiums: 2,
      hard: 1,
      online: 0,
      onlineWins: 0,
      classWins: { '20x': 1 },
      best: { '20x': { on: 5000, off: 5600 } },
    },
    'Aisle 9 races merge into Downpour Drift; the faster best lap wins, Hard wins carry over',
  );
  assert.deepEqual(
    renamed.tracks['sno-fi-summit'],
    {
      races: 3,
      wins: 1,
      podiums: 1,
      hard: 0,
      online: 0,
      onlineWins: 0,
      classWins: { '20x': 1 },
      best: { '20x': { off: 6100 } },
    },
    'Waterpark Washout races become Sno-Fi Summit',
  );
  // Leverage (2026-11-23): wins and best laps are kept per class; 20x when a result names none.
  const lev = applyResult(
    applyResult(emptyRecord(), { ...base, place: 1, leverage: '50x', laps: [3300, 3200, 3250] }, 6).record,
    { ...base, place: 1, laps: [4100, 4000, 4050] },
    7,
  );
  assert.deepEqual(
    lev.record.tracks['coral-city-circuit'].best,
    { '50x': { on: 3200 }, '20x': { on: 4000 } },
    'a 50x lap and a 20x lap are separate bests',
  );
  assert.deepEqual(lev.record.tracks['coral-city-circuit'].classWins, { '50x': 1, '20x': 1 });
  assert.equal(lev.newBest, true, 'the first 20x lap is a best even after a faster 50x one');
  assert.deepEqual(
    parseRecord(JSON.parse(JSON.stringify(lev.record))),
    lev.record,
    'per-class records survive a save and load',
  );
  const glitch = applyResult(emptyRecord(), { ...base, laps: [30, 4000] }, 5);
  assert.equal(glitch.bestLap, 4000, 'a lap under ten seconds is ignored');
  const bad = applyResult(emptyRecord(), { ...base, place: 0 }, 5);
  assert.equal(bad.record.races, 0, 'an impossible place counts for nothing');
  let r = emptyRecord();
  for (let i = 0; i < 25; i++) r = applyResult(r, { ...base, place: 2 }, i + 10).record;
  assert.ok(r.badges['podium-regular'] && r.badges['road-warrior']);
  assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(r))), r, 'a record survives a save and load');
  assert.equal(raceTimeText(3900), '1:05.00');
  assert.ok(
    TITLES.every((t) => !t.badge || BADGES.some((b) => b.id === t.badge)),
    'every title has a real badge',
  );
  log('PASS record and badges');
}
{
  const TR = ['coral-city-circuit', 'downpour-drift', 'area-fifty-fun', 'sno-fi-summit'],
    ctx = { tracks: TR, karts: STARTER_KARTS };
  const base = {
    track: TR[0],
    online: false,
    rules: 'on',
    difficulty: 'hard',
    kart: 'shell',
    place: 1,
    field: 6,
    finishTick: 12000,
    laps: [4100, 3900, 4000],
    winMargin: 60,
    falls: 1,
    stuck: 0,
    driftBoosts: 2,
    placeAfterLap1: 1,
    allTracks: TR,
    allKarts: STARTER_KARTS,
  };
  assert.ok(
    BADGES.length >= 140 && BADGES.length <= 160,
    'about a hundred badges, plus about forty for Leverage and weight classes (2026-11-23) and ten for Snorkel Explorers (2026-11-27): ' +
      BADGES.length,
  );
  const online = BADGES.filter((b) => b.group === 'online').length;
  assert.ok(
    online < BADGES.filter((b) => b.group === 'career').length && online <= BADGES.length / 5,
    'more career goals than online ones',
  );
  assert.ok(
    BADGES.every((b) => (GRANTED_BADGES.has(b.id) ? !b.progress && !b.race : !!b.progress !== !!b.race)),
    'each badge is earned one way: by the record, in one race, or given when the server says so',
  );
  assert.equal(new Set(BADGES.map((b) => b.label)).size, BADGES.length, 'no two badges share a name');
  assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length, 'badge ids are unique');
  assert.equal(new Set(BADGES.map((b) => b.titleId)).size, BADGES.length, 'every badge unlocks a different title');
  assert.equal(new Set(BADGES.map((b) => b.title)).size, BADGES.length, 'and no two titles read the same');
  assert.equal(TITLES.length, BADGES.length + 1, 'Rookie plus one title per badge');
  assert.ok(
    BADGES.every((b) => b.icon && b.how && BADGE_GROUPS.some((g) => g.id === b.group)),
    'every badge has an icon, a how-to and a group',
  );
  assert.ok(
    BADGE_GROUPS.every((g) => BADGES.some((b) => b.group === g.id)),
    'no empty group',
  );
  for (const id of [
    'racer',
    'champion',
    'hard-charger',
    'grand-tourer',
    'clean-machine',
    'drift-royalty',
    'podium-regular',
    'road-warrior',
    'photo-finisher',
    'comeback-kid',
  ])
    assert.ok(
      TITLES.some((t) => t.id === id),
      'a title saved before today still exists: ' + id,
    );
  assert.deepEqual(
    unlockedTitles(emptyRecord()).map((t) => t.id),
    ['rookie'],
    'a new player has Rookie',
  );
  const has = (r, id) => !!r.badges[id];
  // Three wins in a row, the third by a mile, on one track in one kart.
  let r = emptyRecord(),
    a;
  a = applyResult(r, base, 1);
  r = a.record;
  assert.deepEqual(
    a.newBadges.map((b) => b.id).sort(),
    ['first-finish', 'first-win', 'hard-charger', 'on-the-box', 'pearl-diver', 'reef-runner'].sort(),
    'every offline win is against Hard CPUs (Easy removed 2026-11-23)',
  );
  assert.ok(
    unlockedTitles(r).some((t) => t.id === 'reef-runner') && !unlockedTitles(r).some((t) => t.id === 'rainmaker'),
    'a badge unlocks its own title and no other',
  );
  a = applyResult(r, { ...base, place: 2 }, 2);
  r = a.record;
  assert.equal(r.streak, 0, 'a loss ends the streak');
  for (let i = 0; i < 2; i++) r = applyResult(r, base, 3 + i).record;
  assert.ok(!has(r, 'hat-trick'));
  a = applyResult(r, { ...base, winMargin: 300, rules: 'off' }, 5);
  r = a.record;
  assert.deepEqual(
    a.newBadges.map((b) => b.id).sort(),
    ['hat-trick', 'purist', 'runaway', 'warming-up'].sort(),
    'fifth race, third win running, by five seconds, with items off',
  );
  assert.ok(!has(r, 'photo-finish') && !has(r, 'clean-machine'));
  // Tracks and karts: a win on each track, each in a different kart.
  TR.forEach((track, i) => {
    a = applyResult(r, { ...base, track, kart: STARTER_KARTS[i], falls: 0 }, 10 + i);
    r = a.record;
  });
  assert.ok(
    has(r, 'grand-tour') &&
      has(r, 'world-champion') &&
      has(r, 'rainmaker') &&
      has(r, 'space-cadet') &&
      has(r, 'yeti-tamer') &&
      has(r, 'hard-charger') &&
      has(r, 'clean-machine'),
  );
  assert.ok(
    has(r, 'untouchable') && !has(r, 'test-driver') && !has(r, 'full-garage'),
    'every track won, not every kart yet',
  );
  assert.deepEqual(BADGES.find((b) => b.id === 'untouchable').progress(r, ctx), [4, 4]);
  assert.deepEqual(BADGES.find((b) => b.id === 'test-driver').progress(r, ctx), [4, 6]);
  for (const [i, k] of STARTER_KARTS.entries())
    r = applyResult(r, { ...base, track: TR[i % 2], kart: k, difficulty: 'hard' }, 20 + i).record;
  assert.ok(has(r, 'untouchable') && has(r, 'test-driver') && has(r, 'full-garage') && has(r, 'ten-wins'));
  // Online: a finish, then a win. Online wins never count as Hard wins.
  const hardBefore = r.tracks[TR[0]].hard;
  a = applyResult(r, { ...base, online: true, difficulty: 'online', place: 4 }, 30);
  r = a.record;
  assert.deepEqual(
    a.newBadges.map((b) => b.id),
    ['online-debut'],
  );
  assert.equal(r.onlinePodiums, 0, 'fourth is not a podium');
  a = applyResult(r, { ...base, online: true, difficulty: 'online' }, 31);
  r = a.record;
  assert.deepEqual(a.newBadges.map((b) => b.id).sort(), ['party-crasher', 'peoples-champ']);
  assert.equal(r.onlineWins, 1);
  assert.equal(r.tracks[TR[0]].hard, hardBefore);
  assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(r))), r, 'the new counters survive a save and load');
  // A record saved before these badges existed is paid up when it loads, once.
  const legacy = parseRecord({
    races: 30,
    wins: 12,
    podiums: 20,
    tracks: { [TR[0]]: { races: 30, wins: 12, podiums: 20 } },
    badges: { 'first-finish': 5, 'first-win': 6 },
  });
  const paid = settleBadges(legacy, ctx, 99)
    .map((b) => b.id)
    .sort();
  assert.deepEqual(
    paid,
    [
      'double-digits',
      'high-five',
      'local-hero',
      'on-the-box',
      'podium-regular',
      'reef-king',
      'reef-runner',
      'road-warrior',
      'ten-wins',
      'warming-up',
    ].sort(),
  );
  assert.equal(legacy.badges['ten-wins'], 99);
  assert.equal(legacy.badges['first-win'], 6, 'a badge keeps its first date');
  assert.deepEqual(settleBadges(legacy, ctx, 100), [], 'no payment is taken twice');
  assert.equal(
    parseRecord({
      races: 1,
      wins: 5,
      streak: 9,
      clean: 9,
      pure: 9,
      online: 3,
      onlineWins: 3,
      karts: { shell: { races: 1, wins: 4 }, '<x>': { races: 1 } },
    }).wins,
    1,
  );
  const cl = parseRecord({
    races: 1,
    wins: 5,
    streak: 9,
    clean: 9,
    pure: 9,
    online: 3,
    onlineWins: 3,
    karts: { shell: { races: 1, wins: 4 }, '<x>': { races: 1 } },
  });
  assert.deepEqual(
    [cl.streak, cl.clean, cl.pure, cl.online, cl.onlineWins],
    [1, 1, 1, 1, 1],
    'counters never exceed the races behind them',
  );
  assert.deepEqual(cl.karts, { shell: { races: 1, wins: 1, classWins: {} } }, 'only real kart ids');
  // The new counters behind the hundred badges.
  {
    let q = emptyRecord();
    const day = 86400000,
      race = {
        ...base,
        falls: 0,
        grid: 6,
        place: 1,
        topSpeed: 250 / 3.6,
        lapLength: 3000,
        itemsUsed: 6,
        itemHits: 0,
        laps: [4200, 4100, 4000],
      };
    const got = applyResult(q, race, 10 * day).newBadges.map((b) => b.id);
    for (const id of [
      'last-to-first',
      'speed-demon',
      'warp-speed',
      'faster-every-lap',
      'overtaker',
      'flawless',
      'loaded',
      'slippery',
    ])
      assert.ok(got.includes(id), 'one race earns ' + id);
    assert.ok(!got.includes('metronome'), 'laps 200 ticks apart are not a metronome');
    q = applyResult(q, race, 10 * day).record;
    assert.equal(q.laps, 3);
    assert.equal(q.metres, 9000);
    assert.equal(q.ticks, 12000);
    assert.equal(q.items, 6);
    assert.equal(q.untouched, 1);
    assert.equal(q.gained, 5);
    assert.equal(q.days, 1);
    const m = applyResult(q, { ...race, laps: [4000, 4010, 4020] }, 10 * day + 5);
    q = m.record;
    assert.ok(
      m.newBadges.some((b) => b.id === 'metronome'),
      'three laps within a second',
    );
    assert.equal(q.days, 1, 'a second race the same day is the same day');
    assert.equal(applyResult(q, race, 11 * day).record.days, 2, 'the next day counts');
    // Streaks: the longest run is kept after a loss.
    let s = emptyRecord();
    for (let i = 0; i < 5; i++) s = applyResult(s, base, i).record;
    s = applyResult(s, { ...base, place: 3 }, 9).record;
    assert.equal(s.streak, 0);
    assert.equal(s.bestStreak, 5);
    assert.ok(s.badges['on-a-roll'], 'five in a row');
    // Online: four people, a win, on every track.
    let o = emptyRecord();
    const on = { ...base, online: true, difficulty: 'online', humans: 4 };
    TR.forEach((track, i) => {
      o = applyResult(o, { ...on, track }, 50 + i).record;
    });
    assert.ok(
      o.badges['giant-killer'] && o.badges['world-tour'] && o.badges['conqueror'] && o.badges['lobby-boss'],
      'online counters',
    );
    assert.equal(o.bestOnlineStreak, 4);
    assert.ok(
      !applyResult(emptyRecord(), { ...on, humans: 3 }, 1).newBadges.some((b) => b.id === 'giant-killer'),
      'Giant Killer needs three other people',
    );
    assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(o))), o, 'every new counter survives a save and load');
    // An old save with a streak running but no longest run recorded.
    assert.equal(parseRecord({ races: 9, wins: 9, streak: 4 }).bestStreak, 4);
  }
  {
    const L = { ...base, falls: 0, winMargin: 60 };
    let q = emptyRecord(),
      got = [];
    const run = (res, at) => {
      const x = applyResult(q, { ...L, ...res }, at);
      q = x.record;
      got = x.newBadges.map((b) => b.id);
      return got;
    };
    assert.ok(run({ leverage: '5x' }, 1).includes('paper-hands'), 'a 5x win: Paper Hands');
    assert.ok(!got.includes('ape-in'));
    assert.ok(
      run({ leverage: '100x', place: 6 }, 2).includes('liquidated') && got.includes('nfa'),
      'last on 100x: Liquidated, and the first 100x race: Not Financial Advice',
    );
    TR.forEach((track, i) => run({ leverage: '50x', track, kart: STARTER_KARTS[i] }, 3 + i));
    assert.ok(has(q, 'ape-in') && has(q, 'degen') && !has(q, 'diversified'), 'every track on 50x: Degen');
    run({ leverage: '20x' }, 10);
    run({ leverage: '100x' }, 11);
    assert.ok(
      has(q, 'diversified') && has(q, 'to-the-moon') && has(q, 'moon-reef'),
      'one track on all four: Diversified',
    );
    assert.deepEqual(BADGES.find((b) => b.id === 'maxi').progress(q, ctx), [7, 16]);
    assert.ok(
      run({ kart: 'paper', bumps: 0 }, 12).includes('low-float') && has(q, 'hidden-gem'),
      'a Small Cap win, never bumped',
    );
    assert.ok(
      !run({ kart: 'cloud', leverage: '20x', behind: ['steam', 'shopping'] }, 13).includes('whale-hunter'),
      'Whale Hunter needs 50x or faster',
    );
    assert.ok(
      run({ kart: 'cloud', leverage: '50x', place: 3, behind: ['steam', 'shopping', 'ufo'] }, 14).includes(
        'whale-hunter',
      ),
      'both Large Caps beaten in a Small Cap on 50x',
    );
    run({ kart: 'steam', shoves: 60 }, 15);
    run({ kart: 'paper', shoves: 60 }, 16);
    assert.equal(q.shoves, 60, 'only shoves in a Large Cap count');
    assert.ok(has(q, 'whale') && has(q, 'balanced-portfolio'));
    assert.ok(run({ kart: 'shopping', shoves: 45 }, 17).includes('market-mover'));
    assert.ok(
      run({ leverage: 'pump', place: 6, placeAfterLap1: 1 }, 18).includes('rug-pulled'),
      'first after lap 1, last at the flag in Pump',
    );
    assert.ok(run({ leverage: 'pump', ledEveryLap: true }, 19).includes('pump-it') && got.includes('green-candle'));
    assert.ok(run({ leverage: '50x', online: true }, 20).includes('online-50x'));
    assert.deepEqual(q.classes['100x'], { races: 2, wins: 1, onlineWins: 0, last: 1 });
    assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(q))), q, 'class records survive a save and load');
  }
  // Offline: tracks open in order; a track already beaten stays open.
  const open = (set) => offlineUnlocked(TR, (id) => set.includes(id));
  assert.deepEqual(open([]), [true, false, false, false], 'a new player has the first track');
  assert.deepEqual(open([TR[0]]), [true, true, false, false], 'a win opens the next one');
  assert.deepEqual(open([TR[0], TR[1], TR[2]]), [true, true, true, true]);
  assert.deepEqual(open([TR[3]]), [true, false, false, true], 'a track already won on stays open');
  const classes = (won) => leverageOpen(TR, (c, id) => (won[c] ?? []).includes(id));
  assert.deepEqual(
    classes({}),
    { '5x': true, '20x': true, '50x': false, '100x': false },
    'a new player has 5x and 20x',
  );
  assert.deepEqual(
    classes({ '20x': TR.slice(0, 3), '5x': TR }),
    { '5x': true, '20x': true, '50x': false, '100x': false },
    'three tracks on 20x is not enough, and 5x does not count',
  );
  assert.deepEqual(
    classes({ '20x': TR }),
    { '5x': true, '20x': true, '50x': true, '100x': false },
    'every track on 20x opens 50x',
  );
  assert.deepEqual(
    classes({ '20x': TR, '50x': [TR[2]] }),
    { '5x': true, '20x': true, '50x': true, '100x': true },
    'one track beaten on 50x opens 100x',
  );
  // Which tracks a class lets you race. 100x has no run of its own: a track is open on it once beaten on 50x
  const tracksIn = (cls, won) => tracksOpen(cls, TR, (c, id) => (won[c] ?? []).includes(id));
  assert.deepEqual(tracksIn('50x', { '50x': [TR[0]] }), [true, true, false, false], '50x keeps its own run');
  assert.deepEqual(
    tracksIn('100x', { '50x': [TR[0], TR[2]] }),
    [true, false, true, false],
    'on 100x: exactly the tracks beaten on 50x',
  );
  assert.deepEqual(
    tracksIn('100x', { '100x': [TR[0]] }),
    [true, false, false, false],
    'a 100x win does not open the next track on 100x',
  );
  assert.deepEqual(
    tracksIn('100x', { '50x': [TR[1]], '100x': [TR[3]] }),
    [false, true, false, true],
    'a track already won on 100x stays open',
  );
  assert.deepEqual(tracksIn('pump', {}), [true, true, true, true], 'Pump: every track');
  assert.deepEqual(tracksIn('20x', { '20x': [TR[0]] }), open([TR[0]]), '5x, 20x and 50x: the run in order');
  const goals = (won) => classGoals(TR, (c, id) => (won[c] ?? []).includes(id));
  assert.deepEqual(goals({ '20x': TR.slice(0, 3) }), {
    '50x': { how: 'Beat every track on 20x', done: 3, need: 4 },
    '100x': { how: 'Beat a track on 50x to race it here', done: 0, need: 1 },
    pump: { how: 'Win a race on 50x', done: 0, need: 1 },
  });
  assert.deepEqual(goals({ '5x': TR }).pump, { how: 'Win a race on 50x', done: 0, need: 1 }, '5x wins open nothing');
  for (const won of [{}, { '20x': TR }, { '20x': TR, '50x': TR.slice(0, 2) }, { '20x': TR, '50x': TR }]) {
    const g = goals(won),
      o = classes(won);
    assert.equal(g['50x'].done >= g['50x'].need, o['50x'], 'the 50x goal is met exactly when 50x is open');
    assert.equal(g['100x'].done >= g['100x'].need, o['100x'], 'and the 100x goal with 100x');
  }
  log('PASS badges, titles and offline unlocks');
}
// ------------------------------------------------ online games on the wire
{
  const lobby = '0x' + 'ab'.repeat(32);
  assert.deepEqual(
    parseClientMessage(
      JSON.stringify({ t: 'create', track: 'coral-city-circuit', items: false, kart: 'shell', name: 'Speedy' }),
    ),
    { t: 'create', track: 'coral-city-circuit', items: false, kart: 'shell', name: 'Speedy' },
  );
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'create', track: 'coral-city-circuit' })), {
    t: 'create',
    track: 'coral-city-circuit',
  });
  for (const bad of [
    { t: 'create' },
    { t: 'create', track: 'Coral City' },
    { t: 'create', track: 'x'.repeat(41) },
    { t: 'create', track: 'coral', items: 1 },
    { t: 'create', track: 'coral', name: '' },
    { t: 'create', track: 'coral', name: 'x'.repeat(65) },
    { t: 'create', track: 'coral', lobby },
  ])
    assert.equal(parseClientMessage(JSON.stringify(bad)), null, 'refused: ' + JSON.stringify(bad).slice(0, 60));
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'join', lobby, name: 'Carl' })), {
    t: 'join',
    lobby,
    name: 'Carl',
  });
  assert.equal(parseClientMessage(JSON.stringify({ t: 'join', lobby, name: 7 })), null);
  assert.deepEqual(parseClientMessage('{"t":"go"}'), { t: 'go' });
  assert.deepEqual(parseClientMessage('{"t":"leave"}'), { t: 'leave' });
  assert.equal(parseClientMessage('{"t":"go","now":true}'), null);
  log('PASS create, join with a name, go and leave messages');
}
// ------------------------------------------------ avatars
{
  const g = decodeURIComponent(generatedAvatar(A, '<b>x'));
  assert.ok(g.startsWith('data:image/svg+xml') && !g.includes('<b>') && g.includes('>?<'), 'the initial is escaped');
  assert.equal(
    avatarSrc({ kind: 'preset', id: 'kart-shell' }, A, 'Zed', () => 'data:k'),
    'data:k',
  );
  assert.ok(
    avatarSrc({ kind: 'preset', id: 'kart-shell' }, A, 'Zed', () => null).startsWith('data:image/svg'),
    'no kart render yet: the generated badge',
  );
  assert.equal(
    avatarSrc({ kind: 'nft', objectId: B, type: 't', image: 'https://x.example/a.png', name: 'n' }, A, 'Z', () => null),
    'https://x.example/a.png',
  );
  log('PASS avatars');
}
// ------------------------------------------------ NFT types
{
  const t = NFT_COLLECTIONS[0].type;
  assert.deepEqual(
    NFT_COLLECTIONS.map((c) => c.name),
    ['Snorkel Explorers', 'Mystic Yetis', 'Pumplienz'],
    'only the approved collections',
  );
  assert.ok(
    NFT_COLLECTIONS.every((c) => /^0x[0-9a-f]{64}::[a-z_]+::[A-Za-z_]+$/.test(c.type)),
    'every collection is a full Move type',
  );
  assert.ok(typeMatches(t + '<0x2::sui::SUI>', t), 'any type argument matches');
  assert.ok(typeMatches(t.replace('0xf7', '0x00f7'), t), 'leading zeros ignored');
  assert.ok(!typeMatches(t + 'Evil', t) && !typeMatches('0x2::coin::Coin', t), 'no prefix tricks');
  const X = '0x' + '12'.repeat(32);
  assert.equal(
    listingId({
      name: {
        type: { repr: '0x0000000000000000000000000000000000000000000000000000000000000002::kiosk::Listing' },
        json: { id: X, is_exclusive: true },
      },
      value: null,
    }),
    X,
    'an exclusive (marketplace) listing is a sale',
  );
  assert.equal(
    listingId({ name: { type: { repr: '0x2::kiosk::Listing' }, json: { id: X, is_exclusive: false } }, value: null }),
    X,
    'a plain listing is a sale',
  );
  assert.equal(
    listingId({ name: { type: { repr: '0x2::kiosk::Lock' }, json: { id: X } }, value: null }),
    null,
    'a royalty lock is not a sale',
  );
  assert.equal(listingId({ name: { type: { repr: '0x2::kiosk::Item' }, json: { id: X } }, value: null }), null);
  assert.equal(
    listingId({ name: { type: { repr: '0xbad::kiosk::Listing' }, json: { id: X } }, value: null }),
    null,
    'only the real kiosk module counts',
  );
  log('PASS NFT types and kiosk listings');
}
// ------------------------------------------------ stores
{
  const kv = new Map();
  const fake = { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => kv.set(k, v), removeItem: (k) => kv.delete(k) };
  const s = new LocalProfileStore(fake);
  assert.equal(await s.load(A), null);
  const p = defaultProfile(A);
  p.identity.name = 'Speedy';
  await s.save(p);
  assert.equal((await s.load(A)).identity.name, 'Speedy');
  kv.set(PROFILE_KEY_PREFIX + B, '{not json');
  assert.equal(await s.load(B), null, 'a corrupt save loads as nothing, never throws');
  await s.remove(A);
  assert.equal(await s.load(A), null);
  const blocked = new LocalProfileStore({
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('full');
    },
    removeItem() {
      throw new Error('x');
    },
  });
  await blocked.save(defaultProfile(A));
  assert.equal(await blocked.load(A), null, 'blocked storage fails quietly');
  const m = new MemoryProfileStore();
  await m.save(p);
  assert.equal((await m.load(A)).address, A);
  log('PASS stores');
}
{
  const p = defaultProfile(A);
  assert.ok(needsName(p), 'a brand-new profile must pick a username');
  p.meta.onboarded = true;
  assert.ok(needsName(p), 'skipped before: still on the made-up Racer name, so asked again');
  p.identity.name = 'Dusty Merkin';
  assert.ok(!needsName(p), 'a username of its own is enough');
  p.meta.onboarded = false;
  assert.ok(needsName(p), 'a name the page never saved (the SuiNS fill-in) still goes through SAVE');
  log('PASS needsName');
}
console.log(
  'PASS: profiles (names pass and block, hostile saves, record, badges and titles, offline unlocks, avatars, NFT types, stores)',
);
{
  const { RIM_COLOURS, BOOST_COLOURS } = await import('../src/profile/schema.ts');
  assert.deepEqual(
    [...BOOST_COLOURS],
    [...RIM_COLOURS],
    'the rim and boost rows offer the same colours in the same order',
  );
  const A2 = '0x' + '2'.repeat(64);
  assert.equal(
    parseProfile({ look: { boost: '#ff7a1a' } }, A2).look.boost,
    '#ff8a1f',
    'an old orange boost moves to the shared orange',
  );
  assert.equal(
    parseProfile({ look: { rim: '#d9a521' } }, A2).look.rim,
    '#b8860b',
    'an old Genesis Gold rim moves to the deeper gold ',
  );
  assert.equal(
    parseProfile({ look: { boost: '#ffffff' } }, A2).look.boost,
    '#f2f4f8',
    'an old white boost moves to the shared white',
  );
  assert.equal(parseProfile({ look: { boost: '#1b1d22' } }, A2).look.boost, '#1b1d22', 'black is a boost colour now');
  console.log('PASS: one palette for rims and boost');
}
{
  const { kartUnlocked, unlockProgressText, KART_UNLOCKS } = await import('../src/profile/unlocks.ts');
  const { RACE_CLASSES } = await import('../shared/sim/leverage.ts');
  const { UNLOCKABLE_KART_IDS, KART_IDS: STARTERS, KART_STATS } = await import('../shared/sim/kartStats.ts');
  const TR = ['coral-city-circuit', 'downpour-drift', 'area-fifty-fun', 'sno-fi-summit'];
  const won = (pairs) => (c, t) => pairs.some(([pc, pt]) => pc === c && pt === t);
  const all = (classes, tracks) => classes.flatMap((c) => tracks.map((t) => [c, t]));
  assert.deepEqual(
    KART_UNLOCKS.map((u) => u.kart),
    [...UNLOCKABLE_KART_IDS],
    'every unlockable kart has a rule',
  );
  for (const id of STARTERS) assert.ok(kartUnlocked(id, won([]), TR), id + ' is open from the start');
  for (const id of UNLOCKABLE_KART_IDS) {
    assert.ok(!kartUnlocked(id, won([]), TR), id + ' starts locked');
    assert.ok(KART_STATS[id], id + ' has stats');
  }
  // Ice Shark: Sno-Fi Summit in every class, Pump included.
  const snofi4 = all(['5x', '20x', '50x', '100x'], ['sno-fi-summit']);
  assert.ok(!kartUnlocked('iceshark', won(snofi4), TR), 'four classes are not enough: Pump too');
  assert.ok(
    kartUnlocked('iceshark', won([...snofi4, ['pump', 'sno-fi-summit']]), TR),
    'Sno-Fi in all five classes unlocks the Ice Shark',
  );
  assert.ok(
    !kartUnlocked('iceshark', won(all(RACE_CLASSES, ['coral-city-circuit'])), TR),
    'another track does not count',
  );
  assert.equal(unlockProgressText('iceshark', won(snofi4), TR), '4 / 5');
  // Time Machine: every track on Pump.
  assert.ok(
    !kartUnlocked('timemachine', won(all(['pump'], TR.slice(0, 3))), TR),
    'three of four tracks on Pump: still locked',
  );
  assert.ok(kartUnlocked('timemachine', won(all(['pump'], TR)), TR), 'every track on Pump unlocks the Time Machine');
  assert.ok(!kartUnlocked('timemachine', won(all(['100x'], TR)), TR), '100x is not Pump');
  // SuiCart: every track in every class.
  const everything = all(RACE_CLASSES, TR);
  assert.ok(kartUnlocked('suicart', won(everything), TR), 'everything unlocks the SuiCart');
  assert.ok(!kartUnlocked('suicart', won(everything.slice(1)), TR), 'one win short: still locked');
  assert.equal(unlockProgressText('suicart', won(everything.slice(1)), TR), '19 / 20');
  assert.ok(!kartUnlocked('suicart', won([]), []), 'no tracks: nothing to unlock with');
  // Pump wins are kept in the offline progress now; ones from before (only in the record) carry over when the
  // track was never won online.
  const rec = {
    races: 6,
    wins: 4,
    tracks: {
      'sno-fi-summit': { races: 3, wins: 2, classWins: { pump: 2 } },
      'coral-city-circuit': { races: 3, wins: 2, online: 3, onlineWins: 1, classWins: { pump: 2 } },
    },
  };
  const migrated = parseProfile(
    { record: rec, offline: { beaten: { '5x': [], '20x': [], '50x': [], '100x': [] } } },
    A,
  );
  assert.deepEqual(
    migrated.offline.beaten.pump,
    ['sno-fi-summit'],
    'old offline Pump wins count; a track with online wins does not (they may be online)',
  );
  assert.deepEqual(
    parseProfile({ record: rec, offline: { beaten: { pump: ['downpour-drift'] } } }, A).offline.beaten.pump,
    ['downpour-drift'],
    'saved Pump progress is its own truth',
  );
  // A locked kart can still be the profile's kart choice (it is just not raceable until unlocked).
  assert.equal(parseProfile({ look: { kart: 'suicart', lastKart: 'iceshark' } }, A).look.kart, 'suicart');
  log('PASS kart unlocks');
}
{
  const { ALL_KART_IDS, KART_WEIGHT, MAX_KARTS } = await import('../shared/sim/kartStats.ts');
  const { KARTS } = await import('../src/karts.ts');
  assert.ok(
    ALL_KART_IDS.length <= MAX_KARTS,
    `${ALL_KART_IDS.length} karts: the kart screen is built for ${MAX_KARTS}`,
  );
  assert.ok(KARTS.length <= MAX_KARTS, `${KARTS.length} karts on the kart screen: it is built for ${MAX_KARTS}`);
  // The kart screen lists every kart under its weight class (Small / Mid / Large Cap columns).
  for (const id of ALL_KART_IDS) assert.ok(KART_WEIGHT[id], id + ' has no weight class');
  log('PASS kart roster');
}
{
  const base = {
    track: 'coral-city-circuit',
    online: true,
    rules: 'on',
    difficulty: 'online',
    kart: 'shell',
    place: 1,
    field: 4,
    finishTick: 5000,
    laps: [1600, 1600, 1600],
    winMargin: 30,
    falls: 0,
    stuck: 0,
    driftBoosts: 3,
    placeAfterLap1: 1,
    allTracks: ['coral-city-circuit', 'sno-fi-summit'],
    allKarts: STARTER_KARTS,
  };
  const plain = applyResult(emptyRecord(), base);
  assert.ok(!plain.newBadges.some((b) => b.group === 'snorkel'), 'no Snorkel badge without one');
  const a = applyResult(emptyRecord(), { ...base, snorkel: true });
  const got = a.newBadges.map((b) => b.id);
  for (const id of ['snorkel-dip', 'snorkel-mask-on', 'snorkel-home-reef', 'snorkel-open-water'])
    assert.ok(got.includes(id), id);
  assert.ok(!got.includes('snorkel-dry-land'), 'every track needs Sno-Fi too');
  const b = applyResult(a.record, {
    ...base,
    snorkel: true,
    track: 'sno-fi-summit',
    online: false,
    difficulty: 'hard',
  });
  assert.ok(
    b.newBadges.some((x) => x.id === 'snorkel-wrong-gear') && b.newBadges.some((x) => x.id === 'snorkel-dry-land'),
    'a mountain win, then every track',
  );
  assert.equal(
    parseRecord(JSON.parse(JSON.stringify(b.record))).snork.trackWins['sno-fi-summit'],
    1,
    'saved and loaded',
  );
  assert.equal(
    parseRecord({ races: 1, tracks: {}, snork: { races: 9, trackWins: { 'coral-city-circuit': 5 } } }).snork.races,
    1,
    'never more Snorkel races than races',
  );
  assert.deepEqual(
    parseRecord({ races: 1, tracks: {}, snork: { races: 1, trackWins: { 'coral-city-circuit': 5 } } }).snork.trackWins,
    {},
    'nor wins than the track has',
  );
  const r = emptyRecord();
  assert.equal(grantBadge(r, 'snorkel-reef-record', 7), true);
  assert.equal(grantBadge(r, 'snorkel-reef-record', 8), false, 'once');
  assert.equal(r.badges['snorkel-reef-record'], 7);
  assert.equal(grantBadge(r, 'first-win'), false, 'only badges the server gives');
  assert.ok(BADGE_GROUPS.some((g) => g.id === 'snorkel'));
  log('PASS Snorkel badges');
}
{
  assert.equal(checkName('TapDrop').ok, false);
  assert.equal(checkName('TapDrop', { owner: true }).ok, true);
  assert.equal(checkName('Tap Drop', { owner: true }).ok, true);
  assert.equal(checkName('admin', { owner: true }).ok, false, 'only the owner names');
  assert.equal(displayName('TapDrop'), undefined);
  assert.equal(displayName('TapDrop', { owner: true }), 'TapDrop');
  assert.equal(
    parseProfile({ identity: { name: 'TapDrop' } }, A).identity.name,
    'TapDrop',
    'a saved TapDrop name loads (the servers decide who may keep it)',
  );
  log('PASS owner names');
}
