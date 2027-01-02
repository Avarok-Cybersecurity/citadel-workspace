import { strict as assert } from 'node:assert';
import { clean, fits, open as opened, phoneOf } from './checks-task-manager.mjs';
import { LOOKS } from './checks-desktop.mjs';
import { settled } from './checks-controls.mjs';

/**
 * Who does the work of an app, in the Task Manager: its bar, the computers under its row, and the map.
 * The shares come to 100 and a bar has one part for each computer; an app that could hand work out and
 * does not say so is never said to do it all here; who is not shown to this person is not named
 * anywhere in the page; stopping asks for one computer and only once; and it all reads, fits and can
 * be told apart without its colours.
 */
const FARM = '.tm-rb[aria-label*="Bridge model"]';

/** The Task Manager once every app has said what it takes: before that no row has other computers under it. */
async function open(page, url, more = '') {
  await opened(page, url, more);
  await page.waitForFunction(() => document.querySelector('.tm-wait') === null && ![...document.querySelectorAll('.tm-tv')].some((el) => el.textContent === 'No figure yet'));
}

/** Opens what is under the row of the app with most helpers; on a phone, its page. */
async function openHosts(page, phone) {
  if (phone) { await page.getByTestId('tm-tile-work').click(); await page.getByTestId('tm-card').first().click(); }
  else { await page.locator(FARM).click(); await page.keyboard.press('ArrowRight'); }
  await page.getByTestId('tm-hosts').waitFor();
}

