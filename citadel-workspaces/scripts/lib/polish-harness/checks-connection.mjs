import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { clippedUnder } from './overflow-probe.mjs';
import { settled } from './checks-controls.mjs';

/**
 * The agent-connection dialog and the pill under the header, as approved (2026-12-13), measured in
 * a real engine at 1280 and 390, light and dark: each state's exact words and one primary action;
 * the dialog on top of everything, a centred card on a computer and a bottom sheet with a 48px
 * button on a phone; nothing collapsed opened, nothing counting, nothing red, no clipped text; the
 * pill under the header and the banner strip, clear of them and of the composer at the foot.
 *
 * CONNECTION_SHOTS=<dir> photographs each state as it is measured.
 */
const DIALOG = '[data-testid="connection-retry-modal"]';
const FRAME = ['frame-header', 'frame-banner', 'frame-footer'];
const PILL_GAP = 12;

const STATES = {
  'conn-not-reachable': { title: 'Can’t reach Citadel Agent', sentence: 'Open Citadel Agent on this computer, then try again.', primary: 'Try again' },
  'conn-reconnecting': { title: 'Can’t reach Citadel Agent', sentence: 'Open Citadel Agent on this computer, then try again.', primary: 'Reconnecting…', busy: true },
  'conn-not-installed': { title: 'Get Citadel Agent', sentence: 'Citadel needs a small app on this computer to keep you connected.', primary: /^Download for (Mac|Windows|Linux \(\.deb\))$/ },
  'conn-outdated': { title: 'Update Citadel Agent', sentence: 'This page needs version 0.9.2, and updating signs you out on this computer.', primary: 'Update and restart' },
  'conn-permission-denied': { title: 'Allow access to Citadel Agent', sentence: 'Chrome is blocking this site from apps on this device.', primary: 'Reload page', path: 'Site settings›Local network access›Allow' },
  'conn-in-page-stopped': { title: 'Citadel stopped in this tab', sentence: 'Reload the page to start it again.', primary: 'Reload' },
  'conn-menu-bar-recovery': { title: 'Open Citadel from the menu bar', sentence: 'Click the Citadel icon in your menu bar or system tray, then choose Open Citadel Workspaces.', primary: 'Try again' },
  'conn-agent-away': { title: 'Can’t reach Citadel Agent', sentence: 'Open Citadel Agent on this computer, then try again.', primary: 'Try again' },
  'conn-agent-refused': {
    title: 'This Citadel Agent isn’t available to you',
    sentence: 'It couldn’t confirm that this page is yours, so it didn’t connect. If another user of this computer started it, ask them to quit Citadel Agent, then open yours. If you started it, restart it.',
    primary: 'Try again',
  },
  'conn-no-agent-device': { title: 'Open Citadel on a computer', sentence: 'Citadel Agent runs on Mac, Windows and Linux; there’s nothing to install on a phone.', primary: 'Copy link' },
};

const PILLS = {
  'pill-reconnecting': 'Reconnecting…',
  'pill-updating': 'Updating Citadel Agent…',
  'pill-connected': 'Connected',
  'pill-down': 'Can’t reach Citadel Agent',
  // The allow pill adds "Chrome will ask next" beside its words where there is room (sm and up).
  'pill-prompt': { words: 'Allow access to Citadel Agent', hint: 'Chrome will ask next' },
  'pill-prompt-working': { words: 'Allow access to Citadel Agent', hint: 'Chrome will ask next' },
  'pill-blocked': 'Citadel Agent blocked by Chrome',
};

const intersects = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function shoot(page, scenario, viewport) {
  const dir = process.env.CONNECTION_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const theme = new URL(page.url()).searchParams.get('theme');
  const engine = page.context().browser().browserType().name();
  await page.screenshot({ path: join(dir, `${scenario}-${engine}-${viewport.width}-${theme}.png`) });
}

/** Every colour the dialog paints, against the destructive token's: nothing here is an alarm. */
function redIn(selector) {
  const probe = document.createElement('div');
  probe.className = 'bg-destructive text-destructive';
  document.body.appendChild(probe);
  const red = [getComputedStyle(probe).backgroundColor, getComputedStyle(probe).color];
  probe.remove();
  const found = [];
  for (const el of document.querySelectorAll(`${selector}, ${selector} *`)) {
    const s = getComputedStyle(el);
    for (const c of [s.color, s.backgroundColor, s.borderTopColor, s.fill, s.stroke]) if (red.includes(c)) found.push(`${el.tagName.toLowerCase()} ${c}`);
  }
  return found;
}

