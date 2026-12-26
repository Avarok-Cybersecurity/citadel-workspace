/**
 * Inside a workspace the tab reads "(N) <Workspace>", N being the bell's own count for this tab's
 * session; outside one, or signed out, it keeps the route's title.
 *
 * One spy: getConnectionInfo is the session identity the agent's sign-in writes, which jsdom cannot
 * produce. The notification store is the real singleton.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DocumentTitle, tabTitleFor, titleForPath, type TabTitleState } from '../DocumentTitle';
import { WorkspaceContext, useWorkspace, type WorkspaceState } from '@/contexts/WorkspaceContext';
import NotificationService from '@/lib/notification-service';
import { NotificationPriority } from '@/lib/notification-service/types';
import { connectionManager } from '@/lib/connection';
import type { CurrentConnectionInfo } from '@/lib/connection/types';

const OWN_CID: bigint = 4242n;
const service: NotificationService = NotificationService.getInstance();
let session: CurrentConnectionInfo | null = null;

function WithWorkspace({ name, children }: { name: string; children: JSX.Element }): JSX.Element {
  const base: WorkspaceState = useWorkspace().state;
  const state: WorkspaceState = { ...base, workspace: { id: 'w', name, acceptedDomains: [] } };
  return <WorkspaceContext.Provider value={{ state }}>{children}</WorkspaceContext.Provider>;
}

function renderAt(path: string): RenderResult {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WithWorkspace name="Tidewater"><DocumentTitle /></WithWorkspace>
    </MemoryRouter>,
  );
}

function addForOwnSession(): void {
  service.addSystemNotification('Heads up', 'Something happened', NotificationPriority.NORMAL, OWN_CID.toString());
}

beforeEach(() => {
  session = { cid: OWN_CID };
  vi.spyOn(connectionManager, 'getConnectionInfo').mockImplementation((): CurrentConnectionInfo | null => session);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const notification of service.getNotifications()) service.removeNotification(notification.id);
});

describe('the tab title', () => {
  it('names the workspace with nothing unread', () => {
    renderAt('/messages');
    expect(document.title).toBe('Tidewater');
  });

  it('follows the bell as notifications arrive and are read', () => {
    renderAt('/workspace');
    act(() => { addForOwnSession(); addForOwnSession(); });
    expect(document.title).toBe('(2) Tidewater');
    act(() => service.markAllAsReadForCid(OWN_CID.toString()));
    expect(document.title).toBe('Tidewater');
  });

  it("does not count another session's notifications", () => {
    renderAt('/workspace');
    act(() => { service.addSystemNotification('Elsewhere', 'x', NotificationPriority.NORMAL, '999'); });
    expect(document.title).toBe('Tidewater');
  });

  it('keeps the route title outside the workspace shell', () => {
    renderAt('/sign-in');
    act(() => addForOwnSession());
    expect(document.title).toBe(titleForPath('/sign-in'));
  });

  it('goes back to the route title once signed out', () => {
    vi.useFakeTimers();
    try {
      renderAt('/workspace');
      expect(document.title).toBe('Tidewater');
      session = null;
      act(() => { vi.advanceTimersByTime(2000); });
      expect(document.title).toBe(titleForPath('/workspace'));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('tabTitleFor', () => {
  it('uses the workspace title only signed in and on a workspace route', () => {
    const state: Pick<TabTitleState, 'workspaceName' | 'count'> = { workspaceName: 'Tidewater', count: 3 };
    expect(tabTitleFor({ ...state, pathname: '/groups/abc', signedIn: true })).toBe('(3) Tidewater');
    expect(tabTitleFor({ ...state, pathname: '/settings/profile', signedIn: true })).toBe('(3) Tidewater');
    expect(tabTitleFor({ ...state, pathname: '/', signedIn: true })).toBe(titleForPath('/'));
    expect(tabTitleFor({ ...state, pathname: '/create', signedIn: true })).toBe(titleForPath('/create'));
    expect(tabTitleFor({ ...state, pathname: '/messages', signedIn: false })).toBe(titleForPath('/messages'));
  });
});
