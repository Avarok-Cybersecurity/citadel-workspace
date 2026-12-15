#!/usr/bin/env node
/**
 * The in-page agent keeps its accounts, hands them to the installed agent when it appears, and
 * takes them back when it dies: the page's own wiring, end to end, in Chromium and WebKit, on
 * ports chosen per run (never 12345), with no Docker and no shared backend.
 *
 *   1. Nothing answers loopback, so the page runs the in-page agent; an account registers there.
 *   2. The page reloads. The in-page agent keeps the account (OPFS or IndexedDB), and signing in
 *      from the form succeeds.
 *   3. The installed agent (e2e_agent) starts. The page's watch finds it and hands over: the
 *      installed agent imports the account once, signs it in, the page claims it, and mirrors
 *      the installed agent back into the browser's standby.
 *   4. The installed agent is killed. Once its lease lapses the in-page agent starts again and
 *      the account is signed in from the mirrored records, with no password.
 *
 * Against the dev server, whose modules the page can be asked about directly.
 * Usage (Node 20, from citadel-workspaces/):
 *   E2E_AGENT=<e2e_agent> E2E_SERVER=<e2e_server> E2E_HARNESS=<its e2e/ directory> \
 *     node scripts/prove-the-page-hands-over.mjs [chromium|webkit ...]
 * (from citadel-internal-service-wasm-agent: `cargo build --release --examples`; the harness's
 * tls-edge.mjs puts the server behind TLS, as a deployed one is, with lib/test-certificate.mjs's chain)
 */
import { createServer, connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { countClientFrames } from './lib/websocket-frame-count.mjs';
import { freePort } from './lib/free-port.mjs';
import { ended, spawned } from './lib/spawned.mjs';
import { makeTestCertificate } from './lib/test-certificate.mjs';
import { openSignInForm } from './lib/sign-in-form.mjs';

const UI_PORT = await freePort();
const LOOPBACK_PORT = await freePort(); // where the dev server's /ws proxy sends the loopback agent
const AGENT_PORT = await freePort();
const SERVER_TCP_PORT = await freePort();
const SERVER_WS_PORT = await freePort();
const SERVER_TLS_PORT = await freePort();
// The page demands a verified certificate (in-page-agent.ts), so the server is reached as a
// browser reaches a real one: wss:// by hostname, through the harness's TLS edge, with a
// certificate made for this run that the browser is told to trust and no other.
const SERVER_HOST = 'localhost';
const ORIGIN = `http://127.0.0.1:${UI_PORT}`;
const PASSWORD = 'test12345';
// Bounds (PCND), generous for a loaded machine: an answer, the watch's growing probe interval
// (5 s, then 10 s, 20 s ...), and the installed agent's 30 s lease lapsing after it dies.
const ANSWER_MS = 60_000;
const HANDOVER_MS = 120_000;
const TAKE_BACK_MS = 120_000;

const engines = { chromium, webkit };
const chosen = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['chromium', 'webkit'];
const failures = [];
const expect = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); return ok; };
const needed = (name) => { const v = process.env[name]; if (!v) throw new Error(`${name} is required; see the usage at the top`); return v; };

