/**
 * The signed-out pages as a first-time visitor meets them on the hosted site: a secure origin that
 * is not loopback, Chrome's local-network permission still to be asked, and no installed agent.
 *
 * `vite preview` on localhost is none of those. A loopback page reaches its agent through its own
 * /ws, so the permission never applies there (accessForPage) and "Allow access to Citadel Agent"
 * never shows: the card, the pill and the first screen's layout were measured without the block
 * that production draws. Here the page is served at https://signed-out.test, fulfilled from the
 * preview by the browser context, so it is a secure context with a host of its own.
 *
 * The permission is read through navigator.permissions.query; headless Chromium has no prompt to
 * show, so the query answers 'prompt', the state a first visit is in. The service worker is
 * blocked: its precache would fetch from a host that only this context can reach.
 */
import { withoutTheInPageAgent } from './preview-world.mjs';

export const SIGNED_OUT_ORIGIN = 'https://signed-out.test';

/** `inPageAgent`: whether the page's own agent may start (a phone's, or a computer with none installed). */
export async function signedOutContext(browser, previewPort, device, { inPageAgent }) {
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
  await context.route(`${SIGNED_OUT_ORIGIN}/**`, async (route) => {
    const url = route.request().url().replace(SIGNED_OUT_ORIGIN, `http://localhost:${previewPort}`);
    // A page closed or navigated away while its request was in flight has no one left to answer.
    await route.fetch({ url }).then((response) => route.fulfill({ response }), () => route.abort().catch(() => undefined)).catch(() => undefined);
  });
  await context.addInitScript(() => {
    const read = navigator.permissions.query.bind(navigator.permissions);
    const LOOPBACK = new Set(['loopback-network', 'local-network-access']);
    navigator.permissions.query = (descriptor) => (LOOPBACK.has(descriptor?.name)
      ? Promise.resolve(Object.assign(new EventTarget(), { name: descriptor.name, state: 'prompt', onchange: null }))
      : read(descriptor));
  });
  // Registered after the origin's route, so it is consulted first (Playwright runs the newest match).
  if (!inPageAgent) await withoutTheInPageAgent(context);
  return context;
}

/**
 * Waits for every finite animation (the card's glide, a fade) to finish, then a beat for layout. The
 * Allow-access breathe repeats forever and moves nothing, so it is not waited for.
 */
export async function settle(page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => undefined)))).catch(() => undefined);
  await page.waitForTimeout(400);
}
