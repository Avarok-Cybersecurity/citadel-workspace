import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { tabKey } from './checks-home.mjs';

/**
 * The first screen. A device with accounts opens on them, in the card: "Welcome back" and one card each, the
 * whole card a 64px control (68px with a finger) that says which workspace it is (by its own name where the
 * device remembers it, with its address under it), who you are there
 * and whether you are signed in, with nothing cut that has no ellipsis and nothing off the screen.
 * A new device has the headline and the sign-in form in the card, no dialog, and no "Manage accounts": it has
 * none. Both carry the encryption statement and the legal links, pass axe (contrast included), and never
 * scroll sideways. Measured by bounding box (scenarios-first-screen), at 1280 and 390, light and dark.
 */
const PHONE = 600;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const at = (url, accounts) => `${url('first-screen')}&accounts=${accounts}`;

const read = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const main = document.querySelector('[data-testid="first-screen"]');
  return {
    title: document.querySelector('h1')?.textContent ?? null,
    returning: main.getAttribute('data-returning'),
    cards: [...document.querySelectorAll('[data-testid="sessions-scroll-container"] > li > :is(button, div) , [data-testid="sessions-scroll-container"] > li')].filter((el) => el.tagName === 'LI').map((li) => {
      const control = li.querySelector('button');
      return { box: box(control), text: control.innerText.replace(/\s+/g, ' ').trim(), state: control.querySelector('[data-account-state]')?.getAttribute('data-account-state') ?? null };
    }),
    // The card's actions: its main one (the form's Sign in, or "Use another account"), then "Create an account".
    buttons: ['login-submit', 'sign-in-button', 'create-account-button'].flatMap((id) => [...main.querySelectorAll(`[data-testid="first-screen-card"] [data-testid="${id}"]`)])
      .map((b) => ({ text: b.textContent.trim(), box: box(b), filled: getComputedStyle(b).backgroundColor })),
    dialogs: document.querySelectorAll('[role="dialog"]').length,
    links: [...document.querySelectorAll('footer a')].map((a) => ({ text: a.textContent.trim(), height: a.getBoundingClientRect().height })),
    statement: [...document.querySelectorAll('p')].some((p) => /post-quantum end-to-end encrypted\. Spaces are encrypted in transit/.test(p.textContent)),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    mainBox: box(main),
    words: document.body.innerText,
  };
};

/** The heading is drawn before the cards: they are a chunk of their own, their places held until it arrives (FirstScreenCard.tsx). */
async function theAccountsAreDrawn(page) {
  await page.getByRole('heading', { level: 2, name: 'Welcome back' }).waitFor();
  await page.getByTestId('sessions-scroll-container').waitFor();
}

