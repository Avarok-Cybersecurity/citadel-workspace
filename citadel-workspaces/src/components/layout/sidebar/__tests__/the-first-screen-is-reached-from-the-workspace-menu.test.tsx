/**
 * The first screen, where every account this device knows is listed, is reached from the workspace
 * menu: "All workspaces and accounts". It was "Exit to Landing" in the account menu, behind a
 * confirmation. Choosing it leaves the session signed in, lets this tab go of it, and goes to "/".
 *
 * Real: the switcher, its menu and its hook. Stood in, as I/O: the stored sessions and the agent's
 * live list (the connection manager), the tab's selection (IndexedDB), the toast.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';

const cleared: { count: number } = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/tab-context', async (original: () => Promise<Record<string, unknown>>) => ({
  ...(await original()),
  getSelectedUser: async (): Promise<null> => null,
  clearSelectedUser: async (): Promise<void> => { cleared.count += 1; },
}));
vi.mock('@/lib/connection', async (original: () => Promise<Record<string, unknown>>) => {
  const real: Record<string, unknown> = await original();
  return {
    ...real,
    connectionManager: new Proxy(real.connectionManager as object, {
      get(target: object, key: string | symbol): unknown {
        if (key === 'getStoredSessions') return (): { sessions: never[] } => ({ sessions: [] });
        if (key === 'getConnectionInfo') return (): null => null;
        if (key === 'getActiveSessionsResult') return async (): Promise<{ ok: boolean; sessions: never[]; signedOut: never[] }> => ({ ok: true, sessions: [], signedOut: [] });
        if (key === 'reloadStoredSessions') return async (): Promise<void> => undefined;
        return Reflect.get(target, key);
      },
    }),
  };
});
const toasts: { title?: string }[] = [];
vi.mock('@/hooks/use-toast', () => ({ useToast: (): { toast: (t: { title?: string }) => void } => ({ toast: (t: { title?: string }): void => { toasts.push(t); } }) }));

const { WorkspaceSwitcher } = await import('../WorkspaceSwitcher');

function Where(): JSX.Element {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

afterEach((): void => { cleanup(); cleared.count = 0; toasts.length = 0; });

describe('the workspace menu', () => {
  it('leads to the first screen, keeping the session signed in', async () => {
    render(<MemoryRouter initialEntries={['/workspace']}><ConfirmDialogProvider><WorkspaceSwitcher workspaceName="Tidewater Labs" /><Where /></ConfirmDialogProvider></MemoryRouter>);
    await userEvent.click(screen.getByTestId('workspace-switcher'));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'All workspaces and accounts' }));
    // Guarded navigation lands after the event that asked for it (mayLeaveEditor awaits first): #542.
    await waitFor((): void => { expect(screen.getByTestId('where').textContent).toBe('/'); });
    expect(cleared.count).toBe(1);
    expect(toasts.map((t) => t.title)).toContain('You are still signed in');
    // No confirmation stands in the way: nothing is lost by leaving.
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
