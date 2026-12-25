import { strict as assert } from 'node:assert';
import { accessible, settled, touchSized, untilCodes } from './checks-device-pairing.mjs';

const WIDTHS = [320, 390, 768, 1280];

/** The question, a refused password and the keyboard's place, at every width. */
async function theQuestionFits(approver, where) {
  const { height } = approver.viewportSize();
  for (const width of WIDTHS) {
    await approver.setViewportSize({ width, height });
    await settled(approver);
    await touchSized(approver, { width, height }, `${where} at ${width}`);
  }
  await accessible(approver, where);
}

/**
 * The approver's agent wants a sign-in before it seals: the question comes in the same dialog, a
 * wrong password is said at the field, "Back to the digits" keeps the pairing, and the right one
 * finishes the approval begun, with no second "Match". By keyboard alone.
 */
async function anApproverSignsInAndGoesOn(leg) {
  const { box, approver, codes } = await untilCodes(leg, { decoder: 'native', signin: 'confirm' });
  try {
    await approver.getByTestId('pairing-codes-match').press('Enter');
    const field = approver.getByTestId('open-here-too-password');
    await field.waitFor({ state: 'visible' });
    assert.ok(await field.evaluate((el) => el === document.activeElement), 'the keyboard is in the password field');
    await theQuestionFits(approver, 'the question');
    await field.fill('wrong');
    await field.press('Enter');
    await approver.getByRole('alert').filter({ hasText: 'not right' }).waitFor({ state: 'visible' });
    assert.ok(await field.evaluate((el) => el === document.activeElement), 'a refused password leaves the keyboard in the field');
    await theQuestionFits(approver, 'the question, refused');
    await approver.getByTestId('pairing-back-to-digits').press('Enter');
    const code = approver.getByTestId('pairing-short-code');
    await code.waitFor({ state: 'visible' });
    assert.equal((await code.textContent()).replace(/\s/g, ''), codes[1], 'the same digits are back');
    assert.deepEqual(box.writes, ['offer', 'hello'], 'nothing was sealed');
// On the dialog, not on "Match": an Enter still on its way must not approve a device.
    const at = await approver.evaluate(() => ({ role: document.activeElement?.getAttribute('role'), tag: document.activeElement?.tagName }));
    assert.deepEqual(at, { role: 'dialog', tag: 'DIV' }, 'the keyboard is in the dialog and on no answer');
    await approver.getByTestId('pairing-codes-match').press('Enter');
    await field.waitFor({ state: 'visible' });
    await field.fill('right');
    await field.press('Enter');
    await approver.getByTestId('pairing-approved').waitFor({ state: 'visible' });
    await leg.page.getByTestId('pairing-codes-match').click();
    await leg.page.getByTestId('harness-joined').waitFor({ state: 'visible', timeout: 30_000 });
    assert.deepEqual(box.writes, ['offer', 'hello', 'grant']);
  } finally {
    await approver.close();
    await box.close();
  }
}

export const APPROVER_SIGN_IN_CHECKS = { anApproverSignsInAndGoesOn };
