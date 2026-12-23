import type { Locator, Page } from 'playwright';
import { hierarchyTree, selectRoot } from './focused-tree.js';

/**
 * Makes the header's "+" add at the workspace's top level: it adds inside the selected node, so the
 * workspace's root is selected when the tree is drawn; an empty workspace has no tree, and its own
 * add-root-node-button always adds at the top. Waits up to `withinMs` for one of the two. False when
 * neither appears or the root cannot be selected; a test that guessed instead added its space one
 * level too deep (merge-queue run 51283949099, an office at depth 2).
 */
export async function readyToAddAtTopLevel(page: Page, withinMs: number): Promise<boolean> {
  const tree: Locator = hierarchyTree(page);
  const drawnOrEmpty: Locator = tree.or(page.getByTestId('add-root-node-button')).first();
  const appeared: boolean = await drawnOrEmpty.waitFor({ state: 'visible', timeout: withinMs }).then(() => true, () => false);
  if (!appeared) return false;
  return !(await tree.isVisible()) || (await selectRoot(page)) !== null;
}
