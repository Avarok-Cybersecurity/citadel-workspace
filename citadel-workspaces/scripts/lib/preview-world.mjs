/**
 * The world a browser-driving gate measures.
 *
 * `vite preview` proxies `/ws` to `127.0.0.1:${AGENT_PORT ?? 12345}`. On a
 * developer's machine that is their live stack; in CI it is nothing at all. So a
 * gate that spawns the preview and says nothing about the agent measures two
 * different applications depending on where it runs — and the difference is not
 * subtle. With no agent the "Connection Failed" modal opens over whatever screen
 * is showing and traps focus, so assertions scoped to `[role="dialog"]` land on
 * the modal rather than the screen they name.
 *
 * That cost a red CI leg and a wrong-surface bug in `check-accessibility.mjs`
 * (round 223). Four more gates had the same shape. The world is pinned here, in
 * one place, so the sixth gate inherits it instead of re-deciding it.
 *
 * A computer with no installed agent now runs the agent inside the page instead
 * (mobile-onboarding/transport-choice.ts), so a closed port alone no longer
 * means "no agent". The gates that measure the no-agent screens also block the
 * in-page agent's module (`withoutTheInPageAgent`): the app then fails within
 * seconds and shows the same "Connection Failed" modal. The in-page default is
 * measured by check:mobile-onboarding and the chip's harness check.
 */
import { spawn } from 'node:child_process';
import { assertDistServesItsWasmClient } from './dist-wasm-client.mjs';

/** Nothing listens here. Deliberate: see above. */
export const CLOSED_AGENT_PORT = 12399;

/**
 * `vite preview` with the agent port pinned closed.
 *
 * Same signature as the `spawn` call it replaces, minus the decision.
 */
export function spawnPreview(appRoot, port) {
  return previewProcess(appRoot, port, false);
}

/**
 * The same preview in a process group of its own, for a gate that stops the server mid-run.
 *
 * Killing the `npx` pid is not a stop on Linux: npm hands the signal to the `sh -c` it runs vite
 * under, and that shell (dash) dies without passing it on, so vite keeps the port. macOS's sh
 * execs vite in its place, which is why it worked there. End it with `endPreviewGroup`.
 */
export function spawnPreviewGroup(appRoot, port) {
  return previewProcess(appRoot, port, true);
}

/** Ends what `spawnPreviewGroup` started: npx, the shell and vite, by the group's id. */
export function endPreviewGroup(proc) {
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error; // ESRCH: nothing left in the group to end.
  }
}

function previewProcess(appRoot, port, ownGroup) {
  // A bundle with no WASM client starts no agent of either kind, and every gate would measure that.
  assertDistServesItsWasmClient(appRoot);
  return spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], {
    cwd: appRoot,
    stdio: 'ignore',
    detached: ownGroup,
    env: { ...process.env, AGENT_PORT: String(CLOSED_AGENT_PORT) },
  });
}

/**
 * Wait for the "Connection Failed" modal and dismiss it.
 *
 * WAIT, do not sample: with the port closed it always arrives, a few seconds
 * after the load. Polling for its absence exits before it shows up on a quick
 * surface and after it shows up on a slow one, so half a run gets measured with
 * it open and half without — which is drift, not a check.
 *
 * Dismissal holds for the rest of the load: the retry state preserves it and
 * only a successful connection clears it. Measured over 30s of continued
 * failure.
 */
export async function dismissConnectionFailure(page, { timeout = 60_000 } = {}) {
  // Once per DOCUMENT, and the document itself is what remembers.
  //
  // Dismissal lasts for the life of the page, so a second call on the same load
  // would wait sixty seconds for a modal that is never coming back. A counter in
  // this module would have to know when the page navigated; a marker on `window`
  // does not — navigation clears it, which is precisely the condition under
  // which the modal returns.
  const alreadyDismissed = await page
    .evaluate(() => window.__retryModalDismissed === true)
    .catch(() => false);
  if (alreadyDismissed) return;

  const modal = page.getByTestId('connection-retry-modal');
  await modal.waitFor({ state: 'visible', timeout });
  // Inside the modal: addressing it as "the last Cancel button" clicked whichever
  // Cancel came last in the DOM, which on the sign-in and settings screens is
  // the underlying dialog's -- closing the screen under test and leaving the
  // modal standing. Since the 2026-12-13 redesign the way out is its × ("Close").
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await modal.waitFor({ state: 'hidden', timeout: 10_000 });
  await page.evaluate(() => { window.__retryModalDismissed = true; }).catch(() => {});
}

/** The in-page agent's WebAssembly module, by the name the build gives it (dist/assets). */
export const IN_PAGE_AGENT_MODULE = /citadel_internal_service_wasm_agent_bg[^/]*\.wasm$/;

/** The in-page agent's worker script, which the page itself fetches (dist/assets). */
export const IN_PAGE_AGENT_WORKER = /in-page-agent\.worker-[^/]*\.js$/;

/**
 * No agent of either kind: abort the in-page agent for every page of `context`.
 *
 * The worker script as well as its module. macOS WebKit fetches the module from inside the worker,
 * where the context's routes do not reach, so refusing the module alone left the agent running
 * there and a "no agent" check measured a page with one. The worker script is the page's own fetch.
 * The service worker precaches that script too; its fetch goes through, or its install fails and
 * the page never says it is ready to work offline.
 */
export async function withoutTheInPageAgent(context) {
  await context.route(IN_PAGE_AGENT_MODULE, (route) => route.abort());
  await context.route(IN_PAGE_AGENT_WORKER, (route) => (route.request().serviceWorker() ? route.continue() : route.abort()));
}

/** The topmost dialog, or the document. Dialogs stack; the top one is the one the user is in. */
export const SCOPE_HELPER = () => {
  window.__gateScope = () => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')];
    return dialogs[dialogs.length - 1] ?? document.body;
  };
};
