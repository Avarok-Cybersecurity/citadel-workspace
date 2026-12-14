import { strict as assert } from 'node:assert';

/**
 * The first screen while the device's accounts arrive (scenarios-first-screen, `first-screen-arrival`,
 * the shipped wait and its real cap). See src/components/first-screen/first-screen-settle.ts.
 *  - Until the accounts are known: the sign-in form's silhouette with nothing to tap, the form's own shape,
 *    and the form after the cap when a reached agent never answers. An agent never reached has no cutoff:
 *    the card says so at the agent grace (first-screen-wait.ts).
 *  - The cap counts from when the page reaches its agent: a cold load slower than the cap goes straight from
 *    the placeholder to "Welcome back".
 *  - A tap aimed at the form that lands just after the redraw to "Welcome back" is dropped, not handed
 *    to whatever account card is now under it; a press after the guard goes through.
 */
const CAP_MS = 1_500;
const arrival = (url, params) => `${url('first-screen-arrival')}&${params}`;
const layoutOf = (page) => page.getByTestId('first-screen').getAttribute('data-layout');
const presses = (page) => page.evaluate(() => window.firstScreenPresses ?? []);

async function untilTheAccountsAreKnownNothingCanBeTapped({ page, url }) {
  await page.goto(arrival(url, 'known=never'));
  await page.getByTestId('first-screen-pending').waitFor();
  const shownAt = await page.evaluate(() => performance.now());
  const pending = await page.evaluate(() => {
    const main = document.querySelector('[data-testid="first-screen"]');
    const visible = (el) => getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
    return { height: main.getBoundingClientRect().height, tappable: [...main.querySelectorAll('button, a, [role="button"]')].filter(visible).length };
  });
  assert.equal(pending.tappable, 0, `the placeholder offers ${pending.tappable} things to tap`);
  await page.waitForFunction(() => document.querySelector('[data-testid="first-screen"]')?.getAttribute('data-layout') === 'new-device', undefined, { timeout: CAP_MS * 4 });
  const waited = (await page.evaluate(() => performance.now())) - shownAt;
  assert.ok(waited < CAP_MS + 1_000, `the greeting came ${Math.round(waited)}ms after the placeholder, past the ${CAP_MS}ms cap`);
  const greeting = await page.getByTestId('first-screen').evaluate((main) => main.getBoundingClientRect().height);
  assert.ok(Math.abs(greeting - pending.height) <= 1, `the placeholder is ${Math.round(pending.height)}px tall and the greeting ${Math.round(greeting)}px: the page moves`);
  assert.equal(await page.getByTestId('create-account-button').count(), 1, 'the greeting after the cap has no "Create an account"');
}

async function aTapAimedBeforeTheRedrawIsDropped({ page, url }) {
  await page.goto(arrival(url, 'known=0&arrive=1000&accounts=3'));
  // Aimed anywhere down the form, from its first field to its Sign in: wherever an account card is drawn
  // when the redraw comes (a card's edge, or the gap between two, is under any one spot of it at some size).
  const field = page.locator('#username');
  await field.waitFor();
  assert.equal(await layoutOf(page), 'new-device');
  const [top, bottom] = [await field.boundingBox(), await page.getByTestId('login-submit').boundingBox()];
  const spots = Array.from({ length: Math.floor((bottom.y + bottom.height - top.y) / 8) }, (_, i) => ({ x: top.x + top.width / 2, y: top.y + 4 + i * 8 }));
  // The press lands as soon as an account card's control is under a spot after the redraw, which is when
  // it can do harm; a card drawn after the guard had ended would leave this check nothing to decide.
  const tap = await page.evaluate((aimed) => new Promise((resolve) => {
    const main = document.querySelector('[data-testid="first-screen"]');
    let redrawnAt = null;
    const look = () => {
      if (redrawnAt === null && main.getAttribute('data-layout') === 'returning') redrawnAt = performance.now();
      if (redrawnAt === null) return requestAnimationFrame(look);
      const hit = aimed.map(({ x, y }) => ({ x, y, control: document.elementFromPoint(x, y)?.closest('[data-testid="sessions-scroll-container"] button') })).find((h) => h.control);
      if (!hit) return performance.now() - redrawnAt > 2_000 ? resolve({ target: 'no control under the spot', after: null }) : requestAnimationFrame(look);
      const after = performance.now() - redrawnAt;
      hit.control.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: hit.x, clientY: hit.y }));
      resolve({ target: hit.control.getAttribute('data-testid') ?? hit.control.textContent.trim(), after });
    };
    look();
  }), spots);
  assert.ok(tap.after !== null && tap.after < 300, `the tap reached ${tap.target} ${tap.after === null ? 'never' : `${Math.round(tap.after)}ms`} after the redraw, outside the guard: nothing to decide`);
  assert.deepEqual(await presses(page), [], `a tap aimed at the form landed on ${tap.target} ${Math.round(tap.after)}ms after the redraw and was handed on`);
  await page.waitForTimeout(400);
  await page.getByTestId('create-account-button').click();
  assert.deepEqual(await presses(page), ['create an account'], 'a press after the guard did not go through');
}

