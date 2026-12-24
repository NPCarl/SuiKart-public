// Tests for the audio system's pure logic (no browser needed): catalog and track
// profiles agree, placeholder sounds are sane and loop cleanly, game-to-sound
// mapping, saved settings, the file scanner, and hazard naming against real races.
// Run: node --experimental-strip-types scripts/test-audio.mjs [--verbose]
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SFX, MUSIC } from '../src/audio/catalog.ts';
import { TRACK_AUDIO, profileSounds } from '../src/audio/profiles.ts';
import { PLACEHOLDER_SFX, PLACEHOLDER_MUSIC, PLACEHOLDER_RATE, renderSfx, renderMusic } from '../src/audio/dsp.ts';
import {
  playerEngine,
  playerEngineMix,
  revUpWanted,
  revUpSpeed,
  revUpDuck,
  engineSpeed,
  IDLE_SPEED,
  REV_UP,
  REV_UP_FILE,
  newEngineRev,
  engineParams,
  spatial,
  classifyImpact,
  itemHitSfx,
  zoneKindUnder,
  Gate,
  DriftTracker,
  WallContact,
  WALL_HIT_MIN,
  MAX_ONE_SHOTS,
  OWN_HEADROOM,
  varyRate,
  HEARING_RANGE,
} from '../src/audio/mapping.ts';
import { worldSoundsAt, WORLD_SOUNDS } from '../src/audio/worldSounds.ts';
import {
  parseSettings,
  loadSettings,
  saveSettings,
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  switchOn,
  flipSwitch,
} from '../src/audio/settings.ts';
import { scanAudio } from './audio-manifest.mjs';
import { createRace, stepRace, KART_IDS, KART_RADIUS } from '../shared/sim/index.ts';
import { wakeClock } from '../shared/sim/race.ts';
import { CORAL_CITY_TRACK } from '../shared/sim/tracks/coralCity.ts';
import { DOWNPOUR_TRACK } from '../shared/sim/tracks/downpourDrift.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import { gravityActive } from '../shared/sim/tracks/areaFiftyFunLayout.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';
import * as SNOFI from '../shared/sim/tracks/snoFiSummitLayout.ts';
import { ITEM_NAMES, ITEM_BUBBLE_TRAP, ITEM_BUBBLE_SHIELD } from '../shared/sim/items.ts';

const verbose = process.argv.includes('--verbose');
const TRACKS = { coral: CORAL_CITY_TRACK, downpour: DOWNPOUR_TRACK, fiftyfun: FIFTYFUN_TRACK, snofi: SNOFI_TRACK };

