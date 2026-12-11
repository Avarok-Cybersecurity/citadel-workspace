/**
 * The document's context menu and table borders in real browsers, on the docs harness's
 * `?collab=` relay (the shipped editor, page view and engine; two pages of one context are two
 * people on one live document). In every engine POLISH_ENGINES names, at 1280 and 390 px wide:
 *
 * - a right click in a table cell replaces the browser's menu with the document's, inside the
 *   viewport, every row at least 44 px tall, with the table's items; a right click outside the
 *   page view leaves the browser's own menu alone;
 * - Insert row below chosen by pointer, and Insert column right reached by Shift+F10 and the
 *   arrow keys, each change the table, and the other person's page shows the change;
 * - the menu key opens it at the caret; Cut with nothing selected says why, and Escape gives the
 *   keys back to the document;
 * - on a phone the ribbon's More opens the same menu at the caret, and a table item chosen there
 *   (Delete column) changes the table;
 * - dragging a column border resizes the column, and the other person's page has the same widths;
 * - axe finds nothing in the open menu, light and dark.
 *
 * CONTEXT_MENU_SHOTS=<dir> saves the menu open at each width, engine and scheme.
 */
import { join } from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { serveDocsHarness } from './lib/docs-harness/serve.mjs';
import { ENGINES } from './lib/polish-harness/run-checks.mjs';

const VIEWPORTS = [{ name: 'desktop', width: 1280, height: 800 }, { name: 'phone', width: 390, height: 844 }];
const ROW_PX = 44;
const SHOTS = process.env.CONTEXT_MENU_SHOTS ?? null;

let failures = 0;
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
  if (!ok) failures += 1;
}

async function open(context, origin, room) {
  const page = await context.newPage();
  await page.goto(`${origin}/?collab=${room}`);
  await page.locator('canvas[data-layer="page"]').first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => window.docsHarnessCollab !== undefined);
  // Every contextmenu event, as the window sees it after the page view has had it.
  await page.evaluate(() => {
    window.contextMenus = [];
    window.addEventListener('contextmenu', (e) => window.contextMenus.push(e.defaultPrevented));
  });
  return page;
}

const tables = (page) => page.evaluate(() => window.docsHarnessCollab.tables());

/**
 * The menu, once the open one is placed and has finished its opening zoom. All of it is read from
 * the page in one go, because between two reads the menu can be a different element: one chosen
 * from a moment ago is still closing, and a wait that held on to that one passed when it left and
 * the new one was measured on its first frame (41.8 px: 44 at 95%). Until Radix has placed the new
 * one it has `animation: none`, so no animation running is not yet an opened menu, and an Escape
 * sent then is lost for good.
 */
async function opened(page) {
  await page.waitForFunction(() => {
    const [menu, ...others] = document.querySelectorAll('[data-testid="docs-context-menu"]');
    return menu !== undefined && others.length === 0 && menu.dataset.state === 'open'
      && menu.style.animationName !== 'none'
      && menu.getAnimations().every((a) => a.playState === 'finished');
  }, undefined, { timeout: 5000 });
  return page.getByTestId('docs-context-menu');
}

/** Waits until `page`'s first table satisfies `ok`; its last reading either way. */
async function tableWhen(page, ok) {
  const deadline = Date.now() + 10_000;
  let last = null;
  while (Date.now() < deadline) {
    [last] = await tables(page);
    if (last !== undefined && ok(last)) return { met: true, table: last };
    await page.waitForTimeout(50);
  }
  return { met: false, table: last };
}

const border = (page, kind, index) => page.locator(`[data-testid="table-border-${kind}"][data-index="${index}"]`).first();

/** The menu, checked where it opened: on screen, 44px rows, nothing axe objects to. */
async function inspectMenu(page, viewport, label) {
  const menu = await opened(page);
  const box = await menu.boundingBox();
  check(box !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
    `${label}: the menu is inside the viewport (${box === null ? 'none' : `${box.x.toFixed(0)},${box.y.toFixed(0)} ${box.width.toFixed(0)}x${box.height.toFixed(0)}`})`);
  const heights = await menu.locator('[role="menuitem"]').evaluateAll((items) => items.map((i) => i.getBoundingClientRect().height));
  check(heights.length > 0 && heights.every((h) => h >= ROW_PX), `${label}: every one of its ${heights.length} rows is at least ${ROW_PX}px (smallest ${Math.min(...heights).toFixed(1)})`);
  const axe = await new AxeBuilder({ page }).include('[data-testid="docs-context-menu"]').analyze();
  check(axe.violations.length === 0, `${label}: axe finds nothing in the menu (${axe.violations.map((v) => `${v.id}: ${v.nodes.length}`).join(', ') || 'clean'})`);
  return menu;
}

