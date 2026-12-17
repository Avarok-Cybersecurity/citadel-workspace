/**
 * "Plan and billing" is offered to the admin of a hosted workspace -- including on
 * a tab that resumed its session.
 *
 * Live (paid-lab0925, owner signed in by resuming from the landing chip) the
 * entry never appeared: the slug came only from the connection record, which a
 * resumed tab holds as a bare CID. The tab's selection names the server.
 *
 * Mocked: the tab selection read (IndexedDB), the connection record (the
 * connection manager's in-memory state, set by a sign-in this test does not run),
 * and the permission answer (the permissions service's GetUserPermissions round
 * trip): the reader holds EditWorkspaceConfig, as an Owner or Admin does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WorkspaceContext, useWorkspace } from '@/contexts/WorkspaceContext';
import { SidebarProvider } from '@/components/ui/sidebar';
import { PermissionsProvider } from '@/contexts/PermissionsContext';

let selectedServer: string = 'acme.work.avarok.net';
vi.mock('@/lib/tab-context', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  getSelectedUser: async (): Promise<{ selectedUsername: string; selectedServerAddress: string }> => ({
    selectedUsername: 'pia', selectedServerAddress: selectedServer,
  }),
}));
let connectionAddress: string | undefined = undefined;
vi.mock('@/lib/connection', async (importOriginal: () => Promise<Record<string, unknown>>) => {
  const real: Record<string, unknown> = await importOriginal();
  const manager: object = real.connectionManager as object;
  return {
    ...real,
    connectionManager: new Proxy(manager, {
      get(target: object, key: string | symbol): unknown {
        if (key === 'getConnectionInfo') return (): { cid: bigint; serverAddress?: string } => ({ cid: 7n, serverAddress: connectionAddress });
        return Reflect.get(target, key);
      },
    }),
  };
});

vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): import('@/hooks/use-permission-result').UsePermissionResult => ({
    allowed: true, loading: false, unanswered: false, answered: true, reason: null, refresh: async (): Promise<void> => undefined,
  }),
}));

import { AdminMenuRows } from '../AdminMenuRows';
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu';

function AsMember(): JSX.Element {
  const { state } = useWorkspace();
  return (
    <WorkspaceContext.Provider value={{ state: { ...state, currentUser: { id: 'pia', username: 'pia', name: 'Pia' } } }}>
      <PermissionsProvider><SidebarProvider><DropdownMenu open><DropdownMenuContent><AdminMenuRows /></DropdownMenuContent></DropdownMenu></SidebarProvider></PermissionsProvider>
    </WorkspaceContext.Provider>
  );
}

function renderAs(): void {
  render(<AsMember />);
}

beforeEach((): void => {
  // Added beside the page's other meta tags (test/setup.ts), not over them.
  document.head.querySelectorAll('meta[name="citadel-control-plane"]').forEach((m) => m.remove());
  document.head.insertAdjacentHTML('beforeend', '<meta name="citadel-control-plane" content="/api">');
  document.head.querySelector('meta[name="citadel-billing"]')?.setAttribute('content', 'enabled');
  selectedServer = 'acme.work.avarok.net';
  connectionAddress = undefined;
});

describe('Plan and billing', () => {
  it('is offered on a resumed tab whose connection record is a bare CID', async () => {
    renderAs();
    expect(await screen.findByRole('menuitem', { name: /plan and billing/i })).toBeInTheDocument();
  });

  it('is offered when the connection record names the hosted server', async () => {
    connectionAddress = 'acme.work.avarok.net';
    selectedServer = 'somewhere.else:12349';
    renderAs();
    expect(await screen.findByRole('menuitem', { name: /plan and billing/i })).toBeInTheDocument();
  });

  // Staging: a hosted workspace (the page's own tenant domain) and a control plane, but the
  // deployment sells nothing. Everything else is the first case's, which offers it.
  it('is not offered where the deployment takes no payments', async () => {
    document.head.querySelector('meta[name="citadel-billing"]')?.setAttribute('content', 'disabled');
    renderAs();
    await screen.findByRole('menuitem', { name: /members and roles/i });
    await new Promise((r: (v: void) => void): void => { setTimeout(r, 50); });
    expect(screen.queryByRole('menuitem', { name: /plan and billing/i })).toBeNull();
  });

  it('is not offered for a self-hosted server', async () => {
    selectedServer = 'my.server.example:12349';
    renderAs();
    // The section has drawn (its first row), so an absent Plan & billing is a decision, not a wait.
    await screen.findByRole('menuitem', { name: /members and roles/i });
    await new Promise((r: (v: void) => void): void => { setTimeout(r, 50); });
    expect(screen.queryByRole('menuitem', { name: /plan and billing/i })).toBeNull();
  });
});
