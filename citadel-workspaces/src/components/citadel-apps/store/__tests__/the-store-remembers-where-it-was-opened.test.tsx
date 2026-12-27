/**
 * Asking for the store moves to its page and records the place it was asked from: the address to
 * go back to and the space that was on screen. Real: AppStoreHost, the request store and the router.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { CloseMobileSidebarOnPageChange } from '@/components/layout/close-mobile-sidebar-on-page-change';
import { SidebarProvider, useSidebar } from '@/components/ui/sidebar';
import { closeAppStore, openAppStore, useStoreVisit, type StoreVisit } from '@/lib/citadel-apps/app-store-request';
import { AppStoreHost } from '../AppStoreHost';

function Where(): JSX.Element {
  const { pathname, search } = useLocation();
  const visit: StoreVisit | null = useStoreVisit();
  return (
    <>
      <output data-testid="where">{pathname}{search}</output>
      <output data-testid="visit">{visit === null ? 'none' : `${visit.request.kind}|${visit.returnTo ?? 'not yet'}|${visit.fromNodeId ?? 'no space'}`}</output>
    </>
  );
}

describe('opening the store', () => {
  afterEach(() => act(() => closeAppStore()));

  it('goes to the store page and remembers the space it was opened from (control: nothing moves before the request)', () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=n-1&tab=chat']}><AppStoreHost /><Where /></MemoryRouter>);
    expect(screen.getByTestId('where').textContent).toBe('/workspace?nodeId=n-1&tab=chat');
    expect(screen.getByTestId('visit').textContent).toBe('none');
    act(() => openAppStore({ kind: 'browse' }));
    expect(screen.getByTestId('where').textContent).toBe('/workspace?section=apps');
    expect(screen.getByTestId('visit').textContent).toBe('browse|/workspace?nodeId=n-1&tab=chat|n-1');
  });

  it('from another route, goes back there', () => {
    render(<MemoryRouter initialEntries={['/settings/apps']}><AppStoreHost /><Where /></MemoryRouter>);
    act(() => openAppStore({ kind: 'browse' }));
    expect(screen.getByTestId('where').textContent).toBe('/workspace?section=apps');
    expect(screen.getByTestId('visit').textContent).toBe('browse|/settings/apps|no space');
  });

  it('asked for while it is already shown, uncovers the page on a phone and leaves Back where it was', async () => {
    const at: { open?: (open: boolean) => void; go?: NavigateFunction } = {};
    function Drawer(): JSX.Element {
      const { openMobile, setOpenMobile } = useSidebar();
      at.open = setOpenMobile;
      at.go = useNavigate();
      return <output data-testid="drawer">{openMobile ? 'open' : 'closed'}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/workspace?nodeId=n-1']}>
        <SidebarProvider><CloseMobileSidebarOnPageChange /><AppStoreHost /><Drawer /><Where /></SidebarProvider>
      </MemoryRouter>,
    );
    act(() => openAppStore({ kind: 'browse' }));
    act(() => at.open?.(true));
    expect(screen.getByTestId('drawer').textContent).toBe('open');

    act(() => openAppStore({ kind: 'browse' }));
    expect(screen.getByTestId('drawer').textContent).toBe('closed');
    expect(screen.getByTestId('where').textContent).toBe('/workspace?section=apps');
    await act(async (): Promise<void> => { void at.go?.(-1); });
    expect(screen.getByTestId('where').textContent).toBe('/workspace?nodeId=n-1');
  });
});
