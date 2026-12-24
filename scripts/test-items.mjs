// Item system (shared/sim/items.ts + the item rules in race.ts). Design:
// Run: node --experimental-strip-types scripts/test-items.mjs [--verbose] [--balance] [--worth]
import assert from 'node:assert/strict';
import {
  createRace,
  stepRace,
  serializeRace,
  deserializeRace,
  KART_IDS,
  OVAL_TRACK,
  DRIFT_BOOST_POWER,
  KART_RADIUS,
  TICK_RATE,
  pickupShows,
  takesGold,
  ITEM_NONE,
  ITEM_TOW_HOOK,
  ITEM_BACKWASH,
  ITEM_JAMMER,
  ITEM_PHASE_SHIFT,
  ITEM_BUBBLE_TRAP,
  ITEM_BUBBLE_SHIELD,
  ITEM_SQUID_INK,
  ITEM_WHIRLPOOL,
  ITEM_COUNT,
  ITEM_NAMES,
  ITEM_ID_MASK,
  ITEM_FLAG_GOLD,
  ITEM_FLAG_HOLD,
  ITEM_HOLD_TICKS,
  ITEM_BEAT_TICKS,
  ITEM_LIST,
  ITEM_TUNING,
  goldFromPosition,
  GOLD_SCALE,
  MAX_DROPS,
  dropRadius,
  FX_TOWED,
  FX_IN_WASH,
  FX_JAMMED,
  FX_WHIRL,
  VR_SHIELD_DOUBLE,
  PICKUPS_PER_ROW,
  PICKUP_RESPAWN_SECONDS,
  PICKUP_REACH,
  PICKUP_FLY_HEIGHT,
  PICKUP_EDGE_MARGIN,
  pickupLaterals,
  pickupSlotFor,
  pickupItemAt,
  rowCycle,
  seedToState,
} from '../shared/sim/index.ts';
import { CORAL_CITY_TRACK } from '../shared/sim/tracks/coralCity.ts';
import { DOWNPOUR_TRACK } from '../shared/sim/tracks/downpourDrift.ts';
import { FIFTYFUN_TRACK } from '../shared/sim/tracks/areaFiftyFun.ts';
import { SNOFI_TRACK } from '../shared/sim/tracks/snoFiSummit.ts';
import { checkItemRows, ROW_RULES } from './item-row-rules.mjs';

const VERBOSE = process.argv.includes('--verbose');
const pass = (m) => console.log('PASS: ' + m);
const LEN = OVAL_TRACK.length;
const m = (metres) => metres / LEN;
/** Top speed of the Shell kart (neutral top-speed stat) on clean road. */
const CAP = 34 * 1.5;
const GAS = { steer: 0, throttle: true, brake: false, drift: false };
const USE = { ...GAS, item: true };
/** The numbers items play with. */
const IT = ITEM_TUNING;

// Fixture: the oval with no ramps, barrels or pads and one row of pickups at 0.15. The upper straight runs 0.112-0.388.
const ROW = 0.15;
const T = { ...OVAL_TRACK, ramps: [], obstacles: [], hazards: [], boostPads: [], itemRows: [{ progress: ROW }] };
const make = (n = 1, items = true, track = T) =>
  createRace({ seed: 42, track, kartIds: Array(n).fill('shell'), drivers: Array(n).fill('human'), items });

/** Put kart i at a progress/lateral, pointing down the road (optionally at a speed). */
function hold(race, i, progress, lateral = 0, speed) {
  const k = race.karts[i],
    t = race.track,
    p = t.sample(progress, lateral);
  k.pos.x = p.x;
  k.pos.y = p.y;
  k.pos.z = p.z;
  k.yaw = t.heading(progress);
  if (speed !== undefined) k.speed = speed;
  k.vel.x = Math.sin(k.yaw) * k.speed;
  k.vel.z = Math.cos(k.yaw) * k.speed;
  k.knock.x = 0;
  k.knock.z = 0;
  k.progress = progress;
  k.airborne = false;
}
/** Step with every kart re-held at fixed spots first; returns all events. `spots[i]` = [progress, lateral] or null (free). */
function run(race, ticks, spots, inputs) {
  const events = [];
  for (let t = 0; t < ticks; t++) {
    spots.forEach((s, i) => {
      if (s) hold(race, i, s[0], s[1] ?? 0);
    });
    events.push(...stepRace(race, typeof inputs === 'function' ? inputs(t) : inputs));
  }
  return events;
}
/**
 * Kart `i` uses its item: a tap (press one tick, let go) or a hold (stay on the button until it fires).
 * The other karts are on the gas. Returns the events.
 */
function use(race, i, spots, held = false) {
  const press = race.karts.map((_, j) => (j === i ? USE : GAS)),
    free = race.karts.map(() => GAS);
  return held
    ? run(race, ITEM_HOLD_TICKS, spots, press)
    : [...run(race, 1, spots, press), ...run(race, 1, spots, free)];
}
const has = (events, type, kart, intensity) =>
  events.some(
    (e) =>
      e.type === type &&
      (kart === undefined || e.kart === kart) &&
      (intensity === undefined || e.intensity === intensity),
  );
const give = (race, i, item, gold = 0) => {
  race.karts[i].item = item;
  race.karts[i].gold = gold;
};

// --------------------------------------------------------------- the beat
{
  assert.equal(ITEM_NAMES.length, ITEM_COUNT + 1);
  assert.equal(ITEM_LIST.length, ITEM_COUNT, 'the pickups flip through every item');
  const seed = seedToState('race-abc');
  const items = ITEM_LIST;
  for (let row = 0; row < 4; row++) {
    const cycle = rowCycle(seed, row);
    assert.deepEqual([...cycle].sort(), [...items].sort(), 'a row flips through every item, once each');
    assert.deepEqual(rowCycle(seedToState('race-abc'), row), cycle, 'same race id, same order');
    for (let beat = 0; beat < 2 * items.length; beat++) {
      const tick = beat * ITEM_BEAT_TICKS + 7;
      const shown = Array.from({ length: PICKUPS_PER_ROW }, (_, slot) => pickupItemAt(seed, row, slot, tick));
      assert.equal(new Set(shown).size, PICKUPS_PER_ROW, 'a row never shows the same item twice');
      // Steady through the beat, different on the next.
      assert.deepEqual(
        shown,
        Array.from({ length: PICKUPS_PER_ROW }, (_, slot) => pickupItemAt(seed, row, slot, tick + ITEM_BEAT_TICKS - 8)),
      );
      const next = Array.from({ length: PICKUPS_PER_ROW }, (_, slot) =>
        pickupItemAt(seed, row, slot, tick + ITEM_BEAT_TICKS),
      );
      assert.notDeepEqual(shown, next);
      assert.equal(
        new Set([...shown, ...next]).size,
        ITEM_COUNT,
        'every item is on show somewhere in the row within two beats',
      );
    }
    // One pickup, watched for a whole cycle, shows every item.
    assert.equal(new Set(items.map((_, b) => pickupItemAt(seed, row, 0, b * ITEM_BEAT_TICKS))).size, items.length);
  }
  const differs = [1, 2, 3, 4, 5, 6, 7, 8].some(
    (s) => JSON.stringify(rowCycle(seedToState(s), 0)) !== JSON.stringify(rowCycle(seed, 0)),
  );
  assert.ok(differs, 'other race ids flip in another order');
  // Slots: 0 = driver's left (+lateral), evenly spread, inside the edge margin, and every lateral of the road is within reach of one.
  const lats = pickupLaterals(6.5);
  assert.equal(lats.length, PICKUPS_PER_ROW);
  assert.ok(lats[0] > 0 && lats[PICKUPS_PER_ROW - 1] < 0 && Math.abs(lats[0] + lats[PICKUPS_PER_ROW - 1]) < 1e-9);
  assert.ok(Math.abs(lats[0] - (6.5 - PICKUP_EDGE_MARGIN)) < 1e-9);
  // of road, it takes the pickup it is closest to.
  const all = () => true;
  for (const half of [6.5, 7, 8, 10, 12, 14])
    for (let lat = -half; lat <= half; lat += 0.25) {
      const lats = pickupLaterals(half),
        slot = pickupSlotFor(lats, lat, all);
      assert.ok(slot >= 0, `road ${2 * half} m: a kart at ${lat} takes a pickup`);
      assert.ok(
        lats.every((l) => Math.abs(lat - lats[slot]) <= Math.abs(lat - l) + 1e-9),
        `road ${2 * half} m: at ${lat}, the closest one`,
      );
    }
  // Its own pickup taken: a neighbour it touches still counts, one across the road does not.
  {
    const lats = pickupLaterals(7);
    assert.equal(
      pickupSlotFor(lats, lats[1], (s) => s !== 1),
      Math.abs(lats[1] - lats[0]) <= PICKUP_REACH ? 0 : -1,
    );
    assert.equal(
      pickupSlotFor(lats, lats[0], (s) => s === 3),
      -1,
      'a pickup across the road is not taken',
    );
  }
  // A race starts with every pickup on the road and nothing dropped; a no-items race has none.
  const r = make();
  assert.deepEqual(r.pickups, [Array(PICKUPS_PER_ROW).fill({ back: 0 })]);
  assert.deepEqual(r.drops, []);
  assert.deepEqual(make(1, false).pickups, []);
  pass('the beat: pickups flip through every item in a seeded order, a row never repeats an item');
}

// --------------------------------------------------------------- items off
{
  // Mashing the item button in a no-items race changes nothing, and no kart ever picks anything up.
  const a = createRace({ seed: 5, track: T, kartIds: KART_IDS, drivers: ['human', 'ai', 'ai', 'ai', 'ai', 'ai'] });
  const b = createRace({ seed: 5, track: T, kartIds: KART_IDS, drivers: ['human', 'ai', 'ai', 'ai', 'ai', 'ai'] });
  assert.equal(a.items, false, 'items are off unless a race asks for them');
  for (let t = 0; t < 60 * 40; t++) {
    const inp = { steer: Math.sin(t / 37) * 0.6, throttle: true, brake: false, drift: t % 200 < 60 };
    stepRace(a, [inp]);
    stepRace(b, [{ ...inp, item: t % 7 < 3 }]);
  }
  assert.deepEqual(serializeRace(b), serializeRace(a));
  for (const k of b.karts) {
    assert.equal(k.item, ITEM_NONE);
    assert.deepEqual(
      [k.hold, k.tow, k.wash, k.jam, k.phase, k.shield, k.guard, k.inked, k.bubbled, k.vr, k.fx],
      Array(11).fill(0),
    );
  }
  assert.deepEqual(b.drops, []);
  pass('items off: the item button does nothing and the race is identical');
}

