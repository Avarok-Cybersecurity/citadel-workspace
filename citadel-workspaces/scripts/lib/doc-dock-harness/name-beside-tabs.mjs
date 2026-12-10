/**
 * The node's name with a document open in its chat, on the shipped pane (check-doc-dock-geometry.mjs):
 * where the two stand side by side the room's tabs ask to join the office header's row, and at the
 * narrowest such width, under a deep path, they once took the name's whole width and the
 * breadcrumb ran under the first tab. The tabs join only where the name stays readable beside them
 * (top-bar-room.ts); check:mobile-fit drives the same rule at phone widths. Each width is measured
 * with a mouse and on a touch screen, where the call buttons that end the tab row are larger.
 */
import { box, openDocument, overlaps } from './measure.mjs';

/** NAME_READABLE_PX (top-bar-room.ts), stated here so the rule and its check cannot drift together. */
const MIN_NAME_PX = 40;
/**
 * A call button's side, by pointer, at the app's 14px root: the shared icon Button's 2.5rem, kept by
 * decision for a mouse, and its --touch-target minimum on a touch screen (ui/button.tsx).
 */
const CALL_BUTTON_PX = { mouse: 35, touch: 44 };
/** From this width the header holds this room's tabs and its name. */
export const ROOMY_PX = 1180;
export const DOCKS_FROM_PX = 1024;
/** The two phones, the narrowest window the conversation docks in, and one with room for the tabs. */
export const HEADER_WIDTHS = [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: DOCKS_FROM_PX, height: 768 }, { width: ROOMY_PX, height: 820 }];

/**
 * `open(touch)` gives a page on a room; `upFrom` is the width its tabs move up at. The long-named room three
 * levels down: ROOMY_PX. The short-named one at the top: wherever the conversation docks (1024px).
 */
export async function nameBesideTabs(open, viewport, upFrom, where, check) {
  for (const pointer of ['mouse', 'touch']) await withPointer(open, pointer, viewport, upFrom, `${where}, ${pointer}`, check);
}

async function withPointer(open, pointer, viewport, upFrom, label, check) {
  const { context, page } = await open(pointer === 'touch');
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  check(coarse === (pointer === 'touch'), `${label}: the page has that pointer (coarse: ${coarse})`);
  await openDocument(page);
  const name = await box(page.getByTestId('breadcrumb-current'));
  const trail = await box(page.getByTestId('hierarchy-breadcrumbs'));
  const tabs = await box(page.getByTestId('node-tab-row'));
  const actions = await box(page.getByTestId('office-header-actions'));
  const calls = await page.getByTestId('node-tab-row').locator('button[data-testid^="group-call-"]').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.width, r.height]; }));
  const side = CALL_BUTTON_PX[pointer];
  check(calls.length >= 2 && calls.flat().every((px) => Math.abs(px - side) <= 0.5), `${label}: the tab row ends in call buttons ${side}px square (${calls.map(([w, h]) => `${Math.round(w)}x${Math.round(h)}`).join(', ')})`);
  const inHeader = await page.getByTestId('node-tab-row').getAttribute('data-in-header') === 'true';
  check(name.width >= MIN_NAME_PX - 0.5, `${label}: the room's name is readable (${Math.round(name.width)}px)`);
  check(!overlaps(trail, tabs) && !overlaps(name, tabs) && !overlaps(trail, actions) && !overlaps(tabs, actions),
    `${label}: the path (to ${Math.round(trail.x + trail.width)}), the tabs (from ${Math.round(tabs.x)}) and the actions cover nothing of each other`);
  check(inHeader === (viewport.width >= upFrom), `${label}: the tabs stand ${viewport.width >= upFrom ? 'in the header, which has room' : 'on their own row'} (in the header: ${inHeader})`);
  check(page.problems.length === 0, `${label}: no page errors ${page.problems.slice(0, 2).join(' | ')}`);
  await context.close();
}
