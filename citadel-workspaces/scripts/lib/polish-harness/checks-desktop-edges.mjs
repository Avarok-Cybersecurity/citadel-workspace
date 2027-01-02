import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * The eight edges of a window take the pointer along their whole length, on the frame's line and
 * just outside it, and each resizes the window by as much as the pointer went: on a desktop as it
 * is, on one drawn smaller or larger than its own pixels, and in full screen.
 */
const phoneOf = (viewport) => viewport.width < 768;
const twoFrames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const INWARD = { n: [0, 1], s: [0, -1], w: [1, 0], e: [-1, 0], nw: [1, 1], ne: [-1, 1], sw: [1, -1], se: [-1, -1] };

/** What takes the pointer every few px round window 1, `out` px outside its box; the corner names near a corner. */
const round = (page, out) => page.evaluate((o) => {
  const win = document.querySelector('[data-testid="desk-window-1"]');
  const r = win.getBoundingClientRect();
  const at = (x, y) => { const hit = document.elementFromPoint(x, y); return hit !== null && win.contains(hit) ? hit.closest('[data-edge]')?.dataset.edge ?? 'inside' : 'elsewhere'; };
  const along = (from, to) => Array.from({ length: Math.floor((to - from) / 6) + 1 }, (_, i) => from + i * 6).concat(to);
  const [l, t, rt, b] = [r.left - o, r.top - o, r.right + o - 0.01, r.bottom + o - 0.01];
  const wrong = [];
  const look = (side, x, y, gone, left) => {
    const got = at(x, y);
    // Within a corner's reach either name is right; elsewhere only the side's own.
    const allowed = gone < 24 || left < 24 ? got.includes(side) && got.length <= 2 : got === side;
    if (!allowed) wrong.push(`${side} at ${Math.round(x)},${Math.round(y)}: ${got}`);
  };
  for (const x of along(l, rt)) { look('n', x, t, x - l, rt - x); look('s', x, b, x - l, rt - x); }
  for (const y of along(t, b)) { look('w', l, y, y - t, b - y); look('e', rt, y, y - t, b - y); }
  for (const [name, x, y] of [['nw', l, t], ['ne', rt, t], ['sw', l, b], ['se', rt, b]]) if (at(x, y) !== name) wrong.push(`${name} corner: ${at(x, y)}`);
  return wrong;
}, out);

async function everyEdgeWorks(page, what, scale = 1) {
  const win = page.getByTestId('desk-window-1');
  for (const out of [-0.5, 2 * scale]) assert.deepEqual(await round(page, out), [], `${what}: ${out}px outside its box, these do not resize the window`);
  for (const [edge, [ix, iy]] of Object.entries(INWARD)) {
    const start = await win.boundingBox();
    const from = { x: edge.includes('w') ? start.x : edge.includes('e') ? start.x + start.width - 0.5 : start.x + start.width / 3, y: edge.includes('n') ? start.y : edge.includes('s') ? start.y + start.height - 0.5 : start.y + start.height / 3 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + ix * 24, from.y + iy * 16, { steps: 3 });
    await twoFrames(page);
    const now = await win.boundingBox();
    const fits = (a, b) => Math.abs(a - b) <= 1.5;
    assert.ok(fits(now.width, start.width - Math.abs(ix) * 24) && fits(now.height, start.height - Math.abs(iy) * 16), `${what}: ${edge} held 24,16 px in, the window went from ${start.width}x${start.height} to ${now.width}x${now.height}`);
    assert.ok(edge.includes('w') ? fits(now.x + now.width, start.x + start.width) : fits(now.x, start.x), `${what}: ${edge} moved the window sideways`);
    // And out again to where it was, so no edge is tried on a window the others made small.
    await page.mouse.move(from.x, from.y, { steps: 3 });
    await page.mouse.up();
    await twoFrames(page);
    const back = await win.boundingBox();
    assert.ok(fits(back.width, start.width) && fits(back.height, start.height), `${what}: ${edge} let go where it was pressed left the window ${back.width}x${back.height}, not ${start.width}x${start.height}`);
  }
}

async function everyEdgeAndCornerResizes({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  for (const scale of [1, 0.75, 1.2]) {
    await page.goto(url('desk-one-window'));
    await page.getByTestId('desk-window-1').waitFor();
    if (scale !== 1) await page.getByTestId('desk').evaluate((el, by) => { el.style.transformOrigin = '0 0'; el.style.transform = `scale(${by})`; }, scale);
    // Drawn larger, the window is brought back into view first.
    if (scale > 1) { const s = await page.locator('.desk-titlebar').boundingBox(); await page.mouse.move(s.x + 200, s.y + 20); await page.mouse.down(); await page.mouse.move(s.x, s.y + 10, { steps: 3 }); await twoFrames(page); await page.mouse.up(); }
    await settled(page);
    await everyEdgeWorks(page, `at ${scale}`, scale);
  }
}
everyEdgeAndCornerResizes.colourBlind = true;

async function everyEdgeAndCornerResizesInFullScreen({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await page.goto(url('desk-tab'));
  await page.bringToFront();
  await page.getByRole('button', { name: 'Open apps' }).click();
  await page.getByTestId('desk-window-1').waitFor();
  await page.getByTestId('desk-notch-place').hover();
  await page.getByTestId('desk-notch-screen').click();
  await page.locator('[data-testid="desk-notch-screen"][aria-pressed="true"]').waitFor();
  await settled(page);
  await everyEdgeWorks(page, 'in full screen');
}
everyEdgeAndCornerResizesInFullScreen.colourBlind = true;

export const DESKTOP_EDGE_CHECKS = { everyEdgeAndCornerResizes, everyEdgeAndCornerResizesInFullScreen };
