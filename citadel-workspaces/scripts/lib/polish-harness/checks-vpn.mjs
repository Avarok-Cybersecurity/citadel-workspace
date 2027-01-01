import { strict as assert } from 'node:assert';
import { fits } from './checks-volunteer.mjs';

/**
 * Settings → VPN at 390px and on a desktop: no word of the path card is broken in two and nothing on it
 * overlaps; what each server keeps is on the page in full; the chosen server's name is not cut off in
 * the select; and the state is a word beside the title, "Off" included.
 */
async function open(page, url, viewport, scene) {
  await page.goto(url(scene));
  await page.getByTestId('vpn-path-card').waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  await fits(page, viewport);
  // The page clips what overhangs it instead of scrolling, so every control and sentence is measured too.
  const over = await page.getByTestId('vpn-panel').evaluate((panel) => [...panel.querySelectorAll('button, select, input, p, li, label')].filter((n) => n.checkVisibility() && !n.closest('.sr-only') && (n.getBoundingClientRect().right > panel.getBoundingClientRect().right + 0.5 || (n.tagName === 'BUTTON' && n.scrollWidth > n.clientWidth + 1))).map((n) => n.textContent));
  assert.deepEqual(over, [], `past the panel's right edge, or their own, at ${viewport.width}px`);
  if (process.env.VPN_SHOTS) await page.screenshot({ path: `${process.env.VPN_SHOTS}/${scene}-${viewport.width}.png`, fullPage: true });
}

/** The words under `testid` that a line break splits: each word's own range, in one box or more. */
const brokenWords = (page, testid) => page.getByTestId(testid).evaluateAll((nodes) => nodes.filter((n) => n.checkVisibility()).flatMap((n) => {
  const broken = [];
  const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    for (const word of text.data.matchAll(/[^\s-]+/g)) {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) broken.push(word[0]);
    }
  }
  return broken;
}));

const theCardHoldsItsPath = (scene, hops) => async ({ page, url, viewport }) => {
  await open(page, url, viewport, scene);
  const card = await page.getByTestId('vpn-path-card').boundingBox();
  assert.equal(await page.getByTestId('vpn-hop').count(), hops);
  assert.deepEqual(await brokenWords(page, 'vpn-hop'), [], 'words broken in the path card');
  const boxes = await page.locator('[data-testid="vpn-hop"], [data-testid="vpn-link"] > span').evaluateAll((nodes) => nodes.filter((n) => n.checkVisibility()).map((n) => ({ text: n.textContent, wide: n.scrollWidth > n.clientWidth + 1, ...n.getBoundingClientRect().toJSON() })));
  for (const b of boxes) {
    assert.ok(b.left >= card.x - 0.5 && b.right <= card.x + card.width + 0.5, `"${b.text}" leaves the card`);
    assert.ok(!b.wide, `"${b.text}" runs out of its box`);
  }
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    assert.ok(a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5, `"${a.text}" and "${b.text}" overlap`);
  }
  const pills = await page.locator('[data-testid="vpn-link"] > span').evaluateAll((nodes) => nodes.filter((n) => n.checkVisibility()).map((n) => ({ text: n.textContent, lines: new Set([...(() => { const r = document.createRange(); r.selectNodeContents(n); return r.getClientRects(); })()].map((r) => Math.round(r.top))).size })));
  for (const p of pills) assert.equal(p.lines, 1, `"${p.text}" takes ${p.lines} lines on its link`);
};

const whatEachServerKeepsIsReadable = async ({ page, url, viewport }) => {
  await open(page, url, viewport, 'vpn-off');
  const lines = await page.getByTestId('vpn-servers-kept').getByRole('listitem').evaluateAll((nodes) => nodes.map((n) => {
    const r = n.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(n);
    const drawn = text.getBoundingClientRect();
    return { text: n.textContent, shown: n.checkVisibility(), whole: drawn.left >= r.left - 0.5 && drawn.right <= r.right + 0.5 && drawn.bottom <= r.bottom + 0.5, right: r.right, cut: getComputedStyle(n).textOverflow === 'ellipsis' };
  }));
  assert.equal(lines.length, 4);
  for (const l of lines) {
    assert.ok(l.shown && l.whole && !l.cut && l.right <= viewport.width, `"${l.text}" is not readable in full`);
    assert.match(l.text, /Keeps /);
  }
  const { text, room } = await page.locator('#vpn-server').evaluate((select) => {
    const style = getComputedStyle(select);
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.font = style.font;
    // The arrow stands in the select's own right end: 20px in both engines.
    const inner = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20;
    const name = select.selectedOptions[0].textContent;
    return { text: name, room: inner - canvas.measureText(name).width };
  });
  assert.ok(room >= 0, `"${text}" is ${-room}px too long for the select`);
};

