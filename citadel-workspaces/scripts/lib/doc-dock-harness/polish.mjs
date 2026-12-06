/**
 * The doc view's finish, measured on the doc-dock harness (check-doc-dock-geometry.mjs):
 *
 * Dividers: the document's title bar and the docked conversation's "Messages" header share one
 * height (`.doc-chrome-row`), so their bottom borders are one line: heights and bottoms equal to
 * 0.5px, at four widths, with the dock at its narrowest and the document at its least. There too
 * the title bar's text stays clear of its controls (title-bar.mjs), and docked at its narrowest
 * every hash bubble still wraps inside the conversation.
 *
 * Long tokens: every bubble holding a 64-hex hash (own and a member's, text, markdown, replies),
 * at full width and docked: each line of its text inside the bubble, the bubble inside the
 * conversation. A text check cannot see either: clipped text is still in the DOM.
 *
 * Rows: in a room, two rows of chrome over the ribbon: the office header, holding the room's tabs,
 * and the document's title bar, holding the chat's tabs and the roster ("2 members, 2 online").
 *
 * Resize: the separator is a window splitter (role, value, range); a drag and the keys move it,
 * inside its range, never leaving the document under its least width; the width survives a reload.
 */
import { box, inside, openDocument, settled } from './measure.mjs';
import { titleBarTextClear } from './title-bar.mjs';

/** dock-geometry.ts: the document's least width, the conversation's, the most it may be dragged to, one key's step. */
const DOC_MIN_PX = 480;
const DOCK_MIN_PX = 320;
const DOCK_RESIZE_MAX_PX = 720;
const KEY_STEP_PX = 16;
const ALIGN_WIDTHS = [1024, 1280, 1600, 2000];
const HALF_PX = 0.5;

/** The separator's keys: the dock at its narrowest, then at its widest (the document at its least). */
const EXTREMES = [['Home', 'dock narrowest'], ['End', 'document least']];
const CONVERSATION = '[data-testid="doc-dock-conversation"]';

export async function dividersMeet(page, height, label, check) {
  for (const width of ALIGN_WIDTHS) {
    await page.setViewportSize({ width, height });
    await settled(page);
    for (const [key, extreme] of EXTREMES) {
      await page.getByTestId('doc-dock-separator').focus();
      await press(page, key);
      await settled(page);
      const at = `${label} at ${width}px, ${extreme}`;
      const bar = await box(page.locator('[data-testid="document-host"] > header'));
      const head = await box(page.locator('[data-testid="doc-dock-conversation"] > div').first());
      const [a, b] = [bar.y + bar.height, head.y + head.height];
      check(Math.abs(a - b) <= HALF_PX && Math.abs(bar.height - head.height) <= HALF_PX,
        `${at}: the title bar (${bar.height}px, bottom ${a}) and the Messages header (${head.height}px, bottom ${b}) are one height and one line`);
      await titleBarTextClear(page, at, check);
      if (key === 'Home') await longTokensWrap(page, CONVERSATION, at, check);
    }
  }
}

/** Each hash bubble's text lines and box, against the bubble and against `scope` (the conversation). */
function bubbleBoxes(page, scope) {
  return page.evaluate((scopeSelector) => {
    const area = document.querySelector(scopeSelector).getBoundingClientRect();
    return [...document.querySelectorAll('[data-message-id^="hash-"]')].map((anchor) => {
      const bubble = anchor.querySelector('[data-testid="message-bubble"]');
      const b = bubble.getBoundingClientRect();
      const lines = [];
      const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.textContent.trim() === '') continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) if (r.width > 0) lines.push({ left: r.left, right: r.right });
      }
      return { id: anchor.dataset.messageId, bubble: { left: b.left, right: b.right }, area: { left: area.left, right: area.right }, lines };
    });
  }, scope);
}

export async function longTokensWrap(page, scope, label, check) {
  const found = await bubbleBoxes(page, scope);
  check(found.length === 6, `${label}: the six hash bubbles were found (${found.length})`);
  for (const { id, bubble, area, lines } of found) {
    const out = lines.filter((l) => l.left < bubble.left - HALF_PX || l.right > bubble.right + HALF_PX).length;
    check(lines.length > 0 && out === 0, `${label}: ${id}'s text stays inside its bubble (${out} of ${lines.length} lines out)`);
    const within = bubble.left >= area.left - HALF_PX && bubble.right <= area.right + HALF_PX;
    check(within, `${label}: ${id}'s bubble (${Math.round(bubble.left)}..${Math.round(bubble.right)}) stays inside the conversation (${Math.round(area.left)}..${Math.round(area.right)})`);
  }
}

const flush = (a, b) => Math.abs(a - b) <= 1;

export async function twoRowsOverRibbon(page, label, check) {
  const top = await box(page.getByTestId('top-bar-stand-in'));
  const header = await box(page.getByTestId('office-header-slot').locator('xpath=..'));
  const bar = await box(page.locator('[data-testid="document-host"] > header'));
  const ribbon = await box(page.getByTestId('docs-ribbon'));
  const stacked = flush(header.y, top.y + top.height) && flush(bar.y, header.y + header.height) && flush(ribbon.y, bar.y + bar.height);
  check(stacked, `${label}: the office header and the title bar are the only rows over the ribbon (${[top, header, bar, ribbon].map((b) => Math.round(b.y)).join(' / ')})`);
  check(inside(await box(page.getByTestId('node-tab-row')), header), `${label}: the room's tabs stand in the office header's row`);
  check(await page.getByTestId('node-chat-header').count() === 0, `${label}: the channel header takes no row of its own`);
  const roster = page.locator('[data-testid="document-host"] > header [data-testid="node-chat-roster"]');
  const said = await roster.count() === 1 ? await roster.textContent() : null;
  check(said !== null && inside(await box(roster), bar), `${label}: the roster stands in the title bar ("${said}")`);
}

