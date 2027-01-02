import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { openStyles } from './checks-start-bars-choice.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { forEveryStyle } from './start-bar-styles.mjs';

/**
 * The small pictures of windows a bar shows (Shelf), in a real browser, by the rules of
 * docs/plans/start-bar-window-pictures.md: a picture is of its window and of no other; a window
 * with a frame in it stands as a card, never as a picture; pictures are taken on leaving a window
 * and once at rest, not while it stays; none is shown or taken while someone else sees the
 * desktop; and no picture is read back, stored, or sent anywhere.
 */
const phoneOf = (viewport) => viewport.width < 768;
const SEEN_BY = ['screen', 'view', 'keyboard', 'recording'];
const box = (id) => `.sb [data-testid="desk-task-${id}"], .sb [data-testid="desk-stack-${id}"]`;

/** Counts the pictures made: each is one SVG image decoded. */
const COUNTING = () => {
  window.__picturesMade = 0;
  const decode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = function counted() { if (String(this.src).startsWith('data:image/svg+xml')) window.__picturesMade += 1; return decode.call(this); };
};
const made = (page) => page.evaluate(() => window.__picturesMade);
async function own(page, viewport, script) {
  const context = await newParityContext(page.context().browser(), { viewport, reducedMotion: 'reduce', colorScheme: await page.evaluate(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light')) });
  await context.addInitScript(COUNTING);
  if (script) await context.addInitScript(script);
  return context;
}
async function shown(page, address) {
  await page.goto(address);
  await page.locator('.sb').waitFor();
  await settled(page);
}
const pictureIn = (page, id) => page.locator(box(id)).locator('canvas').first();
/** The share of a window's picture in the bar that is red, and that is blue, and its size. */
const inked = (page, id) => pictureIn(page, id).evaluate((canvas) => {
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let red = 0, blue = 0;
  for (let i = 0; i < data.length; i += 4) { if (data[i] > 180 && data[i + 1] < 90 && data[i + 2] < 90) red += 1; if (data[i + 2] > 180 && data[i] < 90 && data[i + 1] < 90) blue += 1; }
  const all = data.length / 4;
  return { red: red / all, blue: blue / all, w: canvas.width, h: canvas.height };
});
/** Paints what a window shows in one colour: what the window is showing now, and no other window is. */
const paint = (page, id, colour) => page.locator(`.desk-window[data-window="${id}"] [data-testid="desk-board"]`).evaluate((el, c) => { el.style.background = c; for (const inner of el.querySelectorAll('*')) inner.style.background = c; }, colour);
const share = (n) => `${Math.round(n * 100)}%`;

async function aWindowsPictureIsOfThatWindow({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  const context = await own(page, viewport);
  try {
    const desk = await context.newPage();
    await shown(desk, url('bar-day-quiet'));
    // The desktop rests: each window that can be pictured is, once.
    await pictureIn(desk, 1).waitFor({ timeout: 8000 }).catch(() => assert.fail('the window in front has no picture after the desktop rested'));
    await pictureIn(desk, 2).waitFor({ timeout: 8000 }).catch(() => assert.fail('a window behind has no picture after the desktop rested'));
    await desk.waitForTimeout(600);
    const first = await inked(desk, 1);
    assert.ok(first.w <= 192 && first.h <= 108 && first.w > 40 && first.h > 20, `a picture is ${first.w}x${first.h}px; it is at most 192x108`);
    assert.ok(first.red < 0.05 && first.blue < 0.05, 'a window that shows no red or blue is pictured red or blue');
    const atRest = await made(desk);
    assert.ok(atRest >= 2 && atRest <= 4, `${atRest} pictures were made at rest for four windows that are drawn`);
    // What the windows show changes. While the one in front stays there, nothing is pictured again, whatever is done in it.
    await paint(desk, 1, 'rgb(255, 0, 0)');
    await paint(desk, 2, 'rgb(0, 0, 255)');
    await desk.mouse.move(500, 300); await desk.mouse.move(640, 260, { steps: 5 });
    await desk.waitForTimeout(2600);
    assert.equal(await made(desk), atRest, 'a window that stayed in front was pictured again');
    assert.ok((await inked(desk, 1)).red < 0.05, 'a picture changed though its window was not left');
    // The first is left: it is pictured as it was left, and it alone.
    await desk.locator(box(2)).first().click();
    await desk.waitForFunction((before) => window.__picturesMade > before, atRest, { timeout: 8000 }).catch(() => assert.fail('a window that was left was not pictured'));
    await desk.waitForTimeout(1800);
    assert.equal(await made(desk), atRest + 1, 'leaving one window pictured more than that window');
    const one = await inked(desk, 1), two = await inked(desk, 2);
    assert.ok(one.red > 0.25 && one.blue < 0.02, `the window that was left, showing red, is pictured ${share(one.red)} red and ${share(one.blue)} blue: the picture is not of that window as it was left`);
    assert.ok(two.blue < 0.02 && two.red < 0.02, 'the window now in front was pictured again on coming there');
    // The second is left in its turn.
    await desk.locator(box(1)).first().click();
    await desk.waitForFunction((before) => window.__picturesMade > before, atRest + 1, { timeout: 8000 });
    await desk.waitForTimeout(600);
    const second = await inked(desk, 2);
    assert.ok(second.blue > 0.25 && second.red < 0.02, `the second window, showing blue, is pictured ${share(second.blue)} blue and ${share(second.red)} red: the picture is not of that window`);
    // A window with a frame in it is a card: before it was ever in front, while it is, and after it was left.
    const framed = desk.locator(box(5)).first();
    const card = async (when) => assert.deepEqual(await framed.evaluate((el) => [el.querySelectorAll('canvas').length, el.querySelectorAll('[data-testid="desk-picture-card"]').length]), [0, 1], `a window with a frame in it is not a card ${when}`);
    await card('before it was in front');
    await framed.click();
    await desk.locator('.desk-window[data-window="5"] iframe').waitFor();
    await desk.waitForTimeout(1800);
    await card('while it rests in front');
    await desk.locator(box(2)).first().click();
    await desk.waitForTimeout(700);
    await card('after it was left');
  } finally { await context.close(); }
}
aWindowsPictureIsOfThatWindow.bars = ['shelf'];

async function aDesktopSomeoneElseSeesShowsNoPictures({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  const context = await own(page, viewport);
  try {
    const desk = await context.newPage();
    for (const way of SEEN_BY) {
      await shown(desk, url('bar-day-quiet', `&seen=${way}`));
      await desk.waitForTimeout(1600);
      await desk.locator(box(2)).first().click();
      await desk.waitForTimeout(1600);
      const m = await desk.evaluate(() => ({ seen: document.querySelector('.sb').dataset.seen, pictures: document.querySelectorAll('.sb canvas').length, cards: document.querySelectorAll('.sb [data-testid="desk-picture-card"]').length, made: window.__picturesMade }));
      assert.deepEqual([m.seen, m.pictures, m.made], ['true', 0, 0], `seen by way of ${way}: a picture was shown or made`);
      assert.ok(m.cards >= 4, `seen by way of ${way}: ${m.cards} windows stand as cards`);
    }
    // And the same desktop with nobody looking does picture its windows: the cards above were the rule's doing.
    await shown(desk, url('bar-day-quiet'));
    await pictureIn(desk, 1).waitFor({ timeout: 8000 }).catch(() => assert.fail('with nobody else looking, the window in front has no picture'));
  } finally { await context.close(); }
}
aDesktopSomeoneElseSeesShowsNoPictures.bars = ['shelf'];

/** Every way out of the page, and every way of reading a canvas back, says what passed through it. */
const WATCHING = () => {
  const out = []; const read = []; const pictures = new Set();
  window.__pictureWatch = { out, read, pictures };
  const isImage = (v, depth = 0) => {
    if (v == null || depth > 6) return false;
    if (typeof v === 'string') return /data:image\/|<svg|foreignObject/.test(v);
    if (v instanceof Blob) return /^image\//.test(v.type) || v.size > 2048;
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return v.byteLength > 2048;
    if (typeof ImageData !== 'undefined' && v instanceof ImageData) return true;
    if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) return true;
    if (v instanceof HTMLCanvasElement) return true;
    if (typeof v === 'object') return (Array.isArray(v) ? v : Object.values(v)).some((inner) => isImage(inner, depth + 1));
    return false;
  };
  const watch = (owner, name, label) => { if (!owner || typeof owner[name] !== 'function') return; const real = owner[name]; owner[name] = function watched(...args) { if (args.some((a) => isImage(a))) out.push(label); return real.apply(this, args); }; };
  watch(Storage.prototype, 'setItem', 'storage');
  watch(IDBObjectStore.prototype, 'put', 'IndexedDB'); watch(IDBObjectStore.prototype, 'add', 'IndexedDB');
  watch(BroadcastChannel.prototype, 'postMessage', 'a message to another tab');
  watch(MessagePort.prototype, 'postMessage', 'a message port'); watch(Worker.prototype, 'postMessage', 'a worker');
  watch(window, 'postMessage', 'a message to a window');
  watch(WebSocket.prototype, 'send', 'a socket (the agent)');
  watch(XMLHttpRequest.prototype, 'send', 'a request'); watch(window, 'fetch', 'a request'); watch(Navigator.prototype, 'sendBeacon', 'a beacon');
  if (typeof Cache !== 'undefined') watch(Cache.prototype, 'put', 'a cache');
  for (const name of ['toDataURL', 'toBlob']) { const real = HTMLCanvasElement.prototype[name]; HTMLCanvasElement.prototype[name] = function readBack(...args) { read.push({ canvas: this, how: name }); return real.apply(this, args); }; }
  const getImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function readBack(...args) { read.push({ canvas: this.canvas, how: 'getImageData' }); return getImageData.apply(this, args); };
  const drawImage = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function copied(source, ...rest) { if (source instanceof HTMLCanvasElement) read.push({ canvas: source, how: 'copied to another canvas' }); return drawImage.call(this, source, ...rest); };
  // A picture is a canvas the bar shows: every one that ever stood in it is remembered.
  new MutationObserver((changes) => { for (const c of changes) for (const node of c.addedNodes) if (node instanceof HTMLCanvasElement && node.parentElement?.closest('.sb') != null) pictures.add(node); }).observe(document, { childList: true, subtree: true });
};

async function noPictureLeavesThePage({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  const context = await own(page, viewport, WATCHING);
  try {
    const desk = await context.newPage();
    await shown(desk, url('bar-day-quiet'));
    await pictureIn(desk, 1).waitFor({ timeout: 8000 });
    for (const id of [2, 1, 2]) { await desk.locator(box(id)).first().click(); await desk.waitForTimeout(1500); }
    // Kept things are written when the page is left: it is left, and what it wrote then is seen too.
    await desk.evaluate(() => { window.dispatchEvent(new Event('pagehide')); document.dispatchEvent(new Event('visibilitychange')); });
    await desk.waitForTimeout(300);
    const m = await desk.evaluate(() => { const w = window.__pictureWatch; return { out: w.out, read: w.read.filter((r) => w.pictures.has(r.canvas)).map((r) => r.how), pictures: w.pictures.size, made: window.__picturesMade }; });
    assert.ok(m.pictures >= 2 && m.made >= 2, `only ${m.pictures} pictures stood in the bar: nothing was there to leak`);
    assert.deepEqual(m.out, [], 'a picture, or something as large as one, left the page by');
    assert.deepEqual(m.read, [], 'a picture in the bar was read back');
  } finally { await context.close(); }
}
noPictureLeavesThePage.bars = ['shelf'];

/** Where the bar is chosen, it says what it cannot know: another program that shares or records the screen. */
async function aBarOfPicturesSaysWhatItCannotKnow({ page, url, viewport }) {
  await shown(page, url('bar-one-window'));
  const picker = await openStyles(page, viewport);
  const note = picker.getByTestId('desk-bar-note');
  await note.waitFor();
  assert.match(await note.innerText(), /never stored or sent/);
  assert.match(await note.innerText(), /Another program that shares or records your screen does not tell this page/);
  const fits = await note.evaluate((el) => { const r = el.getBoundingClientRect(), d = el.closest('[role="dialog"]').getBoundingClientRect(); return r.left >= d.left && r.right <= d.right + 0.5 && r.width > 100; });
  assert.ok(fits, 'the note does not fit the dialog');
  // A bar without pictures says nothing of the kind.
  await picker.getByRole('radiogroup', { name: 'Start bar', exact: true }).locator('[data-choice="baseline"]').click();
  await settled(page);
  assert.equal(await picker.getByTestId('desk-bar-note').count(), 0, 'a bar with no pictures carries the pictures\' note');
}
aBarOfPicturesSaysWhatItCannotKnow.bars = ['shelf'];

export const START_BAR_PICTURE_CHECKS = forEveryStyle({ aWindowsPictureIsOfThatWindow, aDesktopSomeoneElseSeesShowsNoPictures, noPictureLeavesThePage, aBarOfPicturesSaysWhatItCannotKnow });
