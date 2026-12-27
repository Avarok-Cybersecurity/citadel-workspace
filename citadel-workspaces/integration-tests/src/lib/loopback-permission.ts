import type { Browser } from 'playwright';

/**
 * Chromium's loopback permission, granted to every page of `origin` as by someone who uses the
 * desktop agent: while it is `prompt` the page's watch for the agent never dials. The prompt is the
 * browser's own window, which no page script or test can press, and Playwright's grantPermissions
 * has no name for it.
 */
export async function allowLoopback(browser: Browser, origin: string): Promise<void> {
  const cdp = await browser.newBrowserCDPSession();
  // Without a context id the grant lands in Chromium's default context, which no Playwright page is in.
  const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
  for (const browserContextId of browserContextIds) {
    await cdp.send('Browser.setPermission', { permission: { name: 'loopback-network' }, setting: 'granted', origin, browserContextId });
  }
}
