/**
 * Someone quits their desktop agent and goes on in the browser.
 *
 * Found live (work.avarok.net, agent 0.15.34, 2026-12-22): the owner quit the desktop agent and
 * could not sign in. The page kept treating the quit agent as the only one, never started its own,
 * and showed "Something went wrong: Leader failed to send request: Not reconnecting to the Citadel
 * agent yet ...". Now (mobile-onboarding/agent-presence.ts): after a short grace the page runs
 * Citadel itself, from the copy it kept of the desktop agent's accounts, and says so; when the agent
 * starts again, the page hands back to it.
 *
 * The browser keeps that copy only once its own agent has held the account
 * (return-to-installed-agent.ts `everUsed`), so the person here starts in the browser, as everyone
 * without the desktop agent does, and the desktop agent takes over when it starts.
 *
 * The desktop agent is a real process this spec quits and starts (lib/desktop-agent.ts); the
 * in-page agent reaches the server through a TLS edge, as in lib/in-page-agent.ts. The person's own
 * agent (127.0.0.1:12345, local.avarok.net) is refused to the page throughout.
 *
 * Needs DESKTOP_AGENT_COMMAND and DESKTOP_AGENT_PORT, the agent's port also being what the dev
 * page's /ws reaches (vite.config.ts AGENT_PORT). The agent signs the account in over the edge, whose
 * certificate is the test's own: a development build (`--features self-signed-servers`, `--dangerous true`).
 */
import { expect, type Browser, type BrowserContext, type BrowserType, type Page } from '@playwright/test';
import { chromium, webkit } from 'playwright';
import { createAccount } from '../lib/account.js';
import { chromiumLaunchEnv } from '../lib/chromium-env.js';
import { config, isCI, isHeaded } from '../lib/config.js';
import { forwardConsole } from '../lib/forward-console.js';
import { signedInAs } from '../lib/signed-in-as.js';
import { waitForWorkspaceLoaded } from '../lib/modals.js';
import { SIGN_IN_FORM } from '../lib/sign-in-form.js';
import { startTlsEdge, WEB_SERVER, type TlsEdge } from '../lib/in-page-agent.js';
import { blockThePersonsAgent, desktopAgent, desktopAgentGiven, type DesktopAgent } from '../lib/desktop-agent.js';
import { openContext } from '../lib/test-context.js';
import { test } from '../fixtures/answered-test.js';

/**
 * Test bounds (PCND). The page waits AGENT_PRESENCE_TIMING.graceAfterLossMs (5 s), then for the
 * desktop agent's lease on the browser's copy to lapse (IN_PAGE_AGENT.leaseTtlMs, 30 s), then starts
 * its own agent and signs the session in again.
 */
const FALLBACK_WITHIN_MS: number = 90_000;
/** Two mirrors after the takeover's sign-in (MIRROR_INSTALLED_AGENT_EVERY_MS, 10 s), with margin. */
const MIRRORED_AFTER_MS: number = 25_000;
/** The watch for the desktop agent probes at 5 s, then backs off to a minute (INSTALLED_AGENT_WATCH). */
const HANDED_OVER_WITHIN_MS: number = 150_000;

const IN_BROWSER = '[data-testid="agent-in-browser"]';
const RAW: RegExp = /Leader failed to send request|Not reconnecting to the Citadel agent|Something went wrong/;

interface SeenWindow extends Window { rawErrors: string[] }

/** Keeps every raw error the page draws, however briefly. */
const keepRawErrors = (page: Page): Promise<void> => page.evaluate((pattern: string): void => {
  const seen: string[] = [];
  (window as unknown as SeenWindow).rawErrors = seen;
  const raw: RegExp = new RegExp(pattern);
  new MutationObserver((): void => {
    const text: string = document.body.innerText;
    const hit: RegExpMatchArray | null = text.match(raw);
    if (hit !== null && !seen.includes(hit[0])) seen.push(hit[0]);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}, RAW.source);
const rawErrors = (page: Page): Promise<string[]> => page.evaluate((): string[] => (window as unknown as SeenWindow).rawErrors ?? []);

interface SocketWindow extends Window { desktopSockets: WebSocket[] }

/** Records the page's sockets to the desktop agent (the dev page's same-origin `/ws`). */
function recordDesktopSockets(): void {
  const sockets: WebSocket[] = [];
  (window as unknown as SocketWindow).desktopSockets = sockets;
  const Native: typeof WebSocket = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (new URL(String(url), location.href).pathname === '/ws') sockets.push(this);
    }
  };
}

/** Whether the page has a socket open to the desktop agent now. */
const onTheDesktopAgent = (page: Page): Promise<boolean> => page.evaluate((): boolean =>
  ((window as unknown as SocketWindow).desktopSockets ?? []).some((s: WebSocket): boolean => s.readyState === WebSocket.OPEN));

