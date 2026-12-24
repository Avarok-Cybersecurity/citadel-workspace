/**
 * Calls across tabs of one browser: signing a tab up, which tab leads, and whether a remote
 * picture is moving. Not a spec (Playwright collects only `*.spec.ts`); it asserts, so it lives
 * beside the specs rather than in `lib/` (see call-helpers.ts).
 */
import { expect } from '@playwright/test';
import { chromium, type Page, type Browser, type BrowserContext } from 'playwright';
import { clearBrowserStorage, waitForAppReady, createAccount, waitForWorkspaceLoaded, closeAnyModals, isHeaded } from '../lib/index.js';
import { config } from '../lib/config.js';
import { CALL_LAUNCH_ARGS, type PeerSession } from './call-helpers.js';
import { chromiumLaunchEnv } from '../lib/chromium-env.js';
import { openContext } from '../lib/test-context.js';

/**
 * A new tab in `context`, signed up as `username`. `clear` wipes the browser's storage first,
 * so only a browser's FIRST tab may pass it: a later tab clearing would sign the others out.
 */
export async function signUp(context: BrowserContext, username: string, password: string, isFirst: boolean, clear: boolean): Promise<PeerSession> {
  const page: Page = await context.newPage();
  await page.goto(config.BASE_URL, { waitUntil: 'commit', timeout: 60_000 });
  if (clear) await clearBrowserStorage(page);
  await waitForAppReady(page, 60_000);
  expect(await createAccount(page, username, { isFirstUser: isFirst, password, uxTracker: null })).toBeTruthy();
  expect(await waitForWorkspaceLoaded(page, 30_000)).toBe(true);
  await closeAnyModals(page);
  return { page, username };
}

export async function newCallBrowser(): Promise<{ browser: Browser; context: BrowserContext }> {
  const browser: Browser = await chromium.launch({ env: chromiumLaunchEnv(process.env), headless: !isHeaded, args: CALL_LAUNCH_ARGS });
  const context: BrowserContext = await openContext(browser, { permissions: ['camera', 'microphone'] });
  return { browser, context };
}

/** Whether the page's tab is the one holding the socket, read from the app itself. */
export async function isLeader(page: Page): Promise<boolean> {
  // The dev server serves the app's modules by path, and this is the same
  // singleton the page runs on; held in a variable so tsc does not resolve it.
  return page.evaluate(async (path: string): Promise<boolean> => {
    const mod: { instanceManager: { isLeader: boolean } } = await import(/* @vite-ignore */ path);
    return mod.instanceManager.isLeader;
  }, '/src/lib/multi-instance/index.ts');
}

/** A remote tile's video clock, which only advances while frames arrive and decode. */
async function remoteVideoTime(page: Page): Promise<number> {
  return page.evaluate((): number => {
    const tiles: Element[] = Array.from(document.querySelectorAll('[data-testid^="participant-tile-"]'))
      .filter((t: Element): boolean => t.getAttribute('data-testid') !== 'participant-tile-self');
    const video: HTMLVideoElement | null = (tiles[0]?.querySelector('video') ?? null) as HTMLVideoElement | null;
    return video ? video.currentTime : -1;
  });
}

export async function expectFramesFlowing(page: Page, timeout: number = 30_000): Promise<void> {
  const before: number = await remoteVideoTime(page);
  await expect.poll(() => remoteVideoTime(page), { timeout, message: 'the remote picture never moved' }).toBeGreaterThan(before);
}