// ------------------------------------------------------- taking a pickup
{
  const LATS = pickupLaterals(T.halfWidthAt(ROW));
  const BACK = PICKUP_RESPAWN_SECONDS * TICK_RATE;
  /** Drive kart i over the row at a lateral (from 4 m before it). Returns {events, tick the pickup was taken on}. */
  const cross = (race, i, lateral) => {
    hold(race, i, ROW - m(4), lateral, 30);
    const others = race.karts.map((_, j) => (j === i ? null : [0.6 + j * 0.02]));
    const events = [];
    let at = 0;
    for (let t = 0; t < 20; t++) {
      const e = run(
        race,
        1,
        others,
        race.karts.map(() => GAS),
      );
      if (!at && has(e, 'itemPickup', i)) at = race.tick;
      events.push(...e);
    }
    return { events, at };
  };
  for (let slot = 0; slot < PICKUPS_PER_ROW; slot++) {
    const r = make();
    const c = cross(r, 0, LATS[slot]);
    const want = pickupShows(r, 0, slot, c.at);
    assert.equal(r.karts[0].item, want, `driving over pickup ${slot} gives the item it is showing`);
    assert.ok(has(c.events, 'itemPickup', 0, want));
    assert.equal(c.events.filter((e) => e.type === 'itemPickup').length, 1, 'one pickup per pass');
    assert.ok(r.pickups[0][slot].back > r.tick, 'the pickup is gone');
    assert.equal(r.pickups[0].filter((p) => p.back > 0).length, 1, 'only that one');
  }
  // What you get depends on when you get there: the same pickup a beat later gives the next item.
  {
    const early = make(),
      late = make();
    for (let t = 0; t < ITEM_BEAT_TICKS; t++) run(late, 1, [[0.6]], [GAS]);
    cross(early, 0, LATS[1]);
    cross(late, 0, LATS[1]);
    assert.notEqual(early.karts[0].item, late.karts[0].item, 'a beat later the same pickup gives another item');
    assert.equal(late.karts[0].item, pickupItemAt(late.itemSeed, 0, 1, ITEM_BEAT_TICKS + 5));
  }
  // First come, first served: the next kart over the same spot gets nothing; a kart beside it takes its own.
  const r = make(3);
  const c0 = cross(r, 0, LATS[1]);
  cross(r, 1, LATS[1]);
  assert.notEqual(r.karts[0].item, ITEM_NONE);
  assert.equal(r.karts[1].item, ITEM_NONE, 'a pickup that was taken gives the next kart nothing');
  cross(r, 2, LATS[3]);
  assert.notEqual(r.karts[2].item, ITEM_NONE, 'the pickups beside it are still there');
  // It comes back after 3 s, showing whatever the beat says by then.
  assert.equal(r.pickups[0][1].back, c0.at + BACK, `a taken pickup comes back ${PICKUP_RESPAWN_SECONDS} s later`);
  while (r.tick < c0.at + BACK - 1) run(r, 1, [[0.6], [0.62], [0.64]], [GAS, GAS, GAS]);
  assert.ok(r.pickups[0][1].back > 0, 'still gone one tick before');
  run(r, 2, [[0.6], [0.62], [0.64]], [GAS, GAS, GAS]);
  assert.equal(r.pickups[0][1].back, 0, 'it is back');
  const c1 = cross(r, 1, LATS[1]);
  assert.equal(r.karts[1].item, pickupShows(r, 0, 1, c1.at), 'and it can be taken again');
  // A kart already holding an item drives through: it keeps its item and the pickup stays for the others.
  const h = make(2);
  give(h, 0, ITEM_JAMMER);
  const evH = cross(h, 0, LATS[2]).events;
  assert.equal(h.karts[0].item, ITEM_JAMMER, 'a kart holding an item keeps it');
  assert.ok(!has(evH, 'itemPickup') && h.pickups[0][2].back === 0, 'and leaves the pickup on the road');
  cross(h, 1, LATS[2]);
  assert.notEqual(h.karts[1].item, ITEM_NONE);
  // Two karts side by side each take their own; a kart between two pickups takes the nearer one.
  const s = make(2);
  hold(s, 0, ROW - m(4), LATS[0], 30);
  hold(s, 1, ROW - m(4), LATS[3], 30);
  run(s, 20, [null, null], [GAS, GAS]);
  assert.ok(s.pickups[0][0].back > 0 && s.pickups[0][3].back > 0 && s.karts[0].item !== s.karts[1].item);
  const n = make();
  cross(n, 0, LATS[0] - 0.5 * (LATS[0] - LATS[1]) + 0.3);
  assert.ok(n.pickups[0][0].back > 0 && n.pickups[0][1].back === 0, 'between two pickups: the nearer one');
  // Flying over a row takes nothing. No-items race: nothing.
  const f = make();
  hold(f, 0, ROW - m(4), LATS[1], 30);
  f.karts[0].airborne = true;
  f.karts[0].pos.y = 3;
  f.karts[0].verticalSpeed = 6;
  for (let t = 0; t < 12; t++) stepRace(f, [GAS]);
  assert.equal(f.karts[0].item, ITEM_NONE, 'a kart flying over the row picks nothing up');
  assert.ok(f.pickups[0].every((p) => p.back === 0));
  // A low hop (a roller, a bounce on landing) passes through the pickup and takes it.
  const lo = make();
  hold(lo, 0, ROW - m(4), LATS[1], 30);
  lo.karts[0].airborne = true;
  lo.karts[0].pos.y += 0.4;
  lo.karts[0].verticalSpeed = 0.5;
  for (let t = 0; t < 12; t++) stepRace(lo, [GAS]);
  assert.ok(PICKUP_FLY_HEIGHT > 1.5, 'the fly height clears a low hop');
  assert.notEqual(lo.karts[0].item, ITEM_NONE, 'a kart hopping low through the row takes a pickup');
  const off = make(1, false);
  hold(off, 0, ROW - m(4), LATS[1], 30);
  run(off, 20, [null], [GAS]);
  assert.equal(off.karts[0].item, ITEM_NONE);
  pass(
    `pickups: first kart over one takes what it shows, it is gone for everyone, and it returns after ${PICKUP_RESPAWN_SECONDS} s`,
  );
}

// ------------------------------------------------------------ tap or hold
{
  const at = 0.24;
  // A tap fires when you let go; nothing happens while the button is down.
  const t = make();
  give(t, 0, ITEM_JAMMER);
  hold(t, 0, at, 0, CAP);
  let ev = run(t, 1, [[at]], [USE]);
  assert.ok(
    !has(ev, 'itemUse') && t.karts[0].item === ITEM_JAMMER && t.karts[0].hold === 1,
    'pressing starts the hold',
  );
  ev = run(t, 1, [[at]], [GAS]);
  assert.ok(has(ev, 'itemUse', 0, ITEM_JAMMER), 'letting go is a tap');
  assert.ok(Math.abs(t.karts[0].jam - IT.jamSeconds) < 0.05 && t.karts[0].hold === 0);
  // Staying on the button fires the second form after ITEM_HOLD_TICKS, once.
  const h = make();
  give(h, 0, ITEM_JAMMER);
  hold(h, 0, at, 0, CAP);
  ev = run(h, ITEM_HOLD_TICKS - 1, [[at]], [USE]);
  assert.ok(!has(ev, 'itemUse') && h.karts[0].hold === ITEM_HOLD_TICKS - 1);
  ev = run(h, 1, [[at]], [USE]);
  assert.ok(has(ev, 'itemUse', 0, ITEM_JAMMER | ITEM_FLAG_HOLD), 'holding uses the second form');
  assert.ok(Math.abs(h.karts[0].jam - IT.jamWideSeconds) < 0.05);
  // Still holding: the next item is not used until the button is let go and pressed again.
  give(h, 0, ITEM_PHASE_SHIFT);
  ev = run(h, 60, [[at]], [USE]);
  assert.ok(
    !has(ev, 'itemUse') && h.karts[0].item === ITEM_PHASE_SHIFT,
    'staying on the button does not use the next item',
  );
  run(h, 1, [[at]], [GAS]);
  ev = use(h, 0, [[at]]);
  assert.ok(has(ev, 'itemUse', 0, ITEM_PHASE_SHIFT), 'a fresh press does');
  // In the air: a tap is lost (the item stays); a hold waits for the ground.
  const a = make();
  give(a, 0, ITEM_JAMMER);
  hold(a, 0, at, 0, CAP);
  a.karts[0].airborne = true;
  a.karts[0].pos.y += 2;
  a.karts[0].verticalSpeed = 5;
  stepRace(a, [USE]);
  ev = stepRace(a, [GAS]);
  assert.ok(
    a.karts[0].airborne && !has(ev, 'itemUse') && a.karts[0].item === ITEM_JAMMER,
    'a tap in the air does nothing and keeps the item',
  );
  let fired = false,
    landed = false;
  for (let i = 0; i < 180 && !fired; i++) {
    const e = stepRace(a, [USE]);
    if (!a.karts[0].airborne) landed = true;
    if (has(e, 'itemUse', 0)) {
      fired = true;
      assert.ok(landed, 'not before it lands');
    }
  }
  assert.ok(fired, 'a held item fires once the kart is back on the ground');
  pass('tap or hold: letting go is a tap, staying on the button uses the second form, ground only');
}

// ------------------------------------------------------- catch-up (gold)
{
  const R = { ...T, itemRows: [{ progress: ROW }] };
  const six = createRace({ seed: 3, track: R, kartIds: KART_IDS, drivers: KART_IDS.map(() => 'human'), items: true });
  assert.equal(goldFromPosition(6), 4);
  assert.equal(goldFromPosition(2), 2);
  assert.equal(goldFromPosition(4), 3);
  six.karts.forEach((k, i) => {
    k.total = 1 - i * 0.01;
  });
  assert.deepEqual(
    six.karts.map((_, i) => takesGold(six, i)),
    [false, false, false, true, true, true],
    '4th to 6th of six take gold',
  );
  // The last kart drives over a pickup: its item is gold, and the event says so.
  const LATS = pickupLaterals(R.halfWidthAt(ROW));
  hold(six, 5, ROW - m(4), LATS[1], 30);
  const ev = run(
    six,
    20,
    [[0.6], [0.62], [0.64], [0.66], [0.68], null],
    six.karts.map(() => GAS),
  );
  six.karts.forEach((k, i) => {
    k.total = 1 - i * 0.01;
  });
  assert.equal(six.karts[5].gold, 1);
  assert.ok(
    ev.some(
      (e) =>
        e.type === 'itemPickup' &&
        e.kart === 5 &&
        e.intensity & ITEM_FLAG_GOLD &&
        (e.intensity & ITEM_ID_MASK) === six.karts[5].item,
    ),
  );
  // A gold item runs longer; using it clears the gold.
  const g = make(1);
  give(g, 0, ITEM_PHASE_SHIFT, 1);
  hold(g, 0, 0.24, 0, CAP);
  const e2 = use(g, 0, [[0.24]]);
  assert.ok(has(e2, 'itemUse', 0, ITEM_PHASE_SHIFT | ITEM_FLAG_GOLD));
  assert.ok(Math.abs(g.karts[0].phase - IT.phaseSeconds * GOLD_SCALE) < 0.05, 'gold Phase Shift lasts longer');
  assert.equal(g.karts[0].gold, 0);
  // The leader's item is plain.
  const lead = make(2);
  hold(lead, 0, ROW - m(4), LATS[1], 30);
  lead.karts[0].total = 1;
  lead.karts[1].total = 0;
  run(lead, 20, [null, [0.6]], [GAS, GAS]);
  assert.ok(lead.karts[0].item !== ITEM_NONE && lead.karts[0].gold === 0, 'the leader takes a plain item');
  pass('catch-up: the back half of the field takes gold items, and gold runs longer');
}