async function axeIsClean(page, what) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target}`);
  assert.deepEqual(serious, [], `${what}: ${serious.join(' | ')}`);
}

async function aDeviceWithAccountsIsWelcomedBack({ page, url, viewport }) {
  await page.goto(at(url, 3));
  await theAccountsAreDrawn(page);
  await settled(page);
  const s = await page.evaluate(read);
  assert.equal(s.cards.length, 3, `${s.cards.length} cards for three accounts`);
  assert.deepEqual(s.cards.map((c) => c.state), ['in', 'out', 'out']);
  // A workspace this device has been signed in to goes by its own name, its address under it beside the person;
  // one it never opened (the third) goes by its address.
  assert.match(s.cards[0].text, /^TL Tidewater Labs tidewater\.work\.avarok\.net · Mara Lindqvist.*Signed in/);
  assert.match(s.cards[1].text, /^HS Harbor Studio harbor-studio\.work\.avarok\.net · mara\.lindqvist.*Signed out/);
  assert.match(s.cards[2].text, /a-very-long-workspace-address/);
  assert.equal(await page.getByTestId('manage-accounts-button').count(), 1, 'a device with accounts has no way to manage them');
  const floor = viewport.width < PHONE ? 68 : 64;
  for (const card of s.cards) {
    assert.ok(card.box.height >= floor, `a card is ${Math.round(card.box.height)}px tall, under ${floor}px`);
    assert.ok(card.box.left >= 0 && card.box.right <= viewport.width + 0.5, `a card runs ${Math.round(card.box.left)}..${Math.round(card.box.right)} in ${viewport.width}px`);
    assert.ok(card.box.width <= 440.5, `a card is ${Math.round(card.box.width)}px wide, past the column`);
  }
  assert.deepEqual(s.buttons.map((b) => b.text), ['Use another account', 'Create an account']);
  actionsAreTappable(s.buttons, viewport);
  assert.ok(s.sideways <= 1, `the first screen scrolls sideways by ${s.sideways}px`);
  assert.ok(s.statement, 'the encryption statement is not on the page');
  assert.ok(!/channel|office|\broom\b|\bnode\b/i.test(s.words), 'the first screen says channel, office, room or node');
  await axeIsClean(page, 'welcome back');
}

/** The card's main action is 44px; "Create an account" is a quiet line, 24px with a pointer and 44px on a phone. */
function actionsAreTappable(buttons, viewport) {
  const [main, create] = buttons;
  assert.ok(main.box.height >= 43.5, `"${main.text}" is ${Math.round(main.box.height)}px tall`);
  const floor = viewport.width < PHONE ? 44 : 24;
  assert.ok(create.box.height >= floor - 0.5, `"${create.text}" is ${Math.round(create.box.height)}px tall, under ${floor}px`);
}

async function aNewDeviceHasTheSignInFormInThePage({ page, url, viewport }) {
  await page.goto(at(url, 0));
  await page.getByTestId('login-form').waitFor();
  await settled(page);
  const s = await page.evaluate(read);
  assert.equal(s.title, "Your team's work, encrypted for what comes next");
  assert.equal(s.cards.length, 0);
  assert.equal(s.dialogs, 0, 'the sign-in opened as a dialog: it is drawn in the card');
  assert.equal(await page.getByTestId('sign-in-button').count(), 0, 'a new device is offered a button to open the form it already shows');
  assert.equal(await page.getByTestId('manage-accounts-button').count(), 0, '"Manage accounts" is offered on a device with no account to manage');
  assert.deepEqual(s.buttons.map((b) => b.text), ['Sign in', 'Create an account'], `the card's actions are ${s.buttons.map((b) => b.text).join(', ')}`);
  assert.notEqual(s.buttons[0].filled, s.buttons[1].filled, 'both actions are drawn the same: one is the filled one');
  actionsAreTappable(s.buttons, viewport);
  assert.ok(s.statement, 'the encryption statement is not on the page');
  assert.deepEqual(s.links.filter((l) => l.height < 44).map((l) => l.text), [], 'these links are under 44px tall');
  assert.equal(s.links.at(-1).text, 'Settings for this device');
  assert.ok(s.sideways <= 1, `the first screen scrolls sideways by ${s.sideways}px`);
  assert.ok(!/Sign In|Create Account|Login/.test(s.words), 'the old wording is still on the page');
  await axeIsClean(page, 'a new device');
}

/**
 * A live session's sign-out is its own 44px control inside the card: always drawn, touching neither the
 * card's edge nor what opens the workspace. It was a 14px dot straddling the corner, over the card.
 */
async function signingOutIsNeverHitByAccident({ page, url }) {
  await page.goto(at(url, 3));
  const out = page.getByTestId('disconnect-button-mara');
  await out.waitFor();
  await settled(page);
  const card = await page.getByTestId('session-icon-mara').boundingBox();
  const open = await page.getByTestId('session-button-mara').boundingBox();
  const b = await out.boundingBox();
  assert.ok(b.width >= 43.5 && b.height >= 43.5, `the sign-out is ${Math.round(b.width)}x${Math.round(b.height)}`);
  assert.ok(b.x > card.x && b.y >= card.y && b.x + b.width <= card.x + card.width && b.y + b.height <= card.y + card.height, 'the sign-out hangs over the edge of its card');
  assert.ok(open.x + open.width <= b.x + 0.5, `the sign-out covers ${Math.round(open.x + open.width - b.x)}px of what opens the workspace`);
  assert.equal(await out.evaluate((el) => Number(getComputedStyle(el).opacity)), 1, 'the sign-out is hidden until a pointer finds it');
}