/** A plain proxy in front of the installed agent, reading the requests and answers that pass. */
function watchingProxy(upstreamPort) {
  const seen = { fromPage: [], fromAgent: [] };
  const sockets = new Set();
  const server = createServer((client) => {
    sockets.add(client);
    const upstream = connect(upstreamPort, '127.0.0.1');
    sockets.add(upstream);
    const kind = (list) => (text) => { const m = /^\{"(?:Request|Response)":\{"([A-Za-z]+)"/.exec(text); if (m) list.push({ kind: m[1], text }); };
    const fromPage = countClientFrames(kind(seen.fromPage));
    const fromAgent = countClientFrames(kind(seen.fromAgent));
    client.on('data', (c) => { fromPage(c); upstream.write(c); });
    upstream.on('data', (c) => { fromAgent(c); client.write(c); });
    const close = () => { client.destroy(); upstream.destroy(); };
    client.on('error', close); upstream.on('error', close); client.on('close', close); upstream.on('close', close);
  });
  const stop = () => { server.close(); for (const s of sockets) s.destroy(); };
  return new Promise((resolve) => server.listen(LOOPBACK_PORT, '127.0.0.1', () => resolve({ seen, stop })));
}

/** Asks the page's own modules: the transport it is on, once one is ready. */
const modeOf = (page) => page.evaluate(async () => (await import('/src/lib/mobile-onboarding/agent-mode.ts')).agentMode.get());

/** Sends `request` through the page's service and returns the answer carrying its request_id. */
function ask(page, request) {
  return page.evaluate(async ({ request, withinMs }) => {
    const { eventEmitter } = await import('/src/lib/event-emitter.ts');
    const { LEADER_WIRE_EVENT } = await import('/src/lib/websocket/leader-inbound-handler.ts');
    const body = Object.values(request)[0];
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error(`no answer to ${Object.keys(request)[0]}`)); }, withinMs);
      const off = eventEmitter.on(LEADER_WIRE_EVENT, (m) => {
        const [kind, b] = Object.entries(m)[0];
        if (b?.request_id !== body.request_id) return;
        clearTimeout(timer); off();
        resolve({ kind, cids: [...(b.sessions ?? []), ...(b.signed_out ?? [])].map((s) => String(s.cid)), cid: b.cid === undefined ? null : String(b.cid) });
      });
    });
    await window.__websocketService.sendRequest(request);
    return answer;
  }, { request, withinMs: ANSWER_MS });
}
const sessionsOf = async (page) => (await ask(page, { GetSessions: { request_id: crypto.randomUUID() } })).cids;

async function until(what, check, withinMs) {
  const deadline = Date.now() + withinMs;
  while (Date.now() < deadline) { if (await check().catch(() => false)) return expect(true, what); await new Promise((r) => setTimeout(r, 1_000)); }
  return expect(false, `${what} (not within ${withinMs} ms)`);
}

async function register(page, username) {
  return page.evaluate(async ({ username, password, server, withinMs }) => {
    const { eventEmitter } = await import('/src/lib/event-emitter.ts');
    const { LEADER_WIRE_EVENT } = await import('/src/lib/websocket/leader-inbound-handler.ts');
    const id = crypto.randomUUID();
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error('Register had no answer')); }, withinMs);
      const off = eventEmitter.on(LEADER_WIRE_EVENT, (m) => {
        const [kind, b] = Object.entries(m)[0];
        if (b?.request_id !== id || !/^Register(Success|Failure)$/.test(kind)) return;
        clearTimeout(timer); off();
        if (kind === 'RegisterSuccess') resolve(String(b.cid)); else reject(new Error(`RegisterFailure: ${b.message}`));
      });
    });
    await window.__websocketService.register(id, username, password, 'Hand Over', server, null);
    return answer;
  }, { username, password: PASSWORD, server: `wss://${SERVER_HOST}:${SERVER_TLS_PORT}/`, withinMs: ANSWER_MS });
}

async function signInFromTheForm(page, username) {
  await openSignInForm(page);
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  const deadline = Date.now() + ANSWER_MS;
  while (Date.now() < deadline) {
    const s = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="login-submit"]');
      return { pending: b !== null && b.disabled && /Signing in/.test(b.textContent ?? ''), error: document.getElementById('login-error')?.textContent ?? null };
    });
    if (!s.pending) return s.error;
    await page.waitForTimeout(100);
  }
  return 'still signing in';
}

