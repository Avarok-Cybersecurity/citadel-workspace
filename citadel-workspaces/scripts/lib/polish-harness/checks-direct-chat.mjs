import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { fitProblems, smallTargets } from './mobile-fit-probe.mjs';
import { assertReadsAsPainted, tabKey } from './checks-home.mjs';
import { layerTakesKeys } from '../layer-takes-keys.mjs';

/**
 * A direct chat in the real shell (scenarios-mobile-app, `app-dm`), at a desktop and at 390px. Its header
 * holds three controls on a desktop: call, video call, and one "more" menu; a phone draws the two call
 * buttons only while a call can be placed (none can here: no agent), so the name has the row, and nothing
 * is said about a status nobody reported. The menu's rows (shared files, the chat's
 * Calendar, share, settings) are 44px and stay on screen; the menu opens from the keyboard and Escape returns to its button.
 * A desktop says "End-to-end encrypted" in the one security chip on the status line under the name (not
 * beside the name, where it once floated on the name's row), clear of the controls; a phone folds the chip
 * to its icon and the name, whole, is the way into the chat's details. The not-yet-connected notice is one row, its button
 * 44px on a phone. Under the message box, at every width, a line says who can read the chat, with a lock,
 * readable at 4.5:1 as painted; and "Recent in this chat" is a row of the composer's "+".
 */
const HEADER = '[data-testid="p2p-chat-header"]';

async function theHeaderHasThreeControls({ page, url, viewport }) {
  const phone = viewport.width < 500;
  await page.goto(url('app-dm'));
  await page.locator(HEADER).waitFor();
  await settled(page);
  const m = await page.evaluate((header) => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
    const bar = document.querySelector(header);
    const name = bar.querySelector('[data-testid="chat-peer-name"]');
    const line = bar.querySelector('[data-testid="chat-status-line"]');
    const chip = bar.querySelector('[data-testid="chat-security-chip"]');
    const actions = bar.querySelector('[data-testid="chat-header-actions"]');
    return {
      words: bar.innerText, bar: box(bar), name: { ...box(name), cut: name.scrollWidth > name.clientWidth }, chip: chip && { ...box(chip), text: chip.textContent }, line: box(line), actions: box(actions),
      controls: [...actions.querySelectorAll('button')].map((b) => ({ label: b.getAttribute('aria-label'), ...box(b) })),
    };
  }, HEADER);
  assert.deepEqual(m.controls.map((c) => c.label), phone ? ['More chat actions'] : ['Call Ada Lovelace', 'Video call Ada Lovelace', 'More chat actions'],
    phone ? 'a phone draws call buttons that cannot be used, in the room the name needs' : 'the header holds call, video call and one menu');
  assert.ok(!m.words.includes('Status unknown'), 'the header says "Status unknown", which says nothing');
  assert.ok(!m.name.cut, `"Ada Lovelace" is cut in the header at ${viewport.width}px`);
  assert.ok(m.actions.right <= viewport.width + 0.5 && m.actions.left > m.name.right, 'the controls leave the screen or run into the name');
  if (phone) {
    assert.equal(m.chip, null, 'a phone draws the whole security chip, in the room the name needs');
    assert.ok(m.bar.height <= 60, `the header is ${Math.round(m.bar.height)}px tall on a phone; one row is at most 60`);
    for (const c of m.controls) assert.ok(c.width >= 43.5 && c.height >= 43.5, `"${c.label}" is ${Math.round(c.width)}x${Math.round(c.height)} on a phone`);
  } else {
    assert.ok(m.chip !== null && m.chip.text === 'End-to-end encrypted', 'a desktop does not say the chat is end-to-end encrypted in the status line');
    const mid = (b) => b.top + b.height / 2;
    assert.ok(m.chip.top >= m.name.bottom && Math.abs(mid(m.chip) - mid(m.line)) <= 1 && m.chip.right <= m.actions.left, 'the chip is not on the status line\'s centre, under the name and clear of the controls');
    await assertReadsAsPainted(page, '[data-testid="chat-security-chip"]', 'the security chip');
  }

  // The menu from the keyboard: focus, Enter, rows, Escape back to the button.
  const more = page.getByTestId('chat-more-actions');
  await more.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menu').waitFor();
  await settled(page);
  const menu = await page.evaluate(() => {
    const el = document.querySelector('[role="menu"]').getBoundingClientRect();
    return { left: el.left, right: el.right, top: el.top, bottom: el.bottom, rows: [...document.querySelectorAll('[role="menuitem"]')].map((r) => [r.textContent.trim(), r.getBoundingClientRect().height]), says: document.querySelector('[data-testid="chat-call-unavailable"]')?.textContent ?? null };
  });
  assert.deepEqual(menu.rows.map(([label]) => label), ['Shared files (once registered)', 'Calendar', 'Share chat', 'Chat settings'], 'the menu holds the rest');
  assert.ok(menu.rows.every(([, height]) => height >= 43.5), `a menu row is ${Math.round(Math.min(...menu.rows.map((r) => r[1])))}px tall`);
  assert.ok(menu.left >= 0 && menu.right <= viewport.width + 0.5 && menu.bottom <= viewport.height + 0.5, 'the menu leaves the screen');
  // No call can be placed in the harness (no agent): the reason is the call buttons' own, said in words here.
  assert.match(menu.says ?? '', /^Calls: \S.+\.$/, 'the menu does not say why there is no call; the tooltip that does never shows on touch');
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'chat-more-actions', 'Escape does not return to the menu\'s button');
  if (phone) {
    assert.deepEqual(await page.evaluate(smallTargets, [HEADER, 44]), []);
    assert.deepEqual(await page.evaluate(fitProblems, 16), [], 'something in the direct chat does not fit a phone');
  }
}

