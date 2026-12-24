// Proof run for the race room Durable Object.
//
// Drives a real race through the Worker with the game's own network client (src/net/netClient.ts): each
// bot signs in with a throwaway Sui key, joins the room, and drives with the built-in AI at 60 inputs a
// second, exactly as a browser would. It then checks three things:
//   1. the room ticked at 60 Hz and sent snapshots at 20 Hz (measured from the snapshots' own tick numbers),
//   2. every player got the same result,
//   3. the room's race log, replayed inside the Worker AND in Node, reaches the same winner, order, end
//      tick and final-state hash. Two different JavaScript engines agreeing bit for bit is what the sim's
//      exact math (shared/sim/exactMath.ts) is for.
//   4. the sim's math fingerprint, computed inside the Worker, is the recorded one.
//
//   node --experimental-strip-types test/proof.mjs                       local runtime, 6 humans
//   node --experimental-strip-types test/proof.mjs --humans 1 --track coral-city-circuit
//   node --experimental-strip-types test/proof.mjs --url wss://suikart-race.<account>.workers.dev
//
// Without --url it starts `wrangler dev` itself (1 lap, short fill countdown) and stops it afterwards.
// With --url it tests a deployed Worker as deployed (3 laps, and the fill countdown in its vars: 10 minutes on the live
// server, which fewer than 6 humans wait out before their race; 6 fill the room and start at once);
// the Worker needs SUIKART_PROOF=1 for the track choice and the log download.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { NetClient } from '../../src/net/netClient.ts';
import { aiInputsFor } from '../../shared/sim/index.ts';
import { replay } from '../../server/src/raceLog.ts';
import { EXACT_MATH_FINGERPRINT } from '../../shared/sim/exactMathFingerprint.ts';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const humans = Math.min(6, Math.max(1, Number(arg('humans', '6'))));
const track = arg('track', 'sno-fi-summit');
const remote = arg('url', null);
const port = Number(arg('port', '8799'));
const timeoutS = Number(arg('timeout', remote ? '1500' : '400'));
const wsBase = remote ?? `ws://127.0.0.1:${port}`;
const httpBase = wsBase.replace(/^ws/, 'http');
const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let dev = null;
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
      'SUIKART_PROOF:1',
      '--var',
      'SUIKART_ALLOWED_ORIGINS:',
      '--var',
      'SUIKART_AUTH_BURST:100',
      '--var',
      'SUIKART_FILL_COUNTDOWN_MS:3000',
      '--var',
      'SUIKART_LAPS:1',
      '--var',
      'SUIKART_LOG_LEVEL:warn',
      // A race needs 2 people unless the server is told otherwise (the 1-human run).
      ...(humans < 2 ? ['--var', 'SUIKART_MIN_HUMANS:1'] : []),
    ],
    { cwd: path.join(here, '..'), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  let out = '';
  dev.stdout.on('data', (d) => {
    out += d;
  });
  dev.stderr.on('data', (d) => {
    out += d;
  });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(httpBase + '/healthz')).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error('wrangler dev did not start:\n' + out.slice(-2000));
}
// wrangler starts workerd as a child: stop the whole process group (else it keeps the port for the next test).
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

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const f1 = (x) => x.toFixed(1);

