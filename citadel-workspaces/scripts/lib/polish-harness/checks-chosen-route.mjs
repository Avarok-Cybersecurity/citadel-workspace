import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * A route the person chose is in view where it is felt: the chat header, the call window and the
 * network path panel, each with one press back to automatic. Found live: a choice made in the panel
 * was shown nowhere else, so the calls it cost read as a bad network.
 */
const CHOSEN = 'Route chosen by you';
const LOST = 'Your chosen route stopped working. Using the best one until it is back.';

/** Scenario -> [the element that says it, its words]; a desktop's chat header says it on its route chip. */
const LINES = {
  'call-header-chosen-route': ['chosen-route', `${CHOSEN}.`],
  'call-header-chosen-route-lost': ['chosen-route', LOST],
  'network-path-chosen-left': ['chosen-route', LOST],
  'network-path-chosen-kept': ['chosen-route', `${CHOSEN}. Server relay is used once this route is no longer needed.`],
};
const chatLines = (phone) => ({
  'chat-header-chosen-route': phone ? ['chosen-route', `${CHOSEN}.`] : ['chat-connection-path', CHOSEN],
  'chat-header-chosen-route-lost': phone ? ['chosen-route', LOST] : ['chat-connection-path', CHOSEN],
});

const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, height: b.height, cut: el.scrollWidth - el.clientWidth }; };

async function aChosenRouteIsSaidWithOnePressBack({ page, url, viewport }) {
  const phone = viewport.width < 768;
  for (const [scenario, [testid, words]] of Object.entries({ ...LINES, ...chatLines(phone) })) {
    await page.goto(url(scenario));
    const said = page.getByTestId(testid);
    await said.waitFor({ timeout: 15_000 });
    await settled(page);
    await said.scrollIntoViewIfNeeded();
    const at = `${scenario} at ${viewport.width}px`;
    assert.ok(((await said.textContent()) ?? '').startsWith(words), `${at}: it says "${await said.textContent()}"`);
    const back = page.getByRole('button', { name: 'Back to automatic', exact: true });
    assert.equal(await back.count(), 1, `${at}: not one press back`);
    const line = await said.evaluate(box);
    const press = await back.evaluate(box);
    assert.ok(line.cut <= 0 && press.cut <= 0, `${at}: words are cut off`);
    assert.ok(press.left >= 0 && press.right <= viewport.width + 0.5, `${at}: the press leaves the window`);
    if (phone) assert.ok(press.height >= 43.5, `${at}: the press is ${press.height}px tall under a finger`);
    // One line, one button.
    if (phone && words === `${CHOSEN}.`) assert.ok(line.height <= 60, `${at}: the line is ${line.height}px tall`);
    // The press takes the click: nothing lies over it.
    await back.click({ trial: true });
  }
}
aChosenRouteIsSaidWithOnePressBack.colourBlind = true;

export const CHOSEN_ROUTE_CHECKS = { aChosenRouteIsSaidWithOnePressBack };
