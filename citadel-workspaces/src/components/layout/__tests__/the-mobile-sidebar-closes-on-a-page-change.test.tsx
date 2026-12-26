/**
 * The mobile navigation sheet closes when the page changes.
 *
 * It used to close by accident: every page mounted its own shell, so leaving
 * /workspace for /groups/:id threw the open sheet away with the rest of it.
 * With one shell for every page (WorkspaceShell) nothing did, and a group row
 * tapped in the sheet would open the chat underneath a sheet still covering it.
 * Most of the drawer's own rows (Home, Apps, Files, a conversation) change only
 * the search, and nothing closed the sheet for them: on a phone the chat or the
 * file manager opened underneath it (live audit, 2026-12-25). So any navigation
 * closes it, one to the page already shown included, unless the tree made it
 * (KEEP_NAVIGATION_OPEN).
 *
 * No doubles: the real SidebarProvider and router.
 */
import { describe, it, expect } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { SidebarProvider, useSidebar } from '@/components/ui/sidebar';
import { CloseMobileSidebarOnPageChange } from '../close-mobile-sidebar-on-page-change';
import { KEEP_NAVIGATION_OPEN } from '@/lib/navigation-drawer';

const handles: { navigate: NavigateFunction | null; open: ((open: boolean) => void) | null } = { navigate: null, open: null };

function Probe(): JSX.Element {
  const { openMobile, setOpenMobile } = useSidebar();
  handles.navigate = useNavigate();
  handles.open = setOpenMobile;
  return <output data-testid="sheet">{openMobile ? 'open' : 'closed'}</output>;
}

function renderShell(): void {
  render(
    <MemoryRouter initialEntries={['/workspace?nodeId=a']}>
      <SidebarProvider>
        <CloseMobileSidebarOnPageChange />
        <Probe />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

async function go(to: string, state?: unknown): Promise<void> {
  await act(async (): Promise<void> => { void handles.navigate?.(to, state === undefined ? undefined : { state }); });
}

describe('the mobile navigation sheet', () => {
  it('closes when the page changes', async () => {
    renderShell();
    act((): void => { handles.open?.(true); });
    expect(screen.getByTestId('sheet').textContent).toBe('open');

    await go('/groups/g1');
    expect(screen.getByTestId('sheet').textContent).toBe('closed');
  });

  it('closes when a drawer row changes only the search: Files, a conversation, Home', async () => {
    renderShell();
    for (const to of ['/workspace?section=files&peer_id=server&path=%2F', '/workspace?showP2P=true&p2pUser=bob', '/workspace?nodeId=workspace-root']) {
      act((): void => { handles.open?.(true); });
      expect(screen.getByTestId('sheet').textContent).toBe('open');
      await go(to);
      expect(screen.getByTestId('sheet').textContent, to).toBe('closed');
    }
  });

  it('closes when the row of the page already shown is tapped, which changes no address', async () => {
    renderShell();
    await go('/workspace?section=files&peer_id=server&path=%2F');
    act((): void => { handles.open?.(true); });
    expect(screen.getByTestId('sheet').textContent).toBe('open');

    await go('/workspace?section=files&peer_id=server&path=%2F');
    expect(screen.getByTestId('sheet').textContent).toBe('closed');
  });

  it('stays open when the tree changes only the search', async () => {
    renderShell();
    act((): void => { handles.open?.(true); });

    await go('/workspace?nodeId=b', KEEP_NAVIGATION_OPEN);
    expect(screen.getByTestId('sheet').textContent).toBe('open');
  });

  it('stays open when the tree walks to another page, so the tree can be walked on a phone', async () => {
    renderShell();
    act((): void => { handles.open?.(true); });

    await go('/groups/g1', KEEP_NAVIGATION_OPEN);
    expect(screen.getByTestId('sheet').textContent).toBe('open');

    // NEGATIVE CONTROL: the same page change, not from the tree, still closes it.
    await go('/messages');
    expect(screen.getByTestId('sheet').textContent).toBe('closed');
  });
});
