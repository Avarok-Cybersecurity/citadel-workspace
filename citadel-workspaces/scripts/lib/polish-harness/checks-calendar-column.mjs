import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './calendar-home-probe.mjs';

/**
 * The Calendar column (CalendarSideHere, in the column's own box on a wide screen and the sheet's
 * on a narrow one; scenarios-calendar-chat.jsx). It lists the workspace's Calendar and each chat
 * one alice is in, the picker drawn with the calendar, never above it a moment later; a chat's
 * opens on Agenda and shows that chat's events; nothing leaves the column. Where the workspace's
 * Calendar waits on her OK, the column asks for it, with the button to give it.
 */
const SIDE = 'calendar-side';

async function open(page, url, viewport, scenario) {
  await page.setViewportSize(viewport);
  await page.goto(url(scenario));
  await page.getByTestId(SIDE).waitFor({ state: 'visible', timeout: 10000 });
}

/** Everything drawn in the column stays inside it. */
async function staysInside(page, what) {
  const spill = await page.getByTestId(SIDE).evaluate((side) => {
    const box = side.getBoundingClientRect();
    return [...side.querySelectorAll('*')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > box.right + 0.5)
      .map((e) => `${e.getAttribute('data-testid') ?? e.tagName} ${Math.round(e.getBoundingClientRect().right)} > ${Math.round(box.right)}`).slice(0, 5);
  });
  assert.deepEqual(spill, [], `${what}: drawn past the column`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${what}: the page scrolls sideways by ${overflow}px`);
  const axe = await new AxeBuilder({ page }).include(`[data-testid="${SIDE}"]`).analyze();
  assert.deepEqual(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} at ${v.nodes[0]?.target}`), [], `${what}: axe`);
}

async function theColumnListsEachChatAndOpensIt({ page, url, viewport }) {
  await open(page, url, viewport, 'calendar-column');
  const picker = page.getByTestId('calendar-side-picker');
  await picker.waitFor({ state: 'visible', timeout: 10000 });
  // Drawn together: the calendar is already there when the picker is, and does not move after.
  const tab = page.getByTestId('calendar-tab');
  await tab.waitFor({ state: 'visible', timeout: 10000 });
  const before = (await tab.boundingBox())?.y;
  await settled(page);
  assert.equal((await tab.boundingBox())?.y, before, 'the calendar did not move once shown');
  assert.deepEqual(await picker.getByRole('button').allTextContents(), ['Workspace', 'Group chat with bob, carol', 'Chat with carol']);
  assert.equal(await picker.getByRole('button', { name: 'Workspace' }).getAttribute('aria-pressed'), 'true');
  await staysInside(page, 'the workspace calendar');
  await picker.getByRole('button', { name: 'Chat with carol' }).click();
  await page.getByTestId('chat-calendar-pane').waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: /^Lunch with carol/ }).first().waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.getByTestId('calendar-agenda-view').count(), 1, 'a chat opens on Agenda in the column');
  assert.equal(await picker.getByRole('button', { name: 'Chat with carol' }).getAttribute('aria-pressed'), 'true');
  await staysInside(page, 'a chat’s calendar');
}

async function theColumnAsksForYourOk({ page, url, viewport }) {
  await open(page, url, viewport, 'calendar-column-asks');
  const asks = page.getByTestId('app-zone-required');
  await asks.waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await asks.getAttribute('data-zone-state'), 'needs-answer');
  assert.doesNotMatch(await page.getByTestId(SIDE).textContent() ?? '', /not set up|This tab/);
  const allow = page.getByRole('button', { name: 'Allow and start Calendar' });
  const box = await allow.boundingBox();
  assert.ok(box !== null && box.height >= 44, `a target a finger can hit: ${JSON.stringify(box)}`);
  await staysInside(page, 'the question');
}

export const CALENDAR_COLUMN_CHECKS = {
  theColumnListsEachChatAndOpensIt: theColumnListsEachChatAndOpensIt,
  theColumnAsksForYourOk: theColumnAsksForYourOk,
};
