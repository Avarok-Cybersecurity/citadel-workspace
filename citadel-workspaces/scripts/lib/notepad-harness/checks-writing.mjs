/** Notepad in a window: Create File, the honest state, finding, two windows on one file, and text that outlives its page. */
import { card, choose, desktop, field, icon, menuOf, saved, still, until } from './drive.mjs';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const windowOf = (page) => page.locator('[data-testid="app-text"]:not([data-within="card"])');
const state = async (page) => (await windowOf(page).getByTestId('app-text-state').innerText()).trim();
const FILE = 'Shopping.txt';

async function opens(page, name, phone) {
  await still(page);
  if (phone) await icon(page, name).tap(); else await icon(page, name).dblclick();
  await field(windowOf(page)).waitFor({ timeout: 15_000 });
  await still(page);
}

export async function createsAFile({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  await still(page);
  const room = page.locator('.desk-room');
  if (v.phone) return; // A phone's own way to it is the ground check's (check-polish-harness.mjs).
  await room.click({ button: 'right', position: { x: 700, y: 300 } });
  await page.getByRole('menuitem', { name: 'Create File' }).hover();
  const row = page.getByRole('menuitem', { name: /Text file/ });
  await row.waitFor();
  await still(page);
  await shot('create');
  check(/Notepad/.test(await row.innerText()), 'Create File says what is made and which app makes it');
  await row.click();
  const naming = page.getByTestId('desk-naming');
  await until(() => naming.evaluate((el) => el === document.activeElement), (on) => on);
  await page.keyboard.type('Ideas');
  const named = await naming.inputValue();
  await page.keyboard.press('Enter');
  check(named === 'Ideas.txt' || named === 'Ideas', `its name is asked for first, the ending kept (${named})`);
  await field(windowOf(page)).waitFor({ timeout: 15_000 });
  check(await field(windowOf(page)).inputValue() === '', 'then it opens, empty');
  await field(windowOf(page)).click();
  await page.keyboard.type('First');
  const file = named.endsWith('.txt') ? named : `${named}.txt`;
  check(await until(() => saved(page, file), (t) => t === 'First') === 'First', 'what is written is in the file');
}

export async function saysWhatIsSaved({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  await opens(page, FILE, v.phone);
  const text = field(windowOf(page));
  await text.click();
  await page.evaluate(() => { window.__desk.server.takes = 700; });
  await page.keyboard.type('Bolts ');
  check(await until(() => state(page), (s) => s === 'Saving…', 2000) === 'Saving…', 'typing says Saving…');
  check(await until(() => state(page), (s) => s === 'Saved') === 'Saved' && (await saved(page, FILE)).includes('Bolts '), 'and Saved only once the file has it');
  await shot('window');
  await page.evaluate(() => { window.__desk.server.takes = 40; window.__desk.server.refuse = 'Your storage is full.'; });
  await page.keyboard.type('Nuts ');
  const says = windowOf(page).getByTestId('app-text-says');
  const why = await until(() => says.innerText(), (s) => s.includes('Not saved'));
  await shot('not-saved');
  check(why.includes('Your storage is full') && await state(page) === 'Not saved' && !(await saved(page, FILE)).includes('Nuts'), `refused, it says so and why (${JSON.stringify(why)})`);
  await page.evaluate(() => { window.__desk.server.refuse = null; });
  await says.getByRole('button').first().click();
  check(await until(() => state(page), (s) => s === 'Saved') === 'Saved' && (await saved(page, FILE)).includes('Bolts Nuts '), 'and trying again saves it');
  await text.click();
  await page.keyboard.press(`${MOD}+Z`);
  check(!(await text.inputValue()).includes('Nuts '), 'undo takes back what was typed');
  await page.keyboard.press(`${MOD}+Shift+Z`);
  check((await text.inputValue()).includes('Nuts '), 'redo puts it back');
  await page.keyboard.press(`${MOD}+F`);
  await page.keyboard.type('filters');
  const found = await until(() => windowOf(page).innerText(), (s) => /1 of 1/.test(s), 3000);
  await shot('find');
  check(/1 of 1/.test(found), 'find says how many there are');
  // The mark is drawn again when the field gets its size: read once nothing moves.
  await still(page);
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  const mark = await windowOf(page).locator('.app-text-behind mark').evaluate((el) => { const b = el.getBoundingClientRect(); const t = el.closest('.app-text-body').getBoundingClientRect(); const s = getComputedStyle(el); return { x: b.x - t.x, y: b.y - t.y, w: b.width, h: b.height, tall: parseFloat(s.lineHeight), pad: parseFloat(getComputedStyle(el.closest('.app-text-body').querySelector('textarea')).paddingLeft), letter: b.width / el.textContent.length }; });
  check(Math.abs(mark.x - mark.pad - 4 * mark.letter) < 1.5 && Math.floor((mark.y - 8) / mark.tall) === 2, `and marks the word where it stands (${JSON.stringify(mark)})`);
  await page.keyboard.press('Escape');
  check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'app-text-field', 'and closing it goes back to the text');
}

/** A second page is a second window of the same browser: the shipped cross-window path, not a stand-in. */
export async function twoWindowsOnOneFile({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  await opens(page, FILE, v.phone);
  const other = await page.context().newPage();
  await desktop(other, origin, query);
  await opens(other, FILE, v.phone);
  await page.evaluate(() => { window.__desk.server.takes = 600; });
  await other.evaluate(() => { window.__desk.server.takes = 600; });
  await Promise.all([field(windowOf(page)).pressSequentially('MINE '), field(windowOf(other)).pressSequentially('THEIRS ')]);
  const sides = [page, other];
  const lost = await until(async () => (await Promise.all(sides.map(state))).filter((s) => s === 'Not saved').length, (n) => n > 0);
  const kept = await saved(page, FILE);
  const both = await Promise.all(sides.map((p) => field(windowOf(p)).inputValue()));
  check(lost === 1 && (kept.includes('MINE') !== kept.includes('THEIRS')) && both[0].includes('MINE') && both[1].includes('THEIRS'), `one is saved, the other is told and keeps its text (${lost} told; the file has ${JSON.stringify(kept.slice(0, 20))})`);
  const told = (await state(page)) === 'Not saved' ? page : other;
  const says = windowOf(told).getByTestId('app-text-says');
  if (told === page) await shot('changed-elsewhere');
  check(await says.getByRole('button').count() >= 2, `and is asked which to keep (${JSON.stringify(await says.innerText())})`);
  await other.close();
}

export async function theCardAndTheWindowAreOneNote({ page, origin, v, query, check }) {
  if (v.phone) return;
  await desktop(page, origin, query);
  await menuOf(page, icon(page, FILE), false);
  await choose(page, 'Show as a widget');
  await field(card(page, FILE)).waitFor();
  await still(page);
  await page.keyboard.type('From the card ');
  await until(() => saved(page, FILE), (t) => t.includes('From the card'));
  await menuOf(page, card(page, FILE).getByTestId('desk-card-head'), false);
  await choose(page, /^Open/);
  await field(windowOf(page)).waitFor({ timeout: 15_000 });
  await until(() => field(windowOf(page)).inputValue(), (t) => t.includes('From the card'));
  await field(windowOf(page)).click();
  await page.keyboard.type('From the window ');
  const inCard = await until(() => field(card(page, FILE)).inputValue(), (t) => t.includes('From the window'));
  check(inCard.includes('From the window') && inCard.includes('From the card'), 'what the window writes shows in the card');
  check((await saved(page, FILE)).includes('From the window'), 'and is in the file');
}

export async function outlivesItsPage({ page, origin, v, query, check }) {
  await desktop(page, origin, query);
  await opens(page, FILE, v.phone);
  await field(windowOf(page)).click();
  await page.evaluate(() => { window.__desk.server.takes = 60_000; });
  await page.keyboard.type('Written and gone ');
  const context = page.context();
  // The desktop is written 400 ms after its window opened, the text within 250 ms of being typed.
  await page.waitForTimeout(400);
  await page.close({ runBeforeUnload: false });
  const next = await context.newPage();
  // The desktop comes back with its window open on the note, as it was left.
  await next.goto(`${origin}/?${query}`);
  await field(windowOf(next)).waitFor({ timeout: 30_000 });
  const text = await until(() => field(windowOf(next)).inputValue().catch(() => ''), (t) => t.includes('Written and gone'));
  check(text.includes('Written and gone'), 'text typed 400 ms before the page went is there when it is opened again');
  check((await until(() => saved(next, FILE), (t) => t.includes('Written and gone'))).includes('Written and gone'), 'and is saved then');
}

/** How long each letter typed at the end of a field takes to be painted: the middle one and the 95th of a hundred. */
async function lateness(page, text) {
  await text.evaluate((el) => {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    window.__late = [];
    el.addEventListener('beforeinput', () => { const t0 = performance.now(); requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => window.__late.push(performance.now() - t0); c.port2.postMessage(0); }); });
  });
  for (const key of 'quick as ever and then some more of it') { await page.keyboard.type(key); await page.waitForTimeout(30); }
  const late = (await page.evaluate(() => window.__late)).sort((a, b) => a - b);
  return { middle: late[Math.floor(late.length / 2)], p95: late[Math.floor(late.length * 0.95)] };
}

