import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { newParityContext } from '../ci-parity.mjs';
import { fitProblems, smallTargets } from './mobile-fit-probe.mjs';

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

const TOUCH_WIDTHS = [320, 360, 390, 768];
const press = (id) => (page) => page.getByTestId(id).click();
const askForACode = press('claim-reissue-button');
const submitNothing = async (page) => { await page.getByTestId('init-modal-submit').click(); await page.getByTestId('init-modal-error').waitFor(); };
/** Every state a claim screen can be in: the scene, and what is pressed to get there from it. */
const CLAIM_STATES = [
  ['claim-code-shown'], ['claim-code-lost-here'], ['claim-code-lost-here', askForACode, 'claim-code'], ['claim-code-lost-elsewhere'],
  ['claim-dialog-lost-here'], ['claim-dialog-lost-here', askForACode, 'claim-code'], ['claim-dialog-lost-here', submitNothing, 'init-modal-error'],
  ['claim-dialog-lost-elsewhere'], ['claim-dialog-refused-once', askForACode, 'recovery-claim-code.reissue.failed'], ['claim-dialog-refused-for-good', askForACode, 'recovery-claim-code.reissue.over'],
  ['claim-dialog-own-server'],
];
const READY = '[data-testid="claim-reissue"], [data-testid="claim-code"], [data-testid="init-modal-submit"]';

/**
 * Every state, by touch, at each width: nothing sticks out of its row or off the screen, and every button is
 * a 44px target (a checkbox is 24px beside a label that ticks it too). The claim dialog's answers stood in one row that could not wrap: "Initialize and become
 * admin" ran 21px out of a 360px phone's dialog.
 */
async function everyClaimScreenFitsEveryTouchWidth({ page, url, viewport }) {
  if (viewport.width >= 500) return;
  const found = [];
  for (const width of TOUCH_WIDTHS) {
    const context = await newParityContext(page.context().browser(), { viewport: { width, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    try {
      const touch = await context.newPage();
      for (const [scene, act, then] of CLAIM_STATES) {
        await touch.goto(url(scene));
        await touch.locator(READY).first().waitFor({ state: 'visible' });
        if (act !== undefined) { await act(touch); await touch.getByTestId(then).first().waitFor({ state: 'visible' }); }
        const problems = [...await touch.evaluate(fitProblems, 16), ...await touch.evaluate(smallTargets, ['body', 44, '[role="checkbox"]'])];
        found.push(...problems.map((p) => `${width}px ${scene}${then === undefined ? '' : ` (${then})`}: ${p}`));
      }
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(found, []);
}

export const CLAIM_CODE_CHECKS = {
  everyClaimScreenFitsEveryTouchWidth,
  aShownClaimCodeSaysHowLongAnotherCanBeHad: lostCode('claim-code-shown', { note: 'claim-reissue-note', button: false }),
  aLostClaimCodeIsReplacedWhereItWasCreated: lostCode('claim-code-lost-here', { note: 'claim-reissue', button: true }),
  aLostClaimCodeSaysWhereElseToGo: lostCode('claim-code-lost-elsewhere', { note: 'claim-reissue', button: false }),
  theClaimDialogReplacesALostCode: lostCode('claim-dialog-lost-here', { note: 'claim-reissue', button: true }),
  theClaimDialogSaysWhereElseToGo: lostCode('claim-dialog-lost-elsewhere', { note: 'claim-reissue', button: false }),
};