/** The footer's links stand in even rows: as many in each but the last, none further apart than another. */
async function theFootersLinksAreEven({ page, url, viewport }) {
  await page.goto(at(url, 0));
  await page.getByTestId('login-form').waitFor();
  await settled(page);
  const boxes = await page.locator('footer a').evaluateAll((links) => links.map((a) => { const { top, left } = a.getBoundingClientRect(); return { top: Math.round(top), left: Math.round(left) }; }));
  const rows = [...new Set(boxes.map((b) => b.top))].sort((a, b) => a - b);
  const sizes = rows.map((top) => boxes.filter((b) => b.top === top).length);
  assert.ok(sizes.every((n) => n === sizes[0]), `the links are in rows of ${sizes.join(', ')}`);
  const steps = rows.slice(1).map((top, i) => top - rows[i]);
  assert.ok(steps.every((step) => step === steps[0]), `the rows are ${steps.join(', ')}px apart`);
  if (viewport.width < PHONE) assert.equal(new Set(boxes.map((b) => b.left)).size, sizes[0], 'the columns do not line up');
}

/** The keyboard reaches a card, opens it with Enter, and every card shows where focus is. */
async function theCardsAreWalkedByKeyboard({ page, url }) {
  await page.goto(at(url, 2));
  await page.getByTestId('session-button-mara').waitFor();
  const tab = tabKey(page);
  await page.getByTestId('session-button-mara').focus();
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.boxShadow !== 'none' || s.outlineStyle !== 'none'; });
  assert.ok(ring, 'a focused card shows no focus ring');
  // Its own sign-out comes next, then the next account's card.
  await page.keyboard.press(tab);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'disconnect-button-mara');
  await page.keyboard.press(tab);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'saved-account-mara.lindqvist');
}

/**
 * However many accounts a device has, its three actions are on a 375x667 phone's first screen without
 * scrolling: the list scrolls inside itself. Unbounded, the fourth account put "Manage accounts" below
 * the fold (responsive.spec.ts, CI run 48907270061, on an agent holding the suite's sessions).
 */
async function theActionsOutlastAnyNumberOfAccounts({ page, url, viewport }) {
  await page.setViewportSize({ width: 375, height: 667 });
  try {
    for (const accounts of [3, 4, 12]) {
      await page.goto(at(url, accounts));
      await theAccountsAreDrawn(page);
      await settled(page);
      const off = await page.evaluate(() => ['sign-in-button', 'create-account-button', 'manage-accounts-button'].flatMap((id) => {
        const b = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
        return b !== undefined && b.top >= 0 && b.bottom <= innerHeight && b.width > 0 ? [] : [`${id} at ${b === undefined ? 'nowhere' : `${Math.round(b.top)}..${Math.round(b.bottom)}`}`];
      }));
      assert.deepEqual(off, [], `with ${accounts} accounts, outside the first ${667}px: ${off.join(', ')}`);
      const list = page.getByTestId('sessions-scroll-container');
      assert.equal(await list.locator(':scope > li').count(), accounts, 'the list does not hold every account');
      const last = list.locator(':scope > li').last();
      await last.scrollIntoViewIfNeeded();
      const [box, card] = [await list.boundingBox(), await last.boundingBox()];
      assert.ok(card.y >= box.y - 0.5 && card.y + card.height <= box.y + box.height + 0.5 && card.y + card.height <= 667, 'the last account cannot be scrolled into sight');
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

/** Two accounts signed out on one host, one known only to the agent (scenarios-first-screen, first-screen-one-host): two cards. */
async function twoAccountsOnOneHostAreTwoCards({ page, url, viewport }) {
  await page.goto(url('first-screen-one-host'));
  await theAccountsAreDrawn(page);
  await settled(page);
  const s = await page.evaluate(read);
  assert.equal(s.cards.length, 2, `${s.cards.length} cards for two accounts on one host`);
  assert.deepEqual(s.cards.map((c) => c.state), ['out', 'out']);
  assert.match(s.cards[0].text, /stealth\.work\.avarok\.net.*John Doe.*Signed out/);
  assert.match(s.cards[1].text, /stealth\.work\.avarok\.net.*nologik.*Signed out/);
  for (const card of s.cards) assert.ok(card.box.left >= 0 && card.box.right <= viewport.width + 0.5, `a card runs ${Math.round(card.box.left)}..${Math.round(card.box.right)} in ${viewport.width}px`);
  assert.equal(s.sideways, 0, `the page scrolls ${s.sideways}px sideways`);
  await axeIsClean(page, 'two accounts on one host');
}

export const FIRST_SCREEN_CHECKS = { twoAccountsOnOneHostAreTwoCards, aDeviceWithAccountsIsWelcomedBack, aNewDeviceHasTheSignInFormInThePage, theCardsAreWalkedByKeyboard, signingOutIsNeverHitByAccident, theFootersLinksAreEven, theActionsOutlastAnyNumberOfAccounts };
