/** check-app-place.mjs: what is asserted of the place around an app, in each of its states. */
import AxeBuilder from '@axe-core/playwright';
import { box, fmt, record, until, within } from './probe.mjs';

const PASSWORD = 'correct horse';
const MIN_TARGET_PX = 44;
const SLOW_MS = 25_000;
const at = (page, id) => page.getByTestId(id);

export async function isLocked(page, label, check) {
  const shown = await until(page, () => document.querySelector('[data-testid="app-identity-open"]') !== null, undefined, 30_000);
  if (!check(shown, `${label}: 1. the workspace's panel is in the app's place while the identity is locked`)) return false;
  const seen = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="app-page-host"]');
    const panel = document.querySelector('[data-testid="app-identity-panel"]').getBoundingClientRect();
    const top = document.elementFromPoint(panel.x + panel.width / 2, panel.y + 8);
    return { canvas: getComputedStyle(canvas).visibility, over: top?.closest('[data-testid="app-identity-panel"]') !== null, buttons: document.querySelectorAll('[data-testid="app-identity-panel"] button').length, fields: document.querySelectorAll('[data-testid="app-identity-panel"] input').length };
  });
  check(seen.canvas === 'hidden' && seen.over, `${label}: 1. the app under it can be neither seen nor reached (canvas ${seen.canvas})`);
  check(seen.buttons === 1 && seen.fields === 0, `${label}: 1. it has one button and asks for nothing typed (${seen.buttons}, ${seen.fields})`);
  const r = await record(page);
  check(r.agent.opens.length === 0, `${label}: 1. no session is open yet (${r.agent.opens.length})`);
  return true;
}

export async function connectsByItself(page, label, check) {
  const ok = await until(page, () => window.__page.agent.opens.length === 1 && document.querySelector('[data-testid="app-identity-panel"]') === null
    && document.querySelectorAll('[data-testid="app-region-overlay"] > *').length > 0, undefined, 20_000);
  check(ok, `${label}: connects the app by itself, and its own screen is there`);
}

/** The password is asked for where no app can draw, and no app hears what is typed. */
export async function asksOverThePage(page, label, check) {
  await at(page, 'app-identity-open').focus();
  await page.keyboard.press('Enter');
  await at(page, 'app-identity-password').waitFor();
  const seen = await page.evaluate(() => {
    const over = (id) => {
      const r = document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
      const top = document.elementFromPoint(r.x + 12, r.y + r.height / 2);
      return top !== null && top.closest('#root') === null;
    };
    const scrim = document.querySelector('[data-surface="scrim"]').getBoundingClientRect();
    return { line: over('app-who-sees'), place: over('app-page-host'), whole: scrim.x <= 0 && scrim.y <= 0 && scrim.width >= innerWidth && scrim.height >= innerHeight,
      field: document.activeElement?.getAttribute('data-testid'), inRoot: document.querySelector('#root [type="password"]') !== null };
  });
  check(seen.whole && seen.line && seen.place && !seen.inRoot, `${label}: 1. the password is asked for in a dialog over the whole page, the frame's own line included (${JSON.stringify(seen)})`);
  check(seen.field === 'app-identity-password', `${label}: 1. the caret is in the field (${seen.field})`);
}

async function appHearsNothing(page, label, check) {
  const { x, y, width, height } = await at(page, 'app-page-host').boundingBox();
  await page.mouse.move(x + 20, y + height - 20);
  await page.mouse.move(x + width - 20, y + height - 40);
  await page.mouse.wheel(0, 40);
  // Straight at the app's own canvas too, past the dialog.
  await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="app-zone-canvas"]');
    const data = new DataTransfer();
    data.setData('text/plain', 'pasted secret');
    for (const e of [new KeyboardEvent('keydown', { key: 'x', bubbles: true }), new PointerEvent('pointerdown', { bubbles: true }), new MouseEvent('click', { bubbles: true, clientX: 60, clientY: 200 }),
      new ClipboardEvent('paste', { bubbles: true, clipboardData: data })]) canvas.dispatchEvent(e);
  });
  const told = await page.evaluate(() => window.__page.worker.personEvents);
  check(told.length === 0, `${label}: 2. while it is asked, the app gets no key, pointer, wheel or paste (${told.join(', ')})`);
}