// ------------------------------------------------ catalog / profiles agree
assert.deepEqual(
  [...PLACEHOLDER_SFX].sort(),
  Object.keys(SFX).sort(),
  'every catalog sound needs a placeholder, and vice versa',
);
assert.deepEqual(
  [...PLACEHOLDER_MUSIC].sort(),
  Object.keys(MUSIC).sort(),
  'every catalog song needs a placeholder, and vice versa',
);
for (const [name, def] of Object.entries(SFX)) {
  assert.ok(def.gain > 0 && def.gain <= 1, name + ': gain out of range');
  assert.ok(def.label && def.prompt.length > 20, name + ': needs a label and a generator prompt');
}
for (const [id, def] of Object.entries(MUSIC)) {
  if (def.track === 'menu') continue; // selection-screen song, not a track
  assert.ok(TRACK_AUDIO[def.track], id + ': song belongs to an unknown track');
  assert.equal(TRACK_AUDIO[def.track].music, id, id + ': track profile does not point back at its song');
}
for (const [track, p] of Object.entries(TRACK_AUDIO)) {
  if (p.music !== undefined) assert.ok(MUSIC[p.music], track + ': unknown song ' + p.music);
  for (const z of p.zoneLoops ?? []) assert.ok(SFX[z.sfx]?.loop, track + ': zone sound ' + z.sfx + ' must be a loop');
  if (p.stormLoop) assert.ok(SFX[p.stormLoop]?.loop, track + ': storm sound ' + p.stormLoop + ' must be a loop');
  for (const n of [
    p.obstacleSfx,
    p.wallHitSfx,
    p.wallScrapeSfx,
    p.landingSfx,
    p.wakeSfx,
    ...Object.values(p.hazardSfx),
  ])
    if (n) assert.ok(SFX[n] && !SFX[n].loop, track + ': ' + n + ' must be a one-shot in the catalog');
  assert.ok(
    !!p.worldSfx === !!WORLD_SOUNDS[track],
    track + ': worldSfx and worldSounds.ts must both be there or both not',
  );
  for (const name of profileSounds(p)) {
    assert.ok(SFX[name], track + ': profile uses unknown sound ' + name);
    assert.ok(
      SFX[name].scope === track,
      track + ': ' + name + ' is scoped to "' + SFX[name].scope + '", not this track',
    );
  }
}
// Every hazard and slippery zone on every real track must have a sound.
for (const [track, def] of Object.entries(TRACKS)) {
  const p = TRACK_AUDIO[track];
  assert.ok(p, 'no audio profile for track ' + track);
  for (const h of def.hazards)
    assert.ok(p.hazardSfx[h.kind], track + ': hazard kind "' + h.kind + '" has no sound in src/audio/profiles.ts');
  for (const z of def.surfaceZones ?? [])
    if (z.stickSeconds) assert.ok(p.stickySurfaceSfx, track + ': sticky zone "' + z.kind + '" needs stickySurfaceSfx');
  for (const z of def.surfaceZones ?? [])
    if ((z.gripFactor ?? 1) < 1) assert.ok(p.slickSfx, track + ': slippery zone "' + z.kind + '" needs slickSfx');
  for (const zl of p.zoneLoops ?? [])
    for (const kind of zl.kinds)
      assert.ok(
        (def.surfaceZones ?? []).some((z) => z.kind === kind),
        track + ': no surface zone of kind "' + kind + '" for its zone sound',
      );
  // Every track's walls sound like what they are made of, and a track with fixed obstacles names their sound.
  assert.ok(p.wallHitSfx, track + ': no wall-hit sound');
  if (def.obstacles.length) assert.ok(p.obstacleSfx, track + ': has obstacles but no obstacleSfx');
  if (def.storm) assert.ok(p.stormLoop, track + ': has a storm but no stormLoop');
  if (def.wake) assert.ok(p.wakeSfx, track + ': has a sleeper but no wakeSfx');
  for (const kind of Object.keys(p.hazardSfx))
    assert.ok(
      def.hazards.some((h) => h.kind === kind),
      track + ': hazardSfx names "' + kind + '", which is not a hazard on this track',
    );
}
assert.deepEqual(
  Object.keys(TRACK_AUDIO).sort(),
  Object.keys(TRACKS).sort(),
  'every real track has an audio profile, and only real tracks do',
);
console.log('PASS: catalog, profiles and real tracks agree');

// ------------------------------------------------ placeholder sounds
const maxStep = (a) => {
  let m = 0;
  for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1]));
  return m;
};
const peak = (a) => {
  let m = 0;
  for (const v of a) m = Math.max(m, Math.abs(v));
  return m;
};
const rms = (a) => {
  let s = 0;
  for (const v of a) s += v * v;
  return Math.sqrt(s / a.length);
};
for (const name of Object.keys(SFX)) {
  const a = renderSfx(name),
    b = renderSfx(name);
  assert.ok(a instanceof Float32Array, name + ': no samples');
  assert.ok(a.every(Number.isFinite), name + ': non-finite samples');
  const secs = a.length / PLACEHOLDER_RATE;
  assert.ok(secs >= 0.05 && secs <= 2.5, name + ': odd length ' + secs.toFixed(2) + 's');
  assert.ok(peak(a) <= 1 && peak(a) > 0.2, name + ': peak ' + peak(a).toFixed(2) + ' should be in (0.2, 1]');
  assert.ok(rms(a) > 0.02, name + ': nearly silent');
  assert.deepEqual(a, b, name + ': not deterministic');
  if (!SFX[name].loop) {
    assert.ok(Math.abs(a[0]) < 0.1, name + ': starts with a click (' + a[0].toFixed(3) + ')');
    assert.ok(Math.abs(a[a.length - 1]) < 0.02, name + ': ends with a click');
  }
}
// Loops: whole-cycle length and no jump where the end meets the start.
const engine = renderSfx('engine-loop'),
  drift = renderSfx('drift-loop');
