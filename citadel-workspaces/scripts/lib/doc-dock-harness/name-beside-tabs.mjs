/**
 * The node's name with a document open in its chat, on the shipped pane (check-doc-dock-geometry.mjs):
 * where the two stand side by side the room's tabs ask to join the office header's row, and at the
 * narrowest such width, under a deep path, they once took the name's whole width and the
 * breadcrumb ran under the first tab. The tabs join only where the name stays readable beside them
 * (top-bar-room.ts); check:mobile-fit drives the same rule at phone widths.
 */
import { box, openDocument, overlaps } from './measure.mjs';

/** NAME_READABLE_PX (top-bar-room.ts), stated here so the rule and its check cannot drift together. */
const MIN_NAME_PX = 40;
/** From this width the header holds this room's tabs and its name. */
const ROOMY_PX = 1180;
/** The two phones, the narrowest window the conversation docks in, and one with room for the tabs. */
export const HEADER_WIDTHS = [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 1024, height: 768 }, { width: ROOMY_PX, height: 820 }];

/** `open` gives a page on the long-named room three levels down. */
export async function deepRoomsName(open, viewport, label, check) {
  const { context, page } = await open();
  await openDocument(page);
  const name = await box(page.getByTestId('breadcrumb-current'));
  const trail = await box(page.getByTestId('hierarchy-breadcrumbs'));
  const tabs = await box(page.getByTestId('node-tab-row'));
  const actions = await box(page.getByTestId('office-header-actions'));
  const inHeader = await page.getByTestId('node-tab-row').getAttribute('data-in-header') === 'true';
  check(name.width >= MIN_NAME_PX - 0.5, `${label}: the room's name is readable (${Math.round(name.width)}px)`);
  check(!overlaps(trail, tabs) && !overlaps(name, tabs) && !overlaps(trail, actions) && !overlaps(tabs, actions),
    `${label}: the path (to ${Math.round(trail.x + trail.width)}), the tabs (from ${Math.round(tabs.x)}) and the actions cover nothing of each other`);
  check(inHeader === (viewport.width >= ROOMY_PX), `${label}: the tabs stand ${viewport.width >= ROOMY_PX ? 'in the header, which has room' : 'on their own row'} (in the header: ${inHeader})`);
  check(page.problems.length === 0, `${label}: no page errors ${page.problems.slice(0, 2).join(' | ')}`);
  await context.close();
}
