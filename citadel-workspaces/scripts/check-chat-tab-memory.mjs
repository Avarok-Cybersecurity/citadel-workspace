/**
 * A chat's open tabs come back, in a real browser (lib/doc-dock-harness with `?tabs=kept`: the
 * shipped pane, the real node transport and the app's own tab memory over this browser's IndexedDB
 * and Web Locks). Two documents are opened from their messages, the second moved before the first
 * (dragged with a mouse at 1280px; "Move left" from its context menu at 390px, opened here by the
 * context-menu event a long press raises), and the first
 * put in front. Then, three times: after a reload, after leaving the chat for the room's page and
 * coming back, and in a second window of the same browser, the document tabs stand in that order,
 * the first is in front and its page is on screen. At each width the tab in front is wholly in the
 * window (a phone's row scrolls to it) and nothing scrolls the page sideways. Chromium and WebKit (POLISH_ENGINES), light theme, reduced motion.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import { ENGINES } from './lib/polish-harness/run-checks.mjs';
import { box, settled } from './lib/doc-dock-harness/measure.mjs';
import { FIRST_DOCUMENT, SECOND_DOCUMENT } from './lib/doc-dock-harness/recent-fixture.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'doc-dock-harness');
const VIEWPORTS = [{ width: 390, height: 844, phone: true }, { width: 1280, height: 800, phone: false }];
const EXPECTED = [`doc-${SECOND_DOCUMENT.id}`, `doc-${FIRST_DOCUMENT.id}`];
const slot = (id) => `[data-testid="chat-tab-slot-doc-${id}"]`;
const tabButton = (id) => `[data-testid="chat-tab-doc-${id}"]`;

let failures = 0;
function check(ok, what) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
}

async function load(page, origin) {
  await page.goto(`${origin}/?tabs=kept`);
  await page.getByText(FIRST_DOCUMENT.title).first().waitFor({ timeout: 30_000 });
}

/** Opens a document from its message and comes back to the conversation where the two take turns. */
async function openFromMessage(page, title) {
  await page.getByText(title).first().click();
  await page.getByTestId('page-view').waitFor({ state: 'visible', timeout: 60_000 });
  await settled(page);
  if (await page.getByTestId('doc-dock').getAttribute('data-dock-view') === 'document') {
    await page.getByTestId('chat-tab-messages').click();
    await settled(page);
  }
}

/** The record the app keeps for the harness's account (cid 1), read from IndexedDB as it stands. */
const keptOrder = (page) => page.evaluate(() => new Promise((done, fail) => {
  const open = indexedDB.open('citadel-workspace');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const get = open.result.transaction('keyValue').objectStore('keyValue').get('cdoc-collab:1:#chat-tabs');
    get.onsuccess = () => { const chat = get.result?.chats?.find((c) => c.key === 'node:harness-channel'); done(chat ? [chat.tabs.map((t) => t.id), chat.active] : null); };
    get.onerror = () => fail(get.error);
  };
}));

async function waitKept(page, first, active) {
  for (let i = 0; i < 50; i += 1) {
    const kept = await keptOrder(page);
    if (kept !== null && kept[0][0] === first && kept[1] === active) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

async function reorder(page, phone) {
  if (phone) {
    await page.locator(tabButton(SECOND_DOCUMENT.id)).click({ button: 'right' });
    await page.getByTestId('tab-move-left').click();
  } else {
    await page.locator(slot(SECOND_DOCUMENT.id)).dragTo(page.locator(slot(FIRST_DOCUMENT.id)));
  }
}

async function restored(page, viewport, label) {
  const ids = page.locator('[data-testid^="chat-tab-doc-"]');
  const shown = await page.locator(`${tabButton(FIRST_DOCUMENT.id)}[aria-current="page"]`).waitFor({ timeout: 30_000 }).then(() => true, () => false);
  check(shown, `${label}: the document left in front is in front`);
  const order = await ids.evaluateAll((els) => els.map((el) => el.dataset.testid.replace('chat-tab-', '')));
  check(JSON.stringify(order) === JSON.stringify(EXPECTED), `${label}: the tabs stand in the order they were left (${order.join(', ')})`);
  const page_ = await page.getByTestId('page-view').waitFor({ state: 'visible', timeout: 60_000 }).then(() => true, () => false);
  check(page_, `${label}: its page is on screen`);
  // The row scrolls sideways where both do not fit (a phone's title bar): the one in front is the one in view.
  const b = await box(page.locator(slot(FIRST_DOCUMENT.id)));
  check(b.x >= -0.5 && b.x + b.width <= viewport.width + 0.5 && b.height >= 43.5, `${label}: the tab in front is wholly inside the window, ${Math.round(b.x)}..${Math.round(b.x + b.width)}, ${Math.round(b.height)}px tall`);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(sideways <= 0, `${label}: nothing scrolls the page sideways (${sideways}px)`);
}

async function run(browser, origin, viewport, engine) {
  const label = `${engine} ${viewport.width}px`;
  console.log(`\n${label}`);
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.phone, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await load(page, origin);
  await openFromMessage(page, FIRST_DOCUMENT.title);
  await openFromMessage(page, SECOND_DOCUMENT.title);
  await reorder(page, viewport.phone);
  await page.locator(tabButton(FIRST_DOCUMENT.id)).click();
  check(await waitKept(page, SECOND_DOCUMENT.id, FIRST_DOCUMENT.id), `${label}: the move and the choice were kept at once`);

  await page.reload();
  await page.getByText(FIRST_DOCUMENT.title).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
  await restored(page, viewport, `${label} after a reload`);

  await page.getByTestId('node-tab-content').click();
  await page.getByText("The room's page.").waitFor({ timeout: 10_000 });
  await page.getByTestId('node-tab-app:harness.chat').click();
  await restored(page, viewport, `${label} on going back to the chat`);

  const second = await context.newPage();
  second.on('pageerror', (e) => problems.push(e.message));
  await load(second, origin).catch(() => undefined);
  await restored(second, viewport, `${label} in a second window`);
  check(problems.length === 0, `${label}: no page errors ${problems.slice(0, 2).join(' | ')}`);
  await context.close();
}

const harness = await serveHarness(ROOT);
try {
  for (const [engine, type] of Object.entries(ENGINES)) {
    const browser = await type.launch();
    try {
      for (const viewport of VIEWPORTS) await run(browser, harness.origin, viewport, engine);
    } finally {
      await browser.close();
    }
  }
} finally {
  await harness.close();
}
console.log(failures === 0 ? '\nAll chat tab memory checks passed.' : `\n${failures} chat tab memory check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
