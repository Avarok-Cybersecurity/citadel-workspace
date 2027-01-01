import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * What the panel says of a relayed call is known, and in view (scenarios-network-path): the whole
 * route's round trip, the figure that broke the quality floor, how this device reaches the relay where
 * the agent knows it, and no last resort a call does not have. Found live: "not measured yet" beside
 * "Below quality floor", every relay "TURN-UDP" and "The peer's relay", one of them this device's own.
 */
const SAID = {
  'network-path-slow-relay': /via Avarok relay 1 .*· TURNS \(TLS\) · 420 ms ·/,
  'network-path-older-agent': /via Avarok relay 1 .*· through a relay · 420 ms ·/,
};
const BELOW = 'Below quality floor: round trip 420 ms';

async function aRelayedCallSaysOnlyWhatIsKnown({ page, url, viewport }) {
  for (const [scenario, line] of Object.entries(SAID)) {
    await page.goto(url(scenario));
    await page.getByTestId('network-path-dialog').waitFor();
    await settled(page);
    const where = `${scenario} at ${viewport.width}px`;
    const summary = page.getByTestId('np-summary');
    await summary.scrollIntoViewIfNeeded();
    assert.match((await summary.textContent()) ?? '', line, `${where}: the summary`);
    assert.equal(await page.getByTestId('np-health').textContent(), BELOW, `${where}: the summary does not say what broke the floor`);
    const row = page.locator('[data-testid="np-path-row"][data-in-use="true"]');
    await row.scrollIntoViewIfNeeded();
    const badge = row.getByText(BELOW, { exact: true });
    assert.ok(await badge.isVisible(), `${where}: the row does not say what broke the floor`);
    const cut = await badge.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(cut <= 0, `${where}: the badge's words are cut off by ${cut}px`);
    assert.doesNotMatch((await page.getByTestId('np-panel').textContent()) ?? '', /only when nothing else works|The peer's relay|not measured yet/i, `${where}: something not known is said`);
  }
}
aRelayedCallSaysOnlyWhatIsKnown.colourBlind = true;

export const NETWORK_PATH_LABEL_CHECKS = { aRelayedCallSaysOnlyWhatIsKnown };