// ---------------------------------------------------------------- Tow Hook
{
  const front = 0.24,
    back = front - m(20);
  const r = make(2);
  hold(r, 0, back, 0, CAP);
  hold(r, 1, front, 0, CAP);
  give(r, 0, ITEM_TOW_HOOK);
  let ev = use(r, 0, [[back], [front]]);
  assert.ok(has(ev, 'itemUse', 0, ITEM_TOW_HOOK));
  assert.equal(r.karts[0].item, ITEM_NONE);
  assert.equal(r.karts[0].towTarget, 1);
  assert.ok(r.karts[0].tow > IT.towSeconds - 0.1);
  // While the line holds: the hooker runs above its normal top speed, the target below it.
  ev = [...ev, ...run(r, 60, [[back], [front]], [GAS, GAS])];
  assert.ok(r.karts[1].fx & FX_TOWED, 'the target is flagged as towed');
  assert.ok(has(ev, 'itemHit', 1, ITEM_TOW_HOOK), 'and hears about it once');
  assert.equal(ev.filter((e) => e.type === 'itemHit').length, 1);
  assert.ok(r.karts[0].speed > CAP * 1.1, `hooker pulled above top speed (${r.karts[0].speed.toFixed(1)} m/s)`);
  assert.ok(
    Math.abs(r.karts[1].speed / CAP - IT.towDragCap) < 0.02,
    `target drags at ${IT.towDragCap} (${(r.karts[1].speed / CAP).toFixed(3)})`,
  );
  assert.ok(!has(ev, 'towEnd'));
  // After its full time: slingshot at drift-boost power.
  ev = run(r, 65, [[back], [front]], [GAS, GAS]);
  assert.ok(has(ev, 'towEnd', 0, 1), 'the line ends with a slingshot');
  assert.equal(r.karts[0].tow, 0);
  assert.equal(r.karts[0].towTarget, -1);
  assert.equal(r.karts[1].fx & FX_TOWED, 0);

  // The slingshot itself (checked on the tick it fires).
  const s = make(2);
  hold(s, 0, back, 0, CAP);
  hold(s, 1, front, 0, CAP);
  give(s, 0, ITEM_TOW_HOOK);
  use(s, 0, [[back], [front]]);
  let fired = null;
  for (let t = 0; t < 200 && !fired; t++) {
    const e = run(s, 1, [[back], [front]], [GAS, GAS]);
    if (has(e, 'towEnd', 0)) fired = s.karts[0];
  }
  assert.ok(
    fired && fired.boost > IT.towSlingSeconds - 0.05 && fired.boostPower === DRIFT_BOOST_POWER,
    'slingshot = a short drift-power boost',
  );

  // The line snaps (no slingshot) when the gap passes the snap distance.
  const g = make(2);
  hold(g, 0, back, 0, CAP);
  hold(g, 1, front, 0, CAP);
  give(g, 0, ITEM_TOW_HOOK);
  use(g, 0, [[back], [front]]);
  ev = run(g, 3, [[front - m(IT.towSnap + 3)], [front]], [GAS, GAS]);
  assert.ok(has(ev, 'towEnd', 0, 0), 'line snaps past the snap distance');
  assert.equal(g.karts[0].boost, 0, 'a snapped line gives no slingshot');

  // No target in range, on another level, or a ghost: just the slingshot.
  for (const setup of ['alone', 'far', 'above', 'phased']) {
    const n = make(setup === 'alone' ? 1 : 2);
    hold(n, 0, back, 0, CAP);
    const spots = [[back]];
    if (setup !== 'alone') {
      const p = setup === 'far' ? back + m(IT.towRange + 5) : front;
      hold(n, 1, p, 0, CAP);
      spots.push(setup === 'above' ? null : [p]);
    }
    if (setup === 'above') n.karts[1].pos.y += 8;
    if (setup === 'phased') n.karts[1].phase = 2;
    give(n, 0, ITEM_TOW_HOOK);
    use(n, 0, spots);
    assert.equal(n.karts[0].tow, 0, setup + ': no line');
    assert.ok(
      n.karts[0].boost > IT.towSlingSeconds - 0.1 && n.karts[0].boostPower === DRIFT_BOOST_POWER,
      setup + ': slingshot only',
    );
  }
  // Hold: the long line reaches a kart the tap cannot, lasts a shorter time, and snaps further out.
  const l = make(2);
  const far = back + m(IT.towRange + 12);
  hold(l, 0, back, 0, CAP);
  hold(l, 1, far, 0, CAP);
  give(l, 0, ITEM_TOW_HOOK);
  ev = use(l, 0, [[back], [far]], true);
  assert.ok(has(ev, 'itemUse', 0, ITEM_TOW_HOOK | ITEM_FLAG_HOLD));
  assert.equal(l.karts[0].towTarget, 1, 'the long line reaches further');
  assert.ok(Math.abs(l.karts[0].tow - IT.towLongSeconds) < 0.05, 'and lasts a shorter time');
  ev = run(l, 3, [[back], [back + m(IT.towSnap + 10)]], [GAS, GAS]);
  assert.ok(!has(ev, 'towEnd'), "it holds past the short line's snap distance");
  ev = run(l, 3, [[back], [back + m(IT.towLongSnap + 4)]], [GAS, GAS]);
  assert.ok(has(ev, 'towEnd', 0, 0), 'and snaps past its own');
  // Target uses Phase Shift: the line snaps.
  const p = make(2);
  hold(p, 0, back, 0, CAP);
  hold(p, 1, front, 0, CAP);
  give(p, 0, ITEM_TOW_HOOK);
  give(p, 1, ITEM_PHASE_SHIFT);
  use(p, 0, [[back], [front]]);
  ev = [...use(p, 1, [[back], [front]]), ...run(p, 2, [[back], [front]], [GAS, GAS])];
  assert.ok(has(ev, 'towEnd', 0, 0), 'Phase Shift snaps a tow line');
  pass('Tow Hook: pulls the hooker, drags the target, slingshot at the end; hold for the long line');
}

// ---------------------------------------------------------------- Backwash
{
  const front = 0.24;
  /** Kart 0 uses Backwash (tap or hold) with kart 1 `behindM` back at `lateral`; where kart 1 settles. */
  const settle = (behindM, lateral, held = false) => {
    const r = make(2);
    const back = front - m(behindM);
    hold(r, 0, front, 0, CAP);
    hold(r, 1, back, lateral, CAP);
    give(r, 0, ITEM_BACKWASH);
    const ev = use(r, 0, [[front], [back, lateral]], held);
    const kick = r.karts[0].boost,
      wash = r.karts[0].wash;
    ev.push(...run(r, 100, [[front], [back, lateral]], [GAS, GAS]));
    return { ratio: r.karts[1].speed / CAP, flag: (r.karts[1].fx & FX_IN_WASH) !== 0, kick, wash, ev };
  };
  // Tap: the burst, short and wide.
  const inside = settle(10, 0);
  assert.ok(inside.flag);
  assert.ok(
    Math.abs(inside.ratio - IT.washCap) < 0.02,
    `a kart in the water is capped at ${IT.washCap} (${inside.ratio.toFixed(3)})`,
  );
  assert.equal(inside.kick, 0, 'no kick when someone is in the water');
  assert.ok(Math.abs(inside.wash - IT.washSeconds) < 0.05);
  assert.ok(has(inside.ev, 'itemHit', 1, ITEM_BACKWASH));
  const wide = settle(10, IT.washLongHalfWidth + 1.2);
  assert.ok(wide.flag, 'the burst is wide: a kart a lane across is caught');
  const beside = settle(10, IT.washHalfWidth + 1);
  assert.ok(!beside.flag && beside.ratio > 0.98, 'a kart that pulls right out of line is free');
  assert.ok(beside.kick > IT.washKickSeconds - 0.05, 'nobody in the water: a short kick');
  const far = settle(IT.washLength + 4, 0);
  assert.ok(!far.flag && far.ratio > 0.98, 'the burst is short');
  // Hold: the trail, long and narrow.
  const trail = settle(IT.washLength + 4, 0, true);
  assert.ok(trail.flag, 'the trail reaches further back');
  assert.ok(Math.abs(trail.wash - IT.washLongSeconds) < 0.05, 'and lasts longer');
  const trailSide = settle(10, IT.washLongHalfWidth + 1.2, true);
  assert.ok(!trailSide.flag, 'but it is narrow');
  // The water is gone after its time.
  const r = make(2);
  hold(r, 0, front, 0, CAP);
  hold(r, 1, front - m(10), 0, CAP);
  give(r, 0, ITEM_BACKWASH);
  use(r, 0, [[front], [front - m(10)]]);
  run(r, Math.round(IT.washSeconds * 60) + 2, [[front], [front - m(10)]], [GAS, GAS]);
  assert.equal(r.karts[0].wash, 0);
  assert.equal(r.karts[1].fx & FX_IN_WASH, 0);
  // A Tow Hook attached to the washing kart snaps once its owner is in the water.
  const t = make(2);
  const back = front - m(12);
  hold(t, 0, front, 0, CAP);
  hold(t, 1, back, 0, CAP);
  give(t, 1, ITEM_TOW_HOOK);
  give(t, 0, ITEM_BACKWASH);
  use(t, 1, [[front], [back]]);
  assert.equal(t.karts[1].towTarget, 0);
  const ev = [...use(t, 0, [[front], [back]]), ...run(t, 2, [[front], [back]], [GAS, GAS])];
  assert.ok(has(ev, 'towEnd', 1, 0), 'Backwash snaps a tow line');
  assert.equal(t.karts[1].tow, 0);
  // A ghost is not slowed.
  const g = make(2);
  hold(g, 0, front, 0, CAP);
  hold(g, 1, back, 0, CAP);
  give(g, 0, ITEM_BACKWASH);
  g.karts[1].phase = 3;
  use(g, 0, [[front], [back]]);
  run(g, 30, [[front], [back]], [GAS, GAS]);
  assert.equal(g.karts[1].fx & FX_IN_WASH, 0, 'Phase Shift ignores the water');
  pass('Backwash: tap for a short wide burst, hold for a long narrow trail; slows karts in it, snaps a tow line');
}