/**
 * A cold load: the page reaches its agent 2.6s in, past the cap, and the accounts come with the answer. The
 * cap counted from mount drew the greeting at 1.5s and "Welcome back" at 2.7s, a flash on every load.
 */
async function aSlowColdLoadGoesStraightToWelcomeBack({ page, url }) {
  await page.goto(arrival(url, 'reached=2600&known=2700&arrive=2700&accounts=3'));
  await page.getByTestId('first-screen-pending').waitFor();
  const seen = await page.evaluate(() => new Promise((resolve) => {
    const layouts = [];
    const look = () => {
      const layout = document.querySelector('[data-testid="first-screen"]')?.getAttribute('data-layout');
      if (layout && layouts[layouts.length - 1] !== layout) layouts.push(layout);
      if (layout === 'returning' || performance.now() > 8_000) return resolve(layouts);
      requestAnimationFrame(look);
    };
    look();
  }));
  assert.deepEqual(seen, ['pending', 'returning'], `the first screen drew ${seen.join(' -> ')} on a cold load`);
}

/**
 * The wait is the form's own shape (owner-approved design, 2026-12-14): the card does not change size when
 * the form replaces its silhouette, and the fields are where their masks were. It was a block of a
 * different height that the greeting then pushed the page around.
 */
async function theWaitHasTheFormsShape({ page, url }) {
  const measure = () => {
    const card = document.querySelector('[data-testid="first-screen-card"]').getBoundingClientRect();
    const masked = [...document.querySelectorAll('[data-sign-in-mask] input, [data-sign-in-mask] .sign-in-box')].slice(0, 2);
    const fields = masked.length === 2 ? masked : ['username', 'password'].map((id) => document.getElementById(id));
    return { card: card.height, fields: fields.map((el) => Math.round(el.getBoundingClientRect().top - card.top)) };
  };
  await page.goto(`${url('first-screen')}&accounts=0&settled=0`);
  await page.getByTestId('first-screen-pending').waitFor();
  const wait = await page.evaluate(measure);
  await page.goto(`${url('first-screen')}&accounts=0&settled=1`);
  await page.getByTestId('login-form').waitFor();
  const form = await page.evaluate(measure);
  assert.ok(Math.abs(wait.card - form.card) <= 1, `the card is ${Math.round(wait.card)}px tall while it waits and ${Math.round(form.card)}px with the form`);
  assert.deepEqual(wait.fields, form.fields, 'the fields are not where their masks were');
}

export const FIRST_SCREEN_ARRIVAL_CHECKS = { untilTheAccountsAreKnownNothingCanBeTapped, aTapAimedBeforeTheRedrawIsDropped, aSlowColdLoadGoesStraightToWelcomeBack, theWaitHasTheFormsShape };
