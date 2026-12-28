/**
 * A page that starts on a session no window has, and this browser kept no token for, goes to that
 * account's sign-in, with the place it was going to kept. No question about another window.
 *
 * Mocked: `useAutoClaimSession`, standing in for claimOnStart's answer (that decision is covered
 * with its I/O injected by claim-on-start.test.ts). The loader is real.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';

vi.mock('../use-auto-claim-session', async () => {
  const { useEffect } = await import('react');
  return {
    useAutoClaimSession: ({ onNeedsSignIn }: { onNeedsSignIn: (u: string, s: string) => void }): void => {
      useEffect(() => { onNeedsSignIn('alice', 'bench.work.avarok.net'); }, [onNeedsSignIn]);
    },
  };
});

import { WorkspaceLoader } from '../workspace-loader';
import { greetAs } from '@/lib/agent-conversations/__tests__/agent-greeting';

beforeAll(() => greetAs());

const Landing = (): JSX.Element => <p data-testid="landing">{useLocation().search}</p>;

describe('a start whose session needs a sign-in', () => {
  it("opens the account's own link, with no question", async () => {
    sessionStorage.clear();
    const state: WorkspaceState = { nodes: {}, members: {}, loading: { workspace: true, members: false, nodes: false } } as unknown as WorkspaceState;
    render(
      <MemoryRouter initialEntries={['/workspace?channel=general']}>
        <ConfirmDialogProvider>
          <WorkspaceProvider state={state}>
            <Routes>
              <Route path="/workspace" element={<WorkspaceLoader><p>workspace</p></WorkspaceLoader>} />
              <Route path="/" element={<Landing />} />
            </Routes>
          </WorkspaceProvider>
        </ConfirmDialogProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('landing')).toHaveTextContent('?account=alice&server=bench.work.avarok.net');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(Object.values({ ...sessionStorage }).join(), 'the page it was opening').toContain('channel=general');
  });
});
