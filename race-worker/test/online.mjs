// The online player flow through the race Worker's lobby directory (2026-11-23).
//
// Bots use the game's own network client (src/net/netClient.ts) pointed at /lobby, exactly as the game's online
// screens do: sign in on the directory, create a game, list games, join from the list on the game's own socket,
// the host starts it, the race, the results, race again, and leaving. Checks along the way:
//   - a created game is listed with its track, items, class, host and queue (names included);
//   - only the host can start, and only with 2 people in;
//   - one waiting game per wallet: the same wallet joining elsewhere gives its first seat up, and that game,
//     left empty, closes and leaves the list;
//   - a started game leaves the list; everyone gets the same result; CPUs fill the empty seats on Hard;
//   - RACE AGAIN on the same client creates a new game; LEAVE closes it;
//   - a room refuses a forged session token, a game id nobody created, and a sign-in on its own socket.
//
//   node --experimental-strip-types test/online.mjs            (starts `wrangler dev` itself)
//   node --experimental-strip-types test/online.mjs --url wss://suikart-race.<account>.workers.dev
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { NetClient } from '../../src/net/netClient.ts';
import { aiInputsFor } from '../../shared/sim/index.ts';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const remote = arg('url', null);
const port = Number(arg('port', '8798'));
const wsBase = remote ?? `ws://127.0.0.1:${port}`;
const httpBase = wsBase.replace(/^ws/, 'http');
const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let dev = null,
  devOut = '';
async function startDev() {
  dev = spawn(
    'npx',
    [
      'wrangler',
      'dev',
      '--port',
      String(port),
      '--ip',
      '127.0.0.1',
      '--var',
      'SUIKART_AUTH_BURST:100',
      '--var',
      'SUIKART_FILL_COUNTDOWN_MS:60000',
      '--var',
      'SUIKART_LAPS:1',
      '--var',
      'SUIKART_LOG_LEVEL:warn',
      // The idle kick after 6 s instead of 30 (warned at 4 s), so the test does not sit out half a minute.
      '--var',
      'SUIKART_IDLE_KICK_SECONDS:6',
    ],
    { cwd: path.join(here, '..'), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  dev.stdout.on('data', (d) => {
    devOut += d;
  });
  dev.stderr.on('data', (d) => {
    devOut += d;
  });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(httpBase + '/healthz')).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error('wrangler dev did not start:\n' + devOut.slice(-2000));
}
// wrangler starts workerd as a child: stop the whole process group.
function stopDev() {
  if (dev) {
    try {
      process.kill(-dev.pid, 'SIGTERM');
    } catch {
      dev.kill('SIGTERM');
    }
    dev = null;
  }
}

const failures = [];
const check = (ok, what) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + what);
  if (!ok) failures.push(what);
};
async function until(cond, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (cond()) return true;
    await sleep(50);
  }
  check(false, 'timed out waiting for ' + what);
  return false;
}

