/** A note's icon becoming a card on the desktop, and an icon again: one movement, the corner kept. */
import { box, card, choose, desktop, field, icon, menuOf, near, overlap, saved, still, until } from './drive.mjs';

const NAME = 'Standup.txt';

/** The box and opacity of the card's face at each frame from now on, for `ms`. */
const watch = (page, name, ms) => page.evaluate(([key, for_]) => new Promise((done) => {
  const seen = [];
  const t0 = performance.now();
  const look = () => {
    const el = document.querySelector(`[data-testid="desk-card"][data-key="${key}"] .desk-card`);
    if (el) { const b = el.getBoundingClientRect(); seen.push({ t: performance.now() - t0, x: b.x, y: b.y, w: b.width, h: b.height, o: Number(getComputedStyle(el).opacity) }); }
    if (performance.now() - t0 < for_) requestAnimationFrame(look); else done(seen);
  };
  requestAnimationFrame(look);
}), [`file:${name}`, ms]);

export async function growsAndGoesBack({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  const others = ['Read me.md', 'Shopping.txt', 'Plans'];
  const was = await box(icon(page, NAME));
  const before = await Promise.all(others.map((n) => box(icon(page, n))));
  await menuOf(page, icon(page, NAME), v.phone);
  await shot('menu');
  const growing = watch(page, NAME, 700);
  await choose(page, 'Show as a widget');
  const frames = await growing;
  await still(page);
  const now = await box(card(page, NAME));
  const grown = frames.filter((f, i) => i === 0 || f.w !== frames[i - 1].w);
  const steady = grown.every((f, i) => i === 0 || (f.w >= grown[i - 1].w - 0.5 && f.o >= grown[i - 1].o - 0.01));
  check(grown.length >= 4 && steady && grown[0].w < now.w * 0.75, `it grows from small to its size without a step back (${grown.length} sizes, first ${Math.round(grown[0]?.w ?? 0)} of ${Math.round(now.w)} px)`);
  const middle = { x: was.x + was.w / 2, y: was.y + was.h / 2 };
  const first = frames[0];
  check(first !== undefined && middle.x > first.x - 40 && middle.x < first.x + first.w + 40 && first.y < was.y + was.h && first.y + first.h > was.y, `it grows out of its icon (${JSON.stringify(first)} from ${JSON.stringify(was)})`);
  const lower = await page.evaluate(() => document.querySelector('.desk-room').getBoundingClientRect().bottom);
  // A phone's card is as wide as the phone: it keeps its icon's row.
  check((v.phone || near(now.x, was.x)) && (near(now.y, was.y) || was.y + now.h > lower - 80), `the note keeps the corner its icon had (${Math.round(now.x)},${Math.round(now.y)} from ${Math.round(was.x)},${Math.round(was.y)})`);
  const after = await Promise.all(others.map((n) => box(icon(page, n))));
  check(after.every((b) => !overlap(b, now)), 'no icon is under it');
  check(after.every((b, i) => overlap(before[i], now) || (near(b.x, before[i].x) && near(b.y, before[i].y))), 'only what it covers moved aside');
  await field(card(page, NAME)).waitFor();
  if (!v.phone) {
    const on = await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), (id) => id === 'app-text-field', 3000);
    check(on === 'app-text-field', `the keyboard is in the note (${on})`);
  } else await field(card(page, NAME)).tap();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await page.keyboard.type('Bring the drawings\n');
  const kept = await until(() => saved(page, NAME), (t) => t?.startsWith('Bring the drawings\nMonday'));
  check(kept?.startsWith('Bring the drawings\nMonday') === true, `what is written in the card is saved in the file (${JSON.stringify(kept?.slice(0, 40))})`);
  await still(page);
  await shot('card');

  await page.reload();
  await card(page, NAME).waitFor({ timeout: 30_000 });
  const reread = await until(() => field(card(page, NAME)).inputValue().catch(() => ''), (t) => t.startsWith('Bring the drawings'));
  const again = await box(card(page, NAME));
  check(reread.startsWith('Bring the drawings') && near(again.x, now.x) && near(again.y, now.y) && near(again.w, now.w), 'after a reload it stands where it stood, with its text');
  const names = await card(page, NAME).evaluate((el) => ({ role: el.getAttribute('role'), name: el.getAttribute('aria-label'), buttons: [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')), field: el.querySelector('textarea')?.getAttribute('aria-label') }));
  check(names.role === 'group' && names.name === `${NAME}, widget` && names.buttons.every((n) => n) && Boolean(names.field), `everything in it has a name (${JSON.stringify(names)})`);

  const back = card(page, NAME).getByRole('button', { name: `Show ${NAME} as an icon` });
  if (v.phone) { const b = await box(back); check(b.w >= 44 && b.h >= 44, `the way back is ${b.w} by ${b.h} px to a finger`); }
  await back.click();
  await icon(page, NAME).waitFor();
  await still(page);
  const home = await Promise.all([NAME, ...others].map((n) => box(icon(page, n))));
  check([was, ...before].every((b, i) => near(b.x, home[i].x) && near(b.y, home[i].y)), 'it goes back into its icon, and every icon is where it was');
}

export async function movesAndIsSized({ page, origin, v, query, check, shot }) {
  if (v.phone) return;
  await desktop(page, origin, query);
  await menuOf(page, icon(page, NAME), false);
  await choose(page, 'Show as a widget');
  await field(card(page, NAME)).waitFor();
  await still(page);
  const a = await box(card(page, NAME));
  const head = card(page, NAME).getByTestId('desk-card-head');
  const h = await box(head);
  // To where there is room for it: down from the top of the desktop, up from its foot.
  const down = a.y < 300 ? 1 : -1;
  await page.mouse.move(h.x + 90, h.y + 18);
  await page.mouse.down();
  await page.mouse.move(h.x + 200, h.y + 60 * down, { steps: 6 });
  await page.mouse.move(h.x + 90 + 96 * 3, h.y + 18 + 104 * 2 * down, { steps: 6 });
  await page.mouse.up();
  await still(page);
  const b = await box(card(page, NAME));
  check(near(b.x - a.x, 288) && near(b.y - a.y, 208 * down), `held by its name it goes where it is put (${Math.round(b.x - a.x)},${Math.round(b.y - a.y)})`);
  const corner = card(page, NAME).locator('.desk-card-size');
  const c = await box(corner);
  await page.mouse.move(c.x + 12, c.y + 12);
  await page.mouse.down();
  await page.mouse.move(c.x + 12 + 100, c.y + 12 + 110, { steps: 8 });
  await shot('sizing');
  await page.mouse.up();
  await still(page);
  const d = await box(card(page, NAME));
  check(near(d.w - b.w, 96) && near(d.h - b.h, 104) && near(d.x, b.x), `its corner makes it larger, a place at a time (${Math.round(d.w - b.w)} by ${Math.round(d.h - b.h)})`);
  await corner.focus();
  await page.keyboard.press('ArrowLeft');
  await still(page);
  const e = await box(card(page, NAME));
  check(near(d.w - e.w, 96), 'the arrow keys do the same');
  await card(page, NAME).focus();
  await page.keyboard.press('F2');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.type('Monday plan.txt');
  await page.keyboard.press('Enter');
  await card(page, 'Monday plan.txt').waitFor();
  await field(card(page, 'Monday plan.txt')).click();
  await page.keyboard.type('Z');
  const kept = await until(() => saved(page, 'Monday plan.txt'), (t) => t?.includes('Z') === true);
  check(kept?.includes('Z') === true, 'renamed, it is the same note and is saved under its new name');
}
