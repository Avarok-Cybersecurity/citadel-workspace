/**
 * Another person's edits never move your caret off your text and never move your view, measured
 * in real browsers: two pages of one context edit one live document (the docs harness's
 * `?collab=` relay, the shipped editor, page view and engine). A types steadily on the last line
 * of a long document while B, between A's keystrokes, types and breaks lines above A's viewport
 * (Shift+Enter, Enter) and then at A's own line. A's caret must keep its place on screen (the
 * viewport neither scrolls with B nor lets B's lines push A's text down), move right one
 * character per A keystroke, and A's text must come out whole and in order. Then A scrolls away
 * and types: local typing still brings the caret into view.
 *
 * Then both type at one spot before either sees the other (each page holds its updates back):
 * the person continuing their own text keeps it whole, and the other's run follows it whole,
 * whichever client id is lower (cdoc-crdt format 3; format 2 put the lower id first and split
 * the other person's word). Twice, each page the continuing author once, so one round always
 * has the continuing author on the higher id.
 *
 * Every engine POLISH_ENGINES names (Chromium and WebKit unless CI's Chromium-only install says
 * otherwise). STABLE_CARET_SHOTS=<dir> saves A's screen before and after, and a recording of it
 * (<engine>-a.webm).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serveDocsHarness } from './lib/docs-harness/serve.mjs';
import { ENGINES } from './lib/polish-harness/run-checks.mjs';

const VIEWPORT = { width: 1280, height: 800 };
/** A's own text: short enough never to wrap its line, so its caret's height stays one line. */
const MINE = 'steady hands keep typing';
/** Sub-pixel rounding of a page placed on device pixels; anything a person can see is more. */
const STILL_PX = 1;
const SHOTS = process.env.STABLE_CARET_SHOTS ?? null;

let failures = 0;
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
  if (!ok) failures += 1;
}

async function open(context, origin, room) {
  const page = await context.newPage();
  await page.goto(`${origin}/?collab=${room}`);
  await page.locator('canvas[data-layer="page"]').first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => window.docsHarnessCollab !== undefined);
  return page;
}

const caretBox = (page) => page.getByTestId('editor-input').evaluate((el) => {
  const r = el.parentElement.getBoundingClientRect();
  return { x: r.left, y: r.top };
});
const count = (page, what) => page.evaluate((w) => window.docsHarnessCollab[w](), what);

/** Keys on `page` that make `updates` edits: resolves once the editor has made them (input is processed after the key returns). */
async function edits(page, updates, keys) {
  const before = await count(page, 'sent');
  await keys();
  await page.waitForFunction((n) => window.docsHarnessCollab.sent() >= n, before + updates, { timeout: 10_000 });
}

/** Waits until `to` has applied every update `from` sent. */
async function delivered(from, to) {
  const sent = await count(from, 'sent');
  await to.waitForFunction((n) => window.docsHarnessCollab.applied() >= n, sent, { timeout: 10_000 });
}

/**
 * B's moves between A's keystrokes: from the top, typing and both kinds of break above A's
 * viewport; then B goes to A's caret (the end, just after A's text) and, only after A has typed
 * on, types there, breaks the line and types below. So B's caret sits at the end of A's run while
 * A keeps typing: the case the owner reported ("I would jump down 'with them'"), which cdoc-edit
 * keeps apart by moving B's caret along A's run (tests/caret_beside_a_peers_run.rs).
 */
const ABOVE = [['home', 'b'], ['press', 'Shift+Enter'], ['type', 'up'], ['press', 'Enter'], ['press', 'Shift+Enter'], ['type', 'x']];
const AT_LINE = [['end', null], ['type', 'z'], ['press', 'Shift+Enter'], ['type', 'below'], ['press', 'Enter']];

