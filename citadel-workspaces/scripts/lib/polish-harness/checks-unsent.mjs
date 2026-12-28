/**
 * A message no agent has taken, in a real engine and through a real reload (scenarios-notices.jsx
 * 'notices-update': the whole chat, with no agent, under the update banner). The banner says so and
 * names the chat; its own Reload brings the message back as not sent, with the draft; the browser asks
 * before the page is closed; and where the tab's storage is refused nothing promises to keep it.
 */
import { strict as assert } from 'node:assert';
import AxeBuilder from '@axe-core/playwright';
import { fitProblems, smallTargets } from './mobile-fit-probe.mjs';
import { settled } from './checks-controls.mjs';

const TEXT = 'See you at the lock gate at five';
const DRAFT = 'and bring the';
/** ORDINARY_SEND_MS (lib/chat/unsent-messages.ts), with room for the message to be made. */
const ASKED_AFTER_MS = 3_500;
const PHONE_BELOW = 768;
const banner = (page) => page.getByTestId('deploy-banner');
const composer = (page) => page.getByTestId('chat-composer').getByRole('textbox').first();
const bubble = (page) => page.getByText(TEXT, { exact: true });

async function open(page, url) {
  await page.goto(url('notices-update'));
  await composer(page).waitFor({ state: 'visible' });
  await banner(page).waitFor({ state: 'visible' });
}

async function send(page) {
  await composer(page).fill(TEXT);
  await page.getByRole('button', { name: 'Send message' }).click();
  await bubble(page).waitFor({ state: 'visible' });
}

async function theBannerFits(page) {
  await settled(page);
  assert.deepEqual(await page.evaluate(fitProblems, 0), []);
  if (page.viewportSize().width < PHONE_BELOW) assert.deepEqual(await page.evaluate(smallTargets, ['[data-testid="deploy-banner"]', 44]), []);
  const cut = await page.getByTestId('update-unsent').evaluate((el) => {
    const [text, row] = [el.getBoundingClientRect(), el.closest('[data-testid="deploy-banner"]').getBoundingClientRect()];
    return text.bottom > row.bottom + 0.5 || text.right > row.right + 0.5 ? `${Math.round(text.right)},${Math.round(text.bottom)} in ${Math.round(row.right)},${Math.round(row.bottom)}` : null;
  });
  assert.equal(cut, null, `the note leaves the banner: ${cut}`);
  const axe = await new AxeBuilder({ page }).include('[data-testid="deploy-banner"]').analyze();
  assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`), []);
}

async function ourReloadBringsItBack({ page, url }) {
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.accept(); });
  await open(page, url);
  assert.doesNotMatch(await banner(page).innerText(), /hasn't been sent/);
  await send(page);
  await page.getByTestId('update-unsent').waitFor({ state: 'visible' });
  const said = await banner(page).innerText();
  assert.match(said, /A message hasn't been sent yet\. Wait until it's sent, or copy it before reloading\./);
  assert.doesNotMatch(said, /unsent messages are kept/i);
  assert.equal(await page.getByTestId('update-unsent-chat').innerText(), 'Ada Lovelace');
  await theBannerFits(page);
  await composer(page).fill(DRAFT);
  await page.evaluate(() => { window.__before = true; });
  await page.getByTestId('deploy-reload').click();
  await page.waitForFunction(() => window.__before === undefined, undefined, { timeout: 30_000 });
  await bubble(page).waitFor({ state: 'visible' });
  assert.equal(await bubble(page).count(), 1, 'the message is shown more than once');
  assert.equal(await composer(page).inputValue(), DRAFT);
  assert.deepEqual(asked, [], 'the browser asked about a reload that carries everything');
  await page.getByRole('button', { name: /retry/i }).first().waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.endsWith('-handoff'))), []);
}

async function closingIsAskedAbout({ page, url }) {
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.type()); void d.accept(); });
  await open(page, url);
  await composer(page).fill(DRAFT);
  await page.reload();
  assert.deepEqual(asked, [], 'asked about a draft');
  await composer(page).waitFor({ state: 'visible' });
  await send(page);
  await page.waitForTimeout(ASKED_AFTER_MS);
  await page.reload();
  assert.deepEqual(asked, ['beforeunload']);
}

async function refusedStorageIsNotPromised({ page, url }) {
  await page.addInitScript(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key, value) {
      if (this === sessionStorage) throw new DOMException('refused', 'QuotaExceededError');
      real.call(this, key, value);
    };
  });
  await open(page, url);
  const said = await banner(page).innerText();
  assert.match(said, /You stay signed in\./);
  assert.doesNotMatch(said, /kept/);
}

async function aCallSaysWhenItEnds({ page, url }) {
  for (const scenario of ['call-ends-header', 'call-ends-strip']) {
    await page.goto(url(scenario));
    const notice = page.getByTestId('call-ends-notice');
    await notice.waitFor({ state: 'visible' });
    assert.match(await notice.innerText(), /Citadel has to reload to update\. This call ends in \d+ seconds\./);
    await settled(page);
    assert.deepEqual(await page.evaluate(fitProblems, 0), []);
  }
}

export const UNSENT_CHECKS = {
  'an unsent message comes back after our Reload': ourReloadBringsItBack,
  'closing the page asks about an unsent message only': closingIsAskedAbout,
  'storage that is refused is not promised': refusedStorageIsNotPromised,
  'a call says why it ends, and when': aCallSaysWhenItEnds,
};
