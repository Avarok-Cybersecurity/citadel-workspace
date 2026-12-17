import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

/**
 * Settings → Network, measured by bounding box (scenarios-network-settings): nothing scrolls sideways
 * at any width, no two things in a row overlap (a wrapped status sitting on the switch is the defect
 * this exists for: no viewport check sees a sibling collision), every control is 44px under a finger,
 * the forms' errors are on screen and inside their card, a list never answered draws no form (no
 * limits, no rules) but its way out, and axe finds nothing serious once the page's animations have settled.
 */
const PHONE = 600;
const TOUCH_TARGET = 44;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/**
 * A switch's track and a radio's dot are drawn at their own size; their 24px floor is .tap-floor's (index.css),
 * and a radio's whole option card is measured instead. Radix renders a switch inside a form with a hidden twin
 * input (aria-hidden, no pointer events) for the form's data: it is not a control anyone touches.
 */
const DRAWN_AT_THEIR_SIZE = '[role="switch"], input[type="radio"], input[aria-hidden="true"]';

const open = async (page, url, scenario) => {
  await page.goto(url(scenario));
  await page.getByTestId('network-settings').waitFor();
  await page.getByTestId('network-citadel-relay').first().waitFor();
  await settled(page);
};

/** The scenarios drawn as they load, with nothing pressed. */
const AS_LOADED = ['network-settings', 'network-settings-empty', 'network-settings-refused', 'network-settings-no-answer', 'network-settings-full'];

/** Fills Add TURN server validly and saves it, in the scenario whose save is refused as Invalid. */
const refuseSave = async (page) => {
  await page.getByTestId('network-turn-add').click();
  await page.locator('#turn-label').fill('Office TURN (backup)');
  await page.locator('#turn-region').fill('Frankfurt');
  await page.locator('#turn-urls').fill('turn:turn.example.org:3478?transport=udp\nturns:turn.example.org:5349');
  await page.locator('#turn-username').fill('citadel-office');
  await page.locator('#turn-password').fill('correct-horse');
  await page.getByTestId('turn-save').click();
  await page.getByTestId('recovery-turn-server.save-refused').waitFor();
  await settled(page);
};

/** The scenarios whose Test answers, and what each draws once Office TURN's Test is pressed. */
const TESTED = [['network-settings-tested', 'turn-test-report'], ['network-settings-test-refused', 'recovery-turn-test.unsupported']];
const pressTest = async (page, drawn) => {
  await page.getByRole('button', { name: 'Test Office TURN' }).click();
  await page.getByTestId(drawn).waitFor();
  await settled(page);
};

/** Pairs of visible children of one row whose boxes intersect by more than a pixel either way. */
const collisions = () => {
  const box = (el) => el.getBoundingClientRect();
  const found = [];
  for (const row of document.querySelectorAll('[data-testid="network-turn-row"], [data-testid="network-citadel-relay"]')) {
    const kids = [...row.children].filter((el) => el.getClientRects().length > 0);
    for (let i = 0; i < kids.length; i += 1) for (let j = i + 1; j < kids.length; j += 1) {
      const a = box(kids[i]); const b = box(kids[j]);
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left); const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 1 && y > 1) found.push(`${row.dataset.testid}: <${kids[i].tagName.toLowerCase()}> and <${kids[j].tagName.toLowerCase()}> overlap ${Math.round(x)}x${Math.round(y)}`);
    }
    const r = box(row);
    for (const k of kids) { const b = box(k); if (b.right > r.right + 1 || b.left < r.left - 1) found.push(`${row.dataset.testid}: <${k.tagName.toLowerCase()}> leaves its row`); }
  }
  return found;
};

const sideways = () => {
  const section = document.querySelector('[data-testid="settings-section"]');
  return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, section.scrollWidth - section.clientWidth);
};