const theStateIsAWord = async ({ page, url, viewport }) => {
  for (const [scene, word] of [['vpn-off', 'Off'], ['vpn-direct', 'Connected'], ['vpn-blocked', 'Blocked'], ['vpn-stopped', 'Stopped']]) {
    await page.goto(url(scene));
    const pill = page.getByTestId('vpn-pill');
    await pill.waitFor({ state: 'visible' });
    assert.equal(await pill.textContent(), word);
    const title = await page.locator('label[for="vpn-switch"]').boundingBox();
    const at = await pill.boundingBox();
    assert.ok(Math.abs(at.y + at.height / 2 - (title.y + title.height / 2)) < 3 && at.x > title.x + title.width, `"${word}" is not beside the title`);
  }
  await open(page, url, viewport, 'vpn-blocked');
  assert.equal(await page.getByTestId('vpn-link').count(), 0, 'a path is drawn while the internet is blocked');
};

const aStopKeepsItsWaysOn = async ({ page, url, viewport }) => {
  await open(page, url, viewport, 'vpn-stopped');
  assert.equal(await page.getByTestId('vpn-link').count(), 0, 'a path is drawn while the VPN is stopped');
  const boxes = [];
  for (const name of ['Turn VPN off', 'Choose another']) {
    const button = page.getByRole('button', { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    assert.ok(await button.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); }), `a click on "${name}" does not reach it`);
    boxes.push(await button.evaluate((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY }; }));
  }
  const [a, b] = boxes;
  assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, 'the two buttons overlap');
};

/** Who sees the address is said in the VPN switch's own row; the second switch answers a click and the keyboard. */
const citadelsOwnTraffic = async ({ page, url, viewport }) => {
  const own = page.locator('#vpn-own-traffic-switch');
  await open(page, url, viewport, 'vpn-own-traffic');
  const row = await page.getByTestId('vpn-switch-row').boundingBox();
  const said = await page.getByTestId('vpn-address-seen').boundingBox();
  assert.ok(said.y >= row.y && said.y + said.height <= row.y + row.height, 'the notice is not beside the VPN switch');
  const words = await page.getByTestId('vpn-own-traffic').locator('p').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().right));
  const at = await own.boundingBox();
  assert.ok(words.length === 2 && words.every((right) => right <= at.x), 'the second switch covers its own words');
  assert.equal(await own.getAttribute('aria-checked'), 'true');
  await own.focus();
  await page.keyboard.press('Space');
  await page.locator('#vpn-own-traffic-switch[aria-checked="false"]').waitFor();
  await page.locator('label[for="vpn-own-traffic-switch"]').click();
  await page.locator('#vpn-own-traffic-switch[aria-checked="true"]').waitFor();
  await open(page, url, viewport, 'vpn-own-traffic-cannot');
  assert.ok(await own.isDisabled());
  assert.equal(await page.getByTestId('vpn-own-traffic').locator('p').count(), 1);
  assert.equal(await page.getByTestId('vpn-address-seen').count(), 0);
};

/** Lending: every sentence and control on the page, a finger's room on a phone, and the consent by keyboard. */
const theOfferIsUsable = async ({ page, url, viewport }) => {
  for (const scene of ['vpn-offer-cannot', 'vpn-offer-ended', 'vpn-offer-off', 'vpn-offer-on']) {
    await page.goto(url(scene));
    const card = page.getByTestId('vpn-offer');
    await card.waitFor({ state: 'visible' });
    await page.evaluate(() => document.fonts.ready);
    await fits(page, viewport);
    const over = await card.evaluate((c) => [...c.querySelectorAll('button, input, p, span, label')].filter((n) => n.checkVisibility() && n.getBoundingClientRect().right > c.getBoundingClientRect().right + 0.5).map((n) => n.textContent));
    assert.deepEqual(over, [], `past the card's right edge at ${viewport.width}px in ${scene}`);
    if (viewport.width < 768) {
      const low = await card.locator('fieldset label, button[type="submit"], input[type="number"]').evaluateAll((nodes) => nodes.map((n) => Math.round(n.getBoundingClientRect().height)).filter((h) => h < 44));
      assert.deepEqual(low, [], `too low for a finger in ${scene}`);
    }
    if (process.env.VPN_SHOTS) await page.screenshot({ path: `${process.env.VPN_SHOTS}/${scene}-${viewport.width}.png`, fullPage: true });
  }
  await page.goto(url('vpn-offer-off'));
  const mira = page.getByRole('checkbox', { name: 'Mira Okafor (mira)' });
  await mira.focus();
  await page.keyboard.press('Space');
  await page.locator('#vpn-offer-switch:not([disabled])').waitFor();
  await page.locator('#vpn-offer-switch').focus();
  await page.keyboard.press('Space');
  await page.getByRole('alertdialog').getByText('Traffic from Mira Okafor (mira) will leave').waitFor();
  // The words are in the page a few milliseconds before the dialog is the top layer; only the top layer takes Escape, and it is styled so.
  await page.locator('[role="alertdialog"][style*="pointer-events: auto"]').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#vpn-offer-switch').getAttribute('aria-checked'), 'false');
};

