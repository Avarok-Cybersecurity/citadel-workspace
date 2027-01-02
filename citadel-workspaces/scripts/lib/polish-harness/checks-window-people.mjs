import { tabKey } from './checks-home.mjs';
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * Who else is in a window, as drawn: in its bar just before the controls, inside it, over nothing,
 * leaving the name its share, from none to forty people and from 360 px to 1200; the list that folds down from it;
 * and what reads of them against the bar they stand on.
 */
const phoneOf = (viewport) => viewport.width < 768;
const WIDTHS = [360, 480, 800, 1200];
const open = async (page, url, count, more = '') => {
  await page.goto(`${url(`window-people-${count}`)}${more}`);
  await page.locator('.desk-titlebar, .desk-phone-bar').first().waitFor({ state: 'attached' });
  if (count > 0 && !more.includes('off')) await page.getByTestId('desk-people').waitFor();
  await settled(page);
};
/** Everything the bar holds that a person reads or presses, as it is on the page. */
const barOf = (page) => page.evaluate(() => {
  const bar = document.querySelector('.desk-slide[data-near="true"] .desk-titlebar, .desk-phone-bar');
  const box = (el) => { const r = el.getBoundingClientRect(); return { what: el.getAttribute('aria-label') ?? el.textContent.trim(), x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const people = bar.querySelector('[data-testid="desk-people"]');
  return {
    bar: box(bar), people: people && box(people), name: box(bar.querySelector('.desk-title')),
    faces: people === null ? [] : [...people.querySelectorAll('.desk-face')].map((el) => ({ ...box(el), radius: getComputedStyle(el).borderRadius })),
    rest: people?.querySelector('[data-testid="desk-people-n"]')?.textContent ?? null,
    held: people === null ? [] : [...people.children].map(box),
    buttons: [...bar.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().width > 0).map(box),
  };
});
const near = (a, b) => Math.abs(a - b) <= 0.6;
const overlap = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
/** What must hold of any bar, whoever is in the window. */
function sound(m, where) {
  for (const button of m.buttons) assert.ok(button.x >= m.bar.x - 0.6 && button.r <= m.bar.r + 0.6, `${where}: "${button.what}" leaves the bar`);
  m.buttons.forEach((a, i) => m.buttons.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `${where}: "${a.what}" lies on "${b.what}"`)));
  if (m.people === null) return;
  assert.ok(!overlap(m.people, m.name), `${where}: the faces lie on the window's name`);
  assert.ok(near(m.people.h, 32) && m.people.y >= m.bar.y && m.people.b <= m.bar.b, `${where}: the button is ${JSON.stringify(m.people)}`);
  for (const f of m.faces) assert.ok(near(f.w, 24) && near(f.h, 24), `${where}: a face is ${f.w}x${f.h}`);
  m.held.slice(1).forEach((h, i) => assert.ok(near(m.held[i].r - h.x, 4), `${where}: two of them overlap by ${m.held[i].r - h.x}`));
  for (const h of m.held) assert.ok(h.x >= m.people.x && h.r <= m.people.r, `${where}: "${h.what}" leaves the button`);
  const next = m.buttons.filter((b) => b.x >= m.people.r - 0.5).sort((a, b) => a.x - b.x)[0];
  // On a phone the window's menus are the first of them.
  assert.match(next.what, /^(Minimise|Close) | menus$/, `${where}: "${next.what}" stands between the faces and the controls`);
}

/** `most` faces and the number of the rest, and a number alone when there is no room for one. */
const wanted = (count, most) => ({ faces: Math.min(count, most), rest: count <= most ? null : most === 0 ? `${count}` : `+${count - most}` });
async function theBarHoldsWhoeverIsHere({ page, url, viewport }) {
  for (const count of [0, 1, 3, 12, 40]) for (const w of phoneOf(viewport) ? [viewport.width] : WIDTHS) {
    await open(page, url, count, `&w=${w}`);
    const m = await barOf(page);
    const where = `${count} at ${w}`;
    sound(m, where);
    if (count === 0) { assert.equal(m.people, null, `${where}: something is drawn for nobody`); continue; }
    assert.deepEqual({ faces: m.faces.length, rest: m.rest }, wanted(count, 3), where);
    assert.match(m.people.what, /in this window: Ada Lovelace/, where);
    // People round, and after them bots, square.
    if (count === 3) assert.deepEqual(m.faces.map((f) => parseFloat(f.radius) >= 12 || f.radius === '50%'), [true, true, false], where);
    assert.ok(m.name.w >= 80, `${where}: the name has ${m.name.w}px`);
  }
}
theBarHoldsWhoeverIsHere.colourBlind = true;

