import { strict as assert } from 'node:assert';

/**
 * The first screen while the device's accounts arrive (scenarios-first-screen, `first-screen-arrival`,
 * the shipped wait and its real cap). See src/components/first-screen/first-screen-settle.ts.
 *  - Until the accounts are known: a placeholder with nothing to tap, the greeting's footprint, and the
 *    greeting after the cap when the agent never answers.
 *  - The cap counts from when the page reaches its agent: a cold load slower than the cap goes straight from
 *    the placeholder to "Welcome back".
 *  - A tap aimed at "Create an account" that lands just after the redraw to "Welcome back" is dropped,
 *    not handed to whatever account card is now under it; a press after the guard goes through.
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
  const button = page.getByTestId('create-account-button');
  await button.waitFor();
  assert.equal(await layoutOf(page), 'new-device');
  const box = await button.boundingBox();
  // The press lands as soon as an account card's control is under the spot after the redraw, which is when
  // it can do harm; a card drawn after the guard had ended would leave this check nothing to decide.
  const tap = await page.evaluate(({ x, y }) => new Promise((resolve) => {
    const main = document.querySelector('[data-testid="first-screen"]');
    let redrawnAt = null;
    const look = () => {
      if (redrawnAt === null && main.getAttribute('data-layout') === 'returning') redrawnAt = performance.now();
      if (redrawnAt === null) return requestAnimationFrame(look);
      const control = document.elementFromPoint(x, y)?.closest('button');
      if (!control) return performance.now() - redrawnAt > 2_000 ? resolve({ target: 'no control under the spot', after: null }) : requestAnimationFrame(look);
      const after = performance.now() - redrawnAt;
      control.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
      resolve({ target: control.getAttribute('data-testid') ?? control.textContent.trim(), after });
    };
    look();
  }), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  assert.ok(tap.after !== null && tap.after < 300, `the tap reached ${tap.target} ${tap.after === null ? 'never' : `${Math.round(tap.after)}ms`} after the redraw, outside the guard: nothing to decide`);
  assert.deepEqual(await presses(page), [], `a tap aimed at "Create an account" landed on ${tap.target} ${Math.round(tap.after)}ms after the redraw and was handed on`);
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

export const FIRST_SCREEN_ARRIVAL_CHECKS = { untilTheAccountsAreKnownNothingCanBeTapped, aTapAimedBeforeTheRedrawIsDropped, aSlowColdLoadGoesStraightToWelcomeBack };