async function networkRowsNeverCollide({ page, url }) {
  for (const scenario of AS_LOADED) {
    await open(page, url, scenario);
    assert.ok(await page.evaluate(sideways) <= 1, `${scenario} scrolls sideways`);
    const found = await page.evaluate(collisions);
    assert.deepEqual(found, [], `${scenario}: ${found.join(' | ')}`);
  }
  // The confirm line wraps under its row's controls rather than over them.
  await open(page, url, 'network-settings');
  await page.getByRole('button', { name: 'Delete Office TURN' }).click();
  await page.getByTestId('network-turn-confirm').waitFor();
  const found = await page.evaluate(collisions);
  assert.deepEqual(found, [], `with the delete confirm open: ${found.join(' | ')}`);
  // The new-credentials form opens under its row, inside it, not over its controls.
  await page.getByRole('button', { name: 'Enter new credentials' }).click();
  await page.getByTestId('turn-new-credentials').waitFor();
  const withForm = await page.evaluate(collisions);
  assert.deepEqual(withForm, [], `with new credentials open: ${withForm.join(' | ')}`);
  // A test's result opens under its row, inside it, its URLs wrapping rather than widening the page.
  for (const [scenario, drawn] of TESTED) {
    await open(page, url, scenario);
    await pressTest(page, drawn);
    assert.ok(await page.evaluate(sideways) <= 1, `${scenario} scrolls sideways once tested`);
    const tested = await page.evaluate(collisions);
    assert.deepEqual(tested, [], `${scenario} once tested: ${tested.join(' | ')}`);
  }
}
networkRowsNeverCollide.colourBlind = true;

async function aListNeverAnsweredDrawsNoForm({ page, url }) {
  await open(page, url, 'network-settings-no-answer');
  const notice = page.getByTestId('recovery-turn-server.no-answer');
  await notice.waitFor();
  assert.equal(await page.getByTestId('network-turn-add').count(), 0, 'Add is offered with no limits served');
  assert.equal(await page.getByTestId('turn-server-form').count(), 0, 'a form is drawn with no limits served');
  assert.equal(await page.getByTestId('network-turn-empty').count(), 0, 'an untrue empty state is drawn');
  await notice.getByTestId('recovery-control-retry').click();
  await page.getByTestId('network-turn-add').waitFor();
  assert.equal(await notice.count(), 0, 'the load error outlives the list');
  // Refused for want of ManageNetwork: said so, and the way out asks the admins.
  await open(page, url, 'network-settings-refused');
  const refused = page.getByTestId('recovery-turn-server.permission');
  await refused.getByTestId('recovery-control-ask-admin').waitFor();
  assert.match(await refused.innerText(), /You can't manage network settings/);
  // A refused save is said under the form, inside the card, colliding with nothing.
  await open(page, url, 'network-settings-save-refused');
  await refuseSave(page);
  const m = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="network-turn-servers"]').getBoundingClientRect();
    const b = document.querySelector('[data-testid="recovery-turn-server.save-refused"]').getBoundingClientRect();
    return { inside: b.left >= card.left - 0.5 && b.right <= card.right + 0.5, h: b.height };
  });
  assert.ok(m.inside && m.h >= 24, `the save refusal is not inside its card (${JSON.stringify(m)})`);
  assert.ok(await page.evaluate(sideways) <= 1, 'the refused save scrolls sideways');
  assert.deepEqual(await page.evaluate(collisions), []);
}
aListNeverAnsweredDrawsNoForm.colourBlind = true;