async function shoot(page: Page, engine: string, name: string): Promise<void> {
  for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${config.SCREENSHOTS_DIR}/agent-fallback-${engine}-${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

/**
 * Chromium's loopback permission, granted as by someone who uses the desktop agent: while it is
 * `prompt` the page's watch for the agent never dials. Playwright's grantPermissions has no name for it.
 */
async function allowLoopback(browser: Browser): Promise<void> {
  const cdp = await browser.newBrowserCDPSession();
  // Without a context id the grant lands in Chromium's default context, which no Playwright page is in.
  const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
  for (const browserContextId of browserContextIds) {
    await cdp.send('Browser.setPermission', { permission: { name: 'loopback-network' }, setting: 'granted', origin: new URL(config.BASE_URL).origin, browserContextId });
  }
}

async function launch(engine: 'chromium' | 'webkit', edge: TlsEdge): Promise<Browser> {
  const type: BrowserType = engine === 'chromium' ? chromium : webkit;
  const args: string[] = engine === 'chromium'
    ? [`--ignore-certificate-errors-spki-list=${edge.spki}`, ...(isCI ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [])]
    : [];
  return type.launch({ headless: !isHeaded, args, ...(engine === 'chromium' ? { env: chromiumLaunchEnv(process.env) } : {}) });
}

for (const engine of ['chromium', 'webkit'] as const) {
  test.describe(`${engine}: a desktop agent that quits and comes back`, () => {
    test.skip(!desktopAgentGiven, 'DESKTOP_AGENT_COMMAND and DESKTOP_AGENT_PORT name a desktop agent this spec may quit; the Docker stack\u2019s cannot be');
    test.setTimeout(480_000);
    let edge: TlsEdge;
    let agent: DesktopAgent;
    let browser: Browser | undefined;

    test.beforeAll(async () => { edge = await startTlsEdge(); agent = desktopAgent(); });
    test.afterAll(async () => { await agent?.quit(); edge?.close(); });
    test.afterEach(async () => { await browser?.close(); });

    test('the browser takes over without a sign-in, says so, and hands back when the agent returns', async () => {
      browser = await launch(engine, edge);
      // WebKit has no SPKI switch: the edge's certificate is the test's own.
      const context: BrowserContext = await openContext(browser, { viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
      await blockThePersonsAgent(context);
      await context.addInitScript(recordDesktopSockets);
      if (engine === 'chromium') await allowLoopback(browser);
      const page: Page = await context.newPage();
      forwardConsole(page, engine);
      if (engine === 'chromium') {
        await page.goto(config.BASE_URL, { waitUntil: 'commit' });
        expect(await page.evaluate(async (): Promise<string> => (await navigator.permissions.query({ name: 'loopback-network' as PermissionName })).state)).toBe('granted');
      }
      const username: string = `pw_fallback_${engine}_${Date.now()}`;

      await test.step('signs up in the browser, with no desktop agent yet', async () => {
        expect(await createAccount(page, username, { server: WEB_SERVER, password: config.DEFAULT_PASSWORD }), 'registered').toBe(true);
        expect(await waitForWorkspaceLoaded(page), 'workspace loaded').toBe(true);
        expect(await signedInAs(page)).toBe(username);
        expect(await onTheDesktopAgent(page)).toBe(false);
        // Never seen a desktop agent here: nothing to say about one.
        await expect(page.locator(IN_BROWSER)).toHaveCount(0);
      });

      await test.step('the desktop agent starts and takes over, signed in once', async () => {
        await agent.start();
        await expect.poll(() => onTheDesktopAgent(page), { timeout: HANDED_OVER_WITHIN_MS }).toBe(true);
        expect(await signedInAs(page, 60_000)).toBe(username);
        await expect(page.locator(SIGN_IN_FORM)).toHaveCount(0);
        // The page copies the desktop agent's accounts back into the browser on a schedule.
        await page.waitForTimeout(MIRRORED_AFTER_MS);
      });

      await test.step('the desktop agent quits: the browser runs Citadel, still signed in', async () => {
        await keepRawErrors(page);
        await agent.quit();
        await expect.poll(() => onTheDesktopAgent(page)).toBe(false);
        await expect(page.locator(IN_BROWSER)).toBeVisible({ timeout: FALLBACK_WITHIN_MS });
        await expect(page.locator(IN_BROWSER)).toContainText('Your Citadel agent isn’t running. You’re using Citadel in this browser.');
        await expect(page.locator(IN_BROWSER).getByRole('link', { name: /Start or install the agent/ })).toBeVisible();
        expect(await signedInAs(page, 60_000), 'the same person, with no password asked').toBe(username);
        expect(await rawErrors(page), 'no raw connection error reached the screen').toEqual([]);
        await shoot(page, engine, 'in-browser');
      });

      await test.step('a page opened while it is quit signs in through the browser by itself', async () => {
        await page.reload({ waitUntil: 'commit' });
        expect(await waitForWorkspaceLoaded(page, FALLBACK_WITHIN_MS), 'workspace loaded on the in-page agent').toBe(true);
        expect(await signedInAs(page, 60_000)).toBe(username);
        await expect(page.locator(SIGN_IN_FORM)).toHaveCount(0);
        await expect(page.locator(IN_BROWSER)).toBeVisible({ timeout: 30_000 });
        expect(await onTheDesktopAgent(page)).toBe(false);
        await keepRawErrors(page);
        await shoot(page, engine, 'signed-in');
      });

      await test.step('the desktop agent starts again: the page hands back to it, signed in once', async () => {
        await agent.start();
        await expect.poll(() => onTheDesktopAgent(page), { timeout: HANDED_OVER_WITHIN_MS }).toBe(true);
        await expect(page.locator(IN_BROWSER)).toHaveCount(0);
        expect(await signedInAs(page, 60_000)).toBe(username);
        await expect(page.locator(SIGN_IN_FORM)).toHaveCount(0);
        expect(await rawErrors(page), 'no raw connection error reached the screen').toEqual([]);
      });
    });
  });
}