async function scenario(engineName, engine, origin) {
  const browser = await engine.launch();
  const video = SHOTS === null ? undefined : { dir: join(SHOTS, 'video'), size: VIEWPORT };
  let a = null;
  const context = await browser.newContext({ viewport: VIEWPORT, recordVideo: video });
  try {
    const room = `${engineName}-${Date.now()}`;
    a = await open(context, origin, room);
    const b = await open(context, origin, room);
    await a.evaluate(() => window.docsHarnessCollab.insert('earlier paragraph\n'.repeat(160)));
    await delivered(a, b);
    await a.getByTestId('editor-input').focus();
    await edits(a, 1, () => a.keyboard.type('x'));
    await delivered(a, b);
    // A's line mid-screen, as a person reading back over it has it: with no anchor, every line B
    // adds above pushes it down the screen (until it reaches the bottom, where a reveal would pin it).
    await a.getByTestId('page-view').evaluate((el, by) => { el.scrollTop += by; }, VIEWPORT.height / 3);
    await a.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await a.evaluate(() => window.docsHarnessCollab.settled());
    if (SHOTS !== null) await a.screenshot({ path: join(SHOTS, `${engineName}-a-before.png`) });
    await b.getByTestId('editor-input').focus();
    await b.keyboard.press('Control+Home');
    const start = await caretBox(a);
    const scrollStart = await a.getByTestId('page-view').evaluate((el) => el.scrollTop);
    let lastX = start.x;
    let moved = 0;
    let backwards = 0;
    const steps = [...ABOVE, ...ABOVE, ...AT_LINE];
    for (let i = 0; i < MINE.length; i++) {
      await edits(a, 1, () => a.keyboard.type(MINE[i]));
      await delivered(a, b);
      const [kind, what] = steps[i % steps.length];
      if (kind === 'home' || kind === 'end') await b.keyboard.press(kind === 'home' ? 'Control+Home' : 'Control+End');
      if (what !== null) await edits(b, kind === 'press' ? 1 : what.length, () => (kind === 'press' ? b.keyboard.press(what) : b.keyboard.type(what)));
      await delivered(b, a);
      const at = await caretBox(a);
      moved = Math.max(moved, Math.abs(at.y - start.y));
      if (at.x <= lastX) backwards += 1;
      lastX = at.x;
    }
    const scrollEnd = await a.getByTestId('page-view').evaluate((el) => el.scrollTop);
    check(moved <= STILL_PX, `${engineName}: A's caret kept its place on screen while B typed and broke lines above and at it (moved ${moved.toFixed(2)}px at most)`);
    check(backwards === 0, `${engineName}: every A keystroke moved A's caret right, never elsewhere (${backwards} did not)`);
    check(scrollEnd > scrollStart, `${engineName}: A's view followed its content down as B's lines above grew the document (${scrollStart} -> ${scrollEnd})`);
    if (SHOTS !== null) await a.screenshot({ path: join(SHOTS, `${engineName}-a-after.png`) });
    await a.getByTestId('page-view').evaluate((el) => { el.scrollTop = 0; });
    await edits(a, 1, () => a.keyboard.type('!'));
    await delivered(a, b);
    const shown = await a.waitForFunction((h) => {
      const top = document.querySelector('[data-testid="editor-input"]').parentElement.getBoundingClientRect().top;
      return top >= 0 && top <= h;
    }, VIEWPORT.height, { timeout: 5_000 }).then(() => true, () => false);
    check(shown, `${engineName}: A's own typing still scrolls A's caret into view (caret at ${(await caretBox(a)).y.toFixed(0)}px)`);
    const text = await a.evaluate(() => window.docsHarnessCollab.allText());
    check(text.includes(`x${MINE}!`), `${engineName}: A's text is whole and in order`);
    check(text === await b.evaluate(() => window.docsHarnessCollab.allText()), `${engineName}: both pages hold the same document`);
  } finally {
    await context.close();
    if (SHOTS !== null && a !== null) await a.video().saveAs(join(SHOTS, `${engineName}-a.webm`));
    await browser.close();
  }
}

/** One round at one spot: `author` types `word` at the end and both see it; `other` goes there; then both type unseen. */
async function oneSpot(engineName, author, other, [word, mine, theirs]) {
  await author.keyboard.press('Control+End');
  await edits(author, word.length, () => author.keyboard.type(word));
  await delivered(author, other);
  await other.keyboard.press('Control+End');
  for (const page of [author, other]) await page.evaluate(() => window.docsHarnessCollab.hold());
  await edits(author, mine.length, () => author.keyboard.type(mine));
  await edits(other, theirs.length, () => other.keyboard.type(theirs));
  for (const page of [author, other]) await page.evaluate(() => window.docsHarnessCollab.release());
  await delivered(author, other);
  await delivered(other, author);
  // The author's caret is still at the end of its own run: its next keystroke continues it.
  await edits(author, 1, () => author.keyboard.type('.'));
  await delivered(author, other);
  const text = await author.evaluate(() => window.docsHarnessCollab.allText());
  check(text.includes(`${word}${mine}.`) && text.includes(theirs), `${engineName}: typed at one spot at once, ${JSON.stringify(word + mine)} stayed whole and ${JSON.stringify(theirs)} followed it whole (${JSON.stringify(text.slice(-48))})`);
  check(text === await other.evaluate(() => window.docsHarnessCollab.allText()), `${engineName}: both pages hold the same document after typing at one spot`);
}

async function sameSpot(engineName, engine, origin) {
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: VIEWPORT });
  try {
    const room = `${engineName}-spot-${Date.now()}`;
    const a = await open(context, origin, room);
    const b = await open(context, origin, room);
    await a.getByTestId('editor-input').focus();
    await b.getByTestId('editor-input').focus();
    await oneSpot(engineName, a, b, ['onward', 'Alpha', 'Bravo']);
    await edits(a, 1, () => a.keyboard.press('Enter'));
    await delivered(a, b);
    await oneSpot(engineName, b, a, ['onward', 'Charlie', 'Delta']);
    if (SHOTS !== null) await a.screenshot({ path: join(SHOTS, `${engineName}-same-spot.png`) });
  } finally {
    await context.close();
    await browser.close();
  }
}

if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });
const harness = await serveDocsHarness();
try {
  for (const [name, engine] of Object.entries(ENGINES)) {
    console.log(`\nStable caret, ${name}`);
    await scenario(name, engine, harness.origin);
    await sameSpot(name, engine, harness.origin);
  }
} finally {
  await harness.close();
}
console.log(failures === 0 ? "\nA peer's edits leave the caret and the view where they were." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