// ------------------------------------------------------------------ Jammer
{
  const PAD = { start: 0.3, end: 0.31, lateralMin: -6.5, lateralMax: 6.5 };
  const TP = { ...T, boostPads: [PAD] };
  const at = 0.2,
    near = at - m(10),
    mid = at - m(IT.jamRadius + 6),
    farAway = at - m(IT.jamWideRadius + 6);
  const spots = [[at], [near], [mid], [farAway]];
  const r = make(4);
  spots.forEach((s, i) => hold(r, i, s[0], 0, CAP));
  give(r, 0, ITEM_JAMMER);
  let ev = use(r, 0, spots);
  for (const k of r.karts) k.boost = 1;
  ev.push(
    ...run(
      r,
      1,
      spots,
      r.karts.map(() => GAS),
    ),
  );
  assert.ok(r.karts[1].fx & FX_JAMMED);
  assert.ok(has(ev, 'itemHit', 1, ITEM_JAMMER));
  assert.equal(r.karts[1].boost, 0, 'a running boost is cut off');
  assert.equal(r.karts[2].fx & FX_JAMMED, 0, 'out of range: not jammed');
  assert.ok(r.karts[2].boost > 0.9);
  assert.equal(r.karts[0].fx, 0, 'the jammer does not jam itself');
  assert.ok(r.karts[0].boost > 0.9);
  // No drift boost while jammed.
  r.karts[1].charge = 1.5;
  r.karts[2].charge = 1.5;
  ev = run(
    r,
    1,
    spots,
    r.karts.map(() => GAS),
  );
  assert.ok(
    !has(ev, 'driftBoost', 1) && r.karts[1].boost === 0 && r.karts[1].charge === 0,
    'no drift boost while jammed',
  );
  assert.ok(has(ev, 'driftBoost', 2), 'karts out of range still get theirs');
  // No double-tap turbo while jammed (and it is not used up).
  r.karts[1].tapWindow = 0.2;
  r.karts[1].prevThrottle = false;
  r.karts[1].nitro = 0;
  ev = run(
    r,
    1,
    spots,
    r.karts.map(() => GAS),
  );
  assert.ok(!has(ev, 'manualBoost', 1) && r.karts[1].nitro === 0, 'no turbo while jammed, and it stays ready');
  // No pad boost while jammed: kart 1 drives over the pad next to the jammer.
  const p = make(2, true, TP);
  hold(p, 0, PAD.start - m(5), 3, CAP);
  p.karts[0].jam = 3;
  hold(p, 1, PAD.start - m(8), -3, 40);
  ev = run(p, 30, [[PAD.start - m(5), 3], null], [GAS, GAS]);
  assert.ok(p.karts[1].progress > PAD.end, 'kart 1 crossed the pad');
  assert.ok(!has(ev, 'padBoost', 1) && p.karts[1].boost === 0, 'no pad boost while jammed');
  // Jam over: boosts work again.
  run(
    r,
    Math.round(IT.jamSeconds * 60) + 2,
    spots,
    r.karts.map(() => GAS),
  );
  assert.equal(r.karts[0].jam, 0);
  assert.equal(r.karts[1].fx & FX_JAMMED, 0);
  // Hold: the wide pulse reaches the middle kart, not the far one, and is over sooner.
  const w = make(4);
  spots.forEach((s, i) => hold(w, i, s[0], 0, CAP));
  give(w, 0, ITEM_JAMMER);
  use(w, 0, spots, true);
  run(
    w,
    2,
    spots,
    w.karts.map(() => GAS),
  );
  assert.ok(w.karts[1].fx & FX_JAMMED && w.karts[2].fx & FX_JAMMED, 'the wide pulse reaches further');
  assert.equal(w.karts[3].fx & FX_JAMMED, 0);
  assert.ok(w.karts[0].jam < IT.jamWideSeconds && IT.jamWideSeconds < IT.jamSeconds);
  run(
    w,
    Math.round(IT.jamWideSeconds * 60) + 2,
    spots,
    w.karts.map(() => GAS),
  );
  assert.equal(w.karts[2].fx & FX_JAMMED, 0);
  // A ghost is not jammed.
  const g = make(2);
  hold(g, 0, at, 0, CAP);
  hold(g, 1, near, 0, CAP);
  give(g, 0, ITEM_JAMMER);
  g.karts[1].phase = 3;
  use(g, 0, [[at], [near]]);
  run(g, 5, [[at], [near]], [GAS, GAS]);
  assert.equal(g.karts[1].fx & FX_JAMMED, 0, 'Phase Shift ignores a Jammer');
  pass('Jammer: karts in range get no drift boost, turbo or pad boost; hold for a wide, shorter pulse');
}

// ------------------------------------------------------------- Phase Shift
{
  const hz = 0.25,
    hp = OVAL_TRACK.sample(hz, 0);
  const H = { ...T, hazards: [{ id: 'post', kind: 'test', radius: 2, positionAt: () => ({ x: hp.x, z: hp.z }) }] };
  const drive = (phased) => {
    const r = make(1, true, H);
    hold(r, 0, hz - m(14), 0, 30);
    if (phased) give(r, 0, ITEM_PHASE_SHIFT);
    const ev = [];
    for (let t = 0; t < 44; t++) ev.push(...stepRace(r, [t === 0 && phased ? USE : GAS]));
    return { ev, k: r.karts[0] };
  };
  const solid = drive(false),
    ghost = drive(true);
  assert.ok(has(solid.ev, 'impact', 0), 'a normal kart hits the hazard');
  assert.ok(
    !has(ghost.ev, 'impact', 0) && ghost.k.progress > hz + m(3) && ghost.k.speed >= 30,
    'a ghost drives straight through it',
  );
  assert.ok(ghost.k.phase > 0 && ghost.k.phase < IT.phaseSeconds);
  // Karts: a ghost passes through another kart.
  const bump = (phased) => {
    const r = make(2);
    hold(r, 0, 0.2, 0, 20);
    hold(r, 1, 0.2 + m(1), 0.5, 20);
    if (phased) r.karts[0].phase = 2;
    return has(stepRace(r, [GAS, GAS]), 'impact');
  };
  assert.ok(bump(false) && !bump(true), 'a ghost passes through other karts');
  // Walls still stop a ghost.
  const w = make(1);
  const rail = T.guardrailAt(0.2);
  hold(w, 0, 0.2, rail.max + 1, 20);
  w.karts[0].phase = 2;
  stepRace(w, [GAS]);
  const loc = T.nearest(w.karts[0].pos.x, w.karts[0].pos.z, 0.2);
  assert.ok(loc.lateral <= rail.max - KART_RADIUS + 1e-6, 'walls still stop a ghost');
  // It ends.
  const e = make(1);
  give(e, 0, ITEM_PHASE_SHIFT);
  use(e, 0, [[0.2]]);
  run(e, Math.round(IT.phaseSeconds * 60) + 3, [[0.2]], [GAS]);
  assert.equal(e.karts[0].phase, 0);
  // Hold: the dash, a shorter ghost with a boost.
  const d = make(1);
  give(d, 0, ITEM_PHASE_SHIFT);
  hold(d, 0, 0.2, 0, CAP);
  use(d, 0, [[0.2]], true);
  assert.ok(Math.abs(d.karts[0].phase - IT.phaseDashSeconds) < 0.05, 'the dash is a shorter ghost');
  assert.ok(d.karts[0].boost > IT.phaseDashBoost - 0.05 && d.karts[0].boostPower === DRIFT_BOOST_POWER, 'with a boost');
  pass('Phase Shift: through hazards and karts, not through walls; hold for the dash');
}