const bots = [];
function bot(name, kp = new Ed25519Keypair(), token) {
  const client = new NetClient({
    url: wsBase + '/lobby',
    ...(token ? { token } : {}),
    signer: {
      address: kp.toSuiAddress(),
      signPersonalMessage: async (m) => (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature,
    },
  });
  const b = { name, kp, client, errors: [], cues: [], horns: [] };
  client.onMessage = (m) => {
    if (m.t === 'error') b.errors.push(m.code);
  };
  client.onCommentary = (m) => b.cues.push(m.c);
  client.onHorn = (k, h) => b.horns.push([k, h]);
  client.connect();
  bots.push(b);
  return b;
}
// An obsolete profile field should not cost either the host or a joining player their seat.
const seat = (b) => ({ kart: 'shell', name: b.name, head: 'invalid head', pic: 'gen' });
/** The list, fresh from the directory. */
async function list(b) {
  b.client.lobbies = null;
  b.client.listLobbies();
  await until(() => b.client.lobbies !== null, 5000, b.name + ' list');
  return b.client.lobbies ?? [];
}

// One 60 Hz step loop for every bot, driving with the built-in AI once a race is on.
function drive() {
  const tickMs = 1000 / 60;
  let last = performance.now(),
    acc = 0;
  return setInterval(() => {
    const now = performance.now();
    acc += now - last;
    last = now;
    let n = 0;
    while (acc >= tickMs && n < 5) {
      acc -= tickMs;
      n++;
      for (const b of bots) {
        const c = b.client;
        // Like the game: say when the track (the game's, or the session's next) is loaded; the room waits for it.
        const t = c.lobby ? (c.vote?.pick ?? c.lobby.track) : null;
        if (t && b.ready !== t) {
          b.ready = t;
          c.ready(t);
        }
        if (!c.start || c.result || b.idle) continue;
        const race = c.predicted,
          you = c.you;
        c.tick(race && you >= 0 ? aiInputsFor(race, you) : { steer: 0, throttle: true, brake: false, drift: false });
        // Race events for the game's sounds and effects (2026-11-24): the bot's own from its prediction, the rest from the server.
        for (const e of c.drainEvents()) {
          b.events ??= { own: 0, others: 0 };
          if (e.kart === you) b.events.own++;
          else b.events.others++;
        }
      }
    }
    if (acc > tickMs * 5) acc = 0;
  }, 4);
}

async function main() {
  if (!remote) await startDev();
  console.log('lobby directory at ' + wsBase + '/lobby');

  const A = bot('Alpha'),
    B = bot('Bravo'),
    C = bot('Charlie');
  await until(() => [A, B, C].every((b) => b.client.signedIn), 20000, 'sign-in');
  check(
    [A, B, C].every((b) => b.client.signedIn && b.client.sessionToken),
    'three wallets signed in on the directory and got session tokens',
  );

  // Create.
  A.client.create('sno-fi-summit', { ...seat(A), items: false }, '50x');
  await until(() => A.client.lobby?.players?.length === 1, 10000, "the created game's first lobby message");
  const g1 = A.client.lobby?.lobby;
  check(
    !!g1 && A.client.lobby.host === A.client.address && A.client.lobby.players[0].name === 'Alpha',
    'creator is seated as host, with their name',
  );
  check(
    A.client.lobby?.items === false && A.client.lobby?.leverage === '50x' && A.client.lobby?.track === 'sno-fi-summit',
    "the game has the creator's track, items off and 50x",
  );

  // List.
  let l = await list(B);
  const e = l.find((x) => x.lobby === g1);
  check(
    !!e &&
      e.track === 'sno-fi-summit' &&
      e.items === false &&
      e.leverage === '50x' &&
      e.host === A.client.address &&
      e.seated === 1 &&
      e.players?.[0]?.name === 'Alpha',
    'the list shows the game with track, items, class, host and queue',
  );

  // Join from the list.
  B.client.join(g1, seat(B));
  await until(
    () => A.client.lobby?.players?.length === 2 && B.client.lobby?.players?.length === 2,
    10000,
    'Bravo in the queue',
  );
  check(A.client.lobby?.players?.map((p) => p.name).join() === 'Alpha,Bravo', 'both see the queue Alpha, Bravo');
  check(A.client.lobby?.lockAt !== null, 'with 2 people in, the fill countdown runs');

  // One waiting game per wallet: Charlie creates a game, then the same wallet (a second client, as in a second tab)
  // joins Alpha's game. Charlie's own game gives the seat up, is left empty, closes and leaves the list.
  C.client.create('coral-city-circuit', seat(C));
  await until(() => C.client.lobby?.players?.length === 1, 10000, "Charlie's game");
  const g2 = C.client.lobby?.lobby;
  l = await list(A);
  check(l.length === 2 && l.some((x) => x.lobby === g2), 'both games are listed');
  const C2 = bot('Charlie', C.kp, C.client.sessionToken);
  await until(() => C2.client.signedIn, 10000, "Charlie's second client to resume");
  check(C2.client.signedIn, 'a second client resumes with the session token (no second signature)');
  C2.client.join(g1, seat(C2));
  await until(() => A.client.lobby?.players?.length === 3, 10000, "Charlie in Alpha's game");
  await sleep(1500);
  l = await list(A);
  check(
    l.length === 1 && l[0].lobby === g1 && l[0].seated === 3,
    "Charlie's own game closed when that wallet sat down elsewhere",
  );
  check(
    C.client.lastError === 'lobby_unavailable' || C.client.errors.includes('lobby_unavailable'),
    'the first client was told its game is gone',
  );

  // Starting.
  B.client.lastError = null;
  B.client.go();
  await until(() => B.client.lastError !== null, 5000, 'the answer to a non-host start');
  check(B.client.lastError === 'cannot_start', 'only the host can start the race');
  const loop = drive();
  A.client.go();
  await until(() => [A, B, C2].every((b) => b.client.start), 10000, 'the start message');
  const s = A.client.start;
  check(
    !!s && s.humans.length === 3 && s.difficulty === 'hard' && s.drivers.filter((d) => d === 'ai').length === 3,
    'the race starts with 3 people and 3 Hard CPUs',
  );
  check(s?.track === 'sno-fi-summit' && !s?.items, "on the game's track, items off");
  l = await list(B);
  check(
    l.length === 0,
    'a started game leaves the list' +
      (l.length ? ' (listed: ' + JSON.stringify(l.map((x) => [x.state, x.seated])) + ')' : ''),
  );

  // Horns are heard by everyone in the race (they go to the room, not the directory), with a cooldown.
  await until(() => A.client.status === 'racing', 15000, 'the race to go green');
  A.client.honk();
  A.client.honk();
  await sleep(1200);
  check(
    B.horns.length === 1 && C2.horns.length === 1 && A.horns.length === 0,
    'a horn is heard by everyone else in the race, once in the cooldown (' +
      [A, B, C2].map((b) => b.horns.length) +
      ')',
  );

  // The race.
  await until(() => [A, B, C2].every((b) => b.client.result), 240000, 'every result');
  clearInterval(loop);
  const results = [A, B, C2].map((b) =>
    JSON.stringify(b.client.result && { w: b.client.result.winner, o: b.client.result.order }),
  );
  check(!!A.client.result && new Set(results).size === 1, 'everyone got the same result');
  check(
    [A, B, C2].every((b) => b.events?.own > 0 && b.events?.others > 0),
    "every client gets race events: its own and the other karts' (sounds, effects)",
  );
  if (A.client.result)
    console.log(`       events for A: ${A.events?.own ?? 0} own, ${A.events?.others ?? 0} from the server`);
  if (A.client.result)
    console.log(`       winner kart ${A.client.result.winnerKart}, order ${A.client.result.order.join(' > ')}`);
  // Reg Ledger, the commentator: on in the race worker (SUIKART_COMMENTATOR), heard by everyone in the race.
  const won = (c) => /^(win|wincome)-/.test(c);
  // His hello on the grid: his sign-on, or (now he hosts the lobby) the grid intro or the race number.
  const hello = (c) => /^(signon|gridintro|sessionrace|late)-/.test(c);
  check(
    A.cues.some(hello) &&
      A.cues.some((c) => c.startsWith('go-')) &&
      A.cues.some(won) &&
      B.cues.some(won) &&
      A.cues.join() === B.cues.join(),
    'Reg Ledger calls the race for everyone, the same call (hello, the start, the winner)',
  );
  console.log(`       Reg said ${A.cues.length} lines: ${A.cues.join(', ')}`);

  // A session: the vote for the next track opens in the same room for everyone; when all three have voted it
  // closes, and the next race starts in the same room on the chosen track, with Reg counting it.
  await until(() => [A, B, C2].every((b) => b.client.vote), 15000, 'the vote');
  const v = A.client.vote;
  check(
    !!v && v.race === 1 && v.options.length >= 2 && v.points.length === 3,
    'after the results, the vote for the next track opens with the points',
  );
  const pick = v?.options.find((t) => t !== s.track);
  const firstStart = new Map([A, B, C2].map((b) => [b, b.client.start]));
  for (const b of [A, B, C2]) b.client.castVote(pick);
  // Each game loads the picked track and says so; the next race waits for all three (it's quick here).
  for (const b of [A, B, C2]) b.client.ready(pick);
  await until(() => [A, B, C2].every((b) => b.client.vote?.pick), 15000, 'the pick');
  const pickedAt = Date.now();
  check(
    [A, B, C2].every((b) => b.client.vote?.pick === pick),
    'everyone voted the same track and it wins',
  );
  const before = A.cues.length;
  await until(
    () => [A, B, C2].every((b) => b.client.start && b.client.start !== firstStart.get(b)),
    30000,
    'the next race',
  );
  check(
    [A, B, C2].every((b) => b.client.start?.track === pick && b.client.start?.humans.length === 3),
    'the next race starts in the same room on the chosen track, everyone still in',
  );
  check(
    Date.now() - pickedAt < 15000,
    'it starts once every game has the track loaded, without waiting out the cap (' + (Date.now() - pickedAt) + ' ms)',
  );
  await sleep(2500);
  check(
    A.cues.slice(before).some((c) => /^(sessionrace|gridintro|signon|late)-/.test(c)),
    'Reg opens race two (' + A.cues.slice(before).join(', ') + ')',
  );

  // Race again on the same client, then leave.
  B.client.leave();
  C2.client.leave();
  A.client.leave();
  A.client.create('area-fifty-fun', { ...seat(A), items: true });
  await until(() => A.client.lobby?.players?.length === 1 && A.client.lobby.lobby !== g1, 10000, 'the second game');
  const g3 = A.client.lobby?.lobby;
  l = await list(B);
  check(
    l.length === 1 && l[0].lobby === g3 && l[0].items === true,
    'RACE AGAIN: a new game from the same connection is listed',
  );
  A.client.leave();
  await sleep(1500);
  l = await list(B);
  check(l.length === 0, 'the host leaving alone closes the game');

  B.idle = true;
  A.client.create('coral-city-circuit', seat(A));
  await until(() => A.client.lobby?.players?.length === 1 && A.client.lobby.lobby !== g3, 10000, 'the idle test game');
  const g4 = A.client.lobby?.lobby;
  B.client.join(g4, seat(B));
  await until(() => A.client.lobby?.players?.length === 2, 10000, 'Bravo in the idle test game');
  const loop2 = drive();
  A.client.go();
  await until(() => B.client.idleAt !== null || B.client.kicked !== null, 30000, "Bravo's idle warning");
  check(B.client.idleAt !== null, 'a racer who touches nothing is warned first');
  await until(() => B.client.kicked === 'idle', 10000, 'Bravo taken out');
  check(B.client.kicked === 'idle' && B.client.dnf.has(B.client.you), 'then taken out of the race (a DNF)');
  check(
    B.client.status === 'joined' && B.client.signedIn,
    'only their game socket closes: still signed in at the directory',
  );
  l = await list(B);
  check(Array.isArray(l), 'and the game list answers straight away (Race again works without signing in)');
  await until(() => !!A.client.result, 240000, "Alpha's result");
  check(!!A.client.result?.dnf.includes(B.client.start?.you), 'the race goes on, and its results show the DNF');
  check(A.client.kicked === null && !A.client.result?.dnf.includes(A.client.you), 'the one who drove is not touched');
  clearInterval(loop2);
  B.idle = false;
  A.client.leave();
  B.client.leave();

  // A room refuses a forged token, and a game nobody created.
  const forged = await rawRoom(g3, { t: 'resume', token: 'A'.repeat(96) });
  check(forged.includes('auth_bad_token'), 'a room refuses a forged session token');
  const ghost = '0x' + crypto.randomBytes(32).toString('hex');
  const res = await rawRoom(ghost, { t: 'resume', token: B.client.sessionToken }, { t: 'join', lobby: ghost });
  check(res.includes('lobby_unavailable'), 'a game id nobody created is refused');
  // Signing in on a room's own socket would skip the directory's gate: only the proof build allows it.
  const own = await rawRoom(ghost, { t: 'hello', v: 1 });
  check(
    own.includes('unsupported') && !own.includes('challenge'),
    'a room refuses a wallet sign-in of its own (sign in at /lobby)',
  );

  for (const b of bots) b.client.disconnect();
  if (failures.length) {
    console.log('FAIL\n - ' + failures.join('\n - '));
    process.exitCode = 1;
  } else console.log('PASS');
}

/** Open a room socket by hand, send messages one after another, return the codes of the errors it answered. */
async function rawRoom(lobby, ...msgs) {
  const ws = new WebSocket(`${wsBase}/room/${lobby}`);
  const got = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    got.push(m.t === 'error' ? m.code : m.t);
  };
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  for (const m of msgs) {
    ws.send(JSON.stringify(m));
    await sleep(400);
  }
  ws.close();
  return got;
}

main()
  .catch((e) => {
    console.error(e.stack ?? e);
    process.exitCode = 1;
  })
  .finally(() => {
    if (process.exitCode && devOut) console.log('--- wrangler dev output (tail) ---\n' + devOut.slice(-3000));
    stopDev();
    setTimeout(() => process.exit(), 500);
  });
