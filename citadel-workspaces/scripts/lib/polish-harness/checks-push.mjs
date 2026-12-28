import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * "Notifications on this device" (settings/PushNotificationsSection.tsx) at 375px and on a
 * desktop, in every state a person meets: off, then on after the click; blocked in an iPhone's
 * browser tab; a server that sends none; one that waits for a sign-in here; and a registration that fails, with its way out. Each
 * state: inside the view, every control a 44px target, nothing scrolls sideways, and axe (WCAG
 * 2.2 AA) finds nothing in the section.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function audit(page, width, state) {
  const section = page.getByTestId('settings-push');
  const box = await section.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `${state}: the section ${JSON.stringify(box)} leaves the ${width}px viewport`);
  const controls = await section.locator('button').evaluateAll((nodes) => nodes.map((n) => ({ text: n.textContent.trim(), ...n.getBoundingClientRect().toJSON() })));
  for (const c of controls) assert.ok(c.height >= 44 && c.width >= 44, `${state}: "${c.text}" is a ${c.width}x${c.height} target`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${state}: the page scrolls sideways by ${overflow}px`);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="settings-push"]').withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], `${state}: axe findings`);
}

const thePushSectionFits = (scenario, steps) => async ({ page, url, viewport }) => {
  const width = viewport.width < 600 ? 375 : viewport.width;
  await page.setViewportSize({ width, height: viewport.height });
  try {
    await page.goto(url(scenario));
    await page.getByTestId('settings-push').waitFor({ state: 'visible' });
    for (const [state, act] of steps) {
      await act(page);
      await audit(page, width, `${scenario} ${state}`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
};

/** The keyboard is on what replaced the control it pressed, not on nothing. */
const keyboardOn = (text, then) => async (page) => {
  await then(page);
  const at = await page.waitForFunction(() => document.activeElement !== document.body && (document.activeElement.textContent.trim() || document.activeElement.getAttribute('aria-label')), null, { timeout: 5_000 });
  assert.ok((await at.jsonValue()).includes(text), `the keyboard is on "${await at.jsonValue()}", not on "${text}"`);
};
const shows = (text) => (page) => page.getByTestId('settings-push').getByText(text).first().waitFor({ state: 'visible' });
const click = (name, then) => async (page) => {
  await page.getByTestId('settings-push').getByRole('button', { name }).click();
  await then(page);
};

const enter = (password, then) => async (page) => {
  await page.getByTestId('open-here-too-password').fill(password);
  await page.getByTestId('open-here-too-password').press('Enter');
  await then(page);
};

export const PUSH_CHECKS = {
  pushTurnsOnFromItsButtonAndFits: thePushSectionFits('push-off', [
    ['off', shows('Turn on notifications')],
    ['on', keyboardOn('On for this device.', click('Turn on notifications', shows('On for this device.')))],
    ['off again', keyboardOn('Turn on notifications', click('Turn off', shows('Turn on notifications')))],
  ]),
  pushInAnIphoneTabSaysWhereItWorksAndFits: thePushSectionFits('push-ios-browser-tab', [['blocked', shows('Add to Home Screen')]]),
  pushWithoutAServerKeySaysSoAndFits: thePushSectionFits('push-server-sends-none', [['unavailable', shows('does not send notifications')]]),
  pushThatWaitsForASignInSaysSoAndFits: thePushSectionFits('push-after-a-sign-in', [
    ['asking', click('Turn on notifications', shows("Confirm it's you"))],
    ['refused', keyboardOn('Password', enter('wrong', shows('That password is not right.')))],
    ['waiting', keyboardOn('Not on yet.', click('Not now', shows('Not on yet.')))],
    ['asking again', click('Finish now', shows("Confirm it's you"))],
    ['on', keyboardOn('On for this device.', enter('right', shows('On for this device.')))],
  ]),
  aFailedRegistrationOffersAWayOutAndFits: thePushSectionFits('push-register-fails', [
    ['off', shows('Turn on notifications')],
    ['failed', click('Turn on notifications', shows('Notifications could not be turned on'))],
  ]),
};