async function main() {
  if (!remote) await startDev();
  const lobby = '0x' + crypto.randomBytes(32).toString('hex');
  const url = `${wsBase}/room/${lobby}?track=${encodeURIComponent(track)}`;
  console.log(`room ${lobby.slice(0, 14)}… on ${wsBase}, ${humans} human(s) + ${6 - humans} CPU(s), track ${track}`);

  const bots = [];
  const startClient = (bot) => {
    const kp = new Ed25519Keypair();
    const client = new NetClient({
      url,
      lobby,
      signer: {
        address: kp.toSuiAddress(),
        signPersonalMessage: async (m) => (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature,
      },
    });
    client.onMessage = (m) => {
      if (m.t === 's' && m.go === 1) bot.snaps.push({ k: m.k, at: performance.now() });
      else if (m.t === 'error') {
        bot.errors.push(m.code);
        // The Worker limits sign-ins per IP, and every bot here shares one. Wait for the limit to refill and
        // sign in again (a fresh wallet), while the room is still filling.
        if (m.code === 'auth_rate_limited' && bot.retries < 4) {
          bot.retries++;
          client.disconnect();
          setTimeout(() => startClient(bot), 6000);
        }
      }
    };
    bot.client = client;
    client.connect();
  };
  for (let i = 0; i < humans; i++) {
    const bot = { client: null, snaps: [], errors: [], retries: 0 };
    bots.push(bot);
    startClient(bot);
    // A deployed Worker allows 6 sign-in steps in a burst per IP (2 per bot), then one every 2 s.
    if (remote && i >= 2) await sleep(6000);
  }

  // One fixed 60 Hz step loop for all bots (a browser runs the same accumulator per frame).
  const tickMs = 1000 / 60;
  let last = performance.now(),
    acc = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    acc += now - last;
    last = now;
    let n = 0;
    while (acc >= tickMs && n < 5) {
      acc -= tickMs;
      n++;
      for (const b of bots) {
        const c = b.client;
        if (!c.connected) continue;
        const race = c.predicted,
          you = c.you;
        c.tick(race && you >= 0 ? aiInputsFor(race, you) : { steer: 0, throttle: true, brake: false, drift: false });
      }
    }
    if (acc > tickMs * 5) acc = 0; // this machine fell behind; do not burst
  }, 4);
  const pinger = setInterval(() => {
    for (const b of bots) if (b.client.connected) b.client.ping();
  }, 2000);

  const t0 = Date.now();
  // Wait for every bot's result. A bot that never got into the race (an error and no start) does not block
  // the others: it is reported as a failure and the race is still measured.
  const done = (b) => b.client.result || (b.client.status === 'error' && !b.client.start && b.retries >= 4);
  while (!bots.every(done)) {
    if (Date.now() - t0 > timeoutS * 1000) break;
    await sleep(100);
  }
  clearInterval(loop);
  clearInterval(pinger);
  const failures = [];
  const statuses = bots.map((b) => b.client.status + (b.errors.length ? '(' + b.errors.join(',') + ')' : ''));
  const raced = bots.filter((b) => b.client.result);
  if (raced.length < bots.length)
    failures.push(
      `${bots.length - raced.length} of ${bots.length} players got no result; statuses: ${statuses.join(' ')}`,
    );
  if (!raced.length) throw new Error('no player got a race result; statuses: ' + statuses.join(' '));
  const retried = bots.reduce((n, b) => n + b.retries, 0);
  if (retried)
    console.log(
      `sign-in: ${retried} retr${retried === 1 ? 'y' : 'ies'} after the per-IP sign-in limit (all bots share this machine's IP)`,
    );

  // 1. Timing, from the first bot's snapshots.
  const s = raced[0].snaps;
  const span = (s.at(-1).at - s[0].at) / 1000,
    ticks = s.at(-1).k - s[0].k;
  const tickRate = ticks / span;
  const gaps = s
    .slice(1)
    .map((x, i) => x.at - s[i].at)
    .sort((a, b) => a - b);
  const tickGaps = s.slice(1).map((x, i) => x.k - s[i].k);
  const skipped = tickGaps.filter((g) => g !== 3).length;
  // How late each snapshot arrived against a perfect 60 Hz clock, measured from the earliest-relative one.
  const off = s.map((x) => x.at - s[0].at - (x.k - s[0].k) * tickMs),
    base = Math.min(...off);
  const late = off.map((o) => o - base).sort((a, b) => a - b);
  console.log(`race: ${ticks} ticks in ${f1(span)} s = ${tickRate.toFixed(2)} ticks/s (target 60.00)`);
  console.log(
    `snapshots: ${s.length} received, gap median ${f1(pct(gaps, 0.5))} ms, p95 ${f1(pct(gaps, 0.95))} ms, p99 ${f1(pct(gaps, 0.99))} ms, max ${f1(gaps.at(-1))} ms (target 50.0); ${skipped} not exactly 3 ticks apart`,
  );
  console.log(
    `snapshot lateness vs a perfect clock: median ${f1(pct(late, 0.5))} ms, p95 ${f1(pct(late, 0.95))} ms, p99 ${f1(pct(late, 0.99))} ms, max ${f1(late.at(-1))} ms`,
  );
  console.log(
    `clients: round trip ${raced.map((b) => (b.client.rtt === null ? '?' : f1(b.client.rtt))).join(' / ')} ms; prediction corrections ${raced.map((b) => b.client.corrections).join(' / ')}`,
  );
  if (Math.abs(tickRate - 60) > 0.5) failures.push(`tick rate ${tickRate.toFixed(2)} is not 60`);

  // 2. Everyone saw the same result.
  const results = raced.map((b) =>
    JSON.stringify({ w: b.client.result.winner, o: b.client.result.order, d: b.client.result.dnf }),
  );
  if (new Set(results).size !== 1) failures.push('players received different results');
  const r = raced[0].client.result;
  console.log(`result: winner kart ${r.winnerKart}, order ${r.order.join(' > ')}, dnf [${r.dnf.join(',')}]`);

  // 3. The room's race log replays, in the runtime the race ran in, to the same end state.
  const rr = await fetch(`${httpBase}/room/${lobby}/replay`);
  if (!rr.ok) failures.push(`replay request failed (${rr.status}); is SUIKART_PROOF=1 on the Worker?`);
  else {
    const rep = await rr.json();
    console.log(
      `replay in the Worker's runtime: ${rep.ok ? 'matches' : 'DIFFERS'} (end tick ${rep.endTick}, state hash ${rep.stateHash.slice(0, 16)}…)`,
    );
    if (!rep.ok) failures.push('replay mismatch in the Worker: ' + rep.mismatches.join('; '));
    if (rep.winner !== r.winner) failures.push('replayed winner differs from the result sent to players');
  }

  // The same log replayed here in Node must reach the identical end state.
  const res = await fetch(`${httpBase}/room/${lobby}/log`);
  if (!res.ok) failures.push(`race log download failed (${res.status})`);
  else {
    const lines = (await res.text())
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const rep = replay(lines);
    console.log(
      `replay in Node ${process.version}: ${rep.ok ? 'matches' : 'DIFFERS'} (${lines.length} log lines, state hash ${rep.stateHash.slice(0, 16)}…)`,
    );
    if (!rep.ok) failures.push('replay mismatch in Node: ' + rep.mismatches.join('; '));
  }

  // 4. Exact math inside the Worker.
  const em = await fetch(`${httpBase}/exact-math`);
  if (!em.ok) failures.push(`exact-math request failed (${em.status})`);
  else {
    const j = await em.json();
    console.log(
      `exact math in the Worker's runtime: ${j.ok ? 'matches the recorded fingerprint' : 'DIFFERS: ' + j.fingerprint}`,
    );
    if (!j.ok) failures.push('the Worker computes the sim math differently');
    if (j.expected !== EXACT_MATH_FINGERPRINT)
      failures.push('the Worker was built from a different exactMath.ts than this checkout');
  }

  for (const b of bots) b.client.disconnect();
  if (failures.length) {
    console.log('FAIL\n - ' + failures.join('\n - '));
    process.exitCode = 1;
  } else console.log('PASS');
}

main()
  .catch((e) => {
    console.error(e.stack ?? e);
    process.exitCode = 1;
  })
  .finally(() => {
    stopDev();
    setTimeout(() => process.exit(), 500);
  });