async function run(engine, spki, authorityFile) {
  console.log(`${engine.name()}:`);
  const dataDir = mkdtempSync(join(tmpdir(), 'hands-over-'));
  // Chromium trusts this run's certificate alone; WebKit has no such switch, so its checks are off.
  const chromium = engine.name() === 'chromium';
  const browser = await engine.launch({ args: chromium ? [`--ignore-certificate-errors-spki-list=${spki}`] : [] });
  let agent = null;
  let proxy = null;
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: !chromium })).newPage();
    // What the page says when something goes wrong, for the reader of a failed run.
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`    [page ${m.type()}] ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => console.log(`    [page error] ${String(e).slice(0, 300)}`));
    await page.goto(`${ORIGIN}/?onboarding=0`);
    await page.waitForFunction(() => window.__websocketService !== undefined);
    await until('the page runs the in-page agent', async () => (await modeOf(page)) === 'worker', ANSWER_MS);
    const username = `hand${Date.now().toString(36)}${engine.name().slice(0, 2)}`;
    const cid = await register(page, username);
    expect(/^\d+$/.test(cid), `${username} registered in the in-page agent (cid ${cid})`);

    await page.reload();
    await page.waitForFunction(() => window.__websocketService !== undefined);
    await until('the reloaded page runs the in-page agent again', async () => (await modeOf(page)) === 'worker', ANSWER_MS);
    const error = await signInFromTheForm(page, username);
    expect(error === null, `after the reload, signing in from the form succeeds (${error})`);
    expect((await sessionsOf(page)).includes(cid), 'and the in-page agent holds the session');

    // The installed agent verifies the server as the browser does, trusting this run's certificate.
    agent = await spawned(needed('E2E_AGENT'), [`127.0.0.1:${AGENT_PORT}`, ORIGIN, dataDir], /e2e agent on/, { ...process.env, SSL_CERT_FILE: authorityFile });
    proxy = await watchingProxy(AGENT_PORT);
    await until('the page finds the installed agent and hands over', async () => (await modeOf(page)) === 'loopback', HANDOVER_MS);
    const kinds = (list) => list.map((f) => f.kind);
    expect(kinds(proxy.seen.fromPage).filter((k) => k === 'ImportAccountRecords').length === 1, 'the installed agent was asked to import the accounts once');
    expect(kinds(proxy.seen.fromAgent).includes('AccountRecordsImported'), 'and took them');
    expect((await modeOf(page)) === 'loopback' && (await sessionsOf(page)).includes(cid), 'the installed agent signed the session in, with no password');
    await until('the page claimed it on the installed agent', async () => proxy.seen.fromPage.some((f) => f.kind === 'ConnectionManagement' && f.text.includes(cid)), ANSWER_MS);
    const mirrors = () => proxy.seen.fromPage.filter((f) => f.kind === 'ExportAccountRecords' && !/"renew_lease_for_ms":null/.test(f.text)).length;
    await until('and mirrors the installed agent back into the browser', async () => mirrors() >= 1, ANSWER_MS);
    // The handover's own mirror is the first; the schedule's are the ones after it.
    await until('and keeps mirroring on a schedule while it lives', async () => mirrors() >= 2, ANSWER_MS);

    ended(agent);
    agent = null;
    proxy.stop();
    await until('with the installed agent gone, the page runs the in-page agent again', async () => (await modeOf(page)) === 'worker', TAKE_BACK_MS);
    await until('which signed the session in from the mirrored records', async () => (await sessionsOf(page)).includes(cid), ANSWER_MS);
  } finally {
    proxy?.stop();
    ended(agent);
    await browser.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

const procs = [];
const certDir = mkdtempSync(join(tmpdir(), 'hands-over-cert-'));
try {
  const harness = needed('E2E_HARNESS');
  // An authority and a server certificate it signs: make-cert.sh's self-signed CA certificate,
  // served as the server's own, is refused by the installed agent (CaUsedAsEndEntity).
  const certificate = makeTestCertificate(certDir, SERVER_HOST);
  procs.push(await spawned(needed('E2E_SERVER'), [`127.0.0.1:${SERVER_TCP_PORT}`, `127.0.0.1:${SERVER_WS_PORT}`], /e2e server/));
  procs.push(await spawned('node', [join(harness, 'tls-edge.mjs'), String(SERVER_TLS_PORT), String(SERVER_WS_PORT), certificate.cert, certificate.key], /tls edge on/));
  procs.push(await spawned('npx', ['vite', '--port', String(UI_PORT), '--strictPort', '--host', '127.0.0.1'], /ready in/,
    // The dev build's policy admits this one workspace socket (csp/dev-workspace-socket.ts).
    { ...process.env, AGENT_PORT: String(LOOPBACK_PORT), DEV_WORKSPACE_SOCKET: `wss://${SERVER_HOST}:${SERVER_TLS_PORT}` }));
  for (const name of chosen) await run(engines[name], certificate.spki, certificate.authority);
} finally {
  for (const p of procs.reverse()) ended(p);
  rmSync(certDir, { recursive: true, force: true });
}
console.log(failures.length === 0 ? 'all expectations held' : `${failures.length} expectation(s) failed`);
process.exitCode = failures.length === 0 ? 0 : 1;