assert.equal(engine.length, PLACEHOLDER_RATE / 2, 'engine loop must be exactly 0.5 s');
assert.equal(drift.length, Math.round(1.2 * PLACEHOLDER_RATE), 'drift loop must be 1.2 s after the seam crossfade');
for (const name of Object.keys(SFX).filter((n) => SFX[n].loop)) {
  const a = renderSfx(name);
  assert.ok(Math.abs(a[a.length - 1] - a[0]) <= 3 * maxStep(a) + 1e-6, name + ': audible click at the loop seam');
}
// Songs.
for (const id of Object.keys(MUSIC)) {
  const m = renderMusic(id);
  assert.ok(m, id + ': no placeholder song');
  const { left, right } = m;
  assert.equal(left.length, right.length);
  assert.ok(left.every(Number.isFinite) && right.every(Number.isFinite), id + ': non-finite samples');
  assert.ok(Math.max(peak(left), peak(right)) <= 0.86, id + ': too hot');
  assert.ok(rms(left) > 0.03 && rms(right) > 0.03, id + ': nearly silent');
  const secs = left.length / PLACEHOLDER_RATE;
  assert.ok(secs > 7 && secs < 30, id + ': loop length ' + secs.toFixed(1) + 's');
  for (const ch of [left, right]) assert.ok(Math.abs(ch[ch.length - 1] - ch[0]) < 0.3, id + ': jump at the loop seam');
  assert.deepEqual(renderMusic(id).left, left, id + ': not deterministic');
  if (verbose) console.log('  ' + id + ' loop ' + secs.toFixed(2) + ' s');
}
assert.equal(renderSfx('nope'), null);
assert.equal(renderMusic('nope'), null);
console.log(
  'PASS: placeholder sounds (' +
    Object.keys(SFX).length +
    ' effects, ' +
    Object.keys(MUSIC).length +
    ' songs) are finite, clean and loop',
);