// ------------------------------------------------------------- Bubble Trap
{
  const at = 0.24;
  // Tap: dropped just behind, on the road, at the kart's own lateral.
  const r = make(2);
  hold(r, 0, at, 2, CAP);
  hold(r, 1, 0.6, 0, 0);
  give(r, 0, ITEM_BUBBLE_TRAP);
  let ev = use(r, 0, [[at, 2], [0.6]]);
  assert.ok(has(ev, 'itemUse', 0, ITEM_BUBBLE_TRAP));
  assert.equal(r.drops.length, 1);
  const d = r.drops[0];
  const where = T.nearest(d.x, d.z, at);
  assert.equal(d.kind, ITEM_BUBBLE_TRAP);
  assert.equal(d.owner, 0);
  assert.equal(d.live, d.born, 'a dropped bubble works at once');
  assert.ok(Math.abs(where.lateral - 2) < 0.05 && where.distance < 3, "it sits on the road in the kart's lane");
  const behind = (at - where.progress) * LEN;
  assert.ok(Math.abs(behind - IT.dropBehind) < 1.2, `dropped ${IT.dropBehind} m behind (${behind.toFixed(1)})`);
  assert.equal(d.until - d.live, IT.trapSeconds * TICK_RATE);
  // A kart that drives into it floats: slowed at once, no gas or steering for a while, and the bubble is gone.
  hold(r, 1, where.progress - m(8), 2, CAP);
  ev = [];
  let caught = 0,
    speedAt = 0;
  for (let t = 0; t < 30 && !caught; t++) {
    const e = run(r, 1, [[0.7], null], [GAS, GAS]);
    ev.push(...e);
    if (has(e, 'itemHit', 1, ITEM_BUBBLE_TRAP)) {
      caught = r.tick;
      speedAt = r.karts[1].speed;
    }
  }
  assert.ok(caught, 'a kart that drives into the bubble is caught');
  assert.equal(r.drops.length, 0, 'the bubble is used up');
  assert.ok(Math.abs(r.karts[1].bubbled - IT.trapFloat) < 0.05);
  assert.ok(
    speedAt < CAP * (IT.trapSlow + 0.03),
    `its speed is cut at once (${(speedAt / CAP).toFixed(2)} of top speed)`,
  );
  const yaw0 = r.karts[1].yaw;
  run(r, 20, [[0.7], null], [GAS, { steer: 1, throttle: true, brake: false, drift: false }]);
  assert.ok(r.karts[1].speed < speedAt, 'no gas while floating');
  assert.ok(Math.abs(r.karts[1].yaw - yaw0) < 0.05, 'and no steering');
  run(r, Math.round(IT.trapFloat * 60), [[0.7], null], [GAS, GAS]);
  assert.equal(r.karts[1].bubbled, 0, 'then it is free again');
  // A floating kart cannot use its item, and loses its drift charge and boost.
  const u = make(1);
  give(u, 0, ITEM_JAMMER);
  u.karts[0].bubbled = 1;
  hold(u, 0, at, 0, CAP);
  ev = use(u, 0, [[at]]);
  assert.ok(!has(ev, 'itemUse') && u.karts[0].item === ITEM_JAMMER, 'no item use while floating');
  // Hold: lobbed ahead; it lands after a moment and only then works.
  const l = make(2);
  hold(l, 0, at, -1, CAP);
  hold(l, 1, 0.6, 0, 0);
  give(l, 0, ITEM_BUBBLE_TRAP);
  ev = use(l, 0, [[at, -1], [0.6]], true);
  assert.ok(has(ev, 'itemUse', 0, ITEM_BUBBLE_TRAP | ITEM_FLAG_HOLD));
  const lob = l.drops[0],
    lw = T.nearest(lob.x, lob.z, at + m(30));
  assert.ok(
    Math.abs((lw.progress - at) * LEN - IT.lobAhead) < 1.2 && Math.abs(lw.lateral + 1) < 0.05,
    `lobbed ${IT.lobAhead} m ahead in the same lane`,
  );
  assert.equal(lob.live - lob.born, Math.round(IT.lobSeconds * TICK_RATE));
  assert.ok(Math.hypot(lob.ox - l.karts[0].pos.x, lob.oz - l.karts[0].pos.z) < 1.5, 'thrown from the kart');
  // Before it lands it catches nobody.
  hold(l, 1, lw.progress, -1, 0);
  ev = run(
    l,
    Math.round(IT.lobSeconds * TICK_RATE) - ITEM_HOLD_TICKS + ITEM_HOLD_TICKS - 2,
    [
      [at, -1],
      [lw.progress, -1],
    ],
    [GAS, { ...GAS, throttle: false }],
  );
  assert.ok(l.karts[1].bubbled === 0 || has(ev, 'dropLand'), 'a bubble in the air catches nobody');
  ev = [
    ...ev,
    ...run(
      l,
      6,
      [
        [at, -1],
        [lw.progress, -1],
      ],
      [GAS, { ...GAS, throttle: false }],
    ),
  ];
  assert.ok(has(ev, 'dropLand', 0, ITEM_BUBBLE_TRAP), 'it lands');
  assert.ok(l.karts[1].bubbled > 0, 'and catches the kart standing there');
  // Its owner is safe for a few seconds, then it catches them too.
  const o = make(1);
  hold(o, 0, at, 0, CAP);
  give(o, 0, ITEM_BUBBLE_TRAP);
  use(o, 0, [[at]]);
  const own = o.drops[0],
    op = T.nearest(own.x, own.z, at).progress;
  run(o, 30, [[op]], [GAS]);
  assert.ok(o.karts[0].bubbled === 0 && o.drops.length === 1, 'the owner is not caught straight away');
  run(o, Math.round(IT.dropOwnerImmune * 60), [[0.6]], [GAS]);
  run(o, 3, [[op]], [GAS]);
  assert.ok(o.karts[0].bubbled > 0, 'later it catches its owner like anyone else');
  // A ghost drives through and the bubble stays; a flying kart passes over it; it is gone after its time.
  const g = make(2);
  hold(g, 0, at, 0, CAP);
  give(g, 0, ITEM_BUBBLE_TRAP);
  use(g, 0, [[at], [0.6]]);
  const gp = T.nearest(g.drops[0].x, g.drops[0].z, at).progress;
  g.karts[1].phase = 2;
  run(g, 5, [[0.7], [gp]], [GAS, GAS]);
  assert.ok(g.karts[1].bubbled === 0 && g.drops.length === 1, 'a ghost drives through a bubble');
  g.karts[1].phase = 0;
  hold(g, 1, gp, 0, 20);
  g.karts[1].airborne = true;
  g.karts[1].pos.y += 3;
  g.karts[1].verticalSpeed = 4;
  stepRace(g, [GAS, GAS]);
  assert.ok(g.karts[1].bubbled === 0 && g.drops.length === 1, 'a kart in the air passes over it');
  run(g, IT.trapSeconds * TICK_RATE + 2, [[0.7], [0.72]], [GAS, GAS]);
  assert.equal(g.drops.length, 0, `a bubble is gone after ${IT.trapSeconds} s`);
  // Gold: a bigger bubble and a longer float.
  const b = make(2);
  hold(b, 0, at, 0, CAP);
  give(b, 0, ITEM_BUBBLE_TRAP, 1);
  use(b, 0, [[at], [0.6]]);
  assert.equal(b.drops[0].gold, 1);
  assert.ok(dropRadius(b.drops[0], IT) > dropRadius({ kind: ITEM_BUBBLE_TRAP, gold: 0 }, IT));
  const bp = T.nearest(b.drops[0].x, b.drops[0].z, at);
  run(b, 3, [[0.7], [bp.progress, IT.trapRadius + KART_RADIUS + 0.4]], [GAS, GAS]);
  assert.ok(
    Math.abs(b.karts[1].bubbled - IT.trapFloat * IT.trapGoldFloatScale) < 0.1,
    'gold catches a kart a plain bubble would miss, and holds it longer',
  );
  // No more than MAX_DROPS on the road: the oldest goes.
  const many = make(1);
  for (let i = 0; i < MAX_DROPS + 3; i++) {
    give(many, 0, ITEM_BUBBLE_TRAP);
    hold(many, 0, 0.13 + i * 0.012, 0, CAP);
    use(many, 0, [[0.13 + i * 0.012]]);
  }
  assert.equal(many.drops.length, MAX_DROPS);
  assert.ok(
    many.drops.every((x, i, a) => i === 0 || x.born > a[i - 1].born),
    'oldest first',
  );
  pass('Bubble Trap: tap to drop it behind, hold to lob it ahead; a kart that hits it floats with no control');
}

// ----------------------------------------------------------- Bubble Shield
{
  const front = 0.24,
    back = front - m(12);
  const shielded = () => {
    const r = make(2);
    hold(r, 0, back, 0, CAP);
    hold(r, 1, front, 0, CAP);
    r.karts[1].shield = 5;
    return r;
  };
  // Tap: the shield.
  const s = make(1);
  give(s, 0, ITEM_BUBBLE_SHIELD);
  hold(s, 0, front, 0, CAP);
  use(s, 0, [[front]]);
  assert.ok(Math.abs(s.karts[0].shield - IT.shieldSeconds) < 0.05 && !(s.karts[0].vr & VR_SHIELD_DOUBLE));
  run(s, IT.shieldSeconds * 60 + 2, [[front]], [GAS]);
  assert.equal(s.karts[0].shield, 0, 'it runs out');
  // It pops a Tow Hook: no line, the hooker only gets its slingshot.
  let r = shielded();
  give(r, 0, ITEM_TOW_HOOK);
  let ev = use(r, 0, [[back], [front]]);
  assert.ok(has(ev, 'shieldPop', 1, ITEM_TOW_HOOK), 'the shield pops');
  assert.ok(r.karts[0].tow === 0 && r.karts[0].boost > 0 && r.karts[1].shield === 0);
  assert.ok(Math.abs(r.karts[1].guard - IT.guardSeconds) < 0.05, 'and nothing can hit the kart for a moment');
  // Backwash, Jammer and Squid Ink.
  r = shielded();
  give(r, 1, ITEM_NONE);
  r.karts[1].shield = 0;
  r.karts[0].shield = 5;
  give(r, 1, ITEM_BACKWASH);
  ev = [...use(r, 1, [[back], [front]]), ...run(r, 20, [[back], [front]], [GAS, GAS])];
  assert.ok(
    has(ev, 'shieldPop', 0, ITEM_BACKWASH) && !(r.karts[0].fx & FX_IN_WASH) && !has(ev, 'itemHit', 0),
    'Backwash pops it and does not slow the kart',
  );
  run(r, Math.round(IT.guardSeconds * 60), [[back], [front]], [GAS, GAS]);
  assert.ok(r.karts[0].fx & FX_IN_WASH, 'once the moment is over the water still running does catch it');
  r = shielded();
  give(r, 0, ITEM_JAMMER);
  r.karts[1].boost = 1;
  ev = [...use(r, 0, [[back], [front]]), ...run(r, 3, [[back], [front]], [GAS, GAS])];
  assert.ok(
    has(ev, 'shieldPop', 1, ITEM_JAMMER) && !(r.karts[1].fx & FX_JAMMED) && r.karts[1].boost > 0,
    'a Jammer pops it and the boost keeps running',
  );
  r = shielded();
  give(r, 0, ITEM_SQUID_INK);
  ev = use(r, 0, [[back], [front]]);
  assert.ok(has(ev, 'shieldPop', 1, ITEM_SQUID_INK) && r.karts[1].inked === 0, 'Squid Ink pops it');
  // A Bubble Trap: both bubbles pop and the kart drives on.
  r = make(2);
  hold(r, 0, front, 0, CAP);
  give(r, 0, ITEM_BUBBLE_TRAP);
  use(r, 0, [[front], [0.6]]);
  const tp = T.nearest(r.drops[0].x, r.drops[0].z, front).progress;
  r.karts[1].shield = 5;
  ev = run(r, 3, [[0.7], [tp]], [GAS, GAS]);
  assert.ok(
    has(ev, 'shieldPop', 1, ITEM_BUBBLE_TRAP) && r.karts[1].bubbled === 0 && r.drops.length === 0,
    'a shield and a Bubble Trap pop each other',
  );
  // A moving hazard: the shield pops and the kart drives through.
  const hz = 0.25,
    hp = OVAL_TRACK.sample(hz, 0);
  const H = { ...T, hazards: [{ id: 'post', kind: 'test', radius: 2, positionAt: () => ({ x: hp.x, z: hp.z }) }] };
  const h = make(1, true, H);
  hold(h, 0, hz - m(12), 0, 30);
  h.karts[0].shield = 5;
  ev = [];
  for (let t = 0; t < 40; t++) ev.push(...stepRace(h, [GAS]));
  assert.ok(
    has(ev, 'shieldPop', 0, ITEM_NONE) && !has(ev, 'impact', 0) && h.karts[0].progress > hz + m(3),
    'the shield takes a hazard hit and the kart drives through',
  );
  assert.equal(h.karts[0].shield, 0);
  // Gold: two hits.
  const g = make(2);
  hold(g, 0, back, 0, CAP);
  hold(g, 1, front, 0, CAP);
  give(g, 1, ITEM_BUBBLE_SHIELD, 1);
  use(g, 1, [[back], [front]]);
  assert.ok(g.karts[1].vr & VR_SHIELD_DOUBLE);
  give(g, 0, ITEM_SQUID_INK);
  ev = use(g, 0, [[back], [front]]);
  assert.ok(
    has(ev, 'shieldPop', 1) && g.karts[1].shield > 0 && !(g.karts[1].vr & VR_SHIELD_DOUBLE),
    'a gold shield survives its first hit',
  );
  run(g, Math.round(IT.guardSeconds * 60) + 1, [[back], [front]], [GAS, GAS]);
  give(g, 0, ITEM_SQUID_INK);
  ev = use(g, 0, [[back], [front]]);
  assert.ok(has(ev, 'shieldPop', 1) && g.karts[1].shield === 0 && g.karts[1].inked === 0, 'and pops on its second');
  run(g, Math.round(IT.guardSeconds * 60) + 1, [[back], [front]], [GAS, GAS]);
  give(g, 0, ITEM_SQUID_INK);
  use(g, 0, [[back], [front]]);
  assert.ok(g.karts[1].inked > 0, 'the third gets through');
  // Hold: the burst shoves karts close by, pops bubbles close by, and reaches no further.
  const b = make(3);
  hold(b, 0, front, 0, CAP);
  hold(b, 1, front, 4, CAP);
  hold(b, 2, front - m(IT.burstRadius + 6), 0, CAP);
  give(b, 0, ITEM_BUBBLE_SHIELD);
  b.drops.push({
    kind: ITEM_BUBBLE_TRAP,
    x: b.karts[0].pos.x,
    y: b.karts[0].pos.y,
    z: b.karts[0].pos.z,
    ox: 0,
    oy: 0,
    oz: 0,
    owner: 0,
    born: b.tick,
    live: b.tick,
    until: b.tick + 9999,
    gold: 0,
  });
  ev = use(b, 0, [[front], [front, 4], [front - m(IT.burstRadius + 6)]], true);
  assert.ok(
    has(ev, 'itemUse', 0, ITEM_BUBBLE_SHIELD | ITEM_FLAG_HOLD) &&
      has(ev, 'itemHit', 1, ITEM_BUBBLE_SHIELD) &&
      !has(ev, 'itemHit', 2),
  );
  assert.ok(Math.hypot(b.karts[1].knock.x, b.karts[1].knock.z) > 5, 'a kart close by is shoved away');
  assert.ok(b.karts[1].speed < CAP && b.karts[2].speed >= CAP * 0.99);
  assert.equal(b.karts[0].shield, 0, 'the burst is not a shield');
  assert.equal(b.drops.length, 0, 'bubbles close by pop');
  pass('Bubble Shield: pops the next thing that hits you (items and hazards); gold takes two; hold for the burst');
}

