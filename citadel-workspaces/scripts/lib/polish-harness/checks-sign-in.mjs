import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * The "Sign in with Citadel" consent dialog (sign-in-with-citadel.md §8, design §7 P16), measured in a
 * real engine at desktop and 390px: a page dialog inside the viewport with no sideways scroll, the
 * three match words drawn at 24px or more, the unlock field a password field, Approve disabled until
 * it holds something, every control inside the dialog and at least the 24px WCAG 2.2 target, and no
 * serious or critical axe finding. The widest scenario carries the schema's longest display name, an
 * unbreakable 64-character client id and an error line.
 */
const MIN_WORD_PX = 24;
const MIN_TARGET_PX = 24;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const theConsentDialogFits = (scenario) => async ({ page, url, viewport }) => {
  await page.goto(url(scenario));
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, `the dialog ${JSON.stringify(box)} leaves the ${viewport.width}px viewport`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);

  const words = await dialog.getByTestId('sign-in-match-words').locator('li').evaluateAll(
    (items) => items.map((li) => ({ text: li.textContent, px: parseFloat(getComputedStyle(li).fontSize), ...li.getBoundingClientRect().toJSON() })),
  );
  assert.deepEqual(words.map((w) => w.text), ['argue', 'occur', 'napkin'], 'the three match words are drawn, in order');
  for (const w of words) {
    assert.ok(w.px >= MIN_WORD_PX, `match word "${w.text}" is ${w.px}px, under ${MIN_WORD_PX}px`);
    assert.ok(w.x >= box.x - 0.5 && w.x + w.width <= box.x + box.width + 0.5, `match word "${w.text}" overhangs the dialog`);
  }

  const field = dialog.getByTestId('sign-in-unlock-password');
  assert.equal(await field.getAttribute('type'), 'password', 'the unlock field is a password field');
  const approve = dialog.getByTestId('sign-in-approve');
  assert.ok(await approve.isDisabled(), 'Approve is disabled while the password is empty');
  await field.fill('x');
  assert.ok(await approve.isEnabled(), 'Approve is enabled once the password holds something');

  const controls = await dialog.locator('button, input').evaluateAll(
    (nodes) => nodes.filter((n) => n.getClientRects().length > 0).map((n) => ({ id: n.dataset.testid ?? n.getAttribute('aria-label') ?? n.tagName, ...n.getBoundingClientRect().toJSON() })),
  );
  assert.ok(controls.length >= 4, `the dialog draws its controls, found ${controls.length}`);
  for (const c of controls) {
    assert.ok(c.x >= box.x - 0.5 && c.x + c.width <= box.x + box.width + 0.5, `${c.id} ${JSON.stringify(c)} overhangs the dialog ${JSON.stringify(box)}`);
    assert.ok(c.height >= MIN_TARGET_PX && c.width >= MIN_TARGET_PX, `${c.id} is a ${c.width}x${c.height} target`);
  }

  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(WCAG).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.equal(blocking.length, 0, blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('; '));
};

/** The code screen: the code on one line inside the viewport and at least 32px, and Copy at least 44px high for a thumb. */
const theCodeScreenFits = (scenario) => async ({ page, url, viewport }) => {
  await page.goto(url(scenario));
  const screen = page.getByTestId('sign-in-code-screen');
  await screen.waitFor({ state: 'visible' });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
  const code = await screen.getByTestId('sign-in-code').evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { px: parseFloat(getComputedStyle(el).fontSize), lines: range.getClientRects().length, ...range.getBoundingClientRect().toJSON() };
  });
  assert.ok(code.px >= 32, `the code is ${code.px}px`);
  assert.equal(code.lines, 1, 'the code is on one line');
  for (const id of ['sign-in-code-where', 'sign-in-code-words', 'sign-in-code-copy']) {
    const box = await screen.getByTestId(id).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, `${id} ${JSON.stringify(box)} leaves the ${viewport.width}px viewport`);
  }
  assert.ok(code.x >= 0 && code.x + code.width <= viewport.width + 0.5, `the code ${JSON.stringify(code)} leaves the ${viewport.width}px viewport`);
  assert.ok((await screen.getByTestId('sign-in-code-copy').boundingBox()).height >= 44, 'Copy is a 44px target');
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="sign-in-code-screen"]').withTags(WCAG).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.equal(blocking.length, 0, blocking.map((v) => v.id).join('; '));
};