/** The other half: the same page does give the app what is meant for it, once nothing is asked. */
async function appHearsAgain(page, label, check) {
  await page.evaluate(() => document.querySelector('[data-testid="app-zone-canvas"]').focus());
  await page.keyboard.press('a');
  check(await until(page, () => window.__page.worker.personEvents.includes('key')), `${label}: 2. and once connected it gets what is typed into it`);
}

/** What the loader's words are against its ground, once it has arrived: 4.5:1, as any text. */
async function visibleSkeleton(page, label, check) {
  await until(page, () => [...document.querySelectorAll('[data-testid="app-page-skeleton"] :is(.conduit-mark, .conduit-words)')].every((el) => getComputedStyle(el).opacity === '1'));
  const ratio = await page.evaluate(() => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const place = document.querySelector('[data-testid="app-page-skeleton"]');
    const lum = (colour) => {
      ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [lum(getComputedStyle(place).backgroundColor), lum(getComputedStyle(place.querySelector('.conduit-says')).color)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  check(ratio >= 4.5, `${label}: 4. the loader's words stand out from their ground (${ratio.toFixed(2)}:1)`);
}

export async function unlocksByKeyboard(page, label, check, onWrong) {
  await page.evaluate(() => { window.__sameDocument = true; });
  await page.keyboard.type('not it');
  await appHearsNothing(page, label, check);
  await page.keyboard.press('Enter');
  await at(page, 'app-identity-error').waitFor();
  check((await at(page, 'app-identity-error').innerText()).includes('does not unlock your identity'), `${label}: 2. a wrong password says so`);
  await onWrong();
  await at(page, 'app-identity-password').fill('');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await connectsByItself(page, `${label}: 2. the right password, by keyboard`, check);
  check(await page.evaluate(() => window.__sameDocument === true), `${label}: 2. without a reload`);
  await appHearsAgain(page, label, check);
}

export async function loads(page, label, check, shot) {
  const there = await until(page, () => document.querySelector('[data-testid="app-page-skeleton"]') !== null);
  check(there, `${label}: 4. the loader is in the place while the app loads`);
  const [skeleton, host] = [await box(at(page, 'app-page-skeleton')), await box(at(page, 'app-page-host'))];
  check(within(skeleton, host, 1), `${label}: 4. it lies exactly where the app will be, so nothing moves (${fmt(skeleton)}, ${fmt(host)})`);
  check(await at(page, 'app-loading-retry').count() === 0, `${label}: 4. "Try again" is not offered at once`);
  await visibleSkeleton(page, label, check);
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
  // Sizes and colours are read once what is opening has opened.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  const small = await page.evaluate((min) => [...document.querySelectorAll('[data-testid="app-identity-panel"] button, [data-testid="app-identity-dialog"] :is(button,input:not([hidden])), [data-testid="app-page-skeleton"] button, [data-testid="app-error-screen"] button')]
    .map((el) => ({ what: el.textContent || el.getAttribute('type'), r: el.getBoundingClientRect() })).filter(({ r }) => r.height < min || r.width < min).map(({ what, r }) => `${what} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`), MIN_TARGET_PX);
  check(small.length === 0, `${label}: 6. every control is at least ${MIN_TARGET_PX} px${small.length ? ` (${small.join(', ')})` : ''}`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(wide <= 0, `${label}: 6. nothing runs past the edge (${wide})`);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations.filter((x) => x.impact === 'serious' || x.impact === 'critical');
  check(bad.length === 0, `${label}: 6. axe finds nothing serious${bad.length ? ` (${bad.map((x) => `${x.id}: ${x.nodes[0].html.slice(0, 120)}`).join('; ')})` : ''}`);
}
