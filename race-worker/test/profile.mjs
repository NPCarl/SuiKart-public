// Wallet-following profiles over HTTP (Phase 2): challenge + sign-in, PUT/GET, conflict 409, wrong wallet 401.
//   node --experimental-strip-types test/profile.mjs            (starts `wrangler dev` itself)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

const port = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 8799);
const base = `http://127.0.0.1:${port}`;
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
      'SUIKART_LOG_LEVEL:warn',
    ],
    { cwd: path.join(here, '..'), stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  dev.stdout.on('data', (d) => (devOut += d));
  dev.stderr.on('data', (d) => (devOut += d));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(base + '/healthz')).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error('wrangler dev did not start:\n' + devOut.slice(-2000));
}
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
const post = (p, body, headers = {}) =>
  fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

async function signIn(kp) {
  const address = kp.getPublicKey().toSuiAddress();
  const ch = await post('/profile/challenge', { address });
  check(ch.ok, 'challenge returns 200');
  const c = await ch.json();
  const { signature } = await kp.signPersonalMessage(new TextEncoder().encode(c.message));
  const r = await post('/profile/signin', { address, signature, nonce: c.nonce });
  check(r.ok, 'signin returns 200');
  return { address, token: (await r.json()).token };
}

try {
  await startDev();
  const a = new Ed25519Keypair(),
    b = new Ed25519Keypair();
  const sa = await signIn(a);
  const sb = await signIn(b);
  const put = (token, body) =>
    fetch(base + '/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  const get = (token) => fetch(base + '/profile', { headers: { authorization: `Bearer ${token}` } });

  let r = await get(sa.token);
  check(r.ok && (await r.json()).profile === null, 'no profile yet');
  r = await put(sa.token, { savedAt: 1000, data: { address: sa.address, name: 'A' }, baseSavedAt: 0 });
  check(r.ok, 'first PUT ok');
  r = await get(sa.token);
  const stored = (await r.json()).profile;
  check(stored?.savedAt === 1000 && stored?.data?.name === 'A', 'GET returns stored profile');
  r = await get(sb.token);
  check(r.ok && (await r.json()).profile === null, 'other wallet sees nothing');
  r = await put('forged-token', { savedAt: 2000, data: {}, baseSavedAt: 0 });
  check(r.status === 401, 'forged token rejected');
  r = await put(sa.token, { savedAt: 900, data: { address: sa.address, name: 'stale' }, baseSavedAt: 0 });
  check(r.status === 409, 'stale baseSavedAt conflicts (409)');
  r = await put(sa.token, { savedAt: 2000, data: { address: sa.address, name: 'A2' }, baseSavedAt: 1000 });
  check(r.ok, 'fresh baseSavedAt PUT ok');
  r = await get(sa.token);
  check((await r.json()).profile?.data?.name === 'A2', 'updated profile readable');
  r = await put(sa.token, { savedAt: 3000, data: [], baseSavedAt: 2000 });
  check(r.status === 400, 'array data rejected');
  r = await fetch(base + '/profile', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${sa.token}` },
    body: '{"savedAt":1e400,"data":{"name":"inf"},"baseSavedAt":2000}',
  });
  check(r.status === 400, 'non-finite savedAt rejected');
  r = await fetch(base + '/profile', { headers: { authorization: sa.token } });
  check(r.status === 401, 'missing Bearer prefix rejected');
} finally {
  stopDev();
}
console.log(failures.length ? `${failures.length} FAILURES` : 'profile PASS');
process.exit(failures.length ? 1 : 0);