async function shot(page, name) {
  if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `context-menu-${name}.png`) });
}

const focused = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);

/**
 * Presses ArrowDown until the focused menu item is `id`; whether it got there. The menu moves
 * focus a task after the key (Radix's roving focus), so each press waits for focus to move.
 */
async function arrowTo(page, id) {
  const trail = [];
  for (let i = 0; i < 40; i++) {
    const at = await focused(page);
    trail.push(at);
    if (at === `docs-menu-${id}`) return true;
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction((was) => (document.activeElement?.getAttribute('data-testid') ?? null) !== was, at, { timeout: 2000 }).catch(() => undefined);
  }
  console.log(`  focus went: ${trail.join(' ')}`);
  return false;
}

async function scenario(engineName, engine, viewport, origin) {
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const label = `${engineName}, ${viewport.width}px`;
  try {
    const room = `${engineName}-${viewport.name}-${Date.now()}`;
    const a = await open(context, origin, room);
    const b = await open(context, origin, room);
    await a.evaluate(async () => {
      await window.docsHarnessCollab.insert('Quarterly plan\n');
      await window.docsHarnessCollab.insertTable(2, 3);
    });
    const placed = await tableWhen(b, (t) => t.rows === 2 && t.cols === 3);
    check(placed.met, `${label}: the other person's page has the 2x3 table`);
    await border(a, 'column', 0).waitFor({ state: 'attached', timeout: 10_000 });

    // Pointer: a right click in the first cell.
    const column = await border(a, 'column', 0).boundingBox();
    const row = await border(a, 'row', 0).boundingBox();
    const cell = { x: (row.x + column.x) / 2, y: (column.y + row.y + row.height / 2) / 2 };
    await a.mouse.click(cell.x, cell.y, { button: 'right' });
    const menu = await inspectMenu(a, viewport, `${label}, light, pointer`);
    check((await a.evaluate(() => window.contextMenus.at(-1))) === true, `${label}: the browser's own menu is replaced inside the page view`);
    check(await menu.getByTestId('docs-menu-row-below').isVisible(), `${label}: a right click in a cell offers the table's items`);
    await shot(a, `${engineName}-${viewport.width}-light-pointer`);
    await a.getByTestId('docs-menu-row-below').click();
    check((await tableWhen(a, (t) => t.rows === 3)).met, `${label}: Insert row below, chosen by pointer, adds a row`);
    check((await tableWhen(b, (t) => t.rows === 3)).met, `${label}: the other person's page shows the added row`);

    // Keyboard: Shift+F10 at the caret, arrows to Insert column right, Enter. The pointer is put
    // out of the way first: resting over the menu, it takes the highlight whenever the menu scrolls.
    await a.mouse.move(1, 1);
    await a.getByTestId('editor-input').focus();
    await a.keyboard.press('Shift+F10');
    await inspectMenu(a, viewport, `${label}, light, Shift+F10`);
    const caret = await a.getByTestId('editor-input').evaluate((el) => el.parentElement.getBoundingClientRect().bottom);
    const top = (await a.getByTestId('docs-context-menu').boundingBox()).y;
    check(Math.abs(top - caret) < 40 || top < caret, `${label}: Shift+F10 opens it at the caret (menu ${top.toFixed(0)}, caret ${caret.toFixed(0)})`);
    check(await arrowTo(a, 'column-right'), `${label}: the arrow keys reach Insert column right`);
    await a.keyboard.press('Enter');
    check((await tableWhen(a, (t) => t.cols === 4)).met, `${label}: Insert column right, chosen by keyboard, adds a column`);
    check((await tableWhen(b, (t) => t.cols === 4)).met, `${label}: the other person's page shows the added column`);

    // On a phone the ribbon's More opens the same menu at the caret, without a long press.
    if (viewport.name === 'phone') {
      await a.getByTestId('docs-ribbon-more').click();
      const actions = a.getByTestId('docs-ribbon-document-actions');
      const offered = await actions.waitFor({ timeout: 3000 }).then(() => true, () => false);
      check(offered, `${label}: the ribbon's More offers Actions`);
      if (offered) {
        await actions.click();
        const viaRibbon = await inspectMenu(a, viewport, `${label}, light, the ribbon's More`);
        check(await viaRibbon.getByTestId('docs-menu-column-delete').isVisible(), `${label}: the ribbon's More opens the menu with the table's items`);
        await a.getByTestId('docs-menu-column-delete').click();
        check((await tableWhen(a, (t) => t.cols === 3)).met, `${label}: Delete column, reached from the ribbon's More, removes a column`);
      }
      await a.getByTestId('docs-ribbon-more').click();
      await a.getByTestId('docs-ribbon-more-panel').waitFor({ state: 'detached', timeout: 3000 });
    }

    // The menu key; an unavailable item says why; Escape gives the keys back.
    await a.getByTestId('editor-input').focus();
    await a.keyboard.press('ContextMenu');
    // Radix takes Escape only a render after focus enters the menu, and an Escape inside that window
    // is lost for good (run 48227817634: 20 ms after the menu appeared, it stayed open).
    await opened(a);
    const cut = a.getByTestId('docs-menu-cut');
    check(await cut.getAttribute('aria-disabled') === 'true' && (await cut.textContent()).includes('Select some text first.'),
      `${label}: with nothing selected, Cut says why it cannot act`);
    await a.keyboard.press('Escape');
    await a.getByTestId('docs-context-menu').waitFor({ state: 'detached', timeout: 5000 });
    check(await a.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'editor-input', `${label}: Escape closes it and the document has the keys again`);

    // A column border dragged.
    const before = (await tables(a))[0].widths;
    const handle = await border(a, 'column', 0).boundingBox();
    const cursor = await border(a, 'column', 0).evaluate((el) => getComputedStyle(el).cursor);
    check(cursor === 'col-resize', `${label}: a column border shows the resize cursor (${cursor})`);
    await a.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await a.mouse.down();
    await a.mouse.move(handle.x + handle.width / 2 + 30, handle.y + handle.height / 2, { steps: 5 });
    await a.mouse.up();
    const resized = await tableWhen(a, (t) => t.widths[0] > before[0]);
    check(resized.met && resized.table.widths[1] < before[1], `${label}: dragging the first column's border widens it from its neighbour (${before.slice(0, 2)} -> ${resized.table?.widths.slice(0, 2)})`);
    const same = await tableWhen(b, (t) => JSON.stringify(t.widths) === JSON.stringify(resized.table?.widths));
    check(same.met, `${label}: the other person's page has the same widths`);

    // Outside the page view the browser's menu is the browser's.
    const shown = await a.evaluate(() => window.contextMenus.length);
    await a.mouse.click(4, 4, { button: 'right' });
    await a.waitForFunction((n) => window.contextMenus.length > n, shown, { timeout: 5000 });
    check((await a.evaluate(() => window.contextMenus.at(-1))) === false && !(await a.getByTestId('docs-context-menu').isVisible()),
      `${label}: a right click outside the page view keeps the browser's own menu`);

    // Dark.
    await a.evaluate(() => document.documentElement.classList.add('dark'));
    await a.getByTestId('editor-input').focus();
    await a.keyboard.press('Shift+F10');
    await inspectMenu(a, viewport, `${label}, dark, Shift+F10`);
    await shot(a, `${engineName}-${viewport.width}-dark-keyboard`);
    await a.keyboard.press('Escape');
  } finally {
    await context.close();
    await browser.close();
  }
}

const harness = await serveDocsHarness();
try {
  for (const [name, engine] of Object.entries(ENGINES)) {
    for (const viewport of VIEWPORTS) {
      console.log(`\n${name}, ${viewport.name}`);
      await scenario(name, engine, viewport, harness.origin);
    }
  }
} finally {
  await harness.close();
}
console.log(failures === 0 ? '\nThe document\'s context menu holds.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
