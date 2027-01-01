/**
 * A live document open in a chat, measured in a real browser on the shipped pane, the real Docs
 * canvas and the real cdoc wasm (lib/doc-dock-harness). jsdom has no layout, so none of this is
 * visible to a unit test.
 *
 * Room for the page, in a room as the app frames it (top bar, office header, the room's tabs): at
 * 2000x1080 and 1280x800 the page view is at least 68% of the window's height, and above the
 * ribbon (its tabs and toolbar on one row) stand two rows of chrome and no more: the office header,
 * holding the room's tabs, and the document's title bar, holding the chat's tabs, the roster, the
 * "shared with" chip, rename and Download as. On a phone (390x844, 375x667), PHONE_PAGE_SHARE, and
 * (lib/doc-dock-harness/phone.mjs) a ONE-row ribbon whose More reaches every control the desktop
 * ribbon has, by keyboard as by pointer, under a title bar that holds the chat's tabs.
 *
 * Side by side: from 1024px the conversation is docked right of the document and never over it;
 * below, the two take turns in tabs. Messages shows the conversation alone at full width, the
 * document closed and nothing docked; folding leaves a control on screen to unfold it.
 *
 * Fit: nothing scrolls the page sideways, no control of the chrome covers another or leaves its
 * bar, each is a 44px target, and axe finds nothing serious or critical; at every width, light
 * and dark.
 *
 * Motion: opening slides the conversation into the dock (Full), fades it (Lite: a swapped
 * keyframe, never a zeroed variable), or does not move it (reduced motion).
 *
 * Finish (lib/doc-dock-harness/polish.mjs): the title bar's and the Messages header's bottom
 * borders are one line; a 64-hex hash wraps inside every bubble kind, at full width and docked;
 * the docked conversation is resized by dragging or keying its separator, inside its range, and the
 * width survives a reload, at 1280 and 1920.
 *
 * Recent (lib/doc-dock-harness/recent.mjs): two documents opened, a sign-out and back in, and the
 * one opened last is the chat's Recent menu's first row, reopened in two presses, on a phone by
 * pointer and on a desktop by keyboard; 44px rows, axe, light and dark, no motion when reduced.
 */
import { AxeBuilder } from '@axe-core/playwright';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import { ENGINES } from './lib/polish-harness/run-checks.mjs';
import { box, chromeControls, inside, openDocument, overlaps, recordMotion, recordedMotion, settled } from './lib/doc-dock-harness/measure.mjs';
import { recentSurvivesSignOut } from './lib/doc-dock-harness/recent.mjs';
import { dividersMeet, longTokensWrap, resizable, tabsReturn, twoRowsOverRibbon } from './lib/doc-dock-harness/polish.mjs';
import { DOCKS_FROM_PX, HEADER_WIDTHS, ROOMY_PX, nameBesideTabs } from './lib/doc-dock-harness/name-beside-tabs.mjs';
import { phoneRibbon, phoneRows, reachableAtDesktop } from './lib/doc-dock-harness/phone.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'doc-dock-harness');
const DESKTOPS = [{ width: 2000, height: 1080 }, { width: 1280, height: 800 }];
const PHONES = [{ width: 390, height: 844 }, { width: 375, height: 667 }];
/**
 * The page's share of the window's height. Measured without the app's frame: 0.83 and 0.77 at the
 * two desktops (0.60 before the dock). The page now stands in a room as the app frames it (its top
 * bar and office header): 0.695 at 1280x800 with the room's tabs in the header, 0.60 with them and
 * the roster on rows of their own.
 */
const DESKTOP_PAGE_SHARE = 0.68;
/**
 * On a phone, by viewport, in the room's frame (top bar, office header, the room's tabs on their
 * own row: a phone has no room beside the breadcrumbs). 0.658 and 0.567 with the ribbon one row
 * and the chat's tabs in the title bar; 0.489 and 0.354 with the ribbon's three rows and the tabs'
 * own row, 0.443 and 0.295 before the roster moved into the title bar. Just under what is met, so
 * any row added back is caught.
 */