/** What is recorded stands on the page while it is; the question about it has all three answers in reach, by finger and by keyboard. */
const connectionRecordsAreSaidAndAsked = async ({ page, url, viewport }) => {
  await open(page, url, viewport, 'vpn-recording');
  const row = await page.getByTestId('vpn-records').boundingBox();
  for (const id of ['vpn-records-choice', 'vpn-records-why']) {
    const at = await page.locator(`#${id}`).boundingBox();
    assert.ok(at.x >= row.x - 0.5 && at.x + at.width <= row.x + row.width + 0.5, `${id} leaves its row`);
  }
  const said = await page.getByTestId('vpn-records-waiting').boundingBox();
  const choice = await page.locator('#vpn-records-choice').boundingBox();
  const why = await page.locator('#vpn-records-why').boundingBox();
  assert.ok(said.y >= Math.max(choice.y + choice.height, why.y + why.height), 'the wait is not under the choice and its words');
  if (viewport.width < 768) assert.ok(choice.height >= 44, 'the choice is too low for a finger');
  assert.deepEqual(await brokenWords(page, 'vpn-recording'), []);
  await open(page, url, viewport, 'vpn-records-longer');
  assert.deepEqual(await page.getByTestId('vpn-switch-row').getByRole('button').allTextContents(), ['Keep using it', 'Turn records off for me', 'Choose another', 'Turn VPN off']);
  await open(page, url, viewport, 'vpn-records-asked');
  await page.locator('#vpn-switch').focus();
  await page.keyboard.press('Space');
  const dialog = page.getByRole('alertdialog');
  await page.locator('[role="alertdialog"][style*="pointer-events: auto"]').waitFor();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height, 'the question leaves the screen');
  const answers = await dialog.getByRole('button').evaluateAll((nodes) => nodes.map((n) => ({ text: n.textContent, cut: n.scrollWidth > n.clientWidth + 1, ...n.getBoundingClientRect().toJSON() })));
  assert.equal(answers.length, 3);
  for (const a of answers) {
    assert.ok(!a.cut && a.left >= box.x && a.right <= box.x + box.width + 0.5, `"${a.text}" does not fit the question`);
    if (viewport.width < 768) assert.ok(a.height >= 44, `"${a.text}" is too low for a finger`);
  }
  for (const [i, a] of answers.entries()) for (const b of answers.slice(i + 1)) assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `"${a.text}" and "${b.text}" overlap`);
  if (process.env.VPN_SHOTS) await page.screenshot({ path: `${process.env.VPN_SHOTS}/vpn-records-question-${viewport.width}.png` });
  await dialog.getByRole('button', { name: 'Choose another' }).focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.id === 'vpn-server');
};

export const VPN_CHECKS = {
  connectionRecordsAreSaidAndAsked,
  theOfferIsUsable,
  citadelsOwnTraffic,
  vpnPathOff: theCardHoldsItsPath('vpn-off', 3),
  vpnPathDirect: theCardHoldsItsPath('vpn-direct', 3),
  vpnPathLongName: theCardHoldsItsPath('vpn-long-name', 3),
  vpnPathThroughARelay: theCardHoldsItsPath('vpn-relay', 4),
  whatEachServerKeepsIsReadable,
  theVpnStateIsAWord: theStateIsAWord,
  aStoppedVpnKeepsItsWaysOn: aStopKeepsItsWaysOn,
};
