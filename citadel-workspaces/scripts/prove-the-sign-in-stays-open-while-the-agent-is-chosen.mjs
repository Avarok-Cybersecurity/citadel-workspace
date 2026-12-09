#!/usr/bin/env node
/**
 * Sign in pressed while this tab has no transport -- the in-page agent still starting, and a
 * leader change after the leading tab closes -- must open, show its button waiting, STAY OPEN
 * through the wait (the gate once closed it on a health poll), send each request once, and show
 * the agent's answer. Exactly one Connect against a real installed agent, and the press from first
 * paint, are prove-the-screen-is-never-held.mjs's.
 *
 * The in-page agent's start is held back by delaying its module (make-in-page-agent), so the press
 * deterministically lands while this tab is still choosing its transport. No installed agent: the
 * loopback port has no listener. Production build, Chromium and WebKit, ports chosen per run (never
 * 12345), no Docker.
 *
 * Usage (Node 20, from citadel-workspaces/, after `npm run build`):
 *   node scripts/prove-the-sign-in-stays-open-while-the-agent-is-chosen.mjs [chromium|webkit ...]
 */
import { chromium, webkit } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { freePort } from './lib/free-port.mjs';
import { ended, spawned } from './lib/spawned.mjs';

const UI_PORT = await freePort();
const LOOPBACK_PORT = await freePort(); // nothing listens: the probe finds no installed agent
const ORIGIN = `http://127.0.0.1:${UI_PORT}`;
// Long enough that a health poll, a gate, or a request timeout started at the press would act.
const AGENT_HELD_BACK_MS = 12_000;
const ANSWER_WITHIN_MS = 60_000;
const USERNAME = 'nobody-here';
// What this sign-in asks the agent first: the accounts it holds (login-with-password.ts).
const SIGN_IN_ASKS = 'GetAccountInformation';

// No service worker: it precaches the agent's module, and a page served from that cache could not
// be held back -- the second tab's agent would start at once and the wait would never happen.
const CONTEXT = { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' };

const engines = { chromium, webkit };
const chosen = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['chromium', 'webkit'];
const failures = [];
const expect = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

/**
 * Records, in the page, every request frame it hands the in-page agent (Worker posts): its type and
 * request_id. A request sent twice shows as a repeated id; one never sent, as no answer.
 */
function recordAgentFrames() {
  const frames = [];
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (data, ...rest) {
    if (data !== null && typeof data === 'object' && data.kind === 'frame' && typeof data.data === 'string') {
      try {
        const request = JSON.parse(data.data).Request;
        const type = request ? Object.keys(request)[0] : null;
        if (type !== null) frames.push({ type, id: request[type]?.request_id ?? null, at: Date.now() });
      } catch { /* not a request frame */ }
    }
    return post.call(this, data, ...rest);
  };
  Object.defineProperty(window, '__agentFrames', { get: () => frames.slice() });
}

/** Holds back the in-page agent's module while `held()` says so; `released()` is when it was let go. */
async function holdTheAgentBack(context, held) {
  let releasedAt = null;
  await context.route('**/assets/make-in-page-agent-*.js', async (route) => {
    if (held()) await new Promise((r) => setTimeout(r, AGENT_HELD_BACK_MS));
    releasedAt = Date.now();
    await route.continue();
  });
  return () => releasedAt;
}

/** Signs in on an open dialog while the agent is held back, then follows the button to its answer. */
async function pressAndFollow(page, released) {
  await page.locator('#username').fill(USERNAME);
  await page.locator('#password').fill('test12345');
  const submit = page.getByTestId('login-submit');
  await submit.click();
  expect(released() === null, 'the press came before the agent was ready');
  const pending = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="login-submit"]');
    return b !== null && b.disabled && /Signing in/.test(b.textContent ?? '');
  });
  expect(pending, 'the pressed button shows it is waiting');
  const box = await submit.boundingBox();
  expect(box !== null && box.height >= 44, `the waiting button is a 44px target (${box?.width}x${box?.height})`);
  const { violations } = await new AxeBuilder({ page }).include('form')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blocking.length === 0, `the waiting form has no serious or critical accessibility violations (${blocking.map((v) => v.id).join(', ')})`);

  // Sampled through the wait and the answer: the dialog must never close, and the answer must come.
  let closedAt = null;
  let answer = null;
  const started = Date.now();
  while (Date.now() - started < ANSWER_WITHIN_MS) {
    const s = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="login-submit"]');
      return { present: b !== null, pending: b !== null && b.disabled && /Signing in/.test(b.textContent ?? ''), error: document.getElementById('login-error')?.textContent ?? null };
    });
    if (!s.present && closedAt === null) closedAt = Date.now() - started;
    if (s.present && !s.pending) { answer = s; break; }
    await page.waitForTimeout(50);
  }
  expect(closedAt === null, `the sign-in stays open through the wait (closed after ${closedAt} ms)`);
  expect(answer !== null, 'the sign-in is answered');
  expect(/no account named nobody-here/.test(answer?.error ?? ''), `by the agent, once ready (${answer?.error})`);
  const frames = await page.evaluate(() => window.__agentFrames);
  const ids = frames.map((f) => f.id).filter((id) => id !== null);
  const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
  expect(repeated.length === 0, `no request reached the agent twice (${frames.length} frames, repeated: ${repeated.join(', ')})`);
  const early = frames.filter((f) => released() === null || f.at < released());
  expect(early.length === 0, `nothing reached this tab's agent before it was ready (${early.map((f) => f.type).join(', ')})`);
  expect(frames.some((f) => f.type === SIGN_IN_ASKS), `the sign-in's own request reached the agent once it was ready (${SIGN_IN_ASKS})`);
}