/**
 * The whole page: on the first screen's ground, in its card, and usable. `read` names what must be on the
 * first screenful of a phone without scrolling; a page that sits on a flat colour, as this one did, has no ground.
 */
const thePageSitsInTheSignedOutFrame = (scenario, { reach, read = [] }) => async ({ page, url, viewport }) => {
  await page.goto(url(scenario));
  await reach(page);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const ground = await page.getByTestId('signed-out-ground').evaluate((el) => ({ image: getComputedStyle(el).backgroundImage, ...el.getBoundingClientRect().toJSON() }));
  assert.match(ground.image, /gradient/, `the ground is drawn: ${ground.image}`);
  assert.ok(ground.width >= viewport.width && ground.height >= viewport.height, `the ground covers the page: ${JSON.stringify(ground)}`);
  const card = await page.getByTestId('signed-out-card').boundingBox();
  assert.ok(card.x >= 8 && card.x + card.width <= viewport.width - 8, `the card ${JSON.stringify(card)} keeps a margin in ${viewport.width}px`);
  assert.ok(Math.abs(card.x + card.width / 2 - viewport.width / 2) <= 8, `the card ${JSON.stringify(card)} is centred in ${viewport.width}px`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'the page does not scroll sideways');
  assert.equal(await page.locator('main').count(), 1, 'one main landmark');
  for (const id of read) {
    const box = await page.getByTestId(id).boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= SHORT_PHONE_PX, `${id} ${JSON.stringify(box)} is below a ${SHORT_PHONE_PX}px screen`);
  }
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.equal(blocking.length, 0, blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('; '));
};
/** A 390x844 phone's page area under a browser's own bars. */
const SHORT_PHONE_PX = 664;
const shows = (id) => (page) => page.getByTestId(id).waitFor({ state: 'visible' });
const says = (name) => (page) => page.getByRole('heading', { name }).waitFor({ state: 'visible' });
const approves = async (page) => {
  await page.getByTestId('sign-in-unlock-password').fill('x');
  await page.getByTestId('sign-in-approve').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
};
const CODE_PAGE = { reach: approves, read: ['sign-in-code', 'sign-in-code-copy', 'sign-in-code-words', 'sign-in-code-warning'] };

export const SIGN_IN_CHECKS = {
  theSignInCodePageIsFramedAndReadAtOnce: thePageSitsInTheSignedOutFrame('sign-in-page-consent', CODE_PAGE),
  theSignInLoadingPageIsFramed: thePageSitsInTheSignedOutFrame('sign-in-page-loading', { reach: says('Sign in with Citadel') }),
  theSignInPageWithoutAnAgentIsFramed: thePageSitsInTheSignedOutFrame('sign-in-page-no-agent', { reach: says('Open this link on the computer that holds your identity') }),
  theSignInPageThatCreatesIsFramed: thePageSitsInTheSignedOutFrame('sign-in-page-create', { reach: says('Create an identity') }),
  theRefusedSignInPageIsFramed: thePageSitsInTheSignedOutFrame('sign-in-page-refused', { reach: says('Sign in with Citadel') }),
  theFailedSignInPageIsFramed: thePageSitsInTheSignedOutFrame('sign-in-page-failed', { reach: approves }),
  theNotFoundPageIsFramed: thePageSitsInTheSignedOutFrame('not-found-page', { reach: says('404') }),
  theSignInCodeScreenFits: theCodeScreenFits('sign-in-code'),
  theSignInCodeScreenFitsAtItsWidest: theCodeScreenFits('sign-in-code-widest'),
  theSignInConsentDialogFits: theConsentDialogFits('sign-in-consent'),
  theSignInConsentDialogFitsAtItsWidest: theConsentDialogFits('sign-in-consent-widest'),
};
