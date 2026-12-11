/**
 * Reaching a node in the hierarchy sidebar.
 *
 * The sidebar is a focused tree: it shows the path down to the selected node,
 * that node with its siblings, and its children -- never the whole estate. A
 * node two levels away from the selection is not on screen at all, so "find the
 * row with this name" only works for whatever happens to be near the selection.
 *
 * revealNode is the one way to bring any node on screen. It asks the search in
 * the top bar where the node lives (each space it finds is listed with its
 * path), then clicks down that path from the workspace's top level, one level
 * at a time, exactly as a person would. The node ends up selected, which is
 * what navigating to it means. The sidebar had a filter of its own for this; it
 * was folded into the search.
 *
 * The search is opened with its shortcut (Ctrl+K), which works with a phone's
 * drawer open where the top bar's button is under it, and closed again with
 * Escape: walking the tree, not picking the result, keeps the drawer as the
 * caller left it and leaves the row selected in the tree callers go on to use.
 *
 * Rows are matched by role and accessible name. A row leaving mid-animation has
 * neither (see tree-motion.tsx), so a row on its way out is never matched.
 */

import type { Locator, Page } from 'playwright';
import { isHiddenWithin, isVisibleWithin, sleep } from './utils.js';

const PATH_SEPARATOR = ' › ';
const STEP_TIMEOUT_MS = 5000;
const RETRY_INTERVAL_MS = 500;

/** The hierarchy tree itself. */
export function hierarchyTree(page: Page): Locator {
  return page.getByRole('tree', { name: 'Workspace hierarchy' });
}

/** Rows named exactly `nodeName`, optionally at one true depth (1 is the root). */
export function treeRow(page: Page, nodeName: string, level?: number): Locator {
  const rows: Locator = hierarchyTree(page).getByRole('treeitem', { name: nodeName, exact: true });
  return level === undefined ? rows : rows.and(page.locator(`[aria-level="${level}"]`));
}

/**
 * The workspace's own row: the first row of the path card, drawn once a space is open. On Home the
 * tree has no row for the workspace ("Home" above it is that row) and lists the top level directly.
 */
function workspaceRow(page: Page): Locator {
  return hierarchyTree(page).locator('[role="treeitem"][aria-level="1"]');
}

/** The workspace's ⋯ menu beside "Spaces", drawn whenever the tree is at the workspace's top level. */
export function workspaceMenu(page: Page): Locator {
  return page.getByTestId('workspace-actions').locator('[data-testid^="tree-node-menu-"]');
}

/** The node id behind a row, from its `tree-node-{id}` testid. */
export async function rowNodeId(row: Locator): Promise<string | null> {
  const testId: string | null = await row.getAttribute('data-testid');
  return testId?.startsWith('tree-node-') ? testId.slice('tree-node-'.length) : null;
}

/** Click a row and wait until it is the selection. Returns its node id, or null if it never became selected. */
async function selectRow(row: Locator): Promise<string | null> {
  if (!(await isVisibleWithin(row, STEP_TIMEOUT_MS))) return null;
  await row.click();
  if (!(await isVisibleWithin(row.and(row.page().locator('[aria-selected="true"]')), STEP_TIMEOUT_MS))) return null;
  return rowNodeId(row);
}

const searchDialog = (page: Page): Locator => page.getByTestId('search-dialog');

async function closeSearch(page: Page): Promise<void> {
  if (!(await searchDialog(page).isVisible())) return;
  await page.keyboard.press('Escape');
  await isHiddenWithin(searchDialog(page), STEP_TIMEOUT_MS);
}

/**
 * What the search says about `nodeName`: the names from the workspace down to
 * its parent (empty for the workspace itself), that no space has that exact
 * name, or that it could not be asked yet. "Not ready" is its own answer, never
 * "no such node": a page still loading after a reload has no tree yet, and the
 * search finds no space until the workspace has arrived, so an unready page
 * must not be read as an absent node (run 48161460283).
 *
 * The search lists the six closest spaces; a name shared as a prefix by more
 * than six would hide an exact match. Specs name their nodes uniquely.
 */