// --------------------------------------------------------------- Squid Ink
{
  const at = 0.24;
  const spots = [[at], [at + m(30)], [at + m(IT.inkRange + 10)], [at - m(20)], [at - m(IT.inkBackRange + 10)]];
  const setup = () => {
    const r = make(5);
    spots.forEach((s, i) => hold(r, i, s[0], 0, CAP));
    give(r, 0, ITEM_SQUID_INK);
    return r;
  };
  // Tap: karts ahead within range.
  let r = setup();
  let ev = use(r, 0, spots);
  assert.ok(Math.abs(r.karts[1].inked - IT.inkSeconds) < 0.05, 'a kart ahead is inked');
  assert.ok(has(ev, 'itemHit', 1, ITEM_SQUID_INK));
  assert.deepEqual(
    [r.karts[0].inked, r.karts[2].inked, r.karts[3].inked, r.karts[4].inked],
    [0, 0, 0, 0],
    'not the user, not karts out of range, not karts behind',
  );
  assert.equal(r.karts[0].boost, 0, 'no kick when it hits someone');
  run(
    r,
    Math.round(IT.inkSeconds * 60) + 2,
    spots,
    r.karts.map(() => GAS),
  );
  assert.equal(r.karts[1].inked, 0, 'it wears off');
  // Ink does not touch a human's driving: only what they see (the screen effect is the client's job).
  r = setup();
  use(r, 0, spots);
  run(
    r,
    60,
    spots,
    r.karts.map(() => GAS),
  );
  assert.ok(r.karts[1].speed >= CAP * 0.99 && r.karts[1].fx === 0, 'the sim does not slow an inked human');
  // Hold: karts behind.
  r = setup();
  ev = use(r, 0, spots, true);
  assert.ok(r.karts[3].inked > 0 && has(ev, 'itemUse', 0, ITEM_SQUID_INK | ITEM_FLAG_HOLD));
  assert.deepEqual([r.karts[1].inked, r.karts[2].inked, r.karts[4].inked], [0, 0, 0]);
  // Nobody there: a short kick.
  const n = make(1);
  give(n, 0, ITEM_SQUID_INK);
  hold(n, 0, at, 0, CAP);
  use(n, 0, [[at]]);
  assert.ok(n.karts[0].boost > IT.washKickSeconds - 0.05, 'nobody to ink: a short kick');
  // A ghost is not inked. Gold reaches further.
  r = setup();
  r.karts[1].phase = 2;
  use(r, 0, spots);
  assert.equal(r.karts[1].inked, 0, 'Phase Shift ignores ink');
  r = setup();
  give(r, 0, ITEM_SQUID_INK, 1);
  use(r, 0, spots);
  assert.ok(r.karts[2].inked > IT.inkSeconds, 'gold ink reaches further and lasts longer');
  // A CPU cannot see either: inked, it wanders off its line and loses time.
  const lap = (inked) => {
    const c = createRace({ seed: 7, track: T, kartIds: ['shell'], drivers: ['ai'], difficulty: 'hard', items: true });
    hold(c, 0, 0.13, 0, CAP);
    const steer = [];
    for (let t = 0; t < 100; t++) {
      if (inked) c.karts[0].inked = 1;
      stepRace(c);
      steer.push(c.karts[0].steer);
    }
    return { p: c.karts[0].progress, steer };
  };
  const clear = lap(false),
    blind = lap(true);
  const wander = blind.steer.reduce((sum, v, i) => sum + Math.abs(v - clear.steer[i]), 0) / blind.steer.length;
  assert.ok(wander > 0.15, `an inked CPU wanders (steering off by ${wander.toFixed(2)} on average)`);
  assert.ok(blind.p < clear.p - m(2), `and loses ground (${((clear.p - blind.p) * LEN).toFixed(1)} m in 1.7 s)`);
  pass('Squid Ink: tap inks the karts ahead, hold the karts behind; CPUs wander, humans lose their view');
}

// --------------------------------------------------------------- Whirlpool
{
  const at = 0.24;
  const r = make(2);
  hold(r, 0, at, 0, CAP);
  hold(r, 1, 0.6, 0, 0);
  give(r, 0, ITEM_WHIRLPOOL);
  let ev = use(r, 0, [[at], [0.6]]);
  assert.ok(has(ev, 'itemUse', 0, ITEM_WHIRLPOOL));
  const d = r.drops[0],
    w = T.nearest(d.x, d.z, at);
  assert.equal(d.kind, ITEM_WHIRLPOOL);
  assert.equal(d.until - d.live, IT.whirlSeconds * TICK_RATE);
  // A kart driving past its centre line is dragged toward the centre and capped; one clear of it is not.
  const side = IT.whirlRadius - 2.5;
  hold(r, 1, w.progress - m(IT.whirlRadius + 6), side, CAP);
  let minLat = side,
    minRatio = 1,
    flagged = false;
  ev = [];
  for (let t = 0; t < 40; t++) {
    ev.push(...run(r, 1, [[0.7], null], [GAS, GAS]));
    const lat = T.nearest(r.karts[1].pos.x, r.karts[1].pos.z, r.karts[1].progress).lateral;
    if (r.karts[1].fx & FX_WHIRL) {
      flagged = true;
      minLat = Math.min(minLat, lat);
      minRatio = Math.min(minRatio, r.karts[1].speed / CAP);
    }
  }
  assert.ok(flagged && has(ev, 'itemHit', 1, ITEM_WHIRLPOOL), 'a kart in the whirlpool is caught');
  assert.ok(minLat < side - 0.8, `it is dragged toward the centre (${(side - minLat).toFixed(1)} m)`);
  assert.ok(minRatio < 0.97, `and slowed (${minRatio.toFixed(2)})`);
  assert.equal(r.karts[1].fx & FX_WHIRL, 0, 'free once it is out');
  assert.equal(r.drops.length, 1, 'the whirlpool stays for the next kart');
  const c = make(2);
  hold(c, 0, at, 0, CAP);
  give(c, 0, ITEM_WHIRLPOOL);
  use(c, 0, [[at], [0.6]]);
  const cw = T.nearest(c.drops[0].x, c.drops[0].z, at);
  hold(c, 1, cw.progress, 2, CAP);
  const capped = (() => {
    run(c, 90, [[0.7], [cw.progress, 2]], [GAS, GAS]);
    return c.karts[1].speed / CAP;
  })();
  const depth = 1 - Math.hypot(c.karts[1].pos.x - c.drops[0].x, c.karts[1].pos.z - c.drops[0].z) / IT.whirlRadius;
  const expect = IT.whirlRimCap + (IT.whirlCap - IT.whirlRimCap) * (1 - 2 / IT.whirlRadius);
  assert.ok(
    depth > 0.6 && Math.abs(capped - expect) < 0.05,
    `the deeper in, the slower: 2 m from the centre a kart settles near ${expect.toFixed(2)} of top speed (${capped.toFixed(3)})`,
  );
  const rim = cw.progress - m(IT.whirlRadius - 0.5);
  hold(c, 1, rim, 0, CAP);
  run(c, 90, [[0.7], [rim, 0]], [GAS, GAS]);
  assert.ok(
    c.karts[1].speed / CAP > IT.whirlRimCap - 0.06,
    `at the rim it costs little (${(c.karts[1].speed / CAP).toFixed(2)})`,
  );
  // A ghost is untouched; a shield pops; its owner is safe at first; it is gone after its time.
  c.karts[1].phase = 2;
  c.karts[1].speed = CAP;
  run(c, 3, [[0.7], [cw.progress, 2]], [GAS, GAS]);
  assert.equal(c.karts[1].fx & FX_WHIRL, 0, 'Phase Shift ignores a whirlpool');
  c.karts[1].phase = 0;
  c.karts[1].shield = 3;
  ev = run(c, 3, [[0.7], [cw.progress, 2]], [GAS, GAS]);
  assert.ok(has(ev, 'shieldPop', 1, ITEM_WHIRLPOOL) && !(c.karts[1].fx & FX_WHIRL), 'a shield pops on it');
  const o = make(1);
  hold(o, 0, at, 0, CAP);
  give(o, 0, ITEM_WHIRLPOOL);
  use(o, 0, [[at]]);
  const op = T.nearest(o.drops[0].x, o.drops[0].z, at).progress;
  run(o, 5, [[op]], [GAS]);
  assert.equal(o.karts[0].fx & FX_WHIRL, 0, 'its owner is safe at first');
  run(o, IT.whirlSeconds * TICK_RATE + 2, [[0.7]], [GAS]);
  assert.equal(o.drops.length, 0, `a whirlpool is gone after ${IT.whirlSeconds} s`);
  // Hold lobs it ahead; gold is bigger and stays longer.
  const l = make(1);
  hold(l, 0, at, 0, CAP);
  give(l, 0, ITEM_WHIRLPOOL, 1);
  use(l, 0, [[at]], true);
  const lw = T.nearest(l.drops[0].x, l.drops[0].z, at + m(30));
  assert.ok(Math.abs((lw.progress - at) * LEN - IT.lobAhead) < 1.2, 'hold lobs it ahead');
  assert.equal(l.drops[0].until - l.drops[0].live, IT.whirlSeconds * GOLD_SCALE * TICK_RATE);
  assert.ok(dropRadius(l.drops[0], IT) > IT.whirlRadius);
  pass('Whirlpool: drags karts to its centre and caps them; tap to drop, hold to lob');
}

