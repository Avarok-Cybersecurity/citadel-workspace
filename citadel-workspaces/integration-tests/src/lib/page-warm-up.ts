/**
 * Has the UI server serve the page once, before any spec is timed on it.
 *
 * The dev server answers with the app shell, and so passes its healthcheck, before it has bundled a
 * dependency or transformed a module. The first page to open pays for all of it: 37-57s on CI, against
 * 4-7s for the next one. Specs that restart the backend first hid that, because the server went on
 * bundling meanwhile; the one that does not (test:new-features) spent the app's 60s waiting for it.
 *
 * Only the serving is waited for. A page that is served and never draws passes here, and fails where it
 * should: in waitForAppReady, whose time now measures the app alone.
 */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { chromiumLaunchEnv } from './chromium-env.js';
import { config, isCI } from './config.js';
import { openContext } from './test-context.js';

/** Four times the slowest cold start seen on CI (57s, twelve runs). */
export const WARM_UP_WITHIN_MS: number = 240_000;

/** One look at the page, for its modules only. */
export interface PageVisit {
  /** Opens the page and resolves, with how many requests it made, once it asks for nothing more. */
  modulesServed(withinMs: number): Promise<number>;
  close(): Promise<void>;
}

/** A visit in a browser of its own. It never reaches the agent, so it leaves no session or tab behind. */
async function visitInBrowser(): Promise<PageVisit> {
  const browser: Browser = await chromium.launch({
    env: chromiumLaunchEnv(process.env),
    args: isCI ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [],
  });
  return {
    close: () => browser.close(),
    modulesServed: async (withinMs: number): Promise<number> => {
      const context: BrowserContext = await openContext(browser);
      await context.routeWebSocket((url: URL): boolean => url.pathname === '/ws', () => {});
      const page: Page = await context.newPage();
      let requests: number = 0;
      page.on('requestfinished', (): void => { requests += 1; });
      await page.goto(config.BASE_URL, { waitUntil: 'networkidle', timeout: withinMs });
      return requests;
    },
  };
}

export async function warmUp(open: () => Promise<PageVisit> = visitInBrowser): Promise<void> {
  console.log(`  Warming up: having the UI server serve the page once (at most ${WARM_UP_WITHIN_MS / 1000}s)...`);
  const started: number = Date.now();
  const visit: PageVisit = await open();
  try {
    const requests: number = await visit.modulesServed(WARM_UP_WITHIN_MS);
    console.log(`  The page's modules are served (${Date.now() - started}ms, ${requests} requests)`);
  } catch (cause: unknown) {
    throw new Error(
      `The UI server did not finish serving the page's modules within ${WARM_UP_WITHIN_MS / 1000}s. ` +
      'This is the stack starting, not the app: see `docker compose logs ui`.', { cause },
    );
  } finally {
    await visit.close();
  }
}
