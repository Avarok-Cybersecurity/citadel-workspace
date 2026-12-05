#!/usr/bin/env node
/**
 * "Never hold the screen while choosing the transport", measured on the production build in
 * Chromium and WebKit, on ports chosen per run (never 12345), with no Docker and no shared backend.
 *
 *   no agent     nothing answers the loopback probe, so the page starts the in-page agent. Sign in
 *                is opened, filled and pressed from the landing screen's first paint, before the
 *                agent's binary has even loaded: the button must show it is waiting, stay so
 *                until the agent answers, and show that answer.
 *   slow agent   the persistence lane's installed agent (e2e_agent, with its e2e_server) behind a
 *                proxy that holds every connection ~1 s, inside the 1.5 s probe window. Sign in is
 *                pressed for a registered account before the page has sent the agent anything:
 *                loopback must be chosen, no in-page agent started, the agent must receive exactly
 *                one Connect and answer it with ConnectSuccess, and the button must wait for it.
 *
 * Usage (Node 20, from citadel-workspaces/, after `npm run build`):
 *   E2E_AGENT=<e2e_agent> E2E_SERVER=<e2e_server> E2E_HARNESS=<its e2e/ directory> \
 *     node scripts/prove-the-screen-is-never-held.mjs [chromium|webkit ...]
 * (from citadel-internal-service-wasm-agent: `cargo build --release --examples`; the harness's
 * drive.mjs supplies the session security settings its own runs register with)
 */
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright';
import WebSocket from 'ws';
import { countClientFrames } from './lib/websocket-frame-count.mjs';
import { freePort } from './lib/free-port.mjs';

// Chosen per run from the ephemeral range, which never holds 12345.
const UI_PORT = await freePort();
const LOOPBACK_PORT = await freePort(); // where the preview's /ws proxy sends the loopback agent
const AGENT_PORT = await freePort();
const SERVER_TCP_PORT = await freePort();
const SERVER_WS_PORT = await freePort();
const ORIGIN = `http://127.0.0.1:${UI_PORT}`;
// The press must come this soon after first paint (the owner's requirement).
const PRESS_WITHIN_MS = 300;
// Inside the 1.5 s probe window (resolve-agent-transport.ts): "an agent answering after ~1 s".
const SLOW_AGENT_DELAY_MS = 1_000;
// Generous for a loaded machine; a real answer takes a few seconds.
const ANSWER_WITHIN_MS = 45_000;
const PASSWORD = 'test12345';

const engines = { chromium, webkit };
const chosen = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['chromium', 'webkit'];
const failures = [];
const expect = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const needed = (name) => { const v = process.env[name]; if (!v) throw new Error(`${name} is required; see the usage at the top`); return v; };