const PHONE_PAGE_SHARE = { 390: 0.65, 375: 0.56 };
/** One row of 44px targets, its padding and border. */
const ONE_ROW_PX = 60;
const MIN_TARGET = 44;
const SERIOUS = ['serious', 'critical'];
const CONVERSATION = '[data-testid="doc-dock-conversation"]';
/** Where the separator is proven: a laptop and a 1080p monitor. */
const RESIZE_VIEWPORTS = [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }];

let failures = 0;
/** Every control the desktop ribbon offers, read once at a desktop: what the phone's must reach. */
let desktopRibbon = null;
function check(ok, what) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
}

async function opened(browser, viewport, theme, motion, query = '', hasTouch = false) {
  const context = await browser.newContext({ viewport, hasTouch, reducedMotion: motion === 'reduced' ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  await page.goto(`${harness.origin}/?theme=${theme}${motion === 'lite' ? '&motion=lite' : ''}${query}`);
  await page.getByText('Engine notes, second draft').first().waitFor({ timeout: 30_000 });
  return { context, page };
}

async function pageRoom(page, viewport, label, share) {
  const view = await box(page.getByTestId('page-view'));
  const visible = Math.min(view.y + view.height, viewport.height) - Math.max(view.y, 0);
  check(visible >= viewport.height * share, `${label}: the page view is ${(visible / viewport.height).toFixed(3)} of the window's height (needs ${share})`);
}

async function ribbonRows(page, label) {
  await twoRowsOverRibbon(page, label, check);
  const ribbon = await box(page.getByTestId('docs-ribbon'));
  const view = await box(page.getByTestId('page-view'));
  check(ribbon.height <= ONE_ROW_PX && Math.abs(view.y - (ribbon.y + ribbon.height)) <= 1, `${label}: the ribbon (${ribbon.height}px) is one row, right over the page`);
  const tabs = await box(page.getByRole('tablist', { name: 'Ribbon' }));
  const toolbar = await box(page.locator('[data-testid="docs-ribbon"] [role="toolbar"]').first());
  check(Math.abs(tabs.y + tabs.height / 2 - (toolbar.y + toolbar.height / 2)) <= 2, `${label}: the ribbon's tabs and its toolbar share one row`);
}

async function fits(page, viewport, label) {
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(sideways <= 0, `${label}: nothing scrolls the page sideways (${sideways}px)`);
  const controls = await chromeControls(page);
  check(controls.length >= 8, `${label}: the chrome's controls were found (${controls.length})`);
  const small = controls.filter((c) => c.width < MIN_TARGET - 0.5 || c.height < MIN_TARGET - 0.5).map((c) => `${c.id} ${Math.round(c.width)}x${Math.round(c.height)}`);
  check(small.length === 0, `${label}: every chrome control is a 44px target ${small.slice(0, 5).join(' | ')}`);
  const offscreen = controls.filter((c) => c.x < -0.5 || c.x + c.width > viewport.width + 0.5).map((c) => c.id);
  check(offscreen.length === 0, `${label}: every chrome control is inside the window ${offscreen.slice(0, 5).join(' | ')}`);
  const covered = [];
  controls.forEach((a, i) => controls.slice(i + 1).forEach((b) => { if (overlaps(a, b)) covered.push(`${a.id} / ${b.id}`); }));
  check(covered.length === 0, `${label}: no chrome control covers another ${covered.slice(0, 4).join(' | ')}`);
  const row = page.locator('[data-testid$="-toolbar-row"]').first();
  if (await row.count() > 0) {
    const r = await box(row);
    const out = await row.locator('[data-roving-item]').evaluateAll((els, bound) => els.map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0 && b.right > bound + 0.5).length, r.x + r.width);
    check(out === 0, `${label}: no toolbar control runs past its row (${out})`);
  }
  const { violations } = await new AxeBuilder({ page }).include('#root').analyze();
  const serious = violations.filter((v) => SERIOUS.includes(v.impact)).flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`));
  check(serious.length === 0, `${label}: axe finds nothing serious or critical ${serious.slice(0, 4).join(' | ')}`);
}

/**
 * Messages shows the conversation alone, as wide as the chat: the document closed, nothing docked,
 * no fold control, the composer holding the keyboard. It once kept the document on screen with the
 * conversation docked beside it, because the dock remembered the document chosen last.
 */
async function messagesAlone(page, viewport, label) {
  await page.getByTestId('chat-tab-messages').first().click();
  await settled(page);
  const view = await page.getByTestId('doc-dock').getAttribute('data-dock-view');
  const documents = await page.getByTestId('doc-dock-document').count() + await page.getByTestId('page-view').count();
  const chat = await box(page.getByTestId('doc-dock'));
  const conversation = await box(page.getByTestId('doc-dock-conversation'));
  const focus = await page.evaluate(() => document.activeElement?.closest('[data-testid="doc-dock-conversation"]') !== null && document.activeElement?.tagName === 'TEXTAREA');
  check(view === 'conversation' && documents === 0 && await page.getByTestId('doc-dock-fold').count() === 0 && Math.abs(conversation.width - chat.width) <= 1 && focus,
    `${label}: Messages shows the conversation alone at the chat's full width (${Math.round(conversation.width)} of ${Math.round(chat.width)}px), the document closed, nothing docked, the composer focused (view ${view}, ${documents} document part(s))`);
}

async function desktop(browser, viewport, theme) {
  const label = `${viewport.width}x${viewport.height} ${theme}`;
  const { context, page } = await opened(browser, viewport, theme, 'reduced');
  await longTokensWrap(page, CONVERSATION, `${label} full width`, check);
  await openDocument(page);
  check(await page.getByTestId('doc-dock').getAttribute('data-dock-view') === 'docked', `${label}: the conversation docks beside the document`);
  await longTokensWrap(page, CONVERSATION, `${label} docked`, check);
  const doc = await box(page.getByTestId('doc-dock-document'));
  const dock = await box(page.getByTestId('doc-dock-conversation'));
  check(dock.x >= doc.x + doc.width - 0.5 && dock.x + dock.width <= viewport.width + 0.5, `${label}: the docked conversation sits right of the document, never over it`);
  await pageRoom(page, viewport, label, DESKTOP_PAGE_SHARE);
  await ribbonRows(page, label);
  await fits(page, viewport, label);
  desktopRibbon ??= await reachableAtDesktop(page);
  await messagesAlone(page, viewport, label);
  await page.locator('[data-testid^="chat-tab-doc-"]').first().click();
  await settled(page);
  check(await page.getByTestId('doc-dock').getAttribute('data-dock-view') === 'docked', `${label}: the document's tab brings it back, the conversation docked beside it`);
  await page.getByTestId('doc-dock-fold').click();
  await settled(page);
  const unfold = page.getByTestId('doc-dock-unfold');
  check(await unfold.isVisible() && inside(await box(unfold), { x: 0, y: 0, ...viewport }), `${label}: folded, the control that unfolds it is on screen`);
  await fits(page, viewport, `${label} folded`);
  await unfold.click();
  await settled(page);
  check(await page.getByTestId('doc-dock-fold').isVisible(), `${label}: unfolded, the control that folds it is on screen`);
  await dividersMeet(page, viewport.height, label, check);
  await page.locator('[aria-label^="Close "]').first().click();
  await settled(page);
  await tabsReturn(page, label, check);
  check(page.problems.length === 0, `${label}: no page errors ${page.problems.slice(0, 2).join(' | ')}`);
  await context.close();
}

async function phone(browser, viewport, theme) {
  const label = `${viewport.width}x${viewport.height} ${theme}`;
  const { context, page } = await opened(browser, viewport, theme, 'reduced');
  await openDocument(page);
  check(await page.getByTestId('doc-dock').getAttribute('data-dock-view') === 'document', `${label}: below the breakpoint the document takes its tab`);
  await pageRoom(page, viewport, label, PHONE_PAGE_SHARE[viewport.width]);
  await phoneRows(page, label, check);
  await phoneRibbon(page, viewport, label, desktopRibbon, check);
  await fits(page, viewport, label);
  // First: a second copy of the tabs is phoneRows' failure, not a reason to stop here.
  await messagesAlone(page, viewport, label);
  await longTokensWrap(page, CONVERSATION, label, check);
  check(page.problems.length === 0, `${label}: no page errors ${page.problems.slice(0, 2).join(' | ')}`);
  await context.close();
}

async function motion(browser, tier) {
  const viewport = { width: 1280, height: 800 };
  const { context, page } = await opened(browser, viewport, 'light', tier);
  await recordMotion(page);
  await openDocument(page);
  const started = (await recordedMotion(page)).filter((m) => m.part === 'doc-dock-conversation');
  const expected = { full: 'dock-slide', lite: 'dock-fade' }[tier];
  if (tier === 'reduced') check(started.every((m) => Number.parseFloat(m.duration) <= 0.001), `reduced motion: the conversation does not move into the dock (${JSON.stringify(started)})`);
  else check(started.length > 0 && started.every((m) => m.name === expected), `${tier} motion: the conversation's move into the dock is ${expected} (${JSON.stringify(started)})`);
  await context.close();
}

/** The breakpoint, beside the app's 16rem sidebar: docked at 1024px, tabs just under it. */
async function breakpoint(browser) {
  for (const [width, view] of [[1024, 'docked'], [1000, 'document']]) {
    const { context, page } = await opened(browser, { width, height: 768 }, 'light', 'reduced');
    await openDocument(page);
    check(await page.getByTestId('doc-dock').getAttribute('data-dock-view') === view, `${width}px: the document opens ${view === 'docked' ? 'beside the conversation' : 'in its tab'}`);
    await context.close();
  }
}

const harness = await serveHarness(ROOT);
try {
  for (const [engine, type] of Object.entries(ENGINES)) {
    const browser = await type.launch();
    try {
      for (const theme of ['light', 'dark']) {
        for (const viewport of DESKTOPS) { console.log(`\n${engine}, ${viewport.width}px, ${theme}`); await desktop(browser, viewport, theme); }
        for (const viewport of PHONES) { console.log(`\n${engine}, ${viewport.width}px, ${theme}`); await phone(browser, viewport, theme); }
        // Under a deep path the row, which also holds full screen, leaves the name too little at the narrowest docking width: it joins the header from the roomy one.
        for (const [room, upFrom] of [['deep', ROOMY_PX], ['engine', DOCKS_FROM_PX]]) {
          for (const viewport of HEADER_WIDTHS) await nameBesideTabs((query, touch) => opened(browser, viewport, theme, 'reduced', `&room=${room}${query}`, touch), viewport, upFrom, `${engine}, ${room} room, ${viewport.width}px ${theme}`, check);
        }
        for (const viewport of RESIZE_VIEWPORTS) {
          console.log(`\n${engine}, resize, ${viewport.width}px, ${theme}`);
          const { context, page } = await opened(browser, viewport, theme, 'reduced');
          await resizable(page, `${viewport.width}px ${theme}`, check);
          await context.close();
        }
        for (const [viewport, input] of [[DESKTOPS[1], 'keyboard'], [PHONES[0], 'pointer']]) {
          console.log(`\n${engine}, Recent, ${viewport.width}px, ${theme}`);
          await recentSurvivesSignOut(() => opened(browser, viewport, theme, 'reduced'), viewport, theme, input, check);
        }
      }
      console.log(`\n${engine}, motion and breakpoint`);
      for (const tier of ['full', 'lite', 'reduced']) await motion(browser, tier);
      await breakpoint(browser);
    } finally {
      await browser.close();
    }
  }
} finally {
  await harness.close();
}
console.log(failures === 0 ? '\nAll doc dock checks passed.' : `\n${failures} doc dock check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
