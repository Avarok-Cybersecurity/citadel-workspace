/** Writing a note with the keyboard alone, one the app refuses, and the box over a phone's keyboard. */

const box = (page) => page.locator('[data-testid="app-conversation-input"]');
const heard = (page) => page.evaluate(() => window.__conversation.heard);

/** Until the page says so, or the deadline: a check that needed it then fails with what was seen. */
const until = (page, says, arg) => page.waitForFunction(says, arg, { timeout: 5000 }).then(() => true, () => false);

export async function writesByKeyboard(page, open, label, check) {
  await open('state=talk');
  await page.locator('[data-testid="app-conversation-to"]').focus();
  await page.keyboard.press('Enter');
  await until(page, () => document.activeElement?.getAttribute('role') === 'menuitemcheckbox');
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '');
  for (let i = 0; i < 6; i++) {
    const at = await focused();
    if (at.startsWith('dgx')) break;
    await page.keyboard.press('ArrowDown');
    // The menu moves focus a moment after the key.
    await until(page, (was) => document.activeElement?.textContent !== was, at);
  }
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  check(await until(page, () => document.querySelector('[data-testid="app-conversation-to"]').textContent === 'To:dgx' && document.activeElement?.getAttribute('data-testid') === 'app-conversation-to'), `${label}: choosing dgx with the arrows says "To: dgx", and focus comes back to it`);
  for (let i = 0; i < 6 && !(await box(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await page.keyboard.type('Take the late frames first');
  await page.keyboard.press('Enter');
  const sent = (await heard(page)).at(-1);
  check(sent?.send?.text === 'Take the late frames first' && sent.send.to.join() === 'dgx', `${label}: Enter sends it to dgx alone (${JSON.stringify(sent)})`);
  check(await until(page, () => document.querySelector('[data-testid="app-conversation-input"]').value === ''), `${label}: the box is empty once the app has it`);
  const last = page.locator('[data-testid="app-note"]').last();
  await until(page, () => [...document.querySelectorAll('[data-testid="app-note"]')].at(-1)?.textContent?.includes('late frames first'));
  check(await last.isVisible() && (await last.boundingBox()).y < (await box(page).boundingBox()).y, `${label}: and it stands in the conversation, above the box`);

  await page.evaluate(() => window.__conversation.refuseNext('dgx signed out a moment ago.'));
  await page.keyboard.type('again');
  await page.keyboard.press('Enter');
  await until(page, () => document.querySelector('[data-testid="app-conversation-why"]').textContent !== '');
  check(await page.locator('[data-testid="app-conversation-why"]').textContent() === 'Not sent. dgx signed out a moment ago.' && await box(page).inputValue() === 'again', `${label}: a note the app refuses stays in the box, with why`);
}

/** A phone's keyboard takes the lower part of the window: what is left is what a person sees while writing. */
export async function aboveTheKeyboard(page, open, viewport, label, check, shot) {
  await open('state=talk');
  await box(page).tap();
  await page.setViewportSize({ width: viewport.width, height: viewport.height - 336 });
  await until(page, () => { const b = document.querySelector('[data-testid="chat-send"]').getBoundingClientRect(); return b.bottom <= innerHeight; });
  const [writing, send, rows] = await Promise.all(['app-conversation-input', 'chat-send', 'app-conversation-rows'].map((id) => page.locator(`[data-testid="${id}"]`).boundingBox()));
  const seen = viewport.height - 336;
  check(writing.y + writing.height <= seen && send.y + send.height <= seen && rows.height >= 80, `${label}: over a phone's keyboard the box and Send show whole, with ${rows.height.toFixed(0)}px of notes above`);
  if (shot !== null) await page.screenshot({ path: shot });
  await page.setViewportSize(viewport);
}