function child(cmd, args, ready, env = process.env) {
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env, detached: true });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${cmd} was not ready in 60 s`)), 60_000);
    const look = (d) => { if (ready.test(String(d))) { clearTimeout(timer); resolve(proc); } };
    proc.stdout.on('data', look);
    proc.stderr.on('data', look);
    proc.on('exit', (code) => reject(new Error(`${cmd} exited (${code})`)));
  });
}
const stop = (proc) => { if (proc) { proc.removeAllListeners('exit'); process.kill(-proc.pid); } };

/** Holds each connection `delayMs`, then pipes it to the agent, reading both directions. */
function slowProxy(delayMs, upstreamPort) {
  const seen = { connects: 0, connectSuccesses: 0, firstRequestAt: Infinity, connectSucceededAt: Infinity };
  const server = createServer((client) => {
    const early = [];
    client.on('data', (chunk) => early.push(chunk));
    client.on('error', () => client.destroy());
    setTimeout(() => {
      const upstream = connect(upstreamPort, '127.0.0.1', () => {
        client.removeAllListeners('data');
        const fromPage = countClientFrames((text) => {
          if (/^\{"Request"/.test(text)) seen.firstRequestAt = Math.min(seen.firstRequestAt, Date.now());
          if (/^\{"Request":\{"Connect":/.test(text)) seen.connects += 1;
        });
        const fromAgent = countClientFrames((text) => {
          if (!/"ConnectSuccess":/.test(text)) return;
          seen.connectSuccesses += 1;
          seen.connectSucceededAt = Math.min(seen.connectSucceededAt, Date.now());
        });
        for (const chunk of early) { fromPage(chunk); upstream.write(chunk); }
        client.on('data', (chunk) => { fromPage(chunk); upstream.write(chunk); });
        upstream.on('data', (chunk) => { fromAgent(chunk); client.write(chunk); });
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    }, delayMs);
  });
  return new Promise((resolve) => server.listen(LOOPBACK_PORT, '127.0.0.1', () => resolve({ server, seen })));
}

/** Registers `username` on the installed agent directly, as a setup step the page is not part of. */
function register(username, security) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${AGENT_PORT}/`, { origin: ORIGIN });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Register had no answer in 30 s')); }, 30_000);
    ws.on('open', () => ws.send(JSON.stringify({ Request: { Register: {
      request_id: crypto.randomUUID(), server_addr: `127.0.0.1:${SERVER_TCP_PORT}`, full_name: 'Never Held', username,
      proposed_password: Array.from(Buffer.from(PASSWORD)), connect_after_register: false,
      session_security_settings: security, server_password: null } } })));
    ws.on('message', (data) => {
      const text = String(data);
      if (!/RegisterSuccess|RegisterFailure/.test(text)) return;
      clearTimeout(timer);
      ws.close();
      if (/RegisterSuccess/.test(text)) resolve(); else reject(new Error(`Register failed: ${text.slice(0, 200)}`));
    });
    ws.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

/** From first paint: open Sign in, fill it and press it inside the page, timing each step. */
async function signInFromFirstPaint(page, username) {
  await page.getByTestId('sign-in-button').waitFor({ state: 'visible' });
  return page.evaluate(async ({ username, password }) => {
    const paint = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? performance.now();
    document.querySelector('[data-testid="sign-in-button"]').click();
    const field = (id) => new Promise((resolve) => {
      const look = () => { const el = document.getElementById(id); if (el) resolve(el); else requestAnimationFrame(look); };
      look();
    });
    const type = (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    type(await field('username'), username);
    type(await field('password'), password);
    await new Promise((r) => requestAnimationFrame(() => r()));
    const submit = document.querySelector('[data-testid="login-submit"]');
    submit.click();
    const pressed = performance.now();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    return {
      paintMs: Math.round(paint), pressAfterPaintMs: Math.round(pressed - paint), pressedAtEpoch: performance.timeOrigin + pressed,
      pendingAfterPress: submit.disabled && /Signing in/.test(submit.textContent ?? ''),
    };
  }, { username, password: PASSWORD });
}

/** Samples the button until it stops waiting; `pendingThroughout` is false if it ever looked idle early. */
async function waitForAnswer(page) {
  const started = Date.now();
  while (Date.now() - started < ANSWER_WITHIN_MS) {
    const s = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="login-submit"]');
      return { pending: b !== null && b.disabled && /Signing in/.test(b.textContent ?? ''), open: b !== null,
        error: document.getElementById('login-error')?.textContent ?? null };
    });
    if (!s.pending) return { ...s, settledAt: Date.now() };
    await page.waitForTimeout(50);
  }
  return { pending: true, open: true, error: null, settledAt: Infinity };
}

