import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * A lost claim code (create-workspace/ClaimCodeReissue.tsx) at 375px and on a desktop: what is said
 * and the way to a new code can be reached, inside the view, with a 44px button; the new code can be
 * read whole; nothing scrolls sideways; no serious axe finding.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function reachable(page, id, width) {
  const part = page.getByTestId(id);
  await part.waitFor({ state: 'visible' });
  await part.scrollIntoViewIfNeeded();
  const seen = await part.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 20));
    return { left: b.left, right: b.right, height: b.height, spill: el.scrollWidth - el.clientWidth, onTop: top !== null && (el.contains(top) || top.contains(el)) };
  });
  assert.ok(seen.left >= 0 && seen.right <= width + 0.5 && seen.spill <= 0, `${id} does not fit ${width}px: ${JSON.stringify(seen)}`);
  assert.ok(seen.onTop, `something covers ${id}`);
  return seen;
}

const lostCode = (scenario, { note, button }) => async ({ page, url, viewport }) => {
  const width = viewport.width < 600 ? 375 : viewport.width;
  await page.setViewportSize({ width, height: viewport.height });
  try {
    await page.goto(url(scenario));
    await reachable(page, note, width);
    assert.equal(await page.getByTestId('claim-reissue-button').count(), button ? 1 : 0, 'a new code is offered only where one can be had');
    if (button) {
      assert.ok((await reachable(page, 'claim-reissue-button', width)).height >= 44, 'the button is a 44px target');
      await page.getByTestId('claim-reissue-button').click();
      await reachable(page, 'claim-code', width);
      await reachable(page, 'claim-code-copy', width);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes[0].target}`), [], 'no serious axe finding');
  } finally {
    await page.setViewportSize(viewport);
  }
};

export const CLAIM_CODE_CHECKS = {
  aShownClaimCodeSaysHowLongAnotherCanBeHad: lostCode('claim-code-shown', { note: 'claim-reissue-note', button: false }),
  aLostClaimCodeIsReplacedWhereItWasCreated: lostCode('claim-code-lost-here', { note: 'claim-reissue', button: true }),
  aLostClaimCodeSaysWhereElseToGo: lostCode('claim-code-lost-elsewhere', { note: 'claim-reissue', button: false }),
  theClaimDialogReplacesALostCode: lostCode('claim-dialog-lost-here', { note: 'claim-reissue', button: true }),
  theClaimDialogSaysWhereElseToGo: lostCode('claim-dialog-lost-elsewhere', { note: 'claim-reissue', button: false }),
};
