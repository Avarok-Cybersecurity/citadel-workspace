/**
 * A conversation an app shows (`ui.conversation`), as the page draws it, in a real browser at
 * 1440, 768 (touch and mouse) and 390 px, light and dark (lib/app-conversation-harness: the shipped component and
 * store, a scripted app):
 *
 *  1. nothing runs past the edge or over something else, and axe finds nothing serious;
 *  2. by touch, every control is at least 44 px tall and wide enough to press;
 *  3. a note, a day and the message box are the chat's own, pixel for pixel;
 *  4. the page's frame names the app in every state, and a hostile note is only text;
 *  5. a note goes to who was chosen, by keyboard alone, and one refused stays in the box;
 *  6. with a phone's keyboard up, the message box and Send are above it;
 *  7. dressed in a look (ABI minor 3), every face fits, reads, is reachable by touch and keyboard, cuts no
 *     word, blurs at most two layers, stands still under reduced motion and goes solid when asked.
 *
 * APP_CONVERSATION_SHOTS=<folder> keeps a picture of every state. Offline: a request that leaves
 * the harness's own server fails the check.
 */
import * as engines from 'playwright';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import { ledger } from './lib/app-page-harness/probe.mjs';
import { fitsAndReads, reachableByTouch, namesWhole, saysWhoseItIs, staysText, timesAsTheBrowsers } from './lib/app-conversation-harness/checks-drawn.mjs';
import { answersBesideTheNotice, blursLittle, coversNoNote, cutsNothing, keepsOffTheEdge, opensWhole, stepsLeaveNoHole, goesSolidWhenAsked, ringsEveryStop, standsStill } from './lib/app-conversation-harness/checks-look.mjs';
import { isTheChats } from './lib/app-conversation-harness/checks-twin.mjs';
import { aboveTheKeyboard, writesByKeyboard } from './lib/app-conversation-harness/checks-writing.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'app-conversation-harness');
const VIEWPORTS = [
  { name: '1440', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, hasTouch: false },
  { name: '768', viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, hasTouch: true },
  // A mouse: rows as low as their words, where a line's odd height would put the notes between pixels.
  { name: '768 mouse', viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, hasTouch: false },
  { name: '390', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
];
const STATES = ['talk', 'read', 'empty', 'offline', 'hostile', 'signin', 'code', 'signedout'];
// Dressed (ABI minor 3, look-states.ts): every face of the "landscape" skin.
const LOOKS = ['look-talk', 'look-claims', 'look-bots-claims', 'look-offline', 'look-empty', 'look-loading', 'look-bots', 'look-bots-loading', 'look-bots-offline', 'look-cut-off', 'look-project-connecting', 'look-project-cut-off', 'look-project-link', 'look-forgotten', 'look-start', 'look-setup', 'look-setup-done', 'look-setup-late', 'look-first', 'look-code'];
// APP_CONVERSATION_ENGINE=webkit draws it in Safari's engine; the plain states' twin and keyboard checks are Chromium's.
const ENGINE = process.env.APP_CONVERSATION_ENGINE ?? 'chromium';
const chromium = engines[ENGINE];
if (chromium === undefined) throw new Error(`no browser engine ${ENGINE}`);
const SHOTS = process.env.APP_CONVERSATION_SHOTS;

const { state, check } = ledger();
const harness = await serveHarness(ROOT);
const browser = await chromium.launch();

async function opened(v, theme) {
  const context = await browser.newContext({ viewport: v.viewport, deviceScaleFactor: v.deviceScaleFactor, hasTouch: v.hasTouch, isMobile: v.isMobile === true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const wrong = [];
  page.on('request', (r) => { if (!r.url().startsWith(`${harness.origin}/`)) wrong.push(r.url()); });
  page.on('pageerror', (e) => wrong.push(String(e)));
  const open = async (query) => {
    await page.goto(`${harness.origin}/?theme=${theme}&${query}`);
    await page.locator('[data-testid="app-conversation-frame"], [data-testid="chat-composer"]').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  return { context, page, wrong, open };
}

try {
  for (const v of VIEWPORTS) {
    for (const theme of ['light', 'dark']) {
      const { context, page, wrong, open } = await opened(v, theme);
      for (const name of STATES) {
        const label = `${v.name} ${theme} ${name}`;
        await open(`state=${name}`);
        if (SHOTS !== undefined) await page.screenshot({ path: resolve(SHOTS, `${name}-${v.name}-${theme}.png`) });
        await fitsAndReads(page, label, check);
        if (v.hasTouch) await reachableByTouch(page, label, check);
        await saysWhoseItIs(page, label, check);
        if (name === 'talk') await namesWhole(page, label, check);
        if (name === 'offline') await timesAsTheBrowsers(page, label, check);
        if (name === 'hostile') await staysText(page, label, check);
      }
      for (const name of LOOKS) {
        const label = `${v.name} ${theme} ${name}`;
        await open(`state=${name}`);
        if (SHOTS !== undefined) await page.screenshot({ path: resolve(SHOTS, `${name}-${v.name}-${theme}-${ENGINE}.png`) });
        await fitsAndReads(page, label, check);
        if (v.hasTouch) await reachableByTouch(page, label, check);
        await saysWhoseItIs(page, label, check);
        await cutsNothing(page, label, check);
        await keepsOffTheEdge(page, label, check);
        if (name.endsWith('-offline')) await answersBesideTheNotice(page, label, check);
        await blursLittle(page, label, check);
        await coversNoNote(page, label, check);
        await opensWhole(page, label, check);
        await stepsLeaveNoHole(page, label, check);
        await standsStill(page, label, check);
        // Safari reaches buttons with Option and Tab, unless its "Press Tab to highlight each item" is on.
        if (!v.hasTouch) await ringsEveryStop(page, label, check, ENGINE === 'webkit' ? 'Alt+Tab' : 'Tab');
      }
      if (ENGINE === 'chromium') await goesSolidWhenAsked(page, open, 'look-talk', `${v.name} ${theme}`, check);
      if (ENGINE !== 'chromium') { check(wrong.length === 0, `${v.name} ${theme}: no request left the harness and nothing threw${wrong.length ? `: ${wrong.slice(0, 3).join(' | ')}` : ''}`); await context.close(); continue; }
      await isTheChats(page, open, `${v.name} ${theme}`, check);
      await writesByKeyboard(page, open, `${v.name} ${theme}`, check);
      if (v.isMobile === true) await aboveTheKeyboard(page, open, v.viewport, `${v.name} ${theme}`, check, SHOTS === undefined ? null : resolve(SHOTS, `keyboard-${v.name}-${theme}.png`));
      check(wrong.length === 0, `${v.name} ${theme}: no request left the harness and nothing threw${wrong.length ? `: ${wrong.slice(0, 3).join(' | ')}` : ''}`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  await harness.close();
}
if (state.failures > 0) {
  console.error(`\n${state.failures} of ${state.failures + state.passes} app conversation check(s) failed:\n${state.failed.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(`\nAll ${state.passes} app conversation checks passed.`);