async function noAgent(engine) {
  console.log(`${engine.name()}: no installed agent`);
  const browser = await engine.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    let binaryLoadedAt = Infinity;
    page.on('requestfinished', (r) => { if (/wasm_agent_bg.*\.wasm/.test(r.url())) binaryLoadedAt = Math.min(binaryLoadedAt, Date.now()); });
    const workers = [];
    page.on('worker', (w) => workers.push(w.url()));
    await page.goto(`${ORIGIN}/?onboarding=0`);
    const r = await signInFromFirstPaint(page, 'nobody-here');
    console.log(`  first paint ${r.paintMs} ms; Sign in pressed ${r.pressAfterPaintMs} ms later`);
    expect(r.pressAfterPaintMs <= PRESS_WITHIN_MS, `Sign in pressed within ${PRESS_WITHIN_MS} ms of first paint`);
    expect(r.pendingAfterPress, 'the button shows it is signing in from the press');
    const answer = await waitForAnswer(page);
    expect(r.pressedAtEpoch < binaryLoadedAt, 'the press came before the in-page agent had even loaded');
    expect(!answer.pending, 'the button stops waiting once the agent answers');
    expect(typeof answer.error === 'string' && /no account named nobody-here/.test(answer.error), `the agent's answer is shown (${answer.error})`);
    expect(workers.length > 0, 'the in-page agent answered it');
  } finally { await browser.close(); }
}

async function slowAgent(engine, proxy, username) {
  console.log(`${engine.name()}: an installed agent answering after ~${SLOW_AGENT_DELAY_MS} ms`);
  Object.assign(proxy.seen, { connects: 0, connectSuccesses: 0, firstRequestAt: Infinity, connectSucceededAt: Infinity });
  const browser = await engine.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    const workers = [];
    page.on('worker', (w) => workers.push(w.url()));
    await page.goto(`${ORIGIN}/?onboarding=0`);
    const r = await signInFromFirstPaint(page, username);
    console.log(`  first paint ${r.paintMs} ms; Sign in pressed ${r.pressAfterPaintMs} ms later`);
    expect(r.pressAfterPaintMs <= PRESS_WITHIN_MS, `Sign in pressed within ${PRESS_WITHIN_MS} ms of first paint`);
    expect(r.pendingAfterPress, 'the button shows it is signing in from the press');
    const answer = await waitForAnswer(page);
    expect(r.pressedAtEpoch < proxy.seen.firstRequestAt, 'the press came before the page had sent the agent anything');
    expect(!answer.pending && answer.error === null, `the sign-in finished without an error (${answer.error})`);
    expect(answer.settledAt >= proxy.seen.connectSucceededAt, 'the button waited for the agent\'s ConnectSuccess');
    expect(!workers.some((u) => /in-page-agent/.test(u)), 'loopback was chosen: no in-page agent was started');
    expect(proxy.seen.connects === 1, `the agent received exactly one Connect (${proxy.seen.connects})`);
    expect(proxy.seen.connectSuccesses === 1, `and answered it with ConnectSuccess (${proxy.seen.connectSuccesses})`);
  } finally { await browser.close(); }
}

const dataDir = mkdtempSync(join(tmpdir(), 'never-hold-'));
const procs = [];
let proxy = null;
try {
  procs.push(await child('npx', ['vite', 'preview', '--port', String(UI_PORT), '--strictPort', '--host', '127.0.0.1'], /Local:/,
    { ...process.env, AGENT_PORT: String(LOOPBACK_PORT) }));
  for (const name of chosen) await noAgent(engines[name]);
  procs.push(await child(needed('E2E_SERVER'), [`127.0.0.1:${SERVER_TCP_PORT}`, `127.0.0.1:${SERVER_WS_PORT}`], /e2e server/));
  procs.push(await child(needed('E2E_AGENT'), [`127.0.0.1:${AGENT_PORT}`, ORIGIN, dataDir], /e2e agent on/));
  proxy = await slowProxy(SLOW_AGENT_DELAY_MS, AGENT_PORT);
  const { SECURITY } = await import(pathToFileURL(join(needed('E2E_HARNESS'), 'drive.mjs')).href);
  for (const name of chosen) {
    const username = `held${Date.now().toString(36)}${name.slice(0, 2)}`;
    await register(username, SECURITY);
    await slowAgent(engines[name], proxy, username);
  }
} finally {
  proxy?.server.close();
  for (const p of procs.reverse()) stop(p);
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures.length === 0 ? 'all expectations held' : `${failures.length} expectation(s) failed`);
process.exitCode = failures.length === 0 ? 0 : 1;
