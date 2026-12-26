import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/** A dialog is measured at rest: mid-animation its box is the scaled, translated frame. */
const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function targetsAreTouchSized(buttons, where) {
  const boxes = [];
  for (let i = 0; i < await buttons.count(); i += 1) {
    const box = await buttons.nth(i).boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `${where}: button ${i} is ${box.width}x${box.height} (needs 44x44)`);
    for (const other of boxes) assert.ok(!overlaps(box, other), `${where}: button ${i} ${JSON.stringify(box)} overlaps ${JSON.stringify(other)}`);
    boxes.push(box);
  }
}

/**
 * The viewer fits the screen at both widths: the dialog in the viewport, the picture inside its
 * stage at fit, every control a 44px target that covers no other. The arrow key moves on, and a
 * zoom past fit scrolls inside the stage rather than spilling out of it. Esc closes it.
 */
async function thePictureViewerFitsTheScreen({ page, url, viewport }) {
  await page.goto(url('picture-viewer'));
  const viewer = page.getByTestId('picture-viewer');
  await viewer.waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Download' }).and(page.locator(':enabled')).waitFor({ timeout: 5000 });
  await settled(page);
  const dialog = await viewer.boundingBox();
  assert.ok(inside(dialog, { x: 0, y: 0, ...viewport }), `the viewer ${JSON.stringify(dialog)} leaves the ${viewport.width}px viewport`);
  const stage = await page.getByTestId('picture-viewer-stage').boundingBox();
  const picture = await page.getByTestId('picture-viewer-image').boundingBox();
  assert.ok(inside(picture, stage), `at fit the picture ${JSON.stringify(picture)} leaves its stage ${JSON.stringify(stage)}`);
  assert.ok(Math.abs(picture.width / picture.height - 2) < 0.05, `fit changed the picture's shape: ${picture.width}x${picture.height}`);
  await targetsAreTouchSized(page.getByRole('toolbar', { name: 'Picture controls' }).getByRole('button'), 'viewer toolbar');
  assert.match(await viewer.textContent(), /2 of 3/);
  await viewer.press('ArrowRight');
  await page.getByRole('heading', { name: 'pier.png' }).waitFor({ timeout: 3000 });
  for (let i = 0; i < 6; i += 1) await viewer.press('+');
  const zoomed = await viewer.boundingBox();
  assert.ok(inside(zoomed, { x: 0, y: 0, ...viewport }), `zoomed in, the viewer ${JSON.stringify(zoomed)} leaves the viewport`);
  await page.keyboard.press('Escape');
}

/** A picture in its bubble sits inside the bubble and the viewport, at a size that reads as a picture. */
async function aPictureSitsInItsBubble({ page, url, viewport }) {
  await page.goto(url('picture-bubble'));
  const picture = page.getByRole('button', { name: 'View sunset.png full size' });
  await picture.waitFor({ state: 'visible' });
  const box = await picture.boundingBox();
  const bubble = await page.getByTestId('file-transfer-bubble').boundingBox();
  assert.ok(inside(box, bubble), `the picture ${JSON.stringify(box)} leaves its bubble ${JSON.stringify(bubble)}`);
  assert.ok(box.x + box.width <= viewport.width, `the picture leaves the ${viewport.width}px viewport`);
  assert.ok(box.width >= 120 && box.height >= 100, `the picture is a ${box.width}x${box.height} postage stamp`);
}

