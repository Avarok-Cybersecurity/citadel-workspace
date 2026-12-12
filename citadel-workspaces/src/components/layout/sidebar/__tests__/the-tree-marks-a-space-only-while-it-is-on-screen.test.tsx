/**
 * The tree keeps its place on a page that is not a space (Settings, Messages), and marks no row
 * there: the row for "Tidewater Labs" was drawn selected while the Settings page was on screen,
 * saying the workspace's home was open beside a page that was not it.
 *
 * Nothing is mocked: the real TreeNodesSection, as the polish harness renders it.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { TreeNodesSection } from '../TreeNodesSection';
import { SpaceOnScreen } from '../space-on-screen';
import { ESTATE } from './render-hierarchy';

const NOTHING = (): void => {};

function renderTree(onScreen: boolean | null): void {
  const tree: JSX.Element = <TreeNodesSection workspaceName="Lexelnet" topLevelTypes={[]} nodes={ESTATE} selectedNodeId="berlin" onNodeSelect={NOTHING} />;
  render(
    <SidebarProvider><TooltipProvider delayDuration={0}>
      {onScreen === null ? tree : <SpaceOnScreen.Provider value={onScreen}>{tree}</SpaceOnScreen.Provider>}
    </TooltipProvider></SidebarProvider>,
  );
}

afterEach(cleanup);

describe('the tree', () => {
  it('marks the space that is on screen', () => {
    renderTree(true);
    expect(screen.getByTestId('tree-node-berlin')).toHaveAttribute('aria-current', 'page');
  });

  it('marks nothing on a page that is not a space, and stays where it was', () => {
    renderTree(false);
    const row: HTMLElement = screen.getByTestId('tree-node-berlin');
    expect(row).not.toHaveAttribute('aria-current');
    expect(row).toHaveAttribute('aria-selected', 'false');
    expect(document.querySelectorAll('[role="treeitem"][aria-current="page"]')).toHaveLength(0);
    // Its children are still unfolded under it: the place is kept.
    expect(row).toHaveAttribute('aria-expanded', 'true');
  });

  it('marks its space where nothing says otherwise (a tree drawn on its own)', () => {
    renderTree(null);
    expect(screen.getByTestId('tree-node-berlin')).toHaveAttribute('aria-current', 'page');
  });
});