// ------------------------------------------------ mapping
{
  const base = { throttle: true, boosting: false, airborne: false, finished: false };
  let prev = 0;
  for (const r of [0, 0.25, 0.5, 0.75, 1, 1.2]) {
    const { rate } = engineParams({ ...base, speedRatio: r });
    assert.ok(rate > prev, 'engine pitch must rise with speed');
    prev = rate;
  }
  const idle = engineParams({ ...base, speedRatio: 0, throttle: false }),
    gas = engineParams({ ...base, speedRatio: 0 });
  assert.ok(gas.gain > idle.gain, 'throttle should be louder than idle');
  assert.ok(
    engineParams({ ...base, speedRatio: 0.8, boosting: true }).rate > engineParams({ ...base, speedRatio: 0.8 }).rate,
    'boost raises pitch',
  );
  assert.ok(
    engineParams({ ...base, speedRatio: 0.8, airborne: true }).gain < engineParams({ ...base, speedRatio: 0.8 }).gain,
    'airborne is quieter',
  );
  {
    const run = (st, input, seconds) => {
      let o;
      for (let t = 0; t < seconds; t += 1 / 60) o = playerEngine(st, { ...base, ...input }, 1 / 60);
      return o;
    };
    const st = newEngineRev();
    const idle = run(st, { speedRatio: 0, throttle: false }, 1);
    const blip = run(st, { speedRatio: 0, throttle: true }, 0.15);
    assert.ok(blip.rate > idle.rate + 0.25, 'a stab of the gas at a standstill revs the engine within 0.15 s');
    assert.ok(blip.cutoff > idle.cutoff * 1.8 && blip.gain > idle.gain, 'and it opens up: brighter and louder');
    const flat = run(st, { speedRatio: 1, throttle: true }, 2);
    const lift = run(st, { speedRatio: 1, throttle: false }, 0.3);
    assert.ok(lift.rate < flat.rate - 0.2, 'lifting off at full speed drops the revs at once, before the kart slows');
    assert.ok(lift.gain < flat.gain && lift.cutoff < flat.cutoff, 'and coasting is softer and muffled');
    assert.ok(flat.rate < 1.75 && idle.rate >= 0.55, 'pitch stays in a sane range');
    console.log("PASS: the player's engine revs up and down with the throttle");
  }
  {
    const near = (a, b, tol, msg) =>
      assert.ok(Math.abs(a - b) <= tol, msg + ' (' + a.toFixed(3) + ' vs ' + b.toFixed(3) + ')');
    const mix = (st, input, seconds, age0 = null) => {
      let o,
        age = age0;
      for (let t = 0; t < seconds; t += 1 / 60) {
        o = playerEngineMix(st, { ...base, ...input }, 1 / 60, age);
        if (age !== null) age += 1 / 60;
      }
      return o;
    };
    const st = newEngineRev();
    const rest = mix(st, { speedRatio: 0, throttle: false }, 1);
    assert.ok(rest.idleGain > 0.3 && rest.runGain < 0.01, 'at rest only the idle loop is heard');
    near(rest.idleRate, 1, 0.02, 'the idle loop plays as recorded at rest');
    assert.ok(
      revUpWanted(st, true, { finished: false, airborne: false }, 10),
      'a fresh press of the gas from idle plays the throttle-up',
    );
    assert.ok(!revUpWanted(st, true, { finished: false, airborne: false }, 0.3), 'not again straight away');
    assert.ok(!revUpWanted(st, false, { finished: false, airborne: false }, 10), 'not without the gas');
    // Run the throttle-up through: loops out of the way, then back at the recording's pitch.
    const s2 = newEngineRev();
    mix(s2, { speedRatio: 0, throttle: false }, 1);
    let age = 0,
      o;
    for (; age < REV_UP_FILE.settle - 0.05; age += 1 / 60) {
      o = playerEngineMix(s2, { ...base, speedRatio: Math.min(0.6, age * 0.5) }, 1 / 60, age);
      assert.ok(o.idleGain === 0 && o.runGain === 0, 'loops silent while the throttle-up plays');
      near(o.revUpGain, 1, 1e-9, 'throttle-up at full level until the handover');
    }
    for (; age < REV_UP_FILE.settle + REV_UP.crossfade; age += 1 / 60)
      o = playerEngineMix(s2, { ...base, speedRatio: 0.6 }, 1 / 60, age);
    near(revUpDuck(age), 1, 0.05, 'loops fully back after the handover');
    o = playerEngineMix(s2, { ...base, speedRatio: 0.6 }, 1 / 60, REV_UP_FILE.settle);
    near(o.runRate, 1, 0.04, 'the steady loop comes back in at the pitch the throttle-up ends on');
    near(
      revUpSpeed(REV_UP_FILE.peakAt - 1e-6),
      revUpSpeed(REV_UP_FILE.peakAt + 1e-6),
      0.002,
      'throttle-up curve is continuous',
    );
    near(revUpSpeed(0), IDLE_SPEED, 1e-9, 'throttle-up starts at idle');
    assert.ok(!revUpWanted(s2, true, { finished: false, airborne: false }, 10), 'no throttle-up from high revs');
    // Flat out: the steady loop alone; both loops always sound the same engine speed.
    const flat = mix(newEngineRev(), { speedRatio: 1, throttle: true }, 2);
    assert.ok(flat.runGain > 0.5 && flat.idleGain < 0.01, 'flat out only the steady loop is heard');
    assert.ok(flat.runRate > 1 && flat.runRate < 1.2, 'flat out sits just above the recording');
    for (const r of [0, 0.2, 0.4, 0.8, 1.1])
      near((engineSpeed(r) / IDLE_SPEED) * IDLE_SPEED, engineSpeed(r), 1e-9, 'pitch lock');
    const any = mix(newEngineRev(), { speedRatio: 0.3, throttle: true }, 0.2);
    near(any.idleRate * IDLE_SPEED, any.runRate, 1e-9, 'idle and steady loops are pitched to the same engine speed');
    const coast = mix(newEngineRev(), { speedRatio: 1, throttle: false }, 2);
    assert.ok(
      coast.runGain + coast.idleGain < flat.runGain && coast.cutoff < flat.cutoff,
      'coasting is softer and muffled',
    );
    console.log('PASS: three-part engine (idle, throttle-up, steady) crossfades at one pitch');
  }
  assert.ok(engineParams({ ...base, speedRatio: 0.8, finished: true }).gain < 0.2, 'finished karts wind down');
  assert.equal(
    engineParams({ ...base, speedRatio: 50 }).rate,
    engineParams({ ...base, speedRatio: 1.25 }).rate,
    'pitch is capped',
  );
}
{
  const L = { x: 0, z: 0, yaw: 0 }; // facing +z; the listener's right-hand side is -x
  assert.equal(spatial(L, 0, 0).gain, 1);
  assert.ok(spatial(L, 0, 20).gain < 1 && spatial(L, 0, 20).gain > spatial(L, 0, 50).gain, 'quieter with distance');
  assert.equal(spatial(L, 0, HEARING_RANGE + 10).gain, 0, 'inaudible out of range');
  assert.ok(spatial(L, -10, 5).pan > 0.3, 'source on the right pans right');
  assert.ok(spatial(L, 10, 5).pan < -0.3, 'source on the left pans left');
  assert.ok(Math.abs(spatial(L, 0, 30).pan) < 1e-9, 'straight ahead is centred');
  const turned = { x: 0, z: 0, yaw: Math.PI / 2 }; // facing +x; right-hand side is +z
  assert.ok(spatial(turned, 0, 10).pan > 0.3, 'pan follows the listener heading');
}
{
  const g = new Gate();
  assert.ok(g.allow('a', 0, 0.5));
  assert.ok(!g.allow('a', 0.2, 0.5));
  assert.ok(g.allow('b', 0.2, 0.5));
  assert.ok(g.allow('a', 0.6, 0.5));
  // Wall contact: the sim sends a scrape every 0.12 s while a kart is on a wall; only the first is the hit.
  const w = new WallContact();
  assert.ok(w.first(0, 10), 'first scrape is the hit');
  assert.ok(!w.first(0, 10.12) && !w.first(0, 10.24) && !w.first(0, 10.36), 'scrapes that follow are grinding');
  assert.ok(w.first(1, 10.2), 'another kart has its own contact');
  assert.ok(w.first(0, 11), 'touching the wall again after a gap is a new hit');
  w.clear();
  assert.ok(w.first(0, 11.05), 'cleared between races');
  assert.ok(WALL_HIT_MIN > 0 && WALL_HIT_MIN < 0.5, 'a slow brush only scrapes');
  assert.ok(OWN_HEADROOM >= 4 && MAX_ONE_SHOTS >= 12, "the player's own sounds have room above the crowd limit");
  const d = new DriftTracker();
  assert.ok(!d.active(0, 1));
  d.mark(0, 1);
  assert.ok(d.active(0, 1.1));
  assert.ok(!d.active(0, 1.5));
  assert.ok(!d.active(1, 1.05));
  assert.ok(varyRate(0) < 1 && varyRate(1) > 1 && Math.abs(varyRate(0.5) - 1) < 1e-9);
}
console.log('PASS: engine pitch, spatial pan/falloff, gates');

