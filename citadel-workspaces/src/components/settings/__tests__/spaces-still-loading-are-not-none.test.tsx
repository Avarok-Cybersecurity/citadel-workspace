/**
 * Live audit 2026-12-26: "No spaces in this workspace yet" was said while the spaces were loading,
 * and after a load that never answered. The two contexts are the boundary: they are filled from the wire.
 */
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const { state } = vi.hoisted(() => ({ state: { workspace: { id: 'workspace-root', name: 'Acme' }, nodes: {}, loading: { nodes: false }, nodesUnavailable: false } }));
vi.mock('@/contexts/WorkspaceContext', () => ({ useWorkspace: (): { state: typeof state } => ({ state }) }));
vi.mock('@/contexts/PermissionsContext', async (original: () => Promise<object>) => ({
  ...(await original()),
  usePermissions: (): Record<string, unknown> => ({ loading: false, error: null, refreshPermissions: vi.fn(), fetchPermissionsForDomain: vi.fn(async () => {}), hasPermission: (): boolean => false, getPermissionLabel: (id: string): string => id, getRoleForDomain: (): null => null }),
}));
import { PermissionsSettingsTab } from '../PermissionsSettingsTab';

it.each<[boolean, boolean, RegExp]>([
  [true, false, /Loading spaces/],
  [false, true, /did not load/],
  [false, false, /No spaces in this workspace yet/],
])('loading %s, unanswered %s', (loading: boolean, unavailable: boolean, said: RegExp) => {
  state.loading.nodes = loading;
  state.nodesUnavailable = unavailable;
  render(<PermissionsSettingsTab />);
  expect(screen.getByTestId('permissions-spaces-empty').textContent).toMatch(said);
});