/** Whatever is drawn at points across the box belongs to `selector`: nothing is on top of it. */
function coveredPoints(selector) {
  const el = document.querySelector(selector);
  const r = el.getBoundingClientRect();
  const points = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
  return points
    .map(([fx, fy]) => [r.left + r.width * fx, r.top + r.height * fy])
    .filter(([x, y]) => !el.contains(document.elementFromPoint(x, y)))
    .map(([x, y]) => `(${Math.round(x)},${Math.round(y)}) is ${document.elementFromPoint(x, y)?.outerHTML.slice(0, 80)}`);
}

/** Every run of text drawn inside its own box, inside `selector` and on the page, unless folded away. */
function textOutside(selector) {
  const root = document.querySelector(selector);
  const frame = root.getBoundingClientRect();
  const found = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent.trim() === '' || node.parentElement.closest('details:not([open]) > :not(summary), .sr-only')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      const out = r.left < frame.left - 0.5 || r.right > frame.right + 0.5 || r.top < frame.top - 0.5 || r.bottom > frame.bottom + 0.5
        || r.left < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5;
      if (out) { found.push(`"${node.textContent.trim().slice(0, 40)}" at ${Math.round(r.left)}..${Math.round(r.right)} x ${Math.round(r.top)}..${Math.round(r.bottom)}`); break; }
    }
  }
  return found;
}

const dialogCheck = (scenario, want) => {
  const check = async ({ page, url, viewport }) => {
    await page.goto(url(scenario));
    const dialog = page.locator(DIALOG);
    await dialog.waitFor({ state: 'visible' });
    const primary = dialog.getByTestId('connection-actions').locator('a, button').first();
    if (want.busy) await page.waitForFunction(() => document.querySelector('[data-testid="connection-primary"]')?.getAttribute('data-busy') === 'true');
    else await page.waitForFunction(() => document.querySelector('[data-testid="connection-primary"]')?.getAttribute('data-busy') !== 'true');
    await settled(page);
    await page.evaluate(() => document.fonts.ready);

    assert.equal((await dialog.getByRole('heading').textContent()).trim(), want.title);
    assert.equal((await dialog.locator('p').first().textContent()).trim(), want.sentence);
    const label = (await primary.textContent()).trim();
    if (want.primary instanceof RegExp) assert.match(label, want.primary); else assert.equal(label, want.primary);
    if (want.path) assert.equal((await dialog.getByTestId('connection-path').textContent()).replace(/\s+/g, ''), want.path.replace(/\s+/g, ''));
    assert.equal(await dialog.locator('details[open]').count(), 0, 'a collapsed section is open');
    const text = await dialog.innerText();
    assert.doesNotMatch(text, /attempt|next retry|retry in|waiting to retry|\b\d+\s*s\b/i, 'the dialog counts retries out loud');

    const box = await dialog.boundingBox();
    const button = await primary.boundingBox();
    const phone = viewport.width < 640;
    assert.equal(Math.round(button.height), phone ? 48 : 36, `the primary button is ${button.height}px tall`);
    assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= viewport.width + 0.5 && box.y + box.height <= viewport.height + 0.5, `the dialog ${JSON.stringify(box)} leaves the page`);
    if (phone) {
      assert.ok(Math.abs(box.y + box.height - viewport.height) <= 1 && box.width >= viewport.width - 1, `not a bottom sheet: ${JSON.stringify(box)}`);
    } else {
      assert.ok(Math.abs(box.width - 400) <= 1, `the card is ${box.width}px wide, not 400`);
      for (const id of FRAME) {
        const frame = await page.getByTestId(id).boundingBox();
        assert.ok(!intersects(box, frame), `the dialog overlaps the ${id} ${JSON.stringify(frame)}`);
      }
    }
    assert.deepEqual(await page.evaluate(coveredPoints, DIALOG), [], 'something is drawn over the dialog');
    assert.deepEqual(await page.evaluate(clippedUnder, DIALOG), [], 'text in the dialog is clipped');
    assert.deepEqual(await page.evaluate(textOutside, DIALOG), [], 'text runs outside the dialog');
    const inner = await page.evaluate((s) => { const el = document.querySelector(s); return el.scrollHeight - el.clientHeight; }, DIALOG);
    assert.ok(inner <= 1, `the dialog scrolls ${inner}px inside itself`);
    assert.deepEqual(await page.evaluate(redIn, DIALOG), [], 'the dialog paints red');
    await shoot(page, scenario, viewport);
  };
  Object.defineProperty(check, 'name', { value: `dialog ${scenario}` });
  return check;
};

