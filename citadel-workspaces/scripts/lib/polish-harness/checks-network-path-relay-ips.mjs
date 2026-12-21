import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { tabKey } from './checks-home.mjs';

/**
 * A relay's IP addresses, in the popover its host name opens (scenario network-path-relay-ips). On a
 * desktop it opens on a mouse hover and on keyboard focus, wherever the name is shown: a path row,
 * the graph card and the node's tooltip. Under a finger it opens on a tap. It closes on Escape (the
 * dialog behind it stays), on a tap or click outside, and when a hover-opened one loses the mouse.
 * Open, it covers none of its own host name, stays in the window and scrolls nothing sideways. A name
 * the agent could not resolve says so.
 */
const PHONE = 768;
const SCENARIO = 'network-path-relay-ips';
const HOST = 'turn1.example.net';
const IPS = ['203.0.113.7', '2001:db8::7'];
const POPOVER = '[data-testid="np-relay-ips"]';

const rowTrigger = (page, host) => page.getByTestId('np-path-row').getByTestId('np-relay-address').filter({ hasText: host }).first();

const open = async (page, url) => {
  await page.goto(url(SCENARIO));
  await page.getByTestId('network-path-dialog').waitFor();
  await settled(page);
};

/** How far the page, or anything in the dialog that scrolls (its panel, a phone's sheet), scrolls sideways, in px. */
const sideways = () => {
  const dialog = document.querySelector('[data-testid="network-path-dialog"]');
  const scrollers = [document.documentElement, dialog, ...dialog.querySelectorAll('*')]
    .filter((el) => el === document.documentElement || ['auto', 'scroll'].includes(getComputedStyle(el).overflowX));
  return Math.max(...scrollers.map((el) => el.scrollWidth - el.clientWidth));
};

const overlap = (a, b) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;

/** The popover is open for `trigger`, gives `want`, and sits beside its host name inside the window. */
async function opened(page, trigger, want, how) {
  const pop = page.locator(POPOVER);
  await pop.waitFor({ state: 'visible', timeout: 3000 }).catch(() => assert.fail(`${how}: the popover did not open`));
  await settled(page);
  const text = await pop.innerText();
  for (const line of want) assert.ok(text.includes(line), `${how}: the popover says "${text}", not ${line}`);
  const [t, p] = [await trigger.boundingBox(), await pop.boundingBox()];
  assert.ok(t !== null && p !== null, `${how}: the name or the popover has no box`);
  assert.ok(!overlap(t, p), `${how}: the popover covers its own host name`);
  const view = page.viewportSize();
  assert.ok(p.x >= -0.5 && p.y >= -0.5 && p.x + p.width <= view.width + 0.5 && p.y + p.height <= view.height + 0.5, `${how}: the popover leaves the window`);
  const scroll = await page.evaluate(sideways);
  assert.ok(scroll <= 1, `${how}: the page scrolls sideways by ${scroll}px`);
}

/** It was open (`opened` ran first, so absence cannot pass on a popover that never was) and now is not. */
async function closed(page, how) {
  await page.locator(POPOVER).waitFor({ state: 'detached', timeout: 3000 }).catch(() => assert.fail(`${how}: the popover stayed open`));
  assert.ok(await page.getByTestId('network-path-dialog').isVisible(), `${how}: the dialog closed with the popover`);
}

async function desktop(page, url) {
  await open(page, url);
  const trigger = rowTrigger(page, HOST);
  await trigger.hover();
  await opened(page, trigger, IPS, 'hover');
  await page.mouse.move(2, 2);
  await closed(page, 'the mouse leaving');

  await trigger.focus();
  // WebKit, as Safari, Tabs between fields only; tabKey is the engine's every-control key.
  await page.keyboard.press(`Shift+${tabKey(page)}`);
  await page.keyboard.press(tabKey(page));
  await opened(page, trigger, IPS, 'keyboard focus');
  await page.keyboard.press('Escape');
  await closed(page, 'Escape');

  await trigger.click();
  await page.mouse.move(2, 2);
  await opened(page, trigger, IPS, 'a click, then the mouse leaving');
  await page.getByTestId('network-path-dialog').getByRole('heading').first().click();
  await closed(page, 'a click outside');

  const card = page.locator('.react-flow__node').getByTestId('np-relay-address').filter({ hasText: HOST });
  await card.hover();
  await opened(page, card, IPS, 'hover on the graph card');
  await page.mouse.move(2, 2);
  await closed(page, 'the mouse leaving the card');

  const unresolved = rowTrigger(page, 'turn.cloudflare.example');
  await unresolved.hover();
  await opened(page, unresolved, ['Address not resolved'], 'an unresolved name');
}

async function phone(page, url, viewport) {
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true });
  try {
    const touch = await context.newPage();
    await open(touch, url);
    const trigger = rowTrigger(touch, HOST);
    await trigger.scrollIntoViewIfNeeded();
    await trigger.tap();
    await opened(touch, trigger, IPS, 'a tap');
    await touch.getByTestId('network-path-dialog').getByRole('heading').first().tap();
    await closed(touch, 'a tap outside');
    await trigger.tap();
    await opened(touch, trigger, IPS, 'a second tap');
    await touch.keyboard.press('Escape');
    await closed(touch, 'Escape on a phone');

    // The graph card has no room for a finger-sized name on a phone; its tap pins the tooltip, which has one.
    await touch.locator('.react-flow__node').filter({ has: touch.getByText('Avarok relay 1') }).tap();
    const tipped = touch.getByTestId('np-tooltip').getByTestId('np-relay-address');
    await tipped.tap();
    await opened(touch, tipped, IPS, 'a tap in the tooltip');
  } finally {
    await context.close();
  }
}

async function networkPathRelayIpsOpenOnHoverFocusAndTap({ page, url, viewport }) {
  if (viewport.width >= PHONE) await desktop(page, url);
  else await phone(page, url, viewport);
}
networkPathRelayIpsOpenOnHoverFocusAndTap.colourBlind = true;

export const NETWORK_PATH_RELAY_IP_CHECKS = { networkPathRelayIpsOpenOnHoverFocusAndTap };
