/**
 * What check-doc-dock-geometry.mjs reads off the doc-dock harness page: boxes, the controls a
 * person can press, and whether the motion that ran was the one the tier allows. Read-only: it
 * presses nothing but what a person would.
 */
export const box = async (locator) => {
  const b = await locator.boundingBox();
  if (b === null) throw new Error('an element measured here is not laid out');
  return b;
};

export const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
export const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

/**
 * Every animation on the page has landed: a box measured mid-move is not where it lands. One that
 * never ends (the channel header's typing pulse) moves nothing this measures.
 */
export const settled = (page) => page.waitForFunction(() => document.getAnimations()
  .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
  .every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });

/** Opens the channel's shared document from its message, as a person does, and waits for its page and ribbon. */
export async function openDocument(page) {
  await page.getByText('Engine notes, second draft').first().click();
  await page.getByTestId('page-view').waitFor({ state: 'visible', timeout: 60_000 });
  await page.getByTestId('docs-ribbon').waitFor({ state: 'visible', timeout: 60_000 });
  // The toolbar settles its one row before paint, but the fonts it measures with may land after.
  await page.evaluate(() => document.fonts.ready);
  await settled(page);
}

/**
 * The controls a person presses in the chat's chrome (the tab row, the document's title bar, the
 * ribbon's row, the dock's fold controls), each with the box it is drawn in. A colour input is
 * measured by its label, which is what is pressed. The transcript and composer are the chat's own
 * gates' (check:chat-polish).
 */
export function chromeControls(page) {
  return page.evaluate(() => {
    const scopes = ['[data-testid="office-header-slot"]', '[data-testid="office-header-actions"]', '[data-testid="document-host"] > header', '[data-testid="docs-ribbon"]', '[data-testid="doc-dock"] > section > div:first-child', '[data-testid="doc-dock-rail"]', '[data-testid="chat-tab-messages"]'];
    const seen = new Set();
    const found = [];
    for (const scope of scopes) {
      for (const root of document.querySelectorAll(scope)) {
        const candidates = root.matches('button') ? [root] : [...root.querySelectorAll('button, select, input, [role="tab"], [data-roving-item]')];
        for (const el of candidates) {
          const target = el.type === 'color' ? el.parentElement : el;
          if (seen.has(target)) continue;
          seen.add(target);
          const r = target.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || target.closest('.sr-only')) continue;
          found.push({ id: el.dataset.testid ?? el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 24), x: r.x, y: r.y, width: r.width, height: r.height });
        }
      }
    }
    // The chat's tab row, wherever it stands (its own row, or the title bar).
    for (const el of document.querySelectorAll('[data-testid^="chat-tab-"], [aria-label^="Close "]')) {
      if (seen.has(el)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (r.width > 0) found.push({ id: el.dataset.testid ?? el.getAttribute('aria-label'), x: r.x, y: r.y, width: r.width, height: r.height });
    }
    return found;
  });
}

/** Starts recording every CSS animation that starts on a dock part: its keyframes and its duration. */
export const recordMotion = (page) => page.evaluate(() => {
  window.dockMotions = [];
  document.addEventListener('animationstart', (e) => {
    const part = e.target.closest?.('[data-testid^="doc-dock-"]');
    if (part === e.target) window.dockMotions.push({ part: part.dataset.testid, name: e.animationName, duration: getComputedStyle(part).animationDuration });
  });
});

/** What started since recordMotion, then clears the record. */
export const recordedMotion = (page) => page.evaluate(() => window.dockMotions.splice(0));
