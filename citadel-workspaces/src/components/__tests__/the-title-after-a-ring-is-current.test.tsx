/**
 * A call ringing in a hidden tab takes over its title. When the ringing stops the tab shows its title
 * as it is NOW: the ringing used to save the title it found and put that back, so a notification that
 * arrived during the ring left the tab one count behind.
 *
 * Mocked: the instance channel (a BroadcastChannel between tabs), the roster lookup, and
 * getConnectionInfo (the session identity the agent's sign-in writes, which jsdom cannot produce).
 * The notification store and the title component are real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/multi-instance', () => ({ instanceChannel: { send: vi.fn() } }));
vi.mock('@/lib/roster-peer-name', () => ({ rosterPeerName: (): string => 'Bob' }));

import { DocumentTitle } from '../DocumentTitle';
import { useRingingHandOff } from '../call/use-ringing-hand-off';
import { WorkspaceContext, useWorkspace, type WorkspaceState } from '@/contexts/WorkspaceContext';
import NotificationService from '@/lib/notification-service';
import { NotificationPriority } from '@/lib/notification-service/types';
import { connectionManager } from '@/lib/connection';
import { tabTitleOverride } from '@/lib/document-title';
import type { CallState } from '@/lib/call/call-state';
import type { CurrentConnectionInfo } from '@/lib/connection/types';

const OWN_CID: bigint = 4242n;
const service: NotificationService = NotificationService.getInstance();

const ringingIn: CallState = {
  callId: 'c1', status: 'ringing-in', home: { kind: 'direct' }, outgoing: false, caller: 7n,
  selfMedia: { audio: true, video: false }, selfSpeaking: false, reason: null,
  participants: new Map([[7n, { cid: 7n, username: 'bob', status: 'invited', media: { audio: true, video: false }, speaking: false }]]),
} as CallState;

function Tab({ call }: { call: CallState | null }): JSX.Element {
  const base: WorkspaceState = useWorkspace().state;
  const state: WorkspaceState = { ...base, workspace: { id: 'w', name: 'Tidewater', acceptedDomains: [] } };
  useRingingHandOff(OWN_CID, call);
  return <WorkspaceContext.Provider value={{ state }}><DocumentTitle /></WorkspaceContext.Provider>;
}

function renderTab(call: CallState | null): RenderResult {
  return render(<MemoryRouter initialEntries={['/workspace']}><Tab call={call} /></MemoryRouter>);
}

function rerenderTab(view: RenderResult, call: CallState | null): void {
  view.rerender(<MemoryRouter initialEntries={['/workspace']}><Tab call={call} /></MemoryRouter>);
}

beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: (): DocumentVisibilityState => 'hidden' });
  const session: CurrentConnectionInfo = { cid: OWN_CID };
  vi.spyOn(connectionManager, 'getConnectionInfo').mockReturnValue(session);
});

afterEach(() => {
  vi.restoreAllMocks();
  tabTitleOverride.set(null);
  for (const notification of service.getNotifications()) service.removeNotification(notification.id);
});

describe('the title after a call stops ringing in a hidden tab', () => {
  it('shows the count as it is now, not as it was when the ringing began', () => {
    const view: RenderResult = renderTab(null);
    expect(document.title).toBe('Tidewater');

    rerenderTab(view, ringingIn);
    expect(document.title).toBe('Incoming call · Bob');

    act(() => { service.addSystemNotification('Heads up', 'x', NotificationPriority.NORMAL, OWN_CID.toString()); });
    expect(document.title).toBe('Incoming call · Bob');

    rerenderTab(view, null);
    expect(document.title).toBe('(1) Tidewater');
  });
});
