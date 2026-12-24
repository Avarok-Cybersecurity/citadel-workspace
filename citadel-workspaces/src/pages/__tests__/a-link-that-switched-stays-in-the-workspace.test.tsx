import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { SessionInformation } from 'citadel-workspace-client-ts';

/**
 * Found by CI (a-tray-or-notice-link-opens-its-item.spec.ts, 2026-12-22): a menu-bar or notice
 * link switched to its live session and the workspace loaded, then the page went back to the
 * landing page. Clearing the link's keys afterwards used the landing page's setSearchParams, which
 * navigates relative to the landing page, so it undid the switch's navigation. Now the link is
 * cleared before the switch starts.
 *
 * MOCKS, and why: `@/lib/connection` is the agent's WebSocket; `switchToSession` is the claim
 * sequence over it, reduced here to what it ends with, the navigation to the workspace. The hook,
 * the parser and the router are real.
 */
const alice: SessionInformation = { cid: 7n, username: 'alice', server_address: 'citadel.example.com:12400', server_host: null, peer_connections: {} };
vi.mock('@/lib/connection', () => ({
  connectionManager: {
    waitForReady: async (): Promise<void> => {},
    initialized: true,
    getActiveSessionsResult: async (): Promise<{ ok: boolean; sessions: SessionInformation[]; signedOut: [] }> => ({ ok: true, sessions: [alice], signedOut: [] }),
    getStoredSessions: (): { sessions: never[] } => ({ sessions: [] }),
  },
}));
vi.mock('@/lib/sessions/switch-to-session', () => ({
  switchToSession: async (_session: unknown, callbacks: { navigate: (path: string) => void }): Promise<void> => { callbacks.navigate('/workspace?showing=true'); },
}));

import { useAccountLink } from '../use-account-link';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';

let at: string = '';
function Where(): null {
  const location: ReturnType<typeof useLocation> = useLocation();
  at = `${location.pathname}${location.search}`;
  return null;
}
function LandingWithLink(): JSX.Element {
  useAccountLink((): void => undefined, false);
  return <Where />;
}

describe('a link that switched to its live session', () => {
  it('stays in the workspace once the switch has gone there', async () => {
    render(
      <MemoryRouter initialEntries={['/?account=alice&server=citadel.example.com']}>
        <ConfirmDialogProvider>
          <Routes>
            <Route path="/" element={<LandingWithLink />} />
            <Route path="/workspace" element={<Where />} />
          </Routes>
        </ConfirmDialogProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(at).toBe('/workspace?showing=true'));
    await new Promise<void>((resolve: () => void) => setTimeout(resolve, 50));
    expect(at).toBe('/workspace?showing=true');
  });
});