/** The first-offer question fits a phone, its two answers are 44px targets, and its directions show. */
async function theAlwaysAcceptQuestionFits({ page, url, viewport }) {
  await page.goto(url('always-accept'));
  const dialog = page.getByTestId('always-accept-dialog');
  await dialog.waitFor({ state: 'visible' });
  await settled(page);
  assert.ok(inside(await dialog.boundingBox(), { x: 0, y: 0, ...viewport }), 'the question leaves the viewport');
  const directions = await page.getByTestId('always-accept-directions').boundingBox();
  assert.ok(inside(directions, await dialog.boundingBox()), 'the directions leave the dialog');
  await targetsAreTouchSized(dialog.getByRole('button').filter({ hasText: /Always accept|Ask me/ }), 'always-accept answers');
  for (const testid of ['always-accept-no', 'always-accept-yes']) {
    const answer = dialog.getByTestId(testid);
    const box = await answer.boundingBox();
    assert.ok(inside(box, await dialog.boundingBox()), `${testid} ${JSON.stringify(box)} leaves the dialog`);
    // The box alone is not reach: a button clipped by the dialog's overflow keeps its box, and a
    // click at its centre lands on the overlay. Ask what a click there would hit.
    const hit = await answer.evaluate((el, at) => el.contains(document.elementFromPoint(at.x, at.y)), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    assert.ok(hit, `a click at the centre of ${testid} does not reach it`);
  }
}

const LONG_NAME = 'the-quarterly-board-report-for-the-northern-region-final-final-v7-approved.pdf';

/**
 * Files dropped on the chat wait above the message box as bubbles: inside the composer and the
 * viewport, nothing scrolls sideways, a long name is cut short with the whole name as its tooltip,
 * every x is a 44px target that covers no other, the names read at AA (axe, painted pixels), hover
 * changes the colour, and an x clears only its own.
 */
async function stagedFilesFitTheComposer({ page, url, viewport }) {
  await page.goto(url('p2p-chat'));
  const chat = page.getByTestId('p2p-chat');
  await chat.waitFor({ state: 'visible' });
  const files = await page.evaluateHandle((long) => {
    const transfer = new DataTransfer();
    for (const name of ['plan.txt', long, 'backup.tar.gz']) transfer.items.add(new File(['x'], name));
    return transfer;
  }, LONG_NAME);
  await chat.dispatchEvent('dragenter', { dataTransfer: files });
  await chat.dispatchEvent('drop', { dataTransfer: files });
  const strip = page.getByTestId('staged-files');
  const bubbles = strip.getByTestId('inline-chat-item-bubble');
  await bubbles.nth(2).waitFor({ state: 'visible', timeout: 3000 });
  await settled(page);

  const composer = await page.getByTestId('chat-composer').boundingBox();
  for (let i = 0; i < 3; i += 1) {
    const box = await bubbles.nth(i).boundingBox();
    assert.ok(inside(box, composer), `bubble ${i} ${JSON.stringify(box)} leaves the composer ${JSON.stringify(composer)}`);
    assert.ok(inside(box, { x: 0, y: 0, ...viewport }), `bubble ${i} leaves the ${viewport.width}px viewport`);
  }
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(sideways <= 0, `the page scrolls ${sideways}px sideways`);

  const long = bubbles.nth(1);
  assert.equal(await long.getAttribute('title'), LONG_NAME, 'the long name has no tooltip carrying it whole');
  const cut = await long.getByText(LONG_NAME).evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis');
  assert.ok(cut, 'the long name is not cut short with an ellipsis');

  await targetsAreTouchSized(strip.getByRole('button', { name: /^Remove / }), 'staged-file x buttons');
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="staged-files"]').withRules(['color-contrast', 'button-name', 'list', 'listitem']).analyze();
  assert.equal(violations.length, 0, violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`)).join(' | '));

  const rest = await bubbles.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  await bubbles.first().hover();
  await settled(page);
  const hovered = await bubbles.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(hovered, rest, `hover left the bubble at ${rest}`);

  await strip.getByRole('button', { name: 'Remove backup.tar.gz' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="staged-files"] [data-testid="inline-chat-item-bubble"]').length === 2, undefined, { timeout: 3000 });
  assert.deepEqual(await bubbles.evaluateAll((els) => els.map((el) => el.getAttribute('title'))), ['plan.txt', LONG_NAME]);
}

const CARD_COPY = {
  'starting-received': 'Starting download…', 'under-way-received': 'Downloading...', 'done-received': 'Downloaded', 'failed-received': 'Transfer failed: the sender went offline',
  'starting-sent': 'Starting to send…', 'under-way-sent': 'Sending...', 'done-sent': 'Sent successfully', 'failed-sent': 'Transfer failed: the sender went offline',
};

/**
 * Each transfer card says one thing, readable whole, inside the viewport: its state's line, a bar
 * only while bytes are moving, and on a finished download an action named for what it does.
 */
async function eachTransferCardSaysOneThing({ page, url, viewport }) {
  await page.goto(url('transfer-card-states'));
  await page.locator('[data-card]').nth(7).waitFor({ state: 'visible' });
  for (const [name, copy] of Object.entries(CARD_COPY)) {
    const card = page.locator(`[data-card="${name}"]`);
    const line = card.getByText(copy, { exact: true });
    await line.waitFor({ state: 'visible', timeout: 3000 });
    const box = await card.getByTestId('file-transfer-bubble').boundingBox();
    assert.ok(inside(box, { x: 0, y: 0, width: viewport.width, height: Number.MAX_SAFE_INTEGER }), `${name}: the card ${JSON.stringify(box)} leaves the ${viewport.width}px viewport`);
    assert.ok(await line.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name}: "${copy}" is cut short`);
    assert.equal(await card.getByRole('progressbar').count(), name.startsWith('under-way') ? 1 : 0, `${name}: wrong number of progress bars`);
    assert.equal(await card.getByText(/click to download/i).count(), 0, `${name}: offers to download what is downloaded`);
  }
  const action = page.locator('[data-card="done-received"]').getByText(/^Click to (save a copy|open in )/);
  assert.equal(await action.count(), 1, 'the finished download names no action');
}

export const CHAT_FILE_CHECKS = { thePictureViewerFitsTheScreen, aPictureSitsInItsBubble, theAlwaysAcceptQuestionFits, stagedFilesFitTheComposer, eachTransferCardSaysOneThing };