export type FilterAnswer =
  | { readonly kind: 'path'; readonly path: string[] }
  | { readonly kind: 'no-such-node' }
  | { readonly kind: 'not-ready'; readonly reason: string };

export const SEARCH_NOT_READY = 'The spaces are not on screen, so the search cannot be asked about them';

export async function askFilter(page: Page, nodeName: string): Promise<FilterAnswer> {
  // The tree (or its "empty" line) on screen is what says the workspace's spaces have loaded.
  const loaded: Locator = hierarchyTree(page).or(page.getByTestId('tree-empty')).first();
  if (!(await isVisibleWithin(loaded, STEP_TIMEOUT_MS))) return { kind: 'not-ready', reason: SEARCH_NOT_READY };
  if (!(await hierarchyTree(page).isVisible())) return { kind: 'no-such-node' };
  // Start from a closed search: an earlier query's rows must not be read as this one's answer.
  await closeSearch(page);
  await page.keyboard.press('Control+k');
  const input: Locator = page.getByTestId('search-input');
  if (!(await isVisibleWithin(input, STEP_TIMEOUT_MS))) {
    return { kind: 'not-ready', reason: `The search did not open for "${nodeName}"` };
  }
  await input.fill(nodeName);
  // The list is rebuilt in the same render as the field: once the field holds the name, its rows are this query's.
  const found: string[][] = await searchDialog(page)
    .locator('[data-testid="search-result-space"]')
    .evaluateAll((rows: Element[]) => rows.map((row: Element) =>
      Array.from(row.querySelectorAll(':scope > span > span')).map((part: Element) => part.textContent ?? '')));
  await closeSearch(page);
  const match: string[] | undefined = found.find((parts: string[]) => parts[0] === nodeName);
  if (match === undefined) return { kind: 'no-such-node' };
  const context: string = match[1] ?? '';
  return { kind: 'path', path: context === '' ? [] : context.split(PATH_SEPARATOR) };
}

/** Click down `path` (root first) and then `nodeName`. Returns the node's id, or null if a step failed. */
async function walkTo(page: Page, path: string[], nodeName: string): Promise<string | null> {
  const rootId: string | null = await selectRoot(page);
  if (rootId === null) return null;
  if (path.length === 0) return rootId;
  for (let i = 1; i < path.length; i++) {
    if ((await selectRow(treeRow(page, path[i], i + 1).first())) === null) {
      console.log(`  [Tree] Could not select "${path[i]}" on the way to "${nodeName}"`);
      return null;
    }
  }
  return selectRow(treeRow(page, nodeName, path.length + 1).first());
}

/**
 * Bring `nodeName` on screen by selecting it, and return its node id. Retries
 * until `timeout`, because a node just created round-trips to the server before
 * the sidebar knows about it, and a page just reloaded shows no sidebar for a
 * while. Null when it never appeared.
 */
export async function revealNode(page: Page, nodeName: string, timeout = 10_000): Promise<string | null> {
  const deadline: number = Date.now() + timeout;
  let last: FilterAnswer | null = null;
  do {
    const onScreen: Locator = treeRow(page, nodeName).first();
    if (await onScreen.isVisible()) {
      const id: string | null = await selectRow(onScreen);
      if (id !== null) return id;
    }
    const answer: FilterAnswer = await askFilter(page, nodeName);
    if (answer.kind === 'path') {
      const id: string | null = await walkTo(page, answer.path, nodeName);
      if (id !== null) {
        console.log(`  [Tree] Revealed "${nodeName}" (${[...answer.path, nodeName].join(PATH_SEPARATOR)})`);
        return id;
      }
    }
    last = answer;
    await sleep(RETRY_INTERVAL_MS);
  } while (Date.now() < deadline);
  console.log(`  [Tree] "${nodeName}" could not be revealed${last?.kind === 'not-ready' ? ` (${last.reason})` : ''}`);
  return null;
}

/**
 * Whether the workspace has no node named `nodeName`, waiting up to `timeout`
 * for one to go. Throws when the search could not be asked by then: a search
 * that never answered says nothing about the node.
 */