async function theNoticeAndTheLineTakeOneRowEach({ page, url, viewport }) {
  const phone = viewport.width < 500;
  await page.goto(url('app-dm'));
  const banner = page.getByTestId('p2p-connect-banner');
  await banner.waitFor();
  await page.locator('[data-testid="p2p-connect-banner"][data-stage="offer"]').waitFor({ timeout: 10000 });
  await settled(page);
  const m = await page.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, height: b.height }; };
    const banner = document.querySelector('[data-testid="p2p-connect-banner"]');
    const line = document.querySelector('[data-testid="attach-destination"]');
    return {
      banner: box(banner), button: box(banner.querySelector('button')), header: box(document.querySelector('[data-testid="p2p-chat-header"]')),
      line: { ...box(line), text: line.textContent, mark: line.querySelector('svg')?.dataset.kept, clipped: getComputedStyle(line).clip !== 'auto' && getComputedStyle(line).position === 'absolute' },
      input: box(document.querySelector('[data-testid="chat-composer"] textarea')),
      hint: ((t) => { const cs = getComputedStyle(t); const inner = t.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth); return { text: t.placeholder, lines: inner / parseFloat(cs.lineHeight) }; })(document.querySelector('[data-testid="chat-composer"] textarea')),
    };
  });
  assert.ok(m.banner.height <= (phone ? 56 : 60), `the not-connected notice is ${Math.round(m.banner.height)}px tall at ${viewport.width}px: more than one row`);
  assert.ok(m.button.right <= viewport.width - 4 && m.button.top >= m.banner.top && m.button.bottom <= m.banner.bottom, 'the notice\'s button is outside it');
  if (phone) assert.ok(m.button.height >= 43.5, `"Send connect request" is ${Math.round(m.button.height)}px tall on a phone`);
  // The hint is one line of the message box at every width: with the name in it, it took two at 390px.
  assert.equal(m.hint.text, 'Sends when they accept');
  assert.ok(m.hint.lines < 1.5, `the message box's hint takes ${m.hint.lines.toFixed(1)} lines at ${viewport.width}px`);
  assert.equal(m.line.text, 'End-to-end encrypted. Only you and Ada Lovelace can read it.');
  assert.equal(m.line.mark, 'end-to-end', 'the line has no lock');
  assert.ok(!m.line.clipped && m.line.height >= 12 && m.line.top >= m.input.bottom && m.line.bottom <= viewport.height && m.line.right <= viewport.width, `who can read the chat is not drawn under the message box at ${viewport.width}px`);
  await assertReadsAsPainted(page, '[data-testid="attach-destination"]', 'the who-can-read line');

  // Recent went with the folded tab row into the "+", at every width; reached here by keyboard.
  await page.getByTestId('composer-add').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('chat-recent').waitFor();
  await layerTakesKeys(page);
  await page.keyboard.press('Escape');
  // And the message box is the next stop after the "+".
  await page.getByTestId('composer-add').focus();
  await page.keyboard.press(tabKey(page));
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'Tab from the "+" does not reach the message box');
}

/** How long after the contacts are read a chat with someone who is none may go without its offer. */
const OFFERED_WITHIN_MS = 1000;

/** A chat opened right after a load says nothing of being connected, and offers the request as soon as the contacts are read. */
async function theOfferComesWithTheContacts({ page, url }) {
  const open = async (scenario) => {
    await page.goto(url(scenario));
    await page.locator('[data-testid="chat-composer"] textarea').waitFor();
    await page.waitForFunction(() => window.__contactsAnswer !== undefined);
    assert.equal(await page.getByTestId('p2p-connect-banner').count(), 0, `${scenario}: "not connected" is said before the contacts are read`);
    await page.evaluate(() => window.__contactsAnswer());
  };
  await open('app-dm-before-contacts');
  await page.locator('[data-testid="p2p-connect-banner"][data-stage="offer"] [data-testid="p2p-connect-request"]').waitFor({ timeout: OFFERED_WITHIN_MS });
  await open('app-dm-contact-before-contacts');
  await page.waitForTimeout(OFFERED_WITHIN_MS);
  assert.equal(await page.getByTestId('p2p-connect-banner').count(), 0, 'a contact is offered a connect request');
}

export const DIRECT_CHAT_CHECKS = { theHeaderHasThreeControls, theNoticeAndTheLineTakeOneRowEach, theOfferComesWithTheContacts };
