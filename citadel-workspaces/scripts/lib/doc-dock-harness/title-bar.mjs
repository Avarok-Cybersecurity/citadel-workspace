/**
 * The document's title bar, read as a person sees it: every line of its text, cut to what the
 * boxes that clip it let show, stays clear of every control in the bar, and every control shown
 * is the topmost thing at its own centre, so a press lands on it. A text check cannot see either:
 * text spilling over a button is still the right text, and a covered button is still in the DOM.
 */
const HALF_PX = 0.5;

export async function titleBarTextClear(page, label, check) {
  const spills = await page.evaluate((half) => {
    const bar = document.querySelector('[data-testid="document-host"] > header');
    const controls = [...bar.querySelectorAll('button, [role="tab"]')]
      .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
    /** A box's horizontal extent once every box between it and the bar that clips it has. */
    const shown = (from, r) => {
      let [left, right] = [r.left, r.right];
      for (let el = from; el !== null && el !== bar.parentElement; el = el.parentElement) {
        if (getComputedStyle(el).overflowX === 'visible') continue;
        const c = el.getBoundingClientRect();
        [left, right] = [Math.max(left, c.left), Math.min(right, c.right)];
      }
      return { left, right, top: r.top, bottom: r.bottom };
    };
    const found = [];
    const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.textContent.trim() === '' || node.parentElement.closest('.sr-only, button, [role="tab"]') !== null) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const s = shown(node.parentElement, r);
        if (s.right - s.left <= half) continue;
        for (const { el, r: c } of controls) {
          if (s.left < c.right - half && c.left < s.right - half && s.top < c.bottom - half && c.top < s.bottom - half) {
            found.push(`"${node.textContent.trim().slice(0, 24)}" over ${el.getAttribute('aria-label') ?? el.dataset.testid ?? el.textContent.trim().slice(0, 16)}`);
          }
        }
      }
    }
    const covered = [];
    for (const { el, r } of controls) {
      const s = shown(el.parentElement, r);
      if (s.right - s.left <= half) continue; // scrolled out of its row: reached by scrolling it back
      const top = document.elementFromPoint((s.left + s.right) / 2, (r.top + r.bottom) / 2);
      if (top === null || !el.contains(top)) covered.push(`${el.getAttribute('aria-label') ?? el.dataset.testid} under ${top?.dataset.testid ?? top?.tagName}`);
    }
    return { found, covered };
  }, HALF_PX);
  check(spills.found.length === 0, `${label}: no text of the title bar runs under one of its controls ${spills.found.slice(0, 3).join(' | ')}`);
  check(spills.covered.length === 0, `${label}: every control of the title bar is uncovered at its centre ${spills.covered.slice(0, 3).join(' | ')}`);
}