// ------------------------------------------------ settings
{
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings('not json'), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings('42'), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings('{"master":5,"music":-2,"sfx":"loud","muted":"yes"}'), {
    ...DEFAULT_SETTINGS,
    master: 1,
    music: 0,
  });
  assert.deepEqual(
    parseSettings('{"musicOn":false}'),
    { ...DEFAULT_SETTINGS, musicOn: false },
    'music switch remembered',
  );
  assert.equal(parseSettings('{"master":.5}').sfxOn, true, 'settings saved before the switches existed default to on');
  const mem = {};
  const store = {
    getItem: (k) => mem[k] ?? null,
    setItem: (k, v) => {
      mem[k] = v;
    },
  };
  saveSettings(
    {
      master: 0.3,
      music: 0.2,
      sfx: 0.1,
      muted: true,
      musicOn: false,
      sfxOn: true,
      reg: 0.4,
      regOn: false,
      clean: true,
    },
    store,
  );
  assert.ok(mem[SETTINGS_KEY]);
  assert.deepEqual(loadSettings(store), {
    master: 0.3,
    music: 0.2,
    sfx: 0.1,
    muted: false,
    musicOn: false,
    sfxOn: true,
    reg: 0.4,
    regOn: false,
    clean: true,
  });
  assert.equal(parseSettings('{"muted":true}').muted, false, 'a race mute is never loaded back on the next visit');
  const muted = { ...DEFAULT_SETTINGS, muted: true };
  assert.ok(!switchOn(muted, 'musicOn') && !switchOn(muted, 'sfxOn'), 'muted: both pre-race switches show off');
  assert.deepEqual(
    flipSwitch(muted, 'musicOn'),
    { muted: false, musicOn: true, sfxOn: false },
    'Music switch lifts the mute, effects stay off',
  );
  assert.deepEqual(flipSwitch(DEFAULT_SETTINGS, 'sfxOn'), { sfxOn: false }, 'not muted: a plain flip');
  assert.ok(switchOn(DEFAULT_SETTINGS, 'musicOn'));
  assert.deepEqual(
    parseSettings('{"master":0.5}'),
    { ...DEFAULT_SETTINGS, master: 0.5 },
    'settings saved before the commentator existed: Reg on, not clean',
  );
  const broken = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(loadSettings(broken), DEFAULT_SETTINGS);
  saveSettings(DEFAULT_SETTINGS, broken); // must not throw
}
console.log('PASS: saved volume settings');