const pillCheck = (scenario, said) => {
  const check = async ({ page, url, viewport }) => {
    const words = typeof said === 'string' ? said : said.words;
    await page.goto(url(scenario));
    const pill = page.getByRole('status').filter({ hasText: words });
    await pill.waitFor({ state: 'visible' });
    await settled(page);
    const expected = typeof said === 'string' || viewport.width < 640 ? words : `${words} ${said.hint}`;
    // Compared without spaces: between flex items innerText keeps none, so the hint would read run-on.
    assert.equal((await pill.innerText()).replace(/\s+/g, ''), expected.replace(/\s+/g, ''));
    assert.equal(await pill.getAttribute('aria-live'), 'polite');
    const box = await pill.boundingBox();
    const banner = await page.getByTestId('frame-banner').boundingBox();
    assert.ok(Math.abs(box.y - (banner.y + banner.height + PILL_GAP)) <= 1, `the pill's top ${box.y} is not ${PILL_GAP}px under the banner strip ending at ${banner.y + banner.height}`);
    assert.ok(Math.abs(box.x + box.width / 2 - viewport.width / 2) <= 1, 'the pill is not centred');
    for (const id of FRAME) {
      const frame = await page.getByTestId(id).boundingBox();
      assert.ok(!intersects(box, frame), `the pill overlaps the ${id}`);
    }
    assert.deepEqual(await page.evaluate(clippedUnder, '[role="status"][aria-live="polite"]'), [], 'the pill clips its words');
    assert.deepEqual(await page.evaluate(textOutside, '[role="status"][aria-live="polite"]'), [], 'the pill\'s words run outside it');
    await shoot(page, scenario, viewport);
  };
  Object.defineProperty(check, 'name', { value: `pill ${scenario}` });
  return check;
};

/**
 * Technical details' "Send a report": the failure reporter opens over the dialog, on top and holding
 * the focus, with the connection trace in "What will be sent"; closing it hands the focus back to
 * the button and leaves the dialog standing.
 */
const reportCheck = async ({ page, url, viewport }) => {
  await page.goto(url('conn-report'));
  const dialog = page.locator(DIALOG);
  await dialog.getByText('Technical details').click();
  const send = dialog.getByTestId('connection-send-report');
  await send.click();
  const reporter = page.getByTestId('bug-report-dialog');
  await reporter.waitFor({ state: 'visible' });
  await settled(page);
  assert.deepEqual(await page.evaluate(coveredPoints, '[data-testid="bug-report-dialog"]'), [], 'something covers the reporter');
  assert.ok(await reporter.evaluate((el) => el.contains(document.activeElement)), 'the reporter does not hold the focus');
  await reporter.getByTestId('bug-report-preview').locator('summary').click();
  assert.match(await reporter.getByTestId('bug-report-section-connection').innerText(), /socket-down 1006/);
  await shoot(page, 'conn-report', viewport);
  await page.keyboard.press('Escape');
  await reporter.waitFor({ state: 'hidden' });
  assert.ok(await dialog.isVisible(), 'closing the reporter closed the connection dialog too');
  assert.ok(await send.evaluate((el) => el === document.activeElement), 'the focus did not come back to Send a report');
};
Object.defineProperty(reportCheck, 'name', { value: 'dialog conn-report' });

/** "Other options" opened: what running from an old copy costs, whole, inside a dialog that does not scroll. */
const otherOptionsCheck = async ({ page, url, viewport }) => {
  await page.goto(url('conn-agent-away'));
  const dialog = page.locator(DIALOG);
  await dialog.getByText('Other options').click();
  const cost = dialog.getByTestId('connection-stale-copy');
  await cost.waitFor({ state: 'visible' });
  await settled(page);
  assert.match(await cost.innerText(), /is from 3 days ago\. Contacts and messages added since then are missing from it\. If the Citadel Agent comes back, this copy replaces its accounts, and contacts added since then can be lost\.$/);
  const use = await dialog.getByTestId('connection-use-browser').boundingBox();
  assert.ok(use.height >= (viewport.width < 640 ? 44 : 24), `the choice is ${use.height}px tall`);
  assert.deepEqual(await page.evaluate(clippedUnder, DIALOG), [], 'text in the dialog is clipped');
  assert.deepEqual(await page.evaluate(textOutside, DIALOG), [], 'text runs outside the dialog');
  await shoot(page, 'conn-agent-away-opened', viewport);
};
Object.defineProperty(otherOptionsCheck, 'name', { value: 'dialog conn-agent-away opened' });