/** The room's tabs go back to their own row once the conversation is the whole chat again. */
export async function tabsReturn(page, label, check) {
  check(await page.getByTestId('node-tab-row').getAttribute('data-in-header') === 'false', `${label}: with no document beside it, the room's tabs have their own row`);
}

async function separatorState(page) {
  const separator = page.getByTestId('doc-dock-separator');
  const now = Number(await separator.getAttribute('aria-valuenow'));
  const conversation = await box(page.getByTestId('doc-dock-conversation'));
  const doc = await box(page.getByTestId('doc-dock-document'));
  return { separator, now, width: conversation.width, doc: doc.width, min: Number(await separator.getAttribute('aria-valuemin')), max: Number(await separator.getAttribute('aria-valuemax')) };
}

/** Its value is the conversation's width, and the document is never under its least width. */
async function consistent(page, label, check) {
  const s = await separatorState(page);
  check(Math.abs(s.now - s.width) <= 1, `${label}: aria-valuenow (${s.now}) is the conversation's width (${s.width})`);
  check(s.doc >= DOC_MIN_PX - HALF_PX, `${label}: the document keeps its least width (${s.doc}px)`);
  return s;
}

async function drag(page, dx) {
  const s = await box(page.getByTestId('doc-dock-separator'));
  const [x, y] = [s.x + s.width / 2, s.y + s.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
  await painted(page);
}

/** Two frames: React has committed what the input did, and layout has run. */
const painted = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function press(page, key) {
  await page.keyboard.press(key);
  await painted(page);
}

export async function resizable(page, label, check) {
  await openDocument(page);
  const role = await page.getByRole('separator', { name: 'Resize messages' }).getAttribute('aria-orientation');
  check(role === 'vertical', `${label}: the edge is a vertical separator named "Resize messages"`);
  const covered = await page.evaluate(() => {
    const edge = document.querySelector('[data-testid="doc-dock-separator"]').getBoundingClientRect();
    return [...document.querySelectorAll('[data-testid="doc-dock"] :is(button, a, input, textarea, select, [role="tab"], [tabindex="0"]):not([role="separator"])')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left < edge.right - 0.5 && r.right > edge.left + 0.5 && r.top < edge.bottom && r.bottom > edge.top; })
      .map((el) => el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 24));
  });
  check(covered.length === 0, `${label}: the separator covers no control of either pane ${covered.slice(0, 4).join(' | ')}`);
  const start = await consistent(page, `${label} opened`, check);
  const expectedMax = Math.min(DOCK_RESIZE_MAX_PX, start.width + start.doc - DOC_MIN_PX);
  check(start.min === DOCK_MIN_PX && Math.abs(start.max - expectedMax) <= 1, `${label}: its range is ${start.min}..${start.max} (${DOCK_MIN_PX}..${expectedMax})`);
  await drag(page, -120);
  const dragged = await consistent(page, `${label} dragged`, check);
  check(Math.abs(dragged.width - Math.min(start.max, start.width + 120)) <= 1, `${label}: dragging the edge 120px left widens the conversation to ${dragged.width}`);
  await drag(page, -2000);
  const widest = await consistent(page, `${label} dragged past its widest`, check);
  check(Math.abs(widest.width - widest.max) <= 1, `${label}: a drag past its widest stops at ${widest.max} (${widest.width})`);
  await drag(page, 2000);
  check(Math.abs((await consistent(page, `${label} dragged past its narrowest`, check)).width - DOCK_MIN_PX) <= 1, `${label}: a drag past its narrowest stops at ${DOCK_MIN_PX}`);
  await page.getByTestId('doc-dock-separator').focus();
  await press(page, 'ArrowLeft');
  await press(page, 'ArrowLeft');
  check(Math.abs((await consistent(page, `${label} keyed`, check)).width - (DOCK_MIN_PX + 2 * KEY_STEP_PX)) <= 1, `${label}: two ArrowLefts widen it by ${2 * KEY_STEP_PX}px`);
  await press(page, 'ArrowRight');
  check(Math.abs((await separatorState(page)).width - (DOCK_MIN_PX + KEY_STEP_PX)) <= 1, `${label}: ArrowRight narrows it by ${KEY_STEP_PX}px`);
  await press(page, 'End');
  check(Math.abs((await consistent(page, `${label} End`, check)).width - start.max) <= 1, `${label}: End takes it to its widest`);
  await press(page, 'Home');
  check(Math.abs((await separatorState(page)).width - DOCK_MIN_PX) <= 1, `${label}: Home takes it to its narrowest`);
  await press(page, 'End');
  await press(page, 'ArrowRight');
  const kept = (await separatorState(page)).width;
  await page.reload();
  await page.getByText('Engine notes, second draft').first().waitFor({ timeout: 30_000 });
  await openDocument(page);
  const reloaded = await consistent(page, `${label} reloaded`, check);
  check(Math.abs(reloaded.width - kept) <= 1, `${label}: the width survives a reload (${kept} kept, ${reloaded.width} shown)`);
}
