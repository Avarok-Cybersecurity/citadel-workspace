// SPIKE probe: text entry into the host-owned field, then Enter sends a UiAction to the guest.
// Chromium: a real IME composition through CDP (Input.imeSetComposition, then commit).
// WebKit: Playwright has no IME API, so only committed text (keyboard.insertText) is driven.

async function focusField(page, vp) {
  const box = await page.getByRole('textbox', { name: 'New event' }).boundingBox({ timeout: 5000 });
  if (!box) throw new Error('no mirror box for the text field');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (vp === '390') await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.waitForTimeout(200);
  return page.evaluate(() => ({ tag: document.activeElement?.tagName, aria: document.activeElement?.getAttribute('aria-label') }));
}

export async function ime(page, engine, _viewport, vp) {
  const focused = await focusField(page, vp);
  let method;
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'にほんご', selectionStart: 4, selectionEnd: 4 });
    await page.waitForTimeout(150);
    await cdp.send('Input.imeSetComposition', { text: '日本語', selectionStart: 3, selectionEnd: 3 });
    await page.waitForTimeout(150);
    await cdp.send('Input.insertText', { text: '日本語' });
    method = 'cdp-ime-composition';
  } else {
    await page.keyboard.insertText('日本語');
    method = 'insertText-committed';
  }
  await page.keyboard.type(' review é', { delay: 20 });
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => window.__spike.actions);
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => window.__spike.actions > n, before, { timeout: 4000 }).catch(() => {});
  // The mirror's listitems are what a screen reader reads; wait for the guest's frame to land.
  await page.waitForFunction(() => document.querySelector('[data-rune-a11y] ul, [data-rune-a11y] [role=list]')?.textContent?.includes('日本語'), null, { timeout: 5000 }).catch(() => {});
  const items = await page.evaluate(() => [...document.querySelectorAll('[data-rune-a11y] ul > li, [data-rune-a11y] [role=listitem]')].map((e) => e.textContent));
  return { method, focused, items, actionsSent: await page.evaluate(() => window.__spike.actions) - before };
}
