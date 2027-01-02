/** A note that is no file yet: empty and written in at once, its own menus, its first save, and what it leaves when it is closed before that. */
import { desktop, field, still, until } from './drive.mjs';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const windowOf = (page) => page.locator('[data-testid="app-text"]:not([data-within="card"])');
const state = async (page) => (await windowOf(page).getByTestId('app-text-state').innerText()).trim();
const boxes = (page) => page.locator('.desk-zz-box');
const focused = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid'));

/** Notepad from the list of apps, with no file. */
async function opensNew(page, phone) {
  await still(page);
  if (phone) await page.getByRole('button', { name: 'All apps' }).first().tap();
  else { await page.getByTestId('desk-start').click(); await page.getByTestId('desk-menu').getByText('All apps', { exact: true }).first().click(); }
  const tile = page.locator('[data-testid="launcher-app"][aria-label="Open Notepad"]');
  await tile.waitFor();
  await still(page);
  await (phone ? tile.tap() : tile.click());
  await field(windowOf(page)).waitFor({ timeout: 15_000 });
  await still(page);
}
async function closes(page, phone) {
  await still(page);
  const close = phone ? page.getByRole('button', { name: /^Close/ }) : page.locator('.desk-window[data-active="true"]').getByRole('button', { name: /^Close/ });
  await close.first().click();
}
const files = (page) => page.evaluate(() => window.__desk.names());

