import { strict as assert } from 'node:assert';

const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

/** Every button is drawn whole inside `box`, at least 44px tall, its label inside it, and none covers another. */
async function buttonsFit(scope, box) {
  const boxes = [];
  for (const button of await scope.getByRole('button').all()) {
    const at = await button.boundingBox();
    const name = (await button.textContent()).trim();
    assert.ok(at.height >= 44, `"${name}" is ${at.height}px tall (needs 44)`);
    assert.ok(inside(at, box), `"${name}" ${JSON.stringify(at)} leaves ${JSON.stringify(box)}`);
    assert.ok(await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `"${name}" runs out of its button`);
    boxes.push({ name, ...at });
  }
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    const apart = a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
    assert.ok(apart, `"${a.name}" and "${b.name}" overlap`);
  }
}

/**
 * The notice fits the screen, starts on its one action, keeps what was typed under it out of
 * reach, and stays when Escape is pressed. Where it has to ask, the form and a refusal fit too.
 */
async function aDetachedWindowSaysSo({ page, url, viewport }) {
  const screen = { x: 0, y: 0, ...viewport };
  await page.goto(url('detached'));
  const notice = page.getByTestId('detached-notice');
  await notice.waitFor({ state: 'visible' });
  await settled(page);
  assert.ok(inside(await notice.boundingBox(), screen), 'the notice leaves the screen');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'use-here-again', 'the notice does not start on its action');
  await buttonsFit(notice, await notice.boundingBox());
  await page.keyboard.press('Escape');
  assert.ok(await notice.isVisible(), 'Escape closed the notice');
  const under = await page.getByTestId('under-the-notice').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + 5, r.y + 5) === el;
  });
  assert.equal(under, false, 'the workspace under the notice still takes the pointer');

  await page.getByTestId('use-here-again').click();
  const field = page.getByTestId('open-here-too-password');
  await field.waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'open-here-too-password', 'the password field is not where typing goes');
  await field.fill('pw');
  await page.getByTestId('open-here-too-submit').click();
  const refusal = notice.getByRole('alert');
  await refusal.waitFor({ state: 'visible' });
  const box = await notice.boundingBox();
  assert.ok(inside(box, screen), 'the notice with its refusal leaves the screen');
  assert.ok(inside(await refusal.boundingBox(), box), 'the refusal leaves the notice');
  await buttonsFit(notice, box);
}

/** No window has the session: the notice asks for the proof at once, names no other window, and fits. */
async function anUnheldSessionAsksAtOnce({ page, url, viewport }) {
  await page.goto(url('detached-unheld'));
  const notice = page.getByTestId('detached-notice');
  await notice.getByTestId('open-here-too-password').waitFor({ state: 'visible' });
  await settled(page);
  const box = await notice.boundingBox();
  assert.ok(inside(box, { x: 0, y: 0, ...viewport }), 'the notice leaves the screen');
  assert.doesNotMatch(await notice.innerText(), /another (browser )?window/i);
  await buttonsFit(notice, box);
  if (process.env.CONNECTION_SHOTS) await page.screenshot({ path: `${process.env.CONNECTION_SHOTS}/detached-unheld-${viewport.width}.png` });
}

/** The joining form and its three ways on fit the screen, and the hidden account field takes no focus. */
async function openHereTooFits({ page, url, viewport }) {
  await page.goto(url('open-here-too'));
  const dialog = page.getByTestId('open-here-too');
  await dialog.waitFor({ state: 'visible' });
  await settled(page);
  const card = await dialog.locator('> div').boundingBox();
  assert.ok(inside(card, { x: 0, y: 0, ...viewport }), 'the card leaves the screen');
  await buttonsFit(dialog, card);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'open-here-too-password');
  assert.equal(await page.getByTestId('password-account').isVisible(), false, 'the account field is drawn');
}

/** A device the server refuses: the reason is whole inside the form once scrolled to, and the other way in is offered in view. */
async function aRefusedDeviceIsOfferedAnother({ page, url, viewport }) {
  await page.goto(url('sign-in-refused-device'));
  await page.getByTestId('login-scope').waitFor({ state: 'visible' });
  await settled(page);
  await page.locator('#password').fill('pw');
  await page.getByTestId('login-submit').click();
  const reason = page.locator('#login-error');
  await reason.waitFor({ state: 'visible' });
  await settled(page);
  await reason.scrollIntoViewIfNeeded();
  const form = await page.locator('form').boundingBox();
  assert.ok(inside(await reason.boundingBox(), form), 'the reason leaves the form');
  assert.ok(await reason.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the reason runs sideways');
  const other = page.getByTestId('login-with-device');
  assert.equal(await other.getAttribute('data-offered'), 'true');
  const at = await other.boundingBox();
  assert.ok(at.height >= 44 && inside(at, form) && inside(at, { x: 0, y: 0, ...viewport }), `the other way in ${JSON.stringify(at)} is not a 44px target in view`);
}

export const DETACHED_CHECKS = { aDetachedWindowSaysSo, anUnheldSessionAsksAtOnce, openHereTooFits, aRefusedDeviceIsOfferedAnother };