// ------------------------------------------------------ one item at a time
// Owner, 2026-11-22: a kart one item has is left alone by every other item until it is free again (being bubbled
// and soaked straight after was too much). More of the same item still counts.
{
  const front = 0.24,
    back = front - m(10);
  // Floating in a bubble: another kart's water leaves it dry.
  const b = make(2);
  hold(b, 0, front, 0, CAP);
  hold(b, 1, back, 0, CAP);
  b.karts[1].bubbled = 2;
  give(b, 0, ITEM_BACKWASH);
  let ev = use(b, 0, [[front], [back]]);
  ev.push(...run(b, 30, [[front], [back]], [GAS, GAS]));
  assert.equal(b.karts[1].fx & FX_IN_WASH, 0, 'a kart floating in a bubble is not soaked');
  assert.ok(!has(ev, 'itemHit', 1, ITEM_BACKWASH));
  // Once the bubble is gone it can be soaked again.
  b.karts[1].bubbled = 0;
  b.karts[0].wash = IT.washSeconds;
  ev = run(b, 3, [[front], [back]], [GAS, GAS]);
  assert.ok(b.karts[1].fx & FX_IN_WASH, 'free again, the water catches it');
  assert.ok(has(ev, 'itemHit', 1, ITEM_BACKWASH));
  // Soaked: it drives through a Bubble Trap, which stays on the road for the next kart.
  const at = 0.3,
    t = make(3);
  hold(t, 0, at, 0, CAP);
  hold(t, 1, 0.6, 0, 0);
  hold(t, 2, 0.65, 0, 0);
  give(t, 0, ITEM_BUBBLE_TRAP);
  use(t, 0, [[at], [0.6], [0.65]]);
  const d = t.drops[0],
    where = T.nearest(d.x, d.z, at);
  let wetAtTrap = false;
  t.karts[2].wash = 10; // kart 2 throws water; kart 1 drives in it, then through the bubble
  for (let k = 0; k < 40; k++) {
    hold(t, 2, where.progress + m(6), where.lateral, CAP);
    if (k === 0) hold(t, 1, where.progress - m(4), where.lateral, CAP);
    ev = stepRace(t, [GAS, GAS, GAS]);
    assert.ok(!has(ev, 'itemHit', 1, ITEM_BUBBLE_TRAP), 'a soaked kart is not caught by a bubble');
    if (Math.hypot(t.karts[1].pos.x - d.x, t.karts[1].pos.z - d.z) < KART_RADIUS)
      wetAtTrap ||= (t.karts[1].fx & FX_IN_WASH) !== 0;
  }
  assert.ok(wetAtTrap, '(the test kart really was in the water as it went through the bubble)');
  assert.equal(t.karts[1].bubbled, 0);
  assert.equal(t.drops.filter((x) => x.kind === ITEM_BUBBLE_TRAP).length, 1, 'the bubble is still there');
  // Inked: a Jammer pulse leaves it alone; more ink still lands.
  const j = make(2);
  hold(j, 0, front, 0, CAP);
  hold(j, 1, front - m(8), 0, CAP);
  j.karts[1].inked = 2;
  give(j, 0, ITEM_JAMMER);
  use(j, 0, [[front], [front - m(8)]]);
  run(j, 3, [[front], [front - m(8)]], [GAS, GAS]);
  assert.equal(j.karts[1].fx & FX_JAMMED, 0, 'an inked kart is not jammed');
  const k2 = make(2);
  hold(k2, 0, front - m(8), 0, CAP);
  hold(k2, 1, front, 0, CAP);
  k2.karts[1].inked = 0.5;
  give(k2, 0, ITEM_SQUID_INK);
  ev = use(k2, 0, [[front - m(8)], [front]]);
  assert.ok(k2.karts[1].inked > 1, 'ink on an inked kart tops it up');
  // Jammed: a Tow Hook passes it over (here nobody else is ahead, so the hooker gets its slingshot).
  const w = make(2);
  hold(w, 0, front - m(20), 0, CAP);
  hold(w, 1, front, 0, CAP);
  w.karts[1].bubbled = 2;
  give(w, 0, ITEM_TOW_HOOK);
  use(w, 0, [[front - m(20)], [front]]);
  assert.equal(w.karts[0].towTarget, -1, 'a Tow Hook does not take a kart another item has');
  assert.ok(w.karts[0].boost > 0, 'no target: the slingshot');
  pass(
    'one item at a time: a kart one item has is passed by every other item until it is free; more of the same still counts',
  );
}

// ------------------------------------------- determinism, snapshots, a race
{
  const R = { ...OVAL_TRACK, itemRows: [{ progress: 0.2 }, { progress: 0.7 }] };
  const drivers = ['human', 'human', 'ai', 'ai', 'ai', 'ai'];
  const script = (seed) => {
    let s = seed >>> 0;
    const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    let hold = 0,
      cur = GAS;
    return () => {
      if (hold-- <= 0) {
        hold = Math.floor(next() * 40);
        cur = {
          steer: next() * 1.2 - 0.6,
          throttle: next() < 0.9,
          brake: next() < 0.05,
          drift: next() < 0.25,
          item: next() < 0.4,
        };
      }
      return cur;
    };
  };
  const play = (race, from, to, a, b, counts) => {
    for (let t = from; t < to; t++)
      for (const e of stepRace(race, [a(), b()])) if (counts) counts[e.type] = (counts[e.type] || 0) + 1;
  };
  {
    const counts = {};
    const one = createRace({ seed: 'items-1', track: R, kartIds: KART_IDS, drivers, items: true });
    const a1 = script(11),
      b1 = script(23);
    play(one, 0, 1500, a1, b1, counts);
    // Restore from a snapshot mid-race and keep going: must match the race that never stopped.
    const two = deserializeRace(JSON.parse(JSON.stringify(serializeRace(one))), R);
    assert.equal(two.items, true);
    assert.equal(two.itemSeed, one.itemSeed);
    const a2 = script(11),
      b2 = script(23);
    for (let t = 0; t < 1500; t++) {
      a2();
      b2();
    }
    play(one, 1500, 3600, a1, b1, counts);
    play(two, 1500, 3600, a2, b2);
    assert.deepEqual(serializeRace(two), serializeRace(one), 'a restored items race continues identically');
    assert.ok(
      counts.itemPickup > 6 && counts.itemUse > 6,
      `the script picked up and used items (${counts.itemPickup} pickups, ${counts.itemUse} uses)`,
    );
    assert.ok(counts.itemHit > 0, 'and items hit karts');
    if (VERBOSE) console.log('  events:', JSON.stringify(counts));
    // Same seed and inputs twice: identical.
    const again = createRace({ seed: 'items-1', track: R, kartIds: KART_IDS, drivers, items: true });
    play(again, 0, 3600, script(11), script(23));
    assert.deepEqual(serializeRace(again), serializeRace(one), 'an items race is deterministic');
  }
  // Old snapshots (no item fields) restore as a no-items race.
  const old = serializeRace(createRace({ seed: 1, track: R, kartIds: KART_IDS }));
  delete old.items;
  delete old.itemSeed;
  delete old.pickups;
  delete old.drops;
  for (const k of old.karts)
    for (const key of [
      'item',
      'gold',
      'prevItem',
      'hold',
      'tow',
      'towTarget',
      'wash',
      'jam',
      'phase',
      'shield',
      'guard',
      'inked',
      'bubbled',
      'vr',
      'fx',
    ])
      delete k[key];
  const restored = deserializeRace(old, R);
  assert.equal(restored.items, false);
  assert.deepEqual(restored.pickups, []);
  assert.deepEqual(restored.drops, []);
  assert.deepEqual(
    [restored.karts[0].item, restored.karts[0].towTarget, restored.karts[0].fx, restored.karts[0].shield],
    [0, -1, 0, 0],
  );
  for (let t = 0; t < 120; t++) stepRace(restored);
  pass('items race: deterministic, survives a snapshot (drops included), old snapshots still load');
}