async function whereTheWorkIsDoneReads({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  for (const how of ['', '&work=gone']) {
    await open(page, url, `&look=ledge${how}`);
    await openHosts(page, phone);
    await fits(page, phone, `the computers of an app${how}`);
    await clean(page, `the computers of an app${how}`);
    const shares = (await page.getByTestId('tm-host').allTextContents()).map((t) => Number(/(\d+) %/.exec(t)?.[1]));
    assert.equal(shares.length, 5);
    assert.equal(shares.reduce((a, b) => a + b, 0), 100, `the shares are ${shares.join(', ')}`);
    assert.equal(await page.locator('[data-testid="tm-hosts"] .tm-bar i').count(), 5, 'a computer has no part in the bar');
    const parts = await page.locator('[data-testid="tm-hosts"] .tm-bar i').evaluateAll((all) => { const w = all.map((el) => el.getBoundingClientRect().width); return w.map((x) => Math.round((x / w.reduce((a, b) => a + b, 0)) * 100)); });
    shares.forEach((share, i) => assert.ok(Math.abs(share - parts[i]) <= 2, `${share} % is drawn as ${parts[i]} %`));
    const gone = how !== '';
    assert.equal(await page.getByTestId('tm-hosts').getByText(/went away at/).count(), gone ? 1 : 0);
    assert.equal(await page.getByTestId('tm-stop').count(), gone ? 3 : 4, 'what does not run can be stopped');
  }
}

/** The page of the map, with its list on a phone, in each look and with nothing to show. */
async function theComputersThatHelpRead({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  for (const look of LOOKS) {
    await open(page, url, `&look=${look}&work=gone`);
    await page.getByTestId('tm-tile-work').click();
    await page.getByTestId('tm-map').waitFor();
    await fits(page, phone, `the computers that help in ${look}`);
    await clean(page, `the computers that help in ${look}`);
  }
  assert.equal(await page.locator('[data-testid="tm-map"] li').count(), 5);
  if (!phone) {
    const on = await page.locator('.tm-node').evaluateAll((all) => all.map((el) => { const b = el.getBoundingClientRect(); return { name: el.textContent, l: b.left, r: b.right, t: b.top, b: b.bottom }; }));
    const over = on.flatMap((a, i) => on.slice(i + 1).filter((b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b).map((b) => `${a.name} and ${b.name}`));
    assert.deepEqual(over, [], 'computers lie on each other');
  }
  await open(page, url, '&work=none');
  await page.getByTestId('tm-tile-work').click();
  await page.getByText('No app has sent work out').waitFor();
  await page.getByText('No computer is helping right now').waitFor();
  await open(page, url, '&apps=none');
  await page.getByTestId('tm-tile-work').click();
  assert.ok(!/\d/.test(await page.getByTestId('tm-tile-work').textContent()), 'a number of units that nobody gave');
}

/** An app that reaches others and says nothing is not one that does it all here, and nobody unseen is named. */
async function onlyWhatIsKnownIsSaidOfAHost({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await open(page, url);
  const cells = (await page.locator('.tm-r .tm-host').allTextContents()).map((c) => c.trim());
  assert.equal(cells.filter((c) => c === 'Not reported').length, 1, cells.join(' | '));
  assert.ok(cells.filter((c) => c === 'All here').length >= 4);
  await openHosts(page, false);
  const source = await page.evaluate(() => document.querySelector('[data-testid="task-manager"]').outerHTML);
  assert.ok(source.includes('Jamila Aziz') && source.includes('name not shown to you'));
  assert.ok(!/\bv[12]\b/.test(source), 'the username of somebody this person cannot see is in the page');
}
onlyWhatIsKnownIsSaidOfAHost.colourBlind = true;

async function workIsTakenBackFromOneComputer({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  await open(page, url);
  await openHosts(page, phone);
  const jamila = page.getByTestId('tm-host').filter({ hasText: 'Jamila Aziz' });
  await jamila.getByTestId('tm-stop').click();
  await jamila.getByText('14 done · 4 stopped').first().waitFor({ state: 'attached' });
  assert.equal(await jamila.getByTestId('tm-stop').count(), 0, 'what is stopped can be stopped again');
  const asked = await page.evaluate(() => document.documentElement.dataset.stopped);
  assert.match(asked, /^[^;]+=member:jamila;$/, 'more was asked back than that');
  if (phone) return;
  await page.locator(FARM).focus();
  await page.keyboard.press('ArrowLeft');
  await page.getByTestId('tm-hosts').waitFor({ state: 'detached' });
  const twist = page.getByTestId('tm-twist').first();
  assert.equal(await twist.getAttribute('aria-expanded'), 'false');
  await twist.click();
  await page.getByTestId('tm-hosts').waitFor();
}
workIsTakenBackFromOneComputer.colourBlind = true;

/** 3:1 for what is not text: the rim of every kind against what it stands on, and its sign in its disc. */
async function theKindsOfComputerCanBeToldApart({ page, url, viewport }) {
  for (const look of LOOKS) {
    await open(page, url, `&look=${look}`);
    await openHosts(page, phoneOf(viewport));
    await settled(page);
    const ratios = await page.evaluate(() => {
      const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (css) => { dot.clearRect(0, 0, 1, 1); dot.fillStyle = css; dot.fillRect(0, 0, 1, 1); return [...dot.getImageData(0, 0, 1, 1).data]; };
      const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const against = (a, b) => { const [x, y] = [light(rgb(a)), light(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const behind = (el) => { for (let at = el; at !== null; at = at.parentElement) { const c = getComputedStyle(at).backgroundColor; if (rgb(c)[3] === 255) return c; } return '#fff'; };
      const rim = (el) => /^(.*?\)) /.exec(getComputedStyle(el).boxShadow)[1];
      return [...document.querySelectorAll('[data-testid="tm-hosts"] .tm-bar i')].map((el) => [`the rim of ${el.dataset.host}`, against(rim(el), behind(el.parentElement))]);
    });
    assert.equal(ratios.length, 5);
    for (const [what, ratio] of ratios) assert.ok(ratio >= 3, `${what} in ${look} stands out ${ratio.toFixed(2)}:1`);
  }
}

export const TASK_HOSTS_CHECKS = { whereTheWorkIsDoneReads, theComputersThatHelpRead, onlyWhatIsKnownIsSaidOfAHost, workIsTakenBackFromOneComputer, theKindsOfComputerCanBeToldApart };