export async function nodeAbsentFromWorkspace(page: Page, nodeName: string, timeout = 10_000): Promise<boolean> {
  const deadline: number = Date.now() + timeout;
  let last: FilterAnswer;
  do {
    last = await askFilter(page, nodeName);
    if (last.kind === 'no-such-node' && !(await treeRow(page, nodeName).first().isVisible())) return true;
    await sleep(RETRY_INTERVAL_MS);
  } while (Date.now() < deadline);
  if (last.kind === 'not-ready') throw new Error(last.reason);
  return false;
}

/**
 * Put the tree at the workspace's top level, where the top-level spaces are listed and "+" adds one.
 * Returns the workspace's node id, or null if the tree never got there. From inside a space this
 * presses the workspace's row in the path card, which also opens Home and keeps a phone's drawer
 * open; a tree already at the top (Home, Files, a conversation) is left as it is.
 */
export async function selectRoot(page: Page): Promise<string | null> {
  const row: Locator = workspaceRow(page);
  const menu: Locator = workspaceMenu(page);
  if (!(await isVisibleWithin(row.or(menu).first(), STEP_TIMEOUT_MS))) return null;
  if (await row.isVisible()) await row.click();
  if (!(await isVisibleWithin(menu, STEP_TIMEOUT_MS))) return null;
  const testId: string | null = await menu.getAttribute('data-testid');
  return testId === null ? null : testId.slice('tree-node-menu-'.length);
}

/** Open the ⋯ menu of the node whose id is `nodeId`: a sibling row's, or the workspace's beside "Spaces". */
export async function openMenuOf(page: Page, nodeId: string): Promise<string | null> {
  // Not forced: force skips Playwright's stability wait, and a row that was
  // just selected is still gliding -- the click lands where the trigger was.
  // (opacity-0 until hover does not need force; Playwright counts it visible.)
  await page.getByTestId(`tree-node-menu-${nodeId}`).click({ timeout: STEP_TIMEOUT_MS });
  return (await isVisibleWithin(page.locator('[role="menu"]'), STEP_TIMEOUT_MS)) ? nodeId : null;
}

/** Open the ⋯ menu of `nodeName`, revealing it first. Returns its node id, or null. */
export async function openNodeMenu(page: Page, nodeName: string): Promise<string | null> {
  const nodeId: string | null = await revealNode(page, nodeName);
  // The selected node is a sibling row, and sibling rows carry the menu.
  return nodeId === null ? null : openMenuOf(page, nodeId);
}

/**
 * Open the ⋯ menu of whichever node is selected: its row's, or beside "Spaces" for the workspace
 * itself, which has no row while it is the selection. Returns its node id, or null.
 */
export async function openSelectedNodeMenu(page: Page): Promise<string | null> {
  const selected: Locator = hierarchyTree(page).locator('[role="treeitem"][aria-selected="true"]');
  const ofWorkspace: Locator = workspaceMenu(page);
  if (!(await isVisibleWithin(selected.or(ofWorkspace).first(), STEP_TIMEOUT_MS))) return null;
  const nodeId: string | null = (await ofWorkspace.isVisible()) ? await selectRoot(page) : await rowNodeId(selected);
  return nodeId === null ? null : openMenuOf(page, nodeId);
}

/**
 * Put a peek chevron on screen and return it, or null when the workspace has
 * none to offer. A chevron sits on a peer of the selection that has children,
 * so this selects each top-level node in turn until one of its peers has some.
 */
export async function revealPeekToggle(page: Page): Promise<Locator | null> {
  if ((await selectRoot(page)) === null) return null;
  const toggle: Locator = hierarchyTree(page).locator('[data-testid^="tree-node-toggle-"]').first();
  // At the top level every space is a peer, so one with children already carries its chevron.
  if (await isVisibleWithin(toggle, 2000)) return toggle;
  const topLevel: string[] = await hierarchyTree(page)
    .locator('[role="treeitem"][aria-level="2"][data-testid^="tree-node-"]')
    .evaluateAll((rows: Element[]) => rows.map((row: Element) => row.getAttribute('aria-label') ?? ''));
  for (const name of topLevel.filter((n: string) => n !== '')) {
    if ((await revealNode(page, name, STEP_TIMEOUT_MS)) === null) continue;
    if (await isVisibleWithin(toggle, 2000)) return toggle;
  }
  return null;
}
