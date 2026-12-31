import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * A window held by an edge or a corner, in a real browser, before it is let go: its box and the
 * layout of what it shows are at the pointer, the opposite edge does not move in any frame, and
 * the window manager is told once, at the end. Escape and a pointer the browser takes away give
 * the start size back, and an app's own frame, in this window or one under it, takes nothing.
 */
const phoneOf = (viewport) => viewport.width < 768;
const twoFrames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const near = (a, b) => Math.abs(a - b) <= 1;
const told = (page) => page.getByTestId('desk-state').textContent();

/** The window's box, its body's, and that of the content that fills the body. */
const measure = (page, id, inside) => page.evaluate(([window_, content]) => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
  const win = document.querySelector(`[data-testid="desk-window-${window_}"]`);
  return { win: box(win), body: box(win.querySelector('[data-testid="desk-window-body"]')), content: box(win.querySelector(`[data-testid="${content}"]`)), held: win.dataset.held ?? null };
}, [id, inside]);

async function press(page, id, edge) {
  const grip = await page.getByTestId(`desk-window-${id}`).locator(`[data-edge="${edge}"]`).boundingBox();
  // By the window's outer corner of the grip, where no other edge's lies over it.
  const at = { x: grip.x + (edge.length === 2 && edge.includes('e') ? grip.width - 2 : edge.length === 2 ? 2 : grip.width / 2), y: grip.y + (edge.length === 2 && edge.includes('s') ? grip.height - 2 : edge.length === 2 ? 2 : grip.height / 2) };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

async function aWindowIsLaidOutUnderThePointer({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  for (const edge of ['e', 's', 'se', 'w', 'n', 'nw', 'ne', 'sw']) {
    await page.goto(url('desk-one-window'));
    await page.getByTestId('desk-window-1').waitFor();
    await settled(page);
    const before = await told(page);
    const start = await measure(page, 1, 'desk-board');
    const from = await press(page, 1, edge);
    // Every frame's opposite edges, for as long as it is held.
    await page.evaluate(() => {
      window.__still = [];
      window.__watching = true;
      const win = document.querySelector('[data-testid="desk-window-1"]');
      const look = () => { const r = win.getBoundingClientRect(); window.__still.push([r.left, r.top, r.right, r.bottom]); if (window.__watching) requestAnimationFrame(look); };
      requestAnimationFrame(look);
    });
    const inward = [edge.includes('w') ? 1 : edge.includes('e') ? -1 : 0, edge.includes('n') ? 1 : edge.includes('s') ? -1 : 0];
    for (const far of [31, 87, 142, 60]) {
      const [dx, dy] = [inward[0] * far, inward[1] * Math.round(far / 2)];
      await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
      await twoFrames(page);
      const now = await measure(page, 1, 'desk-board');
      const [w, h] = [start.win.w - Math.abs(dx), start.win.h - Math.abs(dy)];
      assert.ok(near(now.win.w, w) && near(now.win.h, h), `${edge}: held ${far}px in, the window is ${now.win.w}x${now.win.h}, not ${w}x${h}`);
      for (const part of ['body', 'content']) assert.ok(near(now[part].w, start[part].w - Math.abs(dx)) && near(now[part].h, start[part].h - Math.abs(dy)), `${edge}: held ${far}px in, its ${part} is ${now[part].w}x${now[part].h} in a ${now.win.w}x${now.win.h} window`);
      assert.equal(now.held, 'size');
      assert.equal(await told(page), before, `${edge}: the window manager was told while the edge was held`);
    }
    const still = await page.evaluate(() => { window.__watching = false; return window.__still; });
    assert.ok(still.length >= 4, `${edge}: only ${still.length} frames were seen`);
    const sides = [['left', 0, !edge.includes('w')], ['top', 1, !edge.includes('n')], ['right', 2, !edge.includes('e')], ['bottom', 3, !edge.includes('s')]];
    for (const [side, i, fixed] of sides) if (fixed) assert.equal(new Set(still.map((r) => r[i])).size, 1, `${edge}: the ${side} edge moved while another was held`);
    const last = await measure(page, 1, 'desk-board');
    await page.mouse.up();
    await twoFrames(page);
    const after = await measure(page, 1, 'desk-board');
    assert.deepEqual(after, { ...last, held: null }, `${edge}: letting go changed the window`);
    const kept = JSON.parse(await told(page)).windows.find((w) => w.id === 1).rect;
    assert.deepEqual([kept.w, kept.h], [after.win.w, after.win.h], `${edge}: the window manager keeps another size than is drawn`);
  }
}
aWindowIsLaidOutUnderThePointer.colourBlind = true;

async function aHeldEdgeIsGivenBack({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await page.goto(url('desk-one-window'));
  await page.getByTestId('desk-window-1').waitFor();
  await settled(page);
  const before = await told(page);
  const start = await measure(page, 1, 'desk-board');
  for (const how of ['Escape', 'pointercancel']) {
    const from = await press(page, 1, 'nw');
    await page.mouse.move(from.x + 90, from.y + 50, { steps: 5 });
    await twoFrames(page);
    const now = await measure(page, 1, 'desk-board');
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 160), [from.x, from.y]);
    assert.ok(near(now.win.w, start.win.w - 90), `${how}: the window did not follow the corner first: ${JSON.stringify({ was: start.win, now: now.win, held: now.held, from, under })}`);
    if (how === 'Escape') await page.keyboard.press('Escape');
    else await page.evaluate(() => { const grip = document.querySelector('[data-testid="desk-window-1"] [data-edge="nw"]'); grip.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 })); });
    await twoFrames(page);
    assert.deepEqual(await measure(page, 1, 'desk-board'), start, `${how}: the window did not go back to the size it had`);
    await page.mouse.move(from.x + 120, from.y + 70, { steps: 3 });
    await twoFrames(page);
    assert.deepEqual(await measure(page, 1, 'desk-board'), start, `${how}: the window still follows the pointer`);
    await page.mouse.up();
    assert.equal(await told(page), before, `${how}: the window manager was told of a size nobody kept`);
    // Selected text under the edge is what the next press would drag, and the edge with it stays where it is.
    assert.equal(await page.evaluate(() => getSelection().toString()), '', `${how}: the pointer selected text on its way`);
  }
}
aHeldEdgeIsGivenBack.colourBlind = true;

async function anAppsFrameTakesNoPointer({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await page.goto(url('desk-framed-windows'));
  await page.getByTestId('desk-window-2').getByTestId('desk-framed').waitFor();
  await settled(page);
  const start = await measure(page, 2, 'desk-framed');
  // Inward over its own frame, then outward over the frame of the window under it.
  const from = await press(page, 2, 'w');
  for (const dx of [160, -200]) {
    await page.mouse.move(from.x + dx, from.y, { steps: 10 });
    await twoFrames(page);
    const now = await measure(page, 2, 'desk-framed');
    assert.ok(near(now.win.w, start.win.w - dx) && near(now.content.w, start.content.w - dx), `held ${dx}px along, the window is ${now.win.w}px and its frame ${now.content.w}px wide`);
  }
  await page.mouse.up();
  await twoFrames(page);
  assert.equal((await measure(page, 2, 'desk-framed')).held, null, 'the edge let go over a frame is still held');
}
anAppsFrameTakesNoPointer.colourBlind = true;

export const DESKTOP_RESIZE_CHECKS = { aWindowIsLaidOutUnderThePointer, aHeldEdgeIsGivenBack, anAppsFrameTakesNoPointer };