async function anAppsToolsAndTheFacesShareTheBar({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  for (const count of [1, 12]) for (const w of WIDTHS) {
    await open(page, url, count, `&w=${w}&tools`);
    const m = await barOf(page);
    sound(m, `tools, ${count} at ${w}`);
    assert.ok(m.buttons.some((b) => b.what === 'Undo'), `at ${w} the app's tools are not in the bar`);
    assert.deepEqual({ faces: m.faces.length, rest: m.rest }, wanted(count, w > 720 ? 3 : w >= 400 ? 1 : 0), `tools, ${count} at ${w}`);
  }
}
anAppsToolsAndTheFacesShareTheBar.colourBlind = true;

async function aDesktopThatIsNotSharedShowsNobody({ page, url }) {
  await open(page, url, 3, '&off');
  await page.waitForTimeout(1_500);
  assert.equal(await page.getByTestId('desk-people').count(), 0);
}
aDesktopThatIsNotSharedShowsNobody.colourBlind = true;

async function pressedTheyAreListed({ page, url, viewport }) {
  await open(page, url, 12);
  const faces = page.getByTestId('desk-people');
  if (!phoneOf(viewport)) {
    // Away and back by key, each step seen before the next: a hint asked back within the few milliseconds in which it is
    // still closing hears its own "a hint opened" and closes for good (the tooltip's, not a person's, pace).
    const hint = page.getByTestId('desk-people-hint').first();
    await faces.focus();
    await hint.waitFor();
    await page.keyboard.press(`Shift+${tabKey(page)}`);
    await hint.waitFor({ state: 'detached' });
    await page.keyboard.press(tabKey(page));
    assert.ok(await faces.evaluate((el) => el === document.activeElement), 'the faces are not reached by key');
    assert.match(await page.getByTestId('desk-people-hint').first().innerText(), /Ada Lovelace, person\s+Grace Hopper, person/);
  }
  await faces.click();
  const list = page.getByTestId('desk-people-list');
  await list.waitFor();
  await settled(page);
  const measured = () => list.evaluate((el) => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const over = el.closest('.desk-window, [data-testid="desk-phone"]');
    return { panel: box(el), over: box(over), bar: box(over.querySelector('.desk-titlebar, .desk-phone-bar')), scrolls: el.scrollHeight > el.clientHeight, rows: [...el.querySelectorAll('li')].map((li) => ({ row: box(li), kind: li.dataset.kind, face: getComputedStyle(li.firstElementChild).borderRadius, name: box(li.querySelector('strong').parentElement), write: li.querySelector('button') && box(li.querySelector('button')) })) };
  });
  const m = await measured();
  assert.ok(Math.abs(m.panel.y - (m.bar.b - 1)) <= 2, `the list starts at ${m.panel.y}, the bar ends at ${m.bar.b}`);
  assert.ok(m.panel.x >= m.over.x && m.panel.r <= m.over.r && m.panel.b <= m.over.b, `the list ${JSON.stringify(m.panel)} leaves its window ${JSON.stringify(m.over)}`);
  assert.equal(m.rows.length, 4, 'this person and the first three');
  await page.getByTestId('desk-people-more').click();
  const all = await measured();
  assert.equal(all.rows.length, 13);
  assert.ok(all.panel.b <= all.over.b, 'everyone at once is longer than the window');
  for (const { row, name, write } of all.rows) {
    assert.ok(row.h >= 52, `a row is ${row.h}px high`);
    if (write === null) continue;
    assert.ok(write.w >= 44 && write.h >= 44, `the way to write is ${write.w}x${write.h}`);
    assert.ok(!overlap(name, write) && row.r <= all.panel.r, 'a name lies on the way to write to them');
  }
  const round = new Set(all.rows.filter((r) => r.kind === 'person').map((r) => r.face));
  assert.ok(all.rows.filter((r) => r.kind === 'bot').every((r) => !round.has(r.face)), 'a bot is drawn as a person is');
  // Nothing is said that is not so: nobody watches this window, and nobody can be given it.
  assert.doesNotMatch(await list.innerText(), /lend|watching|pointing/i);
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  assert.ok(await faces.evaluate((el) => el === document.activeElement), 'Esc does not give the focus back');
  await faces.click();
  await page.getByTestId('desk-people-more').click();
  await list.getByRole('button', { name: 'Message Rota' }).click();
  assert.equal(await page.evaluate(() => document.body.dataset.messaged), 'rota');
  await list.waitFor({ state: 'detached' });
}

/** Ink over what is really behind it: pixels of the bar as drawn with the text hidden, against the colour the text has. */
async function whatIsSaidOfThemReads({ page, url }) {
  await open(page, url, 12, '&w=1200');
  await page.getByTestId('desk-people').click();
  await page.getByTestId('desk-people-list').waitFor();
  await settled(page);
  const parts = ['.desk-people > .desk-people-n', '.desk-people-head', '.desk-people-head > span', '.desk-people-who strong', '.desk-people-who > small', '.desk-people-more .desk-people-n', '.desk-people-more small', '.desk-people-foot'];
  for (const selector of parts) {
    const el = page.locator(selector).first();
    const at = await el.evaluate((e) => { const r = e.getBoundingClientRect(); const c = document.createElement('canvas').getContext('2d'); let ink = e; while (ink.firstElementChild !== null && ink.childNodes.length === 1) ink = ink.firstElementChild; c.fillStyle = getComputedStyle(ink).color; c.fillRect(0, 0, 1, 1); return { x: r.x + 6, y: r.y + r.height / 2, ink: [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)] }; });
    const style = await page.addStyleTag({ content: `${selector}, ${selector} * { color: transparent !important; -webkit-text-fill-color: transparent !important; }` });
    const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
    await style.evaluate((s) => s.remove());
    const ground = await page.evaluate(async ([data, { x, y }]) => { const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()); const c = new OffscreenCanvas(image.width, image.height).getContext('2d'); c.drawImage(image, 0, 0); const s = image.width / innerWidth; return [...c.getImageData(Math.round(x * s), Math.round(y * s), 1, 1).data.slice(0, 3)]; }, [png, at]);
    const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (Math.max(lum(at.ink), lum(ground)) + 0.05) / (Math.min(lum(at.ink), lum(ground)) + 0.05);
    assert.ok(ratio >= 4.5, `${selector} reads at ${ratio.toFixed(2)}:1 (${at.ink} on ${ground})`);
  }
}

export const WINDOW_PEOPLE_CHECKS = { theBarHoldsWhoeverIsHere, anAppsToolsAndTheFacesShareTheBar, aDesktopThatIsNotSharedShowsNobody, pressedTheyAreListed, whatIsSaidOfThemReads };
