/** check-app-place.mjs: what is asserted of the place around an app, in each of its states. */
import AxeBuilder from '@axe-core/playwright';
import { box, fmt, record, until, within } from './probe.mjs';

const PASSWORD = 'correct horse';
const MIN_TARGET_PX = 44;
const SLOW_MS = 25_000;
const at = (page, id) => page.getByTestId(id);

export async function isLocked(page, label, check) {
  const shown = await until(page, () => document.querySelector('[data-testid="app-identity-form"]') !== null, undefined, 30_000);
  if (!check(shown, `${label}: 1. the workspace's panel is in the app's place while the identity is locked`)) return false;
  const seen = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="app-page-host"]');
    const panel = document.querySelector('[data-testid="app-identity-panel"]').getBoundingClientRect();
    const top = document.elementFromPoint(panel.x + panel.width / 2, panel.y + 8);
    return { canvas: getComputedStyle(canvas).visibility, over: top?.closest('[data-testid="app-identity-panel"]') !== null, buttons: document.querySelectorAll('[data-testid="app-identity-panel"] button').length };
  });
  check(seen.canvas === 'hidden' && seen.over, `${label}: 1. the app under it can be neither seen nor reached (canvas ${seen.canvas})`);
  check(seen.buttons === 1, `${label}: 1. it has one button (${seen.buttons})`);
  const r = await record(page);
  check(r.agent.opens.length === 0, `${label}: 1. no session is open yet (${r.agent.opens.length})`);
  return true;
}

export async function connectsByItself(page, label, check) {
  const ok = await until(page, () => window.__page.agent.opens.length === 1 && document.querySelector('[data-testid="app-identity-panel"]') === null
    && document.querySelectorAll('[data-testid="app-region-overlay"] > *').length > 0, undefined, 20_000);
  check(ok, `${label}: connects the app by itself, and its own screen is there`);
}

export async function unlocksByKeyboard(page, label, check, onWrong) {
  await page.evaluate(() => { window.__sameDocument = true; });
  await at(page, 'app-identity-password').focus();
  await page.keyboard.type('not it');
  await page.keyboard.press('Enter');
  await at(page, 'app-identity-error').waitFor();
  check((await at(page, 'app-identity-error').innerText()).includes('does not unlock your identity'), `${label}: 2. a wrong password says so`);
  await onWrong();
  await at(page, 'app-identity-password').fill('');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await connectsByItself(page, `${label}: 2. the right password, by keyboard`, check);
  check(await page.evaluate(() => window.__sameDocument === true), `${label}: 2. without a reload`);
}

export async function loads(page, label, check, shot) {
  const there = await until(page, () => document.querySelector('[data-testid="app-page-skeleton"]') !== null);
  check(there, `${label}: 4. a skeleton is in the place while the app loads`);
  const [skeleton, host] = [await box(at(page, 'app-page-skeleton')), await box(at(page, 'app-page-host'))];
  check(within(skeleton, host, 1), `${label}: 4. it lies exactly where the app will be, so nothing moves (${fmt(skeleton)}, ${fmt(host)})`);
  check(await at(page, 'app-loading-retry').count() === 0, `${label}: 4. "Try again" is not offered at once`);
  await shot('loading');
  check(await until(page, () => document.querySelector('[data-testid="app-loading-retry"]') !== null, undefined, SLOW_MS), `${label}: 4. once it takes long, it says so and offers "Try again"`);
  await shot('slow');
}

export async function retriesAFailedLoad(page, label, check) {
  const words = await at(page, 'app-error-screen').innerText();
  check(words.includes('could not be loaded') && words.includes('Try again'), `${label}: 4. a load that failed says so and offers "Try again" (${JSON.stringify(words.slice(0, 120))})`);
  await at(page, 'app-error-reload').click();
  await connectsByItself(page, `${label}: 4. "Try again"`, check);
}

export async function saysWhoSees(page, label, check) {
  const line = await at(page, 'app-who-sees').innerText();
  check(line.includes('can open this app') && line.includes('The workspace never shows them yours.'), `${label}: 5. the frame says who can open it and what each sees (${JSON.stringify(line)})`);
}

export async function fits(page, label, check) {
  const small = await page.evaluate((min) => [...document.querySelectorAll('[data-testid="app-identity-panel"] :is(button,input:not([hidden])), [data-testid="app-page-skeleton"] button, [data-testid="app-error-screen"] button')]
    .map((el) => ({ what: el.textContent || el.getAttribute('type'), r: el.getBoundingClientRect() })).filter(({ r }) => r.height < min || r.width < min).map(({ what, r }) => `${what} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`), MIN_TARGET_PX);
  check(small.length === 0, `${label}: 6. every control is at least ${MIN_TARGET_PX} px${small.length ? ` (${small.join(', ')})` : ''}`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(wide <= 0, `${label}: 6. nothing runs past the edge (${wide})`);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations.filter((x) => x.impact === 'serious' || x.impact === 'critical');
  check(bad.length === 0, `${label}: 6. axe finds nothing serious${bad.length ? ` (${bad.map((x) => `${x.id}: ${x.nodes[0].html.slice(0, 120)}`).join('; ')})` : ''}`);
}