// ------------------------------------------------ file scanner
{
  const root = mkdtempSync(join(tmpdir(), 'suikart-audio-'));
  try {
    mkdirSync(join(root, 'public/audio/sfx'), { recursive: true });
    mkdirSync(join(root, 'public/audio/music'), { recursive: true });
    writeFileSync(join(root, 'public/audio/sfx/turbo.mp3'), 'x');
    writeFileSync(join(root, 'public/audio/sfx/impact.wav'), 'x');
    writeFileSync(join(root, 'public/audio/sfx/impact.mp3'), 'x');
    writeFileSync(join(root, 'public/audio/sfx/notes.txt'), 'x');
    writeFileSync(join(root, 'public/audio/music/music-coral-city.ogg'), 'x');
    const r = scanAudio(root);
    assert.equal(r.manifest.sfx.turbo, 'sfx/turbo.mp3');
    assert.equal(r.manifest.music['music-coral-city'], 'music/music-coral-city.ogg');
    // Each listed file has a version from its contents: same bytes, same number (the game keeps sounds by it).
    assert.equal(r.manifest.versions['sfx/turbo.mp3'], r.manifest.versions['music/music-coral-city.ogg']);
    assert.deepEqual(Object.keys(r.manifest.versions).sort(), [
      'music/music-coral-city.ogg',
      'sfx/impact.mp3',
      'sfx/turbo.mp3',
    ]);
    assert.deepEqual(r.duplicates, ['sfx/impact']);
    assert.deepEqual(r.ignored, ['sfx/notes.txt']);
    assert.equal(scanAudio(join(root, 'nothing-here')).files.length, 0, 'a missing folder is fine');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
console.log('PASS: audio file scanner');

// ------------------------------------------------ hazard naming against real races
// Run real AI races and check the classifier names what the sim actually hit.
for (const [trackId, track] of Object.entries(TRACKS)) {
  const kinds = {},
    tally = (k) => {
      kinds[k] = (kinds[k] || 0) + 1;
    };
  let stuck = 0,
    stuckAsUrchin = 0,
    slick = 0,
    impacts = 0;
  for (const seed of [3]) {
    const race = createRace({ seed, track, kartIds: KART_IDS, difficulty: 'hard', drivers: KART_IDS.map(() => 'ai') });
    while (!race.finished && race.tick < 60 * 150) {
      for (const e of stepRace(race)) {
        const k = race.karts[e.kart];
        const hit = () =>
          classifyImpact(
            race.track,
            race.tick,
            k.pos.x,
            k.pos.z,
            KART_RADIUS,
            { y: k.pos.y, route: k.route },
            wakeClock(race),
          );
        if (e.type === 'impact') {
          impacts++;
          tally(hit() ?? 'none');
        }
        // intensity 1 = a hazard stuck to the kart (urchin); 0 = a sticky surface (goo)
        if (e.type === 'stuck' && e.intensity >= 1) {
          stuck++;
          if (hit() === 'urchin') stuckAsUrchin++;
        }
        if (e.type === 'slick') slick++;
      }
    }
  }
  if (verbose) console.log('  ' + trackId + ': ' + impacts + ' impacts', kinds, 'stuck', stuck, 'slick', slick);
  assert.equal(stuckAsUrchin, stuck, trackId + ': every urchin sting must be recognised as an urchin');
  const named = Object.entries(kinds)
    .filter(([k]) => k !== 'none' && k !== 'obstacle')
    .reduce((a, [, n]) => a + n, 0);
  const hazardNames = new Set(track.hazards.map((h) => h.kind));
  for (const k of Object.keys(kinds))
    assert.ok(k === 'none' || k === 'obstacle' || hazardNames.has(k), trackId + ': classifier invented "' + k + '"');
  if (verbose) console.log('  ' + trackId + ': ' + named + ' hazard hits named');
}
console.log('PASS: hazard hits are named correctly in real AI races');

// ------------------------------------------------ hazards that are only there part of the time
{
  // An icicle (the sim's geyser) only counts while it stands in the road: a kart bumped beside its slot while it
  // still hangs from the arch has not hit an icicle.
  const g = SNOFI.GEYSERS[0],
    hz = SNOFI_TRACK.hazards.find((h) => h.id === g.id);
  const solidTick = SNOFI.GEYSER_FALL_TICKS - g.phase + 5,
    hangingTick = solidTick + SNOFI.GEYSER_ON_TICKS + 20;
  assert.equal(SNOFI.geyserPhase(g, solidTick), 2);
  assert.equal(SNOFI.geyserPhase(g, hangingTick), 0);
  const at = (t) => {
    const p = hz.positionAt(t);
    return [p.x + hz.radius + KART_RADIUS, p.z, p.y];
  };
  const [sx, sz, sy] = at(solidTick),
    [hx, hz2, hy] = at(hangingTick);
  assert.equal(
    classifyImpact(SNOFI_TRACK, solidTick, sx, sz, KART_RADIUS, { y: sy, route: 0 }),
    'geyser',
    'a standing icicle is named',
  );
  assert.equal(
    classifyImpact(SNOFI_TRACK, hangingTick, hx, hz2, KART_RADIUS, { y: hy, route: 0 }),
    null,
    'a hanging icicle is not',
  );
  assert.equal(
    classifyImpact(SNOFI_TRACK, solidTick, sx, sz, KART_RADIUS, { y: sy + 20, route: 0 }),
    null,
    'nor one on another level',
  );
  assert.equal(
    classifyImpact(SNOFI_TRACK, solidTick, sx, sz, KART_RADIUS, { y: sy, route: 1 }),
    null,
    'nor one on another route',
  );
  // The Yeti's foot only exists once he is awake, and only while it is planted or swinging over the road.
  const st = SNOFI.YETI_ROAD_STEPS[0],
    foot = SNOFI_TRACK.hazards.find((h) => h.id === 'yeti-foot-' + st.index);
  const down = SNOFI.YETI.wakeTicks + st.land + 3,
    fx = st.x + foot.radius + KART_RADIUS;
  assert.equal(
    classifyImpact(SNOFI_TRACK, 0, fx, st.z, KART_RADIUS, { y: st.road.y, route: 0 }, down),
    'yeti-foot',
    'a planted foot is named',
  );
  assert.equal(
    classifyImpact(SNOFI_TRACK, 0, fx, st.z, KART_RADIUS, { y: st.road.y, route: 0 }, -1),
    null,
    'no foot while he sleeps',
  );
  // (as it lifts it swings on over the road: still his foot; once it has come down off the road, nothing there)
  const lifted = SNOFI.yetiSwingFoot(st.side, down + st.plant + 5);
  assert.equal(
    classifyImpact(
      SNOFI_TRACK,
      0,
      lifted.x + foot.radius + KART_RADIUS,
      lifted.z,
      KART_RADIUS,
      { y: st.road.y, route: 0 },
      down + st.plant + 5,
    ),
    'yeti-foot',
    'a swinging foot is named',
  );
  const away = SNOFI.YETI.wakeTicks + SNOFI.YETI_STEPS[st.index + 2].land + 10;
  assert.equal(
    classifyImpact(SNOFI_TRACK, 0, fx, st.z, KART_RADIUS, { y: st.road.y, route: 0 }, away),
    null,
    'no foot once it has lifted and gone',
  );
}
console.log("PASS: icicles and the Yeti's feet are only named while they are really there");

// ------------------------------------------------ sounds the track makes by itself
{
  // Icicles: each of the six lands once per period, exactly on the tick it turns solid, at its hazard's position.
  const period = SNOFI.GEYSER_PERIOD_TICKS,
    falls = [];
  for (let t = 1000; t < 1000 + period; t++)
    for (const s of worldSoundsAt('snofi', t, -1, -1)) {
      assert.equal(s.sfx, 'snofi-icicle-fall', 'nothing but icicles while the Yeti sleeps');
      const hit = SNOFI_TRACK.hazards
        .filter((h) => h.kind === 'geyser')
        .find((h) => {
          const p = h.positionAt(t);
          return Math.hypot(p.x - s.x, p.z - s.z) < 0.01 && h.solidAt(t) && !h.solidAt(t - 1);
        });
      assert.ok(hit, 'an icicle sound at tick ' + t + ' with no icicle landing there');
      falls.push(hit.id);
    }
  assert.deepEqual(falls.sort(), SNOFI.GEYSERS.map((g) => g.id).sort(), 'each icicle lands once a period');
  // The Yeti: silent while he sleeps and gets up; one thud per footstep of his walk, where that foot lands;
  // silent again while he stands; and nothing repeats while his clock is stopped.
  const steps = [];
  for (let w = 0; w < SNOFI.YETI.wakeTicks + SNOFI.YETI_WALK_TICKS + 600; w++)
    for (const s of worldSoundsAt('snofi', 0, w, w - 1)) if (s.sfx === 'snofi-yeti-stomp') steps.push({ w, s });
  assert.ok(
    steps.every((x) => x.w >= SNOFI.YETI.wakeTicks),
    'no footsteps while he gets up',
  );
  assert.equal(
    steps.length,
    SNOFI.YETI_STEPS.length - 1,
    'one thud per footstep of the walk (his first foot is already down)',
  );
  assert.ok(
    steps.every((x) =>
      SNOFI.YETI_STEPS.some((st) => st.x === x.s.x && st.z === x.s.z && SNOFI.yetiWalkTick(x.w) === st.land),
    ),
    'each thud is where and when a foot lands',
  );
  const road = steps.filter((x) => SNOFI.YETI_ROAD_STEPS.some((st) => st.x === x.s.x && st.z === x.s.z));
  assert.equal(road.length, SNOFI.YETI_ROAD_STEPS.length);
  assert.ok(
    road.every((x) => x.s.gain === 1 && x.s.range > steps.find((y) => y.s.gain < 1).s.range),
    'the stomps across the road are the loudest and carry furthest',
  );
  const landing = SNOFI.YETI.wakeTicks + SNOFI.YETI_STEPS[5].land;
  assert.equal(worldSoundsAt('snofi', 0, landing, landing - 1).filter((s) => s.sfx === 'snofi-yeti-stomp').length, 1);
  assert.equal(
    worldSoundsAt('snofi', 0, landing, landing).filter((s) => s.sfx === 'snofi-yeti-stomp').length,
    0,
    'a stopped clock does not repeat the step',
  );
  for (const s of [...steps.map((x) => x.s)]) assert.ok(TRACK_AUDIO.snofi.worldSfx.includes(s.sfx) && SFX[s.sfx]);
  assert.ok(TRACK_AUDIO.snofi.worldSfx.includes('snofi-icicle-fall'));
  assert.deepEqual(worldSoundsAt('coral', 500, -1, -1), [], 'a track with nothing of its own is silent');
  // In a real race the sleeper wakes and the storm breaks, so their sounds have something to follow.
  const race = createRace({
    seed: 3,
    track: SNOFI_TRACK,
    kartIds: KART_IDS,
    difficulty: 'hard',
    drivers: KART_IDS.map(() => 'ai'),
  });
  let woke = 0,
    storm = 0,
    scrapes = 0,
    slick = 0,
    stuckSurface = 0;
  while (!race.finished && race.tick < 60 * 400)
    for (const e of stepRace(race)) {
      if (e.type === 'wake') woke++;
      if (e.type === 'storm') storm++;
      if (e.type === 'scrape') scrapes++;
      if (e.type === 'slick') slick++;
      if (e.type === 'stuck' && e.intensity < 1) stuckSurface++;
    }
  assert.equal(woke, 0, 'no wake event: the Yeti is up from GO (his wake sound plays in the countdown)');
  assert.equal(storm, 1, 'the blizzard breaks once');
  if (verbose) console.log('  snofi: wall scrapes ' + scrapes + ', ice slides ' + slick + ', slush ' + stuckSurface);
}
console.log("PASS: icicle landings and the Yeti's footsteps follow the sim clock");

// ------------------------------------------------ bubble items and zone sounds
for (let id = 1; id < ITEM_NAMES.length; id++)
  assert.ok(SFX[itemHitSfx(id)], 'item ' + id + ': hit sound is not in the catalog');
assert.equal(itemHitSfx(ITEM_BUBBLE_TRAP), 'item-bubble-trap', 'a Bubble Trap catching a kart sounds like a bubble');
assert.equal(itemHitSfx(ITEM_BUBBLE_SHIELD), 'item-bubble-pop', 'a Bubble Shield burst is a bubble pop');
// The gravity hum follows the sim: karts are only ever "under the saucer" while its field is on, and an AI race
// does drive through it.
{
  // (2026-11-23: 150 s -> the whole race. With the Area Fifty-Fun hazards moved round, seed 3's first 150 s happened
  // to bring every kart through the Test Bay while the saucer was down.)
  const race = createRace({
    seed: 3,
    track: FIFTYFUN_TRACK,
    kartIds: KART_IDS,
    difficulty: 'hard',
    drivers: KART_IDS.map(() => 'ai'),
  });
  let inGravity = 0,
    inToxic = 0;
  while (!race.finished && race.tick < 60 * 400) {
    stepRace(race);
    for (const k of race.karts) {
      const kind = zoneKindUnder(race.track, k, race.tick);
      if (kind === 'gravity') {
        inGravity++;
        assert.ok(gravityActive(race.tick), 'gravity hum while the field is off (tick ' + race.tick + ')');
      }
      if (kind === 'toxic') inToxic++;
    }
  }
  assert.ok(inGravity > 0, 'no kart ever passed under the active gravity field in a full race');
  if (verbose)
    console.log('  fiftyfun: kart-ticks under the gravity field ' + inGravity + ', in the toxic spill ' + inToxic);
  assert.equal(
    zoneKindUnder(CORAL_CITY_TRACK, { pos: { x: 0, z: 0 }, progress: 0, route: 0, airborne: false }, 0),
    null,
    'a track without zones has none',
  );
}
console.log('PASS: bubble items sound like bubbles; the gravity hum follows the saucer');
