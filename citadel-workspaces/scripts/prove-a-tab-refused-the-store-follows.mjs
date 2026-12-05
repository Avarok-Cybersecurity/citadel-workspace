#!/usr/bin/env node
/**
 * Two tabs of one browser, no installed agent: tab A leads and runs the in-page agent, which holds
 * the browser's store. A's page then stops answering (its main thread busy; its agent's worker
 * keeps the store), so tab B takes leadership and starts its own agent, which is refused the store
 * (`AgentStoreHeldError`). B must give leadership up, say it follows another tab, and the sign-in
 * pressed while B was choosing must be answered by A's agent once A answers again: not failed with
 * the refusal, and not left waiting.
 *
 * On the production build, Chromium and WebKit, ports chosen per run (never 12345), no Docker.
 * The agent library's client rethrows the refusal as itself (typescript-client errors.ts
 * initFailure), and the page follows only on `instanceof AgentStoreHeldError`.
 *
 * Usage (Node 20, from citadel-workspaces/, after `npm run build`):
 *   node scripts/prove-a-tab-refused-the-store-follows.mjs [chromium|webkit ...]
 */
import { chromium, webkit } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { freePort } from './lib/free-port.mjs';
import { ended, spawned } from './lib/spawned.mjs';

const UI_PORT = await freePort();
const LOOPBACK_PORT = await freePort(); // nothing listens: the probe finds no installed agent
const ORIGIN = `http://127.0.0.1:${UI_PORT}`;
// Longer than B needs to notice A is gone (5 s), challenge (1 s) and be refused (3 s), on a loaded machine.
const A_UNRESPONSIVE_MS = 25_000;
const ANSWER_WITHIN_MS = 60_000;

const engines = { chromium, webkit };
const chosen = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['chromium', 'webkit'];
const failures = [];
const expect = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

async function openSignIn(page) {
  await page.getByTestId('sign-in-button').click();
  await page.locator('#username').fill('nobody-here');
  await page.locator('#password').fill('test12345');
}

/** Samples the sign-in button until it stops waiting, returning what it then shows. */
async function waitForAnswer(page, withinMs) {
  const started = Date.now();
  while (Date.now() - started < withinMs) {
    const s = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="login-submit"]');
      return { pending: b !== null && b.disabled && /Signing in/.test(b.textContent ?? ''), error: document.getElementById('login-error')?.textContent ?? null };
    });
    if (!s.pending) return s;
    await page.waitForTimeout(100);
  }
  return { pending: true, error: null };
}

async function twoTabs(engine) {
  console.log(`${engine.name()}: a second tab refused the store`);
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const a = await context.newPage();
    await a.goto(`${ORIGIN}/?onboarding=0`);
    await openSignIn(a);
    await a.getByTestId('login-submit').click();
    const first = await waitForAnswer(a, ANSWER_WITHIN_MS);
    expect(/no account named nobody-here/.test(first.error ?? ''), `tab A's in-page agent answers (${first.error})`);

    const b = await context.newPage();
    let bStartedAnAgent = null;
    const startedAgent = new Promise((resolve) => b.on('worker', (w) => { if (/agent/i.test(w.url())) { bStartedAnAgent = Date.now(); resolve(); } }));
    await b.goto(`${ORIGIN}/?onboarding=0`);
    await openSignIn(b);
    await b.waitForTimeout(4_000); // B settles as A's follower

    const unresponsive = a.evaluate((ms) => { const end = Date.now() + ms; while (Date.now() < end) { /* A's page is busy */ } }, A_UNRESPONSIVE_MS);
    const tookOver = await Promise.race([startedAgent.then(() => true), new Promise((r) => setTimeout(() => r(false), A_UNRESPONSIVE_MS))]);
    expect(tookOver, 'tab B took leadership and started its own agent while A was unresponsive');
    // Pressed while B is choosing its transport: it waits on B's readiness.
    await b.getByTestId('login-submit').click();
    const notice = b.getByTestId('agent-in-another-tab');
    const said = await notice.waitFor({ state: 'visible', timeout: A_UNRESPONSIVE_MS }).then(() => true, () => false);
    // Following is keyed on `instanceof AgentStoreHeldError` (held-store.ts): this is the proof that the
    // library's typed refusal reaches the page through transport.connect as itself.
    expect(said, 'tab B says it works through another tab');
    expect(said && await notice.getAttribute('role') === 'status', 'and says it as a status');
    if (said) {
      const { violations } = await new AxeBuilder({ page: b }).include('[data-testid="agent-in-another-tab"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(blocking.length === 0, `the notice has no serious or critical accessibility violations (${blocking.map((v) => v.id).join(', ')})`);
      const hide = await notice.getByRole('button').boundingBox();
      expect(hide !== null && hide.width >= 44 && hide.height >= 44, `its hide button is a 44px target (${hide?.width}x${hide?.height})`);
    }
    const whileRefused = await b.evaluate(() => document.getElementById('login-error')?.textContent ?? null);
    expect(whileRefused === null, `the sign-in B was waiting on is not failed with the refusal (${whileRefused})`);

    await unresponsive;
    let answer = await waitForAnswer(b, ANSWER_WITHIN_MS);
    expect(!answer.pending, 'tab B\'s sign-in does not wait for ever');
    // The landing page closes Sign in when the agent looks unreachable (use-agent-gate.ts), which a
    // health poll can see in the seconds B leads with no transport; then B signs in again, through A.
    if (await b.getByTestId('login-submit').count() === 0) {
      console.log('  (B\'s sign-in was closed while it led with no transport; signing in again)');
      await openSignIn(b);
      await b.getByTestId('login-submit').click();
      answer = await waitForAnswer(b, ANSWER_WITHIN_MS);
    }
    expect(/no account named nobody-here/.test(answer.error ?? ''), `tab B's sign-in is answered by A's agent (${answer.error})`);
    console.log(`  B started its agent ${bStartedAnAgent === null ? 'never' : 'yes'}`);
  } finally { await browser.close(); }
}

const procs = [];
try {
  procs.push(await spawned('npx', ['vite', 'preview', '--port', String(UI_PORT), '--strictPort', '--host', '127.0.0.1'], /Local:/,
    { ...process.env, AGENT_PORT: String(LOOPBACK_PORT) }));
  for (const name of chosen) await twoTabs(engines[name]);
} finally {
  for (const p of procs.reverse()) ended(p);
}
console.log(failures.length === 0 ? 'all expectations held' : `${failures.length} expectation(s) failed`);
process.exitCode = failures.length === 0 ? 0 : 1;