async function pressBeforeReady(engine) {
  console.log(`${engine.name()}: sign in pressed before the agent is ready`);
  const browser = await engine.launch();
  try {
    const context = await browser.newContext(CONTEXT);
    const released = await holdTheAgentBack(context, () => true);
    await context.addInitScript(recordAgentFrames);
    const page = await context.newPage();
    const loaded = Date.now();
    await page.goto(`${ORIGIN}/?onboarding=0`);
    const open = page.getByTestId('sign-in-button');
    await open.waitFor({ state: 'visible', timeout: 10_000 });
    expect(released() === null, `the landing screen is up before the agent is (${Date.now() - loaded} ms)`);
    await open.click();
    const opened = await page.getByTestId('login-submit').waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false);
    expect(opened, 'Sign in opens while the agent is still starting');
    if (opened) await pressAndFollow(page, released);
  } finally { await browser.close(); }
}

/**
 * The tab leading closes, so the one left takes over and starts its own agent, held back past a
 * health poll (10 s): the brief time this tab leads with no transport, in which the old gate read
 * the agent as unreachable and closed the sign-in under the user.
 */
async function pressDuringALeaderChange(engine) {
  console.log(`${engine.name()}: sign in pressed while the tab left takes over`);
  const browser = await engine.launch();
  try {
    const context = await browser.newContext(CONTEXT);
    let holding = false;
    const released = await holdTheAgentBack(context, () => holding);
    const a = await context.newPage();
    await a.goto(`${ORIGIN}/?onboarding=0`);
    await a.getByTestId('sign-in-button').click();
    await a.locator('#username').fill(USERNAME);
    await a.locator('#password').fill('test12345');
    await a.getByTestId('login-submit').click();
    await a.locator('#login-error').waitFor({ state: 'visible', timeout: ANSWER_WITHIN_MS }); // A's agent is up

    holding = true;
    await context.addInitScript(recordAgentFrames);
    const b = await context.newPage();
    await b.goto(`${ORIGIN}/?onboarding=0`);
    await b.getByTestId('sign-in-button').click();
    await b.getByTestId('login-submit').waitFor({ state: 'visible', timeout: 10_000 });
    await b.waitForTimeout(4_000); // B settles as A's follower, its health checks running
    const releasedBeforeB = released();
    await a.close();
    await pressAndFollow(b, () => (released() === releasedBeforeB ? null : released()));
  } finally { await browser.close(); }
}

const procs = [];
try {
  procs.push(await spawned('npx', ['vite', 'preview', '--port', String(UI_PORT), '--strictPort', '--host', '127.0.0.1'], /Local:/,
    { ...process.env, AGENT_PORT: String(LOOPBACK_PORT) }));
  for (const name of chosen) { await pressBeforeReady(engines[name]); await pressDuringALeaderChange(engines[name]); }
} finally {
  for (const p of procs.reverse()) ended(p);
}
console.log(failures.length === 0 ? 'all expectations held' : `${failures.length} expectation(s) failed`);
process.exitCode = failures.length === 0 ? 0 : 1;
