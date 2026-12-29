/** What a state looks like: its fit, its contrast and names, its touch targets, and whose it says it is. */
import { AxeBuilder } from '@axe-core/playwright';

const FRAME = '[data-testid="app-conversation-frame"]';
const TOUCH_PX = 44;

export async function fitsAndReads(page, label, check) {
  const past = await page.evaluate((frame) => {
    const width = document.documentElement.clientWidth;
    const out = document.documentElement.scrollWidth > width ? [`the page is ${document.documentElement.scrollWidth}px of ${width}`] : [];
    for (const el of document.querySelectorAll(`${frame} *`)) {
      const box = el.getBoundingClientRect();
      const scroller = el.closest('[class*="overflow-x-auto"], .sr-only');
      if (box.width > 0 && scroller === null && (box.right > width + 0.5 || box.left < -0.5)) out.push(`${el.tagName} ${el.textContent?.slice(0, 30)} to ${box.right}`);
    }
    return out;
  }, FRAME);
  check(past.length === 0, `${label}: nothing runs past the edge${past.length ? `: ${past.slice(0, 3).join(' | ')}` : ''}`);
  const axe = await new AxeBuilder({ page }).include(FRAME).analyze();
  const serious = axe.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical');
  check(serious.length === 0, `${label}: axe finds nothing serious${serious.length ? `: ${serious.map((x) => `${x.id} ${x.nodes[0].target} ${x.nodes[0].failureSummary?.split('\n')[1]}`).join(' | ')}` : ''}`);
}

export async function reachableByTouch(page, label, check) {
  const small = await page.locator(`${FRAME} :is(button, input, textarea, [role="tab"])`).evaluateAll((els, min) => els.flatMap((el) => {
    // The message box's frame is what a finger presses: the box inside it takes the focus.
    const box = (el.closest('[data-composer-frame]') ?? el).getBoundingClientRect();
    return box.width > 0 && (box.height < min - 0.5 || box.width < min - 0.5) ? [`${el.getAttribute('aria-label') ?? el.textContent}: ${box.width.toFixed(0)}x${box.height.toFixed(0)}`] : [];
  }), TOUCH_PX);
  check(small.length === 0, `${label}: every control is at least ${TOUCH_PX}px${small.length ? `: ${small.join(' | ')}` : ''}`);
}

export async function saysWhoseItIs(page, label, check) {
  const name = page.locator('[data-testid="app-conversation-name"]');
  check(await name.isVisible() && await name.textContent() === 'synchronized.work · not workspace chat', `${label}: the page's line names the app and says it is not the workspace's chat`);
}

export async function staysText(page, label, check) {
  const note = page.locator('[data-testid="app-note"]');
  const said = await note.textContent();
  const markup = await note.locator('a, img:not([class*="lucide"])').count();
  check(markup === 0 && said.includes('<img src=x') && said.includes('[U+202E]') && said.includes('[the bank](https://evil.example)'), `${label}: a hostile note is only text, its hidden characters written out (${markup} link or picture)`);
}

/** Who wrote a note is all there at any width; the time and whom it is for go below it instead. */
export async function namesWhole(page, label, check) {
  const cut = await page.locator('[data-testid="app-note"] [data-testid="message-who"]').evaluateAll((lines) => lines.flatMap((el) => [el, ...el.querySelectorAll('*')]
    .filter((x) => !x.classList.contains('sr-only') && x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflow !== 'visible').map((x) => x.textContent)));
  check(cut.length === 0, `${label}: no note's sender, time or recipient is cut${cut.length ? `: ${cut.join(' | ')}` : ''}`);
}

/** Every time outside a note is written as the notes' own are, by this browser. */
export async function timesAsTheBrowsers(page, label, check) {
  const clock = await page.evaluate(() => new Date(new Date().setHours(0, 5, 0, 0)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  const notice = await page.locator('[data-testid="app-conversation-notice"]').textContent();
  check(notice === `Not connected. Last updated ${clock}`, `${label}: the notice ends in the browser's time (${notice})`);
}