export async function aNewNoteIsWrittenInAtOnce({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  await opensNew(page, v.phone);
  check(await until(() => focused(page), (t) => t === 'app-text-field') === 'app-text-field', 'it opens empty with the caret in it');
  check(await page.locator('.desk-brand path').first().evaluate((el) => getComputedStyle(el).stroke !== 'none'), 'the button that opens everything has its mark');
  await shot('new');
  await page.keyboard.type('Plan for May');
  check(await until(() => state(page), (s) => s === 'Not saved yet') === 'Not saved yet', 'and says it is not saved yet');
  if (v.phone) { await shot('new-typed'); await page.getByTestId('desk-phone-menus').tap(); await page.getByRole('button', { name: /^File/ }).click(); await still(page); await shot('menu-file'); await page.getByRole('button', { name: /^Save/ }).click(); }
  else {
    const file = page.getByRole('menuitem', { name: 'File', exact: true });
    await file.click();
    await page.getByRole('menuitem', { name: /^Save/ }).waitFor();
    await still(page);
    await shot('menu-file');
    await page.keyboard.press('Escape');
    await field(windowOf(page)).click();
    await page.keyboard.press(`${MOD}+S`);
  }
  const sheet = page.getByTestId('desk-save');
  await sheet.waitFor();
  await still(page);
  await shot('save');
  const named = await sheet.getByRole('textbox').inputValue();
  check(named === 'Plan for May' && (await sheet.locator('.desk-save-path').textContent()).includes(`${'/Desktop/Operations - Incident desk'}/Documents/`), `saving asks its name, the first line offered, and says where (${named})`);
  await page.getByTestId('desk-save-do').click();
  const then = [await until(() => state(page), (s) => s.startsWith('Saved')), ...(await files(page)).filter((f) => f.startsWith('Documents/'))];
  check(/^Saved in \/Desktop\/.*\/Documents\/,Documents\/Plan for May\.txt$/.test(then.join()), `and it is that file’s note (${then.join()})`);
  await field(windowOf(page)).click();
  await page.keyboard.type(' and June');
  check((await until(() => page.evaluate(() => window.__desk.text('Documents/Plan for May.txt')), (t) => t?.includes('June'))).includes('June'), 'what is written after goes into it');
  await still(page);
  await shot('saved');
  await closes(page, v.phone);
  await windowOf(page).waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  check(await boxes(page).count() === 0, 'closed, nothing of it stays behind');
}

export async function newOpensAnotherNote({ page, origin, v, query, check }) {
  await desktop(page, origin, query);
  await opensNew(page, v.phone);
  await page.keyboard.type('Ring the roller people');
  await until(() => state(page), (s) => s === 'Not saved yet');
  if (v.phone) { await page.getByTestId('desk-phone-menus').tap(); await page.getByRole('button', { name: /^File/ }).click(); await still(page); await page.getByRole('button', { name: /^New/ }).click(); }
  else { await page.getByRole('menuitem', { name: 'File', exact: true }).click(); await page.getByRole('menuitem', { name: /^New/ }).click(); }
  const texts = () => page.locator('[data-testid="app-text"]:not([data-within="card"]) textarea').evaluateAll((all) => all.map((el) => el.value).sort().join('|'));
  check(await until(texts, (t) => t === '|Ring the roller people') === '|Ring the roller people', `New is another note, empty, beside the first (${await texts()})`);
  await still(page);
  if (v.phone) return;
  const names = await page.locator('.sb-win-name').evaluateAll((all) => all.map((el) => [el.textContent, el.scrollWidth - el.clientWidth]));
  check(names.some(([name]) => name === 'Ring the roller people') && names.every(([, cut]) => cut <= 0), `the bar has room for the name of each, and writes it whole (${JSON.stringify(names)})`);
}

export async function anEmptyNoteJustGoes({ page, origin, v, query, check }) {
  await desktop(page, origin, query);
  await opensNew(page, v.phone);
  await until(() => state(page), (s) => s === 'New note');
  await closes(page, v.phone);
  await windowOf(page).waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  check(await boxes(page).count() === 0 && (await files(page)).every((f) => !f.startsWith('Documents/')), 'an empty note closes and leaves nothing');
}

export async function aNoteIsSuspended({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  await opensNew(page, v.phone);
  await field(windowOf(page)).click();
  await page.keyboard.type('Ring the roller people\nAsk for two\nAnd the last words');
  await closes(page, v.phone);
  await boxes(page).first().waitFor({ timeout: 8000 });
  await still(page);
  check(await boxes(page).count() === 1, 'closed unsaved, it stands in the bar');
  const seen = await boxes(page).first().evaluate((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.right <= innerWidth && b.bottom <= innerHeight && el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) && el.querySelector('img, svg') !== null; });
  const called = await boxes(page).first().getAttribute('aria-label');
  check(seen && /^Ring the roller people, Notepad, suspended/.test(called), `in sight, and called by its first words (${called}, ${JSON.stringify(await boxes(page).first().boundingBox())})`);
  if (v.phone) await boxes(page).first().tap(); else await boxes(page).first().hover();
  const card = page.getByTestId('desk-suspended-card');
  await card.waitFor();
  await still(page);
  await shot('suspended');
  const words = await card.innerText();
  check(/3 lines not saved/.test(words) && /Notepad/.test(words) && /Suspended/i.test(words), `its card says what is not saved (${JSON.stringify(words)})`);
  const at = await card.evaluate((el) => { const b = el.getBoundingClientRect(); const over = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return b.x >= 0 && b.y >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && el.contains(over); });
  check(at, 'and is whole on the screen with nothing over it');
  await page.reload();
  await boxes(page).first().waitFor({ timeout: 30_000 });
  check(true, 'it is there after the page was loaded again');
  await still(page);
  await boxes(page).first().focus();
  await page.keyboard.press('Enter');
  await field(windowOf(page)).waitFor({ timeout: 15_000 });
  const back = await until(() => field(windowOf(page)).inputValue(), (t) => t !== '');
  check(back === 'Ring the roller people\nAsk for two\nAnd the last words' && await until(() => boxes(page).count(), (n) => n === 0) === 0, 'resumed, every word is back and the box is gone');
  await still(page);
  await shot('resumed');
  await closes(page, v.phone);
  await boxes(page).first().waitFor({ timeout: 8000 });
  await still(page);
  if (v.phone) await boxes(page).first().tap(); else await boxes(page).first().hover();
  await page.getByTestId('desk-suspended-throw').click();
  await still(page);
  await shot('throw-away');
  check(/gone for good/.test(await page.getByTestId('desk-suspended-card').innerText()) && await boxes(page).count() === 1, 'throwing it away asks first');
  await page.getByTestId('desk-suspended-gone').click();
  check(await until(() => boxes(page).count(), (n) => n === 0) === 0, 'then it is gone');
}

export async function aNoteOutlivesAPageThatGoes({ page, origin, v, query, check }) {
  await desktop(page, origin, query);
  await opensNew(page, v.phone);
  await field(windowOf(page)).click();
  await page.keyboard.type('Written and gone');
  await page.waitForTimeout(500);
  const context = page.context();
  await page.close({ runBeforeUnload: false });
  const next = await context.newPage();
  await next.goto(`${origin}/?${query}`);
  await field(windowOf(next)).waitFor({ timeout: 30_000 });
  const text = await until(() => field(windowOf(next)).inputValue().catch(() => ''), (t) => t !== '');
  check(text === 'Written and gone', `its window comes back with what was written (${JSON.stringify(text)})`);
}

export async function manySuspendedShareTheBar({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  for (let i = 1; i <= 5; i += 1) {
    await opensNew(page, v.phone);
    await field(windowOf(page)).click();
    await page.keyboard.type(`Note ${i}`);
    await closes(page, v.phone);
    await windowOf(page).waitFor({ state: 'detached' });
  }
  // A phone's foot has one box for what is suspended (bars/parts/PhoneFoot.tsx): the app itself when it is one, the list of them when several.
  const most = v.phone ? 1 : 7;
  const last = v.phone ? '+5' : '';
  await until(() => boxes(page).last().innerText(), (t) => t === last);
  const n = await until(() => boxes(page).count(), (c) => c === Math.min(5, most));
  await still(page);
  await shot('many');
  const at = await page.evaluate(() => [...document.querySelectorAll('.desk-zz-box')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.right)]; }));
  const wide = page.viewportSize().width;
  const fits = at.every(([x, right], i) => x >= 0 && right <= wide && (i === 0 || x >= at[i - 1][1]));
  if (v.phone) { await boxes(page).last().tap(); await still(page); await shot('many-list'); }
  check(n === Math.min(5, most) && fits, `five of them: ${n} boxes side by side, whole (${JSON.stringify(at)})`);
}