/** An agent that turned this page away: where to turn is in plain sight, and no install is offered. */
const refusedCheck = (scenario, root) => {
  const check = async ({ page, url, viewport }) => {
    await page.goto(url(scenario));
    const box = page.locator(root);
    await box.waitFor({ state: 'visible' });
    await settled(page);
    await page.evaluate(() => document.fonts.ready);
    const text = (await box.innerText()).replace(/\s+/g, ' ');
    assert.match(text, /If this keeps happening, contact support ?\./);
    assert.doesNotMatch(text, /install|download/i, 'an install is offered');
    const phone = viewport.width < 640;
    assert.ok(await box.getByTestId('agent-refused-report').evaluate((el) => el !== document.activeElement), 'it opens with the focus on contact support');
    const support = await box.getByTestId('agent-refused-report').boundingBox();
    assert.ok(support.height >= (phone ? 44 : 24), `contact support is ${support.height}px tall`);
    const outer = await box.boundingBox();
    assert.ok(outer.x >= 0 && outer.x + outer.width <= viewport.width && outer.y + outer.height <= viewport.height, `it leaves the page: ${JSON.stringify(outer)}`);
    assert.deepEqual(await page.evaluate(clippedUnder, root), [], 'text is clipped');
    assert.deepEqual(await page.evaluate(textOutside, root), [], 'text runs outside');
    await shoot(page, `${scenario}-help`, viewport);
    if (root !== DIALOG) return;
    await box.getByText('Other options').click();
    const use = box.getByTestId('connection-use-browser');
    await use.waitFor({ state: 'visible' });
    await settled(page);
    const first = await box.getByText(/^First quit the Citadel Agent/).boundingBox();
    assert.ok(first.y + first.height <= (await use.boundingBox()).y + 0.5, 'quitting the agent is not said above the choice');
    assert.deepEqual(await page.evaluate(clippedUnder, root), [], 'text is clipped with the options open');
    assert.deepEqual(await page.evaluate(textOutside, root), [], 'text runs outside with the options open');
    await shoot(page, `${scenario}-options`, viewport);
  };
  Object.defineProperty(check, 'name', { value: `refused ${scenario}` });
  return check;
};

/** The ×s on the working prompt and blocked pills: inside the pill, a real target, and each puts its pill away. */
const dismissCheck = (scenario, pillId, xId) => {
  const check = async ({ page, url }) => {
    await page.goto(url(scenario));
    const pill = page.getByTestId(pillId);
    await pill.waitFor({ state: 'visible' });
    await settled(page);
    const x = page.getByTestId(xId);
    const [p, b] = [await pill.boundingBox(), await x.boundingBox()];
    assert.ok(b.x >= p.x && b.x + b.width <= p.x + p.width && b.y >= p.y && b.y + b.height <= p.y + p.height, 'the × sits outside the pill');
    assert.ok(b.width >= 24 && b.height >= 24, `the × is ${b.width}x${b.height}, under 24px`);
    await x.click();
    await pill.waitFor({ state: 'detached' });
    assert.equal(await page.getByTestId(pillId).count(), 0, 'the pill came back after its ×');
  };
  Object.defineProperty(check, 'name', { value: `pill ${scenario} dismissed` });
  return check;
};

/** "Connected" goes after its 2 s although the page hears twice that the agent is back (scenario pill-back-twice). */
const backTwiceCheck = async ({ page, url }) => {
  await page.goto(url('pill-back-twice'));
  const reconnecting = page.getByRole('status').filter({ hasText: 'Reconnecting…' });
  await reconnecting.waitFor({ state: 'visible' });
  const connected = page.getByRole('status').filter({ hasText: 'Connected' });
  await connected.waitFor({ state: 'visible' });
  await connected.waitFor({ state: 'hidden', timeout: 4_000 });
  assert.equal(await page.getByRole('status').filter({ hasText: /Connected|Reconnecting/ }).count(), 0, 'a pill still stands');
};
backTwiceCheck.colourBlind = true;

export const CONNECTION_CHECKS = {
  'pill pill-back-twice hides': backTwiceCheck,
  'dialog conn-report': reportCheck,
  'dialog conn-agent-away opened': otherOptionsCheck,
  'refused dialog': refusedCheck('conn-agent-refused', DIALOG),
  'refused notice': refusedCheck('notice-agent-refused', '[data-testid="agent-in-browser"]'),
  'pill pill-prompt-working dismissed': dismissCheck('pill-prompt-working', 'agent-prompt-pill', 'agent-prompt-dismiss'),
  'pill pill-blocked dismissed': dismissCheck('pill-blocked', 'agent-blocked-pill', 'agent-blocked-dismiss'),
  ...Object.fromEntries(Object.entries(STATES).map(([s, want]) => [`dialog ${s}`, dialogCheck(s, want)])),
  ...Object.fromEntries(Object.entries(PILLS).map(([s, words]) => [`pill ${s}`, pillCheck(s, words)])),
};