// ------------------------------------------------------------- CPU drivers
/** Run an all-CPU race; returns finish ticks, event counts and item uses by item id. */
function cpuRace(track, difficulty, items, laps) {
  const race = createRace({
    seed: 9,
    track,
    kartIds: KART_IDS,
    drivers: KART_IDS.map(() => 'ai'),
    difficulty,
    items,
    laps,
  });
  const counts = {},
    uses = Array(ITEM_COUNT + 1).fill(0);
  let held = 0,
    gold = 0;
  while (!race.finished && race.tick < 60 * 400) {
    for (const e of stepRace(race)) {
      counts[e.type] = (counts[e.type] || 0) + 1;
      if (e.type === 'itemUse') {
        uses[e.intensity & ITEM_ID_MASK]++;
        if (e.intensity & ITEM_FLAG_HOLD) held++;
      }
      if (e.type === 'itemPickup' && e.intensity & ITEM_FLAG_GOLD) gold++;
    }
  }
  assert.ok(race.finished, `${track.id}/${difficulty}: CPU race with items ${items ? 'on' : 'off'} did not finish`);
  assert.deepEqual(race.karts.map((k) => k.finishPlace).sort(), [1, 2, 3, 4, 5, 6]);
  const ticks = race.karts.map((k) => k.finishTick).sort((a, b) => a - b);
  return { race, counts, uses, held, gold, winner: ticks[0] / 60, last: ticks[5] / 60 };
}
const REAL_TRACKS = [CORAL_CITY_TRACK, DOWNPOUR_TRACK, FIFTYFUN_TRACK, SNOFI_TRACK];
{
  // Hard CPUs steer for the pickup that will be showing the item they want when they get there; Easy CPUs
  // take whatever is on their line. (Row 85 m down the straight, like the real tracks' rows.)
  const ROW2 = 0.33,
    T2 = { ...T, itemRows: [{ progress: ROW2 }] };
  const order = [
    ITEM_SQUID_INK,
    ITEM_JAMMER,
    ITEM_TOW_HOOK,
    ITEM_WHIRLPOOL,
    ITEM_BUBBLE_TRAP,
    ITEM_PHASE_SHIFT,
    ITEM_BUBBLE_SHIELD,
    ITEM_BACKWASH,
  ];
  const behind = (race) => {
    race.karts[0].total = 1;
    race.karts[1].total = 0;
  };
  const chase = (prep) => {
    const r = createRace({
      seed: 4,
      track: T2,
      kartIds: ['shell', 'steam'],
      drivers: ['human', 'ai'],
      difficulty: 'hard',
      items: true,
    });
    // Kart 1 is behind kart 0, index odd: it wants Squid Ink first, then the Jammer. Kart 0 is already past the row.
    hold(r, 0, ROW2 + m(20), 0, 40);
    hold(r, 1, ROW2 - m(80), 0, 40);
    behind(r);
    prep?.(r);
    let got = 0,
      at = 0,
      slot = -1;
    const lats = pickupLaterals(T2.halfWidthAt(ROW2));
    for (let t = 0; t < 240 && !got; t++)
      for (const e of stepRace(r, [GAS]))
        if (e.type === 'itemPickup' && e.kart === 1) {
          got = e.intensity & ITEM_ID_MASK;
          at = r.tick;
          slot = r.pickups[0].findIndex((p) => p.back > 0 && p.back === r.tick + PICKUP_RESPAWN_SECONDS * TICK_RATE);
        }
    return { r, got, at, slot, lats };
  };
  const a = chase();
  assert.ok(a.got, 'a Hard CPU takes a pickup');
  const onShow = Array.from({ length: PICKUPS_PER_ROW }, (_, s) => pickupShows(a.r, 0, s, a.at));
  assert.equal(
    a.got,
    order.find((id) => onShow.includes(id)),
    'a Hard CPU drives over the pickup showing the item it wants most',
  );
  // When that pickup has just been taken, it goes for the best one that is left.
  const b = chase((r) => {
    r.pickups[0][a.slot].back = 60 * 60;
  });
  const left = (onShowAt) => order.find((id) => onShowAt.includes(id));
  const showB = Array.from({ length: PICKUPS_PER_ROW }, (_, s) => (s === a.slot ? 0 : pickupShows(b.r, 0, s, b.at)));
  assert.equal(b.got, left(showB), 'with its first choice gone, a Hard CPU takes the best pickup left');
  // A pickup too far across the road to reach in time is not chased: the CPU takes the nearest one it can get.
  const r3 = createRace({
    seed: 4,
    track: T2,
    kartIds: ['shell', 'steam'],
    drivers: ['human', 'ai'],
    difficulty: 'hard',
    items: true,
  });
  const lats3 = pickupLaterals(T2.halfWidthAt(ROW2));
  r3.pickups[0][1].back = 60 * 60;
  r3.pickups[0][2].back = 60 * 60;
  hold(r3, 0, ROW2 + m(20), 0, 40);
  hold(r3, 1, ROW2 - m(25), lats3[0], 40);
  behind(r3);
  let slot3 = -1;
  for (let t = 0; t < 120 && slot3 < 0; t++)
    for (const e of stepRace(r3, [GAS]))
      if (e.type === 'itemPickup' && e.kart === 1)
        slot3 = r3.pickups[0].findIndex((p, i) => i !== 1 && i !== 2 && p.back > 0);
  assert.equal(slot3, 0, 'a Hard CPU does not chase a pickup it cannot reach in time');
  // Using items: a kart on its tail gets the Backwash burst, a kart in range ahead the Tow Hook.
  const duel = (item0, item1, gapM = 12, ticks = 4) => {
    const d = createRace({
      seed: 4,
      track: T,
      kartIds: ['shell', 'steam'],
      drivers: ['ai', 'ai'],
      difficulty: 'hard',
      items: true,
    });
    hold(d, 0, 0.24, 0, CAP);
    hold(d, 1, 0.24 - m(gapM), 0, CAP);
    d.karts[0].total = 1;
    d.karts[1].total = 0;
    give(d, 0, item0);
    give(d, 1, item1);
    const ev = [];
    for (let t = 0; t < ticks; t++) ev.push(...stepRace(d));
    return ev;
  };
  let ev = duel(ITEM_BACKWASH, ITEM_TOW_HOOK);
  assert.ok(has(ev, 'itemUse', 0, ITEM_BACKWASH), 'CPU uses the Backwash burst with a kart on its tail');
  assert.ok(has(ev, 'itemUse', 1, ITEM_TOW_HOOK), 'CPU fires the Tow Hook at a kart in range');
  // The second forms: a kart out of the short line's reach gets the long line (held), a kart behind gets inked (held).
  ev = duel(ITEM_NONE, ITEM_TOW_HOOK, IT.towRange + 10, ITEM_HOLD_TICKS + 2);
  assert.ok(
    has(ev, 'itemUse', 1, ITEM_TOW_HOOK | ITEM_FLAG_HOLD),
    'CPU holds for the long line when the kart ahead is far',
  );
  ev = duel(ITEM_SQUID_INK, ITEM_SQUID_INK, 20, ITEM_HOLD_TICKS + 2);
  assert.ok(has(ev, 'itemUse', 1, ITEM_SQUID_INK), 'CPU inks the kart ahead with a tap');
  assert.ok(has(ev, 'itemUse', 0, ITEM_SQUID_INK | ITEM_FLAG_HOLD), 'and the leader holds to ink the kart behind');
  ev = duel(ITEM_BUBBLE_TRAP, ITEM_BUBBLE_TRAP, IT.lobAhead, ITEM_HOLD_TICKS + 2);
  assert.ok(has(ev, 'itemUse', 0, ITEM_BUBBLE_TRAP), 'CPU drops a Bubble Trap for the kart behind');
  assert.ok(
    has(ev, 'itemUse', 1, ITEM_BUBBLE_TRAP | ITEM_FLAG_HOLD),
    'and lobs one at a kart the right distance ahead',
  );
  // A CPU steers round a bubble in its lane, if it has the time.
  const dodge = (dist, difficulty = 'hard') => {
    const d = createRace({ seed: 4, track: T, kartIds: ['shell'], drivers: ['ai'], difficulty, items: true });
    hold(d, 0, 0.2, 0, CAP);
    const lat = T.nearest(d.karts[0].pos.x, d.karts[0].pos.z, 0.2).lateral;
    const p = T.sample(0.2 + m(dist), lat);
    d.drops.push({
      kind: ITEM_BUBBLE_TRAP,
      x: p.x,
      y: p.y,
      z: p.z,
      ox: p.x,
      oy: p.y,
      oz: p.z,
      owner: 5,
      born: 0,
      live: 0,
      until: 99999,
      gold: 0,
    });
    for (let t = 0; t < 110; t++) stepRace(d);
    return d.karts[0].bubbled > 0 || d.drops.length === 0;
  };
  assert.ok(!dodge(75), 'a Hard CPU steers round a Bubble Trap it has time to see');
  assert.ok(dodge(30), 'but not one that lands right in front of it');
  // Whole races on the real tracks (one lap here; `--balance` runs full races, items on against off).
  const BALANCE = process.argv.includes('--balance');
  for (const track of REAL_TRACKS) {
    for (const difficulty of ['hard']) {
      const on = cpuRace(track, difficulty, true, BALANCE ? undefined : 1);
      const total = on.uses.reduce((a, b) => a + b, 0);
      assert.ok(on.counts.itemPickup >= 6, `${track.id}: CPUs pick items up`);
      assert.ok(total >= 3, `${track.id}: CPUs use items (${total})`);
      let line =
        `${track.id} ${difficulty}: winner ${on.winner.toFixed(1)} s, last ${on.last.toFixed(1)} s, ${on.counts.itemPickup} pickups (${on.gold} gold), ${on.held} held, uses ` +
        on.uses
          .slice(1)
          .map((n, i) => (n ? `${ITEM_NAMES[i + 1]} ${n}` : ''))
          .filter(Boolean)
          .join(', ');
      if (BALANCE) {
        const off = cpuRace(track, difficulty, false);
        line +=
          ` | items off, winner ${off.winner.toFixed(1)} s, last ${off.last.toFixed(1)} s` +
          ` | winner ${(on.winner - off.winner >= 0 ? '+' : '') + (on.winner - off.winner).toFixed(1)} s, spread ${(on.last - on.winner).toFixed(1)} s vs ${(off.last - off.winner).toFixed(1)} s`;
        // Items must not wreck the pace: the winner's race stays within 6% of a no-items race (items are meant to swing races).
        const bound = 0.06;
        assert.ok(
          Math.abs(on.winner - off.winner) / off.winner < bound,
          `${track.id}/${difficulty}: items change the winner's time by more than ${bound * 100}%`,
        );
      }
      if (VERBOSE || BALANCE) console.log('  ' + line);
    }
  }
  pass(
    'CPU drivers: go for the pickup they want, tap and hold their items, dodge bubbles, and finish races on all 4 tracks',
  );
}

// ------------------------------------------------- item rows on real tracks
{
  for (const track of REAL_TRACKS) {
    const report = checkItemRows(track);
    assert.deepEqual(report.problems, [], track.id + ': ' + report.problems.join('; '));
    assert.equal(track.itemRows.length, ROW_RULES.rows);
    if (VERBOSE) for (const line of report.lines) console.log('  ' + line);
  }
  pass(
    `item rows: ${ROW_RULES.rows} per lap on all 4 tracks, spread out, on straights clear of hazards, forks, jumps and pinches`,
  );
}

// ------------------------------------------- driving through every real row
// A kart driving the road at racing speed, from anywhere across it and at any point in the beat, comes out of every
// row holding an item. (2026-11-22: Sno-Fi's last row is just past the ridge roller, so every kart crossed it still
// in the air and took nothing; Coral City's wide last row had gaps between its pickups.)
{
  const SPEED = 45;
  for (const track of REAL_TRACKS)
    track.itemRows.forEach((row, ri) => {
      const half = track.halfWidthAt(row.progress),
        misses = [];
      for (let lat = -(half - 2); lat <= half - 2 + 1e-9; lat += 1)
        for (let phase = 0; phase < ITEM_BEAT_TICKS; phase += 20) {
          const race = createRace({ seed: 3, track, kartIds: ['shell'], drivers: ['human'], items: true });
          race.tick = 600 + phase;
          const p0 = row.progress - 40 / track.length;
          hold(race, 0, p0, lat, SPEED);
          let got = false;
          for (let t = 0; t < 90 && !got; t++) got = has(stepRace(race, [GAS]), 'itemPickup', 0);
          if (!got) misses.push(lat.toFixed(1) + '@' + phase);
        }
      assert.deepEqual(misses, [], `${track.id} row ${ri}: a kart crossing at these laterals@beat ticks took nothing`);
    });
  pass('driving through: every row on all 4 tracks gives an item, wherever you cross it and whatever it is showing');
}

// ------------------------------------------- what each item is worth (--worth)
// Time lost by a kart an item catches, measured on the oval's straight against the same run untouched.
if (process.argv.includes('--worth')) {
  const measure = (prep) => {
    const runFor = (touch) => {
      const r = make(2);
      hold(r, 0, 0.6, 0, 0);
      hold(r, 1, 0.13, 0, CAP);
      if (touch) prep(r);
      let t = 0;
      while (r.karts[1].progress < 0.37 && t++ < 600) {
        hold(r, 0, 0.6, 0, 0);
        stepRace(r, [{ ...GAS, throttle: false }, GAS]);
      }
      return r.tick;
    };
    return (runFor(true) - runFor(false)) / 60;
  };
  const dropAt = (r, kind, gold = 0) => {
    const p = T.sample(0.2, 0);
    r.drops.push({
      kind,
      x: p.x,
      y: p.y,
      z: p.z,
      ox: p.x,
      oy: p.y,
      oz: p.z,
      owner: 0,
      born: 0,
      live: 0,
      until: 99999,
      gold,
    });
  };
  console.log('  time lost by the kart that is hit, on a 100 m straight at top speed:');
  console.log(
    '   Bubble Trap      ' +
      measure((r) => dropAt(r, ITEM_BUBBLE_TRAP)).toFixed(2) +
      ' s   gold ' +
      measure((r) => dropAt(r, ITEM_BUBBLE_TRAP, 1)).toFixed(2) +
      ' s',
  );
  console.log(
    '   Whirlpool        ' +
      measure((r) => dropAt(r, ITEM_WHIRLPOOL)).toFixed(2) +
      ' s   gold ' +
      measure((r) => dropAt(r, ITEM_WHIRLPOOL, 1)).toFixed(2) +
      ' s',
  );
  const skirt = (r) => {
    const p = T.sample(0.2, 5.5);
    r.drops.push({
      kind: ITEM_WHIRLPOOL,
      x: p.x,
      y: p.y,
      z: p.z,
      ox: p.x,
      oy: p.y,
      oz: p.z,
      owner: 0,
      born: 0,
      live: 0,
      until: 99999,
      gold: 0,
    });
  };
  console.log('   Whirlpool, 5.5 m off its centre  ' + measure(skirt).toFixed(2) + ' s');
}
console.log('ALL ITEM TESTS PASSED');