/** Beside a bare field of the browser's own with the same text: what a megabyte costs an engine is its own, what is added is ours. */
export async function aLargeNoteStaysQuick({ page, origin, v, query, check }) {
  const long = 'The press line ran all night without a stop.\n'.repeat(23_300);
  await page.goto(`${origin}/?forget`);
  await page.evaluate((text) => { const el = document.createElement('textarea'); el.id = 'bare'; el.wrap = 'off'; el.style.cssText = 'width:100%;height:600px;font:16px/24px ui-monospace,Menlo,monospace'; document.body.append(el); el.value = text; }, long);
  const bare = await lateness(page, page.locator('#bare'));
  await desktop(page, origin, query);
  await page.evaluate((text) => window.__desk.put('Long.txt', text), long);
  await icon(page, 'Long.txt').waitFor();
  await opens(page, 'Long.txt', v.phone);
  const text = field(windowOf(page));
  const size = (await text.inputValue()).length;
  const ours = await lateness(page, text);
  const say = ({ middle, p95 }) => `${middle.toFixed(0)} ms, p95 ${p95.toFixed(0)}`;
  check(size === long.length && ours.middle < bare.middle + 16, `${size} characters: a letter is on the screen in ${say(ours)}; in a bare field of this browser, ${say(bare)}`);
  check((await until(() => saved(page, 'Long.txt'), (t) => t.endsWith('more of it'), 15_000)).endsWith('more of it'), 'and is saved whole');
}
