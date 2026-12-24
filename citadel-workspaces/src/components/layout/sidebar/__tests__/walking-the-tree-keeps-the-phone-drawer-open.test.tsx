/**
 * On a phone, choosing a row in the Hierarchy opens its page and leaves the
 * navigation drawer open, so the person can keep moving through the tree --
 * even when the page itself changes (from Messages to a node). Any other page
 * change still closes the drawer (the-mobile-sidebar-closes-on-a-page-change).
 *
 * No doubles: the real tree, SidebarProvider, router, useSelectNode and
 * close-on-page-change, at a phone's and a desktop's width.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { SidebarProvider, useSidebar } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { CloseMobileSidebarOnPageChange } from '../../close-mobile-sidebar-on-page-change';
import { TreeNodesSection } from '../TreeNodesSection';
import { ESTATE } from './render-hierarchy';

const opener: { set: ((open: boolean) => void) | null } = { set: null };

function Shell(): JSX.Element {
  const { openMobile, setOpenMobile, open } = useSidebar();
  opener.set = setOpenMobile;
  const location: ReturnType<typeof useLocation> = useLocation();
  const select: SelectNode = useSelectNode();
  const selected: string | undefined = new URLSearchParams(location.search).get('nodeId') ?? undefined;
  return (
    <>
      <output data-testid="drawer">{openMobile ? 'open' : 'closed'}</output>
      <output data-testid="desktop-sidebar">{open ? 'open' : 'closed'}</output>
      <output data-testid="where">{location.pathname + location.search}</output>
      <TreeNodesSection workspaceName="Lexelnet" topLevelTypes={[]} nodes={ESTATE} selectedNodeId={selected} onNodeSelect={select} />
    </>
  );
}

function renderAt(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  render(
    <MemoryRouter initialEntries={['/messages']}>
      <ConfirmDialogProvider>
        <SidebarProvider>
          <TooltipProvider delayDuration={0}>
            <CloseMobileSidebarOnPageChange />
            <Shell />
          </TooltipProvider>
        </SidebarProvider>
      </ConfirmDialogProvider>
    </MemoryRouter>,
  );
}

const WIDTH: number = window.innerWidth;
afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: WIDTH }); });

/** Picks a node and waits for the page to change: guarded navigation lands after the click (#542). */
async function choose(id: string): Promise<void> {
  await act(async (): Promise<void> => { fireEvent.click(screen.getByTestId(`tree-node-${id}`)); });
  await waitFor((): void => { expect(screen.getByTestId('where').textContent).toBe(`/workspace?nodeId=${id}`); });
}

describe('walking the tree', () => {
  it('on a phone, opens the page and keeps the drawer open, across a change of page and within one', async () => {
    renderAt(390);
    act((): void => { opener.set?.(true); });
    await choose('berlin');
    expect(screen.getByTestId('where').textContent).toBe('/workspace?nodeId=berlin');
    expect(screen.getByTestId('drawer').textContent).toBe('open');
    await choose('alex');
    expect(screen.getByTestId('where').textContent).toBe('/workspace?nodeId=alex');
    expect(screen.getByTestId('drawer').textContent).toBe('open');
  });

  it('marks the page on screen as the current one', async () => {
    renderAt(390);
    await choose('berlin');
    expect(screen.getByTestId('tree-node-berlin')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('tree-node-munich')).not.toHaveAttribute('aria-current');
  });

  it('on a desktop, opens the page and leaves the sidebar as it was', async () => {
    renderAt(1280);
    await choose('berlin');
    expect(screen.getByTestId('where').textContent).toBe('/workspace?nodeId=berlin');
    expect(screen.getByTestId('desktop-sidebar').textContent).toBe('open');
  });
});
