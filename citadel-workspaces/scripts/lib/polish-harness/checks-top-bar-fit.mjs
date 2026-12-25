/**
 * The top bar's three groups never overlap, at the tablet widths between the matrix's 390 and 1280.
 * The search sat in a fixed 420px column and the right-hand group overflowed its own column leftward
 * into it: at 768-860px the agent's download chip was drawn over the search box's end (staging, live
 * audit 2026-12-25). Bounding boxes of the header's controls, pairwise, with the chip showing.
 */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

const WIDTHS = [1024, 900, 860, 820, 768];

/** A resize re-renders what reads the width (the phone switch, measured rooms): measure until two frames agree. */
async function stable(page, measure) {
  let last = await measure();
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
    const next = await measure();
    if (JSON.stringify(next) === JSON.stringify(last)) return next;
    last = next;
  }
  return last;
}

async function theTopBarsGroupsDoNotOverlap({ page, url, viewport }) {
  if (viewport.width < 768) return;
  await page.goto(url('top-bar-with-chip'));
  await page.getByTestId('agent-download-chip').waitFor({ state: 'visible', timeout: 15_000 });
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: viewport.height });
    await settled(page);
    const hits = await stable(page, () => page.evaluate(() => {
      const hdr = document.querySelector('header[data-surface="topbar"]');
      const boxes = [...hdr.querySelectorAll('button, a, input')]
        .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; })
        .map((e) => ({ e, n: (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30), b: e.getBoundingClientRect() }));
      const out = [];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]; const c = boxes[j];
        if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
        const ox = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left);
        const oy = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
        if (ox > 0.5 && oy > 0.5) out.push(`"${a.n}" [${Math.round(a.b.left)}, ${Math.round(a.b.right)}] and "${c.n}" [${Math.round(c.b.left)}, ${Math.round(c.b.right)}]`);
      }
      return out;
    }));
    assert.deepEqual(hits, [], `at ${width}px the top bar draws controls over each other`);
  }
}
theTopBarsGroupsDoNotOverlap.colourBlind = true;

export const TOP_BAR_FIT_CHECKS = { theTopBarsGroupsDoNotOverlap };