async function theTurnFormShowsItsErrorsInsideItsCard({ page, url }) {
  await open(page, url, 'network-settings');
  await page.getByTestId('network-turn-add').click();
  await page.locator('#turn-urls').fill('turn:turn.example.org:3478?transport=udp\nturn.example.org:5349');
  // Each field shows its error once it is left: visit every one, then leave the last. A blank
  // region is none, not an error, so it shows none.
  for (const id of ['#turn-label', '#turn-region', '#turn-urls', '#turn-username', '#turn-password']) await page.locator(id).focus();
  await page.locator('#turn-form-title').click();
  const m = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="network-turn-servers"]').getBoundingClientRect();
    return [...document.querySelectorAll('[id$="-error"]')].filter((e) => e.textContent.trim() !== '').map((e) => {
      const b = e.getBoundingClientRect();
      return { id: e.id, h: b.height, inside: b.left >= card.left - 0.5 && b.right <= card.right + 0.5, cut: e.scrollWidth > e.clientWidth + 1, colour: getComputedStyle(e).color, opacity: getComputedStyle(e).opacity };
    });
  });
  const ids = m.map((e) => e.id).sort();
  assert.deepEqual(ids, ['turn-label-error', 'turn-password-error', 'turn-urls-error', 'turn-username-error'], `errors shown: ${ids.join(', ')}`);
  for (const e of m) {
    assert.ok(e.h >= 12 && e.inside && !e.cut && e.opacity === '1', `${e.id} is not fully on screen inside its card (${JSON.stringify(e)})`);
  }
  assert.ok(await page.evaluate(sideways) <= 1, 'the open form scrolls sideways');
  assert.deepEqual(await page.evaluate(collisions), []);
}
theTurnFormShowsItsErrorsInsideItsCard.colourBlind = true;

async function networkControlsAre44pxUnderAFinger({ page, url, viewport }) {
  if (viewport.width >= PHONE) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true });
  try {
    const touch = await context.newPage();
    await open(touch, url, 'network-settings-tested');
    await touch.getByTestId('network-turn-add').click();
    await touch.getByTestId('turn-server-form').waitFor();
    await touch.getByRole('button', { name: 'Enter new credentials' }).click();
    await touch.getByTestId('turn-new-credentials').waitFor();
    await touch.getByRole('button', { name: 'Test Office TURN' }).click();
    await touch.getByTestId('turn-test-report').waitFor();
    const small = await touch.evaluate(({ min, skip }) => [...document.querySelectorAll('[data-testid="network-settings"] :is(button, a, input, select, textarea, label:has(input[type="radio"]))')]
      .filter((el) => !el.matches(skip) && el.getClientRects().length > 0)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width < min || r.height < min)
      .map(({ el, r }) => `${el.tagName.toLowerCase()}[${el.dataset.testid ?? el.id ?? ''}] ${Math.round(r.width)}x${Math.round(r.height)}`), { min: TOUCH_TARGET, skip: DRAWN_AT_THEIR_SIZE });
    assert.deepEqual(small, [], small.join(', '));
    await open(touch, url, 'network-settings-save-refused');
    await refuseSave(touch);
    const smallRefused = await touch.evaluate(({ min }) => [...document.querySelectorAll('[data-testid="recovery-turn-server.save-refused"] :is(button, a)')]
      .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width < min || r.height < min)
      .map(({ el, r }) => `${el.dataset.testid ?? el.textContent} ${Math.round(r.width)}x${Math.round(r.height)}`), { min: TOUCH_TARGET });
    assert.deepEqual(smallRefused, [], smallRefused.join(', '));
  } finally {
    await context.close();
  }
}
networkControlsAre44pxUnderAFinger.colourBlind = true;

async function networkSettingsPassAxe({ page, url }) {
  const found = [];
  for (const scenario of [...AS_LOADED, 'network-settings-save-refused']) {
    await open(page, url, scenario);
    if (scenario === 'network-settings-save-refused') await refuseSave(page);
    if (scenario === 'network-settings') { await page.getByTestId('network-turn-add').click(); await page.getByTestId('turn-server-form').waitFor(); await settled(page); }
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="network-settings"]').withTags(WCAG).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) found.push(`${scenario}: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`);
  }
  for (const [scenario, drawn] of TESTED) {
    await open(page, url, scenario);
    await pressTest(page, drawn);
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="network-settings"]').withTags(WCAG).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) found.push(`${scenario} tested: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`);
  }
  assert.deepEqual(found, [], found.join(' | '));
}

export const NETWORK_SETTINGS_CHECKS = { networkRowsNeverCollide, aListNeverAnsweredDrawsNoForm, theTurnFormShowsItsErrorsInsideItsCard, networkControlsAre44pxUnderAFinger, networkSettingsPassAxe };
